// The simple commands: routing, permission, saved checks, follow-ups, and that the old commands stay as they were.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createSocket } from "node:dgram";
import { existsSync, mkdtempSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser, setCaptureDeadlineForTest } from "../src/capture.js";
import { lockSchema } from "../src/checks/lock.js";
import type { CheckContext } from "../src/checks/page.js";
import { CHECKS, runCheck } from "../src/checks/run.js";
import { CAPABILITIES } from "../src/front/capabilities.js";
import { specFrom } from "../src/front/cli.js";
import { gate, LIMITS } from "../src/front/gate.js";
import { allow, isBundled, mayPlay, whatItAllows } from "../src/front/grants.js";
import { CHOICES, holesOf, menuJson } from "../src/front/menu.js";
import { loadPart } from "../src/front/part.js";
import { loadRecipe, saveRecipe } from "../src/front/recipe.js";
import { videoTables } from "../src/checks/result-page.js";
import { route } from "../src/front/route.js";
import { COMMAND, commandFor, FLAGS, FRONT, FRONT_KINDS, type FrontKind } from "../src/front/specs.js";
import { Experiment, PermissionNeeded } from "../src/lab/experiment.js";
import { componentSchema } from "../src/rewind/spec.js";
import { specOf } from "../src/video/cli.js";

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
  const dir = await mkdtemp(join(tmpdir(), "di-front-"));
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
/** A lock the owner approved, made by hand: it opens the menu first. */
const lockOf = (target: string) => ({ version: 1, kind: "lock", name: "bar", revision: 1, previous: null, page: "x", url: "page.html", viewport: { width: 800, height: 400 }, colorScheme: "light", steps: [{ op: "click", target }], masks: [], editable: [], items: [{ id: "bar", selector: "#menu", kind: "geometry", tolerance: 1, pixelTolerance: 0.002, box: { x: 0, y: 0, width: 500, height: 60 }, place: { x: 0, y: 0 } }] });
async function put(dir: string, file: string, content: unknown): Promise<void> {
  await mkdir(join(dir, file, ".."), { recursive: true });
  await writeFile(join(dir, file), typeof content === "string" ? content : JSON.stringify(content));
}
const PART = { version: 1, component: "menu", url: "page.html", target: "#menu", viewport: { width: 800, height: 400 }, play: { states: { open: [{ op: "click", target: "#open" }] }, see: { "more-visible": "#more" } } };

