import { z } from "zod";
import type { Rect } from "../types.js";
import { type Picture, type VideoSource } from "./open.js";
import type { PathAnswer } from "./path.js";
import { type Seen } from "./track.js";
import { type Analysis } from "./timeline.js";
/** Pictures are made smaller than this for following things: more px cost time and add little. */
export declare const TRACK_WIDTH = 480;
/** Frames in one run. */
export declare const MOST_FRAMES = 1800;
export declare const rangeSchema: z.ZodObject<{
    from: z.ZodOptional<z.ZodNumber>;
    to: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type Range = z.output<typeof rangeSchema>;
export declare const boxSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
    width: z.ZodNumber;
    height: z.ZodNumber;
}, z.core.$strict>;
export declare const thingSchema: z.ZodObject<{
    id: z.ZodString;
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
export type Thing = z.output<typeof thingSchema>;
export declare const spanOf: (src: VideoSource, r: Range | undefined, label?: string) => {
    from: number;
    to: number;
};
export interface Followed {
    id: string;
    mode: "color" | "pattern";
    list: Seen[];
    /** Nobody named it: it is what moved most. */
    found?: boolean;
    box: Rect;
    at: number;
    why?: string;
    /** Its colour changed while it was followed. */
    tone?: {
        from: string;
        to: string;
    };
}
export interface FollowRun {
    things: Followed[];
    frames: number;
    /** Longest distance between two frames, ms. */
    gapMs: number;
    usualGapMs: number;
    /** The range was not followed to its end. */
    short?: boolean;
    warnings: string[];
}
/** Follow things through a range, forwards and backwards from the moment at which each was pointed out. */
export declare function follow(src: VideoSource, things: readonly Thing[], span: {
    from: number;
    to: number;
}, cuts?: readonly number[], found?: boolean): Promise<FollowRun>;
/**
 * How much of what is in a box at one moment is not there at others, 0 to 1, for each of them. `dx`, `dy`: how far the
 * thing has gone by then, px. A thing that was followed right takes its px along.
 */
export declare function changedIn(src: VideoSource, box: Rect, at: number, others: readonly {
    t: number;
    dx: number;
    dy: number;
}[]): Promise<number[]>;
/**
 * Whether a thing that goes a small part of its own size is a window: what is in its box slides through it, turns
 * or is replaced, and the piece that was followed says nothing about a way.
 */
export declare function isWindow(src: VideoSource, t: Followed, path: Pick<PathAnswer, "moves" | "turn">): Promise<boolean>;
export interface Mover extends Thing {
    /** 0 to 1: how much of what changes in the picture its movement explains. */
    explains: number;
    /** The picture in which the box is right, 320 px wide at most, or 640 for a small thing. */
    picture: Picture;
}
/** The one thing that explains most of what moves. Undefined when it is several things, the whole picture or no movement; `why` is then told when it is known. */
export declare function findMover(src: VideoSource, a: Pick<Analysis, "events">, span: {
    from: number;
    to: number;
}, why?: (text: string) => void): Promise<Mover | undefined>;
/** The same thing in another clip: found by how it looks, and not chosen anew. `same` is false when only something else that moves was found. */
export declare function findAgain(src: VideoSource, a: Pick<Analysis, "events">, span: {
    from: number;
    to: number;
}, like: Mover, width: number): Promise<{
    mover: Mover;
    same: boolean;
} | undefined>;
