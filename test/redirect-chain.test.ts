// The MCP host policy across redirect chains and WebSockets. Playwright never routes the target of
// a redirect, so before this fix an allowed host could 302 to an allowed address that then 302'd
// anywhere, unchecked. Two local servers only: A is allowed, B stands in for a forbidden host, and
// B must see no request at all. Mutation check (2026-12-17): handing the 3xx to the browser again
// makes this test fail. The WebSocket part is defence in depth: with the guarded route active,
// Chromium did not open any WebSocket in our runs, even to an allowed host, so removing the
// explicit WebSocket block does not make it fail.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";

after(() => closeSharedBrowser());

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

test("redirect chains and WebSockets cannot reach a refused host", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const forbiddenHits: string[] = [];
  const b = createServer((req, res) => {
    forbiddenHits.push(req.url ?? "");
    res.end("secret");
  });
  b.on("upgrade", (req, socket) => {
    forbiddenHits.push(`ws ${req.url}`);
    socket.destroy();
  });
  const bPort = await listen(b);
  const B = `http://127.0.0.1:${bPort}`;
  const a = createServer((req, res) => {
    const hop = (to: string) => {
      res.writeHead(302, { location: to });
      res.end();
    };
    switch (req.url) {
      case "/img1":
        return hop("/img2");
      case "/img2":
        return hop(`${B}/img`);
      case "/nav1":
        return hop("/nav2");
      case "/nav2":
        return hop(`${B}/page`);
      case "/moved":
        return hop("/sub/final");
      case "/sub/dot.png":
        res.setHeader("content-type", "image/png");
        return res.end(PNG);
      case "/sub/final":
        res.setHeader("content-type", "text/html");
        // Relative URL: it must resolve against /sub/, the address the page really has.
        return res.end('<!doctype html><body style="margin:0;background:#fff"><img id="dot" src="dot.png" width="10" height="10"><p>final</p></body>');
      default:
        res.setHeader("content-type", "text/html");
        return res.end(
          `<!doctype html><body style="margin:0;background:#fff"><img src="/img1" width="10" height="10">` +
            `<script>try { new WebSocket("ws://127.0.0.1:${bPort}/sock"); } catch {}</script><p>page</p></body>`,
        );
    }
  });
  const aPort = await listen(a);
  const A = `http://127.0.0.1:${aPort}`;
  const allowHttpRequest = (u: URL) => u.port === String(aPort);
  const opts = { width: 200, height: 100, reuseBrowser: true, waitUntil: "load" as const, waitMs: 300, allowHttpRequest };
  try {
    // A page whose image and WebSocket lead to B.
    const page = await capturePage({ url: `${A}/`, ...opts });
    assert.ok(page.warnings.some((w) => /Blocked \d+ requests? to/.test(w)), page.warnings.join("\n"));

    // A top-level redirect chain that ends at B.
    await assert.rejects(capturePage({ url: `${A}/nav1`, ...opts }));

    // A clean top-level redirect still works, at the right address.
    const moved = await capturePage({ url: `${A}/moved`, ...opts });
    assert.ok(moved.elements.some((e) => e.text === "final"), "the redirected page rendered");
    assert.ok(!moved.warnings.some((w) => /did not load/.test(w)), `relative image loaded: ${moved.warnings.join("\n")}`);

    assert.deepEqual(forbiddenHits, [], "the forbidden server saw no request");
  } finally {
    a.close();
    b.close();
  }
});
