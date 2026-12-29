// Tests for the final-review fixes: outDir confinement, plugin examples root, isInside, wording,
// discover ordering, slow server, doctor and navigation error text.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { rm } from "node:fs/promises";
import { after, test } from "node:test";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { plainNavigationError } from "../src/capture.js";
import { confinePath } from "../src/confine.js";
import { findImages, findServers } from "../src/discover.js";
import { runDoctor } from "../src/doctor.js";
import { describeFinding, describeForUser, nextSteps, verdictLine } from "../src/report.js";
import { plainProblems } from "../src/mcp.js";
import type { CompareResult, Finding } from "../src/types.js";
import { makePng } from "./helpers.js";

const made: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "di-rfix-")));
  made.push(d);
  return d;
};
after(async () => {
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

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
  suggestion: "x",
  region: { x: 0, y: 0, width: 10, height: 10 },
  ...over,
});
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");
const resultWith = (findings: Finding[], over: Partial<CompareResult> = {}): CompareResult => ({
  canvas: { width: 10, height: 10 },
  referenceSize: { width: 10, height: 10 },
  currentSize: { width: 10, height: 10 },
  diffPixels: 0,
  totalPixels: 100,
  matchRatio: 1,
  regions: [],
  findings,
  domAnalysis: true,
  warnings: [],
  diffPng: png,
  referencePng: png,
  currentPng: png,
  ...over,
});

test("confinePath: a name that starts with two dots is inside, real traversal is not", () => {
  // As the disk spells it: the temporary folder can have a short name (RUNNER~1) or be a link.
  const base = realpathSync.native(tmp());
  assert.equal(confinePath("..foo", { baseDir: base }), join(base, "..foo"));
  assert.throws(() => confinePath("../x", { baseDir: base }), /Refused/);
  assert.throws(() => confinePath("..", { baseDir: base }), /Refused/);
});

function startServer(dir: string) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/cli.ts", "mcp"],
    env: { ...process.env, DESIGN_INSPECTOR_BASE_DIR: dir } as Record<string, string>,
  });
  return { transport, client: new Client({ name: "test", version: "0.0.0" }) };
}
type ToolResult = { isError?: boolean; content: { type: string; text?: string }[] };
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? "").join("\n");

test("MCP: a link at the default .design-inspector cannot send reports outside the project", async (t) => {
  const root = tmp();
  const proj = join(root, "proj");
  const outside = join(root, "outside");
  mkdirSync(proj);
  mkdirSync(outside);
  try {
    symlinkSync(outside, join(proj, ".design-inspector"), "junction"); // junction works without admin rights on Windows
  } catch {
    t.skip("cannot create a symlink or junction here");
    return;
  }
  writeFileSync(join(proj, "ref.png"), await makePng(40, 20, [{ x: 2, y: 2, width: 10, height: 10, color: "#2563eb" }]));
  writeFileSync(join(proj, "cur.png"), await makePng(40, 20, [{ x: 2, y: 2, width: 10, height: 10, color: "#dc2626" }]));
  const { transport, client } = startServer(proj);
  await client.connect(transport);
  try {
    const res = (await client.callTool({ name: "compare_screenshots", arguments: { reference: "ref.png", current: "cur.png", reset: true } })) as ToolResult;
    assert.equal(res.isError, true, textOf(res));
    assert.match(textOf(res), /Refused/);
    assert.equal(existsSync(join(outside, "report.json")), false);
  } finally {
    await client.close();
  }
});

test("MCP: the plugin's own examples folder can be read from another project folder", async () => {
  const proj = tmp();
  const example = resolve("examples/basic/reference.png");
  writeFileSync(join(proj, "cur.png"), await makePng(800, 500, [{ x: 2, y: 2, width: 10, height: 10, color: "#dc2626" }]));
  const { transport, client } = startServer(proj);
  await client.connect(transport);
  try {
    const res = (await client.callTool({ name: "compare_screenshots", arguments: { reference: example, current: "cur.png", reset: true } })) as ToolResult;
    assert.notEqual(res.isError, true, textOf(res));
    // Reports still go to the project, not the plugin folder.
    assert.ok(existsSync(join(proj, ".design-inspector", "report.json")));
    // A path elsewhere outside the project is still refused.
    const other = join(tmp(), "x.png");
    writeFileSync(other, "x");
    const bad = (await client.callTool({ name: "compare_screenshots", arguments: { reference: other, current: "cur.png" } })) as ToolResult;
    assert.equal(bad.isError, true);
  } finally {
    await client.close();
  }
});

test("wording: content lead is neutral, no doubled word, position values are not spliced", () => {
  const content = finding({ category: "content", property: undefined, expected: "Content as in the reference at this location", actual: '"Choose Pro" was not found in the reference within 160px' });
  const text = describeFinding(content);
  assert.match(text, /^This text or its box may be different \(div\.card\): "Choose Pro" was not found/);
  assert.doesNotMatch(text, /design has Content/);
  assert.match(describeFinding(finding({ property: "row-spacing" })), /^The row spacing is off/);
  assert.match(describeFinding(finding({ property: "margin-top", expected: "16px less space before p", actual: "top-left (180, 232)" })), /your page has it at \(180, 232\)$/);
});

