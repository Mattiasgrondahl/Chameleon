import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { type SceneOutcome } from "../scene/common.js";
import { fitReply } from "../scene/index.js";
import { type Move } from "./path.js";
import { ANALYSIS_VERSION } from "./timeline.js";
export declare const VIDEO_OPS: readonly ["look", "frames", "track", "camera", "effects", "views", "compare", "learn", "note", "ask", "draft"];
export type VideoOp = (typeof VIDEO_OPS)[number];
/** What people say for them. */
export declare const VIDEO_WORDS: Record<string, VideoOp>;
export interface VideoOutcome extends SceneOutcome {
    op: VideoOp;
    title: string;
    details: Record<string, unknown>;
}
export declare function videoOp(spec: unknown): VideoOp;
type Parse = <T extends z.ZodType>(schema: T) => z.output<T>;
export declare function runVideo(ctx: CheckContext, spec: unknown, parse: Parse): Promise<VideoOutcome>;
/** A box drawn tight around what moves a little looks the same as a window that something slides through. */
export declare const noWayOfItsOwn: (id: string) => string;
/**
 * The largest movement is the one that is meant. A small one before or after it is not. Of those that are about as
 * large, as there and back are, it is the first: a px of noise would otherwise say when the whole thing starts.
 */
export declare function meant<T extends {
    m: Move;
}>(list: readonly T[]): T | undefined;
/** The report folder as an option, when it is not the usual one: without it, a command looks for the draft in the wrong place. */
export declare function outOption(ctx: CheckContext): string;
type Reply = Parameters<typeof fitReply>[0] & {
    evidence: string[];
};
/** Lists get shorter from their end until the reply fits. How much is missing is said, and the file has all. */
export declare function fitVideo<T extends Reply>(full: T): T;
export { ANALYSIS_VERSION };
