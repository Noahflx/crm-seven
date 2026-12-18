import type { Lead } from "./types";

export type LeadSort = "queue" | "niche" | "business" | "value" | "updated";
export type LeadFilters = { niche: string; zone: string; sort: LeadSort; stage: string; tag: string };
export const DEFAULT_FILTERS: LeadFilters = { niche: "all", zone: "all", sort: "queue", stage: "all", tag: "all" };
export const isFiltered = (f: LeadFilters) => f.niche !== "all" || f.zone !== "all" || f.stage !== "all" || f.tag !== "all";
export const ZONES = [
  { key: "eastern", label: "Eastern (ET)", timeZone: "America/New_York" },
  { key: "central", label: "Central (CT)", timeZone: "America/Chicago" },
  { key: "mountain", label: "Mountain (MT)", timeZone: "America/Denver" },
  { key: "arizona", label: "Arizona (MST)", timeZone: "America/Phoenix" },
  { key: "pacific", label: "Pacific (PT)", timeZone: "America/Los_Angeles" },
  { key: "alaska", label: "Alaska", timeZone: "America/Anchorage" },
  { key: "hawaii", label: "Hawaii", timeZone: "Pacific/Honolulu" },
];

const zoneCache = new Map<string, string>();
export function validTimeZone(value: string | undefined): string {
  if (!value) return "";
  const cached = zoneCache.get(value);
  if (cached !== undefined) return cached;
  const alias: Record<string, string> = {
    et: "America/New_York", est: "America/New_York", edt: "America/New_York", eastern: "America/New_York",
    ct: "America/Chicago", cst: "America/Chicago", cdt: "America/Chicago", central: "America/Chicago",
    mt: "America/Denver", mst: "America/Denver", mdt: "America/Denver", mountain: "America/Denver",
    pt: "America/Los_Angeles", pst: "America/Los_Angeles", pdt: "America/Los_Angeles", pacific: "America/Los_Angeles",
  };
  let result = "";
  try { result = new Intl.DateTimeFormat("en-US", { timeZone: alias[value.trim().toLowerCase()] || value.trim() }).resolvedOptions().timeZone; } catch { /* unknown stays unknown */ }
  zoneCache.set(value, result);
  return result;
}

export function leadTimeZone(lead: Lead): string {
  const extra = lead.extra || {};
  const explicit = lead.timeZone || extra["Time Zone"] || extra["Timezone"] || extra["time_zone"] || extra["timezone"];
  return explicit ? validTimeZone(explicit) : "";
}

export function zoneGroup(zone: string): string {
  if (!zone) return "unknown";
  if (/New_York|Detroit|Indiana\/(Indianapolis|Marengo|Petersburg|Vevay|Vincennes|Winamac)|Indianapolis|Kentucky|Louisville/.test(zone)) return "eastern";
  if (/Chicago|Menominee|Indiana\/(Knox|Tell_City)|North_Dakota/.test(zone)) return "central";
  if (/Phoenix|Creston|Dawson_Creek|Fort_Nelson/.test(zone)) return "arizona";
  if (/Denver|Boise|Edmonton/.test(zone)) return "mountain";
  if (/Los_Angeles|Vancouver/.test(zone)) return "pacific";
  if (/Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak/.test(zone)) return "alaska";
  if (/Honolulu/.test(zone)) return "hawaii";
  return "other";
}

export function nicheOf(lead: Lead): string { return lead.industry.trim() || "Unspecified"; }
export function matchesLead(lead: Lead, filters: LeadFilters): boolean {
  return (filters.niche === "all" || nicheOf(lead) === filters.niche)
    && (filters.zone === "all" || zoneGroup(leadTimeZone(lead)) === filters.zone)
    && (!filters.stage || filters.stage === "all" || lead.stage === filters.stage)
    && (!filters.tag || filters.tag === "all" || (lead.tags ?? []).includes(filters.tag));
}

export function compareLeads(a: Lead, b: Lead, sort: LeadSort): number {
  if (sort === "niche") return nicheOf(a).localeCompare(nicheOf(b)) || a.business.localeCompare(b.business);
  if (sort === "business") return a.business.localeCompare(b.business);
  if (sort === "value") return (b.value ?? -Infinity) - (a.value ?? -Infinity);
  if (sort === "updated") return b.updatedAt - a.updatedAt;
  return 0;
}

export function filteredQueue(queue: Lead[], filters: LeadFilters, now: number): Lead[] {
  return queue.filter((l) => matchesLead(l, filters)).sort((a, b) => {
    // Due callbacks keep priority even when the rest of the queue is alphabetized.
    const da = a.callbackAt != null && a.callbackAt <= now;
    const db = b.callbackAt != null && b.callbackAt <= now;
    if (da !== db) return da ? -1 : 1;
    if (da && db) return a.callbackAt! - b.callbackAt! || a.queueAt - b.queueAt;
    return compareLeads(a, b, filters.sort) || a.queueAt - b.queueAt;
  });
}

export function clockTime(ts: number, timeZone: string): string {
  return new Date(ts).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

export function localDateTime(ts: number, timeZone: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(ts).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// Convert a wall-clock choice to UTC without depending on the Mac's timezone.
// Reject non-existent spring-forward times instead of silently changing them.
export function timestampAtLocal(value: string, timeZone: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const wall = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(wall)) return null;
  let guess = wall;
  for (let i = 0; i < 4; i++) {
    const displayed = Date.parse(`${localDateTime(guess, timeZone)}:00Z`);
    const next = guess + wall - displayed;
    if (next === guess) break;
    guess = next;
  }
  return localDateTime(guess, timeZone) === value ? guess : null;
}

export function tomorrowNine(now: number, timeZone: string): number {
  const date = localDateTime(now, timeZone).slice(0, 10);
  const next = new Date(Date.parse(`${date}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10);
  return timestampAtLocal(`${next}T09:00`, timeZone)!;
}
