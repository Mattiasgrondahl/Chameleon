// Effects from several runs: one that starts its recording later, one side without the effect, a first sight whose
// frames before it are missing, and frames closer together than a millisecond.
import assert from "node:assert/strict";
import test from "node:test";
import { inspectVfx, vfxSchema } from "../src/scene/vfx.js";
import { CLEAR, draw, sceneDir, type RGBA } from "./scene-fixtures.js";

const E = { x: 120, y: 100 };
const times = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step + 1e-9) + 1 }, (_, i) => +(from + i * step).toFixed(4));
type Dir = Awaited<ReturnType<typeof sceneDir>>;
/** A ring that grows from `begin` on for `life` ms. The frames at `lost` are missing. */
async function ring(s: Dir, name: string, at: number[], begin: number, life: number, rate = 0.16, lost: number[] = []) {
  const out: { t: number; image: string | null }[] = [];
  for (const t of at) {
    const age = t - begin, r = 20 + rate * age, on = age >= -1e-9 && age < life;
    out.push({ t, image: lost.includes(t) ? null : await s.put(`${name}/${t}.png`, await draw(240, 200, (x, y): RGBA => (on && Math.abs(Math.hypot(x - E.x, y - E.y) - r) < 4 ? [255, 200, 80, 255] : CLEAR))) });
  }
  return { frames: out };
}
const judge = (s: Dir, reference: object[], current: object[], more: object = {}) => inspectVfx(s.ctx, vfxSchema.parse({ version: 1, op: "vfx", pass: "alpha", event: 400, emitter: E, reference: { runs: reference }, current: { runs: current }, ...more }));

test("vfx: a run whose recording starts later than the others does not end the check with an error", async () => {
  const s = await sceneDir();
  const r = await judge(s, [await ring(s, "a", times(300, 900, 50), 450, 300), await ring(s, "b", times(700, 1200, 50), 650, 400, 0.16, [700])], [await ring(s, "c", times(300, 900, 50), 450, 300), await ring(s, "d", times(300, 900, 50), 450, 301)]);
  assert.ok(["pass", "fail", "unknown"].includes(r.verdict));
  assert.ok(r.checks.length);
});

test("vfx: an effect that no current run shows is missing, also when nobody named an event or one reference run is blank", async () => {
  const s = await sceneDir();
  const t = times(300, 900, 50);
  const [on, two] = [await ring(s, "on", t, 450, 300), await ring(s, "two", t, 450, 300, 0.17)];
  const off = await ring(s, "off", t, 5000, 300);
  for (const [reference, more] of [[[on, two], { event: undefined }], [[on, off], {}]] as const) {
    const r = await judge(s, [...reference], [off, off], more);
    assert.equal(r.verdict, "fail", JSON.stringify(r.checks));
    assert.doesNotMatch(JSON.stringify(r.checks), /has no frame from the time/);
  }
});

test("vfx: identical clips with frames less than a millisecond apart are the same", async () => {
  const s = await sceneDir();
  const t = [...times(400, 440, 20), ...times(450, 456, 0.8), ...times(470, 800, 30)];
  const r = await judge(s, [await ring(s, "r", t, 450, 300, 1)], [await ring(s, "c", t, 450, 300, 1)]);
  assert.ok(!r.checks.some((c) => c.verdict === "fail"), JSON.stringify(r.checks));
});

test("vfx: missing frames before the first sight are not told as an effect that was there from the start", async () => {
  const s = await sceneDir();
  const t = times(300, 900, 50);
  const r = await judge(s, [await ring(s, "r", t, 450, 300)], [await ring(s, "c", t, 600, 300, 0.16, [300, 350, 400, 450, 500, 550])]);
  assert.doesNotMatch(JSON.stringify([r.checks, r.causes]), /from its first frame on|already there in the first frame/);
});
