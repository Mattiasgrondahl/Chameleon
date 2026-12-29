import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { cameraSchema, inspectCamera } from "../src/scene/camera.js";
import { draw, sceneDir } from "./scene-fixtures.js";

// A pinhole camera worked out by hand: a point (X, Y, Z in front, Y up) falls f * X / Z px right of the
// middle and f * Y / Z px above it. Nothing here uses the projection code under test.
type V3 = [number, number, number];
interface Cam { f: number; x?: number; y?: number; z?: number; /** Turned to the left, degrees. */ pan?: number; /** Rolled, so the picture turns clockwise. */ roll?: number }
const W = 1000;
const H = 600;
const RAD = Math.PI / 180;
function pin(c: Cam, [X, Y, Z]: V3): [number, number] {
  const [x, y, z] = [X - (c.x ?? 0), Y - (c.y ?? 0), Z - (c.z ?? 0)];
  const p = (c.pan ?? 0) * RAD;
  const [x1, z1] = [x * Math.cos(p) + z * Math.sin(p), z * Math.cos(p) - x * Math.sin(p)];
  const [u, v] = [(c.f * x1) / z1, (-c.f * y) / z1];
  const r = (c.roll ?? 0) * RAD;
  return [W / 2 + u * Math.cos(r) - v * Math.sin(r), H / 2 + u * Math.sin(r) + v * Math.cos(r)];
}
type World = Record<string, V3 | ((t: number) => V3)>;
const TIMES = Array.from({ length: 21 }, (_, i) => i * 50);
const NEAR: V3 = [1, 0.4, 5];
const FAR: V3 = [-1, 0.9, 10];
const THIRD: V3 = [1.6, -1.1, 7];
const HERO = (t: number): V3 => [-0.8 + t / 1000, -0.3, 6];

/** An export with image tracks, as following points in a clip would give them. */
function clip(cam: (t: number) => Cam, world: World, o: { times?: number[]; size?: number; more?: object } = {}): any {
  const k = o.size ?? 1;
  return {
    version: 1, kind: "scene-export", clock: "start", picture: { width: W * k, height: H * k },
    tracks: Object.entries(world).map(([id, p]) => ({ id, space: "image", samples: (o.times ?? TIMES).map((t) => ({ t, at: pin(cam(t), typeof p === "function" ? p(t) : p).map((v) => v * k) })) })),
    ...o.more,
  };
}
const STILL = (): Cam => ({ f: 500 });
/** Starts slowly, stops slowly. */
const ease = (t: number, from = 0, to = 1000) => { const k = Math.min(1, Math.max(0, (t - from) / (to - from))); return k * k * (3 - 2 * k); };
const PANNING = (t: number): Cam => ({ f: 500, pan: 8 * ease(t, 200, 700) });
const SCENE: World = { hero: HERO, near: NEAR, far: FAR };
const go = async (reference: object, current: object, spec: object = {}) => {
  const s = await sceneDir();
  const r = await inspectCamera(s.ctx, cameraSchema.parse({ version: 1, op: "camera", reference, current, ...spec }));
  for (const id of r.evidence) assert.ok((await stat(join(s.ctx.outDir, "evidence", `${id}.png`))).size > 100);
  return r;
};
const FOLLOW = { subject: "hero", fixed: ["near", "far"] };
const check = (r: { checks: { id: string; verdict: string; q?: any; detail: string }[] }, id: string) => r.checks.find((c) => c.id === id);
const verdict = (r: Parameters<typeof check>[0], id: string) => check(r, id)?.verdict;
const near = (a: number | undefined, b: number, by: number, why = "") => assert.ok(a !== undefined && Math.abs(a - b) <= by, `${why} ${a} is not ${b} +- ${by}`);
const says = (c: { what: string; or?: string[] } | undefined) => `${c?.what} ${c?.or?.join(" ") ?? ""}`;
const short = (r: Awaited<ReturnType<typeof go>>) => JSON.stringify({ verdict: r.verdict, headline: r.headline, failed: r.checks.filter((c) => c.verdict === "fail").slice(0, 5), causes: r.causes.slice(0, 3) }).length;

/** The same camera as data: looking along -Z, up +Y, right-handed, the angle of view from f by tan. */
type Q = [number, number, number, number];
function turnOf(c: Cam): Q {
  // First about +Y (to the left), then about the camera's own +Z (counter-clockwise, so the picture turns clockwise).
  const [p, r] = [((c.pan ?? 0) * RAD) / 2, ((c.roll ?? 0) * RAD) / 2];
  return [Math.sin(p) * Math.sin(r), Math.sin(p) * Math.cos(r), Math.cos(p) * Math.sin(r), Math.cos(p) * Math.cos(r)];
}
function rig(cam: (t: number) => Cam, world: World, o: { times?: number[]; axis?: "horizontal"; more?: object; negate?: boolean } = {}): any {
  const w3 = ([x, y, z]: V3): V3 => [x, y, 0 - z];
  return {
    version: 1, kind: "scene-export", clock: "start", unit: "m", picture: { width: W, height: H },
    camera: {
      projection: "perspective", fovAxis: o.axis ?? "vertical",
      samples: (o.times ?? TIMES).map((t) => { const c = cam(t); return { t, position: w3([c.x ?? 0, c.y ?? 0, c.z ?? 0]), rotation: turnOf(c).map((v) => (o.negate ? -v : v)), fov: (2 * Math.atan((o.axis ? W : H) / 2 / c.f)) / RAD }; }),
    },
    tracks: Object.entries(world).map(([id, p]) => ({ id, space: "world", samples: typeof p === "function" ? (o.times ?? TIMES).map((t) => ({ t, at: w3(p(t)) })) : [{ t: 0, at: w3(p) }] })),
    ...o.more,
  };
}
/** Camera data and followed points in one export: the world tracks get names of their own. */
const withPicture = (data: any, seen: any) => ({ ...data, tracks: [...data.tracks.map((t: any) => ({ ...t, id: `${t.id}-world` })), ...seen.tracks] });
const mapPlaces = (e: any, f: (at: [number, number]) => number[]) => ({ ...e, tracks: e.tracks.map((t: any) => ({ ...t, samples: t.samples.map((s: any) => ({ ...s, at: s.at && f(s.at) })) })) });
const without = (e: any, id: string, when: (t: number) => boolean, state?: string) => ({ ...e, tracks: e.tracks.map((t: any) => (t.id === id ? { ...t, samples: t.samples.map((s: any) => (when(s.t) ? { t: s.t, at: null, ...(state ? { state } : {}) } : s)) } : t)) });

// ---- The analytic case of the assignment ---------------------------------------------------------------

const LINE: World = { near: [1, 0, 5], far: [1, 0, 10] };
const one = (c: Cam, w: World = LINE) => clip(() => c, w, { times: [0] });

