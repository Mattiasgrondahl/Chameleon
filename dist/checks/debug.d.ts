import { type CaptureResult, type StyleOverride } from "../capture.js";
import { type RawImage } from "../compare.js";
import { type InspectOptions } from "../inspect.js";
import type { CompareResult, DomElement, Finding, Rect } from "../types.js";
import { type Check, type Verdict } from "./verdict.js";
/** A change the caller wants tested, for example the agent's own idea. */
export interface OwnTry {
    selector: string;
    /** Property to value. More than one property counts as a bigger change. */
    css: Record<string, string>;
}
export interface DebugOptions extends InspectOptions {
    /** Look at this element only. An ancestor that causes its error is still reported. */
    selector?: string;
    /** Elements that must not move or change. */
    protect?: string[];
    /** Window widths a change must not break. Default: one narrower width chosen from the change. */
    controls?: number[];
    /** Changes to test besides the ones worked out here. */
    tries?: OwnTry[];
    /** Most changes to try. 0 only measures. Default 3. */
    maxTrials?: number;
    /** Stop trying after this many ms. Default 60000. */
    budgetMs?: number;
}
export interface Trial {
    id: string;
    change: {
        selectors: string[];
        css: Record<string, string>;
    };
    why: string;
    /** Sum of the edge errors of all measured boxes, CSS px; changed pixels when no box could be measured. */
    errorBefore: number;
    errorAfter: number;
    unit: "css-px" | "changed-pixels";
    /** Changed pixels against the design, same size for every trial. */
    changedPixelsBefore: number;
    changedPixelsAfter: number;
    guards: Check[];
    verdict: "supported" | "rejected" | "no-improvement" | "not-run";
    /** The first reason it was not supported. */
    reason?: string;
}
export interface DebugResult {
    /** "incomplete": a limit stopped it, so an untested candidate may be better. */
    execution: "complete" | "incomplete";
    /** Of the page as it is now. A supported trial does not change it. */
    currentVerdict: Verdict;
    matchRatio: number;
    measuredBoxes: number;
    primary?: {
        target: string;
        kind: string;
        summary: string;
        observation: Record<string, number | string>;
        explanation: "trial-supported" | "likely" | "unresolved";
        /** The supported change with the smallest remaining error. */
        trial?: {
            selectors: string[];
            css: Record<string, string>;
        };
        alternatives: string[];
        uncertainty?: string;
    };
    trials: Trial[];
    /** Errors that stay when the supported change is applied: separate mistakes. */
    remaining: {
        target: string;
        kind: string;
        summary: string;
    }[];
    /** Ids of ordinary problems that go away with the supported change. */
    explained: string[];
    otherCauses: number;
    evidence: string[];
    notes: string[];
    next: string;
}
/** What an inspection already took and compared, so nothing is read or captured twice. */
export interface TrialStart {
    reference: RawImage;
    /** The page at 1x with its layout, and its comparison before causes are looked for. */
    page?: CaptureResult;
    before?: CompareResult;
    /** Its findings with likely causes first (diagnose.ts). Worked out here when not given. */
    passive?: Finding[];
}
/** The debugger's result with what an inspection needs to tell it through its own findings. */
export interface TrialRun {
    result: DebugResult;
    /** The findings that are left with the supported change in place. */
    after?: Finding[];
    /** Computed value of each declaration of that change, before and after. */
    applied?: {
        before: string;
        after: string;
    }[];
}
export declare function checkOverride(o: StyleOverride): void;
export declare const debugDesign: (o: DebugOptions) => Promise<DebugResult>;
export declare function runTrials(o: DebugOptions, start?: TrialStart): Promise<TrialRun>;
export declare const cssText: (css: Record<string, string>) => string;
/**
 * The findings with the numbers the inspection gives for the same box and property. It counts what the
 * first comparison does not, such as items that are narrower as well, and one gap has to have one value
 * in every tool. Only a finding that names the same things takes them, and it keeps its own weight.
 */
export declare function asInspected(findings: readonly Finding[], inspected: readonly Finding[]): Finding[];
/**
 * The share of each element that a person can get to see: not past the left or top of the page, which
 * cannot be scrolled to, and not cut off by a box around it. Past the right edge is guardOverflow's part.
 */
export declare function visibleShare(s: {
    elements: readonly DomElement[];
}): Map<string, number>;
/** Whether the same letters are written in a box of both pictures, give or take a pixel and whatever their colour. */
export declare function sameWriting(a: RawImage, b: RawImage, box: Rect): boolean;
/** Share of a box's pixels that differ between two images. Undefined when none of it is in the picture. */
export declare function regionChange(a: RawImage, b: RawImage, box: Rect): number | undefined;
/** The result as an agent gets it: the answer, what was ruled out and why, and ids for the rest. */
export declare function compactDebug(r: DebugResult): Record<string, unknown>;
