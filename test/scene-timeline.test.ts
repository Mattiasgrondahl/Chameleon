import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { inspectTimeline, timelineSchema } from "../src/scene/timeline.js";
import { draw, sceneDir } from "./scene-fixtures.js";

type Times = Record<string, number | [number, number]>;
const events = (t: Times) => Object.entries(t).map(([id, v]) => (typeof v === "number" ? { id, t: v } : { id, t: v[0], error: v[1] }));
const side = (t: Times, more: object = {}) => ({ version: 1, kind: "scene-export", clock: "clip-start", events: events(t), ...more });

const RUN = { "foot-plant": 200, "hand-release": 380, "parcel-contact": 400, "spark-onset": 450, "camera-settle": 900 };
/** Every moment held against the one before it. */
const chain = (ids: string[], toleranceMs = 20) => ids.slice(1).map((to, i) => ({ id: `r${i + 1}`, from: ids[i], to, toleranceMs }));
const CHAIN = chain(Object.keys(RUN));

const go = async (reference: object, current: object, spec: object) => {
  const s = await sceneDir();
  return { ...s, r: await inspectTimeline(s.ctx, timelineSchema.parse({ version: 1, op: "timeline", reference, current, ...spec })) };
};
const run = async (cur: Times, spec: object = {}, more: object = {}, ref: Times = RUN) => (await go(side(ref, more), side(cur, more), { relations: CHAIN, ...spec })).r;
const verdicts = (r: { checks: { id: string; verdict: string }[] }) => Object.fromEntries(r.checks.map((c) => [c.id, c.verdict]));

test("timeline: the same times fit, with nothing to correct", async () => {
  const r = await run(RUN, { order: Object.keys(RUN), absolute: { toleranceMs: 0 } });
  assert.equal(r.verdict, "pass");
  assert.deepEqual(r.causes, []);
  assert.equal(r.checks.length, 6);
  assert.deepEqual(r.missing, []);
});

test("timeline: a spark that is 100 ms late alone is one cause, though two distances are off", async () => {
  const r = await run({ ...RUN, "spark-onset": 550 });
  assert.equal(r.verdict, "fail");
  assert.deepEqual(verdicts(r), { "relation-r1": "pass", "relation-r2": "pass", "relation-r3": "fail", "relation-r4": "fail" });
  // 450 - 400 = 50 ms in the reference, 550 - 400 = 150 ms now.
  assert.deepEqual([r.checks[2].q!.value, r.checks[2].q!.reference, r.checks[2].q!.delta], [150, 50, 100]);
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /^spark-onset comes 100 ms late\.$/);
  assert.equal(r.causes[0].basis, "measured");
  assert.deepEqual(r.causes[0].change, { control: "spark-onset after parcel-contact", from: 150, to: 50, unit: "ms" });
  assert.match(r.headline, /^foot-plant, hand-release and parcel-contact keep their timing\. spark-onset comes 100 ms late/);
  assert.ok(JSON.stringify({ v: r.verdict, h: r.headline, c: r.checks.filter((c) => c.verdict === "fail"), x: r.causes }).length < 2000);
});

test("timeline: when everything after one moment is late by the same amount, that moment is the cause", async () => {
  const late = { ...RUN, "parcel-contact": 480, "spark-onset": 530, "camera-settle": 980 };
  const r = await run(late);
  assert.deepEqual(verdicts(r), { "relation-r1": "pass", "relation-r2": "fail", "relation-r3": "pass", "relation-r4": "pass" });
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /^parcel-contact comes 80 ms late, and everything after it follows/);
  // Rules that all start at the first moment fail three times, and still have one cause.
  const star = await run(late, { relations: Object.keys(RUN).slice(1).map((to) => ({ id: to, from: "foot-plant", to, toleranceMs: 20 })) });
  assert.equal(star.checks.filter((c) => c.verdict === "fail").length, 3);
  assert.equal(star.causes.length, 1);
  assert.match(star.causes[0].what, /^parcel-contact comes 80 ms late, and everything after it follows/);
});

