// The effect inspector: a burst, a ring, sparks or smoke as frames over time.
//
// It measures what can be seen: when, where, how far, how much of the picture, how bright. A brighter
// effect is not a larger one, a blob is not a particle, a lost frame is not a quiet one, and an effect that
// fits once it is shifted in time still came at the wrong moment.
import { z } from "zod";
import { InputError } from "../capture.js";
import { saveEvidence } from "../checks/evidence.js";
import { rectSchema, type CheckContext } from "../checks/page.js";
import type { Rect } from "../types.js";
import {
  curvePicture, finite, idSchema, loadRaster, maskOverlay, median, pairPicture, pointSchema, quantity, round3, signed, verdictOf,
  type Cause, type Film, type Mask, type Raster, type SceneCheck, type SceneOutcome,
} from "./common.js";
import { loadExport, sideSchema } from "./export.js";
import { EMPTY, groupsOf, hollow, isDirected, isRing, measureFrame, noiseLevel, otherBackdrop, thickness, type Shot } from "./vfx-frames.js";

export { measureFrame };

const MAX_FRAMES = 600;
const MAX_CLIP_PIXELS = 400_000_000;

const perSide = <T extends z.ZodType>(one: T) => z.union([one, z.object({ reference: one, current: one }).strict()]);
const path = z.string().min(1).max(400);
/** `image: null` says that the frame was lost. It is never read as a frame without effect. */
const frameSchema = z.object({ t: finite, image: path.nullable().optional(), clean: path.optional(), mask: path.optional() }).strict();
const runSchema = z
  .object({
    seed: z.number().int().optional(),
    side: sideSchema.optional(),
    frames: z.array(frameSchema).min(2).max(MAX_FRAMES).refine((l) => l.every((f, i) => !i || f.t > l[i - 1].t), "times must strictly increase, with no time twice").optional(),
    /** When the event happens in this run, ms on the clock of its frames. Overrides the shared one. */
    event: finite.optional(),
  })
  .strict()
  .refine((r) => (r.side === undefined) !== (r.frames === undefined), 'give either "side" (a scene export) or "frames"');
const runsSchema = z.object({ runs: z.array(runSchema).min(1).max(8) }).strict();
const quietSchema = z.object({ from: finite, to: finite }).strict().refine((q) => q.to > q.from, '"to" must come after "from"');

export const vfxSchema = z
  .object({
    version: z.literal(1),
    op: z.literal("vfx"),
    subject: z.string().max(80).optional(),
    reference: runsSchema,
    current: runsSchema,
    /** Where the effect comes from, px in the picture of that side. */
    emitter: perSide(pointSchema).optional(),
    /** Only what lies inside counts, px. */
    region: perSide(rectSchema).optional(),
    /** The id of an event in the exports, or its time in ms. */
    event: perSide(z.union([idSchema, finite])).optional(),
    /** alpha: the effect alone on transparent ground. difference: a picture with and one without it. region: neither. */
    pass: z.enum(["alpha", "difference", "region"]),
    noise: z
      .object({
        /** A pixel counts from this change on (0 to 255). Default: 8 of alpha, or read from the quiet frames. */
        level: z.number().min(1).max(200).optional(),
        /** A frame with fewer px than this shows no effect. */
        minArea: z.number().int().min(1).max(1_000_000).default(4),
        /** A stretch without effect, ms on the clock of the frames. Default: everything before the event. */
        quiet: perSide(quietSchema).optional(),
      })
      .strict()
      .default({ minArea: 4 }),
    tolerance: z
      .object({
        px: finite.nonnegative().max(1000).optional(),
        /** Instead of px: percent of the shorter side of the reference picture. */
        percentOfPicture: finite.nonnegative().max(50).optional(),
        /** Default: what the samples can tell apart. */
        ms: finite.nonnegative().max(10_000).optional(),
        /** For area and brightness. */
        percent: finite.positive().max(100).default(10),
        degrees: finite.positive().max(90).default(10),
      })
      .strict()
      .refine((t) => t.px === undefined || t.percentOfPicture === undefined, "give px or percentOfPicture, not both")
      .default({ percent: 10, degrees: 10 }),
    /** The n-th run of both sides was made with the same random numbers. */
    seedsMatched: z.boolean().optional(),
  })
  .strict();
export type VfxSpec = z.infer<typeof vfxSchema>;
type RunSpec = z.infer<typeof runSchema>;
type Side = "reference" | "current";

const sideOf = <T>(v: T | { reference: T; current: T } | undefined, side: Side): T | undefined => (v && typeof v === "object" && "reference" in v ? v[side] : (v as T | undefined));

// ---- One clip ------------------------------------------------------------------------------------

interface FrameFiles {
  t: number;
  main?: string;
  plate?: string;
  show?: string;
}
interface Clip {
  side: Side;
  label: string;
  seed?: number;
  event?: number;
  eventError: number;
  frames: FrameFiles[];
  region?: Rect;
  emitter?: { x: number; y: number };
  size: { width: number; height: number };
  scale: number;
  clock?: string;
  shots: Shot[];
  /** px from which a frame counts as showing the effect. */
  least: number;
  /** Parts of the effect that come at another moment than in the reference: their ages are not comparable. */
  apart?: Span[];
  /** Something is there before the event, where the effect begins. */
  before?: boolean;
  /** px that were left out, because something else stands there. */
  leave?: Uint8Array;
}

async function openClip(ctx: CheckContext, spec: VfxSpec, side: Side, run: RunSpec, i: number, many: boolean): Promise<Clip> {
  const label = `${side === "reference" ? "Reference" : "Current"}${many ? ` run ${i + 1}` : ""}`;
  const e = run.side ? await loadExport(ctx, run.side, label) : undefined;
  const list: z.infer<typeof frameSchema>[] = run.frames ?? e!.frames;
  if (list.length < 2) throw new InputError(`${label}: an effect needs at least two frames over time.`);
  if (list.length > MAX_FRAMES) throw new InputError(`${label}: ${list.length} frames, more than ${MAX_FRAMES}. Export a shorter stretch around the event.`);
  const at = (p: string) => (e ? e.picturePath(p) : p);
  const masks = list.some((f) => f.mask);
  if (spec.pass === "difference" && !list.some((f) => f.clean)) throw new InputError(`${label}: "pass": "difference" needs "clean" for each frame: the same moment without the effect.`);
  const frames = list.map((f): FrameFiles => {
    const main = spec.pass === "alpha" && masks ? f.mask : (f.image ?? undefined);
    const show = f.image ?? f.mask;
    // A frame without its clean plate cannot be judged, so it counts as lost.
    if (!main || (spec.pass === "difference" && !f.clean)) return { t: f.t, ...(show ? { show: at(show) } : {}) };
    return { t: f.t, main: at(main), ...(spec.pass === "difference" ? { plate: at(f.clean as string) } : {}), show: at(show as string) };
  });
  if (!frames.some((f) => f.main)) throw new InputError(`${label}: no frame has a picture.`);
  let event = run.event;
  let eventError = 0;
  const named = sideOf(spec.event, side);
  if (event === undefined && typeof named === "number") event = named;
  else if (event === undefined && named !== undefined) {
    const found = e?.events.find((v) => v.id === named);
    if (!found) throw new InputError(e ? `${label}: the export has no event "${named}".${e.events.length ? ` It has ${e.events.slice(0, 6).map((v) => v.id).join(", ")}.` : ""}` : `${label}: frames without an export have no events. Give the time of "${named}" in ms.`);
    event = found.t;
    eventError = found.error ?? 0;
  }
  const seed = run.seed ?? e?.source.seed;
  if (run.seed !== undefined && e?.source.seed !== undefined && run.seed !== e.source.seed) throw new InputError(`${label}: the spec says seed ${run.seed}, its export says ${e.source.seed}.`);
  return { side, label, ...(seed === undefined ? {} : { seed }), ...(event === undefined ? {} : { event }), eventError, frames, region: sideOf(spec.region, side) ?? e?.picture?.active, emitter: sideOf(spec.emitter, side), size: { width: 0, height: 0 }, scale: 1, ...(e?.clock ? { clock: e.clock } : {}), shots: [], least: 0 };
}

const wholeRect = (r: Rect | undefined, size: { width: number; height: number }, label: string): Rect => {
  if (!r) return { x: 0, y: 0, ...size };
  const [x, y] = [Math.max(0, Math.round(r.x)), Math.max(0, Math.round(r.y))];
  const [w, h] = [Math.min(size.width, Math.round(r.x + r.width)) - x, Math.min(size.height, Math.round(r.y + r.height)) - y];
  if (w < 1 || h < 1) throw new InputError(`${label}: "region" lies outside the picture (${size.width}x${size.height} px).`);
  return { x, y, width: w, height: h };
};

/** One frame at a time, with the plate of the frame before when it is used again. `next` is decoded meanwhile. */
function reader(ctx: CheckContext, clip: Clip): { frame: (f: FrameFiles, next?: FrameFiles) => Promise<{ raster: Raster; plate?: Raster }>; base?: string } {
  let last: { file: string; raster: Promise<Raster> } | undefined;
  let ahead: { f: FrameFiles; both: ReturnType<typeof get> } | undefined;
  const load = async (file: string) => {
    const r = await loadRaster(ctx, file, clip.label);
    if (!clip.size.width) {
      clip.size = { width: r.width, height: r.height };
      const files = clip.frames.reduce((n, f) => n + (f.main ? 1 : 0) + (f.plate ? 1 : 0), 0);
      if (r.width * r.height * files > MAX_CLIP_PIXELS) throw new InputError(`${clip.label}: ${files} pictures of ${r.width}x${r.height} px are more than ${MAX_CLIP_PIXELS / 1e6} million pixels. Export smaller pictures or fewer frames.`);
    }
    if (r.width !== clip.size.width || r.height !== clip.size.height) throw new InputError(`${clip.label}: ${file} is ${r.width}x${r.height} px, the others are ${clip.size.width}x${clip.size.height}. All pictures of a clip, clean plates included, need one size.`);
    return r;
  };
  const get = async (f: FrameFiles): Promise<{ raster: Raster; plate?: Raster }> => {
    const file = f.plate ?? self.base;
    if (file && last?.file !== file) last = { file, raster: load(file) };
    const from = file ? last!.raster : undefined;
    // The first picture sets the size of the clip.
    if (!clip.size.width) await from;
    const [raster, plate] = await Promise.all([load(f.main as string), from]);
    return { raster, ...(plate ? { plate } : {}) };
  };
  const self = {
    base: undefined as string | undefined,
    frame: async (f: FrameFiles, next?: FrameFiles) => {
      const both = await (ahead?.f === f ? ahead.both : get(f));
      ahead = next?.main ? { f: next, both: get(next) } : undefined;
      // An error in the next frame is told when it is its turn.
      ahead?.both.catch(() => undefined);
      return both;
    },
  };
  return self;
}

/** The level from which a change is more than noise, read from frames that should show no effect. */
async function quietLevel(clip: Clip, read: ReturnType<typeof reader>, quiet: FrameFiles[]): Promise<number | undefined> {
  let best: number | undefined;
  const step = Math.max(1, Math.ceil(quiet.length / 12));
  for (let q = 0; q < quiet.length; q += step) {
    const { raster, plate } = await read.frame(quiet[q]);
    if (!plate || quiet[q].main === read.base) continue;
    // The calmest frame counts: an effect that starts too early must not pass for noise.
    best = Math.min(best ?? Infinity, noiseLevel(raster, plate, wholeRect(clip.region, clip.size, clip.label)));
  }
  return best;
}

// ---- Over time -----------------------------------------------------------------------------------

/** When something happened: after `lo`, and at the latest at `hi`. */
interface Window {
  lo: number;
  hi: number;
  /** The sample that shows it. */
  at: number;
  gap: boolean;
  /** A start that was not seen: the frames before the first sight are missing. */
  lost?: boolean;
}
interface Span {
  /** ms of the first and the last sample that show it. */
  from: number;
  to: number;
  start: Window;
  end: Window;
  /** Still to be seen in the last frame. */
  open: boolean;
  step: number;
}

const live = (c: Clip) => c.shots.filter((s) => s.active);
const stepOf = (c: Clip) => median(c.shots.slice(1).map((s, i) => s.t - c.shots[i].t)) as number;

/** The stretches in which the effect is on. Only a quiet sample ends one, never a lost frame. */
function stretches(c: Clip): Span[] {
  const { shots, eventError: error } = c;
  const step = stepOf(c);
  const wide = (x: number, y: number) => y - x > 1.6 * step;
  const out: Span[] = [];
  let [a, b, quiet] = [-1, -1, -1];
  const close = (n: number) => {
    const [before, after] = [quiet < 0 ? -Infinity : shots[quiet].t, shots[n]?.t ?? Infinity];
    const [from, to] = [shots[a].t, shots[b].t];
    out.push({
      from, to, step, open: after === Infinity,
      start: { lo: before - error, hi: from + error, at: from, gap: quiet !== a - 1 || wide(before, from), lost: quiet < 0 && a > 0 },
      end: { lo: to - error, hi: after + error, at: to, gap: n !== b + 1 || wide(to, after) },
    });
    a = -1;
  };
  shots.forEach((s, i) => {
    if (s.active) [a, b] = [a < 0 ? i : a, i];
    else if (!s.lost) {
      if (a >= 0) close(i);
      quiet = i;
    }
  });
  if (a >= 0) close(shots.length);
  return out;
}