test("camera: near and far points tell a zoom from a dolly, by the numbers of a pinhole", async () => {
  // 500 * 1/5 = 100 px and 500 * 1/10 = 50 px; f = 625 gives 125 and 62.5; one unit closer gives 125 and 500/9.
  const zoom = await go(one({ f: 500 }), one({ f: 625 }), { fixed: ["near", "far"] });
  assert.equal(zoom.verdict, "fail");
  assert.deepEqual([check(zoom, "fixed-near")!.q.value, check(zoom, "fixed-near")!.q.reference], [12.5, 10]);
  assert.deepEqual([check(zoom, "fixed-far")!.q.value, check(zoom, "fixed-far")!.q.reference], [6.25, 5]);
  assert.match(zoom.causes[0].what, /zoomed: everything is 1\.25 times/);
  assert.match(zoom.causes[0].or!.join(" "), /cropped/, "a crop imitates a zoom exactly");
  assert.deepEqual(zoom.causes[0].change, { control: "zoom", from: 1.25, to: 1, unit: "times" });
  assert.equal(zoom.causes.length, 1);
  const dolly = await go(one({ f: 500 }), one({ f: 500, z: 1 }), { fixed: ["near", "far"] });
  assert.equal(dolly.verdict, "fail");
  assert.equal(check(dolly, "fixed-near")!.q.value, 12.5);
  near(check(dolly, "fixed-far")!.q.value, 500 / 9 / 10, 0.001);
  assert.match(dolly.causes[0].what, /moved, not zoomed/);
  assert.equal(dolly.causes[0].change, undefined);
  assert.equal(dolly.causes.length, 1);
});

test("camera: with the near point alone, zoom and dolly give the same answer, and it says so", async () => {
  const [zoom, dolly] = [await go(one({ f: 500 }), one({ f: 625 }), { fixed: ["near"] }), await go(one({ f: 500 }), one({ f: 500, z: 1 }), { fixed: ["near"] })];
  for (const r of [zoom, dolly]) {
    assert.equal(r.verdict, "fail");
    assert.equal(r.causes.length, 1);
    assert.equal(r.causes[0].basis, "possible");
    assert.match(says(r.causes[0]), /zoomed/);
    assert.match(says(r.causes[0]), /closer/);
    assert.match(r.missing.join(" "), /second fixed point/);
    assert.equal(r.causes[0].change, undefined);
  }
  assert.deepEqual(zoom.causes, dolly.causes);
});

test("camera: a crop off the middle is one scale and a shift, not a moved camera", async () => {
  const S = { ...SCENE, post: THIRD };
  // The part from (0, 0) to (800, 480) enlarged 1.25 times.
  const r = await go(clip(PANNING, S), mapPlaces(clip(PANNING, S), ([x, y]) => [x * 1.25, y * 1.25]), { subject: "hero", fixed: ["near", "far", "post"] });
  assert.equal(r.verdict, "fail");
  assert.match(says(r.causes[0]), /1\.25 times as large/);
  assert.match(says(r.causes[0]), /cropped off its middle/);
  assert.equal(r.causes.length, 1, "the subject follows from it");
});

// ---- Moves over time -------------------------------------------------------------------------------------

test("camera: the same path passes, also at another frame rate, size, pixel shape or with bars", async () => {
  const R = clip(PANNING, SCENE);
  const film = Array.from({ length: 25 }, (_, i) => (i * 1000) / 24);
  const squeezed = { ...mapPlaces(clip(PANNING, SCENE), ([x, y]) => [x / 2, y]), picture: { width: W / 2, height: H, pixelAspect: 2 } };
  const bars = { ...mapPlaces(clip(PANNING, SCENE), ([x, y]) => [x, y + 100]), picture: { width: W, height: H + 200, active: { x: 0, y: 100, width: W, height: H } } };
  // Bars of 150 px on the left and 50 px on the right, 40 px on top.
  const boxed = { ...mapPlaces(clip(PANNING, SCENE), ([x, y]) => [x + 150, y + 40]), picture: { width: W + 200, height: H + 40, active: { x: 150, y: 40, width: W, height: H } } };
  for (const [name, cur] of Object.entries({ boxed, same: clip(PANNING, SCENE), film: clip(PANNING, SCENE, { times: film }), large: clip(PANNING, SCENE, { size: 1.92 }), squeezed, bars })) {
    const r = await go(R, cur, FOLLOW);
    assert.equal(r.verdict, "pass", `${name}: ${r.headline}`);
    assert.deepEqual(r.causes, []);
    assert.deepEqual(r.missing, []);
  }
});

test("camera: a subject that sits right does not hide a wrong background", async () => {
  // Both keep the subject at X/Z = 0 in place; the dolly shifts near and far points by other factors.
  const w: World = { hero: [0, 0, 6], near: [1.5, 0.5, 4], far: [-3, 1, 12] };
  const r = await go(clip(STILL, w), clip((t) => ({ f: 500, z: 1.5 * ease(t) }), w), FOLLOW);
  assert.equal(verdict(r, "subject"), "pass");
  assert.equal(r.verdict, "fail");
  assert.match(r.causes[0].what, /moved, not zoomed: it went closer/);
  assert.match(r.headline, /^The subject's place fits/);
  // near: 500*1.5/4 = 187.5 px, at the end 500*1.5/2.5 = 300 px: 11.25% of the width.
  near(check(r, "fixed-near")!.q.delta, 11.25, 0.001);
  assert.equal(check(r, "fixed-near")!.q.t, 1000);
});

test("camera: sideways, turned and rolled cameras are told apart", async () => {
  const run = (c: (t: number) => Cam, spec = {}) => go(clip(STILL, SCENE), clip(c, SCENE), { ...FOLLOW, ...spec });
  const side = await run((t) => ({ f: 500, x: 0.5 * ease(t) }));
  // 500 * 0.5/5 = 50 px near, 500 * 0.5/10 = 25 px far.
  near(check(side, "fixed-near")!.q.delta, -5, 0.001);
  near(check(side, "fixed-far")!.q.delta, -2.5, 0.001);
  assert.match(side.causes[0].what, /moved, not zoomed: it went sideways/);
  const pan = await run((t) => ({ f: 500, pan: 8 * ease(t) }));
  assert.match(pan.causes[0].what, /points elsewhere/);
  assert.equal(pan.causes.length, 1);
  const roll = await run(() => ({ f: 500, roll: 5 }), { horizon: ["near", "far"] });
  assert.equal(check(roll, "horizon")!.verdict, "fail");
  near(check(roll, "horizon")!.q.delta, 5, 0.01);
  assert.deepEqual(roll.causes[0].change, { control: "roll", from: 5, to: 0, unit: "degrees" });
});

test("camera: when only the subject is off, the camera is not blamed", async () => {
  const w = { ...SCENE, hero: (t: number): V3 => [HERO(t)[0] + 0.6 * ease(t), HERO(t)[1], 6] };
  const r = await go(clip(STILL, SCENE), clip(STILL, w), FOLLOW);
  assert.equal(verdict(r, "fixed-near"), "pass");
  // 500 * 0.6/6 = 50 px = 5% of the width at the end.
  near(check(r, "subject")!.q.delta, 5, 0.001);
  assert.match(r.causes[0].what, /The subject moved, not the camera: it sits 5% right at 1000 ms/);
  assert.equal(r.causes.length, 1);
  const late = await go(clip(STILL, { ...SCENE, hero: (t) => [2 * ease(t, 100, 700) - 1, 0, 6] }), clip(STILL, { ...SCENE, hero: (t) => [2 * ease(t - 120, 100, 700) - 1, 0, 6] }), FOLLOW);
  assert.match(late.causes[0].what, /The subject moves 120 ms too late; the camera is right/);
});

test("camera: without a fixed point the answer stays open", async () => {
  const r = await go(clip(STILL, SCENE), clip(() => ({ f: 625 }), SCENE), { subject: "hero" });
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes[0].basis, "possible");
  assert.ok(r.causes[0].or!.length >= 3);
  assert.match(r.missing.join(" "), /fixed points at different distances/);
});

