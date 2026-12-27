// Differences no earlier pass explained: corners the design rounds off, border lines of several boxes,
// a flat box that moved, and sentences a person can read. Drawn pixel by pixel, without a browser.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createContext, type Ctx } from "../src/analyze/context.js";
import { make } from "../src/analyze/findings.js";
import { reportRegions } from "../src/analyze/regions.js";
import type { DiffRegion, DomElement, Rect } from "../src/types.js";

type Rgb = [number, number, number];
const WHITE: Rgb = [255, 255, 255];
const DARK: Rgb = [17, 24, 39];
const GREEN: Rgb = [134, 239, 172];
const RED: Rgb = [239, 68, 68];
const css = (c: Rgb) => `rgb(${c.join(", ")})`;

/** A box with its corners rounded by `radius`, painted without smoothing. */
function paint(buf: Buffer, w: number, h: number, b: Rect, color: Rgb, radius = 0): void {
  for (let y = Math.max(0, b.y); y < Math.min(h, b.y + b.height); y++) {
    for (let x = Math.max(0, b.x); x < Math.min(w, b.x + b.width); x++) {
      const cx = Math.min(Math.max(x + 0.5, b.x + radius), b.x + b.width - radius);
      const cy = Math.min(Math.max(y + 0.5, b.y + radius), b.y + b.height - radius);
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > radius) continue;
      buf.set([...color, 255], (y * w + x) * 4);
    }
  }
}

function element(index: number, box: Rect, more: Partial<DomElement> & { fill?: Rgb; radius?: string; border?: string } = {}): DomElement {
  const { fill, radius = "0px", border = "0px", ...rest } = more;
  return {
    index, parent: -1, depth: 1, selector: `div:nth-of-type(${index + 1})`, tag: "div", box, isLeaf: true, text: "",
    style: {
      color: "rgb(0, 0, 0)", backgroundColor: fill ? css(fill) : "rgba(0, 0, 0, 0)", fontSize: "16px", fontWeight: "400", fontFamily: "Arial",
      lineHeight: "24px", borderTopLeftRadius: radius, paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px",
      marginTop: "0px", marginLeft: "0px", borderTopWidth: border, boxShadow: "none",
    },
    ...rest,
  };
}

/** A context over two drawn pictures. With no regions given, all differing pixels make one region. */
function context(w: number, h: number, design: (b: Buffer) => void, page: (b: Buffer) => void, elements: DomElement[], regions?: Rect[]): Ctx {
  const ref = Buffer.alloc(w * h * 4, 255);
  const cur = Buffer.alloc(w * h * 4, 255);
  design(ref);
  page(cur);
  const diffMask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if ([0, 1, 2].some((k) => Math.abs(ref[i * 4 + k] - cur[i * 4 + k]) > 24)) diffMask[i] = 1;
  const around = (r: Rect): DiffRegion => ({ ...r, diffPixels: 1, density: 0.1, referenceMeanColor: "#ffffff", currentMeanColor: "#000000" });
  const all = (): Rect[] => {
    const on = [...diffMask.keys()].filter((i) => diffMask[i]);
    const xs = on.map((i) => i % w);
    const ys = on.map((i) => Math.floor(i / w));
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return on.length ? [{ x, y, width: Math.max(...xs) - x + 1, height: Math.max(...ys) - y + 1 }] : [];
  };
  return createContext({ ref, cur, width: w, height: h, diffMask, elements, regions: (regions ?? all()).map(around) });
}

const told = (ctx: Ctx) => ctx.findings.map((f) => `${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual}`).join("\n");

