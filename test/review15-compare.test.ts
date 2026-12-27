import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, lettersUnderMask, loadImage } from "../src/compare.js";
import { verticalCauses } from "../src/shifts.js";
import type { CompareResult, DomElement, ElementLayout, Finding, Rect } from "../src/types.js";

// A mask beside or over part of a text, and the sentences the comparison writes for the person.
let available = false;
let dir = "";
let counter = 0;

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = join(tmpdir(), `di-review15-compare-${process.pid}`);
  await mkdir(dir, { recursive: true });
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "*{box-sizing:border-box;margin:0;padding:0}body{font:16px/1.5 Arial,sans-serif;color:#1f2937;background:#fff;padding:40px}";
async function page(css: string, body: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return pathToFileURL(file).href;
}

/** Both pages are captured once: a mask is laid on the two pictures, not on the pages. */
async function pictures(design: string, built: string, body: string) {
  const size = { width: 1200, height: 500, fullPage: false };
  const r = await capturePage({ url: await page(design, body), ...size, dom: false });
  const c = await capturePage({ url: await page(built, body), ...size });
  const [reference, current] = [await loadImage(r.screenshot), await loadImage(c.screenshot)];
  return (masks: Rect[]): Promise<CompareResult> => compareImages(reference, current, { elements: c.elements, masks });
}
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.severity} ${x.category} ${x.property} ${x.element} ${x.expected} | ${x.actual}`));
/** Advice read off the look of the letters: their weight, their lines, or "renders differently". */
const fromLetters = (f: Finding) => f.property === "font-weight" || /is (?:at the same place|drawn at the same place)/.test(f.actual);

// The heading is smaller on the page, so the unchanged paragraph below it sits higher: a mask
// over the heading's strip covers the top of the paragraph on the page and not in the design.
const headed = (vw: number, sub = "") => `h1{font-size:clamp(28px,${vw}vw,56px)}.sub{font-size:clamp(14px,1.6vw,22px);margin-top:12px;color:#555}${sub}`;
const headedBody = `<h1>Fluid typography works</h1><p class="sub">The headline grows with the window but stops at a limit.</p>`;

test("a mask over part of an unchanged paragraph does not make it look like another weight or text", async (t) => {
  if (!available) return t.skip("no browser");
  const run = await pictures(headed(4), headed(3), headedBody);
  for (const height of [110, 114]) {
    const r = await run([{ x: 0, y: 0, width: 1200, height }]);
    assert.ok(!r.findings.some((f) => f.element === "p.sub" && (f.category === "content" || f.property === "font-weight")), `mask ${height}: ${show(r.findings)}`);
  }
});

test("a paragraph that really is bolder is still told with a mask next to it", async (t) => {
  if (!available) return t.skip("no browser");
  const run = await pictures(headed(4), headed(4, ".sub{font-weight:700}"), headedBody);
  for (const height of [105, 110, 114]) {
    const r = await run([{ x: 0, y: 0, width: 1200, height }]);
    assert.ok(r.findings.some((f) => f.element === "p.sub" && f.property === "font-weight"), `mask ${height}: ${show(r.findings)}`);
  }
});

const flags = (width: number, height: number, rows: number) => new Uint8Array(width * height).fill(1, 0, width * rows);
const said = (over: Partial<Finding>): Finding => ({ key: "k", category: "typography", property: "font-weight", severity: "medium", confidence: "medium", basis: "estimated", element: "p", region: { x: 0, y: 40, width: 100, height: 20 }, expected: "font-weight ≈ 200", actual: "font-weight 400", suggestion: "", ...over });

/** Upright strokes of uneven spacing, as letters are, from row `top`; `odd` draws one of them wider. */
function strokes(top: number, odd = false): Buffer {
  const data = Buffer.alloc(100 * 100 * 4, 255);
  for (let y = top; y < top + 20; y++) {
    for (const x of [4, 9, 17, 22, 31, 43, 48, 60, 71, 77, 90]) {
      const wide = odd && x === 43 ? 4 : 2;
      for (let k = 0; k < wide; k++) data.fill(30, (y * 100 + x + k) * 4, (y * 100 + x + k) * 4 + 3);
    }
  }
  return data;
}

test("only readings of the letters are dropped, and only when what the mask leaves free is unchanged", () => {
  const box = { x: 0, y: 40, width: 100, height: 20 };
  const under = (f: Finding, rows: number, design = strokes(40), page = strokes(40)) => lettersUnderMask(f, box, design, page, flags(100, 100, rows), 100, 100);
  assert.equal(under(said({}), 44), true, "the mask covers the top of the text");
  assert.equal(under(said({}), 40), false, "a mask that only touches it changes nothing");
  assert.equal(under(said({}), 20, strokes(32)), false, "it stands higher in the design, and no mask lies on either place");
  assert.equal(under(said({}), 36, strokes(32)), true, "covered at its place in the design");
  assert.equal(under(said({ category: "content", property: undefined }), 44), true);
  assert.equal(under(said({ property: "line-height", expected: "line-height ≈ 24px (its 2 lines sit 4px further apart per line in the reference)" }), 44), true);
  assert.equal(under(said({ property: "font-size" }), 44), false);
  assert.equal(under(said({ category: "color", property: "color" }), 44), false);
  // A change beside the mask is no copy, and a place the mask swallows is none either.
  assert.equal(under(said({}), 44, strokes(40, true)), false, "one stroke is wider in the design");
  assert.equal(under(said({ category: "content", property: undefined }), 30, strokes(40, true)), false, "the mask ends above the text");
});

/** A white picture with a dark box in it. */
function picture(width: number, height: number) {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 60; x++) data.fill(40, (y * width + x) * 4, (y * width + x) * 4 + 3);
  return { data, width, height };
}
const sizeOf = async (reference: [number, number], current: [number, number]) =>
  (await compareImages(picture(...reference), picture(...current))).findings.find((f) => f.category === "size-mismatch");

