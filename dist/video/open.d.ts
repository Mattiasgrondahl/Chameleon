import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import type { Rect } from "../types.js";
export declare const MAX_VIDEO_BYTES = 2000000000;
export declare const MAX_DURATION_MS: number;
export declare const MAX_SEQUENCE = 2000;
export declare const timeSchema: z.ZodNumber;
/** A video file, a list of pictures with times, or a folder of pictures with the rate they were saved at. */
export declare const videoSchema: z.ZodUnion<readonly [z.ZodString, z.ZodObject<{
    frames: z.ZodArray<z.ZodObject<{
        t: z.ZodNumber;
        image: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>, z.ZodObject<{
    folder: z.ZodString;
    fps: z.ZodNumber;
}, z.core.$strict>]>;
export type VideoInput = z.output<typeof videoSchema>;
/** One picture, RGBA. `t` is the time the frame really has, in ms. */
export interface Picture {
    t: number;
    width: number;
    height: number;
    data: Uint8Array;
}
export interface GrabOptions {
    /** Width of the picture that comes back. Never larger than the frame. */
    width?: number;
    /** Part of the frame, in px of the frame. */
    crop?: Rect;
    /**
     * The last frame that starts at or before the time asked. Without it a neighbour can come back in a file
     * with uneven times, with its own true time all the same. It costs a few seeks more.
     */
    exact?: boolean;
}
export interface VideoSource {
    kind: "video" | "frames";
    /** File name only: folders say who somebody is. */
    name: string;
    /** Digest of the content. Two names for the same file are one video. */
    sha: string;
    bytes: number;
    width: number;
    height: number;
    durationMs: number;
    /** The file is cut off. Its frames end at `at`, ms; `says`: the length it states, when that is clearly longer. */
    breaks?: {
        at: number;
        says?: number;
    };
    /** The time of every frame, in order, where the file itself tells them. */
    times?: readonly number[];
    /** Pictures at these times, in the order asked. A time between two frames gives the frame shown then. */
    grab(times: readonly number[], o?: GrabOptions): AsyncGenerator<Picture>;
    /** Every frame from one time to another, at most `max`. */
    every(from: number, to: number, max: number, o?: GrabOptions): AsyncGenerator<Picture>;
    close(): Promise<void>;
}
/** The time for a run is used up, or the caller gave up. */
export declare class Stopped extends Error {
}
export declare class Clock {
    private readonly signal?;
    private readonly end;
    constructor(seconds: number, signal?: AbortSignal | undefined);
    /** Was it cancelled, or is it this many ms past the end? For work that cannot be stopped half way. */
    past(ms: number): boolean;
    get over(): boolean;
    /** Stop here, unless there is time left. */
    check(): void;
}
export declare const round3: (n: number) => number;
export declare function openVideo(ctx: CheckContext, input: VideoInput, clock: Clock, label?: string, quick?: boolean): Promise<VideoSource>;
/** Frames read straight through once. Following a thing and comparing two clips ask for the same ones again. */
export declare class Kept<T extends {
    d: string;
}> {
    private readonly most;
    private readonly frames;
    private held;
    constructor(most?: number);
    /** The frames with these numbers at one size. Only those that are not held are read, and null stays null. */
    read(size: string, list: readonly number[], read: (rest: number[]) => Promise<(T | null)[]>): Promise<(T | null)[]>;
    clear(): void;
}
/** A crop in whole px inside the frame. */
export declare function cropIn(c: Rect | undefined, width: number, height: number, label: string): Rect;
