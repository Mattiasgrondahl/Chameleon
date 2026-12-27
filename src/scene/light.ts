// The lighting inspector: named patches of two pictures, and a shadow somebody marked.
//
// One picture mixes lamps, exposure, display curve and paint. What separates them is which patches move
// together: so every patch is measured by itself, a neutral card says what the whole picture did, and only
// what the card does not explain is blamed on a single light or surface.
import { z } from "zod";
import { InputError } from "../capture.js";
import { saveEvidence } from "../checks/evidence.js";
import type { CheckContext } from "../checks/page.js";
import { round2 } from "../checks/verdict.js";
import type { Rect } from "../types.js";
import { finite, idSchema, loadRaster, median, pairPicture, pointSchema, quantile, quantity, round3, signed, svgPicture, svgText, toLinear, verdictOf, type Cause, type Raster, type SceneCheck, type SceneOutcome } from "./common.js";

export type RGB = [number, number, number];
type Point = z.infer<typeof pointSchema>;

export const boxSchema = z.object({ x: finite.min(0), y: finite.min(0), width: finite.min(2), height: finite.min(2) }).strict();
/** srgb: plain sRGB code of linear light. linear: stored values are light already. tone-mapped: a curve was applied first. */
export const displaySchema = z.enum(["srgb", "linear", "tone-mapped"]);
export type Display = z.infer<typeof displaySchema>;

const shadowSchema = z
  .object({
    /** Where the object meets the floor, and where the shadow of its top ends. Image px. */
    contact: pointSchema,
    tip: pointSchema,
    /** A line that crosses one clean shadow edge, from one flat side to the other. */
    edge: z.object({ from: pointSchema, to: pointSchema }).strict().optional(),
  })
  .strict();

export const lightSchema = z
  .object({
    version: z.literal(1),
    op: z.literal("light"),
    display: displaySchema.optional(),
    reference: z.object({ image: z.string().min(1).max(400) }).strict(),
    current: z.object({ image: z.string().min(1).max(400) }).strict(),
    patches: z
      .array(
        z
          .object({
            id: idSchema,
            /** neutral: a grey or white card. unlit: a surface no lamp changes, such as a self-lit sign. near, far: neutral targets at two distances. */
            role: z.enum(["neutral", "lit", "shade", "subject", "highlight", "background", "near", "far", "unlit", "other"]),
            reference: boxSchema,
            /** Left out: the same box as in the reference. */
            current: boxSchema.optional(),
          })
          .strict(),
      )
      .max(24)
      .default([]),
    shadow: z.object({ reference: shadowSchema, current: shadowSchema }).strict().optional(),
    tolerances: z
      .object({
        /** Brightness, in stops (a factor of two is one stop). */
        stops: z.number().min(0.02).max(2).default(0.1),
        /** Colour apart from brightness: distance between the shares of red, green and blue. */
        tint: z.number().min(0.002).max(0.5).default(0.015),
        angleDeg: z.number().min(0.5).max(45).default(3),
        /** Shadow length, as a share of the reference length. */
        length: z.number().min(0.01).max(1).default(0.05),
        edgePx: z.number().min(0.5).max(50).default(1.5),
      })
      .strict()
      .prefault({}),
  })
  .strict();
export type LightSpec = z.infer<typeof lightSchema>;
type Role = LightSpec["patches"][number]["role"];

// ---- Measuring -------------------------------------------------------------------------------------

