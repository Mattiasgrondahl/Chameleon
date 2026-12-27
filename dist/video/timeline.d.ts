import type { Rect } from "../types.js";
import { type Clock, type Picture, type VideoSource } from "./open.js";
import { type Tone } from "./signal.js";
/** Counted up when the same video would give another answer: older saved analyses are then not used. */
export declare const ANALYSIS_VERSION = 8;
export declare const DETAILS: readonly ["overview", "standard", "detailed"];
export type Detail = (typeof DETAILS)[number];
/** Frames looked at first, closest distance between them, closer looks, and frames named in the answer. */
export declare const BUDGET: Record<Detail, {
    samples: number;
    stepMs: number;
    closer: number;
    frames: number;
}>;
export declare const EVENT_TYPES: readonly ["cut", "fade", "flash", "sudden-change", "brightness-increase", "brightness-decrease", "colour-change", "motion", "static"];
export type EventType = (typeof EVENT_TYPES)[number];
export interface VideoEvent {
    id: string;
    type: EventType;
    startMs: number;
    endMs: number;
    /** measured: counted from pixels. estimated: read from a model of them, as a fade is. */
    evidence: "measured" | "estimated";
    /** How far start and end may be off, ms: the distance to the next frame that was looked at. */
    errorMs: number;
    box?: Rect;
    value?: Record<string, number | string>;
}
export interface Scene {
    id: string;
    startMs: number;
    endMs: number;
    /** What ended the scene before this one. slide: a wipe, a push or a cover, read from a model of them. */
    begins: "start" | "cut" | "fade" | "slide";
    frames: string[];
}
export interface KeyFrame {
    id: string;
    t: number;
    scene: string;
    why: string;
    /** Until when the picture stays as it is here. */
    sameUntil?: number;
}
export interface Sample extends Tone {
    t: number;
    /** Against the sample before it. */
    change: number;
    share: number;
}
export interface Analysis {
    version: number;
    detail: Detail;
    video: {
        name: string;
        sha: string;
        width: number;
        height: number;
        durationMs: number;
        kind: "video" | "frames";
        bytes: number;
    };
    range: {
        from: number;
        to: number;
    };
    scenes: Scene[];
    events: VideoEvent[];
    frames: KeyFrame[];
    samples: Sample[];
    /** Longest distance between two frames that were looked at, with a frame between them that was not. Something shorter can have been missed. 0: every frame was looked at. */
    gapMs: number;
    looked: number;
    /** The run ended before all of it was looked at: up to here. */
    stoppedAt?: number;
    warnings: string[];
}
/** The share of the px that has to change to count. */
export declare const LEAST_SHARE = 0.0012;
export declare function analyse(src: VideoSource, detail: Detail, clock: Clock, range?: {
    from?: number;
    to?: number;
}): Promise<Analysis>;
/** Where one scene ends and the next begins, for what is measured scene by scene. What a fade to or from one plain colour shows belongs to neither side, also at the ends of a film. */
export declare function breaksOf(a: Pick<Analysis, "scenes" | "events">): {
    fromMs: number;
    toMs: number;
}[];
/** What is said about a file that is cut off. */
export declare const brokenOff: (b: NonNullable<VideoSource["breaks"]>) => string;
/** Minutes, seconds and thousandths, as a player shows them. */
export declare function say(ms: number): string;
/** The same, also when the light does not reach every place alike: a lamp, a dimmed page under a dialog, a theme with other colours for each part. */
export declare const sameView: (a: Picture, b: Picture) => boolean;
export declare const hex: (c: readonly number[]) => string;
