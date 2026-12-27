// Runs the trackers over a clip. One pass reads the frames for all things that are followed.
import { z } from "zod";
import { InputError } from "../capture.js";
import { blobs, finite, idSchema } from "../scene/common.js";
import type { Rect } from "../types.js";
import { cropIn, Stopped, timeSchema, type Picture, type VideoSource } from "./open.js";
import type { PathAnswer } from "./path.js";
import { moverIn, Tracker, type Seen } from "./track.js";
import { brokenOff, type Analysis } from "./timeline.js";

/** Pictures are made smaller than this for following things: more px cost time and add little. */
export const TRACK_WIDTH = 480;
/** Frames in one run. */
export const MOST_FRAMES = 1800;

export const rangeSchema = z.object({ from: timeSchema.optional(), to: timeSchema.optional() }).strict().refine((r) => r.from === undefined || r.to === undefined || r.from < r.to, "from must be before to");
export type Range = z.output<typeof rangeSchema>;
export const boxSchema = z.object({ x: finite.min(0), y: finite.min(0), width: finite.positive(), height: finite.positive() }).strict();
export const thingSchema = z.object({ id: idSchema, box: boxSchema, at: timeSchema.optional(), mode: z.enum(["auto", "color", "pattern"]).default("auto") }).strict();
export type Thing = z.output<typeof thingSchema>;

export const spanOf = (src: VideoSource, r: Range | undefined, label = "range"): { from: number; to: number } => {
  const from = r?.from ?? 0;
  const to = Math.min(src.durationMs, r?.to ?? src.durationMs);
  if (from >= src.durationMs) throw new InputError(src.breaks?.says ? `${label}: ${brokenOff(src.breaks)}` : `${label}: ${src.name} is only ${Math.round(src.durationMs)} ms long.`);
  return { from, to };
};

export interface Followed {
  id: string;
  mode: "color" | "pattern";
  list: Seen[];
  /** Nobody named it: it is what moved most. */
  found?: boolean;
  box: Rect;
  at: number;
  why?: string;
  /** Its colour changed while it was followed. */
  tone?: { from: string; to: string };
}
export interface FollowRun {
  things: Followed[];
  frames: number;
  /** Longest distance between two frames, ms. */
  gapMs: number;
  usualGapMs: number;
  /** The range was not followed to its end. */
  short?: boolean;
  warnings: string[];
}

type Rgb = Tracker["tone"];
const hex = (c: NonNullable<Rgb>) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
/** A thing that only appears or vanishes has another colour for a moment. Only what it is at rest counts. */
const toned = (from: Rgb, t: Tracker): Pick<Followed, "tone"> => (from && t.tone && Math.hypot(...from.map((v, i) => v - t.tone![i])) > 40 ? { tone: { from: hex(from), to: hex(t.tone) } } : {});

