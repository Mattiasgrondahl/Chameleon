import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { type Raster, type SceneOutcome } from "./common.js";
import { type Display } from "./light.js";
export declare const materialSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    op: z.ZodLiteral<"material">;
    display: z.ZodOptional<z.ZodEnum<{
        linear: "linear";
        srgb: "srgb";
        "tone-mapped": "tone-mapped";
    }>>;
    unit: z.ZodDefault<z.ZodString>;
    setups: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        light: z.ZodOptional<z.ZodString>;
        reference: z.ZodObject<{
            image: z.ZodString;
            swatch: z.ZodOptional<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>;
            covered: z.ZodDefault<z.ZodArray<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>>;
            card: z.ZodOptional<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>;
            ball: z.ZodOptional<z.ZodUnion<readonly [z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                r: z.ZodNumber;
            }, z.core.$strict>, z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>]>>;
            control: z.ZodOptional<z.ZodUnion<readonly [z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                r: z.ZodNumber;
            }, z.core.$strict>, z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>]>>;
            unlit: z.ZodDefault<z.ZodBoolean>;
            pxPerUnit: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>;
        current: z.ZodObject<{
            image: z.ZodString;
            swatch: z.ZodOptional<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>;
            covered: z.ZodDefault<z.ZodArray<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>>;
            card: z.ZodOptional<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>;
            ball: z.ZodOptional<z.ZodUnion<readonly [z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                r: z.ZodNumber;
            }, z.core.$strict>, z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>]>>;
            control: z.ZodOptional<z.ZodUnion<readonly [z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                r: z.ZodNumber;
            }, z.core.$strict>, z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>]>>;
            unlit: z.ZodDefault<z.ZodBoolean>;
            pxPerUnit: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>;
    }, z.core.$strict>>;
    need: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        colour: "colour";
        finish: "finish";
        pattern: "pattern";
        relief: "relief";
    }>>>;
    tolerances: z.ZodPrefault<z.ZodObject<{
        colour: z.ZodDefault<z.ZodNumber>;
        period: z.ZodDefault<z.ZodNumber>;
        width: z.ZodDefault<z.ZodNumber>;
        relief: z.ZodDefault<z.ZodNumber>;
        angleDeg: z.ZodDefault<z.ZodNumber>;
        stops: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type MaterialSpec = z.infer<typeof materialSchema>;
/** A swatch on a grid of at most 1024 px a side, as log light: shading that multiplies becomes something that adds. */
interface Field {
    w: number;
    h: number;
    /** Picture px per grid px. */
    f: number;
    log: Float32Array[];
    lin: Float32Array[];
    ok: Uint8Array;
    /** Share of the open px that are burnt out. */
    clipped: number;
}
export interface Axis {
    kind: "even" | "irregular" | "regular";
    /** px of the picture. */
    period?: number;
    /** How far the period may be off, px: a part of a px, shared by all the repeats it was read over. */
    error: number;
    /** Other distances that nearly fit, px. */
    also: number[];
    score: number;
    /** Share of the lines that are not even, and of the places on those lines that show the repeat. */
    lines: number;
    share: number;
    curve: {
        x: number;
        y: number;
    }[];
}
/**
 * Distance between repeats along rows (or columns). Every line is held against itself moved by each lag,
 * and a middle result of all lines counts. So an object over some lines, or a slanted pattern, does no harm.
 */
export declare function repeatOf(field: Pick<Field, "w" | "h" | "f" | "log" | "ok">, along: "x" | "y"): Axis;
/** Difference of two directions that have no front end, -90 to 90. */
export declare const turnBetween: (now: number, ref: number) => number;
export interface Gloss {
    /** No highlight stands out from the ball. */
    none?: boolean;
    clipped: boolean;
    /** Radius of the area above half the peak, and of half of its light. Shares of the ball's radius. */
    width: number;
    halfEnergy: number;
    peak: number;
    energy: number;
    /** From the centre of the ball, in shares of its radius. y points down. */
    x: number;
    y: number;
    profile: {
        x: number;
        y: number;
    }[];
    r: number;
}
type Ball = {
    x: number;
    y: number;
    r: number;
};
/** The highlight of a ball: what is left of one channel once the even shading of the ball is taken away. */
export declare function glossOf(r: Raster, b: Ball, channel: number, label: string, display?: Display): Gloss;
export declare function inspectMaterial(ctx: CheckContext, spec: MaterialSpec): Promise<SceneOutcome>;
export {};
