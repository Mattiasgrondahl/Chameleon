import type { DomElement, Finding, Rect } from "../types.js";
import type { Ctx } from "./context.js";
/**
 * How many px further right the visible right edge of `s` sits in the reference than here, or
 * null when it cannot be read. Only a box with a uniform fill along that edge (a sidebar or a
 * coloured panel) against a different colour beside it qualifies: the fill is followed in the
 * middle half of its rows, up to `reach` px either way. A gradient, an image or a fill that
 * matches its surroundings gives null.
 */
export declare function rightEdgeShift(ctx: Ctx, s: DomElement, reach: number): number | null;
/**
 * Step 5: leftover displaced elements. Stacked rows and side-by-side items whose offsets grow
 * step by step (5a, 5a2), containers whose edge held while their content moved (5b), then the
 * rest grouped by shared displacement.
 */
export declare function reportDisplacements(ctx: Ctx): void;
/** A label with an icon beside it whose words are drawn alike, some pixels further along in the same box. */
export declare function movedLabel(ctx: Ctx, el: DomElement, region: Rect): Finding | undefined;
