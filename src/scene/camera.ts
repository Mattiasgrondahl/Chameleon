// The camera inspector: does the camera move like the reference, and if not, was it zoomed, turned, moved
// or late, or did only the subject move?
//
// Places are compared in percent of the active picture's width, from its middle. The raw comparison comes
// first and stays in the checks. Explanations are fitted on points that stand still in the world, never on
// the subject: a subject moved to hide a wrong camera would otherwise look right.
import { z } from "zod";
import { InputError } from "../capture.js";
import { saveEvidence } from "../checks/evidence.js";
import type { CheckContext } from "../checks/page.js";
import { round2 } from "../checks/verdict.js";
import { curvePicture, finite, idSchema, loadRaster, median, pairPicture, quantile, quantity, round3, signed, svgPicture, svgText, verdictOf, type Cause, type Film, type SceneCheck, type SceneOutcome } from "./common.js";
import { angleBetween, cutBetween, focalPx, loadExport, placeAt, project, rotate, sideSchema, trackOf, type CameraTrack, type LoadedExport, type Quat, type Track, type Vec3 } from "./export.js";

export const cameraSchema = z
  .object({
    version: z.literal(1),
    op: z.literal("camera"),
    reference: sideSchema,
    current: sideSchema,
    /** The moving subject: one track, or two opposite corners of its box (then its size counts too). */
    subject: z.union([idSchema, z.object({ topLeft: idSchema, bottomRight: idSchema }).strict()]).optional(),
    /** Points that stand still in the world. Best: some near, some far. */
    fixed: z.array(idSchema).max(12).refine((l) => new Set(l).size === l.length, "a point is named twice").default([]),
    /** Two fixed points on a line that shows whether the picture is level. */
    horizon: z.tuple([idSchema, idSchema]).refine(([a, b]) => a !== b, "name two different points").optional(),
    /** One point given twice, in the picture and in the world: it shows whether the camera data can be right. */
    verify: z.array(z.object({ image: idSchema, world: idSchema }).strict()).max(12).default([]),
    /** Percent of the picture's width. */
    tolerance: finite.positive().max(20).default(1),
    toleranceDegrees: finite.positive().max(45).default(0.5),
    /** How far the camera may stand off, in scene units. Default: what shifts the picture by `tolerance`. */
    toleranceUnits: finite.positive().optional(),
    /** Places are never read out of a longer gap between two samples. */
    maxGapMs: finite.positive().max(10_000).default(250),
    /** The length of the moving average that shake is measured against. */
    smoothingMs: finite.min(20).max(5000).default(200),
    /** An event both exports have. It says how the two clocks belong together. */
    align: z.object({ event: idSchema }).strict().optional(),
  })
  .strict()
  .refine((s) => !subjectIds(s.subject).some((id) => s.fixed.includes(id) || s.horizon?.includes(id)), "the subject cannot be a fixed point as well");
export type CameraSpec = z.infer<typeof cameraSchema>;

function subjectIds(s: string | { topLeft: string; bottomRight: string } | undefined): string[] {
  return s === undefined ? [] : typeof s === "string" ? [s] : [s.topLeft, s.bottomRight];
}

type Vec = readonly number[];
/** Percent of the active picture's width from its middle: right and down are positive. */
type P = [number, number];
type CamSample = CameraTrack["samples"][number];
interface Spot { at?: P; state?: string; error: number; /** Between a sample inside the picture and one outside. */ crossing?: boolean }
interface Path { id: string; times: number[]; half: P; at: (t: number) => Spot; world?: (t: number) => number[] | undefined }
/** For the place, the turn (degrees) and the lens (see lensGap) of a camera. */
type Three = [place: number, turn: number, lens: number];
interface Side { e: LoadedExport; name: "reference" | "current"; gap: number; half: P; cam: (t: number) => CamSample | undefined; /** How far `cam` may be off between two samples. */ slack: (t: number) => Three }
interface Row { t: number; a: P; b: P; off: number; error: number }
interface Compared { rows: Row[]; asked: number; lost: number; blind: number; strayed: { t: number; now: boolean }[]; first?: Row; worst?: Row; end?: Row; verdict: "pass" | "fail" | "unknown" }

