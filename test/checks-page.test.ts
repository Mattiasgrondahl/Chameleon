// Locks, the responsive stress tester, scenarios and visual instructions, in a real browser.
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { approve, readApproved } from "../src/checks/baseline.js";
import { readEvidence } from "../src/checks/evidence.js";
import { lockSchema, visualLock, type LockSpec } from "../src/checks/lock.js";
import { checkNote, checkNotes, notesSchema, type Note } from "../src/checks/notes.js";
import type { CheckContext } from "../src/checks/page.js";
import { replayScenario, scenarioSchema } from "../src/checks/scenario.js";
import { stressSchema, stressTest } from "../src/checks/stress.js";
import { browserAvailable, closeSharedBrowser, INVENTORY, withCss, withFixture, type Folder } from "./checks-fixtures.js";

after(() => closeSharedBrowser());
const ready = await browserAvailable();
const opts = { timeout: 180_000, skip: ready ? false : "no browser" };
const STATES = await readFile(fileURLToPath(new URL("../examples/inventory/states.html", import.meta.url)), "utf8");
const at = { width: 1280, height: 600 };
const ctx = (f: Folder): CheckContext => ({ baseDir: f.dir, outDir: join(f.dir, ".design-inspector"), readPath: (p) => resolve(f.dir, p), pageUrl: (u) => u, reuseBrowser: true });
const page = (html: string, run: (f: Folder) => Promise<void>) => withFixture(html, "<!doctype html><p>", at, run);
const open = [{ op: "click", target: "[data-test=open-inventory]" }, { op: "waitVisible", target: "[data-test=inventory]" }] as const;
const select = [{ op: "click", target: "[data-test=tile-violet]" }, { op: "waitVisible", target: "[data-test=details]" }] as const;

test("stress: every width shows the clip at exactly 743 to 749, and only once the drawer is open", opts, () =>
  page(STATES, async (f) => {
    const spec = { version: 1, url: f.url, from: 736, to: 756, exhaustive: true };
    const r = await stressTest(ctx(f), stressSchema.parse({ ...spec, steps: [...open, ...select] }));
    assert.equal(r.verdict, "fail");
    assert.equal(r.ranges.length, 1, JSON.stringify(r.ranges));
    const { from, to, exactFrom, exactTo, detail } = r.ranges[0];
    assert.deepEqual([from, to, exactFrom, exactTo], [743, 749, true, true]);
    assert.match(detail, /section\.shell is cut off by 90 px/);
    assert.equal(r.tested.length, 21);
    assert.deepEqual(r.breakpoints, [743, 749]);
    assert.ok((await readEvidence(join(f.dir, ".design-inspector"), r.evidence[0])).length > 500);
    // Closed, nothing is wrong at any width, and the scrolling strip is not a mistake.
    assert.equal((await stressTest(ctx(f), stressSchema.parse(spec))).verdict, "pass");
  }));

test("stress: breakpoints lead to the band inside a wide range; without them a coarse run admits what it did not measure", opts, () =>
  page(STATES, async (f) => {
    const steps = [...open, ...select];
    const wide = await stressTest(ctx(f), stressSchema.parse({ version: 1, url: f.url, from: 360, to: 1280, budget: 24, steps }));
    assert.deepEqual(wide.ranges.map((r) => [r.from, r.to, r.exactFrom && r.exactTo]), [[743, 749, true]]);
    const hidden = STATES.replace(/@media[^}]*\} \}/, "").replace("</script>", "addEventListener('resize', () => { q('details').style.right = innerWidth >= 743 && innerWidth <= 749 ? '-90px' : '' });</script>");
    await f.write("hidden.html", hidden);
    const coarse = await stressTest(ctx(f), stressSchema.parse({ version: 1, url: join(f.dir, "hidden.html"), from: 360, to: 1280, budget: 6, steps }));
    assert.equal(coarse.verdict, "unknown", "missing it is not a pass");
    assert.match(coarse.notes.join(" "), /widths were not measured/);
  }));

test("stress: wrapping is reported as a change, not as a failure", opts, () =>
  page(INVENTORY, async (f) => {
    const r = await stressTest(ctx(f), stressSchema.parse({ version: 1, url: f.url, from: 1000, to: 1200, budget: 12 }));
    assert.deepEqual(r.ranges, []);
    const wide = await stressTest(ctx(f), stressSchema.parse({ version: 1, url: f.url, from: 600, to: 1000, budget: 30 }));
    assert.ok(wide.rewraps.some((x) => x.selector.includes("filters")), JSON.stringify(wide.rewraps));
  }));

