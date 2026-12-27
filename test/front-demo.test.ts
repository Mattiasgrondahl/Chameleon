// The demo and the playground page. What is expected is worked out from the CSS of the sample pages.
// The first test that has to hold: the findings come from the engine, not from what the demo knows.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { copyFile, cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { closeSharedBrowser, launchBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { demo, PLAYGROUND, setupOf } from "../src/front/demo.js";
import type { FrontResult } from "../src/front/result.js";

const ROOT = join(import.meta.dirname, "..");
const TEMP = mkdtempSync(join(tmpdir(), "di-demo-"));
process.env.DESIGN_INSPECTOR_REWIND_DIR = join(TEMP, "history");
after(async () => {
  await closeSharedBrowser();
  await rm(TEMP, { recursive: true, force: true });
});

let n = 0;
/** An empty project of a user, with its own report folder. */
async function project(): Promise<CheckContext> {
  const baseDir = join(TEMP, `project-${++n}`);
  await mkdir(baseDir, { recursive: true });
  return { baseDir, outDir: join(baseDir, ".design-inspector"), readPath: (p) => join(baseDir, p), pageUrl: (u) => u, reuseBrowser: true };
}
const show = (r: { details?: Record<string, unknown> }): string[] => r.details!.show as string[];
const bad = (r: FrontResult): string[] => r.checks.filter((c) => c.verdict !== "pass").map((c) => c.detail);
async function digest(dir: string): Promise<string> {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && !f.parentPath.includes(".di")).map((f) => join(f.parentPath, f.name)).sort();
  return (await Promise.all(files.map(async (f) => `${f} ${createHash("sha256").update(await readFile(f)).digest("hex")}`))).join("\n");
}
const before = await digest(PLAYGROUND);

test("a case is a name or a list of settings, and nothing else", () => {
  assert.deepEqual(setupOf("width"), { width: 1280, query: "?cap=960", said: ["the inventory grows to 960 px at most, not to 1120 px"] });
  assert.equal(setupOf("clean")!.query, "");
  assert.equal(setupOf("narrow")!.width, 390);
  assert.equal(setupOf("at-800-pad-40-line-ff8a3c-long-no-art-odd")!.query, "?pad=40&line=ff8a3c&long=1&art=none&odd=Moon+Kite");
  for (const wrong of ["", "nonsense", "cap", "cap-9999", "cap-960-cap-900", "line-red", "no", "no-gap", "constructor", "at-1", "pad-4-5", "cap-1120-cap-900"]) assert.equal(setupOf(wrong), undefined, wrong);
  // The value of the correct page is no change, so none is claimed.
  for (const right of ["cap-1120-pad-20", "gap-12", "line-3d5277"]) assert.deepEqual(setupOf(right), setupOf("clean"), right);
  assert.deepEqual(setupOf("cap-1120-pad-40"), setupOf("pad-40"));
});

test("the table of commands does not say that the demo needs a yes", async () => {
  const { tables } = await import("../scripts/build-commands-doc.js");
  const row = tables.capabilities().split("\n").find((l) => l.includes("**Demo.**"))!;
  assert.match(row, /clicks and swaps content in a throwaway page/);
  assert.doesNotMatch(row, /yes/);
  assert.match(tables.capabilities(), /after your yes/);
});

test("an unknown case lists the known ones", async () => {
  await assert.rejects(runCheck(await project(), "demo", { case: "nonsense" }), /no demo "nonsense".*story, clean, width, width-and-colour, narrow, settings/);
});

test("the correct page gives no finding", async () => {
  const r = await demo(await project(), { case: "clean" });
  assert.equal(r.verdict, "pass");
  assert.deepEqual(bad(r), []);
  assert.match(show(r)[2], /nothing was corrected/);
});