export const decoder = (display: Display | undefined) => (v: number): number => (display === "linear" ? v / 255 : toLinear(v));
const encode = (l: number, display?: Display): number => (display === "linear" ? l * 255 : 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
export const lum = (c: RGB): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** Linear light as a colour for a report picture. */
export const cssOf = (c: RGB): string => `rgb(${c.map((v) => Math.round(Math.min(255, Math.max(0, encode(v))))).join(",")})`;

/** How many stops brighter `current` is. Undefined for no light at all: zero has no ratio. */
export function stopDifference(current: number, reference: number): number | undefined {
  return Number.isFinite(current) && Number.isFinite(reference) && current > 0 && reference > 0 ? Math.log2(current / reference) : undefined;
}

/** How far rounding to whole channel values may move a level, in stops. */
export function roundingStops(level: number, display?: Display): number {
  const v = encode(level, display);
  const at = decoder(display);
  return v < 1.5 ? Infinity : Math.log2(at(v + 0.5) / at(v - 0.5)) / 2;
}

/** The shares of red, green and blue: a colour without its brightness. */
export function chroma(c: RGB): RGB {
  const s = c[0] + c[1] + c[2];
  return s > 0 ? [c[0] / s, c[1] / s, c[2] / s] : [1 / 3, 1 / 3, 1 / 3];
}
const apart = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The direction of a colour change in one word. */
export function tintWord(from: RGB, to: RGB): string {
  const [r, g, b] = [0, 1, 2].map((i) => to[i] - from[i]);
  if (Math.abs(r - b) >= Math.abs(1.5 * g)) return r > b ? "warmer" : "cooler";
  return g > 0 ? "greener" : "more magenta";
}

export interface Patch {
  /** Median of each channel, linear light, 0 to 1. */
  rgb: RGB;
  /** Luminance below which 5, 25, 50, 75 and 95 percent of the pixels lie. */
  q: [number, number, number, number, number];
  /** The darkest and the brightest pixel, luminance. */
  ends: [number, number];
  clipped: number;
  black: number;
  contrast: number;
  /** Share of pixels that are not see-through. */
  seen: number;
}

export function measurePatch(r: Raster, box: Rect, label: string, display?: Display): Patch {
  const [x0, y0, x1, y1] = [Math.round(box.x), Math.round(box.y), Math.round(box.x + box.width), Math.round(box.y + box.height)];
  if (x0 < 0 || y0 < 0 || x1 > r.width || y1 > r.height) throw new InputError(`${label} reaches outside its picture (${r.width}x${r.height} px).`);
  if ((x1 - x0) * (y1 - y0) < 16) throw new InputError(`${label} holds fewer than 16 px. Draw it larger.`);
  const at = Float64Array.from({ length: 256 }, (_, v) => decoder(display)(v));
  const total = (x1 - x0) * (y1 - y0);
  // An odd step keeps huge patches quick without falling into step with stripes.
  const step = total > 400_000 ? Math.ceil(total / 400_000) | 1 : 1;
  // Typed arrays sort as numbers and in place: a general quantile would copy and sort a large patch eight times.
  const channels = [0, 1, 2].map(() => new Uint8Array(Math.ceil(total / step)));
  const light = new Float64Array(channels[0].length);
  let [n, clip, black, looked] = [0, 0, 0, 0];
  for (let k = 0; k < total; k += step) {
    const i = ((y0 + Math.floor(k / (x1 - x0))) * r.width + x0 + (k % (x1 - x0))) * 4;
    const d = r.data;
    looked++;
    if (d[i + 3] < 250) continue;
    for (let j = 0; j < 3; j++) channels[j][n] = d[i + j];
    light[n++] = lum([at[d[i]], at[d[i + 1]], at[d[i + 2]]]);
    if (Math.max(d[i], d[i + 1], d[i + 2]) >= 254) clip++;
    if (Math.max(d[i], d[i + 1], d[i + 2]) <= 1) black++;
  }
  const share = (p: number, nth: (k: number) => number) => {
    const k = p * Math.max(0, n - 1);
    return n ? nth(Math.floor(k)) + (nth(Math.ceil(k)) - nth(Math.floor(k))) * (k - Math.floor(k)) : 0;
  };
  const [red, green, blue] = channels.map((l) => l.subarray(0, n).sort()).map((l) => share(0.5, (k) => at[l[k]]));
  const sorted = light.subarray(0, n).sort();
  const q = [0.05, 0.25, 0.5, 0.75, 0.95].map((p) => share(p, (k) => sorted[k])) as Patch["q"];
  return { rgb: [red, green, blue], q, ends: n ? [sorted[0], sorted[n - 1]] : [0, 0], clipped: n ? clip / n : 0, black: n ? black / n : 0, contrast: q[0] + q[4] > 0 ? (q[4] - q[0]) / (q[4] + q[0]) : 0, seen: n / looked };
}

/** From this share on, the middle of a patch says more about the limit of the display than about the light. */
export const TOO_MANY_CLIPPED = 0.25;
/** A share of a patch that is worth a word. A rule of thumb: about the darkest or brightest part that is measured by itself. */
const NOTICEABLE = 0.05;
/** Less light than this is no longer stored in 8 bits. */
const LEAST = 1e-4;

export interface Edge {
  /** Distance between 10 and 90 percent of the step, px, at a right angle to the edge. */
  width?: number;
  error: number;
  why?: string;
  /** Middle profile, 0 to 1, for the picture. */
  profile: { x: number; y: number }[];
  /** Light on the dark and on the bright side of the step, and how well the cuts agree on their ratio, stops. */
  sides: [number, number, number];
}

/** The width of a light-dark edge from several parallel cuts. */
export function edgeWidth(r: Raster, from: Point, to: Point, display?: Display): Edge {
  const at = decoder(display);
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  const none = (why: string, profile: Edge["profile"] = []): Edge => ({ error: 0, why, profile, sides: [0, 0, 0] });
  if (len < 8) return none("the line across it is shorter than 8 px");
  const [ux, uy] = [(to.x - from.x) / len, (to.y - from.y) / len];
  let clipped = 0;
  const light = (x: number, y: number): number | undefined => {
    const [cx, cy] = [x - 0.5, y - 0.5];
    const [i, j] = [Math.floor(cx), Math.floor(cy)];
    if (i < 0 || j < 0 || i + 1 >= r.width || j + 1 >= r.height) return undefined;
    let v = 0;
    for (const [dx, dy, w] of [[0, 0, (1 - cx + i) * (1 - cy + j)], [1, 0, (cx - i) * (1 - cy + j)], [0, 1, (1 - cx + i) * (cy - j)], [1, 1, (cx - i) * (cy - j)]]) {
      const p = ((j + dy) * r.width + i + dx) * 4;
      if (Math.max(r.data[p], r.data[p + 1], r.data[p + 2]) >= 254) clipped++;
      v += w * lum([at(r.data[p]), at(r.data[p + 1]), at(r.data[p + 2])]);
    }
    return v;
  };
  const n = Math.ceil(len * 2) + 1;
  const found: { off: number; width: number; mid: number; sides: [number, number]; profile: Edge["profile"] }[] = [];
  let why = "there is no clear step from light to dark on the line";
  let looked = 0;
  for (const off of [0, -2, 2, -4, 4, -6, 6]) {
    const v = Array.from({ length: n }, (_, k) => light(from.x + (ux * len * k) / (n - 1) - uy * off, from.y + (uy * len * k) / (n - 1) + ux * off));
    if (v.some((x) => x === undefined)) continue;
    looked += n * 4;
    const s = v as number[];
    const end = Math.max(2, Math.floor(n * 0.15));
    const [lo, hi] = [median(s.slice(0, end)) as number, median(s.slice(-end)) as number];
    if (!isStep(lo, hi)) continue;
    const u = s.map((x) => (x - lo) / (hi - lo));
    const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
    const half = Math.ceil(end / 2);
    if (Math.abs(mean(u.slice(0, half)) - mean(u.slice(half, end))) > 0.06 || Math.abs(mean(u.slice(-half)) - mean(u.slice(-end, -half))) > 0.06) {
      why = "the line does not start and end on flat ground";
      continue;
    }
    const cross = (level: number, k: number) => k - 1 + (level - u[k - 1]) / (u[k] - u[k - 1]);
    const top = u.findIndex((x) => x >= 0.9);
    let low = top;
    while (low > 0 && u[low - 1] > 0.1) low--;
    let mid = top;
    while (mid > 0 && u[mid - 1] > 0.5) mid--;
    if (top < 1 || low < 1) continue;
    const px = len / (n - 1);
    found.push({ off, width: (cross(0.9, top) - cross(0.1, low)) * px, mid: cross(0.5, mid) * px, sides: [Math.min(lo, hi), Math.max(lo, hi)], profile: u.map((y, k) => ({ x: k * px, y })) });
  }
  if (looked && clipped / looked > 0.1) return none("one side of it is burnt out, so the step is cut off", found[0]?.profile);
  if (found.length < 3) return none(why, found[0]?.profile);
  // A line that meets the edge at a slant reads too wide. The middle of each cut shows the slant.
  const ends = [...found].sort((a, b) => a.off - b.off);
  const slant = (ends[ends.length - 1].mid - ends[0].mid) / (ends[ends.length - 1].off - ends[0].off);
  const right = Math.cos(Math.atan(slant));
  const widths = found.map((f) => f.width * right);
  const spread = (l: number[]) => ((quantile(l, 0.75) as number) - (quantile(l, 0.25) as number)) / 2;
  const side = (i: 0 | 1) => median(found.map((f) => f.sides[i])) as number;
  return { width: median(widths), error: Math.max(0.5, spread(widths)), profile: found[0].profile, sides: [side(0), side(1), spread(found.map((f) => Math.log2(Math.max(f.sides[0], LEAST) / f.sides[1])))] };
}

/** Lines over a plain axis, for profiles across an edge or a highlight. */
export async function linePicture(o: { title: string; x: string; reference: { x: number; y: number }[]; current: { x: number; y: number }[] }): Promise<Buffer> {
  const [W, H, L, T, B] = [760, 340, 50, 58, 36];
  const all = [...o.reference, ...o.current];
  if (!all.length) return svgPicture(W, H, svgText(L, 22, `${o.title}: nothing was measured`));
  const span = (f: (p: { x: number; y: number }) => number) => all.reduce(([a, b], p) => [Math.min(a, f(p)), Math.max(b, f(p))], [Infinity, -Infinity]);
  const [x0, x1] = span((p) => p.x);
  const [y0, y1] = span((p) => p.y);
  const at = (p: { x: number; y: number }) => `${(L + ((p.x - x0) / (x1 - x0 || 1)) * (W - L - 20)).toFixed(1)},${(H - B - ((p.y - y0) / (y1 - y0 || 1)) * (H - T - B)).toFixed(1)}`;
  const line = (l: { x: number; y: number }[], color: string, dash: string) => `<polyline fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="${dash}" points="${l.map(at).join(" ")}"/>`;
  return svgPicture(W, H, `${svgText(L, 22, o.title, { bold: true })}${svgText(L, 44, "reference (solid)", { color: "#0072e6" })}${svgText(L + 150, 44, "now (dashed)", { color: "#c25e00" })}${line(o.reference, "#0072e6", "")}${line(o.current, "#c25e00", "9 6")}${svgText(L, H - 12, `${round2(x0)}`)}${svgText(W - 20, H - 12, `${round2(x1)} ${o.x}`, { anchor: "end" })}${svgText(6, T + 6, String(round2(y1)))}${svgText(6, H - B, String(round2(y0)))}`);
}

// ---- Comparing -------------------------------------------------------------------------------------

interface Seen {
  id: string;
  role: Role;
  ref: Patch;
  cur: Patch;
  /** Why there is no ratio. */
  stuck?: "clipped" | "black" | "hidden";
  /** Current minus reference, stops. */
  s: number;
  err: number;
  /** So much of it moved by another amount than its middle that the middle is no measure either. */
  mixed: boolean;
  /** At least a small part of it moved by another amount, or can be seen through on one side only. */
  partly: boolean;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const sayStops = (s: number): string => `${round2(Math.abs(s))} stop${round2(Math.abs(s)) === 1 ? "" : "s"} ${s > 0 ? "brighter" : "darker"}`;
const names = (l: { id: string }[]): string => (l.length > 5 ? `${names(l.slice(0, 4))} and ${l.length - 4} more` : l.map((p) => `"${p.id}"`).join(", "));
const are = (l: unknown[]) => (l.length > 1 ? "are" : "is");
const listed = (...l: (string | false | undefined)[]) => l.filter(Boolean).join(" and ");
const percent = (v: number) => `${Math.round(v * 100)}%`;
/** Roles a scene can do without: a limit reached on both sides does not hold the result back. */
const SOFT: readonly Role[] = ["highlight", "background", "other", "unlit"];

/** What one factor per channel did to a set of patches. Channels with almost no light say nothing. */
function gainOf(list: readonly Seen[]): RGB {
  const all = median(list.map((p) => p.s)) ?? 0;
  return [0, 1, 2].map((c) => median(list.flatMap((p) => (p.ref.rgb[c] > 0.004 && p.cur.rgb[c] > 0.0005 && p.ref.rgb[c] > 0.15 * Math.max(...p.ref.rgb) ? [p.cur.rgb[c] / p.ref.rgb[c]] : []))) ?? 2 ** all) as RGB;
}
const times = (a: RGB, b: RGB): RGB => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
/** A share `w` of the way from one factor to another. */
const mix = (a: RGB, b: RGB, w: number): RGB => [0, 1, 2].map((c) => a[c] + (b[c] - a[c]) * w) as RGB;
/** Where `v` lies on the way from `a` to `b`: 0 at `a`, 1 at `b`. */
const along = (v: RGB, a: RGB, b: RGB): number => a.reduce((n, x, c) => n + (b[c] - x) * (v[c] - x), 0) / (a.reduce((n, x, c) => n + (b[c] - x) ** 2, 0) || 1);
const ONE: RGB = [1, 1, 1];
/** Two channels changed places. No curve that only rises can do that, so the colour itself is another one. */
const reordered = (p: Seen) => [[0, 1], [0, 2], [1, 2]].some(([i, j]) => {
  const [r, c] = [Math.log2((p.ref.rgb[i] + 1e-4) / (p.ref.rgb[j] + 1e-4)), Math.log2((p.cur.rgb[i] + 1e-4) / (p.cur.rgb[j] + 1e-4))];
  return r * c < 0 && Math.min(Math.abs(r), Math.abs(c)) > 0.25;
});

export async function inspectLight(ctx: CheckContext, spec: LightSpec): Promise<SceneOutcome> {
  if (!spec.patches.length && !spec.shadow) throw new InputError('Give "patches", a "shadow", or both: without them there is nothing to measure.');
  const twice = spec.patches.find((p, i) => spec.patches.findIndex((o) => o.id === p.id) !== i);
  if (twice) throw new InputError(`Two patches have the id "${twice.id}".`);
  const t = spec.tolerances.stops;
  const tone = spec.display === "tone-mapped";
  const code = (level: number) => encode(level, spec.display);
  const [a, b] = [await loadRaster(ctx, spec.reference.image, "Reference"), await loadRaster(ctx, spec.current.image, "Current")];
  const sameSize = a.width === b.width && a.height === b.height;
  const checks: SceneCheck[] = [];
  const missing: string[] = [];
  const notes: string[] = [];
  const seen: Seen[] = [];

  for (const p of spec.patches) {
    if (!p.current && !sameSize) throw new InputError(`The pictures have other sizes, so the patch "${p.id}" needs its own box in "current".`);
    const [ref, cur] = [measurePatch(a, p.reference, `Patch "${p.id}" in the reference`, spec.display), measurePatch(b, p.current ?? p.reference, `Patch "${p.id}" in the current picture`, spec.display)];
    const err = roundingStops(ref.q[2], spec.display) + roundingStops(cur.q[2], spec.display);
    const s = stopDifference(cur.q[2], ref.q[2]);
    const stuck = Math.min(ref.seen, cur.seen) < 0.5 ? "hidden" : Math.max(ref.clipped, cur.clipped) > TOO_MANY_CLIPPED ? "clipped" : s === undefined || err > 0.6 ? "black" : undefined;
    // In noise, the darkest and brightest 5 percent start 1.22 times as far from the middle as the quartiles lie apart.
    const grain = 1.22 * Math.max(...[ref, cur].map((m) => Math.log2(Math.max(m.q[3], LEAST) / Math.max(m.q[1], LEAST))));
    const leaves = (from: Patch, to: Patch, by: number, i: number, slack: number) => {
      const room = slack + roundingStops(from.q[i], spec.display) + err;
      const [least, most, is] = [from.q[i] * 2 ** (by - room), from.q[i] * 2 ** (by + room), to.q[i]].map((v) => code(Math.min(1, v)));
      return Number.isFinite(room) && (is < least - 1 || is > most + 1);
    };
    // Both ways: a level of zero has no ratio, but the other side may have one.
    const some = (ends: number[], slack: number) => s !== undefined && !stuck && ends.some((i) => leaves(ref, cur, s, i, slack) || leaves(cur, ref, -s, i, slack));
    const mixed = some([1, 3], 0.25 + 2 * t);
    seen.push({ id: p.id, role: p.role, ref, cur, stuck, s: s ?? 0, err: Number.isFinite(err) ? err : 0, mixed, partly: mixed || some([0, 4], 2 * t + grain) || Math.abs(cur.seen - ref.seen) > NOTICEABLE });
  }
  const tintErr = (p: Seen) => 0.4 * [p.ref, p.cur].reduce((n, m) => n + chroma(m.rgb).reduce((k, c, i) => k + (m.rgb[i] > 0 ? c * (2 ** Math.min(1, roundingStops(m.rgb[i], spec.display)) - 1) : 0), 0), 0);
  const tinted = (p: Seen, k: RGB = ONE) => apart(chroma(times(p.ref.rgb, k)), chroma(p.cur.rgb)) > spec.tolerances.tint + tintErr(p);
  const moved = (p: Seen) => Math.abs(p.s) > t + p.err;

  for (const p of seen) {
    const lead = `${p.role === "other" ? "Patch" : cap(p.role)} "${p.id}"`;
    const [hidden, was] = [1 - p.cur.seen, 1 - p.ref.seen];
    if (Math.abs(hidden - was) > NOTICEABLE) checks.push({ id: `${p.id}-hidden`, verdict: "fail", q: quantity(hidden, was, "share"), detail: `${lead}: ${percent(hidden)} of it is see-through now, reference ${percent(was)}.` });
    else if (hidden > NOTICEABLE && p.stuck !== "hidden") checks.push({ id: `${p.id}-hidden`, verdict: "unknown", detail: `${lead}: ${percent(hidden)} of it is see-through, so only the rest was compared.` });
    if (p.stuck === "hidden") {
      checks.push({ id: `${p.id}-brightness`, verdict: "unknown", detail: `${lead}: most of it is see-through, so there is no surface to measure.` });
      continue;
    }
    if (p.stuck) {
      const share = (m: Patch) => (p.stuck === "clipped" ? m.clipped : m.black);
      const at = p.stuck === "clipped" ? "burnt out" : "black";
      const [r, c] = [share(p.ref), share(p.cur)];
      const same = Math.abs(r - c) <= NOTICEABLE;
      checks.push({ id: `${p.id}-brightness`, verdict: "unknown", ...(same && SOFT.includes(p.role) ? { optional: true } : {}), detail: `${lead}: ${p.stuck === "black" && Math.max(r, c) <= NOTICEABLE ? `it is almost black, ${round2(code(p.cur.q[2]))} of 255 in the picture, reference ${round2(code(p.ref.q[2]))}` : `${percent(c)} of it is ${at}, reference ${percent(r)}`}. ${p.stuck === "clipped" ? "The light behind a burnt out patch is not stored" : "So little light has no reliable ratio"}, so no difference is given.` });
      const bound = p.stuck === "clipped" && c > r;
      if (!same || (p.stuck === "black" && Math.abs(p.ref.q[2] - p.cur.q[2]) > 0.003)) checks.push({ id: `${p.id}-${p.stuck === "clipped" ? "clipping" : "black"}`, verdict: "fail", q: quantity(c, r, "share"), detail: same ? `${lead} has another level than the reference (${round2(code(p.cur.q[2]))} against ${round2(code(p.ref.q[2]))} of 255 in the picture).` : `${lead} is ${at} ${c > r ? "now, and is not in the reference" : "in the reference, and is not now"}.${bound ? " Its detail is lost." : ""}` });
      continue;
    }
    checks.push({ id: `${p.id}-brightness`, verdict: moved(p) ? "fail" : "pass", q: tone ? quantity(code(p.cur.q[2]), code(p.ref.q[2]), "picture value, 0 to 255", { error: 1 }) : quantity(p.s, 0, "stops", { error: round3(p.err) }), detail: moved(p) ? tone ? `${lead} is ${p.s > 0 ? "brighter" : "darker"} than in the reference: ${Math.round(code(p.cur.q[2]))} of 255 in the picture, reference ${Math.round(code(p.ref.q[2]))}.` : `${lead} is ${sayStops(p.s)} than in the reference.` : `${lead} is as bright as in the reference.` });
    if (tinted(p) || p.role === "neutral") checks.push({ id: `${p.id}-colour`, verdict: tinted(p) ? "fail" : "pass", q: quantity(apart(chroma(p.ref.rgb), chroma(p.cur.rgb)), 0, "colour share"), detail: tinted(p) ? `${lead} is ${tintWord(chroma(p.ref.rgb), chroma(p.cur.rgb))} than in the reference, apart from its brightness.` : `${lead} has the colour it should have.` });
    if (p.partly && Math.abs(hidden - was) <= NOTICEABLE) checks.push({ id: `${p.id}-contrast`, verdict: "fail", q: quantity(p.cur.contrast, p.ref.contrast, "contrast"), detail: `${lead}: a part of it changed by another amount than the rest. Something may cover it, or an edge runs through the box.` });
    if (p.cur.clipped - p.ref.clipped > NOTICEABLE) checks.push({ id: `${p.id}-clipping`, verdict: "fail", q: quantity(p.cur.clipped, p.ref.clipped, "share"), detail: `${lead}: ${percent(p.cur.clipped)} of it is burnt out now, reference ${percent(p.ref.clipped)}.` });
  }

  const shadow = spec.shadow ? compareShadow(spec, a, b, checks, missing) : undefined;
  const { causes, aside } = explain(spec, seen, { moved, tinted, shadow }, checks, missing);

  if (spec.display === undefined) notes.push('The pictures are compared as they are displayed. Without "display" it is not known whether a tone curve was applied, so stops say how it looks, not how strong a lamp is.');
  if (tone) notes.push("The pictures went through a tone curve. It bends brightness, so no lamp or exposure value can be read from them.");
  if (spec.shadow && !shadow?.edges) notes.push('Only the marked points of the shadow were compared, not how dark or soft it is. An "edge" line across it in both pictures adds that.');
  const cards = seen.filter((p) => p.role === "neutral");
  const verdict = verdictOf(checks);
  if (seen.length && !cards.length) {
    if (verdict === "fail" && seen.some((p) => p.stuck || moved(p) || tinted(p))) missing.push("A neutral (grey or white) card in the same light in both pictures. It tells exposure from a changed surface.");
    else notes.push("There is no neutral card among the patches, so exposure and light colour are not checked by themselves.");
  } else if (cards.length && cards.every((p) => p.stuck)) missing.push(`A neutral card that is neither burnt out nor black in both pictures. ${names(cards)} cannot be measured.`);

  const evidence = [await saveEvidence(ctx.outDir, "scene-light-pair", await pairPicture({ label: "Reference", raster: a }, { label: "Now", raster: b }, spec.patches.every((p) => !p.current) ? spec.patches.map((p) => ({ box: p.reference, label: p.id })) : []))];
  if (seen.length) evidence.push(await saveEvidence(ctx.outDir, "scene-light-patches", await patchPicture(seen, tone ? code : undefined)));
  if (spec.shadow) evidence.push(await saveEvidence(ctx.outDir, "scene-light-shadow", await shadowPicture(spec.shadow)));
  if (shadow?.edges) evidence.push(await saveEvidence(ctx.outDir, "scene-light-edge", await linePicture({ title: "Across the shadow edge, 0 to 1", x: "px", reference: shadow.edges[0].profile, current: shadow.edges[1].profile })));

  const firstFail = checks.find((c) => c.verdict === "fail");
  const cardFits = cards.length > 0 && cards.every((p) => !p.stuck && !moved(p) && !tinted(p));
  const headline = causes.length ? `${cardFits ? "The neutral card fits. " : ""}${causes[0].what}${causes.length > 1 ? ` ${causes.length - 1} more difference${causes.length > 2 ? "s" : ""} on top of it.` : ""}`
    : firstFail ? firstFail.detail : verdict === "pass" ? `The light fits: ${[seen.length ? `${seen.length} patch${seen.length > 1 ? "es" : ""}` : "", spec.shadow ? (shadow?.edges ? "the shadow" : "the marks of the shadow") : ""].filter(Boolean).join(" and ")} compared, nothing is off.` : (checks.find((c) => c.verdict === "unknown")?.detail ?? "Nothing could be compared.");
  return {
    verdict, headline, checks, causes: [...causes, ...aside], missing: [...new Set(missing)], evidence, notes,
    data: {
      display: spec.display ?? "not given", tolerances: spec.tolerances,
      patches: seen.map((p) => ({ id: p.id, role: p.role, ...(p.stuck ? { noRatio: p.stuck } : tone ? { pictureValues: { reference: round2(code(p.ref.q[2])), current: round2(code(p.cur.q[2])) } } : { stops: round3(p.s), errorStops: round3(p.err) }), reference: tidy(p.ref), current: tidy(p.cur) })),
      ...(shadow ? { shadow: shadow.data } : {}),
    },
  };
}

const tidy = (p: Patch) => ({ medianLinear: p.rgb.map((v) => Math.round(v * 1e5) / 1e5), luminance: { p05: round5(p.q[0]), p25: round5(p.q[1]), median: round5(p.q[2]), p75: round5(p.q[3]), p95: round5(p.q[4]) }, colourShares: chroma(p.rgb).map(round3), clippedShare: round3(p.clipped), blackShare: round3(p.black), contrast: round3(p.contrast), seenShare: round3(p.seen) });
const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

interface Shadow {
  turned?: number;
  /** Both shadows are long enough to have a direction. */
  aimed?: boolean;
  /** How far its foot moved in the picture, px, when that is more than marking it by hand explains. */
  foot?: number;
  /** Current length over reference length. */
  longer?: number;
  softer?: [number, number];
  /** Its dark side as a share of the bright side: reference, now. */
  depth?: [number, number];
  edges?: [Edge, Edge];
  data: Record<string, unknown>;
}

/** Shorter than this, a shadow has no direction worth the name. */
const SHORT = 6;

function compareShadow(spec: LightSpec, a: Raster, b: Raster, checks: SceneCheck[], missing: string[]): Shadow {
  const { reference: r, current: c } = spec.shadow as NonNullable<LightSpec["shadow"]>;
  for (const [s, img, label] of [[r, a, "reference"], [c, b, "current"]] as const) {
    for (const p of [s.contact, s.tip, ...(s.edge ? [s.edge.from, s.edge.to] : [])]) if (p.x < 0 || p.y < 0 || p.x > img.width || p.y > img.height) throw new InputError(`A point of the ${label} shadow (${p.x}, ${p.y}) lies outside its picture.`);
  }
  const k = a.width / b.width;
  if (Math.abs(k / (a.height / b.height) - 1) > 0.01) {
    checks.push({ id: "shadow", verdict: "unknown", detail: "The two pictures have other proportions, so their shadows do not compare." });
    missing.push("Both pictures with the same framing and proportions, for the shadow.");
    return { data: {} };
  }
  const vec = (s: typeof r, z: number) => {
    const [x, y] = [(s.tip.x - s.contact.x) * z, (s.tip.y - s.contact.y) * z];
    return { x, y, length: Math.hypot(x, y), angle: (Math.atan2(y, x) * 180) / Math.PI };
  };
  const [vr, vc] = [vec(r, 1), vec(c, k)];
  const out: Shadow = { data: { reference: rounded(vr), current: rounded(vc) } };
  const foot = Math.hypot(c.contact.x * k - r.contact.x, c.contact.y * k - r.contact.y);
  if (foot > Math.max(4, 0.01 * a.width)) out.foot = foot;
  checks.push({ id: "shadow-foot", verdict: out.foot === undefined ? "pass" : "fail", q: quantity(foot, 0, "px", { error: 1 }), detail: out.foot === undefined ? "The shadow starts where it should." : `The foot of the shadow lies ${Math.round(foot)} px away from its place in the reference.` });
  const short = Math.min(vr.length, vc.length) < SHORT;
  out.aimed = !short;
  if (short) {
    const both = Math.max(vr.length, vc.length) < SHORT;
    checks.push({ id: "shadow-direction", verdict: "unknown", ...(both ? { optional: true } : {}), detail: `The ${both ? "shadows are" : vr.length < SHORT ? "reference shadow is" : "current shadow is"} shorter than ${SHORT} px, so ${both ? "they have" : "it has"} no direction.` });
  } else {
    const turn = ((((vc.angle - vr.angle) % 360) + 540) % 360) - 180;
    const err = (Math.atan(1 / Math.min(vr.length, vc.length)) * 180) / Math.PI;
    const off = Math.abs(turn) > spec.tolerances.angleDeg + err;
    if (off) out.turned = turn;
    checks.push({ id: "shadow-direction", verdict: off ? "fail" : "pass", q: { value: round2(vc.angle), reference: round2(vr.angle), delta: round2(turn), unit: "degrees", error: round2(err) }, detail: off ? `The shadow points ${Math.round(Math.abs(turn))} degrees further ${turn > 0 ? "clockwise" : "counterclockwise"} in the picture than in the reference.` : "The shadow points where it should." });
  }
  const empty = short ? undefined : ([[r, a, "reference"], [c, b, "current picture"]] as const).find(([s, img]) => !s.edge && blank(img, s.contact, s.tip, spec.display));
  if (empty) {
    checks.push({ id: "shadow", verdict: "unknown", detail: `There is nothing lighter or darker around the marks in the ${empty[2]}, so no shadow can be seen there.` });
    missing.push("Marks on a shadow that can be seen in both pictures.");
  }
  const far = Math.abs(vc.length - vr.length) > Math.max(2, spec.tolerances.length * vr.length);
  if (far) out.longer = vr.length > 0 ? vc.length / vr.length : Infinity;
  checks.push({ id: "shadow-length", verdict: far ? "fail" : "pass", q: quantity(vc.length, vr.length, "px", { error: 1 }), detail: `The shadow is ${Math.round(vc.length)} px long, reference ${Math.round(vr.length)} px.` });
  if (r.edge && c.edge) {
    const [er, ec] = [edgeWidth(a, r.edge.from, r.edge.to, spec.display), edgeWidth(b, c.edge.from, c.edge.to, spec.display)];
    out.edges = [er, ec];
    if (er.width === undefined || ec.width === undefined) {
      const bad = er.width === undefined ? er : ec;
      checks.push({ id: "shadow-edge", verdict: "unknown", detail: `The softness of the shadow edge could not be read in the ${er.width === undefined ? "reference" : "current picture"}: ${bad.why}.` });
      missing.push("A line across one clean shadow edge, long enough to start and end on flat ground, in both pictures.");
    } else {
      const now = ec.width * k;
      const least = decoder(spec.display)(1.5);
      const off = Math.abs(now - er.width) > Math.max(spec.tolerances.edgePx, 0.15 * er.width) + er.error + ec.error;
      if (off) out.softer = [er.width, now];
      checks.push({ id: "shadow-edge", verdict: off ? "fail" : "pass", q: quantity(now, er.width, "px", { error: round2(er.error + ec.error) }), detail: `The shadow edge takes ${round2(now)} px from light to dark, reference ${round2(er.width)} px.` });
      const share = (e: Edge, as = (v: number) => v) => as(Math.max(e.sides[0], least)) / as(e.sides[1]);
      const deeper = Math.log2(share(er) / share(ec));
      const said: [number, number] = spec.display === "tone-mapped" ? [share(er, encode), share(ec, encode)] : [share(er), share(ec)];
      const unsure = [er, ec].reduce((n, { sides: [dark, bright, spread] }) => n + spread + roundingStops(Math.max(dark, least), spec.display) + roundingStops(bright, spec.display), 0);
      // Two levels make a depth, and each has the tolerance of one.
      const other = Math.abs(deeper) > 2 * spec.tolerances.stops + unsure;
      if (other) out.depth = said;
      checks.push({ id: "shadow-depth", verdict: other ? "fail" : "pass", q: quantity(said[1], said[0], "share of the bright side"), detail: other ? `The shadow is ${deeper < 0 ? "weaker" : "deeper"} than in the reference. ${sayDepth(said, spec.display)}.` : "The shadow is as deep as in the reference." });
      out.data = { ...out.data, depth: { reference: round3(said[0]), current: round3(said[1]) }, edgePx: { reference: round2(er.width), current: round2(now), error: round2(er.error + ec.error) } };
    }
  } else if (r.edge || c.edge) checks.push({ id: "shadow-edge", verdict: "unknown", detail: `The line across the shadow edge is only given for the ${r.edge ? "reference" : "current picture"}.` });
  return out;
}
/** Behind a tone curve the shares are those of the stored picture values. */
const sayDepth = (d: [number, number], display?: Display) => `Its dark side has ${percent(d[1])} of the ${display === "tone-mapped" ? "picture value" : "light"} beside it, reference ${percent(d[0])}`;
/** No step around the marks is as large as one that the edge line would accept. Then there is no shadow. */
function blank(r: Raster, a: Point, b: Point, display?: Display): boolean {
  const room = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y) / 2);
  const [x, y] = [Math.max(0, Math.min(a.x, b.x) - room), Math.max(0, Math.min(a.y, b.y) - room)];
  return !isStep(...measurePatch(r, { x, y, width: Math.min(r.width, Math.max(a.x, b.x) + room) - x, height: Math.min(r.height, Math.max(a.y, b.y) + room) - y }, "The shadow", display).ends);
}
const isStep = (a: number, b: number) => Math.abs(a - b) >= Math.max(0.005, 0.08 * Math.max(a, b));
const rounded = (v: { x: number; y: number; length: number; angle: number }) => ({ x: round2(v.x), y: round2(v.y), lengthPx: round2(v.length), ...(v.length < SHORT ? {} : { angleDeg: round2(v.angle) }) });