/** Follow things through a range, forwards and backwards from the moment at which each was pointed out. */
export async function follow(src: VideoSource, things: readonly Thing[], span: { from: number; to: number }, cuts: readonly number[] = [], found = false): Promise<FollowRun> {
  const width = Math.min(TRACK_WIDTH, src.width);
  const warnings: string[] = [];
  for (const t of things) {
    cropIn(t.box, src.width, src.height, t.id);
    if (t.at !== undefined && (t.at < span.from || t.at > span.to)) throw new InputError(`${t.id}: at ${t.at} ms is outside the range, which goes from ${span.from} to ${Math.round(span.to)} ms.`);
  }
  const on = new Map<Thing, { tracker: Tracker; first: Picture; before: Seen[]; at: number; early?: Tracker }>();
  const times: number[] = [];
  const isCut = (a: number, b: number) => cuts.some((c) => c > Math.min(a, b) + 0.01 && c <= Math.max(a, b) + 0.01);
  let last: Picture | undefined;
  let more = false;
  try {
    // One more is asked for, so that a range with exactly as many frames as are followed is not told as cut short.
    for await (const p of src.every(span.from, span.to, MOST_FRAMES + 1, { width })) {
      if ((more = times.length === MOST_FRAMES)) break;
      for (const t of things) {
        const own = on.get(t);
        if (own) {
          if (isCut(times[times.length - 1], p.t)) own.tracker.cut();
          own.tracker.feed(p);
        } else if (t.at !== undefined && p.t > t.at + 0.6 && last) {
          const tracker = new Tracker(last, t.box, src.width, t.mode);
          on.set(t, { tracker, first: last, before: [], at: last.t });
          if (isCut(last.t, p.t)) tracker.cut();
          tracker.feed(p);
        } else if (t.at === undefined || Math.abs(p.t - t.at) <= 0.6) on.set(t, { tracker: new Tracker(p, t.box, src.width, t.mode), first: p, before: [], at: p.t });
      }
      times.push(p.t);
      last = p;
    }
    for (const t of things) if (!on.has(t) && last) on.set(t, { tracker: new Tracker(last, t.box, src.width, t.mode), first: last, before: [], at: last.t });
    // Backwards, for the frames before the moment at which a thing was pointed out.
    const late = [...on].filter(([, o]) => o.at > times[0] + 0.01);
    if (late.length) {
      const back = late.map(([t, o]) => ({ o, tracker: new Tracker(o.first, t.box, src.width, t.mode) }));
      const list = times.filter((x) => x < Math.max(...late.map(([, o]) => o.at)) - 0.01).reverse();
      let after = Infinity;
      try {
        for await (const p of src.grab(list, { width, exact: true })) {
          for (const b of back) if (p.t < b.o.at - 0.01) {
            if (isCut(p.t, Number.isFinite(after) ? after : b.o.at)) b.tracker.cut();
            b.tracker.feed(p);
          }
          after = p.t;
        }
      } finally {
        // What was followed before the time ran out counts.
        for (const b of back) { b.o.before = b.tracker.list.slice(1).reverse(); b.o.early = b.tracker; }
      }
    }
  } catch (err) {
    if (!(err instanceof Stopped) || !on.size) throw err;
    // Followed backwards from where it was pointed out, the time can end before the start of the range is reached.
    const since = Math.max(...[...on.values()].map((o) => o.before[0]?.t ?? o.at));
    warnings.push(`${err.message} It was followed ${since > times[0] + 0.01 ? `from ${Math.round(since)} ` : ""}up to ${Math.round(times[times.length - 1] ?? 0)} ms.`);
  }
  if (more) warnings.push(`Only the first ${MOST_FRAMES} frames were followed, up to ${Math.round(times[times.length - 1])} ms. Give a shorter range.`);
  const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  return {
    things: [...on].map(([t, o]) => ({ id: t.id, mode: o.tracker.mode, list: [...o.before, ...o.tracker.list], box: t.box, at: o.at, ...(found ? { found } : {}), ...(o.tracker.why ? { why: o.tracker.why } : {}), ...toned(o.early?.tone ?? o.tracker.first, o.tracker) })),
    frames: times.length,
    gapMs: gaps[gaps.length - 1] ?? 0,
    usualGapMs: gaps[gaps.length >> 1] ?? 0,
    ...(warnings.length ? { short: true } : {}),
    warnings,
  };
}

/**
 * How much of what is in a box at one moment is not there at others, 0 to 1, for each of them. `dx`, `dy`: how far the
 * thing has gone by then, px. A thing that was followed right takes its px along.
 */
export async function changedIn(src: VideoSource, box: Rect, at: number, others: readonly { t: number; dx: number; dy: number }[]): Promise<number[]> {
  const [x, y] = [Math.max(0, Math.round(box.x)), Math.max(0, Math.round(box.y))];
  const crop = { x, y, width: Math.min(src.width - x, Math.round(box.width)), height: Math.min(src.height - y, Math.round(box.height)) };
  const width = Math.max(4, Math.min(96, crop.width));
  const one = async (t: number, c: Rect): Promise<Picture | undefined> => { for await (const p of src.grab([t], { width, crop: c, exact: true })) return p; return undefined; };
  const first = await one(at, crop);
  const shares: number[] = [];
  for (const o of others) {
    const there = { ...crop, x: Math.round(crop.x + o.dx), y: Math.round(crop.y + o.dy) };
    if (there.x < 0 || there.y < 0 || there.x + there.width > src.width || there.y + there.height > src.height) continue;
    const p = await one(o.t, there);
    if (!first || !p || p.data.length !== first.data.length) continue;
    let n = 0;
    for (let i = 0; i < p.data.length; i += 4) if (offAt(first, p, i) > 40) n++;
    shares.push((4 * n) / p.data.length);
  }
  return shares;
}

