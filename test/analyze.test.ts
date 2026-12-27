import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { before, test } from "node:test";
import { capturePage, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage, type RawImage } from "../src/compare.js";
import type { CompareResult, Rect } from "../src/types.js";

// Each variant of test/fixtures/page.html has exactly one deliberate mistake.
const base = pathToFileURL(resolve("test/fixtures/page.html")).href;
const size = { width: 640, height: 400 };
let available = false;
let reference: RawImage;

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip half the suite.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  reference = await loadImage((await capturePage({ url: base, ...size, dom: false })).screenshot);
});

async function inspect(variant: string, masks: Rect[] = []): Promise<CompareResult> {
  const cur = await capturePage({ url: `${base}?v=${variant}`, ...size });
  return compareImages(reference, await loadImage(cur.screenshot), { elements: cur.elements, masks });
}

const important = (r: CompareResult) => r.findings.filter((f) => f.severity !== "low");

test("unchanged page: no findings (false-positive check)", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await inspect("ref");
  assert.equal(r.findings.length, 0);
  assert.equal(r.domAnalysis, true);
});

test("font size change is reported on the heading with the reference size", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await inspect("font"));
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].category, "typography");
  assert.equal(f[0].element, "h1");
  assert.match(f[0].expected, /font-size ≈ 2[123]px/);
  assert.equal(f[0].basis, "estimated");
});

test("text colour change is reported on the paragraph", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await inspect("textcolor"));
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].category, "color");
  assert.equal(f[0].element, "p");
  assert.equal(f[0].property, "color");
  // Reference colour is #374151: the estimate must be close.
  const hex = /#([0-9a-f]{6})/.exec(f[0].expected)![1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  assert.ok(Math.hypot(r - 0x37, g - 0x41, b - 0x51) < 30, f[0].expected);
});

test("moved container is reported once, with the right shift", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await inspect("move"));
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].category, "position");
  assert.equal(f[0].element, "section.panel");
  assert.match(f[0].suggestion, /24px left/);
});

test("hidden element is reported as missing, not as padding", async (t) => {
  if (!available) return t.skip("no browser");
  const f = important(await inspect("missing"));
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].category, "missing-element");
  assert.equal(f[0].element, "section.panel");
  assert.match(f[0].expected, /below/);
});

test("masked dynamic content produces no findings", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await inspect("dynamic", [{ x: 400, y: 70, width: 240, height: 30 }]);
  assert.equal(r.findings.length, 0);
});

test("example card: padding, button colour and radius are found", async (t) => {
  if (!available) return t.skip("no browser");
  const url = (n: string) => pathToFileURL(resolve("examples/basic", n)).href;
  const opts = { width: 800, height: 500 };
  const ref = await loadImage((await capturePage({ url: url("reference.html"), ...opts, dom: false })).screenshot);
  const cur = await capturePage({ url: url("current.html"), ...opts });
  const r = await compareImages(ref, await loadImage(cur.screenshot), { elements: cur.elements });
  const spacing = r.findings.find((f) => f.category === "spacing");
  assert.ok(spacing && spacing.element === "div.card", JSON.stringify(r.findings));
  assert.match(spacing.expected, /top ≈ 2[3-5]px/);
  const color = r.findings.find((f) => f.category === "color" && f.element === "button");
  assert.ok(color, "button colour");
  assert.match(color.expected, /#2563eb/);
  const radius = r.findings.find((f) => f.category === "border-radius");
  assert.ok(radius && /≈ (9|1[0-5])px/.test(radius.expected), radius?.expected);
});
