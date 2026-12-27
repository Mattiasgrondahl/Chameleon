import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { runCheck } from "../src/checks/run.js";
import { extentOf, overlap, type Mask } from "../src/scene/common.js";
import { axesOf, boxProjection, markerScale, modelSchema, inspectModel } from "../src/scene/model.js";
import { worked } from "../scripts/scene-loop.js";
import { boxView, draw, drawMask, sceneDir, type Box3 } from "./scene-fixtures.js";

const TORSO: Box3 = { w: 2, h: 3, d: 1.2 };
const THIN: Box3 = { w: 2, h: 3, d: 0.6 };
const YAW = { front: 0, side: 90, oblique: 45 } as const;
type ViewName = keyof typeof YAW;

async function setup(ref: Box3[], cur: Box3[], views: ViewName[], more: { zoomSide?: number; markers?: boolean } = {}) {
  const s = await sceneDir();
  const list = [];
  for (const v of views) {
    const zoom = v === "side" ? (more.zoomSide ?? 1) : 1;
    await s.put(`ref/${v}.png`, await boxView(ref, YAW[v], { size: 800 }));
    await s.put(`now/${v}.png`, await boxView(cur, YAW[v], { size: 800, ppu: 100 * zoom }));
    const marks = (k: number) => ({ markers: { a: { x: 400 - 180 * k, y: 390 }, b: { x: 400 + 180 * k, y: 390 } } });
    list.push({ id: v, projection: "orthographic", yaw: YAW[v], pixelsPerUnit: 100, reference: { image: `ref/${v}.png`, ...(more.markers ? marks(1) : {}) }, current: { image: `now/${v}.png`, ...(more.markers ? marks(zoom) : {}) } });
  }
  return { ...s, views: list };
}
const go = async (ref: Box3[], cur: Box3[], views: ViewName[], spec: object = {}, more = {}) => {
  const s = await setup(ref, cur, views, more);
  return inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views: s.views, ...spec }));
};
const verdictOf = (r: { checks: { id: string; verdict: string }[] }, id: string) => r.checks.find((c) => c.id === id)?.verdict;

test("model: a front view that looks perfect hides a wrong depth, and the side view names it", async () => {
  const front = await go([TORSO], [THIN], ["front"]);
  assert.equal(front.verdict, "pass");
  assert.match(front.notes.join(" "), /No view shows the depth/);
  assert.match(front.missing.join(" "), /side view/);
  const both = await go([TORSO], [THIN], ["front", "side"]);
  assert.equal(both.verdict, "fail");
  const side = both.checks.find((c) => c.id === "side-width")!;
  assert.deepEqual([side.q!.value, side.q!.reference, side.q!.delta], [60, 120, -60]);
  assert.equal(verdictOf(both, "side-height"), "pass");
  assert.equal(verdictOf(both, "front-width"), "pass");
  assert.deepEqual(both.causes[0].change, { control: "depth", from: 0.6, to: 1.2, unit: "unit" });
  assert.equal(both.causes.length, 1);
  assert.match(both.headline, /Front fits\. The depth is 0\.6 unit; the reference has 1\.2/);
  assert.equal((both.data.views as { overlapAsRendered: number }[])[1].overlapAsRendered, 0.5);
});

test("model: zooming the side camera until the width fits does not pass, with or without marked points", async () => {
  for (const markers of [false, true]) {
    const r = await go([TORSO], [THIN], ["front", "side"], {}, { zoomSide: 2, markers });
    assert.equal(r.verdict, "fail");
    assert.equal(verdictOf(r, "side-width"), "pass", "the trick makes the width fit");
    assert.equal(verdictOf(r, "side-height"), "fail");
    assert.equal(r.causes[0].change!.control, "camera-scale:side");
    assert.equal(r.causes[0].change!.from, 2);
    // The wrong depth stays visible behind the camera.
    assert.deepEqual(r.causes[1].change, { control: "depth", from: 0.6, to: 1.2, unit: "unit" });
  }
});

