import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import type { Browser } from "playwright";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { runInspection } from "../src/inspect.js";
import { buildHtml, verdictLine } from "../src/report.js";
import type { CompareResult } from "../src/types.js";
import { makePng } from "./helpers.js";

// A 2x or 3x design against the page, and big pictures in report.html. Needs a browser.

let browser: Browser | undefined;
let dir = "";
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-fix-loop-scale-"));
  browser = await launchBrowser().catch(() => undefined);
});
after(async () => {
  await browser?.close();
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true });
});

const page = (css = "", tail = "") => `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;font:16px/1.5 Arial,sans-serif;color:#1f2937;background:#f8fafc}
nav{display:flex;gap:24px;align-items:center;padding:16px 32px;background:#fff;border-bottom:1px solid #e5e7eb}nav b{margin-right:auto;font-size:18px}
main{max-width:960px;margin:0 auto;padding:40px 24px}h1{font-size:36px;line-height:44px;margin:0 0 12px}p{margin:0 0 24px;color:#4b5563}
.btn{display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:8px;font-weight:600}
input{height:40px;width:260px;border:1px solid #9ca3af;border-radius:6px;padding:0 12px;font:14px Arial}
footer{border-top:1px solid #e5e7eb;padding:20px 32px;font-size:13px;color:#6b7280}${css}
</style></head><body><nav><b>Orchard</b><span>Pricing</span><span>Docs</span></nav><main><h1>Plan your week in minutes</h1>
<p>A calm place for tasks, notes and shared calendars. Start free and invite your team later.</p>
<span class="btn">Create account</span> <input value="you@example.com"></main><footer>Copyright Orchard Ltd. Terms and privacy.</footer>${tail}</body></html>`;

/** Save the page and its design, exported at `scale`. */
async function design(name: string, width: number, scale: number) {
  const url = join(dir, `${name}.html`);
  await writeFile(url, page());
  const context = await browser!.newContext({ viewport: { width, height: 700 }, deviceScaleFactor: scale });
  const p = await context.newPage();
  await p.setContent(page());
  const reference = join(dir, `${name}.png`);
  await p.screenshot({ path: reference });
  await context.close();
  return { url, reference };
}

const severe = (r: { result: CompareResult }) => r.result.findings.filter((f) => f.severity !== "low").map((f) => `${f.severity} ${f.key}`);

for (const [scale, width] of [[2, 1280], [2, 390], [3, 800]]) {
  test(`bug 33: a page identical to its ${scale}x design at ${width}px has nothing to fix`, async (t) => {
    if (!browser) return t.skip("no browser");
    const { url, reference } = await design(`same-${scale}-${width}`, width, scale);
    const r = await runInspection({ url, reference, referenceScale: scale, outDir: join(dir, `out-${scale}-${width}`), baseDir: dir, reuseBrowser: true });
    assert.deepEqual(severe(r), []);
    assert.equal(r.progress.status, "target-reached");
    assert.deepEqual(r.result.warnings, []);
    assert.deepEqual(r.result.currentSize, { width, height: 700 }, "the comparison stays in CSS pixels");
  });
}

test("bug 33: a real padding mistake is still found against a 2x design", async (t) => {
  if (!browser) return t.skip("no browser");
  const { url, reference } = await design("wrong", 1280, 2);
  await writeFile(url, page(".btn{padding:12px 32px}"));
  const r = await runInspection({ url, reference, referenceScale: 2, outDir: join(dir, "out-wrong"), baseDir: dir, reuseBrowser: true });
  assert.ok(severe(r).some((k) => k.includes(".btn")), severe(r).join("\n"));
});

test("bug 33: a page too tall to capture at 2x is captured at 1x, with a warning", async (t) => {
  if (!browser) return t.skip("no browser");
  // About 9000 CSS px, so 18000 px at 2x: Chromium draws the wrong content below 16384.
  const url = join(dir, "tall.html");
  await writeFile(url, page("", '<div style="height:8500px"></div><div style="height:120px;background:#2563eb"></div>'));
  const one = await capturePage({ url: pathToFileURL(url).href, width: 400, height: 700, fullPage: true, reuseBrowser: true });
  const height = (await sharp(one.screenshot).metadata()).height!;
  assert.ok(height > 8192 && height < 16384, `${height}`);
  const reference = join(dir, "tall.png");
  await sharp(one.screenshot).resize({ width: 800, height: height * 2, kernel: "nearest" }).png().toFile(reference);
  const r = await runInspection({ url, reference, referenceScale: 2, fullPage: true, height: 700, outDir: join(dir, "out-tall"), baseDir: dir, reuseBrowser: true });
  assert.ok(r.result.warnings.some((w) => /captured at 1x/.test(w)), r.result.warnings.join("\n"));
  assert.equal(r.result.currentSize.height, height, "the whole page, at 1x");
});

