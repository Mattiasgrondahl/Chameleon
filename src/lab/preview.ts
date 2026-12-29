// Tries proposed CSS changes before anybody edits a file. Each change gets fresh pages of its own. What
// it is meant to reach is measured first, then everything it could break: what must stay visible, the
// layout, the neighbours, the behaviours and the approved locks. Nothing is written into the project.
import { InputError, NotTriedError, PageLeftError } from "../capture.js";
import { sha256 } from "../checks/baseline.js";
import { checkOverride, regionChange } from "../checks/debug.js";
import { saveEvidence, sideBySide } from "../checks/evidence.js";
import { boxOf, StepError, type CheckContext } from "../checks/page.js";
import { combineRequired, edgeError, round2, unionOf, type Check, type Verdict } from "../checks/verdict.js";
import type { RawImage } from "../compare.js";
import { LAYOUT, requiredChecks, slug, stillId } from "../front/checks-of.js";
import { LIMITS, type Budget } from "../front/gate.js";
import { adHocPart, loadPart, partNames, type LoadedPart } from "../front/part.js";
import type { Scenario } from "../front/play.js";
import { loadRecipe, type Recipe } from "../front/recipe.js";
import { action, ask, type FrontResult } from "../front/result.js";
import { findRun, type Run } from "../front/runs.js";
import { cssText, type CssChange, type SpecOf, type Want } from "../front/specs.js";
import { loadInput } from "../inspect.js";
import type { Film } from "../scene/common.js";
import type { DomElement, Rect } from "../types.js";
import { Experiment, labelOf, NotSupported, OutOfBudget, stillThere, type Conditions, type LockCheck, type Sight } from "./experiment.js";
import { boxIn, conditionsOf, pathOf, sameAddress } from "./map.js";

type Spec = SpecOf<"preview">;
export type Outcome = "preview-supported" | "reject" | "incomplete" | "no-benefit";

/** A failed guard outweighs one that is not known, and both outweigh an improvement. */
export function previewVerdict(improves: boolean, guards: readonly Verdict[]): Outcome {
  if (guards.includes("fail")) return "reject";
  if (!guards.length || guards.some((v) => v !== "pass")) return "incomplete";
  return improves ? "preview-supported" : "no-benefit";
}

interface Candidate { name: string; css: CssChange[] }
type Goal = { want: Want } | { design: RawImage };
/** One guard under one set of conditions. */
export interface Guard extends Check {
  at?: Conditions;
  /** The conditions in words, as they were asked for. */
  label?: string;
  /** It fails without the change as well, in the same way and not less. */
  today?: boolean;
  /** It fails less without the change. */
  worse?: boolean;
  /** The page does it by itself at times, so it says nothing about the change. */
  alone?: boolean;
  /** For what lies around the part: "covers #pay", and the element. */
  does?: string;
  selector?: string;
}
interface Reach { before: number; after?: number; closer: boolean; met: boolean; metToday: boolean; left: number }
interface Tried extends Candidate {
  /** Why it could not be tried at all. */
  no?: string;
  /** Something on the page changed with it. */
  took: boolean;
  /** Declarations that changed no computed value anywhere. */
  inert: string[];
  /** Declarations that lose to a stronger rule on the page when they are written as shown. */
  loses: { css: string; at: string[]; wins: boolean; own: boolean }[];
  reach?: Reach;
  /** What it does to the part, for a preview without a goal. */
  does?: string;
  guards: Guard[];
  /** What fails today and does not with the change. */
  mends: Guard[];
  /** Which picture it gives under each condition: the same name where nobody could tell them apart. */
  looks: Map<string, string>;
  short?: string;
  outcome: Outcome;
}

const list = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);
/** The conditions in a few words. A height is only set when it is not the usual one. */
const nameOf = (c: Conditions): string => `${labelOf(c)}${c.height ? `, ${c.height} px high` : ""}`;
/** The highest window that is opened to see a neighbour, px. */
const TALLEST = 2_400;
const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;
const SIZE = { width: "wide", height: "high", left: "from the left", top: "from the top" } as const;
const valueOf = (b: Rect, what: Want["what"]): number => ({ width: b.width, height: b.height, left: b.x, top: b.y })[what];
const share = (n: number): string => `${round2(n * 100)}%`;

/** The sizes in a sentence, by what they are about: "px at the side" is 50. */
const amounts = (said: string): Map<string, number> => new Map([...said.matchAll(/([\d.]+)(%| px)((?: at the| past the)? \w+)?/g)].map((m) => [`${m[2]}${m[3] ?? ""}`, Number(m[1])]));
const opening = (said: string): string => said.split(/[\d.]+(?:%| px)/)[0];
/** How much of an element can be seen, in the sentence of a check. */
function seenIn(said: string): number | undefined {
  const [only, hid] = [/^Only (\d+)%/, / is covered by .*: about (\d+)%/].map((re) => re.exec(said)?.[1]);
  if (only) return Number(only);
  if (hid) return 100 - Number(hid);
  return / cannot be seen: | is (gone|hidden)\.$| is covered by /.test(said) ? 0 : undefined;
}
/** Whether a failure with a change is the one of today, and no larger. Both are the sentences of the same check. */
export function noWorse(today: string, now: string): boolean {
  if (today === now) return true;
  const [then, left] = [seenIn(today), seenIn(now)];
  if (then !== undefined && left !== undefined) return left >= then;
  // A size against the approved one counts as how far it is off.
  const [a, b] = [today, now].map((t) => t.replace(/([\d.]+)x([\d.]+), approved ([\d.]+)x([\d.]+)/g, (_, w, h, x, y) => `${round2(Math.max(Math.abs(w - x), Math.abs(h - y)))} px off`));
  const was = amounts(a);
  return was.size > 0 && opening(a) === opening(b) && [...amounts(b)].every(([k, n]) => n <= (was.get(k) ?? 0) + 1);
}

export async function preview(ctx: CheckContext, s: Spec): Promise<FrontResult> {
  if (s.want && s.reference) throw new InputError("Name a size to reach or a design to come closer to, not both.");
  const design = s.reference ? await loadInput("Reference image", ctx.readPath(s.reference)) : undefined;
  const found = await subject(ctx, s, design);
  if (!found) {
    const parts: string[] = [];
    // A part file that cannot be read has its own message when it is named.
    for (const p of await partNames(ctx.baseDir)) if ((await loadPart(ctx, p).catch(() => undefined))?.part.play?.changes) parts.push(p);
    return ask("target", "Which part should a change be tried on? Name a part, or a page and a change.", [...parts.slice(0, 3).map((p) => action(`Try the changes of "${p}"`, "preview", { part: p })), action("Try a change of your own", "preview", { url: "<page>", tries: [[{ selector: ".card", property: "max-width", value: "960px" }]] })]);
  }
  const { part, recipe, run } = found;
  const candidates = candidatesOf(s, part, recipe);
  if (!candidates.length) return ask("input", `Which change should be tried? ${part.shown ? `The part file ${part.shown} lists none under "play.changes".` : ""} Write it as a CSS rule: --try "${part.part.target} { max-width: 960px }"`.replace(/ {2}/g, " "));
  candidates.forEach((c) => c.css.forEach(checkOverride));
  const want = s.want ?? (design ? undefined : part.part.play?.goal);
  const goal: Goal | undefined = design ? { design } : want ? { want } : undefined;
  const size = part.part.viewport;
  if (design && (design.width !== size.width || design.height < size.height)) throw new InputError(`The design is ${design.width} by ${design.height} px and the part opens at ${size.width} by ${size.height}. They can only be compared at the same size.`);

  const budget: Budget = s.budget ?? recipe?.budget ?? "standard";
  // The page as it is and each change under every condition, the behaviours, and for a page one more to count what a rule names.
  const pagesFor = (conditions: number): number => (candidates.length + 1) * conditions + candidates.length * part.part.checks.length + (part.key ? 0 : 1);
  const { all, skipped } = conditionsFor(s, part, (n) => pagesFor(n) <= LIMITS[budget].pages, recipe, run);
  const e = await Experiment.start(ctx, part, { uses: { css: true, play: part.part.checks.length > 0 || all.some((c) => c.state || (c.scenario && c.scenario !== "normal")) }, budget });
  const many = part.key ? new Map<string, number>() : await severalOf(e, all[0], [...(s.selector ? [s.selector] : []), ...candidates.flatMap((c) => c.css.map((d) => d.selector))]);
  // The part is one element, or nothing that is said about it would mean anything.
  const parts = s.selector ? many.get(s.selector) : undefined;
  if (parts) return ask("input", `${s.selector} matches ${parts} elements. Name one of them beside the page. A selector in a change may match several.`);
  // Without a selector of its own the part is the first element the change names. Several are not one part.
  if (!s.selector && many.has(part.part.target)) part.part.target = "body";
  const needed = (candidates.length + 1) * all.length + candidates.length * part.part.checks.length;
  const bench = new Bench(ctx, e, part, goal, all, e.pagesLeft - needed, many);
  const tried: Tried[] = [];
  for (const c of candidates) tried.push(await bench.run(c));

  const short = tried.some((t) => t.short);
  if (short) skipped.unshift(`part of this: all of it needs about ${needed} pages, and ${tried.find((t) => t.short)!.short!.replace(/^T/, "t").replace(/\.$/, "")}`);
  return report(ctx, { s, part, goal, all, tried, skipped, budget, short, recipe, bench, many, pages: e.pages });
}

