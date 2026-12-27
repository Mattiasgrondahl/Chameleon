import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Layout heuristics fixed in review round 3 (lane analyzeA). Each test must stay fixed.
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
  dir = await mkdtemp(join(tmpdir(), "di-review3-analyzeA-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif}";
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
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.category} ${x.element} ${x.property ?? ""} ${x.expected} | ${x.actual}`));

// #0: a taller banner above a transparent wrapper is not padding on the wrapper.
test("a taller banner above a transparent block is not reported as padding on that block", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (h: number) =>
    `#app{margin:40px;width:600px}.banner{height:${h}px;background:#6366f1}main{padding:24px 0}main h2{margin:0 0 8px;font-size:20px}main p{margin:0;color:#475569}`;
  const body = `<div id="app"><div class="banner"></div><main><h2>Introduction</h2><p>Welcome to the documentation.</p></main></div>`;
  const f = important(await run(css(150), css(120), body));
  assert.ok(!f.some((x) => x.category === "spacing" && x.property === "padding"), show(f));
  assert.ok(f.some((x) => x.category === "position" && x.element === "main"), show(f));
});

test("a card whose only edge is an outer ring still gets a padding finding", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (p: number) =>
    `.c{position:absolute;left:60px;top:60px;width:320px;padding:${p}px 16px 16px;box-shadow:0 0 0 3px #94a3b8}h3{margin:0 0 6px;font-size:18px}p{margin:0}`;
  const f = important(await run(css(36), css(16), `<div class="c"><h3>Title here</h3><p>Some body text</p></div>`));
  const pad = f.find((x) => x.category === "spacing" && x.element === "div.c");
  assert.ok(pad, show(f));
  assert.match(pad.expected, /top ≈ 3[5-7]px/);
});

// #1: a missing icon above the content of a card without a solid background.
const icss =
  ".ic{width:40px;height:40px;border-radius:50%;background:#16a34a;margin-bottom:12px}h3{margin:0 0 6px;font-size:18px}p{margin:0;font-size:14px;color:#4b5563}";
const iconCard = (look: string, pad = 24) =>
  `.card{position:absolute;left:80px;top:80px;width:320px;box-sizing:border-box;padding:${pad}px;border-radius:8px;${look}}${icss}`;
const withIcon = `<div class="card"><div class="ic"></div><h3>Fast sync</h3><p>Changes appear everywhere.</p></div>`;
const noIcon = `<div class="card"><h3>Fast sync</h3><p>Changes appear everywhere.</p></div>`;
for (const [name, look] of [
  ["border", "border:1px solid #d1d5db"],
  ["shadow", "box-shadow:0 2px 6px rgba(0,0,0,.25)"],
] as const) {
  test(`a missing icon in a ${name} card is a missing element, not padding`, async (t) => {
    if (!available) return t.skip("no browser");
    const f = important(await run(iconCard(look), iconCard(look), withIcon, noIcon));
    assert.ok(!f.some((x) => x.category === "spacing"), show(f));
    assert.ok(f.some((x) => x.category === "missing-element" && x.element === "div.card" && /40x40px/.test(x.expected)), show(f));
  });
  test(`a real padding change in a ${name} card is still padding`, async (t) => {
    if (!available) return t.skip("no browser");
    const f = important(await run(iconCard(look, 40), iconCard(look, 24), noIcon));
    assert.ok(f.some((x) => x.category === "spacing" && x.element === "div.card" && /top ≈ 40px/.test(x.expected)), show(f));
    assert.ok(!f.some((x) => x.category === "missing-element" && x.element === "div.card"), show(f));
  });
}

// #3: rows with a repeated decoration (icon, avatar).
const L = ["Unlimited projects", "Priority support", "Custom domains", "Team roles", "Audit log", "SSO login"];
const drop = (a: string[], i: number) => a.filter((_, j) => j !== i);
const iconList = `ul{list-style:none;margin:40px;padding:0;width:400px}li{display:flex;align-items:center;gap:8px;margin:0 0 12px;font-size:16px}li i{width:14px;height:14px;border-radius:7px;background:#16a34a;display:inline-block}`;
const icons = (a: string[]) => `<ul>${a.map((x) => `<li><i></i><span>${x}</span></li>`).join("")}</ul>`;

test("a missing row in a list with icons is one missing item, not a move per row", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(iconList, iconList, icons(L), icons(drop(L, 2))));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  const miss = f.filter((x) => x.category === "missing-element" && x.element === "ul");
  assert.equal(miss.length, 1, show(f));
  assert.match(miss[0].expected, /before li:nth-of-type\(3\)/);
});

