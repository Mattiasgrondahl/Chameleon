type Curve = (x: number) => number;
export type Direction = "in" | "out" | "in-out";
export interface Family {
    id: string;
    style: string;
    direction?: Direction;
    f: Curve;
    /** Goes beyond its end before it settles, or before it starts. */
    beyond?: boolean;
}
/** A CSS cubic-bezier as a function of time. */
export declare function bezier(x1: number, y1: number, x2: number, y2: number): Curve;
export declare const FAMILIES: Family[];
export interface Fit {
    id: string;
    /** Root mean square distance from the measured points, as a share of the whole movement. */
    error: number;
    startMs: number;
    endMs: number;
    durationMs: number;
}
export interface EasingAnswer {
    verdict: "one" | "several" | "unknown";
    /** Closest curve. With "several" it is only the first of equals. */
    best?: Fit;
    /** Every other curve the points do not rule out. */
    alternatives: Fit[];
    /** What all the curves that remain have in common. */
    direction?: Direction | "even";
    /** Frames in which the thing was seen moving. */
    observations: number;
    /** How exact the points are, as a share of the movement. Curves closer than this cannot be told apart. */
    noise: number;
    why?: string;
}
/** Fewer moving frames than this fit almost any curve. */
export declare const LEAST_MOVING = 6;
/**
 * `points`: progress 0 to 1 against time, with some rest at both ends if there was any.
 * `noise`: how far a point may be off, as a share of the movement.
 * `rest`: whether the thing was seen standing still before and after. Without it the limits are only a guess.
 */
export declare function fitEasing(points: readonly {
    t: number;
    p: number;
}[], noise: number, rest: {
    before: boolean;
    after: boolean;
}): EasingAnswer;
export declare const cssOf: (id: string) => string | undefined;
/** The same curve written for each program. These are suggestions made from the fit, not something seen in the video. */
export declare function writeAs(fit: Fit): {
    css?: string;
    js?: string;
    roblox?: string;
    blender?: string;
    three?: string;
    note?: string;
};
export {};
