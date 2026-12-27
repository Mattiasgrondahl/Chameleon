import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Width ownership, repeated items and shared causes. The pages here are written for these tests:
// they are not pages of any benchmark set.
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
  dir = await mkdtemp(join(tmpdir(), "di-owners-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "*{box-sizing:border-box}body{margin:0;background:#f4f5f7;color:#1c2733;font:15px/22px Arial,Helvetica,sans-serif}h1,h2,h3,p,ul{margin:0;padding:0}";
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
const widths = (f: Finding[]) => f.filter((x) => x.property === "width").map((x) => x.element);

// ---------- who owns a width ----------

const stack = (max: number) =>
  `.wrap{max-width:${max}px;margin:36px auto}.note{background:#fff;border-radius:6px;padding:16px;margin-bottom:14px}.note h3{font-size:16px;margin-bottom:4px}`;
const notes = `<div class="wrap">${["Harbour tour", "Night market", "Glass museum"].map((t) => `<div class="note"><h3>${t}</h3><p>Opens at nine and closes late.</p></div>`).join("")}</div>`;

test("boxes that fill a narrower wrapper give one width finding, on the wrapper", async (t) => {
  if (!available) return t.skip("no browser");
  for (const [ref, cur] of [
    [620, 540],
    [540, 620],
  ]) {
    const f = important(await run(stack(ref), stack(cur), notes));
    assert.deepEqual(widths(f), ["div.wrap"], show(f));
    assert.match(f.find((x) => x.property === "width")!.expected, new RegExp(`${ref}px`));
    assert.ok(!f.some((x) => x.category === "position"), show(f));
  }
});

test("a box that really is narrower than its wrapper keeps its own width finding", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (wd: number) => `${stack(600)}.note:nth-of-type(2){width:${wd}px}`;
  const f = important(await run(css(420), css(360), notes));
  assert.deepEqual(widths(f), ["div.note:nth-of-type(2)"], show(f));
});

test("children that fill same-rule columns do not repeat the column width", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (wd: number) =>
    `.cols{display:flex;gap:20px;padding:30px}.col{width:${wd}px;background:#dfe6ee;padding:12px}.col p{background:#fff;padding:8px;margin-top:8px}`;
  const body = `<div class="cols">${["Birch", "Maple", "Rowan"].map((n) => `<div class="col"><h3>${n}</h3><p>Stock arrives Friday</p><p>Nine left</p></div>`).join("")}</div>`;
  const f = important(await run(css(250), css(220), body));
  assert.deepEqual(widths(f), ["div.col:nth-of-type(1)"], show(f));
});

test("a wider text field is a width finding on the field", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (wd: number) =>
    `form{margin:40px}label{display:block;font-size:13px;margin-bottom:6px}.field{width:${wd}px;height:40px;border:1px solid #b8c1cc;border-radius:5px;background:#fff;padding:8px 12px}`;
  const body = `<form><label>Postcode</label><div class="field">AB12 3CD</div></form>`;
  const f = important(await run(css(300), css(230), body));
  assert.deepEqual(widths(f), ["div.field"], show(f));
  assert.match(f[0].expected, /300px/);
  assert.ok(!f.some((x) => x.property === "padding"), show(f));
});

test("the same padding on both sides of a box sized by its content is padding, not also a width", async (t) => {
  if (!available) return t.skip("no browser");
  // box-sizing: content-box, so 10px less padding on each side makes the box 20px narrower.
  const css = (pad: number) =>
    `.tiles{display:flex;flex-wrap:wrap;gap:14px;padding:24px}.unit{box-sizing:content-box;width:240px;padding:${pad}px;border:1px solid #c5ccd6;border-radius:6px;background:#fbfbfc}.unit h3{font-size:17px;margin-bottom:6px}`;
  const body = `<div class="tiles">${["Cellar", "Pantry", "Larder"].map((n) => `<div class="unit"><h3>${n}</h3><p>Checked on Tuesday</p></div>`).join("")}</div>`;
  const f = important(await run(css(22), css(12), body));
  assert.ok(f.some((x) => x.property === "padding" && /div\.unit/.test(x.element ?? "") && /left ≈ 22px/.test(x.expected)), show(f));
  assert.deepEqual(widths(f), [], show(f));
});