/**
 * Whether a thing that goes a small part of its own size is a window: what is in its box slides through it, turns
 * or is replaced, and the piece that was followed says nothing about a way.
 */
export async function isWindow(src: VideoSource, t: Followed, path: Pick<PathAnswer, "moves" | "turn">): Promise<boolean> {
  const way = Math.max(0, ...path.moves.map((m) => (m.round ? Infinity : m.distancePx)));
  if (!way || t.tone || path.turn || way > 0.3 * Math.max(t.box.width, t.box.height)) return false;
  const seen = t.list.filter((s) => s.status === "seen");
  if (seen.length < 8) return false;
  const from = seen.reduce((m, s) => (Math.abs(s.t - t.at) < Math.abs(m.t - t.at) ? s : m));
  const shares = await changedIn(src, t.box, t.at, Array.from({ length: 8 }, (_, i) => { const s = seen[Math.round((i * (seen.length - 1)) / 7)]; return { t: s.t, dx: s.x! - from.x!, dy: s.y! - from.y! }; }));
  return shares.filter((s) => s > 0.5).length >= 2;
}

// ---- What moves, when nobody said what to follow -----------------------------------------------------

export interface Mover extends Thing {
  /** 0 to 1: how much of what changes in the picture its movement explains. */
  explains: number;
  /** The picture in which the box is right, 320 px wide at most, or 640 for a small thing. */
  picture: Picture;
}
const FIND_WIDTH = 320;
/** For things that are only a few px in the small picture. */
const FINE_WIDTH = 640;
/** A change that a slowly moving picture does not make, 0 to 255. */
const STRONG = 60;
/** What covers more of the picture than this is the picture itself. */
const MOST_COVERED = 0.35;
/** Looks at a whole range in which no change was counted. */
const QUIET_LOOKS = 150;
/** Frames of one stretch that are looked at. */
const FIND_FRAMES = 40;
/** A thing that explains less than this of the change is one of several, or only a part. */
const LEAST_EXPLAINED = 0.52;

const inside = (b: Rect, x: number, y: number) => x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height;
const meet = (a: Rect, b: Rect): Rect => { const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)]; return { x, y, width: Math.min(a.x + a.width, b.x + b.width) - x, height: Math.min(a.y + a.height, b.y + b.height) - y }; };
const around = (a: Rect, b: Rect): Rect => { const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]; return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }; };
const space = (b: Rect) => Math.max(0, b.width) * Math.max(0, b.height);
const alikeBox = (a: Rect, b: Rect) => { const i = space(meet(a, b)); return i / (space(a) + space(b) - i || 1); };
const offAt = (a: Picture, b: Picture, i: number, j = i) => Math.max(Math.abs(a.data[i] - b.data[j]), Math.abs(a.data[i + 1] - b.data[j + 1]), Math.abs(a.data[i + 2] - b.data[j + 2]));

/** Change that is more than grain and coding: well above what most of the picture does anyway. */
function levelOf(list: readonly Picture[]): number {
  const usual = list.slice(1).map((p, i) => {
    const d: number[] = [];
    for (let k = 0; k < p.data.length; k += 4 * 37) d.push(offAt(list[i], p, k));
    return d.sort((x, y) => x - y)[Math.floor(0.8 * d.length)];
  }).sort((x, y) => x - y);
  return Math.max(14, Math.min(60, 2.6 * (usual[usual.length >> 2] ?? 0)));
}

