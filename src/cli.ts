#!/usr/bin/env node
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { statSync } from "node:fs";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { formatDoctor, readOwnPackage, runDoctor } from "./doctor.js";
// capture.js (and so inspect.js) pulls in playwright. They are imported lazily inside main() so a
// missing node_modules gives a plain "run npm ci" message instead of a raw module stack, and
// `doctor` can still run and report it.
import type { BrowserChoice, ColorScheme, WaitUntil } from "./capture.js";
import { summarize } from "./report.js";
import type { CheckContext } from "./checks/page.js";
import type { CheckName } from "./checks/run.js";
import type { InspectOptions } from "./inspect.js";
import type { Rect, Severity } from "./types.js";
import { asStarted, COMMAND, declarations, distance, FLAGS, flagsOf, FRONT_KINDS, programName, type FrontKind } from "./front/specs.js";

const help = (): string => `design-inspector: compare a reference design with an implementation.

Start here:
  design-inspector          Show a short menu
  design-inspector demo     See it work on a sample page
  design-inspector check <page>
                            Look for layout mistakes at every window width
  design-inspector check <page> <design image>
                            What differs from the design
  design-inspector check <part or recipe>
                            Run a check that is described in design-checks/
  design-inspector check --again
                            Run the last check again
  design-inspector why      Explain the last finding, and what is connected to it
  design-inspector help "does it break on phones"
                            Find the right command from your own words

When a part is described in design-checks/<name>.json (docs/COMMANDS.md):
  design-inspector stress <part>     Long names, empty lists, narrow windows, together
  design-inspector preview <part>    What a CSS change fixes and what it breaks
  design-inspector history <part>    When a check first failed, from your records
  design-inspector speed <part>      Whether an interaction became slower
  design-inspector library [list]    Parts you approved, and how to reuse one
  design-inspector allow <part>      Your yes to clicks and test content, 30 days

All other commands:
  design-inspector inspect --reference <image> --url <url> [options]
  design-inspector compare --reference <image> --current <image> [options]
  design-inspector debug --reference <image> --url <url> [options]
                            Find the CSS change to try first, tested in a browser page
                            that is thrown away. Changes no file of yours.
  design-inspector check <kind> <spec.json> [options]
                            One of: lock, stress, scenario, instructions, regions,
                            style, game, motion, scene, video. See docs/CHECKS.md,
                            and docs/SCENES.md for 3D, light, cameras, effects.
  design-inspector rewind <record|history|preview|plan|verify|forget> <component.json>
                            Save how one part looks, and bring back single paint
                            properties of an earlier look. See docs/REWIND.md.
  design-inspector video <step> <video> [options]
                            look, frames, track, camera, effects, views, compare,
                            learn, ask, draft: what a video shows and says.
                            list, forget, drafts, validate, approve: what is kept.
                            Nothing is fetched. See docs/VIDEO.md.
  design-inspector annotate --url <url> --width <px> --height <px>
                            Make a local page to draw instructions on a screenshot
  design-inspector approve <name>
                            Make a proposed lock or style the approved one
  design-inspector doctor   Check that Node, the browser and the build are ready
  design-inspector mcp      Start the MCP server on stdio (for Claude Code)

Options of inspect, compare and debug. compare opens no page, so it takes none of
those that open or size one:
  --reference <file>     Reference image (PNG, JPEG or WebP). Required.
  --url <url>            Page to capture: http(s) URL, file:// URL or a local HTML
                         file path. inspect and debug.
  --current <file>       Implementation screenshot, preferably a PNG. compare only
                         (pixel-only).
  --width <px>           Viewport width. Default: reference width.
  --height <px>          Viewport height. Default: reference height; with --full-page
                         a screen height (900, or 812 below 768 px wide), at most
                         the reference height.
  --full-page            Capture the full scrollable page.
  --mask <x,y,w,h>       Ignore a region in both images. Repeatable.
  --threshold <0-1>      Colour threshold, lower is stricter. Default 0.1.
  --wait <ms>            Extra settle time before capture. Default 0.
  --wait-until <event>   When the page counts as loaded: load, domcontentloaded or
                         networkidle. Default networkidle for http(s) (capped at 5 s
                         after load for pages that poll), load for file://.
  --timeout <ms>         Page load timeout. Default 30000.
  --browser <name>       auto, chromium, chrome or msedge. Default auto.
  --out <dir>            Report directory. Default .design-inspector
  --max-iterations <n>   Loop limit for the iteration history. Default 6.
  --reset                Start a new iteration history.
  --reference-scale <n>  The reference is a 2x or 3x export: shrink it by this factor
                         first (1 to 8). Default: none.
  --ignore-https-errors  Accept a self-signed certificate (local https dev server only).
  --color-scheme <mode>  light or dark: the prefers-color-scheme the page sees.
                         Default light. Use dark for a dark-mode design.
  --fail-below <0-1>     Exit 1 if the pixel match ratio is below this value.
  --fail-on <severity>   Exit 1 if a problem of this severity or worse is found:
                         high, medium or low. inspect and compare.
  --summary <file>       Add a short Markdown summary to the end of this file (for a
                         CI job page).

Options of debug:
  --selector <css>       Look at this element only (causes on its parents still show).
  --protect <css>        An element that must not move or change. Repeatable.
  --control <px>         A window width the change must not break. Repeatable.
                         Default: one narrower width.
  --try <css rule>       A change of your own to test, for example
                         ".card { padding: 24px }". Repeatable.
  --trials <0-12>        Most changes to try. Default 3. With inspect: also try this
                         many changes and say in the findings what held. Default 0.

Options of rewind:
  --label <text>         record: a name for this look.
  --page <n>             history: older looks, ten at a time.
  --dry-run              record: show the picture that would be saved, save nothing.
  --from <id>            preview: the saved look.
  --fields <list>        preview: background, corners, border, text or single CSS
                         properties, separated by commas. The rest stays as today.
  --rebind               preview: you looked, and it is the same part although its tag,
                         id or place changed.
  --plan <id>            plan, verify: the plan a passed preview gave.
  --url <url>            verify: the edited page, when it is not the usual one.
  --look <id>, --plan <id>, --plans, --all
                         forget: what to remove. Nothing is removed without --yes.

Options of video:
  --from <time>, --to <time>, --at <time>
                         A part or a moment: 1.5s, 1500ms or 1:05.
                         frames takes several: --at 1s --at 2.5s
  --box <x,y,w,h>        What to follow or look at, in px of the video.
  --plate <time>         effects: a time at which the effect is not there. Without it,
                         the first quiet frames count as the picture without it.
  --detail <level>       overview, standard or detailed.
  --fps <n>              For a folder of pictures: how many a second.
  --transcript <file>    What is said: SRT, WebVTT or text.
  --keep-transcript      learn: also remember the words. Default: they are not kept.
  --private              Remember nothing about this run.
  --title, --topic, --collection <name>, --id <id>, --video <file>, --description
                         learn, ask, draft: names, and what to look in.
  --align <how>          compare: first-change, start or stretch.
  --camera, --effects    compare: compare these as well.
  --seconds <n>          Longest time a step may take: 5 to 900, for compare 10 to 900.
  --measurements, --all  forget: what to remove. Nothing is removed without --yes.

Options of check <kind> <spec.json>:
  --strict               Exit 1 also when something could not be judged.

${optionsText()}

  -v, --version          Print the version.
  -h, --help             Show this help.

Writes report.html, report.json, history.json, diff.png, current.png and
reference.png. Everything runs locally. Nothing is uploaded.

Exit codes: 0 ok, 1 a gate or a check failed, 2 bad input, 3 runtime error.`;

