import { type CheckContext } from "../checks/page.js";
import type { Timing } from "../front/play.js";
import { type FrontResult } from "../front/result.js";
import type { SpecOf } from "../front/specs.js";
/** The clock for one interaction. Its answer comes from globalThis[Symbol.for("design-inspector.clock")](). */
export declare const clockFor: (t: Timing, waitMs: number) => string;
export declare function speed(ctx: CheckContext, s: SpecOf<"speed">): Promise<FrontResult>;