/** Boxes around what changed between two pictures. Pieces closer than `gap` px are one. */
function changedBoxes(a: Picture, b: Picture, level: number, gaps: readonly number[]): Rect[][] {
  const bits = new Uint8Array(a.width * a.height);
  for (let i = 0; i < bits.length; i++) if (offAt(a, b, i * 4) > level) bits[i] = 1;
  const pieces = blobs({ width: a.width, height: a.height, bits }, 4).slice(0, 80);
  return gaps.map((gap) => {
    const list = pieces.map((p) => ({ ...p }));
    for (let i = 0; i < list.length; i++) for (let j = 0; j < list.length; j++) {
      if (i === j || !list[i] || !list[j]) continue;
      const [p, q] = [list[i], list[j]];
      if (Math.max(p.x - q.x - q.width, q.x - p.x - p.width, p.y - q.y - q.height, q.y - p.y - p.height) > gap) continue;
      list[i] = { ...around(p, q), area: p.area + q.area };
      list.splice(j, 1);
      if (j < i) i--;
      j = -1;
    }
    return list.sort((p, q) => q.area - p.area).slice(0, 3);
  });
}

/**
 * Where a thing is at the middle one of three times. What differs from the earlier picture is its old and its
 * present place, what differs from the later one its present and its next place: it is where the two agree. That
 * holds also for a plain card whose middle never changes, because only the outer limits are used.
 */
function boxesAt(before: Picture, now: Picture, after: Picture, level: number): Rect[] {
  const [p, q] = [changedBoxes(before, now, level, [2, 8, 20, Infinity]), changedBoxes(now, after, level, [2, 8, 20, Infinity])];
  const most = MOST_COVERED * now.width * now.height;
  return p.flatMap((list, g) => list.flatMap((a) => q[g].map((b) => meet(a, b)))).filter((b) => b.width >= 4 && b.height >= 4 && space(b) <= most);
}

interface Try {
  box: Rect;
  /** Index of the picture in which the box is right. */
  at: number;
  explains: number;
  /** Share of the changed px that it accounts for. */
  told: number;
  list: Seen[];
}

/** Where a change is to be expected when a box goes from one place to another. One that opens to one side changes only there. */
function changing(b: Rect, c: Rect): Rect {
  const all = around(b, c);
  const same = (p: number, q: number) => Math.abs(p - q) < 1;
  const [left, right, top, bottom] = [same(b.x, c.x), same(b.x + b.width, c.x + c.width), same(b.y, c.y), same(b.y + b.height, c.y + c.height)];
  if (left && right && top !== bottom) { const h = Math.abs(b.height - c.height) + 1; return { ...all, y: top ? all.y + all.height - h : all.y, height: h }; }
  if (top && bottom && left !== right) { const w = Math.abs(b.width - c.width) + 1; return { ...all, x: left ? all.x + all.width - w : all.x, width: w }; }
  return all;
}

