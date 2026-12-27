import type { DomElement, Rect } from "../types.js";
import type { Ctx } from "./context.js";
import type { Anchor } from "./types.js";
/**
 * The anchor of `el` when its content is known to sit (dx, dy) away in the reference: used when a
 * layout as a whole tells where an element went, which its own pixels alone could not.
 */
export declare function anchorAt(ctx: Ctx, el: DomElement, box: Rect, dx: number, dy: number, score: number): Anchor;
/**
 * Steps 1, 1a and 1b: locate every textured element of the implementation in the reference.
 * Fills ctx.anchors (located elements) and ctx.unmatched (elements not found), and marks text
 * that changed rather than moved in ctx.textChanged.
 */
export declare function locateElements(ctx: Ctx): void;
