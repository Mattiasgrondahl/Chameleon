import { lstatSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer, type RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { cleanPageText, closeSharedBrowser, COLOR_SCHEME_VALUES, redactText, WAIT_UNTIL_VALUES } from "./capture.js";
import { plainText } from "./errors.js";
import { confinePath, confineUrl, directHosts, hostAllowed, isLoopbackHost, pinsHost, refusedAddress, resolvesToRefused, subresourceAllowed } from "./confine.js";
import { pinnedFetcher } from "./pinned.js";
import { formatDoctor, readOwnPackage, runDoctor } from "./doctor.js";
import { closest, programName, typedReply } from "./front/specs.js";
import { findImages, findServers } from "./discover.js";
import { runInspection, type InspectOptions } from "./inspect.js";
import { agentOrder, compactResult, groupFindings, plainProblemsOf, UNTRUSTED_NOTE } from "./compact.js";
import { selectorTable } from "./selectors.js";
import type { Finding } from "./types.js";
import { compactDebug, debugDesign } from "./checks/debug.js";
import { readEvidence } from "./checks/evidence.js";
import type { CheckContext } from "./checks/page.js";
import { CHECKS, runCheck } from "./checks/run.js";
import { compactRewind } from "./rewind/run.js";

// Read from package.json so there is one place to bump.
const VERSION = readOwnPackage().version ?? "0.0.0";

/** What a check of a page or an image may read: the project, the plugin's examples and listed folders. */
const readRules = (baseDir: string | undefined) => ({ baseDir, extraRoots: [EXAMPLES_DIR], denySensitive: true, restrictHosts: true });

/** Largest viewport side accepted. A bigger one crashes the shared browser with an opaque error. */
const MAX_VIEWPORT = 10000;

/**
 * Finding groups returned by default (one group = the same problem on several elements). The
 * full list is in report.json. Fewer on a re-inspection: the agent already has the plan, and
 * what changed is in progress.
 */
const DEFAULT_MAX_FINDINGS = 10;
const DEFAULT_MAX_FINDINGS_AGAIN = 5;

// Schema text is loaded into every session that has the plugin: keep each description short.
const rect = z.object({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() });

const outDir = z.string().optional();
const common = {
  reference: z.string().describe("Design image, 1x."),
  masks: z.array(rect).optional(),
  threshold: z.number().min(0).max(1).optional(),
  outDir,
  maxIterations: z.number().int().min(1).max(50).optional().describe("Default 6."),
  reset: z.boolean().optional().describe("True on a task's first call."),
  includeImages: z.boolean().optional().describe("Costly."),
  referenceScale: z.number().min(1).max(8).optional().describe("2 or 3 for a 2x/3x export."),
  maxFindings: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    ,
};


/**
 * The schema as an agent reads it, shorter than the one that is enforced: limits a caller hardly
 * ever meets are left out (breaking one gets an error that names it), and a box or a try is told in words.
 */
export function leanSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const props = Object.entries((schema.properties ?? {}) as Record<string, Record<string, unknown>>).map(([name, p]) => {
    if (name === "masks") return [name, { type: "array", description: "[{x,y,width,height}] px to ignore." }];
    const { minimum: _a, maximum: _b, exclusiveMinimum: _c, maxLength: _d, maxItems: _e, additionalProperties: _f, propertyNames: _g, ...rest } = p;
    const items = rest.items as Record<string, unknown> | undefined;
    // "[{...}]" in the description says that these are objects.
    if (String(rest.description).startsWith("[{")) delete rest.items;
    else if (items) rest.items = items.type === "object" ? { type: "object" } : { type: items.type };
    // A list of values says the type by itself.
    if (rest.enum) delete rest.type;
    return [name, rest];
  });
  return { type: "object", properties: Object.fromEntries(props), ...((schema.required as string[] | undefined)?.length ? { required: schema.required } : {}) };
}

const LEAVE_MS = 5000;