/** A page of exactly `height` CSS px that ends in a footer, served so that its loads can be counted. */
const tallPage = (height: number, css = "") =>
  `<!doctype html><style>*{box-sizing:border-box}body{margin:0;font:16px/24px Arial;color:#1f2937}h1{margin:0;padding:24px;height:100px}
.photo{height:${height - 180}px;background:#e5e7eb}.foot{height:80px;padding:28px 24px;background:#1e3a8a;color:#fff}${css}</style>
<h1>Plan your week</h1><div class="photo"></div><div class="foot">Copyright Orchard</div>`;

/** Inspect one page version after the other against a 2x design of `height` CSS px. */
async function tallRounds(name: string, height: number, versions: string[]) {
  let html = tallPage(height);
  let loads = 0;
  const server = createServer((req, res) => {
    if (req.url === "/") loads++;
    res.setHeader("content-type", "text/html");
    res.end(html);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const one = await capturePage({ url, width: 400, height: 700, fullPage: true, reuseBrowser: true });
    const reference = join(dir, `${name}.png`);
    await sharp(one.screenshot).resize({ width: 800, height: height * 2, kernel: "nearest" }).png().toFile(reference);
    const rounds = [];
    for (const version of versions) {
      html = version;
      loads = 0;
      const r = await runInspection({ url, reference, referenceScale: 2, fullPage: true, height: 700, outDir: join(dir, `out-${name}`), baseDir: dir, reuseBrowser: true });
      rounds.push({ ...r, loads });
    }
    return rounds;
  } finally {
    server.close();
  }
}

test("a design too tall for 2x is compared at 1x in every round, and the page is loaded once", async (t) => {
  if (!browser) return t.skip("no browser");
  // The first page would fit at 2x (8160 px), the fixed one, as tall as the design, does not.
  const [wrong, fixed] = await tallRounds("ratio", 8220, [tallPage(8220, ".foot{height:20px;padding:0 24px}"), tallPage(8220)]);
  assert.equal(wrong.loads, 1);
  assert.equal(fixed.loads, 1);
  assert.equal(wrong.progress.status, "first-run");
  assert.notEqual(fixed.progress.status, "regressed", fixed.progress.reason);
  assert.notEqual(fixed.progress.status, "first-run", "both rounds were captured the same way, so they are compared");
  assert.ok(fixed.progress.matchRatio > wrong.progress.matchRatio);
});

test("a page that outgrows a 2x capture starts a new comparison and says so", async (t) => {
  if (!browser) return t.skip("no browser");
  const [fits, grew] = await tallRounds("outgrows", 8000, [tallPage(8000, ".foot{background:#7f1d1d}"), tallPage(8400)]);
  assert.equal(fits.progress.status, "first-run");
  assert.equal(grew.progress.status, "first-run", grew.progress.reason);
  assert.equal(grew.progress.iteration, 2);
  assert.match(grew.progress.reason, /too big to capture at 2x/);
});

test("bug 33: compare mode says that a 1x screenshot against a shrunk design has scaling noise", async () => {
  await writeFile(join(dir, "ref2.png"), await makePng(400, 200));
  await writeFile(join(dir, "cur1.png"), await makePng(200, 100));
  const run = (reference: string, referenceScale?: number) =>
    runInspection({ reference, current: "cur1.png", referenceScale, outDir: join(dir, "out-cmp"), baseDir: dir, reset: true });
  const same = await run("ref2.png", 2);
  assert.deepEqual(same.result.findings, []);
  assert.deepEqual(same.result.warnings, [], "there is no difference for scaling to explain");
  assert.doesNotMatch(verdictLine(same.result), /warnings/);
  await writeFile(join(dir, "ref2.png"), await makePng(400, 200, [{ x: 40, y: 40, width: 120, height: 80, color: "#c00000" }]));
  assert.match((await run("ref2.png", 2)).result.warnings.join("\n"), /scaling alone/);
  assert.deepEqual((await run("cur1.png")).result.warnings, []);
});

/** A landing page with one mistake each in the card padding and the h1, inspected before and after the first is fixed. */
const CARDS = ["Fast setup", "Clear reports", "Local only", "Works offline", "Tiny output", "Open source"];
const landing = (card = 24, h1 = 44, css = "") => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}
body{margin:0;font-family:Arial,sans-serif;color:#111827;background:#fff}header{height:64px;background:#111827;color:#fff;display:flex;gap:24px;align-items:center;padding:0 32px}header b{margin-right:auto}
.hero{padding:80px 32px;background:#eff6ff}.hero h1{font-size:${h1}px;margin:0 0 16px}.hero p{margin:0 0 24px;font-size:18px;max-width:560px}.btn{display:inline-block;background:#2563eb;color:#fff;padding:12px 24px;border-radius:8px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;padding:48px 32px}.card{border:1px solid #e5e7eb;border-radius:12px;padding:${card}px;background:#f9fafb}.card h3{margin:0 0 8px;font-size:20px}.card p{margin:0;font-size:15px;line-height:22px}
footer{background:#111827;color:#9ca3af;padding:32px}${css}</style><body><header><b>Acme</b><a>Product</a><a>Docs</a></header>
<section class=hero><h1>Ship better pages</h1><p>Acme helps your team compare the page they built with the page that was designed.</p><a class=btn>Get started</a></section>
<section class=grid>${CARDS.map((t) => `<div class=card><h3>${t}</h3><p>A line of text about ${t.toLowerCase()} that explains the feature in plain words.</p></div>`).join("")}</section><footer>Acme 2026</footer>`;

/** The status after an edit that turns `before` into `after`, both compared with the correct landing page. */
async function editStatus(name: string, before: string, after: string) {
  const p = await browser!.newPage({ viewport: { width: 1280, height: 800 } });
  await p.setContent(landing());
  const reference = join(dir, `${name}.png`);
  await p.screenshot({ path: reference });
  await p.close();
  const url = join(dir, `${name}.html`);
  const run = () => runInspection({ url, reference, outDir: join(dir, `out-${name}`), baseDir: dir, reuseBrowser: true });
  await writeFile(url, before);
  await run();
  await writeFile(url, after);
  return (await run()).progress;
}

test("bug 31: fixing the first of two mistakes is improved, whatever its size", async (t) => {
  if (!browser) return t.skip("no browser");
  for (const [card, h1] of [[12, 52], [16, 52], [18, 52], [16, 50]]) {
    const p = await editStatus(`cards-${card}-${h1}`, landing(card, h1), landing(24, h1));
    assert.equal(p.status, "improved", `${card}px, h1 ${h1}px: ${p.reason}`);
  }
});

test("bug 31: an edit that fixes one mistake and moves other elements is regressed", async (t) => {
  if (!browser) return t.skip("no browser");
  const moved = ".btn{margin-left:60px}.card:nth-of-type(2){position:relative;top:30px;left:20px}header a{position:relative;left:-40px}";
  const p = await editStatus("moved", landing(24, 44, ".hero{background:#1e3a8a}"), landing(24, 44, moved));
  assert.ok(p.matchRatio > p.previousMatchRatio! + 0.02, "the pixel match rose clearly");
  assert.equal(p.status, "regressed", p.reason);
});

test("bug 8: report.html shows pictures of more than 2 MB", async (t) => {
  if (!browser) return t.skip("no browser");
  // Noise does not compress, so the data URI is well over Chromium's limit for a CSS variable.
  const noise = { type: "gaussian" as const, mean: 128, sigma: 40 };
  const big = await sharp({ create: { width: 1000, height: 1000, channels: 3, background: "#808080", noise } }).png().toBuffer();
  assert.ok(big.length > 2_000_000, `${big.length} bytes`);
  const size = { width: 1000, height: 1000 };
  const result: CompareResult = {
    canvas: size,
    referenceSize: size,
    currentSize: size,
    diffPixels: 0,
    totalPixels: 1_000_000,
    matchRatio: 1,
    regions: [],
    findings: [],
    domAnalysis: false,
    warnings: [],
    diffPng: big,
    referencePng: big,
    currentPng: big,
  };
  const file = join(dir, "big.html");
  const html = buildHtml(result, { referenceName: "a.png", currentSource: "b.png", generatedAt: "", threshold: 0.1 });
  await writeFile(file, html);
  assert.equal(html.split("data:image/png").length - 1, 3, "each picture is embedded once");
  const p = await browser.newPage();
  await p.goto(pathToFileURL(file).href);
  const shown = await p.evaluate("[...document.querySelectorAll('.frame')].map((f) => getComputedStyle(f).backgroundImage.slice(0, 14))");
  await p.close();
  assert.deepEqual(shown, Array(4).fill('url("data:imag'));
});
