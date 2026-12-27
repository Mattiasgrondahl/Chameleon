import type { DomElement, Finding, Rect } from "../types.js";
import type { Ctx } from "./context.js";
import type { RGB } from "./types.js";
/** Grow `start` while the strip just outside it is mostly `color`. Null if it runs into `limit`. */
export declare function growBox(buf: Buffer, w: number, start: Rect, color: RGB, tol: number, limit: Rect): Rect | null;
/**
 * `growBox` stops where a side's strip is less than 60% box-coloured. On a strongly rounded fill (a
 * circle, a pill) that happens well inside the shape, where the curve cuts off more than 40% of the
 * strip, so the box comes out smaller than the shape. A rounded side still reaches out at its middle:
 * each side is moved out while the middle of the strip just past it is mostly box-coloured. A
 * straight side, whose outside is the surroundings along its whole length, does not move.
 * What stands in the box, such as a bar across it, is passed when the fill goes on behind it.
 */
export declare function extendRounded(buf: Buffer, w: number, box: Rect, color: RGB, tol: number, limit: Rect, outside?: RGB): Rect;
export type Corner = "tl" | "tr" | "bl" | "br";
/**
 * Estimate the radius of one corner (top-left by default). The first box-coloured pixel in the top
 * row and in the left column sits at offset o = r - sqrt(r - 0.25) from the corner
 * (pixel centres are half a pixel inside the edge), which inverts to
 * r = o + sqrt(o) + 0.5. The two offsets are averaged.
 */
export declare function cornerRadius(buf: Buffer, w: number, box: Rect, color: RGB, tol: number, outside?: RGB, corner?: Corner): number;
/**
 * The first corner of `box` where its own fill shows just inside the curve of `radius`: a child
 * that covers a corner (an image or a coloured header clipped by overflow:hidden) hides the
 * container's own corner shape there, and measuring against the fill would read the
 * child's pixels (a gradient, dithering) as the corner. Null when no corner shows the fill.
 */
export declare function fillCorner(buf: Buffer, w: number, box: Rect, color: RGB, tol: number, radius: number): Corner | null;
/**
 * `box` without the rows and columns along the two edges of `corner` that hold none of the fill. A box
 * grown from a fill can come out a pixel past it (content that moved by a pixel, another padding), and
 * a corner read with such an empty row is a large round corner where there is none.
 */
export declare function shapeBox(buf: Buffer, w: number, box: Rect, corner: Corner, color: RGB): Rect;
/**
 * The corner radius of a small solid element (an icon tile, a dot, an avatar without content) that
 * sits at the same place with the same fill in both images: the box grown from its middle in each
 * image must match its DOM box within a pixel, and the fill must stand out from what is around it.
 * Null when it cannot be measured that way, or when the two corners measure alike. `expected` is the
 * CSS radius that would draw the reference corner.
 */
export declare function solidRadius(ctx: Ctx, el: DomElement): {
    expected: number;
    current: number;
} | null;
/** A border-radius finding with a value for a small solid element (see solidRadius), or null. */
export declare function solidRadiusFinding(ctx: Ctx, el: DomElement): Finding | null;
/**
 * Form controls (input, select, textarea) draw a border ring around their value, and usually sit on
 * a background of the same colour as their own, so the container pass cannot grow their box. Their
 * border is found in the reference instead: the nearest rows (and columns) of the border colour to
 * the current edges, confirmed by the side border between them. A changed height is reported as
 * padding (the value stays centred), a changed width as size. The element's not-found finding, if
 * any, is dropped: the box was found, only its size differs.
 */
export declare function measureBorderedControls(ctx: Ctx): void;
/** Dominant colour of a ring just outside `r`. */
export declare function ringColor(buf: Buffer, w: number, h: number, r: Rect, gap: number, thickness: number): RGB | null;
/**
 * A wider gap on side `s` of container `c` in the reference that holds content, while the same
 * gap here is empty, is a missing element, not padding: reports it and returns "missing".
 * "both" when both gaps hold content (the side is just not measurable), "empty" when the
 * reference gap holds nothing (a real padding change).
 */
export declare function gapContent(ctx: Ctx, c: DomElement, s: "top" | "right" | "bottom" | "left", refGap: Rect, curGap: Rect, refColor: RGB, curColor: RGB, tol: number, fallback: Rect, report?: boolean): "empty" | "both" | "missing";
/** Step 3: containers with their own background: padding, size, position, radius, colour. */
export declare function measureContainers(ctx: Ctx): void;
