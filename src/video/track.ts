// Following one thing through the frames. Two ways: by its colour, when it is mostly one colour that its
// surroundings do not have, and otherwise by its pattern. When it cannot be told where the thing is, the answer
// is a gap with a reason, never a guess in between.
import type { Rect } from "../types.js";
import { blobs, median, type Blob } from "../scene/common.js";
import { round3, type Picture } from "./open.js";

export type Status = "seen" | "partly-hidden" | "edge" | "ambiguous" | "lost";
export interface Seen {
  t: number;
  status: Status;
  /** Centre and size in px of the video. Not there when lost. */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** 0 to 1: how well what was found agrees with what was looked for. */
  score: number;
  /** Seen again after a gap. That it is the same thing is likely, not certain. */
  again?: boolean;
  /** 0 to 1: how much it stands out, next to when it was pointed out. Only told when it is less: it is fading. */
  faint?: number;
  /** The share of its box that is of its colour. */
  fill?: number;
  /** The direction of its long side, radians, and how long and wide it is along that, px of the video. Only when it is clearly longer than wide. */
  axis?: { angle: number; long: number; wide: number };
}
export type Mode = "auto" | "color" | "pattern";

type RGB = readonly [number, number, number];
const dist = (d: Uint8Array, i: number, c: RGB) => Math.hypot(d[i] - c[0], d[i + 1] - c[1], d[i + 2] - c[2]);
const LUMA = (d: Uint8Array, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const TEMPLATE = 24;
/** After so long without a frame, ms, the speed from before says nothing about where the thing is now. */
const LONG_HOLE = 100;
/** What it takes for a colour to be the thing's own: how far its px may be apart, and how far the surroundings must be. */
const CLEAR = { spread: 34, apart: 40, shift: 5 };
/** The same for a dark card on a dark page. Flat areas of a coded video are within 3 or so of their colour. */
const FAINT = { spread: 9, apart: 13, shift: 3 };

/** The sides of a box. */
export interface Sides { left: number; right: number; top: number; bottom: number }
/**
 * Smaller than it was: whether it shrank where it is, or whether something covers it. What shrinks comes in from
 * both sides, or keeps a side that never moved. What goes behind something is stopped there, after it moved.
 * `fixed`: the sides that stood still all the time.
 */
export function shrank(was: Sides, now: Sides, fixed: Readonly<Record<keyof Sides, boolean>>, slack: number): boolean {
  return ([["left", "right"], ["top", "bottom"]] as const).every(([a, b]) => {
    const [p, q] = [now[a] - was[a], was[b] - now[b]];
    if (p + q <= Math.max(slack, 0.05 * (was[b] - was[a]))) return p > -2 * slack && q > -2 * slack;
    return Math.min(p, q) > 0.25 * (p + q) || (Math.abs(p) <= slack && fixed[a]) || (Math.abs(q) <= slack && fixed[b]);
  });
}

interface Look {
  color?: { rgb: RGB; reach: number; share: number };
  /** Brightness on a grid over the box, with its mean and scatter. */
  grid: { w: number; h: number; v: Float32Array; norm: number };
  /** The same, made soft: for the first, coarse search. */
  soft: Look["grid"];
}

/** The commonest colour in the box that its surroundings do not have, or the reason why there is none to go by. */
function ownColour(p: Picture, box: Rect, least = CLEAR): Look["color"] | string {
  const pad = Math.max(3, Math.round(0.3 * Math.max(box.width, box.height)));
  const ring: number[] = [];
  const inside: number[] = [];
  for (let y = Math.max(0, Math.floor(box.y - pad)); y < Math.min(p.height, box.y + box.height + pad); y++) for (let x = Math.max(0, Math.floor(box.x - pad)); x < Math.min(p.width, box.x + box.width + pad); x++) {
    const i = (y * p.width + x) * 4;
    if (x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height) inside.push(i);
    else if (x < box.x - 1 || y < box.y - 1 || x > box.x + box.width || y > box.y + box.height) ring.push(i);
  }
  if (inside.length < 9 || ring.length < 12) return "The box is too small, or fills the picture";
  const bins = new Map<number, number>();
  const { shift, spread } = least;
  const [bits, mask, half] = [8 - shift, (1 << (8 - shift)) - 1, 1 << (shift - 1)];
  const bin = (i: number) => ((p.data[i] >> shift) << (2 * bits)) | ((p.data[i + 1] >> shift) << bits) | (p.data[i + 2] >> shift);
  const outside = new Set(ring.map(bin));
  for (const i of inside) {
    const k = bin(i);
    bins.set(k, (bins.get(k) ?? 0) + 1);
  }
  let found: NonNullable<Look["color"]> | undefined;
  let why = "Its colour is also found right around it";
  for (const [k] of [...bins].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
    let c = [k >> (2 * bits), (k >> bits) & mask, k & mask].map((v) => (v << shift) + half) as unknown as RGB;
    for (let round = 0; round < 3; round++) {
      const near = inside.filter((i) => dist(p.data, i, c) < spread);
      if (near.length < 6) break;
      c = [0, 1, 2].map((n) => near.reduce((s, i) => s + p.data[i + n], 0) / near.length) as unknown as RGB;
    }
    const share = inside.filter((i) => dist(p.data, i, c) < spread).length / inside.length;
    const around = ring.map((i) => dist(p.data, i, c)).sort((a, b) => a - b);
    const near = around[Math.floor(0.04 * around.length)];
    if (share < 0.12 || near < least.apart) continue;
    // Much else in the box that the surroundings do not have either: it has a pattern, and one colour is only a part of it.
    if (inside.filter((i) => dist(p.data, i, c) >= spread && !outside.has(bin(i))).length / inside.length > 0.6 * share) { why = "It has several colours"; continue; }
    // Letters or a border: many pieces of one colour. One of them is not the thing.
    const reach = Math.min(near, 170);
    const parts = piecesIn(p, box, c, 0.5 * reach);
    if (!parts.length || parts[0].area < 0.6 * parts.reduce((s, b) => s + b.area, 0) || parts[0].area < 0.25 * parts[0].width * parts[0].height) { why = "Its colour is in several pieces"; continue; }
    if (!found || share > found.share) found = { rgb: c, reach, share };
  }
  return found ?? why;
}

/** Connected pieces of a colour inside a box. */
function piecesIn(p: Picture, box: Rect, c: RGB, reach: number): Blob[] {
  const [x0, y0] = [Math.max(0, Math.floor(box.x)), Math.max(0, Math.floor(box.y))];
  const [w, h] = [Math.min(p.width, Math.ceil(box.x + box.width)) - x0, Math.min(p.height, Math.ceil(box.y + box.height)) - y0];
  const bits = new Uint8Array(w * h);
  for (let i = 0; i < bits.length; i++) if (dist(p.data, ((y0 + Math.floor(i / w)) * p.width + x0 + (i % w)) * 4, c) < reach) bits[i] = 1;
  return blobs({ width: w, height: h, bits });
}

/** A line of nearly the same colour can join the thing to half the picture. Then only what is closer to its own colour counts. */
function apartFrom(p: Picture, box: Rect, color: NonNullable<Look["color"]>): NonNullable<Look["color"]> {
  const whole = { x: 0, y: 0, width: p.width, height: p.height };
  const fits = (k: number) => {
    const shared = (b: Rect) => { const [w, h] = [Math.min(b.x + b.width, box.x + box.width) - Math.max(b.x, box.x), Math.min(b.y + b.height, box.y + box.height) - Math.max(b.y, box.y)]; const i = Math.max(0, w) * Math.max(0, h); return i / (b.width * b.height + box.width * box.height - i); };
    return Math.max(0, ...piecesIn(p, whole, color.rgb, 0.5 * k * color.reach).slice(0, 20).map(shared));
  };
  const usual = fits(1);
  if (usual > 0.4) return color;
  const better = [0.7, 0.45].find((k) => fits(k) > Math.max(0.4, 1.5 * usual));
  return better ? { ...color, reach: better * color.reach } : color;
}

/** Brightness of a picture, so that it is worked out once a frame and not once a point. */
interface Plane {
  width: number;
  height: number;
  v: Float32Array;
}
function planeOf(p: Picture): Plane {
  const v = new Float32Array(p.width * p.height);
  for (let i = 0; i < v.length; i++) v[i] = LUMA(p.data, i * 4);
  return { width: p.width, height: p.height, v };
}
/** Each point becomes the mean of the square around it. A fine pattern is then found from a few px away too. */
function soften(p: Plane, r: number): Plane {
  if (r < 1) return p;
  const { width: w, height: h } = p;
  const pass = (from: Float32Array, count: number, length: number, step: number, next: number) => {
    const to = new Float32Array(from.length);
    for (let c = 0; c < count; c++) {
      const [first, last] = [c * next, c * next + (length - 1) * step];
      let s = from[first] * (r + 1);
      for (let i = 1; i <= r; i++) s += from[Math.min(last, first + i * step)];
      for (let i = first; i <= last; i += step) {
        to[i] = s / (2 * r + 1);
        s += from[Math.min(last, i + (r + 1) * step)] - from[Math.max(first, i - r * step)];
      }
    }
    return to;
  };
  return { width: w, height: h, v: pass(pass(p.v, h, w, 1, w), w, h, w, 1) };
}

function gridOf(p: Plane, cx: number, cy: number, width: number, height: number, w: number, h: number): Look["grid"] {
  const v = new Float32Array(w * h);
  let s = 0;
  for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) {
    const x = cx + ((i + 0.5) / w - 0.5) * width - 0.5;
    const y = cy + ((j + 0.5) / h - 0.5) * height - 0.5;
    const [x0, y0] = [Math.max(0, Math.min(p.width - 1, Math.floor(x))), Math.max(0, Math.min(p.height - 1, Math.floor(y)))];
    const [x1, y1] = [Math.min(p.width - 1, x0 + 1), Math.min(p.height - 1, y0 + 1)];
    const [fx, fy] = [Math.max(0, Math.min(1, x - x0)), Math.max(0, Math.min(1, y - y0))];
    const a = p.v[y0 * p.width + x0] * (1 - fx) + p.v[y0 * p.width + x1] * fx;
    const b = p.v[y1 * p.width + x0] * (1 - fx) + p.v[y1 * p.width + x1] * fx;
    v[k] = a * (1 - fy) + b * fy;
    s += v[k];
  }
  let ss = 0;
  for (let k = 0; k < v.length; k++) ss += (v[k] -= s / v.length) ** 2;
  return { w, h, v, norm: Math.sqrt(ss) };
}
const colAt = new Int32Array(64);
const colPart = new Float32Array(64);
/** How well a place in the picture agrees with the grid, -1 to 1. The same as gridOf and a comparison, in one pass: this is asked for many thousand places a frame. */
function agree(g: Look["grid"], p: Plane, cx: number, cy: number, width: number, height: number): number {
  if (g.norm < 1) return 0;
  const { w, h } = g;
  const [W, H, from] = [p.width, p.height, p.v];
  for (let i = 0; i < w; i++) {
    const x = Math.max(0, Math.min(W - 1, cx + ((i + 0.5) / w - 0.5) * width - 0.5));
    colAt[i] = Math.min(W - 2, Math.floor(x));
    colPart[i] = x - colAt[i];
  }
  let [s, ss, sg] = [0, 0, 0];
  for (let j = 0, k = 0; j < h; j++) {
    const y = Math.max(0, Math.min(H - 1, cy + ((j + 0.5) / h - 0.5) * height - 0.5));
    const y0 = Math.min(H - 2, Math.floor(y));
    const [fy, top] = [y - y0, y0 * W];
    for (let i = 0; i < w; i++, k++) {
      const q = top + colAt[i];
      const fx = colPart[i];
      const a = from[q] + (from[q + 1] - from[q]) * fx;
      const v = a + (from[q + W] + (from[q + W + 1] - from[q + W]) * fx - a) * fy;
      s += v;
      ss += v * v;
      sg += v * g.v[k];
    }
  }
  const norm = Math.sqrt(Math.max(0, ss - (s * s) / (w * h)));
  return norm < 1 ? 0 : sg / (g.norm * norm);
}

