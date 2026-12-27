import { type CheckContext } from "../checks/page.js";
import { type FrontResult } from "./result.js";
import type { SpecOf } from "./specs.js";
export type Historical = "pass" | "fail" | "unknown";
/**
 * A check can fail, recover and fail again, so every record is looked at, in order. `episodeStart` is the
 * first failure since the last pass that was seen. A record that does not say (`gap`) may hide a recovery.
 */
export declare function historySummary(states: readonly Historical[]): {
    firstFail: number;
    lastPass: number;
    episodeStart: number;
    uncertainStart: boolean;
    recoveries: number;
    latest: Historical;
    gapSincePass: boolean;
};
/** "3 May 10:12", on the clock of this computer. The year only when it is not this one. */
export declare function dayOf(iso: string, now?: Date): string;
export declare function history(ctx: CheckContext, s: SpecOf<"history">): Promise<FrontResult>;
