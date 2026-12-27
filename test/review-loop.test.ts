import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, InputError, launchBrowser } from "../src/capture.js";
import { evaluate, type IterationRecord } from "../src/history.js";
import { normaliseUrl, pageKey, runInspection } from "../src/inspect.js";
import { ensureOutDir } from "../src/report.js";
import { makePng } from "./helpers.js";

// Regression tests for review findings in the capture / loop / history / MCP lane.

let available = false;
let dir = "";
let server: Server | undefined;
let origin = "";
let counter = 0;

const SVG_BLUE = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#0000ff"/></svg>`;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-review-loop-"));
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
  }
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/api") return res.writeHead(200, { "content-type": "application/json" }).end("{}");
    if (path === "/blue.svg") return res.writeHead(200, { "content-type": "image/svg+xml" }).end(SVG_BLUE);
    if (path === "/hang") return; // never answers
    if (path === "/poll") {
      return res
        .writeHead(200, { "content-type": "text/html" })
        .end(`<!doctype html><body style="margin:0"><div id="x" style="width:100px;height:50px;background:#f00"></div><script>setInterval(()=>fetch('/api'),200)</script>`);
    }
    if (path === "/lazy") {
      return res
        .writeHead(200, { "content-type": "text/html" })
        .end(`<!doctype html><body style="margin:0"><div style="height:3000px"></div><img loading="lazy" src="/blue.svg" width="200" height="200" style="display:block"><div style="height:200px"></div>`);
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await closeSharedBrowser();
  server?.closeAllConnections();
  await new Promise((r) => server?.close(r));
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function page(html: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}</style>${html}`);
  return pathToFileURL(file).href;
}

async function pixel(png: Buffer, x: number, y: number): Promise<[number, number, number]> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}

// #15: a page scrolled on load (#anchor) gave viewport pixels with document-coordinate boxes.
test("#15 a page scrolled by an #anchor is captured from the top, with a warning", async (t) => {
  if (!available) return t.skip("no browser");
  const url = await page(`<div style="height:1500px"></div><div id="t" style="margin-left:50px;width:300px;height:100px;background:#f00"></div><div style="height:1500px"></div>`);
  const r = await capturePage({ url: `${url}#t`, width: 800, height: 600 });
  assert.ok(r.warnings.some((w) => /scrolled to/.test(w)), r.warnings.join("\n"));
  const box = r.elements.find((e) => e.selector === "#t")?.box;
  assert.deepEqual(box, { x: 50, y: 1500, width: 300, height: 100 });
  // The screenshot shows the top of the page, so the red box (at y=1500) is not in it.
  assert.deepEqual(await pixel(r.screenshot, 100, 10), [255, 255, 255]);
});

// #16: a page that polls never reached networkidle, and the 30 s wait failed the capture.
test("#16 a polling page is captured after load with a warning instead of failing", { timeout: 60_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const started = Date.now();
  const r = await capturePage({ url: `${origin}/poll`, width: 400, height: 300, timeoutMs: 20_000 });
  assert.ok(Date.now() - started < 15_000);
  assert.ok(r.warnings.some((w) => /did not go idle/.test(w)), r.warnings.join("\n"));
  assert.deepEqual(await pixel(r.screenshot, 10, 10), [255, 0, 0]);
  // waitUntil "load" skips the idle wait and adds no warning.
  const fast = await capturePage({ url: `${origin}/poll`, width: 400, height: 300, waitUntil: "load" });
  assert.equal(fast.warnings.length, 0);
});

