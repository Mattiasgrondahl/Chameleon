import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { capturePage, launchBrowser } from "../src/capture.js";
import { makePng } from "./helpers.js";

type ToolResult = { isError?: boolean; content: { type: string; text?: string }[] };
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? "").join("\n");

function startServer(dir: string) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/cli.ts", "mcp"],
    env: { ...process.env, DESIGN_INSPECTOR_BASE_DIR: dir } as Record<string, string>,
  });
  return { transport, client: new Client({ name: "test", version: "0.0.0" }) };
}

// rm runs after client.close(): on Windows the server may hold report files open until it exits.
const cleanup = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

test("MCP server lists its tools and runs compare_screenshots", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-mcp-"));
  const reference = join(dir, "ref.png");
  const current = join(dir, "cur.png");
  await writeFile(reference, await makePng(200, 100, [{ x: 20, y: 20, width: 60, height: 40, color: "#2563eb" }]));
  await writeFile(current, await makePng(200, 100, [{ x: 20, y: 20, width: 60, height: 40, color: "#dc2626" }]));

  const { transport, client } = startServer(dir);
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["check_setup", "compare_screenshots", "find_inputs", "get_evidence", "get_findings", "inspect_design", "run_check", "test_fix"]);

    const res = (await client.callTool({
      name: "compare_screenshots",
      arguments: { reference: "ref.png", current: "cur.png", reset: true },
    })) as ToolResult;
    assert.notEqual(res.isError, true, JSON.stringify(res.content));
    const text = textOf(res);
    assert.match(text, /Round 1\/6: first-run, continue/);
    const json = JSON.parse(res.content[1].text as string);
    assert.equal(json.counts.findings, 1);
    assert.equal(json.counts.problems, 1);
    assert.equal(json.progress.status, "first-run");
    assert.match(JSON.stringify(json.findings), /#2563eb/);

    const bad = (await client.callTool({
      name: "compare_screenshots",
      arguments: { reference: "missing.png", current: "cur.png" },
    })) as { isError?: boolean };
    assert.equal(bad.isError, true);
  } finally {
    await client.close();
    await cleanup(dir);
  }
});

test("get_findings returns the problems not shown, by offset or id, without a new inspection", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-mcp-more-"));
  // Two separate changes far apart: two problems.
  await writeFile(join(dir, "ref.png"), await makePng(300, 200, [
    { x: 10, y: 10, width: 50, height: 50, color: "#2563eb" },
    { x: 220, y: 130, width: 50, height: 50, color: "#16a34a" },
  ]));
  await writeFile(join(dir, "cur.png"), await makePng(300, 200, [
    { x: 10, y: 10, width: 50, height: 50, color: "#dc2626" },
    { x: 220, y: 130, width: 50, height: 50, color: "#facc15" },
  ]));
  const { transport, client } = startServer(dir);
  await client.connect(transport);
  try {
    const none = (await client.callTool({ name: "get_findings", arguments: {} })) as ToolResult;
    assert.equal(none.isError, true, "no report yet");
    const first = (await client.callTool({
      name: "compare_screenshots",
      arguments: { reference: "ref.png", current: "cur.png", reset: true, maxFindings: 1 },
    })) as ToolResult;
    const json = JSON.parse(first.content[1].text as string);
    assert.equal(json.counts.problems, 2, first.content[1].text);
    assert.equal(json.findings.length, 1);
    assert.match(json.more, /^1 more: get_findings/);
    const reportBefore = await readFile(join(dir, ".design-inspector", "history.json"), "utf8");

    const rest = (await client.callTool({ name: "get_findings", arguments: { offset: 1 } })) as ToolResult;
    assert.notEqual(rest.isError, true, textOf(rest));
    const restJson = JSON.parse(rest.content[0].text as string);
    assert.equal(restJson.problems, 2);
    assert.equal(restJson.returned, 1);
    assert.notEqual(restJson.findings[0].id, json.findings[0].id, "the one not shown");
    assert.equal(restJson.progress.status, "first-run");

    const byId = (await client.callTool({ name: "get_findings", arguments: { ids: [json.findings[0].id] } })) as ToolResult;
    assert.equal(JSON.parse(byId.content[0].text as string).findings[0].id, json.findings[0].id);
    // Reading does not add a round.
    assert.equal(await readFile(join(dir, ".design-inspector", "history.json"), "utf8"), reportBefore);
    const outside = (await client.callTool({ name: "get_findings", arguments: { outDir: "../elsewhere" } })) as ToolResult;
    assert.equal(outside.isError, true, "a report folder outside the project is refused");
  } finally {
    await client.close();
    await cleanup(dir);
  }
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("MCP inspect_design captures the page, tracks iterations and exits cleanly", { timeout: 120_000 }, async (t) => {
  try {
    await (await launchBrowser()).close();
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return t.skip("no browser");
  }
  const dir = await mkdtemp(join(tmpdir(), "di-mcp-inspect-"));
  // The history is keyed on the URL, so the page changes in place, as it would on a dev server.
  const fixture = await readFile("test/fixtures/page.html", "utf8");
  assert.match(fixture, /\|\| "ref"/);
  const pageFile = join(dir, "page.html");
  await writeFile(pageFile, fixture);
  const url = pathToFileURL(pageFile).href;
  const ref = await capturePage({ url, width: 640, height: 400, dom: false });
  await writeFile(join(dir, "ref.png"), ref.screenshot);

  const { transport, client } = startServer(dir);
  await client.connect(transport);
  let pid: number | null = null;
  try {
    pid = transport.pid;
    // `reference` resolves against the base dir and `url` reaches the capture.
    const same = (await client.callTool({
      name: "inspect_design",
      arguments: { reference: "ref.png", url, reset: true },
    })) as ToolResult;
    assert.notEqual(same.isError, true, JSON.stringify(same.content));
    const sameText = textOf(same);
    const sameJson = JSON.parse(same.content[1].text as string);
    assert.equal(sameJson.counts.findings, 0, sameText);
    assert.equal(sameJson.domAnalysis, undefined, "DOM analysis on (only a false value is sent)");
    assert.match(sameText, /Round 1\/6/, sameText);
    assert.ok(sameText.length < 900, `a clean result stays small (${sameText.length} chars)`);

    // Second call reuses the server's shared browser and continues the history.
    await writeFile(pageFile, fixture.replace('|| "ref"', '|| "move"'));
    const moved = (await client.callTool({
      name: "inspect_design",
      arguments: { reference: "ref.png", url },
    })) as ToolResult;
    assert.notEqual(moved.isError, true, JSON.stringify(moved.content));
    const movedText = textOf(moved);
    const movedJson = JSON.parse(moved.content[1].text as string);
    assert.ok(
      movedJson.findings.some((f: { category: string; element?: string }) => f.category === "position" && f.element === "section.panel"),
      movedText,
    );
    assert.match(movedText, /Round 2\/6/, movedText);
  } finally {
    // A server kept alive by its shared browser would hang here.
    await Promise.race([
      client.close(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("MCP client close timed out")), 15_000).unref()),
    ]);
  }
  try {
    if (pid !== null) {
      const deadline = Date.now() + 10_000;
      while (alive(pid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
      assert.equal(alive(pid), false, "the MCP server process must exit after the client closes");
    }
  } finally {
    await cleanup(dir);
  }
});
