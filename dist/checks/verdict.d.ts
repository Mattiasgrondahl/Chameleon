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
export declare function combineRequired(checks: readonly Verdict[]): Verdict;
/** The overall verdict of a list of checks. Failures and unknowns are both counted, so neither hides the other. */
export declare function summarizeChecks(checks: readonly Check[]): {
    verdict: Verdict;
    failed: number;
    unknown: number;
    passed: number;
};
/** Uniform scale and translation between a raster and logical units. The origin is the raster position of logical (0, 0). */
export interface Mapping {
    originX: number;
    originY: number;
    pixelsPerUnit: number;
}
export declare const IDENTITY: Mapping;
/** A raster box in logical units. Fractions are kept. */
export declare function toLogical(b: Rect, m: Mapping): Rect;
/** A logical box in raster pixels. Fractions are kept: round once, at the crop (rasterCrop). */
export declare function toRaster(b: Rect, m: Mapping): Rect;
/** The whole pixels a box touches, clipped to the image. Undefined when it lies outside. */
export declare function rasterCrop(b: Rect, image: {
    width: number;
    height: number;
}): Rect | undefined;
export declare const right: (b: Rect) => number;
export declare const bottom: (b: Rect) => number;
export declare const area: (b: Rect) => number;
/** At most two decimals. */
export declare const round2: (n: number) => number;
/** Largest distance between matching edges of two boxes. */
export declare function edgeError(a: Rect, b: Rect): number;
/** Intersection over union. */
export declare function iou(a: Rect, b: Rect): number;
/** True when `outer` holds `inner`, with a tolerance in pixels. */
export declare function contains(outer: Rect, inner: Rect, tol?: number): boolean;
export declare function unionOf(boxes: readonly Rect[]): Rect;
