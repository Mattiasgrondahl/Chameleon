// A screen recorder makes a frame only when the picture changes. A wait is then one long hole in the frame times,
// and it is a rest: what follows it begins after it, and changes with a wait between them are not one movement.
import assert from "node:assert/strict";
import { test } from "node:test";
import { follow } from "../src/video/clip.js";
import { Clock, type VideoSource } from "../src/video/open.js";
import { pathOf } from "../src/video/path.js";
import { analyse, type Detail, type VideoEvent } from "../src/video/timeline.js";
import { inBox, painted, type Paint } from "./video-fixtures.js";

const SIZE = { width: 320, height: 180 };
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const CARD = [47, 125, 91] as const;
const PAGE = [244, 241, 234] as const;
/** As a video file is: it knows when each of its frames comes. */
const film = (times: number[], paint: Paint): VideoSource => Object.assign(painted(times, paint, SIZE), { times, kind: "video" as const });
const frames = (from: number, to: number) => Array.from({ length: Math.round((to - from) / 16.7) + 1 }, (_, i) => Math.round((from + i * 16.7) * 10) / 10);
const events = async (src: VideoSource, detail: Detail = "standard") => (await analyse(src, detail, new Clock(120))).events;
const told = (list: VideoEvent[], type: string) => list.filter((e) => e.type === type).map((e) => [Math.round(e.startMs), Math.round(e.endMs)]);

test("jumps with a wait between them are told one by one, with a rest between, and not as one movement", async () => {
  const at = [900, 1400, 1900, 2400];
  const paint: Paint = (x, y, t) => (inBox(x, y, 20 + 60 * at.filter((a) => t >= a).length, 60, 50, 40) ? CARD : PAGE);
  const list = await events(film([0, ...at, 3400], paint));
  assert.deepEqual(told(list, "motion"), [], JSON.stringify(list));
  assert.deepEqual(told(list, "sudden-change"), at.map((a) => [a, a]), JSON.stringify(list));
  assert.equal(told(list, "static").length, 5, JSON.stringify(list));
});

test("a fade after a wait begins after the wait", async () => {
  const paint: Paint = (_x, y, t) => { const k = 1 - 0.7 * clamp((t - 1000) / 400); return y < 20 ? [32, 48, 74] : [PAGE[0] * k, PAGE[1] * k, PAGE[2] * k]; };
  const list = await events(film([0, ...frames(1016.7, 1400), 2500], paint));
  const dark = list.filter((e) => e.type === "brightness-decrease" || e.type === "fade");
  assert.ok(dark.length && dark.every((e) => e.startMs > 950), JSON.stringify(list));
});

test("a short movement that falls between two looks is still a movement and no jump", async () => {
  const paint: Paint = (x, y, t) => (inBox(x, y, 30 + 170 * clamp((t - 1010) / 90), 60, 60, 25) ? CARD : PAGE);
  const list = await events(film([0, 200, ...frames(1016.7, 1100), 2000], paint));
  assert.equal(told(list, "sudden-change").length, 0, JSON.stringify(list));
  const [m] = told(list, "motion");
  assert.ok(m && m[0] === 1017 && m[1] >= 1100, JSON.stringify(list));
});

test("in a video too long to be read whole, the first step of a movement after a wait is no jump", async () => {
  // Large enough that one frame of its way counts, and long enough that not every frame is read.
  const paint: Paint = (x, y, t) => (inBox(x, y, 10 + 140 * clamp((t - 1100) / 2200), 30, 150, 110) ? CARD : PAGE);
  const times = [0, ...frames(1116.7, 3300), 4600];
  assert.ok(times.length > 120);
  const list = await events(film(times, paint), "overview");
  assert.equal(list.filter((e) => e.type === "cut" || e.type === "sudden-change").length, 0, JSON.stringify(list));
  const [m] = told(list, "motion");
  assert.ok(m && m[0] === 1117, JSON.stringify(list));
});

// ---- Following a thing through a recording ----

const follows = async (times: number[], paint: Paint, end?: number) => {
  const src = Object.assign(painted(times, paint, { ...SIZE, ...(end ? { end } : {}) }), { times });
  const found = await follow(src, [{ id: "card", box: { x: 30, y: 60, width: 60, height: 25 }, mode: "auto" }], { from: 0, to: src.durationMs });
  return pathOf(found.things[0].list, src);
};

test("frames that are lost while a movement swings past its end are not taken for a rest", async () => {
  // Far past the end and back again: what it went while the frames were lost is little beside its speed before.
  const way = (k: number) => 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2;
  const paint: Paint = (x, y, t) => (inBox(x, y, 30 + 180 * way(clamp((t - 1000) / 700)), 60, 60, 25) ? CARD : PAGE);
  const p = await follows([0, ...frames(1016.7, 1700).filter((t) => t <= 1230 || t >= 1630), 2600, 3600], paint);
  assert.equal(p.moves.length, 1, JSON.stringify(p.moves));
  assert.ok(!p.pauses.some((q) => q.startMs > 1100 && q.endMs < 1650), JSON.stringify(p.pauses));
});

test("where the frames are far apart all the time, the time after the last one is not taken for a rest", async () => {
  const paint: Paint = (x, y, t) => (inBox(x, y, 30 + 30 * Math.min(5, Math.max(0, Math.floor((t - 1000) / 200))), 60, 60, 25) ? CARD : PAGE);
  const p = await follows([0, 1000, 1200, 1400, 1600, 1800, 2000], paint, 2900);
  assert.equal(p.moves[0]?.cut?.end, "clip", JSON.stringify(p.moves));
});
