// Effects with a known start, size, speed, colour and end, and views of a thing that turns.
import assert from "node:assert/strict";
import { test } from "node:test";
import { EffectMeter, type EffectsAnswer } from "../src/video/effects.js";
import { ViewFinder, type ViewsAnswer } from "../src/video/views.js";
import { inBox, noise, painted, rate, type Paint } from "./video-fixtures.js";

const SIZE = { width: 320, height: 180 };
const back = (x: number, y: number) => { const v = 25 + 25 * noise(x, y, 14); return [v, v, v + 8] as const; };
const add = (b: readonly number[], c: readonly number[], a: number) => [Math.min(255, b[0] + a * (c[0] - b[0])), Math.min(255, b[1] + a * (c[1] - b[1])), Math.min(255, b[2] + a * (c[2] - b[2]))] as const;
async function run(times: number[], paint: Paint, region = { x: 0, y: 0, ...SIZE }): Promise<EffectsAnswer> {
  const m = new EffectMeter(region, 320);
  for await (const p of painted(times, paint, SIZE).every(0, 1e6, 1000)) m.feed(p);
  return m.answer(false);
}

test("a ring: start, end, radius, speed and colour", async () => {
  // Radius 10 to 80 px in 500 ms, 140 px a second, 8 px thick, fading from 700 ms to 900 ms.
  const a = await run(rate(60, 1400), (x, y, t) => { const s = t - 400; const b = back(x, y); if (s < 0 || s > 500) return b; const d = Math.abs(Math.hypot(x - 160, y - 90) - (10 + 0.14 * s)); return d < 4 ? add(b, [80, 200, 255], 1 - Math.max(0, (s - 300) / 200)) : b; });
  assert.equal(a.effects.length, 1, JSON.stringify(a.warnings));
  const [e] = a.effects;
  assert.equal(e.shape.value, "ring");
  assert.ok(Math.abs(e.startMs - 400) <= 17 && Math.abs(e.endMs - 900) <= 50, `${e.startMs} to ${e.endMs}`);
  assert.ok(Math.abs(e.expansionPxPerS.value! - 140) < 12, JSON.stringify(e.expansionPxPerS));
  assert.ok(Math.abs(e.centre.x - 160) < 2 && Math.abs(e.centre.y - 90) < 2);
  assert.ok(e.radius.value!.largest > 68 && e.radius.value!.largest < 84, JSON.stringify(e.radius));
  const c = e.colour.value!;
  assert.ok(parseInt(c.slice(5, 7), 16) > 240 && parseInt(c.slice(1, 3), 16) < 130, c);
  assert.equal(e.colour.basis, "estimated");
});

test("a flash covers everything, is brighter, and its fade is measured", async () => {
  const a = await run(rate(60, 1200), (x, y, t) => add(back(x, y), [255, 255, 255], t < 500 ? 0 : Math.max(0, 0.9 * (1 - (t - 500) / 300))));
  const [e] = a.effects;
  assert.equal(e.shape.value, "whole-picture");
  assert.equal(e.brightness.value!.way, "brighter");
  assert.ok(Math.abs(e.peakMs - 500) <= 17);
  assert.ok(e.fadeMs.value! > 170 && e.fadeMs.value! <= 300, String(e.fadeMs.value));
  assert.equal(e.expansionPxPerS.basis, "unknown", "it does not grow, and no speed is made up");
});

test("sparks that fly apart are many pieces", async () => {
  const a = await run(rate(60, 1000), (x, y, t) => { const s = t - 300; const b = back(x, y); if (s < 0 || s > 400) return b; for (let i = 0; i < 9; i++) { const w = (i * 2 * Math.PI) / 9; const r = 12 + 0.15 * s; if (Math.hypot(x - 160 - r * Math.cos(w), y - 90 - r * Math.sin(w)) < 4) return [255, 200, 60]; } return b; });
  const [e] = a.effects;
  assert.equal(e.shape.value, "many-pieces");
  assert.ok(e.pieces.value! >= 8 && e.pieces.value! <= 10, String(e.pieces.value));
  assert.ok(e.expansionPxPerS.value! > 120 && e.expansionPxPerS.value! < 180, String(e.expansionPxPerS.value));
});