/**
 * Marks that shape letters and emoji, as in Persian, Hindi, Hebrew and most emoji: a single one belongs to
 * the name, beside a letter of such a script or an emoji and never beside a Latin letter. So do the three flags that are spelled with tag letters.
 */
const SHAPING = /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}|(?<![\u061c\u200c-\u200f\ufe0e\ufe0f])(?:\ufe0f\u200d|[\u061c\u200c-\u200f\ufe0e\ufe0f])(?![\u061c\u200c-\u200f\ufe0e\ufe0f])/gu;
const SHAPED = /[\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]|(?!\p{Script=Latin})\p{L}/u;
/** Whether a file name holds characters that could make it read as something else than it is. */
export function hidesText(name: string): boolean {
  const rest = name
    .replace(SHAPING, (mark, at: number) => {
      const beside = [[...name.slice(Math.max(0, at - 2), at)].at(-1) ?? "", [...name.slice(at + mark.length, at + mark.length + 2)][0] ?? ""];
      return mark.length > 2 || (beside.some((c) => SHAPED.test(c)) && !beside.some((c) => /\p{Script=Latin}/u.test(c))) ? "" : mark;
    })
    .trim();
  return cleanPageText(rest) !== rest;
}

/** Serialise runs: one browser and one history file at a time. A call that was cancelled while it waited never starts. */
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const turn = (): Promise<T> => {
    if (signal?.aborted) throw new Error("The call was cancelled before it started.");
    return fn();
  };
  const run = queue.then(turn, turn);
  queue = run.catch(() => undefined);
  return run;
}

/** Options that carry the caller's cancel signal down to where the page is open. */
type Stoppable = InspectOptions & { signal?: AbortSignal };

/**
 * A tool's arguments, with nothing dropped in silence: a misspelled "colorScheme" would otherwise give an
 * answer about something that was never looked at. The refusal names the key, and the one probably meant.
 */
export function strictArguments<T extends z.ZodRawShape>(shape: T) {
  const names = Object.keys(shape);
  const lower = names.map((n) => n.toLowerCase());
  const meant = (key: string): string => {
    const near = closest(key, lower);
    return `"${key.slice(0, 60)}"${near ? ` (did you mean ${names[lower.indexOf(near)]}?)` : ""}`;
  };
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys"
        ? `Unknown argument: ${issue.keys.slice(0, 5).map(meant).join(", ")}${issue.keys.length > 5 ? ` and ${issue.keys.length - 5} more` : ""}. ${names.length ? `It takes: ${names.join(", ")}.` : "It takes none."}`
        : undefined,
  });
}

type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

/** An error as an answer: addresses redacted, and never long, though it may quote what the caller passed. */
const errorText = (err: unknown): string => plainText(redactText(err instanceof Error ? err.message : String(err)), 2100);

/**
 * The plugin's own examples folder (dist/ and src/ sit next to examples/). Read-only: it is
 * allowed as an extra root for reading so /design-inspector:example works in a plugin install,
 * where the plugin folder is not inside the project. Reports still go to the project.
 */
const EXAMPLES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "examples");

