// A design file that would mislead (wrong scale, transparent, print colours, blank, a browser bar, a
// cut-out) is named, the page below the screen is said to be unchecked, and a cancelled call stops.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { compactResult } from "../src/compact.js";
import type { RawImage } from "../src/compare.js";
import type { Progress } from "../src/history.js";
import { barAboveFinding, captureOptionsFrom, designFileWarnings, fontScale, retinaReferenceWarning, runInspection } from "../src/inspect.js";
import { buildHtml, nextSteps, summarize, verdictLine } from "../src/report.js";
import type { CompareResult, Finding } from "../src/types.js";

const finding = (over: Partial<Finding> = {}): Finding => ({
  key: "k",
  category: "color",
  severity: "high",
  confidence: "high",
  basis: "estimated",
  element: "li:nth-of-type(1)",
  property: "color",
  expected: "text color ≈ #000000",
  actual: "color #ff0000",
  suggestion: "Set color of li:nth-of-type(1) to #000000.",
  region: { x: 0, y: 0, width: 10, height: 10 },
  ...over,
});
const png = Buffer.alloc(0);
const result = (findings: Finding[], over: Partial<CompareResult> = {}): CompareResult => ({
  canvas: { width: 1280, height: 800 },
  referenceSize: { width: 1280, height: 800 },
  currentSize: { width: 1280, height: 800 },
  diffPixels: 1,
  totalPixels: 100,
  matchRatio: 0.9,
  regions: [],
  findings,
  domAnalysis: true,
  warnings: [],
  diffPng: png,
  referencePng: png,
  currentPng: png,
  ...over,
});
/** White, with a dark block over the rows from `top` to `bottom`. */
function picture(width: number, height: number, top = 0, bottom = 0): RawImage {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = top; y < bottom; y++) data.fill(40, y * width * 4 + 40, y * width * 4 + 120);
  return { data, width, height };
}
const codes = (design: RawImage, findings: Finding[], o: Parameters<typeof designFileWarnings>[3] = {}, page = picture(400, 300, 100, 200)) =>
  designFileWarnings(design, page, findings, o).map((w) => w.code);

test("1.5x and 4x are named only when both sides agree with the factor", () => {
  const heights = (reference: number, page: number) => ({ reference, page });
  assert.match(retinaReferenceWarning(1500, 1000, heights(1050, 700))!, /1\.5x export/);
  assert.match(retinaReferenceWarning(4000, 1000, heights(2800, 700))!, /4x export/);
  assert.equal(retinaReferenceWarning(1500, 1000, heights(700, 700)), undefined);
  assert.equal(retinaReferenceWarning(1500, 1000), undefined);
});

test("fonts all larger by one factor mark an export; one rule on several elements does not", () => {
  const font = (design: number, page: number) => finding({ category: "typography", property: "font-size", expected: `font-size ≈ ${design}px (text matches the reference at 1.5x)`, actual: `font-size ${page}px` });
  assert.equal(fontScale([font(30, 20), font(48, 32)]), 1.5);
  assert.equal(fontScale([font(30, 20), font(30, 20)]), undefined);
  assert.equal(fontScale([font(30, 20), font(40, 32)]), undefined);
  assert.equal(fontScale([font(21, 20), font(33, 32)]), undefined);
  assert.equal(fontScale([]), undefined);
});

test("a transparent, print-colour, blank or cut-out design is named, and only with findings", () => {
  const design = picture(400, 300, 100, 200);
  assert.deepEqual(codes(design, [finding()]), []);
  assert.deepEqual(codes({ ...design, clear: 0.8 }, [finding()]), ["clear-reference"]);
  assert.deepEqual(codes({ ...design, clear: 0.8, cmyk: true }, []), []);
  assert.deepEqual(codes(picture(400, 300), [finding()]), ["empty-reference"]);
  assert.deepEqual(codes({ ...picture(400, 300), clear: 1 }, [finding()]), ["empty-reference"]);
  assert.deepEqual(codes(picture(400, 300), [finding()], {}, picture(400, 300)), []);
  assert.deepEqual(codes(picture(300, 200, 10, 90), [finding()], { url: true }), ["partial-reference"]);
  assert.deepEqual(codes(picture(300, 200, 10, 90), [finding()], { url: true, width: 300 }), []);
  const found = [finding(), finding({ category: "spacing", property: "padding" })];
  assert.deepEqual(codes({ ...design, cmyk: true }, found), ["cmyk-reference"]);
  assert.deepEqual(found.map((f) => `${f.severity}/${f.confidence}`), ["low/low", "high/high"]);
});

