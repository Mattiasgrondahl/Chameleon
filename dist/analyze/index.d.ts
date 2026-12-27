import type { AnalysisInput, AnalysisResult } from "./types.js";
/**
 * Element-level analysis.
 *
 * Every textured element of the implementation (text, buttons, icons, images)
 * is searched for in the reference image with zero-mean normalised
 * cross-correlation. Where it is found tells us how far it is off. Containers
 * with their own background are then measured in the reference by growing a
 * box of their background colour around their located children, which gives
 * padding, size and corner radius. Values read from the DOM are measured;
 * values read off the reference image are estimated.
 */
export type { AnalysisInput, AnalysisResult } from "./types.js";
export { parseCssColor, toHex } from "./pixels.js";
export { coverage, elementAt } from "./geometry.js";
export type { EdgeOwner } from "./edges.js";
export { coveredBy } from "./findings.js";
export declare function analyzeElements(input: AnalysisInput): AnalysisResult;
