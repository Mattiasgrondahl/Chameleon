import type { CheckContext } from "../checks/page.js";
import { type RawImage } from "../compare.js";
import type { Rect } from "../types.js";
import { type FrontResult } from "./result.js";
import type { SpecOf } from "./specs.js";
export declare const PLAYGROUND: string;
/** Pictures for a computer without a browser. scripts/build-playground.ts draws them. */
export declare const PICTURES: {
    readonly design: "design.png";
    readonly changed: "changed.png";
};
export declare const CASES: readonly ["story", ...string[], "settings"];
export interface Setup {
    width: number;
    /** What inventory.html is asked for, "" for the correct page. */
    query: string;
    /** In words, what was changed. */
    said: string[];
}
/** "cap-960-odd" as settings of inventory.html. Undefined when it is not one. */
export declare function setupOf(name: string): Setup | undefined;
export interface Found {
    id: string;
    text: string;
    element?: string;
    box?: Rect;
}
export interface Measured {
    /** Findings that matter, and smaller ones, which mostly follow from them. */
    main: Found[];
    small: Found[];
    /** The engine's own proposal that held in a trial, and what a new comparison found with it in place. */
    fix?: {
        css: string;
        on: string;
        left: Found[];
        small: number;
    };
    notes: string[];
    pictures: {
        design: RawImage;
        changed: RawImage;
        corrected?: RawImage;
    };
}
/** Draw the correct page, inspect the changed one against that picture, and try what the engine proposes. */
export declare function measure(ctx: CheckContext, s: Setup, folder?: string): Promise<Measured>;
/** What came of the engine's proposal, in words. */
export declare function corrected(m: Pick<Measured, "main" | "small" | "fix">): string;
/** The second page: another subject, and another kind of mistake. It only shows in a narrow window with a long text. */
export declare function settingsCase(ctx: CheckContext, folder?: string): Promise<FrontResult>;
export declare function demo(ctx: CheckContext, s: SpecOf<"demo">, folder?: string): Promise<FrontResult>;
