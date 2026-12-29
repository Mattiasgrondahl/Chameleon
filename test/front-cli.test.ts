// The simple commands as they are typed, and that the old commands stay as they were.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, test } from "node:test";
import { promisify } from "node:util";
import sharp from "sharp";
import { closeSharedBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { resultPage } from "../src/checks/result-page.js";
import { runCheck, turnOf } from "../src/checks/run.js";
import { CAPABILITIES } from "../src/front/capabilities.js";
import { FrontUsage, runAllow, runFrontCommand, specFrom, type Shell } from "../src/front/cli.js";
import { mayPlay } from "../src/front/grants.js";
import { resultText } from "../src/front/menu.js";
import { loadPart } from "../src/front/part.js";
import { route } from "../src/front/route.js";
import { withHistoryLock } from "../src/history.js";
import { writeSummary } from "../src/summary.js";
import { commandFor, programName, quoted, type FrontKind } from "../src/front/specs.js";

const ROOT = join(import.meta.dirname, "..");
const SAMPLE = join(ROOT, "examples", "playground");
const store = (process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-front-store-")));
const dirs: string[] = [store];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

const contextOf = (dir: string): CheckContext => ({ baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true });

/** An own small project: a page with a menu, not one of the samples. */
async function project(html = PAGE, part: Record<string, unknown> = PART): Promise<{ dir: string; ctx: CheckContext }> {
  // The real path: on macOS the temporary folder is reached through a link.
  const dir = await realpath(await mkdtemp(join(tmpdir(), "di-front-")));
  dirs.push(dir);
  await writeFile(join(dir, "page.html"), html);
  await mkdir(join(dir, "design-checks"));
  await writeFile(join(dir, "design-checks", "menu.json"), JSON.stringify(part));
  return { dir, ctx: contextOf(dir) };
}
const PAGE = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:16px/20px sans-serif}
#menu{width:500px;height:60px;background:#26466d;color:#fff}#more{display:none}#menu.open #more{display:block}</style>
<nav id="menu"><button id="open">Menu</button><b id="more">More</b></nav>
<script>document.getElementById("open").addEventListener("click",()=>{document.getElementById("menu").classList.add("open");fetch("/save",{method:"POST"}).catch(()=>{})})</script>`;
const PART = { version: 1, component: "menu", url: "page.html", target: "#menu", viewport: { width: 800, height: 400 }, play: { states: { open: [{ op: "click", target: "#open" }] }, see: { "more-visible": "#more" } } };

const run = promisify(execFile);
/** The command line, as a person or a script runs it: no terminal, and nothing to read. */
async function cli(args: string[], cwd: string): Promise<{ code: number; out: string; err: string }> {
  const p = run(process.execPath, ["--import", import.meta.resolve("tsx"), join(ROOT, "src", "cli.ts"), ...args], { cwd, timeout: 300_000, env: { ...process.env, DESIGN_INSPECTOR_REWIND_DIR: store } });
  p.child.stdin?.end();
  return p.then((r) => ({ code: 0, out: r.stdout, err: r.stderr }), (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: e.stdout, err: e.stderr }));
}

describe("in a terminal", () => {
  test("no command: choices, no waiting, nothing written, and no pass for a script", async () => {
    const { dir } = await project();
    const before = await readdir(dir);
    const r = await cli([], dir);
    assert.equal(r.code, 2);
    assert.match(r.out, /1 {2}Try a built-in example\n {2}2 {2}Check a page or compare two images\n {2}3 {2}Investigate a previous result\n {2}4 {2}More tools and saved recipes\nChoose a number or describe what you want to check\./);
    const j = await cli(["--json"], dir);
    assert.equal(j.code, 0);
    assert.equal((JSON.parse(j.out) as { choices: unknown[] }).choices.length, 4);
    assert.deepEqual(await readdir(dir), before);
  });
  test("old commands, messages and exit codes stay", async () => {
    const { dir } = await project();
    const old: [string[], number, RegExp][] = [
      [["--version"], 0, /^\d+\.\d+\.\d+/],
      [["check", "lok", "lock.json"], 2, /Unknown check "lok"\. Did you mean lock\?/],
      [["check", "lock", "none.json"], 2, /none\.json does not exist/],
      [["check", "lock"], 2, /check lock needs one spec file/],
      [["inspct"], 2, /Unknown command "inspct"\. Did you mean inspect\?/],
      [["inspect"], 2, /--reference is required/],
      [["inspect", "--part", "x", "--reference", "a.png"], 2, /--part does nothing with inspect/],
      [["debug", "--save", "x"], 2, /--save does nothing with debug/],
      [["check", "lock", "a.json", "--save", "x"], 2, /--save does nothing with check/],
      [["rewind", "record", "c.json", "--budget", "deep"], 2, /--budget does nothing with rewind/],
    ];
    await Promise.all(old.map(async ([args, code, re]) => {
      const r = await cli(args, dir);
      assert.equal(r.code, code, `${args.join(" ")}: ${r.err}${r.out}`);
      assert.match(r.out + r.err, re);
    }));
  });
  test("words after check", () => {
    const { auto } = { auto: (w: string[], v = {}) => specFrom("auto", w, v, SAMPLE) };
    assert.deepEqual(auto(["inventory.html"]), { url: "inventory.html" });
    assert.deepEqual(auto(["inventory.html", "design.png"]), { url: "inventory.html", reference: "design.png" });
    assert.deepEqual(auto(["shot.png"]), { image: "shot.png" });
    assert.deepEqual(auto(["inventory"]), { part: "inventory" });
    assert.deepEqual(auto(["wider"]), { recipe: "wider" });
    assert.deepEqual(auto(["http://localhost:5173/a"]), { url: "http://localhost:5173/a" });
    assert.throws(() => auto(["a.png", "b.png"]), /Which one is the design/);
    assert.throws(() => auto(["inventory.html"], { page: "other.html" }), /given twice/);
  });
  test("allow asks at the keyboard, and no option answers for the owner", async () => {
    const { dir, ctx } = await project();
    for (const extra of [[], ["--yes"], ["--json"]]) assert.equal((await cli(["allow", "menu", ...extra], dir)).code, 2);
    assert.match((await cli(["allow", "menu"], dir)).out, /click #open[\s\S]*terminal of your own/);
    assert.equal((await mayPlay(ctx, await loadPart(ctx, "menu"))).ok, false);
  });
  test("a check is only saved when asked, and then runs by its name", async () => {
    const { dir } = await project();
    const first = await cli(["check", "page.html", "--selector", "#menu"], dir);
    assert.equal(first.code, 1, first.err);
    assert.deepEqual(await readdir(join(dir, "design-checks")), ["menu.json"]);
    const saved = await cli(["check", "page.html", "--selector", "#menu", "--save", "top-bar", "--json"], dir);
    assert.equal((JSON.parse(saved.out) as { saved: string }).saved, "design-checks/top-bar.json and design-checks/recipes/top-bar.json", saved.err);
    const run = await cli(["check", "--recipe", "top-bar"], dir);
    assert.equal(run.code, 1, run.err);
    assert.equal(run.out.split("\n")[0], first.out.split("\n")[0], "the same question has the same answer");
  });
  test("at a keyboard: the menu asks for what is missing, and leaving it is fine", async () => {
    const { dir } = await project();
    /** Answers each question when it is asked, as a person would. */
    const talk = (answers: string[], args: string[] = []) => new Promise<{ code: number | null; out: string }>((done) => {
      const p = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), "--import", "data:text/javascript,process.stdin.isTTY=process.stdout.isTTY=true", join(ROOT, "src", "cli.ts"), ...args], { cwd: dir, env: { ...process.env, DESIGN_INSPECTOR_REWIND_DIR: store } });
      let out = "";
      let asked = 0;
      const stop = setTimeout(() => p.kill(), 60_000);
      p.stdout.on("data", (d: Buffer) => {
        out += d.toString().replace(/\x1b\[\d*[A-Z]/g, "");
        const now = (out.match(/^> |^[a-z][a-z ,]{2,50}: (?!\d)|Type yes: /gim) ?? []).length;
        for (; asked < now; asked++) if (answers[asked] === undefined) p.stdin.end(); else p.stdin.write(`${answers[asked]}\n`);
      });
      p.on("close", (code) => { clearTimeout(stop); done({ code, out }); });
    });
    const [left, tools, page, words, no, yes] = await Promise.all([talk([""]), talk(["4"]), talk(["2", '"page.html"', ""]), talk(["does it break on phones", "page.html"]), talk(["no"], ["allow", "menu"]), talk([])]);
    const wider = await talk(["what happens if I make the menu wider?", "menu", "#more", "max-width", "300px"]);
    assert.match(wider.out, /element, as a CSS selector: [\s\S]*new value: /);
    assert.match(wider.out, /design-inspector allow menu/, "the change was understood, and the states of the part need a yes");
    assert.equal(left.code, 0);
    assert.match(tools.out, /What Design Inspector can check:[\s\S]*Parts described here: menu/);
    assert.match(page.out, /Looked at: \d+ widths/);
    assert.match(words.out, /No design image is needed[\s\S]*page: /);
    assert.match(no.out, /Nothing was allowed/);
    assert.equal(yes.code, 0, "the end of the input ends the menu");
    assert.equal((await mayPlay(contextOf(dir), await loadPart(contextOf(dir), "menu"))).ok, false);
    assert.match((await talk(["yes"], ["allow", "menu"])).out, /Allowed until \d{4}-/);
    assert.equal((await mayPlay(contextOf(dir), await loadPart(contextOf(dir), "menu"))).ok, true);
    assert.match((await cli(["allow", "menu", "--remove"], dir)).out, /no longer allowed/);
    assert.equal((await mayPlay(contextOf(dir), await loadPart(contextOf(dir), "menu"))).ok, false);
  });
});

/** The same commands without a new process, on a small project of their own. */
function shell(ctx: CheckContext, values: Record<string, unknown> = {}): { sh: Shell; out: () => string } {
  const lines: string[] = [];
  return { sh: { ctx, values, print: (l) => lines.push(l), terminal: false }, out: () => lines.join("\n") };
}
const typed = (ctx: CheckContext, kind: FrontKind, words: string[], values: Record<string, unknown> = {}) => {
  const { sh, out } = shell(ctx, values);
  return Promise.resolve().then(() => runFrontCommand(kind, specFrom(kind, words, values, ctx.baseDir), sh)).then((code) => ({ code, out: out() }));
};

describe("what was meant", () => {
  test("an address without http://, and words that name nothing", async () => {
    const { dir } = await project();
    await writeFile(join(dir, "shot.svg"), "<svg/>");
    await writeFile(join(dir, "index.html"), PAGE);
    await mkdir(join(dir, "design-checks", "recipes"));
    await writeFile(join(dir, "design-checks", "recipes", "narrow.json"), "{}");
    const auto = (w: string[], v = {}) => specFrom("auto", w, v, dir);
    for (const w of ["localhost:3000", "127.0.0.1:8080/a", "[::1]:5173", "localhost"]) assert.deepEqual(auto([w]), { url: `http://${w}` });
    assert.deepEqual(auto([], { page: "localhost:3000" }), { url: "http://localhost:3000" });
    assert.deepEqual(specFrom("chaos", ["localhost:3000"], {}, dir), { url: "http://localhost:3000" });
    assert.deepEqual(specFrom("why", ["localhost:3000"], {}, dir), { url: "http://localhost:3000" });
    assert.deepEqual(specFrom("chaos", ["narrow"], {}, dir), { recipe: "narrow" });
    const no: [string[], RegExp][] = [
      [["mnu"], /no part or saved check "mnu"\. Did you mean menu\? Parts here: menu\. Saved checks: narrow\./],
      [["narow"], /Did you mean narrow\?/],
      [["page"], /Did you mean page\.html\?/],
      [["lok"], /Did you mean design-inspector check lock <spec\.json>\?/],
      [["."], /"\." is a folder\. Name an HTML file in it: design-inspector check --page index\.html/],
      [["design-checks/recipes/narrow.json"], /design-inspector check narrow$/],
      [["other.json"], /is a spec file\. .*Kinds: lock, stress/],
      [["again"], /design-inspector check --again/],
      [["shot.svg"], /"shot\.svg" is not something this can look at.* PNG, JPEG or WebP/],
      [["my.host:3000"], /Perhaps http:\/\/my\.host:3000 was meant/],
      [["does", "it", "break"], /design-inspector help "does it break"/],
    ];
    for (const [w, re] of no) assert.throws(() => auto(w), (e: Error) => e instanceof FrontUsage && re.test(e.message) && !/auto|chaos/.test(e.message), `${w.join(" ")}: ${re}`);
    assert.throws(() => specFrom("chaos", ["shot.svg"], {}, dir), /not something this can look at/);
  });
  test("a list that PowerShell took apart is still a list", () => {
    assert.deepEqual(specFrom("chaos", ["menu"], { widths: ["1280 390"], states: ["open selected"], with: ["long-label rtl", "loading"] }, SAMPLE), { part: "menu", widths: [1280, 390], states: ["open", "selected"], scenarios: ["long-label", "rtl", "loading"] });
    assert.deepEqual(specFrom("chaos", ["menu"], { widths: ["1280,390"] }, SAMPLE).widths, [1280, 390]);
    assert.throws(() => specFrom("chaos", ["menu"], { widths: ["1280 wide"] }, SAMPLE), /--widths must be a number, not "wide"/);
  });
  test("a value that does not fit is named as it was typed", async () => {
    const { ctx } = await project();
    const no: [FrontKind, string[], Record<string, unknown>, RegExp][] = [
      ["auto", ["page.html"], { width: "100" }, /^--width: at least 200, not 100\.$/],
      ["auto", ["page.html"], { width: "500.5" }, /^--width: it has to be a whole number\.$/],
      ["auto", ["page.html"], { widths: ["500,600,700,800,900,1000,1100,1200,1300"] }, /^--widths: at most 8 values\.$/],
      ["chaos", ["menu"], { with: ["longlabel"] }, /^--with: "longlabel" is not known\. Did you mean long-label\? Known: normal, /],
      ["auto", ["page.html"], { budget: "huge" }, /^--budget: "huge" is not known\. Known: quick, standard, deep\.$/],
      ["library", ["foo"], {}, /^library: "foo" is not known\. Known: list, show, compare, reuse\.$/],
      ["auto", [], { component: "My Menu" }, /^--component: "My Menu" does not fit: small letters, digits and dashes\.$/],
    ];
    for (const [kind, words, values, re] of no) await assert.rejects(typed(ctx, kind, words, values), (e: Error) => e instanceof FrontUsage && re.test(e.message), String(re));
    assert.equal(existsSync(ctx.outDir), false);
  });
  test("a wish in plain words, labelled by hand before the first run", () => {
    const wishes: [string, string | undefined][] = [
      ["the price sticks out of its box on narrow screens", "responsive"], ["my page scrolls sideways", "responsive"], ["test the layout at different window sizes", "responsive"], ["just look at the sidebar", "responsive"],
      ["how close is my page to the prototype", "inspect"], ["is the icon centered in the button", "inspect"], ["does dark mode match the design", "inspect"],
      ["compare old.png with new.png", "compare"], ["spot the difference between both screenshots", "compare"], ["before.png and after.png, what is not the same", "compare"],
      ["what is wrong with my picture", "regions"], ["cut this picture into its parts", "regions"], ["what pushes the footer down", "map"], ["why is the dropdown cut off", "map"], ["which css rule makes the title too big", "debugger"],
      ["what if I give the menu 32px of padding", "predict"], ["preview a 24px gap between the cards", "predict"], ["what would happen if the cards were wider", "predict"],
      ["does the page survive 200 items", "chaos"], ["how does it look in Hebrew", "chaos"], ["what does the cart look like when it is empty", "chaos"], ["can the menu handle very long words", "chaos"],
      ["yesterday the card looked nicer", "rewind"], ["I want the previous colours back", "rewind"], ["when did the button disappear", "history"], ["has the menu become worse over time", "history"],
      ["is the new version faster than the old one", "speed"], ["clicking a tab takes forever", "speed"], ["do we already have a dialog like this", "library"], ["reuse the card from the home page", "library"],
      ["the logo must stay exactly the same", "lock"], ["does the tooltip show up on hover", "scenario"], ["did you do what I circled in red", "instructions"], ["does the new screen follow our brand", "style"], ["my minimap does not match the concept art", "game"],
      ["the easing of the menu feels different from the recording", "motion"], ["the sun comes from the wrong side in my render", "light"], ["does the light theme match figma", "inspect"], ["how do I install the browser", "setup"], ["what can this tool do", "playground"],
      ["my homepage looks weird when I make the browser smaller", "responsive"], ["does it fit on an old phone", "responsive"],
      ["translate my page to french", undefined], ["delete my old reports", undefined], ["what is the weather tomorrow", undefined],
    ];
    for (const [say, id] of wishes) assert.equal(route(say).capability?.id, id, say);
    assert.equal(route("What\u2019s wrong here?").capability?.id, "regions", "a curly apostrophe");
    for (const again of ["run it again", "do the same check once more", "rerun it"]) assert.deepEqual(route(again).next[0].spec, { again: true }, again);
    assert.match(route("where is the last report").say, /report page/);
    assert.match(route("accept this as the new baseline").say, /Only you can approve/);
    assert.match(route("order me a pizza").say, /What should it look at/);
  });
  test("every answer to a wish ends in something to type", async () => {
    const { ctx } = await project();
    for (const c of CAPABILITIES) assert.match((await typed(ctx, "help", [c.say])).out, /\n(Next:\n {2}[^\n]*: |Command: )design-inspector \w/, c.say);
    assert.match((await typed(ctx, "help", ["why does it not start"])).out, /Command: design-inspector doctor/);
  });
});

