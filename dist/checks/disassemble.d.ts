import { z } from "zod";
import type { RawImage } from "../compare.js";
import type { Rect } from "../types.js";
import { type CheckContext } from "./page.js";
export declare const disassembleSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    image: z.ZodString;
    scale: z.ZodDefault<z.ZodNumber>;
    crop: z.ZodOptional<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>>;
    maxRegions: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type DisassembleSpec = z.infer<typeof disassembleSchema>;
export interface Region {
    id: string;
    box: Rect;
    color: string;
    /** The smallest region that holds it. A guess from where it lies, not from code. */
    parent?: string;
    /** Not one flat colour (a gradient, a picture). */
    varied?: boolean;
    /** Why the outline may be wrong. */
    uncertain?: string;
}
export interface RegionGroup {
    /** Regions that look like repeats: same size, evenly spaced. */
    members: string[];
    rows: number;
    columns: number;
    width: number;
    height: number;
    gapX?: number;
    gapY?: number;
    /** What is inside or how it is filled differs between them. */
    differs: boolean;
}
export interface Breakdown {
    size: {
        width: number;
        height: number;
    };
    background: string;
    regions: Region[];
    groups: RegionGroup[];
    hints: string[];
    truncated: boolean;
}
/** Split an image into nested boxes and repeated cells. */
export declare function breakDown(img: RawImage, max?: number): Breakdown;
export declare function disassemble(ctx: CheckContext, spec: DisassembleSpec): Promise<Breakdown & {
    evidence: string[];
    notes: string[];
}>;
/** Part of an image as an image of its own. */
export declare function cropImage(img: RawImage, box: Rect): RawImage;
