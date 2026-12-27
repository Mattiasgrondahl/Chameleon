// The 3D model inspector: one object seen from several sides, as silhouettes.
//
// A front view alone cannot show depth, and a camera that is zoomed can hide a wrong size. So sizes are
// measured per view first, then the views are held against each other, and views named in `confirm` stay
// out of the search for a cause: they only say whether the result holds from another side.
import { z } from "zod";
import { InputError } from "../capture.js";
import { saveEvidence } from "../checks/evidence.js";
import type { CheckContext } from "../checks/page.js";
import { round2 } from "../checks/verdict.js";
import type { Rect } from "../types.js";
import {
  blobs, colorSchema, distanceTo, extentOf, finite, foregroundSchema, idSchema, loadRaster, maskFrom, maskOverlay, overlap, pairPicture, pointSchema, polygonSchema, quantile, quantity, round3, signed, svgPicture, svgText, touchesEdge, TINT, unitSchema, verdictOf, withoutSpecks,
  type Blob, type Cause, type Extent, type Film, type Mask, type Raster, type SceneCheck, type SceneOutcome,
} from "./common.js";

const sideSchema = z
  .object({
    image: z.string().min(1).max(400),
    foreground: foregroundSchema.optional(),
    /** Only what lies inside counts. Corner points in image px. */
    polygon: polygonSchema.optional(),
    /** Orthographic: how many px one scene unit takes. Overrides the one of the view. */
    pixelsPerUnit: finite.positive().optional(),
    /** Where the origin of the scene lies in the picture, px. */
    origin: pointSchema.optional(),
    /** Fixed points of the scene that do not belong to the object: they tell a zoom from a size. */
    markers: z.record(idSchema, pointSchema).optional(),
    pose: idSchema.optional(),
  })
  .strict();

const viewSchema = z
  .object({
    id: idSchema,
    projection: z.enum(["orthographic", "perspective"]).optional(),
    /** Turn around the upright axis in degrees: 0 looks at the front, 90 at a side, 180 at the back. */
    yaw: finite.min(-360).max(360).optional(),
    /** 0 looks level, 90 straight down. */
    pitch: finite.min(-90).max(90).default(0),
    pixelsPerUnit: finite.positive().optional(),
    reference: sideSchema.optional(),
    current: sideSchema.optional(),
  })
  .strict();

export const modelSchema = z
  .object({
    version: z.literal(1),
    op: z.literal("model"),
    subject: idSchema.default("model"),
    unit: unitSchema.default("unit"),
    views: z.array(viewSchema).min(1).max(12).refine((v) => new Set(v.map((x) => x.id)).size === v.length, "two views have the same id"),
    /** Views that have to be there. Default: all in `views`. */
    required: z.array(idSchema).max(12).optional(),
    /** Views that only confirm: they are never used to work out a cause. */
    confirm: z.array(idSchema).max(12).default([]),
    /** Colours of the parts in an id picture (flat colours, no smoothing). Then each part is measured by itself. */
    parts: z.array(z.object({ id: idSchema, color: colorSchema, tolerance: z.number().min(0).max(100).default(12) }).strict()).max(24).refine((p) => new Set(p.map((x) => x.id)).size === p.length, "two parts have the same id").default([]),
    /** Differences up to this many px are noise of drawing. */
    tolerancePx: z.number().min(0).max(50).default(2),
  })
  .strict();
export type ModelSpec = z.infer<typeof modelSchema>;
type View = ModelSpec["views"][number];

type Axis = "width" | "depth" | "height";

/** Which size of the object a view shows along the picture, when it looks straight along an axis. */
export function axesOf(yaw: number | undefined, pitch: number): { x?: Axis; y?: Axis } {
  if (yaw === undefined) return {};
  // A script writes 90 degrees as 90.0000025. So small a turn moves no outline by a pixel.
  const is = (a: number, b: number) => Math.abs(a - b) <= 0.05;
  const turn = (((yaw % 180) + 180) % 180);
  const straight = is(turn, 0) || is(turn, 180) ? "front" : is(turn, 90) ? "side" : undefined;
  if (is(pitch, 0)) return { ...(straight ? { x: straight === "front" ? "width" : "depth" } : {}), y: "height" };
  if (is(Math.abs(pitch), 90) && straight) return straight === "front" ? { x: "width", y: "depth" } : { x: "depth", y: "width" };
  return {};
}

/** How wide a box looks, px, in a level orthographic view turned by `yaw` degrees. */
export function boxProjection(width: number, depth: number, yaw: number, pixelsPerUnit: number): number | undefined {
  if (![width, depth, yaw, pixelsPerUnit].every(Number.isFinite) || Math.min(width, depth, pixelsPerUnit) <= 0) return undefined;
  const a = (yaw * Math.PI) / 180;
  return pixelsPerUnit * (width * Math.abs(Math.cos(a)) + depth * Math.abs(Math.sin(a)));
}

interface Fit {
  sx: number;
  sy: number;
  dx: number;
  dy: number;
  /** none: as rendered. moved: shifted only. stretched: also resized. mirrored: flipped left to right first. */
  kind: "none" | "moved" | "stretched" | "mirrored";
}

/** The mask after x' = x * sx + dx, y' = y * sy + dy, on a canvas of the given size (nearest pixel). */
export function transform(m: Mask, f: Pick<Fit, "sx" | "sy" | "dx" | "dy">, width: number, height: number): Mask {
  const bits = new Uint8Array(width * height);
  const cols = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    const s = Math.floor((x + 0.5 - f.dx) / f.sx);
    cols[x] = s >= 0 && s < m.width ? s : -1;
  }
  for (let y = 0; y < height; y++) {
    const s = Math.floor((y + 0.5 - f.dy) / f.sy);
    if (s < 0 || s >= m.height) continue;
    const from = s * m.width;
    const to = y * width;
    for (let x = 0; x < width; x++) if (cols[x] >= 0 && m.bits[from + cols[x]]) bits[to + x] = 1;
  }
  return { width, height, bits };
}

/** Larger working areas would take minutes and gigabytes. */
const MAX_CANVAS = 40_000_000;
function assertCanvas(w: number, h: number, why: string): void {
  if (!(w * h <= MAX_CANVAS)) throw new InputError(`${why} would need ${Math.round(w)} x ${Math.round(h)} px. Render both pictures at about the same size and scale.`);
}

const flip = (m: Mask): Mask => transform(m, { sx: -1, sy: 1, dx: m.width, dy: 0 }, m.width, m.height);

export interface Residual extends Blob {
  kind: "missing" | "extra";
}

/** Where two outlines are further apart than the tolerance: connected areas, largest first. */
export function residuals(ref: Mask, cur: Mask, tolerance: number): { list: Residual[]; median: number; p95: number } {
  const toRef = distanceTo(ref);
  const toCur = distanceTo(cur);
  const n = ref.bits.length;
  const missing = new Uint8Array(n);
  const extra = new Uint8Array(n);
  const rim: number[] = [];
  const isRim = (m: Mask, i: number) => {
    const x = i % m.width;
    return x === 0 || x === m.width - 1 || i < m.width || i >= n - m.width || !m.bits[i - 1] || !m.bits[i + 1] || !m.bits[i - m.width] || !m.bits[i + m.width];
  };
  for (let i = 0; i < n; i++) {
    if (ref.bits[i] && toCur[i] > tolerance) missing[i] = 1;
    if (cur.bits[i] && toRef[i] > tolerance) extra[i] = 1;
  }
  // Outline to outline, both ways, so a hole that closed counts as well as an edge that moved.
  const outline = (m: Mask) => ({ width: m.width, height: m.height, bits: m.bits.map((b, i) => (b && isRim(m, i) ? 1 : 0)) });
  const [oa, ob] = [outline(ref), outline(cur)];
  const [da, db] = [distanceTo(oa), distanceTo(ob)];
  for (let i = 0; i < n; i++) {
    if (oa.bits[i] && db[i] < 1e8) rim.push(db[i]);
    if (ob.bits[i] && da[i] < 1e8) rim.push(da[i]);
  }
  const min = Math.max(4, tolerance * 2);
  const list = [
    ...blobs({ width: ref.width, height: ref.height, bits: missing }, min).map((b) => ({ ...b, kind: "missing" as const })),
    ...blobs({ width: ref.width, height: ref.height, bits: extra }, min).map((b) => ({ ...b, kind: "extra" as const })),
  ].sort((a, b) => b.area - a.area);
  return { list, median: quantile(rim, 0.5) ?? 0, p95: quantile(rim, 0.95) ?? 0 };
}

