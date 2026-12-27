// The motion inspector: when and how something moves, from timestamped frames or a list of boxes.
//
// Both clips are compared on the clock of their trigger. A delay is never lined up away, and a gap in
// what was seen stays a gap: nothing is drawn or claimed across it.
import sharp from "sharp";
import { z } from "zod";
import { InputError } from "../capture.js";
import { loadInput } from "../inspect.js";
import type { RawImage } from "../compare.js";
import type { Rect } from "../types.js";
import { saveEvidence, sideBySide } from "./evidence.js";
import { rectSchema, type CheckContext } from "./page.js";
import { colorDistance, paintRegions, type PaintRegion } from "./paint.js";
import { area, iou, round2, summarizeChecks, unionOf, type Check, type Verdict } from "./verdict.js";

const time = z.number().finite();
const rising = (list: readonly { t: number }[]) => list.every((p, i) => i === 0 || p.t > list[i - 1].t);
const track = z.object({ points: z.array(z.object({ t: time, box: rectSchema.nullable() }).strict()).min(2).max(2000).refine(rising, "times must strictly increase") }).strict();
const clip = z
  .object({
    frames: z.array(z.object({ t: time, image: z.string().min(1) }).strict()).min(2).max(600).refine(rising, "times must strictly increase"),
    /** The box to follow, in the first frame. */
    start: rectSchema,
    scale: z.number().min(1).max(8).default(1),
  })
  .strict();
const PROPS = ["width", "height", "centerX", "centerY"] as const;
type Prop = (typeof PROPS)[number];

export const motionSchema = z
  .object({
    version: z.literal(1),
    /** What happens at t = 0 in both clips (a click). Without it, delays cannot be judged. */
    trigger: z.string().min(1).max(120).optional(),
    reference: z.union([track, clip]),
    current: z.union([track, clip]),
    properties: z.array(z.enum(PROPS)).min(1).default(["width", "height", "centerX", "centerY"]),
    /** Differences up to this many px are noise. */
    tolerance: z.number().positive().max(200).default(2),
    /** Longest gap between two samples that may be bridged, ms. */
    maxGapMs: z.number().positive().max(2000).default(120),
    /** It has to stay at its final value this long to count as settled, ms. */
    dwellMs: z.number().positive().max(5000).default(80),
  })
  .strict();
export type MotionSpec = z.infer<typeof motionSchema>;

export interface MotionPoint {
  t: number;
  value: number | null;
}

/** The value at `t` between two neighbouring samples. Null outside them, across a lost sample or a long gap. */
export function sampleBetween(a: MotionPoint, b: MotionPoint, t: number, maxGap: number): number | null {
  if (![a.t, b.t, t, maxGap].every(Number.isFinite) || maxGap <= 0 || b.t <= a.t || t < a.t || t > b.t) return null;
  if (t === a.t) return Number.isFinite(a.value) ? a.value : null;
  if (t === b.t) return Number.isFinite(b.value) ? b.value : null;
  if (a.value === null || b.value === null || !Number.isFinite(a.value) || !Number.isFinite(b.value) || b.t - a.t > maxGap) return null;
  return a.value + (b.value - a.value) * ((t - a.t) / (b.t - a.t));
}

export function valueAt(curve: readonly MotionPoint[], t: number, maxGap: number): number | null {
  for (let i = 0; i + 1 < curve.length; i++) if (t >= curve[i].t && t <= curve[i + 1].t) return sampleBetween(curve[i], curve[i + 1], t, maxGap);
  return null;
}

export interface Shape {
  /** It starts to change somewhere in this time span. Undefined: it never changes. */
  onset?: [number, number];
  start: number;
  final: number;
  /** The value furthest from the start, and when it was sampled. */
  peak: { value: number; t: number };
  /** How far it goes past its final value. */
  overshoot: number;
  /** From when it stays at its final value. Undefined: the clip ends before that is certain. */
  settledAt?: number;
}

