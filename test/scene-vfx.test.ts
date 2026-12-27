import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import type { SceneOutcome } from "../src/scene/common.js";
import { compareWindows, growth, inspectVfx, measureFrame, outside, spread, vfxSchema } from "../src/scene/vfx.js";
import { CLEAR, draw, sceneDir, type RGBA } from "./scene-fixtures.js";

type Paint = (x: number, y: number) => RGBA;
type Put = (name: string, png: Buffer | string) => Promise<string>;
interface Frame { t: number; image?: string | null; clean?: string; mask?: string }

const range = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
const TIMES = range(300, 900, 50);

/** A clip of an effect alone. `at` gives the picture for a moment, or nothing for a quiet one. */
async function alphaClip(put: Put, name: string, w: number, h: number, at: (t: number) => Paint | undefined, times = TIMES): Promise<Frame[]> {
  const out: Frame[] = [];
  for (const t of times) out.push({ t, image: await put(`${name}/${t}.png`, await draw(w, h, at(t) ?? (() => CLEAR))) });
  return out;
}
/** The same over a background, with the clean plate of every moment. */
async function plateClip(put: Put, name: string, w: number, h: number, back: (t: number) => Paint, at: (t: number, b: Paint) => Paint | undefined, times = TIMES): Promise<Frame[]> {
  const out: Frame[] = [];
  for (const t of times) {
    const b = back(t);
    out.push({ t, image: await put(`${name}/${t}.png`, await draw(w, h, at(t, b) ?? b)), clean: await put(`${name}/${t}-clean.png`, await draw(w, h, b)) });
  }
  return out;
}

const spec = (reference: Frame[] | object[], current: Frame[] | object[], more: object = {}) => {
  const side = (l: object[]) => ({ runs: "t" in l[0] ? [{ frames: l }] : l });
  return vfxSchema.parse({ version: 1, op: "vfx", pass: "alpha", event: 400, reference: side(reference), current: side(current), ...more });
};
const check = (r: SceneOutcome, id: string) => r.checks.find((c) => c.id === id);
const verdict = (r: SceneOutcome, id: string) => check(r, id)?.verdict;
const failed = (r: SceneOutcome) => r.checks.filter((c) => c.verdict === "fail").map((c) => c.id);
const near = (v: number, want: number, by: number, what = "") => assert.ok(Math.abs(v - want) <= by, `${what} ${v} should be ${want} within ${by}`);

// The main scene: a ring around (120, 100) in 240x200 px. Its middle line is at 20 px + 0.16 px per ms, it is
// 8 px thick, and it is gone 300 ms after its start. At its last sample the radius is 20 + 0.16 * 250 = 60 px.
const E = { x: 120, y: 100 };
interface Ring { begin?: number; size?: number; thick?: number; life?: number; color?: RGBA; shift?: number }
const ringAt = (o: Ring) => (t: number): Paint | undefined => {
  const { begin = 450, size = 1, thick = 8, life = 300, color = [255, 200, 80, 255], shift = 0 } = o;
  const age = t - begin;
  if (age < 0 || age >= life) return undefined;
  const r = (20 + 0.16 * age) * size;
  return (x, y) => (Math.abs(Math.hypot(x - E.x - shift, y - E.y) - r) < thick / 2 ? color : CLEAR);
};
async function rings(ref: Ring, cur: Ring, more: object = {}) {
  const s = await sceneDir();
  const [a, b] = [await alphaClip(s.put, "a", 240, 200, ringAt(ref)), await alphaClip(s.put, "b", 240, 200, ringAt(cur))];
  return inspectVfx(s.ctx, spec(a, b, { emitter: E, ...more }));
}

test("vfx: contact 400, first seen 450 and 550: 100 ms late, between 50 and 150, and the shape fits once shifted", async () => {
  const r = await rings({}, { begin: 550 });
  assert.equal(r.verdict, "fail");
  const q = check(r, "onset")!.q!;
  assert.deepEqual([q.value, q.reference, q.delta, q.unit], [150, 50, 100, "ms"]);
  assert.match(check(r, "onset")!.detail, /between 50 and 150 ms/);
  assert.equal(verdict(r, "same-moment"), "fail", "the raw clips do not fit");
  for (const id of ["radius", "area", "ring", "brightness", "duration", "place"]) assert.equal(verdict(r, id), "pass", id);
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /starts 100 ms late/);
  assert.deepEqual(r.causes[0].change, { control: "effect-start", from: 150, to: 50, unit: "ms" });
  assert.equal(r.causes[0].basis, "likely", "one run without a seed");
  assert.match(r.notes.join(" "), /random variation was not measured/);
  assert.doesNotMatch(JSON.stringify(r), /spawn|lifetime|particle/i);
});

test("vfx: the other way round it starts too early, with the sign turned", async () => {
  const r = await rings({ begin: 550 }, {});
  assert.equal(check(r, "onset")!.q!.delta, -100);
  assert.match(r.causes[0].what, /100 ms early/);
  assert.equal(r.causes.length, 1);
  // Before the event altogether, over most of the quiet stretch.
  const before = await rings({}, { begin: 350 });
  assert.deepEqual([check(before, "onset")!.q!.value, check(before, "onset")!.q!.delta], [-50, -100]);
  assert.match(check(before, "onset")!.detail, /50 ms before the event/);
});

test("vfx: a late burst with the same last frame still fails, and has one cause", async () => {
  const s = await sceneDir();
  const ref = ringAt({ life: 1000 });
  const late = ringAt({ begin: 550, life: 1000 });
  const times = range(300, 750, 50);
  const a = await alphaClip(s.put, "a", 240, 200, ref, times);
  const b = await alphaClip(s.put, "b", 240, 200, (t) => (t === 750 ? ref(t) : late(t)), times);
  const r = await inspectVfx(s.ctx, spec(a, b, { emitter: E }));
  assert.equal(r.verdict, "fail");
  assert.equal(verdict(r, "onset"), "fail");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /100 ms late/);
  assert.match(r.causes[0].because, /meets the reference again/);
  // Late, and gone at the same moment as the reference: still only late.
  const same = await rings({}, { begin: 550, life: 200 });
  assert.equal(same.causes.length, 1, JSON.stringify(same.causes));
  assert.equal(check(same, "duration")!.q!.delta, -100);
});

test("vfx: the right moment with a wrong radius blames the radius only", async () => {
  const r = await rings({}, { size: 0.75 });
  assert.equal(r.verdict, "fail");
  assert.equal(verdict(r, "onset"), "pass");
  const q = check(r, "radius")!.q!;
  near(q.value, 45, 1); // 60 * 0.75
  near(q.reference, 60, 1);
  near(q.delta, -15, 1);
  // 0.16 px per ms are 160 px per second, and three quarters of that are 120.
  near(check(r, "speed")!.q!.value, 120, 6);
  near(check(r, "speed")!.q!.reference, 160, 6);
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.equal(r.causes[0].change!.control, "radius");
  assert.match(r.headline, /^Start, /);
});

