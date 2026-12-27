// Times one interaction the part file describes. The clock is in the page: it starts with the click (or
// key) itself, and stops in the first animation frame in which a person can see the result, at rest. Every
// time is taken on a fresh page. A comparison is made of pairs, so whatever slows this computer down meets both pages.
import { cpus } from "node:os";
import sharp from "sharp";
import { InputError, MOVE_SCRIPT, PageLeftError, STOP_SCRIPT, type CaptureSession } from "../capture.js";
import { regionChange } from "../checks/debug.js";
import { saveEvidence, sideBySide } from "../checks/evidence.js";
import { StepError, takeStep, type CheckContext, type Step } from "../checks/page.js";
import { combineRequired, round2, type Check } from "../checks/verdict.js";
import { loadImage, type RawImage } from "../compare.js";
import { requiredChecks } from "../front/checks-of.js";
import type { Budget } from "../front/gate.js";
import { isBundled } from "../front/grants.js";
import { loadPart, partNames, type LoadedPart } from "../front/part.js";
import type { Timing } from "../front/play.js";
import { loadRecipe } from "../front/recipe.js";
import { action, ask, type FrontResult } from "../front/result.js";
import type { SpecOf } from "../front/specs.js";
import { assertLocalFileExists, normaliseUrl } from "../inspect.js";
import { escapeHtml } from "../report.js";
import { Experiment, NotSupported, OutOfBudget, PermissionNeeded, type Conditions } from "./experiment.js";
import { decide, LEAST, median, spreadOf, trendOf, within, type Spread, type TimingPair } from "./timing-math.js";

/** Pairs, or single runs without a page to compare with. The page limit of the budget can make it fewer: a quick comparison is too small. */
const RUNS: Record<Budget, number> = { quick: 5, standard: 11, deep: 25 };
/** Longest wait for the result to show. */
const WAIT_MS = 10_000;
/** The event the clock starts with. Focus reaches the page as an event as well. */
const STARTS = { click: ["pointerdown"], hover: ["pointerover", "pointermove"], focus: ["focus"], key: ["keydown"] } as const;

/** What was seen in one run. null: this browser does not report it. */
interface Seen {
  ms: number;
  /** The same clock around nothing at all. */
  idleMs: number;
  /** What one look of the clock costs, in each frame. */
  lookMs: number;
  /** How often the result came and went away again before the time that counts. */
  flashes: number;
  /** Longest time between two animation callbacks. */
  gapMs: number;
  /** Pieces of work of 50 ms and more. */
  longTasksMs: number[] | null;
  layoutShift: number | null;
  /** Layout the page's scripts asked for in the middle of their work, as the browser puts it. */
  askedLayoutMs: number | null;
  browser: string;
}
type Run = { page: "now" | "before"; pair: number; warmUp: boolean } & (Seen | { why: string });

