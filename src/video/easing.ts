// Which easing a measured movement could have been made with. The answer is a list, not one name: at 30 frames a
// second several well-known curves lie closer together than a frame can tell apart, and then all of them are said.
import { round3 } from "./open.js";

type Curve = (x: number) => number;
export type Direction = "in" | "out" | "in-out";
export interface Family {
  id: string;
  style: string;
  direction?: Direction;
  f: Curve;
  /** Goes beyond its end before it settles, or before it starts. */
  beyond?: boolean;
}

const C = 1.70158;
const bounceOut: Curve = (x) => {
  const [n, d] = [7.5625, 2.75];
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x - 1.5 / d) ** 2 + 0.75;
  if (x < 2.5 / d) return n * (x - 2.25 / d) ** 2 + 0.9375;
  return n * (x - 2.625 / d) ** 2 + 0.984375;
};
const elasticOut: Curve = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 2 ** (-10 * x) * Math.sin(((x * 10 - 0.75) * 2 * Math.PI) / 3) + 1);

/** A CSS cubic-bezier as a function of time. */
export function bezier(x1: number, y1: number, x2: number, y2: number): Curve {
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  return (x) => {
    if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 24; i++) {
      const s = (lo + hi) / 2;
      if (at(x1, x2, s) < x) lo = s;
      else hi = s;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

const IN: Record<string, Curve> = {
  quad: (x) => x * x,
  cubic: (x) => x ** 3,
  quart: (x) => x ** 4,
  quint: (x) => x ** 5,
  sine: (x) => 1 - Math.cos((x * Math.PI) / 2),
  expo: (x) => (x <= 0 ? 0 : 2 ** (10 * x - 10)),
  circ: (x) => 1 - Math.sqrt(Math.max(0, 1 - x * x)),
  back: (x) => (C + 1) * x ** 3 - C * x * x,
  elastic: (x) => 1 - elasticOut(1 - x),
  bounce: (x) => 1 - bounceOut(1 - x),
};
const inOutBack: Curve = (x) => { const k = C * 1.525; return x < 0.5 ? ((2 * x) ** 2 * ((k + 1) * 2 * x - k)) / 2 : ((2 * x - 2) ** 2 * ((k + 1) * (2 * x - 2) + k) + 2) / 2; };

export const FAMILIES: Family[] = [{ id: "linear", style: "linear", f: (x) => x }];
for (const [style, f] of Object.entries(IN)) {
  const beyond = style === "back" || style === "elastic" ? { beyond: true } : {};
  FAMILIES.push({ id: `${style}-in`, style, direction: "in", f, ...beyond });
  FAMILIES.push({ id: `${style}-out`, style, direction: "out", f: (x) => 1 - f(1 - x), ...beyond });
  if (style !== "elastic" && style !== "bounce") FAMILIES.push({ id: `${style}-in-out`, style, direction: "in-out", f: style === "back" ? inOutBack : (x) => (x < 0.5 ? f(2 * x) / 2 : 1 - f(2 - 2 * x) / 2), ...beyond });
}
FAMILIES.push({ id: "css-ease", style: "css-ease", f: bezier(0.25, 0.1, 0.25, 1) }, { id: "css-ease-in", style: "css-ease-in", direction: "in", f: bezier(0.42, 0, 1, 1) }, { id: "css-ease-out", style: "css-ease-out", direction: "out", f: bezier(0, 0, 0.58, 1) }, { id: "css-ease-in-out", style: "css-ease-in-out", direction: "in-out", f: bezier(0.42, 0, 0.58, 1) }, { id: "css-material", style: "css-material", f: bezier(0.4, 0, 0.2, 1) });

/** The same curves as designers write them in CSS. They are up to 0.04 away from the formulas. */
const NAMED: Record<string, readonly [number, number, number, number]> = {
  "sine-in": [0.12, 0, 0.39, 0], "sine-out": [0.61, 1, 0.88, 1], "sine-in-out": [0.37, 0, 0.63, 1],
  "quad-in": [0.11, 0, 0.5, 0], "quad-out": [0.5, 1, 0.89, 1], "quad-in-out": [0.45, 0, 0.55, 1],
  "cubic-in": [0.32, 0, 0.67, 0], "cubic-out": [0.33, 1, 0.68, 1], "cubic-in-out": [0.65, 0, 0.35, 1],
  "quart-in": [0.5, 0, 0.75, 0], "quart-out": [0.25, 1, 0.5, 1], "quart-in-out": [0.76, 0, 0.24, 1],
  "quint-in": [0.64, 0, 0.78, 0], "quint-out": [0.22, 1, 0.36, 1], "quint-in-out": [0.83, 0, 0.17, 1],
  "expo-in": [0.7, 0, 0.84, 0], "expo-out": [0.16, 1, 0.3, 1], "expo-in-out": [0.87, 0, 0.13, 1],
  "circ-in": [0.55, 0, 1, 0.45], "circ-out": [0, 0.55, 0.45, 1], "circ-in-out": [0.85, 0, 0.15, 1],
  "back-in": [0.36, 0, 0.66, -0.56], "back-out": [0.34, 1.56, 0.64, 1], "back-in-out": [0.68, -0.6, 0.32, 1.6],
};
/** Looking a value up is much faster than solving for it, and the fit asks many thousand times. */
function tabled(f: Curve): Curve {
  const N = 800;
  const v = Float64Array.from({ length: N + 1 }, (_, i) => f(i / N));
  return (x) => { const i = Math.min(N - 1, Math.max(0, Math.floor(x * N))); return v[i] + (x * N - i) * (v[i + 1] - v[i]); };
}
/** Every way in which a curve is written: the formula and, under the same name, the CSS form. */
const FORMS: { id: string; f: Curve }[] = [...FAMILIES.map(({ id, f }) => ({ id, f: id.startsWith("css-") ? tabled(f) : f })), ...Object.entries(NAMED).map(([id, q]) => ({ id, f: tabled(bezier(...q)) }))];

export interface Fit {
  id: string;
  /** Root mean square distance from the measured points, as a share of the whole movement. */
  error: number;
  startMs: number;
  endMs: number;
  durationMs: number;
}
export interface EasingAnswer {
  verdict: "one" | "several" | "unknown";
  /** Closest curve. With "several" it is only the first of equals. */
  best?: Fit;
  /** Every other curve the points do not rule out. */
  alternatives: Fit[];
  /** What all the curves that remain have in common. */
  direction?: Direction | "even";
  /** Frames in which the thing was seen moving. */
  observations: number;
  /** How exact the points are, as a share of the movement. Curves closer than this cannot be told apart. */
  noise: number;
  why?: string;
}

/** Fewer moving frames than this fit almost any curve. */
export const LEAST_MOVING = 6;
/** Even the closest curve misses by more: none of the known ones. */
const MOST_ERROR = 0.025;

/** Least squares of p = a + b f, with the error left over. */
function solve(points: readonly { t: number; p: number }[], f: Curve, t0: number, t1: number): { a: number; b: number; error: number } {
  let [n, s, ss, y, sy, yy] = [0, 0, 0, 0, 0, 0];
  for (const q of points) {
    const v = q.t <= t0 ? 0 : q.t >= t1 ? 1 : f((q.t - t0) / (t1 - t0));
    n++; s += v; ss += v * v; y += q.p; sy += v * q.p; yy += q.p * q.p;
  }
  const d = n * ss - s * s;
  if (d < 1e-9) return { a: 0, b: 0, error: Infinity };
  const b = (n * sy - s * y) / d;
  const a = (y - b * s) / n;
  return { a, b, error: Math.sqrt(Math.max(0, (yy - a * y - b * sy) / n)) };
}

/**
 * `points`: progress 0 to 1 against time, with some rest at both ends if there was any.
 * `noise`: how far a point may be off, as a share of the movement.
 * `rest`: whether the thing was seen standing still before and after. Without it the limits are only a guess.
 */
export function fitEasing(points: readonly { t: number; p: number }[], noise: number, rest: { before: boolean; after: boolean }): EasingAnswer {
  const list = [...points].sort((a, b) => a.t - b.t);
  const moving = list.filter((q, i) => Math.abs(q.p - (list[i - 1] ?? q).p) > 2 * noise || Math.abs((list[i + 1] ?? q).p - q.p) > 2 * noise);
  const base = { alternatives: [], observations: moving.length, noise: round3(noise) };
  if (moving.length < LEAST_MOVING) return { verdict: "unknown", ...base, why: `Only ${moving.length} frames show it moving. At least ${LEAST_MOVING} are needed to tell curves apart: record at a higher frame rate, or slow it down.` };
  if (noise > 0.03) return { verdict: "unknown", ...base, why: "It moves so little that the shape of the movement is lost in the measuring error." };
  const gap = Math.max(...list.slice(1).map((q, i) => q.t - list[i].t));
  const [m0, m1] = [moving[0].t, moving[moving.length - 1].t];
  const span = m1 - m0;
  // A slow start or end moves less than a pixel for a while, so the true limits can lie well outside.
  const wide = { lo: Math.max(list[0].t - gap, m0 - 0.9 * span), hi: Math.min(list[list.length - 1].t + gap, m1 + 0.9 * span) };
  const fits: Fit[] = [];
  for (const fam of FORMS) {
    let best = { t0: m0, t1: m1, e: Infinity };
    const test = (t0: number, t1: number) => {
      if (t0 < wide.lo - 0.01 || t1 > wide.hi + 0.01 || t1 - t0 < 0.4 * span) return;
      const s = solve(list, fam.f, t0, t1);
      if (s.b > 0 && s.error < best.e) best = { t0, t1, e: s.error };
    };
    const N = 11;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) test(wide.lo + ((m0 + 0.3 * span - wide.lo) * i) / N, wide.hi - ((wide.hi - m1 + 0.3 * span) * j) / N);
    for (let step = 0.08 * span; step > 0.0008 * span; step *= 0.6) for (let round = 0; round < 3; round++) {
      const at = best;
      for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) test(at.t0 + i * step, at.t1 + j * step);
      if (at === best) break;
    }
    if (best.e < Infinity) fits.push({ id: fam.id, error: Math.round(best.e * 1e5) / 1e5, startMs: round3(best.t0), endMs: round3(best.t1), durationMs: round3(best.t1 - best.t0) });
  }
  fits.sort((a, b) => a.error - b.error);
  // One name, one answer: the form that fits better.
  for (let i = fits.length - 1; i > 0; i--) if (fits.findIndex((x) => x.id === fits[i].id) < i) fits.splice(i, 1);
  const best = fits[0];
  if (!best || best.error > Math.max(MOST_ERROR, 1.5 * noise)) return { verdict: "unknown", ...base, alternatives: fits.slice(0, 2), why: "None of the known curves fits. It may be several movements in one, a curve drawn by hand, or a simulation." };
  // The points themselves say how noisy they are: a curve is ruled out when it misses clearly more than the best.
  const room = Math.max(1.6 * best.error, best.error + 0.6 * noise, 0.0015);
  const left = fits.filter((f) => f.error <= room);
  const ways = new Set(left.map((f) => FAMILIES.find((x) => x.id === f.id)!).map((f) => (f.id === "css-ease" || f.id === "css-material" ? "out" : f.direction ?? "even")));
  const open = !rest.before || !rest.after;
  // Closest, but it misses by more than the points are off: something else can be the truth.
  const loose = best.error > Math.max(0.0035, 4 * noise);
  return {
    verdict: left.length === 1 && !open && !loose ? "one" : "several",
    best,
    ...base,
    alternatives: left.slice(1),
    ...(ways.size === 1 ? { direction: [...ways][0] } : {}),
    ...(open ? { why: `It was not seen standing still ${!rest.before && !rest.after ? "before or after" : rest.before ? "after" : "before"} the movement, so it can be part of a longer one.` } : loose ? { why: "This is the closest known curve, and it does not fit exactly." } : {}),
  };
}

