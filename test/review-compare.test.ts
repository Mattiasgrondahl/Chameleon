import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import { makePng } from "./helpers.js";

// Regression tests for review findings in src/compare.ts (lane "compare").
let available = false;
let dir = "";
let counter = 0;

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip these regression tests.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = join(tmpdir(), `di-review-compare-${process.pid}`);
  await mkdir(dir, { recursive: true });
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

/** A grid of small identical blocks; `color` is their fill. */
function badges(count: number, color: string) {
  return Array.from({ length: count }, (_, i) => ({
    x: 20 + (i % 10) * 120,
    y: 20 + Math.floor(i / 10) * 60,
    width: 64,
    height: 22,
    color,
  }));
}

// #9: region severity was only a share of the whole canvas.
test("one recoloured badge on a tall page is not 'low'", async () => {
  const ref = await makePng(1440, 3000, badges(1, "#16a34a"));
  const cur = await makePng(1440, 3000, badges(1, "#dc2626"));
  const r = await compareImages(await loadImage(ref), await loadImage(cur));
  assert.ok(r.findings.some((f) => f.severity !== "low"), JSON.stringify(r.findings.map((f) => f.severity)));
});

test("many small recoloured badges cannot all be 'low'", async () => {
  const ref = await makePng(1440, 900, badges(40, "#16a34a"));
  const cur = await makePng(1440, 900, badges(40, "#dc2626"));
  const r = await compareImages(await loadImage(ref), await loadImage(cur));
  assert.ok(r.findings.filter((f) => f.severity !== "low").length >= 1);
});

test("a thin sparse difference stays low", async () => {
  const ref = await makePng(1440, 900);
  const cur = await makePng(1440, 900, [{ x: 100, y: 100, width: 600, height: 1, color: "#999999" }]);
  const r = await compareImages(await loadImage(ref), await loadImage(cur));
  assert.ok(r.findings.length > 0);
  assert.ok(r.findings.every((f) => f.severity === "low"));
});

// #13: regions beyond the 50 largest were dropped without a word.
test("more than 50 regions adds a warning", async () => {
  const blocks = Array.from({ length: 100 }, (_, i) => ({
    x: 20 + (i % 10) * 100,
    y: 20 + Math.floor(i / 10) * 70,
    width: 10,
    height: 10,
    color: "#000000",
  }));
  const ref = await makePng(1200, 800);
  const cur = await makePng(1200, 800, blocks);
  const r = await compareImages(await loadImage(ref), await loadImage(cur));
  assert.equal(r.regions.length, 50);
  assert.ok(r.warnings.some((w) => /50 more differing regions \(5000 px\)/.test(w)), r.warnings.join(" | "));
});

// #14 / #47: buffers are shared when there are no masks; masks must not touch the caller's images.
test("masks do not write into the caller's images and results match", async () => {
  const blue = { x: 20, y: 20, width: 60, height: 40, color: "#2563eb" };
  const refImg = await loadImage(await makePng(200, 100, [blue]));
  const curImg = await loadImage(await makePng(200, 100, [{ ...blue, color: "#dc2626" }]));
  const refCopy = Buffer.from(refImg.data);
  const curCopy = Buffer.from(curImg.data);
  const masked = await compareImages(refImg, curImg, { masks: [{ x: 0, y: 0, width: 100, height: 100 }] });
  assert.equal(masked.diffPixels, 0);
  assert.ok(refImg.data.equals(refCopy));
  assert.ok(curImg.data.equals(curCopy));
  const plain = await compareImages(refImg, curImg);
  assert.equal(plain.diffPixels, 60 * 40);
  assert.ok(refImg.data.equals(refCopy));
  assert.ok(curImg.data.equals(curCopy));
});

test("loadImage marks JPEG sources as lossy and PNG sources not", async () => {
  const png = await makePng(40, 40);
  assert.equal((await loadImage(png)).lossy, undefined);
  const jpg = await sharp(png).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
  assert.deepEqual((await loadImage(jpg)).lossy, { chroma: "4:4:4" });
});

