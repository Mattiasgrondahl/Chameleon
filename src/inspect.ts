import { existsSync, lstatSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { assertFileUrlIsFile, assertScaledFits, assertSupportedUrl, CancelledError, capturePage, InputError, redactText, redactUrl, saysOtherPage, ScaledCaptureTooLarge, type BrowserChoice, type CaptureOptions, type CaptureResult, type ColorScheme, type WaitUntil } from "./capture.js";
import { compareImages, isTurned, loadImage, matchLoss, MAX_IMAGE_PIXELS, type RawImage } from "./compare.js";
import { splitPageSuffix } from "./confine.js";
import type { PinnedFetch } from "./pinned.js";
import { explained } from "./diagnose.js";

/** A scaled reference that is too big even before shrinking. */
class TooLarge extends Error {}
import { suggestViewport } from "./discover.js";
import { selectorTotals } from "./compact.js";
import { prepareHistory, withHistoryLock, type Progress } from "./history.js";
import { writeReport, type ReportMeta, type ReportPaths } from "./report.js";
import { pageScrollbar, panelScrollbar, withoutRight } from "./scrollbar.js";
import type { CompareOptions, CompareResult, DomElement, Finding, Rect } from "./types.js";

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
export function meanLuminance(img: RawImage): number {
  const step = Math.max(1, Math.floor(Math.sqrt((img.width * img.height) / 20_000)));
  let sum = 0;
  let n = 0;
  for (let y = 0; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      const i = (y * img.width + x) * 4;
      sum += (0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]) / 255;
      n++;
    }
  }
  return n ? sum / n : 1;
}

/** Below this mean luminance a reference counts as a dark design. */
const DARK_REFERENCE = 0.35;

/**
 * A warning when the design looks dark, the page has a dark-mode style, and it was captured
 * in light mode: the findings would then ask for hard-coded dark colours instead.
 */
export function darkModeWarning(referenceLuminance: number, darkSchemeRule: boolean, scheme: ColorScheme | undefined): string | undefined {
  if (!darkSchemeRule || (scheme ?? "light") === "dark" || referenceLuminance >= DARK_REFERENCE) return undefined;
  return (
    "The design looks dark and the page has a dark-mode style (prefers-color-scheme: dark), but the page was captured in light mode. " +
    'Pass colorScheme "dark" (CLI: --color-scheme dark) to compare the dark version. Do not fix this by hard-coding dark colours.'
  );
}

export interface InspectOutcome {
  result: CompareResult;
  paths: ReportPaths;
  progress: Progress;
  meta: ReportMeta;
  /** Stable codes of the special warnings in result.warnings, such as RETINA_REFERENCE_CODE. */
  warningCodes: string[];
}

/** Code of the warning that the reference looks like a 2x or 3x export. */
export const RETINA_REFERENCE_CODE = "retina-reference";

const MIN_REFERENCE = 16;

/** Widest accepted referenceScale. */
const MAX_REFERENCE_SCALE = 8;

/**
 * Turn what the user passed as `url` into a URL: Windows drive paths and existing local
 * files (absolute or relative to base) become file:// URLs, with their ?query or #/route if they
 * have one; anything with a scheme is left for assertSupportedUrl to check.
 */
export function normaliseUrl(raw: string, base: string): string {
  const drivePath = /^[a-zA-Z]:[\\/]/.test(raw);
  if (!drivePath && /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) return raw;
  const { path: file, suffix } = splitPageSuffix(raw, base);
  const asUrl = (p: string) => (suffix ? new URL(pathToFileURL(p).href + suffix).href : pathToFileURL(p).href);
  if (drivePath) return asUrl(file);
  const path = resolve(base, file);
  if (existsSync(path)) return asUrl(path);
  // A missing file that is clearly meant as a local path (an .html name, a path starting with /, ./ or ../, a
  // backslash) becomes a file URL too, so the caller is told the file does not exist
  // instead of "Invalid URL". Anything with a scheme-like prefix is left alone.
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) && (/\.x?html?$/i.test(file) || /^(\.{1,2})?[\\/]/.test(raw) || raw.includes("\\"))) {
    return asUrl(path);
  }
  return raw;
}

/** Throw an InputError when a file:// URL points at a file that does not exist. */
export function assertLocalFileExists(href: string): void {
  const u = new URL(href);
  if (u.protocol !== "file:") return;
  let path: string;
  try {
    path = fileURLToPath(u);
  } catch {
    return; // A file URL with a host the platform cannot map; let the browser report it.
  }
  assertFileUrlIsFile(u);
  if (!existsSync(path)) {
    throw new InputError(
      `Page file ${path} does not exist. Check the path (relative paths resolve against the working directory), ` +
        "or pass an http(s):// URL for a page served by a dev server.",
    );
  }
}

