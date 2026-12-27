// The scene inspector: how a subject sits in the frame, for renders and camera sequences.
//
// Everything is a share of the active picture (without letterbox bars). It says that the subject moved
// in the frame. Whether the camera, the crop or the subject moved cannot be seen from this.
import { z } from "zod";
import type { Rect } from "../types.js";
import { rectSchema } from "./page.js";
import { bottom, contains, right, round2, summarizeChecks, type Check, type Verdict } from "./verdict.js";

const point = z.object({ x: z.number(), y: z.number() }).strict();
const frame = z
  .object({
    t: z.number().finite().optional(),
    width: z.number().positive(),
    height: z.number().positive(),
    /** The picture without letterbox bars. Default: the whole image. */
    active: rectSchema.optional(),
    subject: rectSchema.optional(),
    /** Named points marked by hand (eyes, a door). */
    anchors: z.record(z.string().regex(/^[\w-]{1,40}$/), point).default({}),
    /** Height of the horizon, px. */
    horizon: z.number().optional(),
  })
  .strict();
export type SceneFrame = z.infer<typeof frame>;

export const sceneSchema = z
  .object({
    version: z.literal(1),
    reference: z.union([frame, z.array(frame).min(1).max(2000)]),
    current: z.union([frame, z.array(frame).min(1).max(2000)]),
    /** Allowed difference in percentage points of the picture's width (height for vertical measures). */
    tolerance: z.number().min(0).max(50).default(2),
  })
  .strict();
export type SceneSpec = z.infer<typeof sceneSchema>;

export interface Framing {
  aspect: number;
  /** All in percent of the active picture. */
  subjectWidth?: number;
  centerX?: number;
  centerY?: number;
  /** Space above the subject. */
  headroom?: number;
  horizon?: number;
  cut?: boolean;
  distances: Record<string, number>;
}

export function framing(f: SceneFrame): Framing {
  const a: Rect = f.active ?? { x: 0, y: 0, width: f.width, height: f.height };
  const px = (x: number) => ((x - a.x) / a.width) * 100;
  const py = (y: number) => ((y - a.y) / a.height) * 100;
  const names = Object.keys(f.anchors).sort();
  const distances: Record<string, number> = {};
  for (const [i, n] of names.entries()) {
    for (const m of names.slice(i + 1)) distances[`${n} to ${m}`] = (Math.hypot(f.anchors[n].x - f.anchors[m].x, f.anchors[n].y - f.anchors[m].y) / a.width) * 100;
  }
  const s = f.subject;
  return {
    aspect: a.width / a.height,
    ...(s ? { subjectWidth: (s.width / a.width) * 100, centerX: px((s.x + right(s)) / 2), centerY: py((s.y + bottom(s)) / 2), headroom: py(s.y), cut: !contains(a, s, 1) } : {}),
    ...(f.horizon !== undefined ? { horizon: py(f.horizon) } : {}),
    distances,
  };
}

const WORDS = { subjectWidth: "The subject's width", centerX: "The subject's place from the left", centerY: "The subject's place from the top", headroom: "The space above the subject", horizon: "The horizon" } as const;

