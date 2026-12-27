import assert from "node:assert/strict";
import { join } from "node:path";
import { stat } from "node:fs/promises";
import test from "node:test";
import { decoder, edgeWidth, follows, inspectLight, lightSchema, measurePatch, roundingStops, stopDifference } from "../src/scene/light.js";
import type { SceneOutcome } from "../src/scene/common.js";
import { draw, sceneDir, type RGBA } from "./scene-fixtures.js";

type Lin = readonly [number, number, number];
/** Own sRGB coding, so that the test does not lean on the code it checks. */
const code = (l: number) => Math.round(255 * Math.min(1, Math.max(0, l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055)));
const paint = (c: Lin, encode = code): RGBA => [encode(c[0]), encode(c[1]), encode(c[2]), 255];

interface Look {
  key?: number;
  fill?: number;
  exposure?: number;
  card?: Lin;
  parcel?: Lin;
  floor?: Lin;
  sky?: Lin;
  sign?: Lin;
  lamp?: Lin;
  /** Colour of the key light alone. */
  keyLamp?: Lin;
  /** Share of the key light that reaches the parcel. */
  facing?: number;
  grade?: Lin;
  curve?: (l: number) => number;
  encode?: (l: number) => number;
}
const BLUE: Lin = [0.05, 0.12, 0.45];
const SKY: Lin = [0.2, 0.22, 0.25];
/**
 * Six fields of 60x60 px in a row: card, lit floor, floor in the shade, parcel, sky, self-lit sign. Light on
 * a lit field is key + fill, in the shade fill only. Sky and sign do not depend on the lamps.
 */
