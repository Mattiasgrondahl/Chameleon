import { type Browser, type BrowserContext, type LaunchOptions, type Page, type Route } from "playwright";
import { InputError, plainText } from "./errors.js";
import { type PinnedFetch } from "./pinned.js";
import type { DomElement } from "./types.js";
export { InputError, plainText };
export type BrowserChoice = "auto" | "chromium" | "chrome" | "msedge";
/**
 * When the page counts as loaded.
 * - "load": the window load event.
 * - "domcontentloaded": the HTML is parsed (images and fonts may still be loading).
 * - "networkidle": load, then wait until no network request has run for 500 ms. Pages
 *   that poll or stream never go idle, so this wait is capped (NETWORK_IDLE_CAP_MS) and
 *   the capture goes ahead after load with a warning instead of failing.
 */
export type WaitUntil = "load" | "domcontentloaded" | "networkidle";
export declare const WAIT_UNTIL_VALUES: readonly WaitUntil[];
/** Longest wait for network idle after load. */
export declare const NETWORK_IDLE_CAP_MS = 5000;
/** Longest wait for web fonts after load. A font request that never answers is then stopped. */
export declare const FONT_WAIT_CAP_MS = 5000;
/** The page is too big for a screenshot at the asked deviceScaleFactor: capture it at 1 instead. */
export declare class ScaledCaptureTooLarge extends Error {
}
/** Refuse a scaled screenshot that Chromium would draw wrongly or that is too big to decode. */
export declare function assertScaledFits(width: number, height: number, scale: number): void;
export interface CaptureOptions {
    url: string;
    width: number;
    height: number;
    fullPage?: boolean;
    /**
     * Device pixels per CSS pixel. Default 1. The screenshot is this many times larger; element boxes
     * stay in CSS pixels. A page too big for it throws ScaledCaptureTooLarge.
     */
    deviceScaleFactor?: number;
    /** Navigation timeout in ms. Default 30000. */
    timeoutMs?: number;
    /**
     * When the page counts as loaded. Default "networkidle" for http(s) pages and
     * "load" for file:// pages (they have no server to wait for).
     */
    waitUntil?: WaitUntil;
    /** Extra settle time after load, in ms. Default 0. */
    waitMs?: number;
    /** Which browser to use. "auto" tries Playwright's Chromium, then Chrome, then Edge. */
    browser?: BrowserChoice;
    /** Capture a DOM snapshot with computed styles. Default true. */
    dom?: boolean;
    /**
     * Keep one browser open between captures (closed after 60 s idle) instead of
     * starting a new one each time. For long-running callers such as the MCP server.
     */
    reuseBrowser?: boolean;
    /**
     * Accept invalid or self-signed HTTPS certificates. Default false. Only for a local
     * dev server with a self-signed certificate: it turns off a safety check.
     */
    ignoreHTTPSErrors?: boolean;
    /**
     * When set, every file: request the page makes (images, iframes, scripts, the page itself)
     * must pass this check or it is blocked. The MCP server uses it so a local page cannot pull
     * files from outside the allowed folders into the screenshot. Unset: no file: filtering.
     */
    allowFileUrl?: (href: string) => boolean;
    /**
     * When set, every http(s) request must pass this check or it is blocked. `navigation` is true
     * for documents (the page, a redirect target, an iframe), so a check made on the top-level URL
     * cannot be bypassed by a redirect. Unset: no http(s) filtering (the CLI).
     */
    allowHttpRequest?: (url: URL, navigation: boolean) => boolean;
    /**
     * With allowHttpRequest: a second check for requests that passed it and are not navigations.
     * True refuses the host (the MCP server looks up where the name leads: see resolvesToRefused).
     * Asked once per host and capture. WebSockets are not covered (their check cannot wait).
     */
    refuseResolvedHost?: (host: string) => Promise<boolean>;
    /**
     * With allowHttpRequest: fetches non-navigation requests itself, with the address check inside
     * the connection (see pinnedFetcher), so a name cannot resolve one way when checked and another
     * way when fetched. Returns null for hosts it does not pin; Playwright then fetches them.
     */
    pinnedFetch?: PinnedFetch;
    /**
     * With allowHttpRequest: which WebSocket targets may connect (ws: is read as http:). Default:
     * allowHttpRequest as for a resource. A socket's address cannot be checked when it connects, so
     * the MCP server lets sockets reach loopback and listed hosts only.
     */
    allowWebSocket?: (url: URL) => boolean;
    /**
     * With allowHttpRequest: the only hosts the browser itself can connect to, as entries of a proxy
     * bypass list. Everything else goes through a proxy that does not exist. Requests are fetched by
     * the tool anyway, so this only stops what the browser loads without asking: Chromium does not
     * let the pages named in speculation rules be intercepted, wherever a page hides the rules.
     */
    directHosts?: readonly string[];
    /**
     * With allowHttpRequest: refuse requests that send something (POST, PUT, PATCH, DELETE), so that
     * clicks in a test cannot save or order anything on the server behind the page. Called with the
     * method of each one that was refused.
     */
    refuseWrites?: (method: string) => void;
    /** Called once with every request of the page that was refused or failed, before the capture returns. */
    onLost?: (lost: readonly LostRequest[]) => void;
    /** prefers-color-scheme the page sees. Default "light". */
    colorScheme?: ColorScheme;
    /** Also record how each element was laid out (DomElement.layout). */
    layout?: boolean;
    /**
     * CSS values tried on the loaded page before the screenshot, each on the one element its selector
     * matches. They live in this capture's own page and are gone with it.
     */
    overrides?: readonly StyleOverride[];
    /**
     * More work on the captured page before it is closed (other widths, a scenario). The page keeps the
     * capture's request filter. sessionMs is added to the capture's deadline.
     */
    session?: (session: CaptureSession) => Promise<void>;
    sessionMs?: number;
    /** False when nobody reads the first screenshot (a session takes its own): CaptureResult.screenshot is then empty. */
    shot?: boolean;
    /** The caller has gone, or gave up: the capture stops, its page is closed and it fails with a CancelledError. */
    signal?: AbortSignal;
}
/** The caller gave up on the capture. */
export declare class CancelledError extends Error {
    constructor();
}
/**
 * A page that did not load in time. The message is two halves, because the advice depends on where it
 * is shown: not every caller has the options that are named here.
 */
