import type { CheckContext } from "../checks/page.js";
export interface Segment {
    id: string;
    /** ms. Not there when the file has no times. */
    start?: number;
    end?: number;
    text: string;
    /** Reads like an order to whoever reads it, and not like something said about the subject. */
    suspicious?: boolean;
}
export interface Transcript {
    kind: "srt" | "vtt" | "timed-text" | "plain";
    name: string;
    sha: string;
    timed: boolean;
    segments: Segment[];
    warnings: string[];
}
export declare const readings: (text: string) => string[];
export declare const suspicious: (text: string) => boolean;
/** Characters nobody sees: a text can hide in them that only a machine reads. */
export declare const UNSEEN: RegExp;
export declare function parseTranscript(raw: string, name: string, long?: number): Transcript;
export declare function readTranscript(ctx: Pick<CheckContext, "readPath">, path: string, long?: number): Promise<Transcript>;
