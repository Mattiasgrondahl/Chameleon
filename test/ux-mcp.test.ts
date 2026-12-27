import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { makePng } from "./helpers.js";

type ToolResult = { isError?: boolean; content: { type: string; text?: string }[] };
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? "").join("\n");

function startServer(dir: string, extraEnv: Record<string, string> = {}) {
  const env = { ...process.env, DESIGN_INSPECTOR_BASE_DIR: dir, ...extraEnv } as Record<string, string>;
  delete env.DESIGN_INSPECTOR_ALLOW_PATHS;
  Object.assign(env, extraEnv);
  const transport = new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "src/cli.ts", "mcp"], env });
  return { transport, client: new Client({ name: "test", version: "0.0.0" }) };
}
const cleanup = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

test("MCP: paths outside the base folder are refused and the error says how to allow them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-base-"));
  const outside = await mkdtemp(join(tmpdir(), "di-ux-out-"));
  await writeFile(join(dir, "ref.png"), await makePng(100, 80, []));
  await writeFile(join(outside, "secret.png"), await makePng(100, 80, []));
  const { transport, client } = startServer(dir);
  await client.connect(transport);
  try {
    const args = (o: Record<string, unknown>) => ({ name: "compare_screenshots", arguments: { reference: "ref.png", current: "ref.png", ...o } });
    for (const bad of [{ reference: join(outside, "secret.png") }, { current: join(outside, "secret.png") }]) {
      const r = (await client.callTool(args(bad))) as ToolResult;
      assert.equal(r.isError, true, JSON.stringify(bad));
      assert.match(textOf(r), /DESIGN_INSPECTOR_ALLOW_PATHS/);
    }
    // Reports never go outside .design-inspector, so there the variable is no way out.
    const o = (await client.callTool(args({ outDir: join(outside, "reports") }))) as ToolResult;
    assert.equal(o.isError, true);
    assert.match(textOf(o), /\.design-inspector folder only/);
    assert.doesNotMatch(textOf(o), /DESIGN_INSPECTOR_ALLOW_PATHS/);
    // url on inspect_design: a file outside is refused before any browser starts.
    const u = (await client.callTool({
      name: "inspect_design",
      arguments: { reference: "ref.png", url: join(outside, "secret.png") },
    })) as ToolResult;
    assert.equal(u.isError, true);
    assert.match(textOf(u), /DESIGN_INSPECTOR_ALLOW_PATHS/);
    assert.equal(existsSync(join(outside, "reports")), false, "nothing was written outside");
  } finally {
    await client.close();
    await cleanup(dir);
    await cleanup(outside);
  }
});

test("MCP: a local page cannot load files from outside the base folder", { timeout: 90_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-base-"));
  const outside = await mkdtemp(join(tmpdir(), "di-ux-out-"));
  await writeFile(join(dir, "ref.png"), await makePng(200, 100, []));
  // A large blue image outside the project: if it loaded, the capture would show it.
  await writeFile(join(outside, "secret.png"), await makePng(200, 100, [{ x: 0, y: 0, width: 200, height: 100, color: "#2563eb" }]));
  const src = pathToFileURL(join(outside, "secret.png")).href;
  await writeFile(join(dir, "page.html"), `<!doctype html><body style="margin:0;background:#fff"><img src="${src}" width="200" height="100"></body>`);
  const { transport, client } = startServer(dir);
  await client.connect(transport);
  try {
    const r = (await client.callTool({ name: "inspect_design", arguments: { reference: "ref.png", url: "page.html", reset: true } })) as ToolResult;
    if (r.isError && /browser/i.test(textOf(r))) return; // no browser on this machine
    assert.notEqual(r.isError, true, textOf(r));
    assert.match(textOf(r), /Blocked 1 local file outside the allowed folders/);
    // The image was blocked, so the screenshot shows no blue block.
    const json = JSON.parse(r.content.find((c) => c.text?.trimStart().startsWith("{"))!.text!);
    assert.ok(json.matchRatio > 0.9, `matchRatio ${json.matchRatio}`);
  } finally {
    await client.close();
    await cleanup(dir);
    await cleanup(outside);
  }
});

test("MCP: an extra root in DESIGN_INSPECTOR_ALLOW_PATHS lets a path through", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-base-"));
  const extra = await mkdtemp(join(tmpdir(), "di-ux-extra-"));
  await writeFile(join(extra, "ref.png"), await makePng(100, 80, [{ x: 10, y: 10, width: 30, height: 30, color: "#2563eb" }]));
  const { transport, client } = startServer(dir, { DESIGN_INSPECTOR_ALLOW_PATHS: extra });
  await client.connect(transport);
  try {
    const r = (await client.callTool({
      name: "compare_screenshots",
      arguments: { reference: join(extra, "ref.png"), current: join(extra, "ref.png"), reset: true },
    })) as ToolResult;
    assert.notEqual(r.isError, true, textOf(r));
  } finally {
    await client.close();
    await cleanup(dir);
    await cleanup(extra);
  }
});

