// What happens when: cuts, fades, flashes, movement and rest, against clips whose answer is known from the code
// that drew them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Clock } from "../src/video/open.js";
import { analyse, say, type Analysis } from "../src/video/timeline.js";
import { inBox, listed, noise, painted, rate, uneven, type Paint } from "./video-fixtures.js";

const clock = () => new Clock(120);
const types = (a: Analysis, t: string) => a.events.filter((e) => e.type === t);
const grey = (v: number) => [v, v, v] as const;
const A: Paint = (x, y) => { const v = 40 + 90 * noise(x, y, 20); return [v, v * 0.6, 40]; };
const B: Paint = (x, y) => { const v = 120 + 100 * noise(x + 500, y, 20); return [60, v, v]; };

test("a still picture is one scene with one frame, however long it lasts", async () => {
  const a = await analyse(painted(rate(30, 5000), A), "standard", clock());
  assert.equal(a.scenes.length, 1);
  assert.equal(a.frames.length, 1);
  assert.deepEqual(a.events.map((e) => e.type), ["static"]);
  assert.ok(a.events[0].endMs >= 4900, "the still part is not lost from the timeline");
  assert.ok((a.frames[0].sameUntil ?? 0) >= 4900);
});

test("a cut is found at its own frame, at every rate", async () => {
  for (const times of [rate(24, 4000), rate(60, 4000), uneven(4000)]) {
    const cut = times.find((t) => t >= 1700)!;
    const a = await analyse(painted(times, (x, y, t) => (t < cut ? A : B)(x, y, t)), "overview", clock());
    assert.deepEqual(types(a, "cut").map((e) => e.startMs), [cut]);
    assert.deepEqual(a.scenes.map((s) => s.begins), ["start", "cut"]);
    assert.equal(a.scenes[1].startMs, cut);
  }
});

test("a dissolve is a fade with a start and an end, not a cut", async () => {
  const paint: Paint = (x, y, t) => { const k = Math.min(1, Math.max(0, (t - 1500) / 800)); const [p, q] = [A(x, y, t), B(x, y, t)]; return [p[0] + k * (q[0] - p[0]), p[1] + k * (q[1] - p[1]), p[2] + k * (q[2] - p[2])]; };
  const a = await analyse(painted(rate(30, 4000), paint), "standard", clock());
  assert.equal(types(a, "cut").length, 0);
  const [f] = types(a, "fade");
  assert.ok(f, "found");
  assert.ok(Math.abs(f.startMs - 1500) <= 140 && Math.abs(f.endMs - 2300) <= 140, `${f.startMs} to ${f.endMs}`);
  assert.equal(a.scenes.length, 2);
});

test("a fade to black says that it ends in one colour", async () => {
  const a = await analyse(painted(rate(30, 3000), (x, y, t) => { const k = 1 - Math.min(1, Math.max(0, (t - 1000) / 1000)); const p = A(x, y, t); return [p[0] * k, p[1] * k, p[2] * k]; }), "standard", clock());
  assert.equal(types(a, "fade")[0]?.value?.to, "one plain colour");
  assert.ok(types(a, "brightness-decrease").length >= 1);
});

test("a flash is no cut: the picture before it comes back", async () => {
  const a = await analyse(painted(rate(30, 3000), (x, y, t) => (t >= 1500 && t < 1640 ? grey(250) : A(x, y, t))), "standard", clock());
  assert.equal(types(a, "cut").length, 0);
  const [f] = types(a, "flash");
  assert.ok(f && Math.abs(f.startMs - 1500) < 1 && Math.abs(f.endMs - 1666.667) < 40, JSON.stringify(a.events));
  assert.equal(a.scenes.length, 1);
});

