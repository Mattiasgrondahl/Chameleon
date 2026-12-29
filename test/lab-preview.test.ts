// The change preview. Every expected number is worked out from the CSS of the page, never copied from a run.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage, closeSharedBrowser, InputError } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";
import { LIMITS } from "../src/front/gate.js";
import { allow } from "../src/front/grants.js";
import { loadPart } from "../src/front/part.js";
import { saveRun } from "../src/front/runs.js";
import { noWorse, previewVerdict } from "../src/lab/preview.js";

const SAMPLE = join(import.meta.dirname, "..", "examples", "playground");
const store = (process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-preview-store-")));
const dirs: string[] = [store];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});
const contextOf = (dir: string): CheckContext => ({ baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true });

interface Full { pages: number; conditions: string[]; changes: { name: string; took: boolean; outcome: string; mends: { id: string }[]; reach?: { before: number; after?: number }; guards: { id: string; verdict: string; at?: string; today?: boolean; detail: string }[] }[]; checks: { id: string; verdict: string; detail: string }[] }
const fullOf = async (ctx: CheckContext): Promise<Full> => JSON.parse(await readFile(join(ctx.outDir, "check-preview.json"), "utf8")) as Full;
const about = (f: Full, name: string) => f.changes.find((c) => c.name === name)!;
const verdictOf = (f: Full, id: string): string | undefined => f.checks.find((c) => c.id === id)?.verdict;

/** A board that takes half the window and at most 400 px, with a tray below it. Nothing like the samples. */
const PAGE = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/20px sans-serif}
#board{width:50%;max-width:400px;height:200px;background:#345a7c}#pin{display:block;width:60px;height:30px;background:#e9d8a6;border:0}
#tray{width:200px;height:40px;margin-top:20px;background:#8a5a44}</style><div id="board"><button id="pin">Pin</button></div><div id="tray"></div>`;
const change = (selector: string, property: string, value: string) => ({ selector, property, value });
const PART = {
  version: 1, component: "board", url: "page.html", target: "#board", viewport: { width: 1000, height: 500 }, widths: [390], keep: ["#tray"],
  play: {
    see: { "pin-visible": "#pin" },
    changes: {
      raise: [change("#board", "max-width", "480px")],
      fix: [change("#board", "max-width", "none"), change("#board", "width", "480px")],
      paint: [change("#board", "max-width", "480px"), change("#tray", "background-color", "#2a9d8f")],
      hide: [change("#board", "max-width", "480px"), change("#board", "opacity", "0")],
    },
    goal: { selector: "#board", what: "width", px: 480 },
  },
};
async function project(html = PAGE, part: Record<string, unknown> = PART): Promise<CheckContext> {
  const dir = await mkdtemp(join(tmpdir(), "di-preview-"));
  dirs.push(dir);
  await writeFile(join(dir, "page.html"), html);
  await mkdir(join(dir, "design-checks"));
  await writeFile(join(dir, "design-checks", "board.json"), JSON.stringify(part));
  return contextOf(dir);
}
async function sample(): Promise<CheckContext> {
  const dir = await mkdtemp(join(tmpdir(), "di-preview-"));
  dirs.push(dir);
  await cp(SAMPLE, dir, { recursive: true });
  return contextOf(dir);
}
const run = (ctx: CheckContext, spec: Record<string, unknown>): Promise<CheckOutcome> => runCheck(ctx, "preview", spec);

/** Everything in the project but the report folder. */
async function contentOf(dir: string): Promise<string> {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && !f.parentPath.includes(".out")).map((f) => join(f.parentPath, f.name)).sort();
  const h = createHash("sha256");
  for (const f of files) h.update(f).update(await readFile(f));
  return h.digest("hex");
}

test("the reducer: a failure beats what is not known, and both beat an improvement", () => {
  assert.equal(previewVerdict(true, []), "incomplete");
  assert.equal(previewVerdict(true, ["pass", "skipped"]), "incomplete");
  assert.equal(previewVerdict(true, ["unknown", "fail"]), "reject");
  assert.equal(previewVerdict(false, ["pass"]), "no-benefit");
  assert.equal(previewVerdict(true, ["pass", "pass"]), "preview-supported");
});