test("#16 a load timeout gives a clear message", { timeout: 30_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  await assert.rejects(
    capturePage({ url: `${origin}/hang`, width: 400, height: 300, timeoutMs: 1500 }),
    (err: Error) => /did not finish loading .* within 1500 ms/.test(err.message) && !/\u001b\[/.test(err.message),
  );
});

// #17: the shared browser was closed under a running capture when another browser choice arrived,
// and concurrent first captures each launched a browser.
test("#17 shared browser: concurrent captures and a different browser choice do not break each other", { timeout: 60_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  await closeSharedBrowser();
  const url = await page(`<div style="width:100px;height:100px;background:#00f"></div>`);
  const results = await Promise.all([1, 2, 3].map(() => capturePage({ url, width: 300, height: 200, reuseBrowser: true })));
  assert.equal(results.length, 3);
  let other: "chromium" | "chrome" | "msedge" | undefined;
  for (const c of ["msedge", "chrome", "chromium"] as const) {
    try {
      await (await launchBrowser(c)).close();
      other = c;
      break;
    } catch {
      // try the next one
    }
  }
  if (other) {
    const long = capturePage({ url, width: 300, height: 200, reuseBrowser: true, browser: "auto", waitMs: 2500 });
    await new Promise((r) => setTimeout(r, 800));
    const switched = capturePage({ url, width: 300, height: 200, reuseBrowser: true, browser: other });
    const settled = await Promise.allSettled([long, switched]);
    assert.deepEqual(
      settled.map((s) => s.status),
      ["fulfilled", "fulfilled"],
      settled.map((s) => (s.status === "rejected" ? String(s.reason) : "ok")).join("\n"),
    );
  }
  await closeSharedBrowser();
});

// #18: open shadow roots were not walked.
test("#18 shadow DOM content is in the snapshot with a piercing selector", async (t) => {
  if (!available) return t.skip("no browser");
  const url = await page(`<x-card style="display:block"></x-card><script>
    const r = document.querySelector('x-card').attachShadow({ mode: 'open' });
    r.innerHTML = '<div class="c" style="padding:24px;background:#c8d8ed"><h2>Shadow title</h2><slot></slot></div>';
  </script>`.replace("<x-card style=\"display:block\"></x-card>", `<x-card style="display:block"><p class="light">Slotted</p></x-card>`));
  const r = await capturePage({ url, width: 600, height: 400 });
  const h2 = r.elements.find((e) => e.tag === "h2");
  assert.ok(h2, r.elements.map((e) => e.selector).join("\n"));
  assert.equal(h2.text, "Shadow title");
  assert.match(h2.selector, / >> /);
  const slotted = r.elements.filter((e) => e.text === "Slotted");
  assert.equal(slotted.length, 1, "slotted light-DOM children are walked once");
});

// #19: lazy images far below the fold were blank in full-page captures.
test("#19 loading=lazy images below the fold load in a fullPage capture", { timeout: 60_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const r = await capturePage({ url: `${origin}/lazy`, width: 800, height: 600, fullPage: true, dom: false });
  assert.deepEqual(await pixel(r.screenshot, 100, 3100), [0, 0, 255]);
});

// #20: selectors were not unique (5-part cap, duplicate ids).
test("#20 element selectors are unique for repeated deep markup and duplicate ids", async (t) => {
  if (!available) return t.skip("no browser");
  const cardHtml = `<div class="card"><div class="body"><div class="footer"><button class="btn"><span class="label">Go</span></button></div></div></div>`;
  const grid = `<section class="grid">${cardHtml}${cardHtml}</section>`;
  const url = await page(`${grid}${grid}<div id="dup">a</div><div id="dup">b</div>`);
  const r = await capturePage({ url, width: 800, height: 600 });
  const seen = new Map<string, number>();
  for (const e of r.elements) seen.set(e.selector, (seen.get(e.selector) ?? 0) + 1);
  const dups = [...seen].filter(([, n]) => n > 1).map(([s]) => s);
  assert.deepEqual(dups, []);
  assert.equal(r.elements.filter((e) => e.selector === "#dup").length, 0);
});

// #26: local paths given as url failed with "Invalid URL".
test("#26 local file paths given as url become file:// URLs", async () => {
  const file = join(dir, "local.html");
  await writeFile(file, "<p>x</p>");
  assert.equal(normaliseUrl("local.html", dir), pathToFileURL(file).href);
  assert.equal(normaliseUrl(file, "/elsewhere"), pathToFileURL(file).href);
  assert.equal(normaliseUrl("C:\\site\\page.html", dir), pathToFileURL("C:\\site\\page.html").href);
  assert.equal(normaliseUrl("http://localhost:3000/", dir), "http://localhost:3000/");
  assert.equal(normaliseUrl("localhost:3000", dir), "localhost:3000");
});

// #27: bad input files were runtime errors with a message that did not name the file.
test("#27 an unreadable or undecodable input is an InputError naming the file", async () => {
  const ref = join(dir, "ref27.png");
  const html = join(dir, "page27.html");
  await writeFile(ref, await makePng(50, 50));
  await writeFile(html, "<p>not an image</p>");
  await assert.rejects(
    runInspection({ reference: ref, current: html, outDir: join(dir, "out27"), reset: true }),
    (err: Error) => err instanceof InputError && /Current screenshot .*page27\.html is not a PNG/.test(err.message),
  );
  await assert.rejects(
    runInspection({ reference: join(dir, "nope.png"), current: ref, outDir: join(dir, "out27"), reset: true }),
    (err: Error) => err instanceof InputError && /Reference image .*nope\.png could not be read/.test(err.message),
  );
  await assert.rejects(
    runInspection({ reference: ref, url: "ftp://x/y", outDir: join(dir, "out27") }),
    (err: Error) => err instanceof InputError && /file:\/\/\//.test(err.message),
  );
});

const rec = (iteration: number, high: number, medium: number, low: number, matchRatio: number, keys: string[] = []): IterationRecord => ({
  iteration,
  at: "2026-01-01T00:00:00.000Z",
  matchRatio,
  counts: { high, medium, low },
  score: high * 9 + medium * 3 + low,
  keys,
});

// #22: a regression on the last allowed iteration was reported only as limit-reached.
test("#22 limit-reached says to revert when the last change regressed", () => {
  const p = evaluate([rec(1, 1, 1, 0, 0.97, ["a"]), rec(2, 3, 2, 0, 0.8, ["a", "d", "e"])], 2);
  assert.equal(p.status, "limit-reached");
  assert.equal(p.shouldContinue, false);
  assert.match(p.reason, /revert it before reporting/);
  const fine = evaluate([rec(1, 3, 0, 0, 0.9), rec(2, 2, 0, 0, 0.92)], 2);
  assert.doesNotMatch(fine.reason, /revert/);
});

// #25: a lower score hid a large fall in pixel match.
test("#25 a large pixel-match fall is a regression even when the score dropped", () => {
  const p = evaluate([rec(1, 1, 0, 0, 0.95, ["a"]), rec(2, 0, 2, 0, 0.7, ["b", "c"])], 6);
  assert.equal(p.status, "regressed");
  assert.match(p.reason, /pixel match fell/);
  const small = evaluate([rec(1, 1, 0, 0, 0.95, ["a"]), rec(2, 0, 2, 0, 0.94, ["b", "c"])], 6);
  assert.equal(small.status, "improved");
});

// #23 / #24: masks and threshold were not in the history signature; a new screenshot file
// name or a query string restarted the history.
test("#23 #24 history signature: settings restart it, file names and query strings do not", async () => {
  const ref = join(dir, "ref23.png");
  await writeFile(ref, await makePng(400, 300, [{ x: 50, y: 50, width: 100, height: 100, color: "#ff0000" }]));
  const cur1 = join(dir, "cur23-1.png");
  const cur2 = join(dir, "cur23-2.png");
  const blank = await makePng(400, 300);
  await writeFile(cur1, blank);
  await writeFile(cur2, blank);
  const outDir = join(dir, "out23");
  const run = (o: Partial<Parameters<typeof runInspection>[0]>) => runInspection({ reference: ref, current: cur1, outDir, ...o });
  await run({ reset: true });
  const renamed = await run({ current: cur2 });
  assert.equal(renamed.progress.iteration, 2);
  assert.notEqual(renamed.progress.restarted, true);
  const masked = await run({ masks: [{ x: 0, y: 0, width: 400, height: 300 }] });
  assert.equal(masked.progress.restarted, true);
  assert.equal(masked.progress.iteration, 1);
  const thresh = await run({ masks: [{ x: 0, y: 0, width: 400, height: 300 }], threshold: 1 });
  assert.equal(thresh.progress.restarted, true);

  assert.equal(pageKey("http://localhost:3000/page?v=2#top"), pageKey("http://localhost:3000/page?v=3"));
  assert.equal(pageKey("http://localhost:3000/page/"), pageKey("http://localhost:3000/page"));
  assert.notEqual(pageKey("http://localhost:3000/#/a"), pageKey("http://localhost:3000/#/b"));
  assert.notEqual(pageKey("http://localhost:3000/a"), pageKey("http://localhost:3000/b"));
});

// #32: report folders had no .gitignore.
test("#32 a report folder created by the tool gets a .gitignore; an existing one is left alone", async () => {
  const fresh = join(dir, "fresh-out");
  await ensureOutDir(fresh);
  assert.match(await readFile(join(fresh, ".gitignore"), "utf8"), /^\*$/m);
  const existing = join(dir, "existing-out");
  await mkdir(existing);
  await ensureOutDir(existing);
  assert.equal(existsSync(join(existing, ".gitignore")), false);
});

// #21 / #49: the MCP result carried every finding as pretty JSON.
test("#21 #49 MCP result is compact and capped", { timeout: 60_000 }, async () => {
  const mdir = await mkdtemp(join(tmpdir(), "di-mcp-compact-"));
  const blocks = (color: string) =>
    [0, 1, 2, 3].map((i) => ({ x: 20 + i * 90, y: 20 + (i % 2) * 120, width: 60, height: 60, color }));
  await writeFile(join(mdir, "ref.png"), await makePng(400, 300, blocks("#2563eb")));
  await writeFile(join(mdir, "cur.png"), await makePng(400, 300, blocks("#dc2626")));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/cli.ts", "mcp"],
    env: { ...process.env, DESIGN_INSPECTOR_BASE_DIR: mdir } as Record<string, string>,
  });
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(transport);
  try {
    const res = (await client.callTool({
      name: "compare_screenshots",
      arguments: { reference: "ref.png", current: "cur.png", reset: true, maxFindings: 1 },
    })) as { isError?: boolean; content: { type: string; text?: string }[] };
    assert.notEqual(res.isError, true, JSON.stringify(res.content));
    const jsonText = res.content[1].text ?? "";
    assert.doesNotMatch(jsonText, /\n/, "JSON is not pretty-printed");
    const json = JSON.parse(jsonText) as {
      findings: { id: string; count?: number }[];
      counts: { findings: number; problems: number };
      more?: string;
      progress: { status: string };
    };
    assert.ok(json.counts.findings > 1, jsonText);
    assert.equal(json.findings.length, 1);
    assert.match(json.findings[0].id, /^p[0-9a-z]+$/);
    // Problems not shown are counted and reachable without a new inspection; none are dropped silently.
    if (json.counts.problems > 1) assert.match(json.more ?? "", new RegExp(`^${json.counts.problems - 1} more: get_findings`));
    else assert.equal(json.more, undefined);
    assert.equal(json.progress.status, "first-run");
  } finally {
    await client.close();
    await rm(mdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
