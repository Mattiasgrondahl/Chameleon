// How the whole picture moves: shift, zoom and turn between frames, from many small patches that have to agree.
// It is about the picture, not about a camera in a room: walking sideways and turning look alike here, and that
// is said instead of guessed.
import type { Rect } from "../types.js";
import { median, quantile } from "../scene/common.js";
import { fitEasing, writeAs, type EasingAnswer } from "./easing.js";
import { round3, type Picture } from "./open.js";
import { pathOf, type Move } from "./path.js";
import { grayOf, MOVED, wholeShift, type Gray } from "./signal.js";
import { sameView, say } from "./timeline.js";

/** Width of the pictures it is made for. */
export const CAMERA_WIDTH = 240;
const HALF = 5;
/** Mean change of a px (0 to 255) from which on two pictures are unlike each other. */
const UNLIKE = 18;
/** So long can something hide the picture, as a flash does, before it is taken for another picture. */
const AWAY_MS = 1200;
/** Whether one way goes on about as fast as the way before it, at the middle and at the edge of the picture. */
function keepsPace(a: Similar, aMs: number, b: Similar, bMs: number, width: number): boolean {
  const k = bMs / aMs;
  const edge = width / 2;
  const [was, off] = [Math.hypot(a.dx, a.dy) + edge * (Math.abs(Math.log(a.zoom)) + Math.abs(a.turn)), Math.hypot(b.dx - k * a.dx, b.dy - k * a.dy) + edge * (Math.abs(Math.log(b.zoom) - k * Math.log(a.zoom)) + Math.abs(b.turn - k * a.turn))];
  return off <= k * 0.4 * was + 1;
}
/** So many frames in a row that could not be followed are filled in, when the frame after them fits the one before. */
const MOST_LOST = 2;
/** Shortest shift that is told, as a share of the width: about one px of the pictures it works with, and two beside a zoom, a turn or a shake, which leave a little of their own. */
const LEAST_WAY = { alone: 0.004, beside: 0.008 };
/** Two places that match at least this well (0 to 1) can be taken for each other. */
const ALIKE = 0.7;
/** A zoom (as a logarithm) or a turn (radians) that changes by less in a fifth of a second is none. */
const LEAST_CHANGE = 0.0015;

/** Maps a point of one picture to the other: scaled and turned around the middle, then shifted. */
export interface Similar {
  dx: number;
  dy: number;
  zoom: number;
  /** Radians, clockwise on the screen. */
  turn: number;
}
export interface CameraPoint extends Similar {
  t: number;
  /** Share of the patches that agree. */
  agree: number;
  known: boolean;
  cut?: boolean;
  /** The same picture, moved too far to be followed. */
  fast?: boolean;
  /** There is too little structure in it, or in the picture before it. */
  thin?: boolean;
  /** Something covered the picture, a flash for example, and it came back at its old place. */
  hidden?: boolean;
  /** The way from an earlier frame to this one, and which frame of the list that is. */
  step?: Similar;
  from?: number;
}

interface Patch {
  x: number;
  y: number;
  v: Float32Array;
  norm: number;
}
const N = (2 * HALF + 1) ** 2;
function patchAt(g: Gray, x: number, y: number): Patch | undefined {
  if (x < HALF || y < HALF || x >= g.width - HALF || y >= g.height - HALF) return undefined;
  const v = new Float32Array(N);
  let s = 0;
  for (let j = -HALF, k = 0; j <= HALF; j++) for (let i = -HALF; i <= HALF; i++, k++) s += v[k] = g.v[(y + j) * g.width + x + i];
  let ss = 0;
  for (let k = 0; k < N; k++) ss += (v[k] -= s / N) ** 2;
  return { x, y, v, norm: Math.sqrt(ss) };
}
function ncc(p: Patch, g: Gray, x: number, y: number): number {
  if (x < HALF || y < HALF || x >= g.width - HALF || y >= g.height - HALF) return -1;
  let [s, ss, sp] = [0, 0, 0];
  for (let j = -HALF, k = 0; j <= HALF; j++) for (let i = -HALF; i <= HALF; i++, k++) {
    const q = g.v[(y + j) * g.width + x + i];
    s += q; ss += q * q; sp += q * p.v[k];
  }
  const n = Math.sqrt(Math.max(0, ss - (s * s) / N));
  return n < 1 ? -1 : sp / (n * p.norm);
}

/** With fewer patches than this a picture has too little structure. */
const LEAST_PATCHES = 12;
/** So many are enough to do without the weak ones. */
const ENOUGH = 24;
/** Least contrast of a patch, and least structure across its strongest edge. A soft wall has only weak ones. Beside strong ones they would only add noise. */
const [STRONG, WEAK] = [{ norm: 30, corner: 1500 }, { norm: 10, corner: 150 }];

/** Patches with structure in both directions, spread over the picture. An edge alone could slide along itself. */
function patches(g: Gray): Patch[] {
  const strong = patchesOf(g, STRONG);
  return strong.length >= ENOUGH ? strong : patchesOf(g, WEAK);
}
function patchesOf(g: Gray, least: typeof STRONG): Patch[] {
  const out: Patch[] = [];
  const [nx, ny] = [14, 8];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let best: { p: Patch; q: number } | undefined;
    for (const [ox, oy] of [[0.3, 0.3], [0.7, 0.3], [0.5, 0.5], [0.3, 0.7], [0.7, 0.7]]) {
      const [x, y] = [Math.round(((i + ox) * g.width) / nx), Math.round(((j + oy) * g.height) / ny)];
      const p = patchAt(g, x, y);
      if (!p || p.norm < least.norm) continue;
      let [xx, yy, xy] = [0, 0, 0];
      for (let b = -HALF + 1; b < HALF; b++) for (let a = -HALF + 1; a < HALF; a++) {
        const k = (y + b) * g.width + x + a;
        const [gx, gy] = [g.v[k + 1] - g.v[k - 1], g.v[k + g.width] - g.v[k - g.width]];
        xx += gx * gx; yy += gy * gy; xy += gx * gy;
      }
      const q = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
      if (q > least.corner && (!best || q > best.q)) best = { p, q };
    }
    if (best) out.push(best.p);
  }
  return out;
}

