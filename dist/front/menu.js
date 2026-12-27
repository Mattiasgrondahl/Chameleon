// The small menu of a command without a target, and the lines the simple commands print. Showing it
// looks at nothing: no folder is searched, no browser starts, nothing is written.
import { createInterface } from "node:readline/promises";
import { CAPABILITIES, exampleHere } from "./capabilities.js";
import { action } from "./result.js";
import { route } from "./route.js";
import { commandFor, withHttp } from "./specs.js";
export const CHOICES = [
    { key: "1", label: "Try a built-in example", command: "design-inspector demo", next: action("Try a built-in example", "demo") },
    { key: "2", label: "Check a page or compare two images", command: "design-inspector check --page <file or URL> --reference <image>", next: action("Check a page", "auto", { url: "<page or screenshot>", reference: "<design image, or Enter for none>" }) },
    { key: "3", label: "Investigate a previous result", command: "design-inspector why", next: action("Explain the last finding", "why") },
    { key: "4", label: "More tools and saved recipes", command: "design-inspector help" },
];
export const menuText = () => ["Design Inspector", ...CHOICES.map((c) => `  ${c.key}  ${c.label}`), "Choose a number or describe what you want to check."].join("\n");
/** For a caller that is no person: the same choices, each with the command that does it. */
export const menuJson = () => ({ tool: "design-inspector", needs: "target", choices: CHOICES.map(({ key, label, command, next }) => ({ key, label, command, ...(next ? { check: next.check, spec: next.spec } : {}) })), help: "design-inspector --help" });
/** Every tool with one example, and what is saved in this project. */
export function toolsText(parts = [], recipes = []) {
    const width = Math.max(...CAPABILITIES.map((c) => c.name.length));
    return [
        "What Design Inspector can check:",
        ...CAPABILITIES.map((c) => `  ${c.name.padEnd(width)}  ${exampleHere(c.example, parts)}`),
        "",
        parts.length ? `Parts described here: ${parts.join(", ")}. Check one with: design-inspector check --part ${parts[0]}` : "No part is described in this project yet (docs/COMMANDS.md shows how).",
        recipes.length ? `Saved checks: ${recipes.join(", ")}. Run one with: design-inspector check --recipe ${recipes[0]}` : "No check is saved yet. Add --save <name> to one that you want to keep.",
        "",
        'In your own words also works: design-inspector help "does it break on phones"',
    ].join("\n");
}
const HOLE = /^<([^<>]+)>$/;
/** Every "<...>" in a spec, however deep: something only the person can fill in. */
export const holesOf = (v) => (typeof v === "string" ? (HOLE.test(v) ? [v] : []) : v && typeof v === "object" ? Object.values(v).flatMap(holesOf) : []);
/** Show the menu, ask for what is missing, and return what to run. Undefined: nothing was chosen. */
export async function askMenu(print) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const closed = new Promise((r) => rl.once("close", () => r(undefined)));
    const say = async (q) => (await Promise.race([rl.question(q), closed]))?.trim().replace(/^(["'])(.*)\1$/, "$2");
    /** Undefined: the person left. "": there was no answer, so what it belongs to is left out. */
    const fill = async (v) => {
        if (typeof v === "string") {
            const hole = HOLE.exec(v);
            return hole ? say(`${hole[1]}: `) : v;
        }
        if (!v || typeof v !== "object")
            return v;
        const out = (Array.isArray(v) ? [] : {});
        for (const [k, x] of Object.entries(v)) {
            const got = await fill(x);
            if (got === undefined || got === "")
                return got;
            out[k] = got;
        }
        return out;
    };
    try {
        print(menuText());
        for (let tries = 0; tries < 3; tries++) {
            const answer = await say("> ");
            if (!answer)
                return undefined;
            const choice = CHOICES.find((c) => c.key === answer);
            if (choice && !choice.next)
                return "tools";
            let next = choice?.next;
            if (!next) {
                const r = route(answer);
                print(r.say);
                next = r.next[0];
                if (!next) {
                    if (r.capability)
                        print(`Example: ${exampleHere(r.capability.example)}`);
                    print("Choose a number, or say it in other words. Enter ends this.");
                    continue;
                }
            }
            const spec = {};
            for (const [k, v] of Object.entries(next.spec)) {
                const value = await fill(v);
                if (value === undefined)
                    return undefined;
                if (value !== "")
                    spec[k] = value;
            }
            if (typeof spec.url === "string")
                spec.url = withHttp(spec.url);
            // A picture in place of the page: then it is a screenshot.
            if (typeof spec.url === "string" && /\.(png|jpe?g|webp)$/i.test(spec.url)) {
                spec.image = spec.url;
                delete spec.url;
            }
            return { ...next, spec };
        }
        return undefined;
    }
    finally {
        rl.close();
    }
}
const TAG = { pass: "FITS", fail: "FOUND", unknown: "NOT KNOWN", skipped: "" };
/** One result, as a person reads it: the answer, what was found, what was not looked at, what to do next. */
export function resultText(r, report) {
    const tag = r.needs ? { target: "", input: "", permission: "NEEDS YOUR YES", browser: "NO BROWSER" }[r.needs] : TAG[r.verdict];
    const lines = [`${tag ? `${tag}: ` : ""}${r.headline}`];
    const rest = r.problems.filter((p) => !r.headline.toLowerCase().includes(p.detail.toLowerCase()));
    for (const p of rest)
        lines.push(`  ${p.verdict === "fail" ? "found   " : "unknown "} ${p.detail}`);
    const show = r.details.show;
    if (Array.isArray(show))
        for (const s of show)
            lines.push(`  ${s}`);
    if (r.tested)
        lines.push("", `Looked at: ${r.tested}.`);
    if (r.skipped?.length)
        lines.push(`Not looked at: ${r.skipped.join("; ")}.`);
    for (const n of r.notes)
        lines.push(`Note: ${n}`);
    // Right after this result "why" means this result, so its handle is not printed.
    if (r.next?.length)
        lines.push("", "Next:", ...r.next.map((n) => `  ${n.label}: ${commandFor(n.check, n.check === "why" && n.spec.run === r.run ? { ...n.spec, run: undefined } : n.spec) ?? `design-inspector check ${n.check} <spec.json>, with the "spec" that stands under "next" in ${r.needs ? "the answer with --json" : r.file}. A terminal would misread its signs.`}`));
    // An answer to "how do I" without a next step still ends in something to type.
    else if (r.check === "help" && typeof r.details.example === "string")
        lines.push("", `Command: ${r.details.example}`, ...(r.details.example.includes("<spec.json>") ? [`<spec.json> is described in docs/${r.details.read === "scenes.md" ? "SCENES" : "CHECKS"}.md.`] : []));
    if (!r.needs && r.check !== "help")
        lines.push("", `Report: ${report}`);
    return lines.join("\n");
}
