// Resources from public names are fetched with the address check inside the connection, so a DNS
// answer that changes between the check and the fetch (DNS rebinding) cannot reach a private
// address. Nothing here asks a real DNS server: the resolver is a table in the test, and the only
// server is on 127.0.0.1 (made-up public names in the table point at it).
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { hostAllowed, pinsHost, refusedAddress, resolvesToRefused, subresourceAllowed, type HostResolver } from "../src/confine.js";
import { pinnedFetcher, PinnedRefusal } from "../src/pinned.js";

after(() => closeSharedBrowser());

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function listen(server: Server): Promise<number> {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as { port: number }).port;
}

/** A resolver from a table; a name with several answers gives them one per call, the last repeating. */
function tableResolver(table: Record<string, string[][]>, asked: string[] = []): HostResolver {
  const calls = new Map<string, number>();
  return async (host) => {
    asked.push(host);
    const answers = table[host];
    if (!answers) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    const n = calls.get(host) ?? 0;
    calls.set(host, n + 1);
    return answers[Math.min(n, answers.length - 1)];
  };
}

test("which hosts are pinned, and which addresses a pinned name may not lead to", () => {
  assert.equal(pinsHost("cdn.example.com", []), true);
  assert.equal(pinsHost("CDN.Example.com.", []), true);
  assert.equal(pinsHost("localhost", []), false);
  assert.equal(pinsHost("app.localhost", []), false);
  assert.equal(pinsHost("93.184.216.34", []), false, "a literal is judged as written");
  assert.equal(pinsHost("[::1]", []), false);
  assert.equal(pinsHost("assets.example.com", ["assets.example.com"]), false, "listed hosts are trusted by name");
  for (const a of ["10.0.0.5", "172.16.0.1", "192.168.1.1", "100.64.0.1", "169.254.169.254", "0.0.0.0", "fd00::1", "fe80::1", "::ffff:10.0.0.8"]) {
    assert.equal(refusedAddress(a), true, a);
  }
  for (const a of ["93.184.216.34", "127.0.0.1", "::1", "2606:2800:220:1:248:1893:25c8:1946"]) assert.equal(refusedAddress(a), false, a);
});

test("a pinned fetch connects to the checked address, decodes the body and keeps the name", async () => {
  const hits: { host?: string; encoding?: string; cookie?: string; method?: string; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      hits.push({ host: req.headers.host, encoding: req.headers["accept-encoding"], cookie: req.headers.cookie, method: req.method, body });
      res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip", "x-extra": "kept" });
      res.end(gzipSync(Buffer.from("hello from the pinned path")));
    });
  });
  const port = await listen(server);
  try {
    const asked: string[] = [];
    const fetch = pinnedFetcher((h) => pinsHost(h, []), refusedAddress, tableResolver({ "cdn.public.test": [["127.0.0.1"]] }, asked));
    const r = await fetch(new URL(`http://cdn.public.test:${port}/a.txt`), {
      method: "POST",
      headers: { cookie: "a=1", host: "spoofed.test", "accept-encoding": "identity", ":authority": "x" },
      body: Buffer.from("payload"),
      timeoutMs: 5000,
    });
    assert.ok(r);
    assert.equal(r.status, 200);
    assert.equal(r.body.toString(), "hello from the pinned path");
    assert.equal(r.headers["x-extra"], "kept");
    assert.equal(r.headers["content-encoding"], undefined, "the body is decoded, so the header goes");
    assert.deepEqual(hits, [{ host: `cdn.public.test:${port}`, encoding: "gzip, deflate, br", cookie: "a=1", method: "POST", body: "payload" }]);
    assert.deepEqual(asked, ["cdn.public.test"], "one lookup, inside the connection");
    // Hosts that are not pinned are left to the browser's usual path.
    assert.equal(await fetch(new URL(`http://127.0.0.1:${port}/`), { method: "GET", headers: {}, timeoutMs: 1000 }), null);
    assert.equal(await fetch(new URL(`http://localhost:${port}/`), { method: "GET", headers: {}, timeoutMs: 1000 }), null);
  } finally {
    server.close();
  }
});

