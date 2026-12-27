// What the debugger says about a cause has to hold up: no width that the box beside it speaks against,
// one sentence for like siblings, the caller's own change told as itself, and the whole page on request.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { causeFromFinding, findCauses, type Geometry } from "../src/checks/causes.js";
import { compactDebug, debugDesign, type DebugResult } from "../src/checks/debug.js";
import type { DomElement, Finding, Rect } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

after(() => closeSharedBrowser());
const ready = await browserAvailable();
const opts = { timeout: 240_000, skip: ready ? false : "no browser" };

const rect = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const element = (index: number, parent: number, selector: string, box: Rect, layout: Record<string, unknown> = {}): DomElement =>
  ({
    index,
    parent,
    selector,
    tag: "div",
    depth: parent < 0 ? 0 : 1,
    box,
    isLeaf: false,
    text: "",
    style: { backgroundColor: "rgba(0, 0, 0, 0)" },
    layout: { box, border: [0, 0, 0, 0], padding: [0, 0, 0, 0], margin: [0, 0, 0, 0], display: "block", position: "static", boxSizing: "border-box", direction: "ltr", writingMode: "horizontal-tb", flexDirection: "row", justifyContent: "normal", flexGrow: 0, flexShrink: 1, columnGap: 24, rowGap: 0, transformed: false, ...layout },
  }) as unknown as DomElement;

/** Two columns in a row. The first is taken to be `then` wide; the second is at `beside` in the design. */
function columns(then: Rect, beside: number, o: { row?: Record<string, unknown>; seen?: boolean; rtl?: boolean } = {}): string[] {
  const at = (x: number, width: number) => rect(o.rtl ? 900 - x - width : x, 0, width, 200);
  const row = element(0, -1, "div.wrap", rect(0, 0, 900, 200), { display: "flex", ...(o.rtl ? { direction: "rtl" } : {}), ...o.row });
  const first = element(1, 0, "div.col", at(24, 560));
  const second = element(2, 0, "div.col.s", at(608, 260));
  const geo = new Map<number, Geometry>([
    [1, { el: first, now: first.box, then: at(then.x, then.width), inferred: !o.seen }],
    [2, { el: second, now: second.box, then: at(beside, 260), inferred: true }],
  ]);
  return findCauses([row, first, second], geo, []).filter((c) => c.kind === "width").map((c) => c.target);
}

test("a worked-out width is not believed when the box after it has not moved", () => {
  assert.deepEqual(columns(rect(24, 0, 214, 200), 608), []);
  assert.deepEqual(columns(rect(24, 0, 214, 200), 608, { rtl: true }), [], "right to left");
});

test("a width that the box after it allows, or that was seen, is still told", () => {
  assert.deepEqual(columns(rect(24, 0, 214, 200), 262), ["div.col"], "the box after it moved with the edge");
  assert.deepEqual(columns(rect(24, 0, 214, 200), 262, { rtl: true }), ["div.col"]);
  assert.deepEqual(columns(rect(24, 0, 214, 200), 608, { seen: true }), ["div.col"], "its own fill was measured");
  assert.deepEqual(columns(rect(24, 0, 214, 200), 608, { row: { justifyContent: "space-between" } }), ["div.col"], "there the last box stays anyway");
});

const finding = (category: string, expected: string, actual: string): Finding => ({ category, expected, actual, element: "h3", suggestion: "" }) as unknown as Finding;

test("a finding about content is not told as a value the design has", () => {
  const said = causeFromFinding(finding("content", "Content as in the reference at this location", '"Wide card" was not found in the reference within 160px'), []).summary;
  assert.equal(said, 'h3: "Wide card" was not found in the reference within 160px.');
  assert.equal(causeFromFinding(finding("unexpected-element", "Nothing at this place in the reference", '"New"'), []).summary, 'h3: "New". Expected: Nothing at this place in the reference.');
  assert.equal(causeFromFinding(finding("content", "Text occupying about 60px at the same width", "Text occupies 40px"), []).summary, "h3: Text occupies 40px. Expected: Text occupying about 60px at the same width.", "a number is not dropped");
  assert.equal(causeFromFinding(finding("typography", "line-height ≈ 52.8px", "line-height 24.8px"), []).summary, "h3: line-height 24.8px; the design has line-height ≈ 52.8px.");
});

const reply = (remaining: DebugResult["remaining"]): string[] =>
  compactDebug({ execution: "complete", currentVerdict: "fail", matchRatio: 0.9, measuredBoxes: 0, trials: [], remaining, explained: [], otherCauses: 0, evidence: [], notes: [], next: "" }).remaining as string[];