/** How long the result has to stay as it is before it counts as at rest. Not part of the time. */
const REST_MS = 100;
const MOVING = "it kept moving or fading";
// Looks once per animation frame, because nothing can be seen in between. A watch on DOM changes would
// miss what a style sheet or an animation shows, and would add work to exactly the moment that is timed.
// Seen means what a person can see: a real share of it inside the window and not clipped, not see-through,
// not under something else, and no longer fading or moving. Movement is read off the place and the opacity
// from frame to frame, so it does not matter whether a style sheet or a script makes it. Only an animation
// without an end is left out of that.
const CLOCK = `(async (o) => {
  const now = () => performance.now();
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const css = (e) => getComputedStyle(e);
  const chain = (e) => { const l = []; for (; e; e = e.assignedSlot || e.parentElement || e.getRootNode().host) l.push(e); return l; };
  const shown = (e) => e.isConnected && (typeof e.checkVisibility !== 'function' || e.checkVisibility({ checkVisibilityCSS: true }));
  const clear = (e) => chain(e).reduce((n, p) => n * css(p).opacity, 1);
  const name = (e) => (e.localName + (e.id ? '#' + e.id : e.classList.length ? '.' + e.classList[0] : '')).slice(0, 60);
  let roots = [], size, scanned = 0, covers = [], tops = [], empty = '';
  // Every open shadow root. A walk over a large page is too slow for each frame, so only when the page grew, and now and then.
  const scan = () => {
    const n = document.getElementsByTagName('*').length;
    if (n === size && now() - scanned < o.rest) return;
    [roots, size, scanned] = [[document], n, now()];
    for (const r of roots) for (const e of r.querySelectorAll('*')) if (e.shadowRoot) roots.push(e.shadowRoot);
  };
  // Whether something runs on it or on a parent, with or without an end. A change of colour moves and hides nothing.
  const runs = (e, ends) => chain(e).some((p) => p.getAnimations().some((a) => a.playState === 'running' && a.effect && Number.isFinite(a.effect.getComputedTiming().endTime) === ends && (a.transitionProperty ? [a.transitionProperty] : a.effect.getKeyframes().flatMap(Object.keys)).some((k) => !/color|shadow|outline|decoration|fill|stroke|offset|easing|composite|pointer/i.test(k))));
  // Growing by itself is no movement: that is an answer that is still being written.
  const place = (b, grows) => [b.left, b.top, ...(grows ? [b.right, b.bottom] : [])].map((v) => Math.round(v * 2));
  const state = (e) => runs(e, false) ? (runs(e, true) ? now() : '') : place(e.getBoundingClientRect(), runs(e, true)) + '|' + Math.round(clear(e) * 250) + chain(e).map((p) => css(p).clipPath + css(p).filter).filter((v) => v !== 'nonenone');
  const part = (el) => {
    const b = el.getBoundingClientRect(), no = (why) => ({ el, share: 0, state: '', why });
    if (!shown(el) || !(b.width > 0 && b.height > 0)) return no('it is hidden');
    let l = Math.max(0, b.left), t = Math.max(0, b.top), r = Math.min(innerWidth, b.right), d = Math.min(innerHeight, b.bottom), by = 'outside the window of ' + innerWidth + ' by ' + innerHeight + ' px', at, cut = /hidden|clip/.test(css(el).overflowX + css(el).overflowY) && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
    for (const p of chain(el)) {
      const s = css(p), traps = ['transform', 'translate', 'scale', 'rotate', 'filter', 'perspective'].some((k) => s[k] && s[k] !== 'none') || /paint|layout|strict|content/.test(s.contain);
      // What is taken out of the flow is not clipped by every parent.
      if (p !== el && p !== document.body && p !== document.documentElement && (traps || (at === 'absolute' ? s.position !== 'static' : at !== 'fixed'))) {
        const c = p.getBoundingClientRect(), was = [l, t, r, d].join();
        if (s.overflowX !== 'visible') { l = Math.max(l, c.left); r = Math.min(r, c.right); }
        if (s.overflowY !== 'visible') { t = Math.max(t, c.top); d = Math.min(d, c.bottom); }
        if ([l, t, r, d].join() !== was) { by = 'clipped away by ' + name(p); cut = true; }
        at = s.position;
      } else if (p === el) at = s.position;
    }
    const area = Math.max(0, r - l) * Math.max(0, d - t);
    if (area < 4) return no('it is ' + (b.width * b.height < 4 ? 'too small to see' : by));
    if (clear(el) < 0.05) return no('it is see-through');
    const share = area / (Math.min(b.width, innerWidth) * Math.min(b.height, innerHeight));
    return { el, l, t, r, d, share, state: (cut && !runs(el, false) ? [l, t, r, d].map(Math.round) + '|' : '') + [el, ...tops].map(state), why: share < 0.25 ? 'most of it is ' + by : '' };
  };
  const points = (x) => [[0.5, 0.5], [0.2, 0.25], [0.8, 0.25], [0.2, 0.75], [0.8, 0.75]].map(([h, v]) => [x.l + (x.r - x.l) * h, x.t + (x.d - x.t) * v]);
  // How much of what is behind it an element hides, before its opacity.
  const solid = (e) => {
    const s = css(e), c = s.backgroundColor, i = s.backgroundImage;
    if (s.mixBlendMode !== 'normal') return 0;
    if (/^(img|video|iframe|embed|object)$/.test(e.localName) || (e.localName === 'canvas' && s.pointerEvents !== 'none') || (i !== 'none' && !/gradient.*(rgba|\\/)/.test(i))) return 1;
    return /^rgba|\\//.test(c) ? parseFloat(c.split(/[,/]/).pop()) || 0 : 1;
  };
  const hides = (e) => solid(e) >= 0.5 && (solid(e) * clear(e) >= 0.5 || runs(e, true));
  // One that was in the way has to be as good as gone.
  const under = (x) => {
    const l = covers.filter((c) => shown(c) && solid(c) * clear(c) >= 0.05).map((c) => [c, c.getBoundingClientRect()]);
    return points(x).filter(([h, v]) => l.some(([, b]) => h >= b.left && h <= b.right && v >= b.top && v <= b.bottom)).length > 2 ? l.map(([c]) => c) : [];
  };
  const stack = (root, h, v) => root.elementsFromPoint(h, v).filter((e) => e.getRootNode() === root).flatMap((e) => e.shadowRoot ? [...stack(e.shadowRoot, h, v), e] : [e]);
  const every = new CSSStyleSheet();
  every.replaceSync('*, *::before, *::after { pointer-events: auto !important }');
  // What lies over it. A style lets everything answer for a moment, also what lets clicks through.
  const probe = (x, all) => {
    const on = all ? roots : [];
    for (const r of on) r.adoptedStyleSheets = [...r.adoptedStyleSheets, every];
    const at = points(x).map(([h, v]) => stack(document, h, v));
    for (const r of on) r.adoptedStyleSheets = [...r.adoptedStyleSheets].filter((s) => s !== every);
    const own = at.map((s) => s.filter((e) => chain(e).includes(x.el)));
    const over = at.map((s, i) => own[i].length && s.slice(0, s.indexOf(own[i][0])).find(hides)).filter(Boolean);
    covers = over.length > 2 ? [...new Set(over)] : [];
    if (!all) return;
    const inner = own.map((s) => s.filter((e) => e !== x.el));
    empty = !own.some((s) => s.length) && !(x.el instanceof SVGElement) ? 'it is cut out of the page' : solid(x.el) < 0.05 && inner.filter((s) => s.length && s.every((e) => clear(e) < 0.05)).length > 2 ? 'what is in it is see-through' : '';
    // What fills it belongs to it: names that fade in one after the other, for example.
    tops = [...new Set(inner.flatMap((s) => s.filter((e) => css(e).pointerEvents !== 'none').slice(0, 1)))];
  };
  const best = () => {
    scan();
    let x;
    for (const el of roots.flatMap((r) => [...r.querySelectorAll(o.ready)])) { const y = part(el); if (!x || y.share > x.share) x = y; if (x.share >= 0.25) break; }
    x ||= { share: 0, state: '', why: 'nothing on the page matches it' };
    x.there = x.share >= 0.25;
    if (!x.there) return x;
    if (o.gone) probe(x, false);
    covers = under(x);
    if (covers.length) return { ...x, there: false, why: 'it is under ' + name(covers[0]) };
    return x;
  };
  // What a person sees of it right now, with the closer look that is too slow for every frame.
  const closer = (x) => { probe(x, true); return covers.length || empty ? { ...x, there: false, why: empty || 'it is under ' + name(covers[0]) } : { ...x, state: part(x.el).state }; };
  let x = best();
  if (x.there) x = closer(x);
  if (x.there !== o.gone) return { already: x.why };
  empty = '';
  let idleMs = now();
  await frame();
  let lookMs = now();
  best();
  lookMs = now() - lookMs;
  idleMs = now() - idleMs;
  const can = typeof PerformanceObserver === 'function' ? PerformanceObserver.supportedEntryTypes || [] : [];
  const heard = {}, watching = [];
  for (const type of ['longtask', 'layout-shift', 'long-animation-frame']) {
    if (!can.includes(type)) continue;
    const list = heard[type] = [];
    const w = new PerformanceObserver((l) => list.push(...l.getEntries()));
    w.observe({ type });
    watching.push([w, list]);
  }
  // end: since when it holds and is at rest. first: since when it holds. changed: when it last moved.
  let start, end, first, changed, was, last, finish, due, why, asked = 0, quiet = 0, flashes = 0, gapMs = 0, gap = 0;
  const done = new Promise((r) => { finish = r; });
  const stopAt = (t) => { end = t; gap = gapMs; };
  const look = () => {
    const t = now();
    gapMs = Math.max(gapMs, t - last);
    last = t;
    let x = best();
    const rested = end !== undefined && quiet > 2 && t - Math.max(end, changed || 0) >= o.rest;
    const gone = !x.there;
    if (x.there && !o.gone) {
      if (due || rested || (empty && (x.state !== was || t - asked >= o.rest))) { x = closer(x); asked = t; if (due || empty) was = x.state; due = false; }
      else if (empty) x = { ...x, there: false, why: empty };
    }
    if (x.there === o.gone) { if (end !== undefined && gone !== o.gone) flashes++; end = undefined; why = x.why; }
    else if (end === undefined) { stopAt(t); first = t; was = x.state; changed = undefined; quiet = 0; due = true; }
    // One jump is something above it that got its size. Two in a row are a movement.
    else if (x.state !== was) { if (changed !== undefined && (t - changed < o.rest || quiet < 3)) stopAt(t); changed = t; quiet = 0; was = x.state; }
    else if (rested) return finish();
    else quiet++;
    if (t - start > o.wait && !(end !== undefined && t - first < 1000)) { if (end !== undefined) why = '${MOVING}'; end = undefined; finish(); } else requestAnimationFrame(look);
  };
  const go = (e) => {
    if (!e.isTrusted || !(e.target instanceof Node)) return;
    for (const n of o.starts) removeEventListener(n, go, true);
    // When the browser got it: the wait for a busy page counts.
    last = start = e.timeStamp > 0 ? Math.min(e.timeStamp, now()) : now();
    requestAnimationFrame(look);
  };
  for (const n of o.starts) addEventListener(n, go, true);
  globalThis[Symbol.for('design-inspector.clock')] = async (onlyAsk) => {
    if (start === undefined) return 'missed';
    if (onlyAsk) return 'started';
    await done;
    if (end === undefined) return { late: why };
    // The browser reports long work and layout shifts a little later.
    await frame();
    await new Promise((r) => setTimeout(r, 60));
    for (const [w, list] of watching) { list.push(...w.takeRecords()); w.disconnect(); }
    const during = (type) => heard[type] ? heard[type].filter((x) => x.startTime + x.duration > start && x.startTime <= end) : null;
    const [long, shift, slow] = [during('longtask'), during('layout-shift'), during('long-animation-frame')];
    const sum = (l) => l.reduce((a, b) => a + b, 0);
    // For a page opened as a file the browser names no scripts. That is no answer, and not a zero.
    const scripts = (slow || []).flatMap((x) => [...x.scripts]);
    return { ms: end - start, idleMs, lookMs, flashes, gapMs: gap, longTasksMs: long && long.map((x) => x.duration), layoutShift: shift && sum(shift.map((x) => x.value)), askedLayoutMs: slow && (slow.length && !scripts.length ? null : sum(scripts.map((s) => s.forcedStyleAndLayoutDuration || 0))) };
  };
  return 'ready';
})`;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ms = (n: number): string => (n > 0 && n < 1 ? "less than 1 ms" : `${Math.round(n)} ms`);
const act = (s: Step): string => (s.op === "key" ? `pressing ${s.key}` : `the ${s.op} on ${s.target}`);
const goal = (t: Timing): string => `${t.ready} ${t.gone ? "is gone" : "can be seen and has come to rest"}`;
class Stalled extends Error {}

