// The character animation inspector: joints as tracks over time, on a reference and on the current rig.
//
// Three things are measured apart, so none can hide another: where the body goes (travel), how it is
// posed (the direction of each bone, which does not depend on the size of the rig), and where the points
// are as they stand. A planted foot is judged in the time the REFERENCE stands on it: a foot that slides
// would otherwise only shorten its own stance and look fine.
import { z } from "zod";
import { InputError } from "../capture.js";
import { saveEvidence } from "../checks/evidence.js";
import type { CheckContext } from "../checks/page.js";
import { round2, type Verdict } from "../checks/verdict.js";
import { curvePicture, finite, idSchema, median, quantity, round3, signed, svgPicture, svgText, verdictOf, type Cause, type Film, type SceneCheck, type SceneOutcome } from "./common.js";
import { cutBetween, loadExport, placeAt, sideSchema, trackOf, type LoadedExport, type Sample } from "./export.js";
import { framePairs, names } from "./timeline.js";

/** Role to track id. Known roles: root, pelvis, chest, neck, head, and shoulder, elbow, wrist, hand, hip, knee, ankle, heel, toe with L or R. Others are free. */
const rolesSchema = z.record(idSchema, idSchema);
const pairSchema = z.object({ reference: z.array(idSchema).min(1).max(12), current: z.array(idSchema).min(1).max(12) }).strict();

export const animationSchema = z
  .object({
    version: z.literal(1),
    op: z.literal("animation"),
    reference: sideSchema,
    current: sideSchema,
    roles: z.union([z.object({ reference: rolesSchema, current: rolesSchema }).strict(), rolesSchema]),
    /** Joints whose distances add up to the body length, such as hipL, kneeL, ankleL. Found by itself when left out. */
    body: z.array(idSchema).min(2).max(8).optional(),
    /** Image tracks of things that stand still in the scene. They take the movement of the camera out. */
    fixed: z.union([z.array(idSchema).min(1).max(12), pairSchema]).optional(),
    /** When the reference stands on this joint, ms on its own time axis. */
    contacts: z.array(z.object({ role: idSchema, from: finite, to: finite }).strict()).max(40).default([]),
    /** Find those times in the reference: low over the floor and slow for long enough. */
    findContacts: z.object({ maxHeight: finite.nonnegative(), maxSpeed: finite.positive(), minMs: finite.positive(), roles: z.array(idSchema).min(1).max(8).optional() }).strict().optional(),
    hold: z.array(z.object({ hand: idSchema, object: z.union([idSchema, z.object({ reference: idSchema, current: idSchema }).strict()]), from: finite, to: finite }).strict()).max(20).default([]),
    tolerances: z
      .object({
        /** In the unit of the tracks: scene units, or px for image tracks. */
        place: finite.positive(),
        slide: finite.positive().optional(),
        degrees: finite.positive().max(90).default(5),
        ms: finite.nonnegative().default(20),
        /** How much a bone may change its length more than the reference does, as a share of it. */
        stretch: finite.positive().max(1).default(0.1),
      })
      .strict(),
    /** Points further apart in time than this are not joined. */
    maxGapMs: finite.positive().max(10_000).default(100),
    maxShiftMs: finite.positive().max(5000).default(500),
  })
  .strict();
export type AnimationSpec = z.infer<typeof animationSchema>;

// ---- Reading a side --------------------------------------------------------------------------------

type V = number[];
// These run millions of times in a search over time, so they are written out for two and three numbers.
const sub = (a: V, b: V): V => (a.length === 3 ? [a[0] - b[0], a[1] - b[1], a[2] - b[2]] : [a[0] - b[0], a[1] - b[1]]);
const add = (a: V, b: V): V => (a.length === 3 ? [a[0] + b[0], a[1] + b[1], a[2] + b[2]] : [a[0] + b[0], a[1] + b[1]]);
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + (a.length === 3 ? a[2] * b[2] : 0);
const len = (a: V): number => Math.sqrt(dot(a, a));
/** How far a bone of length `l` may turn when its ends are off by `e`. */
const swing = (e: number, l: number): number => (Math.asin(Math.min(1, e / l)) * 180) / Math.PI;
/** Degrees between two directions. Undefined when one of them has no length to speak of. */
export function turnBetween(a: V, b: V): number | undefined {
  const n = len(a) * len(b);
  if (!(len(a) > 1e-9) || !(len(b) > 1e-9)) return undefined;
  return (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / n))) * 180) / Math.PI;
}

interface Body {
  label: "reference" | "current side";
  e: LoadedExport;
  tracks: Map<string, Sample[]>;
  fixed: Sample[][];
  /** Where the fixed points start in the reference: both sides are put into that frame. */
  home: V;
  maxGap: number;
}
interface Spot {
  p: V;
  /** How far the place may be off: what the export says, and what a straight line between samples can miss. */
  e: number;
  /** The part of it that the export says. */
  own: number;
}

/** How far a curve through these samples may lie from the straight line between two of them. */
function bend(s: readonly Sample[], i: number): number {
  const [a, b, c] = [s[i - 1]?.at, s[i]?.at, s[i + 1]?.at];
  return a && b && c ? len(sub(sub(a, b), sub(b, c))) / 8 : 0;
}
function spot(s: readonly Sample[], t: number, maxGap: number, cuts: readonly number[]): Spot | undefined {
  let [lo, hi] = [0, s.length - 1];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  if (s[lo].t === t) return s[lo].at ? { p: s[lo].at!, e: s[lo].error ?? 0, own: s[lo].error ?? 0 } : undefined;
  const p = placeAt(s, t, maxGap, cuts);
  if (!p) return undefined;
  const own = Math.max(s[lo - 1].error ?? 0, s[lo].error ?? 0);
  return { p, own, e: own + Math.max(bend(s, lo - 1), bend(s, lo)) };
}

function place(b: Body, role: string, t: number): Spot | undefined {
  const s = b.tracks.get(role);
  const at = s && spot(s, t, b.maxGap, b.e.cuts);
  if (!at || !b.fixed.length) return at;
  const f = still(b, t);
  return f && { p: add(sub(at.p, f.p), b.home), e: at.e + f.e, own: at.own + f.own };
}
function still(b: Body, t: number): Spot | undefined {
  const all = b.fixed.map((s) => spot(s, t, b.maxGap, b.e.cuts));
  if (!all.length || all.some((x) => !x)) return undefined;
  return { p: all.reduce((n, x) => add(n, x!.p), [0, 0]).map((v) => v / all.length), e: Math.max(...all.map((x) => x!.e)), own: Math.max(...all.map((x) => x!.own)) };
}

/** Only a point that was seen counts as evidence, also when the export wrote a guess for a hidden one. */
const seenOnly = (s: readonly Sample[], turn: (p: V) => V): Sample[] => s.map((x) => ({ ...x, at: x.at && (x.state ?? "seen") === "seen" ? (turn(x.at) as Sample["at"]) : null }));

/** How the current time axis, names and heading are read to match the reference. */
interface View {
  swap?: "all" | "arms" | "legs";
  shift: number;
  speed: number;
  yaw: number;
}
const AS_IS: View = { shift: 0, speed: 1, yaw: 0 };

/** Roles are free words, also "constructor". */
const own = <T>(o: Record<string, T>, key: string): T | undefined => (Object.hasOwn(o, key) ? o[key] : undefined);
const PARENTS: Record<string, string[]> = {
  chest: ["pelvis"], neck: ["chest", "pelvis"], head: ["neck", "chest", "pelvis"],
  shoulder: ["chest", "neck", "pelvis"], elbow: ["shoulder", "chest", "pelvis"], wrist: ["elbow", "shoulder", "pelvis"], hand: ["wrist", "elbow", "shoulder", "pelvis"],
  hip: ["pelvis"], knee: ["hip", "pelvis"], ankle: ["knee", "hip", "pelvis"], heel: ["ankle", "knee", "hip", "pelvis"], toe: ["ankle", "heel", "knee", "hip", "pelvis"],
};
const LIMB = /^(shoulder|elbow|wrist|hand|hip|knee|ankle|heel|toe)([LR])$/;
const SWAPS = { all: /[LR]$/, arms: /^(shoulder|elbow|wrist|hand)[LR]$/, legs: /^(hip|knee|ankle|heel|toe)[LR]$/ };
const FOOT = /^(heel|toe|ankle)[LR]$/;
const other = (role: string): string => role.replace(/[LR]$/, (c) => (c === "L" ? "R" : "L"));

/** What is compared of one joint: the direction of the bone that leads to it, or its place when no bone does. */
interface Feature {
  role: string;
  from?: string;
  /** Without a bone: the joint whose movement is taken out before places are compared. */
  against?: string;
  tol: number;
}
interface Summary {
  f: Feature;
  verdict: Verdict;
  n: number;
  off: number;
  first?: number;
  worst?: { t: number; dev: number; e: number; a: V; b: V };
  /** The smallest deviation: close to the largest one means a constant offset. */
  least: number;
  endFits: boolean;
  /** How much the joint itself moves here, in the unit of the tolerance: the reference, where that ends, and now. */
  moves: number;
  leaves: number;
  movesNow: number;
  blind: Map<string, number[]>;
  beyond: number;
  /** The deviation in tolerances, on average. */
  mean: number;
  /** It trembles through the whole clip, as noise does. */
  shaky: boolean;
  stretch?: { t: number; dev: number };
  size: { ref?: number; cur?: number };
}

class Pair {
  readonly up: number | undefined;
  readonly start: number;
  /** Body length now over the one of the reference. */
  size = 1;
  lengths: { ref?: number; cur?: number; joints?: string[] } = {};
  /** Why places in the pictures do not compare. Directions still do. */
  apart?: string;
  private known?: { v: View; list: number[] };
  private heights = new Map<string, "raw" | "scaled" | "unknown">();
  constructor(readonly ref: Body, readonly cur: Body, readonly world: boolean, readonly spec: AnimationSpec, readonly times: number[]) {
    this.up = world ? (ref.e.coordinates.up === "+Y" ? 1 : 2) : undefined;
    this.start = times[0];
  }
  /** The bodies differ in size by more than a rounding. */
  get resized(): boolean {
    return Math.abs(this.size - 1) > 0.02;
  }
  /** The parts of a vector along the floor. In a picture that is all of it. */
  flat = (p: V): V => (this.up === undefined ? p : p.filter((_, i) => i !== this.up));
  toCur = (t: number, v: View): number => this.start + v.shift + (t - this.start) * v.speed;
  toRef = (t: number, v: View): number => this.start + (t - this.start - v.shift) / v.speed;
  named = (role: string, v: View): string => (v.swap && SWAPS[v.swap].test(role) && this.cur.tracks.has(other(role)) ? other(role) : role);
  now = (role: string, t: number, v: View): Spot | undefined => place(this.cur, this.named(role, v), this.toCur(t, v));
  /** The two axes along the floor, in the order in which a positive turn around the upright one goes. */
  get level(): [number, number] {
    return this.up === 1 ? [2, 0] : [0, 1];
  }
  spun(p: V, deg: number): V {
    if (!deg || this.up === undefined) return p;
    const [i, j] = this.level;
    const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    const out = [...p];
    out[i] = c * p[i] - s * p[j];
    out[j] = s * p[i] + c * p[j];
    return out;
  }

  private lost = (b: Body, role: string, t: number): string => `${b.fixed.length && !still(b, t) ? "the fixed points" : role} in the ${b.label}`;

  /** The lowest place of any foot in the whole clip. */
  lowest(b: Body) {
    const feet = [...b.tracks].filter(([r]) => FOOT.test(r) && this.ref.tracks.has(r) && this.cur.tracks.has(r));
    const all = feet.flatMap(([role, s]) => s.flatMap((x) => (x.at ? [{ role, h: x.at[this.up!], e: x.error ?? 0, t: x.t }] : [])));
    return all.length ? all.reduce((a, x) => (x.h < a.h ? x : a)) : undefined;
  }
  /** The height of the floor on both sides, or where both have their lowest foot. */
  get ground(): [number, number] | undefined {
    if (this.ref.e.floor !== undefined && this.cur.e.floor !== undefined) return [this.ref.e.floor, this.cur.e.floor];
    const [a, b] = [this.lowest(this.ref), this.lowest(this.cur)];
    return a && b && Math.abs(a.h - b.h) <= this.spec.tolerances.place ? [a.h, a.h] : undefined;
  }
  /**
   * A rig of another size carries its body higher or lower: its height is compared as it is, or over the floor
   * and by its size. One of the two holds for the whole clip, or a body could fall from one into the other.
   */
  heightOf(role: string): "raw" | "scaled" | "unknown" {
    const known = this.heights.get(role);
    if (known) return known;
    const mid = (b: Body) => median((b.tracks.get(role) ?? []).flatMap((x) => (x.at ? [x.at[this.up!]] : [])));
    const [a, b, g] = [mid(this.ref), mid(this.cur), this.ground];
    const raw = a === undefined || b === undefined ? 0 : Math.abs(b - a);
    const as = !raw || (g ? raw <= Math.abs(b! - g[1] - this.size * (a! - g[0])) : raw <= this.spec.tolerances.place) ? "raw" : g ? "scaled" : "unknown";
    this.heights.set(role, as);
    return as;
  }

