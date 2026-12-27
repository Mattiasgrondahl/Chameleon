import { type BrowserChoice, type CaptureOptions, type ColorScheme, type WaitUntil } from "./capture.js";
import { type RawImage } from "./compare.js";
import type { PinnedFetch } from "./pinned.js";
import { type Progress } from "./history.js";
import { type ReportMeta, type ReportPaths } from "./report.js";
import type { CompareResult, DomElement, Finding, Rect } from "./types.js";
export { InputError } from "./capture.js";
/** One inspection: capture (or load) the implementation, compare, report, track progress. */
export interface InspectOptions {
    /** Reference image path (PNG, JPEG or WebP). */
    reference: string;
    /**
     * Page to capture. Either this or `current`. An http(s) or file URL; a local file path
     * (absolute, or relative to baseDir) is turned into a file:// URL.
     */
    url?: string;
    /** Existing implementation screenshot. Pixel-only comparison. */
    current?: string;
    width?: number;
    height?: number;
    fullPage?: boolean;
    masks?: Rect[];
    threshold?: number;
    waitMs?: number;
    /** When the page counts as loaded. Default networkidle (http) or load (file). */
    waitUntil?: WaitUntil;
    /** Page load timeout in ms. Default 30000. */
    timeoutMs?: number;
    browser?: BrowserChoice;
    searchRadius?: number;
    /** Report directory. Default .design-inspector */
    outDir?: string;
    maxIterations?: number;
    /** Start a new iteration history. */
    reset?: boolean;
    /** Resolve relative paths against this directory. Default process.cwd(). */
    baseDir?: string;
    /** Keep one browser open between inspections (MCP server). */
    reuseBrowser?: boolean;
    /** Stop searching for elements after this many ms. Default 20000. */
    timeBudgetMs?: number;
    /**
     * The reference is an export at this multiple of the page size (2 for a 2x or retina export,
     * 3 for 3x). It is scaled down by this factor before the comparison, and the page is captured at
     * that pixel ratio and scaled down the same way. Default: none.
     */
    referenceScale?: number;
    /** Accept invalid or self-signed HTTPS certificates when capturing. Default false. */
    ignoreHTTPSErrors?: boolean;
    /** Passed to capturePage: file: requests that fail this check are blocked. Used by the MCP server. */
    allowFileUrl?: (href: string) => boolean;
    /** Passed to capturePage: http(s) requests that fail this check are blocked. Used by the MCP server. */
    allowHttpRequest?: (url: URL, navigation: boolean) => boolean;
    /** Passed to capturePage: hosts of allowed requests for which this is true are blocked. Used by the MCP server. */
    refuseResolvedHost?: (host: string) => Promise<boolean>;
    /** Passed to capturePage: fetches resources with the address check inside the connection. Used by the MCP server. */
    pinnedFetch?: PinnedFetch;
    /** Passed to capturePage: WebSocket targets that fail this check are blocked. Used by the MCP server. */
    allowWebSocket?: (url: URL) => boolean;
    directHosts?: readonly string[];
    /** False: leave every finding on its own, without looking for a shared cause. Default true. */
    causes?: boolean;
    /**
     * Also try up to this many likely CSS changes, each in a throwaway page, and tell in the findings
     * what held (0 to 12). Default 0: nothing is tried. One screen of a page only. Never edits a file.
     */
    trials?: number;
    /** prefers-color-scheme for the capture. Default "light". Use "dark" for a dark-mode design. */
    colorScheme?: ColorScheme;
    /** Aborts when the caller gives up: the page is closed and nothing is written. */
    signal?: AbortSignal;
}
/** Mean relative luminance (0 black to 1 white) of an RGBA image, sampled on a grid. */
export declare function meanLuminance(img: RawImage): number;
/**
 * A warning when the design looks dark, the page has a dark-mode style, and it was captured
 * in light mode: the findings would then ask for hard-coded dark colours instead.
 */
export declare function darkModeWarning(referenceLuminance: number, darkSchemeRule: boolean, scheme: ColorScheme | undefined): string | undefined;
export interface InspectOutcome {
    result: CompareResult;
    paths: ReportPaths;
    progress: Progress;
    meta: ReportMeta;
    /** Stable codes of the special warnings in result.warnings, such as RETINA_REFERENCE_CODE. */
    warningCodes: string[];
}
/** Code of the warning that the reference looks like a 2x or 3x export. */
export declare const RETINA_REFERENCE_CODE = "retina-reference";
/**
 * Turn what the user passed as `url` into a URL: Windows drive paths and existing local
 * files (absolute or relative to base) become file:// URLs, with their ?query or #/route if they
 * have one; anything with a scheme is left for assertSupportedUrl to check.
 */
