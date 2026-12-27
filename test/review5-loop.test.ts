import assert from "node:assert/strict";
import { test } from "node:test";
import type { Browser, LaunchOptions } from "playwright";
import { launchBrowser } from "../src/capture.js";
import { evaluate, type IterationRecord } from "../src/history.js";

// Review round 5, lane loop. Each test must stay fixed. No browser and no temp files are used:
// the launch tests pass a stand-in for chromium.launch.

function rec(iteration: number, high: number, medium: number, low: number, matchRatio: number): IterationRecord {
  return {
    iteration,
    at: "",
    matchRatio,
    counts: { high, medium, low },
    score: high * 9 + medium * 3 + low,
    keys: [],
  };
}

test("#7 fewer low findings do not hide an added medium finding (H1)", () => {
  const p = evaluate([rec(1, 0, 1, 4, 0.97), rec(2, 0, 2, 0, 0.96)], 6);
  assert.notEqual(p.status, "improved", p.reason);
  assert.equal(p.status, "regressed", p.reason);
});

test("#7 a split then a merge back is not reported as improved (H4)", () => {
  const split = evaluate([rec(1, 0, 2, 0, 0.95), rec(2, 0, 1, 8, 0.99)], 6);
  assert.equal(split.status, "improved", "one medium fewer and a better pixel match is progress");
  const merged = evaluate([rec(1, 0, 2, 0, 0.95), rec(2, 0, 1, 8, 0.99), rec(3, 0, 2, 0, 0.98)], 6);
  assert.notEqual(merged.status, "improved", merged.reason);
  assert.equal(merged.status, "regressed", merged.reason);
});

test("#7 a new high finding is never outweighed by vanished low findings (H5)", () => {
  const p = evaluate([rec(1, 0, 1, 12, 0.97), rec(2, 1, 1, 0, 0.955)], 6);
  assert.equal(p.status, "regressed", p.reason);
});

test("#7 symmetric: fewer lows at equal high/medium counts still count as improved, more lows are not a regression", () => {
  assert.equal(evaluate([rec(1, 0, 1, 5, 0.97), rec(2, 0, 1, 2, 0.97)], 6).status, "improved");
  const more = evaluate([rec(1, 0, 1, 2, 0.97), rec(2, 0, 1, 5, 0.97)], 6);
  assert.equal(more.status, "stalled", more.reason);
});

test("#7 revert advice targets the best record by high/medium, not by low-count noise", () => {
  // Record 1 has the lowest full score only because it has no lows; record 2 has one medium fewer.
  const p = evaluate([rec(1, 0, 3, 0, 0.95), rec(2, 0, 2, 6, 0.95), rec(3, 0, 3, 0, 0.95), rec(4, 0, 3, 0, 0.95)], 4);
  assert.equal(p.status, "limit-reached");
  assert.match(p.reason, /worse than after inspection 2/, p.reason);
});

const fakeBrowser = (name: string, closed: string[] = []) =>
  ({ name, close: async () => void closed.push(name) }) as unknown as Browser;

test("launchBrowser moves on to the next browser when one launch hangs", async () => {
  const seen: (string | undefined)[] = [];
  const start = Date.now();
  const browser = await launchBrowser("auto", {
    timeoutMs: 50,
    launch: (o: LaunchOptions) => {
      seen.push(o.channel);
      assert.equal(o.timeout, 50, "Playwright gets the launch timeout too");
      return o.channel === "chromium" ? new Promise<Browser>(() => undefined) : Promise.resolve(fakeBrowser("shell"));
    },
  });
  assert.equal((browser as unknown as { name: string }).name, "shell");
  assert.deepEqual(seen, ["chromium", undefined]);
  assert.ok(Date.now() - start < 5000, `took ${Date.now() - start} ms`);
});

test("launchBrowser closes a browser that starts after its launch timed out", async () => {
  const closed: string[] = [];
  let release: (b: Browser) => void = () => undefined;
  await launchBrowser("chromium", {
    timeoutMs: 20,
    launch: (o: LaunchOptions) =>
      o.channel === "chromium" ? new Promise<Browser>((r) => (release = r)) : Promise.resolve(fakeBrowser("shell", closed)),
  });
  release(fakeBrowser("late", closed));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(closed, ["late"]);
});

test("launchBrowser reports a timeout when every launch hangs", async () => {
  await assert.rejects(
    launchBrowser("chrome", { timeoutMs: 20, launch: () => new Promise<Browser>(() => undefined) }),
    /chrome: launch timed out after 20 ms/,
  );
});
