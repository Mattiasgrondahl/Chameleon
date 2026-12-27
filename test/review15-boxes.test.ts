// A round corner read from a box that came out a pixel past its fill, and a border colour of which
// not every side can be read: on pictures drawn here, without a browser.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { cornerRadius, shapeBox } from "../src/analyze/containers.js";
import { capturePage } from "../src/capture.js";
import { loadImage, type RawImage } from "../src/compare.js";
import { compareAndExplain } from "../src/diagnose.js";
import { sharpen } from "../src/sharpen.js";
import type { DomElement, Places, Rect } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";

const ready = await browserAvailable();
after(() => closeSharedBrowser());

type Color = [number, number, number];
const W = 400;
const H = 200;
const PAGE: Color = [244, 246, 248];
const FILL: Color = [224, 231, 255];
const WHITE: Color = [255, 255, 255];
const DESIGN: Color = [51, 65, 85];
const BUILT: Color = [100, 116, 139];

function picture(color: Color): Buffer {
  const buf = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) buf.set([...color, 255], i * 4);
  return buf;
}
/** A filled box with round corners, without anti-aliasing. */
function fill(buf: Buffer, r: Rect, color: Color, radius = 0): void {
  for (let y = Math.max(0, r.y); y < Math.min(H, r.y + r.height); y++) {
    for (let x = Math.max(0, r.x); x < Math.min(W, r.x + r.width); x++) {
      const dx = Math.max(r.x + radius - (x + 0.5), x + 0.5 - (r.x + r.width - radius), 0);
      const dy = Math.max(r.y + radius - (y + 0.5), y + 0.5 - (r.y + r.height - radius), 0);
      if (dx * dx + dy * dy <= radius * radius) buf.set([...color, 255], (y * W + x) * 4);
    }
  }
}

test("an empty row or column along a corner is not read as a round corner", () => {
  const chip = { x: 40, y: 40, width: 60, height: 22 };
  const buf = picture(WHITE);
  fill(buf, chip, FILL, 4);
  const exact = cornerRadius(buf, W, chip, FILL, 8, undefined, "tl");
  for (const past of [
    { ...chip, y: chip.y - 1, height: chip.height + 1 },
    { ...chip, x: chip.x - 1, width: chip.width + 1 },
  ]) {
    assert.ok(cornerRadius(buf, W, past, FILL, 8, undefined, "tl") > exact + 2, "the box as grown reads as rounder");
    assert.deepEqual(shapeBox(buf, W, past, "tl", FILL), chip);
  }
  assert.deepEqual(shapeBox(buf, W, chip, "tl", FILL), chip);
});

test("a circle, a pill, a square corner and a tiny box keep their size", () => {
  for (const [box, radius] of [
    [{ x: 40, y: 40, width: 40, height: 40 }, 20],
    [{ x: 40, y: 40, width: 120, height: 32 }, 16],
    [{ x: 40, y: 40, width: 80, height: 40 }, 0],
    [{ x: 40, y: 40, width: 4, height: 4 }, 0],
  ] as const) {
    const buf = picture(WHITE);
    fill(buf, box, FILL, radius);
    for (const corner of ["tl", "tr", "bl", "br"] as const) assert.deepEqual(shapeBox(buf, W, box, corner, FILL), box, `${corner} ${radius}`);
  }
});

