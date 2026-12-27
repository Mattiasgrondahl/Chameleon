// What a followed path says: where it went, how far, how fast, where it rested, and with which easing.
import { median, quantile } from "../scene/common.js";
import { fitEasing, writeAs, type EasingAnswer } from "./easing.js";
import { round3 } from "./open.js";
import { shrank, type Seen, type Sides } from "./track.js";

export interface Move {
  startMs: number;
  endMs: number;
  durationMs: number;
  /** Between start and end, in px of the video and as a share of its width and height. */
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** Straight from start to end, and along the way. */
  distancePx: number;
  pathPx: number;
  /** Clock hand: 0 is up, 90 is right. */
  directionDeg: number;
  /** Largest distance from the straight line, as a share of its length. */
  bend: number;
  peakSpeedPxPerS: number;
  meanSpeedPxPerS: number;
  peakAtMs: number;
  scale?: { from: number; to: number };
  easing: EasingAnswer;
  suggestions?: ReturnType<typeof writeAs>;
  /** Not all of it was seen: why it is not known how it began or how it ended. */
  cut?: { start?: Cut; end?: Cut };
  /** It appears or vanishes while it moves: about how long it moves before it can be seen, or after that, ms. */
  faint?: { start?: number; end?: number };
  /** It goes round in a circle. Distance and easing then say nothing. */
  round?: { radiusPx: number; msPerTurn: number; turns: number; clockwise: boolean; x: number; y: number };
}
/** edge: partly outside the picture. hidden: out of sight, or not told apart. clip: it already or still moves at the end of what was read. */
export type Cut = "edge" | "hidden" | "clip";
/** It turns about a point that stays, at one end of it or in its middle. The movements are those of its far end, along the arc. */
export interface Turn {
  x: number;
  y: number;
  reachPx: number;
  longPx: number;
  widePx: number;
  /** Direction of its long side, with the clock: [ms, degrees]. */
  angles: [number, number][];
  moves: Move[];
}
export const degreesOf = (t: Turn, m: Move): number => Math.round(((m.distancePx / t.reachPx) * 1800) / Math.PI) / 10;
/** A change of size, with the side that stays where it is while it grows or shrinks. */
export interface Growth {
  startMs: number;
  endMs: number;
  durationMs: number;
  /** px of the video. */
  from: { width: number; height: number };
  to: { width: number; height: number };
  stays: { x: "left" | "middle" | "right"; y: "top" | "middle" | "bottom" };
  easing: EasingAnswer;
  suggestions?: ReturnType<typeof writeAs>;
  cut?: Move["cut"];
  faint?: Move["faint"];
}
export interface PathAnswer {
  moves: Move[];
  /** Changes of size that are clear of the measuring error. */
  sizes: Growth[];
  /** It turns, and does not travel. Then there are no moves and no sizes. `turns`: it seems to, but about which point is not known. */
  turn?: Turn;
  turns?: boolean;
  pauses: { startMs: number; endMs: number }[];
  /** Stretches without a position, with what was known about them. */
  gaps: { startMs: number; endMs: number; status: Seen["status"]; frames: number }[];
  /** Share of the frames in which it was clearly seen. */
  seen: number;
  /** Scatter of the position while it stood still, px. */
  noisePx: number;
  /** Positions thinned to those that a straight line between their neighbours would miss: [ms, x, y], x and y as shares. */
  path: [number, number, number][];
  size?: { width: number; height: number };
}

/** `held`: no frame was made for this moment, the one before was still on the screen. */
type Place = Seen & { x: number; y: number; width: number; height: number; held?: boolean };
const usable = (s: Seen) => s.status === "seen" && s.x !== undefined;
const sidesOf = (s: Place): Sides => ({ left: s.x - s.width / 2, right: s.x + s.width / 2, top: s.y - s.height / 2, bottom: s.y + s.height / 2 });
const SIDES = ["left", "right", "top", "bottom"] as const;
/** Sides that keep their place in all of these frames. */
const fixedIn = (list: readonly Place[], slack: number) => {
  const all = list.map(sidesOf);
  return Object.fromEntries(SIDES.map((k) => { const v = all.map((q) => q[k]).sort((a, b) => a - b); return [k, v[v.length - 1] - v[0] <= slack]; })) as Record<keyof Sides, boolean>;
};

/**
 * What the positions say when their neighbours are known too. Half covered, one side stays at what covers it.
 * Something that turns gets narrow from both sides, so its middle is still its middle.
 */
function cleared(list: readonly Seen[], slack: number): readonly Seen[] {
  const out = [...list];
  const fixed = fixedIn(list.filter(usable) as Place[], 1.5 * slack);
  for (let i = 0; i < list.length; i++) {
    if (list[i].status !== "partly-hidden" || list[i].width === undefined) continue;
    let j = i;
    while (j + 1 < list.length && list[j + 1].status === "partly-hidden" && list[j + 1].width !== undefined) j++;
    const [before, after] = [list[i - 1], list[j + 1]];
    if (before && after && usable(before) && usable(after)) {
      const run = list.slice(i - 1, j + 2) as Place[];
      const span = (axis: "x" | "y", size: "width" | "height") => {
        const most = Math.max(before[size]!, after[size]!);
        const lost = run.some((q) => q[size] < 0.8 * most);
        // A side that hardly moves while the other one does, over three frames: something covers it there.
        const held = [-0.5, 0.5].some((k) => run.some((_, n) => n >= 2 && [n - 1, n].every((m) => {
          const at = (q: Place, h: number) => q[axis] + h * q[size];
          const [one, two] = [Math.abs(at(run[m], k) - at(run[m - 1], k)), Math.abs(at(run[m], -k) - at(run[m - 1], -k))];
          return two > 0.8 && one < 0.25 * two;
        })));
        return { lost, held };
      };
      const [x, y] = [span("x", "width"), span("y", "height")];
      if (x.lost !== y.lost && !(x.lost ? x : y).held && run.length > 3) for (let k = i; k <= j; k++) out[k] = { ...out[k], status: "seen" };
    }
    i = j;
  }
  // Next to a gap its size changes because it goes behind something or out of the picture. Its middle is not known there.
  for (const step of [1, -1]) for (let i = step > 0 ? 0 : out.length - 1; i >= 0 && i < out.length; i += step) {
    const last = out[i - step];
    if (!usable(out[i]) || !last || usable(last) || list[i].status !== "seen") continue;
    const whole = median(out.slice(Math.max(0, i - 12), i + 13).filter(usable).map((q) => q.width! * q.height!))!;
    const now = out[i].width! * out[i].height!;
    const next = out[i + step];
    const full = (out.slice(...(step > 0 ? [i, i + 60] : [Math.max(0, i - 59), i + 1])).filter(usable) as Place[]).reduce<Place | undefined>((m, q) => (!m || q.width * q.height > m.width * m.height ? q : m), undefined);
    // It grows or shrinks where it stands, and that is all of it.
    if (full && last.status === "lost" && shrank(sidesOf(full), sidesOf(out[i] as Place), fixed, slack)) continue;
    if (now < 0.93 * whole && next && usable(next) && Math.abs(next.width! * next.height! - now) > 0.02 * whole) out[i] = { ...out[i], status: last.status === "lost" ? "partly-hidden" : last.status };
  }
  return out;
}