/** The selectors that name more than one element of the page as it opens, each with how many. */
export async function severalOf(e: Experiment, at: Conditions, selectors: readonly string[]): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  await e.open({ width: at.width, ...(at.height ? { height: at.height } : {}) }, async (p) => {
    for (const selector of new Set(selectors)) {
      // A selector the browser cannot read is told by the trial itself.
      const n = await p.page.locator(selector).count().catch(() => 0);
      if (n > 1) found.set(selector, n);
    }
  }).catch((err: unknown) => {
    if (!(err instanceof OutOfBudget || err instanceof StepError || err instanceof PageLeftError || err instanceof NotSupported)) throw err;
  });
  return found;
}

/**
 * A rule of the caller's own about a page is set on every element it names, as in a style sheet. A part
 * file names one element with each selector, and is held to that.
 */
const sent = (part: LoadedPart, css: readonly CssChange[]) => (part.key ? css : css.map((d) => ({ ...d, all: true })));

/** What the change is for: a part, a recipe, a page with a selector, or the part of an earlier result. */
async function subject(ctx: CheckContext, s: Spec, design?: RawImage): Promise<{ part: LoadedPart; recipe?: Recipe; run?: Run } | undefined> {
  if ((s.part || s.recipe) && (s.url || s.selector)) throw new InputError("Name a part or a page, not both: the part file already says where the part is.");
  const saved = s.recipe ? await loadRecipe(ctx, s.recipe) : undefined;
  if (saved && saved.recipe.task !== "preview") throw new InputError(`The recipe "${s.recipe}" is for ${saved.recipe.task}, not for a preview.`);
  if (saved && s.part && saved.part.key !== s.part) throw new InputError(`The recipe "${s.recipe}" is about "${saved.part.key}", not about "${s.part}".`);
  const past = s.run ? await findRun(ctx, s.run) : undefined;
  const run = past?.run;
  const url = s.url ?? (past && !past.part && typeof run?.spec.url === "string" && !run.notAgain ? run.spec.url : undefined);
  if (s.url && run && !run.part?.key && !sameAddress(ctx, s.url, run.spec.url)) throw new InputError(`The result ${run.id} is about another page than ${s.url.slice(0, 200)}. Name the page alone, or the result alone.`);
  // A finding in a dark or a low window is looked at again in one. A comparison has the size of its design.
  const size = (v: unknown) => (typeof v === "number" ? v : undefined);
  const then = run?.spec.reference ? conditionsOf(Object.values(run.where ?? {})[0]) : undefined;
  const page = (): LoadedPart => adHocPart({ url: url!, selector: s.selector ?? s.tries?.[0][0].selector, width: s.widths?.[0] ?? design?.width ?? size(run?.spec.width) ?? then?.width, height: design?.height ?? size(run?.spec.height) ?? then?.height, ...(run?.spec.colorScheme === "dark" ? { colorScheme: "dark" as const } : {}) });
  const part = saved?.part ?? (s.part ? await loadPart(ctx, s.part) : s.url ? page() : (past?.part ?? (url ? page() : undefined)));
  if (part && run && run.part?.key !== part.key) throw new InputError(`The result ${run.id} is about ${run.part?.key ? `"${run.part.key}"` : "a page"}, not about ${part.key ? `"${part.key}"` : "this page"}.`);
  return part && { part, recipe: saved?.recipe, run };
}

function candidatesOf(s: Spec, part: LoadedPart, recipe?: Recipe): Candidate[] {
  const has = part.part.play?.changes ?? {};
  const names = s.changes ?? (s.tries ? [] : recipe?.use.length ? recipe.use : Object.keys(has));
  const odd = names.find((n) => !Object.hasOwn(has, n));
  if (odd) throw new InputError(`The part "${part.key ?? "page"}" has no change "${odd}". It has: ${Object.keys(has).join(", ") || "none"}.`);
  const own = (s.tries ?? []).map((css, i) => ({ name: s.tries!.length > 1 ? `try-${i + 1}` : "your-change", css }));
  return [...[...new Set(names)].map((name) => ({ name, css: has[name] })), ...own];
}

/** The part as it opens comes first: there the goal is measured. A narrower window is always among the rest. */
function conditionsFor(s: Spec, part: LoadedPart, fits: (conditions: number) => boolean, recipe?: Recipe, run?: Run): { all: Conditions[]; skipped: string[] } {
  const base = part.part.viewport.width;
  const skipped: string[] = [];
  const named = s.widths ?? (recipe?.viewports.length ? recipe.viewports.map((v) => v.width) : part.part.widths);
  // When nobody said which widths matter, a narrow window and a phone are looked at.
  let widths = [base, ...(named.length ? named : [800, 390].filter((w) => w < base))];
  if (!widths.some((w) => w < base)) {
    if (base > 390) widths.push(base > 800 ? 800 : 390);
    else skipped.push(`a narrower window: the part already opens at ${base} px`);
  }
  const known = Object.keys(part.part.play?.states ?? {});
  const states = s.states ?? (recipe?.states.length ? recipe.states : known);
  const scenarios: Scenario[] = s.scenarios ?? (recipe?.scenarios.length ? recipe.scenarios : ["normal"]);
  const inEach = (states.length ? states : [undefined]).flatMap((state) => scenarios.map((scenario) => ({ ...(state ? { state } : {}), ...(scenario === "normal" ? {} : { scenario }) })));
  // Where the pages of the run do not reach for both, the phone stays: more goes wrong there.
  if (!named.length && widths.includes(800) && widths.includes(390) && !fits(new Set(widths).size * (inEach.length + 1))) {
    widths = widths.filter((w) => w !== 800);
    skipped.push("an 800 px window, for lack of pages (--widths names your own)");
  }
  const all: Conditions[] = [...new Set(widths)].flatMap((width) => [{ width }, ...inEach.map((c) => ({ width, ...c }))]);
  const seen = new Map(all.map((c) => [nameOf(c), c]));
  const most = seen.size + 4;
  let more = 0;
  for (const c of Object.values(run?.where ?? {}).flatMap((w) => conditionsOf(w) ?? [])) {
    if (c.height === part.part.viewport.height) delete c.height;
    if (seen.has(nameOf(c))) continue;
    if (seen.size < most) seen.set(nameOf(c), c);
    else more++;
  }
  if (more) skipped.push(`${more} more findings of ${run!.id}, under other conditions`);
  const left = known.filter((k) => !states.includes(k));
  if (left.length) skipped.push(`the ${left.length > 1 ? "states" : "state"} ${list(left)}`);
  if (scenarios.every((x) => x === "normal")) skipped.push("other content, such as long names (--with long-label)");
  return { all: [...seen.values()], skipped };
}

