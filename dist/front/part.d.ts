import type { CheckContext, Step } from "../checks/page.js";
import { type Component } from "../rewind/spec.js";
export declare const PARTS_DIR = "design-checks";
export type Part = Component;
export interface LoadedPart {
    part: Part;
    /** Name of the part, or undefined for one made from an address and a selector. */
    key?: string;
    /** Full path of the file, and as the caller can type it. */
    file?: string;
    shown?: string;
    /** Changes with everything in the file. */
    digest: string;
    /** Approved locks of this page that take steps. Checking them clicks, so they need the same yes as the part. */
    locks?: {
        name: string;
        steps: Step[];
    }[];
}
/** Refuse a folder or file of ours that is a link: it could lead outside the project. */
export declare function notALink(path: string): void;
export declare function partNames(baseDir: string): Promise<string[]>;
/** A selector the browser refused is named with the file and field it stands in, so that can be fixed. */
export declare function whereNamed(p: LoadedPart, err: unknown): never;
/** A part by its name. Names only: neither a recipe nor a page can point somewhere else. */
export declare function loadPart(ctx: CheckContext, name: string): Promise<LoadedPart>;
/** A part that is only an address, a selector and a size: enough to look, not to play. */
export declare function adHocPart(o: {
    url: string;
    selector?: string;
    width?: number;
    height?: number;
    colorScheme?: "light" | "dark";
}): LoadedPart;
/** Where Rewind keeps the looks of this part: they belong to the folder of the file. */
export declare const folderOf: (p: LoadedPart, baseDir: string) => string;