/** The shifts only rise, or only fall, from the darkest patch to the brightest: the mark of a curve. */
export function follows(list: readonly { level: number; s: number }[], slack: number): boolean {
  const s = [...list].sort((a, b) => a.level - b.level).map((p) => p.s);
  const steps = s.slice(1).map((v, i) => v - s[i]);
  return steps.every((d) => d > -slack) || steps.every((d) => d < slack);
}
/** Every channel of the patches as a level and its shift, in stops. Channels with almost no light say nothing. */
const points = (l: readonly Seen[]) => l.flatMap((p) => [0, 1, 2].flatMap((c) => (Math.min(p.ref.rgb[c], p.cur.rgb[c]) > 0.004 ? [{ c, x: Math.log2(p.ref.rgb[c]), s: Math.log2(p.cur.rgb[c] / p.ref.rgb[c]) }] : [])));
/** The most that a tone curve bends brightness, stops per stop. A rule of thumb: strong contrast curves stay below it, except where they crush to black. */
const STEEP = 4;
/** A curve gives equal levels equal shifts, in every surface and channel, and it never falls. */
const sameCurve = (l: readonly Seen[], others: readonly Seen[], slack: number, sameChannel = false) => points(l).every((a) => points(others).every((b) => {
  const [dx, ds] = [Math.abs(b.x - a.x), b.x < a.x ? a.s - b.s : b.s - a.s];
  return (sameChannel && a.c !== b.c) || (ds >= -dx - slack && ds <= STEEP * dx + slack);
}));
const range = (l: readonly number[]) => (l.length ? Math.max(...l) - Math.min(...l) : 0);
const levels = (l: readonly Seen[]) => l.map((p) => Math.log2(p.ref.q[2]));

