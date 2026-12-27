// The compact MCP result: grouping that never merges unrelated elements, shared rules only when
// they cover every matching element, follow-ups that send only what changed, and size budgets.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compactResult, groupFindings, groupKey, selectorTotals, sharedRule } from "../src/compact.js";
import { evaluate, recordFor, type IterationRecord, type Progress } from "../src/history.js";
import type { CompareResult, Finding } from "../src/types.js";

const png = Buffer.alloc(0);
const finding = (over: Partial<Finding> = {}): Finding => ({
  key: "k",
  category: "spacing",
  severity: "high",
  confidence: "high",
  basis: "estimated",
  element: "div.card:nth-of-type(1)",
  property: "padding",
  expected: "padding left ≈ 20px",
  actual: "padding left 10px",
  suggestion: "Adjust padding of div.card:nth-of-type(1): left ≈ 20px.",
  region: { x: 0, y: 0, width: 10, height: 10 },
  ...over,
});
const result = (findings: Finding[], over: Partial<CompareResult> = {}): CompareResult => ({
  canvas: { width: 10, height: 10 },
  referenceSize: { width: 10, height: 10 },
  currentSize: { width: 10, height: 10 },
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
const paths = { html: "/p/.design-inspector/report.html", json: "/p/.design-inspector/report.json" };
const card = (i: number, over: Partial<Finding> = {}) =>
  finding({
    element: `div.card:nth-of-type(${i})`,
    suggestion: `Adjust padding of div.card:nth-of-type(${i}): left ≈ 20px.`,
    key: `spacing|div.card:nth-of-type(${i})|padding`,
    ...over,
  });
const missing = (i: number) =>
  finding({
    category: "missing-element",
    property: undefined,
    severity: "medium",
    element: `div.card:nth-of-type(${i}) > p`,
    expected: `An item of about 52x23px (reference shows it at (${i * 40}, 66), 52x23px)`,
    actual: "Missing; the items after it sit 23px higher",
    suggestion: `Add the missing item in div.card:nth-of-type(${i}) > p.`,
    key: `missing|${i}`,
  });

test("sharedRule: only elements that differ by sibling index share a selector", () => {
  assert.equal(sharedRule(["div.c:nth-of-type(1) > span.b", "div.c:nth-of-type(7) > span.b"]), "div.c > span.b");
  assert.equal(sharedRule(["a.link", "article.link"]), undefined, "a.link does not match article.link");
  assert.equal(sharedRule(["main > a.btn.primary", "footer > a.btn"]), undefined, "different elements share no rule");
  assert.equal(sharedRule(["h1", "p"]), undefined);
  assert.equal(sharedRule(["div.card"]), undefined, "one element is not a group");
});

test("two unrelated elements with identical values are two problems", () => {
  const hero = finding({ element: "section.hero", suggestion: "Adjust padding of section.hero: left ≈ 20px.", key: "hero" });
  const groups = groupFindings([card(1), hero]);
  assert.equal(groups.length, 2);
  assert.notEqual(groups[0].group.id, groups[1].group.id, "separate ids, so approving one does not cover the other");
  assert.notEqual(groupKey(card(1)), groupKey(hero));
});

test("a group takes the lowest confidence of its members, and measured only when all are", () => {
  const g = groupFindings([card(1), card(2, { confidence: "low", basis: "measured" })])[0].group;
  assert.equal(g.confidence, "low");
  assert.equal(g.basis, undefined);
});

test("a shared rule is named only for a style problem on every element that matches it", () => {
  const all = groupFindings([1, 2, 3, 4].map((i) => card(i)), { "div.card": 4 })[0].group;
  assert.equal(all.rule, "div.card");
  assert.equal(all.fix, "Adjust padding of div.card: left ≈ 20px.");
  assert.equal(all.of, undefined);
  // 2 of 8 cards: no bulk rule; which ones, and out of how many.
  const some = groupFindings([3, 7].map((i) => card(i)), { "div.card": 8 })[0].group;
  assert.equal(some.rule, undefined);
  assert.equal(some.on, "div.card");
  assert.equal(some.nth, "3,7");
  assert.equal(some.of, 8);
  assert.match(some.fix, /each listed div\.card/);
  // Unknown page totals (pixel-only, truncated snapshot): never a rule.
  assert.equal(groupFindings([1, 2].map((i) => card(i)))[0].group.rule, undefined);
});

test("missing content on some cards is never a bulk rule, and the subset is named compactly", () => {
  // 2 of 8 cards in the token fixture; 43 of 300 in the heavy one.
  const two = groupFindings([missing(2), missing(5)], { "div.card > p": 8 })[0].group;
  assert.equal(two.rule, undefined);
  assert.equal(two.nth, "2,5");
  assert.equal(two.of, 8);
  const idx = Array.from({ length: 43 }, (_, k) => 7 * k + 1);
  const many = groupFindings(idx.map(missing), { "div.card > p": 300 })[0].group;
  assert.equal(many.rule, undefined);
  assert.equal(many.count, 43);
  assert.equal(many.of, 300);
  assert.ok((many.nth ?? "").length < 120, many.nth);
  assert.match(many.nth ?? "", /more$/);
  // Even all of them: a structural problem is fixed per element, not by one rule.
  assert.equal(groupFindings([1, 2].map(missing), { "div.card > p": 2 })[0].group.rule, undefined);
});

test("missing items at different places group; positions with different values do not", () => {
  assert.equal(groupFindings([missing(1), missing(8)]).length, 1);
  const pos = (i: number, y: number) => finding({ category: "position", property: undefined, element: `li:nth-of-type(${i})`, expected: `top-left ≈ (16, ${y})`, actual: "top-left (16, 16)" });
  assert.equal(groupFindings([pos(1, 40), pos(2, 80)]).length, 2);
});

test("ordering: severity, then confidence, then how many elements one fix covers", () => {
  const groups = groupFindings([
    finding({ element: "a", severity: "medium", expected: "1", key: "a" }),
    finding({ element: "b", confidence: "low", expected: "2", key: "b" }),
    ...[1, 2].map((i) => card(i, { expected: "3" })),
    finding({ element: "c", expected: "4", key: "c" }),
  ]);
  assert.deepEqual(
    groups.map((g) => g.group.expected),
    ["3", "4", "2", "1"],
  );
});

test("a new unrelated problem with the same values is a regression, not a stall", () => {
  const before = result([1, 2, 3].map((i) => card(i)));
  const hero = finding({ element: "section.hero", suggestion: "Adjust padding of section.hero: left ≈ 20px.", key: "hero" });
  const after = result([...[1, 2, 3].map((i) => card(i)), hero]);
  const p = evaluate([recordFor(before, 1, ""), recordFor(after, 2, "")], 6);
  assert.equal(p.status, "regressed");
});

test("the loop counts problems, not elements: finding a shared problem on more cards is not a regression", () => {
  const few = result([1, 2, 3].map((i) => card(i)), { matchRatio: 0.9 });
  const many = result([1, 2, 3, 4, 5, 6, 7, 8].map((i) => card(i)), { matchRatio: 0.9 });
  assert.equal(recordFor(few, 1, "").counts.high, 1);
  assert.equal(recordFor(many, 2, "").counts.high, 1);
  const p = evaluate([recordFor(few, 1, ""), recordFor(many, 2, "")], 6);
  assert.notEqual(p.status, "regressed");
});

test("changed text on unrelated elements stays separate problems, so the loop sees a text regression", () => {
  const changed = (element: string, text: string) =>
    finding({
      category: "content",
      property: undefined,
      severity: "medium",
      element,
      expected: "Text as in the reference",
      actual: `"${text}" differs from the reference here (extra, missing or changed characters)`,
      suggestion: `Check the text of ${element}.`,
    });
  assert.equal(groupFindings([changed("h1.title", "Welcome"), changed("button.cta", "Buy")]).length, 2);
  assert.equal(groupFindings([changed("div.card:nth-of-type(1) > p", "A"), changed("div.card:nth-of-type(2) > p", "B")]).length, 1);
  assert.equal(recordFor(result([changed("h1.title", "Welcome")]), 1, "").counts.medium, 1);
  assert.equal(recordFor(result([changed("button.cta", "Buy"), changed("nav > a.link", "Docs")]), 2, "").counts.medium, 2);
});

test("history scored by an older version is a new baseline, never an improvement", () => {
  // Old rounds counted every element: score 18 for the same page that now scores 9.
  const old: IterationRecord = { iteration: 1, at: "", matchRatio: 0.94, counts: { high: 2, medium: 0, low: 0 }, score: 18, keys: ["a", "b"] };
  const same = recordFor(result([card(1, { key: "a" }), card(2, { key: "b" })], { matchRatio: 0.94 }), 2, "");
  assert.equal(same.score, 9);
  const p = evaluate([old, same], 6);
  assert.equal(p.status, "first-run");
  assert.equal(p.iteration, 2, "the round still counts toward the approved limit");
  assert.match(p.reason, /older version/);
  assert.equal(p.previousProblems, undefined);
});

test("nextStep numbers the grouped problems the user sees", () => {
  const r = compactResult(
    result([1, 2, 3].map((i) => card(i)).concat(finding({ category: "color", property: "background-color", element: "a.btn", expected: "background-color ≈ #2563eb", actual: "background-color #dc2626", severity: "medium", key: "c" }))),
    progress(),
    { maxFindings: 10, paths },
  );
  const j = r.json as { forUser: { problems: string[]; nextStep: string } };
  assert.equal(j.forUser.problems.length, 2);
  assert.match(j.forUser.nextStep, /items 1, 2\b/);
  assert.doesNotMatch(j.forUser.nextStep, /\b3\b/);
});

test("a follow-up sends new and changed problems in full and unchanged ones by id", () => {
  const hero = finding({ element: "section.hero", suggestion: "Adjust padding of section.hero: left ≈ 20px.", key: "hero" });
  const r1 = result([card(1), card(2)]);
  const rec1 = recordFor(r1, 1, "");
  const r2 = result([card(1), card(2), hero]);
  const rec2 = recordFor(r2, 2, "");
  const p = evaluate([rec1, rec2], 6);
  const out = compactResult(r2, p, { maxFindings: 5, paths }).json as {
    findings: { id: string; state?: string; element?: string }[];
    unchanged?: string[];
    counts: { unchanged?: number };
  };
  assert.deepEqual(out.findings.map((f) => [f.element, f.state]), [["section.hero", "new"]]);
  assert.equal(out.unchanged?.length, 1);
  assert.equal(out.counts.unchanged, 1);
  // Nothing changed at all: no findings repeated.
  const p3 = evaluate([rec1, recordFor(r1, 2, "")], 6);
  const same = compactResult(r1, p3, { maxFindings: 5, paths }).json as { findings: unknown[]; unchanged?: string[] };
  assert.equal(same.findings.length, 0);
  assert.equal(same.unchanged?.length, 1);
});

test("hundreds of findings stay within the size budget; success and follow-ups are smaller", () => {
  // 300 cards x 3 shared mistakes plus 60 one-off moves: 960 findings.
  const findings: Finding[] = [];
  for (let i = 1; i <= 300; i++) {
    findings.push(card(i));
    findings.push(card(i, { category: "color", property: "background-color", element: `div.card:nth-of-type(${i}) > a.btn`, expected: "background-color ≈ #2563eb", actual: "background-color #dc2626", suggestion: `Set background-color of div.card:nth-of-type(${i}) > a.btn to #2563eb.` }));
    findings.push(card(i, { category: "typography", property: "font-size", element: `div.card:nth-of-type(${i}) > h3`, expected: "font-size ≈ 18px", actual: "font-size 14px", suggestion: `Set font-size of div.card:nth-of-type(${i}) > h3 to about 18px.` }));
  }
  for (let i = 1; i <= 60; i++) findings.push(finding({ category: "position", property: undefined, element: `li:nth-of-type(${i})`, expected: `top-left ≈ (16, ${i * 10})`, actual: "top-left (16, 0)", suggestion: `Move li:nth-of-type(${i}) down.` }));
  const size = (r: { text: string; json: unknown }) => r.text.length + JSON.stringify(r.json).length;
  const first = compactResult(result(findings), progress(), { maxFindings: 10, baseDir: "/p", paths });
  // About 1,300 tokens at 3.5 characters per token.
  assert.ok(size(first) < 4550, `first look ${size(first)} chars`);
  const j = first.json as { counts: { findings: number }; findings: { count?: number }[]; forUser: { reportPath: string } };
  assert.equal(j.counts.findings, 960);
  assert.equal(j.findings[0].count, 300, "the biggest shared problem comes first");
  assert.match(first.text, /^\d+ things? to fix/);
  assert.doesNotMatch(first.text, /^9\d\d /, "the verdict counts problems, not elements");
  assert.equal(j.forUser.reportPath, ".design-inspector/report.html", "paths are relative to the project");
  const rec = recordFor(result(findings), 1, "");
  const again = compactResult(result(findings), evaluate([rec, recordFor(result(findings), 2, "")], 6), { maxFindings: 5, baseDir: "/p", paths });
  assert.ok(size(again) < 1400, `unchanged follow-up ${size(again)} chars`);
  const done = compactResult(result([], { matchRatio: 1 }), progress({ iteration: 3, status: "target-reached", shouldContinue: false }), { maxFindings: 5, baseDir: "/p", paths });
  assert.ok(size(done) < 630, `success ${size(done)} chars`);
});

test("estimates of one colour on sibling elements are one problem that shows their range", () => {
  const colour = (i: number, hex: string) =>
    finding({ category: "color", property: "color", element: `li.row:nth-of-type(${i}) > span`, expected: `text color ≈ ${hex}`, actual: "color #b91c1c", suggestion: `Set color of li.row:nth-of-type(${i}) > span to ${hex}.` });
  const groups = groupFindings([colour(1, "#1f293b"), colour(2, "#1f293d"), colour(3, "#23293f")], { "li.row > span": 3 });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].group.expected, "text color ≈ #1f293b to #23293f");
  // A clearly different design colour stays its own problem; measured colours are never rounded.
  const other = groupFindings([colour(1, "#1f293b"), colour(2, "#9ca3af")]);
  assert.equal(other.length, 2);
  const measured = (hex: string, i: number) => finding({ category: "color", property: "color", element: `p:nth-of-type(${i})`, basis: "measured", expected: `color ${hex}`, actual: "color #000000" });
  assert.equal(groupFindings([measured("#1f293b", 1), measured("#1f293d", 2)]).length, 2);
});