test("two effects apart are two, and nothing is nothing", async () => {
  const two = await run(rate(30, 2000), (x, y, t) => ((t > 300 && t < 600) || (t > 1200 && t < 1500)) && Math.hypot(x - 100, y - 90) < 20 ? [255, 120, 30] : back(x, y));
  assert.equal(two.effects.length, 2);
  assert.equal((await run(rate(30, 1000), back)).verdict, "none");
});

test("an end that is not in the range is not made up, and a new picture is no effect", async () => {
  const open = await run(rate(60, 800), (x, y, t) => (t > 400 && Math.hypot(x - 160, y - 90) < 0.1 * (t - 400) ? [255, 255, 200] : back(x, y)));
  assert.equal(open.effects[0].fadeMs.basis, "unknown");
  assert.match(open.warnings.join(), /still there in the last frame/);
  const other = await run(rate(30, 1500), (x, y, t) => (t > 500 && inBox(x, y, 100, 50, 80, 60) ? [200, 200, 200] : back(x, y)));
  assert.equal(other.effects.length, 0);
  assert.match(other.warnings.join(), /changed and stayed/);
});

test("an effect cut off by the edge has only a least size", async () => {
  const a = await run(rate(60, 900), (x, y, t) => (t > 200 && t < 700 && Math.hypot(x - 20, y - 90) < 10 + 0.12 * (t - 200) ? [255, 160, 40] : back(x, y)));
  assert.match(a.effects[0].radius.note!, /least it can be/);
  assert.equal(a.effects[0].radius.basis, "estimated");
});

async function views(paint: Paint, times = rate(10, 6000)): Promise<ViewsAnswer> {
  const v = new ViewFinder();
  for await (const p of painted(times, paint, SIZE).every(0, 1e6, 500, { width: 200 })) v.feed(p);
  return v.answer(6, SIZE);
}
test("a box that turns gives distinct views, without repeats and without names of sides", async () => {
  // Four faces of different width and colour, each shown for 1.5 seconds.
  const W = [100, 40, 100, 40];
  const C = [[220, 60, 50], [60, 160, 70], [60, 90, 220], [230, 200, 60]] as const;
  const a = await views((x, y, t) => { const i = Math.min(3, Math.floor(t / 1500)); return inBox(x, y, 160 - W[i] / 2, 50, W[i], 80) ? C[i] : [240, 240, 240]; });
  assert.equal(a.views.length, 4, JSON.stringify(a.views.map((v) => [v.t, v.apart])));
  assert.deepEqual(a.views.map((v) => Math.floor(v.t / 1500)), [0, 1, 2, 3]);
  assert.ok(Math.abs(a.views[0].widthToHeight - 1.25) < 0.05 && Math.abs(a.views[1].widthToHeight - 0.5) < 0.05);
  assert.ok(a.repeated > 50);
  assert.doesNotMatch(JSON.stringify(a.views), /front|side|rear/);
});
test("one unchanging view is one view, and a busy background gives none", async () => {
  assert.equal((await views((x, y) => (inBox(x, y, 100, 50, 80, 80) ? [200, 50, 50] : [240, 240, 240]), rate(10, 2000))).views.length, 1);
  const busy = await views((x, y) => { const v = 255 * noise(x, y, 9); return [v, 255 - v, v]; }, rate(10, 1000));
  assert.equal(busy.verdict, "unknown");
  assert.match(busy.notes[0], /even background/);
});

test("grain that changes in every frame is no effect, and hides none", async () => {
  const grain = (b: readonly number[], x: number, y: number, t: number) => { const g = 14 * (noise(x + 7 * t, y + 3 * t, 1) - 0.5); return [b[0] + g, b[1] + g, b[2] + g] as const; };
  assert.equal((await run(rate(30, 1200), (x, y, t) => grain(back(x, y), x, y, t))).verdict, "none");
  // A soft light that comes and goes.
  const a = await run(rate(30, 1600), (x, y, t) => { const k = t < 400 || t > 1200 ? 0 : Math.sin(((t - 400) / 800) * Math.PI); return grain(add(back(x, y), [255, 200, 120], k * Math.exp(-(((x - 160) ** 2 + (y - 90) ** 2) / 1200))), x, y, t); });
  assert.equal(a.effects.length, 1, JSON.stringify(a.warnings));
  const [e] = a.effects;
  assert.equal(e.shape.value, "one-area");
  assert.ok(Math.abs(e.startMs - 400) <= 110 && Math.abs(e.endMs - 1200) <= 110, `${e.startMs} to ${e.endMs}`);
});

