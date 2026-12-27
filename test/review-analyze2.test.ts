import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Element analysis bugs found in review (lane analyze2). Each test must stay fixed.
let available = false;
let dir = "";
let counter = 0;

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip these regression tests.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = join(tmpdir(), `di-review-analyze2-${process.pid}`);
  await mkdir(dir, { recursive: true });
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "body{margin:0;background:#f5f7fa;font-family:Arial,Helvetica,sans-serif}";
async function page(css: string, body: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return pathToFileURL(file).href;
}

async function run(
  ref: { css: string; body: string },
  cur: { css: string; body: string },
  size = { width: 800, height: 600 },
  fullPage = false,
): Promise<CompareResult> {
  const r = await capturePage({ url: await page(ref.css, ref.body), ...size, fullPage, dom: false });
  const c = await capturePage({ url: await page(cur.css, cur.body), ...size, fullPage });
  return compareImages(await loadImage(r.screenshot), await loadImage(c.screenshot), { elements: c.elements });
}
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.severity} ${x.category} ${x.element} ${x.expected} | ${x.actual}`));

// #2: font-size steps that fell between the coarse scales were reported as "not found".
for (const [from, to] of [
  [16, 20],
  [22, 28],
  [20, 28],
  [14, 20],
] as const) {
  test(`font-size ${from}px -> ${to}px is reported as typography`, async (t) => {
    if (!available) return t.skip("no browser");
    const css = (n: number) => `h1{margin:40px;font-size:${n}px;font-weight:600}`;
    const body = "<h1>Simple pricing</h1>";
    const r = await run({ css: css(to), body }, { css: css(from), body });
    const f = r.findings.find((x) => x.category === "typography" && x.element === "h1");
    assert.ok(f, show(r.findings));
    const est = Number(/≈ (\d+)px/.exec(f.expected)?.[1]);
    assert.ok(Math.abs(est - to) <= 1, `expected about ${to}px, got ${f.expected}`);
    assert.ok(!r.findings.some((x) => x.category === "content"), show(r.findings));
  });
}

// #3: a list item missing in the middle was reported as a move of every following row.
const listCss = "ul{list-style:none;margin:40px;padding:0;width:400px}li{height:40px;line-height:40px;border-bottom:1px solid #e5e7eb}";
const list = (labels: string[]) => `<ul>${labels.map((l) => `<li>${l}</li>`).join("")}</ul>`;
const fruit = ["Apples", "Bananas", "Cherries", "Dates", "Elderberries", "Figs"];

test("a list item missing in the middle is named once, not reported as moves", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await run({ css: listCss, body: list(fruit) }, { css: listCss, body: list(fruit.filter((_, i) => i !== 2)) });
  const missing = r.findings.filter((x) => x.category === "missing-element");
  assert.equal(missing.length, 1, show(r.findings));
  assert.equal(missing[0].element, "ul", show(r.findings));
  // The slot is where row 3 sits in the reference: 40px margin + 2 rows of 41px.
  assert.ok(Math.abs((missing[0].region?.y ?? 0) - 122) <= 2, show(r.findings));
  assert.ok(!r.findings.some((x) => x.category === "position"), show(r.findings));
});

test("an extra list item is reported as unexpected, not as moves", async (t) => {
  if (!available) return t.skip("no browser");
  const extra = [...fruit.slice(0, 3), "Grapes", ...fruit.slice(3, 5)];
  const r = await run({ css: listCss, body: list(fruit.slice(0, 5)) }, { css: listCss, body: list(extra) });
  const f = r.findings.filter((x) => x.category === "unexpected-element");
  assert.equal(f.length, 1, show(r.findings));
  assert.equal(f[0].element, "li:nth-of-type(4)", show(r.findings));
  assert.ok(!r.findings.some((x) => x.category === "position"), show(r.findings));
});

test("extra space before one list item is one spacing finding, not a move per row", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (m: number) => `${listCss}li:nth-of-type(3){margin-top:${m}px}`;
  const r = await run({ css: css(24), body: list(fruit) }, { css: css(0), body: list(fruit) });
  const important = r.findings.filter((x) => x.severity !== "low");
  assert.equal(important.length, 1, show(r.findings));
  assert.equal(important[0].element, "li:nth-of-type(3)", show(r.findings));
  assert.match(important[0].expected, /24px more space/);
});

// #6: solid-colour elements were never located.
const barPage = (bar: string) => ({
  css: ".bar{position:absolute;width:200px;height:40px;background:#10b981}.t{position:absolute;left:40px;top:300px}",
  body: `${bar}<div class="t">Status</div>`,
});

test("a missing solid bar is a missing element", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await run(barPage(`<div class="bar" style="left:100px;top:100px"></div>`), barPage(""));
  assert.ok(r.findings.some((x) => x.category === "missing-element" && x.severity === "high"), show(r.findings));
});

test("an extra solid bar is an unexpected element", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await run(barPage(""), barPage(`<div class="bar" style="left:100px;top:100px"></div>`));
  assert.ok(r.findings.some((x) => x.category === "unexpected-element"), show(r.findings));
});

test("a moved solid bar is a move", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await run(
    barPage(`<div class="bar" style="left:120px;top:100px"></div>`),
    barPage(`<div class="bar" style="left:100px;top:100px"></div>`),
  );
  const f = r.findings.find((x) => x.category === "position" && x.element?.startsWith("div.bar"));
  assert.ok(f, show(r.findings));
  assert.match(f.suggestion, /20px right/);
});

// #7: a small text change was reported as an unexpected element or a padding change plus a move.
const card = (align: string) => ({
  css: `.card{position:absolute;left:40px;top:40px;width:320px;padding:24px;background:#fff;text-align:${align}}h1{margin:0 0 8px;font-size:22px}p{margin:0;font-size:14px}`,
});
for (const align of ["left", "right", "center"]) {
  test(`changed heading text (${align}) is a content finding, not a move, padding or extra element`, async (t) => {
    if (!available) return t.skip("no browser");
    const body = (h: string) => `<div class="card"><h1>${h}</h1><p>Unlimited projects.</p></div>`;
    const r = await run({ ...card(align), body: body("Pro plan") }, { ...card(align), body: body("Pro plan!") });
    assert.ok(
      !r.findings.some((x) => ["position", "spacing", "unexpected-element", "missing-element"].includes(x.category)),
      show(r.findings),
    );
    assert.ok(r.findings.some((x) => x.category === "content" && x.element === "h1"), show(r.findings));
  });
}

