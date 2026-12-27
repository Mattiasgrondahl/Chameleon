// What the scene inspectors share: how an answer looks, how a picture becomes a mask, and the pictures
// that back an answer up.
//
// Every number keeps its own unit. Pixels, time, colour and scene units are never added up into a score.
import { readFile, stat } from "node:fs/promises";
import sharp from "sharp";
import { z } from "zod";
import { InputError, plainText } from "../capture.js";
import type { CheckContext } from "../checks/page.js";
import { round2, summarizeChecks, type Check, type Verdict } from "../checks/verdict.js";
import { escapeHtml } from "../report.js";
import type { Rect } from "../types.js";

export const finite = z.number().finite();
export const idSchema = z.string().regex(/^[\w-]{1,60}$/, "use letters, digits, _ and - (at most 60)");
/** A unit is only a word in a sentence: never a path, a tag or an instruction. */
export const unitSchema = z.string().regex(/^[\w %/.-]{1,20}$/, "use a short word such as unit, stud or m");
export const pointSchema = z.object({ x: finite, y: finite }).strict();
const channel = z.number().int().min(0).max(255);
export const colorSchema = z.tuple([channel, channel, channel]);

/** One measured value next to the value it should have. `delta` is always current minus reference. */
export interface Quantity {
  value: number;
  reference: number;
  delta: number;
  unit: string;
  /** How far the measurement itself may be off, in the same unit. */
  error?: number;
  /** Time in ms, for a sequence. */
  t?: number;
}

export interface SceneCheck extends Check {
  q?: Quantity;
  view?: string;
  /** A check that was held back from the search for a cause, to confirm the result on its own. */
  reserved?: boolean;
}

/**
 * A possible reason for what was measured.
 * measured: the inputs leave no other reading. likely: one other reading is less plausible.
 * possible: the inputs cannot tell it from the alternatives.
 */
export interface Cause {
  what: string;
  basis: "measured" | "likely" | "possible";
  because: string;
  /** What would explain it as well. */
  or?: string[];
  /** The cheapest thing that would tell them apart, or confirm it. */
  test?: string;
  /** A bounded change to try, for whoever edits the scene. This tool changes nothing. */
  change?: { control: string; from: number; to: number; unit: string };
}

/** Pictures to flick through in the report: views of one thing, or frames of a clip. */
export interface Film {
  title: string;
  frames: { label: string; evidence: string }[];
  /** The one shown first. */
  start?: number;
}

export interface SceneOutcome {
  verdict: Verdict;
  headline: string;
  checks: SceneCheck[];
  /** Best supported first. */
  causes: Cause[];
  /** Inputs that are missing and would settle something. */
  missing: string[];
  evidence: string[];
  notes: string[];
  films?: Film[];
  /** Everything measured. It goes to the result file and the report, never into a tool's reply. */
  data: Record<string, unknown>;
}

export const verdictOf = (checks: readonly SceneCheck[]): Verdict => summarizeChecks(checks).verdict;

export const round3 = (n: number): number => Math.round(n * 1000) / 1000;
export const quantity = (value: number, reference: number, unit: string, more: Partial<Quantity> = {}): Quantity => ({ value: round3(value), reference: round3(reference), delta: round3(value - reference), unit, ...more });
export const signed = (n: number, digits = 2): string => `${n > 0 ? "+" : ""}${Number(n.toFixed(digits))}`;

/** The value below which a share `q` of the list lies, between neighbours by a straight line. */
export function quantile(list: readonly number[], q: number): number | undefined {
  if (!list.length || !list.every(Number.isFinite)) return undefined;
  const s = [...list].sort((a, b) => a - b);
  const at = Math.min(1, Math.max(0, q)) * (s.length - 1);
  const i = Math.floor(at);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (at - i);
}

export const median = (list: readonly number[]): number | undefined => quantile(list, 0.5);

// ---- Pictures ------------------------------------------------------------------------------------