test("forUser wording: no selector, says which number is the rough guess, big findings before small ones", () => {
  const est = finding({ basis: "estimated", confidence: "low" });
  assert.equal(
    describeForUser(est),
    "The padding left is off: the design has padding 24px; your page has padding 8px (the design's number is a rough guess read off the image; your page's number is exact)",
  );
  assert.doesNotMatch(describeForUser(finding()), /div\.card/);
  // Selectors with nested parentheses are removed too (found in the 2026-12-16 MCP run).
  const nested = finding({ element: "div.card:nth-of-type(1) > span.btn" });
  assert.doesNotMatch(describeForUser(nested), /nth-of-type|span\.btn/);
  // Pixel-only: no element or property, so the whole value is a rough guess.
  const px = finding({ element: undefined, property: undefined, category: "visual-difference", basis: "estimated",
    expected: "Reference region averages #f0f0f9; the differing pixels are #ccd3ef", actual: "Implementation region averages #f5edf1; the differing pixels are #e3c5ce" });
  assert.equal(describeForUser(px), "This area looks different from the design: the changed pixels are about #ccd3ef in the design and #e3c5ce on your page (rough guess, check by eye)");
  // The same sentence on two elements is said once, with a count.
  const twice = plainProblems([finding({ element: "div.card:nth-of-type(1)" }), finding({ element: "div.card:nth-of-type(2)" })]);
  assert.equal(twice.length, 1);
  assert.match(twice[0], /\[in 2 places\]$/);
  // A box that is not text gets a neutral lead.
  const box = finding({ category: "content", property: undefined, element: "div.avatar", actual: "Element was not found in the reference within 160px" });
  assert.equal(describeFinding(box), "This part may have moved, changed or be missing (div.avatar): it was not found within 160px of its place in the design");
});

test("verdict and next steps: no false match claim, regression wins over empty fix list", () => {
  assert.equal(verdictLine(resultWith([])), "No differences found");
  assert.match(verdictLine(resultWith([], { warnings: ["w"] })), /read the warnings first/);
  const progress = { status: "regressed", iteration: 2, maxIterations: 6, shouldContinue: true, reason: "r", resolved: [], introduced: [] } as never;
  const steps = nextSteps(resultWith([finding({ severity: "low" })]), progress);
  assert.match(steps[0], /Undo the last change/);
  const limit = { ...(progress as object), status: "limit-reached", shouldContinue: false } as never;
  assert.match(nextSteps(resultWith([finding()]), limit, "agent")[0], /tell the user/);
  assert.doesNotMatch(nextSteps(resultWith([finding()]), limit, "user").join(" "), /tell the user/);
});

test("plainNavigationError: ERR_SSL_PROTOCOL_ERROR points at http, a bad certificate stays a certificate message", () => {
  const url = new URL("https://localhost:3000/");
  assert.match(plainNavigationError("net::ERR_SSL_PROTOCOL_ERROR at https://localhost:3000/", url) ?? "", /plain http/);
  assert.match(plainNavigationError("net::ERR_CERT_AUTHORITY_INVALID at https://localhost:3000/", url) ?? "", /certificate/);
});

test("findImages: a design is found even when a big build folder is walked first", async () => {
  const d = tmp();
  for (let i = 0; i < 250; i++) {
    const p = join(d, "cache", "media", `img${String(i).padStart(3, "0")}.png`);
    mkdirSync(join(d, "cache", "media"), { recursive: true });
    await sharp({ create: { width: 32, height: 32, channels: 3, background: "#ddd" } }).png().toFile(p);
  }
  mkdirSync(join(d, ".next", "static"), { recursive: true });
  await sharp({ create: { width: 900, height: 700, channels: 3, background: "#eee" } }).png().toFile(join(d, ".next", "static", "big.png"));
  mkdirSync(join(d, "designs"), { recursive: true });
  await sharp({ create: { width: 1440, height: 900, channels: 3, background: "#fff" } }).png().toFile(join(d, "designs", "home-mockup.png"));
  const found = await findImages(d);
  assert.deepEqual(found.map((f) => f.relPath), ["designs/home-mockup.png"]);
});

test("findServers: a server that answers slowly, or stalls its body, still counts as running", async () => {
  const slow = http.createServer((_req, res) => setTimeout(() => res.end("<title>slow</title>"), 600));
  const stall = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.write("<html>"); // headers sent, body never finished
  });
  await Promise.all([slow, stall].map((s) => new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok))));
  try {
    const ports = [slow, stall].map((s) => (s.address() as AddressInfo).port);
    const r = await findServers(tmp(), { extraPorts: ports });
    for (const p of ports) assert.ok(r.servers.some((s) => s.port === p && s.running), `port ${p} should be running`);
  } finally {
    stall.closeAllConnections();
    slow.closeAllConnections();
    slow.close();
    stall.close();
  }
});

test("doctor: a missing base folder is reported, not created; a tiny browser limit prints ms", { timeout: 60_000 }, async () => {
  const d = tmp();
  const missing = join(d, "nonexist", "deeper");
  const r = await runDoctor({ baseDir: missing, browserTimeoutMs: 1 });
  const folder = r.checks.find((c) => c.name === "Report folder");
  assert.equal(folder?.ok, false);
  assert.equal(existsSync(missing), false);
  const browser = r.checks.find((c) => c.name === "Browser");
  assert.doesNotMatch(browser?.detail ?? "", /0\.001/);
});