test("a weak rest that stays after an effect does not hide it, and a strong one is not left out", async () => {
  const rest = (k: number): Paint => (x, y, t) => add(back(x, y), [255, 255, 255], t < 500 ? 0 : Math.max(k, 0.9 * (1 - (t - 500) / 300)));
  const weak = await run(rate(30, 1800), rest(0.06));
  assert.equal(weak.effects.length, 1, JSON.stringify(weak.warnings));
  assert.ok(weak.effects[0].endMs < 1000 && weak.effects[0].endMs > 700, String(weak.effects[0].endMs));
  assert.equal((await run(rate(30, 1800), rest(0.6))).verdict, "unknown");
});

test("a thing that goes away and comes back is not called an effect", async () => {
  const a = await run(rate(30, 1800), (x, y, t) => { const k = Math.sin(Math.min(1, Math.max(0, (t - 400) / 900)) * Math.PI); return inBox(x, y, 40 + 180 * k, 60, 44) ? [230, 90, 60] : back(x, y); });
  assert.equal(a.effects.length, 0, JSON.stringify(a.effects.map((e) => [e.startMs, e.endMs, e.shape.value])));
  assert.match(a.warnings.join(), /leaves its place and moves/);
});

test("a region outside the picture is refused", async () => {
  await assert.rejects(run(rate(30, 100), back, { x: 5000, y: 5000, width: 10, height: 10 }), /outside the picture/);
});

test("views does not advise a crop, which would not help", async () => {
  const busy = await views((x, y) => { const v = 255 * noise(x, y, 9); return [v, 255 - v, v]; }, rate(10, 1000));
  assert.doesNotMatch(busy.notes.join(), /[Cc]rop/);
});

// ---- Faults found with footage made for the field test. Everything here is painted by code.
const lit = (x: number, y: number, cx: number, cy: number, r: number) => Math.max(0, 1 - Math.hypot(x - cx, y - cy) / r);
const pulse = (t: number, from: number, ms: number) => (t <= from || t >= from + ms ? 0 : Math.sin((Math.PI * (t - from)) / ms));
async function runWith(times: number[], paint: Paint, breaks: { fromMs: number; toMs: number }[], plateAt?: number): Promise<EffectsAnswer> {
  const src = painted(times, paint, SIZE);
  let plate;
  if (plateAt !== undefined) for await (const p of src.grab([plateAt])) plate = p;
  const m = new EffectMeter({ x: 0, y: 0, ...SIZE }, 320, plate, breaks);
  for await (const p of src.every(0, 1e6, 1000)) m.feed(p);
  return m.answer(!!plate);
}

test("two glows at the same time in two places are two effects, each with its own size", async () => {
  const a = await run(rate(30, 1700), (x, y, t) => add(add(back(x, y), [80, 255, 140], pulse(t, 500, 600) * lit(x, y, 50, 45, 32)), [255, 160, 60], pulse(t, 700, 700) * lit(x, y, 270, 130, 32)));
  assert.equal(a.effects.length, 2, JSON.stringify(a.warnings));
  const [p, q] = a.effects;
  assert.ok(Math.abs(p.centre.x - 50) < 3 && Math.abs(q.centre.x - 270) < 3, `${p.centre.x} ${q.centre.x}`);
  assert.ok(p.radius.value!.largest < 34 && q.radius.value!.largest < 34, JSON.stringify([p.radius, q.radius]));
  assert.ok(p.shape.value === "one-area" && q.shape.value === "one-area", `${p.shape.value} ${q.shape.value}`);
  assert.ok(Math.abs(p.startMs - 500) <= 100 && Math.abs(q.startMs - 700) <= 100, `${p.startMs} ${q.startMs}`);
  assert.match(a.warnings.join(), /2 places change at the same time/);
});

test("a glow is measured although something walks elsewhere in the picture", async () => {
  const a = await run(rate(30, 1800), (x, y, t) => add(inBox(x, y, 10 + 0.1 * t, 140, 18, 30) ? [200, 60, 40] : back(x, y), [255, 90, 255], pulse(t, 700, 500) * lit(x, y, 250, 45, 36)));
  assert.equal(a.effects.length, 1, JSON.stringify(a.warnings));
  assert.ok(Math.abs(a.effects[0].centre.x - 250) < 3 && Math.abs(a.effects[0].startMs - 700) <= 100);
  assert.match(a.warnings.join(), /leaves its place and moves/);
});