async function scene(o: Look = {}): Promise<Buffer> {
  const { key = 0.7, fill = 0.1, exposure = 1, card = [0.8, 0.8, 0.8], parcel = BLUE, floor = [0.5, 0.5, 0.5], sky = SKY, sign = [0.4, 0.3, 0.1], lamp = [1, 1, 1], keyLamp = [1, 1, 1], facing = 1, grade = [1, 1, 1], curve = (l) => l, encode = code } = o;
  const lit = (c: Lin, k: number): Lin => [0, 1, 2].map((i) => curve(c[i] * (k * keyLamp[i] + fill) * lamp[i] * exposure * grade[i])) as unknown as Lin;
  const free = (c: Lin): Lin => [0, 1, 2].map((i) => curve(c[i] * exposure * grade[i])) as unknown as Lin;
  const fields = [lit(card, key), lit(floor, key), lit(floor, 0), lit(parcel, key * facing), free(sky), free(sign)].map((c) => paint(c, encode));
  return draw(360, 60, (x) => fields[Math.floor(x / 60)]);
}
const box = (i: number) => ({ x: i * 60 + 10, y: 10, width: 40, height: 40 });
const ALL = [
  { id: "card", role: "neutral", reference: box(0) },
  { id: "floor", role: "lit", reference: box(1) },
  { id: "under", role: "shade", reference: box(2) },
  { id: "parcel", role: "subject", reference: box(3) },
  { id: "sky", role: "background", reference: box(4) },
];
const SIGN = { id: "sign", role: "unlit", reference: box(5) };
async function go(ref: Look, cur: Look, spec: object = {}, patches: object[] = ALL): Promise<SceneOutcome> {
  const s = await sceneDir();
  await s.put("a.png", await scene(ref));
  await s.put("b.png", await scene(cur));
  const r = await inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: "a.png" }, current: { image: "b.png" }, patches, ...spec }));
  for (const id of r.evidence) await stat(join(s.ctx.outDir, "evidence", `${id}.png`));
  return r;
}
const check = (r: SceneOutcome, id: string) => r.checks.find((c) => c.id === id);
const near = (a: number, b: number, tol: number, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} is not ${b} +- ${tol}`);
const without = (...ids: string[]) => ALL.filter((p) => !ids.includes(p.id));

test("light: the same picture twice fits, with and without a card, and in every display mode", async () => {
  for (const spec of [{}, { display: "linear" }, { display: "tone-mapped" }, { display: undefined }]) {
    const r = await go({}, {}, spec);
    assert.equal(r.verdict, "pass");
    assert.deepEqual([r.causes, r.missing], [[], []]);
  }
  const r = await go({}, {}, {}, without("card"));
  assert.equal(r.verdict, "pass");
  assert.match(r.notes.join(" "), /no neutral card/);
});

test("light: scene darker or only the parcel darker: the card tells them apart", async () => {
  // Half the light everywhere is one stop.
  const all = await go({}, { exposure: 0.5 });
  assert.equal(all.causes.length, 1);
  assert.match(all.causes[0].what, /whole picture is .* darker: the exposure differs, or all lights do/);
  assert.equal(all.causes[0].basis, "likely");
  near(all.causes[0].change!.from, -1, 0.02);
  assert.equal(all.causes[0].change!.to, 0);
  near(check(all, "parcel-brightness")!.q!.delta, -1, 0.03);
  const half: Lin = [0.025, 0.06, 0.225];
  const own = await go({}, { parcel: half });
  near(check(own, "parcel-brightness")!.q!.delta, -1, 0.03, "the parcel alone looks the same as before");
  assert.equal(own.causes.length, 1);
  assert.match(own.causes[0].what, /"parcel" is .* darker/);
  assert.doesNotMatch(own.causes[0].what, /whole picture/);
  assert.equal(own.causes[0].basis, "likely");
  assert.equal(own.causes[0].change, undefined, "no exposure is proposed");
  assert.match(own.headline, /card fits/);
});

test("light: without the card the same findings are only possible, and a card is asked for", async () => {
  for (const cur of [{ exposure: 0.5 }, { parcel: [0.025, 0.06, 0.225] as Lin }]) {
    const r = await go({}, cur, {}, without("card"));
    assert.equal(r.verdict, "fail");
    assert.equal(r.causes.length, 1);
    assert.equal(r.causes[0].basis, "possible");
    assert.match(r.missing.join(" "), /neutral .*card/);
  }
  // One coloured surface alone cannot settle anything.
  const lone = await go({}, { exposure: 0.5 }, {}, [ALL[3]]);
  assert.equal(lone.causes[0].basis, "possible");
  assert.ok(lone.causes[0].or!.some((x) => /exposure/.test(x)));
});

test("light: a card that changed by itself is not taken for the light", async () => {
  const r = await go({}, { card: [0.4, 0.4, 0.4] });
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /Only the neutral card "card" changed/);
});

test("light: a self-lit patch tells exposure from all lights", async () => {
  const exposure = await go({}, { exposure: 0.5 }, {}, [...without("sky"), SIGN]);
  assert.equal(exposure.causes[0].basis, "measured");
  assert.match(exposure.causes[0].what, /the exposure differs\./);
  const lights = await go({}, { key: 0.35, fill: 0.05 }, {}, [...ALL, SIGN]);
  assert.match(lights.causes[0].what, /All lights are too weak/);
  assert.equal(lights.causes.length, 1);
});

test("light: fill and key are told apart by the shade", async () => {
  // Shade: 0.05 / 0.1 = one stop. Lit: 0.75 / 0.8 = 0.09 stops, inside the tolerance.
  const fill = await go({}, { fill: 0.05 });
  near(check(fill, "under-brightness")!.q!.delta, -1, 0.05);
  assert.equal(check(fill, "floor-brightness")!.verdict, "pass");
  assert.equal(fill.causes.length, 1);
  assert.match(fill.causes[0].what, /fill or ambient light/);
  // Lit: (0.3 + 0.1) / 0.8 = one stop, the shade stands.
  const key = await go({}, { key: 0.3 });
  assert.equal(check(key, "under-brightness")!.verdict, "pass");
  assert.equal(key.causes.length, 1, JSON.stringify(key.causes));
  assert.match(key.causes[0].what, /key light is too weak.*1 stop darker/);
  // Without a card the direction is the same, the certainty is not.
  const open = await go({}, { key: 0.3 }, {}, without("card", "sky"));
  assert.match(open.causes[0].what, /key light/);
  assert.equal(open.causes[0].basis, "possible");
});

test("light: a wrong exposure does not hide a wrong parcel", async () => {
  // The parcel lost one stop with the picture and another one by itself.
  const r = await go({}, { exposure: 0.5, parcel: [0.025, 0.06, 0.225] });
  assert.equal(r.causes.length, 2);
  assert.match(r.causes[0].what, /whole picture/);
  assert.match(r.causes[1].what, /"parcel" is (0\.9\d|1|1\.0\d) stops? darker than the rest of the picture explains/);
  // Raised to the old brightness by exposure: the parcel looks right, the card does not.
  const masked = await go({}, { exposure: 1.2, parcel: [0.05 / 1.2, 0.1, 0.375] });
  assert.equal(check(masked, "parcel-brightness")!.verdict, "pass");
  assert.equal(masked.verdict, "fail");
  assert.equal(masked.causes.length, 2);
});

test("light: a warm card names light colour or white balance, and a self-lit patch settles which", async () => {
  const warm: Lin = [1.1, 1, 0.75];
  const both = await go({}, { lamp: warm }, {}, without("sky"));
  assert.equal(both.causes.length, 1, JSON.stringify(both.causes));
  assert.match(both.causes[0].what, /card is warmer: the colour of the light or the white balance/);
  assert.equal(check(both, "card-colour")!.verdict, "fail");
  assert.equal(check(both, "card-brightness")!.verdict, "pass", "colour is not brightness");
  const lamp = await go({}, { lamp: warm }, {}, [...without("sky"), SIGN]);
  assert.match(lamp.causes[0].what, /the colour of the light differs/);
  const grade = await go({}, { grade: warm }, {}, [...ALL, SIGN]);
  assert.match(grade.causes[0].what, /the white balance differs/);
  assert.equal(grade.causes.length, 1);
  // Only the parcel got another hue at the same brightness (0.2126 r + 0.7152 g + 0.0722 b = 0.1289 both).
  const hue = await go({}, { parcel: [0.45, 0.0415, 0.05] });
  assert.equal(check(hue, "parcel-brightness")!.verdict, "pass");
  assert.match(hue.causes[0].what, /"parcel" is warmer/);
  assert.equal(hue.causes.length, 1);
});

test("light: a warm lamp and half the exposure are two mistakes", async () => {
  const r = await go({}, { exposure: 0.5, lamp: [1.1, 1, 0.75] }, {}, without("sky"));
  assert.equal(r.causes.length, 2);
  assert.match(r.causes[0].what, /whole picture/);
  assert.match(r.causes[1].what, /warmer/);
});

/** Cards of 80, 20 and 5 percent, and a parcel, all in the same light. */
async function cards(curve: (l: number) => number, parcel: Lin = BLUE, display?: string) {
  const s = await sceneDir();
  const strip = (f: (l: number) => number, p: Lin) => draw(240, 60, (x) => paint([[0.8, 0.8, 0.8], [0.2, 0.2, 0.2], [0.05, 0.05, 0.05], p][Math.floor(x / 60)].map(f) as unknown as Lin));
  await s.put("a.png", await strip((l) => l, BLUE));
  await s.put("b.png", await strip(curve, parcel));
  const patch = (id: string, role: string, i: number) => ({ id, role, reference: box(i) });
  return inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", ...(display ? { display } : {}), reference: { image: "a.png" }, current: { image: "b.png" }, patches: [patch("white", "neutral", 0), patch("grey", "neutral", 1), patch("dark", "neutral", 2), patch("parcel", "subject", 3)] }));
}

test("light: a changed tone curve is not called exposure and gets no stops", async () => {
  // x / (x + 0.4) * 1.2: 0.8 stays 0.8, 0.2 becomes 0.4 (+1), 0.05 becomes 0.133 (+1.4).
  const r = await cards((l) => (1.2 * l) / (l + 0.4));
  near(check(r, "white-brightness")!.q!.delta, 0, 0.02);
  near(check(r, "grey-brightness")!.q!.delta, 1, 0.03);
  near(check(r, "dark-brightness")!.q!.delta, Math.log2(0.06 / 0.45 / 0.05), 0.04);
  assert.match(r.causes[0].what, /curve from light to picture differs/);
  assert.ok(!r.causes.some((c) => /exposure differs/.test(c.what) || c.change));
  // The same three cards under plain exposure.
  const plain = await cards((l) => l * 0.5);
  assert.match(plain.causes[0].what, /whole picture/);
  assert.equal(plain.causes.length, 1);
  assert.match(plain.notes.join(" "), /as they are displayed/);
  assert.equal(plain.causes[0].change, undefined, "without a known display no exposure value is proposed");
  const mapped = await cards((l) => l * 0.5, BLUE, "tone-mapped");
  assert.equal(mapped.causes[0].change, undefined);
  assert.doesNotMatch(mapped.causes[0].what, /stop/);
});

test("light: a curve over one card and four surfaces is one cause, and a repainted parcel stays visible", async () => {
  const gamma = (l: number) => l ** 1.4;
  const r = await go({}, { curve: gamma });
  // 0.4 * log2(level): the card at 0.64 moves -0.26, the shade at 0.05 moves -1.73.
  near(check(r, "card-brightness")!.q!.delta, 0.4 * Math.log2(0.64), 0.02);
  near(check(r, "under-brightness")!.q!.delta, 0.4 * Math.log2(0.05), 0.05);
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /curve from light to picture/);
  const red = await go({}, { curve: gamma, parcel: [0.45, 0.12, 0.05] });
  assert.ok(red.causes.some((c) => /"parcel" .*(another colour|warmer)/.test(c.what)), JSON.stringify(red.causes));
  const known = await cards((l) => (1.2 * l) / (l + 0.4), [0.45, 0.12, 0.05]);
  assert.match(known.causes[1].what, /"parcel" has another colour/);
});

test("light: key and fill that went opposite ways are two causes", async () => {
  // Lit 0.55 / 0.8 = -0.54 stops, shade 0.2 / 0.1 = +1, the sky stands.
  const r = await go({}, { key: 0.35, fill: 0.2 });
  assert.equal(r.causes.length, 2);
  assert.match(r.causes[0].what, /key light is too weak: what it hits is 0\.5\d stops darker/);
  assert.match(r.causes[1].what, /fill or ambient light is too strong/);
});

test("light: a burnt out patch gives no ratio, and a new burnt out highlight is its own finding", async () => {
  const s = await sceneDir();
  const strip = (l: Lin) => draw(180, 60, (x) => paint([[0.5, 0.5, 0.5], l, [0.3, 0.1, 0.1]][Math.floor(x / 60)] as unknown as Lin));
  await s.put("a.png", await strip([0.7, 0.7, 0.7]));
  await s.put("b.png", await strip([1, 1, 1]));
  const run = (a: string, b: string, role = "highlight") => inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: a }, current: { image: b }, patches: [{ id: "card", role: "neutral", reference: box(0) }, { id: "gloss", role, reference: box(1) }, { id: "box", role: "subject", reference: box(2) }] }));
  const r = await run("a.png", "b.png");
  assert.equal(check(r, "gloss-brightness")!.verdict, "unknown");
  assert.equal(check(r, "gloss-brightness")!.q, undefined);
  assert.equal(check(r, "gloss-clipping")!.verdict, "fail");
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /"gloss" is burnt out now/);
  // log2(1 / 0.7) = 0.51: the least it can be.
  assert.match(r.causes[0].because, /at least 0\.5\d? stops/);
  const back = await run("b.png", "a.png");
  assert.equal(back.verdict, "fail");
  assert.equal(check(back, "gloss-brightness")!.verdict, "unknown");
  // Burnt out on both sides: a highlight may be, a card may not.
  assert.equal((await run("b.png", "b.png")).verdict, "pass");
  assert.equal((await run("b.png", "b.png", "neutral")).verdict, "unknown");
});

test("light: raising the brightness until the parcel fits burns the card, and that fails", async () => {
  const r = await go({}, { exposure: 2 });
  assert.equal(r.verdict, "fail");
  assert.equal(check(r, "card-brightness")!.verdict, "unknown");
  assert.equal(check(r, "card-clipping")!.verdict, "fail");
  assert.match(r.missing.join(" "), /neither burnt out nor black/);
  assert.equal(r.causes[0].basis, "possible", "a card that cannot be measured proves nothing");
  assert.equal(r.causes.length, 1, "the burnt card follows from the exposure");
});

test("light: black has no ratio", async () => {
  assert.equal(stopDifference(0, 0.5), undefined);
  assert.equal(stopDifference(0.5, 0), undefined);
  assert.equal(stopDifference(0, 0), undefined);
  assert.equal(stopDifference(0.5, 0.25), 1);
  assert.equal(stopDifference(0.1, 0.4), -2);
  const r = await go({}, { fill: 0 });
  assert.equal(check(r, "under-brightness")!.verdict, "unknown");
  assert.equal(check(r, "under-black")!.verdict, "fail");
  // The lit fields lost the fill as well: 0.7 / 0.8 = -0.19 stops. That is one change.
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /fill or ambient light is too weak: the shade "under" is black now/);
  assert.doesNotMatch(JSON.stringify(r), /Infinity|null|NaN/);
});

test("light: linear data is not decoded twice", async () => {
  // 0.4 to 0.2 is one stop. Read as sRGB code, 102 and 51 would be 2.2 stops apart.
  const encode = (l: number) => Math.round(255 * l);
  const right = await go({ encode, key: 0.7 }, { encode, exposure: 0.5 }, { display: "linear" });
  near(check(right, "floor-brightness")!.q!.delta, -1, 0.03);
  near(right.causes[0].change!.from, -1, 0.03);
  near(decoder("linear")(51), 0.2, 1e-9);
  near(decoder("srgb")(128), 0.2158, 1e-3);
  // Level 10 of 255, half a value up or down: log2(10.5 / 9.5) / 2.
  near(roundingStops(10 / 255, "linear"), Math.log2(10.5 / 9.5) / 2, 1e-9);
});

// ---- Shadow

/** A floor with a soft step at x = 100, `ramp` px wide from full to none. 10 to 90 percent is 0.8 of it. */
const step = (ramp: number, hi = 0.6, lo = 0.15, slant = 0) => draw(200, 120, (x, y) => {
  const u = Math.min(1, Math.max(0, (x - 100 - slant * (y - 60)) / ramp + 0.5));
  const l = lo + (hi - lo) * u;
  return paint([l, l, l]);
});
async function shade(ref: { tip: [number, number]; ramp?: number }, cur: { tip: [number, number]; ramp?: number; k?: number }, edge = true) {
  const s = await sceneDir();
  await s.put("a.png", await step(ref.ramp ?? 4));
  await s.put("b.png", await step(cur.ramp ?? 4, 0.6 * (cur.k ?? 1), 0.15 * (cur.k ?? 1)));
  const side = (t: [number, number]) => ({ contact: { x: 100, y: 60 }, tip: { x: 100 + t[0], y: 60 + t[1] }, ...(edge ? { edge: { from: { x: 50, y: 60 }, to: { x: 150, y: 60 } } } : {}) });
  return inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: "a.png" }, current: { image: "b.png" }, shadow: { reference: side(ref.tip), current: side(cur.tip) } }));
}

test("light: a turned shadow gives the angle, across the seam of the circle too", async () => {
  // (50, 0) to (0, 50): y points down, so that is 90 degrees clockwise on the screen.
  const r = await shade({ tip: [50, 0] }, { tip: [0, 50] });
  assert.deepEqual([check(r, "shadow-direction")!.q!.reference, check(r, "shadow-direction")!.q!.value, check(r, "shadow-direction")!.q!.delta], [0, 90, 90]);
  assert.equal(check(r, "shadow-length")!.verdict, "pass");
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /90 degrees clockwise/);
  const back = await shade({ tip: [50, 0] }, { tip: [0, -50] });
  assert.equal(check(back, "shadow-direction")!.q!.delta, -90);
  assert.match(back.causes[0].what, /90 degrees counterclockwise/);
  // 170 and -170 degrees are 20 apart, not 340.
  const at = (deg: number): [number, number] => [50 * Math.cos((deg * Math.PI) / 180), 50 * Math.sin((deg * Math.PI) / 180)];
  near(check(await shade({ tip: at(170) }, { tip: at(-170) }), "shadow-direction")!.q!.delta, 20, 0.01);
  assert.equal((await shade({ tip: [50, 0] }, { tip: [50, 1] })).verdict, "pass", "one px is drawing noise");
});

test("light: length means height, and a shadow of no length has no direction", async () => {
  const long = await shade({ tip: [25, 0] }, { tip: [50, 0] });
  assert.match(long.causes[0].what, /2 times as long.*stands lower/);
  assert.equal(long.causes.length, 1);
  const gone = await shade({ tip: [50, 0] }, { tip: [1, 1] });
  assert.equal(check(gone, "shadow-direction")!.verdict, "unknown");
  assert.equal(check(gone, "shadow-length")!.verdict, "fail");
  assert.match(gone.causes[0].what, /almost gone/);
  const none = await shade({ tip: [0, 0] }, { tip: [0, 0] }, false);
  assert.equal(check(none, "shadow-direction")!.verdict, "unknown");
  assert.equal(none.verdict, "pass");
  assert.doesNotMatch(JSON.stringify(gone) + JSON.stringify(none), /Infinity|NaN|null/);
});

test("light: edge softness is measured in px and never called a lamp size", async () => {
  const r = await shade({ tip: [50, 0], ramp: 5 }, { tip: [50, 0], ramp: 30 });
  // 80 percent of 5 and of 30 px.
  near(check(r, "shadow-edge")!.q!.reference, 4, 0.7);
  near(check(r, "shadow-edge")!.q!.value, 24, 0.7);
  assert.match(r.causes[0].what, /softer/);
  assert.equal(r.causes[0].basis, "possible");
  assert.ok(r.causes[0].or!.some((x) => /distance/.test(x)));
  assert.equal(r.causes.length, 1);
  // Half the light changes no width.
  const dim = await shade({ tip: [50, 0], ramp: 20 }, { tip: [50, 0], ramp: 20, k: 0.5 });
  assert.equal(check(dim, "shadow-edge")!.verdict, "pass");
  // A ramp as long as the line has no flat ends.
  const cut = await shade({ tip: [50, 0], ramp: 5 }, { tip: [50, 0], ramp: 110 });
  assert.equal(check(cut, "shadow-edge")!.verdict, "unknown");
  assert.match(check(cut, "shadow-edge")!.detail, /flat ground/);
});

test("light: a slanted edge is not read too wide, and flat ground has no edge", async () => {
  const { loadRaster } = await import("../src/scene/common.js");
  const s = await sceneDir();
  // Slant 1: the edge runs at 45 degrees. Across x the ramp is 20 px, at a right angle 20 / sqrt(2).
  await s.put("slant.png", await step(20, 0.6, 0.15, 1));
  await s.put("flat.png", await step(20, 0.3, 0.3));
  await s.put("burnt.png", await step(20, 3, 0.2));
  const read = async (f: string) => edgeWidth(await loadRaster(s.ctx, f, "x"), { x: 50, y: 60 }, { x: 150, y: 60 }, "srgb");
  near((await read("slant.png")).width!, (0.8 * 20) / Math.SQRT2, 0.8);
  assert.equal((await read("flat.png")).width, undefined);
  assert.match((await read("burnt.png")).why!, /burnt out/);
});

test("light: a shadow that moved explains the patches it uncovers", async () => {
  const s = await sceneDir();
  // The floor is 0.5 lit and 0.06 in the shadow. The shadow moves from the right field to the left one.
  const floor = (left: number, mid: number) => draw(180, 60, (x) => paint(((l) => [l, l, l] as const)([left, mid, 0.7][Math.floor(x / 60)])));
  await s.put("a.png", await floor(0.5, 0.06));
  await s.put("b.png", await floor(0.06, 0.5));
  const r = await inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: "a.png" }, current: { image: "b.png" }, patches: [{ id: "sun", role: "lit", reference: box(0) }, { id: "dim", role: "shade", reference: box(1) }, { id: "card", role: "neutral", reference: box(2) }], shadow: { reference: { contact: { x: 60, y: 30 }, tip: { x: 110, y: 30 } }, current: { contact: { x: 60, y: 30 }, tip: { x: 10, y: 30 } } } }));
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /180 degrees/);
});

// ---- Haze

async function hazy(keep: number, air: Lin, list = ["nearLight", "nearDark", "farLight", "farDark"]) {
  const s = await sceneDir();
  // Haze leaves `t` of a target's light and adds (1 - t) of its own colour. The reference keeps 0.8.
  const make = (t: number, c: Lin) => draw(240, 60, (x) => {
    const i = Math.floor(x / 60);
    const l = [0.7, 0.05, 0.7, 0.05][i];
    return paint(i < 2 ? [l, l, l] : ([0, 1, 2].map((j) => l * t + c[j] * (1 - t)) as unknown as Lin));
  });
  await s.put("a.png", await make(0.8, [0.5, 0.5, 0.5]));
  await s.put("b.png", await make(keep, air));
  const patches = [["nearLight", "near"], ["nearDark", "near"], ["farLight", "far"], ["farDark", "far"]].map(([id, role], i) => ({ id, role, reference: box(i) })).filter((p) => list.includes(p.id));
  return inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: "a.png" }, current: { image: "b.png" }, patches }));
}

test("light: haze is read from near and far targets, as contrast and tint, never as a density", async () => {
  const r = await hazy(0.4, [0.5, 0.5, 0.5]);
  // Near: 0.65 / 0.75. Far, reference: 0.52 / (0.6 + 0.2) = 0.65. Far, now: 0.26 / (0.3 + 0.6) = 0.289.
  near(check(r, "haze-contrast")!.q!.reference, 0.65 / (0.65 / 0.75), 0.01);
  near(check(r, "haze-contrast")!.q!.value, 0.26 / 0.9 / (0.65 / 0.75), 0.01);
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /more haze with distance/);
  assert.doesNotMatch(r.causes[0].what, /cooler|warmer/);
  assert.equal(r.causes[0].change, undefined);
  const blue = await hazy(0.8, [0.35, 0.5, 0.95]);
  assert.match(blue.causes[0].what, /the distance is cooler/);
  assert.equal((await hazy(0.8, [0.5, 0.5, 0.5])).verdict, "pass");
  // One far target alone: no haze is claimed as a fact, and without a near one not at all.
  const one = await hazy(0.4, [0.5, 0.5, 0.5], ["nearDark", "farDark"]);
  assert.equal(one.causes[0].basis, "possible");
  const blind = await hazy(0.4, [0.5, 0.5, 0.5], ["farLight", "farDark"]);
  assert.ok(!blind.causes.some((c) => /haze with distance/.test(c.what)));
  assert.match(blind.missing.join(" "), /near neutral target/);
});

// ---- Other scenes and bad input

test("light: textured patches, other sizes and other colours read the same", async () => {
  const s = await sceneDir();
  const grain = (x: number, y: number) => 1 + 0.25 * Math.sin(x * 12.9898 + y * 78.233);
  const make = (w: number, h: number, k: number, coat: Lin) => draw(w, h, (x, y) => {
    const f = grain(Math.floor((x / w) * 320), Math.floor((y / h) * 80)) * k;
    const c = [[0.3, 0.3, 0.3], [0.35, 0.2, 0.06], coat, [0.02, 0.03, 0.02]][Math.floor((4 * x) / w)];
    return paint([c[0] * f, c[1] * f, c[2] * f]);
  });
  await s.put("a.png", await make(320, 80, 1, [0.5, 0.06, 0.04]));
  await s.put("b.png", await make(640, 160, 2, [0.5, 0.06, 0.04]));
  const patch = (id: string, role: string, i: number, own: boolean) => ({ id, role, reference: { x: i * 80 + 8, y: 8, width: 64, height: 64 }, ...(own ? { current: { x: i * 160 + 16, y: 16, width: 128, height: 128 } } : {}) });
  const run = (b: string, own: boolean) => inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: "a.png" }, current: { image: b }, patches: [patch("grey", "neutral", 0, own), patch("ground", "lit", 1, own), patch("coat", "subject", 2, own), patch("hedge", "other", 3, own)] }));
  const r = await run("b.png", true);
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  near(check(r, "grey-brightness")!.q!.delta, 1, 0.05);
  // Nothing here is in the shade, so the key light alone fits as well: no exposure value may be proposed.
  assert.equal(r.causes[0].basis, "possible");
  assert.equal(r.causes[0].change, undefined);
  await assert.rejects(run("b.png", false), /needs its own box/);
  // Another coat only.
  await s.put("c.png", await make(320, 80, 1, [0.05, 0.3, 0.06]));
  const coat = await run("c.png", false);
  assert.equal(coat.causes.length, 1);
  assert.match(coat.causes[0].what, /"coat" is .*brighter and greener/);
});

test("light: a patch that something covers in part is not read as a change of light", async () => {
  const s = await sceneDir();
  const make = (cover: boolean) => draw(120, 60, (x, y) => (x > 60 ? paint([0.6, 0.6, 0.6]) : paint(cover && x < 28 && y < 60 ? [0.02, 0.02, 0.02] : [0.4, 0.4, 0.4])));
  await s.put("a.png", await make(false));
  await s.put("b.png", await make(true));
  const r = await inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: "a.png" }, current: { image: "b.png" }, patches: [{ id: "floor", role: "lit", reference: box(0) }, { id: "card", role: "neutral", reference: box(1) }] }));
  assert.equal(check(r, "floor-contrast")!.verdict, "fail");
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /"floor" changed inside/);
});

test("light: bad input is refused, see-through patches are unknown", async () => {
  await assert.rejects(go({}, {}, {}, []), /nothing to measure/);
  await assert.rejects(go({}, {}, {}, [ALL[0], ALL[0]]), /Two patches/);
  await assert.rejects(go({}, {}, {}, [{ id: "a", role: "neutral", reference: { x: 350, y: 0, width: 40, height: 40 } }]), /outside its picture/);
  await assert.rejects(go({}, {}, {}, [{ id: "a", role: "neutral", reference: { x: 5, y: 5, width: 3, height: 3 } }]), /fewer than 16 px/);
  const parse = (more: object) => lightSchema.safeParse({ version: 1, op: "light", reference: { image: "a" }, current: { image: "b" }, ...more }).success;
  assert.equal(parse({}), true);
  assert.equal(parse({ script: "x" }), false);
  assert.equal(parse({ display: "aces" }), false);
  assert.equal(parse({ patches: [{ id: "a", role: "neutral", reference: { x: NaN, y: 0, width: 5, height: 5 } }] }), false);
  assert.equal(parse({ patches: Array.from({ length: 25 }, (_, i) => ({ id: `p${i}`, role: "other", reference: box(0) })) }), false);
  const s = await sceneDir();
  await s.put("a.png", await draw(60, 60, () => [120, 120, 120, 0]));
  const r = await inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", reference: { image: "a.png" }, current: { image: "a.png" }, patches: [{ id: "card", role: "neutral", reference: box(0) }] }));
  assert.equal(r.verdict, "unknown");
});

test("light: small helpers", () => {
  assert.equal(follows([{ level: 1, s: 0 }, { level: 3, s: 2 }, { level: 2, s: 1 }], 0.1), true);
  assert.equal(follows([{ level: 1, s: 0 }, { level: 2, s: 2 }, { level: 3, s: 1 }], 0.1), false);
});

test("light: a typical answer stays short", async () => {
  const r = await go({}, { exposure: 0.5, parcel: [0.025, 0.06, 0.225], fill: 0.2 });
  const short = { verdict: r.verdict, headline: r.headline, failing: r.checks.filter((c) => c.verdict === "fail").slice(0, 5).map((c) => c.detail), causes: r.causes.slice(0, 3).map((c, i) => ({ what: c.what, basis: c.basis, because: c.because, or: c.or, ...(i ? {} : { test: c.test, change: c.change }) })) };
  assert.ok(JSON.stringify(short).length < 2600, `${JSON.stringify(short).length}`);
});

test("light: a light at another place is one cause, although the tilted card gets less of it", async () => {
  // The floor keeps its light, the card gets half (one stop). The shadow turned by 90 degrees around the same foot.
  const shadow = { reference: { contact: { x: 100, y: 30 }, tip: { x: 120, y: 30 } }, current: { contact: { x: 100, y: 30 }, tip: { x: 100, y: 50 } } };
  const r = await go({}, { card: [0.4, 0.4, 0.4] }, { shadow });
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes.length, 1, r.causes.map((c) => c.what).join(" | "));
  assert.match(r.causes[0].what, /^The key light comes from another direction: the shadow is turned 90 degrees clockwise/);
  assert.match(r.causes[0].because!, /"card" is 1 stops? darker .* faces another way/);
  assert.equal(check(r, "shadow-direction")!.verdict, "fail");
});

test("light: a shadow whose foot moved does not accuse the light alone", async () => {
  const shadow = { reference: { contact: { x: 100, y: 30 }, tip: { x: 150, y: 30 } }, current: { contact: { x: 80, y: 30 }, tip: { x: 120, y: 30 } } };
  const r = await go({}, {}, { shadow });
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes.length, 1);
  assert.equal(r.causes[0].basis, "possible");
  assert.match(r.causes[0].what, /0\.8 times as long in the picture, and its foot lies 20 px away: the camera or the object moved/);
  // The same length change around the same foot is about the light.
  const same = await go({}, {}, { shadow: { ...shadow, current: { contact: { x: 100, y: 30 }, tip: { x: 140, y: 30 } } } });
  assert.match(same.causes[0].what, /the key light stands higher/);
});

// ---- What only looks like a fit, and causes that exclude each other

test("light: a tenth of a patch under a black strip fails, new grain does not", async () => {
  const s = await sceneDir();
  // Box 0 is 40 px wide from x = 10: a strip of 4 px is a tenth of it.
  const make = (strip: number, seed: number) => draw(120, 60, (x, y) => (x >= 60 ? paint([0.6, 0.6, 0.6]) : x < 10 + strip ? [0, 0, 0, 255] : paint([0, 1, 2].map(() => 0.3 * (1 + 0.2 * Math.sin(x * 12.9898 + y * 78.233 + seed))) as unknown as Lin)));
  await s.put("a.png", await make(0, 0));
  await s.put("strip.png", await make(4, 0));
  await s.put("grain.png", await make(0, 2));
  const run = (b: string) => inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: "a.png" }, current: { image: b }, patches: [{ id: "floor", role: "lit", reference: box(0) }, { id: "card", role: "neutral", reference: box(1) }] }));
  const r = await run("strip.png");
  assert.equal(check(r, "floor-brightness")!.verdict, "pass", "the middle did not move");
  assert.equal(check(r, "floor-contrast")!.verdict, "fail");
  assert.deepEqual([r.verdict, r.causes.length], ["fail", 1]);
  assert.match(r.causes[0].what, /"floor" changed inside/);
  assert.equal((await run("grain.png")).verdict, "pass");
});

test("light: a patch that can be seen through is no fit", async () => {
  const s = await sceneDir();
  // A quarter of the box: 10 of its 40 columns.
  const make = (gone: number) => draw(60, 60, (x) => [120, 120, 120, x < 10 + gone ? 0 : 255]);
  await s.put("a.png", await make(0));
  await s.put("b.png", await make(10));
  const run = (a: string) => inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: a }, current: { image: "b.png" }, patches: [{ id: "card", role: "neutral", reference: box(0) }] }));
  const r = await run("a.png");
  assert.deepEqual([check(r, "card-hidden")!.q!.reference, check(r, "card-hidden")!.q!.value], [0, 0.25]);
  assert.match(r.causes[0].what, /see-through/);
  const both = await run("b.png");
  assert.deepEqual([both.verdict, check(both, "card-hidden")!.verdict], ["unknown", "unknown"]);
});

test("light: the shadow itself is compared, not only its marks", async () => {
  const s = await sceneDir();
  await s.put("a.png", await step(4, 0.6, 0.15));
  await s.put("weak.png", await step(4, 0.6, 0.45));
  await s.put("flat.png", await step(4, 0.6, 0.6));
  const side = (edge: boolean, dx = 0) => ({ contact: { x: 100 + dx, y: 60 }, tip: { x: 140 + dx, y: 60 }, ...(edge ? { edge: { from: { x: 50, y: 60 }, to: { x: 150, y: 60 } } } : {}) });
  const run = (b: string, edge: boolean, dx = 0) => inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", display: "srgb", reference: { image: "a.png" }, current: { image: b }, shadow: { reference: side(edge), current: side(edge, dx) } }));
  // 0.15 / 0.6 and 0.45 / 0.6.
  const weak = await run("weak.png", true);
  near(check(weak, "shadow-depth")!.q!.reference, 0.25, 0.01);
  near(check(weak, "shadow-depth")!.q!.value, 0.75, 0.01);
  assert.equal(weak.causes.length, 1);
  assert.match(weak.causes[0].what, /shadow is weaker/);
  assert.equal(weak.causes[0].basis, "possible");
  // The same length and direction, 30 px further right.
  const foot = await run("a.png", false, 30);
  assert.equal(check(foot, "shadow-foot")!.q!.delta, 30);
  assert.match(foot.causes[0].what, /foot of the shadow lies 30 px away/);
  // Marks on empty ground show nothing, and marks alone say nothing about depth.
  const flat = await run("flat.png", false);
  assert.equal(flat.verdict, "unknown");
  assert.match(flat.missing.join(" "), /shadow that can be seen/);
  const marks = await run("a.png", false);
  assert.match(marks.headline, /the marks of the shadow compared/);
  assert.match(marks.notes.join(" "), /not how dark or soft/);
});

test("light: exposure and fill light that changed together are both named", async () => {
  // Exposure 1 stop down, fill doubled: the shade stands (0.5 * 2), the card falls by log2(0.9 / 0.8 / 2) = -0.83.
  const r = await go({}, { exposure: 0.5, fill: 0.2 }, {}, [...ALL, SIGN]);
  assert.equal(check(r, "under-brightness")!.verdict, "pass");
  near(check(r, "card-brightness")!.q!.delta, -0.83, 0.02);
  assert.equal(r.causes.length, 2, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /whole picture is (1|0.99|1.01) stops? darker: the exposure differs/);
  near(r.causes[0].change!.from, -1, 0.03);
  assert.match(r.causes[1].what, /fill or ambient light is too strong: the shade "under" is (1|0.99|1.01) stops? brighter than the exposure explains/);
});

test("light: a curve that lifts the middle and holds black and white is a curve, not a lamp", async () => {
  // 1.3 l^0.8 / (l^0.8 + 0.3) against plain light: dark parts gain, bright parts lose.
  const r = await go({}, { curve: (l) => (1.3 * l ** 0.8) / (l ** 0.8 + 0.3) });
  assert.match(r.causes[0].what, /curve from light to picture differs/);
  assert.equal(r.causes[0].basis, "possible");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
});

test("light: a key light of another colour is one cause", async () => {
  const r = await go({}, { keyLamp: [1, 0.8, 0.5] });
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /key light .*another colour.*warmer.*shade did not change/);
});

test("light: a surface that faces away from a weaker key light is explained by it", async () => {
  // Card: (0.35 + 0.1) / 0.8 = -0.83 stops. Parcel with 0.3 of the key light: 0.205 / 0.31 = -0.6 stops.
  const r = await go({ facing: 0.3 }, { facing: 0.3, key: 0.35 });
  near(check(r, "parcel-brightness")!.q!.delta, -0.6, 0.03);
  assert.match(r.causes[0].what, /key light is too weak/);
  assert.equal(r.causes[0].basis, "likely");
  assert.equal(r.causes.length, 2);
  assert.match(r.causes[1].what, /"parcel" .*same lamp explains that/);
  assert.equal(r.causes[1].basis, "possible");
  assert.doesNotMatch(r.headline, /1 more difference/);
});

test("light: exposure is no fact without a shade patch or without a range of levels", async () => {
  // Only what the key light hits: a weaker key light alone looks like less exposure.
  const lit = await go({}, { key: 0.3 }, {}, without("under", "sky"));
  assert.equal(lit.causes[0].basis, "possible");
  assert.ok(lit.causes[0].or!.some((x) => /Only the key light/.test(x)));
  assert.equal(lit.causes[0].change, undefined);
  assert.match(lit.missing.join(" "), /patch in the shade/);
  // Levels from 0.105 to 0.3 of full light are 1.5 stops: too close together to show a curve.
  const close: Look = { key: 0.4, fill: 0.3, card: [0.4, 0.4, 0.4], floor: [0.35, 0.35, 0.35], sign: [0.3, 0.3, 0.3] };
  const r = await go(close, { ...close, exposure: 0.5 }, {}, [...without("parcel", "sky"), SIGN]);
  assert.equal(r.causes[0].basis, "likely");
  assert.ok(r.causes[0].or!.some((x) => /tone curve/.test(x)));
});

test("light: behind a tone curve a repainted parcel stays its own cause, and nothing is given in stops", async () => {
  const curve = (l: number) => (1.2 * l) / (l + 0.2);
  for (const exposure of [1, 0.5]) {
    const r = await go({ curve }, { curve, exposure, parcel: [0.45, 0.12, 0.05] }, { display: "tone-mapped" });
    const own = r.causes.find((c) => /"parcel"/.test(c.what))!;
    assert.match(own.what, /warmer/);
    assert.equal(own.basis, "likely");
    assert.equal(r.causes.length, exposure === 1 ? 1 : 2, JSON.stringify(r.causes));
    assert.doesNotMatch(JSON.stringify([r.headline, r.checks, r.causes, r.data]), /stops?\b(?!":0\.1)/);
    // 0.8 * 0.8 = 0.64 of full light, through the curve.
    near(check(r, "card-brightness")!.q!.reference, code(curve(0.64)), 1);
  }
});

test("light: a large patch is measured from plain counts", () => {
  // Every value from 0 to 255 fills two of 512 columns. The middle lies between 127 and 128, five percent in 12.
  const data = new Uint8Array(512 * 512 * 4);
  for (let i = 0; i < 512 * 512; i++) data.set([(i % 512) >> 1, (i % 512) >> 1, (i % 512) >> 1, 255], i * 4);
  const p = measurePatch({ data, width: 512, height: 512 } as Parameters<typeof measurePatch>[0], { x: 0, y: 0, width: 512, height: 512 }, "It", "linear");
  near(p.rgb[0], 127.5 / 255, 1e-9);
  near(p.q[2], 127.5 / 255, 1e-9);
  near(p.q[0], 12 / 255, 1e-9);
  near(p.clipped, 2 / 256, 1e-9);
});
