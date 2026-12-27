// Following a thing, against positions known from the code that drew it. Also the cases in which the right
// answer is that it is not known.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FAMILIES } from "../src/video/easing.js";
import { changedIn, findMover, follow as followAll, isWindow, spanOf } from "../src/video/clip.js";
import { Clock, type Picture, type VideoSource } from "../src/video/open.js";
import { degreesOf, pathOf } from "../src/video/path.js";
import { analyse } from "../src/video/timeline.js";
import { moverIn, Tracker, type Mode, type Seen } from "../src/video/track.js";
import type { Rect } from "../src/types.js";
import { inBox, noise, painted, rate, uneven, type Paint } from "./video-fixtures.js";

const SIZE = { width: 320, height: 180 };
async function follow(src: VideoSource, box: Rect, mode: Mode = "auto", width = 320): Promise<{ list: Seen[]; tracker: Tracker }> {
  let tracker: Tracker | undefined;
  for await (const p of src.every(0, src.durationMs, 2000, { width })) if (tracker) tracker.feed(p); else tracker = new Tracker(p, box, src.width, mode);
  return { list: tracker!.list, tracker: tracker! };
}
const ease = (id: string) => FAMILIES.find((f) => f.id === id)!.f;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const busy = (x: number, y: number) => { const v = 40 + 70 * noise(x, y, 12); return [v, v, v + 20] as const; };
const RED = [230, 70, 50] as const;
/** Largest and usual distance from the truth, over the frames that claim to have seen it. */
function miss(list: readonly Seen[], truth: (t: number) => { x: number; y: number }) {
  const d = list.filter((s) => s.status === "seen").map((s) => Math.hypot(s.x! - truth(s.t).x, s.y! - truth(s.t).y)).sort((a, b) => a - b);
  return { most: d[d.length - 1], usual: d[Math.floor(d.length / 2)], n: d.length };
}

test("a flat thing on a busy background is found to a fraction of a px, at even and uneven times", async () => {
  for (const times of [rate(30, 2000), uneven(2000)]) {
    const x = (t: number) => 40 + 200 * ease("quad-in-out")(clamp((t - 400) / 1000));
    const src = painted(times, (px, py, t) => (inBox(px, py, x(t) - 15, 75, 30) ? RED : busy(px, py)), SIZE);
    const { list, tracker } = await follow(src, { x: 22, y: 72, width: 36, height: 36 });
    assert.equal(tracker.mode, "color");
    const m = miss(list, (t) => ({ x: x(t), y: 90 }));
    assert.equal(m.n, list.length);
    assert.ok(m.most < 0.6 && m.usual < 0.3, JSON.stringify(m));
    const p = pathOf(list, SIZE);
    assert.equal(p.moves.length, 1);
    const [v] = p.moves;
    assert.ok(Math.abs(v.distancePx - 200) < 1.5 && v.directionDeg === 90, JSON.stringify(v));
    const names = [v.easing.best!, ...v.easing.alternatives];
    const own = names.find((f) => f.id === "quad-in-out");
    assert.ok(own && Math.abs(own.durationMs - 1000) < 60 && Math.abs(own.startMs - 400) < 50, JSON.stringify(names));
    assert.equal(v.easing.direction, "in-out");
    assert.equal(p.pauses.length, 2);
  }
});

test("a patterned thing is followed by its pattern, also in a smaller picture", async () => {
  const x = (t: number) => 60 + 0.1 * t;
  const y = (t: number) => 60 + 0.03 * t;
  const paint: Paint = (px, py, t) => { const [u, v] = [px - x(t) + 20, py - y(t) + 20]; return u >= 0 && v >= 0 && u < 40 && v < 40 ? (() => { const c = 255 * noise(u + 300, v + 700, 8); return [c, c, 0.5 * c] as const; })() : busy(px, py); };
  for (const width of [320, 200]) {
    const { list, tracker } = await follow(painted(rate(30, 1500), paint, SIZE), { x: 40, y: 40, width: 40, height: 40 }, "auto", width);
    assert.equal(tracker.mode, "pattern");
    const m = miss(list, (t) => ({ x: x(t), y: y(t) }));
    assert.ok(m.n >= 0.95 * list.length && m.most < 1.2, `${width}: ${JSON.stringify(m)}`);
  }
});

test("behind something: a gap, not a line drawn through it, and then found again", async () => {
  const x = (t: number) => 40 + 0.12 * t;
  const paint: Paint = (px, py, t) => (px >= 130 && px < 200 ? [90, 95, 100] : inBox(px, py, x(t) - 12, 78, 24) ? RED : busy(px, py));
  const { list } = await follow(painted(rate(30, 2000), paint, SIZE), { x: 26, y: 76, width: 28, height: 28 });
  const hidden = list.filter((s) => x(s.t) > 146 && x(s.t) < 184);
  assert.ok(hidden.length > 5 && hidden.every((s) => s.status === "lost" && s.x === undefined), JSON.stringify(hidden[0]));
  const half = list.filter((s) => Math.abs(x(s.t) - 130) < 5 || Math.abs(x(s.t) - 200) < 5);
  assert.ok(half.every((s) => s.status !== "seen"), JSON.stringify(half));
  assert.ok(list.some((s) => s.again));
  assert.ok(miss(list, (t) => ({ x: x(t), y: 90 })).most < 4.5);
  const p = pathOf(list, SIZE);
  assert.ok(p.gaps.some((g) => g.status === "lost"));
  assert.equal(p.moves.length, 2, "what happened in the gap is not claimed");
});