test("movement and rest have the right limits, and the place is named", async () => {
  // Stands still, moves 180 px from 1000 to 2000 ms, stands still.
  const paint: Paint = (x, y, t) => (inBox(x, y, 40 + 180 * Math.min(1, Math.max(0, (t - 1000) / 1000)), 70, 40) ? [240, 80, 60] : [20, 30, 50]);
  const a = await analyse(painted(rate(30, 3000), paint), "standard", clock());
  assert.equal(a.scenes.length, 1);
  const [m, ...more] = types(a, "motion");
  assert.equal(more.length, 0);
  assert.ok(Math.abs(m.startMs - 1000) <= 130 && Math.abs(m.endMs - 2000) <= 130, `${m.startMs} to ${m.endMs}`);
  assert.ok(m.box && Math.abs(m.box.x - 40) <= 6 && Math.abs(m.box.x + m.box.width - 260) <= 6 && Math.abs(m.box.y - 70) <= 4, JSON.stringify(m.box));
  assert.deepEqual(types(a, "static").length, 2);
});

test("a fast pan changes the whole picture in every frame and is still no cut", async () => {
  const a = await analyse(painted(rate(30, 2000), (x, y, t) => A(x + t * 0.9, y, t)), "standard", clock());
  assert.equal(types(a, "cut").length, 0, JSON.stringify(types(a, "cut")));
});

test("something that appears at once in one corner is a sudden change there, not a new scene", async () => {
  const a = await analyse(painted(rate(30, 2000), (x, y, t) => (t >= 1000 && inBox(x, y, 200, 100, 80, 50) ? [250, 250, 250] : A(x, y, t))), "standard", clock());
  assert.equal(a.scenes.length, 1);
  const [e] = types(a, "sudden-change");
  assert.equal(e.startMs, 1000);
  assert.ok(e.box && Math.abs(e.box.x - 200) <= 3 && Math.abs(e.box.width - 80) <= 5, JSON.stringify(e.box));
});

test("the number of frames follows the level, and asking for a range looks only there", async () => {
  const paint: Paint = (x, y, t) => (Math.floor(t / 500) % 2 ? A : B)(x + Math.floor(t / 500) * 37, y, t);
  const [o, d] = [await analyse(painted(rate(30, 19_900), paint), "overview", clock()), await analyse(painted(rate(30, 19_900), paint), "detailed", clock())];
  assert.ok(o.frames.length <= 9 && d.frames.length > 30, `${o.frames.length} and ${d.frames.length}`);
  assert.equal(d.scenes.length, 40);
  assert.ok(o.frames.at(-1)!.t > 15_000, "the end is not left out");
  const part = await analyse(painted(rate(30, 19_900), paint), "overview", clock(), { from: 4000, to: 6000 });
  assert.ok(part.samples.every((s) => s.t >= 3950 && s.t <= 6050));
});

test("time runs out: what was seen is kept and said", async () => {
  let n = 0;
  const signal = { get aborted() { return ++n > 40; } } as unknown as AbortSignal;
  const src = painted(rate(30, 10_000), A);
  const grab = src.grab.bind(src);
  const c = new Clock(60, signal);
  src.grab = async function* (list, opt) { for (const t of list) { c.check(); yield* grab([t], opt); } };
  const a = await analyse(src, "overview", c);
  assert.ok(a.stoppedAt && a.stoppedAt < 10_000);
  assert.match(a.warnings[0], /cancelled.*Only the part up to/);
});

test("times are written as a player shows them", () => {
  assert.equal(say(61_250), "1:01.250");
  assert.equal(say(3_723_004), "1:02:03.004");
});

test("the light going down in one view is a change of brightness, not a new scene", async () => {
  const a = await analyse(painted(rate(30, 2400), (x, y, t) => { const k = 1 - 0.7 * Math.min(1, Math.max(0, (t - 800) / 700)); const p = A(x, y, t); return [p[0] * k, p[1] * k, p[2] * k]; }), "standard", clock());
  assert.equal(a.scenes.length, 1, JSON.stringify(a.events));
  const [b] = types(a, "brightness-decrease");
  assert.ok(b && Math.abs(b.startMs - 800) <= 70 && Math.abs(b.endMs - 1500) <= 70, JSON.stringify(a.events));
});