test("model: a view kept apart catches a result that fits the other views only", async () => {
  // Two crossed walls have the front and the side outline of the box, but not its form.
  const crossed: Box3[] = [{ w: 2, h: 3, d: 0.1 }, { w: 0.1, h: 3, d: 1.2 }];
  const r = await go([TORSO], crossed, ["front", "side", "oblique"], { confirm: ["oblique"] });
  assert.equal(verdictOf(r, "front-width"), "pass");
  assert.equal(verdictOf(r, "side-width"), "pass");
  assert.equal(r.verdict, "fail");
  assert.equal(r.data.confirmed, "fail");
  assert.deepEqual(r.causes, [], "the view kept apart is not used for a cause");
  assert.match(r.headline, /Front and side fit, but/);
  const right = await go([TORSO], [TORSO], ["front", "side", "oblique"], { confirm: ["oblique"] });
  assert.equal(right.verdict, "pass");
  assert.equal(right.data.confirmed, "pass");
  assert.deepEqual(right.causes, []);
});

test("model: a flat picture on a plane is called flat", async () => {
  const r = await go([TORSO], [{ w: 2, h: 3, d: 0.02 }], ["front", "side"]);
  assert.match(r.causes[0].what, /The model is flat/);
  const gone = await go([TORSO], [{ w: 2, h: 3, d: 0.001 }], ["front", "side"]);
  assert.equal(verdictOf(gone, "side-seen"), "fail");
  assert.equal(gone.verdict, "fail");
});

test("model: everything smaller is a scale only when marked points kept their distance", async () => {
  const small: Box3 = { w: 1.6, h: 2.4, d: 0.96 };
  const open = await go([TORSO], [small], ["front", "side"]);
  assert.equal(open.causes[0].basis, "possible");
  assert.ok(open.causes[0].or!.some((x) => /cameras/.test(x)));
  const known = await go([TORSO], [small], ["front", "side"], {}, { markers: true });
  assert.equal(known.causes[0].basis, "measured");
  assert.deepEqual(known.causes[0].change, { control: "scale", from: 0.8, to: 1, unit: "times" });
});

test("model: an antenna on the wrong shoulder is a mirrored model, a missing one is a missing piece", async () => {
  const left: Box3 = { w: 0.1, h: 0.6, d: 0.1, x: -0.7, y: 1.8 };
  const r = await go([TORSO, left], [TORSO, { ...left, x: 0.7 }], ["front"]);
  assert.match(r.causes[0].what, /mirrored left to right/);
  const gone = await go([TORSO, left], [TORSO], ["front", "side"]);
  assert.match(gone.causes[0].what, /Something is missing in the upper left part/);
  assert.equal(gone.causes.length, 1, "seen from two sides, told once; the height of the box is not blamed");
});

test("model: missing views, empty pictures and cut subjects are never a fit", async () => {
  const s = await setup([TORSO], [TORSO], ["front"]);
  const run = (spec: object) => inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", ...spec }));
  const miss = await run({ views: s.views, required: ["front", "side"] });
  assert.equal(miss.verdict, "unknown");
  await s.put("empty.png", await drawMask(800, 800, () => false));
  await s.put("cut.png", await drawMask(800, 800, (x, y) => x > 300 && x < 500 && y > 500));
  const view = (reference: string, current: string) => ({ views: [{ id: "front", reference: { image: reference }, current: { image: current } }] });
  assert.equal((await run(view("empty.png", "empty.png"))).verdict, "unknown");
  assert.equal((await run(view("empty.png", "now/front.png"))).verdict, "unknown");
  assert.equal((await run(view("ref/front.png", "empty.png"))).verdict, "fail");
  assert.equal((await run(view("cut.png", "cut.png"))).verdict, "unknown");
  assert.equal((await run({ views: [{ id: "front", reference: { image: "ref/front.png" } }] })).verdict, "unknown");
  const poses = await run({ views: [{ id: "front", reference: { image: "ref/front.png", pose: "stand" }, current: { image: "now/front.png", pose: "step" } }] });
  assert.equal(poses.verdict, "unknown");
  await s.put("opaque.png", await draw(50, 50, () => [9, 9, 9, 255]));
  await assert.rejects(run(view("opaque.png", "opaque.png")), /opaque picture/);
});

test("model: swapped file names are recognised", async () => {
  const s = await setup([TORSO], [TORSO], ["front", "side"]);
  const [f, d] = s.views;
  [f.current, d.current] = [d.current, f.current];
  const r = await inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views: s.views }));
  assert.match(r.causes[0].what, /are swapped/);
});