/** Pixels as stored, with their transparency. A design is flattened on white; a mask must not be. */
export interface Raster {
  width: number;
  height: number;
  /** RGBA, not premultiplied, sRGB-coded as in the file. */
  data: Uint8Array;
  /** At least one pixel is see-through. */
  transparent: boolean;
}

export const MAX_RASTER_PIXELS = 16_000_000;
const MAX_RASTER_BYTES = 80_000_000;

export async function loadRaster(ctx: Pick<CheckContext, "readPath">, path: string, label: string): Promise<Raster> {
  if (plainText(path) !== path) throw new InputError(`${label}: the file name holds control characters.`);
  const file = ctx.readPath(path);
  let bytes: Buffer;
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new InputError(`${label}: ${path} is not a file.`);
    if (info.size > MAX_RASTER_BYTES) throw new InputError(`${label}: ${path} is larger than ${MAX_RASTER_BYTES / 1e6} MB.`);
    bytes = await readFile(file);
  } catch (err) {
    if (err instanceof InputError) throw err;
    throw new InputError(`${label}: ${path} could not be read.`);
  }
  const head = await sharp(bytes, { limitInputPixels: false }).metadata().catch(() => undefined);
  if (!head || !["png", "jpeg", "webp"].includes(head.format ?? "")) throw new InputError(`${label}: ${path} is not a PNG, JPEG or WebP image.`);
  if ((head.width ?? 0) * (head.height ?? 0) > MAX_RASTER_PIXELS) throw new InputError(`${label}: ${path} is ${head.width}x${head.height} px, more than ${MAX_RASTER_PIXELS / 1e6} million pixels. Render it smaller.`);
  if ((head.pages ?? 1) > 1) throw new InputError(`${label}: ${path} holds several frames. Export them as single images.`);
  try {
    const { data, info } = await sharp(bytes, { limitInputPixels: MAX_RASTER_PIXELS }).autoOrient().toColourspace("srgb").ensureAlpha().raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true });
    let transparent = false;
    for (let i = 3; i < data.length && !transparent; i += 4) transparent = data[i] < 250;
    return { width: info.width, height: info.height, data, transparent };
  } catch {
    throw new InputError(`${label}: ${path} is damaged and could not be decoded.`);
  }
}

/** One value per pixel: 1 belongs to the subject. */
export interface Mask {
  width: number;
  height: number;
  bits: Uint8Array;
  /** The polygon cut through the subject, so part of it is not in the mask. */
  trimmed?: boolean;
}

/**
 * What counts as the subject. Transparency is not proof of it (smoke, glass and shadows are see-through
 * too), so an opaque picture always needs one of the other rules.
 */
export const foregroundSchema = z.union([z.enum(["alpha", "light", "dark", "polygon"]), z.object({ color: colorSchema, tolerance: z.number().min(0).max(200).default(12) }).strict()]);
export type Foreground = z.infer<typeof foregroundSchema>;

export const polygonSchema = z.array(z.tuple([finite, finite])).min(3).max(500);
export type Polygon = z.infer<typeof polygonSchema>;