/** Windows paths compare without case. Only for comparing: shown and opened paths stay as given. */
const pathKey = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);

/**
 * The page part of the history signature: origin and path. Query strings (cache
 * busting) and plain #anchors do not make a different task; hash routes (#/...) do.
 */
export function pageKey(href: string): string {
  try {
    const u = new URL(href);
    // The route without its own query ("#/reset?token=…"): the key is saved in history.json.
    const route = u.hash.startsWith("#/") ? u.hash.replace(/[?&].*$/, "") : "";
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : u.pathname;
    return `${u.protocol}//${u.host}${u.protocol === "file:" ? pathKey(path) : path}${route}`;
  } catch {
    return redactUrl(href);
  }
}

/** Masks as a stable string: order and sub-pixel noise do not matter. */
function maskKey(masks: Rect[] | undefined): string {
  return (masks ?? [])
    .map((m) => [m.x, m.y, m.width, m.height].map(Math.round).join(","))
    .sort()
    .join(";");
}

/**
 * A reference taller than TALL_PX, or than TALL_RATIO x its width, is probably a full-page design. The
 * ratio only counts above PHONE_SCREEN_PX: every phone screen is about twice as tall as it is wide,
 * and the tallest common one is about 960 px (suggestViewport uses the same limit for phones). Upright
 * tablets are up to TABLET_RATIO x as tall as wide (600x1024, 800x1280).
 */
const TALL_PX = 1400;
const TALL_RATIO = 1.5;
const PHONE_SCREEN_PX = 1000;
const TABLET_MIN_WIDTH = 600;
const TABLET_SCREEN_PX = 1280;
const TABLET_RATIO = 1.72;

/** Could the whole reference be one phone or upright tablet screen? */
const isPortraitScreen = ({ width, height }: { width: number; height: number }) =>
  height <= PHONE_SCREEN_PX || (width >= TABLET_MIN_WIDTH && height <= TABLET_SCREEN_PX && height <= width * TABLET_RATIO);

/**
 * A full-page reference captured as a viewport the reference's height opens a browser
 * window that tall, which changes viewport-relative layout (100vh heroes, sticky footers).
 * Returns a warning suggesting fullPage with a real screen height, or undefined.
 */
export function tallReferenceWarning(
  reference: { width: number; height: number },
  o: Pick<InspectOptions, "url" | "height" | "fullPage">,
): string | undefined {
  if (!o.url || o.height !== undefined || o.fullPage) return undefined;
  const { width, height } = reference;
  if (height <= TALL_PX && (isPortraitScreen(reference) || height <= width * TALL_RATIO)) return undefined;
  return (
    `The reference is ${width}x${height}px, much taller than a screen, so the page was captured in a ${height}px-high window. ` +
    "Layout that depends on the viewport height (100vh sections, sticky or fixed elements) can differ from a real screen. " +
    `If the reference is a full-page design, pass fullPage with a real screen height (for example height ${width < 768 ? 812 : 900}).`
  );
}

/** Typical screen heights, used as the window height for fullPage captures without a height. */
const SCREEN_HEIGHT = 900;
const NARROW_SCREEN_HEIGHT = 812;
const NARROW_WIDTH = 768;

/** The browser window height for a capture when the caller gave none. */
export function defaultViewportHeight(
  reference: { width: number; height: number },
  o: Pick<InspectOptions, "width" | "height" | "fullPage">,
): number {
  if (o.height !== undefined) return o.height;
  if (!o.fullPage) return reference.height;
  // A fullPage capture grows to the page height anyway; the window only sets what 100vh,
  // sticky and fixed elements see, so it must be a real screen, not the whole design.
  const width = o.width ?? reference.width;
  const screen = width < NARROW_WIDTH ? NARROW_SCREEN_HEIGHT : SCREEN_HEIGHT;
  return Math.min(reference.height, screen);
}

/** A warning when fullPage chose the window height itself (the reference is taller than a screen). */
export function fullPageHeightWarning(
  reference: { width: number; height: number },
  o: Pick<InspectOptions, "url" | "width" | "height" | "fullPage">,
): string | undefined {
  if (!o.url || !o.fullPage || o.height !== undefined) return undefined;
  const used = defaultViewportHeight(reference, o);
  if (used >= reference.height) return undefined;
  return (
    `fullPage was set without height, so the page was captured in a ${used}px-high window (a typical screen), ` +
    `not ${reference.height}px (the whole reference). Pass height = the screen height the design was made for ` +
    "if viewport-relative layout (100vh sections, sticky or fixed elements) should match a different screen."
  );
}