test("MCP: result has a forUser block; width above the maximum is a clear error; descriptions lead as planned", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-base-"));
  await writeFile(join(dir, "ref.png"), await makePng(200, 100, [{ x: 20, y: 20, width: 60, height: 40, color: "#2563eb" }]));
  await writeFile(join(dir, "cur.png"), await makePng(200, 100, [{ x: 20, y: 20, width: 60, height: 40, color: "#dc2626" }]));
  const { transport, client } = startServer(dir);
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    const desc = (n: string) => tools.find((t) => t.name === n)?.description ?? "";
    assert.ok(desc("inspect_design").startsWith("Use when a page should look like a design image and does not. The reference must be a 1x PNG."));
    assert.ok(desc("compare_screenshots").startsWith("Use only when you already have two images."));
    const props = (n: string) => Object.keys((tools.find((t) => t.name === n)?.inputSchema as { properties: object }).properties);
    assert.ok(props("inspect_design").includes("ignoreHTTPSErrors") && props("inspect_design").includes("referenceScale"));
    assert.ok(props("compare_screenshots").includes("referenceScale"));

    const res = (await client.callTool({
      name: "compare_screenshots",
      arguments: { reference: "ref.png", current: "cur.png", reset: true },
    })) as ToolResult;
    assert.notEqual(res.isError, true, textOf(res));
    const json = JSON.parse(res.content[1].text as string);
    // The verdict leads the text line (compact format); the plain problems, next step and report
    // path are in forUser.
    assert.match(textOf(res).split("\n")[0], /^\d+ things? to fix|^1 thing to fix/);
    assert.ok(Array.isArray(json.forUser.problems) && json.forUser.problems.length >= 1 && json.forUser.problems.length <= 5);
    assert.equal(typeof json.forUser.nextStep, "string");
    assert.match(json.forUser.reportPath, /report\.html$/);
    for (const k of ["progress", "matchRatio", "counts", "findings", "note"]) assert.ok(k in json, k);
    assert.equal(json.counts.findings, json.findings.reduce((a: number, f: { count?: number }) => a + (f.count ?? 1), 0), "every finding is in a shown problem");
    // A first look has nothing fixed or unchanged yet.
    assert.equal(json.progress.fixed, undefined);
    assert.equal(json.unchanged, undefined);

    const wide = (await client.callTool({
      name: "inspect_design",
      arguments: { reference: "ref.png", url: "http://localhost:1", width: 50000 },
    })) as ToolResult;
    assert.equal(wide.isError, true);
    assert.match(textOf(wide), /width|10000|too_big|less than or equal/i);
  } finally {
    await client.close();
    await cleanup(dir);
  }
});

test("MCP: find_inputs lists images and check_setup returns pass/fail checks with fixes", { timeout: 90_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-base-"));
  await mkdir(join(dir, "designs"));
  await writeFile(join(dir, "designs", "home-mockup.png"), await makePng(1440, 900, []));
  const { transport, client } = startServer(dir);
  await client.connect(transport);
  try {
    const found = (await client.callTool({ name: "find_inputs", arguments: {} })) as ToolResult;
    assert.notEqual(found.isError, true, textOf(found));
    const j = JSON.parse(found.content[0].text as string);
    assert.equal(j.images[0].path, "designs/home-mockup.png");
    assert.ok(Array.isArray(j.servers));

    const setup = (await client.callTool({ name: "check_setup", arguments: {} })) as ToolResult;
    assert.notEqual(setup.isError, true, textOf(setup));
    const s = JSON.parse(setup.content[1].text as string);
    const names = s.checks.map((c: { name: string }) => c.name);
    assert.deepEqual(names, ["Node version", "Built files", "Playwright version", "Report folder", "Browser"]);
    for (const c of s.checks) assert.ok(c.ok || typeof c.fix === "string", `${c.name} has a fix when it fails`);
    // The check leaves no probe file behind.
    if (existsSync(join(dir, ".design-inspector"))) assert.deepEqual(readdirSync(join(dir, ".design-inspector")).filter((f) => f.startsWith(".doctor")), []);
  } finally {
    await client.close();
    await cleanup(dir);
  }
});
