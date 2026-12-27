// The second independent review: page checks and the debugger. Each test failed before its fix.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { approve } from "../src/checks/baseline.js";
import { debugDesign, type DebugOptions } from "../src/checks/debug.js";
import { lockSchema, visualLock } from "../src/checks/lock.js";
import { checkNotes, notesSchema } from "../src/checks/notes.js";
import type { CheckContext } from "../src/checks/page.js";
import { replayScenario, scenarioSchema } from "../src/checks/scenario.js";
import { stressSchema, stressTest } from "../src/checks/stress.js";
import { browserAvailable, closeSharedBrowser, INVENTORY, withCss, withFixture, type Folder } from "./checks-fixtures.js";

after(() => closeSharedBrowser());
const ready = await browserAvailable();
const opts = { timeout: 240_000, skip: ready ? false : "no browser" };
const at = { width: 900, height: 600 };
const ctx = (f: Folder): CheckContext => ({ baseDir: f.dir, outDir: join(f.dir, ".design-inspector"), readPath: (p) => resolve(f.dir, p), pageUrl: (u) => u, reuseBrowser: true });
const doc = (css: string, body: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/24px Arial}p,h2{margin:0}${css}</style>${body}`;
const on = (html: string, run: (f: Folder) => Promise<void>) => withFixture(html, "<!doctype html><p>", at, run);
const debug = (page: string, design: string, o: Partial<DebugOptions> = {}) => withFixture(page, design, at, (f) => debugDesign({ reference: f.reference, url: f.url, baseDir: f.dir, reuseBrowser: true, ...o }));

test("a step that opens another page is taken once, and what follows is not measured there", opts, async () => {
  const seen: string[] = [];
  const server = createServer((q, s) => {
    seen.push(`${q.method} ${q.url}`);
    const n = Number(/\d+/.exec(q.url ?? "")?.[0] ?? 1);
    s.setHeader("content-type", "text/html");
    s.end(doc("", `<a id="link" href="/item/${n + 1}">next</a><form method="post" action="/item/${n + 1}"><button id="next">Next ${n}</button></form>`));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/item/1`;
    await on("<p>", async (f) => {
      await assert.rejects(visualLock(ctx(f), lockSchema.parse({ version: 1, name: "a", url, viewport: at, steps: [{ op: "click", target: "#next" }], items: [{ id: "x", selector: "#next" }] })), /opened another page/);
      assert.equal(seen.filter((x) => x.startsWith("POST")).length, 1, seen.join(", "));
      const go = (steps: object[]) => replayScenario(ctx(f), scenarioSchema.parse({ version: 1, scenario: "s", url, viewport: at, steps }));
      const key = await go([{ op: "capture", state: "a" }, { op: "focus", target: "#link" }, { op: "key", key: "Enter" }, { op: "capture", state: "b" }]);
      assert.deepEqual([key.verdict, key.states.map((s) => s.verdict)], ["unknown", ["pass", "unknown"]]);
      const stopped = await go([{ op: "capture", state: "a" }, { op: "click", target: "#missing", timeoutMs: 300 }]);
      assert.equal(stopped.verdict, "unknown", "a replay that stopped is not a pass");
    });
    assert.equal(scenarioSchema.safeParse({ version: 1, scenario: "s", url, viewport: at, steps: [{ op: "capture", state: "a" }, { op: "capture", state: "a" }] }).success, false);
  } finally {
    server.close();
  }
});

test("a page address is confined before the file system is asked about it", async () => {
  const looked: string[] = [];
  const original = fs.existsSync;
  fs.existsSync = ((p: string) => (looked.push(String(p)), original(p))) as typeof fs.existsSync;
  syncBuiltinESMExports();
  try {
    const c: CheckContext = { baseDir: process.cwd(), outDir: "x", readPath: (p) => p, pageUrl: () => { throw new Error("Refused"); } };
    await assert.rejects(stressTest(c, stressSchema.parse({ version: 1, url: "\\\\files.example\\share\\page.html", from: 300, to: 301 })), /Refused/);
    assert.deepEqual(looked.filter((p) => p.includes("files.example")), []);
  } finally {
    fs.existsSync = original;
    syncBuiltinESMExports();
  }
});