/**
 * The picture as a whole first, then the lights, then single surfaces: each only for what is left over.
 * `aside` holds what follows from a cause, as far as the pictures can tell.
 */
function explain(spec: LightSpec, seen: Seen[], see: { moved: (p: Seen) => boolean; tinted: (p: Seen, k?: RGB) => boolean; shadow?: Shadow }, checks: SceneCheck[], missing: string[]): { causes: Cause[]; aside: Cause[] } {
  const { moved, tinted, shadow } = see;
  const t = spec.tolerances.stops;
  const [causes, aside]: Cause[][] = [[], []];
  const ok = seen.filter((p) => !p.stuck && !p.mixed);
  const of = (r: Role) => ok.filter((p) => p.role === r);
  const cards = of("neutral");
  const curved = spec.display === "tone-mapped";
  const plain = spec.display === "srgb" || spec.display === "linear";
  const much = (s: number) => (curved ? (s > 0 ? "brighter" : "darker") : sayStops(s));
  const level = (k: RGB) => Math.log2(Math.max(LEAST, lum(k)));
  const expect = (p: Seen, k: RGB) => Math.log2(Math.max(LEAST, lum(times(p.ref.rgb, k)) / Math.max(1e-9, lum(p.ref.rgb))));
  const rest = (p: Seen, k: RGB) => p.s - expect(p, k);
  /** The patch did what the factor says. A tone curve bends each level differently, so there it has to move like patches of its level. */
  const goes = (p: Seen, k: RGB): boolean => {
    const e = expect(p, k);
    if (!curved || Math.abs(e) <= t) return Math.abs(p.s - e) <= 1.5 * t + p.err && !tinted(p, k);
    return p.s / e > 0.2 && sameCurve([p], ok.filter((o) => o !== p && o.role !== "subject"), 3 * t + p.err, cards.some((o) => tinted(o)));
  };
  const still = (p: Seen) => !moved(p) && !tinted(p);

  const uneven = range(cards.map((p) => p.s)) > 2 * t + Math.max(0, ...cards.map((p) => p.err));
  let k: RGB = ONE;
  /** No single factor holds for the picture. */
  let bent = uneven;
  const done = new Set<Seen>();
  const settle = (l: Seen[]) => l.forEach((p) => done.add(p));
  const placedLight = shadow?.turned !== undefined || shadow?.longer !== undefined;

  // 1. What the card, or without one most patches, says about the whole picture.
  const went = (p: Seen) => (curved ? `"${p.id}" ${Math.round(encode(p.ref.q[2]))} to ${Math.round(encode(p.cur.q[2]))}` : `"${p.id}" moved ${signed(p.s)}`);
  const toneCause = (l: Seen[], basis: Cause["basis"]): Cause => ({
    what: "Dark and bright parts moved by different amounts, so the curve from light to picture differs (tone mapping, contrast or gamma).", basis,
    because: `From dark to bright, ${[...l].sort((x, y) => x.ref.q[2] - y.ref.q[2]).map(went).slice(0, 5).join(", ")}. One exposure moves them all alike, so no number of stops is given.`,
    or: [l.every((p) => p.role === "neutral") ? "The cards do not get the same light any more." : "Key and fill light changed together."], test: "Render both with the same view transform, tone mapping off, and compare again.",
  });
  const smooth = ok.filter((p) => !reordered(p));
  if (uneven) {
    if (range(levels(cards)) >= 0.7 && follows(cards.map((p) => ({ level: p.ref.q[2], s: p.s })), t)) {
      causes.push(toneCause(cards, "likely"));
      // Between the levels of the cards the curve is known; further out it is not, so nothing is claimed there.
      const outside = (p: Seen) => cards.every((o) => o.ref.q[2] < p.ref.q[2]) || cards.every((o) => o.ref.q[2] > p.ref.q[2]);
      settle([...cards, ...smooth.filter((p) => outside(p) || sameCurve([p], cards, 3 * t + p.err))]);
    } else {
      causes.push({ what: "The neutral cards moved by different amounts, so the light is spread differently over the scene.", basis: "possible", because: `${cards.map(went).join(", ")}.`, or: ["A tone curve changed.", "One card stands in another place."], test: "Compare two cards next to each other in the same light." });
      settle(smooth);
    }
  } else if (cards.length) k = gainOf(cards);
  else if (ok.length > 1) {
    const all = gainOf(ok);
    if (ok.filter((p) => !still(p) && goes(p, all)).length > ok.length / 2) k = all;
  }

  // Several surfaces stand and none goes with the card: then it is the card that changed.
  const rested = ok.filter((p) => !cards.includes(p) && still(p));
  let faces = "";
  if (!uneven && cards.some((p) => !still(p)) && rested.length > 1 && !ok.some((p) => !cards.includes(p) && !still(p) && goes(p, k))) {
    // A light at another place reaches a surface that faces another way more or less. The shadow shows that it moved.
    if (placedLight && shadow?.foot === undefined && !cards.some((p) => tinted(p))) faces = ` ${names(cards)} is ${much(level(k))} while ${names(rested)} stayed: it faces another way, so a moved light changes it by itself.`;
    else causes.push({ what: `Only the neutral card ${names(cards)} changed: it is ${listed(cards.some(moved) && much(level(k)), cards.some((p) => tinted(p)) && tintWord(chroma(ONE), chroma(k)))}, and ${names(rested)} stayed.`, basis: "possible", because: "Exposure or a light would have moved them as well.", or: ["The card itself was changed.", "A light reaches only the card, or something shades it."], test: "Check the card before using it to judge anything else." });
    settle(cards);
    k = ONE;
  }
  const whole = !done.size;

  // What no lamp changes shows the exposure alone. The card shows exposure and lamps together.
  const hazy = of("far").length > 0;
  const signs = of("unlit");
  const free = signs.length ? signs : hazy ? [] : of("background");
  const [withCard, stands] = [(p: Seen) => goes(p, k), still].map((f) => free.length > 0 && free.every(f));
  const logs = (f: RGB) => f.map((v) => Math.log2(Math.max(LEAST, v)));
  let base = ONE;
  if (whole && !curved && cards.length && free.length && !withCard && !stands && !cards.some(still) && free.some((p) => tinted(p)) === cards.some((p) => tinted(p))) {
    const own = gainOf(free);
    if (free.every((p) => goes(p, own)) && logs(own).reduce((n, v, c) => n + v * logs(k)[c], 0) > 0) base = own;
  }
  const exposed = base !== ONE;
  const err = Math.max(0, ...cards.map((p) => p.err)) + (exposed ? Math.max(...free.map((p) => p.err)) : 0);
  /** How a factor shows. A coloured lamp alone also changes brightness: only when every channel went the same way is there more to it. */
  const shows = (f: RGB) => {
    const c = level(f);
    const tint = apart(chroma(f), chroma(ONE)) > spec.tolerances.tint + 0.4 * (2 ** err - 1);
    const bright = Math.abs(c) > t + err && (!tint || Math.min(...logs(f)) > t || Math.max(...logs(f)) < -t);
    const word = tint ? tintWord(chroma(ONE), chroma(f)) : "";
    return { f, c, tint, bright, does: listed(bright && `is too ${c > 0 ? "strong" : "weak"}`, tint && "has another colour") || "differs", shift: listed(bright && much(c), word) || much(c), word };
  };
  const over = (f: RGB): RGB => [f[0] / base[0], f[1] / base[1], f[2] / base[2]];
  const lamp = shows(whole ? over(k) : ONE);
  const off = lamp.bright || lamp.tint;
  if (!off) k = base;
  // A sky or a self-lit sign that the exposure explains is settled. It speaks for the lamps.
  settle(ok.filter((p) => ["background", "unlit"].includes(p.role) && (still(p) || (exposed && goes(p, base)))));

  const [shades, lits] = [of("shade"), of("lit")];
  // A shade so dark that it fits both ways is no witness.
  const tell = shades.filter((p) => !(goes(p, k) && goes(p, base)));
  const against = (p: Seen) => lamp.bright && Math.abs(rest(p, base)) > t + p.err && rest(p, base) * lamp.c < 0;
  const keyOnly = off && tell.length > 0 && tell.every((p) => goes(p, base) || against(p));
  // The fill light reaches lit surfaces as well. A small change of the card and a large one of the shade, both
  // the same way, need no second reason as long as the fill is the smaller part of the light.
  const deep = seen.filter((p) => p.role === "shade" && !p.mixed && (!p.stuck || p.stuck === "black") && p.ref.q[2] > 0.003);
  const inShade = [0, 1, 2].map((c) => median(deep.map((p) => (p.ref.rgb[c] > 0.002 ? p.cur.rgb[c] / p.ref.rgb[c] : p.cur.q[2] / p.ref.q[2]))) ?? 1) as RGB;
  const part = along(k, base, inShade);
  const fillOnly = off && !keyOnly && !curved && deep.length > 0 && part > 0 && part <= 0.45 && Math.abs(lamp.c) < 0.8 && cards.every((p) => goes(p, mix(base, inShade, part)));
  const one = keyOnly || fillOnly;
  // Every lit surface gets its own mix of key and fill light, so one lamp moves it by something between the card and the shade.
  const lower = deep.length ? inShade : withCard ? k : base;
  const facesAway = (p: Seen) => ["subject", "lit", "highlight"].includes(p.role) && !(curved && reordered(p)) && goes(p, mix(lower, k, Math.min(1, Math.max(0, along(gainOf([p]), lower, k)))));
  const strays = ok.filter((p) => !done.has(p) && !cards.includes(p) && !goes(p, k) && !(one && p.role === "shade"));
  const litFits = lits.length > 0 && !strays.some((p) => p.role === "lit");
  const kinds = new Set(strays.filter((p) => !(hazy && ["far", "background"].includes(p.role)) && !(litFits && p.role === "subject" && facesAway(p))).map((p) => p.role));
  /** One reason holds for the card and for what should go with it. If not, a curve may do the same. */
  const firm = kinds.size < 2 && !(one && (["lit", "background", "unlit"] as const).some((r) => kinds.has(r)));
  const sure = (b: Cause["basis"]): Cause["basis"] => (cards.length && firm ? b : "possible");
  const reasons = [exposed, off, keyOnly && tell.some(against)].filter(Boolean).length + kinds.size;
  // What moved alike while the rest stood needs no curve. Behind a curve that is known to be there, exposure bends as well. Only parts that went both ways speak for another curve.
  if (whole && !cards.some((p) => tinted(p)) && ok.length > 3 && ((kinds.size > 1 && range(strays.map((p) => p.s)) > 3 * t) || reasons > 2) && range(ok.map((p) => p.s)) > 4 * t && sameCurve(smooth, smooth, 3 * t) && !(curved && smooth.every((p) => p.s / level(k) > 0.2))) {
    bent = true;
    causes.push(toneCause(ok, "possible"));
    settle(smooth);
  } else if (whole && (off || exposed)) {
    const withIt = ok.filter((p) => !cards.includes(p) && p.role !== "unlit" && goes(p, k));
    const blind = !tell.length && !withCard;
    const than = exposed ? " than the exposure explains" : "";
    const lamps = "All lights changed by the same factor.";
    const keyAlone = "Only the key light changed. No patch in the shade shows it.";
    const exposure = (c: number, who: string, more: Omit<Cause, "what">) => causes.push({ what: `The whole picture is ${who}.`, ...more, ...(plain && !stands && more.basis !== "possible" ? { change: { control: "exposure (relative to the reference)", from: round2(c), to: 0, unit: "stops" } } : {}) });
    const first = "Set the exposure back first, then compare again.";
    if (exposed) {
      const e = shows(base);
      exposure(e.c, `${e.shift}: ${e.tint ? "the white balance" : "the exposure"} differs${e.tint && e.bright ? ", and the exposure" : ""}`, { basis: signs.length ? sure("likely") : "possible", because: `${names(free)} changed as much, and ${signs.length ? "no lamp does that" : "lamps hardly do that to a background"}.`, or: [`The lights changed, and ${names(free)} changed as well.`], test: first });
    }
    if (off) settle([...cards, ...withIt, ...signs.filter((p) => goes(p, k))]);
    if (keyOnly) {
      const turned = tell.filter((p) => !goes(p, base));
      settle(shades);
      causes.push({ what: `The key light ${lamp.does}: what it hits is ${lamp.shift}${than}, and the shade did not ${turned.length ? "go with it" : "change"}.`, basis: sure("likely"), because: `${names([...cards, ...withIt])} moved together, ${names(tell)} ${turned.length ? "did not" : "stayed"}.`, or: [...(exposed ? [] : [`The ${lamp.bright ? "exposure" : "white balance"} changed and the fill light changed the other way.`]), ...(firm ? [] : ["A tone curve changed."])], test: `Change only the ${lamp.bright ? "strength" : "colour"} of the key light and check that ${names(tell)} ${turned.length ? "keeps its level" : "stays"}.` });
      if (turned.length) causes.push({ what: `The fill or ambient light is too ${lamp.c > 0 ? "weak" : "strong"}: the shade ${names(turned)} is ${much(median(turned.map((p) => rest(p, base))) as number)}${than}.`, basis: sure("likely"), because: "It moved the other way than what the key light hits.", or: ["Something near the shade reflects or blocks light."] });
    } else if (fillOnly) {
      const fill = shows(over(inShade));
      settle(deep);
      causes.push({ what: `The fill or ambient light ${fill.does}: the shade ${names(deep)} is ${deep[0].stuck ? "black now" : fill.shift}${than}, what the key light hits only ${lamp.shift}.`, basis: sure("likely"), because: "Fill light is a small part of what lit surfaces get and all that the shade gets, so one change explains both.", or: [...(exposed ? [] : ["The exposure changed a little as well."]), "A tone curve crushes or lifts dark parts."], test: "Change only the fill light, and check that the card comes back too." });
    } else if (off) {
      const fromLamps = exposed || (stands && signs.length > 0);
      const proven = signs.length > 0 && withCard;
      if (blind) missing.push("A patch in the shade that is not almost black. It tells the key light from exposure and from all lights.");
      if (lamp.bright && fromLamps) causes.push({ what: `${blind ? "The key light or all lights are" : "All lights are"} too ${lamp.c > 0 ? "strong" : "weak"}: every lit surface is ${much(lamp.c)}${than}.`, basis: blind ? "possible" : sure("likely"), because: `${names(free)} does not depend on the lights and did not ${exposed ? "go with them" : "change"}, so it is not the exposure.`, ...(blind ? { or: [keyAlone, lamps] } : {}), test: blind ? "Compare a patch in the shade as well." : "Change all lights by one common factor." });
      else if (lamp.bright) {
        const group = [...cards, ...withIt, ...signs.filter((p) => goes(p, k))];
        // A curve moves patches of one level alike. Over two stops it would show.
        const wide = range(levels(group)) >= 2;
        const alike = !curved || (wide && range(group.map((p) => p.s)) <= 3 * t);
        const basis = !withIt.length || blind || !alike ? "possible" : sure(proven && wide && !curved && !strays.length ? "measured" : "likely");
        if (proven && !wide) missing.push("A dark and a bright grey patch. They tell exposure from a changed tone curve.");
        const or = [blind && keyAlone, !proven && `${lamps} One picture cannot tell that from exposure.`, (!wide || !firm || curved) && `A tone curve changed.${wide ? "" : " These patches are too much alike in brightness to show it."}`, !cards.length ? "Every surface in these patches has another colour." : !withIt.length && "Only the light on the card changed."].filter((x) => x !== false);
        exposure(lamp.c, `${much(lamp.c)}: the exposure differs${proven ? "" : ", or all lights do"}`, { basis, because: `${names(group)} moved by the same ${curved ? "kind of amount" : "amount"}${!cards.length ? ", but no neutral card proves it" : ""}.${stands ? ` ${names(free)} did not, which speaks for the lights.` : ""}`, ...(or.length ? { or } : {}), test: proven ? first : 'Compare a surface that lights do not change (a self-lit sign), as a patch with the role "unlit".' });
      }
      if (lamp.tint) causes.push({ what: `${cards.length ? "The neutral card" : "Every patch"} is ${lamp.word}: ${proven ? "the white balance differs" : fromLamps ? "the colour of the light differs" : "the colour of the light or the white balance differs"}.`, basis: cards.length ? "likely" : "possible", because: `Its red, green and blue are ${lamp.f.map((v) => round2(v)).join(", ")} times the reference (in linear light)${cards.length ? ". A grey card has no colour of its own" : ""}.`, ...(proven || fromLamps ? {} : { or: ["A lamp has another colour.", "The white balance or a colour grade changed.", ...(cards.length ? [] : ["The surfaces have other colours."])] }), test: 'Compare a self-lit surface (role "unlit"): white balance changes it, a lamp does not.' });
    }
  }

  // The place of the light explains more than a single patch does: its causes go in here.
  const wide = causes.length;

  // 2. A shadow that moved lays patches bare or covers them. That follows from it.
  if (placedLight) {
    for (const [from, to] of [[shades, lits], [lits, shades]]) for (const p of from) if (!done.has(p) && to.some((q) => Math.abs(Math.log2(p.cur.q[2] / q.ref.q[2]) - level(k)) < 3 * t)) done.add(p);
  }

  // 3. What is left, by role.
  if (bent) for (const p of ok.filter((q) => !done.has(q) && reordered(q))) {
    settle([p]);
    causes.push({ what: `"${p.id}" has another colour (${tintWord(chroma(p.ref.rgb), chroma(p.cur.rgb))}), which no curve explains.`, basis: "likely", because: "Its strongest channel is no longer the strongest. A curve from dark to bright keeps that order.", or: ["A coloured light reaches it."], test: "Render it unlit (base colour only)." });
  }
  const left = () => ok.filter((p) => !done.has(p) && !goes(p, k));
  const say = (l: Seen[], f = k) => {
    const [d, p] = [median(l.map((x) => rest(x, f))) as number, l[0]];
    return listed(Math.abs(d) > t && much(d), l.some((x) => tinted(x, f)) && tintWord(chroma(times(p.ref.rgb, f)), chroma(p.cur.rgb))) || "different";
  };
  const than = Math.abs(level(k)) > t || off ? "than the rest of the picture explains" : "than in the reference";
  haze(spec, ok, left().filter((p) => p.role === "far"), k, { goes, tinted, settle, causes, checks, missing });

  const away = bent || placedLight ? [] : left().filter(facesAway);
  settle(away);
  if (away.length) aside.push({ what: `${names(away)} ${are(away)} ${say(away, ONE)}. The same lamp explains that if less key light reaches it than the card.`, basis: "possible", because: "It changed by something between the card and the shade.", or: ["Its material has another base colour.", "A light that reaches only this surface changed."], test: "Render it unlit (base colour only)." });

  const [dark, lit] = ["shade", "lit"].map((r) => left().filter((p) => p.role === r && !(r === "shade" && goes(p, base))));
  const both = dark.length && lit.length && Math.abs((median(dark.map((p) => rest(p, k))) as number) - (median(lit.map((p) => rest(p, k))) as number)) <= 2 * t;
  if (both) causes.push({ what: `The surface with ${names([...lit, ...dark])} is ${say([...lit, ...dark])} ${than}, in the light and in the shade.`, basis: "possible", because: cards.length ? "Both moved alike, while the card did not go with them." : "Both moved alike.", or: ["The surface itself has another colour.", "The card does not stand in the same light."], test: "Put the card on that surface." });
  else if (dark.length) causes.push({ what: `The shade ${names(dark)} is ${say(dark)} ${than}: the fill or ambient light differs.`, basis: lits.length && !lit.length ? sure("likely") : "possible", because: lits.length && !lit.length ? `${names(lits)} in the light ${lits.length > 1 ? "fit" : "fits"}, so the key light is right.` : "Only the shade was compared.", or: ["A tone curve lifts or crushes dark parts.", "Something near the shade reflects or blocks light."], test: `Change only the fill light and check that ${names(lits.length ? lits : cards.length ? cards : dark)} stays.` });
  if (lit.length && !both) causes.push({ what: `What the key light hits (${names(lit)}) is ${say(lit)} ${than}.`, basis: "possible", because: "It did not go with the card or the shade.", or: ["That surface itself has another colour.", "The key light reaches it in another way."], test: "Change only the strength of the key light, and compare the card and the shade." });
  settle([...dark, ...lit]);

  const subjects = left().filter((p) => p.role === "subject");
  while (subjects.length) {
    const first = subjects.shift() as Seen;
    const alike = [first, ...subjects.filter((p) => Math.abs(rest(p, k) - rest(first, k)) <= 2 * t && tinted(p, k) === tinted(first, k))];
    for (const p of alike.slice(1)) subjects.splice(subjects.indexOf(p), 1);
    settle(alike);
    causes.push({ what: `${names(alike)} ${are(alike)} ${say(alike)} ${than}${cards.length && !uneven ? ". This is its own difference, not exposure" : ""}.`, basis: placedLight ? "possible" : sure("likely"), because: cards.length ? `The neutral card ${still(cards[0]) ? "did not change" : "does not account for it"}, so a correction of the whole picture would break the card.` : "The other patches did not move with it. No neutral card confirms this.", or: [...(placedLight ? ["It follows from the other place of the light."] : []), "Its material has another base colour.", "A light that reaches only this subject changed.", ...(cards.length ? [] : ["The exposure changed and the other surfaces did as well."])], test: "Render the subject unlit (base colour only), or swap in a plain grey material." });
  }
  const words: Partial<Record<Role, string[]>> = { highlight: ["The surface is smoother or rougher.", "The light it mirrors has another strength."], background: ["The background has its own light or picture.", "Haze or a sky setting changed."], unlit: ["Its own glow or a post effect changed."] };
  for (const p of left()) causes.push({ what: `The ${p.role === "other" ? "patch" : p.role} "${p.id}" is ${say([p])} ${than}.`, basis: "possible", because: "Other patches did not move with it.", or: words[p.role] ?? ["That surface changed.", "The light at that place changed."], test: "Compare a close look at that place in both pictures." });

  // 4. Limits of the display that nothing above accounts for.
  const limit = (l: Seen[], what: string, because: string, or: string[], test: string) => l.length && causes.push({ what: `${names(l)} ${are(l)} ${what}.`, basis: "possible", because, or, test });
  const bright = seen.filter((p) => p.cur.clipped - p.ref.clipped > NOTICEABLE && Math.max(...times(p.ref.rgb, k)) < 0.97);
  const head = Math.min(...bright.map((p) => Math.log2(1 / Math.max(LEAST, ...p.ref.rgb))));
  limit(bright, "burnt out now, and not in the reference", `${!curved && bright.some((p) => p.cur.clipped > 0.5) && head > 0.05 ? `It is at least ${round2(head)} stops brighter; how much more is not stored in the picture. ` : ""}Turning the finished picture down does not bring the detail back.`, ["The exposure or a light is too strong there.", "A brightness correction was applied to the finished picture."], "Render again with less exposure until nothing in it reaches the limit.");
  limit(seen.filter((p) => p.ref.clipped - p.cur.clipped > NOTICEABLE && p.stuck === "clipped" && level(k) > -t), "burnt out in the reference and not now", "So it is darker now, by an amount that a burnt out patch cannot show.", ["The exposure or a light is weaker."], "Get a reference that is not burnt out there.");
  const gone = seen.filter((p) => p.stuck === "black" && !done.has(p) && Math.abs(p.ref.q[2] * 2 ** level(k) - p.cur.q[2]) > 0.003);
  limit(gone, gone[0]?.cur.q[2] < gone[0]?.ref.q[2] ? "black now, and not in the reference" : "black in the reference, and not now", "One side holds almost no light, so there is no ratio.", ["No light reaches it.", "Dark parts are crushed by a curve."], "Compare that place without shadows.");
  for (const p of seen.filter((x) => x.partly)) {
    const glass = Math.abs(p.cur.seen - p.ref.seen) > NOTICEABLE;
    causes.push({ what: `The patch "${p.id}" changed inside: ${glass ? "more or less of it is see-through" : "a part of it moved by another amount than the rest"}.`, basis: "possible", because: glass ? "Only the part that is there can be compared." : "Its darkest or brightest pixels did not go with its middle.", or: ["Something covers part of it, or cuts it off.", "A shadow edge or another light now crosses it.", "It has another pattern."], test: "Look at that box, or draw it inside one even surface." });
  }

  if (shadow) causes.splice(wide, 0, ...shadowCauses(shadow, faces, one || bent, spec.display));
  return { causes, aside };
}