const ROBLOX: Record<string, string> = { linear: "Linear", sine: "Sine", quad: "Quad", cubic: "Cubic", quart: "Quart", quint: "Quint", expo: "Exponential", circ: "Circular", back: "Back", bounce: "Bounce", elastic: "Elastic" };
const POWER: Record<string, number> = { quad: 2, cubic: 3, quart: 4, quint: 5 };

export const cssOf = (id: string): string | undefined => (id === "linear" ? "linear" : id === "css-material" ? "cubic-bezier(0.4, 0, 0.2, 1)" : id.startsWith("css-") ? id.slice(4) : NAMED[id] ? `cubic-bezier(${NAMED[id].join(", ")})` : undefined);

/** The same curve written for each program. These are suggestions made from the fit, not something seen in the video. */
export function writeAs(fit: Fit): { css?: string; js?: string; roblox?: string; blender?: string; three?: string; note?: string } {
  const fam = FAMILIES.find((f) => f.id === fit.id)!;
  const s = round3(fit.durationMs / 1000);
  const css = cssOf(fit.id);
  const js = jsOf(fam);
  if (fam.style.startsWith("css-")) return { css: `${Math.round(fit.durationMs)}ms ${css}`, note: "Roblox and Blender have no curve of this name. Sine or Quad with the same direction is the nearest there." };
  const dir = fam.direction === "in" ? "In" : fam.direction === "in-out" ? "InOut" : "Out";
  return {
    ...(css ? { css: `${Math.round(fit.durationMs)}ms ${css}` } : {}),
    ...(js ? { js, three: `const x = Math.min(1, clock / ${s}); object.position.lerpVectors(from, to, (${js})(x));` } : {}),
    roblox: `TweenInfo.new(${s}, Enum.EasingStyle.${ROBLOX[fam.style]}, Enum.EasingDirection.${dir})`,
    blender: fam.style === "linear" ? "interpolation = 'LINEAR'" : `interpolation = '${fam.style.toUpperCase()}', easing = 'EASE_${dir === "InOut" ? "IN_OUT" : dir.toUpperCase()}'`,
  };
}
function jsOf(f: Family): string | undefined {
  if (f.style === "linear") return "x => x";
  const n = POWER[f.style];
  const single = n ? (v: string) => `(${v}) ** ${n}` : f.style === "sine" ? (v: string) => `1 - Math.cos((${v}) * Math.PI / 2)` : f.style === "expo" ? (v: string) => `2 ** (10 * (${v}) - 10)` : f.style === "circ" ? (v: string) => `1 - Math.sqrt(1 - (${v}) ** 2)` : undefined;
  if (!single) return undefined;
  if (f.direction === "in") return `x => ${single("x")}`;
  if (f.direction === "out") return `x => 1 - (${single("1 - x")})`;
  return `x => x < 0.5 ? (${single("2 * x")}) / 2 : 1 - (${single("2 - 2 * x")}) / 2`;
}
