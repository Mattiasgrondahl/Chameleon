import type { Geometry } from "./checks/causes.js";
import type { DomElement, Finding, Places, Rect } from "./types.js";
/** Its height is not that of its text: it has one of its own, and padding does not change it. */
export declare function ownHeight(e: DomElement): boolean;
export interface ShiftResult {
    /** Causes that no finding named yet. */
    made: Finding[];
    /** Findings that say what a cause says, with that cause. */
    same: Map<Finding, Finding>;
    /** Findings that follow from a cause. */
    follows: Map<Finding, Finding>;
    /** How much lower the design has an element (by index), as far as known. */
    shiftAt: ReadonlyMap<number, number>;
    /** What stands next to the spaces of each new cause. */
    touches: ReadonlyMap<Finding, DomElement[]>;
}
export declare function verticalCauses(elements: readonly DomElement[], geo: ReadonlyMap<number, Geometry>, places: Places, big: readonly Finding[], ends?: (e: DomElement) => boolean, blamed?: readonly Finding[], drawn?: (space: Rect, now: Rect) => Rect | undefined): ShiftResult;
