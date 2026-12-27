import type { Rect } from "./types.js";
/**
 * The region shows the same content, of which every line lies up to a pixel aside. A browser puts each line of
 * text on a whole pixel, so text half a pixel lower has some lines one pixel lower and others in place: no single
 * offset explains it. Other letters, or thicker ones, leave most of the difference at every offset.
 */
export declare function sameLines(ref: Buffer, cur: Buffer, width: number, height: number, region: Rect): boolean;
/**
 * The region shows the same letters, drawn with the other kind of smoothing: in colour fringes (Windows, for text on
 * a plain background) or in greys (macOS, phones, layers of their own). Both put the same ink into three pixels
 * side by side, so the difference mostly goes away when those are averaged. Other letters keep theirs. An icon or a
 * picture in another colour of the same brightness also passes that, but it has whole areas in the colour.
 */
export declare function sameInk(ref: Buffer, cur: Buffer, width: number, region: Rect): boolean;
/**
 * The region shows the same shapes, whatever drew or compressed them: text shrunk from another pixel ratio, or
 * with the noise of an encoder. Both are blurred a little and may lie a pixel apart. Other words are not alike.
 */
export declare function sameShapes(ref: Buffer, cur: Buffer, width: number, height: number, region: Rect): boolean;
