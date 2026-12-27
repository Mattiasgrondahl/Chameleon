// Docs must match the code: property-less findings in the skill, roadmap items for capabilities the
// analyzer does not have yet, the changelog entry, and the tools, options and env vars the docs name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** The source of the element analysis: src/analyze.ts and every module of src/analyze/. */
const analyzer = () =>
  [read("src/analyze.ts"), ...readdirSync(join(root, "src/analyze")).filter((f) => f.endsWith(".ts")).map((f) => read(`src/analyze/${f}`))].join("\n");

test("skill step 4 says what to do with findings that have no property", () => {
  const skill = read("skills/design-inspector/SKILL.md");
  const step4 = /## 4\. Fix([\s\S]*?)## 5\./.exec(skill)?.[1] ?? "";
  assert.ok(step4, "step 4 found");
  assert.match(step4, /If the finding names a `property`, change only that property/);
  assert.doesNotMatch(step4, /^- Change only the `property` named in the finding/m, "old rule assumed every finding has a property");
  assert.match(step4, /no `property`/);
  // Each property-less category gets an instruction.
  for (const cat of ["position", "size", "missing-element", "unexpected-element", "content", "visual-difference"]) {
    assert.match(step4, new RegExp("`" + cat + "`"), `step 4 misses ${cat}`);
  }
  assert.match(step4, /report\.html/);
  assert.match(step4, /`gap`/);
  assert.match(step4, /per-element margin nudges/);
});