test("the fix text says 'it' instead of repeating the selector, but keeps a child's selector", () => {
  const long = "div.item__x8f3k2-module_item-container_with-a-long-generated-suf…:nth-of-type(9)";
  const [moved] = groupFindings([finding({ category: "position", property: undefined, element: long, suggestion: `Move ${long} 61px down.` })]);
  assert.equal(moved.group.fix, "Move it 61px down.");
  const [side] = groupFindings([
    finding({ category: "visual-difference", property: undefined, element: long, suggestion: `Probably a side effect of the content finding on ${long} > span.label. Fix that first.` }),
  ]);
  assert.match(side.group.fix, / > span\.label/, "the other element is still named");
});

test("only small problems left on a follow-up: counted and one call away, not listed; a first look lists them", () => {
  const low = (i: number) => finding({ severity: "low", element: `a.x:nth-of-type(${i})`, category: "border-radius", property: "border-radius", expected: "x", actual: "y" });
  const lows = [low(1), finding({ severity: "low", element: "p.y", category: "content", property: undefined })];
  const before = recordFor(result([finding()]), 1, "");
  const later = evaluate([before, recordFor(result(lows), 2, "")], 6);
  const r = compactResult(result(lows), later, { maxFindings: 10, paths });
  const j = r.json as { findings: unknown[]; more?: string; forUser: { problems?: string[] } };
  assert.deepEqual(j.findings, []);
  assert.match(j.more ?? "", /^2 small, to look at by eye: get_findings/);
  assert.equal(j.forUser.problems, undefined);
  const firstLook = compactResult(result(lows), progress({ status: "target-reached", shouldContinue: false }), { maxFindings: 10, paths });
  assert.equal((firstLook.json as { findings: unknown[] }).findings.length, 2, "a first look shows the small ones");
});

