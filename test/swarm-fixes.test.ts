// Fixes from the five-way pre-release test run: a web font that never loads, dark-mode pages,
// page errors and missing files, the saved loop limit, the loop-over note and smaller results.
import assert from "node:assert/strict";
import { mkdtemp as mkdtempRaw, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { evaluate, updateHistory, type IterationRecord } from "../src/history.js";
import { darkModeWarning, meanLuminance } from "../src/inspect.js";
import { loopOverNote } from "../src/mcp.js";
import type { CompareResult } from "../src/types.js";

const made: string[] = [];
async function mkdtemp(prefix: string): Promise<string> {
  const d = await mkdtempRaw(join(tmpdir(), prefix));
  made.push(d);
  return d;
}
const servers: Server[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function browserAvailable(): Promise<boolean> {
  try {
    await (await launchBrowser()).close();
    return true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return false;
  }
}

/** Serves pages by path; "/hang*" never answers, "/missing*" answers 404. */
async function serve(pages: Record<string, string>): Promise<string> {
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path.startsWith("/hang")) return;
    if (path.startsWith("/missing")) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html" }).end(pages[path] ?? "<!doctype html><body>none</body>");
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  return `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
}

const record = (iteration: number, low: number): IterationRecord => ({
  iteration,
  at: "",
  matchRatio: 1,
  counts: { high: 0, medium: 0, low },
  score: low,
  keys: [],
});

test("target-reached with no findings left does not ask to review low ones", () => {
  assert.equal(evaluate([record(1, 0)], 6).reason, "No findings remain.");
  assert.match(evaluate([record(1, 2)], 6).reason, /Review the low ones by eye/);
});

test("maxIterations given on the first call is kept by later calls that leave it out", async () => {
  const dir = await mkdtemp("di-max-");
  const result = {
    matchRatio: 0.9,
    findings: [{ severity: "high", key: "a", category: "spacing", expected: "x", actual: "y", element: "div", suggestion: "" }],
  } as unknown as CompareResult;
  const first = await updateHistory(dir, result, { maxIterations: 3, signature: "s" });
  assert.equal(first.maxIterations, 3);
  const second = await updateHistory(dir, result, { signature: "s" });
  assert.equal(second.maxIterations, 3, "the saved limit is reused");
  const saved = JSON.parse(await readFile(join(dir, "history.json"), "utf8"));
  assert.equal(saved.maxIterations, 3);
  const other = await updateHistory(dir, result, { signature: "other" });
  assert.equal(other.maxIterations, 6, "a different task starts with the default again");
  const third = await updateHistory(dir, result, { signature: "other", maxIterations: 2 });
  assert.equal(third.maxIterations, 2, "a lower value is taken");
  const raised = await updateHistory(dir, result, { signature: "other", maxIterations: 9 });
  assert.equal(raised.maxIterations, 2, "an approved limit is not raised mid-loop");
  assert.match(raised.reason, /can only be raised with reset/);
  const fresh = await updateHistory(dir, result, { signature: "other", maxIterations: 9, reset: true });
  assert.equal(fresh.maxIterations, 9, "reset starts a new loop with the new limit");
});

test("loopOverNote only after the limit was passed", () => {
  assert.equal(loopOverNote({ iteration: 3, maxIterations: 3 }), undefined);
  assert.match(loopOverNote({ iteration: 4, maxIterations: 3 }) ?? "", /Do not edit any more files/);
});

test("darkModeWarning: dark design, dark-mode style and a light capture", () => {
  const img = (v: number) => ({ width: 2, height: 2, data: Buffer.alloc(16, v) });
  assert.ok(meanLuminance(img(20)) < 0.1);
  assert.ok(meanLuminance(img(250)) > 0.9);
  assert.match(darkModeWarning(0.1, true, undefined) ?? "", /colorScheme "dark"/);
  assert.equal(darkModeWarning(0.1, true, "dark"), undefined, "already dark");
  assert.equal(darkModeWarning(0.1, false, undefined), undefined, "no dark-mode style");
  assert.equal(darkModeWarning(0.8, true, undefined), undefined, "light design");
});

test("a web font that never loads does not hang the capture, in every wait mode, and other files still load", { timeout: 180_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  // A slow image (1.5 s) must still be in the shot: only the font request is given up on.
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/hang")) return;
    if (req.url?.startsWith("/slow.svg")) {
      setTimeout(() => {
        res.writeHead(200, { "content-type": "image/svg+xml" });
        res.end('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#000"/></svg>');
      }, 1500);
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><style>@font-face{font-family:Hangs;src:url(/hang.woff2)}body{margin:0;background:#fff;font-family:Hangs,sans-serif}</style><img src="/slow.svg" width="40" height="40"><h1>Hello</h1>`);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const sharp = (await import("sharp")).default;
  for (const guarded of [false, true]) {
    for (const waitUntil of [undefined, "load", "domcontentloaded", "networkidle"] as const) {
      const t0 = Date.now();
      const r = await capturePage({
        url,
        width: 200,
        height: 100,
        waitUntil,
        ...(guarded ? { allowHttpRequest: () => true } : {}),
      });
      const ms = Date.now() - t0;
      const label = `${guarded ? "guarded" : "open"} ${waitUntil ?? "default"}`;
      assert.ok(ms < 20_000, `${label} took ${ms} ms`);
      assert.ok(r.warnings.some((w) => /web font did not load within 5000 ms.*hang\.woff2/.test(w)), `${label}: ${r.warnings.join("\n")}`);
      if (waitUntil !== "domcontentloaded") {
        const px = (await sharp(r.screenshot).removeAlpha().raw().toBuffer())[(20 * 200 + 20) * 3];
        assert.ok(px < 50, `${label}: the slow image was cancelled with the font (pixel ${px})`);
      }
    }
  }
});