test("what a codec leaves in the first frame and far away sets no start and no size", async () => {
  // The key frame differs a little in small patches, and other weak patches come and stay.
  const patch = (x: number, y: number, k: number) => (noise(x + 31 * k, y, 6) > 0.985 ? 14 : 0);
  const paint: Paint = (x, y, t) => {
    const b = back(x, y);
    const d = t < 1 ? patch(x, y, 1) : t > 300 ? patch(x, y, 2) : 0;
    const s = t - 700;
    if (s >= 0 && s < 500) for (let i = 0; i < 12; i++) { const w = (i * Math.PI) / 6; if (Math.hypot(x - 110 - (4 + 0.12 * s) * Math.cos(w), y - 95 - (4 + 0.12 * s) * Math.sin(w)) < 4) return add(b, [90, 180, 255], 1 - s / 600); }
    return [b[0] + d, b[1] + d, b[2] + d];
  };
  const a = await run(rate(30, 1800), paint);
  const e = a.effects.find((x) => x.peakMs > 600)!;
  assert.equal(a.effects.length, 1, JSON.stringify(a.effects.map((x) => [x.startMs, x.endMs])));
  assert.ok(Math.abs(e.startMs - 700) <= 34, String(e.startMs));
  assert.ok(e.radius.value!.start! < 12 && e.radius.value!.largest > 45 && e.radius.value!.largest < 70, JSON.stringify(e.radius));
  assert.ok(e.expansionPxPerS.value! > 95 && e.expansionPxPerS.value! < 145, String(e.expansionPxPerS.value));
  assert.equal(e.shape.value, "many-pieces");
  assert.ok(a.clean[0].fromMs > 0 && !a.clean[0].given, JSON.stringify(a.clean));
});

test("an effect that is held gives in, hold and out, and one that only rises and falls has no hold", async () => {
  const held = (t: number) => Math.min(1, Math.max(0, (t - 400) / 200)) - Math.min(1, Math.max(0, (t - 1400) / 300));
  const a = await run(rate(30, 2100), (x, y, t) => add(back(x, y), [90, 200, 120], inBox(x, y, 200, 20, 90, 30) ? held(t) : 0));
  const h = a.effects[0].hold!;
  assert.ok(h, "no hold");
  assert.ok(Math.abs(h.inMs - 200) <= 67 && Math.abs(h.holdMs - 800) <= 67 && Math.abs(h.outMs! - 300) <= 67, JSON.stringify(h));
  assert.ok(a.effects[0].fadeMs.value! <= 300, String(a.effects[0].fadeMs.value));
  assert.match(a.effects[0].suggestions.css!, /in \d+ms, hold \d+ms, back to 0 in \d+ms/);
  for (const [fps, ms] of [[30, 500], [30, 900], [60, 600]]) {
    const b = await run(rate(fps, 1600), (x, y, t) => add(back(x, y), [255, 200, 120], pulse(t, 400, ms) * lit(x, y, 160, 90, 50)));
    assert.equal(b.effects[0].hold, undefined, `${fps} ${ms} ${JSON.stringify(b.effects[0].hold)}`);
  }
});

test("a light that is on from the first frame is not told as something dark", async () => {
  const lamp: Paint = (x, y, t) => add(back(x, y), [255, 170, 90], (0.75 + 0.25 * Math.cos((2 * Math.PI * t) / 800)) * lit(x, y, 170, 90, 60));
  const a = await run(rate(30, 3000), lamp);
  assert.equal(a.verdict, "unknown", JSON.stringify(a.effects.map((e) => [e.startMs, e.endMs, e.brightness.value!.way])));
  assert.match(a.warnings.join(), /seem to show it already.*about every 8\d\d ms|seem to show it already.*about every 7\d\d ms/);
  assert.match(a.warnings.join(), /\(plate\)/);
  const given = await runWith(rate(30, 3000), lamp, [], 400);
  assert.ok(given.effects.length >= 3 && given.effects.every((e) => e.brightness.value!.way === "brighter"));
  assert.ok(given.clean[0].given);
  // Smoke that comes once is a dark effect.
  const smoke = await run(rate(30, 1600), (x, y, t) => add([210, 215, 220], [60, 58, 56], 0.8 * pulse(t, 400, 800) * Math.min(1, 2 * lit(x, y, 160, 90, 40))));
  assert.equal(smoke.effects.length, 1);
  assert.equal(smoke.effects[0].brightness.value!.way, "darker");
  assert.equal(smoke.effects[0].colour.basis, "unknown", JSON.stringify(smoke.effects[0].colour));
});