/** Follows a box through the pictures and counts how much of the change its movement explains. */
function explain(list: readonly Picture[], at: number, box: Rect, level: number, stride: number): Try {
  const width = list[at].width;
  const go = (order: readonly Picture[]) => { const t = new Tracker(list[at], box, width, "auto", true); for (const p of order) t.feed(p); return t.list; };
  const seen = [...go(list.slice(0, at).reverse()).slice(1).reverse(), ...go(list.slice(at + 1))];
  const own = seen[at];
  // The box keeps its place around what was followed, which can be the coloured part of it only.
  const boxOf = (s: Seen): Rect | undefined => {
    if (s.x === undefined || s.status === "ambiguous") return undefined;
    const k = s.status === "seen" ? [s.width! / own.width!, s.height! / own.height!] : [1, 1];
    const [w, h] = [box.width * k[0], box.height * k[1]];
    return { x: s.x + (box.x + box.width / 2 - own.x!) * k[0] - w / 2, y: s.y! + (box.y + box.height / 2 - own.y!) * k[1] - h / 2, width: w, height: h };
  };
  let [changed, told, close, sized] = [0, 0, 0, 0];
  const boxes = seen.map(boxOf);
  const goes = (b: Rect | undefined, c: Rect | undefined) => !!b && !!c && Math.max(Math.abs(b.x - c.x), Math.abs(b.y - c.y), Math.abs(b.width - c.width), Math.abs(b.height - c.height)) > 0.7;
  for (let i = 0, j = stride; i + stride < list.length; i = j - stride + Math.max(1, stride >> 1)) {
    // A small movement is less than a px from one look to the next. Then it is judged over a longer time.
    for (j = i + stride; j < list.length - 1 && boxes[i] && boxes[j] && !goes(boxes[i], boxes[j]);) j++;
    const [p, q, b, c] = [list[i], list[j], boxes[i], boxes[j]];
    const moved = goes(b, c) && b && c;
    const pad = 1.5 + 0.05 * Math.max(box.width, box.height);
    const wide = moved ? [b, c].map((r) => ({ x: r.x - pad, y: r.y - pad, width: r.width + 2 * pad, height: r.height + 2 * pad })) : [];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let y = 0, k = 0; y < p.height; y++) for (let x = 0; x < p.width; x++, k += 4) {
      if (offAt(p, q, k) <= level) continue;
      changed++;
      if (!moved) continue;
      const now = inside(wide[1], x, y);
      if (!now && !inside(wide[0], x, y)) continue;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      if (now) {
        // What is in the box now has to be what was in it before, one px more or less.
        const [u, v] = [Math.round(b.x + ((x - c.x) * b.width) / c.width), Math.round(b.y + ((y - c.y) * b.height) / c.height)];
        let same = false;
        for (let dy = -1; dy <= 1 && !same; dy++) for (let dx = -1; dx <= 1 && !same; dx++) {
          const [m, n] = [u + dx, v + dy];
          same = m < 0 || n < 0 || m >= p.width || n >= p.height || offAt(p, q, (n * p.width + m) * 4, k) <= level;
        }
        if (!same) continue;
      }
      told++;
    }
    if (moved && x1 >= x0) {
      const all = meet(changing(b, c), { x: 0, y: 0, width: p.width, height: p.height });
      close += Math.min(1, space(meet({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }, all)) / Math.max(1, space(all)));
      sized++;
    }
  }
  const good = seen.filter((s) => s.status === "seen" || s.status === "edge").length / seen.length;
  return { box, at, list: seen, told: changed ? told / changed : 0, explains: changed && sized ? (told / changed) * Math.sqrt(close / sized) * Math.min(1, good / 0.8) : 0 };
}

/** The things that could be what moves in this stretch, best first. `seeds`: boxes to try in the first picture. */
function movers(list: readonly Picture[], seeds: readonly Rect[] = [], level = levelOf(list)): Try[] {
  if (list.length < 3) return [];
  const n = list.length - 1;
  const stride = Math.max(1, Math.round(n / 8));
  const most = MOST_COVERED * list[0].width * list[0].height;
  const found: { box: Rect; at: number; votes: number }[] = [];
  const add = (box: Rect, at: number, votes = 1) => {
    const had = found.find((f) => f.at === at && alikeBox(f.box, box) > 0.8);
    if (had) had.votes += votes;
    else found.push({ box, at, votes });
  };
  for (const k of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    const j = Math.max(1, Math.min(n - 1, Math.round(k * n)));
    for (const [i, m] of [[0, n], [Math.max(0, j - stride), Math.min(n, j + stride)], [Math.max(0, j - 2 * stride), Math.min(n, j + 2 * stride)]]) {
      for (const b of boxesAt(list[i], list[j], list[m], level)) add(b, j);
      for (const b of moverIn(list[i], list[j], list[m], list[j].width, level).slice(0, 2)) if (space(b) <= most) add(b, j);
    }
  }
  // What opens, closes or appears is nowhere unlike both before and after. It is what the end has and the start has not.
  const ends = changedBoxes(list[0], list[n], level, [2, 8]).flat().filter((b) => b.width >= 4 && b.height >= 4 && space(b) <= most).sort((a, b) => space(b) - space(a));
  for (const b of ends) for (const at of [n, 0]) add(b, at);
  // A short look at each, and a full one only at the best.
  const quick = found.sort((a, b) => b.votes - a.votes || space(b.box) - space(a.box)).slice(0, 24).map((f) => {
    const near = [f.at - stride, f.at, f.at + stride].filter((i) => i >= 0 && i <= n);
    return { ...f, ...explain(near.map((i) => list[i]), near.indexOf(f.at), f.box, level, 1), at: f.at };
  });
  const best = quick.sort((a, b) => b.explains - a.explains).filter((q, i, l) => q.explains > 0 && !l.slice(0, i).some((x) => x.at === q.at && alikeBox(x.box, q.box) > 0.7)).slice(0, 5);
  // At the end it rests, so a short look there says nothing about the largest of them.
  const open = ends.slice(0, 1).flatMap((box) => [n, 0].filter((at) => !best.some((q) => q.at === at && alikeBox(q.box, box) > 0.7)).map((at) => ({ box, at })));
  const full = (q: { box: Rect; at: number }) => explain(list, q.at, q.box, level, stride);
  const tries = [...seeds.map((box) => ({ box, at: 0 })), ...best].map(full).sort((a, b) => b.explains - a.explains);
  const [whole] = open.map(full).sort((a, b) => b.explains - a.explains);
  if (whole && whole.explains > (tries[0]?.explains ?? 0)) tries.unshift(whole);
  const over = tries.findIndex((q) => covers(q, tries[0]));
  return over > 0 ? [...tries.splice(over, 1), ...tries] : tries;
}

