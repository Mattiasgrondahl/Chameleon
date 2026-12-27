// A missing block is told by its size and place in the design. A box takes the corner value only of one that
// is as large. A row from right to left that is packed to the wrong side is still told as that.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createContext, type Ctx } from "../src/analyze/context.js";
import { make } from "../src/analyze/findings.js";
import { reportRegions } from "../src/analyze/regions.js";
import { capturePage } from "../src/capture.js";
import { loadImage } from "../src/compare.js";
import { compareAndExplain } from "../src/diagnose.js";
import type { DomElement, Finding, Rect } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";

// Asked before any suite is declared: a wait between two suites would leave the hooks below unrun.
const ready = await browserAvailable();
let dir = "";
let n = 0;
before(async () => { dir = await mkdtemp(join(tmpdir(), "di-review16-")); });
after(async () => {
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

type Rgb = [number, number, number];
const DARK: Rgb = [17, 24, 39];

function paint(buf: Buffer, w: number, b: Rect, color: Rgb, radius = 0): void {
  for (let y = b.y; y < b.y + b.height; y++) {
    for (let x = b.x; x < b.x + b.width; x++) {
      const cx = Math.min(Math.max(x + 0.5, b.x + radius), b.x + b.width - radius);
      const cy = Math.min(Math.max(y + 0.5, b.y + radius), b.y + b.height - radius);
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= radius) buf.set([...color, 255], (y * w + x) * 4);
    }
  }
}

function element(index: number, box: Rect, text = ""): DomElement {
  return {
    index, parent: -1, depth: 1, selector: `div:nth-of-type(${index + 1})`, tag: "div", box, isLeaf: true, text,
    style: {
      color: "rgb(0, 0, 0)", backgroundColor: `rgb(${DARK.join(", ")})`, fontSize: "16px", fontWeight: "400", fontFamily: "Arial",
      lineHeight: "24px", borderTopLeftRadius: "0px", paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px",
      marginTop: "0px", marginLeft: "0px", borderTopWidth: "0px", boxShadow: "none",
    },
  };
}

/** Two drawn pictures, with the differing pixels of each rectangle in `regions` as one region. */
function context(w: number, h: number, design: (b: Buffer) => void, page: (b: Buffer) => void, elements: DomElement[], regions: Rect[]): Ctx {
  const ref = Buffer.alloc(w * h * 4, 255);
  const cur = Buffer.alloc(w * h * 4, 255);
  design(ref);
  page(cur);
  const diffMask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if ([0, 1, 2].some((k) => Math.abs(ref[i * 4 + k] - cur[i * 4 + k]) > 24)) diffMask[i] = 1;
  return createContext({ ref, cur, width: w, height: h, diffMask, elements, regions: regions.map((r) => ({ ...r, diffPixels: 1, density: 0.1, referenceMeanColor: "#f3f5f9", currentMeanColor: "#ffffff" })) });
}

const missing = (ctx: Ctx) => ctx.findings.filter((f) => f.category === "missing-element").map((f) => f.expected);

describe("a block that is missing", () => {
  const cards = [{ x: 20, y: 20, width: 100, height: 80 }, { x: 140, y: 20, width: 100, height: 80 }, { x: 260, y: 20, width: 100, height: 80 }];
  const draw = (which: Rect[]) => (b: Buffer) => which.forEach((r) => paint(b, 400, r, DARK));
  const run = (there: Rect[], gone: Rect) => {
    const ctx = context(400, 240, draw([...there, gone]), draw(there), there.map((r, i) => element(i, r)), [gone]);
    reportRegions(ctx);
    return missing(ctx);
  };

  test("is told by its size and its place, and by the part beside it that is as large", () => {
    assert.deepEqual(run(cards.slice(0, 2), cards[2]), ["A 100x80px block at (260, 20) in the design, the same size as the part next to it"]);
    const under = { x: 20, y: 120, width: 100, height: 80 };
    assert.deepEqual(run([cards[0]], under), ["A 100x80px block at (20, 120) in the design, the same size as the part next to it"]);
  });

  test("is not likened to a box of another size, to one far off, or when it is small", () => {
    const alone = "A 100x80px block at (260, 20) in the design";
    assert.deepEqual(run([{ x: 140, y: 20, width: 100, height: 60 }], cards[2]), [alone]);
    assert.deepEqual(run([{ x: 20, y: 140, width: 100, height: 80 }], cards[2]), [alone]);
    assert.deepEqual(run([{ x: 20, y: 20, width: 20, height: 20 }], { x: 50, y: 20, width: 20, height: 20 }), ["A 20x20px block at (50, 20) in the design"]);
  });
});

describe("a corner value taken from a box like it", () => {
  test("is not taken from a box of another height", () => {
    const [whole, low] = [{ x: 20, y: 10, width: 80, height: 60 }, { x: 20, y: 90, width: 80, height: 30 }];
    const draw = (radius: number) => (b: Buffer) => [whole, low].forEach((r) => paint(b, 140, r, DARK, radius));
    const els = [element(0, whole, "Add"), element(1, low, "Add")];
    const ctx = context(140, 130, draw(8), draw(0), els, [{ x: 20, y: 90, width: 80, height: 30 }]);
    ctx.findings.push(make("border-radius", els[0], "border-radius", { severity: "medium", confidence: "medium", basis: "estimated", region: whole, expected: "border-radius ≈ 8px", actual: "border-radius 0px", suggestion: "" }));
    reportRegions(ctx);
    assert.deepEqual(ctx.findings.map((f) => f.expected), ["border-radius ≈ 8px", "a different border-radius"]);
  });
});

const BASE = "*{box-sizing:border-box;margin:0;padding:0}body{font:16px/1.5 Arial,sans-serif;color:#1f2937;background:#fff;padding:32px;direction:rtl}.row{display:flex;gap:12px}";
/** What is said about a page with `changed` added to its styles, the design being the page without it. */
async function compare(css: string, body: string, changed: string): Promise<Finding[]> {
  const shot = async (styles: string, dom: boolean) => {
    const file = join(dir, `p${n++}.html`);
    await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${styles}</style>${body}`);
    return capturePage({ url: pathToFileURL(file).href, width: 700, height: 300, dom, layout: dom, reuseBrowser: true });
  };
  const [ref, cur] = [await shot(css, false), await shot(css + changed, true)];
  return (await compareAndExplain(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements, pageColors: cur.pageColors })).findings;
}
const show = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.element} ${f.expected} | ${f.actual} | ${f.suggestion}`).join("\n");

describe("a row from right to left that is packed to the wrong side", { skip: !ready && "no browser" }, () => {
  test("is told when its items are plain boxes, with no side named wrongly", async () => {
    const found = await compare(".s{width:100px;height:40px;background:#111827}", '<div class="row"><div class="s"></div><div class="s"></div><div class="s"></div></div>', ".row{justify-content:flex-end}");
    const [first] = found;
    assert.equal(first?.property, "justify-content", show(found));
    assert.match(first.expected, /312px left of them$/, show(found));
    assert.match(first.suggestion, /^Likely another justify-content .*flex-start is at the right\./, show(found));
  });

  test("is read with left and right as sides of the screen", async () => {
    const css = ".b{padding:8px 16px;background:#111827;color:#fff}.row{justify-content:left}";
    const found = await compare(css, '<div class="row"><div class="b">שמור</div><div class="b">ביטול</div><div class="b">מחיקה מלאה</div></div>', ".row{justify-content:right}");
    assert.equal(found[0]?.expected, "justify-content ≈ flex-end", show(found));
  });
});