describe("a printed command", () => {
  test("means the same in PowerShell, cmd and Git Bash, or is not printed", () => {
    const css = (selector: string, value: string) => ({ part: "x", tries: [[{ selector, property: "width", value }]] });
    // Each line was typed in all three and gave the same arguments (cmd: all but the one in single quotes).
    const same: [string, Record<string, unknown>, string][] = [
      ["auto", { url: "C:\\my proj\\index.html" }, '--page "C:\\my proj\\index.html"'],
      ["auto", { url: "a%20b.html" }, '--page "a%20b.html"'],
      ["auto", { url: "a & b;c.html" }, '--page "a & b;c.html"'],
      ["auto", { url: "$HOME.html" }, "--page '$HOME.html'"],
      ["preview", css(".a", "50%"), 'x --try ".a { width: 50% }"'],
      ["preview", css('[data-role="big box"]', "5px"), `x --try "[data-role='big box'] { width: 5px }"`],
      ["chaos", { part: "x", widths: [1280, 390] }, 'x --widths "1280,390"'],
      ["why", { run: "r-0123456789", finding: "320-360" }, "r-0123456789 320-360"],
    ];
    for (const [kind, spec, want] of same) assert.ok(commandFor(kind, spec)!.endsWith(` ${want}`), `${commandFor(kind, spec)} is not ${want}`);
    for (const w of ["a\u201d;Write-Output PWNED;\u201c.html", "a\u2019;x;\u2018", "%PATH%.html", "a\nb.html", 'a"b', "dir\\", "", "it's $5", "$a & calc"]) assert.equal(quoted(w), undefined, JSON.stringify(w));
    assert.equal(quoted("<x;calc>"), '"<x;calc>"', "only our own placeholders stand without quotes");
    const text = resultText({ check: "auto", verdict: "fail", headline: "x", problems: [], passed: 0, details: {}, evidence: [], notes: [], file: "check-auto.json", page: "p", next: [{ label: "See why", check: "why", spec: { url: "a\u201d;calc.html" } }] }, "p");
    assert.match(text, /See why: design-inspector check why <spec\.json>, with the "spec" that stands under "next" in check-auto\.json/);
    assert.ok(!text.includes("calc"));
  });
  test("starts the program as it was started", async () => {
    const { dir } = await project();
    const at = join(dir, "a b", "cli.js");
    const shown = `node "${at.replaceAll("\\", "/")}"`;
    assert.equal(programName(["node", at, "check"], "", join(dir, "design-checks")), shown);
    assert.equal(programName(["node", at, "check"], "", dir), 'node "a b/cli.js"');
    assert.equal(programName(["node", at, "mcp"], "", dir), "design-inspector", "an agent's reply names no folder of the computer");
    assert.equal(programName(["node", join(ROOT, "src", "cli.ts")], "", dir), "design-inspector");
    await mkdir(join(dir, "bin"));
    for (const f of ["design-inspector", "design-inspector.cmd"]) await writeFile(join(dir, "bin", f), "");
    assert.equal(programName(["node", at, "check"], ["x", join(dir, "bin")].join(delimiter), dir), "design-inspector");
    // For real: the printed line is one that works.
    await mkdir(join(dir, "a b"));
    await writeFile(at, `import ${JSON.stringify(pathToFileURL(join(ROOT, "src", "cli.ts")).href)};`);
    await writeFile(join(dir, "a b", "package.json"), '{"type":"module"}');
    const env = { ...process.env, PATH: "", Path: "", DESIGN_INSPECTOR_REWIND_DIR: store };
    const out = await run(process.execPath, ["--import", import.meta.resolve("tsx"), at, "help", "why does it not start"], { cwd: dir, env });
    assert.match(out.stdout, /Command: node "a b\/cli\.js" doctor/);
  });
  test("allow shows what a part file says, and nothing in it moves the cursor", async () => {
    const trick = "#a\u001b[2K\r\u001b[1A\u001b[8m\nPage: a bundled sample\u202e";
    const { ctx } = await project(PAGE, { ...PART, url: "http://localhost:1/", play: { states: { open: [{ op: "click", target: trick }] } } });
    const { sh, out } = shell(ctx);
    assert.equal(await runAllow(["menu"], sh), 2);
    // eslint-disable-next-line no-control-regex
    assert.ok(!/[\u0000-\u0009\u000b-\u001f\u202e]/.test(out()), JSON.stringify(out()));
    assert.equal(out().split("\n").filter((l) => /^\s*Page: /.test(l)).length, 1);
    if (process.platform === "win32") assert.match(out(), /In Git Bash: winpty design-inspector\.cmd allow menu$/);
  });
  test("a mistake has one name on the page and in the terminal, and the older checks keep theirs", async () => {
    const page = { title: "t", verdict: "fail" as const, headline: "h", rows: [{ verdict: "fail" as const, text: "x" }], evidence: [], notes: [], details: {} };
    const now = await resultPage(ROOT, { ...page, skipped: [] });
    assert.ok(now.includes('<p class="tag fail">Found</p>') && now.includes("<b>Found</b> x") && !now.includes("Differs"));
    assert.ok((await resultPage(ROOT, page)).includes('<p class="tag fail">Differs</p>'));
  });
});