describe("corners the design rounds off", () => {
  const box = { x: 20, y: 90, width: 80, height: 44 };
  const button = () => element(0, box, { fill: DARK, text: "Add", radius: "0px" });

  test("a square button on a box cut by the screen edge is a radius, not a missing element", () => {
    // Only the top corners are on the 100px high screen: one strip holds both.
    const ctx = context(140, 100, (b) => paint(b, 140, 100, box, DARK, 8), (b) => paint(b, 140, 100, box, DARK), [button()]);
    reportRegions(ctx);
    assert.deepEqual(ctx.findings.map((f) => f.category), ["border-radius"], told(ctx));
    assert.equal(ctx.findings[0].element, "div:nth-of-type(1)", told(ctx));
  });
  test("corners of two boxes side by side in one region name both", () => {
    const [a, b] = [{ x: 10, y: 20, width: 60, height: 40 }, { x: 80, y: 20, width: 60, height: 40 }];
    const draw = (radius: number) => (buf: Buffer) => [a, b].forEach((r) => paint(buf, 160, 80, r, DARK, radius));
    const ctx = context(160, 80, draw(7), draw(0), [element(0, a, { fill: DARK, text: "One" }), element(1, b, { fill: DARK, text: "Two" })], [{ x: 60, y: 20, width: 30, height: 4 }]);
    reportRegions(ctx);
    assert.deepEqual(ctx.findings.map((f) => `${f.category} ${f.element}`), ["border-radius div:nth-of-type(1)", "border-radius div:nth-of-type(2)"], told(ctx));
  });
  test("a dot missing on a corner is not a radius", () => {
    const b = { x: 40, y: 30, width: 80, height: 44 };
    for (const dot of [RED, WHITE]) {
      const ctx = context(160, 100, (buf) => { paint(buf, 160, 100, b, DARK); paint(buf, 160, 100, { x: 32, y: 22, width: 16, height: 16 }, dot, 8); },
        (buf) => paint(buf, 160, 100, b, DARK), [element(0, b, { fill: DARK, text: "Inbox" })]);
      reportRegions(ctx);
      assert.ok(!ctx.findings.some((f) => f.category === "border-radius"), told(ctx));
    }
  });
  test("a box cut off takes the value of one like it that was measured", () => {
    const whole = { x: 20, y: 10, width: 80, height: 44 };
    const draw = (radius: number) => (buf: Buffer) => [whole, box].forEach((r) => paint(buf, 140, 100, r, DARK, radius));
    const els = [element(0, whole, { fill: DARK, text: "Add" }), element(1, box, { fill: DARK, text: "Add" })];
    const ctx = context(140, 100, draw(8), draw(0), els, [{ x: 20, y: 90, width: 80, height: 4 }]);
    ctx.findings.push(make("border-radius", els[0], "border-radius", { severity: "medium", confidence: "medium", basis: "estimated", region: whole, expected: "border-radius ≈ 8px", actual: "border-radius 0px", suggestion: "" }));
    reportRegions(ctx);
    assert.deepEqual(ctx.findings.map((f) => [f.severity, f.expected]), [["medium", "border-radius ≈ 8px"], ["medium", "border-radius ≈ 8px"]], told(ctx));
  });
  test("a pill is not asked about a difference far from its round ends", () => {
    const pill = { x: 60, y: 60, width: 60, height: 20 };
    const line = { x: 20, y: 20, width: 260, height: 70 };
    const draw = (frame: Rgb) => (buf: Buffer) => {
      paint(buf, 320, 120, line, frame);
      paint(buf, 320, 120, { x: 21, y: 21, width: 258, height: 68 }, WHITE);
      paint(buf, 320, 120, pill, GREEN, 10);
    };
    const ctx = context(320, 120, draw([51, 65, 85]), draw([150, 160, 175]), [element(0, pill, { fill: GREEN, text: "online", radius: "999px" })]);
    reportRegions(ctx);
    assert.ok(!ctx.findings.some((f) => f.category === "border-radius"), told(ctx));
  });
});

