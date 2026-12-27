import type { CheckOutcome } from "./checks/run.js";
import type { ReportMeta } from "./report.js";
import type { CompareResult, Severity } from "./types.js";
/** Problems at least this severe, counted as the agent sees them: one per shared mistake. */
export declare function problemsFrom(result: CompareResult, from: Severity): number;
export declare function inspectionMarkdown(result: CompareResult, meta: ReportMeta, size: string, gate?: {
    failOn: Severity;
    count: number;
}): string;
export declare function checkMarkdown(o: CheckOutcome): string;
/** Added to the end: a job can hold several summaries, and nothing in the file is replaced. */
export declare function writeSummary(file: string, text: string): Promise<void>;