/** A page that never gives control back must not hold up the run until the browser is given up on. */
async function bounded<T>(work: Promise<T>, limitMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Stalled(`the page did not answer for ${Math.round(limitMs / 1000)} s`)), limitMs); })]);
  } finally {
    clearTimeout(timer);
    work.catch(() => undefined);
  }
}

/** The clock for one interaction. Its answer comes from globalThis[Symbol.for("design-inspector.clock")](). */
export const clockFor = (t: Timing, waitMs: number): string => `${CLOCK}(${JSON.stringify({ ready: t.ready, gone: t.gone ?? false, wait: waitMs, rest: REST_MS, starts: STARTS[t.trigger.op as keyof typeof STARTS] })})`;

async function timeOnce(s: CaptureSession, t: Timing, waitMs: number): Promise<Seen | { why: string }> {
  try {
    return await inPage(s, t, waitMs);
  } catch (err) {
    // A click can lead away a moment later, while the clock is being asked. That takes the clock with it.
    if (err instanceof Error && /Execution context was destroyed/.test(err.message)) throw new PageLeftError("The page opened another document, so the check stopped there.");
    throw err;
  }
}

async function inPage(s: CaptureSession, t: Timing, waitMs: number): Promise<Seen | { why: string }> {
  // Transitions belong to what is timed. They are off for pictures only.
  await s.page.evaluate(MOVE_SCRIPT);
  const armed = (await s.page.evaluate(clockFor(t, waitMs)).catch((err: unknown) => {
    if (err instanceof Error && /not a valid selector/.test(err.message)) throw new InputError(`"${t.ready.slice(0, 120)}" is not a valid CSS selector. It is the "ready" of this timing in the part file.`);
    throw err;
  })) as { already?: string };
  if (armed.already !== undefined) return { why: `${t.ready} ${t.gone ? "cannot" : "can"} be seen before ${act(t.trigger)}${t.gone ? ` (${armed.already})` : ""}, so there is nothing to wait for` };
  const clock = (ask = "") => s.page.evaluate(`globalThis[Symbol.for('design-inspector.clock')](${ask})`);
  try {
    await takeStep(s, t.trigger.op === "key" ? t.trigger : { ...t.trigger, timeoutMs: t.trigger.timeoutMs ?? waitMs });
  } catch (err) {
    // A page that is still busy with the click looks as if it could not be clicked. The clock knows better.
    if (!(err instanceof StepError) || !/not possible within/.test(err.message) || (await bounded(clock("true"), 2_000).catch(() => "started")) !== "started") throw err;
    return { why: `the page was still busy with ${act(t.trigger)} when the wait for it ended` };
  }
  const r = (await clock()) as Omit<Seen, "browser"> | "missed" | { late: string };
  s.assertStayed();
  if (r === "missed") return { why: `the page was not told about ${act(t.trigger)}, so the clock did not start` };
  if ("late" in r) return { why: `${t.ready} ${r.late === MOVING ? "had not come to rest" : t.gone ? "was still there" : "could not be seen"} ${Math.round(waitMs / 1000)} s after ${act(t.trigger)}${r.late ? `: ${r.late}` : ""}` };
  if (!Number.isFinite(r?.ms) || r.ms < 0) return { why: "the clock of the page gave no usable time" };
  return { ...r, browser: s.page.context().browser()?.version() ?? "unknown" };
}

