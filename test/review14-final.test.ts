// What the last review of this round found: a cause or a tolerance must not hide a mistake that is there.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import sharp from "sharp";
import { capturePage } from "../src/capture.js";
import { compactDebug } from "../src/checks/debug.js";
import { runInspection } from "../src/inspect.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

type InspectResult = Awaited<ReturnType<typeof runInspection>>;
const ready = await browserAvailable();
after(() => closeSharedBrowser());

const BASE = "*{box-sizing:border-box}body{margin:0;background:#fff;color:#222;font:16px/24px Arial}h1,h2,h3,p,ul{margin:0;padding:0}li{list-style:none}";
const size = { width: 800, height: 600 };
/** `now` is the page and `then` the design; `make` turns the design's page into another picture of it. */
async function inspect(css: string, html: string, o: { now?: string; then?: string; nowHtml?: string; make?: (url: string, dir: string) => Promise<string>; scale?: number }): Promise<InspectResult> {
  const page = (more: string, body: string) => `<!doctype html><meta charset="utf-8"><style>${BASE}${css}${more}</style>${body}`;
  let r: InspectResult | undefined;
  await withFixture(page(o.now ?? "", o.nowHtml ?? html), page(o.then ?? "", html), size, async (f) => {
    let reference = f.reference;
    if (o.make) {
      const design = join(f.dir, "design-page.html");
      await writeFile(design, page(o.then ?? "", html));
      reference = await o.make(new URL("design-page.html", f.url).href, f.dir);
    }
    r = await runInspection({ reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true, ...(o.scale ? { referenceScale: o.scale } : {}) });
  });
  return r!;
}
const big = (r: InspectResult) => r.result.findings.filter((f) => f.severity !== "low");
const said = (r: InspectResult) => r.result.findings.map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual}`).join("\n");

describe("a tolerance does not hide a mistake", { concurrency: 4, skip: ready ? false : "no browser" }, () => {
  test("an icon in another colour of the same brightness, beside text", async () => {
    const svg = (c: string) => `<main style="padding:40px"><p>Boats <svg width="60" height="60" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${c}"/></svg> and crew</p></main>`;
    const r = await inspect("", svg("#777777"), { nowHtml: svg("#2d7dff") });
    assert.ok(big(r).length > 0, said(r));
  });
  test("a line at the very top of the page that is not there", async () => {
    const r = await inspect("header{border-top:1px solid transparent;padding:20px}", "<header>Harbour</header>", { then: "header{border-top-color:#d00}" });
    assert.ok(big(r).length > 0, said(r));
  });
  test("other words in a WebP at twice the scale", async () => {
    const html = (t: string) => `<header style="height:60px;background:#246;color:#fff;padding:18px">Shop</header><main style="padding:24px"><h1>${t}</h1><p>Some text about nothing at all.</p></main>`;
    const make = async (url: string, dir: string) => {
      const { screenshot } = await capturePage({ url, ...size, deviceScaleFactor: 2, dom: false, reuseBrowser: true });
      const file = join(dir, "design.webp");
      await writeFile(file, await sharp(screenshot).webp({ quality: 80, smartSubsample: true, preset: "text" }).toBuffer());
      return file;
    };
    const wrong = await inspect("", html("Welcome back"), { nowHtml: html("Thanks a lot!"), make, scale: 2 });
    assert.ok(big(wrong).some((f) => f.element?.includes("h1")), said(wrong));
    const right = await inspect("", html("Welcome back"), { make, scale: 2 });
    assert.deepEqual(big(right), [], said(right));
  });
});

describe("a cause does not hide a mistake", { concurrency: 4, skip: ready ? false : "no browser" }, () => {
  test("rows 3px too close put the last one 27px off: that stays a big problem", async () => {
    const html = `<ul>${Array.from({ length: 10 }, (_, i) => `<li>Boat number ${i + 1}</li>`).join("")}</ul>`;
    const r = await inspect("ul{display:grid;gap:15px;padding:20px}", html, { now: "ul{gap:12px}" });
    assert.ok(big(r).length > 0, said(r));
    assert.notEqual(r.progress.status, "target-reached");
  });
  test("every row of a table higher by the same: the rows are named, not one cell", async () => {
    const html = `<table>${["Bergen", "Malmo", "Turku", "Riga", "Gdansk"].map((t) => `<tr><td>${t}</td><td>Harbour</td><td>Open</td></tr>`).join("")}</table>`;
    const r = await inspect("table{border-collapse:collapse;width:700px;margin:20px}td{padding:6px 10px;border-bottom:1px solid #ddd}", html, { then: "td{padding:12px 10px}" });
    assert.equal(big(r)[0]?.property, "row-spacing", said(r));
    assert.match(big(r)[0].expected, /12px taller/, said(r));
  });
  const cards = `<div class="g">${["Trips", "Crew", "Boats"].map((t) => `<section><h3>${t}</h3><p>Two hundred people</p></section>`).join("")}</div>`;
  const CARDS = "body{background:#f4f6f9}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;padding:24px}section{background:#fff;border:1px solid #cdd4de;border-radius:8px;padding:16px}h3{margin:0 0 6px;font-size:18px}";
  test("a wrong gap and a wrong heading size: both stay", async () => {
    const r = await inspect(CARDS, cards, { now: ".g{gap:32px}h3{font-size:22px}" });
    assert.ok(big(r).some((f) => f.property === "gap"), said(r));
    assert.ok(big(r).some((f) => f.property === "font-size"), said(r));
  });
  test("a wrong gap in a grid with two rows is said once", async () => {
    const r = await inspect(CARDS, cards, { then: ".g{grid-template-columns:1fr 2fr}", now: ".g{grid-template-columns:1fr 2fr;gap:32px}" });
    assert.equal(big(r).filter((f) => f.property === "gap").length, 1, said(r));
  });
  test("a section whose list has margins of its own: its padding, not a height", async () => {
    const part = (t: string) => `<section><h2>${t}</h2><ul><li>First of them</li><li>Second of them</li></ul></section>`;
    const r = await inspect("section{padding:24px 32px}li{margin-bottom:8px}", part("Boats") + part("Crew"), { then: "section:first-child{padding-bottom:44px}" });
    assert.ok(big(r).length > 0 && big(r).every((f) => f.property !== "height"), said(r));
    assert.equal(big(r)[0].property, "padding", said(r));
  });
});

test("a change that was never tried is not listed as rejected", () => {
  const trial = (css: string, verdict: string) => ({ change: { selectors: ["main"], css }, verdict, guards: [] });
  const out = compactDebug({ observations: [], trials: [trial("gap: 8px", "rejected"), trial("gap: 9px", "not-run")], remaining: [], explained: [], notes: [], evidence: [], next: "" } as unknown as Parameters<typeof compactDebug>[0]) as { rejected?: { css: string }[]; untried?: { css: string }[] };
  assert.deepEqual(out.rejected?.map((t) => t.css), ["gap: 8px"]);
  assert.deepEqual(out.untried?.map((t) => t.css), ["gap: 9px"]);
});
