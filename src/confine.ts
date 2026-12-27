// Path confinement: keep file reads and file: URLs inside the project folder.
// Pure helpers, no side effects. Callers (MCP tools, CLI) decide what to confine.
import { lookup } from "node:dns/promises";
import { existsSync, realpathSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
// Errors quote the refused address without its credentials, query or fragment.
import { redactUrl } from "./redact.js";

export const ALLOW_ENV = "DESIGN_INSPECTOR_ALLOW_PATHS";

export const ALLOW_HOSTS_ENV = "DESIGN_INSPECTOR_ALLOW_HOSTS";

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
export function envHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env[ALLOW_HOSTS_ENV];
  return raw ? raw.split(",").map((s) => normHost(s.trim())).filter(Boolean) : [];
}

const normHost = (h: string) => h.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

/** IPv4 literal as four numbers, or undefined. */
function ipv4(host: string): number[] | undefined {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return undefined;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : undefined;
}

/** The IPv4 address inside an IPv4-mapped IPv6 literal (::ffff:1.2.3.4 or ::ffff:7f00:1), if any. */
function mappedV4(host: string): number[] | undefined {
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (dotted) return ipv4(dotted[1]);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (!hex) return undefined;
  const hi = parseInt(hex[1], 16);
  const lo = parseInt(hex[2], 16);
  return [hi >> 8, hi & 255, lo >> 8, lo & 255];
}

/**
 * A host written as a plain name or address. A URL also takes "*", "," and ";" in a host name, and
 * those mean "every host" or "one more host" in a list of proxy exceptions.
 */
export const isPlainHost = (host: string): boolean => /^[a-z0-9_][a-z0-9._-]*$/i.test(host) || isIP(host.replace(/^\[|\]$/g, "")) === 6;

/** localhost, *.localhost, 127.0.0.0/8 and ::1. */
export function isLoopbackHost(host: string): boolean {
  const h = normHost(host);
  if (!isPlainHost(h)) return false;
  if (h === "localhost" || h.endsWith(".localhost") || h === "::1") return true;
  const v4 = ipv4(h) ?? mappedV4(h);
  return !!v4 && v4[0] === 127;
}

/**
 * Addresses a page must never reach from the tool: link-local (cloud metadata lives at
 * 169.254.169.254), unspecified, and the metadata host names. Refused even when listed.
 */
export function isForbiddenHost(host: string): boolean {
  const h = normHost(host);
  if (h === "metadata.google.internal" || h === "metadata" || h === "0.0.0.0" || h === "::") return true;
  const v4 = ipv4(h) ?? mappedV4(h);
  if (v4) return (v4[0] === 169 && v4[1] === 254) || v4[0] === 0;
  return /^fe[89ab][0-9a-f]?:/.test(h); // fe80::/10
}