interface Pair {
  patch: Patch;
  /** How well it matched, 0 to 1. */
  fits: number;
  x: number;
  y: number;
  u: number;
  v: number;
}
const apply = (m: Similar, x: number, y: number) => ({ u: m.dx + m.zoom * (Math.cos(m.turn) * x - Math.sin(m.turn) * y), v: m.dy + m.zoom * (Math.sin(m.turn) * x + Math.cos(m.turn) * y) });

/** The way back. */
const inverse = (m: Similar): Similar => { const b = { dx: 0, dy: 0, zoom: 1 / m.zoom, turn: -m.turn }; const p = apply(b, -m.dx, -m.dy); return { ...b, dx: p.u, dy: p.v }; };
function solve(list: readonly Pick<Pair, "x" | "y" | "u" | "v">[]): Similar | undefined {
  const n = list.length;
  if (n < 2) return undefined;
  const mean = (f: (p: (typeof list)[number]) => number) => list.reduce((s, p) => s + f(p), 0) / n;
  const [mx, my, mu, mv] = [mean((p) => p.x), mean((p) => p.y), mean((p) => p.u), mean((p) => p.v)];
  let [a, b, d] = [0, 0, 0];
  for (const p of list) {
    const [x, y, u, v] = [p.x - mx, p.y - my, p.u - mu, p.v - mv];
    a += x * u + y * v; b += x * v - y * u; d += x * x + y * y;
  }
  if (d < 1) return undefined;
  const [zoom, turn] = [Math.hypot(a, b) / d, Math.atan2(b, a)];
  const [c, s] = [Math.cos(turn) * zoom, Math.sin(turn) * zoom];
  return { dx: mu - (c * mx - s * my), dy: mv - (s * mx + c * my), zoom, turn };
}

/** How far is searched, px. Even, so that the place it is expected at is among the steps of two. In fine texture a hit next to it leads astray. */
const [NEAR, FAR] = [6, 14];

/** From picture `a` to `b`. `guess` is where the last frame was, so only a small way has to be searched. `sure`: share of the patches that found the right place by themselves. */
function between(a: Gray, list: readonly Patch[], b: Gray, guess: Similar, reach: number): { m: Similar; agree: number; sure: number; off: Pair[]; error: number } | undefined {
  const [cx, cy] = [a.width / 2, a.height / 2];
  const pairs: Pair[] = [];
  let asked = 0;
  for (const p of list) {
    const g = apply(guess, p.x + 0.5 - cx, p.y + 0.5 - cy);
    const [gx, gy] = [Math.round(g.u + cx - 0.5), Math.round(g.v + cy - 0.5)];
    if (gx < HALF || gy < HALF || gx >= b.width - HALF || gy >= b.height - HALF) continue;
    asked++;
    let best = { x: 0, y: 0, v: -1 };
    for (let y = gy - reach; y <= gy + reach; y += 2) for (let x = gx - reach; x <= gx + reach; x += 2) { const v = ncc(p, b, x, y); if (v > best.v) best = { x, y, v }; }
    for (const step of [1, 1]) { const c = best; for (let y = -step; y <= step; y++) for (let x = -step; x <= step; x++) { const v = ncc(p, b, c.x + x, c.y + y); if (v > best.v) best = { x: c.x + x, y: c.y + y, v }; } }
    if (best.v < 0.75) continue;
    const top = (l: number, r: number) => { const d = l + r - 2 * best.v; return d < -1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / d)) : 0; };
    pairs.push({ patch: p, fits: best.v, x: p.x + 0.5 - cx, y: p.y + 0.5 - cy, u: best.x + top(ncc(p, b, best.x - 1, best.y), ncc(p, b, best.x + 1, best.y)) + 0.5 - cx, v: best.y + top(ncc(p, b, best.x, best.y - 1), ncc(p, b, best.x, best.y + 1)) + 0.5 - cy });
  }
  if (pairs.length < 8) return undefined;
  // Every pair of patches proposes a movement. The one that most patches agree with is the background's.
  const off = (m: Similar, p: Pair) => { const q = apply(m, p.x, p.y); return Math.hypot(q.u - p.u, q.v - p.v); };
  let top: { m: Similar; n: number } | undefined;
  for (let i = 0; i < pairs.length; i++) for (let k = 1; k <= 6; k++) {
    const j = (i + Math.floor((k * pairs.length) / 7) + k) % pairs.length;
    if (Math.hypot(pairs[i].x - pairs[j].x, pairs[i].y - pairs[j].y) < 0.2 * a.width) continue;
    const m = solve([pairs[i], pairs[j]]);
    if (!m || m.zoom < 0.7 || m.zoom > 1.4) continue;
    const n = pairs.filter((p) => off(m, p) < 0.9).length;
    if (!top || n > top.n) top = { m, n };
  }
  if (!top) return undefined;
  let m = top.m;
  for (let round = 0; round < 3; round++) m = solve(pairs.filter((p) => off(m, p) < 0.8)) ?? m;
  // Windows and rows look alike, so a neighbour can match a little better than the right place, which lies between
  // two px. A patch that fits nearly as well where the background says it is, is a part of the background. One that
  // fits there a little, or was led to a place that looked like it from the start, says nothing at all. A px or two
  // beside it is no such mistake: that part of the scene is nearer or further away.
  const near = (p: Pair, g: Gray, at: { u: number; v: number }) => {
    const [x, y] = [Math.round(at.u + cx - 0.5), Math.round(at.v + cy - 0.5)];
    let best = -1;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) best = Math.max(best, ncc(p.patch, g, x + i, y + j));
    return best;
  };
  const back = inverse(m);
  const sure = pairs.filter((p) => off(m, p) < 0.8).length / asked;
  const told = pairs.filter((p) => {
    if (off(m, p) < 3) return true;
    const q = apply(m, p.x, p.y);
    const there = near(p, b, q);
    if (there >= Math.max(0.75, p.fits - 0.12)) { [p.u, p.v] = [q.u, q.v]; return true; }
    return there < ALIKE && near(p, a, apply(back, p.u, p.v)) < ALIKE;
  });
  asked -= pairs.length - told.length;
  const own = told.filter((p) => off(m, p) < 0.8);
  // Patches in one corner agree with a thing in that corner, not with the whole picture.
  const parts = new Set(own.map((p) => (p.x < 0 ? 0 : 1) + (p.y < 0 ? 0 : 2)));
  if (own.length < 8 || own.length < 0.4 * asked || parts.size < 3) return undefined;
  // At the sides of a turning camera the picture moves further than in the middle. That is no thing in front.
  const aside = 2 + 0.15 * Math.hypot(m.dx, m.dy);
  return { m, agree: own.length / asked, sure, off: told.filter((p) => off(m, p) > aside), error: median(own.map((p) => off(m, p))) ?? 0 };
}