const scenario = (f: Folder, width: number, extra: object = {}) =>
  scenarioSchema.parse({
    version: 1, scenario: "inventory-details", url: f.url, viewport: { width, height: 600 },
    steps: [{ op: "capture", state: "closed" }, ...open, { op: "capture", state: "open" }, ...select, { op: "capture", state: "selected" }], ...extra,
  });

test("scenario: the first wrong state is the selection at 744, with a verified shortest way there", opts, () =>
  page(STATES, async (f) => {
    const r = await replayScenario(ctx(f), scenario(f, 744));
    assert.equal(r.verdict, "fail");
    assert.deepEqual(r.states.map((s) => [s.state, s.verdict]), [["closed", "pass"], ["open", "pass"], ["selected", "fail"]]);
    assert.equal(r.firstFailure?.state, "selected");
    assert.equal(r.firstFailure?.lastGood, "open");
    assert.equal(r.firstFailure?.verified, true);
    assert.equal(r.firstFailure?.steps.length, 4, "every step is still there, only the captures are left out");
    assert.equal((await replayScenario(ctx(f), scenario(f, 750))).verdict, "pass");
  }));

test("scenario: a missing control stops it, later states are unknown, and the next replay works", opts, () =>
  page(STATES, async (f) => {
    const steps = [{ op: "capture", state: "closed" }, { op: "click", target: "[data-test=nope]", timeoutMs: 500 }, { op: "capture", state: "after" }];
    const r = await replayScenario(ctx(f), scenario(f, 800, { steps }));
    assert.match(r.stopped ?? "", /Step 2 failed.*nothing on the page matches/);
    assert.deepEqual(r.states.map((s) => s.verdict), ["pass", "unknown"]);
    assert.equal(r.verdict, "unknown");
    const two = await replayScenario(ctx(f), scenario(f, 800, { steps: [...open, { op: "click", target: ".tiles button" }, { op: "capture", state: "x" }] }));
    assert.match(two.stopped ?? "", /matches 3 elements, not one/);
    assert.equal((await replayScenario(ctx(f), scenario(f, 800))).verdict, "pass");
  }));

test("scenario: compared with a design per state; delayed content, focus and hover are reached", opts, () =>
  page(STATES, async (f) => {
    const css = "button:focus-visible{outline:6px solid #ff0055}.violet:hover{transform:translateY(20px)}";
    const late = withCss(STATES, css).replace("q(\"details\").hidden = false", "setTimeout(() => { q('details').hidden = false }, 300)");
    await f.write("late.html", late);
    const url = join(f.dir, "late.html");
    const good = await replayScenario(ctx(f), scenario(f, 900, { url }));
    assert.equal(good.verdict, "pass");
    const closed = await f.shot(withCss(STATES, css), "closed.png", { width: 900, height: 600 });
    const states = [{ op: "capture", state: "rest", reference: closed }, { op: "key", key: "Tab" }, { op: "capture", state: "focused", reference: closed }];
    const r = await replayScenario(ctx(f), scenario(f, 900, { url, steps: states }));
    assert.deepEqual(r.states.map((s) => s.verdict), ["pass", "fail"], JSON.stringify(r.states));
    assert.equal(r.firstFailure?.verified, true);
  }));

test("scenario: a link to another page or another host is not followed, and remote pages are refused", opts, () =>
  page(STATES, async (f) => {
    let hits = 0;
    const server = createServer((_q, s) => (hits++, s.end("no")));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address() as { port: number };
      await f.write("link.html", `<!doctype html><a id="out" href="http://away.test:${port}/">x</a><a id="near" href="index.html">y</a>`);
      const go = (target: string) => replayScenario(ctx(f), scenario(f, 800, { url: join(f.dir, "link.html"), steps: [{ op: "click", target, timeoutMs: 2000 }, { op: "capture", state: "after" }] }));
      for (const t of ["#out", "#near"]) assert.equal((await go(t)).verdict, "unknown", t);
      assert.equal(hits, 0);
      await assert.rejects(replayScenario(ctx(f), scenario(f, 800, { url: "http://example.test/" })), /local pages only/);
    } finally {
      server.close();
    }
  }));