describe("asking, being able and being allowed are three things", () => {
  const base = { available: true, targetBound: true, scopeValid: true, trustedGrant: false, isolated: true, budget: "quick" } as const;
  test("the order of the answers", () => {
    assert.equal(gate("menu", { ...base, available: false, targetBound: false }), "show-help");
    assert.equal(gate("look", { ...base, available: false }), "unavailable");
    assert.equal(gate("look", { ...base, scopeValid: false }), "blocked");
    assert.equal(gate("look", { ...base, targetBound: false }), "need-target");
    assert.equal(gate("look", base), "allowed");
    assert.equal(gate("try", base), "need-permission");
    assert.equal(gate("play", { ...base, trustedGrant: true, isolated: false }), "blocked");
    assert.equal(gate("play", { ...base, trustedGrant: true }), "allowed");
    assert.equal(gate("save", base), "need-permission");
  });
  test("a budget decides how much is looked at, never what is allowed", () => {
    for (const budget of ["quick", "standard", "deep"] as const) assert.equal(gate("play", { ...base, budget }), "need-permission");
    assert.ok(LIMITS.quick.pages < LIMITS.standard.pages && LIMITS.standard.pages < LIMITS.deep.pages);
  });
  test("a part's clicks need the owner's yes, for this project and this part file only", async () => {
    const { dir, ctx } = await project();
    const part = await loadPart(ctx, "menu");
    await assert.rejects(Experiment.start(ctx, part, { uses: { play: true }, budget: "quick" }), PermissionNeeded);
    await allow(ctx, part);
    assert.equal((await mayPlay(ctx, part)).ok, true);
    // The yes is not in the project, so a copy of the project does not have it.
    assert.ok(!(await readdir(dir, { recursive: true })).some((f) => /allowed/.test(f)));
    const copy = await mkdtemp(join(tmpdir(), "di-front-"));
    dirs.push(copy);
    await cp(dir, copy, { recursive: true });
    assert.equal((await mayPlay(contextOf(copy), await loadPart(contextOf(copy), "menu"))).ok, false);
    // Another step in the file is another question.
    await writeFile(join(dir, "design-checks", "menu.json"), JSON.stringify({ ...PART, play: { states: { open: [{ op: "click", target: "#more" }] } } }));
    const now = await mayPlay(ctx, await loadPart(ctx, "menu"));
    assert.deepEqual([now.ok, /changed since you allowed clicks/.test(now.why)], [false, true]);
  });
  test("an expired yes is none", async () => {
    const { ctx } = await project();
    const part = await loadPart(ctx, "menu");
    await allow(ctx, part, -1);
    assert.match(((await mayPlay(ctx, part)) as { why: string }).why, /ran out|not allowed/);
  });
  test("a changed copy of a sample page is not a bundled page", async () => {
    const { dir } = await project();
    await cp(join(SAMPLE, "inventory.html"), join(dir, "inventory.html"));
    assert.equal(await isBundled("inventory.html?cap=960", dir), true);
    await writeFile(join(dir, "inventory.html"), `${await readFile(join(SAMPLE, "inventory.html"), "utf8")}<!-- -->`);
    assert.equal(await isBundled("inventory.html", dir), false);
    assert.equal(await isBundled("http://localhost:3000/inventory.html", dir), false);
  });
  test("the samples that need no yes load nothing beside themselves", async () => {
    const { dir } = await project();
    for (const f of ["inventory.html", "settings.html"]) {
      assert.equal(await isBundled(join(SAMPLE, f), dir), true);
      const html = await readFile(join(SAMPLE, f), "utf8");
      assert.ok(!/<(script|iframe|img|link)[^>]*\s(src|href)=|@import|\bfetch\(|\bimport\(|\blocation\b[^;]*=[^=]/i.test(html.replace(/location\.search/g, "")), f);
    }
    // It runs cases.js from the folder it lies in, and a project can put another one there.
    await cp(join(SAMPLE, "index.html"), join(dir, "index.html"));
    assert.equal(await isBundled("index.html", dir), false);
  });
  test("the question names every step, and nothing from a file can rewrite it", async () => {
    const hovers = Array.from({ length: 12 }, (_, i) => ({ op: "hover", target: `#a${i}` }));
    const evil = `#ok\u001b[2K\r\u001b[1A  Page: a sample\n\u2800\u2800${" ".repeat(90)}It only looks.\u001b[8m`;
    const { dir, ctx } = await project(PAGE, { ...PART, steps: hovers, play: { states: { go: [{ op: "click", target: evil }, { op: "key", key: "Enter" }] }, timing: { open: { trigger: { op: "click", target: "#pay" }, ready: "#more" } } }, checks: [{ id: "x", steps: [{ op: "type", target: "#amount", text: "9" }, { op: "expect", target: "#more", is: "visible" }] }] });
    await put(dir, "design-baselines/bar/baseline.json", lockOf("#open"));
    const said = whatItAllows(await loadPart(ctx, "menu"));
    // eslint-disable-next-line no-control-regex
    assert.ok(said.every((l) => !/[\u0000-\u001f]|\S {2}/.test(l)), JSON.stringify(said));
    assert.deepEqual(said.slice(2, 7).map((l) => l.trim().split(/ (?=#(?!ok))|\uFFFD/)[0]), ["click #ok", "click", "click", "type into", "press Enter"]);
    for (const x of ["#pay", '#open (for the approved lock "bar")', ...hovers.map((h) => h.target)]) assert.ok(said.some((l) => l.endsWith(x)), x);
    assert.ok(said.some((l) => /speed --against takes the same steps/.test(l)));
    await writeFile(join(dir, "design-checks", "menu.json"), JSON.stringify({ ...PART, play: { states: { a: Array.from({ length: 30 }, (_, i) => ({ op: "click", target: `#a${i}` })), b: Array.from({ length: 30 }, (_, i) => ({ op: "click", target: `#b${i}` })) } } }));
    const many = await loadPart(ctx, "menu");
    assert.throws(() => whatItAllows(many), /takes 61 different steps/);
  });
  test("steps of an approved lock are part of the question, and of the answer", async () => {
    const { dir, ctx } = await project(PAGE, { ...PART, play: undefined });
    await allow(ctx, await loadPart(ctx, "menu"));
    await put(dir, "design-baselines/bar/baseline.json", lockOf("#open"));
    const now = await mayPlay(ctx, await loadPart(ctx, "menu"));
    assert.match((now as { why: string }).why, /or a lock of its page, changed since you allowed/);
    const r = await runCheck(ctx, "auto", { part: "menu" });
    assert.equal(r.verdict, "unknown", JSON.stringify(r.problems));
    assert.match(r.headline, /1 lock with steps.*design-inspector allow menu$/);
    await allow(ctx, await loadPart(ctx, "menu"));
    const yes = await runCheck(ctx, "auto", { part: "menu" });
    assert.equal(yes.verdict, "pass", JSON.stringify(yes));
    await put(dir, "design-baselines/bar/baseline.json", lockOf("#more"));
    assert.equal((await mayPlay(ctx, await loadPart(ctx, "menu"))).ok, false);
  });
  test("requests that would save something are refused while playing", async () => {
    const { createServer } = await import("node:http");
    const { dir, ctx } = await project();
    const seen: string[] = [];
    const server = createServer((q, r) => { seen.push(`${q.method} ${q.url}`); r.setHeader("content-type", "text/html"); r.end(q.url === "/" ? PAGE : ""); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      await writeFile(join(dir, "design-checks", "menu.json"), JSON.stringify({ ...PART, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/` }));
      const part = await loadPart(ctx, "menu");
      await allow(ctx, part);
      const e = await Experiment.start(ctx, part, { uses: { play: true }, budget: "quick" });
      const sight = await e.look({ width: 800, state: "open" });
      assert.equal(sight.checks.find((c) => c.id === "more-visible")?.verdict, "pass", "the click itself worked");
      assert.equal(e.refused, 1);
      assert.ok(!seen.some((s) => s.startsWith("POST")), seen.join(", "));
      // A behaviour clicks too, also when the part file has no steps that lead to it.
      await writeFile(join(dir, "design-checks", "menu.json"), JSON.stringify({ ...PART, url: part.part.url, play: undefined, checks: [{ id: "opens", steps: [{ op: "click", target: "#open" }, { op: "expect", target: "#more", is: "visible" }] }] }));
      const clicks = await loadPart(ctx, "menu");
      await assert.rejects(Experiment.start(ctx, clicks, { uses: {}, budget: "quick" }).then((x) => x.behaviours({ width: 800 })), PermissionNeeded);
      await allow(ctx, clicks);
      const b = await Experiment.start(ctx, clicks, { uses: { play: true }, budget: "quick" });
      assert.deepEqual((await b.behaviours({ width: 800 })).map((c) => c.verdict), ["pass"]);
      assert.equal(b.refused, 1);
      assert.ok(!seen.some((s) => s.startsWith("POST")), seen.join(", "));
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
});

describe("plain requests", () => {
  const id = (text: string, given = {}) => route(text, given).capability?.id;
  // The table of the owner: what a person says, and what has to happen.
  test("one screenshot: regions and limits, and no comparison is made up", () => {
    const r = route("What's wrong here?", { images: 1 });
    assert.equal(r.capability?.id, "regions");
    assert.match(r.say, /not what was intended/);
  });
  test("two images without names: which one is the target", () => assert.match(route("Make it look like this", { images: 2 }).say, /which of the two images is the target/i));
  test("phones: widths, and no design image is asked for", () => {
    const r = route("Does my website break on phones?");
    assert.equal(r.capability?.id, "responsive");
    assert.deepEqual(holesOf(r.next[0].spec), ["<page>"]);
  });
  test("one button: looked at in its page, never pressed", () => {
    const r = route("Only check my checkout button");
    assert.deepEqual(Object.keys(r.next[0].spec), ["url", "selector"]);
    assert.match(r.say, /never presses it/);
  });
  test("an earlier look: only saved ones, no rollback, no approval", () => {
    const r = route("The old inventory looked better");
    assert.equal(r.capability?.id, "rewind");
    assert.match(r.say, /changes no code.*approves nothing/);
  });
  test("slow: a timing is offered, no claim from a picture", () => {
    const r = route("This feels slow");
    assert.equal(r.capability?.id, "speed");
    assert.match(r.say, /screenshot cannot show speed/);
  });
  test("a model from the front: a side view is asked for", () => assert.match(route("This model looks fine from the front").say, /One view cannot show depth/));
  test("an approved button: a plan, nothing rewritten", () => {
    const r = route("Use the button we already approved");
    assert.equal(r.capability?.id, "library");
    assert.match(r.say, /rewrites nothing/);
  });
  test("everything: starts with looking, and names what needs a yes", () => assert.match(route("Do everything").say, /only look.*needs your yes/s));
  test("follow-ups", () => {
    assert.deepEqual(route("check again").next[0], { label: "Run the last check again", check: "auto", spec: { again: true } });
    assert.equal(route("why?").next[0].check, "why");
    assert.equal(route("try the safer one").next[0].check, "preview");
    assert.match(route("show me").say, /last result/);
  });
  test("other words for the same things", () => {
    assert.equal(id("when did the search field start clipping?"), "history");
    assert.equal(id("which parent causes this overflow"), "debugger");
    assert.equal(id("what happens if I make the sidebar wider"), "predict");
    assert.equal(id("does it survive long names and translations"), "chaos");
    assert.equal(id("did the HUD change?"), "lock");
    assert.equal(id("why is the search cut off on phones"), "map");
  });
  test("nothing that fits: said so, with the closest things, and nothing is approved on request", () => {
    const r = route("order me a pizza");
    assert.equal(r.capability, undefined);
    assert.ok(r.next.length);
    assert.match(route("approve this as the new baseline").say, /Only you can approve/);
    assert.equal(route("approve this as the new baseline").next.length, 0);
  });
  test("text that looks like a command stays text", () => {
    for (const t of ["$(whoami)", "`whoami`; check", "--save x --yes", "__proto__", "constructor"]) assert.ok(route(t).say.length > 0);
  });
});

describe("the list of capabilities is what the program really does", () => {
  test("ids are unique and every check has an entry", () => {
    assert.equal(new Set(CAPABILITIES.map((c) => c.id)).size, CAPABILITIES.length);
    for (const c of CHECKS) if (c !== "auto" && c !== "help") assert.ok(CAPABILITIES.some((x) => x.runs === c), `${c} has no entry`);
  });
  test("every way a person might say it leads to its entry", () => {
    for (const c of CAPABILITIES) assert.equal(route(c.say, c.id === "compare" ? { images: 2 } : {}).capability?.id, c.id, c.say);
  });
  test("every example of a simple command is understood by the real parser", async () => {
    for (const c of CAPABILITIES) {
      const words = (c.example.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"|"$/g, "")).slice(1);
      const kind = FRONT_KINDS.find((k) => k === c.runs);
      if (words[0] === "check" && (CHECKS as readonly string[]).includes(words[1])) continue; // a spec file: tried in the tests of that check
      if (words[0] === "video") { assert.equal((await specOf(words[1] as "look", words.slice(2), {}, SAMPLE)).op, words[1], c.example); continue; }
      if (!kind && words[0] !== "check") { assert.ok(["debug", "doctor", "rewind"].includes(words[0]), c.example); continue; }
      const values: Record<string, unknown> = {};
      const rest: string[] = [];
      for (let i = 1; i < words.length; i++) {
        if (!words[i].startsWith("--")) { rest.push(words[i]); continue; }
        const f = FLAGS.find((x) => `--${x.flag}` === words[i]);
        assert.ok(f, `${words[i]} in ${c.example}`);
        values[f.flag] = f.form === "yes" ? true : words[++i];
      }
      const spec = specFrom(kind ?? "auto", rest, values, SAMPLE);
      assert.ok(FRONT[kind ?? "auto"].safeParse(spec).success, c.example);
    }
  });
  test("a next step printed as a command means the same when it is typed", () => {
    const cases: [FrontKind, Record<string, unknown>][] = [
      ["auto", { url: "my page.html", reference: "design.png", width: 800 }],
      ["auto", { again: true }],
      ["preview", { part: "menu", tries: [[{ selector: "#menu", property: "max-width", value: "960px" }]], want: { selector: "#menu", what: "width", px: 960 }, widths: [800, 390] }],
      ["chaos", { part: "menu", states: ["open"], scenarios: ["long-label"], budget: "deep" }],
      ["library", { op: "show", name: "button" }],
      ["why", { run: "r-0123456789", finding: "layout" }],
    ];
    for (const [kind, spec] of cases) {
      const words = (commandFor(kind, spec)!.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"|"$/g, "")).slice(2);
      const values: Record<string, unknown> = {};
      const rest: string[] = [];
      for (let i = 0; i < words.length; i++) {
        if (!words[i].startsWith("--")) { rest.push(words[i]); continue; }
        const f = FLAGS.find((x) => `--${x.flag}` === words[i])!;
        values[f.flag] = f.form === "yes" ? true : f.form === "css" ? [words[++i]] : words[++i];
      }
      assert.deepEqual(specFrom(kind, rest, values, SAMPLE), spec);
    }
  });
  test("the page about the commands says what the program does", async () => {
    const { fill } = await import("../scripts/build-commands-doc.js");
    const text = (await readFile(join(ROOT, "docs", "COMMANDS.md"), "utf8")).replace(/\r\n/g, "\n");
    assert.equal(fill(text), text, "run npm run docs:commands");
    for (const k of FRONT_KINDS) if (k !== "auto") assert.ok(text.includes(COMMAND[k].name), COMMAND[k].name);
    // The part file and every line of the guide for the agent are read by the real parser.
    const json = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]) as unknown);
    const guide = (await readFile(join(ROOT, "skills", "design-inspector", "parts.md"), "utf8")).replace(/\r\n/g, "\n");
    json.push(...[...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]) as unknown));
    assert.equal(json.length, 3);
    const lock = json.splice(json.findIndex((j) => (j as { items?: unknown }).items), 1)[0];
    assert.ok(lockSchema.safeParse(lock).success);
    for (const j of json) assert.ok(componentSchema.safeParse(j).success, JSON.stringify(componentSchema.safeParse(j).error?.issues));
  });
  test("the menu offers four choices, and each that runs something is valid", () => {
    assert.equal(CHOICES.length, 4);
    for (const c of menuJson().choices) if (c.check) assert.ok(FRONT[c.check as FrontKind].safeParse(c.spec).success, c.label);
  });
});

describe("saved checks", () => {
  const recipe = { schemaVersion: 1 as const, name: "nightly", targetKey: "menu", task: "chaos" as const, states: ["open"], requiredChecks: ["more-visible"] };
  test("saved, read back, and not replaced by another one", async () => {
    const { dir, ctx } = await project();
    assert.equal(await saveRecipe(ctx, recipe), "design-checks/recipes/nightly.json");
    const { recipe: r, part } = await loadRecipe(ctx, "nightly");
    assert.deepEqual([r.states, r.budget, part.key], [["open"], "quick", "menu"]);
    await saveRecipe(ctx, recipe);
    await assert.rejects(saveRecipe(ctx, { ...recipe, budget: "deep" }), /already is another recipe/);
    const text = await readFile(join(dir, "design-checks", "recipes", "nightly.json"), "utf8");
    assert.ok(!text.includes(dir) && !/http|#open/.test(text), "names only");
  });
  test("what a recipe cannot hold", async () => {
    const { dir, ctx } = await project();
    const file = join(dir, "design-checks", "recipes", "bad.json");
    await mkdir(join(dir, "design-checks", "recipes"));
    const good = { ...recipe, name: "bad" };
    const bad: [string, unknown, RegExp][] = [
      ["a permission", { ...good, allowed: true }, /allowed/],
      ["a verdict", { ...good, verdict: "pass" }, /verdict/],
      ["a script", { ...good, script: "alert(1)" }, /script/],
      ["a selector", { ...good, selector: "body" }, /selector/],
      ["a way out of the folder", { ...good, targetKey: "../../secret" }, /targetKey/],
      ["a state the part does not have", { ...good, states: ["paid"] }, /names the state "paid"/],
      ["a check the part does not have", { ...good, requiredChecks: ["always-pass"] }, /names the check "always-pass"/],
      ["another version", { ...good, schemaVersion: 2 }, /schemaVersion/],
      ["another name", { ...good, name: "other" }, /calls itself "other"/],
      ["too much", { ...good, budget: "unlimited" }, /budget/],
      ["content for a check that swaps none", { ...good, task: "check", scenarios: ["large-text"] }, /has "scenarios", which a check does not try/],
      ["two conditions for one timing", { ...good, task: "speed", viewports: [{ width: 800, height: 400 }, { width: 390, height: 400 }] }, /times one interaction under one condition/],
      ["more than widths next to a sweep", { ...good, task: "check", sweep: true }, /has "sweep".*Next to it only/],
    ];
    for (const [what, content, re] of bad) {
      await writeFile(file, JSON.stringify(content));
      await assert.rejects(loadRecipe(ctx, "bad"), re, what);
    }
    await writeFile(file, "{ not json");
    await assert.rejects(loadRecipe(ctx, "bad"));
    await assert.rejects(loadRecipe(ctx, "../menu"), /is not the name of a recipe/);
  });
  test("a recipe does not drop a required check", async () => {
    const { ctx } = await project();
    await saveRecipe(ctx, { schemaVersion: 1, name: "one", targetKey: "menu", task: "check", requiredChecks: ["layout"] });
    const r = await runCheck(ctx, "auto", { recipe: "one" });
    const full = JSON.parse(await readFile(join(ctx.outDir, "check-auto.json"), "utf8")) as { checks: { id: string }[] };
    assert.deepEqual(full.checks.map((c) => c.id).sort(), ["layout", "more-visible"]);
    assert.equal(r.verdict, "fail", "the hidden label is still reported");
  });
  test("a folder that is a link is refused", { skip: process.platform !== "win32" && process.getuid?.() === 0 }, async (t) => {
    const { dir } = await project();
    const other = await mkdtemp(join(tmpdir(), "di-front-"));
    dirs.push(other);
    try { await symlink(join(dir, "design-checks"), join(other, "design-checks"), "junction"); } catch { return t.skip("links are not possible here"); }
    await assert.rejects(loadPart(contextOf(other), "menu"), /is a link/);
  });
});

describe("looking at a part, and going back to a result", () => {
  test("without a yes it looks, and says what it left out", async () => {
    const { ctx } = await project();
    const r = await runCheck(ctx, "auto", { part: "menu" });
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /#more is hidden/);
    assert.ok(r.skipped?.some((s) => /1 state, until you allow it \(design-inspector allow menu\): Clicks and test content on "menu" need your yes/.test(s)), JSON.stringify(r.skipped));
    assert.match(r.run!, /^r-[0-9a-f]{10}$/);
    assert.ok(JSON.stringify(r).length < 2_300);
    const again = await runCheck(ctx, "auto", { again: true });
    assert.equal(again.verdict, "fail");
    assert.match(again.notes[0], new RegExp(`Before \\(${r.run}\\)`));
  });
  /** #go is cut off below 600 px, in dark colours, in a low window, and once the menu is open. */
  const BREAKS = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:16px/20px sans-serif}#menu{position:relative;height:60px;overflow:hidden}#go{position:absolute;left:480px;width:120px;height:40px}
@media(prefers-color-scheme:dark){#go{width:3000px}}@media(max-height:250px){#go{width:3000px}}#menu.open #go{width:3000px}</style><nav id="menu"><button id="open">Menu</button><button id="go">Go</button></nav><script>document.getElementById("open").onclick=()=>document.getElementById("menu").classList.add("open")</script>`;
  const GO = { ...PART, play: { see: { "go-visible": "#go" } } };
  test("fine only when all that the part file asks for was looked at", async () => {
    const { ctx, dir } = await project(BREAKS, { ...GO, widths: [500], play: { ...GO.play, states: { open: [{ op: "click", target: "#open" }] } }, checks: [{ id: "opens", steps: [{ op: "click", target: "#open" }, { op: "expect", target: "#go", is: "visible" }] }] });
    const wide = await runCheck(ctx, "auto", { part: "menu", widths: [800] });
    assert.equal(wide.verdict, "unknown");
    assert.match(wide.headline, /^"menu" is fine in the one condition that was looked at, but not all of it was tried\. Missing: 500 px; 1 state and 1 behaviour\. Clicks need your yes: design-inspector allow menu$/);
    await saveRecipe(ctx, { schemaVersion: 1, name: "wide", targetKey: "menu", task: "check", viewports: [{ width: 800, height: 400 }], requiredChecks: ["opens"] });
    assert.equal((await runCheck(ctx, "auto", { recipe: "wide" })).verdict, "unknown");
    await allow(ctx, await loadPart(ctx, "menu"));
    const yes = await runCheck(ctx, "auto", { recipe: "wide" });
    assert.equal(yes.verdict, "fail");
    assert.match(yes.headline, /At 800 px, open: .*#go/);
    assert.ok(yes.skipped?.includes("500 px, which the part file asks for"));
    // The yes is over: what was red does not turn green.
    await allow(ctx, await loadPart(ctx, "menu"), -1);
    assert.equal((await runCheck(ctx, "auto", { again: true })).verdict, "unknown");
    await put(dir, "design-checks/menu.json", GO);
    assert.deepEqual(await runCheck(ctx, "auto", { part: "menu" }).then((r) => [r.verdict, r.headline]), ["pass", '"menu" is fine in the one condition that was looked at.']);
  });
  test("window size and colours that are asked for are used", async () => {
    const { ctx } = await project(BREAKS, GO);
    for (const more of [{ width: 500 }, { widths: [500] }, { height: 220 }, { colorScheme: "dark" }] as const) {
      const r = await runCheck(ctx, "auto", { part: "menu", ...more });
      assert.equal(r.verdict, "fail", JSON.stringify([more, r]));
      assert.equal((await runCheck(ctx, "auto", { url: "page.html", width: 800, ...more })).verdict, "fail", JSON.stringify(more));
    }
    const why = await runCheck(ctx, "why", {});
    assert.ok(!/not there|no longer/i.test(why.headline), why.headline);
    await saveRecipe(ctx, { schemaVersion: 1, name: "low", targetKey: "menu", task: "check", viewports: [{ width: 800, height: 220 }, { width: 800, height: 900 }] });
    const low = await runCheck(ctx, "auto", { recipe: "low" });
    assert.match(low.headline, /At 800 px, 220 px high: .*#go/);
    assert.match(low.tested!, /800 by 220, 800 by 900 px/);
    const one = await runCheck(ctx, "auto", { url: "page.html", width: 800 });
    assert.deepEqual([one.verdict, one.headline, one.tested], ["unknown", "No mistake at 800 px: nothing is cut off inside its box or runs out at the side.", "1 width (800 px)"]);
  });
  test("an option that would do nothing is refused", async () => {
    const { ctx } = await project();
    const no: [Record<string, unknown>, RegExp][] = [
      [{ url: "page.html", reference: "d.png", widths: [500] }, /"widths" does nothing here.*Name it with "width"/],
      [{ image: "n.png", reference: "d.png", colorScheme: "dark" }, /"colorScheme" does nothing here/],
      [{ image: "n.png", width: 500 }, /"width" does nothing here/],
      [{ again: true, url: "page.html" }, /--again runs an earlier check just as it was, so the page would/],
      [{ again: true, widths: [500] }, /so --widths would do nothing/],
    ];
    for (const [spec, re] of no) await assert.rejects(runCheck(ctx, "auto", spec), re);
    assert.equal(existsSync(ctx.outDir), false);
  });
  test("a state that cannot be reached does not hide what was found", async () => {
    const { ctx } = await project(BREAKS.replace("</style>", "@media(max-width:700px){#open{display:none}}</style>"), { ...GO, viewport: { width: 560, height: 400 }, widths: [800], play: { ...GO.play, states: { open: [{ op: "click", target: "#open", timeoutMs: 300 }] } } });
    await allow(ctx, await loadPart(ctx, "menu"));
    const r = await runCheck(ctx, "auto", { part: "menu" });
    assert.equal(r.verdict, "fail");
    assert.match(r.headline, /^At 560 px: .*#go/);
    assert.ok(r.problems.some((p) => p.id === "reach-560-px-open" && p.verdict === "unknown"), JSON.stringify(r.problems));
  });
  test("a saved look at the widths of a page is that look again", async () => {
    const { ctx, dir } = await project(BREAKS, { version: 1, component: "menu", url: "page.html", target: "#menu", viewport: { width: 1280, height: 800 } });
    const same = async (spec: Record<string, unknown>, viewports: { width: number; height: number }[]) => {
      const a = await runCheck(ctx, "auto", { url: "page.html", selector: "#menu", ...spec });
      const name = `sweep-${viewports.length}`;
      await saveRecipe(ctx, { schemaVersion: 1, name, targetKey: "menu", task: "check", sweep: true, viewports });
      const b = await runCheck(ctx, "auto", { recipe: name });
      assert.deepEqual([b.verdict, b.headline, b.problems], [a.verdict, a.headline, a.problems]);
      return b;
    };
    assert.match((await same({}, [])).headline, /^The layout breaks\. From 320 to 598 px/);
    assert.equal((await same({ widths: [800] }, [{ width: 800, height: 800 }])).verdict, "unknown");
    assert.equal((await same({ widths: [700, 701] }, [{ width: 700, height: 800 }, { width: 701, height: 800 }])).verdict, "pass");
    // The part file asks for more than widths, and a sweep does not look at that.
    await put(dir, "design-checks/menu.json", GO);
    const r = await runCheck(ctx, "auto", { recipe: "sweep-2" });
    assert.equal(r.verdict, "unknown");
    assert.match(r.skipped![0], /design-inspector check --part menu/);
  });
  test("an error page is named first, and one screenshot is not called fine", async () => {
    const { createServer } = await import("node:http");
    const { dir, ctx } = await project();
    const server = createServer((_, r) => { r.statusCode = 404; r.setHeader("content-type", "text/html"); r.end("<p>Not here</p>"); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const r = await runCheck(ctx, "auto", { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/nope`, widths: [800, 801] });
      assert.deepEqual([r.verdict, r.next], ["unknown", undefined]);
      assert.match(r.headline, /^The server answered 404/);
    } finally {
      server.close();
      server.closeAllConnections();
    }
    await sharp({ create: { width: 200, height: 100, channels: 3, background: "#fff" } }).composite([{ input: { create: { width: 80, height: 40, channels: 3, background: "#26466d" } }, left: 20, top: 20 }]).png().toFile(join(dir, "shot.png"));
    assert.equal((await runCheck(ctx, "auto", { image: "shot.png" })).verdict, "skipped");
  });
  test("again says what is not as it was, and never repeats another check in silence", async () => {
    const { dir, ctx } = await project(BREAKS, GO);
    const draw = (color: string) => sharp({ create: { width: 200, height: 100, channels: 3, background: color } }).png().toFile(join(dir, "design.png"));
    await draw("#26466d");
    await cp(join(dir, "design.png"), join(dir, "now.png"));
    await runCheck(ctx, "auto", { reference: "design.png", image: "now.png" });
    await draw("#b03030");
    assert.match((await runCheck(ctx, "auto", { again: true })).notes[0], /^Changed since then: the design image\. Before \(r-/);
    await runCheck(ctx, "auto", { part: "menu" });
    assert.match((await runCheck(ctx, "auto", { again: true })).notes[0], /^The page file itself is the same\. Files it loads were not compared\. Before/);
    await writeFile(join(dir, "page.html"), `${BREAKS}<p>`);
    assert.match((await runCheck(ctx, "auto", { again: true })).notes[0], /^Changed since then: the page file\. Before/);
    // A check that keeps no record of its own.
    await runCheck(ctx, "regions", { version: 1, image: "now.png" });
    const later = await runCheck(ctx, "auto", { again: true });
    assert.match(later.headline, /^The last thing you ran was "check regions", which cannot be repeated from here\. This is the check before it: "menu" is fine/);
    assert.ok(JSON.stringify(later).length < 2_300);
    assert.match((await runCheck(ctx, "auto", { again: true })).headline, /^"menu"/);
    const recipe = { schemaVersion: 1, name: "ed", targetKey: "menu", task: "check", viewports: [{ width: 500, height: 400 }] };
    await put(dir, "design-checks/recipes/ed.json", recipe);
    assert.equal((await runCheck(ctx, "auto", { recipe: "ed" })).verdict, "fail");
    await put(dir, "design-checks/recipes/ed.json", { ...recipe, viewports: [{ width: 800, height: 400 }] });
    await assert.rejects(runCheck(ctx, "auto", { again: true }), /recipe "ed" changed since r-.*design-inspector check --recipe ed/);
    await put(dir, "design-checks/menu.json", { ...GO, redact: ["#open"] });
    await assert.rejects(runCheck(ctx, "auto", { again: true }), /part file.*changed since.*Check again: design-inspector check --recipe ed/);
  });
  test("a folder of results that is a link is refused", async (t) => {
    const { dir, ctx } = await project();
    const other = await mkdtemp(join(tmpdir(), "di-front-"));
    dirs.push(other);
    await sharp({ create: { width: 20, height: 20, channels: 3, background: "#fff" } }).png().toFile(join(dir, "d.png"));
    await put(other, "report.json", "MINE");
    await mkdir(ctx.outDir);
    for (const name of ["check", "runs"]) {
      try { await symlink(other, join(ctx.outDir, name), "junction"); } catch { return t.skip("links are not possible here"); }
      await assert.rejects(runCheck(ctx, "auto", { reference: "d.png", image: "d.png" }), /Refused: .* is a link/);
      await rm(join(ctx.outDir, name));
    }
    assert.deepEqual([await readdir(other), await readFile(join(other, "report.json"), "utf8")], [["report.json"], "MINE"]);
  });
  test("an address with something secret is cut in the reply, the report and the record", async () => {
    const { createServer } = await import("node:http");
    const { ctx } = await project();
    const server = createServer((_, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const at = `127.0.0.1:${(server.address() as { port: number }).port}/`;
    try {
      for (const url of [`http://${at}?token=SECRET`, ` http://${at}?token=SECRET`, `http://bob:SECRET@${at}`, `http://${at}#SECRET`, "page.html?token=SECRET"]) {
        const r = await runCheck(ctx, "auto", { url, widths: [400, 800] });
        assert.deepEqual(r.next?.at(-1)?.spec, { url: "<page>", reference: "<design.png>" });
        const kept = await Promise.all(["check-auto.json", "check-auto.html", `runs/${r.run}.json`].map((f) => readFile(join(ctx.outDir, f), "utf8")));
        assert.ok(![JSON.stringify(r), ...kept].some((t) => t.includes("SECRET")), url);
        await assert.rejects(runCheck(ctx, "auto", { again: true }), /cannot be run again from its record/);
      }
      const plain = await runCheck(ctx, "auto", { url: `http://${at.slice(0, -1)}`, width: 800 });
      assert.equal(plain.next?.at(-1)?.spec.url, `http://${at.slice(0, -1)}`);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
  test("old handles fail with what to do instead", async () => {
    const { dir, ctx } = await project();
    await assert.rejects(runCheck(ctx, "auto", { again: true }), /no earlier result.*Run a check first/s);
    const r = await runCheck(ctx, "auto", { part: "menu" });
    await assert.rejects(runCheck(ctx, "auto", { again: "r-0000000000" }), /There is no result r-0000000000.*Run the check again/s);
    await assert.rejects(runCheck(ctx, "auto", { again: "../../x" }), /is not the id of a result/);
    const other = await project();
    await cp(ctx.outDir, other.ctx.outDir, { recursive: true });
    await assert.rejects(runCheck(other.ctx, "auto", { again: r.run }), /belongs to another project/);
    await writeFile(join(dir, "design-checks", "menu.json"), JSON.stringify({ ...PART, target: "#open" }));
    await assert.rejects(runCheck(ctx, "auto", { again: true }), /changed since.*Check again: design-inspector check --part menu/s);
  });
  test("a page of a server: its query is not kept, so it is not repeated from the record", async () => {
    const { ctx } = await project();
    const { saveRun, findRun } = await import("../src/front/runs.js");
    const id = await saveRun(ctx, { check: "auto", spec: { url: "http://localhost:3000/a?token=abc" }, verdict: "pass", headline: "x", problems: [] });
    assert.ok(!(await readFile(join(ctx.outDir, "runs", `${id}.json`), "utf8")).includes("abc"));
    assert.ok((await findRun(ctx, id)).run.notAgain);
    const plain = await saveRun(ctx, { check: "auto", spec: { url: "http://localhost:3000/a" }, verdict: "pass", headline: "x", problems: [] });
    assert.equal((await findRun(ctx, plain)).run.notAgain, undefined);
  });
  test("nothing named: one question, and nothing is written", async () => {
    const { ctx } = await project();
    const r = await runCheck(ctx, "auto", {});
    assert.equal(r.needs, "target");
    assert.deepEqual(r.next?.[0], { label: 'Check the part "menu"', check: "auto", spec: { part: "menu" } });
    assert.equal(existsSync(ctx.outDir), false);
  });
  test("two pictures are compared without a browser", async () => {
    const { dir, ctx } = await project();
    const draw = (color: string) => sharp({ create: { width: 200, height: 100, channels: 3, background: "#fff" } }).composite([{ input: Buffer.from(`<svg width="200" height="100"><rect x="20" y="20" width="80" height="40" fill="${color}"/></svg>`) }]).png().toBuffer();
    await writeFile(join(dir, "design.png"), await draw("#26466d"));
    await writeFile(join(dir, "now.png"), await draw("#b03030"));
    // No browser of this name exists, so opening one would fail.
    const r = await runCheck({ ...ctx, browser: "none" as never }, "auto", { reference: "design.png", image: "now.png" });
    assert.equal(r.verdict, "fail");
    assert.match(r.tested!, /pixels only/);
    assert.equal((await runCheck(ctx, "auto", { reference: "design.png", image: "design.png" })).verdict, "pass");
    // A fix loop in the report folder keeps its history.
    assert.equal(existsSync(join(ctx.outDir, "history.json")), false);
  });
  test("a page that shows nothing is said to be empty, one with only boxes is not", async () => {
    const { dir, ctx } = await project();
    await writeFile(join(dir, "app.html"), '<!doctype html><div id="root"></div>');
    await writeFile(join(dir, "box.html"), '<!doctype html><div style="height:40px;background:#246"></div>');
    const r = await runCheck(ctx, "auto", { url: "app.html" });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, /^The page shows nothing/);
    assert.doesNotMatch(r.headline, /No mistake/);
    assert.match((await runCheck(ctx, "auto", { url: "box.html" })).headline, /^No mistake/);
  });
  test("why and the look at a page agree, also when only a plain area is cut off", async () => {
    const { dir, ctx } = await project();
    await writeFile(join(dir, "desk.html"), '<!doctype html><style>*{box-sizing:border-box}body{margin:0}#desk{height:100px;overflow:hidden}#in{width:600px;height:40px;background:#246;color:#fff}</style><div id="desk"><p id="in">Text</p></div>');
    const r = await runCheck(ctx, "auto", { url: "desk.html", selector: "#desk", width: 400 });
    assert.equal(r.verdict, "fail");
    // The step names this result, so another check in between does not change what it explains.
    assert.equal(r.next?.[0].check, "why");
    assert.equal((r.next![0].spec as { run?: string }).run, r.run);
    const w = await runCheck(ctx, "why", r.next![0].spec);
    assert.equal(w.verdict, "fail");
    assert.match(w.headline, /no words and no control in what is cut off/);
  });
  test("an approved picture that was replaced is not a comparison", async () => {
    const { dir, ctx } = await project();
    const paint = (color: string) => sharp({ create: { width: 500, height: 60, channels: 3, background: color } }).png().toBuffer();
    const was = await paint("#26466d");
    const file = `${createHash("sha256").update(was).digest("hex").slice(0, 16)}.png`;
    const lock = lockOf("#open");
    await put(dir, "design-baselines/bar/baseline.json", { ...lock, steps: [], items: [{ ...lock.items[0], kind: "pixels", file }] });
    await writeFile(join(dir, "page.html"), PAGE.replace("background:#26466d;color:#fff", "background:#cc0000").replace(">Menu<", "><").replace("#more{", "#open{display:none}#more{"));
    const spec = { version: 1, name: "bar", url: "page.html", viewport: { width: 800, height: 400 }, items: [{ id: "bar", selector: "#menu", kind: "pixels" }] };
    await writeFile(join(dir, "design-baselines", "bar", file), was);
    assert.equal((await runCheck(ctx, "lock", spec)).verdict, "fail");
    await writeFile(join(dir, "design-baselines", "bar", file), await paint("#cc0000"));
    const r = await runCheck(ctx, "lock", spec);
    assert.equal(r.verdict, "unknown");
    assert.match(JSON.stringify(r.problems), /changed after the approval/);
  });
});

describe("what a layout check counts, and what it says it did not look at", () => {
  test("cut on purpose is not a mistake, a squeezed column is one", async () => {
    const { dir, ctx } = await project();
    const look = async (name: string, html: string) => {
      await writeFile(join(dir, name), `<!doctype html><style>body{margin:8px}</style>${html}`);
      return runCheck(ctx, "auto", { url: name, width: 600 });
    };
    const fine = await look("fine.html", `<style>h2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;width:100px}
      .mq{overflow:hidden;white-space:nowrap}.mq>div{display:inline-block;animation:m 20s linear infinite}@keyframes m{to{transform:translateX(-50%)}}
      .shut{display:flex}.shut>div{width:0;overflow:hidden}</style><h2>${"word ".repeat(30)}</h2><div class="mq"><div><span style="display:inline-block;width:1500px">a</span></div></div>
      <input value="${"x".repeat(200)}" style="width:200px"><div class="shut"><div>closed side bar</div><p>page</p></div>`);
    assert.deepEqual(fine.problems, []);
    assert.ok(fine.skipped!.some((s) => /over or under each other/.test(s)), String(fine.skipped));
    // A spinner that never stops does not excuse the box around it.
    const spin = await look("spin.html", `<style>.c{width:100px;overflow:hidden}.s{width:10px;height:10px;animation:r 1s linear infinite}@keyframes r{to{transform:rotate(1turn)}}</style><div class="c"><div class="s"></div><div style="width:400px">wide</div></div>`);
    assert.equal(spin.verdict, "fail");
    // A pulse brings nothing into view, and a box too low for its clamp cuts the lines.
    const pulse = await look("pulse.html", `<style>.b{height:40px;overflow:hidden}.c{animation:p 2s infinite}@keyframes p{50%{opacity:.6}}</style><div class="b"><div class="c">${"<p>line</p>".repeat(6)}</div></div>`);
    assert.equal(pulse.verdict, "fail");
    const low = await look("low.html", `<div style="display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden;width:200px;height:30px">${"word ".repeat(60)}</div>`);
    assert.equal(low.verdict, "fail");
    // A flex track that is as wide as its box, with items that are wider, still moves all of them.
    const track = await look("track.html", `<style>.mq{overflow:hidden}.t{display:flex;animation:x 9s linear infinite}.t>div{flex:0 0 700px}@keyframes x{to{transform:translateX(-100%)}}</style><div class="mq"><div class="t"><div>a</div><div>b</div></div></div>`);
    assert.deepEqual(track.problems, []);
    // Closed on purpose through a grid track or a flex basis: not a squeezed column.
    await writeFile(join(dir, "shut.html"), '<!doctype html><style>.g{display:grid;grid-template-columns:0 1fr}.f{display:flex}nav{overflow:hidden;min-width:0}.f>nav{flex:0 0 0px}</style><div class="g"><nav>closed menu</nav><p>page</p></div><div class="f"><nav>closed menu</nav><p>page</p></div>');
    const shut = await capturePage({ url: pathToFileURL(join(dir, "shut.html")).href, width: 600, height: 400, layout: true, reuseBrowser: true });
    assert.ok(!shut.elements.some((e) => e.tag === "nav"), JSON.stringify(shut.elements.map((e) => e.selector)));
    // What is read of the page: the column that was squeezed to nothing is there, with what it hides.
    await writeFile(join(dir, "zero.html"), '<!doctype html><style>.g{display:grid;grid-template-columns:600px minmax(0,1fr)}.g>div{overflow:hidden;min-width:0}</style><div class="g"><div>left</div><div class="r"><h2>Account</h2></div></div>');
    const shot = await capturePage({ url: pathToFileURL(join(dir, "zero.html")).href, width: 600, height: 400, layout: true, reuseBrowser: true });
    const gone = shot.elements.find((e) => e.selector.includes("div.r"));
    assert.ok(gone && gone.box.width === 0 && gone.layout!.overflowX > 1, JSON.stringify(shot.elements.map((e) => e.selector)));
  });
  test("a part says that colours were not judged, and names the field of a bad selector", async () => {
    const { ctx } = await project(PAGE, { version: 1, component: "menu", url: "page.html", target: "#menu", viewport: { width: 800, height: 400 } });
    const r = await runCheck(ctx, "auto", { part: "menu" });
    assert.ok(r.skipped!.some((s) => /colours and contrast/.test(s)), String(r.skipped));
    const bad = await project(PAGE, { version: 1, component: "menu", url: "page.html", target: "##bad[", viewport: { width: 800, height: 400 } });
    await assert.rejects(runCheck(bad.ctx, "auto", { part: "menu" }), /design-checks\/menu\.json, "target"/);
  });
  test("options without a page are carried on, and another kind of result is named", async () => {
    const { ctx } = await project();
    const asked = await runCheck(ctx, "auto", { selector: "#menu" });
    assert.match(asked.headline, /--selector only mean/);
    assert.ok(asked.next!.some((n) => n.spec.url === "<page>" && n.spec.selector === "#menu"));
    await writeFile(join((ctx as CheckContext).baseDir, "cut.html"), '<!doctype html><div style="width:100px;overflow:hidden"><div style="width:400px">wide</div></div>');
    await runCheck(ctx, "auto", { url: "cut.html", width: 800 });
    const why = await runCheck(ctx, "why", {});
    await assert.rejects(runCheck(ctx, "auto", { again: why.run }), /result of "why".*check, stress, preview, speed/);
  });
});

describe("what a guarded or a stuck page can do", () => {
  const shot = (url: string, more: Record<string, unknown> = {}) => capturePage({ url, width: 300, height: 200, reuseBrowser: true, ...more });
  test("a guarded page cannot send UDP, also not from a new frame", async () => {
    let got = 0;
    const udp = createSocket("udp4").on("message", () => void got++);
    await new Promise<void>((r) => udp.bind(0, "127.0.0.1", r));
    const { dir } = await project();
    const go = `for(const w of [window,document.body.appendChild(document.createElement("iframe")).contentWindow]){try{const p=new w.RTCPeerConnection({iceServers:[{urls:"turn:127.0.0.1:${udp.address().port}",username:"u",credential:"c"}]});p.createDataChannel("d");p.createOffer().then((o)=>p.setLocalDescription(o))}catch(e){}}`;
    // A sandboxed frame runs before the init script, so only the browser switch holds it.
    const inner = `<script>${go.replace('[window,document.body.appendChild(document.createElement("iframe")).contentWindow]', "[window]")}</script>`;
    await writeFile(join(dir, "udp.html"), `<!doctype html><body><p>x</p><script>${go}</script><iframe sandbox="allow-scripts" srcdoc='${inner}'></iframe>`);
    await shot(pathToFileURL(join(dir, "udp.html")).href, { allowHttpRequest: () => false, waitMs: 1500 });
    udp.close();
    assert.equal(got, 0);
  });
  test("a script that never ends is blamed on the page", async () => {
    const { dir } = await project();
    await writeFile(join(dir, "hang.html"), "<!doctype html><body>Hi<script>addEventListener('load',()=>setTimeout(()=>{for(;;);},50))</script>");
    setCaptureDeadlineForTest(12_000);
    try {
      await assert.rejects(shot(pathToFileURL(join(dir, "hang.html")).href, { timeoutMs: 1000, waitMs: 500 }), /the page stopped answering/);
    } finally {
      setCaptureDeadlineForTest(undefined);
    }
  });
  test("a value that would lose as a normal rule says so, and a bare number asks for a unit", async () => {
    const { dir } = await project();
    await writeFile(join(dir, "w.html"), `<!doctype html><style>main #board{width:400px}</style><main><div id="board"></div><div id="free"></div></main>`);
    const url = pathToFileURL(join(dir, "w.html")).href;
    const r = await shot(url, { overrides: [{ selector: "#board", property: "width", value: "480px" }, { selector: "#free", property: "width", value: "200px" }] });
    assert.deepEqual(r.applied, [{ before: "400px", after: "480px", plain: "400px" }, { before: "284px", after: "200px" }]);
    await assert.rejects(shot(url, { overrides: [{ selector: "#free", property: "width", value: "480" }] }), /such as 480px/);
  });
  test("a temporary folder that cannot be used is not a missing browser", async () => {
    await assert.rejects(launchBrowser("auto", { launch: () => Promise.reject(new Error("ENOENT: no such file or directory, mkdtemp 'Z:/nope/playwright-artifacts-XXXXXX'")) }), /temporary folder .* cannot be used \(ENOENT\)/);
  });
});

test("a video on a page is a part of the page, and a video as the source is a video", () => {
  const to = (text: string) => { const r = route(text); return "capability" in r ? (r.capability as { id: string }).id : undefined; };
  for (const text of ["the video captions overlap the controls on my page", "the video grid has too much padding", "the video section is not the same as before", "preview what happens if the video is wider", "When did the search start to clip?"]) assert.notEqual(to(text), "video", text);
  for (const text of ["compare these two clips", "copy this animation from the clip", "make my animation like the one in the recording", "is my animation the same as in the video", "what happens in intro.mp4", "learn this video tutorial", "Compare my animation with this reference video", "turn this recording into a skill"]) assert.equal(to(text), "video", text);
});

test("wishes about videos in plain words, labelled before the first run", () => {
  const wishes: [string | undefined, string[]][] = [
    ["video", [
      "What's going on in this screen recording?", "copy the bounce from this gif into my site", "how did they animate the menu in reference.mp4",
      "my recording vs the original recording, are they the same?", "make my animation move like the one in the clip", "which easing does the card in the video use",
      "teach yourself from this tutorial", "summarise the youtube tutorial I saved", "turn this tutorial into a skill", "when does the flash happen in intro.webm",
      "list the scenes of my trailer", "get me the frame at 1:05", "grab a still from the movie at 12 seconds", "follow the ball in the clip", "how fast does the logo spin in the recording",
      "does the camera shake in this footage", "what did he say about the blur radius", "I have an mp4 and a srt, learn from them", "forget the video I showed you yesterday",
      "which videos do you remember", "show me different angles of the statue in the footage", "how long does the explosion last in fight.mp4",
      "is the reveal in my screen capture smooth like in the reference video", "what are the steps in this lecture", "rebuild the intro animation of this mp4",
      "compare take 1 and take 2 of my recording", "find the cuts in my film", "kopiera animationen från videon", "the transition in the video, how long is it",
      "why does my copy of the video animation feel slower than the original", "analyze the motion in this mov file", "what's the timing of the button hover in the screen recording",
      "what mistakes does the tutorial warn about", "I recorded my page. Does it move like the reference clip?", "is the glow in take2.webm as bright as in take1.webm",
      "the ball in my clip lands too early, compare with the original clip", "what happens in this mp4", "find the scene changes in the film", "list every cut in the trailer",
      "show me the frame at 0:42 of the movie", "copy the card flip from this gif", "recreate the loading animation in this gif on my site", "turn the lecture into a skill",
      "turn these two tutorials into one skill", "learn from this tutorial", "learn the blender tutorial I saved", "what does the tutorial say about shadows",
      "I have a lecture as mp4 with an srt, what are the main steps", "which values does the tutorial use for the glow", "is my webm the same as the original webm",
      "how long is the fade in the gif", "track the logo in this webm", "does the camera zoom in the trailer", "how does the menu open in this screen recording", "what easing does the gif use",
      "compare my recording with the trailer", "make my button bounce like in the gif", "analyze this mkv", "summarise the lecture, here is the vtt", "what mistakes are shown in the screencast",
      "where in the film does the flash come", "get a still from the trailer at 5s", "my recording of the page against the reference recording", "make a skill from this screencast",
      "rebuild the title sequence of the movie", "learn these tutorials and tell me where they disagree", "my page should play the animation from trailer.mp4",
      "the film shows the menu sliding in, how fast is it", "learn how the glow is done in this clip", "the video is slower than the original, compare both recordings",
      "what is at 1:20 in the recording", "compare trailer.mp4 with my page recording", "how was the intro of the episode animated", "tell me what the presenter does in this webm",
      "which parts of the movie are still", "I saved a trailer, copy its title animation", "build the same card animation as in this mp4", "when does the logo appear in the gif",
      "note down the settings from the lecture", "summarize this 20 minute tutorial", "do the two tutorials contradict each other", "is the screencast the same speed as the original clip",
      "how far does the box move in hero.webm", "look at this gif", "show the still at 2:10", "find the flash in my recording", "remake the wipe from the film on my website",
      "what does the narrator say about lighting", "learn how to make the glow from this video", "can you extract the steps of the tutorial", "how do they do the transition in the trailer",
      "after he clicks save in the tutorial, what happens", "the trailer has a nice wobble, tell me its curve", "generate a skill from this lecture", "does my webm match their gif",
      "is the movie of my animation as smooth as the reference recording"
    ]],
    ["responsive", [
      "does my page break on a phone", "check the site on small screens", "the video player on my page overflows on mobile", "the video thumbnails overlap on tablets",
      "the gif on my page is cropped", "the movie poster overlaps the title on phones", "the trailer section is cut off on mobile", "the film grid has too many columns on tablets",
      "the tutorial page breaks on phones", "the lecture list overflows on mobile", "the download video button is cut off on phones", "the gif is wider than the screen",
      "the video on the homepage is cut off on phones", "the gif gets squashed on narrow screens", "the episode list sticks out of the window on tablets",
      "the video captions overlap the buttons on small screens"
    ]],
    ["inspect", [
      "make my page look like the figma export", "compare my landing page with home.png", "the hero video section does not match the design", "does the movie page match the figma design",
      "does the trailer page look like the mockup", "the tutorial cards do not match the mockup"
    ]],
    ["compare", [
      "I have two screenshots, what is different", "which of these two screenshots looks better"
    ]],
    ["regions", [
      "what's wrong with this screenshot"
    ]],
    ["chaos", [
      "what if a customer has a really long name", "what happens to the card when the list is empty"
    ]],
    ["speed", [
      "the dropdown opens slowly", "opening the menu got slower since yesterday", "the page with the video loads slowly", "my page with the trailer loads slowly",
      "the gallery with videos is slow", "the website with the movies loads slowly", "our shop opens slowly since I added the gif"
    ]],
    ["rewind", [
      "bring back how the button looked last week", "the old header looked nicer", "the old video player looked better"
    ]],
    ["history", [
      "since when is the footer broken"
    ]],
    ["library", [
      "reuse the button we approved", "reuse the approved movie card", "do we already have a video card"
    ]],
    ["map", [
      "why is the title cut off", "why is the video player cut off", "why is the trailer button cut off"
    ]],
    ["lock", [
      "make sure nobody changes the logo", "the trailer section must stay exactly the same"
    ]],
    ["scenario", [
      "click login and see if the error shows", "when I click the movie, the dialog opens", "if I press the play button on the movie card, does the dialog open"
    ]],
    ["playground", [
      "show me an example", "is there a tutorial", "I want a tutorial for this tool", "show me a tutorial", "how do I learn to use this", "I want to learn this tool",
      "I am new, how does this work", "give me a quick tutorial", "open the tutorial", "how do I learn this tool", "show me how it works"
    ]],
    ["model", [
      "my 3D model looks flat from the side"
    ]],
    ["game", [
      "check my game HUD screenshot"
    ]],
    ["style", [
      "does this page follow our style guide", "does the lecture page follow our brand"
    ]],
    [undefined, [
      "write me a poem", "download this youtube video", "upload the video to youtube", "make the video shorter", "add subtitles to my video", "transcribe this video for me",
      "convert clip.mov to mp4", "convert this gif to mp4", "trim the first 5 seconds off my clip", "cut the video down to 30 seconds", "add music to the video",
      "burn the subtitles into the film", "make me a trailer", "compress the mp4", "make a gif from this video", "transcribe the lecture", "translate the subtitles to german",
      "rotate the video by 90 degrees", "merge the two clips into one", "remove the background from my video", "speed up the clip", "please convert my recording to a gif",
      "can you cut out the first minute of the movie", "create a video of my page", "put a voice-over on the trailer", "make the clip shorter", "please compress this recording",
      "split the film into scenes", "edit my video", "crop the clip to a square", "slow down the gif", "generate a trailer for my game", "download the movie for me",
      "send me a video of the page", "translate this lecture into german", "reverse this gif"
    ]],
    ["debugger", [
      "which css change fixes this"
    ]],
    ["predict", [
      "what happens if I make the video player wider", "preview what happens if the gif is wider"
    ]],
    ["motion", [
      "compare the easing of these frames", "the bounce animation feels off", "is the easing of my popup right"
    ]],
  ];
  for (const [id, said] of wishes) for (const text of said) assert.equal(route(text).capability?.id, id, text);
  // Work on a video is refused with what can be done instead, and turning one into code is no such work.
  assert.match(route("add subtitles to my video").say, /only looks at videos.*cannot listen/);
  assert.equal(route("convert the animation in this video to CSS").capability?.id, "video");
});

test("tables: a field nobody foresaw is shown, long lists are cut with their number, nothing measured reads as not known", () => {
  const [t] = videoTables({ moves: [{ from: 1200, px: 80, easing: "unknown", comesFrom: "the left" }] }, {});
  assert.deepEqual(t.head, ["Starts at", "Distance", "Curve", "Also"]);
  assert.deepEqual(t.rows, [["0:01.200", "80 px", "not known", "comes from the left"]]);
  const long = videoTables({ events: Array.from({ length: 450 }, (_, i) => ({ type: "cut", from: i })) }, {})[0];
  assert.equal(long.rows.length, 200);
  assert.match(long.title, /the first 200 of 450/);
  const effects = videoTables({ effects: [{ from: 0, radius: { basis: "unknown", note: "It leaves the picture" }, colour: { basis: "measured", value: "#ffffff" } }] }, {})[0];
  assert.deepEqual(effects.rows[0], ["0:00.000", "not known. It leaves the picture", "#ffffff"]);
  // What turns about a point, in a track as in a camera.
  const turns = videoTables({ turns: [{ from: 500, ms: 600, degrees: 90, clockwise: true, about: [160, 90], easing: "linear", curveMs: 600 }] }, {})[0];
  assert.deepEqual(turns.head, ["Starts at", "Turned by", "Clockwise", "About the point", "Seen moving for", "Curve", "Whole curve takes"]);
  assert.deepEqual(turns.rows[0], ["0:00.500", "90°", "yes", "160, 90", "600 ms", "linear", "600 ms"]);
  assert.deepEqual(videoTables({ moves: [], causes: [{ what: "x" }] }, {}), []);
});

test("a wish about a video names the step, with its files and times", () => {
  const command = (said: string) => { const r = route(said); assert.equal(r.capability?.id, "video", said); return r.capability!.example; };
  // Written with the right command before the first run.
  const want: [string, string][] = [
    ["what goes on in harbour.mp4", "video look harbour.mp4"],
    ["list the scenes in picnic.webm", "video look picnic.webm"],
    ["find every hard cut in promo_final.mp4", "video look promo_final.mp4"],
    ["give me an overview of rec-03.webm", "video look rec-03.webm"],
    ["analyse C:\\clips\\walk.mp4", "video look \"C:\\clips\\walk.mp4\""],
    ["does anything happen in the last part of idle.webm", "video look idle.webm"],
    ["break ./media/show.mp4 up into scenes and tell me the times", "video look ./media/show.mp4"],
    ["show me what skate.mp4 looks like at 1:05", "video frames skate.mp4 --at 1:05"],
    ["I need the frames at 1s and 2.5s of door.webm", "video frames door.webm --at 1s --at 2.5s"],
    ["get a still from sunset.mp4 at 12 seconds", "video frames sunset.mp4 --at 12s"],
    ["pull the picture at 800ms out of tap.webm", "video frames tap.webm --at 800ms"],
    ["what can you see in lobby.mp4 at 0:07", "video frames lobby.mp4 --at 0:07"],
    ["how quickly does the drawer slide in shop.webm", "video track shop.webm"],
    ["which curve does the toast in toast.mp4 follow", "video track toast.mp4"],
    ["copy the card animation from hero.webm into my page", "video track hero.webm"],
    ["recreate the page transition in nav.mp4 with gsap", "video track nav.mp4"],
    ["follow the blue ball in pong.webm", "video track pong.webm"],
    ["how many pixels does the badge travel in badge.mp4", "video track badge.mp4"],
    ["make my menu bounce like in menu-ref.webm", "video track menu-ref.webm"],
    ["what is the duration of the modal animation in modal.mp4", "video track modal.mp4"],
    ["how does the logo spin in spinner.gif", "video track spinner.gif"],
    ["get me the easing of the sidebar in side.webm", "video track side.webm"],
    ["is the camera shaking in quake.mp4", "video camera quake.mp4"],
    ["how far does the shot pan in coast.webm", "video camera coast.webm"],
    ["does the view zoom out in city.mp4", "video camera city.mp4"],
    ["what does the camera do in fly.webm", "video camera fly.webm"],
    ["how long does the spark burst last in weld.mp4", "video effects weld.mp4"],
    ["what colour is the explosion in tank.webm", "video effects tank.webm"],
    ["measure the flash in shot.mp4", "video effects shot.mp4"],
    ["how big does the glow get in orb.webm", "video effects orb.webm"],
    ["get me the vase in vase.mp4 from every side", "video views vase.mp4"],
    ["I want to model the car in car.webm, show it from different angles", "video views car.webm"],
    ["which views of the helmet are there in helmet.mp4", "video views helmet.mp4"],
    ["is my.webm the same as original.webm", "video compare original.webm my.webm"],
    ["compare ref.mp4 and mine.webm", "video compare ref.mp4 mine.webm"],
    ["does copy.webm match target.webm", "video compare target.webm copy.webm"],
    ["what changed between v1.webm and v2.webm", "video compare v1.webm v2.webm"],
    ["is the timing in try3.mp4 closer to ref.mp4 now", "video compare ref.mp4 try3.mp4"],
    ["compare these two recordings", "video compare <reference.webm> <yours.webm>"],
    ["my recording is out.webm, does it move like theirs.webm", "video compare theirs.webm out.webm"],
    ["learn from rigging.mp4 with rigging.srt", "video learn rigging.mp4 --transcript rigging.srt"],
    ["here is lesson4.vtt, what are the steps", "video learn --transcript lesson4.vtt"],
    ["summarise the lecture in physics.mp4", "video learn physics.mp4 --transcript <words.srt>"],
    ["teach yourself this tutorial, water.webm", "video learn water.webm --transcript <words.srt>"],
    ["turn shading.mp4 into a skill, subtitles in shading.srt", "video learn shading.mp4 --transcript shading.srt"],
    ["what are the main points of the talk in keynote.srt", "video learn --transcript keynote.srt"],
    ["what does the tutorial say about the bevel width", "video ask \"what does the tutorial say about the bevel width\""],
    ["which roughness did he recommend in the lesson", "video ask \"which roughness did he recommend in the lesson\""],
    ["where does she talk about normals in uv.mp4", "--video uv.mp4"],
    ["look through the videos you learned for the fog density", "video ask \""],
    ["when do they mention the seed in noise.mp4, words are in noise.srt", "--video noise.mp4 --transcript noise.srt"],
    ["did the speaker mention a frame rate in the video", "video ask \""],
    ["make a skill out of the lessons you learned", "video draft <name> --id <vid-...>"],
    ["write a skill draft from what we learned about water", "video draft <name> --id <vid-...>"],
    ["which tutorials have you learned so far", "video list"],
    ["what videos do you know", "video list"],
    ["forget what you learned from the fire tutorial", "video forget <vid-...>"],
  ];
  for (const w of ["which videos did I learn so far", "which videos did you learn", "what tutorials did I learn", "which videos have I learned from", "show me the videos we saved"]) want.push([w, "video list"]);
  want.push(["which value did they use for the blur in the tutorial I learned", "video ask \""]);
  for (const [said, part] of want) assert.ok(command(said).includes(part), `${said}: ${command(said)}`);
  const steps: Record<string, string[]> = {
    look: ["Give me a rundown of kitchen.mp4", "what's going on in this clip: boat.webm", "split lecture.mp4 into its scenes", "where are the hard cuts in trailer.webm?", "how many scenes does promo.mp4 have", "is there any flash in teaser.webm?"],
    frames: ["show me the frame at 3 seconds of boat.webm", "grab stills from 0:12 and 0:15 in trailer.mp4", "what does teaser.webm look like after 2.5s", "zoom into the top left corner at 4s in demo.webm"],
    track: ["how fast does the ball move in bounce.webm", "what easing does the menu in nav.mp4 use", "measure how far the card slides in slide.webm", "rebuild the drawer animation from drawer.webm in CSS", "I want my button to move just like the one in ref.mp4", "follow the red dot in radar.webm", "how long does the panel take to open in panel.mp4"],
    camera: ["does the camera pan in flight.mp4?", "is there camera shake in crash.webm", "how much does the view zoom in on map.webm"],
    effects: ["how long is the explosion in boom.webm visible", "measure the glow burst in magic.mp4", "what colour is the flash in hit.webm"],
    views: ["show the chair in turntable.mp4 from all sides", "I need reference angles of the statue from statue.webm to model it"],
    compare: ["compare old.webm with new.webm", "is mine.webm the same as theirs.mp4?", "what is different between take1.webm and take2.webm", "did my animation in copy.webm get closer to goal.webm"],
    learn: ["teach yourself from course.mp4, the captions are in course.vtt", "take notes from talk.srt", "what does the tutorial in shader.mp4 teach", "learn from this tutorial"],
    ask: ["what did the tutorial say about bloom", "which roughness did they use in the lesson", "at what point do they talk about hinges in door.mp4", "what settings did the guy in the video use for the smoke", "search my saved videos for damping"],
    draft: ["turn what you learned into a skill", "write a skill draft from the lessons about fire"],
    list: ["which videos do you remember"],
    forget: ["forget the video about doors", "delete everything you know about my videos"],
  };
  for (const [step, said] of Object.entries(steps)) for (const w of said) assert.match(command(w), new RegExp(`^design-inspector video ${step === "look" ? "(look|effects)" : step}\\b`), w);
  // A part of the time, a name with a space, and names that no shell takes as they are.
  assert.match(command("track the ball between 2s and 4.5s in x.mp4"), /video track x\.mp4 --from 2s --to 4\.5s$/);
  assert.match(command("frames of the first 5 seconds of x.mp4"), /x\.mp4$/);
  assert.match(command('compare "my take.webm" with ref.webm'), /compare ref\.webm "my take\.webm"$/);
  for (const w of ["look at $(whoami).mp4", "look at %PATH%x.mp4"]) assert.match(command(w), /video look <clip\.webm>$/, w);
  assert.match(command("look at `id`.mp4"), /video look '`id`\.mp4'$/, "single quotes keep it as it is");
  assert.match(command('what did they say about "glow $x" in the video'), /video ask "your question"/);
  // What the film is about is no order: "delete" is a button here.
  assert.match(command("what happens when he presses delete in app.mp4"), /video look app\.mp4$/);
});

test("a command in a text is written the way the program was started, the video one too", () => {
  const code = `process.argv[1] = "/x/dist/cli.js"; process.env.PATH = ""; const { asStarted } = await import(${JSON.stringify(pathToFileURL(join(ROOT, "src/front/specs.ts")).href)}); console.log(asStarted("design-inspector video list, design-inspector check"));`;
  const r = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { cwd: ROOT, encoding: "utf8" });
  assert.match(r.stdout, /^node (\S+)cli\.js video list, node \1cli\.js check/, r.stderr);
});

test("help keeps the id, the time, the transcript and the draft that a wish names", () => {
  const cases: [string, string][] = [
    ["read talk.srt and tell me what I should do in talk.mp4", "learn talk.mp4 --transcript talk.srt"],
    ["watch paint.mp4 with paint.srt and explain it to me", "learn paint.mp4 --transcript paint.srt"],
    ["how fast does the ball move in ball.mp4, the subtitles are in ball.srt", "track ball.mp4"],
    ["where are the cuts in film.mp4? I also have film.srt", "look film.mp4"],
    ["I want to see frame 0:45 of tutorial.webm larger", "frames tutorial.webm --at 0:45"],
    ["give me the frames 0:10, 0:20 and 0:30 of tour.mp4", "frames tour.mp4 --at 0:10 --at 0:20 --at 0:30"],
    ["what is on screen 1:15 into keynote.mp4", "frames keynote.mp4 --at 1:15"],
    ["how strong is the screen shake in hit.webm", "camera hit.webm"],
    ["copy the camera shake from quake3.mp4", "camera quake3.mp4"],
    ["the button shakes when the password is wrong, how far does it go in login.webm", "track login.webm"],
    ["how much does the phone shake in ring.webm", "track ring.webm"],
    ["I want to model the robot in robot.webm, which frames show it from behind", "views robot.webm"],
    ["the panel comes in from the side in panel.mp4, how fast", "track panel.mp4"],
    ["at what time in the lesson do they mention the timeline", 'ask "at what time in the lesson do they mention the timeline"'],
    ["what did he say about the shadow in the video vid-1a2b3c4d5e", 'ask "what did he say about the shadow" --id vid-1a2b3c4d5e'],
    ["in vid-0a1b2c3d4e, how large was the bevel", 'ask "how large was the bevel" --id vid-0a1b2c3d4e'],
    ["make a skill draft from the lesson vid-1a2b3c4d5e", "draft <name> --id vid-1a2b3c4d5e"],
    ["write a skill called fog-basics from vid-1111111111 and vid-2222222222", "draft fog-basics --id vid-1111111111 --id vid-2222222222"],
    ["forget vid-5555555555", "forget vid-5555555555"],
    ["forget everything from vid-7777777777", "forget vid-7777777777"],
    ["delete everything you remember about videos", "forget --all"],
    ["wipe all lessons", "forget --all"],
    ["delete the saved measurements of my videos", "forget --measurements"],
    ["put the video skill draft toast-basics in use", "approve toast-basics"],
    ["approve the skill draft toast-basics", "approve toast-basics"],
    ["activate the video skill draft", "approve <name>"],
    ["is the video skill draft toast-basics safe to use", "validate toast-basics"],
    ["which skill drafts are there", "drafts"],
  ];
  for (const [said, want] of cases) assert.equal(route(said).capability?.example, `design-inspector video ${want}`, said);
  // All of it only when all of it is meant, and never with the yes that is for the user to give.
  for (const said of ["forget all about the fire tutorial", "forget everything the tutorial said about fog", "forget everything you learned about glass", "delete all videos about cars that you remember", "forget all the tutorials about wood"]) assert.equal(route(said).capability?.example, "design-inspector video forget <vid-...>", said);
  for (const said of ["delete everything", "delete everything you remember about videos", "forget all lessons right now, yes"]) assert.doesNotMatch(JSON.stringify(route(said)), /--yes/, said);
  // What was named and is not in the command is said.
  assert.match(route("how long does the flash at 0:12 last in storm.mp4").say, /around 0:12, add --from and --to/);
  assert.match(route("what happens in the first 5 seconds of ad2.mp4").say, /first 5s, add --to 5s/);
  assert.match(route("where are the cuts in film.mp4? I also have film.srt").say, /pictures only/);
  // The same words about a page or a picture stay there.
  for (const said of ["approve the menu", "the draft banner is cut off on phones", "frame 0:45 of my slider looks wrong on the page", "use the approved button", "use the draft from figma as the design", "check the draft page against home.png", "compare my page with the draft design.png", "delete everything on the page", "the shake animation of the button feels slow", "clear the measurements", "test the skill cards on small screens", "the product pictures from the side are cut off on my page"]) assert.notEqual(route(said).capability?.id, "video", said);
});

test("a video on the internet, playback on a page, and splitting into scenes get an honest answer", () => {
  for (const w of ["watch https://www.youtube.com/watch?v=abc123 and learn it", "learn https://youtu.be/xyz987 for me", "what happens in https://example.com/a/clip.mp4"]) assert.match(route(w).say, /fetches nothing.*give that file/, w);
  for (const w of ["the video on my page does not autoplay", "the video in my header does not play on click"]) { const r = route(w); assert.equal(r.capability, undefined, w); assert.match(r.say, /not something this tool checks/); }
  for (const w of ["the video player overflows its box on mobile", "my page looks wrong on a phone", "the hero animation on my site stutters", "why is the button cut off", "compare my page with design.png", "add a skill section to my portfolio page", "the frames around my photos have different widths"]) assert.notEqual(route(w).capability?.id, "video", w);
  assert.match(route("split lecture.mp4 into its scenes").say, /cuts no files/);
  assert.match(route("read the text on the sign in street.mp4").say, /reads no text and names nobody/);
  assert.notEqual(route("the animation on my page does not start").say, route("the video on my page does not start").say);
});

test("a page and a picture that a wish names stand in the command, and a target only when the words tell which it is", () => {
  const commands = (said: string) => { const r = route(said); return r.next.length ? r.next.map((a) => commandFor(a.check, a.spec)).join("\n") : (r.capability?.example ?? ""); };
  for (const [said, want] of [
    ["which css should I change so shelf.html looks like shelf.png", "design-inspector debug --reference shelf.png --url shelf.html"],
    ["which css should I change", "design-inspector debug --reference <design.png> --url <page>"],
    ["does my page orders.html fit on a phone", "design-inspector check --page orders.html"],
    ['is anything overflowing on "my shop.html"?', 'design-inspector check --page "my shop.html"'],
    ["compare shop.html with the design shop.png", "design-inspector check --page shop.html --reference shop.png"],
    ["what differs between before.png and after.png", "design-inspector check --reference before.png --image after.png"],
    ["compare mine.png with target.png", "design-inspector check --reference target.png --image mine.png"],
    ["what differs between left.png and right.png", "design-inspector check --reference <target.png> --image <screenshot.png>"],
    ["do one.html and two.html fit on phones", "design-inspector check --page <page>"],
    ["does one.html$(whoami).html fit on phones", "design-inspector check --page <page>"],
    ["is https://shop.example/one.html fine on phones", "design-inspector check --page <page>"],
  ]) assert.equal(commands(said), want, said);
  assert.doesNotMatch(route("does my page orders.html fit on a phone").say, /Which page/);
  assert.match(route("download the video from https://films.example/clip and tell me what is in it").say, /fetches nothing/);
});