class UsageError extends Error {}

/** The help, with its commands as they can be typed here. The line of the bare name has no word after it. */
function helpAsStarted(): string {
  const name = programName();
  if (name === "design-inspector") return help();
  // A long command would push each explanation into a column of its own, so there every one goes under its command.
  const stacked = help().replace(/^(  design-inspector(?: \S+)*?) {2,}(?=\S)/gm, "$1\n      ").replace(/^ {28}/gm, "      ");
  return asStarted(stacked).replace(/^  design-inspector$/m, () => `  ${name}`);
}

/** Options of the simple commands, from the table that also reads them. */
function optionsText(): string {
  const seen = new Set<string>();
  const rows = FLAGS.filter((f) => !seen.has(f.flag) && seen.add(f.flag)).map((f) => {
    const kinds = FRONT_KINDS.filter((k) => flagsOf(k).some((x) => x.flag === f.flag)).map((k) => COMMAND[k].name);
    const head = `  --${f.flag}${f.value ? ` ${f.value}` : ""}`;
    const text = `${f.help} (${kinds.join(", ")})`;
    const lines: string[] = [];
    let line = "";
    for (const w of text.split(" ")) { if (line.length + w.length > 54) { lines.push(line); line = ""; } line += `${line ? " " : ""}${w}`; }
    lines.push(line);
    return [head.length < 25 ? head.padEnd(25) + lines.shift() : head, ...lines.map((l) => " ".repeat(25) + l)].join("\n");
  });
  return [
    "Options of check, stress, why, preview, history, speed and library:", ...rows,
    "  --save <name>          Keep this check in design-checks/recipes. Only when you ask.",
    "  --json                 Print the result as JSON.",
    "  --remove               allow: take the yes back.",
  ].join("\n");
}

function parseMask(raw: string): Rect {
  const parts = raw.split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new UsageError(`Invalid --mask "${raw}". Expected x,y,width,height.`);
  }
  const [x, y, width, height] = parts;
  if (width <= 0 || height <= 0) {
    throw new UsageError(`Invalid --mask "${raw}". Mask width and height must be positive.`);
  }
  return { x, y, width, height };
}

interface Bounds {
  min?: number;
  max?: number;
  integer?: boolean;
}

function num(name: string, raw: string | undefined, { min, max, integer }: Bounds = {}): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  const range = [min !== undefined ? `at least ${min}` : "", max !== undefined ? `at most ${max}` : ""]
    .filter(Boolean)
    .join(" and ");
  if (raw.trim() === "" || !Number.isFinite(n) || (integer && !Number.isInteger(n)) || (min !== undefined && n < min) || (max !== undefined && n > max)) {
    throw new UsageError(`--${name} must be ${integer ? "a whole number" : "a number"}${range ? `, ${range}` : ""}.`);
  }
  return n;
}

