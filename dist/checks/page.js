// What the page checks share: opening the page, finding elements by selector, the small vocabulary of
// allowed steps, and layout problems that need no design to be wrong.
import { capturePage, InputError, LoadTimeoutError } from "../capture.js";
import { isLoopbackHost, LOCAL_HOSTS } from "../confine.js";
import { captureOptionsFrom, normaliseUrl } from "../inspect.js";
export { rectSchema, stepSchema, viewportSchema } from "./steps.js";
/** A step that could not be taken: a precondition of the check failed, not the layout. */
export class StepError extends Error {
}
const STEP_MS = 5_000;
export async function takeStep(s, step) {
    const what = step.op === "key" ? `key ${step.key}` : `${step.op} ${step.target}`;
    const gone = () => new StepError(`${what}: it opened another page, so the check stops here`);
    const leaving = await stayHere(s);
    // The page can leave on its own between two steps. Nothing is done on the one it went to.
    const here = () => {
        try {
            s.assertStayed();
        }
        catch {
            throw gone();
        }
        if (leaving.tried)
            throw gone();
    };
    if (step.op === "key") {
        here();
        await s.page.keyboard.press(step.key);
        return stayed(s, here);
    }
    const target = s.page.locator(step.target);
    const timeout = step.timeoutMs ?? STEP_MS;
    const say = (why) => new StepError(`${what}: ${why}`);
    try {
        if (step.op === "waitHidden")
            return await target.first().waitFor({ state: "hidden", timeout });
        if (step.op === "waitVisible")
            await target.first().waitFor({ state: "visible", timeout });
        // Never act on a guess: the selector has to name one element.
        const n = await target.count();
        if (n !== 1)
            throw say(n ? `it matches ${n} elements, not one` : "nothing on the page matches it");
        if (step.op === "waitVisible")
            return;
        here();
        if (step.op === "click")
            await target.click({ timeout });
        if (step.op === "hover")
            await target.hover({ timeout });
        if (step.op === "focus")
            await target.focus({ timeout });
        await stayed(s, here);
    }
    catch (err) {
        // What was waited for is not there because the page set off for another one.
        if (leaving.tried)
            throw gone();
        if (err instanceof StepError)
            throw err;
        if (badSelector(err))
            throw say("that is not a valid selector");
        const first = err instanceof Error ? err.message.split("\n")[0] : String(err);
        throw say(/timeout/i.test(first) ? `not possible within ${timeout} ms (hidden, covered or never there)` : first);
    }
}
/**
 * Rethrow what a capture failed with, as a check tells it. A check has no field for the timeout or for
 * waitUntil, so a page that did not load is given only the advice that can be followed.
 */
export function asACheck(err) {
    if (!(err instanceof LoadTimeoutError))
        throw err;
    throw new Error(`${err.what.replace(/ \(waitUntil "\w+"\)/, "")} Check that the server is running and the page loads in a browser: a picture, font or script that never answers holds the load back. In a terminal, --timeout <ms> waits longer.`, { cause: err.cause });
}
/**
 * True for the browser's complaint about the selector itself, and for nothing that happens on the page.
 * Only the first line is read: the lines after it quote the page, which may show the same words.
 */
export const badSelector = (err) => err instanceof Error && /while parsing .*selector|Unknown engine|not a valid (XPath expression|selector)|Unexpected token|Invalid regular expression/i.test(err.message.split("\n")[0]);
const staying = new WeakMap();
/**
 * From the first step on, no page of another server is loaded. A click waits for its target and looks it up
 * again, so a check made before it cannot keep it off the page that arrives in the meantime.
 */
async function stayHere(s) {
    const known = staying.get(s.page);
    if (known)
        return known;
    const state = { tried: false };
    staying.set(s.page, state);
    const home = new URL(s.page.url()).origin;
    await s.page.route("**/*", (route) => {
        const req = route.request();
        if (!req.isNavigationRequest() || req.frame() !== s.page.mainFrame() || new URL(req.url()).origin === home)
            return route.fallback();
        state.tried = true;
        return route.abort("aborted");
    });
    return state;
}
/** A step may not leave the page: what comes after would be about another one. */
async function stayed(s, here) {
    // Two frames, so a link that opens another document has started to. A failure means it has left.
    await s.page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))").catch(() => undefined);
    here();
}
/**
 * Run `work` on the page in a fresh browser context, with the caller's request filter. Steps can
 * change state on a server, so with steps only local pages are opened, and nothing outside this
 * computer is contacted.
 */
