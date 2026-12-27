// Sentences and boxes of the report pages: what a comparison did not look at, two counts of one run,
// a cause that stands before its reason, a box with one picture, and a saved look that is no pass.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { resultPage, type PageContent } from "../src/checks/result-page.js";
import { runCheck } from "../src/checks/run.js";
import * as front from "../src/front/auto.js";
import { saveRecipe } from "../src/front/recipe.js";
import { sayCause } from "../src/scene/index.js";

const dirs: string[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});
const folder = async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-r16-"));
  dirs.push(dir);
  return dir;
};

describe("a comparison with a design on its report page", () => {
  test("names the part of the page under the picture, and only when there is one", () => {
    assert.deepEqual(front.comparisonSkipped({ canvas: { height: 800 }, belowPx: 880 }, true), ["the page below 800 px", "other window widths"]);
    assert.deepEqual(front.comparisonSkipped({ canvas: { height: 800 } }, true), ["other window widths"]);
    assert.deepEqual(front.comparisonSkipped({ canvas: { height: 800 } }, false), ["other window widths", "elements and CSS: a screenshot has none"]);
  });
  test("says why the full report counts more", () => {
    const full = "The full comparison, with pictures, is in check/report.html.";
    assert.equal(front.reportSentence(5, 3), `${full} It lists each place on its own, so it has 5 entries for these 3 differences.`);
    assert.equal(front.reportSentence(19, 1), `${full} It lists each place on its own, so it has 19 entries for this one difference.`);
    assert.equal(front.reportSentence(3, 3), full);
    assert.equal(front.reportSentence(0, 0), full);
  });
});

test("a cause without a full stop gets one, and one with it keeps its own", () => {
  const cause = { basis: "measured" as const, because: "The reference has it." };
  assert.equal(sayCause({ ...cause, what: "A cut is missing" }), "A cut is missing. Measured: The reference has it.");
  for (const what of ["It starts late.", "Is it late?", "これは遅い。"]) assert.ok(sayCause({ ...cause, what }).startsWith(`${what} Measured: `), what);
});

test("a box with one picture has no button, and one with two keeps them", async () => {
  const dir = await folder();
  await mkdir(join(dir, "evidence"));
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  for (const id of ["one", "two"]) await writeFile(join(dir, "evidence", `${id}.png`), png);
  const page: PageContent = { title: "t", verdict: "pass", headline: "h", rows: [], evidence: [], notes: [], details: {}, films: [{ title: "Key <frames>", frames: [{ evidence: "one", label: "f1 <0:00>" }] }] };
  const single = await resultPage(dir, page);
  assert.doesNotMatch(single, /type="radio"|<label|class="reel"/);
  assert.match(single, /<legend>Key &lt;frames&gt;<\/legend>\n<p>f1 &lt;0:00&gt;<\/p>\n<img [^>]*alt="Key &lt;frames&gt;: f1 &lt;0:00&gt;"/);
  const two = await resultPage(dir, { ...page, films: [{ title: "x", frames: [{ evidence: "one", label: "a" }, { evidence: "two", label: "b" }] }] });
  assert.equal(two.match(/type="radio"/g)?.length, 2);
  assert.match(two, /<div class="reel"><img class="r0"[^>]*><img class="r1"/);
});

test("a saved look at widths that is no pass says why", async () => {
  const dir = await folder();
  await mkdir(join(dir, "design-checks"));
  await writeFile(join(dir, "page.html"), '<!doctype html><div id="card">Title</div>');
  await writeFile(join(dir, "design-checks", "card.json"), JSON.stringify({ version: 1, component: "card", url: "page.html", target: "#card", viewport: { width: 800, height: 400 }, play: { states: { open: [{ op: "click", target: "#card" }] } } }));
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true };
  await saveRecipe(ctx, { schemaVersion: 1, name: "sweep", targetKey: "card", task: "check", sweep: true, viewports: [{ width: 700, height: 800 }, { width: 701, height: 800 }] });
  const r = await runCheck(ctx, "auto", { recipe: "sweep" });
  assert.equal(r.verdict, "unknown");
  assert.match(r.headline, /This is not a pass: the part file asks for more than window widths\.$/);
  assert.match(await readFile(join(ctx.outDir, r.page), "utf8"), /This is not a pass/);
});