test("camera: a zoom and a subject that is off by itself are two causes; a zoom hidden by a smaller subject too", async () => {
  const w = { ...SCENE, hero: (t: number): V3 => [HERO(t)[0] + 0.8, HERO(t)[1], 6] };
  const r = await go(clip(STILL, SCENE), clip(() => ({ f: 625 }), w), FOLLOW);
  assert.equal(r.causes.length, 2);
  assert.match(r.causes[0].what, /zoomed/);
  // 625 * 0.8/6 = 83.33 px.
  assert.match(r.causes[1].what, /as well, apart from the camera: 8\.33% right/);
  const box = (k: number): World => ({ tl: [-0.5 * k, 1 * k, 6], br: [0.5 * k, -1 * k, 6], near: NEAR, far: FAR });
  const spec = { subject: { topLeft: "tl", bottomRight: "br" }, fixed: ["near", "far"] };
  const hidden = await go(clip(STILL, box(1)), clip(() => ({ f: 625 }), box(0.8)), spec);
  assert.equal(verdict(hidden, "subject"), "pass");
  assert.equal(verdict(hidden, "subject-size"), "pass");
  assert.equal(hidden.causes.length, 2);
  assert.match(hidden.causes[1].what, /0\.8 times as large as it should be/);
  const grown = await go(clip(STILL, box(1)), clip(STILL, box(1.3)), spec);
  // 500 * 2/6 = 166.67 px high, 1.3 times that is 216.67 px.
  near(check(grown, "subject-size")!.q.delta, 5, 0.001);
  assert.match(grown.causes[0].what, /1\.3 times as large/);
  assert.equal(grown.causes.length, 1);
});

// ---- Time ------------------------------------------------------------------------------------------------

test("camera: a late move is a delay in ms, and the raw deviation stays", async () => {
  const late = (d: number, f = 500) => clip((t) => ({ ...PANNING(t - d), f }), SCENE);
  const r = await go(clip(PANNING, SCENE), late(100), { fixed: ["near", "far"] });
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes.length, 1);
  assert.equal(r.causes[0].basis, "measured");
  assert.deepEqual(r.causes[0].change, { control: "start", from: 100, to: 0, unit: "ms" });
  assert.equal(check(r, "timing")!.q.delta, 100);
  // At 500 ms the reference has turned 8 * ease(500), the late one 8 * ease(400): worked out with the pinhole.
  const off = (pin(PANNING(400), NEAR)[0] - pin(PANNING(500), NEAR)[0]) / 10;
  near(check(r, "fixed-near")!.q.delta, off, 0.001);
  assert.match(check(r, "fixed-near")!.detail, /The end fits/);
  const early = await go(clip(PANNING, SCENE), late(-150), { fixed: ["near", "far"] });
  assert.match(early.causes[0].what, /150 ms too early/);
  const both = await go(clip(PANNING, SCENE), late(100, 625), { fixed: ["near", "far"] });
  assert.equal(both.causes.length, 2, "a zoom next to it stays visible");
  assert.match(both.causes[0].what, /100 ms too late/);
  assert.match(both.causes[1].what, /1\.25 times/);
});

test("camera: another speed or a longer pan is not called a delay", async () => {
  for (const c of [(t: number): Cam => ({ f: 500, pan: 8 * ease(t, 200, 900) }), (t: number): Cam => ({ f: 500, pan: 11 * ease(t, 200, 700) })]) {
    const r = await go(clip(PANNING, SCENE), clip(c, SCENE), { fixed: ["near", "far"] });
    assert.equal(r.verdict, "fail");
    assert.equal(check(r, "timing"), undefined);
    assert.match(r.causes[0].what, /points elsewhere/);
  }
});

test("camera: a repeating or an even movement leaves the delay open", async () => {
  const times = Array.from({ length: 101 }, (_, i) => i * 20);
  const swing = (t: number): Cam => ({ f: 500, pan: 5 * Math.sin((2 * Math.PI * t) / 400) });
  const r = await go(clip(swing, SCENE, { times }), clip((t) => swing(t - 60), SCENE, { times }), { fixed: ["near", "far"] });
  assert.match(r.causes[0].what, /60 ms too late/);
  assert.equal(r.causes[0].basis, "possible");
  assert.match(r.causes[0].or!.join(" "), /-340 ms/, "60 - 400");
  const slide = (from: number) => (t: number): Cam => ({ f: 500, x: from + t / 1000 });
  const even = await go(clip(slide(0), SCENE), clip(slide(0.3), SCENE), { fixed: ["near", "far"] });
  assert.match(even.causes[0].what, /moved, not zoomed: it went sideways/);
  assert.match(even.causes[0].or!.join(" "), /300 ms too early/);
});