  /** One joint at one moment. A string names what was not seen. */
  at(f: Feature, t: number, v: View): { dev: number; e: number; own: number; a: V; b: V; tip?: { dev: number; e: number; own: number } } | string {
    const [a, b] = [place(this.ref, f.role, t), this.now(f.role, t, v)];
    if (!a) return this.lost(this.ref, f.role, t);
    if (!b) return this.lost(this.cur, this.named(f.role, v), this.toCur(t, v));
    if (!f.from && f.against) {
      const [o, q] = [place(this.ref, f.against, t), this.now(f.against, t, v)];
      if (!o) return this.lost(this.ref, f.against, t);
      if (!q) return this.lost(this.cur, f.against, this.toCur(t, v));
      const [x, y] = [sub(a.p, o.p), this.spun(sub(b.p, q.p), v.yaw).map((n) => n / this.size)];
      return { dev: len(sub(y, x)), e: a.e + b.e + o.e + q.e, own: a.own + b.own + o.own + q.own, a: x, b: y };
    }
    if (!f.from) {
      const d = sub(b.p, a.p);
      if (this.up !== undefined && this.resized) {
        const as = this.heightOf(f.role);
        if (as === "scaled") d[this.up] = b.p[this.up] - this.ground![1] - this.size * (a.p[this.up] - this.ground![0]);
        else if (as === "unknown") d[this.up] = 0;
      }
      return { dev: len(d), e: a.e + b.e, own: a.own + b.own, a: a.p, b: add(a.p, d) };
    }
    const [pa, pb] = [place(this.ref, f.from, t), this.now(f.from, t, v)];
    if (!pa) return this.lost(this.ref, f.from, t);
    if (!pb) return this.lost(this.cur, this.named(f.from, v), this.toCur(t, v));
    const [x, y] = [sub(a.p, pa.p), this.spun(sub(b.p, pb.p), v.yaw)];
    const dev = turnBetween(x, y);
    if (dev === undefined) return `the direction of ${f.role}`;
    const [lx, ly] = [len(x), len(y)];
    return {
      dev, e: swing(a.e + pa.e, lx) + swing(b.e + pb.e, ly), own: swing(a.own + pa.own, lx) + swing(b.own + pb.own, ly), a: x, b: y,
      tip: { dev: len(sub(y.map((n) => (n * lx) / ly), x)), e: a.e + pa.e + ((b.e + pb.e) * lx) / ly, own: a.own + pa.own + ((b.own + pb.own) * lx) / ly },
    };
  }

  sum(f: Feature, v: View, times: readonly number[] = this.allTimes(v)): Summary {
    const s: Summary = { f, verdict: "unknown", n: 0, off: 0, least: Infinity, endFits: false, moves: 0, leaves: 0, movesNow: 0, blind: new Map(), beyond: 0, mean: 0, shaky: false, size: {} };
    const mine = this.ref.tracks.get(f.role)!;
    const theirs = this.cur.tracks.get(this.named(f.role, v))!;
    const near = this.spec.tolerances.place;
    let [firm, vague, worstBad, jumps, power] = [0, false, false, 0, 0];
    let start: { a: V; b: V } | undefined;
    let before: V | undefined;
    const gone = (from: V, to: V) => (f.from ? (turnBetween(from, to) ?? 0) : len(sub(to, from)));
    const outside = (list: Sample[], t: number) => Math.max(list[0].t - t, t - list[list.length - 1].t);
    const [endMine, endTheirs] = [mine, theirs].map((l) => (l.length > 1 ? l[l.length - 1].t - l[l.length - 2].t : 0));
    const lens: { t: number; a: number; b: number; e: number }[] = [];
    for (const t of times) {
      const out = outside(theirs, this.toCur(t, v));
      const outRef = outside(mine, t);
      if ((out > 0 && (v.shift || v.speed !== 1 || out < endTheirs)) || (outRef > 0 && outRef < endMine)) {
        // The last frame of a clip at another rate, or a part that a shifted clip no longer covers.
        s.beyond++;
        continue;
      }
      const m = this.at(f, t, v);
      if (typeof m === "string") {
        if (!s.blind.has(m)) s.blind.set(m, []);
        s.blind.get(m)!.push(t);
        continue;
      }
      s.n++;
      start ??= m;
      s.leaves = gone(start.a, m.a);
      s.moves = Math.max(s.moves, s.leaves);
      s.movesNow = Math.max(s.movesNow, gone(start.b, m.b));
      s.least = Math.min(s.least, m.dev + m.e);
      s.mean += m.dev / f.tol;
      // On a short bone a rounded coordinate already looks like a turn. It counts when it also moves the end of the bone.
      const limits = [{ dev: m.dev, e: m.e, own: m.own, tol: f.tol }, ...(m.tip ? [{ ...m.tip, tol: near }] : [])];
      const bad = limits.every((x) => x.dev - x.e > x.tol + 1e-9);
      if (limits.some((x) => x.dev + x.e <= x.tol + 1e-9)) firm++;
      // What a straight line between samples misses is no fault of the export. An error it declares is.
      else if (!bad && m.own > 0 && limits.every((x) => Math.max(0, x.dev - x.e + x.own) + x.own > x.tol + 1e-9)) vague = true;
      s.endFits = !bad;
      if (bad) {
        s.off++;
        s.first ??= t;
      }
      const d = sub(f.from ? m.b.map((n) => (n * len(m.a)) / len(m.b)) : m.b, m.a);
      if (before) jumps += len(sub(d, before)) ** 2;
      power += len(d) ** 2;
      before = d;
      if (!s.worst || (bad && !worstBad) || (bad === worstBad && m.dev - m.e > s.worst.dev - s.worst.e + 1e-9)) [s.worst, worstBad] = [{ t, dev: m.dev, e: m.e, a: m.a, b: m.b }, bad];
      if (f.from) lens.push({ t, a: len(m.a), b: len(m.b), e: Math.sin((Math.min(90, m.e) * Math.PI) / 180) });
    }
    s.mean /= s.n || 1;
    // Independent errors jump by twice their own square on average, a movement by far less. One frame that pops does so too,
    // but is right in all others, while the largest of a hundred errors is about three times their average. Fewer than 8 samples show neither.
    s.shaky = s.n > 7 && jumps > power && s.mean * f.tol * 5 > (s.worst?.dev ?? 0);
    if (lens.length) {
      const [a, b] = [median(lens.map((x) => x.a))!, median(lens.map((x) => x.b))!];
      s.size = { ref: a, cur: b };
      for (const x of lens) {
        const dev = Math.abs(x.b / b - x.a / a) - 2 * x.e;
        if (dev > (s.stretch?.dev ?? this.spec.tolerances.stretch) && dev * b > near) s.stretch = { t: x.t, dev };
      }
    }
    if (this.apart && !f.from) s.off = 0;
    const open = s.blind.size || !s.n || vague || firm * 2 < s.n || (!f.from && (this.apart || (!f.against && this.up !== undefined && this.resized && this.heightOf(f.role) === "unknown")));
    // Moments that cannot be decided are tolerated between samples, but not when they are most of what there is.
    s.verdict = s.off ? "fail" : open ? "unknown" : "pass";
    return s;
  }

  /** Every moment one of the sides has a sample for, on the time axis of the reference. */
  allTimes(v: View): number[] {
    if (this.known?.v === v) return this.known.list;
    const [a, b] = [this.times[0], this.times[this.times.length - 1]];
    const set = new Set(this.times);
    for (const s of this.cur.tracks.values()) for (const x of s) {
      const t = this.toRef(x.t, v);
      if (t > a && t < b) set.add(t);
    }
    this.known = { v, list: [...set].sort((x, y) => x - y) };
    return this.known.list;
  }
}

// ---- One explanation for many joints ----------------------------------------------------------------

interface Reading {
  view: View;
  sums: Summary[];
  /** Other changes that fit as well. */
  or?: View[];
}
interface Readings {
  best?: Reading;
  /** Joints whose deviation comes and goes, so that a delay could be behind it. */
  varying: number;
  /** The shifts that were tried: at least 60% of the reference has to stay covered. */
  tried: [number, number];
}

const varies = (s: Summary): boolean => s.worst!.dev + s.worst!.e - s.least > s.f.tol;

/** Is there one change (names, heading, start, speed) after which nearly everything fits? */
function readings(p: Pair, features: Feature[], root: Feature | undefined, before: Summary[], sameClock: boolean): Readings {
  const off = before.filter((s) => s.off);
  const end = p.times[p.times.length - 1];
  const ends = [...p.cur.tracks.values()].reduce(([a, b], s) => [Math.min(a, s[0].t), Math.max(b, s[s.length - 1].t)], [Infinity, -Infinity]);
  const [least, most] = [ends[0] - end + 0.6 * (end - p.start), ends[1] - p.start - 0.6 * (end - p.start)];
  // Twice as far as asked: a repeating movement also fits one cycle away, and that has to be seen.
  const far = Math.max(2 * p.spec.maxShiftMs, sameClock ? 0 : 0.4 * (end - p.start));
  // A constant offset is no proof of a delay, and neither is a joint that stands still in the reference. Only the path
  // of the body looks the same when it is late by a whole step.
  const moving = off.filter((s) => (varies(s) || s.f === root) && s.moves > 2 * s.f.tol).sort((a, b) => b.worst!.dev / b.f.tol - a.worst!.dev / a.f.tol);
  const out: Readings = { varying: moving.length, tried: [Math.max(-far, least), Math.min(far, most)] };
  if (!off.length) return out;
  const left = (r: Reading) => misses(r.sums);
  const calm = before.filter((s) => !s.off).map((s) => s.f);
  const level = (list: Summary[]) => list.reduce((n, s) => n + (calm.includes(s.f) ? s.mean : 0), 0);
  const good = (r: Reading): boolean =>
    left(r) < off.length && left(r) <= off.length / 3 && r.sums.every((s) => (!s.off || off.some((o) => o.f === s.f)) && s.n >= 0.6 * (s.n + s.beyond)) &&
    // The joints that fitted have to come closer too, or only some joints are late.
    (!!r.view.swap || !!r.view.yaw || level(r.sums) <= level(before) + 0.05 * calm.length);
  // A long clip is tried at some of its moments first. Only the best reading is measured in full, and has to hold there.
  const few = thin(p.allTimes(AS_IS), 160);
  const read = (view: View, times: number[] | undefined = few): Reading => ({ view, sums: features.map((f) => p.sum(f, view, times)) });
  const found: Reading[] = [];
  const bones = off.filter((s) => s.f.from);
  for (const swap of ["all", "arms", "legs"] as const) if (bones.some((s) => p.named(s.f.role, { ...AS_IS, swap }) !== s.f.role)) found.push(read({ ...AS_IS, swap }));
  if (p.world && bones.length > 1) {
    const [i, j] = p.level;
    let [dot, cross] = [0, 0];
    for (const f of features) for (const t of f.from ? few : []) {
      const m = p.at(f, t, AS_IS);
      if (typeof m === "string") continue;
      const n = len(m.a) * len(m.b);
      dot += (m.a[i] * m.b[i] + m.a[j] * m.b[j]) / n;
      cross += (m.b[i] * m.a[j] - m.b[j] * m.a[i]) / n;
    }
    found.push(read({ ...AS_IS, yaw: (Math.atan2(cross, dot) * 180) / Math.PI }));
  }
  const solved = () => found.some((r) => good(r) && !left(r));
  if (moving.length) {
    // The path of the body tells one step of a walk from the next, so it always takes part.
    const fit = timeFit(p, [...new Set([...moving.slice(0, 6).map((s) => s.f), ...(root ? [root] : [])])], out.tried);
    const proven = (r: Reading) => moving.some((s) => r.sums.some((x) => x.f === s.f && !x.off && x.moves > 2 * x.f.tol));
    found.push(...fit.shifts(AS_IS).map((v) => read(v)).filter(proven));
    if (!solved() && found[0]?.view.swap === "all") found.push(...fit.shifts(found[0].view).map((v) => read(v)).filter(proven));
    // When one change alone leaves nothing over, no speed can explain more.
    const v = solved() ? undefined : fit.speed();
    if (v) {
      const played = read(v);
      // A movement that goes further looks like one that runs faster. What settles it: the clip begins and ends
      // as the reference does, or a joint turns back at the moment the speed asks for.
      const turnsBack = moving.some((s) => played.sums.some((x) => x.f === s.f && !x.off && x.moves - x.leaves > 2 * x.f.tol));
      const rests = moving.every((s) => {
        const f = s.f;
        const track = p.cur.tracks.get(f.role)!;
        const vec = (t: number) => { const [a, b] = [place(p.cur, f.role, t), f.from ? place(p.cur, f.from, t) : undefined]; return a && (f.from ? b && sub(a.p, b.p) : a.p); };
        const calm = (list: Sample[], ref: number) => {
          const home = vec(Math.min(track[track.length - 1].t, Math.max(track[0].t, ref)));
          return !!home && list.every((x) => { const q = vec(x.t); return !q || (f.from ? (turnBetween(home, q) ?? 0) : len(sub(home, q))) <= f.tol; });
        };
        const [c0, c1] = [p.toCur(p.start, v), p.toCur(end, v)];
        return c0 >= track[0].t - p.spec.tolerances.ms && c1 <= track[track.length - 1].t + p.spec.tolerances.ms && calm(track.filter((x) => x.t < c0), c0) && calm(track.filter((x) => x.t > c1), c1);
      });
      if (Math.abs(v.speed - 1) * (end - p.start) > p.spec.tolerances.ms && (rests || turnsBack) && proven(played)) found.push(played);
    }
  }
  const mean = (r: Reading) => r.sums.reduce((n, s) => n + s.mean, 0) / r.sums.length;
  const alike = (a: Reading, b: Reading) => left(a) === left(b) && Math.abs(mean(a) - mean(b)) <= 0.05;
  const fits = found.filter(good);
  const best = fits.reduce<Reading | undefined>((a, b) => (!a ? b : alike(a, b) ? (Math.abs(b.view.shift) < Math.abs(a.view.shift) ? b : a) : left(a) < left(b) || (left(a) === left(b) && mean(a) < mean(b)) ? a : b), undefined);
  if (!best) return out;
  const full: Reading = { view: best.view, sums: features.map((f) => p.sum(f, best.view)), or: fits.filter((r) => r !== best && alike(r, best)).map((r) => r.view) };
  if (!good(full)) return out;
  return { ...out, best: full };
}

