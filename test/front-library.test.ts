// Approved parts by name. The approved records here are written by hand into disposable projects.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { closeSharedBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";
import { allow } from "../src/front/grants.js";
import { loadPart } from "../src/front/part.js";

const TEMP = mkdtempSync(join(tmpdir(), "di-front-library-"));
process.env.DESIGN_INSPECTOR_REWIND_DIR = join(TEMP, "store");
after(async () => { await closeSharedBrowser(); await rm(TEMP, { recursive: true, force: true }); });

const BLUE = "#0055cc";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const solid = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();

interface Shop {
  dir: string;
  run: (spec?: Record<string, unknown>) => Promise<CheckOutcome>;
  /** An approved lock with one part, by hand. Returns the digest. */
  lock: (name: string, o?: { theme?: string; revision?: number; color?: string; size?: [number, number]; kind?: string; more?: Record<string, unknown> }) => Promise<string>;
  library: (entries: Record<string, unknown>[]) => Promise<void>;
  /** A page with one box and its part file. */
  part: (name: string, css: string, more?: Record<string, unknown>, text?: string) => Promise<void>;
  /** Every file of the project outside the report folder, with its content. */
  all: () => Promise<string>;
}
async function shop(): Promise<Shop> {
  const dir = await mkdtemp(join(TEMP, "shop-"));
  await mkdir(join(dir, "design-checks"));
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => join(dir, p), pageUrl: (u) => u };
  return {
    dir, run: (spec = {}) => runCheck(ctx, "library", spec),
    lock: async (name, o = {}) => {
      const [width, height] = o.size ?? [120, 40];
      const png = await solid(width, height, o.color ?? BLUE);
      const file = `${sha(png).slice(0, 16)}.png`;
      await mkdir(join(dir, "design-baselines", name), { recursive: true });
      await writeFile(join(dir, "design-baselines", name, file), png);
      const kind = o.kind ?? "pixels";
      const text = JSON.stringify({
        version: 1, kind: "lock", name, revision: o.revision ?? 1, previous: null, url: "file:///shop/buy.html", page: "0123456789abcdef", viewport: { width: 800, height: 400 }, colorScheme: o.theme ?? "light", steps: [], masks: [], editable: [],
        items: [{ id: "box", selector: "#buy", kind, tolerance: 1, pixelTolerance: 0.002, box: { x: 10, y: 10, width, height }, place: { x: 10, y: 10 }, ...(kind === "pixels" ? { file } : {}) }], ...o.more,
      });
      await writeFile(join(dir, "design-baselines", name, "baseline.json"), text);
      return sha(text);
    },
    library: (entries) => writeFile(join(dir, "design-checks", "library.json"), JSON.stringify({ version: 1, entries })),
    part: async (name, css, more = {}, text = "") => {
      await writeFile(join(dir, `${name}.html`), `<!doctype html><html lang="en"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#ffffff}#buy{position:absolute;left:30px;top:50px;width:120px;height:40px;background:${BLUE};color:#ffffff;font:16px/40px sans-serif;overflow:hidden;${css}}</style><div id="buy">${text}</div></html>`);
      await writeFile(join(dir, "design-checks", `${name}.json`), JSON.stringify({ version: 1, component: name, url: `${name}.html`, target: "#buy", viewport: { width: 800, height: 400 }, ...more }));
    },
    all: async () => {
      const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && !f.parentPath.includes(".design-inspector")).map((f) => join(f.parentPath, f.name)).sort();
      return (await Promise.all(files.map(async (f) => `${f} ${sha(await readFile(f))}`))).join("\n");
    },
  };
}
const byId = (r: CheckOutcome) => Object.fromEntries(r.problems.map((p) => [p.id, `${p.verdict}: ${p.detail}`]));

