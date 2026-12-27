import type { Rect } from "../types.js";
import type { Picture } from "./open.js";
export interface View {
    id: string;
    t: number;
    /** px of the video. */
    box: Rect;
    widthToHeight: number;
    /** Share of its box that it fills. */
    filled: number;
    colours: {
        color: string;
        share: number;
    }[];
    /** Difference to the nearest other view, 0 to 1. */
    apart: number;
    /** It touches the edge of the picture: part of it can be missing. */
    cut: boolean;
}
export interface ViewsAnswer {
    verdict: "found" | "unknown";
    views: View[];
    looked: number;
    /** Frames that show nothing the chosen ones do not show. */
    repeated: number;
    /** Largest and smallest width for the same height. A thing seen from several sides changes it, a flat card too. */
    widthToHeight?: {
        least: number;
        most: number;
    };
    notes: string[];
}
export declare class ViewFinder {
    private readonly looks;
    private looked;
    feed(p: Picture): void;
    answer(most: number, video: {
        width: number;
        height: number;
    }): ViewsAnswer;
}
