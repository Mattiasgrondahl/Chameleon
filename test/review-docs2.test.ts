// Docs must match the code (third review round, docs lane): options, install command, CI matrix, skill rows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const pkg = JSON.parse(read("package.json"));

test("every playwright install command is pinned to the project's Playwright version", () => {
  const version: string = pkg.dependencies.playwright;
  assert.match(version, /^\d+\.\d+\.\d+$/, "playwright is pinned to an exact version");
  for (const file of ["README.md", "CONTRIBUTING.md", "test/capture.test.ts"]) {
    const text = read(file);
    assert.doesNotMatch(text, /npx playwright install chromium/, `${file} has an unpinned install command`);
    assert.match(text, new RegExp(`npx playwright@${version.replace(/\./g, "\\.")} install chromium --no-shell`), file);
  }
});

test("CI tests the minimum Node version from engines", () => {
  const min = /^>=(\d+\.\d+\.\d+)$/.exec(pkg.engines.node)?.[1];
  assert.ok(min, "engines.node is a >= range");
  const matrix = /node:\s*\[([^\]]*)\]/.exec(read(".github/workflows/ci.yml"))?.[1] ?? "";
  assert.match(matrix, new RegExp(`"${min.replace(/\./g, "\\.")}"`), "CI matrix must include the engines minimum");
});

test("README documents every CLI option and the bad-input exit code", () => {
  const readme = read("README.md");
  const cli = read("src/cli.ts");
  // The option table is the OPTIONS constant in cli.ts (shared with the did-you-mean lookup).
  const block = /const OPTIONS = \{([\s\S]*?)\n\} satisfies/.exec(cli)?.[1] ?? "";
  const names = [...block.matchAll(/^\s+"?([a-z-]+)"?: \{ type/gm)].map((m) => m[1]).filter((n) => n !== "help" && n !== "version");
  assert.ok(names.includes("wait-until") && names.includes("timeout"), "option list parsed from cli.ts");
  for (const n of names) assert.match(readme, new RegExp(`--${n}\\b`), `README misses --${n}`);
  assert.match(readme, /`2` bad input/);
  assert.match(readme, /local HTML file path/);
  assert.match(readme, /\.gitignore/);
});

test("README and skill document the MCP inputs and the compact result", () => {
  const readme = read("README.md");
  const skill = read("skills/design-inspector/SKILL.md");
  const mcp = read("src/mcp.ts");
  for (const input of ["waitUntil", "timeoutMs", "maxFindings"]) {
    assert.match(mcp, new RegExp(`${input}:`), `${input} is an MCP input`);
    assert.match(readme, new RegExp(input), `README misses ${input}`);
    assert.match(skill, new RegExp(input), `SKILL.md misses ${input}`);
  }
  const def = /DEFAULT_MAX_FINDINGS = (\d+)/.exec(mcp)?.[1];
  assert.ok(def);
  assert.match(readme, new RegExp(`default ${def}`));
  assert.match(skill, new RegExp(`default ${def}`));
  // The count field the result really has (renamed from findingCounts with the delta format).
  assert.match(read("src/compact.ts"), /counts: \{ findings:/);
  assert.match(skill, /`counts`/);
  assert.match(readme, /`counts`/);
  assert.doesNotMatch(skill + readme, /findingCounts/);
});

test("skill status table matches the loop reasons", () => {
  const skill = read("skills/design-inspector/SKILL.md");
  // The row may go on (fourth review: revert to an earlier inspection, tested in review4-docs).
  assert.match(skill, /\| `limit-reached` \| Stop\. If the reason says the last change regressed, revert it first[;.][^\n]* \|/);
  assert.match(skill, /\| `regressed` \|[^\n]*pixel match/);
  // The history code really does say these things.
  const history = read("src/history.ts");
  assert.match(history, /revert it before reporting/);
  assert.match(history, /RATIO_REGRESSION/);
});

test("roadmap lists the known open items", () => {
  const roadmap = read("docs/ROADMAP.md");
  assert.match(roadmap, /Bottom padding and height of containers drawn only by a border, gradient or shadow/);
  assert.match(roadmap, /runtime-only subfolder/);
  assert.match(roadmap, /Group identical findings in the MCP result/);
});
