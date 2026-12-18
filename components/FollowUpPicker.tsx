"use client";
import { useState } from "react";
import { daysAt } from "@/lib/queue";
import { localDateTime, timestampAtLocal } from "@/lib/leadFilters";
import { FOLLOW_UP_KINDS, type FollowUpKind } from "@/lib/types";

// Quick picks for "when": in an hour, later today, tomorrow, in 3 days, next week, or exact.
export function quickTimes(now: number, hour: number, tz: string) {
  const later = Math.max(now + 3 * 3600_000, daysAt(now, 0, 0, tz));
  return [
    { label: "In 1 hour", at: now + 3600_000 },
    { label: "In 3 hours", at: later },
    { label: "Tomorrow", at: daysAt(now, 1, hour, tz) },
    { label: "In 3 days", at: daysAt(now, 3, hour, tz) },
    { label: "Next week", at: daysAt(now, 7, hour, tz) },
    { label: "In 2 weeks", at: daysAt(now, 14, hour, tz) },
  ];
}

export default function FollowUpPicker({ now, hour, clockZone, onAdd, compact }: {
  now: number; hour: number; clockZone: string; compact?: boolean;
  onAdd: (f: { kind: FollowUpKind; at: number; note: string }) => void;
}) {
  const [kind, setKind] = useState<FollowUpKind>("call");
  const [note, setNote] = useState("");
  const [custom, setCustom] = useState(() => localDateTime(daysAt(now, 1, hour, clockZone), clockZone));
  const [err, setErr] = useState("");
  const add = (at: number | null) => {
    if (at == null) { setErr("That time doesn't exist in this timezone (clock change). Pick another."); return; }
    setErr("");
    onAdd({ kind, at, note });
    setNote("");
  };
  return (
    <div className={`fu-picker${compact ? " fu-picker--compact" : ""}`}>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {FOLLOW_UP_KINDS.map((k) => (
          <button key={k.key} type="button" className="filter" aria-pressed={kind === k.key} onClick={() => setKind(k.key)}>{k.label}</button>
        ))}
      </div>
      <input className="input" placeholder="What's the next step? (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Follow-up note" />
      <div className="quick">
        {quickTimes(now, hour, clockZone).map((q) => <button key={q.label} type="button" className="btn btn--sm" onClick={() => add(q.at)}>{q.label}</button>)}
      </div>
      <div className="row" style={{ gap: 6 }}>
        <input className="input input--sm" type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Exact follow-up time" />
        <button type="button" className="btn btn--sm btn--primary" onClick={() => add(timestampAtLocal(custom, clockZone))}>Schedule</button>
      </div>
      {err && <p className="note-line note-line--bad">{err}</p>}
    </div>
  );
}
