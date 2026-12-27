import type { CompareOptions, CompareResult, DomElement, Finding, Rect } from "./types.js";
export interface RawImage {
    data: Buffer;
    width: number;
    height: number;
    /**
     * Set when the source was a lossy JPEG or lossy WebP. Its colours (thin text
     * above all) are blurred by compression, so the other side is put through the
     * same loss before they are compared.
     */
    lossy?: {
        chroma: string;
    };
    /**
     * Estimated JPEG quality (1-100) of a lossy JPEG source, read from its luma
     * quantisation table. Undefined when unknown (WebP, or no table found); the
     * comparison then degrades at quality 90.
     */
    quality?: number;
    /**
     * The libjpeg/mozjpeg preset quantisation table (0-8) whose scaled form best fits the
     * source's luma table: 0 is the IJG / Annex K table (libjpeg, browsers), 3 the mozjpeg
     * default. The comparison re-encodes with the same table so both sides carry the same loss.
     */
    quantTable?: number;
    /**
     * Mean absolute difference per coefficient between the source's luma table and the best
     * preset fit. 0 for libjpeg or mozjpeg output; larger for encoders with their own tables
     * (Photoshop, some cameras), whose loss the comparison can only approximate. Infinity for a
     * JPEG stored turned (EXIF orientation).
     */
    quantFitError?: number;
    /** The JPEG source is progressive. With mozjpeg's trellis quantisation that changes the decoded pixels. */
    progressive?: boolean;
    /**
     * Quantiser settings read from a lossy WebP's VP8 frame header. The comparison searches for
     * the WebP quality whose re-encode of the implementation carries the same settings, so both
     * sides get the same loss.
     */
    webp?: Vp8Header;
    /** Encoded format of the source, when loadImage read one. */
    format?: "jpeg" | "webp" | "png" | string;
    /**
     * Share (0.05 to 1) of the source that is transparent. It is laid on white here, so a design
     * for a page of another colour reads as white there. Unset below 0.05: rounded corners and shadows.
     */
    clear?: number;
    /** The source is a CMYK (print) file: its colours were converted and are not the screen colours. */
    cmyk?: true;
}
/** Quantiser and loop-filter settings of a VP8 key frame. */
export interface Vp8Header {
    /** Base luma AC quantiser index (0-127). */
    yAcQi: number;
    /** Per-segment quantiser values when segmentation is on (absolute or delta, see `segmentAbsolute`). */
    segments?: number[];
    segmentAbsolute?: boolean;
    filterLevel: number;
    sharpness: number;
}
/**
 * Read the quantiser settings of a lossy WebP's key frame (RFC 6386 sections 9.2-9.6).
 * Undefined for anything that is not a lossy WebP key frame.
 */
export declare function readVp8Header(buf: Buffer): Vp8Header | undefined;
/**
 * The WebP quality whose re-encode of `data` best reproduces a reference with frame header
 * `target`: a binary search on the base quantiser (which falls as quality rises), then the
 * neighbouring qualities, preferring an exact header match. Undefined when no header is known.
 */
export declare function fitWebpQuality(data: Buffer, width: number, height: number, target: Vp8Header): Promise<{
    quality: number;
    encoded: Buffer;
    exactHeader: boolean;
} | undefined>;
/** True when the JPEG's frame header (before the first scan) is a progressive SOF. */
export declare function jpegIsProgressive(buf: Buffer): boolean;
/**
 * Estimate the IJG quality a JPEG was saved at: the quality whose scaled standard
 * luma table is closest to the file's. Exact for libjpeg(-turbo) and sharp output;
 * an approximation for encoders with custom tables.
 */
export declare function estimateJpegQuality(buf: Buffer): number | undefined;
/**
 * Best (table preset, quality) fit for a JPEG's luma table, with the mean absolute error per
 * coefficient. Undefined when the file has no luma table.
 */
export declare function fitJpegQuantisation(buf: Buffer): Promise<{
    quality: number;
    table: number;
    error: number;
} | undefined>;
/** Above this mean error per coefficient the reference's encoder is unknown and its loss only approximated. */
export declare const QUANT_FIT_TOLERANCE = 0.5;
/**
 * True for a lossy WebP (a 'VP8 ' bitstream, also inside VP8X or an animation frame);
 * false for lossless 'VP8L' or anything that is not WebP.
 */
export declare function isLossyWebp(buf: Buffer): boolean;
/**
 * Largest image decoded, in pixels (64 MP, about 256 MB as RGBA). A page design is far smaller;
 * a crafted or accidental giant image would otherwise exhaust memory before any check runs.
 */
export declare const MAX_IMAGE_PIXELS = 64000000;
/**
 * True when the image is stored turned or mirrored and carries the EXIF tag to undo it, as
 * browsers and viewers do. Not for WebP: Chromium shows it as stored.
 */
export declare function isTurned(meta: {
    format?: string;
    orientation?: number;
}): boolean;
/** Decode PNG, JPEG or WebP (or a file path to one) to flat RGBA, the way viewers show it. */
export declare function loadImage(file: string | Buffer): Promise<RawImage>;
/**
 * `clean` put through the same loss as the lossy image `source`, and whether that loss was
 * reproduced exactly (if not, compression noise stays in the comparison).
 * A masked area may show other content (an ad), whose ringing would leak into the pixels next to
 * the mask, as they share compression blocks. So `source`'s own pixels are put under the masks first.
 * Only the area both images share is compressed: the encoder of `source` saw exactly that area
 * (a longer page gives other blocks at its bottom and other WebP settings), and a page of any
 * height stays within the format's size limit.
 */
