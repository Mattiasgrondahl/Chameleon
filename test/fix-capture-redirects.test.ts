// Under the MCP host policy the tool follows redirects itself. What it sends and hands to the page
// must match what a browser does. Local server only; made-up names resolve through a table.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser, type CaptureOptions } from "../src/capture.js";
import { pinnedFetcher } from "../src/pinned.js";

const sri = (s: string) => `sha384-${createHash("sha384").update(s).digest("base64")}`;
const RELATIVE_CSS = `@import "extra.css"; #a{color:rgb(1,2,3)} #b{background:url(bg.png)}`;
const PLAIN_CSS = "#p{color:rgb(4,5,6)}";
const FILES: Record<string, [string, string]> = {
  "/v2/theme.css": ["text/css", RELATIVE_CSS],
  "/v2/extra.css": ["text/css", "#a{font-size:33px}"],
  "/v2/plain.css": ["text/css", PLAIN_CSS],
  "/v2/index.js": ["text/javascript", `import "./dep.js"; export const q = "no default";`],
  "/v2/dep.js": ["text/javascript", "window.dep = 'dep loaded'"],
  "/v2/classic.js": ["text/javascript", `window.K = "classic ran"; try { /* import x from "y" */ } catch {}`],
  "/v2/frame.html": ["text/html", `<!doctype html><body style="margin:0"><script>parent.postMessage(location.pathname + location.hash, "*")</script>`],
  "/v2/sandbox.html": ["text/html", `<!doctype html><body style="margin:0;background:rgb(0,200,0)">`],
};
const page = (body: string) => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">${body}</body>`;
const PAGES: Record<string, string> = {
  "/relative": page(
    `<link rel=stylesheet href="/r/theme.css"><p id=a>a</p><p id=o>-</p><p id=m>module waiting</p><p id=f>frame waiting</p>` +
      `<script>onmessage = (e) => { f.textContent = "frame " + e.data }; onload = () => { const s = getComputedStyle(a); o.textContent = s.color + " " + s.fontSize }</script>` +
      `<script type=module>import { q } from "/r/index.js"; m.textContent = "module " + q + ", " + window.dep</script>` +
      `<iframe src="/r/frame.html#part" width=20 height=20></iframe>`,
  ),
  "/careful": page(
    `<iframe sandbox src="/r/sandbox.html" style="border:0;display:block" width=100 height=100></iframe>` +
      `<link rel=stylesheet href="/r/plain.css" integrity="${sri(PLAIN_CSS)}" crossorigin><link rel=stylesheet href="/r/theme.css" integrity="${sri(RELATIVE_CSS)}" crossorigin>` +
      `<script src="/r/classic.js" crossorigin></script><p id=a>a</p><p id=p>p</p><p id=o>-</p>` +
      `<script>onload = () => { o.textContent = [window.K, getComputedStyle(p).color, getComputedStyle(a).color].join("; ") }</script>`,
  ),
  // The parser waits for the script, so the browser asks for the stylesheet before its element exists.
  "/ahead": page(
    `<script src="/slow.js"></script><link rel=stylesheet href="/r/theme.css" integrity="${sri(RELATIVE_CSS)}" crossorigin><p id=a>a</p><p id=o>-</p>` +
      `<script>onload = () => { o.textContent = getComputedStyle(a).color }</script>`,
  ),
};

interface Hit {
  host: string;
  path: string;
  method: string;
  body: string;
  headers: IncomingHttpHeaders;
}
let hits: Hit[] = [];
let port = 0;
let available = false;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const url = new URL(req.url ?? "/", "http://x");
    const path = url.pathname;
    hits.push({ host: (req.headers.host ?? "").split(":")[0], path, method: req.method ?? "", body, headers: req.headers });
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, *" };
    if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
    if (path.startsWith("/r/")) return res.writeHead(302, { ...cors, location: path.replace("/r/", "/v2/") }).end();
    if (path === "/post") return res.writeHead(Number(url.searchParams.get("status")), { location: "/landed" }).end();
    if (path === "/cross") return res.writeHead(302, { ...cors, location: url.searchParams.get("to") ?? "/" }).end();
    if (path === "/landed") return res.writeHead(200, { ...cors, "content-type": "text/plain" }).end("landed");
    if (path === "/slow.js") return void setTimeout(() => res.writeHead(200, { "content-type": "text/javascript" }).end("/* late */"), 700);
    const file = FILES[path];
    if (file) return res.writeHead(200, { ...cors, "content-type": file[0] }).end(file[1]);
    if (PAGES[path]) return res.writeHead(200, { "content-type": "text/html" }).end(PAGES[path]);
    if (path === "/run") {
      return res.writeHead(200, { "content-type": "text/html" }).end(page(`<p>run</p><script>document.cookie = "sid=COOKIEMARK"; ${url.searchParams.get("js")}</script>`));
    }
    res.writeHead(404).end();
  });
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

