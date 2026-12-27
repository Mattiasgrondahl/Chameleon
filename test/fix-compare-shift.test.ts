import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { compareImages, estimateShift, loadImage } from "../src/compare.js";
import type { Rect } from "../src/types.js";

// estimateShift: which differences are "the same content, a pixel or two off".
const W = 400;
const H = 200;

/** A white 400x200 canvas with black rectangles. */
function canvas(...rects: Rect[]): Buffer {
  const out = Buffer.alloc(W * H * 4, 255);
  for (const r of rects) {
    for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) out.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
  }
  return out;
}

test("estimateShift gives the smallest move that explains uniform content", () => {
  const rule = (y: number) => canvas({ x: 0, y, width: W, height: 4 });
  assert.deepEqual(estimateShift(rule(80), rule(82), W, H, { x: 0, y: 80, width: W, height: 6 }), { dx: 0, dy: 2 });
  const post = (x: number) => canvas({ x, y: 0, width: 4, height: H });
  assert.deepEqual(estimateShift(post(80), post(82), W, H, { x: 80, y: 0, width: 6, height: H }), { dx: 2, dy: 0 });
  const box = (y: number) => canvas({ x: 100, y, width: 60, height: 40 });
  assert.deepEqual(estimateShift(box(80), box(77), W, H, { x: 100, y: 77, width: 60, height: 43 }), { dx: 0, dy: -3 });
});

test("estimateShift does not call an extra bar at the canvas edge a move", () => {
  const edges: Rect[] = [
    { x: 0, y: 0, width: W, height: 3 },
    { x: 0, y: H - 3, width: W, height: 3 },
    { x: 0, y: 0, width: 3, height: H },
    { x: W - 3, y: 0, width: 3, height: H },
    { x: 0, y: 0, width: W, height: 1 },
    { x: 0, y: 20, width: W, height: 3 },
  ];
  for (const bar of edges) assert.equal(estimateShift(canvas(), canvas(bar), W, H, bar), undefined, JSON.stringify(bar));
});

async function svgImage(body: string): Promise<Awaited<ReturnType<typeof loadImage>>> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="100%" height="100%" fill="#ffffff"/>${body}</svg>`;
  return loadImage(await sharp(Buffer.from(svg)).png().toBuffer());
}
const text = Array.from({ length: 8 }, (_, i) => `<text x="40" y="${120 + i * 40}" font-size="18" fill="#1f2937">Row ${i} of the list</text>`).join("");

test("an extra bar at the top edge blocks target-reached in a screenshot comparison", async () => {
  const r = await compareImages(await svgImage(text), await svgImage(`${text}<rect width="800" height="3" fill="#dc2626"/>`));
  assert.ok(r.findings.some((f) => f.severity !== "low"), JSON.stringify(r.findings));
});

test("a page moved as a whole by 1px stays low", async () => {
  const body = `<rect width="800" height="60" fill="#0f172a"/>${text}`;
  const r = await compareImages(await svgImage(body), await svgImage(`<g transform="translate(1,1)">${body}</g>`));
  assert.ok(r.findings.length > 0);
  assert.deepEqual(r.findings.filter((f) => f.severity !== "low"), []);
});
