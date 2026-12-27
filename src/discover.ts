// Discovery helpers: find likely design images and running dev servers for a project folder.
// Everything is read-only and stays inside baseDir (servers: localhost probes only).
import { readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { isTurned } from "./compare.js";

// ---------------------------------------------------------------- images

export interface SuggestedViewport {
  width: number;
  height: number;
  fullPage: boolean;
}
export interface ImageCandidate {
  path: string; // absolute
  relPath: string; // relative to baseDir, forward slashes
  width: number;
  height: number;
  likelyRetina: boolean;
  suggestedViewport: SuggestedViewport;
  score: number;
}

// Dependency, build-output and cache folders: lots of small images, never the design.
const SKIP_DIRS = new Set([
  "node_modules", "dist", ".git", ".design-inspector", ".next", ".nuxt", ".svelte-kit", ".output", ".cache", ".turbo",
  ".parcel-cache", ".vercel", ".angular", "build", "out", "coverage", "storybook-static", "__pycache__",
]);
const IMAGE_RE = /\.(png|jpe?g|webp)$/i;
const MAX_DEPTH = 4;
const MAX_ENTRIES = 5000; // hard stop so a huge tree cannot stall the tool
const MAX_METADATA = 200; // sharp metadata calls per search
const MAX_RESULTS = 8; // images returned

const NAME_HINTS = /design|mock|reference|figma|screen|wireframe|comp\b|landing|home|page/i;
const FOLDER_HINTS = /^(designs?|mock-?ups?|assets|reference|references|screens|screenshots|figma|comps?|images?)$/i;
const BAD_NAME = /icon|logo|favicon|sprite|avatar|thumb|badge|emoji|cursor/i;

// Widths that are normal 1x viewport widths (never treated as retina) and 2x/3x exports.
const ONE_X = new Set([1024, 1280, 1366, 1440, 1536, 1600, 1680, 1920]);
const TWO_X = new Set([720, 750, 780, 786, 824, 828, 856, 1640, 1668, 2048, 2560, 2732, 2880, 3072, 3840]);
const THREE_X = new Set([1080, 1125, 1170, 1179, 1242, 1284, 1290]);

/** Suggest a viewport from pixel size: undo likely retina scale, full page when the image is tall. */
export function suggestViewport(width: number, height: number): { likelyRetina: boolean; suggestedViewport: SuggestedViewport } {
  let scale = 1;
  if (!ONE_X.has(width)) {
    if (THREE_X.has(width)) scale = 3;
    else if (TWO_X.has(width)) scale = 2;
  }
  const w = Math.round(width / scale);
  const h = Math.round(height / scale);
  const phone = w <= 480;
  const fullPage = h > (phone ? 1000 : 1100);
  return {
    likelyRetina: scale > 1,
    // For full-page designs the viewport height is a typical screen, not the whole image.
    suggestedViewport: { width: w, height: fullPage ? (phone ? 844 : 900) : h, fullPage },
  };
}

function scoreImage(rel: string, w: number, h: number, mtimeMs: number): number {
  const parts = rel.split("/");
  const file = parts[parts.length - 1];
  const folders = parts.slice(0, -1);
  let s = 0;
  if (NAME_HINTS.test(file)) s += 3;
  if (folders.some((f) => FOLDER_HINTS.test(f))) s += 2;
  if (BAD_NAME.test(file)) s -= 6;
  if (folders.some((f) => /^(icons?|logos?|sprites?|favicons?)$/i.test(f))) s -= 4;
  const ageDays = (Date.now() - mtimeMs) / 86_400_000;
  if (ageDays <= 7) s += 2;
  else if (ageDays <= 30) s += 1;
  // Plausible page: wide enough, not a thin strip, not tiny.
  const aspect = h / w;
  if (w >= 320 && aspect >= 0.3 && aspect <= 8) s += 2;
  if (w < 200 || h < 200) s -= 4;
  else if (w === h && w <= 512) s -= 2; // small square: almost always an icon
  return s;
}

/**
 * Find up to 8 images in baseDir that look like design references, best first.
 * When `info` is given, info.truncated is set to true if a search limit was hit (too many
 * folder entries or image files) or more than 8 images qualified, so an empty or short list is not
 * proof there is no design. info.found is how many qualified.
 */
export async function findImages(baseDir: string, info?: { truncated?: boolean; found?: number }): Promise<ImageCandidate[]> {
  const root = resolve(baseDir);
  const files: { abs: string; rel: string }[] = [];
  let seen = 0;
  if (info) info.truncated = false;

  // Level by level: one huge folder must not use up the limit before the folders beside it are read.
  const folders = [{ dir: root, depth: 0 }];
  walk: for (let i = 0; i < folders.length; i++) {
    const { dir, depth } = folders[i];
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (++seen > MAX_ENTRIES) {
        if (info) info.truncated = true;
        break walk;
      }
      const abs = join(dir, e.name);
      // Symlinks are not followed: they could lead outside baseDir.
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIP_DIRS.has(e.name)) folders.push({ dir: abs, depth: depth + 1 });
      } else if (e.isFile() && IMAGE_RE.test(e.name)) {
        files.push({ abs, rel: relative(root, abs).split("\\").join("/") });
      }
    }
  }

  const out: ImageCandidate[] = [];
  // The metadata cap must not cut by walk order: rank by file and folder name first (no I/O), so a
  // design folder is looked at even when a big image folder is walked before it.
  const nameRank = (rel: string) => scoreImage(rel, 1000, 700, 0);
  files.sort((a, b) => nameRank(b.rel) - nameRank(a.rel));
  if (info && files.length > MAX_METADATA) info.truncated = true;
  for (const f of files.slice(0, MAX_METADATA)) {
    try {
      const [meta, st] = await Promise.all([sharp(f.abs).metadata(), stat(f.abs)]); // metadata only, no pixel decode
      if (!meta.width || !meta.height) continue;
      const { width, height } = isTurned(meta) ? meta.autoOrient : { width: meta.width, height: meta.height };
      const score = scoreImage(f.rel, width, height, st.mtimeMs);
      if (score <= 0) continue; // icons, tiny images and the like
      out.push({ path: f.abs, relPath: f.rel, width, height, ...suggestViewport(width, height), score });
    } catch {
      // unreadable or corrupt image: skip it
    }
  }
  out.sort((a, b) => b.score - a.score || a.relPath.localeCompare(b.relPath));
  if (info) {
    info.found = out.length;
    if (out.length > MAX_RESULTS) info.truncated = true;
  }
  return out.slice(0, MAX_RESULTS);
}

