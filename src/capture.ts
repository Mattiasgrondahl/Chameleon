import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import { sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import sharp from "sharp";
import { chromium, type Browser, type BrowserContext, type Frame, type LaunchOptions, type Page, type Request, type Route } from "playwright";
import { MAX_IMAGE_PIXELS } from "./compare.js";
import { isLoopbackHost, isPlainHost, LOCAL_HOSTS } from "./confine.js";
import { isIP } from "node:net";
import { InputError, plainText } from "./errors.js";
import { pinnedFetcher, PinnedRefusal, type PinnedFetch } from "./pinned.js";
import { redactText, redactUrl, shownMessage, shownResource } from "./redact.js";
import type { DomElement, Rect } from "./types.js";

export { InputError, plainText };

export type BrowserChoice = "auto" | "chromium" | "chrome" | "msedge";

/** One answer in a guarded fetch: what the redirect check reads, and how to hand it to the page. */
type Hop = { status: number; headers: Record<string, string>; body: () => Promise<Buffer>; fulfill: () => Promise<void> };

/** What a guarded fetch sends. It changes from hop to hop, as in a browser (see nextHopRequest). */
type SentRequest = { method: string; headers: Record<string, string>; body?: Buffer };

/** Top-level redirects, shared between the guarded route and navigate(). */
type MainRedirect = {
  /** A checked target for navigate() to open. */
  next?: URL;
  /** The address navigate() is opening now, until its first request is seen. */
  opening?: string;
  /** Redirects of navigations the page started itself. */
  selfHops?: number;
};

/**
 * When the page counts as loaded.
 * - "load": the window load event.
 * - "domcontentloaded": the HTML is parsed (images and fonts may still be loading).
 * - "networkidle": load, then wait until no network request has run for 500 ms. Pages
 *   that poll or stream never go idle, so this wait is capped (NETWORK_IDLE_CAP_MS) and
 *   the capture goes ahead after load with a warning instead of failing.
 */
export type WaitUntil = "load" | "domcontentloaded" | "networkidle";
export const WAIT_UNTIL_VALUES: readonly WaitUntil[] = ["load", "domcontentloaded", "networkidle"];

/** Longest wait for network idle after load. */
export const NETWORK_IDLE_CAP_MS = 5_000;

/** Longest wait for web fonts after load. A font request that never answers is then stopped. */
export const FONT_WAIT_CAP_MS = 5_000;
/** Redirect hops followed under the MCP host policy (browsers allow about 20). */
const MAX_REDIRECTS = 10;
/** How often a page is captured again when it opened another document in the middle of a capture. */
const MAX_ATTEMPTS = 3;
/** Longest wait for images after a full-page capture switched lazy ones on. */
const IMAGE_WAIT_CAP_MS = 10_000;
/** Longest scroll through the page before a full-page shot. */
const SCROLL_CAP_MS = 5_000;
/** Chromium draws at most this many pixels in each direction; past it the shot repeats the top of the page. */
const MAX_SHOT_SIDE = 16_384;
/** How long the browser gets for a screenshot before it is asked again, without a limit of its own. */
const SHOT_WAIT_MS = 20_000;
/** Side of one part when a larger shot is taken in parts. */
const SHOT_PART = 8_000;

/** The page is too big for a screenshot at the asked deviceScaleFactor: capture it at 1 instead. */
export class ScaledCaptureTooLarge extends Error {}

/** Chromium draws the wrong content past this many device pixels in one screenshot. */
const MAX_SCALED_SIDE = 16_384;

/** Refuse a scaled screenshot that Chromium would draw wrongly or that is too big to decode. */
export function assertScaledFits(width: number, height: number, scale: number): void {
  if (scale <= 1) return;
  const [w, h] = [width * scale, height * scale];
  if (w > MAX_SCALED_SIDE || h > MAX_SCALED_SIDE || w * h > MAX_IMAGE_PIXELS) {
    throw new ScaledCaptureTooLarge(`${width}x${height} px is too big to capture at ${scale}x.`);
  }
}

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
export class CancelledError extends Error {
  constructor() {
    super("The check was cancelled.");
  }
}

/**
 * A page that did not load in time. The message is two halves, because the advice depends on where it
 * is shown: not every caller has the options that are named here.
 */
export class LoadTimeoutError extends Error {
  constructor(
    readonly what: string,
    advice: string,
    options?: ErrorOptions,
  ) {
    super(`${what} ${advice}`, options);
  }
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
  capture(o?: { dom?: boolean; layout?: boolean; screenshot?: boolean }): Promise<{ screenshot: Buffer; elements: DomElement[]; truncated: boolean; overflowX: number }>;
  resize(width: number, height: number): Promise<void>;
  /** Throws a PageLeftError once the page has opened another document. */
  assertStayed(): void;
}

export type ColorScheme = "light" | "dark";
export const COLOR_SCHEME_VALUES: readonly ColorScheme[] = ["light", "dark"];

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

/** True when the page has CSS for prefers-color-scheme: dark. Cross-origin sheets are skipped. */
const DARK_RULE_SCRIPT = `(() => {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta && /\\bdark\\b/i.test(meta.content || "")) return true;
  const dark = (t) => /prefers-color-scheme\\s*:\\s*dark/i.test(t || "");
  const walk = (rules) => {
    for (const r of rules) {
      if (r.media && dark(r.media.mediaText)) return true;
      if (r.conditionText && dark(r.conditionText)) return true;
      if (r.cssRules && walk(r.cssRules)) return true;
    }
    return false;
  };
  for (const s of document.styleSheets) {
    if (s.media && dark(s.media.mediaText)) return true;
    try { if (walk(s.cssRules)) return true; } catch { /* cross-origin */ }
  }
  return false;
})()`;

type AbortCode = Parameters<Route["abort"]>[0];

/** The browser network error that matches a failed guarded fetch, so the usual message comes back. */
export function abortCodeFor(message: string): AbortCode {
  if (/ECONNREFUSED|connection refused/i.test(message)) return "connectionrefused";
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(message)) return "namenotresolved";
  if (/ECONNRESET|socket hang up/i.test(message)) return "connectionreset";
  if (/ETIMEDOUT|timed? ?out|Timeout/i.test(message)) return "timedout";
  if (/EHOSTUNREACH|ENETUNREACH/i.test(message)) return "addressunreachable";
  return "failed";
}

// URL redaction lives in redact.ts (no Playwright, so confine.ts can use it too); re-exported here
// for the modules and tests that import it from capture.
export { redactText, redactUrl, shownMessage, shownResource } from "./redact.js";

/** Longest page-derived text quoted in a warning. */
const QUOTE_MAX = 140;
const quote = (s: string) => {
  const t = cleanPageText(s).replace(/\s+/g, " ").trim();
  return t.length > QUOTE_MAX ? `${t.slice(0, QUOTE_MAX)}…` : t;
};

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "file:"]);
const URL_HINT =
  "Pass an http(s):// URL (for example http://localhost:3000/) or a file:// URL (for example file:///C:/site/page.html or file:///home/me/site/page.html).";

/** What to say when the server sends the browser on without end. */
const redirectLoop = (url: URL): string =>
  `${redactUrl(url.href)} redirects again and again, so no page was reached. Check the route on your server, for example a login check that sends you back.`;

/**
 * One plain sentence plus a next step for the network errors people hit most, or undefined
 * for an error with no known fix (the caller then shows the raw first line).
 */
export function plainNavigationError(firstLine: string, url: URL): string | undefined {
  const shown = redactUrl(url.href);
  const host = url.host || shown;
  if (firstLine.includes("ERR_TOO_MANY_REDIRECTS")) return redirectLoop(url);
  if (firstLine.includes("ERR_CONNECTION_REFUSED")) {
    return `Nothing is answering at ${shown} (connection refused). Start your dev server (for example npm run dev), then run this again, or check the port in the URL.`;
  }
  if (firstLine.includes("ERR_NAME_NOT_RESOLVED")) {
    return `The address ${host} could not be found. Check the spelling of the URL, and your internet connection if it is a public site.`;
  }
  if (firstLine.includes("ERR_SSL_PROTOCOL_ERROR")) {
    // Usually https against a server that only speaks http.
    return `${host} did not answer as an https server. It probably speaks plain http: try the http:// address instead of https://.`;
  }
  if (/ERR_CERT_|ERR_SSL_/.test(firstLine)) {
    return `The security certificate of ${host} is not trusted (common for a local https dev server). Use the http:// address instead, or, for a design comparison only, allow it with ignoreHTTPSErrors in inspect_design (CLI: inspect or debug with --ignore-https-errors). Other checks need the http:// address.`;
  }
  if (firstLine.includes("ERR_UNSAFE_PORT")) {
    // Chromium refuses some ports outright (1, 21, 25, 6000, ...), whatever is listening there.
    return `The browser refuses to open port ${url.port || "(default)"} for safety reasons. Run your dev server on a common port such as 3000, 5173 or 8080.`;
  }
  if (firstLine.includes("ERR_ACCESS_DENIED")) {
    // Our own request filter (MCP mode) aborted the page itself, usually after a redirect.
    return (
      `${shown} was blocked: it, or a page it redirects to, is not on a local dev server. In Claude Code design-inspector only opens ` +
      "localhost, 127.0.0.1 and ::1. If you own the other host, add it to DESIGN_INSPECTOR_ALLOW_HOSTS."
    );
  }
  if (firstLine.includes("ERR_CONNECTION_RESET")) {
    return `The server at ${host} closed the connection. Check that the dev server is running, is not crashing, and that the URL uses the right http or https.`;
  }
  if (firstLine.includes("ERR_HTTP_RESPONSE_CODE_FAILURE")) {
    return `The server at ${shown} answered with an error status and no page. Look at the dev server log.`;
  }
  if (firstLine.includes("Download is starting")) {
    return `${shown} is a file to download, not a page. Give the address of the HTML page.`;
  }
  return undefined;
}

/** A file:// URL that points at a folder cannot be a page: say so instead of showing a folder listing. */
export function assertFileUrlIsFile(url: URL): void {
  if (url.protocol !== "file:") return;
  let path: string;
  try {
    path = fileURLToPath(url);
  } catch {
    return; // A host the platform cannot map; the browser reports it.
  }
  try {
    if (statSync(path).isDirectory()) {
      throw new InputError(`${path} is a folder, not a page. Pass the HTML file itself (for example ${path.replace(/[\\/]+$/, "")}${sep}index.html).`);
    }
  } catch (err) {
    if (err instanceof InputError) throw err;
    // Missing or unreadable: the navigation reports that.
  }
}

/** Reject anything that is not an http(s) or file URL before a browser opens it. */
export function assertSupportedUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InputError(`Invalid URL: ${redactUrl(raw)}. ${URL_HINT}`);
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new InputError(`Unsupported URL protocol "${url.protocol}" in ${redactUrl(raw)}. Use http, https or file. ${URL_HINT}`);
  }
  return url;
}

/** The Playwright version this code runs, so the install hint fetches the matching browser build. */
function playwrightVersion(): string | undefined {
  try {
    return (createRequire(import.meta.url)("playwright/package.json") as { version?: string }).version;
  } catch {
    return undefined;
  }
}

/**
 * Transitions and smooth scrolling off, caret hidden. CSS animations are NOT
 * switched off here: entry animations (fade-in, slide-in) must run to their end
 * state, which settleAnimations does. Cancelling them would leave content hidden.
 */
const STABILISE_CSS = `
*, *::before, *::after {
  transition: none !important;
  caret-color: transparent !important;
  scroll-behavior: auto !important;
}`;

/**
 * Apply STABILISE_CSS without an inline <style> element. A page with a strict style-src
 * Content-Security-Policy blocks injected <style> tags (what page.addStyleTag makes), but
 * a constructed stylesheet in document.adoptedStyleSheets is not subject to it. Runs in
 * the page; returns true when the sheet was adopted.
 */
const STABILISE_SCRIPT = `((css) => {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    globalThis[Symbol.for('design-inspector.still')] = sheet;
    return true;
  } catch (_) { return false; }
})(${JSON.stringify(STABILISE_CSS)})`;

/** Lets transitions run, for a page whose own script waits for the end of one. See STOP_SCRIPT. */
export const MOVE_SCRIPT = `(() => { const s = globalThis[Symbol.for('design-inspector.still')]; if (s) s.disabled = true; })()`;
/** Brings every transition to its end, with the event a page can wait for, and switches them off again. */
export const STOP_SCRIPT = `(async () => {
  const s = globalThis[Symbol.for('design-inspector.still')];
  if (!s) return;
  const frame = () => new Promise((r) => { const t = setTimeout(r, 200); requestAnimationFrame(() => { clearTimeout(t); r(); }); });
  for (let n = 0; n < 5; n++) {
    const roots = [document];
    for (const root of roots) for (const el of root.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
    const list = roots.flatMap((r) => r.getAnimations()).filter((a) => a instanceof CSSTransition);
    if (!list.length) break;
    for (const a of list) { try { a.finish(); } catch (_) {} }
    await frame();
    await frame();
  }
  s.disabled = false;
})()`;

/** A proxy that does not exist: see CaptureOptions.directHosts. */
const NOWHERE = "http://127.0.0.1:9";
/**
 * WebRTC and WebTransport connect without asking the request rules, so on a guarded page they fail. The
 * names stay, so that a page that only looks for them draws what it always draws, and a use is noted.
 */
const NO_PEER_SCRIPT = `for (const n of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) if (n in globalThis) {
  const real = globalThis[n];
  const no = function () {
    globalThis[Symbol.for('design-inspector.peer')] = n;
    throw new DOMException(n + ' is blocked here', 'NotSupportedError');
  };
  no.prototype = real.prototype;
  // Or a page could take the real one from there.
  Object.defineProperty(real.prototype, 'constructor', { value: no, writable: true, configurable: true });
  // Makes a key and connects to nothing.
  if (real.generateCertificate) no.generateCertificate = (...a) => real.generateCertificate(...a);
  globalThis[n] = no;
}`;
const PEER_ERROR = /\b(RTCPeerConnection|webkitRTCPeerConnection|WebTransport) is blocked here/;
/** For a frame that runs before the script above: no UDP that goes around a proxy. */
const NO_DIRECT_UDP = "--webrtc-ip-handling-policy=disable_non_proxied_udp";
/** Fetches from an address written as a number that the browser cannot reach by itself. */
const literalFetch = pinnedFetcher(() => true, () => true, undefined, true);
/** Names under .localhost are this computer. Browsers know that; Node asks the system, which often does not. */
const LOCAL_NAME = /^.+\.localhost\.?$/i;
const localFetch = pinnedFetcher(() => true, () => false, async () => ["127.0.0.1", "::1"]);

/**
 * Chromium loads the pages named in speculation rules by itself, past Playwright's routing and so
 * past the host policy. A capture never needs them: the rules are taken out before they are read.
 * A page can still hide some (a shadow tree, a type changed at once). What makes the policy hold is
 * CaptureOptions.directHosts; this only spares the attempt.
 */
const NO_SPECULATION_SCRIPT = `(() => {
  const clean = (n) => {
    if (n.nodeType !== 1) return;
    for (const s of [n, ...n.querySelectorAll('script')]) if (s.tagName === 'SCRIPT' && /^\\s*speculationrules\\s*$/i.test(s.type)) s.remove();
  };
  new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach(clean))).observe(document, { childList: true, subtree: true });
})()`;

/**
 * For a page that is clicked on and may not send anything (refuseWrites). What a page sends while it is
 * closed, and what a shared worker sends, never passes the route below. So the page is not told that it
 * closes, and a shared worker behaves as if its script did not load. Runs before any script of the page.
 */
const NO_LATE_WRITES_SCRIPT = `(() => {
  for (const e of ['pagehide', 'visibilitychange', 'beforeunload', 'unload', 'freeze']) addEventListener(e, (x) => { if (x.isTrusted) x.stopImmediatePropagation(); }, true);
  delete window.fetchLater;
  if (window.SharedWorker) window.SharedWorker = class SharedWorker extends EventTarget {
    constructor() {
      super();
      this.port = new MessageChannel().port1;
      window[Symbol.for('design-inspector.shared-worker')] = true;
      setTimeout(() => { const e = new Event('error'); this.dispatchEvent(e); if (this.onerror) this.onerror(e); });
    }
  };
})()`;
const withoutSpeculation = (headers: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== "speculation-rules"));

