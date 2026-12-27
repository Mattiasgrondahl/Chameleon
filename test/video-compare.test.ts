// Two clips whose differences are known: every one is named with its size, and none is made up.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { SceneOutcome } from "../src/scene/common.js";
import { compareClips, compareSchema } from "../src/video/compare.js";
import { FAMILIES } from "../src/video/easing.js";
import { judgeTry } from "../src/video/loop.js";
import { Clock, type VideoSource } from "../src/video/open.js";
import { coursesOf, ghost, lineUp, reelOf } from "../src/video/pictures.js";
import { inBox, noise, painted, rate, type Paint } from "./video-fixtures.js";

let dir: string;
let n = 0;
before(async () => void (dir = await mkdtemp(join(tmpdir(), "di-video-compare-"))));
after(() => rm(dir, { recursive: true, force: true }));

const table = Array.from({ length: 60 * 60 }, (_, i) => 35 + 40 * noise(i % 60, Math.floor(i / 60), 1));
const back = (x: number, y: number) => { const v = table[(Math.floor(y / 12) % 60) * 60 + (Math.floor(x / 12) % 60)]; return [v, v, v + 15] as const; };
interface Way { start?: number; ms?: number; from?: number; far?: number; ease?: string; y?: number; dy?: number; color?: readonly [number, number, number]; flash?: number }
const paintOf = (w: Way): Paint => {
  const f = FAMILIES.find((q) => q.id === (w.ease ?? "quad-out"))!.f;
  const at = (t: number) => f(Math.min(1, Math.max(0, (t - (w.start ?? 300)) / (w.ms ?? 600))));
  return (x, y, t) => (w.flash !== undefined && t >= w.flash && t < w.flash + 90 ? [250, 250, 250] : inBox(x, y, (w.from ?? 40) + (w.far ?? 180) * at(t), (w.y ?? 75) + (w.dy ?? 0) * at(t), 26) ? (w.color ?? [235, 80, 50]) : back(x, y));
};
async function compare(a: Way, b: Way, more: Record<string, unknown> = {}, o: { fps?: number; width?: number; height?: number; out?: string } = {}): Promise<SceneOutcome> {
  const spec = compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" }, ...more });
  const src = (w: Way, name: string, fps: number, size: { width: number; height: number }) => ({ ...painted(rate(fps, 1600), size.width === 320 ? paintOf(w) : (x, y, t) => paintOf(w)((x * 320) / size.width, (y * 180) / size.height, t), { ...size, name }), sha: name.padEnd(64, String(n++)) });
  const ref = { ...src(a, "a", 60, { width: 320, height: 180 }), sha: "a".repeat(64) };
  return compareClips({ outDir: o.out ?? join(dir, `out-${n}`) }, ref, src(b, "b", o.fps ?? 60, { width: o.width ?? 320, height: o.height ?? 180 }), spec, new Clock(100));
}
const failed = (r: SceneOutcome) => r.checks.filter((c) => c.verdict === "fail").map((c) => c.id);

test("the same clip matches, also at another size and frame rate, and a later start is told but not blamed", async () => {
  const same = await compare({}, {});
  assert.equal(same.verdict, "pass", JSON.stringify(same.checks.filter((c) => c.verdict !== "pass")));
  const big = await compare({}, { start: 420 }, {}, { fps: 30, width: 480, height: 270 });
  assert.deepEqual(failed(big), [], JSON.stringify(big.checks));
  assert.match(big.notes.join(" "), /first change comes 1[0-4]\d ms later/);
  assert.match(big.notes.join(" "), /320x180 and 480x270/);
  assert.ok(Math.abs((big.data.offsetMs as number) - 120) <= 34);
});

test("too slow, and only that", async () => {
  const r = await compare({}, { ms: 800 });
  assert.deepEqual(failed(r), ["mover-duration"]);
  const c = r.causes[0].change!;
  assert.ok(Math.abs(c.from - 800) < 60 && Math.abs(c.to - 600) < 60, JSON.stringify(c));
});

test("another easing at the same length, and only that", async () => {
  const r = await compare({ ease: "sine-in-out" }, { ease: "linear" });
  assert.deepEqual(failed(r), ["mover-speed"], JSON.stringify(r.checks));
  assert.match(r.causes[0].what, /another easing/);
  assert.match(r.causes[0].because, /The reference fits [^.]*in-out/);
});

test("too far, another direction, another place", async () => {
  assert.ok(failed(await compare({}, { far: 210 })).includes("mover-distance"));
  const turned = failed(await compare({}, { dy: 60 }));
  assert.ok(turned.includes("mover-direction"), turned.join());
  assert.deepEqual(failed(await compare({}, { y: 115 })), ["mover-place"]);
});

test("a missing flash and a late flash", async () => {
  const gone = await compare({ flash: 1100 }, {});
  assert.ok(failed(gone).includes("flash-1"), JSON.stringify(gone.checks));
  assert.ok(gone.causes.some((c) => /flash is missing/.test(c.what)));
  const late = await compare({ flash: 1100 }, { flash: 1250 });
  assert.match(late.checks.find((c) => c.id === "flash-1")!.detail, /1[45]\d ms too late/);
});

