// The video command. What only the owner may do is here and nowhere else: putting a draft of a skill in use,
// and forgetting. No tool of an agent reaches those two.
import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { InputError, plainText } from "../capture.js";
import { sha256 } from "../checks/baseline.js";
import { runCheck } from "../checks/run.js";
import { FrontUsage } from "../front/cli.js";
import { asStarted } from "../front/specs.js";
import { claimedSteps, installDraft, listDrafts, readDraft, validateDraft } from "./drafts.js";
import { outOption, VIDEO_OPS, VIDEO_WORDS } from "./index.js";
import { forget, LESSON_ID, listLessons, readCollections, readLesson, usageOf, videoRoot } from "./store.js";
import { DETAILS } from "./timeline.js";
const OWNER = ["list", "forget", "drafts", "validate", "approve"];
const RANGE = ["from", "to"];
const KEEP = ["private"];
/** Which options say something for which step. Any other is refused: ignored in silence is worse. */
const TAKES = {
    look: [...RANGE, ...KEEP, "detail", "fps"],
    frames: [...RANGE, "at", "box", "fps"],
    track: [...RANGE, ...KEEP, "at", "box", "fps"],
    camera: [...RANGE, "fps"],
    effects: [...RANGE, "box", "plate", "fps"],
    views: [...RANGE, "fps"],
    compare: ["camera", "effects", "align", "fps"],
    learn: [...KEEP, "transcript", "title", "topic", "collection", "keep-transcript", "detail", "fps"],
    ask: [...RANGE, ...KEEP, "at", "id", "collection", "video", "transcript", "fps"],
    note: [],
    draft: ["id", "collection", "description"],
    list: [],
    forget: ["collection", "measurements", "all", "yes"],
    drafts: [],
    validate: [],
    approve: [],
};
export const VIDEO_OPTIONS = [...new Set(Object.values(TAKES).flat())];
export const VIDEO_SHARED = ["out", "browser", "summary", "strict", "json", "seconds"];
/** 1500ms, 1.5s, 1:05 or 1:02:03. A bare number could mean either, so it is refused. */
export function timeOf(raw, flag) {
    const t = raw.trim();
    const unit = /^(\d+(?:\.\d+)?)\s*(ms|s)$/.exec(t);
    if (unit)
        return Number(unit[1]) * (unit[2] === "s" ? 1000 : 1);
    const c = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(t);
    if (c && (Number(c[3]) >= 60 || (c[1] !== undefined && Number(c[2]) >= 60)))
        throw new FrontUsage(`--${flag} "${t}" is no time: seconds, and minutes after an hour, go up to 59.`);
    if (c)
        return Math.round(((Number(c[1] ?? 0) * 60 + Number(c[2])) * 60 + Number(c[3])) * 1000);
    throw new FrontUsage(`--${flag} needs a time such as 1.5s, 1500ms or 1:05, not "${t.slice(0, 40)}".`);
}
function boxOf(raw) {
    // PowerShell hands over 1,2,3,4 as "1 2 3 4".
    const n = raw.split(/[\s,]+/).filter(Boolean).map(Number);
    if (n.length !== 4 || n.some((x) => !Number.isFinite(x) || x < 0) || !n[2] || !n[3])
        throw new FrontUsage(`--box needs left, top, width and height in px of the video: --box 40,60,32,32`);
    return { x: n[0], y: n[1], width: n[2], height: n[3] };
}
const amount = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** Left to the check itself, a typo here comes back as the words of a schema. */
function numberOf(raw, flag, example) {
    const n = Number(raw);
    if (!(n > 0) || !Number.isFinite(n))
        throw new FrontUsage(`--${flag} needs a number above 0, such as ${example}, not "${String(raw).slice(0, 40)}".`);
    return n;
}
/** As in the schemas of the steps. */
function secondsOf(raw, op) {
    const n = numberOf(raw, "seconds", "180");
    const least = op === "compare" ? 10 : 5;
    if (n < least || n > 900 || !Number.isInteger(n))
        throw new FrontUsage(`--seconds needs a whole number from ${least} to 900 with ${op}, not ${n}.`);
    return n;
}
function oneOf(raw, flag, names) {
    if (names.includes(String(raw)))
        return String(raw);
    throw new FrontUsage(`--${flag} is one of ${names.join(", ")}, not "${String(raw).slice(0, 40)}".`);
}
const HOW = {
    look: "video look <video>",
    frames: "video frames <video> [--at 1.5s] [--at 2s]",
    track: "video track <video> [--box x,y,w,h --at 1.5s]",
    camera: "video camera <video>",
    effects: "video effects <video> [--plate 2s]",
    views: "video views <video>",
    compare: "video compare <reference> <current>",
    learn: "video learn [video] [--transcript words.srt]",
    ask: "video ask \"your question\" [--id vid-...] [--video clip.webm] [--transcript words.srt]",
    draft: "video draft <name> --id vid-...",
};
export async function specOf(op, words, v, baseDir) {
    const need = (n) => { if (words.length !== n)
        throw new FrontUsage(`Write it like this: design-inspector ${HOW[op]}`); };
    const video = async (path) => {
        const dir = (await stat(resolve(baseDir, path)).catch(() => undefined))?.isDirectory();
        if (dir && !v.fps)
            throw new FrontUsage(`${plainText(path)} is a folder. Say how many pictures a second it has: --fps 30`);
        if (!dir && v.fps && op !== "compare")
            throw new FrontUsage("--fps is for a folder of pictures. A video file has its own times.");
        return dir ? { folder: path, fps: numberOf(v.fps, "fps", "30") } : path;
    };
    const time = (k) => (v[k] === undefined ? undefined : timeOf(String(v[k]), k));
    const [from, to] = [time("from"), time("to")];
    const times = v.at === undefined ? [] : [v.at].flat().map((t) => timeOf(String(t), "at"));
    if (times.length > 1 && op !== "frames")
        throw new FrontUsage(`${op} takes one --at. Several times are for: design-inspector ${HOW.frames}`);
    const at = times.length ? times[0] : undefined;
    const range = from !== undefined || to !== undefined ? { range: { ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) } } : {};
    const pick = (...keys) => Object.fromEntries(keys.filter((k) => v[k] !== undefined).map((k) => [k, v[k]]));
    const seconds = v.seconds === undefined ? {} : { seconds: secondsOf(v.seconds, op) };
    const spec = { version: 1, op, ...seconds };
    const detail = v.detail === undefined ? {} : { detail: oneOf(v.detail, "detail", DETAILS) };
    const box = v.box === undefined ? undefined : boxOf(String(v.box));
    switch (op) {
        case "look":
            need(1);
            return { ...spec, video: await video(words[0]), ...range, ...detail, ...pick("private") };
        case "frames":
            need(1);
            return { ...spec, video: await video(words[0]), ...range, ...(times.length ? { at: times, single: times.length === 1 } : {}), ...(box ? { crop: box } : {}) };
        case "track":
            need(1);
            if (at !== undefined && !box)
                throw new FrontUsage("--at says when --box is true. Give --box as well.");
            return { ...spec, video: await video(words[0]), ...range, ...pick("private"), ...(box ? { things: [{ id: "thing", box, ...(at !== undefined ? { at } : {}) }] } : {}) };
        case "camera":
        case "views":
            need(1);
            return { ...spec, video: await video(words[0]), ...range };
        case "effects":
            need(1);
            return { ...spec, video: await video(words[0]), ...range, ...(box ? { region: box } : {}), ...(v.plate !== undefined ? { plate: time("plate") } : {}) };
        case "compare": {
            need(2);
            const [a, b] = [await video(words[0]), await video(words[1])];
            if (v.fps && typeof a === "string" && typeof b === "string")
                throw new FrontUsage("--fps is for a folder of pictures. These are video files, which have their own times.");
            return { ...spec, reference: { video: a }, current: { video: b }, ...(v.align === undefined ? {} : { align: oneOf(v.align, "align", ["first-change", "start", "stretch"]) }), ...pick("camera"), ...(v.effects ? { effects: {} } : {}) };
        }
        case "learn":
            if (words.length > 1 || (!words.length && !v.transcript))
                need(1);
            if (v.fps && !words.length)
                throw new FrontUsage("--fps is for a folder of pictures, and none was given.");
            return { ...spec, ...(words[0] ? { video: await video(words[0]) } : {}), ...detail, ...pick("transcript", "title", "collection", "private"), ...(v.topic ? { topics: v.topic } : {}), ...(v["keep-transcript"] ? { keepTranscript: true } : {}) };
        case "ask":
            if (words.length > 1)
                need(1);
            if (words[0] && (await stat(resolve(baseDir, words[0])).catch(() => undefined)))
                throw new FrontUsage(`${plainText(words[0])} is a file, and the question comes first. Write it like this: design-inspector video ask "your question" --video <file>`);
            if (Array.isArray(v.id) && v.id.length > 1)
                throw new FrontUsage("ask takes one --id. To ask several videos at once, put them in a --collection.");
            if (v.fps && !v.video)
                throw new FrontUsage("--fps is for a folder of pictures, given with --video.");
            return { ...spec, ...(words[0] ? { question: words[0] } : {}), ...(v.video ? { video: await video(String(v.video)) } : {}), ...pick("collection", "transcript", "private"), ...(v.id ? { id: [v.id].flat()[0] } : {}), ...(at !== undefined ? { at } : range) };
        case "draft":
            need(1);
            return { ...spec, name: words[0], ...pick("collection", "description"), ...(v.id ? { ids: [v.id].flat() } : {}) };
        case "note": throw new FrontUsage("Notes have several fields, so they come from a file: design-inspector check video notes.json");
    }
}
const line = (x) => (x === null || typeof x !== "object" ? String(x) : Array.isArray(x) ? x.map(line).join(", ") : Object.entries(x).map(([k, v]) => `${k} ${v !== null && typeof v === "object" ? `(${line(v)})` : String(v)}`).join("  "));
/** The answer for a person, the same for `video look clip.webm` and `check video spec.json`. */
export function printVideo(r, outDir, print) {
    print(`${{ pass: r.done ? "OK" : "FITS", fail: "DIFFERS", unknown: "NOT KNOWN", skipped: "NOT CHECKED" }[r.verdict]}: ${r.headline}`);
    for (const p of r.problems)
        print(`  ${p.verdict === "fail" ? "differs " : "unknown "} ${p.detail}`);
    for (const [k, v] of Object.entries(r.details)) {
        if (k === "more" || (Array.isArray(v) && !v.length) || (v !== null && typeof v === "object" && !Object.keys(v).length))
            continue;
        if (Array.isArray(v)) {
            print(`  ${k}:`);
            for (const x of v)
                print(`    ${line(x)}`);
        }
        else
            print(`  ${k}: ${line(v)}`);
    }
    for (const n of r.notes)
        if (!/^Shortened/.test(n))
            print(`Note: ${n}`);
    if (r.details.more)
        print(`Left out here: ${Object.entries(r.details.more).map(([k, n]) => `${n} ${k}`).join(", ")}. All of it: ${join(outDir, r.file)}`);
    print(`\nReport: ${join(outDir, r.page)}`);
}
export async function runVideoCommand(words, sh) {
    const [said, ...rest] = words;
    const all = [...VIDEO_OPS.filter((o) => o !== "note"), ...OWNER];
    const op = said === undefined ? undefined : Object.hasOwn(VIDEO_WORDS, said) ? VIDEO_WORDS[said] : said === "analyses" ? "look" : said;
    if (!op || !Object.hasOwn(TAKES, op))
        throw new FrontUsage(`video needs a step: ${all.join(", ")}. For a start: design-inspector video look clip.webm`);
    const odd = Object.keys(sh.values).find((k) => !TAKES[op].includes(k) && !VIDEO_SHARED.includes(k));
    if (odd)
        throw new FrontUsage(`--${odd} does nothing with video ${said}.`);
    if (OWNER.includes(op))
        return ownerStep(op, rest, sh);
    const r = await runCheck(sh.ctx, "video", await specOf(op, rest, sh.values, sh.ctx.baseDir));
    if (sh.values.json)
        sh.print(JSON.stringify(r));
    else
        printVideo(r, sh.ctx.outDir, sh.print);
    if (sh.values.summary) {
        const { checkMarkdown, writeSummary } = await import("../summary.js");
        await writeSummary(resolve(String(sh.values.summary)), checkMarkdown(r));
    }
    return r.verdict === "fail" || (sh.values.strict && r.verdict !== "pass") ? 1 : 0;
}
async function ownerStep(op, words, sh) {
    const { ctx, print, values: v } = sh;
    // Asked for data, words for a person are no answer.
    if (v.json && (op === "approve" || op === "forget"))
        throw new FrontUsage(`video ${op} is for a person and has no --json.`);
    const name = () => { if (words.length !== 1)
        throw new FrontUsage(`${op} needs the name of one draft: design-inspector video ${op} <name>. The drafts: design-inspector video drafts`); return words[0]; };
    const draftText = (n) => readDraft(ctx.outDir, n).catch((err) => {
        throw err instanceof InputError && /^There is no draft/.test(err.message) ? new InputError(`${err.message.replace(/\.$/, "")} in ${plainText(ctx.outDir)}. One that was made with --out is found with the same --out.`) : err;
    });
    if (op === "drafts") {
        const l = await listDrafts(ctx.outDir);
        if (v.json) {
            print(JSON.stringify({ drafts: l }));
            return 0;
        }
        print(l.length ? `Drafts, none of them in use because of this list:\n${l.map((d) => `  ${d}`).join("\n")}` : "There are no drafts.");
        return 0;
    }
    if (op === "validate") {
        const text = await draftText(name());
        const { problems } = validateDraft(text);
        if (v.json) {
            print(JSON.stringify({ draft: words[0], problems, claimedSteps: claimedSteps(text) }));
            return problems.some((p) => p.stops) ? 1 : 0;
        }
        for (const p of problems)
            print(`  line ${p.line}: ${p.stops ? "MUST BE FIXED, it" : "it"} ${p.what}`);
        const stops = problems.filter((p) => p.stops).length;
        const claimed = claimedSteps(text);
        print(stops ? `NO: ${stops} ${stops === 1 ? "problem stops" : "problems stop"} this draft.` : `OK: nothing in it stops it. Whether it is right is for you to judge.${claimed ? ` ${amount(claimed, "step")} of its workflow ${claimed === 1 ? "was" : "were"} only said in a video: read ${claimed === 1 ? "it" : "each of them"}.` : ""}`);
        return stops ? 1 : 0;
    }
    if (op === "approve") {
        const text = await draftText(name());
        const { problems } = validateDraft(text);
        if (problems.some((p) => p.stops)) {
            print(`This draft has problems that must be fixed first: design-inspector video validate ${words[0]}${outOption(ctx)}`);
            return 1;
        }
        print(`${plainText(text)}\nThis puts the text above in use as a skill of this project, .claude/skills/${words[0]}/SKILL.md. Claude will follow it. Its content comes from videos.`);
        if (!sh.terminal) {
            print(`Your answer is needed at the keyboard. Run this in a terminal of your own: design-inspector video approve ${words[0]}${outOption(ctx)}${process.platform === "win32" ? `\nIn Git Bash: winpty ${asStarted(`design-inspector video approve ${words[0]}${outOption(ctx)}`).replace(/^design-inspector/, "design-inspector.cmd")}` : ""}`);
            return 2;
        }
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const answer = await Promise.race([rl.question("Put it in use? Type yes: "), new Promise((r) => rl.once("close", () => r("")))]);
        rl.close();
        if (answer.trim().toLowerCase() !== "yes") {
            print("Nothing was installed.");
            return 0;
        }
        print(`Installed: ${await installDraft(ctx.baseDir, ctx.outDir, words[0], sha256(text))}. To take it out of use, delete that folder.`);
        return 0;
    }
    const root = videoRoot([ctx.baseDir]);
    if (op === "list") {
        if (words.length)
            throw new FrontUsage("video list takes no words.");
        const [{ list, damaged }, sets, use] = [await listLessons(root), await readCollections(root), await usageOf(root)];
        if (v.json) {
            print(JSON.stringify({ videos: list.map((l) => ({ id: l.id, title: l.title, things: l.items.length, topics: l.topics, words: !!l.segments })), damaged, collections: sets, measurements: use.measurements, bytes: use.bytes, folder: root }));
            return 0;
        }
        for (const l of list)
            print(`  ${l.id}  ${plainText(l.title)}  ${amount(l.items.length, "thing")}${l.segments ? ", with the words" : ""}${l.topics.length ? `  [${l.topics.join(", ")}]` : ""}`);
        for (const id of damaged)
            print(`  ${id}  damaged, not used`);
        for (const [k, ids] of Object.entries(sets))
            print(`  collection ${k}: ${ids.join(" ")}`);
        print(`${list.length} remembered, ${amount(use.measurements, "saved measurement")}, ${(use.bytes / 1e6).toFixed(1)} MB in ${root}`);
        return 0;
    }
    // ---- forget
    const what = [words.length === 1 && { id: words[0] }, v.collection !== undefined && { collection: String(v.collection) }, v.measurements && { measurements: true }, v.all && { all: true }].filter((x) => !!x);
    if (what.length !== 1 || words.length > 1)
        throw new FrontUsage("video forget needs one of: an id, --collection <name>, --measurements or --all.");
    const w = what[0];
    if (!v.yes) {
        const use = await usageOf(root);
        // Nothing is promised to go that is not there. A damaged one is there, and a text that is no id says so itself.
        const own = "id" in w ? await readLesson(root, w.id).catch((err) => { if (!LESSON_ID.test(w.id))
            throw err; return null; }) : null;
        if ("id" in w && own === undefined)
            throw new InputError(`Nothing is remembered as ${w.id}. The ids: design-inspector video list`);
        if ("collection" in w && !Object.hasOwn(await readCollections(root), w.collection))
            throw new InputError(`There is no collection "${plainText(w.collection)}".`);
        const title = own?.title;
        print(`${"id" in w ? `This removes what was learned as ${w.id}${title ? ` (${plainText(title)})` : ""}, with its measurements.` : "collection" in w ? `This removes the collection "${plainText(w.collection)}". The videos in it stay remembered.` : "measurements" in w ? `This removes ${amount(use.measurements, "saved measurement")}. They can be made again.` : `This removes everything remembered about videos: ${amount(use.lessons, "video")} and ${amount(use.measurements, "measurement")}.`} It cannot be undone. Nothing was removed yet. To go ahead, add --yes.`);
        return 0;
    }
    const n = await forget(root, w);
    if (!n.lessons && !n.measurements && !n.collections)
        throw new InputError("There was nothing to remove.");
    print(`Removed: ${n.lessons} videos, ${n.measurements} measurements, ${n.collections} collections. Pictures and results in the report folder are not part of this: delete ${plainText(ctx.outDir)} yourself if you want them gone.`);
    return 0;
}