/** Key moments of one curve, as far as its samples show them. */
export function shapeOf(curve: readonly MotionPoint[], noise: number, dwell: number): Shape | undefined {
  const seen = curve.filter((p): p is { t: number; value: number } => p.value !== null);
  if (seen.length < 2) return undefined;
  const start = seen[0].value;
  const final = seen[seen.length - 1].value;
  const first = seen.findIndex((p) => Math.abs(p.value - start) > noise);
  const dir = Math.sign(final - start) || Math.sign((seen[first]?.value ?? start) - start);
  const peak = seen.reduce((a, b) => (dir * (b.value - a.value) > 0 ? b : a));
  let k = seen.length - 1;
  while (k > 0 && Math.abs(seen[k - 1].value - final) <= noise) k--;
  const held = seen[seen.length - 1].t - seen[k].t;
  return {
    ...(first > 0 ? { onset: [seen[first - 1].t, seen[first].t] as [number, number] } : {}),
    start,
    final,
    peak,
    overshoot: Math.max(0, dir * (peak.value - final)),
    ...(held >= dwell ? { settledAt: seen[k].t } : {}),
  };
}

export interface CurveDifference {
  value: number;
  t: number;
  reference: number;
  current: number;
}

/** The largest difference at any time both curves were seen. */
export function largestDifference(a: readonly MotionPoint[], b: readonly MotionPoint[], maxGap: number): { worst?: CurveDifference; coverage: number; unseen: boolean } {
  const times = [...new Set([...a, ...b].map((p) => p.t))].sort((x, y) => x - y);
  let worst: CurveDifference | undefined;
  let both = 0;
  // Between its first and last sighting, a moment either curve cannot speak for was never compared.
  const spans = [a, b].map((c) => c.filter((p) => p.value !== null).map((p) => p.t));
  const from = Math.max(...spans.map((s) => Math.min(...s)));
  const to = Math.min(...spans.map((s) => Math.max(...s)));
  let unseen = false;
  for (const t of times) {
    const [x, y] = [valueAt(a, t, maxGap), valueAt(b, t, maxGap)];
    if (x === null || y === null) {
      if (t >= from && t <= to) unseen = true;
      continue;
    }
    both++;
    if (!worst || Math.abs(x - y) > Math.abs(worst.value)) worst = { value: y - x, t, reference: x, current: y };
  }
  return { worst, coverage: times.length ? both / times.length : 0, unseen };
}

interface Track {
  points: { t: number; box: Rect | null }[];
  lost: { t: number; why: string }[];
}

/**
 * Follow a filled box from frame to frame: in each frame, the area of its colour near its last place.
 * Two areas that fit about as well, or a jump, mark the frame as lost. It never moves on to a look-alike.
 */
