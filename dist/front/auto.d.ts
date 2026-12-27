import { type CheckContext } from "../checks/page.js";
import type { Budget } from "./gate.js";
import { type FrontResult } from "./result.js";
import type { SpecOf } from "./specs.js";
type Spec = SpecOf<"auto">;
type Setting = Pick<Spec, "height" | "colorScheme">;
export declare function auto(ctx: CheckContext, s: Spec): Promise<FrontResult>;
/** What a comparison with a design did not look at. `belowPx` is there when the page goes on under the picture. */
export declare function comparisonSkipped(r: {
    canvas: {
        height: number;
    };
    belowPx?: number;
}, page: boolean): string[];
/** The report has an entry for each place, so it can count more than the differences that are told here. */
export declare function reportSentence(entries: number, differences: number): string;
/** A page without a design: where it breaks between a phone and a desktop. */
export declare function widthsOnly(ctx: CheckContext, s: Setting & {
    url: string;
    selector?: string;
    budget?: Budget;
    widths?: number[];
    part?: string;
}): Promise<FrontResult>;
/** What a word without a dash means after `check`: a page, an image, or the name of a part or recipe. */
export declare function wordIs(word: string, baseDir: string): "page" | "image" | "name" | undefined;
export {};
