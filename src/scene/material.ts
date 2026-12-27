// The material inspector: base colour, repeated pattern, finish and relief of one named surface.
//
// They hide each other: a darker light looks like darker paint, a larger lamp like a rougher surface, a
// painted groove like a real one. So each is read where the others cannot reach it: colour against a card in
// the same picture, the pattern without slow shading, the highlight against a control ball, relief from two lights.
import { z } from "zod";
import { InputError } from "../capture.js";
import { saveEvidence } from "../checks/evidence.js";
import type { CheckContext } from "../checks/page.js";
import { round2 } from "../checks/verdict.js";
import type { Rect } from "../types.js";
import { finite, idSchema, loadRaster, median, pairPicture, quantile, quantity, round3, svgPicture, svgText, unitSchema, verdictOf, type Cause, type Quantity, type Raster, type SceneCheck, type SceneOutcome } from "./common.js";
import { boxSchema, chroma, cssOf, decoder, displaySchema, linePicture, lum, measurePatch, roundingStops, sayStops, tintWord, TOO_MANY_CLIPPED, type Display, type Patch, type RGB } from "./light.js";

const ballSchema = z.union([z.object({ x: finite, y: finite, r: finite.min(6) }).strict(), boxSchema]);
const sideSchema = z
  .object({
    image: z.string().min(1).max(400),
    /** A flat piece of the surface that faces the camera, the same piece on both sides. */
    swatch: boxSchema.optional(),
    /** Boxes in the picture that something else covers. */
    covered: z.array(boxSchema).max(8).default([]),
    /** A neutral (grey or white) card in the same light. */
    card: boxSchema.optional(),
    /** A ball with this surface, and a second one that is the same on both sides. */
    ball: ballSchema.optional(),
    control: ballSchema.optional(),
    /** Rendered without any light: base colour only. */
    unlit: z.boolean().default(false),
    /** How many px one scene unit takes on the swatch. */
    pxPerUnit: finite.positive().optional(),
  })
  .strict();
type Side = z.infer<typeof sideSchema>;

export const materialSchema = z
  .object({
    version: z.literal(1),
    op: z.literal("material"),
    display: displaySchema.optional(),
    unit: unitSchema.default("unit"),
    setups: z.array(z.object({ id: idSchema, /** Where the light stands, in a short word. */ light: idSchema.optional(), reference: sideSchema, current: sideSchema }).strict()).min(1).max(4),
    /** What has to be compared. Without one of them there is no pass. */
    need: z.array(z.enum(["colour", "pattern", "finish", "relief"])).max(4).default([]),
    tolerances: z
      .object({
        /** Base colour, per channel, as a share of its strongest channel. */
        colour: z.number().min(0.01).max(1).default(0.06),
        /** Distance between repeats, highlight width and relief, as shares. */
        period: z.number().min(0.005).max(0.5).default(0.03),
        width: z.number().min(0.02).max(1).default(0.12),
        relief: z.number().min(0.05).max(1).default(0.3),
        angleDeg: z.number().min(1).max(45).default(4),
        stops: z.number().min(0.02).max(2).default(0.1),
      })
      .strict()
      .prefault({}),
  })
  .strict();
export type MaterialSpec = z.infer<typeof materialSchema>;

// ---- Arithmetic --------------------------------------------------------------------------------------

/** Weights of a few basis functions that come closest to the values (normal equations, small ridge). */
function solve(rows: readonly (readonly number[])[], values: ArrayLike<number>, use: (i: number) => boolean): number[] {
  const n = rows[0]?.length ?? 0;
  const m = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
  rows.forEach((r, i) => {
    if (use(i)) for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) m[a][b] += r[a] * r[b];
      m[a][n] += r[a] * values[i];
    }
  });
  for (let a = 0; a < n; a++) m[a][a] += 1e-9 * (m[a][a] + 1);
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const f = m[b][a] / m[a][a];
      for (let c = a; c <= n; c++) m[b][c] -= f * m[a][c];
    }
  }
  const w = new Array<number>(n).fill(0);
  for (let a = n - 1; a >= 0; a--) w[a] = (m[a][n] - m[a].reduce((s, v, b) => (b > a && b < n ? s + v * w[b] : s), 0)) / m[a][a];
  return w;
}

/** The whole px of a box, rounded as measurePatch rounds them, so that no box that was let through reads past its picture. */
const wholePx = (b: Rect): [number, number, number, number] => [Math.round(b.x), Math.round(b.y), Math.round(b.x + b.width) - Math.round(b.x), Math.round(b.y + b.height) - Math.round(b.y)];

/** A swatch on a grid of at most 1024 px a side, as log light: shading that multiplies becomes something that adds. */
interface Field {
  w: number;
  h: number;
  /** Picture px per grid px. */
  f: number;
  log: Float32Array[];
  lin: Float32Array[];
  ok: Uint8Array;
  /** Share of the open px that are burnt out. */
  clipped: number;
}

function readField(r: Raster, box: Rect, covered: readonly Rect[], display?: Display): Field {
  const at = Float64Array.from({ length: 256 }, (_, v) => decoder(display)(v));
  const [x0, y0, bw, bh] = wholePx(box);
  const f = Math.ceil(Math.max(bw, bh) / 1024);
  const [w, h] = [Math.max(1, Math.floor(bw / f)), Math.max(1, Math.floor(bh / f))];
  const out: Field = { w, h, f, log: [0, 1, 2].map(() => new Float32Array(w * h)), lin: [0, 1, 2].map(() => new Float32Array(w * h)), ok: new Uint8Array(w * h), clipped: 0 };
  let [open, burnt] = [0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [px, py] = [x0 + x * f, y0 + y * f];
      if (covered.some((c) => px + f > c.x && px < c.x + c.width && py + f > c.y && py < c.y + c.height)) continue;
      const s = [0, 0, 0];
      let clear = false;
      let hot = 0;
      for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
        const p = ((py + j) * r.width + px + i) * 4;
        if (r.data[p + 3] < 250) clear = true;
        if (Math.max(r.data[p], r.data[p + 1], r.data[p + 2]) >= 254) hot++;
        for (let c = 0; c < 3; c++) s[c] += at[r.data[p + c]];
      }
      if (clear) continue;
      open++;
      burnt += hot / (f * f);
      const k = y * w + x;
      out.ok[k] = 1;
      for (let c = 0; c < 3; c++) {
        out.lin[c][k] = s[c] / (f * f);
        // The floor keeps rounding noise in near-black from looking like a pattern.
        out.log[c][k] = Math.log2(s[c] / (f * f) + 0.004);
      }
    }
  }
  out.clipped = open ? burnt / open : 0;
  return out;
}

/** Below this spread, in stops, a line of the swatch is called even. */
const EVEN = 0.05;

export interface Axis {
  kind: "even" | "irregular" | "regular";
  /** px of the picture. */
  period?: number;
  /** How far the period may be off, px: a part of a px, shared by all the repeats it was read over. */
  error: number;
  /** Other distances that nearly fit, px. */
  also: number[];
  score: number;
  /** Share of the lines that are not even, and of the places on those lines that show the repeat. */
  lines: number;
  share: number;
  curve: { x: number; y: number }[];
}

/**
 * Distance between repeats along rows (or columns). Every line is held against itself moved by each lag,
 * and a middle result of all lines counts. So an object over some lines, or a slanted pattern, does no harm.
 */
export function repeatOf(field: Pick<Field, "w" | "h" | "f" | "log" | "ok">, along: "x" | "y"): Axis {
  const { w, h } = field;
  const [n, m] = along === "x" ? [w, h] : [h, w];
  const last = Math.floor(n / 3);
  const none = (kind: Axis["kind"]): Axis => ({ kind, error: 0, also: [], score: 0, lines: 0, share: 0, curve: [] });
  if (last < 4) return none("irregular");
  const basis = Array.from({ length: n }, (_, i) => { const u = (2 * i) / (n - 1) - 1; return [1, u, u * u]; });
  const step = Math.max(1, Math.floor(m / 48));
  const rows: number[][] = [];
  const kept: Float64Array[][] = [];
  let looked = 0;
  for (let l = Math.floor(step / 2); l < m; l += step) {
    const at = (i: number) => (along === "x" ? l * w + i : i * w + l);
    let valid = 0;
    for (let i = 0; i < n; i++) valid += field.ok[at(i)];
    if (valid < n * 0.4) continue;
    looked++;
    let spread = 0;
    const lines = field.log.map((c) => {
      const v = Float64Array.from({ length: n }, (_, i) => c[at(i)]);
      const k = solve(basis, v, (i) => !!field.ok[at(i)]);
      for (let i = 0; i < n; i++) {
        v[i] = field.ok[at(i)] ? v[i] - k[0] - k[1] * basis[i][1] - k[2] * basis[i][2] : NaN;
        if (field.ok[at(i)]) spread += v[i] * v[i];
      }
      return v;
    });
    if (Math.sqrt(spread / (3 * valid)) < EVEN) continue;
    const r = new Array<number>(last + 2).fill(0);
    // Running sums of the squares: on a line without gaps only the products are left to add up.
    const sums = lines.map((v) => v.reduce((s, x, i) => { s[i + 1] = s[i] + x * x; return s; }, new Float64Array(n + 1)));
    for (let lag = 1; lag <= last + 1; lag++) {
      let [ab, aa, bb] = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        const v = lines[c];
        if (valid === n) {
          for (let i = 0; i + lag < n; i++) ab += v[i] * v[i + lag];
          aa += sums[c][n - lag];
          bb += sums[c][n] - sums[c][lag];
        } else for (let i = 0; i + lag < n; i++) {
          const p = v[i] * v[i + lag];
          if (p !== p) continue;
          ab += p;
          aa += v[i] * v[i];
          bb += v[i + lag] * v[i + lag];
        }
      }
      r[lag] = aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
    }
    rows.push(r);
    kept.push(lines);
  }
  if (!looked) return none("irregular");
  if (rows.length < Math.max(2, looked * 0.15)) return none("even");
  const R = Array.from({ length: last + 2 }, (_, lag) => (lag ? (quantile(rows.map((r) => r[lag]), 0.65) as number) : 1));
  const curve = R.slice(0, last + 1).map((y, x) => ({ x: x * field.f, y: round3(y) }));
  const peaks: { lag: number; v: number }[] = [];
  /** Too weak for a repeat of their own: stripes that come back in another colour. */
  const hints: { lag: number; v: number }[] = [];
  let low = 1;
  for (let k = 2; k <= last; k++) {
    low = Math.min(low, R[k - 1]);
    if (k >= 3 && R[k] >= R[k - 1] && R[k] > R[k + 1] && R[k] >= 0.15 && R[k] - low >= 0.25) {
      const bend = R[k - 1] - 2 * R[k] + R[k + 1];
      // A repeat of 8.6 px falls between two lags, one of 17.2 px nearly on one. The true height follows
      // from both neighbours, because the curve falls off beside a repeat as it does beside lag 0.
      const v = Math.min(1, Math.max(R[k], (R[k] + Math.max(R[k - 1], R[k + 1])) / (1 + Math.max(0, R[1]))));
      (v >= 0.45 ? peaks : hints).push({ lag: k + (bend < 0 ? (R[k - 1] - R[k + 1]) / (2 * bend) : 0), v });
    }
  }
  const best = Math.max(...peaks.map((p) => p.v));
  const first = peaks.find((p) => p.v >= best - 0.1);
  if (!first) return { ...none("irregular"), curve };
  // Later repeats fix the distance better than the first one.
  let period = first.lag;
  let error = 0.35;
  for (let i = 2; i * period <= last + 1; i++) {
    const near = peaks.find((p) => Math.abs(p.lag - i * period) < Math.max(1.2, 0.12 * period));
    if (!near) break;
    period = near.lag / i;
    error = 0.35 / i;
  }
  const whole = (q: number) => Math.abs(q - Math.round(q)) < 0.1;
  const also = [...[...hints, ...peaks].filter((p) => p.lag < first.lag * 0.9 && whole(period / p.lag)).map((p) => period / Math.round(period / p.lag)), ...peaks.filter((p) => p.lag > period * 1.5 && p.v > first.v + 0.03 && whole(p.lag / period)).slice(0, 1).map((p) => period * Math.round(p.lag / period))].map((v) => v * field.f);
  // One repeat after the other: where it is covered, the lines are flat.
  const lag = Math.max(2, Math.round(period));
  const steps = kept.flatMap((lines) => Array.from({ length: Math.floor(n / lag) }, (_, k) => {
    const parts = lines.map((v) => [...v.subarray(k * lag, (k + 1) * lag)].filter((x) => x === x));
    // What was declared as covered, or is see-through, counts neither way.
    if (parts[0].length < 0.7 * lag) return -1;
    return Math.sqrt(parts.reduce((sum, w) => {
      const mean = w.reduce((p, x) => p + x, 0) / w.length;
      return sum + w.reduce((p, x) => p + (x - mean) ** 2, 0) / w.length;
    }, 0));
  })).filter((x) => x >= 0);
  const full = quantile(steps, 0.9) ?? 0;
  return { kind: "regular", period: period * field.f, error: error * field.f, also, score: first.v, lines: rows.length / looked, share: steps.length ? steps.filter((v) => v > 0.4 * full).length / steps.length : 0, curve };
}