test("stress and scenario say when they did not see everything", opts, () =>
  on(doc("i{display:inline-block;width:4px;height:4px}.cut{width:200px;overflow:hidden;white-space:nowrap}", `${"<i></i>".repeat(1600)}<div class="cut">${"long text ".repeat(20)}</div><iframe srcdoc="x"></iframe>`), async (f) => {
    const s = await stressTest(ctx(f), stressSchema.parse({ version: 1, url: f.url, from: 600, to: 601, exhaustive: true }));
    assert.equal(s.verdict, "unknown");
    assert.match(s.notes.join(" "), /more elements than are read.*1 embedded frame/);
    const r = await replayScenario(ctx(f), scenarioSchema.parse({ version: 1, scenario: "s", url: f.url, viewport: at, steps: [{ op: "capture", state: "a" }] }));
    assert.equal(r.verdict, "unknown");
    assert.match(r.notes.join(" "), /embedded frame/);
  }));

test("stress: text running out of the window is found, also when only its paragraph is looked at", opts, () =>
  on(doc("", `<p id="t">${"unbreakable".repeat(10)}</p>`), async (f) => {
    const r = await stressTest(ctx(f), stressSchema.parse({ version: 1, url: f.url, from: 300, to: 303, exhaustive: true, selector: "#t" }));
    assert.equal(r.verdict, "fail");
  }));