/** Runs the candidates. The page without a change is looked at once for each condition. */
class Bench {
  private readonly today = new Map<string, Sight | { no: string }>();
  private readonly twice = new Map<string, Sight | undefined>();
  /** By condition: what failed under each change so far. */
  private readonly failed = new Map<string, Set<string>[]>();
  /** A selector of a change as written, to the one the snapshot has for the same element. */
  private readonly named = new Map<string, string>();
  /** Every picture seen under a condition that is not like one seen before. */
  private readonly known = new Map<string, RawImage[]>();
  readonly notes = new Set<string>();
  /** Pictures by condition, then by candidate ("" is the page as it is now). */
  readonly pictures = new Map<string, Map<string, Buffer>>();

  constructor(private readonly ctx: CheckContext, private readonly e: Experiment, private readonly part: LoadedPart, private readonly goal: Goal | undefined, private readonly all: readonly Conditions[], private spare: number, private readonly many: ReadonlyMap<string, number>) {}

  /** One name for every picture under this condition that nobody could tell from another. */
  private lookOf(label: string, image: RawImage): string {
    const known = this.known.get(label) ?? [];
    this.known.set(label, known);
    let n = known.findIndex((k) => alike(k, image));
    if (n < 0) n = known.push(image) - 1;
    return `${label}|${n}`;
  }

  /**
   * The page without a change a second time: what differs now is not the doing of any change. Undefined
   * when the budget has no page to spare for it.
   */
  private async again(label: string, at: Conditions): Promise<Sight | undefined> {
    if (!this.twice.has(label) && this.spare-- > 0) this.twice.set(label, await this.e.look(at).catch((err: unknown) => {
      if (err instanceof OutOfBudget || err instanceof StepError || err instanceof PageLeftError || err instanceof NotSupported) return undefined;
      throw err;
    }));
    return this.twice.get(label);
  }

  /**
   * "aside#details" and "#details" can be one element, and only the page can say so. An element that is
   * not shown here is asked for again under a later condition.
   */
  private async resolve(css: readonly CssChange[], was: Sight): Promise<void> {
    const known = (s: string) => s === this.part.part.target || this.named.has(s) || was.elements.some((e) => e.selector === s);
    const odd = css.map((c) => c.selector).filter((s) => !known(s));
    if (!odd.length || this.spare-- <= 0) return;
    await this.e.open(was.at, async (p) => {
      for (const selector of odd) {
        // Of several elements the first one stands for them all.
        const one = this.many.has(selector) ? `${selector} >> nth=0` : selector;
        const { box } = await boxOf(p, one);
        if (!box) continue;
        // A wrapper and what fills it have the same box.
        const tag = await p.page.locator(one).evaluate((n) => n.localName);
        const hit = was.elements.find((e) => e.tag === tag && edgeError(boxIn(e), box) <= 0.5);
        if (hit) this.named.set(selector, hit.selector);
      }
    }).catch((err: unknown) => {
      if (!(err instanceof OutOfBudget || err instanceof StepError || err instanceof PageLeftError || err instanceof NotSupported)) throw err;
    });
  }

  private async now(at: Conditions): Promise<Sight | { no: string }> {
    const label = nameOf(at);
    let was = this.today.get(label);
    if (!was) {
      try {
        was = await this.e.look(at);
        // A neighbour further down the page can only be compared in a window that shows it.
        const low = Math.max(0, ...this.part.part.keep.flatMap((k) => { const b = (was as Sight).boxes.get(k); return b && b.y >= (was as Sight).image.height ? [b.y + b.height] : []; }));
        if (low && low < TALLEST) {
          was = await this.e.look({ ...at, height: Math.ceil(low) + 8 });
          this.notes.add(`At ${label} the window was made ${was.at.height} px high, so that everything in "keep" could be seen.`);
        }
        await this.keep("", label, was);
      } catch (err) {
        if (err instanceof StepError || err instanceof PageLeftError) was = { no: `These conditions cannot be reached on the page as it is now: ${err.message}.` };
        else if (err instanceof NotSupported) was = { no: err.message };
        else throw err;
      }
      this.today.set(label, was);
    }
    return was;
  }

  private async keep(name: string, label: string, x: Sight): Promise<void> {
    x.notes.forEach((n) => this.notes.add(n));
    const { see } = this.part.part.play ?? {};
    const marks = x.checks.flatMap((c) => { const box = c.verdict === "fail" && x.boxes.get(see?.[c.id] ?? this.part.part.target); return box ? [{ box, label: see?.[c.id] ?? this.part.part.target }] : []; });
    const png = await sideBySide([{ label: `${name || "As it is now"}, ${label}`, image: x.image, marks }], { x: 0, y: 0, width: x.image.width, height: x.image.height }, 0);
    this.pictures.set(label, (this.pictures.get(label) ?? new Map<string, Buffer>()).set(name, png));
  }

  async run(c: Candidate): Promise<Tried> {
    const t: Tried = { ...c, took: false, inert: [], loses: [], guards: [], mends: [], looks: new Map(), outcome: "incomplete" };
    const changed = c.css.map(() => false);
    let unchanged = "";
    try {
      for (const [i, asked] of this.all.entries()) {
        const label = nameOf(asked);
        const was = await this.now(asked);
        if ("no" in was) { t.guards.push({ id: "conditions", at: asked, label, verdict: "unknown", detail: was.no }); continue; }
        const { at } = was;
        let is: Sight;
        try {
          is = await this.e.look({ ...at, css: sent(this.part, c.css) });
        } catch (err) {
          if (err instanceof NotSupported) t.guards.push({ id: "conditions", at, label, verdict: "unknown", detail: err.message });
          else if (err instanceof StepError || err instanceof PageLeftError) t.guards.push({ id: "conditions", at, label, verdict: "fail", detail: `This state can no longer be reached: ${err.message}.` });
          else throw err;
          continue;
        }
        is.applied.forEach((a, k) => {
          changed[k] ||= a.before !== a.after;
          const { selector, property, value } = c.css[k] ?? {};
          if (!selector) return;
          const css = `${selector} { ${property}: ${value} }`;
          let one = t.loses.find((x) => x.css === css);
          if (!one) t.loses.push((one = { css, at: [], wins: false, own: false }));
          one.own ||= a.own === true;
          if (a.plain !== undefined) one.at.push(label);
          else if (a.before !== a.after) one.wins = true;
        });
        t.looks.set(label, this.lookOf(label, is.image));
        await this.keep(c.name, label, is);
        // A page that changes by itself seems to answer to any change.
        if (!t.took && differ(was, is)) {
          const set = is.applied.some((a) => a.before !== a.after);
          const own = set ? undefined : await this.again(label, at);
          t.took = own ? !differ(was, own, alike) : set;
        }
        if (i === 0) {
          t.reach = await this.reach(was, is, at, sent(this.part, c.css));
          if (t.reach && !t.reach.met && !(await this.steady(was, t.reach, label))) t.guards.push({ id: "replay", at, label, alone: true, verdict: "unknown", does: "changes what is measured", detail: "What should be reached is not the same in two looks without a change, so nothing is concluded from it." });
        }
        // A change can show only in a later condition, as on a panel that is hidden until something is selected.
        if (!this.goal && !t.does) {
          await this.resolve(c.css, was);
          const meant = c.css.map((d) => this.named.get(d.selector) ?? d.selector);
          let seen = doing(this.part.part.target, meant, was, is);
          // Later on, what the page does by itself must not pass for the doing of the change.
          if (i > 0 && seen) {
            const own = is.applied.some((a) => a.before !== a.after) ? await this.again(label, at) : was;
            if (own && own !== was && doing(this.part.part.target, meant, was, own)) seen = undefined;
          }
          if (seen) t.does = `${unchanged ? `${unchanged}; ` : ""}at ${label}${i && /,/.test(label) ? "," : ""} ${seen}`;
          else if (i === 0) unchanged = `at ${label} ${this.part.part.target} ${was.boxes.has(this.part.part.target) ? "looks as before" : "is not visible"}`;
        }
        t.mends.push(...was.checks.filter((k) => k.verdict === "fail" && !is.checks.some((x) => x.id === k.id && x.verdict !== "pass")).map((k) => ({ ...k, at, label })));
        const found: Guard[] = [...is.checks.map((k) => ({ ...k, ...asToday(k, was.checks) })), ...stillThere(this.part, was, is)];
        const harms = around(this.part, was, is, c.css, this.goal && "design" in this.goal ? this.goal.design : undefined);
        // Something that was fine in a look with another change is not the doing of the page itself.
        const fresh = new Set([...found.filter((k) => k.verdict === "fail" && !k.today).map((k) => k.id), ...(harms?.length ? ["neighbours"] : [])]);
        const before = this.failed.get(label) ?? [];
        this.failed.set(label, [...before, fresh]);
        const own = [...fresh].some((id) => before.every((x) => x.has(id))) ? await this.again(label, at) : undefined;
        if (own) {
          const by = [...own.checks, ...stillThere(this.part, was, own)];
          for (const k of found) if (k.verdict === "fail" && !k.today && by.some((x) => x.id === k.id && x.verdict === "fail" && (kindOf(x.detail) === kindOf(k.detail) || (k.worse && noWorse(x.detail, k.detail.split(LESS)[0]))))) Object.assign(k, { verdict: "unknown", alone: true, detail: `${k.detail} The page does that without the change too, so nothing can be said about it.` });
        }
        t.guards.push(...[...found, neighbours(harms, was, own)].map((k) => ({ ...k, at, label })));
      }
      const at = { width: this.all[0].width };
      const label = nameOf(at);
      const extra = [...(await this.e.behaviours({ ...at, css: sent(this.part, c.css) })), ...(await this.e.locks(sent(this.part, c.css)))];
      // Whether it fails today as well only matters for one that fails.
      const today = extra.some((k) => k.verdict === "fail") ? [...(await this.e.behaviours(at)), ...(await this.e.locks([]))] : [];
      t.guards.push(...extra.map((k) => ({ id: k.id, verdict: k.verdict, detail: k.detail, at, label, ...asToday(k, today) })));
    } catch (err) {
      if (err instanceof NotTriedError) t.no = `${err.message}${this.part.key && /elements, not one/.test(err.message) ? " A part file's change is for one element. Give each its own entry, or name the page instead of the part." : ""}`;
      else if (err instanceof OutOfBudget) {
        t.short = err.message;
        if (!t.looks.size) t.no = err.message;
      }
      else throw err;
    }
    t.does ??= unchanged || undefined;
    t.inert = c.css.filter((_, k) => !changed[k]).map((d) => `${d.property}: ${d.value}`);
    // The list of guards comes from the part, never from what happened to come back.
    for (const id of requiredChecks(this.part)) if (!t.guards.some((g) => g.id === id || (id === LAYOUT && g.id.startsWith(`${LAYOUT}-`)))) t.guards.push({ id, verdict: "unknown", detail: `"${id}" was not looked at.` });
    if (t.short) t.guards.push({ id: "conditions", verdict: "unknown", detail: `Not all conditions were looked at. ${t.short}` });
    if (!t.took && !t.no && !t.short) t.guards.push({ id: "took-effect", verdict: "unknown", detail: `It did not take effect: nothing on the page changed. ${t.inert.length ? `The page already has ${t.inert.join("; ")}, or something else on it decides that value.` : "The values changed, but nothing that can be seen or measured did."}` });
    // One value of several that does nothing: the change is not the one that was meant.
    else if (t.inert.length && c.css.length > 1 && !t.no && !t.short) t.guards.push({ id: "took-effect", verdict: "unknown", detail: `${t.inert.join("; ")} changed nothing: the page has that value already, or something else on it decides it. Leave it out, or find what sets it.` });
    t.outcome = previewVerdict(t.reach?.closer ?? !this.goal, t.no ? ["unknown"] : t.guards.map((g) => g.verdict));
    return t;
  }

