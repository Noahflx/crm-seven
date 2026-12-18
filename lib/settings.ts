// Everything a team customizes lives here: what the outcome buttons are called and
// what each one does, the pipeline stages, custom fields, the value you track per
// lead, the retry cadence for unanswered calls, and how calls are placed.
// Settings are saved in this browser (localStorage) and travel with backups.

import type { FollowUpKind, StageKey } from "./types";

export type OutcomeAction =
  | "done"      // out of the call queue
  | "callback"  // asks when to call back, then back in the queue
  | "retry";    // no contact: follow the retry cadence (Settings → Follow-up)

export type OutcomeTone = "win" | "plain" | "stop" | "again";

export type OutcomeDef = {
  key: string;
  label: string;
  action: OutcomeAction;
  tone: OutcomeTone;
  askValue: boolean;        // ask for the value (deal size, units…) when logged
  stage: StageKey | "";     // move the lead to this pipeline stage ("" = leave it)
  followUp: { kind: FollowUpKind; days: number } | null; // schedule a next step automatically
};

export type StageKind = "open" | "won" | "lost";
export type StageDef = { key: StageKey; label: string; kind: StageKind };

export type FieldType = "text" | "number" | "date" | "select" | "url";
export type FieldDef = { key: string; label: string; type: FieldType; options: string[] };

export type ValueKind = "money" | "count" | "number";

export type Settings = {
  version: 1;
  preset: string;
  appName: string;
  businessLabel: string;     // what the main name column means: "Company", "Business", "Name"…
  contactLabel: string;      // "Owner", "Contact", "Decision maker"…
  valueLabel: string;        // "Deal value", "Profiles", "Units"…
  valueKind: ValueKind;
  currency: string;          // ISO code for money values
  outcomes: OutcomeDef[];
  stages: StageDef[];
  fields: FieldDef[];
  tagSuggestions: string[];
  cadence: { enabled: boolean; days: number[]; maxAttempts: number };
  noAnswerOutcome: string;   // logged automatically when a 3-line batch rings out
  followUpHour: number;      // day-based follow-ups are due at this local hour
  callingMode: "telnyx" | "manual";
  notifications: boolean;
};

export const MAX_OUTCOMES = 9; // hotkeys 1–9

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "item";

const o = (key: string, label: string, action: OutcomeAction, tone: OutcomeTone, extra: Partial<OutcomeDef> = {}): OutcomeDef =>
  ({ key, label, action, tone, askValue: false, stage: "", followUp: null, ...extra });

const DEFAULT_STAGES: StageDef[] = [
  { key: "new", label: "New", kind: "open" },
  { key: "contacted", label: "Contacted", kind: "open" },
  { key: "interested", label: "Interested", kind: "open" },
  { key: "proposal", label: "Proposal sent", kind: "open" },
  { key: "won", label: "Won", kind: "won" },
  { key: "lost", label: "Lost", kind: "lost" },
];

const base: Omit<Settings, "preset" | "outcomes" | "stages" | "fields" | "valueLabel" | "valueKind" | "cadence" | "noAnswerOutcome"> = {
  version: 1,
  appName: "CRM",
  businessLabel: "Company",
  contactLabel: "Contact",
  currency: "USD",
  tagSuggestions: ["hot", "decision maker", "referral"],
  followUpHour: 9,
  callingMode: "telnyx",
  notifications: false,
};

export type Preset = { key: string; label: string; description: string; settings: Settings };