test("without a library the approved locks are named as candidates, and nothing is written", async () => {
  const s = await shop();
  assert.match((await s.run()).headline, /nothing is approved in this project/);
  const digest = await s.lock("buy-button", { revision: 3 });
  // A proposal the owner has not approved is no candidate.
  await mkdir(join(s.dir, ".design-inspector", "proposals", "wild-idea"), { recursive: true });
  await writeFile(join(s.dir, ".design-inspector", "proposals", "wild-idea", "baseline.json"), await readFile(join(s.dir, "design-baselines", "buy-button", "baseline.json")));
  const before = await s.all();
  const r = await s.run();
  assert.equal(r.verdict, "skipped");
  assert.match(r.headline, /1 approved part could go into one/);
  const show = r.details.show as string[];
  assert.match(show[0], /buy-button, part box \(#buy\): 120 by 40 px, light, revision 3/);
  assert.doesNotMatch(JSON.stringify(r), /wild-idea/);
  assert.equal(await s.all(), before);
  // What it says to write is a library that works.
  await writeFile(join(s.dir, "design-checks", "library.json"), show.at(-1)!);
  assert.equal(JSON.parse(show.at(-1)!).entries[0].digest, digest);
  assert.equal((await s.run()).verdict, "pass");
});

test("only an entry whose approval is still the same one can be reused", async () => {
  const s = await shop();
  const [good, old, away] = [await s.lock("good"), await s.lock("old", { revision: 1 }), await s.lock("away")];
  await s.lock("old", { revision: 2 });
  await rename(join(s.dir, "design-baselines", "away"), join(s.dir, "taken-away"));
  await s.lock("edited");
  await s.library([
    { name: "buy", role: "button", lock: "good", revision: 1, digest: good },
    { name: "sell", role: "button", lock: "old", revision: 1, digest: old },
    { name: "gone", role: "panel", lock: "away", revision: 1, digest: away },
    { name: "edited", role: "panel", lock: "edited", revision: 1, digest: "0".repeat(64) },
    { name: "wrong-theme", role: "panel", theme: "dark", lock: "good", revision: 1, digest: good },
    { name: "no-item", role: "panel", lock: "good", item: "other", revision: 1, digest: good },
  ]);
  const before = await s.all();
  const r = await s.run();
  assert.equal(r.verdict, "unknown");
  assert.match(r.headline, /^1 of 6 approved parts can be reused/);
  const say = byId(r);
  assert.match(say.sell, /means revision 1 .* revision 2 is approved now/);
  assert.match(say.gone, /no longer there/);
  assert.match(say.edited, /not the one that was meant/);
  assert.match(say["wrong-theme"], /says dark, and the lock was approved in light/);
  assert.match(say["no-item"], /has no part "other" any more/);
  for (const op of ["show", "reuse"]) {
    const no = await s.run({ op, name: "sell" });
    assert.equal(no.verdict, "unknown");
    assert.match(no.headline, /"sell" cannot be reused as it is: it means revision 1/);
  }
  assert.equal(await s.all(), before);
});

test("roles, themes and states are never mixed, and an unclear request is a question", async () => {
  const s = await shop();
  const [a, b, c] = [await s.lock("pay"), await s.lock("link", { size: [80, 20] }), await s.lock("menu", { theme: "dark" })];
  await s.library([
    { name: "pay-button", role: "button", states: ["ready"], lock: "pay", revision: 1, digest: a },
    { name: "pay-link", role: "link", lock: "link", revision: 1, digest: b },
    { name: "side-menu", role: "menu", lock: "menu", revision: 1, digest: c },
  ]);
  assert.deepEqual((await s.run({ role: "button" })).details.show, ["pay-button  button, light, named for ready, 120 by 40 px"]);
  assert.equal((await s.run({ theme: "dark" })).passed, 1);
  // There is no dark button. The light one is named, and not offered in its place.
  const dark = await s.run({ op: "reuse", role: "button", theme: "dark" });
  assert.equal(dark.needs, "input");
  assert.match(dark.headline, /nothing with role button, theme dark\. It has pay-button \(button, light, named for ready\), which is not the same/);
  assert.match((await s.run({ op: "show", name: "pay-button", state: "disabled" })).headline, /"pay-button" \(button, light, named for ready\) does not fit what was asked for: state disabled/);
  const which = await s.run({ op: "show", name: "pay" });
  assert.equal(which.needs, "input");
  assert.deepEqual(which.next?.map((n) => [n.label, n.spec.name]), [["pay-button (button, light, named for ready)", "pay-button"], ["pay-link (link, light)", "pay-link"]]);
  // One fits: no question.
  assert.match((await s.run({ op: "show", role: "menu" })).headline, /"side-menu" is an approved menu, dark, 120 by 40 px/);
});

test("the values shown are those that were approved", async () => {
  const s = await shop();
  await s.library([
    { name: "buy", role: "button", lock: "buy", revision: 1, digest: await s.lock("buy", { color: "#aa2200" }) },
    { name: "frame", role: "panel", lock: "frame", revision: 1, digest: await s.lock("frame", { kind: "geometry" }) },
  ]);
  const r = await s.run({ op: "show", name: "buy" });
  assert.deepEqual([r.details.size, r.details.window, r.details.colours], [[120, 40], [800, 400], [{ color: "#aa2200", share: 100 }]]);
  assert.deepEqual(r.evidence, ["library-buy"]);
  assert.match((await s.run({ op: "show", name: "frame" })).headline, /Only its size and place were approved, not its look/);
  // The approved picture is gone: its look is not known any more.
  for (const f of (await readdir(join(s.dir, "design-baselines", "buy"))).filter((x) => x.endsWith(".png"))) await rm(join(s.dir, "design-baselines", "buy", f));
  const lost = await s.run({ op: "show", name: "buy" });
  assert.equal(lost.verdict, "unknown");
  assert.match(lost.headline, /approved picture design-baselines\/buy\/[0-9a-f]{16}\.png is missing/);
});

test("a part of today is compared in size, colour and picture, and nothing is approved by it", async () => {
  const s = await shop();
  await s.library([{ name: "buy", role: "button", lock: "buy", revision: 1, digest: await s.lock("buy") }]);
  await s.lock("unrelated", { color: "#123456" });
  await s.part("same", "");
  await s.part("red", "background:#cc0000");
  await s.part("wide", "width:150px");
  await s.part("words", "", {}, "Buy now");
  await s.part("night", "", { colorScheme: "dark" });
  const before = await s.all();
  const compare = (part: string) => s.run({ op: "compare", name: "buy", part });
  const same = await compare("same");
  assert.equal(same.verdict, "pass", same.headline);
  assert.match(same.headline, /"same" looks like "buy" at 800 px/);
  const red = await compare("red");
  assert.equal(red.verdict, "fail");
  assert.match(byId(red).colour, /main colour is #cc0000, approved #0055cc/);
  assert.equal(byId(red).size, undefined);
  const wide = await compare("wide");
  assert.match(wide.headline, /It is 150 by 40 px, approved 120 by 40 px/);
  assert.match(byId(wide).look, /^unknown: The sizes differ/);
  const words = byId(await compare("words"));
  assert.match(words.look, /^fail: \d+\.\d% of its picture differs/);
  assert.equal(words.colour, undefined);
  const night = await compare("night");
  assert.equal(night.verdict, "unknown");
  assert.match(night.headline, /approved in the light theme, and "night" is dark/);
  assert.match((await s.run({ op: "compare", name: "buy", part: "same", state: "pressed" })).headline, /does not fit what was asked for: state pressed\. The library does not name it for that/);
  assert.equal((await s.run({ op: "compare", name: "buy" })).needs, "target");
  assert.equal(await s.all(), before);
  assert.equal(existsSync(join(s.dir, ".design-inspector", "proposals")), false);
});

test("a plan says where the part is and what the approval does not cover", async () => {
  const s = await shop();
  await s.library([{ name: "buy", role: "button", states: ["ready"], lock: "buy", revision: 1, digest: await s.lock("buy", { more: { url: "till.html" } }) }]);
  await s.part("elsewhere", "", { play: { states: { odd: [{ op: "click", target: "#buy" }] } } });
  await s.part("till", "", { play: { states: { ready: [{ op: "hover", target: "#buy" }], sold: [{ op: "click", target: "#buy" }] } } });
  const before = await s.all();
  const r = await s.run({ op: "reuse", name: "buy" });
  const plan = (r.details.show as string[]).join("\n");
  assert.match(plan, /Reuse #buy of till\.html/);
  assert.match(plan, /described here as the part "till"/);
  // Another page with the same selector is another part.
  assert.doesNotMatch(plan, /elsewhere|odd/);
  // The lock was made as the page opens. That the library names it for a state changes nothing.
  assert.match(plan, /library\.json names it for ready\. The approval itself does not say that/);
  assert.match(plan, /Not approved: the state "ready", the state "sold", the dark theme, windows other than 800 px wide/);
  assert.match(r.headline, /nothing was changed/);
  assert.deepEqual(r.next?.map((n) => n.spec), [{ op: "compare", name: "buy", part: "<part>" }, { part: "till" }]);
  assert.equal(await s.all(), before);
});

test("what only the library says is never called approved", async () => {
  const s = await shop();
  const entry = { name: "buy", role: "button", lock: "buy", revision: 1, digest: await s.lock("buy", { more: { url: "till.html" } }) };
  await s.library([{ ...entry, theme: "high-contrast", states: ["disabled", "pressed"] }]);
  const shown = await s.run({ op: "show", name: "buy" });
  assert.match(shown.headline, /^"buy" is an approved button, light, 120 by 40 px, as the page opens\. design-checks\/library\.json names it for high-contrast, disabled, pressed\. The approval itself does not say that\.$/);
  assert.deepEqual([shown.details.theme, shown.details.namedFor], ["light", ["high-contrast", "disabled", "pressed"]]);
  assert.match((await s.run({ state: "disabled" })).headline, /That it is for disabled is what design-checks\/library\.json says, not the approval/);
  assert.match((await s.run({ theme: "high-contrast" })).headline, /That it is for high-contrast is what/);
  assert.doesNotMatch(JSON.stringify(await s.run({ op: "reuse", name: "buy" })), /[Aa]pproved (states|as|in) [^"]*(disabled|pressed|high-contrast)/);
  // The steps of a lock are part of the approval. A state they lead to was approved, and only that one.
  const steps = [{ op: "click", target: "#buy" }];
  await s.library([{ ...entry, digest: await s.lock("buy", { more: { url: "till.html", steps } }) }]);
  await s.part("till", "", { play: { states: { sold: steps, ready: [{ op: "hover", target: "#buy" }] } } });
  const plan = ((await s.run({ op: "reuse", name: "buy" })).details.show as string[]).join("\n");
  assert.match(plan, /Approved: size, place and look, after 1 step, revision 1/);
  assert.match(plan, /Approved states: sold\. The steps of the lock lead there/);
  assert.match(plan, /Not approved: the state "ready", the dark theme/);
  assert.match((await s.run({ op: "compare", name: "buy", part: "till" })).notes.join(), /"buy" was approved after 1 step\. "till" was looked at as its part file opens it/);
});

test("a picture that is not the approved one is never shown or compared as if it were", async () => {
  const s = await shop();
  await s.library([{ name: "buy", role: "button", lock: "buy", revision: 1, digest: await s.lock("buy") }]);
  await s.part("red", "background:#cc0000");
  const folder = join(s.dir, "design-baselines", "buy");
  const [file] = (await readdir(folder)).filter((f) => f.endsWith(".png"));
  const asked = async (say: RegExp) => {
    for (const spec of [{}, { op: "show", name: "buy" }, { op: "reuse", name: "buy" }, { op: "compare", name: "buy", part: "red" }]) {
      const r = await s.run(spec);
      assert.equal(r.verdict, "unknown", JSON.stringify(spec));
      assert.match(r.headline, say);
      assert.deepEqual(r.evidence, []);
    }
    assert.match((await s.run()).headline, /^0 of 1 approved part can be reused\./);
  };
  await writeFile(join(folder, file), await solid(120, 40, "#cc0000"));
  await asked(/was changed after the approval\. Put the approved file back, or lock the part again/);
  await rm(join(folder, file));
  await asked(/is missing\. Put the file back/);
  await writeFile(join(folder, file), await solid(120, 40, BLUE));
  assert.equal((await s.run()).verdict, "pass");
});

test("a place on part of a pixel is no other look, and a real difference there is still found", async () => {
  const s = await shop();
  await s.library([{ name: "buy", role: "button", lock: "buy", revision: 1, digest: await s.lock("buy") }]);
  const compare = async (css: string) => { await s.part("half", css); return s.run({ op: "compare", name: "buy", part: "half" }); };
  // The browser draws this one on whole pixels.
  const half = await compare("left:300.5px;top:70.5px");
  assert.equal(half.verdict, "pass", half.headline);
  // This one is drawn with soft edges.
  const soft = await compare("transform:translate(0.5px,0.5px)");
  assert.equal(soft.verdict, "unknown", soft.headline);
  assert.match(byId(soft).look, /stands at 30\.5, 50\.5, and the approved one at 10, 10\..*what differs is no more than that/);
  for (const css of ["left:300.5px;border-left:1px solid #ff0000", "transform:translate(0.5px,0.5px);box-shadow:inset 0 0 0 4px #ff0000", "transform:translate(0.5px,0.5px);background:#0077cc"]) {
    const r = await compare(css);
    assert.equal(r.verdict, "fail", css);
    assert.match(byId(r).look, /^fail: \d+\.\d% of its picture differs/, css);
  }
});

test("the first steps towards a library work as they are written", async () => {
  const s = await shop();
  const r = await s.run();
  assert.match(r.headline, /starts with one lock, in three steps/);
  const steps = r.details.show as string[];
  assert.equal(steps.length, 3);
  const spec = JSON.parse(steps[0].slice(steps[0].indexOf("{")));
  await s.part("shop", "");
  const ctx: CheckContext = { baseDir: s.dir, outDir: join(s.dir, ".design-inspector"), readPath: (p) => join(s.dir, p), pageUrl: (u) => u };
  const lock = await runCheck(ctx, "lock", spec);
  assert.match(lock.headline, /"buy-button" is proposed/);
  assert.ok(steps[1].includes("design-inspector approve buy-button"));
  // Proposed is not approved: the library stays empty.
  assert.match((await s.run()).headline, /nothing is approved in this project/);
});

test("an entry cannot lead out of the project or bring an approval", async () => {
  const s = await shop();
  const digest = await s.lock("buy");
  const entry = { name: "buy", role: "button", lock: "buy", revision: 1, digest };
  for (const bad of [{ lock: "../../elsewhere" }, { approved: true }, { selector: "#x" }, { revision: 0 }]) {
    await s.library([{ ...entry, ...bad }]);
    await assert.rejects(s.run(), /library\.json is not valid/);
  }
  await s.library([entry, entry]);
  await assert.rejects(s.run(), /every entry needs a name of its own/);
  // A lock folder that is a link belongs to somebody else.
  const other = await shop();
  await other.lock("theirs");
  await symlink(join(other.dir, "design-baselines", "theirs"), join(s.dir, "design-baselines", "theirs"), "junction");
  await s.library([{ ...entry, lock: "theirs" }]);
  const r = await s.run();
  assert.match(byId(r).buy, /^unknown: .*the approved lock "theirs" cannot be read/);
  assert.doesNotMatch(JSON.stringify(r), /shop-/);
  // The same for the whole folder.
  const linked = await shop();
  await rm(join(linked.dir, "design-checks"), { recursive: true });
  await symlink(join(s.dir, "design-checks"), join(linked.dir, "design-checks"), "junction");
  await assert.rejects(linked.run(), /is a link/);
});

test("what a library leaves out or has out of date is given as the entry to write", async () => {
  const s = await shop();
  const buy = { name: "buy", role: "button", lock: "buy", revision: 1, digest: await s.lock("buy") };
  await s.library([buy]);
  const sell = await s.lock("sell");
  const listed = await s.run();
  assert.equal(listed.verdict, "pass");
  assert.match(listed.headline, /1 approved part is not in design-checks\/library\.json yet: sell\./);
  const asked = await s.run({ op: "show", name: "sell" });
  assert.match(asked.headline, /"sell" is approved/);
  assert.equal(JSON.parse((asked.details.show as string[])[0]).digest, sell);
  const next = await s.lock("buy", { revision: 2 });
  const stale = await s.run({ op: "show", name: "buy" });
  assert.deepEqual(JSON.parse((stale.details.show as string[])[0]), { ...buy, revision: 2, digest: next });
});

test("an entry that is offered works when it is pasted", async () => {
  const s = await shop();
  const buy = { name: "buy", role: "button", theme: "light", lock: "buy", item: "box", revision: 1, digest: await s.lock("buy") };
  // The new approval has another part under another name, and another theme.
  const item = { id: "label", selector: "#buy", kind: "geometry", tolerance: 1, pixelTolerance: 0.002, box: { x: 10, y: 10, width: 120, height: 40 }, place: { x: 10, y: 10 } };
  await s.lock("buy", { revision: 2, theme: "dark", more: { items: [item] } });
  await s.library([buy]);
  const stale = await s.run({ op: "show", name: "buy" });
  assert.match(stale.notes.join(), /no part "box" now\. Its parts are label\./);
  const renewed = JSON.parse((stale.details.show as string[])[0]);
  await s.library([renewed]);
  assert.equal((await s.run({ op: "show", name: "buy" })).verdict, "pass");
});

test("an offered name is not one that an entry already has", async () => {
  const s = await shop();
  const taken = { name: "sell", role: "button", lock: "buy", revision: 1, digest: await s.lock("buy") };
  await s.lock("sell");
  await s.library([taken]);
  const listed = await s.run();
  const offered = JSON.parse((listed.details.show as string[]).find((l) => l.startsWith("{"))!);
  assert.equal(offered.name, "sell-2");
  await s.library([taken, offered]);
  assert.equal((await s.run()).verdict, "pass");
});

test("a state of today's part can be compared, and another window width is said", async () => {
  const s = await shop();
  await s.library([{ name: "buy", role: "button", lock: "buy", revision: 1, digest: await s.lock("buy") }]);
  await s.part("tabs", "", { play: { states: { selected: [{ op: "click", target: "#buy" }] } } });
  const ctx: CheckContext = { baseDir: s.dir, outDir: join(s.dir, ".design-inspector"), readPath: (p) => join(s.dir, p), pageUrl: (u) => u };
  await allow(ctx, await loadPart(ctx, "tabs"));
  const state = await s.run({ op: "compare", name: "buy", part: "tabs", state: "selected" });
  assert.equal(state.verdict, "pass", state.headline);
  assert.match(state.notes.join(), /looked at in the state "selected"/);
  await s.part("narrow", "width:15vw", { viewport: { width: 400, height: 400 } });
  const narrow = await s.run({ op: "compare", name: "buy", part: "narrow" });
  assert.match(narrow.headline, /approved 120 by 40 px\. It was approved in a window 800 px wide and looked at in one 400 px wide/);
  await s.part("low", "height:10vh", { viewport: { width: 800, height: 200 } });
  const low = await s.run({ op: "compare", name: "buy", part: "low" });
  assert.match(low.headline, /It was approved in a window of 800 by 400 px and looked at in one of 800 by 200 px\./);
});
