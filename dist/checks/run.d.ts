import type { CheckContext } from "./page.js";
import type { Action, Need } from "../front/result.js";
import { type Verdict } from "./verdict.js";
export declare const CHECKS: readonly ["lock", "stress", "scenario", "instructions", "regions", "style", "game", "motion", "scene", "video", "rewind", "auto", "help", "demo", "chaos", "why", "preview", "history", "speed", "library"];
export type CheckName = (typeof CHECKS)[number];
/** What a caller gets: short, with ids to ask for more. The whole result is in `file`. */
export interface CheckOutcome {
    check: CheckName;
    verdict: Verdict;
    /** Nothing was compared: a pass means that it was done, and not that something fits. */
    done?: true;
    /** One line for a person. */
    headline: string;
    /** Failures first, then what could not be judged. Passed ones are only counted. */
    problems: {
        id: string;
        verdict: Verdict;
        detail: string;
    }[];
    passed: number;
    details: Record<string, unknown>;
    evidence: string[];
    notes: string[];
    /** Relative to the report folder. */
    file: string;
    page: string;
    /** Only from the simple commands (src/front). Handle of this result, for "why" and "check again". */
    run?: string;
    /** What was looked at, and what was not. */
    tested?: string;
    skipped?: string[];
    /** What can be done next, as the spec of another check. */
    next?: Action[];
    /** There is no answer yet, because this is missing. */
    needs?: Need;
}
export declare function runCheck(ctx: CheckContext, check: CheckName, spec: unknown): Promise<CheckOutcome>;
/** The folder whose lock is the turn for a report folder. Outside it: a run that only asks writes nothing into the project. */
export declare function turnOf(outDir: string): Promise<string>;