export declare function normaliseUrl(raw: string, base: string): string;
/** Throw an InputError when a file:// URL points at a file that does not exist. */
export declare function assertLocalFileExists(href: string): void;
/**
 * The page part of the history signature: origin and path. Query strings (cache
 * busting) and plain #anchors do not make a different task; hash routes (#/...) do.
 */
export declare function pageKey(href: string): string;
/**
 * A full-page reference captured as a viewport the reference's height opens a browser
 * window that tall, which changes viewport-relative layout (100vh heroes, sticky footers).
 * Returns a warning suggesting fullPage with a real screen height, or undefined.
 */
export declare function tallReferenceWarning(reference: {
    width: number;
    height: number;
}, o: Pick<InspectOptions, "url" | "height" | "fullPage">): string | undefined;
/** The browser window height for a capture when the caller gave none. */
export declare function defaultViewportHeight(reference: {
    width: number;
    height: number;
}, o: Pick<InspectOptions, "width" | "height" | "fullPage">): number;
/** A warning when fullPage chose the window height itself (the reference is taller than a screen). */
export declare function fullPageHeightWarning(reference: {
    width: number;
    height: number;
}, o: Pick<InspectOptions, "url" | "width" | "height" | "fullPage">): string | undefined;
/**
 * A warning when the reference is about 2x or 3x as wide as the page it is compared with
 * (a retina or Figma 2x export). Without it every position, size and font finding is off by
 * that factor and looks like a real bug. 1.5x and 4x are less usual, so they are named only when
 * the two heights (when given) agree with the factor too. Returns undefined when the widths match
 * or are unrelated.
 */
export declare function retinaReferenceWarning(referenceWidth: number, pageWidth: number, heights?: {
    reference: number;
    page: number;
}): string | undefined;
/**
 * The default flow sets the viewport to the reference width, so retinaReferenceWarning always
 * sees a ratio of 1 there. This fallback looks at the width alone: a reference that is exactly
 * a common 2x or 3x export width (2880 = 2 x 1440, 1170 = 3 x 390) gets a "may be" warning.
 * Normal 1x widths (1440, 1920, ...) never warn. Only used when no width was given.
 */
export declare function retinaWidthWarning(referenceWidth: number, referenceHeight: number): string | undefined;
/**
 * The factor when every font size read off the design is the same multiple of the page's, as with a
 * 1.5x to 4x export opened in a window of the design's own width (where the two widths agree). Two
 * different page sizes are needed: one wrong rule on several elements is an ordinary mistake.
 */
export declare function fontScale(findings: Finding[]): number | undefined;
/**
 * The finding that asks for space above the first element where the design has something drawn
 * there: a browser or phone bar in the picture, or a part the page lacks. Blank space is not one.
 */
export declare function barAboveFinding(design: RawImage, findings: Finding[], elements: Pick<DomElement, "selector" | "box">[]): {
    finding: Finding;
    height: number;
} | undefined;
/**
 * What is wrong with the design file itself, found before the page is blamed. Silent without findings:
 * then nothing is there to be misled by. Lowers the findings that the file cannot support.
 */
export declare function designFileWarnings(design: RawImage, page: RawImage, findings: Finding[], o: {
    url?: boolean;
    width?: number;
    elements?: Pick<DomElement, "selector" | "box">[];
}): {
    code: string;
    text: string;
}[];
/**
 * Share of the canvas hidden by masks (their union, on a 4px grid so it stays cheap on big
 * pages). Overlapping masks count once.
 */
export declare function maskedShare(masks: Rect[] | undefined, canvas: {
    width: number;
    height: number;
}): number;
/** A warning when masks hide so much that "no differences" would mean nothing. */
export declare function maskCoverageWarning(share: number): string | undefined;
/** Refuse to run when a report file would overwrite the user's own input image. */
export declare function assertInputNotInOutDir(outDir: string, inputs: {
    label: string;
    path: string;
}[]): void;
/**
 * Shrink an Nx image to 1x. The design and the page's own Nx screenshot both go through here: shrunk
 * text and edges never look like text drawn at 1x, so only the same resize on both sides compares.
 */
export declare function shrink(bytes: Buffer, scale: number): Promise<Buffer>;
/** An image file as pixels, an Nx export shrunk to 1x. Every failure is an InputError that names the file. */
export declare function loadInput(label: string, path: string, scale?: number): Promise<RawImage>;
/** How to open the page, with the caller's request filter. Every capture of a check goes through this. */
export declare function captureOptionsFrom(o: Omit<InspectOptions, "reference">): Omit<CaptureOptions, "url" | "width" | "height">;
export declare function runInspection(o: InspectOptions): Promise<InspectOutcome>;
