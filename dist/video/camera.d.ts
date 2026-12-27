import type { Rect } from "../types.js";
import { writeAs, type EasingAnswer } from "./easing.js";
import { type Picture } from "./open.js";
import { type Move } from "./path.js";
/** Width of the pictures it is made for. */
export declare const CAMERA_WIDTH = 240;
/** Maps a point of one picture to the other: scaled and turned around the middle, then shifted. */
export interface Similar {
    dx: number;
    dy: number;
    zoom: number;
    /** Radians, clockwise on the screen. */
    turn: number;
}
export interface CameraPoint extends Similar {
    t: number;
    /** Share of the patches that agree. */
    agree: number;
    known: boolean;
    cut?: boolean;
    /** The same picture, moved too far to be followed. */
    fast?: boolean;
    /** There is too little structure in it, or in the picture before it. */
    thin?: boolean;
    /** Something covered the picture, a flash for example, and it came back at its old place. */
    hidden?: boolean;
    /** The way from an earlier frame to this one, and which frame of the list that is. */
    step?: Similar;
    from?: number;
}
/** Patches that move together, but not with the background. `way`: how far they left the place the background gives them, in px of the small picture. */
interface Other {
    t: number;
    box: Rect;
    share: number;
    way: {
        x: number;
        y: number;
    };
}
/** Feed it the frames in order, CAMERA_WIDTH wide. */
export declare class CameraTracker {
    readonly list: CameraPoint[];
    /** Patches that together moved another way than the rest: things in front, by frame. */
    readonly others: Other[];
    /** The last picture that could be followed, and the frame after it. It can come back after a flash. */
    private good?;
    /** `first`: how many patches agreed right after this picture. With much grain that is never many. */
    private key?;
    /** From the key picture to the last frame that was followed, and which frame that was. */
    private lastStep;
    private lastAt;
    private before?;
    private seen?;
    feed(p: Picture): void;
}
export interface CameraAnswer {
    verdict: "still" | "moves" | "unknown";
    /** Too slow to say when it begins and ends, but at the end the picture is somewhere else. */
    drift?: {
        px: number;
        zoom: number;
        degrees: number;
    };
    /** What the picture as a whole does. In a video this can come from a camera or from everything in it moving. */
    shifts: Move[];
    zooms: {
        startMs: number;
        endMs: number;
        from: number;
        to: number;
        easing: EasingAnswer;
        suggestions?: ReturnType<typeof writeAs>;
    }[];
    turns: {
        startMs: number;
        endMs: number;
        degrees: number;
    }[];
    /** `endMs`: until the swing is lost in the noise. `halfAfterMs`: in this time it falls to half its strength. Without it, the shake does not die away. */
    shakes: {
        startMs: number;
        endMs: number;
        amplitudePx: number;
        perSecond: number;
        halfAfterMs?: number;
    }[];
    /** Zoom and turn seen during a shift that are no larger than what perspective alone does. They are not counted as such. */
    slight?: {
        zoom: number;
        degrees: number;
    };
    cuts: number[];
    /** `tooFast`: each frame was too unlike the one before to be followed. */
    unknown: {
        startMs: number;
        endMs: number;
        frames: number;
        tooFast?: boolean;
    }[];
    /** Largest thing that moves another way than the background. */
    foreground?: {
        fromMs: number;
        toMs: number;
        box: Rect;
    };
    /** Total movement, thinned: [ms, x, y as shares of the picture, zoom, degrees]. */
    path: [number, number, number, number, number][];
    known: number;
    why?: string;
}
export declare function cameraOf(c: CameraTracker, video: {
    width: number;
    height: number;
}): CameraAnswer;
export {};