test("timeline: a second mistake of another size stays visible behind the shared delay", async () => {
  // From the contact on 80 ms late, and the camera another 120 ms on top: 900 + 80 + 120.
  const r = await run({ ...RUN, "parcel-contact": 480, "spark-onset": 530, "camera-settle": 1100 });
  assert.deepEqual(r.causes.map((c) => c.what), ["parcel-contact comes 80 ms late, and spark-onset with it.", "camera-settle comes 200 ms late."]);
  // Two that moved apart, with a right moment between them, are two mistakes even when the amount is the same.
  const apart = await run({ a: 0, b: 160, c: 200, d: 360, e: 400 }, { relations: chain(["a", "b", "c", "d", "e"]) }, {}, { a: 0, b: 100, c: 200, d: 300, e: 400 });
  assert.deepEqual(apart.causes.map((c) => c.what), ["b comes 60 ms late.", "d comes 60 ms late."]);
});

test("timeline: the uncertainty decides between fit, miss and unknown", async () => {
  const one = async (now: number, error: number, toleranceMs: number) =>
    (await run({ a: 0, b: [now, error] }, { relations: [{ id: "x", from: "a", to: "b", toleranceMs }] }, {}, { a: 0, b: 100 })).checks[0].verdict;
  // Off by 30 +- 10, so between 20 and 40.
  assert.equal(await one(130, 10, 40), "pass");
  assert.equal(await one(130, 10, 39), "unknown");
  assert.equal(await one(130, 10, 20), "unknown");
  assert.equal(await one(130, 10, 19), "fail");
  // Early counts like late.
  assert.equal(await one(70, 10, 19), "fail");
  // The errors of all four times add up: 5 + 5 + 5 + 5 around 30.
  const r = await run({ a: [0, 5], b: [130, 5] }, { relations: [{ id: "x", from: "a", to: "b", toleranceMs: 45 }] }, {}, { a: [0, 5], b: [100, 5] });
  assert.equal(r.checks[0].q!.error, 20);
  assert.equal(r.verdict, "unknown");
  assert.deepEqual(r.causes, []);
  assert.match(r.missing[0], /Finer times/);
});

test("timeline: without a shared clock only distances count, and a different start is no mistake", async () => {
  const moved = Object.fromEntries(Object.entries(RUN).map(([k, v]) => [k, v + 5000]));
  for (const [a, b] of [[null, null], ["clip-start", null], ["clip-start", "contact"]]) {
    const { r } = await go(side(RUN, { clock: a }), side(moved, { clock: b }), { relations: CHAIN });
    assert.equal(r.verdict, "pass");
    assert.deepEqual(r.causes, []);
    const abs = (await go(side(RUN, { clock: a }), side(RUN, { clock: b }), { relations: CHAIN, absolute: { toleranceMs: 20 } })).r;
    assert.equal(verdicts(abs).clock, "unknown");
    assert.equal(abs.verdict, "unknown");
  }
  const same = await run(moved);
  assert.equal(same.verdict, "pass");
  assert.match(same.notes.join(" "), /as a whole runs 5000 ms late/);
  const absolute = await run(moved, { absolute: { toleranceMs: 20 } });
  assert.equal(verdicts(absolute).clock, "fail");
  assert.equal(absolute.causes.length, 1);
  assert.match(absolute.causes[0].what, /^foot-plant comes 5000 ms late, and everything after it follows/);
  assert.deepEqual(absolute.causes[0].change, { control: "foot-plant", from: 5200, to: 200, unit: "ms" });
});

test("timeline: with two moments and no shared clock, either one may have moved", async () => {
  const spec = { relations: [{ id: "x", from: "a", to: "b", toleranceMs: 10 }] };
  const open = (await go(side({ a: 0, b: 100 }, { clock: null }), side({ a: 0, b: 160 }, { clock: null }), spec)).r;
  assert.equal(open.causes[0].basis, "likely");
  assert.match(open.causes[0].or![0], /a itself comes 60 ms early/);
  // The shared clock tells which: here the first one is early, and only it.
  const known = (await go(side({ a: 100, b: 200 }), side({ a: 40, b: 200 }), spec)).r;
  assert.match(known.causes[0].what, /^a comes 60 ms early/);
  assert.equal(known.causes.length, 1);
});