test("the analyzer really emits position findings without a property", () => {
  // The skill's guidance only matters while this is true; if it changes, update step 4.
  assert.match(analyzer(), /make\("position", [^,]+, undefined/);
});

test("roadmap lists the capabilities the analyzer does not have", () => {
  const roadmap = read("docs/ROADMAP.md");
  assert.match(roadmap, /[Ff]ont weight/);
  assert.match(roadmap, /[Ll]ine height/);
  assert.match(roadmap, /`gap`/);
  assert.match(roadmap, /[Bb]order colour/);
});

test("README limits match what the analyzer measures", () => {
  const readme = read("README.md");
  const limits = /## Limits([\s\S]*?)## Privacy/.exec(readme)?.[1] ?? "";
  // Font weight is reported as a guess (ink, height and width); the README must say so, not claim
  // it is exact and not claim it is undetected. test/weight.test.ts checks the behaviour itself.
  assert.match(analyzer(), /make\("typography", [^,]+, "font-weight"/);
  assert.match(limits, /Font weight is a rough guess/);
  assert.doesNotMatch(limits, /Not detected yet:[^\n]*font weight/);
  // Line height is measured for multi-line text only.
  assert.match(analyzer(), /make\("typography", [^,]+, "line-height"/);
  assert.match(limits, /line height of single-line text/);
  assert.match(readme, /line-height of multi-line text/);
  // Border colour is not captured, so it cannot be a property finding.
  assert.doesNotMatch(read("src/types.ts"), /border\w*Color/);
  assert.match(limits, /border colour as a property/);
});

test("changelog has one short 0.2.0 entry without internal review rounds", () => {
  const log = read("CHANGELOG.md");
  assert.match(log, /## \[0\.2\.0\]/);
  assert.doesNotMatch(log, /\((second|third|fourth|fifth|sixth) review\)|found in review/);
  assert.ok(log.split("\n").length < 60, "the changelog stays short");
});

test("every MCP tool is named in the README and the skill", () => {
  const mcp = read("src/mcp.ts");
  const tools = [...mcp.matchAll(/registerTool\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tools.sort(), ["check_setup", "compare_screenshots", "find_inputs", "get_evidence", "get_findings", "inspect_design", "run_check", "test_fix"]);
  for (const t of tools) assert.match(read("README.md"), new RegExp("`" + t + "`"), `README misses ${t}`);
  for (const t of ["find_inputs", "check_setup", "inspect_design", "test_fix", "run_check", "get_evidence"]) assert.match(read("skills/design-inspector/SKILL.md"), new RegExp("`" + t + "`"), `SKILL misses ${t}`);
  assert.match(read("README.md"), /design-inspector doctor|node dist\/cli\.js doctor/);
});

test("skill has the plain-language flow: infer inputs, approval before edits, preflight, fixed summary", () => {
  const skill = read("skills/design-inspector/SKILL.md");
  assert.match(skill, /argument-hint: "\[reference image\] \[url\] \(both optional\)"/);
  assert.match(skill, /Call `find_inputs` first/);
  assert.match(skill, /Design: .* \/ Page: /);
  // Edits need one explicit approval of a shown scope; a discovered start command needs its own yes.
  assert.match(skill, /\*\*Approval before any edit\.\*\*/);
  assert.match(skill, /within that scope only/);
  assert.match(skill, /never run it without a yes/);
  assert.doesNotMatch(skill, /Auto mode is the default/);
  assert.doesNotMatch(skill, /git checkout -- <files>` to drop/);
  const fix = read("commands/fix.md");
  assert.match(fix, /Edit nothing before the answer/);
  assert.doesNotMatch(fix, /without asking/);
  assert.match(skill, /\*\*If inspect fails\*\*/);
  assert.match(skill, /\| `first-run` \|/);
  assert.match(skill, /referenceScale/);
  for (const part of ["Result", "Fixed", "Left alone", "Needs you", "Check yourself", "Undo"]) {
    assert.ok(skill.includes("**" + part + ":**"), `final summary misses ${part}`);
  }
  // The block the skill tells Claude to relay really exists.
  assert.match(read("src/compact.ts"), /forUser:/);
});

test("SECURITY.md names the real env var and what is not confined", () => {
  const sec = read("SECURITY.md");
  const env = /export const ALLOW_ENV = "([A-Z_]+)"/.exec(read("src/confine.ts"))?.[1];
  assert.ok(env);
  assert.match(sec, new RegExp(env));
  assert.match(sec, /CLI is unrestricted/);
  // The MCP host policy, with the env var the code really reads.
  const hosts = /export const ALLOW_HOSTS_ENV = "([A-Z_]+)"/.exec(read("src/confine.ts"))?.[1];
  assert.ok(hosts);
  assert.match(sec, new RegExp(hosts));
  // The MCP server looks up where a subresource's host name leads (src/confine.ts) and fetches public
  // names over a pinned connection (src/pinned.ts); the document must say that, and what it does
  // not cover.
  assert.match(read("src/confine.ts"), /export async function resolvesToRefused/);
  assert.match(read("src/mcp.ts"), /refuseResolvedHost: \(host\) => resolvesToRefused\(host\)/);
  assert.match(read("src/mcp.ts"), /pinnedFetch: pinnedFetcher\(\(host\) => pinsHost\(host\), refusedAddress\)/);
  assert.match(read("src/mcp.ts"), /allowWebSocket: \(u\) => hostAllowed\(u\.hostname\)/);
  assert.match(sec, /Public host names are pinned for what a page loads, with limits/);
  assert.doesNotMatch(sec, /Host names are not resolved before the check/);
  assert.doesNotMatch(sec, /Host names are looked up before the request, not pinned to it/);
  assert.match(sec, /DNS rebinding\) is refused too/);
  assert.match(sec, /WebSockets cannot be pinned, so under the MCP server they may reach only loopback and listed hosts/);
  assert.match(sec, /WebRTC and WebTransport are not filtered but switched off/);
  assert.match(sec, /untrusted data/);
});

test("README quotes the honest accuracy figures", () => {
  const readme = read("README.md");
  // The history of the held-out set stays in the text: the first measurement and its flaw.
  assert.match(readme, /57\.5% \(23\/40\)/);
  assert.match(readme, /3 of those 23 hits are wrong diagnoses/);

  const block = /\*\*Measured quality on synthetic pages, (\d{4}-\d{2}-\d{2})\.\*\*([\s\S]*?)\n- Tested in Chromium/.exec(readme);
  assert.ok(block, "the measured-quality block and its date");
  const text = block[2];
  // Every "a/b (p%)" in the block ("a/b cases (p%)" too) is a percentage that follows from its counts.
  const fractions = [...text.matchAll(/(\d+)\/(\d+)(?: [a-z ]{1,24})? \((\d+(?:\.\d+)?)%\)/g)];
  assert.ok(fractions.length >= 12, `only ${fractions.length} counted figures`);
  for (const [whole, a, b, p] of fractions) assert.equal(((100 * Number(a)) / Number(b)).toFixed(1), Number(p).toFixed(1), whole);

  // The current held-out figures, each with its counts.
  const pick = (re: RegExp, what: string): number[] => {
    const m = re.exec(text);
    assert.ok(m, `README misses ${what}`);
    return m.slice(1).map(Number);
  };
  const held = {
    recallAt1: pick(/expected element and category in (\d+)\/(\d+) cases/, "held-out recall@1"),
    strictAt1: pick(/where the benchmark checks it gave (\d+)\/(\d+)/, "held-out strict@1"),
    recallAny: pick(/A correct finding appeared somewhere in (\d+)\/(\d+) cases/, "held-out recall@any"),
    clean: pick(/On unchanged pages, (\d+)\/(\d+) comparisons/, "held-out noise-clean"),
    precision: pick(/Precision was (\d+)\/(\d+) \(\d+\.\d%\), so about (\d+)% of medium and high findings/, "held-out precision"),
  };
  // The plain-words share is the precision, not a rounder or kinder number.
  assert.equal(held.precision[2], Math.round((100 * held.precision[0]) / held.precision[1]));
  // What the reader must know about these figures.
  assert.match(text, /do not expect this accuracy/);
  assert.match(text, /These samples are small/);
  assert.match(text, /The held-out set is partly seen/);
  assert.match(text, /overstate/);
  const tuning = pick(/strict top accuracy was (\d+)\/(\d+) \([\d.]+%\), recall at any rank was (\d+)\/(\d+) \([\d.]+%\), precision was (\d+)\/(\d+) \([\d.]+%\) and (\d+)\/(\d+) noise cases/, "the tuning-set figures");

  // Against the results the benchmark itself saved. bench/results is not committed, so this part
  // runs where the benchmark was run (unfiltered); there the README must say what was measured.
  interface Saved {
    filter?: string | null;
    mistakes: { count: number; recallAt1: number; recallAny: number; strictAt1: number; precision: number };
    noise: { count: number; cleanRate: number };
  }
  const saved = (name: string): Saved | undefined => {
    const file = join(root, "bench/results", name);
    if (!existsSync(file)) return undefined;
    const r = JSON.parse(readFileSync(file, "utf8")) as Saved;
    return r.filter ? undefined : r;
  };
  const near = (count: number, of: number, rate: number, what: string) => assert.ok(Math.abs(count / of - rate) < 0.0006, `${what}: README ${count}/${of}, measured ${rate}`);
  const h = saved("holdout.json");
  if (h) {
    for (const k of ["recallAt1", "strictAt1", "recallAny"] as const) {
      assert.equal(held[k][1], h.mistakes.count, k);
      near(held[k][0], held[k][1], h.mistakes[k], `held-out ${k}`);
    }
    near(held.precision[0], held.precision[1], h.mistakes.precision, "held-out precision");
    assert.equal(held.clean[1], h.noise.count);
    near(held.clean[0], held.clean[1], h.noise.cleanRate, "held-out noise-clean");
  }
  const t = saved("latest.json");
  if (t) {
    assert.equal(tuning[1], t.mistakes.count);
    near(tuning[0], tuning[1], t.mistakes.strictAt1, "tuning strict@1");
    near(tuning[2], tuning[3], t.mistakes.recallAny, "tuning recall@any");
    near(tuning[4], tuning[5], t.mistakes.precision, "tuning precision");
    assert.equal(tuning[7], t.noise.count);
    near(tuning[6], tuning[7], t.noise.cleanRate, "tuning noise-clean");
  }
});

test("skill tells the agent to revert to an earlier inspection on stalled and limit-reached", () => {
  // history.ts gives the 'worse than after inspection N' advice for both statuses.
  assert.match(read("src/history.ts"), /The page is worse than after inspection/);
  const skill = read("skills/design-inspector/SKILL.md");
  for (const status of ["stalled", "limit-reached"]) {
    const row = new RegExp("^\\| `" + status + "` \\|([^\\r\\n]*)", "m").exec(skill)?.[1] ?? "";
    assert.match(row, /worse than an earlier inspection/, `${status} row misses the revert advice`);
  }
});

test("docs describe the ' >> nth=N' selector suffix that capture emits", () => {
  assert.match(read("src/capture.ts"), /`\$\{cur\} >> nth=\$\{n\}`/);
  assert.match(read("docs/ARCHITECTURE.md"), / >> nth=N/);
  assert.match(read("CHANGELOG.md"), / >> nth=N/);
});

test("roadmap keeps the analyzer and compare items deferred in the fourth review", () => {
  const roadmap = read("docs/ROADMAP.md");
  assert.match(roadmap, /[Bb]ackground colour of a box whose interior tint shifts/);
  assert.match(roadmap, /reference radius/);
  assert.match(roadmap, /masked pixels/);
  assert.match(roadmap, /WebP/);
  assert.match(roadmap, /before scoring/);
});