// #11: the same finding (same key) was emitted twice.
test("a card background change gives one finding per key", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (bg: string) =>
    `.card{position:absolute;left:40px;top:40px;width:320px;box-sizing:border-box;padding:24px;background:${bg};border-radius:8px}h1{margin:0 0 8px;font-size:22px}p{margin:0;font-size:14px}`;
  const body = `<div class="card"><h1>Pro plan</h1><p>Unlimited projects and support.</p></div>`;
  const r = await run({ css: css("#93c5fd"), body }, { css: css("#dde6f3"), body });
  const keys = r.findings.map((x) => x.key);
  assert.equal(new Set(keys).size, keys.length, show(r.findings));
  assert.ok(r.findings.some((x) => x.category === "color" && x.element === "div.card"), show(r.findings));
});

// #44: a shared layout shift used up the search limit and left the end of a long page unanalysed.
test("a layout shift on a long page is analysed to the end", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (header: number) =>
    `header{height:${header}px;background:#1f2937}main{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;padding:16px}` +
    ".c{background:#fff;padding:16px}h2{margin:0 0 8px;font-size:18px}p{margin:0 0 6px;font-size:13px}button{font-size:13px}";
  const cards = Array.from(
    { length: 60 },
    (_, i) => `<div class="c"><h2>Card ${i}</h2><p>First line ${i}</p><p>Second line ${i}</p><button>Open ${i}</button></div>`,
  ).join("");
  const body = `<header></header><main>${cards}</main>`;
  const r = await run({ css: css(84), body }, { css: css(64), body }, { width: 1440, height: 900 }, true);
  assert.ok(!r.warnings.some((x) => /not searched/.test(x)), JSON.stringify(r.warnings));
  assert.ok(!r.findings.some((x) => x.category === "content"), show(r.findings));
});
