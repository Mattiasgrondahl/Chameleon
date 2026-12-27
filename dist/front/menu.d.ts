import type { CheckOutcome } from "../checks/run.js";
import { type Action } from "./result.js";
export interface Choice {
    key: string;
    label: string;
    command: string;
    next?: Action;
}
export declare const CHOICES: readonly Choice[];
export declare const menuText: () => string;
/** For a caller that is no person: the same choices, each with the command that does it. */
export declare const menuJson: () => {
    tool: string;
    needs: string;
    choices: {
        key: string;
        label: string;
        command: string;
        check?: string | undefined;
        spec?: Record<string, unknown> | undefined;
    }[];
    help: string;
};
/** Every tool with one example, and what is saved in this project. */
export declare function toolsText(parts?: readonly string[], recipes?: readonly string[]): string;
/** Every "<...>" in a spec, however deep: something only the person can fill in. */
export declare const holesOf: (v: unknown) => string[];
/** Show the menu, ask for what is missing, and return what to run. Undefined: nothing was chosen. */
export declare function askMenu(print: (s: string) => void): Promise<Action | "tools" | undefined>;
/** One result, as a person reads it: the answer, what was found, what was not looked at, what to do next. */
export declare function resultText(r: CheckOutcome, report: string): string;
