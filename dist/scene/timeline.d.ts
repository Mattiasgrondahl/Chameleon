import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { type Film, type SceneOutcome } from "./common.js";
import { type LoadedExport, type SceneFrameFile } from "./export.js";
export declare const timelineSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    op: z.ZodLiteral<"timeline">;
    reference: z.ZodUnion<readonly [z.ZodObject<{
        file: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        version: z.ZodLiteral<1>;
        kind: z.ZodLiteral<"scene-export">;
        source: z.ZodDefault<z.ZodObject<{
            app: z.ZodOptional<z.ZodString>;
            appVersion: z.ZodOptional<z.ZodString>;
            renderer: z.ZodOptional<z.ZodString>;
            seed: z.ZodOptional<z.ZodNumber>;
            samples: z.ZodOptional<z.ZodNumber>;
            display: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
        unit: z.ZodDefault<z.ZodString>;
        coordinates: z.ZodDefault<z.ZodObject<{
            up: z.ZodEnum<{
                "+Y": "+Y";
                "+Z": "+Z";
            }>;
            handedness: z.ZodEnum<{
                left: "left";
                right: "right";
            }>;
        }, z.core.$strict>>;
        picture: z.ZodOptional<z.ZodObject<{
            width: z.ZodNumber;
            height: z.ZodNumber;
            active: z.ZodOptional<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>;
            pixelAspect: z.ZodDefault<z.ZodNumber>;
        }, z.core.$strict>>;
        clock: z.ZodDefault<z.ZodNullable<z.ZodString>>;
        camera: z.ZodOptional<z.ZodObject<{
            projection: z.ZodEnum<{
                orthographic: "orthographic";
                perspective: "perspective";
            }>;
            looksAlong: z.ZodDefault<z.ZodEnum<{
                "+Z": "+Z";
                "-Z": "-Z";
            }>>;
            fovAxis: z.ZodDefault<z.ZodEnum<{
                horizontal: "horizontal";
                vertical: "vertical";
            }>>;
            samples: z.ZodArray<z.ZodObject<{
                t: z.ZodNumber;
                position: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
                rotation: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
                fov: z.ZodOptional<z.ZodNumber>;
                unitsHigh: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
        cuts: z.ZodDefault<z.ZodArray<z.ZodNumber>>;
        floor: z.ZodOptional<z.ZodNumber>;
        tracks: z.ZodDefault<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            space: z.ZodEnum<{
                image: "image";
                world: "world";
            }>;
            parent: z.ZodOptional<z.ZodNullable<z.ZodString>>;
            samples: z.ZodArray<z.ZodObject<{
                t: z.ZodNumber;
                at: z.ZodUnion<readonly [z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>, z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>, z.ZodNull]>;
                state: z.ZodOptional<z.ZodEnum<{
                    hidden: "hidden";
                    lost: "lost";
                    outside: "outside";
                    seen: "seen";
                }>>;
                error: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>>;
        }, z.core.$strict>>>;
        events: z.ZodDefault<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            t: z.ZodNumber;
            error: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>>;
        frames: z.ZodDefault<z.ZodArray<z.ZodObject<{
            t: z.ZodNumber;
            image: z.ZodString;
            clean: z.ZodOptional<z.ZodString>;
            mask: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>>;
    }, z.core.$strict>]>;
    current: z.ZodUnion<readonly [z.ZodObject<{
        file: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        version: z.ZodLiteral<1>;
        kind: z.ZodLiteral<"scene-export">;
        source: z.ZodDefault<z.ZodObject<{
            app: z.ZodOptional<z.ZodString>;
            appVersion: z.ZodOptional<z.ZodString>;
            renderer: z.ZodOptional<z.ZodString>;
            seed: z.ZodOptional<z.ZodNumber>;
            samples: z.ZodOptional<z.ZodNumber>;
            display: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
        unit: z.ZodDefault<z.ZodString>;
        coordinates: z.ZodDefault<z.ZodObject<{
            up: z.ZodEnum<{
                "+Y": "+Y";
                "+Z": "+Z";
            }>;
            handedness: z.ZodEnum<{
                left: "left";
                right: "right";
            }>;
        }, z.core.$strict>>;
        picture: z.ZodOptional<z.ZodObject<{
            width: z.ZodNumber;
            height: z.ZodNumber;
            active: z.ZodOptional<z.ZodObject<{
                x: z.ZodNumber;
                y: z.ZodNumber;
                width: z.ZodNumber;
                height: z.ZodNumber;
            }, z.core.$strict>>;
            pixelAspect: z.ZodDefault<z.ZodNumber>;
        }, z.core.$strict>>;
        clock: z.ZodDefault<z.ZodNullable<z.ZodString>>;
        camera: z.ZodOptional<z.ZodObject<{
            projection: z.ZodEnum<{
                orthographic: "orthographic";
                perspective: "perspective";
            }>;
            looksAlong: z.ZodDefault<z.ZodEnum<{
                "+Z": "+Z";
                "-Z": "-Z";
            }>>;
            fovAxis: z.ZodDefault<z.ZodEnum<{
                horizontal: "horizontal";
                vertical: "vertical";
            }>>;
            samples: z.ZodArray<z.ZodObject<{
                t: z.ZodNumber;
                position: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
                rotation: z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber, z.ZodNumber], null>;
                fov: z.ZodOptional<z.ZodNumber>;
                unitsHigh: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
        cuts: z.ZodDefault<z.ZodArray<z.ZodNumber>>;
        floor: z.ZodOptional<z.ZodNumber>;
        tracks: z.ZodDefault<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            space: z.ZodEnum<{
                image: "image";
                world: "world";
            }>;
            parent: z.ZodOptional<z.ZodNullable<z.ZodString>>;
            samples: z.ZodArray<z.ZodObject<{
                t: z.ZodNumber;
                at: z.ZodUnion<readonly [z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>, z.ZodTuple<[z.ZodNumber, z.ZodNumber, z.ZodNumber], null>, z.ZodNull]>;
                state: z.ZodOptional<z.ZodEnum<{
                    hidden: "hidden";
                    lost: "lost";
                    outside: "outside";
                    seen: "seen";
                }>>;
                error: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>>;
        }, z.core.$strict>>>;
        events: z.ZodDefault<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            t: z.ZodNumber;
            error: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>>;
        frames: z.ZodDefault<z.ZodArray<z.ZodObject<{
            t: z.ZodNumber;
            image: z.ZodString;
            clean: z.ZodOptional<z.ZodString>;
            mask: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>>;
    }, z.core.$strict>]>;
    events: z.ZodOptional<z.ZodObject<{
        reference: z.ZodDefault<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            t: z.ZodNumber;
            error: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>>;
        current: z.ZodDefault<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            t: z.ZodNumber;
            error: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
    relations: z.ZodDefault<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        from: z.ZodString;
        to: z.ZodString;
        toleranceMs: z.ZodNumber;
    }, z.core.$strict>>>;
    order: z.ZodOptional<z.ZodArray<z.ZodString>>;
    absolute: z.ZodOptional<z.ZodObject<{
        toleranceMs: z.ZodNumber;
        events: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type TimelineSpec = z.infer<typeof timelineSchema>;
export declare const names: (list: readonly string[], most?: number) => string;
export declare function inspectTimeline(ctx: CheckContext, spec: TimelineSpec): Promise<SceneOutcome>;
export interface Moment {
    label: string;
    ref?: SceneFrameFile;
    cur?: SceneFrameFile;
}
/** Frames of both sides next to each other, each with its own time. Broken pictures are said, not fatal. */
export declare function framePairs(ctx: CheckContext, reference: LoadedExport, current: LoadedExport, moments: readonly Moment[], name: string, title: string, notes: string[]): Promise<Film | undefined>;
