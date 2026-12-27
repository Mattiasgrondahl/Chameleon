import { z } from "zod";
import { type CaptureOptions, type CaptureSession } from "../capture.js";
import { type CheckContext } from "./page.js";
import { type Check, type Verdict } from "./verdict.js";
export declare const lockSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    name: z.ZodString;
    url: z.ZodString;
    viewport: z.ZodObject<{
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    colorScheme: z.ZodDefault<z.ZodEnum<{
        dark: "dark";
        light: "light";
    }>>;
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
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        selector: z.ZodString;
        kind: z.ZodDefault<z.ZodEnum<{
            geometry: "geometry";
            pixels: "pixels";
        }>>;
        tolerance: z.ZodDefault<z.ZodNumber>;
        pixelTolerance: z.ZodDefault<z.ZodNumber>;
        anchor: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    masks: z.ZodDefault<z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>>>;
    editable: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>;
export type LockSpec = z.infer<typeof lockSchema>;
export interface LockResult {
    verdict: Verdict;
    mode: "checked" | "proposed";
    checks: Check[];
    revision?: number;
    /** What the owner has to run to approve the proposal. */
    approveWith?: string;
    evidence: string[];
    notes: string[];
}
/** Check approved locks against a page as it would be with a change (see rewind). Never proposes and saves no picture. */
export interface LockTrial {
    /** Runs on the page once it is in the locked state. */
    prepare?: (s: CaptureSession) => Promise<void>;
    /** Runs before the first step. */
    opened?: (s: CaptureSession) => void;
    /** Refuse what the page sends to its server, and tell. */
    refuseWrites?: CaptureOptions["refuseWrites"];
}
/** The approved lock under a name, as a spec for the same page. Undefined when it is another kind of baseline. */
export declare function lockFrom(manifest: unknown, url: string): LockSpec | undefined;
/** Compare with the approved lock, or, when none exists or `update` is set, propose one from the page as it is. */
export declare function visualLock(ctx: CheckContext, spec: LockSpec, update?: boolean, trial?: LockTrial): Promise<LockResult>;