const chain = (a: Similar, b: Similar): Similar => { const p = apply(b, a.dx, a.dy); return { dx: p.u, dy: p.v, zoom: a.zoom * b.zoom, turn: a.turn + b.turn }; };
const NONE: Similar = { dx: 0, dy: 0, zoom: 1, turn: 0 };

/** Patches that move together, but not with the background. `way`: how far they left the place the background gives them, in px of the small picture. */
interface Other { t: number; box: Rect; share: number; way: { x: number; y: number } }

/** Feed it the frames in order, CAMERA_WIDTH wide. */
export class CameraTracker {
  readonly list: CameraPoint[] = [];
  /** Patches that together moved another way than the rest: things in front, by frame. */
  readonly others: Other[] = [];
  /** The last picture that could be followed, and the frame after it. It can come back after a flash. */
  private good?: { key: NonNullable<CameraTracker["key"]>; step: Similar; from: number; at: number; covered: Set<number> };
  /** `first`: how many patches agreed right after this picture. With much grain that is never many. */
  private key?: { g: Gray; list: Patch[]; first?: number };
  /** From the key picture to the last frame that was followed, and which frame that was. */
  private lastStep: Similar = NONE;
  private lastAt = 0;
  private before?: Gray;
  private seen?: Picture;

  feed(p: Picture): void {
    const was = this.seen;
    this.seen = p;
    const g = grayOf(p);
    const last = this.list[this.list.length - 1];
    if (!this.key) {
      this.key = { g, list: patches(g) };
      const known = this.key.list.length >= LEAST_PATCHES;
      this.list.push({ t: p.t, ...NONE, agree: 1, known, ...(known ? {} : { thin: true }) });
      this.before = g;
      return;
    }
    /** From here on the list has a few lost frames, and the way across them can be measured. */
    let fill: number | undefined;
    const rekey = () => { this.key = { g, list: patches(g) }; this.lastStep = NONE; };
    if (this.good && p.t - this.list[this.good.from].t > AWAY_MS) this.good = undefined;
    if (this.good) {
      // The picture from before is there again: that was a flash or something in the way, and no cut.
      const { key, step, from, at } = this.good;
      const well = (x: ReturnType<typeof between>) => x && x.sure >= Math.min(0.6, 0.9 * (key.first ?? 1));
      let back = between(key.g, key.list, g, step, FAR);
      if (!well(back) && this.list.length - from <= MOST_LOST && this.list[at].step) {
        // It can have gone on as before.
        const [a, b] = [this.list[this.list[at].from!], this.list[at]];
        const k = (p.t - b.t) / (b.t - a.t);
        back = between(key.g, key.list, g, chain(step, { ...NONE, dx: k * b.step!.dx, dy: k * b.step!.dy }), FAR);
        if (well(back)) this.good.step = back!.m;
      }
      if (well(back)) {
        if (this.list.length - from <= MOST_LOST && !this.good.covered.size && !this.list.slice(from).some((q) => q.cut || q.thin)) fill = from;
        for (const q of this.list.slice(this.good.from)) { q.known = false; q.hidden = this.good.covered.has(q.t); delete q.cut; delete q.fast; }
        this.key = this.good.key;
        this.lastStep = this.good.step;
        this.lastAt = this.good.at;
        this.good = undefined;
      }
    }
    if (this.good && meanDifference(this.good.key.g, g) > UNLIKE) this.good.covered.add(p.t);
    // A fast start is further than the search goes from the last place, so a rough whole shift is tried too.
    // Close by comes first: further away, rows of windows match one window further on.
    let r = between(this.key.g, this.key.list, g, this.lastStep, NEAR);
    const s = r && r.sure >= 0.6 ? NONE : wholeShift(this.before!, g);
    for (const guess of [this.lastStep, chain(this.lastStep, { ...NONE, dx: s.dx, dy: s.dy })]) {
      if (r && r.sure >= 0.6) break;
      const again = between(this.key.g, this.key.list, g, guess, FAR);
      if (again && (!r || again.sure > r.sure)) r = again;
    }
    if (!r) {
      const unlike = this.key.list.length >= LEAST_PATCHES && meanDifference(this.before!, g) > UNLIKE;
      // The same view in other colours, as when a page turns dark, has not moved. A cut stays unlike however the picture is shifted. A fast pan does not.
      const kind = !unlike ? {} : sameView(was!, p) ? { hidden: true } : ((w) => (w.left >= MOVED ? { cut: true } : Math.hypot(w.dx, w.dy) > NEAR ? { fast: true } : {}))(wholeShift(this.before!, g));
      const { dx, dy, zoom, turn } = last;
      if (last.known) this.good ??= { key: this.key, step: this.lastStep, from: this.list.length, at: this.lastAt, covered: new Set(meanDifference(this.key.g, g) > UNLIKE ? [p.t] : []) };
      const thin = this.key.list.length;
      rekey();
      this.list.push({ t: p.t, dx, dy, zoom, turn, agree: 0, known: false, ...kind, ...(Math.min(thin, this.key.list.length) < LEAST_PATCHES ? { thin: true } : {}) });
      this.lastAt = this.list.length - 1;
    } else {
      const step = chain(inverse(this.lastStep), r.m);
      const was = this.list[this.lastAt];
      // How far the middle of the picture went. Seen from the first picture, a zoom would make an earlier shift larger.
      this.list.push({ t: p.t, dx: was.dx + step.dx, dy: was.dy + step.dy, zoom: was.zoom * step.zoom, turn: was.turn + step.turn, agree: r.agree, known: true, step, from: this.lastAt });
      // Rows of alike things can match at a wrong place. So the way across must go on about as fast as the way before.
      if (fill !== undefined && was.step && keepsPace(was.step, was.t - this.list[was.from!].t, step, p.t - was.t, g.width)) for (const q of this.list.slice(fill, -1)) {
        const k = (q.t - was.t) / (p.t - was.t);
        const part = { dx: k * step.dx, dy: k * step.dy, zoom: step.zoom ** k, turn: k * step.turn };
        Object.assign(q, { dx: was.dx + part.dx, dy: was.dy + part.dy, zoom: was.zoom * part.zoom, turn: was.turn + part.turn, agree: r.agree, known: true, step: part, from: this.lastAt });
      }
      this.lastStep = r.m;
      this.lastAt = this.list.length - 1;
      const { front, way } = together(r.off, r.m);
      if (front.length >= 3) {
        const xs = front.map((q) => q.u + g.width / 2).sort((a, b) => a - b);
        const ys = front.map((q) => q.v + g.height / 2).sort((a, b) => a - b);
        const cut = (l: number[]) => [quantile(l, 0.1)!, quantile(l, 0.9)!];
        const [[x0, x1], [y0, y1]] = [cut(xs), cut(ys)];
        this.others.push({ t: p.t, box: { x: (x0 - HALF) / g.width, y: (y0 - HALF) / g.height, width: (x1 - x0 + 2 * HALF) / g.width, height: (y1 - y0 + 2 * HALF) / g.height }, share: front.length / this.key.list.length, way });
      }
      // Each new key picture adds a small error. Over moving water one after the other would add up to a drift of a view that rests.
      const rests = Math.hypot(r.m.dx, r.m.dy) < 0.5 && Math.abs(Math.log(r.m.zoom)) < 0.004 && Math.abs(r.m.turn) < 0.004;
      if (Math.hypot(r.m.dx, r.m.dy) > 0.14 * g.width || Math.abs(Math.log(r.m.zoom)) > 0.09 || Math.abs(r.m.turn) > 0.1 || r.sure < Math.min(rests ? 0.45 : 0.6, 0.8 * (this.key.first ??= r.sure))) rekey();
    }
    this.before = g;
  }
}

