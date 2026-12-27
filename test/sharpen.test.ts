// What can be read straight off both pictures (src/sharpen.ts): each reading with a page that has the
// mistake, and a control in which something else looks nearly the same.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage } from "../src/capture.js";
import { loadImage } from "../src/compare.js";
import { compareAndExplain } from "../src/diagnose.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";

const ready = await browserAvailable();
let dir = "";
let n = 0;
before(async () => { dir = await mkdtemp(join(tmpdir(), "di-sharpen-")); });
after(async () => {
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "*{box-sizing:border-box}body{margin:0;background:#f4f6f8;font:15px/22px Arial,sans-serif;color:#26313d}h1,h2,p,ul{margin:0;padding:0}ul{list-style:none}";
async function shot(css: string, body: string, dom: boolean) {
  const file = join(dir, `p${n++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return capturePage({ url: pathToFileURL(file).href, width: 1000, height: 700, dom, layout: dom, reuseBrowser: true });
}
/** What is said about a page that differs from its design by `css`, without the low findings. */
async function told(page: { css: string; body: string }, css: string, body = page.body): Promise<Finding[]> {
  const [ref, cur] = [await shot(page.css, page.body, false), await shot(page.css + css, body, true)];
  const r = await compareAndExplain(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements, pageColors: cur.pageColors });
  return r.findings.filter((f) => f.severity !== "low");
}
const show = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.element} [${f.property ?? ""}] ${f.expected} | ${f.actual}`).join("\n");
const px = (f: Finding | undefined, name: string): number => Number(new RegExp(`${name} ≈ (-?[\\d.]+)px`).exec(f?.expected ?? "")?.[1]);

const ARTICLE = {
  css: ".page{padding:40px 60px}.label{font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#8a4b12}.intro{max-width:620px;margin-top:14px}.note{margin-top:24px;width:420px;padding:18px 20px;border-left:3px solid #b45309;background:#fff}.box{margin-top:24px;width:420px;padding:18px 20px;border:1px solid #cfd6de;border-radius:8px;background:#fff}",
  body: '<div class="page"><p class="label">Winter timetable changes</p><p class="intro">The early ferry leaves ten minutes sooner from the first Monday in December, and the last crossing now waits for the train that arrives from the city at half past nine.</p><div class="note"><p>Tickets bought before November stay valid.</p></div><div class="box"><p>Dogs travel free on the open deck.</p></div></div>',
};
const APP = {
  css: ".app{display:grid;grid-template-columns:220px 1fr;height:700px}.side{padding:24px 18px;background:#fff;border-right:1px solid #d5dbe2}.side a{display:block;padding:6px 0}.main{padding:28px 40px}.main h1{font-size:24px;line-height:32px}.main p{margin-top:12px;max-width:520px}.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:24px}.tile{height:90px;padding:14px;background:#fff;border:1px solid #d5dbe2}",
  body: '<div class="app"><div class="side"><a>Overview</a><a>Deliveries</a><a>Drivers</a><a>Vehicles</a></div><div class="main"><h1>Deliveries today</h1><p>Seventeen parcels are on the road and four wait in the depot.</p><div class="tiles"><div class="tile">On the road</div><div class="tile">In the depot</div><div class="tile">Returned</div></div></div></div>',
};
const BOARD = {
  css: ".board{margin:30px;width:660px;padding:20px 24px;background:#fff;border:1px solid #d5dbe2}.board h2{font-size:18px;line-height:28px}.cols{display:grid;grid-template-columns:repeat(3,1fr);column-gap:24px;margin-top:14px}.meters{display:grid;gap:12px;margin-top:20px}.bar{height:8px;margin-top:5px;background:#e2e7ed}.bar span{display:block;height:100%;background:#2f6fb2}.pair{display:flex;align-items:center;gap:20px;margin-top:22px}.pair p{width:380px}.badge{padding:3px 10px;background:#dff1e4;color:#1c6b36}",
  body: `<div class="board"><h2>Harbour water levels</h2><div class="cols"><div><b>North gate</b><p>Checked at six</p></div><div><b>Old lock</b><p>Checked at seven</p></div><div><b>Ferry pier</b><p>Not checked yet</p></div></div><div class="meters">${[["North gate", 60], ["Old lock", 35], ["Ferry pier", 80]].map(([t, v]) => `<div class="meter"><div>${t}</div><div class="bar"><span style="width:${v}%"></span></div></div>`).join("")}</div><div class="pair"><p>The tide table for the week is on the wall beside the harbour office, and a copy hangs in the café at the corner. Ask there for the small print as well.</p><span class="badge">Open</span></div></div>`,
};
const row = (a: string, b: string) => `<li class="row"><span>${a}</span><span>${b}</span></li>`;
const rows = [["Oat bread", "4 left"], ["Rye loaf", "2 left"], ["Seeded rolls", "12 left"], ["Plum cake", "1 left"], ["Butter pretzel", "9 left"]];
const LIST = {
  css: ".panel{margin:40px;width:480px;padding:20px 24px;background:#fff;border:1px solid #d5dbe2}.panel h2{font-size:18px;line-height:26px;margin-bottom:12px}.rows{display:grid;gap:10px}.row{display:flex;justify-content:space-between}.foot{margin-top:16px;color:#5b6875}",
  body: `<div class="panel"><h2>Bakery shelf</h2><ul class="rows">${rows.map(([a, b]) => row(a, b)).join("")}</ul><p class="foot">Counted at noon by the morning shift.</p></div>`,
};
const without = (i: number) => LIST.body.replace(row(rows[i][0], rows[i][1]), "");

describe("what is read straight off both pictures", { skip: !ready && "no browser" }, () => {
  test("letter-spacing is told apart from font-size, both ways", async () => {
    const spaced = await told(ARTICLE, ".label{letter-spacing:2px}");
    assert.equal(spaced[0]?.property, "letter-spacing", show(spaced));
    assert.ok(Math.abs(px(spaced[0], "letter-spacing") - 1) <= 0.25, show(spaced));
    assert.ok(!spaced.some((f) => f.property === "font-size"), show(spaced));
    const sized = await told(ARTICLE, ".label{font-size:14px}");
    assert.equal(sized[0]?.property, "font-size", show(sized));
  });

  test("the width of one border, and padding on that side as the control", async () => {
    const wide = await told(ARTICLE, ".note{border-left-width:8px}");
    assert.equal(wide[0]?.property, "border-left-width", show(wide));
    assert.equal(px(wide[0], "border-left-width"), 3);
    assert.equal(wide.length, 1, show(wide));
    const padded = await told(ARTICLE, ".note{padding-left:25px}");
    assert.ok(!padded.some((f) => /border/.test(f.property ?? "")), show(padded));
    assert.ok(padded.some((f) => f.property === "padding" && /note/.test(f.element ?? "")), show(padded));
  });

  test("a border colour, and a box that has no border in the design as the control", async () => {
    const dyed = await told(ARTICLE, ".box{border-color:#7f8c9b}");
    assert.equal(dyed[0]?.property, "border-color", show(dyed));
    assert.match(dyed[0].expected, /#cfd6de/);
    const plain = { ...ARTICLE, css: ARTICLE.css.replace("border:1px solid #cfd6de", "border:1px solid #fff") };
    const none = await told(plain, ".box{border-color:#7f8c9b}");
    assert.ok(!none.some((f) => f.property === "border-color" && /#f4f6f8/.test(f.expected)), show(none));
  });

  test("the column that is wrong is named, and not another set one that could trade with it", async () => {
    const row = (t: string) => `<article class="stay"><div class="photo"></div><div class="body"><h3>${t}</h3><p>Four quiet rooms above the water, with breakfast at seven.</p></div><div class="deal"><b>9.4</b><strong>118</strong></div></article>`;
    const page = { ...BOARD, css: ".stay{display:grid;grid-template-columns:160px minmax(0,1fr) 104px;width:632px;margin:20px;border:1px solid #d9d2c3;background:#fff}.photo{min-height:128px;background:linear-gradient(#7fb4cf,#2f5d74)}.body{padding:14px 16px}h3,p{margin:0}.deal{display:flex;flex-direction:column;align-items:flex-end;justify-content:space-between;padding:14px 16px;background:#f3ecdd}", body: ["Old Quay House", "Fennel Barn"].map(row).join("") };
    for (const [css, column, width] of [[".stay{grid-template-columns:128px minmax(0,1fr) 104px}", 1, 160], [".stay{grid-template-columns:160px minmax(0,1fr) 136px}", 3, 104]] as const) {
      const all = await told(page, css);
      const [, n, w] = /^column (\d+) ≈ ([\d.]+)px wide$/.exec(all[0]?.expected ?? "") ?? [];
      assert.ok(Number(n) === column && Math.abs(Number(w) - width) <= 2, show(all));
    }
  });

  // Mistakes that one reading must not hide behind another.
  const has = (all: Finding[], element: RegExp, said: RegExp) => assert.ok(all.some((f) => element.test(f.element ?? "") && said.test(`${f.category} ${f.property ?? ""} ${f.expected}`)), `${element} ${said}\n${show(all)}`);
  const hasNot = (all: Finding[], said: RegExp) => assert.ok(!all.some((f) => said.test(`${f.category} ${f.property ?? ""} ${f.expected}`)), `${said}\n${show(all)}`);

  test("text at the very edge of the page is read like any other", async () => {
    const body = "<p>The boats leave the harbour every morning before the market opens its doors to visitors from the city, and they are back by noon.</p>";
    for (const css of ["p{max-width:300px}", "p{max-width:300px;position:absolute;top:-6px;left:40px}"]) assert.ok((await told({ css, body }, "p{max-width:360px}")).length > 0);
  });

  test("two mistakes side by side or inside one another are both told", async () => {
    const both = await told(APP, ".side{padding:24px 26px}.main{padding:28px 90px}");
    has(both, /side/, /padding left ≈ 18px/);
    has(both, /main/, /padding left ≈ 40px/);
    const lined = await told({ ...ARTICLE, body: ARTICLE.body.replace("<p>Dogs", '<p class="dogs">Dogs') }, ".box{border-width:2px}.dogs{margin-left:30px}");
    has(lined, /box/, /border-width ≈ 1px/);
    has(lined, /dogs/, /position|margin|padding/);
    const list = "ul{width:360px;margin:20px;border:1px solid #ccd;background:#f4f6f9}li{height:44px;padding:10px 14px}";
    const items = (all: string[]) => `<ul>${all.map((t) => `<li>${t}</li>`).join("")}</ul><p style="margin:20px">Open from Monday to Friday.</p>`;
    const extra = await told({ css: list, body: items(["Harbour lights", "Night ferry", "Old lock gate", "Copper bell"]) }, "ul{width:320px}", items(["Harbour lights", "Rope walk", "Night ferry", "Old lock gate", "Copper bell"]));
    has(extra, /li:nth-of-type\(2\)/, /unexpected-element/);
    has(extra, /ul/, /width ≈ 360px/);
  });

  test("padding on the right of a column of right-aligned text", async () => {
    const page = { ...APP, css: `${APP.css}.side{text-align:right}` };
    const all = await told(page, ".side{padding-right:42px}");
    has(all, /side/, /padding right ≈ 18px/);
    hasNot(all, /padding left/);
  });

  test("a font half a pixel smaller is no letter-spacing", async () => {
    const body = ["Second row of seats", "Payment received today", "Harbour office", "Seven boats at anchor", "Delivery notes and returns"].map((t) => `<p>${t}</p>`).join("");
    const all = await told({ css: "body{padding:30px}p{font-size:14px;margin-bottom:12px}", body }, "p{font-size:13.5px}");
    has(all, /p/, /font-size ≈ 14px/);
    hasNot(all, /letter-spacing/);
  });

  test("letters of a table head do not explain cells that are elsewhere", async () => {
    const css = "table{table-layout:fixed;width:600px;margin:30px;border-collapse:collapse;background:#fff}th{font-size:12px;letter-spacing:1px;text-align:left}th,td{padding:10px 12px}";
    const body = `<table><tr><th>Delivery</th><th>Harbour</th><th>Received</th></tr>${[["Rye flour", "North gate", "Monday"], ["Oat flakes", "Old lock", "Tuesday"], ["Plum jam", "Ferry pier", "Friday"]].map((r) => `<tr>${r.map((t) => `<td>${t}</td>`).join("")}</tr>`).join("")}</table>`;
    const all = await told({ css, body }, "th{letter-spacing:2px}td:nth-child(2){padding-left:60px}");
    has(all, /th/, /letter-spacing ≈ 1px/);
    has(all, /td:nth-of-type\(2\)/, /position|padding/);
  });

  test("an extra or missing row on a coloured list is found where it is", async () => {
    const css = "ul{width:520px;margin:20px;border:1px solid #ccd;background:#f4f6f9}li{height:44px;padding:10px 14px}";
    const items = (all: string[]) => `<ul>${all.map((t) => `<li>${t}</li>`).join("")}</ul><p style="margin:20px">Open from Monday to Friday.</p>`;
    const [less, more] = [["Anna Berg", "Tom Reed", "Ida Holm", "Leo Marsh"], ["Anna Berg", "Nina Falk", "Tom Reed", "Ida Holm", "Leo Marsh"]].map(items);
    const extra = await told({ css, body: less }, "", more);
    assert.match(extra[0]?.element ?? "", /li:nth-of-type\(2\)$/, show(extra));
    assert.equal(extra[0]?.category, "unexpected-element", show(extra));
    hasNot(extra, /margin-top/);
    const missing = await told({ css, body: more }, "", less);
    has(missing, /ul/, /One more item (after li:nth-of-type\(1\)|before li:nth-of-type\(2\))/);
  });

  test("a wrong gap does not hide a wrong padding above the first item, nor a wrong height", async () => {
    const css = "ul{display:flex;flex-direction:column;gap:8px;width:420px;margin:20px;padding:16px;background:#dfe6ee}";
    const body = `<ul>${["Harbour lights", "Night ferry", "Old lock gate", "Copper bell", "Salt store"].map((t) => `<li>${t}</li>`).join("")}</ul><p style="margin:24px 20px">Open from Monday to Friday.</p>`;
    const padded = await told({ css, body }, "ul{gap:16px;padding-top:24px}");
    has(padded, /ul/, /vertical gap ≈ 8px/);
    has(padded, /ul/, /padding top ≈ 16px/);
    const high = await told({ css: `${css}ul{height:260px}`, body }, "ul{gap:16px;height:284px}");
    has(high, /ul/, /vertical gap ≈ 8px/);
    has(high, /ul/, /height ≈ 260px/);
  });

  test("an item moved by its own margin is no alignment of the row", async () => {
    const css = ".r{display:flex;gap:14px;align-items:flex-start;width:460px;margin:20px;padding:16px;background:#dfe6ee}.av{width:40px;height:40px;background:#2f6fb2}.tx{flex:1}";
    const body = '<div class="r"><div class="av"></div><div class="tx"><p>Harbour lights</p><p>Seen at the old pier</p><p>Lit since spring</p></div></div>';
    const all = await told({ css, body }, ".av{margin-top:13px}");
    has(all, /av/, /./);
    hasNot(all, /align-items/);
  });

  test("the part that gives a bar its height is named, not the bar around it", async () => {
    const css = ".m{display:grid;gap:14px;margin:20px;width:500px}.track{margin-top:6px;background:#cfd8e2}.fill{height:16px;background:#2f6fb2}";
    const body = `<div class="m">${[["North gate", 60], ["Old lock", 35], ["Ferry pier", 80]].map(([t, v]) => `<div><p>${t}</p><div class="track"><div class="fill" style="width:${v}%"></div></div></div>`).join("")}</div>`;
    const all = await told({ css, body }, ".fill{height:24px}");
    has(all, /fill/, /height ≈ 16px/);
    assert.ok(!all.some((f) => /track$/.test(f.element ?? "") && f.property === "height"), show(all));
  });

  test("text further in than its card has moved; other words in the same place have not", async () => {
    const page = { ...ARTICLE, body: ARTICLE.body.replace("<p>Dogs", '<p class="dogs">Dogs') };
    for (const by of [20, 44, 60, -10]) {
      const all = await told(page, `.dogs{margin-left:${by}px}`);
      assert.match(all[0]?.element ?? "", /dogs/, show(all));
      assert.match(all[0]?.expected ?? "", /top-left ≈ \(81, /, show(all));
      assert.ok(!all.some((f) => f.category === "content"), show(all));
    }
    const words = await told(page, "", page.body.replace("Dogs travel", "Small dogs travel"));
    assert.equal(words[0]?.category, "content", show(words));
  });

  test("no value of an element is said twice", async () => {
    for (const [page, css] of [[BOARD, ".bar{height:14px}"], [ARTICLE, ".note{border-left-width:8px;padding-left:25px}"], [LIST, "li{padding-top:14px}"]] as const) {
      const all = await told(page, css);
      const keys = all.map((f) => [f.element, f.property, f.expected].join("|"));
      assert.equal(new Set(keys).size, keys.length, show(all));
    }
  });

  test("text that breaks into lines elsewhere has another width; other words do not", async () => {
    for (const [css, from, to] of [[".intro{max-width:430px}", 560, 640], [".intro{max-width:800px}", 520, 640]] as const) {
      const f = (await told(ARTICLE, css))[0];
      assert.equal(`${f?.category} ${f?.property} ${/intro/.test(f?.element ?? "")}`, "size width true", show([f]));
      assert.ok(px(f, "width") >= from && px(f, "width") <= to, f.expected);
    }
    const words = await told(ARTICLE, "", ARTICLE.body.replace("The early ferry leaves ten minutes sooner from", "The early ferry leaves a good hour later than usual from"));
    assert.ok(!words.some((f) => f.property === "width" && /intro/.test(f.element ?? "")), show(words));
  });

  test("the side padding of a page column, and the width of the column beside it as the control", async () => {
    const padded = await told(APP, ".main{padding-left:60px}");
    assert.equal(`${padded[0]?.property} ${padded[0]?.element}`, "padding div.main:nth-of-type(2)", show(padded));
    assert.equal(px(padded[0], "left"), 40);
    const track = await told(APP, ".app{grid-template-columns:240px 1fr}");
    assert.ok(!track.some((f) => f.property === "padding" && /main/.test(f.element ?? "")), show(track));
    assert.ok(track.some((f) => f.property === "grid-template-columns" || (f.property === "width" && /side/.test(f.element ?? ""))), show(track));
  });

  test("an even step from row to row is the gap", async () => {
    for (const [css, gap] of [[".rows{gap:16px}", 10], [".rows{gap:5px}", 10]] as const) {
      const f = (await told(LIST, css))[0];
      assert.equal(`${f?.property} ${/rows/.test(f?.element ?? "")}`, "gap true", show([f]));
      assert.ok(Math.abs(px(f, "gap") - gap) <= 1, f.expected);
    }
  });

  for (const at of [0, 2, 4]) test(`a list item that is not in the design, or missing, at place ${at + 1}`, async () => {
    const extra = await told({ ...LIST, body: without(at) }, "", LIST.body);
    assert.equal(extra[0]?.category, "unexpected-element", show(extra));
    if (at) assert.match(extra[0].element ?? "", new RegExp(`row:nth-of-type\\(${at + 1}\\)`));
    assert.equal(extra.length, 1, show(extra));
    const gone = await told(LIST, "", without(at));
    assert.equal(gone[0]?.category, "missing-element", show(gone));
    assert.equal(gone.length, 1, show(gone));
  });

  test("more space inside a list is not a missing item", async () => {
    const space = await told(LIST, ".row:nth-child(3){margin-top:32px}");
    assert.ok(!space.some((f) => /element$/.test(f.category)), show(space));
  });

  test("equal columns that start an even step apart are the gap; in a wider box they are not", async () => {
    const gap = await told(BOARD, ".cols{column-gap:12px}");
    assert.equal(`${gap[0]?.property} ${/cols/.test(gap[0]?.element ?? "")}`, "gap true", show(gap));
    assert.equal(px(gap[0], "items"), 24);
    const wide = await told(BOARD, ".board{width:700px}");
    assert.ok(!wide.some((f) => f.property === "gap"), show(wide));
  });

  test("an item at the top of its row that is in the middle in the design", async () => {
    const top = await told(BOARD, ".pair{align-items:start}");
    assert.equal(`${top[0]?.property} ${top[0]?.expected}`, "align-items align-items ≈ center", show(top));
    const lower = await told(BOARD, ".badge{margin-top:12px}");
    assert.ok(!lower.some((f) => f.property === "align-items"), show(lower));
  });

  test("a bar and the part that fills it have one height, that of the bar", async () => {
    const bars = await told(BOARD, ".bar{height:14px}");
    assert.equal(`${bars[0]?.property} ${/div\.bar[^>]*$/.test(bars[0]?.element ?? "")}`, "height true", show(bars));
    assert.ok(!bars.some((f) => f.property === "gap"), show(bars));
  });

  test("a larger title is not an extra element", async () => {
    const title = await told(BOARD, ".board h2{font-size:23px}");
    assert.equal(`${title[0]?.property} ${title[0]?.element}`, "font-size h2", show(title));
    assert.ok(!title.some((f) => f.category === "unexpected-element"), show(title));
  });

  test("two mistakes stay two answers", async () => {
    const both = await told(ARTICLE, ".note{border-left-width:8px}.label{letter-spacing:2px}.box{border-color:#7f8c9b}");
    for (const p of ["border-left-width", "letter-spacing", "border-color"]) assert.ok(both.some((f) => f.property === p), `${p}\n${show(both)}`);
    const list = await told(LIST, ".rows{gap:16px}.foot{color:#b91c1c}");
    assert.ok(list.some((f) => f.property === "gap") && list.some((f) => f.category === "color" && /foot/.test(f.element ?? "")), show(list));
  });

  test("the same page says nothing, and the same comparison says the same twice", async () => {
    for (const p of [ARTICLE, APP, LIST]) assert.deepEqual(await told(p, ""), []);
    const css = ".main{padding-left:60px}.tiles{gap:32px}";
    assert.deepEqual(await told(APP, css), await told(APP, css));
  });
});
