import type { CompareResult, Severity } from "./types.js";
/**
 * Iteration tracking for the correction loop. Each inspection is appended to
 * <outDir>/history.json. The status says whether the last change helped and
 * whether the agent should keep going.
 */
export type ProgressStatus = "first-run" | "improved" | "regressed" | "stalled" | "target-reached" | "limit-reached";
export interface IterationRecord {
    iteration: number;
    at: string;
    matchRatio: number;
    counts: Record<Severity, number>;
    /**
     * Weighted problem score: 9 per high, 3 per medium, 1 per low problem (a group of findings that
     * say the same thing on several elements counts once). A higher score from low findings alone is
     * not a regression while the pixel match holds (see worse()).
     */
    score: number;
    keys: string[];
    /**
     * The part of `score` that comes from high and medium position problems (see onlyMovesGrew).
     * Missing in older histories, which are then compared by the whole score.
     */
    severeMoves?: number;
    /** How far elements with a position finding are from their place, [x, y] in px, without repeats. */
    offsets?: number[][];
    /** The same for the high and medium ones only. */
    severeOffsets?: number[][];
    /** Keys of the high and medium findings (see clearedOne). */
    severeKeys?: string[];
    /** Device pixel ratio of the capture, when not 1. Rounds captured at another ratio are never compared. */
    captureScale?: number;
    /**
     * How `counts` and `score` were computed. Missing in histories from before grouping (1): those
     * rounds counted every element, so they are never compared with newer rounds.
     */
    scoring?: number;
    /** Problem id to signature (see problemSigs), for follow-ups that send only what changed. */
    problems?: Record<string, string>;
    /** Signature of the warnings, so unchanged warnings are not repeated. */
    warnings?: string;
}
/**
 * Version of the problem counting in recordFor. Records of another version are not compared, so
 * a change in counting never reads as an improvement. 1: one per finding. 2: one per group key.
 * 3: one per problem as the MCP result shows it (estimated colours clustered).
 */
export declare const SCORING_VERSION = 3;
export interface Progress {
    iteration: number;
    maxIterations: number;
    status: ProgressStatus;
    shouldContinue: boolean;
    reason: string;
    resolved: string[];
    introduced: string[];
    previousMatchRatio?: number;
    matchRatio: number;
    /** True when an earlier history for a different reference or page was discarded. */
    restarted?: boolean;
    /** The last comparable round's problems (id to signature); undefined on a first or new baseline. */
    previousProblems?: Record<string, string>;
    /** The warnings are the same as in the last comparable round. */
    warningsUnchanged?: boolean;
}
export interface LoopOptions {
    /**
     * Stop after this many inspections. One that finds nothing big left ends the count and is the
     * first of the next one. Default: the limit saved with this history (a call that
     * leaves it out keeps the limit the loop started with), else 6. A later call can lower the
     * saved limit but not raise it; raising needs `reset`.
     */
    maxIterations?: number;
    /** Start a new history instead of appending. */
    reset?: boolean;
    /**
     * Identifies the task (reference image, page, viewport). A history saved under a
     * different signature is not comparable and is discarded.
     */
    signature?: string;
    /**
     * What is worked on: the reference and the page, without the settings of the comparison. When only
     * settings changed, the rounds start anew but the approved limit stays.
     */
    task?: string;
    /** Device pixel ratio the page was captured at. Default 1. */
    captureScale?: number;
}
export declare function recordFor(result: CompareResult, iteration: number, at: string): IterationRecord;
/** Decide the loop status from the history, newest record last. Pure, for testing. */
export declare function evaluate(fullHistory: IterationRecord[], maxIterations: number): Progress;
/**
 * The plain reason of a status, which says nothing the status and the skill's table do not. The
 * agent's compact result leaves these out; summaries and report.html still show them.
 */
export declare const STOCK_REASONS: {
    readonly "first-run": "This is the starting point. Later checks are compared with it.";
    readonly improved: "The last change helped. Continue with the next finding.";
    readonly regressed: "The last change made things worse. Revert it or fix the newly introduced findings before anything else.";
};
/** Read, evaluate and save in one step (tests and simple callers). runInspection uses prepareHistory. */
export declare function updateHistory(outDir: string, result: CompareResult, options?: LoopOptions): Promise<Progress>;
/**
 * Remove the lock that holds `token`, and only that one. The lock file is never moved away and put
 * back, so there is no moment in which a lock that is in use is missing from its place (a moment in
 * which another process could create a second one).
 *
 * The right to remove the lock with a given token is a directory, named after that token and
 * created exclusively: one process at a time holds it, whether it is the owner releasing its lock or
 * a waiter taking over a stale one. While the claim is held and the lock still holds the token,
 * nothing else can remove the lock, and nothing can replace it (a lock is only ever created where
 * none exists), so the check and the removal cannot be separated by someone else's lock.
 *
 * Returns true when this call removed the lock. Exported for the tests.
 */
export declare function removeLockHolding(lock: string, token: string): Promise<boolean>;
/**
 * Run `fn` while holding outDir/.history.lock, so two inspections (two CLI runs, or the CLI and the
 * MCP server) never interleave their history read, report write and history save. The lock holds
 * the owner's pid and a random token: a lock whose process is gone (killed with Ctrl+C) or that is
 * older than LOCK_STALE_MS is taken over at once, and an owner removes only its own lock.
 * `waitMs` is shorter in tests.
 */
export declare function withHistoryLock<T>(outDir: string, fn: () => Promise<T>, waitMs?: number): Promise<T>;
/**
 * The progress of this inspection and a commit that saves it. The history advances only when
 * commit runs, which runInspection does after the report was written: a failed report leaves the
 * history as it was, so the retry is the same round.
 */
export declare function prepareHistory(outDir: string, result: CompareResult, options?: LoopOptions): Promise<{
    progress: Progress;
    commit: () => Promise<void>;
}>;