test("model: parts of an id picture are measured one by one, and a second mistake stays", async () => {
  const s = await sceneDir();
  const paint = (torso: number, parcel: number) => draw(400, 400, (x, y) => (Math.abs(x - 200) < torso / 2 && y > 60 && y < 260 ? [0, 0, 255, 255] : Math.abs(x - 200) < parcel / 2 && y >= 260 && y < 340 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  await s.put("a.png", await paint(120, 160));
  await s.put("b.png", await paint(60, 130));
  const r = await inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", parts: [{ id: "torso", color: [0, 0, 255] }, { id: "parcel", color: [255, 0, 0] }], views: [{ id: "side", projection: "orthographic", yaw: 90, pixelsPerUnit: 100, reference: { image: "a.png" }, current: { image: "b.png" } }] }));
  assert.deepEqual(r.causes.map((c) => c.change?.control), ["torso.depth", "parcel.depth"]);
});

test("model: pictures of another scale compare in scene units, not in px", async () => {
  const s = await sceneDir();
  await s.put("a.png", await boxView([TORSO], 90, { size: 512, ppu: 100 }));
  await s.put("b.png", await boxView([TORSO], 90, { size: 1024, ppu: 200 }));
  await s.put("c.png", await boxView([THIN], 90, { size: 1024, ppu: 200 }));
  const run = (image: string) => inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views: [{ id: "side", projection: "orthographic", yaw: 90, reference: { image: "a.png", pixelsPerUnit: 100 }, current: { image, pixelsPerUnit: 200 } }] }));
  assert.equal((await run("b.png")).verdict, "pass");
  assert.deepEqual((await run("c.png")).causes[0].change, { control: "depth", from: 0.6, to: 1.2, unit: "unit" });
});

test("model: a flat picture with a hidden part is one mistake, not a zoomed camera", async () => {
  // From the side the raised box behind the body adds height. In the flat copy it lies in the same plane,
  // and from the side it is missing altogether.
  const s = await sceneDir();
  const [BODY, TOP] = [[40, 90, 200, 255], [200, 40, 40, 255]] as const;
  const picture = (bodyWide: number, topWide: number) =>
    draw(400, 400, (x, y) => (topWide && y > 60 && y <= 120 && Math.abs(x - 200) < topWide / 2 ? [...TOP] : y > 120 && y <= 320 && Math.abs(x - 200) < bodyWide / 2 ? [...BODY] : [0, 0, 0, 0]));
  await s.put("r/front.png", await picture(160, 60));
  await s.put("c/front.png", await picture(160, 60));
  await s.put("r/side.png", await picture(100, 40));
  await s.put("c/side.png", await picture(2, 0));
  const views = [["front", 0], ["side", 90]].map(([id, yaw]) => ({ id, yaw, projection: "orthographic", pixelsPerUnit: 100, reference: { image: `r/${id}.png` }, current: { image: `c/${id}.png` } }));
  const parts = [{ id: "body", color: [40, 90, 200] }, { id: "top", color: [200, 40, 40] }];
  const r = await inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views, parts }));
  assert.equal(r.verdict, "fail");
  assert.match(r.causes[0].what, /The model is flat: its depth is 0\.02 unit, the reference has 1\b/);
  assert.ok(!r.causes.some((c) => /camera of the view/.test(c.what)), r.causes.map((c) => c.what).join(" | "));
  assert.equal(r.causes.filter((c) => /flat/.test(c.what)).length, 1);
});

test("model: without a scale the answer stays in the picture", async () => {
  const s = await setup([TORSO], [THIN], ["side"]);
  delete (s.views[0] as { pixelsPerUnit?: number }).pixelsPerUnit;
  const r = await inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views: s.views }));
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes[0].basis, "possible");
  assert.ok(!r.causes[0].change);
  assert.match(r.missing.join(" "), /pixelsPerUnit/);
});

test("model: the same picture twice gives no findings, round shapes and holes included", async () => {
  const s = await sceneDir();
  const ring = (r: number) => drawMask(300, 300, (x, y) => Math.hypot(x - 150, y - 150) < 100 && Math.hypot(x - 150, y - 150) > r);
  await s.put("a.png", await ring(12));
  await s.put("b.png", await ring(0));
  const run = (image: string) => inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views: [{ id: "front", reference: { image: "a.png" }, current: { image } }] }));
  const same = await run("a.png");
  assert.equal(same.verdict, "pass");
  assert.deepEqual(same.causes, []);
  const closed = await run("b.png");
  assert.equal(closed.verdict, "fail", "a closed hole changes no size, but the form");
  assert.match(closed.causes[0].what, /fills a gap in the middle/);
});

