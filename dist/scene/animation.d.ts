import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { type SceneOutcome } from "./common.js";
export declare const animationSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    op: z.ZodLiteral<"animation">;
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
    roles: z.ZodUnion<readonly [z.ZodObject<{
        reference: z.ZodRecord<z.ZodString, z.ZodString>;
        current: z.ZodRecord<z.ZodString, z.ZodString>;
    }, z.core.$strict>, z.ZodRecord<z.ZodString, z.ZodString>]>;
    body: z.ZodOptional<z.ZodArray<z.ZodString>>;
    fixed: z.ZodOptional<z.ZodUnion<readonly [z.ZodArray<z.ZodString>, z.ZodObject<{
        reference: z.ZodArray<z.ZodString>;
        current: z.ZodArray<z.ZodString>;
    }, z.core.$strict>]>>;
    contacts: z.ZodDefault<z.ZodArray<z.ZodObject<{
        role: z.ZodString;
        from: z.ZodNumber;
        to: z.ZodNumber;
    }, z.core.$strict>>>;
    findContacts: z.ZodOptional<z.ZodObject<{
        maxHeight: z.ZodNumber;
        maxSpeed: z.ZodNumber;
        minMs: z.ZodNumber;
        roles: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    hold: z.ZodDefault<z.ZodArray<z.ZodObject<{
        hand: z.ZodString;
        object: z.ZodUnion<readonly [z.ZodString, z.ZodObject<{
            reference: z.ZodString;
            current: z.ZodString;
        }, z.core.$strict>]>;
        from: z.ZodNumber;
        to: z.ZodNumber;
    }, z.core.$strict>>>;
    tolerances: z.ZodObject<{
        place: z.ZodNumber;
        slide: z.ZodOptional<z.ZodNumber>;
        degrees: z.ZodDefault<z.ZodNumber>;
        ms: z.ZodDefault<z.ZodNumber>;
        stretch: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>;
    maxGapMs: z.ZodDefault<z.ZodNumber>;
    maxShiftMs: z.ZodDefault<z.ZodNumber>;
}, z.core.$strict>;
export type AnimationSpec = z.infer<typeof animationSchema>;
type V = number[];
/** Degrees between two directions. Undefined when one of them has no length to speak of. */
export declare function turnBetween(a: V, b: V): number | undefined;
export declare function inspectAnimation(ctx: CheckContext, spec: AnimationSpec): Promise<SceneOutcome>;
export {};
