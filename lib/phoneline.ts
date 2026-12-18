// The phone. One Telnyx WebRTC client in the browser places every call
// directly — no server-side call control, no webhooks, no conference bridge.
//
//   Call      → one line to the current lead.
//   Call 3    → three lines at once. The first line a person answers is
//               connected (its audio unmutes); the other two are hung up.
//               Pickup speed is never used to guess whether a person answered.
//
// Practice mode swaps the Telnyx client for a simulator with the same surface,
// so the whole flow can be rehearsed (and tested) without placing real calls.

import type { CallResult, DialMode } from "./types";

export type LinePhase = "dialing" | "ringing" | "live" | "ended";
export type LineRole = "pending" | "winner" | "dropped" | "missed" | "instant";

export type Line = {
  key: string;
  leadId: string;
  to: string;
  from: string;
  phase: LinePhase;
  role: LineRole;
  result: CallResult | null;
  detail: string;
  startedAt: number;
  answeredAt: number | null;
  endedAt: number | null;
};

export type ConnState = "off" | "connecting" | "ready" | "error";

export type EngineSnapshot = {
  conn: ConnState;
  connError: string;
  mode: DialMode | null;
  groupId: number;
  lines: Line[];
  winnerKey: string | null;
  muted: boolean;
  busy: boolean;
  starting: boolean;
};

export type GroupEvent =
  | { type: "connected"; groupId: number; mode: DialMode; winner: Line; dropped: Line[] }
  | { type: "line-ended"; groupId: number; mode: DialMode; line: Line }
  | { type: "finished"; groupId: number; mode: DialMode; lines: Line[]; winner: Line | null };

// Minimal surface of @telnyx/webrtc that we use (the simulator implements it too).
export type RtcCall = {
  id: string;
  state: string;
  cause?: string;
  causeCode?: number;
  sipCode?: number;
  sipReason?: string;
  hangup: () => unknown;
  dtmf: (d: string) => void;
  muteAudio: () => void;
  unmuteAudio: () => void;
};
export type RtcClient = {
  connect: () => unknown;
  disconnect: () => unknown;
  on: (ev: string, cb: (x: any) => void) => unknown;
  newCall: (opts: Record<string, unknown>) => RtcCall;
};

export const RING_TIMEOUT_MS = 22_000;
export const SINGLE_RING_TIMEOUT_MS = 30_000;

type Opts = {
  simulate: boolean;
  ringTimeoutMs?: number;
  getToken: () => Promise<string>;
  createClient?: () => Promise<RtcClient>;
};

type Leg = { call: RtcCall | null; line: Line; audio: HTMLAudioElement | null; timer: ReturnType<typeof setTimeout> | null; ending: boolean };

export class PhoneEngine {
  private client: RtcClient | null = null;
  private legs = new Map<string, Leg>();
  private byCallId = new Map<string, string>();
  private listeners = new Set<() => void>();
  private groupListeners = new Set<(e: GroupEvent) => void>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closing = false;
  private starting = false;
  private lifecycle = 0;
  private dialEpoch = 0;
  private groupStopped = false;
  private micChecked = false;
  private snap: EngineSnapshot = { conn: "off", connError: "", mode: null, groupId: 0, lines: [], winnerKey: null, muted: false, busy: false, starting: false };

  constructor(private opts: Opts) {}

  // ---- subscription (useSyncExternalStore-friendly) ----
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;
  onGroup(fn: (e: GroupEvent) => void) { this.groupListeners.add(fn); return () => { this.groupListeners.delete(fn); }; }

  private set(patch: Partial<EngineSnapshot>) {
    this.snap = { ...this.snap, ...patch, lines: [...this.legs.values()].map((l) => ({ ...l.line })) };
    this.listeners.forEach((f) => f());
  }
  private emit(e: GroupEvent) { this.groupListeners.forEach((f) => f(e)); }

