import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { capLossyConfidence, compareImages, LOSSY_SMALL_DELTA_PX, loadImage } from "../src/compare.js";
import type { Finding } from "../src/types.js";

// Follow-ups to review round 3: deferred items that were small enough to do afterwards.

const finding = (over: Partial<Finding>): Finding => ({
  key: "k",
  category: "spacing",
  severity: "medium",
  confidence: "high",
  basis: "estimated",
  expected: "padding top ≈ 24px, left ≈ 24px",
  actual: "padding top 20px, left 20px",
  suggestion: "",
  ...over,
});

test("capLossyConfidence lowers confidence of small estimated geometry deltas only", () => {
  assert.equal(LOSSY_SMALL_DELTA_PX, 6);
  // 4px padding delta: low confidence, severity kept.
  const small = capLossyConfidence(finding({}));
  assert.equal(small.confidence, "low");
  assert.equal(small.severity, "medium");
  // 12px: unchanged.
  assert.equal(capLossyConfidence(finding({ actual: "padding top 12px, left 12px" })).confidence, "high");
  // Position: the largest of the x and y deltas counts.
  const pos = { category: "position" as const, expected: "top-left ≈ (40, 66)", actual: "top-left (40, 60)" };
  assert.equal(capLossyConfidence(finding(pos)).confidence, "low");
  assert.equal(capLossyConfidence(finding({ ...pos, expected: "top-left ≈ (40, 67)" })).confidence, "high");
  // Radius.
  const radius = { category: "border-radius" as const, expected: "border-radius ≈ 10px", actual: "border-radius 6px" };
  assert.equal(capLossyConfidence(finding(radius)).confidence, "low");
  // Other categories, measured findings and numbers that do not pair up are left alone.
  assert.equal(capLossyConfidence(finding({ category: "color" })).confidence, "high");
  assert.equal(capLossyConfidence(finding({ basis: "measured" })).confidence, "high");
  const unpaired = finding({ expected: "4px more space before li.row", actual: "top-left (10, 200)" });
  assert.equal(capLossyConfidence(unpaired).confidence, "high");
  const elliptic = finding({ ...radius, actual: "border-radius 6px 4px" });
  assert.equal(capLossyConfidence(elliptic).confidence, "high");
  // The input is not mutated.
  const f = finding({});
  capLossyConfidence(f);
  assert.equal(f.confidence, "high");
});

let available = false;
let dir = "";
before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = await mkdtemp(join(tmpdir(), "di-review3-followup-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

test("a small padding change against a lossy reference is reported with low confidence", async (t) => {
  if (!available) return t.skip("no browser");
  const html = async (name: string, pad: number) => {
    const file = join(dir, `${name}.html`);
    await writeFile(
      file,
      `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#e2e8f0;font-family:Arial,sans-serif}` +
        `.card{position:absolute;left:40px;top:40px;width:320px;padding:${pad}px;background:#fff;font-size:16px}</style>` +
        `<div class="card">Card body text</div>`,
    );
    return pathToFileURL(file).href;
  };
  const size = { width: 480, height: 240 };
  const ref = await capturePage({ url: await html("ref", 24), ...size, dom: false });
  const cur = await capturePage({ url: await html("cur", 20), ...size });
  const curImg = await loadImage(cur.screenshot);
  const spacing = async (bytes: Buffer) =>
    (await compareImages(await loadImage(bytes), curImg, { elements: cur.elements })).findings.filter(
      (f) => f.category === "spacing" || f.category === "position",
    );
  const png = await spacing(ref.screenshot);
  assert.ok(png.length > 0, "the PNG reference finds the padding change");
  assert.ok(png.some((f) => f.confidence !== "low"), JSON.stringify(png));
  const jpg = await spacing(await sharp(ref.screenshot).jpeg({ quality: 85, chromaSubsampling: "4:4:4" }).toBuffer());
  assert.ok(jpg.length > 0, "the JPEG reference still reports it");
  assert.ok(jpg.every((f) => f.confidence === "low"), JSON.stringify(jpg));
  // Severity is not lowered, so the loop keeps the finding.
  assert.ok(jpg.some((f) => f.severity !== "low"), JSON.stringify(jpg));
});
