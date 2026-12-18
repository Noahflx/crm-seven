import { test } from "node:test";
import assert from "node:assert/strict";
import { previewImport } from "../lib/csv";
import { DEFAULT_FILTERS, filteredQueue, leadTimeZone, localDateTime, matchesLead, timestampAtLocal, tomorrowNine, validTimeZone, zoneGroup } from "../lib/leadFilters";
import { blankLead, dayStats, queueOf, withCall } from "../lib/queue";
import { normalizeSettings } from "../lib/settings";
import { when } from "../lib/format";
import type { Lead } from "../lib/types";

const S = normalizeSettings(null);
const lead = (over: Partial<Lead> = {}): Lead => blankLead(S, 1, {
  id: "a", business: "A Roofing", owner: "Sample Owner", phone: "3035550100", e164: "+13035550100",
  industry: "Roofing", area: "Denver", source: "mountain.csv", queueAt: 1, timeZone: "America/Denver", ...over,
});

test("EST CSV maps owner cell, niche, timezone and source details; import skips existing phones", () => {
  const csv = "Niche,Business,Owner,Owner Cell,City,State,Time Zone,BBB Profile\nRoofing,Sample Roof,Sample Owner,(212) 555-0100,New York,NY,America/New_York,https://www.bbb.org/sample\n";
  const p = previewImport(csv, "est.csv", new Set(), 1000);
  assert.equal(p.leads.length, 1);
  const l = p.leads[0];
  assert.equal(l.e164, "+12125550100"); assert.equal(l.owner, "Sample Owner");
  assert.equal(l.industry, "Roofing"); assert.equal(leadTimeZone(l), "America/New_York");
  assert.equal(l.extra.State, "NY"); assert.equal(l.extra["BBB Profile"], "https://www.bbb.org/sample");
  assert.equal(previewImport(csv, "est.csv", new Set([l.e164])).duplicates, 1);
});

test("explicit IANA zones win, a Time Zone column is read, and unknown remains unknown", () => {
  assert.equal(leadTimeZone(lead({ timeZone: undefined, extra: { "Time Zone": "America/Detroit" } })), "America/Detroit");
  assert.equal(leadTimeZone(lead({ timeZone: "invalid", source: "leads.csv" })), "");
  assert.equal(leadTimeZone(lead({ timeZone: undefined })), "");
  assert.equal(validTimeZone("ET"), "America/New_York");
  assert.equal(zoneGroup("America/Boise"), "mountain");
  assert.equal(zoneGroup("America/Phoenix"), "arizona");
  assert.equal(zoneGroup("America/Indiana/Knox"), "central");
  assert.equal(zoneGroup("America/Indiana/Winamac"), "eastern");
});

test("combined filters restrict every triple-call target and keep due callbacks first when sorting by niche", () => {
  const now = 1000;
  const list = [
    lead({ id: "tree", industry: "Tree Removal", queueAt: 1 }),
    lead({ id: "roof", queueAt: 2 }),
    lead({ id: "due", industry: "Water Damage Restoration", callbackAt: now - 1, queueAt: 10 }),
    lead({ id: "east", timeZone: "America/New_York" }),
    lead({ id: "later", callbackAt: now + 1 }),
    lead({ id: "done", status: "done" }),
  ];
  const f = { ...DEFAULT_FILTERS, zone: "mountain", sort: "niche" as const };
  const q = filteredQueue(queueOf(list, now), f, now);
  assert.deepEqual(q.map((l) => l.id), ["due", "roof", "tree"]);
  assert.ok(q.slice(0, 3).every((l) => matchesLead(l, f)));
  assert.deepEqual(filteredQueue(queueOf(list, now), { ...f, niche: "Roofing" }, now).map((l) => l.id), ["roof"]);
  assert.equal(filteredQueue(queueOf(list, now), { ...f, niche: "HVAC" }, now).length, 0);
  assert.equal(list[0].id, "tree", "sorting does not mutate the stored list");
});

test("picked callback time uses selected timezone, including DST and Arizona", () => {
  assert.equal(timestampAtLocal("2026-11-12T09:00", "America/New_York"), Date.parse("2026-11-12T14:00:00Z"));
  assert.equal(timestampAtLocal("2026-11-12T09:00", "America/Denver"), Date.parse("2026-11-12T16:00:00Z"));
  assert.equal(timestampAtLocal("2026-07-12T09:00", "America/Denver"), Date.parse("2026-07-12T15:00:00Z"));
  assert.equal(timestampAtLocal("2026-07-12T09:00", "America/Phoenix"), Date.parse("2026-07-12T16:00:00Z"));
  assert.equal(timestampAtLocal("2027-03-14T02:30", "America/New_York"), null);
  assert.equal(timestampAtLocal("not a date", "America/New_York"), null);
  const repeated = timestampAtLocal("2026-11-01T01:30", "America/New_York");
  assert.ok(repeated !== null);
  assert.equal(localDateTime(repeated!, "America/New_York"), "2026-11-01T01:30");
});

test("tomorrow 9am and callback display follow the selected calendar across midnight and DST", () => {
  const now = Date.parse("2026-11-12T01:00:00Z");
  assert.equal(tomorrowNine(now, "America/Denver"), Date.parse("2026-11-12T16:00:00Z"));
  assert.equal(tomorrowNine(now, "America/New_York"), Date.parse("2026-11-12T14:00:00Z"));
  assert.equal(tomorrowNine(Date.parse("2027-03-13T18:00:00Z"), "America/New_York"), Date.parse("2027-03-14T13:00:00Z"));
  assert.match(when(Date.parse("2026-11-12T16:00:00Z"), now, "America/Denver"), /tomorrow 9:00 AM MST/);
});

test("today's call totals use the selected clock's day", () => {
  const now = Date.parse("2026-11-12T05:30:00Z");
  const l = withCall(lead(), Date.parse("2026-11-12T04:30:00Z"), "single", "answered");
  assert.equal(dayStats([l], now, S, "America/New_York").dials, 0);
  assert.equal(dayStats([l], now, S, "America/Denver").dials, 1);
});
