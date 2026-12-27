// The simple commands in a terminal. It only translates: words and options become the spec of a check,
// and runCheck does the same with it as for the MCP tool.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { plainText } from "../capture.js";
import { readJson } from "../checks/baseline.js";
import { CHECKS, runCheck } from "../checks/run.js";
import { replaceFile } from "../report.js";
import { componentSchema } from "../rewind/spec.js";
import { wordIs } from "./auto.js";
import { allow, disallow, GRANT_DAYS, mayPlay, whatItAllows } from "./grants.js";
import { resultText, toolsText } from "./menu.js";
import { loadPart, notALink, partNames, PARTS_DIR } from "./part.js";
import { nameRule, nameSchema } from "./play.js";
import { loadRecipe, recipeNames, recipeSchema, RECIPES_DIR, saveRecipe } from "./recipe.js";
import { asStarted, closest, COMMAND, commandFor, declarations, flagsOf, FRONT, quoted, withHttp } from "./specs.js";
/** Input that cannot be understood: exit code 2, with the hint to --help. */
export class FrontUsage extends Error {
}
const RULE = /\s*([^{}]+?)\s*\{([^{}]*)\}/g;
/** ".card { padding: 24px; gap: 8px }" as single CSS changes. */
export function cssChanges(raw) {
    const rules = [...raw.matchAll(RULE)];
    const out = rules.flatMap(([, selector, body]) => declarations(body).flatMap((d) => {
        const i = d.indexOf(":");
        return i > 0 && d.slice(i + 1).trim() ? [{ selector, property: d.slice(0, i).trim().toLowerCase(), value: d.slice(i + 1).trim() }] : [];
    }));
    if (!out.length || raw.replace(RULE, "").trim())
        throw new FrontUsage(`"${raw.slice(0, 80)}" is not a CSS rule. Write it as ".card { padding: 24px }".`);
    return out;
}
function valueOf(form, raw, flag) {
    const text = Array.isArray(raw) ? raw.map(String) : [String(raw)];
    // PowerShell hands over 1280,390 as "1280 390". No name and no number has a space in it.
    const parts = () => text.flatMap((t) => t.split(/[\s,]+/)).filter(Boolean);
    const number = (t) => {
        if (!/^\d+(\.\d+)?$/.test(t))
            throw new FrontUsage(`--${flag} must be a number, not "${t.slice(0, 40)}".`);
        return Number(t);
    };
    if (form === "yes")
        return true;
    if (form === "number")
        return number(text[0]);
    if (form === "numbers" || form === "names") {
        const list = parts();
        if (!list.length)
            throw new FrontUsage(`--${flag}: it needs a value.`);
        return form === "numbers" ? list.map(number) : list;
    }
    if (form === "css")
        return text.map(cssChanges);
    if (form === "want") {
        const m = /^(.+)\s+(width|height|left|top)\s+(\d+(?:\.\d+)?)(?:px)?$/.exec(text[0].trim());
        if (!m)
            throw new FrontUsage(`--${flag} must name an element, an edge and a size, for example "#menu width 960".`);
        return { selector: m[1], what: m[2], px: Number(m[3]) };
    }
    return text[0];
}
/** Kinds of `check <kind> <spec.json>` that are no command of their own. */
export const SPEC_KINDS = CHECKS.filter((c) => !Object.hasOwn(FRONT, c));
const listed = (names) => `${names.slice(0, 8).join(", ")}${names.length > 8 ? ` and ${names.length - 8} more` : ""}`;
/** Words that name nothing here: what they look like, and what was probably meant. */
function misread(word, words, baseDir) {
    const said = `"${word.slice(0, 80)}"`;
    if (/^\d+$/.test(word))
        return new FrontUsage(`${said} is a number. Write several widths with commas: --widths 390,1280.`);
    const names = (dir) => { try {
        return readdirSync(join(baseDir, dir)).filter((f) => f.endsWith(".json") && f !== "library.json").map((f) => f.slice(0, -5)).filter((n) => nameSchema.safeParse(n).success).sort();
    }
    catch {
        return [];
    } };
    const [parts, saved] = [names(PARTS_DIR), names(RECIPES_DIR)];
    const path = resolve(baseDir, word);
    // A name with a space can be a file or a folder all the same: what is there is never a wish.
    const spaced = /\s/.test(word);
    const likeAPath = /[\\/]|\.json$/i.test(word);
    const wish = `For a wish in your own words: ${commandFor("help", { ask: words.join(" ") }) ?? 'design-inspector help "..."'}`;
    if (words.length > 2 || (spaced && !likeAPath && !existsSync(path)))
        return new FrontUsage(`That is no page, picture or name. ${wish}`);
    if (existsSync(path) && statSync(path).isDirectory())
        return new FrontUsage(`${said} is a folder. Name an HTML file in it${existsSync(join(path, "index.html")) ? `: ${commandFor("auto", { url: join(word, "index.html") })}` : "."}`);
    if (/\.json$/i.test(word)) {
        const name = word.replace(/^.*[\\/]|\.json$/gi, "");
        return new FrontUsage([...parts, ...saved].includes(name) ? `Name it without its folder and ending: design-inspector check ${name}` : `${said} is a spec file. Say which check reads it: design-inspector check <kind> ${quoted(word) ?? "<spec.json>"}. Kinds: ${SPEC_KINDS.join(", ")}.`);
    }
    // A sentence can have a slash or end in a file name, so it is also told how to ask.
    if (spaced && !existsSync(path))
        return new FrontUsage(`There is no file ${said} here. ${wish}`);
    if (existsSync(path) || /[.:/\\]/.test(word))
        return new FrontUsage(`${existsSync(path) ? `${said} is not something this can look at.` : `There is no file ${said} here.`}${/^[\w.-]{2,}:\d+(\/|$)/.test(word) ? ` Perhaps http://${word} was meant.` : ""} A page is an HTML file, or an address that starts with http://. A picture is a PNG, JPEG or WebP file.`);
    if (word === "again")
        return new FrontUsage("Did you mean: design-inspector check --again");
    const kind = closest(word, SPEC_KINDS);
    const guess = existsSync(`${path}.html`) ? `${word}.html` : closest(word, [...parts, ...saved]) ?? (kind && `design-inspector check ${kind} <spec.json>`);
    return new FrontUsage(`There is no part or saved check ${said}.${guess ? ` Did you mean ${guess}?` : ""} ${parts.length ? `Parts here: ${listed(parts)}.` : "No part is described in this project yet."}${saved.length ? ` Saved checks: ${listed(saved)}.` : ""}`);
}
/** A value the command cannot use, said with the option as it was typed. */
function checked(kind, spec, values) {
    const i = FRONT[kind].safeParse(spec).error?.issues[0];
    if (!i)
        return;
    const flag = flagsOf(kind).find((f) => f.key === i.path[0] && values[f.flag] !== undefined);
    const value = i.path.reduce((v, k) => v?.[k], spec);
    const size = (n, origin) => (origin === "string" ? `${n} characters` : origin === "array" ? `${n} values` : `${n}`);
    const known = i.code === "invalid_value" ? i.values.map(String) : [];
    const guess = closest(String(value), known);
    const why = i.code === "too_small" && value === "" ? "it needs a value"
        : i.code === "too_small" ? `at least ${size(i.minimum, i.origin)}, not ${JSON.stringify(value)}`
            : i.code === "too_big" ? `at most ${size(i.maximum, i.origin)}`
                : known.length ? `"${String(value).slice(0, 80)}" is not known. ${guess ? `Did you mean ${guess}? ` : ""}Known: ${known.join(", ")}`
                    : i.code === "invalid_type" ? "it has to be a whole number"
                        : i.code === "unrecognized_keys" ? `it does not take ${i.keys.join(", ")}`
                            : `"${String(value).slice(0, 80)}" does not fit: ${i.message}`;
    throw new FrontUsage(`${flag ? `--${flag.flag}` : COMMAND[kind].name}: ${why}.`);
}
/** Turn words and options into the spec of `kind`. An option that kind does not know is refused before this. */
export function specFrom(kind, words, values, baseDir) {
    const spec = {};
    const set = (key, v, said) => {
        if (spec[key] !== undefined)
            throw new FrontUsage(`${said} was given twice.`);
        spec[key] = key === "url" || key === "against" ? withHttp(String(v)) : v;
    };
    const isPage = (w) => { const is = wordIs(w, baseDir); return is === "page" || (!is && withHttp(w) !== w); };
    for (const f of flagsOf(kind))
        if (values[f.flag] !== undefined)
            set(f.key, f.key === "try" ? valueOf(f.form, values[f.flag], f.flag).flat() : valueOf(f.form, values[f.flag], f.flag), `--${f.flag}`);
    if (kind === "auto") {
        if (values.run !== undefined) {
            if (!spec.again)
                throw new FrontUsage("--run goes with --again.");
            spec.again = values.run;
        }
        const images = [];
        for (const w of words) {
            if (isPage(w))
                set("url", w, "The page");
            else if (wordIs(w, baseDir) === "image")
                images.push(w);
            else if (wordIs(w, baseDir) === "name")
                set("part", w, "The part");
            else
                throw misread(w, words, baseDir);
        }
        if (images.length > 2)
            throw new FrontUsage("At most two images can be compared: the design and a screenshot.");
        // Two images without a word on which is which: only their owner knows.
        if (images.length === 2)
            throw new FrontUsage(`Which one is the design? Write: design-inspector check --reference <design> --image <screenshot>`);
        // One image next to a page is the design. On its own it is a screenshot.
        if (images[0])
            set(spec.url || spec.image ? "reference" : "image", images[0], "The image");
    }
    else {
        const slots = COMMAND[kind].words;
        if (kind === "help") {
            if (words.length)
                spec.ask = words.join(" ");
        }
        else {
            if (words.length > slots.length)
                throw new FrontUsage(`${COMMAND[kind].name} takes ${slots.length ? `at most ${slots.length} word${slots.length > 1 ? "s" : ""} (${slots.join(", ")})` : "no words"}. Put quotes around a value with spaces.`);
            words.forEach((w, i) => {
                if (isPage(w) && "url" in FRONT[kind].shape)
                    return set("url", w, "The page");
                if (slots[i] === "part" && !nameSchema.safeParse(w).success)
                    throw misread(w, words, baseDir);
                set(slots[i], w, `The ${slots[i]}`);
            });
        }
    }
    // A plain name can be a part or a recipe. A part of that name goes first, except before what --save
    // wrote under it: the part alone asks an easier question and would answer "fits".
    const file = (dir) => join(baseDir, dir, `${String(spec.part)}.json`);
    const saved = () => {
        try {
            const r = JSON.parse(readFileSync(file(RECIPES_DIR), "utf8"));
            // A saved "stress" or "preview" presses or changes things, which a plain "check" must not start doing.
            return r.targetKey === spec.part && (r.sweep === true || (kind === "auto" && r.task === "check"));
        }
        catch {
            return false;
        }
    };
    // A stress test that asks for states or content, by an option or by the part itself, is more than the saved widths.
    const onlyWidths = () => {
        try {
            return spec.states === undefined && spec.scenarios === undefined && !JSON.parse(readFileSync(file(PARTS_DIR), "utf8")).play;
        }
        catch {
            return false;
        }
    };
    const instead = () => values.save === undefined && (kind === "auto" || (kind === "chaos" && onlyWidths())) && saved();
    if ("recipe" in FRONT[kind].shape && words.includes(String(spec.part)) && existsSync(file(RECIPES_DIR)) && (!existsSync(file(PARTS_DIR)) || instead())) {
        spec.recipe = spec.part;
        delete spec.part;
    }
    return spec;
}
/** Run one of the simple commands and print it. Returns the exit code. */
export async function runFrontCommand(kind, spec, sh) {
    // A recipe saved for another kind of check is run as what it is.
    let check = kind;
    if ((kind === "auto" || kind === "chaos") && typeof spec.recipe === "string") {
        const { recipe } = await loadRecipe(sh.ctx, spec.recipe);
        // `stress --save` on a page writes a sweep, which the simple check runs.
        if (kind === "auto" || recipe.sweep)
            check = recipe.task === "check" ? "auto" : recipe.task;
    }
    checked(check, spec, sh.values);
    const keep = sh.values.save === undefined ? undefined : await saver(sh, String(sh.values.save), check, spec);
    const r = await runCheck(sh.ctx, check, spec);
    const saved = r.needs ? undefined : await keep?.();
    if (sh.values.json)
        sh.print(JSON.stringify({ ...r, ...(saved ? { saved } : {}), ...(r.next ? { next: r.next.map((n) => { const c = commandFor(n.check, n.spec); return { ...n, command: c && asStarted(c) }; }) } : {}) }, null, 2));
    else {
        sh.print(kind === "help" && !spec.ask ? toolsText(await partNames(sh.ctx.baseDir), await recipeNames(sh.ctx.baseDir)) : resultText(r, join(sh.ctx.outDir, r.page)));
        if (saved)
            sh.print(`Saved: ${saved}. Run it with: design-inspector check --recipe ${String(sh.values.save)}`);
        else if (sh.values.save !== undefined)
            sh.print("Nothing was saved, because this check did not run.");
    }
    if (sh.values.summary) {
        const { checkMarkdown, writeSummary } = await import("../summary.js");
        await writeSummary(resolve(String(sh.values.summary)), checkMarkdown(r));
    }
    if (r.needs)
        return 2;
    // The demo breaks its own sample on purpose. That it found the mistake is no failure.
    if (kind === "demo")
        return 0;
    return r.verdict === "fail" || (sh.values.strict && r.verdict !== "pass" && kind !== "help") ? 1 : 0;
}
/** What a recipe has no place for, and what to do instead. */
const NOT_KEPT = {
    again: "Name the page or part again, with --save",
    reference: "A design image is named each time",
    image: "A picture is named each time",
    against: "The page before a change is named each time",
    run: "The conditions of an earlier result are not part of a saved check. Name them with --widths, --states and --with",
};
/**
 * Decide whether --save can keep this check, before it runs: a long run must not end in "that name is
 * taken". What a recipe cannot hold is refused by its name, because a saved check that asks an easier
 * question would answer "fine". Returns what writes the files.
 */
async function saver(sh, name, kind, spec) {
    const { baseDir } = sh.ctx;
    const task = { auto: "check", chaos: "chaos", preview: "preview", speed: "speed" }[kind];
    if (!task)
        throw new FrontUsage(`${COMMAND[kind].name} cannot be saved. Saved checks are: check, stress, preview, speed.`);
    if (!nameSchema.safeParse(name).success)
        throw new FrontUsage(`--save: "${name.slice(0, 80)}" cannot be a name. Use ${nameRule(name)}.`);
    if (spec.recipe)
        throw new FrontUsage(`This already is the recipe "${String(spec.recipe)}".`);
    const refuse = (key, instead) => { throw new FrontUsage(`A saved check cannot hold --${flagsOf(kind).find((f) => f.key === key).flag}. ${instead}. Nothing was run.`); };
    for (const key of Object.keys(NOT_KEPT))
        if (spec[key] !== undefined)
            refuse(key, NOT_KEPT[key]);
    // Without a target the run only asks for one.
    if (!spec.part && !spec.url)
        return undefined;
    for (const d of [PARTS_DIR, RECIPES_DIR])
        notALink(join(baseDir, d));
    const tries = spec.tries;
    const want = spec.want;
    let widths = [...new Set([...(spec.widths ?? []), ...(spec.width ? [spec.width] : [])])];
    const partFile = `${PARTS_DIR}/${String(spec.part ?? name)}.json`;
    let height = spec.height ?? 800;
    let component;
    if (spec.part) {
        const { part } = await loadPart(sh.ctx, String(spec.part));
        if (!spec.height)
            ({ height } = part.viewport);
        else if (!widths.length)
            widths = [part.viewport.width, ...part.widths];
        if (tries)
            refuse("tries", `Add the change to "play.changes" in ${partFile}, then use --change <its name>`);
        const goal = part.play?.goal;
        if (want && !(goal?.selector === want.selector && goal.what === want.what && goal.px === want.px))
            refuse("want", `Put ${JSON.stringify(want)} into "play.goal" in ${partFile}`);
        if (spec.colorScheme && spec.colorScheme !== part.colorScheme)
            refuse("colorScheme", `${partFile} says it: "colorScheme"`);
    }
    else {
        if (typeof spec.selector !== "string")
            throw new FrontUsage("To save a check, name the element with --selector: a saved check is about one part of a page.");
        if (/^https?:.*[?@]/i.test(String(spec.url)))
            throw new FrontUsage("An address with a query or a sign-in is not saved. Use a plain address.");
        if (existsSync(join(baseDir, partFile)))
            throw new FrontUsage(`There already is a part "${name}". Use it with --part ${name}, or choose another name.`);
        component = { version: 1, component: name, url: spec.url, target: spec.selector, viewport: { width: widths[0] ?? 1280, height }, ...(spec.colorScheme ? { colorScheme: spec.colorScheme } : {}), ...(tries ? { play: { changes: Object.fromEntries(tries.map((t, i) => [`change-${i + 1}`, t])), ...(want ? { goal: want } : {}) } } : {}) };
        const bad = componentSchema.safeParse(component).error?.issues[0];
        if (bad)
            throw new FrontUsage(`This cannot be saved as a part. ${bad.path.join(".")}: ${bad.message}.`);
    }
    // A page without a part file was looked at for widths where it breaks. The recipe does that again.
    const sweep = !spec.part && (task === "check" || task === "chaos");
    const use = task === "preview" ? (spec.changes ?? tries?.map((_, i) => `change-${i + 1}`) ?? []) : spec.timing ? [spec.timing] : [];
    const made = recipeSchema.safeParse({
        schemaVersion: 1, name, targetKey: spec.part ?? name, task: sweep ? "check" : task, ...(sweep ? { sweep } : {}), viewports: widths.map((width) => ({ width, height })),
        states: (sweep ? undefined : spec.states) ?? [], scenarios: (sweep ? undefined : spec.scenarios) ?? [], use, budget: spec.budget ?? (sweep || task === "check" || task === "speed" ? "quick" : "standard"),
    });
    if (!made.success)
        throw new FrontUsage(`This cannot be saved. ${made.error.issues[0].path.join(".")}: ${made.error.issues[0].message}.`);
    const file = join(baseDir, RECIPES_DIR, `${name}.json`);
    if (existsSync(file) && JSON.stringify(recipeSchema.safeParse(await readJson(file, "Recipe").catch(() => undefined)).data) !== JSON.stringify(made.data))
        throw new FrontUsage(`There already is another recipe "${name}". Choose another name, or remove ${RECIPES_DIR}/${name}.json first. Nothing was run.`);
    return async () => {
        if (component) {
            await mkdir(join(baseDir, PARTS_DIR), { recursive: true });
            await replaceFile(join(baseDir, partFile), `${JSON.stringify(component, null, 2)}\n`);
        }
        return [...(component ? [partFile] : []), await saveRecipe(sh.ctx, made.data)].join(" and ");
    };
}
/**
 * `allow <part>`: the owner's yes to clicking and test content. It asks at the keyboard. There is no
 * option that answers for the owner, and no tool of an agent reaches this.
 */
export async function runAllow(words, sh) {
    const known = await partNames(sh.ctx.baseDir);
    if (words.length !== 1)
        throw new FrontUsage(`allow needs the name of one part: design-inspector allow <part>. ${known.length ? `Parts here: ${known.join(", ")}.` : "No part is described in this project yet."}`);
    if (sh.values.remove) {
        sh.print((await disallow(sh.ctx, words[0])) ? `"${words[0]}" is no longer allowed.` : `"${words[0]}" was not allowed.`);
        return 0;
    }
    const part = await loadPart(sh.ctx, words[0]);
    sh.print(["This allows Design Inspector to use the part, and not only look at it.", ...whatItAllows(part).map((l) => `  ${plainText(l).replace(/[\t\n]+/g, " ")}`), `  For ${GRANT_DAYS} days, in this project, and only while the part file and the approved locks it plays stay as they are.`].join("\n"));
    const now = await mayPlay(sh.ctx, part);
    if (now.ok) {
        sh.print(now.why === "allowed" ? "It is allowed already." : "This is a bundled example, so nothing has to be allowed.");
        return 0;
    }
    if (!sh.terminal) {
        sh.print(`Your answer is needed at the keyboard. Run this in a terminal of your own: design-inspector allow ${words[0]}${process.platform === "win32" ? `\nIn Git Bash: winpty ${asStarted(`design-inspector allow ${words[0]}`).replace(/^design-inspector/, "design-inspector.cmd")}` : ""}`);
        return 2;
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await Promise.race([rl.question("Allow this? Type yes: "), new Promise((r) => rl.once("close", () => r("")))]);
    rl.close();
    if (answer.trim().toLowerCase() !== "yes") {
        sh.print("Nothing was allowed.");
        return 0;
    }
    const g = await allow(sh.ctx, part);
    sh.print(`Allowed until ${g.until.slice(0, 10)}. Take it back with: design-inspector allow ${words[0]} --remove`);
    return 0;
}
