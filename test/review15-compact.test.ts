// What the compact result says to the agent and the person: advice not repeated, bare tag selectors
// kept out of ordinary words, one finding for a wrong-scale design, plain sentences without selectors.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compactResult, groupFindings, plainProblem, plainProblemsOf } from "../src/compact.js";
import type { Progress } from "../src/history.js";
import { RETINA_REFERENCE_CODE } from "../src/inspect.js";
import type { CompareResult, Finding } from "../src/types.js";

const png = Buffer.alloc(0);
const finding = (over: Partial<Finding> = {}): Finding => ({
  key: "k",
  category: "spacing",
  severity: "high",
  confidence: "high",
  basis: "estimated",
  element: "div.card",
  property: "padding",
  expected: "padding left ≈ 20px",
  actual: "padding left 10px",
  suggestion: "Adjust padding of div.card: left ≈ 20px.",
  region: { x: 0, y: 0, width: 10, height: 10 },
  ...over,
});
const result = (findings: Finding[], over: Partial<CompareResult> = {}): CompareResult => ({
  canvas: { width: 1280, height: 800 },
  referenceSize: { width: 1280, height: 800 },
  currentSize: { width: 1280, height: 800 },
  diffPixels: 0,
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
const progress = (over: Partial<Progress> = {}): Progress => ({
  iteration: 1,
  maxIterations: 6,
  status: "first-run",
  shouldContinue: true,
  reason: "r",
  resolved: [],
  introduced: [],
  matchRatio: 0.9,
  ...over,
});
const paths = { html: "/p/report.html", json: "/p/report.json" };
type Out = {
  forUser: { problems?: string[]; nextStep: string };
  findings: { fix?: string; category: string; expected: string }[];
  more?: string;
  warnings?: string[];
  counts: { findings: number; problems: number };
};
const run = (r: CompareResult, p = progress()) => {
  const out = compactResult(r, p, { maxFindings: 10, paths });
  return { text: out.text, json: out.json as Out };
};
const problems = (findings: Finding[]) => plainProblemsOf(groupFindings(findings));
const sentence = (f: Finding) => plainProblem(groupFindings([f])[0].group, f);

test("a side effect says what to fix first, not what to do if it stays", () => {
  const side = finding({
    element: "p.note",
    category: "position",
    property: undefined,
    severity: "low",
    suggestion:
      "Probably a side effect of the spacing finding on div.grid:nth-of-type(2). Fix that first, then re-inspect. If it remains: Move p.note 24px down (check its margin).",
  });
  const { json } = run(result([side]));
  assert.equal(json.findings[0].fix, "Probably a side effect of the spacing finding on div.grid:nth-of-type(2); fix that first.");
});

test("a bare tag selector is never replaced inside words or other selectors", () => {
  for (const tag of ["a", "p"]) {
    const [g] = groupFindings([
      finding({
        element: tag,
        suggestion: `Probably a side effect of the spacing finding on ${tag}:nth-of-type(2). Fix that first, then re-inspect. If it remains: Change the rows in main > ${tag}.`,
      }),
    ]);
    assert.equal(g.group.fix, `Probably a side effect of the spacing finding on ${tag}:nth-of-type(2). Fix that first, then re-inspect. If it remains: Change the rows in main > ${tag}.`);
  }
  const fix = (suggestion: string) => groupFindings([finding({ element: "a", suggestion })])[0].group.fix;
  assert.equal(fix("Cosmetic: a line-height with a fraction of a pixel at or above a."), "Cosmetic: a line-height with a fraction of a pixel at or above it.");
  assert.equal(fix("Move a 24px down."), "Move it 24px down.");
  assert.equal(fix("Set font-size of a to about 20px."), "Set font-size of it to about 20px.");
  assert.equal(fix("Make a about 10px wider."), "Make it about 10px wider.");
  // A longer selector that ends in the element's own is another element.
  const [img] = groupFindings([finding({ element: "img.ph", suggestion: "Compare the img in div.card > img.ph, then img.ph." })]);
  assert.match(img.group.fix, /div\.card > img\.ph, then/);
});

test("a 2x design image gives the one finding that is real and says to pass referenceScale", () => {
  const size = finding({ category: "size-mismatch", element: undefined, property: undefined, expected: "2560x1600px", actual: "1280x800px", suggestion: "Screenshot sizes differ." });
  const gone = [1, 2, 3].map((i) =>
    finding({ category: "missing-element", property: undefined, element: `div.m${i}`, expected: "An item of about 52x23px", actual: "Nothing there", suggestion: "Add the element." }),
  );
  const wide = { referenceSize: { width: 2560, height: 1600 }, warnings: ["retina"], warningCodes: [RETINA_REFERENCE_CODE] };
  const { text, json } = run(result([...gone, size], wide));
  assert.deepEqual(json.findings.map((f) => f.category), ["size-mismatch"]);
  assert.doesNotMatch(text, /things? to fix/);
  assert.match(text, /2x export.*referenceScale 2/);
  assert.equal(json.forUser.nextStep, "Export the design at 1x, or pass referenceScale 2, then inspect with reset: true.");
  assert.equal(json.forUser.problems?.length, 1);
  assert.deepEqual(json.warnings, ["retina"]);
  assert.equal(json.counts.findings, 4);
  assert.match(json.more ?? "", /^3 more: get_findings offset \d/);
  // The warning that goes by the width alone may be wrong: nothing is held back then.
  const maybe = run(result([...gone, size], { warnings: ["may be"], warningCodes: [RETINA_REFERENCE_CODE] }));
  assert.equal(maybe.json.findings.length, 4);
  assert.match(maybe.text, /4 things to fix/);
});

test("the person is told the big problems; the small ones only when there is nothing else", () => {
  const low = (i: number) => finding({ element: `p.l${i}`, severity: "low", property: "margin-top", expected: `margin top ≈ ${i}px`, actual: "margin top 0px" });
  assert.equal(problems([finding(), low(1), low(2)]).length, 1);
  assert.equal(problems([low(1), low(2)]).length, 2);
});

test("problems that read the same are said once, with their places added up", () => {
  const same = (el: string) => finding({ element: el });
  const other = finding({ element: "h2", property: "margin-top", expected: "margin top ≈ 8px", actual: "margin top 0px" });
  const lines = problems([same("div.a:nth-of-type(1)"), same("div.a:nth-of-type(2)"), same("section.b"), other]);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /\[in 3 places\]$/);
  assert.doesNotMatch(lines[1], /places/);
  // Merged before the cut to five lines, so copies do not push another problem out.
  const many = [1, 2, 3, 4, 5].map((i) => same(`div.c${i}`));
  assert.equal(plainProblemsOf(groupFindings([...many, other])).length, 2);
});

test("descriptions are not put into 'design X, page Y', and no selector reaches the person", () => {
  const sel = "div.card:nth-of-type(1) > img.ph";
  const space = finding({ property: "margin-top", element: sel, expected: `13px more space before ${sel}`, actual: "space before it as on the page" });
  assert.equal(sentence(space), "The margin top is off: the design has 13px more space before one item");
  const tall = finding({ category: "size", property: "height", element: sel, expected: `${sel} about 30px taller`, actual: "height 130px" });
  assert.equal(sentence(tall), "The height is wrong: the design has it about 30px taller");
  const rows = finding({ property: "row-spacing", element: "ul", expected: "each row of div.t:nth-of-type(3) > ul about 8px taller", actual: "row offsets grow by 8px per row" });
  assert.equal(sentence(rows), "The row spacing is off: the design has each row about 8px taller");
  const corner = finding({ category: "border-radius", property: "border-radius", expected: "Corner shape as in the reference (a different border-radius)", actual: "border-radius 999px; the corner pixels differ" });
  assert.equal(sentence(corner), "The corner rounding is different");
  const off = finding({ category: "position", property: undefined, expected: "Content in this region where the reference has it (about 1px away)", actual: "The pixels here match the reference moved by 1px: ..." });
  assert.match(sentence(off), /^This is shifted by about 1px/);
  const missing = finding({ category: "missing-element", property: undefined, element: "div.card", expected: `An item of about 52x23px before ${sel} (reference shows it at (40, 66), 52x23px)`, actual: "Missing" });
  assert.match(sentence(missing), /An item of about 52x23px \(reference shows it at \(40, 66\), 52x23px\)/);
  const lacking = (expected: string) => sentence(finding({ category: "missing-element", property: undefined, element: "ul", expected, actual: "Nothing there" }));
  assert.match(lacking(`An element of about 10x10px between ${sel} and li:nth-of-type(2)`), /10x10px between two items( |$)/);
  // Names in any language, escaped names and "> *" go as a whole, with no rest left behind.
  for (const other of ["div.карточка", "div#größe", "div.md\\:flex", "ul > *"])
    assert.match(lacking(`An item of about 5x5px before ${other} (reference shows it at (1, 2), 5x5px)`), /5x5px \(reference shows/, other);
});

test("plain words and quoted page text are not taken for selectors", () => {
  const said = (actual: string) => sentence(finding({ category: "content", property: undefined, element: "div.x", expected: "e", actual }));
  assert.match(said('"Terms of a.b before div.c" was not found'), /"Terms of a\.b before div\.c" was not found/);
  assert.match(said("An offset of a pixel, of about 2px, from before"), /of a pixel, of about 2px, from before/);
  assert.match(said("A border of #336699"), /of #336699/);
});

test("values still read 'design X, page Y'", () => {
  assert.match(sentence(finding()), /design padding left ≈ 20px, page padding left 10px/);
  const size = finding({ category: "size-mismatch", element: undefined, property: undefined, basis: "measured", expected: "1280x900px", actual: "1280x800px" });
  assert.match(sentence(size), /design 1280x900px, page 1280x800px$/);
  const moved = finding({ category: "position", property: undefined, expected: "top-left ≈ (24, 235)", actual: "top-left (24, 219)" });
  assert.match(sentence(moved), /design top-left ≈ \(24, 235\), page \(24, 219\)/);
});

test("a height difference beside other problems is not one more thing to fix", () => {
  const height = finding({ category: "size-mismatch", element: undefined, property: undefined, basis: "measured", expected: "1280x900px", actual: "1280x800px", suggestion: "Screenshot sizes differ." });
  const big = finding();
  const medium = finding({ element: "h2", severity: "medium", property: "margin-top", expected: "margin top ≈ 8px", actual: "margin top 0px" });
  const { text, json } = run(result([height, big, medium]));
  assert.match(text, /^2 things to fix \(1 big, 1 medium\)\./);
  assert.match(json.forUser.nextStep, /items 1, 2 first/);
  assert.equal(json.findings.at(-1)?.category, "size-mismatch", "still sent, after the ones to fix");
  assert.equal(json.forUser.problems?.length, 2);
  // Alone, or with small ones only, it counts; so does a difference in width.
  assert.match(run(result([height])).text, /^1 thing to fix/);
  assert.match(run(result([height, finding({ severity: "low" })])).text, /^1 thing to fix.*1 small one/);
  assert.match(run(result([{ ...height, expected: "1300x800px" }, big])).text, /^2 things to fix/);
});

test("past the loop limit the round stays at the last one", () => {
  const { text } = run(result([finding()]), progress({ iteration: 5, maxIterations: 3, status: "limit-reached", shouldContinue: false }));
  assert.match(text, /Round 3\/3: limit-reached, stop\./);
});

test("empty and very long input", () => {
  assert.deepEqual(problems([]), []);
  const long = "div" + ".x".repeat(20_000);
  const start = Date.now();
  sentence(finding({ category: "content", property: undefined, element: "p", expected: "e", actual: `Empty area inside ${long} ${"of a ".repeat(20_000)}` }));
  assert.ok(Date.now() - start < 5000, "no runaway matching");
});
