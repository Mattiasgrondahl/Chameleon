import type { Rect } from "../types.js";
import type { Ctx } from "./context.js";
/** Step 7: diff regions not explained by the passes before: corners, edges, missing or extra content. */
export declare function reportRegions(ctx: Ctx): void;
/**
 * The region's pixels (with a margin of two pixels) are the reference's moved by up to two pixels,
 * or by half a pixel: the mean luma error at the best such offset is a small part of the error in
 * place. Returns a label for the offset, or null when no offset explains the difference (content
 * appeared, vanished or changed). Large regions are sampled on a grid.
 */
export declare function offsetMatch(ctx: Ctx, r: Rect, share?: number): {
    dx: number;
    dy: number;
    label: string;
} | null;