function compare(ref: SceneFrame, cur: SceneFrame, tolerance: number, tag: string): Check[] {
  const [a, b] = [framing(ref), framing(cur)];
  const at = tag ? `${tag}: ` : "";
  const id = (s: string) => (tag ? `${s}@${cur.t}` : s);
  if (Math.abs(a.aspect / b.aspect - 1) > 0.01) return [{ id: id("aspect"), verdict: "unknown", detail: `${at}The pictures have different shapes (${round2(a.aspect)} and ${round2(b.aspect)} wide to high), so shares of the frame do not compare. Mark the active picture without its bars.` }];
  const out: Check[] = [];
  for (const k of Object.keys(WORDS) as (keyof typeof WORDS)[]) {
    if (a[k] === undefined) continue;
    const v = b[k];
    if (v === undefined) out.push({ id: id(k), verdict: "unknown", detail: `${at}${WORDS[k]} is not marked in the current frame.` });
    else {
      const d = v - (a[k] as number);
      out.push({ id: id(k), verdict: Math.abs(d) <= tolerance + 1e-9 ? "pass" : "fail", detail: `${at}${WORDS[k]} is ${round2(v)}%, reference ${round2(a[k] as number)}% (${d >= 0 ? "+" : ""}${round2(d)} points, ${tolerance} allowed).` });
    }
  }
  for (const [name, want] of Object.entries(a.distances)) {
    const is = b.distances[name];
    out.push(is === undefined ? { id: id(name), verdict: "unknown", detail: `${at}The points ${name} are not both marked.` } : { id: id(name), verdict: Math.abs(is - want) <= tolerance + 1e-9 ? "pass" : "fail", detail: `${at}From ${name}: ${round2(is)}% of the width, reference ${round2(want)}%.` });
  }
  if (b.cut && !a.cut) out.push({ id: id("cut"), verdict: "fail", detail: `${at}Part of the subject lies outside the picture.` });
  return out.length ? out : [{ id: id("nothing"), verdict: "unknown", detail: `${at}Nothing is marked in the reference frame.` }];
}

export interface SceneResult {
  verdict: Verdict;
  checks: Check[];
  /** The frame that is furthest off, for a sequence. */
  worst?: string;
  notes: string[];
}

export function inspectScene(spec: SceneSpec): SceneResult {
  const ref = Array.isArray(spec.reference) ? spec.reference : [spec.reference];
  const cur = Array.isArray(spec.current) ? spec.current : [spec.current];
  const notes = ["This is about the picture only. It cannot say whether the camera, the crop or the subject moved."];
  if (ref.length === 1 && cur.length === 1) {
    const checks = compare(ref[0], cur[0], spec.tolerance, "");
    return { verdict: summarizeChecks(checks).verdict, checks, notes };
  }
  const all: Check[] = [];
  for (const c of cur) {
    // Every frame is checked: a sequence with a good first and last frame can still drift in between.
    const r = ref.length === 1 ? ref[0] : c.t === undefined ? undefined : ref.find((x) => x.t !== undefined && Math.abs(x.t - (c.t as number)) <= 1);
    if (!r || c.t === undefined) all.push({ id: `frame@${c.t ?? "?"}`, verdict: "unknown", detail: `There is no reference frame at ${c.t ?? "an unknown time"}${c.t === undefined ? "" : " ms"}.` });
    else all.push(...compare(r, c, spec.tolerance, `${c.t} ms`));
  }
  // A frame the reference has and this sequence does not was never seen.
  const missing = ref.length === 1 ? [] : ref.filter((r) => !cur.some((c) => c.t !== undefined && r.t !== undefined && Math.abs(c.t - r.t) <= 1));
  if (missing.length) all.push({ id: "missing-frames", verdict: "unknown", detail: `${missing.length} of ${ref.length} reference frames have no current frame (first at ${missing[0].t ?? "an unknown time"} ms).` });
  const failed = all.filter((c) => c.verdict === "fail");
  const open = all.filter((c) => c.verdict === "unknown");
  const size = (c: Check) => Math.abs(Number(/\(([+-][\d.]+) points/.exec(c.detail)?.[1] ?? 0));
  const worst = [...failed].sort((a, b) => size(b) - size(a))[0];
  const passed = all.length - failed.length - open.length;
  // The frames that are fine are counted, not listed.
  return {
    verdict: summarizeChecks(all).verdict,
    checks: [...failed.slice(0, 500), ...open.slice(0, 200), ...(passed ? [{ id: "frames", verdict: "pass" as const, detail: `${passed} other measures over ${cur.length} frames fit.` }] : [])],
    ...(worst ? { worst: worst.detail } : {}),
    notes,
  };
}