export function followBox(frames: readonly { t: number; image: RawImage }[], start: Rect): Track {
  const lost: Track["lost"] = [];
  const regionsAt = (img: RawImage) => paintRegions(img, { minSide: 3, max: 1500 }).regions;
  const first = regionsAt(frames[0].image)
    .filter((r) => iou(r.box, start) > 0.4)
    .sort((a, b) => iou(b.box, start) - iou(a.box, start))[0];
  if (!first) throw new InputError("The start box does not lie on a filled shape in the first frame. Mark its edges, or give the boxes as a list of points.");
  const points: Track["points"] = [{ t: frames[0].t, box: first.box }];
  let last = first.box;
  let twins = false;
  const alike = (img: RawImage, size: Rect) => regionsAt(img).filter((q) => colorDistance(q.color, first.color) <= 18 && Math.abs(Math.log(area(q.box) / area(size))) < 0.4);
  let others = alike(frames[0].image, last).filter((q) => iou(q.box, last) < 0.5).map((q) => q.box);
  for (const f of frames.slice(1)) {
    // A fast slide covers more than its own size between two frames.
    const reach = Math.max(60, 2 * last.width, 2 * last.height);
    const near = (r: PaintRegion) => Math.abs(r.box.x + r.box.width / 2 - last.x - last.width / 2) <= reach && Math.abs(r.box.y + r.box.height / 2 - last.y - last.height / 2) <= reach;
    const cost = (r: PaintRegion) => Math.abs(Math.log(area(r.box) / area(last))) + Math.hypot(r.box.x + r.box.width / 2 - last.x - last.width / 2, r.box.y + r.box.height / 2 - last.y - last.height / 2) / reach;
    const fits = regionsAt(f.image).filter((r) => colorDistance(r.color, first.color) <= 18 && near(r) && cost(r) < 1.6).sort((a, b) => cost(a) - cost(b));
    // Parts of one shape cut by something in front of it are not the shape.
    const twin = !!fits[1] && cost(fits[1]) - cost(fits[0]) < 0.35;
    // After two look-alikes met, one of the old size alone in the frame is needed to go on.
    const sure = () => Math.abs(Math.log(area(fits[0].box) / area(last))) < 0.15 && alike(f.image, last).length === 1;
    // One that stood where the new shape is now, and is no longer there by itself: they have merged.
    const merged = !!fits[0] && Math.abs(Math.log(area(fits[0].box) / area(last))) > 0.15 && others.some((o) => iou(o, fits[0].box) > 0.1);
    if (merged || (twin && others.length > 0 && fits.slice(0, 2).every((q) => Math.abs(Math.log(area(q.box) / area(last))) < 0.4))) twins = true;
    const why = !fits.length ? "not found near its last place" : twin ? "two shapes fit" : twins && !sure() ? "it met a look-alike, so which one it is now is not certain" : fits[0].fill < 0.6 && first.fill > 0.8 ? "partly covered" : undefined;
    if (why) {
      lost.push({ t: f.t, why });
      points.push({ t: f.t, box: null });
      continue;
    }
    twins = false;
    last = fits[0].box;
    others = alike(f.image, last).filter((q) => iou(q.box, last) < 0.5).map((q) => q.box);
    points.push({ t: f.t, box: last });
  }
  return { points, lost };
}

const read = (b: Rect | null, p: Prop): number | null => (!b ? null : p === "width" ? b.width : p === "height" ? b.height : p === "centerX" ? b.x + b.width / 2 : b.y + b.height / 2);
const WORD: Record<Prop, string> = { width: "width", height: "height", centerX: "side-to-side place", centerY: "up-and-down place" };

/** Most pixels held at once, over all frames of a clip. */
const MAX_CLIP_PIXELS = 400_000_000;

async function load(ctx: CheckContext, c: MotionSpec["reference"], what: string): Promise<Track & { images: { t: number; image: RawImage }[] }> {
  if ("points" in c) return { points: c.points, lost: [], images: [] };
  const images: { t: number; image: RawImage }[] = [];
  let pixels = 0;
  for (const f of c.frames) {
    const image = await loadInput(`${what} frame`, ctx.readPath(f.image), c.scale);
    pixels += image.width * image.height;
    if (pixels > MAX_CLIP_PIXELS) throw new InputError(`The ${what.toLowerCase()} clip is too large. Crop the frames to the moving part, or give fewer.`);
    if (images[0] && (image.width !== images[0].image.width || image.height !== images[0].image.height)) throw new InputError(`${f.image} has another size than the first frame.`);
    images.push({ t: f.t, image });
  }
  return { ...followBox(images, c.start), images };
}

export interface MotionResult {
  verdict: Verdict;
  checks: Check[];
  curves: { property: Prop; reference?: Shape; current?: Shape; worst?: CurveDifference; coverage: number }[];
  evidence: string[];
  notes: string[];
}

