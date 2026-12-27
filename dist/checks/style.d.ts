import { z } from "zod";
import type { RawImage } from "../compare.js";
import type { Rect } from "../types.js";
import { type CheckContext } from "./page.js";
import { type Check, type Verdict } from "./verdict.js";
export declare const styleSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    version: z.ZodLiteral<1>;
    action: z.ZodLiteral<"propose">;
    name: z.ZodString;
    screens: z.ZodArray<z.ZodObject<{
        image: z.ZodString;
        scale: z.ZodDefault<z.ZodNumber>;
        theme: z.ZodDefault<z.ZodString>;
        regions: z.ZodArray<z.ZodObject<{
            role: z.ZodString;
            variant: z.ZodDefault<z.ZodString>;
            state: z.ZodDefault<z.ZodString>;
            box: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    tolerance: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>, z.ZodObject<{
    version: z.ZodLiteral<1>;
    action: z.ZodLiteral<"check">;
    name: z.ZodString;
    screen: z.ZodObject<{
        image: z.ZodString;
        scale: z.ZodDefault<z.ZodNumber>;
        theme: z.ZodDefault<z.ZodString>;
        regions: z.ZodArray<z.ZodObject<{
            role: z.ZodString;
            variant: z.ZodDefault<z.ZodString>;
            state: z.ZodDefault<z.ZodString>;
            box: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>;
        }, z.core.$strict>>;
    }, z.core.$strict>;
}, z.core.$strict>], "action">;
export type StyleSpec = z.infer<typeof styleSchema>;
/** What is measured of one region. A value that cannot be told from the picture is left out. */
export interface Traits {
    fill?: string;
    paddingX?: number;
    paddingY?: number;
    height: number;
    radius?: number;
}
declare const ruleSchema: z.ZodObject<{
    key: z.ZodString;
    trait: z.ZodEnum<{
        fill: "fill";
        height: "height";
        paddingX: "paddingX";
        paddingY: "paddingY";
        radius: "radius";
    }>;
    value: z.ZodUnion<readonly [z.ZodNumber, z.ZodString]>;
    tolerance: z.ZodNumber;
    support: z.ZodNumber;
    sources: z.ZodArray<z.ZodObject<{
        image: z.ZodString;
        value: z.ZodUnion<readonly [z.ZodNumber, z.ZodString]>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type Rule = z.infer<typeof ruleSchema>;
/** Measure one region: the flat fill away from its edges, and how far its content keeps from them. */
export declare function measureRegion(img: RawImage, box: Rect, radii?: "css" | "edge"): Traits;
interface Sample {
    image: string;
    digest: string;
    traits: Traits;
}
/** Rules from samples: one vote per screen, and only where the screens agree. */
export declare function deriveRules(samples: ReadonlyMap<string, readonly Sample[]>, tolerance: number): {
    rules: Rule[];
    unresolved: string[];
};
export interface StyleResult {
    verdict: Verdict;
    mode: "checked" | "proposed";
    checks: Check[];
    rules?: Rule[];
    unresolved?: string[];
    approveWith?: string;
    revision?: number;
    evidence: string[];
    notes: string[];
}
export declare function visualStyle(ctx: CheckContext, spec: StyleSpec): Promise<StyleResult>;
export {};