test("model: small arithmetic that can be checked by hand", () => {
  assert.deepEqual(axesOf(0, 0), { x: "width", y: "height" });
  assert.deepEqual(axesOf(-90, 0), { x: "depth", y: "height" });
  assert.deepEqual(axesOf(45, 0), { y: "height" });
  assert.deepEqual(axesOf(0, 90), { x: "width", y: "depth" });
  assert.deepEqual(axesOf(undefined, 0), {});
  assert.ok(Math.abs(boxProjection(2, 1.2, 45, 100)! - 160 * Math.SQRT2) < 1e-9);
  assert.equal(boxProjection(2, 0, 45, 100), undefined);
  assert.equal(markerScale({ a: { x: 0, y: 0 } }, { a: { x: 0, y: 0 } }), undefined);
  const m = (bits: number[]): Mask => ({ width: bits.length, height: 1, bits: Uint8Array.from(bits) });
  assert.equal(overlap(m([0]), m([0])), undefined);
  assert.equal(overlap(m([1, 1, 1, 1]), m([0, 1, 1, 0])), 0.5);
  assert.equal(extentOf(m([0, 0])), undefined);
});

test("model: the check runner gives a short answer, and the report and the file hold the rest", async () => {
  const s = await setup([TORSO], [THIN], ["front", "side", "oblique"]);
  const r = await runCheck(s.ctx, "scene", { version: 1, op: "model", views: s.views, confirm: ["oblique"] });
  assert.equal(r.verdict, "fail");
  assert.equal(r.details.confirmed, "fail");
  assert.ok(JSON.stringify(r).length / 3.5 < 650, `${Math.round(JSON.stringify(r).length / 3.5)} tokens`);
  const page = await readFile(join(s.ctx.outDir, r.page), "utf8");
  assert.match(page, /type="radio"/);
  assert.doesNotMatch(page, /<script/);
  const file = JSON.parse(await readFile(join(s.ctx.outDir, r.file), "utf8"));
  assert.equal(file.measured.views.length, 3);
  await assert.rejects(runCheck(s.ctx, "scene", { version: 1, op: "mdoel" }), /no op "mdoel"/);
  await assert.rejects(runCheck(s.ctx, "scene", { version: 1, op: "model", views: s.views, script: "x" }), /not valid/);
});

test("model: a turned model is not told as two wrong sizes", async () => {
  // Turned by 10 degrees, a box of 2 x 1.2 looks 2 cos + 1.2 sin = 2.178 wide and 1.2 cos + 2 sin = 1.529 deep.
  const turned = async (views: ViewName[], cur: (yaw: number) => Promise<Buffer>) => {
    const s = await setup([TORSO], [TORSO], views);
    for (const v of views) await s.put(`now/${v}.png`, await cur(YAW[v]));
    return inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views: s.views }));
  };
  const by10 = (yaw: number) => boxView([TORSO], yaw + 10, { size: 800 });
  const open = await turned(["front", "side"], by10);
  assert.match(open.causes[0].what, /The model is turned by about 10 degrees/);
  assert.equal(open.causes[0].basis, "likely");
  assert.match(open.causes[0].or!.join(), /both wrong/);
  assert.ok(!open.causes.some((c) => c.change), "no size is proposed");
  // The view between the two settles it, one way or the other.
  const settled = await turned(["front", "side", "oblique"], by10);
  assert.match(settled.causes[0].what, /turned by about 10 degrees/);
  assert.equal(settled.causes[0].or, undefined);
  const larger = await turned(["front", "side", "oblique"], (yaw) => boxView([{ w: 2.18, h: 3, d: 1.53 }], yaw, { size: 800 }));
  assert.deepEqual(larger.causes.map((c) => c.change?.control), ["depth", "width"]);
});

