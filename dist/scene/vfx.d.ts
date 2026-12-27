import { z } from "zod";
import { type CheckContext } from "../checks/page.js";
import { type SceneOutcome } from "./common.js";
import { measureFrame } from "./vfx-frames.js";
export { measureFrame };
export declare const vfxSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    op: z.ZodLiteral<"vfx">;
    subject: z.ZodOptional<z.ZodString>;
    reference: z.ZodObject<{
        runs: z.ZodArray<z.ZodObject<{
            seed: z.ZodOptional<z.ZodNumber>;
            side: z.ZodOptional<z.ZodUnion<readonly [z.ZodObject<{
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
            }, z.core.$strict>]>>;
            frames: z.ZodOptional<z.ZodArray<z.ZodObject<{
                t: z.ZodNumber;
                image: z.ZodOptional<z.ZodNullable<z.ZodString>>;
                clean: z.ZodOptional<z.ZodString>;
                mask: z.ZodOptional<z.ZodString>;
            }, z.core.$strict>>>;
            event: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    current: z.ZodObject<{
        runs: z.ZodArray<z.ZodObject<{
            seed: z.ZodOptional<z.ZodNumber>;
            side: z.ZodOptional<z.ZodUnion<readonly [z.ZodObject<{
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
            }, z.core.$strict>]>>;
            frames: z.ZodOptional<z.ZodArray<z.ZodObject<{
                t: z.ZodNumber;
                image: z.ZodOptional<z.ZodNullable<z.ZodString>>;
                clean: z.ZodOptional<z.ZodString>;
                mask: z.ZodOptional<z.ZodString>;
            }, z.core.$strict>>>;
            event: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    emitter: z.ZodOptional<z.ZodUnion<readonly [z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
    }, z.core.$strict>, z.ZodObject<{
        reference: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strict>;
        current: z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strict>;
    }, z.core.$strict>]>>;
    region: z.ZodOptional<z.ZodUnion<readonly [z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>, z.ZodObject<{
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
    }, z.core.$strict>]>>;
    event: z.ZodOptional<z.ZodUnion<readonly [z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>, z.ZodObject<{
        reference: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
        current: z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>;
    }, z.core.$strict>]>>;
    pass: z.ZodEnum<{
        alpha: "alpha";
        difference: "difference";
        region: "region";
    }>;
    noise: z.ZodDefault<z.ZodObject<{
        level: z.ZodOptional<z.ZodNumber>;
        minArea: z.ZodDefault<z.ZodNumber>;
        quiet: z.ZodOptional<z.ZodUnion<readonly [z.ZodObject<{
            from: z.ZodNumber;
            to: z.ZodNumber;
        }, z.core.$strict>, z.ZodObject<{
            reference: z.ZodObject<{
                from: z.ZodNumber;
                to: z.ZodNumber;
            }, z.core.$strict>;
            current: z.ZodObject<{
                from: z.ZodNumber;
                to: z.ZodNumber;
            }, z.core.$strict>;
        }, z.core.$strict>]>>;
    }, z.core.$strict>>;
    tolerance: z.ZodDefault<z.ZodObject<{
        px: z.ZodOptional<z.ZodNumber>;
        percentOfPicture: z.ZodOptional<z.ZodNumber>;
        ms: z.ZodOptional<z.ZodNumber>;
        percent: z.ZodDefault<z.ZodNumber>;
        degrees: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>>;
    seedsMatched: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export type VfxSpec = z.infer<typeof vfxSchema>;
/** When something happened: after `lo`, and at the latest at `hi`. */
interface Window {
    lo: number;
    hi: number;
    /** The sample that shows it. */
    at: number;
    gap: boolean;
    /** A start that was not seen: the frames before the first sight are missing. */
    lost?: boolean;
}
/** Two moments that are only known to lie between samples. */
export declare function compareWindows(ref: Window, cur: Window, tolerance: number | undefined, chance?: number): {
    verdict: "pass" | "fail" | "unknown";
    delta: number;
    lo: number;
    hi: number;
};
/** Distance over time by least squares, until the effect is within `px` of its largest (or up to `end`). px per second. */
export declare function growth(list: readonly {
    t: number;
    r: number;
}[], px?: number, end?: number): {
    speed: number;
    spanMs: number;
} | undefined;
interface Spread {
    n: number;
    min: number;
    median: number;
    max: number;
}
export declare const spread: (list: readonly number[]) => Spread;
/** A difference counts only when it lies outside what the runs of both sides do on their own. */
export declare function outside(ref: Spread, cur: Spread, tolerance: number): boolean;
export declare function inspectVfx(ctx: CheckContext, spec: VfxSpec): Promise<SceneOutcome>;
