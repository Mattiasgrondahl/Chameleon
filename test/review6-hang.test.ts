import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import type { Browser } from "playwright";
import {
  capturePage,
  captureDeadlineMs,
  closeSharedBrowser,
  closeWithin,
  launchBrowser,
  openPage,
  setCaptureDeadlineForTest,
  setOpenWaitsForTest,
  sharedBrowserForTest,
  withDeadline,
} from "../src/capture.js";

// Review 6, hang lane: full test runs twice sat 13-23 minutes in browser work with no CPU use.
// Launches were already bounded; page evaluations, context close and browser close were not.
let available = false;
let dir = "";

before(
  async () => {
    try {
      await (await launchBrowser()).close();
      available = true;
    } catch (err) {
      // On CI a missing browser is a broken setup, not a reason to skip these tests.
      if (process.env.CI && process.env.CI !== "false") throw err;
      return;
    }
    dir = await mkdtemp(join(tmpdir(), "di-review6-hang-"));
  },
  { timeout: 300_000 },
);
after(async () => {
  setCaptureDeadlineForTest(undefined);
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const never = <T>() => new Promise<T>(() => undefined);
// The deadlines do not keep Node running by themselves. A promise that never settles does not either, so without
// this Node 20 and 22 end the file in the middle of the first test.
const awake = setInterval(() => undefined, 1000);
after(() => clearInterval(awake));

test("withDeadline rejects a promise that never settles, and passes results through", async () => {
  const start = Date.now();
  await assert.rejects(withDeadline(never(), 30, () => new Error("stuck")), /stuck/);
  assert.ok(Date.now() - start < 2000);
  assert.equal(await withDeadline(Promise.resolve(7), 1000, () => new Error("x")), 7);
  await assert.rejects(withDeadline(Promise.reject(new Error("own")), 1000, () => new Error("x")), /own/);
});

test("closeWithin gives up on a close that hangs and swallows close errors", async () => {
  const start = Date.now();
  await closeWithin(never(), 30);
  await closeWithin(Promise.reject(new Error("already closed")), 1000);
  assert.ok(Date.now() - start < 2000);
});

test("the default capture deadline covers every bounded wait inside a capture", () => {
  // Navigation timeout + two network-idle caps + lazy images + settle time, plus slack.
  assert.ok(captureDeadlineMs(30_000, 0) > 30_000 + 10_000 + 10_000);
  assert.ok(captureDeadlineMs(30_000, 5_000) - captureDeadlineMs(30_000, 0) === 5_000);
});

test("a renderer that stops responding after load fails the capture instead of hanging", async (t) => {
  if (!available) return t.skip("no browser");
  // Loads normally, then the page's only thread spins forever: every later page.evaluate waits.
  const file = join(dir, "busy.html");
  await writeFile(file, '<!doctype html><body onload="setTimeout(function(){for(;;){}},0)">busy</body>');
  const ok = join(dir, "ok.html");
  await writeFile(ok, "<!doctype html><body>ok</body>");
  setCaptureDeadlineForTest(4_000);
  try {
    const start = Date.now();
    await assert.rejects(
      capturePage({ url: pathToFileURL(file).href, width: 200, height: 100, dom: false, reuseBrowser: true }),
      /did not finish within 4000 ms: the page stopped answering/,
    );
    assert.ok(Date.now() - start < 60_000, `took ${Date.now() - start} ms`);
    // The stuck shared browser was dropped from the pool, and the next capture works.
    assert.equal(await sharedBrowserForTest(), undefined);
  } finally {
    setCaptureDeadlineForTest(undefined);
  }
  const r = await capturePage({ url: pathToFileURL(ok).href, width: 200, height: 100, dom: false, reuseBrowser: true });
  assert.ok(r.screenshot.length > 0);
});

test("browser.close() from launchBrowser returns even when the close never finishes", async () => {
  let closed = 0;
  const fake = {
    close: () => {
      closed++;
      return never<void>();
    },
  } as unknown as Browser;
  const browser = await launchBrowser("chromium", { launch: async () => fake, closeTimeoutMs: 50 });
  const start = Date.now();
  await browser.close();
  assert.equal(closed, 1);
  assert.ok(Date.now() - start < 3000, `took ${Date.now() - start} ms`);
});

test("a close that times out kills the browser's processes", async (t) => {
  if (!available) return t.skip("no browser");
  // A 1 ms close timeout always runs the kill path on a real browser.
  const browser = await launchBrowser("auto", { closeTimeoutMs: 1 });
  const session = await browser.newBrowserCDPSession();
  const info = (await session.send("SystemInfo.getProcessInfo")) as { processInfo: { type: string; id: number }[] };
  await session.detach();
  const pids = info.processInfo.map((p) => p.id);
  assert.ok(pids.length > 0);
  const start = Date.now();
  await browser.close();
  assert.ok(Date.now() - start < 40_000, `took ${Date.now() - start} ms`);
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  // Give the OS a moment to reap them.
  for (let i = 0; i < 20 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 250));
  assert.deepEqual(pids.filter(alive), []);
});

test("npm test limits how many test files run at once and gives each test a timeout", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
  // The flags live in scripts/run-tests.mjs: --test-timeout is added only on Node 20.11+
  // (the flag does not exist on 20.10, the minimum we support).
  assert.equal(pkg.scripts.test, "node scripts/run-tests.mjs");
  const runner = readFileSync("scripts/run-tests.mjs", "utf8");
  assert.match(runner, /--test-concurrency=\d+/);
  assert.match(runner, /--test-timeout=\d+/);
});

