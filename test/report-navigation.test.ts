import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser } from "../src/capture.js";
import { buildHtml } from "../src/report.js";
import type { CompareResult, Finding } from "../src/types.js";

function report() {
  const size = { width: 900, height: 460 };
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");
  const button: Finding = {
    key: "button-color", category: "color", severity: "high", confidence: "medium", basis: "estimated",
    element: "button", property: "background-color", region: { x: 180, y: 240, width: 145, height: 48 },
    expected: "teal", actual: "red", suggestion: "Check the button background.",
  };
  const section: Finding = {
    ...button, key: "card-radius", element: "section", property: "border-radius", category: "border-radius",
    severity: "medium", region: { x: 120, y: 144, width: 660, height: 200 },
  };
  const result: CompareResult = {
    canvas: size, referenceSize: size, currentSize: size, diffPixels: 100, totalPixels: size.width * size.height,
    matchRatio: 0.9998, regions: [], findings: [button, section, { ...section, key: "same-origin", category: "spacing", property: "padding" }],
    domAnalysis: true, warnings: [], referencePng: png, currentPng: png, diffPng: png,
  };
  return buildHtml(result, { referenceName: "target.png", currentSource: "demo.html", threshold: 0.1, generatedAt: "test" });
}

test("offline report keeps nested markers clickable and provides a fallback for coincident regions", async (t) => {
  const browser = await launchBrowser().catch((err) => {
    if (process.env.CI && process.env.CI !== "false") throw err;
    t.skip("No local browser");
  });
  if (!browser) return;
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent(report());
    for (const width of [320, 1280, 280]) {
      await page.setViewportSize({ width, height: 780 });
      const marker = page.locator('a.box[href="#f1"] span');
      await marker.scrollIntoViewIfNeeded();
      const bounds = await marker.boundingBox();
      assert.ok(bounds);
      // A real pointer hit. Dispatching a synthetic click to the link hides occlusion.
      await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      assert.equal(await page.evaluate(() => location.hash), "#f1", `marker intercepted at ${width}px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.locator('.box[href="#f3"]').focus();
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => location.hash), "#f3");
    }
    assert.equal(await page.getByRole("link", { name: /Finding 1.*background colour/i }).count(), 1);
    await page.locator(".jump summary").click();
    for (const n of [2, 3]) {
      await page.locator(`.jump a[href="#f${n}"]`).click();
      assert.equal(await page.evaluate(() => location.hash), `#f${n}`);
    }
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      const colors = await page.locator(".sev,.box span").evaluateAll(els => els.map(el => {
        const style = getComputedStyle(el);
        return [style.color, style.backgroundColor];
      }));
      const contrasts = colors.map(([text, background]) => {
        const fg = luminance(text), bg = luminance(background);
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      });
      assert.equal(contrasts.length, 6);
      assert.ok(contrasts.every(c => c >= 4.5), contrasts.join(", "));
    }
  } finally {
    await browser.close();
  }
});

function luminance(rgb: string) {
  const values = rgb.match(/\d+/g)!.slice(0, 3).map(Number).map(n => n / 255)
    .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
}
