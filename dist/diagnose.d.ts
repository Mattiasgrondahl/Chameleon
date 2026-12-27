import { type RawImage } from "./compare.js";
import type { CompareOptions, CompareResult, DomElement, Finding, Places, Rect } from "./types.js";
/** The ordinary comparison, with several findings of one cause told as that cause. `causes: false` leaves that step out. */
export declare function compareAndExplain(reference: RawImage, current: RawImage, options?: CompareOptions, causes?: boolean): Promise<CompareResult>;
/** The findings of a comparison with likely shared causes put first. */
export declare function explained(reference: RawImage, current: RawImage, options: CompareOptions, findings: Finding[], places?: Places): Finding[];
/** The image with its masks painted in one colour, so nothing under them counts as a box or a difference. */
export declare function covered(img: RawImage, masks: readonly Rect[] | undefined): RawImage;
/** The findings with shared causes first and what follows from them kept as low side effects. */
export declare function explainByCause(reference: RawImage, current: RawImage, elements: readonly DomElement[], read: Finding[], places?: Places): Finding[];
/**
 * A side effect counts for little because its cause is told elsewhere. Where the findings only blame each
 * other, or one that is not there while nothing else is big, no cause is told: those get their weight back,
 * or a page that is plainly wrong would read as done.
 */
export declare function grounded(findings: Finding[], read?: readonly Finding[]): Finding[];