// #8: a colour change on an unrelated sibling demoted a real difference to low/low.
test("a sibling's colour change does not demote a real difference", async (t) => {
  if (!available) return t.skip("no browser");
  const page = (badgeBg: string, from: string) => `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#fff;font-family:Arial}
.badge{position:absolute;left:560px;top:300px;width:200px;padding:16px;border-radius:8px;background:${badgeBg}}
.badge h2{margin:0;font-size:18px}
main{display:flex;gap:24px;padding:24px}
.panel{width:300px;height:240px;background:#f1f5f9;padding:16px;box-sizing:border-box}
.art{width:268px;height:180px;background:linear-gradient(90deg,${from},#22c55e)}
</style><main><div class="panel"><div class="art"></div></div><div class="badge"><h2>New offer</h2></div></main>`;
  const size = { width: 800, height: 400 };
  const ref = await capturePage({ url: await url(page("#dbeafe", "#ef4444")), ...size, dom: false });
  const cur = await capturePage({ url: await url(page("#fde68a", "#3b82f6")), ...size });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), {
    elements: cur.elements,
  });
  const art = r.findings.find((f) => f.category === "visual-difference" && f.element?.includes("art"));
  assert.ok(art, r.findings.map((f) => `${f.severity} ${f.category} ${f.element}`).join("\n"));
  assert.notEqual(art.severity, "low");
  assert.ok(!/side effect/.test(art.suggestion));
});

// #10: a JPEG (4:2:0) reference of the same page gave false text-colour findings.
test("a JPEG reference of an identical page gives no colour findings", async (t) => {
  if (!available) return t.skip("no browser");
  const cols = ["#1d4ed8", "#b91c1c", "#047857", "#7c3aed", "#c2410c", "#111827"];
  const body = cols
    .map(
      (c, i) =>
        `<h3 style="color:${c}">Section ${i} heading text</h3><p style="color:${c}">Body copy in colour ${c} with a few words.</p><a href="#" style="color:${c}">Link ${i}</a>`,
    )
    .join("");
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:24px;background:#fff;font-family:Arial,sans-serif}h3{font-size:18px;margin:10px 0 4px}p{font-size:14px;margin:0 0 4px}a{font-size:13px}</style>${body}`;
  const cur = await capturePage({ url: await url(html), width: 1000, height: 700 });
  const curImg = await loadImage(cur.screenshot);
  for (const [quality, chroma] of [
    [90, "4:2:0"],
    [80, "4:2:0"],
  ] as const) {
    const jpg = await sharp(cur.screenshot).jpeg({ quality, chromaSubsampling: chroma }).toBuffer();
    const r = await compareImages(await loadImage(jpg), curImg, { elements: cur.elements });
    const colors = r.findings.filter((f) => f.category === "color");
    assert.equal(colors.length, 0, `q${quality}: ${colors.map((f) => `${f.element} ${f.expected}`).join("; ")}`);
    assert.ok(r.findings.every((f) => f.severity === "low"), `q${quality}: ${r.findings.map((f) => `${f.severity} ${f.category} ${f.element}`).join("; ")}`);
    assert.ok(r.warnings.some((w) => /lossy JPEG/.test(w)));
  }
});

// #12: elements below a shorter reference were matched against magenta padding.
test("elements outside a shorter reference are not analysed", async (t) => {
  if (!available) return t.skip("no browser");
  const cards = Array.from(
    { length: 8 },
    (_, i) =>
      `<section style="height:150px;margin:0;padding:20px;box-sizing:border-box;background:hsl(${i * 45},60%,85%)"><h2 style="margin:0;font:bold 24px Arial">Feature ${i + 1}</h2><p style="font:14px Arial">Description number ${i + 1} here.</p></section>`,
  );
  const u = await url(`<!doctype html><body style="margin:0">${cards.join("")}</body>`);
  const ref = await capturePage({ url: u, width: 800, height: 600, dom: false });
  const cur = await capturePage({ url: u, width: 800, height: 600, fullPage: true });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), {
    elements: cur.elements,
  });
  const listing = r.findings.map((f) => `${f.severity} ${f.category} ${f.element}`).join("\n");
  assert.ok(r.findings.some((f) => f.category === "size-mismatch"));
  assert.equal(r.findings.filter((f) => f.category !== "size-mismatch").length, 0, listing);
  assert.ok(r.warnings.some((w) => /outside the reference image/.test(w)), r.warnings.join(" | "));
});

// #11 (safety net): two findings with the same key are merged.
test("findings that share a key are reported once", async (t) => {
  if (!available) return t.skip("no browser");
  const page = (dir: string) =>
    `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}.hero{width:800px;height:300px;background:linear-gradient(${dir},#ef4444,#ffffff 50%,#3b82f6)}</style><div class="hero"></div>`;
  const size = { width: 800, height: 400 };
  const ref = await capturePage({ url: await url(page("90deg")), ...size, dom: false });
  const cur = await capturePage({ url: await url(page("270deg")), ...size });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), {
    elements: cur.elements,
  });
  const keys = r.findings.map((f) => f.key);
  assert.equal(new Set(keys).size, keys.length, keys.join(", "));
});