/** Every option, in one place so an unknown one can be matched to the nearest known name. */
const OPTIONS = {
  reference: { type: "string" },
  url: { type: "string" },
  current: { type: "string" },
  width: { type: "string" },
  height: { type: "string" },
  "full-page": { type: "boolean" },
  mask: { type: "string", multiple: true },
  threshold: { type: "string" },
  wait: { type: "string" },
  "wait-until": { type: "string" },
  timeout: { type: "string" },
  browser: { type: "string" },
  out: { type: "string" },
  "max-iterations": { type: "string" },
  reset: { type: "boolean" },
  "fail-below": { type: "string" },
  "reference-scale": { type: "string" },
  "ignore-https-errors": { type: "boolean" },
  "color-scheme": { type: "string" },
  "fail-on": { type: "string" },
  summary: { type: "string" },
  selector: { type: "string" },
  protect: { type: "string", multiple: true },
  control: { type: "string", multiple: true },
  try: { type: "string", multiple: true },
  trials: { type: "string" },
  strict: { type: "boolean" },
  label: { type: "string" },
  "dry-run": { type: "boolean" },
  from: { type: "string" },
  fields: { type: "string" },
  rebind: { type: "boolean" },
  plan: { type: "string" },
  look: { type: "string" },
  plans: { type: "boolean" },
  all: { type: "boolean" },
  yes: { type: "boolean" },
  page: { type: "string" },
  image: { type: "string" },
  part: { type: "string" },
  component: { type: "string" },
  recipe: { type: "string" },
  widths: { type: "string", multiple: true },
  state: { type: "string" },
  states: { type: "string", multiple: true },
  with: { type: "string", multiple: true },
  budget: { type: "string" },
  again: { type: "boolean" },
  run: { type: "string" },
  finding: { type: "string" },
  check: { type: "string" },
  change: { type: "string", multiple: true },
  want: { type: "string" },
  timing: { type: "string" },
  against: { type: "string" },
  record: { type: "boolean" },
  role: { type: "string" },
  theme: { type: "string" },
  save: { type: "string" },
  json: { type: "boolean" },
  to: { type: "string" },
  at: { type: "string", multiple: true },
  box: { type: "string" },
  plate: { type: "string" },
  detail: { type: "string" },
  fps: { type: "string" },
  transcript: { type: "string" },
  "keep-transcript": { type: "boolean" },
  private: { type: "boolean" },
  title: { type: "string" },
  topic: { type: "string", multiple: true },
  collection: { type: "string" },
  id: { type: "string", multiple: true },
  video: { type: "string" },
  description: { type: "string" },
  align: { type: "string" },
  camera: { type: "boolean" },
  effects: { type: "boolean" },
  seconds: { type: "string" },
  measurements: { type: "boolean" },
  remove: { type: "boolean" },
  version: { type: "boolean", short: "v" },
  help: { type: "boolean", short: "h" },
} satisfies NonNullable<ParseArgsConfig["options"]>;

/** The closest option name within a small distance, or undefined. */
function suggestOption(unknown: string): string | undefined {
  const name = unknown.replace(/^-+/, "");
  let best: string | undefined;
  let bestD = Infinity;
  for (const known of Object.keys(OPTIONS)) {
    const d = distance(name, known);
    if (d < bestD) [best, bestD] = [known, d];
  }
  return best !== undefined && bestD <= Math.max(2, Math.floor(best.length / 3)) ? `--${best}` : undefined;
}

/**
 * The text to show for a usage error. parseArgs adds a long hint about "--" and positionals to
 * an unknown option; drop it and add a did-you-mean instead. The old fixed note about
 * negative values is gone: parseArgs words that itself when it matters.
 */
function usageMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string } | null)?.code ?? "";
  if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
    const bad = /Unknown option '([^']+)'/.exec(message)?.[1] ?? "";
    const guess = bad ? suggestOption(bad) : undefined;
    return `Unknown option '${bad}'.${guess ? ` Did you mean ${guess}?` : ""}\nRun design-inspector --help for usage.`;
  }
  // parseArgs already explains the --option=-5 form when a value starts with a dash.
  return `${message}
Run design-inspector --help for usage.`;
}

const BROWSERS = new Set(["auto", "chromium", "chrome", "msedge"]);

/** ".card { padding: 24px; gap: 8px }" as a change to try. */
function parseTry(raw: string): { selector: string; css: Record<string, string> } {
  const m = /^\s*([^{}]+?)\s*\{([^{}]*)\}\s*$/.exec(raw);
  const css = Object.fromEntries(declarations(m?.[2] ?? "").flatMap((d) => {
    const i = d.indexOf(":");
    return i > 0 ? [[d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim()]] : [];
  }));
  if (!m || !Object.keys(css).length) throw new UsageError(`Invalid --try "${raw}". Write it as ".card { padding: 24px }".`);
  return { selector: m[1], css };
}

