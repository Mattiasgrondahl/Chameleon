import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, demoteSideEffects, fitWebpQuality, loadImage, readVp8Header } from "../src/compare.js";
import type { CompareResult, DomElement, Finding } from "../src/types.js";

// Regression tests for review round 5 findings in src/compare.ts (lane "compare").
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
  dir = await mkdtemp(join(tmpdir(), "di-review5-compare-"));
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
async function run(refCss: string, curCss: string, refBody: string, curBody = refBody, size = { width: 900, height: 700 }): Promise<CompareResult> {
  const ref = await capturePage({ url: await page(refCss, refBody), ...size, dom: false });
  const cur = await capturePage({ url: await page(curCss, curBody), ...size });
  return compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
}
const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (f: Finding[]) =>
  JSON.stringify(f.map((x) => `${x.severity}/${x.confidence} ${x.category} ${x.element ?? ""} ${x.property ?? ""} ${x.expected} | ${x.actual}`));

const cardsCss =
  "body{background:#fafafa;padding:32px}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:20px}.p{background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,.08)}.img{height:140px}.b{padding:14px}.b h4{margin:0 0 4px;font-size:15px}.b span{color:#16a34a;font-weight:700}";
const cardsBody = `<div class="g">${Array.from(
  { length: 8 },
  (_, i) =>
    `<div class="p"><div class="img" style="background:linear-gradient(${i * 45}deg,hsl(${i * 40},70%,70%),hsl(${i * 40 + 60},70%,50%))"></div><div class="b"><h4>Product ${i + 1}</h4><span>$${19 + i * 7}.00</span></div></div>`,
).join("")}</div>`;
const tableCss =
  "body{padding:32px}table{border-collapse:collapse;width:100%;font-size:14px}th{text-align:left;background:#f3f4f6;padding:10px 12px}td{padding:10px 12px;border-bottom:1px solid #e5e7eb}tr:nth-child(even) td{background:#f9fafb}";
const tableBody = `<table><tr><th>ID</th><th>Customer</th><th>Amount</th></tr>${Array.from(
  { length: 14 },
  (_, i) => `<tr><td>#INV-${1000 + i}</td><td>Customer ${String.fromCharCode(65 + i)} Ltd</td><td>$${(i * 137.5 + 99).toFixed(2)}</td></tr>`,
).join("")}</table>`;

// #1: a lossy WebP reference of an identical page gave medium and high radius, padding and text findings.
test("readVp8Header and fitWebpQuality recover the quality of a sharp WebP", async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="100%" height="100%" fill="#f3f4f6"/><rect x="20" y="20" width="120" height="60" rx="10" fill="#6366f1"/><text x="30" y="105" font-size="14">Hello</text></svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  const cur = await loadImage(png);
  for (const q of [30, 75, 82, 90]) {
    const webp = await sharp(png).webp({ quality: q }).toBuffer();
    const header = readVp8Header(webp);
    assert.ok(header, `q${q}`);
    const ref = await loadImage(webp);
    assert.deepEqual(ref.webp, header);
    assert.equal(ref.format, "webp");
    const fit = await fitWebpQuality(cur.data, cur.width, cur.height, header);
    assert.equal(fit?.quality, q);
    assert.equal(fit?.exactHeader, true);
  }
  assert.equal(readVp8Header(png), undefined);
  assert.equal(readVp8Header(await sharp(png).webp({ lossless: true }).toBuffer()), undefined);
});

for (const [name, css, body] of [
  ["cards", cardsCss, cardsBody],
  ["table", tableCss, tableBody],
] as const) {
  for (const width of [1280, 390]) {
    test(`WebP q75 references of an identical ${name} page at ${width}px give no medium or high findings`, async (t) => {
      if (!available) return t.skip("no browser");
      const cap = await capturePage({ url: await page(css, body), width, height: 900 });
      const cur = await loadImage(cap.screenshot);
      const exact = await compareImages(await loadImage(await sharp(cap.screenshot).webp({ quality: 75 }).toBuffer()), cur, {
        elements: cap.elements,
      });
      assert.deepEqual(exact.findings, [], show(exact.findings));
      assert.ok(!exact.warnings.some((w) => /cannot reproduce/.test(w)), JSON.stringify(exact.warnings));
      // Encoder settings the re-encode cannot reproduce leave noise: it must stay low.
      for (const extra of [{ effort: 6 }, { smartSubsample: true }]) {
        const ref = await loadImage(await sharp(cap.screenshot).webp({ quality: 75, ...extra }).toBuffer());
        const r = await compareImages(ref, cur, { elements: cap.elements });
        assert.deepEqual(important(r), [], `${JSON.stringify(extra)}: ${show(important(r))}`);
      }
    });
  }
}

test("a WebP reference that cannot be reproduced says so", async (t) => {
  if (!available) return t.skip("no browser");
  const cap = await capturePage({ url: await page(cardsCss, cardsBody), width: 1280, height: 900 });
  const ref = await loadImage(await sharp(cap.screenshot).webp({ quality: 75, smartSubsample: true }).toBuffer());
  const r = await compareImages(ref, await loadImage(cap.screenshot), { elements: cap.elements });
  assert.ok(r.warnings.some((w) => /reference WebP .* cannot reproduce/.test(w)), JSON.stringify(r.warnings));
});

test("a real padding change against a WebP q75 reference is still found", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (p: number) => `.c{margin:40px;width:400px;border:1px solid #d1d5db;border-radius:12px;padding:${p}px}h3{margin:0 0 8px}p{margin:0}`;
  const body = `<div class="c"><h3>Title</h3><p>Some body text.</p></div>`;
  const refCap = await capturePage({ url: await page(css(40), body), width: 900, height: 700, dom: false });
  const cur = await capturePage({ url: await page(css(16), body), width: 900, height: 700 });
  const ref = await loadImage(await sharp(refCap.screenshot).webp({ quality: 75 }).toBuffer());
  const r = await compareImages(ref, await loadImage(cur.screenshot), { elements: cur.elements });
  assert.ok(important(r).some((f) => f.category === "spacing" && f.element === "div.c"), show(r.findings));
  assert.ok(!r.warnings.some((w) => /cannot reproduce/.test(w)), JSON.stringify(r.warnings));
});