test("the colour of paint over a light picture is the colour seen there", async () => {
  const day: Paint = (x, y) => { const v = 205 + 30 * noise(x, y, 14); return [v, v, v - 10]; };
  const near = (c: string, want: number[], by: number) => want.every((v, i) => Math.abs(parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16) - v) <= by);
  const disc = await run(rate(30, 1500), (x, y, t) => add(day(x, y, t), [215, 20, 40], 0.95 * pulse(t, 400, 600) * (Math.hypot(x - 150, y - 90) < 30 ? 1 : 0)));
  assert.ok(near(disc.effects[0].colour.value!, [215, 20, 40], 24), JSON.stringify(disc.effects[0].colour));
  assert.equal(disc.effects[0].colour.basis, "estimated");
  const sparks = await run(rate(30, 1500), (x, y, t) => add(day(x, y, t), [255, 230, 50], 0.95 * pulse(t, 400, 600) * (Math.hypot(x - 150, y - 90) < 30 ? 1 : 0)));
  assert.ok(near(sparks.effects[0].colour.value!, [255, 230, 50], 24), JSON.stringify(sparks.effects[0].colour));
  const C = [[230, 57, 70], [42, 157, 143], [67, 97, 238]] as const;
  const many = await run(rate(30, 1500), (x, y, t) => { const s = t - 400; if (s >= 0 && s < 600) for (let i = 0; i < 12; i++) { const w = (i * Math.PI) / 6; const r = 20 + 0.08 * s; if (Math.hypot(x - 160 - r * Math.cos(w), y - 90 - r * Math.sin(w)) < 5) return C[i % 3]; } return day(x, y, t); });
  const e = many.effects[0];
  assert.equal(e.colour.value, undefined);
  assert.match(e.colour.note!, /Several colours/);
  assert.equal(e.colours!.length, 3);
  assert.ok(C.every((c) => e.colours!.some((x) => near(x, [...c], 24))), JSON.stringify(e.colours));
});

test("each scene is measured against its own picture, so a cut is no effect and hides none", async () => {
  const other: Paint = (x, y) => (noise(x, y, 23) > 0.5 ? [170, 160, 90] : [60, 110, 70]);
  const flash: Paint = (x, y, t) => add(t < 1000 ? back(x, y) : other(x, y, t), [255, 255, 255], t < 1800 || t > 2100 ? 0 : 0.8 * lit(x, y, 160, 90, 60) ** 0.5);
  const a = await runWith(rate(30, 2800), flash, [{ fromMs: 1000, toMs: 1000 }]);
  assert.equal(a.effects.length, 1, JSON.stringify(a.warnings));
  assert.ok(Math.abs(a.effects[0].startMs - 1800) <= 34 && Math.abs(a.effects[0].endMs - 2100) <= 67, `${a.effects[0].startMs} ${a.effects[0].endMs}`);
  assert.equal(a.clean.length, 2);
  // What is seen while one scene fades into the next is neither.
  const fade: Paint = (x, y, t) => add(back(x, y), other(x, y, t), Math.min(1, Math.max(0, (t - 600) / 400)));
  assert.equal((await runWith(rate(30, 1800), fade, [{ fromMs: 600, toMs: 1000 }])).verdict, "none");
  // Another picture for a moment, and then the first one again: a hit flash that was taken for two cuts.
  const hit: Paint = (x, y, t) => (t > 990 && t < 1190 ? add(back(x, y), [230, 20, 20], 0.6) : back(x, y));
  const b = await runWith(rate(30, 2000), hit, [{ fromMs: 1000, toMs: 1000 }, { fromMs: 1200, toMs: 1200 }]);
  assert.equal(b.effects.length, 1, JSON.stringify(b));
  assert.ok(Math.abs(b.effects[0].startMs - 1000) <= 34 && Math.abs(b.effects[0].durationMs - 200) <= 34);
  assert.equal(b.clean.length, 1);
});

