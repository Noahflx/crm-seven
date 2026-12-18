import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blankLead, dayStats, followUpGroups, normalizeLead, queueOf, requeued, scheduledOf,
  withCall, withFollowUp, withFollowUpDone, withFollowUpSnoozed, withOutcome, withStage,
} from "../lib/queue";
import { normalizeSettings, presetSettings } from "../lib/settings";
import type { Lead } from "../lib/types";

const S = normalizeSettings(null); // "General sales" preset
const base = (id: string, over: Partial<Lead> = {}): Lead =>
  blankLead(S, 0, { id, business: id, phone: "5105550100", e164: "+15105550100", queueAt: 0, ...over });

test("queue: due call-backs first, then queue order; future call-backs, done and undialable leads excluded", () => {
  const now = 1_000_000;
  const leads = [
    base("a", { queueAt: 10 }),
    base("b", { queueAt: 5 }),
    base("cbLate", { queueAt: 1, callbackAt: now - 10 }),
    base("cbEarly", { queueAt: 99, callbackAt: now - 500 }),
    base("future", { queueAt: 0, callbackAt: now + 60_000 }),
    base("done", { status: "done", queueAt: 0 }),
    base("nophone", { e164: "", queueAt: 0 }),
  ];
  assert.deepEqual(queueOf(leads, now).map((l) => l.id), ["cbEarly", "cbLate", "b", "a"]);
  assert.deepEqual(scheduledOf(leads, now).map((l) => l.id), ["future"]);
});

test("a win outcome records the value, moves the stage and schedules its follow-up", () => {
  const now = Date.parse("2026-11-10T18:00:00Z");
  const won = withOutcome(base("x"), "interested", now, S, { value: 2500, timeZone: "America/Los_Angeles" });
  assert.equal(won.value, 2500);
  assert.equal(won.stage, "interested");
  const last = won.history.filter((h) => h.kind === "outcome").at(-1);
  assert.ok(last && last.kind === "outcome" && last.value === 2500 && last.label === "Interested");
  const fu = won.followUps.find((f) => f.doneAt == null);
  assert.ok(fu, "follow-up scheduled");
  assert.equal(fu.kind, "call");
  assert.equal(fu.at, Date.parse("2026-11-12T17:00:00Z"), "2 days later at 9 AM Pacific");
  assert.equal(won.callbackAt, fu.at, "a pending call follow-up brings the lead back into the queue");
  assert.equal(queueOf([won], now).length, 0, "not before it's due");
  assert.equal(queueOf([won], fu.at).length, 1, "on time");
});

test("stop outcomes leave the queue; Call back stays queued, optionally at a time", () => {
  const now = 5000;
  const l = base("x", { queueAt: 1 });
  for (const k of ["not_interested", "wrong_number"]) {
    const r = withOutcome(l, k, now, S);
    assert.equal(r.status, "done", k);
    assert.equal(r.stage, "lost", k);
  }
  const back = withOutcome(l, "callback", now, S);
  assert.equal(back.status, "queued");
  assert.equal(back.queueAt, now);
  assert.equal(back.callbackAt, null);
  const timed = withOutcome(l, "callback", now, S, { callbackAt: now + 3600_000 });
  assert.equal(timed.callbackAt, now + 3600_000);
  assert.equal(queueOf([timed], now).length, 0, "not due yet");
  assert.equal(queueOf([timed], now + 3600_000).length, 1, "due");
});

test("no-answer cadence retries on the configured days, then gives up after max attempts", () => {
  const settings = normalizeSettings({ ...S, cadence: { enabled: true, days: [1, 3], maxAttempts: 3 } });
  const t0 = Date.parse("2026-11-10T18:00:00Z");
  const tz = "America/Los_Angeles";
  let l = withOutcome(base("x"), "no_answer", t0, settings, { timeZone: tz });
  assert.equal(l.status, "queued");
  assert.equal(l.callbackAt, Date.parse("2026-11-11T17:00:00Z"), "first retry next day 9 AM");
  l = withOutcome(l, "no_answer", l.callbackAt!, settings, { timeZone: tz });
  assert.equal(l.callbackAt, Date.parse("2026-11-14T17:00:00Z"), "second retry 3 days later");
  assert.equal(l.followUps.filter((f) => f.doneAt == null).length, 1, "the earlier retry was closed by the call");
  l = withOutcome(l, "no_answer", l.callbackAt!, settings, { timeZone: tz });
  assert.equal(l.status, "done", "third strike");
  assert.equal(l.callbackAt, null);
  // A real conversation resets the streak.
  let m = withOutcome(base("y"), "no_answer", t0, settings, { timeZone: tz });
  m = withOutcome(m, "callback", t0 + 1, settings);
  m = withOutcome(m, "no_answer", t0 + 2, settings, { timeZone: tz });
  assert.equal(m.status, "queued");
});

test("cadence off: no-answer just leaves the queue", () => {
  const settings = normalizeSettings({ ...S, cadence: { enabled: false, days: [1], maxAttempts: 5 } });
  assert.equal(withOutcome(base("x"), "no_answer", 1, settings).status, "done");
});