test("stress: a request that never ends is waited for once", opts, async () => {
  const held: { end(): void }[] = [];
  const server = createServer((q, s) => {
    if (q.url === "/poll") return void held.push(s);
    s.setHeader("content-type", "text/html");
    s.end(doc("", "<p>x</p><script>fetch('/poll')</script>"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await on("<p>", async (f) => {
      const start = Date.now();
      const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
      const r = await stressTest({ ...ctx(f), waitUntil: "load" }, stressSchema.parse({ version: 1, url, from: 400, to: 419, exhaustive: true }));
      assert.equal(r.tested.length, 20);
      assert.ok(Date.now() - start < 25_000, `${Date.now() - start} ms`);
    });
  } finally {
    held.forEach((s) => s.end());
    server.close();
  }
});

test("lock: parts that were never approved are unknown, and a see-through part is not visible", opts, () =>
  on(INVENTORY, async (f) => {
    const c = ctx(f);
    const spec = (items: object[]) => lockSchema.parse({ version: 1, name: "hud", url: f.url, viewport: at, items });
    await visualLock(c, spec([{ id: "hud", selector: ".hud" }]));
    await approve(f.dir, c.outDir, "hud");
    const more = await visualLock(c, spec([{ id: "hud", selector: ".hud", kind: "pixels" }, { id: "new", selector: ".nowhere" }]));
    assert.equal(more.verdict, "unknown");
    assert.deepEqual(more.checks.map((x) => x.id), ["hud", "hud-new", "new-new"]);
    await f.write("index.html", withCss(INVENTORY, ".hud{opacity:0}"));
    assert.equal((await visualLock(c, spec([{ id: "hud", selector: ".hud" }]))).verdict, "fail");
  }));

test("instructions: a goal that asks nothing is refused, and the other direction has to stay", opts, () =>
  on(INVENTORY, async (f) => {
    const spec = (n: object) => ({ version: 1, url: f.url, viewport: at, notes: [{ id: "a", target: ".hud", from: { x: 788, y: 256, width: 120, height: 32 }, ...n }] });
    for (const n of [{ operation: "move" }, { operation: "resize" }]) assert.equal(notesSchema.safeParse(spec(n)).success, false);
    // It is 20 px further left as asked, but 300 px lower than when the note was made.
    const r = await checkNotes(ctx(f), notesSchema.parse(spec({ operation: "move", dx: -20 })));
    assert.equal(r.verdict, "fail");
    assert.match(r.checks[0].detail, /y 556/);
  }));

test("debug: a correct narrower cap is not rejected because of an ellipsis or a scrolling row, and does not crash", opts, async () => {
  const css = "main{max-width:900px;margin:0 auto;padding:20px;background:#2b3a55}h2{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#fff}.strip{overflow-x:auto;display:flex}.strip i{flex:0 0 300px;height:40px;background:#d9b779}";
  const body = `<main><h2>${"A long title that ends in dots ".repeat(5)}</h2><div class="strip"><i></i><i></i><i></i><i></i></div></main>`;
  const r = await debug(doc(css, body), doc(`${css}main{max-width:760px}`, body));
  assert.equal(r.primary?.explanation, "trial-supported", JSON.stringify(r.trials, null, 1));
  assert.match(JSON.stringify(r.primary?.trial?.css), /760px/);
  const wide = await debug(doc(css, body), doc(`${css}main{max-width:760px}`, body), { tries: [{ selector: "main", css: { width: "2000px", "max-width": "none" } }], maxTrials: 0 });
  assert.equal(wide.trials[0].verdict === "supported", false);
});

test("debug: a change that helps a little, or an unpainted wrapper, is not presented as proven", opts, async () => {
  const cards = "main{width:600px}.c{padding:16px;margin-bottom:12px;background:#dde6f0}";
  const text = `<main>${"<div class=\"c\"><p>One line of text here</p><p>And another one</p></div>".repeat(3)}</main>`;
  const lines = await debug(doc(`${cards}p{line-height:24px}`, text), doc(`${cards}p{line-height:30px}`, text));
  assert.notEqual(lines.primary?.trial && lines.primary.explanation === "trial-supported" && /padding|height$/.test(Object.keys(lines.primary.trial.css)[0] ?? "") && !/line-height/.test(Object.keys(lines.primary.trial.css)[0]), true, JSON.stringify(lines.primary));
  const wrap = "main{max-width:900px;margin:0 auto;padding:0 50px}i{display:block;height:80px;margin-bottom:10px;background:#33506b}";
  const w = await debug(doc(wrap, "<main><i></i><i></i></main>"), doc(`${wrap}main{padding:0 20px}`, "<main><i></i><i></i></main>"));
  assert.notEqual(w.primary?.explanation, "trial-supported", JSON.stringify(w.primary));
  assert.match(`${w.primary?.uncertainty} ${w.primary?.alternatives}`, /padding/);
});

test("debug: moving out of the window, fading, spilling and cutting off are never supported", opts, async () => {
  const css = "main{width:600px;padding:20px;background:#eef2f7}.t{background:#dfe8d8;padding:10px;margin-bottom:10px}.clip{overflow:hidden;display:flex}.clip i{flex:0 0 120px;height:50px;background:#a34d5c}";
  const body = `<main><div class="t">${"Several words of text that wrap over a few lines. ".repeat(6)}</div><h2>Next heading</h2><div class="clip"><i></i><i></i></div></main>`;
  const tries: DebugOptions["tries"] = [
    { selector: "h2", css: { translate: "-900px 0" } },
    { selector: "h2", css: { opacity: "0.01" } },
    { selector: ".t", css: { height: "50px" } },
    { selector: ".clip i:first-child", css: { "margin-left": "-100px" } },
  ];
  // The design has none of it, so every one of them brings the picture closer.
  const r = await debug(doc(css, body), doc(`${css}h2{visibility:hidden}.t{height:50px;overflow:hidden}.clip i:first-child{margin-left:-100px}`, body), { tries, maxTrials: 0 });
  assert.equal(r.trials.length, 4);
  for (const t of r.trials) assert.ok(t.verdict !== "supported" && t.guards.some((g) => g.verdict === "fail"), JSON.stringify(t));
});

test("debug: protected parts below the window are unknown, hidden ones at a control width do not count, and wrapping is tested narrower", opts, async () => {
  const wide = withCss(INVENTORY, ".vault{max-width:840px}@media(max-width:700px){.hud{display:none}}");
  const now = withCss(INVENTORY, ".vault{max-width:700px}@media(max-width:700px){.hud{display:none}}");
  const good = await debug(now, wide, { protect: [".hud"], controls: [600] });
  assert.equal(good.primary?.explanation, "trial-supported", JSON.stringify(good.trials));
  const low = now.replace("</main>", '</main><footer style="position:absolute;top:900px;width:200px;height:40px;background:#333"></footer>');
  const under = await debug(low, wide, { protect: ["footer"], controls: [600] });
  assert.ok(under.trials[0].guards.some((g) => g.verdict === "unknown" && /outside the window/.test(g.detail)), JSON.stringify(under.trials[0]));
  const nowrap = await debug(INVENTORY, withCss(INVENTORY, ".filters{flex-wrap:nowrap}"), { tries: [{ selector: ".filters", css: { "flex-wrap": "nowrap" } }], maxTrials: 0 });
  assert.ok(nowrap.trials[0].guards.some((g) => g.id.startsWith("width-") && g.id !== "width-900") || nowrap.trials[0].verdict !== "supported", JSON.stringify(nowrap.trials[0]));
});