/** A bar that fills makes the empty part behind it smaller by just as much. The one that grows is meant. */
function covers(a: Try, b: Try): boolean {
  const change = (t: Try) => { const seen = t.list.filter((s) => s.status === "seen"); return seen.length ? (seen[seen.length - 1].width! * seen[seen.length - 1].height!) / (seen[0].width! * seen[0].height!) : 1; };
  return a.told > 0.8 * b.told && alikeBox(a.box, b.box) > 0.8 && change(a) > 1.4 && change(b) < 0.7;
}

/** Something else that explains a good part of the change too, and goes another way: then neither is the one that moves. */
function rival(list: readonly Try[]): boolean {
  const [best] = list;
  return list.slice(1).some((q) => {
    if (q.told < 0.35 * best.told) return false;
    const apart = q.list.flatMap((s, i) => { const b = best.list[i]; return s.status === "seen" && b.status === "seen" ? [{ x: s.x! - b.x!, y: s.y! - b.y! }] : []; });
    if (apart.length < 0.6 * q.list.length) return false;
    const span = (k: "x" | "y") => Math.max(...apart.map((p) => p[k])) - Math.min(...apart.map((p) => p[k]));
    return Math.hypot(span("x"), span("y")) > 0.5 * Math.max(q.box.width, q.box.height) + 4;
  });
}

/** Even looks at a stretch, each frame once. */
async function looks(src: VideoSource, e: { from: number; to: number }, n: number, width: number): Promise<Picture[]> {
  const out: Picture[] = [];
  for await (const p of src.grab(Array.from({ length: n + 1 }, (_, i) => e.from + (i * (e.to - e.from)) / n), { width: Math.min(width, src.width), exact: true })) if (!out.length || p.t > out[out.length - 1].t + 0.01) out.push(p);
  return out;
}

/** Where something moves that is too small to count as a change of the picture: a pointer in a page of usual size. */
async function quiet(src: VideoSource, span: { from: number; to: number }): Promise<{ from: number; to: number }[]> {
  const list = await looks(src, span, Math.max(4, Math.min(QUIET_LOOKS, Math.round((span.to - span.from) / 33))), FIND_WIDTH);
  const level = Math.max(24, levelOf(list));
  const out: { from: number; to: number }[] = [];
  for (let i = 1; i < list.length; i++) {
    if (!changedBoxes(list[i - 1], list[i], level, [0])[0].length) continue;
    const last = out[out.length - 1];
    if (last && list[i - 1].t <= last.to + 250) last.to = list[i].t;
    else out.push({ from: list[Math.max(0, i - 2)].t, to: list[i].t });
  }
  return out.filter((e) => e.to - e.from > 60);
}