test("with align start the later start counts, and with stretch the true lengths are still told", async () => {
  assert.ok(failed(await compare({}, { start: 450 }, { align: "start" })).includes("mover-start"));
  const s = await compare({}, { ms: 900 }, { align: "stretch" });
  assert.ok(!failed(s).includes("mover-duration"), JSON.stringify(s.checks));
  assert.match(s.notes.join(" "), /In truth the current one takes \d+ ms and the reference \d+ ms/);
});

test("an effect: size, length and tint", async () => {
  const ring = (big: number, long: number, c: readonly [number, number, number]): Paint => (x, y, t) => { const s = (t - 300) / long; return s >= 0 && s < 1 && Math.abs(Math.hypot(x - 160, y - 90) - (8 + big * s)) < 4 ? c : back(x, y); };
  const go = (p: Paint, q: Paint) => compareClips({ outDir: join(dir, `fx-${n++}`) }, painted(rate(60, 1200), p), painted(rate(60, 1200), q), compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" }, effects: {}, loop: false }), new Clock(100));
  assert.deepEqual(failed(await go(ring(60, 500, [80, 200, 255]), ring(60, 500, [80, 200, 255]))), []);
  const r = await go(ring(60, 500, [80, 200, 255]), ring(40, 700, [255, 90, 60]));
  for (const id of ["effect-1-duration", "effect-1-size", "effect-1-colour"]) assert.ok(failed(r).includes(id), `${id}: ${JSON.stringify(r.checks)}`);
});

test("nothing that moves: no verdict, and it says what is missing", async () => {
  const still = () => painted(rate(30, 800), back);
  const r = await compareClips({ outDir: join(dir, "still") }, still(), still(), compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" } }), new Clock(100));
  assert.ok(r.missing.length >= 1);
  assert.notEqual((r.data.loop as { trend: string }).trend, "improved");
});

test("tries: closer is improved, the same is stalled, and done is matched", async () => {
  const out = join(dir, "tries");
  const trend = async (w: Way) => ((await compare({}, w, {}, { out })).data.loop as { trend: string; run: number; stop?: string });
  assert.equal((await trend({ ms: 1000 })).trend, "first-run");
  assert.equal((await trend({ ms: 800 })).trend, "improved");
  assert.equal((await trend({ ms: 1000 })).trend, "regressed");
  assert.equal((await trend({ ms: 1000 })).trend, "stalled");
  const done = await trend({});
  assert.equal(done.trend, "matched");
  assert.equal(done.run, 5);
  assert.ok(done.stop);
});

test("tries: something no longer seen is never an improvement", () => {
  const was = { sha: "1", verdict: "fail" as const, marks: { a: 4, b: 3 }, trend: "first-run" as const };
  assert.equal(judgeTry([was], { sha: "2", verdict: "fail", marks: { a: 1, b: null } }).trend, "insufficient-evidence");
  assert.equal(judgeTry([was], { sha: "2", verdict: "unknown", marks: { a: null, b: null } }).trend, "insufficient-evidence");
  assert.equal(judgeTry([was], { sha: "2", verdict: "fail", marks: { a: 1, b: 9 } }).trend, "mixed");
  assert.match(judgeTry([was], { sha: "1", verdict: "fail", marks: { a: 4, b: 3 } }).stop!, /same recording/);
});

// A second thing beside the first: `b` tells what differs in the current clip.
async function two(a: Paint, b: Paint, things: string[], ms = 1900): Promise<SceneOutcome> {
  const boxes: Record<string, object> = { red: { x: 40, y: 30, width: 26, height: 26 }, green: { x: 40, y: 120, width: 26, height: 26 } };
  const spec = compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" }, ...(things.length ? { things: things.map((id) => ({ id, reference: { box: boxes[id], at: 0 }, current: { box: boxes[id], at: 0 } })) } : {}) });
  return compareClips({ outDir: join(dir, `two-${n++}`) }, { ...painted(rate(30, ms), a, { name: "a" }), sha: "a".repeat(64) }, { ...painted(rate(30, ms), b, { name: "b" }), sha: "b".repeat(64) }, spec, new Clock(100));
}
const slide = (t: number, from: number, ms = 600) => 180 * Math.min(1, Math.max(0, (t - from) / ms));

test("a second thing that starts late, or a change before the first movement that comes late, is not passed over", async () => {
  const pair = (green: number): Paint => (x, y, t) => (inBox(x, y, 40 + slide(t, 300), 30, 26) ? [235, 80, 50] : inBox(x, y, 40 + slide(t, green), 120, 26) ? [60, 210, 90] : back(x, y));
  assert.deepEqual(failed(await two(pair(300), pair(800), ["red", "green"])), ["green-start"]);
  const patch = (at: number): Paint => (x, y, t) => (t >= at && inBox(x, y, 250, 110, 40) ? [240, 240, 240] : inBox(x, y, 40 + slide(t, 1100), 30, 26) ? [235, 80, 50] : back(x, y));
  assert.deepEqual(failed(await two(patch(300), patch(650), ["red"])), ["sudden-change-1"]);
});

test("equally bright is not the same: two different still pictures do not match", async () => {
  const still = (left: number, color: readonly [number, number, number]): Paint => (x, y) => (inBox(x, y, left, 70, 60) ? color : [40, 40, 40]);
  const r = await two(still(30, [200, 40, 40]), still(220, [40, 122, 40]), [], 600);
  assert.equal(r.verdict, "unknown", JSON.stringify(r.checks));
  assert.match(r.headline, /Only the brightness/);
});

test("a try with a new fault got worse, and one without the old fault got better", () => {
  const at = (marks: Record<string, number | null>, sha = "1") => ({ sha, verdict: "fail" as const, marks });
  assert.equal(judgeTry([{ ...at({ "a-distance": 3 }), trend: "first-run" }], at({ "a-distance": 0.5, "extra-cut-1": 10 }, "2")).trend, "mixed");
  assert.equal(judgeTry([{ ...at({ "a-distance": 2, "extra-cut-1": 10 }), trend: "first-run" }], at({ "a-distance": 2 }, "2")).trend, "improved");
  // Where a part was not looked at, a fault that is no longer told may still be there.
  assert.equal(judgeTry([{ ...at({ "a-distance": 2, "extra-cut-1": 10 }), trend: "first-run" }], at({ "a-distance": 2, range: null }, "2")).trend, "insufficient-evidence");
});

// Pages rather than boxes: what stands on them, how it looks and how it changes.
const step = (id: string, start: number, ms: number) => (t: number) => FAMILIES.find((f) => f.id === id)!.f(Math.min(1, Math.max(0, (t - start) / ms)));
async function pages(a: Paint, b: Paint, more: Record<string, unknown> = {}, o: { fps?: number; ms?: number; out?: string } = {}): Promise<SceneOutcome> {
  const spec = compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" }, ...more });
  const ms = o.ms ?? 1400;
  return compareClips({ outDir: o.out ?? join(dir, `pages-${n++}`) }, { ...painted(rate(60, ms), a, { name: "a" }), sha: "a".repeat(64) }, { ...painted(rate(o.fps ?? 30, ms), b, { name: "b" }), sha: String(n++).padEnd(64, "b") }, spec, new Clock(100));
}
const unsure = (r: SceneOutcome) => r.checks.filter((c) => c.verdict === "unknown").map((c) => c.id);

test("the same movement of a thing in another colour does not match", async () => {
  const r = await compare({}, { color: [70, 150, 240] });
  assert.deepEqual(failed(r), ["mover-colour"], JSON.stringify(r.checks));
  assert.match(r.causes[0].what, /another colour/);
});

test("the same movement on another page: the movement fits, and that the look does not is said", async () => {
  const card = step("quad-out", 300, 600);
  const page = (head: readonly [number, number, number]): Paint => (x, y, t) => (inBox(x, y, 30 + 200 * card(t), 90, 40) ? [235, 80, 50] : y < 50 ? head : [240, 240, 245]);
  const r = await pages(page([40, 60, 160]), page([30, 150, 80]));
  assert.deepEqual(failed(r), [], JSON.stringify(r.checks));
  assert.deepEqual(unsure(r), ["picture"]);
  assert.equal(r.verdict, "unknown");
  assert.match(r.headline, /look does not/);
  assert.notEqual((r.data.loop as { trend: string }).trend, "matched");
});

test("a squash that only the reference has is named as a size, and the fall before it is not blamed", async () => {
  const fall = step("quad-in", 300, 400);
  const paint = (by: number): Paint => (x, y, t) => {
    const k = t > 700 && t < 960 ? by * Math.sin((Math.PI * (t - 700)) / 260) : 0;
    const [w, h] = [50 * (1 + k * 0.6), 50 * (1 - k)];
    return inBox(x, y, 160 - w / 2, 20 + 100 * fall(t) + 50 - h, w, h) ? [235, 80, 50] : [235, 238, 242];
  };
  const r = await pages(paint(0.35), paint(0), {}, { fps: 60 });
  assert.ok(failed(r).includes("mover-size"), JSON.stringify(r.checks));
  assert.ok(!failed(r).some((id) => /duration|speed|distance/.test(id)), JSON.stringify(failed(r)));
  assert.match(r.causes.map((c) => c.what).join(), /size/);
});

test("a fade has nothing to follow: the same one matches, a longer one takes too long", async () => {
  const paint = (ms: number): Paint => (x, y, t) => { const k = step("css-ease", 300, ms)(t); const v = inBox(x, y, 60, 40, 200, 100) ? 240 - 190 * k : 240; return [v, v, v]; };
  const same = await pages(paint(300), paint(300));
  assert.equal(same.verdict, "pass", JSON.stringify(same.checks));
  const long = await pages(paint(300), paint(600));
  assert.ok(failed(long).includes("change-duration"), JSON.stringify(long.checks));
  const c = long.causes.find((x) => x.change?.control === "duration")!.change!;
  // The first and the last few percent of such a curve cannot be seen.
  assert.ok(c.from > 440 && c.from <= 634 && c.to > 210 && c.to <= 334 && Math.abs(c.from / c.to - 2) < 0.4, JSON.stringify(c));
});

test("what slides in from outside matches itself, and its length and way are not made up when it differs", async () => {
  const paint = (ms: number): Paint => (x, y, t) => (inBox(x, y, -60 + 200 * step("quad-out", 300, ms)(t), 60, 50) ? [235, 80, 50] : [235, 238, 242]);
  const same = await pages(paint(500), paint(500));
  assert.equal(same.verdict, "pass", JSON.stringify(same.checks));
  const slow = await pages(paint(500), paint(800));
  assert.notEqual(slow.verdict, "pass");
  assert.ok(!slow.checks.some((c) => /^mover(-1)?-(duration|distance|speed)$/.test(c.id)), JSON.stringify(slow.checks));
});

test("jumps in steps match themselves at another frame rate", async () => {
  const paint: Paint = (x, y, t) => (inBox(x, y, 30 + 40 * Math.min(5, Math.max(0, Math.floor((t - 200) / 100))), 70, 36) ? [235, 80, 50] : [235, 238, 242]);
  const r = await pages(paint, paint);
  assert.equal(r.verdict, "pass", JSON.stringify(r.checks));
});

test("the difference picture gives a px to the clip whose thing it is, on light and on dark ground", () => {
  const at = (thing: number, ground: number, x0: number) => { const data = new Uint8Array(40 * 10 * 4).fill(255); for (let i = 0; i < 400; i++) data.fill(i % 40 >= x0 && i % 40 < x0 + 8 ? thing : ground, i * 4, i * 4 + 3); return { t: 0, width: 40, height: 10, data }; };
  for (const [thing, ground] of [[40, 230], [230, 40]]) {
    const p = ghost(at(thing, ground, 4), at(thing, ground, 26), at(ground, ground, 0));
    const px = (x: number) => [...p.data.subarray((5 * 40 + x) * 4, (5 * 40 + x) * 4 + 3)];
    assert.ok(px(7)[2] > px(7)[0] + 80, `only in the reference is blue: ${px(7)}`);
    assert.ok(px(29)[0] > px(29)[2] + 80, `only in the current one is orange: ${px(29)}`);
  }
});

test("five moments are shown, and none of them twice", async () => {
  const r = await compare({}, { far: 230 });
  const labels = r.films![0].frames.map((f) => f.label);
  assert.equal(labels.length, 5);
  assert.equal(new Set(labels.map((l) => l.replace(" (differs most)", ""))).size, 5, labels.join("; "));
});

test("tries: a movement that was missing and is there now keeps the names of the other one", async () => {
  const out = join(dir, "names");
  const there: Paint = (x, y, t) => (inBox(x, y, 40 + 150 * (step("quad-out", 200, 300)(t) - step("quad-out", 900, 300)(t)), 70, 30) ? [235, 80, 50] : [235, 238, 242]);
  const go = (once: boolean, ms: number): Paint => (x, y, t) => (inBox(x, y, 40 + 150 * (step("quad-out", 200, ms)(t) - (once ? 0 : step("quad-out", 900, ms)(t))), 70, 30) ? [235, 80, 50] : [235, 238, 242]);
  await pages(there, go(true, 600), {}, { out, fps: 60, ms: 1700 });
  const { trend, lost } = (await pages(there, go(false, 450), {}, { out, fps: 60, ms: 1700 })).data.loop as { trend: string; lost: string[] };
  assert.equal(trend, "improved", JSON.stringify(lost));
});

test("each clip is asked for one thing at a time: a player in a browser can only be at one moment", async () => {
  let [busy, most, asked] = [0, 0, 0];
  const single = (src: VideoSource): VideoSource => {
    let now = 0;
    const count = async function* (list: ReturnType<VideoSource["grab"]>) {
      for (;;) {
        busy = ++now; most = Math.max(most, busy); asked++;
        await new Promise((ok) => setImmediate(ok));
        const p = await list.next();
        now--;
        if (p.done) return;
        yield p.value;
      }
    };
    return { ...src, grab: (t, o) => count(src.grab(t, o)), every: (a, b, m, o) => count(src.every(a, b, m, o)) };
  };
  const clip = (name: string) => single({ ...painted(rate(30, 1200), paintOf({ ms: 400 }), { width: 320, height: 180, name }), sha: name.repeat(64) });
  const r = await compareClips({ outDir: join(dir, "single") }, clip("a"), clip("b"), compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" } }), new Clock(100));
  assert.equal(r.verdict, "pass");
  assert.ok(asked > 50);
  assert.equal(most, 1);
});

test("thin letters that one file shows sharp and the other softly are the same picture, a thing 4 px further is not", async () => {
  const line = (x: number, y: number) => y > 20 && y < 100 && x > 20 && x < 200 && y % 12 < 7;
  const page = (soft: boolean, far: number): Paint => (x, y, t) => {
    const at = 40 + far * Math.min(1, Math.max(0, (t - 200) / 300));
    if (inBox(x, y, at, 108, 22)) return [200, 60, 40];
    const v = !line(x, y) ? 240 : soft ? 190 : Math.floor(x) % 4 < 2 ? 140 : 240;
    return [v, v, v];
  };
  const reel = async (p: Paint) => { const s = painted(rate(30, 700), p, { width: 240, height: 135 }); return reelOf(s, { from: 0, to: s.durationMs }, 100); };
  const sharp = await reel(page(false, 100));
  assert.equal(Math.max(...lineUp(sharp, await reel(page(true, 100)), 0, 20).map((l) => l.off)), 0);
  assert.ok(Math.max(...lineUp(sharp, await reel(page(false, 104)), 0, 20).map((l) => l.off)) > 20);
});

// Real differences that once passed, and the same animation that once did not.
const clip = (name: string, paint: Paint, o: { width?: number; height?: number; fps?: number; ms?: number } = {}) => ({ ...painted(rate(o.fps ?? 30, o.ms ?? 1400), paint, { width: o.width ?? 320, height: o.height ?? 180, name }), sha: String(n++).padEnd(64, name) });
const against = (a: VideoSource, b: VideoSource, more: Record<string, unknown> = {}) => compareClips({ outDir: join(dir, `against-${n++}`) }, a, b, compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" }, loop: false, ...more }), new Clock(200));
const mix = (a: readonly number[], b: readonly number[], k: number) => [0, 1, 2].map((i) => a[i] + k * (b[i] - a[i])) as [number, number, number];

test("two things that move together: twice as fast is no match, and the tolerance is that of the frames", async () => {
  const cards = (ms: number): Paint => (x, y, t) => {
    const k = step("quad-out", 300, ms)(t);
    const page = [240, 236, 226] as const;
    return inBox(x, y - 16 * (1 - k), 50, 52, 96, 72) ? mix(page, [39, 80, 107], k) : inBox(x, y - 16 * (1 - k), 172, 52, 96, 72) ? mix(page, [179, 84, 60], k) : page;
  };
  assert.equal((await pages(cards(300), cards(300))).verdict, "pass");
  for (const ms of [150, 480]) {
    const r = await pages(cards(300), cards(ms));
    assert.equal(r.verdict, "fail", `${ms}: ${JSON.stringify(r.checks)}`);
    assert.ok((r.data.toleranceMs as number) <= 50, String(r.data.toleranceMs));
  }
});

test("a small thing beside a large one that moves: missing, another colour or bigger is seen", async () => {
  const page = (badge: readonly [number, number, number] | undefined, size = 10): Paint => (x, y, t) => {
    const s = size * step("back-out", 200, 300)(t);
    if (badge && Math.abs(x - 470) < s / 2 && Math.abs(y - 22) < s / 2) return badge;
    return inBox(x, y, 40 + 200 * step("quad-out", 300, 500)(t), 100, 200, 100) ? [75, 108, 183] : [255, 255, 255];
  };
  const o = { width: 640, height: 360, ms: 1100 };
  const red = [224, 45, 60] as const;
  const same = await against(clip("a", page(red), o), clip("b", page(red), { ...o, fps: 60 }));
  assert.equal(same.verdict, "pass", JSON.stringify(same.checks));
  assert.match(same.headline, /A difference under about \d+ px would not be seen/);
  for (const [name, other] of [["missing", page(undefined)], ["another colour", page([31, 157, 85])], ["bigger", page(red, 18)]] as const) {
    const r = await against(clip("a", page(red), o), clip("b", other, o));
    assert.equal(r.verdict, "fail", `${name}: ${JSON.stringify(r.checks)}`);
    assert.match(r.checks.find((c) => c.id === "picture")!.detail, /a spot of about \d+x\d+ px at \(4\d\d, \d+\)/, name);
  }
});

test("a small thing alone that has another colour is not a page that looks different", async () => {
  const dot = (c: readonly [number, number, number], far = 200): Paint => (x, y, t) => (inBox(x, y, 100 + far * step("quad-in-out", 300, 600)(t), 170, 7) ? c : [232, 239, 228]);
  const o = { width: 640, height: 360 };
  for (const [name, other] of [["colour", dot([31, 58, 209])], ["way", dot([209, 31, 58], 230)]] as const) {
    const r = await against(clip("a", dot([209, 31, 58]), o), clip("b", other, o));
    assert.equal(r.verdict, "fail", `${name}: ${JSON.stringify(r.checks)}`);
    assert.ok(!r.causes.some((c) => /too small|too large/.test(c.what)), JSON.stringify(r.causes));
  }
});

test("a dark card on a dark page: a wider one is another picture", async () => {
  const card = (w: number): Paint => (x, y, t) => (inBox(x, y, 40 + 100 * step("quad-in-out", 300, 600)(t), 60, w, 50) ? [35, 38, 47] : [20, 22, 28]);
  assert.equal((await pages(card(86), card(86))).verdict, "pass");
  const r = await pages(card(86), card(110));
  assert.equal(r.verdict, "fail", JSON.stringify(r.checks));
});

test("a swing past the end belongs to the change: a lower pillar is not said to be faster", async () => {
  const pillar = (tall: number, ms = 700): Paint => (x, y, t) => (x >= 140 && x < 180 && y < 160 && y >= 160 - tall * step("back-out", 300, ms)(t) ? [150, 120, 90] : [220, 226, 232]);
  const reel = async (p: Paint) => { const s = clip("p", p, { fps: 60 }); return reelOf(s, { from: 0, to: s.durationMs }, 200); };
  const [one, two] = coursesOf([await reel(pillar(110)), await reel(pillar(84))], 14);
  for (const c of [one!, two!]) assert.ok(c.endMs - c.startMs > 520 && c.endMs - c.startMs <= 720, JSON.stringify([one, two]));
  const low = await pages(pillar(110), pillar(84));
  assert.equal(low.verdict, "fail");
  assert.ok(!low.causes.some((c) => /too fast|too slow/.test(c.what)), JSON.stringify(low.causes));
});

test("the same recording in a size that is rounded to even px fits", async () => {
  const tile: Paint = (x, y, t) => {
    const [k, l] = [step("quad-in-out", 200, 400)(t), step("quad-in-out", 800, 300)(t)];
    return inBox(x, y, 48 + 112 * k, 36 + 64 * l, 36, 28) ? [75, 46, 131] : [233, 228, 242];
  };
  // 320x180 and 240x134, as an encoder makes it of 240x135.
  const r = await against(clip("a", tile), clip("b", (x, y, t) => tile((x * 320) / 240, (y * 180) / 134, t), { width: 240, height: 134 }));
  assert.equal(r.verdict, "pass", JSON.stringify(r.checks));
});

test("a strong colour that two files give a little differently is one colour, the same step between two greys is not", async () => {
  const page = (c: readonly [number, number, number]): Paint => (x, y, t) => (inBox(x, y, 40 + 160 * step("quad-out", 300, 600)(t), 60, 50) ? c : [235, 238, 242]);
  const red = await pages(page([209, 31, 58]), page([222, 51, 59]));
  assert.equal(red.verdict, "pass", JSON.stringify(red.checks));
  assert.notEqual((await pages(page([90, 90, 90]), page([116, 116, 116]))).verdict, "pass");
});

test("a hop with a crouch before it: another colour is the only thing that is blamed", async () => {
  const hop = (c: readonly [number, number, number], early: number): Paint => (x, y, t) => {
    const crouch = Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 250 + early) / 200))));
    const land = Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 950) / 200))));
    const k = Math.min(1, Math.max(0, (t - 400) / 550));
    const [w, h] = [40 * (1 + 0.25 * (crouch + land)), 40 * (1 - 0.35 * (crouch + land))];
    return inBox(x, y, 60 + 180 * k - w / 2, 150 - h - 70 * 4 * k * (1 - k), w, h) ? c : [215, 230, 220];
  };
  const r = await pages(hop([235, 130, 40], 0), hop([40, 90, 220], 0), {}, { fps: 60 });
  assert.ok(failed(r).length && failed(r).every((id) => /colour|picture/.test(id)), JSON.stringify(r.checks.filter((c) => c.verdict !== "pass")));
  assert.ok(r.causes.every((c) => /colour/.test(c.what)), JSON.stringify(r.causes));
});