  // ---- connection ----
  async connect(): Promise<void> {
    if (this.snap.conn === "connecting" || this.snap.conn === "ready") return;
    this.closing = false;
    const lifecycle = ++this.lifecycle;
    this.dropClient();
    this.set({ conn: "connecting", connError: "" });
    try {
      let client: RtcClient;
      if (this.opts.createClient) {
        client = await this.opts.createClient();
      } else if (this.opts.simulate) {
        client = new SimClient();
      } else {
        const token = await this.opts.getToken();
        const { TelnyxRTC } = await import("@telnyx/webrtc");
        client = new TelnyxRTC({ login_token: token }) as unknown as RtcClient;
      }
      if (this.closing || lifecycle !== this.lifecycle) { this.ignoreAsync(() => client.disconnect()); return; }
      this.client = client;
      client.on("telnyx.ready", () => { if (this.client === client) this.set({ conn: "ready", connError: "" }); });
      client.on("telnyx.error", (e: any) => {
        if (this.client !== client) return;
        const msg = String(e?.error?.message || e?.message || e?.error || "Phone connection error");
        // once registered, an error is about one call (it also arrives as a hangup) — keep the line up
        this.set(this.snap.conn === "ready" ? { connError: msg } : { conn: "error", connError: msg });
      });
      client.on("telnyx.socket.close", () => {
        if (this.client !== client || this.closing) return;
        this.set({ conn: "connecting" });
        this.scheduleReconnect();
      });
      client.on("telnyx.notification", (n: any) => {
        if (this.client !== client) return;
        if (n?.type === "callUpdate" && n.call) this.onCallUpdate(n.call as RtcCall);
      });
      await client.connect();
    } catch (e: any) {
      if (this.closing || lifecycle !== this.lifecycle) return;
      this.dropClient();
      this.set({ conn: "error", connError: String(e?.message || e) });
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closing) return;
      if (this.snap.busy || this.starting) { this.scheduleReconnect(); return; } // never rebuild mid-call
      this.dropClient();
      this.set({ conn: "off" });
      void this.connect();
    }, 3000);
  }

  private dropClient() {
    const c = this.client;
    this.client = null;
    this.ignoreAsync(() => c?.disconnect());
  }

  disconnect() {
    this.closing = true;
    ++this.lifecycle;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.hangup();
    this.dropClient();
    this.set({ conn: "off" });
  }

  // ---- dialing ----
  private async ensureMic(): Promise<string | null> {
    if (this.micChecked || this.opts.simulate) return null;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      this.micChecked = true;
      return null;
    } catch {
      return "Microphone is blocked. Click the icon at the right of Chrome's address bar and allow the microphone.";
    }
  }

  // Returns an error message, or null when the lines are ringing.
  async dial(targets: { leadId: string; to: string; from: string }[], mode: DialMode): Promise<string | null> {
    if (this.snap.busy || this.starting) return "Already on a call.";
    if (!this.client || this.snap.conn !== "ready") return "The phone isn't connected yet.";
    if (!targets.length) return "Nobody left in the queue.";
    if (targets.length > (mode === "single" ? 1 : 3)) return "Too many lines for this dial mode.";
    if (new Set(targets.map((t) => t.to)).size !== targets.length || new Set(targets.map((t) => t.leadId)).size !== targets.length) return "The same lead cannot be dialed twice in one batch.";
    if (!this.opts.simulate && targets.some((t) => !t.from)) return "Pick a caller ID number first.";
    this.starting = true;
    const epoch = ++this.dialEpoch;
    this.set({ starting: true });
    try {
      const micErr = await this.ensureMic();
      if (this.closing || epoch !== this.dialEpoch) return "Call canceled.";
      if (micErr) return micErr;
      if (!this.client || this.snap.conn !== "ready") return "The phone isn't connected yet.";
      this.startGroup(targets, mode);
      return null;
    } finally {
      this.starting = false;
      this.set({ starting: false });
    }
  }

  private startGroup(targets: { leadId: string; to: string; from: string }[], mode: DialMode) {
    const client = this.client!;
    const groupId = this.snap.groupId + 1;
    this.legs.clear();
    this.byCallId.clear();
    this.groupStopped = false;
    const now = Date.now();
    for (const t of targets) {
      const key = `g${groupId}-${t.leadId}`;
      const audio = document.createElement("audio");
      audio.autoplay = true;
      audio.setAttribute("playsinline", "");
      audio.muted = mode === "triple"; // 3 lines ringing at once: stay silent until one answers
      audio.dataset.line = key;
      document.body.appendChild(audio);
      const line: Line = { key, leadId: t.leadId, to: t.to, from: t.from, phase: "dialing", role: "pending", result: null, detail: "", startedAt: now, answeredAt: null, endedAt: null };
      this.legs.set(key, { call: null, line, audio, timer: null, ending: false });
    }
    this.set({ mode, groupId, winnerKey: null, muted: false, busy: true });

    for (const leg of this.legs.values()) {
      if (leg.ending || leg.line.phase === "ended") continue;
      try {
        const call = client.newCall({
          id: leg.line.key,
          destinationNumber: leg.line.to,
          callerNumber: leg.line.from,
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
          remoteElement: leg.audio,
          mutedMicOnStart: mode === "triple",
        });
        leg.call = call;
        this.byCallId.set(call.id, leg.line.key);
        if (!this.isFinished(leg) && leg.line.phase !== "live" && !leg.ending) {
          leg.timer = setTimeout(() => this.ringTimeout(leg.line.key), this.opts.ringTimeoutMs ?? (mode === "single" ? SINGLE_RING_TIMEOUT_MS : RING_TIMEOUT_MS));
        }
      } catch (e: any) {
        this.finishLine(leg, "failed", String(e?.message || e));
      }
    }
    this.set({});
  }

  private legFor(call: RtcCall): Leg | undefined {
    const key = this.byCallId.get(call.id) ?? call.id;
    return this.legs.get(key);
  }

  private onCallUpdate(call: RtcCall) {
    const leg = this.legFor(call);
    if (!leg || leg.line.phase === "ended") return;
    if (!leg.call) { leg.call = call; this.byCallId.set(call.id, leg.line.key); }
    if (leg.ending && !["hangup", "destroy", "purge"].includes(call.state)) {
      this.ignoreAsync(() => call.muteAudio());
      return;
    }
    switch (call.state) {
      case "new": case "requesting": case "trying": case "recovering":
        if (leg.line.role === "winner") return; // keep the connected lead through SDK recovery
        leg.line.phase = "dialing"; this.set({}); break;
      case "ringing": case "early":
        if (leg.line.role === "winner") return;
        leg.line.phase = "ringing"; this.set({}); break;
      case "active":
        this.onAnswer(leg); break;
      case "hangup": case "destroy": case "purge":
        this.finishLine(leg, causeToResult(call), causeText(call)); break;
    }
  }

  private onAnswer(leg: Leg) {
    if (leg.line.phase === "live") return;
    const mode = this.snap.mode ?? "single";
    const now = Date.now();
    if (this.snap.winnerKey) { // someone else already got this group
      leg.line.role = "dropped"; leg.line.result = "dropped"; leg.line.detail = "answered after another line";
      this.hangupLeg(leg); this.set({}); return;
    }
    leg.line.phase = "live"; leg.line.role = "winner"; leg.line.result = "answered"; leg.line.answeredAt = now;
    this.set({ winnerKey: leg.line.key }); // reserve the winner before any synchronous hangup notifications
    this.ignoreAsync(() => leg.call?.unmuteAudio());
    if (leg.timer) { clearTimeout(leg.timer); leg.timer = null; }
    if (leg.audio) { leg.audio.muted = false; void leg.audio.play?.().catch(() => {}); }
    const dropped: Line[] = [];
    for (const other of this.legs.values()) {
      if (other === leg || other.line.phase === "ended") continue;
      other.line.role = "dropped"; other.line.result = "dropped"; other.line.detail = "another line answered first";
      dropped.push({ ...other.line });
      this.hangupLeg(other);
    }
    this.set({});
    this.emit({ type: "connected", groupId: this.snap.groupId, mode, winner: { ...leg.line }, dropped });
  }

  private ringTimeout(key: string) {
    const leg = this.legs.get(key);
    if (!leg || leg.ending || leg.line.phase === "ended" || leg.line.phase === "live" || leg.line.role !== "pending") return;
    const timeout = this.opts.ringTimeoutMs ?? (this.snap.mode === "single" ? SINGLE_RING_TIMEOUT_MS : RING_TIMEOUT_MS);
    leg.line.role = "missed"; leg.line.result = "no answer"; leg.line.detail = `no pickup in ${Math.round(timeout / 1000)}s`;
    this.hangupLeg(leg);
    this.set({});
  }

  private hangupLeg(leg: Leg) {
    if (leg.ending || leg.line.phase === "ended") return;
    leg.ending = true;
    if (leg.timer) { clearTimeout(leg.timer); leg.timer = null; }
    if (leg.audio) leg.audio.muted = true;
    this.ignoreAsync(() => leg.call?.muteAudio());
    this.ignoreAsync(() => leg.call?.hangup());
    // Telnyx confirms hangups asynchronously; if it never does, close the line ourselves.
    if (!this.isFinished(leg)) leg.timer = setTimeout(() => {
      if (this.legs.get(leg.line.key) === leg && leg.line.phase !== "ended") this.finishLine(leg, leg.line.result ?? "no answer", leg.line.detail);
    }, 4000);
  }

  private isFinished(leg: Leg) { return leg.line.phase === "ended"; }

  private ignoreAsync(fn: () => unknown) {
    try { void Promise.resolve(fn()).catch(() => {}); } catch { /* cleanup must not reject */ }
  }

  private finishLine(leg: Leg, result: CallResult, detail: string) {
    if (leg.line.phase === "ended" || this.legs.get(leg.line.key) !== leg) return;
    const now = Date.now();
    if (leg.timer) { clearTimeout(leg.timer); leg.timer = null; }
    leg.line.phase = "ended";
    leg.line.endedAt = now;
    if (leg.line.role === "pending") { leg.line.role = "missed"; leg.line.result = result; leg.line.detail = detail; }
    if (leg.audio) { leg.audio.muted = true; leg.audio.srcObject = null; leg.audio.remove(); leg.audio = null; }
    const mode = this.snap.mode ?? "single";
    this.emit({ type: "line-ended", groupId: this.snap.groupId, mode, line: { ...leg.line } });
    const all = [...this.legs.values()];
    if (all.every((l) => l.line.phase === "ended")) {
      const winner = all.find((l) => l.line.role === "winner")?.line ?? null;
      this.set({ busy: false, muted: false });
      this.emit({ type: "finished", groupId: this.snap.groupId, mode, lines: all.map((l) => ({ ...l.line })), winner: winner ? { ...winner } : null });
    } else {
      this.set({});
    }
  }

  hangup() {
    ++this.dialEpoch;
    this.groupStopped = true;
    for (const leg of this.legs.values()) {
      if (leg.line.phase === "ended") continue;
      if (leg.line.role === "pending") { leg.line.role = "missed"; leg.line.result = "canceled"; leg.line.detail = "you hung up"; }
      this.hangupLeg(leg);
    }
    this.set({});
  }

  wasStopped() { return this.groupStopped; }

  private liveCall(): RtcCall | null {
    for (const leg of this.legs.values()) if (!leg.ending && leg.line.phase === "live" && leg.call) return leg.call;
    return null;
  }

  toggleMute() {
    const c = this.liveCall();
    if (!c) return;
    try { this.snap.muted ? c.unmuteAudio() : c.muteAudio(); } catch { /* ignore */ }
    this.set({ muted: !this.snap.muted });
  }

  sendDigit(d: string) {
    const c = this.liveCall();
    if (!c || !/^[0-9*#]$/.test(d)) return;
    try { c.dtmf(d); } catch { /* ignore */ }
  }
}

// ---- Telnyx hangup causes → what we show and log ----
export function failText(detail: string): string {
  const d = detail.toUpperCase();
  if (/UNALLOCATED|NUMBER_CHANGED|SIP 404|SIP 410|SIP 484|INVALID_NUMBER/.test(d)) return "Number not in service";
  if (/REJECTED|SIP 603|SIP 403/.test(d)) return "Call rejected";
  if (/BARRED|BEARERCAPABILITY|NOTAUTH/.test(d)) return "Blocked by Telnyx — check the account";
  if (/OUT_OF_ORDER|TEMPORARY_FAILURE|SERVICE_UNAVAILABLE|SIP 50[23]/.test(d)) return "Carrier error — try again";
  return "Couldn't connect";
}

function causeText(call: RtcCall): string {
  const parts = [call.cause, call.sipCode ? `SIP ${call.sipCode}` : "", call.sipReason].filter(Boolean);
  return parts.join(" · ");
}

export function causeToResult(call: Pick<RtcCall, "cause" | "sipCode">): CallResult {
  const cause = String(call.cause || "").toUpperCase();
  const sip = Number(call.sipCode || 0);
  if (cause === "USER_BUSY" || sip === 486 || sip === 600) return "busy";
  if (
    ["UNALLOCATED_NUMBER", "NO_ROUTE_DESTINATION", "NUMBER_CHANGED", "INVALID_NUMBER_FORMAT", "DESTINATION_OUT_OF_ORDER",
      "NETWORK_OUT_OF_ORDER", "NORMAL_TEMPORARY_FAILURE", "INCOMPATIBLE_DESTINATION", "CALL_REJECTED", "SERVICE_UNAVAILABLE",
      "BEARERCAPABILITY_NOTAUTH", "OUTGOING_CALL_BARRED", "MANDATORY_IE_MISSING"].includes(cause) ||
    [403, 404, 410, 484, 488, 502, 503, 603].includes(sip)
  ) return "failed";
  return "no answer";
}

// ---- Practice mode: a fake phone network with the same surface as TelnyxRTC ----
// The last digit of the number decides what happens, so every path can be tried:
//   1 4 7 → answers after a few rings   2 5 8 → rings out   3 → busy
//   6 → answers instantly (machine)     9 → number not in service   0 → slow answer
class SimClient implements RtcClient {
  private handlers = new Map<string, ((x: any) => void)[]>();
  on(ev: string, cb: (x: any) => void) { this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), cb]); }
  fire(ev: string, x?: unknown) { (this.handlers.get(ev) ?? []).forEach((f) => f(x)); }
  connect() { setTimeout(() => this.fire("telnyx.ready"), 250); }
  disconnect() { /* nothing to close */ }
  newCall(opts: Record<string, unknown>): RtcCall { return new SimCall(this, String(opts.id), String(opts.destinationNumber)); }
}