test("vfx: a ring that is larger by the same px all the time is larger, or early by less than a frame", async () => {
  const s = await sceneDir();
  const at = (more: number) => (t: number): Paint | undefined => (t < 450 || t > 700 ? undefined : (x, y) => (Math.abs(Math.hypot(x - 100, y - 100) - 15 - more - 0.2 * (t - 450)) < 3 ? [90, 255, 90, 255] : CLEAR));
  const r = await inspectVfx(s.ctx, spec(await alphaClip(s.put, "a", 200, 200, at(0)), await alphaClip(s.put, "b", 200, 200, at(8)), { emitter: { x: 100, y: 100 } }));
  near(check(r, "radius")!.q!.delta, 8, 0.6);
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].or!.join(" "), /4\d|3\d ms early, between two frames/); // 8 px at 0.2 px per ms are 40 ms
});

test("vfx: late and too small are two causes", async () => {
  const r = await rings({}, { begin: 550, size: 0.75 });
  assert.deepEqual(r.causes.map((c) => c.change?.control), ["effect-start", "radius"]);
  assert.equal(check(r, "onset")!.q!.delta, 100);
  near(check(r, "radius")!.q!.delta, -15, 1);
});

test("vfx: thickness of the ring is told apart from its radius", async () => {
  const r = await rings({}, { thick: 16 });
  near(check(r, "ring")!.q!.value, 16, 1);
  near(check(r, "ring")!.q!.reference, 8, 1);
  assert.equal(verdict(r, "radius"), "pass");
  assert.equal(verdict(r, "area"), "fail");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /too thick/);
});

test("vfx: brighter is not more, and more is not brighter", async () => {
  const strong = await rings({ color: [255, 200, 80, 100] }, { color: [255, 200, 80, 200] });
  assert.deepEqual(failed(strong), ["brightness"]);
  assert.equal(strong.causes.length, 1);
  near(strong.causes[0].change!.from, 2, 0.01); // alpha 200 over alpha 100
  // Six blobs against three, at the same distance.
  const s = await sceneDir();
  const dots = (n: number) => (t: number): Paint | undefined => (t < 450 || t > 650 ? undefined : (x, y) => (Array.from({ length: n }, (_, i) => (i * 2 * Math.PI) / n).some((a) => Math.hypot(x - 100 - 50 * Math.cos(a), y - 100 - 50 * Math.sin(a)) < 6) ? [120, 220, 255, 255] : CLEAR));
  const [a, b] = [await alphaClip(s.put, "a", 200, 200, dots(6)), await alphaClip(s.put, "b", 200, 200, dots(12))];
  const r = await inspectVfx(s.ctx, spec(a, b, { emitter: { x: 100, y: 100 }, seedsMatched: true }));
  assert.deepEqual(failed(r), ["area"]);
  near(check(r, "area")!.q!.value / check(r, "area")!.q!.reference, 2, 0.02);
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /covers 2 times the area/);
  assert.equal(r.causes[0].basis, "measured");
});

test("vfx: a soft glow that is only brighter keeps its size", async () => {
  const s = await sceneDir();
  const glow = (gain: number) => (t: number): Paint | undefined => (t < 450 || t > 700 ? undefined : (x, y) => [255, 240, 200, Math.round(gain * 120 * Math.exp(-((x - 80) ** 2 + (y - 80) ** 2) / 800))]);
  const [a, b] = [await alphaClip(s.put, "a", 160, 160, glow(1)), await alphaClip(s.put, "b", 160, 160, glow(2))];
  const r = await inspectVfx(s.ctx, spec(a, b, { emitter: { x: 80, y: 80 } }));
  assert.deepEqual(failed(r), ["brightness"], JSON.stringify(r.checks));
  assert.equal(r.causes.length, 1);
});

// A cone of 40 degrees from (30, 60) in 200x120 px.
const cone = (turn: number, o: { until?: number; reach?: number } = {}) => (t: number): Paint | undefined => {
  if (t < 450 || t > (o.until ?? 650)) return undefined;
  const far = (o.reach ?? 1) * (20 + 0.2 * (t - 450));
  return (x, y) => {
    const [dx, dy] = [x - 100, 60 - y];
    const a = (Math.atan2(dy, dx) * 180) / Math.PI;
    const off = ((((a - turn + 180) % 360) + 360) % 360) - 180;
    return Math.hypot(dx, dy) < far && Math.abs(off) < 20 ? [200, 120, 255, 255] : CLEAR;
  };
};
test("vfx: a cone that points elsewhere, and one that lasts too long", async () => {
  const s = await sceneDir();
  const go = async (cur: (t: number) => Paint | undefined) => inspectVfx(s.ctx, spec(await alphaClip(s.put, "a", 200, 120, cone(0)), await alphaClip(s.put, "b", 200, 120, cur), { emitter: { x: 100, y: 60 } }));
  const r = await go(cone(30));
  near(check(r, "direction")!.q!.delta, 30, 2);
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /3\d|29 degrees|counterclockwise/);
  assert.match(r.causes[0].what, /counterclockwise/);
  near(check(await go(cone(180)), "direction")!.q!.delta, -180, 1);
  const long = await go(cone(0, { until: 800 }));
  assert.deepEqual(failed(long), ["duration"]);
  assert.deepEqual([check(long, "duration")!.q!.value, check(long, "duration")!.q!.reference], [350, 200]);
  assert.match(long.causes[0].what, /lasts too long: 350 ms instead of 200/);
  const small = await go(cone(0, { reach: 0.7 }));
  assert.deepEqual(small.causes.map((c) => c.change?.control), ["radius"], JSON.stringify(small.causes));
});

test("vfx: the same effect at another place is moved, not resized", async () => {
  const r = await rings({}, { shift: 20 });
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /sits 20 px away/);
  assert.match(check(r, "place")!.detail, /20 px right, 0 px/);
});

test("vfx: a burst that leaves the picture gives lower bounds, never a fit", async () => {
  // At 700 ms the outer edge is at 1.6 * 60 + 4 = 100 px, and the picture ends 100 px above the emitter.
  const big = await rings({ size: 1.6 }, { size: 1.6 });
  assert.equal(big.verdict, "unknown");
  assert.equal(verdict(big, "clipped"), "unknown");
  assert.match(check(big, "clipped")!.detail, /lower bound/);
  assert.deepEqual(big.causes, []);
  // Moved so far that it is cut: it is still moved, not deformed.
  const aside = await rings({}, { shift: 70 });
  assert.equal(aside.causes.length, 1, JSON.stringify(aside.causes));
  assert.match(aside.causes[0].what, /sits 70 px away/);
  // Cut in the current clip only, and already larger than the whole reference: that is proven.
  const over = await rings({}, { size: 1.8 });
  assert.equal(verdict(over, "radius"), "fail");
  assert.equal(over.verdict, "fail");
});

