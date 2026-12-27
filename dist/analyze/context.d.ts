import type { DiffRegion, DomElement, Finding, Rect } from "../types.js";
import { type EdgeKind, type EdgeOwner } from "./edges.js";
import type { Anchor, AnalysisInput } from "./types.js";
/**
 * State shared by the analysis passes: the input, values derived from it once, the elements
 * located so far, the findings and the regions they explain. Each pass reads what the earlier
 * ones left here and adds its own results.
 */
export interface Ctx {
    input: AnalysisInput;
    ref: Buffer;
    cur: Buffer;
    w: number;
    h: number;
    diffMask: Uint8Array;
    elements: DomElement[];
    radius: number;
    deadline: number;
    warnings: string[];
    refL: Float32Array;
    curL: Float32Array;
    findings: Finding[];
    byIndex: Map<number, DomElement>;
    canvasArea: number;
    /** True when pixelmatch found a difference in `r`. */
    hasDiff: (r: Rect) => boolean;
    /** True when every pixel of `r` is (nearly) identical in both images. */
    samePixels: (r: Rect) => boolean;
    /** Share of the pixels of `r` that differ by more than `tol` between the two images. */
    changedShare: (r: Rect | null, tol: number) => number;
    /** See settleEdges in createContext. */
    settleEdges: (rb: Rect, cb: Rect, tol: number) => Rect;
    /** Located elements by DOM index. */
    anchors: Map<number, Anchor>;
    /** Textured elements not found in the reference. Later passes remove the ones they explain. */
    unmatched: {
        el: DomElement;
        box: Rect;
    }[];
    /** Elements whose text differs from the reference (see changedText). */
    textChanged: Set<number>;
    /** Boxes whose outline is in the reference where it is here (see heldFills). */
    held: Set<number>;
    /** Unmatched elements that the wide search covered (up to WIDE_RADIUS), for the not-found text. */
    wideSearched: Set<number>;
    /** Ancestors of `el`, nearest first. */
    ancestors: (el: DomElement) => DomElement[];
    /** Located elements under each ancestor. */
    descendantsOf: Map<number, Anchor[]>;
    /** Every textured descendant, located or not, with the ancestors it sits under. */
    textured: {
        el: DomElement;
        box: Rect;
        chain: number[];
    }[];
    /** Containers already measured (deepest first): where they are now and in the reference. */
    solved: Map<number, {
        cur: Rect;
        ref: Rect;
    }>;
    explained: Set<number>;
    /** Containers with a padding or size finding; wrapping changes inside them are side effects. */
    spacingContainers: Set<number>;
    /** Regions explained by a finding; diff regions mostly inside them are not reported again. */
    flagged: Rect[];
    flag: (...rects: Rect[]) => void;
    /** Located elements inside `row`, the row itself included. */
    anchorsIn: (row: DomElement) => Anchor[];
    /** Regions that are the edge (border, shadow) of a box. */
    edges: Map<DiffRegion, EdgeOwner[]>;
    /** What differs along the edge of a box that is itself in place, by element index. */
    edged: Map<number, EdgeKind>;
    /** Position findings of measured containers (step 3), with the offset they report. */
    containerMoves: {
        el: DomElement;
        dx: number;
        dy: number;
        finding: Finding;
    }[];
}
export declare function createContext(input: AnalysisInput): Ctx;
