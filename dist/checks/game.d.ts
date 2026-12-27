import { z } from "zod";
import type { Rect } from "../types.js";
import { type CheckContext } from "./page.js";
import { type Check, type Mapping, type Verdict } from "./verdict.js";
declare const nodeSchema: z.ZodObject<{
    id: z.ZodString;
    parent: z.ZodNullable<z.ZodString>;
    class: z.ZodString;
    name: z.ZodOptional<z.ZodString>;
    rect: z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        w: z.ZodNumber;
        h: z.ZodNumber;
    }, z.core.$strict>;
    visible: z.ZodDefault<z.ZodBoolean>;
    rotation: z.ZodOptional<z.ZodNumber>;
    clips: z.ZodOptional<z.ZodBoolean>;
    anchorPoint: z.ZodOptional<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>;
    size: z.ZodOptional<z.ZodObject<{
        x: z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>;
        y: z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>;
    }, z.core.$strict>>;
    position: z.ZodOptional<z.ZodObject<{
        x: z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>;
        y: z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const exportSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    platform: z.ZodLiteral<"roblox">;
    captureId: z.ZodString;
    viewport: z.ZodObject<{
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    mapping: z.ZodDefault<z.ZodObject<{
        originX: z.ZodNumber;
        originY: z.ZodNumber;
        pixelsPerUnit: z.ZodNumber;
    }, z.core.$strict>>;
    nodes: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        parent: z.ZodNullable<z.ZodString>;
        class: z.ZodString;
        name: z.ZodOptional<z.ZodString>;
        rect: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            w: z.ZodNumber;
            h: z.ZodNumber;
        }, z.core.$strict>;
        visible: z.ZodDefault<z.ZodBoolean>;
        rotation: z.ZodOptional<z.ZodNumber>;
        clips: z.ZodOptional<z.ZodBoolean>;
        anchorPoint: z.ZodOptional<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>;
        size: z.ZodOptional<z.ZodObject<{
            x: z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>;
            y: z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>;
        }, z.core.$strict>>;
        position: z.ZodOptional<z.ZodObject<{
            x: z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>;
            y: z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type GameExport = z.infer<typeof exportSchema>;
type GameNode = z.infer<typeof nodeSchema>;
export declare const gameSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    reference: z.ZodObject<{
        image: z.ZodString;
        scale: z.ZodDefault<z.ZodNumber>;
        captureId: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    current: z.ZodObject<{
        image: z.ZodString;
        scale: z.ZodDefault<z.ZodNumber>;
        captureId: z.ZodOptional<z.ZodString>;
        export: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    pairs: z.ZodDefault<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        reference: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>;
        current: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>;
        node: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>>;
    auto: z.ZodDefault<z.ZodBoolean>;
    masks: z.ZodDefault<z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>>>;
    tolerance: z.ZodDefault<z.ZodNumber>;
    samples: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strict>;
export type GameSpec = z.infer<typeof gameSchema>;
/** Read and check an export: unique ids, known parents, no loops. */
export declare function parseExport(value: unknown): GameExport;
/** Where a node is drawn on the screenshot. The mapping already holds the inset, so it is added once. */
export declare const nodeBox: (n: GameNode, m: Mapping) => Rect | undefined;
export interface SizeSample {
    parent: number;
    child: number;
}
/**
 * Scale and offset of `child = parent * scale + offset` from sizes at different parent sizes. Two
 * samples give a guess; a third has to agree, or something else (a constraint) sets the size.
 */
export declare function inferAxis(samples: readonly SizeSample[], minSpan?: number): {
    scale: number;
    offset: number;
    confirmed: boolean;
} | {
    problem: string;
};
export interface GameResult {
    verdict: Verdict;
    unit: string;
    checks: Check[];
    /** What a node's size follows from, when several exports were given. */
    sizes: {
        node: string;
        axis: "x" | "y";
        rule: string;
    }[];
    evidence: string[];
    notes: string[];
}
export declare function inspectGame(ctx: CheckContext, spec: GameSpec): Promise<GameResult>;
export {};