/** Deterministic sparks: `n` dots that fly out from the emitter, each with its own direction and speed. */
function sparks(seed: number, o: { n?: number; far?: number; begin?: number; at?: { x: number; y: number }; color?: RGBA; dot?: number } = {}) {
  const { n = 40, far = 70, begin = 430, at = { x: 130, y: 110 }, color = [90, 230, 120, 255], dot = 3 } = o;
  let s = (seed * 2654435761) >>> 0;
  const next = () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return ((s ^ (s >>> 13)) >>> 0) / 2 ** 32;
  };
  const dots = Array.from({ length: n }, () => ({ a: next() * 2 * Math.PI, v: 0.5 + 0.5 * next() }));
  return (t: number): Paint | undefined => {
    const age = t - begin;
    if (age < 0 || age > 300) return undefined;
    const k = Math.min(1, 0.2 + age / 250) * far;
    const p = dots.map((d) => ({ x: at.x + Math.cos(d.a) * d.v * k, y: at.y - Math.sin(d.a) * d.v * k }));
    return (x, y) => (p.some((q) => (x - q.x) ** 2 + (y - q.y) ** 2 < dot * dot) ? color : CLEAR);
  };
}
async function sparkRuns(refSeeds: number[], curSeeds: number[], cur: object = {}, more: object = {}) {
  const s = await sceneDir();
  const make = async (name: string, seeds: number[], o: object) => {
    const runs = [];
    for (const seed of seeds) runs.push({ seed, frames: await alphaClip(s.put, `${name}${seed}`, 260, 220, sparks(seed, o)) });
    return runs;
  };
  return inspectVfx(s.ctx, spec(await make("a", refSeeds, {}), await make("b", curSeeds, cur), { emitter: { x: 130, y: 110 }, ...more }));
}

test("vfx: another seed is no finding, with one run and with several", async () => {
  for (const [a, b] of [[1, 2], [3, 9], [5, 6], [7, 12]]) {
    const one = await sparkRuns([a], [b]);
    assert.notEqual(one.verdict, "fail", `${a} against ${b}: ${JSON.stringify(one.checks.filter((c) => c.verdict === "fail"))}`);
    assert.deepEqual(one.causes, []);
    assert.match(one.notes.join(" "), /random variation was not measured/);
  }
  const many = await sparkRuns([1, 2, 3, 4], [5, 6, 7, 8]);
  assert.equal(many.verdict, "pass", JSON.stringify(many.checks.filter((c) => c.verdict !== "pass")));
  assert.match(check(many, "radius")!.detail, /4 runs/);
});

test("vfx: outside the spread of both sides a difference counts", async () => {
  const small = await sparkRuns([1, 2, 3], [4, 5, 6], { far: 45 });
  assert.equal(small.verdict, "fail");
  assert.match(small.causes[0].what, /does not reach far enough/);
  assert.equal(small.causes[0].basis, "measured");
  assert.equal(small.causes.length, 1, JSON.stringify(small.causes));
  const late = await sparkRuns([1, 2, 3], [4, 5, 6], { begin: 530 });
  assert.equal(check(late, "onset")!.q!.delta, 100);
  assert.equal(late.causes.length, 1, JSON.stringify(late.causes));
  const one = await sparkRuns([1], [2], { far: 35 });
  assert.equal(one.causes[0].basis, "likely", JSON.stringify(one.checks));
  assert.match(one.missing.join(" "), /3 runs per side/);
});

test("vfx: matched seeds are compared run by run, in any order", async () => {
  const same = await sparkRuns([1, 2], [2, 1]);
  assert.equal(same.verdict, "pass");
  assert.deepEqual(same.causes, []);
  const off = await sparkRuns([1, 2], [2, 1], { far: 60 });
  assert.equal(off.verdict, "fail");
  assert.equal(off.causes[0].basis, "measured");
  assert.match(check(off, "radius")!.detail, /^Seed [12]: /);
  await assert.rejects(sparkRuns([1], [2], {}, { seedsMatched: true }), /seeds of the two sides differ/);
  await assert.rejects(sparkRuns([1, 1], [2, 3]), /same seed/);
});

// A grey room with a bright actor that walks from left to right behind the effect.
const room: Paint = (x, y) => [70 + (Math.floor(x / 10) % 2) * 20, 80, 90 + (Math.floor(y / 10) % 2) * 20, 255];
const withActor = (from: number, speed: number) => (t: number): Paint => (x, y) => (Math.abs(x - from - speed * (t - 300)) < 10 && y > 40 && y < 110 ? [255, 255, 250, 255] : room(x, y));
const burst = (o: { begin?: number; add?: number[]; r?: number; at?: number[] } = {}) => (t: number, b: Paint): Paint | undefined => {
  const age = t - (o.begin ?? 450);
  if (age < 0 || age > 200) return undefined;
  const [cx, cy] = o.at ?? [100, 70];
  const r = (o.r ?? 1) * (15 + 0.12 * age);
  return (x, y) => {
    const p = b(x, y);
    if (Math.hypot(x - cx, y - cy) >= r) return p;
    return [0, 1, 2].map((i) => Math.max(0, Math.min(255, p[i] + (o.add ?? [100, 80, 20])[i]))).concat(255) as unknown as RGBA;
  };
};

test("vfx: a bright actor behind the effect does not count with clean plates or an alpha pass", async () => {
  const s = await sceneDir();
  const a = await plateClip(s.put, "a", 200, 140, () => room, burst());
  // At 450 ms the actor stands at x = 75 + 0.1 * 150 = 90, right behind the burst at 100.
  const b = await plateClip(s.put, "b", 200, 140, withActor(75, 0.1), burst());
  const plates = await inspectVfx(s.ctx, spec(a, b, { pass: "difference", emitter: { x: 100, y: 70 } }));
  assert.equal(verdict(plates, "onset"), "pass");
  assert.equal(verdict(plates, "duration"), "pass");
  // What the actor hides behind the effect cannot be compared, and that is no fault of the effect.
  assert.deepEqual(plates.causes, []);
  assert.deepEqual(failed(plates), []);
  assert.equal(plates.verdict, "unknown");
  assert.match(check(plates, "area")!.detail, /something else is behind the effect/);
  assert.equal(plates.data.noiseMeasured, true);
  // The same pictures with the masks of the effect: the actor is not even looked at.
  const masks = await alphaClip(s.put, "m", 200, 140, (t) => burst()(t, () => CLEAR) && ((x, y) => (Math.hypot(x - 100, y - 70) < 15 + 0.12 * (t - 450) ? [255, 255, 255, 255] : CLEAR)));
  const add = (l: Frame[]) => l.map((f, i) => ({ t: f.t, image: f.image, mask: masks[i].image as string }));
  const alpha = await inspectVfx(s.ctx, spec(add(a), add(b), { emitter: { x: 100, y: 70 } }));
  assert.equal(alpha.verdict, "pass");
  assert.deepEqual(alpha.causes, []);
});

test("vfx: one still plate for a moving actor is no clean plate", async () => {
  const s = await sceneDir();
  const a = await plateClip(s.put, "a", 200, 140, () => room, burst());
  const b = (await plateClip(s.put, "b", 200, 140, withActor(20, 0.1), burst())).map((f) => ({ ...f, clean: "a/300-clean.png" }));
  const r = await inspectVfx(s.ctx, spec(a, b, { pass: "difference", emitter: { x: 100, y: 70 } }));
  assert.equal(r.verdict, "unknown");
  assert.equal(verdict(r, "plate"), "unknown");
  assert.deepEqual(r.causes, []);
});