// ---------- padding of the page wrapper ----------

test("everything indented by the same amount is padding on the box that holds it", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (pad: number) =>
    `.shell{padding:28px ${pad}px}.shell h1{font-size:26px;line-height:32px;margin-bottom:14px}.box{background:#fff;padding:16px;margin-bottom:12px}`;
  const body = `<div class="shell"><h1>Weekly digest</h1><div class="box"><p>Three new replies in the garden thread.</p></div><div class="box"><p>Your export finished this morning.</p></div></div>`;
  const f = important(await run(css(64), css(36), body));
  const pad = f.find((x) => x.property === "padding" && x.element === "div.shell");
  assert.ok(pad, show(f));
  assert.match(pad.expected, /left ≈ 64px/);
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.deepEqual(widths(f), [], show(f));
});

// ---------- extra and missing items ----------

test("an element where the reference shows plain background is an unexpected element", async (t) => {
  if (!available) return t.skip("no browser");
  const css = `.bar{display:flex;align-items:center;gap:12px;margin:40px;padding:14px 18px;background:#fff;width:520px}.pill{font-size:12px;line-height:18px;padding:1px 9px;border-radius:9px;background:#c2410c;color:#fff}`;
  const f = important(await run(css, css, `<div class="bar"><b>Release notes</b></div>`, `<div class="bar"><b>Release notes</b><span class="pill">Draft</span></div>`));
  assert.deepEqual(f.map((x) => [x.category, x.element]), [["unexpected-element", "span.pill"]], show(f));
});

test("labels that all changed size are not extra elements where one of them fails to match", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (size: number) =>
    `.rows{margin:30px;width:420px}.entry{display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid #d9dee5}.entry .name{font-size:${size}px}.entry .qty{font-size:13px;color:#5b6675}`;
  const body = `<div class="rows">${Array.from({ length: 12 }, (_, i) => `<div class="entry"><span class="name">Row ${i}</span><span class="qty">${i * 3 + 1}</span></div>`).join("")}</div>`;
  const f = (await run(css(15), css(12), body)).findings;
  assert.ok(f.some((x) => x.property === "font-size"), show(f));
  assert.deepEqual(f.filter((x) => x.category === "unexpected-element"), [], show(f));
});

const tiles = (names: string[]) =>
  `<div class="tiles">${names.map((n, i) => `<div class="tile" style="background:hsl(${(i * 67 + n.length * 29) % 360} 55% 88%)"><b>${n}</b><span>${n.length * 3 + i} items</span></div>`).join("")}</div>`;
const tileCss = `.tiles{display:flex;flex-wrap:wrap;gap:16px;width:616px;margin:36px}.tile{width:142px;height:96px;border-radius:8px;padding:14px;display:flex;flex-direction:column;justify-content:space-between}`;
const NAMES = ["Kettles", "Lamps", "Rugs", "Shelves", "Clocks", "Mirrors", "Vases"];

test("an extra tile in a wrapping grid is one unexpected item, not a change on every later tile", async (t) => {
  if (!available) return t.skip("no browser");
  // Each tile keeps its own colour, as it would when the colour belongs to the item.
  const withExtra = [...NAMES.slice(0, 2), "Throws", ...NAMES.slice(2)];
  const colour = (n: string) => `hsl(${(n.charCodeAt(0) * 37 + n.length * 53) % 360} 55% 88%)`;
  const html = (a: string[]) => `<div class="tiles">${a.map((n) => `<div class="tile" style="background:${colour(n)}"><b>${n}</b><span>${n.length * 3} items</span></div>`).join("")}</div>`;
  const f = important(await run(tileCss, tileCss, html(NAMES), html(withExtra)));
  assert.deepEqual(f.map((x) => [x.category, x.element]), [["unexpected-element", "div.tile:nth-of-type(3)"]], show(f));
});

