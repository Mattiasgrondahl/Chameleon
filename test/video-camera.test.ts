// The movement of the whole picture against movements known from the code.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cameraOf, CameraTracker, CAMERA_WIDTH, type CameraAnswer } from "../src/video/camera.js";
import { FAMILIES } from "../src/video/easing.js";
import { inBox, noise, painted, rate, type Paint } from "./video-fixtures.js";

const SIZE = { width: 480, height: 270 };
/** Smooth structure at two scales: like a wall, not like a chequerboard. */
const exact = (x: number, y: number) => {
  const at = (cell: number, o: number) => { const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)]; const [u, v] = [x / cell - i, y / cell - j]; const n = (a: number, b: number) => noise((i + a) * 8 + o, (j + b) * 8, 8); return (n(0, 0) * (1 - u) + n(1, 0) * u) * (1 - v) + (n(0, 1) * (1 - u) + n(1, 1) * u) * v; };
  const g = 30 + 130 * at(18, 0) + 70 * at(47, 4000);
  return g;
};
/** The same from a table with one value a px, so that painting takes less time than measuring. */
const [TW, TH] = [6400, 1500];
const table = new Float32Array(TW * TH).fill(-1);
const cell = (i: number, j: number) => { const k = (j + 200) * TW + i + 300; return table[k] >= 0 ? table[k] : (table[k] = exact(i, j)); };
const wall = (x: number, y: number) => {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j];
  const g = (cell(i, j) * (1 - u) + cell(i + 1, j) * u) * (1 - v) + (cell(i, j + 1) * (1 - u) + cell(i + 1, j + 1) * u) * v;
  return [g, g, 0.9 * g] as const;
};
async function run(times: number[], paint: Paint): Promise<CameraAnswer> {
  const c = new CameraTracker();
  for await (const p of painted(times, paint, SIZE).every(0, 1e6, 1000, { width: CAMERA_WIDTH })) c.feed(p);
  return cameraOf(c, SIZE);
}
const clamp = (v: number) => Math.min(1, Math.max(0, v));

test("a picture that stands still has a still camera", async () => {
  const a = await run(rate(20, 1000), wall);
  assert.equal(a.verdict, "still");
  assert.equal(a.known, 1);
});

test("a pan has its distance, its direction and its easing", async () => {
  const f = FAMILIES.find((x) => x.id === "cubic-in-out")!.f;
  const a = await run(rate(30, 1600), (x, y, t) => wall(x + 150 * f(clamp((t - 300) / 900)), y));
  assert.equal(a.shifts.length, 1, JSON.stringify(a.shifts));
  const [m] = a.shifts;
  assert.ok(Math.abs(m.distancePx - 150) < 3 && m.directionDeg === 270, JSON.stringify(m));
  assert.equal(m.easing.direction, "in-out");
  assert.deepEqual([a.zooms.length, a.shakes.length, a.turns.length], [0, 0, 0]);
});

test("a zoom is a zoom and not a pan", async () => {
  const z = (t: number) => 1 + 0.5 * clamp((t - 200) / 1000);
  const a = await run(rate(30, 1500), (x, y, t) => wall((x - 240) / z(t) + 240, (y - 135) / z(t) + 135));
  assert.equal(a.zooms.length, 1, JSON.stringify(a.zooms));
  assert.ok(Math.abs(a.zooms[0].to - 1.5) < 0.02 && Math.abs(a.zooms[0].startMs - 200) < 70, JSON.stringify(a.zooms[0]));
  assert.equal(a.shifts.length, 0, JSON.stringify(a.shifts));
});

test("a turn is measured in degrees", async () => {
  const r = (t: number) => (0.2 * clamp((t - 200) / 800));
  const a = await run(rate(30, 1300), (x, y, t) => { const [c, s, u, v] = [Math.cos(r(t)), Math.sin(r(t)), x - 240, y - 135]; return wall(c * u + s * v + 240, -s * u + c * v + 135); });
  assert.equal(a.turns.length, 1);
  assert.ok(Math.abs(a.turns[0].degrees - 11.46) < 0.4, String(a.turns[0].degrees));
});

test("a shake is a shake, with its strength, and not many pans", async () => {
  const s = (t: number) => (t > 500 && t < 1100 ? 9 * Math.exp(-(t - 500) / 400) * Math.sin(((t - 500) / 1000) * 2 * Math.PI * 8) : 0);
  const a = await run(rate(60, 1600), (x, y, t) => wall(x + s(t), y));
  assert.equal(a.shakes.length, 1, JSON.stringify(a));
  assert.ok(a.shakes[0].amplitudePx > 3 && a.shakes[0].amplitudePx < 12 && Math.abs(a.shakes[0].perSecond - 8) < 2, JSON.stringify(a.shakes));
  assert.equal(a.shifts.length, 0, JSON.stringify(a.shifts));
});