/** From how its px scatter around their middle. A straight bar of length l scatters by l² / 12 along itself. */
function axisOf(xx: number, yy: number, xy: number): Seen["axis"] {
  const [mid, off] = [(xx + yy) / 2, Math.hypot((xx - yy) / 2, xy)];
  const [long, wide] = [mid + off, Math.max(0, mid - off)].map((v) => Math.sqrt(12 * v));
  return long > 2 * wide ? { angle: 0.5 * Math.atan2(2 * xy, xx - yy), long, wide } : undefined;
}

type Found = Omit<Required<Seen>, "t" | "again" | "axis" | "fill"> & Pick<Seen, "axis" | "fill">;

/** Feed it the frames in order. The first one has to show the thing inside `box`. */
export class Tracker {
  readonly mode: "color" | "pattern";
  readonly first?: RGB;
  readonly list: Seen[] = [];
  private look: Look;
  private last: { x: number; y: number; width: number; height: number; t: number };
  private speed = { x: 0, y: 0 };
  /** The time between the last two frames it was seen in, and whether the one now is a hole beside that. */
  private step = 0;
  private hole = false;
  /** Usual size while it was fully seen, for telling a hidden part from a smaller thing. */
  private areas: number[] = [];
  /** The same as boxes, and how far each side was ever from where it began. */
  private boxes: Sides[] = [];
  private went: Sides = { left: 0, right: 0, top: 0, bottom: 0 };
  /** Whether something else of this colour, large enough to matter, was there in the frame before. */
  private others = false;
  /** Contrast to what is around it, when it was pointed out. */
  private stood = 0;
  /** Its width and height when it was last seen whole. */
  private usual?: { width: number; height: number };
  private gone = 0;
  private scale = 1;
  /** Others that look like it, where they were last seen. When it is gone, one of them is not it. */
  private strangers: { x: number; y: number }[] = [];
  /** Since when it cannot be told from another one like it. */
  private mixed?: number;
  private readonly k: number;
  /** Half the width of the softening for the coarse search, px. */
  private readonly blur: number;
  readonly why?: string;

