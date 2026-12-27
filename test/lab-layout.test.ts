// What a person can get to see of a part: broken pages, healthy ones that look alike, and what cannot be told.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { onPage } from "../src/checks/page.js";
import { measure, type Measured } from "../src/lab/layout.js";
import type { Component } from "../src/rewind/spec.js";

let dir = "";
before(async () => { dir = await mkdtemp(join(tmpdir(), "di-layout-")); process.env.DESIGN_INSPECTOR_REWIND_DIR = join(dir, "store"); });
after(async () => { await closeSharedBrowser(); await rm(dir, { recursive: true, force: true, maxRetries: 4 }); });

interface Asked { see?: string; keep?: string; target?: string; state?: string; scenario?: string; script?: string; width?: number; then?: string }
type Answer = Measured & { said: string; failed: string[]; layout?: string; seen?: string; then: unknown };
async function look(css: string, body: string, o: Asked = {}): Promise<Answer> {
  const page = body.startsWith("<!doctype") ? body : `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box;margin:0}body{font:16px/20px monospace}button{font:inherit}${css}</style>${body}`;
  await writeFile(join(dir, "page.html"), page);
  const ctx = { baseDir: dir, outDir: join(dir, ".out"), readPath: (p: string) => join(dir, p), pageUrl: (u: string) => u, reuseBrowser: true };
  const part = { target: o.target ?? "#box", keep: o.keep ? [o.keep] : [], steps: [], checks: [], play: { see: o.see ? { seen: o.see } : {} } } as unknown as Component;
  let out: Answer | undefined;
  await onPage(ctx, { url: "page.html", width: o.width ?? 390, height: 600 }, 45_000, false, async (s) => {
    if (o.script) await s.page.evaluate(o.script);
    const m = await measure(s, part, await s.capture({ layout: true }), o.width ?? 390, { state: o.state, scenario: o.scenario });
    out = { ...m, said: m.checks.map((c) => `${c.id} ${c.verdict}: ${c.detail}`).join("\n") + `\nnotes: ${m.notes.join(" ")}`, failed: m.checks.filter((c) => c.verdict === "fail").map((c) => c.id), layout: m.checks.find((c) => c.id === "layout")?.verdict, seen: m.checks.find((c) => c.id === "seen")?.verdict, then: o.then && (await s.page.evaluate(o.then)) };
  });
  return out!;
}
type Case = [name: string, css: string, body: string, asked: Asked, says: RegExp];
const SAVE = `<button id="s">Save</button>`;

// A GIF that says it is 80 by 50.
const PHOTO = "data:image/gif;base64," + Buffer.from("4749463839615000320080000000000000ffffff21f90401000000002c00000000010001000002014400" + "3b", "hex").toString("base64");

