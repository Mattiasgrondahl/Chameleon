import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { animationSchema, inspectAnimation, turnBetween } from "../src/scene/animation.js";
import { sceneDir } from "./scene-fixtures.js";

type P3 = [number, number, number];
type Pose = Record<string, P3>;
const plus = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const every = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step + 1e-9) + 1 }, (_, i) => from + i * step);

/** A foot that stands at the first place, and moves in an arc to each next one. */
const FEET = {
  L: [[-0.2, 0, 0], [0.3, 200, 400], [0.9, 800, 1e9]],
  R: [[0.1, -1e9, 200], [0.65, 600, 1e9]],
};
function ankle(steps: number[][], t: number, lift: number): P3 {
  if (t <= steps[0][2]) return [steps[0][0], 0.08, 0];
  for (let i = 0; i < steps.length; i++) {
    const [x, from, to] = steps[i];
    if (t >= from && t <= to) return [x, 0.08, 0];
    if (t < from) {
      const [px, , off] = steps[i - 1];
      const k = (t - off) / (from - off);
      return [px + (x - px) * k, 0.08 + lift * Math.sin(Math.PI * k), 0];
    }
  }
  throw new Error("no step");
}
/** Walking along x at 1 unit per second, seen as joints. Thigh and shin are 0.5 long, up is y, the floor is at 0. */
function walk(t: number): Pose {
  const pelvis: P3 = [t / 1000, 0.95, 0];
  const chest = plus(pelvis, [0, 0.4, 0]);
  const out: Pose = { pelvis, chest, neck: plus(chest, [0, 0.12, 0]), head: plus(chest, [0, 0.3, 0]) };
  for (const [s, z] of [["L", 0.1], ["R", -0.1]] as const) {
    const hip = plus(pelvis, [0, 0, z]);
    const a = plus(ankle(FEET[s], t, 0.15), [0, 0, z]);
    const [dx, dy] = [a[0] - hip[0], a[1] - hip[1]];
    const d = Math.hypot(dx, dy);
    const h = Math.sqrt(0.25 - (d / 2) ** 2);
    // Both halves of the leg are equally long, so the knee lies over the middle, in front.
    const knee: P3 = [hip[0] + dx / 2 - (dy / d) * h, hip[1] + dy / 2 + (dx / d) * h, z];
    Object.assign(out, { [`hip${s}`]: hip, [`knee${s}`]: knee, [`ankle${s}`]: a, [`heel${s}`]: plus(a, [-0.05, -0.08, 0]), [`toe${s}`]: plus(a, [0.15, -0.08, 0]) });
    const shoulder = plus(chest, [0, 0.05, 2 * z]);
    const q = 0.5 * Math.sin((2 * Math.PI * t) / 800) * (s === "L" ? 1 : -1);
    const elbow = plus(shoulder, [0.3 * Math.sin(q), -0.3 * Math.cos(q), 0]);
    const wrist = plus(elbow, [0.25 * Math.cos(q), 0.25 * Math.sin(q), 0]);
    Object.assign(out, { [`shoulder${s}`]: shoulder, [`elbow${s}`]: elbow, [`wrist${s}`]: wrist, [`hand${s}`]: plus(wrist, [0.08 * Math.cos(q), 0.08 * Math.sin(q), 0]) });
  }
  return out;
}
const NAMES = Object.keys(walk(0));
const ROLES = Object.fromEntries(NAMES.map((n) => [n, n]));
const TIMES = every(0, 1000, 50);

interface Making {
  times?: number[];
  more?: object;
  /** Last word on each sample. */
  sample?: (id: string, t: number, at: number[]) => object | undefined;
  space?: "world" | "image";
}
function clip(pose: (t: number) => Record<string, number[]>, o: Making = {}) {
  const times = o.times ?? TIMES;
  const tracks = Object.keys(pose(times[0])).map((id) => ({ id, space: o.space ?? "world", samples: times.map((t) => ({ t, at: pose(t)[id], ...o.sample?.(id, t, pose(t)[id]) })) }));
  return { version: 1, kind: "scene-export", clock: "clip-start", floor: 0, tracks, ...o.more };
}
const TOL = { place: 0.02 };
const go = async (reference: object, current: object, spec: object = {}) => {
  const s = await sceneDir();
  return { ...s, r: await inspectAnimation(s.ctx, animationSchema.parse({ version: 1, op: "animation", reference, current, roles: ROLES, tolerances: TOL, ...spec })) };
};
type Result = Awaited<ReturnType<typeof inspectAnimation>>;
const check = (r: Result, id: string) => r.checks.find((c) => c.id === id);
const verdict = (r: Result, id: string) => check(r, id)?.verdict;
const failed = (r: Result) => r.checks.filter((c) => c.verdict === "fail").map((c) => c.id);
const size = (r: Result) => JSON.stringify({ verdict: r.verdict, headline: r.headline, checks: r.checks.filter((c) => c.verdict === "fail").slice(0, 5), causes: r.causes.slice(0, 3), missing: r.missing.slice(0, 3) }).length;
const STANCE = [{ role: "heelL", from: 200, to: 400 }];

/** One joint alone along x, for the numbers of the assignment. */
const foot = (list: [number, number | null, string?][], y = 0) => ({ version: 1, kind: "scene-export", clock: "clip-start", floor: 0, tracks: [{ id: "boot", space: "world", samples: list.map(([t, x, state]) => ({ t, at: x === null ? null : [x, y, 0], ...(state ? { state } : {}) })) }] });
const STILL = foot([[200, 0], [300, 0], [400, 0]]);
const oneFoot = async (cur: object, spec: object = {}, ref: object = STILL) => (await go(ref, cur, { roles: { heelL: "boot" }, contacts: STANCE, ...spec })).r;

test("animation: a clean walk fits, with nothing to correct", async () => {
  const { r } = await go(clip(walk), clip(walk), { contacts: [...STANCE, { role: "heelR", from: 0, to: 200 }], hold: [{ hand: "handR", object: "handL", from: 0, to: 1000 }] });
  assert.equal(r.verdict, "pass", JSON.stringify(r.checks));
  assert.deepEqual(r.causes, []);
  assert.ok(r.checks.length < 14);
  for (const id of ["travel", "pose", "timing", "raw-place", "foot-heelL-slide", "foot-heelL-floor", "foot-heelL-down", "hold-handR"]) assert.equal(verdict(r, id), "pass", id);
});

