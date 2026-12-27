// What each of the simple commands can be asked. One table for all of them: the terminal, the MCP tool
// and the "next" suggestions use the same names, and an option a command does not know is refused.
import { existsSync } from "node:fs";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";
import { z } from "zod";
import { BUDGETS } from "./gate.js";
import { nameSchema, SCENARIO_NAMES } from "./play.js";

const selector = z.string().min(1).max(400);
const text = z.string().min(1).max(2_000);
const px = z.number().int().min(200).max(4_000);
const id = z.string().min(1).max(120);
const version = z.literal(1).optional();

/** Which part to look at: by its name, through a recipe, or as an address with a selector. */
const target = { version, part: nameSchema.optional(), recipe: nameSchema.optional(), url: text.optional(), selector: selector.optional() };
const conditions = { widths: z.array(px).min(1).max(8).optional(), states: z.array(nameSchema).max(12).optional(), budget: z.enum(BUDGETS).optional() };
export const cssChange = z.object({ selector, property: z.string().min(1).max(60), value: z.string().min(1).max(200) }).strict();
export type CssChange = z.output<typeof cssChange>;
/** "This edge of this element should have this size." */
export const wantSchema = z.object({ selector, what: z.enum(["width", "height", "left", "top"]), px: z.number().min(0).max(10_000) }).strict();
export type Want = z.output<typeof wantSchema>;

export const FRONT = {
  auto: z.object({
    ...target,
    reference: text.optional(), image: text.optional(),
    width: px.optional(), height: px.optional(), colorScheme: z.enum(["light", "dark"]).optional(), widths: conditions.widths,
    /** Run an earlier check again: true for the newest, or its id. */
    again: z.union([z.literal(true), id]).optional(),
    budget: conditions.budget,
  }).strict(),
  help: z.object({ version, ask: text.optional() }).strict(),
  demo: z.object({ version, case: nameSchema.optional() }).strict(),
  chaos: z.object({ ...target, ...conditions, scenarios: z.array(z.enum(SCENARIO_NAMES)).max(11).optional() }).strict(),
  why: z.object({ version, run: id.optional(), finding: id.optional(), part: nameSchema.optional(), url: text.optional(), selector: selector.optional(), width: px.optional(), state: nameSchema.optional(), scenario: z.enum(SCENARIO_NAMES).optional(), try: z.array(cssChange).min(1).max(6).optional() }).strict(),
  preview: z.object({
    ...target, ...conditions,
    /** Changes the part file lists, by name. */
    changes: z.array(nameSchema).max(8).optional(),
    /** Changes given here. Each one is a candidate of its own. */
    tries: z.array(z.array(cssChange).min(1).max(6, "a try has at most 6 entries")).max(6, "at most 6 tries").optional(),
    want: wantSchema.optional(), reference: text.optional(),
    scenarios: z.array(z.enum(SCENARIO_NAMES)).max(11).optional(),
    /** The conditions of an earlier finding are always looked at too. */
    run: id.optional(),
  }).strict(),
  history: z.object({ version, part: nameSchema.optional(), finding: id.optional(), record: z.boolean().optional(), label: z.string().max(80).optional() }).strict(),
  speed: z.object({ version, part: nameSchema.optional(), recipe: nameSchema.optional(), timing: nameSchema.optional(), against: text.optional(), budget: conditions.budget }).strict(),
  library: z.object({ version, op: z.enum(["list", "show", "compare", "reuse"]).optional(), name: nameSchema.optional(), part: nameSchema.optional(), role: nameSchema.optional(), theme: nameSchema.optional(), state: nameSchema.optional() }).strict(),
} as const;
export type FrontKind = keyof typeof FRONT;
export const FRONT_KINDS = Object.keys(FRONT) as FrontKind[];
export type SpecOf<K extends FrontKind> = z.output<(typeof FRONT)[K]>;

/** Command in a terminal for each kind, and what words without a dash mean, in order. */
export const COMMAND: Record<FrontKind, { name: string; words: readonly string[] }> = {
  auto: { name: "check", words: [] },
  help: { name: "help", words: ["ask"] },
  demo: { name: "demo", words: ["case"] },
  chaos: { name: "stress", words: ["part"] },
  why: { name: "why", words: ["run", "finding"] },
  preview: { name: "preview", words: ["part"] },
  history: { name: "history", words: ["part"] },
  speed: { name: "speed", words: ["part"] },
  library: { name: "library", words: ["op", "name"] },
};

