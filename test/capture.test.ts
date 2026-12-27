import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { assertSupportedUrl, captureScreenshot, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";

test("assertSupportedUrl accepts http, https and file", () => {
  assert.equal(assertSupportedUrl("http://localhost:3000/").protocol, "http:");
  assert.equal(assertSupportedUrl("https://example.com").protocol, "https:");
  assert.equal(assertSupportedUrl("file:///tmp/a.html").protocol, "file:");
});

test("assertSupportedUrl rejects other protocols and garbage", () => {
  assert.throws(() => assertSupportedUrl("javascript:alert(1)"), /Unsupported URL protocol/);
  assert.throws(() => assertSupportedUrl("ftp://example.com"), /Unsupported URL protocol/);
  assert.throws(() => assertSupportedUrl("not a url"), /Invalid URL/);
});

async function browserAvailable(): Promise<boolean> {
  try {
    await (await launchBrowser()).close();
    return true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip the test.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return false;
  }
}

const fileUrl = (name: string) =>
  pathToFileURL(resolve("examples/basic", name)).href;

test("end to end: the example's deliberate mistakes are found", async (t) => {
  if (!(await browserAvailable())) {
    t.skip("No browser. Run: npx playwright@1.66.0 install chromium --no-shell");
    return;
  }
  const opts = { width: 800, height: 500 };
  const reference = await loadImage(await captureScreenshot({ url: fileUrl("reference.html"), ...opts }));
  const same = await loadImage(await captureScreenshot({ url: fileUrl("reference.html"), ...opts }));
  const current = await loadImage(await captureScreenshot({ url: fileUrl("current.html"), ...opts }));

  const identical = await compareImages(reference, same);
  assert.equal(identical.diffPixels, 0, "two captures of the same page must be pixel-identical");

  const result = await compareImages(reference, current);
  assert.ok(result.regions.length >= 1);
  assert.ok(result.matchRatio < 1);
  assert.ok(result.matchRatio > 0.9, "most of the page is unchanged");
  // Element-level checks for this example live in analyze.test.ts.
});