const DEBUG_ONLY = ["selector", "protect", "control", "try", "trials"];
const REWIND_ONLY = ["label", "dry-run", "from", "fields", "rebind", "plan", "look", "plans", "all", "yes"];
const REWIND_OPTIONS: Record<string, string[]> = {
  record: ["label", "dry-run"],
  history: ["page"],
  preview: ["from", "fields", "rebind"],
  plan: ["plan"],
  verify: ["plan", "url"],
  forget: ["look", "plan", "plans", "all", "yes"],
};
const VIDEO_ONLY = ["to", "at", "box", "plate", "detail", "fps", "transcript", "keep-transcript", "private", "title", "topic", "collection", "id", "video", "description", "align", "camera", "effects", "seconds", "measurements"];
/** How a page is opened: by everything that opens one. */
const OPENING = ["browser", "timeout", "wait"];
const PAGE = ["url", "width", "height", "wait-until", "ignore-https-errors", "color-scheme", ...OPENING];
const PICTURES = ["reference", "mask", "threshold", "reference-scale", "out"];
/** What decides the exit code and the history of a comparison. */
const GATES = ["max-iterations", "reset", "fail-below", "fail-on", "summary"];
const FRONT_SHARED = ["out", ...OPENING, "summary", "strict", "json"];
const KIND_OF = Object.fromEntries(FRONT_KINDS.map((k) => [COMMAND[k].name, k])) as Record<string, FrontKind>;
function frontOptions(kind: FrontKind): string[] {
  const flags = flagsOf(kind).map((f) => f.flag);
  // help opens no page and judges nothing. The demo exits 0 whatever it finds.
  if (kind === "help") return [...flags, "summary", "json"];
  const shared = kind === "demo" ? FRONT_SHARED.filter((o) => o !== "strict") : FRONT_SHARED;
  return [...flags, ...shared, ...(["auto", "chaos", "preview", "speed"].includes(kind) ? ["save"] : []), ...(kind === "auto" ? ["run"] : [])];
}
/** The options each command uses. Any other is refused: a gate that is silently ignored is worse than none. */
const ONLY: Record<string, string[]> = {
  ...Object.fromEntries(FRONT_KINDS.map((k) => [COMMAND[k].name, frontOptions(k)])),
  inspect: [...PICTURES, ...PAGE, ...GATES, "full-page", "trials"],
  compare: [...PICTURES, ...GATES, "current"],
  debug: [...PICTURES, ...PAGE, "full-page", ...DEBUG_ONLY],
  allow: ["remove"],
  doctor: [],
  mcp: [],
  /** check with a kind and a spec file. The simple check has its own list. */
  "check spec": ["out", ...OPENING, "summary", "strict"],
  annotate: ["url", "width", "height", "out", ...OPENING],
  approve: ["out"],
  video: ["out", "browser", "summary", "strict", "json", "from", "all", "yes", ...VIDEO_ONLY],
  rewind: ["url", "out", ...OPENING, "summary", "strict", "page", ...REWIND_ONLY],
};
/** Kinds of `check <kind>` that read pictures or files and open no page. A video is played in a browser. */
const NO_PAGE = ["regions", "style", "game", "motion", "scene"];
const unused = (kind: string): readonly string[] => (NO_PAGE.includes(kind) ? OPENING : kind === "video" ? ["timeout", "wait"] : []);
/** Steps of video about what is kept: they read no video and judge nothing. */
const KEPT_STEPS = ["list", "forget", "drafts", "validate", "approve"];

/** The first option given that this command, and its step or kind, does nothing with. */
function oddOption(command: string, front: boolean, word: string | undefined, values: object): string | undefined {
  const spec = command === "check" && !front;
  const not = spec ? unused(word ?? "") : command === "video" && KEPT_STEPS.includes(word ?? "") ? ["browser", "summary", "strict", "seconds"] : [];
  const odd = Object.keys(values).find((k) => !ONLY[spec ? "check spec" : command].includes(k) || not.includes(k));
  return odd && `--${odd} does nothing with ${command}${not.includes(odd) ? ` ${word}` : ""}.`;
}