/** The largest group of patches that move alike, beside the background. Wrong matches scatter and make no group. */
function together(off: readonly Pair[], m: Similar): { front: Pair[]; way: { x: number; y: number } } {
  const own = off.map((p) => { const q = apply(m, p.x, p.y); return { p, x: p.u - q.u, y: p.v - q.v }; });
  let best: typeof own = [];
  for (const a of own) {
    const alike = own.filter((b) => Math.hypot(a.x - b.x, a.y - b.y) < 1 + 0.15 * Math.hypot(a.x, a.y));
    if (alike.length > best.length) best = alike;
  }
  return { front: best.map((b) => b.p), way: { x: median(best.map((b) => b.x)) ?? 0, y: median(best.map((b) => b.y)) ?? 0 } };
}

function meanDifference(a: Gray, b: Gray): number {
  let s = 0;
  for (let i = 0; i < a.v.length; i++) s += Math.abs(a.v[i] - b.v[i]);
  return s / a.v.length;
}

export interface CameraAnswer {
  verdict: "still" | "moves" | "unknown";
  /** Too slow to say when it begins and ends, but at the end the picture is somewhere else. */
  drift?: { px: number; zoom: number; degrees: number };
  /** What the picture as a whole does. In a video this can come from a camera or from everything in it moving. */
  shifts: Move[];
  zooms: { startMs: number; endMs: number; from: number; to: number; easing: EasingAnswer; suggestions?: ReturnType<typeof writeAs> }[];
  turns: { startMs: number; endMs: number; degrees: number }[];
  /** `endMs`: until the swing is lost in the noise. `halfAfterMs`: in this time it falls to half its strength. Without it, the shake does not die away. */
  shakes: { startMs: number; endMs: number; amplitudePx: number; perSecond: number; halfAfterMs?: number }[];
  /** Zoom and turn seen during a shift that are no larger than what perspective alone does. They are not counted as such. */
  slight?: { zoom: number; degrees: number };
  cuts: number[];
  /** `tooFast`: each frame was too unlike the one before to be followed. */
  unknown: { startMs: number; endMs: number; frames: number; tooFast?: boolean }[];
  /** Largest thing that moves another way than the background. */
  foreground?: { fromMs: number; toMs: number; box: Rect };
  /** Total movement, thinned: [ms, x, y as shares of the picture, zoom, degrees]. */
  path: [number, number, number, number, number][];
  known: number;
  why?: string;
}

