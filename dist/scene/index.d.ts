import type { CheckContext } from "../checks/page.js";
import type { Cause, SceneOutcome } from "./common.js";
export declare const SCENE_OPS: readonly ["model", "light", "material", "camera", "animation", "vfx", "timeline"];
export type SceneOp = (typeof SCENE_OPS)[number];
export declare const SCENE_TITLES: Record<SceneOp, string>;
/** The `op` of a scene spec. Undefined: the framing check. */
export declare function sceneOp(spec: unknown): SceneOp | undefined;
type Parse = <T extends import("zod").ZodType>(schema: T) => import("zod").output<T>;
export declare function runScene(ctx: CheckContext, op: SceneOp, parse: Parse): Promise<SceneOutcome>;
/** What a tool's reply says about the causes. The rest is in the result file. */
export declare function shortScene(r: SceneOutcome): Record<string, unknown>;
interface Reply {
    headline: string;
    problems: {
        detail: string;
    }[];
    notes: string[];
    details: Record<string, unknown>;
}
/** Leave out the least useful parts until a reply is short enough. The result file and the report hold all of it. */
export declare function fitReply<T extends Reply>(full: T): T;
export declare const sayCause: (c: Cause) => string;
export {};
