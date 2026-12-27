import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { type Check, type Verdict } from "../checks/verdict.js";
import type { Rect } from "../types.js";
export declare const finite: z.ZodNumber;
export declare const idSchema: z.ZodString;
/** A unit is only a word in a sentence: never a path, a tag or an instruction. */
export declare const unitSchema: z.ZodString;
export declare const pointSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
}, z.core.$strict>;
export declare const colorSchema: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
/** One measured value next to the value it should have. `delta` is always current minus reference. */
export interface Quantity {
    value: number;
    reference: number;
    delta: number;
    unit: string;
    /** How far the measurement itself may be off, in the same unit. */
    error?: number;
    /** Time in ms, for a sequence. */
    t?: number;
}
export interface SceneCheck extends Check {
    q?: Quantity;
    view?: string;
    /** A check that was held back from the search for a cause, to confirm the result on its own. */
    reserved?: boolean;
}
/**
 * A possible reason for what was measured.
 * measured: the inputs leave no other reading. likely: one other reading is less plausible.
 * possible: the inputs cannot tell it from the alternatives.
 */
export interface Cause {
    what: string;
    basis: "measured" | "likely" | "possible";
    because: string;
    /** What would explain it as well. */
    or?: string[];
    /** The cheapest thing that would tell them apart, or confirm it. */
    test?: string;
    /** A bounded change to try, for whoever edits the scene. This tool changes nothing. */
    change?: {
        control: string;
        from: number;
        to: number;
        unit: string;
    };
}
/** Pictures to flick through in the report: views of one thing, or frames of a clip. */
export interface Film {
    title: string;
    frames: {
        label: string;
        evidence: string;
    }[];
    /** The one shown first. */
    start?: number;
}
export interface SceneOutcome {
    verdict: Verdict;
    headline: string;
    checks: SceneCheck[];
    /** Best supported first. */
    causes: Cause[];
    /** Inputs that are missing and would settle something. */
    missing: string[];
    evidence: string[];
    notes: string[];
    films?: Film[];
    /** Everything measured. It goes to the result file and the report, never into a tool's reply. */
    data: Record<string, unknown>;
}
export declare const verdictOf: (checks: readonly SceneCheck[]) => Verdict;
export declare const round3: (n: number) => number;
export declare const quantity: (value: number, reference: number, unit: string, more?: Partial<Quantity>) => Quantity;
export declare const signed: (n: number, digits?: number) => string;
/** The value below which a share `q` of the list lies, between neighbours by a straight line. */
export declare function quantile(list: readonly number[], q: number): number | undefined;
export declare const median: (list: readonly number[]) => number | undefined;
/** Pixels as stored, with their transparency. A design is flattened on white; a mask must not be. */
export interface Raster {
    width: number;
    height: number;
    /** RGBA, not premultiplied, sRGB-coded as in the file. */
    data: Uint8Array;
    /** At least one pixel is see-through. */
    transparent: boolean;
}
export declare const MAX_RASTER_PIXELS = 16000000;
export declare function loadRaster(ctx: Pick<CheckContext, "readPath">, path: string, label: string): Promise<Raster>;
/** One value per pixel: 1 belongs to the subject. */
export interface Mask {
    width: number;
    height: number;
    bits: Uint8Array;
    /** The polygon cut through the subject, so part of it is not in the mask. */
    trimmed?: boolean;
}
/**
 * What counts as the subject. Transparency is not proof of it (smoke, glass and shadows are see-through
 * too), so an opaque picture always needs one of the other rules.
 */
export declare const foregroundSchema: z.ZodUnion<readonly [z.ZodEnum<{
    alpha: "alpha";
    dark: "dark";
    light: "light";
    polygon: "polygon";
}>, z.ZodObject<{
    color: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
    tolerance: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>]>;
export type Foreground = z.infer<typeof foregroundSchema>;
export declare const polygonSchema: z.ZodArray<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>;
export type Polygon = z.infer<typeof polygonSchema>;
export declare function maskFrom(r: Raster, rule: Foreground | undefined, label: string, polygon?: Polygon): Mask;
/** The mask without groups smaller than `minArea` px: stray pixels would move its bounds. Undefined when nothing else is there. */
export declare function withoutSpecks(m: Mask, minArea: number): {
    mask: Mask;
    specks: number;
} | undefined;
export interface Extent extends Rect {
    /** Pixels that belong to the subject. */
    area: number;
    centerX: number;
    centerY: number;
}
/** Bounds, area and centre of mass. Undefined for an empty mask: nothing was seen, which is not a match. */
export declare function extentOf(m: Mask): Extent | undefined;
/** The subject touches the edge of its picture, so part of it may lie outside. */
export declare const touchesEdge: (m: Mask, e: Rect) => boolean;
/** Shared area over joined area. Undefined when both are empty or their sizes differ. */
export declare function overlap(a: Mask, b: Mask): number | undefined;
/** Distance of every pixel to the nearest set pixel, px (two passes with weights 3 and 4: up to 8% off). */
export declare function distanceTo(m: Mask): Float32Array;
export interface Blob extends Rect {
    area: number;
}
/** Connected groups of set pixels (sides and corners), largest first. */
export declare function blobs(m: Mask, minArea?: number): Blob[];
/** An sRGB channel (0 to 255) as linear light (0 to 1). */
export declare function toLinear(v: number): number;
/** Relative luminance (Rec. 709) of an sRGB pixel with whole channel values, 0 to 1. */
export declare const luminance: (r: number, g: number, b: number) => number;
/** Colours that stay apart for people who do not see red and green well, on a light and on a dark page. */
export declare const TINT: {
    readonly both: readonly [148, 156, 168];
    readonly missing: readonly [0, 114, 230];
    readonly extra: readonly [235, 120, 0];
};
export declare function svgPicture(width: number, height: number, body: string): Promise<Buffer>;
export declare const svgText: (x: number, y: number, s: string, o?: {
    size?: number;
    color?: string;
    bold?: boolean;
    anchor?: "start" | "middle" | "end";
}) => string;
/** Reference and current masks on top of each other, with what is missing and what is too much in their own colours. */
export declare function maskOverlay(ref: Mask, cur: Mask, crop: Rect, title: string): Promise<Buffer>;
export interface CurvePoint {
    t: number;
    value: number | null;
}
/** Two curves over time: the reference solid, the current one dashed. A gap in the samples is a gap in the line. */
export declare function curvePicture(o: {
    title: string;
    unit: string;
    reference: readonly CurvePoint[];
    current: readonly CurvePoint[];
    marks?: {
        t: number;
        label: string;
    }[];
}): Promise<Buffer>;
/** Two pictures of the same moment or view next to each other, at one scale, with a line of text above each. */
export declare function pairPicture(a: {
    label: string;
    raster?: Raster;
}, b: {
    label: string;
    raster?: Raster;
}, marks?: {
    box: Rect;
    label?: string;
}[], maxSide?: number): Promise<Buffer>;
