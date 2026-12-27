import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Container measurement bugs found in review (lane analyze1). Each test must stay fixed.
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
  dir = join(tmpdir(), `di-review-analyze1-${process.pid}`);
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
const size = { width: 800, height: 600 };

async function run(refCss: string, curCss: string, body: string): Promise<CompareResult> {
  const ref = await capturePage({ url: await page(refCss, body), ...size, dom: false });
  const cur = await capturePage({ url: await page(curCss, body), ...size });
  return compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
}
const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.category} ${x.element} ${x.expected} | ${x.actual}`));

const text = "h1{margin:0 0 8px;font-size:22px;color:#111827}p{margin:0;font-size:14px;line-height:20px;color:#374151}";
const cardBody = `<div class="card"><h1>Pro plan</h1><p>Unlimited projects and support.</p></div>`;
const at = "position:absolute;left:40px;top:40px;width:320px;box-sizing:border-box;border-radius:8px";

// #0: a container with no solid background colour
for (const [name, look] of [
  ["border only", "border:1px solid #9ca3af"],
  ["gradient", "background:linear-gradient(#dbeafe,#bfdbfe)"],
] as const) {
  test(`padding change in a ${name} card is reported as padding, not as a move`, async (t) => {
    if (!available) return t.skip("no browser");
    const css = (p: number) => `.card{${at};padding:${p}px;${look}}${text}`;
    const f = important(await run(css(24), css(12), cardBody));
    assert.ok(!f.some((x) => x.category === "position"), show(f));
    const pad = f.find((x) => x.category === "spacing" && x.element === "div.card");
    assert.ok(pad, show(f));
    assert.match(pad.expected, /top ≈ 2[3-5]px/);
  });
}

test("a bordered card that really moved is still reported as a move", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (x: number) =>
    `.card{position:absolute;left:${x}px;top:${x}px;width:320px;box-sizing:border-box;padding:12px;border:1px solid #9ca3af;border-radius:8px}${text}`;
  const f = important(await run(css(52), css(40), cardBody));
  assert.ok(f.some((x) => x.category === "position" && x.element === "div.card"), show(f));
  assert.ok(!f.some((x) => x.category === "spacing"), show(f));
});

// #1: a text leaf with its own background
const button = (padX: number, left = 40) =>
  `button{position:absolute;left:${left}px;top:40px;border:0;padding:8px ${padX}px;background:#2563eb;color:#fff;font-size:16px;border-radius:6px}`;

test("button padding change is reported as padding, not as a move", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(button(32), button(16), `<button>Get started</button>`));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  const pad = f.find((x) => x.element === "button" && (x.category === "spacing" || x.category === "size"));
  assert.ok(pad, show(f));
  if (pad.category === "spacing") assert.match(pad.expected, /left ≈ 3[1-3]px/);
});

test("badge padding change is not reported as a move", async (t) => {
  if (!available) return t.skip("no browser");
  const badge = (x: number) =>
    `span{position:absolute;left:100px;top:200px;padding:4px ${x}px;background:#fde68a;color:#92400e;font-size:13px;border-radius:999px}`;
  const f = important(await run(badge(14), badge(6), `<span>New</span>`));
  assert.ok(!f.some((x) => x.category === "position"), show(f));
  assert.ok(f.some((x) => x.element === "span" && (x.category === "spacing" || x.category === "size")), show(f));
});

test("a button that really moved is still reported as a move", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await run(button(16, 56), button(16), `<button>Get started</button>`));
  const move = f.find((x) => x.category === "position" && x.element === "button");
  assert.ok(move, show(f));
  assert.match(move.suggestion, /16px right/);
  assert.ok(!f.some((x) => x.category === "spacing"), show(f));
});

// #4: right-aligned and RTL content
for (const [align, dirn] of [
  ["right", "ltr"],
  ["start", "rtl"],
] as const) {
  test(`${align}/${dirn} content: halved padding gives no false radius or move`, async (t) => {
    if (!available) return t.skip("no browser");
    const css = (p: number) =>
      `.card{${at};padding:${p}px;background:#dde6f3;text-align:${align};direction:${dirn}}${text}`;
    for (const [rp, cp] of [
      [24, 12],
      [32, 8],
    ]) {
      const f = important(await run(css(rp), css(cp), cardBody));
      assert.ok(!f.some((x) => x.category === "border-radius"), `${rp}/${cp} ${show(f)}`);
      assert.ok(!f.some((x) => x.category === "position"), `${rp}/${cp} ${show(f)}`);
      assert.ok(f.some((x) => x.category === "spacing" && x.element === "div.card"), `${rp}/${cp} ${show(f)}`);
    }
  });
}

// #5: inline children of a moved paragraph
test("a moved paragraph with an inline link gives one position finding", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (m: number) => `p{margin:${m}px 0 0 40px;font-size:16px;color:#222}a{color:#1d4ed8}`;
  const f = important(await run(css(30), css(18), `<p>Please read the <a href="#">terms of service</a> before you continue.</p>`));
  const moves = f.filter((x) => x.category === "position");
  assert.equal(moves.length, 1, show(f));
  assert.equal(moves[0].element, "p");
});
