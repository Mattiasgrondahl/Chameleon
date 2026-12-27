import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Layout heuristics fixed in review round 4 (lane analyzeB): text that renders differently,
// a sidebar width change, and a flex/grid gap change. Each test must stay fixed.
let available = false;
let dir = "";
let counter = 0;

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip half the suite.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = await mkdtemp(join(tmpdir(), "di-review4-analyzeB-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "*{box-sizing:border-box}body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#1f2937}";
async function page(css: string, body: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return pathToFileURL(file).href;
}

async function run(refCss: string, curCss: string, body: string, size = { width: 900, height: 600 }): Promise<CompareResult> {
  const ref = await capturePage({ url: await page(refCss, body), ...size, dom: false });
  const cur = await capturePage({ url: await page(curCss, body), ...size });
  return compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
}
const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (f: Finding[]) =>
  JSON.stringify(f.map((x) => `${x.severity} ${x.category} ${x.element} ${x.property ?? ""} ${x.expected} | ${x.actual}`));

// #5: line-height and font-weight changes.
test("a line-height change on multi-line text is a line-height finding on that text", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (lh: number) => `article{width:560px;margin:40px}p{font-size:16px;line-height:${lh}px;margin:0 0 16px}h2{font-size:20px;margin:0 0 12px}`;
  const body = `<article><p>When our monorepo crossed two hundred packages, CI started taking over twenty minutes. We tried the obvious fixes first.</p><h2>Caching</h2><p>Remote caching cut the median run by half.</p></article>`;
  const r = await run(css(28), css(24), body);
  const f = important(r);
  const lh = f.find((x) => x.category === "typography" && x.property === "line-height");
  assert.ok(lh, show(r.findings));
  assert.equal(lh.element, "p:nth-of-type(1)");
  assert.match(lh.expected, /line-height ≈ 28px/);
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.ok(!r.findings.some((x) => /was not found/.test(x.actual)), show(r.findings));
});

test("a font-weight change on a button is named as font-weight, not as text that was not found", async (t) => {
  if (!available) return t.skip("no browser");
  const btn = (wt: number) => `button{margin:40px;font-size:15px;font-weight:${wt};padding:10px 18px;border:0;border-radius:8px;background:#4f46e5;color:#fff}`;
  const r = await run(btn(600), btn(400), `<button>Start free trial</button>`);
  const c = r.findings.find((x) => x.element === "button");
  assert.ok(c, show(r.findings));
  // Until 2026-12-17 this was a generic "renders differently" content finding; the ink, height
  // and width now name the weight itself.
  assert.equal(c.property, "font-weight", show(r.findings));
  assert.match(c.expected, /heavier/);
  assert.equal(c.actual, "font-weight 400");
  assert.ok(!r.findings.some((x) => /was not found/.test(x.actual)), show(r.findings));
});

test("text that really moved away is still not reported as rendering differently", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (top: number) => `h1{position:absolute;left:60px;top:${top}px;margin:0;font-size:24px}`;
  const r = await run(css(300), css(60), `<h1>Quarterly report</h1>`);
  assert.ok(!r.findings.some((x) => /renders differently/.test(x.actual)), show(r.findings));
});

// #7: a sidebar width change names the sidebar.
const side = (w: number) =>
  `.app{display:flex;height:600px}.s{width:${w}px;background:#111827;color:#fff;padding:20px}main{flex:1;padding:24px}h1{margin:0;font-size:22px}`;
test("a narrower sidebar is a width finding on the sidebar, not a move of the content", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await run(side(240), side(220), `<div class="app"><aside class="s">Acme</aside><main><h1>Overview</h1></main></div>`);
  const f = important(r);
  const s = f.find((x) => x.category === "size" && x.element === "aside.s");
  assert.ok(s, show(r.findings));
  assert.match(s.expected, /width ≈ 240px/);
  assert.ok(!f.some((x) => x.category === "position"), show(f));
});

test("a narrower sidebar next to an empty main is a width finding on the sidebar", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await run(side(240), side(220), `<div class="app"><aside class="s"></aside><main></main></div>`);
  const f = important(r);
  assert.ok(f.some((x) => x.category === "size" && x.element === "aside.s" && /width ≈ 240px/.test(x.expected)), show(r.findings));
  assert.ok(!f.some((x) => x.category === "visual-difference"), show(f));
});

test("content that really moved next to an unchanged sidebar is still a move", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (m: number) => `${side(240)}h1{margin-left:${m}px}`;
  const r = await run(css(20), css(0), `<div class="app"><aside class="s">Acme</aside><main><h1>Overview</h1></main></div>`);
  const f = important(r);
  assert.ok(!f.some((x) => x.category === "size" && x.element === "aside.s"), show(f));
  assert.ok(f.some((x) => x.element === "h1" || x.element === "main"), show(f));
});

// #18: a flex/grid gap change is one gap finding on the parent.
const featBody = `<section class="features">
<div class="feature"><h3>Fast builds</h3><p>Incremental builds finish in seconds, not minutes.</p></div>
<div class="feature"><h3>Preview links</h3><p>Every pull request gets its own shareable preview.</p></div>
<div class="feature"><h3>Analytics</h3><p>See real user performance for every page you ship.</p></div></section>`;
const feat = (gap: number, extra = "", disp = "grid") =>
  `.features{display:${disp};${disp === "grid" ? "grid-template-columns:repeat(3,1fr);" : ""}gap:${gap}px;padding:40px 48px}` +
  `${disp === "flex" ? ".feature{flex:1 1 0}" : ""}.feature{border:1px solid #e5e7eb;border-radius:12px;padding:20px}` +
  `.feature h3{margin:0 0 8px;font-size:18px}.feature p{margin:0;font-size:14px;line-height:20px;color:#6b7280}${extra}`;
const wide = { width: 1280, height: 400 };
for (const disp of ["grid", "flex"]) {
  test(`a ${disp} gap change is one gap finding on the parent, not a move per card`, async (t) => {
    if (!available) return t.skip("no browser");
    const r = await run(feat(24, "", disp), feat(12, "", disp), featBody, wide);
    const g = r.findings.find((x) => x.category === "spacing" && x.property === "gap");
    assert.ok(g, show(r.findings));
    assert.equal(g.element, "section.features");
    assert.match(g.expected, /≈ 24px/);
    assert.match(g.expected, /8px narrower/);
    assert.ok(!r.findings.some((x) => x.category === "position"), show(r.findings));
  });
}

test("a gap change between fixed-width items keeps their widths", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (gap: number) =>
    `.row{display:flex;gap:${gap}px;padding:40px}.row div{width:160px;padding:16px;background:#eef2ff;border-radius:8px}`;
  const r = await run(css(24), css(12), `<div class="row"><div>Alpha</div><div>Bravo</div><div>Charlie</div><div>Delta</div></div>`);
  const g = r.findings.find((x) => x.category === "spacing" && x.property === "gap");
  assert.ok(g, show(r.findings));
  assert.match(g.expected, /≈ 24px/);
  assert.doesNotMatch(g.expected, /narrower|wider/);
  assert.ok(!important(r).some((x) => x.category === "position"), show(r.findings));
});

test("one card that really moved in a grid is still a move of that card", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await run(feat(24), feat(24, ".feature:nth-of-type(3){position:relative;left:8px}"), featBody, wide);
  assert.ok(!r.findings.some((x) => x.property === "gap"), show(r.findings));
  assert.ok(r.findings.some((x) => x.category === "position" && x.element === "div.feature:nth-of-type(3)"), show(r.findings));
});
