// The timing check. What a list of times means is tested with fixed numbers. The browser tests look at
// what was measured and reported, never at how long it took: that depends on the computer.
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { closeSharedBrowser, launchBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { allow } from "../src/front/grants.js";
import { loadPart } from "../src/front/part.js";
import { clockFor } from "../src/lab/speed.js";
import { decide, FRAME_MS, median, spreadOf, timingDelta, trendOf, within } from "../src/lab/timing-math.js";
import { browserAvailable } from "./checks-fixtures.js";

const store = await mkdtemp(join(tmpdir(), "di-speed-store-"));
process.env.DESIGN_INSPECTOR_REWIND_DIR = store;
after(async () => {
  await closeSharedBrowser();
  await rm(store, { recursive: true, force: true });
});
const opts = { timeout: 300_000, skip: (await browserAvailable()) ? false : "no browser" };
const SAMPLE = fileURLToPath(new URL("../examples/playground/", import.meta.url));

const pairsOf = (control: number[], candidate: number[]) => control.map((controlMs, i) => ({ controlMs, candidateMs: candidate[i] }));

test("median and paired difference: the reference examples", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([9, 1, 4, 2]), 3);
  assert.equal(median([]), undefined);
  assert.equal(median([1, NaN]), undefined);
  assert.equal(timingDelta([{ controlMs: 10, candidateMs: 7 }]), -3);
  assert.equal(timingDelta([{ controlMs: -1, candidateMs: 7 }]), undefined);
  assert.equal(timingDelta([]), undefined);
  const list = [3, 1, 2];
  median(list);
  assert.deepEqual(list, [3, 1, 2], "the caller's list stays as it is");
});

test("spread: half of the values, so one stray value does not widen it", () => {
  // Sorted 10 11 12 13 500: a quarter of the way is the 2nd value, three quarters the 4th.
  assert.deepEqual(spreadOf([500, 10, 12, 11, 13]), { n: 5, median: 12, low: 11, high: 13, spread: 2 });
  // Four values: position 0.75 and 2.25 of 10 20 30 40.
  assert.deepEqual(spreadOf([40, 10, 30, 20]), { n: 4, median: 25, low: 17.5, high: 32.5, spread: 15 });
  assert.equal(spreadOf([]), undefined);
});

test("a decision needs a difference larger than the noise, in nearly all pairs", () => {
  const base = [100, 102, 98, 101, 99];
  const slow = decide(pairsOf(base, base.map((v) => v + 60)));
  assert.deepEqual([slow.word, slow.deltaMs, slow.noiseMs, slow.agree], ["slower", 60, FRAME_MS, 5]);
  assert.equal(decide(pairsOf(base.map((v) => v + 60), base)).word, "faster");
  assert.equal(decide(pairsOf(base, base)).word, "undecided");
  // Less than one frame, however steady it is.
  assert.equal(decide(pairsOf(base, base.map((v) => v + 10))).word, "undecided");
  // One stray pair out of eleven does not turn a clear result, and does not make one.
  const eleven = Array.from({ length: 11 }, () => 100);
  assert.equal(decide(pairsOf(eleven, [160, 160, 160, 160, 160, 160, 160, 160, 160, 160, 20])).word, "slower");
  assert.equal(decide(pairsOf(eleven, [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 9_000])).word, "undecided");
});

test("unstable, too few, missing and mixed runs are undecided, with the reason", () => {
  // Differences 200 -150 180 -100 40: the middle is 40, half of them lie between -100 and 180.
  const wild = decide(pairsOf([300, 300, 300, 300, 300], [500, 150, 480, 200, 340]));
  assert.deepEqual([wild.word, wild.deltaMs, wild.noiseMs], ["undecided", 40, 280]);
  assert.match(wild.why!, /not larger than the noise/);
  // Differences 50 (9 times) and -50 (twice): the middle half agrees, but 2 of 11 pairs do not.
  const split = decide(pairsOf(Array(11).fill(100), [150, 150, 150, 150, 150, 150, 150, 150, 150, 50, 50]));
  assert.equal(split.word, "undecided");
  assert.match(split.why!, /only 9 of 11 pairs/);
  const few = decide(pairsOf([10, 10, 10, 10], [500, 500, 500, 500]));
  assert.equal(few.word, "undecided");
  assert.match(few.why!, /4 pairs are too few/);
  assert.match(decide([]).why!, /no pair/);
  assert.match(decide(pairsOf([10, 10, 10, 10, 10], [500, NaN, 500, 500, 500])).why!, /not a number/);
  assert.match(decide(pairsOf(Array(5).fill(10), Array(5).fill(500)), false).why!, /same browser/);
});

