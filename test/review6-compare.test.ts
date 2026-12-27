import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, globalOffset, loadImage, offsetPixels, type RawImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Regression tests for review round 6 findings in src/compare.ts (lane "compare").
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
  dir = await mkdtemp(join(tmpdir(), "di-review6-compare-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "*{box-sizing:border-box}body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#1f2937}";
async function page(css: string, body: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return pathToFileURL(file).href;
}
const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (f: Finding[]) =>
  JSON.stringify(f.map((x) => `${x.severity}/${x.confidence} ${x.category} ${x.element ?? ""} ${x.expected} | ${x.actual}`));

/** Shift a PNG by whole pixels, repeating the edge pixels (content moves right/down for positive values). */
async function shiftPng(png: Buffer, dx: number, dy: number): Promise<Buffer> {
  const m = await sharp(png).metadata();
  const big = await sharp(png)
    .extend({ left: Math.max(0, dx), top: Math.max(0, dy), right: Math.max(0, -dx), bottom: Math.max(0, -dy), extendWith: "copy" })
    .png()
    .toBuffer();
  return sharp(big)
    .extract({ left: Math.max(0, -dx), top: Math.max(0, -dy), width: m.width!, height: m.height! })
    .png()
    .toBuffer();
}

const tableCss =
  "body{padding:32px}table{border-collapse:collapse;width:100%;font-size:14px}th{text-align:left;background:#f3f4f6;padding:10px 12px}td{padding:10px 12px;border-bottom:1px solid #e5e7eb}tr:nth-child(even) td{background:#f9fafb}.s{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px}.ok{background:#d1fae5;color:#065f46}.no{background:#fee2e2;color:#991b1b}";
const tableBody = `<table><tr><th>ID</th><th>Customer</th><th>Amount</th><th>Status</th></tr>${Array.from(
  { length: 14 },
  (_, i) =>
    `<tr><td>#INV-${1000 + i}</td><td>Customer ${String.fromCharCode(65 + i)} Ltd</td><td>$${(i * 137.5 + 99).toFixed(2)}</td><td><span class="s ${i % 3 ? "ok" : "no"}">${i % 3 ? "Paid" : "Overdue"}</span></td></tr>`,
).join("")}</table>`;
const cardsCss =
  "body{background:#fafafa;padding:32px}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:20px}.p{background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,.08)}.img{height:140px}.b{padding:14px}.b h4{margin:0 0 4px;font-size:15px}.b span{color:#16a34a;font-weight:700}";
const cardsBody = `<div class="g">${Array.from(
  { length: 8 },
  (_, i) =>
    `<div class="p"><div class="img" style="background:linear-gradient(${i * 45}deg,hsl(${i * 40},70%,70%),hsl(${i * 40 + 60},70%,50%))"></div><div class="b"><h4>Product ${i + 1}</h4><span>$${19 + i * 7}.00</span></div></div>`,
).join("")}</div>`;

/** A synthetic page: dark text-like bars and boxes on white. */
function synthetic(width: number, height: number): RawImage {
  const data = Buffer.alloc(width * height * 4, 255);
  const fill = (x0: number, y0: number, w: number, h: number, v: number) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.fill(v, (y * width + x) * 4, (y * width + x) * 4 + 3);
  };
  for (let row = 0; row < 12; row++) {
    for (let k = 0; k < 20; k++) fill(20 + k * 14 + (row % 3), 20 + row * 24, 7 + (k % 4), 11, 30 + ((row * 7 + k * 13) % 90));
  }
  fill(320, 40, 60, 200, 120);
  return { width, height, data };
}

// #6: a reference offset by a pixel and then saved lossy (JPEG or WebP) gave up to 25-28 medium
// findings on an unchanged page: the re-encode of the implementation used another block grid.
test("globalOffset finds a whole-page offset, and no offset for an aligned page or a local move", () => {
  const ref = synthetic(400, 320);
  assert.equal(globalOffset(ref, ref), undefined);
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
    [1, 1],
    [-2, 1],
  ]) {
    // Reference pixel (x, y) shows implementation pixel (x + dx, y + dy).
    const cur = { ...ref, data: offsetPixels(ref.data, ref.width, ref.height, -dx, -dy) };
    assert.deepEqual(globalOffset(ref, cur), { dx, dy }, `${dx},${dy}`);
  }
  // Only the lower half moved down by 2px: no single offset explains the page.
  const half = Buffer.from(ref.data);
  const moved = offsetPixels(ref.data, ref.width, ref.height, 0, -2);
  moved.copy(half, 160 * ref.width * 4, 160 * ref.width * 4);
  assert.equal(globalOffset(ref, { ...ref, data: half }), undefined);
  // Different sizes are never offset-matched.
  assert.equal(globalOffset(ref, synthetic(400, 300)), undefined);
});

test("offsetPixels moves pixels and repeats the edge", () => {
  const w = 3;
  const data = Buffer.from([1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255]);
  assert.deepEqual([...offsetPixels(data, w, 1, 1, 0)].filter((_, i) => i % 4 === 0), [2, 3, 3]);
  assert.deepEqual([...offsetPixels(data, w, 1, -1, 0)].filter((_, i) => i % 4 === 0), [1, 1, 2]);
  assert.deepEqual([...offsetPixels(data, w, 1, 0, 0)], [...data]);
});

for (const [name, css, body] of [
  ["table", tableCss, tableBody],
  ["cards", cardsCss, cardsBody],
] as const) {
  test(`a ${name} reference offset by a pixel and saved lossy gives no medium or high findings on an identical page`, async (t) => {
    if (!available) return t.skip("no browser");
    const cap = await capturePage({ url: await page(css, body), width: 1280, height: 900 });
    const cur = await loadImage(cap.screenshot);
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      const shifted = sharp(await shiftPng(cap.screenshot, dx, dy));
      for (const [label, enc] of [
        ["moz80", shifted.clone().jpeg({ quality: 80, mozjpeg: true })],
        ["ijg90", shifted.clone().jpeg({ quality: 90 })],
        ["webp80", shifted.clone().webp({ quality: 80 })],
      ] as const) {
        const r = await compareImages(await loadImage(await enc.toBuffer()), cur, { elements: cap.elements });
        assert.deepEqual(important(r), [], `${dx},${dy} ${label}: ${show(important(r))}`);
        const off = r.findings.find((f) => f.key === "visual-difference|page-offset|");
        assert.ok(off && off.severity === "low", `${dx},${dy} ${label}: ${show(r.findings)}`);
        assert.ok(r.warnings.some((w) => /whole implementation is drawn/.test(w)), JSON.stringify(r.warnings));
      }
    }
  });
}

test("a real change against an offset lossy reference is still found", async (t) => {
  if (!available) return t.skip("no browser");
  const ref = await capturePage({ url: await page(tableCss, tableBody), width: 1280, height: 900, dom: false });
  const cur = await capturePage({ url: await page(`${tableCss}th{background:#dbeafe}`, tableBody), width: 1280, height: 900 });
  const lossy = await sharp(await shiftPng(ref.screenshot, 1, 1)).jpeg({ quality: 90 }).toBuffer();
  const r = await compareImages(await loadImage(lossy), await loadImage(cur.screenshot), { elements: cur.elements });
  const top = important(r)[0];
  assert.ok(top && top.category === "color" && /^th/.test(top.element ?? ""), show(r.findings));
});

