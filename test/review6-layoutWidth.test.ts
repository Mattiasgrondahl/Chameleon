import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Size and width causes fixed in review round 6 (lane layoutWidth). Each test must stay fixed.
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
  dir = await mkdtemp(join(tmpdir(), "di-review6-layoutWidth-"));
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

async function run(refCss: string, curCss: string, refBody: string, curBody = refBody, size = { width: 1000, height: 700 }): Promise<CompareResult> {
  const ref = await capturePage({ url: await page(refCss, refBody), ...size, dom: false });
  const cur = await capturePage({ url: await page(curCss, curBody), ...size });
  return compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
}
const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.severity} ${x.category} ${x.element} ${x.property ?? ""} ${x.expected} | ${x.actual}`));

// #3 and #11: a left sidebar width change next to a flex:1 main whose grid columns shrink.
const DASH =
  ".app{display:flex;min-height:700px;background:#f8fafc}aside{width:220px;background:#0f172a;color:#cbd5e1;padding:24px}aside div{padding:8px 0;font-size:14px}main{flex:1;padding:32px}h1{margin:0 0 24px;font-size:26px}.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}.tile{background:#fff;border-radius:10px;padding:20px;box-shadow:0 1px 3px rgba(0,0,0,.1)}.tile small{display:block;color:#64748b;font-size:13px}.tile b{display:block;font-size:28px;margin-top:8px;color:#16a34a}";
const DASH_BODY =
  `<div class="app"><aside><div>Overview</div><div>Customers</div><div>Invoices</div><div>Settings</div></aside><main><h1>Overview</h1><div class="tiles"><div class="tile"><small>Revenue</small><b>$48,210</b></div><div class="tile"><small>Customers</small><b>1,284</b></div><div class="tile"><small>Churn</small><b>2.1%</b></div></div></main></div>`;

test("a left sidebar width change that reflows a grid in main is named on the sidebar, both ways", async (t) => {
  if (!available) return t.skip("no browser");
  for (const [cur, word] of [[260, "narrower"], [180, "wider"]] as const) {
    const f = important(await run(DASH, `${DASH}aside{width:${cur}px}`, DASH_BODY));
    assert.equal(f[0]?.category, "size", show(f));
    assert.equal(f[0]?.element, "aside", show(f));
    assert.match(f[0].suggestion, new RegExp(`40px ${word}`));
    // No made-up gap, no move of h1, no sidebar text colour taken from the page background.
    assert.ok(!f.some((x) => x.property === "gap" || x.category === "position" || x.category === "color"), show(f));
  }
});

// #12: a centred column with a smaller max-width, and a full-width button made auto width.
test("a narrower centred column is named as a width change, not a move of its re-wrapped text", async (t) => {
  if (!available) return t.skip("no browser");
  const css =
    ".hero{max-width:640px;margin:80px auto 0;text-align:center}.hero h1{font-size:48px;line-height:56px;margin:0 0 16px}.hero p{font-size:18px;line-height:28px;color:#475569;margin:0}";
  const body = `<section class="hero"><h1>Build faster</h1><p>The all-in-one platform that helps teams ship products their customers love, without the busywork.</p></section>`;
  const f = important(await run(css, `${css}.hero{max-width:520px}`, body));
  assert.equal(f[0]?.category, "size", show(f));
  assert.equal(f[0]?.element, "section.hero", show(f));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
});

test("a button that fills its parent in the reference gets a width finding, not a move", async (t) => {
  if (!available) return t.skip("no browser");
  const css =
    ".box{width:380px;margin:60px auto;background:#fff;padding:32px;box-shadow:0 4px 16px rgba(15,23,42,.08)}h2{margin:0 0 24px}button{width:100%;padding:12px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px}";
  const f = important(await run(css, `${css}button{width:auto;padding:12px 24px}`, `<div class="box"><h2>Sign in</h2><button>Sign in</button></div>`));
  assert.equal(f[0]?.category, "size", show(f));
  assert.equal(f[0]?.element, "button", show(f));
  assert.equal(f[0]?.property, "width", show(f));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
});

// #4: a heading that wraps to fewer lines.
test("a heading on fewer lines here is a typography finding, not a move of its container", async (t) => {
  if (!available) return t.skip("no browser");
  const css = "article{max-width:680px;margin:48px auto;font-size:18px;line-height:30px}h1{font-size:36px;line-height:44px}";
  const body = `<article><h1>Why small teams win at design systems</h1><p>Design systems are often seen as something only large companies can afford.</p><p>Start with colour and spacing. Then type.</p></article>`;
  const f = important(await run(css, `${css}h1{font-size:30px}`, body));
  assert.equal(f[0]?.category, "typography", show(f));
  assert.equal(f[0]?.element, "h1", show(f));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
});

// #8: a solid icon tile at the top of a flex column, missing or resized.
const FEAT =
  ".sec{padding:56px 48px}.cols{display:flex;gap:32px}.f{flex:1}.ic{width:44px;height:44px;border-radius:10px;background:#e0e7ff;margin-bottom:16px}.f h4{margin:0 0 8px;font-size:18px}.f p{margin:0;font-size:15px;line-height:22px;color:#475569}";
const feature = (t: string) => `<div class="f"><div class="ic"></div><h4>${t}</h4><p>Everything you need to move quickly.</p></div>`;
const FEAT_BODY = `<section class="sec"><div class="cols">${feature("Fast setup")}${feature("Secure by default")}${feature("Works everywhere")}</div></section>`;

test("a missing icon tile at the top of a column is a missing element, not a move of the column", async (t) => {
  if (!available) return t.skip("no browser");
  for (const n of [0, 1]) {
    let k = -1;
    const cur = FEAT_BODY.replace(/<div class="ic"><\/div>/g, (m) => (++k === n ? "" : m));
    const f = important(await run(FEAT, FEAT, FEAT_BODY, cur));
    assert.equal(f[0]?.category, "missing-element", show(f));
    assert.equal(f[0]?.element, `div.f:nth-of-type(${n + 1})`, show(f));
    assert.ok(!f.some((x) => x.category === "position" || x.category === "spacing"), show(f));
  }
});

test("resized icon tiles are one size finding on their shared rule", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(FEAT, `${FEAT}.ic{width:56px;height:56px}`, FEAT_BODY));
  assert.equal(f.length, 1, show(f));
  assert.equal(f[0].category, "size", show(f));
  assert.equal(f[0].element, "div.f > div.ic", show(f));
  assert.match(f[0].expected, /height ≈ 44px/);
});

// #13: a missing list item inside cards of a grid, and measured tiles that moved together.
const card = (t: string) =>
  `<div class="card"><h3>${t}</h3><ul><li>Unlimited projects</li><li>Priority support</li><li>Custom domains</li><li>Team analytics</li></ul><a class="btn">Choose ${t}</a></div>`;
const PRICING =
  ".wrap{padding:40px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}.card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px}.card h3{margin:0 0 8px;font-size:18px}.card ul{list-style:none;padding:0;margin:0 0 20px}.card li{font-size:14px;line-height:24px;color:#475569}.btn{display:block;text-align:center;background:#2563eb;color:#fff;padding:10px;border-radius:8px;font-size:15px}";
const PRICING_BODY = `<div class="wrap"><div class="grid">${card("Starter")}${card("Pro")}${card("Team")}</div></div>`;

test("a list item missing in cards of a grid is a missing element per card, not row moves", async (t) => {
  if (!available) return t.skip("no browser");
  const one = PRICING_BODY.replace("<li>Priority support</li>", "");
  const two = one.replace(/(Pro<\/h3>.*?)<li>Custom domains<\/li>/, "$1");
  for (const [cur, n] of [[one, 1], [two, 2]] as const) {
    const f = important(await run(PRICING, PRICING, PRICING_BODY, cur));
    assert.equal(f.length, n, show(f));
    assert.ok(f.every((x) => x.category === "missing-element" && /ul$/.test(x.element ?? "")), show(f));
  }
});

test("measured tiles that all moved below a heading are one spacing finding", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(DASH, `${DASH}h1{margin-bottom:40px}`, DASH_BODY));
  assert.equal(f.length, 1, show(f));
  assert.equal(f[0].category, "spacing", show(f));
  assert.equal(f[0].element, "div.tiles", show(f));
});

test("a single tile that moved on its own is still reported as a move", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(DASH, `${DASH}.tile:nth-of-type(2){margin-top:16px}`, DASH_BODY));
  assert.ok(f.some((x) => x.element === "div.tile:nth-of-type(2)"), show(f));
});

// #10: a row padding change on 5 rows whose last offsets exceed the search radius.
const post = (t: string, d: string) => `<article class="post"><h3>${t}</h3><p class="meta">${d} · 5 min read</p></article>`;
const BLOG =
  ".list{max-width:720px;margin:40px auto}.post{padding:20px 0;border-bottom:1px solid #e2e8f0}.post h3{margin:0 0 6px;font-size:20px;color:#0f172a}.meta{font-size:13px;color:#64748b;margin:0}";
const BLOG_BODY = `<div class="list">${post("Designing calm interfaces", "Mar 3")}${post("A guide to CSS grid", "Feb 21")}${post("Why we rewrote our editor", "Feb 9")}${post("Shipping on Fridays", "Jan 30")}${post("Notes on typography", "Jan 12")}</div>`;

test("a row padding change on 5 rows is one row-spacing finding in both directions", async (t) => {
  if (!available) return t.skip("no browser");
  for (const pad of [28, 12]) {
    const f = important(await run(BLOG, `${BLOG}.post{padding:${pad}px 0}`, BLOG_BODY, BLOG_BODY, { width: 1000, height: 900 }));
    assert.equal(f.length, 1, `${pad}: ${show(f)}`);
    assert.equal(f[0].category, "spacing", show(f));
    assert.equal(f[0].property, "row-spacing", show(f));
  }
});

test("an unchanged dashboard with a sidebar stays quiet", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(DASH, DASH, DASH_BODY));
  assert.deepEqual(f, []);
});
