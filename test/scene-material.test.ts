import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import type { SceneOutcome } from "../src/scene/common.js";
import { glossOf, inspectMaterial, materialSchema, repeatOf, turnBetween } from "../src/scene/material.js";
import { draw, sceneDir, type RGBA } from "./scene-fixtures.js";

type Lin = readonly [number, number, number];
/** Own sRGB coding, so that the test does not lean on the code it checks. */
const code = (l: number) => Math.round(255 * Math.min(1, Math.max(0, l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055)));
const paint = (c: Lin, k = 1): RGBA => [code(c[0] * k), code(c[1] * k), code(c[2] * k), 255];
type At = (x: number, y: number) => Lin;
const near = (a: number, b: number, tol: number, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} is not ${b} +- ${tol}`);
const check = (r: SceneOutcome, id: string) => r.checks.find((c) => c.id === id);
const whats = (r: SceneOutcome) => r.causes.map((c) => c.what);

/** A swatch of 256x256 px at (10, 10) and a white card at (280, 10), under one light level. */
const board = (at: At, light: Lin | number = 1, card: Lin | null = [0.8, 0.8, 0.8]) => draw(360, 280, (x, y) => {
  const l: Lin = typeof light === "number" ? [light, light, light] : light;
  const c: Lin = x > 10 && x < 266 && y > 10 && y < 266 ? at(x - 10, y - 10) : card && x > 280 && x < 350 && y > 10 && y < 80 ? card : [0.1, 0.1, 0.1];
  return paint([c[0] * l[0], c[1] * l[1], c[2] * l[2]]);
});
const SWATCH = { x: 10, y: 10, width: 256, height: 256 };
const CARD = { x: 285, y: 15, width: 60, height: 60 };
async function run(setups: { id?: string; light?: string; ref: Buffer; cur: Buffer; side?: object; refSide?: object; curSide?: object }[], spec: object = {}): Promise<SceneOutcome> {
  const s = await sceneDir();
  const list = [];
  for (const [i, o] of setups.entries()) {
    await s.put(`r${i}.png`, o.ref);
    await s.put(`c${i}.png`, o.cur);
    const side = o.side ?? { swatch: SWATCH, card: CARD };
    list.push({ id: o.id ?? `s${i}`, ...(o.light ? { light: o.light } : {}), reference: { image: `r${i}.png`, ...side, ...o.refSide }, current: { image: `c${i}.png`, ...side, ...o.curSide } });
  }
  const r = await inspectMaterial(s.ctx, materialSchema.parse({ version: 1, op: "material", display: "srgb", setups: list, ...spec }));
  for (const id of r.evidence) await stat(join(s.ctx.outDir, "evidence", `${id}.png`));
  assert.doesNotMatch(JSON.stringify(r), /Infinity|NaN|null/);
  return r;
}
const pair = (a: At, b: At, more: { la?: Lin | number; lb?: Lin | number; card?: null } = {}) => Promise.all([board(a, more.la ?? 1, more.card), board(b, more.lb ?? 1, more.card)]).then(([ref, cur]) => ({ ref, cur }));

const CREAM: Lin = [0.7, 0.6, 0.4];
const RED: Lin = [0.4, 0.05, 0.04];
const BLUE: Lin = [0.05, 0.12, 0.45];
const GREEN: Lin = [0.05, 0.3, 0.08];
const mod = (v: number, p: number) => ((v % p) + p) % p;
/** Stripes that follow each other along the direction `deg` (0: along x). */
const stripes = (period: number, o: { a?: Lin; b?: Lin; phase?: number; deg?: number; slope?: number } = {}): At => (x, y) => {
  const { a = CREAM, b = RED, phase = 0, deg = 0, slope = 0 } = o;
  const t = (deg * Math.PI) / 180;
  const c = mod(x * Math.cos(t) + y * Math.sin(t) - phase, period) < period / 2 ? a : b;
  const k = 1 + slope * (x / 256 - 0.5) + (slope / 2) * (y / 256 - 0.5);
  return [c[0] * k, c[1] * k, c[2] * k];
};
const flat = (c: Lin): At => () => c;

test("material: 32 px stripes where 16 are wanted need twice as many repeats", async () => {
  const r = await run([await pair(stripes(16), stripes(32))]);
  // 256 / 16 = 16 repeats, 256 / 32 = 8.
  near(check(r, "pattern-repeat")!.q!.reference, 16, 0.1);
  near(check(r, "pattern-repeat")!.q!.value, 32, 0.1);
  assert.match(check(r, "pattern-repeat")!.detail, /8(\.0\d)? against (16|15\.9\d) repeats over 256 px/);
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.deepEqual([r.causes[0].change!.from, Math.round(r.causes[0].change!.to * 10) / 10], [1, 2]);
  assert.match(r.causes[0].what, /too coarse/);
  assert.equal(check(r, "base-colour")!.verdict, "pass");
  // The other way round it is half.
  const back = await run([await pair(stripes(32), stripes(16))]);
  near(back.causes[0].change!.to, 0.5, 0.01);
  assert.match(back.causes[0].what, /too fine/);
  // Not a power of two, and other colours.
  const odd = await run([await pair(stripes(21, { a: BLUE, b: [0.6, 0.6, 0.6] }), stripes(28, { a: BLUE, b: [0.6, 0.6, 0.6] }))]);
  near(odd.causes[0].change!.to, 28 / 21, 0.02);
  assert.equal(odd.causes.length, 1);
});

test("material: identical swatches fit, whatever is on them", async () => {
  const grain: At = (x, y) => { const v = 0.3 + 0.1 * Math.sin(Math.floor(x) * 12.9898 + Math.floor(y) * 78.233 + Math.floor(x) * Math.floor(y)); return [v, v * 0.8, v * 0.5]; };
  const checker: At = (x, y) => ((Math.floor(x / 12) + Math.floor(y / 12)) % 2 ? GREEN : CREAM);
  for (const at of [flat(BLUE), stripes(16), stripes(24, { deg: 30 }), checker, grain, stripes(16, { slope: 0.6 })]) {
    const p = await pair(at, at);
    const r = await run([p]);
    assert.equal(r.verdict, "pass", JSON.stringify(r.checks));
    assert.deepEqual([r.causes, r.missing], [[], []]);
  }
});

test("material: shading across the swatch does not hide or fake a period", async () => {
  // The light falls off to a half across the swatch.
  const r = await run([await pair(stripes(16), stripes(32, { slope: 0.66 }))]);
  near(r.causes[0].change!.to, 2, 0.03);
  const only = await run([await pair(stripes(16), stripes(16, { slope: 0.5 }))]);
  assert.equal(check(only, "pattern-repeat")!.verdict, "pass");
  // A slope alone is no pattern.
  const slope = await run([await pair(flat(BLUE), (x) => [0.05 * (0.8 + (0.4 * x) / 256), 0.12 * (0.8 + (0.4 * x) / 256), 0.45 * (0.8 + (0.4 * x) / 256)])]);
  assert.ok(!slope.causes.some((c) => /pattern/.test(c.what)), JSON.stringify(slope.causes));
});

test("material: a shifted pattern is only shifted", async () => {
  const r = await run([await pair(stripes(16), stripes(16, { phase: 5 }))]);
  assert.equal(check(r, "pattern-repeat")!.verdict, "pass");
  assert.equal(check(r, "pattern-offset")!.verdict, "fail");
  near(check(r, "pattern-offset")!.q!.value, 5, 0.3);
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /only shifted, by (4\.[789]|5)/);
  assert.equal(r.causes[0].change, undefined);
  // Down the other axis, and the other way.
  const down = await run([await pair(stripes(40, { deg: 90, a: GREEN }), stripes(40, { deg: 90, a: GREEN, phase: -10 }))]);
  near(check(down, "pattern-offset")!.q!.value, -10, 0.5);
  assert.match(check(down, "pattern-offset")!.detail, /higher/);
});

test("material: turned by 90 degrees is a direction, found before the spacing", async () => {
  const r = await run([await pair(stripes(16), stripes(16, { deg: 90 }))]);
  assert.equal(check(r, "pattern-direction")!.verdict, "fail");
  assert.equal(check(r, "pattern-repeat")!.verdict, "pass");
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /turned by 90 degrees/);
  // Bricks of 32x16 px and of 16x32 px have no single direction. The two spacings swap.
  const tiles = (w: number, h: number): At => (x, y) => (mod(x, w) < 3 || mod(y, h) < 3 ? CREAM : RED);
  const bricks = await run([await pair(tiles(32, 20), tiles(20, 32))]);
  assert.match(bricks.causes[0].what, /turned by 90/);
  assert.equal(bricks.causes.length, 1);
  // Turned and too coarse are two mistakes.
  const both = await run([await pair(stripes(16), stripes(32, { deg: 90 }))]);
  assert.equal(both.causes.length, 2);
  assert.match(both.causes[0].what, /turned by 90/);
  near(both.causes[1].change!.to, 2, 0.02);
});

test("material: other angles are given roughly, and the spacing across the stripes stays right", async () => {
  const r = await run([await pair(stripes(20, { deg: 10 }), stripes(20, { deg: 40 }))]);
  near(check(r, "pattern-direction")!.q!.delta, 30, 3);
  assert.equal(check(r, "pattern-repeat")!.verdict, "pass", check(r, "pattern-repeat")!.detail);
  assert.match(r.causes[0].what, /turned by about (2[789]|3[0123]) degrees clockwise/);
  assert.deepEqual([turnBetween(85, -85), turnBetween(-85, 85), turnBetween(90, 0), turnBetween(0, 0)], [-10, 10, 90, 0]);
});

test("material: tiles stretched along one side say so", async () => {
  const tiles = (w: number, h: number): At => (x, y) => (mod(x, w) < 4 || mod(y, h) < 4 ? CREAM : BLUE);
  const r = await run([await pair(tiles(24, 24), tiles(48, 24))]);
  assert.match(r.causes[0].what, /sideways is too coarse/);
  near(r.causes[0].change!.to, 2, 0.02);
  assert.ok(r.causes[0].or!.some((x) => /stretched/.test(x)));
});

test("material: alternating colours keep both readings", async () => {
  // Red, cream, blue, cream: 16 px from stripe to stripe, 32 px until the colours come back.
  const four = (p: number): At => (x) => [RED, CREAM, BLUE, CREAM][Math.floor(mod(x, p) / (p / 4))];
  const r = await run([await pair(four(32), four(64))]);
  near(check(r, "pattern-repeat")!.q!.reference, 32, 0.2);
  near(r.causes[0].change!.to, 2, 0.02);
  // Every second stripe lost its colour: the spacing of the stripes is right, their colours are not.
  const lost = await run([await pair(four(32), stripes(16, { a: RED, b: CREAM }))]);
  assert.equal(lost.verdict, "fail");
  assert.equal(lost.causes.length, 1, JSON.stringify(whats(lost)));
  assert.match(lost.causes[0].what, /right spacing, but the full repeat with all its colours is 16 px, reference 32/);
  assert.equal(lost.causes[0].basis, "possible");
});

test("material: stripes of another width at the same spacing are not a scale", async () => {
  // Red takes 8 of 20 px, then 3 of 20.
  const bars = (w: number, p = 20): At => (x) => (mod(x, p) < w ? RED : CREAM);
  const r = await run([await pair(bars(8), bars(3))]);
  assert.equal(check(r, "pattern-repeat")!.verdict, "pass");
  near(check(r, "pattern-share")!.q!.reference, 0.4, 0.001);
  near(check(r, "pattern-share")!.q!.value, 0.15, 0.001);
  assert.equal(r.causes.filter((c) => /too narrow/.test(c.what)).length, 1);
  assert.ok(!r.causes.some((c) => c.change));
});

test("material: a flat swatch has no period, and one pattern too few or too many is said", async () => {
  const none = await run([await pair(flat(BLUE), flat(BLUE))]);
  assert.equal(check(none, "pattern-repeat"), undefined);
  const gone = await run([await pair(stripes(16), flat(CREAM))]);
  assert.equal(gone.verdict, "fail");
  assert.match(gone.causes[0].what, /pattern is missing/);
  const extra = await run([await pair(flat(CREAM), stripes(16))]);
  assert.match(extra.causes[0].what, /does not have/);
  // Two and a half repeats are not enough to call it a period.
  const few = await run([await pair(stripes(16), stripes(102))]);
  assert.equal(check(few, "pattern-repeat")!.verdict, "unknown");
  assert.ok(!few.causes.some((c) => c.change));
});

test("material: a covered piece of the swatch does not change the answer, and a covered swatch gives none", async () => {
  const cover = (at: At, on: (x: number, y: number) => boolean): At => (x, y) => (on(x, y) ? [0.02, 0.02, 0.02] : at(x, y));
  const corner = (x: number, y: number) => x > 150 && y > 160;
  const r = await run([await pair(stripes(16), cover(stripes(16), corner))]);
  assert.equal(check(r, "pattern-repeat")!.verdict, "pass");
  assert.ok(!r.causes.length, JSON.stringify(r.causes));
  assert.equal(check(r, "base-colour")!.verdict, "pass");
  const wrong = await run([await pair(stripes(16), cover(stripes(32), corner))]);
  near(wrong.causes[0].change!.to, 2, 0.03);
  // Declared as covered, the rest is measured.
  const told = await run([{ ...(await pair(stripes(16), cover(stripes(32), (x) => x < 110))), curSide: { covered: [{ x: 10, y: 10, width: 110, height: 256 }] } }]);
  near(told.causes[0].change!.to, 2, 0.03);
  // More than half of it: unknown until somebody says what covers it, then the open part answers.
  const wide = await pair(stripes(8), cover(stripes(16), (x) => x < 150));
  assert.equal(check(await run([wide]), "pattern-repeat")!.verdict, "unknown");
  near((await run([{ ...wide, curSide: { covered: [{ x: 10, y: 10, width: 150, height: 256 }] } }])).causes[0].change!.to, 2, 0.03);
  const most = await run([await pair(stripes(16), cover(stripes(16), (x) => x > 40))]);
  assert.notEqual(most.verdict, "pass");
  assert.equal(check(most, "pattern-repeat")!.verdict, "unknown");
  // An even swatch with a fifth covered still has its colour; hidden by half it has none.
  const paintOk = await run([await pair(flat(BLUE), cover(flat(BLUE), (x, y) => x > 120 && y > 160))]);
  assert.equal(check(paintOk, "base-colour")!.verdict, "pass");
  assert.match(paintOk.notes.join(" "), /covers about 2\d%/);
  const half = await run([await pair(flat(BLUE), (x, y) => (x + y < 230 ? BLUE : x > y ? [0.3, 0.3, 0.3] : [0.02, 0.02, 0.02]))]);
  assert.equal(check(half, "base-colour")!.verdict, "unknown");
});

test("material: base colour is held against the card, so light and paint come apart", async () => {
  // The scene lost half its light. The paint is right.
  const dim = await run([await pair(flat(BLUE), flat(BLUE), { lb: 0.5 })]);
  assert.equal(check(dim, "base-colour")!.verdict, "pass");
  assert.equal(dim.verdict, "fail");
  assert.equal(dim.causes.length, 1);
  assert.match(dim.causes[0].what, /card is (0.99 stops|1 stop) darker/);
  // Half the paint in full light looks the same on the swatch.
  const half: Lin = [0.025, 0.06, 0.225];
  const dark = await run([await pair(flat(BLUE), flat(half))]);
  assert.equal(dark.causes.length, 1);
  assert.match(dark.causes[0].what, /base colour is darker/);
  assert.equal(dark.causes[0].basis, "likely");
  // Without the card the two cannot be told apart.
  const open = await run([{ ...(await pair(flat(BLUE), flat(half), { card: null })), side: { swatch: SWATCH } }]);
  assert.equal(open.causes[0].basis, "possible");
  assert.ok(open.causes[0].or!.some((x) => /exposure/.test(x)));
  assert.match(open.missing.join(" "), /neutral card/);
  // A brighter light that hides darker paint: both stay visible.
  const hidden = await run([await pair(flat(BLUE), flat(half), { la: 0.5, lb: 1 })]);
  assert.equal(hidden.causes.length, 2);
  assert.match(hidden.causes[0].what, /base colour is darker/);
  assert.match(hidden.causes[1].what, /(0.99 stops|1 stop|1.01 stops) brighter/);
  // A warm lamp is not warm paint.
  const warm = await run([await pair(flat(CREAM), flat(CREAM), { lb: [1, 0.8, 0.5] })]);
  assert.equal(check(warm, "base-colour")!.verdict, "pass");
  assert.match(warm.causes[0].what, /warmer/);
});

test("material: an unlit picture settles the colour, and the ratio is linear", async () => {
  const p = await pair(flat([0.4, 0.2, 0.1]), flat([0.4, 0.1, 0.1]), { card: null });
  const r = await run([{ ...p, side: { swatch: SWATCH, unlit: true } }]);
  assert.equal(r.causes[0].basis, "measured");
  const [ratio] = (r.data.colours as { list: { ratioPerChannel: number[] }[] }).list.map((c) => c.ratioPerChannel);
  // 0.1 / 0.2 in linear light. The stored values 124 and 89 would say 0.72.
  near(ratio[0], 1, 0.02);
  near(ratio[1], 0.5, 0.02);
  assert.match(r.causes[0].what, /darker and (warmer|more magenta)/);
  await assert.rejects(run([{ ...p, side: { swatch: SWATCH }, curSide: { unlit: true } }]), /unlit picture with a lit one/);
});

test("material: a burnt out swatch or card gives no colour", async () => {
  const swatch = await run([await pair(flat([0.9, 0.9, 0.9]), flat([0.9, 0.9, 0.9]), { lb: 1.2 })]);
  assert.equal(check(swatch, "base-colour")!.verdict, "unknown");
  const card = await run([await pair(flat(BLUE), flat(BLUE), { lb: 1.5 })]);
  assert.equal(check(card, "s0-card")!.verdict, "unknown");
  assert.equal(check(card, "base-colour")!.verdict, "unknown");
  assert.equal(card.verdict, "unknown");
  assert.deepEqual(card.causes, []);
});

test("material: see-through pixels are not part of the surface", async () => {
  const s = await sceneDir();
  // Clear on the left, with black stored underneath. The paint on the right is the same.
  const make = (hole: boolean) => draw(200, 100, (x) => (hole && x < 80 ? [0, 0, 0, 0] : paint(GREEN)));
  await s.put("a.png", await make(false));
  await s.put("b.png", await make(true));
  const side = { unlit: true, swatch: { x: 0, y: 0, width: 200, height: 100 } };
  const r = await inspectMaterial(s.ctx, materialSchema.parse({ version: 1, op: "material", display: "srgb", setups: [{ id: "a", reference: { image: "a.png", ...side }, current: { image: "b.png", ...side } }] }));
  assert.equal(r.verdict, "pass", JSON.stringify(r.checks));
});

test("material: a wrong colour and a wrong period give both", async () => {
  const r = await run([await pair(stripes(16), stripes(32, { b: GREEN }))]);
  assert.equal(r.causes.length, 2, JSON.stringify(whats(r)));
  near(r.causes[0].change!.to, 2, 0.02);
  assert.match(r.causes[1].what, /The darker of its two colours is .*greener/);
  assert.match(r.headline, /too coarse.*Also/);
  // In half the light: three.
  const dim = await run([await pair(stripes(16), stripes(32, { b: GREEN }), { lb: 0.5 })]);
  assert.equal(dim.causes.length, 3);
});

test("material: calibrated pictures of other sizes compare in units", async () => {
  const s = await sceneDir();
  await s.put("a.png", await draw(200, 100, (x, y) => paint(stripes(20)(x, y))));
  await s.put("b.png", await draw(400, 200, (x, y) => paint(stripes(40)(x, y))));
  await s.put("c.png", await draw(400, 200, (x, y) => paint(stripes(20)(x, y))));
  const go = (b: string, ppu: boolean) => inspectMaterial(s.ctx, materialSchema.parse({ version: 1, op: "material", unit: "m", setups: [{ id: "plane", reference: { image: "a.png", unlit: true, swatch: { x: 0, y: 0, width: 200, height: 100 }, ...(ppu ? { pxPerUnit: 100 } : {}) }, current: { image: b, unlit: true, swatch: { x: 0, y: 0, width: 400, height: 200 }, ...(ppu ? { pxPerUnit: 200 } : {}) } }] }));
  for (const ppu of [true, false]) {
    assert.equal((await go("b.png", ppu)).verdict, "pass");
    const r = await go("c.png", ppu);
    near(r.causes[0].change!.to, 0.5, 0.01);
  }
  near(check(await go("c.png", true), "pattern-repeat")!.q!.reference, 0.2, 0.002);
  near(check(await go("c.png", true), "pattern-repeat")!.q!.value, 0.1, 0.002);
});

test("material: the repeat finder on plain numbers", () => {
  const n = 120;
  const row = (f: (x: number) => number) => ({ w: n, h: 4, f: 1, log: [0, 1, 2].map(() => Float32Array.from({ length: n * 4 }, (_, i) => f(i % n))), ok: new Uint8Array(n * 4).fill(1) });
  const wave = repeatOf(row((x) => Math.sin((2 * Math.PI * x) / 12.5)), "x");
  assert.equal(wave.kind, "regular");
  near(wave.period!, 12.5, 0.1);
  assert.equal(repeatOf(row((x) => Math.sin((2 * Math.PI * x) / 12.5)), "y").kind, "irregular", "four rows are too few to say anything");
  assert.equal(repeatOf(row(() => 0.5), "x").kind, "even");
  // A faint wave on a steep slope: without taking the slope away nothing comes back to itself.
  const steep = repeatOf(row((x) => (4 * x) / n - 3 * (x / n) ** 2 + 0.12 * Math.sin((2 * Math.PI * x) / 15)), "x");
  near(steep.period!, 15, 0.2);
  assert.deepEqual(steep.also, []);
  // One bump is not a repeat.
  assert.equal(repeatOf(row((x) => (Math.abs(x - 60) < 6 ? 1 : 0)), "x").kind, "irregular");
});

// ---- Finish

interface BallLook {
  n: number;
  spec?: number;
  coat?: Lin;
  /** Tilt of the light from the camera axis in degrees, and half the angle the lamp fills. */
  tilt?: number;
  turn?: number;
  size?: number;
}
/** Matte shading plus a highlight that falls off as cos^n of the angle to the half vector, for each point of a round lamp. */
function shadeBall({ n, spec = 0.35, coat = BLUE, tilt = 0, turn = 0, size = 0 }: BallLook) {
  const rad = Math.PI / 180;
  const points: { l: Lin; h: Lin }[] = [];
  for (let ring = 0; ring <= (size ? 6 : 0); ring++) for (let k = 0; k < (ring ? ring * 6 : 1); k++) {
    const [a, b] = [(size * ring * rad) / 6, (2 * Math.PI * k) / (ring * 6 || 1)];
    const local: Lin = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)];
    // Tilt towards +x, then turn around the camera axis.
    const [ct, st, cu, su] = [Math.cos(tilt * rad), Math.sin(tilt * rad), Math.cos(turn * rad), Math.sin(turn * rad)];
    const [x, z] = [local[0] * ct + local[2] * st, local[2] * ct - local[0] * st];
    const l: Lin = [x * cu - local[1] * su, x * su + local[1] * cu, z];
    const len = Math.hypot(l[0], l[1], l[2] + 1);
    points.push({ l, h: [l[0] / len, l[1] / len, (l[2] + 1) / len] });
  }
  const dot = (p: Lin, q: Lin) => Math.max(0, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]);
  return (u: number, v: number): Lin | undefined => {
    if (u * u + v * v >= 1) return undefined;
    const m: Lin = [u, v, Math.sqrt(1 - u * u - v * v)];
    let [d, s] = [0, 0];
    for (const p of points) (d += dot(m, p.l) / points.length), (s += dot(m, p.h) ** n / points.length);
    return [0, 1, 2].map((i) => coat[i] * (0.08 + 0.9 * d) + spec * s) as unknown as Lin;
  };
}
/** The tested ball, a control ball and a card in one picture. */
const balls = (main: BallLook, control: BallLook, light = 1) => {
  const [a, b] = [shadeBall(main), shadeBall(control)];
  return draw(420, 180, (x, y) => paint(a((x - 90) / 70, (y - 90) / 70) ?? b((x - 250) / 70, (y - 90) / 70) ?? (x > 340 && x < 410 && y < 70 ? [0.6, 0.6, 0.6] : [0.05, 0.05, 0.05]), light));
};
const BALLS = { ball: { x: 90, y: 90, r: 70 }, control: { x: 250, y: 90, r: 70 }, card: { x: 345, y: 5, width: 60, height: 60 } };
const ALONE = { ball: BALLS.ball, card: BALLS.card };
const GREY: Lin = [0.2, 0.2, 0.2];
async function finish(ref: BallLook, cur: BallLook, o: { refControl?: BallLook; curControl?: BallLook; light?: number; side?: object } = {}) {
  const c: BallLook = { n: 60, coat: GREY };
  return run([{ ref: await balls(ref, o.refControl ?? c), cur: await balls(cur, o.curControl ?? c, o.light), side: o.side ?? BALLS }]);
}
/** cos^n falls to a half at the angle whose cosine is 0.5^(1/n). Seen from the front that is this radius. */
const halfWidth = (n: number) => Math.sqrt(1 - 0.5 ** (2 / n));

test("material: highlight width is measured, not guessed", async () => {
  const s = await sceneDir();
  const { loadRaster } = await import("../src/scene/common.js");
  for (const [n, coat, channel] of [[40, BLUE, 0], [120, BLUE, 0], [40, GREY, 1], [15, RED, 2]] as const) {
    await s.put("b.png", await balls({ n, coat }, { n: 60 }));
    const g = glossOf(await loadRaster(s.ctx, "b.png", "x"), { x: 90, y: 90, r: 70 }, channel, "x", "srgb");
    near(g.width, halfWidth(n), 0.12 * halfWidth(n) + 0.01, `n ${n}`);
    near(g.peak, 0.35, 0.05);
    near(g.x, 0, 0.02);
  }
});

test("material: a rougher surface and a larger light look alike on one ball, and the control ball tells", async () => {
  const same = await finish({ n: 80 }, { n: 80 });
  assert.equal(same.verdict, "pass", JSON.stringify(same.checks));
  assert.deepEqual(same.causes, []);
  const alone = await finish({ n: 80 }, { n: 20 }, { side: ALONE });
  assert.equal(alone.causes.length, 1, JSON.stringify(whats(alone)));
  assert.match(alone.causes[0].what, /rougher, or the light is larger/);
  assert.equal(alone.causes[0].basis, "possible");
  assert.match(alone.missing.join(" "), /control/i);
  near(check(alone, "s0-highlight-width")!.q!.value / check(alone, "s0-highlight-width")!.q!.reference, halfWidth(20) / halfWidth(80), 0.2);
  const rough = await finish({ n: 80 }, { n: 20 });
  assert.match(rough.causes[0].what, /the surface is rougher\./);
  assert.equal(rough.causes[0].basis, "likely");
  assert.equal(rough.causes.length, 1);
  // The same surfaces, but the lamp fills a cone of 25 degrees to each side.
  const lamp = await finish({ n: 80, spec: 0.6 }, { n: 80, spec: 0.6, size: 25 }, { refControl: { n: 60, coat: GREY, spec: 0.6 }, curControl: { n: 60, coat: GREY, spec: 0.6, size: 25 } });
  assert.match(lamp.causes[0].what, /the light is larger or closer, not the surface rougher/);
  assert.equal(lamp.causes.length, 1, JSON.stringify(whats(lamp)));
  const smooth = await finish({ n: 20, coat: GREEN }, { n: 80, coat: GREEN });
  assert.match(smooth.causes[0].what, /smoother/);
});

test("material: a second light tells a rougher surface from a larger lamp as well", async () => {
  const c: BallLook = { n: 60, coat: GREY };
  const two = async (a: BallLook, b: BallLook, sizeOne = 0) => run([
    { id: "left", light: "left", ref: await balls({ ...a, tilt: 20 }, c), cur: await balls({ ...b, tilt: 20, size: sizeOne }, c), side: ALONE },
    { id: "right", light: "right", ref: await balls({ ...a, tilt: 20, turn: 180 }, c), cur: await balls({ ...b, tilt: 20, turn: 180 }, c), side: ALONE },
  ]);
  const rough = await two({ n: 80 }, { n: 20 });
  assert.match(rough.causes[0].what, /the surface is rougher\./);
  const lamp = await two({ n: 80, spec: 0.6 }, { n: 80, spec: 0.6 }, 25);
  assert.match(lamp.causes[0].what, /in "left" only: that light is larger/);
});

test("material: a wrong exposure and a wrong finish both stay visible", async () => {
  const dim = await finish({ n: 80 }, { n: 80 }, { light: 0.5 });
  assert.equal(check(dim, "s0-highlight-width")!.verdict, "pass");
  assert.equal(check(dim, "s0-highlight-strength"), undefined, "the card takes the exposure out");
  assert.equal(dim.causes.length, 1);
  assert.match(dim.causes[0].what, /card is (0.99 stops|1 stop) darker/);
  const both = await finish({ n: 80 }, { n: 20 }, { light: 0.5 });
  assert.equal(both.causes.length, 2, JSON.stringify(whats(both)));
  assert.match(both.causes[0].what, /rougher/);
  assert.match(both.causes[1].what, /card is (0.99 stops|1 stop) darker/);
  // The picture is brighter by as much as the reflection is weaker.
  const hidden = await finish({ n: 80, spec: 0.4 }, { n: 80, spec: 0.2 }, { light: 1.5 });
  assert.ok(hidden.causes.some((c) => /reflects less/.test(c.what)), JSON.stringify(whats(hidden)));
  assert.ok(hidden.causes.some((c) => /card is .* brighter/.test(c.what)));
});

test("material: a burnt out highlight has no width", async () => {
  const r = await finish({ n: 80, spec: 0.35 }, { n: 80, spec: 2 });
  assert.equal(check(r, "s0-highlight-width")!.verdict, "unknown");
  assert.equal(check(r, "s0-highlight-width")!.q, undefined);
  assert.equal(r.verdict, "unknown");
  assert.deepEqual(r.causes, []);
  assert.match(r.missing.join(" "), /less exposure/);
});

test("material: a lost highlight and a moved one are their own findings", async () => {
  const lost = await finish({ n: 80 }, { n: 80, spec: 0 });
  assert.match(lost.causes[0].what, /lost its highlight/);
  const matte = await finish({ n: 80, spec: 0 }, { n: 80, spec: 0 }, { side: ALONE });
  assert.equal(matte.verdict, "pass");
  const moved = await finish({ n: 80, tilt: 20 }, { n: 80, tilt: 20, turn: 90 }, { side: ALONE });
  // The half vector lies 10 degrees off: sin(10) = 0.174 from the centre, then turned from right to down.
  near(check(moved, "s0-highlight-place")!.q!.value, 0.174 * Math.SQRT2, 0.03);
  assert.match(moved.causes[0].what, /light comes from another direction/);
  assert.equal(moved.causes.length, 1, JSON.stringify(whats(moved)));
});

// ---- Relief

/** Rounded grooves lit from one side: brightness follows the slope. Paint is the same in both lights. */
const grooves = (depth: number, from: 1 | -1, coat: Lin = [0.4, 0.3, 0.2], printed = 0): At => (x) => {
  const slope = Math.sin((2 * Math.PI * x) / 24);
  const k = 1 + depth * from * slope + printed * Math.sin((2 * Math.PI * x) / 24);
  return [coat[0] * k, coat[1] * k, coat[2] * k];
};
const lights = async (a: (from: 1 | -1) => At, b: (from: 1 | -1) => At) => run([{ id: "left", light: "left", ...(await pair(a(1), b(1))) }, { id: "right", light: "right", ...(await pair(a(-1), b(-1))) }]);

test("material: relief moves with the light, paint does not", async () => {
  const real = (from: 1 | -1) => grooves(0.3, from);
  assert.equal((await lights(real, real)).verdict, "pass");
  const painted = await lights(real, () => grooves(0, 1, undefined, 0.3));
  assert.equal(check(painted, "relief")!.verdict, "fail");
  assert.match(painted.causes[0].what, /relief is missing: the details are only painted on/);
  assert.equal(painted.causes.length, 1, JSON.stringify(whats(painted)));
  const weak = await lights(real, (from) => grooves(0.1, from));
  assert.match(weak.causes[0].what, /weaker/);
  const inside = await lights(real, (from) => grooves(0.3, from === 1 ? -1 : 1));
  assert.match(inside.causes[0].what, /inside out/);
  // Both only painted: nothing moves, and that is right.
  const print = () => grooves(0, 1, GREEN, 0.3);
  const flatBoth = await lights(print, print);
  assert.equal(flatBoth.verdict, "pass");
  // Without names for the lights nothing is claimed.
  const p = await pair(real(1), real(1));
  const r = await run([p, p]);
  assert.equal(check(r, "relief"), undefined);
  assert.match(r.notes.join(" "), /Relief was not judged/);
});

// ---- Input

test("material: what is needed and missing is never a pass, and bad input is refused", async () => {
  const p = await pair(flat(BLUE), flat(BLUE));
  assert.equal((await run([p], { need: ["finish"] })).verdict, "unknown");
  assert.equal((await run([p], { need: ["colour"] })).verdict, "pass");
  assert.equal((await run([p], { need: ["relief"] })).verdict, "unknown");
  assert.equal((await run([{ ...p, curSide: { swatch: undefined } }])).verdict, "unknown");
  await assert.rejects(run([{ ...p, side: { card: CARD } }]), /nothing to measure/);
  await assert.rejects(run([{ ...p, id: "a" }, { ...p, id: "a" }]), /same id/);
  await assert.rejects(run([{ ...p, side: { swatch: { x: 300, y: 0, width: 256, height: 50 } } }]), /outside its picture/);
  await assert.rejects(run([{ ...p, side: { ball: { x: 5, y: 5, r: 50 } } }]), /outside its picture/);
  const parse = (more: object) => materialSchema.safeParse({ version: 1, op: "material", setups: [{ id: "a", reference: { image: "a" }, current: { image: "b" } }], ...more }).success;
  assert.equal(parse({}), true);
  assert.equal(parse({ shader: "x" }), false);
  assert.equal(parse({ setups: [] }), false);
  assert.equal(parse({ setups: [{ id: "a", light: "<b>", reference: { image: "a" }, current: { image: "b" } }] }), false);
  assert.equal(parse({ setups: [{ id: "a", reference: { image: "a", ball: { x: 1, y: Infinity, r: 9 } }, current: { image: "b" } }] }), false);
});

/** Px as a renderer makes them: the mean of 4x4 points, so that an edge between two px is a mix. */
const smooth = (at: At): At => (x, y) => {
  const c = [0, 0, 0];
  for (let i = 0; i < 16; i++) at(x + ((i % 4) - 1.5) / 4, y + (Math.floor(i / 4) - 1.5) / 4).forEach((v, k) => (c[k] += v / 16));
  return c as unknown as Lin;
};
const turnedBy = (deg: number, at: At): At => (x, y) => {
  const t = (deg * Math.PI) / 180;
  return at(x * Math.cos(t) + y * Math.sin(t), y * Math.cos(t) - x * Math.sin(t));
};

test("material: every setup's swatch is judged, not only the first", async () => {
  const good = await pair(flat(CREAM), flat(CREAM));
  const r = await run([{ id: "one", ...good }, { id: "two", ...(await pair(flat(CREAM), flat([0.35, 0.3, 0.2]))) }], { need: ["colour"] });
  assert.equal(r.verdict, "fail");
  assert.deepEqual([check(r, "one-base-colour")!.verdict, check(r, "two-base-colour")!.verdict], ["pass", "fail"]);
  assert.match(r.causes[0].what, /^In "two", the base colour is darker/);
  // The same fault in both is one cause, without a name.
  const wide = await pair(stripes(16), stripes(24));
  const both = await run([{ id: "one", ...wide }, { id: "two", ...wide }]);
  assert.equal(both.causes.length, 1, JSON.stringify(whats(both)));
  assert.match(both.causes[0].what, /^The pattern is too coarse: it needs 1\.5 times/);
});

test("material: a setup's name does not answer a need", async () => {
  const p = await pair(flat(BLUE), flat(BLUE));
  const r = await run([{ id: "relief-left", ...p }, { id: "highlight-board", ...p }], { need: ["relief", "finish"] });
  assert.equal(r.verdict, "unknown");
  assert.deepEqual([check(r, "relief-needed")!.verdict, check(r, "finish-needed")!.verdict], ["unknown", "unknown"]);
});

test("material: a texture without a repeat passes only place by place", async () => {
  // Cells of two colours, thrown with a fixed rule.
  const cells = (size: number, dx = 0): At => (x, y) => { const v = Math.imul(Math.floor((x + dx) / size) + 57, 374761393) ^ Math.imul(Math.floor(y / size) + 91, 668265263); return Math.imul(v ^ (v >>> 13), 1274126177) >>> 31 ? CREAM : BLUE; };
  assert.equal((await run([await pair(cells(9), cells(9))])).verdict, "pass");
  for (const other of [cells(9, 63), cells(25)]) {
    const r = await run([await pair(cells(9), other)]);
    assert.equal(r.verdict, "unknown", r.headline);
    // Both colours are still there, whichever of them has the larger share.
    assert.equal(check(r, "base-colour")!.verdict, "pass");
    assert.deepEqual(r.causes, []);
  }
  // Declared as covered on opposite sides, no place is open on both: nothing was compared.
  const half = (x: number) => ({ covered: [{ x, y: 10, width: 128, height: 256 }] });
  assert.equal((await run([{ ...(await pair(cells(9), cells(9))), refSide: half(10), curSide: half(138) }])).verdict, "unknown");
  const fade = (from: Lin, to: Lin): At => (x) => [0, 1, 2].map((c) => from[c] + ((to[c] - from[c]) * x) / 256) as unknown as Lin;
  const back = await run([await pair(fade(CREAM, BLUE), fade(BLUE, CREAM))]);
  assert.equal(back.verdict, "unknown", back.headline);
});

test("material: a small third colour and thin lines count", async () => {
  // 14, 14 and 4 of 32 px.
  const bars = (c: Lin): At => (x) => (mod(x, 32) < 14 ? CREAM : mod(x, 32) < 28 ? BLUE : c);
  const other = await run([await pair(bars(GREEN), bars(RED))]);
  assert.match(other.causes[0].what, /^One of its colours, on about 1[23]% of the surface/);
  const list = (other.data.colours as { list: { ratioPerChannel: number[] }[] }).list.map((c) => c.ratioPerChannel);
  // Red 0.4 / 0.05, green 0.05 / 0.3, blue 0.04 / 0.08. The two others did not change.
  assert.equal(list.filter((c) => c.every((v) => Math.abs(v - 1) < 0.02)).length, 2);
  const [red, green, blue] = list.find((c) => c[0] > 2)!;
  near(red, 8, 0.3), near(green, 0.167, 0.02), near(blue, 0.5, 0.05);
  const gone = await run([await pair(bars(GREEN), bars(BLUE))]);
  assert.match(gone.causes[0].what, /One colour of the reference, on about 1[23]% of it, is not on the current swatch/);
  const thin = (on: boolean): At => (x) => (mod(x, 32) < 6 || (on && mod(x - 16, 32) < 2) ? CREAM : RED);
  const lost = await run([await pair(thin(true), thin(false))]);
  assert.equal(check(lost, "pattern-repeat")!.verdict, "pass");
  assert.match(lost.causes[0].what, /A detail of the pattern is different/);
  assert.equal(lost.causes[0].basis, "possible");
});

test("material: place, share and arrangement count for slanted stripes, dots and bricks", async () => {
  const slant = (o: object) => smooth(stripes(20, { deg: 30, ...o }));
  const moved = await run([await pair(slant({}), slant({ phase: 8 }))]);
  near(Math.abs(check(moved, "pattern-offset")!.q!.value), 8, 0.6);
  assert.match(moved.causes[0].what, /only shifted/);
  const dots = (r: number, dx = 0): At => (x, y) => (Math.hypot(mod(x - dx, 20) - 10, mod(y, 20) - 10) < r ? CREAM : RED);
  const larger = await run([await pair(dots(4), dots(7))]);
  // The ground around a dot: 1 - pi 16 / 400 and 1 - pi 49 / 400.
  near(check(larger, "pattern-share")!.q!.reference, 0.874, 0.02);
  near(check(larger, "pattern-share")!.q!.value, 0.615, 0.02);
  assert.match(larger.causes[0].what, /darker colour takes too little room/);
  assert.match((await run([await pair(dots(6), dots(6, 5))])).causes[0].what, /only shifted, by [45](\.\d+)? px/);
  // Every second row half a brick further, against rows that stand on each other.
  const bricks = (step: number): At => (x, y) => (mod(y, 20) < 3 || mod(x + (Math.floor(y / 20) % 2 ? step : 0), 40) < 3 ? CREAM : RED);
  assert.equal((await run([await pair(bricks(20), bricks(20))])).verdict, "pass");
  assert.match((await run([await pair(bricks(20), bricks(0))])).causes[0].what, /A detail of the pattern/);
});

test("material: a spacing between two whole px is neither doubled nor passed over", async () => {
  for (const [a, b] of [[8, 8.6], [10, 6.4], [9.3, 7.5], [8.6, 12.8]]) {
    const r = await run([await pair(smooth(stripes(a)), smooth(stripes(b)))]);
    near(r.causes[0]?.change?.to ?? 0, b / a, 0.015, `${a} to ${b}: ${r.headline}`);
    assert.equal(check(r, "pattern-offset"), undefined);
  }
});

test("material: a turned grid is turned, not another scale", async () => {
  const checker: At = (x, y) => (mod(Math.floor(x / 10) + Math.floor(y / 10), 2) ? CREAM : BLUE);
  const r = await run([await pair(smooth(checker), smooth(turnedBy(25, checker)))]);
  assert.match(r.causes[0].what, /turned by about 2[3-7] degrees clockwise/);
  assert.equal(r.causes.length, 1, JSON.stringify(whats(r)));
  // Round dots have no direction to read: nothing is certain, and there is no number to type in.
  const dots: At = (x, y) => (Math.hypot(mod(x, 20) - 10, mod(y, 20) - 10) < 6 ? CREAM : BLUE);
  const round = await run([await pair(smooth(dots), smooth(turnedBy(45, dots)))]);
  assert.equal(check(round, "pattern-direction")!.verdict, "unknown");
  assert.deepEqual([round.causes[0].basis, round.causes[0].change], ["possible", undefined]);
  assert.match(round.causes[0].or!.join(" "), /turned/);
});

test("material: a scale is only measured when px per unit are known", async () => {
  const p = await pair(stripes(16), stripes(24));
  const open = await run([p]);
  assert.equal(open.causes[0].basis, "likely");
  assert.match(open.causes[0].or!.join(" "), /camera is closer/);
  assert.match(open.missing.join(" "), /pxPerUnit/);
  const known = await run([{ ...p, refSide: { pxPerUnit: 100 }, curSide: { pxPerUnit: 100 } }]);
  assert.equal(known.causes[0].basis, "measured");
  near(known.causes[0].change!.to, 1.5, 0.01);
  // One picture, and a box of half the size on one side: the pattern has not changed.
  const box = await run([{ ...(await pair(stripes(16), stripes(16))), curSide: { swatch: { x: 10, y: 10, width: 128, height: 128 } } }]);
  assert.equal(box.verdict, "unknown");
  assert.deepEqual(box.causes, []);
});

test("material: the control ball decides about strength and place as well", async () => {
  const c: BallLook = { n: 60, coat: GREY, tilt: 20 };
  const a: BallLook = { n: 80, spec: 0.4, tilt: 20 };
  // Both mirror half as much light: 1 stop.
  const lamp = await finish(a, { ...a, spec: 0.2 }, { refControl: { ...c, spec: 0.4 }, curControl: { ...c, spec: 0.2 } });
  assert.match(lamp.causes[0].what, /(0\.9\d stops|1 stop|1\.0\d stops) darker on both balls: the light/);
  const paintOnly = await finish(a, { ...a, spec: 0.2 }, { refControl: c, curControl: c });
  assert.match(paintOnly.causes[0].what, /at the same width: the surface reflects less/);
  assert.equal(paintOnly.causes[0].or, undefined);
  const ball = await finish(a, { ...a, turn: 90 }, { refControl: c, curControl: c });
  assert.match(ball.causes[0].what, /moved on the tested ball only.*the light did not move/);
  const turned = await finish(a, { ...a, turn: 90 }, { refControl: c, curControl: { ...c, turn: 90 } });
  assert.match(turned.causes[0].what, /light comes from another direction/);
  // Half widths of 0.33 and more run into the even shading: roughness stays among the readings.
  const broad = await finish({ n: 12, coat: GREY, spec: 0.4 }, { n: 12, coat: GREY, spec: 0.2 });
  assert.match(broad.causes[0].what, /rougher or reflects less/);
  assert.equal(broad.causes[0].basis, "possible");
});

test("material: a typical answer stays short", async () => {
  const r = await run([await pair(stripes(16), stripes(32, { b: GREEN }))]);
  const short = { verdict: r.verdict, headline: r.headline, failing: r.checks.filter((c) => c.verdict === "fail").slice(0, 5).map((c) => c.detail), causes: r.causes.slice(0, 3).map((c, i) => ({ what: c.what, basis: c.basis, because: c.because, or: c.or, ...(i ? {} : { test: c.test, change: c.change }) })) };
  assert.ok(JSON.stringify(short).length < 2100, `${JSON.stringify(short).length}`);
});

test("material: a long setup name has a line of its own above the colour rows", async () => {
  let heights: number[] = [];
  for (const id of ["a", "swatch_name_without_spaces_0123456789"]) {
    const s = await sceneDir();
    const { ref, cur } = await pair(flat(CREAM), flat(CREAM));
    await s.put("r.png", ref);
    await s.put("c.png", cur);
    const side = { swatch: SWATCH, card: CARD };
    const r = await inspectMaterial(s.ctx, materialSchema.parse({ version: 1, op: "material", display: "srgb", setups: [{ id, reference: { image: "r.png", ...side }, current: { image: "c.png", ...side } }] }));
    const found = r.evidence.find((e) => e.includes("colours"))!;
    heights.push((await sharp(join(s.ctx.outDir, "evidence", `${found}.png`)).metadata()).height!);
  }
  // Title 58, the name's line 20, the card and one colour 46 each, and 6 below.
  assert.deepEqual(heights, [176, 176]);
});

test("material: a swatch between two px that reaches the edge of its picture is read whole", async () => {
  const s = await sceneDir();
  const at = (from: 1 | -1, depth: number) => draw(100, 100, (x) => paint([0.4, 0.3, 0.2], 1 + depth * from * Math.sin((2 * Math.PI * x) / 24)));
  for (const [name, from] of [["left", 1], ["right", -1]] as const) {
    await s.put(`r-${name}.png`, await at(from, 0.3));
    await s.put(`c-${name}.png`, await at(from, 0));
  }
  const swatch = { x: 0.5, y: 0.5, width: 99.5, height: 99.5 };
  const setups = ["left", "right"].map((light) => ({ id: light, light, reference: { image: `r-${light}.png`, swatch }, current: { image: `c-${light}.png`, swatch } }));
  const r = await inspectMaterial(s.ctx, materialSchema.parse({ version: 1, op: "material", display: "srgb", setups }));
  assert.equal(check(r, "relief")!.verdict, "fail", JSON.stringify(r.checks));
});

test("material: a swatch with nothing open has no colour that fits", async () => {
  const all = { covered: [{ x: 10, y: 10, width: 256, height: 256 }] };
  const r = await run([{ ...(await pair(flat(RED), flat(BLUE))), curSide: all, refSide: all }]);
  assert.equal(check(r, "base-colour")!.verdict, "unknown", JSON.stringify(r.checks));
  assert.notEqual(r.verdict, "pass");
});

test("material: relief is judged between the two setups with names, wherever a setup without one stands", async () => {
  const real = (from: 1 | -1) => grooves(0.3, from);
  const bare = await pair(real(1), real(1));
  const [left, right] = [await pair(real(1), grooves(0, 1, undefined, 0.3)), await pair(real(-1), grooves(0, 1, undefined, 0.3))];
  const r = await run([bare, { id: "left", light: "left", ...left }, { id: "right", light: "right", ...right }]);
  assert.equal(check(r, "relief")!.verdict, "fail", JSON.stringify(r.checks));
});

test("material: repeats one above the other are counted over the height", async () => {
  const s = await sceneDir();
  const rows = (period: number) => draw(100, 256, (_x, y) => paint(y % period < period / 2 ? CREAM : RED));
  await s.put("a.png", await rows(32));
  await s.put("b.png", await rows(16));
  const swatch = { x: 0, y: 0, width: 100, height: 256 };
  const r = await inspectMaterial(s.ctx, materialSchema.parse({ version: 1, op: "material", display: "srgb", setups: [{ id: "one", reference: { image: "a.png", swatch }, current: { image: "b.png", swatch } }] }));
  assert.match(check(r, "pattern-repeat")!.detail, /1[56](\.\d+)? against [78](\.\d+)? repeats over 256 px/);
});
