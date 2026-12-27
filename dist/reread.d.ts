import type { RawImage } from "./compare.js";
import type { DomElement, Finding, Places, Rect } from "./types.js";
/** For each finding that only says "not found" or "looks different", one that says what it is, where that can be told. */
export declare function reread(ref: RawImage, cur: RawImage, elements: readonly DomElement[], findings: readonly Finding[], places: Places, painted: (e: DomElement) => Rect | undefined): Map<Finding, Finding>;