/**
 * A menu that opens is not there before it opens. Its first picture shows a part, and the frame before shows a
 * height of nothing at the side that stays. Only told when it is clear of a thing that appears half open.
 */
function fromNothing(list: readonly Seen[], slack: number): readonly Seen[] {
  const out = [...list];
  const all = list.filter(usable) as Place[];
  if (all.length < 5) return list;
  const fixed = fixedIn(all, 1.5 * slack);
  for (const step of [1, -1] as const) {
    const run = step > 0 ? all : [...all].reverse();
    const [one, two] = run;
    const at = list.indexOf(one);
    const before = [list[at - step], list[at - 2 * step]];
    if (one.faint !== undefined || !before[0] || list.slice(...(step > 0 ? [0, at] : [at + 1])).some((s) => s.status !== "lost")) continue;
    const full = run.slice(0, 60).reduce((m, q) => (q.width * q.height > m.width * m.height ? q : m));
    for (const [size, other, axis, a, b] of [["width", "height", "x", "left", "right"], ["height", "width", "y", "top", "bottom"]] as const) {
      const jump = one[size];
      if (fixed[a] === fixed[b] || Math.abs(one[other] / full[other] - 1) > 0.06 || jump > 0.6 * full[size] || jump > 2.5 * (two[size] - jump)) continue;
      const zero = { ...one, [size]: 0, [axis]: sidesOf(one)[fixed[a] ? a : b] };
      for (const [i, s] of before.entries()) if (s) out[at - (i + 1) * step] = { ...zero, t: s.t };
      break;
    }
  }
  return out;
}

/** How long it moved before it could be seen, when it appears out of nothing: its strength goes back to none in a line. */
function fadesFrom(list: readonly Seen[], i: number, step: 1 | -1): number | undefined {
  const run = list.slice(...(step > 0 ? [i, i + 4] : [Math.max(0, i - 3), i + 1])).filter((s) => s.x !== undefined);
  if (step < 0) run.reverse();
  const v = run.map((s) => s.faint ?? 1);
  if (run.length < 3 || v[0] > 0.5 || v.some((x, k) => k > 0 && x <= v[k - 1])) return undefined;
  const rate = (v[v.length - 1] - v[0]) / Math.abs(run[run.length - 1].t - run[0].t);
  return Math.round(v[0] / rate);
}

/** A time without frames that is longer than this many usual frames, and than LEAST_HOLE ms, is a hole. */
const HOLE_FRAMES = 3;
const LEAST_HOLE = 100;
/** Places for one hole, at most. */
const HELD = 40;

/**
 * A screen recorder makes no frame while nothing changes. In a hole between two frames the picture before it stayed
 * on the screen, so what was seen in it rested there, and that rest counts as seen. It does not when the thing was
 * on its way into the hole and is about as far on after it as that way would take it, or still goes on after it in
 * steps that are small beside what it went in the hole: then frames are missing, and what it did there is not known.
 * A thing that rested and is somewhere else after the hole has jumped in one frame. Where the frames are far apart
 * even while things move, a long time between two of them says nothing, and nothing is taken for a rest.
 */
function held(list: readonly Seen[], usual: number, video: { times?: readonly number[]; durationMs?: number }): readonly Seen[] {
  if (!(usual > 0) || usual > LEAST_HOLE || !list.length) return list;
  const hole = Math.max(HOLE_FRAMES * usual, LEAST_HOLE);
  const away = (a: Seen, b: Seen) => Math.hypot(b.x! - a.x!, b.y! - a.y!) + Math.hypot(b.width! - a.width!, b.height! - a.height!);
  const out: Seen[] = [];
  for (const [i, s] of list.entries()) {
    out.push(s);
    if (!usable(s)) continue;
    // After the last frame that was followed, only the file can say how long its picture stayed.
    const until = list[i + 1]?.t ?? (video.times ? (video.times.find((t) => t > s.t + 0.5) ?? video.durationMs) : undefined);
    if (until === undefined || until - s.t <= hole) continue;
    let first = i;
    while (first > 0 && i - first < 3 && usable(list[first - 1]) && s.t - list[first - 1].t <= hole) first--;
    const after = list.slice(i + 1, i + 8).find(usable);
    if (first < i && after && after.t - until < hole) {
      const speed = away(list[first], s) / (s.t - list[first].t);
      const gone = away(s, after);
      const then = list.slice(list.indexOf(after) + 1, i + 9).find(usable);
      // A slowing movement goes less far than its speed says. That it has not rested shows in how it goes on.
      const on = !!then && then.t - after.t < hole && away(after, then) > 0.5 && gone > 3 * away(after, then) + 1.5;
      if (speed * usual > 1 && gone > 1.5 && (on || gone > 0.35 * speed * (after.t - s.t))) continue;
    }
    // The last of them is one frame before the next, where a recording of every frame would have its last still one.
    const step = Math.max(usual, (until - s.t) / HELD);
    const times: number[] = [];
    for (let t = until - usual; t > s.t + 0.5 * usual; t -= step) times.push(t);
    for (const t of times.reverse()) out.push({ ...s, t, held: true } as Seen);
  }
  return out;
}

