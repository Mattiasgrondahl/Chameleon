import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser, screenshotForCapture } from "../src/capture.js";
import { compareImages, demoteSideEffects, halfShifted, loadImage } from "../src/compare.js";
import type { DomElement, Finding } from "../src/types.js";

// Follow-ups to review round 5: deferred items that each lane left for another one.
let available = false;
let dir = "";
let counter = 0;

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip these tests.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = await mkdtemp(join(tmpdir(), "di-review5-followup-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const emptyShot = "page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot";

test("one empty Chromium image retries on the same page with unchanged options and a visible warning", async () => {
  const calls: unknown[] = [];
  const waits: number[] = [];
  const warnings: string[] = [];
  const png = Buffer.from("second frame");
  const result = await screenshotForCapture({
    screenshot: async (options) => {
      calls.push(options);
      if (calls.length === 1) throw new Error(emptyShot + "\nCall log:\n  - taking page screenshot");
      return png;
    },
    isClosed: () => false,
    waitForTimeout: async ms => { waits.push(ms); },
  }, true, warnings);
  const options = { type: "png", fullPage: true, animations: "disabled", caret: "hide" };
  assert.deepEqual(calls, [options, options]);
  assert.equal(result, png);
  assert.deepEqual(waits, [50]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /empty screenshot.*retried.*once/i);
});

test("persistent empty images fail on the second attempt", async () => {
  const failures = [new Error(emptyShot), new Error(emptyShot)];
  const warnings: string[] = [];
  let calls = 0;
  await assert.rejects(screenshotForCapture({
    screenshot: async () => { throw failures[calls++]; },
    isClosed: () => false,
    waitForTimeout: async () => {},
  }, false, warnings), err => err === failures[1]);
  assert.equal(calls, 2);
  assert.equal(warnings.length, 1);
});

test("other screenshot errors and closed pages propagate unchanged without a retry", async () => {
  for (const [message, closed] of [
    ["page.screenshot: Timeout 30000ms exceeded", false],
    ["page.screenshot: Protocol error (Page.captureScreenshot): Invalid parameters", false],
    [emptyShot + " due to a different error", false],
    ["navigation failed\n" + emptyShot, false],
    [emptyShot, true],
  ] as const) {
    const error = new Error(message);
    const warnings: string[] = [];
    let calls = 0;
    await assert.rejects(screenshotForCapture({
      screenshot: async () => { calls++; throw error; },
      isClosed: () => closed,
      waitForTimeout: async () => { assert.fail("unexpected retry"); },
    }, false, warnings), err => err === error);
    assert.equal(calls, 1);
    assert.deepEqual(warnings, []);
  }
});

const BASE = "*{box-sizing:border-box}body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#111827}";
async function page(css: string, body: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return pathToFileURL(file).href;
}
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.severity} ${x.category} ${x.element} ${x.actual}`));

/** A 40x20 RGBA image whose columns take their grey level from `column(x)`. */
function stripes(column: (x: number) => number): Buffer {
  const w = 40;
  const h = 20;
  const buf = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = Math.round(column(x));
      buf.set([v, v, v, 255], (y * w + x) * 4);
    }
  }
  return buf;
}

test("halfShifted accepts content drawn half a pixel off and rejects a recolour", () => {
  const sharp = (x: number) => (x >= 10 && x < 14 ? 0 : 255);
  const cur = stripes(sharp);
  // The same bars half a pixel to the right: each edge column is the average of its neighbours.
  const half = stripes((x) => (sharp(x) + sharp(x - 1)) / 2);
  const region = { x: 8, y: 0, width: 10, height: 20 };
  assert.equal(halfShifted(half, cur, 40, 20, region), true);
  const recoloured = stripes((x) => (x >= 10 && x < 14 ? 120 : 255));
  assert.equal(halfShifted(recoloured, cur, 40, 20, region), false);
  assert.equal(halfShifted(cur, cur, 40, 20, region), false);
});

// analyzeNoise deferral: content drawn half a pixel off on both axes left only low element
// findings, but the page-level "N% of pixels differ" summary was still medium.
const HALF_CSS =
  ".c{margin:32px;width:300px;padding:20px;border:1px solid #e5e7eb;border-radius:12px}.tag{display:inline-block;font-size:12px;padding:2px 8px;border-radius:999px;background:#ecfdf5;color:#047857}.p{font-size:13px;color:#6b7280}td{padding:8px 12px;font-size:14px}";
const HALF =
  '<div class="c"><h3 style="margin:0 0 12px">Analytics</h3><span class="tag">New</span> <span class="p">/month</span></div><table><tr><td>#INV-1001</td><td>Acme Corp</td><td>$1,200.00</td></tr><tr><td>#INV-1002</td><td>Globex</td><td>$80.00</td></tr></table>';
for (const [name, extra] of [
  ["transform", "body{transform:translate(0.5px,0.5px)}"],
  ["relative", ".c,table{position:relative;left:0.5px;top:0.5px}"],
]) {
  test(`a half-pixel offset on both axes (${name}) gives no medium page summary`, async (t) => {
    if (!available) return t.skip("no browser");
    const ref = await capturePage({ url: await page(HALF_CSS + extra, HALF), width: 600, height: 300, dom: false });
    const cur = await capturePage({ url: await page(HALF_CSS, HALF), width: 600, height: 300 });
    const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
    assert.deepEqual(r.findings.filter((f) => f.severity !== "low"), [], show(r.findings));
  });
}

test("a real recolour drawn half a pixel off still gives a non-low finding", async (t) => {
  if (!available) return t.skip("no browser");
  const extra = "body{transform:translate(0.5px,0.5px)}";
  const ref = await capturePage({ url: await page(HALF_CSS.replace("#047857", "#b91c1c").replace("#ecfdf5", "#fef2f2") + extra, HALF), width: 600, height: 300, dom: false });
  const cur = await capturePage({ url: await page(HALF_CSS, HALF), width: 600, height: 300 });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
  assert.ok(r.findings.some((f) => f.severity !== "low"), show(r.findings));
});

// analyzeLayout deferral #8: the analyzer reported only the h1's own share of its offset next to a
// narrower sidebar, and the side-effect pass then demoted that share behind the same sidebar.
test("demoteSideEffects keeps a residual move whose sidebar share is already taken out", () => {
  const style = {} as DomElement["style"];
  const el = (index: number, parent: number, selector: string, x: number, width: number): DomElement => ({
    index,
    parent,
    depth: parent < 0 ? 0 : parent === 0 ? 1 : 2,
    selector,
    tag: selector,
    box: { x, y: 0, width, height: 600 },
    isLeaf: false,
    text: "",
    style,
  });
  const els = [el(0, -1, "div.app", 0, 900), el(1, 0, "aside.s", 0, 220), el(2, 0, "main", 220, 680), el(3, 2, "h1", 244, 600)];
  const size: Finding = {
    key: "size|aside.s|",
    category: "size",
    severity: "medium",
    confidence: "medium",
    basis: "estimated",
    region: { x: 0, y: 0, width: 220, height: 600 },
    element: "aside.s",
    expected: "width ≈ 240px",
    actual: "width 220px",
    suggestion: "Make aside.s about 20px wider.",
  };
  const pos = (suggestion: string): Finding => ({
    key: "position|h1|",
    category: "position",
    severity: "medium",
    confidence: "high",
    basis: "estimated",
    region: { x: 244, y: 0, width: 600, height: 26 },
    element: "h1",
    expected: "top-left ≈ (284, 0)",
    actual: "top-left (244, 0)",
    suggestion,
  });
  const residual = pos(
    "Move h1 20px right within its box: of its 40px offset, 20px come from the width of aside.s (reported separately), the other 20px are its own (check margin, gap, alignment or position).",
  );
  assert.equal(demoteSideEffects([residual, size], els)[0].severity, "medium");
  // A plain move next to the same sidebar is still taken for its side effect.
  assert.equal(demoteSideEffects([pos("Move h1 40px right (check margin, gap, alignment or position)."), size], els)[0].severity, "low");
});

const side = (w: number) => `.app{display:flex;height:600px}.s{width:${w}px;background:#111827;color:#fff;padding:20px}main{flex:1;padding:24px}h1{margin:0;font-size:22px}`;
const sb = `<div class="app"><aside class="s">Acme</aside><main><h1>Overview</h1></main></div>`;
test("the h1's own move next to a narrower sidebar keeps its severity", async (t) => {
  if (!available) return t.skip("no browser");
  const ref = await capturePage({ url: await page(side(240) + "h1{margin-left:20px}", sb), width: 900, height: 700, dom: false });
  const cur = await capturePage({ url: await page(side(220), sb), width: 900, height: 700 });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
  const pos = r.findings.find((f) => f.category === "position" && f.element === "h1");
  assert.ok(pos, show(r.findings));
  assert.notEqual(pos.severity, "low", show(r.findings));
  assert.doesNotMatch(pos.suggestion, /side effect/);
});

// Docs must match the code.
const docRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const doc = (p: string) => readFileSync(join(docRoot, p), "utf8");
test("docs describe the current behaviour: changelog entry, WebP re-encode, launch watchdog, loop rank", async () => {
  assert.match(doc("CHANGELOG.md"), /## \[0\.2\.0\]/);
  // WebP is re-encoded as WebP now; the roadmap no longer asks for it.
  assert.match(doc("src/compare.ts"), /export async function fitWebpQuality/);
  assert.match(doc("README.md"), /re-encoded as WebP/);
  assert.match(doc("docs/ARCHITECTURE.md"), /VP8 frame header/);
  assert.doesNotMatch(doc("docs/ROADMAP.md"), /re-encode the implementation as WebP/);
  // The launch watchdog and its 60 s default.
  assert.match(doc("src/capture.ts"), /LAUNCH_TIMEOUT_MS = 60_000/);
  assert.match(doc("docs/ARCHITECTURE.md"), /60 s watchdog/);
  // Loop rank: high and medium first.
  assert.match(doc("src/history.ts"), /function compareSeverity/);
  assert.match(doc("docs/ARCHITECTURE.md"), /Low findings only break a tie/);
  // Deferred layout items stay on the roadmap.
  assert.match(doc("docs/ROADMAP.md"), /flex-grow/);
  assert.match(doc("docs/ROADMAP.md"), /margin-bottom/);
});
