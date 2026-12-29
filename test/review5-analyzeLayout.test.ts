import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Layout heuristics fixed in review round 5 (lane analyzeLayout). Each test must stay fixed.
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
  dir = await mkdtemp(join(tmpdir(), "di-review5-analyzeLayout-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#1f2937}*{box-sizing:border-box}";
async function page(css: string, body: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return pathToFileURL(file).href;
}

async function run(refCss: string, curCss: string, refBody: string, curBody = refBody, size = { width: 900, height: 700 }): Promise<CompareResult> {
  const ref = await capturePage({ url: await page(refCss, refBody), ...size, dom: false });
  const cur = await capturePage({ url: await page(curCss, curBody), ...size });
  return compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
}
const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.severity} ${x.category} ${x.element} ${x.property ?? ""} ${x.expected} | ${x.actual}`));

// #8 and #11: a sidebar width change next to a flex:1 main.
const side = (w: number) => `.app{display:flex;height:600px}.s{width:${w}px;background:#111827;color:#fff;padding:20px}main{flex:1;padding:24px}h1{margin:0;font-size:22px}`;
const sb = `<div class="app"><aside class="s">Acme</aside><main><h1>Overview</h1></main></div>`;

test("a sidebar narrower here is still named when the content also moved for its own reason", async (t) => {
  if (!available) return t.skip("no browser");
  for (const extra of ["h1{margin-left:20px}", "main{padding-left:44px}"]) {
    const r = await run(side(240) + extra, side(220), sb);
    const size = r.findings.find((f) => f.category === "size" && f.element === "aside.s");
    assert.ok(size, `${extra}: ${show(r.findings)}`);
    assert.match(size.suggestion, /20px wider/);
    // The rest of the offset is the content's own, not all 40px.
    const pos = r.findings.find((f) => f.category === "position" && f.element === "h1");
    assert.ok(pos, show(r.findings));
    assert.match(pos.suggestion, /Move h1 20px right/);
  }
});

test("a right-hand sidebar width change is named on the sidebar, not on the flex:1 main", async (t) => {
  if (!available) return t.skip("no browser");
  const rev = ".app{flex-direction:row-reverse}";
  for (const [a, b, word] of [[240, 220, "wider"], [220, 240, "narrower"]] as const) {
    const f = important(await run(side(a) + rev, side(b) + rev, sb));
    assert.ok(!f.some((x) => x.element === "main"), show(f));
    const size = f.find((x) => x.category === "size" && x.element === "aside.s");
    assert.ok(size, show(f));
    assert.match(size.suggestion, new RegExp(`20px ${word}`));
  }
  // The left sidebar is still named itself.
  const f = important(await run(side(240), side(220), sb));
  assert.ok(f.some((x) => x.category === "size" && x.element === "aside.s"), show(f));
});

// #9: an item missing from a row of links.
const navCss = "nav{display:flex;gap:24px;margin:40px}a{font-size:16px;color:#1d4ed8}";
const nav = (a: string[]) => `<nav>${a.map((x) => `<a>${x}</a>`).join("")}</nav>`;
const N = ["Home", "Pricing", "Docs", "Blog", "About"];

test("a missing first or middle item of a horizontal nav is one missing element, not a move", async (t) => {
  if (!available) return t.skip("no browser");
  for (const items of [N.slice(1), ["Home", "Pricing", "Blog", "About"]]) {
    const f = important(await run(navCss, navCss, nav(N), nav(items)));
    assert.ok(!f.some((x) => x.category === "position"), show(f));
    const miss = f.find((x) => x.category === "missing-element");
    assert.ok(miss, show(f));
    assert.match(miss.actual, /further left/);
    // A slot along the row: wider than tall.
    assert.ok(miss.region && miss.region.width > miss.region.height, show(f));
  }
});

test("a missing item is one finding too where the others moved by 44 and by 43 px", async (t) => {
  if (!available) return t.skip("no browser");
  const css = `${navCss}nav{gap:0}nav a{flex:none;width:44px;font-size:12px}`;
  const f = important(await run(`${css}a:last-child{margin-left:-1px}`, css, nav(N), nav(["Home", "Pricing", "Blog", "About"])));
  assert.deepEqual(f.map((x) => x.category), ["missing-element"], show(f));
});

test("an extra first item of a nav is an unexpected element", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(navCss, navCss, nav(N), nav(["New", ...N])));
  assert.ok(f.some((x) => x.category === "unexpected-element"), show(f));
  assert.ok(!f.some((x) => x.category === "position" && x.element === "nav"), show(f));
});

test("a nav moved sideways as a whole is still a move", async (t) => {
  if (!available) return t.skip("no browser");
  const moved = navCss.replace("margin:40px", "margin:40px 40px 40px 100px");
  for (const [a, b] of [[moved, navCss], [navCss, moved]]) {
    const f = important(await run(a, b, nav(N)));
    assert.ok(f.some((x) => x.category === "position" && x.element === "nav"), show(f));
    assert.ok(!f.some((x) => x.category === "missing-element" || x.category === "unexpected-element"), show(f));
  }
  // Content moved inside its box next to an unchanged sidebar: a move, not a gap in the row.
  const f = important(await run(side(240) + "h1{margin-left:20px}", side(240), sb));
  const pos = f.find((x) => x.category === "position" && x.element === "h1");
  assert.ok(pos, show(f));
  assert.ok(!f.some((x) => x.category === "spacing"), show(f));
});