/** What a person gets after the interaction, from a run of its own: a picture during a timed run would change the time. */
async function endState(e: Experiment, at: Conditions, t: Timing, waitMs: number): Promise<RawImage> {
  let image: RawImage | undefined;
  await e.open(at, async (s) => {
    // It ends as a timed run does, so the picture shows what the time is about.
    const seen = await timeOnce(s, t, waitMs);
    if ("why" in seen) throw new StepError(seen.why);
    await s.page.evaluate(STOP_SCRIPT);
    image = await loadImage((await s.capture({ dom: false })).screenshot);
  }, waitMs + 30_000);
  return image!;
}

/**
 * The page before the change gets the same click. The yes was for this part's page, so the other one has
 * to be a file here or lie at the same address. An example that needs no yes is only compared with one.
 */
async function mayCompare(ctx: CheckContext, p: LoadedPart, against: string): Promise<void> {
  const href = (u: string) => new URL(normaliseUrl(ctx.pageUrl(u), ctx.baseDir));
  let old: URL;
  try {
    old = href(against);
  } catch (err) {
    throw err instanceof InputError ? err : new InputError(`"${against.slice(0, 120)}" is not a page. Name an HTML file, or a page on localhost.`);
  }
  assertLocalFileExists(old.href);
  if (await isBundled(ctx.pageUrl(p.part.url), ctx.baseDir)) {
    if (!(await isBundled(ctx.pageUrl(against), ctx.baseDir))) throw new PermissionNeeded("The bundled example is only compared with a copy of itself. Another page would be clicked on without your yes.", p.key);
  } else if (old.protocol !== "file:" && old.origin !== href(p.part.url).origin) {
    throw new InputError(`The page before the change has to be a file of this project, or be at the same address as the page of the part. You allowed clicking there, not at ${old.origin}.`);
  }
}