test("dots that never rest: nobody says that the movement fits", async () => {
  const dots = (ms: number): Paint => (x, y, t) => {
    for (let i = 0; i < 3; i++) if (Math.hypot(x - 110 - 50 * i, y - 100 + 11 * (1 - Math.cos((2 * Math.PI * (t + 150 * i)) / ms))) < 11) return [112, 72, 200];
    return [255, 255, 255];
  };
  const r = await pages(dots(900), dots(600));
  assert.notEqual(r.verdict, "pass");
  assert.doesNotMatch(r.headline, /movement fits/);
  assert.ok(!r.checks.some((c) => /nothing moves/.test(c.detail)), JSON.stringify(r.checks));
});

test("a sheet that is lower than in the reference is never said to be larger", async () => {
  // Only parts of it can be followed, and which part is found is chance.
  const sheet = (tall: number): Paint => (x, y, t) => {
    const top = 180 - tall * step("quad-out", 300, 500)(t);
    if (y < top || x < 60 || x >= 260) return [90, 96, 104];
    const v = Math.floor(y - top);
    return v > 12 && v % 18 < 5 && x > 76 && x < 130 + ((v * 37) % 90) ? [60, 66, 80] : [246, 244, 240];
  };
  const r = await pages(sheet(152), sheet(120));
  assert.equal(r.verdict, "fail", JSON.stringify(r.checks));
  assert.ok(!r.causes.some((c) => /too large/.test(c.what)), JSON.stringify(r.causes));
  assert.equal((await pages(sheet(152), sheet(152))).verdict, "pass");
});