const COMMANDS = ["inspect", "compare", "debug", "check", "video", "rewind", "annotate", "approve", "doctor", "mcp", "demo", "stress", "why", "preview", "history", "speed", "library", "allow", "help"];

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: OPTIONS });

  const command = positionals[0];
  if (values.version) {
    console.log(readOwnPackage().version ?? "unknown");
    return 0;
  }
  if (values.help || !command) {
    return values.help ? (console.log(helpAsStarted()), 0) : runMenu(values);
  }
  // "help check" asks about a command. It is not a wish in somebody's own words.
  if (command === "help" && positionals.length === 2 && COMMANDS.includes(positionals[1])) {
    const odd = Object.keys(values)[0];
    if (odd) throw new UsageError(`--${odd} does nothing with help ${positionals[1]}.`);
    return console.log(helpAsStarted()), 0;
  }
  if (values.out && statSync(values.out, { throwIfNoEntry: false })?.isFile()) throw new UsageError(`--out must be a folder, and ${values.out} is a file.`);
  if (!COMMANDS.includes(command)) {
    const guess = COMMANDS.find((c) => distance(c, command) <= 2);
    throw new UsageError(`Unknown command "${command}".${guess ? ` Did you mean ${guess}?` : ""} Commands: ${COMMANDS.join(", ")}.`);
  }
  const kind = Object.hasOwn(KIND_OF, command) ? KIND_OF[command] : undefined;
  const front = command === "allow" || (kind && !(command === "check" && (await isSpecCheck(positionals.slice(1)))));
  const odd = oddOption(command, !!front, positionals[1], values);
  if (odd) throw new UsageError(odd);
  if (command === "mcp") {
    const { startMcpServer } = await import("./mcp.js");
    await startMcpServer();
    return -1; // keep running
  }
  if (command === "doctor") {
    const r = await runDoctor();
    console.log(formatDoctor(r));
    // 1 = a check failed (like --fail-below): distinct from 3, which means doctor itself crashed.
    return r.ok ? 0 : 1;
  }
  if (front) return runFrontOf(kind, positionals.slice(1), values);
  if (command === "video") return runVideoOf(positionals.slice(1), values);
  if (command === "check" || command === "approve" || command === "annotate" || command === "rewind") return runCheckCommand(command, positionals.slice(1), values);
  const { WAIT_UNTIL_VALUES, COLOR_SCHEME_VALUES } = await import("./capture.js");
  const { runInspection } = await import("./inspect.js");
  if (positionals.length > 1) {
    const second = command === "compare" ? "--current <image>" : "--url <page>";
    throw new UsageError(`${command} takes no words: ${command} --reference <image> ${second}. The short way is design-inspector check.`);
  }
  if (!values.reference) throw new UsageError("--reference is required.");
  if ((command === "inspect" || command === "debug") && !values.url) throw new UsageError(`${command} needs --url.`);
  if (command === "compare" && !values.current) throw new UsageError("compare needs --current.");
  if (values.browser && !BROWSERS.has(values.browser)) throw new UsageError("--browser must be auto, chromium, chrome or msedge.");
  const waitUntil = values["wait-until"];
  if (waitUntil !== undefined && !(WAIT_UNTIL_VALUES as readonly string[]).includes(waitUntil)) {
    throw new UsageError(`--wait-until must be ${WAIT_UNTIL_VALUES.join(", ")}.`);
  }
  const colorScheme = values["color-scheme"];
  if (colorScheme !== undefined && !(COLOR_SCHEME_VALUES as readonly string[]).includes(colorScheme)) {
    throw new UsageError(`--color-scheme must be ${COLOR_SCHEME_VALUES.join(" or ")}.`);
  }
  const unit: Bounds = { min: 0, max: 1 };
  const threshold = num("threshold", values.threshold, unit);
  const referenceScale = num("reference-scale", values["reference-scale"], { min: 1, max: 8 });
  const failBelow = num("fail-below", values["fail-below"], unit);
  const failOn = values["fail-on"];
  if (failOn !== undefined && !["high", "medium", "low"].includes(failOn)) throw new UsageError("--fail-on must be high, medium or low.");

  const options: InspectOptions = {
    reference: values.reference,
    url: command === "compare" ? undefined : values.url,
    current: command === "compare" ? values.current : undefined,
    // Same maximum as the MCP server: a bigger window only crashes the browser with an unclear error.
    width: num("width", values.width, { min: 1, max: 10000, integer: true }),
    height: num("height", values.height, { min: 1, max: 10000, integer: true }),
    fullPage: values["full-page"],
    masks: (values.mask ?? []).map(parseMask),
    threshold,
    waitMs: num("wait", values.wait, { min: 0, max: 30000, integer: true }),
    waitUntil: waitUntil as WaitUntil | undefined,
    timeoutMs: num("timeout", values.timeout, { min: 1000, max: 300000, integer: true }),
    browser: values.browser as BrowserChoice | undefined,
    outDir: values.out,
    maxIterations: num("max-iterations", values["max-iterations"], { min: 1, max: 50, integer: true }),
    reset: values.reset,
    referenceScale,
    ignoreHTTPSErrors: values["ignore-https-errors"],
    colorScheme: colorScheme as ColorScheme | undefined,
    trials: command === "inspect" ? num("trials", values.trials, { min: 0, max: 12, integer: true }) : undefined,
  };
  if (command === "debug") return runDebugCommand(options, values);
  const { result, progress, paths, meta } = await runInspection(options);

  console.log(summarize(result, progress));
  console.log(`\nReport: ${paths.html}\nJSON:   ${paths.json}`);

  let failed = failBelow !== undefined && result.matchRatio < failBelow;
  if (failed) console.log(`Failed: the pixel match is ${result.matchRatio.toFixed(4)}, below ${failBelow}.`);
  const { problemsFrom, inspectionMarkdown, writeSummary } = await import("./summary.js");
  const count = failOn ? problemsFrom(result, failOn as Severity) : 0;
  if (count) {
    failed = true;
    console.log(`Failed: ${count} problem${count > 1 ? "s" : ""} of severity ${failOn} or worse.`);
  }
  if (values.summary) {
    const size = `${result.currentSize.width}x${result.currentSize.height}`;
    await writeSummary(resolve(values.summary), inspectionMarkdown(result, meta, size, failOn ? { failOn: failOn as Severity, count } : undefined));
  }
  return failed ? 1 : 0;
}

