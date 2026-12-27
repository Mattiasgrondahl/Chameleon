import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import {
  CancelledError,
  capturePage,
  closeSharedBrowser,
  launchBrowser,
  plainNavigationError,
  untilCancelled,
  whileAnswering,
} from "../src/capture.js";
import { badSelector, onPage, type CheckContext } from "../src/checks/page.js";
import { stressSchema, stressTest } from "../src/checks/stress.js";

// Review 15, capture lane: a cancelled check that ran on, a page in an endless loop that was told after
// minutes, advice about options that do not exist, raw browser errors and numbers under CSS zoom.
let available = false;
let dir = "";
let server: Server;
let base = "";

before(
  async () => {
    server = createServer((req, res) => {
      if (req.url!.startsWith("/never")) return;
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<!doctype html><body><p>hello</p>");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    dir = await mkdtemp(join(tmpdir(), "di-review15-capture-"));
    try {
      await (await launchBrowser()).close();
      available = true;
    } catch (err) {
      // On CI a missing browser is a broken setup, not a reason to skip these tests.
      if (process.env.CI && process.env.CI !== "false") throw err;
    }
  },
  { timeout: 300_000 },
);
after(async () => {
  await closeSharedBrowser();
  server.closeAllConnections();
  server.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const context = (extra: Partial<CheckContext> = {}): CheckContext => ({ baseDir: dir, outDir: join(dir, "out"), readPath: (p) => p, pageUrl: (u) => u, reuseBrowser: true, ...extra });
const open = (ctx: CheckContext, path: string) => onPage(ctx, { url: base + path, width: 300, height: 300 }, 30_000, false, async () => undefined);
const never = <T>() => new Promise<T>(() => undefined);

test("a cancelled wait ends at once, and one nobody cancels is passed through", async () => {
  const c = new AbortController();
  const waiting = untilCancelled(never(), c.signal);
  c.abort();
  await assert.rejects(waiting, CancelledError);
  await assert.rejects(untilCancelled(never(), c.signal), /The check was cancelled\./);
  assert.equal(await untilCancelled(Promise.resolve(3), new AbortController().signal), 3);
  assert.equal(await untilCancelled(Promise.resolve(4)), 4);
});

test("a cancelled check stops at once and the next one works", { timeout: 200_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  await assert.rejects(open(context({ signal: AbortSignal.abort() }), "/never"), CancelledError);
  await open(context(), "/");
  const c = new AbortController();
  // The page never answers, so without the signal this would wait for the whole load timeout.
  const hanging = open(context({ signal: c.signal, timeoutMs: 120_000 }), "/never");
  let cancelledAt = 0;
  setTimeout(() => {
    cancelledAt = Date.now();
    c.abort();
  }, 1_000);
  await assert.rejects(hanging, CancelledError);
  assert.ok(Date.now() - cancelledAt < 30_000, `took ${Date.now() - cancelledAt} ms after the cancel`);
  await open(context(), "/");
});

test("a page that stops answering is noticed; one that answers or fails to is left alone", async () => {
  const silent = () => new Error("silent");
  await assert.rejects(whileAnswering(never(), () => ({ evaluate: () => never() }) as never, silent, 10, 30), /silent/);
  // No page yet (still loading), a page that answers, and one that refuses the question.
  const slow = () => new Promise<string>((r) => setTimeout(() => r("done"), 150));
  for (const page of [undefined, { evaluate: async () => 0 }, { evaluate: async () => Promise.reject(new Error("closed")) }]) {
    assert.equal(await whileAnswering(slow(), () => page as never, silent, 10, 100), "done");
  }
});

test("a load timeout in a check names no field the check does not have", { timeout: 200_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  await assert.rejects(open(context({ timeoutMs: 1_000 }), "/never"), (err: Error) => {
    assert.match(err.message, /did not finish loading within 1000 ms: /);
    assert.match(err.message, /In a terminal, --timeout <ms> waits longer\./);
    assert.doesNotMatch(err.message, /timeoutMs|waitUntil/);
    return true;
  });
  // inspect and compare do have both, so their advice stays.
  await assert.rejects(capturePage({ url: `${base}/never`, width: 300, height: 300, timeoutMs: 1_000, reuseBrowser: true }), /timeoutMs.*waitUntil/s);
});

test("an empty error answer and a download are told in plain words", () => {
  const url = new URL("http://localhost:3000/a.zip?token=secret");
  const failed = plainNavigationError("page.goto: net::ERR_HTTP_RESPONSE_CODE_FAILURE at x", url)!;
  assert.match(failed, /error status and no page\. Look at the dev server log\./);
  const download = plainNavigationError("page.goto: Download is starting", url)!;
  assert.match(download, /is a file to download, not a page\. Give the address of the HTML page\./);
  for (const text of [failed, download]) assert.doesNotMatch(text, /page\.goto|secret/);
});

test("only the browser's complaint about a selector counts as a bad selector", () => {
  assert.ok(badSelector(new Error('locator.count: Unexpected token "" while parsing css selector "#box[". Did you mean to CSS.escape it?')));
  assert.ok(badSelector(new Error('locator.count: Unknown engine "foo" while parsing selector foo=bar')));
  assert.ok(badSelector(new Error("locator.count: SyntaxError: Invalid regular expression: /[/: Unterminated character class")));
  assert.ok(!badSelector(new Error("locator.count: Target page, context or browser has been closed")));
  assert.ok(!badSelector(new Error("locator.click: Timeout 5000ms exceeded.")));
});

const stress = (extra: object) => stressSchema.parse({ version: 1, url: `${base}/`, from: 300, to: 320, budget: 2, ...extra });

test("a stress test says which selector is not one, and why a sampled range is no pass", { timeout: 300_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  await assert.rejects(stressTest(context(), stress({ selector: "#box[" })), { message: '"#box[" is not a valid selector.' });
  await assert.rejects(stressTest(context(), stress({ steps: [{ op: "click", target: "#box[" }] })), { message: "click #box[: that is not a valid selector" });
  const r = await stressTest(context(), stress({}));
  assert.equal(r.verdict, "unknown");
  assert.match(r.notes.join(" "), /widths were not measured\..*so this is no pass/);
});

test("a session's first screenshot can be left out", { timeout: 200_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const r = await capturePage({ url: `${base}/`, width: 300, height: 300, shot: false, reuseBrowser: true });
  assert.equal(r.screenshot.length, 0);
  assert.ok(r.elements.length > 0);
});

test("a page under CSS zoom is said to be, and a page without it is not", { timeout: 200_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const warnings = async (body: string) => {
    const file = join(dir, "zoom.html");
    await writeFile(file, `<!doctype html>${body}`);
    return (await capturePage({ url: pathToFileURL(file).href, width: 400, height: 300, reuseBrowser: true })).warnings.join("\n");
  };
  assert.match(await warnings('<body><div style="zoom:1.5"><p id="a">x</p></div>'), /CSS zoom is in use \(1\.5 on .*Divide the difference/s);
  assert.match(await warnings('<body style="zoom:2"><p>x</p>'), /CSS zoom is in use \(2 on the whole page\)/);
  assert.doesNotMatch(await warnings('<body><div style="zoom:1"><p>x</p></div><div style="zoom:3;display:none">y</div>'), /CSS zoom/);
});

test("a page in an endless loop after load is told long before the whole deadline", { timeout: 300_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const file = join(dir, "busy.html");
  await writeFile(file, '<!doctype html><body onload="setTimeout(function(){for(;;){}},0)">busy</body>');
  const start = Date.now();
  await assert.rejects(
    capturePage({ url: pathToFileURL(file).href, width: 200, height: 100, dom: false, reuseBrowser: true }),
    (err: Error) => /did not finish within a reasonable time: the page stopped answering/.test(err.message) && !/\d ms/.test(err.message),
  );
  // The deadline of this capture is 110 s. The closing of the stuck browser is not waited for.
  assert.ok(Date.now() - start < 100_000, `took ${Date.now() - start} ms`);
});