test("timeline: the one moment that kept its time is the odd one, when all others moved together", async () => {
  const r = await run({ a: 100, b: 200, c: 200, d: 400, e: 500 }, { relations: chain(["a", "b", "c", "d", "e"]) }, {}, { a: 0, b: 100, c: 200, d: 300, e: 400 });
  assert.deepEqual(r.causes.map((c) => c.what), ["c comes 100 ms early."]);
  assert.match(r.notes.join(" "), /as a whole runs 100 ms late/);
});

test("timeline: missing moments are unknown and named, and never hide a miss", async () => {
  const { "spark-onset": _, ...without } = RUN;
  const r = await run(without);
  assert.equal(r.verdict, "unknown");
  assert.deepEqual(verdicts(r), { "relation-r1": "pass", "relation-r2": "pass", "relation-r3": "unknown", "relation-r4": "unknown" });
  assert.match(r.checks[2].detail, /current side has no time for "spark-onset"/);
  assert.deepEqual(r.missing, ['The time of "spark-onset" in the current side.']);
  const both = await run({ ...without, "hand-release": 480 });
  assert.equal(both.verdict, "fail");
  assert.match(both.causes[0].what, /hand-release comes 100 ms late/);
  const typo = await run(RUN, { relations: [{ id: "x", from: "foot-plant", to: "no-such", toleranceMs: 5 }] });
  assert.equal(typo.verdict, "unknown");
  const none = await run(RUN, { relations: [], order: ["foot-plant", "no-such"] });
  assert.equal(none.verdict, "unknown");
});

test("timeline: the order is checked by itself", async () => {
  const only = (cur: Times, order: string[], ref: Times = { a: 0, b: 50, c: 90 }) => run(cur, { relations: [], order }, {}, ref);
  const r = await only({ a: 0, b: 95, c: 90 }, ["a", "b", "c"]);
  assert.equal(r.verdict, "fail");
  assert.match(r.checks[0].detail, /c comes 5 ms before b/);
  assert.equal(r.causes.length, 1);
  assert.equal((await only({ a: 0, b: [95, 4], c: [90, 4] }, ["a", "b", "c"])).verdict, "unknown");
  assert.equal((await only({ a: 0, b: [86, 4], c: [91, 4] }, ["a", "b", "c"])).verdict, "unknown", "5 ms apart, known to 4 each");
  assert.equal((await only({ a: 0, b: 51, c: 90 }, ["a", "b", "c"])).verdict, "pass");
  const against = await only({ a: 0, b: 50, c: 90 }, ["b", "a"]);
  assert.equal(against.verdict, "unknown");
  assert.match(against.checks[0].detail, /reference itself/);
});

test("timeline: a sequence that plays slower is one cause", async () => {
  const slow = Object.fromEntries(Object.entries(RUN).map(([k, v]) => [k, v * 1.5]));
  const r = await run(slow);
  assert.equal(r.verdict, "fail");
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /plays slower: it takes 1\.5 times as long/);
  // From 200 to 900 ms, and from 300 to 1350 ms.
  assert.deepEqual(r.causes[0].change, { control: "duration", from: 1050, to: 700, unit: "ms" });
});

test("timeline: small shifts that add up are still told", async () => {
  const r = await run({ a: 0, b: 115, c: 230 }, { relations: [...chain(["a", "b", "c"]), { id: "whole", from: "a", to: "c", toleranceMs: 20 }] }, {}, { a: 0, b: 100, c: 200 });
  assert.deepEqual(verdicts(r), { "relation-r1": "pass", "relation-r2": "pass", "relation-whole": "fail" });
  assert.equal(r.causes.length, 1);
  assert.match(r.causes[0].what, /^c comes 30 ms late/);
});