export function pathOf(raw: readonly Seen[], video: { width: number; height: number; times?: readonly number[]; durationMs?: number }): PathAnswer {
  // Sides are exact to about one px of the picture that was followed.
  const slack = Math.max(1, video.width / 480) * 1.5;
  const known = fromNothing(cleared(raw, slack), slack);
  const apart = known.slice(1).map((s, i) => s.t - known[i].t);
  const usual = median(apart) ?? 0;
  // The distance of the frames while things move. The middle one is no measure for that where most of the time is holes.
  const list = held(known, quantile(apart, 0.25) ?? 0, video);
  const all = list.filter(usable) as Place[];
  const gaps: PathAnswer["gaps"] = [];
  for (const [i, s] of list.entries()) {
    if (usable(s)) continue;
    const last = gaps[gaps.length - 1];
    if (last && list[i - 1] && !usable(list[i - 1]) && last.status === s.status) { last.endMs = s.t; last.frames++; }
    else gaps.push({ startMs: s.t, endMs: s.t, status: s.status, frames: 1 });
  }
  const seen = raw.length ? Math.round((raw.filter(usable).length / raw.length) * 1000) / 1000 : 0;
  if (all.length < 3) return { moves: [], sizes: [], pauses: [], gaps, seen, noisePx: 0, path: all.map((s) => at(s, video)) };
  const { stays, good } = anchored(all);
  const way = walk(good, list, gaps, usual, video, all);
  const spins = spinsInPlace(all);
  const stayed = () => (["x", "y"] as const).every((k) => Math.max(...all.map((s) => s[k])) - Math.min(...all.map((s) => s[k])) < 0.5 * median(all.map((s) => s.width))!);
  const turn = way.moves.some((m) => m.round) ? undefined : (turnOf(all, list, gaps, usual, video, slack) ?? (spins && stayed() ? true : undefined));
  if (turn) return { ...way, moves: [], sizes: [], ...(turn === true ? { turns: true } : { turn }), gaps, seen, path: thin(all, 0.004 * video.width).map((s) => at(s, video)) };
  // The same search on width and height in place of x and y: a change of size starts, ends and eases like a movement.
  const big = all.map((s) => ({ ...s, x: s.width, y: s.height }));
  const usualSize = { width: median(all.map((s) => s.width))!, height: median(all.map((s) => s.height))! };
  const least = Math.max(3, 0.08 * Math.max(usualSize.width, usualSize.height));
  // What goes round shows another side of its box all the time: that is no change of size.
  const sizes = spins || way.moves.some((m) => m.round) ? [] : walk(big, list, gaps, usual, { width: 1, height: 1 }).moves.filter((m) => m.distancePx >= least && (["start", "end"] as const).every((k) => m.cut?.[k] !== "hidden" || m.faint?.[k] !== undefined) && m.easing.observations >= 3).map((m): Growth => ({
    startMs: m.startMs, endMs: m.endMs, durationMs: m.durationMs,
    from: { width: m.from.x, height: m.from.y }, to: { width: m.to.x, height: m.to.y },
    stays, easing: m.easing, ...(m.suggestions ? { suggestions: m.suggestions } : {}), ...(m.cut ? { cut: m.cut } : {}), ...(m.faint ? { faint: m.faint } : {}),
  }));
  // While it grows its middle wobbles by a px or two. That is no movement of its own.
  const moves = way.moves.filter((m) => !sizes.some((g) => g.startMs < m.endMs && g.endMs > m.startMs && m.distancePx < 0.06 * Math.hypot(g.to.width - g.from.width, g.to.height - g.from.height)));
  return { ...way, moves, sizes, gaps, seen, path: thin(good, 0.004 * video.width).map((s) => at(s, video)), size: { width: round3(usualSize.width), height: round3(usualSize.height) } };
}

/**
 * The part of the thing whose place says where it is. A bar that grows to the right does not travel, although
 * its middle does, and a thing that is pressed flat on the ground stands where it stood. So from one frame to the
 * next, where the size changes and one side keeps its place, the thing keeps its place.
 */