/**
 * Finite animations jump to their end state; infinite ones (spinners, pulses)
 * are cancelled so they sit at their static style. Runs in the page. A full-page capture (`full`)
 * also shows what is further down, and nobody scrolls there: what comes in as the page scrolls would
 * stay blank or half way, so it is shown as the page styles it without that animation, or at its end
 * when the page's own style is where the animation starts. What moves with another box, or is on the first screen, is as it should be.
 */
const settleScript = (full: boolean): string => `(() => {
  const roots = [document];
  for (const root of roots) for (const el of root.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
  for (const a of roots.flatMap((r) => r.getAnimations())) {
    try {
      // One that follows the scroll position already shows what it should.
      if (a.timeline && !(a.timeline instanceof DocumentTimeline)) {
        const e = a.effect && a.effect.target;
        if (!${full} || !e || a.timeline.source !== document.scrollingElement || !/^(block|y)$/.test(a.timeline.axis)) continue;
        // One that follows its own place on the screen is as it should be when all of it is on the first one.
        const by = a.timeline.subject, own = by && by.contains(e) ? by : null, at = (own || e).getBoundingClientRect();
        if ((own ? at.bottom - 1 : at.top) + scrollY < innerHeight) continue;
        const hidden = () => {
          const s = getComputedStyle(e, a.effect.pseudoElement || null), b = e.getBoundingClientRect();
          if (s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return true;
          if (!a.effect.pseudoElement && (b.width < 1 || b.height < 1 || b.right + scrollX <= 0 || b.left + scrollX >= document.documentElement.scrollWidth)) return true;
          const cut = /^inset\\(([^)]*?)(?: round .*)?\\)$/.exec(s.clipPath);
          if (!cut) return /^circle\\(0(px|%)?[ )]/.test(s.clipPath);
          const v = cut[1].split(' '), of = (i, size) => { const x = v[i] || v[i - 2] || v[0]; return /%$/.test(x) ? parseFloat(x) / 100 : parseFloat(x) / (size || 1); };
          return of(0, b.height) + of(2, b.height) >= 0.99 || of(1, b.width) + of(3, b.width) >= 0.99;
        };
        // What reaches past the first screen is left as a visitor finds it there, unless it is still to come in.
        const start = a.rangeStart || {}, end = a.rangeEnd || {}, entry = /^entry/.test(end.rangeName || '');
        // An end that is reached late, or never while the box is in the middle, is how the box leaves.
        const size = getComputedStyle(e), px = (v, all) => {
          if (!v) return NaN;
          if (v.values && v.operator === 'sum') return [...v.values].reduce((sum, x) => sum + px(x, all), 0);
          const per = { percent: all / 100, px: 1, vh: innerHeight / 100, svh: innerHeight / 100, lvh: innerHeight / 100, dvh: innerHeight / 100, vw: innerWidth / 100, em: parseFloat(size.fontSize), rem: parseFloat(getComputedStyle(document.documentElement).fontSize) }[v.unit];
          return per === undefined ? NaN : v.value * per;
        };
        const way = /^contain/.test(end.rangeName || '') ? Math.abs(innerHeight - at.height) : innerHeight + at.height;
        const early = entry || (!/^exit/.test(end.rangeName || '') && px(end.offset, way) <= way * 0.7);
        if (at.top + scrollY < innerHeight && !early && !hidden()) continue;
        const frames = a.effect.getKeyframes(), pseudo = a.effect.pseudoElement || null;
        a.cancel();
        // Only the end is given: the page's own style is the start, so the end is what comes in.
        const at0 = getComputedStyle(e, pseudo);
        // A keyframe says scale(0) where the computed style says matrix(0, 0, ...): both are read the same way.
        const own0 = ({ offset, computedOffset, easing, composite, ...k }) => {
          const names = Object.keys(k), was = names.map((p) => at0[p]);
          const x = e.animate([k, k], { duration: 1, fill: 'both', ...(pseudo ? { pseudoElement: pseudo } : {}) });
          x.pause();
          const like = names.every((p, i) => at0[p] === was[i]);
          x.cancel();
          return like;
        };
        const unseen = hidden();
        const comesIn = !!by && (early || unseen) && frames.length > 1 && own0(frames[0]) && !own0(frames[frames.length - 1]);
        if (!comesIn && !unseen) continue;
        if (comesIn && /^exit/.test(start.rangeName || '')) continue;
        a.timeline = document.timeline;
        a.effect.updateTiming({ fill: 'both' });
        a.finish();
        if (comesIn) { if (!unseen && hidden()) a.cancel(); continue; }
        // One that comes and goes is there half way.
        if (hidden()) { a.effect.updateTiming({ iterationStart: 0.5, iterations: 0 }); a.finish(); }
        if (hidden()) a.cancel();
        continue;
      }
      const t = a.effect && a.effect.getComputedTiming();
      if (t && t.endTime === Infinity) a.cancel(); else a.finish();
    } catch (_) { try { a.cancel(); } catch (_) {} }
  }
})()`;
export const SETTLE_SCRIPT = settleScript(false);

/**
 * Runs in the page before a full-page capture. With `html, body { height: 100%; overflow-x: hidden }`
 * the body scrolls and not the window, and a picture of the whole page would be blank below the first
 * screen. Without the overflow of <html> the body's own goes to the window, and nothing else changes.
 * Returns the name of another box that scrolls in place of the window: that one is left as it is.
 */
const OPEN_BODY_SCRIPT = `(() => {
  const root = document.documentElement, body = document.body;
  const over = Math.max(0, root.scrollHeight - innerHeight - 1);
  const scrolls = (e) => e.scrollHeight > e.clientHeight + 40 && /^(auto|scroll|overlay)$/.test(getComputedStyle(e).overflowY);
  if (!body) return null;
  const of = getComputedStyle(root);
  // A margin of the body or a decoration can make the window scroll a little as well.
  if (scrolls(body) && of.overflowY !== 'visible' && body.scrollHeight - body.clientHeight > over) {
    if (/^(hidden|clip)$/.test(of.overflowX)) body.style.setProperty('overflow-x', 'hidden', 'important');
    root.style.setProperty('overflow', 'visible', 'important');
    // The colour of the body fills the window only when <html> has none. Then the body has to reach
    // down to its end, as long as nothing in it is placed by its height.
    const bs = getComputedStyle(body), none = (s) => s.backgroundImage === 'none' && /^(transparent|rgba[(]0, 0, 0, 0[)])$/.test(s.backgroundColor);
    if (!none(of) && !none(bs)) {
      const inside = [...body.querySelectorAll('*')].slice(0, 3000);
      // A decoration drawn with ::before or ::after has no box to ask for, only its computed place.
      const drawn = [body, ...inside].flatMap((e) => ['::before', '::after'].map((w) => getComputedStyle(e, w))).filter((s) => s.content !== 'none' && s.content !== 'normal' && s.position !== 'static');
      const places = () => inside.map((e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(); }).join(';') + drawn.map((s) => [s.top, s.left, s.width, s.height].join()).join(';');
      const was = places(), wide = body.getBoundingClientRect(), [height, least] = [body.style.cssText, bs.height];
      body.style.setProperty('min-height', least, 'important');
      body.style.setProperty('height', 'auto', 'important');
      if (places() !== was) {
        body.style.cssText = height;
        if (wide.left <= 0 && wide.right >= root.clientWidth) root.style.setProperty('background', bs.background, 'important');
      }
    }
    return null;
  }
  if (over) return null;
  const fading = (e) => { for (let x = e; x; x = x.parentElement) if (x.getAnimations().some((a) => a.timeline === document.timeline)) return true; return false; };
  for (const e of body.querySelectorAll('*')) {
    const b = e.getBoundingClientRect();
    const [x, y, r, d] = [Math.max(0, b.left), Math.max(0, b.top), Math.min(innerWidth, b.right), Math.min(innerHeight, b.bottom)];
    // A closed menu scrolls too, but nobody sees it. One that is just fading in will be seen.
    if (!(r - x >= innerWidth / 2 && d - y >= innerHeight / 2 && scrolls(e))) continue;
    if (typeof e.checkVisibility === 'function' && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !fading(e)) continue;
    return e.localName + (e.id ? '#' + e.id : e.classList.length ? '.' + e.classList[0] : '');
  }
  return null;
})()`;

/**
 * Runs in the page. Kept as a string so the bundler cannot inject helpers
 * that do not exist in the browser. Call it as `(${SNAPSHOT_FN})({ viewportOnly })`:
 * with viewportOnly the boxes are relative to the viewport (matching a viewport
 * screenshot even if the page scrolled), otherwise relative to the document (fullPage).
 *
 * Open shadow roots are walked (a web component's rendered content), and slotted
 * light-DOM children are reached through their <slot>, so nothing is walked twice.
 * Selectors inside a shadow root are written `host >> inner`, Playwright's piercing form.
 */