test("leaving the picture is said, and the thing is not looked for in the background", async () => {
  const x = (t: number) => 200 + 0.1 * t;
  const { list } = await follow(painted(rate(30, 2000), (px, py, t) => (inBox(px, py, x(t) - 12, 78, 24) ? RED : busy(px, py)), SIZE), { x: 186, y: 76, width: 28, height: 28 });
  assert.ok(list.some((s) => s.status === "edge"));
  assert.ok(list.filter((s) => x(s.t) > 334).every((s) => s.status === "lost"));
});

test("two alike that meet: which is which is not claimed", async () => {
  const [a, b] = [(t: number) => 60 + 0.1 * t, (t: number) => 260 - 0.1 * t];
  const { list } = await follow(painted(rate(30, 2000), (px, py, t) => (inBox(px, py, a(t) - 12, 78, 24) || inBox(px, py, b(t) - 12, 78, 24) ? RED : busy(px, py)), SIZE), { x: 46, y: 76, width: 28, height: 28 });
  const meet = list.filter((s) => Math.abs(a(s.t) - b(s.t)) < 20);
  assert.ok(meet.length > 3 && meet.every((s) => s.status === "ambiguous"), JSON.stringify(meet.map((s) => s.status)));
});

test("growing is a change of size, not of place", async () => {
  const r = (t: number) => 12 + 0.012 * t;
  const { list } = await follow(painted(rate(30, 2000), (px, py, t) => (Math.hypot(px - 160, py - 90) < r(t) ? RED : [20, 25, 40]), SIZE), { x: 146, y: 76, width: 28, height: 28 });
  const s = list[list.length - 1];
  assert.equal(s.status, "seen");
  assert.ok(Math.abs(s.width! - 2 * r(s.t)) < 1.5, `${s.width} for ${2 * r(s.t)}`);
  assert.equal(pathOf(list, SIZE).moves.length, 0);
});

test("a plain box on the same plain tone holds nothing to follow", async () => {
  const { tracker, list } = await follow(painted(rate(30, 500), () => [50, 50, 50], SIZE), { x: 50, y: 50, width: 30, height: 30 });
  assert.match(tracker.why!, /nothing to follow/);
  assert.ok(list.every((s) => s.status === "lost"));
});

test("there and back is two movements, and a stop between two is a pause", async () => {
  const x = (t: number) => 60 + 160 * (t < 1300 ? ease("quad-out")(clamp((t - 200) / 600)) : 1 - ease("sine-in-out")(clamp((t - 1300) / 600)));
  const { list } = await follow(painted(rate(60, 2200), (px, py, t) => (inBox(px, py, x(t) - 12, 78, 24) ? RED : busy(px, py)), SIZE), { x: 46, y: 76, width: 28, height: 28 });
  const p = pathOf(list, SIZE);
  assert.deepEqual(p.moves.map((m) => m.directionDeg), [90, 270]);
  assert.deepEqual(p.moves.map((m) => m.easing.direction), ["out", "in-out"]);
  assert.equal(p.pauses.length, 3);
});

test("the moving thing is found without a box", async () => {
  const x = (t: number) => 40 + 0.1 * t;
  const list: Picture[] = [];
  for await (const p of painted([0, 1000, 2000], (px, py, t) => (inBox(px, py, x(t) - 15, 75, 30) ? RED : busy(px, py)), SIZE).every(0, 3000, 3)) list.push(p);
  const [b, ...more] = moverIn(list[0], list[1], list[2], 320);
  assert.equal(more.length, 0);
  assert.ok(Math.abs(b.x - 125) <= 1 && Math.abs(b.width - 30) <= 2, JSON.stringify(b));
});

test("a start too fast to follow is one movement with a hole, with its whole length", async () => {
  // 97 px in the first frame: the thing is lost for a frame and found again further on.
  const f = FAMILIES.find((x) => x.id === "expo-out")!.f;
  const src = painted(rate(30, 1000), (x, y, t) => { const n = 30 + 40 * noise(x, y); return inBox(x, y, 40 + 180 * f(Math.min(1, Math.max(0, (t - 300) / 300))), 70, 32) ? [240, 170, 40] : [n, n + 8, n + 24]; });
  const { list } = await follow(src, { x: 40, y: 70, width: 32, height: 32 });
  const { moves } = pathOf(list, src);
  assert.equal(moves.length, 1);
  assert.ok(Math.abs(moves[0].distancePx - 180) < 2, `${moves[0].distancePx} px`);
});