/** The timing that was asked for, or a question when it is not clear which. */
function chosen(p: LoadedPart, name: string | undefined, spec: Record<string, unknown>): { name: string; timing: Timing } | FrontResult {
  const all = p.part.play?.timing ?? {};
  const names = Object.keys(all);
  if (!names.length) return ask("input", `The part file of "${p.key}" names no interaction to time. Add one under "play", for example: "timing": { "open": { "trigger": { "op": "click", "target": "#button" }, "ready": "#panel" } }`);
  if (name === undefined && names.length > 1) return ask("input", `Which interaction should be timed: ${names.join(", ")}?`, names.map((n) => action(`Time ${n}`, "speed", { ...spec, timing: n })));
  const use = name ?? names[0];
  if (!Object.hasOwn(all, use)) throw new InputError(`The part "${p.key}" has no timing "${use}". It has: ${names.join(", ")}.`);
  if (!(all[use].trigger.op in STARTS)) throw new InputError(`The timing "${use}" starts with ${all[use].trigger.op}, which does nothing on the page. Its trigger has to be a click, hover, focus or key.`);
  return { name: use, timing: all[use] };
}

export async function speed(ctx: CheckContext, s: SpecOf<"speed">): Promise<FrontResult> {
  if (s.part && s.recipe) throw new InputError("Name a part or a recipe, not both: the recipe already says which part it is about.");
  if (!s.part && !s.recipe) {
    const parts = await partNames(ctx.baseDir);
    return ask("target", parts.length ? "Which part should be timed?" : "No part is described in this project yet, so there is nothing to time. docs/COMMANDS.md shows how to describe one.", parts.slice(0, 4).map((p) => action(`Time the part "${p}"`, "speed", { part: p })));
  }
  const saved = s.recipe ? (await loadRecipe(ctx, s.recipe)).recipe : undefined;
  if (saved && saved.task !== "speed") throw new InputError(`The recipe "${saved.name}" is for ${saved.task}. Run: design-inspector check --recipe ${saved.name}`);
  const part = await loadPart(ctx, saved?.targetKey ?? s.part!);
  const pick = chosen(part, s.timing ?? saved?.use[0], s);
  if (!("timing" in pick)) return pick;
  const { name, timing } = pick;
  if (s.against) await mayCompare(ctx, part, s.against);
  // A few pairs say nothing, so a comparison is not quick unless that was asked for.
  const budget = s.budget ?? saved?.budget ?? (s.against ? "standard" : "quick");
  const e = await Experiment.start(ctx, part, { uses: { play: true }, budget });
  const view = saved?.viewports[0] ?? part.part.viewport;
  const at: Conditions = { acts: true, width: view.width, height: view.height, ...(saved?.states[0] ? { state: saved.states[0] } : {}), ...(saved?.scenarios[0] ? { scenario: saved.scenarios[0] } : {}) };

  const sides: { page: Run["page"]; at: Conditions }[] = [...(s.against ? [{ page: "before" as const, at: { ...at, url: s.against } }] : []), { page: "now", at }];
  const wanted = RUNS[budget];
  const planned = Math.min(wanted, Math.floor(e.pagesLeft / sides.length) - 1);
  // Said before a page is opened: these pairs could not decide anything.
  if (s.against && planned < LEAST) {
    const detail = `A ${budget} run is too small to compare two pages: it has room for ${count(planned, "pair")} of runs, and ${LEAST} are needed.`;
    return { verdict: "unknown", headline: detail, checks: [{ id: "timing", verdict: "unknown", detail }], part, skipped: ["both pages: none was opened"], next: [action("Compare them with a standard run", "speed", { ...s, budget: "standard" })] };
  }
  const waitMs = Math.max(WAIT_MS, 1.5 * (timing.mostMs ?? 0));
  const runs: Run[] = [];
  let stopped: string | undefined;
  // The first round warms up the browser and is thrown away. Then before, now, now, before, and so on.
  for (let pair = 0; pair <= planned && !stopped; pair++) {
    for (const side of pair % 2 ? sides : [...sides].reverse()) {
      let seen: Seen | { why: string } | undefined;
      try {
        await e.open(side.at, async (page) => void (seen = await bounded(timeOnce(page, timing, waitMs), waitMs + 15_000)), waitMs + 30_000);
      } catch (err) {
        if (err instanceof OutOfBudget) { stopped = err.message; break; }
        if (!(err instanceof StepError || err instanceof NotSupported || err instanceof PageLeftError || err instanceof Stalled)) throw err;
        seen = { why: err.message.replace(/\.$/, "") };
      }
      runs.push({ page: side.page, pair, warmUp: pair === 0, ...seen! });
      // Once can be an accident. The same page twice will not work the third time either.
      if (runs.filter((r) => r.page === side.page && "why" in r).length > 1) { stopped = "it could not be timed twice"; break; }
    }
  }
  const pictures = await endPictures(ctx, e, sides, timing, waitMs, name, stopped !== undefined);
  return result({ part, name, timing, budget, at, runs, planned, wanted, stopped, e, pictures, s });
}

