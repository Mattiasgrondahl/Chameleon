import type { CheckContext } from "../checks/page.js";
import type { CheckOutcome } from "../checks/run.js";
import { type FrontKind } from "./specs.js";
/** What an answer that repeats an earlier check says first, and about that check. */
interface Before {
    headline: string;
    note: string;
}
export declare function runFront(ctx: CheckContext, kind: FrontKind, spec: Record<string, unknown>, before?: Before): Promise<CheckOutcome>;
export {};
