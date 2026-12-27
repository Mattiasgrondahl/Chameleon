import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { evaluate, recordFor, updateHistory, withHistoryLock, type IterationRecord } from "../src/history.js";
import type { CompareResult, Finding, Severity } from "../src/types.js";

// Loop status, round counting and the history lock. No browser.

const dirs: string[] = [];
async function tempDir(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), name));
  dirs.push(dir);
  return dir;
}
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** What position findings add to a round: their part of the severe score, and how far off the elements are. */
interface Moves {
  severeMoves: number;
  offsets: number[][];
  severeOffsets: number[][];
}
const moves = (severeMoves: number, offsets: number[][], severeOffsets = offsets): Moves => ({ severeMoves, offsets, severeOffsets });

function rec(iteration: number, [high, medium, low]: [number, number, number], matchRatio: number, more: Partial<IterationRecord> = {}): IterationRecord {
  return { iteration, at: "", matchRatio, counts: { high, medium, low }, score: high * 9 + medium * 3 + low, keys: [], ...more };
}

const finding = (category: Finding["category"], severity: Severity, element: string): Finding => ({
  key: `${category}|${element}|`,
  category,
  severity,
  confidence: "high",
  basis: "measured",
  element,
  expected: `design ${element}`,
  actual: `page ${element}`,
  suggestion: "fix it",
});

const result = (findings: Finding[], matchRatio: number): CompareResult => ({
  canvas: { width: 100, height: 100 },
  referenceSize: { width: 100, height: 100 },
  currentSize: { width: 100, height: 100 },
  diffPixels: 0,
  totalPixels: 10_000,
  matchRatio,
  regions: [],
  findings,
  domAnalysis: true,
  warnings: [],
  diffPng: Buffer.alloc(0),
  referencePng: Buffer.alloc(0),
  currentPng: Buffer.alloc(0),
});

const CLEAN = result([], 1);
const WRONG_COLOUR = result([finding("color", "high", "#box")], 0.867);

// Measured pages with a card padding and an h1 mistake. The h1 pushes cards 1 to 3 down by 10px; the
// small padding pulls cards 4 to 6 up. With the padding fixed all six are off by the h1's 10px.
const PUSHED = [[0, 10]];
const AFTER_CARD_FIX = rec(2, [6, 1, 2], 0.9355, moves(54, PUSHED));

test("bug 31: a severe problem fixed with a better pixel match is not a regression because positions grew", () => {
  for (const [label, before] of [
    ["padding 12px instead of 24px", rec(1, [4, 2, 6], 0.9002, moves(27, [[0, 10], [0, -14]], PUSHED))],
    ["16px: the match rises by less than 2 points", rec(1, [4, 2, 5], 0.9199, moves(27, [[0, 10], [0, -6]], PUSHED))],
    ["18px: cards 4 to 6 were not reported before", rec(1, [3, 3, 2], 0.9288, moves(27, PUSHED))],
  ] as const) {
    const p = evaluate([before, AFTER_CARD_FIX], 6);
    assert.equal(p.status, "improved", `${label}: ${p.reason}`);
    assert.equal(p.shouldContinue, true);
    assert.doesNotMatch(p.reason, /made things worse|revert|did not get worse|No new high/i);
    assert.match(p.reason, /high \d -> 6/);
  }
});

test("bug 31: the next round without progress does not advise going back to before the good fix", () => {
  const p = evaluate([rec(1, [4, 2, 6], 0.9002, moves(27, [[0, 10], [0, -14]], PUSHED)), AFTER_CARD_FIX, { ...AFTER_CARD_FIX, iteration: 3 }], 6);
  assert.equal(p.status, "stalled", p.reason);
  assert.doesNotMatch(p.reason, /revert/);
});

test("bug 31: everything else that grew is still a regression", () => {
  const bad = (label: string, a: IterationRecord, b: IterationRecord) => {
    assert.equal(evaluate([a, b], 6).status, "regressed", label);
    assert.match(evaluate([a, b], 2).reason, /made things worse .*revert it before reporting/, label);
  };
  const none = moves(0, []);
  bad("a new high that is not a position", rec(1, [1, 1, 0], 0.9, none), rec(2, [2, 1, 0], 0.95, none));
  bad("no other severe problem went away", rec(1, [1, 1, 0], 0.9, moves(0, PUSHED, [])), rec(2, [2, 1, 0], 0.95, moves(9, PUSHED)));
  bad("the match did not rise", rec(1, [4, 2, 6], 0.935, moves(27, PUSHED)), AFTER_CARD_FIX);
  bad("the match fell", rec(1, [5, 1, 5], 0.8985, moves(27, PUSHED)), rec(2, [7, 1, 0], 0.8675, moves(63, PUSHED)));
  bad("older rounds do not say how much of the score is positions", rec(1, [4, 2, 6], 0.9002), AFTER_CARD_FIX);
  // The edit that fixed the colour also moved two boxes.
  const MOVED = [[72, 40], [-72, -40]];
  bad("boxes moved, and no other problem is left", rec(1, [1, 0, 0], 0.611, none), rec(2, [2, 0, 0], 0.9, moves(18, MOVED)));
  bad("boxes moved, another problem is left", rec(1, [1, 1, 0], 0.611, none), rec(2, [2, 1, 0], 0.9, moves(18, MOVED)));
  bad("boxes that were a little off moved much further", rec(1, [1, 1, 2], 0.611, moves(0, [[0, 3]], [])), rec(2, [2, 1, 0], 0.9, moves(18, MOVED)));
  bad("one of the moves is new", rec(1, [4, 2, 6], 0.9, moves(27, PUSHED)), rec(2, [6, 1, 2], 0.9355, moves(54, [[0, 10], [30, 0]])));
  bad("a move that does not say how far", rec(1, [4, 2, 6], 0.9, moves(27, [[0, 10], []])), rec(2, [6, 1, 2], 0.9355, moves(54, [[0, 10], []])));
});

