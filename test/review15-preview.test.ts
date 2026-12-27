// The change preview: the sentence about what a change mends, the widths looked at when none are named,
// a rule that names several elements, and things that come to touch.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";
import { adHocPart } from "../src/front/part.js";
import { mended } from "../src/lab/preview.js";

const store = (process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-preview15-store-")));
const dirs: string[] = [store];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

interface Full { conditions: string[]; changes: { name: string; outcome: string; guards: { id: string; verdict: string; at?: string; detail: string }[] }[] }
const fullOf = async (ctx: CheckContext): Promise<Full> => JSON.parse(await readFile(join(ctx.outDir, "check-preview.json"), "utf8")) as Full;
const neighbours = (f: Full, name = "your-change") => f.changes.find((c) => c.name === name)!.guards.filter((g) => g.id === "neighbours");
const change = (selector: string, property: string, value: string) => ({ selector, property, value });
const html = (css: string, body: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/20px sans-serif}${css}</style>${body}`;

async function project(page: string, part?: Record<string, unknown>): Promise<CheckContext> {
  const dir = await mkdtemp(join(tmpdir(), "di-preview15-"));
  dirs.push(dir);
  await writeFile(join(dir, "page.html"), page);
  if (part) {
    await mkdir(join(dir, "design-checks"));
    await writeFile(join(dir, "design-checks", "board.json"), JSON.stringify(part));
  }
  return { baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true };
}
const run = (ctx: CheckContext, spec: Record<string, unknown>): Promise<CheckOutcome> => runCheck(ctx, "preview", spec);
const T = { timeout: 300_000 };

test("what the page has wrong today and a change mends is said as one sentence", () => {
  const part = adHocPart({ url: "page.html", selector: "#card" });
  const [said] = mended({ name: "fluid", mends: [{ id: "layout-page-overflow-card", verdict: "fail", detail: "x", label: "390 px" }] }, part);
  assert.equal(said, "Without fluid, today's page has a fault that fluid mends: it makes the page wider than the window at 390 px.");
});

describe("the widths when none are named", () => {
  const page = html("#board{width:200px;height:60px;background:#246}", '<div id="board"></div>');
  const tries = [[change("#board", "height", "80px")]];

  test("a phone is looked at as well", T, async () => {
    const ctx = await project(page);
    const r = await run(ctx, { url: "page.html", tries });
    assert.deepEqual((await fullOf(ctx)).conditions, ["1280 px", "800 px", "390 px"]);
    assert.equal(r.verdict, "pass", r.headline);
  });

  test("widths of the call or of the part file are taken as they are", T, async () => {
    const ctx = await project(page, { version: 1, component: "board", url: "page.html", target: "#board", viewport: { width: 1000, height: 500 }, widths: [700] });
    await run(ctx, { part: "board", tries });
    assert.deepEqual((await fullOf(ctx)).conditions, ["1000 px", "700 px"]);
    await run(ctx, { url: "page.html", widths: [1000], tries });
    assert.deepEqual((await fullOf(ctx)).conditions, ["1000 px", "800 px"]);
  });
});

describe("a rule that names several elements", () => {
  const page = html("#list{width:300px}.row{height:20px;margin-bottom:4px;background:#cde}", '<div id="list"><div class="row">a</div><div class="row">b</div><div class="row">c</div></div>');

  test("on a page it is set on all of them, and the answer says how many", T, async () => {
    const ctx = await project(page);
    const r = await run(ctx, { url: "page.html", widths: [1000], tries: [[change(".row", "height", "30px")]] });
    assert.equal(r.verdict, "pass", r.headline);
    assert.match(r.headline, /Set on every element it names: \.row \(3 elements\)\./);
    // Three rows of 2000 px are wider than the window. The finding is explained with the rule in place again.
    const wide = await run(ctx, { url: "page.html", widths: [1000], tries: [[change(".row", "width", "2000px")]] });
    const why = await runCheck(ctx, "why", wide.next!.find((n) => n.check === "why")!.spec);
    assert.match(why.headline, /^Looked at with \.row \{ width: 2000px \} in place\./);
  });

  test("a part file is told what to do instead", T, async () => {
    const ctx = await project(page, { version: 1, component: "board", url: "page.html", target: "#list", viewport: { width: 1000, height: 500 } });
    const r = await run(ctx, { part: "board", tries: [[change(".row", "height", "30px")]] });
    assert.match(r.headline, /could not be tried: \.row matches 3 elements, not one\. A part file's change is for one element\./);
  });
});

describe("things that come to touch", () => {
  const bar = (css = "") => html(`#bar{display:flex;justify-content:space-between;width:220px}b{display:block}nav{display:flex;white-space:nowrap}nav a{display:block;width:60px}${css}`, '<div id="bar"><b>Saffron</b><nav><a>Mains</a><a id="two">Sides</a></nav></div>');

  test("words that end up with no room between them are told, and are not passed", T, async () => {
    const ctx = await project(bar("nav{gap:6px}"));
    // The name, 60 + 6 + 60 leave room. With 82 each the menu takes all that is left, up to the name.
    const r = await run(ctx, { url: "page.html", selector: "nav", widths: [1000], tries: [[change("nav a", "width", "82px")]] });
    assert.equal(r.verdict, "unknown", r.headline);
    assert.match(r.headline, /leaves no room between/);
    assert.match(neighbours(await fullOf(ctx))[0].detail, /now touch side by side, and did not before/);
  });

  test("right to left as well", T, async () => {
    const ctx = await project(bar("nav{gap:6px}#bar{direction:rtl;margin-left:100px}"));
    const r = await run(ctx, { url: "page.html", selector: "nav", widths: [1000], tries: [[change("nav a", "width", "82px")]] });
    assert.match(r.headline, /leaves no room between/);
  });

  test("room that is left, a touch that was there before, and padding between words stay silent", T, async () => {
    const ctx = await project(bar("nav{gap:6px}"));
    const roomy = await run(ctx, { url: "page.html", selector: "nav", widths: [1000], tries: [[change("nav a", "width", "70px")]] });
    assert.equal(roomy.verdict, "pass", roomy.headline);
    // The words of the two links touch already, so making the links higher changes nothing about that.
    const before = await project(bar("nav a{width:auto}"));
    const still = await run(before, { url: "page.html", selector: "nav", widths: [1000], tries: [[change("nav a", "height", "30px")]] });
    assert.equal(still.verdict, "pass", still.headline);
    // The boxes meet, and 12 px of padding on each side keep the words apart.
    const padded = await project(bar("nav{gap:6px}nav a{padding:0 12px}"));
    const apart = await run(padded, { url: "page.html", selector: "nav", widths: [1000], tries: [[change("nav", "column-gap", "0px")]] });
    assert.equal(apart.verdict, "pass", apart.headline);
  });
});
