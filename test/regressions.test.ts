import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser, SETTLE_SCRIPT, sharedBrowserForTest } from "../src/capture.js";
import { coverage } from "../src/analyze.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Each test reproduces a bug found in review and must stay fixed.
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
  dir = join(tmpdir(), `di-regress-${process.pid}`);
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
// These guard against the multi-minute blow-up, not small slowdowns: loaded CI runners need the headroom.
// Processor time of this process, not time on the clock, so other programs do not count.
const SLOW_LIMIT_MS = process.env.CI ? 15000 : 8000;
const cutShort = (r: CompareResult) => r.warnings.some((w) => /not searched/.test(w));

async function run(refCss: string, curCss: string, body: string, curBody = body, s = size) {
  const ref = await capturePage({ url: await page(refCss, body), ...s, dom: false });
  const cur = await capturePage({ url: await page(curCss, curBody), ...s });
  const started = process.cpuUsage();
  const result: CompareResult = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), {
    elements: cur.elements,
    elementsTruncated: cur.elementsTruncated,
  });
  const { user, system } = process.cpuUsage(started);
  return { result, ms: Math.round((user + system) / 1000), cur };
}
const important = (r: CompareResult): Finding[] => r.findings.filter((f) => f.severity !== "low");

const card = (pad: number, bg: string, radius = 8) =>
  `.card{position:absolute;left:40px;top:40px;width:320px;box-sizing:border-box;padding:${pad}px;background:${bg};border-radius:${radius}px}h1{margin:0 0 8px;font-size:22px;color:#111827}p{margin:0;font-size:14px;line-height:20px;color:#374151}`;
const cardBody = `<div class="card"><h1>Pro plan</h1><p>Unlimited projects and support.</p></div>`;

test("oklch backgrounds (Tailwind v4) are analysed like hex ones", async (t) => {
  if (!available) return t.skip("no browser");
  const { result, cur } = await run(card(24, "oklch(0.92 0.02 255)"), card(12, "oklch(0.92 0.02 255)"), cardBody);
  const bg = cur.elements.find((e) => e.selector === "div.card")?.style.backgroundColor ?? "";
  assert.match(bg, /^rgba?\(/, `background should reach the analysis as rgb, got ${bg}`);
  const f = important(result);
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].category, "spacing");
  assert.equal(f[0].element, "div.card");
});

test("entry animations are run to their end state, not cancelled", async (t) => {
  if (!available) return t.skip("no browser");
  const body = `<h1 class="hero">Welcome back</h1>`;
  const still = await capturePage({ url: await page(".hero{margin:40px}", body), ...size });
  const anim = await capturePage({
    url: await page(".hero{margin:40px;opacity:0;animation:fade .6s ease .2s forwards}@keyframes fade{to{opacity:1}}", body),
    ...size,
  });
  const r = await compareImages(await loadImage(still.screenshot), await loadImage(anim.screenshot));
  // A hidden heading differs by well over a thousand pixels; a few edge pixels of text rendering are fine.
  assert.ok(r.diffPixels < 50, `the animated heading must be visible in the screenshot (${r.diffPixels} px differ)`);
  assert.equal(anim.elements.length, still.elements.length, "and present in the DOM snapshot");
});

test("infinite animations do not hang the capture", { timeout: 30_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const url = await page(".dot{width:20px;height:20px;background:#f00;animation:pulse 1s infinite}@keyframes pulse{50%{opacity:.2}}", `<div class="dot"></div>`);
  const a = await capturePage({ url, ...size });
  const b = await capturePage({ url, ...size });
  const r = await compareImages(await loadImage(a.screenshot), await loadImage(b.screenshot));
  assert.equal(r.diffPixels, 0, "two captures must agree");
});

