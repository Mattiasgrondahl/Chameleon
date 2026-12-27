import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { type LoadedPart } from "./part.js";
/** Most records of one part. The oldest one makes room for a new one. */
export declare const MAX_CHECKPOINTS = 200;
export declare const MAX_PICTURE = 600000;
declare const recordSchema: z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    id: z.ZodString;
    part: z.ZodString;
    at: z.ZodISODateTime;
    label: z.ZodString;
    digest: z.ZodString;
    pageSha: z.ZodOptional<z.ZodString>;
    browser: z.ZodString;
    incomplete: z.ZodBoolean;
    lost: z.ZodOptional<z.ZodString>;
    checks: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        verdict: z.ZodEnum<{
            fail: "fail";
            pass: "pass";
            unknown: "unknown";
        }>;
        def: z.ZodString;
        at: z.ZodOptional<z.ZodString>;
        why: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    boxes: z.ZodRecord<z.ZodString, z.ZodRecord<z.ZodString, z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber, z.ZodNumber], null>>>;
    paint: z.ZodRecord<z.ZodEnum<{
        "background-color": "background-color";
        "border-bottom-color": "border-bottom-color";
        "border-bottom-left-radius": "border-bottom-left-radius";
        "border-bottom-right-radius": "border-bottom-right-radius";
        "border-left-color": "border-left-color";
        "border-right-color": "border-right-color";
        "border-top-color": "border-top-color";
        "border-top-left-radius": "border-top-left-radius";
        "border-top-right-radius": "border-top-right-radius";
        color: "color";
    }> & z.core.$partial, z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>>;
    picture: z.ZodOptional<z.ZodString>;
    noPicture: z.ZodOptional<z.ZodString>;
    sum: z.ZodString;
}, z.core.$strict>;
export type Checkpoint = z.output<typeof recordSchema>;
export type CheckpointDraft = Omit<Checkpoint, "schemaVersion" | "id" | "part" | "picture" | "sum">;
export interface Checkpoints {
    dir: string;
    part: string;
    /** The project folder it belongs to. */
    folder: string;
    notes: string[];
}
/** The records of one part. Nothing is created here without `make`. */
export declare function openCheckpoints(ctx: CheckContext, p: LoadedPart, make?: boolean): Promise<Checkpoints>;
/**
 * All records in the order they were made. The number in the name decides, not the clock: two records can
 * have the same time, and a clock can be set back. `broken`: they are there and cannot be used.
 * `gone`: their number was given and they are not there. `missing`: the places of both. Records gone in a
 * row are one place: a single file name can claim a number far ahead, so they are never counted out one by one.
 */
export declare function listCheckpoints(store: Checkpoints): Promise<{
    records: Checkpoint[];
    broken: number;
    gone: number;
    missing: {
        n: number;
        gone?: number;
    }[];
}>;
export declare function pictureOf(store: Checkpoints, r: Checkpoint): Promise<Buffer | undefined>;
/** Keep one record. The picture is written first, so that no record names one that is not there. */
export declare function addCheckpoint(store: Checkpoints, draft: CheckpointDraft, png?: Buffer): Promise<Checkpoint>;
export {};