test("model: views that disagree about one height give no size, and a mark settles it", async () => {
  // The model is 3.6 high instead of 3, and the side camera shows everything 1.25 times as large: 3.6 against 4.5.
  const tall: Box3 = { ...TORSO, h: 3.6 };
  const open = await go([TORSO], [tall], ["front", "side"], {}, { zoomSide: 1.25 });
  assert.match(open.causes[0].what, /"front" and "side" disagree about one height: 3\.6 and 4\.5 unit, the reference has 3/);
  assert.ok(!open.causes.some((c) => c.change));
  assert.deepEqual(open.data.sizes, []);
  const marked = await go([TORSO], [tall], ["front", "side"], {}, { zoomSide: 1.25, markers: true });
  assert.deepEqual(marked.causes.slice(0, 2).map((c) => c.change!.control), ["camera-scale:side", "height"]);
  assert.deepEqual([marked.causes[1].change!.from, marked.causes[1].change!.to], [3.6, 3]);
  // One view that fits is a weak witness: its camera may be the one that is off.
  const pair = await go([TORSO], [TORSO], ["front", "side"], {}, { zoomSide: 1.25 });
  assert.match(pair.causes[0].or![0], /camera of "front" is the one that is off/);
});

test("model: what was not looked at is never a fit", async () => {
  const s = await sceneDir();
  const scene = (right: number) => draw(300, 200, (x, y) => (x > 40 && x < 100 && y > 50 && y < 150 ? [0, 0, 255, 255] : x > 120 && x < right && y > 50 && y < 150 ? [255, 0, 0, 255] : [90, 90, 90, 255]));
  await s.put("a.png", await scene(160));
  await s.put("b.png", await scene(220));
  const run = (side: object, spec: object = {}) => inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views: [{ id: "front", reference: { image: "a.png", ...side }, current: { image: "b.png", ...side } }], ...spec }));
  // A part whose colour is in no picture.
  const r = await run({}, { parts: [{ id: "body", color: [0, 0, 255] }, { id: "parcel", color: [255, 128, 0] }] });
  assert.equal(r.verdict, "unknown");
  assert.match(r.missing.join(" "), /colour of the part "parcel"/);
  // A polygon only says where to look.
  const polygon = [[20, 20], [280, 20], [280, 180], [20, 180]];
  await assert.rejects(run({ polygon }), /only limits where to look/);
  await assert.rejects(run({ polygon, foreground: "polygon" }), /never be read/);
  const red = { foreground: { color: [255, 0, 0] } };
  assert.equal((await run({ ...red, polygon })).verdict, "fail");
  // Both reds go on to the right of this one, so neither size is known.
  const tight = await run({ ...red, polygon: [[110, 20], [150, 20], [150, 180], [110, 180]] });
  assert.equal(tight.verdict, "unknown");
  assert.match(tight.checks.find((c) => c.id === "front-cut")!.detail, /goes on outside the polygon/);
  // One view compared, two not.
  const some = await run(red, { views: [{ id: "front", reference: { image: "a.png", ...red }, current: { image: "a.png", ...red } }, { id: "side", reference: { image: "a.png" } }], required: ["front"] });
  assert.equal(some.headline, "The outline fits in the one view. Not compared: side.");
});

test("model: stray pixels, small units and coarse pictures change no size", async () => {
  const s = await sceneDir();
  const ball = (speck: boolean) => drawMask(400, 400, (x, y) => Math.hypot(x - 200, y - 200) < 80 || (speck && x > 20 && x < 21 && y > 200 && y < 201));
  await s.put("ball.png", await ball(false));
  await s.put("speck.png", await ball(true));
  const run = (a: object, b: object) => inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", unit: "m", views: [{ id: "front", projection: "orthographic", yaw: 0, reference: a, current: b }] }));
  const speck = await run({ image: "ball.png" }, { image: "speck.png" });
  assert.equal(speck.verdict, "pass");
  assert.match(speck.notes.join(" "), /1 speck of less than 4 px was left out of the current picture/);
  // 60000 px per m: 204 px are 0.0034 m, 156 px are 0.0026 m.
  const bar = (w: number) => drawMask(400, 400, (x, y) => x > 100 && x < 100 + w && y > 100 && y < 300);
  await s.put("204.png", await bar(204));
  await s.put("156.png", await bar(156));
  const small = await run({ image: "204.png", pixelsPerUnit: 60000 }, { image: "156.png", pixelsPerUnit: 60000 });
  assert.match(small.causes[0].what, /The width is 0\.0026 m; the reference has 0\.0034/);
  assert.deepEqual([small.causes[0].change!.from, small.causes[0].change!.to], [0.0026, 0.0034]);
  // The same box at 400 and at 90 px per unit: one px of the coarse picture is 4.4 px of the fine one.
  const box: Box3 = { w: 1.03, h: 1.71, d: 0.87 };
  await s.put("fine.png", await boxView([box], 0, { size: 1000, ppu: 400 }));
  await s.put("coarse.png", await boxView([box], 0, { size: 225, ppu: 90 }));
  const mixed = await run({ image: "fine.png", pixelsPerUnit: 400 }, { image: "coarse.png", pixelsPerUnit: 90 });
  assert.equal(mixed.verdict, "pass");
  assert.deepEqual(mixed.causes, []);
  await assert.rejects(run({ image: "ball.png", pixelsPerUnit: 1e6 }, { image: "ball.png", pixelsPerUnit: 1 }), /Render both pictures at about the same size/);
});

