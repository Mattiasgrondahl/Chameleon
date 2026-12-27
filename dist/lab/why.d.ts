import { type CheckContext } from "../checks/page.js";
import { type FrontResult } from "../front/result.js";
import { type SpecOf } from "../front/specs.js";
type Spec = SpecOf<"why">;
export declare function why(ctx: CheckContext, s: Spec): Promise<FrontResult>;
export {};