/** Pictures of the stretches in which something moves, the longest stretch first. */
async function* stretches(src: VideoSource, a: Pick<Analysis, "events">, span: { from: number; to: number }, width = FIND_WIDTH): AsyncGenerator<Picture[]> {
  const list: { from: number; to: number }[] = [];
  for (const e of a.events.filter((e) => (e.type === "motion" || e.type === "sudden-change") && e.endMs > span.from && e.startMs < span.to).sort((x, y) => x.startMs - y.startMs)) {
    const last = list[list.length - 1];
    const [from, to] = [Math.max(span.from, e.startMs - 20), Math.min(span.to, e.endMs + 20)];
    if (last && from <= last.to + 60) last.to = Math.max(last.to, to);
    else list.push({ from, to });
  }
  const small = !list.length;
  if (small) list.push(...await quiet(src, span));
  for (const e of list.sort((x, y) => y.to - y.from - (x.to - x.from)).slice(0, 3)) {
    const read = (w: number) => looks(src, e, Math.max(4, Math.min(FIND_FRAMES, Math.round((e.to - e.from) / 16))), w);
    const out = await read(small ? Math.max(width, FINE_WIDTH) : width);
    yield out;
    // Whatever changes there is tiny in this picture: look again from closer.
    if (!small && width < FINE_WIDTH && src.width > 1.5 * width && out.length > 2 && tiny(out)) yield await read(FINE_WIDTH);
  }
}
/** Nothing that changes is larger than a few px. */
const tiny = (list: readonly Picture[]) => {
  const level = levelOf(list);
  return [0.33, 0.66, 1].every((k) => changedBoxes(list[0], list[Math.round(k * (list.length - 1))], level, [2])[0].every((b) => Math.max(b.width, b.height) <= 12));
};

/** The box at the first moment at which the whole thing is clearly seen, so that it starts from rest where that is possible. */
function settle(list: readonly Picture[], t: Try, src: VideoSource): Mover {
  const k = src.width / list[0].width;
  const own = t.list[t.at];
  const boxOf = (s: Seen): Rect => ({ x: s.x! + (t.box.x + t.box.width / 2 - own.x!) - t.box.width / 2, y: s.y! + (t.box.y + t.box.height / 2 - own.y!) - t.box.height / 2, width: t.box.width, height: t.box.height });
  const within = (b: Rect) => b.x >= 1 && b.y >= 1 && b.x + b.width <= list[0].width - 1 && b.y + b.height <= list[0].height - 1;
  // What grows or shrinks is best pointed out where its box was found.
  const sizes = t.list.filter((s) => s.status === "seen").map((s) => s.width! * s.height!);
  let i = Math.min(...sizes) < 0.85 * Math.max(...sizes) ? t.at : t.list.findIndex((s) => s.status === "seen" && s.score >= 0.85 && Math.abs(s.width! / own.width! - 1) < 0.08 && Math.abs(s.height! / own.height! - 1) < 0.08 && within(boxOf(s)));
  if (i < 0) i = t.at;
  const b = i === t.at ? t.box : boxOf(t.list[i]);
  const [x, y] = [Math.max(0, b.x * k), Math.max(0, b.y * k)];
  return { id: "mover", at: list[i].t, mode: "auto", box: { x, y, width: Math.min(src.width - x, b.width * k), height: Math.min(src.height - y, b.height * k) }, explains: Math.round(t.explains * 100) / 100, picture: list[i] };
}

/** Most of the picture changes from look to look: the view moves, or a picture behind everything does. */
function allMoves(list: readonly Picture[]): boolean {
  const level = levelOf(list);
  const shares = [0.25, 0.5, 0.75].map((k) => {
    const j = Math.min(list.length - 1, Math.max(1, Math.round(k * list.length)));
    const i = Math.max(0, j - Math.max(1, Math.round(list.length / 8)));
    let n = 0;
    for (let q = 0; q < list[j].data.length; q += 4) if (offAt(list[i], list[j], q) > level) n++;
    return n / (list[j].data.length / 4);
  });
  return shares.sort((p, q) => p - q)[1] > 0.3;
}

