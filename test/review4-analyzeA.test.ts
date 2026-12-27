import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Layout heuristics fixed in review round 4 (lane analyzeA). Each test must stay fixed.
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
  dir = await mkdtemp(join(tmpdir(), "di-review4-analyzeA-"));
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

// #0: a faint tint change of a section with no diff regions made up padding, position and radius.
test("a faint background tint change with no differing regions gives no layout findings", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (bg: string) => `section{height:300px;background:${bg};padding:40px}h1{margin:0}`;
  const r = await run(css("#f9fafb"), css("#f3f4f6"), "<section><h1>Hello</h1></section>");
  const bad = r.findings.filter((f) => ["spacing", "position", "border-radius", "size"].includes(f.category));
  assert.equal(bad.length, 0, show(r.findings));
});

test("a real padding change in a tinted section is still padding", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (p: number) => `section{height:300px;background:#f3f4f6;padding:${p}px}h1{margin:0}`;
  const f = important(await run(css(40), css(24), "<section><h1>Hello</h1></section>"));
  const pad = f.find((x) => x.category === "spacing" && x.element === "section");
  assert.ok(pad, show(f));
  assert.match(pad.expected, /top ≈ 40px/);
});

// #2: a padding change shared by sibling cards was blamed on the grid around them.
const cards = (p: number, grid = "") =>
  `.g{position:absolute;left:40px;top:40px;width:820px;display:grid;grid-template-columns:repeat(3,1fr);gap:20px;${grid}}.c{border:1px solid #d1d5db;border-radius:12px;padding:${p}px}h3{margin:0 0 8px;font-size:17px}p{margin:0;font-size:14px}`;
const three = `<div class="g"><div class="c"><h3>Fast</h3><p>Deploys in seconds.</p></div><div class="c"><h3>Safe</h3><p>Preview every change.</p></div><div class="c"><h3>Smart</h3><p>Metrics built in.</p></div></div>`;
for (const [name, grid] of [
  ["no grid padding", ""],
  ["grid padding", "padding:10px"],
] as const) {
  test(`a padding change on all sibling cards is one finding on the cards (${name})`, async (t) => {
    if (!available) return t.skip("no browser");
    const f = important(await run(cards(24, grid), cards(16, grid), three));
    assert.ok(!f.some((x) => x.element === "div.g"), show(f));
    const pad = f.filter((x) => x.category === "spacing" && x.property === "padding");
    assert.equal(pad.length, 1, show(f));
    assert.equal(pad[0].element, "div.c");
    assert.match(pad[0].expected, /top ≈ 24px/);
    assert.ok(!f.some((x) => x.category === "position"), show(f));
  });
}

test("a grid that really moved is still one move of the grid", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(cards(24), cards(24).replace("top:40px", "top:60px"), three));
  assert.ok(f.some((x) => x.category === "position" && x.element === "div.g"), show(f));
});

// #1: a padding change in a bordered panel whose flex row reflows was a move per child.
test("a padding change in a panel with a reflowing flex row is padding on the panel", async (t) => {
  if (!available) return t.skip("no browser");
  const panel = (p: number) =>
    `.panel{position:absolute;left:40px;top:40px;width:600px;border:1px solid #d1d5db;border-radius:12px;padding:${p}px}h2{margin:0 0 16px;font-size:18px}.row{display:flex;gap:16px}.f{flex:1;border:1px solid #9ca3af;border-radius:6px;padding:8px;font-size:14px}`;
  const body = `<div class="panel"><h2>Profile</h2><div class="row"><div class="f">Jane</div><div class="f">Cooper</div><div class="f">NY</div></div></div>`;
  const f = important(await run(panel(24), panel(32), body));
  const pad = f.find((x) => x.category === "spacing" && x.element === "div.panel");
  assert.ok(pad, show(f));
  assert.match(pad.expected, /top ≈ 24px/);
  assert.ok(!f.some((x) => x.category === "position"), show(f));
});

// #4: a padding change on every row of a list was a move per row with growing offsets.
test("rows that are each a few px taller are one row-spacing finding, not a move per row", async (t) => {
  if (!available) return t.skip("no browser");
  const list = (p: number) =>
    `ul{position:absolute;left:40px;top:40px;width:300px;list-style:none;margin:0;padding:0}li{padding:${p}px 0;font-size:15px;border-bottom:1px solid #f3f4f6}`;
  const body = `<ul><li>1 project</li><li>Community support</li><li>1 GB storage</li><li>Email alerts</li></ul>`;
  const f = (await run(list(8), list(6), body)).findings;
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  const rows = f.find((x) => x.category === "spacing" && x.element === "li");
  assert.ok(rows, show(f));
  assert.match(rows.expected, /4px taller/);
  assert.match(rows.suggestion, /padding-top ≈ 8px/);
});