interface Pictures { ids: string[]; note?: string; differs?: boolean; skipped?: string }
async function endPictures(ctx: CheckContext, e: Experiment, sides: { page: Run["page"]; at: Conditions }[], t: Timing, waitMs: number, name: string, stopped: boolean): Promise<Pictures> {
  if (stopped || e.pagesLeft < sides.length) return { ids: [], skipped: "a picture of the result: no page was left for it in this budget" };
  try {
    const shots: { label: string; image: RawImage }[] = [];
    for (const x of sides) shots.push({ label: x.page === "now" ? `after ${name}, now` : `after ${name}, before the change`, image: await endState(e, x.at, t, waitMs) });
    const [a, b] = shots.map((x) => x.image);
    const all = { x: 0, y: 0, width: a.width, height: a.height };
    const off = b ? regionChange(a, b, all) : undefined;
    return {
      ids: [await saveEvidence(ctx.outDir, "when-it-is-done", await sideBySide(shots, all, 0))],
      ...(off === undefined ? {} : { differs: off > 0.002, note: off > 0.002 ? `When it is done, the two pages do not look the same (${round2(off * 100)}% of the pixels). They may not do the same work.` : "When it is done, the two pages look alike." }),
    };
  } catch (err) {
    if (!(err instanceof StepError || err instanceof OutOfBudget || err instanceof PageLeftError)) throw err;
    return { ids: [], skipped: `a picture of the result: ${err.message}` };
  }
}

interface Measured {
  part: LoadedPart; name: string; timing: Timing; budget: Budget; at: Conditions; runs: Run[]; planned: number; wanted: number;
  stopped?: string; e: Experiment; pictures: Pictures; s: SpecOf<"speed">;
}