/**
 * A zoom towards one side moves the middle as well, and more the closer it gets. Within one zoom or turn the shift is
 * therefore counted from where that began, as a program writes it: move so far, then scale around the middle.
 */
function placed(list: readonly CameraPoint[]): CameraPoint[] {
  const out = list.map((p) => ({ ...p }));
  const within: Similar[] = list.map(() => NONE);
  if (list.length < 3) return out;
  const parts = [list.map((p) => ({ t: p.t, v: Math.log(p.zoom) })), list.map((p) => ({ t: p.t, v: p.turn }))].flatMap((v) => runs(v, LEAST_CHANGE)).sort((x, y) => x.a - y.a);
  const joined: { a: number; z: number }[] = [];
  for (const r of parts) { const l = joined[joined.length - 1]; if (l && r.a <= l.z) l.z = Math.max(l.z, r.z); else joined.push({ ...r }); }
  for (const [i, p] of list.entries()) {
    if (!i) continue;
    const from = p.step ? p.from! : i - 1;
    const run = joined.find((r) => i > r.a && i <= r.z);
    const inRun = run && from > run.a;
    const all = chain(inRun ? within[from] : NONE, p.step ?? NONE);
    if (run) within[i] = all;
    const base = out[inRun ? run.a : from];
    [out[i].dx, out[i].dy] = [base.dx + all.dx, base.dy + all.dy];
  }
  return out;
}

export function cameraOf(c: CameraTracker, video: { width: number; height: number }): CameraAnswer {
  const all = placed(c.list);
  const whole = measured(c, all, video);
  if (whole.verdict !== "unknown") return whole;
  // One scene that cannot be measured does not make the others unknown.
  const starts = [0, ...whole.cuts.map((t) => all.findIndex((p) => p.t === t))];
  const parts = starts.map((a, i) => measured(c, all.slice(a, starts[i + 1]), video)).filter((x) => x.verdict === "moves");
  if (starts.length < 2 || !parts.length) return whole;
  return { ...whole, why: `${whole.why} What is given was measured in the other scenes.`, ...Object.fromEntries((["shifts", "zooms", "turns", "shakes"] as const).map((k) => [k, parts.flatMap((x): unknown[] => x[k])])) };
}