test("a short fade has the same ends at every rate and every level", async () => {
  for (const fps of [30, 60]) for (const level of ["overview", "standard", "detailed"] as const) {
    const paint: Paint = (x, y, t) => { const k = Math.min(1, Math.max(0, (t - 600) / 300)); const [p, q] = [A(x, y, t), B(x, y, t)]; return [p[0] + k * (q[0] - p[0]), p[1] + k * (q[1] - p[1]), p[2] + k * (q[2] - p[2])]; };
    const a = await analyse(painted(rate(fps, 2000), paint), level, clock());
    const [f, ...more] = types(a, "fade");
    assert.equal(more.length, 0);
    assert.ok(f && Math.abs(f.startMs - 600) <= 34 && Math.abs(f.endMs - 900) <= 34, `${fps} ${level} ${JSON.stringify(a.events)}`);
    assert.ok(f.errorMs <= 70, `${f.errorMs} ms`);
  }
});

test("one smooth movement is one stretch, also when it is fast enough for a closer look", async () => {
  // Two thirds of the picture move, 25 frames a second, as in an animated picture.
  const paint: Paint = (x, y, t) => { const u = x + 0.6 * Math.min(700, Math.max(0, t - 700)); return y > 40 && y < 170 ? A(u, y, t) : grey(30); };
  for (const level of ["standard", "detailed"] as const) {
    const a = await analyse(painted(rate(25, 2200), paint), level, clock());
    assert.equal(types(a, "motion").length, 1, `${level} ${JSON.stringify(a.events)}`);
    assert.equal(types(a, "fade").length, 0);
  }
});

test("a file that breaks off: the rest is said to be missing, and a part before it is not", async () => {
  const src = Object.assign(painted(rate(30, 2000), A), { breaks: { at: 2033, says: 10_000 } });
  const a = await analyse(src, "standard", clock());
  assert.equal(a.stoppedAt, 2033);
  assert.match(a.warnings.join(), /breaks off at 0:02\.033; it says it is 10 s long/);
  const part = await analyse(src, "standard", clock(), { from: 0, to: 1500 });
  assert.deepEqual([part.stoppedAt, part.warnings], [undefined, []]);
});

const lit = (k: number, add: readonly number[] = [0, 0, 0]): Paint => (x, y, t) => { const p = A(x, y, t); return [p[0] * k + add[0], p[1] * k + add[1], p[2] * k + add[2]]; };

test("a lamp, a coloured layer and a page that turns dark are the same scene in another light", async () => {
  for (const other of [lit(0.3), lit(-0.8, [230, 230, 230])]) {
    const a = await analyse(listed(rate(30, 2000), (x, y, t) => (t < 990 ? A : other)(x, y, t)), "standard", clock());
    assert.equal(a.scenes.length, 1, JSON.stringify(a.events));
    assert.deepEqual(types(a, "sudden-change").map((e) => [e.startMs, typeof e.value?.to]), [[1000, "string"]]);
  }
  const hit = await analyse(listed(rate(30, 2000), (x, y, t) => (t > 990 && t < 1120 ? lit(0.5, [112, 8, 16]) : A)(x, y, t)), "standard", clock());
  assert.deepEqual([hit.scenes.length, types(hit, "cut").length, types(hit, "flash").length], [1, 0, 1], JSON.stringify(hit.events));
});

test("two films in the same black frame are two scenes", async () => {
  const boxed = (p: Paint): Paint => (x, y, t) => (y < 40 || y > 140 ? [0, 0, 0] : p(x, y, t));
  const a = await analyse(listed(rate(30, 2000), (x, y, t) => boxed(t < 990 ? A : B)(x, y, t)), "standard", clock());
  assert.equal(types(a, "cut").length, 1, JSON.stringify(a.events));
});

