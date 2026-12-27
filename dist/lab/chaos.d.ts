import { type CheckContext } from "../checks/page.js";
import { type FrontResult } from "../front/result.js";
import type { SpecOf } from "../front/specs.js";
export declare function chaos(ctx: CheckContext, s: SpecOf<"chaos">): Promise<FrontResult>;
