import { type Applied, type CaptureOptions, type CaptureSession } from "../capture.js";
import { type InspectOptions } from "../inspect.js";
import type { DomElement, Rect } from "../types.js";
import type { Step } from "./steps.js";
export { rectSchema, stepSchema, viewportSchema, type Step } from "./steps.js";
/** Where a check runs: the project folder, the report folder and the caller's request filter. */
export interface CheckContext extends Omit<InspectOptions, "reference" | "url" | "current"> {
    baseDir: string;
    outDir: string;
    /** Turns a path from a spec into a path that may be read, or throws. The MCP server confines it. */
    readPath: (path: string) => string;
    /** Ends a long run early: the caller has gone, or gave up. Looked at by the video check and by every page that is opened. */
    signal?: AbortSignal;
    /** The same for the address of a page. */
    pageUrl: (url: string) => string;
}
/** A step that could not be taken: a precondition of the check failed, not the layout. */
export declare class StepError extends Error {
}
export declare function takeStep(s: CaptureSession, step: Step): Promise<void>;
/**
 * Rethrow what a capture failed with, as a check tells it. A check has no field for the timeout or for
 * waitUntil, so a page that did not load is given only the advice that can be followed.
 */
export declare function asACheck(err: unknown): never;
/**
 * True for the browser's complaint about the selector itself, and for nothing that happens on the page.
 * Only the first line is read: the lines after it quote the page, which may show the same words.
 */
export declare const badSelector: (err: unknown) => boolean;
export interface OpenPage {
    url: string;
    width: number;
    height: number;
    /** Told which requests of the page were refused or failed. */
    onLost?: CaptureOptions["onLost"];
    /** Refuse what the page sends to its server, and tell. Only with steps. */
    refuseWrites?: CaptureOptions["refuseWrites"];
    /** CSS values put on the page before the work starts. */
    overrides?: CaptureOptions["overrides"];
    /** Pixels of the screenshot per CSS pixel. */
    deviceScaleFactor?: number;
    /** Told the computed value of each of them, before and after. */
    onApplied?: (applied: Applied[]) => void;
}
/**
 * Run `work` on the page in a fresh browser context, with the caller's request filter. Steps can
 * change state on a server, so with steps only local pages are opened, and nothing outside this
 * computer is contacted.
 */
export declare function onPage(ctx: CheckContext, page: OpenPage, limitMs: number, acts: boolean, work: (s: CaptureSession) => Promise<void>): Promise<string[]>;
/** The box of the one element a selector names. Undefined when it is missing or not visible. */
export declare function boxOf(s: CaptureSession, sel: string): Promise<{
    count: number;
    box?: Rect;
}>;
/** Something wrong with a layout on its own, without a design to compare with. */
export interface LayoutProblem {
    /** Stable: the same problem at two widths has the same key. */
    key: string;
    selector: string;
    detail: string;
}
/**
 * Content past the window, and content cut off by a box that hides its overflow. A box that scrolls
 * (a carousel, a table) is meant to hold more than it shows. Ellipsis text is cut off on purpose.
 */
export declare function layoutProblems(elements: readonly DomElement[], overflowX: number, width: number): LayoutProblem[];
/** Why a check of the layout did not see everything. */
export declare function blindSpots(s: CaptureSession, truncated: boolean): Promise<string[]>;
export declare const TRUNCATED = "The page has more elements than are read, so some were not looked at. Pass a page with less on it.";