const capture = (path: string, extra: Partial<CaptureOptions> = {}) => {
  hits = [];
  return capturePage({ url: `http://127.0.0.1:${port}${path}`, width: 300, height: 300, reuseBrowser: true, waitMs: 300, allowHttpRequest: () => true, ...extra });
};
const run = (js: string, extra: Partial<CaptureOptions> = {}) => capture(`/run?js=${encodeURIComponent(js)}`, extra);
const texts = (r: Awaited<ReturnType<typeof capture>>) => r.elements.map((e) => e.text).filter((s) => s.length > 1);

test("relative addresses in a redirected stylesheet, module and frame resolve against the final address", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  // The first run has no host policy: the browser follows the redirects itself.
  for (const extra of [{ allowHttpRequest: undefined }, {}]) {
    const r = await capture("/relative", extra);
    assert.deepEqual(texts(r), ["rgb(1, 2, 3) 33px", "module no default, dep loaded", "frame /v2/frame.html#part"]);
    assert.ok(!r.warnings.some((w) => /extra\.css|dep\.js/.test(w)), r.warnings.join("\n"));
  }
});

test("a sandboxed frame, an integrity hash and a classic script keep working behind a redirect", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const r = await capture("/careful");
  assert.deepEqual(texts(r), ["classic ran; rgb(4, 5, 6); rgb(1, 2, 3)"]);
  const data = await sharp(r.screenshot).extract({ left: 50, top: 50, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  assert.deepEqual([...data], [0, 200, 0], "the sandboxed frame is drawn");
});

test("a stylesheet with an integrity hash is recognised before its element exists", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  assert.deepEqual(texts(await capture("/ahead")), ["rgb(1, 2, 3)"]);
});

test("a POST answered with 301, 302 or 303 goes on as a GET without a body; 307 stays a POST", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  await run(`for (const s of [301, 302, 303, 307]) fetch("/post?status=" + s, { method: "POST", headers: { "content-type": "application/json" }, body: '{"a":1}' })`);
  const landed = hits.filter((h) => h.path === "/landed");
  assert.deepEqual(landed.map((h) => `${h.method} ${h.body}`).sort(), ["GET ", "GET ", "GET ", 'POST {"a":1}']);
  for (const h of landed) assert.equal(h.headers["content-type"], h.method === "GET" ? undefined : "application/json");
});

test("credentials are not sent on to another origin", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const seen = () => hits.filter((h) => h.path === "/landed").map((h) => ({ host: h.host, auth: h.headers.authorization, cookie: h.headers.cookie }));
  const ask = (from: string, to: string) => `fetch("${from}/cross?to=" + encodeURIComponent("${to}/landed"), { headers: { authorization: "Bearer AUTHMARK" } })`;

  // Hosts Playwright fetches.
  await run(ask("", `http://localhost:${port}`));
  assert.deepEqual(seen(), [{ host: "localhost", auth: undefined, cookie: undefined }]);
  // The same origin keeps them.
  await run(ask("", ""));
  assert.deepEqual(seen(), [{ host: "127.0.0.1", auth: "Bearer AUTHMARK", cookie: "sid=COOKIEMARK" }]);
  // Hosts fetched through the pinned connection.
  const pinnedFetch = pinnedFetcher((h) => h.endsWith(".test"), () => false, async () => ["127.0.0.1"]);
  await run(ask(`http://cdn.test:${port}`, `http://other.test:${port}`), { pinnedFetch });
  assert.deepEqual(seen(), [{ host: "other.test", auth: undefined, cookie: undefined }]);
});

test("the request a redirected stylesheet leads to is checked like any other", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const r = await capture("/relative", { allowHttpRequest: (u) => u.pathname !== "/v2/extra.css" });
  assert.deepEqual(hits.filter((h) => h.path === "/v2/extra.css"), []);
  assert.ok(r.warnings.some((w) => /^Blocked 1 request/.test(w)), r.warnings.join("\n"));
});