test("an unshifted lossy or PNG reference is not treated as offset", async (t) => {
  if (!available) return t.skip("no browser");
  const cap = await capturePage({ url: await page(cardsCss, cardsBody), width: 1280, height: 900 });
  for (const ref of [
    await sharp(cap.screenshot).jpeg({ quality: 80, mozjpeg: true }).toBuffer(),
    await sharp(await shiftPng(cap.screenshot, 1, 0)).png().toBuffer(),
  ]) {
    const r = await compareImages(await loadImage(ref), await loadImage(cap.screenshot), { elements: cap.elements });
    assert.ok(!r.findings.some((f) => f.key === "visual-difference|page-offset|"), show(r.findings));
  }
});

// #0: a real change made a sharp default WebP reference count as "unreproducible", which capped a
// true header background change (#f3f4f6 -> #dbeafe) at low/low.
test("a background change over a whole element keeps its severity against a WebP reference", async (t) => {
  if (!available) return t.skip("no browser");
  const ref = await capturePage({ url: await page(tableCss, tableBody), width: 1280, height: 900, dom: false });
  const cur = await capturePage({ url: await page(`${tableCss}th{background:#dbeafe}`, tableBody), width: 1280, height: 900 });
  for (const quality of [60, 80]) {
    const webp = await sharp(ref.screenshot).webp({ quality }).toBuffer();
    const r = await compareImages(await loadImage(webp), await loadImage(cur.screenshot), { elements: cur.elements });
    const th = r.findings.filter((f) => f.category === "color" && /^th/.test(f.element ?? ""));
    assert.ok(th.length > 0 && th.every((f) => f.severity !== "low"), `q${quality}: ${show(r.findings)}`);
  }
});