test("camera: clocks are never guessed, and an event lines up two different ones", async () => {
  const at = (e: any, clock: string | null, t: number) => ({ ...e, clock, events: [{ id: "contact", t }] });
  const moved = (d: number) => clip((t) => PANNING(t - d), SCENE, { times: TIMES.map((t) => t + d) });
  const spec = { fixed: ["near", "far"] };
  const none = await go(clip(PANNING, SCENE), { ...clip(PANNING, SCENE), clock: "trigger" }, spec);
  assert.equal(none.verdict, "unknown", "even the same numbers mean nothing on two clocks");
  const lined = await go(at(clip(PANNING, SCENE), "start", 200), at(moved(300), "trigger", 500), { ...spec, align: { event: "contact" } });
  assert.equal(lined.verdict, "pass");
  assert.match(lined.notes.join(" "), /\+300 ms/);
  const wrong = await go(at(clip(PANNING, SCENE), "start", 200), at(moved(300), "trigger", 380), { ...spec, align: { event: "contact" } });
  assert.match(wrong.causes[0].what, /120 ms too late/, "300 ms of recording, 180 ms of event");
  const open = await go(at(clip(PANNING, SCENE), null, 200), at(clip((t) => PANNING(t - 100), SCENE), null, 200), spec);
  assert.equal(open.verdict, "unknown");
  assert.match(says(open.causes[0]), /100 ms too late.*recordings start at different moments/);
  assert.match(open.missing.join(" "), /clock/);
  const zoomed = await go(at(clip(PANNING, SCENE), null, 200), at(clip((t) => ({ ...PANNING(t), f: 625 }), SCENE), null, 200), spec);
  assert.equal(zoomed.verdict, "fail", "no clock explains a zoom");
  const event = await go(at(clip(PANNING, SCENE), "start", 200), at(clip((t) => PANNING(t - 100), SCENE), "start", 300), { ...spec, align: { event: "contact" } });
  assert.equal(event.verdict, "fail", "one clock: the event does not take the delay away");
  assert.match(event.causes[0].because, /off by the same time/);
  await assert.rejects(go(clip(PANNING, SCENE), clip(PANNING, SCENE), { ...spec, align: { event: "contact" } }), /event "contact" is not in the reference export/);
});

test("camera: cuts are compared as cuts, and nothing is read across them", async () => {
  const shots = (at: number) => (t: number): Cam => (t < at ? { f: 500, pan: 3 * ease(t) } : { f: 700, pan: -5, x: 0.5 });
  const cut = (at: number, times = TIMES) => clip(shots(at), SCENE, { times, more: { cuts: [at] } });
  assert.equal((await go(cut(500), cut(500), FOLLOW)).verdict, "pass");
  // At 30 fps no sample falls on 450 ms: between 433 and 467 ms lies nothing, not a mix of two shots.
  const other = await go(cut(500), cut(500, Array.from({ length: 31 }, (_, i) => (i * 1000) / 30)), FOLLOW);
  assert.equal(other.verdict, "pass", other.headline);
  const late = await go(cut(500), cut(550), FOLLOW);
  assert.equal(late.causes.length, 1);
  assert.deepEqual(late.causes[0].change, { control: "cut", from: 550, to: 500, unit: "ms" });
  const gone = await go(cut(500), clip((t) => ({ f: 500, pan: 3 * ease(t) }), SCENE), FOLLOW);
  assert.match(gone.causes[0].what, /The cut at 500 ms is missing/);
  assert.equal(gone.causes.length, 1);
  // A sample between two shots has no place: the reference asks at 475 ms, the current cuts between 450 and 500.
  const asked = await go(cut(500, [0, 200, 400, 475, 500, 700, 900]), cut(500, [0, 200, 400, 500, 700, 900]), { ...FOLLOW, maxGapMs: 200 });
  assert.equal(asked.verdict, "unknown");
  assert.match(check(asked, "fixed-near")!.detail, /1 of 7 moments could not be compared/);
});

test("camera: missing, hidden and outside are three things", async () => {
  const R = clip(PANNING, SCENE);
  const mid = (t: number) => t > 300 && t < 600;
  const same = await go(without(R, "near", mid, "hidden"), without(R, "near", mid, "hidden"), FOLLOW);
  assert.equal(same.verdict, "pass");
  assert.match(same.notes.join(" "), /does not show "near" at 5 of 21 moments/);
  const lost = await go(R, without(R, "near", mid, "hidden"), FOLLOW);
  assert.equal(lost.verdict, "unknown");
  assert.match(lost.missing.join(" "), /Places of "near"/);
  assert.equal((await go(without(R, "near", () => true), without(R, "near", () => true), { fixed: ["near"] })).verdict, "unknown", "nothing was seen");
  const left = await go(R, without(R, "hero", (t) => t > 500, "outside"), FOLLOW);
  assert.equal(left.verdict, "fail");
  assert.match(left.headline, /out of the picture/);
  const short = await go(R, clip(PANNING, SCENE, { times: TIMES.filter((t) => t <= 600) }), FOLLOW);
  assert.equal(short.verdict, "unknown", "a clip that stops early is not a fit");
  const gap = await go(R, clip(PANNING, SCENE, { times: TIMES.filter((t) => t < 300 || t > 700) }), FOLLOW);
  assert.equal(gap.verdict, "unknown", "a gap of 500 ms is not filled in");
  const noTrack = await go(R, clip(PANNING, { near: NEAR, far: FAR }), FOLLOW);
  assert.equal(noTrack.verdict, "unknown");
  await assert.rejects(go(R, R, { fixed: ["nera"] }), /Neither export has a track "nera"/);
});

test("camera: shake that the reference does not have is found, the same handheld camera is not", async () => {
  const times = Array.from({ length: 61 }, (_, i) => (i * 1000) / 30);
  const hand = (k: number, shift = 0) => (t: number): Cam => ({ f: 500, pan: 8 * ease(t, 200, 1500) + k * (0.6 * Math.sin((t + shift) / 25) + 0.3 * Math.sin((t + shift) / 17 + 1)) });
  const run = (a: ReturnType<typeof hand>, b: ReturnType<typeof hand>) => go(clip(a, SCENE, { times }), clip(b, SCENE, { times }), FOLLOW);
  const extra = await run(hand(0), hand(2));
  assert.equal(verdict(extra, "shake"), "fail");
  assert.equal(extra.causes.length, 1);
  assert.match(extra.causes[0].what, /The camera shakes/);
  assert.match(check(extra, "shake")!.detail, /moving average of 200 ms/);
  assert.match((await run(hand(2), hand(0))).causes[0].what, /shake of the reference is missing/);
  assert.equal((await run(hand(1), hand(1))).verdict, "pass");
  const other = await run(hand(1), hand(1, 500));
  assert.equal(other.verdict, "pass", other.headline);
  assert.match(check(other, "fixed-near")!.detail, /equally strong/);
});

// ---- Camera data -------------------------------------------------------------------------------------------

