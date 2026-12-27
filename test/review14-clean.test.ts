// Designs that show the very same page but were made in another way: another file format or scale, other
// text smoothing, half a pixel or a row lower, with a scrollbar. None of that is a mistake in the page.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import sharp from "sharp";
import { capturePage, launchBrowser } from "../src/capture.js";
import { runInspection } from "../src/inspect.js";
import type { CompareResult } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
after(() => closeSharedBrowser());

const doc = (css: string, html: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;color:#222;font:16px/24px Arial}${css}</style>${html}`;
type Fixture = { url: string; dir: string; reference: string };
async function inspect(now: string, design: string, size: { width: number; height: number }, make?: (f: Fixture) => Promise<string>, more: { referenceScale?: number; fullPage?: boolean } = {}): Promise<CompareResult> {
  let result: CompareResult | undefined;
  await withFixture(now, design, size, async (f) => {
    result = (await runInspection({ reference: make ? await make(f) : f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true, ...more })).result;
  });
  return result!;
}
const big = (r: CompareResult) => r.findings.filter((f) => f.severity !== "low").map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual}`);

/** The page as another browser start draws it. */
const drawn = (size: { width: number; height: number }, o: { args?: string[]; bars?: boolean }) => async (f: Fixture): Promise<string> => {
  const browser = await launchBrowser("auto", { launch: (x) => chromium.launch({ ...x, args: o.args ?? [], ...(o.bars ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {}) }) });
  try {
    const page = await browser.newPage({ viewport: size });
    await page.goto(f.url);
    const file = join(f.dir, "drawn.png");
    await writeFile(file, await page.screenshot());
    return file;
  } finally {
    await browser.close();
  }
};

const size = { width: 1000, height: 600 };
describe("the same page in a design made in another way", { concurrency: 3, skip: ready ? false : "no browser" }, () => {
  const form = doc(
    "body{background:#f8fafc}form{width:420px;margin:40px auto;padding:28px;background:#fff;border:1px solid #e2e8f0;border-radius:12px}input{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;margin:8px 0}button{width:100%;padding:12px;border:0;border-radius:8px;background:#dc2626;color:#fff;font:600 15px Arial}",
    '<form><h2>Sign in</h2><input value="Maria"><input value="Lisbon"><button>Continue</button><p>New here? Create an account</p></form>',
  );
  for (const format of ["jpeg", "webp"] as const) {
    test(`a ${format} at twice the scale`, async () => {
      const r = await inspect(form, form, size, async (f) => {
        const { screenshot } = await capturePage({ url: f.url, ...size, deviceScaleFactor: 2, dom: false, reuseBrowser: true });
        const file = join(f.dir, `design.${format}`);
        await writeFile(file, await sharp(screenshot).toFormat(format, { quality: 88 }).toBuffer());
        return file;
      }, { referenceScale: 2 });
      assert.deepEqual(big(r), []);
    });
  }

  test("text smoothed in greys and not in colours", async () => {
    const text = ["For years the lamps along the quay went dark after a single winter. We tried thicker glass, then better seals.", "The first test ran for ninety nights. Nobody noticed, which was the point: the light came up softly."];
    const html = doc("main{padding:32px}p{margin:0 0 16px}", `<main>${[...text, ...text, ...text].map((t) => `<p>${t}</p>`).join("")}</main>`);
    assert.deepEqual(big(await inspect(html, html, size, drawn(size, { args: ["--disable-lcd-text"] }))), []);
  });

  test("code blocks half a pixel lower", async () => {
    const css = "main{padding:32px}pre{margin:0 0 20px;background:#f6f8fa;border:1px solid #e1e4e8;border-radius:6px;padding:14px;font:13px/19.5px Consolas,monospace}";
    const html = `<main>${["root", "output", "include"].map((t) => `<pre>export default {\n  ${t}: "./src",\n}</pre>`).join("")}</main>`;
    assert.deepEqual(big(await inspect(doc(css, html), doc(`${css}body{padding-top:.5px}`, html), size)), []);
  });

  test("a list one pixel lower, whose last row is cut by the end of the window", async () => {
    const css = ".r{padding:12px 24px;border-bottom:1px solid #eee}";
    const html = Array.from({ length: 24 }, (_, i) => `<div class="r">Contact ${i + 1}</div>`).join("");
    for (const height of [720, 812]) assert.deepEqual(big(await inspect(doc(css, html), doc(`${css}body{padding-top:1px}`, html), { width: 900, height })), [], `${height}`);
  });

  test("a screenshot with the scrollbar of the page: said once, and the content next to it still compared", async () => {
    const html = doc("main{padding:32px;max-width:700px}p{margin:0 0 16px}", `<main>${Array.from({ length: 30 }, (_, i) => `<p>Trip ${i + 1} leaves in the morning</p>`).join("")}</main>`);
    const r = await inspect(html, html, size, drawn(size, { bars: true }));
    assert.deepEqual(big(r), []);
    assert.match(r.warnings.join(" "), /scrollbar/i);
  });
});