const left = (target: string, what = "padding top 12px; the design has 20px.") => ({ target, kind: "finding", summary: `${target}: ${what}` });

test("like siblings are said once, with their positions, and do not push another mistake out", () => {
  const cards = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => left(`main > div:nth-of-type(${n})`));
  assert.deepEqual(reply([...cards, left("button", "background-color #dc2626.")]), [
    "main > div:nth-of-type(1) (also nth 2, 3, 4, 5, 6, 7, 8): padding top 12px; the design has 20px.",
    "button: background-color #dc2626.",
  ]);
  // A position further up is named, and another measurement is another sentence.
  assert.deepEqual(reply([left("li:nth-of-type(1) > span"), left("li:nth-of-type(3) > span"), left("li:nth-of-type(2) > span", "font-size 12px.")]), [
    "li:nth-of-type(1) > span (also li nth 3): padding top 12px; the design has 20px.",
    "li:nth-of-type(2) > span: font-size 12px.",
  ]);
  // A sentence that does not name its element cannot say which others there are.
  const lists = [1, 2].map((n) => ({ target: `ul:nth-of-type(${n})`, kind: "missing-or-extra", summary: "The design has 3 boxes like li; the page has 2." }));
  assert.deepEqual(reply(lists), lists.map((x) => x.summary));
  // Two positions that differ cannot be said as one list.
  const grid = [left("ul:nth-of-type(1) > li:nth-of-type(1)"), left("ul:nth-of-type(2) > li:nth-of-type(2)")];
  assert.deepEqual(reply(grid), grid.map((x) => x.summary));
  const many = Array.from({ length: 300 }, (_, i) => left(`li:nth-of-type(${i + 1})`));
  assert.match(reply(many)[0], /also nth 2, 3, 4, 5, 6, 7, 8, 9 and 291 more/);
});

const doc = (css: string, body: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/24px Arial}p{margin:0}${css}</style>${body}`;
const HOURS = ".hours{margin:0;padding:24px;list-style:none;width:420px}li{padding:14px 0;border-bottom:4px solid #334155}";
const LIST = `<ul class="hours">${["Monday", "Tuesday", "Friday"].map((d) => `<li>${d}</li>`).join("")}</ul>`;

test("a change of the caller that holds leads the answer", opts, async () => {
  const size = { width: 600, height: 400 };
  await withFixture(doc(`${HOURS}li{padding:4px 0}`, LIST), doc(HOURS, LIST), size, async (f) => {
    const r = await debugDesign({ reference: f.reference, url: f.url, baseDir: f.dir, reuseBrowser: true, ...size, tries: [{ selector: ".hours li", css: { padding: "14px 0" } }], maxTrials: 0 });
    assert.equal(r.trials[0].verdict, "supported", JSON.stringify(r.trials));
    assert.equal(r.primary?.target, ".hours li");
    assert.match(r.primary?.summary ?? "", /^Your change holds: \.hours li \{ padding: 14px 0 \}\./);
    // Also when it holds but does not go all the way, and a change worked out here would do better.
    const part = await debugDesign({ reference: f.reference, url: f.url, baseDir: f.dir, reuseBrowser: true, ...size, tries: [{ selector: ".hours li", css: { padding: "10px 0" } }] });
    assert.equal(part.trials[0].verdict, "supported", JSON.stringify(part.trials));
    assert.equal(part.primary?.target, ".hours li", JSON.stringify(part.primary));
    assert.deepEqual(part.primary?.trial?.css, { padding: "10px 0" });
    assert.deepEqual(part.primary?.alternatives, []);
    assert.ok(part.remaining.length, "what still differs is told");
  });
});

test("with fullPage the whole page is compared, in the trial too, and a mask still counts", opts, async () => {
  const css = ".top{height:500px}.low{margin-top:200px;width:300px;height:100px;background:#1d4ed8}.live{width:80px;height:40px;background:#dc2626}";
  const body = '<div class="top"><div class="live"></div></div><div class="low"></div>';
  const size = { width: 600, height: 400 };
  await withFixture(doc(`${css}.low{width:200px}.live{background:#16a34a}`, body), doc(css, body), { width: 600, height: 800 }, async (f) => {
    const r = await debugDesign({ reference: f.reference, url: f.url, baseDir: f.dir, reuseBrowser: true, ...size, fullPage: true, masks: [{ x: 0, y: 0, width: 80, height: 40 }] });
    const t = r.trials.find((x) => x.verdict === "supported");
    assert.ok(t, JSON.stringify(r, null, 1));
    assert.equal(t.changedPixelsAfter, 0);
    assert.doesNotMatch(JSON.stringify(r.remaining), /The page: |\.live/);
  });
});