/** Private-network literals (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7). */
export function isPrivateHost(host: string): boolean {
  const h = normHost(host);
  const v4 = ipv4(h) ?? mappedV4(h);
  if (v4) {
    const [a, b] = v4;
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return /^f[cd][0-9a-f]{0,2}:/.test(h);
}

/** May the tool open this host as the page (top-level navigation, including redirects)? */
export function hostAllowed(host: string, listed: string[] = envHosts()): boolean {
  const h = normHost(host);
  if (isForbiddenHost(h) || !isPlainHost(h)) return false;
  return isLoopbackHost(h) || listed.includes(h);
}

/**
 * May a page load this http(s) resource (image, script, font, fetch)? Public hosts are allowed
 * so pages that use a CDN or web fonts still render; private-network and link-local literals are
 * not, unless the host is loopback or listed. This checks the name only; resolvesToRefused looks
 * up where a name leads.
 */
export function subresourceAllowed(host: string, listed: string[] = envHosts()): boolean {
  const h = normHost(host);
  if (isForbiddenHost(h) || !isPlainHost(h)) return false;
  if (isLoopbackHost(h) || listed.includes(h)) return true;
  return !isPrivateHost(h);
}

/** The addresses a host name resolves to. */
export type HostResolver = (host: string) => Promise<string[]>;

const systemResolver: HostResolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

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
export async function resolvesToRefused(host: string, listed: string[] = envHosts(), resolve: HostResolver = systemResolver): Promise<boolean> {
  const h = normHost(host);
  if (isLoopbackHost(h) || listed.includes(h) || isIP(h)) return false;
  let addresses: string[];
  try {
    addresses = await resolve(h);
  } catch {
    return false;
  }
  return addresses.some(refusedAddress);
}

/** An address a public name may not lead to: private network, link-local or unspecified. */
export function refusedAddress(address: string): boolean {
  return isForbiddenHost(address) || isPrivateHost(address);
}

/**
 * Is this a host whose resources the MCP server fetches with a pinned connection (pinnedFetcher)?
 * Every public name. Loopback names and listed hosts are trusted by name, and address literals were
 * checked as written, so neither needs it.
 */
export function pinsHost(host: string, listed: string[] = envHosts()): boolean {
  const h = normHost(host);
  return !isLoopbackHost(h) && !listed.includes(h) && !isIP(h);
}

/** Hosts of this computer in the form a proxy bypass list takes. */
export const LOCAL_HOSTS: readonly string[] = ["localhost", ".localhost", "127.0.0.1", "[::1]"];

/** The hosts a browser may connect to by itself under the MCP policy: this computer and the listed ones. */
export const directHosts = (listed: string[] = envHosts()): string[] => [...LOCAL_HOSTS, ...listed.filter((h) => isPlainHost(h) && !isForbiddenHost(h)).map((h) => (isIP(h) === 6 ? `[${h}]` : h))];

/** Path segments and file names that usually hold secrets. */
const SENSITIVE_SEGMENT = /^(\.env(rc)?([^a-z].*)?|\.git|\.ssh|\.aws|\.azure|\.gnupg|\.docker|\.kube|\.npmrc|\.pypirc|\.netrc|\.git-credentials)$/i;
const SENSITIVE_FILE = /(\.(env|pem|key|p12|pfx|keystore|jks)$)|^\.?credentials\.json$|^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i;

/** True when a path has a segment like .env, .git or .ssh, or names a key file. */
export function isSensitivePath(p: string): boolean {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.some((s) => SENSITIVE_SEGMENT.test(s)) || SENSITIVE_FILE.test(parts[parts.length - 1] ?? "");
}

/** Roots from the env var (platform path delimiter). */
export function envRoots(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env[ALLOW_ENV];
  return raw ? raw.split(delimiter).map((s) => s.trim()).filter(Boolean) : [];
}

/** realpath that also works for paths that do not exist yet: resolve the deepest existing parent. */
function realpathLoose(p: string): string {
  let cur = resolve(p);
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const up = dirname(cur);
    if (up === cur) break; // reached the root
    tail.unshift(parse(cur).base);
    cur = up;
  }
  let real: string;
  try {
    real = realpathSync.native(cur);
  } catch {
    real = cur;
  }
  return tail.length ? join(real, ...tail) : real;
}

/** True when child is root itself or sits below it. Case-insensitive on Windows. */
function isInside(child: string, root: string): boolean {
  const norm = (s: string) => (process.platform === "win32" ? s.toLowerCase() : s);
  const rel = relative(norm(root), norm(child));
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel) && !rel.split(sep).includes(".."));
}

const isUnc = (p: string) => /^[\\/]{2}/.test(p); // \\server\share, //server/share, \\?\C:\ ...

/**
 * Said for network paths, which are refused even inside a folder that DESIGN_INSPECTOR_ALLOW_PATHS
 * lists. In a project on a network path (a share, a WSL folder opened from Windows) every file is one.
 */
function networkHint(baseDir = process.cwd()): string {
  return isUnc(realpathLoose(baseDir))
    ? "Network paths are never opened, and the project folder is on one: open the project from a local folder."
    : "Network paths are never opened: copy the file into the project folder.";
}

function allowHint(): string {
  return `To allow it, add its folder to ${ALLOW_ENV} (separate several with "${delimiter}").`;
}

/**
 * Windows drops dots and spaces at the end of a name and reads "name:stream" as a part of the file,
 * so ".env " opens .env and "link." follows the link, while neither is what the checks below read.
 */
const renamedByWindows = (name: string): boolean => name !== "." && name !== ".." && (/[. ]$/.test(name) || name.includes(":"));

/**
 * Resolve `path` (relative to baseDir) through symlinks and return the real absolute path.
 * Throws a plain Error when it lands outside baseDir and every extra root, or is a UNC path.
 */
