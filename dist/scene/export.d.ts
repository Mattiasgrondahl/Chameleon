import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
/** x, y, z, w. */
export type Quat = [number, number, number, number];
/** Where a point is in the sense of the camera: seen, behind something, outside the picture, or not found. */
export declare const STATES: readonly ["seen", "hidden", "outside", "lost"];
declare const trackSchema: z.ZodObject<{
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
}, z.core.$strict>;
export type Track = z.infer<typeof trackSchema>;
export type Sample = Track["samples"][number];
declare const cameraSchema: z.ZodObject<{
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
}, z.core.$strict>;
export type CameraTrack = z.infer<typeof cameraSchema>;
declare const frameSchema: z.ZodObject<{
    t: z.ZodNumber;
    image: z.ZodString;
    clean: z.ZodOptional<z.ZodString>;
    mask: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type SceneFrameFile = z.infer<typeof frameSchema>;
export declare const exportSchema: z.ZodObject<{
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
}, z.core.$strict>;
export type SceneExport = z.infer<typeof exportSchema>;
/** One side of a comparison: the export itself, or the file it is in. */
export declare const sideSchema: z.ZodUnion<readonly [z.ZodObject<{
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
export type Side = z.input<typeof sideSchema>;
export interface LoadedExport extends SceneExport {
    /** Turns a picture path of this export into one the caller may read. */
    picturePath: (p: string) => string;
}
/** Read and check one side. Pictures named in a file lie in or under the folder of that file. */
export declare function loadExport(ctx: Pick<CheckContext, "readPath">, side: z.output<typeof sideSchema>, label: string): Promise<LoadedExport>;
/** What a schema cannot say: unique names, known parents, the numbers a track's space needs. */
export declare function assertExport(e: SceneExport, label: string): void;
export declare const trackOf: (e: SceneExport, id: string) => Track | undefined;
/** Is there a cut after `a` and at or before `b`? */
export declare const cutBetween: (cuts: readonly number[], a: number, b: number) => boolean;
/**
 * The place at `t`, straight between two neighbouring samples. Undefined outside them, across a sample
 * without a place, across a cut and across a gap longer than `maxGapMs`.
 */
export declare function placeAt(samples: readonly Sample[], t: number, maxGapMs: number, cuts?: readonly number[]): number[] | undefined;
/** Turn a vector by a unit quaternion. */
export declare function rotate(q: Quat, v: Vec3): Vec3;
/** The angle between two orientations in degrees. q and -q are the same orientation. */
export declare function angleBetween(a: Quat, b: Quat): number;
/** Picture pixels per scene unit at distance 1 (perspective), along the picture's height. */
export declare function focalPx(fovDegrees: number, axis: "vertical" | "horizontal", picture: {
    width: number;
    height: number;
    pixelAspect?: number;
}): number;
export type Projected = {
    x: number;
    y: number;
    depth: number;
    state: "seen" | "outside";
} | {
    state: "behind";
};
/** Where a world point falls in the picture (px, y down). A point at or behind the camera has no place in it. */
export declare function project(e: Pick<SceneExport, "camera" | "picture" | "coordinates">, s: CameraTrack["samples"][number], world: Vec3): Projected | undefined;
export {};
