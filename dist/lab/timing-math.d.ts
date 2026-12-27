export declare function median(values: readonly number[]): number | undefined;
/** Two runs right after each other: the page before the change, and the page now. */
export interface TimingPair {
    controlMs: number;
    candidateMs: number;
}
/** The middle one of the paired differences. Undefined without pairs, or when one is not a time. */
export declare function timingDelta(pairs: readonly TimingPair[]): number | undefined;
export interface Spread {
    n: number;
    median: number;
    /** A quarter of the values is below this one, and a quarter above the next. */
    low: number;
    high: number;
    /** high - low: half of the values lie in it (the interquartile range). */
    spread: number;
}
export declare function spreadOf(values: readonly number[]): Spread | undefined;
/** The clock stops at an animation frame, so times come in steps of one frame. Less than that cannot be told apart. */
export declare const FRAME_MS: number;
/** With fewer than this, all pairs can easily point the same way by chance. */
export declare const LEAST = 5;
export interface Decision {
    word: "slower" | "faster" | "undecided";
    pairs: number;
    /** Candidate minus control, the middle one of the pairs. */
    deltaMs?: number;
    /** A difference up to this size is noise in these runs. */
    noiseMs?: number;
    /** Pairs that point the same way as the difference. */
    agree?: number;
    /** Why it is undecided, as the end of a sentence. */
    why?: string;
}
/**
 * Whether the candidate took longer. Undecided is a normal answer: the difference has to be larger than
 * one frame, larger than how much the pairs disagree, and nearly all pairs have to show it.
 */
export declare function decide(pairs: readonly TimingPair[], sameSetup?: boolean): Decision;
/** Whether the times go one way from run to run: every later run lies on one side of every earlier one, by more than a frame. */
export declare function trendOf(times: readonly number[]): "rising" | "falling" | undefined;
/**
 * Whether times stay within a limit. The middle half of the runs has to lie on one side of it. When the
 * times walk away from that side, a few runs more would say something else, so it is unknown.
 */
export declare function within(times: readonly number[], mostMs: number): "pass" | "fail" | "unknown";