// #3: a border-radius change on an overflow:hidden card was a move of the image inside it.
test("a radius change on an overflow:hidden card is a corner finding, not a move of its image", async (t) => {
  if (!available) return t.skip("no browser");
  const rad = (r: number) =>
    `.c{position:absolute;left:40px;top:40px;width:260px;border:1px solid #e5e7eb;border-radius:${r}px;overflow:hidden}.img{height:160px;background:linear-gradient(135deg,#fde68a,#fca5a5)}.i{padding:12px;font-size:15px}`;
  const f = (await run(rad(12), rad(4), `<div class="c"><div class="img"></div><div class="i">Linen shirt</div></div>`)).findings;
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.ok(f.some((x) => x.category === "border-radius" && x.element === "div.c"), show(f));
});

// #10: a missing or extra first list item was a move of the list.
const L = ["Unlimited projects", "Priority support", "Custom domains", "Team roles", "Audit log", "SSO login"];
const plain = `ul{margin:40px;padding:0 0 0 20px;width:400px}li{margin:0 0 12px;font-size:16px}`;
const lis = (a: string[]) => `<ul>${a.map((x) => `<li>${x}</li>`).join("")}</ul>`;
test("a missing first list item is one missing item, not a moved list", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(plain, plain, lis(L), lis(L.slice(1))));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  const m = f.find((x) => x.category === "missing-element" && x.element === "ul");
  assert.ok(m, show(f));
  assert.match(m.expected, /before li:nth-of-type\(1\)/);
});

test("an extra first list item is one unexpected item, not a moved list", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(plain, plain, lis(L), lis(["New thing", ...L])));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.ok(f.some((x) => x.category === "unexpected-element" && x.element === "li:nth-of-type(1)"), show(f));
});

test("a list that really moved is still a move of the list", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(plain, plain.replace("margin:40px", "margin:70px 40px 40px"), lis(L)));
  assert.ok(f.some((x) => x.category === "position" && x.element === "ul"), show(f));
  assert.ok(!f.some((x) => x.category === "missing-element"), show(f));
});

// #11: an extra icon in a bordered card was a move of the card.
test("an extra icon in a bordered card is an unexpected element, not a move of the card", async (t) => {
  if (!available) return t.skip("no browser");
  const css =
    ".card{position:absolute;left:80px;top:80px;width:320px;padding:24px;border-radius:8px;border:1px solid #d1d5db}.ic{width:40px;height:40px;border-radius:50%;background:#16a34a;margin-bottom:12px}h3{margin:0 0 6px;font-size:18px}p{margin:0;font-size:14px;color:#4b5563}";
  const noIcon = `<div class="card"><h3>Fast sync</h3><p>Changes appear everywhere.</p></div>`;
  const withIcon = `<div class="card"><div class="ic"></div><h3>Fast sync</h3><p>Changes appear everywhere.</p></div>`;
  const f = important(await run(css, css, noIcon, withIcon));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.ok(f.some((x) => x.category === "unexpected-element" && x.element === "div.ic"), show(f));
});

// #14: a white header with a bottom border that is taller in the reference was margin on main.
const hbody = `<div id="app"><header><h1>Acme Docs</h1></header><main><h2>Introduction</h2><p>Welcome to the documentation.</p></main></div>`;
const hdr = (pb: number, fill: string) =>
  `#app{width:900px}header{background:${fill};color:#111;padding:16px 32px ${pb}px}header h1{margin:0;font-size:22px}main{padding:24px 32px}main h2{margin:0 0 8px;font-size:20px}main p{margin:0;color:#475569}`;
for (const [name, fill] of [
  ["white with a bottom border", "#fff;border-bottom:1px solid #e5e7eb"],
  ["near-white", "#f8fafc"],
] as const) {
  test(`a taller ${name} header is reported on the header, not as margin on main`, async (t) => {
    if (!available) return t.skip("no browser");
    const f = important(await run(hdr(36, fill), hdr(16, fill), hbody));
    assert.ok(f.some((x) => x.element === "header" && /20px taller/.test(x.expected)), show(f));
    assert.ok(!f.some((x) => x.element === "main"), show(f));
  });
}

test("a real margin before main under a white bordered header is still margin", async (t) => {
  if (!available) return t.skip("no browser");
  const fill = "#fff;border-bottom:1px solid #e5e7eb";
  const f = important(await run(hdr(16, fill) + "main{margin-top:20px}", hdr(16, fill), hbody));
  assert.ok(f.some((x) => x.element === "main" && x.property === "margin-top"), show(f));
});
