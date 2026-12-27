// What the checks say and keep: motion curves in the reply, the words of a game difference, and
// pictures of an earlier run.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { readEvidence, saveEvidence } from "../src/checks/evidence.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { rects } from "./checks-fixtures.js";

let root = "";
before(async () => {
  root = await mkdtemp(join(tmpdir(), "di-checks15-"));
});
after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));

async function lab() {
  const dir = await mkdtemp(join(root, "p-"));
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => resolve(dir, p), pageUrl: (u) => u };
  const save = async (name: string, png: Buffer) => {
    await writeFile(join(dir, name), png);
    return name;
  };
  return { dir, ctx, save };
}

const T = [0, 50, 100, 150, 200, 250, 300];
const W = [60, 84, 106, 110, 102, 100, 100];
/** A square that grows. `dx` moves it sideways, more at each moment. */
const track = (dx: (i: number) => number = () => 0, times = T) => ({ points: times.map((t, i) => ({ t, box: { x: 200 - W[i] / 2 + dx(i), y: 100 - W[i] / 2, width: W[i], height: W[i] } })) });
const motion = (current: object, more: object = {}) => ({ version: 1, trigger: "tap", reference: track(), current, ...more });
type Curves = { property: string }[];

test("motion: the reply prints the curves that differ and names the ones that match; the file keeps all", async () => {
  const l = await lab();
  const r = await runCheck(l.ctx, "motion", motion(track((i) => i * 5)));
  assert.equal(r.verdict, "fail");
  assert.deepEqual((r.details.curves as Curves).map((c) => c.property), ["centerX"]);
  assert.equal(r.details.same, "Compared in both clips and equal: width, height, centerY.");
  const file = JSON.parse(await readFile(join(l.ctx.outDir, r.file), "utf8")) as { curves: Curves };
  assert.equal(file.curves.length, 4);

  const same = await runCheck(l.ctx, "motion", motion(track()));
  assert.equal(same.verdict, "pass");
  assert.deepEqual(same.details.curves, []);
  assert.equal(same.details.same, "Compared in both clips and equal: width, height, centerX, centerY.");
});

test("motion: a curve with something not known or not compared is never called equal", async () => {
  const l = await lab();
  // Both clips end while the shape still changes, so when it settles is not known.
  const short = { points: track().points.slice(0, 4) };
  const r = await runCheck(l.ctx, "motion", { version: 1, trigger: "tap", reference: short, current: short, properties: ["width"] });
  assert.equal((r.details.curves as Curves).length, 1);
  assert.equal(r.details.same, undefined);
  // Never seen in one clip.
  const lost = await runCheck(l.ctx, "motion", motion({ points: T.map((t) => ({ t, box: null })) }, { properties: ["width"] }));
  assert.equal(lost.verdict, "unknown");
  assert.equal((lost.details.curves as Curves).length, 1);
  assert.equal(lost.details.same, undefined);
  // Something that rests, with moments that no sample speaks for.
  const still = (times: number[]) => ({ points: times.map((t) => ({ t, box: { x: 10, y: 10, width: 20, height: 20 } })) });
  const sparse = await runCheck(l.ctx, "motion", { version: 1, reference: still([0, 100, 600]), current: still([0, 300, 600]), properties: ["width"] });
  assert.equal(sparse.details.same, undefined);
});

const hud = (x: number, y: number, w = 200, h = 100) => [{ x, y, w, h, fill: "#d9a441" }];

