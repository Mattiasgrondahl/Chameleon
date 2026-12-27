import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { type RawImage } from "../compare.js";
import { type FrontResult } from "./result.js";
import { type SpecOf } from "./specs.js";
export declare const LIBRARY_FILE = "design-checks/library.json";
export declare const librarySchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    entries: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        role: z.ZodString;
        theme: z.ZodOptional<z.ZodString>;
        states: z.ZodOptional<z.ZodArray<z.ZodString>>;
        lock: z.ZodString;
        item: z.ZodOptional<z.ZodString>;
        revision: z.ZodNumber;
        digest: z.ZodString;
        note: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare function library(ctx: CheckContext, s: SpecOf<"library">): Promise<FrontResult>;
/** The colours that fill most of a picture, most first. Edges of letters and gradients give many small ones, which are left out. */
export declare function mainColours(i: RawImage): {
    color: string;
    share: number;
}[];