test("a limit: the middle half of the runs has to lie on one side of it", () => {
  assert.equal(within([80, 85, 90, 95, 400], 100), "pass");
  assert.equal(within([20, 120, 130, 140, 150], 100), "fail");
  assert.equal(within([80, 90, 99, 110, 120], 100), "unknown");
  assert.equal(within([80, 85, 90, 95], 100), "unknown");
  assert.equal(within([], 100), "unknown");
});

test("times that only rise: the middle of them depends on how many runs were made", () => {
  // 20 ms and then 40 ms more with each run, as from a server that gets slower.
  const rising = Array.from({ length: 11 }, (_, i) => 20 + 40 * i);
  assert.equal(trendOf(rising), "rising");
  assert.equal(trendOf([...rising].reverse()), "falling");
  assert.equal(within(rising, 390), "unknown", "one run is over it, and the next one would be too");
  assert.equal(within(rising, 1_000), "pass");
  assert.equal(within(rising, 10), "fail");
  assert.equal(within([...rising].reverse(), 60), "unknown", "it gets faster, and the last run is within");
  assert.equal(within([...rising].reverse(), 390), "pass");
  // Not a trend: less than a frame in all, one run out of order, too few runs.
  assert.equal(trendOf([100, 101, 102, 103, 104]), undefined);
  assert.equal(trendOf([100, 300, 200, 180, 500]), undefined);
  assert.equal(trendOf([100, 200, 300, 400]), undefined);
});