export declare class LoadTimeoutError extends Error {
    readonly what: string;
    constructor(what: string, advice: string, options?: ErrorOptions);
}
export interface LostRequest {
    url: string;
    /** What the browser wanted it for, in Playwright's words: "stylesheet", "script", "fetch", ... */
    type: string;
}
export interface StyleOverride {
    selector: string;
    property: string;
    value: string;
    /** On every element the selector matches, as a rule in a stylesheet. Without it the selector has to match one. */
    all?: boolean;
}
/** The open page of a capture. */
export interface CaptureSession {
    page: Page;
    /** Settle and capture the window as it is now (its size and state). */
    capture(o?: {
        dom?: boolean;
        layout?: boolean;
        screenshot?: boolean;
    }): Promise<{
        screenshot: Buffer;
        elements: DomElement[];
        truncated: boolean;
        overflowX: number;
    }>;
    resize(width: number, height: number): Promise<void>;
    /** Throws a PageLeftError once the page has opened another document. */
    assertStayed(): void;
}
export type ColorScheme = "light" | "dark";
export declare const COLOR_SCHEME_VALUES: readonly ColorScheme[];
export interface CaptureResult {
    screenshot: Buffer;
    elements: DomElement[];
    /** True when the page had more elements than the snapshot limit. */
    elementsTruncated: boolean;
    /** The background colours of <html> and <body>, without a see-through one. */
    pageColors?: string[];
    browserVersion: string;
    /** Things about the capture the caller should know (scroll reset, network never idle). */
    warnings: string[];
    /** The page has a style for prefers-color-scheme: dark (or a color-scheme meta that allows dark). */
    darkSchemeRule?: boolean;
    /** The computed value of each override, before and after. */
    applied?: Applied[];
    /** How far the document reaches past the window to the right, CSS px. Set with `layout`. */
    overflowX?: number;
}
type AbortCode = Parameters<Route["abort"]>[0];
/** The browser network error that matches a failed guarded fetch, so the usual message comes back. */
export declare function abortCodeFor(message: string): AbortCode;
export { redactText, redactUrl, shownMessage, shownResource } from "./redact.js";
/**
 * One plain sentence plus a next step for the network errors people hit most, or undefined
 * for an error with no known fix (the caller then shows the raw first line).
 */