test("a follow-up reports progress, not the problem list again", () => {
  const f = [finding()];
  const rec = recordFor(result(f), 1, "");
  const again = compactResult(result([...f, finding({ element: "h2.title", property: "font-size", category: "typography", expected: "font-size ≈ 20px", actual: "font-size 16px" })]), evaluate([rec, recordFor(result(f), 2, "")], 6), { maxFindings: 5, paths });
  const j = again.json as { forUser: { problems?: string[] }; findings: { state?: string }[] };
  assert.equal(j.forUser.problems, undefined);
  assert.ok(j.findings.some((x) => x.state === "new"), "the new problem is still sent in full");
});

test("a value naming its own element groups with its siblings and never shows one member's selector as everyone's", () => {
  const gap = (i: number, px: number, x: number) =>
    finding({ property: "margin-top", element: `div.t:nth-of-type(${i}) > div.who`, expected: `${px}px more space before div.t:nth-of-type(${i}) > div.who`, actual: `top-left (${x}, 415)` });
  const groups = groupFindings([gap(1, 16, 109), gap(2, 16, 464), gap(3, 12, 818)]);
  assert.equal(groups.length, 2, "16px twice is one problem, 12px another");
  const two = groups.find((g) => g.members.length === 2)!;
  assert.equal(two.group.expected, "16px more space before it");
  assert.match(two.group.actual, /\(first listed; varies\)$/, "differing coordinates are marked, not hidden");
  assert.doesNotMatch(JSON.stringify(two.group), /nth-of-type\(1\) > div\.who/);
});

