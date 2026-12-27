// "demo": the real engine on a page that came with the plugin, told as a story in three separate parts.
//
//   1 on purpose   what this file changed. Written here, and never given to the engine.
//   2 found        what the engine said about two pictures and a page. Never written here.
//   3 corrected    what was left after the engine's own proposal was tried in a throwaway page.
//
// The three may disagree. That is shown and not smoothed over. The design is drawn afresh from the
// correct page each time, so the fonts of this computer are the same on both sides.
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { capturePage, InputError } from "../capture.js";
import { cssText } from "../checks/debug.js";
import { saveEvidence, sideBySide } from "../checks/evidence.js";
import { groupFindings, plainProblemsOf, supportedTrial } from "../compact.js";
import { loadImage } from "../compare.js";
import { confinePath, confineUrl } from "../confine.js";
import { compareAndExplain } from "../diagnose.js";
import { captureOptionsFrom, runInspection } from "../inspect.js";
import { Experiment } from "../lab/experiment.js";
import { ensureOutDir, replaceFile } from "../report.js";
import { loadPart, notALink } from "./part.js";
import { action } from "./result.js";
export const PLAYGROUND = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "playground");
/** Pictures for a computer without a browser. scripts/build-playground.ts draws them. */
export const PICTURES = { design: "design.png", changed: "changed.png" };
const HEIGHT = 800;
/** Changes the engine may try. The first one that holds is enough for a demo. */
const TRIALS = 4;
/** The cases with a name. Each is only another way to write some settings. */
const NAMED = { clean: "at-1280", width: "cap-960", "width-and-colour": "cap-960-odd", narrow: "at-390-cap-960" };
export const CASES = ["story", ...Object.keys(NAMED), "settings"];
/** Settings with a number: the address parameter, its limits, the value of the correct page, and what is said about another. */
const SIZES = {
    at: { from: 320, to: 1440 },
    cap: { from: 300, to: 1400, right: 1120, say: (n) => `the inventory grows to ${n} px at most, not to 1120 px` },
    pad: { from: 0, to: 64, right: 20, say: (n) => `the space inside its edge is ${n} px, not 20 px` },
    gap: { from: 0, to: 48, right: 12, say: (n) => `the gap between the items is ${n} px, not 12 px` },
};
const LINE = "3d5277";
/** "cap-960-odd" as settings of inventory.html. Undefined when it is not one. */
export function setupOf(name) {
    const words = (Object.hasOwn(NAMED, name) ? NAMED[name] : name).split("-");
    const q = new Map();
    const named = new Set();
    const said = [];
    let width = 1280;
    while (words.length) {
        const key = words.shift();
        if (named.has(key))
            return undefined;
        named.add(key);
        if (Object.hasOwn(SIZES, key)) {
            const [size, n] = [SIZES[key], Number(words.shift() || NaN)];
            if (!Number.isInteger(n) || n < size.from || n > size.to)
                return undefined;
            if (!size.say)
                width = n;
            // The correct value is no change.
            else if (n !== size.right) {
                q.set(key, String(n));
                said.push(size.say(n));
            }
        }
        else if (key === "line" && /^[0-9a-f]{6}$/.test(words[0] ?? "")) {
            const line = words.shift();
            if (line !== LINE) {
                q.set(key, line);
                said.push(`its border is #${line}, not #${LINE}`);
            }
        }
        else if (key === "long") {
            q.set(key, "1");
            said.push("every item has a long name");
        }
        else if (key === "no" && words.shift() === "art") {
            q.set("art", "none");
            said.push("the pictures of the items are missing");
        }
        else if (key === "odd") {
            q.set(key, "Moon Kite");
            said.push("the picture of the Moon Kite is white, not blue");
        }
        else
            return undefined;
    }
    return { width, query: q.size ? `?${new URLSearchParams([...q])}` : "", said };
}
/** What the engine said, as sentences for a person. */
function sentences(r) {
    const all = groupFindings(r.findings, r.selectorTotals).map((g) => {
        const f = g.members[0];
        return { low: g.group.severity === "low", found: { id: g.group.id, text: `${plainProblemsOf([g])[0]}${f.element ? ` (${f.element})` : ""}.`, element: f.element, box: f.region } };
    });
    return { main: all.filter((x) => !x.low).map((x) => x.found), small: all.filter((x) => x.low).map((x) => x.found) };
}
/** The same context, but everything is read from the folder of the playground. Reports stay with the caller. */
const inside = (ctx, folder) => ({
    ...ctx,
    baseDir: folder,
    readPath: (p) => confinePath(p, { baseDir: folder }),
    pageUrl: (u) => confineUrl(u, { baseDir: folder }),
    allowFileUrl: (href) => { try {
        confineUrl(href, { baseDir: folder });
        return true;
    }
    catch {
        return false;
    } },
    reuseBrowser: true,
});
async function reportFolder(ctx) {
    const dir = join(ctx.outDir, "demo");
    await ensureOutDir(ctx.outDir);
    notALink(dir);
    await ensureOutDir(dir);
    return dir;
}
/** Draw the correct page, inspect the changed one against that picture, and try what the engine proposes. */
export async function measure(ctx, s, folder = PLAYGROUND) {
    const c = inside(ctx, folder);
    const dir = await reportFolder(ctx);
    const window = { width: s.width, height: HEIGHT };
    const open = { ...captureOptionsFrom(c), ...window };
    const design = (await capturePage({ ...open, url: new URL(confineUrl("inventory.html?", { baseDir: folder })).href, dom: false })).screenshot;
    // Another demo may run in the same report folder, and each has to be held against its own picture.
    const own = await mkdtemp(join(dir, "run-"));
    const reference = join(own, "design.png");
    const url = c.pageUrl(`inventory.html${s.query || "?"}`);
    let result;
    try {
        await replaceFile(reference, design);
        ({ result } = await runInspection({ ...c, reference, url, ...window, outDir: dir, reset: true, trials: TRIALS }));
    }
    finally {
        await rm(own, { recursive: true, force: true });
    }
    const pictures = { design: await loadImage(design), changed: await loadImage(result.currentPng) };
    const change = result.trial && supportedTrial(result.trial)?.change;
    let fix;
    if (change) {
        // Looked at again from the start, with every element compared: the trial only measured its own boxes.
        const overrides = change.selectors.flatMap((selector) => Object.entries(change.css).map(([property, value]) => ({ selector, property, value })));
        const page = await capturePage({ ...open, url, layout: true, overrides });
        pictures.corrected = await loadImage(page.screenshot);
        const left = sentences(await compareAndExplain(pictures.design, pictures.corrected, { elements: page.elements, elementsTruncated: page.elementsTruncated, pageColors: page.pageColors }));
        fix = { css: cssText(change.css), on: change.selectors.join(", "), left: left.main, small: left.small.length };
    }
    return { ...sentences(result), fix, notes: result.warnings, pictures };
}
const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const sentence = (parts) => { const s = parts.join(", and "); return `${s[0].toUpperCase()}${s.slice(1)}.`; };
const whole = (i) => ({ x: 0, y: 0, width: i.width, height: i.height });
const picture = async (ctx, name, label, image, boxes = []) => saveEvidence(ctx.outDir, `demo-${name}`, await sideBySide([{ label, image, marks: boxes.flatMap((box) => (box ? [{ box }] : [])) }], whole(image), 0));
/** What came of the engine's proposal, in words. */
export function corrected(m) {
    if (!m.main.length && !m.small.length)
        return "Nothing was found, so nothing was corrected.";
    if (!m.fix)
        return "The engine proposed no change that held in a trial, so nothing was corrected.";
    const { css, on, left, small } = m.fix;
    const tried = `The engine proposed "${css}" on ${on}. Tried in a throwaway page:`;
    if (!left.length && !small)
        return `${tried} no difference is left.`;
    if (!left.length)
        return `${tried} ${count(small, "small difference")} ${small === 1 ? "is" : "are"} left.`;
    return `${tried} not all right yet, ${count(left.length, "difference")} ${left.length === 1 ? "is" : "are"} left. ${left[0].text}`;
}
const tally = (main, small) => `${count(main.length, "difference")}${small.length ? ` and ${small.length} smaller` : ""}`;
/** The report as a path that opens from the user's folder. */
function reportPath(ctx) {
    const file = join(ctx.outDir, "demo", "report.html");
    const near = relative(ctx.baseDir, file);
    return (near.startsWith("..") || isAbsolute(near) ? file : near).replace(/\\/g, "/");
}
const full = (ctx) => `The full comparison is in ${reportPath(ctx)}.`;
const three = (purpose, found, after) => [`1. Changed on purpose: ${purpose}`, `2. Found by the engine: ${found}`, `3. After the correction: ${after}`];
const more = (not) => [["story", "The whole story"], ["width-and-colour", "Two mistakes at once"], ["settings", "Another page"]].filter(([c]) => c !== not).slice(0, 2).map(([c, label]) => action(label, "demo", c === "story" ? {} : { case: c }));
/** One case with the inventory, as a result. */
async function inventoryCase(ctx, name, s, folder) {
    const m = await measure(ctx, s, folder);
    const differs = m.main.length + m.small.length > 0;
    const purpose = s.said.length ? sentence(s.said) : "Nothing. This is the correct page.";
    const found = !differs ? `no difference at ${s.width} px.` : `${tally(m.main, m.small)}. ${(m.main[0] ?? m.small[0]).text}`;
    const frames = [
        { label: "As designed", evidence: await picture(ctx, "1-as-designed", `As designed, ${s.width} px`, m.pictures.design) },
        { label: "Changed on purpose", evidence: await picture(ctx, "2-changed-on-purpose", "Changed on purpose", m.pictures.changed) },
        ...(differs ? [{ label: "What the engine marked", evidence: await picture(ctx, "3-found-by-the-engine", "What the engine marked", m.pictures.changed, (m.main.length ? m.main : m.small).map((f) => f.box)) }] : []),
        ...(m.pictures.corrected ? [{ label: "After the correction", evidence: await picture(ctx, "4-after-the-correction", "After the correction, in a throwaway page", m.pictures.corrected, m.fix.left.map((f) => f.box)) }] : []),
    ];
    const story = three(purpose, found, corrected(m));
    const checks = [
        ...m.main.map((f) => ({ id: f.id, verdict: "fail", detail: f.text })),
        ...(m.small.length ? [{ id: "smaller", verdict: "fail", detail: `${count(m.small.length, "smaller difference")}, often only side effects. All of them are in ${reportPath(ctx)}.` }] : []),
        // Only visible with the first mistake out of the way: a finding of its own.
        ...(m.fix?.left ?? []).map((f) => ({ id: `after-${f.id}`, verdict: "fail", detail: `Still there after the correction: ${f.text}` })),
        ...(differs ? [] : [{ id: "same-look", verdict: "pass", detail: `The page looks as designed at ${s.width} px.` }]),
    ];
    return {
        verdict: differs ? "fail" : "pass",
        headline: differs ? (m.main[0] ?? m.small[0]).text : `No difference at ${s.width} px. ${s.said.length ? "The page was changed, but the change does not show at this window width." : "Nothing was changed, and nothing was found."}`,
        checks, films: [{ title: "The same page, step by step", frames, start: frames.length > 2 ? 2 : 0 }], evidence: frames.map((f) => f.evidence),
        lead: [...story, full(ctx)],
        details: { show: story }, full: { onPurpose: s.said, found: { main: m.main, smaller: m.small }, afterCorrection: m.fix },
        notes: m.notes, tested: `a page that came with Design Inspector, at ${s.width} by ${HEIGHT} px`,
        skipped: ["a page of yours"],
        next: more(name),
    };
}
/** The second page: another subject, and another kind of mistake. It only shows in a narrow window with a long text. */
export async function settingsCase(ctx, folder = PLAYGROUND) {
    const c = inside(ctx, folder);
    const part = await loadPart(c, "settings");
    const e = await Experiment.start(c, part, { uses: { css: true, play: true }, budget: "quick" });
    const all = [1280, 390].flatMap((width) => ["normal", "long-label"].map((scenario) => ({ width, state: "message", scenario })));
    const css = [{ selector: "#notice", property: "position", value: "static" }, { selector: "#notice", property: "width", value: "auto" }, { selector: "#notice", property: "margin-top", value: "16px" }];
    const broken = (l) => l.checks.filter((k) => k.verdict !== "pass");
    const long = (at) => (at.scenario === "normal" ? "a short" : "a long");
    const say = (at) => `in a window of ${at.width} px with ${long(at)} message`;
    const tag = (at) => `${at.width} px, ${long(at)} message`;
    const looks = [];
    for (const at of all)
        looks.push(await e.look(at));
    const again = [];
    for (const at of all)
        again.push(await e.look({ ...at, css }));
    const bad = looks.filter((l) => broken(l).length);
    const checks = looks.flatMap((l) => l.checks.map((k) => ({ id: `${k.id}-${l.label.replace(/[^\w]+/g, "-")}`, verdict: k.verdict, detail: `${k.detail.replace(/\.$/, "")} ${say(l.at)}.` })));
    const worst = checks.find((k) => k.verdict === "fail") ?? checks.find((k) => k.verdict === "unknown");
    const left = again.flatMap((l) => broken(l).map((k) => `${k.detail.replace(/\.$/, "")} ${say(l.at)}.`));
    const story = three("The message lies on top of the page, and nothing makes room for a long text.", worst ? `${worst.detail} ${count(looks.length - bad.length, "other combination")} of window and text ${looks.length - bad.length === 1 ? "is" : "are"} fine.` : "nothing is covered or cut off.", `"${cssText(Object.fromEntries(css.map((x) => [x.property, x.value])))}" on #notice was tried in a throwaway page. This proposal was written for the demo; the engine only checked it. ${left.length ? `It is not all right yet. ${left[0]}` : `Nothing is covered or cut off in the ${again.length} combinations.`}`);
    const show = (bad[0] ?? looks[0]).at;
    const [same, now, then] = [looks.find((l) => l.at.width === show.width), bad[0] ?? looks[0], again[looks.indexOf(bad[0] ?? looks[0])]];
    const frames = [
        { label: "A short message", evidence: await picture(ctx, "1-short-message", tag(same.at), same.image) },
        { label: "What the engine marked", evidence: await picture(ctx, "2-long-message", tag(now.at), now.image, broken(now).map((k) => now.boxes.get(part.part.play?.see?.[k.id] ?? part.part.target))) },
        { label: "After the correction", evidence: await picture(ctx, "3-long-message-corrected", `Corrected, ${tag(then.at)}`, then.image) },
    ];
    return {
        verdict: worst ? worst.verdict : "pass", headline: worst ? worst.detail : "Nothing is covered or cut off on the settings page.",
        checks, films: [{ title: "The same page, step by step", frames, start: 1 }], evidence: frames.map((f) => f.evidence), lead: story,
        details: { show: story }, full: { afterCorrection: again.map((l) => ({ at: l.label, checks: l.checks })) },
        notes: [...new Set(looks.flatMap((l) => l.notes))], tested: "a page that came with Design Inspector: 2 window widths, a short and a long message",
        skipped: ["a page of yours", "window widths in between"], next: more("settings"),
    };
}
const plain = (s) => s.split("\n")[0].replace(/\.$/, "");
/** An engine of its own, when it is there. What it could not do is said, and the story goes on. */
async function step(what, run) {
    try {
        const r = await run();
        return r.needs ? { not: `${what} (${plain(r.headline)})` } : { r };
    }
    catch (err) {
        return { not: `${what} (${plain(err instanceof Error ? err.message : String(err))})` };
    }
}
/** The owner wants the inventory wider. What fits on a desktop is then tried where it hurts. */
async function story(ctx, folder) {
    const first = await inventoryCase(ctx, "story", setupOf("width"), folder);
    const c = inside(ctx, folder);
    const [chaos, preview] = await Promise.all([
        step("trying other content", async () => (await import("../lab/chaos.js")).chaos(c, { part: "inventory-small", widths: [390], states: ["selected"], scenarios: ["long-label"], budget: "standard" })),
        step("comparing several corrections", async () => (await import("../lab/preview.js")).preview(c, { recipe: "wider", widths: [1280, 390] })),
    ]);
    const { found, afterCorrection } = first.full;
    const purpose = sentence(setupOf("width").said);
    const after = `${corrected({ main: found.main, small: found.smaller, fix: afterCorrection })} ${preview.r ? `Three ways to do it, also with long names and in narrow windows: ${preview.r.headline}` : ""}`.trim();
    const worse = chaos.r?.checks.filter((k) => k.verdict === "fail").length;
    // The findings are printed above these lines, and a reply has little room.
    // In a window this narrow the planted limit has no effect, so what shows there is not its doing.
    const narrow = worse ? `With long names in a narrow window it also found ${count(worse, "fault")} that the page has without this change.` : "With long names in a narrow window: nothing more.";
    const show = three(purpose, `${tally(found.main, found.smaller)}.${chaos.r ? ` ${narrow}` : ""}`, after);
    const lead = three(purpose, `${tally(found.main, found.smaller)} in one wide window.${chaos.r ? ` ${worse ? `${narrow} ` : "With other content: "}${chaos.r.headline}` : ""}`, after);
    const parts = (r, name) => (r?.checks ?? []).map((k) => ({ ...k, id: `${name}-${k.id}` }));
    return {
        ...first,
        checks: [...first.checks, ...parts(chaos.r, "stress"), ...parts(preview.r, "preview")],
        // The other pictures are in the report. A reply has no room for all their names.
        evidence: first.evidence.slice(-2),
        films: [
            ...first.films,
            ...(chaos.r?.evidence?.length ? [{ title: "With long names, in a narrow window", frames: chaos.r.evidence.map((evidence) => ({ label: "Fine and broken", evidence })) }] : []),
            // Each opens on the change that is listed first, not on one that fails at that width.
            ...(preview.r?.films ?? []).map((f) => ({ ...f, start: 1 })),
        ],
        lead: [...lead, ...(preview.r ? [`The last part is a saved check, which also looks at 800 px. To run it alone, open a terminal in ${folder} and type: design-inspector check --recipe wider`] : []), full(ctx)], details: { show },
        full: { ...first.full, stress: chaos.r?.full ?? null, preview: preview.r?.full ?? null },
        tested: `the sample inventory in one wide window${chaos.r || preview.r ? ", then narrower and with long names" : ""}`,
        skipped: [
            ...first.skipped, ...[chaos.not, preview.not].filter((x) => x !== undefined),
            // The story began with a design, in one wide window. Only the rest was not held against it.
            ...(chaos.r?.skipped ?? []).map((x) => (x === "the look against a design" ? `${x} in a narrow window or with other content` : x)),
            ...(preview.r?.skipped ?? []),
        ],
    };
}
/** Without a browser: two pictures that came with the plugin. Only their pixels can be compared. */
async function twoPictures(ctx, name, folder) {
    const { readPath } = inside(ctx, folder);
    const dir = await reportFolder(ctx);
    const broken = (why) => ({ verdict: "unknown", headline: `The demo could not run. There is no browser, and a picture that came with Design Inspector ${why} (${folder}). Install Design Inspector again to get it back.`, checks: [], skipped: ["everything: there was nothing to compare"], next: [] });
    const gone = Object.values(PICTURES).find((p) => !existsSync(join(folder, p)));
    if (gone)
        return broken(`is missing: ${gone}`);
    let r;
    try {
        ({ result: r } = await runInspection({ reference: readPath(PICTURES.design), current: readPath(PICTURES.changed), outDir: dir, reset: true }));
    }
    catch (err) {
        if (!(err instanceof InputError))
            throw err;
        const bad = Object.values(PICTURES).find((p) => err.message.includes(p));
        return broken(`cannot be read: ${bad ?? "unknown"}`);
    }
    const { said } = setupOf("width-and-colour");
    const [design, changed] = [await loadImage(r.referencePng), await loadImage(r.currentPng)];
    const share = Math.max(0.1, Math.round((1 - r.matchRatio) * 1000) / 10);
    const checks = r.regions.map((b, i) => ({ id: `area-${i + 1}`, verdict: "fail", detail: `An area of ${b.width} by ${b.height} px at (${b.x}, ${b.y}) differs.` }));
    const found = checks.length ? `${share}% of the pixels differ, in ${count(checks.length, "area")}.` : "The two pictures look the same.";
    const show = [...three(sentence(said), found, "Not tried: a correction needs a browser."), "What is missing for the whole demo: design-inspector doctor"];
    const frames = [
        { label: "As designed", evidence: await picture(ctx, "1-as-designed", "As designed", design) },
        { label: "Changed on purpose", evidence: await picture(ctx, "2-changed-on-purpose", "Changed on purpose", changed) },
        { label: "What the engine marked", evidence: await picture(ctx, "3-found-by-the-engine", "What the engine marked", changed, r.regions) },
    ];
    return {
        verdict: checks.length ? "fail" : "pass", headline: `No browser was found, so two pictures were compared. ${found}`,
        checks, films: [{ title: "The two pictures", frames, start: 2 }], evidence: frames.map((f) => f.evidence), lead: show, details: { show },
        notes: r.warnings, tested: "two pictures that came with Design Inspector, pixels only",
        skipped: [`the case "${name}": it needs a browser, so the two pictures were taken instead`, "elements and CSS: a picture has none", "other window widths and content", "a correction"], next: [],
    };
}
export async function demo(ctx, s, folder = PLAYGROUND) {
    const name = s.case ?? "story";
    const setup = name === "story" || name === "settings" ? undefined : setupOf(name);
    if (!setup && name !== "story" && name !== "settings")
        throw new InputError(`There is no demo "${name}". There are: ${CASES.join(", ")}.`);
    try {
        const r = await (setup ? inventoryCase(ctx, name, setup, folder) : name === "story" ? story(ctx, folder) : settingsCase(ctx, folder));
        const page = join(folder, "index.html").replace(/\\/g, "/");
        const yours = `Change the page yourself: open ${page}`;
        // A reply that is too long loses all of these lines, so a long path is only in the report.
        return { ...r, lead: [...r.lead, yours], details: { show: [...r.details.show, ...(page.length <= 180 ? [yours] : [])] } };
    }
    catch (err) {
        if (err instanceof Error && /^No browser is available/.test(err.message))
            return twoPictures(ctx, name, folder);
        throw err;
    }
}