const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const size = (p: Vec) => Math.hypot(...p);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ms = (t: number) => `${round2(t)} ms`;
const tooLate = (n: number) => `${Math.abs(Math.round(n))} ms too ${n > 0 ? "late" : "early"}`;
const pct = (n: number) => `${round2(Math.abs(n))}%`;
const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
const inside = (p: P, half: P, margin: number) => Math.abs(p[0]) <= half[0] + margin && Math.abs(p[1]) <= half[1] + margin;
const where = (d: P): string => {
  const out = [Math.abs(d[0]) >= 0.05 ? `${pct(d[0])} ${d[0] > 0 ? "right" : "left"}` : "", Math.abs(d[1]) >= 0.05 ? `${pct(d[1])} ${d[1] > 0 ? "down" : "up"}` : ""].filter(Boolean);
  return out.join(" and ") || "0%";
};
/** One noisy moment must not decide which explanation holds, so the highest 5% are left out. */
const most = (list: number[]) => quantile(list, 0.95) ?? Infinity;
const thin = <T>(list: T[], n: number): T[] => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]));
const uniq = (list: number[]) => [...new Set(list)].sort((a, b) => a - b);
/** The first entry at or after `t`. */
function upTo(list: readonly { t: number }[], t: number): number {
  let [lo, hi] = [0, list.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
const less = (a: Vec, b: Vec) => a.map((v, i) => v - b[i]);
const steps = (times: number[]) => times.slice(1).map((t, i) => t - times[i]);

// ---- One side as paths in the picture --------------------------------------------------------------

function slerp(a: Quat, b: Quat, k: number): Quat {
  let dot = a.reduce((n, v, i) => n + v * b[i], 0);
  const s = dot < 0 ? -1 : 1; // q and -q are one orientation: take the short way
  dot = Math.min(1, Math.abs(dot));
  const w = Math.acos(dot);
  const [p, q] = w < 1e-4 ? [1 - k, k] : [Math.sin((1 - k) * w) / Math.sin(w), Math.sin(k * w) / Math.sin(w)];
  const r = a.map((v, i) => v * p + b[i] * s * q);
  return r.map((v) => v / size(r)) as Quat;
}

const active = ({ picture: p }: LoadedExport) => p!.active ?? { x: 0, y: 0, width: p!.width, height: p!.height };

function makeSide(e: LoadedExport, name: Side["name"], gap: number): Side {
  if (!e.picture) throw new InputError(`The ${name} export needs "picture" with its width and height: a place in px says nothing without it.`);
  const act = active(e);
  const list = e.camera?.samples ?? [];
  const between = (a: CamSample | undefined, b: CamSample | undefined, t: number): CamSample | undefined => {
    if (!a || !b || b.t - a.t > gap || cutBetween(e.cuts, a.t, b.t)) return undefined;
    const k = (t - a.t) / (b.t - a.t);
    const mix = (x: number, y: number) => x + (y - x) * k;
    return { t, position: a.position.map((v, j) => mix(v, b.position[j])) as Vec3, rotation: slerp(a.rotation, b.rotation, k), ...(a.fov !== undefined && b.fov !== undefined ? { fov: mix(a.fov, b.fov) } : {}), ...(a.unitsHigh !== undefined && b.unitsHigh !== undefined ? { unitsHigh: mix(a.unitsHigh, b.unitsHigh) } : {}) };
  };
  // Every world track asks for the same moments.
  const known = new Map<number, CamSample | undefined>();
  const cam = (t: number) => {
    if (!known.has(t)) { const i = upTo(list, t); known.set(t, list[i]?.t === t ? list[i] : between(list[i - 1], list[i], t)); }
    return known.get(t);
  };
  // How far each sample lies off the line through its neighbours. Between two samples an even bend is off by
  // a quarter of that; half is allowed.
  const bend = list.map((s, i): Three => {
    const m = between(list[i - 1], list[i + 1], s.t);
    return m ? [size(less(m.position, s.position)), angleBetween(m.rotation, s.rotation), lensGap(m, s)] : [0, 0, 0];
  });
  const slack = (t: number): Three => { const i = upTo(list, t); return [0, 1, 2].map((k) => (list[i]?.t === t ? 0 : Math.max(bend[i - 1]?.[k] ?? 0, bend[i]?.[k] ?? 0) / 2)) as Three; };
  return { e, name, gap, cam, slack, half: [50, (act.height / act.width / e.picture.pixelAspect) * 50] };
}

/** Degrees between two angles of view; for orthographic cameras, percent between two heights. */
const lensGap = (a: { fov?: number; unitsHigh?: number }, b: { fov?: number; unitsHigh?: number }): number => (a.fov !== undefined && b.fov !== undefined ? Math.abs(a.fov - b.fov) : a.unitsHigh && b.unitsHigh ? Math.abs(Math.log(a.unitsHigh / b.unitsHigh)) * 100 : 0);

/** Picture px as percent of the active width, measured in equal lengths across and down. */
function norm({ e }: Side, x: number, y: number): P {
  const a = active(e);
  return [((x - a.x - a.width / 2) / a.width) * 100, ((y - a.y - a.height / 2) / a.width / e.picture!.pixelAspect) * 100];
}

/** A track as a path in the picture. A world track goes through the camera of its side. */
function pathOf(s: Side, t: Track, still: boolean): Path | undefined {
  const base = { id: t.id, half: s.half };
  const samples = t.samples.map((x) => (x.state === "lost" ? { ...x, at: null } : x));
  if (t.space === "image") {
    const perPx = 100 / active(s.e).width;
    return {
      ...base,
      times: samples.map((x) => x.t),
      at: (time) => {
        const i = upTo(samples, time);
        const b = samples[i] as Track["samples"][number] | undefined;
        const a = b?.t === time ? b : samples[i - 1];
        if (!a || !b) return { error: 0 };
        const out: Spot = { state: a.state === b.state ? a.state : undefined, error: Math.max(a.error ?? 0, b.error ?? 0) * perPx };
        if (a !== b && (b.t - a.t > s.gap || cutBetween(s.e.cuts, a.t, b.t))) return out;
        const k = a === b ? 0 : (time - a.t) / (b.t - a.t);
        if (a.at && b.at) out.at = norm(s, a.at[0] + (b.at[0] - a.at[0]) * k, a.at[1] + (b.at[1] - a.at[1]) * k);
        else out.crossing = [a, b].some((x) => x.at) && [a, b].some((x) => x.state === "outside");
        return out;
      },
    };
  }
  if (!s.e.camera) return undefined;
  // A fixed point given once stands there all the time: that is what "fixed" says.
  const home = still ? samples.find((x) => x.at)?.at : undefined;
  const world = (time: number) => home ?? placeAt(samples, time, s.gap, s.e.cuts);
  const camTimes = s.e.camera.samples.map((x) => x.t);
  const [t0, t1] = [samples[0].t, samples[samples.length - 1].t];
  return {
    ...base,
    world,
    times: still ? camTimes : uniq([...samples.map((x) => x.t), ...camTimes.filter((x) => x >= t0 && x <= t1)]),
    at: (time) => {
      const [c, w] = [s.cam(time), world(time)];
      const p = c && w ? project(s.e, c, w as Vec3) : undefined;
      return !p ? { error: 0 } : p.state === "behind" ? { state: "outside", error: 0 } : { at: norm(s, p.x, p.y), state: p.state, error: 0 };
    },
  };
}

// ---- Raw comparison ----------------------------------------------------------------------------------

/** At the reference's own times, `shift` ms later in the current side. Nothing is lined up. */
function compare(ref: Path, cur: Path, shift: number, tol: number, gap: number): Compared {
  const out: Compared = { rows: [], asked: 0, lost: 0, blind: 0, strayed: [], verdict: "unknown" };
  // Two clips at other frame rates end within one frame of each other: that is not a missing observation.
  const edge = Math.min(gap, median(steps(cur.times)) ?? 0);
  const [c0, c1] = [cur.times[0], cur.times[cur.times.length - 1]];
  let away = 0;
  for (const t of ref.times) {
    const [a, b] = [ref.at(t), cur.at(t + shift)];
    const [seenA, seenB] = [a.at && inside(a.at, ref.half, -tol), b.at && inside(b.at, cur.half, -tol)];
    if (!a.at && a.state !== "outside") {
      out.blind++;
      continue;
    }
    const late = t + shift;
    if (!b.at && b.state !== "outside" && ((late < c0 && c0 - late <= edge) || (late > c1 && late - c1 <= edge))) continue;
    // Neither is a point that crosses the edge between two samples, as it does in the reference.
    if (b.crossing && (!a.at || !inside(a.at, ref.half, -10))) continue;
    out.asked++;
    out.end = undefined;
    if (!a.at) {
      if (seenB) out.strayed.push({ t, now: true });
      else if (b.at || b.state === "outside") away++;
      else out.lost++;
    } else if (!b.at) {
      if (b.state === "outside" && seenA) out.strayed.push({ t, now: false });
      else if (b.state === "outside" && !inside(a.at, ref.half, 0)) away++;
      else out.lost++;
    } else if (!inside(a.at, ref.half, 10) && !inside(b.at, cur.half, 10)) away++;
    else out.rows.push((out.end = { t, a: a.at, b: b.at, off: size(sub(b.at, a.at)), error: a.error + b.error }));
  }
  const { rows } = out;
  out.first = rows.find((r) => r.off > tol + r.error);
  out.worst = rows.reduce<Row | undefined>((m, r) => (!m || r.off > m.off ? r : m), undefined);
  out.verdict = out.first || out.strayed.length ? "fail" : out.lost || !(rows.length + away) || rows.some((r) => r.off > tol) ? "unknown" : "pass";
  return out;
}

/** The path without its quick part: the mean of nine places around `t`, equally far on both sides. */
function smooth(at: (t: number) => Vec | undefined, t: number, window: number): P | undefined {
  let [x, y] = [0, 0];
  for (let i = -4; i <= 4; i++) {
    const p = at(t + (i * window) / 8);
    if (!p) return undefined;
    x += p[0] / 9;
    y += p[1] / 9;
  }
  return [x, y];
}

/** The times of the side with fewer samples, on the reference's clock. What only the other can show is no difference. */
const coarser = (ref: Path, cur: Path, shift: number): number[] => ((median(steps(cur.times)) ?? 0) > (median(steps(ref.times)) ?? 0) ? cur.times.map((t) => t - shift) : ref.times);

/** How strong the quick part of a path is at most moments (corners are rare), and whether it goes to and fro. */
function shakeOf(p: Path, times: number[], shift: number, window: number, gap: number, cuts: number[]): { high: number; quick: boolean } | undefined {
  if ((median(steps(times)) ?? Infinity) > window / 2) return undefined;
  const samples = times.map((t) => ({ t: t + shift, at: p.at(t + shift).at ?? null }));
  const at = (t: number) => placeAt(samples, t, gap, cuts);
  const some = thin(samples, 600);
  const list = some.flatMap((s) => { const mid = s.at && smooth(at, s.t, window); return mid ? [sub(s.at!, mid)] : []; });
  if (list.length < 5) return undefined;
  // A path that bends stays on one side of its average for long. A shake crosses it about once per window.
  const high = quantile(list.map(size), 0.68)!;
  const clear = list.filter((v) => size(v) >= high / 2);
  const flips = clear.slice(1).filter((v, i) => v[0] * clear[i][0] + v[1] * clear[i][1] < 0).length;
  return { high, quick: flips >= Math.max(3, (0.75 * clear.length * median(steps(some.map((s) => s.t)))!) / window) };
}
/** So far apart two even shakes are by chance only once in a hundred clips of `n` moments. */
const byChance = (a: number, b: number, n: number) => Math.hypot(a, b) * Math.sqrt(-Math.log(100 * n) / Math.log(0.32));

/**
 * How far a place scatters because of how it was followed. Away from the line through its neighbours, and that
 * once more: an even speed and an even change of speed leave nothing. Scatter alone grows by sqrt(70) / 4.
 */
function scatter(paths: { t: number; d: P }[][]): number {
  const once = (l: { t: number; d: P }[]) => l.slice(2).map((c, i) => { const [a, b] = [l[i], l[i + 1]]; const k = (b.t - a.t) / (c.t - a.t); return { t: b.t, d: [0, 1].map((j) => b.d[j] - a.d[j] - (c.d[j] - a.d[j]) * k) as P }; });
  return (median(paths.flatMap((l) => once(once(l)).flatMap((x) => x.d.map(Math.abs)))) ?? 0) / 0.6745 / (Math.sqrt(70) / 4);
}

// ---- Explanations on fixed points ------------------------------------------------------------------

interface Moment { t: number; pairs: { id: string; a: P; b: P }[] }
/** Turned so that the middle lands at (x, y), rolled, then enlarged by e^zoom. */
type Params = [zoom: number, roll: number, x: number, y: number];

/** What a camera that stands still can do to a picture point. `f`: focal length in percent of the width; Infinity: a plain shift. */
function moving([zoom, roll, a, b]: Params, f: number): (p: P) => P {
  const [c, s, k] = [Math.cos(roll), Math.sin(roll), Math.exp(zoom)];
  const last = (x: number, y: number): P => [k * (x * c - y * s), k * (x * s + y * c)];
  if (f === Infinity) return ([x, y]) => last(x + a, y + b);
  const [ya, pi] = [Math.atan(a / f), Math.atan(b / f)];
  const [cy, sy, cp, sp] = [Math.cos(ya), Math.sin(ya), Math.cos(pi), Math.sin(pi)];
  return ([x, y]) => {
    const z1 = f * cy - x * sy;
    const z2 = z1 * cp - y * sp;
    return last((f * (x * cy + f * sy)) / z2, (f * (y * cp + z1 * sp)) / z2);
  };
}

/** Least squares by Gauss-Newton with only the `free` parameters. */
function fit(free: number[], f: number, pairs: Moment["pairs"]): { q: Params; rest: number } {
  const q: Params = [0, 0, 0, 0];
  const miss = (p: Params) => { const go = moving(p, f); return pairs.flatMap((r) => sub(r.b, go(r.a))); };
  for (let round = 0; round < 8; round++) {
    const r = miss(q);
    const J = free.map((i) => {
      const h = i < 2 ? 1e-5 : 1e-3;
      const p = [...q] as Params;
      p[i] += h;
      return miss(p).map((v, j) => (r[j] - v) / h);
    });
    const A = J.map((a) => [...J.map((b) => a.reduce((n, v, j) => n + v * b[j], 0)), a.reduce((n, v, j) => n + v * r[j], 0)]);
    let step = 0;
    for (let i = 0; i < A.length; i++) {
      if (Math.abs(A[i][i]) < 1e-9) A[i] = A[i].map((_, j) => (j === i ? 1 : 0));
      for (let k = 0; k < A.length; k++) if (k !== i) for (let j = A.length, m = A[k][i] / A[i][i]; j >= i; j--) A[k][j] -= m * A[i][j];
    }
    free.forEach((i, k) => {
      const d = Math.max(-1e3, Math.min(1e3, A[k][A.length] / A[k][k]));
      q[i] += i === 0 ? Math.max(-1, Math.min(1, d)) : d;
      step = Math.max(step, Math.abs(d));
    });
    if (step < 1e-7) break;
  }
  const r = miss(q);
  return { q, rest: pairs.reduce((n, _, i) => Math.max(n, Math.hypot(r[2 * i], r[2 * i + 1])), 0) };
}

/** What each explanation may change of the Params. The others are "none" and "moved". */
const FREE: Record<string, number[]> = { zoom: [0], roll: [1], turn: [2, 3], "zoom+turn": [0, 2, 3], "roll+turn": [1, 2, 3], "zoom+roll": [0, 1], "zoom+roll+turn": [0, 1, 2, 3] };
type Kind = string;
interface Found { kind: Kind; /** Enough points to rule out a turn, a roll and a zoom at once. */ sure?: boolean; f: number; q: Params[]; moments: Moment[]; /** Others that fit as well. */ also: Kind[]; closer?: boolean; sideways?: boolean; constant: boolean }

/** Moments with two points far enough apart to tell one change from another. */
const telling = (all: Moment[]) => all.filter((m) => m.pairs.length > 1 && m.pairs.some((p) => size(sub(p.a, m.pairs[0].a)) > 3));
const widest = (m: Moment) => m.pairs.reduce((n, p) => Math.max(n, size(sub(p.b, p.a))), 0);

/** The simplest explanation that puts every fixed point where it is now, at every moment. */
function explainPoints(all: Moment[], floor: number, lens: number | undefined): Found | undefined {
  const moments = telling(all);
  if (!moments.length) return undefined;
  const base = { moments, f: Infinity, q: moments.map((): Params => [0, 0, 0, 0]), also: [], constant: true };
  if (most(moments.map(widest)) <= floor) return { ...base, kind: "none" };
  const tryKind = (kind: Kind): Found | undefined => {
    const at = (f: number, on = moments) => {
      const r = on.map((m) => fit(FREE[kind], f, m.pairs));
      return { f, q: r.map((x) => x.q), rest: most(r.map((x) => x.rest)) };
    };
    // How wide the lens is decides how unevenly a turn shifts the picture. Unknown, it is searched: 7 to 110 degrees.
    const few = thin(moments, 24);
    const fixedLens = !FREE[kind].includes(2);
    let wide = lens ?? Infinity;
    if (!lens && !fixedLens) {
      wide = [800, 400, 200, 120, 80, 60, 46, 35].map((f) => at(f, few)).reduce((m, x) => (x.rest < m.rest ? x : m)).f;
      for (let k = 1.2; k > 1.01; k = Math.sqrt(k)) wide = [wide / k, wide, wide * k].map((f) => at(f, few)).reduce((m, x) => (x.rest < m.rest ? x : m)).f;
    }
    const pick = (on?: Moment[]) => (fixedLens ? [Infinity] : [Infinity, wide]).map((f) => at(f, on)).reduce((m, x) => (m.rest > floor && x.rest < m.rest ? x : m));
    if (!(pick(few).rest <= 3 * floor)) return undefined;
    const best = pick();
    const band = [0, 1, 2, 3].map((i) => { const v = best.q.map((q) => q[i]); return { mid: median(v)!, wide: quantile(v, 0.97)! - quantile(v, 0.03)! }; });
    // A zoom enlarges the scatter of the reference as well.
    if (!(best.rest <= floor * Math.sqrt((1 + Math.exp(2 * band[0].mid)) / 2))) return undefined;
    const constant = band.every((b, i) => b.wide <= (i < 2 ? floor / 10 : floor * 2));
    // One steady error is told by its middle value, not by the noise of a single moment.
    return { ...base, kind, f: best.f, q: constant ? best.q.map(() => band.map((b) => b.mid) as Params) : best.q, constant };
  };
  const simple = ["zoom", "roll", "turn"].flatMap((k) => tryKind(k) ?? []);
  if (simple.length) return { ...simple[0], also: simple.slice(1).map((s) => s.kind) };
  // A camera that moves shifts near points more than far ones: each along the line to the middle when it
  // comes closer, all in one direction when it goes sideways.
  let [radial, parallel, nearer] = [0, 0, 0];
  for (const m of moments) {
    const d = m.pairs.map((p) => sub(p.b, p.a));
    const big = d.reduce((x, y) => (size(y) > size(x) ? y : x));
    const line = (v: P, along: P) => ({ on: (v[0] * along[0] + v[1] * along[1]) / (size(along) || 1), across: Math.abs(v[0] * along[1] - v[1] * along[0]) / (size(along) || 1) });
    const out = m.pairs.map((p, i) => (size(p.a) < 2 ? { on: 0, across: size(d[i]) } : line(d[i], p.a)));
    const same = d.map((v) => line(v, big));
    const fits = (l: typeof out) => l.every((x) => x.across <= floor * 1.5) && (l.every((x) => x.on >= -floor) || l.every((x) => x.on <= floor));
    if (fits(out)) radial++;
    if (fits(same)) parallel++;
    nearer += Math.sign(out.reduce((n, x) => n + x.on, 0)) * (size(big) > floor ? 1 : 0);
  }
  const many = moments.every((m) => m.pairs.length > 2);
  const combos = ["zoom+turn", "roll+turn", "zoom+roll", ...(many ? ["zoom+roll+turn"] : [])].flatMap((k) => tryKind(k) ?? []);
  const enough = 0.95 * moments.length;
  if (radial >= enough || parallel >= enough) return { ...base, kind: "moved", sure: true, also: combos.map((c) => c.kind), sideways: parallel >= enough, ...(radial >= enough ? { closer: nearer > 0 } : {}), constant: false };
  if (combos.length) {
    // A part that shifts no point by more than places scatter is none, nor is a zoom that rounds to 1 times.
    const [{ q }, far] = [combos[0], Math.max(...moments.flatMap((m) => m.pairs.map((p) => size(p.a))))];
    const by = [0, 1].map((i) => most(q.map((v) => Math.abs(Math.exp(v[i]) - 1))) * far).concat(most(q.map((v) => size(v.slice(2)))));
    const real = ["zoom", "roll", "turn"].filter((_, i) => by[i] > (i ? floor : Math.max(floor, far / 200))).join("+");
    return { ...combos[0], kind: real || combos[0].kind, also: combos.slice(1).map((c) => c.kind) };
  }
  return { ...base, kind: "moved", sure: many, constant: false };
}

// ---- Delay --------------------------------------------------------------------------------------------

interface Channel { /** Places of the reference, at most 160. */ at: { t: number; ref: number[] }[]; step: number; cur: (t: number) => Vec | undefined; /** Differences are measured in tolerances. */ tol: number; picture: boolean }
interface Delay { ms: number; error: number; others: number[]; /** What is left at the right time, in tolerances. */ rest: number }

const channel = (times: number[], ref: (t: number) => Vec | undefined, cur: Channel["cur"], tol: number, picture = false): Channel => ({ at: thin(times, 160).flatMap((t) => { const v = ref(t); return v ? [{ t, ref: [...v] }] : []; }), step: median(steps(times)) ?? 0, cur, tol, picture });

const moves = (c: Channel) => c.at.some((x) => size(less(x.ref, c.at[0].ref)) > c.tol);

/** The one shift in time that makes the paths fit, or nothing when no shift does so clearly. */
function findDelay(channels: Channel[], floor: number, prefer?: number): Delay | undefined {
  const list = channels.filter((c) => c.at.length >= 4);
  // What stands still in the reference has no time to be late at.
  if (!list.some(moves)) return undefined;
  const [t0, t1] = [Math.min(...list.map((c) => c.at[0].t)), Math.max(...list.map((c) => c.at[c.at.length - 1].t))];
  const base = Math.min(...list.map((c) => c.step));
  const range = Math.min(5000, (t1 - t0) / 2);
  const step = Math.max(base / 2, range / 200);
  if (!(step > 0)) return undefined;
  // All show one movement: together they need no more places than three would alone.
  const few = list.map((c) => thin(c.at, Math.max(12, Math.ceil(480 / list.length))));
  /** What is left at a shift, as it is and with the one zoom that fits best: a steady zoom must not hide a delay. */
  const score = (shift: number): [rms: number, zoomed: number, zoom: number] => {
    let [n, rest, pic, ab, aa] = [0, 0, 0, 0, 0];
    for (const [i, c] of list.entries()) {
      let seen = 0;
      for (const x of few[i]) {
        const b = c.cur(x.t + shift);
        if (!b) continue;
        seen++;
        for (let k = 0; k < b.length; k++) {
          const d = ((b[k] - x.ref[k]) / c.tol) ** 2;
          if (c.picture) [pic, ab, aa] = [pic + d, ab + (x.ref[k] * b[k]) / c.tol ** 2, aa + (x.ref[k] / c.tol) ** 2];
          else rest += d;
        }
      }
      if (seen < few[i].length / 2) return [Infinity, Infinity, 1];
      n += seen;
    }
    const zoom = aa ? ab / aa : 1;
    return [Math.sqrt((rest + pic) / n), Math.sqrt(Math.max(0, rest + pic - aa * (zoom - 1) ** 2) / n), zoom];
  };
  const left = (shift: number, scaled: boolean) => {
    const zoom = scaled ? score(shift)[2] : 1;
    return most(list.flatMap((c) => c.at.flatMap((x) => { const b = c.cur(x.t + shift); return b ? [size(b.map((v, i) => v - (c.picture ? zoom : 1) * x.ref[i])) / c.tol] : []; })));
  };
  const n = Math.floor(range / step);
  const sums = Array.from({ length: 2 * n + 1 }, (_, i) => score((i - n) * step));
  for (const scaled of list.some((c) => c.picture) ? [false, true] : [false]) {
    const now = left(0, scaled);
    if (!(now > 0.5)) continue;
    const ok = (rest: number) => rest <= Math.max(floor, Math.min(0.5, now / 5)) && now >= 3 * rest;
    const rms = (shift: number) => score(shift)[scaled ? 1 : 0];
    const grid = sums.map((s, i) => ({ at: (i - n) * step, rms: s[scaled ? 1 : 0] }));
    const lows = grid.filter((g, i) => g.rms <= (grid[i - 1]?.rms ?? Infinity) && g.rms <= (grid[i + 1]?.rms ?? Infinity) && Number.isFinite(g.rms));
    const fine = lows.sort((a, b) => a.rms - b.rms).slice(0, 6).map((g) => {
      let [at, best] = [g.at, g.rms];
      for (let h = step / 2; h > 0.05; ) {
        const next = [at - h, at + h].map((x) => ({ x, rms: rms(x) })).sort((a, b) => a.rms - b.rms)[0];
        if (next.rms < best) [at, best] = [next.x, next.rms];
        else h /= 2;
      }
      return { at, rest: left(at, scaled) };
    }).filter((x) => ok(x.rest) && Math.abs(x.at) >= 1);
    const agreed = prefer !== undefined && Math.abs(prefer) >= 1 ? [{ at: prefer, rest: left(prefer, scaled) }].find((x) => ok(x.rest)) : undefined;
    const main = agreed ?? fine.sort((a, b) => Math.abs(a.at) - Math.abs(b.at))[0];
    if (main) return { ms: main.at, rest: main.rest, error: agreed ? 0 : round2(base / 2), others: agreed ? [] : uniq(fine.map((x) => Math.round(x.at))).filter((x) => Math.abs(x - main.at) > 2 * step) };
  }
  return undefined;
}

// ---- Cuts ----------------------------------------------------------------------------------------------

/** A cut lies between the last picture before it and the first one after it, so clips of other frame rates can agree. */
function compareCuts(ref: Side, cur: Side, shift: number): { late: { ref: number; cur: number }[]; missing: number[]; extra: number[]; n: number } {
  const spans = ({ e }: Side, by: number) => {
    const times = uniq([...e.tracks.flatMap((t) => t.samples.map((s) => s.t)), ...(e.camera?.samples ?? []).map((s) => s.t), ...e.frames.map((f) => f.t)]);
    return uniq(e.cuts).map((c) => ({ at: c - by, from: (times.filter((t) => t < c - 1e-6).pop() ?? c - 1) - by }));
  };
  const [a, b] = [spans(ref, 0), spans(cur, shift)];
  const meet = (x: (typeof a)[number], y: (typeof a)[number]) => Math.min(x.at, y.at) - Math.max(x.from, y.from) > 1e-6;
  const paired = a.length === b.length;
  const late = paired ? a.flatMap((x, i) => (meet(x, b[i]) ? [] : [{ ref: x.at, cur: b[i].at }])) : [];
  const missing = paired ? [] : a.filter((x) => !b.some((y) => meet(x, y))).map((x) => x.at);
  const extra = paired ? [] : b.filter((y) => !a.some((x) => meet(x, y))).map((y) => y.at);
  return { late, missing, extra, n: late.length + missing.length + extra.length };
}

// ---- Camera data ---------------------------------------------------------------------------------------

/** The orientation as if every camera looked along -Z, so exports with either habit compare. */
const facing = ({ e }: Side, [x, y, z, w]: Quat): Quat => (e.camera!.looksAlong === "-Z" ? [x, y, z, w] : [-z, w, x, -y]);
/** Focal length in widths of the whole picture; for an orthographic camera, widths per scene unit. */
const lensWidths = ({ e }: Side, s: CamSample): number => (e.camera!.projection === "perspective" ? focalPx(s.fov!, e.camera!.fovAxis, e.picture!) : e.picture!.height / s.unitsHigh!) / (e.picture!.width * e.picture!.pixelAspect);
/** The angle of view along `axis`. Never mm: that would need the size of a sensor. */
function angleAlong({ e }: Side, fov: number, axis: "vertical" | "horizontal"): number {
  if (e.camera!.fovAxis === axis) return fov;
  const p = e.picture!;
  return (Math.atan((axis === "vertical" ? p.height : p.width * p.pixelAspect) / 2 / focalPx(fov, e.camera!.fovAxis, p)) * 360) / Math.PI;
}

/** Focal length of a perspective camera in percent of the active width. */
const lensPct = (s: Side, c = s.e.camera?.samples[0]) => (c && s.e.camera!.projection === "perspective" ? (lensWidths(s, c) * 100 * s.e.picture!.width) / active(s.e).width : undefined);

/** A point far away in the direction in which a perspective camera has a place of its picture. */
function farPoint(s: Side, c: CamSample, [x, y]: P): Vec3 {
  const [x0, y0] = norm(s, s.e.picture!.width / 2, s.e.picture!.height / 2);
  return rotate(facing(s, c.rotation), [(x - x0) * toRight(s), y0 - y, -lensPct(s, c)!]).map((v, i) => c.position[i] + v * 1e9) as Vec3;
}

interface CamRow { t: number; a: CamSample; b: CamSample; /** Current minus reference. */ vec: Vec3; /** As the reference camera sees it: right, up, forward. */ seen: Vec3; away: number; turn: number; /** Where the current camera's view and up point, as the reference camera sees it, in degrees. */ rel: number[]; aim: number; lens: [now: number, ref: number]; slack: Three }

/** Turned to look along -Z, a camera of a left-handed space has +X on its left. */
const toRight = ({ e }: Side) => (e.coordinates.handedness === "right" ? 1 : -1);
const undo = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];

function compareCameras(ref: Side, cur: Side, shift: number): { rows: CamRow[]; lost: number } {
  const [rows, times] = [[] as CamRow[], cur.e.camera!.samples.map((s) => s.t)];
  const [flat, edge] = [ref.e.camera!.projection === "orthographic", Math.min(cur.gap, median(steps(times)) ?? 0)];
  let lost = 0;
  for (const a of ref.e.camera!.samples) {
    const [b, t] = [cur.cam(a.t + shift), a.t + shift];
    if (!b) {
      const over = Math.max(times[0] - t, t - times[times.length - 1]);
      if (!(over > 0 && over <= edge)) lost++;
      continue;
    }
    const [qa, qb] = [facing(ref, a.rotation), facing(cur, b.rotation)];
    const [away, view, up] = [less(b.position, a.position) as Vec3, rotate(qb, [0, 0, -1]), rotate(qb, [0, 1, 0])].map((v) => rotate(undo(qa), v));
    // An orthographic picture does not change when its camera moves along its own view.
    if (flat) away[2] = 0;
    const degrees = 180 / Math.PI;
    const axis = ref.e.camera!.fovAxis;
    const lens: CamRow["lens"] = ref.e.camera!.projection !== cur.e.camera!.projection ? [0, 0] : flat ? [b.unitsHigh!, a.unitsHigh!] : [angleAlong(cur, b.fov!, axis), a.fov!];
    rows.push({ t: a.t, a, b, vec: rotate(qa, away), seen: [away[0] * toRight(ref), away[1], -away[2]], away: size(away), turn: angleBetween(qa, qb), rel: [...view, ...up].map((v) => v * degrees), aim: Math.atan2(Math.hypot(view[0], view[1]), -view[2]) * degrees, lens, slack: cur.slack(t) });
  }
  return { rows, lost };
}

const peak = <T>(list: T[], f: (x: T) => number): T | undefined => list.reduce<T | undefined>((m, x) => (m === undefined || f(x) > f(m) ? x : m), undefined);
const even = (list: number[], by: number) => list.length > 0 && quantile(list, 1)! - quantile(list, 0)! <= by;
/** How far most of the list lies from its middle. */
const spread = (list: readonly Vec[]) => { if (!list.length) return Infinity; const mid = list[0].map((_, i) => median(list.map((v) => v[i]))!); return most(list.map((v) => size(less(v, mid)))); };

// ---- The inspector ----------------------------------------------------------------------------------------

export async function inspectCamera(ctx: CheckContext, spec: CameraSpec): Promise<SceneOutcome> {
  const re = await loadExport(ctx, spec.reference, "Reference");
  const ce = await loadExport(ctx, spec.current, "Current");
  const [ref, cur] = [makeSide(re, "reference", spec.maxGapMs), makeSide(ce, "current", spec.maxGapMs)];
  const sides = [ref, cur];
  const tol = spec.tolerance;
  const checks: SceneCheck[] = [];
  const missing: string[] = [];
  const notes: string[] = [];
  const both = !!re.camera && !!ce.camera;
  const fixedIds = [...new Set([...spec.fixed, ...(spec.horizon ?? [])])];
  if (!subjectIds(spec.subject).length && !fixedIds.length && !both) throw new InputError('There is nothing to compare: name a "subject", "fixed" points, or give both exports a camera.');

  // ---- Clocks. Times of two clocks are only compared through an event.
  const known = re.clock !== null && ce.clock !== null;
  const events = spec.align ? sides.map((s) => {
    const v = s.e.events.find((x) => x.id === spec.align!.event);
    if (!v) throw new InputError(`The event "${spec.align!.event}" is not in the ${s.name} export.`);
    return v.t;
  }) : undefined;
  const apart = events ? events[1] - events[0] : undefined;
  if (known && re.clock !== ce.clock && apart === undefined) {
    const detail = "The two exports count time from different moments, so nothing was compared.";
    return { verdict: "unknown", headline: detail, checks: [{ id: "clock", verdict: "unknown", detail }], causes: [], missing: ['An event both exports have, named in "align", or the same "clock" in both.'], evidence: [], notes: [], data: { clocks: [re.clock, ce.clock] } };
  }
  const offset = known && re.clock !== ce.clock ? apart! : 0;
  const prefer = offset || apart === undefined || (known && re.clock !== ce.clock) ? undefined : apart;
  if (offset) notes.push(`The clocks differ. They were lined up at the event "${spec.align!.event}" (${signed(offset)} ms); nothing else was shifted.`);
  if (!known) notes.push('It is not said in both exports what happens at t = 0 ("clock"). The times were compared as they are.');

  // ---- Can the camera data of each side be right?
  const broken: Side[] = [];
  for (const s of sides) {
    let [worst, id, n, slack] = [0, "", 0, 0];
    for (const v of spec.verify) {
      const [i, w] = [trackOf(s.e, v.image), trackOf(s.e, v.world)];
      if (!i || !w || i.space !== "image" || w.space !== "world") continue;
      const [seen, made] = [pathOf(s, i, false)!, pathOf(s, w, w.samples.length === 1)];
      for (const t of made ? seen.times : []) {
        const [a, b] = [seen.at(t), made!.at(t)];
        // Seen in the picture, but behind the camera by its data: that is a contradiction, not a gap.
        if (!a.at || (!b.at && b.state !== "outside")) continue;
        n++;
        const off = b.at ? size(sub(a.at, b.at)) : 100;
        if (off - a.error > worst - slack) [worst, id, slack] = [off, v.image, a.error];
      }
    }
    if (!spec.verify.length) continue;
    if (!n) {
      if (s.e.camera) checks.push({ id: `camera-data-${s.name}`, verdict: "unknown", detail: `The camera data of the ${s.name} could not be checked: no moment has the point in the picture and in the world.` });
      continue;
    }
    const bad = worst > Math.max(tol, 0.5) + slack;
    if (bad) broken.push(s);
    checks.push({ id: `camera-data-${s.name}`, verdict: bad ? "unknown" : "pass", q: quantity(worst, 0, "% of width"), detail: bad ? `The camera data of the ${s.name} contradict its own picture: they put "${id}" ${worst === 100 ? "behind the camera, but it was seen" : `${pct(worst)} of the width away from where it was seen`}.` : `The camera data of the ${s.name} put the known points where its picture shows them (at most ${pct(worst)} off).` });
  }
  if (spec.verify.length && !checks.length) throw new InputError('"verify" names no point that one export has both in the picture and in the world, with a camera.');

  // ---- What one tolerance is in scene units
  const comparable = both && re.unit === ce.unit && re.coordinates.up === ce.coordinates.up && re.coordinates.handedness === ce.coordinates.handedness;
  const cam0 = re.camera?.samples[0];
  /** How far things are: from the points that are compared, else from any point given in the world. */
  const farAway = (ids: string[]) => ids.flatMap((id) => {
    const t = trackOf(re, id);
    const at = t?.space === "world" ? t.samples.find((x) => x.at)?.at : undefined;
    return at && cam0 ? [size(less(at, cam0.position))] : [];
  });
  const spots = [[...fixedIds, ...subjectIds(spec.subject)], spec.verify.map((v) => v.world), re.tracks.map((t) => t.id)].map(farAway).find((l) => l.length) ?? [];
  const span = cam0 ? Math.max(...[0, 1, 2].map((i) => { const v = re.camera!.samples.map((s) => s.position[i]); return quantile(v, 1)! - quantile(v, 0)!; })) : 0;
  const unitTol = spec.toleranceUnits ?? (!cam0 ? 0 : (re.camera!.projection === "orthographic" ? tol / 100 / lensWidths(ref, cam0) : spots.length ? ((tol / 100) * median(spots)!) / lensWidths(ref, cam0) : (tol / 100) * span) + 1e-6 * Math.max(1, size(cam0.position)));

  // ---- Paths, raw
  interface Pair { id: string; tag: string; ref: Path; cur: Path; raw: Compared; /** Depends on camera data that cannot be right. */ doubtful: boolean }
  const causes: Cause[] = [];
  const load = (id: string, still: boolean, tag: string): Pair | undefined => {
    const t = sides.map((s) => trackOf(s.e, id));
    if (!t[0] && !t[1]) throw new InputError(`Neither export has a track "${id}".`);
    const p = sides.map((s, i) => (t[i] ? pathOf(s, t[i]!, still) : undefined));
    const gone = sides.find((_, i) => !p[i]);
    if (gone) {
      const why = trackOf(gone.e, id) ? "a camera, to put its world track into the picture" : `the track "${id}"`;
      checks.push({ id: tag, verdict: "unknown", detail: `"${id}" was not compared: the ${gone.name} export lacks ${why}.` });
      missing.push(`${cap(why)} (${gone.name} export).`);
      return undefined;
    }
    if (still && t.every((x) => x!.space === "world") && comparable) {
      const [a, b] = p.map((x) => x!.world!(0)!);
      const d = a && b ? size(less(b, a)) : 0;
      if (d > unitTol) {
        checks.push({ id: tag, verdict: "fail", q: quantity(d, 0, re.unit), detail: `The fixed point "${id}" stands ${round3(d)} ${re.unit} away from its place in the reference.` });
        causes.push({ what: `The scene differs: the fixed point "${id}" stands ${round3(d)} ${re.unit} away from its place.`, basis: "measured", because: "Both exports give its place in the world.", test: "Put it back before judging the camera by it." });
        return undefined;
      }
    }
    for (const [i, x] of t.entries()) {
      const list = still && x!.space === "world" ? x!.samples.flatMap((s) => (s.at ? [s.at] : [])) : [];
      const far = list.length ? Math.max(...thin(list, 1000).map((v) => size(less(v, list[0])))) : 0;
      if (far > (unitTol || 1e-6)) {
        checks.push({ id: tag, verdict: "unknown", detail: `"${id}" is named as a fixed point, but it moves ${round3(far)} ${sides[i].e.unit} in the world of the ${sides[i].name}. It was not used.` });
        return undefined;
      }
    }
    return { id, tag, ref: p[0]!, cur: p[1]!, raw: compare(p[0]!, p[1]!, offset, tol, spec.maxGapMs), doubtful: t.some((x, i) => x!.space === "world" && broken.includes(sides[i])) };
  };
  const say = (name: string, c: Compared): string => {
    const total = c.asked;
    const gap = c.lost ? ` ${c.lost} of ${total} moments could not be compared.` : "";
    if (!c.rows.length && !c.strayed.length) return c.verdict === "pass" ? `${name} is outside the picture in both.` : `${name} could not be compared at any moment.`;
    const out = c.strayed.length ? ` ${sayStray(c)}` : "";
    const w = c.worst;
    if (!c.rows.length) return `${name} was not in the picture on both sides at any moment.${out}${gap}`;
    if (!w || !c.first) return `${name} stays within ${pct(w?.off ?? 0)} of the width of its reference path (${c.rows.length} moments).${out}${gap}${c.verdict === "unknown" && !c.lost ? " The places are not exact enough to say more." : ""}`;
    if (c.rows.length === 1) return `${name} is ${where(sub(w.b, w.a))} of its place (in % of the width).${out}${gap}`;
    return `${name} first leaves its path at ${ms(c.first.t)}; furthest at ${ms(w.t)}: ${where(sub(w.b, w.a))} (in % of the width).${!c.end ? "" : c.end.off > tol + c.end.error ? " The end is off too." : " The end fits."}${out}${gap}`;
  };
  const sayStray = (c: Compared) => `At ${ms(c.strayed[0].t)}${c.strayed.length > 1 ? ` and ${c.strayed.length - 1} more moments` : ""} it is ${c.strayed[0].now ? "in the picture, while the reference has it outside" : "out of the picture, while the reference shows it"}.`;
  const lost: string[] = [];
  const report = (p: Pair, name: string) => {
    const w = p.raw.worst;
    const k = w && Math.abs(w.b[1] - w.a[1]) > Math.abs(w.b[0] - w.a[0]) ? 1 : 0;
    checks.push({ id: p.tag, verdict: p.raw.verdict, ...(w ? { q: quantity(w.b[k], w.a[k], "% of width", { t: w.t, ...(w.error ? { error: round3(w.error) } : {}) }) } : {}), detail: say(name, p.raw) });
    if (p.raw.blind && p.raw.rows.length) notes.push(`The reference itself does not show "${p.id}" at ${p.raw.blind} of ${p.ref.times.length} moments. Nothing is said about those.`);
    if (p.raw.lost) lost.push(`"${p.id}"`);
  };
  let fixed = fixedIds.flatMap((id) => load(id, true, `fixed-${id}`) ?? []);
  const corners = subjectIds(spec.subject).flatMap((id) => load(id, false, corners2(spec) ? `subject-${id}` : "subject") ?? []);
  const boxed = corners2(spec) && corners.length === 2;
  const mean = (a: Path, b: Path): Path => ({ id: "subject", times: a.times, half: a.half, at: (t) => {
    const [p, q] = [a.at(t), b.at(t)];
    return p.at && q.at ? { at: [(p.at[0] + q.at[0]) / 2, (p.at[1] + q.at[1]) / 2], error: Math.max(p.error, q.error) } : { ...(p.state === q.state ? { state: p.state } : {}), error: 0 };
  } });
  let subject: Pair | undefined = corners2(spec) ? undefined : corners[0];
  if (boxed) {
    const [r, c] = [mean(corners[0].ref, corners[1].ref), mean(corners[0].cur, corners[1].cur)];
    subject = { id: "subject", tag: "subject", ref: r, cur: c, raw: compare(r, c, offset, tol, spec.maxGapMs), doubtful: corners.some((p) => p.doubtful) };
  }
  if (subject) report(subject, boxed ? "The middle of the subject" : "The subject");
  const boxAt = (side: "ref" | "cur", t: number) => {
    const [a, b] = corners.map((c) => c[side].at(t).at);
    return a && b ? { w: b[0] - a[0], h: b[1] - a[1], head: a[1] + corners[0][side].half[1] } : undefined;
  };
  const boxes = boxed ? corners[0].ref.times.flatMap((t) => { const [a, b] = [boxAt("ref", t), boxAt("cur", t + offset)]; return a && b ? [{ t, a, b, off: Math.max(Math.abs(b.w - a.w), Math.abs(b.h - a.h)) }] : []; }) : [];
  if (boxed) {
    const w = peak(boxes, (r) => r.off);
    const tall = w && Math.abs(w.b.h - w.a.h) > Math.abs(w.b.w - w.a.w);
    const [now, then] = w ? (tall ? [w.b.h, w.a.h] : [w.b.w, w.a.w]) : [0, 0];
    if (boxes.some((r) => r.a.w <= 0 || r.a.h <= 0)) throw new InputError('"topLeft" and "bottomRight" of the subject are swapped, or not opposite corners.');
    checks.push({ id: "subject-size", verdict: !w ? "unknown" : w.off > tol ? "fail" : subject!.raw.lost ? "unknown" : "pass", ...(w ? { q: quantity(now, then, "% of width", { t: w.t }) } : {}), detail: w ? `The subject is ${pct(now)} of the width ${tall ? "high" : "wide"}${boxes.length > 1 ? ` at ${ms(w.t)}` : ""}, reference ${pct(then)}.` : "The size of the subject was not seen on both sides." });
  }
  for (const p of fixed) report(p, `The fixed point "${p.id}"`);
  if (lost.length) missing.push(`Places of ${lost.slice(0, 4).join(", ")}${lost.length > 4 ? " and others" : ""} in the current state for the whole time of the reference.`);

  // ---- Is the picture level?
  const line = spec.horizon?.map((id) => fixed.find((p) => p.id === id));
  if (line?.[0] && line[1]) {
    const angle = (side: "ref" | "cur", t: number) => { const [a, b] = line.map((p) => p![side].at(t).at); return a && b && size(sub(b, a)) > 1 ? { deg: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI, long: size(sub(b, a)) } : undefined; };
    const rolls = line[0].ref.times.flatMap((t) => { const [a, b] = [angle("ref", t), angle("cur", t + offset)]; return a && b ? [{ t, a: a.deg, d: wrap(b.deg - a.deg), slack: (Math.atan(0.2 / a.long) * 180) / Math.PI }] : []; });
    const w = peak(rolls, (r) => Math.abs(r.d));
    const bad = !!w && Math.abs(w.d) > Math.max(spec.toleranceDegrees, w.slack);
    checks.push({ id: "horizon", verdict: !w ? "unknown" : bad ? "fail" : "pass", ...(w ? { q: { ...quantity(w.a + w.d, w.a, "degrees", { t: w.t }), delta: round3(w.d) } } : {}), detail: !w ? "The horizon was not seen on both sides." : bad ? `The horizon leans ${round2(Math.abs(w.d))} degrees more ${w.d > 0 ? "clockwise" : "counter-clockwise"} than in the reference${rolls.length > 1 ? ` at ${ms(w.t)}` : ""}.` : `The horizon leans as in the reference (${round2(Math.abs(w.d))} degrees apart).` });
  }

  // ---- The form of the picture, and cuts
  const wide = sides.map((s) => 50 / s.half[1]);
  const shape = Math.abs(wide[1] / wide[0] - 1) > 0.01;
  if (shape) checks.push({ id: "picture-shape", verdict: "fail", q: quantity(wide[1], wide[0], "width / height"), detail: `The active picture is ${round2(wide[1])} times as wide as high, reference ${round2(wide[0])}.` });
  const cuts = compareCuts(ref, cur, offset);
  const cutsOff = cuts.n > 0;
  const sayCuts = (c: typeof cuts) => (c.late.length ? `The cut at ${ms(c.late[0].ref)} comes ${ms(Math.abs(c.late[0].cur - c.late[0].ref))} too ${c.late[0].cur > c.late[0].ref ? "late" : "early"}` : c.missing.length ? `The cut at ${ms(c.missing[0])} is missing` : `There is a cut too much at ${ms(c.extra[0])}`) + (c.n > 1 ? `, and ${c.n - 1} more differ.` : ".");
  if (re.cuts.length || ce.cuts.length) checks.push({ id: "cuts", verdict: cutsOff ? "fail" : "pass", ...(cuts.late.length ? { q: quantity(cuts.late[0].cur, cuts.late[0].ref, "ms") } : {}), detail: cutsOff ? sayCuts(cuts) : `The ${re.cuts.length} cut${re.cuts.length > 1 ? "s come" : " comes"} when the reference cuts.` });

  // ---- Camera data
  const kinds = both ? sides.map((s) => s.e.camera!.projection) : [];
  const flat = kinds[1] === "orthographic";
  const usable = comparable && !broken.length;
  const sameKind = kinds[0] === kinds[1];
  /** What is allowed for the place, the turn and the lens, and how far a moment is off in each. */
  const allowed: Three = [unitTol, spec.toleranceDegrees, flat ? tol : spec.toleranceDegrees];
  const lensBy = (r: CamRow) => (!sameKind ? 0 : flat ? Math.log(r.lens[0] / r.lens[1]) * 100 : r.lens[0] - r.lens[1]);
  const offBy = (r: CamRow): Three => [r.away, r.turn, Math.abs(lensBy(r))];
  const beyond = (r: CamRow, k: number) => offBy(r)[k] > allowed[k] + r.slack[k];
  const furthest = (rows: CamRow[], k: number) => peak(rows, (r) => offBy(r)[k] - r.slack[k]);
  const lensUnit = flat ? `${re.unit} high` : "degrees";
  const raw = usable ? compareCameras(ref, cur, offset) : undefined;
  if (both && !comparable) {
    checks.push({ id: "camera", verdict: "unknown", detail: `The camera data were not compared: the exports use ${re.unit !== ce.unit ? `different units (${ce.unit}, reference ${re.unit})` : "different coordinate systems"}.` });
    missing.push("Both exports in the same unit and coordinate system.");
  }
  if (raw) {
    const n = raw.rows.length;
    const put = (id: string, k: number, q: (w: CamRow) => SceneCheck["q"], text: (w: CamRow, bad: boolean) => string) => {
      const w = furthest(raw.rows, k);
      const bad = !!w && beyond(w, k);
      const vague = !bad && raw.rows.some((r) => offBy(r)[k] > allowed[k]);
      checks.push({ id, verdict: bad ? "fail" : !n || raw.lost || vague ? "unknown" : "pass", ...(w ? { q: { ...q(w)!, t: w.t } } : {}), detail: `${w ? text(w, bad) : "The camera was not known at the same time on both sides."}${vague ? " Between two samples of the current state it may be off by more: they are too far apart to say." : ""}${w && raw.lost ? ` ${raw.lost} of ${raw.lost + n} moments could not be compared.` : ""}` });
      return bad;
    };
    const when = (w: CamRow) => (n > 1 ? ` at ${ms(w.t)}` : "");
    const far = put("camera-position", 0, (w) => quantity(w.away, 0, re.unit), (w, bad) => (bad ? `The camera stands up to ${round3(w.away)} ${re.unit} away from its place${when(w)}.` : `The camera stands where the reference has it (at most ${round3(w.away)} ${re.unit} off, ${round3(unitTol)} allowed).`));
    if (far && !spots.length && !spec.toleranceUnits && !flat) notes.push('How much a camera that stands off changes the picture depends on how far things are. Without a point in the world, any offset counts: set "toleranceUnits" to allow some.');
    put("camera-turn", 1, (w) => quantity(w.turn, 0, "degrees"), (w, bad) => (bad ? `The camera is turned up to ${round2(w.turn)} degrees away${when(w)}.` : `The camera is turned like the reference (at most ${round2(w.turn)} degrees off).`));
    if (!sameKind) checks.push({ id: "camera-kind", verdict: "fail", detail: `The camera is ${kinds[1]}, the reference is ${kinds[0]}.` });
    else put("camera-lens", 2, (w) => quantity(w.lens[0], w.lens[1], lensUnit), (w) => `The ${flat ? "view is" : `${re.camera!.fovAxis} angle of view is`} ${round2(w.lens[0])} ${lensUnit}, reference ${round2(w.lens[1])}${when(w)}.`);
  }

  // ---- Shake: the quick part of a path, next to that of the reference
  const everyone = () => [...fixed, ...(subject ? [subject] : [])];
  const shakes = everyone().filter((p) => !p.doubtful).flatMap((p) => {
    const times = coarser(p.ref, p.cur, offset);
    const [a, b] = [shakeOf(p.ref, times, 0, spec.smoothingMs, ref.gap, re.cuts), shakeOf(p.cur, times, offset, spec.smoothingMs, cur.gap, ce.cuts)];
    // Where neither goes to and fro, the quick part is only the bends of the path.
    return a && b ? [a.quick || b.quick ? { p, a: a.high, b: b.high, more: a.high > b.high ? a.quick : b.quick, alike: a.quick && b.quick } : { p, a: 0, b: 0, more: false, alike: false }] : [];
  });
  const strong = Math.max(tol / 4, 0.15);
  const shaky = shakes.filter((s) => s.more && Math.abs(s.b - s.a) > strong && Math.max(s.a, s.b) > 2 * Math.min(s.a, s.b));
  const slowly = (p: Pair, r: Row) => { const [a, b] = [smooth((t) => p.ref.at(t).at, r.t, spec.smoothingMs), smooth((t) => p.cur.at(t).at, r.t + offset, spec.smoothingMs)]; return a && b ? sub(b, a) : undefined; };
  /** Off by the shake alone: the slow paths fit. */
  const slowFits = (p: Pair) => { const rows = thin(p.raw.rows, 600); const d = rows.flatMap((r) => { const v = slowly(p, r); return v ? [v] : []; }); return d.length >= rows.length / 2 && d.every((v) => size(v) <= tol); };
  const shake = peak(shaky, (s) => Math.abs(s.b - s.a));
  if (shakes.length) {
    const s = shake ?? peak(shakes, (x) => Math.max(x.a, x.b))!;
    checks.push({ id: "shake", verdict: shake ? "fail" : "pass", q: quantity(s.b, s.a, "% of width"), detail: shake ? `"${s.p.id}" shakes by ${pct(s.b)} of the width, reference ${pct(s.a)} (measured against a moving average of ${spec.smoothingMs} ms).` : `The shake is as strong as in the reference (${pct(s.b)} of the width against a moving average of ${spec.smoothingMs} ms, reference ${pct(s.a)}).` });
  }
  for (const s of shakes) {
    const c = checks.find((x) => x.id === s.p.tag)!;
    const { rows, lost: unseen, asked, strayed, worst } = s.p.raw;
    if (shaky.includes(s) || c.verdict !== "fail" || !s.alike || Math.min(s.a, s.b) < strong || strayed.length || !slowFits(s.p)) continue;
    // Equal shakes excuse what two shakes do by chance, not a jump, and not what was never seen.
    const most = byChance(s.a, s.b, rows.length);
    if (rows.some((r) => { if (r.off <= most - tol) return false; const v = slowly(s.p, r); return v ? size(sub(sub(r.b, r.a), v)) > most : r.off > most + tol; })) continue;
    c.verdict = unseen ? "unknown" : "pass";
    c.detail = `"${s.p.id}" follows the reference path${unseen ? " where it was seen" : ""}; both shake equally strongly, so single moments are up to ${pct(worst!.off)} of the width apart.${unseen ? ` ${unseen} of ${asked} moments could not be compared.` : ""}`;
  }

  // ---- Why
  const fails = (...ids: string[]) => checks.some((c) => c.verdict === "fail" && (!ids.length || ids.includes(c.id)));
  let [shift, delay, found, floor] = [offset, undefined as ReturnType<typeof findDelay>, undefined as Found | undefined, 0.15];
  const data: Record<string, unknown> = {};
  const pairs = everyone();
  /** The finished picture was cropped, scaled or shifted after the camera. */
  let cropped = false;
  let cameraOff = false;
  if (broken.length) {
    // Only what went through the camera data is in doubt, not what was followed in the picture.
    const doubtful = new Set([...[...pairs, ...corners].filter((p) => p.doubtful).map((p) => p.tag), ...(corners.some((p) => p.doubtful) ? ["subject-size"] : []), ...(line?.some((p) => p?.doubtful) ? ["horizon"] : [])]);
    for (const c of checks) if (c.verdict === "fail" && doubtful.has(c.id)) c.verdict = "unknown";
    fixed = fixed.filter((p) => !p.doubtful);
    if (subject?.doubtful) subject = undefined;
  }
  if (fails()) {
    // Between the samples of the slower side places look calmer than they are.
    const noise = scatter(fixed.map((p) => coarser(p.ref, p.cur, offset).flatMap((t) => { const [a, b] = [p.ref.at(t).at, p.cur.at(t + offset).at]; return a && b ? [{ t, d: sub(b, a) }] : []; })));
    const exact = Math.max(0, ...fixed.flatMap((p) => p.raw.rows.map((r) => r.error)).slice(0, 5000));
    floor = Math.min(tol, Math.max(0.15, exact, noise * 3.5));
    const skip = (c: typeof cuts) => (t: number) => c.late.some((x) => t >= Math.min(x.ref, x.cur) - 1e-6 && t < Math.max(x.ref, x.cur)) || [...c.missing, ...c.extra].some((x) => t >= x - 1e-6);
    let out = skip(cuts);
    const camBad = (r: CamRow) => [0, 1, 2].some((k) => beyond(r, k));
    /** How late a part of the camera's movement is while others are on time, in ms. */
    const alone = [0, 0, 0];
    const lates: Cause[] = [];
    let [open, zoomOnly] = [false, false];
    const sayLate = (id: string, who: string, d: Delay) => {
      const n = Math.round(d.ms);
      checks.push({ id, verdict: "fail", q: quantity(n, 0, "ms", { error: d.error }), detail: `The ${who} fits when it is taken ${Math.abs(n)} ms ${n > 0 ? "earlier" : "later"}.` });
      return { what: `The ${who} comes ${tooLate(n)}`, change: { control: "start", from: n, to: 0, unit: "ms" } };
    };
    const repeats = (d: Delay) => `The movement repeats, so ${d.others.slice(0, 2).map((x) => `${signed(x)} ms`).join(" or ")} fits too.`;
    const pathBad = everyone().some((p) => p.raw.rows.some((r) => !out(r.t) && r.off > tol + r.error));
    if (!cutsOff || pathBad || raw?.rows.some((r) => !out(r.t) && camBad(r))) {
      const picture = (list: Pair[]) => list.map((p) => channel(p.ref.times, (t) => p.ref.at(t).at, (t) => p.cur.at(t + offset).at, tol, true));
      const cam = (k: number, get: (s: Side, c: CamSample) => number[], by: number) => channel(re.camera!.samples.map((s) => s.t), (t) => { const c = ref.cam(t); return c && get(ref, c); }, (t) => { const c = cur.cam(t + offset); return c && get(cur, c); }, by);
      const parts = usable ? [
        cam(0, (_, c) => c.position, unitTol),
        cam(1, (s, c) => { const q = facing(s, c.rotation); return [...rotate(q, [0, 0, -1]), ...rotate(q, [0, 1, 0])]; }, (spec.toleranceDegrees * Math.PI) / 180),
        ...(sameKind ? [cam(2, (s, c) => [flat ? 100 * Math.log(c.unitsHigh!) : angleAlong(s, c.fov!, re.camera!.fovAxis)], allowed[2])] : []),
      ] : [];
      const still = picture(fixed);
      const groups = [[...parts, ...still], parts, parts.slice(0, 2), ...parts.map((p) => [p]), still, ...(fixed.length || usable ? [] : [picture(subject ? [subject] : [])])].filter((g) => g.length);
      const apart = (c: Channel, by: number) => c.at.flatMap((x) => { const b = c.cur(x.t + by); return b ? [less(b, x.ref)] : []; });
      const fits = (c: Channel, by: number) => apart(c, by).every((v) => size(v) <= c.tol);
      const camRows = raw?.rows.filter((r) => !out(r.t)) ?? [];
      /** What one steady error leaves of each part, in tolerances: steady in the world, or as the camera sees it. */
      const kept = [[(r: CamRow) => r.vec, (r: CamRow) => r.seen], [(r: CamRow) => r.rel], [(r: CamRow) => [lensBy(r)]]].map((l, k) => Math.min(...l.map((f) => spread(camRows.map(f)))) / allowed[k]);
      /** At an even speed a path looks the same late as it does with one steady error. */
      const steady = (g: Channel[], late: Delay): boolean => {
        const by = Math.max(0.05, 2 * late.rest);
        const mine = [0, 1, 2].filter((k) => g.includes(parts[k]));
        if (!mine.length) return g.every((c) => spread(apart(c, 0)) <= Math.max(by, floor / tol) * c.tol);
        const left = Math.max(...mine.map((k) => kept[k]));
        return left <= by && Math.max(...mine.map((k) => most(camRows.map((r) => offBy(r)[k])) / allowed[k])) >= 3 * left;
      };
      /** Never on time, not even for a moment: without a start or a stop a delay is not proven. */
      const restless = (g: Channel[]) => g.some((c) => { const d = apart(c, 0).map(size); return quantile(d, 0.05)! >= most(d) / 3; });
      for (const g of groups) {
        const k = parts.indexOf(g[0]);
        if (lates.length && k < 0) break;
        const late = findDelay(g, floor / tol, prefer);
        // A camera that is late is late in all it does: a delay that puts something off that fitted is that of one part.
        const single = late && [...parts, ...still].some((c) => !g.includes(c) && fits(c, 0) && !fits(c, late.ms));
        if (!late || (single && (g.length > 1 || k < 0 || fits(g[0], 0)))) continue;
        if (steady(g, late)) data.orDelayMs = round2(late.ms);
        else if (single) {
          alone[k] = late.ms;
          const { what, change } = sayLate(`timing-${["position", "turn", "lens"][k]}`, ["path of the camera", "turn of the camera", "zoom"][k], late);
          lates.push({ what: `${what}, not the whole camera.`, basis: late.others.length ? "possible" : "measured", because: "One shift in time makes this part of the camera data fit. The same shift would put off another part that is on time.", ...(late.others.length ? { or: [repeats(late)] } : { change }) });
          continue;
        } else [delay, shift, open] = [late, offset + late.ms, k < 0 && restless(g)];
        zoomOnly = parts.length > 2 && parts.findIndex(moves) === 2;
        break;
      }
    }
    if (shift === offset) delay = undefined;
    const cutsNow = delay ? compareCuts(ref, cur, shift) : cuts;
    out = skip(cutsNow);
    if (shape) causes.push({ what: `The picture has another shape: ${round2(wide[1])} times as wide as high, reference ${round2(wide[0])}.`, basis: "measured", because: "So more or less of the scene shows at its edges, whatever the camera does.", test: "Give the current picture the size of the reference and compare again." });
    if (cutsNow.n) causes.push({ what: sayCuts(cutsNow), basis: "measured", because: `Both exports say where they cut.${delay || pathBad ? "" : cutsNow.late.length ? " Away from it, the paths fit." : " Up to there, the paths fit."}`, ...(cutsNow.late.length === 1 ? { change: { control: "cut", from: round2(cutsNow.late[0].cur), to: round2(cutsNow.late[0].ref), unit: "ms" } } : {}) });
    if (delay) {
      const who = zoomOnly ? "zoom" : fixed.length || usable ? "camera move" : "path of the subject";
      const eventToo = prefer !== undefined && Math.abs(prefer - delay.ms) <= Math.max(1, delay.error);
      const { what, change } = sayLate("timing", who, delay);
      const or = [...(known ? [] : ["The two recordings start at different moments."]), ...(fixed.length || usable ? [] : ["The camera is late, not the subject."]), ...(delay.others.length ? [repeats(delay)] : []), ...(open ? ["The camera is off all the time, not late. It never starts or stops here, so both look alike."] : [])];
      const sure = known && !delay.others.length && !open;
      causes.push({
        what: `${what}.`, basis: sure ? "measured" : "possible",
        because: `${sure ? "One shift in time makes the path fit, and no other does so as well." : "This shift in time makes the path fit."}${eventToo ? ` The event "${spec.align!.event}" is off by the same time.` : prefer !== undefined ? ` The event "${spec.align!.event}" itself is ${Math.abs(prefer) < 1 ? "on time" : `off by ${signed(prefer)} ms`}.` : ""}`,
        ...(or.length ? { or } : {}),
        test: !known ? 'Say in both exports what happens at t = 0 ("clock").' : open ? ENDS : "Start it at the right time, change nothing else, and compare again.",
        ...(sure ? { change } : {}),
      });
    }
    causes.push(...lates);

    // ---- Fixed points at the right time
    const times = thin(uniq(fixed.flatMap((p) => coarser(p.ref, p.cur, shift))), 240);
    for (const p of fixed) if (p.raw.worst) times.push(p.raw.worst.t);
    const moments: Moment[] = uniq(times).filter((t) => !out(t)).map((t) => ({ t, pairs: fixed.flatMap((p) => { const [a, b] = [p.ref.at(t), p.cur.at(t + shift)]; return a.at && b.at && inside(a.at, p.ref.half, 20) && inside(b.at, p.cur.half, 20) ? [{ id: p.id, a: a.at, b: b.at }] : []; }) })).filter((m) => m.pairs.length);
    const shakeOnly = shaky.length > 0 && everyone().every((p) => p.raw.verdict !== "fail" || (!p.raw.strayed.length && slowFits(p)));
    found = explainPoints(moments, floor, lensPct(ref) ?? lensPct(cur));
    const single = !found && moments.length > 0;
    const spot = peak(moments.flatMap((m) => m.pairs.map((p) => ({ t: m.t, ...p }))), (x) => size(sub(x.b, x.a)));
    const spotOff = spot ? size(sub(spot.b, spot.a)) : 0;
    /** One steady change of all fixed points above their scatter. It counts for the subject even within tolerance. */
    const slight = !!found && found.constant && !!FREE[found.kind] && Math.max(...found.moments[0].pairs.map((p) => size(sub(moving(found!.q[0], found!.f)(p.a), p.a)))) > floor;
    const boxParts = boxed && subject ? [subject, ...corners] : subject ? [subject] : [];
    /** How far the subject is off once what the fixed points show is taken out. */
    const subjectLeft = () => (found?.moments ?? subject!.ref.times.filter((t) => !out(t)).map((t) => ({ t }))).flatMap((m, i) => boxParts.flatMap((p) => {
      const [a, b] = [p.ref.at(m.t), p.cur.at(m.t + shift)];
      if (!a.at || !b.at || (!inside(a.at, p.ref.half, 10) && !inside(b.at, p.cur.half, 10))) return [];
      const d = sub(b.at, found && (pointsOff || slight) ? moving(found.q[i], found.f)(a.at) : a.at);
      return [{ t: m.t, p, d, over: size(d) - a.error - b.error - tol }];
    }));
    let pointsOff = !shakeOnly && fixed.some((p) => fails(p.tag)) && (spotOff > tol || (!delay && fixed.some((p) => p.raw.strayed.length)));
    if (!pointsOff && slight && ((subject?.raw.verdict === "fail" && subjectLeft().every((x) => x.over <= 0)) || (found!.kind.includes("roll") && fails("horizon")))) pointsOff = true;

    // ---- Which camera error is left at the right time?
    const rowsAt = (by: number) => compareCameras(ref, cur, by).rows.filter((r) => !out(r.t));
    const now = comparable && !broken.includes(ref) ? rowsAt(shift) : [];
    const rows = alone.map((by) => (by ? rowsAt(shift + by) : now));
    const [far, turned, lens] = rows.map((l, k) => (usable ? furthest(l, k) : undefined));
    const off = [far, turned, lens].map((w, k) => !!w && beyond(w, k));
    const placeOf = (id: string) => { const v = trackOf(re, spec.verify.find((x) => x.image === id)?.world ?? id); return v?.space === "world" ? v.samples.find((x) => x.at)?.at : undefined; };
    const placed = fixed.every((p) => placeOf(p.id));
    /** Where the current camera data put a fixed point. Without a place in the world it is taken as far away. */
    const made = (id: string, t: number, a: P): P | undefined => {
      const [ca, cb] = [ref.cam(t), cur.cam(t + shift)];
      const w = placeOf(id) ?? (ca && !flat ? farPoint(ref, ca, a) : undefined);
      const p = w && cb ? project(ce, cb, w as Vec3) : undefined;
      return p && p.state !== "behind" ? norm(cur, p.x, p.y) : undefined;
    };
    // What the cameras leave open, only the finished picture can have. Data that contradict their picture count
    // only when both sides give the same camera.
    const counts = pointsOff && sameKind && (placed || !off[0]) && (usable || !now.some(camBad));
    const rest: Moment[] = counts ? moments.map((m) => ({ t: m.t, pairs: m.pairs.flatMap((p) => { const a = made(p.id, m.t, p.a); return a ? [{ ...p, a }] : []; }) })).filter((m) => m.pairs.length) : [];
    const restOff = Math.max(0, ...rest.map(widest));
    const explained = usable && rest.length > 0 && restOff <= Math.max(floor, spotOff / 2);
    const [partA, partB] = sides.map(({ e }) => { const [a, { width, height }] = [active(e), e.picture!]; return [a.x / width, a.y / height, a.width / width, a.height / height]; });
    let within = "";
    if (explained && size(less(partA, partB)) <= 0.002 && !off.some(Boolean) && !lates.length) {
      // All within tolerance, and together they show: name those that are nearest to it.
      const share = [far, turned, lens].map((w, k) => (w && (k || placed) ? offBy(w)[k] / allowed[k] : 0));
      share.forEach((v, k) => { off[k] = v > 0 && v >= Math.max(...share) / 2; });
      within = ` That is within what is allowed, but it shifts "${spot!.id}" by ${pct(spotOff)} of the width.`;
    }
    const [farOff, turnOff, lensBad] = off;
    cameraOff = off.some(Boolean) || lates.length > 0 || (usable && !sameKind);
    const cameraFits = usable && now.length > 0 && !cameraOff;
    const orDelay = data.orDelayMs === undefined ? [] : [`The same path ${tooLate(data.orDelayMs as number)}: at an even speed both look the same.`];
    const eitherWay = { or: orDelay, test: ENDS };
    const byData = orDelay.length ? "possible" : "measured";
    const when = (t: number, n: number) => (n > 1 ? ` at ${ms(t)}` : "");
    if (usable && !sameKind) causes.push({ what: `The camera is ${kinds[1]}, the reference is ${kinds[0]}.`, basis: "measured", because: "Both exports say so. Near and far things keep other sizes then, and no zoom makes up for it." });
    if (lensBad) {
      const steadyLens = [0, 1].every((i) => even(now.map((r) => r.lens[i]), flat ? 1e-6 : 0.02));
      const own = (r: CamRow) => (flat ? [r.b.unitsHigh!, r.a.unitsHigh!] : [r.b.fov!, re.camera!.fovAxis === ce.camera!.fovAxis ? r.a.fov! : angleAlong(ref, r.a.fov!, ce.camera!.fovAxis)]);
      causes.push({ what: `The lens differs: the ${flat ? "view" : `${re.camera!.fovAxis} angle of view`} is ${round2(lens!.lens[0])} ${lensUnit}, reference ${round2(lens!.lens[1])}${steadyLens ? "" : when(lens!.t, now.length)}.`, basis: byData, because: `Read from the camera data of both sides.${!farOff && !turnOff && !lates.length ? " The camera stands and looks as it should." : ""}${within}`, ...(orDelay.length ? eitherWay : steadyLens ? { change: { control: flat ? "unitsHigh" : `fov (${ce.camera!.fovAxis})`, from: round3(own(lens!)[0]), to: round3(own(lens!)[1]), unit: flat ? re.unit : "degrees" } } : {}) });
    }
    if (farOff || turnOff) {
      // The same offset all the time, in the world or as the reference camera sees it: a rig that is mounted
      // off its place keeps the second while the camera turns, and the world axes only show it as a drift.
      const same = (get: (r: CamRow) => Vec3) => [0, 1, 2].every((i) => even(rows[0].map((r) => get(r)[i]), Math.min(unitTol, far!.away / 4)));
      const always = farOff && !raw!.lost && rows[0].filter((r) => beyond(r, 0)).length >= 0.95 * rows[0].length;
      const steadyPlace = always && same((r) => r.vec);
      const mounted = always && !steadyPlace && same((r) => r.seen);
      const sayMounted = () => ["right", "up", "forward"].flatMap((word, i) => { const v = median(rows[0].map((x) => x.seen[i])) ?? 0; return Math.abs(v) > unitTol / 2 ? [`${round3(Math.abs(v))} ${re.unit} ${v > 0 ? word : ["left", "down", "back"][i]}`] : []; }).join(" and ");
      const axis = farOff ? [0, 1, 2].filter((i) => Math.abs(far!.vec[i]) > unitTol / 2) : [];
      const one = steadyPlace && axis.length === 1 && even(rows[0].map((r) => r.b.position[axis[0]]), 1e-6) ? axis[0] : undefined;
      const turnText = turnOff ? (turned!.aim <= Math.min(spec.toleranceDegrees, turned!.turn / 4) ? `rolled by ${round2(turned!.turn)} degrees` : `turned ${round2(turned!.turn)} degrees away`) : "";
      causes.push({
        what: `The camera ${farOff ? `stands ${round3(far!.away)} ${re.unit} away from its place${mounted ? `, the whole time: ${sayMounted()}, as the camera sees it` : steadyPlace ? "" : when(far!.t, now.length)}` : ""}${farOff && turnOff ? " and " : ""}${turnOff ? `is ${turnText}${even(rows[1].map((r) => r.turn), spec.toleranceDegrees / 2) ? "" : when(turned!.t, now.length)}` : ""}.`, basis: byData,
        because: `Read from the camera data of both sides.${farOff ? ` It is off by ${far!.vec.map((v, i) => `${"XYZ"[i]} ${signed(v, 3)}`).join(", ")} ${re.unit}${steadyPlace && now.length > 1 ? ", the whole time" : ""}.` : ""}${lensBad ? "" : within}`,
        ...(orDelay.length ? eitherWay : one !== undefined ? { change: { control: `camera ${"XYZ"[one]}`, from: round3(far!.b.position[one]), to: round3(far!.a.position[one]), unit: re.unit } } : {}),
      });
    }

    // ---- What the fixed points say
    /** Points at different distances rule out a camera move that looks like a zoom. */
    const deep = () => {
      const l = fixed.flatMap((p) => { const w = placeOf(p.id); return w && cam0 ? [size(less(w, cam0.position))] : []; });
      if (l.length > 1 && Math.max(...l) > 1.15 * Math.min(...l)) return true;
      return moments.length > 1 && explainPoints(thin(moments, 24).map((m) => ({ t: m.t, pairs: m.pairs.flatMap((p) => { const o = moments[0].pairs.find((x) => x.id === p.id); return o ? [{ id: p.id, a: o.a, b: p.a }] : []; }) })), floor, undefined)?.kind === "moved";
    };
    const at = (f: Found) => { const x = peak(f.moments.map((m, i) => ({ t: m.t, i, by: widest(m) })), (v) => v.by)!; return { i: x.i, when: f.constant ? "" : when(x.t, f.moments.length), size: Math.exp(f.q[x.i][0]), degrees: (f.q[x.i][1] * 180) / Math.PI, drift: where([f.q[x.i][2], f.q[x.i][3]]) }; };
    const rolled = (deg: number) => `${round2(Math.abs(deg))} degrees ${deg > 0 ? "clockwise" : "counter-clockwise"}`;
    const top = found ? at(found) : undefined;
    // A crop is always the same, so all moments are taken together first. So many places scatter further.
    const pooled = [{ t: 0, pairs: thin(rest, 24).flatMap((m) => m.pairs) }];
    const told = restOff > (cameraOff && !within ? tol : Math.max(floor, spotOff / 2)) ? [explainPoints(pooled, 1.3 * floor, lensPct(cur)), usable ? explainPoints(rest, floor, lensPct(cur)) : undefined].find((f) => f && FREE[f.kind]) : undefined;
    const byShape = shape && found?.kind === "zoom" && Math.abs(top!.size / (cur.half[1] / ref.half[1]) - 1) < 0.02;
    const vague = floor > tol / 2;
    if (told) {
      const k = at(told);
      const [how, what] = told.kind.startsWith("zoom") ? ["scale", `${k.size > 1 ? "cropped and enlarged" : "shrunk"}: everything is ${round2(k.size)} times as large as its camera makes it`] : told.kind === "turn" ? ["shift", `shifted: everything sits ${k.drift}`] : ["roll", `rolled ${rolled(k.degrees)}`];
      // An offset of the camera within its tolerance may shift near points a little as well.
      const sure = usable && (placed || restOff > (3 * tol * (far?.away ?? 0)) / unitTol);
      cropped = !usable;
      causes.push({
        what: `The finished picture is ${what}${k.when}.`, basis: sure ? "measured" : "likely", because: `The fixed points show one ${how} that the camera data of both sides do not explain.`,
        ...(sure ? {} : usable ? { or: ["The camera stands off by less than is allowed, and near points show it."] } : { or: ["The camera data of the current state do not belong to this picture, and its camera differs."], test: "Look at how the finished picture was exported: a crop, a scale or a shift." }),
        ...(sure && told.constant && told.kind === "zoom" ? { change: { control: "picture scale", from: round3(k.size), to: 1, unit: "times" } } : {}),
      });
    } else if (explained && !cameraOff) {
      causes.push({ what: `The active picture shows another part of what the camera sees${found?.kind === "zoom" ? `: everything is ${round2(top!.size)} times as large in it` : ""}.`, basis: "measured", because: 'The camera data agree. Only the rectangle in "picture.active" differs.', test: "Check the bars around the picture, or the crop, on both sides." });
    } else if (found && pointsOff && !cameraOff && !byShape && found.kind !== "none") {
      const { kind } = found;
      const n = Math.max(...found.moments.map((m) => m.pairs.length));
      const points = `the ${n} fixed points`;
      // Two points and three unknowns nearly always meet: that fit says little.
      const weak = (n === 2 && (kind.includes("+") || (found.f !== Infinity && !lensPct(ref) && !lensPct(cur)))) || (n === 3 && kind === "zoom+roll+turn");
      const basis: Cause["basis"] = vague || weak || orDelay.length || found.also.some((k) => ["zoom", "roll", "turn"].includes(k)) ? "possible" : "likely";
      const stays = (list: Moment[]) => { const l = telling(list); return l.length > 0 && most(l.map(widest)) <= floor; };
      const odd = kind !== "moved" || n < 3 ? undefined : fixed.find((p) => stays(moments.map((m) => ({ t: m.t, pairs: m.pairs.filter((x) => x.id !== p.id) }))))?.id;
      const also = found.also.map((k) => `A ${k.split("+").join(" and a ")}${k.includes("+") ? " at once" : ""}${k === "zoom+turn" ? ", or a crop that is not centred" : ""}.`);
      const few = weak ? ["The camera moved: with so few points that can look alike."] : [];
      const tell = ({ or, ...text }: { what: string; because: string; or: string[]; test?: string }) => {
        const all = [...or, ...also, ...orDelay];
        const change = kind === "zoom" ? { control: kind, from: round3(top!.size), to: 1, unit: "times" } : { control: kind, from: round2(top!.degrees), to: 0, unit: "degrees" };
        causes.push({ ...text, basis, ...(all.length ? { or: all } : {}), ...(found!.constant && !orDelay.length && (kind === "zoom" || kind === "roll") ? { change } : {}) });
      };
      if (kind.startsWith("zoom")) {
        tell({
          what: `The picture is zoomed${{ zoom: "", "zoom+turn": " and shifted", "zoom+roll": " and rolled" }[kind] ?? ", rolled and shifted"}: everything is ${round2(top!.size)} times as large${top!.when}${kind === "zoom+turn" ? `, moved ${top!.drift}` : ""}.`,
          because: `One scale${kind === "zoom" ? " about the middle" : ""} puts ${points} where they are now. ${deep() ? "They lie at different distances, so a camera that moves closer would shift them by different amounts." : "Points at different distances would need different scales if the camera had moved closer."}`,
          or: [kind === "zoom" ? "The picture was cropped and enlarged instead of the lens being changed." : "The picture was cropped off its middle and enlarged.", ...(weak ? few : deep() || flat ? [] : ["The camera moved closer or away, if all fixed points are equally far from it."])],
          test: "Set the angle of view to that of the reference and compare again. If it is right already, look for a crop.",
        });
      } else if (kind.startsWith("roll")) {
        tell({ what: `The picture is rolled ${rolled(top!.degrees)}${top!.when}${kind === "roll" ? "" : `, and everything sits ${top!.drift}`}.`, because: `One turn about the middle puts ${points} where they are now.`, or: few });
      } else if (kind === "turn") {
        tell({ what: `The camera ${flat ? "is moved sideways" : "points elsewhere"}: everything sits ${top!.drift}${top!.when}.`, because: `${cap(points)} are shifted alike, near or far.`, or: ["The picture was cropped off its middle.", ...(deep() || flat ? [] : ["The camera moved sideways, if all fixed points are equally far from it."])], test: "Turn the camera back by that much and compare again." });
      } else {
        const way = found.closer !== undefined && !found.sideways ? (found.closer ? "closer" : "further away") : found.sideways && found.closer === undefined ? "sideways, up or down" : undefined;
        const each = found.moments[top!.i].pairs.map((p) => `"${p.id}" ${size(p.a) > 2 && found!.closer !== undefined ? `${round2(size(p.b) / size(p.a))} times` : where(sub(p.b, p.a))}`).slice(0, 4).join(", ");
        if (odd) causes.push({ what: `Only the fixed point "${odd}" is off${top!.when}.`, basis: "possible", because: `The other ${n - 1} stay where the reference has them (${each}).`, or: ["The camera was moved, and the other points are too far away to show it."], test: `Check that "${odd}" stands still, and that it was followed rightly.` });
        else if (cameraFits) causes.push({ what: `The fixed points are off by different amounts${top!.when}, although the camera data agree.`, basis: "possible", because: `No crop and no scale of the picture explains them (${each}).`, or: ["The camera data do not belong to this picture, and the camera was moved.", "Points that are called fixed were moved, or followed wrongly."], test: 'Name the points in "verify" as well: that shows whether the camera data fit the picture.' });
        else causes.push({ what: `The camera was moved, not zoomed${way ? `: it went ${way}` : ""}${top!.when}.`, basis: !found.sure || vague || orDelay.length ? "possible" : "likely", because: `The fixed points are off by different amounts (${each}). A zoom would change them all by one factor.`, or: [...(!way && found.closer !== undefined ? ["It moved towards the scene or sideways: points in more directions would tell which."] : []), ...(found.sure ? [] : ["The camera was turned, rolled and zoomed at once: a third fixed point would tell."]), "A point that is called fixed was moved, or followed wrongly.", ...also, ...orDelay], test: "Move the camera back, leave the angle of view alone, and compare the near and the far point again." });
        if (subject?.raw.verdict === "fail") notes.push("While the camera stands elsewhere, it cannot be told whether the subject is off by itself. Fix the camera first, then compare again.");
      }
      if (subject?.raw.verdict === "pass") notes.push("The subject itself sits right in the picture. Judged by it alone, this camera would have passed.");
    } else if (single && pointsOff && !cameraOff) {
      const { a, b } = spot!;
      const factor = size(a) > 3 ? size(b) / size(a) : undefined;
      causes.push({ what: `The fixed point "${spot!.id}" sits ${where(sub(b, a))}${when(spot!.t, moments.length)}${factor ? `, ${round2(factor)} times as far from the middle` : ""}, so the ${cameraFits ? "picture" : "camera"} is off.`, basis: "possible", because: "One fixed point cannot tell a zoom from a camera that moved.", or: cameraFits ? ["The camera data agree, so the finished picture was cropped, or the point was followed wrongly."] : ["The lens is zoomed, or the picture was cropped and enlarged.", ...(flat ? [] : ["The camera moved closer or away (dolly), with the same lens."]), "The camera turned or moved sideways.", ...orDelay], test: "Follow a second fixed point that is clearly nearer or further away." });
      if (!cameraFits) missing.push("A second fixed point at a clearly different distance: it tells a zoom from a camera that moved.");
    }

    // ---- The subject, with the camera's part taken out
    const world = boxParts.length > 0 && comparable && boxParts.every((p) => boxed && p === subject ? true : p.ref.world && p.cur.world) ? (boxed ? corners : boxParts) : [];
    if (shakeOnly || !subject) {
      // Nothing to say about it.
    } else if (world.length) {
      const w = peak(world.flatMap((p) => p.ref.times.filter((t) => !out(t)).flatMap((t) => { const [a, b] = [p.ref.world!(t), p.cur.world!(t + offset)]; return a && b ? [{ t, d: size(less(b, a)), v: less(b, a) }] : []; })), (x) => x.d);
      if (w && w.d > unitTol) {
        checks.push({ id: "subject-world", verdict: "fail", q: quantity(w.d, 0, re.unit, { t: w.t }), detail: `The subject itself is up to ${round3(w.d)} ${re.unit} away from its path in the world, at ${ms(w.t)}.` });
        causes.push({ what: `The subject itself moves differently in the scene: up to ${round3(w.d)} ${re.unit} off at ${ms(w.t)}.`, basis: "measured", because: `Both exports give its path in the world (${w.v.map((v, i) => `${"XYZ"[i]} ${signed(v, 3)}`).join(", ")}). ${cameraFits ? "The camera is right." : "This is apart from the camera."}` });
      } else if (w) checks.push({ id: "subject-world", verdict: "pass", q: quantity(w.d, 0, re.unit, { t: w.t }), detail: "The subject itself follows its path in the world." });
    } else {
      const subjectBad = fails("subject", "subject-size");
      const clear = pointsOff ? !!found && found.kind !== "moved" : fixed.length ? moments.length > 0 : cameraFits;
      const list = clear ? subjectLeft() : [];
      const w = peak(list, (x) => x.over);
      const mid = peak(list.filter((x) => x.p === subject), (x) => x.over);
      if (w && w.over > 0 && !(delay && !fixed.length)) {
        const calm = !pointsOff;
        const resized = boxed && mid && mid.over <= 0;
        const own = calm && !resized && !delay ? findDelay([channel(subject.ref.times, (t) => subject!.ref.at(t).at, (t) => subject!.cur.at(t + offset).at, tol)], floor / tol, prefer) : undefined;
        const grown = (t: number) => { const [a, b, i] = [boxAt("ref", t)!, boxAt("cur", t + shift)!, found ? found.moments.findIndex((m) => m.t === t) : -1]; return Math.hypot(b.w, b.h) / Math.hypot(a.w, a.h) / (i < 0 || calm ? 1 : Math.exp(found!.q[i][0])); };
        const x = resized ? w : mid ?? w;
        const sure = cameraFits && calm && 2 * spotOff <= size(x.d);
        if (delay && !calm) notes.push("With the time put right, the subject does not follow the camera's change. Compare again once the camera is on time.");
        else if (delay) notes.push("The subject does not share the delay of the camera. It may be on time in the scene: compare again once the camera is.");
        else causes.push({
          what: resized ? `The subject itself has another size: ${round2(grown(w.t))} times as large as it should be${when(w.t, list.length)}.` : own ? `The subject moves ${tooLate(own.ms)}; the camera is right.` : calm ? `The subject moved, not the camera: it sits ${where(x.d)}${when(x.t, list.length)}.` : subjectBad ? `The subject is off as well, apart from the camera: ${where(x.d)}${when(x.t, list.length)}.` : `The subject was moved too, which hides the wrong camera: without that it would sit ${where([-x.d[0], -x.d[1]])} of where it is${when(x.t, list.length)}.`,
          basis: sure ? "measured" : single || (calm && 2 * spotOff > size(x.d)) || (!calm && !cameraOff && !deep()) ? "possible" : "likely",
          because: calm ? (fixed.length ? `The fixed point${fixed.length > 1 ? "s stay" : " stays"} where the reference has ${fixed.length > 1 ? "them" : "it"}.${cameraFits ? " The camera data agree." : ""}` : "The camera data of both sides agree.") : "The camera change that explains the fixed points does not explain the subject.",
          ...(sure ? {} : { or: [calm ? "The camera moved sideways, and the fixed points are too far away to show it." : "The camera moved, and that shifts the subject more because it is nearer than the fixed points."], test: "Follow a fixed point as near to the camera as the subject." }),
        });
      } else if (subjectBad && !fixed.length && !cameraOff && !cameraFits && !delay && causes.length === 0 && ((subject.raw.worst?.off ?? 0) > tol || fails("subject-size"))) {
        const r = subject.raw.worst;
        const b = peak(boxes, (x) => x.off);
        causes.push({ what: r && r.off > tol ? `The subject sits ${where(sub(r.b, r.a))}${when(r.t, subject.raw.rows.length)}. Whether it or the camera moved is not known.` : "The subject has another size. Whether it, the lens or the distance changed is not known.", basis: "possible", because: `No point that stands still was given.${b && b.off > tol && b.a.w > 0 ? ` The subject is ${round2(b.b.w / b.a.w)} times as wide as in the reference.` : ""}`, or: ["The subject moved in the scene.", "The camera turned or moved.", "The picture was cropped or zoomed.", ...orDelay], test: "Follow two fixed points of the background, one near and one far, on both sides." });
        missing.push("Two or more fixed points at different distances. Without them a camera error and a subject error look the same.");
      }
      if (subject.raw.strayed.length && !causes.length) causes.push({ what: `The subject: ${lower(sayStray(subject.raw))}`, basis: "possible", because: "Where it was seen on both sides, it fits.", or: ["The subject moved in the scene.", "The camera did not follow it."], test: "Look at the frames of that moment." });
      if (subjectBad && cameraOff && !found) notes.push("Whether the subject is off by itself shows once the camera is right.");
    }
    if (shake) causes.push({ what: shake.b > shake.a ? `The ${fixed.length && fixed.includes(shake.p) ? "camera" : fixed.length ? "subject" : "picture"} shakes by ${pct(shake.b)} of the width; the reference by ${pct(shake.a)}.` : `The shake of the reference is missing: ${pct(shake.b)} of the width instead of ${pct(shake.a)}.`, basis: "measured", because: `Measured against a moving average of ${spec.smoothingMs} ms.${shakeOnly ? " The slow path fits." : ""}`, ...(fixed.length ? {} : { or: ["The subject shakes, not the camera.", "The points were followed unsteadily."] }), ...(shake.b > shake.a ? { test: "Check that it does not come from following the points: look at the frames." } : {}) });

    // Without a common clock, a path that only comes at another time is not a proven mistake.
    if (delay && !known) for (const c of checks) {
      const p = everyone().find((x) => x.tag === c.id);
      const part = ["camera-position", "camera-turn", "camera-lens"].indexOf(c.id);
      const fits = c.id === "timing" || (p ? compare(p.ref, p.cur, shift, tol, spec.maxGapMs).verdict !== "fail" : part >= 0 ? !off[part] : c.id === "cuts" ? !cutsNow.n : ["horizon", "subject-size"].includes(c.id) && causes.length === 1);
      if (fits && c.verdict === "fail") c.verdict = "unknown";
    }
    if (delay && !known) missing.push('The same "clock" in both exports: what happens at t = 0.');
    if (!both && causes.some((c) => c.basis !== "measured")) missing.push(`Camera data (position, rotation, angle of view) of ${!re.camera && !ce.camera ? "both sides" : !re.camera ? "the reference" : "the current state"}.`);
  }
  if (broken.length && !cropped) missing.unshift(`Camera data of the ${broken.map((s) => s.name).join(" and the ")} that fit its own picture. Check the direction the camera looks in, the axis of the angle of view, and the order x, y, z, w.`);
  const end = (s: Side) => Math.max(-Infinity, ...s.e.tracks.filter((t) => [...fixedIds, ...subjectIds(spec.subject)].includes(t.id)).map((t) => t.samples[t.samples.length - 1].t), s.e.camera?.samples[s.e.camera.samples.length - 1].t ?? -Infinity);
  if (end(cur) - offset - end(ref) > spec.maxGapMs) notes.push(`The current clip goes on for ${ms(end(cur) - offset - end(ref))} after the reference ends. That part was not compared.`);

  // ---- Numbers, pictures, answer
  Object.assign(data, {
    tolerance: tol, toleranceUnits: round3(unitTol), clocks: [re.clock, ce.clock], linedUpBy: offset, noiseFloor: round3(floor), ...(delay ? { delayMs: round2(delay.ms) } : {}),
    ...(found ? { explanation: { kind: found.kind, alsoFits: found.also, focalWidths: found.f === Infinity ? null : round3(found.f / 100), moments: found.moments.map((m, i) => ({ t: m.t, zoom: round3(Math.exp(found!.q[i][0])), rollDegrees: round3((found!.q[i][1] * 180) / Math.PI), right: round3(found!.q[i][2]), down: round3(found!.q[i][3]) })) } } : {}),
    tracks: pairs.map((p) => ({ id: p.id, asked: p.raw.asked, compared: p.raw.rows.length, lost: p.raw.lost, unseenInReference: p.raw.blind, firstOff: p.raw.first?.t ?? null, speed: { unit: "% of width per second", current: speedOf(p.cur), reference: speedOf(p.ref) }, rows: thin(p.raw.rows, 400).map((r) => ({ t: r.t, reference: r.a.map(round3), current: r.b.map(round3) })) })),
    ...(boxed ? { subjectBox: thin(boxes, 400).map((r) => ({ t: r.t, headroom: { current: round3(r.b.head), reference: round3(r.a.head) }, wide: { current: round3(r.b.w), reference: round3(r.a.w) }, high: { current: round3(r.b.h), reference: round3(r.a.h) } })) } : {}),
    shake: { windowMs: spec.smoothingMs, tracks: shakes.map((s) => ({ id: s.p.id, current: round3(s.b), reference: round3(s.a) })) },
    ...(raw ? { camera: thin(raw.rows, 400).map((r) => ({ t: r.t, away: round3(r.away), by: r.vec.map(round3), degrees: round3(r.turn), lens: r.lens.map(round3) })) } : {}),
  });
  const evidence: string[] = [];
  const save = async (name: string, png: Buffer) => evidence.push(await saveEvidence(ctx.outDir, `scene-camera-${name}`, png));
  const worst = peak(pairs.filter((p) => p.raw.worst), (p) => p.raw.worst!.off);
  if (worst) {
    await save("paths", await pathPicture(pairs, ref.half));
    const w = worst.raw.worst!;
    const k = Math.abs(w.b[1] - w.a[1]) > Math.abs(w.b[0] - w.a[0]) ? 1 : 0;
    const curve = (get: (r: Row) => P) => worst.raw.rows.map((r) => ({ t: r.t, value: get(r)[k] }));
    if (worst.raw.rows.length > 1) await save("curve", await curvePicture({ title: `"${worst.id}": ${k ? "down" : "right"} of the middle`, unit: "% of the width", reference: curve((r) => r.a), current: curve((r) => r.b), marks: worst.raw.first ? [{ t: worst.raw.first.t, label: "first off" }, { t: w.t, label: "furthest off" }] : [] }));
  }
  if (raw?.rows.length) await save("top", await topPicture(raw.rows, re.coordinates.up === "+Y" ? 2 : 1, re.unit));
  const film = await framesFilm(ctx, ref, cur, offset, worst?.raw, raw?.rows, pairs);
  const moments = Math.max(0, ...pairs.map((p) => p.raw.rows.length), raw?.rows.length ?? 0);
  // Outside the picture on both sides is no fault, but no fit was seen either.
  const nothing = !moments && verdictOf(checks) === "pass";
  const verdict = nothing ? "unknown" : verdictOf(checks);
  const good = checks.filter((c) => c.verdict === "pass").map((c) => c.id);
  const lead = good.includes("subject") && causes.length ? "The subject's place fits. " : good.some((id) => id.startsWith("fixed-")) && fixed.every((p) => good.includes(p.tag)) && fixed.length ? "The background fits. " : !cameraOff && good.includes("camera-position") && good.includes("camera-turn") ? "The camera stands and looks as it should. " : worst?.raw.first && worst.raw.rows.length > 1 && (worst.raw.end?.off ?? Infinity) <= tol ? "The end fits. " : "";
  const clockOnly = delay && !known && verdict === "unknown" && causes.length === 1;
  const headline = clockOnly ? `The path fits, but ${Math.abs(Math.round(delay!.ms))} ms ${delay!.ms > 0 ? "later" : "earlier"}. Whether that is a mistake stays open: the exports do not share a clock.` : broken.length && verdict !== "fail" ? checks.find((c) => c.id === `camera-data-${broken[0].name}`)!.detail : causes.length ? `${lead}${causes[0].what}` : nothing ? "Nothing was compared: what was named is outside the picture on both sides." : verdict === "pass" ? `The camera fits the reference at ${moments === 1 ? "the one moment" : `all ${moments} moments`} compared${worst ? ` (at most ${pct(worst.raw.worst!.off)} of the width off)` : ""}.` : checks.find((c) => c.verdict === "fail")?.detail ?? checks.find((c) => c.verdict === "unknown")?.detail ?? "Nothing could be compared.";
  return { verdict, headline, checks, causes, missing: [...new Set(missing)], evidence, notes: notes.slice(0, 3), ...(film ? { films: [film] } : {}), data };
}

const corners2 = (spec: CameraSpec): boolean => typeof spec.subject === "object";

/** Speed over real time between samples, never over frames. */
function speedOf(p: Path): { peak: number; mean: number } | null {
  const v = p.times.slice(1).flatMap((t, i) => { const [a, b] = [p.at(p.times[i]).at, p.at(t).at]; return a && b && p.at((p.times[i] + t) / 2).at ? [{ d: size(sub(b, a)), s: (t - p.times[i]) / 1000 }] : []; });
  return v.length ? { peak: round3(Math.max(...v.map((x) => x.d / x.s))), mean: round3(v.reduce((n, x) => n + x.d, 0) / v.reduce((n, x) => n + x.s, 0)) } : null;
}

const ENDS = "Compare a part in which the camera starts or stops: only there the two differ.";
const BLUE = "#0072e6";
const ORANGE = "#c25e00";
function drawPath(points: P[], color: string, dash: string): string {
  const end = points[points.length - 1];
  return `<polyline fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="${dash}" points="${points.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ")}"/>${points.length ? `<circle cx="${points[0][0].toFixed(1)}" cy="${points[0][1].toFixed(1)}" r="4" fill="#fff" stroke="${color}" stroke-width="2"/><circle cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="5" fill="${color}"/>` : ""}`;
}
const KEY = (title: string) => `${svgText(12, 20, title, { bold: true })}${svgText(12, 40, "reference (solid)", { color: BLUE })}${svgText(150, 40, "now (dashed)", { color: ORANGE })}${svgText(270, 40, "ring: start, dot: end")}`;

/** Where every point goes in the picture, reference and now. */
function pathPicture(pairs: { id: string; raw: Compared }[], half: P): Promise<Buffer> {
  const k = Math.min(7.6, 300 / half[1]);
  const [W, H] = [Math.max(460, Math.round(half[0] * 2 * k + 40)), Math.round(half[1] * 2 * k + 80)];
  const [cx, cy] = [W / 2, 56 + half[1] * k];
  const spot = (p: P): P => [cx + p[0] * k, cy + p[1] * k];
  // The same moment on both paths, joined: a late camera draws the same path, only this line shows it.
  const join = (r: Row) => { const [a, b] = [spot(r.a), spot(r.b)]; return `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="#111827" stroke-width="2"/>${svgText(b[0], b[1] + 18, ms(r.t), { size: 12 })}`; };
  const body = pairs.map(({ id, raw }) => { const r = thin(raw.rows, 300); return r.length ? drawPath(r.map((x) => spot(x.a)), BLUE, "") + drawPath(r.map((x) => spot(x.b)), ORANGE, "8 5") + svgText(spot(r[0].a)[0] + 8, spot(r[0].a)[1] - 8, id, { size: 12 }) + (raw.first ? join(raw.worst!) : "") : ""; });
  return svgPicture(W, H, `<rect x="${cx - half[0] * k}" y="${cy - half[1] * k}" width="${half[0] * 2 * k}" height="${half[1] * 2 * k}" fill="#f3f4f6" stroke="#6b7280"/>${body.join("")}${KEY("Paths in the picture")}`);
}

/** Both camera paths from above. */
function topPicture(rows: CamRow[], depth: 1 | 2, unit: string): Promise<Buffer> {
  const list = thin(rows, 300);
  const get = (s: CamSample): P => [s.position[0], s.position[depth]];
  const all = list.flatMap((r) => [get(r.a), get(r.b)]);
  const [lo, hi] = [0, 1].map((i) => [Math.min(...all.map((p) => p[i])), Math.max(...all.map((p) => p[i]))]);
  const k = 380 / Math.max(lo[1] - lo[0], hi[1] - hi[0], 1e-6);
  // Seen from above, away from the viewer is up on the page: -Z when Y is up, +Y when Z is up.
  const spot = (p: P): P => [260 + (p[0] - (lo[0] + lo[1]) / 2) * k, 270 + (p[1] - (hi[0] + hi[1]) / 2) * k * (depth === 2 ? 1 : -1)];
  return svgPicture(520, 500, `${drawPath(list.map((r) => spot(get(r.a))), BLUE, "")}${drawPath(list.map((r) => spot(get(r.b))), ORANGE, "8 5")}${KEY("The camera from above")}${svgText(12, 488, `The longer side is ${round3(380 / k)} ${unit}`, { size: 12 })}`);
}

/** Frames around the moment where the two part, next to each other. One pair in memory at a time. */
async function framesFilm(ctx: CheckContext, ref: Side, cur: Side, offset: number, raw: Compared | undefined, cams: CamRow[] | undefined, pairs: { id: string; ref: Path; cur: Path }[]): Promise<Film | undefined> {
  const [a, b] = [ref.e.frames, cur.e.frames];
  if (!a.length || !b.length) return undefined;
  const near = (list: typeof a, t: number) => peak(list, (f) => -Math.abs(f.t - t))!;
  const gap = Math.max(1, median(steps(a.map((f) => f.t))) ?? 1);
  const last = peak(cams ?? [], (r) => r.away + r.turn)?.t;
  const wish = uniq([a[0].t, ...(raw?.first ? [raw.first.t - gap, raw.first.t] : []), raw?.worst?.t ?? last ?? a[a.length - 1].t, a[a.length - 1].t].map((t) => near(a, t).t));
  const frames: Film["frames"] = [];
  let start = 0;
  for (const t of wish) {
    const [fa, fb] = [near(a, t), near(b, t + offset)];
    if (Math.abs(fb.t - t - offset) > ref.gap) continue;
    const load = async (s: Side, f: typeof fa) => {
      const r = await loadRaster(ctx, s.e.picturePath(f.image), `${cap(s.name)} frame at ${ms(f.t)}`);
      const p = s.e.picture!;
      if (Math.abs(r.width / r.height / (p.width / p.height) - 1) > 0.01) throw new InputError(`The ${s.name} frame at ${ms(f.t)} is ${r.width}x${r.height} px, but its export says the picture is ${p.width}x${p.height}.`);
      return r;
    };
    const [ra, rb] = [await load(ref, fa), await load(cur, fb)];
    const scale = ra.width / ref.e.picture!.width;
    const act = active(ref.e);
    // The mark is the reference's place in both pictures, so a point that left it is seen beside its box.
    const marks = ra.width === rb.width ? pairs.flatMap((p) => { const at = p.ref.at(t).at; return at && inside(at, ref.half, 0) ? [{ box: { x: (act.x + act.width * (0.5 + at[0] / 100)) * scale - 8, y: (act.y + act.height / 2 + (at[1] / 100) * act.width * ref.e.picture!.pixelAspect) * scale - 8, width: 16, height: 16 }, label: p.id }] : []; }) : [];
    if (raw?.worst && t === near(a, raw.worst.t).t) start = frames.length;
    frames.push({ label: ms(t), evidence: await saveEvidence(ctx.outDir, `scene-camera-frame-${frames.length + 1}`, await pairPicture({ label: `Reference, ${ms(fa.t)}`, raster: ra }, { label: `Now, ${ms(fb.t)}`, raster: rb }, marks)) });
  }
  return frames.length ? { title: "Reference and now (boxes: where the reference has each point)", frames, start } : undefined;
}