test("camera: camera data compare in units and degrees; the sign of a quaternion and the axis of the angle do not matter", async () => {
  const R = rig(PANNING, SCENE);
  for (const cur of [rig(PANNING, SCENE), rig(PANNING, SCENE, { negate: true }), rig(PANNING, SCENE, { axis: "horizontal" })]) {
    const r = await go(R, cur, FOLLOW);
    assert.equal(r.verdict, "pass", r.headline);
    assert.deepEqual(r.causes, []);
  }
  assert.equal((await go(clip(PANNING, SCENE), R, FOLLOW)).verdict, "pass", "world tracks through the camera fall where the pinhole puts them");
  const lens = await go(R, rig((t) => ({ ...PANNING(t), f: 625 }), SCENE, { axis: "horizontal" }), FOLLOW);
  // Vertical: 2 atan(300/500) = 61.93 and 2 atan(300/625) = 51.28. Horizontal: 2 atan(500/625) = 77.32 to 90.
  near(check(lens, "camera-lens")!.q.reference, 61.928, 0.001);
  near(check(lens, "camera-lens")!.q.value, 51.282, 0.001);
  assert.equal(lens.causes.length, 1);
  assert.deepEqual(lens.causes[0].change, { control: "fov (horizontal)", from: 77.32, to: 90, unit: "degrees" });
  const dolly = await go(R, rig((t) => ({ ...PANNING(t), z: 1 }), SCENE), FOLLOW);
  assert.equal(check(dolly, "camera-position")!.q.delta, 1);
  assert.equal(verdict(dolly, "camera-lens"), "pass");
  assert.match(dolly.causes[0].because, /X 0, Y 0, Z -1 m/, "current minus reference");
  assert.deepEqual(dolly.causes.map((c) => c.change), [{ control: "camera Z", from: -1, to: 0, unit: "m" }]);
  const pan = await go(rig(STILL, SCENE), rig((t) => ({ f: 500, pan: 8 * ease(t) }), SCENE), FOLLOW);
  near(check(pan, "camera-turn")!.q.delta, 8, 0.001);
  assert.equal(pan.causes.length, 1);
  // A dolly zoom: twice as close and half the focal length keep the subject, not the rest.
  const both = await go(rig(STILL, SCENE), rig((t) => ({ f: 500 * (1 - ease(t) / 2), z: 3 * ease(t) }), SCENE), FOLLOW);
  assert.equal(verdict(both, "subject"), "pass");
  assert.equal(both.causes.length, 2);
});

test("camera: the subject's own path in the world is judged apart from the camera", async () => {
  const w = { ...SCENE, hero: (t: number): V3 => [HERO(t)[0] + ease(t), -0.3, 6] };
  const only = await go(rig(PANNING, SCENE), rig(PANNING, w), FOLLOW);
  assert.deepEqual(only.causes.map((c) => c.basis), ["measured"]);
  assert.match(only.causes[0].what, /subject itself moves differently in the scene: up to 1 m off at 1000 ms/);
  const late = await go(rig(PANNING, SCENE), rig((t) => PANNING(t - 100), SCENE), FOLLOW);
  assert.equal(late.causes.length, 1);
  assert.match(late.causes[0].what, /camera move comes 100 ms too late/);
  assert.equal(verdict(late, "subject-world"), "pass");
  const two = await go(rig(PANNING, SCENE), rig((t) => ({ ...PANNING(t - 100), f: 625 }), w), FOLLOW);
  assert.equal(two.causes.length, 3, "delay, lens and subject");
  const anchor = await go(rig(PANNING, SCENE), rig(PANNING, { ...SCENE, near: [2, 0.4, 5] }), FOLLOW);
  assert.match(anchor.causes[0].what, /The scene differs: the fixed point "near" stands 1 m/);
  const walks = await go(rig(PANNING, SCENE), rig(PANNING, { ...SCENE, near: (t) => [1 + t / 1000, 0.4, 5] }), FOLLOW);
  assert.equal(verdict(walks, "fixed-near"), "unknown");
});

test("camera: data that contradict their own picture are unknown, not a camera error", async () => {
  const verify = [{ image: "near", world: "near-world" }, { image: "far", world: "far-world" }];
  const good = withPicture(rig(PANNING, SCENE), clip(PANNING, SCENE));
  const ok = await go(good, good, { ...FOLLOW, verify });
  assert.equal(ok.verdict, "pass");
  assert.equal(verdict(ok, "camera-data-current"), "pass");
  const zoomed = (t: number): Cam => ({ ...PANNING(t), f: 625 });
  const wrong = await go(good, withPicture(rig(zoomed, SCENE), clip(PANNING, SCENE)), { ...FOLLOW, verify });
  assert.equal(wrong.verdict, "unknown");
  assert.deepEqual(wrong.causes, []);
  assert.match(wrong.headline, /camera data of the current contradict its own picture/);
  const shuffled = withPicture(rig(PANNING, SCENE), clip(PANNING, SCENE));
  shuffled.camera = { ...shuffled.camera, samples: shuffled.camera.samples.map((s: any) => ({ ...s, rotation: [s.rotation[3], s.rotation[0], s.rotation[1], s.rotation[2]] })) };
  const order = await go(good, shuffled, { ...FOLLOW, verify });
  assert.equal(order.verdict, "unknown");
  assert.match(order.headline, /behind the camera/);
  const real = await go(good, withPicture(rig(zoomed, SCENE), clip(zoomed, SCENE)), { ...FOLLOW, verify });
  assert.match(real.causes[0].what, /The lens differs/);
  // The camera is right, but the picture was cropped to 800 x 480 around its middle and enlarged.
  const crop = await go(good, withPicture(rig(PANNING, SCENE), mapPlaces(clip(PANNING, SCENE), ([x, y]) => [500 + (x - 500) * 1.25, 300 + (y - 300) * 1.25])), FOLLOW);
  assert.match(crop.causes[0].what, /finished picture is cropped and enlarged: everything is 1\.25 times/);
  assert.equal(crop.causes.length, 1);
});

test("camera: other units, other projections and angles around 180 degrees", async () => {
  const R = rig(STILL, SCENE);
  const cm = await go(R, { ...rig(STILL, SCENE), unit: "cm" }, FOLLOW);
  assert.equal(cm.verdict, "unknown");
  assert.match(cm.headline, /different units/);
  const flat = (high: number, c: Cam = { f: 500 }) => {
    const e = rig(() => c, SCENE);
    return { ...e, camera: { projection: "orthographic", samples: e.camera.samples.map(({ fov: _, ...s }: any) => ({ ...s, unitsHigh: high })) } };
  };
  assert.equal((await go(flat(6), flat(6), FOLLOW)).verdict, "pass");
  assert.equal((await go(flat(6), flat(6, { f: 500, z: 1 }), FOLLOW)).verdict, "pass", "along its own view an orthographic camera changes nothing");
  const zoom = await go(flat(6), flat(5), FOLLOW);
  // 600 px / 6 = 100 px per unit, 600 / 5 = 120: near sits 1 unit right.
  assert.deepEqual([check(zoom, "fixed-near")!.q.value, check(zoom, "fixed-near")!.q.reference], [12, 10]);
  assert.deepEqual(zoom.causes.map((c) => c.change), [{ control: "unitsHigh", from: 5, to: 6, unit: "m" }]);
  const kind = await go(flat(6), R, FOLLOW);
  assert.match(kind.causes[0].what, /perspective, the reference is orthographic/);
  assert.equal(kind.causes.length, 1);
  const tilt = (roll: number) => rig(() => ({ f: 500, roll }), { a: [-1, 0, 5], b: [1, 0, 5] });
  const wrapped = await go(tilt(179), tilt(-178), { horizon: ["a", "b"] });
  near(check(wrapped, "horizon")!.q.delta, 3, 0.001, "not -357");
  near(check(wrapped, "camera-turn")!.q.delta, 3, 0.001);
});