function measured(c: CameraTracker, list: readonly CameraPoint[], video: { width: number; height: number }): CameraAnswer {
  const k = video.width / CAMERA_WIDTH;
  const good = list.filter((p) => p.known);
  const known = list.length ? round3(good.length / list.length) : 0;
  // A cut stands alone. Several in a row are a movement that is too fast to follow.
  const isCut = (i: number) => !!list[i].cut && !list[i - 1]?.cut && !list[i + 1]?.cut;
  const cuts = list.filter((_, i) => isCut(i)).map((p) => p.t);
  const unknown: CameraAnswer["unknown"] = [];
  for (const [i, p] of list.entries()) if (!p.known && !isCut(i)) {
    const l = unknown[unknown.length - 1];
    const fast = p.cut || p.fast ? { tooFast: true } : {};
    if (l && !list[i - 1].known && !isCut(i - 1)) Object.assign(l, { endMs: p.t, frames: l.frames + 1, ...fast });
    else unknown.push({ startMs: p.t, endMs: p.t, frames: 1, ...fast });
  }
  const none = { shifts: [], zooms: [], turns: [], shakes: [], cuts, unknown, path: [], known };
  // Then nothing is wrong with the picture, there is only too little of it.
  if (list.length < 3) return { verdict: "unknown", ...none, why: `There ${list.length === 1 ? "is only 1 frame" : `are only ${list.length} frames`} here. At least 3 are needed to see how the picture moves.` };
  if (good.length < 3 || known < 0.5) return { verdict: "unknown", ...none, why: list.filter((p) => p.thin).length > (list.length - good.length) / 2 ? "The background has too little structure to see how it moves." : "Too few parts of the picture agree on one movement." };
  // It can have moved in frames that could not be followed, unless something covered the picture and it came back at its old place.
  const holes = list.some((p, i) => !p.known && !p.hidden && !isCut(i));
  if (holes && median(good.map((p) => p.agree))! < 0.5) return { verdict: "unknown", ...none, why: "Too few parts of the picture agree on one movement, as with a lot of grain." };
  // The way it went in between is not known, and so neither is how far it went.
  const pace = (i: number) => { const [a, b] = [list[i - 1], list[i]]; return a?.known && b?.known ? Math.hypot(b.dx - a.dx, b.dy - a.dy) + CAMERA_WIDTH * 0.3 * (Math.abs(b.zoom - a.zoom) + Math.abs(b.turn - a.turn)) : 0; };
  const hole = list.findIndex((p, i) => !p.known && !p.hidden && !isCut(i) && Math.max(pace(i - 1), pace(i - 2), pace(i + 2), pace(i + 3)) > 0.35);
  if (hole >= 0) return { verdict: "unknown", ...none, why: `${list[hole].thin ? `Around ${say(list[hole].t)} the picture has too little structure to be followed` : `It moves, but around ${say(list[hole].t)} ${list[hole].cut || list[hole].fast ? "it is too fast to be followed" : "too few parts of the picture agree on one movement"}`}. A range before or after that can be measured.` };
  // Between two cuts, or two unknown stretches, the movement is one piece.
  const pieces: CameraPoint[][] = [];
  for (const [i, p] of list.entries()) { if (!p.known) { pieces.push([]); if (isCut(i)) pieces.push([{ ...p, known: true }]); } else (pieces[pieces.length - 1] ?? (pieces.push([]), pieces[0])).push(p); }
  const out: CameraAnswer = { verdict: "still", ...none };
  const slight = { zoom: 0, degrees: 0 };
  // Only the ends of the clip are the ends of what there is. In between, a piece ends where it was lost.
  const inside = (m: Move): Move => {
    if (!m.cut) return m;
    const [start, end] = [m.cut.start === "clip" && m.startMs > good[0].t ? "hidden" : m.cut.start, m.cut.end === "clip" && m.endMs < good[good.length - 1].t ? "hidden" : m.cut.end];
    return { ...m, cut: { ...(start ? { start } : {}), ...(end ? { end } : {}) } };
  };
  for (const piece of pieces) {
    if (piece.length < 3) continue;
    // Turning a camera moves the picture sideways and makes the part that comes nearer to the edge a little larger.
    // With the picture alone that cannot be told from a zoom or a turn, so during a shift more is asked for.
    const least = (a: number, z: number) => {
      const own = piece.slice(a, z + 1);
      const wide = (f: (p: CameraPoint) => number) => Math.max(...own.map(f)) - Math.min(...own.map(f));
      const far = Math.hypot(wide((p) => p.dx), wide((p) => p.dy)) / CAMERA_WIDTH;
      return { zoom: 0.012 + 0.3 * far, degrees: 0.8 + 5 * far };
    };
    const had = { shifts: out.shifts.length, zooms: out.zooms.length, turns: out.turns.length };
    const quiet = shake(piece, k);
    out.shakes.push(...quiet.found);
    for (const z of runs(piece.map((p) => ({ t: p.t, v: Math.log(p.zoom) })), LEAST_CHANGE)) {
      const [a, b] = [piece[z.a], piece[z.z]];
      const whole = Math.log(b.zoom / a.zoom);
      if (Math.abs(whole) < least(z.a, z.z).zoom) { if (Math.abs(whole) >= 0.012) slight.zoom = Math.max(slight.zoom, Math.abs(whole)); continue; }
      const [lo, hi] = [Math.max(0, z.a - 4), Math.min(piece.length - 1, z.z + 4)];
      // A slow zoom changes by less than the noise from one frame to the next. Then only every n-th frame is taken.
      const noise = 0.0012 / Math.abs(whole);
      const nth = Math.max(1, Math.min(Math.floor((z.z - z.a) / 12), Math.ceil(2.5 * noise * (z.z - z.a))));
      const easing = fitEasing(piece.slice(lo, hi + 1).filter((_, i, l) => i % nth === 0 || i === l.length - 1).map((p) => ({ t: p.t, p: (p.zoom - a.zoom) / (b.zoom - a.zoom) })), noise, { before: lo < z.a, after: hi > z.z });
      out.zooms.push({ startMs: a.t, endMs: b.t, from: 1, to: round3(b.zoom / a.zoom), easing, ...(easing.best && easing.verdict !== "unknown" ? { suggestions: writeAs(easing.best) } : {}) });
    }
    for (const z of runs(piece.map((p) => ({ t: p.t, v: p.turn })), LEAST_CHANGE)) {
      const d = ((piece[z.z].turn - piece[z.a].turn) * 180) / Math.PI;
      if (Math.abs(d) < least(z.a, z.z).degrees) { if (Math.abs(d) >= 0.8) slight.degrees = Math.max(slight.degrees, Math.abs(d)); } else out.turns.push({ startMs: piece[z.a].t, endMs: piece[z.z].t, degrees: round3(d) });
    }
    const leastPx = video.width * (quiet.found.length || out.zooms.length > had.zooms || out.turns.length > had.turns ? LEAST_WAY.beside : LEAST_WAY.alone);
    // What the shaking leaves is the intended movement.
    out.shifts.push(...pathOf(quiet.smooth.map((p) => ({ t: p.t, status: "seen" as const, x: p.dx * k, y: p.dy * k, width: 1, height: 1, score: 1 })), video).moves.filter((m) => m.distancePx > leastPx).map((m) => ({ ...inside(m), scale: undefined })));
    const [a, b] = [quiet.smooth[0], quiet.smooth[quiet.smooth.length - 1]];
    const slow = {
      px: out.shifts.length > had.shifts ? 0 : Math.hypot(b.dx - a.dx, b.dy - a.dy) * k,
      // What the stretches above did not account for.
      zoom: b.zoom / a.zoom / out.zooms.slice(had.zooms).reduce((s, z) => s * z.to, 1),
      degrees: ((b.turn - a.turn) * 180) / Math.PI - out.turns.slice(had.turns).reduce((s, z) => s + z.degrees, 0),
    };
    const some = least(0, piece.length - 1);
    if (Math.abs(Math.log(slow.zoom)) <= some.zoom) slow.zoom = 1;
    if (Math.abs(slow.degrees) <= some.degrees) slow.degrees = 0;
    if (slow.px > leastPx || slow.zoom !== 1 || slow.degrees) {
      const was = out.drift ?? { px: 0, zoom: 1, degrees: 0 };
      out.drift = { px: round3(was.px + slow.px), zoom: round3(was.zoom * slow.zoom), degrees: round3(was.degrees + slow.degrees) };
    }
  }
  if (slight.zoom || slight.degrees) out.slight = { zoom: round3(Math.exp(slight.zoom) - 1), degrees: round3(slight.degrees) };
  if (out.shifts.length || out.zooms.length || out.turns.length || out.shakes.length || out.drift) out.verdict = "moves";
  else if (holes) return { ...out, verdict: "unknown", why: "It stands still where it could be followed, but some frames in between could not be." };
  const steps = Math.max(1, Math.ceil(good.length / 40));
  out.path = good.filter((_, i) => i % steps === 0 || i === good.length - 1).map((p) => [Math.round(p.t), round3((p.dx * k) / video.width), round3((p.dy * k) / video.height), round3(p.zoom), round3((p.turn * 180) / Math.PI)]);
  const front = inFront(c.others, list);
  if (front.length) {
    const big = front.reduce((x, y) => (y.share > x.share ? y : x)).box;
    out.foreground = { fromMs: front[0].t, toMs: front[front.length - 1].t, box: { x: round3(big.x), y: round3(big.y), width: round3(big.width), height: round3(big.height) } };
  }
  return out;
}