test("animation: the sliding foot of the assignment drifts by 0.12", async () => {
  const r = await oneFoot(foot([[200, 0], [300, 0.06], [400, 0.12]]));
  const c = check(r, "foot-heelL-slide")!;
  assert.equal(c.verdict, "fail");
  assert.deepEqual([c.q!.value, c.q!.reference, c.q!.delta], [0.12, 0, 0.12]);
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /^heelL slides 0\.12 unit between 200 and 400 ms/);
  assert.deepEqual(r.causes[0].change, { control: "heelL drift", from: 0.12, to: 0, unit: "unit" });
  assert.equal((await oneFoot(STILL)).verdict, "pass");
});

test("animation: a foot that goes out and back has no drift, but a distance", async () => {
  const r = await oneFoot(foot([[200, 0], [300, 0.06], [400, 0]]));
  const c = check(r, "foot-heelL-slide")!;
  assert.equal(c.verdict, "fail");
  assert.equal(c.q!.value, 0.12);
  assert.match(c.detail, /away and back/);
  assert.match(r.causes[0].what, /moves away and back \(0\.12 unit\)/);
  assert.equal(r.causes.length, 1);
  // Trembling far below the limit adds up over many samples, and is no slide.
  const times = every(200, 400, 2);
  const tremble = foot(times.map((t, i) => [t, i % 2 ? 0.0005 : 0]));
  assert.equal((await oneFoot(tremble, {}, foot(times.map((t) => [t, 0])))).verdict, "pass");
});

test("animation: a hidden, lost or missing foot is unknown, never at rest", async () => {
  for (const cur of [foot([[200, 0], [300, null, "hidden"], [400, 0]]), foot([[200, 0], [300, 0, "hidden"], [400, 0]]), foot([[200, 0], [300, null, "lost"], [400, 0]]), foot([[200, 0], [400, 0]]), foot([[200, 0], [300, 0]])]) {
    const r = await oneFoot(cur);
    assert.equal(r.verdict, "unknown");
    assert.equal(verdict(r, "foot-heelL-slide"), "unknown");
    assert.deepEqual(r.causes, []);
  }
  const { r } = await go(clip(walk), clip(walk, { sample: (id, t) => (id === "ankleL" && t >= 300 && t <= 350 ? { at: null, state: "hidden" } : undefined) }), { contacts: [{ role: "ankleL", from: 200, to: 400 }] });
  assert.equal(r.verdict, "unknown");
  assert.match(check(r, "seen")!.detail, /ankleL in the current side from 300 to 350 ms/);
  assert.equal(verdict(r, "foot-ankleL-slide"), "unknown");
  assert.match(r.missing.join(" "), /ankleL/);
  assert.equal(verdict((await go(clip(walk), clip(walk, { sample: (id, t) => (id === "pelvis" && t === 300 ? { at: null, state: "outside" } : undefined) }))).r, "travel"), "unknown");
});

test("animation: a known miss stays a miss when another joint is hidden", async () => {
  const { r } = await go(clip(walk), clip((t) => ({ ...walk(t), pelvis: walk(t).pelvis, headTop: walk(t).head }), { sample: (id, t, at) => (id === "head" ? { at: [at[0] + 0.2, at[1], at[2]] } : id === "ankleR" && t === 500 ? { at: null, state: "lost" } : undefined) }));
  assert.equal(r.verdict, "fail");
  assert.equal(verdict(r, "seen"), "unknown");
  assert.equal(verdict(r, "pose-head"), "fail");
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /^head /);
});

/** The left boot slides 0.12 while it should stand, and the leg follows it. The body keeps its path. */
const sliding = (t: number): Pose => {
  const w = walk(t);
  const x = t <= 200 ? 0 : t <= 400 ? (0.12 * (t - 200)) / 200 : t < 800 ? 0.12 * (1 - (t - 400) / 400) : 0;
  const a = plus(w.ankleL, [x, 0, 0]);
  const [dx, dy] = [a[0] - w.hipL[0], a[1] - w.hipL[1]];
  const d = Math.hypot(dx, dy);
  const h = Math.sqrt(0.25 - (d / 2) ** 2);
  return { ...w, ankleL: a, heelL: plus(w.heelL, [x, 0, 0]), toeL: plus(w.toeL, [x, 0, 0]), kneeL: [w.hipL[0] + dx / 2 - (dy / d) * h, w.hipL[1] + dy / 2 + (dx / d) * h, 0.1] };
};

test("animation: a planted boot that slides under a body on the right path is one cause", async () => {
  const { r } = await go(clip(walk), clip(sliding), { contacts: STANCE });
  assert.equal(r.verdict, "fail");
  assert.equal(verdict(r, "travel"), "pass");
  assert.equal(check(r, "foot-heelL-slide")!.q!.delta, 0.12);
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /^heelL slides 0\.12/);
  assert.match(r.headline, /^The path of the body fits\. heelL slides/);
  assert.ok(size(r) < 2600, String(size(r)));
});

test("animation: a second mistake stays visible next to the sliding foot", async () => {
  // The right hand and all it leads to hang 0.1 lower: the elbow is right, the wrist is not.
  const { r } = await go(clip(walk), clip((t) => { const w = sliding(t); return { ...w, wristR: plus(w.wristR, [0, -0.1, 0]), handR: plus(w.handR, [0, -0.1, 0]) }; }), { contacts: STANCE });
  assert.equal(r.causes.length, 2, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /^heelL slides/);
  assert.match(r.causes[1].what, /^wristR /);
});

test("animation: a shifted body is travel, not pose and not a slide", async () => {
  const { r } = await go(clip(walk), clip((t) => Object.fromEntries(Object.entries(walk(t)).map(([k, v]) => [k, plus(v, [0.3, 0, 0])]))), { contacts: STANCE });
  assert.equal(r.verdict, "fail");
  assert.equal(verdict(r, "travel"), "fail");
  assert.equal(check(r, "travel")!.q!.delta, 0.3);
  assert.equal(verdict(r, "pose"), "pass");
  assert.equal(verdict(r, "foot-heelL-slide"), "pass");
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /whole body stands 0\.3 unit off the whole time \(x \+0\.3\)/);
  assert.deepEqual(r.causes[0].change, { control: "pelvis x at 0 ms", from: 0.3, to: 0, unit: "unit" });
  assert.match(r.headline, /^The pose fits and planted feet hold\. The whole body/);
});