export async function onPage(ctx, page, limitMs, acts, work) {
    // Confined before anything looks at the path: on Windows, looking at \\server\share contacts the server.
    const url = normaliseUrl(ctx.pageUrl(page.url), ctx.baseDir);
    const at = new URL(url);
    if (acts && at.protocol !== "file:" && !isLoopbackHost(at.hostname)) {
        throw new InputError("Steps are taken on local pages only (localhost or a file): a click can change things on a real site.");
    }
    const options = {
        ...captureOptionsFrom({ ...ctx, url }),
        url,
        width: page.width,
        height: page.height,
        dom: false,
        // A session takes its own pictures, so the one after loading is not read.
        shot: false,
        ...(ctx.signal ? { signal: ctx.signal } : {}),
        ...(acts ? { allowWebSocket: (u) => isLoopbackHost(u.hostname) && (ctx.allowWebSocket?.(u) ?? true), allowHttpRequest: (u, nav) => isLoopbackHost(u.hostname) && (ctx.allowHttpRequest?.(u, nav) ?? true), directHosts: LOCAL_HOSTS } : {}),
        session: work,
        sessionMs: limitMs,
        ...(page.onLost ? { onLost: page.onLost } : {}),
        ...(page.refuseWrites ? { refuseWrites: page.refuseWrites } : {}),
        ...(page.overrides?.length ? { overrides: page.overrides } : {}),
        ...(page.deviceScaleFactor ? { deviceScaleFactor: page.deviceScaleFactor } : {}),
    };
    const { warnings, applied } = await capturePage(options).catch(asACheck);
    if (applied)
        page.onApplied?.(applied);
    return warnings;
}
const SEEN = new Function("el", "return typeof el.checkVisibility !== 'function' || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })");
/** The box of the one element a selector names. Undefined when it is missing or not visible. */
export async function boxOf(s, sel) {
    const l = s.page.locator(sel);
    let count;
    try {
        count = await l.count();
    }
    catch {
        throw new InputError(`"${sel.slice(0, 120)}" is not a valid selector.`);
    }
    if (count !== 1 || !(await l.isVisible()))
        return { count };
    // isVisible() accepts a part that is fully see-through.
    const shown = await l.evaluate(SEEN);
    if (!shown)
        return { count };
    const box = await l.boundingBox();
    return box ? { count, box } : { count };
}
/**
 * Content past the window, and content cut off by a box that hides its overflow. A box that scrolls
 * (a carousel, a table) is meant to hold more than it shows. Ellipsis text is cut off on purpose.
 */
export function layoutProblems(elements, overflowX, width) {
    const out = [];
    if (overflowX > 1) {
        // A box that reaches out, or else the one whose text runs out of it.
        const deepest = (list) => list.sort((a, b) => b.depth - a.depth)[0];
        const byIndex = new Map(elements.map((e) => [e.index, e]));
        // What a box around it cuts off or scrolls does not make the page wider.
        const held = (e) => {
            for (let p = byIndex.get(e.parent); p; p = byIndex.get(p.parent))
                if (p.layout?.clips && p.box.x + p.box.width <= width + 1)
                    return true;
            return false;
        };
        const widest = deepest(elements.filter((e) => e.box.x + e.box.width > width + 1 && !held(e))) ?? deepest(elements.filter((e) => e.layout && !e.layout.clips && e.layout.overflowX > 1));
        out.push({ key: `page-overflow|${widest?.selector ?? ""}`, selector: widest?.selector ?? "html", detail: `The page is ${Math.round(overflowX)} px wider than the window${widest ? `: ${widest.selector} reaches past it` : ""}.` });
    }
    for (const e of elements) {
        const l = e.layout;
        // Closed on purpose: shut downwards like an accordion, or a dot taken out of the flow to hold text
        // for screen readers. A column squeezed to no width is neither.
        if (!l?.clips || l.scrolls || l.ellipsis || e.box.height <= 2 || (e.box.width <= 2 && /absolute|fixed/.test(l.position)))
            continue;
        const decoration = onlyDecoration(elements, e);
        const [x, y] = [decoration(l.overflowX, "x", "width", "overflowX"), decoration(l.overflowY, "y", "height", "overflowY")];
        if (x > 1 || y > 1)
            out.push({ key: `cut-off|${e.selector}`, selector: e.selector, detail: `Content of ${e.selector} is cut off by ${[x > 1 ? `${Math.round(x)} px at the side` : "", y > 1 ? `${Math.round(y)} px at the bottom` : ""].filter(Boolean).join(" and ")}.` });
    }
    return out;
}
const MEDIA = /^(img|svg|canvas|video|iframe|input|button|select|textarea)$/;
/**
 * What of an overflow is left to report. 0 when empty boxes taken out of the flow (a glow behind a
 * heading) reach that far, and no words, picture or control in the box reaches past it.
 */
function onlyDecoration(elements, box) {
    const inside = new Set([box.index]);
    const within = elements.filter((d) => inside.has(d.parent) && inside.add(d.index));
    const holds = new Set();
    for (const d of [...within].reverse())
        if (d.text || (MEDIA.test(d.tag) && !d.layout?.ariaHidden) || holds.has(d.index))
            holds.add(d.index).add(d.parent);
    return (over, at, size, own) => {
        if (over <= 1 || box.text)
            return over;
        const past = (d) => {
            const [a, b] = [d.layout?.box ?? d.box, box.layout?.box ?? box.box];
            // Lines that run from right to left leave the box on the left.
            return (at === "x" && box.layout?.direction === "rtl" ? b.x - a.x : a[at] + a[size] - (b[at] + b[size])) + (d.text && !d.layout?.clips ? (d.layout?.[own] ?? 0) : 0);
        };
        // Measured in the page, where also what is cut off entirely was looked at.
        const held = box.layout?.held;
        if (held ? held[at] > 1 : within.some((d) => holds.has(d.index) && past(d) > 1))
            return over;
        return within.some((d) => !holds.has(d.index) && /absolute|fixed/.test(d.layout?.position ?? "") && past(d) >= over - 2) ? 0 : over;
    };
}
/** Why a check of the layout did not see everything. */
export async function blindSpots(s, truncated) {
    const frames = (await s.page.evaluate("document.querySelectorAll('iframe, frame').length"));
    return [
        ...(truncated ? [TRUNCATED] : []),
        ...(frames ? [`The page has ${frames} embedded frame${frames > 1 ? "s" : ""}; what is inside ${frames > 1 ? "them" : "it"} was not looked at.`] : []),
    ];
}
export const TRUNCATED = "The page has more elements than are read, so some were not looked at. Pass a page with less on it.";
