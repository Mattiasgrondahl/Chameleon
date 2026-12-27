// What the owner allowed. Clicking through a page and swapping its content needs a yes that is about
// this project, this part and a limited time. It is kept in the owner's private folder, outside every
// project, so a cloned repository, a recipe or a page cannot bring its own.
//
// Only the terminal command `design-inspector allow` writes here. No tool an agent gets does.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { InputError, plainText } from "../capture.js";
import { readJson, sha256 } from "../checks/baseline.js";
import { normaliseUrl } from "../inspect.js";
import { redactUrl } from "../redact.js";
import { replaceFile } from "../report.js";
import { projectKey, realFolder, storeRoot } from "../rewind/store.js";
import { SCENARIO_NAMES, unsupported } from "./play.js";
const FILE = "allowed.json";
export const GRANT_DAYS = 30;
/** The sample pages that load nothing beside themselves. index.html runs a script next to it, which a copy could replace. */
const SAMPLES = ["inventory.html", "settings.html"].map((f) => join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "playground", f));
/** More steps than this nobody reads before saying yes. */
const MOST_STEPS = 60;
const fileFor = (baseDir) => join(storeRoot([baseDir]), projectKey(baseDir), FILE);
async function read(baseDir) {
    const file = fileFor(baseDir);
    if (!existsSync(file))
        return [];
    await realFolder(dirname(file), false);
    const j = (await readJson(file, "List of what you allowed").catch(() => undefined));
    if (j?.version !== 1 || !Array.isArray(j.allowed))
        return [];
    return j.allowed.filter((g) => typeof g?.part === "string" && typeof g.digest === "string" && Number.isFinite(Date.parse(g.until)));
}
let bundled;
/** The bundled example pages, by content: a copy counts, a changed one does not. */
const bundledPages = () => (bundled ??= Promise.all(SAMPLES.map(async (f) => sha256((await readFile(f, "utf8")).replace(/\r\n/g, "\n")))).then((l) => new Set(l)));
/** True for a page that came with the plugin: it holds nothing of the owner's. */
export async function isBundled(url, baseDir) {
    try {
        const u = new URL(normaliseUrl(url, baseDir));
        if (u.protocol !== "file:")
            return false;
        return (await bundledPages()).has(sha256(readFileSync(fileURLToPath(new URL(u.pathname, "file:///")), "utf8").replace(/\r\n/g, "\n")));
    }
    catch {
        return false;
    }
}
/** The part file, and the steps of the approved locks of its page: a change in either is another question. */
const boundTo = (p) => (p.locks?.length ? sha256(JSON.stringify([p.digest, p.locks])).slice(0, 32) : p.digest);
/** Whether playing with this part is allowed now. Worked out again for every run. */
export async function mayPlay(ctx, p) {
    if (await isBundled(ctx.pageUrl(p.part.url), ctx.baseDir))
        return { ok: true, why: "bundled example" };
    if (!p.key || !p.file)
        return { ok: false, why: "Clicking or swapping content needs a part file, so that you can see beforehand what will be done." };
    const mine = (await read(ctx.baseDir)).filter((g) => g.part === p.key);
    const digest = boundTo(p);
    if (!mine.length)
        return { ok: false, why: `Clicks and test content on "${p.key}" need your yes, and you have not given it yet.` };
    if (!mine.some((g) => g.digest === digest))
        return { ok: false, why: `The part file of "${p.key}"${p.locks?.length ? ", or a lock of its page," : ""} changed since you allowed clicks and test content on it.` };
    if (!mine.some((g) => g.digest === digest && Date.parse(g.until) > Date.now()))
        return { ok: false, why: `Your yes to clicks and test content on "${p.key}" ran out.` };
    return { ok: true, why: "allowed" };
}
/** A value of a file on one line: it can neither move the cursor nor push the rest out of sight. */
const line = (s) => plainText(s).replace(/[\s\u115f\u1160\u200b-\u200f\u2800\u3164\uffa0]+/g, " ").trim();
/** What can change something comes first. */
const ORDER = ["click", "type", "press", "focus", "hover"];
/** Everything that is done on the page, each thing once. Waiting and comparing are not listed. */
function doneBy(p) {
    const { part } = p;
    const say = (s) => (s.op === "key" ? [`press ${s.key}`] : s.op === "type" ? [`type into ${line(s.target)}`] : s.op === "click" || s.op === "focus" || s.op === "hover" ? [`${s.op} ${line(s.target)}`] : []);
    const own = [...part.steps, ...Object.values(part.play?.states ?? {}).flat(), ...Object.values(part.play?.timing ?? {}).map((t) => t.trigger), ...part.checks.flatMap((c) => c.steps)].flatMap(say);
    const locks = (p.locks ?? []).flatMap((l) => l.steps.flatMap(say).map((s) => `${s} (for the approved lock "${l.name}")`));
    const rank = (s) => ORDER.indexOf(s.split(" ", 1)[0]);
    return [...new Set([...own, ...locks])].sort((a, b) => rank(a) - rank(b));
}
/** What a yes would cover, in plain words, one thing on each line. Nothing is left out: a list too long to read is refused. */
export function whatItAllows(p) {
    const { play, url } = p.part;
    const does = doneBy(p);
    if (does.length > MOST_STEPS)
        throw new InputError(`"${p.key}" takes ${does.length} different steps, more than anyone reads before saying yes (at most ${MOST_STEPS}). Describe it as several smaller parts.`);
    return [
        `Page: ${line(redactUrl(url))}`,
        ...(does.length ? ["It will do this on the page:", ...does.map((d) => `  ${d}`)] : ["It takes no steps on the page."]),
        `It will swap content in a copy of the page: ${SCENARIO_NAMES.filter((s) => s !== "normal" && !unsupported(play, s)).join(", ")}.`,
        ...(Object.keys(play?.timing ?? {}).length ? ["speed --against takes the same steps on the page you name there: a file of this project, or another page at the same address."] : []),
        "Always in a throwaway browser page. Requests that send something to a server (POST, PUT, PATCH, DELETE) are refused, also while the page closes, and a shared worker is not started. A page that saves with a plain link, or over an open WebSocket, is not covered by that: point the part file at test data.",
    ];
}
export async function allow(ctx, p, days = GRANT_DAYS) {
    if (!p.key || !p.file)
        throw new InputError("Only a part with a part file can be allowed.");
    const file = fileFor(ctx.baseDir);
    await realFolder(dirname(file), true);
    await mkdir(dirname(file), { recursive: true });
    const g = { part: p.key, digest: boundTo(p), until: new Date(Date.now() + days * 86_400_000).toISOString() };
    const rest = (await read(ctx.baseDir)).filter((x) => x.part !== p.key && Date.parse(x.until) > Date.now());
    await replaceFile(file, `${JSON.stringify({ version: 1, allowed: [...rest, g] }, null, 1)}\n`);
    return g;
}
export async function disallow(ctx, key) {
    const all = await read(ctx.baseDir);
    const rest = all.filter((x) => x.part !== key);
    if (rest.length === all.length)
        return false;
    await replaceFile(fileFor(ctx.baseDir), `${JSON.stringify({ version: 1, allowed: rest }, null, 1)}\n`);
    return true;
}
