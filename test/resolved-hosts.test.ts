// A host name that leads to a private or link-local address is refused for what a page loads, as
// the address itself would be. Nothing here asks a real DNS server: the resolver is a table in the
// test, the only servers are on 127.0.0.1, and the refused names never reach the network (they are
// blocked before the request; the test fails if the local server sees one).
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { resolvesToRefused, subresourceAllowed, type HostResolver } from "../src/confine.js";

after(() => closeSharedBrowser());

const TABLE: Record<string, string[]> = {
  "assets.intranet.test": ["10.1.2.3"],
  "files.corp.test": ["192.168.4.20"],
  "meta.cloud.test": ["169.254.169.254"],
  "mixed.cdn.test": ["93.184.216.34", "172.16.9.9"],
  "v6.lan.test": ["fd12:3456:789a::1"],
  "mapped.lan.test": ["::ffff:10.0.0.8"],
  "cdn.public.test": ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"],
  "dev.local.test": ["127.0.0.1"],
};
const asked: string[] = [];
const resolver: HostResolver = async (host) => {
  asked.push(host);
  const hit = TABLE[host];
  if (!hit) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
  return hit;
};
const refused = (host: string, listed: string[] = []) => resolvesToRefused(host, listed, resolver);

test("a name that resolves to a private, link-local or unique-local address is refused", async () => {
  for (const host of ["assets.intranet.test", "files.corp.test", "meta.cloud.test", "v6.lan.test", "mapped.lan.test"]) {
    assert.equal(subresourceAllowed(host, []), true, `${host} passes the check by name`);
    assert.equal(await refused(host), true, host);
  }
  // One private address among public ones is enough: the request may use any of them.
  assert.equal(await refused("mixed.cdn.test"), true);
  assert.equal(await refused("ASSETS.intranet.test."), true, "case and a trailing dot do not matter");
});

test("public names, loopback names, listed hosts and unresolvable names are not refused", async () => {
  assert.equal(await refused("cdn.public.test"), false);
  // Loopback by address is what a dev server is: a literal localhost is allowed the same way.
  assert.equal(await refused("dev.local.test"), false);
  // A name that does not resolve fails by itself; refusing it here would only change the message.
  assert.equal(await refused("nowhere.invalid"), false);

  asked.length = 0;
  assert.equal(await refused("localhost"), false);
  assert.equal(await refused("app.localhost"), false);
  assert.equal(await refused("10.1.2.3"), false, "literals are judged by subresourceAllowed, not here");
  assert.equal(await refused("[fd12::1]"), false);
  // The user listed it: allowed by name, as before, wherever it leads.
  assert.equal(await refused("assets.intranet.test", ["assets.intranet.test"]), false);
  assert.deepEqual(asked, [], "none of these is looked up");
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

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function listen(server: Server): Promise<number> {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as { port: number }).port;
}

test("a page's image from such a name is blocked, directly and behind a redirect", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const hits: string[] = [];
  let port = 0;
  const server = createServer((req, res) => {
    hits.push(`${req.headers.host} ${req.url}`);
    if (req.url === "/hop") {
      res.writeHead(302, { location: `http://files.corp.test:${port}/secret.png` });
      return res.end();
    }
    if (req.url?.endsWith(".png")) {
      res.setHeader("content-type", "image/png");
      return res.end(PNG);
    }
    res.setHeader("content-type", "text/html");
    res.end(
      `<!doctype html><body style="margin:0;background:#fff">` +
        `<img src="http://assets.intranet.test:${port}/direct.png" width="10" height="10">` +
        `<img src="/hop" width="10" height="10">` +
        `<img src="http://localhost:${port}/ok.png" width="10" height="10"><p>page</p></body>`,
    );
  });
  port = await listen(server);
  asked.length = 0;
  try {
    const page = await capturePage({
      url: `http://127.0.0.1:${port}/`,
      width: 200,
      height: 100,
      reuseBrowser: true,
      waitUntil: "load",
      waitMs: 300,
      allowHttpRequest: (u) => subresourceAllowed(u.hostname, []),
      refuseResolvedHost: (host) => refused(host),
    });
    const blocked = page.warnings.find((w) => /^Blocked \d+ requests? to/.test(w));
    assert.ok(blocked, page.warnings.join("\n"));
    assert.match(blocked, /Blocked 2 requests/);
    assert.match(blocked, new RegExp(`assets\\.intranet\\.test:${port}`));
    assert.match(blocked, new RegExp(`files\\.corp\\.test:${port}`));
    // The page, the first hop and the loopback image were served; nothing for the refused names.
    assert.ok(hits.some((h) => h.endsWith(" /ok.png")), hits.join("\n"));
    assert.ok(hits.some((h) => h.endsWith(" /hop")), hits.join("\n"));
    assert.deepEqual(hits.filter((h) => /direct\.png|secret\.png/.test(h)), [], "no request left for a refused name");
    // Each name is looked up once, and loopback names not at all.
    assert.deepEqual([...asked].sort(), ["assets.intranet.test", "files.corp.test"]);
  } finally {
    server.close();
  }
});

test("the name check alone lets such a request through to the second check (the gap this closes)", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  // The second check here refuses everything and records what reached it, so no lookup of the
  // made-up name leaves the machine.
  const seen: string[] = [];
  let port = 0;
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><body style="margin:0;background:#fff"><img src="http://assets.intranet.test:${port}/direct.png" width="10" height="10"><p>page</p></body>`);
  });
  port = await listen(server);
  try {
    assert.equal(subresourceAllowed("assets.intranet.test", []), true);
    await capturePage({
      url: `http://127.0.0.1:${port}/`,
      width: 200,
      height: 100,
      reuseBrowser: true,
      waitUntil: "load",
      waitMs: 300,
      allowHttpRequest: (u) => subresourceAllowed(u.hostname, []),
      refuseResolvedHost: async (host) => {
        seen.push(host);
        return true;
      },
    });
    assert.deepEqual(seen, ["assets.intranet.test"], "the request passed the name check and reached the second one");
  } finally {
    server.close();
  }
});