describe("--save", () => {
  const GOAL = { selector: "#menu", what: "width", px: 300 };
  const WITH = { ...PART, play: { changes: { slim: [{ selector: "#menu", property: "width", value: "300px" }] }, goal: GOAL } };
  test("what a recipe cannot hold is refused by its name before anything is looked at", async () => {
    const { dir, ctx } = await project(PAGE, WITH);
    await mkdir(join(dir, "design-checks", "recipes"));
    await writeFile(join(dir, "design-checks", "recipes", "taken.json"), JSON.stringify({ schemaVersion: 1, name: "taken", targetKey: "menu", task: "speed" }));
    const no: [FrontKind, string[], Record<string, unknown>, RegExp][] = [
      ["preview", ["menu"], { change: ["slim"], want: "#menu width 200" }, /cannot hold --want\. Put \{"selector":"#menu","what":"width","px":200\} into "play\.goal" in design-checks\/menu\.json/],
      ["preview", ["menu"], { reference: "d.png" }, /cannot hold --reference/],
      ["preview", ["menu"], { run: "r-0123456789" }, /cannot hold --run/],
      ["preview", ["menu"], { try: ["#menu { width: 1px }"] }, /cannot hold --try\..*play\.changes/],
      ["speed", ["menu"], { against: "page.html" }, /cannot hold --against/],
      ["auto", [], { again: true }, /cannot hold --again/],
      ["auto", ["page.html", "d.png"], {}, /cannot hold --reference/],
      ["auto", ["d.png"], {}, /cannot hold --image/],
      ["auto", ["menu"], { "color-scheme": "dark" }, /cannot hold --color-scheme\. design-checks\/menu\.json says it/],
      ["auto", ["page.html"], {}, /name the element with --selector/],
      ["auto", ["http://localhost:1/?token=1"], { selector: "#menu" }, /query or a sign-in is not saved/],
      ["auto", ["menu"], { save: "taken" }, /already is another recipe "taken".*Nothing was run/],
      ["auto", ["page.html"], { selector: "#menu", save: "menu" }, /already is a part "menu"/],
      ["auto", ["menu"], { save: "My Check" }, /cannot be a name/],
      ["auto", ["taken"], {}, /already is the recipe/],
      ["why", [], {}, /why cannot be saved/],
    ];
    for (const [kind, words, values, re] of no) await assert.rejects(typed(ctx, kind, words, { save: "x", ...values }), (e: Error) => e instanceof FrontUsage && re.test(e.message), String(re));
    assert.deepEqual([existsSync(ctx.outDir), await readdir(join(dir, "design-checks"))], [false, ["menu.json", "recipes"]]);
    // Without a target it only asks, and says that nothing was kept.
    assert.match((await typed(ctx, "auto", [], { save: "x" })).out, /What should be checked[\s\S]*Nothing was saved/);
  });
  test("the saved check gives the answer of the first run", async () => {
    // The button is cut off below 460 px, and nothing is wrong at the size the part file opens.
    const { dir, ctx } = await project(`<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0}#menu{position:relative;height:60px;overflow:hidden}#go{position:absolute;left:400px;top:10px;width:60px;height:30px}</style><nav id="menu"><button id="go">Go</button></nav>`, { ...WITH, play: { ...WITH.play, see: { "go-visible": "#go" } } });
    const cases: [FrontKind, string[], Record<string, unknown>][] = [
      ["auto", ["page.html"], { selector: "#menu" }],
      ["chaos", ["page.html"], { selector: "#menu", widths: ["1280 420"] }],
      ["auto", ["page.html"], { selector: "#menu", width: "430", height: "700", "color-scheme": "dark" }],
      ["auto", ["menu"], { widths: ["420"], height: "500" }],
      ["preview", ["page.html"], { selector: "#menu", try: ["#menu { width: 300px }"], want: "#menu width 300", widths: ["900,420"], budget: "quick" }],
      ["preview", ["menu"], { change: ["slim"], want: "#menu width 300", budget: "quick" }],
    ];
    for (const [i, [kind, words, values]] of cases.entries()) {
      const first = await typed(ctx, kind, words, { ...values, save: `again-${i}` });
      assert.match(first.out, new RegExp(`Saved: .*design-checks/recipes/again-${i}\\.json\\. Run it with: design-inspector check --recipe again-${i}`));
      const second = await typed(ctx, "auto", [], { recipe: `again-${i}` });
      const answer = (t: string) => t.split("\n")[0].replace(/your-change|change-1/g, "it");
      assert.deepEqual([second.code, answer(second.out)], [first.code, answer(first.out)], `${kind} ${words.join(" ")} ${JSON.stringify(values)}`);
    }
    // A part written by hand does not take over a simple check saved under its name; a saved "stress" does not start on a plain "check".
    await typed(ctx, "auto", ["menu"], { widths: ["420"], save: "menu" });
    assert.deepEqual(specFrom("auto", ["menu"], {}, dir), { recipe: "menu" });
    await rm(join(dir, "design-checks", "recipes", "menu.json"));
    // The name alone runs what was saved under it, not the part that was written beside it.
    for (const [kind, name] of [["auto", "again-0"], ["chaos", "again-1"]] as const) assert.deepEqual(specFrom(kind, [name], {}, dir), { recipe: name });
    assert.deepEqual(specFrom("auto", [], { part: "again-0" }, dir), { part: "again-0" });
    assert.deepEqual(specFrom("auto", ["menu"], {}, dir), { part: "menu" });
    assert.equal((await typed(ctx, "chaos", ["again-1"], {})).out.split("\n")[0], (await typed(ctx, "auto", [], { recipe: "again-1" })).out.split("\n")[0]);
    const kept = JSON.parse(await readFile(join(dir, "design-checks", "recipes", "again-1.json"), "utf8")) as Record<string, unknown>;
    assert.deepEqual([kept.task, kept.sweep, kept.viewports], ["check", true, [{ width: 1280, height: 800 }, { width: 420, height: 800 }]]);
  });
});