test("average colours of pixel-region findings cluster; long class names are cut; a rule replaces on", () => {
  const region = (i: number, hex: string) =>
    finding({ category: "visual-difference", property: undefined, element: `div.logo:nth-of-type(${i})`, expected: "Reference pattern (#e5e8eb on average)", actual: `Pattern differs (${hex})`, suggestion: "Compare." });
  assert.equal(groupFindings([region(1, "#e5e8eb"), region(2, "#e5e7eb")]).length, 1);
  assert.equal(groupFindings([region(1, "#e5e8eb"), region(2, "#202020")]).length, 2);
  const long = "item__x8f3k2-module_item-container_with-a-long-generated-suffix";
  const [one] = groupFindings([finding({ element: `div.${long}:nth-of-type(2)` })]);
  assert.match(one.group.element!, /^div\.item__x8f3k2-module_item-conta…:nth-of-type\(2\)$/, "the first 30 characters of the class");
  const [all] = groupFindings([finding({ element: "div.card:nth-of-type(1)" }), finding({ element: "div.card:nth-of-type(2)" })], { "div.card": 2 });
  assert.equal(all.group.rule, "div.card");
  assert.equal(all.group.on, undefined, "on would repeat the rule");
});

test("a finished loop sends how many problems were fixed, not their ids", () => {
  const rec = recordFor(result([finding(), finding({ element: "h1", property: "font-size", category: "typography" })]), 1, "");
  const done = compactResult(result([], { matchRatio: 1 }), evaluate([rec, recordFor(result([], { matchRatio: 1 }), 2, "")], 6), { maxFindings: 5, paths });
  const p = (done.json as { progress: { fixed?: string[]; fixedCount?: number } }).progress;
  assert.equal(p.fixed, undefined);
  assert.equal(p.fixedCount, 2);
});