export async function inspectMotion(ctx: CheckContext, spec: MotionSpec): Promise<MotionResult> {
  const ref = await load(ctx, spec.reference, "Reference");
  const cur = await load(ctx, spec.current, "Current");
  const checks: Check[] = [];
  const curves: MotionResult["curves"] = [];
  const notes: string[] = [];
  const tol = spec.tolerance;
  for (const p of spec.properties) {
    const a = ref.points.map((x) => ({ t: x.t, value: read(x.box, p) }));
    const b = cur.points.map((x) => ({ t: x.t, value: read(x.box, p) }));
    const [sa, sb] = [shapeOf(a, tol, spec.dwellMs), shapeOf(b, tol, spec.dwellMs)];
    const { worst, coverage, unseen } = largestDifference(a, b, spec.maxGapMs);
    curves.push({ property: p, reference: sa, current: sb, worst, coverage: round2(coverage) });
    const put = (id: string, verdict: Verdict, detail: string) => checks.push({ id: `${p}-${id}`, verdict, detail });
    if (!sa || !sb || !worst) {
      put("curve", "unknown", `The ${WORD[p]} could not be followed in both clips.`);
      continue;
    }
    // What was not seen in one clip cannot fit: moments that were lost, or an end the other clip never shows.
    const gaps = [a, b].some((c) => c.some((x) => x.value === null));
    const end = (c: readonly MotionPoint[]) => Math.max(...c.filter((x) => x.value !== null).map((x) => x.t));
    const sameEnd = Math.abs(end(a) - end(b)) <= spec.maxGapMs || (sa.settledAt !== undefined && sb.settledAt !== undefined);
    const whole = !gaps && sameEnd;
    // Something that does not move in either clip has no curve to judge.
    if (!sa.onset && !sb.onset && Math.abs(worst.value) <= tol) {
      if (!whole) put("still", "unknown", `The ${WORD[p]} does not change where it was seen, but not every moment was seen in both clips.`);
      continue;
    }
    const ms = (o?: [number, number]) => (o ? `between ${round2(o[0])} and ${round2(o[1])} ms` : "never");
    if (!spec.trigger) put("start", "unknown", `The ${WORD[p]} starts to change ${ms(sb.onset)} (reference ${ms(sa.onset)}). Without a shared trigger this is not a delay.`);
    else {
      const late = !!sa.onset && !!sb.onset && sb.onset[0] >= sa.onset[1];
      const early = !!sa.onset && !!sb.onset && sa.onset[0] >= sb.onset[1];
      put("start", !sa.onset !== !sb.onset || late || early ? "fail" : "pass", `After ${spec.trigger}, the ${WORD[p]} starts to change ${ms(sb.onset)}; in the reference ${ms(sa.onset)}.`);
    }
    put("overshoot", !whole ? "unknown" : Math.abs(sa.overshoot - sb.overshoot) <= tol ? "pass" : "fail", `The ${WORD[p]} goes ${round2(sb.overshoot)} px past its final value; in the reference ${round2(sa.overshoot)} px (highest sample ${round2(sa.peak.value)} at ${round2(sa.peak.t)} ms).`);
    const lastSeen = [a, b].every((c) => c[c.length - 1].value !== null);
    put("final", !sameEnd || !lastSeen ? "unknown" : Math.abs(sa.final - sb.final) <= tol ? "pass" : "fail", `The ${WORD[p]} ${sameEnd && lastSeen ? "ends" : "was last seen"} at ${round2(sb.final)} px (${round2(end(b))} ms); in the reference at ${round2(sa.final)} px (${round2(end(a))} ms).`);
    put("path", Math.abs(worst.value) > tol ? "fail" : whole && !unseen ? "pass" : "unknown", `${unseen ? `Some moments were not compared (the shape was not seen there, or the samples are more than ${spec.maxGapMs} ms apart). ` : ""}The largest sampled difference in ${WORD[p]} is ${round2(Math.abs(worst.value))} px at ${round2(worst.t)} ms (${round2(worst.current)}, reference ${round2(worst.reference)}).`);
    if (sa.settledAt === undefined || sb.settledAt === undefined) checks.push({ id: `${p}-settled`, verdict: "unknown", optional: true, detail: `A clip ends less than ${spec.dwellMs} ms after the last change, so when the ${WORD[p]} settles is not known.` });
  }
  for (const [name, t] of [["reference", ref], ["current", cur]] as const) {
    if (t.lost.length) notes.push(`In ${t.lost.length} of ${t.points.length} ${name} frames the shape was lost (first at ${t.lost[0].t} ms: ${t.lost[0].why}). Nothing is claimed about those moments.`);
  }
  if (!checks.length) checks.push({ id: "still", verdict: "pass", detail: "Nothing moves in either clip." });
  const main = [...curves].filter((c) => c.worst).sort((a, b) => Math.abs(b.worst!.value) - Math.abs(a.worst!.value))[0];
  const evidence: string[] = [];
  if (main?.worst) {
    const a = ref.points.map((x) => ({ t: x.t, value: read(x.box, main.property) }));
    const b = cur.points.map((x) => ({ t: x.t, value: read(x.box, main.property) }));
    evidence.push(await saveEvidence(ctx.outDir, "motion-curve", await sharp(chart(a, b, WORD[main.property], main.worst.t)).png().toBuffer()));
    if (ref.images.length && cur.images.length) {
      const pick = (list: typeof ref.images, t: number) => [...list].sort((x, y) => Math.abs(x.t - t) - Math.abs(y.t - t))[0];
      const boxes = [...ref.points, ...cur.points].flatMap((x) => (x.box ? [x.box] : []));
      const times = [cur.images[0].t, main.worst.t, cur.images[cur.images.length - 1].t];
      const panels = times.flatMap((t) => [{ label: `Reference ${pick(ref.images, t).t} ms`, image: pick(ref.images, t).image }, { label: `Now ${pick(cur.images, t).t} ms`, image: pick(cur.images, t).image }]);
      evidence.push(await saveEvidence(ctx.outDir, "motion-frames", await sideBySide(panels, unionOf(boxes))));
    }
  }
  return { verdict: summarizeChecks(checks).verdict, checks, curves, evidence, notes };
}