test("timeline: the frames around the first miss are shown with their own times", async () => {
  const s = await sceneDir();
  const frames: { t: number; image: string }[] = [];
  for (let i = 0; i < 8; i++) {
    await s.put(`f/${i}.png`, await draw(40, 30, (x) => (x < i * 5 ? [200, 30, 90, 255] : [20, 20, 40, 255])));
    frames.push({ t: i * 50, image: `f/${i}.png` });
  }
  const spec = (cur: object[]) => timelineSchema.parse({ version: 1, op: "timeline", reference: side({ a: 0, b: 100 }, { frames }), current: side({ a: 0, b: 200 }, { frames: cur }), relations: [{ id: "x", from: "a", to: "b", toleranceMs: 20 }] });
  const r = await inspectTimeline(s.ctx, spec(frames));
  assert.deepEqual(r.films![0].frames.map((f) => f.label), ["Before: reference 50 ms, now 50 ms", "b in the reference: reference 100 ms, now 100 ms", "b now: reference 200 ms, now 200 ms", "After: reference 250 ms, now 250 ms"]);
  for (const id of [...r.evidence, ...r.films![0].frames.map((f) => f.evidence)]) {
    assert.match(id, /^scene-timeline-/);
    assert.equal((await readFile(join(s.ctx.outDir, "evidence", `${id}.png`))).subarray(1, 4).toString(), "PNG");
  }
  const broken = await inspectTimeline(s.ctx, spec(frames.map((f) => ({ ...f, image: "gone.png" }))));
  assert.equal(broken.verdict, "fail");
  assert.match(broken.notes.join(" "), /could not be shown/);
});

/** "a>b c>d" as relations. */
const rel = (list: string, toleranceMs = 20) => list.split(" ").map((p, i) => ({ id: `r${i + 1}`, from: p.split(">")[0], to: p.split(">")[1], toleranceMs }));
const said = (r: { causes: { what: string }[] }) => r.causes.map((c) => c.what);

test("timeline: what follows a late moment is no second mistake, though a moment that is right lies between them", async () => {
  const [ref, cur] = [{ foot: 200, contact: 400, hand: 420, spark: 450 }, { foot: 200, contact: 480, hand: 420, spark: 530 }];
  const absolute = { toleranceMs: 20 };
  for (const spec of [{ relations: rel("foot>contact contact>spark foot>hand foot>spark") }, { relations: rel("foot>contact contact>spark foot>hand"), absolute }, { relations: rel("foot>hand foot>contact foot>spark") }]) {
    const r = await run(cur, spec, {}, ref);
    assert.deepEqual(said(r), ["contact comes 80 ms late, and spark with it."]);
    assert.equal(r.causes[0].basis, "likely");
    assert.deepEqual(r.causes[0].change, { control: "contact after foot", from: 280, to: 200, unit: "ms" });
    assert.match(r.headline, /^foot and hand keep their timing\./);
  }
  // No rule says that the spark follows the contact, so that is only another reading.
  const loose = await run(cur, { relations: [], absolute }, {}, ref);
  assert.deepEqual(said(loose), ["contact comes 80 ms late.", "spark comes 80 ms late."]);
  assert.deepEqual([loose.causes[1].basis, loose.causes[1].or], ["likely", ["It follows contact, which is off by the same amount."]]);
  // The same without a clock: foot and hand may as well both be early.
  const open = (await go(side(ref, { clock: null }), side(cur, { clock: null }), { relations: rel("foot>contact contact>spark foot>hand foot>spark") })).r;
  assert.match(open.causes[0].what, /^contact comes 80 ms late/);
  assert.equal(open.causes[0].or![0], "foot itself comes 80 ms early (with hand), and the rest is right.");
});

test("timeline: moments that no rule ties together are read apart", async () => {
  // The second shot starts 500 ms later. Inside it only z is late: 3460 - 3100 = 360 instead of 300.
  const [ref, cur] = [{ a: 0, b: 300, c: 400, x: 3000, y: 3100, z: 3400 }, { a: 0, b: 300, c: 460, x: 3500, y: 3600, z: 3960 }];
  const { r } = await go(side(ref, { clock: null }), side(cur, { clock: null }), { relations: rel("a>b b>c x>y y>z") });
  assert.deepEqual(said(r), ["c comes 60 ms late.", "z comes 60 ms late."]);
  assert.deepEqual(r.causes[1].change, { control: "z after y", from: 360, to: 300, unit: "ms" });
  assert.match(r.headline, /^a and b keep their timing\./);
  // Two pairs lie on a line of 1.5 times the length, but nothing was declared between them.
  const pairs = await run({ a: 0, b: 160, c: 1500, d: 1660 }, { relations: rel("a>b c>d") }, {}, { a: 0, b: 100, c: 1000, d: 1100 });
  assert.deepEqual(said(pairs), ["b comes 60 ms late.", "d comes 60 ms late."]);
  assert.match(pairs.notes.join(" "), /the part with c runs 500 ms late/);
});