test("an explosion that begins with a white flash gives the flash and the fire", async () => {
  // White for 2 frames at 600 ms, then a ball that grows to 45 px at (200, 100) and is gone at 1400 ms.
  const a = await run(rate(30, 1900), (x, y, t) => {
    if (t >= 599 && t < 660) return [255, 255, 255];
    if (t < 660 || t > 1400) return back(x, y);
    const r = 20 + 25 * Math.min(1, (t - 660) / 300);
    return add(back(x, y), [255, 150, 40], Math.max(0, 1 - Math.hypot(x - 200, y - 100) / r) ** 0.5 * (1 - Math.max(0, (t - 1000) / 400)));
  });
  assert.equal(a.effects.length, 2, JSON.stringify(a.effects.map((e) => [e.startMs, e.endMs, e.shape])));
  const [flash, fire] = a.effects;
  assert.ok(flash.durationMs < 100 && flash.coverage.value! > 0.95);
  assert.ok(Math.abs(fire.centre.x - 200) < 3 && Math.abs(fire.centre.y - 100) < 3 && fire.radius.value!.largest < 50, JSON.stringify(fire.radius));
  assert.ok(fire.endMs > 1250 && fire.endMs < 1470, String(fire.endMs));
  assert.match(a.warnings.join(" "), /at 600 ms begins with a flash/);
});

test("a flash that only dies away stays one effect", async () => {
  const a = await run(rate(60, 1500), (x, y, t) => add(back(x, y), [255, 255, 255], t < 500 ? 0 : 0.95 * Math.exp(-(t - 500) / 90)));
  assert.equal(a.effects.length, 1, JSON.stringify(a.effects.map((e) => [e.startMs, e.endMs])));
});

test("sparks that go on after the bright start of a firework are told", async () => {
  const a = await run(rate(30, 1700), (x, y, t) => {
    const s = t - 500;
    let c = back(x, y) as readonly [number, number, number];
    if (s < 0 || s > 800) return c;
    c = add(c, [255, 220, 120], Math.max(0, 1 - s / 260) * Math.max(0, 1 - Math.hypot(x - 160, y - 90) / 34));
    for (let i = 0; i < 12; i++) { const [w, r] = [(i * Math.PI) / 6, 8 + 0.075 * s]; if (Math.hypot(x - 160 - r * Math.cos(w), y - 90 - r * Math.sin(w)) < 1.8) return add(c, [255, 230, 150], 1 - s / 1000); }
    return c;
  });
  const sparks = a.effects.find((e) => e.shape.value === "many-pieces");
  assert.ok(sparks && sparks.pieces.value! >= 9 && sparks.radius.value!.largest > 45, JSON.stringify(a.effects.map((e) => [e.startMs, e.endMs, e.shape.value, e.pieces.value, e.radius.value])));
});

test("a glow in a shaking picture keeps its own size", async () => {
  const wood = (x: number, y: number) => { const v = 30 + 50 * noise(x, y, 11); return [v, v * 0.9, v * 0.7] as const; };
  const glow = (shakes: boolean): Paint => (x, y, t) => {
    const k = t < 600 || t > 1200 ? 0 : 1 - (t - 600) / 600;
    const [u, v] = shakes ? [x + 5 * k * Math.sin(t / 19), y + 4 * k * Math.cos(t / 23)] : [x, y];
    return add(wood(u, v), [255, 190, 90], k ** 0.5 * lit(u, v, 110, 95, 42) ** 0.5);
  };
  const [calm, shaken] = [await run(rate(30, 1800), glow(false)), await run(rate(30, 1800), glow(true))];
  assert.equal(shaken.effects.length, 1, JSON.stringify(shaken.warnings));
  const [a, b] = [calm.effects[0], shaken.effects[0]];
  assert.ok(Math.abs(b.radius.value!.largest / a.radius.value!.largest - 1) < 0.2, `${b.radius.value!.largest} and not ${a.radius.value!.largest}`);
  assert.ok(Math.hypot(b.centre.x - a.centre.x, b.centre.y - a.centre.y) < 8);
  assert.equal(b.radius.basis, "estimated");
  assert.match(shaken.warnings.join(" "), /moves or shakes under the effect/);
});

