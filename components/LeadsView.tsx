"use client";
import { useMemo, useRef, useState } from "react";
import { toCsv } from "@/lib/csv";
import { ago, plural, when } from "@/lib/format";
import { prettyPhone } from "@/lib/phone";
import { compareLeads, leadTimeZone, type LeadFilters } from "@/lib/leadFilters";
import { isOverdue, nextFollowUp, normalizeLead, outcomeCounts, requeued, scheduledOf, withStage } from "@/lib/queue";
import { formatValue, normalizeSettings, outcomeLabel, stageLabel, type Settings } from "@/lib/settings";
import { followUpKindLabel, type Lead } from "@/lib/types";
import { useImport } from "./Import";
import type { LeadsApi } from "./useLeads";

// "all" | "queue" | "scheduled" | "overdue" | "o:<outcome>"
type Filter = string;

export default function LeadsView({ db, leads, filters, settings, clockZone, now, onOpen, onCall, onNew, onRestoreSettings }: {
  db: LeadsApi; leads: Lead[]; filters: LeadFilters; settings: Settings; clockZone: string; now: number;
  onOpen: (id: string) => void; onCall: (id: string) => void; onNew: () => void; onRestoreSettings: (s: Settings) => void;
}) {
  const S = settings;
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(200);
  const [msg, setMsg] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const restoreInput = useRef<HTMLInputElement>(null);
  const imp = useImport(db.leads, db.add, S, setMsg);

  const counts = useMemo(() => outcomeCounts(leads), [leads]);
  const scheduled = useMemo(() => scheduledOf(leads, now), [leads, now]);
  const inQueue = useMemo(() => leads.filter((l) => l.status === "queued" && !!l.e164 && !(l.callbackAt && l.callbackAt > now)).length, [leads, now]);
  const overdue = useMemo(() => leads.filter((l) => isOverdue(l, now)).length, [leads, now]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, "");
    const list = leads.filter((l) => {
      if (filter === "queue" && !(l.status === "queued" && l.e164 && !(l.callbackAt && l.callbackAt > now))) return false;
      if (filter === "scheduled" && !(l.status === "queued" && l.callbackAt && l.callbackAt > now)) return false;
      if (filter === "overdue" && !isOverdue(l, now)) return false;
      if (filter.startsWith("o:") && l.outcome !== filter.slice(2)) return false;
      if (!needle) return true;
      return (
        l.business.toLowerCase().includes(needle) ||
        l.owner.toLowerCase().includes(needle) ||
        l.email.toLowerCase().includes(needle) ||
        l.area.toLowerCase().includes(needle) ||
        l.industry.toLowerCase().includes(needle) ||
        l.notes.toLowerCase().includes(needle) ||
        l.tags.some((t) => t.toLowerCase().includes(needle)) ||
        Object.values(l.fields).some((v) => String(v).toLowerCase().includes(needle)) ||
        (digits.length >= 3 && l.e164.includes(digits))
      );
    });
    return list.sort((a, b) => compareLeads(a, b, filters.sort) || (
      filter === "queue" ? a.queueAt - b.queueAt
        : filter === "scheduled" ? (a.callbackAt ?? 0) - (b.callbackAt ?? 0)
          : (b.lastCallAt ?? 0) - (a.lastCallAt ?? 0) || a.queueAt - b.queueAt));
  }, [leads, filter, q, now, filters.sort]);

  const selectedOutcome = filter.startsWith("o:") ? filter.slice(2) : null;
  const ids = () => rows.map((l) => l.id);

  const requeueAll = () => {
    const t = Date.now();
    const list = ids();
    const order = new Map(list.map((id, i) => [id, i]));
    db.mutate(list, (l) => requeued(l, t, `called again (${outcomeLabel(S, l.outcome)})`, order.get(l.id) ?? 0));
    setMsg(`${plural(list.length, "lead")} back in the queue.`);
    setFilter("queue");
  };
  const bulkStage = (stage: string) => {
    if (!stage) return;
    const t = Date.now();
    db.mutate(ids(), (l) => withStage(l, stage, t));
    setMsg(`Moved ${plural(rows.length, "lead")} to ${stageLabel(S, stage)}.`);
  };
  const bulkTag = () => {
    const tag = tagDraft.trim();
    if (!tag) return;
    const t = Date.now();
    db.mutate(ids(), (l) => (l.tags.includes(tag) ? l : { ...l, tags: [...l.tags, tag], updatedAt: t }));
    setMsg(`Tagged ${plural(rows.length, "lead")} #${tag}.`);
    setTagDraft("");
  };
  const bulkDelete = async () => {
    if (!window.confirm(`Delete ${plural(rows.length, "lead")} from this browser? Download a Backup first if you might want them back.`)) return;
    await db.remove(ids());
    setMsg(`Deleted ${plural(rows.length, "lead")}.`);
  };

  const exportCsv = (list: Lead[], name: string) => {
    const extraKeys = [...new Set(list.flatMap((l) => Object.keys(l.extra || {})))];
    const header = [S.businessLabel, S.contactLabel, "Phone", "Email", "Industry", "Area", "Stage", S.valueLabel, "Tags",
      ...S.fields.map((f) => f.label), "Status", "Last outcome", "Next follow-up", "Next follow-up type", "Calls", "Last call", "Notes",
      "Website", "Maps", "Reviews", "Rating", "Source", "Time Zone", "Added", ...extraKeys];
    const ts = (at: number) => new Date(at).toLocaleString("en-US", { timeZone: clockZone, timeZoneName: "short" });
    const body = list.map((l) => {
      const next = nextFollowUp(l);
      return [
        l.business, l.owner, prettyPhone(l.phone || l.e164), l.email, l.industry, l.area, stageLabel(S, l.stage), l.value ?? "", l.tags.join(", "),
        ...S.fields.map((f) => l.fields[f.key] ?? ""),
        l.status === "queued" ? "In queue" : "Done", l.outcome ? outcomeLabel(S, l.outcome) : "", next ? ts(next.at) : "", next ? followUpKindLabel(next.kind) : "",
        l.attempts, l.lastCallAt ? ts(l.lastCallAt) : "", l.notes, l.website, l.maps, l.reviews, l.rating, l.source, leadTimeZone(l), ts(l.createdAt),
        ...extraKeys.map((k) => l.extra?.[k] ?? ""),
      ];
    });
    download(name, toCsv(header, body), "text/csv");
  };

  const backup = () => download(`crm-backup-${stamp()}.json`,
    JSON.stringify({ app: "crm", version: 2, exportedAt: new Date().toISOString(), settings: S, leads: db.leads }), "application/json");

  // Accepts v2 backups (settings + leads) and the older leads-only format.
  const restore = async (file: File) => {
    try {
      const j = JSON.parse(await file.text());
      const raw: unknown[] = Array.isArray(j?.leads) ? j.leads : Array.isArray(j) ? j : [];
      if (!raw.length || !raw.every((l: any) => l && l.id && Array.isArray(l.history))) throw new Error("that file isn't a CRM backup");
      const restoredSettings = j?.settings ? normalizeSettings(j.settings) : null;
      const target = restoredSettings ?? S;
      const leadsIn = raw.map((l) => normalizeLead(l, target));
      const what = `${plural(leadsIn.length, "lead")}${restoredSettings ? " and its settings" : ""}`;
      if (!window.confirm(`Replace the ${plural(db.leads.length, "lead")} here with the ${what} in ${file.name}?`)) return;
      await db.replaceAll(leadsIn);
      if (restoredSettings) onRestoreSettings(restoredSettings);
      setMsg(`Restored ${what} from ${file.name}.`);
    } catch (e: any) {
      setMsg(`Couldn't restore: ${e?.message || e}`);
    }
  };

  const chips: { key: Filter; label: string; n: number }[] = [
    { key: "all", label: "All", n: leads.length },
    { key: "queue", label: "In queue", n: inQueue },
    { key: "scheduled", label: "Calls scheduled", n: scheduled.length },
    { key: "overdue", label: "Follow-up overdue", n: overdue },
    ...S.outcomes.map((o) => ({ key: `o:${o.key}`, label: o.label, n: counts[o.key] ?? 0 })),
  ];
  const filteredNote = filter !== "all" || q;

  return (
    <div {...imp.dropProps}>
      <div className="page-head">
        <div>
          <h1>Leads</h1>
          <p className="num">{plural(leads.length, "matching lead")} of {db.leads.length.toLocaleString()} · {inQueue.toLocaleString()} in queue · {plural(scheduled.length, "call")} scheduled</p>
        </div>
        <div className="row">
          <button className="btn btn--primary" onClick={onNew}>Add lead</button>
          <button className="btn" onClick={imp.pick}>Import CSV</button>
          <button className="btn" onClick={() => exportCsv(rows, `leads-${stamp()}.csv`)} disabled={!rows.length}>Export {rows.length === db.leads.length ? "all" : "these"}</button>
          <button className="btn btn--quiet" onClick={backup} disabled={!db.leads.length} title="Download everything (leads, history, follow-ups and settings) as one file">Backup</button>
          <button className="btn btn--quiet" onClick={() => restoreInput.current?.click()}>Restore</button>
          <input ref={restoreInput} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void restore(f); e.target.value = ""; }} />
        </div>
      </div>

      {(imp.error || msg) && <p className={`note-line ${imp.error || msg.startsWith("Couldn't") ? "note-line--bad" : "note-line--ok"}`} style={{ marginTop: 0 }}>{imp.error || msg}</p>}
      {imp.over && <div className="drop drop--over empty" style={{ padding: 24, marginBottom: 12 }}>Drop the CSV to import it</div>}

      <div className="filters">
        {chips.filter((c) => c.n > 0 || c.key === filter || ["all", "queue"].includes(c.key)).map((c) => (
          <button key={c.key} className="filter" aria-pressed={filter === c.key} onClick={() => { setFilter(c.key); setLimit(200); setMsg(""); }}>
            {c.label} <span className="num">{c.n.toLocaleString()}</span>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <input className="input" placeholder="Search name, contact, email, city, phone, tag, notes" value={q} onChange={(e) => { setQ(e.target.value); setLimit(200); }} aria-label="Search leads" />
      </div>

      {rows.length > 0 && db.leads.length > 0 && (
        <div className="bulk">
          <span><b className="num">{plural(rows.length, "lead")}</b>{filteredNote ? " shown" : ""}{selectedOutcome ? ` marked ${outcomeLabel(S, selectedOutcome)}` : ""}:</span>
          {selectedOutcome && <button className="btn btn--sm btn--primary" onClick={requeueAll} title="Puts them at the back of the queue">Call these again</button>}
          <select className="select select--sm" value="" aria-label="Move these leads to a stage" onChange={(e) => bulkStage(e.target.value)}>
            <option value="">Move to stage…</option>
            {S.stages.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
          <span className="row" style={{ gap: 4 }}>
            <input className="input input--sm" list="tag-suggestions" placeholder="tag" value={tagDraft} onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") bulkTag(); }} aria-label="Tag to add" style={{ width: 110 }} />
            <button className="btn btn--sm" onClick={bulkTag} disabled={!tagDraft.trim()}>Add tag</button>
          </span>
          {filteredNote && <button className="btn btn--sm btn--quiet btn--danger" onClick={bulkDelete}>Delete these</button>}
          <datalist id="tag-suggestions">{S.tagSuggestions.map((t) => <option key={t} value={t} />)}</datalist>
        </div>
      )}

      {db.leads.length === 0 ? (
        <div className="sheet empty">
          <h2>No leads yet</h2>
          <p>Import a CSV with at least a phone column, or add a lead by hand. Name, contact, email, industry, city, website, value, stage, tags and your custom fields are picked up automatically.</p>
          <div className="row" style={{ justifyContent: "center" }}>
            <button className="btn btn--primary" onClick={imp.pick}>Choose a CSV</button>
            <button className="btn" onClick={onNew}>Add a lead</button>
          </div>
        </div>
      ) : (
        <div className="sheet" style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>{S.businessLabel}</th>
                <th>Phone</th>
                <th>Stage</th>
                <th className="right">{S.valueLabel}</th>
                <th>Next step</th>
                <th>Last outcome</th>
                <th className="right">Calls</th>
                <th>Last touch</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((l) => {
                const next = nextFollowUp(l);
                return (
                  <tr key={l.id} onClick={() => onOpen(l.id)} title="Open details">
                    <td>
                      <div className="t-name">{l.business || <span className="muted">(no name)</span>}</div>
                      <div className="t-sub">{[l.owner, l.industry, l.area].filter(Boolean).join(" · ")}</div>
                      {l.tags.length > 0 && <div className="t-tags">{l.tags.map((t) => <span key={t} className="pill pill--tag">#{t}</span>)}</div>}
                    </td>
                    <td className="mono">{prettyPhone(l.phone || l.e164)}</td>
                    <td><span className={`stage stage--${S.stages.find((s) => s.key === l.stage)?.kind ?? "open"}`}>{stageLabel(S, l.stage)}</span></td>
                    <td className="right num">{formatValue(S, l.value)}</td>
                    <td className={next && next.at <= now ? "t-due" : "t-sub"}>{next ? `${followUpKindLabel(next.kind)} ${when(next.at, now, clockZone)}` : l.status === "queued" && l.e164 ? "In call queue" : ""}</td>
                    <td className="t-sub">{l.outcome ? outcomeLabel(S, l.outcome) : ""}</td>
                    <td className="right num">{l.attempts || ""}</td>
                    <td className="t-sub">{ago(lastTouch(l), now)}</td>
                    <td className="right">
                      {l.e164 && <button className="btn btn--quiet btn--sm" onClick={(e) => { e.stopPropagation(); onCall(l.id); }} title="Open on the Call screen">Call</button>}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={9} className="muted" style={{ padding: 24, textAlign: "center" }}>Nothing matches these filters.</td></tr>}
            </tbody>
          </table>
          {rows.length > limit && <div className="more"><button className="btn btn--sm" onClick={() => setLimit(limit + 500)}>Show {Math.min(500, rows.length - limit)} more of {rows.length.toLocaleString()}</button></div>}
        </div>
      )}
      {imp.ui}
    </div>
  );
}

const lastTouch = (l: Lead) => l.history.length ? l.history[l.history.length - 1].at : null;

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