  /** `box` in px of the video, which is `width` px wide. Pictures may be smaller. `rough`: to a third of a px is enough. */
  constructor(first: Picture, box: Rect, width: number, mode: Mode = "auto", private readonly rough = false) {
    this.k = width / first.width;
    const b = { x: box.x / this.k, y: box.y / this.k, width: box.width / this.k, height: box.height / this.k };
    const own = mode === "pattern" ? "" : ownColour(first, b);
    let color = typeof own === "string" ? undefined : own;
    const [w, h] = [Math.max(4, Math.min(TEMPLATE, Math.round(b.width))), Math.max(4, Math.min(TEMPLATE, Math.round(b.height)))];
    const plane = planeOf(first);
    this.blur = Math.min(4, Math.floor(Math.min(b.width, b.height) / 16));
    const grid = (p: Plane, k = 1) => gridOf(p, b.x + b.width / 2, b.y + b.height / 2, b.width, b.height, Math.max(4, Math.round(w * k)), Math.max(4, Math.round(h * k)));
    const pattern = grid(plane);
    const plain = pattern.norm / Math.sqrt(w * h) < 4;
    // No pattern to go by, but it can still be a dark card on a dark page.
    if (!color && plain && mode !== "pattern") { const faint = ownColour(first, b, FAINT); if (typeof faint !== "string") color = faint; }
    if (color) color = apartFrom(first, b, color);
    this.stood = color?.reach ?? pattern.norm;
    this.look = { ...(color ? { color } : {}), grid: pattern, soft: grid(soften(plane, this.blur), 0.5) };
    this.mode = color ? "color" : "pattern";
    this.first = color?.rgb;
    this.last = { x: b.x + b.width / 2, y: b.y + b.height / 2, width: b.width, height: b.height, t: first.t };
    if (mode === "color" && !color) this.why = `${own}, so it is followed by its pattern.`;
    if (this.mode === "pattern" && plain) this.why = "The box holds almost one plain tone and its colour is also found around it: there is nothing to follow.";
    this.feed(first, true);
  }