// WebP compresses each part by how the whole picture looks, so one large change alters the rest.
test("a large change does not make the rest of a WebP reference unreadable", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (p: number) => `.c{margin:40px;width:400px;border:1px solid #d1d5db;border-radius:12px;padding:${p}px}h3{margin:0 0 8px}p{margin:0}`;
  const body = `<div class="c"><h3>Title</h3><p>Some body text.</p></div><p style="margin:40px">Prices include the ferry and one bag.</p>`;
  const design = await capturePage({ url: await page(css(40), body), width: 900, height: 700, dom: false });
  const ref = await loadImage(await sharp(design.screenshot).webp({ quality: 75 }).toBuffer());
  for (const p of [12, 20, 56]) {
    const cur = await capturePage({ url: await page(css(p), body), width: 900, height: 700 });
    const r = await compareImages(ref, await loadImage(cur.screenshot), { elements: cur.elements });
    assert.ok(important(r).some((f) => f.property === "padding" && f.element === "div.c" && /top ≈ 40px, left ≈ 40px/.test(f.expected)), `${p}: ${show(r.findings)}`);
  }
});

// #2 / #5: an exact 1px offset of the whole page gave medium/high "straight edge" findings and a
// medium/high "N% of pixels differ" summary.
const darkCss =
  "body{background:#0b1020;color:#e5e7eb;padding:40px}.c{background:#121a2f;border:1px solid #1f2a44;border-radius:14px;padding:24px;margin-bottom:16px;display:flex;align-items:center;gap:16px}.i{width:44px;height:44px;border-radius:10px;background:#1d4ed8}.t{flex:1}.t b{display:block}.t span{font-size:13px;color:#94a3b8}";
const darkBody = `<h2>Notifications</h2>${["Email", "Push", "SMS", "Slack", "Weekly digest"]
  .map((n) => `<div class="c"><div class="i"></div><div class="t"><b>${n}</b><span>Receive ${n.toLowerCase()} updates about your account</span></div></div>`)
  .join("")}`;

/** The screenshot moved by (dx, dy): padded on the left/top with the corner colour and cropped back. */
async function shifted(png: Buffer, dx: number, dy: number): Promise<Buffer> {
  const m = await sharp(png).metadata();
  const { data } = await sharp(png).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  const bg = { r: data[0], g: data[1], b: data[2], alpha: 1 };
  const big = await sharp(png).extend({ left: dx, top: dy, background: bg }).png().toBuffer();
  return sharp(big)
    .extract({ left: 0, top: 0, width: m.width as number, height: m.height as number })
    .png()
    .toBuffer();
}

for (const [name, css, body] of [
  ["dark", darkCss, darkBody],
  ["table", tableCss, `<h2>Invoices</h2>${tableBody}`],
] as const) {
  test(`a ${name} page offset by 1px gives no medium or high findings`, async (t) => {
    if (!available) return t.skip("no browser");
    const cap = await capturePage({ url: await page(css, body), width: 1280, height: 900 });
    const cur = await loadImage(cap.screenshot);
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      const r = await compareImages(await loadImage(await shifted(cap.screenshot, dx, dy)), cur, { elements: cap.elements });
      assert.deepEqual(important(r), [], `${dx},${dy}: ${show(important(r))}`);
    }
  });
}

