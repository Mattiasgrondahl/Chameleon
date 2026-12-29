import { type CheckContext } from "../checks/page.js";
import { type Check, type Verdict } from "../checks/verdict.js";
import type { RawImage } from "../compare.js";
import { type LoadedPart } from "../front/part.js";
import { type FrontResult } from "../front/result.js";
import { type CssChange, type SpecOf } from "../front/specs.js";
import { Experiment, type Conditions, type Sight } from "./experiment.js";
type Spec = SpecOf<"preview">;
export type Outcome = "preview-supported" | "reject" | "incomplete" | "no-benefit";
/** A failed guard outweighs one that is not known, and both outweigh an improvement. */
export declare function previewVerdict(improves: boolean, guards: readonly Verdict[]): Outcome;
/** One guard under one set of conditions. */
export interface Guard extends Check {
    at?: Conditions;
    /** The conditions in words, as they were asked for. */
    label?: string;
    /** It fails without the change as well, in the same way and not less. */
    today?: boolean;
    /** It fails less without the change. */
    worse?: boolean;
    /** The page does it by itself at times, so it says nothing about the change. */
    alone?: boolean;
    /** For what lies around the part: "covers #pay", and the element. */
    does?: string;
    selector?: string;
}
/** Whether a failure with a change is the one of today, and no larger. Both are the sentences of the same check. */
export declare function noWorse(today: string, now: string): boolean;
export declare function preview(ctx: CheckContext, s: Spec): Promise<FrontResult>;
/** The selectors that name more than one element of the page as it opens, each with how many. */
export declare function severalOf(e: Experiment, at: Conditions, selectors: readonly string[]): Promise<Map<string, number>>;
/**
 * The same picture to a person. Without a graphics card the browser draws round corners a hair differently
 * each time: a few dozen pixels by up to 5 of 255. That tells no two changes apart.
 */
export declare function alike(a: RawImage, b: RawImage): boolean;
/** `seen`: known from the pictures, not from sizes and places. */
interface Harm {
    selector: string;
    verdict: "fail" | "unknown";
    does: string;
    detail: string;
    seen?: boolean;
}
/**
 * What a change does to everything around the part that no "keep" names. To move along, or to get another
 * size, is what neighbours do. Harm is to be hidden, pushed out, run into, cut off or painted over.
 * Undefined: the part is not among the elements that were read, so what lies around it is not known.
 */
export declare function around(part: LoadedPart, was: Sight, is: Sight, css: readonly CssChange[], design?: RawImage): Harm[] | undefined;
/** One answer about everything around the part. What the page does without the change as well is not held against it. */
export declare function neighbours(harms: readonly Harm[] | undefined, was: Sight, own?: Sight): Guard;
export declare const mended: (t: {
    name: string;
    mends: readonly Guard[];
}, part: LoadedPart) => string[];
export {};