test("animation: a body that travels too far is not hidden by a right pose, and its feet slide because of it", async () => {
  // 1.3 instead of 1 unit in the same time, with the same pose: the planted foot moves 0.3 * 0.2 = 0.06.
  const { r } = await go(clip(walk), clip((t) => Object.fromEntries(Object.entries(walk(t)).map(([k, v]) => [k, plus(v, [(0.3 * t) / 1000, 0, 0])]))), { contacts: STANCE });
  assert.equal(verdict(r, "pose"), "pass");
  assert.equal(verdict(r, "travel"), "fail");
  assert.equal(check(r, "foot-heelL-slide")!.q!.delta, 0.06);
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /The body travels 1\.3 unit; the reference travels 1\./);
  assert.deepEqual(r.causes[0].change, { control: "distance travelled", from: 1.3, to: 1, unit: "unit" });
});

test("animation: a larger rig with the same pose passes, and the size is told", async () => {
  // 1.25 times as large around a pelvis that is as much higher: every bone keeps its direction.
  const big = (t: number): Pose => { const w = walk(t); return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, [w.pelvis[0] + 1.25 * (v[0] - w.pelvis[0]), 1.25 * v[1], 1.25 * v[2]] as P3])); };
  const { r } = await go(clip(walk), clip(big));
  assert.equal(r.verdict, "pass", JSON.stringify(r.checks));
  assert.deepEqual(r.causes, []);
  assert.equal(verdict(r, "raw-place"), "skipped");
  assert.match(r.headline, /1\.25 times as large/);
  assert.equal((r.data.sizes as { ratio: number }).ratio, 1.25);
  // Longer legs alone. The hip is 0.95 over the floor, so around the same pelvis the heel ends 0.2 * 0.95 = 0.19 under it.
  const legs = (up: number) => (t: number): Pose => { const w = walk(t); return Object.fromEntries(Object.entries(w).map(([k, v]) => { const hip = w[`hip${k.at(-1)}`]; return [k, plus(/^(knee|ankle|heel|toe)/.test(k) ? [0, 1, 2].map((i) => hip[i] + 1.2 * (v[i] - hip[i])) as P3 : v, [0, up, 0])]; })); };
  const long = (await go(clip(walk), clip(legs(0.19)))).r;
  assert.equal(long.verdict, "pass", JSON.stringify(long.checks));
  assert.match(long.notes.join(" "), /1\.2 times/);
  const sunk = (await go(clip(walk), clip(legs(0)))).r;
  assert.equal(sunk.verdict, "fail");
  assert.equal(sunk.causes.length, 1, JSON.stringify(sunk.causes));
  assert.match(sunk.causes[0].what, /under the floor/);
  assert.equal(check(sunk, "floor")!.q!.value, -0.19);
  // A body that falls from its own height to the one of the reference is no reading of the size: 0.25 * 0.95.
  const falls = (await go(clip(walk), clip((t) => { const w = big(t); return t < 400 || t > 550 ? w : Object.fromEntries(Object.entries(w).map(([k, v]) => [k, plus(v, [0, -0.2375, 0])])); }))).r;
  assert.match(falls.causes[0].what, /leaves its path at 400 ms, by up to 0\.238 unit/);
  // Without a floor nobody knows whether a larger body hangs in the air.
  const open = { more: { floor: undefined } };
  const hangs = (await go(clip(walk, open), clip((t) => Object.fromEntries(Object.entries(big(t)).map(([k, v]) => [k, plus(v, [0, 2, 0])])), open))).r;
  assert.equal(hangs.verdict, "unknown");
  assert.deepEqual(hangs.causes, []);
  assert.match(hangs.missing.join(" "), /"floor"/);
  // The size does not excuse a wrong pose.
  const bent = (await go(clip(walk), clip((t) => { const w = big(t); return { ...w, head: plus(w.head, [0.2, 0, 0]) }; }))).r;
  assert.equal(bent.verdict, "fail");
});

test("animation: swapped left and right labels are recognised", async () => {
  const swapped = Object.fromEntries(NAMES.map((n) => [n, n.replace(/([LR])$/, (c) => (c === "L" ? "R" : "L"))]));
  const { r } = await go(clip(walk), clip(walk), { roles: { reference: ROLES, current: swapped }, contacts: STANCE });
  assert.equal(r.verdict, "fail");
  assert.equal(verdict(r, "travel"), "pass");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /Left and right are swapped/);
  assert.ok(size(r) < 2200, String(size(r)));
});

test("animation: a late start is a delay in ms, and the raw miss stays", async () => {
  const { r } = await go(clip(walk), clip((t) => walk(t - 100), { times: every(0, 1100, 50) }), { contacts: STANCE });
  assert.equal(r.verdict, "fail");
  assert.ok(failed(r).includes("timing") && failed(r).includes("travel"));
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.ok(Math.abs(check(r, "timing")!.q!.value - 100) < 2, String(check(r, "timing")!.q!.value));
  assert.match(r.causes[0].what, /The same movement starts (99|100|101)(\.\d+)? ms later/);
  assert.ok(size(r) < 2600, String(size(r)));
  // Without a known clock the same export may only count from another moment.
  const open = (await go(clip(walk, { more: { clock: null } }), clip((t) => walk(t - 100), { times: every(0, 1100, 50), more: { clock: null } }), { contacts: STANCE })).r;
  assert.equal(open.verdict, "unknown");
  assert.equal(open.causes[0].basis, "possible");
  assert.equal(verdict(open, "foot-heelL-slide"), "pass");
});

test("animation: a delay does not hide a joint that is wrong as well", async () => {
  const { r } = await go(clip(walk), clip((t) => { const w = walk(t - 100); return { ...w, head: plus(w.head, [0.2, 0, 0]) }; }, { times: every(0, 1100, 50) }));
  assert.match(r.causes[0].what, /starts .* ms later/);
  assert.equal(r.causes.length, 2, JSON.stringify(r.causes));
  assert.match(r.causes[1].what, /^head /);
});

test("animation: the same movement at another speed keeps both durations", async () => {
  const { r } = await go(clip(walk), clip((t) => walk(t / 1.4), { times: every(0, 1400, 50) }));
  assert.equal(r.verdict, "fail");
  const c = check(r, "timing")!;
  assert.ok(Math.abs(c.q!.value - 1400) < 25 && c.q!.reference === 1000, JSON.stringify(c));
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /plays slower/);
});