export declare function matchLoss(source: RawImage, clean: RawImage, masks: Rect[]): Promise<{
    data: Buffer;
    exact: boolean;
}>;
export declare function toPng(data: Buffer, width: number, height: number): Promise<Buffer>;
/**
 * Merge findings that share a key (two diff regions over one element, or an element finding
 * and a region finding for the same thing), so one fix is listed and scored once. The first
 * finding keeps its place; the text of the more severe one wins, with the highest severity
 * and confidence, and the regions are joined.
 */
export declare function dedupeByKey(findings: Finding[]): Finding[];
/**
 * The reference-position box of a position finding: the area the element left. analyze.ts
 * writes expected "top-left ≈ (x, y)" and actual "top-left (x, y)", so the shift is their
 * difference, applied to the finding's (current) region. Undefined for anything else.
 */
export declare function vacatedBox(f: Finding): Rect | undefined;
/** Largest pixel delta for which a lossy reference caps a geometry finding at low confidence. */
export declare const LOSSY_SMALL_DELTA_PX = 6;
/**
 * A lossy JPEG or WebP reference blurs edges by a pixel or two, so a small estimated
 * spacing, position or radius delta read off it is uncertain. Such a finding keeps its
 * severity (the loop still sees it) but gets low confidence. The delta is read from the
 * numbers in `expected` and `actual`, which analyze.ts writes in the same order
 * ("padding top ≈ 24px, left ≈ 24px" / "padding top 12px, left 12px", "top-left ≈ (x, y)" /
 * "top-left (x, y)", "border-radius ≈ 10px" / "border-radius 4px"). A finding whose numbers
 * do not pair up is left unchanged.
 */
export declare function capLossyConfidence(f: Finding): Finding;
/**
 * The offset (in the current image) by which the region's content moved, when it only moved
 * by up to MAX_SHIFT px: shifting by it must explain at least 75% of the difference. When
 * several offsets explain it equally (a rule across the page), the smallest one is returned.
 */
export declare function estimateShift(ref: Buffer, cur: Buffer, width: number, height: number, region: Rect): {
    dx: number;
    dy: number;
} | undefined;
/**
 * The offset (dx, dy) by which the whole implementation is drawn off a same-size reference
 * (reference pixel (x, y) shows implementation pixel (x + dx, y + dy)), up to GLOBAL_SHIFT px,
 * or undefined when the two line up or no single offset explains them. Decided on the
 * reference's edge pixels (where it changes from one pixel to the next), the only ones an
 * offset can tell apart: the best offset must match at least half of them, and either clearly
 * more than comparing in place does or leave at most half its mismatches. A local change (a recoloured area, new text) matches at no
 * offset, and content that moved in one part of the page leaves the rest matching in place,
 * so neither passes for a page offset.
 */
export declare function globalOffset(reference: RawImage, current: RawImage): {
    dx: number;
    dy: number;
} | undefined;
/** RGBA pixels moved so that output (x, y) is input (x + dx, y + dy), edge pixels repeated. */
export declare function offsetPixels(data: Buffer, width: number, height: number, dx: number, dy: number): Buffer;
/**
 * The region's reference pixels are the implementation's drawn half a pixel off (a fractional
 * left or transform): the average of two or four neighbouring implementation pixels removes
 * at least 40% of the difference. Re-rasterised glyphs are no exact average of their old pixels,
 * so the bar is looser than estimateShift's. Used only for the page-level summary over regions
 * that low element findings already cover, which must not count a sub-pixel offset as a
 * repeated change. Large regions are sampled on a grid.
 */
export declare function halfShifted(ref: Buffer, cur: Buffer, width: number, height: number, region: Rect): boolean;
/**
 * Longest thin straight line of set pixels of `mask` inside `r`: a horizontal run of pixels
 * whose vertical extent is at most LINE_MAX_THICKNESS, or the same turned 90 degrees. A
 * moved border or box side gives one; changed text and filled areas give thick blobs.
 */
export declare function longestRun(mask: Uint8Array, width: number, r: Rect): number;
/**
 * True when differing pixels lie in or near the finding's region (or the place a moved
 * element left). The margin allows for regions that name the current box of something the
 * reference draws a little larger or elsewhere.
 */
export declare function hasDiffNear(mask: Uint8Array, width: number, height: number, f: Finding): boolean;
/**
 * Whether finding `f` read the look of the letters or drawing (weight, lines, other content) off
 * mask paint. A mask over part of an element counts as ink, and a text that stands higher or lower
 * in the design is covered in one picture and not in the other, so the reading says nothing. That
 * is only so when the pixels the mask leaves free are the same in both pictures, at one offset:
 * a changed word, weight or picture beside the mask is no such copy and is still told. A place
 * the mask mostly covers in the design is no copy either: nothing there was compared.
 */
export declare function lettersUnderMask(f: Finding, box: Rect, ref: Buffer, cur: Buffer, flags: Uint8Array, width: number, height: number): boolean;
/**
 * A bigger heading or more padding earlier in the flow pushes everything after it. The
 * pushed elements' position findings then outrank their cause and ask for the wrong fix.
 * A position finding whose element sits after (below, or right of, along the shift) an
 * element with a layout finding (or a container of one) is kept, but at low severity and
 * confidence and pointing at the cause, so it ranks below it and comes back after the fix if
 * it was real.
 */
export declare function demoteSideEffects(findings: Finding[], elements: DomElement[]): Finding[];
/** A part that turns without end, such as a spinner, stands at another angle in every picture. That is no mistake. */
export declare function turning(findings: Finding[], elements: readonly DomElement[], ref: Buffer, cur: Buffer, w: number, h: number): Finding[];
export declare function compareImages(reference: RawImage, current: RawImage, options?: CompareOptions): Promise<CompareResult>;