  /** Whether the starting point is the same when nothing is changed. */
  private async steady(was: Sight, r: Reach, label: string): Promise<boolean> {
    const own = await this.again(label, was.at);
    if (!own || !this.goal) return true;
    if ("want" in this.goal) {
      const { selector, what } = this.goal.want;
      const box = own.elements.find((k) => k.selector === selector)?.layout?.box ?? own.boxes.get(selector);
      return !box || Math.abs(valueOf(box, what) - r.before) <= 0.5;
    }
    const box = was.boxes.get(this.part.part.target);
    return !box || (regionChange(was.image, own.image, box) ?? 0) <= 0.002;
  }

  /** How far the page is from the goal, before and after. Only at the size the part opens. */
  private async reach(was: Sight, is: Sight, at: Conditions, css: readonly CssChange[]): Promise<Reach | undefined> {
    if (!this.goal) return undefined;
    if ("want" in this.goal) {
      const { selector, what, px } = this.goal.want;
      const [a, b] = [await this.box(was, selector, at), await this.box(is, selector, { ...at, css })];
      if (!a) throw new InputError(`The goal is about ${selector}, which cannot be seen on the page, or is there more than once.`);
      const [before, after] = [valueOf(a, what), b && valueOf(b, what)];
      const left = after === undefined ? Infinity : Math.abs(after - px);
      return { before, after, left, closer: left < Math.abs(before - px) - 0.5, met: left <= 1, metToday: Math.abs(before - px) <= 1 };
    }
    const { design } = this.goal;
    const [a, b] = [was, is].map((x) => x.boxes.get(this.part.part.target));
    if (!a) return undefined;
    // One area for both, so a part that shrinks or disappears cannot win by covering less.
    const area = b ? unionOf([a, b]) : a;
    const [before, after] = [was, is].map((x) => regionChange(design, x.image, area) ?? 1);
    return { before, after, left: b ? after : Infinity, closer: !!b && after < before - 0.001, met: !!b && after <= 0.002, metToday: before <= 0.002 };
  }

  private async box(x: Sight, sel: string, at: Conditions): Promise<Rect | undefined> {
    const known = x.elements.find((k) => k.selector === sel)?.layout?.box ?? x.boxes.get(sel);
    if (known) return known;
    let box: Rect | undefined;
    await this.e.open(at, async (p) => { box = (await boxOf(p, sel)).box; });
    return box;
  }
}

const print = (i: RawImage): string => sha256(i.data);
/**
 * The same picture to a person. Without a graphics card the browser draws round corners a hair differently
 * each time: a few dozen pixels by up to 5 of 255. That tells no two changes apart.
 */
export function alike(a: RawImage, b: RawImage): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  let left = Math.floor(a.width * a.height * 0.0002);
  for (let i = 0; i < a.data.length; i += 4) {
    const off = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    if (off > 8 || (off > 0 && left-- <= 0)) return false;
  }
  return true;
}
/** Anything at all that is not the same in two looks. */
const differ = (a: Sight, b: Sight, same = (x: RawImage, y: RawImage): boolean => print(x) === print(y)): boolean => !same(a.image, b.image) || a.elements.length !== b.elements.length || a.elements.some((x, k) => edgeError(boxIn(x), boxIn(b.elements[k])) > 0.05);
/** A sentence without its numbers: what kind of thing happened. */
const kindOf = (said: string): string => said.replace(/[\d.]+/g, "");

const LESS = " Without the change it is less: ";
/** Whether a failure is the one the page has today. What does not work today cannot break any more. */
function asToday(k: LockCheck, today: readonly LockCheck[]): Partial<Guard> {
  const was = k.verdict === "fail" ? today.find((x) => x.id === k.id && x.verdict === "fail") : undefined;
  if (!was) return {};
  // Another part of a lock that is off, or the same one further off, is new harm.
  const same = k.items ? k.items.every((n) => was.items?.some((t) => t.id === n.id && noWorse(t.detail, n.detail))) : /^"/.test(k.detail) || noWorse(was.detail, k.detail);
  return same ? { today: true } : { worse: true, detail: `${k.detail}${LESS}${was.detail}` };
}

/** `seen`: known from the pictures, not from sizes and places. */
interface Harm { selector: string; verdict: "fail" | "unknown"; does: string; detail: string; seen?: boolean }
const CONTROL = /^(a|button|input|select|textarea|img|svg|video|canvas|iframe)$/;
const has = (e: DomElement): boolean => !!e.text || CONTROL.test(e.tag);
const CLEAR = /, 0(\.0+)?\)$|^transparent$|^$/;
const drawn = (e: DomElement): boolean => has(e) || !CLEAR.test(e.style.backgroundColor);

