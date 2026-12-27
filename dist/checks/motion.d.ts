import { z } from "zod";
import type { RawImage } from "../compare.js";
import type { Rect } from "../types.js";
import { type CheckContext } from "./page.js";
import { type Check, type Verdict } from "./verdict.js";
declare const PROPS: readonly ["width", "height", "centerX", "centerY"];
type Prop = (typeof PROPS)[number];
export declare const motionSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    trigger: z.ZodOptional<z.ZodString>;
    reference: z.ZodUnion<readonly [z.ZodObject<{
        points: z.ZodArray<z.ZodObject<{
            t: z.ZodNumber;
            box: z.ZodNullable<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
    }, z.core.$strict>, z.ZodObject<{
        frames: z.ZodArray<z.ZodObject<{
            t: z.ZodNumber;
            image: z.ZodString;
        }, z.core.$strict>>;
        start: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>;
        scale: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>]>;
    current: z.ZodUnion<readonly [z.ZodObject<{
        points: z.ZodArray<z.ZodObject<{
            t: z.ZodNumber;
            box: z.ZodNullable<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
    }, z.core.$strict>, z.ZodObject<{
        frames: z.ZodArray<z.ZodObject<{
            t: z.ZodNumber;
            image: z.ZodString;
        }, z.core.$strict>>;
        start: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>;
        scale: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>]>;
    properties: z.ZodDefault<z.ZodArray<z.ZodEnum<{
        centerX: "centerX";
        centerY: "centerY";
        height: "height";
        width: "width";
    }>>>;
    tolerance: z.ZodDefault<z.ZodNumber>;
    maxGapMs: z.ZodDefault<z.ZodNumber>;
    dwellMs: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type MotionSpec = z.infer<typeof motionSchema>;
export interface MotionPoint {
    t: number;
    value: number | null;
}
/** The value at `t` between two neighbouring samples. Null outside them, across a lost sample or a long gap. */
export declare function sampleBetween(a: MotionPoint, b: MotionPoint, t: number, maxGap: number): number | null;
export declare function valueAt(curve: readonly MotionPoint[], t: number, maxGap: number): number | null;
export interface Shape {
    /** It starts to change somewhere in this time span. Undefined: it never changes. */
    onset?: [number, number];
    start: number;
    final: number;
    /** The value furthest from the start, and when it was sampled. */
    peak: {
        value: number;
        t: number;
    };
    /** How far it goes past its final value. */
    overshoot: number;
    /** From when it stays at its final value. Undefined: the clip ends before that is certain. */
    settledAt?: number;
}
/** Key moments of one curve, as far as its samples show them. */
export declare function shapeOf(curve: readonly MotionPoint[], noise: number, dwell: number): Shape | undefined;
export interface CurveDifference {
    value: number;
    t: number;
    reference: number;
    current: number;
}
/** The largest difference at any time both curves were seen. */
export declare function largestDifference(a: readonly MotionPoint[], b: readonly MotionPoint[], maxGap: number): {
    worst?: CurveDifference;
    coverage: number;
    unseen: boolean;
};
interface Track {
    points: {
        t: number;
        box: Rect | null;
    }[];
    lost: {
        t: number;
        why: string;
    }[];
}
/**
 * Follow a filled box from frame to frame: in each frame, the area of its colour near its last place.
 * Two areas that fit about as well, or a jump, mark the frame as lost. It never moves on to a look-alike.
 */
export declare function followBox(frames: readonly {
    t: number;
    image: RawImage;
}[], start: Rect): Track;
export interface MotionResult {
    verdict: Verdict;
    checks: Check[];
    curves: {
        property: Prop;
        reference?: Shape;
        current?: Shape;
        worst?: CurveDifference;
        coverage: number;
    }[];
    evidence: string[];
    notes: string[];
}
export declare function inspectMotion(ctx: CheckContext, spec: MotionSpec): Promise<MotionResult>;
export {};
