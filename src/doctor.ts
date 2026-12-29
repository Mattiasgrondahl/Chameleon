// Setup check shared by the `doctor` CLI command and the check_setup MCP tool.
// Each check says pass or fail and, on failure, one plain fix. It makes no lasting change: the
// base directory check writes a tiny temp file (and may create .design-inspector for it) and
// removes both again. It also starts and closes a headless browser.
import { existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { lstat, mkdir, rm, rmdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// capture.js imports playwright; loaded lazily in checkBrowser so doctor still runs without it.

export interface DoctorCheck {
  name: string;
  ok: boolean;
  /** What was found, one short line. */
  detail: string;
  /** What to do about it. Present only when ok is false. */
  fix?: string;
}

export interface DoctorResult {
  ok: boolean;
  checks: DoctorCheck[];
}

export interface DoctorOptions {
  /** Folder that reports are written under. Default process.cwd(). */
  baseDir?: string;
  /** Browser launch limit in ms. Default 10000. */
  browserTimeoutMs?: number;
}

/** Package root: src/ and dist/ both sit one level below it. */
const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Read the package.json of this tool. Returns {} when it cannot be read. */
export function readOwnPackage(): { version?: string; dependencies?: Record<string, string> } {
  try {
    return JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8"));
  } catch {
    return {};
  }
}

function checkNode(): DoctorCheck {
  const need = readOwnPackage() as { engines?: { node?: string } };
  const min = (need.engines?.node ?? ">=20.10.0").replace(/^[^\d]*/, "");
  const [a = 0, b = 0] = min.split(".").map(Number);
  const [major, minor] = process.versions.node.split(".").map(Number);
  const ok = major > a || (major === a && minor >= b);
  return ok
    ? { name: "Node version", ok, detail: `Node ${process.versions.node}` }
    : { name: "Node version", ok, detail: `Node ${process.versions.node}, need ${min} or newer`, fix: `Install Node ${min} or newer from nodejs.org.` };
}

function checkDist(): DoctorCheck {
  // `design-inspector mcp` and the plugin run dist/cli.js, so it must exist.
  const ok = existsSync(join(PACKAGE_ROOT, "dist", "cli.js"));
  return ok
    ? { name: "Built files", ok, detail: "dist/cli.js found" }
    : { name: "Built files", ok, detail: "dist/cli.js is missing", fix: "Run `npm run build` in the design-inspector folder." };
}

function checkPlaywrightVersion(): DoctorCheck {
  const wanted = readOwnPackage().dependencies?.playwright;
  let installed: string | undefined;
  try {
    installed = (createRequire(import.meta.url)("playwright/package.json") as { version?: string }).version;
  } catch {
    /* handled below */
  }
  if (!installed) {
    return { name: "Playwright version", ok: false, detail: "playwright is not installed", fix: "Run `npm ci` in the design-inspector folder." };
  }
  if (wanted && wanted !== installed) {
    return {
      name: "Playwright version",
      ok: false,
      detail: `installed ${installed}, package.json asks for ${wanted}`,
      fix: "Run `npm install` in the design-inspector folder so the versions match.",
    };
  }
  return { name: "Playwright version", ok: true, detail: `playwright ${installed}` };
}

/** A browser that starts for the first time on a slow or busy computer can need well over 10 s. */
const BROWSER_WAIT_MS = 30_000;

async function checkBrowser(timeoutMs: number): Promise<DoctorCheck> {
  const name = "Browser";
  let timer: NodeJS.Timeout | undefined;
  let launchBrowser: typeof import("./capture.js").launchBrowser;
  try {
    ({ launchBrowser } = await import("./capture.js"));
  } catch {
    return { name, ok: false, detail: "the browser library (playwright) could not be loaded", fix: "Run `npm ci` in the design-inspector folder." };
  }
  const launching = launchBrowser("auto", { timeoutMs });
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    const got = await Promise.race([launching, timeout]);
    if (got === "timeout") {
      // A launch that finishes after the limit must still be closed, or it leaks a process.
      launching.then((b) => b.close()).catch(() => undefined);
      return {
        name,
        ok: false,
        detail: `no browser started within ${timeoutMs >= 1000 ? `${Math.round(timeoutMs / 100) / 10} s` : `${timeoutMs} ms`}`,
        fix: "Install Google Chrome or Microsoft Edge, or run `npx playwright install chromium --no-shell`. Close other heavy programs and try again.",
      };
    }
    await got.close().catch(() => undefined);
    return { name, ok: true, detail: "a headless browser started and closed" };
  } catch (err) {
    // launchBrowser puts the fix on the first line; the raw launch errors follow it.
    const first = (err instanceof Error ? err.message : String(err)).split("\n")[0];
    return { name, ok: false, detail: "no browser could be started", fix: first };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function checkBaseDir(baseDir: string): Promise<DoctorCheck> {
  const name = "Report folder";
  const folder = join(baseDir, ".design-inspector");
  // A random name, created exclusively: an existing file or link of that name is never written through.
  const probe = join(folder, `.doctor-${process.pid}-${randomBytes(6).toString("hex")}.tmp`);
  // Never create a missing project folder (mkdir recursive would leave its parents behind).
  if (!existsSync(baseDir)) {
    return { name, ok: false, detail: `${baseDir} does not exist`, fix: "Start from an existing project folder, or set DESIGN_INSPECTOR_BASE_DIR to one." };
  }
  // The same rule as the inspections: reports go only to a real folder, never through a link.
  const entry = await lstat(folder).catch(() => undefined);
  if (entry && (entry.isSymbolicLink() || !entry.isDirectory())) {
    return {
      name,
      ok: false,
      detail: `.design-inspector in ${baseDir} is ${entry.isSymbolicLink() ? "a link (symlink or junction)" : "not a folder"}`,
      fix: "Remove or rename it; reports are written only to a real .design-inspector folder.",
    };
  }
  let wrote = false;
  try {
    if (!entry) await mkdir(folder);
    await writeFile(probe, "ok", { flag: "wx" });
    wrote = true;
    return { name, ok: true, detail: `${baseDir} is writable` };
  } catch (err) {
    return {
      name,
      ok: false,
      detail: `cannot write in ${baseDir}: ${(err as Error).message.split("\n")[0]}`,
      fix: "Start from a folder you can write to, or set DESIGN_INSPECTOR_BASE_DIR to one.",
    };
  } finally {
    // Only what this check created: its own probe file, and the folder if it was not there before
    // (rmdir removes an empty folder only, never a tree).
    if (wrote) await rm(probe, { force: true }).catch(() => undefined);
    if (!entry) await rmdir(folder).catch(() => undefined);
  }
}

/** Run every check. Never throws: a failing check is reported, not raised. */
export async function runDoctor(opts: DoctorOptions = {}): Promise<DoctorResult> {
  const baseDir = opts.baseDir ?? process.cwd();
  const checks = [
    checkNode(),
    checkDist(),
    checkPlaywrightVersion(),
    await checkBaseDir(baseDir),
    await checkBrowser(opts.browserTimeoutMs ?? BROWSER_WAIT_MS),
  ];
  return { ok: checks.every((c) => c.ok), checks };
}

/** Plain text for the terminal. */
export function formatDoctor(r: DoctorResult): string {
  const lines = r.checks.map((c) => `${c.ok ? "PASS" : "FAIL"}  ${c.name}: ${c.detail}${c.ok ? "" : `\n      Fix: ${c.fix}`}`);
  lines.push(r.ok ? "\nAll checks passed." : "\nSome checks failed. Fix them in the order shown, then run doctor again.");
  return lines.join("\n");
}
