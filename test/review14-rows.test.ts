// More of what one wrong value does side by side: the box that has it is named, not each thing in it.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { runInspection } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
after(closeSharedBrowser);

const BASE = "*{box-sizing:border-box}body{margin:0;background:#fff;color:#1f2937;font:15px/22px Arial}h1,h2,h3,p{margin:0}";
async function inspect(css: string, html: string, mistake: string, now = html): Promise<Finding[]> {
  const size = { width: 900, height: 480 };
  const page = (more: string, body: string) => `<!doctype html><meta charset="utf-8"><style>${BASE}${css}${more}</style>${body}`;
  let found: Finding[] = [];
  await withFixture(page(mistake, now), page("", html), size, async (f) => {
    found = (await runInspection({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true })).result.findings;
  });
  return found;
}
const said = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual}`).join("\n");
const big = (l: Finding[]) => l.filter((f) => f.severity !== "low").map((f) => `${f.category} ${f.property ?? "-"} ${f.element ?? "-"}`);

describe("one wrong value side by side", { concurrency: 4, skip: ready ? false : "no browser" }, () => {
  test("the side padding of a bar", async () => {
    const css = ".nav{display:flex;align-items:center;gap:24px;height:64px;padding:0 32px;border-bottom:1px solid #e5e7eb}.sp{margin-left:auto}.btn{padding:8px 16px;border-radius:8px;background:#2563eb;color:#fff}";
    const l = await inspect(css, '<div class="nav"><b>Harbour</b><a>Boats</a><a>Crew</a><a>Prices</a><a class="sp">Log in</a><a class="btn">Sign up</a></div>', ".nav{padding:0 20px}");
    assert.deepEqual(big(l), ["spacing padding div.nav"], said(l));
    assert.match(l[0].expected, /left ≈ 32px, right ≈ 32px/, said(l));
  });
  test("the side padding of a part with columns, not the columns", async () => {
    const css = "main{padding:24px}h1{font-size:18px;margin-bottom:12px}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.k{border:1px solid #d1d5db;border-radius:10px;padding:16px}.k b{display:block;font-size:24px;line-height:32px}";
    const l = await inspect(css, `<main><h1>Overview</h1><div class="g">${[["Trips", "128"], ["Revenue", "$9,400"], ["Free seats", "36"]].map(([a, b]) => `<div class="k"><span>${a}</span><b>${b}</b></div>`).join("")}</div></main>`, "main{padding:24px 48px}");
    assert.equal(big(l)[0], "spacing padding main", said(l));
    assert.equal(big(l).length, 1, said(l));
  });
  test("the width of a panel, not the width of what is at its right side", async () => {
    const css = ".l{width:460px;margin:24px;border:1px solid #d1d5db;border-radius:10px}.r{display:flex;align-items:center;gap:12px;padding:12px 16px}.r .n{flex:1}.st{padding:2px 10px;border-radius:10px;background:#dcfce7}";
    const l = await inspect(css, `<div class="l">${[["Ada Marsh", "Ready"], ["Ben Stone", "Away"], ["Cleo Hill", "Ready"]].map(([a, b]) => `<div class="r"><span class="n">${a}</span><span class="st">${b}</span></div>`).join("")}</div>`, ".l{width:520px}");
    assert.deepEqual(big(l), ["size width div.l"], said(l));
    assert.match(l[0].expected, /4(59|60|61)px/, said(l));
  });
  test("a drawing of another size is one finding on the drawing", async () => {
    const icon = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>';
    const l = await inspect("div{display:flex;align-items:center;gap:12px;padding:32px}.i{width:32px;height:32px}", `<div>${icon}<b>Search boats</b></div>`, ".i{width:44px;height:44px}");
    assert.ok(big(l).some((k) => /^size width\/height .*svg/.test(k)), said(l));
    assert.ok(!big(l).some((k) => /circle|path/.test(k)), said(l));
  });
  test("a filled bar with round ends", async () => {
    const css = ".tr{width:400px;height:8px;margin:32px;border-radius:4px;background:#e5e7eb;overflow:hidden}.tr i{display:block;height:8px;border-radius:4px;background:#4f46e5}";
    const l = await inspect(css, '<div class="tr"><i style="width:75%"></i></div>', "", '<div class="tr"><i style="width:55%"></i></div>');
    assert.deepEqual(big(l), ["size width i"], said(l));
    assert.match(l[0].expected, /300px/, said(l));
  });
  test("text at the wrong side of its cell", async () => {
    const css = "table{width:600px;margin:24px;border-collapse:collapse}td{padding:10px 12px;border-bottom:1px solid #d1d5db}.n{text-align:right}";
    const l = await inspect(css, `<table>${[["Osprey", "24"], ["Heron", "8"], ["Puffin", "112"]].map(([a, b]) => `<tr><td>${a}</td><td class="n">${b}</td></tr>`).join("")}</table>`, ".n{text-align:left}");
    assert.ok(big(l).length > 0 && big(l).every((k) => k.startsWith("typography text-align")), said(l));
  });
  test("a row that breaks into more lines: the width of the box that sets it", async () => {
    const css = ".w{width:520px;margin:24px}.ch{display:flex;flex-wrap:wrap;gap:8px}.ch span{padding:5px 14px;border:1px solid #9ca3af;border-radius:16px}";
    const l = await inspect(css, `<div class="w"><div class="ch">${["North pier", "Family", "Small boats", "Dogs welcome", "Lunch", "Return trip", "Night sailing"].map((t) => `<span>${t}</span>`).join("")}</div></div>`, ".w{width:420px}");
    assert.equal(big(l)[0], "size width div.w", said(l));
  });
});