test("vfx: a region without a pass is possible at most", async () => {
  const s = await sceneDir();
  const image = (l: Frame[]) => l.map(({ t, image }) => ({ t, image }));
  const a = image(await plateClip(s.put, "a", 200, 140, () => room, burst()));
  // The actor walks into the region 50 ms before the event.
  const b = image(await plateClip(s.put, "b", 200, 140, (t) => (t < 350 ? room : withActor(20, 0.15)(t)), burst()));
  const more = { pass: "region", region: { x: 20, y: 10, width: 160, height: 120 }, emitter: { x: 100, y: 70 } };
  const same = await inspectVfx(s.ctx, spec(a, a, more));
  assert.equal(same.verdict, "pass");
  assert.match(same.notes.join(" "), /confidence is low/);
  const r = await inspectVfx(s.ctx, spec(a, b, more));
  assert.notEqual(r.verdict, "pass");
  assert.ok(r.causes.every((c) => c.basis === "possible" && c.or!.some((o) => /moved through the region/.test(o))), JSON.stringify(r.causes));
  await assert.rejects(inspectVfx(s.ctx, spec(a, a, { pass: "region" })), /needs "region"/);
  await assert.rejects(inspectVfx(s.ctx, spec(a.slice(3), a.slice(3), more)), /frame without effect/);
});

test("vfx: an absent effect is named, and nothing on both sides is not a fit", async () => {
  const s = await sceneDir();
  const [on, off] = [await alphaClip(s.put, "a", 240, 200, ringAt({})), await alphaClip(s.put, "b", 240, 200, () => undefined)];
  // An empty mask has transparent pixels everywhere, so it is a valid quiet frame.
  const gone = await inspectVfx(s.ctx, spec(on, off));
  assert.equal(gone.verdict, "fail");
  assert.match(gone.headline, /The effect is missing/);
  assert.equal(gone.causes.length, 1);
  for (const [x, y] of [[off, off], [off, on]]) {
    const r = await inspectVfx(s.ctx, spec(x, y));
    assert.equal(r.verdict, "unknown");
    assert.deepEqual(r.causes, []);
  }
  // The clip ends before the reference shows anything: it was not looked at.
  const short = await inspectVfx(s.ctx, spec(on, off.slice(0, 3)));
  assert.equal(short.verdict, "unknown");
});

test("vfx: dark smoke and dim coloured light are effects of their own", async () => {
  const s = await sceneDir();
  const clip = (name: string, o: Parameters<typeof burst>[0]) => plateClip(s.put, name, 200, 140, () => room, burst(o));
  const go = (a: Frame[], b: Frame[]) => inspectVfx(s.ctx, spec(a, b, { pass: "difference", emitter: { x: 100, y: 70 } }));
  const smoke = await clip("smoke", { add: [-50, -50, -50] });
  const same = await go(smoke, smoke);
  assert.equal(same.verdict, "pass");
  const frame = (r: SceneOutcome) => (r.data.runs as { frames: { t: number; light: number; dark: number }[] }[])[0].frames.find((f) => f.t === 100)!;
  assert.ok(frame(same).dark > 0 && frame(same).light === 0, "smoke takes light and adds none");
  const wide = await go(smoke, await clip("smoke2", { add: [-50, -50, -50], r: 1.4 }));
  near(check(wide, "radius")!.q!.value / check(wide, "radius")!.q!.reference, 1.4, 0.03);
  assert.equal(wide.causes.length, 1, JSON.stringify(wide.causes));
  const flash = await go(smoke, await clip("flash", { add: [50, 50, 50] }));
  assert.match(flash.causes[0].what, /adds light instead of darkening/);
  assert.equal(flash.causes.length, 1, JSON.stringify(flash.causes));
  // 12 of 255 in blue alone is hardly seen, and still found.
  const dim = await clip("dim", { add: [0, 0, 12] });
  assert.equal((await go(dim, dim)).verdict, "pass");
  assert.match((await go(dim, await clip("none", { begin: 5000 }))).headline, /missing/);
  assert.equal(check(await go(dim, await clip("dimlate", { add: [0, 0, 12], begin: 550 })), "onset")!.q!.delta, 100);
  // It fills the quiet stretch from 350 ms on, and still does not pass for noise.
  assert.equal(check(await go(dim, await clip("dimearly", { add: [0, 0, 12], begin: 350 })), "onset")!.q!.delta, -100);
  const red = await go(dim, await clip("red", { add: [12, 0, 0] }));
  assert.ok(red.causes.some((c) => /another colour/.test(c.what)));
});

test("vfx: noise in the pictures is measured before the event and does not hide or make an effect", async () => {
  const s = await sceneDir();
  const noisy = (seed: number) => (t: number): Paint => (x, y) => {
    const j = (k: number) => {
      const v = Math.sin(x * 12.9898 + y * 78.233 + t * 3.1 + seed * 41 + k * 7.7) * 43758.5453;
      return (v - Math.floor(v)) * 8 - 4;
    };
    const p = room(x, y);
    return [Math.round(p[0] + j(0)), Math.round(p[1] + j(1)), Math.round(p[2] + j(2)), 255];
  };
  const clip = async (name: string, seed: number, begin: number) => {
    const out: Frame[] = [];
    for (const t of TIMES) out.push({ t, image: await s.put(`${name}/${t}.png`, await draw(200, 140, burst({ begin })(t, noisy(seed)(t)) ?? noisy(seed)(t))), clean: "clean.png" });
    return out;
  };
  await s.put("clean.png", await draw(200, 140, room));
  const go = async (b: Frame[]) => inspectVfx(s.ctx, spec(await clip("a", 1, 450), b, { pass: "difference", emitter: { x: 100, y: 70 } }));
  const same = await go(await clip("b", 2, 450));
  assert.equal(same.verdict, "pass", JSON.stringify(same.checks.filter((c) => c.verdict !== "pass")));
  assert.equal(check(await go(await clip("c", 2, 550)), "onset")!.q!.delta, 100);
  // Early enough to fill the whole second half of the quiet stretch.
  assert.equal(check(await go(await clip("d", 2, 350)), "onset")!.q!.delta, -100);
});

test("vfx: JPEG frames of another quality give no findings, and a delay is still found", async () => {
  const s = await sceneDir();
  const jpeg = async (name: string, begin: number, quality: number) => {
    const out: Frame[] = [];
    const save = async (file: string, png: Buffer) => s.put(file, await sharp(png).jpeg({ quality }).toBuffer());
    for (const t of TIMES) out.push({ t, image: await save(`${name}/${t}.jpg`, await draw(200, 140, burst({ begin })(t, room) ?? room)), clean: await save(`${name}/clean.jpg`, await draw(200, 140, room)) });
    return out;
  };
  const go = (a: Frame[], b: Frame[]) => inspectVfx(s.ctx, spec(a, b, { pass: "difference", emitter: { x: 100, y: 70 } }));
  const a = await jpeg("a", 450, 88);
  const same = await go(a, await jpeg("b", 450, 80));
  assert.equal(same.verdict, "pass", JSON.stringify(same.checks.filter((c) => c.verdict !== "pass")));
  assert.match(same.notes.join(" "), /JPEG/);
  const late = await go(a, await jpeg("c", 550, 80));
  assert.equal(late.causes.length, 1, JSON.stringify(late.causes));
  assert.equal(check(late, "onset")!.q!.delta, 100);
});