test("timeline: a moment is held against the rule in question, not against a stricter one", async () => {
  // 60 ms on the clock are allowed, so only the 40 ms between c and d are wrong.
  const r = await run({ a: 60, b: 160, c: 260, d: 400 }, { relations: rel("a>b b>c c>d"), absolute: { toleranceMs: 120 } }, {}, { a: 0, b: 100, c: 200, d: 300 });
  assert.deepEqual(verdicts(r), { "relation-r1": "pass", "relation-r2": "pass", "relation-r3": "fail", clock: "pass" });
  assert.deepEqual(said(r), ["d comes 40 ms late."]);
  assert.match(r.causes[0].because, /run 60 ms late on the shared clock/);
  // b may be 20 ms late after a, but c follows it after 10 ms: 18 ms are enough to pass it.
  const swap = await run({ a: 0, b: 118, c: 110 }, { relations: rel("a>b a>c"), order: ["a", "b", "c"] }, {}, { a: 0, b: 100, c: 110 });
  assert.deepEqual(said(swap), ["b comes 18 ms late."]);
});

test("timeline: a coarse time does not split one delay, and its range is told", async () => {
  // 100 +- 25 holds the 80 of the moment after it.
  const r = await run({ foot: 0, contact: [500, 25], settle: 980 }, { relations: rel("foot>contact contact>settle"), absolute: { toleranceMs: 5 } }, {}, { foot: 0, contact: 400, settle: 900 });
  assert.deepEqual(said(r), ["contact comes 100 ms late, known to 25 ms, and everything after it follows."]);
  assert.equal(r.causes[0].basis, "likely");
  // b is 40 +- 60 ms off: neither right nor wrong, so it is not among those that fit.
  const open = await run({ a: 0, b: [140, 60], c: 200, d: 400 }, { relations: rel("a>b b>c c>d") }, {}, { a: 0, b: 100, c: 200, d: 300 });
  assert.equal(open.causes[0].because, "a and c fit with each other.");
});

test("timeline: another speed is named when it fits, and a late start beside it", async () => {
  const three = await run({ a: 0, b: 400, c: 1000 }, { relations: rel("a>b b>c") }, {}, { a: 0, b: 200, c: 500 });
  assert.deepEqual(said(three), ["b comes 200 ms late.", "c comes 500 ms late."]);
  for (const c of three.causes) assert.deepEqual([c.basis, c.or], ["likely", ["The whole sequence plays slower: it takes 2 times as long as the reference."]]);
  // 500 + 1.5 * (0, 200, 500, 900): the last one is 1850 - 900 = 950 ms late.
  const late = await run({ a: 500, b: 800, c: 1250, d: 1850 }, { relations: rel("a>b b>c c>d"), absolute: { toleranceMs: 20 } }, {}, { a: 0, b: 200, c: 500, d: 900 });
  assert.deepEqual(said(late), ["The sequence starts 500 ms late.", "The whole sequence plays slower: it takes 1.5 times as long as the reference."]);
  assert.match(late.causes[1].because, /from 500 ms late to 950 ms late/);
  // Played slower from 0 ms on, the first moment at 200 comes at 300 without any late start.
  const slow = await run(Object.fromEntries(Object.entries(RUN).map(([k, v]) => [k, v * 1.5])), { absolute: { toleranceMs: 20 } });
  assert.equal(slow.causes.length, 1);
});

