import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, estimateJpegQuality, isLossyWebp, loadImage } from "../src/compare.js";
import type { CompareResult } from "../src/types.js";
import { makePng } from "./helpers.js";

// Regression tests for review round 3 findings in src/compare.ts (lane "compare").
let available = false;
let dir = "";
let counter = 0;

before(async () => {
  dir = join(tmpdir(), `di-review3-compare-${process.pid}`);
  await mkdir(dir, { recursive: true });
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip these regression tests.
    if (process.env.CI && process.env.CI !== "false") throw err;
  }
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function url(html: string): Promise<string> {
  const file = join(dir, `c${counter++}.html`);
  await writeFile(file, html);
  return pathToFileURL(file).href;
}

const listing = (r: CompareResult) =>
  r.findings.map((f) => `${f.severity} ${f.category} ${f.element ?? ""} ${JSON.stringify(f.region)} ${f.expected} | ${f.actual}`).join("\n");

/** True for a colour close to the magenta padding (#ff00ff). */
function magentaish(hex: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return false;
  const [r, g, b] = m.slice(1).map((s) => parseInt(s, 16));
  return r > 200 && b > 200 && g < 120;
}

// #9: lossy WebP references were not treated as lossy.
test("isLossyWebp tells lossy VP8 from lossless VP8L and non-WebP", async () => {
  const png = await makePng(64, 64, [{ x: 8, y: 8, width: 30, height: 20, color: "#6366f1" }]);
  assert.equal(isLossyWebp(await sharp(png).webp({ quality: 90 }).toBuffer()), true);
  assert.equal(isLossyWebp(await sharp(png).webp({ lossless: true }).toBuffer()), false);
  // An extended (VP8X) container: VP8X, an odd-sized ALPH chunk (padded), then the VP8 chunk.
  const simple = await sharp(png).webp({ quality: 80 }).toBuffer();
  const chunk = (id: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.write(id, 0, "ascii");
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body, Buffer.alloc(body.length & 1)]);
  };
  const body = Buffer.concat([
    Buffer.from("WEBP", "ascii"),
    chunk("VP8X", Buffer.from([0x10, 0, 0, 0, 63, 0, 0, 63, 0, 0])),
    chunk("ALPH", Buffer.from([0, 1, 2])),
    simple.subarray(12),
  ]);
  // Each RIFF header carries the size of its own body.
  const riff = (b: Buffer) => {
    const head = Buffer.alloc(8);
    head.write("RIFF", 0, "ascii");
    head.writeUInt32LE(b.length, 4);
    return Buffer.concat([head, b]);
  };
  assert.equal(isLossyWebp(riff(body)), true);
  const losslessBody = Buffer.concat([
    Buffer.from("WEBP", "ascii"),
    chunk("VP8X", Buffer.from([0x10, 0, 0, 0, 63, 0, 0, 63, 0, 0])),
    (await sharp(png).webp({ lossless: true }).toBuffer()).subarray(12),
  ]);
  assert.equal(isLossyWebp(riff(losslessBody)), false);
  assert.equal(isLossyWebp(png), false);
  assert.equal(isLossyWebp(Buffer.alloc(0)), false);
});

test("loadImage marks lossy WebP (buffer and path) as lossy 4:2:0, lossless WebP not", async () => {
  const png = await makePng(64, 64, [{ x: 8, y: 8, width: 30, height: 20, color: "#6366f1" }]);
  const lossy = await sharp(png).webp({ quality: 90 }).toBuffer();
  const lossless = await sharp(png).webp({ lossless: true }).toBuffer();
  assert.deepEqual((await loadImage(lossy)).lossy, { chroma: "4:2:0" });
  assert.equal((await loadImage(lossless)).lossy, undefined);
  const file = join(dir, "ref.webp");
  await writeFile(file, lossy);
  assert.deepEqual((await loadImage(file)).lossy, { chroma: "4:2:0" });
});

// #15: degradation was always JPEG q90 whatever the reference's quality.
test("estimateJpegQuality reads the quality from the luma quantisation table", async () => {
  const png = await makePng(64, 64, [{ x: 8, y: 8, width: 30, height: 20, color: "#6366f1" }]);
  for (const q of [10, 30, 50, 60, 75, 80, 85, 90, 95, 100]) {
    for (const chroma of ["4:2:0", "4:4:4"] as const) {
      const jpg = await sharp(png).jpeg({ quality: q, chromaSubsampling: chroma }).toBuffer();
      assert.equal(estimateJpegQuality(jpg), q, `q${q} ${chroma}`);
    }
  }
  assert.equal(estimateJpegQuality(png), undefined);
  const jpg = await sharp(png).jpeg({ quality: 70 }).toBuffer();
  const file = join(dir, "ref.jpg");
  await writeFile(file, jpg);
  assert.equal((await loadImage(file)).quality, 70);
  assert.equal((await loadImage(jpg)).quality, 70);
  assert.equal((await loadImage(png)).quality, undefined);
});