test("a very slow end is not taken for a shorter, gentler curve", async () => {
  const f = FAMILIES.find((x) => x.id === "quart-out")!.f;
  const src = painted(rate(60, 1500), (x, y, t) => { const n = 30 + 40 * noise(x, y); return inBox(x, y, 40 + 180 * f(Math.min(1, Math.max(0, (t - 300) / 800))), 70, 32) ? [240, 170, 40] : [n, n + 8, n + 24]; });
  const { list } = await follow(src, { x: 40, y: 70, width: 32, height: 32 });
  const { easing } = pathOf(list, src).moves[0];
  assert.ok(easing.verdict !== "one" || easing.best!.id === "quart-out", JSON.stringify(easing));
  assert.ok([easing.best!, ...easing.alternatives].some((x) => x.id === "quart-out"));
  assert.ok(Math.abs(easing.best!.durationMs - 800) < 40, `${easing.best!.durationMs} ms`);
});

test("when it vanishes, the one beside it that looks the same is not it", async () => {
  const { list } = await follow(painted(rate(30, 1600), (x, y, t) => ((t < 800 && inBox(x, y, 60, 70, 30)) || inBox(x, y, 105, 70, 30) ? RED : busy(x, y))), { x: 60, y: 70, width: 30, height: 30 });
  assert.ok(list.filter((s) => s.t < 780).every((s) => s.status === "seen" && Math.abs(s.x! - 75) < 1));
  assert.ok(list.filter((s) => s.t > 820).every((s) => s.status !== "seen"), JSON.stringify(list.slice(-3)));
});

test("a swing back before the start is one movement, and going there and back is two", async () => {
  const swing = ease("back-in");
  const one = await follow(painted(rate(50, 1700), (x, y, t) => (inBox(x, y, 60 + 150 * swing(clamp((t - 300) / 1000)), 70, 30) ? RED : busy(x, y))), { x: 60, y: 70, width: 30, height: 30 });
  assert.equal(pathOf(one.list, SIZE).moves.length, 1);
  const both = await follow(painted(rate(50, 1900), (x, y, t) => (inBox(x, y, 60 + 120 * Math.sin(Math.PI * clamp((t - 300) / 1200)), 70, 30) ? RED : busy(x, y))), { x: 60, y: 70, width: 30, height: 30 });
  assert.equal(pathOf(both.list, SIZE).moves.length, 2);
});

const curve = (id: string, start: number, ms: number) => (t: number) => ease(id)(clamp((t - start) / ms));
const everything = async (src: VideoSource) => findMover(src, await analyse(src, "standard", new Clock(100)), { from: 0, to: src.durationMs });
const letters = (x: number, y: number) => (Math.floor(y / 9) % 2 && noise(Math.floor(x / 3), Math.floor(y / 9), 1) > 0.45 ? 40 : 250);

test("a card with small letters that moves fast is followed by its pattern to the end", async () => {
  const x = (t: number) => 20 + 200 * curve("cubic-out", 300, 300)(t);
  const src = painted(rate(60, 1100), (px, py, t) => { const v = inBox(px, py, x(t), 60, 80, 50) ? letters(px - x(t), py - 60) : 235 - 60 * noise(px, py, 14); return [v, v, v]; }, SIZE);
  const { list } = await follow(src, { x: 20, y: 60, width: 80, height: 50 }, "pattern");
  const m = miss(list, (t) => ({ x: x(t) + 40, y: 85 }));
  assert.ok(m.n > 0.85 * list.length && m.most < 1.2, JSON.stringify(m));
  const good = list.filter((s) => s.status === "seen");
  assert.ok(good.every((s) => Math.abs(s.width! / 80 - 1) < 0.04), "its size does not creep");
});

test("what comes in from outside the picture is only a part of a movement", async () => {
  const x = (t: number) => -40 + 200 * curve("quad-out", 300, 600)(t);
  const src = painted(rate(60, 1400), (px, py, t) => (inBox(px, py, x(t), 75, 30) ? RED : busy(px, py)), SIZE);
  const { things } = await followAll(src, [{ id: "card", box: { x: 160, y: 75, width: 30, height: 30 }, at: 1300, mode: "auto" }], { from: 0, to: 1400 });
  const { list } = things[0];
  const [m] = pathOf(list, SIZE).moves;
  assert.equal(m.cut?.start, "edge", JSON.stringify(m));
  assert.equal(m.cut?.end, undefined);
  assert.equal(m.suggestions, undefined);
});

