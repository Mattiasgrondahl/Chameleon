// "Why" after a history that names no failure and after a colour that differs from a design, and a change
// preview that must stay silent about words with room between them and must keep a phone width.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, test } from "node:test";
import { capturePage, closeSharedBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";

const store = (process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-why16-store-")));
const dirs: string[] = [store];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

const html = (css: string, body: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/20px sans-serif}${css}</style>${body}`;
const change = (selector: string, property: string, value: string) => ({ selector, property, value });
const T = { timeout: 300_000 };

async function project(page: string, part?: Record<string, unknown>): Promise<CheckContext> {
  const dir = await mkdtemp(join(tmpdir(), "di-why16-"));
  dirs.push(dir);
  await writeFile(join(dir, "page.html"), page);
  if (part) {
    await mkdir(join(dir, "design-checks"));
    await writeFile(join(dir, "design-checks", "board.json"), JSON.stringify(part));
  }
  return { baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true };
}
const run = (ctx: CheckContext, check: Parameters<typeof runCheck>[1], spec: Record<string, unknown>): Promise<CheckOutcome> => runCheck(ctx, check, spec);

test("a history with nothing recorded does not stand before the result that has a finding", T, async () => {
  const ctx = await project(html("#wide{width:700px;height:40px;background:#345}", '<div id="wide"></div>'), { version: 1, component: "board", url: "page.html", target: "#wide", viewport: { width: 1000, height: 500 } });
  const found = await run(ctx, "auto", { url: "page.html", widths: [600, 800] });
  assert.equal(found.verdict, "fail");
  assert.equal((await run(ctx, "history", { part: "board" })).verdict, "unknown");
  const r = await run(ctx, "why", {});
  assert.equal(r.verdict, "fail", r.headline);
  assert.match(r.headline, /#wide is 700 px wide/);
});

test("a result that was not sure and names no finding is not said to have found nothing wrong", T, async () => {
  const ctx = await project(html("#box{width:100px;height:40px;background:#345}", '<div id="box"></div>'));
  const found = await run(ctx, "auto", { url: "page.html", widths: [800] });
  assert.equal(found.verdict, "unknown", found.headline);
  const r = await run(ctx, "why", {});
  assert.match(r.headline, /names no finding/);
  assert.doesNotMatch(r.headline, /nothing wrong/);
});

describe("why, after a colour that differs from the design", () => {
  const card = (brand: string) => html(`:root{--brand:${brand}}.grid{display:flex;gap:20px;padding:20px}article{width:215px;padding:12px;border:1px solid #ddd}button{background:var(--brand);color:#fff;border:0;padding:8px 16px}`, '<div class="grid"><article><h3>One</h3><button id="buy">Buy now</button></article><article><h3>Two</h3></article></div>');

  async function against(design: string, page: string, files: Record<string, string> = {}): Promise<{ ctx: CheckContext; r: CheckOutcome }> {
    const ctx = await project(design);
    for (const [name, text] of Object.entries(files)) await writeFile(join(ctx.baseDir, name), text);
    const shot = await capturePage({ url: pathToFileURL(join(ctx.baseDir, "page.html")).href, width: 800, height: 400, reuseBrowser: true });
    await writeFile(join(ctx.baseDir, "design.png"), shot.screenshot);
    await writeFile(join(ctx.baseDir, "page.html"), page);
    assert.equal((await run(ctx, "auto", { url: "page.html", reference: "design.png" })).verdict, "fail");
    return { ctx, r: await run(ctx, "why", {}) };
  }
  const triedNothing = async (ctx: CheckContext) => assert.equal((JSON.parse(await readFile(join(ctx.outDir, "check-why.json"), "utf8")) as { trial?: unknown }).trial, undefined);

  test("the colour, the rule and where it stands, and no change of the layout", T, async () => {
    const { ctx, r } = await against(card("#2563eb"), card("#16a34a"));
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /Its background-color is #16a34a, and the design has about #2563eb\. button \{ background: var\(--brand\) \} in a <style> block of the page sets it, and :root \{ --brand: #16a34a \} in a <style> block of the page sets --brand\./);
    assert.doesNotMatch(r.headline, /max-width|in a trial/);
    await triedNothing(ctx);
  });

  test("a colour of the text that comes from a box around it, in a style sheet of its own", T, async () => {
    // The rule in the layer declares a colour as well and loses, so it must not be named.
    const page = html("@layer base{#note{color:#999}}#note{width:300px;padding:10px;font-size:32px}", '<link rel="stylesheet" href="theme.css"><div id="note"><p>Ready to order</p></div>');
    const theme = (c: string) => `#note { color: ${c} }`;
    const ctx = await project(page);
    await writeFile(join(ctx.baseDir, "theme.css"), theme("#1d4ed8"));
    const shot = await capturePage({ url: pathToFileURL(join(ctx.baseDir, "page.html")).href, width: 800, height: 400, reuseBrowser: true });
    await writeFile(join(ctx.baseDir, "design.png"), shot.screenshot);
    await writeFile(join(ctx.baseDir, "theme.css"), theme("#b91c1c"));
    assert.equal((await run(ctx, "auto", { url: "page.html", reference: "design.png" })).verdict, "fail");
    const r = await run(ctx, "why", {});
    assert.match(r.headline, /Its color is #b91c1c, and the design has about #1d4ed8\. It is set by a rule in theme\.css\./);
    await triedNothing(ctx);
  });
});

describe("a preview stays silent where there is room to be seen", () => {
  const neighbours = async (ctx: CheckContext) => (JSON.parse(await readFile(join(ctx.outDir, "check-preview.json"), "utf8")) as { changes: { guards: { id: string; verdict: string; detail: string }[] }[] }).changes[0].guards.filter((g) => g.id === "neighbours");
  const silent = async (page: string, selector: string, tries: ReturnType<typeof change>[]) => {
    const ctx = await project(page);
    const r = await run(ctx, "preview", { url: "page.html", selector, widths: [1000], tries: [tries] });
    assert.deepEqual((await neighbours(ctx)).filter((g) => g.verdict !== "pass"), [], r.headline);
  };

  test("boxes that meet while their words stay apart", T, async () => {
    const bar = html("#bar{display:flex;justify-content:space-between;width:300px}b{display:block;width:80px}nav{display:flex;gap:6px;white-space:nowrap}nav a{display:block;width:100px}", '<div id="bar"><b>Saffron</b><nav><a>Mains</a><a>Sides</a></nav></div>');
    await silent(bar, "nav", [change("nav a", "width", "110px")]);
    // A heading that takes the rest of the row, with a button at the other end of it.
    const head = html("#head{display:flex;justify-content:space-between;align-items:center;width:600px}h3{margin:0}", '<div id="head"><h3 id="title">Orders</h3><button>Add</button></div>');
    await silent(head, "#title", [change("#title", "flex-grow", "1")]);
  });

  test("a line under the cells of a table", T, async () => {
    const table = html("table{border-collapse:collapse;width:400px}td{padding:8px 20px}", "<table><tr><td>Name</td><td>Price</td></tr></table>");
    await silent(table, "table", [change("td", "border-bottom-width", "3px"), change("td", "border-bottom-style", "solid"), change("td", "border-bottom-color", "#000")]);
  });
});

test("a selector beside a page that names several elements is asked about", T, async () => {
  const ctx = await project(html(".row{height:20px}", '<div class="row">a</div><div class="row">b</div>'));
  const r = await run(ctx, "preview", { url: "page.html", selector: ".row", widths: [1000], tries: [[change(".row", "height", "30px")]] });
  assert.match(r.headline, /^\.row matches 2 elements\. Name one of them/);
});

test("where the pages do not reach for two more widths, the phone is the one that stays", T, async () => {
  const changes = Object.fromEntries(["a", "b", "c"].map((n, i) => [n, [change("#board", "height", `${80 + i}px`)]]));
  const ctx = await project(html("#board{width:200px;height:60px;background:#246}", '<div id="board"></div>'), { version: 1, component: "board", url: "page.html", target: "#board", viewport: { width: 1000, height: 500 }, play: { changes } });
  // Three changes and the page as it is, at three widths, are more than the 8 pages of a quick run.
  const r = await run(ctx, "preview", { part: "board", budget: "quick" });
  const full = JSON.parse(await readFile(join(ctx.outDir, "check-preview.json"), "utf8")) as { conditions: string[] };
  assert.deepEqual(full.conditions, ["1000 px", "390 px"]);
  assert.ok(r.skipped?.some((x) => /800 px window, for lack of pages/.test(x)), JSON.stringify(r.skipped));
});

test("a rule on several elements is not said to change nothing because the first one has the value", T, async () => {
  const ctx = await project(html(".row{height:20px;background:#ccd}.first{height:30px}", '<div id="list"><div class="row first">a</div><div class="row">b</div></div>'));
  const r = await run(ctx, "preview", { url: "page.html", selector: "#list", widths: [1000], tries: [[change(".row", "height", "30px"), change("#list", "padding-top", "4px")]] });
  const full = await readFile(join(ctx.outDir, "check-preview.json"), "utf8");
  assert.doesNotMatch(full, /changed nothing/, r.headline);
});