test("a thing that crosses the picture is not the camera", async () => {
  const a = await run(rate(30, 1200), (x, y, t) => (inBox(x, y, 60 + 0.2 * t, 80, 110, 90) ? wall(x + 900 - 0.2 * t, y + 900) : wall(x, y)));
  assert.equal(a.verdict, "still", JSON.stringify(a.shifts));
  assert.ok(a.foreground, "but it is seen that something moves another way");
});

test("without structure the answer is unknown, and a cut is not a movement", async () => {
  assert.equal((await run(rate(20, 600), () => [90, 90, 90])).verdict, "unknown");
  const a = await run(rate(30, 1500), (x, y, t) => (t < 700 ? wall(x, y) : wall(x + 5000, y + 900)));
  assert.equal(a.cuts.length, 1);
  assert.equal(a.shifts.length, 0, JSON.stringify(a.shifts));
});

test("a very slow pan and a very slow zoom are not standing still", async () => {
  const pan = await run(rate(20, 2400), (x, y, t) => wall(x + (54 * t) / 2400, y));
  assert.equal(pan.verdict, "moves");
  const px = pan.shifts.reduce((s, m) => s + m.distancePx, 0) + (pan.drift?.px ?? 0);
  assert.ok(Math.abs(px - 54) < 5, `${px} px`);
  const zoom = await run(rate(20, 3000), (x, y, t) => { const k = 1 + (0.03 * t) / 3000; return wall(240 + (x - 240) / k, 135 + (y - 135) / k); });
  assert.equal(zoom.verdict, "moves");
  assert.ok(Math.abs(zoom.zooms.reduce((s, z) => s * z.to, zoom.drift?.zoom ?? 1) - 1.03) < 0.006, JSON.stringify([zoom.zooms, zoom.drift]));
});

test("a flash that covers the picture is no cut, and neither is what comes after it", async () => {
  const a = await run(rate(30, 1500), (x, y, t) => { const k = t < 500 ? 0 : Math.max(0, 1 - (t - 500) / 300); const b = wall(x, y); return [b[0] + k * (255 - b[0]), b[1] + k * (255 - b[1]), b[2] + k * (250 - b[2])]; });
  assert.deepEqual([a.verdict, a.cuts, a.foreground], ["still", [], undefined], JSON.stringify(a.unknown));
});

test("a picture that is new in every frame is too fast to follow, and not a row of cuts", async () => {
  const a = await run(rate(30, 1200), (x, y, t) => { const n = Math.round(Math.min(300, Math.max(0, t - 400)) / 33.3); return wall(x + 370 * n, y); });
  assert.deepEqual(a.cuts, []);
  assert.ok(a.verdict === "unknown" && a.unknown.some((u) => u.tooFast), JSON.stringify(a.unknown));
});

test("grain is neither a movement nor something in front", async () => {
  const a = await run(rate(30, 1000), (x, y, t) => { const b = wall(x, y); const g = 24 * (noise(x + 7 * t, y + 3 * t, 1) - 0.5); return [b[0] + g, b[1] + g, b[2] + g]; });
  assert.deepEqual([a.verdict, a.foreground, a.cuts, a.shakes], ["still", undefined, [], []]);
});

test("a shake that fades is followed until it is lost, and the time in which it halves is right", async () => {
  // Half as strong after 170 ms.
  const s = (t: number) => (t > 400 ? 14 * Math.exp((-(t - 400) * Math.LN2) / 170) * Math.sin(((t - 400) / 1000) * 2 * Math.PI * 7) : 0);
  const [q, ...more] = (await run(rate(60, 1800), (x, y, t) => wall(x + s(t), y))).shakes;
  assert.equal(more.length, 0);
  assert.ok(Math.abs(q.halfAfterMs! - 170) < 40, JSON.stringify(q));
  assert.ok(q.endMs > 850 && q.endMs < 1300, JSON.stringify(q));
});

test("a pan past near and far things has no zoom and no turn of its own", async () => {
  const f = FAMILIES.find((x) => x.id === "cubic-in-out")!.f;
  // The lower the place in the picture, the nearer it is, and the further it moves.
  const a = await run(rate(30, 1600), (x, y, t) => wall(x + (100 + 16 * (y / 270 - 0.5)) * f(clamp((t - 300) / 900)), y));
  assert.equal(a.shifts.length, 1, JSON.stringify(a.shifts));
  assert.ok(Math.abs(a.shifts[0].distancePx - 100) < 5, String(a.shifts[0].distancePx));
  assert.deepEqual([a.zooms.length, a.turns.length, a.drift], [0, 0, undefined]);
});

