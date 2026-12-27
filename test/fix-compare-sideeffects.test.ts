import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, demoteSideEffects, loadImage } from "../src/compare.js";
import { runInspection } from "../src/inspect.js";
import type { DomElement, Finding, Rect } from "../src/types.js";

// Which findings may excuse another one as a "side effect" (regions and moved elements).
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
  dir = await mkdtemp(join(tmpdir(), "di-fix-compare-side-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function write(html: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, html);
  return file;
}
const show = (f: Finding[]) =>
  JSON.stringify(f.map((x) => `${x.severity} ${x.category}:${x.property ?? ""} ${x.element ?? ""} ${x.expected} | ${x.suggestion}`));
const SIDE = /Probably a side effect/;

// --- pixel regions: a later sibling or a low finding cannot excuse a changed border

interface Billing {
  border?: string;
  footPad?: number;
  footWeight?: number;
  headPad?: number;
  head?: number;
}
const billing = (o: Billing) =>
  `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:16px/1.5 Arial;color:#222;background:#fff}
section{padding:40px}h2{margin:0 0 24px;padding-left:${o.headPad ?? 0}px;font-size:${o.head ?? 24}px;line-height:1.3}
.panel{width:460px;height:140px;border:1px solid ${o.border ?? "#d1d5db"};border-radius:6px}
.foot{margin:90px 0 0;padding-left:${o.footPad ?? 0}px;font-weight:${o.footWeight ?? 400}}</style>
<section><h2>Billing overview</h2><div class="panel"></div><p class="foot">Invoices are sent on the first day of every month.</p></section>`;

async function inspectBilling(cur: Billing) {
  const size = { width: 900, height: 600 };
  const ref = await capturePage({ url: pathToFileURL(await write(billing({}))).href, ...size, dom: false });
  const reference = join(dir, `ref${counter++}.png`);
  await writeFile(reference, ref.screenshot);
  const url = pathToFileURL(await write(billing(cur))).href;
  const out = await runInspection({ baseDir: dir, outDir: join(dir, `out${counter++}`), reference, url, ...size });
  const all = out.result.findings;
  return { all, panel: all.filter((f) => /panel/.test(f.element ?? "")), progress: out.progress };
}

const BLUE = "#2563eb";
const unrelated: [string, Billing][] = [
  ["a 1px offset on the paragraph below", { border: BLUE, footPad: 1 }],
  ["a bold paragraph below", { border: BLUE, footWeight: 700 }],
  ["a 1px offset on the heading above", { border: BLUE, headPad: 1 }],
];
for (const [name, cur] of unrelated) {
  test(`${name} does not excuse a changed border colour`, async (t) => {
    if (!available) return t.skip("no browser");
    const r = await inspectBilling(cur);
    assert.ok(r.panel.some((f) => f.severity !== "low"), show(r.all));
    assert.ok(!r.panel.some((f) => SIDE.test(f.suggestion)), show(r.all));
    assert.notEqual(r.progress.status, "target-reached");
    assert.equal(r.progress.shouldContinue, true);
  });
}

test("a bigger heading still excuses the bordered card it pushes down", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await inspectBilling({ head: 34 });
  assert.ok(r.all.some((f) => f.severity !== "low" && /h2/.test(f.element ?? "")), show(r.all));
  assert.deepEqual(r.panel.filter((f) => f.severity !== "low"), [], show(r.all));
});

// --- moved elements: sections directly in <body>, and causes nested in an earlier section

const siteCss = `*{box-sizing:border-box}body{margin:0;font:16px/24px Arial;color:#1b2430;background:#fff}
.top{height:64px;background:#14213d;color:#fff;padding:20px 40px}
.intro{background:#e8eef9;padding:72px 40px}.intro h1{font-size:40px;line-height:48px;margin:0 0 12px}.intro p{margin:0}
.feat{padding:48px 40px}.feat h2,.faq h2{font-size:28px;line-height:36px;margin:0 0 20px}
.row{display:flex;gap:24px}.box{flex:1;background:#fdf0d5;border:1px solid #c9a227;border-radius:8px;padding:24px}
.box h3{margin:0 0 8px;font-size:18px}.box p{margin:0}
.faq{padding:48px 40px;background:#f3f3f3}.faq p{margin:0 0 16px}
.end{background:#222;color:#ddd;padding:32px 40px}`;
const box = (title: string, text: string) => `<div class="box"><h3>${title}</h3><p>${text}</p></div>`;
const siteBody = `<header class="top">Northwind Paper</header>
<section class="intro"><h1>Paper for every desk</h1><p>Order by noon and it ships today.</p></section>
<section class="feat"><h2>Why offices pick us</h2><div class="row">${box("Fast", "Two day delivery on stock.")}${box("Green", "Recycled fibre in each ream.")}${box("Simple", "One invoice for the month.")}</div></section>
<section class="faq"><h2>Common questions</h2><p>Can I return an opened box of paper?</p><p>Do you deliver outside the city?</p></section>
<section class="feat"><h2>Plans we sell</h2><div class="row">${box("Small", "Ten reams a month.")}${box("Large", "Fifty reams a month.")}</div></section>
<section class="faq"><h2>Visit the shop</h2><p>Open each weekday from nine.</p></section>
<footer class="end">Copyright Northwind 2026</footer>`;
const site = (css: string, wrap: boolean) =>
  `<!doctype html><meta charset="utf-8"><style>${siteCss}${css}</style>${wrap ? `<main>${siteBody}</main>` : siteBody}`;