/** Scales a design is commonly exported at. */
const EXPORT_SCALES = [1.5, 2, 3, 4];

/**
 * A warning when the reference is about 2x or 3x as wide as the page it is compared with
 * (a retina or Figma 2x export). Without it every position, size and font finding is off by
 * that factor and looks like a real bug. 1.5x and 4x are less usual, so they are named only when
 * the two heights (when given) agree with the factor too. Returns undefined when the widths match
 * or are unrelated.
 */
export function retinaReferenceWarning(referenceWidth: number, pageWidth: number, heights?: { reference: number; page: number }): string | undefined {
  if (pageWidth <= 0) return undefined;
  const ratio = referenceWidth / pageWidth;
  const factor = EXPORT_SCALES.find(
    (f) => Math.abs(ratio - f) / f <= 0.02 && (f === 2 || f === 3 || (!!heights && Math.abs(heights.page * f - heights.reference) / heights.reference <= 0.02)),
  );
  if (!factor) return undefined;
  return (
    `The reference is ${referenceWidth}px wide and the page ${pageWidth}px, so the reference looks like a ${factor}x${factor === 2 || factor === 3 ? " (retina)" : ""} export. ` +
    `Sizes and positions in the findings will be off by ${factor}x. Export the design at 1x, or pass referenceScale ${factor} (CLI: --reference-scale ${factor}) to shrink it first.`
  );
}

/**
 * The default flow sets the viewport to the reference width, so retinaReferenceWarning always
 * sees a ratio of 1 there. This fallback looks at the width alone: a reference that is exactly
 * a common 2x or 3x export width (2880 = 2 x 1440, 1170 = 3 x 390) gets a "may be" warning.
 * Normal 1x widths (1440, 1920, ...) never warn. Only used when no width was given.
 */
export function retinaWidthWarning(referenceWidth: number, referenceHeight: number): string | undefined {
  const { likelyRetina, suggestedViewport } = suggestViewport(referenceWidth, referenceHeight);
  if (!likelyRetina) return undefined;
  const factor = Math.round(referenceWidth / suggestedViewport.width);
  return (
    `The reference is ${referenceWidth}px wide, a common size for a ${factor}x (retina) export of a ${suggestedViewport.width}px design. ` +
    `If it is one, every size and position in the findings is off by ${factor}x: pass referenceScale ${factor} (CLI: --reference-scale ${factor}) or export at 1x. ` +
    `If the design really is ${referenceWidth}px wide, ignore this.`
  );
}

/**
 * The factor when every font size read off the design is the same multiple of the page's, as with a
 * 1.5x to 4x export opened in a window of the design's own width (where the two widths agree). Two
 * different page sizes are needed: one wrong rule on several elements is an ordinary mistake.
 */
export function fontScale(findings: Finding[]): number | undefined {
  const sizes = findings
    .filter((f) => f.property === "font-size")
    .map((f) => [Number(/^font-size ≈ ([\d.]+)px/.exec(f.expected)?.[1]), Number(/^font-size ([\d.]+)px/.exec(f.actual)?.[1])]);
  if (new Set(sizes.map(([, page]) => page)).size < 2) return undefined;
  return EXPORT_SCALES.find((f) => sizes.every(([design, page]) => Math.abs(design / page - f) / f <= 0.03));
}

/** True when a pixel of the first `rows` rows differs from the first pixel by more than `by` in red, green or blue. */
function hasDrawing(img: RawImage, rows: number, by: number): boolean {
  const d = img.data;
  const end = img.width * Math.min(rows, img.height) * 4;
  for (let i = 4; i < end; i += 4) {
    if (Math.abs(d[i] - d[0]) > by || Math.abs(d[i + 1] - d[1]) > by || Math.abs(d[i + 2] - d[2]) > by) return true;
  }
  return false;
}

/** Lower than this (px), a strip is no browser or phone bar. */
const LOWEST_BAR = 16;

/**
 * The finding that asks for space above the first element where the design has something drawn
 * there: a browser or phone bar in the picture, or a part the page lacks. Blank space is not one.
 */
export function barAboveFinding(design: RawImage, findings: Finding[], elements: Pick<DomElement, "selector" | "box">[]): { finding: Finding; height: number } | undefined {
  for (const finding of findings) {
    if (finding.category !== "spacing") continue;
    // The space asked for is said as "44px more space before it", or as the margin or padding to set.
    const more = Number(/^(\d+)px more space before /.exec(finding.expected)?.[1]);
    const to = /^(margin|padding) top ≈ ([\d.]+)px/.exec(finding.expected);
    const from = to && new RegExp(`^${to[1]} top (-?[\\d.]+)px`).exec(finding.actual);
    const height = more || (to && from ? Math.round(Number(to[2]) - Number(from[1])) : 0);
    const box = height >= LOWEST_BAR ? elements.find((e) => e.selector === finding.element)?.box : undefined;
    // A margin or padding of one column says nothing about what stands beside it: a bar lies across all of it.
    if (box && box.y < 1 && (more || (box.x < 1 && box.width > design.width - 1)) && hasDrawing(design, height, 12)) return { finding, height };
  }
  return undefined;
}

