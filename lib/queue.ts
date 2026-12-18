// The call queue, follow-ups and every lead state change, as pure functions (no
// React, no storage) so they can be unit-tested. Rules:
//   • Queue = leads with status "queued" whose next call follow-up (if any) is due.
//   • Due call follow-ups go first (earliest first), then everything else by queueAt.
//   • What an outcome does is set in Settings: "done" takes the lead out of the
//     queue, "callback" asks when to call again, "retry" follows the cadence.
//   • An outcome can also move the pipeline stage, ask for a value, and schedule
//     a follow-up. A scheduled *call* follow-up brings the lead back into the queue
//     when it's due; email/text/meeting/to-do follow-ups show on the Follow-ups tab.

import type { CallResult, DialMode, FollowUp, FollowUpKind, HistoryEntry, Lead, OutcomeKey, StageKey } from "./types";
import type { Line } from "./phoneline";
import { firstStage, normalizeSettings, outcomeOf, type Settings } from "./settings";
import { localDateTime, timestampAtLocal } from "./leadFilters";

const DAY = 86_400_000;

let seq = 0;
export const newId = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto)
    ? crypto.randomUUID()
    : `l${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// ---- follow-ups ----

const pendingCalls = (l: Lead) => l.followUps.filter((f) => f.kind === "call" && f.doneAt == null);

// callbackAt mirrors the earliest pending call follow-up so the queue stays a
// cheap scan. Any pending call follow-up keeps the lead in the queue.
export function synced(lead: Lead): Lead {
  const calls = pendingCalls(lead);
  if (!calls.length) return lead.callbackAt == null ? lead : { ...lead, callbackAt: null };
  const at = Math.min(...calls.map((f) => f.at));
  return { ...lead, status: "queued", callbackAt: at };
}

// N calendar days from now at the configured hour (0 days = right now).
export function daysAt(now: number, days: number, hour: number, timeZone?: string): number {
  if (days <= 0) return now;
  if (!timeZone) {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d.getTime();
  }
  const date = localDateTime(now, timeZone).slice(0, 10);
  const target = new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
  const hh = String(hour).padStart(2, "0");
  return timestampAtLocal(`${target}T${hh}:00`, timeZone) ?? timestampAtLocal(`${target}T${String(hour + 1).padStart(2, "0")}:00`, timeZone) ?? now + days * DAY;
}

export function withFollowUp(lead: Lead, f: { kind: FollowUpKind; at: number; note?: string; auto?: boolean }, now: number): Lead {
  const fu: FollowUp = { id: newId(), kind: f.kind, at: f.at, note: (f.note ?? "").trim(), createdAt: now, doneAt: null, ...(f.auto ? { auto: true } : {}) };
  return synced({
    ...lead,
    followUps: [...lead.followUps, fu],
    updatedAt: now,
    history: [...lead.history, { at: now, kind: "followup", action: "added", followUp: fu.kind, due: fu.at, ...(fu.note ? { note: fu.note } : {}), ...(fu.auto ? { auto: true } : {}) }],
  });
}

// After the last pending call follow-up goes away, a lead that has never been
// worked returns to the normal queue; one that has an outcome stays out of it.
function afterCallFollowUpsCleared(prev: Lead, next: Lead): Lead {
  if (pendingCalls(next).length || !pendingCalls(prev).length) return next;
  return { ...next, status: next.attempts === 0 && !next.outcome ? "queued" : "done", callbackAt: null };
}

export function withFollowUpDone(lead: Lead, id: string, now: number, note?: string): Lead {
  const f = lead.followUps.find((x) => x.id === id);
  if (!f || f.doneAt != null) return lead;
  const next: Lead = {
    ...lead,
    followUps: lead.followUps.map((x) => (x.id === id ? { ...x, doneAt: now } : x)),
    updatedAt: now,
    history: [
      ...lead.history,
      { at: now, kind: "followup", action: "done", followUp: f.kind, due: f.at, ...(f.note ? { note: f.note } : {}) },
      ...(note?.trim() ? [{ at: now, kind: "activity" as const, activity: f.kind, text: note.trim() }] : []),
    ],
  };
  return synced(afterCallFollowUpsCleared(lead, next));
}

export function withFollowUpSnoozed(lead: Lead, id: string, at: number, now: number): Lead {
  const f = lead.followUps.find((x) => x.id === id);
  if (!f || f.doneAt != null) return lead;
  return synced({
    ...lead,
    followUps: lead.followUps.map((x) => (x.id === id ? { ...x, at } : x)),
    updatedAt: now,
    history: [...lead.history, { at: now, kind: "followup", action: "snoozed", followUp: f.kind, due: at }],
  });
}

export function withFollowUpRemoved(lead: Lead, id: string, now: number): Lead {
  const f = lead.followUps.find((x) => x.id === id);
  if (!f) return lead;
  const next: Lead = {
    ...lead,
    followUps: lead.followUps.filter((x) => x.id !== id),
    updatedAt: now,
    history: [...lead.history, { at: now, kind: "followup", action: "removed", followUp: f.kind, due: f.at }],
  };
  return synced(afterCallFollowUpsCleared(lead, next));
}

export type FollowUpRow = { lead: Lead; f: FollowUp };
export type FollowUpGroups = { overdue: FollowUpRow[]; today: FollowUpRow[]; upcoming: FollowUpRow[]; later: FollowUpRow[]; done: FollowUpRow[] };

// Pending follow-ups by urgency, plus the ones completed in the last 7 days.
export function followUpGroups(leads: Iterable<Lead>, now: number, timeZone?: string): FollowUpGroups {
  const g: FollowUpGroups = { overdue: [], today: [], upcoming: [], later: [], done: [] };
  const todayStart = startOfDay(now, timeZone);
  const tomorrowStart = daysAt(todayStart, 1, 0, timeZone);
  const weekEnd = daysAt(todayStart, 8, 0, timeZone);
  for (const lead of leads) {
    for (const f of lead.followUps) {
      if (f.doneAt != null) { if (f.doneAt >= now - 7 * DAY) g.done.push({ lead, f }); continue; }
      if (f.at <= now) g.overdue.push({ lead, f });
      else if (f.at < tomorrowStart) g.today.push({ lead, f });
      else if (f.at < weekEnd) g.upcoming.push({ lead, f });
      else g.later.push({ lead, f });
    }
  }
  const asc = (a: FollowUpRow, b: FollowUpRow) => a.f.at - b.f.at;
  g.overdue.sort(asc); g.today.sort(asc); g.upcoming.sort(asc); g.later.sort(asc);
  g.done.sort((a, b) => b.f.doneAt! - a.f.doneAt!);
  return g;
}

export const nextFollowUp = (l: Lead): FollowUp | undefined =>
  l.followUps.filter((f) => f.doneAt == null).sort((a, b) => a.at - b.at)[0];

export const isOverdue = (l: Lead, now: number) => l.followUps.some((f) => f.doneAt == null && f.at <= now);

// ---- calls and outcomes ----

// A failed connection or a canceled leg never removes a lead. Only an actual
// ring-out/busy signal can become an automatic No answer in triple mode.
export function withLineResult(lead: Lead, line: Line, mode: DialMode, now: number, settings: Settings, outcomeLogged = false, timeZone?: string): Lead {
  const secs = line.answeredAt != null ? Math.max(0, Math.round(((line.endedAt ?? now) - line.answeredAt) / 1000)) : undefined;
  const next = withCall(lead, now, mode, line.result ?? "no answer", secs, line.detail || undefined, line.from || undefined);
  if (outcomeLogged || line.role === "winner") return next;
  if (line.result === "dropped" || line.result === "canceled" || line.result === "failed") {
    return requeued(next, now, line.result === "dropped" ? "another line answered first" : line.result === "failed" ? "connection failed — retry after checking the phone" : "you stopped the call");
  }
  return mode === "triple" ? withOutcome(next, settings.noAnswerOutcome, now, settings, { auto: true, timeZone }) : next;
}

const isDueCallback = (l: Lead, now: number) => l.callbackAt != null && l.callbackAt <= now;

export function queueOf(leads: Iterable<Lead>, now: number): Lead[] {
  const q: Lead[] = [];
  for (const l of leads) {
    if (l.status !== "queued" || !l.e164) continue;
    if (l.callbackAt != null && l.callbackAt > now) continue; // scheduled for later
    q.push(l);
  }
  return q.sort((a, b) => {
    const da = isDueCallback(a, now), db = isDueCallback(b, now);
    if (da !== db) return da ? -1 : 1;
    if (da && db) return a.callbackAt! - b.callbackAt!;
    return a.queueAt - b.queueAt;
  });
}

// Leads with a call follow-up booked for a time that hasn't come yet.
export function scheduledOf(leads: Iterable<Lead>, now: number): Lead[] {
  const out: Lead[] = [];
  for (const l of leads) if (l.status === "queued" && l.callbackAt != null && l.callbackAt > now) out.push(l);
  return out.sort((a, b) => a.callbackAt! - b.callbackAt!);
}

export function withStage(lead: Lead, stage: StageKey, now: number): Lead {
  if (lead.stage === stage) return lead;
  return { ...lead, stage, updatedAt: now, history: [...lead.history, { at: now, kind: "stage", from: lead.stage, to: stage }] };
}

export function withActivity(lead: Lead, activity: FollowUpKind, text: string, now: number): Lead {
  const t = text.trim();
  if (!t) return lead;
  return { ...lead, updatedAt: now, history: [...lead.history, { at: now, kind: "activity", activity, text: t }] };
}

export function withNote(lead: Lead, text: string, now: number): Lead {
  const t = text.trim();
  if (!t) return lead;
  return { ...lead, updatedAt: now, history: [...lead.history, { at: now, kind: "note", text: t }] };
}

// How many "retry" outcomes in a row this lead has had (most recent streak).
export function retryStreak(lead: Lead): number {
  let n = 0;
  for (let i = lead.history.length - 1; i >= 0; i--) {
    const h = lead.history[i];
    if (h.kind !== "outcome") continue;
    if (!h.retry) break;
    n++;
  }
  return n;
}

export function withOutcome(
  lead: Lead,
  outcome: OutcomeKey,
  now: number,
  settings: Settings,
  opts: { value?: number | null; callbackAt?: number | null; auto?: boolean; timeZone?: string } = {},
): Lead {
  const def = outcomeOf(settings, outcome);
  const action = def?.action ?? "done";
  const prevStreak = retryStreak(lead);

  // The call happened, so any call follow-up it was waiting on is finished.
  let next: Lead = {
    ...lead,
    outcome,
    updatedAt: now,
    followUps: lead.followUps.map((f) => (f.kind === "call" && f.doneAt == null ? { ...f, doneAt: now } : f)),
  };

  if (def?.askValue && opts.value != null && Number.isFinite(opts.value)) {
    next.value = settings.valueKind === "count" ? Math.max(1, Math.round(opts.value)) : opts.value;
  }

  const entry: Extract<HistoryEntry, { kind: "outcome" }> = {
    at: now, kind: "outcome", outcome,
    ...(def ? { label: def.label } : {}),
    ...(def?.askValue && next.value != null ? { value: next.value } : {}),
    ...(opts.auto ? { auto: true } : {}),
  };

  let why = "";
  if (action === "callback") {
    next.status = "queued";
    next.callbackAt = null;
    next.queueAt = now; // back of the queue unless a time was picked
    entry.callbackAt = opts.callbackAt ?? null;
  } else if (action === "retry" && settings.cadence.enabled) {
    entry.retry = true;
    const streak = prevStreak + 1;
    if (streak >= settings.cadence.maxAttempts) {
      next.status = "done";
      why = `no contact after ${streak} tries`;
    } else {
      const days = settings.cadence.days[Math.min(streak - 1, settings.cadence.days.length - 1)] ?? 1;
      next.status = "queued";
      next.queueAt = now;
      if (days > 0) entry.callbackAt = daysAt(now, days, settings.followUpHour, opts.timeZone);
    }
  } else {
    if (action === "retry") entry.retry = true;
    next.status = "done";
  }
  next.callbackAt = null;
  next.history = [...lead.history, entry];
  if (why) next.history.push({ at: now, kind: "requeue", why: `out of the queue — ${why}` });

  if (def?.stage) next = withStage(next, def.stage, now);

  if (entry.callbackAt) {
    next = withFollowUp(next, { kind: "call", at: entry.callbackAt, note: action === "retry" ? "Retry (cadence)" : "Call back", auto: action === "retry" }, now);
  }
  if (def?.followUp) {
    next = withFollowUp(next, {
      kind: def.followUp.kind,
      at: daysAt(now, def.followUp.days, settings.followUpHour, opts.timeZone),
      note: `After “${def.label}”`,
      auto: true,
    }, now);
  }
  return synced(next);
}

export function withCall(lead: Lead, now: number, mode: DialMode, result: CallResult, secs?: number, detail?: string, from?: string): Lead {
  return {
    ...lead,
    attempts: lead.attempts + 1,
    lastCallAt: now,
    ...(from ? { lastFrom: from } : {}),
    updatedAt: now,
    history: [...lead.history, {
      at: now, kind: "call", mode, result,
      ...(secs != null ? { secs } : {}), ...(detail ? { detail } : {}), ...(from ? { from } : {}),
    }],
  };
}

// Back into the queue at the end, keeping its outcome history. Used by Skip, by
// the 3-line dial for lines that were cut off, and by "Call these again".
export function requeued(lead: Lead, now: number, why: string, order = 0): Lead {
  return synced({
    ...lead,
    status: "queued",
    queueAt: now + order,
    updatedAt: now,
    history: [...lead.history, { at: now, kind: "requeue", why }],
  });
}

// ---- stats ----

export function startOfDay(now: number, timeZone?: string): number {
  if (timeZone) return timestampAtLocal(`${localDateTime(now, timeZone).slice(0, 10)}T00:00`, timeZone)!;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export type Stats = {
  dials: number; talks: number; wins: number; value: number; followUpsDone: number; added: number;
  byOutcome: Record<string, number>;
};

export function statsBetween(leads: Iterable<Lead>, from: number, to: number, settings: Settings): Stats {
  const s: Stats = { dials: 0, talks: 0, wins: 0, value: 0, followUpsDone: 0, added: 0, byOutcome: {} };
  const winKeys = new Set(settings.outcomes.filter((o) => o.tone === "win").map((o) => o.key));
  for (const l of leads) {
    if (l.createdAt >= from && l.createdAt < to) s.added++;
    for (const h of l.history) {
      if (h.at < from || h.at >= to) continue;
      if (h.kind === "call") {
        s.dials++;
        if (h.result === "answered") s.talks++;
      } else if (h.kind === "outcome") {
        s.byOutcome[h.outcome] = (s.byOutcome[h.outcome] ?? 0) + 1;
        if (winKeys.has(h.outcome)) { s.wins++; s.value += h.value ?? h.profiles ?? 0; }
      } else if (h.kind === "followup" && h.action === "done") s.followUpsDone++;
    }
  }
  return s;
}

export const dayStats = (leads: Iterable<Lead>, now: number, settings: Settings, timeZone?: string) =>
  statsBetween(leads, startOfDay(now, timeZone), Infinity, settings);

export const weekStats = (leads: Iterable<Lead>, now: number, settings: Settings, timeZone?: string) =>
  statsBetween(leads, startOfDay(startOfDay(now, timeZone) - 6 * DAY + 12 * 3_600_000, timeZone), Infinity, settings);

// The most recent outcome per lead counts once, so "Call these again" and the
// Leads filters agree with what's on each row.
export function outcomeCounts(leads: Iterable<Lead>): Record<string, number> {
  const c: Record<string, number> = {};
  for (const l of leads) if (l.outcome) c[l.outcome] = (c[l.outcome] ?? 0) + 1;
  return c;
}

// ---- creating and migrating leads ----

export function blankLead(settings: Settings, now: number, patch: Partial<Lead> = {}): Lead {
  return {
    id: newId(), business: "", owner: "", phone: "", e164: "", email: "", industry: "", timeZone: "", area: "",
    website: "", maps: "", reviews: "", rating: "", extra: {}, fields: {}, tags: [], notes: "", source: "Added by hand",
    stage: firstStage(settings), value: null, status: "queued", outcome: null, attempts: 0, lastCallAt: null,
    queueAt: now, callbackAt: null, followUps: [], createdAt: now, updatedAt: now, history: [],
    ...patch,
  };
}

// Bring any stored lead (older app versions, hand-made backups) up to the current
// shape. Older leads stored "profiles" and a bare callbackAt; both carry over.
export function normalizeLead(raw: any, settingsIn?: Settings): Lead {
  const settings = settingsIn ?? normalizeSettings(null);
  const now = Date.now();
  const s = (v: unknown) => (v == null ? "" : String(v));
  const history: HistoryEntry[] = Array.isArray(raw?.history) ? raw.history.filter((h: any) => h && typeof h.at === "number" && typeof h.kind === "string") : [];
  let followUps: FollowUp[] = Array.isArray(raw?.followUps)
    ? raw.followUps.filter((f: any) => f && typeof f.at === "number").map((f: any) => ({
      id: s(f.id) || newId(), kind: (["call", "email", "text", "meeting", "task"].includes(f.kind) ? f.kind : "task"),
      at: f.at, note: s(f.note), createdAt: typeof f.createdAt === "number" ? f.createdAt : now,
      doneAt: typeof f.doneAt === "number" ? f.doneAt : null, ...(f.auto ? { auto: true } : {}),
    }))
    : [];
  const callbackAt = typeof raw?.callbackAt === "number" ? raw.callbackAt : null;
  if (!Array.isArray(raw?.followUps) && callbackAt != null && raw?.status === "queued") {
    followUps = [{ id: newId(), kind: "call", at: callbackAt, note: "Call back", createdAt: raw?.updatedAt ?? now, doneAt: null }];
  }
  const outcome = raw?.outcome ? s(raw.outcome) : null;
  const stage = raw?.stage && settings.stages.some((x) => x.key === raw.stage) ? s(raw.stage)
    : outcomeOf(settings, outcome)?.stage || (raw?.stage ? s(raw.stage) : firstStage(settings));
  const valueRaw = raw?.value ?? raw?.profiles;
  const lead: Lead = {
    id: s(raw?.id) || newId(),
    business: s(raw?.business),
    owner: s(raw?.owner),
    phone: s(raw?.phone),
    e164: s(raw?.e164),
    email: s(raw?.email),
    industry: s(raw?.industry),
    timeZone: s(raw?.timeZone),
    area: s(raw?.area),
    website: s(raw?.website),
    maps: s(raw?.maps),
    reviews: s(raw?.reviews),
    rating: s(raw?.rating),
    extra: raw?.extra && typeof raw.extra === "object" ? raw.extra : {},
    fields: raw?.fields && typeof raw.fields === "object" ? raw.fields : {},
    tags: Array.isArray(raw?.tags) ? [...new Set<string>(raw.tags.map(String).map((t: string) => t.trim()).filter(Boolean))] : [],
    notes: s(raw?.notes),
    source: s(raw?.source),
    stage,
    value: valueRaw == null || valueRaw === "" || !Number.isFinite(Number(valueRaw)) ? null : Number(valueRaw),
    status: raw?.status === "done" ? "done" : "queued",
    outcome,
    attempts: Number(raw?.attempts) || 0,
    lastCallAt: typeof raw?.lastCallAt === "number" ? raw.lastCallAt : null,
    ...(raw?.lastFrom ? { lastFrom: s(raw.lastFrom) } : {}),
    queueAt: typeof raw?.queueAt === "number" ? raw.queueAt : now,
    callbackAt: null,
    followUps,
    createdAt: typeof raw?.createdAt === "number" ? raw.createdAt : now,
    updatedAt: typeof raw?.updatedAt === "number" ? raw.updatedAt : now,
    history,
  };
  return synced(lead);
}