/** Two clips drawn by any two functions. */
const both = (a: Paint, b: Paint, o: { more?: Record<string, unknown>; fps?: number; at?: number; ms?: number } = {}) => compareClips({ outDir: join(dir, `out-${n}`) },
  { ...painted(rate(60, o.ms ?? 1600), a, { width: 320, height: 180, name: "a" }), sha: "a".repeat(64) },
  { ...painted(rate(o.fps ?? 60, o.ms ?? 1600), b, { width: 320, height: 180, name: "b" }), sha: "b".padEnd(64, String(n++)) },
  compareSchema.parse({ version: 1, op: "compare", reference: { video: "a" }, current: { video: "b" }, ...o.more }), new Clock(100));
const lines = (r: SceneOutcome) => r.causes.map((c) => `${c.basis}: ${c.what}. ${c.because} ${JSON.stringify(c.change ?? "")}`).join(" / ");
const soft = (t: number, from: number, ms: number) => FAMILIES.find((q) => q.id === "quad-in-out")!.f(Math.min(1, Math.max(0, (t - from) / ms)));

test("a part that does not come in makes the change shorter, and is not called a speed", async () => {
  const fades = (second: boolean): Paint => (x, y, t) => {
    const v = (inBox(x, y, 40, 40, 160, 20) ? soft(t, 300, 400) : 0) + (second && inBox(x, y, 40, 90, 120, 20) ? soft(t, 600, 500) : 0);
    return [20 + 200 * v, 25 + 190 * v, 40 + 180 * v];
  };
  const r = await both(fades(true), fades(false));
  assert.equal(r.verdict, "fail");
  assert.ok(!r.causes.some((c) => c.change?.control === "duration"), lines(r));
  // The same two things, all of it slower: then it is the speed.
  const slow = await both(fades(true), (x, y, t) => fades(true)(x, y, 300 + (t - 300) / 1.4), { ms: 2000 });
  assert.ok(slow.causes.some((c) => c.change?.control === "duration" && c.change.from > c.change.to), lines(slow));
});