/** Zoom and turn about a point. */
const about = (x: number, y: number, zoom: number, turn: number, px = 240, py = 135) => { const [c, s, u, v] = [Math.cos(turn) / zoom, Math.sin(turn) / zoom, x - px, y - py]; return [c * u + s * v + px, -s * u + c * v + py] as const; };
const cubic = FAMILIES.find((x) => x.id === "cubic-in-out")!.f;

test("a zoom or a turn after a pan is no second shift, also in another scene after a cut", async () => {
  const pan = (t: number) => 100 * cubic(clamp((t - 200) / 600));
  for (const [zoom, turn, cut] of [[1.4, 0, 0], [1, 0.3, 0], [1.4, 0, 700]] as const) {
    const a = await run(rate(30, 2100), (x, y, t) => {
      const k = cubic(clamp((t - 1200) / 600));
      const [u, v] = about(x, y, 1 + (zoom - 1) * k, turn * k);
      return wall(u + pan(t) + (cut && t > 1000 ? cut : 0), v);
    });
    assert.equal(a.shifts.length, 1, JSON.stringify(a.shifts));
    assert.ok(Math.abs(a.shifts[0].distancePx - 100) < 3, JSON.stringify(a.shifts[0]));
    assert.equal(a.zooms.length + a.turns.length, 1);
    assert.equal(a.cuts.length, cut ? 1 : 0);
  }
});

test("a zoom towards one side keeps the shift of the middle that it has", async () => {
  const a = await run(rate(30, 1500), (x, y, t) => wall(...about(x, y, 1 + 0.4 * cubic(clamp((t - 300) / 800)), 0, 80)));
  assert.equal(a.zooms.length, 1);
  // The middle of the picture is 160 px from the point that stays.
  assert.ok(a.shifts.length === 1 && Math.abs(a.shifts[0].distancePx - 64) < 4, JSON.stringify(a.shifts));
});

test("a slow zoom through the whole clip has its curve", async () => {
  const a = await run(rate(30, 3000), (x, y, t) => wall(...about(x, y, 1 + 0.12 * (t / 3000), 0)));
  assert.equal(a.zooms[0]?.easing.best?.id, "linear", JSON.stringify(a.zooms));
});

test("the corners of a pan are no shake, and a shake inside or before a pan has its own time and rate", async () => {
  const pan = (from: number, ms: number, px: number) => (t: number) => px * clamp((t - from) / ms);
  const shake = (from: number, to: number) => (t: number) => (t > from && t < to ? 9 * Math.sin(((t - from) * 8 * 2 * Math.PI) / 1000) : 0);
  const none = await run(rate(30, 1500), (x, y, t) => wall(x + pan(300, 700, 120)(t), y));
  assert.deepEqual([none.shakes.length, none.shifts.length], [0, 1], JSON.stringify(none.shakes));
  for (const [from, ms, s0, s1] of [[300, 1500, 700, 1200], [1500, 700, 300, 800]]) {
    const a = await run(rate(30, 2500), (x, y, t) => wall(x + pan(from, ms, 130)(t), y + shake(s0, s1)(t)));
    const told = JSON.stringify([a.shakes, a.shifts.map((m) => [m.startMs, m.durationMs, m.distancePx, m.easing.best?.id])]);
    assert.equal(a.shakes.length, 1, told);
    assert.ok(Math.abs(a.shakes[0].startMs - s0) <= 80 && Math.abs(a.shakes[0].endMs - s1) <= 80 && Math.abs(a.shakes[0].perSecond - 8) < 1, told);
    assert.equal(a.shifts.length, 1, told);
    assert.ok(Math.abs(a.shifts[0].distancePx - 130) < 4 && Math.abs(a.shifts[0].durationMs - ms) <= 80, told);
  }
});

test("rows of details that look alike are neither lost nor taken for something in front", async () => {
  // Posts and windows every 24 px on a wall that is not quite even.
  const rows: Paint = (x, y) => { const [g] = wall(x, y); const w = ((x % 24) + 24) % 24 < 12 && ((y % 24) + 24) % 24 < 14 ? 90 : 0; const v = 0.35 * g + w + 30; return [v, v, v]; };
  const a = await run(rate(30, 1700), (x, y, t) => rows(x + 110 * clamp((t - 300) / 1000), y + 60 * clamp((t - 300) / 1000), t));
  assert.equal(a.verdict, "moves", a.why);
  assert.equal(a.foreground, undefined, JSON.stringify(a.foreground));
  assert.ok(a.shifts.length === 1 && Math.abs(a.shifts[0].distancePx - Math.hypot(110, 60)) < 4, JSON.stringify(a.shifts));
});