test("camera: camera data alone are enough", async () => {
  const bare = (c: (t: number) => Cam) => ({ ...rig(c, {}), tracks: [] });
  assert.equal((await go(bare(PANNING), bare(PANNING))).verdict, "pass");
  const late = await go(bare(PANNING), bare((t) => PANNING(t - 100)));
  assert.match(late.causes[0].what, /100 ms too late/);
  await assert.rejects(go(clip(STILL, SCENE), clip(STILL, SCENE)), /nothing to compare/);
});

// ---- Other scenes, noise, limits ----------------------------------------------------------------------------

test("camera: a tall picture with other points, another lens and rough tracking", async () => {
  const [w, h] = [720, 1280];
  let seed = 11;
  const rough = () => { seed = (seed * 48271) % 2147483647; return (seed / 2147483647 - 0.5) * 1.6; };
  const posts: World = { lamp: [-0.7, 1.9, 3.5], gate: [1.2, 2.4, 9], rock: [0.5, -1.8, 4.2], tree: [-2.5, 0.6, 14], cart: (t) => [0.3 - t / 4000, -0.6, 5.5] };
  const times = Array.from({ length: 49 }, (_, i) => (i * 1000) / 24);
  const tall = (cam: (t: number) => Cam): any => ({
    ...clip(cam, posts, { times }), picture: { width: w, height: h },
    tracks: clip(cam, posts, { times }).tracks.map((t: any) => ({ ...t, samples: t.samples.map((s: any) => ({ t: s.t, at: [Math.round(s.at[0] - W / 2 + w / 2 + rough()), Math.round(s.at[1] - H / 2 + h / 2 + rough())] })) })),
  });
  const base = (t: number): Cam => ({ f: 1100, y: 0.4 * ease(t, 300, 1600) });
  const spec = { subject: "cart", fixed: ["lamp", "gate", "rock", "tree"] };
  const R = tall(base);
  assert.equal((await go(R, tall(base), spec)).verdict, "pass");
  const zoom = await go(R, tall((t) => ({ ...base(t), f: 1100 * 0.8 })), spec);
  assert.match(zoom.causes[0].what, /zoomed: everything is 0\.8 times/);
  const dolly = await go(R, tall((t) => ({ ...base(t), z: -1.2 })), spec);
  assert.match(dolly.causes[0].what, /moved, not zoomed/);
  assert.equal(dolly.causes.length, 1);
  const late = await go(R, tall((t) => base(t - 125)), spec);
  assert.match(late.causes[0].what, /too late/);
  near(late.causes[0].change!.from, 125, 15);
  const nudged = await go(R, { ...tall(base), tracks: tall(base).tracks.map((t: any) => (t.id === "lamp" ? { ...t, samples: t.samples.map((s: any) => ({ t: s.t, at: [s.at[0] + 40, s.at[1]] })) } : t)) }, spec);
  assert.match(nudged.causes[0].what, /Only the fixed point "lamp" is off/);
});

test("camera: the edge of a cropped picture is named when its shape differs", async () => {
  // 100 px are cut off left and right; everything keeps its size in px, so it fills 1.25 times more of the width.
  const cur = { ...mapPlaces(clip(PANNING, SCENE), ([x, y]) => [x - 100, y]), picture: { width: 800, height: H } };
  const r = await go(clip(PANNING, SCENE), cur, FOLLOW);
  assert.match(r.causes[0].what, /another shape: 1\.33 times as wide as high, reference 1\.67/);
  assert.equal(r.causes.length, 1);
});

test("camera: places that are not exact enough are not judged", async () => {
  const loose = (e: any) => ({ ...e, tracks: e.tracks.map((t: any) => ({ ...t, samples: t.samples.map((s: any) => ({ ...s, error: 30 })) })) });
  // 25 px off, but each side may be 30 px wrong.
  const r = await go(loose(one({ f: 500 })), loose(one({ f: 625 })), { fixed: ["near"] });
  assert.equal(r.verdict, "unknown");
});

test("camera: the reply stays short, the frames can be flicked through, and bad input is refused", async () => {
  const s = await sceneDir();
  const filmed = async (dir: string, e: any, size = 1) => {
    const frames = [];
    for (const t of [0, 250, 500, 750, 1000]) {
      const at = e.tracks.map((k: any) => k.samples.find((x: any) => x.t === t).at);
      frames.push({ t, image: await s.put(`${dir}/${t}.png`, await draw(200 * size, 120, (x, y) => (at.some((p: any) => Math.hypot(x - p[0] / 5, y - p[1] / 5) < 4) ? [20, 90, 60, 255] : [240, 236, 220, 255]))) });
    }
    return { ...e, frames };
  };
  const run = (reference: any, current: any, more = {}) => inspectCamera(s.ctx, cameraSchema.parse({ version: 1, op: "camera", reference, current, ...FOLLOW, ...more }));
  const [a, b] = [await filmed("a", clip(PANNING, SCENE)), await filmed("b", clip((t) => ({ ...PANNING(t - 150), f: 625 }), SCENE))];
  const r = await run(a, b);
  assert.ok(short(r) < 2100, String(short(r)));
  assert.ok(r.films![0].frames.length >= 3 && r.films![0].frames.length <= 12);
  assert.ok(r.evidence.length >= 1 && r.evidence.length <= 4);
  await s.put("side/ref.json", JSON.stringify({ ...clip(PANNING, SCENE) }));
  assert.equal((await run({ file: "side/ref.json" }, clip(PANNING, SCENE))).verdict, "pass");
  await assert.rejects(run(a, await filmed("c", clip(STILL, SCENE), 2)), /frame at 0 ms is 400x120 px, but its export says/);
  const { picture: _, ...bare } = clip(STILL, SCENE);
  await assert.rejects(run(bare, bare), /needs "picture"/);
  const parse = (more: object) => () => cameraSchema.parse({ version: 1, op: "camera", reference: clip(STILL, SCENE), current: clip(STILL, SCENE), ...more });
  assert.throws(parse({ fixed: ["near", "near"] }), /named twice/);
  assert.throws(parse({ subject: "near", fixed: ["near"] }), /cannot be a fixed point/);
  assert.throws(parse({ fixed: ["near"], run: "rm" }), /[Uu]nrecognized/);
  assert.throws(parse({ fixed: ["near"], tolerance: Infinity }));
});