test("pictures of the same width are not sent to another viewport", async () => {
  const alone = await sizeOf([200, 120], [200, 100]);
  assert.equal(alone!.suggestion, "The page is 20px shorter than the design: check the space at the bottom, and whether a part is missing or extra there.");
  const taller = await sizeOf([200, 100], [200, 120]);
  assert.match(taller!.suggestion, /^The page is 20px taller than the design/);
  // With something else to fix, the height follows from it.
  const changed = picture(200, 100);
  changed.data.fill(0, 0, 200 * 4 * 8);
  const both = (await compareImages(picture(200, 120), changed)).findings;
  assert.equal(both.find((f) => f.category === "size-mismatch")!.suggestion, "The page is 20px shorter than the design; this usually goes away with the other fixes.");
  assert.match((await sizeOf([200, 100], [220, 100]))!.suggestion, /viewport/);
});

test("a wrong space that nothing on the page names is told without a selector", () => {
  const layout = (box: Rect) => ({ box, border: [0, 0, 0, 0], padding: [0, 0, 0, 0], margin: [0, 0, 0, 0], display: "block", position: "static", boxSizing: "border-box", direction: "ltr", writingMode: "horizontal-tb", flexDirection: "row", flexWrap: "nowrap", justifyContent: "normal", flexGrow: 0, flexShrink: 1, gridTemplateColumns: "none", columnGap: 0, rowGap: 0 }) as ElementLayout;
  const el = (index: number, selector: string, y: number, height: number): DomElement => {
    const box = { x: 0, y, width: 300, height };
    return { index, parent: index ? 0 : -1, depth: index ? 1 : 0, selector, tag: "div", box, isLeaf: index > 0, text: "", style: { backgroundColor: "rgb(200, 0, 0)", lineHeight: "normal", fontSize: "16px" } as DomElement["style"], layout: layout(box) };
  };
  for (const [step, expected, actual] of [[13, "13px more space before it", "13px less than that"], [-13, "13px less space before it", "13px more than that"]] as const) {
    const elements = [el(0, "main", 0, 400), el(1, "div.a", 20, 40), el(2, "div.b", 100, 40), el(3, "div.c", 180, 40)];
    const boxes = new Map(elements.map((e) => [e.index, { now: e.box, then: { ...e.box, y: e.box.y + (e.index >= 2 ? step : 0), height: e.box.height + (e.index ? 0 : step) } }]));
    const moved = [elements[2], elements[3]].map((e) => said({ category: "position", property: undefined, severity: "high", element: e.selector, region: e.box, expected: `top-left ≈ (0, ${e.box.y + step})`, actual: `top-left (0, ${e.box.y})` }));
    const [made] = verticalCauses(elements, new Map(), { moved: new Map(), texts: new Map(), lost: new Set(), boxes }, moved).made;
    assert.equal(made.element, "div.b");
    assert.deepEqual([made.expected, made.actual], [expected, actual]);
  }
});
