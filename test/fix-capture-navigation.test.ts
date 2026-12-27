// Pages that open a popup, move to another address by themselves, or are redirected by the server.
// Local 127.0.0.1 servers only.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { capturePage, closeSharedBrowser, launchBrowser, type CaptureOptions } from "../src/capture.js";
import { makePng } from "./helpers.js";

let available = false;
let dir = "";
let origin = "";
let other = "";
const hits: string[] = [];
const otherHits: string[] = [];

const html = (body: string) => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">${body}</body>`;
const PAGES: Record<string, string> = {
  "/plain": "<p>plain page</p>",
  "/popup": "<p>opener</p><script>window.open('/popup-target')</script>",
  "/popup-blank": "<p>opener</p><script>const w = window.open('about:blank'); if (w) w.location = '/final'</script>",
  "/js-0": "<p>splash</p><script>onload = () => setTimeout(() => location.assign('/final'), 0)</script>",
  "/js-200": "<p>splash</p><script>onload = () => setTimeout(() => location.assign('/final'), 200)</script>",
  "/meta": '<meta http-equiv="refresh" content="0;url=/final"><p>splash</p>',
  "/inline": "<p>splash</p><script>location.replace('/final')</script>",
  "/hash": "<p>splash</p><script>onload = () => setTimeout(() => location.assign('/final#/settings'), 0)</script>",
  "/direct": "<p>splash</p><script>onload = () => setTimeout(() => location.assign('/final/'), 0)</script>",
  "/errors": "<p>splash</p><script>onload = () => setTimeout(() => location.assign('/final/'), 0); throw new Error('splash broke')</script>",
  "/refused": "<p>splash</p><script>onload = () => setTimeout(() => location.assign('/to-other'), 0)</script>",
  "/final/": "<p>final page</p><p id=h></p><script>h.textContent = 'hash=' + location.hash</script>",
  "/login": "<p>Sign in</p>",
  "/spa": "<p>Sign in</p><script>onload = () => history.replaceState(null, '', '/login?next=%2Fspa')</script>",
  "/query": "<p>same page</p><script>history.replaceState(null, '', '/query?tab=1#top')</script>",
  "/folder/": "<p>folder</p>",
};
const REDIRECTS: Record<string, string> = {
  "/final": "/final/",
  "/gate": "/login?next=%2Fgate&token=SECRETTOKEN",
  "/folder": "/folder/",
};

const listen = async (server: ReturnType<typeof createServer>) => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const otherServer = createServer((req, res) => {
  otherHits.push(req.url ?? "");
  res.end("must not be reached");
});
const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  hits.push(path);
  const to = path === "/to-other" ? `${other}/page` : REDIRECTS[path];
  if (to) return res.writeHead(302, { location: to }).end();
  if (!PAGES[path]) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "text/html" }).end(html(PAGES[path]));
});

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-fix-nav-"));
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
  }
  other = await listen(otherServer);
  origin = await listen(server);
});
after(async () => {
  await closeSharedBrowser();
  for (const s of [server, otherServer]) {
    s.closeAllConnections();
    s.close();
  }
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const guarded = { allowHttpRequest: (u: URL) => u.origin === origin };
const capture = (path: string, extra: Partial<CaptureOptions> = {}) =>
  capturePage({ url: origin + path, width: 300, height: 200, reuseBrowser: true, ...extra });
const texts = (r: Awaited<ReturnType<typeof capture>>) => r.elements.map((e) => e.text).filter(Boolean);

test("a popup opened while the page loads does not end the MCP server", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  await writeFile(join(dir, "ref.png"), await makePng(300, 200));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/cli.ts", "mcp"],
    env: { ...process.env, DESIGN_INSPECTOR_BASE_DIR: dir } as Record<string, string>,
  });
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(transport);
  try {
    hits.length = 0;
    for (const path of ["/popup", "/popup-blank", "/plain"]) {
      const res = (await client.callTool({ name: "inspect_design", arguments: { reference: "ref.png", url: origin + path, reset: true } })) as {
        isError?: boolean;
      };
      assert.notEqual(res.isError, true, `${path}: ${JSON.stringify(res)}`);
    }
    assert.ok(!hits.includes("/popup-target") && !hits.includes("/final"), `a popup is never loaded: ${hits.join(" ")}`);
  } finally {
    await client.close();
  }
});

