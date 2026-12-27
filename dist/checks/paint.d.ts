import type { RawImage } from "../compare.js";
import type { DomElement, Rect } from "../types.js";
export type RGB = [number, number, number];
export interface PaintRegion {
    box: Rect;
    color: RGB;
    /** Pixels of this colour in the region. */
    pixels: number;
    /** pixels divided by the box's area. A panel full of buttons has a low fill. */
    fill: number;
    /** Share of the box's outline that has this colour. A rectangle is near 1, also with things on it. */
    edge: number;
}
export interface PaintOptions {
    /** Colour distance (RGB) that still counts as the same fill. */
    tolerance?: number;
    /** Smallest side of a region, px. */
    minSide?: number;
    /** At most this many regions, largest first. */
    max?: number;
    /** Compare each pixel with its neighbour, not with where the run started: follows a gradient. */
    follow?: boolean;
}
/** An image with more pixels than this is not segmented: the arrays would take too much memory. */
export declare const MAX_PAINT_PIXELS = 24000000;
export declare const colorDistance: (a: readonly number[], b: readonly number[]) => number;
/**
 * Connected areas of one colour, largest first. Runs of like pixels in each row are joined with
 * the runs they touch in the row above. Every pixel is compared with the colour its run started
 * with, not with its neighbour, so a gradient breaks up instead of becoming one region (see `follow`).
 */
export declare function paintRegions(img: RawImage, o?: PaintOptions): {
    regions: PaintRegion[];
    truncated: boolean;
};
/** A region that looks like a drawn box: most of its outline, or most of its area (a pill, a circle), is filled. */
export declare const boxLike: (r: PaintRegion) => boolean;
export interface BoxMatch {
    el: DomElement;
    /** The element's painted box now (inside its border). */
    now: Rect;
    /** The same box in the design. */
    then: Rect;
    /** "colour": the same fill. "place": another fill, in the slot its siblings leave for it. */
    by: "colour" | "place";
    /** The fill in the design. */
    color: RGB;
    /** Another region fits about as well: the identity is a guess. */
    ambiguous?: boolean;
}
/** A group whose number of boxes differs between the page and the design. */
export interface CountDifference {
    parent: number;
    elements: DomElement[];
    design: Rect[];
}
/** Boxes grouped into rows, each sorted by x. A box joins a row when its middle lies above the bottom of the row's first box. */
export declare function rowsOf<T>(items: readonly T[], box: (t: T) => Rect): T[][];
/** Items in reading order: by row, then by column. */
export declare function readingOrder<T>(items: readonly T[], box: (t: T) => Rect): T[];
/** Border widths that show: a see-through border, or one in the colour of the fill, looks like more of the fill. */
export declare function shownBorder(e: DomElement): number[];
/** Where an element's own fill is drawn: its border box less the borders that show. */
export declare function paintBox(e: DomElement): Rect;
interface Drawn {
    el: DomElement;
    now: Rect;
    color: RGB;
}
/** The elements whose own fill shows as a region of its own. A covered fill, or one that runs into a neighbour's, says nothing. */
export declare function drawnBoxes(elements: readonly DomElement[], current: {
    regions: PaintRegion[];
}): Drawn[];
/**
 * Which design region each painted element is. Elements of one kind (tag, fill, height) are matched as
 * a group, in reading order, against design regions of one height, so equal tiles never all match
 * the same region and a wrapped row keeps its order. Each region is used once. When the numbers
 * differ (an item is missing or extra), the group is left unmatched and reported in `counts`.
 */
export declare function matchPaint(elements: readonly DomElement[], current: {
    regions: PaintRegion[];
}, design: {
    regions: PaintRegion[];
}, canvas: {
    width: number;
    height: number;
}): {
    matches: Map<number, BoxMatch>;
    counts: CountDifference[];
};
export {};