test("bug 31: a round saves the weighted score of its high and medium position problems", () => {
  const r = recordFor(
    result([finding("position", "high", "#a"), finding("position", "medium", "#b"), finding("position", "low", "#c"), finding("color", "high", "#d")], 0.9),
    1,
    "",
  );
  assert.equal(r.severeMoves, 12);
});

test("bug 31: a round saves how far elements are from their place", () => {
  const at = (severity: Severity, element: string, x: number, y: number, by: number): Finding => ({
    ...finding("position", severity, element),
    region: { x, y, width: 50, height: 20 },
    expected: `top-left ≈ (${x}, ${y - by})`,
    actual: `top-left (${x}, ${y})`,
  });
  const r = recordFor(result([at("high", "#a", 32, 456, 10), at("high", "#b", 445, 456, 10), at("low", "#c", 32, 581, -3)], 0.9), 1, "");
  assert.deepEqual(r.offsets, [[0, 10], [0, -3]]);
  assert.deepEqual(r.severeOffsets, [[0, 10]]);
});

test("rounds captured at another pixel ratio are never compared", () => {
  const at2x = rec(1, [1, 1, 0], 0.994, { captureScale: 2 });
  const at1x = rec(2, [0, 7, 3], 0.9979);
  const grew = evaluate([at2x, at1x], 6);
  assert.equal(grew.status, "first-run", grew.reason);
  assert.equal(grew.iteration, 2, "the round still counts toward the approved limit");
  assert.equal(grew.previousMatchRatio, undefined);
  assert.match(grew.reason, /at 2x and this one at 1x.*new starting point/);
  assert.match(grew.reason, /too big to capture at 2x: .*revert it before the next fix/, "a page that grew by mistake is named");
  assert.match(evaluate([at2x, at1x], 2).reason, /too big to capture at 2x: .*revert it before reporting/, "at the limit too");

  const back = evaluate([at1x, at2x], 6);
  assert.equal(back.status, "first-run");
  assert.doesNotMatch(back.reason, /revert|too big/);

  // Round 3 follows a round it cannot be compared with, so its change is not blamed, but the page is
  // still worse than after round 1.
  const later = evaluate([at2x, at1x, rec(3, [3, 1, 0], 0.98, { captureScale: 2 })], 6);
  assert.equal(later.status, "first-run");
  assert.doesNotMatch(later.reason, /last change made things worse/);
  assert.match(later.reason, /worse than after inspection 1 .*revert the changes made since then/);
  assert.equal(evaluate([at2x, rec(2, [2, 1, 0], 0.98, { captureScale: 2 })], 6).status, "regressed", "the same ratio compares as before");
});

test("the capture ratio is saved with the round", async () => {
  const dir = await tempDir("di-fix-loop-ratio-");
  assert.equal((await updateHistory(dir, WRONG_COLOUR, { captureScale: 2 })).status, "first-run");
  assert.equal((await updateHistory(dir, WRONG_COLOUR, { captureScale: 2 })).status, "stalled");
  assert.equal((await updateHistory(dir, WRONG_COLOUR)).status, "first-run");
});

test("bug 11: rounds after a finished task start a new count, still compared with the finished one", async () => {
  const dir = await tempDir("di-fix-loop-rounds-");
  for (let i = 0; i < 6; i++) {
    const p = await updateHistory(dir, CLEAN, i === 0 ? { maxIterations: 3 } : {});
    assert.equal(p.status, "target-reached");
    assert.equal(p.iteration, i === 0 ? 1 : 2, "the last clean check is round 1 of the next count");
  }
  const first = await updateHistory(dir, WRONG_COLOUR);
  assert.equal(first.status, "regressed", first.reason);
  assert.equal(first.iteration, 2);
  assert.equal(first.maxIterations, 3, "the saved limit is kept");
  assert.deepEqual(first.introduced, ["color|#box|"]);

  const limit = await updateHistory(dir, WRONG_COLOUR);
  assert.equal(limit.status, "limit-reached", "an unfinished loop still ends at its limit");
  assert.match(limit.reason, /reset/, "says how a new task starts");
  assert.match(limit.reason, /worse than after the last clean inspection/, limit.reason);
  assert.doesNotMatch(limit.reason, /after inspection \d/, "a number of an earlier count could point at the wrong round");
  const over = await updateHistory(dir, WRONG_COLOUR);
  assert.equal(over.iteration, 4, "going on after the limit does not start a new count");
  assert.equal(over.status, "limit-reached");
});

test("bug 13: a lock that cannot be read ends with an error that names it, not an endless loop", async () => {
  const dir = await tempDir("di-fix-loop-lock-");
  const lock = join(dir, ".history.lock");
  await mkdir(lock); // a folder: reading it fails, and it never goes away
  // The race only bounds the failing case: the old loop never settled.
  const outcome = await Promise.race([
    withHistoryLock(dir, async () => "ran", 500).then(String, (e: Error) => e.message),
    new Promise<string>((r) => setTimeout(() => r("still waiting"), 10_000)),
  ]);
  assert.match(outcome, /could not be read \(E[A-Z]+\)/);
  assert.ok(outcome.includes(lock), outcome);
});

test("bug 13: a readable lock of a live process keeps its own message", async () => {
  const dir = await tempDir("di-fix-loop-lock2-");
  await writeFile(join(dir, ".history.lock"), `${process.pid} other`);
  await assert.rejects(withHistoryLock(dir, async () => undefined, 200), /Another inspection is still writing/);
});
