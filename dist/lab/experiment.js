// One place that runs experiments: the chaos test, the dependency map, the preview, the history of
// checks and the demo all look at a part through here. It asks for permission, keeps to the budget,
// opens a fresh page for every look, and measures the same things each time.
import { applyOverrides, InputError, PageLeftError } from "../capture.js";
import { checkOverride, regionChange } from "../checks/debug.js";
import { lockFrom, visualLock } from "../checks/lock.js";
import { normaliseUrl } from "../inspect.js";
import { redactUrl } from "../redact.js";
import { readApproved } from "../checks/baseline.js";
import { blindSpots, onPage, StepError, takeStep } from "../checks/page.js";
import { edgeError, round2 } from "../checks/verdict.js";
import { loadImage } from "../compare.js";
import { gate, LIMITS } from "../front/gate.js";
import { stillId } from "../front/checks-of.js";
import { mayPlay } from "../front/grants.js";
import { SCENARIOS, unsupported } from "../front/play.js";
import { behave, watch } from "../rewind/engine.js";
import { locksFor } from "../rewind/run.js";
import { stillSwapped, swapContent } from "./content.js";
import { measure } from "./layout.js";
/** The work needs a yes of the owner first. Nothing was opened. */
export class PermissionNeeded extends InputError {
    part;
    constructor(message, part) {
        super(message);
        this.part = part;
    }
}
/** Conditions that cannot be made on this page. They count as not tested, never as fine. */
export class NotSupported extends Error {
}
/** The budget is used up. What was not looked at is not known. */
export class OutOfBudget extends Error {
}
/** In a few words: "390 px, selected, long-label". */
export const labelOf = (c) => [`${c.width} px`, ...(c.state ? [c.state] : []), ...(c.scenario && c.scenario !== "normal" ? [c.scenario] : [])].join(", ");
const howToAllow = (name) => (name ? `To allow it for ${name}, run in a terminal: design-inspector allow ${name}` : "Describe the part in a file first (docs/COMMANDS.md shows one).");
/** What failed, as one string: the same failure under other conditions has the same signature. */
export const signatureOf = (s) => s.checks.filter((c) => c.verdict === "fail").map((c) => c.id).sort().join("|");
export class Experiment {
    ctx;
    part;
    o;
    pages = 0;
    /** Requests of the page that would have sent something, and were refused. */
    refused = 0;
    until;
    limits;
    constructor(ctx, part, o) {
        this.ctx = ctx;
        this.part = part;
        this.o = o;
        this.limits = LIMITS[o.budget];
        this.until = Date.now() + this.limits.ms;
    }
    /** Ask for permission first. Throws PermissionNeeded before any page is opened. */
    static async start(ctx, part, o) {
        // Steps that open the part are clicks too.
        const plays = o.uses.play || part.part.steps.length > 0;
        const yes = plays ? await mayPlay(ctx, part) : { ok: true };
        // CSS in a throwaway page is what the preview commands are for, and what test_fix always did.
        const decision = gate(plays ? "play" : o.uses.css ? "try" : "look", { available: true, targetBound: true, scopeValid: true, trustedGrant: yes.ok, isolated: true, budget: o.budget });
        if (decision === "allowed")
            return new Experiment(ctx, part, o);
        throw new PermissionNeeded(`${yes.ok ? "This is not allowed." : yes.why} ${howToAllow(part.key)}`, part.key);
    }
    get pagesLeft() {
        return Date.now() > this.until ? 0 : Math.max(0, this.limits.pages - this.pages);
    }
    use() {
        if (Date.now() > this.until)
            throw new OutOfBudget(`The time of this run (${Math.round(this.limits.ms / 1000)} s) is used up.`);
        if (this.pages >= this.limits.pages)
            throw new OutOfBudget(`This run opens at most ${this.limits.pages} pages.`);
        this.pages++;
    }
    refuseWrites = () => void this.refused++;
    /** The yes is about one page. An address that leads on to another server is not that page. */
    arrived(s, asked) {
        const [want, got] = [new URL(normaliseUrl(this.ctx.pageUrl(asked), this.ctx.baseDir)), new URL(s.page.url())];
        if (want.origin !== got.origin)
            throw new InputError(`Nothing was clicked: ${redactUrl(want.href)} leads to ${redactUrl(got.href)}, which is another server. If that is the page you mean, write its address into the part file.`);
    }
    /** Steps that lead to a state, without what the part file does first. */
    stepsTo(state) {
        if (state === undefined)
            return [];
        const states = this.part.part.play?.states ?? {};
        if (!Object.hasOwn(states, state))
            throw new InputError(`The part file has no state "${state.slice(0, 60)}". It has: ${Object.keys(states).join(", ") || "none"}.`);
        return states[state];
    }
    /**
     * Open the page under these conditions and hand it over. The page is new each time and is closed
     * afterwards, also after an error. Order: CSS, content, steps, content that only appeared now.
     */
    async open(at, work, ms = 45_000) {
        const { part } = this.part;
        const steps = [...part.steps, ...this.stepsTo(at.state)];
        const scenario = at.scenario ?? "normal";
        const plays = at.acts === true || steps.length > 0 || scenario !== "normal";
        if ((at.css?.length && !this.o.uses.css) || (plays && !this.o.uses.play && !part.steps.length))
            throw new PermissionNeeded("This run was only started to look at the page.", this.part.key);
        if ((at.state !== undefined || at.acts) && !this.o.uses.play)
            throw new PermissionNeeded("This run was not started to click through the page.", this.part.key);
        at.css?.forEach(checkOverride);
        const why = unsupported(part.play, scenario);
        if (why)
            throw new NotSupported(`${scenario} was not tried: ${why}.`);
        this.use();
        let applied = [];
        const warnings = await onPage({ ...this.ctx, colorScheme: part.colorScheme, reuseBrowser: true }, { url: at.url ?? part.url, width: at.width, height: at.height ?? part.viewport.height, overrides: at.css, onApplied: (a) => (applied = a), ...(plays ? { refuseWrites: this.refuseWrites } : {}) }, ms, plays, async (s) => {
            if (plays)
                this.arrived(s, at.url ?? part.url);
            // A step may show a password in plain text, so private fields are remembered before the first one.
            if (plays)
                await watch(s);
            if (scenario === "normal") {
                for (const step of steps)
                    await takeStep(s, step);
                return work(s);
            }
            // What the part file does first may be what brings the content, such as waiting for a list.
            for (const step of part.steps)
                await takeStep(s, step);
            const toState = steps.slice(part.steps.length);
            const swap = async () => {
                const n = await swapContent(s, part.target, part.play, scenario);
                if (n < 0)
                    throw new NotSupported(`${scenario} was not tried: a custom element draws its content where it cannot be reached.`);
                return n;
            };
            const still = async () => {
                if (!(await stillSwapped(s, part.play, scenario)))
                    throw new NotSupported(`${scenario} was not tried${at.state ? ` in the state "${at.state}"` : ""}: the page drew its own ${/list|item/.test(scenario) ? "list" : "content"} again.`);
            };
            // Lists have to be there already. Names may only show up after a click.
            const n = await swap();
            try {
                for (const step of toState)
                    await takeStep(s, step);
            }
            catch (err) {
                // Nothing can be selected in a list without items: that is not a fault of the page.
                if (err instanceof StepError && /^(empty-list|one-item|loading)$/.test(scenario))
                    throw new NotSupported(`${at.state ? `The state "${at.state}"` : "The part"} cannot be reached with ${scenario}: ${err.message}.`);
                throw err;
            }
            const m = toState.length && !/list|items|item$/.test(scenario) ? await swap() : 0;
            if (n + m === 0)
                throw new NotSupported(`${scenario} was not tried: nothing on the page matches what the part file names for it.`);
            await still();
            await work(s);
            // A page can draw itself again while it is being looked at. Work that clicks changes it by itself.
            if (!at.acts)
                await still();
        });
        return { warnings, applied };
    }
    /** Look at the part once. Throws StepError when a state cannot be reached, NotSupported when content cannot be swapped. */
    async look(at) {
        const { part } = this.part;
        let out;
        const notes = [];
        const { warnings, applied } = await this.open(at, async (s) => {
            const shot = await s.capture({ layout: true });
            const image = await loadImage(shot.screenshot);
            notes.push(...(await blindSpots(s, shot.truncated)));
            const { notes: more, ...seen } = await measure(s, part, shot, at.width, at);
            notes.push(...more);
            out = { at, label: labelOf(at), image, elements: shot.elements, ...seen, truncated: shot.truncated };
        });
        // Notes about how the page loaded are the same for every look, so callers show each once.
        return { ...out, applied, notes: [...notes, ...warnings] };
    }
    /** Run the behaviours of the part file under these conditions, each on a page of its own. */
    async behaviours(at) {
        const { part } = this.part;
        const out = [];
        for (const b of part.checks) {
            if (at.scenario && at.scenario !== "normal") {
                out.push({ id: b.id, verdict: "unknown", detail: `"${b.id}" is only run with the normal content: its expected words are about that.` });
                continue;
            }
            try {
                let r;
                // The part file's own state is where a behaviour starts.
                await this.open({ ...at, acts: true }, async (s) => { r = await behave(s, part, b); });
                out.push({ id: b.id, ...r });
            }
            catch (err) {
                if (!(err instanceof StepError || err instanceof PageLeftError || err instanceof OutOfBudget))
                    throw err;
                out.push({ id: b.id, verdict: err instanceof OutOfBudget ? "unknown" : "fail", detail: `"${b.id}": ${err.message}` });
            }
        }
        return out;
    }
    /** The approved locks of this page with these CSS values in place. A lock that cannot be checked is unknown, not fine. */
    async locks(css, url = this.part.part.url) {
        const { sure, unsure } = await locksFor(this.ctx, url);
        const out = unsure.map((u) => ({ id: `lock-${u.name}`, verdict: "unknown", detail: `The approved lock "${u.name}" was not checked: ${u.why}.` }));
        for (const name of sure) {
            const id = `lock-${name}`;
            try {
                const spec = lockFrom((await readApproved(this.ctx.baseDir, name))?.manifest, url);
                if (!spec)
                    throw new InputError("it cannot be read");
                // The steps of a lock are clicks as well, also in a run that only wants to look.
                const plays = spec.steps.length > 0;
                const yes = plays ? await mayPlay(this.ctx, this.part) : { ok: true };
                if (!yes.ok) {
                    out.push({ id, verdict: "unknown", detail: `The approved lock "${name}" was not checked, because it takes steps on the page first. ${yes.why} ${howToAllow(this.part.key)}` });
                    continue;
                }
                this.use();
                const r = await visualLock({ ...this.ctx, reuseBrowser: true }, spec, false, {
                    ...(plays ? { opened: (s) => this.arrived(s, url), refuseWrites: this.refuseWrites } : {}),
                    prepare: async (s) => void (css.length && (await applyOverrides(s.page, css))),
                });
                const items = r.checks.filter((c) => c.verdict === "fail");
                const open = r.checks.find((c) => c.verdict !== "pass");
                const said = items.length ? `does not hold: ${items.slice(0, 6).map((c) => c.detail).join(" ")}${items.length > 6 ? ` And ${items.length - 6} more.` : ""}` : open ? `could not be checked: ${open.detail}` : "holds.";
                out.push({ id, verdict: r.verdict, detail: `The approved lock "${name}" ${said}`, ...(items.length ? { items } : {}) });
            }
            catch (err) {
                if (!(err instanceof Error))
                    throw err;
                out.push({ id, verdict: "unknown", detail: `The approved lock "${name}" could not be checked: ${err.message}` });
            }
        }
        return out;
    }
}
/** Whether two looks show the same: used for a no-change replay before anything is concluded. */
export function sameSight(a, b, share = 0.002) {
    if (a.elements.length !== b.elements.length || a.image.width !== b.image.width || a.image.height !== b.image.height)
        return false;
    if (a.elements.some((e, i) => e.selector !== b.elements[i].selector || edgeError(e.layout?.box ?? e.box, b.elements[i].layout?.box ?? b.elements[i].box) > 1))
        return false;
    return (regionChange(a.image, b.image, { x: 0, y: 0, width: a.image.width, height: a.image.height }) ?? 1) <= share;
}
/** The parts in "keep": the same place, size and look as in the look before. */
export function stillThere(p, was, is) {
    return p.part.keep.map((sel) => {
        const id = stillId(sel, p.part.keep);
        const [a, b] = [was.boxes.get(sel), is.boxes.get(sel)];
        if (!a)
            return { id, verdict: "unknown", detail: `${sel} is not visible at ${was.label}, so nothing can be said about it.` };
        if (!b)
            return { id, verdict: "fail", detail: `${sel} disappeared.` };
        const off = edgeError(a, b);
        if (off > 1)
            return { id, verdict: "fail", detail: `${sel} moved or changed size by ${round2(off)} px.` };
        const px = regionChange(was.image, is.image, a);
        if (px === undefined)
            return { id, verdict: "unknown", detail: `${sel} lies outside the window, so its look was not compared.` };
        return px > 0.005 ? { id, verdict: "fail", detail: `${sel} looks different (${(px * 100).toFixed(1)}% of its pixels).` } : { id, verdict: "pass", detail: `${sel} is as before.` };
    });
}
export const scenarioText = (s) => SCENARIOS[s];
