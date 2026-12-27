// Where a loop starts and stops, and the search for a design beside a very big folder.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { findImages } from "../src/discover.js";
import { evaluate, type IterationRecord } from "../src/history.js";

const record = (iteration: number, medium: number, matchRatio: number): IterationRecord => ({
  iteration, at: "", matchRatio, counts: { high: 0, medium, low: 0 }, score: medium * 3, keys: medium ? ["a"] : [], scoring: 3,
});

test("the first fix after a clean round is not counted as the second without progress", () => {
  const rounds = [record(3, 0, 1), record(2, 1, 0.99), record(3, 1, 0.99)];
  const progress = evaluate(rounds, 6);
  assert.equal(progress.status, "stalled");
  assert.equal(progress.shouldContinue, true);
  assert.equal(evaluate([...rounds, record(4, 1, 0.99)], 6).shouldContinue, false);
});

test("a very big folder does not hide the design beside it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-wide-"));
  try {
    const deep = join(dir, ".venv", "lib", "site-packages");
    await mkdir(deep, { recursive: true });
    for (let i = 0; i < 5100; i += 300) await Promise.all(Array.from({ length: 300 }, (_, j) => writeFile(join(deep, `m${i + j}.py`), "")));
    await mkdir(join(dir, "design"));
    await sharp({ create: { width: 1280, height: 800, channels: 3, background: "#fff" } }).png().toFile(join(dir, "design", "home.png"));
    const info: { truncated?: boolean } = {};
    assert.deepEqual((await findImages(dir, info)).map((i) => i.relPath), ["design/home.png"]);
    assert.equal(info.truncated, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
