import type { CheckContext } from "../checks/page.js";
import type { LoadedPart } from "./part.js";
export declare const GRANT_DAYS = 30;
interface Grant {
    part: string;
    /** What the owner said yes to: `boundTo` at that time. */
    digest: string;
    until: string;
}
/** True for a page that came with the plugin: it holds nothing of the owner's. */
export declare function isBundled(url: string, baseDir: string): Promise<boolean>;
export type Permission = {
    ok: true;
    why: "bundled example" | "allowed";
} | {
    ok: false;
    why: string;
};
/** Whether playing with this part is allowed now. Worked out again for every run. */
export declare function mayPlay(ctx: CheckContext, p: LoadedPart): Promise<Permission>;
/** What a yes would cover, in plain words, one thing on each line. Nothing is left out: a list too long to read is refused. */
export declare function whatItAllows(p: LoadedPart): string[];
export declare function allow(ctx: CheckContext, p: LoadedPart, days?: number): Promise<Grant>;
export declare function disallow(ctx: CheckContext, key: string): Promise<boolean>;
export {};