const spanOf = (c: Clip): Span | undefined => {
  const l = stretches(c);
  return l.length ? { ...l[l.length - 1], from: l[0].from, start: l[0].start } : undefined;
};

/** Several runs as one: each moment lies anywhere between the earliest and the latest run. */
function hull(list: readonly Span[]): Span {
  const mid = (fn: (s: Span) => number) => median(list.map(fn)) as number;
  const wide = (fn: (s: Span) => Window): Window => ({ lo: Math.min(...list.map((s) => fn(s).lo)), hi: Math.max(...list.map((s) => fn(s).hi)), at: mid((s) => fn(s).at), gap: list.some((s) => fn(s).gap), lost: list.every((s) => fn(s).lo > -Infinity || fn(s).lost) });
  return { from: mid((s) => s.from), to: mid((s) => s.to), start: wide((s) => s.start), end: wide((s) => s.end), open: list.some((s) => s.open), step: Math.max(...list.map((s) => s.step)) };
}

/** How long after `base` it happened. */
const since = (w: Window, base: Window): Window => ({ lo: w.lo - base.hi, hi: w.hi - base.lo, at: w.at - base.at, gap: w.gap || base.gap });

/** Sampled more than three times as coarsely as the other side (rule of thumb): then a fit says little. */
const coarser = (a: number, b: number) => Math.max(a, b) > 3 * Math.min(a, b) + 1;

/** Two moments that are only known to lie between samples. */
export function compareWindows(ref: Window, cur: Window, tolerance: number | undefined, chance = 0): { verdict: "pass" | "fail" | "unknown"; delta: number; lo: number; hi: number } {
  const [delta, lo, hi] = [cur.at - ref.at, cur.lo - ref.hi, cur.hi - ref.lo];
  const tol = tolerance ?? 0;
  // Half a ms: times are often rounded.
  const out = (t: number) => Math.abs(delta) > Math.max(t, 1) && (lo >= t - 0.5 || hi <= 0.5 - t);
  const seen = Number.isFinite(lo) && Number.isFinite(hi) && ref.gap === cur.gap && (tolerance === undefined ? !coarser(ref.hi - ref.lo, cur.hi - cur.lo) : lo >= -tol - 0.5 && hi <= tol + 0.5);
  return { verdict: out(tol + chance) ? "fail" : out(tol) || !seen ? "unknown" : "pass", delta, lo, hi };
}

const mix = (a: Shot, b: Shot, k: number): Shot => {
  const out = { ...(k < 0.5 ? a : b) };
  for (const f of ["area", "core", "coreReach", "level", "glow", "lightArea", "darkArea", "r10", "r50", "r90", "own", "cx", "cy", "arc"] as const) out[f] = a[f] + (b[f] - a[f]) * k;
  for (const f of ["vec", "fan", "tint"] as const) (out[f] as number[]) = a[f].map((v, i) => v + (b[f][i] - v) * k);
  out.clipped = a.clipped || b.clipped;
  return out;
};

/**
 * The clip at `t`: a sample, or the straight line between two neighbours that both show the effect. After it
 * comes what else it may have been: the lines of the stretches before and after, in case its course bends there.
 */
function shotAt(shots: readonly Shot[], t: number, gap: number): Shot[] {
  let [i, end] = [0, shots.length];
  while (i < end) {
    const m = (i + end) >> 1;
    if (shots[m].t >= t - 1) end = m;
    else i = m + 1;
  }
  if (i === shots.length) return [];
  // Frames 1 ms apart or closer: the nearest one, not the first within reach.
  while (i + 1 < shots.length && Math.abs(shots[i + 1].t - t) < Math.abs(shots[i].t - t)) i++;
  if (Math.abs(shots[i].t - t) <= 1) return shots[i].active ? [shots[i]] : [];
  const line = (x?: Shot, y?: Shot) => (x?.active && y?.active && y.t - x.t <= gap ? [mix(x, y, (t - x.t) / (y.t - x.t))] : []);
  const straight = line(shots[i - 1], shots[i]);
  if (!straight.length) return [];
  const bent = [...line(shots[i - 2], shots[i - 1]), ...line(shots[i], shots[i + 1])];
  return [...straight, ...(bent.length ? bent : [shots[i - 1], shots[i]])];
}

/** On (1) or off (0) at `t`. Undefined when no sample says so, or when it is too small to tell from noise. */
function onAt(c: Clip, t: number): number | undefined {
  const i = c.shots.findIndex((s) => s.t >= t - 1);
  // A count of px moves by its square root from picture to picture.
  const on = (s?: Shot) => (!s || s.lost || (s.active && s.area - 3 * Math.sqrt(s.area) < c.least) ? undefined : Number(s.active));
  if (i < 0 || Math.abs(c.shots[i].t - t) <= 1) return on(c.shots[i]);
  // Before the first frame of this clip nothing was seen. A run may start later than the others.
  if (!i) return undefined;
  return on(c.shots[i - 1]) === on(c.shots[i]) && c.shots[i].t - c.shots[i - 1].t <= 1.6 * stepOf(c) ? on(c.shots[i]) : undefined;
}

interface Track {
  value: (s: Shot) => number;
  tol: (ref: number) => number;
  /** What a cut-off effect says about it. bound: at least this much. nothing: no longer the same thing. */
  cut?: "bound" | "nothing";
  /** Replaces the plain difference (angles, places, colours). `value` is not used then. */
  diff?: (ref: Shot, cur: Shot) => number;
  /** How far random pieces alone may move the value. */
  chance?: (ref: Shot, cur: Shot) => number;
}
interface Point {
  t: number;
  ref: Shot;
  cur: Shot;
  value: number;
  reference: number;
  delta: number;
  off: boolean;
  chance: boolean;
  unsure: boolean;
  /** Something else is behind the effect on one side, so this difference may not be the effect's own. */
  veiled: boolean;
}

/** `pace` 2: the current effect takes twice as long for the same course, counted from `zero`. */
function along(tr: Track, ref: Clip, cur: Clip, shift: number, pace = 1, zero = 0): Point[] {
  const gap = 1.6 * stepOf(ref);
  return live(cur).flatMap((c) => {
    if (cur.apart?.some((l) => c.t >= l.from && c.t <= l.to)) return [];
    const seen = shotAt(ref.shots, zero + (c.t - shift - zero) / pace, gap);
    const r = seen[0];
    if (!r) return [];
    const deltas = seen.map((s) => (tr.diff ? tr.diff(s, c) : tr.value(c) - tr.value(s)));
    const [value, reference] = tr.diff ? [deltas[0], 0] : [tr.value(c), tr.value(r)];
    const delta = deltas[0];
    // Off only when it is off whichever way the reference went between its samples.
    const beyond = (by: number) => deltas.every((d) => Math.abs(d) > by && d * delta > 0);
    const tol = tr.tol(reference);
    let off = beyond(tol);
    let unsure = false;
    if (tr.cut && (r.clipped || c.clipped)) {
      // The true size is at least the one seen. Only a difference that this cannot explain counts.
      const proven = off && tr.cut === "bound" && !(r.clipped && c.clipped) && (c.clipped ? delta > 0 : delta < 0);
      unsure = !proven;
      off = proven;
    }
    const veiled = off && otherBackdrop(r, c);
    if (veiled) [off, unsure] = [false, true];
    return [{ t: c.t, ref: r, cur: c, value, reference, delta, off, unsure, veiled, chance: off && !beyond(tol + (tr.chance?.(r, c) ?? 0)) }];
  });
}

interface Rules {
  px: number;
  ms?: number;
  percent: number;
  degrees: number;
  /** yes: the same random numbers. no: known to differ. unknown: not said. */
  seeds: "yes" | "no" | "unknown";
  pass: VfxSpec["pass"];
  emitter: boolean;
  event?: string;
  /** ms, as a text next to the event. */
  when: (t: number) => string;
  /** What else may have made a difference, because of how the pictures were taken. */
  doubt: string[];
}

interface Found extends SceneCheck {
  ratio?: number;
  /** It fits at first and is off later. */
  late?: boolean;
  end?: boolean;
  lower?: boolean;
  /** At least this much, when only one side of the range is known. */
  least?: number;
  note?: string;
}

const f1 = (n: number) => String(Number(n.toFixed(Math.abs(n) < 1 ? 3 : 1)));
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const between = (a: readonly number[], b: readonly number[]) => {
  const n = Math.hypot(...a) * Math.hypot(...b);
  return n > 0 ? (Math.acos(Math.max(-1, Math.min(1, a.reduce((s, v, i) => s + v * b[i], 0) / n))) * 180) / Math.PI : 0;
};

/** Distance over time by least squares, until the effect is within `px` of its largest (or up to `end`). px per second. */
export function growth(list: readonly { t: number; r: number }[], px = 0, end = levels(list, px)): { speed: number; spanMs: number } | undefined {
  const use = list.slice(0, end + 1);
  if (use.length < 3) return undefined;
  const [mt, mr] = [use.reduce((n, p) => n + p.t, 0) / use.length, use.reduce((n, p) => n + p.r, 0) / use.length];
  const speed = (use.reduce((n, p) => n + (p.t - mt) * (p.r - mr), 0) / use.reduce((n, p) => n + (p.t - mt) ** 2, 0)) * 1000;
  return { speed, spanMs: use[use.length - 1].t - use[0].t };
}
function levels(list: readonly { r: number }[], px: number): number {
  const top = Math.max(...list.map((p) => p.r));
  return list.findIndex((p) => p.r >= top - px);
}

/** How one side has to be turned to lie on the other: the share of px in the same directions as it is, the share at best, and the smallest turn that comes near it, degrees. */
function turnOf(pairs: readonly { ref: Shot; cur: Shot }[]): { same: number; best: number; turn: number; more: boolean } {
  const n = 36;
  const soft = (f: number[]): number[] => f.map((v, i) => v / 2 + (f[(i + 1) % n] + f[(i + n - 1) % n]) / 4);
  // Steps of half a direction, 5 degrees. Blurred, so that a turn between two directions fits about as well as a whole one.
  const blurred = pairs.map(({ ref, cur }) => [soft(soft(ref.fan)), soft(soft(cur.fan))]);
  const share = (h: number) => blurred.reduce((sum, [r, c]) => sum + r.reduce((m, v, i) => m + Math.min(v, (c[(i + Math.floor(h / 2) + n) % n] + c[(i + Math.ceil(h / 2) + n) % n]) / 2), 0), 0) / pairs.length;
  const all = Array.from({ length: 2 * n }, (_, h) => share(h - n + 1));
  const best = Math.max(...all);
  // What the blur leaves of the difference is up to 0.08 for thin arms. A shape with equal arms fits in several ways.
  const peaks = all.flatMap((v, i) => (v >= best - 0.1 && v >= all[(i + 1) % (2 * n)] && v >= all[(i + 2 * n - 1) % (2 * n)] ? [{ turn: (i - n + 1) * 5, v }] : []));
  const { turn } = peaks.sort((x, y) => Math.abs(x.turn) - Math.abs(y.turn) || y.v - x.v)[0];
  return { same: pairs.reduce((sum, { ref, cur }) => sum + ref.fan.reduce((m, v, i) => m + Math.min(v, cur.fan[i]), 0), 0) / pairs.length, best, turn, more: peaks.some((p) => Math.abs(p.turn - turn) > 15) };
}
const turnText = (d: number) => `turned by about ${f1(Math.abs(d))} degrees ${d > 0 ? "counterclockwise" : "clockwise"}`;

interface Pair {
  ref: Clip;
  cur: Clip;
  found: Map<string, Found>;
  shift: number;
  worst?: number;
  /** From here on the late effect equals the reference at the same moment again. */
  joined?: number;
  /** A shift between two samples that would explain the sizes. */
  finer?: number;
  /** The same course fits when it takes this many times as long. */
  pace?: number;
  /** Its pieces may be random, so where each of them lies was not compared. */
  loose?: boolean;
}

const NAMES: Record<string, string> = { onset: "start", radius: "reach", ring: "ring thickness", area: "area", brightness: "brightness", colour: "colour", direction: "direction", spread: "spread", place: "place", duration: "end", breaks: "pauses", layout: "layout", "light-part": "part that adds light", "dark-part": "part that darkens" };