const lock = (f: Folder, over: object = {}): LockSpec =>
  lockSchema.parse({ version: 1, name: "hud", url: f.url, viewport: at, items: [{ id: "hud", selector: ".hud", kind: "pixels" }, { id: "grid", selector: ".grid" }], ...over });

test("lock: nothing holds until the owner approves; then a 6 px move, a new look and a missing part fail", opts, () =>
  page(INVENTORY, async (f) => {
    const c = ctx(f);
    const first = await visualLock(c, lock(f));
    assert.deepEqual([first.mode, first.verdict, first.approveWith], ["proposed", "unknown", "design-inspector approve hud"]);
    assert.equal(await readApproved(f.dir, "hud"), undefined, "a check never approves itself");
    assert.equal((await approve(f.dir, c.outDir, "hud")).revision, 1);
    assert.equal((await visualLock(c, lock(f))).verdict, "pass");
    for (const [css, id, detail] of [
      [".hud{right:18px}", "hud", /moved by -6 px sideways/],
      [".hud{background:#ef82d2}", "hud", /looks different/],
      [".hud{display:none}", "hud", /no longer visible/],
      [".vault{max-width:1000px}", "grid", /is 968x72, approved 928x72/],
    ] as const) {
      await f.write("index.html", withCss(INVENTORY, css));
      const r = await visualLock(c, lock(f, { editable: [".vault"] }));
      assert.equal(r.verdict, "fail", css);
      assert.match(r.checks.find((x) => x.id === id)?.detail ?? "", detail);
      assert.ok(r.notes.some((n) => /overlaps the locked grid/.test(n)));
    }
  }));

test("lock: changing text passes a geometry lock and a masked pixel lock; a mask over everything proves nothing", opts, () => {
  const counter = (n: string) => withCss(INVENTORY, ".hud{font:20px/32px Arial;text-align:center}").replace('class="hud">', `class="hud">${n}`);
  return page(counter("120"), async (f) => {
    const c = ctx(f);
    const hud = { id: "hud", selector: ".hud", kind: "pixels" };
    const number = { x: 1185, y: 556, width: 46, height: 32 };
    const specs = { geo: lock(f, { name: "geo", items: [{ ...hud, kind: "geometry" }] }), strict: lock(f, { name: "strict", items: [hud] }), masked: lock(f, { name: "masked", items: [hud], masks: [number] }), all: lock(f, { name: "all", items: [hud], masks: [{ x: 0, y: 0, ...at }] }) };
    for (const s of Object.values(specs)) {
      await visualLock(c, s);
      await approve(f.dir, c.outDir, s.name);
    }
    await f.write("index.html", counter("987"));
    const verdicts = Object.fromEntries(await Promise.all(Object.entries(specs).map(async ([k, s]) => [k, (await visualLock(c, s)).verdict])));
    assert.deepEqual(verdicts, { geo: "pass", strict: "fail", masked: "pass", all: "unknown" });
  });
});

test("lock: relative to an anchor, and an anchor that is gone leaves it unknown", opts, () =>
  page(INVENTORY, async (f) => {
    const c = ctx(f);
    const spec = lock(f, { items: [{ id: "tile", selector: ".grid b:first-child", anchor: ".vault" }] });
    await visualLock(c, spec);
    await approve(f.dir, c.outDir, "hud");
    await f.write("index.html", withCss(INVENTORY, ".vault{margin-left:40px}"));
    assert.equal((await visualLock(c, spec)).verdict, "pass", "it moved together with its anchor");
    await f.write("index.html", withCss(INVENTORY, "").replaceAll("vault", "other"));
    const r = await visualLock(c, spec);
    assert.deepEqual([r.verdict, /anchor .vault is not visible/.test(r.checks[0].detail)], ["unknown", true]);
  }));