test("camera: an offset that turns along with the camera is told in the camera's own directions", async () => {
  // The camera circles the origin at 10 units and looks at it. Up is +Y. Yaw a: position (10 sin a, 0, 10 cos a),
  // its right is (cos a, 0, -sin a). The current one is mounted 0.5 to the right.
  const d = await sceneDir();
  const side = (off: number) => ({
    version: 1, kind: "scene-export", clock: "start", unit: "m", picture: { width: 800, height: 450 },
    camera: { projection: "perspective", samples: [0, 100, 200, 300, 400].map((t) => { const a = t / 400; return { t, position: [10 * Math.sin(a) + off * Math.cos(a), 0, 10 * Math.cos(a) - off * Math.sin(a)], rotation: [0, Math.sin(a / 2), 0, Math.cos(a / 2)], fov: 40 }; }) },
    tracks: [{ id: "post", space: "world", samples: [{ t: 0, at: [0, 0, 0] }] }],
  });
  const run = (off: number) => inspectCamera(d.ctx, cameraSchema.parse({ version: 1, op: "camera", reference: side(0), current: side(off), fixed: ["post"] }));
  const right = await run(0.5);
  assert.equal(right.verdict, "fail");
  assert.match(right.causes[0].what, /0\.5 m away from its place, the whole time: 0\.5 m right, as the camera sees it\./);
  assert.match((await run(-0.5)).causes[0].what, /0\.5 m left/);
});

// ---- What each cause must not claim ------------------------------------------------------------------------

/** Every `ms` from 0 to `end`. */
const every = (ms: number, end = 2000) => Array.from({ length: Math.floor(end / ms + 1e-6) + 1 }, (_, i) => i * ms);
/** The same even scatter on every run, about 1 strong. */
const scatter = (seed: number) => { let s = seed; const next = () => ((s = (s * 48271) % 2147483647) / 2147483647); return () => Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next()); };
const TRIO: World = { near: NEAR, far: FAR, post: THIRD };
const THREE = { fixed: Object.keys(TRIO) };
const VERIFY = Object.keys(TRIO).map((id) => ({ image: id, world: `${id}-world` }));
/** One camera as data and as points followed in its picture. */
const full = (cam: (t: number) => Cam, times: number[]) => withPicture(rig(cam, TRIO, { times }), clip(cam, TRIO, { times }));
const causes = (r: { causes: { what: string }[] }) => r.causes.map((c) => c.what).join(" ");

test("camera: an equally strong shake excuses neither a lost track nor one jump", async () => {
  // Two hand-held clips: 0.5 degrees are 500 * tan 0.5 = 4.4 px, 0.44% of the width, on each side.
  const times = every(50);
  const [a, b] = [7, 8].map((seed) => { const r = scatter(seed); const l = times.map(() => 0.5 * r()); return (t: number): Cam => ({ f: 500, pan: l[Math.round(t / 50)] }); });
  const [R, same] = [clip(a, TRIO, { times }), clip(b, TRIO, { times })];
  assert.equal((await go(R, same, THREE)).verdict, "pass");
  const lost = Object.keys(TRIO).reduce((e, id) => without(e, id, (t) => t > 800), same);
  const unseen = await go(R, lost, THREE);
  assert.equal(unseen.verdict, "unknown");
  assert.match(check(unseen, "fixed-near")!.detail, /24 of 41 moments could not be compared/);
  // 6 degrees at one moment: about 5% of the width. Two such shakes are 2% apart once in a hundred clips.
  const jump = await go(R, clip((t) => ({ f: 500, pan: b(t).pan! + (t === 1000 ? 6 : 0) }), TRIO, { times }), THREE);
  assert.equal(jump.verdict, "fail");
  assert.match(jump.causes[0].what, / at 1000 ms/);
  // The reference looks away; the current state is lost at the same time. That is not the same as looking away.
  const away = (t: number): Cam => ({ f: 500, pan: t < 1000 ? 0 : 70 });
  const outside = (e: any, state?: string) => Object.keys(TRIO).reduce((x, id) => without(x, id, (t) => t >= 1000, state), e);
  const shot = clip(away, TRIO, { times });
  assert.equal((await go(outside(shot, "outside"), outside(shot, "outside"), THREE)).verdict, "pass");
  assert.equal((await go(outside(shot, "outside"), outside(shot, "lost"), THREE)).verdict, "unknown");
});

test("camera: a camera turned within its tolerance is not called a cropped picture", async () => {
  // f = 4290: 8 degrees high. A turn of 0.45 degrees shifts the middle by 4290 * tan 0.45 = 33.7 px, 3.4% of the width.
  const w: World = { near: [0.1, 0.05, 20], far: [-0.4, 0.2, 60], post: [0.3, -0.2, 40] };
  const side = (pan: number) => withPicture(rig(() => ({ f: 4290, pan }), w), clip(() => ({ f: 4290, pan }), w));
  const turned = await go(side(0), side(0.45), THREE);
  assert.equal(turned.verdict, "fail");
  assert.equal(turned.causes.length, 1);
  assert.match(turned.causes[0].what, /camera is turned 0\.45 degrees/);
  near(Math.abs(check(turned, "fixed-near")!.q.delta), 3.37, 0.02);
  // The same pictures with the camera data of the reference: now only the finished picture can be shifted.
  const cropped = await go(side(0), { ...side(0), tracks: side(0.45).tracks }, THREE);
  assert.match(cropped.causes[0].what, /finished picture is shifted: everything sits 3\.3\d% right/);
});

test("camera: when only the turn or only the zoom is late, the rest is not blamed", async () => {
  const times = every(50);
  const cam = (pan: number, zoom: number) => (t: number): Cam => ({ f: 500 + 150 * ease(t, 400 + zoom, 1400 + zoom), pan: 10 * ease(t, 400 + pan, 1400 + pan) });
  const [turn, zoom] = [await go(full(cam(0, 0), times), full(cam(200, 0), times), THREE), await go(full(cam(0, 0), times), full(cam(0, 200), times), THREE)];
  assert.match(turn.causes[0].what, /turn of the camera comes 200 ms too late, not the whole camera/);
  assert.match(zoom.causes[0].what, /zoom comes 200 ms too late/);
  for (const r of [turn, zoom]) {
    assert.equal(r.causes.length, 1, causes(r));
    assert.equal(r.causes[0].basis, "measured");
    assert.deepEqual(r.causes[0].change, { control: "start", from: 200, to: 0, unit: "ms" });
  }
  assert.equal(verdict(turn, "camera-lens"), "pass");
  assert.equal(verdict(zoom, "camera-turn"), "pass");
});