for (const [mode, options] of [["guarded", guarded], ["unguarded", {}]] as const) {
  test(`a page that opens another address by itself is captured at the new address (${mode})`, { timeout: 180_000 }, async (t) => {
    if (!available) return t.skip("no browser");
    for (const path of ["/js-0", "/js-200", "/meta", "/inline", "/direct"]) {
      const r = await capture(path, options);
      assert.ok(texts(r).includes("final page"), `${path}: ${texts(r)} ${r.warnings}`);
    }
    // Without the network-idle wait the page is replaced while the capture steps run.
    for (let i = 0; i < 3; i++) {
      const r = await capture("/js-0", { ...options, waitUntil: "load" });
      assert.ok(texts(r).includes("final page"), `load: ${texts(r)} ${r.warnings}`);
    }
  });
}

test("a redirect met while the page is still loading does not wait for the timeout", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  await capture("/plain", guarded); // the browser is running before the clock starts
  const start = Date.now();
  const r = await capture("/inline", { ...guarded, timeoutMs: 25_000 });
  assert.ok(texts(r).includes("final page"));
  assert.ok(Date.now() - start < 20_000, `${Date.now() - start} ms`);
});

test("the #fragment survives a guarded redirect", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  assert.ok(texts(await capture("/final#/settings", guarded)).includes("hash=#/settings"));
  assert.ok(texts(await capture("/hash", guarded)).includes("hash=#/settings"));
});

test("a page that sends itself to a refused address is blocked, with the warning", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const r = await capture("/refused", { ...guarded, waitMs: 300 });
  assert.ok(r.warnings.some((w) => /Blocked \d+ requests? to/.test(w)), r.warnings.join("\n"));
  assert.match(r.warnings[0], /browser's error page was captured/);
  assert.deepEqual(otherHits, []);
});

test("errors of a page that was replaced are not reported for the new one", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const r = await capture("/errors");
  assert.ok(texts(r).includes("final page"));
  assert.ok(!r.warnings.some((w) => /splash broke/.test(w)), r.warnings.join("\n"));
});

test("a page that never stops opening new documents says so in plain words", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  // It reloads itself every 30 ms, so no attempt finishes on one document.
  const loop = createServer((_req, res) =>
    res.writeHead(200, { "content-type": "text/html" }).end(html("<p>x</p><script>setTimeout(() => location.reload(), 30)</script>")),
  );
  const url = await listen(loop);
  try {
    const said = await capturePage({ url, width: 200, height: 100, reuseBrowser: true, waitUntil: "load", waitMs: 300 }).then(
      (r) => r.warnings.join("\n"),
      (err: Error) => err.message,
    );
    assert.match(said, /keeps opening new documents/);
    assert.doesNotMatch(said, /Execution context/);
  } finally {
    loop.closeAllConnections();
    loop.close();
  }
});

test("a capture that ended on another page says which one, first", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  for (const options of [guarded, {}]) {
    const r = await capture("/gate", options);
    assert.match(r.warnings[0] ?? "", /^The page redirected from \S+\/gate to \S+\/login[^ ]*, so the findings/);
    assert.ok(!/SECRETTOKEN|next=/.test(r.warnings.join("\n")), r.warnings.join("\n"));
  }
  const spa = await capture("/spa");
  assert.match(spa.warnings[0] ?? "", /^The page redirected from \S+\/spa to \S+\/login[^ ]*, so the findings/);
  // A trailing slash, a query and a fragment do not make it another page.
  for (const path of ["/folder", "/query", "/plain?x=1#y"]) assert.deepEqual((await capture(path)).warnings, [], path);
});
