"use client";
import { useMemo, useState } from "react";
import { prettyPhone } from "@/lib/phone";
import { when } from "@/lib/format";
import { daysAt, followUpGroups, withFollowUpDone, withFollowUpSnoozed, type FollowUpRow } from "@/lib/queue";
import { localDateTime, timestampAtLocal } from "@/lib/leadFilters";
import { stageLabel, type Settings } from "@/lib/settings";
import { FOLLOW_UP_KINDS, followUpKindLabel, type FollowUpKind, type Lead } from "@/lib/types";
import type { LeadsApi } from "./useLeads";

type Section = { key: "overdue" | "today" | "upcoming" | "later" | "done"; title: string; hint: string };
const SECTIONS: Section[] = [
  { key: "overdue", title: "Overdue", hint: "Past due — clear these first" },
  { key: "today", title: "Later today", hint: "" },
  { key: "upcoming", title: "Next 7 days", hint: "" },
  { key: "later", title: "Later", hint: "" },
  { key: "done", title: "Done this week", hint: "" },
];

export default function FollowUpsView({ db, leads, settings, clockZone, now, onOpen, onCall }: {
  db: LeadsApi; leads: Lead[]; settings: Settings; clockZone: string; now: number;
  onOpen: (id: string) => void; onCall: (id: string) => void;
}) {
  const S = settings;
  const [kind, setKind] = useState<FollowUpKind | "all">("all");
  const [showDone, setShowDone] = useState(false);
  const groups = useMemo(() => followUpGroups(leads, now, clockZone), [leads, now, clockZone]);
  const pick = (rows: FollowUpRow[]) => (kind === "all" ? rows : rows.filter((r) => r.f.kind === kind));
  const dueNow = groups.overdue.length + groups.today.length;
  const pendingAll = groups.overdue.length + groups.today.length + groups.upcoming.length + groups.later.length;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Follow-ups</h1>
          <p className="num">{groups.overdue.length} overdue · {groups.today.length} later today · {groups.upcoming.length} this week · {groups.done.length} done in the last 7 days</p>
        </div>
      </div>

      <div className="filters">
        <button className="filter" aria-pressed={kind === "all"} onClick={() => setKind("all")}>All <span className="num">{pendingAll}</span></button>
        {FOLLOW_UP_KINDS.map((k) => {
          const n = [...groups.overdue, ...groups.today, ...groups.upcoming, ...groups.later].filter((r) => r.f.kind === k.key).length;
          return n > 0 || kind === k.key ? <button key={k.key} className="filter" aria-pressed={kind === k.key} onClick={() => setKind(k.key)}>{k.label} <span className="num">{n}</span></button> : null;
        })}
      </div>

      {pendingAll === 0 && (
        <div className="sheet empty">
          <h2>{groups.done.length ? "All caught up" : "No follow-ups yet"}</h2>
          <p>Follow-ups are created when you log an outcome that has a next step (Settings → Outcomes), when you pick a callback time, or by hand from any lead. Due call follow-ups jump to the top of the call queue.</p>
        </div>
      )}
      {pendingAll > 0 && dueNow === 0 && <p className="note-line note-line--ok">Nothing due today.</p>}

      {SECTIONS.map((sec) => {
        const rows = pick(groups[sec.key]);
        if (!rows.length) return null;
        if (sec.key === "done" && !showDone) {
          return <button key={sec.key} className="btn btn--quiet btn--sm" style={{ marginTop: 12 }} onClick={() => setShowDone(true)}>Show {rows.length} done this week</button>;
        }
        return (
          <section key={sec.key} className={`fu-section fu-section--${sec.key}`}>
            <h2 className="section__title">{sec.title} <span className="num">{rows.length}</span>{sec.hint && <span className="t-sub"> · {sec.hint}</span>}</h2>
            <div className="sheet">
              {rows.map((r) => <Row key={r.f.id} r={r} S={S} db={db} now={now} clockZone={clockZone} onOpen={onOpen} onCall={onCall} done={sec.key === "done"} />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Row({ r, S, db, now, clockZone, onOpen, onCall, done }: {
  r: FollowUpRow; S: Settings; db: LeadsApi; now: number; clockZone: string; done: boolean;
  onOpen: (id: string) => void; onCall: (id: string) => void;
}) {
  const { lead, f } = r;
  const [mode, setMode] = useState<"" | "done" | "snooze">("");
  const [note, setNote] = useState("");
  const [custom, setCustom] = useState(() => localDateTime(daysAt(now, 1, S.followUpHour, clockZone), clockZone));
  const finish = () => { db.mutate([lead.id], (l) => withFollowUpDone(l, f.id, Date.now(), note)); setMode(""); setNote(""); };
  const snooze = (at: number | null) => { if (at == null) return; db.mutate([lead.id], (l) => withFollowUpSnoozed(l, f.id, at, Date.now())); setMode(""); };
  const t = Date.now();
  const snoozes = [
    { label: "1 hour", at: t + 3600_000 },
    { label: "Tomorrow", at: daysAt(t, 1, S.followUpHour, clockZone) },
    { label: "3 days", at: daysAt(t, 3, S.followUpHour, clockZone) },
    { label: "Next week", at: daysAt(t, 7, S.followUpHour, clockZone) },
  ];
  const contact = f.kind === "email" && lead.email ? <a href={`mailto:${lead.email}`} onClick={(e) => e.stopPropagation()}>{lead.email}</a>
    : (f.kind === "text" || f.kind === "call") && lead.e164 ? <span className="mono">{prettyPhone(lead.phone || lead.e164)}</span> : null;

  return (
    <div className={`fu-row${!done && f.at <= now ? " fu-row--due" : ""}`}>
      <div className="fu-row__main" onClick={() => onOpen(lead.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onOpen(lead.id); }}>
        <span className={`fu-kind fu-kind--${f.kind}`}>{followUpKindLabel(f.kind)}</span>
        <div>
          <div className="t-name">{lead.business || lead.owner || "(no name)"} <span className="t-sub">· {stageLabel(S, lead.stage)}</span></div>
          <div className="t-sub">{[lead.owner && lead.owner !== lead.business ? lead.owner : "", f.note].filter(Boolean).join(" · ")}{contact ? <> · {contact}</> : null}</div>
        </div>
        <div className={`fu-when${!done && f.at <= now ? " t-due" : ""}`}>{done ? `done ${when(f.doneAt!, now, clockZone)}` : when(f.at, now, clockZone)}</div>
      </div>
      {!done && (
        <div className="fu-row__actions">
          {mode === "" && <>
            {f.kind === "call" && lead.e164 && <button className="btn btn--sm btn--primary" onClick={() => onCall(lead.id)}>Call now</button>}
            {f.kind === "email" && lead.email && <a className="btn btn--sm" href={`mailto:${lead.email}`}>Email</a>}
            {f.kind === "text" && lead.e164 && <a className="btn btn--sm" href={`sms:${lead.e164}`}>Text</a>}
            <button className="btn btn--sm" onClick={() => setMode("done")}>Done</button>
            <button className="btn btn--sm btn--quiet" onClick={() => setMode("snooze")}>Snooze</button>
          </>}
          {mode === "done" && <>
            <input className="input input--sm" autoFocus placeholder="How did it go? (optional)" value={note} onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") finish(); if (e.key === "Escape") setMode(""); }} style={{ width: 220 }} />
            <button className="btn btn--sm btn--primary" onClick={finish}>Mark done</button>
            <button className="btn btn--sm btn--quiet" onClick={() => setMode("")}>Cancel</button>
          </>}
          {mode === "snooze" && <>
            {snoozes.map((s) => <button key={s.label} className="btn btn--sm" onClick={() => snooze(s.at)}>{s.label}</button>)}
            <input className="input input--sm" type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Snooze until" />
            <button className="btn btn--sm btn--primary" onClick={() => snooze(timestampAtLocal(custom, clockZone))}>Set</button>
            <button className="btn btn--sm btn--quiet" onClick={() => setMode("")}>Cancel</button>
          </>}
        </div>
      )}
    </div>
  );
}
