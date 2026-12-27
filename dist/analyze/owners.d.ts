import type { DomElement } from "../types.js";
import type { Ctx } from "./context.js";
/** The ancestors `e` fills, nearest first, up to (and including) the one that owns its width. */
export declare function fillChain(ctx: Ctx, e: DomElement): DomElement[];
/**
 * Boxes that fill a transparent owner and are all wider or narrower by the same amount, with their
 * left edges off by the same amount: the owner's width changed. One width finding on the owner
 * replaces the width and position findings of the boxes, and the located content that kept its
 * place against the owner's left edge, right edge or centre is explained by it.
 */
export declare function liftWidths(ctx: Ctx): void;
/**
 * A centred box without an edge of its own (a text column with a max-width) whose located content
 * all sits the same distance left or right in the reference. A moved box would take its right
 * side along; when what is drawn in its rows ends on the other side instead (further right where
 * the content starts further left), the box is wider or narrower there, by twice the shift.
 */
export declare function centredWidths(ctx: Ctx): void;
/**
 * Everything located inside a box that spans the viewport sits the same distance left or right in
 * the reference. The box cannot have moved sideways, so its content moved inside it: its side
 * padding changed. One padding finding replaces a move finding per child.
 */
export declare function insetPadding(ctx: Ctx): void;
/**
 * A width finding on a box that fills an ancestor which has a padding or width finding of its own
 * says the same thing twice, on the wrong element: the box is wider or narrower because the
 * ancestor's content box is. The ancestor's finding stays.
 */
export declare function dropFollowerWidths(ctx: Ctx): void;