/** Share of an element that the window and the boxes around it leave to see. What can be scrolled to counts as seen. */
function shown(e: DomElement, all: readonly DomElement[], width: number): number {
  const b = boxIn(e);
  let [l, t, r, d] = [Math.max(0, b.x), Math.max(0, b.y), Math.min(width, b.x + b.width), b.y + b.height];
  for (let p = all[e.parent], place = e.layout!.position; p && place !== "fixed"; p = all[p.parent]) {
    const { position, transformed, scrolls, clips } = p.layout!;
    if (place === "absolute" && position === "static" && !transformed) continue;
    place = position;
    if (scrolls) return 1;
    const c = boxIn(p);
    if (clips) [l, t, r, d] = [Math.max(l, c.x), Math.max(t, c.y), Math.min(r, c.x + c.width), Math.min(d, c.y + c.height)];
  }
  return (Math.max(0, r - l) * Math.max(0, d - t)) / (b.width * b.height);
}

/** Share of the pixels of a box that differ, wherever it is in each picture. Undefined: it is not in both. */
function lookChange(a: RawImage, b: RawImage, from: Rect, to: Rect): number | undefined {
  const [p, q] = [from, to].map((r) => ({ x: Math.round(r.x), y: Math.round(r.y) }));
  const [x, y] = [Math.max(0, -p.x, -q.x), Math.max(0, -p.y, -q.y)];
  const width = Math.min(Math.round(from.width), a.width - p.x, b.width - q.x) - x;
  const height = Math.min(Math.round(from.height), a.height - p.y, b.height - q.y) - y;
  if (width < 1 || height < 1) return undefined;
  const cut = (i: RawImage, o: { x: number; y: number }): RawImage => ({ width, height, data: Buffer.concat(Array.from({ length: height }, (_, k) => i.data.subarray(((o.y + y + k) * i.width + o.x + x) * 4, ((o.y + y + k) * i.width + o.x + x + width) * 4))) });
  return regionChange(cut(a, p), cut(b, q), { x: 0, y: 0, width, height });
}

const shared = (a: Rect, b: Rect): number => {
  const [w, h] = [Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)];
  return w > 2 && h > 2 ? w * h : 0;
};

/**
 * What a change does to everything around the part that no "keep" names. To move along, or to get another
 * size, is what neighbours do. Harm is to be hidden, pushed out, run into, cut off or painted over.
 * Undefined: the part is not among the elements that were read, so what lies around it is not known.
 */
export function around(part: LoadedPart, was: Sight, is: Sight, css: readonly CssChange[], design?: RawImage): Harm[] | undefined {
  const { target, keep } = part.part;
  const all = was.elements;
  const box = was.boxes.get(target);
  const self = all.find((e) => e.selector === target) ?? all.find((e) => box && edgeError(boxIn(e), box) <= 0.5);
  if (!self) return /^(html|body)$/.test(target) ? [] : undefined;
  const now = new Map(is.elements.map((e) => [e.selector, e]));
  const then = new Map(all.map((e) => [e.selector, e]));
  const holders = pathOf(all, self);
  const under = (e: DomElement, list: readonly DomElement[]) => new Set([e, ...pathOf(list, e)].map((x) => x.selector));
  const paths = new Map([...is.elements.map((e) => [e.selector, under(e, is.elements)] as const), ...all.map((e) => [e.selector, under(e, all)] as const)]);
  const stuck = (e: DomElement, list: readonly DomElement[]) => [e, ...pathOf(list, e)].some((x) => /fixed|sticky/.test(x.layout!.position));
  const solid = (e: DomElement) => drawn(e) && e.layout!.display !== "inline";
  const moved = (e: DomElement) => { const old = then.get(e.selector); return !old || edgeError(boxIn(old), boxIn(e)) > 1; };
  const others = is.elements.filter(solid);
  const movers = others.filter(moved);
  // A selector of the caller that is not the one of the snapshot: which elements it means is not known here.
  const loose = css.some((c) => c.selector !== target && !then.has(c.selector));
  const over = (e: DomElement) => (e.layout!.scrolls || e.layout!.ellipsis ? 0 : e.layout!.clips ? Math.max(e.layout!.overflowX, e.layout!.overflowY) : e.isLeaf && e.text ? e.layout!.overflowX : 0);
  const out: Harm[] = [];
  for (const e of all) {
    const path = paths.get(e.selector)!;
    if (path.has(self.selector) || holders.includes(e) || !drawn(e) || keep.some((k) => path.has(k)) || out.some((h) => path.has(h.selector))) continue;
    const put = (verdict: Harm["verdict"], does: string, detail: string, seen?: boolean) => void out.push({ selector: e.selector, verdict, does, detail, ...(seen ? { seen } : {}) });
    const before = shown(e, all, was.at.width);
    if (before < 0.02) continue;
    const to = now.get(e.selector);
    if (!to) { put("fail", `hides ${e.selector}`, `${e.selector} can no longer be seen.`); continue; }
    const after = shown(to, is.elements, was.at.width);
    if (after < before - 0.02) { put("fail", `pushes ${e.selector} ${after < 0.02 ? "" : "partly "}out of sight`, `Only ${Math.round(after * 100)}% of ${e.selector} can be seen; without the change it is ${Math.round(before * 100)}%.`); continue; }
    if (over(to) > Math.max(1, over(e) + 1)) { put("fail", `cuts off what is in ${e.selector}`, `What is in ${e.selector} needs ${round2(over(to))} px more than it has.`); continue; }
    const [a, b] = [boxIn(e), boxIn(to)];
    const same = Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
    const look = same ? lookChange(was.image, is.image, a, b) : 1;
    if (solid(e)) {
      const hit = (moved(to) ? others : movers).find((o) => {
        if (paths.get(o.selector)!.has(e.selector) || path.has(o.selector)) return false;
        // What passes under a bar that is fixed to the window can be scrolled clear of it.
        const [f, g] = [stuck(to, is.elements), stuck(o, is.elements)];
        if (f !== g && !moved(f ? to : o)) return false;
        const old = then.get(o.selector);
        return shared(b, boxIn(o)) / (b.width * b.height) > (old ? shared(a, boxIn(old)) / (a.width * a.height) : 0) + 0.02;
      });
      // A plain area that things already lie on is a background.
      const ground = hit && !has(e) && all.some((o) => solid(o) && !paths.get(o.selector)!.has(e.selector) && !path.has(o.selector) && shared(a, boxIn(o)));
      if (hit && !ground && (look ?? 1) > 0.02) {
        const who = paths.get(hit.selector)!.has(self.selector) ? target : hit.selector;
        if (look === undefined) put("unknown", `may run into ${e.selector}`, `${who} and ${e.selector} now lie over each other below the window, where it cannot be seen which one is on top.`);
        else put("fail", `${who === target ? "runs" : `makes ${who} run`} into ${e.selector}`, `${who} and ${e.selector} now lie over each other${same ? `, and ${share(look)} of ${e.selector} looks different` : ""}.`, true);
        continue;
      }
    }
    if (moved(to) || !look) continue;
    const off = design && [was, is].map((x) => regionChange(design, x.image, a) ?? 0);
    if (off && off[1] > off[0] + 0.005) put("fail", `makes ${e.selector} less like the design`, `${share(off[1])} of ${e.selector} differs from the design; without the change it is ${share(off[0])}.`, true);
    // A shadow may fall on a neighbour, and what the change itself names is meant.
    else if (!off && look > 0.25 && !loose && !css.some((c) => path.has(c.selector))) put("unknown", `changes how ${e.selector} looks`, `${share(look)} of ${e.selector} looks different, and the change does not name it.`, true);
  }
  // Words and controls that end up side by side with no room between them. Nothing is hidden by it, and
  // they still read as one. Also inside the part, which the layout check only asks about what lies over what.
  const read = is.elements.filter((e) => (e.text || CONTROL.test(e.tag)) && (e.layout!.display !== "inline" || REPLACED.test(e.tag)) && then.has(e.selector) && shown(e, is.elements, was.at.width) >= 0.02);
  const inks = new Map<DomElement, Ink | undefined>();
  const inkIn = (e: DomElement, x: Sight) => inks.get(e) ?? inks.set(e, inkOf(e, x.image)).get(e);
  // Boxes first: they are cheap, and what is seen of an element lies inside its box.
  const meet = (a: DomElement, b: DomElement, x: Sight) => {
    if (!beside({ ...boxIn(a), room: room(a) }, { ...boxIn(b), room: room(b) })) return false;
    const [p, q] = [inkIn(a, x), inkIn(b, x)];
    return !!p && !!q && beside(p, q);
  };
  const told = (e: DomElement) => out.some((h) => paths.get(e.selector)!.has(h.selector));
  const kept = (e: DomElement) => keep.some((k) => paths.get(e.selector)!.has(k));
  // What looks as the design has it is meant to be so.
  const drawnSo = (e: DomElement) => !!design && (regionChange(design, is.image, boxIn(e)) ?? 1) <= 0.002;
  for (const e of read.filter(moved)) {
    for (const o of read) {
      if (o === e || told(e) || told(o) || (kept(e) && kept(o)) || paths.get(e.selector)!.has(o.selector) || paths.get(o.selector)!.has(e.selector)) continue;
      if (!meet(e, o, is) || meet(then.get(e.selector)!, then.get(o.selector)!, was)) continue;
      if (stuck(e, is.elements) !== stuck(o, is.elements) || (drawnSo(e) && drawnSo(o))) continue;
      out.push({ selector: e.selector, verdict: "unknown", does: `leaves no room between ${o.selector} and ${e.selector}`, detail: `${o.selector} and ${e.selector} now touch side by side, and did not before. Whether that is meant cannot be told from the page.` });
    }
  }
  return out.sort((a, b) => Number(a.verdict === "unknown") - Number(b.verdict === "unknown"));
}