describe("border lines of several boxes in one region", () => {
  test("each box is named for its own line", () => {
    const cards = [{ x: 20, y: 20, width: 180, height: 90 }, { x: 220, y: 20, width: 180, height: 90 }];
    const draw = (line: Rgb) => (buf: Buffer) => cards.forEach((c) => {
      paint(buf, 420, 140, c, line);
      paint(buf, 420, 140, { x: c.x + 1, y: c.y + 1, width: c.width - 2, height: c.height - 2 }, WHITE);
    });
    const els = cards.map((c, i) => element(i, c, { fill: WHITE, border: "1px" }));
    // The words inside changed as well and another pass has said so.
    const words = [element(2, { x: 40, y: 50, width: 100, height: 20 }, { parent: 0, text: "Healthy" }), element(3, { x: 240, y: 50, width: 100, height: 20 }, { parent: 1, text: "Healthy" })];
    const text = (color: Rgb) => (buf: Buffer) => words.forEach((t) => { for (let x = 0; x < 100; x += 3) paint(buf, 420, 140, { x: t.box.x + x, y: t.box.y + 4, width: 1, height: 12 }, color); });
    const ctx = context(420, 140, (b) => { draw([51, 65, 85])(b); text([60, 60, 60])(b); }, (b) => { draw([150, 160, 175])(b); text([180, 180, 180])(b); }, [...els, ...words]);
    for (const t of words) ctx.findings.push(make("color", t, "color", { severity: "high", confidence: "medium", basis: "estimated", region: t.box, expected: "a", actual: "b", suggestion: "" }));
    reportRegions(ctx);
    const owners = [...ctx.edges.values()].flat();
    assert.deepEqual(owners.map((o) => `${o.el.selector} ${o.kind} ${o.colors?.ref}`), ["div:nth-of-type(1) border #334155", "div:nth-of-type(2) border #334155"], told(ctx));
    assert.equal(ctx.findings.length, 2, told(ctx));
  });
});

describe("a flat box that moved", () => {
  const then = { x: 30, y: 30, width: 120, height: 90 };
  const now = { x: 250, y: 30, width: 120, height: 90 };
  const figure = () => element(0, now, { fill: GREEN, radius: "8px" });
  const moved = (ctx: Ctx) => ctx.findings.filter((f) => f.element === "div:nth-of-type(1)");

  test("is named even when a finding on the text around it covers both places", () => {
    const ctx = context(420, 160, (b) => paint(b, 420, 160, then, GREEN, 8), (b) => paint(b, 420, 160, now, GREEN, 8), [figure()], [{ x: 30, y: 30, width: 340, height: 90 }]);
    ctx.flag({ x: 20, y: 20, width: 380, height: 120 });
    reportRegions(ctx);
    assert.deepEqual(moved(ctx).map((f) => [f.category, f.expected, f.actual]), [["position", "top-left ≈ (30, 30)", "top-left (250, 30)"]], told(ctx));
  });
  test("is not guessed at when the design has two such patches, or none", () => {
    const other = { x: 30, y: 130, width: 120, height: 90 };
    for (const design of [[then, other], []]) {
      const ctx = context(420, 240, (b) => design.forEach((r) => paint(b, 420, 240, r, GREEN, 8)), (b) => paint(b, 420, 240, now, GREEN, 8), [figure()], [{ x: 30, y: 30, width: 340, height: 190 }]);
      ctx.flag({ x: 0, y: 0, width: 420, height: 240 });
      reportRegions(ctx);
      assert.deepEqual(moved(ctx), [], told(ctx));
    }
  });
  test("stays silent where it is in place", () => {
    const ctx = context(420, 160, (b) => paint(b, 420, 160, now, GREEN, 8), (b) => paint(b, 420, 160, now, GREEN, 8), [figure()]);
    reportRegions(ctx);
    assert.deepEqual(ctx.findings, []);
  });
});

describe("sentences for a person", () => {
  test("an offset of a pixel", () => {
    const bars = (dx: number) => (b: Buffer) => { for (let x = 30; x < 90; x += 8) paint(b, 140, 80, { x: x + dx, y: 20, width: 3, height: 30 }, DARK); };
    const ctx = context(140, 80, bars(0), bars(1), [element(0, { x: 20, y: 10, width: 90, height: 50 })]);
    reportRegions(ctx);
    assert.deepEqual(ctx.findings.map((f) => [f.expected, f.actual]), [["the same content about 1px away", "a shift of 1px (nothing is missing or extra)"]], told(ctx));
  });
  test("a corner of another shape", () => {
    const b = { x: 20, y: 20, width: 80, height: 44 };
    const ctx = context(140, 90, (buf) => paint(buf, 140, 90, b, DARK), (buf) => paint(buf, 140, 90, b, DARK, 8), [element(0, b, { fill: DARK, text: "Add", radius: "8px" })], [{ x: 20, y: 20, width: 8, height: 8 }]);
    reportRegions(ctx);
    assert.deepEqual(ctx.findings.map((f) => [f.expected, f.actual]), [["a different border-radius", "border-radius 8px"]], told(ctx));
  });
});
