/**
 * A URL as safe to show: no user name or password, no query string or fragment. A string that
 * does not parse as a URL is cut the same way by hand, so a malformed address with a password or
 * token in it is never shown whole.
 */
export declare function redactUrl(raw: string): string;
/** Every URL inside a message redacted (redactUrl), plus "user:secret@" typed without a scheme. */
export declare function redactText(text: string): string;
/**
 * Like redactText for a message from the page itself (a script error, a failed file): local files
 * are named relative to the page (shownResource), other URLs redacted.
 */
export declare function shownMessage(text: string, page: URL): string;
/**
 * A file the page asked for, as a warning shows it. Local files are named relative to the page's
 * folder ("img/logo.png"), or by name only when outside it, so warnings carry no local folder
 * names (a user name, for one). Other URLs are redacted as by redactUrl.
 */
export declare function shownResource(raw: string, page: URL): string;