/** At most `most` of a list, evenly spread, with its first and last. */
const thin = (list: number[], most: number): number[] => (list.length <= most ? list : Array.from({ length: most }, (_, i) => list[Math.round((i * (list.length - 1)) / (most - 1))]));

const MAX_SPEED = 2.5;

/** 0, -1, 1, -2, 2 and so on up to n. */
const outwards = (n: number): number[] => [0, ...Array.from({ length: n }, (_, i) => [-i - 1, i + 1]).flat()];

/** The start shifts, each better than those around it, and the shift with a speed, that bring the moving joints closest to the reference. */
function timeFit(p: Pair, features: Feature[], [least, most]: [number, number]): { shifts: (base: View) => View[]; speed: () => View | undefined } {
  // From the end: that is where a wrong start or speed shows most, so a bad try is given up soonest.
  const times = [...thin(p.times, 40)].reverse();
  const [max, span] = [p.spec.maxShiftMs, p.times[p.times.length - 1] - p.start];
  const all = times.length * features.length;
  /** Infinity as soon as it is sure that `beat` cannot be reached. */
  const cost = (v: View, beat: number): number => {
    let [sum, n, lost] = [0, 0, 0];
    for (const t of times) for (const f of features) {
      const m = p.at(f, t, v);
      if (typeof m === "string") {
        if (all - ++lost < 0.6 * all) return Infinity;
        continue;
      }
      n++;
      sum += Math.min(6, m.dev / f.tol);
      if (sum / all > beat) return Infinity;
    }
    return !n ? Infinity : sum / n + (1e-3 * Math.abs(v.shift)) / max;
  };
  const shifts = (base: View): View[] => {
    const step = Math.max(10, (most - least) / 1000);
    const costs = new Map<number, number>();
    let low = Infinity;
    for (const i of outwards(Math.ceil(Math.max(-least, most, 0) / step))) {
      if (i * step < least || i * step > most) continue;
      // Below one tolerance on average it may fit, also when another shift is better so far.
      const c = cost({ ...base, shift: i * step }, Math.max(1, 2 * low));
      costs.set(i, c);
      low = Math.min(low, c);
    }
    const at = (i: number) => costs.get(i) ?? Infinity;
    const dips = [...costs.keys()].filter((i) => at(i) < Infinity && at(i) <= at(i - 1) && at(i) < at(i + 1) && costs.has(i - 1) && costs.has(i + 1)).sort((a, b) => at(a) - at(b)).slice(0, 5);
    return dips.map((i) => {
      let best = { shift: i * step, c: at(i) };
      for (let r = 1; r <= 6; r++) for (const [k, from] of outwards(3).map((k) => [k, best.shift])) {
        const shift = from + (k * step) / 3 ** r;
        const c = k ? cost({ ...base, shift }, best.c) : best.c;
        if (c < best.c) best = { shift, c };
      }
      return { ...base, shift: best.shift };
    });
  };
  const search = (shifts: number, speeds: number): View => {
    let best = { v: AS_IS, c: Infinity };
    let [ds, dk] = [max / shifts, Math.log(MAX_SPEED) / speeds];
    const tryAll = (s0: number, n: number, l0: number, m: number) => {
      // From the middle outwards: a good try early on ends the bad ones sooner.
      for (const i of outwards(n)) for (const j of outwards(m)) {
        const v = { ...AS_IS, shift: s0 + i * ds, speed: Math.exp(l0 + j * dk) };
        const c = Math.abs(v.shift) > max ? Infinity : cost(v, best.c);
        if (c < best.c) best = { v, c };
      }
    };
    tryAll(0, shifts, 0, speeds);
    for (let r = 0; r < 6 && best.c < Infinity; r++) {
      [ds, dk] = [ds / 3, dk / 3];
      tryAll(best.v.shift, 3, Math.log(best.v.speed), 3);
    }
    return best.v;
  };
  // Steps of the speed fine enough that the end of the clip does not jump past the movement.
  return { shifts, speed: () => (span > 0 ? search(15, Math.min(60, Math.max(20, Math.ceil(span / 60)))) : undefined) };
}

// ---- Feet and hands --------------------------------------------------------------------------------

interface Stance {
  role: string;
  from: number;
  to: number;
}
interface Path {
  drift: V;
  distance: number;
  /** The furthest it gets from where it stood first. */
  reach: number;
  low?: number;
  high?: number;
  /** How far those heights may be off by what the export says. */
  heightError: number;
  e: number;
}

/** What a joint does along the floor in a time span. A string says why it is not known. */
function pathOf(b: Body, role: string, from: number, to: number, p: Pair): Path | string {
  const s = b.tracks.get(role)!;
  const times = [from, ...s.map((x) => x.t).filter((t) => t > from && t < to), to];
  const list = times.map((t) => place(b, role, t));
  const lost = list.findIndex((x) => !x);
  if (lost >= 0) return `${role} is not seen in the ${b.label} at ${round2(times[lost])} ms`;
  const jump = times.findIndex((t, i) => i > 0 && (t - times[i - 1] > b.maxGap || cutBetween(b.e.cuts, times[i - 1], t)));
  if (jump > 0) return `${role} has no sample in the ${b.label} between ${round2(times[jump - 1])} and ${round2(times[jump])} ms`;
  const at = (list as Spot[]).map((x) => p.flat(x.p));
  const h = p.up === undefined || b.e.floor === undefined ? [] : (list as Spot[]).map((x) => x.p[p.up!] - b.e.floor!);
  return {
    drift: sub(at[at.length - 1], at[0]),
    distance: at.reduce((n, x, i) => (i ? n + len(sub(x, at[i - 1])) : 0), 0),
    reach: Math.max(...at.map((x) => len(sub(x, at[0])))),
    ...(h.length ? { low: Math.min(...h), high: Math.max(...h) } : {}),
    heightError: Math.max(...(list as Spot[]).map((x) => x.own)),
    e: (list as Spot[])[0].e + (list as Spot[])[list.length - 1]!.e,
  };
}

/** When the joint comes down to its stance (dir -1) or leaves it (dir 1), between two samples, and what a declared error of the height does to that time. */
function touch(b: Body, role: string, from: number, to: number, dir: 1 | -1, p: Pair): { t: number; gap: number; e: number } | undefined {
  const s = b.tracks.get(role)!;
  const lowest = s.filter((x) => x.t >= from && x.t <= to && x.at).reduce<Sample | undefined>((a, x) => (a && a.at![p.up!] <= x.at![p.up!] ? a : x), undefined);
  const middle = s.findIndex((x) => x.t >= (from + to) / 2);
  if (!lowest || middle < 0) return undefined;
  const line = lowest.at![p.up!] + p.spec.tolerances.place;
  /** The first crossing when every height is off by its error to one side. */
  const cross = (side: -1 | 0 | 1): { t: number; gap: number } | undefined => {
    const h = (x: Sample) => x.at![p.up!] + side * ((x.error ?? 0) + (lowest.error ?? 0));
    if (side && s[middle].at && h(s[middle]) > line) return { t: s[middle].t, gap: 0 };
    for (let i = middle; i + dir >= 0 && i + dir < s.length; i += dir) {
      const [a, c] = [s[i], s[i + dir]];
      if (!a.at || !c.at || Math.abs(c.t - a.t) > b.maxGap || cutBetween(b.e.cuts, Math.min(a.t, c.t), Math.max(a.t, c.t))) return undefined;
      if (h(c) > line && h(a) <= line) return { t: a.t + ((line - h(a)) / (h(c) - h(a))) * (c.t - a.t), gap: Math.abs(c.t - a.t) };
    }
    return undefined;
  };
  const at = cross(0);
  return at && { ...at, e: Math.max(...([-1, 1] as const).map((side) => Math.abs((cross(side)?.t ?? Infinity) - at.t))) };
}

function findStances(spec: AnimationSpec, p: Pair): Stance[] {
  const rule = spec.findContacts!;
  if (p.up === undefined || p.ref.e.floor === undefined) throw new InputError('"findContacts" needs world tracks and the "floor" of the reference export.');
  const roles = rule.roles ?? ["L", "R"].flatMap((s) => ["heel", "ankle", "toe"].map((r) => r + s).filter((r) => p.ref.tracks.has(r) && p.cur.tracks.has(r)).slice(0, 1));
  const out: Stance[] = [];
  for (const role of roles) {
    const s = p.ref.tracks.get(role);
    if (!s) throw new InputError(`"findContacts" names "${role}", which has no role.`);
    let open: Stance | undefined;
    const close = () => {
      if (open && open.to - open.from >= rule.minMs) out.push(open);
      open = undefined;
    };
    s.forEach((x, i) => {
      const y = s[i - 1];
      const low = !!x.at && x.at[p.up!] - p.ref.e.floor! <= rule.maxHeight;
      const slow = !!x.at && !!y?.at && x.t - y.t <= p.ref.maxGap && (len(sub(x.at, y.at)) / (x.t - y.t)) * 1000 <= rule.maxSpeed;
      if (open && low && slow) open.to = x.t;
      else {
        close();
        if (low) open = { role, from: x.t, to: x.t };
      }
    });
    close();
  }
  return out;
}

// ---- The inspector -----------------------------------------------------------------------------------

const span = (list: readonly number[]) => (list.length === 1 ? `at ${round2(list[0])} ms` : `from ${round2(list[0])} to ${round2(list[list.length - 1])} ms`);
const deg = (n: number) => `${round2(n)}°`;
const lateBy = (ms: number) => `${round2(Math.abs(ms))} ms ${ms > 0 ? "later" : "earlier"}`;
const misses = (sums: Summary[]) => sums.filter((s) => s.off).length;
const SAME_CLOCK = 'Give both exports the same "clock": what happens at 0 ms.';
const OTHER_ZERO = "The two exports start counting at different moments.";

