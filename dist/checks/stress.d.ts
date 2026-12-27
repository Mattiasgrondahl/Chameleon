import { z } from "zod";
import { type CheckContext } from "./page.js";
import type { Verdict } from "./verdict.js";
export declare const stressSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    url: z.ZodString;
    from: z.ZodNumber;
    to: z.ZodNumber;
    height: z.ZodDefault<z.ZodNumber>;
    widths: z.ZodDefault<z.ZodArray<z.ZodNumber>>;
    budget: z.ZodDefault<z.ZodNumber>;
    exhaustive: z.ZodDefault<z.ZodBoolean>;
    selector: z.ZodOptional<z.ZodString>;
    steps: z.ZodDefault<z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        op: z.ZodLiteral<"click">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"hover">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"focus">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"key">;
        key: z.ZodEnum<{
            ArrowDown: "ArrowDown";
            ArrowLeft: "ArrowLeft";
            ArrowRight: "ArrowRight";
            ArrowUp: "ArrowUp";
            End: "End";
            Enter: "Enter";
            Escape: "Escape";
            Home: "Home";
            "Shift+Tab": "Shift+Tab";
            Space: "Space";
            Tab: "Tab";
        }>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"waitVisible">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"waitHidden">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>], "op">>>;
}, z.core.$strict>;
export type StressSpec = z.infer<typeof stressSchema>;
export interface FailingRange {
    /** First and last measured width with the problem. */
    from: number;
    to: number;
    problem: string;
    selector: string;
    detail: string;
    /** Both neighbours were measured again and the edge held. Otherwise the range may be larger. */
    exactFrom: boolean;
    exactTo: boolean;
}
export interface StressResult {
    verdict: Verdict;
    ranges: FailingRange[];
    /** Widths where items wrap differently from the width before. Not a mistake by itself. */
    rewraps: {
        between: [number, number];
        selector: string;
    }[];
    tested: number[];
    coverage: string;
    breakpoints: number[];
    evidence: string[];
    notes: string[];
}
/** Said when there is nothing on the page that could break: an app that did not start looks like this. */
export declare const EMPTY_PAGE = "The page shows nothing: no words, no picture and no box.";
export declare function stressTest(ctx: CheckContext, spec: StressSpec): Promise<StressResult>;