function anchored(all: readonly Place[]): { stays: Growth["stays"]; good: Place[] } {
  const none = all.map(() => false);
  const along = (axis: "x" | "y", size: "width" | "height", pressed = none) => {
    const [low, high] = [Math.min(...all.map((s) => s[size])), Math.max(...all.map((s) => s[size]))];
    const still = { side: 0, off: all.map(() => 0), held: none };
    if (high - low < Math.max(3, 0.08 * high)) return still;
    const steps = all.slice(1).map((s, i) => {
      const [grown, moved] = [s[size] - all[i][size], s[axis] - all[i][axis]];
      const k = Math.abs(moved + 0.5 * grown) < Math.abs(moved - 0.5 * grown) ? 0.5 : -0.5;
      const held = Math.abs(grown) > Math.max(0.25, 0.004 * high) && Math.abs(moved) > 0.3 && Math.abs(moved + k * grown) < 0.4 * Math.abs(moved);
      return { grown, moved, k: held ? k : 0 };
    });
    // One such step can be chance. A stretch of them, with two others between them at most, cannot.
    const sum = { 0.5: 0, "-0.5": 0 } as Record<string, number>;
    for (let i = 0; i < steps.length; i++) {
      if (!steps[i].k) continue;
      let j = i;
      for (let n = i + 1; n < steps.length && n <= j + 3; n++) if (steps[n].k === steps[i].k) j = n;
      const own = steps.slice(i, j + 1);
      const { k } = steps[i];
      const way = own.reduce((n, q) => n + Math.abs(q.moved), 0);
      // Something that turns while it travels gets narrow too, and then no side stays.
      const drift = Math.abs(own.reduce((n, q) => n + q.moved + k * q.grown, 0));
      const stays = own.length > 2 && way >= 2 && drift < 0.2 * way;
      for (const q of own) q.k = stays ? k : 0;
      i = j;
    }
    // It stays for all of a change of size, there and back, or for none of it. Half of one, by a px more or less,
    // would give the same movement another way in the next clip.
    // Three steps together: a size that goes to and fro by a part of a px does not change.
    const sizing = (n: number) => Math.abs(steps.slice(Math.max(0, n - 1), n + 2).reduce((sum, q) => sum + q.grown, 0)) > Math.max(0.5, 0.01 * high);
    for (let i = 0; i < steps.length; i++) {
      if (!sizing(i)) continue;
      let j = i;
      for (let n = i + 1; n < steps.length && n <= j + 4; n++) if (sizing(n)) j = n;
      const own = steps.slice(i, j + 1);
      const k = own.find((q) => q.k)?.k ?? 0;
      // Before and after it can travel, and its size is then only known to a part of a px: it lands, or it takes off.
      const travels = (q: { grown: number; moved: number }) => Math.abs(q.moved) > 1.2 * Math.abs(q.grown);
      let [from, to] = [0, own.length];
      while (from < to && travels(own[from])) from++;
      while (to > from && travels(own[to - 1])) to--;
      const mid = own.slice(from, to);
      // A quarter of a px in each step is what a coded picture adds.
      if (mid.reduce((n, q) => n + Math.max(0, Math.abs(q.moved + k * q.grown) - 0.25), 0) > 0.15 * mid.reduce((n, q) => n + Math.abs(q.moved), 0)) for (const q of own) q.k = 0;
      i = j;
    }
    for (const q of steps) if (q.k) sum[String(q.k)] += Math.abs(q.moved);
    let off = 0;
    // What is pressed flat gets wider on both sides, and its middle is then only known to a part of that.
    const list = [0, ...steps.map((q, i) => (off -= q.k || (pressed[i + 1] && Math.abs(q.moved) < 0.1 * Math.abs(q.grown)) ? q.moved : 0))];
    const whole = steps.reduce((n, q) => n + (Math.abs(q.grown) > Math.max(0.25, 0.004 * high) ? Math.abs(q.moved) : 0), 0);
    const side = sum["0.5"] > sum["-0.5"] ? 0.5 : -0.5;
    return { side: Math.max(sum["0.5"], sum["-0.5"]) > 0.5 * whole ? side : 0, off: list, held: [false, ...steps.map((q) => q.k !== 0)] };
  };
  let [x, y] = [along("x", "width"), along("y", "height")];
  if (y.held.includes(true) && !x.held.includes(true)) x = along("x", "width", y.held);
  else if (x.held.includes(true) && !y.held.includes(true)) y = along("y", "height", x.held);
  return {
    stays: { x: x.side ? (x.side < 0 ? "left" : "right") : "middle", y: y.side ? (y.side < 0 ? "top" : "bottom") : "middle" },
    good: all.map((s, i) => ({ ...s, x: s.x + x.off[i], y: s.y + y.off[i] })),
  };
}

