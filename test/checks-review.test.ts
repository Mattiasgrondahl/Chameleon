// Mistakes an independent review proved in the first version of the checks, most of them a "pass" that
// nobody had seen. Each test failed before its fix.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadImage } from "../src/compare.js";
import { approve } from "../src/checks/baseline.js";
import { breakDown, disassemble, disassembleSchema } from "../src/checks/disassemble.js";
import { gameSchema, inferAxis, inspectGame } from "../src/checks/game.js";
import { inspectMotion, motionSchema } from "../src/checks/motion.js";
import type { CheckContext } from "../src/checks/page.js";
import { inspectScene, sceneSchema } from "../src/checks/scene.js";
import { measureRegion, styleSchema, visualStyle } from "../src/checks/style.js";
import { rects } from "./checks-fixtures.js";

let dir = "";
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-review-"));
});
after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
const ctx = (): CheckContext => ({ baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => resolve(dir, p), pageUrl: (u) => u });
const save = async (name: string, data: Buffer | string) => {
  await writeFile(join(dir, name), data);
  return name;
};
type R = Parameters<typeof rects>[3];

test("game: a part that is gone, resized or repainted is not a fit", async () => {
  const base: R = [{ x: 40, y: 20, w: 600, h: 40, fill: "#667788" }, { x: 40, y: 80, w: 300, h: 24, fill: "#bb3333" }];
  const button = { x: 1100, y: 600, w: 120, h: 80, fill: "#33aa55" };
  const ref = await save("g-ref.png", await rects(1280, 720, "#182028", [...base, button]));
  for (const [name, extra] of [["gone", []], ["half", [{ ...button, w: 60 }]], ["blue", [{ ...button, fill: "#3355aa" }]]] as [string, R][]) {
    const image = await save(`g-${name}.png`, await rects(1280, 720, "#182028", [...base, ...extra]));
    const r = await inspectGame(ctx(), gameSchema.parse({ version: 1, reference: { image: ref }, current: { image } }));
    assert.notEqual(r.verdict, "pass", name);
    assert.ok(r.checks.some((c) => c.verdict !== "pass" && /120x80/.test(c.detail)), JSON.stringify(r.checks));
  }
});

test("game: a node with a hidden parent, or clipped away, was not seen; a child of another height did not only follow", async () => {
  const image = await save("g-node.png", await rects(800, 600, "#182028", []));
  const node = (id: string, parent: string | null, x: number, y: number, w: number, h: number, more = {}) => ({ id, parent, class: "Frame", rect: { x, y, w, h }, visible: true, ...more });
  const go = async (nodes: object[], pairs: object[]) => {
    await save("n.json", JSON.stringify({ version: 1, platform: "roblox", captureId: "a", viewport: { width: 800, height: 600 }, nodes }));
    return inspectGame(ctx(), gameSchema.parse({ version: 1, reference: { image }, current: { image, export: "n.json", captureId: "a" }, auto: false, pairs }));
  };
  const at = (id: string, x: number, y: number, width: number, height: number) => ({ id, node: id, reference: { x, y, width, height } });
  const hidden = await go([node("menu", null, 0, 0, 400, 300, { visible: false }), node("btn", "menu", 10, 10, 80, 30)], [at("btn", 10, 10, 80, 30)]);
  assert.match(hidden.checks[0].detail, /its parent "menu" is hidden/);
  assert.equal(hidden.verdict, "unknown");
  assert.equal((await go([node("list", null, 0, 0, 400, 300, { clips: true }), node("row", "list", 10, 500, 80, 30)], [at("row", 10, 500, 80, 30)])).verdict, "unknown");
  const tall = await go([node("panel", null, 120, 100, 300, 300), node("slot", "panel", 140, 120, 80, 200)], [at("panel", 100, 100, 300, 300), at("slot", 120, 120, 80, 80)]);
  assert.equal(tall.checks[1].verdict, "fail");
  const twice = inferAxis([{ parent: 800, child: 384 }, { parent: 1200, child: 584 }, { parent: 1200, child: 584 }]);
  assert.equal("confirmed" in twice && twice.confirmed, false, "the same size again confirms nothing");
});

test("motion: moments that were lost or never recorded do not fit", async () => {
  const pts = (v: (number | null)[], step = 50) => ({ points: v.map((x, i) => ({ t: i * step, box: x === null ? null : { x, y: 0, width: 40, height: 40 } })) });
  const go = (reference: object, current: object) => inspectMotion(ctx(), motionSchema.parse({ version: 1, trigger: "tap", reference, current, properties: ["centerX"] }));
  assert.equal((await go(pts([20, 21, 60, 120, 180, 200]), pts([20, null, 60, null, null, 200]))).verdict, "unknown");
  const cutShort = await go(pts([20, 60, 120, 180, 220, 225]), pts([20, 60, 120]));
  assert.equal(cutShort.verdict, "unknown", JSON.stringify(cutShort.checks));
  assert.match(cutShort.checks.find((c) => c.id === "centerX-final")?.detail ?? "", /was last seen at 140 px \(100 ms\)/);
  const slide = async (name: string, xs: number[]) => ({ start: { x: xs[0], y: 40, width: 40, height: 40 }, frames: await Promise.all(xs.map(async (x, i) => ({ t: i * 50, image: await save(`${name}${i}.png`, await rects(700, 120, "#101010", [{ x, y: 40, w: 40, h: 40, fill: "#e0b050" }])) }))) });
  const r = await go(await slide("ma", [20, 21, 200, 500, 500, 500]), await slide("mb", [20, 21, 150, 260, 260, 260]));
  assert.notEqual(r.verdict, "pass", "the ends differ by 240 px");
});