function shadowCauses(s: Shadow, faces: string, lamps: boolean, display?: Display): Cause[] {
  const height = s.longer === undefined ? "" : s.longer > 1 ? "lower" : "higher";
  const size = s.longer === undefined ? "" : Number.isFinite(s.longer) && s.longer > 0.05 ? `The shadow is ${round2(s.longer)} times as long` : s.longer > 1 ? "There is a shadow where the reference has almost none" : "The shadow is almost gone";
  const turn = s.turned !== undefined && `is turned ${Math.round(Math.abs(s.turned))} degrees ${s.turned > 0 ? "clockwise" : "counterclockwise"}`;
  const list: Cause[] = [];
  // Seen from another place, the same shadow has another length and direction in the picture.
  if (s.foot !== undefined) {
    const how = listed(turn, s.longer !== undefined && (Number.isFinite(s.longer) ? `is ${round2(s.longer)} times as long` : "has another length"));
    list.push({ what: `${how ? `The shadow ${how} in the picture, and its foot lies` : "The foot of the shadow lies"} ${Math.round(s.foot)} px away: the camera or the object moved${how ? ", or the key light did" : ""}.`, basis: "possible", because: "A light that moves leaves the foot of the shadow where it is.", or: [how ? "Only the light moved, and the object stands somewhere else as well." : "The point was marked at another place."], test: "Compare the camera first (op camera), then the shadow again from the same place." });
  } else if (turn) list.push({ what: `The key light comes from another direction: the shadow ${turn} in the picture.`, basis: "likely", because: `Measured from the contact point to the tip.${size ? ` ${size}, which the turn alone can do in a picture that is not taken from straight above.` : ""}${faces}`, or: ["The camera or the object was turned."], test: "Turn only the key light around the upright axis and check that the card keeps its brightness. The angle on the floor differs from the angle in the picture unless the camera looks straight down." });
  else if (s.longer !== undefined) list.push({ what: `${size}${s.aimed ? ", in the same direction" : ""}: the key light stands ${height}.`, basis: "likely", because: `${s.aimed ? "Only the length changed." : "A shadow this short has no direction, so only the lengths were compared."}${faces}`, or: ["The object that casts it has another height.", "The camera looks down at another angle."], test: `Move only the height of the key light.` });
  // A weaker key light or a stronger fill light changes the depth too: then this is no reason of its own.
  if (s.depth && !lamps) {
    const [kind, fill, key, does] = s.depth[1] > s.depth[0] ? ["weaker", "strong", "weak", "lifts"] : ["deeper", "weak", "strong", "crushes"];
    list.push({ what: `The shadow is ${kind}. ${sayDepth(s.depth, display)}.`, basis: "possible", because: "Both sides of its edge were read in each picture.", or: [`The fill or ambient light is too ${fill}.`, `The key light is too ${key}.`, `A tone curve ${does} dark parts.`], test: "Change only the fill light, and check that a lit surface keeps its brightness." });
  }
  if (s.softer) list.push({ what: `The shadow edge is ${s.softer[1] > s.softer[0] ? "softer" : "harder"}: ${round2(s.softer[1])} px from light to dark, reference ${round2(s.softer[0])} px.`, basis: "possible", because: "Several parallel cuts agree on the width.", or: ["The softness (size) setting of the light differs.", "The object is at another distance from the surface it shades.", "A blur or shadow filter differs."], test: "Change only the softness of the light, and check that the shadow stays in place. The size of a lamp cannot be read from this." });
  return list;
}