/**
 * Whether these are the words of `check <kind> <spec.json>`. Everything else after check is a page, an
 * image or a name. A mistyped kind is known by the spec file after it.
 */
async function isSpecCheck([kind, file, ...more]: string[]): Promise<boolean> {
  const { CHECKS } = await import("./checks/run.js");
  const known = (CHECKS as readonly string[]).includes(kind);
  if (!known && (more.length || !/\.json$/i.test(file ?? ""))) return false;
  const { wordIs } = await import("./front/auto.js");
  // A part can be called "game". A kind on its own has nothing to read, so then the part is meant.
  return known && file ? true : !wordIs(kind, process.cwd());
}

function contextFrom(values: Values): CheckContext {
  const baseDir = process.cwd();
  const browser = values.browser as BrowserChoice | undefined;
  if (browser && !BROWSERS.has(browser)) throw new UsageError("--browser must be auto, chromium, chrome or msedge.");
  return {
    baseDir,
    outDir: resolve(values.out ?? ".design-inspector"),
    readPath: (p) => resolve(baseDir, p),
    pageUrl: (u) => u,
    browser,
    timeoutMs: num("timeout", values.timeout, { min: 1000, max: 300000, integer: true }),
    waitMs: num("wait", values.wait, { min: 0, max: 30000, integer: true }),
  };
}

/** As the timeline page shows it: the clock of this computer, not UTC. */
function localTime(at: string): string {
  const d = new Date(at);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace("T", " ");
}

const atTerminal = (): boolean => !!process.stdin.isTTY && !!process.stdout.isTTY;

async function runFrontOf(kind: FrontKind | undefined, words: string[], values: Values): Promise<number> {
  const f = await import("./front/cli.js");
  const sh = { ctx: contextFrom(values), values: values as Record<string, unknown>, print: (s: string) => console.log(asStarted(s)), terminal: atTerminal() };
  try {
    return kind ? await f.runFrontCommand(kind, f.specFrom(kind, words, sh.values, sh.ctx.baseDir), sh) : await f.runAllow(words, sh);
  } catch (err) {
    throw err instanceof f.FrontUsage ? new UsageError(err.message) : err;
  }
}

/** Ctrl+C ends a long run in order: the browser closes, and nothing half done stays. A second one ends it at once. */
async function runVideoOf(words: string[], values: Values): Promise<number> {
  const [{ runVideoCommand }, { FrontUsage }] = [await import("./video/cli.js"), await import("./front/cli.js")];
  const stop = new AbortController();
  const onInt = () => stop.abort();
  process.once("SIGINT", onInt);
  try {
    return await runVideoCommand(words, { ctx: { ...contextFrom(values), signal: stop.signal }, values: values as Record<string, unknown>, print: (s: string) => console.log(asStarted(s)), terminal: atTerminal() });
  } catch (err) {
    throw err instanceof FrontUsage ? new UsageError(err.message) : err;
  } finally {
    process.off("SIGINT", onInt);
  }
}

/** No command: the menu. It waits for an answer only when a person can give one. */
async function runMenu(values: Values): Promise<number> {
  const odd = Object.keys(values).find((k) => k !== "json");
  if (odd) throw new UsageError(`--${odd} needs a command.`);
  const { askMenu, menuJson, menuText } = await import("./front/menu.js");
  if (values.json) return console.log(asStarted(JSON.stringify(menuJson(), null, 2))), 0;
  if (!atTerminal()) {
    const { CHOICES } = await import("./front/menu.js");
    console.log(asStarted(`${menuText()}\n\n${CHOICES.map((c) => `  ${c.key}  ${c.command}`).join("\n")}\n\nAll commands: design-inspector --help`));
    return 2; // As before: a script that forgot the command must not read this as a pass.
  }
  const print = (s: string) => console.log(asStarted(s));
  const next = await askMenu(print);
  if (!next) return 0;
  const f = await import("./front/cli.js");
  const sh = { ctx: contextFrom(values), values: values as Record<string, unknown>, print, terminal: true };
  return f.runFrontCommand(next === "tools" ? "help" : (next.check as FrontKind), next === "tools" ? {} : next.spec, sh);
}

type Values = ReturnType<typeof parseArgs<{ allowPositionals: true; options: typeof OPTIONS }>>["values"];