test("animation: a clip at another frame rate is no mistake", async () => {
  const { r } = await go(clip(walk, { times: every(0, 1000, 1000 / 60) }), clip(walk, { times: every(0, 1000, 1000 / 24) }));
  assert.equal(r.verdict, "pass", JSON.stringify(r.checks));
  // A single frame that jumps is not smoothed away by it.
  const pop = (await go(clip(walk, { times: every(0, 1000, 1000 / 60) }), clip(walk, { times: every(0, 1000, 1000 / 24), sample: (id, t, at) => (id === "elbowL" && Math.abs(t - 500) < 1 ? { at: [at[0] + 0.15, at[1], at[2]] } : undefined) }))).r;
  assert.equal(pop.verdict, "fail");
  assert.match(pop.causes[0].what, /^elbowL .*500 ms/);
  assert.match(pop.causes[0].because, /at the end it fits again/);
});

test("animation: a bent elbow is told once, with its angle, and the hand hangs on it", async () => {
  // The forearm stands at 90 degrees to the upper arm in the reference, and at 90 + 30 now.
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  const bend = (w: Pose): Pose => { const turn = (q: P3): P3 => { const [x, y] = [q[0] - w.elbowR[0], q[1] - w.elbowR[1]]; return [w.elbowR[0] + c * x + s * y, w.elbowR[1] - s * x + c * y, q[2]]; }; return { ...w, wristR: turn(w.wristR), handR: turn(w.handR) }; };
  const { r } = await go(clip(walk), clip((t) => bend(walk(t))));
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /^wristR is turned wrong at elbowR: up to 30° off/);
  assert.match(r.causes[0].because, /handR follows/);
  assert.equal(r.causes[0].change!.unit, "deg");
  assert.deepEqual([r.causes[0].change!.from, r.causes[0].change!.to], [120, 90]);
  assert.equal(verdict(r, "travel"), "pass");
});

test("animation: one joint out of place is one cause, though two bones point wrong", async () => {
  const { r } = await go(clip(walk), clip((t) => { const w = walk(t); return { ...w, kneeR: plus(w.kneeR, [0, 0, 0.15]) }; }));
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /^kneeR is in the wrong place, while ankleR is right/);
});

test("animation: what hangs on a turned joint follows it, far up the chain as well", async () => {
  const lean = (w: Pose, k: string, v: P3): P3 => { const [c, s] = [Math.cos(Math.PI / 12), Math.sin(Math.PI / 12)]; const [x, y] = [v[0] - w.pelvis[0], v[1] - w.pelvis[1]]; return /^(chest|neck|head|shoulder|elbow|wrist|hand)/.test(k) ? [w.pelvis[0] + c * x + s * y, w.pelvis[1] - s * x + c * y, v[2]] : v; };
  const { r } = await go(clip(walk), clip((t) => { const w = walk(t); return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, lean(w, k, v)])); }));
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /^chest is turned wrong at pelvis: up to 15° off/);
  // A pelvis that is wrong by itself does not make the hips wrong.
  const alone = (await go(clip(walk), clip((t) => { const w = walk(t); return { ...w, pelvis: plus(w.pelvis, [0, 0.1, 0]) }; }))).r;
  assert.equal(alone.causes.length, 1, JSON.stringify(alone.causes));
  assert.match(alone.causes[0].what, /^pelvis alone is up to 0\.1 unit off/);
});

test("animation: a small miss that no bone shows is still a miss, and longer arms are not", async () => {
  // 0.03 on a shin of 0.5 turns it by at most 3.5 degrees.
  const { r } = await go(clip(walk), clip((t) => Object.fromEntries(Object.entries(walk(t)).map(([k, v]) => [k, /^(ankle|heel|toe)R/.test(k) ? plus(v, [0.03, 0, 0]) : v]))));
  assert.equal(verdict(r, "pose"), "pass");
  assert.equal(verdict(r, "raw-place"), "fail");
  assert.equal(r.causes[0].basis, "possible");
  const arms = (await go(clip(walk), clip((t) => { const w = walk(t); return Object.fromEntries(Object.entries(w).map(([k, v]) => { const s = w[`shoulder${k.at(-1)}`]; return [k, /^(elbow|wrist|hand)/.test(k) ? [0, 1, 2].map((i) => s[i] + 1.3 * (v[i] - s[i])) as P3 : v]; })); }))).r;
  assert.equal(arms.verdict, "pass", JSON.stringify(arms.checks));
});

test("animation: a clip that stands still, and one that is known too badly", async () => {
  const frozen = (await go(clip(walk), clip(() => walk(0)))).r;
  assert.equal(frozen.causes.length, 1);
  assert.match(frozen.causes[0].what, /does not move/);
  const vague = (await go(clip(walk), clip(walk, { sample: () => ({ error: 0.1 }) }), { contacts: STANCE })).r;
  assert.equal(vague.verdict, "unknown");
  assert.deepEqual(vague.causes, []);
});

test("animation: a body that faces another way is one cause", async () => {
  const a = Math.PI / 9; // 20 degrees
  const { r } = await go(clip(walk), clip((t) => { const w = walk(t); return Object.fromEntries(Object.entries(w).map(([k, v]) => { const [x, z] = [v[0] - w.pelvis[0], v[2]]; return [k, [w.pelvis[0] + Math.cos(a) * x + Math.sin(a) * z, v[1], -Math.sin(a) * x + Math.cos(a) * z] as P3]; })); }));
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /whole body faces 20° to one side \(counterclockwise, seen from above\)/);
  assert.deepEqual([r.causes[0].change!.from, r.causes[0].change!.to], [20, 0]);
  // The same turn written with Z up has the same sign, and a foot that stands does not slide by itself.
  const zUp = (v: P3): P3 => [v[0], -v[2], v[1]];
  const side = (by: number) => clip((t) => { const w = walk(t); return Object.fromEntries(Object.entries(w).map(([k, v]) => { const [x, z] = [v[0] - w.pelvis[0], v[2]]; return [k, zUp([w.pelvis[0] + Math.cos(by) * x + Math.sin(by) * z, v[1], -Math.sin(by) * x + Math.cos(by) * z])]; })); }, { more: { coordinates: { up: "+Z", handedness: "right" } } });
  const z = (await go(side(0), side(a), { contacts: STANCE })).r;
  assert.equal(z.causes.length, 1, JSON.stringify(z.causes));
  assert.equal(z.causes[0].change!.from, 20);
});