test("a 1px border recolour is still a medium finding", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (c: string) => `.c{margin:40px;width:400px;height:120px;border:1px solid ${c};border-radius:8px}`;
  const f = important(await run(css("#d1d5db"), css("#2563eb"), `<div class="c"></div>`));
  assert.ok(f.length > 0, show(f));
});

// #6: a real move was demoted behind a heading finding that changes no height.
const sec = (fw: number, pm: number) =>
  `section{padding:20px 40px}h2{font-size:24px;font-weight:${fw};margin:0 0 ${pm}px}p{margin:0;font-size:15px}`;
const sbody = `<section><h2>First heading</h2><p>First paragraph of text here.</p></section>`;
for (const [name, refCss] of [
  ["font-weight", sec(400, 30)],
  ["letter-spacing", `${sec(700, 30)}h2{letter-spacing:1px}`],
] as const) {
  test(`a 20px move of p is not blamed on a ${name} change of the heading above it`, async (t) => {
    if (!available) return t.skip("no browser");
    const r = await run(refCss, sec(700, 10), sbody);
    const p = r.findings.filter((f) => f.element === "p" && (f.category === "position" || f.category === "spacing"));
    assert.ok(p.length > 0, show(r.findings));
    assert.ok(p.every((f) => f.severity !== "low" && !/side effect/.test(f.suggestion)), show(r.findings));
  });
}

test("demoteSideEffects still demotes behind a font-size change large enough to push", () => {
  const style = {} as DomElement["style"];
  const el = (index: number, parent: number, selector: string, y: number, height: number): DomElement => ({
    index,
    parent,
    depth: parent < 0 ? 0 : 1,
    selector,
    tag: selector,
    box: { x: 0, y, width: 300, height },
    isLeaf: true,
    text: "",
    style,
  });
  const els = [el(0, -1, "main", 0, 200), el(1, 0, "h1", 0, 37), el(2, 0, "p", 40, 20)];
  const pos: Finding = {
    key: "position|p|",
    category: "position",
    severity: "high",
    confidence: "high",
    basis: "estimated",
    region: { x: 0, y: 40, width: 300, height: 20 },
    element: "p",
    expected: "top-left ≈ (0, 58)",
    actual: "top-left (0, 40)",
    suggestion: "Move p 18px down.",
  };
  const font = (scale: number): Finding => ({
    key: "typography|h1|font-size",
    category: "typography",
    severity: "high",
    confidence: "high",
    basis: "estimated",
    region: { x: 0, y: 0, width: 300, height: 37 },
    element: "h1",
    property: "font-size",
    expected: `font-size ≈ ${Math.round(32 * scale)}px (text matches the reference at ${scale}x)`,
    actual: "font-size 32px",
    suggestion: "Set font-size.",
  });
  assert.equal(demoteSideEffects([pos, font(1.5)], els)[0].severity, "low");
  assert.equal(demoteSideEffects([pos, font(1.06)], els)[0].severity, "high");
  const inPlace: Finding = {
    ...font(1),
    key: "content|h1|",
    category: "content",
    property: undefined,
    expected: "Text rendered as in the reference",
    actual: '"Title" is drawn at the same place but renders differently (weight, line height, font or text)',
  };
  assert.equal(demoteSideEffects([pos, inPlace], els)[0].severity, "high");
});

// #10: the area a list's last item left stayed a medium visual-difference beside the list-level finding.
test("a changed gap between fixed-width items leaves no medium visual-difference", async (t) => {
  if (!available) return t.skip("no browser");
  const row = (g: number) =>
    `.row{display:flex;gap:${g}px;padding:40px}.row div{width:160px;padding:16px;background:#eef2ff;border-radius:8px}`;
  const f = important(await run(row(24), row(12), `<div class="row"><div>Alpha</div><div>Bravo</div><div>Charlie</div><div>Delta</div></div>`));
  assert.ok(f.some((x) => x.category === "spacing" && x.property === "gap"), show(f));
  assert.ok(!f.some((x) => x.category === "visual-difference"), show(f));
});

test("a list that lost its first items leaves no medium visual-difference", async (t) => {
  if (!available) return t.skip("no browser");
  const L = ["Unlimited projects", "Priority support", "Custom domains", "Team roles", "Audit log", "SSO login"];
  const lc = "ul,ol{margin:40px;padding:0 0 0 20px;width:400px}li{margin:0 0 12px;font-size:16px}";
  const list = (tag: string, a: string[]) => `<${tag}>${a.map((x) => `<li>${x}</li>`).join("")}</${tag}>`;
  for (const [tag, n] of [
    ["ol", 1],
    ["ul", 2],
  ] as const) {
    const f = important(await run(lc, lc, list(tag, L), list(tag, L.slice(n))));
    assert.ok(f.some((x) => x.category === "missing-element"), `${tag}: ${show(f)}`);
    assert.ok(!f.some((x) => x.category === "visual-difference"), `${tag}: ${show(f)}`);
  }
});
