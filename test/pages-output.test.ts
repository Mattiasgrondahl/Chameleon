import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import sharp from "sharp";
import { InputError } from "../src/capture.js";
import { saveEvidence, sideBySide } from "../src/checks/evidence.js";
import { resultPage } from "../src/checks/result-page.js";
import { buildHtml, ensureOutDir } from "../src/report.js";
import type { CompareResult } from "../src/types.js";

const dir = () => mkdtemp(join(tmpdir(), "di-pages-"));
const png = () => sharp({ create: { width: 200, height: 100, channels: 4, background: "#fff" } }).png().toBuffer();

test("a result page links the full report and says what each picture shows", async () => {
  const out = await dir();
  try {
    const id = await saveEvidence(out, "why-map", await png());
    const html = await resultPage(out, {
      title: "t", verdict: "fail", headline: "h", evidence: [id], notes: [], details: {}, rows: [],
      lead: ["The full comparison is in demo/report.html.", "Not ours: x/check/report.html <b>"],
    });
    assert.match(html, /in <a href="demo\/report\.html">demo\/report\.html<\/a>\./);
    assert.ok(html.includes("x/check/report.html &lt;b&gt;"));
    assert.match(html, /<figcaption>What could affect the part/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("a report named from the user's folder and the playground are links, and part pictures say what they show", async () => {
  const out = await dir();
  try {
    const id = await saveEvidence(out, "part-1", await png());
    const playground = fileURLToPath(new URL("../examples/playground/index.html", import.meta.url)).replace(/\\/g, "/");
    const named = `${basename(out)}/demo/report.html`;
    const html = await resultPage(out, {
      title: "t", verdict: "fail", headline: "h", evidence: [id], notes: [], details: {},
      lead: [`The full comparison is in ${named}.`, `Change the page yourself: open ${playground}`, "open C:/other/index.html"],
      rows: [{ verdict: "fail", text: `All of them are in ${out.replace(/\\/g, "/")}/check/report.html.` }],
    });
    assert.ok(html.includes(`in <a href="demo/report.html">${named}</a>.`));
    assert.match(html, /are in <a href="check\/report\.html">[^<]+\/check\/report\.html<\/a>\./);
    assert.match(html, /open <a href="file:[^"]+\/playground\/index\.html">/);
    assert.ok(html.includes("<p>open C:/other/index.html</p>"));
    assert.match(html, /alt="The part where a check failed, marked"/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("the label of a mark does not cover the marked part", async () => {
  const image = { width: 300, height: 200, data: Buffer.alloc(300 * 200 * 4, 255) };
  const marks = [{ box: { x: 40, y: 60, width: 100, height: 30 }, label: "MMMMMMMM" }];
  const whole = { x: 0, y: 0, width: 300, height: 200 };
  const picture = await sideBySide([{ label: "a", image, marks }], whole, 0);
  const meta = await sharp(picture).metadata();
  const zoom = meta.width! / 300;
  // Inside the 2 px outline everything must stay as white as the page was.
  const inside = await sharp(picture).extract({ left: 40 * zoom + 3, top: 26 + 60 * zoom + 3, width: 100 * zoom - 6, height: 30 * zoom - 6 }).removeAlpha().raw().toBuffer();
  assert.ok(inside.every((v) => v > 250));
});

test("report.html prints its pictures and shows a local page by name", () => {
  const size = { width: 1, height: 1 };
  const buf = Buffer.from("x");
  const result: CompareResult = {
    canvas: size, referenceSize: size, currentSize: size, diffPixels: 0, totalPixels: 1, matchRatio: 1,
    regions: [], findings: [], domAnalysis: true, warnings: [], referencePng: buf, currentPng: buf, diffPng: buf,
  };
  const html = buildHtml(result, { referenceName: "a.png", currentSource: "file:///C:/Users/someone/my%20page.html", threshold: 0.1, generatedAt: "2026-12-24T23:50:11.123Z" });
  assert.match(html, /print-color-adjust:exact/);
  assert.ok(html.includes("Implementation: my page.html · 2026-12-24 23:50 UTC"));
  assert.ok(!html.includes("someone"));
});

test("an --out that is a file is bad input", async () => {
  const out = await dir();
  try {
    await writeFile(join(out, "f"), "keep");
    for (const bad of [join(out, "f"), join(out, "f", "sub")]) {
      await assert.rejects(ensureOutDir(bad), (e) => e instanceof InputError && /is a file/.test(e.message));
    }
    assert.equal(await readFile(join(out, "f"), "utf8"), "keep");
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