test("advice repeated by a later problem points to the first one instead of repeating it", () => {
  const advice = "Compare the computed font-weight and line-height of it with the reference.";
  const text = (el: string, more: boolean) =>
    finding({ category: "content", property: undefined, severity: "medium", element: el, expected: more ? "Text (it has about 40% more ink there: heavier glyphs)" : "Text as in the reference", actual: "renders differently", suggestion: advice.replace("it", el) });
  const r = compactResult(result([text("h1.a", false), text("p.b", true)]), progress(), { maxFindings: 5, paths });
  const fs = (r.json as { findings: { id: string; fix?: string }[] }).findings;
  assert.equal(fs.length, 2, "different ink directions stay separate problems");
  assert.equal(fs[0].fix, advice);
  assert.equal(fs[1].fix, `as ${fs[0].id}`);
});

test("review: no rule when the selector could also match an unaffected element with a shorter generated path", () => {
  const sel = ["section.a:nth-of-type(1) > div.card:nth-of-type(1)", "section.a:nth-of-type(1) > div.card:nth-of-type(2)", "div.card:nth-of-type(3)", "section.b > div.card:nth-of-type(1)", "section.b > div.card:nth-of-type(2)"];
  const totals = selectorTotals(sel);
  const colour = (el: string) => finding({ category: "color", property: "color", basis: "measured", element: el, expected: "color #ff0000", actual: "color #000000", suggestion: `Set color of ${el} to #ff0000.` });
  const [g] = groupFindings([colour(sel[0]), colour(sel[1])], totals);
  assert.equal(g.group.rule, undefined, "section.a > div.card also matches the third card");
  assert.equal(g.group.nth, "1-2");
  // Even with all five affected, the generated paths differ, so no group can show that its
  // selector covers exactly its own elements: no rule (conservative, never too wide).
  const all = groupFindings(sel.map(colour), totals);
  assert.ok(all.every((x) => x.group.rule === undefined), JSON.stringify(all.map((x) => x.group.rule)));
});

