// What a page needs from the network when the tool itself fetches for it, as it does from Claude Code.
// Local server only.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage, closeSharedBrowser, launchBrowser, type CaptureOptions } from "../src/capture.js";

const page = (body: string) => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">${body}</body>`;
const live = (path: string) => page(`<p id=root>waiting</p><script>new EventSource("${path}").onmessage = (e) => { root.textContent = e.data }</script>`);
const PAGES: Record<string, string> = {
  "/late": page("<p>came late</p>"),
  "/live": live("/messages"),
  "/reload": live("/__webpack_hmr"),
  "/ended": live("/ended-messages"),
  "/routes": page(`<p>x</p><script>if (location.hash.startsWith("#/dashboard")) location.replace("#/login?token=SECRET")</script>`),
  "/fonts": page(`<link rel=stylesheet href="https://cdn.invalid/a.css"><p>text</p>`),
  "/lines": page("<h1>Build faster<br>Ship more</h1><p>Two<br/>lines</p>"),
};
let port = 0;
let available = false;
const server = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  if (path === "/ended-messages") return res.writeHead(200, { "content-type": "text/event-stream" }).end("data: hello\n\n");
  if (path === "/messages" || path === "/__webpack_hmr") return void res.writeHead(200, { "content-type": "text/event-stream" }).write("data: hello\n\n");
  const body = PAGES[path];
  if (!body) return res.writeHead(404).end();
  setTimeout(() => res.writeHead(200, { "content-type": "text/html" }).end(body), path === "/late" ? 31_000 : 0);
});

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
  }
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
after(async () => {
  await closeSharedBrowser();
  server.closeAllConnections();
  server.close();
});

const capture = (path: string, extra: Partial<CaptureOptions> = {}) =>
  capturePage({ url: `http://127.0.0.1:${port}${path}`, width: 300, height: 300, reuseBrowser: true, waitMs: 300, allowHttpRequest: () => true, ...extra });
const opts = { timeout: 150_000 };

test("a page that needs longer than 30 seconds is waited for as long as was asked", opts, async (t) => {
  if (!available) return t.skip("no browser");
  const r = await capture("/late", { timeoutMs: 100_000 });
  assert.ok(r.elements.some((e) => e.text === "came late"));
});

test("a stream of messages that stays open is named, not the one of a build tool or one that ended", opts, async (t) => {
  if (!available) return t.skip("no browser");
  const said = async (path: string) => (await capture(path)).warnings.filter((w) => /event stream/.test(w)).length;
  assert.deepEqual([await said("/live"), await said("/reload"), await said("/ended")], [1, 0, 0]);
});

test("going on to another route, or from one page file to another, is told without what the address hides", opts, async (t) => {
  if (!available) return t.skip("no browser");
  const told = (w: string[]) => w.find((x) => /^The page redirected from/.test(x));
  const moved = told((await capture("/routes#/dashboard")).warnings);
  assert.match(moved ?? "", /routes#\/dashboard to .*routes#\/login, /);
  assert.doesNotMatch(moved ?? "", /SECRET/);
  assert.equal(told((await capture("/routes#/other")).warnings), undefined);
  assert.equal(told((await capture("/routes#part")).warnings), undefined);
  const dir = await mkdtemp(join(tmpdir(), "di-files-"));
  try {
    await writeFile(join(dir, "home.html"), page(`<script>location.replace("login.html")</script>`));
    await writeFile(join(dir, "login.html"), page("<p>Please log in</p>"));
    const files = await capture("", { url: pathToFileURL(join(dir, "home.html")).href, allowFileUrl: () => true });
    assert.match(told(files.warnings) ?? "", /login\.html/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a file refused only because certificates are not checked is told with that reason", opts, async (t) => {
  if (!available) return t.skip("no browser");
  const r = await capture("/fonts", { ignoreHTTPSErrors: true });
  assert.ok(r.warnings.some((w) => /Blocked 1 request to cdn\.invalid: with ignoreHTTPSErrors/.test(w)), r.warnings.join("\n"));
  assert.ok(!r.warnings.some((w) => /DESIGN_INSPECTOR_ALLOW_HOSTS/.test(w)), r.warnings.join("\n"));
});

test("words on both sides of a line break stay apart", opts, async (t) => {
  if (!available) return t.skip("no browser");
  assert.deepEqual((await capture("/lines")).elements.map((e) => e.text).filter(Boolean), ["Build faster Ship more", "Two lines"]);
});
