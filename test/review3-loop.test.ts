import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { defaultViewportHeight, fullPageHeightWarning, InputError, normaliseUrl, runInspection } from "../src/inspect.js";

// Review round 3, lane loop: capture and inspection loop fixes. Each test must stay fixed.
let available = false;
let dir = "";
let server: Server | undefined;
let origin = "";

before(async () => {
  dir = join(tmpdir(), `di-review3-loop-${process.pid}`);
  await mkdir(dir, { recursive: true });
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/missing") {
      res.writeHead(404, { "content-type": "text/html" });
      res.end("<!doctype html><h1>Not found</h1>");
    } else if (path === "/poll") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<!doctype html><p>poll</p><script>setInterval(() => fetch('/ping').catch(() => {}), 300)</script>");
    } else if (path === "/ping") {
      res.writeHead(200, { "content-type": "text/plain" });
      // Longer than the page waits before it asks again, so there is a request under way at every moment.
      setTimeout(() => res.end("ok"), 700);
    } else {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<!doctype html><h1>ok</h1>");
    }
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip these regression tests.
    if (process.env.CI && process.env.CI !== "false") throw err;
  }
});
after(async () => {
  await closeSharedBrowser();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

test("#13/#22 fullPage without height uses a screen height, not the reference height", () => {
  assert.equal(defaultViewportHeight({ width: 1440, height: 2943 }, { fullPage: true }), 900);
  assert.equal(defaultViewportHeight({ width: 375, height: 2000 }, { fullPage: true }), 812);
  assert.equal(defaultViewportHeight({ width: 1440, height: 2000 }, { fullPage: true, width: 375 }), 812, "explicit width counts");
  assert.equal(defaultViewportHeight({ width: 1440, height: 600 }, { fullPage: true }), 600, "never taller than the reference");
  assert.equal(defaultViewportHeight({ width: 1440, height: 2943 }, { fullPage: true, height: 1000 }), 1000, "explicit height wins");
  assert.equal(defaultViewportHeight({ width: 1440, height: 2943 }, {}), 2943, "viewport capture unchanged");

  assert.match(fullPageHeightWarning({ width: 1440, height: 2943 }, { url: "http://x/", fullPage: true }) ?? "", /900px-high window/);
  assert.equal(fullPageHeightWarning({ width: 1440, height: 900 }, { url: "http://x/", fullPage: true }), undefined, "one-screen reference");
  assert.equal(fullPageHeightWarning({ width: 1440, height: 2943 }, { url: "http://x/", fullPage: true, height: 900 }), undefined);
  assert.equal(fullPageHeightWarning({ width: 1440, height: 2943 }, { url: "http://x/" }), undefined, "not fullPage");
});

test("#13 fullPage without height: an identical page with a 100vh hero matches its own reference", { timeout: 90_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const page = join(dir, "hero.html");
  await writeFile(
    page,
    "<!doctype html><style>body{margin:0;font-family:Arial}.hero{min-height:100vh;background:#1e3a8a;color:#fff}" +
      "section{height:600px;border-top:4px solid #ccc}</style><div class=hero><h1>Hero</h1></div>" +
      "<section>a</section><section>b</section><section>c</section>",
  );
  const ref = await capturePage({ url: pathToFileURL(page).href, width: 1440, height: 900, fullPage: true, dom: false });
  const refPath = join(dir, "hero-ref.png");
  await writeFile(refPath, ref.screenshot);
  const out = await runInspection({ reference: refPath, url: page, fullPage: true, outDir: join(dir, "out-hero"), reset: true });
  assert.ok(out.result.matchRatio > 0.99, `match ${out.result.matchRatio}`);
  assert.ok(out.result.warnings.some((w) => /900px-high window/.test(w)), JSON.stringify(out.result.warnings));
});

test("#16 selectors are unique for shadow-root top-level elements and count piercing matches", { timeout: 60_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const page = join(dir, "shadow.html");
  await writeFile(
    page,
    '<!doctype html><p class="t">light</p><x-a></x-a><script>' +
      "const r = document.querySelector('x-a').attachShadow({ mode: 'open' });" +
      "r.innerHTML = '<p class=\"t\">top</p><p class=\"t\">top2</p><section><p class=\"t\">nested first</p></section>';" +
      "</script>",
  );
  const url = pathToFileURL(page).href;
  const cap = await capturePage({ url, width: 800, height: 600 });
  const ps = cap.elements.filter((e) => e.tag === "p");
  assert.equal(ps.length, 4, JSON.stringify(cap.elements.map((e) => e.selector)));
  const browser = await launchBrowser();
  try {
    const p = await browser.newPage();
    await p.goto(url);
    for (const e of ps) {
      const loc = p.locator(e.selector);
      assert.equal(await loc.count(), 1, `${e.selector} must match one element`);
      assert.equal((await loc.textContent())?.trim(), e.text, e.selector);
    }
  } finally {
    await browser.close();
  }
});

test("#17 an HTTP error status gives a warning, not a failure", { timeout: 60_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const bad = await capturePage({ url: `${origin}/missing`, width: 400, height: 300, waitUntil: "load", dom: false });
  assert.ok(bad.screenshot.length > 0);
  assert.ok(bad.warnings.some((w) => /answered 404/.test(w)), JSON.stringify(bad.warnings));
  const ok = await capturePage({ url: `${origin}/ok`, width: 400, height: 300, waitUntil: "load", dom: false });
  assert.ok(!ok.warnings.some((w) => /answered/.test(w)), JSON.stringify(ok.warnings));
});

test("#18 fullPage with waitUntil load does not wait for network idle", { timeout: 60_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  // Warm up a shared browser first so the timed span holds only the capture, not a cold browser
  // start (which takes several seconds when other test files launch browsers in parallel).
  await capturePage({ url: `${origin}/ok`, width: 400, height: 300, waitUntil: "load", dom: false, reuseBrowser: true });
  const start = Date.now();
  const r = await capturePage({ url: `${origin}/poll`, width: 400, height: 300, fullPage: true, waitUntil: "load", dom: false, reuseBrowser: true });
  const ms = Date.now() - start;
  // The idle wait alone is 5 s on a page that polls; a capture in a running browser takes far less.
  // Do not raise this to 5000 ms or more: a returning idle wait would then pass unnoticed.
  assert.ok(ms < 4500, `took ${ms} ms`);
  assert.deepEqual(r.warnings, []);
});

test("#18 fullPage with networkidle on a polling page waits once and warns once", { timeout: 60_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  // As above: a warm shared browser, so the timed span is the capture and its idle waits only (a
  // cold start under a full parallel test run took it to 14 s; alone it takes about 6.4 s).
  await capturePage({ url: `${origin}/ok`, width: 400, height: 300, waitUntil: "load", dom: false, reuseBrowser: true });
  const start = Date.now();
  const r = await capturePage({ url: `${origin}/poll`, width: 400, height: 300, fullPage: true, dom: false, reuseBrowser: true });
  const ms = Date.now() - start;
  assert.ok(ms < 9500, `took ${ms} ms (the second 5 s idle wait must be skipped)`);
  assert.equal(r.warnings.filter((w) => /did not go idle/.test(w)).length, 1, JSON.stringify(r.warnings));
});

test("#19 CLI rejects masks with zero or negative size, like the MCP schema", () => {
  for (const mask of ["0,0,-5,10", "0,0,10,0"]) {
    const r = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", "compare", "--reference", "x.png", "--current", "y.png", `--mask=${mask}`], {
      encoding: "utf8",
    });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /width and height must be positive/);
  }
});

test("#24 a missing local HTML file is bad input with the resolved path", async () => {
  assert.equal(normaliseUrl("site/nope.html", dir), pathToFileURL(resolve(dir, "site/nope.html")).href);
  assert.equal(normaliseUrl("localhost:3000/page", dir), "localhost:3000/page", "scheme-like input is left for the URL check");
  for (const url of ["nope.html", "./site/nope.html", join(dir, "missing.html"), pathToFileURL(join(dir, "missing.html")).href]) {
    await assert.rejects(
      runInspection({ reference: "examples/basic/reference.png", url, baseDir: dir, outDir: join(dir, "out-missing") }),
      (err: unknown) => {
        assert.ok(err instanceof InputError, String(err));
        assert.match((err as Error).message, /does not exist/);
        assert.ok((err as Error).message.includes(dir), (err as Error).message);
        return true;
      },
    );
  }
  const r = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", "inspect", "--reference", "examples/basic/reference.png", "--url", "nope-review3.html"], {
    encoding: "utf8",
  });
  assert.equal(r.status, 2, r.stderr);
  assert.ok(r.stderr.includes(resolve("nope-review3.html")), r.stderr);
});
