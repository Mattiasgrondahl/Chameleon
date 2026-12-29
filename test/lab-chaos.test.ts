// Stress tests of a part: the smallest mix that breaks it, on both sample pages and on pages of their own.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import sharp from "sharp";
import { closeSharedBrowser, InputError } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";
import { stressTest } from "../src/checks/stress.js";
import type { Check } from "../src/checks/verdict.js";
import { slug } from "../src/front/checks-of.js";
import { allow } from "../src/front/grants.js";
import { loadPart } from "../src/front/part.js";

const SAMPLE = join(import.meta.dirname, "..", "examples", "playground");
const store = (process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-chaos-store-")));
const dirs: string[] = [store];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

interface Full extends CheckOutcome { checks: Check[]; mixes: { at: string; failed: string[]; behaviours?: boolean }[]; notTried: string[]; findings: { check: string; mix: string; cameBack: string; fine: string[] }[] }
interface Project { dir: string; ctx: CheckContext; stress: (spec: Record<string, unknown>) => Promise<{ r: CheckOutcome; full: Full; where: Record<string, unknown> }> }

async function projectIn(dir: string): Promise<Project> {
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u };
  return {
    dir, ctx,
    stress: async (spec) => {
      const r = await runCheck(ctx, "chaos", spec);
      const read = async (f: string) => JSON.parse(await readFile(join(ctx.outDir, f), "utf8"));
      return { r, full: r.needs ? (r as Full) : await read(r.file), where: r.run ? ((await read(`runs/${r.run}.json`)).where ?? {}) : {} };
    },
  };
}
async function sample(): Promise<Project> {
  const dir = await mkdtemp(join(tmpdir(), "di-chaos-"));
  dirs.push(dir);
  await cp(SAMPLE, dir, { recursive: true, filter: (f) => !/[\\/]\.d/.test(f) });
  return projectIn(dir);
}
/** A page of the test's own, with a yes for its part unless told otherwise. */
async function own(html: string, part: Record<string, unknown>, yes = true): Promise<Project> {
  const dir = await mkdtemp(join(tmpdir(), "di-chaos-"));
  dirs.push(dir);
  await mkdir(join(dir, "design-checks"));
  await writeFile(join(dir, "page.html"), html);
  await writeFile(join(dir, "design-checks", "box.json"), JSON.stringify({ version: 1, component: "box", url: "page.html", ...part }));
  const p = await projectIn(dir);
  if (yes) await allow(p.ctx, await loadPart(p.ctx, "box"));
  return p;
}
const failed = (full: Full) => full.checks.filter((c) => c.verdict === "fail").map((c) => c.id);
const verdictOf = (full: Full, id: string) => full.checks.find((c) => c.id === id)?.verdict;

describe("the sample pages", () => {
  test("Search is lost only at a narrow width, with an item selected and long names, all three together", async () => {
    const p = await sample();
    const { r, full, where } = await p.stress({ part: "inventory", widths: [390], states: ["selected"], scenarios: ["long-label"] });
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /^At 390 px, in the state "selected", with long names, #search cannot be seen.*Each of the three alone is fine, and so is every pair/);
    // Two widths, two states, two kinds of content: 8 mixes, and only the one with all three is broken.
    const looks = full.mixes.filter((m) => !m.behaviours);
    assert.equal(looks.length, 8);
    assert.deepEqual(looks.filter((m) => m.failed.length).map((m) => m.at), ['at 390 px, in the state "selected", with long names']);
    assert.equal(full.findings.find((f) => f.check === "search-visible")?.cameBack, "yes");
    assert.equal(full.findings.find((f) => f.check === "search-visible")?.fine.length, 6);
    assert.deepEqual(where["search-visible"], { width: 390, state: "selected", scenario: "long-label", check: "search-visible" });
    // What else the part file requires is reported too: the behaviour and the neighbours.
    for (const id of ["search-works", "still-hud", "still-shop"]) assert.equal(verdictOf(full, id), "pass", id);
    assert.deepEqual(r.next?.[0], { label: "See why", check: "why", spec: { part: "inventory", width: 390, state: "selected", scenario: "long-label" } });
    assert.ok(existsSync(join(p.ctx.outDir, "evidence", `${r.evidence[0]}.png`)));
  });

  test("a long message covers Save, and nothing is selected or typed that the part file does not name", async () => {
    const p = await sample();
    const { r, full } = await p.stress({ part: "settings", widths: [390], scenarios: ["long-label", "rtl"] });
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /^At 390 px, in the state "message", with long names, #save is covered by p#notice/);
    assert.deepEqual(failed(full), ["save-visible"]);
    // The page does not claim to support right-to-left text, so that is not tried.
    assert.ok(r.skipped?.some((s) => s.startsWith("rtl:")), r.skipped?.join("\n"));
    assert.ok(!full.mixes.some((m) => /right to left/.test(m.at)));
    // Without a failure, that gap is no pass either.
    const { r: gap } = await p.stress({ part: "settings", widths: [1280], states: [], scenarios: ["rtl"] });
    assert.equal(gap.verdict, "unknown");
    assert.match(gap.headline, /^Nothing broke in the 1 mix .*Rtl cannot be tried on this part/);
  });

  test("an item cannot be selected in an empty list: not tried, and no pass", async () => {
    const p = await sample();
    const { r, full } = await p.stress({ part: "inventory", widths: [1280], scenarios: ["empty-list"] });
    assert.equal(r.verdict, "unknown");
    // The empty list on its own was looked at, and is fine.
    assert.deepEqual(full.mixes.find((m) => /with an empty list/.test(m.at))?.failed, []);
    assert.ok(r.skipped?.some((s) => /1 mix: The state "selected" cannot be reached with empty-list/.test(s)), r.skipped?.join("\n"));
    assert.match(r.headline, /3 mixes .* 1 more was not tried/);
  });
});

