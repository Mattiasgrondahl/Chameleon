// The checks that need no page: verdicts, regions, style rules, game screens, motion and framing.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { loadImage } from "../src/compare.js";
import { approve } from "../src/checks/baseline.js";
import { breakDown, disassemble, disassembleSchema } from "../src/checks/disassemble.js";
import { exportSchema, gameSchema, inferAxis, inspectGame, nodeBox, parseExport } from "../src/checks/game.js";
import { followBox, inspectMotion, largestDifference, motionSchema, sampleBetween, shapeOf } from "../src/checks/motion.js";
import type { CheckContext } from "../src/checks/page.js";
import { matchPaint, paintRegions } from "../src/checks/paint.js";
import { framing, inspectScene, sceneSchema } from "../src/checks/scene.js";
import { measureRegion, styleSchema, visualStyle } from "../src/checks/style.js";
import { combineRequired, iou, rasterCrop, summarizeChecks, toLogical, toRaster } from "../src/checks/verdict.js";
import type { DomElement, Rect } from "../src/types.js";
import { rects } from "./checks-fixtures.js";

let dir = "";
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-image-"));
});
after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
const ctx = (): CheckContext => ({ baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => resolve(dir, p), pageUrl: (u) => u });
const save = async (name: string, png: Buffer) => {
  await writeFile(join(dir, name), png);
  return name;
};
const json = async (name: string, value: unknown) => save(name, Buffer.from(JSON.stringify(value)));

test("verdicts: nothing seen is never a pass", () => {
  assert.equal(combineRequired([]), "unknown");
  assert.equal(combineRequired(["pass", "skipped"]), "unknown");
  assert.equal(combineRequired(["unknown", "fail"]), "fail");
  assert.equal(combineRequired(["pass", "pass"]), "pass");
  const c = (verdict: "pass" | "fail" | "unknown" | "skipped", optional = false) => ({ id: "x", verdict, detail: "", optional });
  assert.deepEqual(summarizeChecks([c("fail"), c("unknown"), c("pass")]), { verdict: "fail", failed: 1, unknown: 1, passed: 1 });
  assert.equal(summarizeChecks([c("pass"), c("skipped", true)]).verdict, "pass");
  assert.equal(summarizeChecks([c("skipped", true)]).verdict, "unknown");
});

test("mapping: a 2x crop, there and back, and bad input", () => {
  const m = { originX: 20, originY: 20, pixelsPerUnit: 2 };
  const b = { x: 220, y: 100, width: 160, height: 80 };
  assert.deepEqual(toLogical(b, m), { x: 100, y: 40, width: 80, height: 40 });
  assert.deepEqual(toRaster(toLogical(b, m), m), b);
  assert.throws(() => toLogical(b, { ...m, pixelsPerUnit: 0 }), RangeError);
  assert.throws(() => toLogical({ ...b, width: NaN }, m), RangeError);
  assert.deepEqual(rasterCrop({ x: -3.5, y: 1.2, width: 10, height: 2 }, { width: 5, height: 5 }), { x: 0, y: 1, width: 5, height: 3 });
  assert.equal(rasterCrop({ x: 9, y: 0, width: 5, height: 5 }, { width: 5, height: 5 }), undefined);
});

const el = (index: number, box: Rect, color: string, parent = 0): DomElement => ({ index, parent, depth: 1, selector: `e${index}`, tag: "i", box, isLeaf: true, text: "", style: { backgroundColor: color, borderTopWidth: "0px" } as DomElement["style"] });

test("paint: equal tiles each get their own region, and a missing one leaves the group unmatched", async () => {
  const at = (n: number, y: number, step: number) => Array.from({ length: n }, (_, i) => ({ x: 10 + i * step, y, w: 40, h: 30, fill: "#cc3344" }));
  const now = await loadImage(await rects(400, 200, "#ffffff", at(4, 20, 50)));
  const then = await loadImage(await rects(400, 200, "#ffffff", at(4, 90, 70)));
  const els = at(4, 20, 50).map((r, i) => el(i + 1, { x: r.x, y: r.y, width: r.w, height: r.h }, "rgb(204, 51, 68)"));
  const m = matchPaint(els, paintRegions(now), paintRegions(then), now).matches;
  assert.deepEqual([...m.values()].map((x) => x.then.x), [10, 80, 150, 220]);
  const three = await loadImage(await rects(400, 200, "#ffffff", at(3, 90, 70)));
  const r = matchPaint(els, paintRegions(now), paintRegions(three), now);
  assert.equal(r.matches.size, 0);
  assert.deepEqual([r.counts[0].elements.length, r.counts[0].design.length], [4, 3]);
});

