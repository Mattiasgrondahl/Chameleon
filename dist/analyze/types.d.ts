import type { DiffRegion, DomElement, Finding, Places, Rect } from "../types.js";
import type { EdgeOwner } from "./edges.js";
export interface AnalysisInput {
    ref: Buffer;
    cur: Buffer;
    width: number;
    height: number;
    /** 1 where pixelmatch found a difference. */
    diffMask: Uint8Array;
    regions: DiffRegion[];
    elements: DomElement[];
    searchRadius?: number;
    /** Stop searching for elements after this many ms. Default 20000. */
    timeBudgetMs?: number;
}
export interface AnalysisResult {
    findings: Finding[];
    /** Regions that are the edge (border, shadow) of a box, with the boxes. */
    edges: Map<DiffRegion, EdgeOwner[]>;
    places: Places;
    /** Reasons the findings may be incomplete. */
    warnings: string[];
}
export type RGB = [number, number, number];
/** One thing inside a container: a located element or an already measured nested container. */
export interface Unit {
    cur: Rect;
    ref: Rect;
    /** Visible content box (ink) now and in the reference. */
    ink: Rect;
    refInk: Rect;
    score: number;
}
export interface Anchor {
    el: DomElement;
    /** Element box clipped to the canvas, in the implementation. */
    box: Rect;
    /** Where the same content sits in the reference. */
    refBox: Rect;
    /** Visible content (ink) box in the implementation, and its match in the reference. */
    ink: Rect;
    refInk: Rect;
    dx: number;
    dy: number;
    score: number;
    scale: number;
    /**
     * A text leaf with its own background (button, badge): where its text sits now and in the
     * reference. It is measured as a container of its own text, so a padding change is not
     * mistaken for a move.
     */
    self?: {
        ink: Rect;
        refInk: Rect;
    };
}
/** Where a template was found in the reference, and how well it matched. */
export interface Match {
    refBox: Rect;
    score: number;
}