interface Place { dir: string; ctx: CheckContext; part: (name: string, o: Record<string, unknown>) => Promise<void> }
async function place(work: (p: Place) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "di-speed-"));
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, "report"), readPath: (p) => resolve(dir, p), pageUrl: (u) => u };
  await mkdir(join(dir, "design-checks", "recipes"), { recursive: true });
  const part = (name: string, o: Record<string, unknown>) => writeFile(join(dir, "design-checks", `${name}.json`), JSON.stringify({ version: 1, component: name, viewport: { width: 600, height: 400 }, ...o }));
  try {
    await work({ dir, ctx, part });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const full = async (ctx: CheckContext) => JSON.parse(await readFile(join(ctx.outDir, "check-speed.json"), "utf8")) as {
  rawMs: { now: number[]; before?: number[] }; checks: { id: string; verdict: string; detail: string }[]; lead: string[];
  runs: { page: string; pair: number; warmUp: boolean; ms?: number; why?: string; longTasksMs?: number[]; layoutShift?: number }[]; setup: Record<string, string>; decision: { word: string; pairs: number };
};

test("it asks when something is missing, and opens nothing", () => place(async ({ ctx, part }) => {
  await part("plain", { url: "x.html", target: "#a" });
  const click = { op: "click", target: "#b" };
  await part("two", { url: "x.html", target: "#a", play: { timing: { open: { trigger: click, ready: "#p" }, close: { trigger: click, ready: "#p", gone: true } } } });
  await part("idle", { url: "x.html", target: "#a", play: { timing: { open: { trigger: { op: "waitVisible", target: "#p" }, ready: "#p" } } } });
  const which = await runCheck(ctx, "speed", {});
  assert.deepEqual([which.needs, which.headline], ["target", "Which part should be timed?"]);
  assert.match((await runCheck(ctx, "speed", { part: "plain" })).headline, /names no interaction to time/);
  const two = await runCheck(ctx, "speed", { part: "two" });
  assert.deepEqual([two.needs, two.next?.map((n) => n.spec.timing)], ["input", ["open", "close"]]);
  await assert.rejects(runCheck(ctx, "speed", { part: "two", timing: "other" }), /has no timing "other"/);
  await assert.rejects(runCheck(ctx, "speed", { part: "idle" }), /does nothing on the page/);
  const no = await runCheck(ctx, "speed", { part: "two", timing: "open" });
  assert.equal(no.needs, "permission");
}));

test("without a part it says where to start, and a quick comparison is refused before a page is opened", () => place(async ({ dir, ctx }) => {
  const none = await runCheck(ctx, "speed", {});
  assert.equal(none.needs, "target");
  assert.match(none.headline, /No part is described in this project yet.*docs\/COMMANDS\.md/);
  // 8 pages are room for a warm-up and 3 pairs, and 5 are needed.
  await copyFile(join(SAMPLE, "inventory.html"), join(dir, "inventory.html"));
  await copyFile(join(SAMPLE, "design-checks", "inventory.json"), join(dir, "design-checks", "inventory.json"));
  const small = await runCheck(ctx, "speed", { part: "inventory", against: "inventory.html", budget: "quick" });
  assert.deepEqual([small.needs, small.verdict, small.skipped], [undefined, "unknown", ["both pages: none was opened"]]);
  assert.match(small.headline, /quick run is too small.*3 pairs.*5 are needed/);
  assert.deepEqual(small.next?.map((n) => n.spec), [{ part: "inventory", against: "inventory.html", budget: "standard" }]);
}));

// What a person can see decides, on pages where that is not the same as "it is there". Each page says
// itself when that is. A computer can only be slower than that, so nothing is said about the most it may take.
const LOOK = "body{margin:0;font:16px/24px sans-serif;background:#fffbe9}main{padding:10px}#x{width:300px;height:80px;background:#cde}.off{display:none}";
const COVER = "#c{position:fixed;inset:0;background:#fff}";
const RESULT = '<div id="x" class="off">Result</div>';
const both = "$('x').classList.remove('off');$('c').classList.remove('off');";
const PAGES: Record<string, { css?: string; html: string; click: string; least: number | RegExp; gone?: true }> = {
  "a cover lies over it": { css: COVER, html: `${RESULT}<div id="c" class="off">Loading</div>`, click: `${both}wait(300,()=>$('c').remove())`, least: 300 },
  "a cover that lets clicks through": { css: `${COVER}#c{pointer-events:none}`, html: `${RESULT}<div id="c" class="off">Loading</div>`, click: `${both}wait(300,()=>$('c').remove())`, least: 300 },
  "a cover that never leaves": { css: COVER, html: `${RESULT}<div id="c" class="off">Loading</div>`, click: both, least: /under div#c/ },
  "a fade": { css: "#x{opacity:0;transition:opacity .4s linear}#x.on{opacity:1}", html: '<div id="x">Result</div>', click: "$('x').classList.add('on')", least: 390 },
  "a fade made by a script": { css: "#x{opacity:0}", html: '<div id="x">Result</div>', click: "const a=performance.now();(function f(){const v=Math.min(1,(performance.now()-a)/300);$('x').style.opacity=v;if(v<1)requestAnimationFrame(f)})()", least: 300 },
  "names that fade in inside it": { css: "#x{background:none;height:auto}p{height:40px;margin:0;background:#8ac;animation:k .3s linear both}@keyframes k{from{opacity:0}}p+p{animation-delay:.2s}", html: '<div id="x" class="off"><p>A</p><p>B</p></div>', click: "$('x').classList.remove('off')", least: 480 },
  "a drawer that slides in": { css: "#x{position:fixed;left:0;top:60px;transform:translateX(-100%);transition:transform .3s linear}#x.on{transform:none}", html: '<div id="x">Drawer</div>', click: "$('x').classList.add('on')", least: 290 },
  "a parent that folds out": { css: "#p{height:0;overflow:hidden;transition:height .3s linear}#p.on{height:80px}", html: '<div id="p"><div id="x">Inside</div></div>', click: "$('p').classList.add('on')", least: 290 },
  "it flashes and comes back": { html: RESULT, click: "const x=$('x');wait(20,()=>{x.classList.remove('off');requestAnimationFrame(()=>requestAnimationFrame(()=>x.classList.add('off')))});wait(350,()=>x.classList.remove('off'))", least: 350 },
  "it is in a shadow root": { html: "<tide-card></tide-card>", click: "wait(60,()=>{document.querySelector('tide-card').shadowRoot.getElementById('x').style.display='block'})", least: 60 },
  "it is below the window": { css: "#x{margin-top:900px}", html: RESULT, click: "$('x').classList.remove('off')", least: /outside the window/ },
  "it never rests": { html: RESULT, click: "$('x').classList.remove('off');(function f(){$('x').style.marginLeft=20+20*Math.sin(performance.now()/150)+'px';requestAnimationFrame(f)})()", least: /kept moving or fading/ },
  // Healthy pages: none of this may hold the clock up.
  "an animation without an end": { css: "#x{animation:p 1s infinite alternate}@keyframes p{from{opacity:.6;transform:scale(.95)}}", html: RESULT, click: "$('x').classList.remove('off')", least: 0 },
  "a veil one can see through": { css: "#c{position:fixed;inset:0;background:rgba(0,0,0,.4)}#x{pointer-events:none}", html: `${RESULT}<div id="c" class="off"></div>`, click: both, least: 0 },
  "a message that leaves by itself": { css: "#x{opacity:0}#x.on{animation:t 2s linear}@keyframes t{10%,90%{opacity:1}}", html: '<div id="x">Saved</div>', click: "$('x').classList.add('on')", least: 190 },
  "an answer that is still being written": { css: "#x{height:auto}", html: RESULT, click: "$('x').classList.remove('off');setInterval(()=>$('x').append(' and one more word'),25)", least: 0 },
  "a panel that slides out": { css: "#x{position:fixed;right:0;top:0;transition:transform .2s linear}#x.on{transform:translateX(100%)}", html: '<div id="x">Panel</div>', click: "$('x').classList.add('on')", least: 190, gone: true },
  "it is taken away": { html: '<div id="x">Panel</div>', click: "wait(50,()=>$('x').remove())", least: 50, gone: true },
};

test("the clock stops when a person can see the result at rest", opts, async () => {
  const browser = await launchBrowser();
  try {
    for (const [name, p] of Object.entries(PAGES)) for (let turn = 1; ; turn++) {
      const page = await browser.newPage({ viewport: { width: 700, height: 500 } });
      await page.setContent(`<!doctype html><meta charset="utf-8"><style>${LOOK}${p.css ?? ""}</style><main><button id="go">Go</button>${p.html}</main><script>
const $ = (id) => document.getElementById(id), wait = (ms, f) => setTimeout(f, ms);
customElements.define("tide-card", class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = '<p id="x" style="display:none">Inside</p>'; } });
$("go").onclick = () => { ${p.click} };</script>`);
      const timing = { trigger: { op: "click" as const, target: "#go" }, ready: "#x", ...(p.gone ? { gone: p.gone } : {}) };
      assert.equal(await page.evaluate(clockFor(timing, p.least instanceof RegExp ? 1_000 : 8_000)), "ready", name);
      await page.click("#go");
      const r = (await page.evaluate("globalThis[Symbol.for('design-inspector.clock')]()")) as { ms?: number; late?: string; flashes?: number; gapMs?: number };
      // A browser that stood still for three frames starts an animation in the past. That turn says nothing.
      if (typeof p.least === "number" && r.ms! < p.least && r.gapMs! > 50 && turn < 5) { await page.close(); continue; }
      if (p.least instanceof RegExp) assert.match(r.late ?? `it took ${r.ms} ms`, p.least, name);
      else assert.ok(r.ms! >= p.least, `${name}: ${JSON.stringify(r)}`);
      if (name.startsWith("it flashes")) assert.equal(r.flashes, 1);
      // Still being written for as long as the page is open, so this one has an upper end as well.
      if (name.startsWith("an answer")) assert.ok(r.ms! < 5_000, `${name}: ${r.ms}`);
      await page.close();
      break;
    }
  } finally {
    await browser.close();
  }
});

test("the sample against itself: whole pairs in turns, raw values, and no claim of a difference", opts, () => place(async ({ dir, ctx }) => {
  await copyFile(join(SAMPLE, "inventory.html"), join(dir, "inventory.html"));
  await copyFile(join(SAMPLE, "design-checks", "inventory.json"), join(dir, "design-checks", "inventory.json"));
  const r = await runCheck(ctx, "speed", { part: "inventory", against: "inventory.html" });
  const f = await full(ctx);
  const timed = f.runs.filter((x) => !x.warmUp);
  assert.equal(f.runs.filter((x) => x.warmUp).length, 2);
  assert.equal(f.rawMs.now.length, f.rawMs.before!.length);
  assert.equal(f.rawMs.now.length, 11);
  // Before now, now before, before now.
  assert.deepEqual(timed.slice(0, 6).map((x) => x.page), ["before", "now", "now", "before", "before", "now"]);
  assert.ok(timed.every((x) => x.ms! >= 0 && Array.isArray(x.longTasksMs) && typeof x.layoutShift === "number"));
  assert.equal(r.verdict, "unknown");
  assert.match(r.headline, /^Undecided/);
  assert.match(r.tested!, /11 pairs of 11/);
  assert.match(r.notes.join(" "), /this computer.*no frame rate/);
  assert.match(f.setup.browser, /^\d+\./);
  // Another page than the example would be clicked on without a yes.
  await writeFile(join(dir, "other.html"), "<!doctype html><main id=inventory>x</main>");
  assert.equal((await runCheck(ctx, "speed", { part: "inventory", against: "other.html" })).needs, "permission");
}));

test("sooner with another result is no \"faster\"", opts, () => place(async ({ dir, ctx, part }) => {
  // The new page leaves out the slow half of the work: there it is quick, and there is nothing in it.
  const page = (wait: number, text: string) => `<!doctype html><meta charset="utf-8"><style>${LOOK}</style><main><button id="go">Go</button><div id="x" class="off">${text}</div></main><script>document.getElementById("go").onclick=()=>setTimeout(()=>document.getElementById("x").classList.remove("off"),${wait})</script>`;
  await writeFile(join(dir, "old.html"), page(150, "<b style='display:block;height:70px;background:#246'></b>"));
  await writeFile(join(dir, "new.html"), page(0, ""));
  await part("half", { url: "new.html", target: "main", play: { timing: { open: { trigger: { op: "click", target: "#go" }, ready: "#x", mostMs: 60_000 } } } });
  await allow(ctx, await loadPart(ctx, "half"));
  const r = await runCheck(ctx, "speed", { part: "half", against: "old.html" });
  assert.equal(r.verdict, "unknown");
  assert.match(r.headline, /^Undecided: .*the two pages do not look the same when it is done/);
  // The limit is about the page now, whatever the other one does.
  assert.equal((await full(ctx)).checks.find((c) => c.id === "limit")!.verdict, "pass");
  assert.ok(!r.next?.some((n) => /more runs/.test(n.label)));
}));

// A page of its own: a panel that fades in and closes with a key, a door that never opens, a shift.
const OWN = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;font:16px/24px sans-serif}#panel{opacity:0;transition:opacity .2s;height:60px;background:#246}#panel.on{opacity:1}
#late,#push{display:none;height:50px}#push.on{display:block}</style>
<main id="desk"><button id="open">Open</button><button id="stuck">Stuck</button><button id="post">Send</button>
<div id="push"></div><div id="panel">Panel</div><p id="late">Late</p><p id="hint">Press Escape to close this hint.</p></main>
<script>
const $ = (id) => document.getElementById(id);
$("open").onclick = () => { $("push").classList.add("on"); $("panel").classList.add("on"); };
$("post").onclick = () => { fetch("/save", { method: "POST", body: "x" }).catch(() => {}).then(() => $("panel").classList.add("on")); };
addEventListener("keydown", (e) => { if (e.key === "Escape") setTimeout(() => $("hint").remove(), 30); });
</script>`;

test("a page of its own: key and gone, a limit, a recipe, a refused request, and what never shows", opts, () => place(async ({ ctx, part, dir }) => {
  let posts = 0;
  const server = createServer((q, a) => { if (q.method === "POST") posts++; a.setHeader("content-type", "text/html"); a.end(OWN); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const click = (target: string) => ({ op: "click", target });
    await part("desk", { url: `${at}/`, target: "#desk", play: { timing: {
      open: { trigger: click("#open"), ready: "#panel", mostMs: 60_000 },
      close: { trigger: { op: "key", key: "Escape" }, ready: "#hint", gone: true },
      stuck: { trigger: click("#stuck"), ready: "#late" },
      send: { trigger: click("#post"), ready: "#panel" },
      done: { trigger: click("#open"), ready: "#hint" },
      wrong: { trigger: click("#open"), ready: "#[" },
    } } });
    assert.equal((await runCheck(ctx, "speed", { part: "desk", timing: "open" })).needs, "permission");
    await allow(ctx, await loadPart(ctx, "desk"));

    const open = await runCheck(ctx, "speed", { part: "desk", timing: "open" });
    let f = await full(ctx);
    assert.equal(open.verdict, "pass", open.headline);
    assert.deepEqual(f.checks.map((c) => [c.id, c.verdict]), [["limit", "pass"]]);
    assert.equal(f.rawMs.now.length, 5);
    assert.ok(f.runs.every((x) => x.layoutShift! > 0), "the 50 px that push the panel down were seen");

    await writeFile(join(dir, "design-checks", "recipes", "closing.json"), JSON.stringify({ schemaVersion: 1, name: "closing", targetKey: "desk", task: "speed", use: ["close"], viewports: [{ width: 500, height: 300 }] }));
    const close = await runCheck(ctx, "speed", { recipe: "closing" });
    f = await full(ctx);
    // Without a limit and without another page, nothing is called fast or slow.
    assert.equal(close.verdict, "skipped");
    assert.match(close.headline, /^"close" took .*does not say if it is fast or slow/);
    assert.equal(f.setup.window, "500 by 300 px");
    // Worked out from the page: it waits 30 ms by itself, and no clock can show less.
    assert.ok(f.rawMs.now.every((v) => v >= 29), JSON.stringify(f.rawMs.now));

    const send = await runCheck(ctx, "speed", { part: "desk", timing: "send" });
    assert.match(send.notes.join(" "), /tried to send something \d+ times. That was refused/);
    assert.equal(posts, 0);

    const done = await runCheck(ctx, "speed", { part: "desk", timing: "done" });
    assert.equal(done.verdict, "unknown");
    assert.match(done.headline, /could not be timed: #hint can be seen before the click on #open/);
    await assert.rejects(runCheck(ctx, "speed", { part: "desk", timing: "wrong" }), /not a valid CSS selector/);

    const stuck = await runCheck(ctx, "speed", { part: "desk", timing: "stuck" });
    f = await full(ctx);
    assert.equal(stuck.verdict, "unknown");
    assert.match(stuck.headline, /#late could not be seen 10 s after the click on #stuck/);
    assert.equal(f.runs.length, 2, "it stops after the second run without a time");

    // The yes was for this address, and not for another program on this computer.
    await assert.rejects(runCheck(ctx, "speed", { part: "desk", timing: "open", against: "http://127.0.0.1:9/" }), /You allowed clicking there, not at/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}));

test("a run without a time is no pass, and a click that leads away a moment later is told as that", opts, () => place(async ({ ctx, part }) => {
  const loads = new Map<string, number>();
  const server = createServer((q, a) => {
    a.setHeader("content-type", "text/html");
    // The third time the result is there before the click, so that one run has no time.
    const n = (loads.get(q.url!) ?? 0) + 1;
    loads.set(q.url!, n);
    const there = q.url!.startsWith("/once") && n === 3;
    const click = q.url === "/away" ? "setTimeout(()=>location.href='/next',100)" : "document.getElementById('x').style.display='block'";
    a.end(`<!doctype html><button id="go">Go</button><div id="x" style="display:${there ? "block" : "none"};height:80px;background:#246">Result</div><script>document.getElementById("go").onclick=()=>{${click}}</script>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const name of ["once", "away"]) {
      await part(name, { url: `${at}/${name}`, target: "body", play: { timing: { open: { trigger: { op: "click", target: "#go" }, ready: "#x", mostMs: 60_000 } } } });
      await allow(ctx, await loadPart(ctx, name));
    }
    const once = await runCheck(ctx, "speed", { part: "once", budget: "standard" });
    assert.equal(once.verdict, "unknown", once.headline);
    assert.match(once.headline, /^1 of \d+ runs gave no time: #x can be seen before/);
    // Without a limit the time is still told, and so is that there is no limit.
    await part("bare", { url: `${at}/once?bare`, target: "body", play: { timing: { open: { trigger: { op: "click", target: "#go" }, ready: "#x" } } } });
    await allow(ctx, await loadPart(ctx, "bare"));
    const bare = await runCheck(ctx, "speed", { part: "bare" });
    assert.equal(bare.verdict, "unknown", bare.headline);
    assert.match(bare.headline, /^1 of 5 runs gave no time: .*"open" took \d+ ms \(the middle of 4 runs\)\.$/);
    assert.match(bare.skipped!.join(" "), /sets no "mostMs"/);
    const away = await runCheck(ctx, "speed", { part: "away" });
    assert.equal(away.verdict, "unknown");
    assert.match(away.headline, /could not be timed: The page opened another document/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}));
