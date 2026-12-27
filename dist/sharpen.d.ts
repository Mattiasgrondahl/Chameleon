import type { Geometry } from "./checks/causes.js";
import { type RawImage } from "./compare.js";
import type { DomElement, Finding, Places, Rect } from "./types.js";
/** One thing that was read, and the findings that only told what follows from it. */
export interface Reading {
    finding: Finding;
    explains: Finding[];
}
export declare function sharpen(ref: RawImage, cur: RawImage, elements: readonly DomElement[], findings: readonly Finding[], places: Places, geo: ReadonlyMap<number, Geometry>, onlyLines?: boolean): Reading[];
/** What is drawn in the box, and just around it, is in the design (dx, dy) away. With `filled` the box may have a background of its own. */
export declare function drawnAlike(ref: RawImage, cur: RawImage, box: Rect, dx: number, dy: number, tolerance: number, filled?: boolean): boolean;
