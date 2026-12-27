// Comparing two clips: what cannot be judged never reads like a measured fault, a range that does not fit is told at
// once, every event is looked at only once, and a frame that two reads bring in is counted once.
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
before(async () => void (dir = await mkdtemp(join(tmpdir(), "di-review16-video-compare-"))));
after(() => rm(dir, { recursive: true, force: true }));

const size = { width: 160, height: 90 };
const grey = (v: number) => [v, v, v + 15] as const;
/** A card that moves over a still ground, and after `cut` another picture, with a seed of its own. */
const scene = (w: { at?: number; cut?: number; seed?: (t: number) => number } = {}): Paint => (x, y, t) => {
  if (t >= (w.cut ?? 9000)) { const s = w.seed?.(t) ?? 0; return grey(60 + 180 * noise(x + 97 * s, y + 53 * s, 10)); }
  const at = Math.min(1, Math.max(0, (t - (w.at ?? 300)) / 600));
  return inBox(x, y, 20 + 90 * at, 38, 16) ? [235, 80, 50] : grey(35 + 40 * noise(x, y, 6));
};
async function compare(a: Paint, b: Paint, more: Record<string, unknown> = {}, o: { times?: number[]; wrap?: (s: VideoSource, name: string) => VideoSource } = {}): Promise<SceneOutcome> {
  const spec = compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" }, loop: false, ...more });
  const src = (p: Paint, name: string) => (o.wrap ?? ((s) => s))({ ...painted(o.times ?? rate(20, 2600), p, { ...size, name }), sha: name.padEnd(64, "0") }, name);
  return compareClips({ outDir: join(dir, `out-${n++}`) }, src(a, "a"), src(b, "b"), spec, new Clock(200));
}
const check = (r: SceneOutcome, id: string) => {
  const c = r.checks.find((x) => x.id === id);
  assert.ok(c, `${id}: ${JSON.stringify(r.checks)}`);
  return c;
};

test("a cut whose time is not known says so, and not that it comes late", async () => {
  // As a recorder does that sends nothing while the page stands still.
  const holed = rate(20, 2600).filter((t) => t <= 1600 || t >= 2000);
  const c = check(await compare(scene({ cut: 2000 }), scene({ cut: 2000, seed: () => 1 }), {}, { times: holed }), "cut-1");
  assert.equal(c.verdict, "unknown");
  assert.equal(c.detail, "The cut cannot be judged: its time is only known to about 200 ms.");
});

const box = { x: 20, y: 38, width: 16, height: 16 };
const card = { things: [{ id: "card", reference: { box, at: 100 }, current: { box, at: 100 } }] };

test("a start that is too close to the limit is not told as late", async () => {
  const r = await compare(scene(), scene({ at: 400 }), { ...card, offsetMs: 0, tolerance: { timeMs: 100 } });
  const c = check(r, "card-start");
  assert.equal(c.verdict, "unknown", c.detail);
  assert.match(c.detail, /^Whether card starts at the same time cannot be judged: its start is only known to about \d+ ms\.$/);
  // Where the limit is clearly passed, it is still told.
  const late = check(await compare(scene(), scene({ at: 700 }), { ...card, offsetMs: 0 }), "card-start");
  assert.match(late.detail, /^card starts [34]\d\d ms too late\.$/);
});

test("a sentence that only names two values says when they are not judged", async () => {
  const flash: Paint = (x, y, t) => (t >= 1000 && inBox(x, y, 100, 10, 8) ? [255, 255, 255] : scene()(x, y, t));
  const share = 64 / (240 * 135);
  const open = check(await compare(scene(), flash, { ...card, tolerance: { pixels: 0.0035 } }), "pixels");
  assert.equal(open.verdict, "unknown", `${open.detail} (${share})`);
  assert.match(open.detail, /^At most [\d.]+% of the px differ, at .*\. The measurement is too coarse to judge this\.$/);
  const clear = check(await compare(scene(), flash, { ...card, tolerance: { pixels: 0.5 } }), "pixels");
  assert.equal(clear.verdict, "pass");
  assert.doesNotMatch(clear.detail, /coarse/);
});

test("a range that does not fit the current video is told before either is read", async () => {
  let read = 0;
  const wrap = (s: VideoSource): VideoSource => ({ ...s, every: (...a) => { read++; return s.every(...a); }, grab: (...a) => { read++; return s.grab(...a); } });
  await assert.rejects(compare(scene(), scene(), { ...card, current: { video: "b", range: { from: 5000, to: 6000 } } }, { wrap }), /current\.range/);
  assert.equal(read, 0);
});

test("each event is looked at once, however many it is held against", async () => {
  // Three cuts in each, all to other pictures, and too far apart in time to be taken for one another at once.
  const reference = scene({ cut: 1100, seed: (t) => (t < 1250 ? 1 : t < 1400 ? 2 : 3) });
  const current = scene({ cut: 2100, seed: (t) => (t < 2250 ? 4 : t < 2400 ? 5 : 6) });
  const looked: string[] = [];
  const wrap = (s: VideoSource, name: string): VideoSource => ({ ...s, grab: (times, o) => { if (times.length === 3 && o?.exact && o.width === 160) looked.push(`${name} ${times.join(" ")}`); return s.grab(times, o); } });
  const r = await compare(reference, current, card, { wrap });
  assert.deepEqual(r.checks.filter((c) => /cut-/.test(c.id)).map((c) => `${c.id} ${c.verdict}`), ["cut-1 fail", "cut-2 fail", "cut-3 fail", "extra-cut-1 fail", "extra-cut-2 fail", "extra-cut-3 fail"]);
  assert.equal(looked.length, 6, looked.join("; "));
});

test("a frame that two reads bring in at once is counted once", async () => {
  const kept = new Kept<{ d: string }>(8);
  const asked: number[][] = [];
  const read = async (rest: number[]) => { asked.push(rest); return rest.map(() => ({ d: "abcd" })); };
  await Promise.all([kept.read("s", [1], read), kept.read("s", [1], read)]);
  // There is room for one more, and it is held.
  await kept.read("s", [2], read);
  await kept.read("s", [1, 2], read);
  assert.deepEqual(asked, [[1], [1], [2]]);
});

test("with an offset given, the note does not say that the measured one was taken out", async () => {
  const given = await compare(scene(), scene({ at: 600 }), { ...card, offsetMs: 0 });
  assert.equal(check(given, "card-start").verdict, "fail");
  assert.match(given.notes.join(" "), /The times below go by the 0 ms that offsetMs gives/);
  assert.doesNotMatch(given.notes.join(" "), /taken out/);
  const measured = await compare(scene(), scene({ at: 600 }), card);
  assert.match(measured.notes.join(" "), /That is taken out of the times below/);
});

test("a clip in which nothing ends is not stretched to the length of the other", async () => {
  const still: Paint = (x, y) => grey(35 + 40 * noise(x, y, 6));
  const r = await compare(scene(), still, { align: "stretch" });
  assert.notEqual(r.verdict, "pass");
  assert.match(r.notes.join(" "), /not made equally long: nothing that ends was seen in the current clip/);
  assert.doesNotMatch(r.notes.join(" "), /takes 1 ms|% shorter/);
});
