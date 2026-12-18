// Shared shapes for the CRM. Leads live in the browser (IndexedDB), so these
// types are the whole data model — there is no server database.
//
// Outcomes, pipeline stages and custom fields are defined by the user in
// Settings (see settings.ts), so their keys are plain strings here.

export type OutcomeKey = string;
export type StageKey = string;

export type DialMode = "single" | "triple" | "manual";

// What happened on one dial attempt, from the phone's point of view.
export type CallResult =
  | "answered"     // a person (or machine) picked up and you were connected
  | "no answer"    // rang out, or we stopped ringing at the 3-line timeout
  | "busy"
  | "failed"       // carrier rejected / number not in service / network error
  | "dropped"      // 3-line dial: another line answered first, this one was cut
  | "instant"      // legacy history only — pickup speed no longer rejects a call
  | "canceled"     // stopped by the operator, not evidence that a lead didn't answer
  | "manual";      // dialed from your own phone (tel: link); the outcome says how it went

export type FollowUpKind = "call" | "email" | "text" | "meeting" | "task";

export const FOLLOW_UP_KINDS: { key: FollowUpKind; label: string; verb: string }[] = [
  { key: "call", label: "Call", verb: "Call" },
  { key: "email", label: "Email", verb: "Email" },
  { key: "text", label: "Text", verb: "Text" },
  { key: "meeting", label: "Meeting", verb: "Meet" },
  { key: "task", label: "To-do", verb: "Do" },
];
export const followUpKindLabel = (k: FollowUpKind) => FOLLOW_UP_KINDS.find((x) => x.key === k)?.label ?? k;

// A scheduled next step. Pending call follow-ups drive the call queue: the lead
// comes back to the top of the queue when the earliest one is due.
export type FollowUp = {
  id: string;
  kind: FollowUpKind;
  at: number;              // when it's due
  note: string;
  createdAt: number;
  doneAt: number | null;   // completed (or replaced by a newer call)
  auto?: boolean;          // created by an outcome rule / cadence, not by hand
};

export type HistoryEntry =
  | { at: number; kind: "call"; mode: DialMode; result: CallResult; secs?: number; detail?: string; from?: string }
  | { at: number; kind: "outcome"; outcome: OutcomeKey; label?: string; value?: number; profiles?: number; callbackAt?: number | null; auto?: boolean; retry?: boolean }
  | { at: number; kind: "requeue"; why: string }
  | { at: number; kind: "note"; text: string }
  | { at: number; kind: "stage"; from: StageKey; to: StageKey }
  | { at: number; kind: "activity"; activity: FollowUpKind; text: string }
  | { at: number; kind: "followup"; action: "added" | "done" | "snoozed" | "removed"; followUp: FollowUpKind; due: number; note?: string; auto?: boolean };

export type Lead = {
  id: string;
  business: string;        // company / account name (or the person's name for B2C)
  owner: string;           // contact person
  phone: string;           // as imported, for display
  e164: string;            // +15105551234 — what gets dialed; "" when unusable
  email: string;
  industry: string;
  timeZone?: string;       // IANA zone; optional for older browser backups
  area: string;
  website: string;
  maps: string;
  reviews: string;
  rating: string;
  extra: Record<string, string>;  // every other CSV column, shown under Details
  fields: Record<string, string>; // values for the custom fields defined in Settings
  tags: string[];
  notes: string;           // free-form scratchpad
  source: string;          // file it came from, or "Added by hand"
  stage: StageKey;         // pipeline stage
  value: number | null;    // deal value / units / anything numeric (label set in Settings)
  status: "queued" | "done";
  outcome: OutcomeKey | null;
  attempts: number;
  lastCallAt: number | null;
  lastFrom?: string;       // our number it was last called from
  queueAt: number;         // position in the queue (lower = sooner)
  callbackAt: number | null; // earliest pending call follow-up; null = whenever its turn comes
  followUps: FollowUp[];
  createdAt: number;
  updatedAt: number;
  history: HistoryEntry[];
};
