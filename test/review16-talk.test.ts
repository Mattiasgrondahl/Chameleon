// The short sentences for the person: numbers that fit the list, nothing meant for the assistant, whole English sentences.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compactResult, groupFindings, plainProblem } from "../src/compact.js";
import { buildHtml, summarize } from "../src/report.js";
import type { Finding } from "../src/types.js";

const finding = (element: string, severity = "high", property = "padding-left") => ({
  key: `spacing|${element}|${property}`, category: "spacing" as const, property, severity: severity as "high", confidence: "high" as const, basis: "estimated" as const,
  element, expected: `${property} ≈ 24px`, actual: `${property} 16px`, suggestion: `Set ${property} of ${element} to 24px.`,
});
const png = Buffer.from("x");
const result = {
  findings: [finding("div.card"), finding("aside.panel"), finding("footer.foot"), finding("h1.title", "medium", "margin-top")],
  warnings: [], regions: [], matchRatio: 0.9, diffPixels: 1, totalPixels: 10, domAnalysis: true,
  canvas: { width: 10, height: 10 }, referenceSize: { width: 10, height: 10 }, currentSize: { width: 10, height: 10 },
  referencePng: png, currentPng: png, diffPng: png,
};
const progress = { matchRatio: 0.9, iteration: 1, maxIterations: 6, status: "first-run" as const, shouldContinue: true, reason: "x", resolved: [], introduced: [] };

test("nextStep numbers only lines that the problem list has", () => {
  const user = (compactResult(result, progress, { maxFindings: 10, paths: { html: "r.html", json: "r.json" } }).json as { forUser: { problems: string[]; nextStep: string } }).forUser;
  assert.equal(user.problems.length, 2);
  assert.equal(user.nextStep, "Fix items 1, 2 first.");
});

test("a person is not told to tell the user, nor to look above for pictures that are below", () => {
  const over = { ...progress, iteration: 6, status: "limit-reached" as const, shouldContinue: false };
  assert.doesNotMatch(summarize(result, over), /tell the user/i);
  assert.doesNotMatch(buildHtml(result, { referenceName: "a.png", currentSource: "b", generatedAt: "2026-01-01T00:00:00Z", threshold: 0.1 }, over), /images above/);
});

test("a missing block, a shift and a corner are told in whole sentences, and one missing part of every card once", () => {
  const missing = (i: number, width: number): Finding => ({
    key: `missing-element|div.card:nth-of-type(${i})|`, category: "missing-element", severity: "medium", confidence: "medium", basis: "estimated",
    element: `div.card:nth-of-type(${i})`, region: { x: 40 * i, y: 10, width, height: 18 },
    expected: `A ${width}x18px block at (${40 * i}, 10) in the design`, actual: `Empty area inside div.card:nth-of-type(${i})`, suggestion: "Add the element shown in the reference.",
  });
  const groups = groupFindings([missing(1, 60), missing(2, 74), missing(3, 52)]);
  assert.equal(groups.length, 1);
  const line = plainProblem(groups[0].group, missing(1, 60));
  assert.match(line, /A 60x18px block at \(40, 10\)/);
  assert.match(line, /in 3 places/);
  const alone = (f: Omit<Finding, "key" | "severity" | "confidence" | "basis" | "suggestion">): string => {
    const one: Finding = { key: "k", severity: "low", confidence: "medium", basis: "estimated", suggestion: "", ...f };
    return plainProblem(groupFindings([one])[0].group, one);
  };
  assert.match(alone({ category: "position", element: "p", expected: "the same content about 1px right away", actual: "a shift of 1px right (nothing is missing or extra)" }), /shifted by about 1px right/);
  assert.doesNotMatch(alone({ category: "border-radius", property: "border-radius", element: "a.tag", expected: "a different border-radius", actual: "border-radius 0px" }), /has a different/);
});
