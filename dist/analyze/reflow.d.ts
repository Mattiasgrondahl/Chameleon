import type { DomElement } from "../types.js";
import type { Ctx } from "./context.js";
/** A flow found again in the reference. */
export interface Reflow {
    parent: DomElement;
    kids: DomElement[];
    /** Space between the items of a row, now and in the reference. */
    gap: {
        cur: number;
        ref: number;
    };
    /** Space between the rows; undefined with one row only. */
    rowGap: {
        cur?: number;
        ref?: number;
    };
    /** Number of items that sit in another row than in the reference. */
    rewrapped: number;
    /** Where each item sits in the reference, relative to its place here. */
    moves: {
        dx: number;
        dy: number;
    }[];
}
/**
 * Step 1c: find flows again as a whole and correct where their items were located, so
 * that the later passes compare each item with itself (its colour, say) and not with the item that
 * sits at its place in the reference.
 */
export declare function locateReflows(ctx: Ctx): Reflow[];
/** One gap finding for each flow of several rows, instead of one per item and per box around it. */
export declare function reportReflows(ctx: Ctx, flows: Reflow[]): void;
