import { z } from "zod";
import { type Check, type Verdict } from "./verdict.js";
declare const frame: z.ZodObject<{
    t: z.ZodOptional<z.ZodNumber>;
    width: z.ZodNumber;
    height: z.ZodNumber;
    active: z.ZodOptional<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>>;
    subject: z.ZodOptional<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>>;
    anchors: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
    }, z.core.$strict>>>;
    horizon: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type SceneFrame = z.infer<typeof frame>;
export declare const sceneSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    reference: z.ZodUnion<readonly [z.ZodObject<{
        t: z.ZodOptional<z.ZodNumber>;
        width: z.ZodNumber;
        height: z.ZodNumber;
        active: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>;
        subject: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>;
        anchors: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strict>>>;
        horizon: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodArray<z.ZodObject<{
        t: z.ZodOptional<z.ZodNumber>;
        width: z.ZodNumber;
        height: z.ZodNumber;
        active: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>;
        subject: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>;
        anchors: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strict>>>;
        horizon: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>]>;
    current: z.ZodUnion<readonly [z.ZodObject<{
        t: z.ZodOptional<z.ZodNumber>;
        width: z.ZodNumber;
        height: z.ZodNumber;
        active: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>;
        subject: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>;
        anchors: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strict>>>;
        horizon: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodArray<z.ZodObject<{
        t: z.ZodOptional<z.ZodNumber>;
        width: z.ZodNumber;
        height: z.ZodNumber;
        active: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>;
        subject: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, z.core.$strict>>;
        anchors: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strict>>>;
        horizon: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>]>;
    tolerance: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type SceneSpec = z.infer<typeof sceneSchema>;
export interface Framing {
    aspect: number;
    /** All in percent of the active picture. */
    subjectWidth?: number;
    centerX?: number;
    centerY?: number;
    /** Space above the subject. */
    headroom?: number;
    horizon?: number;
    cut?: boolean;
    distances: Record<string, number>;
}
export declare function framing(f: SceneFrame): Framing;
export interface SceneResult {
    verdict: Verdict;
    checks: Check[];
    /** The frame that is furthest off, for a sequence. */
    worst?: string;
    notes: string[];
}
export declare function inspectScene(spec: SceneSpec): SceneResult;
export {};
