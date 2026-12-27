import type { LoadedPart } from "./part.js";
export declare const LAYOUT = "layout";
/** A name for an id, at most 40 characters. What is cut off, or left out as a letter we do not write, still counts: a short hash keeps two such names apart. */
export declare function slug(s: string): string;
/** Two selectors of "keep" can give one name, as ".card" and "#card" do. Only then a hash keeps them apart. */
export declare function stillId(selector: string, keep: readonly string[]): string;
/**
 * Every check this part requires, from its file. A run reports on all of them, whatever came back: a
 * recipe can name some of these, and cannot leave one out.
 */
export declare function requiredChecks(p: LoadedPart): string[];