async function result(m: Measured): Promise<FrontResult> {
  const { name, timing, runs, s, e } = m;
  const label = `"${name}"`;
  const timed = runs.filter((r): r is Run & Seen => !r.warmUp && "ms" in r);
  const of = (page: Run["page"]) => timed.filter((r) => r.page === page);
  // Only whole pairs count, so both pages have the same number of runs.
  const pairs = s.against ? of("before").flatMap((b) => { const n = of("now").find((r) => r.pair === b.pair); return n ? [{ b, n }] : []; }) : [];
  const now = s.against ? pairs.map((p) => p.n) : of("now");
  const before = pairs.map((p) => p.b);
  const [isNow, was] = [spreadOf(now.map((r) => r.ms)), spreadOf(before.map((r) => r.ms))];
  const failed = runs.filter((r): r is Run & { why: string } => "why" in r);
  const whys = [...new Set(failed.map((r) => (s.against ? `on the page ${r.page === "now" ? "now" : "before the change"}, ${r.why}` : r.why)))];
  const browsers = [...new Set(timed.map((r) => r.browser))];

  const checks: Check[] = [];
  let decision: ReturnType<typeof decide> | undefined;
  let other = false;
  const lost = whys[0] ?? m.stopped ?? "no run was finished";
  if (!isNow) checks.push({ id: "timing", verdict: "unknown", detail: `${label} could not be timed: ${lost}.` });
  else if (s.against && was) {
    decision = decide(pairs.map((p): TimingPair => ({ controlMs: p.b.ms, candidateMs: p.n.ms })), browsers.length === 1);
    const { word, deltaMs = 0, noiseMs = 0, agree = 0, why } = decision;
    // What is there sooner may be less. A picture of the end can tell, a clock cannot.
    other = word === "faster" && m.pictures.differs === true;
    const both = `${ms(isNow.median)} now, ${ms(was.median)} before the change`;
    checks.push(word === "undecided" || other
      ? { id: "timing", verdict: "unknown", detail: `Undecided: ${label} took ${both}, ${other ? "but the two pages do not look the same when it is done, so they may not do the same work" : `and ${why}`}.` }
      : { id: "timing", verdict: word === "slower" ? "fail" : "pass", detail: `${label} is ${word} here: ${both}. That is ${ms(Math.abs(deltaMs))} ${word === "slower" ? "more" : "less"}, seen in ${agree} of ${pairs.length} pairs, where up to ${ms(noiseMs)} would be noise.` });
  }
  const trend = trendOf(now.map((r) => r.ms));
  if (isNow) {
    const { mostMs } = timing;
    const middle = `${label} took ${ms(isNow.median)} (the middle of ${count(isNow.n, "run")})`;
    if (mostMs === undefined) { if (!s.against) checks.push({ id: "limit", verdict: "skipped", detail: 'whether that is fast enough (the part file sets no "mostMs" for it)' }); }
    else {
      const v = within(now.map((r) => r.ms), mostMs);
      const over = now.filter((r) => r.ms > mostMs).length;
      const some = over ? ` ${over} of ${isNow.n} runs ${over === 1 ? "was" : "were"} over it.` : "";
      checks.push({ id: "limit", verdict: v, detail: `${middle}. ${v === "pass" ? `The limit is ${ms(mostMs)}.${some}` : v === "fail" ? `That is over the limit of ${ms(mostMs)}.` : isNow.n < LEAST ? `${count(isNow.n, "run")} are too few to hold it against the limit of ${ms(mostMs)}.` : `The runs lie on both sides of the limit of ${ms(mostMs)}${trend ? `, and the later runs were ${trend === "rising" ? "slower" : "faster"} than the earlier ones, so a few runs more would change the answer` : ", so it is too close to say"}.${some}`}` });
    }
  }
  // The times are of the runs that worked. With one that did not, they cannot say that all is well.
  const without = failed.filter((r) => r.page === "now" && !r.warmUp);
  if (isNow && without.length) {
    const all = without.length + runs.filter((r) => r.page === "now" && !r.warmUp && "ms" in r).length;
    const gap = `${without.length} of ${count(all, "run")}${s.against ? " of the page now" : ""} gave no time: ${without[0].why}.`;
    for (const c of checks) {
      if (c.verdict === "skipped") continue;
      c.detail = `${gap} ${c.detail}`;
      if (c.verdict !== "fail") c.verdict = "unknown";
    }
    // With no limit and no other page, nothing is judged that could carry the gap. It gets a check of its
    // own, so the time and the missing limit are still told.
    if (checks.every((c) => c.verdict === "skipped")) checks.push({ id: "runs", verdict: "unknown", detail: `${gap} ${label} took ${ms(isNow.median)} (the middle of ${count(isNow.n, "run")}).` });
  }
  const judged = checks.filter((c) => c.verdict !== "skipped");
  const bad = judged.find((c) => c.verdict === "fail") ?? judged.find((c) => c.verdict === "unknown") ?? judged[0];
  const line = (what: string, x: Spread) => `${what}: ${ms(x.median)} in the middle, half of the runs between ${ms(x.low)} and ${ms(x.high)}.`;
  const middleOf = (list: readonly Seen[], get: (r: Seen) => number | null) => median(list.flatMap((r) => { const v = get(r); return v === null ? [] : [v]; }));
  const signal = (what: string, get: (r: Seen) => number | null, say: (n: number) => string): string[] => {
    const [a, b] = [middleOf(now, get), middleOf(before, get)];
    return a === undefined ? [] : [`${what}: ${say(a)}${b === undefined ? "" : ` now, ${say(b)} before`}.`];
  };
  const longest = (r: Seen) => r.longTasksMs && Math.max(0, ...r.longTasksMs);
  const asked = middleOf(now, (r) => r.askedLayoutMs);
  const show = !isNow ? [] : [
    line(was ? "Now" : "Time", isNow),
    ...(was ? [line("Before the change", was)] : []),
    ...(trend ? [`The later runs took ${trend === "rising" ? "longer" : "less time"} than the earlier ones: ${ms(now[0].ms)} in the first, ${ms(now.at(-1)!.ms)} in the last. Something adds up from run to run, on the page, its server or this computer.`] : []),
    ...signal("Longest time the page was busy without a break", longest, (n) => (n ? ms(n) : "under 50 ms")),
    ...signal("Longest time between two animation callbacks", (r) => r.gapMs, ms),
    ...signal("Layout shift score", (r) => r.layoutShift, (n) => String(round2(n))),
    ...(asked && asked >= 10 ? [`A hint, not a cause: scripts asked for layout in the middle of their work, about ${ms(asked)} of it.`] : []),
  ];
  const absent = ([["long tasks", (r) => r.longTasksMs], ["layout shift", (r) => r.layoutShift], ["layout that scripts asked for", (r) => r.askedLayoutMs]] as [string, (r: Seen) => unknown][]).filter(([, get]) => timed.some((r) => get(r) === null)).map(([what]) => what);
  const flashed = timed.filter((r) => r.flashes).length;
  const evidence = isNow ? [await saveEvidence(e.ctx.outDir, "time-of-each-run", await dots([...(was ? [{ label: "Before", values: before.map((r) => r.ms) }] : []), { label: "Now", values: now.map((r) => r.ms) }], timing.mostMs)), ...m.pictures.ids] : m.pictures.ids;
  const again: Record<string, unknown> = { ...(s.recipe ? { recipe: s.recipe } : { part: m.part.key }), timing: name, ...(s.against ? { against: s.against } : {}) };
  const deeper = m.budget === "deep" ? undefined : m.budget === "quick" ? "standard" : "deep";
  const made = s.against ? pairs.length : now.length;
  const verdict = judged.length ? combineRequired(judged.map((c) => c.verdict)) : "skipped";
  const setup = { browser: browsers.join(", ") || "unknown", window: `${m.at.width} by ${m.at.height} px`, state: m.at.state ?? "as opened", content: m.at.scenario ?? "normal", cache: "a new browser profile for each run", motion: "transitions and animations run and are part of the time; the page is told that less motion is wanted", computer: `${process.platform}, ${count(cpus().length, "processor thread")}` };
  return {
    verdict, checks, evidence, part: m.part,
    headline: bad?.detail ?? `${label} took ${ms(isNow!.median)} (the middle of ${count(isNow!.n, "run")}). There is nothing to compare it with, so this does not say if it is fast or slow.`,
    details: { timing: name, ...(isNow ? { nowMs: round2(isNow.median) } : {}), ...(was ? { beforeMs: round2(was.median) } : {}), ...(decision?.deltaMs === undefined ? {} : { differenceMs: round2(decision.deltaMs), noiseMs: round2(decision.noiseMs!) }), show },
    full: {
      timing: { name, ...timing, clock: `From ${act(timing.trigger)} to the first animation frame in which ${goal(timing)}.` },
      setup, now: isNow, before: was, decision, nothingMs: middleOf(timed, (r) => r.idleMs),
      lookMs: middleOf(timed, (r) => r.lookMs), rawMs: { now: now.map((r) => round2(r.ms)), ...(s.against ? { before: before.map((r) => round2(r.ms)) } : {}) }, runs,
    },
    lead: [`The clock runs from ${act(timing.trigger)} to the first animation frame in which ${goal(timing)}.`, ...show, ...(m.pictures.note && !m.pictures.differs ? [m.pictures.note] : [])],
    tested: `${count(made, s.against ? "pair" : "run")} of ${m.wanted}, each on a fresh page of ${setup.window}${m.at.state ? `, ${m.at.state}` : ""}${m.at.scenario && m.at.scenario !== "normal" ? `, ${m.at.scenario}` : ""}, after ${s.against ? "one warm-up of each page" : "one warm-up"}`,
    skipped: [
      ...(m.planned < m.wanted ? [`${count(m.wanted - m.planned, s.against ? "pair" : "run")}: a ${m.budget} run opens too few pages for them`] : []),
      ...(m.stopped && isNow ? [`the runs after that: ${m.stopped}`] : []),
      ...(isNow && whys.length ? [`${count(failed.length, "run")} without a time: ${whys.slice(0, 2).join("; ")}`] : []),
      ...(absent.length ? [`${absent.join(" and ")}: not available here`] : []),
      ...(m.pictures.skipped && isNow ? [m.pictures.skipped] : []),
      `whether the part still looks and works as it should (${count(requiredChecks(m.part).length, "check")}: design-inspector check --part ${m.part.key})`,
    ],
    notes: [
      ...(isNow ? ["These times are from this computer, in a browser without a window, right now. They are no frame rate, and they do not say how fast it is for the people who use the page."] : []),
      ...(flashed ? [`In ${flashed} of ${count(timed.length, "run")}, ${timing.ready} ${timing.gone ? "went away and came back" : "showed for a moment and went away again"}. The time runs to the last time.`] : []),
      ...(e.refused ? [`The page tried to send something ${count(e.refused, "time")}. That was refused, so the time does not include a real answer to it.`] : []),
      ...(m.pictures.note && m.pictures.differs ? [m.pictures.note] : []),
    ],
    where: Object.fromEntries(judged.map((c) => [c.id, { ...m.at, timing: name }])),
    next: [
      ...(isNow && deeper && verdict === "unknown" && !other ? [action("Try again with more runs", "speed", { ...again, budget: deeper })] : []),
      ...(isNow && !s.against ? [action("Compare it with the page before a change", "speed", { ...again, against: "<page before the change>" })] : []),
    ],
  };
}