test("a bar that grows to one side changes its size and does not travel", async () => {
  const w = (t: number) => 40 + 160 * curve("quad-in-out", 300, 700)(t);
  const src = painted(rate(60, 1300), (px, py, t) => (inBox(px, py, 30, 80, w(t), 16) ? RED : busy(px, py)), SIZE);
  const p = pathOf((await follow(src, { x: 30, y: 80, width: 40, height: 16 })).list, SIZE);
  assert.deepEqual(p.moves, []);
  assert.equal(p.sizes.length, 1);
  const [g] = p.sizes;
  assert.ok(Math.abs(g.from.width - 40) < 2 && Math.abs(g.to.width - 200) < 2, JSON.stringify(g));
  assert.equal(g.stays.x, "left");
  assert.ok([g.easing.best!, ...g.easing.alternatives].some((f) => f.id === "quad-in-out" && Math.abs(f.durationMs - 700) < 50), JSON.stringify(g.easing));
});

test("the slow end of a curve in whole px is not a second movement", async () => {
  const x = (t: number) => 30 + Math.round(230 * curve("cubic-out", 300, 700)(t));
  const src = painted(rate(60, 1500), (px, py, t) => (inBox(px, py, x(t), 75, 30) ? RED : busy(px, py)), SIZE);
  const { moves } = pathOf((await follow(src, { x: 30, y: 75, width: 30, height: 30 })).list, SIZE);
  assert.equal(moves.length, 1, JSON.stringify(moves));
  assert.ok(Math.abs(moves[0].distancePx - 230) < 2);
});

test("going round is told as a circle with its time for a turn", async () => {
  const at = (t: number) => ({ x: 160 + 45 * Math.cos((2 * Math.PI * t) / 800), y: 90 + 45 * Math.sin((2 * Math.PI * t) / 800) });
  const src = painted(rate(60, 1900), (px, py, t) => (inBox(px, py, at(t).x - 8, at(t).y - 8, 16) ? RED : busy(px, py)), SIZE);
  const { moves } = pathOf((await follow(src, { x: 197, y: 82, width: 16, height: 16 })).list, SIZE);
  assert.equal(moves.length, 1);
  const r = moves[0].round!;
  assert.ok(Math.abs(r.radiusPx - 45) < 1.5 && Math.abs(r.msPerTurn - 800) < 20 && r.clockwise, JSON.stringify(r));
  assert.equal(moves[0].suggestions, undefined);
});

test("without a box the whole card is taken, with its shadow or without, and not a piece of it", async () => {
  const x = (t: number) => 30 + 150 * curve("css-ease", 300, 500)(t);
  const src = painted(rate(30, 1200), (px, py, t) => {
    const [u, v] = [px - x(t), py - 60];
    const g = inBox(u, v, 0, 0, 100, 50) ? letters(u, v) : inBox(u, v, -4, 4, 108, 54) ? 205 : 240;
    return [g, g, Math.min(255, g + 8)];
  }, SIZE);
  const m = (await everything(src))!;
  assert.ok(m, "something was found");
  const left = x(m.at!);
  assert.ok(Math.abs(m.box.x - left) < 7 && Math.abs(m.box.x + m.box.width - left - 100) < 7 && Math.abs(m.box.y - 60) < 7 && Math.abs(m.box.height - 53) < 9, JSON.stringify(m.box));
});

test("many things that move, or the whole picture, are not one mover", async () => {
  const spots = Array.from({ length: 6 }, (_, i) => ({ y: 8 + 28 * i, start: 200 + 120 * i }));
  const many = painted(rate(30, 1400), (px, py, t) => (spots.some((s, i) => inBox(px, py, 20 + (i % 2 ? -1 : 1) * 60 * curve("quad-out", s.start, 300)(t) + 120, s.y, 60, 18)) ? RED : [240, 240, 240]), SIZE);
  assert.equal(await everything(many), undefined);
});

/** Half see-through over what is behind it. */
const mix = (a: readonly number[], b: readonly number[], k: number) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k] as const;
const WHITE = [245, 246, 248] as const;

test("what grows where it stands is told as growing, also when it was pointed out large", async () => {
  const size = (t: number) => 32 + 36 * ease("back-out")(clamp((t - 400) / 460));
  const src = painted(rate(60, 1300), (px, py, t) => (Math.hypot(px - 240, py - 120) < size(t) / 2 ? [60, 90, 230] : WHITE), SIZE);
  const { things } = await followAll(src, [{ id: "a", box: { x: 204, y: 84, width: 72, height: 72 }, at: 1200, mode: "auto" }], { from: 0, to: src.durationMs }, []);
  const p = pathOf(things[0].list, SIZE);
  assert.equal(p.moves.length, 0, JSON.stringify(p.moves));
  assert.equal(p.sizes.length, 1);
  const [g] = p.sizes;
  assert.ok(Math.abs(g.from.width - 32) < 2.5 && Math.abs(g.to.width - 68) < 2.5 && !g.cut, JSON.stringify(g));
  assert.ok([g.easing.best!, ...g.easing.alternatives].some((e) => e.id === "back-out"), JSON.stringify(g.easing));
});

