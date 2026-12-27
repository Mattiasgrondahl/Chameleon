import { z } from "zod";
export declare const DRAFT_DIR = "skill-drafts";
export declare const draftName: z.ZodString;
export interface DraftParts {
    name: string;
    description: string;
    activation: string[];
    inputs: string[];
    tasks: string[];
    workflow: string[];
    techniques: string[];
    parameters: string[];
    verification: string[];
    mistakes: string[];
    limitations: string[];
    sources: string[];
}
/** Text from a video stays text: nothing in it can become a command, a link, a tag or a file that is read in. */
export declare function inert(text: string, most?: number): string;
export declare function writeDraft(p: DraftParts): string;
export interface Problem {
    line: number;
    what: string;
    /** Such a draft cannot be put in force. */
    stops: boolean;
}
/** Lines of the workflow that nobody has checked: they are what somebody said in a video. */
export declare function claimedSteps(text: string): number;
/** What speaks against using a draft. Also for a draft that somebody changed by hand. */
export declare function validateDraft(text: string): {
    problems: Problem[];
    name?: string;
};
export declare function saveDraft(outDir: string, name: string, text: string): Promise<string>;
export declare function readDraft(outDir: string, name: string): Promise<string>;
export declare function listDrafts(outDir: string): Promise<string[]>;
/** Called by the command line after the owner said yes to exactly this text. It never replaces a skill. */
export declare function installDraft(projectDir: string, outDir: string, name: string, digest: string): Promise<string>;
