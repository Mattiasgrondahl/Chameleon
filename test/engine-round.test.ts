import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { capturePage } from "../src/capture.js";
import { test } from "node:test";
import sharp from "sharp";
import { largestDifference } from "../src/checks/motion.js";
import { checkOverride } from "../src/checks/debug.js";
import { replayScenario, scenarioSchema } from "../src/checks/scenario.js";
import { measureRegion } from "../src/checks/style.js";
import { loadImage } from "../src/compare.js";
import { runInspection } from "../src/inspect.js";

test("a refused property says what to write instead", () => {
  const hint = (property: string) => () => checkOverride({ selector: "#a", property, value: "2px" });
  assert.throws(hint("border"), /border-width, border-style and border-color/);
  assert.throws(hint("background"), /background-color/);
  assert.throws(hint("--w"), /uses the variable/);
});

test("moments between sparse samples are not counted as compared", () => {
  const dense = [0, 100, 200, 300, 400].map((t) => ({ t, value: t }));
  const sparse = [0, 200, 400].map((t) => ({ t, value: t }));
  assert.equal(largestDifference(sparse, dense, 120).unseen, true);
  assert.equal(largestDifference(dense, dense, 120).unseen, false);
  // One clip ending earlier is judged by its end, not here.
  assert.equal(largestDifference(dense.slice(0, 3), dense, 120).unseen, false);
});

test("a corner radius is read as the CSS value", async () => {
  for (const [bg, fg] of [["#111827", "#1f2937"], ["#ffffff", "#2255dd"]]) {
    for (const r of [12, 24]) {
      const svg = `<svg width="200" height="100" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="100" fill="${bg}"/><rect x="10" y="10" width="180" height="80" rx="${r}" fill="${fg}"/></svg>`;
      const got = measureRegion(await loadImage(await sharp(Buffer.from(svg)).png().toBuffer()), { x: 10, y: 10, width: 180, height: 80 }).radius as number;
      assert.ok(Math.abs(got - r) <= 1, `${fg} ${r}: ${got}`);
    }
  }
});

test("a style approved before that change is still read the way it was approved", async () => {
  const svg = `<svg width="200" height="100" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="100" fill="#ffffff"/><rect x="10" y="10" width="180" height="80" rx="24" fill="#2255dd"/></svg>`;
  const img = await loadImage(await sharp(Buffer.from(svg)).png().toBuffer());
  const box = { x: 10, y: 10, width: 180, height: 80 };
  // The fill of a circle of 24 px fully covers its first row from x = 24 - sqrt(2 * 24 - 1) = 17.1 at the latest.
  const edge = measureRegion(img, box, "edge").radius as number;
  assert.ok(edge >= 17 && edge <= 23, String(edge));
  assert.ok(Math.abs((measureRegion(img, box).radius as number) - 24) <= 1);
});

test("a scenario capture takes the scale of its design image", () => {
  const spec = scenarioSchema.parse({ version: 1, scenario: "s", url: "a.html", viewport: { width: 400, height: 300 }, steps: [{ op: "capture", state: "a", reference: "a.png", scale: 2 }] });
  assert.equal((spec.steps[0] as { scale: number }).scale, 2);
});

test("a reference of a few pixels is refused, not passed", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "ref-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const one = join(dir, "one.png");
  await sharp({ create: { width: 1, height: 1, channels: 3, background: "#fff" } }).png().toFile(one);
  await assert.rejects(runInspection({ reference: one, url: "http://127.0.0.1:9/", baseDir: dir }), /too small to be a design/);
});

const PAGE = (extra: string) => `<!doctype html><meta charset=utf-8><style>
body{margin:0;background:#f4f5f7;font:14px/20px Arial}header{display:flex;justify-content:space-between;padding:16px 32px;background:#fff}
nav{display:flex;gap:24px}main{padding:32px}.grid{display:flex;gap:24px}.card{width:260px;padding:24px;background:#fff;border:1px solid #d9dce1;border-radius:12px}
h2{margin:0 0 8px;font-size:18px}p{margin:0 0 16px}.btn{display:inline-block;padding:10px 20px;background:#2b59ff;color:#fff;border-radius:8px}
.badge{display:inline-block;padding:2px 8px;margin-bottom:12px;background:#e6f4ea;border-radius:9px}footer{margin:32px}${extra}</style>
<header><b>Northwind</b><nav><span>Docs</span><span>Pricing</span><span>Support</span></nav></header><main><div class=grid>
<div class=card id=starter><h2>Starter</h2><p>For one person trying things out on small sites.</p><span class=btn>Choose Starter</span></div>
<div class=card id=team><span class=badge>Popular</span><br><h2>Team</h2><p>For a group that ships together every week.</p><span class=btn>Choose Team</span></div>
<div class=card id=scale><h2>Scale</h2><p>For many teams with audit needs and support.</p><span class=btn>Choose Scale</span></div></div></main><footer>Prices exclude tax.</footer>`;