test("vfx: a missing frame is not a quiet frame", async () => {
  const s = await sceneDir();
  const a = await alphaClip(s.put, "a", 240, 200, ringAt({}));
  const lose = (at: number) => a.map((f) => (f.t === at ? { t: f.t, image: null } : f));
  const start = await inspectVfx(s.ctx, spec(a, lose(450)));
  // Quiet at 400, lost at 450, seen at 500: it may have started on time.
  assert.equal(verdict(start, "onset"), "unknown");
  assert.equal(start.verdict, "unknown");
  assert.deepEqual(start.causes, []);
  assert.match(check(start, "frames")!.detail, /1 frame is missing/);
  const middle = await inspectVfx(s.ctx, spec(a, lose(600)));
  assert.equal(verdict(middle, "duration"), "pass", "one lost frame does not end the effect");
  assert.equal(middle.verdict, "unknown");
  const cut = await inspectVfx(s.ctx, spec(a, a.filter((f) => f.t !== 450)));
  assert.equal(cut.verdict, "unknown", "a frame that is left out counts the same");
});

test("vfx: still visible at the end is a lower bound", async () => {
  const s = await sceneDir();
  const a = await alphaClip(s.put, "a", 240, 200, ringAt({}));
  const cutShort = await inspectVfx(s.ctx, spec(a, a.slice(0, 7)));
  assert.equal(verdict(cutShort, "duration"), "unknown");
  assert.equal(cutShort.verdict, "unknown");
  assert.match(check(cutShort, "duration")!.detail, /at least 150 ms/); // seen at 450, 500, 550 and 600
  const both = await inspectVfx(s.ctx, spec(a.slice(0, 7), a.slice(0, 7)));
  assert.equal(both.verdict, "pass", "what was seen fits");
  assert.equal(verdict(both, "duration"), "unknown");
  assert.match(both.missing.join(" "), /until the effect is gone/);
  // The reference is gone at 750; the current one is still there at 900.
  const long = await rings({}, { life: 5000 });
  assert.equal(verdict(long, "duration"), "fail");
  assert.match(long.causes.map((c) => c.what).join(" "), /lasts too long: at least 450 ms instead of 250/);
});

test("vfx: other frame rates of the same effect fit", async () => {
  const s = await sceneDir();
  const at = ringAt({ begin: 440 });
  const a = await alphaClip(s.put, "a", 240, 200, at);
  const b = await alphaClip(s.put, "b", 240, 200, at, range(300, 900, 30));
  const r = await inspectVfx(s.ctx, spec(a, b, { emitter: E }));
  assert.equal(r.verdict, "pass", JSON.stringify(r.checks.filter((c) => c.verdict !== "pass")));
  assert.deepEqual(r.causes, []);
});

test("vfx: exports with named events on their own clocks, and pictures of half the size", async () => {
  const s = await sceneDir();
  // 180x260 px, a blue square burst around (60, 200). The current export starts its clock 1000 ms later.
  const square = (k: number, begin: number) => (t: number): Paint | undefined => (t < begin || t > begin + 150 ? undefined : (x, y) => (Math.max(Math.abs(x / k - 60), Math.abs(y / k - 200)) < 10 + 0.2 * (t - begin) ? [40, 90, 255, 230] : CLEAR));
  const make = async (name: string, k: number, zero: number, begin: number, contact: number) => {
    const frames = [];
    for (const t of range(0, 400, 40)) {
      await s.put(`${name}/f/${t}.png`, await draw(180 * k, 260 * k, square(k, begin)(t) ?? (() => CLEAR)));
      frames.push({ t: t + zero, image: `f/${t}.png`, mask: `f/${t}.png` });
    }
    await s.put(`${name}/scene.json`, JSON.stringify({ version: 1, kind: "scene-export", events: [{ id: "hit", t: contact + zero }], frames }));
    return [{ side: { file: `${name}/scene.json` } }];
  };
  const more = { event: "hit", emitter: { reference: { x: 60, y: 200 }, current: { x: 30, y: 100 } } };
  const same = await inspectVfx(s.ctx, spec(await make("a", 1, 0, 120, 80), await make("b", 0.5, 1000, 120, 80), more));
  assert.equal(same.verdict, "pass", JSON.stringify(same.checks.filter((c) => c.verdict !== "pass")));
  assert.match(same.notes.join(" "), /shares of the picture/);
  const late = await inspectVfx(s.ctx, spec(await make("a", 1, 0, 120, 80), await make("c", 0.5, 1000, 200, 80), more));
  assert.equal(check(late, "onset")!.q!.delta, 80);
  assert.match(check(late, "onset")!.detail, /after hit/);
  await assert.rejects(inspectVfx(s.ctx, spec(await make("a", 1, 0, 120, 80), await make("b", 0.5, 0, 120, 80), { event: "boom" })), /no event "boom"\. It has hit/);
});

test("vfx: without an event the start stays unknown, the shape does not", async () => {
  const r = await rings({}, { begin: 550 }, { event: undefined });
  assert.equal(r.verdict, "unknown");
  assert.equal(verdict(r, "onset"), "unknown");
  assert.equal(verdict(r, "radius"), "pass");
  assert.deepEqual(r.causes, []);
  assert.match(r.missing.join(" "), /moment of the event/);
});

test("vfx: identical clips of any kind give no findings", async () => {
  const s = await sceneDir();
  for (const [i, at] of [ringAt({}), sparks(3, { at: { x: 120, y: 100 } }), cone(200), ringAt({ size: 0.4, thick: 3, color: [10, 10, 12, 90] })].entries()) {
    const a = await alphaClip(s.put, `c${i}`, 240, 200, at);
    const r = await inspectVfx(s.ctx, spec(a, a, { emitter: { x: 120, y: 100 } }));
    assert.equal(r.verdict, "pass", `${i}: ${JSON.stringify(r.checks.filter((c) => c.verdict !== "pass"))}`);
    assert.deepEqual(r.causes, []);
    assert.match(r.headline, /The effect fits/);
  }
});

test("vfx: inputs that contradict themselves are refused", async () => {
  const s = await sceneDir();
  const a = await alphaClip(s.put, "a", 60, 40, () => undefined, [0, 50]);
  const solid = await s.put("solid.png", await draw(60, 40, room));
  await s.put("other.png", await draw(50, 40, room));
  const go = (x: Frame[], y: Frame[], more: object = {}) => inspectVfx(s.ctx, spec(x, y, more));
  const opaque = [{ t: 0, image: solid }, { t: 50, image: solid }];
  await assert.rejects(go(opaque, opaque), /no picture has a transparent pixel/);
  await assert.rejects(go(opaque, opaque, { pass: "difference" }), /needs "clean"/);
  await assert.rejects(go(opaque.map((f) => ({ ...f, clean: "other.png" })), opaque.map((f) => ({ ...f, clean: solid })), { pass: "difference" }), /need one size/);
  await assert.rejects(go(a, a, { event: "contact" }), /have no events/);
  await assert.rejects(go(a, [{ t: 0, image: "gone.png" }, a[1]]), /could not be read/);
  assert.throws(() => spec([a[1], a[0]], a), /strictly increase/);
  assert.throws(() => spec(a, a, { script: "x" }));
  assert.throws(() => spec(a, a, { event: Infinity }));
});