/** Movements and rests in a row of places. `raw` are the same places before a side that stays was taken into account. */
function walk(good: readonly Place[], list: readonly Seen[], gaps: PathAnswer["gaps"], usual: number, video: { width: number; height: number }, raw?: readonly Place[]): Pick<PathAnswer, "moves" | "pauses" | "noisePx"> {
  const steps = good.slice(1).map((s, i) => Math.hypot(s.x - good[i].x, s.y - good[i].y));
  // Codec noise moves a centre by a little even when nothing moves.
  // Measured against the line between its neighbours, so that a slow and steady movement is not taken for noise.
  const small = steps.slice(1).flatMap((d, i) => {
    // What was not filmed again has no noise of its own.
    if (d >= 0.6 || steps[i] >= 0.6 || good[i].held || good[i + 1].held || good[i + 2].held) return [];
    const [a, b, c] = [good[i], good[i + 1], good[i + 2]];
    const f = (b.t - a.t) / Math.max(1e-6, c.t - a.t);
    return [1.15 * Math.hypot(b.x - a.x - f * (c.x - a.x), b.y - a.y - f * (c.y - a.y))];
  });
  const noise = Math.max(0.12, small.length >= 4 ? 1.5 * (quantile(small, 0.8) ?? 0) : 0.25);
  // Moving: further than the noise over a short window, so that slow starts count too.
  // The window is a time: with many frames a second, a slow start moves less than the noise from one to the next.
  const w = Math.max(1, Math.min(6, Math.round(50 / Math.max(1, usual))));
  const still = good.map((c, i) => {
    const [a, b] = [good[Math.max(0, i - w)], good[Math.min(good.length - 1, i + w)]];
    // Also against the middle: where it turns back, both ends of the window are at the same place.
    return Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(b.x - c.x, b.y - c.y), Math.hypot(a.x - c.x, a.y - c.y)) < 2 * noise;
  });
  const parts: { a: number; z: number }[] = [];
  // A fast start can be further than the search goes, so one or two frames are lost and it is found again.
  // That is one movement with a hole, and not one that begins at the far side of the hole.
  // The same when something alike came close for a moment, and it goes on as it went before.
  const goesOn = (i: number) => {
    const [a, b, c, d] = [good[i - 2], good[i - 1], good[i], good[i + 1]];
    if (!a || !d || b.t - a.t > 1.6 * usual || d.t - c.t > 1.6 * usual) return false;
    const speed = (p: Place, q: Place) => ({ x: (q.x - p.x) / (q.t - p.t), y: (q.y - p.y) / (q.t - p.t) });
    const [u, v, w] = [speed(a, b), speed(b, c), speed(c, d)];
    const most = Math.max(Math.hypot(u.x, u.y), Math.hypot(w.x, w.y));
    return Math.hypot(v.x - (u.x + w.x) / 2, v.y - (u.y + w.y) / 2) < 0.35 * most && Math.hypot(u.x - w.x, u.y - w.y) < 0.6 * most;
  };
  const breaks = (i: number) => gaps.some((g) => g.startMs > good[i - 1].t && g.startMs < good[i].t && ((g.status !== "lost" && g.status !== "partly-hidden" && !(g.status === "ambiguous" && goesOn(i))) || good[i].t - good[i - 1].t > 3.2 * usual));
  for (let i = 0; i < good.length; i++) {
    if (still[i]) continue;
    let j = i;
    while (j + 1 < good.length && !breaks(j + 1) && (!still[j + 1] || (j + 2 < good.length && !still[j + 2] && !breaks(j + 2)))) j++;
    // The window reaches into the rest on both sides. That is given back.
    const near = (p: number, q: number) => Math.hypot(good[p].x - good[q].x, good[p].y - good[q].y) < noise;
    let [a, z] = [i, j];
    while (a + 1 < z && near(a + 1, i)) still[a++] = true;
    while (z - 1 > a && near(z - 1, j)) still[z--] = true;
    parts.push({ a, z });
    i = j;
  }
  // Where it turns back it hardly moves for a moment. That is no rest, and a swing back before the start belongs to the movement.
  for (let i = parts.length - 1; i > 0; i--) {
    const [p, q] = [parts[i - 1], parts[i]];
    const way = (u: { a: number; z: number }) => ({ x: good[u.z].x - good[u.a].x, y: good[u.z].y - good[u.a].y });
    const [u, v] = [way(p), way(q)];
    if (good[q.a].t - good[p.z].t < 100 && u.x * v.x + u.y * v.y < 0 && !Array.from({ length: q.a - p.z }, (_, k) => p.z + 1 + k).some(breaks)) parts.splice(i - 1, 2, { a: p.a, z: q.z });
  }
  const cutAt = (i: number, step: 1 | -1): Cut | undefined => {
    const next = good[i + step];
    if (next && !breaks(step > 0 ? i + 1 : i)) return undefined;
    const from = list.findIndex((q) => q.t === good[i].t);
    const beside = list[from + step];
    return !beside ? "clip" : beside.status === "edge" || list.slice(...(step > 0 ? [from + 1, from + 4] : [Math.max(0, from - 3), from])).some((q) => q.status === "edge") ? "edge" : "hidden";
  };
  const make = (a: number, z: number): Move => {
    const m = moveOf(good, a, z, noise, video, breaks);
    // Its curve ended well before, and what comes after that is next to nothing: something beside it changes, and the middle shifts.
    const over = m.easing.best && m.easing.verdict !== "unknown" ? m.easing.best.endMs + 2 * usual : Infinity;
    if (m.endMs - over > 0.1 * m.durationMs) {
      const e = good.findIndex((s) => s.t > over) - 1;
      if (e > a + 3 && e < z && Math.hypot(good[z].x - good[e].x, good[z].y - good[e].y) < 0.01 * m.distancePx) return make(a, e);
    }
    // Rest was seen beside it, or it turned back there: then nothing is missing.
    const [start, end] = [cutAt(a, -1), cutAt(z, 1)];
    if (!start && !end) return m;
    const { suggestions: _, ...rest } = m;
    const [first, last] = [start && fadesFrom(list, list.findIndex((q) => q.t === good[a].t), 1), end && fadesFrom(list, list.findIndex((q) => q.t === good[z].t), -1)];
    const faint = { ...(first !== undefined ? { start: first } : {}), ...(last !== undefined ? { end: last } : {}) };
    return { ...rest, cut: { ...(start ? { start } : {}), ...(end ? { end } : {}) }, ...(Object.keys(faint).length ? { faint } : {}) };
  };
  /** A fall and the hops after it, unless all of it is one known curve that bounces. */
  const hops = (u: { a: number; z: number }): { a: number; z: number }[] => {
    const first = u.z - u.a > 5 ? landing(good, u.a, u.z, noise) : undefined;
    if (first === undefined) return [u];
    const { easing } = moveOf(good, u.a, u.z, noise, video, breaks);
    if (easing.verdict !== "unknown" && easing.best?.id.startsWith("bounce")) return [u];
    // It can stay there for a while before it leaves again.
    let from = first;
    while (from + 3 < u.z && Math.hypot(good[from + 1].x - good[first].x, good[from + 1].y - good[first].y) < 2 * noise) from++;
    return [{ a: u.a, z: first }, ...turns(good, from, u.z, noise)];
  };
  const far = (p: { a: number; z: number }) => p.z > p.a && Math.hypot(good[p.z].x - good[p.a].x, good[p.z].y - good[p.a].y) >= Math.max(2, 5 * noise);
  const moves: Move[] = [];
  let last: { a: number; z: number } | undefined;
  for (const p of parts) {
    const ring = roundOf(good, p.a, p.z, noise);
    if (ring) {
      // A turn or more says all there is to know about it, also when it never stops.
      const { suggestions: _, cut, ...m } = make(p.a, p.z);
      const open = cut && (ring.turns < 1.1 || cut.start === "hidden" || cut.end === "hidden" || cut.start === "edge" || cut.end === "edge");
      moves.push({ ...m, ...(open ? { cut } : {}), round: ring });
      last = undefined;
      continue;
    }
    // Turning back is a new movement: a ball that goes there and back does not have one easing.
    for (const q of turns(good, p.a, p.z, noise).flatMap(hops).map((u) => (raw ? upright(raw, u) : u)).filter(far)) {
      const before = moves[moves.length - 1];
      if (last && before && !Array.from({ length: q.a - last.z }, (_, k) => last!.z + 1 + k).some(breaks)) {
        const [u, v] = [{ x: good[last.z].x - good[last.a].x, y: good[last.z].y - good[last.a].y }, { x: good[q.z].x - good[q.a].x, y: good[q.z].y - good[q.a].y }];
        const [m, n] = [Math.hypot(u.x, u.y), Math.hypot(v.x, v.y)];
        const same = (u.x * v.x + u.y * v.y) / (m * n) > 0.9;
        // The slow end of a curve can stand still for a few frames and then make its last small step, in whole px.
        const tail = same && n < 0.06 * m && before.easing.best && good[q.a].t < before.easing.best.endMs + 2 * usual;
        const head = same && m < 0.06 * n && good[q.a].t - good[last.z].t < 0.35 * (good[q.z].t - good[q.a].t);
        if (tail || head) { last = { a: last.a, z: q.z }; moves[moves.length - 1] = make(last.a, last.z); continue; }
      }
      moves.push(make(q.a, q.z));
      last = q;
    }
  }
  const pauses: PathAnswer["pauses"] = [];
  for (let i = 0; i < good.length; i++) {
    if (!still[i]) continue;
    let j = i;
    while (j + 1 < good.length && still[j + 1] && !breaks(j + 1)) j++;
    if (good[j].t - good[i].t >= 80) pauses.push({ startMs: good[i].t, endMs: good[j].t });
    i = j;
  }
  return { moves, pauses, noisePx: round3(noise) };
}