test("animation: a parcel that leaves the hand", async () => {
  const box = (t: number, gone = 0): Pose => ({ ...walk(t), parcel: plus(walk(t).handR, [0.1 + gone, -0.05, 0]) });
  const hold = [{ hand: "handR", object: "parcel", from: 0, to: 600 }];
  assert.equal((await go(clip((t) => box(t)), clip((t) => box(t)), { hold })).r.verdict, "pass");
  // From 300 ms on it falls behind by 0.05 every 50 ms: 0.3 at 600 ms.
  const { r } = await go(clip((t) => box(t)), clip((t) => box(t, t > 300 ? -(t - 300) / 1000 : 0)), { hold });
  assert.equal(verdict(r, "pose"), "pass");
  assert.equal(check(r, "hold-handR")!.q!.delta, 0.3);
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /^parcel comes loose from handR: up to 0\.3 unit, first at 350 ms/);
  const hidden = (await go(clip((t) => box(t)), clip((t) => box(t), { sample: (id, t) => (id === "handR" && t === 200 ? { at: null, state: "hidden" } : undefined) }), { hold })).r;
  assert.equal(verdict(hidden, "hold-handR"), "unknown");
  assert.equal(hidden.verdict, "unknown");
});

test("animation: feet under the floor, and a foot that lands late", async () => {
  const deep = await oneFoot(foot([[200, 0], [300, 0], [400, 0]], -0.05));
  assert.equal(verdict(deep, "foot-heelL-floor"), "fail");
  assert.match(check(deep, "foot-heelL-floor")!.detail, /0\.05 unit under the floor/);
  assert.equal(deep.causes.length, 1, JSON.stringify(deep.causes));
  const fall = (land: number) => ({ version: 1, kind: "scene-export", clock: "c", floor: 0, tracks: [{ id: "boot", space: "world", samples: every(0, 1000, 25).map((t) => ({ t, at: [0, Math.max(0, (land - t) / 1000), 0] })) }] });
  // Down at 400 or at 500 ms. The line at 0.02 is crossed 20 ms before, in both.
  const late = await oneFoot(fall(500), { contacts: [{ role: "heelL", from: 400, to: 900 }], tolerances: { place: 0.02, ms: 30 } }, fall(400));
  assert.equal(check(late, "foot-heelL-down")!.verdict, "fail");
  assert.equal(check(late, "foot-heelL-down")!.q!.delta, 100);
  // It falls 0.001 a ms. Heights known to 0.03 on both sides leave the moment open by 60 ms, so a landing 60 ms late cannot be told.
  const vague = (land: number) => { const f = fall(land); return { ...f, tracks: [{ ...f.tracks[0], samples: f.tracks[0].samples.map((x) => ({ ...x, error: 0.03 })) }] }; };
  const open = await oneFoot(vague(460), { contacts: [{ role: "heelL", from: 400, to: 900 }], tolerances: { place: 0.02, ms: 30 } }, vague(400));
  assert.equal(verdict(open, "foot-heelL-down"), "unknown");
  assert.deepEqual(open.causes, []);
});

test("animation: stances can be found in the reference", async () => {
  const find = { findContacts: { maxHeight: 0.02, maxSpeed: 0.2, minMs: 150 } };
  const { r } = await go(clip(walk), clip(sliding), find);
  assert.deepEqual((r.data.contacts as { role: string; from: number; to: number }[]).filter((c) => c.role === "heelL").map((c) => [c.from, c.to]), [[200, 400], [800, 1000]]);
  assert.equal(verdict(r, "foot-heelL-1-slide"), "fail");
  assert.equal(verdict(r, "foot-heelL-2-slide"), "pass");
  // A stance that is declared and found is one stance, and heel and toe of one boot are one slide.
  const both = (await go(clip(walk), clip(sliding), { ...find, contacts: [...STANCE, { role: "toeL", from: 200, to: 400 }] })).r;
  assert.equal((both.data.contacts as { role: string }[]).filter((c) => c.role === "heelL").length, 2);
  assert.equal(both.causes.length, 1, JSON.stringify(both.causes));
  const none = (await go(clip(walk), clip(walk), { findContacts: { ...find.findContacts, minMs: 900 } })).r;
  assert.equal(verdict(none, "contacts"), "unknown");
  // Low over the floor, but at 1 unit per second: that is skating, not standing.
  const skate = foot(every(0, 400, 50).map((t) => [t, t / 1000]));
  assert.equal(verdict(await oneFoot(skate, { contacts: [], ...find }, skate), "contacts"), "unknown");
  // A stance in which the reference itself moves cannot judge anything.
  assert.equal(verdict((await go(clip(walk), clip(walk), { contacts: [{ role: "heelL", from: 400, to: 700 }] })).r, "foot-heelL-slide"), "unknown");
});

/** The walk as a flat picture, 200 px per unit, with a camera that may move sideways, and a mark on the wall. */
const film = (pose: (t: number) => Pose, camera: (t: number) => number = () => 0) => (t: number) => Object.fromEntries([...Object.entries(pose(t)), ["mark", [0.5, 1.2, 0]] as [string, P3]].map(([k, v]) => [k, [100 + 200 * v[0] - camera(t), 400 - 200 * v[1]]]));