export interface ShapeDiff {
  ref: Extent;
  cur: Extent;
  /** As rendered, nothing lined up. Undefined when the pictures do not share a grid. */
  rawIou?: number;
  fit: Fit;
  fitIou: number;
  /** What is left after the fit. Without one that helps, this is the raw difference. */
  left: Residual[];
  medianPx: number;
  p95Px: number;
  /** The shift of the whole subject, px: only where both edges moved the same way. */
  shift: { x: number; y: number };
}

/**
 * Resizing the whole outline fits, but for a small rest. Resizing also changes pieces that were right (an
 * antenna on a box that is too thin), so the rest may come from the lining up and is not called a mistake.
 */
const smallAfterResize = (d: ShapeDiff): boolean => d.fit.kind === "stretched" && d.left.length > 0 && d.left.reduce((n, r) => n + r.area, 0) < d.ref.area * 0.05;

const sameWay = (a: number, b: number) => (Math.sign(a) === Math.sign(b) ? Math.sign(a) * Math.min(Math.abs(a), Math.abs(b)) : 0);

/** Compare two masks on one grid. `shared` is false when their places in the picture mean nothing. */
export function compareShapes(ref: Mask, cur: Mask, tolerance: number, shared = true): ShapeDiff | undefined {
  const [a, b] = [extentOf(ref), extentOf(cur)];
  if (!a || !b) return undefined;
  // Work on a small canvas around both.
  const pad = Math.ceil(tolerance) + 3;
  const W = Math.max(a.width, b.width, shared ? Math.max(a.x + a.width, b.x + b.width) - Math.min(a.x, b.x) : 0) + 2 * pad;
  const H = Math.max(a.height, b.height, shared ? Math.max(a.y + a.height, b.y + b.height) - Math.min(a.y, b.y) : 0) + 2 * pad;
  assertCanvas(W, H, "Comparing these two outlines");
  const [ox, oy] = shared ? [Math.min(a.x, b.x) - pad, Math.min(a.y, b.y) - pad] : [a.x - Math.floor((W - a.width) / 2), a.y - Math.floor((H - a.height) / 2)];
  const R = transform(ref, { sx: 1, sy: 1, dx: -ox, dy: -oy }, W, H);
  const place = (f: Pick<Fit, "sx" | "sy" | "dx" | "dy">, m = cur) => transform(m, { ...f, dx: f.dx - ox, dy: f.dy - oy }, W, H);
  const at = (m: Mask) => overlap(R, m) ?? 0;
  const rawIou = shared ? at(place({ sx: 1, sy: 1, dx: 0, dy: 0 })) : undefined;
  const options: Fit[] = shared ? [{ sx: 1, sy: 1, dx: 0, dy: 0, kind: "none" }] : [];
  const ends = (p: number, q: number, s: number, l: number) => [...new Set([p - s, Math.round(p + q / 2 - s - l / 2), p + q - s - l])];
  for (const dx of ends(a.x, a.width, b.x, b.width)) for (const dy of ends(a.y, a.height, b.y, b.height)) if (dx || dy || !shared) options.push({ sx: 1, sy: 1, dx, dy, kind: "moved" });
  // A pixel more or less is no other size: resizing for that would only blur what is really left.
  if (Math.abs(a.width - b.width) > tolerance || Math.abs(a.height - b.height) > tolerance) {
    const [sx, sy] = [a.width / b.width, a.height / b.height];
    options.push({ sx, sy, dx: a.x - b.x * sx, dy: a.y - b.y * sy, kind: "stretched" });
  }
  let best = { f: options[0], iou: -1 };
  for (const f of options) {
    const v = at(place(f));
    // A fit that does more has to earn it.
    if (v > best.iou + (f.kind === "stretched" ? 0.01 : 0.002)) best = { f, iou: v };
  }
  let used = place(best.f);
  let left = residuals(R, used, tolerance);
  if (left.list.length) {
    const other = flip(cur);
    const e = extentOf(other) as Extent;
    const [sx, sy] = [a.width / e.width, a.height / e.height];
    const f: Fit = { sx, sy, dx: a.x - e.x * sx, dy: a.y - e.y * sy, kind: "mirrored" };
    const m = place(f, other);
    const v = at(m);
    const r = v > best.iou + 0.005 ? residuals(R, m, tolerance) : undefined;
    if (r && !r.list.length) {
      best = { f, iou: v };
      used = m;
      left = r;
    }
  }
  return {
    ref: a,
    cur: b,
    ...(rawIou === undefined ? {} : { rawIou: round3(rawIou) }),
    fit: best.f,
    fitIou: round3(best.iou),
    left: left.list.slice(0, 20).map((r) => ({ ...r, x: r.x + ox, y: r.y + oy })),
    medianPx: round2(left.median),
    p95Px: round2(left.p95),
    shift: { x: sameWay(b.x - a.x, b.x + b.width - a.x - a.width), y: sameWay(b.y - a.y, b.y + b.height - a.y - a.height) },
  };
}

/** Where in the subject a region lies, in words. */
export function whereIn(whole: Rect, r: Rect): string {
  const [cx, cy] = [(r.x + r.width / 2 - whole.x) / whole.width, (r.y + r.height / 2 - whole.y) / whole.height];
  const v = cy < 0.34 ? "upper" : cy > 0.66 ? "lower" : "middle";
  const h = cx < 0.34 ? "left" : cx > 0.66 ? "right" : "";
  if (r.height > whole.height * 0.8) return h ? `along the whole ${h} side` : "over the whole height";
  return v === "middle" ? (h ? `in the middle of the ${h} side` : "in the middle") : `in the ${v} ${h || "middle"} part`;
}

/** How much larger the marked points lie apart now, and how sure that is. Two points are enough, far apart. */
export function markerScale(ref: Record<string, { x: number; y: number }> | undefined, cur: Record<string, { x: number; y: number }> | undefined): { scale: number; error: number; count: number } | undefined {
  const names = Object.keys(ref ?? {}).filter((k) => cur && Object.hasOwn(cur, k));
  const ratios: { v: number; d: number }[] = [];
  for (const [i, p] of names.entries()) {
    for (const q of names.slice(i + 1)) {
      const d = Math.hypot(ref![p].x - ref![q].x, ref![p].y - ref![q].y);
      if (d >= 20) ratios.push({ v: Math.hypot(cur![p].x - cur![q].x, cur![p].y - cur![q].y) / d, d });
    }
  }
  if (!ratios.length) return undefined;
  const longest = Math.max(...ratios.map((r) => r.d));
  return { scale: quantile(ratios.map((r) => r.v), 0.5) as number, error: 2 / longest, count: names.length };
}

interface Seen {
  view: View;
  part: string;
  axes: { x?: Axis; y?: Axis };
  reserved: boolean;
  refPpu?: number;
  curPpu?: number;
  ref: Mask;
  cur: Mask;
  /** The current mask on the grid of the reference. */
  onGrid: Mask;
  shared: boolean;
  diff: ShapeDiff;
  /** The size cannot be read along this direction: the subject runs out of the picture. */
  cut: { ref: boolean; cur: boolean };
  /** Differences up to this many px of the reference are not known: the tolerance, on the coarser of the two grids. */
  tol: number;
  /** One px of the coarser picture, in px of the reference. */
  grain: number;
  marker?: { scale: number; error: number; count: number };
}

