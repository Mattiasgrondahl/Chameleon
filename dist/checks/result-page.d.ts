import { type DebugResult } from "./debug.js";
import type { Film } from "../scene/common.js";
import type { Verdict } from "./verdict.js";
export interface Table {
    title: string;
    head: string[];
    /** Plain text, escaped when the page is made. */
    rows: string[][];
}
export interface PageContent {
    title: string;
    verdict: Verdict;
    headline: string;
    /** Extra sentences under the headline. */
    lead?: string[];
    /** What a picture shows, also in words. */
    list?: {
        title: string;
        items: string[];
    };
    /** An answer that judges nothing has no tag. */
    untagged?: boolean;
    /** Nothing was compared: a pass means that it was done, and not that something fits. */
    done?: boolean;
    rows: {
        verdict: Verdict;
        text: string;
    }[];
    evidence: string[];
    /** Pictures to flick through. The ones in here are not shown a second time. */
    films?: Film[];
    /** What was found, as lists of facts. */
    tables?: Table[];
    notes: string[];
    /** What was not looked at, and why. Only the simple commands say it, and they call a mistake "found". */
    skipped?: string[];
    /** What can be done next, with the command for a terminal. */
    next?: {
        label: string;
        command?: string;
    }[];
    details: unknown;
}
type Row = Record<string, unknown>;
/** The main facts of a video step. `details` is what the reply is made from, before it is shortened. */
export declare function videoTables(details: Row, data: Row): Table[];
export declare function resultPage(outDir: string, c: PageContent): Promise<string>;
/** The debugger's result as such a page. The trial is always called a trial: the page itself is unchanged. */
export declare function debugContent(r: DebugResult): PageContent;
export {};