test("animation: a camera that pans is not a sliding foot", async () => {
  const px = { tolerances: { place: 4 }, contacts: STANCE };
  const pan = (t: number) => 0.1 * t;
  const ref = clip(film(walk), { space: "image" });
  const { r } = await go(ref, clip(film(walk, pan), { space: "image" }), { ...px, fixed: ["mark"] });
  assert.equal(verdict(r, "camera"), "fail");
  assert.equal(check(r, "camera")!.q!.delta, 100);
  assert.equal(verdict(r, "foot-heelL-slide"), "pass");
  assert.equal(verdict(r, "travel"), "pass");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /The camera frames the scene differently/);
  // Without the mark nobody knows: the picture is off, but the foot is not blamed.
  const open = (await go(ref, clip(film(walk, pan), { space: "image" }), px)).r;
  assert.equal(verdict(open, "foot-heelL-slide"), "unknown");
  assert.equal(open.causes.length, 1, JSON.stringify(open.causes));
  assert.equal(open.causes[0].basis, "possible");
  assert.match(open.causes[0].or!.join(" "), /camera/);
  assert.match(open.missing.join(" "), /"fixed"/);
  // A camera that follows the sliding foot cannot make it stand still.
  const hides = (await go(ref, clip(film(sliding, (t) => (t < 200 ? 0 : t < 400 ? (t - 200) * 0.12 : 24)), { space: "image" }), px)).r;
  assert.equal(verdict(hides, "foot-heelL-slide"), "unknown");
  // A real slide under the pan is still found: 0.12 units are 24 px.
  const both = (await go(ref, clip(film(sliding, pan), { space: "image" }), { ...px, fixed: ["mark"] })).r;
  assert.equal(check(both, "foot-heelL-slide")!.q!.delta, 24);
  assert.equal(both.causes.length, 2, JSON.stringify(both.causes));
  assert.match(both.notes.join(" "), /not true 3D angles/);
  assert.equal((await go(ref, ref, { ...px, fixed: ["mark"] })).r.verdict, "pass");
});

test("animation: another creature, another unit, another axis up", async () => {
  // A hopping lamp: a base, a joint and a shade, in cm, with z up in one export and y up in the other.
  const lamp = (t: number): Pose => { const h = 40 * Math.abs(Math.sin((Math.PI * t) / 600)); const q = 0.6 * Math.sin((2 * Math.PI * t) / 600); return { base: [t / 10, h, 0], arm: [t / 10 + 30 * Math.sin(q), h + 30 * Math.cos(q), 0], shade: [t / 10 + 30 * Math.sin(q) + 20, h + 30 * Math.cos(q), 5] }; };
  const times = every(0, 1200, 40);
  const tracks = (pose: (t: number) => Pose, up: boolean) => ({ version: 1, kind: "scene-export", unit: "cm", clock: "hop", ...(up ? { coordinates: { up: "+Z", handedness: "right" } } : {}), tracks: [["base", null], ["arm", "base"], ["shade", "arm"]].map(([id, parent]) => ({ id, parent, space: "world", samples: times.map((t) => { const [x, y, z] = pose(t)[id as string]; return { t, at: up ? [x, -z, y] : [x, y, z] }; }) })) });
  const spec = { roles: { pelvis: "base", arm: "arm", shade: "shade" }, body: ["pelvis", "arm", "shade"], tolerances: { place: 1.5 } };
  const same = (await go(tracks(lamp, false), tracks(lamp, true), spec)).r;
  assert.equal(same.verdict, "pass", JSON.stringify(same.checks));
  const off = (await go(tracks(lamp, false), tracks((t) => { const w = lamp(t); return t >= 480 && t <= 640 ? { ...w, shade: plus(w.arm, [0, 20, 5]) } : w; }, true), spec)).r;
  assert.equal(off.causes.length, 1, JSON.stringify(off.causes));
  assert.match(off.causes[0].what, /^shade is turned wrong at arm/);
  assert.match(off.causes[0].because, /First off at 480 ms; at the end it fits again/);
});

test("animation: a rig that stands still but for one arm, and a bone that stretches", async () => {
  const robot = (t: number, a = 80, l = 2): Pose => { const q = ((Math.min(1, t / 500) * a) * Math.PI) / 180; return { root: [5, 3, 1], shoulderR: [5, 6, 0], elbowR: [5, 6 - l * Math.cos(q), -l * Math.sin(q)] }; };
  const spec = { roles: { root: "root", shoulderR: "shoulderR", elbowR: "elbowR" }, tolerances: { place: 0.1 } };
  const same = (await go(clip((t) => robot(t)), clip((t) => robot(t)), spec)).r;
  assert.equal(same.verdict, "pass");
  assert.equal(same.causes.length, 0);
  // The arm goes to 50 instead of 80 degrees: less far, not slower.
  const less = (await go(clip((t) => robot(t)), clip((t) => robot(t, 50)), spec)).r;
  assert.equal(less.causes.length, 1, JSON.stringify(less.causes));
  assert.match(less.causes[0].what, /^elbowR is turned wrong at shoulderR: up to 30° off at 500 ms/);
  assert.match(less.causes[0].because, /still off/);
  // The same, but the arm turns through the whole clip: 100 instead of 80 degrees could also look like a faster clip.
  const ramp = (a: number) => clip((t) => robot(t / 2, a));
  const further = (await go(ramp(80), ramp(100), spec)).r;
  assert.equal(further.causes.length, 1, JSON.stringify(further.causes));
  assert.match(further.causes[0].what, /^elbowR is turned wrong at shoulderR: up to 20° off at 1000 ms/);
  // An arm that rests in the reference and moves at the end now is no late start.
  const extra = (await go(clip(() => robot(0)), clip((t) => robot(Math.max(0, t - 700))), spec)).r;
  assert.equal(extra.causes.length, 1, JSON.stringify(extra.causes));
  assert.match(extra.causes[0].what, /^elbowR is turned wrong/);
  // And one that is already at its end pose never moved: it did not start early.
  const already = (await go(clip((t) => robot(t * 5)), clip(() => robot(1000)), spec)).r;
  assert.equal(already.causes.length, 1, JSON.stringify(already.causes));
  assert.match(already.causes[0].what, /^elbowR is turned wrong at shoulderR: up to 80° off at 0 ms/);
  const rubber = (await go(clip((t) => robot(t)), clip((t) => robot(t, 80, t === 700 ? 3 : 2)), spec)).r;
  assert.equal(verdict(rubber, "bone-length"), "fail");
  assert.match(rubber.causes[0].what, /pulls away from shoulderR/);
});

