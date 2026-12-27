// One wrong space, row, size or column moves much of a page. These pages have one mistake each: the
// finding about it comes first, and what only follows from it is low.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { runInspection } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
after(closeSharedBrowser);

const page = (css: string, html: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;color:#1f2937;font:15px/22px Arial}h1,h2,h3,p,ul{margin:0;padding:0}${css}</style>${html}`;
/** The page is right except for `mistake`, a rule added to it. The design is the page without that. */
async function inspect(css: string, html: string, mistake: string, now = html): Promise<Finding[]> {
  const size = { width: 760, height: 620 };
  let found: Finding[] = [];
  await withFixture(page(css + mistake, now), page(css, html), size, async (f) => {
    found = (await runInspection({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true })).result.findings;
  });
  return found;
}
const said = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual} | ${f.suggestion}`).join("\n");
const big = (l: Finding[]) => l.filter((f) => f.severity !== "low").map((f) => [f.category, f.property ?? "-", f.element ?? "-"].join(" "));

const ARTICLE = "main{padding:28px 32px}h1{font-size:28px;line-height:36px;margin-bottom:12px}.lead{margin-bottom:24px;color:#4b5563}h2{font-size:19px;line-height:26px;margin-bottom:8px}.part{margin-bottom:20px}ul{list-style:none;display:flex;flex-direction:column;gap:10px;margin-bottom:22px}li{line-height:22px}.foot{border-top:1px solid #d1d5db;padding-top:14px;font-size:13px}";
const article = '<main><h1>Harbour timetable</h1><p class="lead">Every boat that leaves this week, with its skipper.</p><section class="part"><h2>Morning</h2><p>The first boat leaves at six from the north pier.</p></section><ul><li>Bring a warm coat</li><li>Tickets are sold on board</li><li>Dogs are welcome</li></ul><section class="part"><h2>Evening</h2><p>The last boat is back before it is dark.</p></section><p class="foot">Printed on Monday</p></main>';

const skip = ready ? false : "no browser";
describe("one wrong space between what is stacked", { concurrency: 4, skip }, () => {
  test("a margin: that margin first, and what moved with it low", async () => {
    const l = await inspect(ARTICLE, article, ".lead{margin-bottom:40px}");
    assert.deepEqual(big(l), ["spacing margin-bottom p.lead:nth-of-type(1)"], said(l));
    assert.match(l[0].expected, /24px/);
  });
  test("a gap of a list", async () => {
    const l = await inspect(ARTICLE, article, "ul{gap:18px}");
    assert.equal(l[0].category, "spacing", said(l));
    assert.match(`${l[0].element} ${l[0].property}`, /ul.* gap/, said(l));
    assert.equal(big(l).length, 1, said(l));
  });
  test("a line under a box that stays says the space is below it, not in the box", async () => {
    const css = "nav{height:60px;padding:0 24px;display:flex;align-items:center;border-bottom:1px solid #cbd5e1}h1{font-size:26px;line-height:34px;margin:28px 24px 10px}p{margin:0 24px}";
    const l = await inspect(css, "<nav><b>Harbour</b></nav><h1>Plans for every crew</h1><p>Pick one now and change it whenever you like.</p>", "h1{margin-top:44px}");
    assert.ok(!l.some((f) => f.element === "nav" && f.severity !== "low"), said(l));
    assert.equal(l[0].element, "h1", said(l));
  });
  test("a missing item, not a space", async () => {
    const l = await inspect(ARTICLE, article, "", article.replace("<li>Tickets are sold on board</li>", ""));
    assert.equal(l[0].category, "missing-element", said(l));
  });
  test("the height of a bar whose content is centred", async () => {
    const css = "header{height:72px;padding:0 24px;display:flex;align-items:center;background:#0f172a;color:#fff}main{padding:24px}h1{font-size:24px;line-height:32px;margin-bottom:12px}";
    const l = await inspect(css, "<header><b>Harbour</b></header><main><h1>Today</h1><p>Two boats left this morning.</p></main>", "header{height:56px}");
    assert.deepEqual(big(l), ["size height header"], said(l));
  });
  test("a part pulled up by a negative margin has its own finding only", async () => {
    const css = ".hero{height:140px;background:#0369a1}.card{margin:-40px 24px 20px;padding:20px;background:#fff;border:1px solid #cbd5e1;border-radius:8px}.after{margin:0 24px}";
    const l = await inspect(css, '<div class="hero"></div><div class="card"><p>Tickets for the morning boat</p></div><p class="after">Printed on Monday</p>', ".card{margin-top:-20px}");
    assert.match(l[0]?.element ?? "", /card/, said(l));
    assert.ok(!l.some((f) => f.severity !== "low" && /hero|after/.test(f.element ?? "")), said(l));
  });
  test("nothing on a page that is right", async () => assert.deepEqual(await inspect(ARTICLE, article, ""), []));
  test("a colour in a part that moved stays a finding of its own", async () => {
    const l = await inspect(ARTICLE, article, ".lead{margin-bottom:40px}.foot{color:#dc2626}");
    assert.ok(big(l).some((k) => k.startsWith("spacing margin-bottom p.lead")) && big(l).some((k) => /^color color p\.foot/.test(k)), said(l));
  });
});

const ROW = "header{display:flex;align-items:center;gap:20px;height:64px;padding:0 24px;border-bottom:1px solid #e5e7eb}.chips{display:flex;flex-wrap:wrap;gap:10px;margin:24px;width:420px}.chips span{padding:4px 12px;border:1px solid #94a3b8;border-radius:4px}.table{margin:24px;width:640px}.tr{display:grid;grid-template-columns:200px 1fr 100px;gap:16px;padding:10px 0;border-bottom:1px solid #e5e7eb}";
const row = `<header><b>Harbour</b><a>Boats</a><a>Crew</a><a>Tickets</a></header><div class="chips">${["North pier", "Family", "Small boats", "Dogs welcome", "Lunch", "Return trip"].map((t) => `<span>${t}</span>`).join("")}</div><div class="table">${[["Osprey", "Leaves at six", "Full"], ["Heron", "Leaves at nine", "4 seats"], ["Puffin", "Leaves at noon", "Closed"]].map((r) => `<div class="tr">${r.map((c) => `<span>${c}</span>`).join("")}</div>`).join("")}</div>`;
describe("one wrong value in a row", { concurrency: 4, skip }, () => {
  test("the gap", async () => {
    const l = await inspect(ROW, row, "header{gap:32px}");
    assert.deepEqual(big(l), ["spacing gap header"], said(l));
    assert.match(l[0].expected, /20px/);
  });
  test("how the items are spread", async () => {
    const l = await inspect(ROW, row, "header{justify-content:space-between}");
    assert.equal(l[0].property, "justify-content", said(l));
    assert.equal(big(l).length, 1, said(l));
  });
  test("the width of a column, for all rows at once", async () => {
    const l = await inspect(ROW, row, ".tr{grid-template-columns:240px 1fr 100px}");
    assert.equal(big(l).length, 1, said(l));
    assert.match(`${l[0].element} ${l[0].expected} ${l[0].suggestion}`, /tr.*200px/s, said(l));
  });
  test("wider items are not a wider gap", async () => {
    const css = ".shelf{display:flex;gap:24px;padding:24px}.shelf i{display:block;width:80px;height:80px;background:#0f766e;border-radius:6px;color:#fff;font-style:normal;padding:8px}";
    const l = await inspect(css, '<div class="shelf"><i>One</i><i>Two</i><i>Six</i><i>Ten</i></div>', ".shelf i{width:68px}");
    assert.ok(!l.some((f) => f.property === "gap") && l[0].category === "size", said(l));
  });
});

describe("what was drawn at another size", { concurrency: 4, skip }, () => {
  test("text of another size that breaks at other words", async () => {
    const css = ".c{margin:24px;width:300px}.c p{font-size:15px;line-height:24px}";
    const l = await inspect(css, '<div class="c"><p>The first boat leaves at six in the morning and the last one is back before it is dark, so bring a coat and something to eat.</p></div>', ".c p{font-size:18px}");
    assert.equal(l[0].property, "font-size", said(l));
    assert.match(l[0].expected, /1[56](\.\d+)?px/);
  });
  test("round corners on a plain patch of colour", async () => {
    const css = ".who{display:flex;gap:12px;align-items:center;padding:24px}.who i{display:block;width:44px;height:44px;border-radius:50%;background:#7c3aed}";
    const l = await inspect(css, '<div class="who"><i></i><b>Ada Lind</b></div>', ".who i{border-radius:6px}");
    assert.ok(l.some((f) => f.category === "border-radius" && f.severity !== "low" && /22px|round|50%/.test(`${f.expected} ${f.suggestion}`)), said(l));
  });
  test("a picture of another size", async () => {
    const svg = '<svg viewBox="0 0 40 40"><rect width="40" height="40" fill="#0e7490"/><path d="M6 30 L16 12 L24 24 L30 16 L36 30Z" fill="#fde68a"/><circle cx="30" cy="9" r="4" fill="#fff"/></svg>';
    const css = "figure{margin:24px}svg{display:block;width:120px;height:120px}p{margin:12px 24px}";
    const l = await inspect(css, `<figure>${svg}</figure><p>The bay at noon.</p>`, "svg{width:88px;height:88px}");
    assert.ok(l[0] && l[0].category === "size" && /1(1[6-9]|2[0-4])px/.test(l[0].expected), said(l));
  });
  test("other wording is not another size", async () => {
    const css = ".c{margin:24px;width:300px}";
    const l = await inspect(css, '<div class="c"><h2>Three boats today</h2><p>Bring a coat.</p></div>', "", '<div class="c"><h2>No sailing on Sundays</h2><p>Bring a coat.</p></div>');
    assert.ok(l.length > 0 && !l.some((f) => f.property === "font-size" && f.severity !== "low"), said(l));
  });
});
