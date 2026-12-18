"use client";
import { useEffect, useState } from "react";
import { historyText } from "@/lib/history";
import { normalizeLead, withActivity, withFollowUp, withFollowUpDone, withFollowUpRemoved, withFollowUpSnoozed, withNote, withStage, daysAt } from "@/lib/queue";
import { toE164 } from "@/lib/phone";
import { when } from "@/lib/format";
import { formatValue, outcomeLabel, type Settings } from "@/lib/settings";
import { FOLLOW_UP_KINDS, followUpKindLabel, type FollowUpKind, type Lead } from "@/lib/types";
import FollowUpPicker from "./FollowUpPicker";

export default function LeadDrawer({ lead, settings, clockZone, now, isNew, onSave, onClose, onCall, onDelete }: {
  lead: Lead; settings: Settings; clockZone: string; now: number; isNew?: boolean;
  onSave: (lead: Lead) => void; onClose: () => void; onCall: (id: string) => void; onDelete: (id: string) => void;
}) {
  const S = settings;
  const [draft, setDraft] = useState<Lead>(lead);
  const [tagInput, setTagInput] = useState("");
  const [activityKind, setActivityKind] = useState<FollowUpKind | "note">("note");
  const [activityText, setActivityText] = useState("");
  const [err, setErr] = useState("");
  // Follow the stored lead when it changes underneath (e.g. a call was logged).
  useEffect(() => { if (!isNew) setDraft((d) => ({ ...lead, ...pickEdits(d, lead) })); }, [lead]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const set = (patch: Partial<Lead>) => setDraft((d) => ({ ...d, ...patch }));
  // Changes that create history (stage, follow-ups, activity) save immediately.
  const commit = (next: Lead) => {
    const e164 = next.phone.trim() ? toE164(next.phone) : "";
    const fixed = e164 || !next.phone.trim() ? { ...next, e164: e164 || next.e164 } : next;
    setDraft(fixed);
    if (!isNew) onSave(fixed);
  };

  const save = () => {
    const phone = draft.phone.trim();
    const e164 = phone ? toE164(phone) ?? "" : "";
    if (phone && !e164) { setErr("That phone number doesn't look valid. Use a 10-digit US number or +country format."); return; }
    if (!draft.business.trim() && !draft.owner.trim() && !phone && !draft.email.trim()) { setErr("Give the lead at least a name, phone or email."); return; }
    const t = Date.now();
    onSave(normalizeLead({ ...draft, phone, e164, business: draft.business.trim(), owner: draft.owner.trim(), email: draft.email.trim(), updatedAt: t }, S));
    onClose();
  };

  const addTag = (raw: string) => {
    const tag = raw.trim().replace(/^#/, "");
    if (tag && !draft.tags.includes(tag)) set({ tags: [...draft.tags, tag] });
    setTagInput("");
  };

  const logActivity = () => {
    const text = activityText.trim();
    if (!text) return;
    const t = Date.now();
    commit(activityKind === "note" ? withNote(draft, text, t) : withActivity(draft, activityKind, text, t));
    setActivityText("");
  };

  const pending = draft.followUps.filter((f) => f.doneAt == null).sort((a, b) => a.at - b.at);
  const timeline = [...draft.history].reverse();

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={isNew ? "New lead" : `Lead: ${draft.business || draft.owner}`}>
        <header className="drawer__head">
          <div>
            <h2>{isNew ? "New lead" : draft.business || draft.owner || "(no name)"}</h2>
            {!isNew && <p className="t-sub">{[draft.owner, draft.industry, draft.area].filter(Boolean).join(" · ")}{draft.outcome ? ` · last: ${outcomeLabel(S, draft.outcome)}` : ""}</p>}
          </div>
          <div className="row">
            {!isNew && draft.e164 && <button className="btn btn--primary btn--sm" onClick={() => { onSave(draft); onCall(draft.id); }}>Open on Call screen</button>}
            <button className="btn btn--quiet btn--sm" onClick={onClose} aria-label="Close">✕</button>
          </div>
        </header>

        <div className="drawer__body">
          <section className="section">
            <h3 className="section__title">Pipeline</h3>
            <div className="stage-picker" role="radiogroup" aria-label="Stage">
              {S.stages.map((s) => (
                <button key={s.key} type="button" role="radio" aria-checked={draft.stage === s.key} className={`stage-step stage-step--${s.kind}`}
                  onClick={() => (isNew ? set({ stage: s.key }) : commit(withStage(draft, s.key, Date.now())))}>{s.label}</button>
              ))}
            </div>
            <label className="field">
              <span>{S.valueLabel}</span>
              <input className="input" type="number" inputMode="decimal" value={draft.value ?? ""} placeholder={S.valueKind === "money" ? "0.00" : "0"}
                onChange={(e) => set({ value: e.target.value === "" ? null : Number(e.target.value) })} />
            </label>
          </section>

          {!isNew && (
            <section className="section">
              <h3 className="section__title">Follow-ups</h3>
              {pending.length === 0 && <p className="muted">Nothing scheduled. Every lead you're still working should have a next step.</p>}
              <ul className="fu-list">
                {pending.map((f) => (
                  <li key={f.id} className={f.at <= now ? "fu fu--due" : "fu"}>
                    <div>
                      <b>{followUpKindLabel(f.kind)}</b> {when(f.at, now, clockZone)}{f.auto ? <span className="t-sub"> · auto</span> : null}
                      {f.note && <div className="t-sub">{f.note}</div>}
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      <button className="btn btn--sm btn--primary" onClick={() => commit(withFollowUpDone(draft, f.id, Date.now()))}>Done</button>
                      <button className="btn btn--sm" onClick={() => commit(withFollowUpSnoozed(draft, f.id, daysAt(Date.now(), 1, S.followUpHour, clockZone), Date.now()))}>Tomorrow</button>
                      <button className="btn btn--sm btn--quiet" onClick={() => commit(withFollowUpRemoved(draft, f.id, Date.now()))} aria-label="Remove follow-up">✕</button>
                    </div>
                  </li>
                ))}
              </ul>
              <FollowUpPicker now={now} hour={S.followUpHour} clockZone={clockZone} compact
                onAdd={(f) => commit(withFollowUp(draft, f, Date.now()))} />
            </section>
          )}

          <section className="section">
            <h3 className="section__title">Details</h3>
            <div className="form-grid">
              <Field label={S.businessLabel} value={draft.business} onChange={(v) => set({ business: v })} autoFocus={isNew} />
              <Field label={S.contactLabel} value={draft.owner} onChange={(v) => set({ owner: v })} />
              <Field label="Phone" value={draft.phone || draft.e164} onChange={(v) => set({ phone: v })} type="tel" />
              <Field label="Email" value={draft.email} onChange={(v) => set({ email: v })} type="email" />
              <Field label="Industry" value={draft.industry} onChange={(v) => set({ industry: v })} />
              <Field label="City / area" value={draft.area} onChange={(v) => set({ area: v })} />
              <Field label="Website" value={draft.website} onChange={(v) => set({ website: v })} type="url" />
              <Field label="Time zone" value={draft.timeZone ?? ""} onChange={(v) => set({ timeZone: v })} placeholder="America/New_York" />
              {S.fields.map((f) => (
                f.type === "select" ? (
                  <label key={f.key} className="field"><span>{f.label}</span>
                    <select className="select" value={draft.fields[f.key] ?? ""} onChange={(e) => set({ fields: { ...draft.fields, [f.key]: e.target.value } })}>
                      <option value="">—</option>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </label>
                ) : (
                  <Field key={f.key} label={f.label} value={draft.fields[f.key] ?? ""} type={f.type === "number" ? "number" : f.type === "date" ? "date" : f.type === "url" ? "url" : "text"}
                    onChange={(v) => set({ fields: { ...draft.fields, [f.key]: v } })} />
                )
              ))}
            </div>
            <div className="field">
              <span>Tags</span>
              <div className="tags-edit">
                {draft.tags.map((t) => <button key={t} type="button" className="pill pill--tag" onClick={() => set({ tags: draft.tags.filter((x) => x !== t) })} title="Remove tag">#{t} ✕</button>)}
                <input className="input input--sm" list="drawer-tags" value={tagInput} placeholder="add tag" style={{ width: 120 }}
                  onChange={(e) => setTagInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTag(tagInput); } }} onBlur={() => tagInput && addTag(tagInput)} />
                <datalist id="drawer-tags">{S.tagSuggestions.filter((t) => !draft.tags.includes(t)).map((t) => <option key={t} value={t} />)}</datalist>
              </div>
            </div>
            <label className="field"><span>Notes</span>
              <textarea className="input" rows={3} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
            </label>
            {Object.keys(draft.extra).length > 0 && (
              <details className="details"><summary>Other imported columns ({Object.keys(draft.extra).length})</summary>
                <dl>{Object.entries(draft.extra).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
              </details>
            )}
            {err && <p className="note-line note-line--bad">{err}</p>}
            <div className="row">
              <button className="btn btn--primary" onClick={save}>{isNew ? "Add lead" : "Save details"}</button>
              <button className="btn btn--quiet" onClick={onClose}>{isNew ? "Cancel" : "Close"}</button>
              {!isNew && <button className="btn btn--quiet btn--danger" style={{ marginLeft: "auto" }}
                onClick={() => { if (window.confirm(`Delete ${draft.business || "this lead"} and its history?`)) onDelete(draft.id); }}>Delete lead</button>}
            </div>
          </section>

          {!isNew && (
            <section className="section">
              <h3 className="section__title">Activity</h3>
              <div className="row" style={{ gap: 6, alignItems: "stretch" }}>
                <select className="select select--sm" value={activityKind} onChange={(e) => setActivityKind(e.target.value as FollowUpKind | "note")} aria-label="Activity type">
                  <option value="note">Note</option>
                  {FOLLOW_UP_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label === "To-do" ? "Task done" : `${k.label} logged`}</option>)}
                </select>
                <input className="input" style={{ flex: 1 }} placeholder="What happened?" value={activityText} onChange={(e) => setActivityText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") logActivity(); }} />
                <button className="btn btn--sm" onClick={logActivity} disabled={!activityText.trim()}>Log</button>
              </div>
              <ol className="timeline">
                {timeline.length === 0 && <li className="muted">No activity yet.</li>}
                {timeline.map((h, i) => (
                  <li key={i}><span className="timeline__when mono">{new Date(h.at).toLocaleString("en-US", { timeZone: clockZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                    <span>{historyText(h, S, clockZone, now)}</span></li>
                ))}
              </ol>
              <p className="t-sub">Added {new Date(draft.createdAt).toLocaleDateString()} · {draft.source} · {draft.attempts} call{draft.attempts === 1 ? "" : "s"}{draft.value != null ? ` · ${formatValue(S, draft.value)}` : ""}</p>
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}

// Keep unsaved form edits when the underlying lead refreshes.
function pickEdits(d: Lead, base: Lead): Partial<Lead> {
  const keys = ["business", "owner", "phone", "email", "industry", "area", "website", "timeZone", "notes", "value", "tags", "fields"] as const;
  const out: Partial<Lead> = {};
  for (const k of keys) if (JSON.stringify(d[k]) !== JSON.stringify(base[k])) (out as any)[k] = d[k];
  return out;
}

function Field({ label, value, onChange, type = "text", placeholder, autoFocus }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; autoFocus?: boolean;
}) {
  return (
    <label className="field"><span>{label}</span>
      <input className="input" type={type} value={value} placeholder={placeholder} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