test("animation: joints without a track are unknown and named, and wrong inputs are refused", async () => {
  const w = clip(walk);
  const { r } = await go(w, clip((t) => { const { kneeR: _, ...x } = walk(t); return x; }));
  assert.equal(r.verdict, "unknown");
  assert.match(check(r, "joints")!.detail, /kneeR \(the current side\)/);
  const bad = (cur: object, spec: object, why: RegExp) => assert.rejects(go(w, cur, spec), why);
  await bad(w, { roles: { kneeL: "hipL", hipL: "hipL" } }, /are the track "hipL"/);
  await bad(w, { contacts: [{ role: "tail", from: 0, to: 1 }] }, /not in "roles"/);
  await bad(w, { contacts: [{ role: "heelL", from: 400, to: 200 }] }, /ends before/);
  await bad(w, { hold: [{ hand: "handL", object: "nothing", from: 0, to: 100 }] }, /not in the reference/);
  await bad(w, { fixed: ["nothing"] }, /"fixed" names/);
  await bad(clip(walk, { more: { unit: "m" } }), {}, /one unit/);
  await bad(clip(walk, { more: { coordinates: { up: "+Y", handedness: "left" } } }), {}, /left-handed/);
  await bad(clip(film(walk), { space: "image" }), {}, /do not compare/);
  const chained = clip(walk);
  (chained.tracks.find((t) => t.id === "hipL") as { parent?: string }).parent = "kneeL";
  await bad(chained, {}, /other way round/);
  for (const extra of [{ extra: 1 }, { maxGapMs: Infinity }, { tolerances: {} }, { roles: { "../x": "a" } }]) assert.equal(animationSchema.safeParse({ version: 1, op: "animation", reference: w, current: w, roles: ROLES, tolerances: TOL, ...extra }).success, false);
});

test("animation: angles are guarded, and pictures exist", async () => {
  assert.equal(turnBetween([0, 0, 0], [1, 0, 0]), undefined);
  assert.equal(turnBetween([1, 1, 1], [3, 3, 3]), 0);
  assert.equal(Math.round(turnBetween([1, 0], [-2, 0])!), 180);
  const { r, ctx } = await go(clip(walk), clip(sliding), { contacts: STANCE });
  assert.ok(r.evidence.length >= 1 && r.evidence.length <= 4 && r.films![0].frames.length <= 12);
  for (const id of [...r.evidence, ...r.films!.flatMap((f) => f.frames.map((x) => x.evidence))]) {
    assert.match(id, /^scene-animation-/);
    assert.equal((await readFile(join(ctx.outDir, "evidence", `${id}.png`))).subarray(1, 4).toString(), "PNG");
  }
});

/** Legs that swing once in 400 ms, on a body that goes along x. The right one is half a swing behind. */
const stride = (speed: number, t: number): Pose => {
  const pelvis: P3 = [(speed * t) / 1000, 1, 0];
  const leg = (z: number, at: number): P3[] => { const q = 0.6 * Math.sin((2 * Math.PI * (t + at)) / 400); const knee = plus(pelvis, [0.5 * Math.sin(q), -0.5 * Math.cos(q), z]); return [plus(pelvis, [0, 0, z]), knee, plus(knee, [0, -0.45, 0])]; };
  const [[hipL, kneeL, ankleL], [hipR, kneeR, ankleR]] = [leg(0.1, 0), leg(-0.1, 200)];
  return { pelvis, hipL, kneeL, ankleL, hipR, kneeR, ankleR };
};
const striding = (speed: number, late: number, more: object = {}) => clip((t) => stride(speed, t - late), { times: every(0, 1200, 25), more });
const LEGS = { roles: Object.fromEntries(Object.keys(stride(1, 0)).map((n) => [n, n])) };

test("animation: a repeating walk is never told late when it may be early", async () => {
  // In place, 250 ms late and 400 - 250 = 150 ms early look the same.
  const same = (await go(striding(0, 0), striding(0, 250), LEGS)).r;
  assert.equal(same.causes.length, 1, JSON.stringify(same.causes));
  assert.match(same.causes[0].what, /starts 150 ms earlier, or 250 ms later/);
  assert.equal(same.causes[0].basis, "possible");
  assert.equal(same.causes[0].change, undefined);
  // The path of the body tells them apart.
  const goes = (await go(striding(1, 0), striding(1, 250), LEGS)).r;
  assert.equal(goes.causes.length, 1, JSON.stringify(goes.causes));
  assert.match(goes.causes[0].what, /starts 250 ms later\.$/);
  assert.equal(goes.causes[0].basis, "measured");
  // Late by a whole swing, only the path is off: that may as well be a body in the wrong place.
  const swing = (await go(striding(1, 0), striding(1, 400), LEGS)).r;
  assert.equal(swing.causes[0].basis, "possible");
  assert.match(swing.causes[0].or!.join(" "), /another place/);
  const free = (await go(striding(1, 0, { clock: null }), striding(1, 400, { clock: null }), LEGS)).r;
  assert.equal(free.verdict, "unknown", JSON.stringify(free.checks));
});

test("animation: names that are swapped in a late clip are two causes, not a wrong delay", async () => {
  const swapped = Object.fromEntries(NAMES.map((n) => [n, n.replace(/([LR])$/, (c) => (c === "L" ? "R" : "L"))]));
  const { r } = await go(clip(walk), clip((t) => walk(t - 100), { times: every(0, 1100, 50) }), { roles: { reference: ROLES, current: swapped } });
  assert.equal(r.causes.length, 2, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /starts (99\.\d+|100|100\.\d+) ms later/);
  assert.match(r.causes[1].what, /swapped/);
});

test("animation: one frame late is told as that, and a short clip does not rule a long delay out", async () => {
  const times = every(0, 1000, 16);
  const frame = (await go(clip(walk, { times }), clip((t) => walk(t - 16), { times }))).r;
  assert.equal(frame.causes.length, 1, JSON.stringify(frame.causes));
  assert.match(frame.causes[0].what, /starts (15\.9\d|16|16\.\d+) ms later/);
  // Of 400 ms at least 240 have to stay in view, so nothing later than 160 can be tried.
  const cut = every(0, 400, 25);
  const short = (await go(clip(walk, { times: cut }), clip((t) => walk(Math.max(0, t - 250)), { times: cut }))).r;
  assert.equal(short.verdict, "fail");
  for (const c of short.causes) assert.ok(c.basis === "possible" && /over 160 ms late or early/.test(c.or!.join(" ")), JSON.stringify(c));
  assert.match(short.notes.join(" "), /tried from -160 to 160 ms/);
  // A stance that runs past the end of the lined-up clip gives no cause.
  const { r } = await go(clip(walk), clip((t) => walk(t - 100)), { contacts: [{ role: "heelL", from: 800, to: 1000 }] });
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /starts/);
});

