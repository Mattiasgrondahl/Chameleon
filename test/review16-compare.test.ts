import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { compareImages, loadImage } from "../src/compare.js";

// What loading a design loses (transparency, print colours), and a design that is only a cut-out.

const svg = (width: number, height: number, body: string) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`);
/** A dark block on nothing, `share` of the picture's height. */
const block = (share: number) => sharp(svg(200, 100, `<rect width="200" height="${Math.round(share * 100)}" fill="#111827"/>`)).png().toBuffer();

test("a design with a transparent part says how much of it, in every kind of file", async () => {
  const half = await block(0.5);
  const files = {
    png: half,
    "16-bit png": await sharp(half).toColourspace("rgb16").png().toBuffer(),
    "grey png": await sharp(half).toColourspace("b-w").png().toBuffer(),
    "palette png": await sharp(half).png({ palette: true }).toBuffer(),
    webp: await sharp(half).webp({ lossless: true }).toBuffer(),
  };
  for (const [name, bytes] of Object.entries(files)) {
    const image = await loadImage(bytes);
    assert.equal(image.clear, 0.5, name);
    assert.equal(image.data.length, 200 * 100 * 4, name);
  }
  assert.equal((await loadImage(await block(0.94))).clear, 0.06);
});

test("rounded corners, a shadow and an opaque alpha channel are not told", async () => {
  // A card exported with its rounded corners and the shadow around it, as design tools cut it.
  const card = svg(400, 300, `<defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="4" stdDeviation="6" flood-opacity="0.3"/></filter></defs><rect x="8" y="4" width="384" height="284" rx="24" fill="#fff" filter="url(#s)"/>`);
  assert.equal((await loadImage(await sharp(card).png().toBuffer())).clear, undefined);
  assert.equal((await loadImage(await block(0.96))).clear, undefined, "4 percent");
  assert.equal((await loadImage(await block(1))).clear, undefined, "an alpha channel with nothing transparent");
});

test("a CMYK file is told apart from screen colours", async () => {
  const rgb = await sharp(await block(0.5)).flatten({ background: "#ffffff" });
  const png = await rgb.png().toBuffer();
  for (const bytes of [await sharp(png).toColourspace("cmyk").jpeg().toBuffer(), await sharp(png).withIccProfile("cmyk").jpeg().toBuffer()]) {
    const image = await loadImage(bytes);
    assert.equal(image.cmyk, true);
    assert.equal(image.data.length, 200 * 100 * 4);
  }
  for (const bytes of [png, await sharp(png).jpeg().toBuffer(), await sharp(png).toColourspace("b-w").jpeg().toBuffer()]) {
    assert.equal((await loadImage(bytes)).cmyk, undefined);
  }
});

const flat = (width: number, height: number) => ({ data: Buffer.alloc(width * height * 4, 255), width, height });
const sizeAdvice = async (design: [number, number], page: [number, number]) =>
  (await compareImages(flat(...design), flat(...page))).findings.find((f) => f.category === "size-mismatch")!.suggestion;

test("a design far smaller than the screenshot is called a possible cut-out", async () => {
  assert.match(await sizeAdvice([296, 200], [1000, 700]), /may be a cut-out of one part\. Export the whole screen\.$/);
  // The same screen at another scale, a somewhat smaller design, and one narrower only: not a part.
  for (const [design, page] of [[[400, 300], [800, 600]], [[800, 600], [1000, 700]], [[300, 700], [1000, 700]], [[1000, 700], [296, 200]]] as const) {
    assert.doesNotMatch(await sizeAdvice([...design], [...page]), /cut-out/, `${design} against ${page}`);
  }
});