/** One run against one run: when it starts first, then its shape at the same age. */
function comparePair(ref: Clip, cur: Clip, rules: Rules): Pair {
  const found = new Map<string, Found>();
  const put = (id: string, verdict: Found["verdict"], detail: string, more: Partial<Found> = {}) => void found.set(id, { id, verdict, detail, ...more });
  const [a, b] = [spanOf(ref), spanOf(cur)];
  const pair: Pair = { ref, cur, found, shift: 0 };
  lostFrames(ref, cur, put);
  if (!a || !b) {
    presence(ref, cur, a, b, put);
    return pair;
  }
  put("seen", "pass", "The effect is visible on both sides.");
  const known = rules.seeds === "no";
  const chance = known ? Math.max(a.step, b.step) : 0;
  const start = onset(a, b, rules, chance, put);
  const { late } = start;

  // Without a word on the seeds: the same pieces in the same directions are the same random numbers.
  const alike = median(along({ value: (s) => s.area, tol: () => 0 }, ref, cur, late ? start.delta : 0).map((p) => p.ref.fan.reduce((n, v, i) => n + Math.min(v, p.cur.fan[i]), 0))) ?? 0;
  const random = known || (rules.seeds === "unknown" && alike < 0.85);
  // Pieces that fall at random move every value a little. Their own scatter says how much.
  // They often touch each other, so the count comes from the frame in which most are apart.
  const [nr, nc] = [ref, cur].map((c) => Math.max(...live(c).map((s) => s.pieces)));
  const few = (fn: (s: Shot) => number, share = 0) => (r: Shot, c: Shot) => (random && Math.max(nr, nc) >= 3 ? 3 * Math.hypot(fn(r) / Math.sqrt(nr), fn(c) / Math.sqrt(nc)) : 0) + (known ? share : 0);
  const peak = Math.max(...live(ref).map((s) => s.area));
  const topR = Math.max(...live(ref).map((s) => s.r90));
  const rings = [isRing(live(ref)), isRing(live(cur))];
  const reach = (s: Shot) => (rings[0] && rings[1] ? s.r50 : s.r90);
  const pc = rules.percent / 100;
  const at = (s: Shot, c: Clip) => [s.cx - (c.emitter?.x ?? 0) * c.scale, s.cy - (c.emitter?.y ?? 0) * c.scale];
  // Pieces hide each other now and then, but chance alone never takes half of them away.
  const pieceArea = (r: Shot, c: Shot) => Math.min(r.area / 2, few((s) => (s.pieceSize * s.pieces) / 2, 0.15 * peak)(r, c));
  const tracks = {
    radius: { value: reach, tol: () => rules.px, cut: "bound", chance: few((s) => s.scatter, 0.15 * topR) },
    area: { value: (s) => s.area, tol: (r) => Math.max(pc * r, (pc / 2) * peak, 2), cut: "bound", chance: pieceArea },
    ring: { value: thickness, tol: () => rules.px, cut: "nothing", chance: few((s) => s.scatter * 1.25, 0.15 * topR) },
    brightness: { value: (s) => s.level, tol: (r) => pc * r + 0.002, chance: (r) => (known ? 0.15 * r.level : 0) },
    glow: { value: (s) => s.glow, tol: (r) => pc * r + 0.01, chance: (r) => (known ? 0.15 * r.glow : 0) },
    direction: { value: () => 0, diff: (r, c) => wrap(c.angle - r.angle), tol: () => rules.degrees, cut: "nothing", chance: few((s) => s.arc * 0.4, 5) },
    spread: { value: (s) => s.arc, tol: () => 2 * rules.degrees, cut: "nothing", chance: few((s) => s.arc * 0.6, 10) },
    place: { value: () => 0, diff: (r, c) => Math.hypot(at(c, cur)[0] - at(r, ref)[0], at(c, cur)[1] - at(r, ref)[1]), tol: () => rules.px, cut: "nothing", chance: few((s) => Math.max(s.scatter, s.own * 0.7), 0.15 * topR) },
    colour: { value: () => 0, diff: (r, c) => between(r.vec, c.vec), tol: () => rules.degrees, chance: () => (known ? rules.degrees : 0) },
    tint: { value: () => 0, diff: (r, c) => Math.max(...[0, 2, 4].map((i) => Math.hypot(c.tint[i] - r.tint[i], c.tint[i + 1] - r.tint[i + 1]))), tol: () => rules.px, cut: "nothing" },
    own: { value: (s) => s.own, tol: () => rules.px, cut: "nothing" },
    core: { value: (s) => s.core, tol: (r) => Math.max(pc * r, (pc / 2) * peak, 2), cut: "bound" },
    coreReach: { value: (s) => s.coreReach, tol: () => rules.px, cut: "bound" },
    light: { value: (s) => s.lightArea, tol: (r) => Math.max(pc * r, (pc / 2) * peak, 2), cut: "bound", chance: pieceArea },
    dark: { value: (s) => s.darkArea, tol: (r) => Math.max(pc * r, (pc / 2) * peak, 2), cut: "bound", chance: pieceArea },
  } satisfies Record<string, Track>;

  // The raw clips first. Only then a shift, and only one that the samples allow.
  const fits = (shift: number) => (["radius", "area", "brightness"] as const).every((k) => {
    const p = along(tracks[k], ref, cur, shift);
    return p.length > 0 && !p.some((x) => x.off);
  });
  const base = startShift(start, fits);
  const miss = (shift: number) => {
    const all = (["radius", "area"] as const).flatMap((k) => along(tracks[k], ref, cur, shift).map((p) => Math.abs(p.delta) / tracks[k].tol(p.reference)));
    return all.length ? all.reduce((n, v) => n + v, 0) / all.length : Infinity;
  };
  // A shift moves every frame. One that would only repair a few frames is no delay.
  const broad = (["radius", "area"] as const).some((k) => {
    const p = along(tracks[k], ref, cur, base);
    return p.filter((x) => x.off).length >= Math.max(1, p.length / 2);
  });
  const finer = broad && !fits(base) ? closest(start.tries.filter(fits), miss) : undefined;
  // When the first frames agree, the clips are compared as they are. A small shift is then only another reading.
  const free = late || (start.delta !== 0 && Math.abs(start.delta) <= (rules.ms ?? 0));
  pair.shift = finer !== undefined && (free || Math.abs(finer) <= (rules.ms ?? 0)) ? finer : base;
  if (finer !== undefined && Math.abs(finer) > (rules.ms ?? 0)) pair.finer = finer;
  if (finer === undefined && broad && late && start.verdict === "unknown") pair.shift = closest(start.tries, miss) ?? base;
  const { shift } = pair;
  if (shift && rules.event && Math.abs(shift) > (rules.ms ?? 0)) {
    const raw = along(tracks.radius, ref, cur, 0);
    const rawArea = along(tracks.area, ref, cur, 0);
    const off = [...raw, ...rawArea].filter((p) => p.off).map((p) => p.t).sort((x, y) => x - y);
    if (off.length || late) {
      const w = [...rawArea].sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))[0];
      const verdict = off.length || start.verdict === "fail" ? "fail" : "unknown";
      put("same-moment", verdict, w && off.length ? `At the same moment the effect has another size from ${rules.when(off[0])} on, at most ${signed(w.delta, 0)} px of area.` : "At the same moment one side shows the effect and the other does not yet.", w ? { q: quantity(w.value, w.reference, "px area", { t: round3(w.t) }) } : {});
    }
    // A late effect may meet the reference again. From there on it is right, whatever its age.
    const age = along(tracks.radius, ref, cur, shift);
    let i = raw.length;
    while (i > 0 && !raw[i - 1].off && !raw[i - 1].unsure && !rawArea[i - 1].off) i--;
    if (i < raw.length && age.some((p) => p.off && p.t >= raw[i].t)) pair.joined = raw[i].t;
  }
  parts([ref], [cur], a, b, shift, rules, chance, put);
  const aged = shift ? `Shifted by ${f1(shift)} ms, ` : "";
  const cut = { ref: ref.shots.find((s) => s.active && s.clipped), cur: cur.shots.find((s) => s.active && s.clipped) };

  const judge = (id: string, key: keyof typeof tracks, say: (w: Point, off: Point[]) => string, unit: string): Point[] => {
    const list = along(tracks[key], ref, cur, shift).filter((p) => pair.joined === undefined || p.t < pair.joined);
    const off = list.filter((p) => p.off);
    // Known to be random: one wild frame may be chance, two in a row are not.
    const proven = off.filter((p) => !p.chance && (!known || list.length < 3 || [-1, 1].some((k) => { const o = list[list.indexOf(p) + k]; return o?.off && !o.chance; })));
    const w = [...(proven.length ? proven : off.length ? off : list)].sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))[0];
    const sure = list.filter((p) => !p.unsure);
    if (!w) {
      put(id, "unknown", `The ${NAMES[id] ?? id} could not be compared: no moment shows the effect on both sides at the same age.`);
      return list;
    }
    const veiled = list.some((p) => p.veiled);
    const verdict = off.length ? (proven.length ? "fail" : "unknown") : sure.length && !veiled ? "pass" : "unknown";
    const first = off[0];
    const text = verdict === "pass" ? `${aged}the ${NAMES[id] ?? id} fits (at most ${signed(w.delta, unit === "deg" ? 0 : 2)} ${unit}).` : off.length ? `${aged}${say(w, off)}${verdict === "unknown" ? " Random pieces alone could do this." : ""}` : veiled ? `The ${NAMES[id] ?? id} cannot be compared at every moment: something else is behind the effect on one side.` : `The ${NAMES[id] ?? id} is only a lower bound: the effect is cut off.`;
    const rs = sure.filter((p) => p.reference > 0).map((p) => p.value / p.reference);
    put(id, verdict, cap(text), { q: quantity(w.value, w.reference, unit, { t: round3(w.t) }), ratio: median(rs), late: !!first && list.length > 2 && list.indexOf(first) >= list.length / 2 });
    return list;
  };
  const spanText = (w: Point, off: Point[], what: string, unit: string) => `${what} is ${f1(w.value)} ${unit} instead of ${f1(w.reference)} (${signed(w.delta, 1)}) ${rules.when(w.t)}${off.length > 1 ? `, and off from ${rules.when(off[0].t)} on` : ""}.`;

  const bright = judge("brightness", "brightness", (w, off) => `${rules.pass === "alpha" ? "its opacity" : "the change of light per pixel"} is ${f1(w.value)} instead of ${f1(w.reference)} ${rules.when(w.t)}${off.length > 1 ? `, and off from ${rules.when(off[0].t)} on` : ""}.`, "of 1");
  if (rules.pass === "alpha" && found.get("brightness")!.verdict !== "fail") {
    const glow = along(tracks.glow, ref, cur, shift);
    if (glow.some((p) => p.off)) judge("brightness", "glow", (w) => `its own brightness is ${f1(w.value)} instead of ${f1(w.reference)} ${rules.when(w.t)}.`, "of 1");
  }
  const swapped = found.get("brightness")!.verdict === "fail";
  if (swapped && median(live(ref).map((s) => s.core / s.area))! < 0.75) found.get("brightness")!.note = "soft";
  const reached = judge("radius", "radius", (w, off) => spanText(w, off, rings[0] && rings[1] ? "the radius of the ring" : rules.emitter ? "its reach from the emitter" : "its reach from its own middle", "px"), "px");
  judge("area", "area", (w, off) => spanText(w, off, "the area it covers", "px"), "px area");
  // A soft edge crosses the noise level later when it is brighter. Measured at half strength it has not moved.
  for (const [id, key] of [["area", "core"], ["radius", "coreReach"]] as const) {
    if (!swapped || found.get(id)!.verdict !== "fail") continue;
    const same = along(tracks[key], ref, cur, shift);
    if (same.length && !same.some((p) => p.off)) put(id, "pass", `Measured at half its own strength, the ${NAMES[id]} fits: only the faint edge differs.`, { q: found.get(id)!.q });
    // So faint that even half its strength is near the noise level: then its edge was never seen.
    else if (found.get("brightness")!.note === "soft" && live(found.get("brightness")!.q!.delta < 0 ? cur : ref).filter((s) => s.faint).length * 2 >= live(cur).length) put(id, "unknown", `One side is so faint that only its middle rises above the noise level, so its ${NAMES[id]} cannot be compared.`, { q: found.get(id)!.q });
  }
  if (rings[0] || rings[1]) judge("ring", "ring", (w, off) => (hollow(w.ref) === hollow(w.cur) ? spanText(w, off, "the thickness of the ring", "px") : hollow(w.ref) ? "the reference is a ring with an empty middle, now the middle is filled." : "the reference is filled in the middle, now it is a ring."), "px");
  if (rules.emitter) {
    const [directed, nowDirected] = [isDirected(live(ref)), isDirected(live(cur))];
    if (directed && nowDirected) judge("direction", "direction", (w) => `the main direction is ${f1(wrap(w.cur.angle))} degrees instead of ${f1(wrap(w.ref.angle))} (0 is right, 90 is up).`, "deg");
    if (directed || nowDirected) judge("spread", "spread", (w) => `80 percent of it lies within ${f1(w.value)} degrees around the emitter instead of ${f1(w.reference)}.`, "deg");
  }
  /** Which way its px lie around its own middle. For one that goes mostly one way the direction says it better. */
  const layout = () => {
    const list = along(tracks.own, ref, cur, shift).filter((p) => !p.unsure);
    if (!list.length || found.has("direction")) return;
    if (random && Math.max(nr, nc) >= 3) return void (pair.loose = true);
    const { same, best, turn, more } = turnOf(list);
    const q = quantity(turn, 0, "deg");
    const chanceText = random ? " Other random numbers could do this as well." : "";
    // Rule of thumb, as for the seeds: 85 percent in the same directions is the same layout.
    if (same >= 0.85) {
      const w = found.get("radius")!.verdict === "pass" && found.get("colour")?.verdict === "pass" ? along(tracks.tint, ref, cur, shift).filter((p) => p.off) : [];
      if (w.length * 2 <= list.length) put("layout", "pass", "Its parts lie in the same directions.");
      else put("layout", random ? "unknown" : "fail", `Its colours lie up to ${f1(Math.max(...w.map((p) => p.delta)))} px from where they should be within it.${chanceText}`, { note: "The colours of the effect lie at other places within it." });
    } else if (Math.abs(turn) > rules.degrees && 1 - best <= (1 - same) / 2) put("layout", random ? "unknown" : "fail", `Only ${Math.round(same * 100)} percent of it lies in the same directions around its middle. Once it is turned, most of it does.${more ? " Other turns fit as well, this is the smallest." : ""}${chanceText}`, { q, note: `The effect is ${turnText(turn)}.` });
    // Where its size is off, the same px cannot lie in the same directions. Then this is no finding of its own.
    else put("layout", random || ["radius", "area", "ring"].some((id) => found.get(id) && found.get(id)!.verdict !== "pass") ? "unknown" : "fail", `Only ${Math.round(same * 100)} percent of it lies in the same directions around its middle, and no turn explains that.${chanceText}`, { note: "The effect has another shape." });
  };
  const place = judge("place", "place", (w) => {
    const [dx, dy] = [0, 1].map((i) => at(w.cur, cur)[i] - at(w.ref, ref)[i]);
    return `its middle lies ${f1(w.value)} px away from where it should be (${f1(Math.abs(dx))} px ${dx < 0 ? "left" : "right"}, ${f1(Math.abs(dy))} px ${dy < 0 ? "up" : "down"}).`;
  }, "px");
  const ownOff = along(tracks.own, ref, cur, shift).some((p) => p.off);
  const away = (s: Shot, c: Clip) => Math.hypot(...at(s, c));
  const turned = rules.emitter && place.length > 0 && place.every((p) => Math.abs(away(p.cur, cur) - away(p.ref, ref)) <= rules.px);
  // Sparks that fly less far have their middle nearer to the emitter, too.
  const scaled = rules.emitter && place.every((p) => {
    const k = p.cur.own / p.ref.own;
    const [m, n] = [at(p.cur, cur), at(p.ref, ref)];
    return Math.hypot(m[0] - k * n[0], m[1] - k * n[1]) <= rules.px;
  });
  found.get("place")!.note = ownOff ? (scaled ? "scaled" : "reshaped") : turned ? "turned" : "moved";
  const strongVec = (s: Shot) => Math.hypot(...s.vec) > 0.3 * Math.max(s.level * s.area, 1e-9) * (rules.pass === "alpha" ? 0.1 : 1);
  if (bright.length && bright.every((p) => strongVec(p.cur) && strongVec(p.ref))) {
    judge("colour", "colour", (w) => {
      const [r, c] = [w.ref, w.cur];
      const sign = (s: Shot) => Math.sign(0.2126 * s.vec[0] + 0.7152 * s.vec[1] + 0.0722 * s.vec[2]);
      return rules.pass !== "alpha" && sign(r) !== sign(c) ? `the effect ${sign(c) < 0 ? "darkens the picture instead of adding light" : "adds light instead of darkening the picture"}.` : `its colour is ${colourWord(c)} instead of ${colourWord(r)}.`;
    }, "deg");
    if (/instead of (adding|darkening)/.test(found.get("colour")!.detail)) found.get("colour")!.note = "sign";
  }
  if (rules.pass !== "alpha") {
    const both = (list: Shot[]) => median(list.map((s) => Math.min(s.lightArea, s.darkArea) / s.area))! > 0.1;
    if (both(live(ref)) || (both(live(cur)) && found.get("colour")?.note !== "sign")) {
      judge("light-part", "light", (w, off) => spanText(w, off, "the part that adds light", "px"), "px area");
      judge("dark-part", "dark", (w, off) => spanText(w, off, "the part that darkens", "px"), "px area");
    }
  }

  // The speed follows from the reach at each age. It is told next to a wrong reach, and never fails alone.
  if (!known) {
    const [x, y] = (["reference", "value"] as const).map((k) => reached.filter((p) => !p.unsure).map((p) => ({ t: p.t, r: p[k] })));
    const end = Math.min(levels(x, rules.px), levels(y, rules.px));
    const [g, n] = [growth(x, rules.px, end), growth(y, rules.px, end)];
    if (g && n) {
      const off = found.get("radius")!.verdict !== "pass" && Math.abs(n.speed - g.speed) > pc * Math.abs(g.speed) + (2000 * rules.px) / g.spanMs;
      if (off || Math.abs(g.speed) > 1) put("speed", off && pair.joined === undefined ? found.get("radius")!.verdict : "pass", `It spreads ${f1(n.speed)} px per second, in the reference ${f1(g.speed)}.`, { q: quantity(n.speed, g.speed, "px/s") });
    }
  }
  if (rules.emitter && (rings[0] || rings[1])) offCentre(found);
  layout();

  ends(a, b, shift, rules, chance, put);
  if (found.get("duration")!.verdict === "fail" && ["radius", "area", "brightness"].some((id) => found.get(id)!.verdict !== "pass")) pair.pace = paceOf(a, b, (s, p) => (["radius", "area", "brightness"] as const).every((k) => {
    const l = along(tracks[k], ref, cur, s, p, a.from);
    return l.length > 2 && !l.some((x) => x.off || x.unsure);
  }), shift);
  const clippedAt = [cut.ref, cut.cur].flatMap((s) => (s ? [s.t] : []));
  if (clippedAt.length) put("clipped", "unknown", `The effect reaches the edge of the picture or region ${cut.ref && cut.cur ? "on both sides" : cut.ref ? "in the reference" : "in the current clip"} from ${rules.when(Math.min(...clippedAt))} on. From there its size is only a lower bound.`);
  const bad = [...found.values()].filter((f) => f.verdict === "fail" && f.q?.t !== undefined && f.id !== "same-moment");
  pair.worst = bad[0]?.q?.t;
  return pair;
}

