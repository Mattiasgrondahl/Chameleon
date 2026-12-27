import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Noise handling fixed in review round 5 (lane analyzeNoise): a 1px or sub-pixel offset between the
// reference and the implementation must not produce medium or high element findings. Each test must stay fixed.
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
  dir = await mkdtemp(join(tmpdir(), "di-review5-analyzeNoise-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "*{box-sizing:border-box}body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#111827}";
async function page(css: string, body: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return pathToFileURL(file).href;
}

/** `png` moved right by dx and down by dy, padded with its top-left colour and cropped back to size. */
async function shift(png: Buffer, dx: number, dy: number): Promise<Buffer> {
  const m = await sharp(png).metadata();
  const { data } = await sharp(png).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  const background = { r: data[0], g: data[1], b: data[2], alpha: 1 };
  const big = await sharp(png).extend({ left: dx, top: dy, background }).png().toBuffer();
  return sharp(big).extract({ left: 0, top: 0, width: m.width as number, height: m.height as number }).png().toBuffer();
}

/** The implementation (`curCss`) against a reference rendered from `refCss` and then moved by (dx, dy) pixels. */
async function shifted(refCss: string, curCss: string, body: string, dx: number, dy: number, size = { width: 1280, height: 900 }): Promise<CompareResult> {
  const ref = await capturePage({ url: await page(refCss, body), ...size, dom: false });
  const cur = await capturePage({ url: await page(curCss, body), ...size });
  return compareImages(await loadImage(await shift(ref.screenshot, dx, dy)), await loadImage(cur.screenshot), { elements: cur.elements });
}

/** Non-low findings made by the element analysis (the page-level visual-difference summary is not one). */
const elementNoise = (r: CompareResult): Finding[] =>
  r.findings.filter((f) => f.severity !== "low" && f.category !== "visual-difference" && f.category !== "size-mismatch");
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.severity} ${x.category} ${x.element} ${x.property ?? ""} ${x.expected} | ${x.actual}`));

const CARDS_CSS =
  "body{background:#fafafa;padding:32px}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:20px}.p{background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,.08)}.img{height:140px}.b{padding:14px}.b h4{margin:0 0 4px;font-size:15px}.b span{color:#16a34a;font-weight:700}.b small{display:block;color:#9ca3af;font-size:12px;margin-top:4px}.st{color:#f59e0b;font-size:13px}";
const CARDS =
  '<div class="g">' +
  [0, 1, 2, 3, 4, 5, 6, 7]
    .map(
      (i) =>
        `<div class="p"><div class="img" style="background:linear-gradient(${i * 45}deg,hsl(${i * 40},70%,70%),hsl(${i * 40 + 60},70%,50%))"></div><div class="b"><h4>Product ${i + 1}</h4><span>$${19 + 7 * i}.00</span><div class="st">★★★★☆</div><small>Free shipping</small></div></div>`,
    )
    .join("") +
  "</div>";

// #0: a 1px whole-page offset made up high padding and position and medium radius findings on the
// second-row shadowed cards (the reference box grew into the gap and the shadow of the row above).
for (const [dx, dy] of [
  [1, 0],
  [0, 1],
  [1, 1],
]) {
  test(`a ${dx},${dy}px offset of a grid of shadowed cards gives no padding, position or radius findings`, async (t) => {
    if (!available) return t.skip("no browser");
    const r = await shifted(CARDS_CSS, CARDS_CSS, CARDS, dx, dy);
    assert.deepEqual(elementNoise(r), [], show(r.findings));
    const layout = r.findings.filter((f) => ["spacing", "position", "border-radius", "size"].includes(f.category) && f.severity !== "low");
    assert.equal(layout.length, 0, show(layout));
  });
}

test("a real padding change of the cards is still found under a 1px offset", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await shifted(CARDS_CSS.replace(".b{padding:14px}", ".b{padding:30px}"), CARDS_CSS, CARDS, 1, 0);
  const hit = r.findings.filter((f) => f.severity !== "low" && (f.category === "spacing" || f.category === "size"));
  assert.ok(hit.length > 0, show(r.findings));
});

// #3: a 1px offset made 1px-wide slivers at glyph and box edges into medium unexpected elements.
const LANDING_CSS =
  "nav{display:flex;justify-content:space-between;align-items:center;padding:16px 48px;border-bottom:1px solid #e5e7eb}nav a{margin-left:24px;color:#4b5563;font-size:14px}.logo{font-weight:700;font-size:20px;color:#4f46e5}.hero{padding:80px 48px;background:linear-gradient(135deg,#eef2ff,#fdf2f8);text-align:center}.hero h1{font-size:48px;margin:0 0 16px}.hero p{font-size:18px;color:#6b7280;max-width:560px;margin:0 auto 32px}.btn{display:inline-block;padding:12px 28px;border-radius:8px;background:#4f46e5;color:#fff;font-weight:600}.btn2{background:#fff;color:#4f46e5;border:1px solid #c7d2fe;margin-left:12px}";
const LANDING =
  '<nav><span class="logo">Acme</span><div><a>Product</a><a>Pricing</a><a>Docs</a></div></nav><section class="hero"><h1>Ship faster with Acme</h1><p>The all-in-one platform for teams who want to build, test and deploy without the busywork.</p><span class="btn">Start free</span><span class="btn btn2">Book a demo</span></section>';
const DASH_CSS =
  "body{display:flex;background:#f8fafc}aside{width:220px;background:#0f172a;color:#cbd5e1;min-height:900px;padding:24px 16px}aside div{padding:10px 12px;border-radius:6px;font-size:14px;margin-bottom:4px}aside .a{background:#1e293b;color:#fff}main{flex:1;padding:32px}.k{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}.k div{background:#fff;border-radius:10px;padding:20px;border:1px solid #e2e8f0}.k b{display:block;font-size:28px;margin-top:6px}.k span{font-size:12px;color:#64748b}";
const DASH =
  '<aside><div style="font-weight:700;color:#fff;font-size:18px">Panel</div><div class="a">Overview</div><div>Orders</div><div>Customers</div></aside><main><h2 style="margin-top:0">Overview</h2><div class="k"><div><span>Revenue</span><b>$48.2k</b></div><div><span>Orders</span><b>1,204</b></div><div><span>Users</span><b>8,931</b></div><div><span>Churn</span><b>2.4%</b></div></div></main>';
for (const [name, css, body] of [
  ["landing", LANDING_CSS, LANDING],
  ["dashboard", DASH_CSS, DASH],
] as const) {
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
  ]) {
    test(`a ${dx},${dy}px offset of the ${name} page reports no missing or unexpected element`, async (t) => {
      if (!available) return t.skip("no browser");
      const r = await shifted(css, css, body, dx, dy);
      const bad = r.findings.filter((f) => (f.category === "unexpected-element" || f.category === "missing-element") && f.severity !== "low");
      assert.deepEqual(bad, [], show(r.findings));
      assert.deepEqual(elementNoise(r), [], show(r.findings));
    });
  }
}

test("a badge that is really missing is still a missing element under a 1px offset", async (t) => {
  if (!available) return t.skip("no browser");
  const css = ".c{margin:40px;padding:20px;width:320px;border:1px solid #e5e7eb}.dot{display:inline-block;width:28px;height:28px;border-radius:50%;background:#ef4444;margin-left:12px;vertical-align:middle}";
  const ref = await capturePage({ url: await page(css, '<div class="c">Inbox <span class="dot"></span></div>'), width: 600, height: 300, dom: false });
  const cur = await capturePage({ url: await page(css, '<div class="c">Inbox <span></span></div>'), width: 600, height: 300 });
  const r = await compareImages(await loadImage(await shift(ref.screenshot, 1, 0)), await loadImage(cur.screenshot), { elements: cur.elements });
  assert.ok(r.findings.some((f) => f.severity !== "low"), show(r.findings));
});

// #4: text drawn half a pixel off on both axes read as medium "renders differently", and a
// right-hand table cell locked onto the row above ("$80.00" on the "0.00" of "$1,200.00").
const HALF_CSS =
  ".c{margin:32px;width:300px;padding:20px;border:1px solid #e5e7eb;border-radius:12px}.tag{display:inline-block;font-size:12px;padding:2px 8px;border-radius:999px;background:#ecfdf5;color:#047857}.p{font-size:13px;color:#6b7280}td{padding:8px 12px;font-size:14px}";
const HALF =
  '<div class="c"><h3 style="margin:0 0 12px">Analytics</h3><span class="tag">New</span> <span class="p">/month</span></div><table><tr><td>#INV-1001</td><td>Acme Corp</td><td>$1,200.00</td></tr><tr><td>#INV-1002</td><td>Globex</td><td>$80.00</td></tr></table>';
for (const [name, extra] of [
  ["x", ".c,table{position:relative;left:0.5px}"],
  ["xy", ".c,table{position:relative;left:0.5px;top:0.5px}"],
  ["transform", "body{transform:translate(0.5px,0.5px)}"],
]) {
  test(`unchanged text drawn half a pixel off (${name}) gives no medium content or position findings`, async (t) => {
    if (!available) return t.skip("no browser");
    const r = await shifted(HALF_CSS + extra, HALF_CSS, HALF, 0, 0, { width: 600, height: 300 });
    assert.deepEqual(elementNoise(r), [], show(r.findings));
  });
}

test("changed wording drawn half a pixel off is still reported", async (t) => {
  if (!available) return t.skip("no browser");
  const extra = ".c,table{position:relative;left:0.5px;top:0.5px}";
  const ref = await capturePage({ url: await page(HALF_CSS + extra, HALF.replace("/month", "/week").replace(">New<", ">Hot<")), width: 600, height: 300, dom: false });
  const cur = await capturePage({ url: await page(HALF_CSS, HALF), width: 600, height: 300 });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
  const words = r.findings.filter((f) => f.severity !== "low" && (f.element?.includes("span.p") || f.element?.includes("span.tag")));
  assert.ok(words.length > 0, show(r.findings));
});