const SNAPSHOT_FN = `((opts) => {
  const MAX = 1500;
  let truncated = false;
  const safe = (s) => /^[A-Za-z_][\\w-]*$/.test(s);
  // Computed colours can be oklch(), lab(), color(display-p3 ...) and so on. Paint them on a
  // canvas and read the pixel back so every colour reaches the analysis as sRGB rgba(), the
  // same values the screenshot contains.
  const cv = document.createElement('canvas');
  cv.width = 1; cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  const norm = (c) => {
    if (c.startsWith('rgb')) return c;
    if (cache.has(c)) return cache.get(c);
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = 'rgba(0, 0, 0, 0)';
    cx.fillStyle = c;
    cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    const out = 'rgba(' + d[0] + ', ' + d[1] + ', ' + d[2] + ', ' + (d[3] / 255).toFixed(3) + ')';
    cache.set(c, out);
    return out;
  };
  // A form exposes its fields as properties: an <input name="children"> hides form.children, and a
  // name="id" hides form.id. The prototype getters cannot be hidden. A shadow root (nodeType 11)
  // has no fields and needs its own getter.
  const getter = (name) => Object.getOwnPropertyDescriptor(Element.prototype, name).get;
  const elementChildren = getter('children'), elementId = getter('id');
  const childrenOf = (n) => (n.nodeType === 11 ? n.children : elementChildren.call(n));
  const idOf = (e) => elementId.call(e);
  // parent node -> Map(child -> [1-based index among same-tag siblings, same-tag count]).
  // Computed once per parent: a per-element scan of the siblings is quadratic on flat pages.
  const nthCache = new Map();
  const nthOf = (parent, e) => {
    let m = nthCache.get(parent);
    if (!m) {
      m = new Map();
      const seen = {}, total = {};
      for (const c of childrenOf(parent)) total[c.tagName] = (total[c.tagName] || 0) + 1;
      for (const c of childrenOf(parent)) { seen[c.tagName] = (seen[c.tagName] || 0) + 1; m.set(c, [seen[c.tagName], total[c.tagName]]); }
      nthCache.set(parent, m);
    }
    return m.get(e) || [1, 1];
  };
  // Open shadow roots in the page, found once. Playwright's CSS engine pierces open shadow
  // roots, so a selector is only unique when the shadow roots under its scope hold no
  // further match either.
  const shadowRoots = [];
  const collectRoots = (node) => {
    for (const e of node.querySelectorAll('*')) if (e.shadowRoot) { shadowRoots.push(e.shadowRoot); collectRoots(e.shadowRoot); }
  };
  collectRoots(document);
  // Playwright's piercing CSS engine treats a shadow root's top-level children as children
  // of the host, next to the host's light-DOM children: 'x-c > span' matches both, and
  // 'x-c >> span' searches the host's light subtree as well as its shadow root.
  const cparent = (e) => {
    const p = e.parentNode;
    if (p && p.nodeType === 11) return p.host;
    return p && p.nodeType === 1 ? p : null;
  };
  // Shadow roots a 'host >> ...' query reaches: the scope itself and every root whose host
  // sits (through any number of shadow boundaries) under the scope's host, light DOM included.
  const rootsCache = new Map();
  const rootsUnder = (scope) => {
    if (scope === document) return shadowRoots;
    let list = rootsCache.get(scope);
    if (!list) {
      const host = scope.host;
      list = shadowRoots.filter((r) => {
        if (r === scope) return true;
        for (let n = cparent(r.host); n; n = cparent(n)) if (n === host) return true;
        return false;
      });
      rootsCache.set(scope, list);
    }
    return list;
  };
  const candCache = new Map();
  const cands = (root, last) => {
    let m = candCache.get(root);
    if (!m) { m = new Map(); candCache.set(root, m); }
    let list = m.get(last);
    if (!list) { list = Array.from(root.querySelectorAll(last)); m.set(last, list); }
    return list;
  };
  // Does e match the ' > ' chain under the composed parent relation? With anchor, the
  // top of the chain must be a (composed) child of that element (':scope > ...').
  const composedMatch = (e, comps, anchor) => {
    for (let i = comps.length - 1; ; i--) {
      if (!e || !e.matches(comps[i])) return false;
      if (i === 0) return anchor ? cparent(e) === anchor : true;
      e = cparent(e);
    }
  };
  // True when the selector matches exactly one element for Playwright in this document or
  // shadow root: light-DOM matches plus matches inside the open shadow roots it pierces.
  // Our selectors only use the ' > ' combinator, so a split on it is safe.
  const uniq = (scope, s) => {
    try {
      const light = scope === document ? document : scope.host;
      let n = light.querySelectorAll(s).length;
      if (n > 1) return false;
      if (!shadowRoots.length) return n === 1;
      const comps = s.split(' > ');
      const last = comps[comps.length - 1];
      // Only an element inside a shadow root can match through a host boundary.
      for (const r of rootsUnder(scope)) {
        for (const e of cands(r, last)) if (composedMatch(e, comps) && ++n > 1) return false;
      }
      return n === 1;
    } catch (_) { return false; }
  };
  // 'host >> :scope > path': the top of the path is a composed child of the host, which
  // includes the host's slotted light-DOM children.
  const uniqAnchored = (scope, s) => {
    try {
      const comps = s.split(' > ');
      const last = comps[comps.length - 1];
      let n = 0;
      for (const r of [scope.host, ...rootsUnder(scope)]) {
        for (const e of cands(r, last)) if (composedMatch(e, comps, scope.host) && ++n > 1) return false;
      }
      return n === 1;
    } catch (_) { return false; }
  };
  // Elements whose selector still matches several elements (for example a shadow child
  // and a slotted light child with the same tag, class and position). The caller adds
  // Playwright's ' >> nth=N' to them.
  const ambiguous = [];
  const selectorCache = new Map();
  const selectorFor = (el) => {
    if (selectorCache.has(el)) return selectorCache.get(el);
    const root = el.getRootNode();
    const host = root && root.nodeType === 11 ? root.host : null;
    const scope = host ? root : document;
    let inner;
    let unique = true;
    // An id is only a selector when it is unique; duplicate ids fall back to a path.
    if (idOf(el) && safe(idOf(el)) && uniq(scope, '#' + idOf(el))) inner = '#' + idOf(el);
    else {
      const parts = [];
      let e = el;
      let anchored = false;
      unique = false;
      // No length cap: walk up until the path is unique (at the latest at body, where the
      // nth-of-type chain is absolute, or at a shadow root's top level, see below).
      while (e && e.nodeType === 1 && e !== document.documentElement) {
        if (e !== el && idOf(e) && safe(idOf(e)) && uniq(scope, '#' + idOf(e))) {
          parts.unshift('#' + idOf(e));
          unique = uniq(scope, parts.join(' > '));
          break;
        }
        let p = e.tagName.toLowerCase();
        const cls = Array.from(e.classList).filter(safe).slice(0, 2);
        if (cls.length) p += '.' + cls.join('.');
        const parent = e.parentElement || (e.parentNode && e.parentNode.nodeType === 11 ? e.parentNode : null);
        if (parent) {
          const nth = nthOf(parent, e);
          if (nth[1] > 1) p += ':nth-of-type(' + nth[0] + ')';
        }
        parts.unshift(p);
        if (uniq(scope, parts.join(' > '))) { unique = true; break; }
        if (!e.parentElement && host) {
          // A top-level child of the shadow root and still not unique: anchor the path to
          // the host. Playwright reads 'host >> :scope > path' as composed children of the
          // host, so the nth-of-type chain is absolute unless a slotted light-DOM child
          // has the same tag, classes and position (checked here).
          anchored = true;
          unique = uniqAnchored(scope, parts.join(' > '));
          break;
        }
        e = e.parentElement;
      }
      inner = (anchored ? ':scope > ' : '') + parts.join(' > ');
    }
    const sel = host ? selectorFor(host) + ' >> ' + inner : inner;
    selectorCache.set(el, sel);
    if (!unique && shadowRoots.length) ambiguous.push(el);
    return sel;
  };
  // Children as rendered: a shadow root replaces the light DOM, whose elements are then
  // reached through the <slot> they are assigned to. An unassigned slot shows its fallback.
  const kidsOf = (el) => {
    if (el.shadowRoot) return Array.from(el.shadowRoot.children);
    if (el.tagName === 'SLOT' && typeof el.assignedElements === 'function') {
      const assigned = el.assignedElements({ flatten: true });
      if (assigned.length) return assigned;
    }
    return Array.from(childrenOf(el));
  };
  const len = (v) => { const n = parseFloat(v); return Number.isFinite(n) && /px$/.test(v) ? n : undefined; };
  const sides = (cs, name, end) => ['Top', 'Right', 'Bottom', 'Left'].map((s) => len(cs[name + s + (end || '')]) || 0);
  // Newer browsers can write flex-start and flex-end as flow-start and flow-end.
  const place = (v) => (v || '').replace(/flow-(start|end)/, 'flex-$1');
  // The computed style has the height in px, whatever was asked for. This has what was asked for.
  const ownHeight = (el) => { const v = el.computedStyleMap ? el.computedStyleMap().get('height') : undefined; return v ? v.unit !== undefined && v.unit !== 'percent' : undefined; };
  // A row that an endless animation moves brings every part of itself into view. Read from the style:
  // the capture has stopped endless animations by now. A pulse or a shimmer moves nothing, and
  // keyframes that cannot be read (a sheet of another origin) are not taken to move anything.
  const MOVERS = [/^(left|right|margin|margin-left|margin-right|margin-inline.*)$|translate(x|3d)?\\(|matrix|^translate:/i, /^(top|bottom|margin|margin-top|margin-bottom|margin-block.*)$|translate(y|3d)?\\(|matrix|^translate:/i];
  const framesOf = (root, name) => {
    const find = (rules) => { for (const r of Array.from(rules)) { if (r.type === 7 && r.name === name) return r; if (r.cssRules && r.type !== 7) { const f = find(r.cssRules); if (f) return f; } } };
    for (const scope of root === document ? [document] : [root, document]) {
      for (const sheet of [...scope.styleSheets, ...scope.adoptedStyleSheets]) { try { const f = find(sheet.cssRules); if (f) return f; } catch (e) {} }
    }
  };
  const travels = (root, name, axis) => Array.from((framesOf(root, name) || { cssRules: [] }).cssRules).some((k) =>
    Array.from(k.style).some((p) => MOVERS[axis].test(p) || (p === 'transform' || p === 'translate') && MOVERS[axis].test(p === 'translate' ? 'translate:' : k.style.transform)));
  const moves = (el, axis) => Array.from(el.querySelectorAll('*')).some((c) => {
    const s = getComputedStyle(c);
    // A flex track can be no wider than the box while what it holds is.
    if (axis ? Math.max(c.offsetHeight, c.scrollHeight) <= el.clientHeight + 1 : Math.max(c.offsetWidth, c.scrollWidth) <= el.clientWidth + 1) return false;
    const counts = s.animationIterationCount.split(', ');
    return s.animationName.split(', ').some((name, i) => counts[i % counts.length] === 'infinite' && travels(c.getRootNode(), name, axis));
  });
  // At least half a turn, again and again. Something that only shakes a little stands as it is styled.
  const HALF_TURN = { turn: 0.5, deg: 180, grad: 200, rad: 3.14 };
  const turns = (el, cs) => {
    if (cs.animationName === 'none' || !/infinite/.test(cs.animationIterationCount)) return false;
    const counts = cs.animationIterationCount.split(', ');
    return cs.animationName.split(', ').some((name, i) => counts[i % counts.length] === 'infinite' && Array.from((framesOf(el.getRootNode(), name) || { cssRules: [] }).cssRules).some((k) =>
      [...((k.style.transform || '') + ' ' + (k.style.rotate ? 'rotate(' + k.style.rotate + ')' : '')).matchAll(/rotate[^()]*\\([^)]*?([\\d.]+)(turn|deg|grad|rad)/g)].some((m) => parseFloat(m[1]) >= HALF_TURN[m[2]])));
  };
  // A box too low for the lines its clamp allows cuts through them, and no ellipsis shows.
  const clamped = (el, cs) => {
    const lines = parseInt(cs.webkitLineClamp, 10);
    if (!(lines > 0 && /box|flow-root/.test(cs.display))) return false;
    const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.15;
    return el.clientHeight >= Math.min(el.scrollHeight, lines * line + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)) - line / 4;
  };
  // What a box hides without that being a mistake is not counted: a moving row, the value of a one-line
  // field (it scrolls by itself), and the lines after a line clamp (it draws an ellipsis).
  const hidden = (el, cs) => {
    let x = Math.max(0, el.scrollWidth - el.clientWidth), y = Math.max(0, el.scrollHeight - el.clientHeight);
    if (el.tagName === 'INPUT' && /^(text|email|url|search|tel|password|number)$/.test(el.type)) x = 0;
    if (clamped(el, cs)) y = 0;
    if (x > 1 && moves(el, 0)) x = 0;
    if (y > 1 && moves(el, 1)) y = 0;
    // overflow-x: clip leaves the other side open, so nothing is hidden there.
    if (cs.overflowX === 'clip' && cs.overflowY === 'visible') y = 0;
    if (cs.overflowY === 'clip' && cs.overflowX === 'visible') x = 0;
    return { overflowX: x, overflowY: y };
  };
  // Opacity 0 hides the whole subtree, except on display: contents, where it has no effect. The same by
  // a filter, or by a clip that leaves nothing.
  const unseen = (cs) => cs.display === 'none' || cs.display !== 'contents'
    && (parseFloat(cs.opacity) === 0 || /opacity\\(0\\)/.test(cs.filter) || /^inset\\((?:100%|50%)\\)$/.test(cs.clipPath));
  // What an element leaves to see of its content.
  const cutTo = (clip, el, cs, r) => {
    const inner = { ...clip };
    // The body's overflow belongs to the viewport; inline boxes do not clip.
    if (el !== document.body && cs.display !== 'contents' && cs.display !== 'inline') {
      if (cs.overflowX !== 'visible' || /paint|strict|content/.test(cs.contain)) { inner.l = Math.max(clip.l, r.left); inner.r = Math.min(clip.r, r.right); }
      if (cs.overflowY !== 'visible' || /paint|strict|content/.test(cs.contain)) { inner.t = Math.max(clip.t, r.top); inner.b = Math.min(clip.b, r.bottom); }
    }
    return inner;
  };
  // Whether fixed elements inside are placed against this one, and not against the window.
  const holdsFixed = (cs) => [cs.transform, cs.filter, cs.perspective, cs.translate, cs.rotate, cs.scale, cs.backdropFilter].some((v) => v && v !== 'none')
    || /transform|filter|perspective|translate|rotate|scale/.test(cs.willChange) || /paint|layout|strict|content/.test(cs.contain);
  // How far words, pictures and controls reach past a box that cuts off, also those of which nothing
  // shows: they are not in the list. Left out: what is hidden on purpose, what a box in between cuts
  // off already, and what is placed against something outside the box, which does not cut it.
  const held = (el, cs, over) => {
    if (over.overflowX <= 1 && over.overflowY <= 1 || cs.overflowX === 'visible' && cs.overflowY === 'visible') return undefined;
    const box = el.getBoundingClientRect(), most = { x: 0, y: 0 };
    let left = 2000;
    const reach = (q, clip, slack) => {
      if (!q.width || !q.height || q.left >= clip.r || q.right <= clip.l || q.top >= clip.b || q.bottom <= clip.t) return;
      // Lines that run from right to left leave the box on the left.
      most.x = Math.max(most.x, cs.direction === 'rtl' ? box.left - Math.max(q.left, clip.l) : Math.min(q.right, clip.r) - box.right);
      most.y = Math.max(most.y, Math.min(q.bottom - slack, clip.b) - box.bottom);
    };
    const down = (c, flow, abs, fix) => {
      const s = getComputedStyle(c);
      const clip = s.position === 'absolute' ? abs : s.position === 'fixed' ? fix : flow;
      if (!clip || unseen(s) || --left < 0) return;
      const r = c.getBoundingClientRect();
      if (s.visibility !== 'hidden') {
        if (/^(img|svg|canvas|video|iframe|input|button|select|textarea)$/i.test(c.tagName) && !c.closest('[aria-hidden="true"]')) reach(r, clip, 0);
        for (const n of [...c.childNodes, ...(c.shadowRoot ? c.shadowRoot.childNodes : [])]) {
          if (n.nodeType !== 3 || !n.data.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          // A letter box is higher than a tight line, and only the line counts.
          const line = parseFloat(s.lineHeight);
          for (const q of Array.from(range.getClientRects()).slice(-60)) reach(q, clip, line < q.height ? (q.height - line) / 2 : 0);
        }
      }
      if (/^(svg|canvas|video|iframe|select)$/i.test(c.tagName)) return;
      const inner = cutTo(clip, c, s, r), holds = holdsFixed(s);
      for (const k of kidsOf(c)) down(k, inner, holds || s.position !== 'static' ? inner : abs, holds ? inner : fix);
    };
    const free = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity }, holds = holdsFixed(cs);
    for (const k of kidsOf(el)) down(k, free, holds || cs.position !== 'static' ? free : undefined, holds ? free : undefined);
    // Not all of it was looked at, so nothing is played down.
    return left < 0 ? { x: over.overflowX, y: over.overflowY } : most;
  };
  // A column that was squeezed to no width hides all it has. One that was given no width (as a
  // width, a flex basis or a grid track), or is collapsed downwards as a closed accordion is, was
  // closed on purpose.
  const squeezed = (el, cs, r) => {
    if (!(r.width < 1 && r.height >= 1 && cs.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1 && el.parentElement)) return false;
    const around = getComputedStyle(el.parentElement);
    if (!/flex|grid/.test(around.display) || cs.maxWidth === '0px' || el.textContent.trim() === '' || el.closest('[aria-hidden="true"], [inert]')) return false;
    if (el.computedStyleMap && String(el.computedStyleMap().get('width')) === '0px') return false;
    if (around.display.includes('flex')) return !(parseFloat(cs.flexBasis) === 0 && parseFloat(cs.flexGrow) === 0);
    // The tracks as written: what is inside minmax() and the like is not a width of 0 by itself.
    let tracks = el.parentElement.computedStyleMap ? String(el.parentElement.computedStyleMap().get('grid-template-columns')) : '';
    for (let was = ''; was !== tracks;) { was = tracks; tracks = tracks.replace(/[\w-]+\([^()]*\)/g, 'f'); }
    return !/(^| )0(px|%|fr)?( |$)/.test(tracks);
  };
  const layoutOf = (el, cs, r, over = hidden(el, cs)) => ({
    box: { x: r.left + sx, y: r.top + sy, width: r.width, height: r.height },
    border: sides(cs, 'border', 'Width'), lineColors: ['Top', 'Right', 'Bottom', 'Left'].map((s) => cs['border' + s + 'Color']),
    fillUnderBorder: cs.backgroundClip === 'border-box', padding: sides(cs, 'padding'), margin: sides(cs, 'margin'),
    display: cs.display, position: cs.position, boxSizing: cs.boxSizing, direction: cs.direction, writingMode: cs.writingMode,
    flexDirection: cs.flexDirection, flexWrap: cs.flexWrap, justifyContent: place(cs.justifyContent),
    flexGrow: parseFloat(cs.flexGrow) || 0, flexShrink: parseFloat(cs.flexShrink) || 0,
    gridTemplateColumns: cs.gridTemplateColumns, columnGap: len(cs.columnGap) || 0, rowGap: len(cs.rowGap) || 0,
    minWidth: len(cs.minWidth), maxWidth: len(cs.maxWidth), minHeight: len(cs.minHeight), ownHeight: ownHeight(el), letterSpacing: len(cs.letterSpacing), alignItems: place(cs.alignItems), transformed: cs.transform !== 'none',
    clips: cs.overflowX !== 'visible' || cs.overflowY !== 'visible',
    scrolls: /auto|scroll/.test(cs.overflowX + cs.overflowY), ellipsis: cs.textOverflow !== 'clip',
    ...over,
    held: held(el, cs, over),
    ariaHidden: el.closest('[aria-hidden="true"]') ? true : undefined,
  });
  const viewportOnly = !!(opts && opts.viewportOnly);
  const sx = viewportOnly ? 0 : window.scrollX, sy = viewportOnly ? 0 : window.scrollY;
  const out = [];
  const indexOf = new Map();
  // The first visible element under CSS zoom: its boxes are in screen px and its computed lengths are not.
  let zoomed;
  // The clips are the areas that parents with overflow other than visible leave to see (a closed
  // accordion, an off-screen slide). An absolute or fixed element is only clipped by the parents
  // its position is measured from, so each kind has its own clip.
  const walk = (el, parent, depth, clip, absClip, fixClip) => {
    if (out.length >= MAX) { truncated = true; return; }
    const cs = getComputedStyle(el);
    if (unseen(cs)) return;
    if (cs.position === 'absolute') clip = absClip;
    else if (cs.position === 'fixed') clip = fixClip;
    const r = el.getBoundingClientRect();
    const gone = !!(opts && opts.layout) && squeezed(el, cs, r);
    const visible = cs.visibility !== 'hidden' && (r.width >= 1 || gone) && r.height >= 1
      && (gone || Math.min(clip.r, r.right) - Math.max(clip.l, r.left) >= 1) && Math.min(clip.b, r.bottom) - Math.max(clip.t, r.top) >= 1
      // False inside a closed <details>. No options: contentVisibilityAuto would drop content far down.
      && (typeof el.checkVisibility !== 'function' || el.checkVisibility());
    let myIndex = parent;
    if (visible && el !== document.body) {
      let text = '';
      for (const n of el.childNodes) if (n.nodeType === 3) text += n.textContent; else if (n.nodeName === 'BR') text += ' ';
      text = text.replace(/\\s+/g, ' ').trim().slice(0, 80);
      myIndex = out.length;
      indexOf.set(el, myIndex);
      out.push({
        index: myIndex, parent, depth, selector: selectorFor(el), tag: el.tagName.toLowerCase(),
        box: { x: Math.round(r.left + sx), y: Math.round(r.top + sy), width: Math.round(r.width), height: Math.round(r.height) },
        isLeaf: true, text, ...(cs.display === 'inline' && el.getClientRects().length > 1 ? { lines: Array.from(el.getClientRects()).slice(0, 40).map((q) => ({ x: Math.round(q.left + sx), y: Math.round(q.top + sy), width: Math.round(q.width), height: Math.round(q.height) })) } : {}),
        ...(turns(el, cs) ? { turns: true } : {}),
        style: {
          color: norm(cs.color), backgroundColor: norm(cs.backgroundColor), fontSize: cs.fontSize, fontWeight: cs.fontWeight,
          fontFamily: cs.fontFamily, lineHeight: cs.lineHeight, borderTopLeftRadius: cs.borderTopLeftRadius,
          paddingTop: cs.paddingTop, paddingRight: cs.paddingRight, paddingBottom: cs.paddingBottom, paddingLeft: cs.paddingLeft,
          marginTop: cs.marginTop, marginLeft: cs.marginLeft, borderTopWidth: cs.borderTopWidth, borderRightWidth: cs.borderRightWidth, borderBottomWidth: cs.borderBottomWidth, borderLeftWidth: cs.borderLeftWidth, boxShadow: cs.boxShadow,
        },
        ...(opts && opts.layout ? { layout: layoutOf(el, cs, r) } : {}),
      });
      if (parent >= 0) out[parent].isLeaf = false;
    }
    if (visible && !zoomed) {
      const factor = Math.round((el.currentCSSZoom || 1) * 100) / 100;
      if (factor !== 1) zoomed = { index: myIndex, factor };
    }
    const inner = cutTo(clip, el, cs, r);
    if (holdsFixed(cs)) fixClip = inner;
    if (holdsFixed(cs) || cs.position !== 'static') absClip = inner;
    for (const child of kidsOf(el)) walk(child, myIndex, visible ? depth + 1 : depth, inner, absClip, fixClip);
  };
  const open = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity };
  walk(document.body, -1, 0, open, open, open);
  // Handed to resolveAmbiguous through the window, which finds each one's nth= position.
  if (ambiguous.length) window.__diAmbiguous = ambiguous;
  const pageColors = [document.documentElement, document.body].map((e) => norm(getComputedStyle(e).backgroundColor)).filter((c) => !/, 0(\\.0+)?\\)$/.test(c));
  return { elements: out, truncated, pageColors, zoomed, ambiguous: ambiguous.map((e) => selectorCache.get(e)) };
})`;

