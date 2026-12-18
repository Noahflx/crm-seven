import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleLeads } from "../lib/sample";
import { withLineResult, withOutcome } from "../lib/queue";
import { normalizeSettings } from "../lib/settings";
import type { Line } from "../lib/phoneline";

const S = normalizeSettings(null);
const base = sampleLeads(1000, S)[0];
const line = (result: Line["result"], role: Line["role"] = "missed"): Line => ({
  key: "test", leadId: base.id, to: base.e164, from: "+15105550100", phase: "ended", role, result,
  detail: "", startedAt: 100, answeredAt: null, endedAt: 500,
});

test("failed/canceled/dropped triple legs retain their leads without inventing a No answer outcome", () => {
  for (const result of ["failed", "canceled", "dropped"] as const) {
    const l = withLineResult(base, line(result, result === "dropped" ? "dropped" : "missed"), "triple", 1000, S);
    assert.equal(l.status, "queued", result);
    assert.equal(l.outcome, base.outcome, result);
    assert.equal(l.attempts, base.attempts + 1);
    assert.equal(l.lastFrom, "+15105550100");
    assert.equal(l.history.filter((h) => h.kind === "outcome").length, base.history.filter((h) => h.kind === "outcome").length);
  }
});

test("actual ring-outs and busy signals are automatically logged only in triple mode", () => {
  for (const result of ["no answer", "busy"] as const) {
    assert.equal(withLineResult(base, line(result), "triple", 1000, S).outcome, S.noAnswerOutcome);
    assert.equal(withLineResult(base, line(result), "single", 1000, S).status, "queued");
  }
});

test("a manually logged outcome survives a late hangup notification", () => {
  const logged = withOutcome(base, "won", 600, S, { value: 5 });
  const result = withLineResult(logged, line("no answer"), "triple", 1000, S, true);
  assert.equal(result.outcome, "won");
  assert.equal(result.value, 5);
  assert.equal(result.history.filter((h) => h.kind === "outcome").length, logged.history.filter((h) => h.kind === "outcome").length);
});
