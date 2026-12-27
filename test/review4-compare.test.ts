import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import {
  compareImages,
  demoteSideEffects,
  estimateShift,
  fitJpegQuantisation,
  loadImage,
  longestRun,
  QUANT_FIT_TOLERANCE,
} from "../src/compare.js";
import type { CompareResult, DomElement, Finding } from "../src/types.js";

// Regression tests for review round 4 findings in src/compare.ts (lane "compare").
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
  dir = await mkdtemp(join(tmpdir(), "di-review4-compare-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif}";
async function page(css: string, body: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return pathToFileURL(file).href;
}
const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (f: Finding[]) =>
  JSON.stringify(f.map((x) => `${x.severity}/${x.confidence} ${x.category} ${x.element ?? ""} ${x.property ?? ""} ${x.expected} | ${x.actual}`));

const cardsCss =
  ".card{background:#fff;padding:20px;margin:0 0 16px;border-radius:12px;width:520px}h3{font-size:18px;margin:0 0 6px}p{font-size:14px;margin:0 0 8px;color:#334155}.tag{display:inline-block;padding:4px 10px;border-radius:10px;background:#fee2e2;font-size:12px}body{margin:24px;background:#0f172a}";
const cardsBody = ["#6366f1", "#1d4ed8", "#b91c1c", "#047857"]
  .map((c, i) => `<div class="card"><h3 style="color:${c}">Section ${i}</h3><p>Body copy for card ${i}.</p><span class="tag">Tag ${i}</span></div>`)
  .join("");

// #13: degrading the padded canvas bled the magenta padding into the last shared row.
test("a lossy reference taller than the current gives no strip at the shared edge", async () => {
  const W = 700;
  const H = 900;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#0f172a"/><rect x="24" y="24" width="520" height="840" rx="12" fill="#fff"/></svg>`;
  const full = await sharp(Buffer.from(svg)).png().toBuffer();
  for (const make of [(s: ReturnType<typeof sharp>) => s.jpeg({ quality: 90 }), (s: ReturnType<typeof sharp>) => s.webp({ quality: 90 })]) {
    const ref = await loadImage(await make(sharp(full)).toBuffer());
    for (const h of [893, 870]) {
      const cur = await loadImage(await sharp(full).extract({ left: 0, top: 0, width: W, height: h }).png().toBuffer());
      const r = await compareImages(ref, cur);
      assert.deepEqual(r.regions, [], `height ${h}: ${JSON.stringify(r.regions)}`);
      assert.deepEqual(r.findings.map((f) => f.category), ["size-mismatch"]);
    }
  }
});

// #9: mozjpeg tables were fitted as IJG tables, so compression noise became colour findings.
test("fitJpegQuantisation recognises libjpeg and mozjpeg tables exactly", async () => {
  const img = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#3080a0" } }).png().toBuffer();
  for (const q of [40, 70, 80, 90]) {
    const lib = await fitJpegQuantisation(await sharp(img).jpeg({ quality: q }).toBuffer());
    assert.deepEqual(lib, { quality: q, table: 0, error: 0 }, `libjpeg q${q}`);
    const moz = await fitJpegQuantisation(await sharp(img).jpeg({ quality: q, mozjpeg: true }).toBuffer());
    assert.equal(moz?.table, 3, `mozjpeg q${q}`);
    assert.equal(moz?.quality, q, `mozjpeg q${q}`);
    assert.ok((moz?.error ?? 1) <= QUANT_FIT_TOLERANCE, `mozjpeg q${q} error ${moz?.error}`);
  }
  assert.equal(await fitJpegQuantisation(img), undefined);
});

/** A JPEG whose luma table matches no libjpeg or mozjpeg preset (as from Photoshop). */
function withCustomTable(jpeg: Buffer): Buffer {
  const out = Buffer.from(jpeg);
  for (let o = 2; o + 4 < out.length; ) {
    const marker = out[o + 1];
    const len = out.readUInt16BE(o + 2);
    if (marker === 0xdb && (out[o + 4] & 15) === 0 && out[o + 4] >> 4 === 0) {
      for (let i = 0; i < 64; i++) out[o + 5 + i] = Math.min(255, out[o + 5 + i] + (i % 3) * 3 + 1);
      return out;
    }
    o += 2 + len;
  }
  throw new Error("no DQT");
}

test("a JPEG with unknown tables is flagged as noisy with a warning", async () => {
  const img = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#3080a0" } }).png().toBuffer();
  const ref = await loadImage(withCustomTable(await sharp(img).jpeg({ quality: 80 }).toBuffer()));
  assert.ok((ref.quantFitError ?? 0) > QUANT_FIT_TOLERANCE, `fit error ${ref.quantFitError}`);
  const r = await compareImages(ref, await loadImage(img));
  assert.ok(r.warnings.some((w) => /cannot reproduce/.test(w)), JSON.stringify(r.warnings));
});

test("mozjpeg references of an identical page give no medium or high findings", async (t) => {
  if (!available) return t.skip("no browser");
  const cap = await capturePage({ url: await page(cardsCss, cardsBody), width: 700, height: 700 });
  const cur = await loadImage(cap.screenshot);
  for (const q of [70, 80]) {
    for (const progressive of [true, false]) {
      const opts = progressive ? { quality: q, mozjpeg: true } : { quality: q, mozjpeg: true, progressive: false };
      const ref = await loadImage(await sharp(cap.screenshot).jpeg(opts).toBuffer());
      assert.equal(ref.quantTable, 3);
      const r = await compareImages(ref, cur, { elements: cap.elements });
      assert.deepEqual(important(r), [], `q${q} progressive ${progressive}: ${show(important(r))}`);
    }
  }
});

// #8: masks were painted before the JPEG degradation, so their blurred edges no longer
// matched the reference and the mask grey was read as an element colour.
test("a mask on a JPEG reference of an identical page gives no findings", async (t) => {
  if (!available) return t.skip("no browser");
  const cap = await capturePage({ url: await page(cardsCss, cardsBody), width: 700, height: 700 });
  const ref = await loadImage(await sharp(cap.screenshot).jpeg({ quality: 90 }).toBuffer());
  for (const mask of [
    { x: 101, y: 37, width: 102, height: 113 },
    { x: 96, y: 32, width: 112, height: 128 },
  ]) {
    const r = await compareImages(ref, await loadImage(cap.screenshot), { elements: cap.elements, masks: [mask] });
    assert.deepEqual(r.findings, [], `${JSON.stringify(mask)}: ${show(r.findings)}`);
  }
});

test("elements under a mask are not analysed even where the page differs", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (bg: string) => `.ad{position:absolute;left:40px;top:40px;width:200px;height:120px;background:${bg};border-radius:8px}`;
  const body = `<div class="ad"></div>`;
  const ref = await capturePage({ url: await page(css("#16a34a"), body), width: 500, height: 300, dom: false });
  const cur = await capturePage({ url: await page(css("#dc2626"), body), width: 500, height: 300 });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), {
    elements: cur.elements,
    masks: [{ x: 30, y: 30, width: 220, height: 140 }],
  });
  assert.deepEqual(r.findings, [], show(r.findings));
});