export function confinePath(path: string, opts: ConfineOptions = {}): string {
  if (typeof path !== "string" || path === "" || path.includes("\0")) {
    throw new Error("Refused: the path is empty or contains a NUL byte.");
  }
  // A picture or an address given where a file name belongs: say that, not a rule about names.
  const scheme = /^(data|https?):/i.exec(path)?.[1]?.toLowerCase();
  if (scheme) {
    throw new Error(`Refused a ${scheme}: address where a file is needed. Save the image as a file in the project folder and pass its path.`);
  }
  if (isUnc(path)) {
    throw new Error(`Refused network/UNC path "${path}". ${networkHint(opts.baseDir)}`);
  }
  if (process.platform === "win32" && path.replace(/^[a-z]:(?=[\\/])/i, "").split(/[\\/]+/).some(renamedByWindows)) {
    throw new Error(`Refused "${path}": a file or folder name in it ends in a dot or a space, or holds a colon. Windows opens another file for such a name than the one it says.`);
  }
  const baseDir = resolve(opts.baseDir ?? process.cwd());
  const roots = [baseDir, ...(opts.extraRoots ?? []), ...envRoots()].map((r) => resolve(r));
  const real = realpathLoose(resolve(baseDir, path));
  if (isUnc(real)) {
    throw new Error(`Refused "${path}": it resolves to a network/UNC location (${real}). ${networkHint(baseDir)}`);
  }
  // Compare against the real form of each root so a symlinked project folder still works.
  if (!roots.some((r) => isInside(real, realpathLoose(r)))) {
    throw new Error(`Refused "${path}": it resolves to ${real}, outside the project folder (${baseDir}). ${allowHint()}`);
  }
  if (opts.denySensitive) {
    const inside = roots.map((r) => realpathLoose(r)).find((r) => isInside(real, r)) ?? baseDir;
    if (isSensitivePath(relative(inside, real))) {
      throw new Error(
        `Refused "${path}": files such as .env, .git, SSH keys and *.pem usually hold secrets, so design-inspector does not open them. ` +
          "Pass a design image or an HTML page instead.",
      );
    }
  }
  return real;
}

/**
 * How many cuts splitPageSuffix tries. Each is a file lookup that blocks the MCP server, and a real
 * path holds only a few of these characters.
 */
const MAX_CUTS = 20;

/**
 * Split a local page path from its "?query" or "#/route". A # is legal in file and folder names, so
 * the whole string is tried first, then each cut from the left: the first that leaves an existing
 * file wins, else the first that leaves an .html name (a missing page, whose error then names the
 * file without the query). No cut fits: no suffix.
 */
export function splitPageSuffix(raw: string, base: string): { path: string; suffix: string } {
  const whole = { path: raw, suffix: "" };
  // A UNC path is refused or left alone by the callers: looking it up would already contact the server.
  if (isUnc(raw) || existsSync(resolve(base, raw))) return whole;
  const cuts = [...raw.matchAll(/[?#]/g)].slice(0, MAX_CUTS).map((m) => ({ path: raw.slice(0, m.index), suffix: raw.slice(m.index) })).filter((c) => c.path);
  const isFile = (p: string) => existsSync(p) && statSync(p).isFile();
  return cuts.find((c) => isFile(resolve(base, c.path))) ?? cuts.find((c) => /\.x?html?$/i.test(c.path)) ?? whole;
}

/**
 * Confine a URL or path. http(s) is returned untouched (or host-checked with restrictHosts); file: URLs and plain local
 * paths (including Windows drive paths) go through confinePath. Anything else is refused.
 * A file: URL, or a path with a ?query or #hash, comes back as a file: URL of the real path that keeps them.
 */
export function confineUrl(url: string, opts: ConfineOptions = {}): string {
  const text = String(url ?? "").trim();
  if (!text) throw new Error("Refused: the URL is empty.");
  // "C:\x" and "C:/x" look like a scheme to URL(); treat drive letters as plain paths first.
  if (/^[a-zA-Z]:[\\/]/.test(text) || !/^[a-zA-Z][a-zA-Z0-9+.-]+:/.test(text)) {
    const { path, suffix } = splitPageSuffix(text, opts.baseDir ?? process.cwd());
    const real = confinePath(path, opts);
    return suffix ? new URL(pathToFileURL(real).href + suffix).href : real;
  }
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new Error(`Refused "${redactUrl(text)}": not a valid URL or path.`);
  }
  if (u.protocol === "http:" || u.protocol === "https:") {
    if (opts.restrictHosts && !hostAllowed(u.hostname)) {
      throw new Error(
        isForbiddenHost(u.hostname)
          ? `Refused "${redactUrl(text)}": ${u.hostname} is a link-local or cloud-metadata address, which design-inspector never opens.`
          : `Refused "${redactUrl(text)}": in Claude Code, design-inspector only opens local dev servers (localhost, 127.0.0.1, ::1). ` +
              `If you own ${u.hostname} and want it checked, add it to ${ALLOW_HOSTS_ENV} (comma separated).`,
      );
    }
    return text;
  }
  if (u.protocol !== "file:") {
    throw new Error(`Refused "${redactUrl(text)}": only http(s) URLs, file: URLs and local paths are allowed (got ${u.protocol}).`);
  }
  if (u.hostname !== "" && u.hostname.toLowerCase() !== "localhost") {
    throw new Error(`Refused file URL with host "${u.hostname}" (network file share). ${networkHint(opts.baseDir)}`);
  }
  let local: string;
  try {
    local = fileURLToPath(u);
  } catch (err) {
    throw new Error(`Refused "${redactUrl(text)}": ${(err as Error).message}`);
  }
  const real = confinePath(local, opts);
  const out = pathToFileURL(real);
  out.search = u.search;
  out.hash = u.hash;
  return out.href;
}