test("a pan too fast to follow is said to be that and is no cut, and a cut inside a pan is one", async () => {
  const whip = await run(rate(30, 1500), (x, y, t) => wall(x + 1100 * cubic(clamp((t - 600) / 230)), y));
  assert.deepEqual([whip.verdict, whip.cuts], ["unknown", []], JSON.stringify(whip.shifts));
  assert.match(whip.why ?? "", /too fast/);
  const a = await run(rate(30, 1800), (x, y, t) => wall(x + 0.2 * clamp((t - 300) / 1200) * 1200 + (t > 890 ? 1500 : 0), y));
  assert.deepEqual(a.cuts.map(Math.round), [900]);
  // Both parts end at the cut and not at the end of the clip.
  assert.deepEqual(a.shifts.map((m) => [m.cut?.start, m.cut?.end]), [[undefined, "hidden"], ["hidden", undefined]]);
});

test("a soft wall is followed too, also when it is dim", async () => {
  const soft = (x: number, y: number) => { const v = 90 + (wall(x, y)[0] - 130) * 0.22; return [v, v, v] as const; };
  const z = (t: number) => 1 + 0.6 * clamp((t - 300) / 1200);
  const a = await run(rate(30, 1800), (x, y, t) => soft((x - 240) / z(t) + 240, (y - 135) / z(t) + 135));
  assert.equal(a.verdict, "moves", a.why);
  assert.ok(Math.abs(a.zooms[0].to - 1.6) < 0.03, JSON.stringify(a.zooms));
});

test("what was measured in one scene is kept when the next has nothing to follow, and the reason is the true one", async () => {
  const a = await run(rate(30, 3000), (x, y, t) => (t < 1500 ? wall(x + 120 * clamp((t - 300) / 800), y) : [20 + x / 12, 24, 40]));
  assert.equal(a.verdict, "unknown");
  assert.match(a.why!, /too little structure/);
  assert.match(a.why!, /other scenes/);
  assert.ok(a.shifts.length === 1 && Math.abs(a.shifts[0].distancePx - 120) < 4, JSON.stringify(a.shifts));
});

test("a page that turns dark is no cut for the camera", async () => {
  const a = await run(rate(30, 1600), (x, y, t) => { const [v] = wall(x, y); return t < 800 ? [v, v, v] : [250 - v, 250 - v, 250 - v]; });
  assert.deepEqual(a.cuts, []);
  assert.notEqual(a.verdict, "moves");
});

test("a slow zoom with a shift over leaves that look alike has nothing in front, and a post that passes is in front", async () => {
  const trees = (x: number, y: number) => { const v = 40 + 90 * noise(x, y, 7) + 60 * Math.max(0, Math.sin(x / 11)); return [v * 0.7, v, v * 0.5] as const; };
  const z = (t: number) => 1 + 0.35 * clamp((t - 300) / 1800);
  const still = await run(rate(30, 2400), (x, y, t) => trees((x - 240) / z(t) + 240 - 80 * clamp((t - 300) / 1800), (y - 135) / z(t) + 135));
  assert.equal(still.verdict, "moves", still.why);
  assert.equal(still.foreground, undefined);
  const post = await run(rate(30, 1600), (x, y, t) => { const p = 330 - 0.16 * t; return x > p && x < p + 90 && y > 30 ? wall(x - p + 900, y + 400) : wall(x + 0.05 * t, y); });
  assert.ok(post.foreground, post.why ?? post.verdict);
});

test("two frames of a pan that cannot be followed do not lose the pan, when it goes on as before", async () => {
  const go = (t: number) => 0.12 * (Math.min(1600, Math.max(400, t)) - 400);
  // Something without any detail is in front for two frames, and the picture behind it goes on.
  const spoilt = (t: number) => t > 990 && t < 1040;
  const a = await run(rate(30, 2200), (x, y, t) => (spoilt(t) ? ((v) => [v, v, v] as const)(0.5 * wall(x + go(t), y)[0] + 40 + 40 * noise(x + 31 * t, y, 9)) : wall(x + go(t), y)));
  assert.equal(a.verdict, "moves", a.why);
  assert.equal(a.shifts.length, 1, JSON.stringify(a.shifts));
  assert.ok(Math.abs(a.shifts[0].distancePx - 144) < 8, JSON.stringify(a.shifts[0]));
  // The picture has jumped on in between: nobody saw how.
  const b = await run(rate(30, 2200), (x, y, t) => (spoilt(t) ? ((v) => [v, v, v] as const)(0.5 * wall(x + go(t), y)[0] + 40 + 40 * noise(x + 31 * t, y, 9)) : wall(x + go(t) + (t > 1040 ? 22 : 0), y)));
  assert.ok(b.verdict === "unknown" || !b.shifts.some((s) => Math.abs(s.distancePx - 144) < 8), JSON.stringify(b.shifts));
});