/** Narrower than this, a design is no screen. */
const NARROWEST_SCREEN = 320;

/**
 * What is wrong with the design file itself, found before the page is blamed. Silent without findings:
 * then nothing is there to be misled by. Lowers the findings that the file cannot support.
 */
export function designFileWarnings(
  design: RawImage,
  page: RawImage,
  findings: Finding[],
  o: { url?: boolean; width?: number; elements?: Pick<DomElement, "selector" | "box">[] },
): { code: string; text: string }[] {
  const found: { code: string; text: string }[] = [];
  if (!findings.length) return found;
  const flat = !hasDrawing(design, design.height, 2) && hasDrawing(page, page.height, 2);
  if (flat) {
    found.push({ code: "empty-reference", text: "The design is one flat colour, so there is nothing to compare with. Check the export (an empty frame or a hidden layer gives this)." });
  } else if (design.clear) {
    found.push({
      code: "clear-reference",
      text: `${Math.round(design.clear * 100)}% of the design is transparent. It was laid on white. If the page has another background there, export the design with its background (give the frame a fill) and inspect again.`,
    });
  }
  if (design.cmyk) {
    found.push({ code: "cmyk-reference", text: "The design is a CMYK (print) file, so its colours are not the screen colours. Export it in RGB (sRGB) as PNG. Colour findings below are not reliable." });
    for (const f of findings) {
      if (f.category === "color" || f.category === "visual-difference") {
        f.severity = "low";
        f.confidence = "low";
      }
    }
  }
  const strip = !flat && o.elements ? barAboveFinding(design, findings, o.elements) : undefined;
  if (strip) {
    // Still to be fixed if it is no bar, so not lowered to "small".
    if (strip.finding.severity === "high") strip.finding.severity = "medium";
    found.push({
      code: "bar-on-design",
      text: `The design has a strip ${strip.height}px high above the first element, with drawing in it. If it is a browser or phone bar, cut it off the design and inspect again, and do not add this space to the page. If it is a part of the page, add the part.`,
    });
  }
  if (o.url && o.width === undefined && design.width < NARROWEST_SCREEN) {
    found.push({ code: "partial-reference", text: `The design is ${design.width}px wide, narrower than any screen, so it looks like one part of a page. Export the whole screen.` });
  }
  return found;
}

/** What to know when only the design was shrunk, not a screenshot taken at the same pixel ratio. */
const SCALING_NOISE = "Small edge and text differences can then come from scaling alone.";

/** Warning when the design or the page is too big to capture the page at the design's pixel ratio. */
const scaledCaptureWarning = (scale: number) =>
  `The design or the page is too big for a screenshot at ${scale}x, so the page was captured at 1x. ${SCALING_NOISE} Check them by eye, or compare one screen at a time.`;

/** Warning for compare mode, where the screenshot cannot be taken again. */
const scaledCompareWarning = (scale: number) =>
  `The design was shrunk from ${scale}x and compared with a screenshot file. ${SCALING_NOISE} Inspect the page by URL, or export the design at 1x, to avoid them.`;

/**
 * Share of the canvas hidden by masks (their union, on a 4px grid so it stays cheap on big
 * pages). Overlapping masks count once.
 */
export function maskedShare(masks: Rect[] | undefined, canvas: { width: number; height: number }): number {
  if (!masks?.length || canvas.width <= 0 || canvas.height <= 0) return 0;
  const step = 4;
  const cols = Math.ceil(canvas.width / step);
  const rows = Math.ceil(canvas.height / step);
  const hit = new Uint8Array(cols * rows);
  for (const m of masks) {
    const x0 = Math.max(0, Math.floor(m.x / step));
    const y0 = Math.max(0, Math.floor(m.y / step));
    const x1 = Math.min(cols, Math.ceil((m.x + m.width) / step));
    const y1 = Math.min(rows, Math.ceil((m.y + m.height) / step));
    for (let y = y0; y < y1; y++) hit.fill(1, y * cols + x0, y * cols + Math.max(x0, x1));
  }
  let n = 0;
  for (const v of hit) n += v;
  return n / hit.length;
}

