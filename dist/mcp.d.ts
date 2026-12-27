import { z } from "zod";
import type { Finding } from "./types.js";
/**
 * The schema as an agent reads it, shorter than the one that is enforced: limits a caller hardly
 * ever meets are left out (breaking one gets an error that names it), and a box or a try is told in words.
 */
export declare function leanSchema(schema: Record<string, unknown>): Record<string, unknown>;
/** Whether a file name holds characters that could make it read as something else than it is. */
export declare function hidesText(name: string): boolean;
/**
 * A tool's arguments, with nothing dropped in silence: a misspelled "colorScheme" would otherwise give an
 * answer about something that was never looked at. The refusal names the key, and the one probably meant.
 */
export declare function strictArguments<T extends z.ZodRawShape>(shape: T): z.ZodObject<{ -readonly [P in keyof T]: T[P]; }, z.core.$strict>;
/**
 * The report folder for an MCP call: always inside the project's .design-inspector, also by
 * default. A symlink or junction at .design-inspector could point reports at other project files
 * (src/) or outside the project, and a custom outDir must not overwrite project files that happen
 * to be called report.html or history.json.
 */
export declare function confineReportDir(outDirArg: string | undefined, baseDir: string | undefined): string;
/**
 * The forUser problem list: big and medium first (small ones only fill what is left, so "ignore"
 * items do not read as problems), and the same sentence on several elements (two cards with the
 * same padding) said once with a count, not repeated.
 */
export declare function plainProblems(findings: Finding[]): string[];
/** Set when an inspection runs after the loop limit was already reached. */
export declare function loopOverNote(progress: {
    iteration: number;
    maxIterations: number;
}): string | undefined;
export declare function startMcpServer(): Promise<void>;