// ---------------------------------------------------------------- servers

export type Confidence = "high" | "medium" | "low";
export interface ServerCandidate {
  kind: "http" | "file";
  url: string;
  port?: number;
  running: boolean;
  status?: number;
  title?: string;
  framework?: string;
  source: string; // where the guess came from
  confidence: Confidence;
  /** What to know before opening it (https, or no answer yet). */
  note?: string;
}
export interface FindServersResult {
  servers: ServerCandidate[];
  /** Set when nothing is running and package.json has a dev/start script. */
  startCommand?: string;
}
export interface FindServersOptions {
  probeTimeoutMs?: number; // default 1500, for the response headers to arrive
  /** Extra ports to try (tests, callers that know better). */
  extraPorts?: number[];
}

interface PortGuess {
  port: number;
  source: string;
  framework?: string;
  strong: boolean; // came from this project's own files, not a generic default
  explicit?: boolean; // a port someone wrote down (script, env, config), beats a framework default
  serves?: boolean; // written down for the dev server itself, not for another script (a tunnel, a database)
}

// dependency name -> [framework, default port]
const FRAMEWORKS: [string, string, number][] = [
  ["next", "Next.js", 3000],
  ["nuxt", "Nuxt", 3000],
  ["react-scripts", "Create React App", 3000],
  ["@remix-run/dev", "Remix", 3000],
  ["vite", "Vite", 5173],
  ["@sveltejs/kit", "SvelteKit", 5173],
  ["astro", "Astro", 4321],
  ["@angular/cli", "Angular", 4200],
  ["webpack-dev-server", "webpack", 8080],
  ["@vue/cli-service", "Vue CLI", 8080],
  ["gatsby", "Gatsby", 8000],
  ["parcel", "Parcel", 1234],
  ["storybook", "Storybook", 6006],
  ["@11ty/eleventy", "Eleventy", 8080],
  ["live-server", "live-server", 8080],
  ["http-server", "http-server", 8080],
  ["serve", "serve", 3000],
];
const GENERIC_PORTS = [3000, 5173, 4321, 8080, 4200];
/** Scripts that start the project's web server, the first choice first. */
const SERVER_SCRIPTS = ["dev", "start", "serve", "preview"];