/**
 * Give each selector that still matches several elements (see SNAPSHOT_FN) Playwright's
 * ' >> nth=N', with N read from Playwright itself, and carry the change into the
 * 'host >> inner' selectors of the elements inside that host's shadow root.
 */
async function resolveAmbiguous(page: Page, elements: DomElement[], ambiguous: string[]): Promise<void> {
  const fixed = new Map<string, string>();
  const rewrite = (sel: string): string => {
    let best = "";
    for (const k of fixed.keys()) {
      if (k.length > best.length && (sel === k || sel.startsWith(k + " >> "))) best = k;
    }
    return best ? fixed.get(best)! + sel.slice(best.length) : sel;
  };
  for (let i = 0; i < ambiguous.length; i++) {
    const old = ambiguous[i];
    if (fixed.has(old)) continue;
    const cur = rewrite(old);
    try {
      const n = await page
        .locator(cur)
        .evaluateAll((nodes: Element[], k) => nodes.indexOf((window as unknown as { __diAmbiguous: Element[] }).__diAmbiguous[k]), i);
      if (n >= 0) fixed.set(old, `${cur} >> nth=${n}`);
    } catch {
      // Leave the selector as it is: still useful to a reader, only not unique.
    }
  }
  await page.evaluate("delete window.__diAmbiguous").catch(() => undefined);
  if (fixed.size) for (const e of elements) e.selector = rewrite(e.selector);
}

/**
 * Native lazy images and iframes outside the first viewport never load in a
 * full-page screenshot. Switch them to eager and wait (at most `ms`) for the images,
 * inside open shadow roots too.
 */
const eagerScript = (ms: number) => `(async () => {
  const roots = [document];
  for (const root of roots) for (const el of root.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
  const find = (selector) => roots.flatMap((root) => Array.from(root.querySelectorAll(selector)));
  for (const el of find('img[loading="lazy"], iframe[loading="lazy"]')) el.loading = 'eager';
  const all = Promise.all(find('img').map((i) => (i.decode ? i.decode() : Promise.resolve()).catch(() => undefined)));
  await Promise.race([all, new Promise((r) => setTimeout(r, ${ms}))]);
})()`;

/**
 * Scroll down the page and back to the top, so content that waits to be scrolled into view (reveal
 * effects, images loaded by script) is there for a full-page shot. Steps are half a screen: an
 * observer with a margin or a high threshold then still meets every part well inside the screen.
 * The page height is read once, so an endless page is not followed, and the time is bounded.
 * Returns the height that was not reached, and keeps the large parts that showed on the way in
 * __diShown: some hide again at the top (HID_AGAIN). Fixed elements (a back-to-top button) do that by design and are not counted.
 */
const SCROLL_SCRIPT = `(async () => {
  const end = (document.scrollingElement || document.documentElement).scrollHeight - innerHeight;
  if (end <= 0) return 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Observers report with a frame. The second timer is for a page that gets no frames.
  const frame = () => Promise.race([new Promise((r) => requestAnimationFrame(r)).then(() => sleep(30)), sleep(250)]);
  const hidden = (e) => {
    const cs = getComputedStyle(e);
    return cs.position !== 'fixed' && (cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0);
  };
  const waiting = new Set(), shown = [];
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect();
    if (r.width * r.height < 10000 || !hidden(e)) continue;
    let p = e.parentElement;
    while (p && !waiting.has(p)) p = p.parentElement;
    if (!p) waiting.add(e);
  }
  const until = performance.now() + ${SCROLL_CAP_MS};
  let y = 0;
  for (;;) {
    scrollTo({ top: y, behavior: 'instant' });
    await frame();
    for (const e of waiting) if (!hidden(e)) { waiting.delete(e); shown.push(e); }
    if (y >= end || performance.now() > until) break;
    y = Math.min(end, y + Math.max(1, Math.floor(innerHeight / 2)));
  }
  scrollTo({ top: 0, left: 0, behavior: 'instant' });
  await frame();
  window.__diShown = () => shown.filter(hidden).length;
  return Math.round(end - y);
})()`;
/** How many parts that showed while they were on screen are hidden now. */
const HID_AGAIN = "(() => { const n = window.__diShown ? window.__diShown() : 0; delete window.__diShown; return n; })()";

const BROWSER_ORDER: Record<BrowserChoice, LaunchOptions[]> = {
  // Full Chromium in new headless mode first, then the headless shell, then installed browsers.
  auto: [{ channel: "chromium" }, {}, { channel: "chrome" }, { channel: "msedge" }],
  chromium: [{ channel: "chromium" }, {}],
  chrome: [{ channel: "chrome" }],
  msedge: [{ channel: "msedge" }],
};

/** Longest wait for one browser to start before trying the next choice. */
export const LAUNCH_TIMEOUT_MS = 60_000;

/** Test hooks for launchBrowser: a stand-in for chromium.launch and a shorter timeout. */
export interface LaunchHooks {
  launch?: (options: LaunchOptions) => Promise<Browser>;
  timeoutMs?: number;
  /** How long browser.close() may take before the browser's processes are killed. */
  closeTimeoutMs?: number;
}

/** The temporary folders made during one launch attempt (see tidyLaunch). */
const launchFolders = new AsyncLocalStorage<string[]>();
let tidying = 0;
let plainMkdtemp: typeof fsp.mkdtemp | undefined;

/**
 * Playwright makes two temporary folders before it looks whether the browser is installed, and leaves
 * them when it is not. Every start of the plugin would add a pair on a computer that has Chrome or Edge
 * only. The folders this very attempt made are noted, and those still empty after it failed are removed.
 */
async function tidyLaunch<T>(attempt: () => Promise<T>): Promise<T> {
  const made: string[] = [];
  if (tidying++ === 0) {
    const make = (plainMkdtemp = fsp.mkdtemp);
    fsp.mkdtemp = (async (...args: Parameters<typeof make>) => {
      const folder = await make(...args);
      launchFolders.getStore()?.push(String(folder));
      return folder;
    }) as typeof make;
  }
  try {
    return await launchFolders.run(made, attempt);
  } catch (err) {
    // rmdir refuses a folder that holds anything.
    for (const folder of made) await fsp.rmdir(folder).catch(() => undefined);
    throw err;
  } finally {
    if (--tidying === 0 && plainMkdtemp) fsp.mkdtemp = plainMkdtemp;
  }
}

/**
 * One launch attempt, bounded twice: Playwright's own launch timeout, and a watchdog a little
 * later in case the launch hangs where Playwright's timeout does not reach (a full test run once
 * sat 23 minutes in browser launch with no CPU use). A browser that starts after the watchdog
 * fired is closed so it does not linger.
 */
async function launchWithin(launch: (options: LaunchOptions) => Promise<Browser>, options: LaunchOptions, ms: number): Promise<Browser> {
  const attempt = tidyLaunch(() => launch({ ...options, timeout: ms }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const watchdog = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new Error(`launch timed out after ${ms} ms`));
    }, ms + Math.min(5_000, ms));
  });
  try {
    return await Promise.race([attempt, watchdog]);
  } finally {
    clearTimeout(timer);
    if (timedOut) attempt.then((b) => b.close()).catch(() => undefined);
  }
}

/**
 * Make browser.close() return within CLOSE_TIMEOUT_MS plus a few seconds, whoever calls it.
 *
 * Playwright's close waits until the browser's stdout and stderr pipes close. When Chromium's main
 * process dies abnormally (a crash under load), its crashpad handler and storage service can live
 * on for hours holding those inherited pipes, so close() never returns and the Node process never
 * exits: full test runs sat 13-23 minutes in a before() hook with no CPU use and no browser left.
 * On a close timeout the browser's process tree and its orphaned children are killed, which closes
 * the pipes and lets Playwright finish its cleanup.
 */
async function guardClose(browser: Browser, closeMs: number): Promise<Browser> {
  const pid = await browserPid(browser);
  const close = browser.close.bind(browser);
  browser.close = async (options) => {
    const closing = close(options);
    closing.catch(() => undefined);
    let late = false;
    await withDeadline(closing, closeMs, () => {
      late = true;
      return new Error("close timed out");
    }).catch(() => undefined);
    if (!late) return closing;
    // Without a process id there is nothing to kill: give up on the close (the caller goes on).
    if (!pid) return;
    await killBrowserProcesses(pid);
    await closeWithin(closing, 5_000);
  };
  return browser;
}

/** The browser's main process id, from the DevTools protocol. Undefined when it cannot be read. */
async function browserPid(browser: Browser): Promise<number | undefined> {
  try {
    const session = await withDeadline(browser.newBrowserCDPSession(), 5_000, () => new Error("timeout"));
    try {
      const info = (await withDeadline(session.send("SystemInfo.getProcessInfo"), 5_000, () => new Error("timeout"))) as {
        processInfo: { type: string; id: number }[];
      };
      return info.processInfo.find((p) => p.type === "browser")?.id;
    } finally {
      void session.detach().catch(() => undefined);
    }
  } catch {
    return undefined;
  }
}

/**
 * Kill a browser's process tree, including children whose parent already died (Windows keeps
 * their parent id). Only browser executables are touched. Best effort, bounded to 20 s.
 */
async function killBrowserProcesses(pid: number): Promise<void> {
  if (process.platform !== "win32") {
    // Playwright starts the browser in its own process group on Linux and macOS.
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Already gone.
    }
    return;
  }
  const script =
    `taskkill /PID ${pid} /T /F 2>$null | Out-Null; ` +
    `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | ` +
    `Where-Object { $_.Name -match '^(chrome|msedge|chrome-headless-shell|headless_shell)\.exe$' } | ` +
    `ForEach-Object { taskkill /PID $_.ProcessId /T /F 2>$null | Out-Null }`;
  await new Promise<void>((resolve) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 20_000, windowsHide: true }, () => resolve());
  });
}

/** Longest class name kept in a selector; longer ones are cut and end in "…". */
const MAX_CLASS_NAME = 60;

/**
 * Characters that are not seen: controls, format characters (zero width, bidi, the "tag" letters that
 * can spell a whole sentence) and the ones Unicode says to show nothing for (variation selectors,
 * fillers). A few format characters are drawn, such as the Arabic number sign, and stay.
 */
const UNSEEN_IN_TEXT = /(?![\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u{110bd}\u{110cd}])[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/**
 * Page text goes into findings that Claude reads. Remove what is not seen on the page (it can hide or
 * reorder text), so what Claude sees is what the page shows. The cleaned text is only shown: designs
 * are compared by their pixels.
 */
export function cleanPageText(text: string): string {
  return text.replace(/[\u2028\u2029]/g, " ").replace(UNSEEN_IN_TEXT, "").trim();
}

/** Cut very long class names in a selector (a page could use them to smuggle sentences). */
export function capClassNames(selector: string): string {
  return selector.replace(/\.([A-Za-z_][\w-]*)/g, (m, name: string) => (name.length > MAX_CLASS_NAME ? `.${name.slice(0, MAX_CLASS_NAME)}…` : m));
}

/** Browsers that run without Chromium's OS sandbox (it could not start, or it was turned off). */
const unsandboxed = new WeakSet<Browser>();

/** False when this browser runs without the OS sandbox. */
export function isSandboxed(browser: Browser): boolean {
  return !unsandboxed.has(browser);
}

/** DESIGN_INSPECTOR_NO_SANDBOX=1 skips the sandboxed attempt (containers that cannot run it). */
const sandboxOff = () => /^(1|true|yes)$/i.test(process.env.DESIGN_INSPECTOR_NO_SANDBOX ?? "");

export async function launchBrowser(choice: BrowserChoice = "auto", hooks: LaunchHooks = {}): Promise<Browser> {
  const errors: string[] = [];
  const launch = hooks.launch ?? ((o: LaunchOptions) => chromium.launch(o));
  const ms = hooks.timeoutMs ?? LAUNCH_TIMEOUT_MS;
  // Playwright launches Chromium with --no-sandbox unless asked. Ask for the sandbox first: a
  // renderer bug in a page then cannot reach the user's files. Some Linux setups (root, Docker,
  // Ubuntu's AppArmor rule) cannot start it; only then run without it, and say so.
  const modes = sandboxOff() ? [false] : [true, false];
  const missing = new Set<LaunchOptions>();
  for (const sandbox of modes) {
    for (const options of BROWSER_ORDER[choice]) {
      if (missing.has(options)) continue;
      try {
        const b = await guardClose(await launchWithin(launch, { ...options, args: [...(options.args ?? []), NO_DIRECT_UDP], chromiumSandbox: sandbox }, ms), hooks.closeTimeoutMs ?? CLOSE_TIMEOUT_MS);
        if (!sandbox) unsandboxed.add(b);
        return b;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const first = message.split("\n")[0];
        // Every browser needs a temporary folder: another browser or another mode would fail alike.
        const temp = /(ENOENT|ENOSPC|EACCES|EPERM|EROFS)[^\n]*mkdtemp/.exec(message)?.[1];
        if (temp) throw new Error(`The temporary folder ${tmpdir()} cannot be used (${temp}). Set TEMP or TMPDIR to a folder that exists and has free space.`);
        // A missing executable fails the same way with or without the sandbox: report it once.
        if (/Executable doesn't exist|not found|is not installed/i.test(first)) {
          missing.add(options);
          errors.push(`${options.channel ?? "chromium-headless-shell"}: ${first}`);
          continue;
        }
        errors.push(`${options.channel ?? "chromium-headless-shell"}${sandbox ? " (sandboxed)" : ""}: ${first}`);
      }
    }
  }
  const version = playwrightVersion();
  // An unpinned `npx playwright install` can resolve another Playwright version and
  // download a Chromium build this one does not look for.
  const install = version ? `npx playwright@${version} install chromium --no-shell` : "npx playwright install chromium --no-shell (run it in the design-inspector directory)";
  // The fix goes first; the raw launch errors are only for someone debugging.
  throw new Error(
    `No browser is available. Install Google Chrome or Microsoft Edge, or run: ${install}\n` +
      `Details (for debugging):\n  ${errors.join("\n  ")}`,
  );
}

/**
 * Capture a PNG screenshot under fixed conditions (pinned viewport, device
 * pixel ratio 1 unless asked, light colour scheme, reduced motion, fonts loaded) plus a
 * DOM snapshot with computed styles.
 */
export async function capturePage(options: CaptureOptions): Promise<CaptureResult> {
  try {
    return await captureOnce(options);
  } catch (err) {
    // Nothing of the page was asked for yet, so it is safe to begin again, with a new browser.
    if (!(err instanceof NoPageError)) throw err;
    return captureOnce(options);
  }
}

async function captureOnce(options: CaptureOptions): Promise<CaptureResult> {
  const url = assertSupportedUrl(options.url);
  assertFileUrlIsFile(url);
  // Nobody waits for the answer of a cancelled capture, so no browser is started for it.
  if (options.signal?.aborted) throw new CancelledError();
  const choice = options.browser ?? "auto";
  const lease = options.reuseBrowser ? await acquireShared(choice) : undefined;
  const browser = lease ? lease.browser : await launchBrowser(choice);
  const holder: Holder = {};
  const timeout = options.timeoutMs ?? 30_000;
  const deadline = captureDeadlineMs(timeout, options.waitMs ?? 0) + (options.sessionMs ?? 0);
  let stuck = false;
  // The page stopped answering long before the deadline, so the deadline is not what is told.
  let silent = false;
  const unfinished = (why: string) => new Error(`The capture of ${redactUrl(url.href)} did not finish within ${silent ? "a reasonable time" : `${deadline} ms`}: ${why}`);
  const unresponsive = () => {
    stuck = true;
    return unfinished("the browser stopped responding. Try again; if it keeps happening, close other browser windows or pass another browser (--browser chrome or msedge).");
  };
  try {
    // It may have been cancelled while the browser started.
    if (options.signal?.aborted) throw new CancelledError();
    const work = whileAnswering(captureIn(browser, url, options, holder), () => holder.page, () => {
      silent = true;
      return unresponsive();
    });
    return await untilCancelled(withDeadline(work, deadline, unresponsive), options.signal);
  } catch (err) {
    if (err instanceof NoPageError) stuck = true;
    // A renderer that dies under a busy or greedy script is the page's doing too.
    if (!stuck && err instanceof Error && /Target crashed|Page crashed/.test(err.message) && (await answers(browser))) {
      throw new Error(
        `The page crashed while it was captured: ${redactUrl(url.href)}. Most likely a script on it is busy in an endless loop or uses too much memory. ` +
          "The browser still answers, so another browser would not help.",
      );
    }
    // The browser itself is gone: the library's own words about a closed target say nothing to a user.
    if (!stuck && err instanceof Error && /has been closed|Target closed|Browser closed/i.test(err.message) && !(await answers(browser))) {
      throw new Error(`The browser closed while the page was captured: ${redactUrl(url.href)}. It crashed or something else closed it. Run it again: a new browser is started.`, { cause: err });
    }
    // A browser that still opens a page is not the one that stopped: the page did.
    if (!stuck || err instanceof NoPageError || !holder.context || !(await answers(browser))) throw err;
    throw unfinished(
      "the page stopped answering. A script on it may be busy in an endless loop, or this computer is very busy. " +
        "The browser still answers, so another browser would not help.",
    );
  } finally {
    // A request that is under way when a page closes is let through, so the page is emptied while requests are still refused.
    if (options.refuseWrites) for (const p of holder.context?.pages() ?? []) await p.goto("about:blank", { timeout: 2_000 }).catch(() => undefined);
    if (holder.context) await closeWithin(holder.context.close(), CLOSE_TIMEOUT_MS);
    // A browser that stopped responding is not given back to the shared pool. Closing one with a busy
    // page can take half a minute, and what there is to tell is already known: it is not waited for.
    if (lease && !stuck) lease.release();
    else {
      const closing = lease ? lease.discard() : closeWithin(browser.close(), BROWSER_CLOSE_BOUND_MS);
      if (!stuck) await closing;
    }
  }
}

/** How often a loaded page is asked whether it still answers, and how long one answer may take. */
export const PING_EVERY_MS = 5_000;
export const PING_LIMIT_MS = 30_000;

/**
 * Settle with `work`, unless the page stops answering first: then reject with `onSilent()`. A script
 * in an endless loop holds up every evaluation, and only the whole deadline would end that, minutes
 * later. The limit for one answer is generous, because a busy computer is slow without being stuck.
 * A question that fails was answered: the page is closed, or on its way to another document.
 */
export async function whileAnswering<T>(
  work: Promise<T>,
  page: () => Pick<Page, "evaluate"> | undefined,
  onSilent: () => Error,
  everyMs = PING_EVERY_MS,
  limitMs = PING_LIMIT_MS,
): Promise<T> {
  let next: NodeJS.Timeout | undefined;
  let late: NodeJS.Timeout | undefined;
  let done = false;
  const silent = new Promise<never>((_, reject) => {
    const ask = async () => {
      const asked = page();
      if (asked) {
        const answered = await Promise.race([
          asked.evaluate("0").then(
            () => true,
            () => true,
          ),
          new Promise<boolean>((r) => (late = setTimeout(() => r(false), limitMs).unref())),
        ]);
        clearTimeout(late);
        if (!answered && !done) return reject(onSilent());
      }
      if (!done) next = setTimeout(() => void ask(), everyMs).unref();
    };
    next = setTimeout(() => void ask(), everyMs).unref();
  });
  work.catch(() => undefined);
  try {
    return await Promise.race([work, silent]);
  } finally {
    done = true;
    clearTimeout(next);
    clearTimeout(late);
  }
}

/**
 * Settle with `work`, or reject with a CancelledError as soon as `signal` aborts. `work` is left to
 * fail on the page that the caller then closes.
 */
export async function untilCancelled<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  let stop = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    stop = () => reject(new CancelledError());
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
  work.catch(() => undefined);
  try {
    return await Promise.race([work, cancelled]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** How long to wait for each new page before another one is asked for as well. */
const OPEN_WAITS_MS: readonly number[] = [5_000, 10_000, 15_000];
let openWaitsMs = OPEN_WAITS_MS;

/** Test-only: shorter waits for a new page. undefined restores the default. */
export function setOpenWaitsForTest(waits: readonly number[] | undefined): void {
  openWaitsMs = waits ?? OPEN_WAITS_MS;
}

/** The browser runs, but no page opened in it. Nothing was asked of the page to look at. */
class NoPageError extends Error {}

/**
 * A new page of `context`. On a very busy computer the process of a new page sometimes dies while it
 * starts, and newPage() then never settles. So another page is asked for as well, and the first one
 * that opens is taken.
 */
export async function openPage(context: Pick<BrowserContext, "newPage">, waits: readonly number[] = openWaitsMs): Promise<Page> {
  const asked: Promise<Page>[] = [];
  for (const ms of waits) {
    asked.push(context.newPage());
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), ms)));
    const page = await Promise.race([...asked, late]).finally(() => clearTimeout(timer));
    if (!page) continue;
    for (const other of asked) void other.then((p) => (p === page ? undefined : p.close())).catch(() => undefined);
    return page;
  }
  for (const other of asked) other.catch(() => undefined);
  const waited = Math.round(waits.reduce((a, b) => a + b, 0) / 1000);
  throw new NoPageError(`The browser is running, but it could not open a page within ${waited} s. Your page was not reached. This happens when the computer is very busy: close other programs, or try again.`);
}