test("vfx: small arithmetic that can be checked by hand", () => {
  const w = (lo: number, hi: number, gap = false) => ({ lo, hi, at: hi, gap });
  assert.deepEqual(compareWindows(w(0, 50), w(100, 150), undefined), { verdict: "fail", delta: 100, lo: 50, hi: 150 });
  assert.equal(compareWindows(w(0, 50), w(25, 75), undefined).verdict, "pass", "other samples of the same moment");
  assert.equal(compareWindows(w(0, 50), w(50, 100), 20).verdict, "unknown", "0 to 100 ms cannot prove more than 20");
  assert.equal(compareWindows(w(0, 50), w(-Infinity, 50), undefined).verdict, "unknown");
  assert.equal(growth([{ t: 0, r: 0 }, { t: 100, r: 10 }, { t: 200, r: 20 }, { t: 300, r: 20 }])!.speed, 100);
  assert.equal(growth([{ t: 0, r: 5 }, { t: 100, r: 5 }]), undefined);
  assert.deepEqual(spread([4, 1, 9]), { n: 3, min: 1, median: 4, max: 9 });
  assert.equal(outside(spread([1, 5]), spread([7, 9]), 2), false);
  assert.equal(outside(spread([1, 5]), spread([7.1, 9]), 2), true);
  // Two px of opacity 1 and 0.5, right of the emitter.
  const data = new Uint8Array(5 * 3 * 4);
  data.set([255, 255, 255, 255], (5 + 2) * 4);
  data.set([255, 255, 255, 128], (5 + 3) * 4);
  const { shot } = measureFrame({ width: 5, height: 3, data, transparent: true }, undefined, { region: { x: 0, y: 0, width: 5, height: 3 }, level: 8, emitter: { x: 0.5, y: 1.5 } });
  assert.deepEqual([shot.area, shot.cx, shot.cy, shot.clipped, shot.pieces], [2, 3, 1.5, false, 1]);
  near(shot.light, 1 + 128 / 255, 1e-6);
  near(shot.angle, 0, 1e-9);
  // sRGB 188 is half of the light of 255: ((188 / 255 + 0.055) / 1.055) ** 2.4 = 0.503.
  data.set([188, 188, 188, 255], (5 + 2) * 4);
  data.set([0, 0, 0, 0], (5 + 3) * 4);
  near(measureFrame({ width: 5, height: 3, data, transparent: true }, undefined, { region: { x: 0, y: 0, width: 5, height: 3 }, level: 8 }).shot.light, 0.503, 0.001);
});

test("vfx: the answer is short, and the pictures exist", async () => {
  const s = await sceneDir();
  const r = await inspectVfx(s.ctx, spec(await alphaClip(s.put, "a", 240, 200, ringAt({})), await alphaClip(s.put, "b", 240, 200, ringAt({ begin: 550, size: 0.75 })), { emitter: E }));
  const short = { verdict: r.verdict, headline: r.headline, checks: r.checks.filter((c) => c.verdict === "fail").slice(0, 5).map(({ id, detail }) => ({ id, detail })), causes: r.causes.slice(0, 3).map(({ what, basis, because, change }) => ({ what, basis, because, change })) };
  assert.ok(JSON.stringify(short).length < 2000, String(JSON.stringify(short).length));
  assert.ok(r.checks.length <= 14);
  assert.ok(r.evidence.length >= 1 && r.evidence.length <= 4);
  assert.ok(r.films![0].frames.length <= 12);
  for (const id of [...r.evidence, ...r.films![0].frames.map((f) => f.evidence)]) {
    assert.match(id, /^scene-vfx-/);
    await access(join(s.ctx.outDir, "evidence", `${id}.png`));
  }
  assert.doesNotMatch(JSON.stringify(r), /[A-Z]:\\\\/, "no path of this computer");
});

test("vfx: the same pieces without a seed are recognised, other pieces are not blamed", async () => {
  const s = await sceneDir();
  const clip = (name: string, seed: number, o: object = {}) => alphaClip(s.put, name, 260, 220, sparks(seed, o));
  const a = await clip("a", 1);
  const go = (b: Frame[]) => inspectVfx(s.ctx, spec(a, b, { emitter: { x: 130, y: 110 } }));
  // The very same sparks, 12 px further right: no chance about it.
  const moved = await go(await clip("b", 1, { at: { x: 142, y: 110 } }));
  assert.equal(moved.causes.length, 1, JSON.stringify(moved.causes));
  assert.match(moved.causes[0].what, /sits 12 px away/);
  for (const seed of [2, 3, 4, 5, 6]) {
    const r = await go(await clip(`c${seed}`, seed));
    assert.notEqual(r.verdict, "fail", `${seed}: ${JSON.stringify(r.checks.filter((c) => c.verdict === "fail"))}`);
    assert.deepEqual(r.causes, []);
  }
});

test("vfx: a slower course is one cause, not three", async () => {
  const s = await sceneDir();
  // Radius and opacity depend on the share of its life that has passed. 300 ms, and the same in 450.
  const pulse = (life: number) => (t: number): Paint | undefined => {
    const u = (t - 450) / life;
    return u < 0 || u >= 1 ? undefined : (x, y) => (Math.hypot(x - 100, y - 80) < 10 + 50 * u ? [255, 150, 210, Math.round(250 * (1 - 0.7 * u))] : CLEAR);
  };
  const times = range(300, 1000, 25);
  const r = await inspectVfx(s.ctx, spec(await alphaClip(s.put, "a", 200, 160, pulse(300), times), await alphaClip(s.put, "b", 200, 160, pulse(450), times), { emitter: { x: 100, y: 80 } }));
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /runs too slowly: it lasts 425 ms instead of 275/);
  // The checks keep what was measured.
  assert.equal(verdict(r, "brightness"), "fail");
});

test("vfx: smoke that is missing next to sparks is named, and thin smoke is weak, not small", async () => {
  const s = await sceneDir();
  const mixed = (smoke: number, light: boolean) => (t: number, b: Paint): Paint | undefined => {
    if (t < 450 || t > 650) return undefined;
    return (x, y) => {
      const [p, d] = [b(x, y), Math.hypot(x - 100, y - 70)];
      if (light && d < 14) return [255, 230, 160, 255];
      const k = d < 45 ? smoke * (1 - d / 45) : 0;
      return [0, 1, 2].map((i) => Math.round(p[i] * (1 - k))).concat(255) as unknown as RGBA;
    };
  };
  const go = async (a: ReturnType<typeof mixed>, b: ReturnType<typeof mixed>) => inspectVfx(s.ctx, spec(await plateClip(s.put, "a", 200, 140, () => room, a), await plateClip(s.put, "b", 200, 140, () => room, b), { pass: "difference", emitter: { x: 100, y: 70 } }));
  const gone = await go(mixed(0.8, true), mixed(0, true));
  assert.equal(gone.causes.length, 1, JSON.stringify(gone.causes));
  assert.match(gone.causes[0].what, /part that darkens \(such as smoke\) is missing/);
  const thin = await go(mixed(0.8, false), mixed(0.35, false));
  assert.equal(thin.causes.length, 1, JSON.stringify(thin.causes));
  assert.match(thin.causes[0].what, /too weak/);
});