export const PRESETS: Preset[] = [
  {
    key: "sales",
    label: "General sales",
    description: "Cold or warm outbound calling with a deal pipeline. Unanswered calls retry on a cadence; interested leads get an automatic follow-up.",
    settings: {
      ...base,
      preset: "sales",
      valueLabel: "Deal value",
      valueKind: "money",
      stages: DEFAULT_STAGES,
      fields: [],
      cadence: { enabled: true, days: [1, 2, 4, 7], maxAttempts: 5 },
      noAnswerOutcome: "no_answer",
      outcomes: [
        o("interested", "Interested", "done", "win", { askValue: true, stage: "interested", followUp: { kind: "call", days: 2 } }),
        o("no_answer", "No answer", "retry", "plain", { stage: "" }),
        o("voicemail", "Left voicemail", "retry", "plain", { stage: "contacted" }),
        o("gatekeeper", "Gatekeeper", "retry", "plain", { stage: "contacted" }),
        o("not_interested", "Not interested", "done", "stop", { stage: "lost" }),
        o("wrong_number", "Wrong number", "done", "stop", { stage: "lost" }),
        o("callback", "Call back", "callback", "again", { stage: "contacted" }),
        o("won", "Closed — won", "done", "win", { askValue: true, stage: "won" }),
      ],
    },
  },
  {
    key: "appointments",
    label: "Appointment setting",
    description: "The goal of each call is a booked meeting. Booking moves the lead to Meeting booked and adds a reminder the day before.",
    settings: {
      ...base,
      preset: "appointments",
      valueLabel: "Estimated value",
      valueKind: "money",
      stages: [
        { key: "new", label: "New", kind: "open" },
        { key: "contacted", label: "Contacted", kind: "open" },
        { key: "booked", label: "Meeting booked", kind: "open" },
        { key: "showed", label: "Showed", kind: "open" },
        { key: "won", label: "Won", kind: "won" },
        { key: "lost", label: "Lost", kind: "lost" },
      ],
      fields: [{ key: "meeting_date", label: "Meeting date", type: "date", options: [] }],
      cadence: { enabled: true, days: [1, 1, 3, 7], maxAttempts: 5 },
      noAnswerOutcome: "no_answer",
      outcomes: [
        o("booked", "Meeting booked", "done", "win", { stage: "booked", followUp: { kind: "meeting", days: 1 } }),
        o("no_answer", "No answer", "retry", "plain"),
        o("voicemail", "Left voicemail", "retry", "plain", { stage: "contacted" }),
        o("send_info", "Send info first", "done", "again", { stage: "contacted", followUp: { kind: "email", days: 0 } }),
        o("not_interested", "Not interested", "done", "stop", { stage: "lost" }),
        o("wrong_number", "Wrong number", "done", "stop", { stage: "lost" }),
        o("callback", "Call back", "callback", "again", { stage: "contacted" }),
      ],
    },
  },
  {
    key: "gbp",
    label: "Google Business Profiles",
    description: "Calling local businesses about setting up Google Business Profiles. Tracks how many profiles each owner wants. This is the setup the app started with.",
    settings: {
      ...base,
      preset: "gbp",
      businessLabel: "Business",
      contactLabel: "Owner",
      valueLabel: "Profiles",
      valueKind: "count",
      stages: [
        { key: "new", label: "New", kind: "open" },
        { key: "contacted", label: "Contacted", kind: "open" },
        { key: "interested", label: "Interested", kind: "open" },
        { key: "live", label: "Profiles live", kind: "won" },
        { key: "lost", label: "Not a fit", kind: "lost" },
      ],
      fields: [],
      cadence: { enabled: false, days: [1, 2, 4], maxAttempts: 4 },
      noAnswerOutcome: "no_answer",
      outcomes: [
        o("interested", "Interested", "done", "win", { askValue: true, stage: "interested", followUp: { kind: "call", days: 1 } }),
        o("no_answer", "No answer", "retry", "plain"),
        o("gatekeeper", "Gatekeeper", "done", "plain", { stage: "contacted" }),
        o("not_interested", "Not interested", "done", "stop", { stage: "lost" }),
        o("gk_no_owner", "Gatekeeper won't give owner", "done", "plain", { stage: "contacted" }),
        o("owner_not_in", "Owner not in", "done", "plain", { stage: "contacted" }),
        o("callback", "Call back", "callback", "again", { stage: "contacted" }),
      ],
    },
  },
];

export const DEFAULT_SETTINGS: Settings = PRESETS[0].settings;

export const presetSettings = (key: string): Settings =>
  structuredCloneSafe((PRESETS.find((p) => p.key === key) ?? PRESETS[0]).settings);

function structuredCloneSafe<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }

