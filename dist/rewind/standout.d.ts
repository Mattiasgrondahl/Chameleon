import type { RawImage } from "../compare.js";
import type { Rect } from "../types.js";
/** A picture with the brightness of each pixel worked out once. */
export interface Lit {
    img: RawImage;
    light: Float32Array;
}
export declare function lit(img: RawImage): Lit;
export interface Vanished {
    box: Rect;
    /**
     * "gone": something that was drawn. "edge": the outline of a filled panel whose content still
     * shows. "faint": something flat that hardly stood out before and now does not at all.
     */
    kind: "gone" | "edge" | "faint";
}
export interface Panel {
    box: Rect;
    /** Top left, top right, bottom right, bottom left. */
    radii: readonly number[];
    /** Its own colour is still clearly another one than what lies behind it. */
    known?: boolean;
}
export interface Asked {
    area: Rect;
    /** Pixels that are not judged: ignored and redacted parts, and the outline of the part itself. */
    skip: (x: number, y: number) => boolean;
    /** Boxes of icons and drawings. */
    icons: readonly Rect[];
    /** Boxes of photos: their light side may melt into a light card. */
    photos: readonly Rect[];
    /** Boxes of pies and gauges drawn as a gradient. Each of their pieces means something. */
    drawings?: readonly Rect[];
    /** Boxes of text, icons, pictures and fields: what makes a panel more than a shape. */
    content: readonly Rect[];
    /** Boxes of the elements inside the part. */
    panels: readonly Panel[];
}
/** Shapes that stood out in `was` and do not in `is`. Both pictures show the same place. */
export declare function vanished(was: Lit, is: Lit, o: Asked): Vanished[];
/** Whether what was clear in a box (3 to 1 and more) is still nearly as clear. Undefined when nothing was. */
export declare function stillClear(was: Lit, is: Lit, box: Rect): boolean | undefined;
/** How far a point lies outside a box with round corners; negative inside. Corners: top left, top right, bottom right, bottom left. */
export declare function outsideRound(box: Rect, radii: readonly number[], x: number, y: number): number;