// #17: a bigger heading pushes the paragraphs after it; those moves are side effects.
test("paragraphs pushed by a smaller heading rank below the typography finding", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (fs: number) =>
    `header{height:60px;background:#1e293b}section{padding:20px 40px}h2{font-size:${fs}px;line-height:1.2;margin:0 0 10px}p{margin:0;font-size:15px;color:#334155}`;
  const body = `<header></header><section class="sec"><h2>First heading</h2><p>First paragraph of text here.</p></section><section class="sec"><h2>Second heading</h2><p>Second paragraph of text.</p></section>`;
  const ref = await capturePage({ url: await page(css(28), body), width: 900, height: 500, dom: false });
  const cur = await capturePage({ url: await page(css(24), body), width: 900, height: 500 });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
  const typo = r.findings.findIndex((f) => f.category === "typography");
  assert.ok(typo >= 0, show(r.findings));
  for (const [i, f] of r.findings.entries()) {
    if (f.category !== "position" || !/> p/.test(f.element ?? "")) continue;
    assert.ok(i > typo, `position ranked above typography: ${show(r.findings)}`);
    assert.equal(f.severity, "low", show([f]));
    assert.match(f.suggestion, /side effect of the typography finding/);
  }
});

test("demoteSideEffects keeps a position finding with no earlier layout cause", () => {
  const style = {} as DomElement["style"];
  const el = (index: number, parent: number, selector: string, y: number): DomElement => ({
    index,
    parent,
    depth: parent < 0 ? 0 : 1,
    selector,
    tag: selector,
    box: { x: 0, y, width: 100, height: 20 },
    isLeaf: true,
    text: "",
    style,
  });
  const els = [el(0, -1, "main", 0), el(1, 0, "h2", 0), el(2, 0, "p", 40)];
  const pos: Finding = {
    key: "position|p|",
    category: "position",
    severity: "high",
    confidence: "high",
    basis: "estimated",
    region: { x: 0, y: 40, width: 100, height: 20 },
    element: "p",
    expected: "top-left ≈ (0, 48)",
    actual: "top-left (0, 40)",
    suggestion: "Move p 8px down.",
  };
  const colour: Finding = { ...pos, key: "color|h2|", category: "color", element: "h2", region: { x: 0, y: 0, width: 100, height: 20 } };
  assert.equal(demoteSideEffects([pos, colour], els)[0].severity, "high");
  const typo: Finding = { ...colour, key: "typography|h2|", category: "typography" };
  const out = demoteSideEffects([pos, typo], els);
  assert.equal(out[0].severity, "low");
  assert.match(out[0].suggestion, /side effect of the typography finding on h2/);
  // A paragraph above the changed heading is not pushed by it.
  const above = demoteSideEffects([pos, { ...typo, region: { x: 0, y: 80, width: 100, height: 20 } }], [
    els[0],
    { ...els[1], box: { x: 0, y: 80, width: 100, height: 20 } },
    els[2],
  ]);
  assert.equal(above[0].severity, "high");
});

