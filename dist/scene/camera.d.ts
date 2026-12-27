import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { type SceneOutcome } from "./common.js";
export declare const cameraSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    op: z.ZodLiteral<"camera">;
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
    subject: z.ZodOptional<z.ZodUnion<readonly [z.ZodString, z.ZodObject<{
        topLeft: z.ZodString;
        bottomRight: z.ZodString;
    }, z.core.$strict>]>>;
    fixed: z.ZodDefault<z.ZodArray<z.ZodString>>;
    horizon: z.ZodOptional<z.ZodTuple<[z.ZodString, z.ZodString], null>>;
    verify: z.ZodDefault<z.ZodArray<z.ZodObject<{
        image: z.ZodString;
        world: z.ZodString;
    }, z.core.$strict>>>;
    tolerance: z.ZodDefault<z.ZodNumber>;
    toleranceDegrees: z.ZodDefault<z.ZodNumber>;
    toleranceUnits: z.ZodOptional<z.ZodNumber>;
    maxGapMs: z.ZodDefault<z.ZodNumber>;
    smoothingMs: z.ZodDefault<z.ZodNumber>;
    align: z.ZodOptional<z.ZodObject<{
        event: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type CameraSpec = z.infer<typeof cameraSchema>;
export declare function inspectCamera(ctx: CheckContext, spec: CameraSpec): Promise<SceneOutcome>;