test("a wipe, an opening circle, a push, a cover and a mix with drift each bring a new scene", async () => {
  const k = (t: number) => Math.min(1, Math.max(0, (t - 700) / 600));
  const ways: Record<string, Paint> = {
    wipe: (x, y, t) => (x < 320 * k(t) ? B : A)(x, y, t),
    circle: (x, y, t) => (Math.hypot(x - 160, y - 90) < 190 * k(t) ? B : A)(x, y, t),
    push: (x, y, t) => { const s = 320 * k(t); return x < 320 - s ? A(x + s, y, t) : B(x + s - 320, y, t); },
    cover: (x, y, t) => { const s = 180 * k(t); return y < 180 - s ? A(x, y, t) : B(x, y + s - 180, t); },
    mix: (x, y, t) => { const [p, q, n] = [A(x + 0.01 * t, y, t), B(x + 0.01 * t, y, t), k(t)]; return [p[0] + n * (q[0] - p[0]), p[1] + n * (q[1] - p[1]), p[2] + n * (q[2] - p[2])]; },
  };
  for (const [name, paint] of Object.entries(ways)) for (const src of [listed(rate(30, 2000), paint), painted(rate(30, 2000), paint)]) {
    const a = await analyse(src, "standard", clock());
    assert.deepEqual(a.scenes.map((s) => s.begins), ["start", name === "mix" ? "fade" : "slide"], `${name} ${JSON.stringify(a.events)}`);
    assert.ok(Math.abs(a.scenes[1].startMs - 1300) <= 140, `${name} ${a.scenes[1].startMs}`);
    if (name !== "mix") assert.match(a.warnings.join(), /wipe or a slide.*estimate/);
  }
});

test("a pan, a zoom and a turn into another part of the scene are no new scene", async () => {
  const k = (t: number) => Math.min(1, Math.max(0, (t - 500) / 900));
  const ways: Paint[] = [
    (x, y, t) => A(x + 200 * k(t), y, t),
    (x, y, t) => A(x, y + 150 * k(t), t),
    (x, y, t) => A((x - 160) / (1 + k(t)) + 160, (y - 90) / (1 + k(t)) + 90, t),
    (x, y, t) => { const [c, s] = [Math.cos(k(t)), Math.sin(k(t))]; return A(c * (x - 160) + s * (y - 90) + 160, c * (y - 90) - s * (x - 160) + 90, t); },
  ];
  for (const [i, paint] of ways.entries()) {
    const a = await analyse(listed(rate(30, 1900), paint), "standard", clock());
    assert.equal(a.scenes.length, 1, `${i} ${JSON.stringify(a.events)}`);
  }
});

test("a cut inside a pan is found, and a shaken picture is no row of cuts", async () => {
  const pan: Paint = (x, y, t) => { const u = x + 0.25 * Math.min(1000, Math.max(0, t - 500)); return (t < 990 ? A : B)(u, y, t); };
  for (const src of [listed(rate(30, 2000), pan), painted(rate(30, 2000), pan)]) {
    const a = await analyse(src, "standard", clock());
    assert.deepEqual(types(a, "cut").map((e) => e.startMs), [1000], JSON.stringify(a.events));
  }
  const shaken = await analyse(listed(rate(30, 2000), (x, y, t) => { const n = Math.floor(t / 100) % 2 && t > 600 && t < 1400 ? 9 : 0; return A(x + n, y + n, t); }), "standard", clock());
  assert.deepEqual([types(shaken, "cut").length, types(shaken, "sudden-change").length], [0, 0], JSON.stringify(shaken.events));
});

test("slides at one picture a second are cuts", async () => {
  const a = await analyse(listed(rate(1, 4000), (x, y, t) => (Math.round(t / 1000) % 2 ? A : B)(x + 77 * Math.round(t / 1000), y, t)), "standard", clock());
  assert.deepEqual(types(a, "cut").map((e) => e.startMs), [1000, 2000, 3000, 4000], JSON.stringify(a.events));
});

test("in a short clip every frame is looked at: no flash is missed, and a held picture leaves no gap", async () => {
  const on = (t: number) => t > 790 && t < 1990 && (Math.round(t / 33.333) - 24) % 6 < 2;
  const src = listed(rate(30, 3000), (x, y, t) => (on(t) ? grey(250) : A(x, y, t)));
  const a = await analyse(src, "standard", clock());
  assert.equal(types(a, "flash").length, 6, JSON.stringify(a.events));
  assert.deepEqual([a.gapMs, a.looked], [0, src.times!.length]);
  const held = await analyse(listed([...rate(30, 1000), 6000], (x, y, t) => A(x + Math.min(30, t / 20), y, t)), "standard", clock());
  assert.ok(held.gapMs === 0 && held.events.every((e) => e.errorMs < 200), JSON.stringify(held.events));
});

