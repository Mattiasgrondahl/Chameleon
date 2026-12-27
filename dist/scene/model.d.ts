import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import type { Rect } from "../types.js";
import { type Blob, type Extent, type Mask, type SceneOutcome } from "./common.js";
export declare const modelSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    op: z.ZodLiteral<"model">;
    subject: z.ZodDefault<z.ZodString>;
    unit: z.ZodDefault<z.ZodString>;
    views: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        projection: z.ZodOptional<z.ZodEnum<{
            orthographic: "orthographic";
            perspective: "perspective";
        }>>;
        yaw: z.ZodOptional<z.ZodNumber>;
        pitch: z.ZodDefault<z.ZodNumber>;
        pixelsPerUnit: z.ZodOptional<z.ZodNumber>;
        reference: z.ZodOptional<z.ZodObject<{
            image: z.ZodString;
            foreground: z.ZodOptional<z.ZodUnion<readonly [z.ZodEnum<{
                alpha: "alpha";
                dark: "dark";
                light: "light";
                polygon: "polygon";
            }>, z.ZodObject<{
                color: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
                tolerance: z.ZodDefault<z.ZodNumber>;
            }, z.core.$strict>]>>;
            polygon: z.ZodOptional<z.ZodArray<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>>;
            pixelsPerUnit: z.ZodOptional<z.ZodNumber>;
            origin: z.ZodOptional<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
            }, z.core.$strict>>;
            markers: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
            }, z.core.$strict>>>;
            pose: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
        current: z.ZodOptional<z.ZodObject<{
            image: z.ZodString;
            foreground: z.ZodOptional<z.ZodUnion<readonly [z.ZodEnum<{
                alpha: "alpha";
                dark: "dark";
                light: "light";
                polygon: "polygon";
            }>, z.ZodObject<{
                color: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
                tolerance: z.ZodDefault<z.ZodNumber>;
            }, z.core.$strict>]>>;
            polygon: z.ZodOptional<z.ZodArray<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>>;
            pixelsPerUnit: z.ZodOptional<z.ZodNumber>;
            origin: z.ZodOptional<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
            }, z.core.$strict>>;
            markers: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
            }, z.core.$strict>>>;
            pose: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    required: z.ZodOptional<z.ZodArray<z.ZodString>>;
    confirm: z.ZodDefault<z.ZodArray<z.ZodString>>;
    parts: z.ZodDefault<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        color: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
        tolerance: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>>;
    tolerancePx: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type ModelSpec = z.infer<typeof modelSchema>;
type Axis = "width" | "depth" | "height";
/** Which size of the object a view shows along the picture, when it looks straight along an axis. */
export declare function axesOf(yaw: number | undefined, pitch: number): {
    x?: Axis;
    y?: Axis;
};
/** How wide a box looks, px, in a level orthographic view turned by `yaw` degrees. */
export declare function boxProjection(width: number, depth: number, yaw: number, pixelsPerUnit: number): number | undefined;
interface Fit {
    sx: number;
    sy: number;
    dx: number;
    dy: number;
    /** none: as rendered. moved: shifted only. stretched: also resized. mirrored: flipped left to right first. */
    kind: "none" | "moved" | "stretched" | "mirrored";
}
/** The mask after x' = x * sx + dx, y' = y * sy + dy, on a canvas of the given size (nearest pixel). */
export declare function transform(m: Mask, f: Pick<Fit, "sx" | "sy" | "dx" | "dy">, width: number, height: number): Mask;
export interface Residual extends Blob {
    kind: "missing" | "extra";
}
/** Where two outlines are further apart than the tolerance: connected areas, largest first. */
export declare function residuals(ref: Mask, cur: Mask, tolerance: number): {
    list: Residual[];
    median: number;
    p95: number;
};
export interface ShapeDiff {
    ref: Extent;
    cur: Extent;
    /** As rendered, nothing lined up. Undefined when the pictures do not share a grid. */
    rawIou?: number;
    fit: Fit;
    fitIou: number;
    /** What is left after the fit. Without one that helps, this is the raw difference. */
    left: Residual[];
    medianPx: number;
    p95Px: number;
    /** The shift of the whole subject, px: only where both edges moved the same way. */
    shift: {
        x: number;
        y: number;
    };
}
/** Compare two masks on one grid. `shared` is false when their places in the picture mean nothing. */
export declare function compareShapes(ref: Mask, cur: Mask, tolerance: number, shared?: boolean): ShapeDiff | undefined;
/** Where in the subject a region lies, in words. */
export declare function whereIn(whole: Rect, r: Rect): string;
/** How much larger the marked points lie apart now, and how sure that is. Two points are enough, far apart. */
export declare function markerScale(ref: Record<string, {
    x: number;
    y: number;
}> | undefined, cur: Record<string, {
    x: number;
    y: number;
}> | undefined): {
    scale: number;
    error: number;
    count: number;
} | undefined;
export declare function inspectModel(ctx: CheckContext, spec: ModelSpec): Promise<SceneOutcome>;
export interface AxisSize {
    part?: string;
    axis: Axis;
    /** Not rounded: a small thing in a large unit would lose its size. */
    value: number;
    reference: number;
    unit: string;
    /** Less than this cannot be told apart, in the same unit. */
    slack: number;
    /** One px of the coarser picture, in the same unit. */
    px: number;
    digits: number;
    fits: boolean;
    /** Views it was read in. */
    views: string[];
}
export {};
