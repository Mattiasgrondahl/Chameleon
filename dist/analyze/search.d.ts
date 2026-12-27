import type { Rect } from "../types.js";
import type { Match } from "./types.js";
/** A template cut from the implementation: sample offsets and mean-centred luminance. */
export interface Template {
    tw: number;
    th: number;
    us: Int32Array;
    vs: Int32Array;
    tv: Float32Array;
    tNorm: number;
}
export declare function makeTemplate(curL: Float32Array, w: number, box: Rect, scale: number, maxSamples: number): Template | null;
/** Zero-mean normalised cross-correlation of a template placed at (ox, oy) in the reference. */
export declare function ncc(t: Template, refL: Float32Array, w: number, ox: number, oy: number): number;
/**
 * Find `box` of the implementation inside the reference, searching origins
 * within `radius` px. Normalised cross-correlation makes a uniform colour
 * change (red button vs blue button) still match.
 *
 * Two passes keep it fast: a coarse scan (every `stride` px, about 400 samples)
 * shortlists the best positions, then each is refined at full sampling in a
 * 3x3 neighbourhood. The unmoved position is always checked. Near-ties prefer
 * the smallest displacement.
 */
export declare function search(curL: Float32Array, refL: Float32Array, w: number, h: number, box: Rect, radius: number, scale?: number, 
/** Spacing of the coarse scan. Text has 1px strokes, so more than 2 loses the true position. */
stride?: number, 
/** Candidates within this score of the best count as ties; the smallest displacement wins. */
tie?: number): Match | null;
/**
 * Scores of `box` at known displacements (no search), null where it falls outside the image. The box is read once,
 * however many places are asked about.
 */
export declare function placer(curL: Float32Array, refL: Float32Array, w: number, h: number, box: Rect): (dx: number, dy: number) => Match | null;
/** Score of `box` placed at a known displacement (no search). Null if it falls outside the image. */
export declare function scoreAt(curL: Float32Array, refL: Float32Array, w: number, h: number, box: Rect, dx: number, dy: number): Match | null;