/** Directions of the brightness steps, degrees: 0 means they follow each other along x. */
function directionsOf({ w, h, ok, log }: Pick<Field, "w" | "h" | "log" | "ok">): { one?: number; /** Of two that cross at right angles, the one nearer to x: -45 to 45. */ two?: number } {
  let [all, x2, y2, x4, y4] = [0, 0, 0, 0, 0];
  for (const c of log) for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
    if (!(ok[i - 1] && ok[i + 1] && ok[i - w] && ok[i + w] && ok[i - w - 1] && ok[i - w + 1] && ok[i + w - 1] && ok[i + w + 1])) continue;
    const [a, b, d, e] = [c[i - w - 1], c[i - w + 1], c[i + w - 1], c[i + w + 1]];
    const gx = 3 * (b - a + e - d) + 10 * (c[i + 1] - c[i - 1]);
    const gy = 3 * (d - a + e - b) + 10 * (c[i + w] - c[i - w]);
    const [g, p, q] = [gx * gx + gy * gy, gx * gx - gy * gy, 2 * gx * gy];
    if (!g) continue;
    all += g;
    x2 += p;
    y2 += q;
    // Doubled angles make both ends of a line one direction, doubled again both lines of a cross.
    x4 += (p * p - q * q) / g;
    y4 += (2 * p * q) / g;
  }
  if (!all) return {};
  const deg = (Math.atan2(y2, x2) * 90) / Math.PI;
  if (Math.hypot(x2, y2) / all >= 0.55) return { one: deg <= -89.999 ? 90 : deg };
  return Math.hypot(x4, y4) / all >= 0.4 ? { two: (Math.atan2(y4, x4) * 45) / Math.PI } : {};
}

/** Difference of two directions that have no front end, -90 to 90. */
export const turnBetween = (now: number, ref: number): number => {
  const d = (((now - ref) % 180) + 180) % 180;
  return d > 90 ? d - 180 : d;
};

interface Pattern {
  kind: Axis["kind"];
  x: Axis;
  y: Axis;
  /** Stripes: the direction across them. */
  angle?: number;
  /** Grids: how far they are turned. */
  grid?: number;
  /** Share of the swatch that shows the repeat. */
  share: number;
  /** Across the stripes, px. Only with one direction. */
  period?: number;
  error: number;
  also: number[];
}

function patternOf(f: Field): Pattern {
  const [x, y] = [repeatOf(f, "x"), repeatOf(f, "y")];
  const base = { x, y, also: [] as number[], error: 0, share: 1 };
  if (x.kind === "even" && y.kind === "even") return { ...base, kind: "even" };
  const { one: angle, two: grid } = directionsOf(f);
  if (angle !== undefined) {
    // Read along the axis that crosses the stripes more steeply, then corrected for the slant.
    const a = (angle * Math.PI) / 180;
    const steep = Math.abs(Math.cos(a)) >= Math.abs(Math.sin(a));
    const axis = steep ? x : y;
    const share = axis.share * axis.lines;
    if (axis.period === undefined || share < 0.5) return { ...base, kind: "irregular", angle, share };
    const k = Math.abs(steep ? Math.cos(a) : Math.sin(a));
    // The readings along both axes give the slant better than the brightness steps do.
    const both = x.period && y.period ? 1 / Math.hypot(1 / x.period, 1 / y.period) / axis.period : k;
    const slant = Math.abs(both - k) < 0.06 ? both : k;
    return { ...base, kind: "regular", angle, share, period: axis.period * slant, error: axis.error * slant, also: axis.also.map((v) => v * slant) };
  }
  // A grid is even along its joints, so lines without any step say nothing about covered places.
  const share = Math.min(...[x, y].map((a) => (a.kind === "regular" ? a.share : 1)));
  return { ...base, kind: (x.kind === "regular" || y.kind === "regular") && share >= 0.5 ? "regular" : "irregular", share, ...(grid === undefined ? {} : { grid }) };
}

// ---- Colours, and place by place --------------------------------------------------------------------------

/**
 * Light held against the card, as cube roots: there, equal steps look about equally large. Two rules of
 * thumb go with it. Within SAME_COLOUR it may be one colour in noise, and SEEN is a difference one sees at a glance.
 */
const eye = (v: number) => Math.cbrt(v + 0.002);
const SAME_COLOUR = 0.1;
const SEEN = 0.06;

function eyed(f: Field, card?: Patch): Float32Array[] {
  return f.lin.map((l, c) => l.map((v, i) => (f.ok[i] ? eye(v / Math.max(1e-6, card?.rgb[c] ?? 1)) : NaN)));
}

/** Px spread over the whole field, about `want` of them. The step never fits the width, or it would see some columns only. */
function spread(f: Pick<Field, "w" | "h">, want: number): number[] {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  let step = Math.max(1, Math.round((f.w * f.h) / want));
  while (gcd(step, f.w) > 1) step++;
  return Array.from({ length: Math.floor((f.w * f.h - 1) / step) + 1 }, (_, k) => k * step);
}

const apart = (a: RGB, b: RGB) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const mean = (l: RGB[]): RGB => [0, 1, 2].map((c) => l.reduce((s, v) => s + v[c], 0) / Math.max(1, l.length)) as RGB;

/** One colour of the surface on both sides, linear light, and the share of the swatch that has it. */
interface Shade {
  ref?: RGB;
  cur?: RGB;
  was: number;
  is: number;
}
interface Look {
  field: Field;
  pattern: Pattern;
  eye: Float32Array[];
}

/**
 * The colours of both swatches, matched. They are looked for in both at once, so a colour that is there
 * twice is never taken for another one. `blend`: only the mean colour, for a surface whose shading differs.
 */
function coloursOf(ref: Look, cur: Look, blend: boolean): Shade[] {
  const both = [ref, cur].map(({ field: f, eye: e }) => {
    const at = (i: number): RGB => [e[0][i], e[1][i], e[2][i]];
    const lin = (i: number): RGB => [f.lin[0][i], f.lin[1][i], f.lin[2][i]];
    const open = spread(f, 20_000).filter((i) => f.ok[i]);
    // A px on an edge is a mix of two colours. Even ones have an equal neighbour beside and above or below them.
    const like = (i: number, j: number) => apart(at(i), at(j)) < 0.4 * SAME_COLOUR;
    const even = open.filter((i) => i % f.w && (i + 1) % f.w && i >= f.w && i + f.w < f.w * f.h && (like(i, i - 1) || like(i, i + 1)) && (like(i, i - f.w) || like(i, i + f.w)));
    return { at, lin, open, px: (even.length > 0.2 * open.length ? even : open).map((i) => ({ i, q: at(i) })) };
  });
  if (blend) return [{ ref: mean(both[0].open.map(both[0].lin)), cur: mean(both[1].open.map(both[1].lin)), was: 1, is: 1 }];
  // The densest colour first, then the densest of what is left.
  const starts: RGB[] = [];
  let rest = both.flatMap((b) => b.px.map((p) => ({ q: p.q, part: 1 / b.px.length })));
  while (starts.length < 8 && rest.length) {
    const cells = new Map<string, { n: number; q: RGB }>();
    for (const p of rest) {
      const key = p.q.map((v) => Math.round((2 * v) / SAME_COLOUR)).join();
      const cell = cells.get(key) ?? { n: 0, q: p.q };
      cell.n += p.part;
      cells.set(key, cell);
    }
    let q = [...cells.values()].reduce((a, b) => (b.n > a.n ? b : a)).q;
    for (let k = 0; k < 3; k++) q = mean(rest.filter((p) => apart(p.q, q) < SAME_COLOUR).map((p) => p.q));
    const near = rest.filter((p) => apart(p.q, q) < SAME_COLOUR);
    if (near.reduce((s, p) => s + p.part, 0) < 0.03) break;
    starts.push(q);
    rest = rest.filter((p) => apart(p.q, q) >= SAME_COLOUR);
  }
  const nearest = (q: RGB, list: (RGB | undefined)[], within: number) => list.reduce((b, c, i) => { const d = c ? apart(q, c) : 9; return d < b.d ? { i, d } : b; }, { i: -1, d: within }).i;
  const found = both.map((b) => {
    let list: (RGB | undefined)[] = starts;
    let groups: number[][] = [];
    for (let k = 0; k < 4; k++) {
      groups = starts.map(() => []);
      const now = list;
      b.px.forEach((p, i) => groups[nearest(p.q, now, SAME_COLOUR)]?.push(i));
      list = groups.map((g) => (g.length > 0.01 * b.px.length ? mean(g.map((i) => b.px[i].q)) : undefined));
    }
    return starts.map((_, s) => (list[s] ? { q: list[s] as RGB, lin: mean(groups[s].map((i) => b.lin(b.px[i].i))), part: groups[s].length / b.px.length } : undefined));
  });
  const [R, C] = found.map((l) => l.flatMap((x) => x ?? []).sort((a, b) => b.part - a.part).slice(0, 6));
  let pairs = starts.map((_, s) => ({ a: found[0][s], b: found[1][s] }));
  if (pairs.some((p) => !p.a || !p.b)) {
    // Something changed. The matching with the smallest changes in total is the likeliest.
    let best = { cost: Infinity, to: [] as number[] };
    const go = (i: number, to: number[], cost: number) => {
      if (cost >= best.cost) return;
      if (i === R.length) return void (best = { cost, to });
      C.forEach((c, k) => { if (!to.includes(k)) go(i + 1, [...to, k], cost + R[i].q.reduce((s, v, j) => s + (v - c.q[j]) ** 2, 0) + (R[i].part - c.part) ** 2); });
      if (R.length - i > C.length - to.filter((k) => k >= 0).length) go(i + 1, [...to, -1], cost + 0.5);
    };
    go(0, [], 0);
    pairs = [...R.map((a, i) => ({ a, b: C[best.to[i]] })), ...C.filter((_, k) => !best.to.includes(k)).map((b) => ({ a: undefined, b }))];
  }
  // Shares over whole repeats, or the rest of a stripe would count twice.
  const share = [ref, cur].map(({ field: f, pattern: p }, s) => {
    const list = pairs.map((x) => (s ? x.b : x.a)?.q);
    const whole = (n: number, step = n * f.f) => Math.round((Math.floor((n * f.f) / step + 0.01) * step) / f.f);
    const [w, h] = [whole(f.w, p.x.period), whole(f.h, p.y.period)];
    const px = spread(f, 70_000).filter((i) => f.ok[i] && i % f.w < w && i < h * f.w);
    const n = pairs.map(() => 0);
    for (const i of px) { const at = nearest(both[s].at(i), list, 1.5 * SAME_COLOUR); if (at >= 0) n[at]++; }
    return n.map((v) => v / Math.max(1, px.length));
  });
  return pairs.map((p, i) => ({ ref: p.a?.lin, cur: p.b?.lin, was: share[0][i], is: share[1][i] }));
}

