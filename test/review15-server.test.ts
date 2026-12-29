// The server and the command line: nothing asked for is dropped in silence, a cancelled call does not run,
// and a command a reply names can be typed where the plugin is installed.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import sharp from "sharp";
import { programName, typedReply } from "../src/front/specs.js";

const ROOT = join(import.meta.dirname, "..");
let dir: string;
/** Saved looks may not lie inside the project. */
let store: string;
/** Stands where dist/cli.js of an installed plugin stands: started as "node <folder>/cli.js", nothing on the path. */
let installed: string;
let env: Record<string, string>;
let client: Client;

before(async () => {
  // macOS gives the temporary folder by a link, and the command names it as the terminal does.
  dir = await realpath(await mkdtemp(join(tmpdir(), "di review15 server-")));
  store = await mkdtemp(join(tmpdir(), "di review15 store-"));
  installed = join(dir, "plugin", "cli.js");
  await mkdir(join(dir, "plugin"));
  await mkdir(join(dir, "design-checks"));
  await writeFile(join(dir, "plugin", "package.json"), '{"type":"module"}');
  await writeFile(installed, `await import(${JSON.stringify(pathToFileURL(join(ROOT, "src", "cli.ts")).href)});\n`);
  await writeFile(join(dir, "card.html"), '<!doctype html><meta charset="utf-8"><div id="card" style="width:100px;height:40px"><button id="b">Buy</button></div>');
  await writeFile(join(dir, "design-checks", "card.json"), JSON.stringify({ version: 1, component: "card", url: "card.html", target: "#card", viewport: { width: 800, height: 300 }, play: { states: { bought: [{ op: "click", target: "#b" }] } } }));
  for (const [name, color] of [["a.png", "#336699"], ["b.png", "#996633"]]) {
    await sharp({ create: { width: 900, height: 900, channels: 3, background: color } }).png().toFile(join(dir, name));
  }
  env = { ...(process.env as Record<string, string>), DESIGN_INSPECTOR_BASE_DIR: dir, DESIGN_INSPECTOR_REWIND_DIR: store, PATH: "" };
  delete env.Path;
  client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", import.meta.resolve("tsx"), installed, "mcp"], cwd: dir, env, stderr: "ignore" }), { timeout: 240_000 });
});
after(async () => {
  await client.close();
  for (const d of [dir, store]) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

const call = async (name: string, args: Record<string, unknown>) => {
  const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 240_000 })) as { isError?: boolean; content: { text: string }[] };
  return { error: !!r.isError, text: r.content[0].text };
};

