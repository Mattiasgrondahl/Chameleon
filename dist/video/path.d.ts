import { writeAs, type EasingAnswer } from "./easing.js";
import { type Seen } from "./track.js";
export interface Move {
    startMs: number;
    endMs: number;
    durationMs: number;
    /** Between start and end, in px of the video and as a share of its width and height. */
    from: {
        x: number;
        y: number;
    };
    to: {
        x: number;
        y: number;
    };
    /** Straight from start to end, and along the way. */
    distancePx: number;
    pathPx: number;
    /** Clock hand: 0 is up, 90 is right. */
    directionDeg: number;
    /** Largest distance from the straight line, as a share of its length. */
    bend: number;
    peakSpeedPxPerS: number;
    meanSpeedPxPerS: number;
    peakAtMs: number;
    scale?: {
        from: number;
        to: number;
    };
    easing: EasingAnswer;
    suggestions?: ReturnType<typeof writeAs>;
    /** Not all of it was seen: why it is not known how it began or how it ended. */
    cut?: {
        start?: Cut;
        end?: Cut;
    };
    /** It appears or vanishes while it moves: about how long it moves before it can be seen, or after that, ms. */
    faint?: {
        start?: number;
        end?: number;
    };
    /** It goes round in a circle. Distance and easing then say nothing. */
    round?: {
        radiusPx: number;
        msPerTurn: number;
        turns: number;
        clockwise: boolean;
        x: number;
        y: number;
    };
}
/** edge: partly outside the picture. hidden: out of sight, or not told apart. clip: it already or still moves at the end of what was read. */
export type Cut = "edge" | "hidden" | "clip";
/** It turns about a point that stays, at one end of it or in its middle. The movements are those of its far end, along the arc. */
export interface Turn {
    x: number;
    y: number;
    reachPx: number;
    longPx: number;
    widePx: number;
    /** Direction of its long side, with the clock: [ms, degrees]. */
    angles: [number, number][];
    moves: Move[];
}
export declare const degreesOf: (t: Turn, m: Move) => number;
/** A change of size, with the side that stays where it is while it grows or shrinks. */
export interface Growth {
    startMs: number;
    endMs: number;
    durationMs: number;
    /** px of the video. */
    from: {
        width: number;
        height: number;
    };
    to: {
        width: number;
        height: number;
    };
    stays: {
        x: "left" | "middle" | "right";
        y: "top" | "middle" | "bottom";
    };
    easing: EasingAnswer;
    suggestions?: ReturnType<typeof writeAs>;
    cut?: Move["cut"];
    faint?: Move["faint"];
}
export interface PathAnswer {
    moves: Move[];
    /** Changes of size that are clear of the measuring error. */
    sizes: Growth[];
    /** It turns, and does not travel. Then there are no moves and no sizes. `turns`: it seems to, but about which point is not known. */
    turn?: Turn;
    turns?: boolean;
    pauses: {
        startMs: number;
        endMs: number;
    }[];
    /** Stretches without a position, with what was known about them. */
    gaps: {
        startMs: number;
        endMs: number;
        status: Seen["status"];
        frames: number;
    }[];
    /** Share of the frames in which it was clearly seen. */
    seen: number;
    /** Scatter of the position while it stood still, px. */
    noisePx: number;
    /** Positions thinned to those that a straight line between their neighbours would miss: [ms, x, y], x and y as shares. */
    path: [number, number, number][];
    size?: {
        width: number;
        height: number;
    };
}
export declare function pathOf(raw: readonly Seen[], video: {
    width: number;
    height: number;
    times?: readonly number[];
    durationMs?: number;
}): PathAnswer;