// The panel is 720 px wide above 600 px. So it fits at 900, sticks out at 601 to 719, and fits again below.
const TICKET = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:16px/20px sans-serif}
#ticket{display:flex;width:720px;height:80px;padding:10px;background:#dde7f2}#buy{width:100px;margin-left:auto}
@media (max-width:600px){#ticket{width:auto}}</style><section id="ticket"><b>Night boat</b><button id="buy">Buy</button></section>`;
const TICKET_PART = { target: "#ticket", viewport: { width: 900, height: 400 }, play: { see: { "buy-visible": "#buy" } } };

describe("a page that is broken only between two widths", () => {
  test("widths on both sides are fine, and that is only said about them", async () => {
    const p = await own(TICKET, TICKET_PART, false);
    const { r } = await p.stress({ part: "box", widths: [390], scenarios: ["normal"] });
    assert.equal(r.verdict, "pass");
    assert.match(r.headline, /^Nothing broke in the 2 mixes/);
    assert.match(r.tested ?? "", /390, 900 px/);
    assert.ok(r.skipped?.includes("the widths in between"));
  });
  test("a width in between is reported as such, not as everything below it", async () => {
    const p = await own(TICKET, TICKET_PART, false);
    const { r, full, where } = await p.stress({ part: "box", widths: [390, 700], scenarios: ["normal"] });
    // The button spans 610 to 710 px, so at 700 px nine tenths of it can be seen.
    assert.match(r.headline, /^At 700 px, only 90% of #buy can be seen/);
    assert.match(full.checks.map((c) => c.detail).join("\n"), /#ticket reaches 20 px past the window/);
    assert.deepEqual(where["buy-visible"], { width: 700, check: "buy-visible" });
    assert.match(JSON.stringify(full.details.show), /Seen at 700 px, and not at 390 and 900 px\. So it breaks only in between/);
  });
  test("without a width, the ones where the page itself changes are looked at", async () => {
    const p = await own(TICKET, TICKET_PART);
    const { r } = await p.stress({ part: "box", scenarios: ["normal"] });
    assert.match(r.headline, /^At 601 px, #buy cannot be seen/);
  });
});

// "open" hides the footer. Open with a long name pushes Go out. A narrow window alone hides Help.
const PARTS = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:20px/24px monospace}
#card{display:flex;width:100%;height:60px;overflow:hidden;background:#eee}#name{display:none;flex:none;white-space:nowrap}.open #name{display:block}#go,#help,#open{flex:none;width:80px}
.open~#foot{display:none}@media (max-width:400px){#help{display:none}}</style>
<div id="card"><button id="help">Help</button><button id="open">Open</button><span id="name">Tea</span><button id="go">Go</button></div><p id="foot">Foot</p>
<script>document.getElementById("open").onclick=()=>document.getElementById("card").classList.add("open")</script>`;
const PARTS_PART = { target: "#card", viewport: { width: 600, height: 300 }, keep: ["#foot"], play: { states: { open: [{ op: "click", target: "#open" }] }, see: { "go-visible": "#go", "help-visible": "#help" }, text: ["#name"] } };

describe("what is needed for a failure", () => {
  test("independent failures keep their own smallest mix", async () => {
    const p = await own(PARTS, PARTS_PART);
    const { r, full, where } = await p.stress({ part: "box", widths: [390], scenarios: ["long-label"] });
    assert.equal(r.verdict, "fail");
    assert.deepEqual(where["go-visible"], { width: 600, state: "open", scenario: "long-label", check: "go-visible" });
    assert.deepEqual(where["help-visible"], { width: 390, check: "help-visible" });
    assert.deepEqual(where["still-foot"], { width: 600, state: "open", check: "still-foot" });
    // The mix of all three has all of these failures, and none of them needs it.
    assert.deepEqual(failed(full).filter((id) => id.includes("@")), []);
    assert.equal(full.mixes.length, 8);
  });
  test("what the owner did not allow is not tried", async () => {
    const p = await own(PARTS, PARTS_PART, false);
    const { r } = await p.stress({ part: "box" });
    assert.equal(r.needs, "permission");
    assert.match(r.headline, /design-inspector allow box/);
    assert.ok(!existsSync(p.ctx.outDir));
  });
});

// Meant to be like this: a row that scrolls sideways, and names that end in dots.
const RAIL = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:16px/20px sans-serif}
#rail{display:flex;gap:8px;width:260px;height:90px;overflow-x:auto;background:#eef}.t{flex:none;width:120px;height:60px;background:#ccd}.t span{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}</style>
<div id="rail">${["Fir", "Oak", "Elm"].map((n) => `<div class="t"><span>${n}</span></div>`).join("")}</div>`;
const RAIL_PART = { target: "#rail", viewport: { width: 800, height: 300 }, play: { text: [".t span"], list: { item: ".t", most: 30 } } };

describe("no failure, and no answer", () => {
  test("a scrolling row and names cut with dots are no failure", async () => {
    const p = await own(RAIL, RAIL_PART);
    const scenarios = ["long-label", "unbroken-label", "many-items", "one-item"];
    const { r, full } = await p.stress({ part: "box", widths: [390], scenarios });
    assert.equal(r.verdict, "pass", r.headline);
    // Two widths and five kinds of content, the normal one among them.
    assert.match(r.headline, /^Nothing broke in the 10 mixes/);
    assert.deepEqual(full.notTried, []);
    // A small budget leaves some out. That is no pass, and the rest is counted.
    const few = await p.stress({ part: "box", widths: [390], scenarios, budget: "quick" });
    assert.equal(few.r.verdict, "unknown");
    assert.match(few.r.headline, /the 8 mixes .* 2 more were not tried, so nothing is known about them/);
    assert.equal(few.full.notTried.length, 2);
    assert.deepEqual(few.r.next?.at(-1)?.spec, { part: "box", widths: [390], scenarios, budget: "standard" });
  });

  test("a part that is broken already is today's fault, not an effect of the test", async () => {
    const p = await own(RAIL.replace("overflow-x:auto", "overflow:hidden"), { ...RAIL_PART, play: { text: [".t span"] } });
    const { r, full } = await p.stress({ part: "box", widths: [390], scenarios: ["long-label"] });
    // Three items of 120 px and two gaps of 8 px in 260 px: 116 px too much.
    assert.match(r.headline, /^Already broken today, without any change: at the usual 800 px, content of #rail is cut off by 116 px/);
    assert.equal(failed(full).length, 1);
  });

  test("a step that is not possible in time is said, and is neither a pass nor a failure", async () => {
    const p = await own(PARTS, { ...PARTS_PART, play: { states: { stuck: [{ op: "waitVisible", target: "#never", timeoutMs: 200 }] } } });
    const { r, full } = await p.stress({ part: "box", widths: [600], scenarios: ["normal"] });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, /in the state "stuck": the page could not be brought there.*not possible within 200 ms/);
    assert.deepEqual(failed(full), []);
  });

  test("a failure that does not come back is not called one", async () => {
    let loads = 0;
    // Broken in the second load only: the normal look, the narrow one, and that one again.
    const server = createServer((q, a) => { a.setHeader("content-type", "text/html"); a.end(q.url === "/" ? (++loads === 2 ? TICKET.replace("width:auto", "width:800px") : TICKET) : ""); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const p = await own("", { ...TICKET_PART, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }, false);
      const { r, full } = await p.stress({ part: "box", widths: [390], scenarios: ["normal"] });
      assert.equal(r.verdict, "unknown");
      assert.deepEqual(failed(full), []);
      assert.match(r.headline, /failed once and not on a second look.*not repeatable/);
      assert.equal(loads, 3);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

const RESET = "*{box-sizing:border-box;margin:0}body{font:16px/20px monospace}button{font:inherit}";
/** A page whose part is #box, with a button that opens it. `click`: what else the click does. */
const boxed = (css: string, body: string, click = "") => `<!doctype html><meta charset="utf-8"><style>${RESET}${css}</style><div id="box"><button id="open">Open</button>${body}</div>
<script>const box=document.getElementById("box");${click.startsWith("draw") ? 'const draw=()=>{document.getElementById("list").innerHTML="<p class=i>A</p><p class=i>B</p>"};draw();' : ""}document.getElementById("open").onclick=()=>{box.classList.add("open");${click}}</script>`;
const boxedPart = (play: Record<string, unknown> = {}) => ({ target: "#box", viewport: { width: 1000, height: 600 }, play: { states: { open: [{ op: "click", target: "#open" }] }, ...play } });
const mixesOf = (full: Full) => full.findings.map((f) => `${f.mix}: ${f.check}`);
const PICTURE = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><rect width="100" height="40"/></svg>').toString("base64")}`;

describe("test content is really on the page", () => {
  const LIST = { see: { go: "#go" }, list: { item: ".i", most: 30 } };
  const css = "#box{width:300px;overflow:hidden}.open{height:100px}.i{height:20px}";
  test("a list the page draws again after the click was not tried", async () => {
    const p = await own(boxed(css, '<div id="list"></div><button id="go">Go</button>', "draw()"), boxedPart(LIST));
    const { r, full } = await p.stress({ part: "box", widths: [800], scenarios: ["many-items", "empty-list", "one-item"] });
    assert.equal(r.verdict, "unknown", r.headline);
    assert.ok(r.skipped?.some((s) => /2 mixes: many-items was not tried in the state "open": the page drew its own list again/.test(s)), r.skipped?.join("\n"));
    assert.equal(full.notTried.length, 6);
    // The same page that leaves its list alone is broken there.
    const q = await own(boxed(css, '<div id="list"><p class="i">A</p><p class="i">B</p></div><button id="go">Go</button>'), boxedPart(LIST));
    assert.match((await q.stress({ part: "box", widths: [800], scenarios: ["many-items"] })).r.headline, /^At the usual 1000 px, in the state "open", with many items in the list, #go cannot be seen/);
  });
  test("what follows a list is pushed by the new items", async () => {
    const p = await own(boxed("#box{position:relative;width:300px;min-height:300px}#open{display:none}.i{height:20px}#add{display:block;height:30px}#ad{position:absolute;top:115px;left:0;width:300px;height:40px;background:#fa0}",
      '<p class="i">A</p><p class="i">B</p><button id="add">Add</button><aside id="ad">Ad</aside>'), { ...boxedPart(), play: { see: { add: "#add" }, list: { item: ".i", most: 6 } } });
    assert.match((await p.stress({ part: "box", widths: [800], scenarios: ["many-items"] })).r.headline, /with many items in the list, #add is covered by aside#ad/);
  });
  test("a picture with other sources goes missing too, and what the page shows instead stays", async () => {
    // Without the picture the box is 60 px high and Go is cut off.
    const low = "#box{width:300px}#cut{height:70px;overflow:hidden;display:flex;flex-wrap:wrap}#cut img,#cut p{width:300px;display:block}";
    const pic = `<div id="cut"><picture><source srcset="${PICTURE}"><img alt="" src="${PICTURE}" onload="this.dataset.there=1" onerror="document.getElementById('go').hidden=true"></picture></div><button id="go">Go</button>`;
    const part = (images: string) => boxedPart({ images, see: { go: "#go" } });
    for (const images of ["#cut img", "#cut picture"]) {
      const p = await own(boxed(low, pic), part(images));
      assert.match((await p.stress({ part: "box", widths: [800], states: [], scenarios: ["missing-images"] })).r.headline, /^At the usual 1000 px, with pictures missing, #go is hidden/, images);
    }
    // This page has a second picture for that case, once. A visitor never sees the first one missing.
    const fall = `<div id="cut"><img alt="" src="${PICTURE}" onerror="if(!this.dataset.used){this.dataset.used=1;this.src='${PICTURE}#b'}else document.getElementById('go').hidden=true"></div><button id="go">Go</button>`;
    const q = await own(boxed(low, fall), part("#cut img"));
    assert.equal((await q.stress({ part: "box", widths: [800], scenarios: ["missing-images"] })).r.verdict, "pass");
    // A frame that holds no picture at all is nothing to try.
    const none = await own(boxed(low, '<div id="cut"></div><button id="go">Go</button>'), part("#cut"));
    assert.match((await none.stress({ part: "box", widths: [800], states: [], scenarios: ["missing-images"] })).r.skipped!.join("\n"), /missing-images was not tried: nothing on the page matches/);
  });
  test("larger text is 1.3 times as large, also for what a click adds", async () => {
    // Eight letters of 16 px are 70 px wide, 92 px at 1.3 times, and 119 px when that is done twice.
    const p = await own(boxed("#box{width:300px}#more b,#more small,#more i{display:block;overflow:hidden;white-space:nowrap;font-weight:400}#more b{width:105px}#more small{font-size:.5em;width:60px}#more i{font-size:20px;line-height:30px;width:125px}", '<div id="more"></div>',
      'document.getElementById("more").innerHTML="<b>12345678</b><small>12345678</small><i>12345678</i>"'), boxedPart());
    const { r } = await p.stress({ part: "box", widths: [800], scenarios: ["large-text"] });
    assert.equal(r.verdict, "pass", r.headline);
    const q = await own(boxed("#box{width:300px}#more i{display:block;overflow:hidden;white-space:nowrap;font-size:20px;line-height:30px;width:100px}", '<div id="more"></div>', 'document.getElementById("more").innerHTML="<i>12345678</i>"'), boxedPart());
    assert.match((await q.stress({ part: "box", widths: [800], scenarios: ["large-text"] })).r.headline, /in the state "open", with larger text, content of i is cut off/);
  });
});

describe("one fault, one name", () => {
  test("a name that is cut keeps apart what it stands for, and a short one stays as it is", () => {
    assert.equal(slug("cut-off|#ticket .buy"), "cut-off-ticket-buy");
    assert.equal(slug("a".repeat(40)), "a".repeat(40));
    const [a, b] = ["from", "to"].map((x) => slug(`cut-off|#checkout-summary-delivery-harbour-${x}`));
    assert.notEqual(a, b);
    assert.ok(a.length <= 40 && /^cut-off-checkout-summary-delivery-[0-9a-f]{6}$/.test(a), a);
    assert.notEqual(slug("#名前"), slug("#住所"));
  });
  test("two faults with long names are both told", async () => {
    const id = "checkout-summary-delivery-harbour";
    const p = await own(boxed(`#box p{overflow:hidden;white-space:nowrap}#${id}-from{width:60px}#${id}-to{width:250px}@media(max-width:400px){#${id}-to{width:40px}}`, `<p id="${id}-from">Bergen harbour</p><p id="${id}-to">Tromso harbour</p>`), boxedPart());
    const { full } = await p.stress({ part: "box", widths: [390], states: [], scenarios: ["normal"] });
    assert.deepEqual(full.findings.map((f) => f.mix), ["at the usual 1000 px", "at 390 px"]);
  });
  test("a class that a click changes, or a longer list, does not make a second fault", async () => {
    const css = "#box{width:300px}.t,.p{overflow:hidden;white-space:nowrap}.i{width:80px}@media(max-width:400px){.t{width:80px}.p{width:20px}}";
    const p = await own(boxed(css, '<p class="t">Night boat to the north</p><div class="i"><p class="p">$12.00</p></div><div class="i"><p class="p">$14.00</p></div>', 'document.querySelector(".t").classList.add("picked")'), boxedPart({ list: { item: ".i", most: 5 } }));
    const { full } = await p.stress({ part: "box", widths: [390], scenarios: ["many-items"] });
    assert.deepEqual(mixesOf(full), ["at 390 px: layout-cut-off-p-t", "at 390 px: layout-cut-off-div-i-nth-of-type-1-p-p", "at 390 px: layout-cut-off-div-i-nth-of-type-2-p-p"]);
  });
  test("another element of the same kind that breaks only after the click is a fault of its own", async () => {
    const css = "#box{width:300px}#box p{overflow:hidden;white-space:nowrap}.late{display:none}.open .late{display:block}@media(max-width:400px){.a,.b,.open .late{width:60px}.b{width:auto}.open .b{width:60px}}";
    const p = await own(boxed(css, '<p class="a">Night boat</p><p class="b">Day boat to Bergen</p><p class="late">Morning boat</p>'), boxedPart());
    const { full } = await p.stress({ part: "box", widths: [390], scenarios: ["normal"] });
    assert.deepEqual(mixesOf(full).map((m) => m.replace(/-nth.*/, "")), ["at 390 px: layout-cut-off-p-a", 'at 390 px, in the state "open": layout-cut-off-p-b', 'at 390 px, in the state "open": layout-cut-off-p-late']);
  });
  test("a neighbour whose class changes too does not hide a fault", async () => {
    // The first line is broken from the start, the second only after the click. The click changes the class of both.
    const css = "#box{width:300px}#box p{overflow:hidden;white-space:nowrap}.a,.was.b{width:60px}";
    const p = await own(boxed(css, '<p class="a">Night boat</p><p class="b">Day boat to Bergen</p>', 'for(const x of ["a","b"])document.querySelector("."+x).className="was "+x'), boxedPart());
    const { full } = await p.stress({ part: "box", widths: [800], scenarios: ["normal"] });
    assert.deepEqual(full.findings.map((f) => f.mix), ["at the usual 1000 px", 'at the usual 1000 px, in the state "open"']);
  });
  test("faults past the eight that are listed are counted", async () => {
    const lines = Array.from({ length: 11 }, (_, i) => `<p id="l${i}">Night boat to Bergen</p>`).join("");
    const p = await own(boxed("#box{width:300px}@media(max-width:400px){#box p{width:60px;overflow:hidden;white-space:nowrap}}", lines), boxedPart());
    const { r } = await p.stress({ part: "box", widths: [390], states: [], scenarios: ["normal"] });
    assert.ok(r.notes?.some((n) => /^3 more layout problems in one look are not listed/.test(n)), r.notes?.join("\n"));
  });
  test("a menu that is only there on a phone is tried on a phone", async () => {
    const css = "#box{height:300px;position:relative;overflow:hidden}#open,#menu{display:none}#menu{position:absolute;left:300px;top:50px;width:200px}@media(max-width:600px){#open,.open #menu{display:block}}";
    const steps = { open: [{ op: "click", target: "#open", timeoutMs: 2_000 }] };
    const p = await own(boxed(css, '<div id="menu">Account settings</div>'), { ...boxedPart(), play: { states: steps } });
    const { r, full } = await p.stress({ part: "box", widths: [390], scenarios: ["large-text"] });
    assert.match(r.headline, /^At 390 px, in the state "open", content of #box is cut off/);
    // Larger text was not tried with the state where the menu is not there.
    assert.deepEqual(full.notTried, ['at the usual 1000 px, in the state "open"', 'at the usual 1000 px, in the state "open", with larger text']);
    assert.match(full.checks.find((c) => c.id === "reach-1000-px-open")!.detail, /could not be brought there.* At 390 px it could\.$/);
  });
  test("a part to keep that a click pushes half out of the window is not still there", async () => {
    const p = await own(boxed("#box{width:300px;height:60px}#foot{height:40px;background:#ccd}.open~#foot{width:500px;margin-left:700px}", "").replace("<script>", '<p id="foot">Foot</p><script>'), { ...boxedPart(), keep: ["#foot"] });
    const { r, full } = await p.stress({ part: "box", widths: [800], scenarios: ["normal"] });
    assert.equal(verdictOf(full, "still-foot"), "fail", r.headline);
    assert.match(r.headline, /in the state "open", only 60% of #foot can be seen/);
  });
});

describe("the older check at many widths", () => {
  const at = { version: 1 as const, height: 400, widths: [], budget: 30, exhaustive: false, steps: [] };
  test("a page that is too wide is one range, and only a width without a problem is shown as fine", async () => {
    // Up to 599 px the wide box is another one, and at 700 px a title is still cut off.
    const html = `<!doctype html><style>${RESET}#a,#b{height:20px}#a{width:640px}#b{width:580px}#t{overflow:hidden;white-space:nowrap;width:40px}@media(min-width:560px){#a{width:auto}#b{width:660px}}</style><main id="m"><div id="a"></div><div id="b"></div><p id="t">Night boat</p></main>`;
    const p = await own(html, { target: "#m" }, false);
    const r = await stressTest(p.ctx, { ...at, url: "page.html", from: 320, to: 760 });
    const wide = r.ranges.filter((x) => /wider/.test(x.detail));
    assert.deepEqual(wide.map((x) => [x.from, x.to, x.exactTo]), [[320, 658, true]]);
    assert.match(wide[0].detail, /^The page is up to 320 px wider than the window: #a reaches past it\.$/);
    // The window is 320 by 400 px. Two of them next to each other are wider than high.
    const two = async (id: string) => { const m = await sharp(join(p.ctx.outDir, "evidence", `${id}.png`)).metadata(); return m.width! > m.height!; };
    // The title is cut off everywhere, so there is no fine width to show.
    assert.equal(await two(r.evidence[0]), false);
    await writeFile(join(p.dir, "good.html"), html.replace("width:40px", "width:200px"));
    const good = await stressTest(p.ctx, { ...at, url: "good.html", from: 320, to: 760 });
    assert.equal(await two(good.evidence[0]), true);
  });
  test("a selector that names no single element is bad input", async () => {
    const p = await own(TICKET, TICKET_PART, false);
    await assert.rejects(stressTest(p.ctx, { ...at, url: "page.html", from: 320, to: 400, selector: "#nosuch" }), InputError);
  });
});

describe("how it is asked", () => {
  test("a recipe brings the conditions, and cannot leave a required check out", async () => {
    const p = await own(PARTS, PARTS_PART);
    await mkdir(join(p.dir, "design-checks", "recipes"));
    const recipe = { schemaVersion: 1, name: "narrow", targetKey: "box", task: "chaos", viewports: [{ width: 390, height: 500 }], states: ["open"], scenarios: ["normal"], requiredChecks: ["still-foot"], budget: "quick" };
    await writeFile(join(p.dir, "design-checks", "recipes", "narrow.json"), JSON.stringify(recipe));
    await writeFile(join(p.dir, "design-checks", "recipes", "other.json"), JSON.stringify({ ...recipe, name: "other", task: "check" }));
    const files = async () => (await readdir(p.dir, { recursive: true })).filter((f) => !f.startsWith(".out")).sort();
    const before = await files();
    const { r, full, where } = await p.stress({ recipe: "narrow" });
    assert.match(r.headline, /#foot disappeared/);
    assert.deepEqual(where["help-visible"], { width: 390, height: 500, check: "help-visible" });
    for (const id of ["layout", "go-visible"]) assert.equal(verdictOf(full, id), "pass", id);
    await assert.rejects(p.stress({ recipe: "other" }), InputError);
    await assert.rejects(p.stress({ part: "box", states: ["closed"] }), /no state "closed"/);
    // It writes a report and nothing else: no baseline, no record, no change to the page.
    assert.deepEqual(await files(), before);
    assert.ok(!(await readdir(p.ctx.outDir, { recursive: true })).some((f) => /baseline|approved/.test(f)));
  });
  test("a page without a part file is tried at widths only", async () => {
    const p = await own(TICKET, TICKET_PART, false);
    const { r } = await p.stress({ url: "page.html", selector: "#ticket", widths: [590, 730] });
    // Above 600 px the part is 720 px wide. One pixel past the window is not counted, so 718 is the last width that is too narrow.
    // First the button reaches out as well, and from 709 px only the part: that is still one break.
    assert.match(r.headline, /From 601 to 718 px: The page is up to 119 px wider/);
    assert.equal((await p.stress({ url: "page.html", scenarios: ["long-label"] })).r.needs, "input");
    assert.equal((await p.stress({})).r.needs, "target");
  });
});
