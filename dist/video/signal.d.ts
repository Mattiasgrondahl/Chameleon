import type { Rect } from "../types.js";
import type { Picture } from "./open.js";
/** Width at which a whole video is looked through. */
export declare const SMALL = 160;
/** A channel has to change by this much (of 255) to count. Two codecs can be 11 apart on the same colour. */
export declare const PIXEL = 24;
export interface Difference {
    /** Mean change of all channels, 0 to 1. */
    mean: number;
    /** Share of the px that changed. */
    share: number;
    /** Where they are, in shares of the picture. */
    box?: Rect;
}
export declare function difference(a: Picture, b: Picture, pixel?: number): Difference;
export interface Tone {
    /** Mean brightness as stored, 0 to 1 (Rec. 601 weights). */
    luma: number;
    /** Mean colour, 0 to 255. */
    rgb: [number, number, number];
    /** Scatter of the brightness, 0 to 1. Near 0: one plain colour. */
    spread: number;
}
export declare function toneOf(p: Picture): Tone;
/**
 * How well `m` is a mix of `a` and `b`: the share of b (0 to 1) and what the mix leaves unexplained,
 * next to the distance between a and b. A dissolve or a fade leaves little, movement leaves much.
 */
export declare function mixOf(a: Picture, b: Picture, m: Picture): {
    share: number;
    rest: number;
};
export interface Gray {
    width: number;
    height: number;
    v: Float32Array;
}
export declare function grayOf(p: Picture): Gray;
/** When the best shift leaves less than this, it is the same picture that moved. A pan leaves up to 0.4, a cut 0.67 and more. */
export declare const MOVED = 0.55;
/** Best shift of the whole picture, found on a quarter of the size and then to the px, and the share of the difference that it leaves. */
export declare function wholeShift(a: Gray, b: Gray): {
    dx: number;
    dy: number;
    left: number;
};
export declare const toPx: (b: Rect, width: number, height: number) => Rect;
export declare function join(a: Rect | undefined, b: Rect | undefined): Rect | undefined;
