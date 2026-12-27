import { type DebugOptions, type DebugResult, type TrialRun, type TrialStart } from "./checks/debug.js";
import type { Finding } from "./types.js";
/** Try changes for an inspection. `compared` are its findings as compared, `passive` those with likely causes first. */
export declare function inspectWithTrials(o: DebugOptions, start: TrialStart, compared: Finding[], passive: Finding[]): Promise<{
    findings: Finding[];
    trial: DebugResult;
}>;
/** The findings of an inspection with what the trials showed. */
export declare function tellTrials(raw: Finding[], passive: Finding[], run: TrialRun): Finding[];