test("nested boxes: only the changed inner padding is reported", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (p: number) =>
    `.outer{position:absolute;left:40px;top:40px;width:360px;box-sizing:border-box;padding:24px;background:#fff;border-radius:8px}.inner{background:#e2e8f0;padding:${p}px;border-radius:6px}h1{margin:0 0 8px;font-size:22px}p{margin:0;font-size:14px;line-height:20px}`;
  const body = `<div class="outer"><div class="inner"><h1>Pro plan</h1><p>Unlimited projects and support.</p></div></div>`;
  const { result } = await run(css(16), css(8), body);
  const f = important(result);
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].element, "div.inner");
  assert.equal(f[0].category, "spacing");
  assert.match(f[0].expected, /top ≈ 1[5-7]px/);
});

test("changed text on 60 lines compares in a reasonable time", async (t) => {
  if (!available) return t.skip("no browser");
  const css = "p{margin:0 0 0 20px;font-size:14px;line-height:18px}";
  const lines = (word: string) => Array.from({ length: 60 }, (_, i) => `<p>${word} ${i} of the list</p>`).join("");
  const { result, ms } = await run(css, css, lines("Item number"), lines("Entry label"), { width: 800, height: 1100 });
  assert.ok(ms < SLOW_LIMIT_MS, `took ${ms} ms`);
  assert.ok(!cutShort(result), `a fast pass must not come from a cut-short search: ${JSON.stringify(result.warnings)}`);
  assert.ok(result.findings.length > 0);
});

test("a list moved 70px (beyond the search radius) is one position finding", async (t) => {
  if (!available) return t.skip("no browser");
  const lines = Array.from({ length: 20 }, (_, i) => `<p>Row number ${i} of the table</p>`).join("");
  const wrap = (left: number) => `.list{margin-left:${left}px;margin-top:20px}p{margin:0 0 6px;font-size:14px;line-height:18px}`;
  const body = `<div class="list">${lines}</div>`;
  const { result, ms } = await run(wrap(20), wrap(90), body);
  assert.ok(ms < SLOW_LIMIT_MS, `took ${ms} ms`);
  assert.ok(!cutShort(result), JSON.stringify(result.warnings));
  const f = important(result);
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].category, "position");
  assert.equal(f[0].element, "div.list");
  assert.match(f[0].suggestion, /70px left/);
});

test("corner radius estimates are within 2px", async (t) => {
  if (!available) return t.skip("no browser");
  for (const radius of [4, 8, 12, 16, 24]) {
    const { result } = await run(card(24, "#ffffff", radius), card(24, "#ffffff", 0), cardBody);
    const f = result.findings.find((x) => x.category === "border-radius");
    assert.ok(f, `radius ${radius} not reported`);
    const est = Number(/≈ (\d+)px/.exec(f.expected)?.[1]);
    assert.ok(Math.abs(est - radius) <= 2, `true ${radius}px, estimated ${est}px`);
  }
});

test("an inspection with too many changed elements says it was cut short", async (t) => {
  if (!available) return t.skip("no browser");
  const css = "p{margin:0 0 0 20px;font-size:14px;line-height:18px}";
  const lines = (word: string) => Array.from({ length: 60 }, (_, i) => `<p>${word} ${i} of the list</p>`).join("");
  const ref = await capturePage({ url: await page(css, lines("Item number")), width: 800, height: 1100, dom: false });
  const cur = await capturePage({ url: await page(css, lines("Entry label")), width: 800, height: 1100 });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), {
    elements: cur.elements,
    timeBudgetMs: 0,
  });
  assert.ok(r.warnings.some((w) => /not searched/.test(w)), JSON.stringify(r.warnings));
});

test("coverage counts overlapping boxes once", () => {
  const r = { x: 0, y: 0, width: 100, height: 100 };
  const half = { x: 0, y: 0, width: 50, height: 100 };
  assert.equal(coverage(r, [half, half, half]), 0.5);
  assert.equal(coverage(r, [half, { x: 50, y: 0, width: 50, height: 100 }]), 1);
  assert.equal(coverage(r, []), 0);
  assert.equal(coverage(r, [{ x: 200, y: 200, width: 10, height: 10 }]), 0);
});