test("review: the own-selector replacement keeps longer names and other elements intact", () => {
  const [a] = groupFindings([finding({ category: "color", property: "background-color", element: "a", expected: "background-color ≈ #ff0000", actual: "background-color #000000", suggestion: "Set background-color of a to #ff0000." })]);
  assert.equal(a.group.expected, "background-color ≈ #ff0000");
  const [card] = groupFindings([finding({ category: "size", property: "width", element: "#card", suggestion: "Make #card about 20px wider. #card-list next to it fills the rest." })]);
  assert.equal(card.group.fix, "Make it about 20px wider. #card-list next to it fills the rest.");
  const [pw] = groupFindings([finding({ category: "size", property: "width", element: "x-card >> nth=1", suggestion: "Make x-card >> nth=1 wider. x-card >> nth=12 moved." })]);
  assert.equal(pw.group.fix, "Make it wider. x-card >> nth=12 moved.");
});

test("review: every problem not shown is named in more, with the offset get_findings continues from", () => {
  const many = Array.from({ length: 15 }, (_, i) => finding({ element: `h${i}.x`, property: "font-size", category: "typography", expected: `font-size ${i + 20}px`, actual: "font-size 10px", basis: "measured" }));
  const rec = recordFor(result(many), 1, "");
  const withLow = [...many, finding({ severity: "low", element: "p.small", category: "border-radius", property: "border-radius", expected: "x", actual: "y" })];
  const r = compactResult(result(withLow), evaluate([rec, recordFor(result(withLow), 2, "")], 6), { maxFindings: 5, paths });
  const j = r.json as { unchanged: string[]; findings: unknown[]; more: string; counts: { problems: number } };
  assert.equal(j.unchanged.length, 12);
  assert.match(j.more, /^1 small, to look at by eye: get_findings offset 0; 3 unchanged not listed: offset 13$/);
});

