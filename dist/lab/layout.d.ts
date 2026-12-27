import type { CaptureSession } from "../capture.js";
import type { Check } from "../checks/verdict.js";
import type { Component } from "../rewind/spec.js";
import type { DomElement, Rect } from "../types.js";
/** What a look is taken under, as far as it changes what an answer means. */
interface Under {
    state?: string;
    scenario?: string;
}
/** `cut`: what is wrong with a part to keep that is still there, by its selector. */
export interface Measured {
    checks: Check[];
    boxes: Map<string, Rect>;
    notes: string[];
    cut: Map<string, string>;
}
/** Where everything is that the part file names, one answer for each "see" entry, and one for the layout. */
export declare function measure(s: CaptureSession, part: Component, shot: {
    elements: DomElement[];
    truncated: boolean;
    overflowX: number;
}, width: number, at?: Under): Promise<Measured>;
export {};
