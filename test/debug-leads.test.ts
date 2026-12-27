// The debugger tries what the inspection says first, and calls it supported only when the picture holds it.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { debugDesign, type DebugOptions } from "../src/checks/debug.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

after(() => closeSharedBrowser());
const ready = await browserAvailable();
const opts = { timeout: 240_000, skip: ready ? false : "no browser" };
const at = { width: 900, height: 600 };
const doc = (css: string, body: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/24px Arial}p,h2,h3{margin:0}${css}</style>${body}`;
const debug = (page: string, design: string, o: Partial<DebugOptions> = {}) => withFixture(page, design, at, (f) => debugDesign({ reference: f.reference, url: f.url, baseDir: f.dir, reuseBrowser: true, ...at, ...o }));
const best = (r: Awaited<ReturnType<typeof debug>>) => r.trials.find((t) => t.verdict === "supported" && t.change === r.primary?.trial);

const CARDS = "main{padding:24px;display:grid;gap:16px;width:640px}.card{padding:16px;background:#e8eef5}.card h3{font-size:18px}.card p{color:#46566a}";
const BODY = `<main>${["North gate", "Old lock", "Ferry pier"].map((t) => `<section class="card"><h3>${t}</h3><p>Open from seven until nine</p></section>`).join("")}</main>`;

test("one change of a shared rule is tried on every element that has it", opts, async () => {
  const r = await debug(doc(`${CARDS}.card h3{font-size:24px}`, BODY), doc(CARDS, BODY));
  const t = best(r);
  assert.ok(t, JSON.stringify(r.trials, null, 1));
  assert.equal(t.change.css["font-size"], "18px");
  assert.equal(t.change.selectors.length, 3, JSON.stringify(t.change));
  assert.ok(t.changedPixelsAfter <= 0.1 * t.changedPixelsBefore, JSON.stringify(t));
});

test("the same page and design give the same trials and the same answer", opts, async () => {
  const [page, design] = [doc(`${CARDS}.card{padding:26px}`, BODY), doc(CARDS, BODY)];
  const told = (r: Awaited<ReturnType<typeof debug>>) => JSON.stringify([r.primary?.target, r.primary?.explanation, r.trials.map((t) => [t.change, t.verdict, t.errorBefore, t.errorAfter])]);
  assert.equal(told(await debug(page, design)), told(await debug(page, design)));
});

test("a second, independent mistake stays after the first one is explained", opts, async () => {
  const r = await debug(doc(`${CARDS}.card{padding:26px}.card p{color:#c2410c}`, BODY), doc(CARDS, BODY));
  const t = best(r);
  assert.ok(t, JSON.stringify(r.trials, null, 1));
  assert.ok(Object.keys(t.change.css).every((k) => k.startsWith("padding")), JSON.stringify(t.change));
  assert.ok(t.changedPixelsAfter > 0, "the colour is still wrong with the padding right");
  const left = r.remaining.filter((c) => / > p$/.test(c.target));
  assert.equal(left.length, 3, JSON.stringify(r.remaining));
  assert.ok(left.every((c) => /text color ≈ #4\d5\d6/.test(c.summary)), JSON.stringify(left));
});

test("a difference no change can explain is left open", opts, async () => {
  const pattern = "main{padding:24px}div{width:300px;height:120px;background:#1e293b}";
  const r = await debug(doc(pattern, "<main><div></div></main>"), doc(`${pattern}div{background:repeating-linear-gradient(45deg,#1e293b 0 10px,#64748b 10px 20px)}`, "<main><div></div></main>"));
  assert.equal(best(r), undefined, JSON.stringify(r.trials, null, 1));
  assert.notEqual(r.primary?.explanation, "trial-supported");
});

test("a page too wide for the narrower window as it is does not speak against a change", opts, async () => {
  const wide = `${CARDS}.bar{width:780px;height:20px;background:#94a3b8}`;
  const body = `${BODY}<div class="bar"></div>`;
  // Nothing gets worse there, so it is checked like any other.
  const same = await debug(doc(`${wide}.card{padding:26px}`, body), doc(wide, body));
  assert.ok(best(same), JSON.stringify(same.trials, null, 1));
  assert.equal(same.primary?.explanation, "trial-supported");
  // The right change makes it wider still: then it stays open, and is said to.
  const [page, design] = [doc(`${wide}.bar{width:740px}`, body), doc(`${wide}.bar{width:790px}`, body)];
  const r = await debug(page, design);
  assert.ok(best(r), JSON.stringify(r.trials, null, 1));
  assert.equal(r.primary?.explanation, "likely", JSON.stringify([r.trials, r.notes], null, 1));
  assert.match(r.notes.join(" "), /wider than the window as it is/);
  // Asked for by name, that width counts.
  const asked = await debug(page, design, { controls: [500] });
  assert.equal(best(asked), undefined, JSON.stringify(asked.trials, null, 1));
});

test("room for a missing row is not the answer to the row", opts, async () => {
  const css = "nav{width:220px;padding:16px;background:#e8eef5}ul{margin:0;padding:0;list-style:none}li{margin-bottom:8px}a{display:flex;justify-content:space-between;padding:8px 12px}.on{background:#1d4ed8;color:#fff}h2{margin-top:12px;font-size:14px}";
  const row = (r: string) => `<li><a class="${r === "Reports" ? "on" : "off"}"><span>${r}</span><span>${r.length}</span></a></li>`;
  const list = (rows: string[]) => `<nav><ul>${rows.map(row).join("")}</ul><h2>What comes after it</h2></nav>`;
  const r = await debug(doc(css, list(["Openings", "Reports"])), doc(css, list(["Openings", "Interviews", "Reports"])));
  assert.equal(best(r), undefined, JSON.stringify(r.trials, null, 1));
  // The same list with the space itself wrong: there it is the answer.
  const all = list(["Openings", "Interviews", "Reports"]);
  const spaced = await debug(doc(`${css}li{margin-bottom:22px}`, all), doc(css, all));
  assert.ok(best(spaced), JSON.stringify(spaced.trials, null, 1));
});

test("a height is no answer for a box that is as high as what is in it", opts, async () => {
  const css = "header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;padding:14px 24px;background:#1f3a5f;color:#fff}nav{display:flex;gap:18px}main{padding:24px}.box{height:120px;background:#d9b779}";
  const body = '<header><b>Harbour desk</b><nav><a>Berths</a><a>Tides</a><a>Crew</a><a>Weather</a></nav></header><main><div class="box"></div></main>';
  const r = await debug(doc(`${css}header{padding:26px 24px}`, body), doc(css, body));
  assert.ok(r.trials.length > 0 && r.trials.every((t) => !("height" in t.change.css)), JSON.stringify(r.trials, null, 1));
  assert.ok(best(r)?.change.css["padding-top"], JSON.stringify(r.primary));
  // With a height of its own that is the answer.
  const own = await debug(doc(`${css}header{height:80px}`, body), doc(`${css}header{height:52px}`, body));
  assert.equal(best(own)?.change.css.height, "52px", JSON.stringify(own.trials, null, 1));
});

test("a change that makes a phone page much too wide is not supported, also when it is a little too wide as it is", opts, async () => {
  const css = "main{padding:24px}.chart{height:120px;background:#3c7a6b;margin-bottom:16px}.box{padding:12px;background:#e2c08d}";
  const body = '<main><div class="chart"></div><div class="box"><p>Open from seven until nine</p></div></main>';
  const r = await debug(doc(`${css}.box{width:300px}`, body), doc(`${css}.box{max-width:700px}`, body));
  assert.equal(best(r), undefined, JSON.stringify(r.trials, null, 1));
  assert.match(r.trials.map((t) => t.reason).join(" "), /At 320 px the page becomes \d+ px wider/);
});

test("a finding nothing can test does not rule out the change that works", opts, async () => {
  const css = "main{padding:24px}.bar{margin-bottom:12px;display:flex;gap:16px;padding:10px;background:#29343f;width:640px}.bar i{width:60px;height:40px;background:#d9b779}";
  const body = '<main><div class="bar"><i></i><i></i></div><div class="bar"><i></i><i></i></div></main>';
  const r = await debug(doc(css, body), doc(`${css}.bar{justify-content:space-between}`, body));
  assert.equal(best(r)?.change.css["justify-content"], "space-between", JSON.stringify(r.trials, null, 1));
  assert.ok(!r.trials.some((t) => t.verdict === "rejected"), JSON.stringify(r.trials, null, 1));
});

test("an element that is right keeps its value, also when it has the class of the wrong ones", opts, async () => {
  const css = ".card{display:block;height:80px;padding:24px;background:#3c7a6b}.card b{display:inline-block;padding:0 6px;background:#f3d9a2;font:700 14px/20px Arial}main{padding:20px;width:600px;display:grid;grid-template-columns:repeat(3,1fr);gap:16px}aside{position:absolute;left:640px;top:20px;width:174px}";
  const cards = (n: number) => '<section class="card"><b>Gate</b></section>'.repeat(n);
  const body = `<main>${cards(6)}</main><aside>${cards(1)}</aside>`;
  const r = await debug(doc(css, body), doc(`${css}main .card{padding-inline:8px}`, body));
  const t = best(r);
  assert.ok(t, JSON.stringify(r.trials, null, 1));
  assert.equal(t.change.selectors.length, 6, JSON.stringify(t.change));
  assert.ok(!t.change.selectors.some((s) => s.startsWith("aside")), JSON.stringify(t.change));
});

test("a heading without a class is changed in every box of the same class", opts, async () => {
  const r = await debug(doc(`${CARDS}main{gap:40px}.card h3{margin-bottom:20px}`, BODY), doc(`${CARDS}.card h3{margin-bottom:6px}`, BODY));
  const t = best(r);
  assert.ok(t, JSON.stringify(r.trials, null, 1));
  assert.equal(t.change.selectors.length, 3, JSON.stringify(t.change));
});