async function compareSite(css: string, wrap: boolean): Promise<Finding[]> {
  const size = { width: 1200, height: 900, fullPage: true };
  const ref = await capturePage({ url: pathToFileURL(await write(site("", wrap))).href, ...size, dom: false });
  const cur = await capturePage({ url: pathToFileURL(await write(site(css, wrap))).href, ...size });
  return (await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements })).findings;
}
const bigMoves = (f: Finding[]) => f.filter((x) => x.category === "position" && x.severity !== "low");

for (const wrap of [false, true]) {
  const where = wrap ? "inside <main>" : "directly in <body>";
  test(`sections ${where} pushed by one wrong padding point at that padding`, async (t) => {
    if (!available) return t.skip("no browser");
    const f = await compareSite(".intro{padding:44px 40px}", wrap);
    assert.ok(f.some((x) => x.severity !== "low" && /intro/.test(x.element ?? "")), show(f));
    assert.deepEqual(bigMoves(f), [], show(f));
    assert.ok(f.some((x) => x.category === "position" && SIDE.test(x.suggestion)), show(f));
  });
  test(`sections ${where} pushed by the padding of cards in an earlier section point at the cards`, async (t) => {
    if (!available) return t.skip("no browser");
    const f = await compareSite(".box{padding:44px 24px}", wrap);
    assert.ok(f.some((x) => x.severity !== "low" && x.category === "spacing"), show(f));
    assert.deepEqual(bigMoves(f), [], show(f));
  });
}

test("a sideways padding mistake in an earlier section does not excuse a real vertical move", async (t) => {
  if (!available) return t.skip("no browser");
  const f = await compareSite(".box{padding:24px 44px}.faq h2{position:relative;top:40px}", true);
  assert.ok(bigMoves(f).some((x) => /faq/.test(x.element ?? "")), show(f));
});

function element(index: number, parent: number, selector: string, rect: Rect): DomElement {
  const style = { fontSize: "16px" } as DomElement["style"];
  return { index, parent, depth: 0, selector, tag: selector, box: rect, isLeaf: true, text: "x", style };
}
test("top-level elements are siblings: a heading excuses the paragraph after it, not the one before it", () => {
  const typo: Finding = {
    key: "typography|h1|font-size",
    category: "typography",
    severity: "high",
    confidence: "high",
    basis: "estimated",
    element: "h1",
    property: "font-size",
    region: { x: 0, y: 40, width: 400, height: 45 },
    expected: "font-size ≈ 40px (rendered size matches the reference at 1.33x)",
    actual: "font-size 30px",
    suggestion: "Set font-size to 40px on h1.",
  };
  const pos: Finding = {
    key: "position|p|",
    category: "position",
    severity: "high",
    confidence: "high",
    basis: "measured",
    element: "p",
    region: { x: 0, y: 100, width: 400, height: 20 },
    expected: "top-left ≈ (0, 115)",
    actual: "top-left (0, 100)",
    suggestion: "Move p 15px down.",
  };
  const run = (h1Y: number) =>
    demoteSideEffects(
      [typo, pos],
      [
        element(0, -1, "h1", { x: 0, y: h1Y, width: 400, height: 45 }),
        element(1, -1, "p", { x: 0, y: 100, width: 400, height: 20 }),
      ],
    )[1];
  const pushed = run(40);
  assert.equal(pushed.severity, "low");
  assert.match(pushed.suggestion, /side effect of the typography finding on h1/);
  assert.equal(run(200).severity, "high");
});