  /** The colour it was last seen in. Undefined when it is out of sight, or followed by its pattern. */
  get tone(): RGB | undefined {
    return this.gone ? undefined : this.look.color?.rgb;
  }

  /** Where a cut is, nothing carries over. */
  cut(): void {
    this.gone = Math.max(this.gone, 1);
    this.speed = { x: 0, y: 0 };
  }

  feed(p: Picture, start = false): Seen {
    const dt = Math.abs(p.t - this.last.t);
    // Where the frames are that far apart all the time, such a distance is no hole.
    this.hole = dt > LONG_HOLE && dt > 2 * this.step;
    if (!this.gone && dt > 0) this.step = dt;
    const guess = { x: this.last.x + this.speed.x * dt, y: this.last.y + this.speed.y * dt };
    const raw = this.why?.includes("nothing to follow") ? undefined : this.mode === "color" ? this.byColour(p, guess, start) : this.byPattern(p, guess, start);
    const k = this.k;
    if (!raw) {
      this.gone++;
      const s: Seen = { t: p.t, status: "lost", score: 0 };
      this.list.push(s);
      return s;
    }
    const again = this.gone > 0 && !start;
    // A thing half hidden has its centre somewhere else than it seems, so its speed is not learned from that.
    if (raw.status === "seen" && !again && dt > 0 && dt < 400) this.speed = { x: 0.4 * this.speed.x + (0.6 * (raw.x - this.last.x)) / dt, y: 0.4 * this.speed.y + (0.6 * (raw.y - this.last.y)) / dt };
    else if (again) this.speed = { x: 0, y: 0 };
    this.last = { x: raw.x, y: raw.y, width: raw.width, height: raw.height, t: p.t };
    this.gone = 0;
    const s: Seen = { t: p.t, status: raw.status, x: round3(raw.x * k), y: round3(raw.y * k), width: round3(raw.width * k), height: round3(raw.height * k), score: Math.round(raw.score * 100) / 100, ...(again ? { again: true } : {}), ...(raw.faint < 0.9 ? { faint: Math.round(raw.faint * 100) / 100 } : {}), ...(raw.fill !== undefined ? { fill: round3(raw.fill) } : {}), ...(raw.axis ? { axis: { angle: raw.axis.angle, long: raw.axis.long * k, wide: raw.axis.wide * k } } : {}) };
    this.list.push(s);
    return s;
  }

