import type { CheckName } from "../checks/run.js";
import type { FrontKind } from "./specs.js";
export interface Capability {
    id: string;
    name: string;
    /** What it answers, in one line. */
    what: string;
    /** How a person might say it. */
    say: string;
    /** What has to be there. */
    needs: string;
    /** What it does on the page: looks, tries CSS in a throwaway page, or also clicks and swaps content. */
    mode: "look" | "try" | "play";
    /** Works without a browser. */
    offline?: boolean;
    /** What it cannot tell. */
    limit: string;
    /** The check that does it, or a command of its own. */
    runs: CheckName | "inspect" | "debug" | "doctor" | "annotate";
    /** A command that works as printed. Files are those of examples/playground, or a placeholder in <>. */
    example: string;
    /** Words in a request that point here. The longest list of hits wins; the order settles a tie. */
    words: RegExp;
    /** Extra guidance for the agent. */
    read?: string;
}
export declare const CAPABILITIES: readonly Capability[];
export declare const capability: (id: string) => Capability;
/** Capabilities a front command stands for. */
export declare const byKind: (kind: FrontKind | CheckName) => Capability | undefined;
/** An example with a placeholder for every file that this project may not have: a copied command must not fail on one. */
export declare function exampleHere(example: string, parts?: readonly string[]): string;
