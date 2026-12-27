/**
 * Plain mistakes, one at a time, on a plain page: each has one name, and a like change that is none
 * of them stays without it.
 */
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

const card = (title: string, text: string, tag: string) => `<div class="card"><h3>${title}</h3><p>${text}</p><span class="tag">${tag}</span></div>`;
const BODY = `<div class="top"><b>Harbour</b><a>Berths</a><a>Tides</a></div><div class="wrap"><h1>Find a place for the night</h1><p class="sub">Forty berths, two of them for long boats.</p>
<div class="grid">${card("North pier", "Close to the shop and the showers.", "6 free")}${card("Old lock", "Quiet, with a view of the fields.", "2 free")}${card("Ferry side", "Deep water and an early start.", "Full")}</div>
<div class="note"><p class="hint">Call ahead when you arrive after eight.</p></div><ul class="rows"><li>Water and power</li><li>Showers until ten</li><li>Dogs on a lead</li></ul><a class="btn">Book a berth</a></div>`;
const CSS = `*{box-sizing:border-box}body{margin:0;background:#f4f6f8;font:15px/22px Arial,sans-serif;color:#26313d}h1,h2,h3,p,ul{margin:0;padding:0}ul{list-style:none}
.top{display:flex;align-items:center;gap:24px;height:60px;padding:0 32px;background:#16324a;color:#fff}.wrap{width:880px;margin:32px auto}h1{font-size:30px;line-height:38px}.sub{margin-top:8px;color:#5a6b7b}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:28px}.card{padding:20px;background:#fff;border:1px solid #d3dbe3;border-radius:8px}.card h3{font-size:17px;line-height:24px}.card p{margin-top:6px;font-size:14px;line-height:20px;color:#5a6b7b}
.tag{display:inline-block;margin-top:12px;padding:3px 10px;border-radius:999px;background:#dcebf7;color:#1c5a8a;font-size:12px;line-height:18px}.note{margin-top:28px;padding:16px 20px;border-left:4px solid #d08a1d;background:#fff7e8}
.rows{margin-top:20px}.rows li{padding:8px 0;border-bottom:1px solid #c9d2da}.btn{display:inline-block;margin-top:24px;padding:10px 18px;border-radius:6px;background:#1c5a8a;color:#fff;font-weight:700}`;