export function maskFrom(r: Raster, rule: Foreground | undefined, label: string, polygon?: Polygon): Mask {
  const use = rule ?? (r.transparent ? "alpha" : undefined);
  if (!use) throw new InputError(`${label} is an opaque picture, so its subject is not known. Say which pixels are the subject: "foreground": "light" (white on black), "dark" or a colour. A "polygon" only limits where to look, unless it traces the outline itself ("foreground": "polygon").`);
  if (use === "polygon" && !polygon) throw new InputError(`${label}: "foreground": "polygon" needs the "polygon" that traces the subject.`);
  if (use === "alpha" && !r.transparent) throw new InputError(`${label} has no transparent pixel, so "foreground": "alpha" would take the whole picture as the subject.`);
  const n = r.width * r.height;
  const bits = new Uint8Array(n);
  const d = r.data;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    let on: boolean;
    if (use === "polygon") on = true;
    else if (use === "alpha") on = d[p + 3] >= 128;
    else if (typeof use === "object") on = d[p + 3] >= 128 && Math.hypot(d[p] - use.color[0], d[p + 1] - use.color[1], d[p + 2] - use.color[2]) <= use.tolerance;
    else {
      const y = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
      on = d[p + 3] >= 128 && (use === "light" ? y >= 128 : y < 128);
    }
    if (on) bits[i] = 1;
  }
  if (!polygon) return { width: r.width, height: r.height, bits };
  const before = use === "polygon" ? undefined : bits.slice();
  keepInside(bits, r.width, r.height, polygon);
  // A subject that goes on right outside the polygon was cut by it.
  const w = r.width;
  const trimmed = !!before && bits.some((b, i) => b === 1 && ((i % w > 0 && before[i - 1] > bits[i - 1]) || (i % w < w - 1 && before[i + 1] > bits[i + 1]) || (i >= w && before[i - w] > bits[i - w]) || (i + w < n && before[i + w] > bits[i + w])));
  return { width: r.width, height: r.height, bits, ...(trimmed ? { trimmed } : {}) };
}

/** The mask without groups smaller than `minArea` px: stray pixels would move its bounds. Undefined when nothing else is there. */
export function withoutSpecks(m: Mask, minArea: number): { mask: Mask; specks: number } | undefined {
  const { width: w, height: h, bits } = m;
  const out = bits.slice();
  const seen = new Uint8Array(bits.length);
  let area = 0;
  for (let i = 0; i < bits.length; i++) area += bits[i];
  const group = new Int32Array(area);
  let [specks, kept] = [0, 0];
  for (let s = 0; s < bits.length; s++) {
    if (!bits[s] || seen[s]) continue;
    seen[s] = 1;
    let n = 1;
    group[0] = s;
    for (let g = 0; g < n; g++) {
      const i = group[g];
      const x = i % w;
      const y = (i - x) / w;
      const [x0, x1, y0, y1] = [x ? x - 1 : 0, x + 1 < w ? x + 1 : x, y ? y - 1 : 0, y + 1 < h ? y + 1 : y];
      for (let ny = y0; ny <= y1; ny++) for (let j = ny * w + x0; j <= ny * w + x1; j++) {
        if (!bits[j] || seen[j]) continue;
        seen[j] = 1;
        group[n++] = j;
      }
    }
    if (n >= minArea) kept++;
    else {
      specks++;
      for (let g = 0; g < n; g++) out[group[g]] = 0;
    }
  }
  return kept ? { mask: { ...m, bits: out }, specks } : undefined;
}

/** Clear everything outside a polygon (even-odd rule, tested at pixel centres). */
function keepInside(bits: Uint8Array, w: number, h: number, poly: Polygon): void {
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    const cuts: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i];
      const [bx, by] = poly[(i + 1) % poly.length];
      if (ay > cy !== by > cy) cuts.push(ax + ((cy - ay) / (by - ay)) * (bx - ax));
    }
    cuts.sort((a, b) => a - b);
    let k = 0;
    for (let x = 0; x < w; x++) {
      while (k < cuts.length && cuts[k] <= x + 0.5) k++;
      if (k % 2 === 0) bits[y * w + x] = 0;
    }
  }
}

export interface Extent extends Rect {
  /** Pixels that belong to the subject. */
  area: number;
  centerX: number;
  centerY: number;
}