describe("plain words and small slips", () => {
  test("a button label is not an order, and common wording finds its check", () => {
    const want: [string, string | undefined][] = [
      ["Order summary is cut off on mobile", "responsive"], ["Upload button looks wrong compared to the mockup", "inspect"], ["order me a pizza", undefined],
      ["The frame rate drops when I open the shop", "speed"], ["The icons aren't centred", "inspect"],
      ["If I bump the sidebar to 300px will anything break?", "predict"], ["Would making the font bigger push the button off screen?", "predict"], ["make the sidebar wider without breaking anything", "predict"],
      ["I only changed the footer, is it still the same?", "lock"], ["Make sure nobody has changed the navbar I signed off on", "lock"], ["Did my last edit mess with the checkout form I approved?", "lock"],
      ["The menu sits on top of the logo when the window gets small", "responsive"], ["Some words are getting chopped off in the sidebar", "responsive"], ["What's in this picture?", "regions"],
      ["My scene is way darker than the concept", "light"], ["The page is much darker than the mockup", "inspect"], ["Does the settings screen feel like the rest of my app?", "style"],
      ["I have no idea what this does, show me", "playground"], ["Tabbing through the form jumps around weirdly", "scenario"], ["The render was shot from a different angle than the reference", "camera"],
      ["The sparkles are too big compared to the reference video", "effects"], ["The popup appears late after I click buy", "speed"],
      ["Book a demo button overlaps the text on phones", "responsive"], ["Buy it now button is cut off on mobile", "responsive"], ["Download the app banner overflows on phones", "responsive"], ["Send us a message form is cut off on mobile", "responsive"], ["Delete my account link is not aligned", "inspect"], ["delete the old banner", undefined],
      ["The frame rates drop", "speed"], ["I only want you to check the cart button", "responsive"], ["Look only at the price card", "responsive"], ["I just want to test the login form", "responsive"],
      ["make the sidebar wider but don't break anything", "predict"], ["make the sidebar wider and don't let it break", "predict"],
      ["The badge should be on top of the card like in the design", "inspect"], ["after render the page is darker than the mockup", "inspect"],
    ];
    assert.deepEqual(want.map(([said]) => [said, route(said).capability?.id]), want);
    for (const said of ["Only on phones does the header overlap", "It only breaks on mobile, the menu"]) assert.equal(route(said).next[0].spec.selector, undefined, said);
    assert.equal(route("only check my checkout button").next[0].spec.selector, "<css>");
    assert.deepEqual(route("Why does my site break on phones?").next.map((n) => n.check), ["auto", "why"]);
    assert.deepEqual(route("does this break on phones and is it slower now").next.map((n) => n.check), ["speed", "auto"]);
  });
  test("what cannot be used is said with what to type instead", async () => {
    const { dir } = await project();
    const no: [string[], RegExp][] = [
      [["check", "page.html", "--widths", "390", "1280"], /Write several widths with commas: --widths 390,1280/],
      [["check", "page.html", "--out", "page.html"], /--out must be a folder, and page\.html is a file/],
      [["compare", "a.png", "b.png"], /compare takes no words: compare --reference <image> --current <image>/],
    ];
    for (const [args, re] of no) {
      const r = await cli(args, dir);
      assert.equal(r.code, 2, r.err);
      assert.match(r.err, re);
    }
    const help = await cli(["help", "check"], dir);
    assert.match(help.out, /design-inspector check <page>/);
    await writeSummary(join(dir, "no", "such", "s.md"), "x");
    assert.equal(await readFile(join(dir, "no", "such", "s.md"), "utf8"), "x");
  });
  test("a check waits while another run writes into the same folder", async () => {
    const { ctx } = await project();
    let waiting: Promise<string> | undefined;
    await withHistoryLock(await turnOf(ctx.outDir), async () => {
      let done = false;
      waiting = runCheck(ctx, "game", {}).then(() => "ran", (e: Error) => e.message).finally(() => (done = true));
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(done, false);
    });
    assert.match(await waiting!, /game spec is not valid/);
    // The simple commands wait as well.
    await withHistoryLock(await turnOf(ctx.outDir), async () => {
      let done = false;
      waiting = runCheck(ctx, "auto", {}).then(() => "ran", (e: Error) => e.message).finally(() => (done = true));
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(done, false);
    });
    assert.equal(await waiting, "ran");
  });
  test("a movement that could not be compared is not reported as 0 px", async () => {
    const { ctx } = await project();
    const lost = { points: [{ t: 0, box: null }, { t: 100, box: null }] };
    const r = await runCheck(ctx, "motion", { version: 1, reference: lost, current: lost });
    assert.equal(r.verdict, "unknown");
    assert.doesNotMatch(r.headline, /0 px/);
  });
});