/** Distance: only from neutral targets that were declared near and far. */
function haze(spec: LightSpec, ok: Seen[], open: Seen[], k: RGB, o: { goes: (p: Seen, k: RGB) => boolean; tinted: (p: Seen, k: RGB) => boolean; settle: (l: Seen[]) => void; causes: Cause[]; checks: SceneCheck[]; missing: string[] }): void {
  const [near, far] = [ok.filter((p) => p.role === "near"), ok.filter((p) => p.role === "far")];
  if (!far.length) return;
  if (!near.length) {
    if (open.length) o.missing.push('A near neutral target (role "near") next to the far one: without it haze cannot be told from another colour.');
    return;
  }
  const contrast = (l: Seen[], m: "ref" | "cur") => {
    const v = l.map((p) => p[m].q[2]);
    return (Math.max(...v) - Math.min(...v)) / (Math.max(...v) + Math.min(...v));
  };
  const keeps = near.length > 1 && far.length > 1 && contrast(near, "ref") > 0.1 && contrast(near, "cur") > 0.1 ? [contrast(far, "ref") / contrast(near, "ref"), contrast(far, "cur") / contrast(near, "cur")] : undefined;
  const off = keeps && Math.abs(keeps[1] - keeps[0]) > 0.06;
  if (keeps) o.checks.push({ id: "haze-contrast", verdict: off ? "fail" : "pass", q: quantity(keeps[1], keeps[0], "far contrast per near contrast"), detail: `The far targets keep ${percent(keeps[1])} of the contrast of the near ones, reference ${percent(keeps[0])}.` });
  if (!open.length || !near.every((p) => o.goes(p, k)) || (keeps && !off && !open.some((p) => o.tinted(p, k)))) return;
  const tint = open.filter((p) => o.tinted(p, k));
  const word = tint.length ? tintWord(chroma(times(tint[0].ref.rgb, k)), chroma(tint[0].cur.rgb)) : "";
  const more = keeps ? keeps[1] < keeps[0] : undefined;
  o.settle([...open, ...ok.filter((p) => p.role === "background")]);
  o.causes.push({
    what: `${off ? `There is ${more ? "more" : "less"} haze with distance: the far targets keep ${percent(keeps[1])} of the contrast of the near ones, reference ${percent(keeps[0])}` : `The picture changes with distance: the far target ${names(open)} is off while the near one fits`}${word ? `, and the distance is ${word}` : ""}.`,
    basis: off ? "likely" : "possible", because: `${names(near)} ${near.length > 1 ? "fit" : "fits"}, ${names(open)} ${open.length > 1 ? "do" : "does"} not.`, or: ["Another light reaches the far targets."], test: "Change only the haze or fog setting and check that the near targets stay. Its density cannot be read from pictures.",
  });
  if (!keeps) o.missing.push("Two neutral targets, one light and one dark, at each distance. Their contrast shows haze apart from light.");
}