test("space above the first element is a bar only where the design has something drawn there", () => {
  const elements = [{ selector: "header", box: { x: 0, y: 0, width: 400, height: 60 } }];
  const space = () => finding({ category: "spacing", property: "margin-top", element: "header", expected: "80px more space before header", actual: "space before it as on the page" });
  assert.equal(barAboveFinding(picture(400, 300, 10, 60), [space()], elements)?.height, 80);
  // A real missing margin is blank and stays as big as it was.
  const blank = space();
  assert.deepEqual(codes(picture(400, 300, 100, 200), [blank], { elements }), []);
  assert.equal(blank.severity, "high");
  const bar = space();
  assert.deepEqual(codes(picture(400, 300, 10, 60), [bar], { elements }), ["bar-on-design"]);
  assert.equal(bar.severity, "medium");
});

test("a doubtful design file holds back 'fix these', without hiding the way on", () => {
  const doubt = result([finding()], { warningCodes: ["retina-reference"] });
  assert.match(nextSteps(doubt)[0], /^Change nothing yet: .*If they do not apply to it, fix item 1\.$/);
  assert.equal(nextSteps(result([finding()]))[0], "Fix item 1 first.");
  assert.match(nextSteps(result([finding()], { warningCodes: ["cmyk-reference"] }))[0], /^Fix item 1/);
  assert.match(verdictLine(result([finding({ severity: "low" })], { warningCodes: ["cmyk-reference"] })), /read the warnings first/);
});

test("the report says the page below the screen was not compared", () => {
  const r = result([finding()], { belowPx: 900 });
  const meta = { referenceName: "a.png", currentSource: "b", generatedAt: "", threshold: 0.1 };
  const note = /Only the first 800 px of the page were compared\. The page goes on below\./;
  const progress: Progress = { iteration: 1, maxIterations: 6, status: "first-run", shouldContinue: true, reason: "r", resolved: [], introduced: [], matchRatio: 0.9 };
  for (const text of [buildHtml(r, meta), summarize(r), compactResult(r, progress, { maxFindings: 5, paths: { html: "h", json: "j" } }).text]) assert.match(text, note);
  assert.doesNotMatch(buildHtml(result([finding()]), meta), note);
});

test("one problem on many elements is one card, with every number still a target", () => {
  // Estimates of one colour differ by a few units from row to row.
  const rows = [1, 2, 3].map((i) => finding({ element: `li:nth-of-type(${i})`, expected: `text color ≈ #00000${i}`, suggestion: `Set color of li:nth-of-type(${i}) to #00000${i}.` }));
  const html = buildHtml(result([...rows, finding({ element: "h1", expected: "text color ≈ #808080" })]), { referenceName: "a", currentSource: "b", generatedAt: "", threshold: 0.1 });
  assert.equal(html.match(/<section class="card">/g)?.length, 2);
  assert.match(html, /<h3>3 places<\/h3>/);
  assert.equal(html.match(/class="fix"/g)?.length, 2);
  for (const n of [1, 2, 3, 4]) assert.equal(html.split(`id="f${n}"`).length, 2);
});

test("a blank design is named in a whole inspection, and a cancelled one writes no report", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "di-wrong-design-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  const save = async (name: string, img: RawImage) => {
    await writeFile(join(dir, name), await sharp(img.data, { raw: { width: img.width, height: img.height, channels: 4 } }).png().toBuffer());
    return name;
  };
  const blank = await save("blank.png", picture(400, 300));
  const page = await save("page.png", picture(400, 300, 100, 200));
  const { warningCodes, result: r } = await runInspection({ reference: blank, current: page, baseDir: dir, outDir: "out" });
  assert.deepEqual(warningCodes, ["empty-reference"]);
  assert.match(r.warnings[0], /one flat colour/);
  const stop = new AbortController();
  stop.abort();
  assert.equal(captureOptionsFrom({ signal: stop.signal }).signal, stop.signal);
  await assert.rejects(runInspection({ reference: blank, current: page, baseDir: dir, outDir: "stopped", signal: stop.signal }), /cancelled/);
  assert.equal(existsSync(join(dir, "stopped", "report.json")), false);
});
