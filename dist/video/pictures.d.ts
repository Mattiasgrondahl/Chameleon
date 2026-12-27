import type { Rect } from "../types.js";
import type { Picture, VideoSource } from "./open.js";
export declare const pngOf: (p: Picture) => Promise<Buffer>;
export interface Tile {
    label: string;
    picture: Picture;
    /** In px of the picture. */
    marks?: {
        box: Rect;
        label?: string;
    }[];
}
/** Frames in reading order, each with a line of text above it. At most `cols` in a row. */
export declare function sheet(tiles: readonly Tile[], cols?: number, side?: number): Promise<Buffer>;
/** `b` in the size of `a`, so that the two can be laid over each other. */
export declare function sameSize(a: Picture, b: Picture): Promise<Picture>;
/**
 * Whether two clips show the same change. Each list holds the picture before it and pictures after it, all of one size.
 * Only the px that changed in either clip count: something elsewhere that rests in another place says nothing about it.
 */
export declare function sameChange(a: readonly Picture[], b: readonly Picture[]): boolean;
/** Frames of a clip, small, as red, green and blue. */
export interface Reel {
    width: number;
    height: number;
    t: number[];
    px: Uint8Array[];
    /** Usual distance between two frames, ms. */
    gap: number;
}
/** A part of the picture, as shares of its width and height, and the size in which it is looked at. */
export interface Grid {
    part: Rect;
    width: number;
    height: number;
}
export declare function reelOf(src: VideoSource, span: {
    from: number;
    to: number;
}, most: number, size?: {
    width: number;
    height: number;
}): Promise<Reel>;
/** How far apart two colours have to be to be two. A clean recording shows a dark card on a dark page, a grainy one does not. */
export declare function levelOf(reels: readonly Reel[]): number;
export interface Course {
    startMs: number;
    endMs: number;
    /** How much later or earlier the two would be with twice the threshold, ms: a slow start or end has no clear moment. */
    errorMs: number;
}
/** When each of the two leaves how it was at first, and when it becomes what it is in the end. Undefined when nothing changes. */
export declare function coursesOf(reels: readonly Reel[], level: number): (Course | undefined)[];
/** 1 for every px that is not the same all the time. */
export declare function changing(r: Reel, level?: number): Uint8Array;
/**
 * When something first changes outside `skip`, and stays changed for a few frames: ms of the clip, the last frame before it.
 * Undefined when nothing does.
 */
export declare function firstChange(r: Reel, level: number, skip: Uint8Array): number | undefined;
/** What changes at a place in one clip and in the other, over their whole length. */
export interface There {
    /** Something comes, goes or changes here in the first clip only, or in the second only. */
    only?: "reference" | "current";
    how?: "appears" | "vanishes" | "changes";
    /** The areas that change here in both, as shares of the picture, when one is clearly larger. */
    areas?: [Rect, Rect];
}
export declare function changesAt(reels: readonly [Reel, Reel], masks: readonly [Uint8Array, Uint8Array], at: Rect, level: number): There;
/** The area that something covers which never rests, in both clips, when one is clearly larger. */
export declare function coverOf(reels: readonly [Reel, Reel], masks: readonly [Uint8Array, Uint8Array], level: number): [Rect, Rect] | undefined;
export interface Lined {
    /** Time in the reference, ms of the clip. */
    t: number;
    /** px that differ, of the small picture, and where. */
    off: number;
    box?: Rect;
    /** The largest piece of them that hangs together, in shares of the whole picture, and how many px it has. */
    spot: number;
    at?: Rect;
    /** Its mean colour in the reference and in the current clip. */
    colours?: [number[], number[]];
}
/**
 * How many px of the current clip cannot be found in the reference around the same moment: one px to the side, or in
 * a frame up to `slack` ms away, is still the same. Frames that show the same movement fall on other moments.
 * `lag`: time in the current clip minus time in the reference. `ways` false: only `off` is asked for, which is quicker.
 */
export declare function lineUp(a: Reel, b: Reel, lag: number, slack: number, times?: readonly number[], skip?: Uint8Array, level?: number, ways?: boolean): Lined[];
/** The parts of the picture in which something changes, three at most, with `pad` px around them, each as finely as both files and `CLOSE_PX` allow. */
export declare function partsOf(mask: Uint8Array, r: Reel, a: VideoSource, b: VideoSource, pad?: number): Grid[];
/**
 * The same as lineUp for one part of the picture, read anew and as finely as the files have it. Only the frames around
 * the present moment are kept. `toRef` and `toCur` turn the times of one clip into those of the other. One answer for each slack.
 */
export declare function closeUp(a: VideoSource, b: VideoSource, g: Grid, span: {
    from: number;
    to: number;
}, toRef: (t: number) => number, toCur: (t: number) => number, slacks: readonly number[], most: number, level: number, ignore?: readonly Rect[]): Promise<Lined[][]>;
/** 1 where nothing is compared. `ignore`: shares of the picture. */
export declare function maskOf(ignore: readonly Rect[], g: Grid): Uint8Array | undefined;
/** px of the largest piece that differs in every one of `n` frames in a row, and the frame in which that is so. Coding flickers, a difference stays. */
export declare function lasting(list: readonly Lined[], n: number): {
    px: number;
    in?: Lined;
};
/** What is usually seen at each px, over both clips. */
export declare function groundOf(reels: readonly Reel[]): Picture;
/**
 * Both at once. Where they agree it is grey. A px belongs to the clip that is further from what is usually seen there:
 * blue for the reference, orange for the current one. Violet where both are as far from it, or nothing is known of it.
 */
export declare function ghost(a: Picture, b: Picture, ground?: Picture): Picture;
/** Half of each. */
export declare function blend(a: Picture, b: Picture): Picture;
export interface Way {
    label: string;
    color: string;
    /** Shares of the picture, with times. */
    points: readonly (readonly [number, number, number])[];
}
/** The ways of things over a frame. Dots are evenly spaced in time, so close dots mean slow. */
export declare function wayPicture(under: Picture, ways: readonly Way[], title: string, side?: number): Promise<Buffer>;
