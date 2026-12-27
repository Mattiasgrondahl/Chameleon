import type { DomElement, Finding, FindingCategory, Rect, Severity } from "../types.js";
export declare function severityForPx(d: number): Severity;
export declare function make(category: FindingCategory, el: DomElement | undefined, property: string | undefined, fields: Omit<Finding, "key" | "category" | "element" | "property">): Finding;
export declare const fmt: (n: number) => string;
export declare function describeShift(dx: number, dy: number): string;
/** A content finding for text that was found but differs from the reference (extra, missing or changed characters). */
export declare const changedTextFinding: (el: DomElement, region: Rect) => Finding;
/**
 * One finding per key: two passes (a container background and a located child, or two diff
 * regions over one element) can report the same thing, which would list the fix twice and count
 * it twice in the score. The first finding's place is kept; the more severe one's text wins, with
 * the highest severity and confidence, and the regions are joined.
 */
export declare function dedupe(findings: Finding[]): Finding[];
/**
 * A finding whose estimate, rounded, is the value the element already has ("padding top ≈ 0px"
 * against "padding top 0px") asks for no change: a clamped or rounded measurement, not a mistake.
 */
export declare function isNoOp(f: Finding): boolean;
export declare const SEV_RANK: Record<Severity, number>;
/**
 * A bigger font, a changed gap or a missing list item inside a container changes the container's
 * size or the space around its content too. Those container findings are measured with high
 * confidence (a clean box edge), so they outrank the cause and ask for the wrong fix (a fixed
 * height, less padding). A size, padding or row-spacing finding is kept at low severity, pointing
 * at the cause, when a cause finding inside it (or, for a gap, on its parent) accounts for its
 * delta within a few pixels. A delta the cause cannot explain keeps its severity.
 */
export declare function demoteContainerEffects(findings: Finding[], elements: DomElement[]): Finding[];
/**
 * A box that is wider or narrower in the reference moves its own edges: a centred box (margin
 * auto) moves both, a box aligned right moves its left edge, and content aligned to an edge or
 * centred inside the box moves with it. Without this, one wrong max-width reads as the box and
 * every right-aligned label in it moving. A position finding on the box (when it is such a move)
 * or inside it whose horizontal shift is exactly one of those edge moves is kept at low severity,
 * pointing at the width. Shifts that match no edge, or that are vertical as well, keep their
 * severity: they are not explained by the width.
 */
export declare function demoteEdgeFollowers(findings: Finding[], elements: DomElement[]): Finding[];
/** True when at least half of `r` lies inside the regions of the given findings (overlaps counted once). */
export declare function coveredBy(findings: Finding[], r: Rect): boolean;
