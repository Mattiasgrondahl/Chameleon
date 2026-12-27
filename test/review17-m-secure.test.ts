import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser, redirectWarning } from "../src/capture.js";
import { badSelector } from "../src/checks/page.js";
import { isSensitivePath } from "../src/confine.js";

test("the hash route of a redirect is shown without the values in it", () => {
  const asked = new URL("http://localhost:3000/");
  const warning = redirectWarning(asked, "http://localhost:3000/app#/access_token=SECRET123&type=bearer")!;
  assert.match(warning, /\/app#\/…/);
  assert.doesNotMatch(warning, /SECRET123/);
  assert.doesNotMatch(redirectWarning(asked, "http://localhost:3000/app#/callback#id_token=SECRET123")!, /SECRET123/);
  assert.match(redirectWarning(new URL("http://localhost:3000/#/settings"), "http://localhost:3000/#/login")!, /#\/login/);
  for (const part of ["access_token%3DSECRET123", "id_token:SECRET123", "SECRET123abcdef4567", "x".repeat(41)])
    assert.match(redirectWarning(asked, `http://localhost:3000/app#/reset/${part}`)!, /#\/reset\/…,/, part);
});

test("a page that gives itself an endless address does not hold up the tool", () => {
  const asked = new URL("http://localhost:3000/");
  for (const long of ["a".repeat(300_000), `${"/".repeat(300_000)}a`, "a/".repeat(150_000)]) {
    const begun = performance.now();
    assert.ok(redirectWarning(asked, `http://localhost:3000/app#/${long}`)!.length < 1_000);
    assert.ok(performance.now() - begun < 2_000);
  }
});

test("an app that drops the first route is on the page that was asked for", () => {
  assert.equal(redirectWarning(new URL("http://localhost:3000/#/"), "http://localhost:3000/"), undefined);
  assert.match(redirectWarning(new URL("http://localhost:3000/#/"), "http://localhost:3000/#/login")!, /redirected/);
});

test("words of the page in the call log do not make a selector invalid", () => {
  assert.equal(badSelector(new Error("locator.click: Timeout 5000ms exceeded.\nCall log:\n  - <div>Unexpected token in JSON</div> intercepts pointer events")), false);
  assert.equal(badSelector(new Error('locator.count: Unexpected token "" while parsing css selector "#b["')), true);
});

test("backups and copies of an environment file are refused", () => {
  for (const p of [".env~", ".env2", ".env (copy)", "a/.env#old", ".env(1)", ".env@bak", ".envrc", ".envrc.bak", ".env.local"]) assert.equal(isSensitivePath(p), true, p);
  for (const p of [".environment.ts", ".envelope.png", "env~/a.png"]) assert.equal(isSensitivePath(p), false, p);
});

test("an event stream that failed is not told as one that did not end", { timeout: 180_000 }, async (t) => {
  try {
    await (await launchBrowser()).close();
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return t.skip("no browser");
  }
  const server = createServer((req, res) => {
    if (req.url === "/events") return void req.socket.destroy();
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><body><p>hi</p><script>new EventSource('/events')</script>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const { warnings } = await capturePage({ url, width: 300, height: 200, allowHttpRequest: () => true, reuseBrowser: true });
    assert.equal(warnings.some((w) => w.includes("did not end")), false, warnings.join("\n"));
    assert.equal(warnings.some((w) => w.includes("did not load")), true, warnings.join("\n"));
  } finally {
    await closeSharedBrowser();
    server.closeAllConnections();
    server.close();
  }
});
