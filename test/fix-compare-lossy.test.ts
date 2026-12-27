import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import { findImages } from "../src/discover.js";
import { runInspection } from "../src/inspect.js";
import type { CompareResult, DomElement, Finding, Rect } from "../src/types.js";

// Lossy (JPEG, WebP) and rotated inputs in src/compare.ts.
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
  dir = await mkdtemp(join(tmpdir(), "di-fix-compare-lossy-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (r: CompareResult) =>
  `diff ${r.diffPixels} ${JSON.stringify(r.findings.map((x) => `${x.severity} ${x.category} ${x.element ?? ""} ${JSON.stringify(x.region)} ${x.actual}`))} ${JSON.stringify(r.warnings)}`;

interface Shot {
  png: Buffer;
  elements: DomElement[];
  url: string;
}
async function shoot(html: string, width: number, height: number): Promise<Shot> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8">${html}`);
  const url = pathToFileURL(file).href;
  const cap = await capturePage({ url, width, height });
  return { png: cap.screenshot, elements: cap.elements, url };
}
async function save(name: string, bytes: Buffer): Promise<string> {
  const file = join(dir, `${counter++}-${name}`);
  await writeFile(file, bytes);
  return file;
}

const appPage = (css = "") => `<style>*{box-sizing:border-box}body{margin:0;font:16px Arial;color:#1f2937;background:#fff}
.side{position:absolute;left:0;top:0;width:220px;height:600px;padding:24px;background:#f1f5f9}
.side p{margin:0 0 18px}.main{margin-left:220px;padding:32px}
.notice{padding:20px;background:#fef9c3;margin-bottom:24px}.card{border:1px solid #cbd5e1;border-radius:8px;padding:24px;margin-bottom:24px}
.btn{display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:6px}${css}</style>
<div class="side"><p>Overview</p><p>Projects</p><p>Invoices</p><p>Settings</p></div>
<div class="main"><h1>Invoices</h1><div class="notice">Your trial ends in five days. Add a card to keep your data.</div>
<div class="card"><h3>March 2026</h3><p>Paid on the third of April by bank transfer.</p><span class="btn">Download</span></div>
<div class="card"><h3>February 2026</h3><p>Paid on the second of March by bank transfer.</p></div></div>`;

// --- a pale background missing against a WebP reference

for (const quality of [60, 80, 90]) {
  test(`a missing pale sidebar background is found against a WebP q${quality} reference`, async (t) => {
    if (!available) return t.skip("no browser");
    const ref = await shoot(appPage(), 1000, 600);
    const cur = await shoot(appPage(".side{background:#fff}"), 1000, 600);
    const reference = await save("ref.webp", await sharp(ref.png).webp({ quality }).toBuffer());
    const o = await runInspection({ baseDir: dir, outDir: join(dir, `out${counter++}`), reference, url: cur.url, width: 1000, height: 600 });
    assert.ok(important(o.result).some((f) => /side/.test(f.element ?? "")), show(o.result));
    assert.notEqual(o.progress.status, "target-reached");
  });
}

test("a WebP from other encoder settings still gives no medium finding on the same page", async (t) => {
  if (!available) return t.skip("no browser");
  const cur = await shoot(appPage(), 1000, 600);
  for (const options of [{ quality: 75, smartSubsample: true }, { quality: 50, effort: 6 }, { quality: 60, preset: "text" as const }]) {
    const r = await compareImages(await loadImage(await sharp(cur.png).webp(options).toBuffer()), await loadImage(cur.png), { elements: cur.elements });
    assert.deepEqual(important(r), [], `${JSON.stringify(options)} ${show(r)}`);
  }
});

// --- masks over content that differs, against a lossy reference

const adPage = (ad: string, button = "#2563eb") => `<style>*{box-sizing:border-box;margin:0}body{font:15px Arial;background:#fff;color:#223}
header{height:61px;border-bottom:1px solid #ddd;padding:20px 24px;font-weight:700}
.ad{margin:30px 0 0 40px;width:600px;height:77px;background:${ad}}
.card{margin:16px 0 0 41px;width:591px;height:150px;border:1px solid #ccd;border-radius:8px;padding:20px}
button{margin-top:20px;background:${button};color:#fff;border:0;border-radius:6px;padding:10px 18px}</style>
<main><header>Acme store</header><div class="ad"></div><section class="card"><h2>Your order</h2><p>Two items are on the way.</p><button>Track order</button></section></main>`;
const AD: Rect[] = [{ x: 40, y: 91, width: 600, height: 77 }];

test("different content under an exact mask does not leak out of it on a lossy reference", async (t) => {
  if (!available) return t.skip("no browser");
  const ref = await shoot(adPage("#1b2a4a"), 680, 400);
  const other = await shoot(adPage("#ffd400"), 680, 400);
  const real = await shoot(adPage("#ffd400", "#16a34a"), 680, 400);
  const pipe = sharp(ref.png);
  for (const [name, bytes] of [
    ["q80", await pipe.clone().jpeg({ quality: 80 }).toBuffer()],
    ["mozjpeg", await pipe.clone().jpeg({ quality: 80, mozjpeg: true }).toBuffer()],
    ["webp", await pipe.clone().webp({ quality: 75 }).toBuffer()],
  ] as const) {
    const reference = await loadImage(bytes);
    const current = await loadImage(other.png);
    const before = Buffer.from(current.data);
    const r = await compareImages(reference, current, { elements: other.elements, masks: AD });
    assert.deepEqual(r.findings, [], `${name} ${show(r)}`);
    assert.ok(before.equals(current.data), "the caller's pixels are not changed");
    const b = await compareImages(reference, await loadImage(real.png), { elements: real.elements, masks: AD });
    assert.ok(important(b).some((f) => /button/.test(f.element ?? "")), `${name} ${show(b)}`);
  }
});

// --- a page much taller than a lossy reference

test("a page taller than the WebP or JPEG size limit is compared, not refused", async () => {
  const width = 64;
  const plain = (height: number) => sharp({ create: { width, height, channels: 3, background: "#336699" } }).png().toBuffer();
  const small = await plain(80);
  for (const [bytes, height] of [
    [await sharp(small).webp({ quality: 80 }).toBuffer(), 16_384],
    [await sharp(small).jpeg({ quality: 80 }).toBuffer(), 65_536],
  ] as const) {
    const r = await compareImages(await loadImage(bytes), await loadImage(await plain(height)));
    assert.deepEqual(r.findings.map((f) => f.category), ["size-mismatch"], show(r));
  }
});

test("a lossy reference of the exact top of a taller page leaves no difference in the shared part", async () => {
  const width = 330;
  const height = 2400;
  const rows = Array.from({ length: 80 }, (_, i) => `<text x="20" y="${24 + i * 30}" font-size="16" fill="#${i % 2 ? "1f2937" : "b91c1c"}">Row number ${i * 37}</text>`).join("");
  const page = await sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#f8fafc"/>${rows}</svg>`),
  )
    .png()
    .toBuffer();
  const top = sharp(page).extract({ left: 0, top: 0, width, height: 805 });
  // Only the padding below the reference differs, as with a PNG of the same area.
  const padding = (await compareImages(await loadImage(await top.clone().png().toBuffer()), await loadImage(page))).diffPixels;
  for (const bytes of [await top.clone().webp({ quality: 80 }).toBuffer(), await top.clone().jpeg({ quality: 80 }).toBuffer()]) {
    const r = await compareImages(await loadImage(bytes), await loadImage(page));
    assert.equal(r.diffPixels, padding, show(r));
    assert.deepEqual(r.findings.map((f) => f.category), ["size-mismatch"], show(r));
    assert.ok(!r.warnings.some((w) => /cannot reproduce/.test(w)), show(r));
  }
});