test("model: only a view from another direction confirms", async () => {
  const s = await setup([TORSO], [TORSO], ["front", "side"]);
  const back = { ...s.views[0], id: "back", yaw: 180, reference: { image: "ref/back.png" }, current: { image: "now/back.png" } };
  for (const f of ["ref", "now"]) await s.put(`${f}/back.png`, await boxView([TORSO], 0, { size: 800 }));
  const run = (views: object[], confirm: string[]) => inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views, confirm }));
  const dull = await run([...s.views, back], ["back"]);
  assert.equal(dull.verdict, "pass");
  assert.equal(dull.data.confirmed, "unknown");
  assert.match(dull.headline, /confirms nothing/);
  assert.equal((await run([s.views[0]], ["front"])).verdict, "unknown", "nothing is left that could be confirmed");
  // What a script writes for 90 degrees after a trip through 32-bit numbers.
  assert.deepEqual(axesOf((Math.fround(Math.PI / 2) * 180) / Math.PI, 1e-6), { x: "depth", y: "height" });
  // Names that become one file name keep their own pictures.
  const twins = await run([{ ...s.views[0], id: "arm_l" }, { ...s.views[1], id: "arm-l" }], []);
  assert.equal(new Set(twins.films!.flatMap((f) => f.frames.map((x) => x.evidence))).size, 4);
});

test("correction loop: a change counts only when what it changed was measured again and fits", () => {
  const size = (axis: string, value: number, reference: number, view: string) => ({ axis, value, reference, slack: 0.02, fits: Math.abs(value - reference) <= 0.02, views: [view] });
  const seen = (sizes: ReturnType<typeof size>[], more: object = {}) => ({ blind: new Set<string>(), sizes, broken: new Set(["side"]), wanted: new Set<string>(), ...more });
  const before = seen([size("width", 2, 2, "front"), size("depth", 0.6, 1.2, "side")], { wanted: new Set(["depth"]) });
  const good = [size("width", 2, 2, "front"), size("depth", 1.2, 1.2, "side")];
  assert.equal(worked("depth", before, seen(good, { broken: new Set() })), true);
  assert.equal(worked("depth", before, seen([good[0]], { blind: new Set(["side"]) })), false, "no picture");
  assert.equal(worked("depth", before, seen([good[0]])), false, "nobody measured it");
  assert.equal(worked("depth", before, seen([size("width", 1.5, 2, "front"), good[1]])), false, "another size got worse");
  assert.equal(worked("depth", before, seen(good, { broken: new Set(["front"]) })), false, "a view that fitted broke");
});

test("model: a piece that moved is not told as a piece that is only missing", async () => {
  const at = (y: number): Box3 => ({ w: 0.6, h: 0.6, d: 0.6, x: 1.3, y });
  const r = await go([TORSO, at(1)], [TORSO, at(-1)], ["front"]);
  assert.match(r.headline, /seems to sit elsewhere.*missing in the upper right.*sticks out in the lower right/);
  // The other piece is as large as the first one, so it is not called smaller.
  const shape = r.checks.find((c) => c.id.endsWith("-shape"))!.detail;
  assert.match(shape, /and 1 more difference\)/);
});