describe("plain mistakes on a plain page", { skip: ready ? false : "no browser" }, () => {
  let dir = "";
  before(async () => { dir = await mkdtemp(join(tmpdir(), "di-plain-")); });
  after(async () => { await closeSharedBrowser(); await rm(dir, { recursive: true, force: true }); });

  /** What the comparison says of a page with `wrong`, against a design with `design`. */
  async function told(wrong: string, design = "", base = CSS, body = BODY, wrongBody = body): Promise<Finding[]> {
    const shot = async (name: string, css: string, withElements: boolean, html: string) => {
      const file = join(dir, `${name}.html`);
      await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${base}${css}</style>${html}`);
      return capturePage({ url: pathToFileURL(file).href, width: 1000, height: 760, dom: withElements, layout: withElements, reuseBrowser: true });
    };
    const [then, now] = [await shot("design", design, false, body), await shot("page", wrong, true, wrongBody)];
    const r = await compareAndExplain(await loadImage(then.screenshot), await loadImage(now.screenshot), { elements: now.elements, pageColors: now.pageColors });
    return r.findings.filter((f) => f.severity !== "low");
  }
  const show = (l: Finding[]) => JSON.stringify(l.map((f) => [f.severity, f.element, f.property, f.expected, f.actual]), null, 1);

  test("less space above a grid is the grid's margin, not a taller line of text before it", async () => {
    const all = await told(".grid{margin-top:12px}");
    assert.match(all[0]?.element ?? "", /grid/, show(all));
    assert.match(all[0]?.expected ?? "", /margin top ≈ 28px/, show(all));
  });

  test("a button as wide as the page is the button's width, not that of the box around it", async () => {
    const all = await told(".btn{display:block}");
    assert.equal(all[0]?.element, "a.btn", show(all));
    assert.equal(all[0]?.property, "width", show(all));
  });

  test("a narrower page column is one finding, and no padding is wider than its own box", async () => {
    const all = await told(".wrap{width:800px}");
    assert.match(all[0]?.expected ?? "", /width ≈ 880px/, show(all));
    assert.ok(!all.some((f) => f.property === "padding"), show(all));
  });

  test("a page column further left is told once", async () => {
    const all = await told(".wrap{margin-left:20px}");
    assert.equal(all.length, 1, show(all));
    assert.match(all[0].element ?? "", /wrap/, show(all));
    assert.match(all[0].expected, /top-left ≈ \(60, /, show(all));
  });

  test("text in the middle that the design has at the left", async () => {
    const all = await told(".hint{text-align:center}");
    assert.equal(all[0]?.property, "text-align", show(all));
    assert.match(all[0].expected, /left/, show(all));
  });

  test("a border that only the design has, all around or on one side", async () => {
    for (const [css, name, line] of [[".card{border:0}", "border", /1px solid #d3dbe3/], [".note{border-left:0}", "border-left", /4px solid #d08a1d/]] as const) {
      const all = await told(css);
      assert.equal(all[0]?.property, name, show(all));
      assert.match(all[0].expected, line, show(all));
      assert.ok(all.every((f) => f.property === name), show(all));
    }
  });

  test("a border that only the page has", async () => {
    for (const css of [".card{border:1px solid #d3dbe3}", ".card{border:2px solid #1c5a8a}"]) {
      const all = await told(css, ".card{border:0}");
      assert.ok(all.length === 3 && all.every((f) => f.property === "border-width" && /≈ 0px/.test(f.expected)), show(all));
    }
  });

  test("a line that moved, or has another colour, is not gone", async () => {
    for (const css of [".rows li{padding:14px 0}", ".rows{margin-top:36px}", ".card{padding:26px}", ".note{margin-top:44px}", ".card{border-color:#1c5a8a}", ".note{padding:24px 20px}", ".rows li{border-bottom-color:#7d8891}"]) {
      const all = await told(css);
      assert.ok(!all.some((f) => /no line|solid/.test(f.expected)), css + show(all));
    }
  });

  const PLAIN = "*{box-sizing:border-box}body{margin:0;background:#fff;font:15px/22px Arial,sans-serif;color:#26313d}h1,h2,h3,p{margin:0}";

  test("stacked cards that all lost their border are all named, and no margin is", async () => {
    const css = `${PLAIN}.c{margin:0 40px 14px;padding:16px;border:1px solid #cbd5de}body{padding-top:30px}`;
    const all = await told(".c{border:0}", "", css, ["Monday", "Tuesday", "Wednesday", "Thursday"].map((d) => `<div class="c"><h3>${d}</h3><p>Open from eight until six</p></div>`).join(""));
    assert.ok(all.length === 4 && all.every((f) => f.property === "border"), show(all));
  });

  test("a line that went with the side of its box is not gone", async () => {
    const side = `${PLAIN}.app{display:flex;height:600px}.side{width:240px;padding:24px;border-right:1px solid #cfd8e0}.main{flex:1;padding:24px}`;
    const app = '<div class="app"><div class="side"><p>Overview</p><p>Berths</p><p>Crew</p></div><div class="main"><h2>Berths today</h2><p>Four boats leave at noon.</p></div></div>';
    const wide = await told(".side{width:340px}", "", side, app);
    assert.match(wide[0]?.expected ?? "", /width ≈ 240px/, show(wide));
    assert.ok(!wide.some((f) => /no line/.test(f.expected)), show(wide));
    // A box in the middle of the page with more space inside: all four sides are elsewhere, and what is in it is not.
    const middle = `${PLAIN}body{display:grid;place-items:center;height:600px}.dlg{width:fit-content;padding:32px;border:1px solid #c9d2dc}`;
    for (const by of [56, 12]) {
      const l = await told(`.dlg{padding:${by}px}`, "", middle, '<div class="dlg"><h2>Sign in to the harbour desk</h2><p>Use the name on your berth card.</p></div>');
      assert.ok(!l.some((f) => /no line/.test(f.expected)), show(l));
    }
  });

  test("a rule between two boxes is not a border of either", async () => {
    const css = `${PLAIN}body{background:#eef2f6}.p{margin:0 40px;padding:20px;background:#fff}hr{margin:0 40px;border:0;height:2px;background:#9aa7b5}body{padding-top:30px}`;
    const pane = (t: string) => `<div class="p"><h3>${t}</h3><p>Nothing to do here today.</p></div>`;
    const all = await told("", "", css, `${pane("Morning")}<hr>${pane("Evening")}`, pane("Morning") + pane("Evening"));
    assert.ok(!all.some((f) => /border/.test(f.property ?? "")), show(all));
  });

  test("an outlined box that is narrower, also with another one in it", async () => {
    for (const radius of [0, 4, 14]) {
      const css = `${PLAIN}.o{width:560px;margin:40px;padding:24px;border:1px solid #c3ced8;border-radius:${radius}px}.i{margin-top:12px;padding:12px;border:1px solid #d6dde4;border-radius:${radius}px}`;
      const all = await told(".o{width:640px}", "", css, '<div class="o"><h2>Night watch</h2><div class="i"><p>North gate</p></div><div class="i"><p>Old lock</p></div></div>');
      assert.equal(all[0]?.element, "div.o", show(all));
      assert.match(all[0].expected, /width ≈ 560px/, show(all));
      assert.ok(!all.some((f) => /div\.i/.test(f.element ?? "") && f.property === "width"), show(all));
    }
  });

  test("an outlined box keeps its width when it is a neighbour, another box or its words that differ", async () => {
    const segments = `${PLAIN}.s{display:inline-block;padding:6px 14px;border:1px solid #9fb0c0}.r{display:flex;margin:40px}`;
    const seg = '<div class="r"><div class="s"><p>Day</p></div><div class="s on"><p>Week</p></div><div class="s"><p>Month</p></div></div>';
    const cards = `${PLAIN}.r{display:flex;gap:20px;margin:40px}.c{padding:16px;border:1px solid #b8c4d0}.a{width:200px}.b{width:320px}`;
    const [a, b] = ['<div class="c a"><h3>Starter</h3><p>One seat</p></div>', '<div class="c b"><h3>Team plan</h3><p>Up to nine seats</p></div>'];
    const chat = `${PLAIN}.m{width:fit-content;margin:16px 40px;padding:12px 16px;border:1px solid #c5d0da;border-radius:10px}`;
    const talk = '<div class="m"><p>Hello there, is the berth free?</p></div><div class="m"><p>It is, until Sunday evening.</p></div>';
    for (const [name, wrong, css, body, wrongBody] of [
      ["segments", ".on{border-color:#e2eff9}", segments, seg, seg],
      ["first card gone", "", cards, `<div class="r">${a}${b}</div>`, `<div class="r">${b}</div>`],
      ["cards swapped", "", cards, `<div class="r">${a}${b}</div>`, `<div class="r">${b}${a}</div>`],
      ["larger words", ".m p{font-size:17px}", chat, talk, talk],
      ["one message more", "", chat, talk, `<div class="m"><p>Good morning</p></div>${talk}`],
    ] as const) {
      const all = await told(wrong, "", css, body, wrongBody);
      assert.ok(!all.some((f) => f.property === "width"), name + show(all));
    }
  });

  test("one item too many is one finding, also where the box around the list ends lower for it", async () => {
    const css = `${PLAIN}body{background:#f1f1f4}.s{width:700px;margin:40px auto;padding:32px;background:#fff;border-radius:10px}.i{padding:10px 0;border-bottom:1px solid #ecedf1}.n{margin-top:20px}.t{display:flex;gap:32px;justify-content:flex-end;margin-top:16px}`;
    const page = (items: string[]) => `<div class="s"><h2>Invoice 88</h2><div>${items.map((t) => `<div class="i">${t}</div>`).join("")}</div><p class="n">Pay within two weeks.</p><div class="t"><span>Total</span><span>455.00</span></div></div>`;
    const [then, now] = [page(["Paper", "Ink", "Print work", "Delivery"]), page(["Paper", "Ink", "Rush fee", "Print work", "Delivery"])];
    const all = await told("", "", css, then, now);
    assert.deepEqual(all.map((f) => [f.category, f.element]), [["unexpected-element", "div.i:nth-of-type(3)"]], show(all));
    // More space at the bottom of the box is a second mistake.
    const two = await told(".s{padding-bottom:60px}", "", css, then, now);
    assert.ok(two.some((f) => f.category === "unexpected-element") && two.some((f) => f.element === "div.s" && f.category === "spacing"), show(two));
  });
});
