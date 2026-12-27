// Full-page and very tall captures. Local 127.0.0.1 server only.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser, screenshotForCapture, type CaptureOptions } from "../src/capture.js";
import { runInspection } from "../src/inspect.js";
import { makePng } from "./helpers.js";

let available = false;
let dir = "";
let origin = "";

const reveal = (observer: string) =>
  `<style>.rv{opacity:0;height:500px;transition:opacity .4s}.rv.in{opacity:1}</style>` +
  ["#eeeeff", "#ffdddd", "#ddddff", "#ffffdd"].map((c) => `<section class="rv" style="background:${c}"><h2 style="margin:0">Section</h2></section>`).join("") +
  // A back-to-top button also shows only after scrolling: that one is normal.
  `<button id="up" style="position:fixed;right:0;bottom:0;width:120px;height:120px;opacity:0">up</button>` +
  `<script>onscroll = () => { up.style.opacity = scrollY > 100 ? 1 : 0 };const io = new IntersectionObserver((es) => es.forEach((e) => { ${observer} }));` +
  `document.querySelectorAll('.rv').forEach((e) => io.observe(e))</script>`;
const image = (attributes: string) => `<img width="200" height="200" style="display:block" ${attributes}>`;
const SPACER = '<div style="height:5000px"></div>';
const header = (position: string) =>
  `<header id="top" style="position:${position};top:0;left:0;width:100%;height:40px;background:#0000ff"></header><div style="height:900px"></div><h2 id="pricing">Pricing</h2><div style="height:1500px"></div>`;

/** Bands of 400 px, each its own colour, so a misplaced row can be recognised. */
const TALL = 20_000;
const bandColor = (i: number) => `#${((i + 1) * 4).toString(16).padStart(2, "0")}8040`;
const BANDS = Array.from({ length: TALL / 400 }, (_, i) => ({ x: 0, y: i * 400, width: 400, height: 400, color: bandColor(i) }));

const PAGES: Record<string, string> = {
  "/once": reveal("if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) }"),
  "/toggle": reveal("e.target.classList.toggle('in', e.isIntersecting)"),
  "/datasrc": `${SPACER}${image('id="pic" data-src="/red.svg"')}<script>new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) pic.src = pic.dataset.src })).observe(pic)</script>`,
  "/databg": `${SPACER}<div id="bg" style="width:200px;height:200px"></div><script>new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) bg.style.backgroundImage = 'url(/slow.svg)' })).observe(bg)</script>`,
  "/shadow": `${SPACER}<x-a></x-a><script>customElements.define('x-a', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '${image('loading="lazy" src="/red.svg"')}' } })</script>`,
  "/fixed": header("fixed"),
  "/sticky": header("sticky"),
  "/wide": `<div style="display:flex">${BANDS.map((b) => `<div style="flex:0 0 400px;height:200px;background:${b.color}"></div>`).join("")}</div>`,
  "/bands": BANDS.map((b) => `<div style="height:${b.height}px;background:${b.color}"></div>`).join(""),
};
const RED = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="red"/></svg>';
const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  const svg = () => res.writeHead(200, { "content-type": "image/svg+xml" }).end(RED);
  if (path === "/red.svg") return svg();
  if (path === "/slow.svg") return void setTimeout(svg, 400);
  if (!PAGES[path]) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">${PAGES[path]}</body>`);
});

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-fix-fullpage-"));
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
  }
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await closeSharedBrowser();
  server.closeAllConnections();
  server.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const capture = (path: string, extra: Partial<CaptureOptions> = {}) =>
  capturePage({ url: origin + path, width: 900, height: 700, fullPage: true, reuseBrowser: true, ...extra });
async function pixel(png: Buffer, x: number, y: number): Promise<string> {
  const data = await sharp(png).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  return `#${data.toString("hex")}`;
}

test("a capture taller than Chromium's 16384 px limit shows the right content all the way down", { timeout: 180_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  for (const size of [{ height: 700, fullPage: true }, { height: TALL, fullPage: false }]) {
    const r = await capture("/bands", { width: 400, ...size });
    const meta = await sharp(r.screenshot).metadata();
    assert.deepEqual([meta.width, meta.height], [400, TALL]);
    for (const y of [200, 7_999, 8_000, 16_300, 16_383, 16_384, 16_500, 18_000, 19_800]) {
      assert.equal(await pixel(r.screenshot, 200, y), bandColor(Math.floor(y / 400)), `y=${y}`);
    }
  }
  // The limit is the same for the width.
  const wide = await capture("/wide", { width: TALL, height: 200, fullPage: false });
  for (const x of [200, 16_300, 16_500, 19_800]) assert.equal(await pixel(wide.screenshot, x, 100), bandColor(Math.floor(x / 400)), `x=${x}`);
  // The same page as the reference: nothing to report.
  const reference = join(dir, "bands.png");
  await writeFile(reference, await makePng(400, TALL, BANDS));
  const { result } = await runInspection({ reference, url: `${origin}/bands`, width: 400, height: 700, fullPage: true, outDir: join(dir, "out"), reset: true, reuseBrowser: true });
  assert.deepEqual(result.findings, []);
});

test("only a shot over the limit is retaken; one over the pixel limit is left for the usual refusal", async () => {
  /** Only the header matters here: signature, IHDR, width and height. */
  const head = (width: number, height: number) => {
    const b = Buffer.alloc(33);
    Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b);
    b.writeUInt32BE(width, 16);
    b.writeUInt32BE(height, 20);
    return b;
  };
  for (const png of [head(400, 16_384), head(10_000, 20_000)]) {
    let calls = 0;
    const page = { screenshot: async () => (calls++, png), isClosed: () => false, waitForTimeout: async () => {} };
    assert.equal(await screenshotForCapture(page, true, []), png);
    assert.equal(calls, 1);
  }
});

test("a fullPage capture shows sections and images that wait for the reader to scroll", { timeout: 180_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const once = await capture("/once");
  assert.deepEqual([await pixel(once.screenshot, 700, 1250), await pixel(once.screenshot, 700, 1750)], ["#ddddff", "#ffffdd"]);
  assert.equal(once.elements.filter((e) => e.tag === "section").length, 4);
  assert.deepEqual(once.warnings, []);
  for (const path of ["/datasrc", "/databg", "/shadow"]) {
    const r = await capture(path);
    assert.equal(await pixel(r.screenshot, 100, 5100), "#ff0000", path);
    assert.deepEqual(r.warnings, [], path);
  }
});

test("sections that hide again when they leave the screen are named in a warning", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const r = await capture("/toggle");
  // The two sections below the first screen, not the fixed back-to-top button.
  assert.ok(r.warnings.some((w) => /^Parts of the page [(]2[)] show only while they are on screen/.test(w)), r.warnings.join("\n"));
});

test("a fullPage capture of a scrolled page draws fixed and sticky headers at the top", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  for (const path of ["/fixed", "/sticky"]) {
    const plain = await capture(path);
    const anchored = await capture(`${path}#pricing`);
    assert.equal(anchored.elements.find((e) => e.selector === "#top")?.box.y, 0, path);
    assert.deepEqual(await sharp(anchored.screenshot).raw().toBuffer(), await sharp(plain.screenshot).raw().toBuffer(), path);
    assert.ok(anchored.warnings.some((w) => /scrolled to/.test(w) && !/Use fullPage/.test(w)), anchored.warnings.join("\n"));
  }
});
