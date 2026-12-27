// The dependency map: what contains an element, what could affect it, and what moved in a trial.
// Positions and sizes are worked out from the CSS of each page.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage, closeSharedBrowser, InputError } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";
import { allow } from "../src/front/grants.js";
import { loadPart } from "../src/front/part.js";
import { saveRun } from "../src/front/runs.js";
import { conditionsOf, drawMap, walk, whereOf, type Link } from "../src/lab/map.js";

const SAMPLE = join(import.meta.dirname, "..", "examples", "playground");
const store = (process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-why-store-")));
const dirs: string[] = [store];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});
const contextOf = (dir: string): CheckContext => ({ baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true });
async function page(css: string, body: string, script = ""): Promise<CheckContext> {
  const dir = await mkdtemp(join(tmpdir(), "di-why-"));
  dirs.push(dir);
  await writeFile(join(dir, "page.html"), `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/20px sans-serif}${css}</style>${body}${script ? `<script>${script}</script>` : ""}`);
  return contextOf(dir);
}
const T = { timeout: 300_000 };
const change = (selector: string, property: string, value: string) => ({ selector, property, value });
const why = (ctx: CheckContext, spec: Record<string, unknown>): Promise<CheckOutcome> => runCheck(ctx, "why", spec);
interface Full { links: Link[]; contains: string[]; trial?: { moved: { name: string; members: string[]; text: string }[]; rodeAlong: number; shares: string[]; stayed: string[] }; own: { selector: string; text: string }[]; details: { show: string[] } }
const fullOf = async (ctx: CheckContext): Promise<Full> => JSON.parse(await readFile(join(ctx.outDir, "check-why.json"), "utf8")) as Full;
const group = (f: Full, member: string) => f.trial?.moved.find((g) => g.members.includes(member));

const SHELF = "#shelf{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;width:400px;height:80px}#shelf i{background:#3c7a6b}";
const four = "<i></i><i></i><i></i><i></i>";