const WHOLE = "";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const TITLE: Record<string, string> = { front: "from the front", side: "from the side", top: "from the top", back: "from the back" };
const saySeen = (id: string) => TITLE[id] ?? `in the view "${id}"`;

export async function inspectModel(ctx: CheckContext, spec: ModelSpec): Promise<SceneOutcome> {
  const tol = spec.tolerancePx;
  const known = new Set(spec.views.map((v) => v.id));
  for (const id of spec.confirm) if (!known.has(id)) throw new InputError(`"confirm" names the view "${id}", which is not in "views".`);
  const required = new Set([...(spec.required ?? spec.views.map((v) => v.id)), ...spec.confirm]);
  const checks: SceneCheck[] = [];
  const missing: string[] = [];
  const notes: string[] = [];
  const seen: Seen[] = [];
  const rasters = new Map<string, { ref: Raster; cur: Raster }>();
  const put = (c: SceneCheck) => checks.push(c);

  for (const id of required) {
    if (known.has(id)) continue;
    put({ id: `${id}-view`, verdict: "unknown", view: id, detail: `The view "${id}" is required and was not supplied.` });
    missing.push(`Pictures of the view "${id}", reference and current.`);
  }
  for (const v of spec.views) {
    const reserved = spec.confirm.includes(v.id);
    const lacking = [!v.reference && "reference", !v.current && "current"].filter((x): x is string => !!x);
    if (lacking.length || !v.reference || !v.current) {
      put({ id: `${v.id}-view`, verdict: "unknown", view: v.id, reserved, ...(required.has(v.id) ? {} : { optional: true }), detail: `The view "${v.id}" has no ${lacking.join(" and no ")} picture.` });
      missing.push(`The ${lacking.join(" and ")} picture of the view "${v.id}".`);
      continue;
    }
    const [a, b] = [await loadRaster(ctx, v.reference.image, `Reference, view "${v.id}"`), await loadRaster(ctx, v.current.image, `Current, view "${v.id}"`)];
    rasters.set(v.id, { ref: a, cur: b });
    if (v.reference.pose && v.current.pose && v.reference.pose !== v.current.pose) {
      put({ id: `${v.id}-pose`, verdict: "unknown", view: v.id, reserved, detail: `${cap(v.id)}: the reference shows the pose "${v.reference.pose}", the current picture "${v.current.pose}". Different poses do not compare.` });
      missing.push(`The view "${v.id}" of both in the same pose.`);
      continue;
    }
    const [f, g] = [v.reference, v.current];
    if (f.foreground === "polygon" && g.foreground === "polygon" && JSON.stringify(f.polygon) === JSON.stringify(g.polygon)) throw new InputError(`View "${v.id}": both sides trace the same polygon, so the pictures would never be read. Trace each one by itself, or name the colour of the subject.`);
    if (f.foreground === "polygon" || g.foreground === "polygon") notes.push(`${cap(v.id)}: an outline was traced by hand. The pixels in it were not read.`);
    const clean = (m: Mask, side: string, part: string): Mask => {
      const c = withoutSpecks(m, SPECK(tol));
      if (!c?.specks) return m;
      if (!part) notes.push(`${cap(v.id)}: ${c.specks} speck${c.specks > 1 ? "s" : ""} of less than ${SPECK(tol)} px ${c.specks > 1 ? "were" : "was"} left out of the ${side} picture.`);
      return c.mask;
    };
    const masks = (r: Raster, s: NonNullable<View["reference"]>, label: string): Map<string, Mask> => {
      if (!spec.parts.length) return new Map([[WHOLE, maskFrom(r, s.foreground, label, s.polygon)]]);
      const each = spec.parts.map((p): [string, Mask] => [p.id, maskFrom(r, { color: p.color, tolerance: p.tolerance }, label, s.polygon)]);
      // The whole subject also holds what no listed colour names. On an opaque picture that cannot be told from the ground.
      const known = s.foreground || r.transparent;
      const all: Mask = known ? maskFrom(r, s.foreground, label, s.polygon) : { width: r.width, height: r.height, bits: new Uint8Array(r.width * r.height), trimmed: each.some(([, m]) => m.trimmed) };
      if (!known) for (const [, m] of each) for (let i = 0; i < m.bits.length; i++) all.bits[i] |= m.bits[i];
      if (!known) notes.push(`${cap(v.id)}: only the listed part colours count as the model, because the picture is opaque and no "foreground" was given.`);
      return new Map([[WHOLE, all], ...each]);
    };
    const refs = masks(a, v.reference, `Reference, view "${v.id}"`);
    const curs = masks(b, v.current, `Current, view "${v.id}"`);
    const refPpu = v.reference.pixelsPerUnit ?? v.pixelsPerUnit;
    const curPpu = v.current.pixelsPerUnit ?? v.pixelsPerUnit;
    for (const [part, rawRef] of refs) {
      const [ref, cur] = [clean(rawRef, "reference", part), clean(curs.get(part) as Mask, "current", part)];
      const tag = part ? `${v.id}-${part}` : v.id;
      const name = part ? `the part "${part}"` : "the subject";
      const [ea, eb] = [extentOf(ref), extentOf(cur)];
      if (!ea) {
        // Nothing in the reference: neither an empty nor a filled current picture can be judged by it.
        put({ id: `${tag}-seen`, verdict: "unknown", view: v.id, reserved, ...(part ? { optional: true } : {}), detail: `${cap(v.id)}: ${name} was not found in the reference picture${eb ? ", but is in the current one" : " and not in the current one either"}.` });
        if (!part) missing.push(`A reference picture of the view "${v.id}" in which the subject can be told from the background.`);
        continue;
      }
      if (!eb) {
        put({ id: `${tag}-seen`, verdict: "fail", view: v.id, reserved, detail: `${cap(v.id)}: nothing of ${name} is in the current picture; in the reference it is ${ea.width} x ${ea.height} px.` });
        continue;
      }
      // Pictures of another scale are brought to the reference's scale by the calibration, never by the subject.
      const rescaled = refPpu !== undefined && curPpu !== undefined && Math.abs(refPpu / curPpu - 1) > 1e-6;
      const k = rescaled ? refPpu / curPpu : 1;
      // Nobody can see less than one px of the coarser picture.
      const grain = Math.max(1, k);
      const [ro, co] = [v.reference.origin, v.current.origin];
      const shared = ro && co ? true : !rescaled && !ro && !co && a.width === b.width && a.height === b.height;
      const [dx, dy] = ro && co ? [ro.x - co.x * k, ro.y - co.y * k] : [0, 0];
      const grid = shared ? { w: a.width, h: a.height } : { w: Math.ceil(b.width * k), h: Math.ceil(b.height * k) };
      assertCanvas(grid.w, grid.h, `The view "${v.id}", with pixelsPerUnit ${refPpu} and ${curPpu},`);
      const onGrid = rescaled || (ro && co) ? transform(cur, { sx: k, sy: k, dx, dy }, grid.w, grid.h) : cur;
      const diff = compareShapes(ref, onGrid, tol * grain, shared);
      if (!diff) {
        put({ id: `${tag}-seen`, verdict: "unknown", view: v.id, reserved, detail: `${cap(v.id)}: ${name} is not inside the reference's part of the scene. Check the origins.` });
        continue;
      }
      const marks = markerScale(v.reference.markers, v.current.markers);
      seen.push({
        view: v, part, axes: v.projection === "orthographic" ? axesOf(v.yaw, v.pitch) : {}, reserved, refPpu, curPpu, ref, cur, onGrid, shared, diff,
        cut: { ref: !!ref.trimmed || touchesEdge(ref, ea), cur: !!cur.trimmed || touchesEdge(cur, eb) }, tol: tol * grain, grain,
        ...(marks ? { marker: { ...marks, scale: marks.scale * k } } : {}),
      });
    }
  }

  // A part may be hidden in one view. One that no view shows was not looked at.
  for (const p of spec.parts) {
    if (seen.some((s) => s.part === p.id && !s.reserved) || checks.some((c) => !c.reserved && c.verdict === "fail" && c.id.endsWith(`-${p.id}-seen`))) continue;
    if (!spec.views.some((v) => v.reference && v.current && !spec.confirm.includes(v.id))) continue;
    put({ id: `${p.id}-found`, verdict: "unknown", detail: `The part "${p.id}" was found in no reference picture, so nothing was compared of it.` });
    missing.push(`The colour of the part "${p.id}" as it is in the reference pictures (now rgb ${p.color.join(", ")}).`);
  }
  if (spec.views.length && spec.views.every((v) => spec.confirm.includes(v.id))) {
    put({ id: "views", verdict: "unknown", detail: "Every view is kept apart to confirm, so there is no result it could confirm." });
    missing.push('A view that is not in "confirm".');
  }

  // ---- What each view shows by itself
  for (const s of seen) {
    const { view: v, part, diff: d } = s;
    const tag = part ? `${v.id}-${part}` : v.id;
    const lead = part ? `${cap(v.id)}, ${part}` : cap(v.id);
    const base = { view: v.id, reserved: s.reserved };
    const units = (px: number) => (s.refPpu && v.projection === "orthographic" ? `, ${signed(px / s.refPpu, digitsFor(s.refPpu, 2))} ${spec.unit}` : "");
    if (s.cut.cur || s.cut.ref) {
      const now = s.cut.cur && !s.cut.ref;
      put({ ...base, id: `${tag}-cut`, verdict: now ? "fail" : "unknown", detail: `${lead}: the subject ${(s.cut.ref ? s.ref : s.cur).trimmed ? "goes on outside the polygon" : "touches the edge"} of the ${s.cut.ref ? "reference" : "current"} picture, so its full size is not known.` });
      if (!part) missing.push(`The view "${v.id}" with a margin around the whole subject.`);
    }
    const size = (what: "width" | "height") => {
      const [r, c] = [d.ref[what], d.cur[what]];
      const off = Math.abs(c - r) > s.tol;
      const open = s.cut.cur || s.cut.ref;
      put({ ...base, id: `${tag}-${what}`, verdict: open ? "unknown" : off ? "fail" : "pass", q: quantity(c, r, "px", { error: round2(s.grain) }), detail: `${lead}: the silhouette is ${c} px ${what === "width" ? "wide" : "high"}, reference ${r} px${off ? ` (${signed(c - r)} px${units(c - r)})` : ""}.` });
    };
    size("width");
    size("height");
    if (s.shared) {
      const far = Math.max(Math.abs(d.shift.x), Math.abs(d.shift.y));
      put({ ...base, id: `${tag}-place`, verdict: far > s.tol ? "fail" : "pass", q: quantity(far, 0, "px", { error: round2(s.grain) }), detail: far > s.tol ? `${lead}: it sits ${[d.shift.x ? `${Math.abs(d.shift.x)} px too far ${d.shift.x > 0 ? "right" : "left"}` : "", d.shift.y ? `${Math.abs(d.shift.y)} px too ${d.shift.y > 0 ? "low" : "high"}` : ""].filter(Boolean).join(" and ")} in the picture.` : `${lead}: it sits where the reference has it.` });
    } else put({ ...base, id: `${tag}-place`, verdict: "unknown", optional: true, detail: `${lead}: the place in the picture was not compared, because the pictures have other scales or sizes and no "origin".` });
    if (!part && Math.min(d.ref.width, d.ref.height) < 10 * s.tol) notes.push(`${lead}: the subject is only ${Math.min(d.ref.width, d.ref.height)} px across, and ${round2(s.tol)} px are let through as noise. Draw it larger to see small mistakes.`);
    const top = d.left[0];
    if (top && smallAfterResize(d)) {
      put({ ...base, id: `${tag}-shape`, verdict: "unknown", q: quantity(d.fitIou, 1, "overlap"), detail: `${lead}: resizing explains most of the difference. A small rest stays ${whereIn(d.ref, top)} (${top.width} x ${top.height} px). It may be a piece that has the right size already: compare again once the size is right.` });
      continue;
    }
    put({
      ...base, id: `${tag}-shape`, verdict: top ? "fail" : "pass", q: quantity(d.fitIou, 1, "overlap"),
      detail: top
        ? `${lead}: ${top.kind === "missing" ? "a piece is missing" : "there is a piece too much"} ${whereIn(d.ref, top)} (${top.width} x ${top.height} px${d.left.length > 1 ? `, and ${d.left.length - 1} more difference${d.left.length > 2 ? "s" : ""}` : ""})${d.fit.kind === "none" ? "" : `, after ${d.fit.kind === "moved" ? "moving" : "moving and resizing"} it onto the reference`}.`
        : d.fit.kind === "mirrored" ? `${lead}: the outline fits only when it is mirrored left to right.` : `${lead}: the outline has the right form${d.fit.kind === "stretched" ? " once it has the right size" : d.fit.kind === "moved" ? " once it is in the right place" : ""} (overlap ${d.fitIou}).`,
    });
    if (d.fit.kind === "mirrored") checks[checks.length - 1].verdict = "fail";
  }

  // ---- What the views say together
  const main = seen.filter((s) => !s.reserved);
  const { causes, sizes, zooms } = explain(spec, main, missing);
  for (const z of zooms) put({ id: `${z.view}-camera`, view: z.view, verdict: "fail", q: quantity(z.zoom, 1, "times"), detail: z.detail });
  for (const s of main) {
    if (!s.part && s.marker && !zooms.some((z) => z.view === s.view.id) && Math.abs(s.marker.scale - 1) <= s.marker.error) put({ id: `${s.view.id}-camera`, view: s.view.id, verdict: "pass", detail: `${cap(s.view.id)}: the ${s.marker.count} marked points lie as far apart as in the reference, so the camera has the right scale.` });
  }

  const looked = new Set(spec.views.filter((v) => v.reference && v.current).map((v) => (v.yaw === undefined ? v.id : axesOf(v.yaw, v.pitch).x ?? "turned")));
  if (!looked.has("depth") && !seen.some((s) => s.axes.y === "depth")) {
    missing.push("A side view (yaw 90) at the same scale: without one, depth is not checked at all.");
    notes.push("No view shows the depth. A flat picture on a plane would pass these views too.");
  }
  if (main.length && !main.some((s) => s.refPpu) && checks.some((c) => c.verdict === "fail")) missing.push('"pixelsPerUnit" of orthographic views, to turn px into scene units.');
  if (seen.some((s) => s.part)) notes.push("Parts are measured as far as they are visible. A part that another one covers looks smaller than it is.");
  notes.push("Outlines say nothing about hollows, back details, the mesh or bevels that no view shows.");

  // ---- Answer
  const rank = (s: Seen) => (s.diff.left.reduce((n, r) => n + r.area, 0) + Math.abs(s.diff.ref.width - s.diff.cur.width) * s.diff.ref.height + Math.abs(s.diff.ref.height - s.diff.cur.height) * s.diff.ref.width + Math.abs(s.diff.shift.x) + Math.abs(s.diff.shift.y)) / s.diff.ref.area;
  const whole = seen.filter((s) => !s.part);
  const worst = [...whole].sort((a, b) => rank(b) - rank(a))[0];
  const evidence: string[] = [];
  const films: Film[] = [];
  const over: Film = { title: "Outlines on top of each other", frames: [] };
  const sides: Film = { title: "Reference and now", frames: [] };
  // A number in front: two view names may differ only in ways a file name does not keep.
  for (const [n, s] of [...whole].sort((a, b) => rank(b) - rank(a)).entries()) {
    const crop = s.shared ? bounds(s.diff.ref, s.diff.cur) : s.diff.ref;
    const grid = s.shared ? s.onGrid : aligned(s);
    const id = await saveEvidence(ctx.outDir, `scene-model-${n + 1}-${s.view.id}`, await maskOverlay(s.ref, grid, crop, `${cap(s.view.id)}: ${s.shared ? "as rendered" : "centred on each other"}`));
    evidence.push(id);
    over.frames.push({ label: `${cap(s.view.id)}${s.reserved ? " (only confirms)" : ""}`, evidence: id });
    if (s.shared && s.diff.fit.kind !== "none" && s.diff.fit.kind !== "mirrored" && s.diff.fitIou > (s.diff.rawIou ?? 0) + 0.01) {
      const fitted = await saveEvidence(ctx.outDir, `scene-model-${n + 1}-lined-up-${s.view.id}`, await maskOverlay(s.ref, aligned(s), s.diff.ref, `${cap(s.view.id)}: lined up by ${say(s.diff.fit)}. This hides that difference`));
      over.frames.push({ label: `${cap(s.view.id)}, lined up`, evidence: fitted });
    }
    const r = rasters.get(s.view.id)!;
    sides.frames.push({ label: cap(s.view.id), evidence: await saveEvidence(ctx.outDir, `scene-model-${n + 1}-pair-${s.view.id}`, await pairPicture({ label: `Reference, ${s.view.id}`, raster: r.ref }, { label: `Now, ${s.view.id}`, raster: r.cur })) });
  }
  if (over.frames.length) films.push(over, sides);
  if (worst && rank(worst) > 0) evidence.push(await saveEvidence(ctx.outDir, "scene-model-profile", await profilePicture(worst)));

  const fails = (list: SceneCheck[]) => list.some((c) => c.verdict === "fail");
  const verdict = verdictOf(checks);
  const mine = checks.filter((c) => !c.reserved);
  const kept = checks.filter((c) => c.reserved);
  const dull = spec.confirm.filter((id) => !newDirection(spec, id, seen));
  const good = spec.views.filter((v) => main.some((s) => s.view.id === v.id) && !mine.some((c) => c.view === v.id && c.verdict !== "pass" && !c.optional)).map((v) => v.id);
  const unseen = spec.views.filter((v) => !v.reference || !v.current).map((v) => v.id);
  let headline: string;
  if (causes.length) headline = `${good.length ? `${cap(good.join(" and "))} fit${good.length > 1 ? "" : "s"}. ` : ""}${causes[0].what}`;
  else if (fails(mine)) headline = (mine.find((c) => c.verdict === "fail") as SceneCheck).detail;
  else if (fails(kept)) headline = `${good.length ? `${cap(good.join(" and "))} fit${good.length > 1 ? "" : "s"}, but ` : ""}${lower((kept.find((c) => c.verdict === "fail") as SceneCheck).detail)} The views used so far do not settle the form.`;
  else if (verdict === "pass") headline = `The outline fits in ${good.length === 1 ? "the one view" : `all ${good.length} views`}${!kept.length ? "." : dull.length < spec.confirm.length ? `, and the view kept apart (${spec.confirm.filter((id) => !dull.includes(id)).join(", ")}) confirms it.` : `. The view kept apart (${dull.join(", ")}) fits too, but it shows the same outline as the others, so it confirms nothing.`}${unseen.length ? ` Not compared: ${unseen.join(", ")}.` : ""}`;
  else headline = checks.find((c) => c.verdict === "unknown")?.detail ?? "Nothing could be compared.";
  const confirmed = !kept.length ? undefined : verdictOf(kept) === "pass" && dull.length === spec.confirm.length ? "unknown" : verdictOf(kept);
  if (kept.length && dull.length === spec.confirm.length) missing.push("A view from another direction to confirm the result, such as one turned by 45 degrees. A view from the back shows the outline of the front once more.");
  return {
    verdict, headline, checks, causes, missing: [...new Set(missing)], evidence, notes, films,
    data: {
      subject: spec.subject, unit: spec.unit, tolerancePx: tol, ...(confirmed ? { confirmed } : {}), sizes,
      views: seen.map((s) => ({ view: s.view.id, ...(s.part ? { part: s.part } : {}), reserved: s.reserved, reference: s.diff.ref, current: s.diff.cur, overlapAsRendered: s.diff.rawIou, overlapLinedUp: s.diff.fitIou, linedUpBy: s.diff.fit, areaDelta: s.diff.cur.area - s.diff.ref.area, outlineMedianPx: s.diff.medianPx, outline95Px: s.diff.p95Px, regions: s.diff.left })),
    },
  };
}

