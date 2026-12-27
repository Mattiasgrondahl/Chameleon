// What every check answers with, and the one place screenshot pixels become page or game units.
import type { Rect } from "../types.js";

/** "unknown": it could not be observed. A missing observation never counts as a pass. */
export type Verdict = "pass" | "fail" | "unknown" | "skipped";

/** One checked rule, with what was seen. */
export interface Check {
  id: string;
  verdict: Verdict;
  /** One plain sentence with the measured values. */
  detail: string;
  /** An optional check may be skipped without holding back the result. */
  optional?: boolean;
}

/** The result of required checks: one failure fails, anything not observed leaves it unknown. */
export function combineRequired(checks: readonly Verdict[]): Verdict {
  if (checks.includes("fail")) return "fail";
  if (!checks.length || checks.some((v) => v !== "pass")) return "unknown";
  return "pass";
}

/** The overall verdict of a list of checks. Failures and unknowns are both counted, so neither hides the other. */
export function summarizeChecks(checks: readonly Check[]): { verdict: Verdict; failed: number; unknown: number; passed: number } {
  const required = checks.filter((c) => !c.optional || c.verdict === "fail");
  return {
    verdict: combineRequired(required.map((c) => c.verdict)),
    failed: checks.filter((c) => c.verdict === "fail").length,
    unknown: checks.filter((c) => c.verdict === "unknown" || (c.verdict === "skipped" && !c.optional)).length,
    passed: checks.filter((c) => c.verdict === "pass").length,
  };
}

/** Uniform scale and translation between a raster and logical units. The origin is the raster position of logical (0, 0). */
export interface Mapping {
  originX: number;
  originY: number;
  pixelsPerUnit: number;
}

export const IDENTITY: Mapping = { originX: 0, originY: 0, pixelsPerUnit: 1 };

function assertMapping(m: Mapping): void {
  if (![m.originX, m.originY, m.pixelsPerUnit].every(Number.isFinite) || m.pixelsPerUnit <= 0) throw new RangeError("Invalid origin or scale.");
}

function assertBox(b: Rect): void {
  if (![b.x, b.y, b.width, b.height].every(Number.isFinite) || b.width <= 0 || b.height <= 0) throw new RangeError("Invalid box.");
}

/** A raster box in logical units. Fractions are kept. */
export function toLogical(b: Rect, m: Mapping): Rect {
  assertBox(b);
  assertMapping(m);
  const s = m.pixelsPerUnit;
  return { x: (b.x - m.originX) / s, y: (b.y - m.originY) / s, width: b.width / s, height: b.height / s };
}

/** A logical box in raster pixels. Fractions are kept: round once, at the crop (rasterCrop). */
export function toRaster(b: Rect, m: Mapping): Rect {
  assertBox(b);
  assertMapping(m);
  const s = m.pixelsPerUnit;
  return { x: b.x * s + m.originX, y: b.y * s + m.originY, width: b.width * s, height: b.height * s };
}

/** The whole pixels a box touches, clipped to the image. Undefined when it lies outside. */
export function rasterCrop(b: Rect, image: { width: number; height: number }): Rect | undefined {
  // A fraction that is only floating-point noise must not add a pixel.
  const eps = 1e-6;
  const x = Math.max(0, Math.floor(b.x + eps));
  const y = Math.max(0, Math.floor(b.y + eps));
  const r = Math.min(image.width, Math.ceil(b.x + b.width - eps));
  const t = Math.min(image.height, Math.ceil(b.y + b.height - eps));
  return r > x && t > y ? { x, y, width: r - x, height: t - y } : undefined;
}

export const right = (b: Rect): number => b.x + b.width;
export const bottom = (b: Rect): number => b.y + b.height;
export const area = (b: Rect): number => b.width * b.height;

/** At most two decimals. */
export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Largest distance between matching edges of two boxes. */
export function edgeError(a: Rect, b: Rect): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(right(a) - right(b)), Math.abs(bottom(a) - bottom(b)));
}

/** Intersection over union. */
export function iou(a: Rect, b: Rect): number {
  const w = Math.min(right(a), right(b)) - Math.max(a.x, b.x);
  const h = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (area(a) + area(b) - w * h);
}

/** True when `outer` holds `inner`, with a tolerance in pixels. */
export function contains(outer: Rect, inner: Rect, tol = 0): boolean {
  return inner.x >= outer.x - tol && inner.y >= outer.y - tol && right(inner) <= right(outer) + tol && bottom(inner) <= bottom(outer) + tol;
}

export function unionOf(boxes: readonly Rect[]): Rect {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map(right)) - x, height: Math.max(...boxes.map(bottom)) - y };
}