/** Bounds, area and centre of mass. Undefined for an empty mask: nothing was seen, which is not a match. */
export function extentOf(m: Mask): Extent | undefined {
  let [x0, y0, x1, y1, n, sx, sy] = [m.width, m.height, -1, -1, 0, 0, 0];
  for (let y = 0; y < m.height; y++) {
    const row = m.bits.subarray(y * m.width, (y + 1) * m.width);
    const first = row.indexOf(1);
    if (first < 0) continue;
    const last = row.lastIndexOf(1);
    for (let x = first; x <= last; x++) {
      if (!row[x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      n++;
      sx += x + 0.5;
      sy += y + 0.5;
    }
  }
  return n ? { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1, area: n, centerX: sx / n, centerY: sy / n } : undefined;
}

/** The subject touches the edge of its picture, so part of it may lie outside. */
export const touchesEdge = (m: Mask, e: Rect): boolean => e.x <= 0 || e.y <= 0 || e.x + e.width >= m.width || e.y + e.height >= m.height;

/** Shared area over joined area. Undefined when both are empty or their sizes differ. */
export function overlap(a: Mask, b: Mask): number | undefined {
  if (a.width !== b.width || a.height !== b.height) return undefined;
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.bits.length; i++) {
    const s = a.bits[i] + b.bits[i];
    if (s) either++;
    if (s === 2) both++;
  }
  return either ? both / either : undefined;
}

/** Distance of every pixel to the nearest set pixel, px (two passes with weights 3 and 4: up to 8% off). */
export function distanceTo(m: Mask): Float32Array {
  const { width: w, height: h, bits } = m;
  const far = 3e8;
  const d = new Int32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = bits[i] ? 0 : far;
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = y * w; x < w; x++, i++) {
      let v = d[i];
      if (!v) continue;
      if (x && d[i - 1] + 3 < v) v = d[i - 1] + 3;
      if (y) {
        if (d[i - w] + 3 < v) v = d[i - w] + 3;
        if (x && d[i - w - 1] + 4 < v) v = d[i - w - 1] + 4;
        if (x + 1 < w && d[i - w + 1] + 4 < v) v = d[i - w + 1] + 4;
      }
      d[i] = v;
    }
  }
  const out = new Float32Array(d.length);
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1, i = y * w + x; x >= 0; x--, i--) {
      let v = d[i];
      if (!v) continue;
      if (x + 1 < w && d[i + 1] + 3 < v) v = d[i + 1] + 3;
      if (y + 1 < h) {
        if (d[i + w] + 3 < v) v = d[i + w] + 3;
        if (x + 1 < w && d[i + w + 1] + 4 < v) v = d[i + w + 1] + 4;
        if (x && d[i + w - 1] + 4 < v) v = d[i + w - 1] + 4;
      }
      d[i] = v;
      out[i] = v / 3;
    }
  }
  return out;
}

export interface Blob extends Rect {
  area: number;
}