/** A warning when masks hide so much that "no differences" would mean nothing. */
export function maskCoverageWarning(share: number): string | undefined {
  if (share < 0.5) return undefined;
  const pct = Math.round(share * 100);
  return (
    `The masks hide ${pct}% of the image, so only ${100 - pct}% was compared. ` +
    (share >= 0.95 ? "A result of no differences means nothing here: " : "Differences under the masks are not reported: ") +
    "use smaller masks that cover only the changing content (dates, avatars, ads)."
  );
}

/** File names writeReport and updateHistory create in the report directory. */
const REPORT_FILE_NAMES = ["report.json", "report.html", "diff.png", "current.png", "reference.png", "history.json", ".gitignore"];

const samePath = (a: string, b: string) => pathKey(a) === pathKey(b);

/** Refuse to run when a report file would overwrite the user's own input image. */
export function assertInputNotInOutDir(outDir: string, inputs: { label: string; path: string }[]): void {
  for (const { label, path } of inputs) {
    const clash = REPORT_FILE_NAMES.find((n) => samePath(resolve(join(outDir, n)), resolve(path)));
    if (clash) {
      throw new InputError(
        `The ${label} ${path} is inside the report folder ${outDir} and has the name of a report file (${clash}), so the report would overwrite it. ` +
          "Move or rename that image, or choose another report folder (outDir).",
      );
    }
  }
}

/** Plain reason a file could not be read, with what to do. */
function readFailure(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT") return "the file was not found. Check the path (relative paths resolve against the working directory).";
  if (code === "EISDIR") return "it is a folder, not an image. Pass the image file itself (export the design as a PNG at 1x).";
  if (code === "EACCES" || code === "EPERM") return "the file is not readable (permission denied). Check the file permissions or copy it somewhere you can read.";
  return err instanceof Error ? err.message : String(err);
}

/**
 * Shrink an Nx image to 1x. The design and the page's own Nx screenshot both go through here: shrunk
 * text and edges never look like text drawn at 1x, so only the same resize on both sides compares.
 */
export async function shrink(bytes: Buffer, scale: number): Promise<Buffer> {
  const meta = await sharp(bytes, { limitInputPixels: false }).metadata();
  if ((meta.width ?? 0) * (meta.height ?? 0) > MAX_IMAGE_PIXELS * scale * scale) throw new TooLarge(`${meta.width}x${meta.height}`);
  // The PNG carries no EXIF orientation, so a turned export is turned here (as in loadImage).
  const turned = isTurned(meta);
  const width = Math.max(1, Math.round(((turned ? meta.autoOrient.width : meta.width) ?? 1) / scale));
  const source = sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS * scale * scale });
  // A JPEG may otherwise be shrunk while it is read, which gives other pixels than shrinking the page's PNG.
  return (turned ? source.autoOrient() : source).resize({ width, kernel: "lanczos3", fastShrinkOnLoad: false }).png().toBuffer();
}

/**
 * The page's own Nx screenshot after the compression of an Nx design saved as JPEG or WebP. It has to happen before
 * both are shrunk: afterwards nothing repeats it. Undefined for a design without loss.
 */
async function sameLossAt(reference: string, shot: Buffer, masks: Rect[], scale: number): Promise<{ png?: Buffer; noise: "lossy" | "noisy" } | undefined> {
  const bytes = await readFile(reference);
  const { format } = await sharp(bytes, { limitInputPixels: false }).metadata();
  if (format !== "jpeg" && format !== "webp") return undefined;
  try {
    const design = await loadImage(bytes);
    if (!design.lossy) return undefined;
    const page = await loadImage(shot);
    const { data, exact } = await matchLoss(design, page, masks.map((m) => ({ x: m.x * scale, y: m.y * scale, width: m.width * scale, height: m.height * scale })));
    return { png: await sharp(data, { raw: { width: page.width, height: page.height, channels: 4 } }).png().toBuffer(), noise: exact ? "lossy" : "noisy" };
  } catch {
    // Too large to hold at full size.
    return { noise: "noisy" };
  }
}

/** An image file as pixels, an Nx export shrunk to 1x. Every failure is an InputError that names the file. */
export async function loadInput(label: string, path: string, scale?: number) {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (err) {
    throw new InputError(`${label} ${path} could not be read: ${readFailure(err)}`);
  }
  try {
    let cmyk = false;
    if (scale && scale !== 1) {
      // The result is an sRGB PNG: the file's colour space and its compression (sameLossAt) are looked at before that.
      cmyk = (await sharp(bytes, { limitInputPixels: false }).metadata()).space === "cmyk";
      bytes = await shrink(bytes, scale);
    }
    const image = await loadImage(bytes);
    if (cmyk) image.cmyk = true;
    return image;
  } catch (err) {
    if (err instanceof TooLarge || /megapixel limit/.test((err as Error)?.message ?? "")) {
      throw new InputError(`${label} ${path} is too large to compare (${(err as Error).message}). Export the design at 1x, or crop it to one screen.`);
    }
    throw new InputError(`${label} ${path} is not a PNG, JPEG or WebP image. Export the design as a PNG at 1x and pass that file.`);
  }
}

