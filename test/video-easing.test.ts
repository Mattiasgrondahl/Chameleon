// Naming a curve from points: right where the points allow it, and a list or nothing where they do not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bezier, cssOf, FAMILIES, fitEasing, writeAs } from "../src/video/easing.js";
import { noise, rate } from "./video-fixtures.js";

const family = (id: string) => FAMILIES.find((f) => f.id === id)!;
/** Movement of `px` pixels in `ms`, starting at 200 ms, measured with an error of `off` px. */
function points(id: string, o: { fps?: number; ms?: number; px?: number; off?: number; from?: number; to?: number } = {}) {
  const { fps = 60, ms = 600, px = 300, off = 0.15 } = o;
  const out: { t: number; p: number }[] = [];
  for (let i = 0; (i * 1000) / fps <= 400 + ms; i++) {
    const t = (i * 1000) / fps;
    if (t < (o.from ?? 0) || t > (o.to ?? Infinity)) continue;
    const x = Math.min(1, Math.max(0, (t - 200) / ms));
    out.push({ t, p: family(id).f(x) + (off / px) * Math.sin(i * 12.9898) });
  }
  return { list: out, noise: 0.3 / px };
}
const both = { before: true, after: true };

test("the true curve is never ruled out, and the time is right", () => {
  for (const f of FAMILIES) for (const fps of [30, 60]) {
    const { list, noise } = points(f.id, { fps });
    const a = fitEasing(list, noise, both);
    if (a.verdict === "unknown") { assert.fail(`${f.id} at ${fps}: ${a.why}`); }
    const own = [a.best!, ...a.alternatives].find((x) => x.id === f.id);
    assert.ok(own, `${f.id} at ${fps}: ${a.best!.id}, ${a.alternatives.map((x) => x.id)}`);
    assert.ok(Math.abs(own.durationMs - 600) <= 60, `${f.id} at ${fps}: ${own.durationMs} ms`);
  }
});

test("curves that differ clearly are told apart", () => {
  for (const [id, not] of [["linear", "quad-in"], ["quad-out", "quad-in"], ["quad-out", "linear"], ["cubic-in-out", "linear"], ["expo-out", "quad-out"], ["back-out", "cubic-out"], ["bounce-out", "quad-in"]]) {
    const { list, noise } = points(id);
    const a = fitEasing(list, noise, both);
    assert.ok(![a.best!, ...a.alternatives].some((x) => x.id === not), `${id} is not ${not}`);
  }
  assert.equal(fitEasing(points("quad-out").list, 0.001, both).direction, "out");
});

test("too few frames, or too small a movement: no name", () => {
  const few = fitEasing(points("quad-out", { fps: 30, ms: 130 }).list, 0.001, both);
  assert.equal(few.verdict, "unknown");
  assert.match(few.why!, /frames show it moving/);
  const small = points("quad-out", { px: 6 });
  assert.equal(fitEasing(small.list, small.noise, both).verdict, "unknown");
});

test("coarse frames leave several names, and all are said", () => {
  const { list, noise } = points("quad-in-out", { fps: 24, ms: 420, px: 40, off: 0.3 });
  const a = fitEasing(list, noise, both);
  assert.equal(a.verdict, "several");
  assert.ok(a.alternatives.length >= 1);
});

test("a movement that is cut off is never one certain curve", () => {
  const { list, noise } = points("quad-out", { from: 350 });
  const a = fitEasing(list, noise, { before: false, after: true });
  assert.notEqual(a.verdict, "one");
});

test("two movements in one fit no curve", () => {
  const list = Array.from({ length: 61 }, (_, i) => ({ t: i * 16.7, p: i < 20 ? i / 40 : i < 40 ? 0.5 : 0.5 + (i - 40) / 40 }));
  assert.equal(fitEasing(list, 0.001, both).verdict, "unknown");
});

test("the CSS written for a curve is that curve", () => {
  for (const f of FAMILIES) {
    const css = cssOf(f.id);
    if (!css?.startsWith("cubic")) continue;
    const b = bezier(...(css.match(/-?[\d.]+/g)!.map(Number) as [number, number, number, number]));
    let most = 0;
    for (let x = 0; x <= 1; x += 0.01) most = Math.max(most, Math.abs(b(x) - f.f(x)));
    assert.ok(most <= 0.045, `${f.id}: ${most.toFixed(3)}`);
  }
  const js = (id: string) => (0, eval)(writeAs({ id, error: 0, startMs: 0, endMs: 1, durationMs: 1 }).js!) as (x: number) => number;
  for (const id of ["quad-out", "sine-in-out", "expo-in", "circ-in-out"]) for (const x of [0.2, 0.5, 0.8]) assert.ok(Math.abs(js(id)(x) - family(id).f(x)) < 1e-9, id);
  assert.equal(writeAs({ id: "quad-out", error: 0, startMs: 0, endMs: 500, durationMs: 500 }).roblox, "TweenInfo.new(0.5, Enum.EasingStyle.Quad, Enum.EasingDirection.Out)");
});

test("a curve drawn as CSS draws it never gets another name for certain", () => {
  let right = 0;
  for (const { id } of FAMILIES) {
    const css = cssOf(id);
    const q = css?.match(/cubic-bezier\((.*)\)/)?.[1].split(",").map(Number);
    if (!q) continue;
    const f = bezier(q[0], q[1], q[2], q[3]);
    for (const [fps, ms] of [[60, 600], [30, 900]]) {
      const points = rate(fps, ms + 1000).map((t, i) => ({ t, p: (t <= 500 ? 0 : t >= 500 + ms ? 1 : f((t - 500) / ms)) + 0.0006 * (noise(i, 3, 1) - 0.5) }));
      const a = fitEasing(points, 0.0004, { before: true, after: true });
      const names = [a.best?.id, ...a.alternatives.map((x) => x.id)];
      assert.ok(names.includes(id), `${id} ${ms}: ${names.join()}`);
      if (a.verdict !== "one") continue;
      right++;
      assert.ok(Math.abs(a.best!.durationMs - ms) < 40, `${id}: ${a.best!.durationMs} ms`);
    }
  }
  assert.ok(right > 25, String(right));
});