export async function inspectAnimation(ctx: CheckContext, spec: AnimationSpec): Promise<SceneOutcome> {
  const reference = await loadExport(ctx, spec.reference, "Reference");
  const [current, moved] = startTogether(reference, await loadExport(ctx, spec.current, "Current"));
  const tol = spec.tolerances;
  const slideTol = tol.slide ?? tol.place;
  const checks: SceneCheck[] = [];
  const missing: string[] = [];
  const notes: string[] = [];
  const causes: Cause[] = [];

  // ---- Which track is which joint
  const split = "reference" in spec.roles && typeof spec.roles.reference === "object";
  const maps = (split ? spec.roles : { reference: spec.roles, current: spec.roles }) as { reference: Record<string, string>; current: Record<string, string> };
  if (!Object.keys(maps.reference).length || !Object.keys(maps.current).length) throw new InputError('"roles" is empty: say which track is which joint, such as "kneeL": "left_knee".');
  const spaces = new Set<string>();
  const fixedIds = Array.isArray(spec.fixed) ? { reference: spec.fixed, current: spec.fixed } : spec.fixed;
  const turned = reference.coordinates.up !== current.coordinates.up;
  const body = (e: LoadedExport, label: Body["label"], map: Record<string, string>, fixed: string[], turn: boolean): Body => {
    const tracks = new Map<string, Sample[]>();
    const used = new Map<string, string>();
    for (const [role, id] of Object.entries(map)) {
      if (used.has(id)) throw new InputError(`In the ${label} both "${used.get(id)}" and "${role}" are the track "${id}".`);
      used.set(id, role);
      const t = trackOf(e, id);
      if (!t) continue;
      spaces.add(t.space);
      tracks.set(role, seenOnly(t.samples, (q) => (!turn || t.space === "image" ? q : e.coordinates.up === "+Z" ? [q[0], q[2], -q[1]] : [q[0], -q[2], q[1]])));
    }
    for (const [id, role] of used) checkParents(e, id, role, used, label);
    return {
      label, e, tracks, home: [0, 0], maxGap: spec.maxGapMs,
      fixed: fixed.map((id) => {
        const t = trackOf(e, id);
        if (!t) throw new InputError(`"fixed" names the track "${id}", which is not in the ${label}.`);
        if (used.has(id)) throw new InputError(`"${id}" cannot be both a fixed point and the joint "${used.get(id)}".`);
        if (t.space !== "image") throw new InputError(`"fixed" is for image tracks. "${id}" is in world space, where the camera does not matter.`);
        return seenOnly(t.samples, (q) => q);
      }),
    };
  };
  const [ref, cur] = [body(reference, "reference", maps.reference, fixedIds?.reference ?? [], false), body(current, "current side", maps.current, fixedIds?.current ?? [], turned)];
  if (spaces.size > 1) throw new InputError("Some joints are image tracks and some are world tracks. They do not compare: use one kind on both sides.");
  if (!spaces.size) throw new InputError('None of the tracks named in "roles" are in the exports.');
  const world = spaces.has("world");
  if (world && reference.unit !== current.unit) throw new InputError(`The reference is in "${reference.unit}" and the current side in "${current.unit}". Export both in one unit.`);
  if (world && reference.coordinates.handedness !== current.coordinates.handedness) throw new InputError("One export is left-handed and the other right-handed, so left and right cannot be told apart. Export both the same way.");
  if (fixedIds && !world) {
    const at = ref.fixed[0].find((s) => still(ref, s.t));
    if (!at) throw new InputError("The fixed points are never all seen at once in the reference.");
    ref.home = cur.home = still(ref, at.t)!.p;
  }
  const unit = world ? reference.unit : "px";
  if (turned && world) notes.push(`The current side has ${current.coordinates.up} up. It was turned to ${reference.coordinates.up} up before comparing.`);

  const wanted = [...new Set([...Object.keys(maps.reference), ...Object.keys(maps.current)])];
  const roles = wanted.filter((r) => ref.tracks.has(r) && cur.tracks.has(r));
  const gone = wanted.filter((r) => Object.hasOwn(maps.reference, r) && !roles.includes(r));
  if (gone.length) {
    const why = (r: string) => (!ref.tracks.has(r) ? "the reference" : "the current side");
    checks.push({ id: "joints", verdict: "unknown", detail: `Not compared, because there is no track for ${gone.length > 1 ? "them" : "it"}: ${names(gone.map((r) => `${r} (${why(r)})`), 5)}.` });
    missing.push(`A track for ${names(gone, 5)} on both sides.`);
  }
  if (!roles.length) return { verdict: "unknown", headline: "No joint has a track on both sides.", checks, causes, missing, evidence: [], notes, data: {} };

  const times = [...new Set(roles.flatMap((r) => ref.tracks.get(r)!.map((s) => s.t)))].sort((a, b) => a - b);
  const p = new Pair(ref, cur, world, spec, times);
  const features = featuresOf(p, roles, reference, maps.reference);
  measureBody(p, roles, notes);
  const root = features.find((f) => f.role === "pelvis") ?? features.find((f) => f.role === "root");
  if (!world && !!reference.picture && !!current.picture && (reference.picture.width !== current.picture.width || reference.picture.height !== current.picture.height)) p.apart = "The pictures have different sizes, so places in them do not compare.";

  // ---- As it is, and then with one change that explains most of it
  const sameClock = reference.clock !== null && reference.clock === current.clock;
  let raw = features.map((f) => p.sum(f, AS_IS));
  let found = readings(p, features, root, raw, sameClock);
  let lens = ref.fixed.length ? lensOf(p, roles, found.best?.view ?? AS_IS) : undefined;
  if (lens && lens.warp > tol.place && !p.apart) {
    p.apart = "The camera zooms, turns or comes closer, so places in the picture do not compare.";
    raw = features.map((f) => p.sum(f, AS_IS));
    // A camera that turns bends every bone in the picture, and any delay would only seem to explain it.
    found = { varying: 0, tried: [0, 0] };
    lens = lensOf(p, roles, AS_IS);
  }
  const one = found.best;
  const timed = !!one && (one.view.shift !== 0 || one.view.speed !== 1);
  // Two clips that count from different moments are not late. Then the lined-up reading is the only fair one.
  const free = timed && one.view.speed === 1 && !sameClock;
  const view = free ? one.view : AS_IS;
  const sums = free ? one.sums : raw;
  const nearly = one ?? { view: AS_IS, sums: raw };
  const shaky = nearly.sums.filter((s) => s.off && s.shaky);
  const final = !shaky.length ? nearly : { ...nearly, sums: nearly.sums.map((s) => (shaky.includes(s) ? { ...s, off: 0 } : s)) };
  const finalRoot = root && final.sums.find((s) => s.f === root)!;
  const resized = p.resized;
  if (!sameClock) notes.push(free ? "The exports do not share a known clock. The clips were lined up by their movement." : moved ? `The exports do not share a known clock and hardly overlap. The current times were moved by ${round2(-moved)} ms, so that both clips start together.` : "The exports do not share a known clock. They were compared as if both start counting at the same moment.");

  const [soonest, latest] = found.tried;
  const range = `tried from ${round2(soonest)} to ${round2(latest)} ms`;
  if (timed) {
    const { shift, speed, swap } = one.view;
    const was = times[times.length - 1] - times[0];
    const fits = `${one.sums.length - misses(one.sums)} of ${one.sums.length} joints fit.`;
    if (speed === 1) {
      const small = Math.abs(shift) <= tol.ms;
      const again = one.or!.filter((v) => v.speed === 1 && v.shift && v.swap === swap).slice(0, 2).map((v) => lateBy(v.shift)).join(" or ");
      const or = [
        ...(again ? [`It starts ${again}. The movement repeats, so that fits as well.`] : []),
        ...(one.or!.some((v) => v.speed !== 1 || v.swap !== swap || v.yaw) ? ["Another speed, heading or side fits as well."] : []),
        ...(finalRoot?.off ? ["It starts later or earlier by whole steps, and the path of the body is right."] : []),
        ...(raw.every((s) => !s.off || s.f === root) ? ["The whole body stands in another place, at the right time."] : []),
        ...(free ? [OTHER_ZERO] : []),
      ];
      checks.push({ id: "timing", verdict: free ? "unknown" : small ? "pass" : "fail", q: quantity(shift, 0, "ms"), detail: `The movement comes ${lateBy(shift)} than in the reference${small ? `, within the ${round2(tol.ms)} ms allowed` : ""}. Lined up by that, ${fits}${free ? " The clocks are not known to be the same, so this may come from the exports." : ""}` });
      causes.push({
        what: `The same movement starts ${lateBy(shift)}${again ? `, or ${again}` : ""}.`, basis: or.length ? "possible" : "measured",
        because: `As it is, ${misses(raw)} joints are off. ${swap ? "With the names swapped and shifted" : "Shifted"} by that, ${misses(raw) - misses(one.sums)} of them fit.${again ? "" : ` No other start does (${range}).`}`,
        ...(or.length ? { or } : {}), test: free ? SAME_CLOCK : again ? "Look at the first step: does it come late or early?" : "Move the start of the clip and compare again without any shift.",
        ...(again ? {} : { change: { control: "start of the movement", from: round2(times[0] + shift), to: round2(times[0]), unit: "ms" } }),
      });
      if (free) missing.push(SAME_CLOCK);
    } else {
      checks.push({ id: "timing", verdict: "fail", q: quantity(was * speed, was, "ms"), detail: `The same movement takes ${round2(was * speed)} ms; the reference takes ${round2(was)} ms. Stretched to the same length, ${fits}` });
      causes.push({ what: `The same movement plays ${speed > 1 ? "slower" : "faster"}: it takes ${round2(speed)} times as long.`, basis: "measured", because: `Played at the speed of the reference, the poses fit${sameClock && Math.abs(shift) > tol.ms ? `, with a start that is ${lateBy(shift)}` : ""}.`, test: "Change the speed of the clip and compare again.", change: { control: "duration", from: round2(was * speed), to: round2(was), unit: "ms" } });
    }
  } else if (raw.some((s) => s.moves > s.f.tol) && raw.every((s) => s.verdict === "pass")) checks.push({ id: "timing", verdict: "pass", detail: "The movement runs in time with the reference, without any shift." });
  if (one?.view.swap) causes.push({ what: `Left and right ${one.view.swap === "all" ? "" : `${one.view.swap === "arms" ? "arm" : "leg"} `}are swapped in the current side.`, basis: "likely", because: `With the names swapped, ${misses(raw) - misses(one.sums)} joints that are off fit.`, or: ["The movement itself was made for the other side."], test: "Look at one frame: is the joint that is called left on the left of the body?" });
  if (one?.view.yaw) causes.push({ what: `The whole body faces ${deg(Math.abs(one.view.yaw))} to one side (${one.view.yaw < 0 === (reference.coordinates.handedness === "right") ? "counterclockwise" : "clockwise"}, seen from above).`, basis: "measured", because: "Turned back around the upright axis, the pose fits.", change: { control: `heading around ${reference.coordinates.up}`, from: round2(-one.view.yaw), to: 0, unit: "deg" } });

  if (final !== nearly) causes.push({ what: `The places tremble from one sample to the next, too far at ${names(shaky.map((s) => s.f.role), 4)}.`, basis: "possible", because: "A wrong pose lasts longer or changes more slowly.", or: ["The tracks are noisy, and the movement is right."], test: 'Give the samples their "error": how far a place may be off.' });
  if (!one && found.varying && misses(raw) > 3) notes.push(`No single change of start (${range}), speed (${1 / MAX_SPEED} to ${MAX_SPEED} times as long), heading or left and right explains this.`);
  const frozen = !one && misses(raw) > 1 && raw.every((s) => s.n < 2 || s.movesNow <= s.f.tol) && raw.every((s) => !s.off || s.moves > s.f.tol);
  if (frozen) causes.push({ what: "The current side does not move, while the reference does.", basis: "measured", because: `All ${raw.length} joints keep their pose the whole time.`, or: ["The export holds the same frame again and again."], test: "Check that the clip plays while it is exported." });

  // ---- The camera, when something in the picture is known to stand still
  /** The fixed points show every zoom that could move a joint by more than is allowed. */
  const steady = world || !!lens?.sure;
  if (lens) {
    const off = lens.far > tol.place;
    checks.push({ id: "camera", verdict: off ? "fail" : lens.lost.length ? "unknown" : "pass", q: quantity(lens.far, 0, unit), detail: off ? `The fixed points lie up to ${round2(lens.far)} px from where they are in the reference (at ${round2(lens.t)} ms). ${lens.warp > tol.place ? `Against each other they moved by up to ${round2(lens.warp)} px, so this is not only a pan.` : "This was taken out of all joints."}` : lens.lost.length ? `The fixed points are not all seen ${span(lens.lost)}.` : "The fixed points stay where they are in the reference." });
    if (off) causes.push({ what: lens.warp > tol.place ? `The camera zooms, turns or comes closer: fixed points move by up to ${round2(lens.warp)} px against each other.` : `The camera frames the scene differently: fixed points are up to ${round2(lens.far)} px off.`, basis: "measured", because: "Points that stand still in the scene moved in the picture.", test: "Match the camera first, then compare again." });
  }

  // ---- Travel
  const pelvis = root && sums.find((s) => s.f === root)!;
  const rootAlone = !!finalRoot?.off && roles.length > 2 && roles.every((role) => role === root!.role || p.sum({ role, tol: tol.place }, final.view).verdict === "pass");
  if (pelvis) {
    const height = !p.apart && !pelvis.off && world && resized && p.heightOf(root!.role) === "unknown";
    checks.push({ id: "travel", verdict: pelvis.verdict, ...(pelvis.worst ? { q: quantity(pelvis.worst.dev, 0, unit, { t: pelvis.worst.t }) } : {}), detail: p.apart ?? (height ? "The bodies have different sizes and no floor is given, so only the way along the floor was compared, not the height." : tell(pelvis, `${root!.role} is`, unit, "the path of the body")) });
    if (height) missing.push(NO_FLOOR);
    if (finalRoot!.off && !frozen) causes.push(rootAlone ? { what: `${root!.role} alone is up to ${round3(finalRoot!.worst!.dev)} ${unit} off; the rest of the body is in place.`, basis: "measured", because: `All other joints are where they are in the reference, so only the bones that start at ${root!.role} point wrong.`, test: `Move ${root!.role} without the joints that hang on it.` } : travelCause(p, root!, finalRoot!, final.view, unit, steady));
  } else {
    missing.push('A "pelvis" (or "root") joint: without it, travel and pose cannot be told apart.');
  }

  // ---- Pose
  const rest = sums.filter((s) => s.f !== root);
  const off = rest.filter((s) => s.verdict === "fail").sort((a, b) => b.worst!.dev / b.f.tol - a.worst!.dev / a.f.tol);
  const stays = off.filter((s) => final.sums.some((x) => x.f === s.f && x.off));
  const word = (s: Summary) => `${s.f.from ? "pose" : "place"}-${s.f.role}`;
  const kind = rest.some((s) => s.f.from) ? "pose" : "places";
  const poseAt = checks.length;
  const open = rest.filter((s) => s.verdict === "unknown");
  const fine = rest.filter((s) => s.verdict === "pass");
  if (fine.length && !(one && !free)) checks.push({ id: off.length || open.length ? `${kind}-rest` : kind, verdict: "pass", detail: `${off.length || open.length ? `${names(fine.map((s) => s.f.role), 4)} fit` : `All ${fine.length === 1 ? "of it fits" : `${fine.length} joints fit`}`} the whole time${kind === "pose" ? ` (within ${deg(tol.degrees)}, or ${round3(tol.place)} ${unit} at the end of the bone)` : ""}.` });
  const blind = new Map<string, number[]>();
  for (const s of sums) for (const [k, v] of s.blind) if (!blind.has(k) || blind.get(k)!.length < v.length) blind.set(k, v);
  if (blind.size || open.length) {
    // Joints that are gone in the same moments are one finding.
    const spans = new Map<string, string[]>();
    for (const [k, v] of blind) {
      const [joint, where] = [k.split(" in ")[0], k.includes(" in ") ? ` in ${k.split(" in ")[1]}` : ""];
      const key = `${where} ${span(v)}`;
      spans.set(key, [...(spans.get(key) ?? []), joint]);
    }
    const list = [...spans].map(([k, v]) => `${names(v)}${k}`);
    checks.push({ id: "seen", verdict: "unknown", detail: list.length ? `Not seen, so not compared there: ${list.slice(0, 3).join("; ")}${list.length > 3 ? `; and ${list.length - 3} more` : ""}.` : open.every((s) => !s.f.from) && p.apart ? p.apart : `The samples of ${names(open.map((s) => s.f.role))} are too far apart or too uncertain to decide.` });
    if (list.length) missing.push(`The place of ${names([...blind.keys()], 4)} in the frames where it is hidden, lost or left out.`);
  }

  // ---- Feet
  const stances = [...spec.contacts, ...(spec.findContacts ? findStances(spec, p).filter((x) => !spec.contacts.some((c) => c.role === x.role && c.from < x.to && x.from < c.to)) : [])];
  if (spec.findContacts && !stances.length) checks.push({ id: "contacts", verdict: "unknown", detail: "No foot in the reference stays low and slow for long enough, so no stance was checked." });
  if (!stances.length && !spec.findContacts && roles.some((r) => /^(heel|toe|ankle)/.test(r))) missing.push('"contacts": when the reference stands on which foot. Without it, sliding feet are not checked.');
  const slides = new Map<string, { from: number; to: number; drift: V }>();
  const later: Cause[] = [];
  const legOff = (role: string) => final.sums.filter((s) => s.off && s.f !== root && LIMB.test(s.f.role) && s.f.role.at(-1) === role.at(-1) && /^(hip|knee|ankle|heel|toe)/.test(s.f.role));
  for (const [i, c] of stances.entries()) {
    if (!(c.to > c.from)) throw new InputError(`The contact of "${c.role}" ends before it starts.`);
    if (!wanted.includes(c.role)) throw new InputError(`The contact names "${c.role}", which is not in "roles".`);
    const id = `foot-${c.role}${stances.filter((x) => x.role === c.role).length > 1 ? `-${stances.slice(0, i + 1).filter((x) => x.role === c.role).length}` : ""}`;
    const when = `between ${round2(c.from)} and ${round2(c.to)} ms`;
    if (!roles.includes(c.role)) {
      checks.push({ id: `${id}-slide`, verdict: "unknown", detail: `${c.role} has no track on both sides, so its stance ${when} was not checked.` });
      continue;
    }
    if (p.apart) {
      checks.push({ id: `${id}-slide`, verdict: "unknown", detail: `${p.apart} The stance of ${c.role} was not checked.` });
      continue;
    }
    const measure = (v: View) => pathOf(cur, p.named(c.role, v), p.toCur(c.from, v), p.toCur(c.to, v), p);
    const [a, b] = [pathOf(ref, c.role, c.from, c.to, p), measure(view)];
    if (typeof a === "string" || typeof b === "string") {
      checks.push({ id: `${id}-slide`, verdict: "unknown", detail: `The stance ${when} is not known: ${typeof b === "string" ? b : (a as string)}.` });
      continue;
    }
    if (len(a.drift) > slideTol || a.reach > slideTol) {
      checks.push({ id: `${id}-slide`, verdict: "unknown", detail: `The reference itself moves ${c.role} by ${round3(a.reach)} ${unit} ${when}, so this is no stance.` });
      continue;
    }
    const slid = (x: Path) => {
      const drift = len(sub(x.drift, a.drift));
      const back = x.distance - a.distance > slideTol && x.reach - a.reach > slideTol / 2;
      const e = a.e + x.e;
      return { drift, back, verdict: (drift - e > slideTol + 1e-9 || (back && x.reach - a.reach - e > slideTol / 2) ? "fail" : drift + e > slideTol + 1e-9 ? "unknown" : "pass") as Verdict };
    };
    const now = slid(b);
    const ends = now.drift > slideTol;
    // In a picture without a fixed point, a camera that pans moves a standing foot and can hide a sliding one.
    // Only a body that keeps its path rules it out.
    const bodyWay = (v: View): { was: V; now: V } | undefined => {
      if (!root) return undefined;
      const [x0, x1, y0, y1] = [place(ref, root.role, c.from), place(ref, root.role, c.to), p.now(root.role, c.from, v), p.now(root.role, c.to, v)];
      return x0 && x1 && y0 && y1 ? { was: sub(x1.p, x0.p), now: sub(y1.p, y0.p) } : undefined;
    };
    const way = bodyWay(view);
    const drifted = way && p.flat(sub(way.now, way.was));
    const maybeCamera = !world && !ref.fixed.length && (drifted ? len(drifted) > slideTol : now.verdict !== "pass");
    const text = `${c.role} ${ends ? `slides ${round3(len(b.drift))} ${unit}` : now.back ? `moves away and back, ${round3(b.distance)} ${unit} in all,` : `stands still`} ${when}`;
    checks.push({
      id: `${id}-slide`, verdict: maybeCamera ? "unknown" : now.verdict, q: ends || !now.back ? quantity(len(b.drift), len(a.drift), unit, a.e + b.e ? { error: a.e + b.e } : {}) : quantity(b.distance, a.distance, unit),
      detail: maybeCamera ? `${c.role} moves ${round2(b.reach)} px in the picture ${when}, but the camera may have moved as well: no fixed point is given.` : now.verdict === "unknown" ? `${c.role} moves ${round3(now.drift)} ${unit} ${when}, too close to the limit for tracks that are known to ${round3(a.e + b.e)}.` : `${text}${now.verdict === "fail" ? `; the reference stands (allowed ${round3(slideTol)})` : ""}.`,
    });
    if (maybeCamera) missing.push('"fixed": an image track of something that stands still, to tell the camera from the foot.');
    const [x, moved] = [measure(final.view), bodyWay(final.view)];
    if (typeof x === "string") notes.push("Lined up, a stance is no longer covered by the current clip. It was only checked as it is.");
    else if (slid(x).verdict === "fail" && !maybeCamera) {
      const drift = sub(x.drift, a.drift);
      /** Where a leg in the right pose takes the foot, with this path, size and heading of the body. */
      const carried = moved && p.flat(sub(moved.now, p.spun(moved.was.map((n) => n * p.size), -final.view.yaw)));
      const withBody = !!carried && len(sub(drift, carried)) <= slideTol;
      const known = finalRoot?.verdict === "pass";
      // Heel and toe of one foot that slide together are one slide. When the body was not seen, all feet may slide with it.
      const told = slides.size > 0 && (!known && !finalRoot?.off || [...slides].some(([role, y]) => LIMB.test(role) && role !== c.role && role.at(-1) === c.role.at(-1) && y.from < c.to && c.from < y.to && len(sub(y.drift, x.drift)) <= slideTol));
      slides.set(c.role, { from: Math.min(c.from, slides.get(c.role)?.from ?? c.from), to: c.to, drift: x.drift });
      if (withBody && known && resized && !final.view.yaw) {
        if (!later.some((k) => k.what.startsWith("The steps"))) later.push({ what: `The steps are ${round2(p.size)} times as long, but the body travels as far as in the reference, so standing feet slide.`, basis: "measured", because: `The pose and the path fit. ${c.role} slides ${round3(len(x.drift))} ${unit} ${when}, as far as the size of the body makes it.`, test: `Decide which one counts: a way that is ${round2(p.size)} times as long, or shorter steps.` });
      } else if (!told && !(withBody && (finalRoot?.off || final.view.yaw))) {
        const or = [...(steady ? [] : [ref.fixed.length ? ZOOM : "The camera moved."]), ...(known || finalRoot?.off ? [] : ["The whole body moves, and the foot with it."])];
        later.push({
          what: `${c.role} ${ends || !slid(x).back ? `slides ${round3(len(x.drift))} ${unit}` : `moves away and back (${round3(x.distance)} ${unit})`} ${when}, while it should stand still.`,
          basis: or.length ? "possible" : "measured", because: `${known && carried && len(carried) <= slideTol / 2 ? "The path of the body fits, so the foot moves by itself. " : ""}The reference stands on it in that time.`,
          ...(or.length ? { or } : {}), test: `Pin ${c.role} to the floor from ${round2(c.from)} to ${round2(c.to)} ms.`,
          change: { control: `${c.role} ${ends ? "drift" : "distance"}`, from: round3(ends ? len(x.drift) : x.distance), to: round3(ends ? len(a.drift) : a.distance), unit },
        });
      }
    }
    if (world && a.low !== undefined && b.low !== undefined) {
      const [under, over] = [Math.min(b.low, 0) - Math.min(a.low, 0), b.high! - a.high!];
      const [miss, vague] = [Math.max(-under, over), a.heightError + b.heightError];
      const verdict: Verdict = miss > tol.place + b.e + a.heightError ? "fail" : vague && miss + vague > tol.place ? "unknown" : "pass";
      checks.push({ id: `${id}-floor`, verdict, q: quantity(-under > over ? b.low : b.high!, -under > over ? a.low : a.high!, unit), detail: verdict === "pass" ? `${c.role} stays at the height of the floor.` : verdict === "unknown" ? `The height of ${c.role} is not known well enough to say whether it stands on the floor.` : -under > over ? `${c.role} goes ${round3(-b.low)} ${unit} under the floor ${when}.` : `${c.role} hangs up to ${round3(b.high!)} ${unit} over the floor ${when}; the reference ${round3(a.high!)}.` });
      if (verdict === "fail" && !finalRoot?.off && !legOff(c.role).length && typeof x !== "string" && x.low !== undefined && (Math.min(a.low, 0) - Math.min(x.low, 0) > tol.place || x.high! - a.high! > tol.place)) later.push({ what: `${c.role} is ${-under > over ? "under" : "above"} the floor while it should stand on it.`, basis: "likely", because: resized ? `The body is ${round2(p.size)} times as large, but its height over the floor was not adapted.` : finalRoot?.verdict === "pass" ? "Travel and pose are within their limits, so small differences add up here." : "No bone of this leg is off, as far as it was seen.", test: "Move the body up or down until the foot touches the floor." });
    } else if (world) missing.push('"floor" in both exports, to see feet that go under it or hang over it.');
    if (world) for (const [dir, does] of [[-1, "touches down"], [1, "lifts off"]] as const) {
      const [m, n] = [touch(ref, c.role, c.from, c.to, dir, p), touch(cur, p.named(c.role, view), p.toCur(c.from, view), p.toCur(c.to, view), dir, p)];
      if (!m || !n) continue;
      const d = p.toRef(n.t, view) - m.t;
      const [gap, vague] = [(m.gap + n.gap) / 4, m.e + n.e];
      const verdict: Verdict = Math.abs(d) + vague <= tol.ms ? "pass" : Math.abs(d) > tol.ms + gap + vague ? "fail" : "unknown";
      if (verdict !== "pass" || dir < 0) checks.push({ id: `${id}-${dir < 0 ? "down" : "up"}`, verdict, q: quantity(p.toRef(n.t, view), m.t, "ms", Number.isFinite(vague) ? { error: gap + vague } : {}), detail: `${c.role} ${does} at ${round2(p.toRef(n.t, view))} ms; the reference at ${round2(m.t)} ms (${signed(d)} ms${verdict === "unknown" ? `, too close to tell with ${vague ? "heights this uncertain" : "samples this far apart"}` : ""}).` });
      if (verdict === "fail" && !one && !finalRoot?.off && !legOff(c.role).length && !later.some((k) => k.what.startsWith(`${c.role} `))) later.push({ what: `${c.role} ${does} ${round2(Math.abs(d))} ms too ${d > 0 ? "late" : "early"}.`, basis: "measured", because: "Its bones are within their limits, but not its height over the floor.", change: { control: `${c.role} ${does}`, from: round2(p.toRef(n.t, view)), to: round2(m.t), unit: "ms" } });
    }
  }
  causes.push(...later);

  // ---- Pose causes: what hangs on a wrong joint is not a mistake of its own
  const wrong = poseCauses(p, final, root, unit, (s) => {
    if (rootAlone && (s.f.from ?? s.f.against) === root!.role) return true;
    const m = LIMB.exec(s.f.role);
    return !!m && /hip|knee|ankle|heel|toe/.test(m[1]) && [...slides].some(([role, x]) => role.at(-1) === m[2] && s.first! >= x.from - spec.maxGapMs) || (!s.f.from && slides.has(s.f.role));
  });
  if (!frozen) causes.push(...wrong.map((w) => (lens && lens.warp > tol.place ? { ...w.cause, basis: "possible" as const, or: ["The camera shows it from another side."] } : w.cause)));
  const single = (frozen ? [] : stays).filter((s) => wrong.some((w) => w.role === s.f.role)).slice(0, 6);
  const others = off.filter((s) => !single.includes(s));
  const most = one && !free ? off : others;
  checks.splice(poseAt, 0, ...single.map((s): SceneCheck => ({ id: word(s), verdict: "fail", q: quantity(s.worst!.dev, 0, s.f.from ? "deg" : unit, { t: s.worst!.t }), detail: tell(final.sums.find((x) => x.f === s.f) ?? s, s.f.from ? `The bone from ${s.f.from} to ${s.f.role} points` : `${s.f.role} is`, s.f.from ? "°" : unit) })), ...(others.length ? [{
    id: one && !free ? kind : `${kind}-more`, verdict: "fail" as const, q: quantity(most[0].worst!.dev, 0, most[0].f.from ? "deg" : unit, { t: most[0].worst!.t }),
    detail: `${one && !free ? `As it is, ${off.length} of ${rest.length} joints are off` : `${single.length ? "Also off" : "Off"}: ${names(others.map((s) => s.f.role), 5)}`}. ${most[0].f.role} most: ${most[0].f.from ? deg(most[0].worst!.dev) : `${round3(most[0].worst!.dev)} ${unit}`} at ${round2(most[0].worst!.t)} ms.`,
  }] : []));

  // ---- Things in the hand
  for (const [i, h] of spec.hold.entries()) {
    if (!(h.to > h.from)) throw new InputError(`The time "${h.hand}" holds something ends before it starts.`);
    if (!wanted.includes(h.hand)) throw new InputError(`"hold" names "${h.hand}", which is not in "roles".`);
    const ids = typeof h.object === "string" ? { reference: h.object, current: h.object } : h.object;
    const id = `hold-${h.hand}${spec.hold.length > 1 ? `-${i + 1}` : ""}`;
    const at = (v: View) => holdOf(p, h, ids, v, turned);
    const now = p.apart ? p.apart.replace(/^T/, "t").replace(/\.$/, "") : roles.includes(h.hand) ? at(view) : `${h.hand} has no track on both sides`;
    if (typeof now === "string") {
      checks.push({ id, verdict: "unknown", detail: `Whether ${h.hand} holds ${ids.current} is not known: ${now}.` });
      continue;
    }
    checks.push({ id, verdict: now.verdict, q: quantity(now.dev, 0, unit, { t: now.t }), detail: now.verdict === "pass" ? `${ids.current} stays at ${h.hand} as in the reference.` : `${ids.current} is up to ${round3(now.dev)} ${unit} from its place in ${h.hand} (at ${round2(now.t)} ms).` });
    const end = at(final.view);
    if (typeof end === "string" || end.verdict !== "fail") continue;
    const arm = final.sums.some((s) => s.off && (s.f === root || (LIMB.exec(s.f.role)?.[2] === h.hand.at(-1) && /^(shoulder|elbow|wrist|hand)/.test(s.f.role))));
    if (arm && end.objectFits) continue;
    causes.push({ what: `${ids.current} ${end.starts ? "sits in the wrong place at" : "comes loose from"} ${h.hand}: up to ${round3(end.dev)} ${unit}, first at ${round2(end.first)} ms.`, basis: "measured", because: end.objectFits ? `${ids.current} itself moves as in the reference, the hand does not.` : `${h.hand} and ${ids.current} do not move together as they do in the reference.`, test: `Look at what ${ids.current} is attached to from ${round2(h.from)} ms on.` });
  }

  // ---- Bones that change their length, and places as they stand
  const long = final.sums.filter((s) => s.stretch && !s.off && !final.sums.some((o) => o.off && (o.f.role === s.f.from || o.f.from === s.f.role)));
  if (long.length) {
    const s = long.reduce((a, b) => (b.stretch!.dev > a.stretch!.dev ? b : a));
    checks.push({ id: "bone-length", verdict: "fail", q: quantity(1 + s.stretch!.dev, 1, "times", { t: s.stretch!.t }), detail: `The bone from ${s.f.from} to ${s.f.role} changes its length by ${round2(s.stretch!.dev * 100)}% more than in the reference (at ${round2(s.stretch!.t)} ms).` });
    if (!nearly.sums.some((x) => x.off) && !slides.size) causes.push({ what: `${s.f.role} pulls away from ${s.f.from}, or into it.`, basis: world ? "measured" : "possible", because: "The bone points the right way, but its length changes.", ...(world ? {} : { or: [`${s.f.role} leans towards the camera or away from it.`] }), test: `Look at ${s.f.role} at ${round2(s.stretch!.t)} ms.` });
  }
  // A limb that is longer on both sides belongs to another body. On one side alone it is a joint out of place.
  const bone = (role: string) => { const x = final.sums.find((s) => s.f.role === role); return x?.f.from && x.size.ref && x.size.cur ? { firm: !x.off && !x.stretch, from: x.f.from, was: x.size.ref, now: x.size.cur, by: x.size.cur / x.size.ref } : undefined; };
  const odd: string[] = [];
  for (const role of roles.filter((x) => LIMB.test(x))) {
    const [b, o] = [bone(role), bone(other(role))];
    if (!b?.firm || !o) continue;
    if (Math.abs(b.by - 1) > 0.02 && o.firm && Math.abs(o.by / b.by - 1) < 0.02) odd.push(role);
    const right = b.was * o.by;
    if (!world || slides.size || Math.abs(b.now - right) <= tol.place || Math.abs(Math.log(b.by / p.size)) <= Math.abs(Math.log(o.by / p.size))) continue;
    const what = `${role} lies ${round3(Math.abs(b.now - right))} ${unit} too ${b.now > right ? "far from" : "close to"} ${b.from}.`;
    checks.push({ id: `length-${role}`, verdict: "fail", q: quantity(b.now, right, unit), detail: what });
    causes.push({ what, basis: "measured", because: `That bone is ${round2(b.by)} times as long as in the reference, the one on the other side ${round2(o.by)} times.`, change: { control: `length from ${b.from} to ${role}`, from: round3(b.now), to: round3(right), unit } });
  }
  const hangsOn = (role: string): boolean => odd.includes(role) || (() => { const from = features.find((f) => f.role === role)?.from; return !!from && hangsOn(from); })();
  if (rest.some((s) => s.f.from)) {
    const same = resized ? [] : roles.filter((x) => !hangsOn(x));
    if (!same.length) checks.push({ id: "raw-place", verdict: "skipped", optional: true, detail: "The bodies have different sizes, so the raw places of the joints are not held against each other." });
    else {
      const all = same.map((role) => p.sum({ role, tol: tol.place }, view)).filter((s) => s.worst);
      const bad = all.filter((s) => s.off).sort((a, b) => b.worst!.dev - a.worst!.dev);
      const far = bad[0] && { role: bad[0].f.role, t: bad[0].worst!.t, dev: bad[0].worst!.dev };
      // A delay so small that no bone shows it.
      const moved = far && !causes.length ? readings(p, all.map((s) => s.f), all.find((s) => s.f.role === root?.role)?.f, all, sameClock).best?.view : undefined;
      const late = moved?.speed === 1 ? moved.shift : 0;
      checks.push({ id: "raw-place", verdict: p.apart || (late && !sameClock) ? "unknown" : far ? "fail" : all.length && all.every((s) => s.verdict === "pass") ? "pass" : "unknown", detail: p.apart ?? (!all.length ? "No joint was seen on both sides, so their places were not compared." : far ? `As they stand, ${bad.length} of ${all.length} joints are out of place, ${far.role} most: ${round3(far.dev)} ${unit} at ${round2(far.t)} ms.` : `The joints are where they are in the reference, as far as they were seen${odd.length ? `. Left out, because those bones have another length: ${names(odd)}` : ""}.`) });
      if (late) causes.push({ what: `The same movement starts ${lateBy(late)}.`, basis: "possible", because: "Shifted by that, the joints are in place.", or: [sameClock ? "Some joints move a little differently." : OTHER_ZERO], test: sameClock ? "Move the start of the clip and compare again." : SAME_CLOCK });
      else if (far && !causes.length) causes.push({ what: `${far.role} ends up ${round3(far.dev)} ${unit} off although every bone is within ${deg(tol.degrees)}.`, basis: "possible", because: "Small turns along a chain of bones add up.", or: ["A bone has another length than in the reference."], test: `Compare the bones that lead to ${far.role} at ${round2(far.t)} ms.` });
    }
  }
  // Raw places say nothing about feet on legs of another length. Their lowest place still has to be the floor.
  const [low, sole] = world && (resized || roles.some((x) => FOOT.test(x) && hangsOn(x))) ? [p.lowest(ref), p.lowest(cur)] : [];
  if (low && sole && !p.ground) {
    checks.push({ id: "floor", verdict: "unknown", detail: "The bodies have different sizes and no floor is given, so whether the feet stand on it is not known." });
    missing.push(NO_FLOOR);
  } else if (low && sole) {
    const [was, now] = [low.h - p.ground![0], sole.h - p.ground![1]];
    const [dev, e] = [now - (was > 0 ? was * p.size : was), low.e + sole.e];
    const verdict: Verdict = Math.abs(dev) - e > tol.place + 1e-9 ? "fail" : Math.abs(dev) + e > tol.place + 1e-9 ? "unknown" : "pass";
    const says = dev < 0 ? `${sole.role} goes up to ${round3(-now)} ${unit} under the floor.` : `No foot comes closer to the floor than ${round3(now)} ${unit}.`;
    checks.push({ id: "floor", verdict, q: quantity(now, was, unit, { t: sole.t }), detail: verdict === "pass" ? "The feet come down to the floor as in the reference." : verdict === "unknown" ? "The height of the feet is not known well enough to compare it with the floor." : says });
    if (verdict === "fail" && !finalRoot?.off && !legOff(sole.role).length && !later.some((k) => / the floor while /.test(k.what))) causes.push({ what: says, basis: "measured", because: `No bone of that leg points wrong. ${resized ? `The body is ${round2(p.size)} times as large` : "The legs have another length"}, but its height was not adapted.`, test: "Move the body up or down until the feet touch the floor." });
  }

  // ---- What was not compared, and what a delay beyond the range could still explain
  const tracks = roles.map((r) => cur.tracks.get(r)!);
  const [c0, c1] = [Math.min(...tracks.map((s) => s[0].t)), Math.max(...tracks.map((s) => s[s.length - 1].t))];
  const slack = Math.max(tol.ms, ...tracks.map((s) => (s.length > 1 ? s[s.length - 1].t - s[s.length - 2].t : 0)));
  const end = times[times.length - 1];
  if (times[0] - p.toRef(c0, final.view) > slack || p.toRef(c1, final.view) - end > slack) {
    checks.push({ id: "clip-length", verdict: "unknown", detail: `The current clip runs from ${round2(c0)} to ${round2(c1)} ms, the reference from ${round2(times[0])} to ${round2(end)} ms. Only what lies between ${round2(p.toCur(times[0], final.view))} and ${round2(p.toCur(end, final.view))} ms was compared.` });
    missing.push("A reference for the whole length of the current clip.");
  }
  if ((one ? final.sums.filter((s) => s.off && varies(s)).length > (one.view.speed === 1 ? 1 : 0) : found.varying > 3) && !frozen && (!sameClock || soonest > -spec.maxShiftMs || latest < spec.maxShiftMs)) {
    causes.forEach((c, i) => { causes[i] = { ...c, basis: "possible", or: [...(c.or ?? []), `The clip starts over ${round2(Math.max(0, Math.min(-soonest, latest)))} ms late or early, which is more than these clips can test.`] }; });
  }
  if (!world) notes.push(`Angles are as they look in the picture, not true 3D angles. Both sides have to be seen from the same direction.${ref.fixed.length ? " Fixed points take a pan out, but not a zoom or things at another distance." : ""}`);

  // ---- Answer
  const verdict = verdictOf(checks);
  const passed = (id: string) => checks.some((c) => c.id === id && c.verdict === "pass");
  const good = [passed("travel") ? "the path of the body fits" : "", passed("pose") ? "the pose fits" : "", checks.some((c) => /^foot-.*-slide$/.test(c.id)) && checks.every((c) => !/^foot-/.test(c.id) || c.verdict === "pass") ? "planted feet hold" : ""].filter(Boolean);
  const lead = good.length ? `${good.join(", ").replace(/, (?=[^,]*$)/, " and ").replace(/^./, (c) => c.toUpperCase())}. ` : "";
  const sized = resized ? ` The body is ${round2(p.size)} times as large; the pose is compared without that.` : "";
  const says = causes[0]?.what ?? (verdict === "unknown" ? checks.find((c) => c.id === "seen") : undefined)?.detail ?? checks.find((c) => c.verdict === verdict)?.detail ?? "";
  const pictures = await picturesOf(ctx, p, features, final, spec, stances, root, unit, notes, reference, current);
  return {
    verdict,
    headline: verdict === "pass" ? `${lead || "Everything that was compared fits."}${sized}`.trim() : `${lead}${says}`,
    checks, causes, missing: [...new Set(missing)], notes: [...new Set(notes)], ...pictures,
    data: {
      unit, sizes: { ...p.lengths, ratio: round3(p.size) }, linedUp: final.view, ambiguousClock: !sameClock,
      joints: features.map((f, i) => ({ joint: f.role, from: f.from, asIs: brief(raw[i]), ...(one ? { afterThat: brief(one.sums[i]) } : {}) })),
      contacts: stances, notInRoles: { reference: reference.tracks.filter((t) => !Object.values(maps.reference).includes(t.id)).map((t) => t.id), current: current.tracks.filter((t) => !Object.values(maps.current).includes(t.id)).map((t) => t.id) },
    },
  };
}