/** Findings of the page with `bad` against a picture of it with `good`. */
async function findingsOf(dir: string, good: string, bad: string) {
  const design = join(dir, "design.png");
  await writeFile(join(dir, "good.html"), PAGE(good));
  await writeFile(join(dir, "bad.html"), PAGE(good + bad));
  await writeFile(design, (await capturePage({ url: pathToFileURL(join(dir, "good.html")).href, width: 1000, height: 640, allowFileUrl: () => true })).screenshot);
  return (await runInspection({ reference: design, url: join(dir, "bad.html"), baseDir: dir, outDir: join(dir, "out"), allowFileUrl: () => true })).result.findings;
}

test("what is missing is named, and its side effects are not blamed", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "row-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const badge = await findingsOf(dir, "", "#team .badge,#team .badge+br{display:none}");
  assert.ok(!badge.some((f) => f.element === "#starter" && f.category === "spacing" && f.severity !== "low"), JSON.stringify(badge));
  const nav = await findingsOf(dir, "", "nav span:nth-child(2){display:none}");
  assert.ok(nav.some((f) => f.category === "missing-element" && f.element === "nav"), JSON.stringify(nav));
  const card = await findingsOf(dir, "", "#scale{display:none}");
  assert.ok(card.filter((f) => f.property === "width").every((f) => f.severity === "low"), JSON.stringify(card));
});

test("a recoloured page gives no padding faults", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "dark-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dark = "body{background:#111418;color:#eef0f3}header,.card{background:#1b1f26;border-color:#2c323c}";
  const design = join(dir, "dark.png");
  await writeFile(join(dir, "dark.html"), PAGE(dark));
  await writeFile(join(dir, "light.html"), PAGE(""));
  await writeFile(design, (await capturePage({ url: pathToFileURL(join(dir, "dark.html")).href, width: 1000, height: 640, allowFileUrl: () => true })).screenshot);
  const found = (await runInspection({ reference: design, url: join(dir, "light.html"), baseDir: dir, outDir: join(dir, "out"), allowFileUrl: () => true })).result.findings;
  assert.ok(!found.some((f) => f.property === "padding" && f.severity !== "low"), JSON.stringify(found));
});

test("two small screenshots are compared", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "icon-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await sharp({ create: { width: 12, height: 12, channels: 3, background: "#fff" } }).png().toFile(join(dir, "a.png"));
  await assert.doesNotReject(runInspection({ reference: join(dir, "a.png"), current: join(dir, "a.png"), baseDir: dir, outDir: join(dir, "out") }));
});

test("a scenario passes on a 2x picture of its own page", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "2x-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "a.html"), PAGE(""));
  await writeFile(join(dir, "a.png"), (await capturePage({ url: pathToFileURL(join(dir, "a.html")).href, width: 1000, height: 640, deviceScaleFactor: 2, allowFileUrl: () => true })).screenshot);
  const spec = scenarioSchema.parse({ version: 1, scenario: "s", url: "a.html", viewport: { width: 1000, height: 640 }, steps: [{ op: "capture", state: "a", reference: "a.png", scale: 2 }] });
  const got = await replayScenario({ baseDir: dir, outDir: join(dir, "out"), allowFileUrl: () => true, pageUrl: (u: string) => u, readPath: (p: string) => join(dir, p) } as never, spec);
  assert.equal(got.verdict, "pass", JSON.stringify(got.states));
});

test("a lost shadow is named on every card, also the one with its own fill", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "shade-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const found = await findingsOf(dir, ".card{box-shadow:0 4px 12px rgba(0,0,0,.12)}#team{background:#eef2ff}", ".card{box-shadow:none}");
  for (const card of ["#starter", "#team", "#scale"]) assert.ok(found.some((f) => f.element === card), JSON.stringify(found));
});
