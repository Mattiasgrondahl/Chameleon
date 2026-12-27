import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import type { Verdict } from "../checks/verdict.js";
import { type LoadedPart } from "./part.js";
export declare const RUN_ID: RegExp;
/** Checks that can be run again. An explanation or a list is nothing to repeat. */
export declare const REPEATS: readonly string[];
declare const runSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    id: z.ZodString;
    at: z.ZodString;
    project: z.ZodString;
    check: z.ZodString;
    spec: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    notAgain: z.ZodOptional<z.ZodString>;
    part: z.ZodOptional<z.ZodObject<{
        key: z.ZodOptional<z.ZodString>;
        digest: z.ZodString;
    }, z.core.$strip>>;
    pageSha: z.ZodOptional<z.ZodString>;
    files: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    verdict: z.ZodEnum<{
        fail: "fail";
        pass: "pass";
        skipped: "skipped";
        unknown: "unknown";
    }>;
    headline: z.ZodString;
    problems: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        verdict: z.ZodString;
        detail: z.ZodString;
    }, z.core.$strip>>;
    where: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
}, z.core.$strip>;
export type Run = z.output<typeof runSchema> & {
    verdict: Verdict;
};
/** Fingerprint of a page that is a file. A page from a server cannot be known this way. */
export declare function pageSha(ctx: CheckContext, url: string): string | undefined;
/**
 * The one place that makes a result ready to be read or kept: no control characters, and no address with
 * something that may be secret. `known` are the addresses of this run, which a sentence can name in part.
 */
export declare function forReading<T>(ctx: CheckContext, v: T, known?: readonly unknown[]): T;
/** Whether the address in a spec would lose something, so that nothing can be run from what is shown or kept. */
export declare const isCut: (ctx: CheckContext, spec: Record<string, unknown>) => boolean;
export interface RunInput {
    check: string;
    spec: Record<string, unknown>;
    part?: LoadedPart;
    verdict: Verdict;
    headline: string;
    problems: {
        id: string;
        verdict: string;
        detail: string;
    }[];
    /** For "why": the conditions each finding was seen under, by id. */
    where?: Record<string, unknown>;
}
export declare function saveRun(ctx: CheckContext, r: RunInput): Promise<string>;
/**
 * The run with this id, or the newest one that `fits`. Throws when it belongs to another project, or
 * when the part file changed since.
 */
export declare function findRun(ctx: CheckContext, id?: string, fits?: (r: Run) => boolean): Promise<{
    run: Run;
    part?: LoadedPart;
    changed: boolean;
}>;
/** What is not as it was in that run, in a sentence. Refuses a changed recipe: that is another check. */
export declare function sinceThen(ctx: CheckContext, run: Run, pageChanged: boolean): Promise<string>;
/** A check that ran after this one and left no record that can be repeated: a lock, a scene, an inspection. */
export declare function laterCheck(ctx: CheckContext, run: Run): Promise<string | undefined>;
export {};