test("a needle that turns less far or longer: the angle or the time is named, and no distance", async () => {
  const turn = (far: number, ms: number): Paint => (x, y, t) => {
    const a = ((-60 + far * soft(t, 300, ms)) * Math.PI) / 180;
    const [u, v] = [(x - 160) * Math.sin(a) - (y - 140) * Math.cos(a), (x - 160) * Math.cos(a) + (y - 140) * Math.sin(a)];
    return u >= 0 && u < 90 && Math.abs(v) < 4 ? [230, 70, 50] : [30, 32, 40];
  };
  // Its box is given where it stands upright.
  const upright = (far: number, ms: number) => { const at = Array.from({ length: 300 }, (_, i) => 300 + i * 5).find((t) => -60 + far * soft(t, 300, ms) >= 0)!; return { box: { x: 153, y: 48, width: 14, height: 94 }, at }; };
  const things = (far: number, ms: number) => ({ things: [{ id: "needle", reference: upright(120, 900), current: upright(far, ms) }] });
  const less = await both(turn(120, 900), turn(80, 900), { more: things(80, 900) });
  assert.ok(failed(less).includes("needle-angle") && !less.checks.some((c) => /-(way|distance)$/.test(c.id)), JSON.stringify(less.checks));
  assert.ok(less.causes.some((c) => c.change?.control === "angle" && Math.abs(c.change.from - 80) < 3 && Math.abs(c.change.to - 120) < 3), lines(less));
  const slow = await both(turn(120, 900), turn(120, 1200), { more: things(120, 1200), ms: 1800 });
  assert.deepEqual(failed(slow), ["needle-duration"], JSON.stringify(slow.checks));
  assert.equal((await both(turn(120, 900), turn(120, 900), { more: things(120, 900), fps: 30 })).verdict, "pass");
});