/** Whether a stretch goes round in a circle, for most of a turn at least. */
function roundOf(p: readonly Place[], a: number, z: number, noise: number): Move["round"] | undefined {
  const q = p.slice(a, z + 1);
  if (q.length < 8) return undefined;
  // Least squares of x² + y² + ux + vy + w = 0, around the mean so that the numbers stay small.
  const [mx, my] = [q.reduce((s, c) => s + c.x, 0) / q.length, q.reduce((s, c) => s + c.y, 0) / q.length];
  let [xx, yy, xy, xr, yr] = [0, 0, 0, 0, 0];
  for (const c of q) { const [x, y] = [c.x - mx, c.y - my]; const r = x * x + y * y; xx += x * x; yy += y * y; xy += x * y; xr += x * r; yr += y * r; }
  const d = 2 * (xx * yy - xy * xy);
  if (d < 1e-6) return undefined;
  const [cx, cy] = [(xr * yy - yr * xy) / d, (yr * xx - xr * xy) / d];
  const away = q.map((c) => Math.hypot(c.x - mx - cx, c.y - my - cy));
  const radius = away.reduce((s, r) => s + r, 0) / q.length;
  if (radius < 6 * noise || Math.sqrt(away.reduce((s, r) => s + (r - radius) ** 2, 0) / q.length) > 0.08 * radius) return undefined;
  let [turned, sum] = [0, 0];
  for (let i = 1; i < q.length; i++) {
    const [u, v] = [q[i - 1], q[i]].map((c) => Math.atan2(c.y - my - cy, c.x - mx - cx));
    const step = ((v - u + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
    turned += step;
    sum += Math.abs(step);
  }
  const turns = Math.abs(turned) / (2 * Math.PI);
  if (turns < 0.8 || sum > 1.1 * Math.abs(turned)) return undefined;
  return { radiusPx: round3(radius), msPerTurn: Math.round((q[q.length - 1].t - q[0].t) / turns), turns: Math.round(turns * 100) / 100, clockwise: turned > 0, x: round3(mx + cx), y: round3(my + cy) };
}

/**
 * Whether it turns about a point of its own: a needle about its foot, a bar about its middle. The box around it goes
 * from wide to tall then, and its middle goes along an arc, although nothing travels and nothing changes its size.
 * True: it turns, and no such point stays.
 */
function turnOf(all: readonly Place[], list: readonly Seen[], gaps: PathAnswer["gaps"], usual: number, video: { width: number; height: number }, slack: number): Turn | true | undefined {
  const p = all.filter((s) => s.axis);
  if (p.length < 6 || p.length < 0.8 * all.length) return undefined;
  const [long, wide] = (["long", "wide"] as const).map((k) => median(p.map((s) => s.axis![k]))!);
  // An arc that is drawn gets another direction too, but it gets longer with it.
  if (p.some((s) => Math.abs(s.axis!.long / long - 1) > 0.12)) return undefined;
  const angles = [p[0].axis!.angle];
  for (let i = 1; i < p.length; i++) {
    // The two ends look the same, so the nearer way round is meant.
    const step = ((((p[i].axis!.angle - p[i - 1].axis!.angle + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI) - Math.PI / 2;
    if (Math.abs(step) > 0.9) return undefined;
    angles.push(angles[i - 1] + step);
  }
  if (Math.max(...angles) - Math.min(...angles) < LEAST_TURN) return undefined;
  // The point on its long side, `d` px from its middle, that moves least.
  const mean = (v: readonly number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const [ux, uy] = [angles.map(Math.cos), angles.map(Math.sin)];
  const [mx, my, mu, mv] = [mean(p.map((s) => s.x)), mean(p.map((s) => s.y)), mean(ux), mean(uy)];
  const d = -mean(p.map((s, i) => (s.x - mx) * (ux[i] - mu) + (s.y - my) * (uy[i] - mv))) / mean(ux.map((u, i) => (u - mu) ** 2 + (uy[i] - mv) ** 2));
  const [x, y] = [mx + d * mu, my + d * mv];
  const off = Math.sqrt(mean(p.map((s, i) => (s.x + d * ux[i] - x) ** 2 + (s.y + d * uy[i] - y) ** 2)));
  // What travels further than it is long goes somewhere, and turns on the way.
  if (Math.abs(d) > 0.75 * long || off > Math.max(slack, 0.03 * long)) return Math.hypot(...(["x", "y"] as const).map((k) => Math.max(...p.map((s) => s[k])) - Math.min(...p.map((s) => s[k])))) < 1.2 * long ? true : undefined;
  const reachPx = Math.abs(d) + long / 2;
  const { moves } = walk(p.map((s, i) => ({ ...s, x: angles[i] * reachPx, y: 0, width: long, height: wide })), list, gaps, usual, video);
  return { x: round3(x), y: round3(y), reachPx: round3(reachPx), longPx: round3(long), widePx: round3(wide), angles: p.map((s, i) => [round3(s.t), round3((angles[i] * 180) / Math.PI)]), moves };
}
/**
 * A square or a gear that turns has no long side to go by. Its box gets larger and smaller while there is as much of
 * its colour as before, and when it stands straight it fills the box. What grows gets more of its colour with it.
 */
function spinsInPlace(all: readonly Place[]): boolean {
  const p = all.filter((s) => s.fill !== undefined && s.faint === undefined);
  if (p.length < 6 || p.length < 0.8 * all.length) return false;
  const range = (of: (s: Place) => number) => { const v = p.map(of); return [quantile(v, 0.05)!, quantile(v, 0.95)!]; };
  const [box, colour, fill] = [range((s) => s.width * s.height), range((s) => s.fill! * s.width * s.height), range((s) => s.fill!)];
  return box[1] > 1.35 * box[0] && colour[1] < 1.12 * colour[0] && fill[1] > 0.8;
}

/** Less than this can be a tilt on the way, radians. */
const LEAST_TURN = 0.26;

const at = (s: Seen, v: { width: number; height: number }): [number, number, number] => [Math.round(s.t), Math.round((s.x! / v.width) * 1000) / 1000, Math.round((s.y! / v.height) * 1000) / 1000];

/**
 * What crouches before it jumps, or gives way when it lands, moves its middle and comes back to the place where it
 * stood. That belongs to its size. The movement begins when it leaves that place for good, and ends when it first gets there.
 * With the same size all the time it is a swing, and that is a part of the curve.
 */
function upright(p: readonly Place[], m: { a: number; z: number }): { a: number; z: number } {
  const way = Math.hypot(p[m.z].x - p[m.a].x, p[m.z].y - p[m.a].y);
  const near = Math.max(2, 0.03 * way);
  const dip = (from: number, to: number, step: 1 | -1) => {
    const rest = p[from];
    const size = (q: Place) => Math.max(Math.abs(q.width / rest.width - 1), Math.abs(q.height / rest.height - 1));
    // A slow start is near that place for a while too. It has to go away and come back.
    let [best, most, out] = [from, 0, 0];
    for (let i = from + step; (to - i) * step > 0 && Math.abs(p[i].t - rest.t) < 0.5 * Math.abs(p[to].t - rest.t); i += step) {
      most = Math.max(most, size(p[i]));
      out = Math.max(out, Math.hypot(p[i].x - rest.x, p[i].y - rest.y));
      // It passes the place between two frames, so the line between them counts.
      const [b, c] = [p[i], p[i + step]];
      const [dx, dy] = [c.x - b.x, c.y - b.y];
      const f = Math.min(1, Math.max(0, ((rest.x - b.x) * dx + (rest.y - b.y) * dy) / (dx * dx + dy * dy || 1)));
      const off = Math.hypot(b.x + f * dx - rest.x, b.y + f * dy - rest.y);
      if (out > 3 && off < 0.5 * out && off <= near && most > 0.06 && size(b) < 0.5 * most) best = f > 0.5 ? i + step : i;
    }
    return best;
  };
  const [a, z] = [dip(m.a, m.z, 1), dip(m.z, m.a, -1)];
  return z - a >= 2 ? { a, z } : m;
}

/** A way back of less than this share of the way before or after it belongs to the same movement: a run-up, or an overshoot. */
const SMALL_TURN = 0.34;
/**
 * The movements in a stretch that turns back: every trip there and every trip back is one. All turning points count,
 * and not only the farthest, or of three equal hops a px of noise would choose which one ends the first movement.
 */
function turns(p: readonly { x: number; y: number }[], a: number, z: number, noise: number): { a: number; z: number }[] {
  let far = a;
  for (let i = a; i <= z; i++) if (Math.hypot(p[i].x - p[a].x, p[i].y - p[a].y) > Math.hypot(p[far].x - p[a].x, p[far].y - p[a].y)) far = i;
  const most = Math.hypot(p[far].x - p[a].x, p[far].y - p[a].y);
  const [ux, uy] = [(p[far].x - p[a].x) / (most || 1), (p[far].y - p[a].y) / (most || 1)];
  const legs = zigzag((i) => (p[i].x - p[a].x) * ux + (p[i].y - p[a].y) * uy, a, z, 6 * noise);
  if (legs.length > 1) return legs.flatMap((l) => turns(p, l.a, l.z, noise));
  // It can also come back on another way.
  const back = Math.hypot(p[z].x - p[far].x, p[z].y - p[far].y);
  if (far - a < 2 || z - far < 2 || back < Math.max(SMALL_TURN * most, 6 * noise)) return [{ a, z }];
  return [{ a, z: far }, ...turns(p, far, z, noise)];
}
/** From one turning point to the next. Small ones are taken into their neighbours, the smallest first, so that what fades out is judged by what is left. */
function zigzag(s: (i: number) => number, a: number, z: number, least: number): { a: number; z: number }[] {
  const ends = [a];
  let [low, high, way] = [a, a, 0];
  for (let i = a + 1; i <= z; i++) {
    if (s(i) > s(high)) high = i;
    if (s(i) < s(low)) low = i;
    if (way >= 0 && s(high) - s(i) >= least) { if (high > a) ends.push(high); [low, way] = [i, -1]; }
    else if (way <= 0 && s(i) - s(low) >= least) { if (low > a) ends.push(low); [high, way] = [i, 1]; }
  }
  if (ends[ends.length - 1] < z) ends.push(z);
  while (ends.length > 2) {
    const long = ends.slice(1).map((e, i) => Math.abs(s(e) - s(ends[i])));
    const small = long.flatMap((v, i) => (v < Math.max(least, SMALL_TURN * Math.max(long[i - 1] ?? 0, long[i + 1] ?? 0)) || ends[i + 1] - ends[i] < 2 ? [{ v, i }] : [])).sort((x, y) => x.v - y.v)[0];
    if (!small) break;
    if (small.i === 0) ends.splice(1, 1);
    else if (small.i === long.length - 1) ends.splice(small.i, 1);
    else ends.splice(small.i, 2);
  }
  return ends.slice(1).map((e, i) => ({ a: ends[i], z: e }));
}

/**
 * What falls and hops once or twice gets to its end, leaves it and comes back to the same place. A curve that swings
 * past its end does not do that. Undefined when it gets there once. `first`: where it is there for the first time.
 */
function landing(p: readonly Place[], a: number, z: number, noise: number): number | undefined {
  const [dx, dy] = [p[z].x - p[a].x, p[z].y - p[a].y];
  const way = Math.hypot(dx, dy);
  const left = (i: number) => ((p[z].x - p[i].x) * dx + (p[z].y - p[i].y) * dy) / way;
  // Pressed flat its middle is somewhere else, by half of what its size changes.
  const near = (i: number) => Math.max(1, 3 * noise, 0.02 * way) + 0.55 * Math.max(Math.abs(p[i].width - p[z].width), Math.abs(p[i].height - p[z].height));
  let first: number | undefined;
  let out = 0;
  for (let i = a; i <= z; i++) {
    if (left(i) < -near(i)) return undefined;
    if (first === undefined) { if (left(i) <= near(z)) first = i; } else out = Math.max(out, left(i) - near(i));
  }
  if (first === undefined || out < Math.max(2 * near(z), 6 * noise, 0.06 * way)) return undefined;
  // The very moment at which it is there, and not the first frame that is near.
  while (first + 1 < z && left(first) > noise && left(first + 1) < left(first)) first++;
  return first - a >= 2 && z - first >= 3 ? first : undefined;
}

/** Pictures further apart than this, ms, do not show how a thing gets from one place to the next. */
const SPARSE = 150;

function moveOf(p: readonly (Seen & { x: number; y: number; width: number; height: number })[], a: number, z: number, noise: number, video: { width: number; height: number }, breaks: (i: number) => boolean): Move {
  const [s, e] = [p[a], p[z]];
  const [dx, dy] = [e.x - s.x, e.y - s.y];
  const straight = Math.hypot(dx, dy);
  let along = 0;
  let bend = 0;
  const way: number[] = [0];
  for (let i = a + 1; i <= z; i++) {
    along += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
    way.push(along);
    bend = Math.max(bend, Math.abs((p[i].x - s.x) * dy - (p[i].y - s.y) * dx) / straight / straight);
  }
  const curved = bend > 0.06;
  // On a straight way the progress is signed, so that going past the end shows. On a bent one it is the way covered.
  const progress = (i: number) => (curved ? (i <= a ? 0 : i >= z ? 1 : way[i - a] / along) : ((p[i].x - s.x) * dx + (p[i].y - s.y) * dy) / straight / straight);
  let [i0, i1] = [a, z];
  // A curve that ends slowly goes on after the last visible step, so enough of the rest has to be known.
  const rest = (i: number, n: number) => n < 5 || Math.abs(p[i].t - (i < a ? s.t : e.t)) < 0.9 * (e.t - s.t);
  while (i0 > 0 && !breaks(i0) && rest(i0 - 1, a - i0) && Math.hypot(p[i0 - 1].x - s.x, p[i0 - 1].y - s.y) < Math.max(2, 5 * noise)) i0--;
  while (i1 < p.length - 1 && !breaks(i1 + 1) && rest(i1 + 1, i1 - z) && Math.hypot(p[i1 + 1].x - e.x, p[i1 + 1].y - e.y) < Math.max(2, 5 * noise)) i1++;
  const points = p.slice(i0, i1 + 1).map((q, i) => ({ t: q.t, p: progress(i0 + i) }));
  let easing = fitEasing(points, noise / straight, { before: a - i0 >= 1, after: i1 - z >= 1 });
  // With pictures this far apart while it moves, steps() lie on a straight line and would be read as linear.
  const apart = median(p.slice(a + 1, z + 1).map((q, i) => q.t - p[a + i].t)) ?? 0;
  if (apart > SPARSE && easing.verdict !== "unknown") easing = { verdict: "unknown", alternatives: [], observations: easing.observations, noise: easing.noise, why: `It is seen in only ${z - a + 1} pictures, about ${Math.round(apart)} ms apart: a glide and a row of jumps look the same in them.` };
  let peak = { v: 0, t: s.t };
  for (let i = a + 1; i <= z; i++) { const v = Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y) / Math.max(1, p[i].t - p[i - 1].t); if (v > peak.v) peak = { v, t: (p[i].t + p[i - 1].t) / 2 }; }
  const area = (q: { width: number; height: number }) => Math.sqrt(q.width * q.height);
  const grown = area(e) / area(s);
  const ms = e.t - s.t;
  const point = (q: { x: number; y: number }) => ({ x: round3(q.x / video.width), y: round3(q.y / video.height) });
  return {
    startMs: s.t, endMs: e.t, durationMs: round3(ms), from: point(s), to: point(e),
    distancePx: round3(straight), pathPx: round3(along), directionDeg: Math.round(((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360), bend: round3(bend),
    peakSpeedPxPerS: Math.round(peak.v * 1000), meanSpeedPxPerS: Math.round((along / Math.max(1, ms)) * 1000), peakAtMs: round3(peak.t),
    ...(Math.abs(grown - 1) > 0.06 ? { scale: { from: 1, to: round3(grown) } } : {}),
    easing,
    // A straight tween makes no arc, and no way that winds back on itself.
    ...(easing.best && easing.verdict !== "unknown" && along < 2 * straight && bend < 0.1 ? { suggestions: writeAs(easing.best) } : {}),
  };
}

/** Keeps the points that matter for the shape of the path in space and time. */
function thin<T extends { t: number; x: number; y: number }>(p: readonly T[], tolerance: number): T[] {
  if (p.length < 3) return [...p];
  const [a, z] = [p[0], p[p.length - 1]];
  let [most, at] = [0, 0];
  for (let i = 1; i < p.length - 1; i++) {
    const k = (p[i].t - a.t) / Math.max(1e-6, z.t - a.t);
    const d = Math.hypot(p[i].x - a.x - k * (z.x - a.x), p[i].y - a.y - k * (z.y - a.y));
    if (d > most) [most, at] = [d, i];
  }
  return most <= tolerance ? [a, z] : [...thin(p.slice(0, at + 1), tolerance).slice(0, -1), ...thin(p.slice(at), tolerance)];
}