test("timeline: without a clock the other readings are complete", async () => {
  const { r } = await go(side({ a: 0, b: 100, c: 200 }, { clock: null }), side({ a: 0, b: 160, c: 300 }, { clock: null }), { relations: rel("a>b b>c") });
  assert.deepEqual(said(r), ["b comes 60 ms late.", "c comes 100 ms late."]);
  assert.equal(r.causes[0].basis, "possible");
  // Held against b: a is 60 early, and c is 300 - 160 = 140 instead of 100 after it.
  assert.equal(r.causes[0].or![0], "a comes 60 ms early and c comes 40 ms late, and the rest is right.");
});

test("timeline: a certain change of places shows through a coarse moment between the two", async () => {
  // The hand lies between 20 and 140 ms. The spark at 60 still comes before the foot at 100.
  const r = await run({ foot: 100, hand: [80, 60], spark: 60 }, { relations: [], order: ["foot", "hand", "spark"] }, {}, { foot: 0, hand: 50, spark: 100 });
  assert.equal(r.verdict, "fail");
  assert.match(r.checks[0].detail, /^spark comes 40 ms before foot/);
  assert.equal(r.causes.length, 1);
  assert.notEqual(r.causes[0].basis, "measured", "the clock has both at another time than the reference");
});

test("timeline: a picture from another moment is not shown as this one, and left out moments are told", async () => {
  const s = await sceneDir();
  await s.put("f.png", await draw(40, 30, () => [90, 90, 90, 255]));
  const frames = Array.from({ length: 13 }, (_, i) => ({ t: i * 50, image: "f.png" }));
  // Without the frames from 100 to 400 ms the next one is 450, 350 ms after the contact in the reference.
  const r = await inspectTimeline(s.ctx, timelineSchema.parse({ version: 1, op: "timeline", reference: side({ a: 0, b: 100 }, { frames }), current: side({ a: 0, b: 200 }, { frames: frames.filter((f) => f.t < 100 || f.t > 400) }), relations: rel("a>b") }));
  assert.deepEqual(r.films![0].frames.slice(0, 3).map((f) => f.label), ["Before: reference 50 ms, now 50 ms", "b in the reference: reference 100 ms, now no frame", "b now: reference 200 ms, now no frame"]);
  assert.match(r.notes.join(" "), /The current side has no frame at 100 ms and 200 ms, where b is compared/);
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`e${i}`, i * 100]));
  const long = await run({ ...many, e35: 3560 }, { relations: chain(Object.keys(many)) }, {}, many);
  assert.deepEqual(said(long), ["e35 comes 60 ms late."]);
  assert.match(long.notes.join(" "), /leaves out 16 of 40 moments/);
});

test("timeline: moments marked by hand count, and contradictions are refused", async () => {
  const { r } = await go(side({ a: 0 }), side({ a: 0 }), { events: { reference: [{ id: "b", t: 50 }], current: [{ id: "b", t: 55 }] }, relations: chain(["a", "b"]) });
  assert.equal(r.verdict, "pass");
  await assert.rejects(go(side({ a: 0 }), side({ a: 0 }), { events: { reference: [{ id: "a", t: 50 }] }, relations: chain(["a", "b"]) }), /two times for the event "a"/);
  await assert.rejects(run(RUN, { relations: [] }), /Say what has to hold/);
  await assert.rejects(run(RUN, { relations: [{ id: "x", from: "foot-plant", to: "foot-plant", toleranceMs: 1 }] }), /to itself/);
  await assert.rejects(run(RUN, { relations: [CHAIN[0], CHAIN[0]] }), /Two relations/);
  await assert.rejects(run(RUN, { order: ["foot-plant", "foot-plant"] }), /twice/);
  assert.equal(timelineSchema.safeParse({ version: 1, op: "timeline", reference: side(RUN), current: side(RUN), relations: [{ id: "x", from: "<b>", to: "a", toleranceMs: 1 }] }).success, false);
  assert.equal(timelineSchema.safeParse({ version: 1, op: "timeline", reference: side({ a: NaN }), current: side(RUN), relations: CHAIN }).success, false);
  assert.equal(timelineSchema.safeParse({ version: 1, op: "timeline", reference: side(RUN), current: side(RUN), relations: CHAIN, extra: 1 }).success, false);
});