test("letters that fly in are the same at another frame rate, and one that is missing is not", async () => {
  // Bars that stand for letters: many of them alike, and none at the same place in two files.
  const word = (gone = -1): Paint => (x, y, t) => {
    const at = 40 - 260 * (1 - FAMILIES.find((q) => q.id === "cubic-out")!.f(Math.min(1, Math.max(0, (t - 300) / 400))));
    const i = Math.floor((x - at) / 16);
    return i >= 0 && i < 12 && i !== gone && inBox(x, y, at + 16 * i, 70, 5 + 5 * noise(i * 9, 3, 1), 36 - 14 * noise(i * 5, 8, 1)) ? [225, 235, 232] : [10, 24, 21];
  };
  for (const fps of [24, 30]) { const r = await both(word(), word(), { fps }); assert.deepEqual(failed(r), [], `${fps}: ${JSON.stringify(r.checks)}`); }
  assert.equal((await both(word(), word(6), { fps: 30 })).verdict, "fail");
});

test("a size that differs is told once for each clip", async () => {
  const r = await compare({}, {}, { things: [{ id: "it", reference: { box: { x: 38, y: 73, width: 30, height: 30 }, at: 0 }, current: { box: { x: 38, y: 73, width: 30, height: 30 }, at: 0 } }] });
  assert.equal(r.verdict, "pass", JSON.stringify(r.checks));
  const grown = (k: number): Paint => (x, y, t) => { const s = 40 + 40 * k * soft(t, 300, 600); return inBox(x, y, 160 - s / 2, 90 - s / 2, s) ? [235, 80, 50] : [30, 32, 40]; };
  const thing = { box: { x: 138, y: 68, width: 44, height: 44 }, at: 0 };
  const big = await both(grown(1), grown(1.6), { more: { things: [{ id: "it", reference: thing, current: thing }] } });
  assert.match(lines(big), /% of the largest (width|height) of the reference in the current clip, and [\d.]+% in the reference/);
});

