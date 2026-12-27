// Font weight versus font size. Bolder text is wider too, so a weight change can match the
// reference best at a slightly larger size; the analyser must call it a weight change, and a real
// size change must stay a size change. Own fixtures, not the benchmark's held-out pages.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";

const made: string[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function browserAvailable(): Promise<boolean> {
  try {
    await (await launchBrowser()).close();
    return true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return false;
  }
}

const page = (css: string) =>
  `<!doctype html><style>body{margin:0;background:#fff;font:16px Arial;color:#111827}` +
  `h2{position:absolute;left:24px;top:24px;margin:0;font-size:22px;font-weight:700}` +
  `p{position:absolute;left:24px;top:80px;margin:0}${css}</style>` +
  `<h2>Quarterly revenue summary</h2><p>Body text that does not change.</p>`;

async function findingsFor(css: string) {
  const dir = await mkdtemp(join(tmpdir(), "di-weight-"));
  made.push(dir);
  await writeFile(join(dir, "ref.html"), page(""));
  await writeFile(join(dir, "cur.html"), page(css));
  const opts = { width: 480, height: 140, reuseBrowser: true } as const;
  const ref = await capturePage({ url: pathToFileURL(join(dir, "ref.html")).href, ...opts, dom: false });
  const cur = await capturePage({ url: pathToFileURL(join(dir, "cur.html")).href, ...opts });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
  return r.findings.filter((f) => f.element?.includes("h2") && f.severity !== "low");
}

test("a lighter heading is reported as font-weight, not font-size", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const fs = await findingsFor("h2{font-weight:400}");
  const props = fs.map((f) => `${f.category}/${f.property ?? "-"}`);
  assert.ok(fs.some((f) => f.property === "font-weight" && /heavier/.test(f.expected)), props.join(", "));
  assert.ok(!fs.some((f) => f.property === "font-size"), `no font-size finding: ${props.join(", ")}`);
});

test("a pill button with smaller text is reported as font-size, not as a lighter weight", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  // The button box also holds padding and rounded-off corners; only its glyphs may be compared.
  const css =
    "h2{display:none}p{display:none}" +
    "a.pill{position:absolute;left:24px;top:30px;padding:10px 22px;border-radius:999px;background:#2563eb;color:#fff;font:600 16px Arial;text-decoration:none}";
  const dir = await mkdtemp(join(tmpdir(), "di-weight-pill-"));
  made.push(dir);
  const html = (extra: string) => page(css + extra).replace("</style>", "</style><a class=\"pill\" href=\"#\">Start free trial</a>");
  // The design's text is smaller (scale below 1): extra page-side ink from the corners used to
  // read as "lighter in the design".
  await writeFile(join(dir, "ref.html"), html("a.pill{font-size:14.5px}"));
  await writeFile(join(dir, "cur.html"), html(""));
  const opts = { width: 480, height: 140, reuseBrowser: true } as const;
  const ref = await capturePage({ url: pathToFileURL(join(dir, "ref.html")).href, ...opts, dom: false });
  const cur = await capturePage({ url: pathToFileURL(join(dir, "cur.html")).href, ...opts });
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
  const onPill = r.findings.filter((f) => f.element?.includes("pill") && f.severity !== "low");
  const props = onPill.map((f) => `${f.category}/${f.property ?? "-"}`);
  assert.ok(!onPill.some((f) => f.property === "font-weight"), `no font-weight finding: ${props.join(", ")}`);
});

test("a smaller heading at the same weight is still reported as font-size", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const fs = await findingsFor("h2{font-size:20px}");
  const props = fs.map((f) => `${f.category}/${f.property ?? "-"}`);
  assert.ok(fs.some((f) => f.property === "font-size"), props.join(", "));
  assert.ok(!fs.some((f) => f.property === "font-weight"), `no font-weight finding: ${props.join(", ")}`);
});
