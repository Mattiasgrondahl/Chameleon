import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import type { Rect } from "../types.js";
import { pointSchema, type Raster, type SceneOutcome } from "./common.js";
export type RGB = [number, number, number];
type Point = z.infer<typeof pointSchema>;
export declare const boxSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
    width: z.ZodNumber;
    height: z.ZodNumber;
}, z.core.$strict>;
/** srgb: plain sRGB code of linear light. linear: stored values are light already. tone-mapped: a curve was applied first. */
export declare const displaySchema: z.ZodEnum<{
    linear: "linear";
    srgb: "srgb";
    "tone-mapped": "tone-mapped";
}>;
export type Display = z.infer<typeof displaySchema>;
export declare const lightSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    op: z.ZodLiteral<"light">;
    display: z.ZodOptional<z.ZodEnum<{
        linear: "linear";
        srgb: "srgb";
        "tone-mapped": "tone-mapped";
    }>>;
    reference: z.ZodObject<{
        image: z.ZodString;
    }, z.core.$strict>;
    current: z.ZodObject<{
        image: z.ZodString;
    }, z.core.$strict>;
    patches: z.ZodDefault<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        role: z.ZodEnum<{
            background: "background";
            far: "far";
            highlight: "highlight";
            lit: "lit";
            near: "near";
            neutral: "neutral";
            other: "other";
            shade: "shade";
            subject: "subject";
            unlit: "unlit";
        }>;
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
    }, z.core.$strict>>>;
    shadow: z.ZodOptional<z.ZodObject<{
        reference: z.ZodObject<{
            contact: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
            }, z.core.$strict>;
            tip: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
            }, z.core.$strict>;
            edge: z.ZodOptional<z.ZodObject<{
                from: z.ZodObject<{
                    x: z.ZodNumber;
                    y: z.ZodNumber;
                }, z.core.$strict>;
                to: z.ZodObject<{
                    x: z.ZodNumber;
                    y: z.ZodNumber;
                }, z.core.$strict>;
            }, z.core.$strict>>;
        }, z.core.$strict>;
        current: z.ZodObject<{
            contact: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
            }, z.core.$strict>;
            tip: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
            }, z.core.$strict>;
            edge: z.ZodOptional<z.ZodObject<{
                from: z.ZodObject<{
                    x: z.ZodNumber;
                    y: z.ZodNumber;
                }, z.core.$strict>;
                to: z.ZodObject<{
                    x: z.ZodNumber;
                    y: z.ZodNumber;
                }, z.core.$strict>;
            }, z.core.$strict>>;
        }, z.core.$strict>;
    }, z.core.$strict>>;
    tolerances: z.ZodPrefault<z.ZodObject<{
        stops: z.ZodDefault<z.ZodNumber>;
        tint: z.ZodDefault<z.ZodNumber>;
        angleDeg: z.ZodDefault<z.ZodNumber>;
        length: z.ZodDefault<z.ZodNumber>;
        edgePx: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type LightSpec = z.infer<typeof lightSchema>;
export declare const decoder: (display: Display | undefined) => (v: number) => number;
export declare const lum: (c: RGB) => number;
/** Linear light as a colour for a report picture. */
export declare const cssOf: (c: RGB) => string;
/** How many stops brighter `current` is. Undefined for no light at all: zero has no ratio. */
export declare function stopDifference(current: number, reference: number): number | undefined;
/** How far rounding to whole channel values may move a level, in stops. */
export declare function roundingStops(level: number, display?: Display): number;
/** The shares of red, green and blue: a colour without its brightness. */
export declare function chroma(c: RGB): RGB;
/** The direction of a colour change in one word. */
export declare function tintWord(from: RGB, to: RGB): string;
export interface Patch {
    /** Median of each channel, linear light, 0 to 1. */
    rgb: RGB;
    /** Luminance below which 5, 25, 50, 75 and 95 percent of the pixels lie. */
    q: [number, number, number, number, number];
    /** The darkest and the brightest pixel, luminance. */
    ends: [number, number];
    clipped: number;
    black: number;
    contrast: number;
    /** Share of pixels that are not see-through. */
    seen: number;
}
export declare function measurePatch(r: Raster, box: Rect, label: string, display?: Display): Patch;
/** From this share on, the middle of a patch says more about the limit of the display than about the light. */
export declare const TOO_MANY_CLIPPED = 0.25;
export interface Edge {
    /** Distance between 10 and 90 percent of the step, px, at a right angle to the edge. */
    width?: number;
    error: number;
    why?: string;
    /** Middle profile, 0 to 1, for the picture. */
    profile: {
        x: number;
        y: number;
    }[];
    /** Light on the dark and on the bright side of the step, and how well the cuts agree on their ratio, stops. */
    sides: [number, number, number];
}
/** The width of a light-dark edge from several parallel cuts. */
export declare function edgeWidth(r: Raster, from: Point, to: Point, display?: Display): Edge;
/** Lines over a plain axis, for profiles across an edge or a highlight. */
export declare function linePicture(o: {
    title: string;
    x: string;
    reference: {
        x: number;
        y: number;
    }[];
    current: {
        x: number;
        y: number;
    }[];
}): Promise<Buffer>;
export declare const sayStops: (s: number) => string;
export declare function inspectLight(ctx: CheckContext, spec: LightSpec): Promise<SceneOutcome>;
/** The shifts only rise, or only fall, from the darkest patch to the brightest: the mark of a curve. */
export declare function follows(list: readonly {
    level: number;
    s: number;
}[], slack: number): boolean;
export {};
