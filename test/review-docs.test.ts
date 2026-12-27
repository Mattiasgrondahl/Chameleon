// Regression checks for the plugin packaging and the agent-facing docs (second review, docs lane).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const json = (p: string) => JSON.parse(read(p));

test("MCP server is declared inline in plugin.json, not in a root .mcp.json", () => {
  assert.equal(existsSync(join(root, ".mcp.json")), false, "a root .mcp.json is read as a project MCP server");
  const server = json(".claude-plugin/plugin.json").mcpServers?.["design-inspector"];
  assert.ok(server, "plugin.json must declare the design-inspector server");
  assert.equal(server.command, "node");
  assert.deepEqual(server.args, ["${CLAUDE_PLUGIN_ROOT}/dist/cli.js", "mcp"]);
  assert.equal(server.env?.DESIGN_INSPECTOR_BASE_DIR, "${CLAUDE_PROJECT_DIR}");
  assert.ok(!json("package.json").files.includes(".mcp.json"));
});

test("engines.node requires a Node 20 release that can load sharp's ESM entry", () => {
  assert.equal(json("package.json").engines.node, ">=20.10.0");
  assert.equal(json("package-lock.json").packages[""].engines.node, ">=20.10.0");
});

test("skill does not tell the agent to pass width/height for a scaled reference", () => {
  const skill = read("skills/design-inspector/SKILL.md");
  assert.doesNotMatch(skill, /only pass `width`\/`height` if the reference was scaled/);
  assert.match(skill, /1x export/);
});

test("skill explains fullPage for references taller than one screen", () => {
  assert.match(read("skills/design-inspector/SKILL.md"), /fullPage: true/);
});

test("README documents --wait and the 160px wide search", () => {
  const readme = read("README.md");
  assert.match(readme, /--wait <ms>/);
  assert.doesNotMatch(readme, /Moves beyond 48px are found when several elements moved together/);
  assert.match(readme, /160px/);
  const radius = /const WIDE_RADIUS = (\d+);/.exec(read("src/analyze/constants.ts"));
  assert.ok(radius, "WIDE_RADIUS is defined in src/analyze/constants.ts");
  if (radius) assert.match(readme, new RegExp(`${radius[1]}px`), "README must match WIDE_RADIUS");
});
