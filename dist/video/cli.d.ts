import { type CheckOutcome } from "../checks/run.js";
import { type Shell } from "../front/cli.js";
import { type VideoOp } from "./index.js";
export declare const VIDEO_OPTIONS: string[];
export declare const VIDEO_SHARED: string[];
/** 1500ms, 1.5s, 1:05 or 1:02:03. A bare number could mean either, so it is refused. */
export declare function timeOf(raw: string, flag: string): number;
export declare function specOf(op: VideoOp, words: readonly string[], v: Record<string, unknown>, baseDir: string): Promise<Record<string, unknown>>;
/** The answer for a person, the same for `video look clip.webm` and `check video spec.json`. */
export declare function printVideo(r: CheckOutcome, outDir: string, print: (text: string) => void): void;
export declare function runVideoCommand(words: readonly string[], sh: Shell): Promise<number>;