test("a page whose process dies while it starts is asked for again", async () => {
  const closed: string[] = [];
  const page = (name: string) => ({ name, close: async () => void closed.push(name) }) as never;
  const from = (...all: (() => Promise<never>)[]) => ({ newPage: () => all.shift()!() }) as never;
  // The first one never settles, as Playwright's newPage() does then. The second one is taken.
  assert.equal(((await openPage(from(() => never(), async () => page("b")), [20, 20])) as never as { name: string }).name, "b");
  // The first one is only late: it is taken when it comes, and the one asked for meanwhile is closed.
  let second: (p: never) => void = () => undefined;
  const slow = from(() => new Promise((r) => setTimeout(() => r(page("a")), 60)), () => new Promise((r) => (second = r)));
  assert.equal(((await openPage(slow, [20, 5_000])) as never as { name: string }).name, "a");
  second(page("b"));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(closed, ["b"]);
  // No page at all blames neither the page nor a script. A real error is passed on at once.
  await assert.rejects(openPage(from(() => never(), () => never()), [10, 10]), /could not open a page .* Your page was not reached/);
  await assert.rejects(openPage(from(() => Promise.reject(new Error("the browser has been closed"))), [5_000]), /has been closed/);
});

test("a browser in which no page opens is replaced, and the page is captured after all", async (t) => {
  if (!available) return t.skip("no browser");
  const file = join(dir, "plain.html");
  await writeFile(file, "<!doctype html><p>Plain</p>");
  const options = { url: pathToFileURL(file).href, width: 200, height: 100, dom: false, reuseBrowser: true };
  await capturePage(options);
  const old = (await sharedBrowserForTest())!;
  const open = old.newContext.bind(old);
  let asked = 0;
  old.newContext = async (o) => {
    const context = await open(o);
    context.newPage = () => {
      // The waits are for the broken browser only: a real page may take longer.
      if (++asked === 2) setOpenWaitsForTest(undefined);
      return never();
    };
    return context;
  };
  setOpenWaitsForTest([50, 50]);
  try {
    assert.ok((await capturePage(options)).screenshot.length > 0);
  } finally {
    setOpenWaitsForTest(undefined);
  }
  assert.equal(asked, 2);
  assert.notEqual(await sharedBrowserForTest(), old);
});