test("lock: racing approvals, a crash before the manifest, and a file of another version", opts, () =>
  page(INVENTORY, async (f) => {
    const c = ctx(f);
    const other = { ...c, outDir: join(f.dir, ".design-inspector", "second") };
    await visualLock(c, lock(f));
    await visualLock(other, lock(f));
    const both = await Promise.allSettled([approve(f.dir, c.outDir, "hud"), approve(f.dir, other.outDir, "hud")]);
    assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    const dir = join(f.dir, "design-baselines", "hud");
    const kept = await readFile(join(dir, "baseline.json"), "utf8");
    // Pictures arrive first. Stopping there must leave the approved baseline readable and in force.
    await writeFile(join(dir, ".0123456789ab.part"), "half");
    assert.equal((await readApproved(f.dir, "hud"))?.manifest.revision, 1);
    assert.equal((await visualLock(c, lock(f))).verdict, "pass");
    await writeFile(join(dir, "baseline.json"), kept.replace('"version": 1', '"version": 7'));
    await assert.rejects(visualLock(c, lock(f)), /version 7; this release reads version 1. It was left as it is/);
    assert.match(await readFile(join(dir, "baseline.json"), "utf8"), /"version": 7/);
    await assert.rejects(readApproved(f.dir, "../../etc"), /not a baseline name/);
    await rename(dir, `${dir}-old`);
    assert.deepEqual((await readdir(join(f.dir, "design-baselines"))), ["hud-old"]);
  }));

test("instructions: goals are absolute, so checking twice asks for the same place", opts, () =>
  page(INVENTORY, async (f) => {
    const c = ctx(f);
    const box = { x: 160, y: 0, width: 960, height: 192 };
    const spec = (notes: object[], extra: object = {}) => notesSchema.parse({ version: 1, url: f.url, viewport: at, notes, ...extra });
    const down = { id: "a", operation: "move", target: ".vault", from: box, dy: 20 };
    const first = await checkNotes(c, spec([down]));
    assert.deepEqual([first.verdict, /y 0; asked for y 20 \(off by 20 px\)/.test(first.checks[0].detail)], ["fail", true]);
    await f.write("index.html", withCss(INVENTORY, "body{padding-top:20px}"));
    for (let i = 0; i < 2; i++) assert.equal((await checkNotes(c, spec([down]))).verdict, "pass");
    const mixed = await checkNotes(c, spec([down, { id: "n", operation: "note", text: "feels crowded" }, { id: "b", operation: "align", target: ".hud", anchor: ".vault", edge: "right" }, { id: "g", operation: "gap", target: ".grid b:nth-child(2)", anchor: ".grid b:first-child", axis: "x", size: 16 }, { id: "p", operation: "preserve", target: ".hud", from: { x: 1148, y: 556, width: 120, height: 32 } }]));
    assert.deepEqual(mixed.checks.map((x) => x.verdict), ["pass", "skipped", "fail", "pass", "pass"]);
    const text = await checkNotes(c, spec([{ id: "n", operation: "note", text: "nicer" }]));
    assert.notEqual(text.verdict, "pass", "words alone never pass");
  }));

test("instructions: a target that is gone or repeated, and a conflict with a lock, block the check", opts, () =>
  page(INVENTORY, async (f) => {
    const c = ctx(f);
    await visualLock(c, lock(f));
    await approve(f.dir, c.outDir, "hud");
    const from = { x: 1148, y: 556, width: 120, height: 32 };
    const r = await checkNotes(c, notesSchema.parse({ version: 1, url: f.url, viewport: at, lock: "hud", notes: [{ id: "locked", operation: "move", target: ".hud", from, dx: -10 }, { id: "gone", operation: "move", target: ".nope", from, dx: 1 }, { id: "many", operation: "move", target: ".grid b", from, dx: 1 }] }));
    assert.deepEqual(r.checks.map((x) => x.verdict), ["unknown", "unknown", "unknown"]);
    assert.match(r.checks[0].detail, /is locked as "hud"/);
    assert.match(r.checks[1].detail, /not on the page/);
    assert.match(r.checks[2].detail, /matches 4 elements/);
    await mkdir(join(f.dir, "x"), { recursive: true });
    await rm(join(f.dir, "x"), { recursive: true });
  }));

test("instructions: an edge can only line up with an edge of the same direction", () => {
  const boxes = new Map([["a", { count: 1, box: { x: 0, y: 0, width: 10, height: 10 } }], ["b", { count: 1, box: { x: 50, y: 50, width: 10, height: 10 } }]]);
  const n = (over: object): Note => ({ id: "x", tolerance: 1, operation: "align", target: "a", anchor: "b", edge: "left", offset: 0, ...over }) as Note;
  assert.equal(checkNote(n({ anchorEdge: "top" }), boxes).verdict, "unknown");
  assert.equal(checkNote(n({ offset: -50 }), boxes).verdict, "pass");
});