const REPLACED = /^(img|svg|video|canvas|iframe|input|button|select|textarea)$/;
/** What is seen of an element, and the room it needs beside it so as not to read as one with its neighbour. */
type Ink = Rect & { room: number };
/** A fifth of the letters is less than the space between two words. */
const room = (e: DomElement): number => Math.max(1, (parseFloat(e.style.fontSize) || 0) / 5);
/**
 * What is seen of an element from side to side: all of its box when it has a ground or a side line of its
 * own, else the columns of the picture that something is drawn in. A box is often much wider than its words.
 * Undefined: nothing of it is drawn.
 */
function inkOf(e: DomElement, image: RawImage): Ink | undefined {
  const b = boxIn(e);
  const { border, padding } = e.layout!;
  if (REPLACED.test(e.tag) || border[1] > 0 || border[3] > 0 || !CLEAR.test(e.style.backgroundColor)) return { ...b, room: 1 };
  const [top, right, bottom, left] = padding;
  const c = { x: b.x + left, y: b.y + top, width: b.width - left - right, height: b.height - top - bottom, room: room(e) };
  const [x0, x1, y0, y1] = [c.x, c.x + c.width, c.y, c.y + c.height].map(Math.round);
  // Outside the picture there is nothing to read, so the box has to do.
  if (x0 < 0 || y0 < 0 || x1 > image.width || y1 > image.height || x1 <= x0 || y1 <= y0) return c;
  const at = (x: number, y: number): number => image.data.readUInt32LE((y * image.width + x) * 4);
  const blank = (x: number, ground: number): boolean => { for (let y = y0; y < y1; y++) if (at(x, y) !== ground) return false; return true; };
  let [from, to] = [x0, x1];
  while (from < to && blank(from, at(x0, y0))) from++;
  while (to > from && blank(to - 1, at(x1 - 1, y0))) to--;
  return to > from ? { ...c, x: from, width: to - from } : undefined;
}
/** On one line, with too little between them. */
const beside = (a: Ink, b: Ink): boolean => Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 2 && Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width) < Math.max(a.room, b.room);

/** One answer about everything around the part. What the page does without the change as well is not held against it. */
export function neighbours(harms: readonly Harm[] | undefined, was: Sight, own?: Sight): Guard {
  const id = "neighbours";
  if (!harms) return { id, verdict: "unknown", detail: "The part is not among the elements that were read, so what lies around it was not compared." };
  const alone = (h: Harm): boolean => {
    const [a, b] = [was, own!].map((x) => x.elements.find((e) => e.selector === h.selector));
    return !b || edgeError(boxIn(a!), boxIn(b)) > 1 || (!!h.seen && (regionChange(was.image, own!.image, boxIn(a!)) ?? 0) > 0.005);
  };
  const real = own ? harms.filter((h) => !alone(h)) : harms;
  const [h] = real.length ? real : harms;
  if (!h) return was.truncated ? { id, verdict: "unknown", detail: "Not every element was read, so harm to something around the part can be missed." } : { id, verdict: "pass", detail: "Nothing around the part is hidden, pushed out, run into or cut off." };
  const more = (real.length || harms.length) - 1;
  if (!real.length) return { id, verdict: "unknown", alone: true, does: h.does, selector: h.selector, detail: `${h.detail} But ${h.selector} changes without the change too, so nothing can be said about it.` };
  return { id, verdict: h.verdict, does: h.does, selector: h.selector, detail: `${h.detail}${more ? ` ${count(more, "other")} around the part as well.` : ""}` };
}

/** What a change does to the part, or else to an element it names, in measured values. Undefined: neither shows any of it. */
function doing(target: string, named: readonly string[], was: Sight, is: Sight): string | undefined {
  const boxOfIt = (x: Sight, selector: string): Rect | undefined => {
    const e = x.elements.find((o) => o.selector === selector);
    return selector === target ? x.boxes.get(selector) : e && boxIn(e);
  };
  const found = [...new Set([target, ...named])].map((selector) => ({ selector, a: boxOfIt(was, selector), b: boxOfIt(is, selector) }));
  // A size or a place says more than pixels, so every element is asked for that first.
  for (const { selector, a, b } of found) {
    // Shown in neither: a later condition may show it, so nothing is said yet.
    if (!a || !b) {
      if (a || b) return b ? `${selector} appears` : `${selector} is not visible`;
      continue;
    }
    const did = (["width", "height", "left", "top"] as const).filter((w) => Math.abs(valueOf(a, w) - valueOf(b, w)) > 0.5).map((w) => `${round2(valueOf(a, w))} to ${round2(valueOf(b, w))} px ${SIZE[w]}`);
    if (did.length) return `${selector} goes from ${list(did.slice(0, 2))}`;
  }
  for (const { selector, a, b } of found) {
    const look = a && b ? (regionChange(was.image, is.image, a) ?? 0) : 0;
    if (look) return `${selector} keeps its size and place, and ${share(look)} of its pixels change`;
  }
  return undefined;
}

interface Summary { s: Spec; part: LoadedPart; goal?: Goal; all: Conditions[]; tried: Tried[]; skipped: string[]; budget: Budget; short: boolean; recipe?: Recipe; bench: Bench; many: ReadonlyMap<string, number>; pages: number }