const brief = (s: Summary) => ({ verdict: s.verdict, compared: s.n, off: s.off, firstOff: s.first, worst: s.worst && { t: s.worst.t, by: round3(s.worst.dev) }, endFits: s.endFits, ...(s.size.ref ? { length: { reference: round3(s.size.ref), current: round3(s.size.cur!) } } : {}) });

const tell = (s: Summary, lead: string, unit: string, fits = "it"): string =>
  s.off ? `${lead} up to ${round3(s.worst!.dev)}${unit === "°" ? "°" : ` ${unit}`} off at ${round2(s.worst!.t)} ms, first at ${round2(s.first!)} ms; at the end it ${s.endFits ? "fits again" : "is still off"}.` : s.verdict === "pass" ? `${fits === "it" ? "It" : fits.replace(/^./, (c) => c.toUpperCase())} fits the whole time.` : s.blind.size && s.n ? `As far as it was seen, ${fits} is not off. Some of it is not known.` : s.n ? `The samples are too uncertain to decide whether ${fits} fits.` : `Nothing of ${fits} was seen on both sides.`;

const NO_FLOOR = '"floor" in both exports: without it, the height of a body of another size is not known.';
const ZOOM = "The camera zoomed or came closer. These fixed points are too few or too close together to show it.";

/** How far the fixed points lie from where they are in the reference, and how far they moved against each other. */
function lensOf(p: Pair, roles: string[], v: View): { far: number; warp: number; t: number; lost: number[]; sure: boolean } {
  const out = { far: 0, warp: 0, t: p.start, lost: [] as number[], sure: false };
  let [width, reach, most] = [0, 0, 0];
  for (const t of p.times) {
    const c = p.toCur(t, v);
    const [a, b] = [still(p.ref, t), still(p.cur, c)];
    if (!a || !b) out.lost.push(t);
    else for (const i of p.ref.fixed.keys()) {
      // Different points on the two sides have only their middle in common.
      const [x, y] = p.ref.fixed.length === p.cur.fixed.length ? [spot(p.ref.fixed[i], t, p.ref.maxGap, p.ref.e.cuts)!, spot(p.cur.fixed[i], c, p.cur.maxGap, p.cur.e.cuts)!] : [a, b];
      const [e, d, w] = [a.e + b.e, len(sub(y.p, x.p)), len(sub(sub(y.p, b.p), sub(x.p, a.p)))];
      if (d - e > out.far) [out.far, out.t] = [d - e, t];
      [width, most, out.warp] = [Math.max(width, len(sub(x.p, a.p))), Math.max(most, w + 2 * e), Math.max(out.warp, w - 2 * e)];
    }
  }
  for (const t of thin(p.times, 40)) for (const r of roles) reach = Math.max(reach, len(sub(place(p.ref, r, t)?.p ?? p.ref.home, p.ref.home)));
  // A zoom moves what is twice as far from the middle twice as much.
  out.sure = width > 1e-6 && (most * reach) / width <= p.spec.tolerances.place;
  return out;
}

