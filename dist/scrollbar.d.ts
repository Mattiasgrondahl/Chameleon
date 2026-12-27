import type { RawImage } from "./compare.js";
/**
 * Width of the page's own scrollbar at the right edge, or undefined. It is a grey strip as high as the picture with
 * nothing on it but one handle in the middle of its width and, in some browsers, a small arrow at each end.
 */
export declare function pageScrollbar(img: RawImage): number | undefined;
/** Where the design shows the scrollbar of a panel, by the exact greys of an unstyled one. */
export declare function panelScrollbar(img: RawImage): {
    x: number;
    y: number;
} | undefined;
/** The picture without the `cut` columns at its right edge. */
export declare function withoutRight(img: RawImage, cut: number): RawImage;
