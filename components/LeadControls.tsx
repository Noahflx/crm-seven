"use client";
import { useMemo } from "react";
import { clockTime, nicheOf, ZONES, type LeadFilters, type LeadSort } from "@/lib/leadFilters";
import type { Settings } from "@/lib/settings";
import type { Lead } from "@/lib/types";

export default function LeadControls({ leads, settings, filters, onChange, clockZone, onClockZone, now, disabled, count }: {
  leads: Lead[]; settings: Settings; filters: LeadFilters; onChange: (next: LeadFilters) => void;
  clockZone: string; onClockZone: (zone: string) => void; now: number; disabled: boolean; count: number;
}) {
  const niches = useMemo(() => [...new Set(leads.map(nicheOf))].sort(), [leads]);
  const tags = useMemo(() => [...new Set(leads.flatMap((l) => l.tags))].sort(), [leads]);
  const showNiche = niches.length > 1 || filters.niche !== "all";
  return (
    <section className="lead-controls" aria-label="Lead filters">
      {showNiche && <label>Industry
        <select className="select" aria-label="Filter by industry" value={filters.niche} disabled={disabled}
          onChange={(e) => onChange({ ...filters, niche: e.target.value })}>
          <option value="all">All industries</option>
          {niches.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>}
      <label>Stage
        <select className="select" aria-label="Filter by stage" value={filters.stage ?? "all"} disabled={disabled}
          onChange={(e) => onChange({ ...filters, stage: e.target.value })}>
          <option value="all">All stages</option>
          {settings.stages.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </label>
      {(tags.length > 0 || (filters.tag && filters.tag !== "all")) && <label>Tag
        <select className="select" aria-label="Filter by tag" value={filters.tag ?? "all"} disabled={disabled}
          onChange={(e) => onChange({ ...filters, tag: e.target.value })}>
          <option value="all">Any tag</option>
          {tags.map((t) => <option key={t} value={t}>#{t}</option>)}
        </select>
      </label>}
      <label>Lead timezone
        <select className="select" aria-label="Filter by timezone" value={filters.zone} disabled={disabled}
          onChange={(e) => onChange({ ...filters, zone: e.target.value })}>
          <option value="all">All timezones</option>
          {ZONES.map((z) => <option key={z.key} value={z.key}>{z.label}</option>)}
          <option value="other">Other timezone</option><option value="unknown">Timezone unknown</option>
        </select>
      </label>
      <label>Sort by
        <select className="select" aria-label="Sort leads" value={filters.sort} disabled={disabled}
          onChange={(e) => onChange({ ...filters, sort: e.target.value as LeadSort })}>
          <option value="queue">Queue order</option><option value="business">{settings.businessLabel} A–Z</option><option value="niche">Industry A–Z</option>
          <option value="value">{settings.valueLabel} (high first)</option><option value="updated">Recently updated</option>
        </select>
      </label>
      <label>Your clock
        <select className="select" aria-label="Clock and callback timezone" value={clockZone} disabled={disabled} onChange={(e) => onClockZone(e.target.value)}>
          {!ZONES.some((z) => z.timeZone === clockZone) && <option value={clockZone}>{clockZone.replaceAll("_", " ")}</option>}
          {ZONES.map((z) => <option key={z.key} value={z.timeZone}>{z.label}</option>)}
        </select>
      </label>
      <div className="lead-controls__summary" role="status">
        <b className="mono">{clockTime(now, clockZone)}</b>
        <span>{count.toLocaleString()} matching leads · filters apply to every tab</span>
      </div>
    </section>
  );
}
