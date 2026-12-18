import { test } from "node:test";
import assert from "node:assert/strict";
import { assignCallerIds } from "../lib/callerid";

const A = "+15105550171", B = "+15105550172", C = "+15105550173";

test("3 at once: each line calls from a different number, starting with the chosen caller ID", () => {
  const ids = assignCallerIds([{ id: "1" }, { id: "2" }, { id: "3" }], [A, B, C], B);
  assert.deepEqual([...ids.values()], [B, C, A]);
  assert.equal(new Set(ids.values()).size, 3);
});

test("a lead called before keeps its number when free; the rest still get distinct numbers", () => {
  const ids = assignCallerIds([{ id: "1" }, { id: "2", lastFrom: A }, { id: "3", lastFrom: A }], [A, B, C], A);
  assert.equal(ids.get("2"), A);
  assert.equal(new Set(ids.values()).size, 3);
  assert.notEqual(ids.get("3"), A);
});

test("old numbers that are gone are ignored; more lines than numbers wrap around", () => {
  const ids = assignCallerIds([{ id: "1", lastFrom: "+15550000000" }, { id: "2" }, { id: "3" }], [A, B], A);
  assert.deepEqual([...ids.values()], [A, B, A]);
});

test("single call: the lead's previous number, else the chosen caller ID, else the first number", () => {
  assert.equal(assignCallerIds([{ id: "1", lastFrom: C }], [A, B, C], A).get("1"), C);
  assert.equal(assignCallerIds([{ id: "1" }], [A, B, C], B).get("1"), B);
  assert.equal(assignCallerIds([{ id: "1" }], [A, B, C], "").get("1"), A);
  assert.equal(assignCallerIds([{ id: "1" }], [], A).size, 0);
});
