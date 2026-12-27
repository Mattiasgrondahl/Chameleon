import { z } from "zod";
import { type CheckContext, type Step } from "./page.js";
import { type Check, type Verdict } from "./verdict.js";
export declare const scenarioSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    scenario: z.ZodString;
    url: z.ZodString;
    viewport: z.ZodObject<{
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    steps: z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
        op: z.ZodLiteral<"capture">;
        state: z.ZodString;
        reference: z.ZodOptional<z.ZodString>;
        masks: z.ZodOptional<z.ZodArray<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>>;
        scale: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>, z.ZodDiscriminatedUnion<[z.ZodObject<{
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
    }, z.core.$strict>], "op">]>>;
    timeoutMs: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type ScenarioSpec = z.infer<typeof scenarioSchema>;
export interface StateResult extends Check {
    state: string;
    /** What is wrong, in plain words. */
    problems: string[];
}
export interface ScenarioResult {
    verdict: Verdict;
    states: StateResult[];
    firstFailure?: {
        state: string;
        lastGood?: string;
        steps: Step[];
        verified: boolean;
    };
    /** The step that could not be taken, when the replay stopped. */
    stopped?: string;
    evidence: string[];
    notes: string[];
}
export declare function replayScenario(ctx: CheckContext, spec: ScenarioSpec): Promise<ScenarioResult>;
