import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { PhoneEngine, type GroupEvent, type RtcCall, type RtcClient } from "../lib/phoneline";

// The engine only needs <audio> elements from the DOM.
(globalThis as any).document = {
  createElement: () => ({ dataset: {}, muted: false, srcObject: null, setAttribute() {}, remove() {}, play: async () => {} }),
  body: { appendChild() {} },
};

async function setup() {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  const engine = new PhoneEngine({ simulate: true, getToken: async () => "x" });
  const events: GroupEvent[] = [];
  engine.onGroup((e) => events.push(e));
  await engine.connect();
  mock.timers.tick(300); // simulator registers
  assert.equal(engine.getSnapshot().conn, "ready");
  return { engine, events };
}
const flush = () => new Promise<void>((r) => queueMicrotask(r));

test("3 lines: first answer wins, the still-ringing line is cut, a busy line is logged busy", async (t) => {
  t.after(() => mock.timers.reset());
  const { engine, events } = await setup();
  const p = engine.dial([{ leadId: "busy", to: "+15105550133", from: "+1A" }, { leadId: "human", to: "+15105550101", from: "+1B" }, { leadId: "ringer", to: "+15105550142", from: "+1C" }], "triple");
  await flush(); await flush();
  assert.equal(await p, null);
  mock.timers.tick(2000);
  assert.equal(engine.getSnapshot().lines.find((l) => l.leadId === "busy")?.result, "busy");
  assert.deepEqual(engine.getSnapshot().lines.map((l) => l.from), ["+1A", "+1B", "+1C"], "each line keeps its own caller ID");
  mock.timers.tick(3000); // human answers at ~3.2-4.7s
  const connected = events.find((e) => e.type === "connected");
  assert.ok(connected && connected.type === "connected");
  assert.equal(connected.winner.leadId, "human");
  assert.deepEqual(connected.dropped.map((l) => l.leadId), ["ringer"]);
  mock.timers.tick(500);
  const snap = engine.getSnapshot();
  assert.equal(snap.lines.find((l) => l.leadId === "ringer")?.phase, "ended");
  assert.equal(snap.lines.find((l) => l.leadId === "human")?.phase, "live");
  assert.equal(snap.busy, true);
  engine.hangup();
  mock.timers.tick(500);
  const fin = events.at(-1);
  assert.ok(fin && fin.type === "finished");
  assert.equal(fin.winner?.leadId, "human");
  assert.equal(engine.getSnapshot().busy, false);
  const ended = events.filter((e) => e.type === "line-ended").map((e) => e.type === "line-ended" && [e.line.leadId, e.line.result]);
  assert.deepEqual(ended, [["busy", "busy"], ["ringer", "dropped"], ["human", "answered"]]);
});

test("3 lines: a fast pickup connects instead of being guessed to be a recording", async (t) => {
  t.after(() => mock.timers.reset());
  const { engine, events } = await setup();
  await engine.dial([{ leadId: "fast", to: "+15105550156", from: "+1A" }, { leadId: "r1", to: "+15105550142", from: "+1B" }, { leadId: "r2", to: "+15105550125", from: "+1C" }], "triple");
  mock.timers.tick(1000);
  assert.equal(engine.getSnapshot().winnerKey, "g1-fast");
  assert.equal(engine.getSnapshot().lines[0].result, "answered");
  assert.ok(events.some((e) => e.type === "connected" && e.winner.leadId === "fast"));
  assert.deepEqual(engine.getSnapshot().lines.slice(1).map((l) => l.result), ["dropped", "dropped"]);
  engine.hangup();
  mock.timers.tick(40_000);
  assert.equal(events.filter((e) => e.type === "finished").length, 1);
});

test("single line: rings out to no answer; a live call ends when you hang up", async (t) => {
  t.after(() => mock.timers.reset());
  const { engine, events } = await setup();
  await Promise.all([engine.dial([{ leadId: "a", to: "+15105550142", from: "+1A" }], "single"), flush()]);
  mock.timers.tick(29_000);
  assert.equal(engine.getSnapshot().lines[0].phase, "ringing");
  mock.timers.tick(2000);
  let fin = events.at(-1);
  assert.ok(fin && fin.type === "finished" && fin.winner === null);
  assert.equal(fin.lines[0].result, "no answer");

  await Promise.all([engine.dial([{ leadId: "b", to: "+15105550156", from: "+1A" }], "single"), flush()]);
  mock.timers.tick(1000);
  assert.equal(engine.getSnapshot().lines[0].phase, "live", "no instant filter on a single dial");
  assert.equal(await engine.dial([{ leadId: "c", to: "+15105550101", from: "+1A" }], "single"), "Already on a call.");
  engine.hangup();
  mock.timers.tick(500);
  fin = events.at(-1);
  assert.ok(fin && fin.type === "finished");
  assert.equal(fin.winner?.leadId, "b");
});

