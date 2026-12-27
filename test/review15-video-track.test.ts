// A screen recorder makes a frame only when the picture changes. A thing that stops, or that waits before it
// goes, leaves a hole in the frame times, and that hole is time in which it was seen to rest.
import assert from "node:assert/strict";
import { test } from "node:test";
import { follow } from "../src/video/clip.js";
import type { VideoSource } from "../src/video/open.js";
import { pathOf } from "../src/video/path.js";
import { analyse, ANALYSIS_VERSION } from "../src/video/timeline.js";
import { Clock } from "../src/video/open.js";
import { inBox, painted, type Paint } from "./video-fixtures.js";

const SIZE = { width: 320, height: 180 };
const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** Frame times of a recording: the first one, those in which something changes, and where given, one more later. */
const changing = (from: number, to: number, ...after: number[]) => [0, ...Array.from({ length: Math.ceil((to - from) / 16.7 - 0.01) + 1 }, (_, i) => Math.round((from + i * 16.7) * 10) / 10), ...after];
/** A card that goes `px` to the right from 1000 ms on, in `ms`. After `next` the whole picture is another one. */
const card = (px: number, ms: number, next = Infinity, way: (k: number) => number = (k) => k): Paint => (x, y, t) => (t >= next ? [30, 36, 50] : inBox(x, y, 30 + px * way(clamp((t - 1000) / ms)), 100, 60, 25) ? [47, 125, 91] : [244, 241, 234]);
/** As a file is: it knows when each of its frames comes. */
const film = (times: number[], paint: Paint, end?: number): VideoSource => Object.assign(painted(times, paint, { ...SIZE, ...(end ? { end } : {}) }), { times });
const run = async (src: VideoSource) => {
  const found = await follow(src, [{ id: "card", box: { x: 30, y: 100, width: 60, height: 25 }, mode: "auto" }], { from: 0, to: src.durationMs });
  return pathOf(found.things[0].list, src);
};

test("a movement that stops at once is seen to its end, when the next frame comes much later", async () => {
  const p = await run(film(changing(1016.7, 2000, 2900, 3900), card(170, 1000, 2900)));
  assert.equal(p.moves.length, 1, JSON.stringify(p.moves));
  const [m] = p.moves;
  assert.equal(m.cut, undefined, JSON.stringify(m));
  assert.ok(Math.abs(m.distancePx - 170) < 2, String(m.distancePx));
  assert.ok(Math.abs(m.startMs - 1000) < 25 && Math.abs(m.durationMs - 1000) < 45, `${m.startMs} ${m.durationMs}`);
  assert.equal(m.easing.best?.id, "linear");
});

test("a movement after a long hole begins at its first frames and not at the last one before them", async () => {
  const p = await run(film(changing(1516.7, 2500, 3400, 3500), card(170, 1000, Infinity, (k) => k)));
  // The card of this paint starts at 1000, so the first changed frame shows it half way: that is a jump.
  assert.ok(p.moves.every((m) => m.startMs > 1400), JSON.stringify(p.moves));
  const late: Paint = (x, y, t) => card(170, 1000)(x, y, t - 500);
  const q = await run(film(changing(1516.7, 2500, 3400, 3500), late));
  assert.equal(q.moves.length, 1);
  assert.ok(Math.abs(q.moves[0].startMs - 1500) < 25 && Math.abs(q.moves[0].durationMs - 1000) < 45, `${q.moves[0].startMs} ${q.moves[0].durationMs}`);
  assert.equal(q.moves[0].cut, undefined);
});

test("a video that ends in the hole: the last picture stayed until then", async () => {
  const p = await run(film(changing(1016.7, 2000), card(170, 1000), 3000));
  assert.equal(p.moves.length, 1);
  assert.equal(p.moves[0].cut, undefined, JSON.stringify(p.moves[0]));
  // With nothing after it there is nothing to say that it stopped.
  const q = await run(film(changing(1016.7, 1500), card(170, 1000)));
  assert.equal(q.moves[0].cut?.end, "clip");
});

test("a jump in a hole stays a jump, and no way through the hole is made up", async () => {
  const jump: Paint = (x, y, t) => (inBox(x, y, t < 2000 ? 30 : 200, 100, 60, 25) ? [47, 125, 91] : [244, 241, 234]);
  const p = await run(film([0, 200, 1000, 2000, 2016.7, 2033.4, 3000], jump));
  assert.ok(p.moves.every((m) => m.durationMs < 100 && m.startMs > 1900), JSON.stringify(p.moves));
});

test("frames that are missing in the middle of a movement are not taken for a rest", async () => {
  const times = changing(1016.7, 2000, 2900, 3000).filter((t) => t <= 1300 || t >= 1550);
  const p = await run(film(times, card(170, 1000)));
  assert.equal(p.moves.length, 1, JSON.stringify(p.moves));
  assert.ok(Math.abs(p.moves[0].durationMs - 1000) < 45, String(p.moves[0].durationMs));
  assert.equal(p.moves[0].easing.best?.id, "linear");
  assert.ok(!p.pauses.some((q) => q.startMs > 1100 && q.endMs < 1900), JSON.stringify(p.pauses));
});

test("a pause in the middle, without frames, is a rest between two movements", async () => {
  const way = (t: number) => 30 + 85 * clamp((t - 1000) / 500) + 85 * clamp((t - 2000) / 500);
  const paint: Paint = (x, y, t) => (inBox(x, y, way(t), 100, 60, 25) ? [47, 125, 91] : [244, 241, 234]);
  const times = [...changing(1016.7, 1500), ...changing(2016.7, 2500, 3300).slice(1)];
  const p = await run(film(times, paint));
  assert.equal(p.moves.length, 2, JSON.stringify(p.moves));
  assert.ok(Math.abs(p.moves[1].startMs - 2000) < 25, String(p.moves[1].startMs));
  assert.equal(p.moves[1].cut, undefined);
});

test("look tells the first changed frame after a hole as the start of the movement", async () => {
  const late: Paint = (x, y, t) => card(170, 600)(x, y, t - 500);
  const src = film([0, 1300, ...changing(1516.7, 2100, 3000).slice(1)], late);
  const a = await analyse(src, "standard", new Clock(120));
  const [m] = a.events.filter((e) => e.type === "motion");
  assert.equal(m.startMs, 1516.7, JSON.stringify(a.events));
  assert.ok(a.events.some((e) => e.type === "static" && e.endMs === 1516.7), JSON.stringify(a.events));
  assert.ok(ANALYSIS_VERSION > 7, "a saved analysis with the old start is not used again");
});

test("a recorder can make one more frame of the old picture after the hole: the movement begins there", async () => {
  const late: Paint = (x, y, t) => card(170, 600)(x, y, t - 500);
  const a = await analyse(film([0, 1300, ...changing(1500, 2100, 3000).slice(1)], late), "standard", new Clock(120));
  const [m] = a.events.filter((e) => e.type === "motion");
  assert.equal(m.startMs, 1500, JSON.stringify(a.events));
});

test("also in a video that is too long to be read whole", async () => {
  const late: Paint = (x, y, t) => card(170, 2200)(x, y, t - 500);
  const times = [0, 1300, ...changing(1500, 3700, 4600).slice(1)];
  assert.ok(times.length > 120, "more frames than this level reads");
  const a = await analyse(film(times, late), "overview", new Clock(120));
  const [m] = a.events.filter((e) => e.type === "motion");
  assert.equal(m.startMs, 1500, JSON.stringify(a.events));
});