test("a menu that opens from nothing is found, with the side that stays and its whole height", async () => {
  const h = (t: number) => 100 * ease("quart-out")(clamp((t - 400) / 400));
  const src = painted(rate(60, 1200), (px, py, t) => (inBox(px, py, 180, 40, 90, h(t)) ? [40, 60, 120] : WHITE), SIZE);
  const span = { from: 0, to: src.durationMs };
  const m = (await findMover(src, await analyse(src, "standard", new Clock(60)), span))!;
  assert.ok(Math.abs(m.box.width - 90) < 6 && Math.abs(m.box.height - 100) < 8, JSON.stringify(m.box));
  const p = pathOf((await followAll(src, [m], span, [], true)).things[0].list, SIZE);
  assert.equal(p.sizes.length, 1, JSON.stringify(p.sizes));
  const [g] = p.sizes;
  assert.ok(g.from.height < 2 && Math.abs(g.to.height - 100) < 2 && !g.cut && g.stays.y === "top", JSON.stringify(g));
  assert.ok(Math.abs(g.easing.best!.durationMs - 400) < 60, JSON.stringify(g.easing));
});

test("a bar that fills is what is meant, not the empty part that it covers", async () => {
  const w = (t: number) => 16 + 224 * clamp((t - 300) / 800);
  const src = painted(rate(30, 1500), (px, py, t) => (inBox(px, py, 40, 100, w(t), 10) ? [60, 90, 230] : inBox(px, py, 40, 100, 240, 10) ? [200, 205, 215] : WHITE), SIZE);
  const span = { from: 0, to: src.durationMs };
  const m = (await findMover(src, await analyse(src, "standard", new Clock(60)), span))!;
  const [g] = pathOf((await followAll(src, [m], span, [], true)).things[0].list, SIZE).sizes;
  assert.ok(g && g.to.width > 200 && g.from.width < 40 && g.stays.x === "left", JSON.stringify(g));
});

test("a dark card on a dark page is followed", async () => {
  const x = (t: number) => 30 + 150 * ease("css-ease-in-out")(clamp((t - 300) / 700));
  const src = painted(rate(30, 1300), (px, py, t) => (inBox(px, py, x(t), 60, 86, 50) ? [28, 32, 44] : [16, 18, 26]), SIZE);
  const { list } = await follow(src, { x: 30, y: 60, width: 86, height: 50 });
  assert.ok(list.every((s) => s.status === "seen"), JSON.stringify(list.filter((s) => s.status !== "seen").length));
  const [m] = pathOf(list, SIZE).moves;
  assert.ok(m && Math.abs(m.distancePx - 150) < 2, JSON.stringify(m));
});

test("another colour in the same place is followed, and is no movement", async () => {
  const src = painted(rate(30, 1400), (px, py, t) => (inBox(px, py, 100, 60, 100, 50) ? mix([60, 90, 230], [30, 170, 90], clamp((t - 400) / 400)) : WHITE), SIZE);
  const { list } = await follow(src, { x: 100, y: 60, width: 100, height: 50 });
  assert.ok(list.every((s) => s.status === "seen"));
  const p = pathOf(list, SIZE);
  assert.deepEqual([p.moves.length, p.sizes.length], [0, 0]);
});

test("what fades in while it moves says how much of the start was too faint", async () => {
  const k = (t: number) => ease("css-ease-out")(clamp((t - 400) / 600));
  const src = painted(rate(60, 1400), (px, py, t) => (inBox(px, py, 100, 110 - 50 * k(t), 90, 24) ? mix(WHITE, [30, 34, 50], k(t)) : WHITE), SIZE);
  const { things } = await followAll(src, [{ id: "a", box: { x: 100, y: 60, width: 90, height: 24 }, at: 1300, mode: "auto" }], { from: 0, to: src.durationMs }, []);
  const p = pathOf(things[0].list, SIZE);
  const m = [...p.moves].sort((a, b) => b.distancePx - a.distancePx)[0];
  assert.ok(m && m.distancePx > 40 && m.distancePx < 51, JSON.stringify(p.moves));
  assert.equal(m.cut?.start, "hidden");
  assert.ok(m.faint?.start !== undefined && m.faint.start < 90, JSON.stringify(m.faint));
});

test("what is covered from one side is not called shrinking", async () => {
  const x = (t: number) => 40 + 0.12 * t;
  const src = painted(rate(30, 1500), (px, py, t) => (px >= 160 ? [70, 75, 90] : inBox(px, py, x(t), 70, 40, 40) ? RED : WHITE), SIZE);
  const { list } = await follow(src, { x: 40, y: 70, width: 40, height: 40 });
  const p = pathOf(list, SIZE);
  assert.deepEqual(p.sizes.filter((g) => !g.cut), [], JSON.stringify(p.sizes));
  assert.ok(p.moves.every((m) => m.cut?.end), JSON.stringify(p.moves));
});

