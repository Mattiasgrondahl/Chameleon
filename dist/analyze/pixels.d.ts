import type { Rect } from "../types.js";
import type { RGB } from "./types.js";
export declare function parseCssColor(css: string): {
    rgb: RGB;
    alpha: number;
} | null;
export declare const px: (s: string) => number;
export declare const dist: (a: RGB, b: RGB) => number;
export declare const toHex: (c: RGB) => string;
export declare function luma(buf: Buffer, n: number): Float32Array;
export declare function pixel(buf: Buffer, w: number, x: number, y: number): RGB;
/** Distance of a pixel's colour from `c`: dist(pixel(...), c) without an array for every pixel. */
export declare function away(buf: Buffer, w: number, x: number, y: number, c: RGB): number;
export declare function stdDev(l: Float32Array, w: number, r: Rect): number;
/** Most common colour (4-bit buckets, averaged inside the bucket) and its share. */
export declare function dominant(buf: Buffer, w: number, r: Rect, skip?: Rect): {
    color: RGB;
    share: number;
};
/**
 * The colour a flat fill has, for a value to copy: the middle of its shades. dominant() takes their mean, and
 * compression and the soft edges of letters pull that aside. Of 80 compressed buttons (eight colours, two fonts,
 * five qualities) the middle is within one step of the true colour in 69, the mean in 54.
 */
export declare function fillColor(buf: Buffer, w: number, r: Rect): RGB;
/**
 * Colour of text or icons: the mean of the 15% of pixels furthest from the
 * dominant colour. Anti-aliased glyph edges blend towards the background, so
 * a plain mean would understate the real colour.
 *
 * A histogram of distances finds the cut-off without sorting every pixel; only the bin the
 * cut-off falls in is sorted, so the result equals a full sort.
 */
export declare function ink(buf: Buffer, w: number, r: Rect, dom: RGB): {
    color: RGB;
    share: number;
};
/** Share of pixels in `r` clearly unlike `color`, and their bounding box. */
export declare function foreign(buf: Buffer, w: number, r: Rect, color: RGB, tol: number): {
    share: number;
    box: Rect | null;
};
/**
 * Bounding box (plus 2px) of pixels that differ from the dominant colour. With `radius`, the
 * rounded-off corners (page background showing around a button) are ignored.
 */
export declare function inkBox(buf: Buffer, w: number, r: Rect, radius?: number): Rect | null;
/**
 * How much ink a box holds: the sum over its pixels of their contrast with the dominant colour,
 * each scaled by the strongest contrast in the box (so a colour change alone does not change it).
 * Scaling text keeps ink per area the same; a heavier or lighter weight does not.
 */
export declare function inkMass(buf: Buffer, w: number, r: Rect): number;
export declare function matchFraction(buf: Buffer, w: number, x0: number, y0: number, x1: number, y1: number, color: RGB, tol: number): number;
