// A block of two columns that is higher in the design because one column holds more, told apart from
// an item that is missing after the block. Drawn straight into pixel buffers, so no browser is needed.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createContext } from "../src/analyze/context.js";
import { listGap } from "../src/analyze/rows.js";
import type { Anchor } from "../src/analyze/types.js";
import type { DomElement, Finding, Rect } from "../src/types.js";

const W = 400;
const H = 400;
const rect = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });

/** Stripes where `ink` says something is drawn: enough texture to be content. */
function draw(ink: Rect[], lines: Rect[]): Buffer {
  const buf = Buffer.alloc(W * H * 4, 255);
  const paint = (r: Rect, striped: boolean) => {
    for (let y = r.y; y < r.y + r.height; y++) {
      for (let x = r.x; x < r.x + r.width; x++) if (!striped || x % 6 < 3) buf.fill(60, (y * W + x) * 4, (y * W + x) * 4 + 3);
    }
  };
  for (const r of ink) paint(r, true);
  for (const r of lines) paint(r, false);
  return buf;
}

interface Case {
  /** Drawn in the design only, on top of what both have. */
  design: Rect[];
  /** One column instead of two. */
  single?: boolean;
  /** Mirrored, as in a right to left page. */
  mirror?: boolean;
  /** So many px stand empty between the block and the footer. */
  room?: number;
  /** The block has a line under it: in the design it "stays", or has "moved" down with the block's end. */
  rule?: "stays" | "moved";
}

const DY = 60;

/** A heading, a block (by default of two columns, 20..190 and 210..380) and a footer DY higher than in the design. */
function findings({ design, single, mirror, rule, room = 0 }: Case): Finding[] {
  const m = (r: Rect): Rect => (mirror ? { ...r, x: W - r.x - r.width } : r);
  const el = (index: number, parent: number, selector: string, box: Rect, text = ""): DomElement =>
    ({ index, parent, depth: 0, selector, tag: "div", box: m(box), isLeaf: text !== "", text, style: {} as DomElement["style"] });
  const elements = [
    el(0, -1, "main", rect(0, 0, W, H)),
    el(1, 0, "h1", rect(20, 10, 360, 20), "Heading"),
    el(2, 0, "section", rect(20, 40, 360, 160)),
    ...(single
      ? [el(3, 2, "p.one", rect(20, 50, 360, 40), "One")]
      : [
          el(3, 2, "div.a", rect(20, 50, 170, 120)),
          el(4, 3, "p.a", rect(20, 50, 170, 40), "A"),
          el(5, 2, "div.b", rect(210, 50, 170, 60)),
          el(6, 5, "p.b", rect(210, 50, 170, 60), "B"),
        ]),
    el(7, 0, "footer", rect(20, 200 + room, 360, 40)),
    el(8, 7, "footer > p", rect(20, 210 + room, 360, 20), "Footer"),
  ];
  const texts = elements.filter((e) => e.text).map((e) => e.box);
  const footer = elements[elements.length - 1].box;
  const cur = draw(texts, rule ? [m(rect(20, 199, 360, 1))] : []);
  const ref = draw(
    [...texts.filter((b) => b !== footer), { ...footer, y: footer.y + DY }, ...design.map(m)],
    rule ? [m(rect(20, rule === "moved" ? 199 + DY : 199, 360, 1))] : [],
  );
  const ctx = createContext({ ref, cur, width: W, height: H, diffMask: new Uint8Array(W * H), regions: [], elements });
  let group: Anchor[] = [];
  for (const e of elements.filter((e) => e.text)) {
    const dy = e.box === footer ? DY : 0;
    const a: Anchor = { el: e, box: e.box, ink: e.box, refInk: { ...e.box, y: e.box.y + dy }, dx: 0, dy, score: 1, scale: 1 } as Anchor;
    ctx.anchors.set(e.index, a);
    for (const up of ctx.ancestors(e)) ctx.descendantsOf.set(up.index, [...(ctx.descendantsOf.get(up.index) ?? []), a]);
    if (dy) group = [a];
  }
  assert.equal(listGap(ctx, elements[0], group, new Set(group.map((a) => a.el.index)), DY), true);
  return ctx.findings;
}
const said = (f: Finding[]) => f.map((x) => `${x.category} ${x.element}: ${x.suggestion}`).join("\n");

function shorter(c: Case): void {
  const f = findings(c);
  assert.deepEqual(f.map((x) => `${x.category} ${x.element}`), ["size section"], said(f));
  assert.match(f[0].suggestion, /section is 60px shorter than in the design: something may be missing inside it, in or below div\./, said(f));
  assert.doesNotMatch(f[0].suggestion, /Add the missing/, said(f));
}
function missing(c: Case): void {
  const f = findings(c);
  assert.deepEqual(f.map((x) => `${x.category} ${x.element}`), ["missing-element main"], said(f));
  assert.match(f[0].suggestion, /Add the missing item before footer/, said(f));
}

describe("a block that one of its columns makes higher", () => {
  // A picture above a text that the design therefore has lower, past the end of the block here.
  const picture = rect(210, 120, 170, 130);
  test("is not an item missing after the block", () => shorter({ design: [picture] }));
  test("in a right to left page", () => shorter({ design: [picture], mirror: true }));
  test("with a line under the block", () => shorter({ design: [picture], rule: "moved" }));
  test("when the picture is in the column that was already the higher one", () => shorter({ design: [rect(20, 100, 170, 140)] }));
});

describe("an item that is missing after a block of columns is still told as one", () => {
  test("a wide one", () => missing({ design: [rect(20, 205, 360, 40)] }));
  test("a narrow one under one column", () => missing({ design: [rect(20, 205, 90, 40)] }));
  test("a narrow one under one column, in a right to left page", () => missing({ design: [rect(20, 205, 90, 40)], mirror: true }));
  test("one that starts right after the block", () => missing({ design: [rect(210, 200, 120, 50)] }));
  test("after a block with a line under it", () => missing({ design: [rect(20, 205, 90, 40)], rule: "stays" }));
  test("one that begins above where the footer is now", () => missing({ design: [rect(20, 208, 90, 50)], room: 40 }));
  test("after a block of one column", () => missing({ design: [rect(20, 205, 90, 40)], single: true }));
});
