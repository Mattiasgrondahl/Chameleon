import type { DomElement, Rect } from "../types.js";
export declare function clip(r: Rect, w: number, h: number): Rect | null;
export declare const area: (r: Rect) => number;
export declare function overlap(a: Rect, b: Rect): number;
export declare function union(rects: Rect[]): Rect;
export declare const contains: (r: Rect, x: number, y: number) => boolean;
export declare function inset(r: Rect, by: number): Rect | null;
/** True when pixel (x, y) lies in a corner of `r` outside its rounding of radius `rad` (plus a 1.5px anti-aliased fringe). */
export declare function outsideCorner(r: Rect, rad: number, x: number, y: number): boolean;
/** Fraction of `r` covered by the union of `rects` (overlaps counted once). */
export declare function coverage(r: Rect, rects: Rect[]): number;
/** Deepest captured element containing the centre of `r`. */
export declare function elementAt(elements: DomElement[], r: Rect): DomElement | undefined;