async function readText(p: string, max = 200_000): Promise<string | undefined> {
  try {
    return (await readFile(p, "utf8")).slice(0, max);
  } catch {
    return undefined;
  }
}

function portIn(text: string, re: RegExp): number | undefined {
  const m = re.exec(text);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 65535 ? n : undefined;
}

function packageManager(baseDir: string): string {
  if (existsSync(join(baseDir, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(baseDir, "yarn.lock"))) return "yarn";
  if (existsSync(join(baseDir, "bun.lockb")) || existsSync(join(baseDir, "bun.lock"))) return "bun";
  return "npm";
}

/** What a probe found. Without a status: the port took the connection but sent no answer in time. */
interface Hit {
  scheme: "http" | "https";
  status?: number;
  title?: string;
}

/**
 * Probe one localhost address. Resolves null when nothing listens there, or nothing that speaks
 * http or https.
 */
function probe(host: "127.0.0.1" | "::1", port: number, timeoutMs: number, scheme: Hit["scheme"] = "http"): Promise<Hit | null> {
  return new Promise((done) => {
    let finished = false;
    let connected = false;
    const finish = (v: Hit | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      req.destroy();
      done(v);
    };
    // A dev server's certificate is self-signed; only this machine's own addresses are probed.
    // agent false: a connection kept open by an earlier probe would never report `connect` below.
    const options = { host, port, path: "/", method: "GET", headers: { accept: "text/html,*/*" }, rejectUnauthorized: false, agent: false };
    const req = (scheme === "https" ? https : http).request(options, (res) => {
      // Headers arrived: the server is running. Give the body only a short wait, for the title.
      clearTimeout(timer);
      timer = setTimeout(() => finish({ scheme, status: res.statusCode ?? 0 }), 300);
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => {
        body += c;
        if (body.length > 32_768 || /<\/title>/i.test(body)) finish({ scheme, status: res.statusCode ?? 0, title: titleOf(body) });
      });
      res.on("end", () => finish({ scheme, status: res.statusCode ?? 0, title: titleOf(body) }));
      res.on("error", () => finish({ scheme, status: res.statusCode ?? 0 }));
    });
    // A server that compiles its first page takes the connection long before it answers.
    let timer = setTimeout(() => finish(connected ? { scheme } : null), timeoutMs);
    req.on("socket", (s) => s.once(scheme === "https" ? "secureConnect" : "connect", () => (connected = true)));
    // An https server drops a plain http request right after the connection: ask again over https.
    req.on("error", () => {
      if (finished || !connected || scheme === "https") return finish(null);
      clearTimeout(timer);
      void probe(host, port, timeoutMs, "https").then(finish);
    });
    req.end();
  });
}

function titleOf(html: string): string | undefined {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const t = m?.[1].replace(/\s+/g, " ").trim().slice(0, 120);
  return t || undefined;
}