test("a crouch before a jump and at the landing is a change of size, and the jump has its own start and end", async () => {
  // The middle goes further down than the height alone explains, as with something seen a little from above.
  const bend = (t: number) => Math.max(Math.sin(Math.PI * clamp((t - 300) / 200)), Math.sin(Math.PI * clamp((t - 1000) / 200)));
  const at = (t: number) => { const k = clamp((t - 500) / 500); return { x: 70 + 160 * k, y: 120 - 70 * 4 * k * (1 - k) + 14 * bend(t), h: 48 - 10 * bend(t) }; };
  for (const fps of [30, 60]) {
    const src = painted(rate(fps, 1500), (px, py, t) => { const c = at(t); return inBox(px, py, c.x - 20, c.y - c.h / 2, 40, c.h) ? RED : WHITE; }, SIZE);
    const p = pathOf((await follow(src, { x: 50, y: 96, width: 40, height: 48 })).list, SIZE);
    const m = [...p.moves].sort((a, b) => b.distancePx - a.distancePx)[0];
    assert.ok(Math.abs(m.startMs - 500) < 40 && Math.abs(m.endMs - 1000) < 40, `${fps}: ${JSON.stringify([m.startMs, m.endMs])}`);
  }
});

test("a shake is told as its swings", async () => {
  const x = (t: number) => { const k = clamp((t - 400) / 600); return 80 + (k < 1 ? 12 * Math.sin(k * 6 * Math.PI) : 0); };
  const src = painted(rate(60, 1400), (px, py, t) => (inBox(px, py, x(t), 70, 150, 34) ? [250, 210, 210] : WHITE), SIZE);
  const { moves } = pathOf((await follow(src, { x: 80, y: 70, width: 150, height: 34 })).list, SIZE);
  assert.ok(moves.length >= 6 && moves.length <= 7, JSON.stringify(moves.map((m) => [m.startMs, m.durationMs, m.distancePx])));
  assert.ok(moves.slice(1, -1).every((m) => Math.abs(m.distancePx - 24) < 3));
});

test("a small dot in a large picture is found without a box", async () => {
  const x = (t: number) => 100 + 300 * ease("css-ease-in-out")(clamp((t - 200) / 600));
  const src = painted(rate(30, 1000), (px, py, t) => (Math.hypot(px - x(t), py - 200) < 5 ? [30, 90, 230] : WHITE), { width: 640, height: 360 });
  const m = (await findMover(src, await analyse(src, "standard", new Clock(60)), { from: 0, to: src.durationMs }))!;
  assert.ok(m && m.box.width < 30 && Math.abs(m.box.x + m.box.width / 2 - x(m.at!)) < 6, JSON.stringify(m && m.box));
});

test("a picture that zooms behind a caption is not the mover: the caption is, or nothing", async () => {
  const back = (x: number, y: number, t: number) => { const k = 1 + 0.35 * clamp((t - 200) / 1200); const v = 90 + 26 * Math.sin((x - 160) / k / 3) * Math.cos((y - 90) / k / 3); return [v, v + 20, v + 45] as const; };
  const cap = (t: number) => 20 + 100 * ease("css-ease-out")(clamp((t - 200) / 1200));
  const span = (s: VideoSource) => ({ from: 0, to: s.durationMs });
  const plain = painted(rate(30, 1600), back, SIZE);
  assert.equal(await findMover(plain, await analyse(plain, "standard", new Clock(60)), span(plain)), undefined);
  const both = painted(rate(30, 1600), (x, y, t) => (inBox(x, y, cap(t), 130, 110, 24) ? [255, 255, 255] : back(x, y, t)), SIZE);
  const m = (await findMover(both, await analyse(both, "standard", new Clock(60)), span(both)))!;
  assert.ok(m && Math.abs(m.box.width - 110) < 12 && Math.abs(m.box.height - 24) < 8, JSON.stringify(m && m.box));
});

test("a range after the place where a file breaks off says so", () => {
  const src = { ...painted(rate(30, 1000), () => WHITE, SIZE), breaks: { at: 1000, says: 4000 } } as VideoSource;
  assert.throws(() => spanOf(src, { from: 2000, to: 3000 }), /breaks off at 0:01\.000/);
  assert.throws(() => spanOf(painted(rate(30, 1000), () => WHITE, SIZE), { from: 2000, to: 3000 }), /is only 1033 ms long/);
});

test("a small thing whose size is only known to a px keeps its slow start", async () => {
  const x = (t: number) => 60 + 200 * ease("css-ease-in-out")(clamp((t - 300) / 900));
  const { list } = await follow(painted(rate(60, 1500), (px, py, t) => (inBox(px, py, x(t), 80, 10) ? RED : WHITE), SIZE), { x: 60, y: 80, width: 10, height: 10 });
  const uneven = list.map((s, i) => (i % 5 === 2 ? { ...s, width: s.width! + 1, height: s.height! - 1 } : s));
  const [m] = pathOf(uneven, SIZE).moves;
  assert.ok(Math.abs(m.startMs - 300) < 60 && Math.abs(m.endMs - 1200) < 60, JSON.stringify([m.startMs, m.endMs]));
});