test("another number of movements: that is said, and no time or curve is named", async () => {
  const hops = (count: number, ms: number): Paint => (x, y, t) => { const u = (t - 300) / ms; const k = Math.floor(u); return inBox(x, y, 100, 130 - (u > 0 && k < count ? 300 * (u - k) * (1 - (u - k)) : 0), 26) ? [235, 80, 50] : back(x, y); };
  const thing = { box: { x: 98, y: 128, width: 30, height: 30 }, at: 0 };
  const r = await both(hops(3, 400), hops(1, 600), { more: { things: [{ id: "ball", reference: thing, current: thing }] }, ms: 2000 });
  assert.equal(r.verdict, "fail");
  assert.ok(failed(r).includes("ball-moves"), JSON.stringify(r.checks));
  assert.ok(r.causes.some((c) => /does not make the same movements/.test(c.what)), lines(r));
  assert.ok(!r.causes.some((c) => /slow|fast|easing/.test(c.what) || ["duration", "easing"].includes(c.change?.control ?? "")), lines(r));
});

test("the same curve that takes longer is blamed for its time only", async () => {
  const r = await compare({ ease: "cubic-out", ms: 500 }, { ease: "cubic-out", ms: 800 }, {}, { fps: 60 });
  assert.deepEqual(failed(r), ["mover-duration"], JSON.stringify(r.checks));
  assert.ok(!r.causes.some((c) => /easing/.test(c.what)), lines(r));
});