async function report(ctx: CheckContext, r: Summary): Promise<FrontResult> {
  const { part, goal, all, tried } = r;
  const rank: Record<Outcome, number> = { "preview-supported": 0, reject: 1, incomplete: 2, "no-benefit": 3 };
  const news = (t: Tried): Guard[] => t.guards.filter((g) => g.verdict === "fail" && !g.today);
  // How far from the goal it ends. Within a pixel counts as reached, and then fewer values go first.
  const miss = (t: Tried): number => (!t.reach || t.reach.met ? 0 : Math.min(t.reach.left, 1e9));
  const order = [...tried].sort((a, b) => rank[a.outcome] - rank[b.outcome] || Number(news(a).length > 0) - Number(news(b).length > 0) || miss(a) - miss(b) || a.css.length - b.css.length);
  const holds = order.filter((t) => t.outcome === "preview-supported");
  const said = order.map((t, i) => sentence(t, r, i > 0 && !!t.reach?.met && !!order[0].reach?.met));
  const alike = tiesOf(holds, all);
  const checks: Check[] = [];
  const where: Record<string, unknown> = {};
  // Without a part file nothing else remembers how high the window was.
  const size = part.key ? {} : { height: part.part.viewport.height };
  for (const t of order) {
    if (t.reach) checks.push({ id: `${t.name}/goal`, verdict: t.reach.met && t.took ? "pass" : "fail", detail: `${t.name}: ${measured(t, goal!, part)}` });
    if (t.no) { checks.push({ id: `${t.name}/tried`, verdict: "unknown", detail: `${t.name} could not be tried: ${t.no}` }); continue; }
    for (const id of [...new Set(t.guards.map((g) => g.id))]) {
      const of = t.guards.filter((g) => g.id === id);
      // Where the layout breaks, a finding of its own says so. Then it does not hold elsewhere either.
      if (id === LAYOUT && t.guards.some((g) => g.verdict === "fail" && g.id.startsWith(`${LAYOUT}-`)) && of.every((g) => g.verdict === "pass")) continue;
      const once = id.startsWith("lock-") || part.part.checks.some((c) => c.id === id);
      checks.push(overall(t, id, of, once ? 1 : all.length));
      const worst = of.find((g) => g.verdict === "fail" && !g.today) ?? of.find((g) => g.verdict === "fail");
      if (worst?.at) where[`${t.name}/${id}`] = { ...size, ...worst.at, css: t.css, check: id, ...(worst.selector ? { selector: worst.selector } : {}) };
    }
  }
  // They have no check to ask again. A later "why" still has to look at the page with the change.
  for (const t of order) for (const id of ["goal", "took-effect"]) if (checks.some((c) => c.id === `${t.name}/${id}` && c.verdict !== "pass")) where[`${t.name}/${id}`] = { ...size, ...all[0], css: t.css };
  const first = r.recipe?.requiredChecks ?? [];
  if (first.length) checks.sort((a, b) => Number(first.includes(b.id.split("/")[1])) - Number(first.includes(a.id.split("/")[1])));

  const best = holds[0];
  const reached = best && (!goal || best.reach?.met);
  const metToday = tried.some((t) => t.reach?.metToday);
  const verdict: Verdict = reached ? "pass" : tried.some((t) => t.outcome === "incomplete") ? "unknown" : "fail";
  let headline = `${metToday ? "The page is already as wanted, so no change is needed. " : ""}${said[0]}`;
  // The trial sets a value that beats every rule. What is copied into the page is an ordinary one.
  const lost = best?.loses.filter((x) => x.at.length) ?? [];
  const nowhere = lost.filter((x) => !x.wins && !x.own);
  const inside = lost.filter((x) => !x.wins && x.own);
  const some = lost.find((x) => x.wins);
  const weak = [
    ...(nowhere.length ? [`Written as shown, ${list(nowhere.map((x) => x.css))} would change nothing: a stronger rule or an inline style on the page wins. Change the value there.`] : []),
    ...(inside.length ? [`Written as shown, ${list(inside.map((x) => x.css))} would change nothing: another line of the same change wins there.`] : []),
    ...(some ? [`Written as shown, ${some.css} would change nothing at ${some.at[0]}${some.at.length > 1 ? ` and ${some.at.length - 1} more` : ""}: ${some.own ? "another line of the same change" : "a stronger rule"} wins there.`] : []),
  ].join(" ");
  if (weak) headline += ` ${weak}`;
  // Only of a change that was tried: one that could not be was set on nothing.
  const set = new Set(tried.flatMap((t) => (t.no ? [] : t.css.map((d) => d.selector))));
  const several = [...r.many].filter(([sel]) => set.has(sel));
  const spread = several.length ? `Set on every element it names: ${list(several.slice(0, 4).map(([sel, n]) => `${sel.length > 60 ? `${sel.slice(0, 59)}…` : sel} (${n} elements)`))}${several.length > 4 ? ` and ${several.length - 4} more` : ""}.` : "";
  if (spread) headline += ` ${spread}`;
  for (const line of [...alike, ...said.slice(1)]) if (headline.length + line.length < 390) headline += ` ${line}`;
  const films = await filmsOf(ctx, { ...r, tried: order });
  const fails = order.find((t) => news(t).length) ?? order.find((t) => t.guards.some((g) => g.verdict === "fail"));
  const show = [...(best ? [`CSS of ${best.name}, to copy: ${cssText(best.css)}`] : []), ...(weak ? [weak] : []), "Only tried in a throwaway page. Your files are as they were."];
  // What is new comes before what fails today, and the layout says the least.
  const cost = (g: Guard) => (g.today ? 2 : 0) + (g.id.startsWith(LAYOUT) ? 1 : 0);
  const broken = fails?.guards.filter((g) => g.verdict === "fail" && where[`${fails.name}/${g.id}`]).sort((a, b) => cost(a) - cost(b))[0];
  const again = (more: Record<string, unknown>) => ({ ...Object.fromEntries(Object.entries(r.s).filter(([k, v]) => k !== "version" && v !== undefined)), ...more });
  return {
    verdict, checks, where, part, films, headline,
    lead: [...[...said, ...alike].filter((l) => !headline.includes(l)), ...(goal && best ? mended(best, part) : []), ...tells(order, all), ...show],
    details: {
      ...(goal && "want" in goal ? { goal: goal.want } : {}),
      changes: order.map((t) => ({ name: t.name, result: t.outcome === "preview-supported" ? "holds" : t.outcome === "reject" ? (news(t).length ? "breaks something" : "fails where the page fails today") : t.outcome === "incomplete" ? "not known" : "does not help", ...(t.reach?.after !== undefined ? { reaches: round2(t.reach.after) } : {}), holdsIn: `${held(t, all)} of ${all.length}` })),
      show,
    },
    full: { pages: r.pages, conditions: all.map(nameOf), changes: order.map(({ looks: _, ...t }) => ({ ...t, guards: t.guards.map(({ at: _at, label, ...g }) => ({ ...g, ...(label ? { at: label } : {}) })) })) },
    evidence: films.flatMap((f) => f.frames.map((x) => x.evidence)),
    notes: [...r.bench.notes],
    tested: tried.some((t) => t.looks.size < all.length) ? order.map((t) => `${t.name} under ${t.looks.size} of ${all.length} conditions`).join("; ") : `${count(tried.length, "change")}, each under ${count(all.length, "condition")}: ${all.map(nameOf).join("; ")}`,
    skipped: r.skipped,
    next: [
      ...(r.short && r.budget !== "deep" ? [action("Look at all of it", "preview", again({ budget: r.budget === "quick" ? "standard" : "deep" }))] : []),
      ...(broken ? [action(`See why with ${fails!.name}`, "why", { finding: `${fails!.name}/${broken.id}` })] : []),
      ...(alike.length && part.key && part.part.play?.text && !all.some((c) => c.scenario === "long-label") ? [action("Look for a difference with long names", "preview", { part: part.key, changes: holds.map((t) => t.name), scenarios: ["long-label"] })] : []),
    ],
  };
}

const held = (t: Tried, all: readonly Conditions[]): number => (t.no ? 0 : all.filter((c) => { const of = t.guards.filter((g) => g.label === nameOf(c)); return of.length > 0 && of.every((g) => g.verdict === "pass"); }).length);

/** One check for a guard: the first condition where it failed, and the others by name. */
function overall(t: Tried, id: string, of: readonly Guard[], conditions: number): Check {
  const name = `${t.name}/${id}`;
  const verdict = combineRequired(of.map((g) => g.verdict));
  if (verdict === "pass" && of.length < conditions) return { id: name, verdict: "unknown", detail: `${t.name}: ${id} holds in ${of.length} of ${conditions} conditions. The others could not be looked at.` };
  if (verdict === "pass") return { id: name, verdict, detail: of.length > 1 ? `${t.name}: ${id} holds in ${of.length} of ${conditions} conditions.` : `${t.name}: ${of[0].detail}` };
  const bad = of.filter((g) => g.verdict === verdict);
  const fresh = bad.filter((g) => !g.today);
  const one = fresh[0] ?? bad[0];
  const rest = (fresh.length ? fresh : bad).slice(1).flatMap((g) => g.label ?? []);
  return { id: name, verdict, detail: `${t.name}${one.label ? ` at ${one.label}` : ""}: ${one.detail}${rest.length ? ` The same at ${rest.join("; ")}.` : ""}${one.today ? " It is already so today, without the change." : ""}` };
}

/** What the goal measured, with the value of today. */
function measured(t: Tried, goal: Goal, part: LoadedPart): string {
  const r = t.reach!;
  if ("design" in goal) return `${share(r.after!)} of the pixels around ${part.part.target} differ from the design; today it is ${share(r.before)}.${r.left === Infinity ? " But the part itself is gone." : ""}`;
  const { selector, what, px } = goal.want;
  if (r.after === undefined) return `${selector} cannot be seen any more.`;
  return `${selector} is ${round2(r.after)} px ${SIZE[what]}; ${px} is wanted, and today it is ${round2(r.before)}.`;
}