/** Both curves over time. A gap in the samples is a gap in the line. */
function chart(a: readonly MotionPoint[], b: readonly MotionPoint[], label: string, worst: number): Buffer {
  const [W, H, L, T] = [900, 420, 60, 40];
  const all = [...a, ...b];
  const t0 = Math.min(...all.map((p) => p.t));
  const t1 = Math.max(...all.map((p) => p.t));
  const vals = all.flatMap((p) => (p.value === null ? [] : [p.value]));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const x = (t: number) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - 20);
  const y = (v: number) => H - 40 - ((v - lo) / (hi - lo || 1)) * (H - T - 50);
  const line = (pts: readonly MotionPoint[], color: string, dash: string) => {
    let d = "";
    let pen = false;
    for (const p of pts) {
      if (p.value === null) pen = false;
      else {
        d += `${pen ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.value).toFixed(1)}`;
        pen = true;
      }
    }
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="${dash}"/>${pts.map((p) => (p.value === null ? "" : `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="4" fill="${color}"/>`)).join("")}`;
  };
  const text = (px: number, py: number, s: string, c = "#111827") => `<text x="${px}" y="${py}" font-family="sans-serif" font-size="13" fill="${c}">${s}</text>`;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#fff"/>` +
      `<line x1="${x(worst)}" x2="${x(worst)}" y1="${T}" y2="${H - 40}" stroke="#9ca3af" stroke-dasharray="4 4"/>${text(x(worst) + 4, T + 12, `largest difference, ${round2(worst)} ms`, "#4b5563")}` +
      line(a, "#16a34a", "") + line(b, "#e11d48", "8 5") +
      `${text(L, 22, `${label}, px`)}${text(L + 220, 22, "reference (solid)", "#16a34a")}${text(L + 360, 22, "now (dashed)", "#e11d48")}` +
      `${text(8, y(hi) + 4, String(round2(hi)))}${text(8, y(lo) + 4, String(round2(lo)))}${text(L, H - 14, `${round2(t0)} ms`)}${text(W - 90, H - 14, `${round2(t1)} ms`)}</svg>`,
  );
}
