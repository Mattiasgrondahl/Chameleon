import type { Ctx } from "./context.js";
export declare function gridSlots(ctx: Ctx): void;
/**
 * Two neighbours that were both found in the design, each on the other side of the other there,
 * changed places. Said as moves (or as one extra item), following the advice would not give the
 * design's order.
 */
export declare function swappedNeighbours(ctx: Ctx): void;
/**
 * An element that was not found near its place, and whose picture is just where the design has
 * something this page lacks, is that something: it only stands elsewhere. Adding what is "missing"
 * would put a second one on the page.
 */
export declare function movedAway(ctx: Ctx): void;
