import type { Verdict } from "../checks/verdict.js";
export declare const LOOP_FILE = "video-loop.json";
export type Trend = "first-run" | "matched" | "improved" | "regressed" | "stalled" | "mixed" | "insufficient-evidence";
/** One measured thing: how far off, in units of what is allowed. 1 is just at the limit. Null: not known. */
export type Marks = Record<string, number | null>;
interface Try {
    sha: string;
    verdict: Verdict;
    marks: Marks;
    trend: Trend;
}
export interface LoopAnswer {
    trend: Trend;
    /** Number of this try. */
    run: number;
    better: string[];
    worse: string[];
    /** Known before, not known now. */
    lost: string[];
    stop?: string;
}
export declare const loopKey: (parts: unknown) => string;
export declare function judgeTry(before: readonly Try[], now: Omit<Try, "trend">): LoopAnswer;
/** Notes this try in the report folder and compares it with the ones before. */
export declare function trackLoop(outDir: string, key: string, now: Omit<Try, "trend">): Promise<LoopAnswer>;
export {};