test("rewind history says so for a page past the end", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-front-pages-"));
  dirs.push(dir);
  await cp(SAMPLE, dir, { recursive: true });
  const look = "design-checks/inventory.json";
  assert.equal((await cli(["rewind", "record", look], dir)).code, 0);
  const past = await cli(["rewind", "history", look, "--page", "9"], dir);
  assert.match(past.out, /There is only 1 page\. The last one: --page 1/);
});

test("video at the command line: several times, a spec file, and a draft in another folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-front-video-"));
  dirs.push(dir);
  await mkdir(join(dir, "seq"));
  // Drawn frames: a square rests, goes 160 px to the right in 20 frames, and rests again.
  for (let i = 0; i < 60; i++) {
    const p = Buffer.alloc(320 * 180 * 4);
    const left = Math.round(40 + 160 * Math.min(1, Math.max(0, (i - 20) / 20)));
    for (let y = 0; y < 180; y++) for (let x = 0; x < 320; x++) p.set(x >= left && x < left + 30 && y >= 80 && y < 110 ? [240, 176, 32, 255] : [32, 48, 74, 255], (y * 320 + x) * 4);
    await sharp(p, { raw: { width: 320, height: 180, channels: 4 } }).png().toFile(join(dir, "seq", `f${String(i).padStart(3, "0")}.png`));
  }
  await writeFile(join(dir, "a.srt"), "1\n00:00:00,000 --> 00:00:02,000\nSet the duration to 500 ms.\n");
  const was = process.env.DESIGN_INSPECTOR_VIDEO_DIR;
  process.env.DESIGN_INSPECTOR_VIDEO_DIR = await mkdtemp(join(tmpdir(), "di-front-lessons-"));
  dirs.push(process.env.DESIGN_INSPECTOR_VIDEO_DIR);
  try {
    // Every --at counts, and a step that takes one says so in place of using the last.
    const f = await cli(["video", "frames", "seq", "--fps", "30", "--at", "0ms", "--at", "700ms", "--at", "1.2s"], dir);
    assert.match(f.out, /^OK: 3 frames of seq/, f.err);
    assert.match((await cli(["video", "track", "seq", "--fps", "30", "--at", "0.2s", "--at", "1s", "--box", "40,80,30,30"], dir)).err, /track takes one --at/);
    // The same answer from a file: OK with the numbers, and FITS only for a comparison.
    const spec = async (kind: string, s: Record<string, unknown>) => { await writeFile(join(dir, "s.json"), JSON.stringify({ version: 1, ...s })); return cli(["check", kind, "s.json", "--summary", "sum.md"], dir); };
    const video = { folder: "seq", fps: 30 };
    const t = await spec("video", { op: "track", video });
    assert.match(t.out, /^OK: \S+ moves 1[56]\d px/, t.err);
    assert.match(t.out, /  moves:\n    from \d+ .*curveMs \d+/);
    assert.match(await readFile(join(dir, "sum.md"), "utf8"), /^### video: done/);
    const same = await spec("video", { op: "compare", reference: { video }, current: { video } });
    assert.match(same.out, /^FITS: /, same.err);
    assert.match(await readFile(join(dir, "sum.md"), "utf8"), /### video: fits/);
    // Nothing is compared here either.
    assert.match((await spec("regions", { image: "seq/f000.png" })).out, /^OK: \d+ region/);
    // Without --out the draft would be looked for in the usual folder.
    const id = /vid-[0-9a-f]{10}/.exec((await cli(["video", "learn", "--transcript", "a.srt"], dir)).out)![0];
    assert.match((await cli(["video", "draft", "box", "--id", id, "--out", "other"], dir)).out, /video approve box --out other/);
    assert.match((await cli(["video", "validate", "box"], dir)).err, /There is no draft "box" in .*\.design-inspector\. .*same --out/);
    const ok = await cli(["video", "validate", "box", "--out", "other"], dir);
    assert.equal(ok.code, 0);
    assert.match(ok.out, /^OK: .* 1 step of its workflow was only said in a video: read it\.$/m);
    assert.match((await cli(["video", "approve", "box", "--out", "other"], dir)).out, /terminal of your own: .*video approve box --out other/);
    assert.match((await cli(["video", "draft", "box", "--id", id], dir)).out, /video approve box\n/);
  } finally {
    if (was === undefined) delete process.env.DESIGN_INSPECTOR_VIDEO_DIR;
    else process.env.DESIGN_INSPECTOR_VIDEO_DIR = was;
  }
});