async function answers(browser: Browser): Promise<boolean> {
  const probe = browser.newContext().then((c) => c.newPage().then(() => c.close())).then(() => true, () => false);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((r) => (timer = setTimeout(() => r(false), 5_000)));
  return Promise.race([probe, late]).finally(() => clearTimeout(timer));
}

/** Longest wait for a context or browser to close. A close that hangs is abandoned. */
export const CLOSE_TIMEOUT_MS = 15_000;

/**
 * Outer bound on a guarded browser.close(): the close timeout, the process kill (at most 20 s) and
 * the wait after it. Only reached if the kill itself hangs.
 */
const BROWSER_CLOSE_BOUND_MS = CLOSE_TIMEOUT_MS + 30_000;

/**
 * The longest one capture may take once the browser is running: the navigation timeout, two
 * bounded network-idle waits, the bounded lazy-image wait, the caller's settle time, and a minute
 * for the font wait, the scroll of a full-page capture, the screenshot and the DOM snapshot (and
 * for starting again when the page opened another document). Page evaluations have no timeout of their own, so a
 * renderer that stops responding would otherwise block the caller forever.
 */
export function captureDeadlineMs(timeoutMs: number, waitMs: number): number {
  return deadlineOverrideMs ?? timeoutMs + 2 * NETWORK_IDLE_CAP_MS + 10_000 + waitMs + 60_000;
}

let deadlineOverrideMs: number | undefined;

/** Test-only: a short capture deadline, so a test can make a capture hang and see it fail. undefined restores the default. */
export function setCaptureDeadlineForTest(ms: number | undefined): void {
  deadlineOverrideMs = ms;
}

/**
 * Settle with `work`, or reject with `onTimeout()` after `ms`. The timer does not keep the
 * process alive. `work` keeps running after a timeout; its later result or error is ignored.
 */
export async function withDeadline<T>(work: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
    timer.unref?.();
  });
  work.catch(() => undefined);
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** Wait for a close, but at most `ms`; errors and hangs are ignored. */
export async function closeWithin(closing: Promise<unknown>, ms: number): Promise<void> {
  await withDeadline(closing, ms, () => new Error("close timed out")).catch(() => undefined);
}

/**
 * Nothing awaits a route handler: an error thrown in one would be an unhandled rejection, which ends
 * the Node process and with it the MCP server. Fail the request instead.
 */
const safeRoute = (handler: (route: Route) => Promise<unknown>) => (route: Route) =>
  handler(route).catch(() => route.abort("failed").catch(() => undefined));

/** The frame a request belongs to. Undefined for the first request of a popup, which has none yet. */
function frameOf(req: Request): Frame | undefined {
  try {
    return req.frame();
  } catch {
    return undefined;
  }
}

/** The request for the next hop of a redirect, changed the way a browser changes it. */
function nextHopRequest(sent: SentRequest, status: number, from: URL, to: URL): SentRequest {
  const toGet = (status === 303 && sent.method !== "HEAD") || ((status === 301 || status === 302) && sent.method === "POST");
  const drop = new Set(["host", "content-length"]);
  if (toGet) for (const h of ["content-type", "content-encoding", "content-language", "content-location"]) drop.add(h);
  // Credentials were meant for the first origin only.
  if (from.origin !== to.origin) for (const h of ["authorization", "proxy-authorization", "cookie"]) drop.add(h);
  return {
    method: toGet ? "GET" : sent.method,
    headers: Object.fromEntries(Object.entries(sent.headers).filter(([k]) => !k.startsWith(":") && !drop.has(k.toLowerCase()))),
    body: toGet ? undefined : sent.body,
  };
}

/** The cookies of a Set-Cookie header (one per line), for the host that sent it. One for another host is left out. */
export function cookiesOf(header: string, from: URL): Parameters<BrowserContext["addCookies"]>[0] {
  return header.split("\n").flatMap((line) => {
    const [pair, ...rest] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq < 1) return [];
    const attr = new Map(rest.map((a): [string, string] => { const i = a.indexOf("="); return i < 0 ? [a.trim().toLowerCase(), ""] : [a.slice(0, i).trim().toLowerCase(), a.slice(i + 1).trim()]; }));
    const host = from.hostname;
    const asked = (attr.get("domain") ?? "").replace(/^\./, "").toLowerCase();
    if (asked && asked !== host && (isIP(host) || !asked.includes(".") || !host.endsWith(`.${asked}`))) return [];
    const secure = attr.has("secure");
    if (secure && from.protocol !== "https:" && !isLoopbackHost(host)) return [];
    const age = attr.has("max-age") ? Number(attr.get("max-age")) : NaN;
    const until = Number.isFinite(age) ? Date.now() / 1000 + age : Date.parse(attr.get("expires") ?? "") / 1000;
    const path = attr.get("path");
    const sameSite = ({ strict: "Strict", lax: "Lax", none: "None" } as const)[(attr.get("samesite") ?? "").toLowerCase()];
    return [{
      name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), domain: asked && asked !== host ? `.${asked}` : host,
      path: path?.startsWith("/") ? path : from.pathname.replace(/\/[^/]*$/, "") || "/",
      httpOnly: attr.has("httponly"), secure, ...(Number.isFinite(until) ? { expires: Math.max(1, Math.floor(until)) } : {}), ...(sameSite ? { sameSite } : {}),
    }];
  });
}

/** An HTML page that opens `target` in its place. It keeps the #fragment when the target has none, as a redirect does. */
const openInstead = (target: URL) =>
  `<!doctype html><script>location.replace(${JSON.stringify(target.href).replace(/</g, "\\u003c")}${target.hash ? "" : " + location.hash"})</script>`;

/**
 * The page asked for this file with an integrity hash, so only the unchanged body is accepted. A browser
 * asks for files ahead of the parser, before their element exists: then the page's source tells.
 */
async function hasIntegrity(req: Request, source = ""): Promise<boolean> {
  for (const [tag] of source.matchAll(/<(?:link|script)\b[^>]*\bintegrity\b[^>]*>/gi)) {
    const at = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const written = (at?.[1] ?? at?.[2] ?? at?.[3])?.replace(/&amp;/g, "&");
    if (written && URL.canParse(written, req.frame().url()) && new URL(written, req.frame().url()).href === req.url()) return true;
  }
  return (await req.frame().evaluate(`[...document.querySelectorAll("[integrity]")].some((e) => (e.href || e.src) === ${JSON.stringify(req.url())})`)) as boolean;
}

/**
 * A redirected file is handed to the page at the address it was asked for, so relative addresses
 * inside it would resolve against the wrong folder. For a stylesheet, a module script and a frame
 * this returns a small body that makes the browser ask for the final address itself (a request that
 * is routed and checked again). Undefined when the real body can be used as it is, or must be.
 */
