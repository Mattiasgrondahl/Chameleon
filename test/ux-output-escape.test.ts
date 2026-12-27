import assert from "node:assert/strict";
import { test } from "node:test";
import { buildHtml, type ReportMeta } from "../src/report.js";
import type { CompareResult, Finding } from "../src/types.js";

// Closes a review gap: report.html escaping of hostile page-derived strings was untested.
const EVIL = `"><script>alert(1)</script><img src=x onerror=alert(2)>`;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");

const hostile: Finding = {
  key: EVIL,
  category: "spacing",
  severity: "high",
  confidence: "high",
  basis: "measured",
  element: `div#${EVIL}`,
  property: EVIL,
  expected: EVIL,
  actual: EVIL,
  suggestion: EVIL,
  region: { x: 0, y: 0, width: 10, height: 10 },
};

const result: CompareResult = {
  canvas: { width: 100, height: 100 },
  referenceSize: { width: 100, height: 100 },
  currentSize: { width: 100, height: 100 },
  diffPixels: 0,
  totalPixels: 10000,
  matchRatio: 1,
  regions: [],
  findings: [hostile, { ...hostile, category: "missing-element", severity: "medium" }, { ...hostile, category: "color", severity: "low", element: undefined }],
  domAnalysis: true,
  warnings: [EVIL],
  diffPng: png,
  referencePng: png,
  currentPng: png,
};

const meta: ReportMeta = { referenceName: EVIL, currentSource: EVIL, generatedAt: EVIL, threshold: 0.1, browserVersion: EVIL };

test("report HTML escapes every page-derived string", () => {
  const html = buildHtml(result, meta, {
    iteration: 2,
    maxIterations: 6,
    status: "stalled",
    shouldContinue: false,
    reason: EVIL,
    resolved: [],
    introduced: [],
    matchRatio: 1,
  });
  assert.equal((html.match(/<script/gi) ?? []).length, 0, "no script tag at all");
  assert.equal((html.match(/<img/gi) ?? []).length, 0, "no img tag at all");
  assert.ok(!html.includes(EVIL), "the hostile string never appears verbatim");
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});
