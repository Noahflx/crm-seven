"use client";
import { useMemo, useState } from "react";
import { when } from "@/lib/format";
import { dayStats, nextFollowUp, weekStats, withStage } from "@/lib/queue";
import { formatValue, outcomeLabel, type Settings } from "@/lib/settings";
import { followUpKindLabel, type Lead } from "@/lib/types";
import type { LeadsApi } from "./useLeads";

const PER_COLUMN = 60;

export default function PipelineView({ db, leads, settings, clockZone, now, onOpen }: {
  db: LeadsApi; leads: Lead[]; settings: Settings; clockZone: string; now: number; onOpen: (id: string) => void;
}) {
  const S = settings;
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [hideUntouched, setHideUntouched] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const firstKey = S.stages[0]?.key;

  const columns = useMemo(() => {
    const by = new Map<string, Lead[]>(S.stages.map((s) => [s.key, []]));
    for (const l of leads) (by.get(l.stage) ?? by.get(firstKey)!)?.push(l);
    for (const list of by.values()) list.sort((a, b) => (nextFollowUp(a)?.at ?? Infinity) - (nextFollowUp(b)?.at ?? Infinity) || b.updatedAt - a.updatedAt);
    return by;
  }, [leads, S.stages, firstKey]);

  const today = useMemo(() => dayStats(db.leads, now, S, clockZone), [db.leads, now, S, clockZone]);
  const week = useMemo(() => weekStats(db.leads, now, S, clockZone), [db.leads, now, S, clockZone]);
  const openValue = useMemo(() => leads.filter((l) => S.stages.find((s) => s.key === l.stage)?.kind === "open").reduce((n, l) => n + (l.value ?? 0), 0), [leads, S.stages]);
  const wonValue = useMemo(() => leads.filter((l) => S.stages.find((s) => s.key === l.stage)?.kind === "won").reduce((n, l) => n + (l.value ?? 0), 0), [leads, S.stages]);

  const move = (id: string, stage: string) => db.mutate([id], (l) => (l.stage === stage ? l : withStage(l, stage, Date.now())));
  const rate = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Pipeline</h1>
          <p className="num">{formatValue(S, openValue) || "0"} open · {formatValue(S, wonValue) || "0"} won · drag a card to change its stage</p>
        </div>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={hideUntouched} onChange={(e) => setHideUntouched(e.target.checked)} />
          <span className="t-sub">Hide never-called leads in {S.stages[0]?.label}</span>
        </label>
      </div>

      <div className="stat-row">
        <Stat label="Dials today" value={today.dials} sub={`${week.dials} in 7 days`} />
        <Stat label="Conversations" value={today.talks} sub={`${rate(today.talks, today.dials)} connect · ${week.talks} in 7 days`} />
        <Stat label="Wins" value={today.wins} sub={`${week.wins} in 7 days`} />
        <Stat label={S.valueLabel} value={formatValue(S, today.value) || "0"} sub={`${formatValue(S, week.value) || "0"} in 7 days`} />
        <Stat label="Follow-ups done" value={today.followUpsDone} sub={`${week.followUpsDone} in 7 days`} />
        <Stat label="Leads added" value={today.added} sub={`${week.added} in 7 days`} />
      </div>
      {Object.keys(week.byOutcome).length > 0 && (
        <p className="t-sub" style={{ margin: "4px 0 16px" }}>Last 7 days: {Object.entries(week.byOutcome).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${outcomeLabel(S, k)} ${n}`).join(" · ")}</p>
      )}

      <div className="board">
        {S.stages.map((s, i) => {
          const all = columns.get(s.key) ?? [];
          const list = i === 0 && hideUntouched ? all.filter((l) => l.history.length > 0 || l.followUps.length > 0 || l.value != null) : all;
          const total = all.reduce((n, l) => n + (l.value ?? 0), 0);
          const shown = expanded[s.key] ? list : list.slice(0, PER_COLUMN);
          return (
            <section key={s.key} className={`col col--${s.kind}${over === s.key ? " col--over" : ""}`}
              onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(s.key); } }}
              onDragLeave={() => setOver((o) => (o === s.key ? null : o))}
              onDrop={(e) => { e.preventDefault(); if (drag) move(drag, s.key); setDrag(null); setOver(null); }}>
              <header className="col__head">
                <b>{s.label}</b>
                <span className="num">{all.length.toLocaleString()}{total ? ` · ${formatValue(S, total)}` : ""}</span>
              </header>
              <div className="col__cards">
                {i === 0 && hideUntouched && all.length > list.length && <p className="t-sub" style={{ padding: "0 4px" }}>{(all.length - list.length).toLocaleString()} untouched leads hidden</p>}
                {shown.map((l) => {
                  const next = nextFollowUp(l);
                  return (
                    <article key={l.id} className={`card${drag === l.id ? " card--drag" : ""}`} draggable
                      onDragStart={(e) => { setDrag(l.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", l.id); }}
                      onDragEnd={() => { setDrag(null); setOver(null); }}
                      onClick={() => onOpen(l.id)}>
                      <div className="t-name">{l.business || l.owner || "(no name)"}</div>
                      {(l.owner && l.owner !== l.business) && <div className="t-sub">{l.owner}</div>}
                      <div className="card__meta">
                        {l.value != null && <span className="pill pill--value">{formatValue(S, l.value)}</span>}
                        {next && <span className={`pill${next.at <= now ? " pill--due" : ""}`}>{followUpKindLabel(next.kind)} {when(next.at, now, clockZone)}</span>}
                        {l.tags.slice(0, 2).map((t) => <span key={t} className="pill pill--tag">#{t}</span>)}
                      </div>
                      <select className="select select--sm card__move" value={l.stage} aria-label="Move to stage" onClick={(e) => e.stopPropagation()} onChange={(e) => move(l.id, e.target.value)}>
                        {S.stages.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                      </select>
                    </article>
                  );
                })}
                {list.length > shown.length && <button className="btn btn--sm btn--quiet" onClick={() => setExpanded({ ...expanded, [s.key]: true })}>Show {list.length - shown.length} more</button>}
                {list.length === 0 && <p className="t-sub" style={{ padding: 8 }}>Empty</p>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: number | string; sub: string }) {
  return (
    <div className="stat">
      <div className="stat__label">{label}</div>
      <div className="stat__value num">{typeof value === "number" ? value.toLocaleString() : value}</div>
      <div className="t-sub">{sub}</div>
    </div>
  );
}