async function redirectStub(req: Request, response: Hop, final: URL, source?: string): Promise<{ type: string; body: string } | undefined> {
  const to = JSON.stringify(final.href);
  if (req.isNavigationRequest()) {
    if (!/html/i.test(response.headers["content-type"] ?? "")) return undefined;
    // A sandboxed frame without scripts (or a frame inside one) could not follow the stub.
    for (let frame = req.frame(); frame.parentFrame(); frame = frame.parentFrame()!) {
      const sandbox = await (await frame.frameElement()).getAttribute("sandbox");
      if (sandbox !== null && !/(^|\s)allow-scripts(\s|$)/i.test(sandbox)) return undefined;
    }
    return { type: "text/html; charset=utf-8", body: openInstead(final) };
  }
  const text = async () => (await response.body()).toString("utf8");
  if (req.resourceType() === "stylesheet") {
    if (!/@import|url\((?!\s*["']?(?:data:|https?:|#))/i.test(await text()) || (await hasIntegrity(req, source))) return undefined;
    return { type: "text/css; charset=utf-8", body: `@import url(${to});` };
  }
  if (req.resourceType() === "script") {
    const js = await text();
    try {
      // Parsed only, never run. A script that parses as a classic one must be passed on unchanged.
      new Script(js);
      return undefined;
    } catch {
      if (!/\b(import|export)\b/.test(js) || (await hasIntegrity(req, source))) return undefined;
    }
    return { type: "text/javascript; charset=utf-8", body: `import * as m from ${to}; export * from ${to}; export default m.default;` };
  }
  return undefined;
}

/** Response headers that describe the real body, not the stub sent in its place. */
const NOT_FOR_STUB = /^(content-(length|encoding|type|security-policy.*)|transfer-encoding|location)$/;

/** True for the warnings that say the captured page may not be the one asked for: a redirect, an error status. */
export const saysOtherPage = (warning: string): boolean => /^(The page redirected from |The server answered \d)/.test(warning);

/** Without the slashes at its end. A pattern would take minutes on a page that gives itself an endless address. */
function noSlashes(s: string): string {
  let end = s.length;
  while (s[end - 1] === "/") end--;
  return s.slice(0, end);
}

/** A part of a route that carries a value, or is long and mixed as only a key is: the access token of a sign-in. */
const holdsValue = (part: string): boolean => /[=:]|%3[ad]/i.test(part) || part.length > 40 || (part.length >= 16 && /\d/.test(part) && /[a-z]/i.test(part));

/** A warning when the capture ended on another page than the one asked for (host or path; not a trailing slash). */
export function redirectWarning(asked: URL, landed: string): string | undefined {
  if (landed.startsWith("chrome-error:")) return "The page opened another address by itself and that address did not load, so the browser's error page was captured.";
  if (/^(?:about|blob|data):/.test(landed)) return `The page replaced itself with ${landed.split(":", 1)[0]}: content that has no address, so the findings are about that. Pass a URL that opens the intended page directly.`;
  const web = /^https?:/.test(asked.protocol) && /^https?:/.test(landed);
  if (!web && !(asked.protocol === "file:" && landed.startsWith("file:"))) return undefined;
  const to = new URL(landed);
  const page = (u: URL) => u.host + noSlashes(u.pathname);
  // The route of a hash-routed app is a page of its own. Its own query is left out: it can hold a token.
  const route = (u: URL) => (u.hash.startsWith("#/") ? noSlashes(u.hash.replace(/[?&].*$/, "")) : "");
  // "#/" is the first route: an app may drop it and still show the same page.
  if (page(to) === page(asked) && (!route(asked) || route(to) === route(asked) || (route(asked) === "#" && !route(to)))) return undefined;
  const shown = (u: URL) => (web ? redactUrl(u.href) : shownResource(u.href, asked)) + route(u).slice(0, 2_000).split("/").slice(0, 8).map((part) => (holdsValue(part) ? "…" : part)).join("/");
  return (
    `The page redirected from ${shown(asked)} to ${shown(to)}, so the findings are about that page. ` +
    "If it is not the page you meant (for example a login page), do not fix them: pass a URL that opens the intended page directly."
  );
}

/**
 * True once no request ran for 100 ms, false when that did not happen within `cap`. Playwright
 * reports network idle once per document, so requests started later have to be counted here.
 */
async function requestsSettled(page: Page, running: Set<Request>, cap: number): Promise<boolean> {
  const end = Date.now() + cap;
  for (let quiet = 0; quiet < 100; ) {
    if (Date.now() > end) return false;
    await page.waitForTimeout(25);
    quiet = running.size ? 0 : quiet + 25;
  }
  return true;
}

/** What a capture has open, for whoever watches it from outside. */
interface Holder {
  context?: BrowserContext;
  /** Set once it has loaded: from then on it has to keep answering. */
  page?: Page;
}

async function captureIn(browser: Browser, url: URL, options: CaptureOptions, holder: Holder): Promise<CaptureResult> {
  const warnings: string[] = [];
  const scale = options.deviceScaleFactor ?? 1;
  assertScaledFits(options.width, options.height, scale);
  const direct = [...(options.directHosts ?? []), ...(/^https?:$/.test(url.protocol) && !LOCAL_HOSTS.includes(url.hostname) && isPlainHost(url.hostname) && (options.allowHttpRequest?.(url, true) ?? true) ? [url.hostname] : [])];
  const context = await browser.newContext({
    viewport: { width: options.width, height: options.height },
    deviceScaleFactor: scale,
    reducedMotion: "reduce",
    colorScheme: options.colorScheme ?? "light",
    ignoreHTTPSErrors: options.ignoreHTTPSErrors ?? false,
    // A capture never needs these: a download could write to disk, a service worker could
    // outlive the page and answer later requests.
    acceptDownloads: false,
    serviceWorkers: "block",
    // "<-loopback>" drops Chromium's own exceptions, which include the link-local addresses.
    // The page's own host was allowed under the name it was given: "localhost." and 127.0.0.2 are this computer too.
    ...(options.directHosts && options.allowHttpRequest ? { proxy: { server: NOWHERE, bypass: ["<-loopback>", ...direct].join(",") } } : {}),
  });
  // Set at once, so capturePage closes it even when the deadline fires later.
  holder.context = context;
  // Cancelled while the context was made: nobody else would close it.
  if (options.signal?.aborted) {
    await context.close();
    throw new CancelledError();
  }
  const blockedFiles: string[] = [];
  const blockedHosts: string[] = [];
  /** Hosts refused only because certificate checks are off, which keeps the other hosts out. */
  const uncheckedHosts: string[] = [];
  /** Event streams that have not ended: the guarded fetch hands over an answer only when it is whole. */
  const streams = new Set<Request>();
  /** Why a guarded navigation request failed, by URL: used for a plainer error message. */
  const guardedFailures = new Map<string, string>();
  const mainRedirect: MainRedirect = {};
  const timeout = options.timeoutMs ?? 30_000;
  // A web font request that never answers holds the load event and document.fonts.ready (and
  // so Playwright's screenshot). Font requests get their own short timeout and then fail, so the
  // fallback font is used; nothing else on the page is cancelled.
  const fontWait = Math.min(FONT_WAIT_CAP_MS, timeout);
  const slowFonts = new Set<string>();
  const fetchOptions = (req: Request) => ({ timeout: req.resourceType() === "font" ? fontWait : timeout });
  const noteSlowFont = (req: Request, message: string) => {
    if (req.resourceType() === "font" && /timed? ?out|Timeout/i.test(message)) slowFonts.add(req.url());
  };
  if (!options.allowHttpRequest) {
    await context.route(
      (u) => u.protocol === "http:" || u.protocol === "https:",
      async (route) => {
        const req = route.request();
        if (req.resourceType() !== "font") return route.fallback();
        try {
          return await route.fulfill({ response: await route.fetch(fetchOptions(req)) });
        } catch (err) {
          const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
          noteSlowFont(req, message);
          return route.abort(abortCodeFor(message)).catch(() => undefined);
        }
      },
    );
  }
  if (options.allowFileUrl) {
    const allow = options.allowFileUrl;
    await context.route(
      (u) => u.protocol === "file:",
      (route) => {
        const href = route.request().url();
        if (allow(href)) return route.continue();
        blockedFiles.push(shownResource(href, url));
        return route.abort("accessdenied");
      },
    );
  }
  if (options.allowHttpRequest) {
    await context.addInitScript(NO_SPECULATION_SCRIPT);
    await context.addInitScript(NO_PEER_SCRIPT);
    if (options.refuseWrites) await context.addInitScript(NO_LATE_WRITES_SCRIPT);
    const allow = options.allowHttpRequest;
    // With ignoreHTTPSErrors the whole context skips certificate checks; keep that to loopback
    // hosts, so a public CDN's content cannot be swapped by someone on the network.
    const certOk = (u: URL) => !options.ignoreHTTPSErrors || u.protocol !== "https:" || isLoopbackHost(u.hostname);
    // Where a host name leads is asked once per host: a page loads many files from one host.
    const resolved = new Map<string, Promise<boolean>>();
    const leadsToRefused = (u: URL): Promise<boolean> => {
      const check = options.refuseResolvedHost;
      if (!check) return Promise.resolve(false);
      let answer = resolved.get(u.hostname);
      if (!answer) {
        // A check that fails says nothing: the request then goes on as before the check existed.
        answer = check(u.hostname).catch(() => false);
        resolved.set(u.hostname, answer);
      }
      return answer;
    };
    /** Final addresses the browser was sent to by a redirectStub; not stubbed again, so it cannot loop. */
    const stubTargets = new Set<string>();
    /** The source of the document in each frame, for hasIntegrity. */
    const sources = new WeakMap<Frame, string>();
    await context.route(
      (u) => u.protocol === "http:" || u.protocol === "https:",
      safeRoute(async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        const navigation = req.isNavigationRequest();
        if (options.refuseWrites && !/^(GET|HEAD|OPTIONS)$/.test(req.method())) {
          options.refuseWrites(req.method());
          return route.abort("accessdenied");
        }
        if (allow(u, navigation) && !certOk(u)) {
          uncheckedHosts.push(u.host);
          return route.abort("accessdenied");
        }
        if (!allow(u, navigation) || (!navigation && (await leadsToRefused(u)))) {
          blockedHosts.push(u.host);
          return route.abort("accessdenied");
        }
        // Playwright never routes the target of a redirect (it continues it inside the browser),
        // so a 3xx must never reach the browser: an allowed host could chain 302s to anywhere.
        // Redirects are followed here one hop at a time, each Location checked first. A top-level
        // page redirect is aborted and opened again by navigate() at the checked target, as a new
        // navigation that is routed again (so relative links resolve against the right address).
        // When the page started that navigation itself, nothing waits for it: the browser gets a
        // small page that opens the checked target.
        const frame = navigation ? frameOf(req) : undefined;
        // A capture never needs a popup: do not load it.
        if (navigation && frame?.page() !== page) return route.abort("aborted");
        const mainFrame = navigation && frame === page.mainFrame();
        const fromNavigate = mainFrame && mainRedirect.opening === u.href;
        if (mainFrame) mainRedirect.opening = undefined;
        // A resource fetched with the address check inside the connection (options.pinnedFetch), or
        // by Playwright for hosts that are not pinned (loopback, listed, address literals).
        const pinned = navigation ? undefined : options.pinnedFetch;
        let sent: SentRequest | undefined;
        let newCookies = false;
        const sentNow = async () => (sent ??= { method: req.method(), headers: await req.allHeaders(), body: req.postDataBuffer() ?? undefined });
        const fetchHop = async (target: URL, first: boolean): Promise<Hop> => {
          const byAddress = options.directHosts && isIP(target.hostname.replace(/^\[|\]$/g, "")) && !direct.includes(target.hostname) ? literalFetch : undefined;
          const fetcher = byAddress ?? (LOCAL_NAME.test(target.hostname) ? localFetch : pinned);
          const viaPin = fetcher
            ? await fetcher(target, {
                ...(await sentNow()),
                timeoutMs: req.resourceType() === "font" ? fontWait : timeout,
                anyCertificate: options.ignoreHTTPSErrors === true && isLoopbackHost(target.hostname),
              })
            : null;
          // A redirect is not handed to the browser, so its cookies have to be.
          if (viaPin && viaPin.status >= 300 && viaPin.status < 400 && viaPin.headers["set-cookie"]) {
            const cookies = cookiesOf(viaPin.headers["set-cookie"], target);
            // One at a time, as a browser does: one that is refused does not take the others with it.
            for (const c of cookies) await context.addCookies([c]).catch(() => undefined);
            newCookies = true;
          }
          if (viaPin) return { status: viaPin.status, headers: viaPin.headers, body: async () => viaPin.body, fulfill: () => route.fulfill({ status: viaPin.status, headers: withoutSpeculation(viaPin.headers), body: viaPin.body }) };
          // route.fetch always sends the original body, so a later hop goes through the context.
          let r;
          if (first) r = await route.fetch({ maxRedirects: 0, ...fetchOptions(req) });
          else {
            const { method, headers, body } = await sentNow();
            r = await context.request.fetch(target.href, { method, headers, data: body, maxRedirects: 0, ...fetchOptions(req) });
          }
          // Playwright keeps the cookies of this answer, but the next hop is sent with the headers it is given.
          if (r.status() >= 300 && r.status() < 400 && r.headers()["set-cookie"]) newCookies = true;
          return { status: r.status(), headers: r.headers(), body: () => r.body(), fulfill: () => route.fulfill({ response: r, headers: withoutSpeculation(r.headers()) }) };
        };
        // The stream of a build tool only says when to load the page again.
        if (req.resourceType() === "eventsource" && !/hmr|hot-?(update|reload)|live-?reload|\/esbuild$/i.test(u.pathname)) streams.add(req);
        let current = u;
        let response: Hop;
        try {
          response = await fetchHop(u, true);
          for (let hop = 0; ; hop++) {
            const status = response.status;
            const location = status >= 300 && status < 400 ? response.headers["location"] : undefined;
            if (!location) break;
            let next: URL | undefined;
            try {
              next = new URL(location, current);
            } catch {
              next = undefined;
            }
            if (
              !next || (next.protocol !== "http:" && next.protocol !== "https:") || !allow(next, navigation) || !certOk(next) || hop >= MAX_REDIRECTS ||
              (!navigation && (await leadsToRefused(next)))
            ) {
              blockedHosts.push(next?.host || "a redirect target");
              streams.delete(req);
              return route.abort("accessdenied");
            }
            if (fromNavigate) {
              mainRedirect.next = next;
              return route.abort("aborted");
            }
            if (mainFrame) {
              mainRedirect.selfHops = (mainRedirect.selfHops ?? 0) + 1;
              if (mainRedirect.selfHops > MAX_REDIRECTS) return route.abort("failed");
              return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: openInstead(next) });
            }
            sent = nextHopRequest(await sentNow(), status, current, next);
            if (newCookies && current.origin === next.origin) {
              const cookie = (await context.cookies(next.href)).map((c) => `${c.name}=${c.value}`).join("; ");
              sent.headers = { ...Object.fromEntries(Object.entries(sent.headers).filter(([k]) => k.toLowerCase() !== "cookie")), ...(cookie ? { cookie } : {}) };
            }
            newCookies = false;
            current = next;
            response = await fetchHop(next, false);
          }
        } catch (err) {
          if (err instanceof PinnedRefusal) {
            streams.delete(req);
            blockedHosts.push(err.host);
            return route.abort("accessdenied").catch(() => undefined);
          }
          // Never hand the request back to the browser (route.continue): it would repeat it
          // unguarded and follow any redirect in the answer unchecked. Fail it with the network
          // error that matches, so the usual plain message still comes back.
          const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
          if (navigation) guardedFailures.set(u.href, message);
          // A stream that could not be read did end. One that ran out of time, or grew too large, did not.
          if (!/timed? ?out|Timeout|larger than/i.test(message)) streams.delete(req);
          noteSlowFont(req, message);
          return route.abort(abortCodeFor(message)).catch(() => undefined);
        }
        const redirected = current !== u && response.status === 200 && (sent?.method ?? "GET") === "GET" && !stubTargets.has(u.href);
        const stub = redirected ? await withDeadline(redirectStub(req, response, current, frameOf(req) && sources.get(frameOf(req)!)), 5_000, () => new Error("timeout")).catch(() => undefined) : undefined;
        if (!stub) {
          if (frame && /html/i.test(response.headers["content-type"] ?? "")) sources.set(frame, await response.body().then((b) => b.toString("utf8"), () => ""));
          await response.fulfill();
          streams.delete(req);
          return;
        }
        stubTargets.add(current.href);
        const kept = navigation ? [] : Object.entries(response.headers).filter(([k]) => !NOT_FOR_STUB.test(k));
        return route.fulfill({ status: 200, headers: { ...Object.fromEntries(kept), "content-type": stub.type }, body: stub.body });
      }),
    );
    // WebSockets bypass context.route; apply the same host rule to them. Only refused sockets are
    // routed (and closed): allowed ones are left alone, because Playwright's connectToServer()
    // does not connect while the http(s) route above fulfils requests itself.
    const wsRefused = (u: URL) => {
      let target: URL;
      try {
        target = new URL(u.href.replace(/^ws/i, "http"));
      } catch {
        return true;
      }
      const wsAllow = options.allowWebSocket ?? ((t: URL) => allow(t, false));
      return !wsAllow(target) || !certOk(target);
    };
    await context.routeWebSocket(wsRefused, (ws) => {
      let host = "a WebSocket";
      try {
        host = new URL(ws.url()).host;
      } catch {
        // keep the generic name
      }
      blockedHosts.push(host);
      return ws.close({ code: 1008, reason: "blocked by design-inspector" });
    });
  }
  const page = await openPage(context);
  // Script errors and missing resources change how a page looks; say so instead of letting
  // their effect read as a design difference. Messages and URLs come from the page: quoted only.
  const pageErrors: string[] = [];
  const failedResources: string[] = [];
  const lost: LostRequest[] = [];
  // A script error often quotes a URL or a local path: shown like a failed file, never whole.
  /** What was refused by NO_PEER_SCRIPT, by name. */
  const peers: string[] = [];
  page.on("pageerror", (err) => {
    // Not a mistake of the page: it is told in a warning of its own.
    const blocked = options.allowHttpRequest ? PEER_ERROR.exec(err.message)?.[1] : undefined;
    if (blocked) peers.push(blocked);
    else pageErrors.push(shownMessage(err.message.split("\n")[0], url));
  });
  page.on("response", (res) => {
    if (res.status() < 400 || res.request().isNavigationRequest()) return;
    failedResources.push(`${shownResource(res.url(), url)} (${res.status()})`);
    lost.push({ url: res.request().url(), type: res.request().resourceType() });
  });
  page.on("requestfailed", (req) => {
    const why = req.failure()?.errorText ?? "";
    if (!req.isNavigationRequest() && !/ERR_ABORTED/.test(why)) lost.push({ url: req.url(), type: req.resourceType() });
    // Blocked by the MCP policy, or a slow font (both reported separately), or stopped by the backstop.
    if (/ERR_ACCESS_DENIED|ERR_ABORTED/.test(why) || req.isNavigationRequest() || slowFonts.has(req.url())) return;
    failedResources.push(`${shownResource(req.url(), url)} (${why || "failed"})`);
  });
  // Requests in progress. An event stream never ends, so it does not count.
  const running = new Set<Request>();
  page.on("requestfinished", (req) => void running.delete(req));
  page.on("requestfailed", (req) => {
    running.delete(req);
    if (req.isNavigationRequest() && frameOf(req) === page.mainFrame()) failed = true;
  });
  // A page can open another document by itself (a login or locale redirect by script, a meta
  // refresh), at any moment. The errors of the old document do not count for the new one.
  let documents = 0;
  let opening = false;
  // A navigation that became a download, or was stopped, leaves the document as it is.
  let failed = false;
  page.on("request", (req) => {
    if (req.resourceType() !== "eventsource") running.add(req);
    if (req.isNavigationRequest() && frameOf(req) === page.mainFrame()) {
      opening = true;
      failed = false;
    }
  });
  page.on("framenavigated", (frame) => {
    // Without a request it is the same document (a #fragment, history.pushState).
    if (!opening || frame !== page.mainFrame()) return;
    opening = false;
    if (failed && !frame.url().startsWith("chrome-error:")) return;
    documents++;
    pageErrors.length = 0;
    peers.length = 0;
    failedResources.length = 0;
    lost.length = 0;
  });
  const waitUntil: WaitUntil = options.waitUntil ?? (url.protocol === "file:" ? "load" : "networkidle");
  await navigate(page, url, waitUntil, timeout, warnings, guardedFailures, mainRedirect);
  holder.page = page;
  const opened = [...warnings];
  let captured: CaptureResult;
  for (let attempt = 1; ; attempt++) {
    warnings.splice(0, warnings.length, ...opened);
    const idle = await settleNetwork(page, waitUntil, timeout, warnings);
    const before = documents;
    const replaced = () => documents !== before;
    try {
      const result = await captureLoaded(browser, page, url, options, {
        warnings, blockedFiles, blockedHosts, pageErrors, peers, failedResources, slowFonts, running, waitUntil, timeout, fontWait, idle, replaced,
      });
      if (!replaced()) {
        captured = result;
        break;
      }
      if (attempt === MAX_ATTEMPTS) {
        warnings.unshift("The page keeps opening new documents by itself (a reload or a redirect), so the screenshot and the elements may not match. Pass a URL that stays on one page.");
        captured = result;
        break;
      }
    } catch (err) {
      if (!replaced() && !(err instanceof Error && /Execution context was destroyed/.test(err.message))) throw err;
      if (attempt === MAX_ATTEMPTS) {
        throw new Error(`${redactUrl(url.href)} keeps opening new documents by itself (a reload or a redirect), so it could not be captured. Pass a URL that stays on one page.`, { cause: err });
      }
      // The old document is gone before the new one is there. On a slow computer all attempts would fall in between.
      for (const until = Date.now() + Math.min(timeout, 10_000); !replaced() && !failed && Date.now() < until; ) await new Promise((r) => setTimeout(r, 25));
    }
  }
  if (streams.size) captured.warnings.push("The page reads an event stream (EventSource) that did not end. From Claude Code its messages do not reach the page, so what they fill in is missing here. That is not a mistake of the page.");
  if (uncheckedHosts.length) {
    captured.warnings.push(`Blocked ${uncheckedHosts.length} request${uncheckedHosts.length > 1 ? "s" : ""} to ${[...new Set(uncheckedHosts)].slice(0, 3).join(", ")}: with ignoreHTTPSErrors, https files load from this computer only. Those parts are missing in the screenshot. Leave ignoreHTTPSErrors out unless the page needs it.`);
  }
  options.onLost?.([...lost]);
  // Once, and outside the retry: work on the page can click, and a click must never be repeated.
  if (options.session) {
    const at = documents;
    await options.session(sessionOn(page, running, () => documents !== at));
    if (options.refuseWrites && (await page.evaluate("!!window[Symbol.for('design-inspector.shared-worker')]").catch(() => false))) {
      captured.warnings.push("The page wanted to start a shared worker. It was not started, because what it sends cannot be refused. What depends on it may be missing here.");
    }
  }
  return captured;
}

/** The page of a session opened another document, so what is on it now is not what was asked about. */
export class PageLeftError extends Error {}

/** What captureIn collected, for the steps after the page has loaded. */
interface LoadedState {
  warnings: string[];
  blockedFiles: string[];
  blockedHosts: string[];
  pageErrors: string[];
  peers: string[];
  failedResources: string[];
  slowFonts: Set<string>;
  running: Set<Request>;
  waitUntil: WaitUntil;
  timeout: number;
  fontWait: number;
  /** The network went idle after load. */
  idle: boolean;
  /** True once the page opened another document since the steps began. */
  replaced: () => boolean;
}

/** The steps after load: settle the page, then take the screenshot and the DOM snapshot. */
async function captureLoaded(browser: Browser, page: Page, url: URL, options: CaptureOptions, state: LoadedState): Promise<CaptureResult> {
  const { warnings, blockedFiles, blockedHosts, pageErrors, peers, failedResources, slowFonts, running, waitUntil, timeout, fontWait, idle, replaced } = state;
  // A document with no <body> (an SVG or XML file) has no HTML layout to analyse. Stop with a
  // clear message instead of a TypeError from the DOM snapshot. A screenshot alone still works.
  if (options.dom !== false && !(await page.evaluate("!!document.body && document.body.tagName === 'BODY'"))) {
    throw new InputError(
      `${redactUrl(url.href)} is not an HTML page (it has no <body>, so it may be an SVG or XML file), and design-inspector can only check HTML pages. ` +
        "Open it from a small HTML page, for example <img src=\"file.svg\">, and pass that page instead.",
    );
  }
  // Prefer a constructed stylesheet (works under a strict style-src CSP); fall back to a style
  // tag; if both fail, go on without and say so: the shot is still usable, only transitions may show.
  let stabilised = (await page.evaluate(STABILISE_SCRIPT).catch(() => false)) as boolean;
  if (!stabilised) stabilised = await page.addStyleTag({ content: STABILISE_CSS }).then(() => true, () => false);
  if (!stabilised) {
    warnings.push(
      "The page's security policy (CSP) blocked the capture's stabilising style, so transitions or a blinking caret may show in the screenshot. " +
        "Differences that look like animation states can be ignored.",
    );
  }
  // Slow font requests were already failed by the route above, so document.fonts.ready settles.
  // Backstop for a font the route cannot see (a service worker is blocked, but a font loaded
  // through an unusual path could still hang): wait a bounded time, then stop pending loads.
  const fontsReady = (await page
    .evaluate(`Promise.race([document.fonts.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), ${fontWait}))])`)
    .catch(() => true)) as boolean;
  if (!fontsReady) await page.evaluate("window.stop()").catch(() => undefined);
  if (slowFonts.size || !fontsReady) {
    const first = slowFonts.size ? ` (${quote(redactUrl([...slowFonts][0]))})` : "";
    warnings.push(
      `A web font did not load within ${fontWait} ms${first}, so the page was captured with a fallback font. ` +
        "Text sizes and line breaks may differ from the design. Check that the font URL answers.",
    );
  }
  const fullPage = options.fullPage ?? false;
  const scrollPosition = async () => (await page.evaluate("[window.scrollX, window.scrollY]")) as number[];
  let scrolled = [0, 0];
  if (fullPage) {
    const inner = (await page.evaluate(OPEN_BODY_SCRIPT)) as string | null;
    if (inner) {
      warnings.push(
        `The page scrolls inside ${quote(inner)} and not in the window, so the fullPage capture shows only what is on the first screen there. ` +
          "Ignore missing content further down, or compare one screen without fullPage.",
      );
    }
    const imagesUntil = Date.now() + IMAGE_WAIT_CAP_MS;
    await page.evaluate(eagerScript(IMAGE_WAIT_CAP_MS));
    scrolled = await scrollPosition();
    const missed = (await page.evaluate(SCROLL_SCRIPT)) as number;
    if (missed > 0) {
      warnings.push(
        `The page is too tall to scroll through within ${SCROLL_CAP_MS} ms: content in its last ${missed} px that loads or shows on scroll may be missing.`,
      );
    }
    // The scroll may have added images: wait for those in what is left of the same time.
    await page.evaluate(eagerScript(Math.max(1_000, imagesUntil - Date.now())));
    // Images switched to eager may start new requests. Wait for them only when the caller
    // asked for network idle and the page did go idle after load: a page that polls would
    // only time out again, and "load" or "domcontentloaded" mean "do not wait for the network".
    if (url.protocol !== "file:" && waitUntil === "networkidle" && idle) {
      const cap = Math.min(NETWORK_IDLE_CAP_MS, timeout);
      const settled = await requestsSettled(page, running, cap);
      if (!settled) {
        warnings.push(
          `The network did not go idle within ${cap} ms after lazy images were switched to eager for the fullPage capture; ` +
            "images further down the page may still be loading. Pass waitMs to give them more time.",
        );
      }
    }
  }
  if (options.waitMs) await page.waitForTimeout(options.waitMs);
  await page.evaluate(settleScript(fullPage));
  const hidAgain = fullPage ? ((await page.evaluate(HID_AGAIN)) as number) : 0;
  if (hidAgain > 0) {
    warnings.push(
      `Parts of the page (${hidAgain}) show only while they are on screen (a scroll effect), so they are blank in the fullPage capture. ` +
        "Ignore missing content there, or let the effect run once instead of every time.",
    );
  }
  // A #anchor or a script may have scrolled the page. A viewport capture shows the top of the page,
  // like a reference design normally does. A full-page capture draws fixed and sticky elements
  // where the page is scrolled to, so it starts from the top as well.
  const now = await scrollPosition();
  const [x, y] = now[0] || now[1] ? now : scrolled;
  if (x || y) {
    await page.evaluate("window.scrollTo(0, 0)");
    warnings.push(
      `The page was scrolled to (${Math.round(x)}, ${Math.round(y)}) after loading (a #anchor in the URL or a script); ` +
        `it was reset to the top before the capture.${fullPage ? "" : " Use fullPage to compare more than the first screen."}`,
    );
  }
  const redirected = redirectWarning(url, page.url());
  if (redirected) warnings.unshift(redirected);
  const applied = options.overrides?.length ? await applyOverrides(page, options.overrides) : undefined;
  // Do not wait for a screenshot of a page that is already gone.
  if (replaced()) throw new Error("The page opened another document.");
  const scale = options.deviceScaleFactor ?? 1;
  let known = page.viewportSize() ?? undefined;
  if (fullPage) {
    const [w, h] = (await page.evaluate(
      "[document.documentElement, document.body].reduce(([w, h], e) => (e ? [Math.max(w, e.scrollWidth), Math.max(h, e.scrollHeight)] : [w, h]), [0, 0])",
    )) as number[];
    known = { width: Math.max(w, known?.width ?? 0), height: Math.max(h, known?.height ?? 0) };
    assertScaledFits(w, h, scale);
    if (w * h > MAX_IMAGE_PIXELS) throw new InputError(`The page is ${w}x${h} px, more than the ${MAX_IMAGE_PIXELS / 1e6} million pixels that can be compared. Leave out fullPage, or open a shorter page.`);
  }
  const screenshot = options.shot === false ? Buffer.alloc(0) : await screenshotForCapture(askedAgain(page), fullPage, warnings, scale === 1 ? known : undefined);
  const snapshot: Awaited<ReturnType<typeof domSnapshot>> = options.dom === false ? { elements: [], truncated: false } : await domSnapshot(page, { viewportOnly: !fullPage, layout: options.layout });
  const overflowX = options.layout ? await pageOverflow(page) : undefined;
  if (snapshot.zoomed) {
    const { factor, selector } = snapshot.zoomed;
    warnings.push(
      `CSS zoom is in use (${factor} on ${selector ? quote(selector) : "the whole page"}). Sizes and gaps there are measured in screen px, so advised CSS values for them are not reliable. ` +
        `Divide the difference between design and page by ${factor} before you change a CSS value by it.`,
    );
  }
  if (options.allowHttpRequest) {
    // A frame that is still loading may never answer.
    await Promise.race([
      Promise.all(page.frames().map((f) => f.evaluate("window[Symbol.for('design-inspector.peer')]").then((n) => { if (typeof n === "string") peers.push(n); }, () => undefined))),
      new Promise((done) => setTimeout(done, 1_000)),
    ]);
    if (peers.length) warnings.push(`The page tried to use ${quote(peers[0])}, which is switched off here because it goes around the request rules. What depends on it may be missing; that is not a mistake of the page.`);
  }
  if (pageErrors.length) {
    warnings.push(
      `The page threw ${pageErrors.length} JavaScript error${pageErrors.length > 1 ? "s" : ""} while loading (first: "${quote(pageErrors[0])}"). ` +
        "Parts built by script may be missing or unstyled; fix the error first if findings point there.",
    );
  }
  if (failedResources.length) {
    const unique = [...new Set(failedResources)];
    warnings.push(
      `${unique.length} file${unique.length > 1 ? "s" : ""} the page needs did not load (first: ${quote(unique[0])}). ` +
        "A missing font, image or stylesheet changes how the page looks; fix it before trusting findings in that area.",
    );
  }
  const darkSchemeRule = ((await page.evaluate(DARK_RULE_SCRIPT).catch(() => false)) as boolean) || false;
  if (blockedFiles.length) {
    const unique = [...new Set(blockedFiles)];
    warnings.push(
      `Blocked ${unique.length} local file${unique.length > 1 ? "s" : ""} outside the allowed folders that the page tried to load ` +
        `(first: ${quote(unique[0])}). They show as missing in the screenshot. To allow them, add their folder to DESIGN_INSPECTOR_ALLOW_PATHS.`,
    );
  }
  if (blockedHosts.length) {
    const unique = [...new Set(blockedHosts)];
    warnings.push(
      `Blocked ${blockedHosts.length} request${blockedHosts.length > 1 ? "s" : ""} to ${unique.slice(0, 3).join(", ")}${unique.length > 3 ? " and others" : ""}: ` +
        "private-network, link-local and non-local page addresses are not opened from Claude Code. Those parts show as missing in the screenshot. " +
        "If you own a host and want it loaded, add it to DESIGN_INSPECTOR_ALLOW_HOSTS.",
    );
  }
  if (!isSandboxed(browser) && url.protocol !== "file:" && !isLoopbackHost(url.hostname)) {
    warnings.push(
      "The browser ran without its OS sandbox (it could not start with it on this system). Only open pages you trust this way.",
    );
  }
  return {
    screenshot,
    elements: snapshot.elements,
    elementsTruncated: snapshot.truncated,
    ...(snapshot.pageColors ? { pageColors: snapshot.pageColors } : {}),
    browserVersion: browser.version(),
    warnings,
    darkSchemeRule,
    ...(applied ? { applied } : {}),
    ...(overflowX !== undefined ? { overflowX } : {}),
  };
}

/** The DOM snapshot with cleaned text and shortened class names. */
async function domSnapshot(page: Page, opts: { viewportOnly: boolean; layout?: boolean }): Promise<{ elements: DomElement[]; truncated: boolean; pageColors?: string[]; zoomed?: { factor: number; selector?: string } }> {
  const snapshot = (await page.evaluate(`(${SNAPSHOT_FN})(${JSON.stringify(opts)})`)) as { elements: DomElement[]; truncated: boolean; pageColors?: string[]; ambiguous?: string[]; zoomed?: { index: number; factor: number; selector?: string } };
  if (snapshot.ambiguous?.length) await resolveAmbiguous(page, snapshot.elements, snapshot.ambiguous);
  for (const el of snapshot.elements) {
    el.text = cleanPageText(el.text);
    // A tag name may hold unseen characters. Written as CSS escapes they are seen and still match.
    el.selector = capClassNames(el.selector).replace(UNSEEN_IN_TEXT, (c) => `\\${c.codePointAt(0)!.toString(16)} `);
  }
  // Named after the selectors are final. Index -1 is the body: the zoom is on the whole page.
  if (snapshot.zoomed) snapshot.zoomed.selector = snapshot.elements[snapshot.zoomed.index]?.selector;
  return snapshot;
}

/** How far the document reaches past the window to the right, CSS px. */
const pageOverflow = async (page: Page): Promise<number> =>
  (await page.evaluate("Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)")) as number;

/** Most elements one trial rule is put on. */
const MAX_MATCHES = 500;

/** A trial value that never reached the page: nothing was tested. */
export class NotTriedError extends Error {}

/** A trial value on the page. `plain` is there when the same value as a normal rule would not win. */
export interface Applied { before: string; after: string; plain?: string; own?: true }

/**
 * Put trial values on the page. The property and value reach the browser as data and are set through
 * the style API, which takes one declaration and ignores anything else. A selector that does not
 * match exactly one element (or any, with `all`), or a value the browser refuses, is an error: the trial would test nothing.
 */
export async function applyOverrides(page: Page, overrides: readonly StyleOverride[]): Promise<Applied[]> {
  const out: Applied[] = [];
  const counts: number[] = [];
  const plain: ({ value: string; alone: string } | null)[] = [];
  for (const [k, o] of overrides.entries()) {
    const target = page.locator(o.selector);
    const n = await target.count();
    if (o.all ? n < 1 || n > MAX_MATCHES : n !== 1) throw new NotTriedError(`${o.selector} matches ${n} elements${o.all && n ? `, more than ${MAX_MATCHES}` : o.all ? "" : ", not one"}.`);
    // As rules: read before any value is set, since a value that is set beats the rules after it.
    const rules = overrides.slice(0, k + 1).map(({ selector, property, value }) => ({ selector, property, value }));
    for (let i = 0; i < n; i++) plain.push((await target.nth(i).evaluate(AS_RULES_FN, rules)) as { value: string; alone: string } | null);
    counts.push(n);
  }
  for (const [k, o] of overrides.entries()) {
    const target = page.locator(o.selector);
    let first: Applied | undefined;
    for (let i = 0; i < counts[k]; i++) {
      const r = (await target.nth(i).evaluate(OVERRIDE_FN, { property: o.property, value: o.value })) as Applied & { set: boolean };
      const asRule = plain.shift();
      const unit = /^-?(?!0*\.?0*$)(\d*\.)?\d+$/.test(o.value.trim()) ? ` A length needs a unit, such as ${o.value.trim()}px.` : "";
      if (!r.set) throw new NotTriedError(`The browser refused ${o.property}: ${o.value}.${unit}`);
      first ??= { before: r.before, after: r.after };
      // One element that had the value already says nothing about the others.
      if (first.before === first.after && r.before !== r.after) Object.assign(first, { before: r.before, after: r.after });
      if (asRule && asRule.value !== r.after && first.plain === undefined) {
        first.plain = asRule.value;
        if (asRule.alone === r.after) first.own = true;
      }
    }
    out.push(first!);
  }
  return out;
}

// Built from text, so the page side needs no DOM types and tsx adds no helpers to it.
// The value is set with !important, which beats every rule.
const OVERRIDE_FN = new Function(
  "el",
  "arg",
  `const computed = () => getComputedStyle(el).getPropertyValue(arg.property);
   // The shorthand would wipe a transition value that is being tried.
   const still = !arg.property.startsWith('transition');
   const was = [el.style.getPropertyValue('transition'), el.style.getPropertyPriority('transition')];
   if (still) el.style.setProperty('transition', 'none', 'important');
   const before = computed();
   el.style.setProperty(arg.property, arg.value, "important");
   const after = computed();
   if (still) el.style.setProperty('transition', was[0], was[1]);
   return { before, after, set: el.style.getPropertyValue(arg.property) !== "" };`,
) as (el: unknown, arg: { property: string; value: string }) => unknown;

// What the last of these rules gives, all written as a person copies them into the page, and what it gives
// without the others. Null: not known. The rules come in a sheet that is no element: one more element in
// the body would no longer leave the last one the last.
const AS_RULES_FN = new Function(
  "el",
  "rules",
  `const last = rules[rules.length - 1];
   const root = el.getRootNode();
   let sheet;
   try {
     if (!el.matches(last.selector) || !root.adoptedStyleSheets) return null;
     sheet = new CSSStyleSheet();
   } catch (e) { return null; }
   const sheets = Array.from(root.adoptedStyleSheets);
   root.adoptedStyleSheets = [...sheets, sheet];
   const was = [el.style.getPropertyValue('transition'), el.style.getPropertyPriority('transition')];
   el.style.setProperty('transition', 'none', 'important');
   const read = (list) => {
     let done = false;
     sheet.replaceSync('');
     for (const r of list) {
       done = false;
       try {
         const rule = sheet.cssRules[sheet.insertRule(r.selector + '{}', sheet.cssRules.length)];
         rule.style.setProperty(r.property, r.value);
         done = true;
       } catch (e) {}
     }
     return done ? getComputedStyle(el).getPropertyValue(last.property) : undefined;
   };
   const value = read(rules);
   const alone = value !== undefined && rules.length > 1 ? read([last]) : value;
   root.adoptedStyleSheets = sheets;
   el.style.setProperty('transition', was[0], was[1]);
   return value === undefined ? null : { value, alone };`,
) as (el: unknown, rules: { selector: string; property: string; value: string }[]) => unknown;

/** Two animation frames: the last change is laid out and painted. */
const NEXT_FRAMES = "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))";

function sessionOn(page: Page, running: Set<Request>, left: () => boolean): CaptureSession {
  const assertStayed = () => {
    if (left()) throw new PageLeftError("The page opened another document, so the check stopped there.");
  };
  // A request that never ends (a long poll) is waited for once, not before every capture.
  const endless = new Set<Request>();
  let cap = NETWORK_IDLE_CAP_MS;
  const quiet = async () => {
    const end = Date.now() + cap;
    const pending = () => [...running].filter((r) => !endless.has(r));
    while (pending().length && Date.now() < end) await page.waitForTimeout(25);
    // A page that always has a request open is not waited for in full a second time.
    if (pending().length) cap = 500;
    for (const r of pending()) endless.add(r);
  };
  return {
    page,
    assertStayed,
    async capture(o = {}) {
      assertStayed();
      await page.evaluate(NEXT_FRAMES);
      await quiet();
      await page.evaluate(SETTLE_SCRIPT);
      assertStayed();
      const screenshot = o.screenshot === false ? Buffer.alloc(0) : await screenshotForCapture(askedAgain(page), false, []);
      const snapshot = o.dom === false ? { elements: [] as DomElement[], truncated: false } : await domSnapshot(page, { viewportOnly: true, layout: o.layout });
      return { screenshot, ...snapshot, overflowX: await pageOverflow(page) };
    },
    async resize(width, height) {
      await page.setViewportSize({ width, height });
      await page.evaluate(NEXT_FRAMES);
    },
  };
}

type ShotPage = Pick<Page, "screenshot" | "isClosed" | "waitForTimeout">;

/**
 * The page, asked a second time when it does not answer: on a busy computer Chromium now and then never
 * does, while a new request on the same page gets its screenshot. The second one has the usual limit.
 */
export function askedAgain(page: ShotPage, wait = SHOT_WAIT_MS): ShotPage {
  return {
    screenshot: async (options) => {
      try {
        return await page.screenshot({ ...options, timeout: wait });
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes(`Timeout ${wait}ms exceeded`) || page.isClosed()) throw error;
        return page.screenshot(options);
      }
    },
    isClosed: () => page.isClosed(),
    waitForTimeout: (ms) => page.waitForTimeout(ms),
  };
}

