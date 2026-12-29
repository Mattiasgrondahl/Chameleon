// What playing with a part may reach: nothing is sent to the server, the steps of a lock need the same yes,
// and nothing is clicked on a page that another address leads to.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { closeSharedBrowser, InputError } from "../src/capture.js";
import { lockFrom, visualLock } from "../src/checks/lock.js";
import { onPage, type CheckContext } from "../src/checks/page.js";
import { allow } from "../src/front/grants.js";
import { loadPart } from "../src/front/part.js";
import { Experiment } from "../src/lab/experiment.js";

const store = (process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-play-store-")));
const dirs: string[] = [store];
const servers: Server[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const s of servers) { s.closeAllConnections(); s.close(); }
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

/** A server that keeps a list of what was asked for. `answer` may send the visitor somewhere else. */
async function serve(html: () => string, answer: (path: string) => string | undefined = () => undefined): Promise<{ url: string; seen: string[] }> {
  const seen: string[] = [];
  const server = createServer((q, r) => {
    if (q.url !== "/favicon.ico") seen.push(`${q.method} ${q.url}`);
    const to = answer(q.url!);
    if (to) return void r.writeHead(302, { location: to }).end();
    r.setHeader("content-type", q.url!.endsWith(".js") ? "text/javascript" : "text/html");
    r.end(q.url === "/worker.js" ? 'fetch("/worker",{method:"POST"})' : html());
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  servers.push(server);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, seen };
}
const sent = (seen: string[]) => seen.filter((s) => s.startsWith("POST"));

const page = (click: string, load = "") => `<!doctype html><style>*{box-sizing:border-box}body{margin:0;font:16px/20px sans-serif}#card,#side{width:300px;height:80px;background:#dde}</style>
<div id="card"><button id="go">Go</button><b id="said"></b></div><div id="side">Side</div><script>const said=(t)=>{document.getElementById("said").textContent=t};${load};document.getElementById("go").onclick=()=>{${click}}</script>`;
const PART = { version: 1, component: "card", target: "#card", viewport: { width: 800, height: 400 }, play: { states: { gone: [{ op: "click", target: "#go" }] }, see: { go: "#go" } } };

async function project(url: string, part: Record<string, unknown> = PART, locks: Record<string, unknown> = {}): Promise<{ dir: string; ctx: CheckContext }> {
  const dir = await mkdtemp(join(tmpdir(), "di-play-"));
  dirs.push(dir);
  await mkdir(join(dir, "design-checks"));
  await writeFile(join(dir, "design-checks", "card.json"), JSON.stringify({ ...part, url }));
  for (const [name, m] of Object.entries(locks)) {
    await mkdir(join(dir, "design-baselines", name), { recursive: true });
    await writeFile(join(dir, "design-baselines", name, "baseline.json"), JSON.stringify(m));
  }
  return { dir, ctx: { baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true } };
}
const started = async (ctx: CheckContext, uses: { play?: boolean; css?: boolean } = { play: true }) => Experiment.start(ctx, await loadPart(ctx, "card"), { uses, budget: "standard" });

/** An approved lock as it lies on disk, made by hand: no test approves one. */
const lockOf = (name: string, url: string, steps: unknown[], items: { id: string; width: number; y?: number }[] = [{ id: "card", width: 300 }]) => ({
  version: 1, kind: "lock", name, revision: 1, previous: null, page: "x", url, viewport: { width: 800, height: 400 }, colorScheme: "light", steps, masks: [], editable: [],
  items: items.map(({ id, width, y = 0 }) => ({ id, selector: `#${id}`, kind: "geometry", tolerance: 1, pixelTolerance: 0.002, box: { x: 0, y, width, height: 80 }, place: { x: 0, y } })),
});
const CLICK = [{ op: "click", target: "#go" }];
const POST = 'fetch("/save",{method:"POST"}).catch(()=>{});fetch("/seen")';

// Each of these reached the server while a page was closed, or past the filter altogether.
const WAYS: Record<string, string> = {
  "a beacon when the page closes": 'addEventListener("pagehide",()=>navigator.sendBeacon("/hide","x"))',
  "a request when the page is hidden": 'document.addEventListener("visibilitychange",()=>fetch("/hidden",{method:"POST",keepalive:true}))',
  "the ping of a link when the page closes": 'addEventListener("pagehide",()=>{const a=document.createElement("a");a.href="#x";a.ping="/ping";document.body.append(a);a.click()})',
  "a page that saves all the time": 'setInterval(()=>fetch("/always",{method:"POST"}).catch(()=>{}),2)',
  "a shared worker": 'const w=new SharedWorker("/worker.js");w.onerror=()=>said("no worker")',
};
test("nothing is sent while a page is played with, also not when it closes", { timeout: 300_000 }, async () => {
  let way = "";
  const s = await serve(() => page(WAYS[way]));
  const { ctx } = await project(s.url);
  await allow(ctx, await loadPart(ctx, "card"));
  const e = await started(ctx);
  for (way of Object.keys(WAYS)) {
    s.seen.length = 0;
    const sight = await e.look({ width: 800, state: "gone" });
    await wait(200);
    assert.deepEqual(sent(s.seen), [], way);
    assert.equal(sight.checks.find((c) => c.id === "go")?.verdict, "pass");
    // What was held back can be missing in the picture, so it is said.
    assert.equal(sight.notes.some((n) => /shared worker\. It was not started/.test(n)), way === "a shared worker", way);
    if (way === "a shared worker") assert.ok(sight.elements.some((x) => x.text === "no worker"), "the page is told that it did not load");
    // Without the refusal it does arrive, so this test can fail.
    await onPage(ctx, { url: s.url, width: 800, height: 400 }, 20_000, true, async (p) => { await p.page.locator("#go").click(); for (let i = 0; i < 10 && !sent(s.seen).length; i++) await wait(50);
      // Some browsers drop what a page sends while it is closed, and send it when the visitor goes elsewhere.
      if (!sent(s.seen).length) await p.page.goto("about:blank"); for (let i = 0; i < 20 && !sent(s.seen).length; i++) await wait(50); });
    // A slow computer needs longer for it.
    for (let i = 0; i < 50 && !sent(s.seen).length; i++) await wait(100);
    assert.ok(sent(s.seen).length > 0, way);
    // The last of them can still be on its way, and is not to be counted for the next page.
    for (let n = -1; n !== s.seen.length; await wait(300)) n = s.seen.length;
  }
});

test("a lock that takes steps is not checked without a yes, and saves nothing with one", { timeout: 300_000 }, async () => {
  const s = await serve(() => page(POST));
  const { play: _, ...plain } = PART;
  const { ctx } = await project(s.url, plain, { opened: lockOf("opened", s.url, CLICK), still: lockOf("still", s.url, []) });
  for (const uses of [{}, { css: true }]) {
    const locks = await (await started(ctx, uses)).locks([]);
    assert.deepEqual(locks.map((l) => [l.id, l.verdict]), [["lock-opened", "unknown"], ["lock-still", "pass"]]);
    assert.match(locks[0].detail, /takes steps on the page first.*design-inspector allow card$/);
  }
  assert.ok(!s.seen.some((x) => /save|seen/.test(x)), s.seen.join(", "));
  // The yes covers it, also in a run that only looks. The click happens, and what it would save is refused.
  await allow(ctx, await loadPart(ctx, "card"));
  const e = await started(ctx, {});
  assert.deepEqual((await e.locks([])).map((l) => l.verdict), ["pass", "pass"]);
  assert.equal(e.refused, 1);
  assert.deepEqual([sent(s.seen), s.seen.includes("GET /seen")], [[], true]);
  // The older command "check lock" takes the steps of its spec as before.
  assert.equal((await visualLock(ctx, lockFrom(lockOf("opened", s.url, CLICK), s.url)!)).verdict, "pass");
  await wait(100);
  assert.equal(sent(s.seen).length, 1);
});

test("a lock names every part of it that does not hold", { timeout: 300_000 }, async () => {
  const s = await serve(() => page(""));
  const { ctx } = await project(s.url, PART, { both: lockOf("both", s.url, [], [{ id: "card", width: 300 }, { id: "side", width: 250, y: 80 }]) });
  await allow(ctx, await loadPart(ctx, "card"));
  const e = await started(ctx, { css: true });
  const [today] = await e.locks([]);
  assert.deepEqual(today.items?.map((i) => i.id), ["side"]);
  assert.match(today.detail, /"both" does not hold: side is 300x80, approved 250x80\.$/);
  const [changed] = await e.locks([{ selector: "#card", property: "width", value: "320px" }]);
  assert.deepEqual(changed.items?.map((i) => i.id), ["card", "side"]);
  assert.match(changed.detail, /card is 320x80, approved 300x80\. side is 300x80/);
});

test("a page on another server that the address leads to is looked at, and never clicked", { timeout: 300_000 }, async () => {
  const other = await serve(() => page('fetch("/clicked")'));
  let to = other.url;
  const s = await serve(() => page('fetch("/clicked")'), (path) => (path === "/" ? to : undefined));
  const { ctx } = await project(s.url, PART, { opened: lockOf("opened", s.url, CLICK) });
  await allow(ctx, await loadPart(ctx, "card"));
  const e = await started(ctx);
  assert.equal((await e.look({ width: 800 })).checks.find((c) => c.id === "go")?.verdict, "pass");
  await assert.rejects(e.look({ width: 800, state: "gone" }), (err: Error) => err instanceof InputError && /Nothing was clicked: .* leads to .* another server.*part file/.test(err.message));
  const [lock] = await e.locks([]);
  assert.deepEqual([lock.verdict, /Nothing was clicked/.test(lock.detail)], ["unknown", true]);
  assert.ok(![...s.seen, ...other.seen].some((x) => /clicked/.test(x)));
  // Another page of the same server is what a start page or a login does.
  to = "/home";
  assert.equal((await e.look({ width: 800, state: "gone" })).checks.find((c) => c.id === "go")?.verdict, "pass");
  assert.ok(s.seen.includes("GET /clicked"));
});