test("a text that never appears beside a shake that differs is named too", async () => {
  const form = (far: number, text: boolean): Paint => (x, y, t) => {
    const u = Math.min(1, Math.max(0, (t - 300) / 480));
    if (inBox(x, y, 60 + far * Math.sin(u * Math.PI * 6) * (1 - u), 40, 160, 34)) return [235, 80, 50];
    return text && t >= 400 && inBox(x, y, 60, 110, 120, 14) && Math.floor(x / 5) % 2 ? [240, 240, 240] : [30, 32, 40];
  };
  const field = { box: { x: 58, y: 38, width: 164, height: 38 }, at: 0 };
  const error = { box: { x: 56, y: 106, width: 128, height: 22 }, at: 1200 };
  const r = await both(form(18, true), form(9, false), { more: { things: [{ id: "field", reference: field, current: field }, { id: "error", reference: error, current: error }] } });
  assert.ok(r.causes.some((c) => /missing in the current clip|appears in the reference and not in the current clip/.test(c.what)), lines(r));
  const alone = await both(form(18, true), form(18, false));
  assert.ok(alone.causes.some((c) => /appears in the reference and not in the current clip/.test(c.what)), `${lines(alone)} ${JSON.stringify(alone.checks)}`);
});

test("the large thing comes late behind a small one that does not: the delay is named", async () => {
  const menu = (late: number): Paint => (x, y, t) => (inBox(x, y, 280 + 16 * soft(t, 300, 200), 12, 14) ? [240, 200, 60] : inBox(x, y, 30 + 150 * soft(t, 300 + late, 400), 70, 70) ? [70, 130, 235] : [30, 32, 40]);
  const r = await both(menu(0), menu(320));
  assert.equal(r.verdict, "fail", JSON.stringify(r.checks));
  const c = r.causes.find((q) => q.change?.control === "delay")?.change;
  assert.ok(c && Math.abs(c.from - c.to - 320) < 50, `${lines(r)} ${JSON.stringify(r.checks)}`);
});

test("something that turns all the time and is larger is a difference", async () => {
  const spinner = (r: number): Paint => (x, y, t) => {
    const [dx, dy] = [x - 160, y - 90];
    const d = Math.hypot(dx, dy);
    const a = ((Math.atan2(dy, dx) - (t / 700) * 2 * Math.PI) / (2 * Math.PI)) % 1;
    return d < r && d > 0.75 * r && (a + 1) % 1 < 0.3 ? [235, 80, 50] : [30, 32, 40];
  };
  const r = await both(spinner(26), spinner(44), { ms: 2100 });
  assert.equal(r.verdict, "fail", JSON.stringify(r.checks));
  assert.ok(r.causes.some((c) => /covers another area|too large/.test(c.what)), lines(r));
  assert.notEqual((await both(spinner(26), spinner(26), { ms: 2100, fps: 30 })).verdict, "fail");
});