/** What is right around it moves along with it: then it is a part of a view that moves, and nothing of its own. */
function carried(list: readonly Picture[], t: Try): boolean {
  let [stays, goes] = [0, 0];
  const step = Math.max(1, Math.round(list.length / 8));
  for (let i = 0; i + step < list.length; i += step) {
    const [a, b, p, q] = [t.list[i], t.list[i + step], list[i], list[i + step]];
    if (a.status !== "seen" || b.status !== "seen") continue;
    const [dx, dy] = [Math.round(b.x! - a.x!), Math.round(b.y! - a.y!)];
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 2) continue;
    const [w, h] = [b.width! / 2 + 2, b.height! / 2 + 2];
    const pad = 4 + 0.3 * Math.max(w, h);
    for (let y = Math.max(0, Math.round(b.y! - h - pad)); y < Math.min(q.height, b.y! + h + pad); y++) for (let x = Math.max(0, Math.round(b.x! - w - pad)); x < Math.min(q.width, b.x! + w + pad); x++) {
      const [u, v] = [x - dx, y - dy];
      const apart = (s: Seen, m: number, n: number) => Math.abs(m - s.x!) > w || Math.abs(n - s.y!) > h;
      if (u < 0 || v < 0 || u >= q.width || v >= q.height || !apart(b, x, y) || !apart(a, x, y) || !apart(a, u, v)) continue;
      const k = (y * q.width + x) * 4;
      stays += offAt(p, q, k);
      goes += offAt(p, q, (v * q.width + u) * 4, k);
    }
  }
  return goes < 0.8 * stays;
}

/** The one thing that explains most of what moves. Undefined when it is several things, the whole picture or no movement; `why` is then told when it is known. */
export async function findMover(src: VideoSource, a: Pick<Analysis, "events">, span: { from: number; to: number }, why: (text: string) => void = () => undefined): Promise<Mover | undefined> {
  for await (const list of stretches(src, a, span)) {
    const found = movers(list);
    const all = list.length > 2 && allMoves(list);
    if (found.length && found[0].explains >= LEAST_EXPLAINED && !rival(found) && !(all && carried(list, found[0]))) return settle(list, found[0], src);
    if (!all) continue;
    // Something can stand out from a picture that moves behind it. It changes the px much more than that does.
    const clear = movers(list, [], STRONG);
    if (clear.length && clear[0].explains >= 0.65 && !rival(clear) && !carried(list, clear[0])) return settle(list, clear[0], src);
    why("Nearly the whole picture changes, so it can be the view that moves: op camera measures that.");
  }
  return undefined;
}

/** The same thing in another clip: found by how it looks, and not chosen anew. `same` is false when only something else that moves was found. */
export async function findAgain(src: VideoSource, a: Pick<Analysis, "events">, span: { from: number; to: number }, like: Mover, width: number): Promise<{ mover: Mover; same: boolean } | undefined> {
  let other: Mover | undefined;
  for await (const list of stretches(src, a, span, like.picture.width)) {
    const [k, first] = [like.picture.width / width, list[0]];
    if (!first) continue;
    const box = { x: like.box.x * k, y: like.box.y * k, width: like.box.width * k, height: like.box.height * k };
    const seeds: Rect[] = [];
    if (first.width === like.picture.width) {
      const t = new Tracker(like.picture, box, first.width);
      t.cut();
      const s = t.feed(first);
      const own = t.list[0];
      if (s.x !== undefined && s.status !== "ambiguous") seeds.push({ x: s.x + box.x - own.x!, y: s.y! + box.y - own.y!, width: box.width, height: box.height });
    }
    // Before a picture that moves too, only the strong changes say whether it is the same thing.
    for (const level of list.length > 2 && allMoves(list) ? [levelOf(list), STRONG] : [levelOf(list)]) {
      const found = movers(list, seeds.map((b) => meet(b, { x: 0, y: 0, width: first.width, height: first.height })), level);
      const best = found[0];
      if (!best) continue;
      const seed = found.find((f) => f.at === 0 && seeds.length && alikeBox(f.box, seeds[0]) > 0.9);
      if (seed && seed.explains >= Math.max(0.3, 0.6 * best.explains) && !(level === STRONG && carried(list, seed))) return { mover: settle(list, seed, src), same: true };
      if (!other && best.explains >= (level === STRONG ? 0.65 : LEAST_EXPLAINED) && !(list.length > 2 && allMoves(list) && carried(list, best))) other = settle(list, best, src);
    }
  }
  return other && { mover: other, same: false };
}