const button = (pad: number): R => [{ x: 20, y: 20, w: 200, h: 80, fill: "#99a5b5" }, { x: 21, y: 21, w: 198, h: 78, fill: "#2255cc" }, { x: 21 + pad, y: 41, w: 198 - 2 * pad, h: 38, fill: "#ffffff" }];

test("style: borders, a box marked a pixel too large and a thin rim are measured right", async () => {
  for (const pad of [7, 8, 13, 16]) {
    const img = await loadImage(await rects(260, 140, "#ffffff", button(pad)));
    const t = measureRegion(img, { x: 20, y: 20, width: 200, height: 80 });
    assert.deepEqual([t.fill, t.paddingX], ["#2255cc", pad]);
    const loose = measureRegion(await loadImage(await rects(260, 140, "#ffffff", button(pad).slice(1))), { x: 20, y: 20, width: 200, height: 80 });
    assert.deepEqual([loose.fill, loose.paddingX], ["#2255cc", pad]);
  }
  const rim = await loadImage(await rects(840, 640, "#000000", [{ x: 20, y: 20, w: 800, h: 600, fill: "#2b3a55" }, { x: 44, y: 44, w: 752, h: 552, fill: "#f4f4f4" }]));
  const t = measureRegion(rim, { x: 20, y: 20, width: 800, height: 600 });
  assert.deepEqual([t.fill, t.paddingX, t.paddingY], ["#2b3a55", 24, 24]);
});

test("style: an approved example fits its own rule, and a disputed value stays open", async () => {
  const c = ctx();
  const box = { x: 20, y: 20, width: 200, height: 80 };
  const shot = async (name: string, pad: number) => ({ image: await save(name, await rects(260 + pad, 140, "#ffffff", button(pad))), regions: [{ role: "button", box }] });
  const [a, b] = [await shot("st14.png", 14), await shot("st16.png", 16)];
  await visualStyle(c, styleSchema.parse({ version: 1, action: "propose", name: "near", screens: [a, b] }));
  await approve(dir, c.outDir, "near");
  for (const screen of [a, b]) assert.equal((await visualStyle(c, styleSchema.parse({ version: 1, action: "check", name: "near", screen }))).verdict, "pass", screen.image);
  await visualStyle(c, styleSchema.parse({ version: 1, action: "propose", name: "far", screens: [await shot("st8.png", 8), await shot("st30.png", 30)] }));
  await approve(dir, c.outDir, "far");
  const r = await visualStyle(c, styleSchema.parse({ version: 1, action: "check", name: "far", screen: await shot("st50.png", 50) }));
  assert.equal(r.verdict, "unknown");
  assert.match(r.checks.map((x) => x.detail).join(" "), /No rule was approved for .*paddingX: the screens disagree/);
});

test("scene: reference frames without a partner are not a fit", () => {
  const f = (t: number) => ({ t, width: 1600, height: 900, subject: { x: 100 + t, y: 100, width: 300, height: 300 } });
  const r = inspectScene(sceneSchema.parse({ version: 1, reference: [0, 40, 80, 120, 160].map(f), current: [f(0)] }));
  assert.equal(r.verdict, "unknown");
  assert.match(r.checks.map((c) => c.detail).join(" "), /4 of 5 reference frames have no current frame/);
});

test("regions: small icons make cells different, a crop keeps the places of the image, a crop outside is bad input", async () => {
  const cells = [0, 1, 2, 3].map((i) => ({ x: 20 + i * 120, y: 20, w: 100, h: 100, fill: "#3a5a80" }));
  const png = await rects(520, 140, "#101010", [...cells, { x: 58, y: 58, w: 24, h: 24, fill: "#ffcc00" }, { x: 180, y: 60, w: 18, h: 18, fill: "#ff66aa" }]);
  assert.match(breakDown(await loadImage(png)).hints.join(" "), /4 repeated cells in a row.*different content/);
  const image = await save("cells.png", png);
  const r = await disassemble(ctx(), disassembleSchema.parse({ version: 1, image, crop: { x: 250, y: 10, width: 130, height: 120 } }));
  assert.ok(r.regions.some((x) => x.box.x === 260 && x.box.y === 20 && x.box.width === 100), JSON.stringify(r.regions));
  await assert.rejects(disassemble(ctx(), disassembleSchema.parse({ version: 1, image, crop: { x: 900, y: 0, width: 10, height: 10 } })), /outside the image \(520x140\)/);
});

test("cli: an option that would be ignored is refused", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const tsx = pathToFileURL(join(root, "node_modules", "tsx", "dist", "loader.mjs")).href;
  for (const args of [["debug", "--reference", "x.png", "--url", "x.html", "--fail-on", "low"], ["debug", "--reference", "x.png", "--url", "x.html", "--summary", "s.md"], ["compare", "--reference", "x.png", "--current", "y.png", "--strict"], ["inspect", "--reference", "x.png", "--url", "x.html", "--selector", "a"], ["approve", "x", "--strict"]]) {
    const { code, err } = await new Promise<{ code: number; err: string }>((done) => {
      execFile(process.execPath, ["--import", tsx, join(root, "src", "cli.ts"), ...args], { cwd: dir }, (e, _o, stderr) => done({ code: Number(e?.code ?? 0), err: stderr }));
    });
    assert.equal(code, 2, args.join(" "));
    assert.match(err, /does nothing with/);
  }
});