test("a mouse pointer that crosses a large still page is movement, and one that blinks is not", async () => {
  // 7 px in a picture of 160: far below the share that counts by itself.
  const page = { width: 640, height: 360 };
  const paint = (at: (t: number) => number): Paint => (x, y, t) => (inBox(x, y, at(t), 200, 9, 13) ? [10, 10, 10] : [240, 240, 236]);
  const a = await analyse(listed(rate(30, 2000), paint((t) => 100 + 280 * Math.min(1, Math.max(0, (t - 500) / 800))), page), "standard", clock());
  const [m, ...more] = types(a, "motion");
  assert.equal(more.length, 0);
  assert.ok(m && Math.abs(m.startMs - 500) <= 140 && Math.abs(m.endMs - 1300) <= 140, JSON.stringify(a.events));
  assert.ok(m.box && Math.abs(m.box.x - 100) < 40 && m.box.width > 220 && m.box.height < 40, JSON.stringify(m.box));
  const blink = await analyse(listed(rate(30, 2000), paint((t) => (Math.floor(t / 400) % 2 ? 100 : 900)), page), "standard", clock());
  assert.equal(types(blink, "motion").length, 0, JSON.stringify(blink.events));
});

// ---- One view in another light, and changes that are small or short -----------------------------

/** Two tables on one grid: a header that stays, and rows with different text. */
const page = (seed: number, dark = false): Paint => (x, y) => {
  const text = noise(x + 50 * seed, y + 30 * seed, 6) > 0.45;
  if (y < 24) return dark ? [30, 34, 60] : [60, 70, 130];
  const card = inBox(x, y, 20, 40, 130, 120) || inBox(x, y, 170, 40, 130, 120);
  if (text && card && (y - 40) % 16 < 13) return dark ? [225, 228, 235] : [35, 40, 50];
  return card ? (dark ? [38, 42, 56] : [255, 255, 255]) : dark ? [14, 16, 24] : [228, 232, 240];
};
const between = (p: readonly number[], q: readonly number[], k: number) => [p[0] + k * (q[0] - p[0]), p[1] + k * (q[1] - p[1]), p[2] + k * (q[2] - p[2])] as const;
const part = (t: number, from: number, ms: number) => Math.min(1, Math.max(0, (t - from) / ms));

test("a lamp near one side, a dialog over a dimmed page and a page that turns dark softly are one scene", async () => {
  const lamp: Paint = (x, y, t) => { const p = A(x, y, t); const k = t > 990 && t < 2500 ? 0.35 + 2.2 * Math.exp(-(((x - 50) / 70) ** 2) - ((y - 60) / 60) ** 2) : 0.35; return [p[0] * k, p[1] * k * 0.95, p[2] * k * 0.8]; };
  const dialog: Paint = (x, y, t) => {
    const k = part(t, 1000, 200) - part(t, 2500, 200);
    const p = between(page(1)(x, y, t), [10, 12, 20], 0.55 * k);
    return inBox(x, y, 100, 60, 120, 60) ? between(p, noise(x, y, 5) > 0.7 ? [40, 40, 60] : [250, 250, 250], k) : p;
  };
  const theme: Paint = (x, y, t) => between(page(1)(x, y, t), page(1, true)(x, y, t), part(t, 1200, 300));
  for (const [name, paint] of Object.entries({ lamp, dialog, theme })) {
    const a = await analyse(listed(rate(30, 3500), paint), "standard", clock());
    assert.equal(a.scenes.length, 1, `${name}: ${JSON.stringify(a.events)}`);
    assert.equal(types(a, "cut").length, 0, name);
  }
});