test("a small thing whose middle gets paler for a while, as in a coded picture, keeps its size", async () => {
  const x = (t: number) => 160 - 100 * Math.cos(Math.PI * clamp((t - 300) / 900));
  const paler = (t: number) => 0.25 * Math.sin(Math.PI * clamp((t - 60) / 900));
  const src = painted(rate(60, 1500), (px, py, t) => (inBox(px, py, x(t) + 1, 91, 8) ? mix(RED, WHITE, paler(t)) : inBox(px, py, x(t), 90, 10) ? RED : WHITE), SIZE);
  const { list } = await follow(src, { x: 60, y: 90, width: 10, height: 10 });
  const w = list.map((s) => s.width!);
  assert.ok(list.every((s) => s.status === "seen" && s.faint === undefined), JSON.stringify(list.find((s) => s.faint !== undefined)));
  assert.ok(Math.max(...w) - Math.min(...w) < 1.2, JSON.stringify([Math.min(...w), Math.max(...w)]));
});

test("a side that is held in a crouch does not hold the flight after it", () => {
  // The size goes to and fro by a third of a px all the way, as in a coded picture.
  const list = rate(60, 1400).map((t, i) => {
    const press = Math.max(Math.sin(Math.PI * clamp((t - 250) / 200)), Math.sin(Math.PI * clamp((t - 950) / 200)));
    const k = clamp((t - 400) / 550);
    const height = 40 * (1 - 0.35 * press) + (i % 2 ? 0.17 : -0.17);
    return { t, status: "seen" as const, x: 60 + 180 * k, y: 150 - height / 2 - 280 * k * (1 - k), width: 40 * (1 + 0.25 * press) - (i % 2 ? 0.17 : -0.17), height, score: 1 };
  });
  const [m, ...more] = pathOf(list, SIZE).moves;
  assert.equal(more.length, 0);
  assert.ok(Math.abs(m.startMs - 400) < 40 && Math.abs(m.endMs - 950) < 40, JSON.stringify([m.startMs, m.endMs]));
});

/** A bar of `long` by 8 px from (160, 140), which points `deg` degrees from up, clockwise. */
const needle = (deg: (t: number) => number, long = 90): Paint => (x, y, t) => {
  const a = (deg(t) * Math.PI) / 180;
  const [u, v] = [(x - 160) * Math.sin(a) - (y - 140) * Math.cos(a), (x - 160) * Math.cos(a) + (y - 140) * Math.sin(a)];
  return u >= 0 && u < long && Math.abs(v) < 4 ? RED : [30, 32, 40];
};

test("what turns about one end is told as a turn, and not as a slide", async () => {
  const deg = (t: number) => -60 + 120 * ease("quad-in-out")(clamp((t - 300) / 1000));
  const { things: [{ list }] } = await followAll(painted(rate(60, 1700), needle(deg), SIZE), [{ id: "a", box: { x: 153, y: 48, width: 14, height: 94 }, at: 800, mode: "auto" }], { from: 0, to: 1700 });
  const p = pathOf(list, SIZE);
  assert.deepEqual([p.moves, p.sizes], [[], []]);
  assert.ok(p.turn && p.turn.moves.length === 1, JSON.stringify(p.turn));
  const [m] = p.turn!.moves;
  assert.ok(Math.abs(degreesOf(p.turn!, m) - 120) < 3 && m.directionDeg < 180, JSON.stringify(m));
  assert.ok(Math.hypot(p.turn!.x - 160, p.turn!.y - 140) < 4, JSON.stringify([p.turn!.x, p.turn!.y]));
  assert.ok(Math.abs(m.durationMs - 1000) < 70);
});

test("a long thing that slides without turning is still a slide", async () => {
  const x = (t: number) => 20 + 160 * ease("quad-out")(clamp((t - 300) / 700));
  const { list } = await follow(painted(rate(60, 1300), (px, py, t) => (inBox(px, py, x(t), 80, 90, 10) ? RED : [30, 32, 40]), SIZE), { x: 18, y: 78, width: 94, height: 14 });
  const p = pathOf(list, SIZE);
  assert.ok(!p.turn && !p.turns && p.moves.length === 1 && Math.abs(p.moves[0].distancePx - 160) < 2, JSON.stringify(p.moves));
});

test("a thing that gets smaller on its way is followed to its end, and one that goes behind an edge is not", async () => {
  for (const fps of [30, 60]) {
    const f = (t: number) => ease("quad-in-out")(clamp((t - 200) / 800));
    const [x, y, size] = [(t: number) => 60 + 220 * f(t), (t: number) => 130 - 90 * f(t), (t: number) => 60 - 46 * f(t)];
    const { list } = await follow(painted(rate(fps, 1400), (px, py, t) => (inBox(px, py, x(t) - size(t) / 2, y(t) - size(t) / 2, size(t)) ? RED : [30, 32, 40]), SIZE), { x: 28, y: 98, width: 64, height: 64 });
    assert.ok(list.every((s) => s.status === "seen"), `${fps}: ${JSON.stringify(list.find((s) => s.status !== "seen"))}`);
    const [m] = pathOf(list, SIZE).moves;
    assert.ok(Math.abs(m.distancePx - Math.hypot(220, 90)) < 5 && !m.cut, JSON.stringify(m));
  }
  // Into a corner: its box keeps its proportions, but two of its sides stand still.
  const at = (t: number) => 60 + 60 * clamp((t - 200) / 800);
  const { list } = await follow(painted(rate(30, 1400), (px, py, t) => (px < 120 && py < 120 && inBox(px, py, at(t), at(t), 50) ? RED : [30, 32, 40]), SIZE), { x: 58, y: 58, width: 54, height: 54 });
  assert.ok(list.some((s) => s.status === "partly-hidden"), list.map((s) => s.status).join());
});