function fakeNetwork() {
  const handlers = new Map<string, (x?: unknown) => void>();
  const calls: (RtcCall & { muted: boolean; options: Record<string, unknown>; hangups: number })[] = [];
  const client: RtcClient = {
    on(ev, fn) { handlers.set(ev, fn); },
    connect() { handlers.get("telnyx.ready")?.(); },
    disconnect() {},
    newCall(options) {
      const call = {
        id: String(options.id), state: "new", muted: !!options.mutedMicOnStart, options, hangups: 0,
        hangup() { this.hangups++; return Promise.reject(new Error("socket already closed")); },
        muteAudio() { this.muted = true; }, unmuteAudio() { this.muted = false; }, dtmf() {},
      };
      calls.push(call);
      return call;
    },
  };
  const update = (call: RtcCall, state: string) => { call.state = state; handlers.get("telnyx.notification")?.({ type: "callUpdate", call }); };
  return { client, calls, update };
}

test("only the first of two simultaneous pickups gets audio; late active updates cannot reopen a cut line", async (t) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  t.after(() => mock.timers.reset());
  const net = fakeNetwork();
  const engine = new PhoneEngine({ simulate: true, getToken: async () => "unused", createClient: async () => net.client });
  const events: GroupEvent[] = [];
  engine.onGroup((e) => events.push(e));
  await engine.connect();
  await engine.dial([1, 2, 3].map((n) => ({ leadId: String(n), to: `+1510555010${n}`, from: `+1510555020${n}` })), "triple");
  assert.deepEqual(net.calls.map((c) => c.muted), [true, true, true]);
  net.update(net.calls[0], "active");
  net.update(net.calls[1], "active");
  assert.deepEqual(net.calls.map((c) => c.muted), [false, true, true]);
  assert.equal(engine.getSnapshot().winnerKey, "g1-1");
  assert.equal(events.filter((e) => e.type === "connected").length, 1);
  net.update(net.calls[0], "recovering");
  net.update(net.calls[0], "active");
  assert.equal(engine.getSnapshot().lines[0].role, "winner", "SDK recovery must not cut the connected winner");
  assert.equal(net.calls[0].hangups, 0);
  assert.equal(events.filter((e) => e.type === "connected").length, 1);
  mock.timers.tick(4001);
  assert.equal(engine.getSnapshot().lines[1].phase, "ended");
  engine.hangup();
  mock.timers.tick(4001);
  await flush();
  assert.equal(events.filter((e) => e.type === "finished").length, 1, "async hangup rejection is handled and the watchdog closes the batch");
});

test("Stop while microphone permission is pending never starts a call", async (t) => {
  const { engine } = await setup();
  t.after(() => mock.timers.reset());
  const pending = engine.dial([{ leadId: "a", to: "+15105550101", from: "+1A" }], "single");
  assert.equal(engine.getSnapshot().starting, true);
  engine.hangup();
  assert.equal(await pending, "Call canceled.");
  assert.equal(engine.getSnapshot().lines.length, 0);
  assert.equal(engine.getSnapshot().starting, false);
});

test("a disconnected engine cannot be resurrected by a late token response", async () => {
  let provide!: (c: RtcClient) => void;
  const net = fakeNetwork();
  let registrations = 0;
  net.client.connect = () => { registrations++; };
  const engine = new PhoneEngine({ simulate: true, getToken: async () => "unused", createClient: () => new Promise((r) => { provide = r; }) });
  const connecting = engine.connect();
  engine.disconnect();
  provide(net.client);
  await connecting;
  assert.equal(registrations, 0);
  assert.equal(engine.getSnapshot().conn, "off");
});

test("single calls have a watchdog even when the carrier never sends a hangup", async (t) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  t.after(() => mock.timers.reset());
  const net = fakeNetwork();
  const engine = new PhoneEngine({ simulate: true, getToken: async () => "unused", createClient: async () => net.client });
  await engine.connect();
  await engine.dial([{ leadId: "a", to: "+15105550101", from: "+1A" }], "single");
  mock.timers.tick(30_001);
  mock.timers.tick(4001);
  assert.equal(engine.getSnapshot().busy, false);
  assert.equal(engine.getSnapshot().lines[0].result, "no answer");
  await flush();
});

test("duplicate destinations are rejected before creating any phone calls", async (t) => {
  const { engine } = await setup();
  t.after(() => mock.timers.reset());
  const result = await engine.dial(["a", "b"].map((leadId) => ({ leadId, to: "+15105550101", from: "+1A" })), "triple");
  assert.match(result ?? "", /twice/);
  assert.equal(engine.getSnapshot().lines.length, 0);
});