/** A ring's size is read around the emitter. When it does not sit there, that reading is of something else. */
function offCentre(found: Map<string, Found>): void {
  if (found.get("place")?.verdict !== "fail") return;
  for (const id of ["radius", "ring"]) {
    if (found.has(id)) found.set(id, { id, verdict: "unknown", detail: `The ${id === "ring" ? "thickness" : "radius"} of the ring is read around the emitter. The effect does not sit there as it should, so it was not compared.` });
  }
  // The speed follows from that radius, so it says no more than the radius does.
  const speed = found.get("speed");
  if (speed) found.set("speed", { ...speed, verdict: "unknown", detail: `${speed.detail} It follows from the radius, which was not compared.` });
}

/** Is it the same course, only slower or faster? Then size, light and end are off for one reason. */
function paceOf(a: Span, b: Span, fits: (shift: number, pace: number) => boolean, shift: number): number | undefined {
  const [x, y] = [a.to - a.from, b.to - b.from];
  if (!(x > 0 && y > 0)) return undefined;
  const [lo, hi] = [y / (x + 2 * a.step), (y + 2 * b.step) / x];
  // The start lies anywhere between two samples, so the shift is tried within one of them.
  for (let i = 0; i <= 40; i++) for (let j = -4; j <= 4; j++) {
    const pace = lo + ((hi - lo) * i) / 40;
    if (Math.abs(pace - 1) > 0.05 && fits(shift + (j / 4) * b.step, pace)) return pace;
  }
  return undefined;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
type Put = (id: string, verdict: Found["verdict"], detail: string, more?: Partial<Found>) => void;

/** Frames that are gone on one side, and stretches that only one side has samples for. */
function lostFrames(ref: Clip, cur: Clip, put: Put): void {
  const say: string[] = [];
  const [x, y] = [stepOf(ref), stepOf(cur)];
  for (const [c, o] of [[ref, cur], [cur, ref]] as const) {
    const lost = c.shots.filter((s) => s.lost);
    const step = stepOf(c);
    const holes = c.shots.slice(1).flatMap((s, i) => (s.t - c.shots[i].t > 1.6 * step ? [{ a: c.shots[i].t, b: s.t }] : [])).filter((g) => o.shots.some((s) => !s.lost && s.t > g.a + 1 && s.t < g.b - 1));
    if (lost.length) say.push(`${c.label}: ${lost.length} frame${lost.length > 1 ? "s are" : " is"} missing (first at ${f1(lost[0].t)} ms)`);
    else if (holes.length) say.push(`${c.label}: there is no frame between ${f1(holes[0].a)} and ${f1(holes[0].b)} ms`);
  }
  if (coarser(x, y)) say.push(`There is a frame every ${f1(y)} ms now, and every ${f1(x)} ms in the reference. What happens in between was not seen`);
  if (say.length) put("frames", "unknown", `${say.join(". ")}. A missing frame is not a frame without effect.`);
}

/** When it starts. `tries` are the shifts in time that the samples allow. */
function onset(a: Span, b: Span, rules: Rules, chance: number, put: Put): ReturnType<typeof compareWindows> & { late: boolean; tries: number[] } {
  const start = compareWindows(a.start, b.start, rules.ms, chance);
  const { delta, lo, hi } = start;
  const bounded = Number.isFinite(lo) && Number.isFinite(hi);
  const lost = !bounded && [a.start, b.start].every((w) => w.lo > -Infinity || w.lost);
  const unseen = lost ? " The frames before its first sight are missing in a clip, so its start was not seen." : " The effect is already there in the first frame of a clip, so its start was not seen.";
  const bound = bounded ? ` The samples put the difference between ${f1(lo)} and ${f1(hi)} ms.` : unseen;
  const q = quantity(b.start.at, a.start.at, "ms", bounded ? { error: round3((hi - lo) / 2) } : {});
  if (rules.event) put("onset", start.verdict, `First seen ${rules.when(b.start.at)}, in the reference ${rules.when(a.start.at)} (${signed(delta, 1)} ms).${bound}`, { q, ...(bounded ? {} : { least: delta > 0 ? lo : -hi }), ...(lost ? { note: "lost" } : {}) });
  else put("onset", "unknown", "No event is given, so it is not known whether the effect starts at the right moment.");
  const far = 4 * Math.max(a.step, b.step);
  const [from, to] = [Number.isFinite(lo) ? lo : Math.min(hi, delta) - far, Number.isFinite(hi) ? hi : Math.max(lo, delta) + far];
  return { ...start, late: (!rules.event || start.verdict !== "pass") && Math.abs(delta) > 1, tries: Number.isFinite(from + to) ? Array.from({ length: 19 }, (_, k) => from + ((to - from) * (k + 1)) / 20) : [] };
}

/** A start that was not seen well enough proves no delay. When the clips fit as they are, they are compared like that. */
const startShift = (s: ReturnType<typeof onset>, fits: (shift: number) => boolean): number => (!s.late || (s.verdict === "unknown" && s.lo <= 0 && s.hi >= 0 && fits(0)) ? 0 : s.delta);
/** Of several shifts, the one at which the clips differ least. */
const closest = (tries: readonly number[], miss: (shift: number) => number): number | undefined => {
  const all = tries.map((shift) => ({ shift, by: miss(shift) })).filter((x) => Number.isFinite(x.by));
  return all.sort((p, q) => p.by - q.by || Math.abs(p.shift) - Math.abs(q.shift))[0]?.shift;
};

/** What happens between its first and its last sight: pauses, and parts that come at another moment. */
function parts(refs: Clip[], curs: Clip[], a: Span, b: Span, shift: number, rules: Rules, chance: number, put: Put): void {
  const [x, y] = [refs, curs].map((l) => l.map(stretches));
  const n = x[0].length;
  if (n > 1 && [...x, ...y].every((l) => l.length === n)) {
    const rows = x[0].map((_, i) => [x, y].map((l) => hull(l.map((r) => r[i]))));
    // Two clips that pause at different moments have as many parts, but not the same ones.
    if (rows.every(([p, q]) => compareWindows(since(p.end, p.start), since(q.end, q.start), undefined, chance).verdict !== "fail")) {
      const at = (side: 0 | 1, i: number) => (shift ? since(rows[i][side].start, rows[0][side].start) : rows[i][side].start);
      const off = rows.flatMap((_, i) => {
        const c = compareWindows(at(0, i), at(1, i), rules.ms, chance);
        return i && c.verdict === "fail" ? [{ i, by: c.delta }] : [];
      });
      curs.forEach((c, k) => (c.apart = off.map((o) => y[k][o.i])));
      if (!off.length) return put("breaks", "pass", `It comes in ${n} parts, each at the right moment.`);
      const [{ i, by }] = off;
      const [now, then] = [rows[i][1].from, rows[i][0].from];
      return put("breaks", "fail", `Part ${i + 1} begins ${rules.when(now)}, in the reference ${rules.when(then)}.${off.length > 1 ? ` In all, ${off.length} of ${n} parts are off.` : ""}`, { q: quantity(now, then, "ms", { t: then }), note: `Part ${i + 1} of the effect comes ${f1(Math.abs(by))} ms ${by > 0 ? "late" : "early"}.` });
    }
  }
  // Moments at which every run of one side shows it and the other side does not.
  const slack = shift ? (Math.min(a.start.hi - a.start.lo, 1e6) + Math.min(b.start.hi - b.start.lo, 1e6)) / 2 : 0;
  const has = (c: Clip, t: number) => c.shots.some((s) => !s.lost && Math.abs(s.t - t) <= 1);
  const times = [...new Set([...refs.flatMap((c) => c.shots.map((s) => s.t + shift)), ...curs.flatMap((c) => c.shots.map((s) => s.t))])].filter((t) => t > Math.max(a.from + shift, b.from) && t < Math.min(a.to + shift, b.to)).sort((p, q) => p - q);
  const gaps: { gone: boolean; from: number; to: number; all: boolean; exact: boolean }[] = [];
  let last: (typeof gaps)[number] | undefined;
  for (const t of times) {
    const [r, c] = [refs.map((k) => onAt(k, t - shift)), curs.map((k) => onAt(k, t))];
    const gone = r.every((v) => v === 1) && c.includes(0);
    if (!gone && !(r.every((v) => v === 0) && c.includes(1))) {
      last = undefined;
      continue;
    }
    if (last?.gone !== gone) gaps.push((last = { gone, from: t, to: t, all: true, exact: false }));
    last.to = t;
    last.all &&= c.every((v) => v === Number(!gone));
    last.exact ||= !slack && has(refs[0], t - shift) && has(curs[0], t);
  }
  // A pause shorter than the time between frames may be missed by one clip and caught by the other.
  const sure = gaps.filter((g) => g.all && (g.exact || g.to - g.from >= Math.max(a.step, b.step) + slack - 1));
  const g = (sure.length ? sure : gaps).sort((p, q) => q.to - q.from - (p.to - p.from))[0];
  if (g) put("breaks", sure.length ? "fail" : "unknown", `${g.to > g.from ? `From ${g.from < 0 ? rules.when(g.from) : f1(g.from)} to ${rules.when(g.to)}` : cap(rules.when(g.from))} the ${g.gone ? "effect is gone, while the reference still shows it" : "effect is visible, while the reference shows none"}.${sure.length ? "" : g.all ? " The frames are too far apart to be sure." : " Not all runs do this."}`, { q: quantity(g.to - g.from, 0, "ms", { t: round3(g.from) }), note: g.gone ? "The effect disappears for a while in the middle." : "The effect is visible where the reference pauses." });
  else if (n > 1) put("breaks", "pass", "Its pauses fit.");
}

function presence(ref: Clip, cur: Clip, a: Span | undefined, b: Span | undefined, put: Put): void {
  if (!a && !b) put("seen", "unknown", "No effect was seen on either side, so there is nothing to compare.");
  else if (!a) put("seen", "unknown", "The reference shows no effect, but the current clip does. A reference that shows it is needed.");
  else {
    const looked = cur.shots.filter((s) => !s.lost && s.t >= a.from - 1 && s.t <= a.to + 1).length;
    if (looked) put("seen", "fail", `The effect is not visible in the current clip. ${looked} frame${looked > 1 ? "s" : ""} from the time when the reference shows it ${looked > 1 ? "were" : "was"} checked.`);
    else put("seen", "unknown", "The current clip has no frame from the time when the reference shows the effect.");
  }
}

function ends(a: Span, b: Span, shift: number, rules: Rules, chance: number, put: Put): void {
  const own = (s: Span) => s.to - s.from;
  const q = quantity(own(b), own(a), "ms");
  const seen = `It is visible for at least ${f1(own(b))} ms, in the reference ${a.open ? "at least " : ""}${f1(own(a))} ms`;
  if (a.open && b.open) {
    const [x, y] = [a.to + shift, b.to];
    const whole = Math.abs(x - y) <= 1.6 * Math.max(a.step, b.step);
    return put("duration", "unknown", `${seen}. Both clips end while the effect is still visible, so how long it lasts is not known.${whole ? "" : ` Only what lies before ${rules.when(Math.min(x, y))} was compared: there ${x > y ? "the current clip" : "the reference"} ends.`}`, { q, optional: whole, lower: true });
  }
  // A shift is only known to a frame or so. The time between start and end does not need it.
  const c = shift ? compareWindows(since(a.end, a.start), since(b.end, b.start), rules.ms, chance) : compareWindows(a.end, b.end, rules.ms, chance);
  const open = a.open ? " The reference clip ends before the effect does." : b.open ? " The current clip ends before the effect does." : "";
  // Compared without the shift: does it disappear at the same moment?
  put("duration", c.verdict, `${seen} (${signed(own(b) - own(a), 0)} ms).${open}`, { q, end: compareWindows(a.end, b.end, rules.ms).verdict === "pass", lower: a.open || b.open });
}

function colourWord(s: Shot): string {
  const top = Math.max(...s.vec.map(Math.abs), 1e-9);
  const share = s.vec.map((v) => `${Math.round((v / top) * 100)}`);
  return `red:green:blue ${share.join(":")}`;
}

// ---- Several runs with their own random numbers ----------------------------------------------------

interface Spread {
  n: number;
  min: number;
  median: number;
  max: number;
}
export const spread = (list: readonly number[]): Spread => ({ n: list.length, min: round3(Math.min(...list)), median: round3(median(list) as number), max: round3(Math.max(...list)) });

/** A difference counts only when it lies outside what the runs of both sides do on their own. */
export function outside(ref: Spread, cur: Spread, tolerance: number): boolean {
  return cur.min - ref.max > tolerance || ref.min - cur.max > tolerance;
}

function compareRuns(refs: Clip[], curs: Clip[], rules: Rules): { found: Map<string, Found>; table: Record<string, { reference: Spread; current: Spread; unit: string }> } {
  const found = new Map<string, Found>();
  const put: Put = (id, verdict, detail, more = {}) => void found.set(id, { id, verdict, detail, ...more });
  const table: Record<string, { reference: Spread; current: Spread; unit: string }> = {};
  for (const [i, c] of [...refs, ...curs].entries()) if (!found.has("frames")) lostFrames(i < refs.length ? c : refs[0], i < refs.length ? curs[0] : c, put);
  // Without an event each run counts from its own start.
  const [ar, ac] = [refs, curs].map((l) => l.filter(spanOf).map((c) => (rules.event ? c : { ...c, shots: c.shots.map((s) => ({ ...s, t: s.t - spanOf(c)!.from })) })));
  if (ar.length < refs.length || !ac.length) {
    // Both on the clocks of their clips: without an event the copies above start at 0.
    const [r, c] = [refs.find(spanOf), curs.find(spanOf)];
    presence(refs[0], curs[0], r && spanOf(r), c && spanOf(c), put);
    // A current effect that is missing is still a fault when only some reference runs show it.
    if (ar.length && ar.length < refs.length && ac.length) put("seen", "unknown", `Only ${ar.length} of ${refs.length} reference runs show the effect.`);
    return { found, table };
  }
  if (ac.length < curs.length) put("seen", "fail", `The effect is visible in ${ac.length} of ${curs.length} current runs, and in all ${refs.length} of the reference.`);
  else put("seen", "pass", "The effect is visible in every run.");
  const runs = [...ar, ...ac];
  const [sr, sc] = [ar, ac].map((l) => l.map((c) => spanOf(c) as Span));
  const [a, b] = [hull(sr), hull(sc)];
  const few = Math.min(ar.length, ac.length) < 3;
  const chance = few ? Math.max(a.step, b.step) : 0;
  const start = onset(a, b, rules, chance, put);
  const pc = rules.percent / 100;

  // All runs are read at the same ages: the moments of the coarsest clip at which each of them shows the
  // whole effect. The largest value of a clip that is shorter, thinner or cut off is no smaller effect.
  const widest = runs.reduce((m, c) => (stepOf(c) > stepOf(m) ? c : m));
  const sample = (shift: number): Map<Clip, Shot[][]> => {
    const at = (c: Clip) => (ac.includes(c) ? shift : 0);
    const rows = live(widest).map((s) => runs.map((c) => shotAt(c.shots, s.t - at(widest) + at(c), 1.6 * stepOf(c)))).filter((r) => r.every((v) => v.length && !v.some((x) => x.clipped)));
    return new Map(runs.map((c, i) => [c, rows.map((r) => r[i])]));
  };
  let seen = sample(0);
  // Between two samples an effect may bend, so each value is read in up to three ways. Off is what is off in all.
  const ways = <T>(fn: (values: (c: Clip) => Shot[]) => T): T[] => [0, 1, 2].map((w) => fn((c) => seen.get(c)!.map((v) => v[w] ?? v[0])));
  const mid = (l: Shot[], fn: (s: Shot) => number) => median(l.map(fn)) as number;
  const top = (l: Shot[], fn: (s: Shot) => number) => Math.max(...l.map(fn));
  const sides = (get: (l: Shot[]) => number, of: (c: Clip) => Shot[]) => [ar, ac].map((l) => spread(l.map((c) => get(of(c)))));
  const off = (get: (l: Shot[]) => number, tol: (ref: number) => number) => ways((of) => sides(get, of)).every(([x, y]) => outside(x, y, tol(x.median)));
  const area = [(l: Shot[]) => top(l, (s) => s.area), (r: number) => pc * r] as const;
  const fits = (shift: number) => {
    seen = sample(shift);
    return seen.get(widest)!.length > 0 && !off((l) => top(l, (s) => s.r90), () => rules.px) && !off(...area);
  };
  const base = startShift(start, fits);
  const miss = (shift: number) => {
    const [r, c] = [ar, ac].map((l) => l.map((k) => sample(shift).get(k)!.map((v) => v[0])));
    return r[0].length ? [[(l: Shot[]) => top(l, (s) => s.r90), () => rules.px] as const, area].reduce((n, [get, tol]) => n + Math.abs(spread(c.map(get)).median - spread(r.map(get)).median) / tol(spread(r.map(get)).median), 0) : Infinity;
  };
  const shift = fits(base) || (rules.event && !base) ? base : (closest(start.tries.filter(fits), miss) ?? (start.verdict === "unknown" ? closest(start.tries, miss) : undefined) ?? base);
  seen = sample(shift);
  parts(ar, ac, a, b, shift, rules, chance, put);
  ends(a, b, shift, rules, chance, put);
  const at = (l: Span[], get: (s: Span) => number) => spread(l.map(get));
  if (rules.event) table.onset = { reference: at(sr, (s) => s.from), current: at(sc, (s) => s.from), unit: "ms" };
  table.duration = { reference: at(sr, (s) => s.to - s.from), current: at(sc, (s) => s.to - s.from), unit: "ms" };
  if (runs.some((c) => live(c).some((s) => s.clipped))) put("clipped", "unknown", "The effect reaches the edge of the picture or region in at least one run. From there its size is only a lower bound.");
  if (!seen.get(widest)!.length) {
    put("radius", "unknown", "Its size could not be compared: there is no moment at which every run shows the whole effect.");
    return { found, table };
  }

  const all = (l: Clip[]) => l.flatMap((c) => seen.get(c)!.map((v) => v[0]));
  const rings = [isRing(all(ar)), isRing(all(ac))];
  const reach = (s: Shot) => (rings[0] && rings[1] ? s.r50 : s.r90);
  const judge = (id: string, get: (l: Shot[]) => number, tol: (ref: number) => number, unit: string, what: string) => {
    const [x, y] = ways((of) => sides(get, of))[0];
    table[id] = { reference: x, current: y, unit };
    const say = (s: Spread) => `${f1(s.median)} (${f1(s.min)} to ${f1(s.max)}, ${s.n} run${s.n > 1 ? "s" : ""})`;
    const out = off(get, tol);
    // One or two runs do not show how far a side varies. What the other side varies by is the least to allow.
    const thin = out && few && !outside(x, y, tol(x.median) + Math.max(x.max - x.min, y.max - y.min));
    put(id, thin ? "unknown" : out ? "fail" : "pass", `${what} ${say(y)} ${unit}, in the reference ${say(x)}.${thin ? " Too few runs to tell this from chance." : ""}`, { q: quantity(y.median, x.median, unit), ratio: x.median ? y.median / x.median : undefined });
  };
  judge("brightness", (l) => mid(l, (s) => s.level), (r) => pc * r + 0.002, "of 1", rules.pass === "alpha" ? "Opacity" : "Change of light per pixel");
  if (rules.pass === "alpha" && found.get("brightness")!.verdict === "pass") judge("brightness", (l) => mid(l, (s) => s.glow), (r) => pc * r + 0.01, "of 1", "Its own brightness is");
  judge("radius", (l) => top(l, reach), () => rules.px, "px", rings[0] && rings[1] ? "Largest radius of the ring" : "Largest reach");
  judge("area", ...area, "px area", "Largest area");
  if (rings[0] || rings[1]) judge("ring", (l) => mid(l, thickness), () => rules.px, "px", "Thickness of the ring");
  const paces = [ar, ac].map((l) => l.flatMap((c) => growth(seen.get(c)!.map(([s]) => ({ t: s.t, r: reach(s) })), rules.px)?.speed ?? []));
  if (found.get("radius")!.verdict === "fail" && paces[0].length && paces[1].length) {
    const [x, y] = paces.map(spread);
    put("speed", outside(x, y, pc * Math.abs(x.median) + rules.px * 5) ? "fail" : "pass", `It spreads ${f1(y.median)} px per second, in the reference ${f1(x.median)}.`, { q: quantity(y.median, x.median, "px/s") });
  }
  // Places, colours and directions have no smallest and largest: the distance between the middles of both sides, less the scatter of both.
  const apart = (id: string, of: (l: Shot[], c: Clip) => number[], dist: (a: number[], b: number[]) => number, tol: number, unit: string, what: string): number[][] => {
    const read = ways((shots) => {
      const [r, c] = [ar, ac].map((l) => l.map((k) => of(shots(k), k)));
      const centre = (l: number[][]) => l[0].map((_, i) => median(l.map((v) => v[i])) as number);
      const [x, y] = [centre(r), centre(c)];
      return { x, y, d: dist(x, y), dx: Math.max(...r.map((v) => dist(v, x))), dy: Math.max(...c.map((v) => dist(v, y))) };
    });
    const [{ x, y, d, dx, dy }] = read;
    const out = read.every((v) => v.d - v.dx - v.dy > tol);
    const thin = out && few && d - 2 * (dx + dy) <= tol;
    put(id, thin ? "unknown" : out ? "fail" : "pass", `${what} ${f1(d)} ${unit} apart. The runs scatter by ${f1(dx)} (reference) and ${f1(dy)} ${unit} on their own.${thin ? " Too few runs to tell this from chance." : ""}`, { q: quantity(d, 0, unit) });
    return [x, y];
  };
  const sum = (l: Shot[], of: (s: Shot) => readonly number[]) => l.reduce((n, s) => of(s).map((v, i) => v / l.length + (n[i] ?? 0)), [] as number[]);
  const line = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const heading = ([x, y]: number[]) => (Math.atan2(y, x) * 180) / Math.PI;
  const directed = [ar, ac].map((l) => isDirected(all(l)));
  if (rules.emitter && directed[0] && directed[1]) {
    const [x, y] = apart("direction", (l) => sum(l, (s) => [Math.cos((s.angle * Math.PI) / 180), Math.sin((s.angle * Math.PI) / 180)]), between, rules.degrees, "deg", "The main directions are");
    found.get("direction")!.q = quantity(wrap(heading(y) - heading(x)), 0, "deg");
  } else {
    // Its long axis, as one arrow at twice the angle: 0 long for something round, 1 for a thin line.
    const axis = (s: Shot) => [Math.cos, Math.sin].map((fn) => s.fan.reduce((n, v, i) => n + v * fn(((i + 0.5) / 18) * 2 * Math.PI), 0));
    const [x, y] = apart("layout", (l) => sum(l, axis), line, 2 * Math.sin((rules.degrees * Math.PI) / 180), "of 2", "The long axes of the effect are");
    const turned = Math.min(Math.hypot(...x), Math.hypot(...y)) > 0.3;
    found.get("layout")!.note = turned ? `The effect is ${turnText(wrap(heading(y) - heading(x)) / 2)}.` : `The effect is ${Math.hypot(...y) > Math.hypot(...x) ? "longer and narrower" : "rounder"} than it should be.`;
  }
  if (rules.emitter && (directed[0] || directed[1])) judge("spread", (l) => mid(l, (s) => s.arc), () => 2 * rules.degrees, "deg", "80 percent of it lies within");
  const middles = apart("place", (l, c) => [mid(l, (s) => s.cx) - (c.emitter?.x ?? 0) * c.scale, mid(l, (s) => s.cy) - (c.emitter?.y ?? 0) * c.scale], line, rules.px, "px", "The middles of the effect lie");
  found.get("place")!.note = off((l) => top(l, (s) => s.own), () => rules.px) ? "reshaped" : rules.emitter && Math.abs(Math.hypot(...middles[0]) - Math.hypot(...middles[1])) <= rules.px ? "turned" : "moved";
  if (rules.emitter && (rings[0] || rings[1])) offCentre(found);
  apart("colour", (l) => sum(l, (s) => s.vec), between, rules.degrees, "deg", "The colours are");
  return { found, table };
}

// ---- Causes --------------------------------------------------------------------------------------

function explain(found: Map<string, Found>, rules: Rules, basis: Cause["basis"], { shift = 0, joined, pace, finer }: Partial<Pair> = {}): Cause[] {
  const causes: Cause[] = [];
  const get = (id: string) => found.get(id);
  const bad = (id: string) => get(id)?.verdict === "fail";
  const q = (id: string) => get(id)!.q!;
  const add = (c: Omit<Cause, "basis"> & { basis?: Cause["basis"] }) => {
    const or = [...rules.doubt, ...(c.or ?? [])];
    causes.push({ basis, ...c, or: or.length ? or : undefined });
  };
  if (bad("seen")) {
    add({ what: /of \d+ current runs/.test(get("seen")!.detail) ? "The effect does not always appear." : "The effect is missing.", because: get("seen")!.detail, or: ["It is there but fainter than the noise level.", "It starts after the last frame."], test: "Look at the frames right after the event, then export a longer clip." });
    return causes;
  }
  const good = ["radius", "area", "brightness", "direction"].filter((id) => get(id)?.verdict === "pass").map((id) => NAMES[id]);
  if (bad("onset")) {
    const { value, reference, delta, error } = q("onset");
    const least = get("onset")!.least;
    const word = delta > 0 ? "late" : "early";
    add({
      what: least === undefined ? `The effect starts ${f1(Math.abs(delta))} ms ${word}.` : `The effect starts at least ${f1(least)} ms ${word}: ${get("onset")!.note === "lost" ? "a clip has no frame from before it was there" : "a clip shows it from its first frame on"}.`,
      because: `It is first seen ${rules.when(value)}, in the reference ${rules.when(reference)}${error ? ` (${f1(error)} ms more or less, from the time between frames)` : ""}.${good.length ? ` ${shift ? `Shifted by ${f1(shift)} ms, its` : "Its"} ${good.join(", ")} fit${good.length > 1 ? "" : "s"}${joined === undefined ? "" : ", and it meets the reference again later"}.` : ""}`,
      or: [...(finer !== undefined && Math.abs(shift - delta) > 1 ? [`It is ${f1(Math.abs(delta))} ms ${word} and has another size as well.`] : []), ...(delta < 0 && rules.pass === "difference" && !rules.doubt.length ? ["Something moves that is not in the clean plate."] : [])],
      test: "Trigger it at the event, then compare the frames around the start again.",
      change: { control: "effect-start", from: value, to: reference, unit: "ms" },
    });
  } else if (bad("same-moment")) add({ what: `The effect runs about ${f1(Math.abs(shift))} ms ${shift > 0 ? "late" : "early"}.`, basis: "possible", because: "Its size over time fits only when it is shifted by that much. Its first frame alone cannot show it: the frames are too far apart.", or: ["It spreads at another speed."], test: "Export the frames around the event with less time between them." });

  if (bad("breaks")) add({ what: get("breaks")!.note!, because: get("breaks")!.detail, test: "Step through the frames around that moment on both sides." });
  if (pace) {
    const d = q("duration");
    add({ what: `The effect runs too ${pace > 1 ? "slowly" : "fast"}: it lasts ${f1(d.value)} ms instead of ${f1(d.reference)}.`, because: `Size, area and light all fit when its time is stretched by about ${f1(pace)}.`, or: ["It lasts too long or too short, and its size and fading follow from that."], test: "Compare the frames in the middle after changing how long it lasts." });
    for (const id of ["radius", "speed", "ring", "area", "brightness", "duration"]) found.delete(id);
  }
  const parts = ([["dark-part", "part that darkens (such as smoke)"], ["light-part", "part that adds light"]] as const).filter(([id]) => bad(id));
  for (const [id, name] of parts) {
    const { value, reference } = q(id);
    if (Math.min(value, reference) > 0.1 * Math.max(value, reference)) continue;
    // Reach, colour and light are measured over all parts, so they say nothing until this is right.
    add({ what: value < reference ? `The ${name} is missing.` : `There is a ${name}, which the reference does not have.`, because: `${get(id)!.detail} The other measures cover both parts, so check them again after that.` });
    return causes;
  }
  const b = get("brightness");
  const alike = (x: string, y: string) => q(x).delta * q(y).delta > 0;
  // A soft edge that gets weaker drops below the noise level: less area, though nothing got smaller.
  const soft = bad("brightness") && b!.note === "soft";
  const fading = bad("duration") && bad("brightness") && !!b!.late && alike("duration", "brightness");
  const [r, ring, area] = [get("radius"), get("ring"), get("area")];
  const ln = (f?: Found) => (f?.verdict === "fail" && f.ratio && f.ratio > 0 ? Math.log(f.ratio) : 0);
  const directed = !!get("direction");
  const place = get("place");
  // A cone that is shorter, wider or turned has its middle elsewhere, too.
  const moved = bad("place") && !(place!.note === "scaled" && bad("radius")) && !((bad("direction") || (bad("layout") && /turned/.test(get("layout")!.note!))) && place!.note === "turned") && !(place!.note === "reshaped" && (bad("spread") || bad("direction") || (directed && bad("radius")) || bad("ring")));
  const covered = moved && (place!.note === "moved" || place!.note === "turned");
  if (moved) add({ what: `The effect sits ${f1(q("place").value)} px away from where it should be.`, because: `${get("place")!.detail}${covered ? " Around its own middle it has the right size." : ""}`, or: ["The camera or the object it hangs on moved."], test: "Mark the emitter in one frame of both sides." });
  if (bad("direction") && !covered) add({ what: `The effect points ${f1(Math.abs(q("direction").delta))} degrees too far ${q("direction").delta > 0 ? "counterclockwise" : "clockwise"}.`, because: get("direction")!.detail, test: "Check which way the emitter faces." });
  if (bad("spread") && !covered) add({ what: `The effect fans out too ${q("spread").delta > 0 ? "wide" : "narrow"}: ${f1(q("spread").value)} degrees instead of ${f1(q("spread").reference)}.`, because: get("spread")!.detail, or: ["The streak itself has another thickness."] });
  const other = !bad("layout") ? undefined : /shape/.test(get("layout")!.note!) ? "It was made with other random numbers." : /Other turns/.test(get("layout")!.detail) ? "It is turned by a larger angle that looks the same." : undefined;
  if (bad("layout")) add({ what: get("layout")!.note!, because: get("layout")!.detail, ...(other ? { basis: basis === "measured" ? "likely" as const : basis, or: [other] } : {}), test: "Lay one frame of both sides next to each other." });
  const scaled = bad("ring") && bad("radius") && Math.abs(ln(r) - ln(ring)) < 0.1;
  if (bad("ring") && !covered && !scaled) add(/middle/.test(ring!.detail) ? { what: ring!.detail.replace(/^Shifted by [^,]+, t/, "T"), because: "Its outer edge and its middle were measured apart." } : { what: `The ring is too ${q("ring").delta > 0 ? "thick" : "thin"}: ${f1(q("ring").value)} px instead of ${f1(q("ring").reference)}.`, because: bad("radius") ? "Its thickness was measured apart from its radius." : "Its radius fits." });
  if (bad("radius") && !covered && !(bad("ring") && /middle/.test(ring!.detail))) {
    const v = get("speed");
    const hidden = finer !== undefined && !bad("onset") ? [`It starts about ${f1(Math.abs(finer))} ms ${finer > 0 ? "late" : "early"}, between two frames.`] : undefined;
    add({ what: `The effect ${q("radius").delta > 0 ? "reaches too far" : "does not reach far enough"}: ${f1(q("radius").value)} px instead of ${f1(q("radius").reference)}.`, because: `${bad("onset") ? "This stays after the delay is taken out." : get("onset")?.verdict === "pass" ? (hidden ? "Its first frame comes at the right moment." : "It starts at the right moment.") : "Compared at the same age."}${v?.verdict === "fail" ? ` ${v.detail}` : ""}`, ...(hidden ? { or: hidden } : {}), test: "Change its size or its speed, not both, and compare the frames in the middle.", change: { control: "radius", from: q("radius").value, to: q("radius").reference, unit: "px" } });
  }
  // A larger or thicker shape covers more. What goes beyond that is a finding of its own.
  if (bad("area") && !parts.length && !(soft && alike("area", "brightness")) && !(area!.late && bad("duration") && alike("area", "duration"))) {
    const own = Math.log(area!.ratio || 1e-9);
    const from = [2 * ln(r), ln(ring), ln(get("spread"))];
    const slack = 0.15;
    const [lo, hi] = [from.reduce((n, v) => n + Math.min(0, v), 0) - (bad("radius") || bad("ring") || bad("spread") ? slack : 0), from.reduce((n, v) => n + Math.max(0, v), 0) + (bad("radius") || bad("ring") || bad("spread") ? slack : 0)];
    const follows = (lo < 0 || hi > 0) && own >= lo && own <= hi;
    const times = q("area").value / q("area").reference;
    if (!follows) add({ what: `The effect covers ${f1(times)} times the area it should.`, because: `${bad("radius") || bad("ring") ? "Its reach alone does not explain that." : bad("brightness") ? "Its reach fits." : "Its reach and its brightness per pixel fit."}`, or: ["There are more or fewer pieces.", "The pieces have another size."], test: "Look at one pair of frames in the middle of the effect." });
  }
  for (const [id, name] of parts) {
    if (!(bad("radius") && ln(get(id)) * ln(r) > 0 && Math.abs(ln(get(id))) <= 2 * Math.abs(ln(r)) + 0.15)) add({ what: `The ${name} is ${q(id).delta < 0 ? "too small" : "too large"}.`, because: get(id)!.detail });
  }
  const sign = get("colour")?.note === "sign";
  if (bad("colour")) add({ what: sign ? get("colour")!.detail.replace(/^Shifted by [^,]+, t/, "T") : "The effect has another colour.", because: sign ? "Light and dark changes against the clean plate were measured apart." : get("colour")!.detail });
  if (b && bad("brightness") && !sign && !fading) {
    const { value, reference, delta } = q("brightness");
    add({ what: b.late && Math.abs((b.ratio ?? 1) - 1) < 0.1 ? `The effect fades too ${delta < 0 ? "early" : "late"}.` : `The effect is too ${delta > 0 ? "strong" : "weak"}: ${f1(value / reference)} times the ${rules.pass === "alpha" ? (/opacity/i.test(b.detail) ? "opacity" : "brightness") : "light per pixel"}.`, because: `${b.detail}${get("area")?.verdict === "pass" ? " It covers the right area, so there is not more or less of it." : soft && bad("area") ? " Its soft edge is then below the noise level, or above it, which changes the area." : ""}`, change: { control: "brightness", from: round3(value / reference), to: 1, unit: "times" } });
  }
  if (bad("duration")) {
    const d = q("duration");
    const lateStart = bad("onset") && get("duration")!.end;
    const weak = bad("brightness") && Math.sign(d.delta) === Math.sign(q("brightness").delta) && Math.abs(d.delta) <= 0.25 * d.reference;
    if (!lateStart && !weak) add({ what: `The effect lasts too ${d.delta > 0 ? "long" : "short"}: ${get("duration")!.lower ? "at least " : ""}${f1(d.value)} ms instead of ${f1(d.reference)}.`, because: `${get("duration")!.detail}${fading ? " It also fades at another moment." : ""}`, test: "Compare the frames in which it disappears." });
  }
  return causes;
}

// ---- The whole check -----------------------------------------------------------------------------

function pairing(spec: VfxSpec, refs: Clip[], curs: Clip[]): { seeds: Rules["seeds"]; pairs?: [Clip, Clip][] } {
  for (const l of [refs, curs]) {
    const s = l.flatMap((c) => (c.seed === undefined ? [] : [c.seed]));
    if (new Set(s).size < s.length) throw new InputError(`${l[0].label.split(" ")[0]}: two runs have the same seed. A repeated run says nothing about random variation.`);
  }
  const known = [...refs, ...curs].every((c) => c.seed !== undefined);
  const same = known && refs.length === curs.length && refs.every((r) => curs.some((c) => c.seed === r.seed));
  if (spec.seedsMatched && refs.length !== curs.length) throw new InputError(`"seedsMatched" needs as many current runs as reference runs (${curs.length} and ${refs.length}).`);
  if (spec.seedsMatched && known && !same) throw new InputError('"seedsMatched" is true, but the seeds of the two sides differ.');
  if (same && spec.seedsMatched !== false) return { seeds: "yes", pairs: refs.map((r) => [r, curs.find((c) => c.seed === r.seed) as Clip]) };
  if (spec.seedsMatched) return { seeds: "yes", pairs: refs.map((r, i) => [r, curs[i]]) };
  const seeds = known || spec.seedsMatched === false ? "no" : "unknown";
  return refs.length === 1 && curs.length === 1 ? { seeds, pairs: [[refs[0], curs[0]]] } : { seeds };
}

export async function inspectVfx(ctx: CheckContext, spec: VfxSpec): Promise<SceneOutcome> {
  if (spec.pass === "region" && !spec.region) throw new InputError('"pass": "region" needs "region": the box in which the effect happens.');
  const open = (side: Side) => Promise.all(spec[side].runs.map((r, i) => openClip(ctx, spec, side, r, i, spec[side].runs.length > 1)));
  const [refs, curs] = [await open("reference"), await open("current")];
  const all = [...refs, ...curs];
  const { seeds, pairs } = pairing(spec, refs, curs);
  let event: string | undefined;
  if (all.every((c) => c.event !== undefined)) {
    const named = sideOf(spec.event, "reference");
    event = typeof named === "string" ? named : "the event";
  } else if (all.some((c) => c.event !== undefined)) throw new InputError("The time of the event is known for some runs only. Give it for all of them.");
  else if (all.every((c) => c.clock && c.clock === all[0].clock)) {
    // Both exports count from the same declared moment.
    for (const c of all) c.event = 0;
    event = "the start of the clock";
  }

  // One point or box for both sides is in px of the reference. A picture of another size needs it in its own.
  const shared = (v?: object) => v !== undefined && !("reference" in v);
  if (shared(spec.emitter) || shared(spec.region)) {
    let width = 0;
    for (const c of all) {
      const own = (await loadRaster(ctx, c.frames.find((f) => f.main)!.main!, c.label)).width;
      width ||= own;
      const k = own / width;
      if (shared(spec.emitter)) c.emitter = { x: c.emitter!.x * k, y: c.emitter!.y * k };
      if (shared(spec.region)) c.region = { x: c.region!.x * k, y: c.region!.y * k, width: c.region!.width * k, height: c.region!.height * k };
    }
  }

  // Noise first, over all clips, so that both sides are cut at one level.
  const readers = new Map(all.map((c) => [c, reader(ctx, c)]));
  const calm = (c: Clip, t: number) => {
    const q = sideOf(spec.noise.quiet, c.side);
    return q ? t >= q.from && t <= q.to : c.event !== undefined && t < c.event;
  };
  const levels: number[] = [];
  for (const c of all) {
    const read = readers.get(c)!;
    const quiet = c.frames.filter((f) => f.main && calm(c, f.t));
    if (spec.pass === "region") {
      if (!quiet.length) throw new InputError(`${c.label}: "pass": "region" needs a frame without effect. Start the clip before the event, or name a stretch in "noise.quiet".`);
      read.base = quiet[0].main;
    }
    if (spec.pass === "alpha" || spec.noise.level !== undefined) continue;
    const found = await quietLevel(c, read, quiet);
    if (found !== undefined) levels.push(found);
  }
  const measured = levels.length === all.length;
  // JPEG smears colour around an effect, and frames without one do not show that.
  const lossy = spec.pass !== "alpha" && all.some((c) => c.frames.some((f) => /\.jpe?g$/i.test(f.main ?? "")));
  const level = spec.noise.level ?? (spec.pass === "alpha" ? 8 : Math.max(measured && !lossy ? 6 : 16, Math.ceil(Math.max(0, ...levels))));

  let see = 0;
  // JPEG errors come in blocks of 8 x 8. Other px above the level hardly ever touch by chance.
  const solid = Math.max(spec.noise.minArea, lossy ? 64 : 0);
  const shoot = async (c: Clip, leave?: Uint8Array): Promise<{ raw: Shot[]; steady?: Uint8Array }> => {
    const read = readers.get(c)!;
    const raw: Shot[] = [];
    let through = false;
    let steady: Uint8Array | undefined;
    for (const [i, f] of c.frames.entries()) {
      const t = f.t - (c.event ?? 0);
      if (!f.main) {
        raw.push({ ...EMPTY, lost: true, t });
        continue;
      }
      const { raster, plate } = await read.frame(f, c.frames[i + 1]);
      through ||= raster.transparent;
      const ref = refs[0].size;
      c.scale = ref.width / c.size.width;
      if (Math.abs(c.size.height * c.scale - ref.height) > 0.01 * ref.height + 1) throw new InputError(`The pictures have other proportions: ${ref.width}x${ref.height} px in the reference, ${c.size.width}x${c.size.height} px in ${c.label.toLowerCase()}. Export both with the same camera.`);
      const { shot, mask } = measureFrame(raster, plate, { region: wholeRect(c.region, c.size, c.label), level, emitter: c.emitter, scale: c.scale, leave });
      raw.push({ ...shot, t });
      // What is on in every frame before the event.
      if (calm(c, f.t) && plate && f.main !== read.base) steady = steady ? steady.map((v, i) => v & mask.bits[i]) : mask.bits;
    }
    if (spec.pass === "alpha" && !through) throw new InputError(`${c.label}: no picture has a transparent pixel, so the whole picture would count as effect. Render the effect alone on transparent ground, or use "pass": "difference" with clean plates.`);
    // Chance px raise the bar. A solid group does not: it is something that is there.
    const still = raw.filter((s) => !s.lost && calm(c, s.t + (c.event ?? 0))).map((s) => s.area - s.parts.reduce((n, g) => n + (g.area >= solid * c.scale ** 2 ? g.area : 0), 0));
    c.least = Math.max(spec.noise.minArea * c.scale ** 2, 3 * (spec.pass === "alpha" || !still.length ? 0 : Math.min(...still)));
    for (const s of raw) s.active = !s.lost && s.area > 0 && s.area >= c.least;
    return { raw, steady };
  };
  const notes: string[] = [];
  const stands = new Map<Clip, Uint8Array>();
  for (const c of all) {
    const { raw, steady } = await shoot(c);
    c.shots = raw;
    if (steady) stands.set(c, steady);
  }
  const plates = await checkPlates(spec, refs, curs, calm, stands, solid, async (c, leave) => (await shoot(c, leave)).raw, notes);
  for (const c of all) see += live(c).length;
  const dirty = plates.wrong ?? (spec.noise.level === undefined && Math.max(0, ...levels) > 60 ? "Pictures and clean plates differ even before the effect starts" : undefined);

  const side = Math.min(refs[0].size.width, refs[0].size.height);
  const px = spec.tolerance.px ?? (spec.tolerance.percentOfPicture !== undefined ? (spec.tolerance.percentOfPicture / 100) * side : Math.max(2, 0.01 * side));
  const rules: Rules = {
    px, ms: spec.tolerance.ms, percent: spec.tolerance.percent * (lossy ? 2 : 1), degrees: spec.tolerance.degrees, seeds, pass: spec.pass, emitter: spec.emitter !== undefined, event,
    when: (t) => (event ? `${f1(Math.abs(t))} ms ${t < 0 ? "before" : "after"} ${event}` : `${f1(t)} ms on the clock of the clip`),
    doubt: plates.doubt,
  };

  const missing: string[] = [];
  const compared = pairs?.map(([r, c]) => comparePair(r, c, rules));
  const runs = compared ? undefined : compareRuns(refs, curs, rules);
  let found = runs?.found ?? new Map<string, Found>();
  const rank = { fail: 3, unknown: 2, pass: 1, skipped: 0 } as const;
  if (compared) {
    // Several matched seeds: each finding is told once, for the run in which it is worst.
    found = new Map();
    for (const p of compared) {
      for (const [id, f] of p.found) {
        const old = found.get(id);
        const worse = !old || rank[f.verdict] > rank[old.verdict] || (f.verdict === old.verdict && Math.abs(f.q?.delta ?? 0) > Math.abs(old.q?.delta ?? 0));
        if (worse) found.set(id, compared.length > 1 && f.verdict !== "pass" ? { ...f, detail: `${p.cur.seed === undefined ? p.cur.label : `Seed ${p.cur.seed}`}: ${f.detail}` } : f);
      }
    }
  }
  if (dirty) {
    // A plate that does not match puts the wrong pixels into every measure.
    found = new Map([["plate", { id: "plate", verdict: "unknown", detail: `${dirty}, so the effect cannot be told from the rest.` } as Found]]);
    missing.push(spec.pass === "region" ? "An alpha pass, or clean plates of the same moments." : "Clean plates with the same camera, light and moment as the pictures, or an alpha pass.");
  }

  const enough = !pairs && refs.length >= 3 && curs.length >= 3;
  const basis: Cause["basis"] = plates.basis ?? (seeds === "yes" || enough ? "measured" : "likely");
  const main = compared?.find((p) => [...p.found.values()].some((f) => f.verdict === "fail")) ?? compared?.[0];
  const causes = explain(new Map(found), rules, basis, main);

  if (!event) missing.push('The moment of the event on both sides ("event"), to judge the start.');
  if (!rules.emitter && see) missing.push('The place of the emitter ("emitter"), to judge direction and distance from it.');
  if (spec.pass === "region") notes.push("Only a region was given, without an alpha pass or clean plates: anything that moves in it counts as effect, so the confidence is low.");
  else if (spec.pass === "difference" && !measured && spec.noise.level === undefined) notes.push(`The noise was not measured: there is no frame before the event. Changes below ${level} of 255 were ignored.`);
  if (lossy) notes.push("The frames are JPEG pictures, which blur the edge of an effect, so area and brightness were compared half as strictly. PNG is exact.");
  if (seeds !== "yes" && pairs) {
    notes.push(`There is one run per side${seeds === "no" ? " with different random numbers" : ""}, so random variation was not measured.`);
    if ([...found.values()].some((f) => /Random pieces/.test(f.detail)) || (seeds === "no" && causes.length)) missing.push("At least 3 runs per side, or runs with the same seed.");
  } else if (runs && !enough) notes.push(`With ${refs.length} reference and ${curs.length} current runs the spread is only roughly known.`);
  const [e, o] = [refs[0].emitter, curs[0].emitter && { x: curs[0].emitter.x * curs[0].scale, y: curs[0].emitter.y * curs[0].scale }];
  if (e && o && Math.hypot(e.x - o.x, e.y - o.y) > px) notes.push(`The emitter itself lies ${f1(Math.hypot(e.x - o.x, e.y - o.y))} px elsewhere on the two sides. The effect was compared around it.`);
  if (curs.some((c) => c.scale !== 1)) notes.push("The pictures differ in size. They were compared as shares of the picture, in px of the reference.");
  if (get(found, "clipped")) missing.push("A wider picture that shows the whole effect.");
  if (compared?.some((p) => p.loose)) notes.push("Where each of its parts lies was not compared: the parts may be random.");
  if (rules.ms !== undefined && ["onset", "duration"].some((id) => get(found, id)?.verdict === "unknown") && Math.max(...all.map(stepOf)) > rules.ms) missing.push(`Frames at most ${f1(rules.ms)} ms apart, to judge a tolerance of ${f1(rules.ms)} ms.`);
  if (get(found, "duration")?.verdict === "unknown" && all.some((c) => spanOf(c)?.open)) missing.push("A clip that runs until the effect is gone.");

  const { evidence, films } = await pictures(ctx, spec, main?.ref ?? refs[0], main?.cur ?? curs[0], main, rules, level, readers);

  const order = ["seen", "plate", "onset", "same-moment", "breaks", "place", "direction", "layout", "spread", "radius", "speed", "ring", "area", "light-part", "dark-part", "brightness", "colour", "duration", "frames", "clipped"];
  const checks: SceneCheck[] = [...found.values()].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map(({ id, verdict, detail, optional, q }) => ({ id, verdict, detail, ...(optional ? { optional } : {}), ...(q ? { q } : {}) }));
  const verdict = verdictOf(checks);
  const right = ["onset", "place", "direction", "radius", "area", "brightness", "colour"].filter((id) => get(found, id)?.verdict === "pass").map((id) => NAMES[id]);
  const list = right.slice(0, 4);
  const fine = list.length ? `${cap(list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0])} fit${list.length > 1 ? "" : "s"}${main?.shift && get(found, "onset")?.verdict !== "pass" ? " once the delay is taken out" : ""}. ` : "";
  const held = checks.find((c) => c.verdict === "unknown" && !c.optional);
  const headline = causes.length ? `${fine}${causes[0].what}` : verdict === "fail" ? `${fine}${checks.find((c) => c.verdict === "fail")!.detail}` : verdict === "pass" ? `The effect fits: ${list.join(", ")}.` : `${fine}${held?.detail ?? "Nothing could be compared."}`;
  const tidy = (v: number) => (Number.isFinite(v) ? round3(v) : null);
  return {
    verdict, headline, checks, causes, missing: [...new Set(missing)], evidence, notes, films,
    data: {
      subject: spec.subject, pass: spec.pass, event, seeds, level, noiseMeasured: spec.pass === "alpha" ? undefined : measured, tolerance: { ...spec.tolerance, px: round3(px) },
      ...(compared ? { pairs: compared.map((p) => ({ reference: p.ref.label, current: p.cur.label, seed: p.cur.seed, shiftMs: round3(p.shift), meetsAgainMs: p.joined })) } : { spread: runs!.table }),
      runs: all.map((c) => {
        const s = spanOf(c);
        return {
          side: c.side, label: c.label, seed: c.seed, eventMs: c.event, size: c.size,
          ...(s ? { start: { after: tidy(s.start.lo), through: tidy(s.start.hi) }, lastSeen: s.to, goneBy: tidy(s.end.hi), durationIsLowerBound: s.open } : { start: null }),
          frames: c.shots.map((x) => (x.lost ? { t: round3(x.t), lost: true } : { t: round3(x.t), active: x.active, ...(x.area ? Object.fromEntries((["area", "core", "level", "glow", "light", "dark", "colour", "r10", "r50", "r90", "cx", "cy", "angle", "arc"] as const).map((k) => [k, round3(x[k])])) : {}), ...(x.area ? { ringThickness: round3(thickness(x)), bounds: x.bounds, clipped: x.clipped, groups: x.pieces } : {}) })),
        };
      }),
    },
  };
}

/**
 * Does the clean plate show the same moment without the effect? What stands still before the event and lies
 * apart from the effect is left out. What lies where the effect begins may be the effect itself.
 */
async function checkPlates(spec: VfxSpec, refs: Clip[], curs: Clip[], calm: (c: Clip, t: number) => boolean, stands: Map<Clip, Uint8Array>, solid: number, again: (c: Clip, leave: Uint8Array) => Promise<Shot[]>, notes: string[]): Promise<{ wrong?: string; doubt: string[]; basis?: Cause["basis"] }> {
  if (spec.pass === "alpha") return { doubt: [] };
  const early = (c: Clip, s: Shot) => calm(c, s.t + (c.event ?? 0));
  const region = spec.pass === "region";
  const before = `${region ? "Something in the region changes" : "Pictures and clean plates differ"} even before the effect starts`;
  const near = (a: Rect, b: Rect, pad: number) => a.x < b.x + b.width + pad && b.x < a.x + a.width + pad && a.y < b.y + b.height + pad && b.y < a.y + a.height + pad;
  const around = (l: Rect[]): Rect | undefined => {
    if (!l.length) return undefined;
    const [x, y] = [Math.min(...l.map((r) => r.x)), Math.min(...l.map((r) => r.y))];
    return { x, y, width: Math.max(...l.map((r) => r.x + r.width)) - x, height: Math.max(...l.map((r) => r.y + r.height)) - y };
  };
  const pad = Math.max(2, 0.01 * Math.min(refs[0].size.width, refs[0].size.height));
  const things = new Map([...stands].map(([c, bits]) => [c, groupsOf({ ...c.size, bits }, { x: 0, y: 0, ...c.size }).filter((g) => g.area >= solid).map((g) => ({ x: g.x * c.scale, y: g.y * c.scale, width: g.width * c.scale, height: g.height * c.scale, area: g.area * c.scale ** 2 }))]));
  // Where an effect begins: its first groups after the event that were not there before.
  const begins = (l: Clip[]) => around(l.flatMap((c) => c.shots.filter((s) => s.active && !early(c, s)).map((s) => s.parts.filter((g) => !things.get(c)?.some((q) => near(g, q, pad)))).find((g) => g.length) ?? []));
  const starts = new Map([...refs, ...curs].map((c) => [c, begins(refs.includes(c) ? curs : refs)]));
  for (const c of [...refs, ...curs]) {
    const whole = c.size.width * c.size.height * c.scale ** 2;
    const rest = c.shots.filter((s) => !s.lost && early(c, s)).map((s) => s.area);
    const list = things.get(c) ?? [];
    const steady = list.reduce((n, g) => n + g.area, 0);
    // The calmest frame counts. Solid groups that change their place cannot be taken out.
    if (rest.length && (Math.min(...rest) > 0.005 * whole || Math.min(...rest) > Math.max(2 * steady, c.least, solid * c.scale ** 2))) return { wrong: before, doubt: [] };
    const zone = starts.get(c);
    const far = list.filter((g) => !zone || !near(g, zone, pad));
    if (far.length) {
      const { width: w, height: h } = c.size;
      const leave = new Uint8Array(w * h);
      const wide = solid > 60 ? 8 : 2;
      stands.get(c)!.forEach((v, i) => {
        const [x, y] = [i % w, Math.floor(i / w)];
        if (v && far.some((g) => near(g, { x: x * c.scale, y: y * c.scale, width: 1, height: 1 }, 0))) for (let q = Math.max(0, y - wide); q <= Math.min(h - 1, y + wide); q++) leave.fill(1, q * w + Math.max(0, x - wide), q * w + Math.min(w, x + wide + 1));
      });
      const shots = await again(c, leave);
      // When nothing else is left, it is all there is: then it may be the effect.
      if (shots.some((s) => s.active)) {
        c.shots = shots;
        c.leave = leave;
        notes.push(`${c.label}: something of ${Math.round(far.reduce((n, g) => n + g.area, 0))} px stands there before the event and is not in the clean plate. It was left out.`);
      } else c.before = true;
    }
    if (far.length < list.length) c.before = true;
  }
  const one = (c: Clip) => region || new Set(c.frames.map((f) => f.plate)).size < c.frames.length;
  const blind = (c: Clip) => !c.shots.some((s) => !s.lost && early(c, s));
  for (const [l, o] of [[refs, curs], [curs, refs]]) {
    const others = o.flatMap(live);
    const zone = around(others.flatMap((s) => s.bounds ?? []));
    if (!zone) continue;
    // Sparks fly far as well, but none of them is much larger than the others.
    const limit = (median(others.map((s) => s.pieces)) as number) >= 3 ? 4 * Math.max(...others.map((s) => s.parts[0].area)) : 0;
    const cover = Math.max(...others.map((s) => s.cover));
    for (const s of l.filter((c) => one(c) || blind(c)).flatMap(live)) {
      if (s.cover > 0.8 && cover < 0.4) return { wrong: "Nearly the whole picture differs from the clean plate", doubt: [] };
      const side = s.parts.filter((g) => !near(g, zone, 0.25 * Math.max(zone.width, zone.height)) && g.area > Math.max(limit, solid));
      if (side.length && s.parts.some((g) => near(g, zone, 0))) return { wrong: region ? "Something far from the effect moves in the region" : "The pictures differ from the clean plate far from the effect as well", doubt: [] };
    }
  }
  const all = [...refs, ...curs];
  if (region) return { doubt: ["Something else moved through the region."], basis: "possible" };
  if (all.some(blind)) return { doubt: ["The clean plates do not match: no frame before the event shows that they do."], basis: "possible" };
  if (all.some((c) => c.before)) return { doubt: ["Something stands there that is not in the clean plate."], basis: "possible" };
  return all.some(one) ? { doubt: ["Something else changed: one clean plate serves several frames."], basis: "likely" } : { doubt: [] };
}

const get = (m: Map<string, Found>, id: string) => m.get(id);

/** Transparent pictures on a middle grey: light sparks and dark smoke both show. */
function onGrey(r: Raster): Raster {
  if (!r.transparent) return r;
  const data = new Uint8Array(r.data.length);
  for (let p = 0; p < data.length; p += 4) {
    const a = r.data[p + 3] / 255;
    for (let q = 0; q < 3; q++) data[p + q] = Math.round(r.data[p + q] * a + 96 * (1 - a));
    data[p + 3] = 255;
  }
  return { width: r.width, height: r.height, data, transparent: false };
}

async function pictures(ctx: CheckContext, spec: VfxSpec, ref: Clip, cur: Clip, pair: Pair | undefined, rules: Rules, level: number, readers: Map<Clip, ReturnType<typeof reader>>): Promise<{ evidence: string[]; films: Film[] }> {
  const evidence: string[] = [];
  const curve = (c: Clip, fn: (s: Shot) => number, quiet: number | null) => c.shots.map((s) => ({ t: s.t, value: s.lost ? null : s.active ? fn(s) : quiet }));
  const [a, b] = [spanOf(ref), spanOf(cur)];
  const marks = [...(rules.event ? [{ t: 0, label: rules.event }] : []), ...(a ? [{ t: a.from, label: "reference starts" }] : []), ...(b ? [{ t: b.from, label: "now starts" }] : [])];
  evidence.push(await saveEvidence(ctx.outDir, "scene-vfx-area", await curvePicture({ title: "Area of the effect over time", unit: "px", reference: curve(ref, (s) => s.area, 0), current: curve(cur, (s) => s.area, 0), marks })));
  if (a || b) evidence.push(await saveEvidence(ctx.outDir, "scene-vfx-reach", await curvePicture({ title: rules.emitter ? "Reach from the emitter over time" : "Reach from its own middle over time", unit: "px", reference: curve(ref, (s) => s.r90, null), current: curve(cur, (s) => s.r90, null), marks })));

  const near = (c: Clip, t: number) => c.shots.reduce((m, s, i) => (Math.abs(s.t - t) < Math.abs(c.shots[m].t - t) ? i : m), 0);
  const film: Film = { title: "The same moment, side by side", frames: [] };
  const times = [a && a.from - a.step, a?.from, b?.from, pair?.worst, a && [...ref.shots].sort((x, y) => y.area - x.area)[0].t, a?.to].filter((t): t is number => t !== undefined).sort((x, y) => x - y);
  const done = new Set<string>();
  for (const t of times) {
    const [i, j] = [near(ref, t), near(cur, t)];
    if (done.has(`${i}-${j}`)) continue;
    done.add(`${i}-${j}`);
    const one = async (c: Clip, k: number, name: string) => {
      const file = Math.abs(c.shots[k].t - t) <= stepOf(c) ? c.frames[k].show : undefined;
      return { label: `${name}, ${rules.when(c.shots[k].t)}`, ...(file ? { raster: onGrey(await loadRaster(ctx, file, c.label)) } : {}) };
    };
    const id = await saveEvidence(ctx.outDir, `scene-vfx-moment-${film.frames.length + 1}`, await pairPicture(await one(ref, i, "Reference"), await one(cur, j, "Now")));
    if (t === (pair?.worst ?? b?.from)) film.start = film.frames.length;
    film.frames.push({ label: rules.when(t), evidence: id });
  }
  if (film.start !== undefined) evidence.push(film.frames[film.start].evidence);

  // The outlines at the worst moment, at the same age.
  const t = pair?.worst;
  if (t !== undefined && ref.size.width === cur.size.width && ref.size.height === cur.size.height) {
    const [i, j] = [near(ref, t - pair!.shift), near(cur, t)];
    const masks: Mask[] = [];
    for (const [c, k] of [[ref, i], [cur, j]] as const) {
      if (!c.frames[k].main) break;
      const { raster, plate } = await readers.get(c)!.frame(c.frames[k]);
      masks.push(measureFrame(raster, plate, { region: wholeRect(c.region, c.size, c.label), level, emitter: c.emitter, leave: c.leave }).mask);
    }
    if (masks.length === 2) evidence.push(await saveEvidence(ctx.outDir, "scene-vfx-overlay", await maskOverlay(masks[0], masks[1], { x: 0, y: 0, ...ref.size }, pair!.shift ? `The effect at the same age (shifted by ${f1(pair!.shift)} ms)` : `The effect ${rules.when(t)}`)));
  }
  return { evidence, films: film.frames.length ? [film] : [] };
}