test("a frame through which pictures slide is a window, and a card that moves a little is not", async () => {
  const f = (t: number) => ease("quad-in-out")(clamp((t - 400) / 600));
  const strip = (x: number, y: number) => { const v = 255 * noise(x, y, 16); return x % 200 > 60 && x % 200 < 120 && y > 60 && y < 110 ? RED : [v, 0.6 * v, 200 - 0.5 * v] as const; };
  const box = { x: 60, y: 40, width: 200, height: 100 };
  const slide = painted(rate(30, 1400), (x, y, t) => (inBox(x, y, 60, 40, 200, 100) ? strip(x - 60 + 200 * f(t), y) : [30, 32, 40]), SIZE);
  const card = painted(rate(30, 1400), (x, y, t) => (inBox(x, y, 60 + 24 * f(t), 40, 200, 100) ? strip(x - 60 - 24 * f(t), y) : [30, 32, 40]), SIZE);
  // What is followed in the window is a piece of a picture, which wanders as other parts come in.
  for (const [src, is] of [[slide, true], [card, false]] as const) {
    const list = rate(30, 1400).map((t): Seen => ({ t, status: "seen", x: 160 + 24 * f(t), y: 90, width: 200, height: 100, score: 1 }));
    const { moves } = pathOf(list, SIZE);
    assert.ok(moves.length === 1 && Math.abs(moves[0].distancePx - 24) < 1);
    assert.equal(await isWindow(src, { id: "a", mode: "color", list, box, at: 100 }, { moves }), is);
  }
});

test("a part of the box that changes is seen, also when the piece that was followed rests", async () => {
  const src = painted(rate(30, 1000), (x, y, t) => (inBox(x, y, 100, 60, 40) ? RED : inBox(x, y, 150, 60, 10, 40) && t > 500 ? [240, 240, 240] : [30, 32, 40]), SIZE);
  const shares = await changedIn(src, { x: 95, y: 55, width: 70, height: 50 }, 100, [{ t: 200, dx: 0, dy: 0 }, { t: 800, dx: 0, dy: 0 }]);
  assert.ok(shares[0] === 0 && shares[1] > 0.08 && shares[1] < 0.16, shares.join());
});

test("hops of the same height are told one by one, and so is the small hop after a landing", () => {
  const seen = (f: (t: number) => { y: number; w?: number; h?: number }): Seen[] => Array.from({ length: 150 }, (_, i) => { const t = (i * 1000) / 60; const p = f(t); return { t, status: "seen" as const, score: 1, x: 320, y: p.y, width: p.w ?? 80, height: p.h ?? 80 }; });
  const ways = (f: Parameters<typeof seen>[0]) => pathOf(seen(f), { width: 640, height: 480 }).moves;
  // A px more or less in one of the hops changes nothing.
  for (const heights of [[120, 120, 120], [120, 121, 120], [120, 120, 121]]) {
    const moves = ways((t) => { const u = (t - 300) / 500; const k = Math.floor(u); return { y: 400 - (u > 0 && k < 3 ? 4 * heights[k] * (u - k) * (1 - (u - k)) : 0) }; });
    assert.equal(moves.length, 6, JSON.stringify(moves.map((m) => [m.startMs, m.distancePx])));
    for (const m of moves) assert.ok(Math.abs(m.durationMs - 250) < 35 && Math.abs(m.distancePx - 120) < 3);
  }
  // A drop of 300 px and a hop of 60 px, landing flat or not: the fall stays the first of three.
  for (const flat of [0, 0.38]) {
    const moves = ways((t) => {
      const s = t - 400;
      const h = 80 * (s > 500 && s < 600 ? 1 - (flat * (s - 500)) / 100 : s >= 600 && s < 800 ? 1 - flat * (1 - (s - 600) / 200) : 1);
      const bottom = s < 0 ? 120 : s < 500 ? 120 + 300 * (s / 500) ** 2 : s < 600 || s >= 1000 ? 420 : 420 - 240 * ((s - 600) / 400) * (1 - (s - 600) / 400);
      return { y: bottom - h / 2, h, w: 6400 / h };
    });
    assert.equal(moves.length, 3, JSON.stringify(moves.map((m) => [m.startMs, m.distancePx])));
    assert.ok(Math.abs(moves[0].durationMs - 500) < 35 && Math.abs(moves[0].distancePx - 300) < 4);
  }
});