test("the shared browser is reused and survives being closed", async (t) => {
  if (!available) return t.skip("no browser");
  await closeSharedBrowser();
  const url = await page("", "<h1>x</h1>");
  const a = await capturePage({ url, ...size, reuseBrowser: true });
  const b1 = await sharedBrowserForTest();
  assert.ok(b1, "a reuseBrowser capture keeps a shared browser open");
  const b = await capturePage({ url, ...size, reuseBrowser: true });
  assert.equal(await sharedBrowserForTest(), b1, "the second capture reuses the same Browser");
  assert.deepEqual(a.screenshot, b.screenshot);
  // Closed behind the cache's back (a crash): the next capture must relaunch, not fail.
  await b1.close();
  const c = await capturePage({ url, ...size, reuseBrowser: true });
  const b2 = await sharedBrowserForTest();
  assert.ok(b2 && b2 !== b1 && b2.isConnected(), "a dead shared browser is replaced");
  assert.deepEqual(a.screenshot, c.screenshot);
  // closeSharedBrowser clears it; the next capture launches again.
  await closeSharedBrowser();
  assert.equal(await sharedBrowserForTest(), undefined);
  const d = await capturePage({ url, ...size, reuseBrowser: true });
  const b3 = await sharedBrowserForTest();
  assert.ok(b3 && b3 !== b2 && b3.isConnected());
  assert.deepEqual(a.screenshot, d.screenshot);
});

test("SETTLE_SCRIPT finishes finite animations, cancels infinite ones and never throws", async (t) => {
  if (!available) return t.skip("no browser");
  const browser = await launchBrowser();
  try {
    const p = await browser.newPage();
    await p.setContent(
      `<style>@keyframes fade{from{opacity:0}to{opacity:1}}@keyframes spin{to{transform:rotate(360deg)}}` +
        `#fin{opacity:0;animation:fade 10s linear forwards}#inf{animation:spin 1s linear infinite}</style>` +
        `<div id="fin">a</div><div id="inf">b</div>`,
    );
    const state = (await p.evaluate(`(() => {
      // An animation with no effect and one with an empty effect must not make the script throw.
      new Animation(null).play();
      document.getElementById('fin').animate([], 500);
      const fin = document.getElementById('fin').getAnimations()[0];
      const inf = document.getElementById('inf').getAnimations()[0];
      ${SETTLE_SCRIPT};
      return {
        fin: fin.playState,
        opacity: getComputedStyle(document.getElementById('fin')).opacity,
        inf: inf.playState,
        transform: getComputedStyle(document.getElementById('inf')).transform,
      };
    })()`)) as { fin: string; opacity: string; inf: string; transform: string };
    assert.equal(state.fin, "finished");
    assert.equal(state.opacity, "1", "a finished forwards animation keeps its final style");
    assert.equal(state.inf, "idle", "an infinite animation is cancelled");
    assert.equal(state.transform, "none", "and sits at its static style");
  } finally {
    await browser.close();
  }
});

function cli(...args: string[]) {
  const r = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test("CLI: bad input exits 2, not 3", () => {
  assert.equal(cli("inspect", "--bogus").code, 2);
  assert.equal(cli("inspect", "--reference", "x.png").code, 2); // missing --url
  const neg = cli("inspect", "--reference", "x.png", "--url", "http://localhost", "--width=-5");
  assert.equal(neg.code, 2);
  assert.match(neg.out, /--width must be a whole number, at least 1/);
  assert.equal(cli("compare", "--reference", "x.png", "--current", "y.png", "--threshold", "2").code, 2);
  assert.equal(cli("compare", "--reference", "x.png", "--current", "y.png", "--max-iterations", "0").code, 2);
});

// A missing input file is bad input (2), as the help text documents; 3 is for runtime errors.
test("CLI: a missing file is bad input (2)", () => {
  const r = cli("compare", "--reference", "does-not-exist.png", "--current", "also-missing.png");
  assert.equal(r.code, 2);
  assert.match(r.out, /Reference image .*does-not-exist\.png could not be read/);
});