test("an argument no tool takes is refused by its name, for every tool", async () => {
  for (const { name } of (await client.listTools()).tools) {
    const r = await call(name, { nonsenseKey: 1 });
    assert.ok(r.error, name);
    assert.match(r.text, /Unknown argument: "nonsenseKey"/, name);
  }
});
test("a misspelled argument is answered with the one that was meant", async () => {
  const r = await call("inspect_design", { reference: "a.png", url: "card.html", colourScheme: "dark", fullpage: true, max_findings: 1 });
  assert.ok(r.error);
  assert.match(r.text, /"colourScheme" \(did you mean colorScheme\?\)/);
  assert.match(r.text, /"fullpage" \(did you mean fullPage\?\)/);
  assert.match(r.text, /"max_findings" \(did you mean maxFindings\?\)/);
  const many = await call("find_inputs", Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${"é".repeat(500)}${i}`, i])));
  assert.ok(many.error && many.text.length < 800, String(many.text.length));
});
test("the right arguments are taken as before", async () => {
  const r = await call("compare_screenshots", { reference: "a.png", current: "a.png", outDir: ".design-inspector/same", reset: true });
  assert.ok(!r.error, r.text);
});
test("test_fix takes fullPage and masks, with the same checks on a mask", async () => {
  const tool = (await client.listTools()).tools.find((t) => t.name === "test_fix")!;
  const shape = (tool.inputSchema as { properties: Record<string, { type: string }> }).properties;
  assert.deepEqual([shape.fullPage?.type, shape.masks?.type], ["boolean", "array"]);
  const bad = await call("test_fix", { reference: "a.png", url: "card.html", masks: [{ x: 0, y: 0, width: 0, height: 5 }] });
  assert.ok(bad.error);
  assert.match(bad.text, /masks/);
  const taken = await call("test_fix", { reference: "none.png", url: "card.html", fullPage: true, masks: [{ x: 0, y: 0, width: 5, height: 5 }] });
  assert.ok(taken.error);
  assert.doesNotMatch(taken.text, /Unknown argument|Invalid arguments/);
});

test("a call that is cancelled while it waits for its turn never runs", async () => {
  const stop = new AbortController();
  const first = call("compare_screenshots", { reference: "a.png", current: "b.png", outDir: ".design-inspector/first", reset: true });
  const second = client.callTool({ name: "compare_screenshots", arguments: { reference: "a.png", current: "b.png", outDir: ".design-inspector/second", reset: true } }, undefined, { signal: stop.signal, timeout: 240_000 });
  stop.abort();
  await assert.rejects(second);
  assert.ok(!(await first).error);
  // A later call has its turn after the cancelled one would have had it.
  assert.ok(!(await call("compare_screenshots", { reference: "a.png", current: "a.png", outDir: ".design-inspector/third", reset: true })).error);
  assert.ok(existsSync(join(dir, ".design-inspector", "third", "report.json")));
  assert.ok(!existsSync(join(dir, ".design-inspector", "second", "report.json")));
});

test("over MCP, a command for the owner names a program that is there, and the folder to run it in", async () => {
  const r = await call("run_check", { check: "chaos", spec: { part: "card" } });
  assert.ok(!r.error, r.text);
  const reply = JSON.parse(r.text) as { headline: string; needs: string; commands: string };
  assert.equal(reply.needs, "permission");
  const file = installed.replaceAll("\\", "/");
  assert.ok(reply.headline.includes(`node "${file}" allow card`), reply.headline);
  assert.doesNotMatch(reply.headline, /design-inspector allow/);
  assert.match(reply.commands, /in the project folder/);
  assert.ok(r.text.length <= 2_270, String(r.text.length));
});
test("in a terminal, a proposed lock names a command that can be typed", async () => {
  await writeFile(join(dir, "lock.json"), JSON.stringify({ version: 1, name: "hud", url: "card.html", viewport: { width: 400, height: 300 }, items: [{ id: "card", selector: "#card" }] }));
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", import.meta.resolve("tsx"), installed, "check", "lock", "lock.json"], { cwd: dir, env });
  assert.match(stdout, /approves it with: node plugin\/cli\.js approve hud/);
  assert.doesNotMatch(stdout, /design-inspector approve/);
});

test("the whole path is named only where a command has to be typed", () => {
  const at = join(dir, "plugin", "cli.js");
  const whole = `node "${at.replaceAll("\\", "/")}"`;
  assert.equal(programName(["node", at, "mcp"], "", dir), "design-inspector");
  assert.equal(programName(["node", at, "mcp"], "", dir, true), whole);
  assert.equal(programName(["node", join(ROOT, "src", "cli.ts"), "mcp"], "", dir, true), "design-inspector");
  const quiet = { headline: "Fine.", problems: [], note: "design-inspector is a tool" };
  assert.equal(typedReply(quiet, whole), quiet);
  // An error is a text: the folder is said on a line of its own, so it is not copied with the command.
  assert.equal(typedReply("Run a check first: design-inspector check", whole), `Run a check first: ${whole} check\nRun it in the project folder.`);
});
test("the longest replies with such a command still fit", () => {
  const long = `node "C:/Users/${"a".repeat(60)}/.claude/plugins/cache/design-inspector/dist/cli.js"`;
  const problem = (i: number) => ({ id: `p${i}`, verdict: "unknown", detail: `${"x".repeat(60)}. To allow it for card-${i}, run in a terminal: design-inspector allow card-${i}` });
  const reply = {
    verdict: "unknown", headline: `${"h".repeat(300)}. Clicks need your yes: design-inspector allow card`,
    problems: Array.from({ length: 8 }, (_, i) => problem(i)), notes: ["A warning that stays."], skipped: [`1 state, until you allow it (design-inspector allow card): ${"y".repeat(80)}`],
    details: { show: ["z".repeat(100)] }, evidence: ["one", "two"], next: [{ label: "a" }, { label: "b" }], file: "check-auto.json",
  };
  const out = typedReply(reply, long) as typeof reply & { commands: string; moreInFile?: number };
  assert.ok(JSON.stringify(out).length <= 2_270, String(JSON.stringify(out).length));
  assert.ok(out.headline.includes(`${long} allow card`));
  assert.ok(out.commands.includes(long) && out.commands.includes("project folder"));
  assert.deepEqual(out.notes, reply.notes);
  assert.ok(out.problems.length >= 1);
  assert.equal(out.problems.length + (out.moreInFile ?? 0), 8);
  // A short one names the whole command everywhere.
  const small = typedReply({ headline: "design-inspector allow card", details: { approveWith: "design-inspector approve hud" } }, long) as { headline: string; details: { approveWith: string } };
  assert.deepEqual([small.headline, small.details.approveWith], [`${long} allow card`, `${long} approve hud`]);
});