class SimCall implements RtcCall {
  state = "new";
  cause = "";
  sipCode = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  constructor(private client: SimClient, public id: string, to: string) {
    const last = to.slice(-1);
    const jitter = (to.charCodeAt(to.length - 2) % 7) * 250;
    this.at(150, "requesting");
    this.at(400, "trying");
    if (last === "3") { this.end(1600, "USER_BUSY", 486); return; }
    if (last === "9") { this.end(1400, "UNALLOCATED_NUMBER", 404); return; }
    if (last === "6") { this.at(700, "active"); return; }
    this.at(1100, "early");
    if ("147".includes(last)) this.at(3200 + jitter, "active");
    else if (last === "0") this.at(9000, "active");
    else this.end(30_000, "NO_ANSWER", 480);
  }
  private at(ms: number, state: string) {
    this.timers.push(setTimeout(() => { if (this.state === "hangup" || this.state === "destroy") return; this.state = state; this.push(); }, ms));
  }
  private end(ms: number, cause: string, sip: number) {
    this.timers.push(setTimeout(() => this.close(cause, sip), ms));
  }
  private close(cause: string, sip: number) {
    if (this.state === "hangup" || this.state === "destroy") return;
    this.timers.forEach(clearTimeout);
    this.cause = cause; this.sipCode = sip;
    this.state = "hangup"; this.push();
    setTimeout(() => { this.state = "destroy"; this.push(); }, 120);
  }
  private push() { this.client.fire("telnyx.notification", { type: "callUpdate", call: this }); }
  hangup() { this.close(this.state === "active" ? "NORMAL_CLEARING" : "ORIGINATOR_CANCEL", 0); }
  dtmf() { /* tones go nowhere in practice */ }
  muteAudio() { /* no mic in practice */ }
  unmuteAudio() { /* no mic in practice */ }
}