/** The mean of each px and its eight neighbours. A px next to a gap has none. */
function soften(l: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(l.length);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const [up, down, left, right] = [y ? -w : 0, y < h - 1 ? w : 0, x ? -1 : 0, x < w - 1 ? 1 : 0];
    out[i] = (l[i + up + left] + l[i + up] + l[i + up + right] + l[i + left] + l[i] + l[i + right] + l[i + down + left] + l[i + down] + l[i + down + right]) / 9;
  }
  return out;
}

/** How the two swatches lie on each other. */
interface Fit {
  /** Px of the current swatch for one of the reference, sideways and downwards. */
  k: [number, number];
  /** The directions in which the pattern repeats. */
  repeats: { x: number; y: number; period: number }[];
  /** Its direction could not be read, as with round dots. */
  blind: boolean;
  /** Why its place cannot be judged. */
  loose?: string;
}

/**
 * Both swatches laid on each other and compared place by place, with the pattern moved to where it fits best.
 * `off` is the share that looks different, `area` the share of 5x5 fields in which that happens. `slow`: a soft
 * change of brightness across the swatch explains it. `seen` is the share that could be compared. `moved` is per direction, px; `better`: the move explains most of it.
 */
function overlay(ref: Look, cur: Look, { k, repeats }: Fit): { off: number; area: number; seen: number; slow: boolean; moved: number[]; better: boolean } {
  const [a, b] = [ref, cur].map(({ field: f, eye: e }) => ({ w: f.w, h: f.h, f: f.f, q: e.map((l) => soften(l, f.w, f.h)) }));
  const get = (s: typeof a, x: number, y: number, c: number) => (x >= 0 && y >= 0 && x < s.w && y < s.h ? s.q[c][y * s.w + x] : NaN);
  const where = (i: number, m: number[]): number[] => [0, 1].map((j) => (((j ? Math.floor(i / a.w) : i % a.w) + 0.5) * a.f * k[j] + repeats.reduce((s, r, n) => s + m[n] * (j ? r.y : r.x), 0)) / b.f - 0.5);
  const few = spread(a, 2500).filter((i) => a.q[0][i] === a.q[0][i]);
  let best = { m: repeats.map(() => 0), miss: Infinity };
  const look = (m: number[]) => {
    let [sum, n] = [0, 0];
    for (const i of few) {
      const [u, v] = where(i, m);
      const [x, y] = [Math.floor(u), Math.floor(v)];
      let worst = 0;
      for (let c = 0; c < 3; c++) {
        const [p, q] = [y, y + 1].map((r) => get(b, x, r, c) * (1 - u + x) + get(b, x + 1, r, c) * (u - x));
        worst = Math.max(worst, Math.abs(p * (1 - v + y) + q * (v - y) - a.q[c][i]));
      }
      if (worst !== worst) continue;
      n++;
      sum += Math.min(worst, 0.3);
      if (sum > best.miss * few.length) return;
    }
    if (n > 0.3 * few.length && sum / n < best.miss - 1e-4) best = { m, miss: sum / n };
  };
  look(best.m);
  const still = best.miss;
  if (still > SEEN / 10 && repeats.length) {
    // Every place within one repeat, then closer and closer around the best one.
    const steps = repeats.map((r) => Math.max(1, r.period / 40));
    const [us, vs] = [0, 1].map((n) => (repeats[n] ? Array.from({ length: Math.ceil(repeats[n].period / steps[n]) }, (_, j, half = Math.floor(repeats[n].period / steps[n] / 2)) => (j - half) * steps[n]) : [0]));
    for (const u of us) for (const v of vs) look([u, v].slice(0, repeats.length));
    for (const t of [0.5, 0.5, 0.25, 0.25]) for (const n of repeats.keys()) for (const by of [-t, t]) look(best.m.map((v, j) => (j === n ? v + by * steps[n] : v)));
  }
  const all = spread(a, 40_000);
  const places = all.flatMap((i) => { const [x, y] = where(i, best.m).map(Math.round); return a.q[0][i] === a.q[0][i] && get(b, x, y, 0) === get(b, x, y, 0) ? [{ i, x, y }] : []; });
  // Each side has to lie within what the other one shows there and one px around, so a part of a px does no harm.
  const compare = (light?: (i: number, c: number) => number) => {
    const fields = Array.from({ length: 25 }, () => [0, 0]);
    for (const { i, x, y } of places) {
      const [ax, ay] = [i % a.w, Math.floor(i / a.w)];
      let differs = false;
      for (let c = 0; c < 3 && !differs; c++) {
        const g = light ? light(i, c) : 1;
        const out = (v: number, s: typeof a, x0: number, y0: number, by: number) => {
          let [lo, hi] = [Infinity, -Infinity];
          for (let r = -1; r <= 1; r++) for (let t = -1; t <= 1; t++) {
            const n = by * get(s, x0 + t, y0 + r, c);
            if (n < lo) lo = n;
            if (n > hi) hi = n;
          }
          return v < lo - SEEN || v > hi + SEEN;
        };
        differs = out(a.q[c][i], b, x, y, g) || out(g * get(b, x, y, c), a, ax, ay, 1);
      }
      const f = fields[Math.floor((5 * ay) / a.h) * 5 + Math.floor((5 * ax) / a.w)];
      f[0] += Number(differs);
      f[1]++;
    }
    const held = fields.filter((f) => f[1]);
    return { off: held.reduce((s, f) => s + f[0], 0) / Math.max(1, places.length), area: held.filter((f) => f[0] > ALIKE * f[1]).length / Math.max(1, held.length) };
  };
  const plain = compare();
  let slow = false;
  if (plain.off > ALIKE) {
    const at = places.filter((_, n) => n % 8 === 0);
    const basis = (i: number) => { const [x, y] = [(2 * (i % a.w)) / a.w - 1, (2 * Math.floor(i / a.w)) / a.h - 1]; return [1, x, y, x * x, y * y, x * y]; };
    const rows = at.map((p) => basis(p.i));
    const sum = (w: number[], r: number[]) => r.reduce((s, v, n) => s + v * w[n], 0);
    const fits = [0, 1, 2].map((c) => {
      const v = at.map((p) => Math.log2(a.q[c][p.i] / get(b, p.x, p.y, c)));
      let w = solve(rows, v, () => true);
      for (let t = 0; t < 3; t++) { const old = w; w = solve(rows, v, (n) => Math.abs(v[n] - sum(old, rows[n])) < 0.2); }
      return w;
    });
    slow = compare((i, c) => 2 ** sum(fits[c], basis(i))).off <= ALIKE;
  }
  return { ...plain, slow, seen: places.length / all.length, moved: best.m, better: best.miss < 0.5 * still };
}
/** Up to this share of a swatch may look different: scattered px on edges, not a detail. A rule of thumb. */
const ALIKE = 0.02;

// ---- Highlight ----------------------------------------------------------------------------------------

export interface Gloss {
  /** No highlight stands out from the ball. */
  none?: boolean;
  clipped: boolean;
  /** Radius of the area above half the peak, and of half of its light. Shares of the ball's radius. */
  width: number;
  halfEnergy: number;
  peak: number;
  energy: number;
  /** From the centre of the ball, in shares of its radius. y points down. */
  x: number;
  y: number;
  profile: { x: number; y: number }[];
  r: number;
}

type Ball = { x: number; y: number; r: number };
const asBall = (b: z.infer<typeof ballSchema>): Ball => ("r" in b ? b : { x: b.x + b.width / 2, y: b.y + b.height / 2, r: Math.min(b.width, b.height) / 2 });

/** The highlight of a ball: what is left of one channel once the even shading of the ball is taken away. */
export function glossOf(r: Raster, b: Ball, channel: number, label: string, display?: Display): Gloss {
  if (b.x - b.r < -1 || b.y - b.r < -1 || b.x + b.r > r.width + 1 || b.y + b.r > r.height + 1) throw new InputError(`${label} reaches outside its picture (${r.width}x${r.height} px).`);
  const at = decoder(display);
  const step = Math.max(1, Math.floor(b.r / 90));
  const rows: number[][] = [];
  const v: number[] = [];
  const clip: boolean[] = [];
  for (let y = Math.ceil(b.y - b.r); y < b.y + b.r; y += step) for (let x = Math.ceil(b.x - b.r); x < b.x + b.r; x += step) {
    const [u, w] = [(x + 0.5 - b.x) / b.r, (y + 0.5 - b.y) / b.r];
    if (x < 0 || y < 0 || x >= r.width || y >= r.height || u * u + w * w > 0.85) continue;
    const p = (y * r.width + x) * 4;
    if (r.data[p + 3] < 250) continue;
    rows.push([1, u, w, Math.sqrt(1 - u * u - w * w)]);
    v.push(at(r.data[p + channel]));
    clip.push(r.data[p + channel] >= 254);
  }
  if (v.length < 60) throw new InputError(`${label} has fewer than 60 px to measure. Render it larger.`);
  // Matte shading of a lit ball is a straight mix of the surface direction. Fit that where neither the
  // highlight nor the unlit side is, and let the fit find out where those are.
  const [lo, hi] = [quantile(v, 0.3) as number, quantile(v, 0.8) as number];
  let k = solve(rows, v, (i) => v[i] >= lo && v[i] <= hi);
  const mix = (q: number[]) => k[0] + k[1] * q[1] + k[2] * q[2] + k[3] * q[3];
  const scale = Math.max(hi, 0.01);
  for (const limit of [0.2, 0.12, 0.08, 0.05, 0.03, 0.03, 0.02, 0.02]) {
    const keep = rows.map((q, i) => Math.abs(v[i] - mix(q)) < limit * scale + 0.002);
    if (keep.filter(Boolean).length < v.length * 0.15) break;
    k = solve(rows, v, (i) => keep[i]);
  }
  const floor = quantile(v, 0.02) as number;
  const rest = rows.map((q, i) => Math.max(0, v[i] - Math.max(mix(q), floor)));
  const top = [...rest].sort((a, c) => c - a).slice(0, Math.max(3, Math.round(rest.length * 0.001)));
  const peak = median(top) as number;
  const blank: Gloss = { none: true, clipped: false, width: 0, halfEnergy: 0, peak: 0, energy: 0, x: 0, y: 0, profile: [], r: b.r };
  if (peak < Math.max(0.012, 0.06 * scale)) return blank;
  const high = rest.map((x, i) => (x >= peak / 2 ? i : -1)).filter((i) => i >= 0);
  const mass = high.reduce((s, i) => s + rest[i], 0);
  const [cx, cy] = [1, 2].map((j) => high.reduce((s, i) => s + rest[i] * rows[i][j], 0) / mass);
  // Scattered bright px are glints or noise, not one highlight.
  const one = ((step / b.r) ** 2) as number;
  const width = Math.sqrt((high.length * one) / Math.PI);
  const away = rows.map((q) => Math.hypot(q[1] - cx, q[2] - cy));
  if (high.filter((i) => away[i] < 2.5 * width + 2 / b.r).length < 0.6 * high.length) return blank;
  const bins = 36;
  const sums = Array.from({ length: bins }, () => [0, 0]);
  away.forEach((d, i) => {
    const s = sums[Math.floor(d * bins)];
    if (s) (s[0] += rest[i]), s[1]++;
  });
  const near = away.map((d, i) => ({ d, e: rest[i] > 0.05 * peak ? rest[i] : 0 })).sort((p, q) => p.d - q.d);
  const energy = near.reduce((s, p) => s + p.e, 0);
  let [run, half] = [0, 0];
  for (const p of near) {
    run += p.e;
    if (run >= energy / 2) {
      half = p.d;
      break;
    }
  }
  return { clipped: high.filter((i) => clip[i]).length > 0.03 * high.length, width, halfEnergy: half, peak, energy: energy * one, x: cx, y: cy, profile: sums.flatMap((s, i) => (s[1] ? [{ x: (i + 0.5) / bins, y: s[0] / s[1] / peak }] : [])), r: b.r };
}

