import type { DomElement, Rect } from "../types.js";
/**
 * "border": on the border line of the box, one colour here and another in the reference.
 * "outside": around the box, which is itself in place. "inside": along the inner side of its edge.
 */
export type EdgeKind = "border" | "outside" | "inside";
export interface EdgeOwner {
    el: DomElement;
    kind: EdgeKind;
    /** The differing pixels of this box's edge. */
    region: Rect;
    pixels: number;
    /** Border colours in the reference and here. Only for "border". */
    colors?: {
        ref: string;
        cur: string;
    };
}
interface Images {
    ref: Buffer;
    cur: Buffer;
    w: number;
    h: number;
    mask: Uint8Array;
}
/**
 * The boxes whose edge holds the differing pixels of region `r`, or [] when they lie anywhere else.
 * Several boxes only when they are alike (cards of one rule whose shadows run together). Pixels over
 * text inside the box are left out of the count: they are another matter, with findings of their own.
 */
export declare function edgeOwners(img: Images, elements: readonly DomElement[], r: Rect): EdgeOwner[];
export {};