test("vfx: a tolerance in ms is kept, and does not hide what is larger", async () => {
  // First seen one step of 50 ms apart from its neighbours, the delay is anything from 50 to 150 ms.
  assert.equal((await rings({}, { begin: 550 }, { tolerance: { ms: 150 } })).verdict, "pass");
  assert.equal(verdict(await rings({}, { begin: 550 }, { tolerance: { ms: 100 } }), "onset"), "unknown", "149 ms late would look the same");
  const over = await rings({}, { begin: 550 }, { tolerance: { ms: 40 } });
  assert.equal(over.verdict, "fail", "at least 50 ms are proven");
  // One frame later is anything from 0 to 100 ms, so 40 ms are not proven to be broken by the first frame.
  assert.equal(verdict(await rings({}, { begin: 500 }, { tolerance: { ms: 40 } }), "onset"), "unknown");
});

test("vfx: gone for a while in the middle, and a second pulse that comes late", async () => {
  // Off in the frames at 550 and 600, which are 150 and 200 ms after the event. The largest size is the same.
  const s = await sceneDir();
  const a = await alphaClip(s.put, "a", 240, 200, ringAt({}));
  const gone = await inspectVfx(s.ctx, spec(a, await alphaClip(s.put, "b", 240, 200, (t) => (t === 550 || t === 600 ? undefined : ringAt({})(t))), { emitter: E, seedsMatched: true }));
  assert.deepEqual(failed(gone), ["breaks"]);
  assert.equal(gone.causes[0].what, "The effect disappears for a while in the middle.");
  assert.match(check(gone, "breaks")!.detail, /^From 150 to 200 ms after/);
  // Two pulses of 100 ms: at 450 and 650, now at 450 and 750.
  const pulses = (second: number) => (t: number) => ringAt({ life: 100 })(t) ?? ringAt({ begin: second, life: 100 })(t);
  const late = await inspectVfx(s.ctx, spec(await alphaClip(s.put, "c", 240, 200, pulses(650)), await alphaClip(s.put, "d", 240, 200, pulses(750)), { emitter: E, seedsMatched: true }));
  assert.equal(late.verdict, "fail");
  assert.equal(late.causes[0].what, "Part 2 of the effect comes 100 ms late.");
  assert.deepEqual([check(late, "breaks")!.q!.value, check(late, "breaks")!.q!.reference], [350, 250]);
});

test("vfx: what was not covered is no pass", async () => {
  const s = await sceneDir();
  const long = await alphaClip(s.put, "a", 240, 200, ringAt({ life: 5000, size: 0.5 }));
  // The current clip stops 200 ms after the event, the reference goes on to 500.
  const short = await inspectVfx(s.ctx, spec(long, long.filter((f) => f.t <= 600), { emitter: E, seedsMatched: true }));
  assert.equal(short.verdict, "unknown");
  assert.match(check(short, "duration")!.detail, /Only what lies before 200 ms after .* the current clip ends/);
  assert.deepEqual(short.causes, []);
  // The same clip twice, but frames 50 ms apart cannot show 10 ms.
  const fine = await rings({}, {}, { tolerance: { ms: 10 } });
  assert.equal(fine.verdict, "unknown");
  assert.match(fine.missing.join(" "), /at most 10 ms apart/);
});

test("vfx: other random numbers do not excuse a few wild frames in a row", async () => {
  const s = await sceneDir();
  const a = await alphaClip(s.put, "a", 240, 200, ringAt({}));
  // 2 of 6 frames: twice the size and blue. The frame in the middle is right.
  const b = await alphaClip(s.put, "b", 240, 200, (t) => ringAt(t === 650 || t === 700 ? { size: 1.6, color: [60, 90, 255, 255] } : {})(t));
  const r = await inspectVfx(s.ctx, spec([{ seed: 1, frames: a }], [{ seed: 2, frames: b }], { emitter: E }));
  for (const id of ["radius", "colour"]) assert.equal(verdict(r, id), "fail", id);
  assert.ok(r.causes.length && r.causes.every((c) => c.basis === "likely"), JSON.stringify(r.causes));
});

test("vfx: turned, or with its colours at other places, it is not the same effect", async () => {
  const s = await sceneDir();
  const lit = (on: (x: number, y: number) => RGBA | undefined) => (t: number): Paint | undefined => (t < 450 || t > 700 ? undefined : (x, y) => on(x - E.x, E.y - y) ?? CLEAR);
  const [red, blue]: RGBA[] = [[255, 60, 60, 255], [60, 60, 255, 255]];
  const slash = (flat: boolean) => lit((x, y) => (Math.abs(flat ? x : y) < 60 && Math.abs(flat ? y : x) < 5 ? red : undefined));
  // 5 arms repeat every 72 degrees, so half of that is the largest turn they can have.
  const rays = (turn: number) => lit((x, y) => (Math.hypot(x, y) < 70 && Math.cos(5 * (Math.atan2(y, x) - (turn * Math.PI) / 180)) > 0.7 ? red : undefined));
  const halves = (left: RGBA, right: RGBA) => lit((x, y) => (Math.hypot(x, y) < 50 ? (x < 0 ? left : right) : undefined));
  let n = 0;
  const go = async (a: ReturnType<typeof lit>, b: ReturnType<typeof lit>) => {
    const [x, y] = [await alphaClip(s.put, `a${++n}`, 240, 200, a), await alphaClip(s.put, `b${n}`, 240, 200, b)];
    return inspectVfx(s.ctx, spec(x, y, { emitter: E, seedsMatched: true }));
  };
  const quarter = await go(slash(true), slash(false));
  assert.deepEqual(failed(quarter), ["layout"]);
  assert.match(quarter.causes[0].what, /turned by about 90 degrees/);
  assert.equal(quarter.causes[0].basis, "likely", "a turn the other way looks the same");
  const arms = await go(rays(0), rays(36));
  assert.deepEqual(failed(arms), ["layout"]);
  near(Math.abs(check(arms, "layout")!.q!.value), 36, 5, "turn");
  assert.equal(arms.causes.length, 1);
  const swapped = await go(halves(red, blue), halves(blue, red));
  assert.deepEqual(failed(swapped), ["layout"]);
  assert.match(swapped.causes[0].what, /colours of the effect lie at other places/);
  // As the same rays with other random numbers would do it, no fault is proven.
  assert.equal((await go(rays(36), rays(36))).verdict, "pass");
});

