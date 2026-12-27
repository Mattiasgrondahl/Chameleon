import type { DomElement, Finding, Rect } from "../types.js";
import { type BoxMatch, type CountDifference } from "./paint.js";
/** One property set to one value, on one element or on like siblings that share a rule. */
export interface Candidate {
    selectors: string[];
    property: string;
    value: string;
    /** More properties of the same edit, for example the other sides of one padding. */
    also?: Record<string, string>;
    /** What in the measurements suggests it. */
    why: string;
}
export type CauseKind = "width" | "tracks" | "gap" | "distribution" | "padding" | "height" | "background-color" | "position" | "missing-or-extra" | "finding";
export interface Cause {
    target: string;
    kind: CauseKind;
    /** One sentence with the measured numbers. */
    summary: string;
    /** Measured values, for example { widthCssPx: 960, referenceWidthCssPx: 1120 }. */
    observation: Record<string, number | string>;
    candidates: Candidate[];
    /** What the measurements cannot tell. */
    uncertainty?: string;
    /** Measured boxes inside the target that are off by more than the tolerance. */
    affected: number;
    depth: number;
    /** Which box it is in the design is a guess, so a good trial does not settle it. */
    ambiguous?: boolean;
    /** Elements (by index) whose own size or place follows from this cause. */
    follows?: number[];
}
/** An element's border box now and in the design. */
export interface Geometry {
    el: DomElement;
    now: Rect;
    then: Rect;
    /** Worked out from the boxes inside it, not seen. */
    inferred?: boolean;
    match?: BoxMatch;
}
/** A difference up to this many px is measuring noise. */
export declare const TOL = 2;
/** Every element whose design box is known, by index. Unpainted containers are worked out from what fills them. */
export declare function geometry(elements: readonly DomElement[], matches: ReadonlyMap<number, BoxMatch>): Map<number, Geometry>;
/** Root causes of the measured differences, outermost first. */
export declare function findCauses(elements: readonly DomElement[], geo: ReadonlyMap<number, Geometry>, counts: readonly CountDifference[]): Cause[];
/** An ordinary finding as a cause, with candidates to try where it names a value. Used where no painted box shows the cause. */
export declare function causeFromFinding(f: Finding, elements: readonly DomElement[]): Cause;
/**
 * The change that the lead findings of an inspection ask for, as causes that can be tried. `group` is
 * one problem: the findings that say the same about like elements. A style sheet has one rule for them,
 * so the change is tried on every element with that name and the same value now, and on the named ones alone.
 */
export declare function causeFromLead(group: readonly Finding[], elements: readonly DomElement[]): Cause;