/** Groups smaller than this are stray pixels, for the bounds as well as for the shape. */
const SPECK = (tolerance: number): number => Math.max(4, tolerance * 2);

/** Digits that show one px in scene units. */
const digitsFor = (ppu: number, least = 3): number => Math.min(9, Math.max(least, Math.ceil(Math.log10(ppu))));

/** Does this view look from somewhere the other views do not? From the opposite side, an outline is only mirrored. */
function newDirection(spec: ModelSpec, id: string, seen: Seen[]): boolean {
  const [v, others] = [spec.views.find((x) => x.id === id) as View, spec.views.filter((x) => !spec.confirm.includes(x.id) && x.reference && x.current)];
  if (others.some((o) => o.reference!.image === v.reference?.image || o.current!.image === v.current?.image)) return false;
  const mine = seen.find((s) => s.view.id === id && !s.part);
  return others.every((o) => {
    if (v.yaw !== undefined && o.yaw !== undefined) {
      const turn = Math.abs((((v.yaw - o.yaw) % 360) + 540) % 360 - 180);
      return !(turn < 5 && Math.abs(v.pitch - o.pitch) < 5) && !(turn > 175 && Math.abs(v.pitch + o.pitch) < 5);
    }
    // Without directions, only another outline can speak for another direction.
    const other = seen.find((s) => s.view.id === o.id && !s.part);
    const same = (a: Mask) => { const d = compareShapes(other!.ref, a, other!.tol, false); return !!d && !d.left.length && d.fit.kind !== "stretched"; };
    return !mine || !other || !(same(mine.ref) || same(flip(mine.ref)));
  });
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const say = (f: Fit) => (f.kind === "stretched" ? `resizing it ${round2(f.sx)} times across and ${round2(f.sy)} times up` : "moving it");
const bounds = (a: Rect, b: Rect): Rect => {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};
const aligned = (s: Seen): Mask => transform(s.diff.fit.kind === "mirrored" ? flip(s.onGrid) : s.onGrid, s.diff.fit, s.ref.width, s.ref.height);

export interface AxisSize {
  part?: string;
  axis: Axis;
  /** Not rounded: a small thing in a large unit would lose its size. */
  value: number;
  reference: number;
  unit: string;
  /** Less than this cannot be told apart, in the same unit. */
  slack: number;
  /** One px of the coarser picture, in the same unit. */
  px: number;
  digits: number;
  fits: boolean;
  /** Views it was read in. */
  views: string[];
}

interface Zoom {
  view: string;
  zoom: number;
  detail: string;
}

/** Put the views together: swapped or mirrored pictures first, then cameras, then sizes, then single places. */
function explain(spec: ModelSpec, seen: Seen[], missing: string[]): { causes: Cause[]; sizes: AxisSize[]; zooms: Zoom[] } {
  const causes: Cause[] = [];
  const zooms: Zoom[] = [];
  const whole = seen.filter((s) => !s.part);
  const off = (s: Seen) => s.diff.left.length > 0 || Math.abs(s.diff.ref.width - s.diff.cur.width) > s.tol || Math.abs(s.diff.ref.height - s.diff.cur.height) > s.tol;

  const wrong = whole.filter(off);
  for (const [i, s] of wrong.entries()) {
    for (const o of wrong.slice(i + 1)) {
      if (s.refPpu !== o.refPpu || s.curPpu !== o.curPpu) continue;
      const tol = Math.max(s.tol, o.tol);
      const [p, q] = [compareShapes(s.ref, o.onGrid, tol, false), compareShapes(o.ref, s.onGrid, tol, false)];
      const fits = (d?: ShapeDiff) => !!d && !d.left.length && d.fit.kind === "moved" && Math.abs(d.ref.width - d.cur.width) <= tol && Math.abs(d.ref.height - d.cur.height) <= tol;
      if (fits(p) && fits(q)) {
        return { causes: [{ what: `The current pictures of "${s.view.id}" and "${o.view.id}" are swapped.`, basis: "likely", because: "Each one fits the reference of the other.", or: ["The model is turned by 90 degrees."], test: "Look at which side each picture shows. If the files are right, turn the model." }], sizes: [], zooms };
      }
    }
  }
  for (const s of whole) {
    if (s.diff.fit.kind === "mirrored") causes.push({ what: `The model is mirrored left to right ${saySeen(s.view.id)}.`, basis: "likely", because: "The outline fits when it is flipped, and not otherwise.", or: ["The picture was flipped, or the camera looks from the opposite side."], test: "Look for a mark that is on one side only, in a second view." });
  }

  // The camera of a view. Marked points say it directly. Without them, a size that two views share does.
  const zoomOf = new Map<string, number>();
  for (const s of whole) {
    if (s.marker && Math.abs(s.marker.scale - 1) > s.marker.error) {
      zoomOf.set(s.view.id, s.marker.scale);
      zooms.push({ view: s.view.id, zoom: s.marker.scale, detail: `${cap(s.view.id)}: the marked points lie ${round2(s.marker.scale)} times as far apart as in the reference, so the camera is zoomed or the scale is wrong.` });
    }
  }
  const measurable = (s: Seen) => !!s.refPpu && !!s.curPpu && !s.cut.ref && !s.cut.cur;
  // Where a piece is missing at the top, the height says nothing about the camera.
  const heights = whole.filter((s) => s.axes.y === "height" && measurable(s) && (s.diff.fit.kind === "stretched" || !s.diff.left.length));
  /** Views whose scale nothing settles: no size is read from them. */
  const unsure = new Set<string>();
  const only = new Map<string, string>();
  const tall = (s: Seen) => s.diff.ref.height / (s.refPpu as number);
  if (heights.some((s) => Math.abs(tall(s) - tall(heights[0])) * (s.refPpu as number) > 2 * s.tol)) missing.push("References that agree: one object cannot have two heights. Check the scale of each reference view.");
  else if (heights.length > 1) {
    const raw = (s: Seen) => s.diff.cur.height / s.diff.ref.height;
    const ratio = (s: Seen) => raw(s) / (zoomOf.get(s.view.id) ?? 1);
    const gap = (s: Seen, to: number) => Math.abs(ratio(s) - to) * s.diff.ref.height;
    // Whom to believe: views with a marked scale, then those whose height is as it should be, then most of them.
    const marked = heights.filter((s) => s.marker);
    const right = heights.filter((s) => gap(s, 1) <= s.tol);
    const group = heights.map((s) => heights.filter((o) => gap(o, ratio(s)) <= 2 * o.tol)).reduce((a, b) => (b.length > a.length ? b : a));
    const trusted = marked.length ? marked : right.length ? right : group.length * 2 > heights.length ? group : [];
    const base = trusted === right ? 1 : quantile(trusted.map(ratio), 0.5);
    // A zoom enlarges every part alike: when the parts do not agree, one of them is hidden or missing here.
    const alike = (s: Seen) => seen.filter((o) => o.part && o.view.id === s.view.id).every((o) => Math.abs(raw(o) - raw(s)) <= 0.02 + 3 / o.diff.ref.height);
    if (base === undefined) {
      if (heights.every(alike)) {
        for (const s of heights) unsure.add(s.view.id);
        const digits = Math.max(...heights.map((s) => digitsFor(s.refPpu as number)));
        const say = (s: Seen) => Number((s.diff.cur.height / (s.refPpu as number)).toFixed(digits));
        causes.push({ what: `The views ${heights.map((s) => `"${s.view.id}"`).join(" and ")} disagree about one height: ${heights.map(say).join(" and ")} ${spec.unit}, the reference has ${Number(tall(heights[0]).toFixed(digits))}. At least one of their cameras is off.`, basis: "measured", because: "One object has one height, and the references agree on it. Until the cameras are right, no size is read from these views.", test: "Mark two fixed points of the scene (not on the model) in these views, in both pictures. They show which camera is off." });
        missing.push(`"markers" in the views ${heights.map((s) => `"${s.view.id}"`).join(" and ")}: they settle which camera is off.`);
      }
    } else for (const s of heights) {
      if (trusted.includes(s) || s.marker || !alike(s)) continue;
      const limit = s.tol * (trusted === group ? 2 : 1) + (trusted === marked ? marked[0].marker!.error * s.diff.ref.height : 0);
      if (gap(s, base) <= limit || trusted.some((o) => gap(s, ratio(o)) <= s.tol)) continue;
      const zoom = ratio(s) / base;
      zoomOf.set(s.view.id, zoom);
      if (trusted.length === 1 && !marked.length) only.set(s.view.id, trusted[0].view.id);
      zooms.push({ view: s.view.id, zoom, detail: `${cap(s.view.id)}: the same object is ${round2(zoom)} times as high here as ${saySeen(trusted[0].view.id)}. One object has one height, so the camera or the scale of this view is off.` });
    }
  }
  for (const z of zooms) causes.push({ what: `The camera of the view "${z.view}" is off: it shows everything ${round2(z.zoom)} times as large.`, basis: whole.find((s) => s.view.id === z.view)?.marker ? "measured" : "likely", because: z.detail, ...(only.has(z.view) ? { or: [`The camera of "${only.get(z.view)}" is the one that is off, and the whole model has another size.`] } : {}), test: `Set that camera back before changing the model, and render "${z.view}" again.`, change: { control: `camera-scale:${z.view}`, from: round3(z.zoom), to: 1, unit: "times" } });

  // Sizes, with the camera's part taken out.
  const sizes: AxisSize[] = [];
  const names = [...new Set(seen.map((s) => s.part))];
  for (const part of names) {
    for (const axis of ["width", "height", "depth"] as const) {
      let from = seen.flatMap((s) => {
        if (s.part !== part || !measurable(s) || unsure.has(s.view.id)) return [];
        const k = s.axes.x === axis ? "width" : s.axes.y === axis ? "height" : undefined;
        const ppu = s.refPpu as number;
        return k ? [{ view: s.view.id, ref: s.diff.ref[k] / ppu, cur: s.diff.cur[k] / ppu / (zoomOf.get(s.view.id) ?? 1), slack: s.tol / ppu, px: s.grain / ppu, digits: digitsFor(ppu) }] : [];
      });
      // A part that something covers in one view is measured where most of it shows.
      if (part) from = from.filter((x) => from.every((y) => x.ref >= y.ref - 2 * y.slack));
      if (!from.length) continue;
      const mid = (f: (x: (typeof from)[number]) => number) => quantile(from.map(f), 0.5) as number;
      const [slack, digits] = [Math.max(...from.map((x) => x.slack)), Math.max(...from.map((x) => x.digits))];
      const apart = (f: (x: (typeof from)[number]) => number) => Math.max(...from.map(f)) - Math.min(...from.map(f)) > 2 * slack * (1 + 1e-6);
      if (!part && apart((x) => x.ref)) {
        if (axis !== "height") missing.push(`References that agree: they show two sizes for the ${axis}. Check the scale of each reference view.`);
        continue;
      }
      if (!part && apart((x) => x.cur)) {
        // The middle of two readings would be a size that nobody has.
        // With parts named, a part that is hidden in one view does this, and the parts say so themselves.
        if (names.length === 1) causes.push({ what: `The views ${from.map((x) => `"${x.view}"`).join(" and ")} disagree about the ${axis}: ${from.map((x) => Number(x.cur.toFixed(digits))).join(" and ")} ${spec.unit}, the reference has ${Number(mid((x) => x.ref).toFixed(digits))}.`, basis: "measured", because: "The references agree on it, so at least one of these cameras is off, or something is missing in one view.", test: "Mark two fixed points of the scene (not on the model) in these views, in both pictures." });
        continue;
      }
      const [value, reference] = [mid((x) => x.cur), mid((x) => x.ref)];
      sizes.push({ ...(part ? { part } : {}), axis, value, reference, unit: spec.unit, slack, px: Math.max(...from.map((x) => x.px)), digits, fits: Math.abs(value - reference) <= slack * (1 + 1e-6), views: from.map((x) => x.view) });
    }
  }
  const wrongSize = (z: AxisSize) => !z.fits;
  // A piece that is missing or sticks out also changes the size of the whole. Then the piece is the cause.
  const local = (z: AxisSize) => whole.some((s) => !z.part && z.views.includes(s.view.id) && s.diff.fit.kind !== "stretched" && s.diff.left.length > 0 && s.diff.left.length <= 4 && s.diff.left.reduce((n, r) => n + r.area, 0) < s.diff.ref.area * 0.1);
  const subject = names.length > 1 ? sizes.filter((z) => z.part) : sizes;
  const bad = subject.filter((z) => wrongSize(z) && !local(z));
  const ratio = (z: AxisSize) => z.value / z.reference;
  const seenAxes = subject.filter((z) => !z.part);
  // A picture on a plane has no depth anywhere: that is one mistake, however many parts are named.
  const isFlat = (z: AxisSize) => z.axis === "depth" && ratio(z) < 0.05;
  const flats = bad.filter(isFlat);
  const allFlat = flats.length > 0 && flats.length === subject.filter((z) => z.axis === "depth").length;
  // Each size is a whole number of px, so small ones give a rougher factor.
  const grain = Math.max(...bad.map((z) => (2 * z.px) / Math.min(z.value, z.reference)), 0);
  if (bad.length > 1 && !names.some(Boolean) && bad.length === seenAxes.length && Math.max(...bad.map(ratio)) / Math.min(...bad.map(ratio)) < 1.01 + grain) {
    const markers = whole.some((s) => s.marker);
    causes.push({ what: `Everything is ${round2(ratio(bad[0]))} times as large as it should be, in every direction that was measured.`, basis: markers ? "measured" : "possible", because: `The ${bad.map((z) => z.axis).join(", ")} are off by the same factor${markers ? ", while the marked points kept their distance" : ""}.`, ...(markers ? {} : { or: ["All cameras are zoomed by the same factor.", "pixelsPerUnit is not the one these pictures were rendered with."], test: "Mark two fixed points of the scene (not on the model) in one view of both." }), change: { control: "scale", from: round3(ratio(bad[0])), to: 1, unit: "times" } });
  } else {
    const turns = new Map(names.flatMap((n) => { const t = turnOf(n, sizes, seen, zoomOf, unsure); return t ? [[n, t] as const] : []; }));
    const show = (z: AxisSize, v = z.value) => Number(v.toFixed(z.digits));
    const exact = (v: number) => Number(v.toPrecision(6));
    const turned = [...turns].filter(([n, t]) => t.sure && bad.filter((z) => (z.part ?? WHOLE) === n && z.axis !== "height").length === 2);
    for (const [n, t] of turned) {
      const [w, d] = [t.width, t.depth];
      causes.push({
        what: `${n ? `"${n}"` : "The model"} is turned by about ${Math.round(t.angle)} degrees around its upright axis: the width and the depth both look off, and one turn explains both.`, basis: "likely",
        because: `A box of the right size that is turned so far looks ${show(w)} ${w.unit} wide (reference ${show(w, w.reference)}) and ${show(d)} deep (reference ${show(d, d.reference)}).${t.proven ? " The view between the two agrees with the turn and not with other sizes." : ""}`,
        ...(t.proven ? {} : { or: ["The width and the depth are both wrong, by just these amounts."] }), test: t.proven ? "Turn it back and compare again." : "Add a view turned by 45 degrees, reference and current: there a turn looks different from two wrong sizes.",
      });
    }
    const first = flats.reduce<AxisSize | undefined>((m, z) => (!m || z.reference > m.reference ? z : m), undefined);
    for (const z of bad.filter((b) => (!allFlat || !isFlat(b) || b === first) && (b.axis === "height" || !turned.some(([n]) => n === (b.part ?? WHOLE)))).sort((a, b) => Math.abs(Math.log(ratio(b))) - Math.abs(Math.log(ratio(a))))) {
      const flat = isFlat(z);
      const who = z.part ? `The ${z.axis} of "${z.part}"` : `The ${z.axis}`;
      const same = subject.filter((o) => o.part === z.part && o !== z && !wrongSize(o)).map((o) => o.axis);
      const read = seen.filter((s) => s.part === (z.part ?? WHOLE) && z.views.includes(s.view.id) && s.diff.left.length > 0);
      const t = turns.get(z.part ?? WHOLE);
      const covered = !!z.part && seen.some((s) => s.part && s.part !== z.part && z.views.includes(s.view.id) && (Math.abs(s.diff.shift.x) > s.tol || Math.abs(s.diff.shift.y) > s.tol || subject.some((o) => o.part === s.part && !o.fits)));
      const or = [
        ...(read.some((s) => !smallAfterResize(s.diff)) ? ["The form differs as well: see the shape checks."] : read.length ? ["Only a piece of it has another size or place: a small rest stays after resizing."] : []),
        ...(t && z.axis !== "height" && !flat ? [`The model is turned by about ${Math.round(t.angle)} degrees around its upright axis.`] : []),
        ...(covered ? ["Another part covers more or less of it now."] : []),
      ];
      causes.push({
        what: flat ? `${allFlat || !z.part ? "The model" : `"${z.part}"`} is flat: its depth is ${show(z)} ${z.unit}, the reference has ${show(z, z.reference)}.` : `${who} is ${show(z)} ${z.unit}; the reference has ${show(z, z.reference)} (${signed(z.value - z.reference, z.digits)}).`,
        // A right height rules a zoom out, but no turn and no piece that moved.
        basis: !or.length && (same.includes("height") || same.length > 1) ? "measured" : "likely",
        because: `Read ${z.views.map(saySeen).join(" and ")}${same.length ? `. The ${same.join(" and the ")} ${same.length > 1 ? "are" : "is"} right, so zooming the camera or resizing the whole model would break ${same.length > 1 ? "them" : "it"}` : ""}.`,
        ...(or.length ? { or } : {}),
        ...(spec.confirm.length ? { test: `After the change, compare again. The view "${spec.confirm[0]}" was not used here and has to fit too.` } : { test: "After the change, compare a view that was not used here, such as one turned by 45 degrees." }),
        change: { control: `${z.part ? `${z.part}.` : ""}${z.axis}`, from: exact(z.value), to: exact(z.reference), unit: z.unit },
      });
    }
  }
  // Without a scale, the same finding in picture terms.
  if (!sizes.length && !unsure.size) {
    for (const s of whole) {
      const d = s.diff;
      const [w, h] = [d.cur.width / d.ref.width, d.cur.height / d.ref.height];
      if (Math.abs(d.cur.width - d.ref.width) <= s.tol && Math.abs(d.cur.height - d.ref.height) <= s.tol) continue;
      if (d.left.length && d.fit.kind !== "stretched") continue;
      const even = Math.abs(w / h - 1) < 0.02;
      causes.push({ what: even ? `The subject is ${round2(w)} times as large ${saySeen(s.view.id)}.` : `The subject is ${round2(w)} times as wide and ${round2(h)} times as high ${saySeen(s.view.id)}.`, basis: "possible", because: "Measured in the picture. Without the scale of the view it says nothing about the model's own size.", or: even ? [...(s.ref.width !== s.cur.width ? ["The two pictures were rendered at different sizes."] : []), "The camera is closer or zoomed.", "The model is larger."] : ["One side of the model has the wrong size.", "It is turned, or seen from another angle."], test: "Give yaw, projection and pixelsPerUnit of this view, or mark two fixed points of the scene." });
    }
  }
  // Single places: the largest piece of each view. The same piece seen from two sides is told once.
  const pieces = seen.filter((s) => s.diff.left.length && !smallAfterResize(s.diff) && !(names.length > 1 && !s.part) && !flats.some((z) => (z.part ?? WHOLE) === s.part && z.views.includes(s.view.id))).sort((a, b) => b.diff.left[0].area / b.diff.ref.area - a.diff.left[0].area / a.diff.ref.area);
  const told: { s: Seen; also: string[] }[] = [];
  for (const s of pieces) {
    const [t, e] = [s.diff.left[0], s.diff.ref];
    const twin = told.find((o) => {
      const [q, f] = [o.s.diff.left[0], o.s.diff.ref];
      const near = (x: number, y: number) => Math.abs(x - y) < 0.05;
      return o.s.part === s.part && o.s.view.id !== s.view.id && q.kind === t.kind && o.s.axes.y === "height" && s.axes.y === "height" && near((q.y - f.y) / f.height, (t.y - e.y) / e.height) && near(q.height / f.height, t.height / e.height);
    });
    if (!twin) told.push({ s, also: [] });
    else {
      // The view that shows on which side it is says more.
      const sided = (x: Seen) => /left|right/.test(whereIn(x.diff.ref, x.diff.left[0]));
      twin.also.push(sided(s) && !sided(twin.s) ? twin.s.view.id : s.view.id);
      if (sided(s) && !sided(twin.s)) twin.s = s;
    }
  }
  for (const { s, also } of told.slice(0, 3)) {
    const top = s.diff.left[0];
    // A hole and a piece of the same size are most likely one piece that moved. Told apart, one would be added twice.
    const alike = (a: number, b: number) => Math.abs(a - b) <= 0.2 * Math.max(a, b);
    const other = s.diff.left.find((r) => r.kind !== top.kind && alike(r.width, top.width) && alike(r.height, top.height) && alike(r.area, top.area));
    if (other) {
      const [gone, there] = top.kind === "missing" ? [top, other] : [other, top];
      const of = s.part ? ` of "${s.part}"` : "";
      causes.push({ what: `A piece${of} seems to sit elsewhere, ${saySeen(s.view.id)}: missing ${whereIn(s.diff.ref, gone)}, and one of the same size sticks out ${whereIn(s.diff.ref, there)} (${top.width} x ${top.height} px).`, basis: "possible", because: `The two have the same size and the rest of the outline fits.${also.length ? ` It is also seen ${also.map(saySeen).join(" and ")}.` : ""}`, or: ["One piece is missing and another one is new.", "The pose is different."], test: "Look at the overlay of this view." });
      continue;
    }
    causes.push({ what: `${top.kind === "missing" ? "Something is missing" : "Something sticks out or fills a gap"} ${whereIn(s.diff.ref, top)}${s.part ? ` of "${s.part}"` : ""}, ${saySeen(s.view.id)} (${top.width} x ${top.height} px).`, basis: "possible", because: `The rest of the outline fits there.${also.length ? ` It is also seen ${also.map(saySeen).join(" and ")}.` : ""}`, or: ["A part has another size or place.", "The pose is different."], test: "Look at the overlay of this view." });
  }
  // A part, or the whole, in the wrong place.
  for (const s of seen) {
    const far = Math.max(Math.abs(s.diff.shift.x), Math.abs(s.diff.shift.y));
    if (!s.shared || far <= s.tol || zoomOf.has(s.view.id) || s.diff.fit.kind === "mirrored" || (names.length > 1 && !s.part)) continue;
    const u = s.refPpu && s.view.projection === "orthographic" ? `${round3(far / s.refPpu)} ${spec.unit}` : `${far} px`;
    const dir = Math.abs(s.diff.shift.x) >= Math.abs(s.diff.shift.y) ? (s.diff.shift.x > 0 ? "right" : "left") : s.diff.shift.y > 0 ? "down" : "up";
    causes.push({ what: `${s.part ? `"${s.part}"` : "The subject"} sits ${u} too far ${dir} ${saySeen(s.view.id)}.`, basis: "possible", because: "Both of its edges moved the same way.", or: s.part ? ["The part it hangs on moved."] : ["The camera was moved sideways."], ...(s.part ? {} : { test: "Mark a fixed point of the scene in both pictures." }) });
  }
  return { causes, sizes, zooms };
}

interface Turn {
  angle: number;
  width: AxisSize;
  depth: AxisSize;
  /** Close enough to be told before two wrong sizes. */
  sure: boolean;
  /** A view between the front and the side agrees with it, and not with other sizes. */
  proven: boolean;
}

/** Seen from the front and from the side, a turned box looks like one with another width and depth. */
function turnOf(part: string, sizes: AxisSize[], seen: Seen[], zoomOf: Map<string, number>, unsure: Set<string>): Turn | undefined {
  const of = (axis: Axis) => sizes.find((z) => (z.part ?? WHOLE) === part && z.axis === axis);
  const [w, d, h] = [of("width"), of("depth"), of("height")];
  if (!w || !d || (w.fits && d.fits) || (h && !h.fits)) return undefined;
  let best = { angle: 0, miss: Infinity };
  for (let angle = 0.5; angle <= 90; angle += 0.5) {
    const [x, y] = [boxProjection(w.reference, d.reference, angle, 1), boxProjection(w.reference, d.reference, angle + 90, 1)];
    if (x === undefined || y === undefined) return undefined;
    // How many times what may be off here: the pictures' own step, and a little for forms that are no box.
    const miss = Math.max(Math.abs(x - w.value) / (w.slack + 0.01 * w.reference), Math.abs(y - d.value) / (d.slack + 0.01 * d.reference));
    if (miss < best.miss) best = { angle, miss };
  }
  if (best.miss > 2) return undefined;
  let proven = false;
  for (const s of seen) {
    if (s.part !== part || s.view.yaw === undefined || s.axes.x || s.axes.y !== "height" || !s.refPpu || !s.curPpu || s.cut.ref || s.cut.cur || unsure.has(s.view.id)) continue;
    const look = (a: number, b: number, yaw: number) => boxProjection(a, b, yaw, s.refPpu as number) ?? NaN;
    const form = s.diff.ref.width / look(w.reference, d.reference, s.view.yaw);
    const now = s.diff.cur.width / (zoomOf.get(s.view.id) ?? 1);
    const bySize = Math.abs(form * look(w.value, d.value, s.view.yaw) - now);
    const byTurn = Math.min(...[1, -1].map((k) => Math.abs(form * look(w.reference, d.reference, (s.view.yaw as number) + k * best.angle) - now)));
    if (byTurn > 3 * s.tol && bySize <= 3 * s.tol) return undefined;
    if (bySize > 3 * s.tol && byTurn <= 3 * s.tol) proven = true;
  }
  return { angle: best.angle, width: w, depth: d, sure: proven || best.miss <= 1, proven };
}

/** How wide the subject is at each height, reference and now. */
async function profilePicture(s: Seen): Promise<Buffer> {
  const rows = (m: Mask, e: Rect) => Array.from({ length: e.height }, (_, k) => {
    let n = 0;
    for (let x = 0, i = (e.y + k) * m.width; x < m.width; x++, i++) n += m.bits[i];
    return n;
  });
  const [a, b] = [rows(s.ref, s.diff.ref), rows(s.onGrid, s.diff.cur)];
  const [W, H, T] = [620, 420, 62];
  const most = Math.max(...a, ...b, 1);
  const line = (list: number[], color: readonly number[], dash: string) => `<polyline fill="none" stroke="rgb(${color.join(",")})" stroke-width="3" stroke-dasharray="${dash}" points="${list.map((v, i) => `${(60 + (v / most) * (W - 90)).toFixed(1)},${(T + (i / Math.max(1, list.length - 1)) * (H - T - 24)).toFixed(1)}`).join(" ")}"/>`;
  return svgPicture(W, H, `${svgText(10, 20, `${cap(s.view.id)}: px covered at each height, top to bottom`, { bold: true })}${svgText(10, 44, "reference (solid)", { color: `rgb(${TINT.missing.join(",")})` })}${svgText(150, 44, "now (dashed)", { color: `rgb(${TINT.extra.join(",")})` })}${svgText(10, T + 10, "top")}${svgText(10, H - 18, "bottom")}${line(a, TINT.missing, "")}${line(b, TINT.extra, "8 5")}`);
}