test("a pinned name that leads to a refused address never connects", async () => {
  let connections = 0;
  const server = createServer((_req, res) => res.end("must not be reached"));
  server.on("connection", () => connections++);
  const port = await listen(server);
  try {
    const fetch = pinnedFetcher(
      (h) => pinsHost(h, []),
      refusedAddress,
      tableResolver({ "intranet.test": [["10.1.2.3"]], "mixed.test": [["127.0.0.1", "192.168.0.9"]], "meta.test": [["169.254.169.254"]] }),
    );
    for (const host of ["intranet.test", "mixed.test", "meta.test"]) {
      await assert.rejects(
        fetch(new URL(`http://${host}:${port}/`), { method: "GET", headers: {}, timeoutMs: 5000 }),
        (err: unknown) => err instanceof PinnedRefusal && err.host === `${host}:${port}`,
        host,
      );
    }
    assert.equal(connections, 0);
  } finally {
    server.close();
  }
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

test("in a capture, a name that changes its answer after the check is still refused", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const hits: string[] = [];
  let port = 0;
  const server = createServer((req, res) => {
    hits.push(`${req.headers.host} ${req.url}`);
    if (req.url?.endsWith(".png")) {
      res.setHeader("content-type", "image/png");
      return res.end(PNG);
    }
    res.setHeader("content-type", "text/html");
    res.end(
      `<!doctype html><body style="margin:0;background:#fff">` +
        `<img src="http://cdn.public.test:${port}/public.png" width="10" height="10">` +
        `<img src="http://rebind.test:${port}/rebound.png" width="10" height="10"><p>page</p></body>`,
    );
  });
  port = await listen(server);
  // rebind.test answers with an allowed address (loopback here) to the check before the request,
  // and with a private one to the connection itself.
  const resolve = tableResolver({ "cdn.public.test": [["127.0.0.1"]], "rebind.test": [["127.0.0.1"], ["10.9.9.9"]] });
  try {
    const page = await capturePage({
      url: `http://127.0.0.1:${port}/`,
      width: 200,
      height: 100,
      reuseBrowser: true,
      waitUntil: "load",
      waitMs: 300,
      allowHttpRequest: (u) => subresourceAllowed(u.hostname, []),
      refuseResolvedHost: (host) => resolvesToRefused(host, [], resolve),
      pinnedFetch: pinnedFetcher((h) => pinsHost(h, []), refusedAddress, resolve),
    });
    const blocked = page.warnings.find((w) => /^Blocked \d+ requests? to/.test(w));
    assert.ok(blocked, page.warnings.join("\n"));
    assert.match(blocked, /Blocked 1 request/);
    assert.match(blocked, new RegExp(`rebind\\.test:${port}`));
    // The public name was fetched through the pinned connection (the browser could not have
    // resolved the made-up name), and the rebound one never reached the server.
    assert.ok(hits.includes(`cdn.public.test:${port} /public.png`), hits.join("\n"));
    assert.deepEqual(hits.filter((h) => h.includes("rebound")), []);
  } finally {
    server.close();
  }
});

test("in a capture, WebSockets follow allowWebSocket, not the resource rule", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  let port = 0;
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><body><p>page</p><script>try { new WebSocket("ws://socket.public.test:${port}/live"); } catch (e) {}</script></body>`);
  });
  port = await listen(server);
  try {
    assert.equal(subresourceAllowed("socket.public.test", []), true, "the resource rule would allow it");
    const page = await capturePage({
      url: `http://127.0.0.1:${port}/`,
      width: 200,
      height: 100,
      reuseBrowser: true,
      waitUntil: "load",
      waitMs: 500,
      allowHttpRequest: (u) => subresourceAllowed(u.hostname, []),
      allowWebSocket: (u) => hostAllowed(u.hostname, []),
    });
    const blocked = page.warnings.find((w) => /^Blocked \d+ requests? to/.test(w));
    assert.ok(blocked, page.warnings.join("\n"));
    assert.match(blocked, new RegExp(`socket\\.public\\.test:${port}`));
  } finally {
    server.close();
  }
});