export declare function plainNavigationError(firstLine: string, url: URL): string | undefined;
/** A file:// URL that points at a folder cannot be a page: say so instead of showing a folder listing. */
export declare function assertFileUrlIsFile(url: URL): void;
/** Reject anything that is not an http(s) or file URL before a browser opens it. */
export declare function assertSupportedUrl(raw: string): URL;
/** Lets transitions run, for a page whose own script waits for the end of one. See STOP_SCRIPT. */
export declare const MOVE_SCRIPT = "(() => { const s = globalThis[Symbol.for('design-inspector.still')]; if (s) s.disabled = true; })()";
/** Brings every transition to its end, with the event a page can wait for, and switches them off again. */
export declare const STOP_SCRIPT = "(async () => {\n  const s = globalThis[Symbol.for('design-inspector.still')];\n  if (!s) return;\n  const frame = () => new Promise((r) => { const t = setTimeout(r, 200); requestAnimationFrame(() => { clearTimeout(t); r(); }); });\n  for (let n = 0; n < 5; n++) {\n    const roots = [document];\n    for (const root of roots) for (const el of root.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);\n    const list = roots.flatMap((r) => r.getAnimations()).filter((a) => a instanceof CSSTransition);\n    if (!list.length) break;\n    for (const a of list) { try { a.finish(); } catch (_) {} }\n    await frame();\n    await frame();\n  }\n  s.disabled = false;\n})()";
export declare const SETTLE_SCRIPT: string;
/** Longest wait for one browser to start before trying the next choice. */
export declare const LAUNCH_TIMEOUT_MS = 60000;
/** Test hooks for launchBrowser: a stand-in for chromium.launch and a shorter timeout. */
export interface LaunchHooks {
    launch?: (options: LaunchOptions) => Promise<Browser>;
    timeoutMs?: number;
    /** How long browser.close() may take before the browser's processes are killed. */
    closeTimeoutMs?: number;
}
/**
 * Page text goes into findings that Claude reads. Remove what is not seen on the page (it can hide or
 * reorder text), so what Claude sees is what the page shows. The cleaned text is only shown: designs
 * are compared by their pixels.
 */
export declare function cleanPageText(text: string): string;
/** Cut very long class names in a selector (a page could use them to smuggle sentences). */
export declare function capClassNames(selector: string): string;
/** False when this browser runs without the OS sandbox. */
export declare function isSandboxed(browser: Browser): boolean;
export declare function launchBrowser(choice?: BrowserChoice, hooks?: LaunchHooks): Promise<Browser>;
/**
 * Capture a PNG screenshot under fixed conditions (pinned viewport, device
 * pixel ratio 1 unless asked, light colour scheme, reduced motion, fonts loaded) plus a
 * DOM snapshot with computed styles.
 */
export declare function capturePage(options: CaptureOptions): Promise<CaptureResult>;
/** How often a loaded page is asked whether it still answers, and how long one answer may take. */
export declare const PING_EVERY_MS = 5000;
export declare const PING_LIMIT_MS = 30000;
/**
 * Settle with `work`, unless the page stops answering first: then reject with `onSilent()`. A script
 * in an endless loop holds up every evaluation, and only the whole deadline would end that, minutes
 * later. The limit for one answer is generous, because a busy computer is slow without being stuck.
 * A question that fails was answered: the page is closed, or on its way to another document.
 */
export declare function whileAnswering<T>(work: Promise<T>, page: () => Pick<Page, "evaluate"> | undefined, onSilent: () => Error, everyMs?: number, limitMs?: number): Promise<T>;
/**
 * Settle with `work`, or reject with a CancelledError as soon as `signal` aborts. `work` is left to
 * fail on the page that the caller then closes.
 */