describe("the sample part", () => {
  test("three changes that look the same at 1280 px are told apart", { timeout: 300_000 }, async () => {
    const ctx = await sample();
    const before = await contentOf(ctx.baseDir);
    const r = await run(ctx, { recipe: "wider", budget: "deep" });
    const f = await fullOf(ctx);
    // calc(100% - 48px) of 1280 is 1232, so the caps of 960 and 1120 decide.
    for (const c of f.changes) assert.deepEqual([c.reach?.before, c.reach?.after], [960, 1120], c.name);
    assert.match(await readFile(join(ctx.outDir, "check-preview.html"), "utf8"), /At 1280 px raise-limit-and-shorten, raise-limit and fixed-width look the same\. 800 px tells them apart\./);

    assert.equal(about(f, "raise-limit-and-shorten").outcome, "preview-supported");
    const fails = (name: string) => about(f, name).guards.filter((g) => g.verdict === "fail");
    // 1120 px does not fit into 800 or 390: search sits at the right end of the panel.
    const lost = fails("fixed-width").filter((g) => g.id === "search-visible");
    assert.ok(lost.some((g) => g.at === "800 px" && !g.today) && lost.some((g) => g.at === "390 px" && !g.today));
    // With a long name search is already gone today at 390 px. Raising the cap changes nothing there.
    const still = fails("raise-limit").filter((g) => g.id === "search-visible");
    assert.deepEqual(still.map((g) => [g.at, g.today]), [["390 px, selected, long-label", true]]);

    assert.equal(r.verdict, "pass");
    assert.match(r.headline, /^raise-limit-and-shorten reaches 1120 px and holds in all 6 conditions/);
    assert.match(r.headline, /raise-limit also reaches it and holds in 5 of 6 conditions\. It still hides #search at 390 px, selected, long-label, as the page does today\./);
    assert.match(r.headline, /fixed-width also reaches it, and hides #search at 800 px/);
    assert.deepEqual(about(f, "raise-limit-and-shorten").mends.filter((g) => g.id === "search-visible").length, 1);
    assert.equal(verdictOf(f, "fixed-width/search-visible"), "fail");
    // The recipe says "standard": its own budget has to be enough for it.
    assert.ok(f.pages <= LIMITS.standard.pages, `${f.pages} pages`);
    assert.equal(await contentOf(ctx.baseDir), before, "nothing was written into the project");
  });

  test("at 800 px the panel is 752 px wide with a cap, and 1120 px with a fixed width", { timeout: 300_000 }, async () => {
    const ctx = await sample();
    const cap = await run(ctx, { url: "inventory.html?cap=960", selector: "#inventory", widths: [800, 390], tries: [[change("#inventory", "max-width", "1120px")], [change("#inventory", "max-width", "none"), change("#inventory", "width", "1120px")]], want: { selector: "#inventory", what: "width", px: 752 } });
    const f = await fullOf(ctx);
    assert.deepEqual([about(f, "try-1").reach?.after, about(f, "try-2").reach?.after], [752, 1120]);
    // Today it is 752 as well, so the first one brings nothing and nothing has to be changed.
    assert.notEqual(cap.verdict, "pass");
    assert.match(cap.headline, /already as wanted/);
  });
});

describe("a page of its own", () => {
  test("a value that would lose to a stronger rule is said to change nothing when it is copied", { timeout: 300_000 }, async () => {
    const go = async (style: string) => run(await project(PAGE.replace('id="board"', `id="board"${style}`)), { url: "page.html", selector: "#board", widths: [1000], tries: [[change("#board", "max-width", "480px")]], want: { selector: "#board", what: "width", px: 480 } });
    // An inline style beats every ordinary rule. The trial still shows what the value would do.
    const inline = await go(' style="max-width:400px"');
    assert.match(inline.headline, /reaches 480 px .*Written as shown, #board \{ max-width: 480px \} would change nothing: a stronger rule or an inline style on the page wins\./);
    assert.doesNotMatch((await go("")).headline, /Written as shown/);
  });

  test("a change that also repaints a neighbour, and one that hides the part, are not supported", { timeout: 300_000 }, async () => {
    const ctx = await project();
    const r = await run(ctx, { part: "board" });
    const f = await fullOf(ctx);
    // Half of 1000 is 500, so the cap of 400 decides today and 480 with each change.
    for (const n of ["raise", "fix", "paint"]) assert.deepEqual([about(f, n).reach?.before, about(f, n).reach?.after], [400, 480]);
    assert.equal(about(f, "raise").outcome, "preview-supported");
    assert.equal(verdictOf(f, "paint/still-tray"), "fail");
    assert.equal(about(f, "paint").outcome, "reject");
    // 480 px in a window of 390.
    assert.match(f.checks.find((c) => c.id.startsWith("fix/layout-page-overflow"))!.detail, /at 390 px: #board reaches 90 px past the window/);
    assert.equal(about(f, "hide").outcome, "reject");
    assert.equal(verdictOf(f, "hide/goal"), "fail");
    assert.match(r.headline, /^raise reaches 480 px and holds in all 2 conditions/);
    assert.deepEqual((r.details as { show: string[] }).show[0], "CSS of raise, to copy: #board { max-width: 480px }");
  });

  test("closer to a design: a part that disappears never wins", { timeout: 300_000 }, async () => {
    const ctx = await project();
    // The design has the board at 100 px. Without any board the picture differs less from it than today's 400 px do.
    const design = await capturePage({ url: pathToFileURL(join(ctx.baseDir, "page.html")).href, width: 1000, height: 500, reuseBrowser: true, overrides: [change("#board", "max-width", "100px")] });
    await writeFile(join(ctx.baseDir, "design.png"), design.screenshot);
    const r = await run(ctx, { part: "board", reference: "design.png", tries: [[change("#board", "visibility", "hidden")]] }).catch((e: Error) => e);
    assert.ok(r instanceof InputError, "visibility is not on the list of what may be tried");
    await run(ctx, { part: "board", reference: "design.png", tries: [[change("#board", "display", "none")], [change("#board", "max-width", "100px")]] });
    const f = await fullOf(ctx);
    assert.equal(about(f, "try-1").outcome, "reject");
    assert.equal(verdictOf(f, "try-1/goal"), "fail");
    assert.equal(about(f, "try-2").outcome, "preview-supported");
    assert.equal(about(f, "try-2").reach?.after, 0);
  });

  test("a value the page does not let through did not take effect, and is never supported", { timeout: 300_000 }, async () => {
    const ctx = await project(PAGE.replace("#pin{", "#pin{min-width:60px;"));
    const r = await run(ctx, { part: "board", tries: [[change("#pin", "width", "20px")]], want: { selector: "#pin", what: "width", px: 20 } });
    const f = await fullOf(ctx);
    assert.equal(about(f, "your-change").took, false);
    assert.match(r.headline, /your-change did not take effect/);
    assert.equal(r.verdict, "unknown");
    // The same next to a value that works: the change as it was written is still not supported.
    const half = await run(ctx, { part: "board", tries: [[change("#board", "max-width", "480px"), change("#pin", "width", "20px")]] });
    assert.equal(half.verdict, "unknown");
    assert.match(half.headline, /reaches 480 px, but width: 20px in it did not take effect/);
  });

  test("a selector that names several elements is not tried, and unsafe values are refused", { timeout: 300_000 }, async () => {
    const ctx = await project(PAGE.replace('<div id="tray">', '<p class="x">a</p><p class="x">b</p><div id="tray">'));
    const r = await run(ctx, { part: "board", tries: [[change(".x", "width", "20px")]] });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, /could not be tried: \.x matches 2 elements/);
    for (const css of [change("#board", "background-color", "url(x.png)"), change("#board", "background-image", "none"), change("#board", "width", "var(--x)"), change("#board", "width", "1px;color:red")]) {
      await assert.rejects(run(ctx, { part: "board", tries: [[css]] }), InputError);
    }
    await assert.rejects(run(ctx, { part: "board", changes: ["nope"] }), /has no change "nope"/);
  });

  test("two changes that behave alike are a tie, with the shorter one first", { timeout: 300_000 }, async () => {
    // One short word never wraps, so the second value takes effect and shows nothing.
    const ctx = await project();
    const r = await run(ctx, { part: "board", tries: [[change("#board", "max-width", "480px"), change("#board", "white-space", "nowrap")], [change("#board", "max-width", "480px")]] });
    assert.match(r.headline, /^try-2 reaches 480 px/);
    assert.match(r.headline, /try-2 and try-1 look the same under every condition that was tried, so nothing here tells them apart/);
  });

  test("without a goal it says what changes, and does not call it better", { timeout: 300_000 }, async () => {
    const ctx = await project();
    const r = await run(ctx, { url: "page.html", selector: "#board", widths: [1000], tries: [[change("#board", "height", "150px")]] });
    assert.match(r.headline, /#board goes from 200 to 150 px high, and nothing broke/);
    assert.doesNotMatch(r.headline, /better|reaches/);
    // One narrower window is always among the conditions.
    assert.deepEqual((await fullOf(ctx)).conditions, ["1000 px", "800 px"]);
  });

  test("a change that shows only in a state says where it shows, and a useless one does not \"hold\"", { timeout: 300_000 }, async () => {
    const ctx = await project(PAGE.replace('<div id="tray">', '<div id="more" hidden style="width:100px;height:20px">m</div><div id="tray">'), { ...PART, keep: [], play: { states: { open: [{ op: "click", target: "#pin" }] } } });
    await writeFile(join(ctx.baseDir, "page.html"), `${await readFile(join(ctx.baseDir, "page.html"), "utf8")}<script>document.getElementById("pin").onclick = () => { document.getElementById("more").hidden = false; };</script>`);
    await allow(ctx, await loadPart(ctx, "board"));
    const r = await run(ctx, { part: "board", widths: [1000], tries: [[change("#more", "width", "150px")]] });
    assert.match(r.headline, /at 1000 px #board looks as before; at 1000 px, open, #more goes from 100 to 150 px wide, and nothing broke/);
    // Another way to write the same element gets the same sentence. The inline style of #more wins over both, as they are written.
    const other = await run(ctx, { part: "board", widths: [1000], tries: [[change("div#more", "width", "150px")]] });
    assert.equal(other.headline.replace("div#more {", "#more {"), r.headline);
    // A part that is not shown at first: what the change does in the state that shows it is still said.
    await writeFile(join(ctx.baseDir, "design-checks", "more.json"), JSON.stringify({ ...PART, component: "more", target: "#more", keep: [], play: { states: { open: [{ op: "click", target: "#pin" }] } } }));
    await allow(ctx, await loadPart(ctx, "more"));
    const unseen = await run(ctx, { part: "more", widths: [1000], tries: [[change("#more", "width", "150px")]] });
    assert.match(unseen.headline, /at 1000 px #more is not visible; at 1000 px, open, #more goes from 100 to 150 px wide/);
    const same = await run(ctx, { part: "board", widths: [1000], tries: [[change("#board", "height", "100px")]], want: { selector: "#board", what: "width", px: 480 } });
    assert.match(same.headline, /does not help: #board is 400 px wide, 480 is wanted, and today it is 400\. Nothing else broke in the \d+ conditions/);
    assert.doesNotMatch(same.headline, /holds/);
  });

  test("too small a budget is not a pass", { timeout: 300_000 }, async () => {
    const ctx = await project();
    // 5 widths, each once as it is and once with the change: 10 pages, and quick opens 8.
    const r = await run(ctx, { part: "board", changes: ["raise"], widths: [1000, 900, 800, 700, 390], budget: "quick" });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, /not everything could be looked at/);
    assert.match(r.tested!, /raise under \d of 5 conditions/);
    assert.equal(r.next?.[0].spec.budget, "standard");
  });

  test("states need a yes, and the conditions of an earlier finding are looked at too", { timeout: 300_000 }, async () => {
    const part = { ...PART, play: { ...PART.play, states: { pressed: [{ op: "focus", target: "#pin" }] } } };
    const ctx = await project(PAGE, part);
    const asked = await run(ctx, { part: "board", changes: ["raise"] });
    assert.equal(asked.needs, "permission");
    const loaded = await loadPart(ctx, "board");
    await allow(ctx, loaded);
    await mkdir(ctx.outDir, { recursive: true });
    const id = await saveRun(ctx, { check: "chaos", spec: { part: "board" }, part: loaded, verdict: "fail", headline: "x", problems: [{ id: "pin-visible@620", verdict: "fail", detail: "x" }], where: { "pin-visible@620": { width: 620, state: "pressed", check: "pin-visible" } } });
    await run(ctx, { part: "board", changes: ["raise"], widths: [1000, 390], states: [], run: id });
    assert.deepEqual((await fullOf(ctx)).conditions, ["1000 px", "390 px", "620 px, pressed"]);
  });

  test("an approved lock that breaks rejects the change, and stays as it was", { timeout: 300_000 }, async () => {
    const ctx = await project();
    // A made-up record in a throwaway project: the board at 0, 0 with its 400 by 200 px.
    const dir = join(ctx.baseDir, "design-baselines", "board-size");
    await mkdir(dir, { recursive: true });
    const box = { x: 0, y: 0, width: 400, height: 200 };
    const file = join(dir, "baseline.json");
    await writeFile(file, JSON.stringify({ version: 1, kind: "lock", name: "board-size", revision: 1, previous: null, page: "page.html", url: "page.html", viewport: { width: 1000, height: 500 }, colorScheme: "light", steps: [], masks: [], editable: [], items: [{ id: "board", selector: "#board", kind: "geometry", tolerance: 1, pixelTolerance: 0.002, box, place: { x: 0, y: 0 } }] }));
    const was = await readFile(file, "utf8");
    const r = await run(ctx, { part: "board", changes: ["raise"] });
    const f = await fullOf(ctx);
    assert.equal(verdictOf(f, "raise/lock-board-size"), "fail");
    assert.equal(about(f, "raise").guards.find((g) => g.id === "lock-board-size")?.today, undefined);
    assert.match(r.headline, /breaks the approved lock "board-size"/);
    assert.equal(await readFile(file, "utf8"), was);
  });
});

test("the failure of today: the same kind, and no larger", () => {
  const cut = (n: number) => `Content of #a is cut off by ${n} px at the side.`;
  assert.ok(noWorse(cut(20), cut(20)) && noWorse(cut(20), cut(5)));
  assert.ok(!noWorse(cut(20), cut(90)));
  assert.ok(!noWorse(cut(20), "Content of #a is cut off by 20 px at the side and 30 px at the bottom."));
  const seen = (n: number) => `Only ${n}% of #b can be seen: #a cuts it off.`;
  const gone = "#b cannot be seen: it lies past #a.";
  assert.ok(noWorse(seen(40), seen(60)) && noWorse(gone, seen(60)));
  assert.ok(!noWorse(seen(60), seen(40)) && !noWorse(seen(60), gone));
  assert.ok(!noWorse("a is 200x40, approved 250x40.", "a is 100x40, approved 250x40."));
  assert.ok(noWorse("a is 200x40, approved 250x40.", "a is 240x40, approved 250x40."));
});

describe("what a change does to everything else", () => {
  const T = { timeout: 300_000 };
  const html = (css: string, body: string, script = "") => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/20px sans-serif}${css}</style>${body}${script ? `<script>${script}</script>` : ""}`;
  const around = (f: Full, name = "your-change") => about(f, name).guards.filter((g) => g.id === "neighbours");

  test("a neighbour that no file names is pushed out, covered or hidden", T, async () => {
    const ctx = await project(html("#row{display:flex;width:900px;overflow:hidden}#side{flex:none;width:200px;height:60px;background:#246}#main{flex:none;width:600px;height:60px;background:#bcd}", '<div id="row"><div id="side"></div><div id="main">Main</div></div>'));
    // 200 + 600 fit into 900. With 600 there are 300 left for the other 600.
    const r = await run(ctx, { url: "page.html", selector: "#side", widths: [1000], tries: [[change("#side", "width", "600px")]], want: { selector: "#side", what: "width", px: 600 } });
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /reaches 600 px, and pushes #main partly out of sight at 1000 px/);
    assert.match(around(await fullOf(ctx))[0].detail, /Only 50% of #main can be seen; without the change it is 100%/);

    await writeFile(join(ctx.baseDir, "page.html"), html("#side{position:absolute;z-index:2;left:0;top:0;width:200px;height:300px;background:#246}#pay{position:absolute;left:260px;top:40px;width:120px;height:40px;background:#3a3;border:0}", '<div id="side"></div><button id="pay">Pay</button>'));
    const over = await run(ctx, { url: "page.html", selector: "#side", widths: [1000], tries: [[change("#side", "width", "500px")], [change("#side", "width", "250px")], [change("#pay", "display", "none")]] });
    const f = await fullOf(ctx);
    assert.equal(about(f, "try-1").outcome, "reject");
    assert.match(around(f, "try-1")[0].detail, /#side and #pay now lie over each other/);
    assert.equal(about(f, "try-2").outcome, "preview-supported", "250 px end before the button at 260");
    assert.match(around(f, "try-3")[0].detail, /#pay can no longer be seen/);
    assert.match(over.headline, /^try-2/);
  });

  test("with a design, a neighbour that gets further from it is harm", T, async () => {
    const ctx = await project();
    const url = pathToFileURL(join(ctx.baseDir, "page.html")).href;
    const design = await capturePage({ url, width: 1000, height: 500, reuseBrowser: true, overrides: [change("#board", "background-color", "#aa3344")] });
    await writeFile(join(ctx.baseDir, "design.png"), design.screenshot);
    await run(ctx, { url: "page.html", selector: "#board", reference: "design.png", tries: [[change("#board", "background-color", "#aa3344"), change("#tray", "background-color", "#00ff00")], [change("#board", "background-color", "#aa3344")]] });
    const f = await fullOf(ctx);
    assert.deepEqual([about(f, "try-1").outcome, about(f, "try-2").outcome], ["reject", "preview-supported"]);
    assert.match(around(f, "try-1")[0].detail, /100% of #tray differs from the design; without the change it is 0%/);
  });

  test("a failure the change makes larger is not the one of today", T, async () => {
    // The button ends at 510 in a card of 500: 10 of its 100 px are cut off. In 400 px nothing of it is left.
    const page = html("#board{width:500px;height:60px;overflow:hidden;background:#dde}#btn{display:block;margin-left:410px;width:100px;height:30px;border:0}", '<div id="board"><button id="btn">Go</button></div>');
    const ctx = await project(page, { version: 1, component: "board", url: "page.html", target: "#board", viewport: { width: 1000, height: 500 }, widths: [600], play: { see: { "btn-visible": "#btn" }, goal: { selector: "#board", what: "width", px: 400 } } });
    const r = await run(ctx, { part: "board", tries: [[change("#board", "width", "400px")]] });
    const g = about(await fullOf(ctx), "your-change").guards.find((x) => x.id === "btn-visible")!;
    assert.deepEqual([g.verdict, g.today], ["fail", undefined]);
    assert.match(g.detail, /cannot be seen.* Without the change it is less: Only 90% of #btn/);
    assert.match(r.headline, /hides #btn at 1000 px, more than today/);
    assert.doesNotMatch(r.headline, /as the page does today/);
  });

  test("a second part of a lock that breaks is new, also when the lock fails today", T, async () => {
    const ctx = await project();
    const dir = join(ctx.baseDir, "design-baselines", "both");
    await mkdir(dir, { recursive: true });
    const item = (id: string, y: number, width: number, height: number) => ({ id, selector: `#${id}`, kind: "geometry", tolerance: 1, pixelTolerance: 0.002, box: { x: 0, y, width, height }, place: { x: 0, y } });
    // The tray is 200 px wide, and 250 were approved.
    await writeFile(join(dir, "baseline.json"), JSON.stringify({ version: 1, kind: "lock", name: "both", revision: 1, previous: null, page: "page.html", url: "page.html", viewport: { width: 1000, height: 500 }, colorScheme: "light", steps: [], masks: [], editable: [], items: [item("board", 0, 400, 200), item("tray", 220, 250, 40)] }));
    await run(ctx, { part: "board", tries: [[change("#board", "max-width", "480px")], [change("#board", "background-color", "#aa3344")]] });
    const f = await fullOf(ctx);
    const lock = (name: string) => about(f, name).guards.find((g) => g.id === "lock-both")!;
    assert.deepEqual([lock("try-1").today, lock("try-2").today], [undefined, true]);
  });

  test("what the page does by itself is not blamed on the change, nor taken for its effect", T, async () => {
    // Thirty stripes: one random colour is now and then nearly the same twice.
    const page = html("#board{width:200px;height:60px;background:#246}#ad{width:300px;height:80px}", '<div id="board"></div><div id="ad"></div>', "document.getElementById('ad').style.background='linear-gradient(90deg,'+Array.from({length:30},(_,i)=>['#c22','#2a2','#22c','#cc2'][Math.floor(Math.random()*4)]+' '+i*10+'px '+(i+1)*10+'px')+')'");
    const ctx = await project(page, { version: 1, component: "board", url: "page.html", target: "#board", viewport: { width: 1000, height: 500 }, widths: [600], keep: ["#ad"] });
    const r = await run(ctx, { part: "board", tries: [[change("#board", "width", "300px")], [change("#board", "width", "200px")]] });
    const f = await fullOf(ctx);
    assert.equal(r.verdict, "unknown");
    const ad = about(f, "try-1").guards.find((g) => g.id === "still-ad")!;
    assert.equal(ad.verdict, "unknown");
    assert.match(ad.detail, /The page does that without the change too/);
    assert.match(r.headline, /the page changes #ad at \d+ px by itself, so it is not known whether it holds/);
    assert.equal(about(f, "try-2").took, false);
    assert.match(about(f, "try-2").guards.find((g) => g.id === "took-effect")!.detail, /did not take effect/);
  });

  test("the part itself moved out of the window, or put under something, is harm", T, async () => {
    const ctx = await project(html("#board{position:relative;width:200px;height:60px;background:#246}#top{position:absolute;left:1px;top:81px;width:200px;height:60px;background:#c33;z-index:1}#wrap{position:relative;margin:100px;padding:1px}", '<div id="wrap"><div id="board">Board</div><div id="top">Top</div></div>'), { version: 1, component: "board", url: "page.html", target: "#board", viewport: { width: 1000, height: 500 }, widths: [600] });
    await run(ctx, { part: "board", tries: [[change("#board", "margin-left", "-900px")], [change("#board", "margin-top", "80px")]] });
    const f = await fullOf(ctx);
    for (const n of ["try-1", "try-2"]) assert.equal(about(f, n).outcome, "reject", n);
  });

  test("the size and the colours of the earlier result are kept", T, async () => {
    // Only in a dark and low window it is wider than the window.
    const ctx = await project(html("#board{width:300px;height:60px;background:#246}@media (max-height:400px) and (prefers-color-scheme:dark){#board{width:900px}}", '<div id="board"></div>'));
    await mkdir(ctx.outDir, { recursive: true });
    const id = await saveRun(ctx, { check: "auto", spec: { url: "page.html", width: 700, height: 360, colorScheme: "dark" }, verdict: "fail", headline: "x", problems: [{ id: "w", verdict: "fail", detail: "x" }], where: { w: { selector: "#board", width: 700, height: 360 } } });
    const r = await run(ctx, { url: "page.html", selector: "#board", run: id, tries: [[change("#board", "height", "80px")]] });
    const f = await fullOf(ctx);
    assert.deepEqual(f.conditions, ["700 px", "390 px"]);
    assert.equal(r.verdict, "fail");
    assert.ok(about(f, "your-change").guards.some((g) => g.id.startsWith("layout-page-overflow") && g.at === "700 px" && g.today));
    // The next question is about the same dark and low window, also when the page was only named by the result.
    for (const named of [{ url: "page.html" }, {}]) {
      const again = await run(ctx, { ...named, selector: named.url && "#board", run: id, tries: [[change("#board", "height", "80px")]] });
      const said = await runCheck(ctx, "why", again.next!.find((n) => n.check === "why")!.spec);
      assert.equal(said.verdict, "fail", said.headline);
      assert.match(said.headline, /#board reaches 200 px past the window, which is 700 px wide/);
    }
    // Two sentences, not "80 px high and holds in".
    assert.match(r.headline, /#board goes from 60 to 80 px high\. It holds in 0 of 2 conditions\. It still makes the page wider/);
  });

  test("a picture pulled out of shape is called that", T, async () => {
    // A black square of 16 by 16 as a BMP. SVG pictures keep their shape by themselves.
    const bmp = Buffer.alloc(54 + 16 * 16 * 3);
    bmp.write("BM");
    for (const [at, n] of [[2, bmp.length], [10, 54], [14, 40], [18, 16], [22, 16], [26, 1 | (24 << 16)]]) bmp.writeUInt32LE(n, at);
    const ctx = await project(html("#board{width:400px;height:200px}#pic{display:block;width:100px;height:100px}", `<div id="board"><img id="pic" src="data:image/bmp;base64,${bmp.toString("base64")}" alt=""></div>`));
    const r = await run(ctx, { url: "page.html", selector: "#board", widths: [1000], tries: [[change("#pic", "width", "300px")]] });
    assert.match(r.headline, /stretches a picture out of shape/);
  });

  test("a layout that breaks at one width is not listed as one that holds", T, async () => {
    const ctx = await project();
    await run(ctx, { part: "board", changes: ["fix", "raise"] });
    const f = await fullOf(ctx);
    // 480 px fit into 1000 and not into 390.
    assert.ok(f.checks.some((c) => c.id.startsWith("fix/layout-page-overflow") && c.verdict === "fail"));
    assert.equal(verdictOf(f, "fix/layout"), undefined);
    assert.equal(verdictOf(f, "raise/layout"), "pass");
  });
});
