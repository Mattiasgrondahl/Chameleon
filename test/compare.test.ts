import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { compareImages, loadImage } from "../src/compare.js";
import { makePng } from "./helpers.js";

const blue = { x: 20, y: 20, width: 60, height: 40, color: "#2563eb" };

test("identical images match exactly with no findings", async () => {
  const png = await makePng(200, 100, [blue]);
  const result = await compareImages(await loadImage(png), await loadImage(png));
  assert.equal(result.diffPixels, 0);
  assert.equal(result.matchRatio, 1);
  assert.equal(result.findings.length, 0);
});

test("a moved block is reported as a region around the change", async () => {
  const ref = await makePng(200, 100, [blue]);
  const cur = await makePng(200, 100, [{ ...blue, x: 60 }]);
  const result = await compareImages(await loadImage(ref), await loadImage(cur));
  assert.ok(result.diffPixels > 0);
  assert.ok(result.matchRatio < 1);
  assert.ok(result.regions.length >= 1);
  const covered = result.regions.some(
    (r) => r.x <= 80 && r.x + r.width >= 100 && r.y <= 25 && r.y + r.height >= 55,
  );
  assert.ok(covered, "a region should cover the newly painted area");
  assert.equal(result.findings[0].category, "visual-difference");
  assert.equal(result.findings[0].basis, "measured");
});

test("a colour change reports mean colours for both sides", async () => {
  const ref = await makePng(200, 100, [blue]);
  const cur = await makePng(200, 100, [{ ...blue, color: "#dc2626" }]);
  const result = await compareImages(await loadImage(ref), await loadImage(cur));
  assert.equal(result.regions.length, 1);
  assert.equal(result.regions[0].referenceMeanColor, "#2563eb");
  assert.equal(result.regions[0].currentMeanColor, "#dc2626");
});

test("masked regions are ignored and excluded from the total", async () => {
  const ref = await makePng(200, 100, [blue]);
  const cur = await makePng(200, 100, [{ ...blue, color: "#dc2626" }]);
  const result = await compareImages(await loadImage(ref), await loadImage(cur), {
    masks: [{ x: 0, y: 0, width: 100, height: 100 }],
  });
  assert.equal(result.diffPixels, 0);
  assert.equal(result.totalPixels, 100 * 100);
  assert.equal(result.findings.length, 0);
});

test("different sizes produce a size-mismatch finding", async () => {
  const ref = await makePng(200, 100);
  const cur = await makePng(200, 130);
  const result = await compareImages(await loadImage(ref), await loadImage(cur));
  const size = result.findings.find((f) => f.category === "size-mismatch");
  assert.ok(size);
  assert.equal(size.expected, "200x100px");
  assert.equal(size.actual, "200x130px");
  assert.equal(size.confidence, "high");
  assert.equal(result.canvas.height, 130);
});

test("a single stray pixel is too small to form a region", async () => {
  const ref = await makePng(200, 100, [blue]);
  const cur = await makePng(200, 100, [blue, { x: 150, y: 50, width: 1, height: 1, color: "#000000" }]);
  const result = await compareImages(await loadImage(ref), await loadImage(cur));
  assert.equal(result.regions.length, 0);
});

test("a sub-threshold colour shift is not a difference", async () => {
  const ref = await makePng(200, 100, [blue]);
  const cur = await makePng(200, 100, [{ ...blue, color: "#2663eb" }]);
  const result = await compareImages(await loadImage(ref), await loadImage(cur));
  assert.equal(result.diffPixels, 0);
});

test("JPEG and WebP references decode to the same dimensions", async () => {
  const png = await makePng(120, 80, [blue]);
  const jpeg = await sharp(png).jpeg().toBuffer();
  const webp = await sharp(png).webp().toBuffer();
  for (const buf of [jpeg, webp]) {
    const img = await loadImage(buf);
    assert.equal(img.width, 120);
    assert.equal(img.height, 80);
  }
});

test("transparent PNGs are flattened onto white", async () => {
  const transparent = await sharp({
    create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toBuffer();
  const white = await makePng(10, 10);
  const result = await compareImages(await loadImage(transparent), await loadImage(white));
  assert.equal(result.diffPixels, 0);
});