// ---- Pictures --------------------------------------------------------------------------------------

/** Every patch as two colour fields and a bar for its shift. */
async function patchPicture(list: Seen[], code?: (level: number) => number): Promise<Buffer> {
  // Behind a tone curve there are no stops, only picture values.
  const seen = code ? list.map((p) => ({ ...p, s: Math.round(code(p.cur.q[2]) - code(p.ref.q[2])) })) : list;
  const [W, row, T] = [760, 34, 60];
  const most = Math.max(1, ...seen.map((p) => Math.abs(p.s)));
  const mid = 540;
  const body = seen.map((p, i) => {
    const y = T + i * row;
    const w = (Math.abs(p.s) / most) * 170;
    return `${svgText(8, y + 19, `${p.id} (${p.role})`, { size: 12 })}<rect x="230" y="${y}" width="50" height="${row - 6}" fill="${cssOf(p.ref.rgb)}" stroke="#6b7280"/><rect x="284" y="${y}" width="50" height="${row - 6}" fill="${cssOf(p.cur.rgb)}" stroke="#6b7280"/>${p.stuck ? svgText(mid, y + 19, { clipped: "burnt out, no ratio", black: "too dark, no ratio", hidden: "see-through" }[p.stuck], { anchor: "middle" }) : `<rect x="${p.s < 0 ? mid - w : mid}" y="${y + 6}" width="${Math.max(1, w)}" height="${row - 18}" fill="${p.s < 0 ? "#0072e6" : "#eb7800"}"/>${svgText(p.s < 0 ? mid + 6 : mid - 6, y + 19, signed(p.s), { anchor: p.s < 0 ? "start" : "end", size: 12 })}`}`;
  });
  return svgPicture(W, T + seen.length * row + 10, `${svgText(8, 22, `Patches: reference, now, and the shift in ${code ? "picture values (of 255)" : "stops"}`, { bold: true })}${svgText(230, 48, "ref")}${svgText(284, 48, "now")}${svgText(mid - 80, 48, "darker", { anchor: "end" })}${svgText(mid + 80, 48, "brighter")}<line x1="${mid}" x2="${mid}" y1="${T - 6}" y2="${T + seen.length * row}" stroke="#111827"/>${body.join("")}`);
}

/** Both shadow lines from one common contact point. */
async function shadowPicture(s: NonNullable<LightSpec["shadow"]>): Promise<Buffer> {
  const v = [s.reference, s.current].map((x) => ({ x: x.tip.x - x.contact.x, y: x.tip.y - x.contact.y }));
  const z = 150 / Math.max(1, ...v.map((p) => Math.hypot(p.x, p.y)));
  const line = (p: Point, c: string, dash: string) => `<line x1="200" y1="225" x2="${200 + p.x * z}" y2="${225 + p.y * z}" stroke="${c}" stroke-width="5" stroke-dasharray="${dash}"/><circle cx="${200 + p.x * z}" cy="${225 + p.y * z}" r="6" fill="${c}"/>`;
  return svgPicture(400, 400, `${svgText(10, 22, "Shadow from the contact point to its tip", { bold: true })}${svgText(10, 44, "reference (solid)", { color: "#0072e6" })}${svgText(160, 44, "now (dashed)", { color: "#c25e00" })}${line(v[0], "#0072e6", "")}${line(v[1], "#c25e00", "9 6")}<circle cx="200" cy="225" r="5" fill="#111827"/>`);
}