// #6 / #19: low-contrast changes fell under the colour threshold.
test("a light grey bordered card 40px wider is not a 100% match", async (t) => {
  if (!available) return t.skip("no browser");
  for (const col of ["#e5e7eb", "#e2e8f0"]) {
    const css = (w: number) => `.c{position:absolute;left:40px;top:40px;width:${w}px;height:120px;border:1px solid ${col};border-radius:12px;padding:16px}`;
    const body = `<div class="c">Hello card</div>`;
    const ref = await capturePage({ url: await page(css(300), body), width: 800, height: 400, dom: false });
    const cur = await capturePage({ url: await page(css(340), body), width: 800, height: 400 });
    const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
    assert.ok(r.diffPixels > 0, col);
    assert.ok(important(r).length > 0, `${col}: ${show(r.findings)}`);
  }
});

test("a border colour change on inputs is above low and names both colours", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (c: string) => `input{display:block;margin:20px;width:260px;padding:8px;border:1px solid ${c};border-radius:6px;font-size:14px}`;
  const body = `<input value="name"><input value="email">`;
  const ref = await capturePage({ url: await page(css("#d1d5db"), body), width: 600, height: 200, dom: false });
  const cur = await capturePage({ url: await page(css("#f87171"), body), width: 600, height: 200 });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
  const f = important(r);
  assert.ok(f.length > 0, show(r.findings));
  assert.ok(f.some((x) => /#d1d5db/.test(x.expected) && /#f87171/.test(x.actual)), show(f));
});

test("the strict pass ignores isolated faint noise but finds a faint line", async () => {
  const W = 300;
  const H = 120;
  const white = Buffer.alloc(W * H * 4, 255);
  const noisy = Buffer.from(white);
  for (let i = 0; i < 200; i++) {
    const p = ((i * 7919) % (W * H)) * 4;
    noisy[p] = noisy[p + 1] = noisy[p + 2] = 228;
  }
  const raw = (data: Buffer) => ({ data, width: W, height: H });
  const quiet = await compareImages(raw(white), raw(noisy));
  assert.equal(quiet.diffPixels, 0);
  const line = Buffer.from(white);
  for (let x = 40; x < 240; x++) {
    const p = (60 * W + x) * 4;
    line[p] = 0xe5;
    line[p + 1] = 0xe7;
    line[p + 2] = 0xeb;
  }
  const found = await compareImages(raw(white), raw(line));
  assert.equal(found.diffPixels, 200);
  assert.equal(found.regions.length, 1);
});

// #20: a region whose colours are the same was reported as "averages #x" vs "averages #x".
test("content that only moved is described as a shift, not as two equal colours", async () => {
  const svg = (dx: number, dy: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="400"><rect width="100%" height="100%" fill="#fff"/><text x="${40 + dx}" y="${60 + dy}" font-family="Arial" font-size="16" fill="#334155">Shifted paragraph of body text</text></svg>`;
  const ref = await loadImage(await sharp(Buffer.from(svg(0, 0))).png().toBuffer());
  const cur = await loadImage(await sharp(Buffer.from(svg(1, 1))).png().toBuffer());
  const r = await compareImages(ref, cur);
  assert.ok(r.findings.length > 0);
  for (const f of r.findings) {
    const a = /averages (#[0-9a-f]{6})/.exec(f.expected)?.[1];
    const b = /averages (#[0-9a-f]{6})/.exec(f.actual)?.[1];
    assert.ok(!a || a !== b, `equal colours reported: ${show([f])}`);
  }
  assert.ok(r.findings.some((f) => /1px right and 1px down/.test(f.actual)), show(r.findings));
  assert.ok(r.findings.every((f) => f.severity === "low"), show(r.findings));
});

test("estimateShift and longestRun", () => {
  const W = 40;
  const H = 20;
  const img = (ox: number) => {
    const b = Buffer.alloc(W * H * 4, 255);
    for (let y = 5; y < 15; y++) for (let x = 10 + ox; x < 14 + ox; x++) b.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
    return b;
  };
  assert.deepEqual(estimateShift(img(0), img(2), W, H, { x: 8, y: 3, width: 12, height: 14 }), { dx: 2, dy: 0 });
  assert.equal(estimateShift(img(0), img(0), W, H, { x: 8, y: 3, width: 12, height: 14 }), undefined);
  const mask = new Uint8Array(W * H);
  for (let x = 2; x < 38; x++) mask[10 * W + x] = 1;
  assert.equal(longestRun(mask, W, { x: 0, y: 0, width: W, height: H }), 36);
  // A filled block is an area, not a line.
  const block = new Uint8Array(W * H);
  for (let y = 2; y < 18; y++) for (let x = 2; x < 38; x++) block[y * W + x] = 1;
  assert.equal(longestRun(block, W, { x: 0, y: 0, width: W, height: H }), 0);
});