test("review: a colour cluster keeps its id when one of its elements is fixed, whatever the order", () => {
  const est = (i: number, hex: string) =>
    finding({ category: "color", property: "color", element: `ul > li:nth-of-type(${i})`, expected: `text color ≈ ${hex}`, actual: "color #ff0000", suggestion: "" });
  const r1 = groupFindings([est(1, "#000000"), est(2, "#100000"), est(3, "#180000")]);
  const r2 = groupFindings([est(3, "#180000"), est(2, "#100000")]);
  assert.equal(r1.length, 1);
  assert.equal(r2.length, 1);
  assert.equal(r1[0].group.id, r2[0].group.id, "same problem, same id");
  const order = groupFindings([est(3, "#180000"), est(1, "#000000"), est(2, "#100000")]);
  assert.equal(order[0].group.id, r1[0].group.id, "order does not change the id");
});

test("review: Playwright's 0-based nth is shown 1-based; side effects of different causes stay apart; an actual range reaches the plain sentence", () => {
  const t = (n: number) => finding({ element: `x-card >> nth=${n} >> :scope > div.t`, category: "color", property: "color", basis: "measured", expected: "color #ffffff", actual: "color #000000" });
  assert.equal(groupFindings([t(0), t(1)])[0].group.nth, "1-2");
  const side = (cause: string, x: number) =>
    finding({ category: "visual-difference", property: undefined, element: undefined, region: { x, y: 0, width: 10, height: 10 }, expected: "e", actual: "a", suggestion: `Probably a side effect of the size finding on ${cause}. Fix that first.` });
  assert.equal(groupFindings([side("ul > li:nth-of-type(2)", 0), side("ul > li:nth-of-type(7)", 500)]).length, 2);
  const edge = (i: number, hex: string) =>
    finding({ category: "visual-difference", property: undefined, element: `div.e:nth-of-type(${i})`, severity: "medium", expected: "Edges as in the reference", actual: `An edge changed here (${hex} on average)`, suggestion: "Compare." });
  const [g] = groupFindings([edge(1, "#101010"), edge(2, "#202020")]);
  const problems = compactResult(result(g.members), progress(), { maxFindings: 5, paths }).json as { forUser: { problems: string[] } };
  assert.match(problems.forUser.problems[0], /#101010 to #202020/);
});

test("a follow-up leaves out what its own fields say, and keeps what is uncertain", () => {
  const font = finding({ category: "typography", property: "font-size", element: "h2.title", expected: "font-size ≈ 15px (the start of its text matches the reference at 1.27x)", actual: "font-size 12px", suggestion: "Set font-size of h2.title to 15px." });
  const space = finding({ property: "padding", element: "ul.list", expected: "padding bottom ≈ 16px", actual: "padding bottom 6px", suggestion: "Likely padding-bottom: 16px on it: from here on the content sits 10px too high. What comes below moved with it. Not tried yet. The same space can also come from the margin-top of p.note." });
  type Out = { findings: { property?: string; expected: string; fix?: string }[] };
  const now = result([font, space]);
  const first = compactResult(now, progress(), { maxFindings: 5, paths }).json as Out;
  assert.match(first.findings.find((f) => f.property === "font-size")!.expected, /1\.27x/);
  assert.match(first.findings.find((f) => f.property === "padding")!.fix!, /What comes below moved/);
  const later = compactResult(now, evaluate([recordFor(result([card(1)]), 1, ""), recordFor(now, 2, "")], 6), { maxFindings: 5, paths }).json as Out;
  assert.equal(later.findings.find((f) => f.property === "font-size")!.expected, "font-size ≈ 15px");
  const fix = later.findings.find((f) => f.property === "padding")!.fix!;
  assert.doesNotMatch(fix, /What comes below/);
  assert.match(fix, /Not tried yet\. The same space can also come from the margin-top of p\.note/);
});