type Form = "text" | "number" | "numbers" | "names" | "yes" | "css" | "want";
export interface Flag { flag: string; key: string; form: Form; value?: string; help: string }
/** Options of the simple commands. Two flags for one key are two words for the same thing. */
export const FLAGS: readonly Flag[] = [
  { flag: "page", key: "url", form: "text", value: "<file or URL>", help: "The page: an HTML file, or a page on localhost." },
  { flag: "url", key: "url", form: "text", value: "<url>", help: "The same as --page." },
  { flag: "reference", key: "reference", form: "text", value: "<image>", help: "The design: the picture it should look like." },
  { flag: "image", key: "image", form: "text", value: "<image>", help: "A screenshot, instead of a page." },
  { flag: "part", key: "part", form: "text", value: "<name>", help: "A part described in design-checks/<name>.json." },
  { flag: "component", key: "part", form: "text", value: "<name>", help: "The same as --part." },
  { flag: "recipe", key: "recipe", form: "text", value: "<name>", help: "A saved check." },
  { flag: "selector", key: "selector", form: "text", value: "<css>", help: "Look at this one element." },
  { flag: "width", key: "width", form: "number", value: "<px>", help: "Window width." },
  { flag: "height", key: "height", form: "number", value: "<px>", help: "Window height." },
  { flag: "widths", key: "widths", form: "numbers", value: "<px,px>", help: "Window widths to look at." },
  { flag: "color-scheme", key: "colorScheme", form: "text", value: "<mode>", help: "light or dark." },
  { flag: "state", key: "state", form: "text", value: "<name>", help: "One state of the part." },
  { flag: "states", key: "states", form: "names", value: "<name,name>", help: "States of the part to try." },
  { flag: "with", key: "scenarios", form: "names", value: "<name,name>", help: `Content to try: ${SCENARIO_NAMES.slice(1).join(", ")}.` },
  { flag: "with", key: "scenario", form: "text", value: "<name>", help: "Content to try." },
  { flag: "budget", key: "budget", form: "text", value: "<size>", help: "quick, standard or deep: how much is looked at. It never allows more." },
  { flag: "again", key: "again", form: "yes", help: "Run the last check again. It stands alone, without a page or part next to it." },
  { flag: "run", key: "run", form: "text", value: "<id>", help: "An earlier result. Without it, the last one." },
  { flag: "finding", key: "finding", form: "text", value: "<id>", help: "One finding of that result." },
  { flag: "check", key: "finding", form: "text", value: "<id>", help: "The same as --finding." },
  { flag: "change", key: "changes", form: "names", value: "<name,name>", help: "Changes the part file lists." },
  { flag: "try", key: "tries", form: "css", value: "<css rule>", help: 'A change of your own, for example "#menu { max-width: 960px }". Repeatable.' },
  { flag: "try", key: "try", form: "css", value: "<css rule>", help: "Show what this change moves." },
  { flag: "want", key: "want", form: "want", value: "<goal>", help: 'What it should reach, for example "#menu width 960".' },
  { flag: "timing", key: "timing", form: "text", value: "<name>", help: "An interaction the part file describes." },
  { flag: "against", key: "against", form: "text", value: "<file or URL>", help: "The page before the change." },
  { flag: "record", key: "record", form: "yes", help: "Keep today's look and check results." },
  { flag: "label", key: "label", form: "text", value: "<text>", help: "A name for what is kept." },
  { flag: "role", key: "role", form: "text", value: "<name>", help: "Only this kind of part, for example button." },
  { flag: "theme", key: "theme", form: "text", value: "<name>", help: "Only this theme." },
];

const keysOf = (kind: FrontKind): string[] => Object.keys(FRONT[kind].shape);
export const flagsOf = (kind: FrontKind): Flag[] => FLAGS.filter((f) => keysOf(kind).includes(f.key));

/**
 * A word as it can be typed in PowerShell, cmd and POSIX shells alike. Undefined when they do not agree
 * on it: names come from projects and pages, and half a name must never become a command of its own.
 */
