import type { DebugResult } from "./checks/debug.js";
export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}
export type Severity = "low" | "medium" | "high";
/** How sure we are the finding is a real, meaningful problem. */
export type Confidence = "low" | "medium" | "high";
/**
 * "measured": computed directly from pixels or the DOM.
 * "estimated": inferred, for example a value read off the reference image.
 */
export type Basis = "measured" | "estimated";
export type FindingCategory = "size-mismatch" | "visual-difference" | "spacing" | "position" | "size" | "color" | "typography" | "border-radius" | "missing-element" | "unexpected-element" | "content";
export interface Finding {
    /** Stable id used to track a finding across iterations: category|element|property. */
    key: string;
    category: FindingCategory;
    severity: Severity;
    confidence: Confidence;
    basis: Basis;
    /** Region in implementation-screenshot pixel coordinates. */
    region?: Rect;
    /** CSS selector of the related DOM element, when DOM data was captured. */
    element?: string;
    /** CSS property the suggestion refers to, when known. */
    property?: string;
    expected: string;
    actual: string;
    suggestion: string;
}
export interface Size {
    width: number;
    height: number;
}
export interface DiffRegion extends Rect {
    diffPixels: number;
    /** diffPixels divided by the region's area. */
    density: number;
    referenceMeanColor: string;
    currentMeanColor: string;
}
/** Computed styles captured for each visible element. Values as the browser reports them. */
export interface ElementStyle {
    color: string;
    backgroundColor: string;
    fontSize: string;
    fontWeight: string;
    fontFamily: string;
    lineHeight: string;
    borderTopLeftRadius: string;
    paddingTop: string;
    paddingRight: string;
    paddingBottom: string;
    paddingLeft: string;
    marginTop: string;
    marginLeft: string;
    borderTopWidth: string;
    borderRightWidth?: string;
    borderBottomWidth?: string;
    borderLeftWidth?: string;
    boxShadow: string;
}
export interface DomElement {
    index: number;
    /** Index of the closest captured ancestor, or -1. */
    parent: number;
    depth: number;
    selector: string;
    tag: string;
    /** Border box in screenshot pixels. */
    box: Rect;
    /** True when no visible element children were captured. */
    isLeaf: boolean;
    /** Own (direct) text, trimmed and shortened. Empty when none. */
    text: string;
    /** One box for each line of an inline element that wraps: its own box covers words around it as well. */
    lines?: Rect[];
    /** It turns without end, as a spinner does, so every picture shows another angle of it. */
    turns?: boolean;
    style: ElementStyle;
    /** How the browser laid it out. Only when the capture was asked for it (CaptureOptions.layout). */
    layout?: ElementLayout;
}
/** Computed layout values of one element. Lengths in CSS px; "none" and "auto" are undefined. */
export interface ElementLayout {
    /** Border box, not rounded. */
    box: Rect;
    /** Border widths, paddings and margins: top, right, bottom, left. */
    border: [number, number, number, number];
    /** Border colours in the same order, and whether the background runs on under the border. */
    lineColors?: string[];
    fillUnderBorder?: boolean;
    padding: [number, number, number, number];
    margin: [number, number, number, number];
    display: string;
    position: string;
    boxSizing: string;
    direction: string;
    writingMode: string;
    flexDirection: string;
    flexWrap: string;
    justifyContent: string;
    flexGrow: number;
    flexShrink: number;
    gridTemplateColumns: string;
    columnGap: number;
    rowGap: number;
    minWidth?: number;
    maxWidth?: number;
    minHeight?: number;
    /** Its height is set to a length: it does not come from its content or from the box around it. */
    ownHeight?: boolean;
    alignItems?: string;
    /** Undefined when it is normal. */
    letterSpacing?: number;
    transformed: boolean;
    /** Its overflow is not visible, so content past its edge is cut off or scrolls. */
    clips: boolean;
    /** Inside aria-hidden="true": meant to be seen, not to be read out. */
    ariaHidden?: true;
    /** For a box that cuts off: how far words, pictures and controls in it reach past its bottom edge and past the edge where its lines end. */
    held?: {
        x: number;
        y: number;
    };
    /** Its overflow can be scrolled to (auto or scroll). */
    scrolls: boolean;
    /** Long text ends in an ellipsis: cut off on purpose. */
    ellipsis: boolean;
    /** How much larger its content is than the space inside it. */
    overflowX: number;
    overflowY: number;
}
export interface CompareOptions {
    /** pixelmatch colour threshold, 0 (strict) to 1 (lenient). Default 0.1. */
    threshold?: number;
    /** Regions ignored in both images, in canvas coordinates. */
    masks?: Rect[];
    /** DOM snapshot of the implementation. Enables element-level findings. */
    elements?: DomElement[];
    /** Max distance in px an element is searched for in the reference. Default 48. */
    searchRadius?: number;
    /** The DOM snapshot hit its element limit; adds a warning to the result. */
    elementsTruncated?: boolean;
    /** Background colours of <html> and <body>, without a see-through one: what the page itself may be called. */
    pageColors?: string[];
    /** Stop searching for elements after this many ms and say so. Default 20000. */
    timeBudgetMs?: number;
    /**
     * What the two pictures went through before they came here, which their pixels no longer tell. "lossy": the
     * design was a JPEG or WebP and the page was given the same loss. "noisy": they were drawn or compressed in
     * different ways (another pixel ratio, a loss that could not be repeated), so faint differences are no findings.
     */
    noise?: "lossy" | "noisy";
}
/** Where the analysis found page elements in the design, by element index. */
export interface Places {
    /** Found at the same size, moved by this much (design less page). */
    moved: ReadonlyMap<number, {
        dx: number;
        dy: number;
    }>;
    /** Not found. */
    lost: ReadonlySet<number>;
    /** How far the text of a button or another filled box moved, apart from the box itself. */
    texts?: ReadonlyMap<number, number>;
    /** Boxes measured in both pictures. */
    boxes: ReadonlyMap<number, {
        now: Rect;
        then: Rect;
    }>;
}
export interface CompareResult {
    canvas: Size;
    referenceSize: Size;
    currentSize: Size;
    diffPixels: number;
    totalPixels: number;
    /** Fraction of compared pixels that did not differ. See docs for limits. */
    matchRatio: number;
    regions: DiffRegion[];
    findings: Finding[];
    /** True when DOM analysis ran. */
    domAnalysis: boolean;
    /** Things that may make the findings incomplete (search limits, truncated snapshot). */
    warnings: string[];
    /**
     * Stable machine-readable codes for some warnings (for example "retina-reference"), set by
     * runInspection. The warning strings above stay plain text; this only adds a code to match on.
     */
    warningCodes?: string[];
    /**
     * Page elements per selector without sibling indexes (set by runInspection when the DOM snapshot
     * is complete). A grouped problem names a shared rule only when it covers all of them.
     */
    selectorTotals?: Record<string, number>;
    /** How far the page goes on, in px, under the part that was compared. Unset when all of it was. */
    belowPx?: number;
    /** Where elements are in the design. Used to tell causes from side effects. */
    places?: Places;
    /** What changes tried in a throwaway page showed (InspectOptions.trials). The source is as it was. */
    trial?: DebugResult;
    /** PNG: red = differing pixels. */
    diffPng: Buffer;
    /** PNG copies of both inputs, normalised to the shared canvas. */
    referencePng: Buffer;
    currentPng: Buffer;
}