// An inventory: a page, two nested panels, 12 tiles with different contents (one partly covered) and a stripe.
const tile = (i: number) => ({ x: 60 + (i % 6) * 100, y: 120 + Math.floor(i / 6) * 100, w: 84, h: 84, fill: "#3a5a80" });
const INVENTORY = [
  { x: 20, y: 20, w: 660, h: 400, fill: "#22304a" },
  { x: 40, y: 100, w: 620, h: 220, fill: "#2c3f61" },
  ...Array.from({ length: 12 }, (_, i) => tile(i)),
  ...Array.from({ length: 12 }, (_, i) => ({ x: tile(i).x + 20 + (i % 3) * 5, y: tile(i).y + 24, w: 30 + (i % 4) * 6, h: 28, fill: ["#e0b050", "#d05070", "#50c0a0", "#a070e0"][i % 4] })),
  { x: 620, y: 260, w: 70, h: 70, fill: "#f2f2f2" },
  { x: 20, y: 60, w: 660, h: 3, fill: "#506a96" },
];

/** One-to-one: how many expected boxes are found, and how many found boxes are expected. */
function score(found: Rect[], want: Rect[], min = 0.8): { recall: number; precision: number } {
  const free = [...found];
  let hit = 0;
  for (const w of want) {
    const best = free.sort((a, b) => iou(b, w) - iou(a, w))[0];
    if (best && iou(best, w) >= min) {
      hit++;
      free.splice(free.indexOf(best), 1);
    }
  }
  return { recall: hit / want.length, precision: found.length ? hit / found.length : 0 };
}

test("disassembler: nested panels, 12 cells in a 6 by 2 grid, and no panel made of a stripe", async () => {
  const img = await loadImage(await rects(700, 440, "#101725", INVENTORY));
  const r = breakDown(img);
  const want = INVENTORY.filter((x) => x.h > 3).map((x) => ({ x: x.x, y: x.y, width: x.w, height: x.h }));
  const s = score(r.regions.map((x) => x.box), want);
  assert.ok(s.recall >= 0.96 && s.precision >= 0.96, JSON.stringify(s));
  const grid = r.groups.find((g) => g.members.length >= 11 && g.width === 84);
  assert.ok(grid, JSON.stringify(r.groups));
  assert.deepEqual([grid.columns, grid.rows, grid.gapX, grid.gapY, grid.differs], [6, 2, 16, 16, true]);
  assert.match(r.hints.join(" "), /6 by 2 grid.*84x84, 16 px between columns, 16 px between rows, same size, different content/);
  const id = (b: Rect) => r.regions.find((x) => iou(x.box, b) > 0.95);
  assert.equal(id(want[1])?.parent, id(want[0])?.id);
  assert.equal(id(want[2])?.parent, id(want[1])?.id);
  assert.equal(r.background, "#101725");
});

test("disassembler: a gradient panel is found, noise and an empty picture give nothing, a crop still helps", async () => {
  const w = 300;
  const h = 200;
  const data = Buffer.alloc(w * h * 4, 255);
  for (let y = 40; y < 160; y++) for (let x = 50; x < 250; x++) data.set([40 + Math.floor((x - 50) / 2), 60, 160 - Math.floor((x - 50) / 3), 255], (y * w + x) * 4);
  const g = breakDown({ data, width: w, height: h });
  assert.ok(g.regions.some((r) => r.varied && iou(r.box, { x: 50, y: 40, width: 200, height: 120 }) > 0.95), JSON.stringify(g.regions));
  assert.deepEqual(breakDown(await loadImage(await rects(200, 100, "#336699", []))).regions, []);
  let seed = 7;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % 256;
  };
  const noise = Buffer.from(Uint8Array.from({ length: 200 * 100 * 4 }, (_, i) => (i % 4 === 3 ? 255 : random())));
  assert.deepEqual(breakDown({ data: noise, width: 200, height: 100 }).regions, []);
  await save("inv.png", await rects(700, 440, "#101725", INVENTORY));
  const part = await disassemble(ctx(), disassembleSchema.parse({ version: 1, image: "inv.png", crop: { x: 40, y: 100, width: 220, height: 110 } }));
  assert.ok(part.regions.length >= 2);
  assert.equal(part.evidence.length, 1);
});

