import type { CheckContext } from "../checks/page.js";
import { type CssChange, type FrontKind } from "./specs.js";
/** Input that cannot be understood: exit code 2, with the hint to --help. */
export declare class FrontUsage extends Error {
}
export interface Shell {
    ctx: CheckContext;
    /** Options as they were typed. */
    values: Record<string, unknown>;
    print: (s: string) => void;
    terminal: boolean;
}
/** ".card { padding: 24px; gap: 8px }" as single CSS changes. */
export declare function cssChanges(raw: string): CssChange[];
/** Kinds of `check <kind> <spec.json>` that are no command of their own. */
export declare const SPEC_KINDS: ("auto" | "chaos" | "demo" | "game" | "help" | "history" | "instructions" | "library" | "lock" | "motion" | "preview" | "regions" | "rewind" | "scenario" | "scene" | "speed" | "stress" | "style" | "video" | "why")[];
/** Turn words and options into the spec of `kind`. An option that kind does not know is refused before this. */
export declare function specFrom(kind: FrontKind, words: readonly string[], values: Record<string, unknown>, baseDir: string): Record<string, unknown>;
/** Run one of the simple commands and print it. Returns the exit code. */
export declare function runFrontCommand(kind: FrontKind, spec: Record<string, unknown>, sh: Shell): Promise<number>;
/**
 * `allow <part>`: the owner's yes to clicking and test content. It asks at the keyboard. There is no
 * option that answers for the owner, and no tool of an agent reaches this.
 */
export declare function runAllow(words: readonly string[], sh: Shell): Promise<number>;
