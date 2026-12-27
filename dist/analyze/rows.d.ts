import type { DomElement } from "../types.js";
import type { Ctx } from "./context.js";
import type { Anchor } from "./types.js";
/** A selector without its trailing position: what siblings made by one rule have in common. */
export declare const base: (s: string) => string;
/**
 * `group` (moved by (0, dy) together) is the tail of the children of `list`, and the children
 * before it did not move. In the reference, the strip of height |dy| where the first moved row
 * now starts holds a row that is missing here (dy > 0); here, the strip just above it holds an
 * extra row (dy < 0). An empty strip is a spacing change before the first moved row. Reports one
 * finding and returns true; returns false when the pattern does not apply.
 * With `axis` "x" the same holds for items side by side (a nav, a toolbar) moved by (dy, 0): the
 * slot is a column of width |dy| before the first moved item. Only a slot that holds an item (one
 * missing here, or extra here) is reported on that axis: an empty slot there is as likely a margin
 * of the content inside its box as a gap in the row, and is left to the position finding.
 */
export declare function listGap(ctx: Ctx, list: DomElement, group: Anchor[], ids: Set<number>, dy: number, axis?: "x" | "y"): boolean;
export declare function stackedRows(ctx: Ctx, leftovers: Anchor[], consumed: Set<number>): void;
/** A regular stride alone cannot distinguish a width change from a gap.
 * Check both colours across the actual boundary at its predicted location. */
export declare function rightEdgeAt(ctx: Ctx, e: DomElement, shift: number, left?: boolean, lift?: number): boolean;
export declare function itemGaps(ctx: Ctx, leftovers: Anchor[], consumed: Set<number>): void;
