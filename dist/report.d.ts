import type { Progress } from "./history.js";
import type { CompareResult, Finding } from "./types.js";
export interface ReportMeta {
    referenceName: string;
    currentSource: string;
    generatedAt: string;
    threshold: number;
    browserVersion?: string;
}
export interface ReportPaths {
    dir: string;
    json: string;
    html: string;
    diffPng: string;
    currentPng: string;
    referencePng: string;
}
export declare function escapeHtml(s: string): string;
export declare const MATCH_RATIO_NOTE = "Share of compared pixels within the colour threshold. Not a perceptual or design-accuracy score: large flat backgrounds inflate it and small meaningful changes barely move it.";
export declare function buildJson(result: CompareResult, meta: ReportMeta, progress?: Progress): object;
/** What was left out when the page is taller than what was captured. */
export declare function belowNote(result: CompareResult): string | undefined;
/**
 * One plain sentence that says how the page stands: what to fix and what to ignore.
 * "3 things to fix (2 big, 1 medium), 5 small ones you can ignore".
 */
export declare function verdictLine(result: CompareResult, progress?: Progress): string;
/**
 * A plain sentence for one finding, raw selector in parentheses. Unknown categories fall
 * back to the old technical format so nothing is ever lost.
 */
export declare function describeFinding(f: Finding): string;
/**
 * Sentence for the person, from forUser.problems: no selector (it is in findings[] for when they
 * ask) and a note saying which number is a rough guess. When the finding names an element and a
 * CSS property, the page's value comes from the browser and is exact; only the design's value was
 * read off the image. Big and medium findings only.
 */
export declare function describeForUser(f: Finding): string;
/** Plain importance label, with a caution when the number is only a rough guess. */
export declare function friendlyTag(f: Finding): string;
/**
 * 2 to 4 plain lines on what to do next, chosen from the loop state. Problems are named by their
 * number in the list, or by `ids` (one per finding) where the reader has no numbered list.
 */
export declare function nextSteps(result: CompareResult, progress?: Progress, audience?: "agent" | "user", ids?: string[]): string[];
export declare function summarize(result: CompareResult, progress?: Progress, limit?: number): string;
/**
 * Create the report directory. When this call creates it, also write a .gitignore
 * containing "*" so screenshots and reports stay out of the user's repository. An
 * existing directory (possibly holding tracked files) is left alone, except a folder named
 * .design-inspector (or one inside it): that one is always ours, so a missing ignore file is
 * added there too (a folder copied or created by hand would otherwise get committed).
 */
export declare function ensureOutDir(outDir: string): Promise<void>;
export declare function buildHtml(result: CompareResult, meta: ReportMeta, progress?: Progress): string;
export declare function writeReport(outDir: string, result: CompareResult, meta: ReportMeta, progress?: Progress): Promise<ReportPaths>;
/**
 * Replace several report files as one step, as far as a file system allows. Every target is
 * checked and every new file written to a temp file first; then every existing target is moved
 * aside to a backup, and only then are the new files moved in. A failure at any point puts the
 * backups back and removes what was moved in, so the folder holds the whole previous report or
 * the whole new one, never a mix (a file another program holds open, for one, stops it at the
 * backup step, before anything was replaced). Only a crash in the middle leaves backups, which
 * the next write puts back or removes (sweepLeftovers).
 */
export declare function replaceFiles(entries: [string, string | Buffer][], move?: (from: string, to: string) => Promise<void>): Promise<void>;
/**
 * Temp files and backups left by an inspection that was killed mid-write (their pid is gone): a
 * temp file is removed; a backup goes back to its name when that is empty (the old file), else it
 * is removed (the new file was already in place).
 */
export declare function sweepLeftovers(outDir: string): Promise<void>;
/**
 * Write a report file without ever writing through what is already at `path`. The data goes to a
 * new temp file next to it (created exclusively, so an existing name, link or not, is never
 * opened), which then replaces the directory entry by rename. A symlink or hard link at `path`
 * is replaced, not followed: the file it pointed at keeps its content. An interrupted write
 * leaves the old file and at most a stray temp file, never a half-written report. A directory or
 * other non-file at `path` is refused.
 */
export declare function replaceFile(path: string, data: string | Buffer): Promise<void>;