/** The project folder itself, also when it is reached through a link. */
function realBase(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

function lstatOrUndefined(p: string) {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
}

/**
 * The report folder for an MCP call: always inside the project's .design-inspector, also by
 * default. A symlink or junction at .design-inspector could point reports at other project files
 * (src/) or outside the project, and a custom outDir must not overwrite project files that happen
 * to be called report.html or history.json.
 */
export function confineReportDir(outDirArg: string | undefined, baseDir: string | undefined): string {
  const rootEntry = baseDir ? lstatOrUndefined(join(baseDir, ".design-inspector")) : undefined;
  if (rootEntry?.isSymbolicLink()) {
    throw new Error("Refused: .design-inspector is a link (symlink or junction). Reports are written only to a real .design-inspector folder in the project; remove the link.");
  }
  const reportRoot = confinePath(".design-inspector", { baseDir });
  if (outDirArg === undefined) return reportRoot;
  const refused = `Refused outDir "${outDirArg}": reports are written inside the project's .design-inspector folder only. Use a subfolder of it, or leave outDir out.`;
  let outDir: string;
  try {
    outDir = confinePath(outDirArg, { baseDir });
  } catch {
    // Its message advises DESIGN_INSPECTOR_ALLOW_PATHS, which never allows a report folder.
    throw new Error(refused);
  }
  const rel = relative(reportRoot, outDir);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(refused);
  return outDir;
}

/** File types a local page may have. Anything else (a .env, a source file) is refused as the page. */
const PAGE_EXT = /\.(html?|xhtml)$/i;

/**
 * Confine every input for the MCP tools (the CLI is not confined: it is the user's own command).
 * - Reads: the project folder, the plugin's examples and DESIGN_INSPECTOR_ALLOW_PATHS; never
 *   secret-looking files (.env, .git, keys).
 * - Pages: local dev servers only (localhost, 127.x, ::1) plus DESIGN_INSPECTOR_ALLOW_HOSTS, or an
 *   HTML file in the project. Redirects and iframes get the same check; images, scripts and fonts
 *   may come from public hosts but never from private-network or link-local addresses.
 * - Writes: only inside the project's .design-inspector folder.
 */
function confineOptions(o: InspectOptions): InspectOptions {
  const baseDir = o.baseDir;
  const read = readRules(baseDir);
  const url = o.url === undefined ? undefined : confinePage(o.url, baseDir);
  const outDir = confineReportDir(o.outDir, baseDir);
  // Skipping certificate checks is for a local dev server's self-signed cert only.
  if (o.ignoreHTTPSErrors && url && /^https:/i.test(url) && !isLoopbackHost(new URL(url).hostname)) {
    throw new Error("Refused ignoreHTTPSErrors: it is only for a local https dev server (localhost, 127.0.0.1, ::1). Fix the certificate of other hosts instead.");
  }
  return {
    ...o,
    reference: confinePath(o.reference, read),
    current: o.current === undefined ? undefined : confinePath(o.current, read),
    url,
    outDir,
    ...pagePolicy(baseDir),
  };
}

/** The address of a page an agent may open, or an error that says why not. */
function confinePage(raw: string, baseDir: string | undefined): string {
  const url = confineUrl(raw, readRules(baseDir));
  if (!/^https?:/i.test(url)) {
    const path = url.startsWith("file:") ? fileURLToPath(url) : url;
    if (!PAGE_EXT.test(path)) {
      throw new Error(`Refused "${raw}": a local page must be an .html or .htm file. Pass the dev server URL or an HTML file.`);
    }
  }
  return url;
}

/** What an opened page may load and connect to. The same for every tool that opens one. */
function pagePolicy(baseDir: string | undefined): Pick<InspectOptions, "allowFileUrl" | "allowHttpRequest" | "refuseResolvedHost" | "pinnedFetch" | "allowWebSocket" | "directHosts"> {
  const read = readRules(baseDir);
  return {
    // The top-level URL is checked above; this also checks what the page loads (img, iframe,
    // script), so a local page cannot pull files from elsewhere on disk into the screenshot.
    allowFileUrl: (href) => {
      try {
        confineUrl(href, read);
        return true;
      } catch {
        return false;
      }
    },
    allowHttpRequest: (u, navigation) => (navigation ? hostAllowed(u.hostname) : subresourceAllowed(u.hostname)),
    // A public-looking name that answers with a private or link-local address is refused as well.
    refuseResolvedHost: (host) => resolvesToRefused(host),
    // The check above runs before the request, which resolves the name again. Public names are
    // therefore fetched here with the same check inside the connection: what is checked is what
    // is connected to, so a DNS answer that changes in between (DNS rebinding) is still refused.
    pinnedFetch: pinnedFetcher((host) => pinsHost(host), refusedAddress),
    // A WebSocket's address cannot be checked when it connects: sockets reach loopback and listed
    // hosts only, as pages do.
    allowWebSocket: (u) => hostAllowed(u.hostname),
    // Whatever the browser loads without asking (speculation rules) gets no further than these.
    directHosts: directHosts(),
  };
}

/**
 * The forUser problem list: big and medium first (small ones only fill what is left, so "ignore"
 * items do not read as problems), and the same sentence on several elements (two cards with the
 * same padding) said once with a count, not repeated.
 */
export function plainProblems(findings: Finding[]): string[] {
  return plainProblemsOf(groupFindings(findings));
}

/** Set when an inspection runs after the loop limit was already reached. */
export function loopOverNote(progress: { iteration: number; maxIterations: number }): string | undefined {
  if (progress.iteration <= progress.maxIterations) return undefined;
  return (
    `The loop limit of ${progress.maxIterations} inspections was already reached (this is inspection ${progress.iteration}). ` +
    "Do not edit any more files for this task: report the remaining findings to the user and ask how to go on."
  );
}

async function respond(options: Stoppable, includeImages: boolean, maxFindings?: number) {
  try {
    const outcome = await exclusive(() => runInspection(confineOptions(options)), options.signal);
    const { result, progress, paths } = outcome;
    // A dense page can have hundreds of findings; the result carries the top groups only, and
    // fewer on a re-inspection (what changed is in progress). report.json has everything.
    const cap = maxFindings ?? (progress.iteration > 1 ? DEFAULT_MAX_FINDINGS_AGAIN : DEFAULT_MAX_FINDINGS);
    const { text, json } = compactResult(result, progress, {
      maxFindings: cap,
      listSmall: maxFindings !== undefined,
      baseDir: options.baseDir,
      paths,
      loopOver: loopOverNote(progress),
      totals: result.selectorTotals,
    });
    const content: Content[] = [
      { type: "text", text },
      { type: "text", text: JSON.stringify(json) },
    ];
    if (includeImages) {
      // From this inspection's own result, not from disk, where a later run may have replaced them.
      content.push(
        { type: "image", data: result.currentPng.toString("base64"), mimeType: "image/png" },
        { type: "image", data: result.diffPng.toString("base64"), mimeType: "image/png" },
      );
    }
    return { content };
  } catch (err) {
    return {
      isError: true,
      // Any page URL in the message loses credentials, query and fragment.
      content: [{ type: "text" as const, text: `Inspection failed: ${errorText(err)}` }],
    };
  }
}

export async function startMcpServer(): Promise<void> {
  const baseDir = process.env.DESIGN_INSPECTOR_BASE_DIR || process.cwd();
  const server = new McpServer({ name: "design-inspector", version: VERSION });
  const listed: { name: string; tool: RegisteredTool }[] = [];
  const kept: Pick<McpServer, "registerTool"> = {
    registerTool: (name, config, run) => {
      const tool = server.registerTool(name, config.inputSchema ? { ...config, inputSchema: strictArguments(config.inputSchema as z.ZodRawShape) as never } : config, run);
      listed.push({ name, tool });
      return tool;
    },
  };

  kept.registerTool(
    "inspect_design",
    {
      title: "Inspect design",
      description:
        "Use when a page should look like a design image and does not. The reference must be a 1x PNG. Returns problems (selector, expected, actual; ≈ = estimated) and loop progress. " +
        "Only open pages the user asked for.",
      inputSchema: {
        ...common,
        url: z.string().describe("localhost URL or HTML file."),
        width: z.number().int().min(1).max(MAX_VIEWPORT).optional().describe("Default: image width."),
        height: z.number().int().min(1).max(MAX_VIEWPORT).optional(),
        fullPage: z.boolean().optional(),
        waitMs: z.number().int().min(0).max(30000).optional(),
        waitUntil: z.enum(["load", "domcontentloaded", "networkidle"] satisfies typeof WAIT_UNTIL_VALUES[number][]).optional(),
        timeoutMs: z.number().int().min(1000).max(300000).optional(),
        browser: z.enum(["auto", "chromium", "chrome", "msedge"]).optional(),
        ignoreHTTPSErrors: z.boolean().optional(),
        colorScheme: z.enum(["light", "dark"] satisfies typeof COLOR_SCHEME_VALUES[number][]).optional(),
        trials: z.number().int().min(0).max(12).optional().describe("Likely CSS changes to try too, never in your files. Default 0."),
      },
    },
    async (args, extra) =>
      respond(
        {
          signal: extra.signal,
          reference: args.reference,
          url: args.url,
          width: args.width,
          height: args.height,
          fullPage: args.fullPage,
          waitMs: args.waitMs,
          waitUntil: args.waitUntil,
          timeoutMs: args.timeoutMs,
          browser: args.browser,
          ignoreHTTPSErrors: args.ignoreHTTPSErrors,
          colorScheme: args.colorScheme,
          trials: args.trials,
          referenceScale: args.referenceScale,
          masks: args.masks,
          threshold: args.threshold,
          outDir: args.outDir,
          maxIterations: args.maxIterations,
          reset: args.reset,
          baseDir,
          reuseBrowser: true,
        },
        args.includeImages ?? false,
        args.maxFindings,
      ),
  );

  kept.registerTool(
    "compare_screenshots",
    {
      title: "Compare screenshots",
      description: "Use only when you already have two images. No selectors.",
      inputSchema: {
        ...common,
        current: z.string(),
      },
    },
    async (args, extra) =>
      respond(
        {
          signal: extra.signal,
          reference: args.reference,
          current: args.current,
          referenceScale: args.referenceScale,
          masks: args.masks,
          threshold: args.threshold,
          outDir: args.outDir,
          maxIterations: args.maxIterations,
          reset: args.reset,
          baseDir,
        },
        args.includeImages ?? false,
        args.maxFindings,
      ),
  );

  const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const asText = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
  // What to type for a command a reply names. A plugin install puts no "design-inspector" on the path.
  const typed = <T>(reply: T): T => typedReply(reply, programName(process.argv, process.env.PATH ?? "", baseDir, true));
  const failed = (tool: string, err: unknown) => ({
    isError: true,
    content: [{ type: "text" as const, text: typed(`${tool} failed: ${errorText(err)}`) }],
  });

  kept.registerTool(
    "find_inputs",
    {
      title: "Find inputs",
      description: "When the image or URL is unknown: design images in the project, local dev servers.",
      inputSchema: {},
      annotations: { ...readOnly, openWorldHint: true }, // probes localhost ports
    },
    async () => {
      try {
        // A folder that is not there would otherwise read as a project with nothing in it.
        if (!lstatOrUndefined(realBase(baseDir))?.isDirectory()) throw new Error(`The project folder ${baseDir} does not exist or is not a folder. Set DESIGN_INSPECTOR_BASE_DIR to one, or start from it.`);
        const info: { truncated?: boolean; found?: number } = {};
        const [images, servers] = await Promise.all([findImages(baseDir, info), findServers(baseDir)]);
        // A name with characters that cannot be seen could say something else to a reader than it shows. A
        // cleaned name would open no file, so such a picture is left out, and counted.
        const seen = images.filter((i) => !hidesText(i.relPath));
        const hidden = images.length - seen.length;
        return asText({
          baseDir,
          imagesTruncated: info.truncated ?? false,
          ...(info.found && info.found > images.length ? { imagesFound: info.found } : {}),
          ...(hidden ? { imagesLeftOut: `${hidden} with characters in the name that cannot be seen. Rename ${hidden === 1 ? "it" : "them"}.` } : {}),
          images: seen.map((i) => ({
            path: i.relPath,
            width: i.width,
            height: i.height,
            likelyRetina: i.likelyRetina,
            suggestedViewport: i.suggestedViewport,
          })),
          servers: servers.servers.map((s) => (s.title === undefined ? s : { ...s, title: cleanPageText(s.title) })),
          note: UNTRUSTED_NOTE,
          ...(servers.startCommand ? { startCommand: servers.startCommand } : {}),
        });
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: `find_inputs failed: ${errorText(err)}` }] };
      }
    },
  );

  kept.registerTool(
    "get_findings",
    {
      title: "Get findings",
      description: "More problems of the last inspection, by id or offset.",
      inputSchema: {
        ids: z.array(z.string()).max(50).optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        outDir,
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const file = join(confineReportDir(args.outDir, baseDir), "report.json");
        // Only a real file written by an inspection: a link there could expose another file.
        if (!lstatOrUndefined(file)?.isFile()) throw new Error("No report yet: run inspect_design first.");
        let report: {
          findings?: Finding[];
          selectorTotals?: Record<string, number>;
          matchRatio?: number;
          progress?: { status?: string; reason?: string; iteration?: number; maxIterations?: number; previousProblems?: Record<string, string> };
        };
        try {
          report = JSON.parse(await readFile(file, "utf8"));
        } catch {
          throw new Error("report.json is not a design-inspector report. Run inspect_design again.");
        }
        const groups = groupFindings(Array.isArray(report.findings) ? report.findings : [], report.selectorTotals);
        // The same order as the inspection's result (new and changed first), so `offset` continues
        // where its findings stopped, or at the first unchanged problem it did not list.
        const prev = report.progress?.previousProblems;
        const { ordered, stateOf } = agentOrder(groups, prev && typeof prev === "object" ? prev : undefined);
        const from = args.offset ?? 0;
        const pick = args.ids?.length ? ordered.filter((g) => args.ids!.includes(g.group.id)) : ordered.slice(from, from + (args.limit ?? 10));
        const p = report.progress;
        // The loop state of that inspection, so a summary needs no second read of the report.
        const loop = p?.status ? { status: p.status, round: `${p.iteration}/${p.maxIterations}`, reason: p.reason } : undefined;
        return asText({
          ...(loop ? { progress: loop } : {}),
          ...(typeof report.matchRatio === "number" ? { matchRatio: report.matchRatio } : {}),
          problems: groups.length,
          returned: pick.length,
          // Nothing for an id must not read as that problem being gone.
          ...(args.ids?.some((id) => !ordered.some((g) => g.group.id === id))
            ? { unknownIds: args.ids.filter((id) => !ordered.some((g) => g.group.id === id)).slice(0, 10).map((id) => plainText(id, 40)), hint: "Ids are those of the last inspection." }
            : {}),
          ...selectorTable(pick.map((g) => {
            const state = stateOf(g);
            return { ...(state ? { state } : {}), ...g.group };
          })),
          note: UNTRUSTED_NOTE,
        });
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: `get_findings failed: ${errorText(err)}` }] };
      }
    },
  );

  kept.registerTool(
    "test_fix",
    {
      title: "Test a fix",
      description:
        "Use when many findings may share a cause, or before a layout edit: tries single CSS changes in a throwaway page, rejects harmful ones. Never edits files.",
      inputSchema: {
        reference: common.reference,
        url: z.string(),
        width: z.number().int().min(200).max(MAX_VIEWPORT).optional(),
        height: z.number().int().min(200).max(MAX_VIEWPORT).optional(),
        referenceScale: z.number().min(1).max(8).optional(),
        colorScheme: z.enum(["light", "dark"] satisfies typeof COLOR_SCHEME_VALUES[number][]).optional(),
        selector: z.string().optional(),
        protect: z.array(z.string()).max(20).optional().describe("Selectors that must stay."),
        controls: z.array(z.number().int().min(200).max(MAX_VIEWPORT)).max(4).optional().describe("Other widths."),
        tries: z.array(z.object({ selector: z.string(), css: z.record(z.string(), z.string()) })).max(6).optional().describe("[{selector, css: {property: value}}]"),
        maxTrials: z.number().int().min(0).max(12).optional().describe("Default 3."),
        fullPage: z.boolean().optional(),
        masks: common.masks,
        outDir,
      },
    },
    async ({ outDir: out, ...args }, extra) => {
      try {
        const asked: Stoppable = { ...args, outDir: out, baseDir, reuseBrowser: true, signal: extra.signal };
        const options = confineOptions(asked);
        const { tries, protect, controls, selector, maxTrials } = args;
        const r = await exclusive(() => debugDesign({ ...options, tries, protect, controls, selector, maxTrials }), extra.signal);
        return asText({ ...compactDebug(r), note: UNTRUSTED_NOTE });
      } catch (err) {
        return failed("test_fix", err);
      }
    },
  );

  kept.registerTool(
    "run_check",
    {
      title: "Run a check",
      description:
        "Start with auto {url|image|part, reference}: picks one. help {ask}. scenario: states. instructions: drawn goals. regions: image. style, lock: approved. game, motion: screenshots. scene: 3D, light, VFX. video {op}: video.md. rewind: old looks. Of a part: chaos, preview, why, history, speed. Skill: checks.md, parts.md.",
      inputSchema: { check: z.enum(CHECKS), spec: z.record(z.string(), z.unknown()), outDir },
    },
    async (args, extra) => {
      try {
        const ctx: CheckContext = {
          baseDir,
          outDir: confineReportDir(args.outDir, baseDir),
          readPath: (p) => confinePath(p, readRules(baseDir)),
          pageUrl: (u) => confinePage(u, baseDir),
          reuseBrowser: true,
          ...pagePolicy(baseDir),
          signal: extra.signal,
        };
        const r = await exclusive(() => runCheck(ctx, args.check, args.spec), extra.signal);
        return asText(typed({ ...(args.check === "rewind" ? compactRewind(r) : r), note: UNTRUSTED_NOTE }));
      } catch (err) {
        return failed("run_check", err);
      }
    },
  );

  kept.registerTool(
    "get_evidence",
    {
      title: "Get evidence",
      description: "One picture, by its id in a result.",
      inputSchema: { id: z.string().max(64), outDir },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const png = await readEvidence(confineReportDir(args.outDir, baseDir), args.id);
        return { content: [{ type: "image" as const, data: png.toString("base64"), mimeType: "image/png" }] };
      } catch (err) {
        return failed("get_evidence", err);
      }
    },
  );

  kept.registerTool(
    "check_setup",
    {
      title: "Check setup",
      description: "When an inspection cannot start: checks Node, build, browser, report folder.",
      inputSchema: {},
      annotations: { ...readOnly, readOnlyHint: false, idempotentHint: true },
    },
    async (_args, extra) => {
      const r = await exclusive(() => runDoctor({ baseDir }), extra.signal);
      return { content: [{ type: "text" as const, text: formatDoctor(r) }, { type: "text" as const, text: JSON.stringify(r) }] };
    },
  );

  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: listed.map(({ name, tool }) => ({
      name,
      title: tool.title,
      description: tool.description,
      inputSchema: leanSchema(tool.inputSchema ? (z.toJSONSchema(tool.inputSchema as z.ZodType, { io: "input" }) as Record<string, unknown>) : {}) as { type: "object" },
      annotations: tool.annotations,
    })),
  }));
  // The client has gone. The idle browser would keep this process up for a minute, and a kill then
  // leaves its temporary folders behind. A call already received gets a few seconds to write its report.
  process.stdin.once("end", () => {
    const bound = () => new Promise((r) => setTimeout(r, LEAVE_MS));
    // The browser is closed even when a hung call never gives up its turn.
    void Promise.race([queue, bound()])
      .then(() => Promise.race([closeSharedBrowser(), bound()]))
      .finally(() => process.exit(0));
  });
  await server.connect(new StdioServerTransport());
}
