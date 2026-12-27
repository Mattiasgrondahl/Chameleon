import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { type SceneOutcome } from "../scene/common.js";
import { type Clock, type VideoSource } from "./open.js";
export declare const compareSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    op: z.ZodLiteral<"compare">;
    reference: z.ZodObject<{
        video: z.ZodUnion<readonly [z.ZodString, z.ZodObject<{
            frames: z.ZodArray<z.ZodObject<{
                t: z.ZodNumber;
                image: z.ZodString;
            }, z.core.$strict>>;
        }, z.core.$strict>, z.ZodObject<{
            folder: z.ZodString;
            fps: z.ZodNumber;
        }, z.core.$strict>]>;
        range: z.ZodOptional<z.ZodObject<{
            from: z.ZodOptional<z.ZodNumber>;
            to: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    current: z.ZodObject<{
        video: z.ZodUnion<readonly [z.ZodString, z.ZodObject<{
            frames: z.ZodArray<z.ZodObject<{
                t: z.ZodNumber;
                image: z.ZodString;
            }, z.core.$strict>>;
        }, z.core.$strict>, z.ZodObject<{
            folder: z.ZodString;
            fps: z.ZodNumber;
        }, z.core.$strict>]>;
        range: z.ZodOptional<z.ZodObject<{
            from: z.ZodOptional<z.ZodNumber>;
            to: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    things: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        reference: z.ZodObject<{
            box: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>;
            at: z.ZodOptional<z.ZodNumber>;
            mode: z.ZodDefault<z.ZodEnum<{
                auto: "auto";
                color: "color";
                pattern: "pattern";
            }>>;
        }, z.core.$strict>;
        current: z.ZodObject<{
            box: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>;
            at: z.ZodOptional<z.ZodNumber>;
            mode: z.ZodDefault<z.ZodEnum<{
                auto: "auto";
                color: "color";
                pattern: "pattern";
            }>>;
        }, z.core.$strict>;
    }, z.core.$strict>>>;
    align: z.ZodDefault<z.ZodEnum<{
        "first-change": "first-change";
        start: "start";
        stretch: "stretch";
    }>>;
    offsetMs: z.ZodOptional<z.ZodNumber>;
    effects: z.ZodOptional<z.ZodObject<{
        region: z.ZodOptional<z.ZodObject<{
            reference: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>;
            current: z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>;
        }, z.core.$strict>>;
        plate: z.ZodOptional<z.ZodObject<{
            reference: z.ZodNumber;
            current: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    camera: z.ZodDefault<z.ZodBoolean>;
    ignore: z.ZodDefault<z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>>>;
    tolerance: z.ZodPrefault<z.ZodObject<{
        timeMs: z.ZodOptional<z.ZodNumber>;
        distance: z.ZodDefault<z.ZodNumber>;
        directionDeg: z.ZodDefault<z.ZodNumber>;
        shape: z.ZodDefault<z.ZodNumber>;
        path: z.ZodDefault<z.ZodNumber>;
        scale: z.ZodDefault<z.ZodNumber>;
        brightness: z.ZodDefault<z.ZodNumber>;
        pixels: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>;
    seconds: z.ZodDefault<z.ZodNumber>;
    loop: z.ZodDefault<z.ZodBoolean>;
}, z.core.$strict>;
export type CompareSpec = z.output<typeof compareSchema>;
export declare function compareClips(ctx: Pick<CheckContext, "outDir">, ref: VideoSource, cur: VideoSource, spec: CompareSpec, clock: Clock): Promise<SceneOutcome>;