/** The same page with a picture in each card. */
const slide = (seed: number): Paint => (x, y, t) => { const p = page(seed)(x, y, t); const v = 90 + 160 * noise(x + 70 * seed, y + 30 * seed, 10); return p[0] === 255 ? [v, 255 - v / 2, v / 2 + 40] : p; };

test("two pages with one layout are still two scenes, with a cut and with a soft change", async () => {
  for (const ms of [1, 400]) {
    const a = await analyse(listed(rate(30, 3000), (x, y, t) => between(slide(1)(x, y, t), slide(40)(x, y, t), part(t, 1200, ms))), "standard", clock());
    assert.equal(a.scenes.length, 2, `${ms} ms: ${JSON.stringify(a.events)}`);
  }
});

test("lightning that dies away over two or three frames is a flash each time", async () => {
  const sky = (k: readonly number[], from: number, t: number) => { const i = Math.round((t - from) / (1000 / 30)); return i >= 0 && i < k.length ? k[i] : 0; };
  const a = await analyse(listed(rate(30, 3500), (x, y, t) => between(A(x, y, t), [240, 244, 255], Math.max(sky([0.9, 0.9, 0.4], 1000, t), sky([0.9, 0.5], 1800, t), sky([0.95, 0.6, 0.3], 2600, t)))), "standard", clock());
  assert.deepEqual(types(a, "flash").map((e) => Math.round(e.startMs / 100)), [10, 18, 26], JSON.stringify(a.events));
  assert.equal(a.scenes.length, 1);
});

test("letters that appear one after the other are movement at their place", async () => {
  const typed: Paint = (x, y, t) => (y > 80 && y < 86 && x >= 40 && x < 40 + 3 * Math.floor(50 * part(t, 600, 2400)) && x % 3 < 2 ? [30, 30, 40] : [246, 246, 248]);
  const a = await analyse(listed(rate(30, 4000), typed), "standard", clock());
  const all = types(a, "motion");
  assert.ok(all.length && all[0].startMs < 1200 && all[all.length - 1].endMs > 2600, JSON.stringify(a.events));
  for (const m of all) assert.ok(m.box && m.box.height < 30 && m.box.y > 60, JSON.stringify(m.box));
});

test("a film whose picture begins late says so, and one that holds its last picture rests until the end", async () => {
  const late = await analyse(listed(rate(30, 2000).map((t) => t + 1500), (x, y, t) => (t < 2500 ? A : B)(x, y, t)), "standard", clock());
  assert.equal(late.scenes[0].startMs, 1500);
  assert.match(late.warnings.join(" "), /no picture before 0:01\.500/);
  const held = await analyse(listed(rate(30, 1500), (x, y, t) => (inBox(x, y, 40 + 0.1 * Math.min(t, 1000), 70, 40) ? [240, 80, 60] : [20, 30, 50]), { end: 4000 }), "standard", clock());
  const last = held.events[held.events.length - 1];
  assert.equal(last.type, "static");
  assert.ok(last.endMs >= 3990, JSON.stringify(held.events));
});

/** A thing in a studio without anything on its walls: one soft light, and the same slope of it from every side. */
const studio = (x: number, y: number) => { const v = 150 + 50 * Math.cos((x - 160) / 130) - 25 * (y / 180); return [v, v, 0.97 * v] as const; };
const front: Paint = (x, y) => (inBox(x, y, 80, 20, 130, 75) || inBox(x, y, 80, 95, 20, 75) || inBox(x, y, 190, 95, 20, 75) ? [150, 80, 40] : studio(x, y));
const side: Paint = (x, y) => (inBox(x, y, 215, 10, 24, 100) || inBox(x, y, 105, 100, 134, 24) || inBox(x, y, 110, 124, 18, 50) ? [120, 62, 30] : studio(x + 110, y - 50));