async function runDebugCommand(options: InspectOptions, values: Values): Promise<number> {
  const { debugDesign, cssText } = await import("./checks/debug.js");
  const { debugContent, resultPage } = await import("./checks/result-page.js");
  const { ensureOutDir, replaceFile } = await import("./report.js");
  const outDir = resolve(values.out ?? ".design-inspector");
  const r = await debugDesign({
    ...options,
    outDir,
    selector: values.selector,
    protect: values.protect,
    controls: values.control?.map((c) => num("control", c, { min: 200, max: 10000, integer: true }) as number),
    tries: values.try?.map(parseTry),
    maxTrials: num("trials", values.trials, { min: 0, max: 12, integer: true }),
  });
  await ensureOutDir(outDir);
  await replaceFile(join(outDir, "debug.json"), JSON.stringify(r, null, 2));
  await replaceFile(join(outDir, "debug.html"), await resultPage(outDir, debugContent(r)));
  const p = r.primary;
  if (p) {
    console.log(`${p.summary}\n`);
    for (const t of r.trials) console.log(`  ${t.verdict === "supported" ? "holds   " : t.verdict === "not-run" ? "untried " : "rejected"}  ${t.change.selectors[0]} { ${cssText(t.change.css)} }${t.verdict === "supported" ? `  error ${t.errorBefore} to ${t.errorAfter} ${t.unit === "css-px" ? "px" : "pixels"}` : `  ${t.reason ?? ""}`}`);
    if (p.alternatives.length) console.log(`\nThis fits equally well: ${p.alternatives.join(" or ")}.`);
    if (p.uncertainty) console.log(`\n${p.uncertainty}`);
    if (r.remaining.length) console.log(`\nSeparate mistakes that stay:\n${r.remaining.map((x) => `  ${x.summary}`).join("\n")}`);
  }
  for (const n of r.notes) console.log(`Note: ${n}`);
  console.log(`\n${r.next}\n\nReport: ${join(outDir, "debug.html")}`);
  return 0;
}

/** check, rewind, approve and annotate. Paths in a spec are relative to the folder the command runs in, as for the MCP server. */
async function runCheckCommand(command: "check" | "approve" | "annotate" | "rewind", args: string[], values: Values): Promise<number> {
  const baseDir = process.cwd();
  const outDir = resolve(values.out ?? ".design-inspector");
  // Results name commands for the owner, such as the one that approves a lock: each as it can be typed here.
  const say = (s: string) => console.log(asStarted(s));
  if (command === "approve") {
    if (args.length !== 1) throw new UsageError("approve needs one name: design-inspector approve <name>.");
    const { approve, BASELINE_DIR } = await import("./checks/baseline.js");
    const m = await approve(baseDir, outDir, args[0]);
    say(`Approved ${m.kind} "${m.name}", revision ${m.revision}. It is in ${join(BASELINE_DIR, m.name)}: commit it with the project.`);
    return 0;
  }
  const ctx = contextFrom(values);
  if (command === "annotate") {
    const size: Bounds = { min: 1, max: 10000, integer: true };
    const [width, height] = [num("width", values.width, size), num("height", values.height, size)];
    if (!values.url || !width || !height) throw new UsageError("annotate needs --url, --width and --height.");
    const { writeEditor } = await import("./checks/editor.js");
    say(`Open this file in a browser, draw, and download instructions.json:\n${await writeEditor(ctx, { url: values.url, width, height })}\nThen run: design-inspector check instructions instructions.json`);
    return 0;
  }
  const { CHECKS, runCheck } = await import("./checks/run.js");
  if (command === "rewind") {
    const [op, file] = args;
    if (!op || !Object.hasOwn(REWIND_OPTIONS, op) || !file || args.length !== 2) throw new UsageError(`rewind needs a step (${Object.keys(REWIND_OPTIONS).join(", ")}) and a component file: design-inspector rewind record component.json.`);
    // forget opens no page, and returns before a summary or a verdict.
    const perStep = (k: string) => REWIND_ONLY.includes(k) || k === "url" || k === "page" || (op === "forget" && [...OPENING, "summary", "strict"].includes(k));
    const odd = Object.keys(values).find((k) => perStep(k) && !REWIND_OPTIONS[op].includes(k));
    if (odd) throw new UsageError(`--${odd} does nothing with rewind ${op}.`);
    if (op === "forget") {
      const what = [values.look && { id: values.look }, values.plan && { id: values.plan }, values.plans && ("plans" as const), values.all && ("all" as const)].filter((x) => !!x);
      if (what.length !== 1) throw new UsageError("rewind forget needs one of --look <id>, --plan <id>, --plans or --all.");
      const { forgetLooks } = await import("./rewind/run.js");
      say(await forgetLooks(ctx, file, what[0] as { id: string } | "all" | "plans", values.yes ?? false));
      return 0;
    }
    const spec = {
      version: 1, op, file,
      ...(values.label !== undefined ? { label: values.label } : {}),
      ...(values["dry-run"] ? { dry: true } : {}),
      ...(values.from ? { from: values.from } : {}),
      ...(values.fields !== undefined ? { fields: values.fields.split(",").map((f) => f.trim()).filter(Boolean) } : {}),
      ...(values.rebind ? { rebind: true } : {}),
      ...(values.plan ? { plan: values.plan } : {}),
      ...(values.url ? { url: values.url } : {}),
      ...(values.page !== undefined ? { page: num("page", values.page, { min: 1, max: 100, integer: true }) } : {}),
    };
    const r = await runCheck(ctx, "rewind", spec);
    say(`${{ pass: "OK", fail: "NO", unknown: "NOT KNOWN", skipped: "NOT CHECKED" }[r.verdict]}: ${r.headline}`);
    for (const p of r.problems) if (p.id !== "start") say(`  ${p.verdict === "fail" ? "broken  " : "unknown "} ${p.detail}`);
    if (Array.isArray(r.details.looks)) for (const l of r.details.looks) say(`  ${l.id}  ${l.unavailable ? `cannot be used: ${l.unavailable}` : `${localTime(l.at)}  ${l.label || "(no name)"}${l.otherTrack ? `  [${l.otherTrack}]` : ""}${l.changed.length ? `  ${l.changed.join(", ")}` : ""}`}`);
    const { page, pages } = r.details as { page?: number; pages?: number };
    if (page && pages && page > pages) say(`  There ${pages === 1 ? "is only 1 page" : `are only ${pages} pages`}. The last one: --page ${pages}`);
    else if (page && pages && pages > 1) say(`  page ${page} of ${pages}. ${page < pages ? `Older looks: --page ${page + 1}` : `Newer looks: --page ${page - 1}`}`);
    if (r.details.plan && op === "preview") say(`  plan      ${r.details.plan} (${join(outDir, "rewind-plan.json")})`);
    if (Array.isArray(r.details.handOff)) for (const h of r.details.handOff) say(`  ${h}`);
    for (const n of r.notes) say(`Note: ${n}`);
    say(`\n${r.details.timeline ? "Timeline" : "Report"}: ${join(outDir, r.details.timeline ? "rewind.html" : r.page)}`);
    if (values.summary) {
      const { checkMarkdown, writeSummary } = await import("./summary.js");
      await writeSummary(resolve(values.summary), checkMarkdown(r));
    }
    return r.verdict === "fail" || (values.strict && r.verdict !== "pass") ? 1 : 0;
  }
  const [kind, file] = args;
  if (!(CHECKS as readonly string[]).includes(kind)) {
    const { SPEC_KINDS } = await import("./front/cli.js");
    const guess = SPEC_KINDS.find((c) => distance(c, kind) <= 2);
    throw new UsageError(`Unknown check "${kind}".${guess ? ` Did you mean ${guess}?` : ""} Checks: ${SPEC_KINDS.join(", ")}.`);
  }
  if (!file || args.length !== 2) throw new UsageError(`check ${kind} needs one spec file (JSON).${Object.hasOwn(KIND_OF, kind) ? ` Without one, type: design-inspector ${kind}` : ""}`);
  const { readJson } = await import("./checks/baseline.js");
  const r = await runCheck(ctx, kind as CheckName, await readJson(resolve(file), "Spec"));
  if (r.check === "video") (await import("./video/cli.js")).printVideo(r, outDir, say);
  else {
    say(`${{ pass: r.done ? "OK" : "FITS", fail: "DIFFERS", unknown: "NOT KNOWN", skipped: "NOT CHECKED" }[r.verdict]}: ${r.headline}`);
    for (const p of r.problems) say(`  ${p.verdict === "fail" ? "differs " : "unknown "} ${p.detail}`);
    if (Array.isArray(r.details.causes)) {
      for (const c of r.details.causes) say(`  ${c.basis === "measured" ? "cause   " : c.basis} ${c.what}${c.or ? ` Or: ${c.or.join(" ")}` : ""}${c.test ? ` Next: ${c.test}` : ""}`);
    }
    if (Array.isArray(r.details.missing)) for (const m of r.details.missing) say(`  needed   ${m}`);
    if (Array.isArray(r.details.hints)) for (const h of r.details.hints) say(`  ${h}`);
    if (Array.isArray(r.details.rules)) for (const h of r.details.rules) say(`  ${h}`);
    for (const n of r.notes) say(`Note: ${n}`);
    say(`\nReport: ${join(outDir, r.page)}`);
  }
  if (values.summary) {
    const { checkMarkdown, writeSummary } = await import("./summary.js");
    await writeSummary(resolve(values.summary), checkMarkdown(r));
  }
  return r.verdict === "fail" || (values.strict && r.verdict !== "pass") ? 1 : 0;
}