test("camera: on an even pan, a steady turn and a delay stay both open", async () => {
  // 10 degrees a second, 3 degrees behind: the same as 300 ms late.
  const [ref, cur] = [0, 3].map((back) => (t: number): Cam => ({ f: 500, pan: t / 100 - back }));
  const data = await go(full(ref, every(50)), full(cur, every(50)), THREE);
  assert.match(data.causes[0].what, /turned 3 degrees away/);
  assert.match(says(data.causes[0]), /300 ms too late/);
  const seen = await go(clip(ref, TRIO, { times: every(50) }), clip(cur, TRIO, { times: every(50) }), THREE);
  assert.match(says(seen.causes[0]), /300 ms too late.*off all the time/);
  for (const r of [data, seen]) {
    assert.equal(r.causes[0].basis, "possible");
    assert.equal(r.causes[0].change, undefined);
  }
});

test("camera: another frame rate is neither a shake nor an offset of the camera", async () => {
  // It swings 2.5 times a second by 0.6 degrees, 0.5% of the width.
  const swing = (t: number): Cam => ({ f: 500, pan: 0.6 * Math.sin((t / 400) * 2 * Math.PI) });
  for (const [a, b] of [[1000 / 60, 1000 / 24], [1000 / 24, 1000 / 60]]) {
    const r = await go(clip(swing, TRIO, { times: every(a) }), clip(swing, TRIO, { times: every(b) }), THREE);
    assert.equal(r.verdict, "pass", r.headline);
  }
  // A slow dolly of 0.5 m. Read between two samples at 12 a second, the place is off by up to 5 mm: far below
  // 1% of the picture (0.01 * 7 m * 1000 / 500 = 0.14 m), but as much as 1% of the camera's own way.
  const dolly = (t: number): Cam => ({ f: 500, x: 0.5 * ease(t, 300, 900) });
  const r = await go(full(dolly, every(1000 / 60)), full(dolly, every(1000 / 12)), { ...THREE, verify: VERIFY });
  assert.equal(r.verdict, "pass", r.headline);
  near(r.data.toleranceUnits as number, 0.15, 0.03);
});

test("camera: scatter of the followed points does not make a right camera guilty", async () => {
  // 1.5 px of 1000 on every place, while only the subject stands elsewhere: 0.5 at a distance of 6 is 500 / 12 = 42 px.
  for (const seed of [21, 22, 23]) {
    const r = scatter(seed);
    const rough = (e: any) => mapPlaces(e, ([x, y]) => [x + 1.5 * r(), y + 1.5 * r()]);
    const S: World = { ...TRIO, hero: HERO };
    const moved: World = { ...S, hero: (t) => [HERO(t)[0] + 0.5, HERO(t)[1], HERO(t)[2]] };
    const out = await go(rough(clip(PANNING, S)), rough(clip(PANNING, moved, { times: every(1000 / 24, 1000) })), { subject: "hero", ...THREE });
    assert.equal(out.causes.length, 1, causes(out));
    assert.match(out.causes[0].what, /The subject moved, not the camera: it sits 4\.\d+% right/);
  }
});

test("camera: contradictory camera data do not take back what the picture proves", async () => {
  // The camera turns by 8 degrees at a cut. The current state has neither the cut nor the turn, and is enlarged 1.25 times.
  const times = every(50);
  const cut = { ...full((t) => ({ f: 500, pan: t < 1000 ? 0 : 8 }), times), cuts: [1000] };
  const still = full(STILL, times);
  const big = { ...still, tracks: still.tracks.map((t: any) => (t.space === "world" ? t : mapPlaces({ tracks: [t] }, ([x, y]) => [W / 2 + (x - W / 2) * 1.25, H / 2 + (y - H / 2) * 1.25]).tracks[0])) };
  const r = await go(cut, big, { ...THREE, verify: VERIFY });
  assert.equal(verdict(r, "camera-data-current"), "unknown");
  assert.equal(verdict(r, "fixed-near"), "fail");
  assert.equal(r.verdict, "fail");
  assert.match(r.causes[0].what, /cut at 1000 ms is missing/);
  assert.match(r.causes[1].what, /cropped and enlarged: everything is 1\.25 times/);
  assert.equal(r.causes[1].basis, "likely", "the camera data may be those of another picture");
  assert.equal(r.causes.length, 2);
});

test("camera: \"the whole time\" is only said of an offset that is there the whole time", async () => {
  // Near: 5 away, so 1% of the picture is 0.01 * 5 * 1000 / 500 = 0.1.
  const w: World = { near: NEAR };
  const late = await go(rig(STILL, w), rig((t) => ({ f: 500, x: t < 900 ? 0.02 : 0.12 }), w));
  assert.match(late.causes[0].what, /0\.12 m away from its place at 9\d0 ms\.$/);
  // An orthographic camera 0.5 to the right and 4 forward, while it turns: going forward changes nothing in its picture.
  const flat = (right: number, on: number) => { const e = rig((t) => ({ f: 500, pan: t / 25 }), {}); for (const s of e.camera.samples) { const p = (s.t / 25) * RAD; Object.assign(s, { fov: undefined, unitsHigh: 10, position: [right * Math.cos(p) - on * Math.sin(p), 0, 0 - right * Math.sin(p) - on * Math.cos(p)] }); } e.camera.projection = "orthographic"; return JSON.parse(JSON.stringify(e)); };
  const off = await go(flat(0, 0), flat(0.5, 4));
  assert.match(off.causes[0].what, /0\.5 m away from its place, the whole time: 0\.5 m right, as the camera sees it\.$/);
  assert.equal((await go(flat(0, 0), flat(0, 4))).verdict, "pass");
});

test("camera: four times the points do not take three times as long", async () => {
  // Every point shows the same movement. 12 points at 3500 moments once took 11 seconds. Two times are compared,
  // because a limit in seconds would only measure how busy the machine is.
  const cam = (off: number) => (t: number): Cam => ({ f: 500 + 40 * off, x: Math.sin(t / 3000) + off, pan: 5 * Math.sin(t / 1700) });
  const times = every(1000 / 60, 10000);
  const run = async (n: number) => {
    const w: World = Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, [(i % 4) - 1.5, (i % 3) - 1, 5 + i] as V3]));
    const start = performance.now();
    assert.equal((await go(rig(cam(0), w, { times }), rig(cam(0.4), w, { times }), { fixed: Object.keys(w) })).verdict, "fail");
    return performance.now() - start;
  };
  await run(3);
  // The quickest of each counts, taken in turns: a busy moment can slow down either.
  const [few, many]: number[][] = [[], []];
  for (let i = 0; i < 2 || (i < 6 && Math.min(...many) >= 2 * Math.min(...few)); i++) {
    few.push(await run(3));
    many.push(await run(12));
  }
  assert.ok(Math.min(...many) < 2 * Math.min(...few), `${many} ms, ${few} ms`);
});