/** Two clips without a shared clock may count from far apart. Then they are laid on each other at their first samples. */
function startTogether(ref: LoadedExport, cur: LoadedExport): [LoadedExport, number] {
  const ends = (e: LoadedExport) => e.tracks.reduce(([a, b], t) => [Math.min(a, t.samples[0].t), Math.max(b, t.samples[t.samples.length - 1].t)], [Infinity, -Infinity]);
  const [[a0, a1], [b0, b1]] = [ends(ref), ends(cur)];
  const by = b0 - a0;
  if ((ref.clock !== null && ref.clock === cur.clock) || !Number.isFinite(by) || Math.min(a1, b1) - Math.max(a0, b0) > (a1 - a0) / 2 || by === 0) return [cur, 0];
  const early = <T extends { t: number }>(list: T[]) => list.map((x) => ({ ...x, t: x.t - by }));
  return [{ ...cur, cuts: cur.cuts.map((t) => t - by), tracks: cur.tracks.map((t) => ({ ...t, samples: early(t.samples) })), frames: early(cur.frames) }, by];
}

/** A joint cannot hang on its own child, and a left one not on a right one. Then the names are wrong. */
function checkParents(e: LoadedExport, id: string, role: string, used: Map<string, string>, label: string): void {
  const base = (r: string) => (LIMB.exec(r)?.[1] ?? r);
  for (let t = trackOf(e, id)?.parent; t; t = trackOf(e, t)?.parent) {
    const up = used.get(t);
    if (!up) continue;
    const [a, b] = [LIMB.exec(role), LIMB.exec(up)];
    if (a && b && a[2] !== b[2]) throw new InputError(`In the ${label}, "${role}" hangs on "${up}": left and right are mixed up in "roles".`);
    if (own(PARENTS, base(up))?.includes(base(role)) && !(base(up) === "toe" && base(role) === "heel")) throw new InputError(`In the ${label}, "${up}" is the parent of "${role}", but it should be the other way round. Check "roles".`);
    return;
  }
}

