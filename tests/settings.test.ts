import { test } from "node:test";
import assert from "node:assert/strict";
import { previewImport } from "../lib/csv";
import { MAX_OUTCOMES, PRESETS, formatValue, normalizeSettings, presetSettings } from "../lib/settings";

test("every preset survives normalization unchanged", () => {
  for (const p of PRESETS) assert.deepEqual(normalizeSettings(p.settings), p.settings, p.key);
});

test("junk settings fall back to defaults; bad references are dropped", () => {
  assert.deepEqual(normalizeSettings("nonsense"), normalizeSettings(null));
  const s = normalizeSettings({
    preset: "sales",
    outcomes: [
      { label: "Booked", action: "teleport", stage: "nope", tone: "win", followUp: { kind: "carrier pigeon", days: 2 } },
      { label: "Booked", action: "retry" },
      ...Array.from({ length: 20 }, (_, i) => ({ label: `Extra ${i}` })),
    ],
    stages: [{ label: "Lead" }, { label: "Customer", kind: "won" }],
    cadence: { enabled: true, days: [-4, 2], maxAttempts: 999 },
    followUpHour: 30,
    noAnswerOutcome: "missing",
    currency: "dollars",
  });
  assert.equal(s.outcomes.length, MAX_OUTCOMES);
  assert.deepEqual(s.outcomes.slice(0, 2).map((o) => o.key), ["booked", "booked_2"], "duplicate keys are made unique");
  assert.equal(s.outcomes[0].action, "done");
  assert.equal(s.outcomes[0].stage, "", "stage must exist");
  assert.equal(s.outcomes[0].followUp, null);
  assert.deepEqual(s.stages.map((x) => [x.key, x.kind]), [["lead", "open"], ["customer", "won"]]);
  assert.deepEqual(s.cadence, { enabled: true, days: [0, 2], maxAttempts: 50 });
  assert.equal(s.followUpHour, 23);
  assert.equal(s.noAnswerOutcome, "booked_2", "first retry outcome");
  assert.equal(s.currency, "USD");
});

test("values format by kind", () => {
  assert.equal(formatValue(presetSettings("sales"), 2500), "$2,500");
  assert.equal(formatValue(presetSettings("gbp"), 3), "3");
  assert.equal(formatValue(presetSettings("sales"), null), "");
});

test("CSV import picks up email, tags, stage, value and custom fields", () => {
  const settings = normalizeSettings({ ...presetSettings("sales"), fields: [{ label: "Fleet size", type: "number" }] });
  const csv = "Company,Contact,Phone,Email,Tags,Stage,Deal value,Fleet size\nAcme Movers,Pat,(415) 555-0101,pat@example.com,\"warm; referral\",Proposal sent,4200,12\n";
  const p = previewImport(csv, "list.csv", new Set(), 1000, settings);
  assert.equal(p.leads.length, 1);
  const l = p.leads[0];
  assert.equal(l.email, "pat@example.com");
  assert.deepEqual(l.tags, ["warm", "referral"]);
  assert.equal(l.stage, "proposal");
  assert.equal(l.value, 4200);
  assert.deepEqual(l.fields, { fleet_size: "12" });
  assert.equal(l.extra["Fleet size"], undefined, "custom-field columns aren't duplicated into extra");
});
