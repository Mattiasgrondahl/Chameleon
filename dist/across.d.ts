import type { RawImage } from "./compare.js";
import type { DomElement, Finding } from "./types.js";
export interface RowCause {
    causes: Finding[];
    /** Findings on the items, all explained by the cause. */
    explained: Finding[];
    /** For a column of another width: the rows it is in. What is in them can wrap or grow because of it. */
    rows: DomElement[];
}
/**
 * What explains the places in a row: another gap, column, side or number of items. With `count` only
 * this is looked for: equal items share the row, and the design has one more or one less.
 */
export declare function acrossCauses(ref: RawImage, cur: RawImage, elements: readonly DomElement[], open: readonly Finding[], downAt: (e: DomElement) => number | undefined, count?: boolean): RowCause[];