const panel = (pad: number, fill = "#4a5a8a") => [{ x: 50, y: 40, w: 300, h: 120, fill }, { x: 50 + pad, y: 40 + 20, w: 300 - 2 * pad, h: 80, fill: "#f0f0f0" }];
const box = { x: 50, y: 40, width: 300, height: 120 };

test("style: 16, 16 and 17 propose 16 ± 1; 23 fails, copies add nothing, another variant is separate", async () => {
  const c = ctx();
  const screens = [];
  for (const [i, p] of [16, 16, 17].entries()) {
    screens.push({ image: await save(`s${i}.png`, await rects(400 + i, 220, "#ffffff", panel(p))), regions: [{ role: "panel", variant: "primary", box }] });
  }
  screens.push({ image: await save("s2-copy.png", await rects(402, 220, "#ffffff", panel(17))), regions: [{ role: "panel", variant: "primary", box }] });
  screens.push({ image: await save("compact.png", await rects(410, 220, "#ffffff", panel(8))), regions: [{ role: "panel", variant: "compact", box }] });
  const p = await visualStyle(c, styleSchema.parse({ version: 1, action: "propose", name: "menus", screens }));
  const pad = p.rules?.find((r) => r.key.includes("primary") && r.trait === "paddingX");
  assert.deepEqual([pad?.value, pad?.tolerance, pad?.support], [16, 1, 3], "the copy is not a fourth example");
  assert.ok(p.notes.some((n) => /s2-copy.png is a copy/.test(n)));
  assert.equal(p.rules?.find((r) => r.key.includes("compact") && r.trait === "paddingX")?.value, 8);
  const quest = async (name: string, padding: number, fill?: string, role = "panel") => ({ version: 1, action: "check", name: "menus", screen: { image: await save(name, await rects(420, 220, "#ffffff", panel(padding, fill))), regions: [{ role, variant: "primary", box }] } });
  await assert.rejects(visualStyle(c, styleSchema.parse(await quest("q0.png", 16))), /No approved style/, "a proposal judges nothing");
  await approve(dir, c.outDir, "menus");
  assert.equal((await visualStyle(c, styleSchema.parse(await quest("q1.png", 17)))).verdict, "pass");
  const bad = await visualStyle(c, styleSchema.parse(await quest("q2.png", 23)));
  assert.equal(bad.verdict, "fail");
  assert.match(bad.checks.find((x) => x.verdict === "fail")?.detail ?? "", /side padding is 23; approved is 16 ± 1 \(3 screens/);
  assert.match((await visualStyle(c, styleSchema.parse(await quest("q3.png", 16, "#a04040")))).checks.find((x) => x.verdict === "fail")?.detail ?? "", /colour is #a04040; approved is #4a5a8a/);
  assert.equal((await visualStyle(c, styleSchema.parse(await quest("q4.png", 16, undefined, "tooltip")))).verdict, "unknown", "no example, no judgement");
});

test("style: light and dark are never averaged into a third colour", async () => {
  const c = ctx();
  const shots = [await save("l.png", await rects(400, 220, "#ffffff", panel(16, "#e8e8f0"))), await save("d.png", await rects(400, 220, "#000000", panel(16, "#202030")))];
  const go = (themes: string[]) => visualStyle(c, styleSchema.parse({ version: 1, action: "propose", name: "themes", screens: shots.map((image, i) => ({ image, theme: themes[i], regions: [{ role: "panel", box }] })) }));
  const mixed = await go(["x", "x"]);
  assert.equal(mixed.rules?.some((r) => r.trait === "fill"), false);
  assert.match(mixed.unresolved?.join(" ") ?? "", /fill: the screens disagree/);
  assert.deepEqual((await go(["light", "dark"])).rules?.filter((r) => r.trait === "fill").map((r) => r.value), ["#e8e8f0", "#202030"]);
});

test("style: radius and padding are read from pixels, and a gradient has no fill", async () => {
  const sharp = (await import("sharp")).default;
  const svg = (inner: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="160"><rect width="300" height="160" fill="#fff"/>${inner}</svg>`)).png().toBuffer();
  const round = await loadImage(await svg('<rect x="20" y="20" width="200" height="100" rx="12" fill="#335577"/><rect x="50" y="45" width="140" height="50" fill="#ffcc00"/>'));
  const t = measureRegion(round, { x: 20, y: 20, width: 200, height: 100 });
  assert.deepEqual([t.fill, t.paddingX, t.paddingY], ["#335577", 30, 25]);
  assert.ok(Math.abs((t.radius ?? 0) - 11) <= 2, String(t.radius));
  const grad = await loadImage(await svg('<defs><linearGradient id="g"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><rect x="20" y="20" width="200" height="100" fill="url(#g)"/>'));
  assert.equal(measureRegion(grad, { x: 20, y: 20, width: 200, height: 100 }).fill, undefined);
});

const EXPORT = {
  version: 1, platform: "roblox", captureId: "mock-hud-01", viewport: { width: 1280, height: 720 }, mapping: { originX: 0, originY: 36, pixelsPerUnit: 1 },
  nodes: [
    { id: "hud", parent: null, class: "Frame", rect: { x: 0, y: 0, w: 1280, h: 684 }, visible: true },
    { id: "panel", parent: "hud", class: "Frame", rect: { x: 320, y: 82, w: 640, h: 520 }, visible: true, anchorPoint: [0.5, 0.5], size: { x: [0.5, 0], y: [0, 520] } },
    { id: "slot", parent: "panel", class: "ImageLabel", rect: { x: 340, y: 102, w: 80, h: 80 }, visible: true },
  ],
};

test("game: the inset is added once, and scale and offset need sizes that differ", () => {
  const e = parseExport(EXPORT);
  assert.deepEqual(nodeBox(e.nodes[1], e.mapping), { x: 320, y: 118, width: 640, height: 520 });
  assert.deepEqual(inferAxis([{ parent: 800, child: 384 }, { parent: 1200, child: 584 }]), { scale: 0.5, offset: -16, confirmed: false });
  assert.deepEqual(inferAxis([{ parent: 800, child: 384 }, { parent: 1000, child: 484 }, { parent: 1200, child: 584 }]), { scale: 0.5, offset: -16, confirmed: true });
  assert.ok("problem" in inferAxis([{ parent: 800, child: 384 }, { parent: 800, child: 384 }]));
  const capped = inferAxis([{ parent: 800, child: 384 }, { parent: 1200, child: 500 }, { parent: 1400, child: 500 }]);
  assert.match("problem" in capped ? capped.problem : "", /does not grow evenly/);
});

test("game: exports with a double id, an unknown parent, a loop or a bad number are refused", () => {
  const nodes = (list: object[]) => ({ ...EXPORT, nodes: list });
  const [a, b] = EXPORT.nodes;
  assert.throws(() => parseExport(nodes([a, a])), /two nodes with the id "hud"/);
  assert.throws(() => parseExport(nodes([{ ...b, parent: "gone" }])), /which is not in the export/);
  assert.throws(() => parseExport(nodes([{ ...a, parent: "panel" }, b])), /form a loop/);
  assert.throws(() => parseExport(nodes([{ ...a, rect: { x: 0, y: 0, w: -1, h: 2 } }])), /not valid/);
  assert.equal(exportSchema.safeParse({ ...EXPORT, version: 2 }).success, false);
  assert.equal(parseExport(nodes([{ ...a, name: "Frame" }, { ...b, name: "Frame" }])).nodes.length, 2, "names may repeat");
});

const hud = (x: number, y: number, w = 640) => [{ x, y, w, h: 520, fill: "#33475f" }, { x: x + 20, y: y + 20, w: 80, h: 80, fill: "#d9a441" }];

test("game: with an export the parent is named and the child only follows; without one it stays a picture", async () => {
  const c = ctx();
  await save("ref.png", await rects(1280, 720, "#182028", hud(300, 118)));
  await save("cur.png", await rects(1280, 720, "#182028", hud(320, 118)));
  await json("hud.json", EXPORT);
  const pairs = [{ id: "panel", node: "panel", reference: { x: 300, y: 118, width: 640, height: 520 } }, { id: "slot", node: "slot", reference: { x: 320, y: 138, width: 80, height: 80 } }];
  const spec = { version: 1, reference: { image: "ref.png" }, current: { image: "cur.png", export: "hud.json", captureId: "mock-hud-01" }, pairs, auto: false };
  const r = await inspectGame(c, gameSchema.parse(spec));
  assert.equal(r.verdict, "fail");
  assert.match(r.checks[0].detail, /panel \(Frame panel\) is 20 to the right \(1.56% of the screen\)/);
  assert.deepEqual([r.checks[1].verdict, r.checks[1].detail], ["skipped", "slot only follows panel, which is off by the same amount."]);
  await assert.rejects(inspectGame(c, gameSchema.parse({ ...spec, current: { ...spec.current, captureId: "other" } })), /made together/);
  await assert.rejects(inspectGame(c, gameSchema.parse({ ...spec, current: { ...spec.current, scale: 2 } })), /Check pixelsPerUnit and scale/);
  const plain = await inspectGame(c, gameSchema.parse({ version: 1, reference: { image: "ref.png" }, current: { image: "cur.png" } }));
  assert.equal(plain.verdict, "fail");
  assert.ok(plain.checks.some((x) => /20 to the right/.test(x.detail)));
  assert.match(plain.notes.join(" "), /cannot be told from them/);
});

test("game: half the resolution is the same layout; another shape, twins and masks are not guessed at", async () => {
  const c = ctx();
  await save("big.png", await rects(1280, 720, "#182028", hud(300, 118)));
  await save("half.png", await rects(640, 360, "#182028", hud(300, 118).map((r) => ({ ...r, x: r.x / 2, y: r.y / 2, w: r.w / 2, h: r.h / 2 }))));
  await save("wide.png", await rects(1600, 720, "#182028", hud(300, 118)));
  const go = (image: string, extra: object = {}) => inspectGame(c, gameSchema.parse({ version: 1, reference: { image: "big.png" }, current: { image }, ...extra }));
  assert.equal((await go("half.png")).verdict, "pass");
  const wide = await go("wide.png");
  assert.equal(wide.verdict, "unknown");
  assert.match(wide.notes.join(" "), /different shapes/);
  const twin = (x: number) => ({ x, y: 300, w: 60, h: 60, fill: "#d05070" });
  await save("one.png", await rects(1280, 720, "#182028", [twin(600)]));
  await save("two.png", await rects(1280, 720, "#182028", [twin(540), twin(660)]));
  const r = await inspectGame(c, gameSchema.parse({ version: 1, reference: { image: "one.png" }, current: { image: "two.png" }, auto: false, pairs: [{ id: "gem", reference: { x: 600, y: 300, width: 60, height: 60 } }] }));
  assert.deepEqual([r.verdict, /two parts look alike/.test(r.checks[0].detail)], ["unknown", true]);
  const masked = await go("big.png", { masks: [{ x: 0, y: 0, width: 1280, height: 720 }] });
  assert.equal(masked.verdict, "unknown", "a mask over everything is not a pass");
});

test("game: sizes at three screens give the rule", async () => {
  const c = ctx();
  await save("s.png", await rects(1280, 720, "#182028", hud(320, 118, 624)));
  const at = (w: number, id: string) => ({ ...EXPORT, captureId: id, nodes: [{ ...EXPORT.nodes[0], rect: { x: 0, y: 0, w, h: 684 } }, { ...EXPORT.nodes[1], rect: { x: 0, y: 0, w: w / 2 - 16, h: 520 } }] });
  for (const [f, w] of [["a.json", 1280], ["b.json", 800], ["c.json", 1000]] as const) await json(f, at(w, "mock-hud-01"));
  const r = await inspectGame(c, gameSchema.parse({ version: 1, reference: { image: "s.png" }, current: { image: "s.png", export: "a.json" }, auto: false, samples: ["b.json", "c.json"], pairs: [{ id: "panel", node: "panel", reference: { x: 0, y: 36, width: 624, height: 520 } }] }));
  assert.equal(r.sizes.find((s) => s.axis === "x")?.rule, "0.5 of its parent - 16");
  assert.match(r.sizes.find((s) => s.axis === "y")?.rule ?? "", /about the same parent size/);
});

const T = [0, 50, 100, 150, 200, 250, 300];
const REF = [60, 84, 106, 110, 102, 100, 100];
const CUR = [60, 60, 84, 96, 100, 100, 100];
const curve = (v: (number | null)[], t = T) => v.map((value, i) => ({ t: t[i], value }));
const boxes = (v: number[], t = T) => ({ points: v.map((w, i) => ({ t: t[i], box: { x: 200 - w / 2, y: 100 - w / 2, width: w, height: w } })) });

test("motion: interpolation stays inside what was seen", () => {
  const [a, b] = [{ t: 0, value: 60 }, { t: 50, value: 84 }];
  assert.equal(sampleBetween(a, b, 25, 50), 72);
  assert.equal(sampleBetween(a, b, 25, 40), null);
  assert.equal(sampleBetween(a, { t: 50, value: null }, 25, 50), null);
  assert.equal(sampleBetween(a, b, 60, 50), null);
});

test("motion: the late panel without a bounce, from numbers", async () => {
  const [r, c] = [shapeOf(curve(REF), 2, 80), shapeOf(curve(CUR), 2, 80)];
  assert.deepEqual([r?.peak, c?.peak.value], [{ t: 150, value: 110 }, 100]);
  assert.deepEqual([r?.onset, c?.onset], [[0, 50], [50, 100]]);
  assert.deepEqual([r?.overshoot, c?.overshoot], [10, 0]);
  const { worst } = largestDifference(curve(REF), curve(CUR), 120);
  assert.deepEqual([Math.abs(worst!.value), worst!.t], [24, 50]);
  const out = await inspectMotion(ctx(), motionSchema.parse({ version: 1, trigger: "the click", reference: boxes(REF), current: boxes(CUR), properties: ["width"] }));
  const at = (id: string) => out.checks.find((x) => x.id === `width-${id}`);
  assert.deepEqual(["start", "overshoot", "final", "path"].map((k) => at(k)?.verdict), ["fail", "fail", "pass", "fail"]);
  assert.match(at("start")?.detail ?? "", /between 50 and 100 ms; in the reference between 0 and 50 ms/);
  const blind = await inspectMotion(ctx(), motionSchema.parse({ version: 1, reference: boxes(REF), current: boxes(CUR), properties: ["width"] }));
  assert.equal(blind.checks.find((x) => x.id === "width-start")?.verdict, "unknown", "no shared trigger, no delay");
});

test("motion: other frame rates of the same movement pass; a delay is not lined up away", async () => {
  const dense = Array.from({ length: 31 }, (_, i) => i * 10);
  const at = (t: number) => { const i = Math.min(5, Math.floor(t / 50)); return REF[i] + (REF[i + 1] - REF[i]) * ((t - T[i]) / 50); };
  const go = (cur: object) => inspectMotion(ctx(), motionSchema.parse({ version: 1, trigger: "tap", reference: boxes(REF), current: cur, properties: ["width"] }));
  assert.equal((await go(boxes(dense.map(at), dense))).verdict, "pass");
  const late = await go(boxes([60, 60, 60, ...REF.slice(1)], [0, 50, 100, 150, 200, 250, 300, 350, 400]));
  assert.equal(late.verdict, "fail");
  assert.equal((await inspectMotion(ctx(), motionSchema.parse({ version: 1, trigger: "tap", reference: boxes([90, 90, 90]), current: boxes([90, 91, 90]) }))).verdict, "pass", "nothing moves");
  const short = shapeOf(curve([60, 84, 106], [0, 50, 100]), 2, 80);
  assert.equal(short?.settledAt, undefined, "a clip that ends early does not say when it settles");
  assert.equal(motionSchema.safeParse({ version: 1, reference: boxes([1, 2], [0, 0]), current: boxes([1, 2]) }).success, false);
});

test("motion: the same result from drawn frames, with a covered frame left open", async () => {
  const draw = (w: number, extra: Parameters<typeof rects>[3] = []) => rects(400, 200, "#1a2230", [{ x: 200 - w / 2, y: 100 - w / 2, w, h: w, fill: "#e0b050" }, ...extra]);
  const clip = async (name: string, v: number[]) => ({ start: { x: 170, y: 70, width: 60, height: 60 }, frames: await Promise.all(v.map(async (w, i) => ({ t: T[i], image: await save(`${name}${i}.png`, await draw(w)) }))) });
  const out = await inspectMotion(ctx(), motionSchema.parse({ version: 1, trigger: "the click", reference: await clip("r", REF), current: await clip("c", CUR) }));
  const w = out.curves.find((x) => x.property === "width");
  assert.deepEqual([w?.reference?.peak.value, w?.current?.peak.value, w?.worst?.t, Math.abs(w?.worst?.value ?? 0)], [110, 100, 50, 24]);
  assert.equal(out.evidence.length, 2);
  const frames = await Promise.all([60, 84, 100].map(async (v, i) => ({ t: i * 50, image: await loadImage(await draw(v, i === 1 ? [{ x: 0, y: 90, w: 400, h: 20, fill: "#ffffff" }] : [])) })));
  const t = followBox(frames, { x: 170, y: 70, width: 60, height: 60 });
  assert.deepEqual(t.points.map((p) => p.box?.width ?? null), [60, null, 100]);
  assert.equal(t.lost.length, 1);
});

test("motion: two equal tiles that meet are never swapped, and no shape means no curve", async () => {
  const two = (x: number) => rects(400, 120, "#000000", [{ x: 20 + x, y: 40, w: 40, h: 40, fill: "#e0b050" }, { x: 340 - x, y: 40, w: 40, h: 40, fill: "#e0b050" }]);
  const frames = await Promise.all([0, 50, 100, 130, 150].map(async (x, i) => ({ t: i * 40, image: await loadImage(await two(x)) })));
  const t = followBox(frames, { x: 20, y: 40, width: 40, height: 40 });
  assert.equal(t.points[t.points.length - 1].box, null, "side by side they cannot be told apart");
  assert.throws(() => followBox(frames, { x: 180, y: 90, width: 20, height: 20 }), /does not lie on a filled shape/);
});

const SUBJECT = { x: 480, y: 180, width: 640, height: 540 };

test("scene: 5 points to the right fails at ± 2, and other resolutions of one framing pass", () => {
  const f = framing({ width: 1600, height: 900, subject: SUBJECT, anchors: {} });
  assert.deepEqual([f.subjectWidth, f.centerX], [40, 50]);
  const go = (current: object, reference: object = { width: 1600, height: 900, subject: SUBJECT }, tolerance = 2) => inspectScene(sceneSchema.parse({ version: 1, reference, current, tolerance }));
  const moved = go({ width: 1600, height: 900, subject: { ...SUBJECT, x: 560 } });
  assert.equal(moved.verdict, "fail");
  assert.match(moved.checks.find((c) => c.id === "centerX")?.detail ?? "", /55%, reference 50% \(\+5 points, 2 allowed\)/);
  assert.match(moved.notes[0], /cannot say whether the camera/);
  assert.equal(go({ width: 800, height: 450, subject: { x: 240, y: 90, width: 320, height: 270 } }).verdict, "pass");
  assert.equal(go({ width: 1600, height: 1100, active: { x: 0, y: 100, width: 1600, height: 900 }, subject: { ...SUBJECT, y: 280 } }).verdict, "pass", "letterbox bars are not picture");
  assert.equal(go({ width: 1200, height: 900, subject: SUBJECT }).verdict, "unknown", "another shape");
  assert.equal(go({ width: 1600, height: 900 }).verdict, "unknown", "no subject marked");
  assert.ok(go({ width: 1600, height: 900, subject: { ...SUBJECT, x: 1200 } }).checks.some((c) => c.id === "cut" && c.verdict === "fail"));
});

test("scene: a sequence that drifts in the middle fails although its ends are perfect", () => {
  const at = (t: number, dx: number) => ({ t, width: 1600, height: 900, subject: { ...SUBJECT, x: 480 + dx } });
  const r = inspectScene(sceneSchema.parse({ version: 1, reference: at(0, 0), current: [at(0, 0), at(40, 20), at(80, 96), at(120, 16), at(160, 0)] }));
  assert.equal(r.verdict, "fail");
  assert.match(r.worst ?? "", /^80 ms: .*\+6 points/);
  assert.equal(r.checks.filter((c) => c.verdict === "fail").length, 1);
});
