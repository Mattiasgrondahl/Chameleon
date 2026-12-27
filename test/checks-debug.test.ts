// The visual debugger, end to end in a real browser, on the inventory example and ten other layouts.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { debugDesign, type DebugOptions } from "../src/checks/debug.js";
import { readEvidence } from "../src/checks/evidence.js";
import { browserAvailable, closeSharedBrowser, htmlOf, INVENTORY, LAYOUTS, withCss, withFixture } from "./checks-fixtures.js";

after(() => closeSharedBrowser());
const ready = await browserAvailable();
const opts = { timeout: 180_000, skip: ready ? false : "no browser" };
const WIDE = ".vault{max-width:1120px}";
const BASIC = fileURLToPath(new URL("../examples/inventory/index.html", import.meta.url));
const at = { width: 1280, height: 600 };

const run = (page: string, design: string, o: Partial<DebugOptions> = {}, size = at) =>
  withFixture(page, design, size, async (f) => {
    const before = await readFile(join(f.dir, "index.html"), "utf8");
    const r = await debugDesign({ reference: f.reference, url: f.url, baseDir: f.dir, reuseBrowser: true, ...o });
    assert.equal(await readFile(join(f.dir, "index.html"), "utf8"), before, "the inspected page is never edited");
    for (const id of r.evidence) assert.ok((await readEvidence(join(f.dir, ".design-inspector"), id)).length > 500);
    return r;
  });

test("inventory: one cause at the shared parent, a working trial, and nothing else left", opts, async () => {
  const r = await run(INVENTORY, withCss(INVENTORY, WIDE));
  assert.equal(r.primary?.target, "main.vault");
  assert.equal(r.primary?.kind, "width");
  assert.deepEqual(r.primary?.observation, { widthCssPx: 960, referenceWidthCssPx: 1120 });
  assert.equal(r.primary?.explanation, "trial-supported");
  assert.deepEqual(r.primary?.trial, { selectors: ["main.vault"], css: { "max-width": "1120px" } });
  assert.equal(r.trials[0].errorAfter, 0);
  assert.equal(r.trials[0].changedPixelsAfter, 0);
  assert.equal(r.otherCauses, 0, "the eight boxes inside do not each get a cause");
  assert.deepEqual(r.remaining, []);
  assert.ok(r.explained.length >= 5, "the ordinary findings it explains are named");
  assert.equal(r.currentVerdict, "fail", "a trial does not change the page");
  assert.ok(r.trials[0].guards.some((g) => g.id.startsWith("width-") && g.id !== "width-1280" && g.verdict === "pass"));
});

test("inventory: a fixed width looks perfect at 1280 and is rejected at 800", opts, async () => {
  const fixed = { selector: ".vault", css: { width: "1120px", "max-width": "none" } };
  const r = await run(INVENTORY, withCss(INVENTORY, WIDE), { tries: [fixed], controls: [800] });
  const [bad, good] = r.trials;
  assert.equal(bad.changedPixelsAfter, 0, "it does match the design at 1280");
  assert.equal(bad.verdict, "rejected");
  assert.match(bad.reason ?? "", /At 800 px the page becomes 11\d\d px wider|At 800 px the page becomes \d+ px wider/);
  assert.equal(good.verdict, "supported");
  assert.deepEqual(r.primary?.trial?.css, { "max-width": "1120px" });
  assert.ok(r.evidence.includes("debug-counterexample"));
});

test("inventory: a wrong colour on one tile survives the width correction as its own mistake", opts, async () => {
  const r = await run(withCss(INVENTORY, ".grid>b:nth-child(3){background:#c9d14e}"), withCss(INVENTORY, WIDE));
  assert.equal(r.primary?.target, "main.vault");
  assert.equal(r.primary?.explanation, "trial-supported");
  assert.equal(r.remaining.length, 1);
  assert.equal(r.remaining[0].kind, "background-color");
  assert.match(r.remaining[0].target, /b:nth-of-type\(3\)/);
  assert.match(r.remaining[0].summary, /#7d9cee/);
});

test("inventory: hiding the grid or moving the HUD is never an improvement", opts, async () => {
  const design = withCss(INVENTORY, WIDE);
  const css = { "max-width": "1120px" };
  for (const [name, tries, protect] of [
    ["opacity", [{ selector: ".grid", css: { opacity: "0" } }], []],
    ["clip", [{ selector: ".vault", css: { ...css, height: "60px", overflow: "hidden" } }], []],
    ["hud", [{ selector: ".hud", css: { right: "30px" } }], [".hud"]],
  ] as const) {
    const r = await run(INVENTORY, design, { tries: tries.map((t) => ({ selector: t.selector, css: t.css as Record<string, string> })), protect: [...protect], maxTrials: 0 });
    assert.notEqual(r.trials[0].verdict, "supported", name);
    assert.ok(r.trials[0].guards.some((g) => g.verdict === "fail"), `${name}: ${JSON.stringify(r.trials[0])}`);
  }
});

test("inventory: a 2x design export gives the same diagnosis", opts, async () => {
  await withFixture(INVENTORY, INVENTORY, at, async (f) => {
    const reference = await f.shot(withCss(INVENTORY, WIDE), "design2x.png", { ...at, deviceScaleFactor: 2 });
    const r = await debugDesign({ reference, referenceScale: 2, url: f.url, baseDir: f.dir, reuseBrowser: true });
    assert.deepEqual(r.primary?.observation, { widthCssPx: 960, referenceWidthCssPx: 1120 });
    assert.equal(r.primary?.explanation, "trial-supported");
  });
});

test("inventory: a tile can be looked at alone without losing the ancestor that causes its error", opts, async () => {
  const r = await run(INVENTORY, withCss(INVENTORY, WIDE), { selector: ".grid > b:nth-child(2)" });
  assert.equal(r.primary?.target, "main.vault");
});

test("a page that already matches has nothing to debug", opts, async () => {
  const r = await run(INVENTORY, INVENTORY);
  assert.equal(r.currentVerdict, "pass");
  assert.equal(r.primary, undefined);
  assert.deepEqual(r.trials, []);
});

for (const [name, f] of Object.entries(LAYOUTS)) {
  test(`${name}: the cause is ${f.kind} on ${f.target}, and a trial supports it`, opts, async () => {
    const r = await run(htmlOf(f, f.now), htmlOf(f, f.design), {}, { width: f.width, height: f.height ?? 420 });
    const p = r.primary;
    assert.equal(p?.target, f.target, JSON.stringify(r, null, 1));
    assert.equal(p?.kind, f.kind, JSON.stringify(p));
    for (const [k, v] of Object.entries(f.observation)) assert.ok(Math.abs(Number(p?.observation[k]) - v) <= 1, `${k}: ${p?.observation[k]}, not ${v}`);
    assert.ok(r.trials.some((t) => t.verdict === "supported" && t.errorAfter <= 4), JSON.stringify(r.trials, null, 1));
  });
}

test("trials take plain layout and paint values only", async () => {
  const base = { reference: "x.png", url: "http://localhost:1/" };
  for (const css of [{ "background-image": "url(http://x/)" }, { width: "1px; background: url(x)" }, { color: "var(--x)" }, { content: "'x'" }] as Record<string, string>[]) {
    await assert.rejects(debugDesign({ ...base, reference: BASIC, tries: [{ selector: "p", css }] }));
  }
});
