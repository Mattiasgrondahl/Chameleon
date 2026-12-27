// Comparing two clips: both are read at once where neither waits for the other, no frame is decoded twice, and a
// cut that comes later is one thing to say.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { SceneOutcome } from "../src/scene/common.js";
import { compareClips, compareSchema } from "../src/video/compare.js";
import { Clock, Kept, type VideoSource } from "../src/video/open.js";
import { inBox, noise, painted, rate, type Paint } from "./video-fixtures.js";

let dir: string;
let n = 0;
before(async () => void (dir = await mkdtemp(join(tmpdir(), "di-review15-video-compare-"))));
after(() => rm(dir, { recursive: true, force: true }));

const grey = (v: number) => [v, v, v + 15] as const;
/** A card that moves from 300 ms on, over a scene that is cut to another one. */
const scene = (w: { ms?: number; cut: number; other?: boolean }): Paint => (x, y, t) => {
  if (t >= w.cut) return grey(w.other ? 60 + 180 * noise(y + 300, x + 100, 10) : 120 + 120 * noise(x + 500, y + 300, 8));
  const at = Math.min(1, Math.max(0, (t - 300) / (w.ms ?? 600)));
  return inBox(x, y, 20 + 90 * at, 38, 16) ? [235, 80, 50] : grey(35 + 40 * noise(x, y, 6));
};
async function compare(a: Paint, b: Paint, more: Record<string, unknown> = {}, wrap: (s: VideoSource, name: string) => VideoSource = (s) => s): Promise<SceneOutcome> {
  const spec = compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" }, loop: false, ...more });
  const src = (p: Paint, name: string) => wrap({ ...painted(rate(20, 2600), p, { width: 160, height: 90, name }), sha: name.padEnd(64, "0") }, name);
  return compareClips({ outDir: join(dir, `out-${n++}`) }, src(a, "a"), src(b, "b"), spec, new Clock(200));
}
const cuts = (r: SceneOutcome) => r.checks.filter((c) => /cut-/.test(c.id));

test("a cut that comes later is one line, and is not named as missing", async () => {
  const r = await compare(scene({ cut: 1400 }), scene({ ms: 900, cut: 2000 }));
  assert.deepEqual(cuts(r).map((c) => c.id), ["cut-1"], JSON.stringify(r.checks));
  assert.match(cuts(r)[0].detail, /The cut comes (5[5-9]\d|6[0-5]\d) ms too late/);
  assert.ok(!r.causes.some((c) => /cut/.test(c.what)), JSON.stringify(r.causes));
});

test("a cut to another picture, far from that of the reference, is still missing and extra", async () => {
  const r = await compare(scene({ cut: 1400 }), scene({ cut: 2100, other: true }));
  assert.deepEqual(cuts(r).map((c) => `${c.id} ${c.verdict}`), ["cut-1 fail", "extra-cut-1 fail"], JSON.stringify(r.checks));
  assert.ok(r.causes.some((c) => c.what === "A cut is missing"), JSON.stringify(r.causes));
});

/** Videos that cannot be read. Each side notes that it was asked, and fails after its own time. */
const broken = (log: string[], late = 0) => (s: VideoSource, name: string): VideoSource => {
  async function* fail(): AsyncGenerator<never> {
    log.push(name);
    await new Promise((ok) => setTimeout(ok, name === "a" ? 50 + late : 0));
    log.push(`${name} failed`);
    throw new Error(`cannot read ${name}`);
  }
  return { ...s, every: fail, grab: fail };
};
const box = { x: 20, y: 38, width: 16, height: 16 };
const card = { things: [{ id: "card", reference: { box, at: 100 }, current: { box, at: 100 } }] };
const still = scene({ cut: 9000 });

test("with named things both clips are read at once, and the error of the reference is told", async () => {
  const log: string[] = [];
  await assert.rejects(compare(still, still, card, broken(log)), /cannot read a/);
  assert.deepEqual(log, ["a", "b", "b failed", "a failed"]);
});

test("without them the current clip waits for the reference, which says what to look for", async () => {
  const log: string[] = [];
  await assert.rejects(compare(still, still, {}, broken(log)), /cannot read a/);
  assert.deepEqual(log, ["a", "a failed"]);
});

test("a frame that is held is not read again", async () => {
  const kept = new Kept<{ d: string }>(10);
  const asked: number[][] = [];
  const read = async (rest: number[]) => { asked.push(rest); return rest.map((i) => (i === 9 ? null : { d: `${i}${i}${i}${i}` })); };
  const values = async (size: string, list: number[]) => (await kept.read(size, list, read)).map((r) => r?.d ?? null);
  assert.deepEqual(await values("s", [1, 2, 2]), ["1111", "2222", "2222"]);
  assert.deepEqual(await values("s", [2, 9, 1]), ["2222", null, "1111"]);
  // Another size is another picture. The third one does not fit any more, and is read each time.
  assert.deepEqual(await values("t", [1]), ["1111"]);
  assert.deepEqual(await values("t", [1]), ["1111"]);
  assert.deepEqual(await values("s", []), []);
  assert.deepEqual(asked, [[1, 2], [9], [1], [1]]);
  kept.clear();
  await values("s", [1]);
  assert.deepEqual(asked.at(-1), [1]);
});