test("an extra row in a list with icons is one unexpected item", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(iconList, iconList, icons(L), icons([...L.slice(0, 3), "Extra thing", ...L.slice(3)])));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.ok(f.some((x) => x.category === "unexpected-element" && x.element === "li:nth-of-type(4)"), show(f));
});

// #4: a taller (or shorter) header is not margin on the next block.
const body4 = `<div id="app"><header><h1>Acme Docs</h1></header><main><h2>Introduction</h2><p>Welcome to the documentation.</p></main><footer>(c) 2026 Acme</footer></div>`;
const pg = (pb: number, mt = 0) =>
  `#app{width:900px}header{background:#1e293b;color:#fff;padding:16px 32px ${pb}px}header h1{margin:0;font-size:22px}main{padding:24px 32px;margin-top:${mt}px}main h2{margin:0 0 8px;font-size:20px}main p{margin:0;color:#475569}footer{padding:16px 32px;font-size:13px;color:#64748b}`;

test("a taller header in the reference is reported on the header, not as margin on main", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(pg(36), pg(16), body4));
  assert.ok(!f.some((x) => x.property === "margin-top"), show(f));
  const hdr = f.find((x) => x.category === "spacing" && x.element === "header");
  assert.ok(hdr, show(f));
  assert.match(hdr.expected, /20px taller/);
});

test("a shorter header in the reference is reported on the header, not as moves", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(pg(16), pg(36), body4));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.ok(f.some((x) => x.category === "spacing" && x.element === "header" && /20px shorter/.test(x.expected)), show(f));
});

test("a real margin before main is still reported as margin", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(pg(16, 20), pg(16, 0), body4));
  assert.ok(f.some((x) => x.category === "spacing" && x.element === "main" && x.property === "margin-top"), show(f));
  assert.ok(!f.some((x) => x.element === "header"), show(f));
});

// #5: a white bordered button on a white page.
const outline = (padX: number, extra = "") =>
  `.b{position:absolute;left:60px;top:60px;background:#fff;color:#111827;border:1px solid #d1d5db;border-radius:6px;padding:8px ${padX}px;font-size:15px}${extra}`;
const cancel = `<button class="b">Cancel</button>`;

test("padding change on a white bordered button is padding, not a move", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(outline(24), outline(16), cancel));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  const pad = f.find((x) => x.category === "spacing" && x.element === "button.b");
  assert.ok(pad, show(f));
  assert.match(pad.expected, /left ≈ 2[3-5]px/);
});

test("a white bordered button that really moved is still a move", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(outline(16, ".b{left:68px}"), outline(16), cancel));
  assert.ok(f.some((x) => x.category === "position" && x.element === "button.b"), show(f));
  assert.ok(!f.some((x) => x.category === "spacing"), show(f));
});

// #7: equal-height flex row.
test("a padding change on one card of a stretched flex row is not padding-bottom on its neighbours", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (p2: number) =>
    `.r{display:flex;gap:20px;padding:32px}.c{flex:1;background:#e5e7eb;padding:20px}.c:nth-child(2){padding:${p2}px}.c p{margin:0;font-size:14px;line-height:20px;color:#111}`;
  const body = `<div class="r"><div class="c"><p>Alpha card text here</p></div><div class="c"><p>Beta card text here</p></div><div class="c"><p>Gamma card text here</p></div></div>`;
  for (const [ref, cur] of [
    [32, 20],
    [20, 32],
  ]) {
    const f = important(await run(css(ref), css(cur), body));
    const pads = f.filter((x) => x.category === "spacing" && x.property === "padding");
    assert.deepEqual(pads.map((x) => x.element), ["div.c:nth-of-type(2)"], show(f));
    assert.match(pads[0].expected, new RegExp(`top ≈ ${ref}px`));
    assert.doesNotMatch(pads[0].expected, /bottom/);
  }
});

// #21: a long list of near-identical rows moved by more than one row pitch.
test("a list of similar rows moved further than the search radius is one move of the list", async (t) => {
  if (!available) return t.skip("no browser");
  const items = Array.from({ length: 15 }, (_, i) => `<li>Order #10${i + 10} shipped</li>`).join("");
  const css = (top: number) => `ul{margin:${top}px 0 0 30px;padding:0}li{list-style:none;font-size:15px;line-height:20px;margin-bottom:8px}`;
  for (const d of [56, 100]) {
    const f = important(await run(css(20), css(20 + d), `<ul>${items}</ul>`, undefined, { width: 800, height: 900 }));
    assert.equal(f.length, 1, `${d}px: ${show(f)}`);
    assert.equal(f[0].category, "position");
    assert.equal(f[0].element, "ul");
    assert.match(f[0].expected, /\(30, 20\)/);
  }
});