test("a cut to the other side of a thing in a plain studio is a cut, and a lamp or a dialog there is none", async () => {
  const cut = await analyse(listed(rate(25, 3000), (x, y, t) => (t < 1200 ? front : side)(x, y, t)), "standard", clock());
  assert.deepEqual(types(cut, "cut").map((e) => e.startMs), [1200]);
  assert.equal(cut.scenes.length, 2);
  const lamp = await analyse(listed(rate(25, 3000), (x, y, t) => { const k = t < 1200 ? 1 : 0.55 + 0.25 * (x / 320); return front(x, y, t).map((v) => v * k) as [number, number, number]; }), "standard", clock());
  assert.equal(lamp.scenes.length, 1, "a lamp goes off");
  const dialog = await analyse(listed(rate(25, 3000), (x, y, t) => (t < 1200 ? A(x, y, t) : inBox(x, y, 110, 60, 100, 60) ? grey(245) : A(x, y, t).map((v) => v * 0.5) as [number, number, number])), "standard", clock());
  assert.equal(dialog.scenes.length, 1, "a dialog comes up");
});

test("grain over a still picture is rest, and a thing that moves in the grain is movement", async () => {
  const grain = (x: number, y: number, t: number) => 34 * (noise(x + 3.7 * t, y + 1.3 * t, 1) - 0.5);
  const still = await analyse(listed(rate(30, 2500), (x, y, t) => A(x, y, t).map((v) => v + grain(x, y, t)) as [number, number, number]), "standard", clock());
  assert.deepEqual(still.events.map((e) => e.type), ["static"]);
  const mover = await analyse(listed(rate(30, 2500), (x, y, t) => (inBox(x, y, 40 + 0.15 * Math.max(0, Math.min(1000, t - 800)), 70, 40) ? grey(230 + grain(x, y, t)) : A(x, y, t).map((v) => v + grain(x, y, t)) as [number, number, number])), "standard", clock());
  const [m] = types(mover, "motion");
  assert.ok(m && Math.abs(m.startMs - 800) <= 150 && Math.abs(m.endMs - 1800) <= 150, JSON.stringify(mover.events));
});

test("a first frame that is a little different does not make the rest before the first change a movement", async () => {
  // A few px settle after the first frame. Nothing else happens until letters appear at 1000 ms.
  const a = await analyse(listed(rate(30, 3000), (x, y, t) => (t > 0 && inBox(x, y, 60, 30, 5, 5) ? grey(215) : t >= 1000 && inBox(x, y, 40, 120, Math.min(200, 0.12 * (t - 1000)), 9) ? grey(40) : grey(240))), "standard", clock());
  assert.equal(a.events[0].type, "static", JSON.stringify(a.events));
  assert.ok(a.events[0].endMs >= 800 && a.events[0].endMs <= 1200, JSON.stringify(a.events));
});

test("a fade from black and one to white belong to their scene, and black between two pictures parts them", async () => {
  const mix = (p: readonly number[], v: number, k: number) => p.map((c) => c + (v - c) * Math.min(1, Math.max(0, k))) as [number, number, number];
  const one = await analyse(listed(rate(30, 4000), (x, y, t) => (t < 2000 ? mix(A(x, y, t), 0, 1 - t / 700) : mix(A(x, y, t), 255, (t - 3000) / 700))), "standard", clock());
  assert.equal(one.scenes.length, 1, JSON.stringify(one.scenes));
  assert.deepEqual(types(one, "fade").map((e) => [e.value?.fromColour, e.value?.toColour]), [["black", undefined], [undefined, "white"]]);
  const two = await analyse(listed(rate(30, 4000), (x, y, t) => (t < 2000 ? mix(A(x, y, t), 0, (t - 1000) / 500) : mix(B(x, y, t), 0, 1 - (t - 2000) / 500))), "standard", clock());
  assert.equal(two.scenes.length, 2, "one picture goes and another one comes");
  // The second picture comes as a circle that opens, which is no fade.
  const iris = await analyse(listed(rate(30, 4000), (x, y, t) => (t < 1700 ? mix(A(x, y, t), 0, (t - 1000) / 400) : Math.hypot(x - 160, y - 90) < 0.4 * (t - 1700) ? B(x, y, t) : grey(0))), "standard", clock());
  assert.equal(iris.scenes.length, 2, JSON.stringify(iris.events));
});