/** The longest stretch of frames that follow each other in which the same place moves another way. At least three. */
function inFront(others: readonly Other[], list: readonly CameraPoint[]): Other[] {
  const at = new Map(list.map((p, i) => [p.t, i]));
  // A few patches that were matched wrongly agree by chance too, but each time at another place and in another direction. Many of them do not.
  const goesOn = (a: Other, b: Other) => {
    const w = Math.min(a.box.x + a.box.width, b.box.x + b.box.width) - Math.max(a.box.x, b.box.x);
    const h = Math.min(a.box.y + a.box.height, b.box.y + b.box.height) - Math.max(a.box.y, b.box.y);
    if (w <= 0 || h <= 0 || w * h < 0.2 * Math.min(a.box.width * a.box.height, b.box.width * b.box.height)) return false;
    return Math.min(a.share, b.share) > 0.15 || a.way.x * b.way.x + a.way.y * b.way.y > 0.5 * Math.hypot(a.way.x, a.way.y) * Math.hypot(b.way.x, b.way.y);
  };
  let [best, run]: [Other[], Other[]] = [[], []];
  for (const o of others) {
    const last = run[run.length - 1];
    if (last && at.get(o.t)! - at.get(last.t)! === 1 && goesOn(last, o)) run.push(o);
    else run = [o];
    if (run.length > best.length) best = run;
  }
  return best.length >= 3 ? best : [];
}

/** Stretches in which a value keeps changing in one direction. */
function runs(p: readonly { t: number; v: number }[], least: number): { a: number; z: number }[] {
  const out: { a: number; z: number }[] = [];
  // Over a tenth of a second to each side: a slow zoom changes next to nothing from one frame to the next.
  const usual = (p[p.length - 1].t - p[0].t) / Math.max(1, p.length - 1);
  const w = Math.max(1, Math.min(8, Math.round(100 / Math.max(1, usual))));
  const over = (i: number) => p[Math.min(p.length - 1, i + w)].v - p[Math.max(0, i - w)].v;
  let i = 1;
  while (i < p.length) {
    const d = over(i);
    if (Math.abs(d) < least) { i++; continue; }
    const s = Math.sign(d);
    let j = i;
    while (j + 1 < p.length && over(j + 1) * s > least) j++;
    let [a, z] = [i - 1, j];
    while (a + 1 < z && Math.abs(p[a + 1].v - p[i - 1].v) < 0.25 * least) a++;
    while (z - 1 > a && Math.abs(p[z - 1].v - p[j].v) < 0.25 * least) z--;
    out.push({ a, z });
    i = j + 1;
  }
  return out;
}

type Shake = CameraAnswer["shakes"][number];
/** Longest time from one swing to the next one, to the other side. Slower than twice a second is no shaking. */
const SWING_MS = 250;

/** Shaking: the picture goes to and fro around its way several times a second. */
function shake(p: readonly CameraPoint[], k: number): { smooth: CameraPoint[]; found: Shake[] } {
  const half = 170;
  const smooth = p.map((q) => {
    // A line through the neighbours, so that a steady movement is not taken for a shake at its ends.
    const near = p.filter((r) => Math.abs(r.t - q.t) <= half);
    const n = near.length;
    const mt = near.reduce((s, r) => s + r.t, 0) / n;
    const vt = near.reduce((s, r) => s + (r.t - mt) ** 2, 0);
    const fit = (f: (r: CameraPoint) => number) => { const m = near.reduce((s, r) => s + f(r), 0) / n; return m + (vt ? near.reduce((s, r) => s + (r.t - mt) * (f(r) - m), 0) / vt : 0) * (q.t - mt); };
    return { ...q, dx: fit((r) => r.dx), dy: fit((r) => r.dy) };
  });
  const rest = p.map((q, i) => ({ t: q.t, x: (q.dx - smooth[i].dx) * k, y: (q.dy - smooth[i].dy) * k }));
  const found: Shake[] = [];
  const out = [...p];
  for (const s of swings(rest, 0.6 * k)) {
    const one = shakeIn(p, rest, s, k);
    found.push(one);
    for (let i = 0; i < p.length; i++) if (p[i].t >= one.startMs - half && p[i].t <= one.endMs + half) out[i] = smooth[i];
  }
  return { smooth: out, found };
}

interface Swings {
  axis: "x" | "y";
  /** First and last frame. */
  a: number;
  z: number;
  perSecond: number;
}
type Off = { t: number; x: number; y: number };

/**
 * Rows of swings to one side and the other, each about as strong as the next. Where a pan starts or stops at once, the
 * picture is beside its smoothed way as well, but only one time, with a weak echo before and after.
 */
