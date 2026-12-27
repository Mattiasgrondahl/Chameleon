// Inspect with trials: what trying a change in a throwaway page adds to the ordinary findings.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, describe, test } from "node:test";
import { promisify } from "node:util";
import type { DebugResult, TrialRun } from "../src/checks/debug.js";
import { runInspection, type InspectOptions } from "../src/inspect.js";
import { tellTrials } from "../src/trials.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, htmlOf, LAYOUTS, withFixture, type Folder, type Fixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
after(closeSharedBrowser);
const root = fileURLToPath(new URL("..", import.meta.url));

const inspect = (f: Folder, size: { width: number; height: number }, more: Partial<InspectOptions> = {}) =>
  runInspection({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true, ...more });
async function on(x: Fixture, run: (f: Folder, size: { width: number; height: number }) => Promise<void>): Promise<void> {
  const size = { width: x.width, height: x.height ?? 420 };
  await withFixture(htmlOf(x, x.now), htmlOf(x, x.design), size, (f) => run(f, size));
}
const strong = (l: Finding[]) => l.filter((f) => f.severity !== "low");

describe("inspect with trials", { skip: !ready && "no browser" }, () => {
  test("nothing is tried unless it is asked for", () => on(LAYOUTS.productGap, async (f, size) => {
    const { result } = await inspect(f, size);
    assert.equal(result.trial, undefined);
    assert.ok(!result.findings.some((x) => /Tried in a throwaway page/.test(x.suggestion)));
  }));

  test("a change that held leads, with its measured effect, and the page's file stays as it was", () => on(LAYOUTS.productGap, async (f, size) => {
    const before = await readFile(fileURLToPath(f.url), "utf8").catch(() => undefined);
    const { result } = await inspect(f, size, { trials: 3 });
    const lead = result.findings[0];
    assert.equal(lead.element, "main");
    assert.match(lead.suggestion, /^Tried in a throwaway page: (column-)?gap: 16px on main\. Box error \d+(\.\d+)? before, 0 with it/);
    assert.equal(lead.confidence, "high");
    assert.equal(result.trial?.trials[0].verdict, "supported");
    assert.ok(strong(result.findings).length <= 2);
    if (before !== undefined) assert.equal(await readFile(fileURLToPath(f.url), "utf8"), before);
  }));

  test("what the trial did not look at is refused before a browser opens", async () => {
    const base = { reference: "x.png", baseDir: root };
    await assert.rejects(runInspection({ ...base, url: "http://localhost:1/", trials: 13 }), /whole number from 0 to 12/);
    await assert.rejects(runInspection({ ...base, url: "http://localhost:1/", trials: 1.5 }), /whole number from 0 to 12/);
    await assert.rejects(runInspection({ ...base, current: "y.png", trials: 2 }), /Trials need a page/);
    await assert.rejects(runInspection({ ...base, url: "http://localhost:1/", fullPage: true, trials: 2 }), /leave fullPage out/);
  });

  test("a masked change is neither tried nor reported", () => on(LAYOUTS.productGap, async (f, size) => {
    const { result } = await inspect(f, size, { trials: 2, masks: [{ x: 0, y: 0, ...size }] });
    assert.deepEqual(strong(result.findings), []);
    assert.equal(result.trial, undefined);
  }));

  test("the command line takes --trials with inspect", () => on(LAYOUTS.productGap, async (f, size) => {
    const out = join(f.dir, "cli-out");
    const tsx = pathToFileURL(join(root, "node_modules/tsx/dist/esm/index.mjs")).href;
    await promisify(execFile)(process.execPath, ["--import", tsx, join(root, "src/cli.ts"), "inspect", "--reference", f.reference, "--url", f.url, "--width", String(size.width), "--height", String(size.height), "--out", out, "--trials", "2"], { cwd: f.dir }).catch((e: { code: number }) => assert.equal(e.code, 1));
    const report = JSON.parse(await readFile(join(out, "report.json"), "utf8")) as { trial?: DebugResult; findings: Finding[] };
    assert.ok(report.trial);
    assert.match(report.findings[0].suggestion, /Tried in a throwaway page/);
  }));
});

// ---- How a trial changes the list, without a browser ----

const finding = (element: string, category: Finding["category"], property: string, o: Partial<Finding> = {}): Finding =>
  ({ key: `${category}|${element}|${property}`, category, severity: "medium", confidence: "medium", basis: "estimated", element, property, expected: "a", actual: "b", suggestion: "s", ...o }) as Finding;
function trial(o: { verdict: string; explanation: string; on?: string; css?: Record<string, string>; alternatives?: string[]; after?: Finding[] }): TrialRun {
  const change = { selectors: [o.on ?? ".row"], css: o.css ?? { gap: "16px" } };
  const primary = { explanation: o.explanation, trial: change, alternatives: o.alternatives ?? [] };
  return { result: { primary, trials: [{ verdict: o.verdict, change, unit: "css-px", errorBefore: 48, errorAfter: 0, guards: [{ id: "width-800", verdict: "pass" }] }], remaining: [], evidence: [], notes: [] }, after: o.after } as unknown as TrialRun;
}

test("equal fits are said to be equal, and the confidence is not high", () => {
  const raw = [finding(".row", "spacing", "gap")];
  const [lead] = tellTrials(raw, raw, trial({ verdict: "supported", explanation: "supported", alternatives: ["margin-left: 16px on .row > *"], after: [] }));
  assert.equal(lead.confidence, "medium");
  assert.match(lead.suggestion, /This fits equally well: margin-left: 16px on \.row > \*\. Read the source to choose/);
});

test("only what really went away becomes a side effect; what is left keeps its weight", () => {
  const gap = finding(".row", "spacing", "gap");
  const follows = finding(".tile", "position", "x");
  const own = finding(".other", "color", "color");
  const out = tellTrials([gap, follows, own], [gap, follows, own], trial({ verdict: "supported", explanation: "supported", after: [own] }));
  assert.deepEqual(out.map((f) => [f.element, f.severity]), [[".row", "medium"], [".other", "medium"], [".tile", "low"]]);
});

test("a likely cause that made nothing better when tried is withdrawn", () => {
  const raw = [finding(".tile", "position", "x")];
  const passive = [finding(".row", "spacing", "gap", { suggestion: "Not tried yet." }), { ...raw[0], severity: "low" as const }];
  assert.deepEqual(tellTrials(raw, passive, trial({ verdict: "no-improvement", explanation: "likely" })), raw);
  assert.deepEqual(tellTrials(raw, passive, trial({ verdict: "guard-broken", explanation: "likely" })), passive);
});
