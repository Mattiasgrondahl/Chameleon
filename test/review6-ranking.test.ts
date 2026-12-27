import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import { cornerRadius } from "../src/analyze/containers.js";
import { demoteContainerEffects, isNoOp, make } from "../src/analyze/findings.js";
import type { CompareResult, DomElement, Finding } from "../src/types.js";
import { ALL_PAGES, renderPage } from "../bench/pages.js";

// Ranking and measurement fixes of review round 6 (lane ranking). Each test must stay fixed.
let available = false;
let dir = "";
let counter = 0;

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip half the suite.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = await mkdtemp(join(tmpdir(), "di-review6-ranking-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function file(html: string): Promise<string> {
  const f = join(dir, `p${counter++}.html`);
  await writeFile(f, html);
  return pathToFileURL(f).href;
}

/** Compares bench page `id` with `refCss` (reference) against `curCss` (implementation). */
async function run(id: string, refCss: string, curCss: string, encode?: (b: Buffer) => Promise<Buffer>): Promise<CompareResult> {
  const p = ALL_PAGES[id];
  const size = { width: p.width, height: p.height };
  const ref = await capturePage({ url: await file(renderPage(p, refCss)), ...size, dom: false });
  const cur = await capturePage({ url: await file(renderPage(p, curCss)), ...size });
  const refBuf = encode ? await encode(ref.screenshot) : ref.screenshot;
  return compareImages(await loadImage(refBuf), await loadImage(cur.screenshot), { elements: cur.elements });
}
const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.severity}/${x.confidence} ${x.category} ${x.element} ${x.property ?? ""} ${x.expected} | ${x.actual}`));

const el = (index: number, parent: number, selector: string, box: DomElement["box"], isLeaf = false): DomElement => ({
  index,
  parent,
  depth: 0,
  selector,
  tag: selector.split(/[.:\s]/)[0],
  box,
  isLeaf,
  text: "",
  style: {} as DomElement["style"],
});

// #5: a final filter drops findings whose rounded estimate is the current value.
test("a finding whose estimate equals the current value is a no-op", () => {
  const f = (expected: string, actual: string) =>
    make("spacing", undefined, "padding", { severity: "medium", confidence: "high", basis: "estimated", expected, actual, suggestion: "" });
  assert.equal(isNoOp(f("padding top ≈ 0px, bottom ≈ 0px", "padding top 0px, bottom 0px")), true);
  assert.equal(isNoOp(f("border-radius ≈ 8px", "border-radius 8px")), true);
  assert.equal(isNoOp(f("padding top ≈ 8px", "padding top 0px")), false);
  assert.equal(isNoOp(f("Text as in the reference", "Text as in the reference")), false);
});

// #9: container size and padding findings that follow from a cause inside them rank below it.
test("a container height that a bigger font inside it explains is demoted, an unexplained one is not", () => {
  const elements = [el(0, -1, "div.card", { x: 0, y: 0, width: 300, height: 282 }), el(1, 0, "div.card > p.price", { x: 24, y: 40, width: 80, height: 36 }, true)];
  const typo = make("typography", elements[1], "font-size", {
    severity: "medium",
    confidence: "high",
    basis: "estimated",
    expected: "font-size ≈ 36px (text matches the reference at 1.2x)",
    actual: "font-size 30px",
    suggestion: "",
  });
  const size = (dh: number) =>
    make("size", elements[0], "height", {
      severity: "high",
      confidence: "high",
      basis: "estimated",
      expected: `height ≈ ${282 + dh}px`,
      actual: "height 282px",
      suggestion: "Change the size.",
    });
  const [, explained] = demoteContainerEffects([typo, size(8)], elements);
  assert.equal(explained.severity, "low");
  assert.match(explained.suggestion, /side effect of the typography finding on div\.card > p\.price/);
  const [, unexplained] = demoteContainerEffects([typo, size(40)], elements);
  assert.equal(unexplained.severity, "high");
  // The other way round (the font is smaller in the reference) does not explain a taller card.
  const [, wrongWay] = demoteContainerEffects([typo, size(-8)], elements);
  assert.equal(wrongWay.severity, "high");
});

test("item widths that a changed gap explains are demoted below the gap finding", () => {
  const elements = [el(0, -1, "div.grid", { x: 0, y: 0, width: 920, height: 300 }), el(1, 0, "div.card:nth-of-type(1)", { x: 0, y: 0, width: 299, height: 300 })];
  const gap = make("spacing", elements[0], "gap", {
    severity: "high",
    confidence: "medium",
    basis: "estimated",
    expected: "horizontal gap between the items ≈ 24px; each item about 8px narrower as a result, since they share the row's width",
    actual: "gap 12px",
    suggestion: "",
  });
  const width = make("size", elements[1], "width", { severity: "high", confidence: "high", basis: "estimated", expected: "width ≈ 291px", actual: "width 299px", suggestion: "" });
  const out = demoteContainerEffects([width, gap], elements);
  assert.equal(out[0].severity, "low");
  assert.equal(out[1].severity, "high");
});

// #15: the corner radius is read at 50% anti-aliased coverage, not at the first fill-coloured pixel.
test("corner radius estimates match the CSS radius on light and strong fills", async (t) => {
  if (!available) return t.skip("no browser");
  const radii = [0, 4, 8, 12, 22];
  const colors = ["#e0e7ff", "#2563eb"];
  let html = `<!doctype html><body style="margin:0;background:#fff">`;
  const boxes: { r: number; c: string; x: number; y: number }[] = [];
  colors.forEach((c, row) =>
    radii.forEach((r, i) => {
      const x = 10 + i * 70;
      const y = 10 + row * 70;
      html += `<div style="position:absolute;left:${x}px;top:${y}px;width:48px;height:48px;border-radius:${r}px;background:${c}"></div>`;
      boxes.push({ r, c, x, y });
    }),
  );
  const shot = await capturePage({ url: await file(html), width: 400, height: 160, dom: false });
  const { data, info } = await sharp(shot.screenshot).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const b of boxes) {
    const n = parseInt(b.c.slice(1), 16);
    const rgb: [number, number, number] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    const est = cornerRadius(data, info.width, { x: b.x, y: b.y, width: 48, height: 48 }, rgb, 18, [255, 255, 255]);
    assert.ok(Math.abs(est - b.r) <= 1, `${b.c} radius ${b.r}: estimated ${est.toFixed(2)}`);
  }
});

test("a bigger price font ranks above the card heights it changes (#9)", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run("pricing", "", ".price{font-size:30px}"));
  assert.equal(f[0]?.category, "typography", show(f));
  assert.match(f[0].element ?? "", /p\.price/, show(f));
  assert.ok(!f.some((x) => x.category === "size"), show(f));
});

test("a heading font change is not reported as section padding (#9)", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run("features", "", ".sec h2{font-size:36px}"));
  assert.equal(f[0]?.category, "typography", show(f));
  assert.ok(!f.some((x) => x.property === "padding"), show(f));
});

test("an input padding change is named on the inputs with the reference value (#14)", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await run("login", "", "input{padding:6px 12px}");
  const f = important(r);
  assert.equal(f[0]?.category, "spacing", show(f));
  assert.match(f[0].element ?? "", /^input/, show(f));
  assert.match(f[0].expected, /top ≈ 10px, bottom ≈ 10px/, show(f));
  // The label and button moves and the box height point at the cause instead.
  assert.ok(f.every((x) => /^input/.test(x.element ?? "")), show(f));
  assert.ok(!r.findings.some((x) => x.category === "content" && /^input/.test(x.element ?? "")), show(r.findings));
});

test("an icon tile radius change gets a border-radius value, not a content finding (#15)", async (t) => {
  if (!available) return t.skip("no browser");
  for (const [id, css, want] of [
    ["features", ".ic{border-radius:22px}", 10],
    ["feat2", ".ic{border-radius:4px}", 10],
  ] as const) {
    const r = await run(id, "", css);
    const f = important(r);
    assert.equal(f[0]?.category, "border-radius", show(f));
    assert.match(f[0].element ?? "", /div\.ic/, show(f));
    assert.equal(f[0].expected, `border-radius ≈ ${want}px`, show(f));
    assert.ok(!r.findings.some((x) => x.category === "content" || x.category === "missing-element"), show(r.findings));
  }
});

test("an avatar radius change reads the circle in both directions, with no padding no-ops (#5)", async (t) => {
  if (!available) return t.skip("no browser");
  for (const [refCss, curCss, want] of [
    ["", ".a{border-radius:6px}", "20px"],
    [".a{border-radius:6px}", "", "6px"],
  ] as const) {
    const r = await run("list", refCss, curCss);
    const f = important(r);
    assert.ok(f.length > 0, show(r.findings));
    assert.ok(f.every((x) => x.category === "border-radius" && x.expected === `border-radius ≈ ${want}`), show(f));
    assert.ok(!r.findings.some((x) => x.property === "padding"), show(r.findings));
  }
});

test("a footer padding change under a flexible spacer gives the reference padding, not the opposite (#1)", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run("footer", "", "footer{padding:24px 48px}"));
  assert.equal(f.length, 1, show(f));
  assert.equal(f[0].property, "padding", show(f));
  assert.equal(f[0].expected, "padding top ≈ 40px", show(f));
});

test("a recoloured button on a lossy reference gets the reference fill, not the page colour (#2)", async (t) => {
  if (!available) return t.skip("no browser");
  for (const q of [60, 80, 90]) {
    const f = important(await run("form", "", "button{background:#dc2626}", (b) => sharp(b).webp({ quality: q }).toBuffer()));
    const color = f.find((x) => x.category === "color" && x.element === "button");
    assert.ok(color, show(f));
    assert.match(color.expected, /#2[45]63e[ab]/, show(f));
    assert.ok(!f.some((x) => x.element === "button" && x.category === "border-radius"), show(f));
  }
});

test("a palette PNG reference of gradient cards gives no corner radius findings (#7)", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run("cards", "", "", (b) => sharp(b).png({ palette: true }).toBuffer()));
  assert.ok(!f.some((x) => x.category === "border-radius"), show(f));
});
