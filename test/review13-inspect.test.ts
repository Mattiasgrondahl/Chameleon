// Everyday differences that Inspect named wrongly: a switch in its other state, a changed first word,
// a new background behind avatars and outlined buttons, bars, a changed bold word, a grid of cards.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { runInspection } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
after(closeSharedBrowser);

const page = (css: string, html: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;color:#222;font:16px/24px Arial}${css}</style>${html}`;
async function inspect(then: string, now: string): Promise<Finding[]> {
  const size = { width: 720, height: 460 };
  let found: Finding[] = [];
  await withFixture(now, then, size, async (f) => {
    found = (await runInspection({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true })).result.findings;
  });
  return found;
}
const said = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual} | ${f.suggestion}`).join("\n");
const big = (l: Finding[]) => l.filter((f) => f.severity !== "low").map((f) => [f.category, f.property ?? "-", f.element ?? "-"].join(" "));

describe("what a finding names", { concurrency: 4, skip: ready ? false : "no browser" }, () => {
  const rows = (first: string) => `<div class="card">${["Storm warnings", "Harbour news", "Ticket offers"].map((t, i) => `<div class="r"><span>${t}</span><span class="sw ${[first, "", "on"][i]}" id="a${i + 1}"><i></i></span></div>`).join("")}</div>`;
  const css = (w: number, h: number, k: number, on: string, off: string, more = "") =>
    `.card{margin:24px;padding:16px 20px;border:1px solid #e5e7eb;border-radius:12px;width:480px}.r{display:flex;justify-content:space-between;align-items:center;padding:14px 0;border-top:1px solid #eef0f3}.sw{position:relative;width:${w}px;height:${h}px;border-radius:99px;background:${off};display:block;${more}}.sw i{position:absolute;left:${(h - k) / 2}px;top:${(h - k) / 2}px;width:${k}px;height:${k}px;border-radius:50%;background:#fff}.sw.on{background:${on}}.sw.on i{left:${w - k - (h - k) / 2}px}`;
  const kinds: Record<string, [string, string, string]> = {
    "44x24": [css(44, 24, 20, "#2563eb", "#d1d5db"), "#2563eb", "#d1d5db"],
    "51x31": [css(51, 31, 27, "#34c759", "#e9e9ea"), "#34c759", "#e9e9ea"],
    "52x32 with a border": [css(52, 32, 20, "#2563eb", "#e5e7eb", "border:2px solid #6b7280;"), "#2563eb", "#e5e7eb"],
  };
  for (const [name, [style, on, off]] of Object.entries(kinds)) {
    for (const [state, then, now, color] of [["off", "", "on", off], ["on", "on", "", on]] as const) {
      test(`a switch of ${name} that is ${state} in the design`, async () => {
        const l = await inspect(page(style, rows(then)), page(style, rows(now)));
        assert.deepEqual(big(l), ["color background-color #a1", "position - #a1 > i"], said(l));
        assert.match(l[0].expected, new RegExp(color));
      });
    }
  }
  test("a wider switch is still a matter of size", async () => {
    const l = await inspect(page(`${css(44, 24, 20, "#2563eb", "#d1d5db")}#a1{width:60px}`, rows("on")), page(css(44, 24, 20, "#2563eb", "#d1d5db"), rows("on")));
    assert.ok(big(l).includes("size width #a1"), said(l));
  });

  const head = (t: string, more = "") => page(more, `<main style="padding:24px"><h1 style="font-size:32px;line-height:40px">${t}</h1><p>Every boat has a skipper on board.</p></main>`);
  for (const [a, b, more] of [["12 boats in the harbour", "8 boats in the harbour", ""], ["24 orders today", "7 orders today", "main{text-align:center}"], ["128 people on board", "9 people on board", ""]] as const) {
    test(`"${b}" for "${a}"${more ? ", centred," : ""} is other wording, not a move`, async () => {
      const l = await inspect(head(a, more), head(b, more));
      assert.deepEqual(big(l), ["content - h1"], said(l));
    });
  }
  test("a heading that moved is still a move", async () => {
    const l = await inspect(head("12 boats in the harbour", "h1{position:relative;left:18px}"), head("12 boats in the harbour"));
    assert.ok(!big(l).some((k) => k.startsWith("content")) && l.some((f) => f.element === "h1" && f.severity !== "low"), said(l));
  });

  const TOP = ".top{display:flex;gap:16px;align-items:center;height:64px;padding:0 24px;background:#fff;border-bottom:1px solid #e5e7eb}.a{width:36px;height:36px;border-radius:50%;background:#ea580c;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px}.k{padding:2px 10px;border-radius:99px;background:#e0e7ff;color:#3730a3;font-size:13px}.g{padding:8px 16px;border:1px solid #1d4ed8;background:#fff;color:#1d4ed8;border-radius:8px}";
  const bar = '<div class="top"><b>Harbour</b><span class="k">Beta</span><a class="g">Log in</a><a class="g">Sign up</a><span class="a">EG</span></div><p style="margin:24px">Three boats leave today.</p>';
  for (const c of ["#0ea5e9", "#15803d", "#fde68a"]) {
    test(`a bar in ${c} says nothing about the badge, avatar and buttons on it`, async () => {
      const l = await inspect(page(`${TOP}.top{background:${c}}`, bar), page(TOP, bar));
      assert.deepEqual(big(l), ["color background-color div.top"], said(l));
    });
  }
  test("a rounder outlined button is still told", async () => {
    const l = await inspect(page(`${TOP}.top{background:#fde68a}.g{border-radius:18px}`, bar), page(`${TOP}.top{background:#fde68a}`, bar));
    assert.ok(l.some((f) => f.property === "border-radius" && f.element?.startsWith("a.g")), said(l));
  });
  test("another text colour of an avatar is still told", async () => {
    const l = await inspect(page(`${TOP}.a{color:#fde68a}`, bar), page(TOP, bar));
    assert.ok(big(l).some((k) => k.startsWith("color color span.a")), said(l));
  });

  const values: [string, number][] = [["Music", 72], ["Podcasts", 18], ["Books", 51]];
  const bars = `<div style="margin:24px;width:360px">${values.map(([t, v], i) => `<div class="m" id="q${i}"><u style="width:${v}%"></u><span>${t} ${v}%</span></div>`).join("")}</div>`;
  const BAR = ".m{position:relative;height:26px;overflow:hidden;background:#e2e8f0;border-radius:6px;margin-bottom:12px}.m u{position:absolute;left:0;top:0;bottom:0;background:#f9a8d4}.m span{position:relative;padding-left:10px;font-size:14px;line-height:26px;color:#1f2937}";
  test("bars with a label: the colour of the track", async () => {
    const l = await inspect(page(`${BAR}.m{background:#fef3c7}`, bars), page(BAR, bars));
    assert.deepEqual(big(l), ["#q0", "#q1", "#q2"].map((q) => `color background-color ${q}`), said(l));
  });
  test("bars with a label: how far one is filled", async () => {
    const l = await inspect(page(`${BAR}#q1 u{width:60%!important}`, bars), page(BAR, bars));
    assert.deepEqual(big(l), ["size width #q1 > u"], said(l));
    assert.match(l[0].suggestion, /60%/);
  });
  test("bars with a label: the colour of the filled part changes no wording", async () => {
    const l = await inspect(page(`${BAR}.m u{background:#60a5fa}`, bars), page(BAR, bars));
    assert.ok(!l.some((f) => f.category === "content"), said(l));
  });
  test("a thicker bar in a card", async () => {
    const cards = `<div class="w">${values.map(([t, v], i) => `<div class="s" id="s${i}">${t}<div class="v">${v} GB</div><div class="bar"><i style="width:${v}%"></i></div></div>`).join("")}</div>`;
    const style = ".w{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;padding:24px}.s{border:1px solid #e5e7eb;border-radius:12px;padding:16px;font-size:14px}.v{font-size:22px;line-height:30px;font-weight:700}.bar{margin-top:10px;height:6px;border-radius:99px;background:#e5e7eb;overflow:hidden}.bar i{display:block;height:100%;background:#4f46e5}";
    const l = await inspect(page(`${style}.bar{height:12px}`, cards), page(style, cards));
    const own = big(l);
    assert.ok(own.length >= 3 && own.every((k) => /^size height .*div\.bar/.test(k)), said(l));
    assert.match(l[0].expected, /≈ 12px/);
  });

  const para = (w: string) => `<p>You have <b>${w}</b> bookings this week. The first boat leaves on Monday, and the last one is back on Friday evening. Please be there ten minutes early.</p>`;
  for (const font of ["Arial", "Verdana", "Segoe UI"]) {
    test(`a changed bold word in ${font} comes first, not its paragraph`, async () => {
      const style = `p{margin:24px;width:460px;font-family:'${font}'}`;
      for (const l of [await inspect(page(style, para("two")), page(style, para("three"))), await inspect(page(`${style}b{font-weight:400}`, para("three")), page(style, para("three")))]) {
        assert.equal(l[0].element, "b", said(l));
        assert.ok(!l.some((f) => f.element === "p" && f.severity !== "low"), said(l));
      }
    });
  }
  test("a paragraph in another font is not a side effect of its bold word", async () => {
    const l = await inspect(page("p{margin:24px;width:460px;font-family:Georgia}", para("two")), page("p{margin:24px;width:460px}", para("three")));
    assert.ok(l.some((f) => f.element === "p" && f.severity !== "low"), said(l));
  });

  test("a new page background between many cards is one finding", async () => {
    const grid = `<div class="g">${Array.from({ length: 24 }, (_, i) => `<div class="c"><i></i><b>Boat ${i + 1}</b></div>`).join("")}</div>`;
    const style = "body{background:#f8fafc}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;padding:16px}.c{background:#fff;border-radius:10px;padding:12px;height:130px}.c i{display:block;height:70px;border-radius:6px;background:#cbd5e1}.c b{display:block;margin-top:8px}";
    const l = await inspect(page(`${style}body{background:#fef3c7}`, grid), page(style, grid));
    assert.deepEqual(big(l), ["color background-color body"], said(l));
  });
});