main().then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  async (err: unknown) => {
    const code = (err as { code?: string } | null)?.code ?? "";
    // node:util parseArgs reports unknown options and missing values with an ERR_PARSE_ARGS_* code.
    const isUsage = err instanceof UsageError || code.startsWith("ERR_PARSE_ARGS");
    // Dependencies not installed (a plugin install copies no node_modules): say what to run.
    if (code === "ERR_MODULE_NOT_FOUND") {
      const pkg = /Cannot find package '([^']+)'/.exec(String((err as Error).message))?.[1] ?? "a dependency";
      console.error(
        `Error: ${pkg} is not installed. Run \`npm ci\` in the design-inspector folder (${dirname(dirname(fileURLToPath(import.meta.url)))}), then try again.`,
      );
      process.exit(3);
    }
    // InputError and redactText live in capture.js; load it only now (it may not load if playwright is missing).
    const capture = await import("./capture.js").catch(() => undefined);
    const raw = isUsage ? usageMessage(err) : err instanceof Error ? err.message : String(err);
    // A page URL in the message loses credentials, query and fragment, as in the reports.
    const message = capture ? capture.redactText(raw) : raw;
    console.error(`Error: ${asStarted(message)}`);
    // Unreadable input files and unusable URLs are bad input (2), not runtime errors (3).
    const InputError = capture?.InputError;
    process.exit(isUsage || (InputError && err instanceof InputError) ? 2 : 3);
  },
);
