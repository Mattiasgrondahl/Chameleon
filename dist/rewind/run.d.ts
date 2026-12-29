import { z } from "zod";
import { type CheckContext } from "../checks/page.js";
import { type Check, type Verdict } from "../checks/verdict.js";
import type { CheckOutcome } from "../checks/run.js";
export declare const REWIND_OPS: readonly ["record", "history", "preview", "plan", "verify"];
export declare const rewindSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    op: z.ZodEnum<{
        history: "history";
        plan: "plan";
        preview: "preview";
        record: "record";
        verify: "verify";
    }>;
    file: z.ZodString;
    label: z.ZodOptional<z.ZodString>;
    dry: z.ZodOptional<z.ZodBoolean>;
    from: z.ZodOptional<z.ZodString>;
    fields: z.ZodOptional<z.ZodArray<z.ZodString>>;
    rebind: z.ZodOptional<z.ZodBoolean>;
    plan: z.ZodOptional<z.ZodString>;
    url: z.ZodOptional<z.ZodString>;
    page: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type RewindSpec = z.infer<typeof rewindSchema>;
export interface RewindResult {
    verdict: Verdict;
    headline: string;
    checks: Check[];
    details: Record<string, unknown>;
    evidence: string[];
    notes: string[];
}
export declare function rewind(ctx: CheckContext, spec: RewindSpec): Promise<RewindResult>;
/** Remove saved looks or plans. Only the CLI calls this, for the owner; without `sure` it only counts. */
export declare function forgetLooks(ctx: CheckContext, file: string, what: {
    id: string;
} | "all" | "plans", sure: boolean): Promise<string>;
/** A result as an agent gets it: what decides, once. Everything else is in the file it names. */
export declare function compactRewind(r: CheckOutcome): Record<string, unknown>;
/**
 * The first look that agrees, when most looks do. The one that did not agree counts already as one against, and
 * two more against settle it: a real difference costs two looks.
 */
export declare function outvoted<T>(again: () => Promise<T>, agrees: (x: T) => boolean): Promise<T | undefined>;
/** Approved locks of the page the component is on, and those it is not certain about. */
export declare function locksFor(ctx: CheckContext, url: string): Promise<{
    sure: string[];
    unsure: {
        name: string;
        why: string;
    }[];
}>;
