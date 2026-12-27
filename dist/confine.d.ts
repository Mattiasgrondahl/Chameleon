export declare const ALLOW_ENV = "DESIGN_INSPECTOR_ALLOW_PATHS";
export declare const ALLOW_HOSTS_ENV = "DESIGN_INSPECTOR_ALLOW_HOSTS";
export interface ConfineOptions {
    /** Folder everything must stay inside. Defaults to the current working directory. */
    baseDir?: string;
    /** Extra allowed roots. DESIGN_INSPECTOR_ALLOW_PATHS is always added on top of these. */
    extraRoots?: string[];
    /**
     * Refuse files that usually hold secrets (.env, .git, SSH and cloud keys, *.pem), even inside
     * the project. The MCP server sets it: Claude Code's own deny rules do not cover MCP tools.
     */
    denySensitive?: boolean;
    /**
     * http(s) URLs: allow only loopback hosts (localhost, 127.x, ::1, *.localhost) and the hosts in
     * DESIGN_INSPECTOR_ALLOW_HOSTS. The MCP server sets it; the CLI does not.
     */
    restrictHosts?: boolean;
}
/** Hosts from the env var, comma separated, lower case, without brackets. */
export declare function envHosts(env?: NodeJS.ProcessEnv): string[];
/**
 * A host written as a plain name or address. A URL also takes "*", "," and ";" in a host name, and
 * those mean "every host" or "one more host" in a list of proxy exceptions.
 */
export declare const isPlainHost: (host: string) => boolean;
/** localhost, *.localhost, 127.0.0.0/8 and ::1. */
export declare function isLoopbackHost(host: string): boolean;
/**
 * Addresses a page must never reach from the tool: link-local (cloud metadata lives at
 * 169.254.169.254), unspecified, and the metadata host names. Refused even when listed.
 */
export declare function isForbiddenHost(host: string): boolean;
/** Private-network literals (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7). */
export declare function isPrivateHost(host: string): boolean;
/** May the tool open this host as the page (top-level navigation, including redirects)? */
export declare function hostAllowed(host: string, listed?: string[]): boolean;
/**
 * May a page load this http(s) resource (image, script, font, fetch)? Public hosts are allowed
 * so pages that use a CDN or web fonts still render; private-network and link-local literals are
 * not, unless the host is loopback or listed. This checks the name only; resolvesToRefused looks
 * up where a name leads.
 */
export declare function subresourceAllowed(host: string, listed?: string[]): boolean;
/** The addresses a host name resolves to. */
export type HostResolver = (host: string) => Promise<string[]>;
/**
 * Does a host name that subresourceAllowed let through lead to an address it would have refused as
 * a literal (private network, link-local, unspecified)? `internal.example.com` that answers with
 * 10.0.0.5 is such a name. Loopback names and listed hosts are allowed by name and not looked up;
 * address literals were already checked. A name that does not resolve is not refused here: the
 * request fails by itself.
 *
 * This is a check before the request, not a pinned connection: the request resolves the name again,
 * so a DNS server that changes its answer between the two (DNS rebinding) is not stopped by it.
 */
export declare function resolvesToRefused(host: string, listed?: string[], resolve?: HostResolver): Promise<boolean>;
/** An address a public name may not lead to: private network, link-local or unspecified. */
export declare function refusedAddress(address: string): boolean;
/**
 * Is this a host whose resources the MCP server fetches with a pinned connection (pinnedFetcher)?
 * Every public name. Loopback names and listed hosts are trusted by name, and address literals were
 * checked as written, so neither needs it.
 */
export declare function pinsHost(host: string, listed?: string[]): boolean;
/** Hosts of this computer in the form a proxy bypass list takes. */
export declare const LOCAL_HOSTS: readonly string[];
/** The hosts a browser may connect to by itself under the MCP policy: this computer and the listed ones. */
export declare const directHosts: (listed?: string[]) => string[];
/** True when a path has a segment like .env, .git or .ssh, or names a key file. */
export declare function isSensitivePath(p: string): boolean;
/** Roots from the env var (platform path delimiter). */
export declare function envRoots(env?: NodeJS.ProcessEnv): string[];
/**
 * Resolve `path` (relative to baseDir) through symlinks and return the real absolute path.
 * Throws a plain Error when it lands outside baseDir and every extra root, or is a UNC path.
 */
export declare function confinePath(path: string, opts?: ConfineOptions): string;
/**
 * Split a local page path from its "?query" or "#/route". A # is legal in file and folder names, so
 * the whole string is tried first, then each cut from the left: the first that leaves an existing
 * file wins, else the first that leaves an .html name (a missing page, whose error then names the
 * file without the query). No cut fits: no suffix.
 */
export declare function splitPageSuffix(raw: string, base: string): {
    path: string;
    suffix: string;
};
/**
 * Confine a URL or path. http(s) is returned untouched (or host-checked with restrictHosts); file: URLs and plain local
 * paths (including Windows drive paths) go through confinePath. Anything else is refused.
 * A file: URL, or a path with a ?query or #hash, comes back as a file: URL of the real path that keeps them.
 */
export declare function confineUrl(url: string, opts?: ConfineOptions): string;
