import type { Rect } from "../types.js";
import { hollow } from "../scene/vfx-frames.js";
import { type EasingAnswer } from "./easing.js";
import { type Picture } from "./open.js";
export type Basis = "measured" | "estimated" | "unknown";
export interface Said<T> {
    value?: T;
    basis: Basis;
    note?: string;
}
export type Shape = "whole-picture" | "ring" | "streak" | "many-pieces" | "one-area";
export interface Effect {
    startMs: number;
    peakMs: number;
    endMs: number;
    durationMs: number;
    /** Start and end can be this much earlier or later. */
    errorMs: number;
    /** What it looks like, from the px. Not what it was made with. */
    shape: Said<Shape>;
    /** px of the video. No start when what is seen first is no smaller than the largest: then it is not its true size. */
    radius: Said<{
        start?: number;
        largest: number;
        atMs: number;
    }>;
    expansionPxPerS: Said<number>;
    expansionEasing?: EasingAnswer;
    /** Largest change of linear light over the region, 0 to 1, and which way. */
    brightness: Said<{
        peakChange: number;
        way: "brighter" | "darker" | "both";
    }>;
    colour: Said<string>;
    /** When there are several clear ones, up to three. Then colour has no value. */
    colours?: string[];
    /** Largest share of the region it covers. */
    coverage: Said<number>;
    /** From the strongest moment, or from the end of the hold, until it is nearly gone. */
    fadeMs: Said<number>;
    /** It comes, stays as it is, and goes. */
    hold?: {
        fromMs: number;
        toMs: number;
        inMs: number;
        holdMs: number;
        outMs?: number; /** Its strength goes up and down meanwhile, by this share of the strongest. */
        pulse?: number;
    };
    pieces: Said<number>;
    centre: {
        x: number;
        y: number;
    };
    box: Rect;
    suggestions: {
        basis: "suggestion";
        css?: string;
        roblox?: string;
        three?: string;
    };
}
export interface EffectsAnswer {
    verdict: "found" | "none" | "unknown";
    effects: Effect[];
    /** Change of a colour channel (0 to 255) that counts as more than noise. */
    level: number;
    frames: number;
    /** What was taken for the picture without the effect: the middle of the frames in this time. One for each scene. */
    clean: {
        fromMs: number;
        toMs: number;
        given: boolean;
    }[];
    warnings: string[];
}
/** Feed it frames in order. `region` in px of the video. */
export declare class EffectMeter {
    private readonly region;
    private readonly width;
    private readonly plate?;
    private readonly breaks;
    private scenes;
    private readonly store;
    private at;
    /** The scene before the last break still gets the frames after it for a moment, in case it comes back. */
    private before?;
    /**
     * `plate`: the picture without the effect. Without it, the first quiet frames are taken for that.
     * `breaks`: where one scene turns into another, ms. Each scene has its own clean picture. For a cut both times are
     * the same; what is seen during a fade belongs to neither scene.
     */
    constructor(region: Rect, width: number, plate?: Picture | undefined, breaks?: readonly {
        fromMs: number;
        toMs: number;
    }[]);
    feed(p: Picture): void;
    /** The scene from before a break is over for good. */
    private close;
    answer(givenPlate: boolean): EffectsAnswer;
}
export { hollow };
