import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, type IterationRecord } from "../src/history.js";
import { buildHtml, describeFinding, friendlyTag, nextSteps, summarize, verdictLine, type ReportMeta } from "../src/report.js";
import type { CompareResult, Finding } from "../src/types.js";

const finding = (over: Partial<Finding> = {}): Finding => ({
  key: "k",
  category: "spacing",
  severity: "high",
  confidence: "high",
  basis: "measured",
  element: "div.card",
  property: "padding-left",
  expected: "padding 24px",
  actual: "padding 8px",
  suggestion: "Set padding-left: 24px",
  region: { x: 10, y: 10, width: 50, height: 20 },
  ...over,
});

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");

const resultWith = (findings: Finding[], over: Partial<CompareResult> = {}): CompareResult => ({
  canvas: { width: 200, height: 100 },
  referenceSize: { width: 200, height: 100 },
  currentSize: { width: 200, height: 100 },
  diffPixels: 10,
  totalPixels: 20000,
  matchRatio: 0.9995,
  regions: [],
  findings,
  domAnalysis: true,
  warnings: [],
  diffPng: png,
  referencePng: png,
  currentPng: png,
  ...over,
});

const meta: ReportMeta = { referenceName: "ref.png", currentSource: "http://localhost/", generatedAt: "2026-01-01", threshold: 0.1 };

test("verdictLine counts big, medium and small findings", () => {
  const r = resultWith([
    finding(),
    finding({ severity: "high" }),
    finding({ severity: "medium" }),
    ...Array.from({ length: 5 }, () => finding({ severity: "low" })),
  ]);
  assert.equal(verdictLine(r), "3 things to fix (2 big, 1 medium), 5 small ones you can ignore");
  assert.equal(verdictLine(resultWith([finding()])), "1 thing to fix (1 big)");
  assert.match(verdictLine(resultWith([finding({ severity: "low" })])), /^Nothing big to fix, 1 small one you can ignore/);
  assert.match(verdictLine(resultWith([])), /^No differences found/);
});

test("summarize starts with the verdict and demotes the pixel match to a footnote", () => {
  const text = summarize(resultWith([finding()]));
  const lines = text.split("\n");
  assert.equal(lines[0], "1 thing to fix (1 big)");
  assert.match(text, /Findings: 1/);
  assert.match(lines[lines.length - 1], /^\(Footnote: pixel match 99\.95%/);
  assert.ok(!lines[0].includes("Pixel match"));
  assert.match(text, /Next steps:\n {2}- Fix item 1 first\./);
});

test("describeFinding is a plain sentence with the raw selector in parentheses", () => {
  assert.equal(
    describeFinding(finding()),
    "The padding left is off (div.card): the design has padding 24px; your page has padding 8px",
  );
  assert.match(describeFinding(finding({ category: "color", property: "background-color" })), /^The background colour is different \(div\.card\)/);
  assert.match(describeFinding(finding({ category: "missing-element", expected: "A button here" })), /^Something from the design is missing \(div\.card\)\. A button here/);
  // Unknown category falls back to the old technical format.
  const odd = describeFinding(finding({ category: "made-up" as never }));
  assert.equal(odd, "made-up div.card padding-left: expected padding 24px; actual padding 8px");
});

test("friendlyTag maps severity and flags rough guesses", () => {
  assert.equal(friendlyTag(finding()), "Big difference");
  assert.equal(friendlyTag(finding({ severity: "medium" })), "Noticeable");
  assert.equal(friendlyTag(finding({ severity: "low" })), "Minor");
  assert.equal(
    friendlyTag(finding({ severity: "medium", basis: "estimated", confidence: "low" })),
    "Noticeable (rough guess, check by eye)",
  );
  assert.equal(friendlyTag(finding({ basis: "estimated", confidence: "high" })), "Big difference");
});

const rec = (iteration: number, high: number, medium: number, low: number, matchRatio: number): IterationRecord => ({
  iteration,
  at: "x",
  matchRatio,
  counts: { high, medium, low },
  score: high * 9 + medium * 3 + low,
  keys: [],
});

test("round line and next steps follow the loop state", () => {
  const r = resultWith([finding()]);
  const stalled = evaluate([rec(1, 1, 0, 0, 0.9), rec(2, 1, 0, 0, 0.9), rec(3, 1, 0, 0, 0.9)], 6);
  assert.equal(stalled.status, "stalled");
  assert.match(summarize(r, stalled), /Round 3 of 6: no progress, stopping\./);
  assert.match(nextSteps(r, stalled).join("\n"), /Stop here/);

  const regressed = evaluate([rec(1, 1, 0, 0, 0.95), rec(2, 2, 0, 0, 0.94)], 6);
  assert.match(nextSteps(r, regressed)[0], /Undo the last change/);

  const steps = nextSteps(resultWith([finding({ basis: "estimated", confidence: "low" })]));
  assert.ok(steps.length >= 2 && steps.length <= 4);
  assert.match(steps.join("\n"), /rough guess/);
});

test("warnings sit in a Check first block above the findings", () => {
  const text = summarize(resultWith([finding()], { warnings: ["Reference looks like a 2x export"] }));
  assert.ok(text.indexOf("Check first:") < text.indexOf("Findings: 1"));
  assert.match(text, /- Reference looks like a 2x export/);
});

test("split verdict reason does not claim 'no new high' when a high finding was added", () => {
  // 3 medium (severe score 9) -> 1 high (severe score 9) with a rising pixel match and more low findings.
  const p = evaluate([rec(1, 0, 3, 0, 0.9), rec(2, 1, 0, 2, 0.95)], 6);
  assert.equal(p.status, "improved");
  assert.doesNotMatch(p.reason, /No new high or medium finding/);
  assert.match(p.reason, /high 0 -> 1/);
  // Plain split: only low grew, so the old claim is true.
  const q = evaluate([rec(1, 0, 1, 1, 0.9), rec(2, 0, 1, 4, 0.95)], 6);
  assert.match(q.reason, /No new high or medium finding/);
});

test("HTML report has the verdict as title and h2, grouped cards and linked regions", () => {
  const html = buildHtml(resultWith([finding(), finding({ element: "p.lead", severity: "low" })]), meta);
  assert.match(html, /<title>Design Inspector: 1 thing to fix \(1 big\), 1 small one you can ignore<\/title>/);
  assert.match(html, /<h2>1 thing to fix \(1 big\), 1 small one you can ignore<\/h2>/);
  assert.match(html, /<a class="box high" href="#f1"/);
  assert.match(html, /<li id="f2" class="item">/);
  assert.equal((html.match(/<section class="card">/g) ?? []).length, 2);
  assert.match(html, /What to do next/);
});