function featuresOf(p: Pair, roles: string[], e: LoadedExport, map: Record<string, string>): Feature[] {
  const { place: near, degrees } = p.spec.tolerances;
  const byTrack = new Map(Object.entries(map).map(([role, id]) => [id, role]));
  return roles.map((role) => {
    if (role === "pelvis" || role === "root") return { role, tol: near };
    const m = LIMB.exec(role);
    const known = own(PARENTS, m?.[1] ?? role)?.map((r) => (m && r !== "chest" && r !== "neck" && r !== "pelvis" ? r + m[2] : r));
    const hung = trackOf(e, map[role])?.parent;
    const list = known ?? [...(hung && byTrack.has(hung) ? [byTrack.get(hung)!] : []), "pelvis"];
    // Two joints in one spot have no direction between them: the next one up has.
    const from = list.find((r) => r !== role && roles.includes(r) && (median(thin(p.times, 100).flatMap((t) => { const [a, b] = [place(p.ref, role, t), place(p.ref, r, t)]; return a && b ? [len(sub(a.p, b.p))] : []; })) ?? 0) > 1e-6);
    const against = ["pelvis", "root"].find((r) => roles.includes(r));
    return from ? { role, from, tol: degrees } : { role, tol: near, ...(against ? { against } : {}) };
  });
}

/** The length of the body on both sides, by the same chain of joints. */
function measureBody(p: Pair, roles: string[], notes: string[]): void {
  const chains = p.spec.body ? [p.spec.body] : [["hipL", "kneeL", "ankleL"], ["hipR", "kneeR", "ankleR"], ["pelvis", "head"], ["pelvis", "chest"], ["shoulderL", "elbowL", "wristL"], ["shoulderR", "elbowR", "wristR"]];
  const joints = chains.find((c) => c.every((r) => roles.includes(r)));
  if (p.spec.body && !joints) throw new InputError(`"body" names a joint without a track on both sides: ${names(p.spec.body.filter((r) => !roles.includes(r)))}.`);
  if (!joints) return;
  const part = (b: Body, from: string, to: string) => median(b.tracks.get(to)!.flatMap(({ t }) => { const [x, y] = [place(b, from, t), place(b, to, t)]; return x && y ? [len(sub(x.p, y.p))] : []; })) ?? 0;
  const parts = (chain: string[]) => chain.slice(1).map((r, i) => ({ a: part(p.ref, chain[i], r), b: part(p.cur, chain[i], r) }));
  // Both legs, bone by bone: one ankle in the wrong place must not pass for a body of another size.
  const all = joints[0].startsWith("hip") && !p.spec.body ? chains.slice(0, 2).filter((c) => c.every((r) => roles.includes(r))).flatMap(parts) : [parts(joints).reduce((n, x) => ({ a: n.a + x.a, b: n.b + x.b }))];
  const ratios = all.filter((x) => x.a > 1e-9 && x.b > 1e-9).map((x) => x.b / x.a).sort((x, y) => x - y);
  if (!ratios.length) return;
  const middle = [ratios[(ratios.length - 1) >> 1], ratios[ratios.length >> 1]].sort((x, y) => Math.abs(Math.log(x)) - Math.abs(Math.log(y)))[0];
  const a = parts(joints).reduce((n, x) => n + x.a, 0);
  const b = a * middle;
  p.lengths = { ref: round3(a), cur: round3(b), joints };
  // In a picture the length also changes with the pose and the camera, so it is only told, never used.
  if (p.world) p.size = middle;
  if (Math.abs(middle - 1) > 0.02) notes.push(`From ${joints[0]} to ${joints[joints.length - 1]} the body measures ${round3(b)} against ${round3(a)} in the reference (${round2(middle)} times). ${p.world ? "That is a difference in size, not in pose." : "In a picture this may be the size, the camera or a lean."}`);
}

function travelCause(p: Pair, root: Feature, s: Summary, v: View, unit: string, steady: boolean): Cause {
  const at = p.allTimes(v).flatMap((t) => { const m = p.at(root, t, v); return typeof m === "string" ? [] : [{ t, a: m.a, b: m.b }]; });
  const shift = at.reduce((n, x) => add(n, sub(x.b, x.a)), at[0].a.map(() => 0)).map((n) => n / at.length);
  const even = len(shift) > root.tol && at.every((x) => len(sub(sub(x.b, x.a), shift)) <= root.tol);
  const axes = p.world ? ["x", "y", "z"] : ["x", "y"];
  const big = shift.reduce((m, x, i) => (Math.abs(x) > Math.abs(shift[m]) ? i : m), 0);
  const or = steady ? {} : p.ref.fixed.length ? { or: [ZOOM], test: "Track a second point that stands still, far from the first." } : { or: ["The camera moved or is framed differently."], test: 'Track something that stands still and name it in "fixed".' };
  const basis = steady ? "measured" : "possible";
  if (even) return {
    what: `The whole body stands ${round3(len(shift))} ${unit} off the whole time (${axes.map((n, i) => ({ n, x: shift[i] })).filter((x) => Math.abs(x.x) > root.tol / 2).map((x) => `${x.n} ${signed(x.x, 3)}`).join(", ")}).`,
    basis, because: "The path has the right form, only its place is off.", ...or,
    ...(shift.every((x, i) => i === big || Math.abs(x) <= root.tol / 2) ? { change: { control: `${root.role} ${axes[big]} at ${round2(at[0].t)} ms`, from: round3(at[0].b[big]), to: round3(at[0].a[big]), unit } } : {}),
  };
  const [a, b] = [sub(at[at.length - 1].a, at[0].a), sub(at[at.length - 1].b, at[0].b)];
  const straight = (len(b) <= root.tol || (turnBetween(p.flat(a), p.flat(b)) ?? 90) < 5) && len(sub(at[0].b, at[0].a)) <= root.tol && Math.abs(len(b) - len(a)) > root.tol;
  if (straight) {
    const scaled = p.resized && Math.abs(len(b) / len(a) / p.size - 1) < 0.03;
    const others: string[] = [...(or.or ?? []), ...(scaled ? ["The distance was scaled with the size of the body."] : [])];
    return { what: `The body travels ${round3(len(b))} ${unit}; the reference travels ${round3(len(a))}.`, basis: scaled && steady ? "likely" : basis, because: `It starts in the right place and is first off at ${round2(s.first!)} ms.`, ...or, ...(others.length ? { or: others } : {}), change: { control: "distance travelled", from: round3(len(b)), to: round3(len(a)), unit } };
  }
  return { what: `The body leaves its path at ${round2(s.first!)} ms, by up to ${round3(s.worst!.dev)} ${unit} at ${round2(s.worst!.t)} ms.`, basis, because: `Measured at ${root.role}. At the end it ${s.endFits ? "is back in place" : "is still off"}.`, ...or };
}

