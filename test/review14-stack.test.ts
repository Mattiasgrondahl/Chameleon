// More of what one wrong value does to a stack: the value is named, not the space it seems to make.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { runInspection } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
after(closeSharedBrowser);

const BASE = "*{box-sizing:border-box}body{margin:0;background:#fff;color:#1f2937;font:15px/22px Arial}h1,h2,h3,p,ul{margin:0;padding:0}main{padding:28px 32px}h1{font-size:28px;line-height:36px;margin-bottom:12px}.lead{margin-bottom:24px;color:#4b5563}";
async function inspect(css: string, html: string, mistake: string, size = { width: 760, height: 480 }): Promise<Finding[]> {
  const page = (more: string) => `<!doctype html><meta charset="utf-8"><style>${BASE}${css}${more}</style>${html}`;
  let found: Finding[] = [];
  await withFixture(page(mistake), page(""), size, async (f) => {
    found = (await runInspection({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true })).result.findings;
  });
  return found;
}
const said = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual}`).join("\n");
const big = (l: Finding[]) => l.filter((f) => f.severity !== "low").map((f) => `${f.category} ${f.property ?? "-"} ${f.element ?? "-"}`);

describe("one wrong value in a stack", { concurrency: 4, skip: ready ? false : "no browser" }, () => {
  const CHAT = ".a{height:440px;display:flex;flex-direction:column}.log{flex:1;padding:20px 24px;display:flex;flex-direction:column;gap:14px;align-items:flex-start}.m{padding:10px 14px;border-radius:14px;background:#f1f5f9}.box{margin:0 24px 20px;height:48px;border:1px solid #cbd5e1;border-radius:10px;padding:12px 14px}";
  const chat = '<div class="a"><div class="log"><div class="m">Has anyone seen the blue rope?</div><div class="m">It is in the shed.</div></div><div class="box">Write a message</div></div>';
  test("a field under a part that takes the rest: its height", async () => {
    const l = await inspect(CHAT, chat, ".box{height:64px}");
    assert.equal(big(l)[0], "size height div.box:nth-of-type(2)", said(l));
  });
  test("a field under a part that takes the rest: the space below it", async () => {
    const l = await inspect(CHAT, chat, ".box{margin-bottom:40px}");
    assert.match(big(l)[0], /^spacing margin-bottom div\.box/, said(l));
    assert.match(l[0].expected, /20px/, said(l));
  });
  test("the height of a bar with a line under it", async () => {
    const l = await inspect("header{height:64px;padding:0 32px;display:flex;align-items:center;gap:24px;border-bottom:1px solid #e5e7eb}", '<header><b>Fieldnotes</b><a>Posts</a><a>About</a></header><main><h1>Harbour timetable</h1><p class="lead">Every boat that leaves this week.</p></main>', "header{height:80px}");
    assert.deepEqual(big(l), ["size height header"], said(l));
  });
  test("the padding of the rows of a list, not a space around the list", async () => {
    const it = (a: string, b: string) => `<div class="it"><i></i><span>${a}</span><b>${b}</b></div>`;
    const css = ".sum{width:360px;border:1px solid #cbd5e1;border-radius:12px;padding:20px;margin-bottom:20px}.it{display:flex;gap:12px;align-items:center;padding:10px 0}.it i{width:48px;height:48px;border-radius:6px;background:#fcd34d}.it b{margin-left:auto}";
    const l = await inspect(css, `<main><div class="sum">${it("Rope, 20 m", "24.00")}${it("Wool hat", "38.00")}${it("Thermos", "29.50")}</div><p>Free shipping from 50.</p></main>`, ".it{padding:16px 0}");
    assert.match(big(l)[0], /^spacing padding(-top)? .*it/, said(l));
    assert.match(l[0].expected, /10px/, said(l));
  });
  test("a picture of another height is not a missing or extra item", async () => {
    const css = ".i{height:180px;background:#cbd5e1;margin-bottom:24px}";
    const html = '<main><h1>Growing tomatoes</h1><div class="i"></div><p>Most guides say that you need six hours of sun.</p><p>We had less than three.</p></main>';
    for (const [height, step] of [[140, "180"], [220, "180"]] as const) {
      const l = await inspect(css, html, `.i{height:${height}px}`);
      assert.match(big(l)[0], /^size height div\.i/, said(l));
      assert.match(l[0].expected, new RegExp(`1(79|${step.slice(1)}|81)`), said(l));
    }
  });
  test("two mistakes are two findings", async () => {
    const css = ".x,.y{margin-bottom:20px}";
    const html = '<main><h1>Harbour timetable</h1><p class="lead">Every boat that leaves this week, with its skipper.</p><p class="x">The first boat leaves at six from the north pier.</p><p class="y">Tickets are sold on board.</p><p class="z">Printed on Monday</p></main>';
    const l = await inspect(css, html, "h1{font-size:34px}.lead{margin-bottom:36px}");
    assert.ok(big(l).includes("typography font-size h1") && big(l).some((k) => /^spacing margin-bottom p\.lead/.test(k)), said(l));
  });
});