test("animation: what was not observed the whole time does not pass", async () => {
  const vague = (await go(clip(walk), clip(walk, { sample: (id, t, at) => (id === "head" && t < 400 ? { at: [at[0] + 0.12, at[1], at[2]], error: 0.12 } : undefined) }))).r;
  assert.equal(vague.verdict, "unknown", JSON.stringify(vague.checks));
  assert.match(check(vague, "seen")!.detail, /head/);
  const ref = clip(walk);
  const cut = { ...ref, tracks: ref.tracks.map((x) => (x.id === "handL" ? { ...x, samples: x.samples.filter((s) => s.t <= 300) } : x)) };
  const ends = (await go(cut, clip(walk, { sample: (id, t, at) => (id === "handL" && t > 300 ? { at: [at[0], at[1] + 0.5, at[2]] } : undefined) }))).r;
  assert.equal(ends.verdict, "unknown");
  assert.match(check(ends, "seen")!.detail, /handL in the reference from 350 to 1000 ms/);
  const long = (await go(clip(walk), clip((t) => walk(Math.min(t, 1000)), { times: every(0, 3000, 50) }))).r;
  assert.equal(long.verdict, "unknown");
  assert.match(check(long, "clip-length")!.detail, /from 0 to 3000 ms.*from 0 to 1000 ms/);
});

test("animation: a camera that zooms is not blamed on the body or the feet", async () => {
  // Two marks 0.8 units apart, 160 px. A zoom by 1.2 moves them 32 px apart, 16 px each from their middle.
  const zoomed = (z: number) => clip((t) => { const k = 1 + ((z - 1) * t) / 1000; return Object.fromEntries([...Object.entries(walk(t)), ["wallA", [0.1, 1.2, 0]], ["wallB", [0.9, 1.2, 0]]].map(([k2, v]) => [k2, [k * 200 * (v as P3)[0], 400 - k * 200 * (v as P3)[1]]])) as Record<string, number[]>; }, { space: "image" });
  const px = { tolerances: { place: 4 }, contacts: STANCE };
  const { r } = await go(zoomed(1), zoomed(1.2), { ...px, fixed: ["wallA", "wallB"] });
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /camera zooms.*16 px/);
  assert.deepEqual(["camera", "travel", "foot-heelL-slide"].map((id) => verdict(r, id)), ["fail", "unknown", "unknown"]);
  // One mark cannot show a zoom, so nothing else is certain.
  const one = (await go(zoomed(1), zoomed(1.2), { ...px, fixed: ["wallA"] })).r;
  const rest = one.causes.filter((c) => !/camera frames/.test(c.what));
  assert.ok(rest.length > 0 && rest.every((c) => c.basis === "possible" && /zoomed/.test(c.or!.join(" "))), JSON.stringify(one.causes));
});

test("animation: a size of its own does not hide one forearm that is twice as long", async () => {
  const { r } = await go(clip(walk), clip((t) => { const w = walk(t); const more = w.wristL.map((x, i) => x - w.elbowL[i]) as P3; return Object.fromEntries(Object.entries({ ...w, wristL: plus(w.wristL, more), handL: plus(w.handL, more) }).map(([k, v]) => [k, [w.pelvis[0] + 1.04 * (v[0] - w.pelvis[0]), 1.04 * v[1], 1.04 * v[2]] as P3])); }));
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  // 2 * 0.25 * 1.04 instead of 0.25 * 1.04.
  assert.match(r.causes[0].what, /^wristL lies 0\.26 unit too far from elbowL/);
  assert.deepEqual([r.causes[0].change!.from, r.causes[0].change!.to], [0.52, 0.26]);
});

test("animation: small noise on a short bone is no wrong pose, and large noise is told as noise", async () => {
  const shake = (by: number) => clip(walk, { sample: (id, t, at) => (id === "handL" ? { at: [at[0], at[1], at[2] + (Math.round(t / 50) % 2 ? by : -by)] } : undefined) });
  // 0.012 on a bone of 0.08 is a turn of 8.5 degrees, but stays inside the 0.02 allowed for a place.
  assert.equal((await go(clip(walk), shake(0.012))).r.verdict, "pass");
  const { r } = await go(clip(walk), shake(0.04));
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.equal(r.causes[0].basis, "possible");
  assert.match(r.causes[0].or!.join(" "), /noisy/);
  assert.match(r.causes[0].test!, /"error"/);
});

test("animation: feet that slide with the body are not said to slide by themselves", async () => {
  const drifts = (t: number) => Object.fromEntries(Object.entries(walk(t)).map(([k, v]) => [k, plus(v, [(0.3 * t) / 1000, 0, 0])]));
  const { r } = await go(clip(walk), clip(drifts, { sample: (id) => (id === "pelvis" ? { at: null, state: "hidden" } : undefined) }), { contacts: STANCE });
  assert.equal(r.causes.length, 1, JSON.stringify(r.causes));
  assert.match(r.causes[0].what, /^heelL slides 0\.06/);
  assert.equal(r.causes[0].basis, "possible");
  assert.match(r.causes[0].or!.join(" "), /whole body/);
  assert.doesNotMatch(r.causes[0].because, /by itself/);
  // 1.5 times as large on the path of the reference: a foot that stands moves by half of the 0.2 the body goes, backwards.
  const big = (t: number) => { const w = walk(t); return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, [w.pelvis[0] + 1.5 * (v[0] - w.pelvis[0]), 1.5 * v[1], 1.5 * v[2]] as P3])); };
  const steps = (await go(clip(walk), clip(big), { contacts: [...STANCE, { role: "heelR", from: 0, to: 200 }] })).r;
  assert.equal(steps.causes.length, 1, JSON.stringify(steps.causes));
  assert.match(steps.causes[0].what, /steps are 1\.5 times as long/);
  assert.match(steps.causes[0].because, /slides 0\.1 unit/);
});

test("animation: a role may have any name", async () => {
  const roles = { pelvis: "pelvis", constructor: "head", toString: "chest" };
  assert.equal((await go(clip(walk), clip(walk), { roles })).r.verdict, "pass");
  const { r } = await go(clip(walk), clip(walk), { roles: { reference: { pelvis: "pelvis" }, current: roles } });
  assert.equal(check(r, "joints"), undefined);
});

test("animation: with no joint seen, the raw places are not called right", async () => {
  const { r } = await go(clip(walk), clip(walk, { sample: () => ({ at: null, state: "lost" }) }));
  assert.equal(verdict(r, "raw-place"), "unknown");
  assert.match(check(r, "raw-place")!.detail, /No joint was seen/);
});