test("the story: what was changed, what was found and what a correction does stay apart", async () => {
  const ctx = await project();
  const r = await runCheck(ctx, "demo", {});
  assert.equal(r.verdict, "fail");
  assert.match(r.headline, /width .*1120.*960.*#inventory/);
  // The short reply keeps all three parts, in this order.
  const lines = show(r);
  assert.match(lines[0], /^1\. Changed on purpose: .*960 px at most/);
  assert.match(lines[1], /^2\. Found by the engine: 1 difference/);
  assert.match(lines[2], /^3\. After the correction: .*max-width: 1120px.*no difference is left/);
  // The inspector ran for real, on the page, and its report holds nothing of what the demo knows.
  const report = await readFile(join(ctx.outDir, "demo", "report.json"), "utf8");
  assert.match(report, /inventory\.html/);
  assert.doesNotMatch(report, /at most|on purpose/i);
  const full = JSON.parse(await readFile(join(ctx.outDir, r.file), "utf8")) as { checks: { id: string; verdict: string; detail: string }[] };
  const fails = (start: string) => full.checks.filter((c) => c.id.startsWith(start) && c.verdict === "fail").map((c) => c.detail).join("\n");
  // The chosen name does not shrink (flex: 0 0 auto), so a long one pushes the search field out of a narrow panel.
  assert.match(fails("stress-"), /390 px.*#search/);
  // 1120 px does not fit into 390 px.
  assert.match(fails("preview-fixed-width"), /#inventory/);
  assert.equal(fails("preview-raise-limit-and-shorten"), "");
  const html = await readFile(join(ctx.outDir, r.page), "utf8");
  for (const part of ["1. Changed on purpose", "2. Found by the engine", "3. After the correction"]) assert.equal(html.split(`<p>${part}`).length, 2, part);
  assert.doesNotMatch(html, /<script/i);
  // The narrow faults are not put down to the planted change, and the broken phone is in the report.
  assert.match(lines[1], /faults? that the page has without this change/);
  assert.match(html, /<legend>With long names, in a narrow window<\/legend>/);
  assert.equal([...html.matchAll(/id="f(\d+)-1" checked><label[^>]*>raise-limit-and-shorten</g)].length, 3);
  assert.ok(!r.skipped!.includes("the look against a design"), "the story began with one");
  // The path in the reply opens from the user's folder.
  const named = /[^"\s]+demo\/report\.html/.exec(JSON.stringify(full))![0];
  assert.ok((await stat(join(ctx.baseDir, named))).isFile(), named);
  assert.deepEqual((await readdir(ctx.baseDir)), [".design-inspector"]);
});

test("a wrong colour hidden behind a wrong width stays visible after the width is right", async () => {
  const r = await demo(await project(), { case: "width-and-colour" });
  const first = r.checks[0];
  assert.match(first.detail, /1120.*960/);
  const left = r.checks.filter((c) => c.id.startsWith("after-"));
  assert.equal(left.length, 1);
  assert.match(left[0].detail, /#7d9cee.*#ffffff.*#item-moon-kite/);
  assert.match(show(r)[0], /960 px at most.*Moon Kite is white/);
  assert.match(show(r)[2], /not all right yet, 1 difference is left/);
});

test("two demos in one report folder: each is held against its own picture", async () => {
  const ctx = await project();
  const [narrow, wide] = await Promise.all(["narrow", "width"].map((c) => demo(ctx, { case: c })));
  assert.match(narrow.headline, /No difference at 390 px/);
  assert.match(wide.headline, /1120.*960/);
  // No picture that another run could pick up stays behind.
  assert.deepEqual((await readdir(join(ctx.outDir, "demo"))).filter((f) => /^(design|run-)/.test(f)), []);
});

test("in a narrow window the same change does not show, and is not claimed", async () => {
  // At 390 px the panel is 390 - 48 = 342 px wide, below both limits.
  const r = await demo(await project(), { case: "narrow" });
  assert.equal(r.verdict, "pass");
  assert.match(r.headline, /No difference at 390 px.*does not show/);
  assert.match(show(r)[0], /960 px at most/);
});

test("the settings page: only a long message in a narrow window covers Save", async () => {
  // The message starts 12 px from the top and is 44 px high with one line: it ends above the buttons at 72 px.
  // Three lines of 24 px make it 92 px high, and at 390 px it reaches over Save.
  const r = await demo(await project(), { case: "settings" });
  const fails = r.checks.filter((c) => c.verdict !== "pass");
  assert.equal(fails.length, 1);
  assert.match(fails[0].detail, /#save is covered by p#notice.* in a window of 390 px with a long message/);
  const again = (r.full as { afterCorrection: { checks: { verdict: string }[] }[] }).afterCorrection;
  assert.equal(again.length, 4);
  assert.ok(again.every((l) => l.checks.every((c) => c.verdict === "pass")));
});

test("another page in its place: the finding follows the page, not the demo", async () => {
  const folder = join(TEMP, "ledger");
  await mkdir(folder);
  await writeFile(join(folder, "inventory.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fbf7ef}#ledger{max-width:900px;margin:30px auto;padding:16px;background:#d6e2c8}#ledger i{display:block;height:44px;margin-bottom:10px;background:#59724a}</style><div id="ledger"><i></i><i></i><i></i></div><script>const c=new URLSearchParams(location.search).get("cap");if(c)document.getElementById("ledger").style.maxWidth=c+"px"</script></html>`);
  const r = await demo(await project(), { case: "cap-820" }, folder);
  // 40 px on each side. The engine looks for an edge up to 48 px away: beyond that its first estimate stops short.
  assert.match(r.headline, /900.*820.*#ledger/);
  assert.match(show(r)[2], /900px.*#ledger.*no difference is left/);
});

test("without a browser two pictures are compared; a damaged or missing one gives a plain message", async () => {
  const folders = ["whole", "damaged", "gone"].map((f) => join(TEMP, "pictures", f));
  for (const f of folders) await cp(PLAYGROUND, f, { recursive: true, filter: (p) => !p.includes(".di") });
  await writeFile(join(folders[1], "design.png"), "this is no picture");
  await rm(join(folders[2], "changed.png"));
  const script = join(TEMP, "no-browser.mts");
  await writeFile(script, `import { demo } from ${JSON.stringify(pathToFileURL(join(ROOT, "src/front/demo.ts")).href)};
const out = [];
for (const f of ${JSON.stringify(folders)}) out.push(await demo({ baseDir: f, outDir: f + "-out", readPath: (p) => p, pageUrl: (u) => u, browser: "chromium" }, { case: "clean" }, f));
console.log(JSON.stringify(out));`);
  // An empty folder is where Playwright looks for its browsers.
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(TEMP, "no-browsers") };
  const p = spawnSync(process.execPath, ["--import", pathToFileURL(join(ROOT, "node_modules/tsx/dist/loader.mjs")).href, script], { env, encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);
  const [whole, damaged, gone] = JSON.parse(p.stdout) as FrontResult[];
  assert.equal(whole.verdict, "fail");
  assert.match(whole.headline, /^No browser was found, so two pictures were compared\. [\d.]+% of the pixels differ, in \d+ areas?\.$/);
  assert.match(whole.tested!, /pixels only/);
  assert.match(show(whole)[2], /Not tried/);
  assert.match(whole.skipped![0], /the case "clean": it needs a browser/);
  assert.ok(whole.checks.every((c) => /^An area of \d+ by \d+ px/.test(c.detail)));
  assert.equal(damaged.verdict, "unknown");
  assert.match(damaged.headline, /cannot be read: design\.png/);
  assert.equal(gone.verdict, "unknown");
  assert.match(gone.headline, /is missing: changed\.png/);
});

test("the playground page: settings, reset, and nothing claimed for what was not computed", async () => {
  const folder = join(TEMP, "page");
  await mkdir(folder);
  for (const f of await readdir(PLAYGROUND, { withFileTypes: true })) if (f.isFile()) await copyFile(join(PLAYGROUND, f.name), join(folder, f.name));
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    const outside: string[] = [];
    const errors: string[] = [];
    page.on("request", (r) => { if (!/^(file|data):/.test(r.url())) outside.push(r.url()); });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(pathToFileURL(join(folder, "index.html")).href);
    const frame = () => page.locator("#page").getAttribute("src");
    const text = (id: string) => page.locator(id).innerText();

    assert.equal(await frame(), "inventory.html?cap=960");
    // The correct page is in sight next to the changed one.
    assert.ok(await page.locator('img[src="design.png"]').evaluate((e) => (e as unknown as { naturalWidth: number }).naturalWidth) > 0);
    assert.match(await text("#source"), /Computed earlier with version \d+\.\d+\.\d+/);
    assert.match(await text("#found"), /1120.*960/);
    // Every computed case can be reached with the controls and has the name the terminal knows.
    const names = await page.locator("#ready option").evaluateAll((o) => o.map((x) => (x as unknown as { value: string }).value).filter(Boolean));
    assert.ok(names.length > 5);
    for (const name of names) {
      await page.selectOption("#ready", name);
      assert.equal(await page.locator("#source code").innerText(), `design-inspector demo ${name}`);
      assert.equal(await page.locator("#ready").inputValue(), name);
      const q = new URL((await frame())!, "file:///").searchParams;
      assert.equal(`${q}`, setupOf(name)!.query.slice(1), name);
    }
    // Settings nobody computed.
    await page.fill("#cap", "700");
    await page.fill("#pad", "36");
    assert.match(await text("#purpose"), /700 px at most/);
    assert.match(await text("#found"), /^Not known/);
    assert.match(await text("#after"), /^Not known/);
    assert.ok(setupOf((await page.locator("#source code").innerText()).replace("design-inspector demo ", "")));
    assert.equal(await page.frameLocator("#page").locator("#inventory").evaluate((e) => (globalThis as unknown as { getComputedStyle(e: unknown): { maxWidth: string } }).getComputedStyle(e).maxWidth), "700px");

    await page.locator("#reset").press("Enter");
    assert.equal(await frame(), "inventory.html");
    assert.match(await text("#purpose"), /This is the correct page/);
    assert.match(await text("#found"), /^No difference/);

    assert.equal(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "nothing past the side of a phone");
    assert.equal(await page.evaluate("[...document.querySelectorAll('input,select,iframe')].filter((e) => !(e.labels?.length || e.title)).length"), 0, "every control has a label");
    assert.deepEqual([outside, errors], [[], []]);
  } finally {
    await browser.close();
  }
});

test("the sample pages are as they were, and small", async () => {
  assert.equal(await digest(PLAYGROUND), before);
  const files = (await readdir(PLAYGROUND, { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && !f.parentPath.includes(".di"));
  const bytes = (await Promise.all(files.map(async (f) => (await stat(join(f.parentPath, f.name))).size))).reduce((a, b) => a + b, 0);
  assert.ok(bytes < 400_000, `${bytes} bytes`);
});