// --- a lossy screenshot of the implementation

const shopPage = (button = "#dc2626", word = "Track every tree, crate and delivery from one place. Updated hourly.") =>
  `<body style="margin:0;font:15px/1.5 Arial;background:#fff;color:#1f2937">
<header style="background:#0f766e;color:#fff;padding:16px 24px;font-size:20px;font-weight:700">Orchard <span style="float:right;font-size:14px">Docs Pricing Login</span></header>
<main style="padding:24px"><h1 style="margin:0 0 12px">Quarterly harvest</h1><p>${word}</p>
<div style="display:flex;gap:16px">${["Apples", "Pears", "Plums"]
    .map(
      (name, i) =>
        `<section style="flex:1;border:1px solid #d1d5db;border-radius:10px;padding:16px;background:#f9fafb"><h3 style="margin:0">${name}</h3><p>${1200 + i * 37} crates shipped</p><button style="background:${i === 1 ? button : "#dc2626"};color:#fff;border:0;border-radius:6px;padding:8px 14px">Open report</button></section>`,
    )
    .join("")}</div>
<ul>${[1, 2, 3, 4, 5].map((i) => `<li>Delivery ${i} arrived at the depot</li>`).join("")}</ul></main></body>`;

const encoders: Record<string, (png: Buffer) => Promise<Buffer>> = {
  png: async (b) => b,
  jpeg60: (b) => sharp(b).jpeg({ quality: 60 }).toBuffer(),
  jpeg80: (b) => sharp(b).jpeg({ quality: 80 }).toBuffer(),
  jpeg90: (b) => sharp(b).jpeg({ quality: 90 }).toBuffer(),
  jpeg444: (b) => sharp(b).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer(),
  mozjpeg: (b) => sharp(b).jpeg({ quality: 75, mozjpeg: true }).toBuffer(),
  webp80: (b) => sharp(b).webp({ quality: 80 }).toBuffer(),
};
const compareAs = async (ref: string, refPng: Buffer, cur: string, curPng: Buffer) =>
  compareImages(await loadImage(await encoders[ref](refPng)), await loadImage(await encoders[cur](curPng)));

for (const format of ["jpeg60", "jpeg80", "jpeg90", "mozjpeg", "webp80"]) {
  test(`a ${format} screenshot of the same page matches a PNG design and asks for a PNG`, async (t) => {
    if (!available) return t.skip("no browser");
    const same = (await shoot(shopPage(), 1000, 640)).png;
    const wrong = (await shoot(shopPage("#2563eb"), 1000, 640)).png;
    const r = await compareAs("png", same, format, same);
    assert.deepEqual(r.findings, [], show(r));
    assert.equal(r.warnings.length, 1, show(r));
    assert.match(r.warnings[0], /current screenshot .*PNG/);
    // The report shows the design itself, not the compressed copy.
    assert.ok((await loadImage(r.referencePng)).data.equals((await loadImage(same)).data));
    const b = await compareAs("png", same, format, wrong);
    assert.equal(important(b).length, 1, show(b));
  });
}

test("two lossy images with different settings give no medium finding on the same page, but a real change does", async (t) => {
  if (!available) return t.skip("no browser");
  const same = (await shoot(shopPage(), 1000, 640)).png;
  const wrong = (await shoot(shopPage("#2563eb"), 1000, 640)).png;
  const text = (await shoot(shopPage("#dc2626", "Every order now ships with a printed label and a return form inside."), 1000, 640)).png;
  for (const [ref, cur] of [
    ["jpeg90", "jpeg60"],
    ["jpeg60", "jpeg90"],
    ["jpeg80", "webp80"],
    ["jpeg444", "jpeg60"],
    ["jpeg80", "jpeg444"],
  ]) {
    const r = await compareAs(ref, same, cur, same);
    assert.deepEqual(important(r), [], `${ref} ${cur} ${show(r)}`);
    assert.ok(r.warnings.some((w) => /current screenshot .*PNG/.test(w)), show(r));
    for (const changed of [wrong, text]) {
      const b = await compareAs(ref, same, cur, changed);
      assert.ok(important(b).length > 0, `${ref} ${cur} ${show(b)}`);
    }
  }
  const twins = await compareAs("jpeg80", same, "jpeg80", same);
  assert.deepEqual(twins.findings, [], show(twins));
});

// --- EXIF orientation

/** `png` stored turned, with the tag that turns it back. */
async function turned(png: Buffer, orientation: number, format: "jpeg" | "png" | "webp"): Promise<Buffer> {
  const angle = { 3: 180, 6: 270, 8: 90 }[orientation] as number;
  const pipe = sharp(await sharp(png).rotate(angle).png().toBuffer()).withMetadata({ orientation });
  return format === "jpeg" ? pipe.jpeg({ quality: 90 }).toBuffer() : format === "png" ? pipe.png().toBuffer() : pipe.webp({ lossless: true }).toBuffer();
}

test("a JPEG or PNG design with an EXIF orientation is compared the way viewers show it", async (t) => {
  if (!available) return t.skip("no browser");
  const [width, height] = [806, 613];
  const page = await shoot(shopPage(), width, height);
  for (const orientation of [3, 6, 8]) {
    const reference = await loadImage(await turned(page.png, orientation, "jpeg"));
    assert.deepEqual([reference.width, reference.height], [width, height]);
    const r = await compareImages(reference, await loadImage(page.png), { elements: page.elements });
    assert.deepEqual(important(r), [], `${orientation} ${show(r)}`);
  }
  const png = await loadImage(await turned(page.png, 6, "png"));
  assert.ok(png.data.equals((await loadImage(page.png)).data));
  // Chromium ignores the tag of a WebP, so the page's author sees it unturned.
  const webp = await loadImage(await turned(page.png, 6, "webp"));
  assert.deepEqual([webp.width, webp.height], [height, width]);
});

test("referenceScale keeps the EXIF orientation of the design", async (t) => {
  if (!available) return t.skip("no browser");
  const page = await shoot(shopPage(), 806, 613);
  const double = await sharp(page.png).resize({ width: 1612, kernel: "nearest" }).png().toBuffer();
  const reference = await save("ref.jpg", await turned(double, 6, "jpeg"));
  const o = await runInspection({ baseDir: dir, outDir: join(dir, `out${counter++}`), reference, referenceScale: 2, url: page.url });
  assert.deepEqual(o.result.referenceSize, { width: 806, height: 613 });
  assert.ok(!o.result.findings.some((f) => /element|size-mismatch/.test(f.category)), show(o.result));
});

test("design discovery suggests the viewport of a turned JPEG as viewers show it", async () => {
  const root = await mkdtemp(join(tmpdir(), "di-fix-compare-turned-"));
  try {
    const png = await sharp({ create: { width: 1280, height: 800, channels: 3, background: "#336699" } }).png().toBuffer();
    await writeFile(join(root, "design.jpg"), await turned(png, 6, "jpeg"));
    const [found] = await findImages(root);
    assert.deepEqual([found.width, found.height], [1280, 800]);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
