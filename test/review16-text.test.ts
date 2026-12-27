// Whether two pictures hold the same letters: soft edges that come out a little different on another
// background are the same, a few pixels more of ink are not. On pictures drawn here, without a browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ctx } from "../src/analyze/context.js";
import { textNearby } from "../src/analyze/text.js";
import type { DomElement, Rect } from "../src/types.js";

const W = 160;
const H = 60;
const BOX = { x: 20, y: 10, width: 120, height: 36 };

function fill(buf: Buffer, r: Rect, grey: number): void {
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) buf.set([grey, grey, grey, 255], (y * W + x) * 4);
}
/** Six upright strokes 2px wide, each with one column of soft edge that holds `edge` of the ink. */
function strokes(edge: number): Buffer {
  const buf = Buffer.alloc(W * H * 4, 255);
  for (let i = 0; i < 6; i++) {
    fill(buf, { x: 40 + i * 8, y: 20, width: 2, height: 14 }, 0);
    fill(buf, { x: 42 + i * 8, y: 20, width: 1, height: 14 }, Math.round(255 * (1 - edge)));
  }
  return buf;
}
function found(ref: Buffer, cur: Buffer): { dx: number; dy: number } | null {
  const style = { backgroundColor: "rgba(0, 0, 0, 0)", borderTopLeftRadius: "0px" } as unknown as DomElement["style"];
  const el = { index: 0, parent: -1, depth: 0, selector: "p", tag: "p", box: BOX, isLeaf: true, text: "llllll", style } as DomElement;
  return textNearby({ ref, cur, w: W, h: H, elements: [el], deadline: Date.now() + 60_000 } as unknown as Ctx, el, BOX);
}

test("the same letters with softer edges are the same letters", () => {
  assert.deepEqual(found(strokes(0.37), strokes(0.44)), { dx: 0, dy: 0 });
});

test("a small nub on one stroke, as tells a comma from a full stop, is another character", () => {
  const [ref, cur] = [strokes(0.4), strokes(0.4)];
  assert.deepEqual(found(ref, cur), { dx: 0, dy: 0 });
  fill(cur, { x: 83, y: 32, width: 2, height: 2 }, 0);
  assert.equal(found(ref, cur), null);
});
