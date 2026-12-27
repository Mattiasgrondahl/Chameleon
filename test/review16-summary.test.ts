// The page summary, and how the rounds of a loop and their limit are counted.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { compareImages } from "../src/compare.js";
import { updateHistory } from "../src/history.js";

test("content that only moved is taken out of the page summary once", async () => {
  const W = 800, H = 600;
  const make = (shift: number, squares: boolean) => {
    const data = Buffer.alloc(W * H * 4, 255);
    const paint = (x: number, y: number, w: number, h: number, v: number) => {
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) data.fill(v, (j * W + i) * 4, (j * W + i) * 4 + 3);
    };
    for (let x = 0; x < 240; x += 6) paint(40 + x + shift, 40, 2, 100, 20);
    if (squares) for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) paint(40 + c * 64, 260 + r * 64, 14, 14, 60);
    return { data, width: W, height: H };
  };
  const result = await compareImages(make(0, false), make(1, true), { noise: "noisy" });
  assert.equal(result.findings.find((f) => f.key === "visual-difference|global|")?.severity, "medium");
});

test("another threshold starts the rounds anew, but does not lift the limit that was approved", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-limit16-"));
  try {
    const white = { data: Buffer.alloc(40 * 40 * 4, 255), width: 40, height: 40 };
    const result = await compareImages(white, white, { elements: [] });
    const go = (signature: string, task: string, maxIterations?: number) => updateHistory(dir, result, { signature, task, maxIterations });
    assert.equal((await go("a|t=0.1", "a", 2)).maxIterations, 2);
    const other = await go("a|t=0.11", "a", 50);
    assert.deepEqual([other.restarted, other.maxIterations], [true, 2]);
    assert.match(other.reason, /can only be raised with reset/);
    // Another design or page is a new task.
    assert.equal((await go("b|t=0.1", "b", 50)).maxIterations, 50);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  }
});