describe("what moved in a trial", () => {
  test("a parent that moves takes its children along: they are not named one by one", T, async () => {
    const ctx = await page(`${SHELF}#hud{position:fixed;right:10px;bottom:10px;width:50px;height:20px;background:#a33}`, `<div id="shelf">${four}</div><div id="hud"></div>`);
    await why(ctx, { url: "page.html", selector: "#shelf", width: 800, try: [change("#shelf", "margin-left", "40px")] });
    const f = await fullOf(ctx);
    assert.deepEqual(f.trial?.moved.map((g) => [g.name, g.text]), [["#shelf", "40 px to the right"]]);
    assert.equal(f.trial?.rodeAlong, 4);
    // Fixed to the window, so it has nothing to do with the shelf.
    assert.deepEqual(f.trial?.stayed, ["#hud"]);
    assert.ok(!f.links.some((l) => l.kind !== "contains" && (l.from === "#hud" || l.to === "#hud") && (l.from === "#shelf" || l.to === "#shelf")));
  });

  test("a wider gap, and a narrower grid: what each column loses", T, async () => {
    const ctx = await page(SHELF, `<div id="shelf">${four}</div>`);
    // (400 - 3 * 8) / 4 = 94 and (400 - 3 * 24) / 4 = 82.
    const gap = await why(ctx, { url: "page.html", selector: "#shelf", width: 800, try: [change("#shelf", "column-gap", "24px")] });
    assert.match(gap.headline, /The gaps in #shelf went from 8 px to 24 px, so its 4 equal columns each lost 12 px\./);
    // The standard trial takes a tenth of 400: 40 px, 10 for each column.
    const width = await why(ctx, { url: "page.html", selector: "#shelf", width: 800 });
    assert.match(width.headline, /#shelf lost 40 px\. Its 4 equal columns each lost 10 px, while the gaps stayed at 8 px\./);
    assert.equal(width.verdict, "skipped", "a map judges nothing");
  });

  test("items that wrap because the row got narrower", T, async () => {
    const ctx = await page("#chips{display:flex;flex-wrap:wrap;gap:10px;width:330px}#chips i{flex:0 0 100px;height:30px;background:#a34d5c}", `<div id="chips"><i></i><i></i><i></i></div>`);
    // 3 * 100 + 2 * 10 = 320 fits into 330 and not into 310.
    const r = await why(ctx, { url: "page.html", selector: "#chips", width: 800, try: [change("#chips", "max-width", "310px")] });
    assert.match(r.headline, /The 3 items of #chips went from 1 row to 2\./);
    // Row 2 starts at 30 + 10, at the left edge: the third one was at 2 * 110.
    assert.equal(group(await fullOf(ctx), "i:nth-of-type(3)")?.text, "220 px to the left and 40 px down");
  });

  test("a child with a mistake of its own keeps it, whatever the parent does", T, async () => {
    const ctx = await page(`${SHELF}#shelf i:nth-child(3){position:relative;top:6px}#shelf i:nth-child(2){background:#7a3c5b}`, `<div id="shelf">${four}</div>`);
    const r = await why(ctx, { url: "page.html", selector: "#shelf", width: 800, try: [change("#shelf", "margin-left", "40px")] });
    const f = await fullOf(ctx);
    assert.deepEqual(f.own.map((o) => o.selector).sort(), ["i:nth-of-type(2)", "i:nth-of-type(3)"]);
    assert.match(r.headline, /i:nth-of-type\(3\) sits 6 px down from the 3 next to it\. It keeps that in the trial/);
  });

  test("a value the page does not let through, and one that moves nothing", T, async () => {
    const ctx = await page("#box{width:200px;min-width:200px;height:50px;background:#345}", '<div id="box"></div>');
    const none = await why(ctx, { url: "page.html", selector: "#box", width: 800, try: [change("#box", "width", "100px")] });
    assert.match(none.headline, /did not take effect/);
    const still = await why(ctx, { url: "page.html", selector: "#box", width: 800, try: [change("#box", "max-width", "900px")] });
    assert.match(still.headline, /nothing moved/);
    for (const l of (await fullOf(ctx)).links) assert.notEqual(l.kind, "moved in this trial");
  });

  test("two parts that look the same are not mixed up", T, async () => {
    const card = (id: string) => `<div class="card" id="${id}"><b></b></div>`;
    const ctx = await page(".card{width:200px;height:60px;margin-bottom:10px;background:#cde}.card b{display:block;width:50%;height:20px;background:#357}", card("one") + card("two"));
    const r = await why(ctx, { url: "page.html", selector: ".card", width: 800 });
    assert.equal(r.needs, "input");
    assert.match(r.headline, /\.card matches 2 elements/);
    await why(ctx, { url: "page.html", selector: "#one", width: 800, try: [change("#one", "width", "160px")] });
    const f = await fullOf(ctx);
    // Half of 200 is 100, half of 160 is 80. The other card is untouched.
    assert.deepEqual(f.trial?.moved.map((g) => g.text), ["40 px narrower", "20 px narrower"]);
    assert.ok(!f.trial?.moved.some((g) => g.members.some((m) => m.startsWith("#two"))));
  });

  test("a page that changes by itself: nothing is tried and nothing is concluded", T, async () => {
    const ctx = await page("#box{height:50px;background:#345}", '<div id="box"></div>', "document.getElementById('box').style.width=100+Math.floor(Math.random()*400)+'px'");
    const r = await why(ctx, { url: "page.html", selector: "#box", width: 800, try: [change("#box", "height", "80px")] });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, /changes by itself between two looks \(#box\)/);
    const f = await fullOf(ctx);
    assert.equal(f.trial, undefined);
    assert.ok(!f.links.some((l) => l.kind === "moved in this trial"));
  });
});

describe("what could affect it", () => {
  test("a shared custom property, neighbours in a row, and what contains it", T, async () => {
    const ctx = await page(":root{--room:12px}#bar{display:flex;gap:4px;width:500px;overflow:hidden}#a{padding:var(--room);background:#dee}#b{flex:1;padding-left:var(--room);background:#eed}#c{width:80px;background:#ede}", '<div id="bar"><div id="a">a</div><div id="b">b</div><div id="c">c</div></div>');
    const r = await why(ctx, { url: "page.html", selector: "#b", width: 800 });
    const f = await fullOf(ctx);
    const to = (from: string, kind: string) => f.links.some((l) => l.from === from && l.to === "#b" && l.kind === kind);
    assert.ok(to("--room", "could affect") && to("#a", "could affect") && to("#c", "could affect"));
    assert.ok(f.links.some((l) => l.from === "--room" && l.to === "#a"), "who shares it is named as well");
    assert.deepEqual(f.contains, ["#bar"]);
    assert.ok(to("#bar", "contains"));
    // Only the trial says "moved", and it was on the row. Its 50 px come out of the one item that can shrink.
    assert.equal(group(f, "#b")?.text, "50 px narrower");
    assert.ok((r.details as { show: string[] }).show.some((l) => /^Could affect it: .*--room \(sets padding-left\)/.test(l)));
  });

  test("a circle ends, equal ways count once, and a large map is cut with a count", () => {
    const link = (from: string, to: string): Link => ({ from, to, kind: "could affect", why: "" });
    const round = walk([link("a", "b"), link("b", "a"), link("c", "a"), link("c", "b"), link("d", "c"), link("a", "d")], "a", "into");
    assert.deepEqual([round.direct.map((l) => l.from), round.indirect, round.left], [["b", "c"], ["d"], 0]);
    const many = walk(Array.from({ length: 60 }, (_, i) => link(`n${i}`, "a")), "a", "into");
    assert.deepEqual([many.direct.length, many.left], [40, 20]);
  });

  test("words from a page stay words in the picture and in the report", T, async () => {
    const png = await drawMap({ path: [{ title: '<script>"&', text: "</svg>" }], subject: { title: "a&b", text: "<x>" }, could: [], moved: [], stayed: ["<b>"] });
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    const ctx = await page("#x{width:300px;height:40px}", '<div id="x"><p title="q"><em class="&lt;img&gt;">&lt;script&gt;alert(1)&lt;/script&gt;</em></p></div>');
    await why(ctx, { url: "page.html", selector: "#x", width: 800 });
    assert.doesNotMatch(await readFile(join(ctx.outDir, "check-why.html"), "utf8"), /<script|<img(?! alt=)/);
  });

  test("what a run kept is checked like any input", () => {
    assert.deepEqual(conditionsOf({ width: 390, state: "selected", scenario: "long-label", check: "x" }), { width: 390, state: "selected", scenario: "long-label" });
    assert.deepEqual(whereOf({ width: "wide" }), {});
    assert.equal(conditionsOf({ state: "../x", width: 390 }), undefined);
  });
});

describe("going back to a finding", () => {
  async function sample(): Promise<CheckContext> {
    const dir = await mkdtemp(join(tmpdir(), "di-why-"));
    dirs.push(dir);
    await cp(SAMPLE, dir, { recursive: true });
    return contextOf(dir);
  }
  const at = { width: 390, state: "selected", scenario: "long-label", check: "search-visible" };
  const keep = async (ctx: CheckContext, where: Record<string, unknown> = at) =>
    saveRun(ctx, { check: "chaos", spec: { part: "inventory" }, part: await loadPart(ctx, "inventory"), verdict: "fail", headline: "x", problems: [{ id: "search-visible@390", verdict: "fail", detail: "#search cannot be seen." }], where: { "search-visible@390": where } });

  test("a long name pushes search out: the same conditions, the reason, and a trial", T, async () => {
    const ctx = await sample();
    const id = await keep(ctx);
    const r = await why(ctx, {});
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /^At 390 px, selected, long-label: #search cannot be seen/);
    // 390 - 48 = 342 for the panel, less 2 * (20 + 1): 300 for the row. Search takes at least 100 and the gap 12, so 188 are left.
    assert.match(r.headline, /and there are 300\. #chosen takes the most: \d+ px\. With #chosen \{ max-width: 188px \} in a trial the finding went away\. That supports it as the reason, and does not rule out others\./);
    assert.deepEqual(r.next?.[0], { label: r.next?.[0].label, check: "preview", spec: { part: "inventory", tries: [[change("#chosen", "max-width", "188px")]], run: id } });

    await assert.rejects(why(ctx, { run: id, finding: "nope" }), /has no finding "nope"\. It has: search-visible@390/);
    const file = join(ctx.baseDir, "design-checks", "inventory.json");
    const text = await readFile(file, "utf8");
    // The page changed: it still answers, and says so.
    await writeFile(join(ctx.baseDir, "inventory.html"), (await readFile(join(ctx.baseDir, "inventory.html"), "utf8")).replace("flex: 0 0 auto; padding: 8px 12px;", "flex: 0 1 auto; min-width: 0; padding: 8px 12px;"));
    const asked = await why(ctx, { run: id });
    assert.equal(asked.needs, "permission", "a changed page is no bundled example any more");
    await writeFile(file, text.replace('"widths": [800]', '"widths": [820]'));
    await assert.rejects(why(ctx, { run: id }), /changed since/);
  });

  test("a finding against a design, before and after the page was put right", T, async () => {
    const ctx = await page("#box{width:300px;height:100px;background:#345a7c}", '<div id="box"></div>');
    const file = join(ctx.baseDir, "page.html");
    const design = await capturePage({ url: pathToFileURL(file).href, width: 800, height: 400, reuseBrowser: true, overrides: [change("#box", "width", "360px")] });
    await writeFile(join(ctx.baseDir, "design.png"), design.screenshot);
    const first = await runCheck(ctx, "auto", { url: "page.html", reference: "design.png" });
    assert.equal(first.verdict, "fail");
    await writeFile(file, (await readFile(file, "utf8")).replace("width:300px", "width:360px"));
    const r = await why(ctx, {});
    assert.equal(r.verdict, "pass");
    assert.match(r.headline, /^The finding is not there any more/);
    assert.ok(r.notes.some((n) => /^The page file changed since r-/.test(n)));
    assert.equal((await fullOf(ctx)).trial, undefined);
  });

  test("a box that is wider than the window, found by the widths check", T, async () => {
    const ctx = await page("#wide{width:700px;height:40px;background:#345}", '<div id="wide"></div>');
    const found = await runCheck(ctx, "auto", { url: "page.html", widths: [600, 800] });
    assert.equal(found.verdict, "fail");
    const r = await why(ctx, {});
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /#wide is 700 px wide, and the window has 600 px for it\. With #wide \{ max-width: 600px \} in a trial the finding went away/);
  });

  test("something that lies over it: the overlay is named, and given room in a trial", T, async () => {
    const ctx = await sample();
    const r = await why(ctx, { part: "settings", width: 390, state: "message", scenario: "long-label" });
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /#notice lies over #save\. Its position is absolute, so the page makes no room for it\. With #notice \{ position: static \} in a trial the finding went away/);
    assert.deepEqual(r.next?.[0].spec, { part: "settings", tries: [[change("#notice", "position", "static")]], widths: [390], states: ["message"], scenarios: ["long-label"] });
  });

  test("two pictures have no elements, and nothing found is nothing to explain", T, async () => {
    const ctx = await page("", "<p>x</p>");
    await mkdir(ctx.outDir, { recursive: true });
    await saveRun(ctx, { check: "auto", spec: { image: "a.png", reference: "b.png" }, verdict: "fail", headline: "x", problems: [{ id: "g1", verdict: "fail", detail: "x" }] });
    assert.equal((await why(ctx, {})).needs, "input");
    const id = await saveRun(ctx, { check: "auto", spec: { url: "page.html" }, verdict: "pass", headline: "x", problems: [] });
    assert.equal((await why(ctx, { run: id })).needs, "target");
    await assert.rejects(why(ctx, { run: "r-0000000000" }), InputError);
  });
});

describe("answers that must not be better than the page", () => {
  /** A 220 px button in a box of 120: 100 px are cut off, and its right end cannot be seen. */
  const CARD = "#card{width:500px;height:60px;background:#dde}#t{width:120px;height:20px;overflow:hidden}#w{display:block;width:220px;height:20px;border:0;padding:0}";
  const BODY = '<div id="card"><div id="t"><button id="w">Send the order</button></div></div>';
  const PART = { version: 1, component: "card", url: "page.html", target: "#card", viewport: { width: 800, height: 400 }, widths: [600] };
  async function card(css = CARD, body = BODY, part: Record<string, unknown> = {}): Promise<CheckContext> {
    const ctx = await page(css, body);
    await mkdir(join(ctx.baseDir, "design-checks"));
    await writeFile(join(ctx.baseDir, "design-checks", "card.json"), JSON.stringify({ ...PART, ...part }));
    return ctx;
  }
  const shows = (f: Full, start: string): string => f.details.show.find((l) => l.startsWith(start)) ?? "";

  test("a finding of a record is explained, and the answer says which result it is about", T, async () => {
    const ctx = await card();
    await allow(ctx, await loadPart(ctx, "card"));
    const kept = await runCheck(ctx, "history", { part: "card", record: true });
    assert.equal(kept.verdict, "fail");
    const r = await why(ctx, {});
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /Content of #t is cut off by 100 px at the side\. #w is 220 px wide, and #t has 120 px for it\. With #w \{ max-width: 120px \} in a trial the finding went away/);
    assert.ok(r.tested!.includes(kept.run!) && /\(history\)/.test(r.tested!), r.tested);
    // The step the reply itself offers.
    const step = kept.next!.find((n) => n.check === "why")!;
    assert.equal((await why(ctx, step.spec)).verdict, "fail");
    // A timing is newer. It cannot be explained, and the older result is not taken in its place.
    await saveRun(ctx, { check: "speed", spec: { part: "card", timing: "open" }, verdict: "fail", headline: "x", problems: [{ id: "limit", verdict: "fail", detail: "x" }] });
    const timing = await why(ctx, {});
    assert.equal(timing.needs, "input");
    assert.match(timing.headline, /is a timing/);
  });

  test("a trial that only hides the part supports no reason", T, async () => {
    const ctx = await card();
    for (const css of [change("#card", "display", "none"), change("#t", "opacity", "0")]) {
      const r = await why(ctx, { part: "card", try: [css] });
      assert.match(r.headline, /in a trial the finding could not be measured/);
      assert.doesNotMatch(r.headline, /went away|supports/);
    }
  });

  test("a part that is gone from the page is not a finding that is gone", T, async () => {
    const ctx = await card();
    const found = await runCheck(ctx, "auto", { part: "card" });
    assert.equal(found.verdict, "fail");
    await writeFile(join(ctx.baseDir, "page.html"), "<!doctype html><p>Nothing here</p>");
    const r = await why(ctx, { run: found.run });
    assert.equal(r.verdict, "unknown");
    assert.doesNotMatch(r.headline, /not there any more/);
  });

  test("a see-through layer over a cut-off text is not its reason", T, async () => {
    const ctx = await card(`${CARD}#toasts{position:fixed;inset:0;pointer-events:none}`, `${BODY}<div id="toasts"></div>`);
    const r = await why(ctx, { part: "card" });
    assert.match(r.headline, /#w is 220 px wide, and #t has 120 px for it\. With #w/);
    assert.doesNotMatch(r.headline, /#toasts/);
  });

  test("an absolute box belongs to the box it is placed against, not to its parent", T, async () => {
    // The parent is narrower and clips, and does neither to a box that is placed against its grandparent.
    const ctx = await page("#rel{position:relative;width:400px;height:200px}#mid{width:100px;height:50px;overflow:hidden}#abs{position:absolute;right:0;bottom:0;width:50%;height:60px;background:#357}", '<div id="rel"><div id="mid"><div id="abs"></div></div></div>');
    await why(ctx, { url: "page.html", selector: "#abs", width: 800 });
    const f = await fullOf(ctx);
    assert.match(shows(f, "Contains it"), /#mid \(100 px wide, does not hold it or cut it off\)/);
    assert.match(shows(f, "Could affect it"), /#rel \(it is placed against this box\)/);
    // A tenth of 400 less, and half of that for the box.
    assert.equal(group(f, "#abs")?.text, "20 px narrower, 20 px to the left");
  });

  test("a custom property only counts where changing it changes the element", T, async () => {
    const ctx = await page(":root{--w:300px;--h:40px}.b{width:var(--w)}#b{width:200px;height:var(--h);background:#357}@supports (display:nonsense){#b{padding:var(--w)}}", '<div id="b" class="b"></div>');
    await why(ctx, { url: "page.html", selector: "#b", width: 800 });
    const could = shows(await fullOf(ctx), "Could affect it");
    assert.match(could, /--h \(sets height\)/);
    assert.doesNotMatch(could, /--w/);
  });

  test("a column, and a container query, are named", T, async () => {
    const ctx = await page("#c{container-type:inline-size;width:500px;margin-bottom:10px}#q{width:100px;height:40px;background:#357}@container (max-width:450px){#q{height:90px}}#col{display:flex;flex-direction:column;width:200px;height:300px}#h{height:40px}#m{flex:1;background:#bcd}#k{height:50px}", '<div id="c"><div id="q"></div></div><div id="col"><div id="h"></div><div id="m"></div><div id="k"></div></div>');
    await why(ctx, { url: "page.html", selector: "#q", width: 800 });
    assert.match(shows(await fullOf(ctx), "Could affect it"), /#c \(a container query asks how wide this box is\)/);
    await why(ctx, { url: "page.html", selector: "#m", width: 800 });
    assert.match(shows(await fullOf(ctx), "Could affect it"), /#h and #k \(in the same column, #col\)/);
  });

  test("in a scaled box the trial is written in the px of the CSS", T, async () => {
    // Half as large on the screen: 600 in 400 look like 300 in 200.
    const ctx = await card("#card{width:400px;height:100px;overflow:hidden;transform:scale(.5);transform-origin:0 0;background:#eee}#in{width:600px;height:40px;background:#39c}", '<div id="card"><div id="in"></div></div>', { play: { see: { "in-visible": "#in" } } });
    const r = await why(ctx, { part: "card" });
    assert.match(r.headline, /#in is 600 px wide, and #card has 400 px for it\. With #in \{ max-width: 400px \} in a trial the finding went away/);
  });

  test("a finding about a change is looked at with that change, and made-up names are refused", T, async () => {
    const ctx = await card(CARD, BODY, { play: { changes: { wide: [change("#card", "width", "300px")] }, goal: { selector: "#card", what: "width", px: 200 } } });
    const tried = await runCheck(ctx, "preview", { part: "card" });
    assert.ok(tried.verdict !== "pass" && tried.run);
    const r = await why(ctx, { run: tried.run, finding: "wide/goal" });
    assert.match(r.headline, /^Looked at with #card \{ width: 300px \} in place\./);
    for (const finding of ["constructor", "toString", "__proto__"]) await assert.rejects(why(ctx, { run: tried.run, finding }), /has no finding/);
  });

  test("harm to a neighbour is still there when it is asked about again", T, async () => {
    const ctx = await page("#row{display:flex;width:900px;overflow:hidden}#side{flex:none;width:200px;height:60px;background:#246}#main{flex:none;width:600px;height:60px;background:#bcd}", '<div id="row"><div id="side"></div><div id="main">Main</div></div>');
    for (const css of [change("#side", "width", "600px"), change("#main", "display", "none")]) {
      const tried = await runCheck(ctx, "preview", { url: "page.html", selector: "#side", widths: [800], tries: [[css]] });
      const step = tried.next!.find((n) => n.check === "why")!;
      const r = await why(ctx, step.spec);
      assert.equal(r.verdict, "fail", r.headline);
      assert.match(r.headline, css.property === "width" ? /% of #main can be seen; without the change it is/ : /#main can no longer be seen/);
    }
  });

  test("a page and a result about another page are not mixed", T, async () => {
    const ctx = await page("#wide{width:700px;height:40px;background:#345}", '<div id="wide"></div>');
    await writeFile(join(ctx.baseDir, "other.html"), '<!doctype html><div id="wide">other</div>');
    const found = await runCheck(ctx, "auto", { url: "page.html", widths: [600, 800] });
    const spec = { url: "other.html", selector: "#wide", run: found.run };
    await assert.rejects(why(ctx, spec), /is about another page than other\.html/);
    await assert.rejects(runCheck(ctx, "preview", { ...spec, tries: [[change("#wide", "width", "500px")]] }), /is about another page than other\.html/);
    assert.equal((await why(ctx, { ...spec, url: "page.html" })).verdict, "fail");
  });
});

describe("why names the fault of the element", () => {
  const said = async (css: string, body: string, selector: string) => (await why(await page(css, body), { url: "page.html", selector, width: 600 })).headline;

  test("cut off by a box around it, and a trial that ends that", T, async () => {
    const headline = await said(".card{width:200px;overflow:hidden}#buy{margin-left:150px;width:100px;height:30px}", '<div class="card"><button id="buy">Buy</button></div>', "#buy");
    assert.match(headline, /^#buy is cut off: it reaches 50 px past the right edge of div\.card.*With div\.card \{ min-width: 250px \} in a trial that is no longer so\./);
  });

  test("text that may not wrap", T, async () => {
    const headline = await said(".t{width:120px;white-space:nowrap;overflow:hidden}", '<div class="t">A heading that is too long for it</div>', ".t");
    assert.match(headline, /cut off.*white-space: nowrap.*With div\.t \{ white-space: normal \} in a trial that is no longer so\./);
  });

  test("moved out of the window by its own offset; what can be scrolled to is not cut off", T, async () => {
    assert.match(await said(".tip{position:relative;left:500px;width:200px}", '<div class="tip">words</div>', ".tip"), /moved 500 px by its left\..*\{ left: auto \}/);
    assert.doesNotMatch(await said(".s{display:flex;overflow:auto;width:200px}.s i{flex:0 0 150px;height:20px}", '<div class="s"><i></i><i id="z"></i></div>', "#z"), /cut off|cannot be seen/);
  });

  test("text that only fills the width it was given is not called one word", T, async () => {
    for (const [css, text] of [["", "日本語の長い文章です".repeat(12)], ["#p{overflow-wrap:anywhere}", "x".repeat(200)], ["#p{overflow-wrap:break-word}", "x".repeat(200)], ["", "ab-".repeat(80)]]) {
      const headline = await said(`.c{width:700px}${css}`, `<div class="c"><p id="p">${text}</p></div>`, "#p");
      assert.doesNotMatch(headline, /cannot break/);
      assert.match(headline, /div\.c is 700 px wide/);
    }
  });

  test("a line split over several links, and buttons in a row, that may not wrap", T, async () => {
    const nav = await said("nav{white-space:nowrap}", `<nav>${'<a href="#">Products </a>'.repeat(12)}</nav>`, "a:nth-of-type(12)");
    assert.match(nav, /nav has white-space: nowrap.*\{ white-space: normal \} in a trial that is no longer so/);
    const row = await said(".r{display:flex}button{white-space:nowrap}", `<div class="r">${"<button>Save all of the changes</button>".repeat(4)}<button id="last">Publish to everyone</button></div>`, "#last");
    assert.match(row, /white-space: nowrap.*\{ white-space: normal \}/);
    assert.doesNotMatch(row, /max-width/);
  });

  test("moved by right or bottom, hidden on purpose, and cut off on one side only", T, async () => {
    assert.match(await said(".tip{position:relative;right:-500px;width:200px}", '<div class="tip">words</div>', ".tip"), /moved 500 px by its right\..*\{ right: auto \} in a trial that is no longer so/);
    const sr = ".sr{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap;margin:-1px;clip:rect(0 0 0 0)}";
    assert.doesNotMatch(await said(sr, '<p>x</p><p><span class="sr">Skip to the main content</span></p>', ".sr"), /cut off|cannot wrap/);
    const clip = ".card{width:200px;height:40px;overflow-x:clip;margin:20px;padding-top:30px}.badge{height:30px;width:50px}";
    for (const selector of [".badge", ".card"]) assert.doesNotMatch(await said(clip, '<div class="card"><div class="badge">9</div></div>', selector), /cut off/);
  });

  test("a row that is short of far more than a box sticks out is the reason", T, async () => {
    const ctx = await page(".row{display:flex;width:400px}.side{width:200px;flex:none}.main{flex:1}.wide{width:280px;height:20px}", '<div class="row"><nav class="side">Menu</nav><section class="main"><div class="wide"></div></section></div>');
    assert.match((await why(ctx, { url: "page.html", selector: "section.main", width: 390 })).headline, /The items in div\.row need 480 px side by side/);
  });

  test("a finding of a stressed page is measured again", T, async () => {
    const ctx = await page("#box{width:700px;height:20px}", '<div id="box">words</div>');
    await runCheck(ctx, "chaos", { url: "page.html", selector: "#box", scenarios: ["normal"] });
    assert.doesNotMatch((await why(ctx, {})).headline, /cannot be measured again/);
  });
});