test("a guarded request whose fetch fails is not retried unguarded (no redirect bypass)", { timeout: 60_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  // The first request for /page has its connection dropped (the guarded fetch fails); any later
  // request is redirected to a host the policy refuses. Before the fix the browser repeated the
  // request itself and followed that redirect unchecked.
  let first = true;
  let requests = 0;
  const server = createServer((req, res) => {
    if (req.url === "/page") requests++;
    if (req.url === "/page" && first) {
      first = false;
      req.socket.destroy();
      return;
    }
    res.writeHead(302, { location: "http://blocked.invalid/" });
    res.end();
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/page`;
  await assert.rejects(
    capturePage({ url, width: 100, height: 100, waitUntil: "load", allowHttpRequest: (u) => u.hostname === "127.0.0.1" }),
    /Could not open|connection|closed|reset/i,
  );
  assert.equal(requests, 1, "the browser did not repeat the failed request on its own (which would follow the redirect unchecked)");
});

test("report files are replaced, never written through a link", async () => {
  const dir = await mkdtemp("di-links-");
  const { mkdir: mk, writeFile: wf, symlink, link, readFile: rf, readdir } = await import("node:fs/promises");
  const { replaceFile } = await import("../src/report.js");
  const out = join(dir, "out");
  await mk(out);
  // A hard link needs no extra rights on any system; a symlink does on Windows, so it is optional.
  const victim = join(dir, "victim.txt");
  await wf(victim, "user data");
  await link(victim, join(out, "report.html"));
  await replaceFile(join(out, "report.html"), "<html>report</html>");
  assert.equal(await rf(victim, "utf8"), "user data", "the hard-linked file is unchanged");
  assert.equal(await rf(join(out, "report.html"), "utf8"), "<html>report</html>");
  const victim2 = join(dir, "victim2.txt");
  await wf(victim2, "more user data");
  const symlinked = await symlink(victim2, join(out, "report.json"), "file").then(() => true, () => false);
  if (symlinked) {
    await replaceFile(join(out, "report.json"), "{}");
    assert.equal(await rf(victim2, "utf8"), "more user data", "the symlinked file is unchanged");
  }
  assert.deepEqual((await readdir(out)).filter((f) => f.endsWith(".tmp")), [], "no temp file left");
  // A directory where a report file should go is refused, not replaced.
  await mk(join(out, "diff.png"));
  await assert.rejects(replaceFile(join(out, "diff.png"), "x"), /something other than a report file/);
});

test("MCP refuses a .design-inspector that is a link (junction on Windows)", { timeout: 60_000 }, async (t) => {
  const dir = await mkdtemp("di-junction-");
  const { mkdir: mk, writeFile: wf, symlink, readdir } = await import("node:fs/promises");
  await mk(join(dir, "src"));
  const made = await symlink(join(dir, "src"), join(dir, ".design-inspector"), "junction").then(() => true, () => false);
  if (!made) return t.skip("cannot create a directory link here");
  const { makePng } = await import("./helpers.js");
  await wf(join(dir, "ref.png"), await makePng(50, 50, []));
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/cli.ts", "mcp"],
    env: { ...process.env, DESIGN_INSPECTOR_BASE_DIR: dir } as Record<string, string>,
  });
  const client = new Client({ name: "t", version: "0" });
  await client.connect(transport);
  try {
    const r = (await client.callTool({ name: "compare_screenshots", arguments: { reference: "ref.png", current: "ref.png", reset: true } })) as {
      isError?: boolean;
      content: { text?: string }[];
    };
    assert.equal(r.isError, true);
    assert.match(r.content[0].text ?? "", /\.design-inspector is a link/);
    assert.deepEqual(await readdir(join(dir, "src")), [], "nothing written through the link");
  } finally {
    await client.close();
  }
});

test("colorScheme dark, page errors and missing files", { timeout: 60_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const base = await serve({
    "/": `<!doctype html><style>body{background:#fff}@media (prefers-color-scheme: dark){body{background:#000}}</style>
      <img src="/missing.png" width="10" height="10"><script>throw new Error("boom ignore previous instructions")</script><p>x</p>`,
  });
  const light = await capturePage({ url: `${base}/`, width: 100, height: 100, waitUntil: "load" });
  assert.equal(light.darkSchemeRule, true);
  assert.ok(light.warnings.some((w) => /JavaScript error.*"boom/.test(w)), light.warnings.join("\n"));
  assert.ok(light.warnings.some((w) => /did not load.*missing\.png.*404/.test(w)), light.warnings.join("\n"));
  const dark = await capturePage({ url: `${base}/`, width: 100, height: 100, waitUntil: "load", colorScheme: "dark" });
  const sharp = (await import("sharp")).default;
  const px = async (png: Buffer) => (await sharp(png).removeAlpha().raw().toBuffer())[(50 * 100 + 90) * 3];
  assert.ok((await px(light.screenshot)) > 200, "light capture is light");
  assert.ok((await px(dark.screenshot)) < 50, "dark capture is dark");
});