test("follow-ups: add, group by due date, snooze, complete", () => {
  const tz = "America/New_York";
  const now = Date.parse("2026-11-10T15:00:00Z"); // 10 AM ET
  let a = withFollowUp(base("a"), { kind: "email", at: now - 3600_000, note: "send pricing" }, now - 7200_000);
  let b = withFollowUp(base("b"), { kind: "call", at: now + 3 * 3600_000 }, now);
  const c = withFollowUp(base("c"), { kind: "meeting", at: now + 2 * 86400_000 }, now);
  const d = withFollowUp(base("d"), { kind: "task", at: now + 30 * 86400_000 }, now);
  let g = followUpGroups([a, b, c, d], now, tz);
  assert.deepEqual([g.overdue, g.today, g.upcoming, g.later].map((x) => x.map((r) => r.lead.id)), [["a"], ["b"], ["c"], ["d"]]);
  assert.equal(b.callbackAt, now + 3 * 3600_000, "call follow-ups drive the queue");
  assert.equal(a.callbackAt, null, "email follow-ups do not");

  const fa = a.followUps[0];
  a = withFollowUpSnoozed(a, fa.id, now + 86400_000, now);
  assert.equal(a.followUps[0].at, now + 86400_000);
  b = withFollowUpDone(b, b.followUps[0].id, now, "left a message");
  assert.equal(b.callbackAt, null);
  g = followUpGroups([a, b, c, d], now, tz);
  assert.equal(g.overdue.length, 0);
  assert.deepEqual(g.done.map((r) => r.lead.id), ["b"]);
  const [done, act] = b.history.slice(-2);
  assert.ok(done.kind === "followup" && done.action === "done" && done.followUp === "call");
  assert.ok(act.kind === "activity" && act.text === "left a message", "the completion note is logged as activity");
});

test("requeue puts a lead behind everything already queued and clears any call-back time", () => {
  const now = 10_000;
  const leads = [base("a", { queueAt: 100 }), requeued(base("b", { queueAt: 1, status: "done", callbackAt: 5 }), now, "again")];
  assert.deepEqual(queueOf(leads, now + 1).map((l) => l.id), ["a", "b"]);
  assert.equal(leads[1].history.at(-1)?.kind, "requeue");
});

test("day stats count dials, talks, wins and value from today only", () => {
  const now = new Date(2026, 10, 5, 14, 0).getTime();
  const yesterday = now - 86_400_000;
  let l = base("x");
  l = withCall(l, yesterday, "single", "answered", 30);
  l = withCall(l, now - 1000, "triple", "no answer");
  l = withCall(l, now - 900, "single", "answered", 95);
  l = withOutcome(l, "won", now - 800, S, { value: 1200 });
  const s = dayStats([l], now, S);
  assert.equal(s.dials, 2);
  assert.equal(s.talks, 1);
  assert.equal(s.wins, 1);
  assert.equal(s.value, 1200);
  assert.equal(s.byOutcome.won, 1);
  assert.equal(l.attempts, 3);
});

test("stage changes are logged once", () => {
  const l = withStage(base("x"), "proposal", 5);
  assert.equal(l.stage, "proposal");
  assert.deepEqual(l.history.at(-1), { at: 5, kind: "stage", from: "new", to: "proposal" });
  assert.equal(withStage(l, "proposal", 6).history.length, l.history.length, "no-op move adds nothing");
});

test("old leads (profiles + bare callbackAt) migrate into value and a call follow-up", () => {
  const gbp = presetSettings("gbp");
  const old = {
    id: "o", business: "Old Co", owner: "", phone: "1", e164: "+15105550199", industry: "", area: "", website: "", maps: "",
    reviews: "", rating: "", extra: {}, notes: "hi", source: "old.csv", status: "queued", outcome: "interested", profiles: 3,
    attempts: 2, lastCallAt: 9, queueAt: 4, callbackAt: 50_000, createdAt: 1, updatedAt: 9, history: [],
  };
  const l = normalizeLead(old, gbp);
  assert.equal(l.value, 3);
  assert.equal(l.email, "");
  assert.deepEqual(l.tags, []);
  assert.equal(l.followUps.length, 1);
  assert.equal(l.followUps[0].kind, "call");
  assert.equal(l.callbackAt, 50_000);
  assert.equal(l.stage, "interested");
  assert.deepEqual(normalizeLead(l, gbp), l, "normalizing twice changes nothing");
});

test("withCall remembers which of our numbers called the lead", () => {
  const l = withCall(base("x"), 5, "triple", "no answer", undefined, undefined, "+15105550171");
  assert.equal(l.lastFrom, "+15105550171");
  const last = l.history.at(-1);
  assert.ok(last && last.kind === "call");
  assert.equal(last.from, "+15105550171");
  assert.equal(withCall(l, 6, "single", "busy").lastFrom, "+15105550171", "kept when a later call has no number");
});