/** Connected groups of set pixels (sides and corners), largest first. */
export function blobs(m: Mask, minArea = 1): Blob[] {
  const { width: w, height: h, bits } = m;
  const seen = new Uint8Array(bits.length);
  const stack: number[] = [];
  const out: Blob[] = [];
  for (let s = 0; s < bits.length; s++) {
    if (!bits[s] || seen[s]) continue;
    seen[s] = 1;
    stack.push(s);
    let [x0, y0, x1, y1, n] = [w, h, -1, -1, 0];
    while (stack.length) {
      const i = stack.pop() as number;
      const x = i % w;
      const y = (i - x) / w;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const j = ny * w + nx;
          if (bits[j] && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    if (n >= minArea) out.push({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1, area: n });
  }
  return out.sort((a, b) => b.area - a.area);
}

// ---- Colour --------------------------------------------------------------------------------------

/** An sRGB channel (0 to 255) as linear light (0 to 1). */
export function toLinear(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

const LINEAR = Float64Array.from({ length: 256 }, (_, i) => toLinear(i));

/** Relative luminance (Rec. 709) of an sRGB pixel with whole channel values, 0 to 1. */
export const luminance = (r: number, g: number, b: number): number => 0.2126 * LINEAR[r] + 0.7152 * LINEAR[g] + 0.0722 * LINEAR[b];

// ---- Pictures for the report -----------------------------------------------------------------------

/** Colours that stay apart for people who do not see red and green well, on a light and on a dark page. */
export const TINT = { both: [148, 156, 168], missing: [0, 114, 230], extra: [235, 120, 0] } as const;

const MAX_PICTURE = 1200;

export async function svgPicture(width: number, height: number, body: string): Promise<Buffer> {
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${body}</svg>`)).png().toBuffer();
}

export const svgText = (x: number, y: number, s: string, o: { size?: number; color?: string; bold?: boolean; anchor?: "start" | "middle" | "end" } = {}): string =>
  `<text x="${x}" y="${y}" font-family="sans-serif" font-size="${o.size ?? 13}"${o.bold ? ' font-weight="bold"' : ""} text-anchor="${o.anchor ?? "start"}" fill="${o.color ?? "#111827"}">${escapeHtml(s)}</text>`;

/** Reference and current masks on top of each other, with what is missing and what is too much in their own colours. */
export async function maskOverlay(ref: Mask, cur: Mask, crop: Rect, title: string): Promise<Buffer> {
  const pad = 16;
  const x0 = Math.max(0, Math.floor(crop.x - pad));
  const y0 = Math.max(0, Math.floor(crop.y - pad));
  const w = Math.max(1, Math.min(ref.width, Math.ceil(crop.x + crop.width + pad)) - x0);
  const h = Math.max(1, Math.min(ref.height, Math.ceil(crop.y + crop.height + pad)) - y0);
  const px = Buffer.alloc(w * h * 3, 255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y + y0) * ref.width + x + x0;
      const [a, b] = [ref.bits[i], cur.bits[i]];
      if (!a && !b) continue;
      px.set(a && b ? TINT.both : a ? TINT.missing : TINT.extra, (y * w + x) * 3);
    }
  }
  const zoom = Math.max(w, h) < 300 ? 2 : 1;
  const fit = Math.min(1, MAX_PICTURE / Math.max(w * zoom, h * zoom));
  const [W, H] = [Math.max(1, Math.round(w * zoom * fit)), Math.max(1, Math.round(h * zoom * fit))];
  const picture = await sharp(px, { raw: { width: w, height: h, channels: 3 } }).resize(W, H, { kernel: "nearest", fit: "fill" }).png().toBuffer();
  const legend = [["in both", TINT.both], ["missing now", TINT.missing], ["too much now", TINT.extra]] as const;
  const top = `${svgText(8, 20, title, { bold: true })}${legend.map(([s, c], i) => `<rect x="${8 + i * 150}" y="30" width="14" height="14" fill="rgb(${c.join(",")})"/>${svgText(28 + i * 150, 42, s)}`).join("")}`;
  const base = await svgPicture(Math.max(W, 470), H + 56, top);
  return sharp(base).composite([{ input: picture, left: 0, top: 56 }]).png().toBuffer();
}

export interface CurvePoint {
  t: number;
  value: number | null;
}

/** Two curves over time: the reference solid, the current one dashed. A gap in the samples is a gap in the line. */
export async function curvePicture(o: { title: string; unit: string; reference: readonly CurvePoint[]; current: readonly CurvePoint[]; marks?: { t: number; label: string }[] }): Promise<Buffer> {
  const [W, H, L, T, B] = [900, 420, 70, 58, 40];
  const all = [...o.reference, ...o.current];
  const vals = all.flatMap((p) => (p.value === null ? [] : [p.value]));
  if (!vals.length) return svgPicture(W, H, svgText(L, 22, `${o.title}: nothing was seen`));
  // Not Math.min(...list): a long track would overflow the call stack.
  const span = (list: readonly number[]) => list.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
  const [t0, t1] = span(all.map((p) => p.t));
  const [lo, hi] = span(vals);
  const x = (t: number) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - 24);
  const y = (v: number) => H - B - ((v - lo) / (hi - lo || 1)) * (H - T - B - 10);
  const line = (points: readonly CurvePoint[], color: string, dash: string) => {
    let d = "";
    let pen = false;
    for (const p of points) {
      if (p.value === null) pen = false;
      else {
        d += `${pen ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.value).toFixed(1)}`;
        pen = true;
      }
    }
    const dots = points.length <= 120 ? points.map((p) => (p.value === null ? "" : `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="3.5" fill="${color}"/>`)).join("") : "";
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="${dash}"/>${dots}`;
  };
  const marks = (o.marks ?? []).slice(0, 6).map((m, i) => `<line x1="${x(m.t)}" x2="${x(m.t)}" y1="${T}" y2="${H - B}" stroke="#6b7280" stroke-dasharray="4 4"/>${svgText(Math.min(x(m.t) + 4, W - 220), T + 12 + (i % 3) * 16, m.label, { color: "#374151", size: 12 })}`);
  return svgPicture(
    W,
    H,
    `${svgText(L, 22, `${o.title}, ${o.unit}`, { bold: true })}${svgText(L, 44, "reference (solid)", { color: "#0072e6" })}${svgText(L + 150, 44, "now (dashed)", { color: "#c25e00" })}` +
      `${marks.join("")}${line(o.reference, "#0072e6", "")}${line(o.current, "#c25e00", "9 6")}` +
      `${svgText(8, y(hi) + 4, String(round2(hi)))}${hi === lo ? "" : svgText(8, y(lo) + 4, String(round2(lo)))}${svgText(L, H - 14, `${round2(t0)} ms`)}${svgText(W - 24, H - 14, `${round2(t1)} ms`, { anchor: "end" })}`,
  );
}

/** Two pictures of the same moment or view next to each other, at one scale, with a line of text above each. */
export async function pairPicture(a: { label: string; raster?: Raster }, b: { label: string; raster?: Raster }, marks: { box: Rect; label?: string }[] = [], maxSide = 560): Promise<Buffer> {
  const w = Math.max(a.raster?.width ?? 1, b.raster?.width ?? 1);
  const h = Math.max(a.raster?.height ?? 1, b.raster?.height ?? 1);
  const s = Math.min(1, maxSide / Math.max(w, h));
  const [W, H] = [Math.max(260, Math.round(w * s)), Math.max(60, Math.round(h * s))];
  const layers: { input: Buffer; left: number; top: number }[] = [];
  let svg = "";
  for (const [i, p] of [a, b].entries()) {
    const left = i * (W + 12);
    svg += `<rect x="${left}" y="0" width="${W}" height="28" fill="#111827"/>${svgText(left + 8, 19, p.label, { color: "#fff" })}<rect x="${left}" y="28" width="${W}" height="${H}" fill="#d7dbe2"/>`;
    if (p.raster) {
      const img = await sharp(Buffer.from(p.raster.data.buffer, p.raster.data.byteOffset, p.raster.data.byteLength), { raw: { width: p.raster.width, height: p.raster.height, channels: 4 } })
        .resize(Math.max(1, Math.round(p.raster.width * s)), Math.max(1, Math.round(p.raster.height * s)), { fit: "fill" })
        .png()
        .toBuffer();
      layers.push({ input: img, left, top: 28 });
    } else svg += svgText(left + 10, 60, "not supplied");
  }
  const over = marks.slice(0, 12).flatMap((m) => [0, 1].map((i) => `<rect x="${i * (W + 12) + m.box.x * s}" y="${28 + m.box.y * s}" width="${Math.max(2, m.box.width * s)}" height="${Math.max(2, m.box.height * s)}" fill="none" stroke="#c25e00" stroke-width="2"/>${m.label ? svgText(i * (W + 12) + m.box.x * s + 3, 28 + m.box.y * s + 14, m.label, { color: "#c25e00", bold: true }) : ""}`));
  const [TW, TH] = [W * 2 + 12, H + 28];
  if (over.length) layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="${TH}">${over.join("")}</svg>`), left: 0, top: 0 });
  return sharp(await svgPicture(TW, TH, svg)).composite(layers).png().toBuffer();
}