function swings(rest: readonly Off[], least: number): Swings[] {
  const all = (["x", "y"] as const).flatMap((axis) => {
    const tops: { a: number; z: number; at: number; v: number }[] = [];
    for (let i = 0; i < rest.length; i++) {
      const v = rest[i][axis];
      if (Math.abs(v) < 0.4 * least) continue;
      const last = tops[tops.length - 1];
      if (last && Math.sign(last.v) === Math.sign(v) && last.z === i - 1) { last.z = i; if (Math.abs(v) > Math.abs(last.v)) [last.at, last.v] = [i, v]; }
      else tops.push({ a: i, z: i, at: i, v });
    }
    const strong = tops.filter((q) => Math.abs(q.v) >= least);
    const rows: (typeof tops)[] = [];
    for (const q of strong) {
      const row = rows[rows.length - 1];
      const last = row?.[row.length - 1];
      const share = last ? Math.abs(q.v / last.v) : 0;
      if (last && Math.sign(last.v) !== Math.sign(q.v) && rest[q.at].t - rest[last.at].t <= SWING_MS && share > 0.35 && share < 1 / 0.35) row.push(q);
      else rows.push([q]);
    }
    return rows.filter((r) => r.length >= 4).map((r) => ({ axis, a: r[0].a, z: r[r.length - 1].z, first: rest[r[0].at].t, last: rest[r[r.length - 1].at].t, n: r.length - 1, force: r.reduce((n, q) => n + Math.abs(q.v), 0) }));
  }).sort((x, y) => x.a - y.a);
  // The same shake seen sideways and upwards, or with one weak swing in the middle, is one shake.
  const out: typeof all = [];
  for (const s of all) {
    const last = out[out.length - 1];
    if (!last || rest[s.a].t - rest[last.z].t > SWING_MS) { out.push(s); continue; }
    const lead = s.force > last.force ? s : last;
    out[out.length - 1] = { ...lead, a: Math.min(s.a, last.a), z: Math.max(s.z, last.z), force: lead.force };
  }
  return out.map((s) => ({ axis: s.axis, a: s.a, z: s.z, perSecond: (1000 * s.n) / 2 / (s.last - s.first) }));
}

function shakeIn(p: readonly CameraPoint[], rest: readonly Off[], s: Swings, k: number): Shake {
  const { axis, perSecond } = s;
  const big = rest.map((r) => Math.hypot(r.x, r.y));
  const own = Array.from({ length: s.z - s.a + 1 }, (_, i) => s.a + i);
  const top = own.reduce((x, i) => (big[i] > big[x] ? i : x), s.a);
  const level = Math.max(0.6 * k, 0.35 * big[top]);
  const loud = own.filter((i) => big[i] > level);
  const a = p[loud[0]].t;
  const z = p[fading(p, k, axis, perSecond, loud[0], loud[loud.length - 1])].t;
  // The strongest point of each swing, and how fast these fall.
  const swing = Math.max(500 / perSecond, 1);
  const tops: { t: number; v: number }[] = [];
  for (let i = top; i < p.length && p[i].t <= z; i++) {
    const n = Math.floor((p[i].t - p[top].t) / swing);
    if (!tops[n] || big[i] > Math.exp(tops[n].v)) tops[n] = { t: p[i].t, v: Math.log(Math.max(1e-3, big[i])) };
  }
  const falls = tops.filter((q) => q && q.v > tops[0].v - 2);
  const [mt, mv] = [falls.reduce((n, q) => n + q.t, 0) / falls.length, falls.reduce((n, q) => n + q.v, 0) / falls.length];
  const slope = falls.reduce((n, q) => n + (q.t - mt) * (q.v - mv), 0) / Math.max(1e-6, falls.reduce((n, q) => n + (q.t - mt) ** 2, 0));
  const dies = falls.length >= 3 && slope * (z - p[top].t) < -Math.LN2;
  return { startMs: a, endMs: z, amplitudePx: round3(quantile(loud.map((i) => big[i]), 0.9)!), perSecond: round3(perSecond), ...(dies ? { halfAfterMs: Math.round(-Math.LN2 / slope) } : {}) };
}

/** The last frame of a shake that dies away: from `z` on as long as it goes to and fro by more than the noise. */
function fading(p: readonly CameraPoint[], k: number, axis: "x" | "y", perSecond: number, a: number, z: number): number {
  const v = p.map((q) => (axis === "x" ? q.dx : q.dy) * k);
  // How sharply it turns within a few hundredths of a second. A steady movement does not count, however fast.
  const w = Math.max(1, Math.round(33 / Math.max(1, (p[p.length - 1].t - p[0].t) / (p.length - 1))));
  const bend = v.map((x, i) => (i < w || i + w >= v.length ? 0 : x - (v[i - w] + v[i + w]) / 2));
  const reach = (p[Math.min(p.length - 1, a + w)].t - p[a].t) / 1000;
  const gain = Math.max(0.2, 1 - Math.cos(2 * Math.PI * perSecond * reach));
  const quiet = bend.filter((_, i) => i < a - w || p[i].t > p[z].t + 700).map((x) => Math.abs(x) / gain);
  const floor = Math.max(0.3 * k, quiet.length >= 5 ? 3 * quantile(quiet, 0.8)! : 0.6 * k);
  let [end, sign] = [z, Math.sign(bend[z])];
  for (let i = z + 1; i < p.length && p[i].t - p[end].t <= 900 / perSecond; i++) {
    // Only a swing to the other side goes on with it. More to the same side is a new movement and no shake.
    if (Math.abs(bend[i]) / gain > floor && Math.sign(bend[i]) !== sign) [end, sign] = [i, Math.sign(bend[i])];
  }
  return end;
}