// ---- Comparing ------------------------------------------------------------------------------------------

type Setup = MaterialSpec["setups"][number];
interface Pair<T> {
  ref: T;
  cur: T;
}
interface Read {
  setup: Setup;
  unlit: boolean;
  card?: Pair<Patch> & { stops?: number; bad: boolean };
  swatch?: Pair<Look & { patch: Patch; crop: Raster; /** Width of the box as a share of its picture. */ part: number }> & { colours: Shade[] };
  ball?: Pair<Gloss> & { channel: number };
  control?: Pair<Gloss>;
}

const cropOf = (r: Raster, b: Rect): Raster => {
  const [x, y, w, h] = wholePx(b);
  const data = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) data.set(r.data.subarray(((y + j) * r.width + x) * 4, ((y + j) * r.width + x + w) * 4), j * w * 4);
  return { width: w, height: h, data, transparent: r.transparent };
};
const names = (l: { setup: Setup }[]) => l.map((x) => `"${x.setup.id}"`).join(" and ");
const usable = (r: Read) => !!r.card && !r.card.bad;

export async function inspectMaterial(ctx: CheckContext, spec: MaterialSpec): Promise<SceneOutcome> {
  const ids = spec.setups.map((s) => s.id);
  if (new Set(ids).size < ids.length) throw new InputError("Two setups have the same id.");
  const checks: Said[] = [];
  const missing: string[] = [];
  const notes: string[] = [];
  const causes: Cause[] = [];
  const reads: Read[] = [];
  const evidence: string[] = [];

  for (const setup of spec.setups) {
    const [R, C] = [setup.reference, setup.current];
    if (R.unlit !== C.unlit) throw new InputError(`Setup "${setup.id}" compares an unlit picture with a lit one.`);
    const [a, b] = [await loadRaster(ctx, R.image, `Reference, setup "${setup.id}"`), await loadRaster(ctx, C.image, `Current, setup "${setup.id}"`)];
    const read: Read = { setup, unlit: R.unlit };
    for (const k of ["swatch", "card", "ball", "control"] as const) if (!!R[k] !== !!C[k]) {
      checks.push({ id: `${setup.id}-${k}`, verdict: "unknown", detail: `Setup "${setup.id}": the ${k} is only marked in the ${R[k] ? "reference" : "current picture"}.` });
      missing.push(`The ${k} of setup "${setup.id}" in the ${R[k] ? "current picture" : "reference"}.`);
    }
    const say = (what: string, side: string) => `The ${what} of setup "${setup.id}" in the ${side}`;
    const both = <T>(f: (r: Raster, s: Side, side: string) => T): Pair<T> => ({ ref: f(a, R, "reference"), cur: f(b, C, "current picture") });
    if (R.card && C.card) {
      const p = both((r, s, side) => measurePatch(r, s.card as Rect, say("card", side), spec.display));
      const bad = [p.ref, p.cur].some((m) => m.clipped > TOO_MANY_CLIPPED || m.seen < 0.5 || lum(m.rgb) < 0.004);
      read.card = { ...p, bad, ...(bad ? {} : { stops: Math.log2(lum(p.cur.rgb) / lum(p.ref.rgb)) }) };
    }
    if (R.swatch && C.swatch) read.swatch = { colours: [], ...both((r, s, side) => {
      const box = s.swatch as Rect;
      const patch = measurePatch(r, box, say("swatch", side), spec.display);
      const field = readField(r, box, s.covered, spec.display);
      return { patch, field, pattern: patternOf(field), eye: eyed(field, usable(read) ? read.card?.[side === "reference" ? "ref" : "cur"] : undefined), crop: cropOf(r, box), part: box.width / r.width };
    }) };
    if (R.ball && C.ball) {
      // The channel in which the ball itself is darkest shows a white highlight best.
      const disc = (r: Raster, s: Side, side: string): RGB => {
        const q = asBall(s.ball as NonNullable<Side["ball"]>);
        return measurePatch(r, { x: q.x - q.r / 2, y: q.y - q.r / 2, width: q.r, height: q.r }, say("ball", side), spec.display).rgb;
      };
      const base = both(disc);
      const sum = [0, 1, 2].map((c) => base.ref[c] + base.cur[c]);
      const channel = Math.max(...sum) - Math.min(...sum) < 0.02 ? 1 : sum.indexOf(Math.min(...sum));
      read.ball = { ...both((r, s, side) => glossOf(r, asBall(s.ball as Ball), channel, say("ball", side), spec.display)), channel };
    }
    if (R.control && C.control) read.control = both((r, s, side) => glossOf(r, asBall(s.control as Ball), 1, say("control ball", side), spec.display));
    reads.push(read);
  }
  if (!spec.setups.some((s) => s.reference.swatch || s.reference.ball)) throw new InputError('No setup marks a "swatch" or a "ball" in its reference, so there is nothing to measure.');

  const judge: Judge = { spec, reads, checks, causes, missing, notes, data: {} };
  // The card first, for the checks. Its cause goes last: this check is about the surface.
  const light = judgeLight(judge);
  judgeSwatches(judge, judgeRelief(judge));
  judgeFinish(judge);
  if (light) causes.push(light);
  for (const n of spec.need) if (!checks.some((c) => c.topic === n && (c.verdict !== "unknown" || !c.optional))) {
    checks.push({ id: `${n}-needed`, verdict: "unknown", detail: `The ${n} has to be compared and could not be.` });
    missing.push({ colour: "A swatch and a neutral card in one picture, or an unlit picture.", pattern: "A swatch with at least three repeats.", finish: "A ball with this surface, in the same light on both sides.", relief: 'The same swatch under two light directions, each setup with its "light" named.' }[n]);
  }

  const shown = reads.find((r) => r.swatch);
  if (shown?.swatch) {
    evidence.push(await saveEvidence(ctx.outDir, "scene-material-swatch", await pairPicture({ label: `Reference, ${shown.setup.id}`, raster: shown.swatch.ref.crop }, { label: `Now, ${shown.setup.id}`, raster: shown.swatch.cur.crop })));
    evidence.push(await saveEvidence(ctx.outDir, "scene-material-colours", await colourPicture(reads.filter((r) => r.swatch))));
    const { ref, cur } = shown.swatch;
    const axis = [ref, cur].some((s) => s.pattern.x.kind === "regular") ? "x" : "y";
    if (ref.pattern.kind === "regular" || cur.pattern.kind === "regular") evidence.push(await saveEvidence(ctx.outDir, "scene-material-repeat", await linePicture({ title: `How well the swatch fits itself when moved ${axis === "x" ? "sideways" : "down"} (1 is a full fit)`, x: "px", reference: ref.pattern[axis].curve, current: cur.pattern[axis].curve })));
  }
  const ball = reads.find((r) => r.ball && !(r.ball.ref.none && r.ball.cur.none));
  if (ball?.ball) evidence.push(await saveEvidence(ctx.outDir, "scene-material-highlight", await linePicture({ title: `Highlight from its centre outwards, ${ball.setup.id} (peak is 1)`, x: "of the ball's radius", reference: ball.ball.ref.profile, current: ball.ball.cur.profile })));

  if (spec.display === undefined) notes.push('Without "display" the pictures are taken as plain sRGB. A tone curve would bend colours and highlight widths.');
  if (spec.display === "tone-mapped") notes.push("A tone curve bends colours and highlights, so compare the two sides only with the same curve.");
  notes.push("Pictures show how a surface looks in this light. They do not give roughness, metalness or colour values to type in.");
  const verdict = verdictOf(checks);
  const fail = checks.find((c) => c.verdict === "fail");
  const fits = [...new Set(checks.filter((c) => c.verdict === "pass" && c.said).map((c) => c.said as string))].filter((s) => !checks.some((c) => c.said === s && c.verdict !== "pass"));
  const good = fits.length && verdict === "fail" ? `${cap(fits.slice(0, 2).join(" and "))} fit${fits.length > 1 ? "" : "s"}. ` : "";
  const headline = causes.length ? `${good}${causes[0].what}${causes.length > 1 ? ` Also: ${causes[1].what}` : ""}${causes.length > 2 ? ` ${causes.length - 2} more.` : ""}` : fail ? fail.detail : verdict === "pass" ? `The surface fits: ${fits.join(", ") || "nothing is off"}.` : (checks.find((c) => c.verdict === "unknown" && !c.optional) ?? checks.find((c) => c.verdict === "unknown"))?.detail ?? "Nothing could be compared.";
  return { verdict, headline, checks: checks.map(({ said: _, topic: __, ...c }) => c), causes, missing: [...new Set(missing)], evidence, notes: [...new Set(notes)], data: { display: spec.display ?? "not given", tolerances: spec.tolerances, ...judge.data } };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** `said` names what a check is about, for the headline. `topic` is the "need" that it answers. */
type Said = SceneCheck & { said?: string; topic?: MaterialSpec["need"][number] };
interface Judge {
  spec: MaterialSpec;
  reads: Read[];
  checks: Said[];
  causes: Cause[];
  missing: string[];
  notes: string[];
  data: Record<string, unknown>;
}

function judgeLight({ spec, reads, checks, missing }: Judge): Cause | undefined {
  const off: (Read & { word: string })[] = [];
  for (const r of reads) {
    const c = r.card;
    if (!c) continue;
    const id = `${r.setup.id}-card`;
    if (c.bad) {
      checks.push({ id, verdict: "unknown", detail: `The card of setup "${r.setup.id}" is burnt out, black or see-through, so colours have nothing to be held against.` });
      missing.push(`Setup "${r.setup.id}" with a card that is neither burnt out nor black.`);
      continue;
    }
    const s = c.stops as number;
    const [p, q] = [chroma(c.ref.rgb), chroma(c.cur.rgb)];
    const tint = Math.hypot(...p.map((v, i) => v - q[i])) > 0.02;
    const bright = Math.abs(s) > spec.tolerances.stops + roundingStops(lum(c.ref.rgb), spec.display) + roundingStops(lum(c.cur.rgb), spec.display);
    const word = [bright ? sayStops(s) : "", tint ? tintWord(p, q) : ""].filter(Boolean).join(" and ");
    if (word) off.push({ ...r, word });
    checks.push({ id, verdict: word ? "fail" : "pass", said: "the light on the card", q: quantity(s, 0, "stops"), detail: word ? `The card of setup "${r.setup.id}" is ${word} than in the reference. That is light or exposure, not this surface.` : `The card of setup "${r.setup.id}" looks as in the reference.` });
  }
  return off.length ? { what: `The light or the exposure differs: the card is ${off[0].word}.`, basis: "likely", because: `Measured on the card of ${names(off)}. The surface was compared relative to it.`, or: ["The card itself was changed."], test: 'Set the light right first. The scene check with "op": "light" tells exposure from lamps.' } : undefined;
}

/** Red, green and blue against the reference, with what is lost in rounding or too dark to matter left out. */
function colourGap(a: RGB, b: RGB, tol: number, err: (i: number) => number): { off: boolean; ratio: RGB; word: string } {
  const most = Math.max(...a, ...b, 1e-6);
  const off = [0, 1, 2].some((i) => Math.abs(a[i] - b[i]) > tol * most + Math.max(a[i], b[i]) * err(i) && Math.abs(Math.log2((b[i] + 1e-4) / (a[i] + 1e-4))) > 0.08);
  const s = Math.log2((lum(b) + 1e-5) / (lum(a) + 1e-5));
  const [p, q] = [chroma(a), chroma(b)];
  const depth = (c: RGB) => (Math.max(...c) - Math.min(...c)) / Math.max(1e-6, ...c);
  const hue = Math.hypot(...p.map((v, i) => v - q[i])) > 0.03;
  const word = [Math.abs(s) > 0.12 ? (s > 0 ? "lighter" : "darker") : "", hue ? (depth(b) < 0.75 * depth(a) ? "greyer" : tintWord(p, q)) : ""].filter(Boolean).join(" and ") || "slightly different";
  return { off, ratio: [0, 1, 2].map((i) => round2((b[i] + 1e-5) / (a[i] + 1e-5))) as RGB, word };
}

type Marked = Read & { swatch: NonNullable<Read["swatch"]> };

/** The same sentence with nearly the same numbers. */
const alike = (a: string, b: string) => {
  const [p, q] = [a, b].map((t) => (t.match(/[\d.]*\d/g) ?? []).map(Number));
  return a.replace(/[\d.]*\d/g, "#") === b.replace(/[\d.]*\d/g, "#") && p.every((v, i) => Math.abs(v - q[i]) <= 0.1 * Math.max(v, q[i]));
};

/** Every marked swatch is judged by itself. What several setups show alike is one cause. */
function judgeSwatches(j: Judge, relief: Relief): void {
  const list = j.reads.filter((r): r is Marked => !!r.swatch);
  const found: { cause: Cause; seen: Read[] }[] = [];
  const data = list.map((r) => {
    const own: Judge = { ...j, checks: [], causes: [], data: { setup: r.setup.id } };
    const shape = r.unlit ? "ok" : relief;
    r.swatch.colours = coloursOf(r.swatch.ref, r.swatch.cur, shape !== "ok");
    const { state, fit } = judgePattern(own, r, shape === "gone");
    judgeColour(own, r, state);
    // Another relief shades the swatch in other places, and that has been told.
    if (fit && shape === "ok") judgePlaces(own, r, fit);
    j.checks.push(...own.checks.map((c) => (list.length > 1 ? { ...c, id: `${r.setup.id}-${c.id}`, detail: `Setup "${r.setup.id}": ${c.detail}` } : c)));
    for (const cause of own.causes) {
      const known = found.find((f) => alike(f.cause.what, cause.what));
      if (!known) found.push({ cause, seen: [r] });
      else known.seen.push(r), cause.basis === "measured" && (known.cause = cause);
    }
    return own.data;
  });
  j.causes.push(...found.map(({ cause, seen }) => (seen.length < list.length ? { ...cause, what: `In ${names(seen)}, ${cause.what.charAt(0).toLowerCase()}${cause.what.slice(1)}` } : cause)));
  Object.assign(j.data, data[0], data.length > 1 ? { otherSwatches: data.slice(1) } : {});
}

function judgeColour({ spec, checks, causes, missing, notes, data }: Judge, r: Marked, pattern: State): void {
  const { ref, cur, colours } = r.swatch;
  const [id, topic] = ["base-colour", "colour"] as const;
  const burnt = [ref, cur].filter((s) => s.field.clipped > TOO_MANY_CLIPPED).length;
  if (burnt || Math.min(ref.patch.seen, cur.patch.seen) < 0.5) {
    checks.push({ id, topic, verdict: "unknown", detail: burnt ? "The swatch is burnt out, so its colour is not in the picture any more." : "Most of the swatch is see-through, so it has no colour of its own." });
    missing.push("The swatch without burnt out light on it, best as an unlit picture.");
    return;
  }
  // "covered" boxes can hide every px of a side. Then there is nothing to compare, which is not a fit.
  const hidden = [ref, cur].findIndex((s) => !s.field.ok.includes(1));
  if (hidden >= 0) {
    checks.push({ id, topic, verdict: "unknown", detail: `Nothing of the swatch is open in the ${hidden ? "current picture" : "reference"}, so its colour was not compared.` });
    missing.push('The swatch without anything in front of it, or smaller "covered" boxes.');
    return;
  }
  const card = usable(r) ? r.card : undefined;
  if (r.card?.bad && !r.unlit) {
    checks.push({ id, topic, verdict: "unknown", detail: "The base colour cannot be told from the light, because the card cannot be measured." });
    return;
  }
  if ((ref.pattern.kind === "regular") !== (cur.pattern.kind === "regular")) {
    checks.push({ id, topic, verdict: "unknown", optional: pattern === "off", detail: "The base colour was not compared: only one of the two swatches has a regular pattern." });
    return;
  }
  const refs = colours.filter((c): c is Shade & { ref: RGB } => !!c.ref);
  if (refs.length === 1 && refs[0].was > 0.7 && refs[0].is < 0.5) {
    checks.push({ id, topic, verdict: "unknown", detail: `The swatch is even in the reference, but now only ${Math.round(refs[0].is * 100)}% of it has one colour. Something covers it, or light falls across it.` });
    missing.push('The swatch without anything in front of it, or the "covered" boxes.');
    return;
  }
  const by = (c: RGB, m?: Patch): RGB => (m ? ([0, 1, 2].map((i) => c[i] / Math.max(1e-6, m.rgb[i])) as RGB) : c);
  const err = (v: number) => Math.min(1, 2 ** Math.min(2, roundingStops(v, spec.display)) - 1);
  const pairs = refs.flatMap((c) => (c.cur ? [{ ...c, cur: c.cur }] : [])).map((c) => ({ ...c, ...colourGap(by(c.ref, card?.ref), by(c.cur, card?.cur), spec.tolerances.colour, (i) => err(c.ref[i]) + err(c.cur[i])) }));
  const off = pairs.filter((g) => g.off);
  const lost = refs.find((c) => !c.cur);
  const base = r.unlit ? "in the unlit picture" : card ? "against the card" : "as the picture shows it";
  data.colours = { heldAgainst: r.unlit ? "unlit" : card ? "card" : "nothing", list: pairs.map((c) => ({ referenceLinear: c.ref.map(round4), currentLinear: c.cur.map(round4), ratioPerChannel: c.ratio, share: [round2(c.was), round2(c.is)] })) };
  const regular = ref.pattern.kind === "regular";
  const gone = lost && `One colour of the reference, on about ${Math.round(lost.was * 100)}% of it, is not on the current swatch.`;
  checks.push({ id, topic, verdict: off.length || (gone && regular) ? "fail" : gone ? "unknown" : "pass", said: "the base colour", detail: off.length ? `The base colour is ${off[0].word} than in the reference, ${base}: red, green and blue are ${off[0].ratio.join(", ")} times as strong.` : gone ?? `The base colour fits, ${base}.` });
  if (!card && !r.unlit) {
    if (off.length) missing.push("A neutral card in the same light, or an unlit picture of the swatch. Without it paint and light look the same.");
    else notes.push("No card and no unlit picture: that the colour fits holds for how it looks in this light.");
  }
  if (refs.length === 1 && refs[0].was - refs[0].is > 0.1) notes.push(`Something covers about ${Math.round((refs[0].was - refs[0].is) * 100)}% of the current swatch. The rest was compared.`);
  if (regular && pattern === "ok" && pairs.length > 1 && !lost) {
    const all = [pairs.reduce((s, c) => s + c.was, 0), pairs.reduce((s, c) => s + c.is, 0)];
    const two = pairs.length === 2;
    const [was, is] = pairs.map((c) => ({ c, at: [c.was / all[0], c.is / all[1]] })).reduce((a, b) => ((two ? lum(b.c.ref) < lum(a.c.ref) : Math.abs(b.at[1] - b.at[0]) > Math.abs(a.at[1] - a.at[0])) ? b : a)).at;
    const px = [ref, cur].map(({ pattern: p }) => p.period ?? Math.min(p.x.period ?? Infinity, p.y.period ?? Infinity));
    const wrong = Math.abs(is - was) > 0.08 + 1 / px[0] + 1 / px[1];
    const which = two ? "The darker" : "One";
    checks.push({ id: "pattern-share", topic: "pattern", verdict: wrong ? "fail" : "pass", q: quantity(is, was, "share of a repeat"), detail: `${which} colour takes ${Math.round(is * 100)}% of each repeat, reference ${Math.round(was * 100)}%.` });
    const much = ref.pattern.angle === undefined || !two ? `${which} colour takes too ${is > was ? "much" : "little"} room` : `The darker stripes are too ${is > was ? "wide" : "narrow"}`;
    if (wrong) causes.push({ what: `${much}: ${Math.round(is * 100)}% of each repeat, reference ${Math.round(was * 100)}%.`, basis: "likely", because: "The spacing of the repeats was read apart from it.", test: "Look at the texture itself. Its scale does not change this." });
  }
  // A repeat that lost one of its colours is told as the pattern already.
  if (pattern === "alternates") return;
  if (!off.length && gone && regular) causes.push({ what: gone, basis: "likely", because: "The other colours and the spacing were found again.", or: ["Something covers it."], test: "Look at the texture by itself, unlit." });
  const one = off.length > 1 && off.length === pairs.length && off.every((g) => g.ratio.every((v, i) => Math.abs(Math.log2((v + 0.02) / (off[0].ratio[i] + 0.02))) < 0.25));
  for (const g of off.slice(0, one ? 1 : 2)) {
    const which = pairs.length === 1 || one ? "The base colour" : pairs.length === 2 ? `The ${pairs.every((p) => lum(p.ref) <= lum(g.ref)) ? "brighter" : "darker"} of its two colours` : `One of its colours, on about ${Math.round(g.was * 100)}% of the surface,`;
    const even = Math.max(...g.ratio) / Math.max(0.01, Math.min(...g.ratio)) < 1.15;
    causes.push({
      what: `${which} is ${g.word} than in the reference.`, basis: r.unlit ? "measured" : card ? "likely" : "possible",
      because: `${cap(base)}, its red, green and blue are ${g.ratio.join(", ")} times the reference (linear light).`,
      ...(r.unlit ? {} : { or: card ? ["A light that reaches only this surface changed."] : [even ? "The exposure or the light changed." : "The light has another colour."] }),
      test: r.unlit ? "Change the base colour only, then compare the unlit picture again." : "Render the swatch unlit (base colour only) and compare that.",
    });
  }
}
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** off: the pattern is missing, too much or not readable. alternates: its colours come back at another rate. */
type State = "ok" | "off" | "alternates";

/** `fit` is only given when spacing and direction leave the two swatches comparable place by place. */
function judgePattern({ spec, checks, causes, missing, notes, data }: Judge, r: Marked, reliefGone: boolean): { state: State; fit?: Fit } {
  const { ref, cur } = r.swatch;
  const topic = "pattern";
  const [p, q] = [ref.pattern, cur.pattern];
  const seen = (x: Pattern) => ({ kind: x.kind, ...(x.angle === undefined ? {} : { directionDeg: round2(x.angle) }), ...(x.grid === undefined ? {} : { gridDeg: round2(x.grid) }), ...(x.period === undefined ? {} : { periodPx: round2(x.period), otherReadingsPx: x.also.map(round2) }), alongX: { kind: x.x.kind, periodPx: x.x.period && round2(x.x.period), score: round2(x.x.score) }, alongY: { kind: x.y.kind, periodPx: x.y.period && round2(x.y.period), score: round2(x.y.score) } });
  data.pattern = { reference: seen(p), current: seen(q) };
  const [R, C] = [r.setup.reference, r.setup.current];
  const [rb, cb] = [R.swatch as Rect, C.swatch as Rect];
  const scaled = R.pxPerUnit !== undefined && C.pxPerUnit !== undefined;
  const same = Math.abs(rb.width - cb.width) <= 1 && Math.abs(rb.height - cb.height) <= 1;
  /** Px of the reference for one of the current picture. */
  const [sx, sy] = scaled ? [0, 1].map(() => (R.pxPerUnit as number) / (C.pxPerUnit as number)) : same ? [1, 1] : [rb.width / cb.width, rb.height / cb.height];
  const tol = spec.tolerances;
  const direction = (turn: number, q?: Quantity): boolean => {
    const [turned, square] = [Math.abs(turn) > tol.angleDeg, Math.abs(turn) >= 90 - tol.angleDeg];
    const degrees = `${square ? "90" : `about ${Math.round(Math.abs(turn))}`} degrees`;
    // Half of a quarter turn looks the same either way round on a grid.
    const way = square || (!q && Math.abs(turn) > 45 - tol.angleDeg) ? "" : turn > 0 ? " clockwise" : " counterclockwise";
    checks.push({ id: "pattern-direction", topic, verdict: turned ? "fail" : "pass", said: "the pattern's direction", ...(q ? { q } : {}), detail: turned ? `The pattern is turned by ${degrees}.` : "The pattern runs in the right direction." });
    if (turned) causes.push({ what: `The pattern is turned by ${degrees}${way}.`, basis: "likely", because: "Measured from the direction of its brightness steps, before any spacing.", or: ["The object or the camera was turned."], test: "Turn the texture coordinates only, then compare the spacing again." });
    return turned;
  };
  const blind = p.grid === undefined || q.grid === undefined;
  // A grid looks the same after a quarter turn, so the smaller turn is taken.
  const gridTurn = blind ? 0 : turnBetween(2 * ((q.grid as number) - (p.grid as number)), 0) / 2;
  if (Math.abs(gridTurn) > tol.angleDeg) {
    direction(gridTurn);
    // Read along the picture, a turned grid has other distances.
    checks.push({ id: "pattern-repeat", topic, verdict: "unknown", detail: "The spacing can be compared once the direction fits." });
    return { state: "off" };
  }
  if ((p.kind === "irregular") !== (q.kind === "irregular")) {
    checks.push({ id: "pattern-repeat", topic, verdict: "unknown", detail: `No regular repeat was found ${p.kind === "irregular" ? "in the reference" : "in the current swatch"}, so no spacing is given. It needs at least three repeats, seen in more than half of the swatch.` });
    missing.push("A swatch with at least three repeats and nothing in front of it, on both sides.");
    return { state: "off" };
  }
  if (p.kind !== q.kind) {
    const gone = q.kind === "even";
    checks.push({ id: "pattern-repeat", topic, verdict: "fail", detail: gone ? "The reference has a repeated pattern, and the current swatch is even." : "The current swatch has a repeated pattern, and the reference is even." });
    if (!reliefGone) causes.push({ what: gone ? "The pattern is missing on this surface." : "There is a pattern that the reference does not have.", basis: "likely", because: "One swatch repeats, the other is even.", or: ["The pattern is too faint, or so fine that it blurs to one colour."], test: "Look at the texture by itself, unlit." });
    return { state: "off" };
  }
  if (Math.abs(sx / sy - 1) > 0.03) {
    checks.push({ id: "pattern-repeat", topic, verdict: "unknown", detail: "The two swatches have other proportions, so they do not show the same piece of the surface." });
    missing.push('The same piece of the surface on both sides, or "pxPerUnit" for both.');
    return { state: "off" };
  }
  if (!scaled && !same) notes.push("The swatches have other sizes. They were taken as the same piece of the surface.");
  const fit: Fit = { k: [1 / sx, 1 / sx], repeats: [], blind: false, ...((scaled ? Math.abs((cb.width * sx) / rb.width - 1) > 0.01 : !same) ? { loose: "the two boxes have other sizes" } : {}) };
  if (p.kind !== "regular") {
    if (p.kind === "even") checks.push({ id: "pattern", topic, verdict: "pass", optional: true, detail: "The swatch has no pattern on either side." });
    else checks.push({ id: "pattern-repeat", topic, verdict: "unknown", optional: true, detail: "No regular repeat was found on either side, so no spacing is given." });
    return { state: "ok", fit };
  }

  // Direction before spacing: a turned pattern has its repeats on the other axis.
  const near = (a: number, b: number, error = 0) => Math.abs((b * sx) / a - 1) <= Math.max(tol.period, error);
  const slack = (a: { period?: number; error: number }, b: { period?: number; error: number }) => a.error / (a.period ?? 1) + b.error / (b.period ?? 1);
  const fits = (a: Axis, b: Axis) => a.period !== undefined && b.period !== undefined && near(a.period, b.period, slack(a, b));
  const pairs: { a: number; b: number; error: number; also: number[][]; along: string }[] = [];
  if ((p.angle === undefined) !== (q.angle === undefined)) {
    checks.push({ id: "pattern-direction", topic, verdict: "fail", detail: `The pattern runs in one direction ${p.angle === undefined ? "now and in two in the reference" : "in the reference and in two now"}.` });
    causes.push({ what: "The surface has another kind of pattern: stripes on one side, a grid on the other.", basis: "likely", because: "The brightness steps have one main direction on one side only.", test: "Check that the right texture is assigned." });
    return { state: "off" };
  }
  let turned: boolean;
  if (p.angle !== undefined) {
    const turn = turnBetween(q.angle as number, p.angle);
    turned = direction(turn, { value: round2(q.angle as number), reference: round2(p.angle), delta: round2(turn), unit: "degrees" });
    pairs.push({ a: p.period as number, b: q.period as number, error: slack(p, q), also: [p.also, q.also], along: "" });
  } else {
    const swapped = !(fits(p.x, q.x) && fits(p.y, q.y)) && fits(p.x, q.y) && fits(p.y, q.x);
    for (const k of ["x", "y"] as const) {
      const [a, b] = [p[k], q[swapped ? (k === "x" ? "y" : "x") : k]];
      if (a.period !== undefined && b.period !== undefined) pairs.push({ a: a.period, b: b.period, error: slack(a, b), also: [a.also, b.also], along: k === "x" ? " sideways" : " downwards" });
    }
    fit.blind = blind && !swapped;
    turned = !fit.blind && direction(swapped ? 90 : 0);
  }
  const off = pairs.filter((x) => !near(x.a, x.b, x.error));
  const a = ((p.angle ?? 0) * Math.PI) / 180;
  const repeats = p.angle !== undefined ? [{ x: Math.cos(a), y: Math.sin(a), period: p.period as number }] : [{ x: 1, y: 0, period: p.x.period ?? 0 }, { x: 0, y: 1, period: p.y.period ?? 0 }].filter((v) => v.period);
  const [first, last] = [pairs[0], pairs[pairs.length - 1]].map((x) => x && x.b / x.a);
  // No direction, but once the other scale is taken out both sides agree everywhere: then nothing is turned.
  const undone = fit.blind && off.length ? overlay(ref, cur, { ...fit, k: [first, last], repeats }) : undefined;
  if (undone && undone.seen > 0.3 && undone.off <= ALIKE) {
    fit.blind = false;
    direction(0);
  }
  if (fit.blind && (off.length || !pairs.length)) checks.push({ id: "pattern-direction", topic, verdict: "unknown", detail: "The direction of the pattern could not be read." });
  if (!pairs.length) {
    checks.push({ id: "pattern-repeat", topic, verdict: "unknown", detail: "The two swatches repeat in different directions, so their spacings cannot be compared." });
    return { state: "off" };
  }

  const show = (px: number, ppu?: number) => (scaled && ppu ? `${round3(px / ppu)} ${spec.unit}` : `${round2(px)} px`);
  const worst = off[0] ?? pairs[0];
  const times = round2((worst.b * sx) / worst.a);
  // Repeats are counted over the side of the box that they follow each other along.
  const downwards = p.angle === undefined ? worst.along === " downwards" : Math.abs(Math.sin(a)) > Math.abs(Math.cos(a));
  const across = downwards ? rb.height : rb.width;
  const [refCount, curCount] = [round2(across / worst.a), round2(across / (worst.b * sx))];
  data.repeat = pairs.map((x) => ({ along: x.along.trim() || "across the stripes", referencePx: round2(x.a), currentPx: round2(x.b), repeatMultiplier: round3((x.b * sx) / x.a) }));
  // Boxes that cover the same share of their pictures may well show the same piece.
  const framed = scaled || same || Math.abs(ref.part / cur.part - 1) < 0.02;
  const detail = `The pattern repeats every ${show(worst.b, C.pxPerUnit)}${off.length ? worst.along : ""}, reference every ${show(worst.a, R.pxPerUnit)}${same ? ` (${curCount} against ${refCount} repeats over ${Math.round(across)} px)` : ""}.`;
  if (off.length && !framed && pairs.every((x) => Math.abs(x.b / x.a - 1) <= Math.max(tol.period, x.error))) {
    checks.push({ id: "pattern-repeat", topic, verdict: "unknown", detail: `${detail} Only the boxes have other sizes, so they may not show the same piece of the surface.` });
    missing.push('Boxes around the same piece of the surface, or "pxPerUnit" on both sides.');
    return { state: "off" };
  }
  checks.push({ id: "pattern-repeat", topic, verdict: off.length ? "fail" : "pass", said: "the pattern's spacing", q: scaled ? quantity(worst.b / (C.pxPerUnit as number), worst.a / (R.pxPerUnit as number), spec.unit) : quantity(worst.b * sx, worst.a, "px"), detail });
  let alternates = false;
  if (off.length) {
    const [as, bs] = [[worst.a, ...worst.also[0]], [worst.b, ...worst.also[1]]];
    // The same shorter reading on both sides is only the same pattern at another scale.
    const scale = worst.also[0].length > 0 && worst.also[1].length > 0 && Math.abs((worst.also[0][0] / worst.a) / (worst.also[1][0] / worst.b) - 1) < 0.05;
    alternates = !scale && as.some((x) => bs.some((y) => near(x, y, worst.error)));
    const others = scale ? [] : [...new Set(as.flatMap((x) => bs.map((y) => round2((y * sx) / x))))].filter((m) => Math.abs(m / times - 1) > 0.1 && Math.abs(m - 1) > 0.05).slice(0, 2);
    const uneven = pairs.length > 1 && (off.length < pairs.length || Math.abs((off[0].b / off[0].a) / (off[1].b / off[1].a) - 1) > 0.05);
    const or = [
      ...(fit.blind ? ["The pattern is turned."] : []),
      ...(others.length ? [`If its colours are counted another way, it is ${others.join(" or ")} times.`] : []),
      ...(uneven ? ["The surface is stretched in one direction."] : []),
      ...(scaled ? [] : [`The camera is ${times > 1 ? "closer" : "further away"}, or the boxes do not cover the same piece.`]),
    ];
    if (!scaled) missing.push('"pxPerUnit" on both sides. It tells another pattern from another camera distance.');
    causes.push(alternates
      ? { what: `The stripes have the right spacing, but the full repeat with all its colours is ${show(worst.b, C.pxPerUnit)}, reference ${show(worst.a, R.pxPerUnit)}.`, basis: "possible", because: "Both swatches also fit at a shared shorter or longer distance.", or: ["Every second repeat has another colour on one side.", `The pattern has another scale: ${times} times as many repeats are needed.`], test: "Compare the colours of neighbouring repeats." }
      : { what: `The pattern${uneven ? worst.along : ""} is too ${times > 1 ? "coarse" : "fine"}: it needs ${times} times as many repeats over the same surface.`, basis: fit.blind || !framed ? "possible" : scaled && !others.length && !uneven ? "measured" : "likely", because: `It repeats every ${show(worst.b, C.pxPerUnit)}, the reference every ${show(worst.a, R.pxPerUnit)}.`, ...(or.length ? { or } : {}), test: "Change only the repeat count of the texture. The colours and the card should not move.", ...(fit.blind || !framed ? {} : { change: { control: "pattern repeats, times the current value", from: 1, to: times, unit: "times" } }) });
  }
  if (p.share - q.share > 0.08) notes.push(`About ${Math.round((1 - q.share) * 100)}% of the current swatch does not show the pattern. Something may cover it there. The rest was compared.`);
  if (off.length || turned) return { state: alternates ? "alternates" : "ok" };

  // A spacing within the tolerance may still run out of step over the whole swatch: then it is followed.
  if (pairs.some((x) => Math.abs((x.b * sx) / x.a - 1) > x.error)) {
    fit.loose ??= "the spacing is within the tolerance, but not equal";
    fit.k = [first, last];
  }
  return { state: "ok", fit: { ...fit, repeats } };
}

/** What spacing, direction and main colours cannot show: where the pattern sits, thin lines, small colours, the arrangement. */
function judgePlaces({ checks, causes, missing, notes, data }: Judge, r: Marked, fit: Fit): void {
  const topic = "pattern";
  if (checks.some((c) => c.verdict === "unknown" && !c.optional) || checks.some((c) => c.id === "pattern-share" && c.verdict === "fail")) return;
  let wrong = checks.some((c) => c.verdict === "fail");
  const { ref, cur } = r.swatch;
  const lay = overlay(ref, cur, fit);
  data.places = { different: round3(lay.off), spread: round2(lay.area), movedPx: lay.moved.map(round2) };
  if (lay.seen < 0.3) {
    checks.push({ id: "swatch-places", topic, verdict: "unknown", detail: "Too little of the swatch is open on both sides to compare it place by place." });
    missing.push("A swatch of which less is covered or see-through.");
    return;
  }
  const fits = lay.off <= ALIKE;
  if (fit.blind) checks.push({ id: "pattern-direction", topic, said: "the pattern's direction", ...(fits ? { verdict: "pass", detail: "The pattern runs in the right direction." } : { verdict: "unknown", detail: "The direction of the pattern could not be read." }) });
  if (fit.repeats.length && fit.loose) notes.push(`The place of the pattern was not judged, because ${fit.loose}.`);
  else if (fit.repeats.length) {
    const moves = lay.moved.map((d, i) => ({ d, ...fit.repeats[i] }));
    const far = lay.better ? moves.filter((m) => Math.abs(m.d) > Math.max(1, 0.06 * m.period)) : [];
    const side = (m: { d: number; x: number; y: number }) => (Math.abs(m.y) < 0.05 ? (m.d * m.x > 0 ? "to the right" : "to the left") : Math.abs(m.x) < 0.05 ? (m.d * m.y > 0 ? "lower" : "higher") : "across its slant");
    const px = far.map((m) => `${round2(Math.abs(m.d))} px of ${round2(m.period)}`).join(" and ");
    if (far.length || fits || wrong) checks.push({ id: "pattern-offset", topic, verdict: far.length ? "fail" : "pass", said: "the pattern's place", q: quantity((far[0] ?? moves[0]).d, 0, "px"), detail: far.length ? `The pattern has the right spacing but sits ${far.map((m) => `${round2(Math.abs(m.d))} px ${side(m)}`).join(" and ")}.` : "The pattern starts where it should." });
    wrong ||= far.length > 0 && fits;
    if (far.length) causes.push({ what: `The pattern is ${fits ? "only " : ""}shifted, by ${px}.`, basis: "likely", because: "Its spacing and direction fit.", or: ["A whole number of repeats more looks the same.", "The swatch box lies on another place of the surface."], test: "Move the texture offset only. Do not change its scale." });
  }
  // Another colour differs nearly everywhere, and a mere shift explains every place. Both have been told.
  if (wrong) return;
  const [id, share] = ["swatch-places", `About ${Math.max(1, Math.round(lay.off * 100))}% of the swatch looks different`];
  const regular = ref.pattern.kind === "regular";
  if (fits) checks.push({ id, topic, verdict: "pass", said: "every part of the swatch", detail: "Place by place, both swatches show the same." });
  else if (lay.slow) {
    checks.push({ id, topic, verdict: r.unlit ? "fail" : "unknown", detail: `The brightness or colour changes in another way across the swatch.${r.unlit ? "" : " That can be paint or light."}` });
    if (!r.unlit) missing.push("An unlit picture of the swatch: it tells a painted gradient from light that falls off.");
  } else if (lay.area < 0.6) {
    checks.push({ id, topic, verdict: "unknown", detail: `${share}, all in one part of it. Something may cover it there.` });
    missing.push('The swatch without anything in front of it, or the "covered" boxes.');
  } else if (!regular || fit.loose) {
    checks.push({ id, topic, verdict: "unknown", detail: `${share}${regular ? "" : ", and it has no regular repeat to compare"}. It can be another texture, another scale or the same one moved.` });
    missing.push("The same piece of the surface on both sides, with the texture at the same place.");
  } else {
    checks.push({ id, topic, verdict: "fail", detail: `${share}, although its spacing and main colours fit.` });
    causes.push({ what: `A detail of the pattern is different, seen all over the swatch (about ${Math.max(1, Math.round(lay.off * 100))}% of it).`, basis: "possible", because: "Its spacing, direction and main colours fit, but place by place the swatches do not.", or: ["A thin line or a small colour is missing, new or changed.", "The parts of the pattern are arranged in another way."], test: "Look at both swatches side by side in the report." });
  }
}

/**
 * From this width on, a share of the ball's radius, the matte fit takes a part of the highlight with it: drawn
 * balls of 0.25 are read as 0.21, and one of 0.5 as 0.19.
 */
const WIDE = 0.15;

/** Highlights: a wider one is a rougher surface or a larger light, unless something else tells. */
function judgeFinish(j: Judge): void {
  const { spec, reads, checks, causes, missing } = j;
  const balls = reads.filter((r): r is Read & { ball: NonNullable<Read["ball"]> } => !!r.ball);
  if (!balls.length) return;
  const wide = (g?: Pair<Gloss>): number | undefined => {
    if (!g || g.ref.none || g.cur.none || g.ref.clipped || g.cur.clipped) return undefined;
    const ratio = g.cur.width / g.ref.width;
    return Math.abs(ratio - 1) > spec.tolerances.width + 0.7 / (g.ref.width * g.ref.r) ? ratio : 1;
  };
  const seen = balls.map((r) => ({ setup: r.setup, r, main: wide(r.ball), other: wide(r.control) }));
  const tell = (g: Gloss) => (g.none ? "none" : { width: round3(g.width), halfEnergyRadius: round3(g.halfEnergy), peak: round4(g.peak), energy: round4(g.energy), centre: { x: round3(g.x), y: round3(g.y) }, burntOut: g.clipped });
  j.data.highlights = balls.map((r) => ({ setup: r.setup.id, channel: "RGB"[r.ball.channel], reference: tell(r.ball.ref), current: tell(r.ball.cur), ...(r.control ? { control: { reference: tell(r.control.ref), current: tell(r.control.cur) } } : {}) }));
  const lost: typeof seen = [];
  const moved: typeof seen = [];
  const strong: { s: (typeof seen)[number]; d: number }[] = [];
  const jump = (g: Pair<Gloss>) => Math.hypot(g.cur.x - g.ref.x, g.cur.y - g.ref.y);
  const far = (g: Pair<Gloss>) => jump(g) > 0.05 + 1 / g.ref.r;
  /** Change of a peak in stops, with the exposure taken out. */
  const power = (r: Read, g: Pair<Gloss>, c: number) => Math.log2(g.cur.peak / g.ref.peak) - (usable(r) && r.card ? Math.log2(r.card.cur.rgb[c] / r.card.ref.rgb[c]) : 0);
  for (const s of seen) {
    const { ref, cur, channel } = s.r.ball;
    const id = `${s.setup.id}-highlight`;
    if (ref.none && cur.none) {
      checks.push({ topic: "finish", id: `${id}-width`, verdict: "pass", said: "the highlight", detail: `The ball of setup "${s.setup.id}" has no highlight on either side.` });
      continue;
    }
    if (ref.none || cur.none) {
      lost.push(s);
      checks.push({ topic: "finish", id: `${id}-width`, verdict: "fail", detail: `The ball of setup "${s.setup.id}" ${ref.none ? "has a highlight, and the reference has none" : "has no highlight, and the reference has one"}.` });
      continue;
    }
    if (s.main === undefined) {
      checks.push({ topic: "finish", id: `${id}-width`, verdict: "unknown", detail: `The highlight of setup "${s.setup.id}" is burnt out ${ref.clipped && cur.clipped ? "on both sides" : ref.clipped ? "in the reference" : "in the current picture"}, so its width and strength are not known.` });
      missing.push(`Setup "${s.setup.id}" with less exposure, so that no highlight is burnt out.`);
    } else {
      checks.push({ topic: "finish", id: `${id}-width`, verdict: s.main === 1 ? "pass" : "fail", said: "the highlight's width", q: quantity(cur.width, ref.width, "of the ball's radius", { error: round3(0.5 / ref.r) }), detail: `The highlight of setup "${s.setup.id}" is ${round2(cur.width)} of the ball's radius wide (half strength), reference ${round2(ref.width)}.` });
      const cards = usable(s.r);
      const d = power(s.r, s.r.ball, channel);
      // A wider highlight is weaker by itself, so its strength is judged only at equal width.
      if (s.main === 1 && Math.abs(d) > 2.5 * spec.tolerances.stops) {
        checks.push({ topic: "finish", id: `${id}-strength`, verdict: "fail", q: quantity(d, 0, "stops"), detail: `The highlight of setup "${s.setup.id}" is ${sayStops(d)} than in the reference${cards ? ", with the exposure taken out" : ""}.` });
        strong.push({ s, d });
        if (!cards) missing.push("A neutral card next to the ball: without it a weaker highlight may be a darker picture.");
      }
    }
    const [gap, off] = [jump(s.r.ball), far(s.r.ball)];
    if (off) moved.push(s);
    checks.push({ topic: "finish", id: `${id}-place`, verdict: off ? "fail" : "pass", said: "the highlight's place", q: quantity(gap, 0, "of the ball's radius"), detail: off ? `The highlight of setup "${s.setup.id}" sits elsewhere on the ball, ${round2(gap)} of its radius away.` : `The highlight of setup "${s.setup.id}" sits where it should.` });
  }
  const say = (w: number) => (w > 1 ? "wider" : "narrower");
  const [surface, lamp] = [(w: number) => (w > 1 ? "rougher" : "smoother"), (w: number) => (w > 1 ? "larger" : "smaller")];
  const off = seen.filter((s) => s.main !== undefined && s.main !== 1);
  const first = off[0];
  if (first) {
    const w = first.main as number;
    const held = off.find((s) => s.other !== undefined);
    const o = held?.other;
    const clear = seen.filter((s) => s.main !== undefined);
    const what = `The highlight is ${round2(w)} times as wide`;
    const test = `Set the surface a little ${w > 1 ? "smoother" : "rougher"} and render the same light again. Do not type in a value read from this.`;
    if (held && o === 1) causes.push({ what: `${what}: the surface is ${surface(w)}.`, basis: "likely", because: "The control ball in the same light kept its highlight, so the light did not change.", test });
    else if (held && o !== undefined && Math.sign(o - 1) === Math.sign(w - 1)) {
      causes.push({ what: `${what}: the light is ${lamp(w)} or ${w > 1 ? "closer" : "further away"}, not the surface ${surface(w)}.`, basis: "likely", because: `The control ball, whose surface is the same on both sides, got ${say(o)} as well (${round2(o)} times).`, test: "Set the size of the light back first, and leave the surface alone." });
      const more = Math.abs(Math.log2(w)) - Math.abs(Math.log2(o));
      if (more > 0.35) causes.push({ what: `The surface may be ${surface(w)} as well.`, basis: "possible", because: "Its highlight changed clearly more than the one of the control ball.", or: ["Surfaces react differently to the same light."], test: "Set the light back and compare again." });
    } else if (clear.length > 1 && off.length === clear.length && off.every((s) => Math.sign((s.main as number) - 1) === Math.sign(w - 1))) causes.push({ what: `${what}: the surface is ${surface(w)}.`, basis: "likely", because: `It changed the same way in every light (${names(clear)}).`, or: [`All lights are ${lamp(w)}.`], test });
    else if (clear.length > 1 && off.length < clear.length) causes.push({ what: `${what} in ${names(off)} only: that light is ${lamp(w)}.`, basis: "likely", because: `In ${names(clear.filter((s) => s.main === 1))} the same surface fits. A ${surface(w)} surface would show in every light.`, test: "Compare the size of that light." });
    else {
      causes.push({ what: `${what}: the surface is ${surface(w)}, or the light is ${lamp(w)}.`, basis: "possible", because: "One ball in one light cannot tell the two apart.", or: [`The surface is ${surface(w)}.`, `The light is ${lamp(w)} or ${w > 1 ? "closer" : "further away"}.`], test: "Put a second ball with an unchanged surface next to it (\"control\"), or use a second light." });
      missing.push('A control ball with the same surface on both sides ("control"), or a second setup with another light.');
    }
  } else {
    const c = seen.find((s) => s.other !== undefined && s.other !== 1);
    if (c) {
      checks.push({ topic: "finish", id: `${c.setup.id}-control-width`, verdict: "fail", detail: `The highlight of the control ball is ${round2(c.other as number)} times as wide as in the reference.` });
      causes.push({ what: `The light is ${lamp(c.other as number)}: the highlight of the control ball is ${round2(c.other as number)} times as wide.`, basis: "possible", because: "The tested ball looks the same, so its surface may have been changed to hide it.", or: ["The control ball does not have the same surface on both sides."], test: "Set the size of the light back first, then compare the ball." });
    }
  }
  if (lost.length) {
    const { ref } = lost[0].r.ball;
    const also = lost.some((s) => s.r.control && !!s.r.control.ref.none !== !!s.r.control.cur.none);
    causes.push({ what: ref.none ? "The ball has a highlight that the reference does not have." : "The ball has lost its highlight.", basis: also ? "likely" : "possible", because: also ? "So has the control ball, which points to the light." : "Nothing stands out from its even shading on one side.", or: also ? ["The light that makes it is off or elsewhere."] : [ref.none ? "The surface is smoother or reflects more." : "The surface is much rougher or reflects less.", "The light that makes it changed."], test: "Look at the control ball in the same light." });
  }
  // The control ball stands in the same light: what it does not show is not the light.
  const [alone, together] = [true, false].map((only) => moved.filter(({ r: { control: c } }) => only === (!!c && !c.ref.none && !c.cur.none && !far(c))));
  if (together.length) causes.push({ what: `The highlight sits on another place of the ball in ${names(together)}: the light comes from another direction.`, basis: "likely", because: "The place of a highlight depends on light and camera, not on the finish.", or: ["The camera moved around the ball."], test: "Set the direction of the light right before judging the finish." });
  if (alone.length) causes.push({ what: `The highlight moved on the tested ball only, in ${names(alone)}: the light did not move.`, basis: "likely", because: "The highlight of the control ball stayed where it was.", or: ["The marked circle does not fit the ball.", "The ball or its surface directions (normals) changed."], test: "Check the circle around the ball first." });
  if (strong.length) {
    const { s, d } = strong[0];
    const small = 2.5 * spec.tolerances.stops;
    const c = s.other === 1 && s.r.control ? power(s.r, s.r.control, 1) : undefined;
    const held = c !== undefined && Math.abs(c) <= small;
    const [known, less] = [usable(s.r) || held, d < 0];
    const light = known ? "The light that it mirrors changed, but not the light on the card." : "The exposure changed.";
    if (c !== undefined && !held && Math.abs(c - d) <= small) causes.push({ what: `The highlight is ${sayStops(d)} on both balls: the light that they mirror changed, not the surface.`, basis: "likely", because: "The control ball has the same surface on both sides, and it changed as much.", test: "Set the strength of that light back first, and leave the surface alone." });
    else if (Math.max(s.r.ball.ref.width, s.r.ball.cur.width) > WIDE) causes.push({ what: `The highlight is ${sayStops(d)}, and too wide to measure its width well: the surface is ${less ? "rougher or reflects less" : "smoother or reflects more"}.`, basis: "possible", because: "A wide, faint highlight runs into the even shading of the ball.", or: [`Only its roughness or only its reflection changed.`, ...(held ? [] : [light])], test: "Change the roughness a little, then the strength of the reflection, and compare after each." });
    else causes.push({ what: `The highlight is ${sayStops(d)} at the same width: the surface reflects ${less ? "less" : "more"}.`, basis: known ? "likely" : "possible", because: held ? "The control ball in the same light kept its highlight." : known ? "The change of the card was taken out." : "No card shows whether the whole picture changed.", ...(held ? {} : { or: [light] }), test: "Change only the strength of the reflection (specular), not the roughness." });
  }
}

type Relief = "ok" | "gone" | "off";

/** Two light directions: paint stays, relief moves. */
function judgeRelief(j: Judge): Relief {
  const { spec, reads, checks, causes, missing, notes } = j;
  const lit = reads.filter((r) => r.swatch && !r.unlit);
  if (lit.length < 2) return "ok";
  const one = lit.find((r) => r.setup.light);
  const other = one && lit.find((r) => r.setup.light && r.setup.light !== one.setup.light);
  if (!one || !other) {
    notes.push('Relief was not judged: it needs two setups whose "light" names differ.');
    return "ok";
  }
  const measure = (side: "ref" | "cur") => {
    const [a, b] = [one.swatch![side], other.swatch![side]];
    if (a.field.w !== b.field.w || a.field.h !== b.field.h || Math.max(a.field.clipped, b.field.clipped) > 0.05) return undefined;
    const { w, h, ok } = a.field;
    const step = Math.max(1, Math.ceil((w * h) / 40_000)) | 1;
    const at: number[] = [];
    for (let i = 0; i < w * h; i += step) if (ok[i] && b.field.ok[i]) at.push(i);
    if (at.length < 100) return undefined;
    const light = (f: Field, i: number) => Math.log2(lum([f.lin[0][i], f.lin[1][i], f.lin[2][i]]) + 0.004);
    // Whatever both lights show alike is paint and drops out of the difference. A slow slope is the light itself.
    const diff = at.map((i) => light(a.field, i) - light(b.field, i));
    const basis = at.map((i) => { const [x, y] = [(2 * (i % w)) / w - 1, (2 * Math.floor(i / w)) / h - 1]; return [1, x, y, x * x, y * y, x * y]; });
    const k = solve(basis, diff, () => true);
    const rest = diff.map((v, i) => v - basis[i].reduce((s, q, c) => s + q * k[c], 0));
    return { strength: ((quantile(rest, 0.9) as number) - (quantile(rest, 0.1) as number)) / 2, rest, size: `${w}x${h}` };
  };
  const [r, c] = [measure("ref"), measure("cur")];
  if (!r || !c) {
    checks.push({ id: "relief", topic: "relief", verdict: "unknown", detail: "Relief could not be judged: the swatch has another size in the two lights, is burnt out or is covered." });
    missing.push("The swatch as one same box under both lights, not burnt out.");
    return "ok";
  }
  const quiet = 0.05;
  j.data.relief = { setups: [one.setup.id, other.setup.id], referenceStops: round3(r.strength), currentStops: round3(c.strength) };
  if (Math.max(r.strength, c.strength) < quiet) {
    checks.push({ id: "relief", topic: "relief", verdict: "pass", said: "the relief", detail: "Nothing on the swatch moves with the light, on either side." });
    return "ok";
  }
  const ratio = c.strength / Math.max(r.strength, 1e-6);
  const [gone, fresh] = [c.strength < Math.max(quiet, 0.2 * r.strength), r.strength < Math.max(quiet, 0.2 * c.strength)];
  let turned = false;
  if (!gone && !fresh && r.size === c.size && r.rest.length === c.rest.length) {
    const [ab, aa, bb] = r.rest.reduce(([p, q, s], v, i) => [p + v * c.rest[i], q + v * v, s + c.rest[i] ** 2], [0, 0, 0]);
    turned = ab / Math.sqrt(aa * bb) < -0.5;
  }
  const off = gone || fresh || turned || Math.abs(ratio - 1) > spec.tolerances.relief;
  checks.push({ id: "relief", topic: "relief", verdict: off ? "fail" : "pass", said: "the relief", q: quantity(c.strength, r.strength, "stops between the lights"), detail: gone ? "Details that move with the light in the reference stay where they are now." : fresh ? "Details move with the light now, and stay where they are in the reference." : turned ? "Details move against the light, compared with the reference." : off ? `Details change ${round2(ratio)} times as much between the two lights as in the reference.` : "Details move with the light as in the reference." });
  if (off) causes.push(gone || fresh
    ? { what: gone ? "The relief is missing: the details are only painted on." : "The surface has relief where the reference is only painted.", basis: "likely", because: `Between the two lights the details ${gone ? "did not change" : "changed"}; in the reference they ${gone ? "did" : "did not"}.`, or: ["Both pictures of one side were made with the same light."], test: `Check that the normal or bump map is ${gone ? "connected" : "meant to be there"}.` }
    : turned ? { what: "The relief is turned inside out: raised and sunk parts changed places.", basis: "possible", because: "The details react to the two lights the opposite way.", or: ["The two lights are swapped on one side.", "The pattern is shifted by half a repeat."], test: "Check the direction of the normal map (its green or red channel)." }
    : { what: `The relief is ${ratio > 1 ? "stronger" : "weaker"}: details change ${round2(ratio)} times as much between the lights.`, basis: "possible", because: "Paint stays the same under both lights and drops out of this number.", or: ["The lights stand at another height."], test: "Change only the strength of the relief." });
  return gone ? "gone" : off ? "off" : "ok";
}

/** Colour fields: the card, the swatch, and the swatch as it would look with the card of the reference. */
async function colourPicture(list: Read[]): Promise<Buffer> {
  const [T, row] = [58, 46];
  let body = "";
  let y = T;
  const field = (x: number, c: RGB | undefined) => (c ? `<rect x="${x}" y="${y}" width="110" height="${row - 8}" fill="${cssOf(c)}" stroke="#6b7280"/>` : svgText(x, y + 22, "none"));
  for (const r of list) {
    const s = r.swatch as NonNullable<Read["swatch"]>;
    // The setup's name has a line of its own: a long one would run under the colour fields.
    body += svgText(8, y + 12, r.setup.id, { size: 12, bold: true });
    y += 20;
    body += `${svgText(8, y + 22, "card", { size: 12 })}${field(200, r.card?.ref.rgb)}${field(320, r.card?.cur.rgb)}`;
    y += row;
    s.colours.forEach(({ ref: c, cur: now }, i) => {
      const evened = now && r.card && !r.card.bad ? (now.map((v, k) => (v * r.card!.ref.rgb[k]) / Math.max(1e-6, r.card!.cur.rgb[k])) as RGB) : undefined;
      body += `${svgText(8, y + 22, `colour ${i + 1}`, { size: 12 })}${field(200, c)}${field(320, now)}${field(440, evened)}`;
      y += row;
    });
  }
  return svgPicture(600, y + 6, `${svgText(8, 20, "Medians of the card and of the swatch", { bold: true })}${svgText(200, 46, "reference")}${svgText(320, 46, "now")}${svgText(440, 46, "now, same light")}${body}`);
}
