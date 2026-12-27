import type { Rect } from "../types.js";
import { type Picture } from "./open.js";
export type Status = "seen" | "partly-hidden" | "edge" | "ambiguous" | "lost";
export interface Seen {
    t: number;
    status: Status;
    /** Centre and size in px of the video. Not there when lost. */
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    /** 0 to 1: how well what was found agrees with what was looked for. */
    score: number;
    /** Seen again after a gap. That it is the same thing is likely, not certain. */
    again?: boolean;
    /** 0 to 1: how much it stands out, next to when it was pointed out. Only told when it is less: it is fading. */
    faint?: number;
    /** The share of its box that is of its colour. */
    fill?: number;
    /** The direction of its long side, radians, and how long and wide it is along that, px of the video. Only when it is clearly longer than wide. */
    axis?: {
        angle: number;
        long: number;
        wide: number;
    };
}
export type Mode = "auto" | "color" | "pattern";
type RGB = readonly [number, number, number];
/** The sides of a box. */
export interface Sides {
    left: number;
    right: number;
    top: number;
    bottom: number;
}
/**
 * Smaller than it was: whether it shrank where it is, or whether something covers it. What shrinks comes in from
 * both sides, or keeps a side that never moved. What goes behind something is stopped there, after it moved.
 * `fixed`: the sides that stood still all the time.
 */
export declare function shrank(was: Sides, now: Sides, fixed: Readonly<Record<keyof Sides, boolean>>, slack: number): boolean;
/** Feed it the frames in order. The first one has to show the thing inside `box`. */
export declare class Tracker {
    private readonly rough;
    readonly mode: "color" | "pattern";
    readonly first?: RGB;
    readonly list: Seen[];
    private look;
    private last;
    private speed;
    /** The time between the last two frames it was seen in, and whether the one now is a hole beside that. */
    private step;
    private hole;
    /** Usual size while it was fully seen, for telling a hidden part from a smaller thing. */
    private areas;
    /** The same as boxes, and how far each side was ever from where it began. */
    private boxes;
    private went;
    /** Whether something else of this colour, large enough to matter, was there in the frame before. */
    private others;
    /** Contrast to what is around it, when it was pointed out. */
    private stood;
    /** Its width and height when it was last seen whole. */
    private usual?;
    private gone;
    private scale;
    /** Others that look like it, where they were last seen. When it is gone, one of them is not it. */
    private strangers;
    /** Since when it cannot be told from another one like it. */
    private mixed?;
    private readonly k;
    /** Half the width of the softening for the coarse search, px. */
    private readonly blur;
    readonly why?: string;
    /** `box` in px of the video, which is `width` px wide. Pictures may be smaller. `rough`: to a third of a px is enough. */
    constructor(first: Picture, box: Rect, width: number, mode?: Mode, rough?: boolean);
    /** The colour it was last seen in. Undefined when it is out of sight, or followed by its pattern. */
    get tone(): RGB | undefined;
    /** Where a cut is, nothing carries over. */
    cut(): void;
    feed(p: Picture, start?: boolean): Seen;
    private byColour;
    /** Whether it gets smaller, step by step: where it is, or all of it alike on its way. */
    private shrinks;
    /**
     * Its colour as it is now, when that changed where the thing stands: it fades, or gets another colour. Taken
     * over only while a piece of the same size is there, so that what is behind it is never taken for the thing.
     */
    private fresh;
    private byPattern;
}
/**
 * Something that moves, when nobody said what to follow: px that at the middle time are unlike both the
 * earlier and the later picture belong to a thing that is there only then.
 */
export declare function moverIn(before: Picture, now: Picture, after: Picture, width: number, level?: number): Rect[];
export {};