/** How to open the page, with the caller's request filter. Every capture of a check goes through this. */
export function captureOptionsFrom(o: Omit<InspectOptions, "reference">): Omit<CaptureOptions, "url" | "width" | "height"> {
  return {
    waitMs: o.waitMs,
    waitUntil: o.waitUntil,
    timeoutMs: o.timeoutMs,
    browser: o.browser,
    reuseBrowser: o.reuseBrowser,
    ignoreHTTPSErrors: o.ignoreHTTPSErrors,
    allowFileUrl: o.allowFileUrl,
    allowHttpRequest: o.allowHttpRequest,
    refuseResolvedHost: o.refuseResolvedHost,
    pinnedFetch: o.pinnedFetch,
    allowWebSocket: o.allowWebSocket,
    directHosts: o.directHosts,
    colorScheme: o.colorScheme,
    signal: o.signal,
  };
}

export async function runInspection(o: InspectOptions): Promise<InspectOutcome> {
  const base = o.baseDir ?? process.cwd();
  if (!o.url === !o.current) throw new InputError("Give exactly one of url or current.");
  const trials = o.trials ?? 0;
  if (!Number.isInteger(trials) || trials < 0 || trials > 12) throw new InputError("trials must be a whole number from 0 to 12.");
  if (trials && !o.url) throw new InputError("Trials need a page (url), not a screenshot: a change is tried in a browser.");
  if (trials && o.fullPage) throw new InputError("Trials look at one screen: leave fullPage out and set the height you need, or leave trials out.");
  const threshold = o.threshold ?? 0.1;
  if (threshold < 0 || threshold > 1) throw new InputError("threshold must be between 0 and 1.");
  // Check the URL before anything slow, so a bad URL is reported as such.
  const url = o.url ? assertSupportedUrl(normaliseUrl(o.url, base)).href : undefined;
  if (url) assertLocalFileExists(url);
  const scale = o.referenceScale;
  if (scale !== undefined && (!Number.isFinite(scale) || scale < 1 || scale > MAX_REFERENCE_SCALE)) {
    throw new InputError(`referenceScale must be a number from 1 to ${MAX_REFERENCE_SCALE} (2 for a 2x export).`);
  }

  const referencePath = resolve(base, o.reference);
  const outDir = resolve(base, o.outDir ?? ".design-inspector");
  // The default folder may come with a cloned project: a link there could send reports (and the
  // .gitignore) anywhere, so it is refused, as by the MCP server. A folder the user names is theirs.
  if (o.outDir === undefined && lstatSync(outDir, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new InputError(
      `Refused to write reports: ${outDir} is a link (symlink or junction). Remove it, or pass --out with a folder of your choice.`,
    );
  }
  // Before any slow work: a report file must never overwrite the user's own image.
  assertInputNotInOutDir(outDir, [
    { label: "reference image", path: referencePath },
    ...(o.current ? [{ label: "current screenshot", path: resolve(base, o.current) }] : []),
  ]);
  let reference = await loadInput("Reference image", referencePath, scale);
  // A few pixels are a broken or placeholder export: the window would take that size and "match".
  // Two screenshots open no window, so small ones (an icon, a badge) are compared as they are.
  if (url && ((o.width === undefined && reference.width < MIN_REFERENCE) || (o.height === undefined && reference.height < MIN_REFERENCE))) {
    throw new InputError(`The reference image is only ${reference.width}x${reference.height}px, too small to be a design. Check the export.`);
  }
  // A design taken in a browser window with a scrollbar shows a page laid out beside it.
  const bar = url && (o.width === undefined || o.width === reference.width) ? pageScrollbar(reference) : undefined;
  if (bar) {
    reference = withoutRight(reference, bar);
    if (o.width !== undefined) o = { ...o, width: reference.width };
    // A lossy format mixes the bar into the pixels beside it, up to the edge of its 16px block.
    const mixed = reference.lossy ? reference.width % 16 : 0;
    if (mixed) o = { ...o, masks: [...(o.masks ?? []), { x: reference.width - mixed, y: 0, width: mixed, height: reference.height }] };
  }

  let current;
  let elements = undefined;
  let elementsTruncated = false;
  let pageColors: string[] | undefined;
  let browserVersion: string | undefined;
  let currentSource: string;
  let captureWarnings: string[] = [];
  let darkSchemeRule = false;
  let scaling: string | undefined;
  /** What compression or another pixel ratio left in the pictures. */
  let noise: CompareOptions["noise"];
  let captureScale = 1;
  let shot: CaptureResult | undefined;
  const viewport = { width: o.width ?? reference.width, height: url ? defaultViewportHeight(reference, o) : (o.height ?? reference.height) };
  if (url) {
    const captureOptions: CaptureOptions = {
      ...captureOptionsFrom(o),
      url,
      ...viewport,
      fullPage: o.fullPage,
      layout: o.causes !== false || trials > 0,
    };
    captureScale = scale ?? 1;
    const scaledCapture = async () => {
      // The design decides first. It is the same in every round, so the ratio does not change when a
      // fix makes the page a little taller, and a page that will not fit is not loaded twice.
      if (o.fullPage) assertScaledFits(viewport.width, reference.height, captureScale);
      return capturePage({ ...captureOptions, deviceScaleFactor: captureScale });
    };
    const captured = await scaledCapture().catch((err: unknown) => {
      if (!(err instanceof ScaledCaptureTooLarge)) throw err;
      scaling = scaledCaptureWarning(captureScale);
      captureScale = 1;
      noise = "noisy";
      return capturePage(captureOptions);
    });
    const loss = captureScale > 1 ? await sameLossAt(referencePath, captured.screenshot, o.masks ?? [], captureScale) : undefined;
    if (loss) noise = loss.noise;
    const unmatched = loss?.noise === "noisy" ? ["The design was compressed in a way this tool cannot repeat, so some of its noise remains in the comparison, and small differences may not be real. Export the design as PNG for exact values."] : [];
    darkSchemeRule = captured.darkSchemeRule ?? false;
    // The browser's own screenshot: a decode failure here is a runtime error, not bad input.
    current = await loadImage(captureScale > 1 ? await shrink(loss?.png ?? captured.screenshot, captureScale) : captured.screenshot);
    if (captureScale === 1) shot = captured;
    elements = captured.elements;
    elementsTruncated = captured.elementsTruncated;
    pageColors = captured.pageColors;
    browserVersion = captured.browserVersion;
    captureWarnings = [...captured.warnings, ...unmatched];
    // Shown in report.json, report.html and the CLI: without credentials, query or fragment.
    currentSource = redactUrl(url);
  } else {
    const currentPath = resolve(base, o.current as string);
    current = await loadInput("Current screenshot", currentPath);
    currentSource = currentPath;
    if (scale && scale > 1) {
      scaling = scaledCompareWarning(scale);
      noise = "noisy";
    }
  }

  const compareOptions: CompareOptions = { threshold, masks: o.masks, elements, elementsTruncated, pageColors, searchRadius: o.searchRadius, timeBudgetMs: o.timeBudgetMs, noise };
  const result = await compareImages(reference, current, compareOptions);
  const compared = result.findings;
  if (o.causes !== false) result.findings = explained(reference, current, compareOptions, compared, result.places);
  if (trials && compared.some((f) => f.severity !== "low")) {
    try {
      // Loaded here: the debugger uses this module.
      const { inspectWithTrials } = await import("./trials.js");
      // A page captured at another pixel ratio is taken again at 1x, as the trials are.
      const start = { reference, ...(shot ? { page: shot, before: { ...result, findings: compared } } : {}) };
      const tried = await inspectWithTrials({ ...o, outDir, threshold, maxTrials: trials }, start, compared, result.findings);
      result.findings = tried.findings;
      result.trial = tried.trial;
      result.warnings.push(...tried.trial.notes);
    } catch (err) {
      if (o.signal?.aborted) throw err;
      // The inspection itself is complete. What was asked for and did not happen is said.
      result.warnings.push(`No change could be tried: ${redactText(err instanceof Error ? err.message.split("\n")[0] : String(err))}`);
    }
  }
  result.warnings.unshift(...captureWarnings);
  if (bar) result.warnings.push(`The design shows the browser's scrollbar, ${bar}px wide. It was left out, and the page was opened ${reference.width}px wide, as it was laid out in the design.${reference.lossy && reference.width % 16 ? ` The ${reference.width % 16}px beside it were not compared: the picture's format mixed the bar into them.` : ""}`);
  else if (url && result.findings.length) {
    const at = panelScrollbar(reference);
    if (at) result.warnings.push(`The design shows a scrollbar at (${at.x}, ${at.y}), and the page is captured without scrollbars. Text in that panel can wrap or end elsewhere because of it: take the design again with scrollbars hidden, or mask the panel.`);
  }
  // Elements under the captured screen were never compared: they are not counted, and it is said.
  const compareHeight = o.fullPage ? Infinity : result.canvas.height;
  // So is the rest of one long text or picture that starts on the screen and goes on under it.
  const goesOn = (e: DomElement) => e.box.y >= compareHeight || (e.isLeaf && !!(e.text || /^(img|video|canvas|svg)$/.test(e.tag)) && e.box.y + e.box.height > compareHeight + 8);
  const bottom = elements?.reduce((low, e) => (goesOn(e) ? Math.max(low, e.box.y + e.box.height) : low), 0) ?? 0;
  if (bottom > compareHeight) result.belowPx = Math.ceil(bottom - compareHeight);
  if (elements && !elementsTruncated) result.selectorTotals = selectorTotals(elements.filter((e) => e.box.y < compareHeight).map((e) => e.selector));
  const darkMode = darkModeWarning(meanLuminance(reference), darkSchemeRule, o.colorScheme);
  if (darkMode) result.warnings.unshift(darkMode);
  // A 2x or 3x reference is the most common silent mistake, so its warning goes first.
  // Not raised when referenceScale already shrank the reference.
  const warningCodes: string[] = [];
  const retina = scale
    ? undefined
    : (retinaReferenceWarning(reference.width, current.width, { reference: reference.height, page: current.height }) ??
      (url && o.width === undefined ? retinaWidthWarning(reference.width, reference.height) : undefined));
  const fonts = !retina && !scale && url && o.width === undefined ? fontScale(compared) : undefined;
  if (retina) {
    result.warnings.unshift(retina);
    warningCodes.push(RETINA_REFERENCE_CODE);
  } else if (fonts) {
    result.warnings.unshift(
      `Every font in the design that differs looks ${fonts} times the page's. It is probably a ${fonts}x export: pass referenceScale ${fonts} (CLI: --reference-scale ${fonts}) and inspect again. If the design really is at 1x, the findings stand.`,
    );
    warningCodes.push(RETINA_REFERENCE_CODE);
  }
  const designFile = designFileWarnings(reference, current, result.findings, { url: !!url, width: o.width, elements });
  result.warnings.unshift(...designFile.map((w) => w.text));
  warningCodes.push(...designFile.map((w) => w.code));
  // Masks over most of the image would otherwise give a clean "No differences found".
  const masked = maskCoverageWarning(maskedShare(o.masks, result.canvas));
  if (masked) result.warnings.unshift(masked);
  if (captureWarnings.some(saysOtherPage)) warningCodes.push("other-page");
  if (warningCodes.length) result.warningCodes = warningCodes;
  // Scaling noise can only explain findings: without any there is nothing to doubt.
  if (scaling && result.findings.length) result.warnings.push(scaling);
  const tall = tallReferenceWarning(reference, o);
  if (tall) result.warnings.push(tall);
  const fullPageHeight = fullPageHeightWarning(reference, o);
  if (fullPageHeight) result.warnings.push(fullPageHeight);
  // Said only when nothing more exact was.
  if (!result.warnings.length && result.findings.length && result.matchRatio < 0.5) {
    result.warnings.push("Less than half of the picture matches. Before fixing items one by one, look at both side by side: another screen, another export size or a frame around the design gives this.");
  }

  // History belongs to one task: this reference image, this page, viewport and comparison
  // settings. Anything else starts fresh. A screenshot's file name is not part of the task
  // (agents often number them), and neither are a URL's query string or #anchor.
  const refStat = await stat(referencePath);
  const page = url ? `url:${pageKey(url)}` : "current";
  const signature = [
    pathKey(referencePath),
    refStat.size,
    Math.round(refStat.mtimeMs),
    page,
    viewport.width,
    viewport.height,
    o.fullPage ? "full" : "viewport",
    `t=${threshold}`,
    ...(scale && scale !== 1 ? [`rs=${scale}`] : []),
    ...(o.colorScheme === "dark" ? ["dark"] : []),
    ...(trials ? ["trials"] : []),
    `m=${maskKey(o.masks)}`,
  ].join("|");
  const meta: ReportMeta = {
    referenceName: basename(referencePath),
    currentSource,
    generatedAt: new Date().toISOString(),
    threshold,
    browserVersion,
  };
  // A cancelled call leaves no report and counts no round.
  if (o.signal?.aborted) throw new CancelledError();
  // One locked step: read the history, write the report, then save the history. A report that
  // cannot be written leaves the history (and the previous report) as they were.
  const { progress, paths } = await withHistoryLock(outDir, async () => {
    const prepared = await prepareHistory(outDir, result, { maxIterations: o.maxIterations, reset: o.reset, signature, task: `${pathKey(referencePath)}|${page}`, captureScale });
    const written = await writeReport(outDir, result, meta, prepared.progress);
    await prepared.commit();
    return { progress: prepared.progress, paths: written };
  });
  return { result, paths, progress, meta, warningCodes };
}