function poseCauses(p: Pair, r: Reading, root: Feature | undefined, unit: string, follows: (s: Summary) => boolean): { role: string; cause: Cause }[] {
  const off = r.sums.filter((s) => s.off && s.f !== root);
  const isOff = (role?: string) => off.find((s) => s.f.role === role);
  const vec = (f: Feature, t: number) => { const m = f.from ? p.at(f, t, r.view) : ""; return typeof m === "string" ? undefined : m; };
  const near = p.spec.tolerances.place;
  /** Does the angle between two bones fit, although their directions do not? */
  const angle = (f: Feature, g: Feature, t: number, joint: boolean) => {
    const [x, y] = [vec(f, t), vec(g, t)];
    if (!x || !y) return undefined;
    const flip = (q: V) => (joint ? q.map((n) => -n) : q);
    const [was, now] = [turnBetween(x.a, flip(y.a)), turnBetween(x.b, flip(y.b))];
    return was === undefined || now === undefined ? undefined : { was, now, fits: Math.abs(was - now) <= f.tol };
  };
  /** The joint is where it belongs against the pelvis, in lengths of the reference. */
  const inPlace = (role: string, t: number) => {
    const [a, b] = [place(p.ref, role, t), p.now(role, t, r.view)];
    const [a0, b0] = root ? [place(p.ref, root.role, t), p.now(root.role, t, r.view)] : [a && { p: a.p.map(() => 0) }, b && { p: b.p.map(() => 0) }];
    return !!a && !!b && !!a0 && !!b0 && len(sub(p.spun(sub(b.p, b0.p), r.view.yaw).map((x) => x / p.size), sub(a.p, a0.p))) <= near;
  };
  const along = (f: Feature, g: Feature, t: number) => {
    const [x, y] = [p.at(f, t, r.view), p.at(g, t, r.view)];
    return typeof x !== "string" && typeof y !== "string" && len(sub(sub(x.b, x.a), sub(y.b, y.a))) <= near;
  };
  const roots: { s: Summary; with: string[]; joint: boolean }[] = [];
  const depth = (role?: string): number => { const f = r.sums.find((s) => s.f.role === role)?.f; return f?.from ? 1 + depth(f.from) : 0; };
  for (const s of [...off].sort((a, b) => depth(a.f.role) - depth(b.f.role) || b.worst!.dev - a.worst!.dev)) {
    if (follows(s)) continue;
    const t = s.worst!.t;
    const up = isOff(s.f.from);
    if (!up && s.f.from) {
      // A long way up something turned, and a bone in between hardly shows it: a shoulder that points along the axis.
      const joint = r.sums.find((x) => x.f.role === s.f.from)?.f;
      let above = joint?.from;
      while (above && !isOff(above)) above = r.sums.find((x) => x.f.role === above)?.f.from;
      const far = above ? isOff(above) : undefined;
      const owner = far && roots.find((x) => x.s === far || x.with.includes(far.f.role));
      if (far?.f.from && owner && joint?.from && angle(s.f, far.f, t, true)?.fits && angle(s.f, joint, t, true)?.fits) {
        owner.with.push(s.f.role);
        continue;
      }
    }
    if (up && s.f.from) {
      const hangs = angle(s.f, up.f, t, true)?.fits;
      const joint = inPlace(s.f.role, t);
      const owner = roots.find((x) => x.s === up || x.with.includes(up.f.role));
      if (hangs || joint || follows(up)) {
        if (owner && !hangs) owner.joint = true;
        owner?.with.push(s.f.role);
        continue;
      }
    }
    // Bones that start at one joint and turned together are one turn of that joint.
    // Joints without a bone that are off by the same amount to the same side moved together.
    const twin = roots.find((x) => x.s.f.from === s.f.from && (s.f.from ? angle(s.f, x.s.f, t, false)?.fits && angle(s.f, x.s.f, x.s.worst!.t, false)?.fits : along(s.f, x.s.f, t) && along(s.f, x.s.f, x.s.worst!.t)));
    if (twin) twin.with.push(s.f.role);
    else roots.push({ s, with: [], joint: false });
  }
  return roots.map(({ s, with: more, joint }) => {
    const w = s.worst!;
    const kink = joint || !s.f.from ? undefined : r.sums.filter((x) => x.f.from === s.f.role && !more.includes(x.f.role) && !roots.some((o) => o.s === x)).map((x) => ({ x, a: angle(x.f, s.f, w.t, true) })).find((x) => x.a && !x.a.fits);
    const when = `First off at ${round2(s.first!)} ms; at the end it ${s.endFits ? "fits again" : "is still off"}.${more.length && !joint ? ` ${names(more)} ${more.length > 1 ? "follow" : "follows"} from it.` : ""}${kink ? ` The angle at ${s.f.role} is off as well (${deg(kink.a!.now)}, not ${deg(kink.a!.was)}), so ${kink.x.f.role} still points right.` : ""}`;
    if (!s.f.from) return { role: s.f.role, cause: { what: more.length && !root ? `${names([s.f.role, ...more])} are off together, by up to ${round3(w.dev)} ${unit} at ${round2(w.t)} ms.` : `${s.f.role} is up to ${round3(w.dev)} ${unit} off at ${round2(w.t)} ms.`, basis: root ? "measured" : "possible", because: when, ...(root ? {} : { or: ["The whole body is off, not this joint alone."], test: 'Give the "pelvis" as well.' }) } };
    const parent = r.sums.find((x) => x.f.role === s.f.from && x.f.from)?.f;
    const bend = parent && !joint ? angle(s.f, parent, w.t, true) : undefined;
    return {
      role: s.f.role,
      cause: {
        what: joint ? `${s.f.role} is in the wrong place, while ${more[0]} is right: ${deg(w.dev)} off at ${round2(w.t)} ms.` : `${s.f.role} is turned wrong at ${s.f.from}: up to ${deg(w.dev)} off at ${round2(w.t)} ms.`,
        basis: p.world ? "measured" : "likely", because: when,
        ...(p.world ? {} : { or: ["It is seen from another direction."] }),
        ...(bend && !bend.fits ? { change: { control: `${s.f.from} angle at ${round2(w.t)} ms`, from: round2(bend.now), to: round2(bend.was), unit: "deg" } } : {}),
      },
    };
  });
}

interface Hold {
  verdict: Verdict;
  dev: number;
  t: number;
  first: number;
  /** It is off from the first moment on. */
  starts: boolean;
  objectFits: boolean;
}
function holdOf(p: Pair, h: { hand: string; from: number; to: number }, ids: { reference: string; current: string }, v: View, turned: boolean): Hold | string {
  const side = (b: Body, id: string): Sample[] => {
    const t = trackOf(b.e, id);
    if (!t) throw new InputError(`"hold" names the track "${id}", which is not in the ${b.label}.`);
    if ((t.space === "world") !== p.world) throw new InputError(`"${id}" and the joints are not in the same space.`);
    return seenOnly(t.samples, (q) => (!turned || b === p.ref || !p.world ? q : b.e.coordinates.up === "+Z" ? [q[0], q[2], -q[1]] : [q[0], -q[2], q[1]]));
  };
  const [a, b] = [side(p.ref, ids.reference), side(p.cur, ids.current)];
  const own = (role: string, body: Body) => body.tracks.get(role)!;
  const inside = (t: number) => t > h.from && t < h.to;
  const times = [...new Set([h.from, h.to, ...[...a, ...own(h.hand, p.ref)].map((s) => s.t).filter(inside), ...[...b, ...own(p.named(h.hand, v), p.cur)].map((s) => p.toRef(s.t, v)).filter(inside)])].sort((x, y) => x - y);
  const out: Hold = { verdict: "pass", dev: 0, t: h.from, first: h.from, starts: false, objectFits: true };
  let unsure = false;
  for (const t of times) {
    const c = p.toCur(t, v);
    // The object and the hand are read raw: a camera moves both of them alike.
    const [ha, oa, hb, ob] = [spot(own(h.hand, p.ref), t, p.ref.maxGap, p.ref.e.cuts), spot(a, t, p.ref.maxGap, p.ref.e.cuts), spot(own(p.named(h.hand, v), p.cur), c, p.cur.maxGap, p.cur.e.cuts), spot(b, c, p.cur.maxGap, p.cur.e.cuts)];
    if (!ha || !hb) return `${h.hand} is not seen in the ${ha ? "current side" : "reference"} at ${round2(ha ? c : t)} ms`;
    if (!oa || !ob) return `${oa ? ids.current : ids.reference} is not seen in the ${oa ? "current side" : "reference"} at ${round2(oa ? c : t)} ms`;
    const [was, now] = [sub(oa.p, ha.p), p.spun(sub(ob.p, hb.p), v.yaw)];
    const dev = Math.min(len(sub(now, was)), len(sub(now.map((x) => x / p.size), was)));
    const e = ha.e + oa.e + hb.e + ob.e;
    if (len(sub(ob.p, oa.p)) - oa.e - ob.e > p.spec.tolerances.place) out.objectFits = false;
    if (dev - e > p.spec.tolerances.place + 1e-9 && out.verdict !== "fail") Object.assign(out, { verdict: "fail", first: t, starts: t === h.from });
    else if (dev + e > p.spec.tolerances.place + 1e-9) unsure ||= dev - e <= p.spec.tolerances.place && [...own(h.hand, p.ref), ...a].some((s) => s.t === t);
    if (dev > out.dev) [out.dev, out.t] = [dev, t];
  }
  if (out.verdict === "pass" && unsure) out.verdict = "unknown";
  return out;
}

// ---- Pictures ----------------------------------------------------------------------------------------

async function picturesOf(ctx: CheckContext, p: Pair, features: Feature[], r: Reading, spec: AnimationSpec, stances: Stance[], root: Feature | undefined, unit: string, notes: string[], reference: LoadedExport, current: LoadedExport): Promise<{ evidence: string[]; films?: Film[] }> {
  const off = r.sums.filter((s) => s.off).sort((a, b) => b.worst!.dev / b.f.tol - a.worst!.dev / a.f.tol);
  const lead = off[0];
  const foot = stances[0];
  const [first, last] = [p.times[0], p.times[p.times.length - 1]];
  const main = lead?.worst?.t ?? (foot ? (foot.from + foot.to) / 2 : first);
  const nearest = (t: number) => p.times.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
  const keys = [...new Set([first, ...(lead ? [lead.first!] : []), main, ...stances.slice(0, 2).flatMap((c) => [c.from, c.to]), last].map(nearest))].sort((a, b) => a - b).slice(0, 7);
  // One scale and one view for all of them, or a film would hide the movement.
  const roles = features.map((f) => f.role);
  const all = keys.flatMap((t) => roles.flatMap((x) => [place(p.ref, x, t)?.p, p.now(x, t, AS_IS)?.p])).filter((x): x is V => !!x);
  const range = (i: number) => all.reduce(([a, b], q) => [Math.min(a, q[i]), Math.max(b, q[i])], [Infinity, -Infinity]);
  const flat = p.up === undefined ? [0] : [0, 1, 2].filter((i) => i !== p.up);
  const wide = flat.reduce((a, b) => (range(b)[1] - range(b)[0] > range(a)[1] - range(a)[0] ? b : a));
  const high = p.up ?? 1;
  const [W, H, M] = [520, 460, 50];
  const [x0, x1] = range(wide);
  const [y0, y1] = range(high);
  const k = Math.min((W - 2 * M) / (x1 - x0 || 1), (H - 2 * M - 30) / (y1 - y0 || 1));
  const X = (q: V) => W / 2 + (q[wide] - (x0 + x1) / 2) * k;
  const Y = (q: V) => (H + 30) / 2 + (q[high] - (y0 + y1) / 2) * k * (p.up === undefined ? 1 : -1);
  const stick = (at: (role: string) => V | undefined, color: string, dash: string) => features.map((f) => {
    const [a, b] = [f.from && at(f.from), at(f.role)];
    return b ? `${a ? `<line x1="${X(a)}" y1="${Y(a)}" x2="${X(b)}" y2="${Y(b)}" stroke="${color}" stroke-width="4" stroke-dasharray="${dash}"/>` : ""}<circle cx="${X(b)}" cy="${Y(b)}" r="5" fill="${color}"/>` : "";
  }).join("");
  const floor = p.world && reference.floor !== undefined ? `<line x1="0" x2="${W}" y1="${Y([0, 0, 0].map((_, i) => (i === high ? reference.floor! : 0)))}" y2="${Y([0, 0, 0].map((_, i) => (i === high ? reference.floor! : 0)))}" stroke="#9ca3af"/>` : "";
  const evidence: string[] = [];
  const film: Film = { title: "Joints, reference (blue) and now (orange, dashed)", frames: [] };
  const axis = p.world ? ["x", "y", "z"] : ["x", "y"];
  for (const [i, t] of keys.entries()) {
    const png = await svgPicture(W, H, `${svgText(12, 22, `${round2(t)} ms, as it is`, { bold: true })}${svgText(12, 42, "reference", { color: "#0072e6" })}${svgText(100, 42, "now (dashed)", { color: "#c25e00" })}${svgText(W - 12, 22, `${axis[wide]} to the ${p.world || k > 0 ? "right" : "left"}`, { anchor: "end", size: 11 })}${floor}${stick((x) => place(p.ref, x, t)?.p, "#0072e6", "")}${stick((x) => p.now(x, t, AS_IS)?.p, "#c25e00", "8 5")}`);
    const id = await saveEvidence(ctx.outDir, `scene-animation-joints-${i + 1}`, png);
    film.frames.push({ label: `${round2(t)} ms`, evidence: id });
    if (t === nearest(main)) [film.start, evidence[0]] = [i, id];
  }
  // The joint that says most, along the direction in which it is off.
  const slid = foot && !(root && lead?.f === root);
  const role = slid ? foot.role : (lead?.f.role ?? root?.role ?? roles[0]);
  if (p.ref.tracks.has(role) && p.cur.tracks.has(role)) {
    const rel = !slid && root && lead?.f.from ? root.role : undefined;
    const value = (b: Body, t: number, i: number) => { const [a, o] = [place(b, role, t), rel ? place(b, rel, t) : undefined]; return a && (!rel || o) ? a.p[i] - (o?.p[i] ?? 0) : null; };
    const gap = (i: number) => p.times.reduce((n, t) => { const [a, b] = [value(p.ref, t, i), value(p.cur, t, i)]; return a === null || b === null ? n : Math.max(n, Math.abs(a - b)); }, 0);
    const i = axis.map((_, n) => n).reduce((a, b) => (gap(b) > gap(a) ? b : a));
    const curve = (b: Body) => b.tracks.get(role)!.map((s) => ({ t: s.t, value: value(b, s.t, i) }));
    evidence.push(await saveEvidence(ctx.outDir, "scene-animation-curve", await curvePicture({ title: `${role}: ${axis[i]}${rel ? ` from ${rel}` : ""}`, unit, reference: curve(p.ref), current: curve(p.cur), marks: slid ? [{ t: foot.from, label: "stands" }, { t: foot.to, label: "leaves" }] : lead ? [{ t: lead.first!, label: "first off" }] : [] })));
  }
  const films: Film[] = [film];
  if (reference.frames.length && current.frames.length) {
    const at = (e: LoadedExport, t: number) => { const f = e.frames.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)); return Math.abs(f.t - t) <= spec.maxGapMs ? f : undefined; };
    const shown = await framePairs(ctx, reference, current, [...new Set([first, lead?.first ?? main, main, last])].map((t) => ({ label: `${round2(t)} ms`, ref: at(reference, t), cur: at(current, t) })), "scene-animation-frame", "Frames, as they are", notes);
    if (shown) films.push(shown);
  }
  return { evidence, films };
}
