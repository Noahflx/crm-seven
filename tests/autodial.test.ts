import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { DialContinuation } from "../lib/autodial";

test("Stop cancels the pending next batch even at the last countdown second", (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const next = new DialContinuation();
  let calls = 0;
  next.schedule(() => true, () => calls++);
  mock.timers.tick(1000);
  mock.timers.tick(1000);
  assert.equal(next.getSnapshot(), 1);
  next.cancel();
  mock.timers.tick(30_000);
  assert.equal(calls, 0);
  assert.equal(next.getSnapshot(), null);
});

test("changing the active tab, connection or Keep dialing cannot launch a stale batch", (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const next = new DialContinuation();
  let allowed = true;
  let calls = 0;
  next.schedule(() => allowed, () => calls++);
  mock.timers.tick(1000);
  allowed = false;
  mock.timers.tick(1000);
  allowed = true;
  mock.timers.tick(30_000);
  assert.equal(calls, 0, "restoring the connection doesn't restart canceled dialing");
  next.schedule(() => allowed, () => calls++);
  for (let i = 0; i < 3; i++) mock.timers.tick(1000);
  assert.equal(calls, 1);
  assert.equal(next.getSnapshot(), null);
});
