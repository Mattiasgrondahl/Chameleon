// One gap has one value in every tool, a worked-out width stays told where an automatic margin explains
// the place of the box after it, and a colour that sRGB cannot hold is not saved as the nearest one.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { findCauses, type Geometry } from "../src/checks/causes.js";
import { asInspected, debugDesign } from "../src/checks/debug.js";
import type { DomElement, Finding, Rect } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";
import { BODY, card, cardFile, lab, PRESS } from "./rewind-helpers.js";

after(() => closeSharedBrowser());
const ready = await browserAvailable();
const opts = { timeout: 240_000, skip: ready ? false : "no browser" };

const found = (element: string, expected: string, o: Partial<Finding> = {}): Finding =>
  ({ category: "spacing", property: "gap", element, expected, actual: "gap 8px", severity: "high", ...o }) as Finding;

test("a finding takes the numbers of the inspection, only for the same box, property and names", () => {
  const first = found("main", "horizontal gap between the items ≈ 19px");
  const better = found("main", "horizontal gap between the items ≈ 23px", { severity: "low", actual: "horizontal gap between the items 8px" });
  assert.deepEqual(asInspected([first], [better]), [{ ...first, expected: better.expected, actual: better.actual }], "its own weight stays");
  for (const other of [
    found("aside", better.expected),
    found("main", "vertical gap ≈ 23px"),
    found("main", better.expected, { property: "width" }),
  ]) assert.deepEqual(asInspected([first], [other]), [first]);
  const sides = found("main", "padding top ≈ 4px, left ≈ 8px", { property: "padding" });
  assert.deepEqual(asInspected([sides], [found("main", "padding top ≈ 6px", { property: "padding" })]), [sides], "no side is lost");
});

const rect = (x: number, width: number): Rect => ({ x, y: 0, width, height: 200 });
const element = (index: number, parent: number, selector: string, box: Rect, layout: Record<string, unknown> = {}): DomElement =>
  ({
    index, parent, selector, tag: "div", depth: parent < 0 ? 0 : 1, box, isLeaf: false, text: "",
    style: { backgroundColor: "rgba(0, 0, 0, 0)" },
    layout: { box, border: [0, 0, 0, 0], padding: [0, 0, 0, 0], margin: [0, 0, 0, 0], display: "block", position: "static", boxSizing: "border-box", direction: "ltr", writingMode: "horizontal-tb", flexDirection: "row", justifyContent: "normal", flexGrow: 0, flexShrink: 1, columnGap: 24, rowGap: 0, transformed: false, ...layout },
  }) as unknown as DomElement;

/** A box worked out to be narrower than it is, and one after it that is where the design has it. */
function widths(first: Rect, second: Rect, row: Record<string, unknown>, then: Rect): string[] {
  const all = [element(0, -1, "div.wrap", rect(0, 900), { display: "flex", ...row }), element(1, 0, "div.col", first), element(2, 0, "div.col.s", second)];
  const geo = new Map<number, Geometry>([
    [1, { el: all[1], now: first, then, inferred: true }],
    [2, { el: all[2], now: second, then: second, inferred: true }],
  ]);
  return findCauses(all, geo, []).filter((c) => c.kind === "width").map((c) => c.target);
}

test("a box pushed away by an automatic margin says nothing about the width before it", () => {
  // Free room lies between the two: the second stays at the end however wide the first is.
  assert.deepEqual(widths(rect(0, 560), rect(640, 260), {}, rect(0, 214)), ["div.col"]);
  assert.deepEqual(widths(rect(0, 560), rect(584, 260), {}, rect(0, 214)), [], "next to it, it would have moved");
});

test("start and left are not the start of the row where the row runs the other way", () => {
  // row-reverse: the first box in the document is the rightmost. Packed to the left, its neighbour on
  // the left stays wherever that one ends.
  for (const justifyContent of ["start", "left"])
    assert.deepEqual(widths(rect(284, 560), rect(0, 260), { flexDirection: "row-reverse", justifyContent }, rect(284, 214)), ["div.col"], justifyContent);
  assert.deepEqual(widths(rect(340, 560), rect(56, 260), { flexDirection: "row-reverse" }, rect(686, 214)), [], "packed from the right, it would have moved");
});

const shop = (gap: number, size: number) =>
  `<!doctype html><meta charset="utf-8"><style>body{margin:0;font-family:Arial,sans-serif;background:#f4f5f7;color:#111827}header{padding:20px 32px;background:#111827;color:#fff}h1{margin:0;font-size:${size}px}.grid{display:flex;gap:${gap}px;padding:32px}.card{width:220px;background:#fff;border-radius:12px;padding:24px}.card h2{margin:0 0 12px;font-size:20px}.card p{margin:0;font-size:14px;line-height:20px}</style><header><h1>Orchard Market</h1></header><main class="grid">${["Apples", "Pears", "Plums"].map((n) => `<article class="card"><h2>${n}</h2><p>Picked this week on the hill.</p></article>`).join("")}</main>`;

test("test_fix names the gap of the design when the items are narrower there too", opts, async () => {
  const size = { width: 900, height: 500 };
  await withFixture(shop(8, 22), shop(24, 28), size, async (f) => {
    const r = await debugDesign({ reference: f.reference, url: f.url, baseDir: f.dir, reuseBrowser: true, ...size });
    const told = JSON.stringify([r.primary, r.remaining]);
    const gaps = [...told.matchAll(/gap between the items ≈ ([\d.]+)px/g)].map((m) => Number(m[1]));
    assert.ok(gaps.length, told);
    for (const g of gaps) assert.ok(Math.abs(g - 24) <= 2, told);
  });
});

test("a colour outside sRGB is named as one that cannot be brought back", opts, async () => {
  const l = await lab();
  await l.write("component.json", cardFile());
  const values = async (background: string): Promise<unknown> => {
    await l.write("index.html", card(`#card{background:${background}}`, BODY, PRESS));
    const r = await l.run({ op: "record", label: background });
    return (r.details.values as Record<string, unknown>)["background-color"];
  };
  for (const out of ["color(display-p3 1 0 0)", "oklch(0.7 0.4 150)", "color(rec2020 0 1 0)"])
    assert.deepEqual(await values(out), { no: "it lies outside the sRGB colours" }, out);
  for (const inside of ["color(srgb 1 0 0)", "#ff0000"]) assert.deepEqual(await values(inside), { value: "#ff0000" }, inside);
  for (const inside of ["color(display-p3 0.5 0.5 0.5)", "oklch(0.6 0.1 250)", "lab(100 0 0)", "color-mix(in oklab, #123e44 50%, white)"])
    assert.match(JSON.stringify(await values(inside)), /^\{"value":"#[0-9a-f]{6}"\}$/, inside);
});