/** Every single time as a dot, so a person can see how far apart the runs are. The bar is the middle one. */
async function dots(rows: { label: string; values: number[] }[], limit?: number): Promise<Buffer> {
  const most = Math.max(limit ?? 0, ...rows.flatMap((r) => r.values), 1) * 1.05;
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000].find((n) => most / n <= 8) ?? 50_000;
  const [left, wide, row, foot] = [90, 640, 64, rows.length * 64 + 16];
  const x = (v: number) => left + (v / most) * wide;
  const text = (tx: number, y: number, t: string, more = "") => `<text x="${tx}" y="${y}" font-family="sans-serif" font-size="14" fill="#17202e" ${more}>${escapeHtml(t)}</text>`;
  const ticks = Array.from({ length: Math.floor(most / step) + 1 }, (_, i) => i * step);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${left + wide + 40}" height="${foot + 32}"><rect width="100%" height="100%" fill="#fff"/>
${ticks.map((t) => `<path d="M${x(t)} 12V${foot}" stroke="#cbd3de"/>${text(x(t), foot + 20, t === ticks.at(-1) ? `${t} ms` : String(t), 'text-anchor="middle"')}`).join("")}
${rows.map((r, i) => { const y = 16 + i * row + row / 2; return `${text(12, y + 5, r.label, 'font-weight="bold"')}${r.values.map((v, k) => `<circle cx="${x(v)}" cy="${y + ((k % 5) - 2) * 6}" r="5" fill="#2a5db0" fill-opacity="0.55"/>`).join("")}<path d="M${x(median(r.values)!)} ${y - 24}v48" stroke="#17202e" stroke-width="3"/>`; }).join("")}
${limit === undefined ? "" : `<path d="M${x(limit)} 12V${foot}" stroke="#b42318" stroke-width="2" stroke-dasharray="6 4"/>${text(x(limit) - 6, 14, "limit", 'text-anchor="end"')}`}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