test("a shield that pulses while it is held has its growth, its hold and its pulse", async () => {
  // It grows from 500 to 700 ms, stays until 2000 ms with a strength that goes down by a quarter and back, and is gone at 2300 ms.
  const a = await run(rate(30, 2800), (x, y, t) => {
    if (t < 500 || t > 2300) return back(x, y);
    const r = 45 * Math.min(1, 0.4 + (0.6 * (t - 500)) / 200);
    return Math.hypot(x - 160, y - 90) > r ? back(x, y) : add(back(x, y), [90, 220, 255], 0.6 * (0.86 + 0.14 * Math.cos((t - 700) / 75)) * Math.min(1, (2300 - t) / 300));
  });
  assert.equal(a.effects.length, 1);
  const [e] = a.effects;
  assert.ok(e.hold && Math.abs(e.hold.fromMs - 700) <= 70 && Math.abs(e.hold.toMs - 2000) <= 140, JSON.stringify(e.hold));
  assert.ok(e.hold.pulse! > 0.1 && e.hold.pulse! < 0.5, String(e.hold.pulse));
  assert.ok(e.radius.value!.atMs <= 770, JSON.stringify(e.radius));
  assert.match(e.suggestions.css!, /hold .*down and up/);
});

test("the notes name what can be typed, and give no advice that does not work", async () => {
  const pan = await run(rate(30, 1500), (x, y, t) => { const v = 20 + 200 * noise(x + 0.08 * Math.max(0, t - 300), y, 9); return [v, v, v]; });
  const said = pan.warnings.join(" ");
  if (/whole picture moves/.test(said)) assert.match(said, /cannot be measured, only looked at/);
  assert.doesNotMatch(said, /give a region/);
});

test("a fire that burns to the end is an effect without an end, and a page that stays dark is none", async () => {
  const fire: Paint = (x, y, t) => { const b = back(x, y); if (t < 600) return b; const d = Math.hypot(x - 160, (y - 100) * 0.8); if (d > 46) return b; return d > 32 ? add(b, [255, 140, 40], 0.3) : add(b, [255, 170, 50], 0.5 + 0.5 * noise(x + 1.7 * t, y + 0.6 * t, 7)); };
  const a = await run(rate(25, 3000), fire);
  assert.equal(a.effects.length, 1, JSON.stringify(a.warnings));
  assert.ok(Math.abs(a.effects[0].startMs - 600) <= 40);
  assert.match(a.warnings.join(), /its end is not seen/);
  const dark = await run(rate(25, 3000), (x, y, t) => { const v = 235 - 60 * noise(x, y, 14); return t < 600 ? [v, v, v] : [255 - v, 255 - v, 262 - v]; });
  assert.equal(dark.effects.length, 0);
  assert.match(dark.warnings.join(), /changed and stayed/);
});

test("one first piece far from the others is no effect of its own", async () => {
  // Bits of paper: one is there early for a moment, then sixty fly.
  const bits = Array.from({ length: 60 }, (_, i) => ({ x: 300 - 230 * noise(i * 8, 0), y: 10 + 150 * noise(i * 8, 80), c: [[240, 90, 60], [60, 150, 240], [60, 200, 90]][i % 3] }));
  const a = await run(rate(25, 2800), (x, y, t) => {
    const page = [250, 250, 250] as const;
    if (Math.abs(t - 480) < 5 && inBox(x, y, 312, 80, 5, 5)) return [90, 200, 120];
    if (t < 800 || t > 2000) return page;
    const hit = bits.find((b) => inBox(x, y, b.x - 0.02 * (t - 800), b.y + 0.02 * (t - 800), 6, 6));
    return hit ? (hit.c as [number, number, number]) : page;
  });
  assert.equal(a.effects.length, 1, JSON.stringify(a.effects.map((e) => [e.startMs, e.endMs])));
  assert.ok(Math.abs(a.effects[0].startMs - 800) <= 40 && Math.abs(a.effects[0].endMs - 2000) <= 80);
});

test("a white card on a white page is measured by its outline, not by what is printed on it", async () => {
  const f = new ViewFinder();
  const card: Paint = (x, y) => (Math.hypot(x - 160, y - 90) < 16 ? [230, 170, 40] : inBox(x, y, 110, 30, 100, 120) && !inBox(x, y, 111, 31, 98, 118) ? [190, 70, 70] : [253, 254, 255]);
  for await (const p of painted(rate(10, 1000), card, SIZE).every(0, 1e6, 100)) f.feed(p);
  const a = f.answer(6, SIZE);
  assert.equal(a.views.length, 1);
  assert.ok(Math.abs(a.views[0].box.width - 100) <= 2 && Math.abs(a.views[0].box.height - 120) <= 2, JSON.stringify(a.views[0].box));
});