test("game: the direction is said in words, without a negative number or a footnote", async () => {
  const l = await lab();
  await l.save("ref.png", await rects(800, 600, "#182028", hud(300, 200)));
  await l.save("cur.png", await rects(800, 600, "#182028", hud(280, 170, 180, 80)));
  const reference = { x: 300, y: 200, width: 200, height: 100 };
  const run = (current: object) => runCheck(l.ctx, "game", { version: 1, reference: { image: "ref.png" }, current: { image: "cur.png" }, auto: false, pairs: [{ id: "panel", reference, current }] });
  const r = await run({ x: 280, y: 170, width: 180, height: 80 });
  assert.equal(r.problems[0].detail, "panel is 20 narrower, 20 shorter, 20 to the left (2.5% of the screen), 30 up (5% of the screen) (screenshot px).");
  const other = await run({ x: 320, y: 230, width: 220, height: 120 });
  assert.equal(other.problems[0].detail, "panel is 20 wider, 20 taller, 20 to the right (2.5% of the screen), 30 down (5% of the screen) (screenshot px).");
});

test("pictures: a later run of a check takes away what it did not draw again, and nothing else", async () => {
  const l = await lab();
  const evidence = join(l.ctx.outDir, "evidence");
  await l.save("ref.png", await rects(800, 600, "#182028", hud(300, 200)));
  await l.save("moved.png", await rects(800, 600, "#182028", hud(340, 200)));
  const game = (image: string) => runCheck(l.ctx, "game", { version: 1, reference: { image: "ref.png" }, current: { image } });
  assert.deepEqual((await game("moved.png")).evidence, ["game-difference"]);

  // Clips of frames give a curve and frames; lists of boxes give the curve alone.
  const clip = async (name: string, shift: number) => ({
    start: { x: 170, y: 70, width: 60, height: 60 },
    frames: await Promise.all(W.map(async (w, i) => ({ t: T[i], image: await l.save(`${name}${i}.png`, await rects(400, 200, "#1a2230", [{ x: 200 - w / 2 + shift, y: 100 - w / 2, w, h: w, fill: "#e0b050" }])) }))),
  });
  const drawn = await runCheck(l.ctx, "motion", { version: 1, trigger: "tap", reference: await clip("r", 0), current: await clip("c", 20) });
  assert.deepEqual(drawn.evidence, ["motion-curve", "motion-frames"]);
  await saveEvidence(l.ctx.outDir, "not-from-a-run", Buffer.from("x"));
  await writeFile(join(evidence, "mine.png"), "the user's own");

  await runCheck(l.ctx, "motion", motion(track((i) => i * 5)));
  await readEvidence(l.ctx.outDir, "motion-curve");
  await assert.rejects(readEvidence(l.ctx.outDir, "motion-frames"), /a newer check replaced it/);
  await readEvidence(l.ctx.outDir, "game-difference");

  // A run that could not be done has no answer, so the last answer keeps its picture.
  await assert.rejects(game("gone.png"));
  await readEvidence(l.ctx.outDir, "game-difference");

  assert.deepEqual((await game("ref.png")).evidence, []);
  await assert.rejects(readEvidence(l.ctx.outDir, "game-difference"), /a newer check replaced it/);
  assert.deepEqual((await readdir(evidence)).sort(), ["mine.png", "motion-curve.png", "not-from-a-run.png"]);
});

test("pictures: a broken or made-up list of owners removes nothing outside the pictures", async () => {
  const l = await lab();
  await l.save("ref.png", await rects(800, 600, "#182028", hud(300, 200)));
  const game = () => runCheck(l.ctx, "game", { version: 1, reference: { image: "ref.png" }, current: { image: "ref.png" } });
  await saveEvidence(l.ctx.outDir, "kept", Buffer.from("x"));
  await writeFile(join(l.dir, "outside.png"), "not ours");
  for (const text of ["{", "null", "[1]", JSON.stringify({ game: ["../../outside", "..\\..\\outside", 7] }), JSON.stringify({ game: "kept" })]) {
    await writeFile(join(l.ctx.outDir, "evidence-owners.json"), text).catch(() => undefined);
    assert.equal((await game()).verdict, "pass", text);
  }
  assert.equal(await readFile(join(l.dir, "outside.png"), "utf8"), "not ours");
  await readEvidence(l.ctx.outDir, "kept");
});