/** Guess where the project's dev server lives and check which guesses actually answer. */
export async function findServers(baseDir: string, opts: FindServersOptions = {}): Promise<FindServersResult> {
  const root = resolve(baseDir);
  const timeout = opts.probeTimeoutMs ?? 1500;
  const guesses = new Map<number, PortGuess>();
  const add = (g: PortGuess) => {
    const old = guesses.get(g.port);
    // keep the strongest evidence per port, but remember a framework name and `serves` once seen
    const best = !old || (g.strong && !old.strong) || (g.explicit && !old.explicit) ? g : old;
    guesses.set(g.port, { ...best, framework: best.framework ?? g.framework ?? old?.framework, serves: g.serves || old?.serves });
  };

  let scripts: Record<string, string> = {};
  const pkgText = await readText(join(root, "package.json"));
  let hasPkg = false;
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText) as { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      hasPkg = true;
      // Values that are not text (a comment as an array, null) are no commands.
      scripts = Object.fromEntries(Object.entries(pkg.scripts ?? {}).filter(([, cmd]) => typeof cmd === "string"));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      for (const [dep, name, port] of FRAMEWORKS) {
        if (dep in deps) add({ port, source: `package.json dependency ${dep}`, framework: name, strong: true });
      }
      // explicit ports in scripts: --port 4000, -p 4000, PORT=4000, and serve's --listen 4000 / -l 4000
      // Every port of a script: one script can start an API and the web server together.
      for (const [sname, cmd] of Object.entries(scripts)) {
        for (const [flag] of cmd.matchAll(/(?:--port[= ]|\s-p[= ]|\bPORT=|--listen[= ]|\s-l[= ])\s*\d{2,5}\b/g)) {
          const p = portIn(flag, /(\d+)$/);
          if (p) add({ port: p, source: `package.json script "${sname}"`, strong: true, explicit: true, serves: SERVER_SCRIPTS.includes(sname) });
        }
      }
    } catch {
      // broken package.json: fall through to generic guesses
    }
  }

  // Ports from .env files and common framework config files (regex, never executed).
  for (const f of [".env", ".env.local", ".env.development"]) {
    const t = await readText(join(root, f), 20_000);
    const p = t && portIn(t, /^\s*(?:VITE_)?PORT\s*=\s*["']?(\d{2,5})/m);
    if (p) add({ port: p, source: f, strong: true, explicit: true, serves: true });
  }
  for (const f of ["vite.config.ts", "vite.config.js", "vite.config.mjs", "astro.config.mjs", "astro.config.ts", "nuxt.config.ts", "angular.json", "webpack.config.js"]) {
    const t = await readText(join(root, f), 50_000);
    const p = t && portIn(t, /["']?\bport["']?\s*:\s*(\d{2,5})/);
    if (p) add({ port: p, source: f, strong: true, explicit: true, serves: true });
  }

  for (const p of GENERIC_PORTS) add({ port: p, source: "common default port", strong: false });
  for (const p of opts.extraPorts ?? []) add({ port: p, source: "caller-supplied port", strong: true, explicit: true, serves: true });

  const servers: ServerCandidate[] = [];

  // A static index.html opens fine as file://, no server needed.
  for (const rel of ["index.html", "dist/index.html", "build/index.html", "public/index.html"]) {
    const abs = join(root, rel);
    if (existsSync(abs)) {
      servers.push({ kind: "file", url: pathToFileURL(abs).href, running: true, source: rel, confidence: rel === "index.html" ? "medium" : "low" });
      break;
    }
  }

  // Localhost-only probes (127.0.0.1 and ::1), all in parallel. Cap the number of ports.
  const ports = [...guesses.values()].sort((a, b) => Number(!!b.explicit) - Number(!!a.explicit) || Number(b.strong) - Number(a.strong)).slice(0, 16);
  const probed = await Promise.all(
    ports.map(async (g) => {
      const [v4, v6] = await Promise.all([probe("127.0.0.1", g.port, timeout), probe("::1", g.port, timeout)]);
      // One that answered beats one that only took the connection.
      const useV4 = v4 && (v4.status !== undefined || v6?.status === undefined);
      return { g, hit: useV4 ? v4 : v6, host: useV4 ? "127.0.0.1" : "[::1]" };
    }),
  );
  for (const { g, hit, host } of probed) {
    if (!hit) continue;
    const answered = hit.status !== undefined;
    // A silent listener can be any program, unless the port was written down for the dev server.
    // Then no start command is offered: that port is taken, so the script could not serve there.
    if (!answered && !g.serves) continue;
    const notes = [
      ...(answered ? [] : ["listening, but did not answer yet: it may still be compiling"]),
      ...(hit.scheme === "https" ? ["for a self-signed certificate pass ignoreHTTPSErrors"] : []),
    ];
    servers.push({
      kind: "http",
      url: `${hit.scheme}://${host}:${g.port}/`,
      port: g.port,
      running: true,
      status: hit.status,
      title: hit.title,
      framework: g.framework,
      source: g.source,
      // Something answered. It is only "high" when this project's own files named the port.
      confidence: g.strong && hasPkg && answered ? "high" : g.strong ? "medium" : "low",
      ...(notes.length ? { note: notes.join("; ") } : {}),
    });
  }
  servers.sort((a, b) => ["high", "medium", "low"].indexOf(a.confidence) - ["high", "medium", "low"].indexOf(b.confidence));

  const result: FindServersResult = { servers };
  if (!servers.some((s) => s.kind === "http")) {
    const name = SERVER_SCRIPTS.find((n) => scripts[n]);
    if (name) {
      const pm = packageManager(root);
      result.startCommand = name === "start" && pm === "npm" ? "npm start" : `${pm} run ${name}`;
      // Not running yet: list the best guess so callers know which URL to wait for.
      const best = ports[0];
      if (best) servers.push({ kind: "http", url: `http://localhost:${best.port}/`, port: best.port, running: false, framework: best.framework, source: best.source, confidence: best.strong ? "medium" : "low" });
    }
  }
  return result;
}