function card(index: number, box: Rect): DomElement {
  return {
    index, parent: -1, depth: 0, selector: `div.card:nth-of-type(${index + 1})`, tag: "div", box, isLeaf: true, text: "",
    style: { borderTopLeftRadius: "0px", backgroundColor: "rgb(255, 255, 255)" },
    layout: { border: [1, 1, 1, 1], lineColors: Array(4).fill("rgb(100, 116, 139)"), padding: [0, 0, 0, 0], margin: [0, 0, 0, 0], display: "block", position: "static", direction: "ltr" },
  } as unknown as DomElement;
}
function lines(buf: Buffer, r: Rect, color: Color): void {
  fill(buf, r, color);
  fill(buf, { x: r.x + 1, y: r.y + 1, width: r.width - 2, height: r.height - 2 }, WHITE);
}
/** What is read off cards with a line around them, in another colour in the design. */
function borders(boxes: Rect[], design: (box: Rect, ref: Buffer) => void = (b, ref) => lines(ref, b, DESIGN)) {
  const [ref, cur] = [picture(PAGE), picture(PAGE)];
  for (const b of boxes) {
    design(b, ref);
    lines(cur, b, BUILT);
  }
  const image = (data: Buffer): RawImage => ({ data, width: W, height: H }) as RawImage;
  const none: Places = { moved: new Map(), lost: new Set(), boxes: new Map() };
  return sharpen(image(ref), image(cur), boxes.map((b, i) => card(i, b)), [], none, new Map())
    .filter((r) => r.finding.category === "color")
    .map((r) => r.finding);
}

test("cards cut off by the end of the picture are told about the same border colour as the others", () => {
  // The lower card has its bottom and part of its sides below the picture: two or three sides can be read.
  const found = borders([{ x: 10, y: 10, width: 150, height: 80 }, { x: 200, y: 100, width: 150, height: 300 }]);
  assert.deepEqual(found.map((f) => f.property), ["border-color", "border-color"]);
  assert.equal(found[1].expected, "border-color ≈ #334155");
});

test("one side alone speaks for all of them only beside a box that is told the same", () => {
  // Of the last card only the top is in the picture.
  const top = { x: 200, y: 196, width: 150, height: 200 };
  const both = borders([{ x: 10, y: 10, width: 150, height: 80 }, top]);
  assert.deepEqual(both.map((f) => f.property), ["border-color", "border-color"]);
  assert.match(both[1].suggestion, /^Set border-color of /);
  assert.deepEqual(borders([top]).map((f) => f.property), ["border-top-color"]);
});

test("a box whose sides have colours of their own keeps the one side that was read", () => {
  const boxes = [{ x: 10, y: 10, width: 150, height: 80 }, { x: 200, y: 196, width: 150, height: 200 }];
  const [ref, cur] = [picture(PAGE), picture(PAGE)];
  for (const b of boxes) {
    lines(ref, b, DESIGN);
    lines(cur, b, BUILT);
  }
  const image = (data: Buffer): RawImage => ({ data, width: W, height: H }) as RawImage;
  const none: Places = { moved: new Map(), lost: new Set(), boxes: new Map() };
  const cards = boxes.map((b, i) => card(i, b));
  cards[1].layout!.lineColors = ["rgb(100, 116, 139)", "rgb(255, 0, 0)", "rgb(255, 0, 0)", "rgb(255, 0, 0)"];
  const found = sharpen(image(ref), image(cur), cards, [], none, new Map()).filter((r) => r.finding.category === "color");
  assert.deepEqual(found.map((r) => r.finding.property), ["border-color", "border-top-color"]);
});

test("small chips with 1px more padding are not told to have another corner radius", { skip: !ready && "no browser" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-boxes-"));
  const shot = async (name: string, padding: number, dom: boolean) => {
    const file = join(dir, `${name}.html`);
    const cells = ["Paid", "Open", "Late"].map((t) => `<div class="cell"><span class="chip">${t}</span></div>`).join("");
    await writeFile(file, `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#f4f6f8;font:13px/18px Arial}.row{display:flex;gap:12px;padding:20px}.cell{width:120px;height:80px;padding:10px;background:#fff}.chip{display:inline-block;padding:${padding}px 8px;border-radius:4px;background:#e0e7ff}</style><div class="row">${cells}</div>`);
    return capturePage({ url: pathToFileURL(file).href, width: 600, height: 200, dom, layout: dom, reuseBrowser: true });
  };
  try {
    const [ref, cur] = [await shot("design", 2, false), await shot("page", 3, true)];
    const r = await compareAndExplain(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements, pageColors: cur.pageColors });
    assert.deepEqual(r.findings.filter((f) => f.property === "border-radius").map((f) => f.expected), []);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