// #12: a larger border-radius on an overflow:hidden card with a gradient image.
const rad = (r: number, img = "linear-gradient(135deg,#fde68a,#fca5a5)") =>
  `.c{position:absolute;left:40px;top:40px;width:260px;border:1px solid #e5e7eb;border-radius:${r}px;overflow:hidden}.img{height:160px;background:${img}}.i{padding:12px;font-size:15px}`;
const card = `<div class="c"><div class="img"></div><div class="i">Linen shirt</div></div>`;

test("a larger clipping radius is a border-radius finding, not a move of the image", async (t) => {
  if (!available) return t.skip("no browser");
  for (const [a, b] of [[4, 12], [4, 16], [0, 12], [12, 4]]) {
    for (const img of [undefined, "#93c5fd"]) {
      const r = await run(rad(a, img), rad(b, img), card);
      assert.ok(!r.findings.some((x) => x.category === "position"), `${a}->${b} ${img}: ${show(r.findings)}`);
      assert.ok(r.findings.some((x) => x.category === "border-radius" && x.element === "div.c"), `${a}->${b} ${img}: ${show(r.findings)}`);
    }
  }
});

test("a real move of the image inside a rounded card is still reported", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(rad(12), rad(12) + ".img{margin-left:4px}", card));
  assert.ok(f.length > 0, show(f));
  assert.ok(!f.some((x) => x.category === "border-radius"), show(f));
});

// #13: a two-row list or a two-item grid with a shared spacing change.
const list = (p: number) =>
  `ul{position:absolute;left:40px;top:40px;width:300px;list-style:none;margin:0;padding:0}li{padding:${p}px 0;font-size:15px;border-bottom:1px solid #f3f4f6}`;
const lb2 = `<ul><li>1 project</li><li>Community support</li></ul>`;

test("a padding change on both rows of a two-row list is one row-spacing finding", async (t) => {
  if (!available) return t.skip("no browser");
  for (const [a, b] of [[8, 6], [6, 8]]) {
    const f = important(await run(list(a), list(b), lb2));
    const rs = f.filter((x) => x.property === "row-spacing");
    assert.equal(rs.length, 1, show(f));
    assert.match(rs[0].suggestion, new RegExp(`padding-top ≈ ${a}px`));
    assert.ok(!f.some((x) => x.category === "position"), show(f));
  }
});

test("one row of two moved by its own margin or height is not a row-spacing change", async (t) => {
  if (!available) return t.skip("no browser");
  for (const [a, b] of [
    [list(8) + "li:last-child{margin-top:6px}", list(8)],
    [list(8), list(8) + "li:last-child{padding:12px 0}"],
    [list(6) + "li{margin-bottom:8px}", list(6) + "li{margin-bottom:4px}"],
  ]) {
    const f = important(await run(a, b, lb2));
    assert.ok(!f.some((x) => x.property === "row-spacing"), show(f));
    assert.ok(f.some((x) => x.category === "position"), show(f));
  }
});

const featBody = `<section class="features"><div class="feature"><h3>Fast builds</h3><p>Incremental builds finish in seconds.</p></div><div class="feature"><h3>Preview links</h3><p>Every pull request gets a preview.</p></div></section>`;
const feat = (gap: number, extra = "") =>
  `.features{display:grid;grid-template-columns:repeat(2,1fr);gap:${gap}px;padding:40px 48px}.feature{border:1px solid #e5e7eb;border-radius:12px;padding:20px}.feature h3{margin:0 0 8px;font-size:18px}.feature p{margin:0;font-size:14px;line-height:20px;color:#6b7280}${extra}`;
const wide = { width: 1280, height: 400 };

test("a gap change in a two-column grid is one gap finding on the grid", async (t) => {
  if (!available) return t.skip("no browser");
  for (const [a, b, sign] of [[24, 12, "+12"], [12, 24, "-12"]] as const) {
    const f = important(await run(feat(a), feat(b), featBody, featBody, wide));
    const gap = f.find((x) => x.category === "spacing" && x.property === "gap");
    assert.ok(gap, show(f));
    assert.equal(gap.element, "section.features");
    assert.ok(gap.suggestion.includes(`${sign}px`), show(f));
    assert.ok(!f.some((x) => x.category === "position"), show(f));
  }
});

test("the second of two grid items moved by its own margin is not a gap change", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(feat(24, ".feature:nth-child(2){margin-left:6px}"), feat(24), featBody, featBody, wide));
  assert.ok(!f.some((x) => x.property === "gap"), show(f));
  assert.ok(f.some((x) => x.category === "position"), show(f));
  // Two fixed-width items: a gap change and a margin on the second look the same; no gap finding.
  const fixed = (gap: number) => `.row{display:flex;gap:${gap}px;padding:40px}.row div{width:160px;padding:16px;background:#eef2ff;border-radius:8px}`;
  const g = important(await run(fixed(24), fixed(12), `<div class="row"><div>Alpha</div><div>Bravo</div></div>`));
  assert.ok(!g.some((x) => x.property === "gap"), show(g));
});