export function quoted(word: string): string | undefined {
  if (/^<[\w ,.:/-]+>$/.test(word)) return word;
  // Without quotes PowerShell takes a comma for a list, and cmd puts a variable in place of %NAME%.
  if (/^[\w./][\w./:=@+-]*$/.test(word)) return word;
  // PowerShell takes curly quotes for quotes. A \ at the end would hide the closing quote.
  if (!word || /["\u2018-\u201f\p{Cc}\u2028\u2029]|\\$|%(?![0-9a-f]{2})[a-z_][^%]*%/iu.test(word)) return undefined;
  if (!/[$`!]/.test(word)) return `"${word}"`;
  // Only single quotes keep these as they are. cmd does not know them, so nothing may be left that it acts on.
  return /['&|<>^%]/.test(word) ? undefined : `'${word}'`;
}

/** "localhost:3000" is an address, although it was typed without http://. Nothing else is guessed. */
export const withHttp = (word: string): string => (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(word) ? `http://${word}` : word);

/** How many letters apart two words are, for "did you mean". Names are short, so the plain version is fine. */
export function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}
/** The name that was probably meant: two letters off, one for a short name. */
export const closest = (word: string, names: readonly string[]): string | undefined =>
  names.map((n) => ({ n, d: distance(word.toLowerCase(), n) })).filter((x) => x.d <= (x.n.length > 4 ? 2 : 1)).sort((a, b) => a.d - b.d)[0]?.n;

/** CSS changes as rules that can be copied. */
export const cssText = (list: readonly CssChange[]): string => {
  const by = new Map<string, string[]>();
  for (const c of list) by.set(c.selector, [...(by.get(c.selector) ?? []), `${c.property}: ${c.value}`]);
  return [...by].map(([s, d]) => `${s} { ${d.join("; ")} }`).join(" ");
};

/** CSS means the same with either kind of quote, and only ' can stand between the quotes of a shell. */
const cssWord = (css: string): string | undefined => quoted(css.includes("'") ? css : css.replace(/"/g, "'"));

/** The command that asks for exactly this. Undefined when it needs a spec file: see quoted. */
export function commandFor(check: string, spec: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(FRONT, check)) return undefined;
  const kind = check as FrontKind;
  const out: (string | undefined)[] = ["design-inspector", COMMAND[kind].name];
  const left = new Map(Object.entries(spec).filter(([k, v]) => k !== "version" && v !== undefined));
  for (const w of COMMAND[kind].words) {
    const v = left.get(w);
    if (typeof v !== "string") break;
    out.push(quoted(v));
    left.delete(w);
  }
  for (const [key, v] of left) {
    const f = flagsOf(kind).find((x) => x.key === key);
    if (!f) return undefined;
    if (f.form === "yes") {
      if (v === true) out.push(`--${f.flag}`);
      else if (typeof v === "string") out.push("--again", "--run", quoted(v));
    } else if (f.form === "css") {
      const groups = key === "tries" ? (v as CssChange[][]) : [v as CssChange[]];
      for (const g of groups) out.push(`--${f.flag}`, cssWord(cssText(g)));
    } else if (f.form === "want") {
      const w = v as Want;
      out.push(`--${f.flag}`, cssWord(`${w.selector} ${w.what} ${w.px}`));
    } else out.push(`--${f.flag}`, (key === "selector" ? cssWord : quoted)(Array.isArray(v) ? v.join(",") : String(v)));
  }
  return out.includes(undefined) ? undefined : out.join(" ");
}

/** One declaration of a rule. A ";" between quotes or brackets, as in a data address, does not end it. */
const DECLARATION = /(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:"[^"]*"|'[^']*'|[^()"'])*\)|[^;"'()]|["'()])+/g;
/** The declarations between the braces of a rule. */
export const declarations = (body: string): string[] => body.match(DECLARATION) ?? [];

/**
 * What to type for "design-inspector" here. Started as "node <folder>/dist/cli.js", as in a clone or an
 * installed plugin, the short name works only when it is on the path. The MCP server keeps the name, so that
 * its replies name no folder of the computer, except where a person has to type a command: then `full` gives
 * the whole path, which works from the project folder of any shell.
 */
export function programName(argv: readonly string[] = process.argv, path = process.env.PATH ?? "", cwd = process.cwd(), full = false): string {
  const file = argv[1] ?? "";
  const known = path.split(delimiter).some((d) => d && ["design-inspector", "design-inspector.cmd"].some((f) => existsSync(join(d, f))));
  if (!/[\\/]cli\.js$/.test(file) || (argv[2] === "mcp" && !full) || known) return "design-inspector";
  const near = relative(cwd, file);
  // Every shell takes / in a path, also on Windows.
  const word = quoted((full || near.startsWith("..") || isAbsolute(near) ? file : near).split(sep).join("/"));
  return word ? `node ${word}` : "design-inspector";
}
let program: string | undefined;
const COMMAND_IN_TEXT = /(?<![\w./\\-])design-inspector(?= (?:check|video|help|demo|stress|why|preview|history|speed|library|allow|approve|rewind|doctor|debug|inspect|compare|annotate|mcp|--help)\b)/g;
const isJson = (text: string): boolean => {
  if (!/^\s*[{[]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};
/** The text with `name` in every command of it. Without a name, what is to be typed here. */
export function withProgram(text: string, name?: string): string {
  let json: boolean | undefined;
  return text.replace(COMMAND_IN_TEXT, () => {
    const typed = name ?? (program ??= programName());
    // In a reply printed as JSON the quotes around a path stay escaped, or it could not be read back.
    return (json ??= isJson(text)) ? JSON.stringify(typed).slice(1, -1) : typed;
  });
}
/** Text for the terminal, with every command in it as it can be typed here. */
export const asStarted = (text: string): string => withProgram(text);

/** A reply of a check is at most this long, as JSON. */
const TYPED_REPLY = 2_270;
interface Lists { headline?: unknown; problems?: unknown[]; next?: unknown[]; evidence?: unknown[]; details?: unknown; file?: unknown; notes?: unknown[]; commands?: string; moreProblems?: number; moreInFile?: number }

/**
 * A reply of the MCP server, with each command in it as the person can type it: `name` from programName.
 * A text comes back as a text. A reply that would get too long names the whole command in its headline and
 * says once what to type for the others, and only then leaves out entries, which its result file has. A reply
 * that was too long without any of this keeps all it had.
 */
export function typedReply<T>(reply: T, name: string): T {
  if (name === "design-inspector") return reply;
  const put = (text: string): string => text.replace(COMMAND_IN_TEXT, () => name);
  if (typeof reply === "string") return (put(reply) === reply ? reply : `${put(reply)}\nRun it in the project folder.`) as T;
  const before = JSON.stringify(reply);
  const all = JSON.parse(before, (_, x: unknown) => (typeof x === "string" ? put(x) : x)) as Lists;
  if (JSON.stringify(all) === before) return reply;
  all.commands = "Run a command in the project folder.";
  const size = (o: Lists) => JSON.stringify(o).length;
  if (size(all) <= TYPED_REPLY) return all as T;
  const out = JSON.parse(before) as Lists;
  if (typeof out.headline === "string") out.headline = put(out.headline);
  out.commands = `Run a command in the project folder, with ${name} in place of design-inspector.`;
  if (before.length > TYPED_REPLY) return out as T;
  const fewer = (list: unknown[] | undefined, most: number) => {
    if (list && list.length > most) list.splice(most);
  };
  const problems = out.problems?.length ?? 0;
  // What is left out is counted where the reply counts it already, so that there is one number.
  const told = out.notes?.findIndex((n) => /^\d+ more findings? (is|are) in /.test(String(n))) ?? -1;
  const toldBefore = told >= 0 ? parseInt(String(out.notes![told]), 10) : 0;
  const counted = out.moreProblems;
  const steps: (() => unknown)[] = [
    () => fewer(out.next, 1),
    () => fewer(out.problems, 3),
    () => Object.values((out.details ?? {}) as Record<string, unknown>).forEach((v) => Array.isArray(v) && fewer(v, 3)),
    () => out.details && (out.details = { inFile: out.file }),
    () => fewer(out.problems, 1),
    () => fewer(out.evidence, 1),
  ];
  for (const step of steps) {
    if (size(out) + 20 <= TYPED_REPLY) break;
    step();
    const left = problems - (out.problems?.length ?? 0);
    if (!left) continue;
    if (told >= 0) out.notes![told] = `${toldBefore + left} more findings are in ${String(out.file)}.`;
    else if (counted !== undefined) out.moreProblems = counted + left;
    else out.moreInFile = left;
  }
  return out as T;
}