  private byColour(p: Picture, guess: { x: number; y: number }, start: boolean): Found | undefined {
    if (!start && !this.gone && this.mixed === undefined) this.fresh(p);
    const { rgb, reach } = this.look.color!;
    const [w, h] = [p.width, p.height];
    const bits = new Uint8Array(w * h);
    for (let i = 0; i < bits.length; i++) if (dist(p.data, i * 4, rgb) < 0.5 * reach) bits[i] = 1;
    const usual = median(this.areas.slice(-15));
    const all = blobs({ width: w, height: h, bits }, Math.max(4, 0.08 * (usual ?? 0)));
    const mid = (b: Blob) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const size = Math.max(this.last.width, this.last.height);
    const speed = Math.hypot(guess.x - this.last.x, guess.y - this.last.y);
    // Within reach of where it should be. After a gap it may be anywhere, but then it has to look the same.
    const range = this.gone ? Infinity : Math.max(1.6 * size, 12) + 1.5 * speed + 0.06 * w;
    const far = (b: Blob) => { const m = mid(b); return Math.hypot(m.x - guess.x, m.y - guess.y); };
    const alike = (b: Blob) => (usual ? Math.min(b.area, usual) / Math.max(b.area, usual) : 1);
    let list = all.filter((b) => far(b) <= range && (!this.gone || alike(b) > 0.5));
    if (start) list = all.filter((b) => { const m = mid(b); const l = this.last; return Math.abs(m.x - l.x) < l.width / 2 + 2 && Math.abs(m.y - l.y) < l.height / 2 + 2; });
    const like = all.filter((b) => alike(b) > 0.6);
    const near = (b: Blob, q: { x: number; y: number }) => { const m = mid(b); return Math.hypot(m.x - q.x, m.y - q.y) < 0.5 * size; };
    if (!start && this.strangers.length && (this.gone || like.length <= this.strangers.length)) list = list.filter((b) => (!this.gone && near(b, this.last)) || !this.strangers.some((q) => near(b, q)));
    // A screen recorder makes no frame while nothing changes. After such a hole, a thing that is still where it was
    // last seen has rested there, and is not one like it further along the way it was going.
    if (!start && !this.gone && this.hole) {
      const rested = list.find((b) => { const m = mid(b); return Math.hypot(m.x - this.last.x, m.y - this.last.y) < 1.5 && alike(b) > 0.9; });
      if (rested) { list = [rested]; this.speed = { x: 0, y: 0 }; }
    }
    // Those are followed on while the thing itself is out of sight.
    if (!list.length) {
      this.strangers = this.strangers.map((q) => { const b = like.find((x) => near(x, q)); return b ? mid(b) : q; });
      return undefined;
    }
    const cost = (b: Blob) => (start ? -b.area : this.gone ? 1 - alike(b) : far(b) / (size + 6) + 0.7 * (1 - alike(b)));
    list.sort((a, b) => cost(a) - cost(b));
    const b = list[0];
    // Centre of the colour, counting half-covered edge px by how much they are covered.
    let [s, sx, sy, xx, yy, xy, xl, xr, yt, yb] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const [x0, y0, x1, y1] = [Math.max(0, b.x - 2), Math.max(0, b.y - 2), Math.min(w, b.x + b.width + 2), Math.min(h, b.y + b.height + 2)];
    const cols = new Float32Array(x1 - x0);
    const rows = new Float32Array(y1 - y0);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const c = 1 - dist(p.data, (y * w + x) * 4, rgb) / reach;
      if (c < 0.12) continue;
      const v = Math.min(1, c / 0.92);
      s += v; sx += v * (x + 0.5); sy += v * (y + 0.5);
      xx += v * (x - x0) ** 2; yy += v * (y - y0) ** 2; xy += v * (x - x0) * (y - y0);
      cols[x - x0] = Math.max(cols[x - x0], v);
      rows[y - y0] = Math.max(rows[y - y0], v);
    }
    xl = b.x; xr = b.x + b.width; yt = b.y; yb = b.y + b.height;
    // The outermost px count by how much they are covered, so a size can be finer than whole px.
    // A coded picture shifts the colour of all of it by a few levels from one frame to the next, and that is no change of
    // size. So each line counts against what the middle one of the covered lines reaches, and not against the colour as it was.
    const edge = (list: Float32Array, a: number, z: number) => {
      const top = median([...list].filter((v) => v > 0.5)) ?? 1;
      let n = 0;
      for (let i = a; i < z; i++) n += Math.min(1, (list[i] ?? 0) / top);
      return n;
    };
    const width = Math.max(1, edge(cols, 0, cols.length));
    const height = Math.max(1, edge(rows, 0, rows.length));
    const second = list[1];
    // Two that fit alike, close to each other: which is which cannot be told.
    const twin = !start && !!second && cost(second) - cost(b) < 0.35 && alike(second) > 0.6 && (this.gone > 0 || far(second) < 1.5 * size);
    // Two that touch are twice as large at once. A thing that grows does so step by step, or there was no other one before.
    const merged = !start && !!usual && b.area > 1.55 * usual && this.areas.length >= 2 && (this.mixed !== undefined || this.gone > 0 || (this.others && b.area > 1.3 * this.areas[this.areas.length - 1]));
    this.others = all.some((x) => x !== b && x.area > 0.2 * b.area);
    const sides: Sides = { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height };
    const hidden = !start && !!usual && b.area < 0.72 * usual && this.areas.length >= 2 && (this.gone > 0 || !this.shrinks(sides, b.area));
    const atEdge = xl <= 0 || yt <= 0 || xr >= w || yb >= h;
    // While one covers the other there is only one to see, and that is no proof of which it is.
    if (twin || merged) this.mixed = p.t;
    else if (this.mixed !== undefined && (Math.abs(p.t - this.mixed) > 600 || (second && alike(second) > 0.6 && alike(b) > 0.8))) { this.mixed = undefined; this.gone = Math.max(1, this.gone); }
    const status: Status = this.mixed !== undefined ? "ambiguous" : atEdge ? "edge" : hidden ? "partly-hidden" : "seen";
    // Not told apart: then nobody knows which of them is the stranger.
    this.strangers = this.mixed !== undefined ? [] : like.filter((x) => x !== b).map(mid);
    if (status === "seen") {
      this.areas.push(b.area);
      this.boxes.push(sides);
      for (const k of ["left", "right", "top", "bottom"] as const) this.went[k] = Math.max(this.went[k], Math.abs(sides[k] - this.boxes[0][k]));
      this.usual = { width: b.width, height: b.height };
    }
    // Hidden for long at a steady size: it has become smaller. Then that is its size.
    else if (hidden && !atEdge) {
      const before = this.list.slice(-6);
      // A strip that is left of a card is another shape, and not a smaller card.
      const shape = this.usual ? (b.width / b.height) / (this.usual.width / this.usual.height) : 1;
      if (shape > 0.6 && shape < 1.6 && before.length === 6 && before.every((q) => q.status === "partly-hidden" && Math.abs((q.width! * q.height!) / (width * height * this.k ** 2) - 1) < 0.06)) { this.areas = [b.area]; this.usual = { width: b.width, height: b.height }; }
    }
    const axis = axisOf(xx / s - (sx / s - x0 - 0.5) ** 2, yy / s - (sy / s - y0 - 0.5) ** 2, xy / s - (sx / s - x0 - 0.5) * (sy / s - y0 - 0.5));
    return { status, x: sx / s, y: sy / s, width, height, fill: s / (width * height), score: Math.max(0.05, Math.min(1, alike(b) * (twin ? 0.5 : 1))), faint: Math.min(1, reach / this.stood), ...(axis ? { axis } : {}) };
  }

  /** Whether it gets smaller, step by step: where it is, or all of it alike on its way. */
  private shrinks(now: Sides, area: number): boolean {
    if (area < 0.4 * this.areas[this.areas.length - 1]) return false;
    const recent = this.boxes.slice(-15);
    const size = (q: Sides) => (q.right - q.left) * (q.bottom - q.top);
    const was = recent.reduce((m, q) => (size(q) > size(m) ? q : m));
    const fixed = (k: keyof Sides) => this.went[k] <= 1;
    if (shrank(was, now, { left: fixed("left"), right: fixed("right"), top: fixed("top"), bottom: fixed("bottom") }, 1.5)) return true;
    // On its way it keeps its proportions and what of its box it fills. What covers a thing takes one side away and leaves the others.
    const areas = this.areas.slice(-4);
    const [last, before] = [recent[recent.length - 1], recent[Math.max(0, recent.length - 3)]];
    const same = (p: number, q: number) => p / q > 0.85 && p / q < 1.18;
    const wide = (q: Sides) => (q.right - q.left) / (q.bottom - q.top);
    const steps = [...areas, area].every((v, i, l) => i === 0 || v <= 1.05 * l[i - 1]) && areas.length >= 3;
    const held = ([["left", "right"], ["top", "bottom"]] as const).every(([a, b]) => { const [p, q] = [Math.abs(now[a] - before[a]), Math.abs(now[b] - before[b])]; return Math.min(p, q) <= 1 && Math.max(p, q) > 1; });
    return steps && !held && area > 0.6 * areas[areas.length - 1] && same(wide(now), wide(last)) && same(wide(now), wide(was)) && same(area / size(now), this.areas[this.areas.length - 1] / size(last));
  }

  /**
   * Its colour as it is now, when that changed where the thing stands: it fades, or gets another colour. Taken
   * over only while a piece of the same size is there, so that what is behind it is never taken for the thing.
   */
  private fresh(p: Picture): void {
    const l = this.last;
    const look = this.look.color!;
    const [w, h] = [p.width, p.height];
    const px = (x: number, y: number) => (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4;
    const core: number[] = [];
    for (let y = Math.ceil(l.y - 0.3 * l.height); y < l.y + 0.3 * l.height; y++) for (let x = Math.ceil(l.x - 0.3 * l.width); x < l.x + 0.3 * l.width; x++) core.push(px(x, y));
    // The middle of a small thing is mixed with its edge in a coded picture, and is then not its colour.
    if (core.length < 40) return;
    const mid = (n: number, from: number[]) => { const v = from.map((i) => p.data[i + n]).sort((a, b) => a - b); return v[v.length >> 1]; };
    const now = [0, 1, 2].map((n) => mid(n, core)) as unknown as RGB;
    if (Math.hypot(now[0] - look.rgb[0], now[1] - look.rgb[1], now[2] - look.rgb[2]) < Math.max(3, 0.06 * look.reach)) return;
    const box = { x: l.x - l.width / 2, y: l.y - l.height / 2, width: l.width, height: l.height };
    const pad = Math.max(3, Math.round(0.2 * Math.max(l.width, l.height)));
    const [x0, y0, x1, y1] = [Math.max(0, Math.floor(box.x - pad)), Math.max(0, Math.floor(box.y - pad)), Math.min(w, Math.ceil(box.x + box.width + pad)), Math.min(h, Math.ceil(box.y + box.height + pad))];
    const ring: number[] = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (x < box.x - 2 || y < box.y - 2 || x > box.x + box.width + 1 || y > box.y + box.height + 1) ring.push(dist(p.data, px(x, y), now));
    ring.sort((a, b) => a - b);
    const near = ring[Math.floor(0.04 * ring.length)] ?? 0;
    if (near < FAINT.apart) return;
    const reach = Math.min(near, 170);
    const [piece] = piecesIn(p, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, now, 0.5 * reach);
    if (!piece || Math.abs(piece.width - l.width) > Math.max(2, 0.06 * l.width) || Math.abs(piece.height - l.height) > Math.max(2, 0.06 * l.height)) return;
    this.look.color = { ...look, rgb: now, reach };
  }

  private byPattern(p: Picture, guess: { x: number; y: number }, start: boolean): Found | undefined {
    const g = this.look.grid;
    const [w0, h0] = [this.last.width / this.scale, this.last.height / this.scale];
    if (start) return { status: "seen", x: this.last.x, y: this.last.y, width: this.last.width, height: this.last.height, score: 1, faint: 1 };
    const [plane, soft] = [planeOf(p), this.look.soft];
    const haze = soften(plane, this.blur);
    const at = (x: number, y: number, s: number) => agree(g, plane, x, y, w0 * s, h0 * s);
    // A soft thing agrees with itself at almost any size. Without a price for each change its size would creep away.
    const worth = (v: number, s: number) => v - 0.2 * Math.abs(Math.log(s));
    const reach = this.gone ? Math.max(p.width, p.height) : Math.max(8, 0.5 * Math.max(w0, h0)) + 1.5 * Math.hypot(guess.x - this.last.x, guess.y - this.last.y) + 0.03 * p.width;
    const stride = Math.max(1, Math.min(w0, h0) / 10, reach / (this.rough ? 20 : 40));
    const hits: { x: number; y: number; v: number }[] = [];
    for (let y = Math.max(0, guess.y - reach); y <= Math.min(p.height, guess.y + reach); y += stride) for (let x = Math.max(0, guess.x - reach); x <= Math.min(p.width, guess.x + reach); x += stride) hits.push({ x, y, v: agree(soft, haze, x, y, w0 * this.scale, h0 * this.scale) });
    if (!hits.length) return undefined;
    hits.sort((a, b) => b.v - a.v);
    const fine = (h: { x: number; y: number }) => {
      let best = { x: h.x, y: h.y, s: this.scale, v: at(h.x, h.y, this.scale) };
      for (let step = stride / 2; step > (this.rough ? 0.3 : 0.04); step /= 2) for (let round = 0; round < 4; round++) {
        const c = best;
        for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const v = at(c.x + i * step, c.y + j * step, c.s); if (worth(v, c.s) > worth(best.v, best.s)) best = { x: c.x + i * step, y: c.y + j * step, s: c.s, v }; }
        for (const f of [1 + step / w0, 1 - step / w0]) { const v = at(c.x, c.y, c.s * f); if (worth(v, c.s * f) > worth(best.v, best.s) + 1e-4) best = { x: c.x, y: c.y, s: c.s * f, v }; }
        if (best === c) break;
      }
      return best;
    };
    const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) > 0.6 * w0 || Math.abs(a.y - b.y) > 0.6 * h0;
    // A fine pattern has a peak narrower than the steps of the search, so the best few places are all looked at closely.
    const tries = [guess, { x: this.last.x, y: this.last.y }];
    for (const h of hits.slice(0, 40)) if (tries.length < 6 && !tries.some((q) => Math.hypot(q.x - h.x, q.y - h.y) < 1.5 * stride)) tries.push(h);
    let found: ReturnType<typeof fine> | undefined;
    for (const [i, q] of tries.entries()) {
      const f = fine(q);
      if (!found || f.v > found.v) found = f;
      // Found where it should be, and as good as it can be after coding: no need to look further.
      if (i >= (this.rough ? 0 : 1) && found.v > 0.96) break;
    }
    if (!found) return undefined;
    const best = found;
    const other = hits.find((h) => apart(h, best));
    const second = other && other.v > 0.5 ? fine(other) : undefined;
    if (best.v < (this.gone ? 0.8 : 0.62)) return undefined;
    const [width, height] = [w0 * best.s, h0 * best.s];
    const twin = !!second && apart(second, best) && second.v > best.v - 0.06;
    const atEdge = best.x - width / 2 < -1 || best.y - height / 2 < -1 || best.x + width / 2 > p.width + 1 || best.y + height / 2 > p.height + 1;
    this.scale = best.s;
    return { status: twin ? "ambiguous" : atEdge ? "edge" : best.v < 0.7 ? "partly-hidden" : "seen", x: best.x, y: best.y, width, height, score: Math.max(0, best.v), faint: Math.min(1, gridOf(plane, best.x, best.y, width, height, g.w, g.h).norm / g.norm) };
  }
}

/**
 * Something that moves, when nobody said what to follow: px that at the middle time are unlike both the
 * earlier and the later picture belong to a thing that is there only then.
 */
export function moverIn(before: Picture, now: Picture, after: Picture, width: number, level = 36): Rect[] {
  const bits = new Uint8Array(now.width * now.height);
  const off = (a: Picture, i: number) => Math.max(Math.abs(a.data[i] - now.data[i]), Math.abs(a.data[i + 1] - now.data[i + 1]), Math.abs(a.data[i + 2] - now.data[i + 2]));
  for (let i = 0; i < bits.length; i++) bits[i] = off(before, i * 4) > level && off(after, i * 4) > level ? 1 : 0;
  const k = width / now.width;
  return blobs({ width: now.width, height: now.height, bits }, Math.max(6, 0.0004 * bits.length)).slice(0, 5).map((b) => ({ x: b.x * k, y: b.y * k, width: b.width * k, height: b.height * k }));
}
