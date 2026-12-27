// What a person or the agent may see of a URL: no user name or password, no query string or
// fragment (they often carry tokens or session ids), and no local folder names for files the page
// loads. No dependencies, so confine.ts (and anything else) can use it without loading Playwright.

/**
 * A URL as safe to show: no user name or password, no query string or fragment. A string that
 * does not parse as a URL is cut the same way by hand, so a malformed address with a password or
 * token in it is never shown whole.
 */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.protocol === "data:" || u.protocol === "blob:") return `${u.protocol}…`;
    u.username = "";
    u.password = "";
    const hadQuery = u.search.length > 1;
    u.search = "";
    u.hash = "";
    return `${u.href}${hadQuery ? "?…" : ""}`;
  } catch {
    return redactLoose(raw);
  }
}

/** redactUrl for text that is not a valid URL: drop "user:pass@" after a scheme, cut at ? or #. */
function redactLoose(raw: string): string {
  let s = raw.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#\s]*@/i, "$1");
  s = withoutCredentials(s);
  const cut = s.search(/[?#]/);
  return cut < 0 ? s : `${s.slice(0, cut)}${s[cut] === "?" ? "?…" : ""}`;
}

/**
 * "user:secret@host" with no scheme (as typed for a URL) loses the "user:secret" part. Not a Windows
 * path: in "C:\designs\home@2x.png" the drive letter would read as a user name.
 */
function withoutCredentials(s: string): string {
  return s.replace(/(^|[\s"'(=])(?![A-Za-z]:[\\/])[^\s"'@/:]+:[^\s"'@/]+@(?=[\w[])/g, "$1…@");
}

/** A URL inside a message: any scheme, up to whitespace or a quote that cannot be part of it. */
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"<>`]+/gi;

/** Every URL inside a message redacted (redactUrl), plus "user:secret@" typed without a scheme. */
export function redactText(text: string): string {
  return withoutCredentials(text.replace(URL_IN_TEXT, (m) => mapUrl(m, redactUrl)));
}

/**
 * Like redactText for a message from the page itself (a script error, a failed file): local files
 * are named relative to the page (shownResource), other URLs redacted.
 */
export function shownMessage(text: string, page: URL): string {
  return withoutCredentials(text.replace(URL_IN_TEXT, (m) => mapUrl(m, (u) => shownResource(u, page))));
}

/** Apply f to a URL found in text, keeping sentence punctuation that follows it. */
function mapUrl(m: string, f: (u: string) => string): string {
  const tail = /[.,;:)\]'!]+$/.exec(m)?.[0] ?? "";
  return f(m.slice(0, m.length - tail.length)) + tail;
}

/**
 * A file the page asked for, as a warning shows it. Local files are named relative to the page's
 * folder ("img/logo.png"), or by name only when outside it, so warnings carry no local folder
 * names (a user name, for one). Other URLs are redacted as by redactUrl.
 */
export function shownResource(raw: string, page: URL): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return redactUrl(raw);
  }
  if (u.protocol === "file:") {
    const dir = page.protocol === "file:" ? page.pathname.slice(0, page.pathname.lastIndexOf("/") + 1) : undefined;
    const rel = dir && u.pathname.startsWith(dir) ? u.pathname.slice(dir.length) : `…/${u.pathname.slice(u.pathname.lastIndexOf("/") + 1)}`;
    try {
      return decodeURIComponent(rel);
    } catch {
      // A malformed escape (%E0%A4%A): show it undecoded, still without the folders.
      return rel;
    }
  }
  return redactUrl(raw);
}