export declare function untilCancelled<T>(work: Promise<T>, signal?: AbortSignal): Promise<T>;
/** Test-only: shorter waits for a new page. undefined restores the default. */
export declare function setOpenWaitsForTest(waits: readonly number[] | undefined): void;
/**
 * A new page of `context`. On a very busy computer the process of a new page sometimes dies while it
 * starts, and newPage() then never settles. So another page is asked for as well, and the first one
 * that opens is taken.
 */
export declare function openPage(context: Pick<BrowserContext, "newPage">, waits?: readonly number[]): Promise<Page>;
/** Longest wait for a context or browser to close. A close that hangs is abandoned. */
export declare const CLOSE_TIMEOUT_MS = 15000;
/**
 * The longest one capture may take once the browser is running: the navigation timeout, two
 * bounded network-idle waits, the bounded lazy-image wait, the caller's settle time, and a minute
 * for the font wait, the scroll of a full-page capture, the screenshot and the DOM snapshot (and
 * for starting again when the page opened another document). Page evaluations have no timeout of their own, so a
 * renderer that stops responding would otherwise block the caller forever.
 */
export declare function captureDeadlineMs(timeoutMs: number, waitMs: number): number;
/** Test-only: a short capture deadline, so a test can make a capture hang and see it fail. undefined restores the default. */
export declare function setCaptureDeadlineForTest(ms: number | undefined): void;
/**
 * Settle with `work`, or reject with `onTimeout()` after `ms`. The timer does not keep the
 * process alive. `work` keeps running after a timeout; its later result or error is ignored.
 */
export declare function withDeadline<T>(work: Promise<T>, ms: number, onTimeout: () => Error): Promise<T>;
/** Wait for a close, but at most `ms`; errors and hangs are ignored. */
export declare function closeWithin(closing: Promise<unknown>, ms: number): Promise<void>;
/** The cookies of a Set-Cookie header (one per line), for the host that sent it. One for another host is left out. */
export declare function cookiesOf(header: string, from: URL): Parameters<BrowserContext["addCookies"]>[0];
/** True for the warnings that say the captured page may not be the one asked for: a redirect, an error status. */
export declare const saysOtherPage: (warning: string) => boolean;
/** A warning when the capture ended on another page than the one asked for (host or path; not a trailing slash). */
export declare function redirectWarning(asked: URL, landed: string): string | undefined;
/** The page of a session opened another document, so what is on it now is not what was asked about. */
export declare class PageLeftError extends Error {
}
/** A trial value that never reached the page: nothing was tested. */
export declare class NotTriedError extends Error {
}
/** A trial value on the page. `plain` is there when the same value as a normal rule would not win. */
export interface Applied {
    before: string;
    after: string;
    plain?: string;
    own?: true;
}
/**
 * Put trial values on the page. The property and value reach the browser as data and are set through
 * the style API, which takes one declaration and ignores anything else. A selector that does not
 * match exactly one element (or any, with `all`), or a value the browser refuses, is an error: the trial would test nothing.
 */
export declare function applyOverrides(page: Page, overrides: readonly StyleOverride[]): Promise<Applied[]>;
type ShotPage = Pick<Page, "screenshot" | "isClosed" | "waitForTimeout">;
/**
 * The page, asked a second time when it does not answer: on a busy computer Chromium now and then never
 * does, while a new request on the same page gets its screenshot. The second one has the usual limit.
 */
export declare function askedAgain(page: ShotPage, wait?: number): ShotPage;
/**
 * The page's screenshot. A page larger than Chromium can draw at once (MAX_SHOT_SIDE) is taken
 * again in parts, which are joined. An image over the pixel limit is refused later anyway.
 */
export declare function screenshotForCapture(page: ShotPage, fullPage: boolean, warnings: string[], known?: {
    width: number;
    height: number;
}): Promise<Buffer>;
/** Close the shared browser now (tests, shutdown). Waits for a launch still in progress. */
export declare function closeSharedBrowser(): Promise<void>;
/**
 * Test-only: the shared browser, or undefined when none is open or its launch failed.
 * Lets tests check that reuseBrowser captures really share one Browser.
 */
export declare function sharedBrowserForTest(): Promise<Browser | undefined>;
/** Screenshot only. Kept for callers that do not need the DOM. */
export declare function captureScreenshot(options: CaptureOptions): Promise<Buffer>;