// #14 / #27: a real change at the bottom edge merged with the magenta padding band.
for (const [refH, curH] of [
  [600, 700],
  [700, 600],
] as const) {
  test(`a change at the bottom edge stays its own region (reference ${refH}px, current ${curH}px)`, async () => {
    const button = { x: 40, y: 560, width: 100, height: 38 };
    const ref = await makePng(800, refH, [{ ...button, color: "#dc2626" }]);
    const cur = await makePng(800, curH, [{ ...button, color: "#2563eb" }]);
    const r = await compareImages(await loadImage(ref), await loadImage(cur));
    const diffs = r.findings.filter((f) => f.category === "visual-difference");
    assert.equal(diffs.length, 1, listing(r));
    assert.deepEqual(diffs[0].region, button);
    assert.equal(diffs[0].severity, "medium", listing(r));
    assert.match(diffs[0].expected, /#dc2626/);
    assert.match(diffs[0].actual, /#2563eb/);
    assert.ok(r.findings.some((f) => f.category === "size-mismatch"));
    const shared = Math.min(refH, curH);
    for (const g of r.regions) {
      assert.ok(g.y + g.height <= shared, JSON.stringify(g));
      assert.ok(!magentaish(g.referenceMeanColor) && !magentaish(g.currentMeanColor), JSON.stringify(g));
    }
  });
}

test("a box crossing the reference's bottom edge never reports the padding colour", async () => {
  const ref = await makePng(200, 100);
  const cur = await makePng(200, 200, [{ x: 20, y: 80, width: 160, height: 60, color: "#2563eb" }]);
  const r = await compareImages(await loadImage(ref), await loadImage(cur));
  const diffs = r.findings.filter((f) => f.category === "visual-difference");
  assert.ok(diffs.length >= 1, listing(r));
  for (const f of diffs) {
    assert.ok(!/#f[0-9a-f][0-4][0-9a-f]f[0-9a-f]/i.test(f.expected), f.expected);
    assert.match(f.expected, /#ffffff/);
    assert.ok(f.region && f.region.y + f.region.height <= 100, JSON.stringify(f.region));
  }
  // The score still counts the padding band.
  assert.ok(r.diffPixels >= 200 * 100);
});

// #9 / #15 end to end: a pixel-identical page against lossy references.
test("lossy WebP and low-quality JPEG references of an identical page give no medium or high findings", async (t) => {
  if (!available) return t.skip("no browser");
  const cols = ["#6366f1", "#1d4ed8", "#b91c1c", "#047857"];
  const body = cols
    .map(
      (c, i) =>
        `<div class="card"><h3 style="color:${c}">Section ${i} heading</h3><p>Body copy for card ${i}.</p><span class="tag">Tag ${i}</span><button style="border-color:${c};color:${c}">Action</button></div>`,
    )
    .join("");
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:24px;background:#0f172a;font-family:Arial,sans-serif}
.card{background:#fff;padding:20px;margin:0 0 16px;border-radius:12px;width:520px}
h3{font-size:18px;margin:0 0 6px}p{font-size:14px;margin:0 0 8px;color:#334155}
.tag{display:inline-block;padding:4px 10px;border-radius:10px;background:#fee2e2;font-size:12px;margin-right:8px}
button{background:transparent;border:2px solid;border-radius:6px;padding:6px 12px;font-size:13px}</style>${body}`;
  const cur = await capturePage({ url: await url(html), width: 700, height: 720 });
  const curImg = await loadImage(cur.screenshot);
  const variants: [string, Buffer][] = [
    ["webp q90", await sharp(cur.screenshot).webp({ quality: 90 }).toBuffer()],
    ["jpeg q80 4:4:4", await sharp(cur.screenshot).jpeg({ quality: 80, chromaSubsampling: "4:4:4" }).toBuffer()],
    ["jpeg q60 4:2:0", await sharp(cur.screenshot).jpeg({ quality: 60, chromaSubsampling: "4:2:0" }).toBuffer()],
  ];
  for (const [name, bytes] of variants) {
    const r = await compareImages(await loadImage(bytes), curImg, { elements: cur.elements });
    assert.ok(r.findings.every((f) => f.severity === "low"), `${name}:\n${listing(r)}`);
    assert.equal(r.findings.filter((f) => f.category === "color").length, 0, `${name}:\n${listing(r)}`);
    assert.ok(r.warnings.some((w) => /lossy JPEG or WebP/.test(w)), name);
  }
});
