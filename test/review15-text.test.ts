import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ctx } from "../src/analyze/context.js";
import { reportText, textNearby } from "../src/analyze/text.js";
import type { DomElement, Finding, Rect } from "../src/types.js";

// Text that the reference draws is never "not found", and rows of an element that holds other
// elements say nothing about its line-height. Both on pictures drawn here, without a browser.
const W = 200;
const H = 140;
const DIGITS: Record<string, string> = {
  "1": "00100 01100 00100 00100 00100 00100 01110",
  "2": "01110 10001 00001 00010 00100 01000 11111",
  "3": "11110 00001 00001 01110 00001 00001 11110",
  "8": "01110 10001 10001 01110 10001 10001 01110",
};
type Color = [number, number, number];
const INK: Color = [17, 17, 17];
const WHITE: Color = [255, 255, 255];
const YELLOW: Color = [254, 243, 199];
const BLUE: Color = [224, 231, 255];

function picture(): Buffer {
  return Buffer.alloc(W * H * 4, 255);
}
function fill(buf: Buffer, r: Rect, [red, green, blue]: Color): void {
  for (let y = r.y; y < r.y + r.height; y++) {
    for (let x = r.x; x < r.x + r.width; x++) buf.set([red, green, blue, 255], (y * W + x) * 4);
  }
}
/** A number in 10x14 px digits. */
function write(buf: Buffer, text: string, x: number, y: number): void {
  [...text].forEach((c, i) => {
    DIGITS[c].split(" ").forEach((row, j) => {
      [...row].forEach((bit, k) => {
        if (bit === "1") fill(buf, { x: x + i * 13 + k * 2, y: y + j * 2, width: 2, height: 2 }, INK);
      });
    });
  });
}

function element(index: number, parent: number, box: Rect, text: string, isLeaf = true): DomElement {
  const style = {
    fontSize: "14px", lineHeight: "21px", fontWeight: "400", backgroundColor: "rgba(0, 0, 0, 0)", borderRadius: "0px", borderTopLeftRadius: "0px",
    borderTopWidth: "0px", borderRightWidth: "0px", borderBottomWidth: "0px", borderLeftWidth: "0px",
  } as unknown as DomElement["style"];
  return { index, parent, depth: parent < 0 ? 0 : 1, selector: `div.d${index}`, tag: "div", box, isLeaf, text, style };
}

/** The text step alone, on elements that the matching before it did not find. */
function report(ref: Buffer, cur: Buffer, elements: DomElement[]): Finding[] {
  const grey = () => new Float32Array(W * H).fill(255);
  const ctx = {
    ref, cur, w: W, h: H, elements, deadline: Date.now() + 60_000, radius: 48,
    anchors: new Map(), byIndex: new Map(), anchorsIn: () => [], textChanged: [], wideSearched: new Set(), unmatched: [{ el: elements[0], box: elements[0].box }],
    spacingContainers: new Set(), ancestors: () => [], flag: () => {}, findings: [] as Finding[],
    input: { regions: [] }, curL: grey(), refL: grey(),
  };
  reportText(ctx as unknown as Ctx);
  return ctx.findings;
}
const CELL = { x: 40, y: 20, width: 90, height: 80 };
const said = (f: Finding[]) => f.map((x) => `${x.severity} ${x.category} ${x.property ?? ""} ${x.actual}`).join("\n");

test("text at its place on another background is not called missing", () => {
  const [ref, cur] = [picture(), picture()];
  fill(ref, CELL, YELLOW);
  write(ref, "12", 47, 28);
  write(cur, "12", 47, 28);
  const f = report(ref, cur, [element(0, -1, CELL, "12")]);
  assert.equal(f.length, 1, said(f));
  assert.match(f[0].actual, /"12" is drawn at the same place, but its surroundings or its look differ/);
  assert.match(f[0].actual, /#fef3c7/);
});

test("text a few px off in a box that changed is said to be there, with how far", () => {
  const [ref, cur] = [picture(), picture()];
  fill(ref, { ...CELL, y: CELL.y + 7 }, BLUE);
  write(ref, "12", 47, 35);
  write(cur, "12", 47, 28);
  const f = report(ref, cur, [element(0, -1, CELL, "12")]);
  assert.match(f[0].actual, /"12" is in the reference, 7px lower/, said(f));
});

test("another number at the same place is not called the same text", () => {
  const [ref, cur] = [picture(), picture()];
  fill(ref, CELL, YELLOW);
  write(ref, "18", 47, 28);
  write(cur, "13", 47, 28);
  const el = element(0, -1, CELL, "13");
  assert.equal(textNearby({ ref, cur, w: W, h: H, elements: [el], deadline: Date.now() + 60_000 } as unknown as Ctx, el, CELL), null);
  const f = report(ref, cur, [el]);
  assert.ok(f.length > 0 && !f.some((x) => /surroundings or its look/.test(x.actual)), said(f));
});

/** A cell with a number above a chip; `chip` is how far down the chip's text is. */
function cell(chip: number): Buffer {
  const buf = picture();
  write(buf, "13", 47, 28);
  fill(buf, { x: 46, y: chip - 3, width: 60, height: 20 }, BLUE);
  write(buf, "12", 49, chip);
  return buf;
}

test("a chip's padding is not read as the line-height of the box around it", () => {
  const elements = [element(0, -1, CELL, "13", false), element(1, 0, { x: 46, y: 47, width: 60, height: 30 }, "12")];
  const f = report(cell(50), cell(55), elements);
  assert.ok(!f.some((x) => x.property === "line-height"), said(f));
  assert.ok(!f.some((x) => /was not found/.test(x.actual)), said(f));
  assert.equal(f[0].severity, "low", said(f));
  assert.match(f[0].suggestion, /what differs is inside it/);
});

test("a changed edge of the box itself is not blamed on what is inside it", () => {
  const elements = [element(0, -1, CELL, "13", false), element(1, 0, { x: 46, y: 47, width: 60, height: 30 }, "12")];
  const ref = cell(50);
  fill(ref, { x: CELL.x, y: CELL.y, width: CELL.width, height: 2 }, INK);
  const f = report(ref, cell(50), elements);
  assert.equal(f[0].severity, "medium", said(f));
  assert.doesNotMatch(f[0].suggestion, /what differs is inside it/);
});

test("no text, an empty box and a box off the picture are answered quietly", () => {
  const ctx = { ref: picture(), cur: picture(), w: W, h: H, elements: [], deadline: Date.now() + 60_000 } as unknown as Ctx;
  assert.equal(textNearby(ctx, element(0, -1, CELL, ""), CELL), null);
  assert.equal(textNearby(ctx, element(0, -1, CELL, "12"), CELL), null);
  assert.equal(textNearby(ctx, element(0, -1, CELL, "12"), { x: 500, y: 500, width: 10, height: 10 }), null);
  assert.equal(textNearby(ctx, element(0, -1, CELL, "12"), { x: 0, y: 0, width: 0, height: 0 }), null);
});
