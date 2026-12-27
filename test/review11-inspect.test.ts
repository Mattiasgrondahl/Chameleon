// Defects a fifth independent review proved in Inspect: side effects claimed where none were, a new
// background that hid a second change, boxes named for what happened inside them, and full-page
// pictures that moved, cut off or miscoloured what a visitor sees.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, test } from "node:test";
import sharp from "sharp";
import { capturePage, cookiesOf, type CaptureOptions } from "../src/capture.js";
import { runInspection } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
const open: (() => void)[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const c of open) c();
});

const page = (css: string, html: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;color:#222;font:16px/24px Arial}${css}</style>${html}`;
async function inspect(then: string, now: string): Promise<Finding[]> {
  const size = { width: 720, height: 420 };
  let found: Finding[] = [];
  await withFixture(now, then, size, async (f) => {
    found = (await runInspection({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true })).result.findings;
  });
  return found;
}
const said = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual} | ${f.suggestion}`).join("\n");
const big = (l: Finding[]) => l.filter((f) => f.severity !== "low").map((f) => [f.category, f.property ?? "", f.element ?? ""].join(" "));

describe("what a finding names", { concurrency: 3, skip: ready ? false : "no browser" }, () => {
  const text = (bold: string, rest: string) => `<p id="p" style="margin:24px;width:520px"><b id="b">${bold}</b> ${rest}</p>`;
  const REST = "are welcome on all our boats in summer when they stay on a short lead and keep off the seats.";
  test("words after a changed bold word are a side effect only when they are the same words", async () => {
    const moved = await inspect(page("", text("Small cats", REST)), page("", text("Dogs", REST)));
    assert.ok(!big(moved).some((f) => f.endsWith(" #p")), said(moved));
    const reworded = await inspect(page("", text("Cats", REST.replace("short lead", "warm lap"))), page("", text("Dogs", REST)));
    assert.ok(big(reworded).some((f) => f.endsWith(" #p")), said(reworded));
    const font = await inspect(page("#p{font-family:Georgia}", text("Dogs", REST)), page("", text("Dogs", REST)));
    assert.ok(big(font).some((f) => f.endsWith(" #p")), said(font));
  });

  const chart = (hidden = "") => `<section id="s"><h3>Visits</h3><div style="display:flex;gap:12px;align-items:flex-end;height:120px">${[70, 110, 50, 90].map((h, i) => `<i id="i${i}" style="width:40px;height:${h}px;background:#93c5fd${hidden && i === 2 ? hidden : ""}"></i>`).join("")}</div><p>Counted every morning at the gate.</p></section>`;
  const panel = (c: string) => page(`#s{margin:20px;padding:20px;background:${c};border:1px solid #cbd5e1}`, "");
  test("a new background does not hide a bar that is missing on it", async () => {
    const l = await inspect(panel("#f0fdf4") + chart(";visibility:hidden"), panel("#ffffff") + chart());
    assert.match(said(l), /background-color #s/);
    assert.ok(big(l).some((f) => f.endsWith(" #i2")), said(l));
    assert.doesNotMatch(said(l), /What lies on it is not what changed/);
    assert.deepEqual(big(await inspect(panel("#f0fdf4") + chart(), panel("#ffffff") + chart())), ["color background-color #s"]);
  });

  const card = (n: number) => `<div class="c" id="c${n}"><h3>Plan ${n}</h3><p>Two trips a week and a free day.</p></div>`;
  const cards = (body: string, c: string) => page(`body{background:${body}}#w{display:flex;gap:16px;padding:24px}.c{flex:1;padding:16px;border-radius:8px;background:${c};border:1px solid #94a3b8}`, `<div id="w">${[1, 2, 3].map(card).join("")}</div><p style="margin:24px">Prices include the ferry.</p>`);
  test("the background of the page, and of a row of equal cards, is named", async () => {
    const body = await inspect(cards("#e0f2fe", "#ffffff"), cards("#f8fafc", "#ffffff"));
    assert.deepEqual(big(body), ["color background-color body"], said(body));
    const row = await inspect(cards("#f8fafc", "#fef9c3"), cards("#f8fafc", "#ffffff"));
    assert.ok(big(row).length > 0 && big(row).every((f) => f.startsWith("color background-color #c")), said(row));
  });

  const button = (css: string) => page(`#b{margin:24px;display:inline-flex;align-items:center;gap:8px;height:44px;padding:0 20px;border:0;border-radius:6px;background:#1d4ed8;color:#fff;font:600 16px Arial}${css}`, '<button id="b"><svg width="16" height="16"><path d="M8 0l8 16H0z" fill="#fff"/></svg>Book a seat</button>');
  test("an icon that moved along with its label is padding, not a gap", async () => {
    const l = await inspect(button("#b{padding:0 32px}"), button(""));
    assert.ok(big(l).some((f) => f === "spacing padding #b"), said(l));
    assert.ok(!big(l).some((f) => f.startsWith("spacing gap")), said(l));
  });

  const bar = (w: number) => page("#t{margin:24px;width:400px;height:14px;border-radius:7px;background:#e2e8f0;overflow:hidden}#f{height:14px;border-radius:7px;background:#0369a1}", `<h3 style="margin:24px">Done so far</h3><div id="t"><div id="f" style="width:${w}%"></div></div><p style="margin:24px">Three of the four halls are painted.</p>`);
  test("a bar filled further does not change the size of its track", async () => {
    const l = await inspect(bar(90), bar(20));
    assert.ok(big(l).length > 0 && !big(l).some((f) => /^(size|spacing).*#t$/.test(f)), said(l));
  });

  const list = (on: number) => page("#l{margin:24px;padding:8px;width:400px;background:#fff;border:1px solid #cbd5e1}.r{padding:10px;border-radius:6px}.on{background:#dbeafe}", `<div id="l">${["Harbour", "Lake", "Island"].map((t, i) => `<div class="r${i === on ? " on" : ""}" id="r${i}">${t} tour</div>`).join("")}</div>`);
  test("a highlight on another row is told of the rows, not of their panel", async () => {
    const l = await inspect(list(2), list(0));
    assert.ok(!big(l).some((f) => f.endsWith(" #l")), said(l));
    assert.ok(big(l).includes("color background-color #r2") && big(l).includes("color background-color #r0"), said(l));
  });

  test("one digit is never called a bolder one", async () => {
    const stat = (n: number) => page("#n{margin:24px;font:700 24px 'Segoe UI',Arial}", `<div id="n">${n}</div>`);
    for (const [a, b] of [[8, 3], [8, 5]]) {
      const l = await inspect(stat(a), stat(b));
      assert.ok(big(l).length > 0 && !said(l).includes("Make the text of"), said(l));
    }
  });
});

describe("a full-page picture", { concurrency: 3, skip: ready ? false : "no browser" }, () => {
  async function shot(html: string, o: Partial<CaptureOptions> = {}) {
    const s = createServer((_req, res) => void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html>${html}`));
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    open.push(() => (s.closeAllConnections(), s.close()));
    const r = await capturePage({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/`, width: 400, height: 300, reuseBrowser: true, waitUntil: "load", fullPage: true, ...o });
    const pixel = async (left: number, top: number) => (await sharp(r.screenshot).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()).toString("hex");
    return { ...r, pixel, size: await sharp(r.screenshot).metadata() };
  }
  const box = (css: string, before = 500) => `<style>body{margin:0}.g{height:${before}px}.e{height:900px}.b{width:200px;height:100px;background:#00f;animation:k linear both;animation-timeline:view()}${css}</style><div class="g"></div><div class="b"></div><div class="e"></div>`;

  test("a box that drifts or fades as it leaves stays where the page puts it", async () => {
    assert.equal(await (await shot(box("@keyframes k{to{transform:translateX(200px)}}"))).pixel(50, 550), "0000ff");
    assert.equal(await (await shot(box("@keyframes k{to{opacity:0}}.b{animation-range:cover 60% cover 100%}"))).pixel(50, 550), "0000ff");
    // One that comes in is shown where it ends.
    assert.equal(await (await shot(box("@keyframes k{to{background:#0f0}}.b{animation-range:entry 0% entry 100%}"))).pixel(50, 550), "00ff00");
    // On the first screen it is as a visitor finds it, also when it reaches past the end of it.
    const first = await shot(box("@keyframes k{to{transform:translateX(200px)}}", 250));
    assert.deepEqual([await first.pixel(10, 270), await first.pixel(60, 270)], ["ffffff", "0000ff"]);
  });

  const tall = '<main><div style="height:900px"></div><div style="height:100px;background:#0000ff"></div></main>';
  test("a body that scrolls is opened when the window scrolls a little as well, and keeps its colour", async () => {
    const r = await shot(`<style>html,body{height:100%;overflow-x:hidden}body{margin:0}#dot{position:absolute;top:0;left:0;width:1px;height:308px}html{background:#fff}</style><body>${tall}`);
    assert.equal(r.size.height, 1000);
    const margin = await shot(`<style>html,body{height:100%;overflow-x:hidden}body{margin:8px}</style><body>${tall}`);
    assert.ok((margin.size.height ?? 0) >= 1000, String(margin.size.height));
    const dark = await shot('<style>html{background:#fff}html,body{height:100%;margin:0;overflow-x:hidden}body{background:#111827}</style><body><div style="height:1000px"></div>');
    assert.equal(await dark.pixel(200, 900), "111827");
  });

  test("a closed menu that could scroll is no warning", async () => {
    const r = await shot(`<style>body{margin:0}nav{position:fixed;inset:0;overflow:auto;visibility:hidden}</style><nav><div style="height:900px"></div></nav><p>Short page</p>`);
    assert.deepEqual(r.warnings, []);
  });
});

test("a cookie a redirect takes back is over, whatever the clock says", () => {
  for (const end of ["Max-Age=0", "Max-Age=-1", "Expires=Thu, 01 Jan 1970 00:00:00 GMT"]) {
    const [c] = cookiesOf(`sid=; Path=/; ${end}`, new URL("http://127.0.0.1/"));
    assert.ok((c.expires ?? Infinity) > 0 && (c.expires ?? Infinity) <= Date.now() / 1000, `${end}: ${c.expires}`);
  }
});
