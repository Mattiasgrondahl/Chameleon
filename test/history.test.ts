import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { evaluate, updateHistory, type IterationRecord } from "../src/history.js";
import type { CompareResult, Finding, Severity } from "../src/types.js";

const rec = (iteration: number, high: number, medium: number, low: number, matchRatio: number, keys: string[] = []): IterationRecord => ({
  iteration,
  at: "2026-01-01T00:00:00.000Z",
  matchRatio,
  counts: { high, medium, low },
  score: high * 9 + medium * 3 + low,
  keys,
});

test("first run asks to continue", () => {
  const p = evaluate([rec(1, 2, 0, 0, 0.9)], 6);
  assert.equal(p.status, "first-run");
  assert.equal(p.shouldContinue, true);
});

test("no high or medium findings means target reached", () => {
  const p = evaluate([rec(1, 2, 0, 0, 0.9), rec(2, 0, 0, 3, 0.99)], 6);
  assert.equal(p.status, "target-reached");
  assert.equal(p.shouldContinue, false);
});

test("fewer findings is improved and lists resolved keys", () => {
  const p = evaluate([rec(1, 2, 1, 0, 0.9, ["a", "b", "c"]), rec(2, 1, 1, 0, 0.93, ["b", "c"])], 6);
  assert.equal(p.status, "improved");
  assert.deepEqual(p.resolved, ["a"]);
  assert.deepEqual(p.introduced, []);
});

test("worse score is a regression", () => {
  const p = evaluate([rec(1, 1, 0, 0, 0.95, ["a"]), rec(2, 2, 0, 0, 0.94, ["a", "x"])], 6);
  assert.equal(p.status, "regressed");
  assert.deepEqual(p.introduced, ["x"]);
});

test("two non-improving runs stop the loop", () => {
  const once = evaluate([rec(1, 1, 0, 0, 0.95), rec(2, 1, 0, 0, 0.95)], 6);
  assert.equal(once.status, "stalled");
  assert.equal(once.shouldContinue, true);
  const twice = evaluate([rec(1, 1, 0, 0, 0.95), rec(2, 1, 0, 0, 0.95), rec(3, 1, 0, 0, 0.95)], 6);
  assert.equal(twice.status, "stalled");
  assert.equal(twice.shouldContinue, false);
});

test("iteration limit stops the loop", () => {
  const p = evaluate([rec(1, 3, 0, 0, 0.9), rec(2, 2, 0, 0, 0.92), rec(3, 1, 0, 0, 0.94)], 3);
  assert.equal(p.status, "limit-reached");
  assert.equal(p.shouldContinue, false);
});

function fakeResult(severities: Severity[], matchRatio: number): CompareResult {
  const findings: Finding[] = severities.map((s, i) => ({
    key: `k${i}`,
    category: "visual-difference",
    severity: s,
    confidence: "medium",
    basis: "measured",
    expected: "",
    actual: "",
    suggestion: "",
  }));
  const empty = Buffer.alloc(0);
  return {
    canvas: { width: 1, height: 1 },
    referenceSize: { width: 1, height: 1 },
    currentSize: { width: 1, height: 1 },
    diffPixels: 0,
    totalPixels: 1,
    matchRatio,
    regions: [],
    findings,
    domAnalysis: false,
    warnings: [],
    diffPng: empty,
    referencePng: empty,
    currentPng: empty,
  };
}

test("updateHistory appends to history.json and reset starts over", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "di-history-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  await updateHistory(dir, fakeResult(["high", "high"], 0.9));
  const second = await updateHistory(dir, fakeResult(["high"], 0.95));
  assert.equal(second.iteration, 2);
  assert.equal(second.status, "improved");
  const saved = JSON.parse(await readFile(join(dir, "history.json"), "utf8"));
  assert.equal(saved.iterations.length, 2);
  const fresh = await updateHistory(dir, fakeResult(["high"], 0.95), { reset: true });
  assert.equal(fresh.iteration, 1);
});

test("a different reference or page restarts the history instead of comparing apples to oranges", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "di-history-sig-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  await updateHistory(dir, fakeResult(["high", "high"], 0.9), { signature: "page-a" });
  const same = await updateHistory(dir, fakeResult(["high"], 0.95), { signature: "page-a" });
  assert.equal(same.iteration, 2);
  assert.equal(same.restarted, undefined);
  const other = await updateHistory(dir, fakeResult(["high", "high", "high"], 0.5), { signature: "page-b" });
  assert.equal(other.iteration, 1);
  assert.equal(other.status, "first-run");
  assert.equal(other.restarted, true);
  assert.match(other.reason, /restarted/);
});