// Accept whatever was saved (older versions, hand-edited JSON) and return a
// complete, valid Settings object. Never throws.
export function normalizeSettings(raw: unknown): Settings {
  const d = presetSettings(typeof (raw as any)?.preset === "string" ? (raw as any).preset : "sales");
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Partial<Settings>;
  const str = (v: unknown, fb: string) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : fb);
  const num = (v: unknown, fb: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fb;
  };

  const stages = uniqueBy((Array.isArray(r.stages) ? r.stages : d.stages)
    .filter((s: any) => s && typeof s.label === "string" && s.label.trim())
    .map((s: any) => ({ key: str(s.key, slug(s.label)), label: str(s.label, "Stage"), kind: (["open", "won", "lost"].includes(s.kind) ? s.kind : "open") as StageKind })));
  const finalStages = stages.length ? stages : d.stages;
  const stageKeys = new Set(finalStages.map((s) => s.key));

  const kinds = ["call", "email", "text", "meeting", "task"];
  const outcomes = uniqueBy((Array.isArray(r.outcomes) ? r.outcomes : d.outcomes)
    .filter((x: any) => x && typeof x.label === "string" && x.label.trim())
    .map((x: any): OutcomeDef => ({
      key: str(x.key, slug(x.label)),
      label: str(x.label, "Outcome"),
      action: (["done", "callback", "retry"].includes(x.action) ? x.action : "done") as OutcomeAction,
      tone: (["win", "plain", "stop", "again"].includes(x.tone) ? x.tone : "plain") as OutcomeTone,
      askValue: !!x.askValue,
      stage: typeof x.stage === "string" && stageKeys.has(x.stage) ? x.stage : "",
      followUp: x.followUp && kinds.includes(x.followUp.kind)
        ? { kind: x.followUp.kind, days: num(x.followUp.days, 1, 0, 365) } : null,
    }))).slice(0, MAX_OUTCOMES);
  const finalOutcomes = outcomes.length ? outcomes : d.outcomes;

  const fields = uniqueBy((Array.isArray(r.fields) ? r.fields : d.fields)
    .filter((f: any) => f && typeof f.label === "string" && f.label.trim())
    .map((f: any): FieldDef => ({
      key: str(f.key, slug(f.label)),
      label: str(f.label, "Field"),
      type: (["text", "number", "date", "select", "url"].includes(f.type) ? f.type : "text") as FieldType,
      options: Array.isArray(f.options) ? f.options.map(String).map((s: string) => s.trim()).filter(Boolean).slice(0, 50) : [],
    })));

  const cad = (r.cadence ?? {}) as Partial<Settings["cadence"]>;
  const days = Array.isArray(cad.days) ? cad.days.map((x) => num(x, 1, 0, 365)).slice(0, 12) : d.cadence.days;

  const noAnswer = typeof r.noAnswerOutcome === "string" && finalOutcomes.some((x) => x.key === r.noAnswerOutcome)
    ? r.noAnswerOutcome
    : (finalOutcomes.find((x) => x.action === "retry") ?? finalOutcomes.find((x) => x.tone === "plain") ?? finalOutcomes[0]).key;

  return {
    version: 1,
    preset: str(r.preset, d.preset),
    appName: str(r.appName, d.appName),
    businessLabel: str(r.businessLabel, d.businessLabel),
    contactLabel: str(r.contactLabel, d.contactLabel),
    valueLabel: str(r.valueLabel, d.valueLabel),
    valueKind: (["money", "count", "number"].includes(r.valueKind as string) ? r.valueKind : d.valueKind) as ValueKind,
    currency: /^[A-Z]{3}$/.test(String(r.currency ?? "")) ? String(r.currency) : d.currency,
    outcomes: finalOutcomes,
    stages: finalStages,
    fields,
    tagSuggestions: Array.isArray(r.tagSuggestions) ? r.tagSuggestions.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 40) : d.tagSuggestions,
    cadence: {
      enabled: typeof cad.enabled === "boolean" ? cad.enabled : d.cadence.enabled,
      days: days.length ? days : [1],
      maxAttempts: num(cad.maxAttempts, d.cadence.maxAttempts, 1, 50),
    },
    noAnswerOutcome: noAnswer,
    followUpHour: num(r.followUpHour, d.followUpHour, 0, 23),
    callingMode: r.callingMode === "manual" ? "manual" : "telnyx",
    notifications: !!r.notifications,
  };
}

function uniqueBy<T extends { key: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.map((x) => {
    let k = x.key, n = 2;
    while (seen.has(k)) k = `${x.key}_${n++}`;
    seen.add(k);
    return k === x.key ? x : { ...x, key: k };
  });
}

// ---- lookups used across the UI ----

export const outcomeOf = (s: Settings, key: string | null | undefined) => (key ? s.outcomes.find((x) => x.key === key) : undefined);

// Prefer the live label; fall back to the label saved in history (outcome since
// renamed or deleted), then a readable version of the key.
export function outcomeLabel(s: Settings, key: string | null | undefined, saved?: string): string {
  if (!key) return "—";
  return outcomeOf(s, key)?.label ?? saved ?? key.replace(/_/g, " ");
}

export const stageOf = (s: Settings, key: string | null | undefined) => s.stages.find((x) => x.key === key) ?? s.stages[0];
export const stageLabel = (s: Settings, key: string | null | undefined) => s.stages.find((x) => x.key === key)?.label ?? (key ? key.replace(/_/g, " ") : s.stages[0].label);
export const firstStage = (s: Settings) => s.stages.find((x) => x.kind === "open")?.key ?? s.stages[0].key;

export function formatValue(s: Settings, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "";
  if (s.valueKind === "money") {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency: s.currency, maximumFractionDigits: v % 1 ? 2 : 0 }).format(v);
    } catch { return `${v.toLocaleString()} ${s.currency}`; }
  }
  return v.toLocaleString();
}