test("vfx: several runs with lost, shorter or coarser clips prove no fault, and opposite directions do", async () => {
  const s = await sceneDir();
  const side = (name: string, seeds: number[], at: (seed: number) => (t: number) => Paint | undefined) => Promise.all(seeds.map(async (seed) => ({ seed, frames: await alphaClip(s.put, `${name}${seed}`, 240, 200, at(seed)) })));
  const same = (seed: number) => ringAt({ shift: seed % 3 });
  const [a, b] = [await side("a", [1, 2, 3], same), await side("b", [4, 5, 6], same)];
  const now = (fn: (f: Frame[]) => Frame[]) => inspectVfx(s.ctx, spec(a, b.map((r) => ({ ...r, frames: fn(r.frames) })), { emitter: E }));
  assert.equal((await now((f) => f)).verdict, "pass");
  for (const [name, fn] of Object.entries<(f: Frame[]) => Frame[]>({
    lost: (l) => l.map((f) => (f.t >= 450 && f.t <= 550 ? { t: f.t, image: null } : f)), short: (l) => l.filter((f) => f.t <= 600), coarse: (l) => l.filter((_, i) => i % 4 === 0),
  })) {
    const r = await now(fn);
    assert.equal(r.verdict, "unknown", `${name}: ${r.headline}`);
    assert.deepEqual(r.causes, [], name);
  }
  // Around 180 degrees the numbers jump from 178 to -178. 90 against -90 stays half a turn apart.
  const cone = (mid: number) => (seed: number) => (t: number): Paint | undefined => (t < 450 || t > 700 ? undefined : (x, y) => (Math.hypot(x - E.x, y - E.y) < 60 && Math.cos(Math.atan2(E.y - y, x - E.x) - ((mid + 2 * (seed % 3) - 2) * Math.PI) / 180) > 0.9 ? [255, 200, 80, 255] : CLEAR));
  const left = await side("l", [1, 2, 3], cone(180));
  assert.equal((await inspectVfx(s.ctx, spec(left, await side("m", [4, 5, 6], cone(180)), { emitter: E }))).verdict, "pass");
  const over = await inspectVfx(s.ctx, spec(await side("u", [1, 2, 3], cone(90)), await side("d", [4, 5, 6], cone(-90)), { emitter: E }));
  assert.equal(over.causes.length, 1, JSON.stringify(over.causes));
  near(Math.abs(check(over, "direction")!.q!.value), 180, 1);
});

test("vfx: what is there before the event is not swallowed, and clean plates have to show that they fit", async () => {
  const s = await sceneDir();
  const wall: Paint = (x, y) => [40 + Math.round(x / 8), 50 + Math.round(y / 6), 70, 255];
  const disc = (from: number, r: (t: number) => number) => (t: number, b: Paint): Paint | undefined => (t < from ? undefined : (x, y) => (Math.hypot(x - E.x, y - E.y) < r(t) ? [255, 150, 40, 255] : b(x, y)));
  const grow = disc(450, (t) => 10 + 0.1 * (t - 450));
  const more = { pass: "difference", emitter: E, seedsMatched: true };
  const plate = (name: string, at: Parameters<typeof plateClip>[5], times = TIMES, back = wall) => plateClip(s.put, name, 240, 200, () => back, at, times);
  const a = await plate("a", grow);
  // A box of 14 x 14 px far from the effect that is missing in the clean plate.
  const box = (b: Paint): Paint => (x, y) => (Math.abs(x - 30) < 7 && Math.abs(y - 170) < 7 ? [210, 210, 210, 255] : b(x, y));
  const prop = await inspectVfx(s.ctx, spec(a, await plate("b", (t, b) => box(grow(t, b) ?? b)), more));
  assert.equal(prop.verdict, "pass", prop.headline);
  assert.match(prop.notes.join(" "), /stands there before the event and is not in the clean plate/);
  // On from the first frame, 100 ms before the event. The reference is first seen 50 ms after it, so it starts after 0.
  const on = await inspectVfx(s.ctx, spec(await plate("c", disc(450, () => 8)), await plate("d", disc(0, () => 8)), more));
  assert.match(on.causes[0].what, /starts at least 100 ms early: a clip shows it from its first frame on/);
  assert.equal(on.causes[0].basis, "possible", "it may also be a thing that stands there");
  // The clip starts at the event and the room is lighter than in its plates: nothing shows whether they fit.
  const T = TIMES.filter((t) => t >= 400);
  const lighter = await plate("f", (t, b) => { const l: Paint = (x, y) => b(x, y).map((v, i) => (i < 3 ? v + 22 : v)) as unknown as RGBA; return grow(t, l) ?? l; }, T);
  const light = await inspectVfx(s.ctx, spec(await plate("e", grow, T), lighter, more));
  assert.equal(light.verdict, "unknown", light.headline);
  assert.deepEqual(light.causes, []);
});

test("vfx: one effect that stops growing between two frames fits at any frame rate", async () => {
  // It reaches its 60 px 125 ms after its start and stays there. A straight line between two frames cuts that corner.
  const s = await sceneDir();
  const at = (more: number) => (t: number): Paint | undefined => (t < 410 || t > 900 ? undefined : (x, y) => (Math.hypot(x - E.x, y - E.y) < Math.min(60, 10 + 0.4 * (t - 410)) + (more * Math.max(0, t - 600)) / 340 ? [255, 200, 80, 255] : CLEAR));
  const a = await alphaClip(s.put, "a", 240, 200, at(0), range(200, 1100, 50));
  for (const step of [20, 32]) {
    const r = await inspectVfx(s.ctx, spec(a, await alphaClip(s.put, `b${step}`, 240, 200, at(0), range(200, 1100, step)), { emitter: E, seedsMatched: true }));
    assert.equal(r.verdict, "pass", `${step} ms: ${r.headline}`);
  }
  // 1 px more at the very end is within the 2 px allowed. It moves the end of the growth, not the speed.
  const creep = await inspectVfx(s.ctx, spec(a, await alphaClip(s.put, "c", 240, 200, at(1), range(200, 1100, 50)), { emitter: E, seedsMatched: true }));
  assert.equal(creep.verdict, "pass", creep.headline);
});

test("vfx: a moved ring is only in the wrong place, and no thickness is claimed", async () => {
  const r = await rings({}, { shift: 20 });
  assert.equal(verdict(r, "place"), "fail");
  assert.equal(verdict(r, "ring"), "unknown");
  assert.equal(verdict(r, "radius"), "unknown");
  assert.doesNotMatch(JSON.stringify(r), /px instead of 8|middle is filled/);
});

test("vfx: with several runs, a moved and larger ring gets no verdict on its speed", async () => {
  const s = await sceneDir();
  const side = async (name: string, o: Ring) => {
    const runs = [];
    for (const seed of [1, 2, 3]) runs.push({ seed, frames: await alphaClip(s.put, `${name}${seed}`, 240, 200, ringAt(o)) });
    return runs;
  };
  const r = await inspectVfx(s.ctx, spec(await side("a", {}), await side("b", { shift: 20, size: 1.5 }), { emitter: E }));
  assert.equal(verdict(r, "place"), "fail");
  assert.equal(verdict(r, "radius"), "unknown");
  assert.notEqual(verdict(r, "speed"), "fail");
});

test("vfx: one emitter serves a current picture of half the size", async () => {
  const s = await sceneDir();
  const a = await alphaClip(s.put, "a", 240, 200, ringAt({}));
  const whole = ringAt({});
  const half = (t: number): Paint | undefined => {
    const p = whole(t);
    return p && ((x, y) => p(2 * x, 2 * y));
  };
  const b = await alphaClip(s.put, "b", 120, 100, half);
  const r = await inspectVfx(s.ctx, spec(a, b, { emitter: E }));
  assert.deepEqual(failed(r), []);
  assert.equal(verdict(r, "place"), "pass");
  assert.doesNotMatch(r.notes.join(" "), /emitter itself lies/);
});