test("a missing tile in a wrapping grid is one missing item on the grid", async (t) => {
  if (!available) return t.skip("no browser");
  const colour = (n: string) => `hsl(${(n.charCodeAt(0) * 37 + n.length * 53) % 360} 55% 88%)`;
  const html = (a: string[]) => `<div class="tiles">${a.map((n) => `<div class="tile" style="background:${colour(n)}"><b>${n}</b><span>${n.length * 3} items</span></div>`).join("")}</div>`;
  const f = important(await run(tileCss, tileCss, html(NAMES), html(NAMES.filter((_, i) => i !== 2))));
  assert.deepEqual(f.map((x) => [x.category, x.element]), [["missing-element", "div.tiles"]], show(f));
  assert.match(f[0].expected, /before div\.tile:nth-of-type\(3\)/);
});

test("tiles that only changed colour in place are not an extra or missing item", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (bg: string) => `${tileCss}.tile{background:#fff}.tile:nth-of-type(n+3){background:${bg}}`;
  const f = important(await run(css("#fff"), css("#dbeafe"), tiles(NAMES).replace(/ style="[^"]*"/g, "")));
  assert.ok(!f.some((x) => x.category === "unexpected-element" || x.category === "missing-element"), show(f));
  assert.ok(f.some((x) => x.category === "color"), show(f));
});

// ---------- gaps and margins shared by several boxes ----------

test("a gap change in a grid that wraps is one gap finding on the grid", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (gap: number) => `.set{display:flex;flex-wrap:wrap;gap:${gap}px;width:640px;margin:36px}.chip{width:180px;height:70px;background:#fff;border-radius:6px;padding:12px}`;
  const body = `<div class="set">${["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday"].map((d) => `<div class="chip"><b>${d}</b></div>`).join("")}</div>`;
  const f = important(await run(css(26), css(14), body));
  assert.deepEqual(f.map((x) => [x.element, x.property]), [["div.set", "gap"]], show(f));
  assert.match(f[0].expected, /26px/);
});

test("a margin under a heading that pushes two separate panels down is one finding on the heading", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (mb: number) =>
    `main{margin:32px;width:620px}main>h1{font-size:24px;line-height:30px;margin-bottom:${mb}px}.pane{background:#fff;padding:16px;margin-bottom:16px}.pane h3{font-size:16px;margin-bottom:6px}`;
  const body = `<main><h1>Team settings</h1><div class="pane"><h3>Members</h3><p>Four people can edit this space.</p></div><div class="pane"><h3>Billing</h3><p>Next invoice on the first.</p></div></main>`;
  const f = important(await run(css(34), css(14), body));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.equal(f.length, 1, show(f));
  assert.equal(f[0].category, "spacing");
  assert.match(f[0].expected + f[0].suggestion, /20px/);
});

test("taller rows in the middle of a page are one row-spacing finding", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (pad: number) =>
    `main{margin:32px;width:560px}main>h2{font-size:20px;margin-bottom:12px}.line{display:flex;justify-content:space-between;padding:${pad}px 0;border-bottom:1px solid #d5dbe3}footer{margin-top:18px;font-size:13px}`;
  const body = `<main><h2>Orders</h2>${["Walnut desk", "Brass lamp", "Wool throw", "Oak stool"].map((n, i) => `<div class="line"><span>${n}</span><b>${(i + 2) * 17}.00</b></div>`).join("")}<footer>Prices include delivery</footer></main>`;
  const f = important(await run(css(14), css(9), body));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.equal(f.length, 1, show(f));
  assert.equal(f[0].category, "spacing");
  assert.match(f[0].element ?? "", /div\.line/);
});

test("a line-height change on a two-line paragraph is a line-height finding", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (lh: number) => `article{margin:40px;width:330px}article p{line-height:${lh}px}article small{display:block;margin-top:10px}`;
  const body = `<article><p>The ferry leaves from the east pier and returns before dusk.</p><small>Timetable changes in winter</small></article>`;
  const f = important(await run(css(28), css(21), body));
  assert.equal(f[0].property, "line-height", show(f));
  assert.equal(f[0].element, "p");
  assert.match(f[0].expected, /28px/);
});