// Each of these was called fine before.
const BROKEN: Case[] = [
  ["a dialog higher than the window", "#box{position:fixed;top:0;left:0;width:300px;height:900px}#s{position:absolute;bottom:10px;height:40px}", `<div id="box">${SAVE}</div>`, { see: "#s" }, /seen fail: #s cannot be seen: it lies past the edge of the window/],
  ["a page that does not scroll", "html,body{height:100%;overflow:hidden}#box{height:900px;position:relative}#s{position:absolute;bottom:10px;height:40px}", `<div id="box">${SAVE}</div>`, { see: "#s" }, /seen fail: #s cannot be seen.*the page cannot be scrolled/],
  ["a header over half of a button", "#hd{position:fixed;z-index:2;top:0;left:0;right:0;height:58px;background:#223}body{padding-top:40px}#s{height:40px;width:200px}#box{height:1500px}", `<header id="hd"></header><div id="box">${SAVE}</div>`, { see: "#s" }, /seen fail: #s is covered by header#hd: about 40%/],
  ["a banner over a button far down", "#box{position:relative;height:1500px}#s,#b{position:absolute;left:0}#s{top:900px;height:40px}#b{top:880px;width:300px;height:100px;background:#fa0}", `<div id="box">${SAVE}<p id="b">New!</p></div>`, { see: "#s" }, /seen fail: #s is covered by p#b\./],
  ["a banner in a box that scrolls", "#box{height:300px;overflow-y:auto}#in{position:relative;height:900px}#s,#b{position:absolute;left:0}#s{top:650px;height:40px}#b{top:640px;width:300px;height:100px;background:#fa0}", `<div id="box"><div id="in">${SAVE}<p id="b">New!</p></div></div>`, { see: "#s" }, /seen fail: #s is covered by p#b\./],
  ["a layer that lets clicks through", "#box{position:relative;height:200px}#s,#b{position:absolute;left:0;top:50px}#s{height:40px}#b{pointer-events:none;width:300px;height:100px;background:#fa0}", `<div id="box">${SAVE}<p id="b">New!</p></div>`, { see: "#s" }, /seen fail: #s is covered by p#b\./],
  ["a name in a span over the price", "#box{display:flex;width:350px}.b{flex:none;width:100px;white-space:nowrap}", `<div id="box"><div class="b"><span class="n">Tea of the Lighthouse</span></div><div class="b">$12</div></div>`, {}, /layout-spills-span-n fail: The text of span\.n runs \d+ px out of its box/],
  ["words next to an icon", "#box{display:flex;width:350px}.b{flex:none;width:100px;white-space:nowrap}i{display:inline-block;width:12px;height:12px;background:#333}", `<div id="box"><div class="b"><i></i>Tea of the Lighthouse</div><div class="b">Next</div></div>`, {}, /layout-spills.* fail/],
  ["a name that runs down over a field", "#box{width:200px}.n{height:20px}#f{height:40px;background:#cde}", `<div id="box"><p class="n">Tea of the Forgotten Lighthouse Keeper</p><div id="f">Field</div></div>`, {}, /layout-spills-p-n fail: The text of p\.n runs \d+ px out of its box at the top or bottom/],
  ["a menu past the left edge", "#box{position:absolute;right:8px;width:500px;height:80px}", `<div id="box"><button>Cancel</button></div>`, {}, /layout-page-overflow-box fail: #box reaches 118 px past the left edge of the window/],
  ["a page from right to left", "", `<!doctype html><html dir="rtl"><style>*{margin:0}#box{width:600px;height:80px}</style><div id="box"><button>OK</button></div>`, {}, /#box reaches 210 px past the left edge/],
  ["a part that is not in the window at all", "#box{position:absolute;left:-250px;width:200px;height:80px}", `<div id="box">${SAVE}</div>`, {}, /layout-out-of-sight-box fail: #box cannot be seen/],
  ["a part under a bar at the very top", "#hd{position:fixed;top:0;left:0;right:0;height:80px;background:#c00;z-index:1}#box{height:60px}", `<header id="hd"></header><div id="box">${SAVE}</div>`, {}, /layout-covered-box fail: #box is covered by header#hd\./],
  ["a part cut by the box around it", "#w{width:200px;overflow:hidden}#box{width:350px;height:80px;text-align:right}", `<div id="w"><div id="box">${SAVE}</div></div>`, {}, /layout-out-of-sight-box fail: Only 57% of #box can be seen: div#w cuts it off/],
  ["a price cut at the side of a box that scrolls down", "#box{width:300px;height:200px;overflow:hidden auto}.r{display:flex;white-space:nowrap}", `<div id="box"><div class="r"><span>Tea of the Forgotten Lighthouse Keeper</span><b>$12</b></div></div>`, {}, /layout-cut-off-box fail: Content of #box is cut off by \d+ px at the side\./],
  ["a row that scrolls sideways and is cut below", "#box{display:flex;overflow:auto hidden;height:30px}.c{flex:none;width:150px;height:60px}", `<div id="box"><div class="c"><br>Night boat</div><div class="c"><br>Day boat</div></div>`, {}, /Content of #box is cut off by 30 px at the bottom/],
  ["dots that a flex box never draws", "#box{width:300px}.n{display:flex;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}", `<div id="box"><p class="n">Tea of the Forgotten Lighthouse Keeper</p></div>`, {}, /layout-cut-off-p-n fail/],
  ["dots without nowrap: the second line is gone", "#box{width:300px}.n{height:20px;overflow:hidden;text-overflow:ellipsis}", `<div id="box"><p class="n">Tea of the Forgotten Lighthouse Keeper</p></div>`, {}, /layout-cut-off-p-n fail.*at the bottom/],
  ["a price over the title", "#box{position:relative;width:340px;height:60px}#t{width:200px}#p{position:absolute;right:180px;top:0;width:80px;background:#fc0}", `<div id="box"><p id="t">Night boat Bergen</p><p id="p">$12.00</p></div>`, {}, /layout-over-t fail: #p lies over the words of #t and hides \d+% of them/],
  ["words printed over words", "#box{position:relative;height:60px}#p{position:absolute;left:30px;top:4px}", `<div id="box"><p id="t">Night boat Bergen</p><p id="p">$12.00</p></div>`, {}, /layout-over-\w fail: .* so neither can be read well/],
  ["a long name in one of two rows as wide as the box", "#box{width:200px;overflow:hidden}p{white-space:nowrap}", `<div id="box"><p>Night boat to the far north of it</p><p>Day boat</p></div>`, {}, /layout-cut-off-box fail/],
  ["words that run out of an outlined label", ".p{border:1px solid;width:80px;white-space:nowrap}", `<div id="box"><div class="p">Night boat to it</div></div>`, {}, /layout-spills-div-p fail/],
  ["a button behind the ground of its own box", "#box{background:#fff}#s{position:relative;z-index:-1}", `<div id="box"><p>words</p>${SAVE}</div>`, { see: "#s" }, /#s is covered by div#box\./],
  ["a link that is wider than the label it stands in", ".r{display:flex}.n{display:flex;flex:none;width:80px;white-space:nowrap}", `<div id="box"><div class="r"><div class="n"><a href="#x">Night boat to the north</a></div><b>$120</b></div></div>`, {}, /layout-spills-\S+ fail/],
  ["words in a web component", "#box{width:300px}", `<div id="box"><x-a></x-a></div><script>document.querySelector("x-a").attachShadow({mode:"open"}).innerHTML='<p style="width:100px;overflow:hidden;white-space:nowrap">Night boat to Bergen</p>'</script>`, {}, /layout-cut-off-.* fail: Content of x-a >> p is cut off by \d+ px at the side/],
  ["a ribbon of the box around a button", "#h{position:relative;height:100px;background:#eee}#h::after{content:'';position:absolute;left:0;top:0;width:150px;height:60px;background:#d00}#s{width:200px;height:40px}", `<div id="box"><div id="h">${SAVE}</div></div>`, { see: "#s" }, /seen fail: #s is covered by div#h/],
  ["a wide border over a button", "#box{position:relative;height:100px}#s{width:200px;height:40px}#b{position:absolute;left:0;top:0;border-top:60px solid;width:250px}", `<div id="box">${SAVE}<i id="b"></i></div>`, { see: "#s" }, /seen fail: #s is covered by i#b/],
  ["half a button clipped away", "#s{width:200px;height:40px;clip-path:inset(0 50% 0 0)}", `<div id="box">${SAVE}</div>`, { see: "#s" }, /seen fail: Only 50% of #s can be seen: its own clip-path cuts it off/],
  ["words clipped away", "#box{width:300px}.c{clip-path:inset(0 60% 0 0);white-space:nowrap}", `<div id="box"><p class="c">Total price: $1,240.00 due</p></div>`, {}, /layout-cut-off-p-c fail/],
  ["a button in the corner of a round card", "#box{width:200px;height:200px;border-radius:50%;overflow:hidden}#s{width:90px;height:30px;display:block}", `<div id="box">${SAVE}</div>`, { see: "#s" }, /seen fail: Only \d+% of #s can be seen: div#box cuts it off/],
  ["a pulsing button that is cut", ".w{width:150px;overflow:hidden}button{width:260px;animation:p 1s infinite}@keyframes p{50%{opacity:.7}}", `<div id="box"><div class="w"><button>Buy the whole season ticket</button></div></div>`, {}, /layout-cut-off-\S+ fail/],
  ["a second row that no one can get to", ".w{height:48px;overflow:hidden}.r{height:48px}", `<div id="box"><div class="w"><div class="r">Delivery: $4</div><div class="r">Total: $44</div></div></div>`, {}, /layout-cut-off-div-w fail/],
  ["a stretched picture", "img{width:300px;height:60px;display:block}", `<div id="box"><img alt="" src="${PHOTO}"></div>`, {}, /layout-squashed-img fail: img is drawn 300 px by 60 px/],
  ["a centred patch of the box around a button", "#h{position:relative;height:100px}#h::after{content:'';position:absolute;left:50%;transform:translateX(-50%);top:0;width:150px;height:60px;background:#d00}#s{width:200px;height:40px;margin:0 auto;display:block}#box{width:200px}", `<div id="box"><div id="h">${SAVE}</div></div>`, { see: "#s" }, /seen fail: #s is covered by div#h/],
  ["a cut button that only swells", ".w{width:150px;overflow:hidden}button{width:260px;animation:p 1s infinite}@keyframes p{50%{transform:scale(1.03)}}", `<div id="box"><div class="w"><button>Buy the whole season ticket</button></div></div>`, {}, /layout-cut-off-\S+ fail/],
];

// Each of these is meant to be like that.
const HEALTHY: Case[] = [
  ["a bar at the bottom", "#nav{position:fixed;left:0;right:0;bottom:0;height:60px;background:#223}body{padding-bottom:80px}#box{height:1200px;padding-top:550px}#s{height:40px;display:block}", `<div id="box">${SAVE}</div><nav id="nav"></nav>`, { see: "#s" }, /can be seen in full/],
  ["the last button above a bar at the bottom", "#nav{position:fixed;left:0;right:0;bottom:0;height:60px;background:#223}body{padding-bottom:80px}#box{padding-top:1200px}#s{height:40px;display:block}", `<div id="box">${SAVE}</div><nav id="nav"></nav>`, { see: "#s" }, /can be seen in full/],
  ["a row that scrolls", "#box{display:flex;overflow-x:auto}.s{flex:none;width:300px;height:80px}", `<div id="box">${[1, 2, 3, 4, 5].map((i) => `<div class="s"><button id="b${i}">Buy</button></div>`).join("")}</div>`, { see: "#b5" }, /can be seen in full/],
  ["a table that scrolls", "#box{overflow-x:auto}table{width:900px}", `<div id="box"><table><tr><td>Boat<td>12<td>north<td>${SAVE}</table></div>`, { see: "#s" }, /can be seen in full/],
  ["a row that scrolls to the left", "#box{overflow-x:auto;direction:rtl;white-space:nowrap}b{display:inline-block;width:300px}", `<div id="box"><b>One</b><b>Two</b><b>Three${SAVE}</b></div>`, { see: "#s" }, /can be seen in full/],
  ["a carousel", "#box{width:300px}.v{overflow:hidden}.t{display:flex;transition:transform .2s}.s{flex:none;width:300px;height:80px}", `<div id="box"><div class="v"><div class="t"><div class="s">One</div><div class="s">Two</div><div class="s">Three</div></div></div><button id="s">Next</button></div>`, { see: "#s" }, /notes: The slides of div\.v outside its frame were not looked at/],
  ["a label for screen readers", "#box{width:300px}.a,.b{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap}.a{clip:rect(0,0,0,0)}.b{clip:rect(1px,1px,1px,1px)}", `<div id="box"><label><span class="a">Search the whole shop</span><input id="s"></label><h2 class="b">Results</h2></div>`, { see: "#s" }, /./],
  ["long values in fields", "#box{width:200px}input,select,textarea{width:120px}", `<div id="box"><input value="a very long value in this input field"><select><option>a very long option in this select</select><textarea>a very long value in this field, a very long value in this field, a very long value</textarea></div>`, {}, /./],
  ["a circle cut by the corner of a card", "#box{position:relative;width:300px;height:120px;overflow:hidden}#c{position:absolute;right:-40px;bottom:-40px;width:120px;height:120px;background:#ccf}", `<div id="box"><p>Boats</p><i id="c" aria-hidden="true"></i></div>`, {}, /./],
  ["a zoomed picture", "#box{width:200px;height:100px;overflow:hidden}img{width:200px;height:100px;transform:scale(1.1);display:block}", `<div id="box"><img id="s" alt="" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></div>`, { see: "#s" }, /its frame shows 83% of the picture/],
  ["capitals with a line height of 1", "#box{width:300px}h2{font:700 40px/1 serif;overflow:hidden}", `<div id="box"><h2>NOTES gq</h2></div>`, {}, /./],
  ["a closed drawer", "body{overflow-x:hidden}#box{height:200px}nav{position:fixed;top:0;left:0;width:260px;height:100%;transform:translateX(-100%);background:#eee}", `<div id="box">${SAVE}<nav><a>Home</a></nav></div>`, { see: "#s" }, /can be seen in full/],
  ["a menu that hangs out of a bar", "#box{position:relative;height:200px}#bar{height:40px;overflow:hidden}#m{position:absolute;top:40px;left:0;width:200px;height:80px}", `<div id="box"><div id="bar">Bar<div id="m">${SAVE}</div></div></div>`, { see: "#s" }, /can be seen in full/],
  ["a round button that belongs to the window", "#box{height:100px;overflow:hidden}#s{position:fixed;right:20px;bottom:20px;height:60px}", `<div id="box"><p>Card</p>${SAVE}</div>`, { see: "#s" }, /can be seen in full/],
  ["names that end in dots", "#box{width:200px}p{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.c{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}", `<div id="box"><p><a>Tea of the Forgotten Lighthouse Keeper</a></p><p class="c">Tea of the Forgotten Lighthouse Keeper and all that follows after it</p></div>`, {}, /./],
  ["a hexagon, and a round picture in a round card", "#box{width:300px;border-radius:20px;overflow:hidden}#s{width:100px;height:100px;background:#36c;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%)}img{width:80px;height:50px;object-fit:cover;border-radius:50%}", `<div id="box"><div id="s"></div><img alt="" src="${PHOTO}"></div>`, { see: "#s" }, /can be seen in full/],
  ["a marquee, and a clear click layer over a card", "#box{width:300px}.w{width:150px;overflow:hidden;white-space:nowrap}b{display:inline-block;animation:m 9s linear infinite}@keyframes m{to{transform:translateX(-100%)}}#h{position:relative;background:#fff}#h::after{content:'';position:absolute;inset:0}", `<div id="box"><div class="w"><b>Night boat to Bergen and back</b></div><div id="h">${SAVE}</div></div>`, { see: "#s" }, /can be seen in full/],
  ["layers that hide nothing", "#box{position:relative;height:200px}#a,#c{position:fixed;inset:0;pointer-events:none}#a{z-index:9}#l{position:absolute;inset:0}", `<div id="box">${SAVE}<a id="l" href="#x"></a></div><div id="a"></div>`, { see: "#s" }, /can be seen in full/],
  ["a button inside a field", "#w{position:relative;width:200px}#s{width:200px;height:40px}#e{position:absolute;right:0;top:0;width:40px;height:40px;background:#ddd}", `<div id="box"><div id="w"><input id="s"><button id="e">o</button></div></div>`, { see: "#s" }, /can be seen in full/],
  ["a field with its name inside, and a checkbox drawn by the page", ".f{position:relative;width:220px;height:44px}#s{width:100%;height:44px}label{position:absolute;left:12px;top:10px}i{position:absolute;left:0;top:50px;width:22px;height:22px;background:#36c}input[type=checkbox]{position:absolute;left:0;top:54px}", `<div id="box"><div class="f"><input id="s"><label for="s">Email</label><input type="checkbox"><i></i></div></div>`, { see: "#s" }, /can be seen in full/],
  ["a tooltip that is not shown, and words that fade out", "#box{position:relative}.t{position:absolute;opacity:0;left:0;top:0}.x{height:50px;overflow:hidden;mask-image:linear-gradient(#000,transparent)}", `<div id="box">${SAVE}<span class="t">Saves the page</span><div class="x">${"Night boat to the north. ".repeat(12)}</div></div>`, { see: "#s" }, /can be seen in full/],
  ["a picture whose name stands on its lower edge", "#box{width:300px}img{display:block;width:100px;height:40px}#s{height:30px;margin-top:-30px}", `<div id="box"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='40'%3E%3Crect width='100' height='40' fill='red'/%3E%3C/svg%3E"><p id="s">Caption</p></div>`, { see: "#s" }, /can be seen in full/],
  ["words that scroll inside their own box, with a neighbour right after it", ".n{height:50px;overflow:auto;background:#eee}.w{width:90px;overflow:auto;white-space:nowrap;background:#eee}", `<div id="box"><div class="n">${"one<br>".repeat(9)}</div><p>next</p><div class="w"><a href="#x">Night boat to the far north</a></div><p>next</p></div>`, {}, /cut off or runs out/],
  ["a label wider than its narrow, empty holder", "#box{height:80px;padding-left:100px}i{display:block;width:20px;white-space:nowrap}", `<div id="box"><i>Step one</i></div>`, {}, /./],
  ["a pill around a field and a button", ".p{width:360px;height:44px;border-radius:999px;overflow:hidden;border:1px solid;display:flex;align-items:center;padding:0 24px;gap:8px}input{flex:1}", `<div id="box"><div class="p"><input>${SAVE}</div></div>`, { see: "#s" }, /seen pass: #s can be seen in full/],
  ["a ticker that goes up", ".w{height:48px;overflow:hidden}ul{padding:0;list-style:none;transition:transform .4s}li{height:48px}", `<div id="box"><div class="w"><ul><li>Delivery: $4</li><li>Total: $44</li></ul></div></div>`, {}, /layout pass[\s\S]*slides of div\.w/],
  ["stars filled to a share", ".st{position:relative;width:200px}.f{position:absolute;left:0;top:0;white-space:nowrap;clip-path:inset(0 30% 0 0);color:#c80}", `<div id="box"><div class="st" role="img" aria-label="3.5 of 5">*****<div class="f">*****</div></div></div>`, {}, /layout pass/],
];

describe("what a person can get to see", () => {
  for (const [name, css, body, asked, says] of BROKEN) test(`broken: ${name}`, async () => {
    const r = await look(css, body, asked);
    assert.match(r.said, says);
    assert.ok(r.failed.length, r.said);
  });
  for (const [name, css, body, asked, says] of HEALTHY) test(`fine: ${name}`, async () => {
    const r = await look(css, body, asked);
    assert.deepEqual([r.failed, r.layout], [[], "pass"], r.said);
    assert.match(r.said, says);
  });
});

describe("what is not known, and what is counted", () => {
  test("a neighbour that nobody can see any more is not there, and one that is cut is told", async () => {
    const page = (w: number) => look(`#h{display:flex;width:300px;overflow:hidden}#box{flex:none;width:${w}px}#cart{flex:none;width:90px}`, `<header id="h"><div id="box">Tea</div><button id="cart">Cart</button></header>`, { keep: "#cart" });
    assert.equal((await page(320)).boxes.has("#cart"), false);
    const half = await page(255);
    assert.equal(half.boxes.has("#cart"), true);
    assert.equal(half.cut.get("#cart"), "Only 50% of #cart can be seen: header#h cuts it off.");
    assert.equal((await page(100)).cut.size, 0);
  });
  test("a part that is put away like a drawer is unknown", async () => {
    const r = await look("#box{position:fixed;top:0;right:0;width:260px;height:100%;transform:translateX(100%)}", `<nav id="box">Home</nav>`);
    assert.deepEqual([r.failed, r.layout], [[], "unknown"], r.said);
  });
  test("a menu that is open behind the edge of its bar, and a row that is made to slide, are unknown", async () => {
    const r = await look("#box{position:relative;height:50px;overflow:hidden}#m{position:absolute;top:100%;left:0}", `<div id="box">Bar<div id="m"><a>Log out</a></div></div>`);
    assert.deepEqual([r.failed, r.layout], [[], "unknown"], r.said);
    const t = await look("#box{overflow:hidden}.t{display:flex;transform:translateX(-40px)}.t div{flex:none;width:250px}", `<div id="box"><div class="t"><div>One slide</div><div>Two slides</div><div>Three slides</div></div></div>`);
    assert.deepEqual([t.failed, t.layout], [[], "unknown"], t.said);
  });
  test("words cut to a shape are unknown", async () => {
    const r = await look("#box{width:300px}.c{clip-path:polygon(0 0,45% 0,45% 100%,0 100%);white-space:nowrap}", `<div id="box"><p class="c">Total price: $1,240.00 due</p></div>`);
    assert.deepEqual([r.failed, r.layout], [[], "unknown"], r.said);
    const b = await look("#s{width:200px;height:40px;text-align:left;clip-path:polygon(0 0,50% 0,50% 100%,0 100%)}", `<div id="box"><button id="s">OK</button></div>`, { see: "#s" });
    assert.equal(b.seen, "unknown", b.said);
  });
  test("a picture that may be see-through, and a page behind a dialog", async () => {
    const r = await look("#box{position:relative;height:100px}canvas{position:absolute;left:0;top:0}", `<div id="box">${SAVE}<canvas width="300" height="100"></canvas></div>`, { see: "#s" });
    assert.equal(r.seen, "unknown", r.said);
    const d = await look("", `<div id="box">${SAVE}<dialog>Sure?</dialog></div>`, { see: "#s", state: "open", script: "document.querySelector('dialog').showModal()" });
    assert.equal(d.seen, "unknown", d.said);
  });
  test("what a click opened may lie over the part, and may lock the page", async () => {
    const css = "body{overflow:hidden}#box{height:900px;position:relative}#s{position:absolute;top:800px}#m{position:absolute;top:0;left:0;width:90px;background:#fff}";
    const r = await look(css, `<div id="box"><p>Night boat to Bergen</p>${SAVE}<div id="m">Menu</div></div>`, { see: "#s", state: "open" });
    assert.deepEqual([r.failed, r.seen, r.layout], [[], "unknown", "unknown"], r.said);
    assert.match(r.said, /in this state the page cannot be scrolled to it/);
    assert.match(r.said, /#m lies over the words of .* in this state/);
  });
  test("an empty list that is the part itself is no failure", async () => {
    const css = "#box{padding:0;list-style:none}";
    const r = await look(css, `<ul id="box"></ul><p>No boats yet</p>`, { scenario: "empty-list" });
    assert.deepEqual([r.failed, r.layout], [[], "unknown"], r.said);
    assert.deepEqual((await look(css, `<ul id="box"></ul>`)).failed, ["layout"]);
  });
  test("more than eight problems are counted", async () => {
    const r = await look("#box{width:300px}#box p{width:20px;overflow:hidden;white-space:nowrap}", `<div id="box">${Array.from({ length: 12 }, (_, i) => `<p id="n${i}">Night boat</p>`).join("")}</div>`);
    assert.equal(r.failed.length, 8);
    assert.match(r.notes.join(), /4 more layout problems/);
  });
  test("the page is as it was afterwards", async () => {
    const r = await look("html{scroll-behavior:smooth}#box{height:2000px}#in{height:200px;overflow:auto;scroll-behavior:smooth}#s{margin-top:900px}", `<div id="box"><div id="in">${SAVE}</div></div>`, {
      see: "#s", script: "scrollTo({top:120,behavior:'instant'});document.getElementById('in').scrollTo({top:33,behavior:'instant'});window.seen=[];new MutationObserver((l)=>seen.push(l.length)).observe(document,{subtree:true,childList:true,attributes:true});addEventListener('scroll',()=>{if(scrollY!==120)seen.push('moved')},true)",
      then: "new Promise((r)=>requestAnimationFrame(()=>requestAnimationFrame(()=>r([scrollY,document.getElementById('in').scrollTop,[...document.adoptedStyleSheets].filter((s)=>/pointer-events/.test(s.cssRules[0].cssText)).length,seen.length]))))",
    });
    assert.equal(r.seen, "pass", r.said);
    assert.deepEqual(r.then, [120, 33, 0, 0]);
  });
});