/** Width and height from a PNG header, or undefined when the bytes are not a PNG. */
function pngSize(png: Buffer): { width: number; height: number } | undefined {
  if (png.length < 24 || png.toString("latin1", 1, 4) !== "PNG") return undefined;
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

const emptyShot = (error: unknown): boolean =>
  /^(?:page\.screenshot: )?Protocol error \(Page\.captureScreenshot\): Unable to capture screenshot$/.test(error instanceof Error ? error.message.split(/\r?\n/, 1)[0] : "");

/** Chromium reports an empty image through this specific DevTools failure.
 * Keep both attempts inside capturePage's existing deadline, on the same page. */
async function takeShot(page: ShotPage, fullPage: boolean, warnings: string[], clip?: Rect): Promise<Buffer> {
  const shot = () => page.screenshot({ type: "png", fullPage, animations: "disabled", caret: "hide", ...(clip ? { clip } : {}) });
  try {
    return await shot();
  } catch (error) {
    if (!emptyShot(error) || page.isClosed()) throw error;
    // Give the compositor time to produce another frame. Never replay navigation.
    await page.waitForTimeout(50);
    if (page.isClosed()) throw error;
    warnings.push("Chromium returned an empty screenshot. Retried the screenshot once on the same page.");
    return shot();
  }
}

/**
 * The page's screenshot. A page larger than Chromium can draw at once (MAX_SHOT_SIDE) is taken
 * again in parts, which are joined. An image over the pixel limit is refused later anyway.
 */
export async function screenshotForCapture(page: ShotPage, fullPage: boolean, warnings: string[], known?: { width: number; height: number }): Promise<Buffer> {
  // Some systems (macOS) refuse a picture over the limit instead of repeating its start: then the known size is used.
  const parted = !!known && Math.max(known.width, known.height) > MAX_SHOT_SIDE;
  const said: string[] = [];
  const whole = await takeShot(page, fullPage, said).catch((error: unknown) => {
    if (!parted || !emptyShot(error) || page.isClosed()) throw error;
    said.length = 0;
    return undefined;
  }).finally(() => warnings.push(...said));
  const size = whole ? pngSize(whole) : known;
  if (whole && (!size || Math.max(size.width, size.height) <= MAX_SHOT_SIDE || size.width * size.height > MAX_IMAGE_PIXELS)) return whole;
  if (!size) throw new Error("Chromium returned no screenshot.");
  const parts: { input: Buffer; left: number; top: number }[] = [];
  for (let y = 0; y < size.height; y += SHOT_PART) {
    for (let x = 0; x < size.width; x += SHOT_PART) {
      const clip = { x, y, width: Math.min(SHOT_PART, size.width - x), height: Math.min(SHOT_PART, size.height - y) };
      parts.push({ input: await takeShot(page, fullPage, warnings, clip), left: x, top: y });
    }
  }
  return sharp({ create: { ...size, channels: 3, background: "#ffffff" } }).composite(parts).png().toBuffer();
}

/** A file: URL as the path that was typed, not as an address full of %20. */
function shownPath(url: URL): string {
  try {
    return fileURLToPath(url);
  } catch {
    return redactUrl(url.href); // No path on this platform, such as one with %2F in it.
  }
}

/** Open the URL and wait until it has loaded. Timeouts get a message that says what to change. */
async function navigate(
  page: Page,
  url: URL,
  waitUntil: WaitUntil,
  timeout: number,
  warnings: string[],
  guardedFailures: Map<string, string> = new Map(),
  mainRedirect: MainRedirect = {},
): Promise<void> {
  const first = waitUntil === "networkidle" ? "load" : waitUntil;
  let response: Awaited<ReturnType<Page["goto"]>> = null;
  try {
    // A guarded top-level redirect is aborted by the route with its checked target set; open
    // that target as a new navigation (routed and checked again), at most MAX_REDIRECTS times.
    let target = url.href;
    for (let hop = 0; ; hop++) {
      try {
        mainRedirect.opening = target.split("#")[0];
        response = await page.goto(target, { waitUntil: first, timeout });
        break;
      } catch (err) {
        const next = mainRedirect.next;
        mainRedirect.next = undefined;
        if (!next) throw err;
        if (hop >= MAX_REDIRECTS) throw new InputError(redirectLoop(url), { cause: err });
        // A redirect keeps the #fragment (the route of a hash-routed app) unless it sets one.
        if (!next.hash) next.hash = new URL(target).hash;
        target = next.href;
      }
    }
  } catch (err) {
    if (err instanceof InputError) throw err;
    if (err instanceof Error && err.name === "TimeoutError") {
      throw new LoadTimeoutError(
        `The page did not finish loading (waitUntil "${first}") within ${timeout} ms: ${redactUrl(url.href)}.`,
        `Check that the server is running and the page loads in a browser, or raise the timeout (--timeout / timeoutMs). ` +
          `A page that keeps loading resources can use waitUntil "domcontentloaded".`,
        { cause: err },
      );
    }
    if (err instanceof Error) {
      // Playwright appends a call log with terminal colour codes; the first line says what failed.
      // Browser errors quote the address ("... at http://host/?token=..."): redacted like the rest.
      let firstLine = redactText(err.message.split("\n")[0].replace(/\u001b\[[0-9;]*m/g, ""));
      // A guarded request that failed was aborted with the closest network error; its own
      // message says more (a certificate problem has no abort code of its own).
      const guarded = guardedFailures.get(url.href) ?? [...guardedFailures.values()][0];
      if (guarded && /CERT|certificate|SSL|TLS|self[- ]signed/i.test(guarded)) firstLine = "net::ERR_CERT_INVALID";
      else if (guarded && firstLine.includes("ERR_FAILED")) firstLine = `${firstLine} (${quote(redactText(guarded))})`;
      if (url.protocol === "file:" && firstLine.includes("ERR_FILE_NOT_FOUND")) {
        throw new InputError(`Page file ${shownPath(url)} does not exist. Check the path.`, { cause: err });
      }
      const plain = plainNavigationError(firstLine, url);
      if (plain) throw new InputError(plain, { cause: err });
      throw new Error(`Could not open ${redactUrl(url.href)}: ${firstLine}`, { cause: err });
    }
    throw err;
  }
  // The final response after redirects; null for file:// and same-document navigations.
  const status = response?.status() ?? 0;
  if (status >= 400) {
    warnings.push(
      `The server answered ${status} for ${redactUrl(url.href)}, so the capture may show an error page instead of the intended route. ` +
        "Check the URL and the dev server log.",
    );
  }
}

/**
 * Wait for the network to go idle when asked for (and first for the load of a document the page
 * opened by itself). Returns false when waitUntil was networkidle and the network never went idle.
 */
async function settleNetwork(page: Page, waitUntil: WaitUntil, timeout: number, warnings: string[]): Promise<boolean> {
  const first = waitUntil === "networkidle" ? "load" : waitUntil;
  const loaded = await page.waitForLoadState(first, { timeout }).then(
    () => true,
    () => false,
  );
  if (!loaded) warnings.push(`The page opened another document that did not finish loading within ${timeout} ms, so it was captured as it was.`);
  if (waitUntil === "networkidle") {
    // Pages that poll or stream never go idle. Capture after a bounded wait instead of failing.
    const cap = Math.min(NETWORK_IDLE_CAP_MS, timeout);
    const idle = await page.waitForLoadState("networkidle", { timeout: cap }).then(
      () => true,
      () => false,
    );
    if (!idle) {
      warnings.push(
        `The network did not go idle within ${cap} ms after load (the page polls or streams), so it was captured after load. ` +
          'If content arrives later than that, pass waitMs, or waitUntil "load" to skip this wait.',
      );
    }
    return idle;
  }
  return true;
}

const SHARED_IDLE_MS = 60_000;

interface SharedBrowser {
  /** The launch, so concurrent first callers share one browser. */
  browser: Promise<Browser>;
  choice: BrowserChoice;
  /** Captures currently using it. The idle timer only runs at zero. */
  active: number;
  /** Its page hung: close it when nobody uses it any more. */
  stuck?: boolean;
  timer?: NodeJS.Timeout;
}

let shared: SharedBrowser | undefined;

interface Lease {
  browser: Browser;
  release: () => void;
  /** Close the browser and drop it from the pool (it stopped responding). */
  discard: () => Promise<void>;
}

/**
 * One long-lived browser, closed after 60 s without captures. A dead browser is
 * relaunched. A request for a different browser while one is in use gets a private
 * browser instead of closing the one under the running capture.
 */
async function acquireShared(choice: BrowserChoice): Promise<Lease> {
  if (shared) {
    const cur = shared;
    const b = await cur.browser.catch(() => undefined);
    const dead = !b || !b.isConnected();
    if (shared === cur && (dead || (cur.choice !== choice && cur.active === 0))) {
      clearTimeout(cur.timer);
      shared = undefined;
      if (b) void closeWithin(b.close(), BROWSER_CLOSE_BOUND_MS);
    }
  }
  if (shared && shared.choice !== choice) {
    const own = await launchBrowser(choice);
    return {
      browser: own,
      release: () => void closeWithin(own.close(), BROWSER_CLOSE_BOUND_MS),
      discard: () => closeWithin(own.close(), BROWSER_CLOSE_BOUND_MS),
    };
  }
  if (!shared) {
    const launching: SharedBrowser = { browser: launchBrowser(choice), choice, active: 0 };
    // A failed launch must not be cached, or every later call fails too.
    launching.browser.catch(() => {
      if (shared === launching) shared = undefined;
    });
    shared = launching;
  }
  const cur = shared;
  clearTimeout(cur.timer);
  cur.timer = undefined;
  cur.active++;
  let browser: Browser;
  try {
    browser = await cur.browser;
  } catch (err) {
    cur.active--;
    if (shared === cur) shared = undefined;
    throw err;
  }
  let released = false;
  return {
    browser,
    release: () => {
      if (released) return;
      released = true;
      if (--cur.active > 0) return;
      clearTimeout(cur.timer);
      if (cur.stuck) return void closeWithin(browser.close(), BROWSER_CLOSE_BOUND_MS);
      cur.timer = setTimeout(() => {
        if (cur.active > 0) return;
        if (shared === cur) shared = undefined;
        void closeWithin(browser.close(), BROWSER_CLOSE_BOUND_MS);
      }, SHARED_IDLE_MS);
      cur.timer.unref();
    },
    discard: async () => {
      if (released) return;
      released = true;
      cur.active--;
      clearTimeout(cur.timer);
      if (shared === cur) shared = undefined;
      // Other captures may still use it: nobody gets it anew, and the last one closes it.
      cur.stuck = true;
      if (cur.active > 0) return;
      await closeWithin(browser.close(), BROWSER_CLOSE_BOUND_MS);
    },
  };
}

/** Close the shared browser now (tests, shutdown). Waits for a launch still in progress. */
export async function closeSharedBrowser(): Promise<void> {
  const cur = shared;
  if (!cur) return;
  clearTimeout(cur.timer);
  shared = undefined;
  const b = await cur.browser.catch(() => undefined);
  if (b) await closeWithin(b.close(), BROWSER_CLOSE_BOUND_MS);
}

/**
 * Test-only: the shared browser, or undefined when none is open or its launch failed.
 * Lets tests check that reuseBrowser captures really share one Browser.
 */
export async function sharedBrowserForTest(): Promise<Browser | undefined> {
  return shared ? shared.browser.catch(() => undefined) : undefined;
}

/** Screenshot only. Kept for callers that do not need the DOM. */
export async function captureScreenshot(options: CaptureOptions): Promise<Buffer> {
  return (await capturePage({ ...options, dom: false })).screenshot;
}
