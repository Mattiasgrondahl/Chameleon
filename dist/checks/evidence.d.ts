import type { RawImage } from "../compare.js";
import type { Rect } from "../types.js";
export declare const evidenceId: (name: string) => string;
/** Save a PNG under an id (a later one with the same id replaces it) and drop the oldest beyond the limits. */
export declare function saveEvidence(outDir: string, name: string, png: Buffer): Promise<string>;
/**
 * Run one check. Pictures that an earlier run of it drew and this answer does not have are removed, so
 * that an old picture is never taken for one of the new answer. Only pictures that are written down as
 * drawn by the same check go. `answered` says what a run answered; a run that failed or only asked for
 * something has no answer, and removes nothing: what it drew is written down for `asked`.
 */
export declare function replacingPictures<T>(outDir: string, asked: string, run: () => Promise<T>, answered: (result: T) => {
    check: string;
    evidence: readonly string[];
} | undefined): Promise<T>;
export declare function readEvidence(outDir: string, id: string): Promise<Buffer>;
export interface Panel {
    label: string;
    image: RawImage;
    /** Boxes to outline, in the image's pixels. */
    marks?: {
        box: Rect;
        color?: string;
        label?: string;
    }[];
}
/**
 * The same crop of several images, next to each other (under each other when wide), at one scale. The
 * crop is one box for all panels, so a size or place difference shows; no panel is fitted to its content.
 */
export declare function sideBySide(panels: readonly Panel[], crop: Rect, pad?: number): Promise<Buffer>;