const HARM = ["conditions", "see", "behaviour", "lock", "still", "around", "layout"] as const;
/** The worst thing that breaks, as "hides #search at 800 px". */
/** The layout findings, in words. The rest cut something off. */
const BREAKS: [kind: string, says: (target: string, detail: string) => string][] = [
  ["page-overflow", () => "makes the page wider than the window"], ["out-of-reach", () => "puts something where the page cannot be scrolled"],
  ["out-of-sight", (t, detail) => (/^Only /.test(detail) ? `cuts off ${t}` : `puts ${t} out of sight`)], ["covered", (t) => `puts ${t} under something else`], ["squashed", () => "stretches a picture out of shape"], ["over", () => "lays things over each other"], ["spills", () => "makes text run out of its box"],
];
function harm(g: Guard, part: LoadedPart): { rank: number; text: string } {
  const { play, target, keep, checks } = part.part;
  const at = `${g.label ? ` at ${g.label}` : ""}${g.worse ? ", more than today" : ""}`;
  const see = play?.see?.[g.id];
  const say = (kind: (typeof HARM)[number], text: string) => ({ rank: HARM.indexOf(kind), text: `${text}${at}` });
  if (g.does) return say("around", g.does);
  if (see) return say("see", `${/^Only /.test(g.detail) ? "cuts off" : /covered/.test(g.detail) ? "covers" : "hides"} ${see}`);
  if (checks.some((c) => c.id === g.id)) return say("behaviour", `stops "${g.id}" from working`);
  if (g.id.startsWith("lock-")) return say("lock", `breaks the approved lock "${g.id.slice(5)}"`);
  const near = keep.find((k) => stillId(k, keep) === g.id);
  if (near) return say("still", `changes ${near}`);
  if (g.id === LAYOUT) return { rank: 0, text: `makes ${target} disappear${at}` };
  if (g.id.startsWith(LAYOUT)) return say("layout", BREAKS.find(([k]) => g.id.startsWith(`${LAYOUT}-${k}`))?.[1](target, g.detail) ?? "cuts content off");
  return say("conditions", "blocks a state of the page");
}

const worst = (l: readonly Guard[], part: LoadedPart): string => l.map((g) => harm(g, part)).sort((a, b) => a.rank - b.rank)[0].text;
export const mended = (t: { name: string; mends: readonly Guard[] }, part: LoadedPart): string[] => (t.mends.length ? [`Without ${t.name}, today's page has a fault that ${t.name} mends: it ${worst(t.mends, part)}.`] : []);

function sentence(t: Tried, r: Summary, also: boolean): string {
  if (t.no) return `${t.name} could not be tried: ${t.no}`;
  if (!t.took && !t.short) return `${t.name} did not take effect: nothing on the page changed.`;
  const { goal, part, all } = r;
  const reach = t.reach;
  const name = goal ? t.name : `${t.name}:`;
  const does = !goal || !reach ? (t.does ?? "the part was not seen")
    : reach.met ? (also ? "also reaches it" : "want" in goal ? `reaches ${goal.want.px} px` : "looks like the design")
    : reach.closer ? ("want" in goal ? `comes closer to ${goal.want.px} px: ${round2(reach.after!)}, today ${round2(reach.before)}` : `comes closer to the design: ${share(reach.after!)} differs, today ${share(reach.before)}`)
    : reach.left === Infinity ? "makes what it should improve disappear"
    : "want" in goal ? `does not help: ${goal.want.selector} is ${round2(reach.after!)} px ${SIZE[goal.want.what]}, ${goal.want.px} is wanted, and today it is ${round2(reach.before)}` : "does not come closer to the design";
  const fails = t.guards.filter((g) => g.verdict === "fail");
  const fresh = fails.filter((g) => !g.today);
  const more = new Set(fresh.map((g) => g.id)).size - 1;
  if (fresh.length) return `${name} ${does}, and ${worst(fresh, part)}${more > 0 ? ` (and ${more} more)` : ""}.`;
  if (t.outcome === "incomplete" && t.inert.length && t.took && !t.short) return `${name} ${does}, but ${t.inert.join(" and ")} in it did not take effect.`;
  const open = t.guards.find((g) => g.verdict === "unknown" && (g.alone || g.does));
  if (t.outcome === "incomplete" && open && !t.short) return `${name} ${does}, but ${open.alone ? `the page ${harm(open, part).text} by itself` : `it also ${harm(open, part).text}`}, so it is not known whether it holds.`;
  if (t.outcome === "incomplete") return `${name} ${does}, but not everything could be looked at, so it is not known whether it holds.`;
  // "Holds" after a change that brought nothing would read as if the value held, or as if that were fine.
  const useless = !!goal && !!reach && !reach.closer && !reach.met;
  if (fails.length && useless) return `${name} ${does}. It still ${worst(fails, part)}, as the page does today.`;
  if (fails.length) return `${name} ${does}${goal ? " and" : ". It"} holds in ${held(t, all)} of ${all.length} conditions. It still ${worst(fails, part)}, as the page does today.`;
  return `${name} ${does}${useless ? ". Nothing else broke in the" : goal ? " and holds in all" : ", and nothing broke in the"} ${count(all.length, "condition")} that ${all.length === 1 ? "was" : "were"} looked at.${goal ? "" : mended(t, part).map((l) => ` ${l}`).join("")}`;
}

/** Changes that hold and look the same everywhere. Which one is nicer is not for this check to say. */
function tiesOf(holds: readonly Tried[], all: readonly Conditions[]): string[] {
  if (holds.length < 2) return [];
  const same = holds.filter((t) => t !== holds[0] && all.every((c) => t.looks.get(nameOf(c)) === holds[0].looks.get(nameOf(c))));
  if (!same.length) return [];
  const fewer = same.every((t) => t.css.length > holds[0].css.length);
  return [`${list([holds[0], ...same].map((t) => t.name))} look the same under every condition that was tried, so nothing here tells them apart.${fewer ? ` ${holds[0].name} is listed first because it sets fewer values.` : ""}`];
}

/** Which conditions tell changes apart that look the same when the part opens. */
function tells(tried: readonly Tried[], all: readonly Conditions[]): string[] {
  const at = nameOf(all[0]);
  const twins = tried.filter((t) => t.took && t.looks.get(at) && tried.some((x) => x !== t && x.looks.get(at) === t.looks.get(at)));
  const apart = all.slice(1).find((c) => new Set(twins.map((t) => t.looks.get(nameOf(c)))).size > 1);
  return twins.length > 1 && apart && new Set(twins.map((t) => t.looks.get(at))).size === 1 ? [`At ${at} ${list(twins.map((t) => t.name))} look the same. ${nameOf(apart)} tells them apart.`] : [];
}

/** One film for the part as it opens, one for where something new breaks, one for where it fails today. */
async function filmsOf(ctx: CheckContext, r: Summary): Promise<Film[]> {
  const fails = r.tried.flatMap((t) => t.guards.flatMap((g) => (g.verdict === "fail" && g.label ? [{ name: t.name, label: g.label, today: !!g.today }] : [])));
  const [fresh, today] = [fails.find((g) => !g.today), fails.find((g) => g.today)];
  const films: Film[] = [];
  // Each film starts with what it is there to show.
  for (const [label, show] of new Map([[nameOf(r.all[0]), r.tried[0].name], ...[today, fresh].flatMap((f) => (f && f.label !== nameOf(r.all[0]) ? [[f.label, f.name] as const] : []))])) {
    const taken = r.bench.pictures.get(label);
    const names = ["", ...r.tried.map((t) => t.name)].filter((n) => taken?.has(n));
    const frames = [];
    for (const n of names) frames.push({ label: n || "As it is now", evidence: await saveEvidence(ctx.outDir, `preview-${slug(label)}-${n || "now"}`, taken!.get(n)!) });
    if (frames.length) films.push({ title: `At ${label}`, frames, start: Math.max(0, names.indexOf(show)) });
  }
  return films;
}
