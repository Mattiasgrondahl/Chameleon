// "stress": what breaks a part when the window, its state and its content change, and which of those
// changes are really needed for it.
//
// Every single change is tried alone first, then mixes. A new failure is looked at again on a fresh page,
// and then every smaller mix is looked at as well. Nothing is assumed from a bigger or smaller mix: a part
// can be broken at 700 px and fine at both 390 and 900.
import { InputError, PageLeftError } from "../capture.js";
import { saveEvidence, sideBySide } from "../checks/evidence.js";
import { StepError, type CheckContext } from "../checks/page.js";
import { combineRequired, unionOf, type Check, type Verdict } from "../checks/verdict.js";
import { widthsOnly } from "../front/auto.js";
import { LAYOUT, requiredChecks, slug, stillId } from "../front/checks-of.js";
import type { Budget } from "../front/gate.js";
import { loadPart, partNames, type LoadedPart } from "../front/part.js";
import { SCENARIO_NAMES, unsupported, type Scenario } from "../front/play.js";
import { loadRecipe } from "../front/recipe.js";
import { action, ask, type FrontResult } from "../front/result.js";
import type { SpecOf } from "../front/specs.js";
import { Experiment, labelOf, NotSupported, OutOfBudget, type Conditions, type Sight } from "./experiment.js";

/** One change to the normal look. The window, the state and the content are three separate things. */
interface Factor {
  kind: "width" | "state" | "content";
  at: Partial<Conditions>;
  say: string;
  /** Place in its own list. The first ones are the most likely to break something. */
  rank: number;
}
/** At most one factor of each kind, in that order. None at all: the normal look. */
type Mix = readonly Factor[];

const WITH: Record<Scenario, string> = {
  normal: "with the normal content", "long-label": "with long names", "unbroken-label": "with long names without a space", localized: "with longer words and accents, as in a translation", rtl: "with text from right to left",
  "empty-list": "with an empty list", "one-item": "with one item in the list", "many-items": "with many items in the list", "missing-images": "with pictures missing", loading: "while it loads", "large-text": "with larger text",
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A sentence of a check, to go on with after "At 390 px, ". Selectors keep their case. */
const goOn = (s: string) => s.replace(/^(Only|Content|The|Nothing)\b/, (w) => w.toLowerCase());
const and = (list: readonly string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
const widthOf = (m: Mix) => m.find((f) => f.kind === "width");
const keyOf = (m: Mix) => m.map((f) => f.say).join("|");
const within = (small: Mix, big: Mix) => small.every((f) => big.includes(f));
/** Every smaller mix with something in it, the smallest first. */
const smaller = (m: Mix): Mix[] => Array.from({ length: Math.max(0, 2 ** m.length - 2) }, (_, i) => m.filter((_, j) => (i + 1) & (1 << j))).sort((a, b) => a.length - b.length);

export async function chaos(ctx: CheckContext, s: SpecOf<"chaos">): Promise<FrontResult> {
  if (s.part && s.recipe) throw new InputError("Name a part or a recipe, not both: the recipe already names its part.");
  if (s.part || s.recipe) {
    if (s.url || s.selector) throw new InputError(`Name a part or ${s.url ? "a page" : "a selector"}, not both: the part file already says where the part is.`);
    const saved = s.recipe ? await loadRecipe(ctx, s.recipe) : undefined;
    if (saved && saved.recipe.task !== "chaos") throw new InputError(`The recipe "${s.recipe}" is not a stress test. Run it with: design-inspector check --recipe ${s.recipe}`);
    const r = saved?.recipe;
    const some = <T>(l: readonly T[] | undefined) => (l?.length ? l : undefined);
    return stress(ctx, saved?.part ?? (await loadPart(ctx, s.part!)), s, {
      sizes: s.widths?.map((width) => ({ width })) ?? some(r?.viewports), states: s.states ?? some(r?.states), scenarios: s.scenarios ?? some(r?.scenarios), budget: s.budget ?? r?.budget ?? "standard", first: r?.requiredChecks ?? [],
    });
  }
  if (!s.url) return ask("target", "Which part should be put under stress? Name one that is described in design-checks, or a page.", [...(await partNames(ctx.baseDir)).slice(0, 3).map((p) => action(`Try "${p}"`, "chaos", { part: p })), action("Look at a page at many widths", "chaos", { url: "<page>" })]);
  // Without a part file nobody has said what may be clicked or swapped.
  if (s.states?.length || s.scenarios?.some((x) => x !== "normal")) return ask("input", "States and test content need a part file: it says what may be clicked, and which elements hold the content. A page alone can be tried at many widths.", [action("Try only the widths", "chaos", { url: s.url, ...(s.selector ? { selector: s.selector } : {}) })]);
  return widthsOnly(ctx, { url: s.url, selector: s.selector, budget: s.budget, widths: s.widths });
}

interface Asked { sizes?: readonly { width: number; height?: number }[]; states?: readonly string[]; scenarios?: readonly Scenario[]; budget: Budget; first: readonly string[] }

/** One look at a mix. Behaviours are run on pages of their own, so they are a look of their own. `names`: the selectors of what was on the page. */
interface Look { mix: Mix; acts: boolean; checks: Check[]; sight?: Sight; names: ReadonlySet<string> }
/** A failure that no smaller mix has. */
interface Finding {
  id: string;
  mix: Mix;
  acts: boolean;
  detail: string;
  /** Whether it came back on a fresh page. "once": there was no room left to look again. */
  repeat: "yes" | "no" | "once";
  fine: Mix[];
  /** Smaller mixes nothing is known about. */
  open: Mix[];
}
interface Planned { mix: Mix; acts: boolean }

/** What this look says about one check. Undefined: nothing. */
function verdictOf(l: Look, id: string): Verdict | undefined {
  const own = l.checks.find((c) => c.id === id);
  if (own) return own.verdict;
  if (!id.startsWith(`${LAYOUT}-`)) return undefined;
  // Problems of the layout are only listed when they are there, and at most eight of them.
  return l.checks.some((c) => c.id === LAYOUT && c.verdict !== "pass") || l.checks.filter((c) => c.id.startsWith(`${LAYOUT}-`)).length >= 8 ? undefined : "pass";
}

/** The kinds of layout problems that name an element (layout.ts). */
const KINDS = ["cut-off", "spills", "page-overflow", "out-of-reach", "over"];
/** Which element a layout problem of this look is about, and what is wrong with it. */
function aboutOf(l: Look, id: string): { kind: string; name: string } | undefined {
  for (const kind of KINDS) if (id.startsWith(`${LAYOUT}-${kind}-`)) for (const name of l.names) if (id === `${LAYOUT}-${slug(`${kind}|${name}`)}`) return { kind, name };
  return undefined;
}
const noPlace = (sel: string) => sel.replace(/:nth-of-type\(\d+\)/g, "");
const noClass = (sel: string) => sel.replace(/\.[^\s.:#>]+/g, "");
/** A path is only as long as it has to be to name one element. */
const alike = (a: string, b: string) => a === b || a.endsWith(` > ${b}`) || b.endsWith(` > ${a}`);

/**
 * The problem `id` of the look `of`, as another look has it. A click can change a class, and a longer list
 * has more of the same items: that is the same fault under another name. Never both at once: with neither
 * class nor place to go by, a neighbour's fault would hide this one. Undefined: it is not there.
 */
function sameFault(l: Look, of: Look, id: string): string | undefined {
  if (verdictOf(l, id) === "fail") return id;
  const it = aboutOf(of, id);
  // The element is there under its own name, and nothing is wrong with it.
  if (!it || l.names.has(it.name)) return undefined;
  return l.checks.find((c) => {
    const was = c.verdict === "fail" && aboutOf(l, c.id);
    return was && was.kind === it.kind && (alike(noPlace(was.name), noPlace(it.name)) || (!of.names.has(was.name) && noClass(was.name) === noClass(it.name)));
  })?.id;
}

class Trials {
  readonly looks = new Map<string, Look>();
  readonly findings: Finding[] = [];
  /** Conditions that cannot be made, with the reason. What contains them is not tried either (see `shut`). */
  readonly blocked: { mix: Mix; why: string; step: boolean }[] = [];
  stopped = "";
  /** The other widths of this run. Known once the normal look is there. */
  widths: readonly Factor[] = [];
  private readonly second = new Map<string, Look | undefined>();

  constructor(readonly e: Experiment) {}

  readonly say = (m: Mix): string => [...(m[0]?.kind === "width" ? [] : [`at the usual ${this.e.part.part.viewport.width} px`]), ...m.map((f) => f.say)].join(", ");
  readonly at = (m: Mix): Conditions => Object.assign({ width: this.e.part.part.viewport.width }, ...m.map((f) => f.at)) as Conditions;
  has = (m: Mix, acts = false) => this.looks.get(`${acts}|${keyOf(m)}`);

  /** The widths at which these other changes could be looked at. */
  readonly widthsWith = (rest: Mix): string[] => [[], ...this.widths.map((w) => [w])].flatMap((w) => (this.has([...w, ...rest]) ? [String(this.at(w).width)] : []));
  /** Why a mix is not tried. A step that was not possible only counts at that width: a menu button can be there on phones only. */
  readonly shut = (mix: Mix) => this.blocked.find((b) => within(b.mix, mix) && (!b.step || widthOf(b.mix) === widthOf(mix)));

  /** Look at a mix, once. Undefined: there was no room for it, or it cannot be made. */
  async see(mix: Mix, acts = false): Promise<Look | undefined> {
    const key = `${acts}|${keyOf(mix)}`;
    if (!this.looks.has(key)) {
      const l = await this.fresh(mix, acts);
      if (!l) return undefined;
      // The pictures of the other mixes are not needed again, and they are large.
      if (mix.length > 1 && !l.checks.some((c) => c.verdict === "fail")) delete l.sight;
      this.looks.set(key, l);
    }
    return this.looks.get(key);
  }

  private async fresh(mix: Mix, acts: boolean): Promise<Look | undefined> {
    if (this.shut(mix)) return undefined;
    try {
      if (acts) {
        if (this.e.pagesLeft < this.e.part.part.checks.length) throw new OutOfBudget("There were no pages left to run the behaviours again.");
        return { mix, acts, checks: await this.e.behaviours(this.at(mix)), names: new Set() };
      }
      const sight = await this.e.look(this.at(mix));
      return { mix, acts, checks: [...sight.checks, ...this.kept(mix, sight)], sight, names: new Set(sight.elements.map((x) => x.selector)) };
    } catch (err) {
      if (err instanceof OutOfBudget) this.stopped ||= err.message;
      // The normal look has to be there. Without it there is nothing to compare with.
      else if (mix.length && (err instanceof NotSupported || err instanceof StepError || err instanceof PageLeftError || (err instanceof Error && /did not finish within/.test(err.message)))) this.blocked.push({ mix, why: err.message.replace(/\.$/, ""), step: !(err instanceof NotSupported) });
      else throw err;
      return undefined;
    }
  }

  /** The parts to keep are still there. Where they are is not compared: another width moves them, and may. */
  private kept(mix: Mix, now: Sight): Check[] {
    const normal = mix.length ? this.has([])?.sight : now;
    const width = mix.filter((f) => f.kind === "width");
    return this.e.part.part.keep.flatMap((sel): Check[] => {
      const id = stillId(sel, this.e.part.part.keep);
      if (!normal?.boxes.has(sel)) return mix.length ? [] : [{ id, verdict: "unknown", detail: `${sel} is not visible in the normal look, so nothing can be said about it.` }];
      const cut = now.cut.get(sel);
      if (cut) return [{ id, verdict: "fail", detail: cut }];
      if (now.boxes.has(sel)) return [{ id, verdict: "pass", detail: `${sel} is still there.` }];
      const alone = this.has(width);
      if (mix.length > width.length && alone && verdictOf(alone, id) === "pass") return [{ id, verdict: "fail", detail: `${sel} disappeared.` }];
      return [{ id, verdict: "unknown", detail: `${sel} is not shown at ${now.at.width} px. The page may mean that, or not.` }];
    });
  }

  private readonly known = (id: string, mix: Mix) => this.findings.some((f) => f.id === id && f.repeat !== "no" && within(f.mix, mix));

  /** A check failed here: does it come back, and is every part of the mix needed for it? */
  async settle(id: string, mix: Mix, acts: boolean): Promise<void> {
    const parts = smaller(mix);
    const here = this.has(mix, acts)!;
    /** True when a smaller mix has the same fault, and it is certain there. */
    const already = async (p: Mix, l: Look | undefined): Promise<boolean> => {
      const same = l && sameFault(l, here, id);
      if (same) await this.settle(same, p, acts);
      return !!same && this.known(same, mix);
    };
    for (const p of mix.length ? [[], ...parts] : []) if (await already(p, this.has(p, acts))) return;
    if (this.known(id, mix) || this.findings.some((f) => f.id === id && f.mix.length === mix.length && within(f.mix, mix))) return;
    const key = `${acts}|${keyOf(mix)}`;
    if (!this.second.has(key)) this.second.set(key, await this.fresh(mix, acts));
    const again = this.second.get(key);
    const f: Finding = { id, mix, acts, detail: here.checks.find((c) => c.id === id)!.detail, repeat: !again ? "once" : verdictOf(again, id) === "fail" ? "yes" : "no", fine: [], open: [] };
    if (f.repeat === "yes") {
      for (const p of parts) {
        const l = await this.see(p, acts);
        if (await already(p, l)) return;
        (l && verdictOf(l, id) === "pass" && !sameFault(l, here, id) ? f.fine : f.open).push(p);
      }
      // The same at the other widths, next: fine at a wider window does not mean fine at a narrower one.
      if (mix[0]?.kind === "width") for (const w of this.widths) await this.see([w, ...mix.slice(1)], acts);
    }
    this.findings.push(f);
  }
}

/** The narrowest window of each layout the page has, from its own media queries: that is where it is tightest. */
const TIGHTEST = `(() => {
  const found = new Set();
  const walk = (rules) => { for (const r of rules) {
    for (const m of r.media ? r.media.mediaText.matchAll(/(min-)?width[^\\d)]*(\\d+(?:\\.\\d+)?)(px|em|rem)/g) : []) found.add(Math.round(m[2] * (m[3] === 'px' ? 1 : 16)) + (m[1] ? 0 : 1));
    if (r.cssRules) walk(r.cssRules);
  } };
  for (const s of document.styleSheets) { try { walk(s.cssRules); } catch { /* another site's */ } }
  return [...found].sort((a, b) => a - b);
})()`;

/** The widths to try when none are named: a phone (or a desktop), those of the part file, and where the page changes. */
async function usualWidths(e: Experiment): Promise<number[]> {
  const { viewport, widths } = e.part.part;
  let tight: number[] = [];
  await e.open({ width: viewport.width }, async (s) => { tight = (await s.page.evaluate(TIGHTEST)) as number[]; });
  const named = [viewport.width > 600 ? 390 : 1280, ...widths];
  return [...named, ...tight.filter((w) => w >= 320 && w <= 1920 && ![viewport.width, ...named].some((n) => Math.abs(n - w) <= 2)).slice(0, 2)];
}

/** Every mix, in the order they are tried: single changes, then the mixes of the likeliest ones. */
function planOf(kinds: readonly (readonly Factor[])[], behaves: boolean): Planned[] {
  const singles = kinds.flat().map((f): Planned => ({ mix: [f], acts: false }));
  const mixes = kinds.reduce<Mix[]>((out, k) => out.flatMap((m) => [m, ...k.map((f) => [...m, f])]), [[]]).filter((m) => m.length > 1).map((mix): Planned => ({ mix, acts: false }));
  // Behaviours are only tried at other widths: their expected words are about the normal content and state.
  const acts = behaves ? kinds[0].map((f): Planned => ({ mix: [f], acts: true })) : [];
  const cost = (p: Planned) => p.mix.reduce((n, f) => n + f.rank, 0) + (p.acts || p.mix.length > 2 ? 1 : 0);
  return [...singles, ...[...mixes, ...acts].sort((a, b) => cost(a) - cost(b) || b.mix.length - a.mix.length)];
}

async function stress(ctx: CheckContext, part: LoadedPart, spec: SpecOf<"chaos">, asked: Asked): Promise<FrontResult> {
  const { part: c } = part;
  const required = requiredChecks(part);
  const known = Object.keys(c.play?.states ?? {});
  const odd = asked.states?.find((x) => !known.includes(x));
  if (odd) throw new InputError(`The part file has no state "${odd}". It has: ${known.join(", ") || "none"}.`);
  const states = [...new Set(asked.states ?? known)];
  const wanted = [...new Set(asked.scenarios ?? SCENARIO_NAMES)].filter((x) => x !== "normal");
  const contents = wanted.filter((x) => !unsupported(c.play, x));
  const e = await Experiment.start(ctx, part, { uses: { play: states.length > 0 || contents.length > 0 || c.checks.length > 0 }, budget: asked.budget });

  // The normal look first. A failure in it is today's fault, and no effect of this test.
  const t = new Trials(e);
  const normal = (await t.see([])) as Look;
  const acts = c.checks.length > 0;
  const first = [normal, ...(acts ? [await t.see([], true)] : [])];
  for (const l of first) for (const k of l?.checks ?? []) if (k.verdict === "fail") await t.settle(k.id, [], l !== normal);
  const locks = await e.locks([]);
  const found = normal.sight!.boxes.has(c.target);

  let sizes = asked.sizes ?? [];
  if (!asked.sizes && found) try { sizes = (await usualWidths(e)).map((width) => ({ width })); } catch (err) { if (!(err instanceof OutOfBudget)) throw err; }
  const listed = [...new Map(sizes.map((v) => [v.width, v])).values()].filter((v) => v.width !== c.viewport.width);
  const widths = listed.map((v, rank): Factor => ({ kind: "width", at: v, say: `at ${v.width} px`, rank }));
  const plan = planOf([widths, states.map((state, rank): Factor => ({ kind: "state", at: { state }, say: `in the state "${state}"`, rank })), contents.map((scenario, rank): Factor => ({ kind: "content", at: { scenario }, say: WITH[scenario], rank }))], acts);
  t.widths = widths;
  const untried: Planned[] = [];
  for (const left = [...plan]; left.length; ) {
    // What contains a failing mix fails anyway, and hides other failures. It is tried last.
    const next = Math.max(0, left.findIndex((p) => !t.findings.some((f) => f.mix.length && within(f.mix, p.mix))));
    const [p] = left.splice(next, 1);
    const l = found ? await t.see(p.mix, p.acts) : undefined;
    if (!l) untried.push(p);
    for (const k of l?.checks ?? []) if (k.verdict === "fail") await t.settle(k.id, p.mix, p.acts);
  }
  return report(ctx, part, spec, asked, { t, plan, untried, required, locks, found, widths, states, contents, wanted, spent: e.pages });
}

interface Done { t: Trials; plan: Planned[]; untried: Planned[]; required: string[]; locks: Check[]; found: boolean; widths: Factor[]; states: string[]; contents: Scenario[]; wanted: Scenario[]; spent: number }

/** "Each of the three alone is fine, and so is every pair of them." */
function needed(t: Trials, f: Finding): string {
  if (!f.mix.length) return "";
  if (f.open.length) return `Whether all of this is needed is not known: ${and(f.open.slice(0, 2).map(t.say))} could not be looked at.`;
  if (f.mix.length === 1) return `The normal look at ${t.e.part.part.viewport.width} px is fine.`;
  return f.mix.length === 2 ? "Each of the two alone is fine." : "Each of the three alone is fine, and so is every pair of them.";
}

const sentence = (t: Trials, f: Finding): string =>
  f.repeat === "no" ? `${capital(t.say(f.mix))}, something failed once and not on a second look: ${f.detail} It is not repeatable here, so nothing is concluded from it.`
  : `${f.mix.length ? "" : "Already broken today, without any change: "}${f.mix.length ? capital(t.say(f.mix)) : t.say(f.mix)}, ${goOn(f.detail)}${f.repeat === "once" ? " It was seen once: there was no room left to look again." : ""}`;

/** Where else the same thing was seen, and where not, with everything but the width the same. */
function otherWidths(t: Trials, f: Finding, widths: readonly Factor[]): string[] {
  if (f.mix[0]?.kind !== "width") return [];
  const rest = f.mix.slice(1);
  const all = [[] as Mix, ...widths.map((w) => [w])].map((w) => ({ px: t.at(w).width, l: t.has([...w, ...rest], f.acts) })).sort((a, b) => a.px - b.px);
  const px = (v: Verdict) => all.filter((x) => x.l && verdictOf(x.l, f.id) === v).map((x) => x.px);
  const [bad, good] = [px("fail"), px("pass")];
  if (!good.length) return [];
  return [`Seen at ${and(bad.map(String))} px, and not at ${and(good.map(String))} px${rest.length ? " with the rest the same" : ""}.${good.some((g) => g < Math.min(...bad)) && good.some((g) => g > Math.max(...bad)) ? " So it breaks only in between, not below some width." : ""} Widths between these were not measured.`];
}

async function report(ctx: CheckContext, part: LoadedPart, spec: SpecOf<"chaos">, asked: Asked, d: Done): Promise<FrontResult> {
  const { t } = d;
  const { part: c } = part;
  // Today's faults first, then what is certain, then what the recipe named, then what the owner listed, then the smallest mix.
  const weight = (f: Finding) => [Number(f.repeat !== "yes"), Math.min(1, f.mix.length), Number(!asked.first.includes(f.id)), Number(f.id === LAYOUT || f.id.startsWith(`${LAYOUT}-`)), f.mix.length];
  const findings = t.findings.map((f, i) => ({ f, w: [...weight(f), i] })).sort((a, b) => { const i = a.w.findIndex((x, j) => x !== b.w[j]); return i < 0 ? 0 : a.w[i] - b.w[i]; }).map((x) => x.f);
  const checks: Check[] = [];
  const where: Record<string, unknown> = {};
  for (const f of findings) {
    const id = checks.some((k) => k.id === f.id) ? `${f.id}@${slug(labelOf(t.at(f.mix)))}` : f.id;
    checks.push({ id, verdict: f.repeat === "yes" ? "fail" : "unknown", detail: sentence(t, f) });
    where[id] = { ...t.at(f.mix), check: f.id };
  }
  for (const b of t.blocked.filter((x) => x.step)) {
    const id = `reach-${slug(labelOf(t.at(b.mix)))}`;
    const there = t.widthsWith(b.mix.filter((f) => f.kind !== "width"));
    checks.push({ id, verdict: "unknown", detail: `${capital(t.say(b.mix))}: the page could not be brought there. ${b.why}.${there.length ? ` At ${and(there)} px it could.` : ""}` });
    where[id] = t.at(b.mix);
  }
  const looks = [...t.looks.values()];
  for (const id of d.required) {
    if (findings.some((f) => f.id === id || (id === LAYOUT && f.id.startsWith(`${LAYOUT}-`)))) continue;
    const seen = looks.flatMap((l) => l.checks.filter((k) => k.id === id).map((k) => ({ k, l })));
    const dark = seen.find((x) => x.k.verdict !== "pass");
    if (dark) checks.push({ id, verdict: "unknown", detail: `${capital(t.say(dark.l.mix))}: ${dark.k.detail}` });
    else checks.push(seen.length ? { id, verdict: "pass", detail: `${seen[0].k.detail.replace(/\.$/, "")}, in all ${count(seen.length, "mix", "mixes")} it was looked at in.` } : { id, verdict: "unknown", detail: `"${id}" was not looked at.` });
  }
  checks.push(...d.locks);
  const wish = (list: readonly string[]) => Number(!list.some((x) => asked.first.includes(x)));
  if (!findings.length) checks.sort((a, b) => wish([a.id]) - wish([b.id]));

  const untried = d.untried.filter((p) => !p.acts);
  const shut = untried.filter((p) => t.shut(p.mix));
  const late = untried.length - shut.length;
  const total = 1 + d.plan.filter((p) => !p.acts).length;
  const tried = total - untried.length;
  // Asked for by name and not there is a gap. In the usual list it only does not apply.
  const lacking = d.wanted.filter((x) => !d.contents.includes(x));
  const gap = d.untried.length > 0 || (!!asked.scenarios && lacking.length > 0);
  const verdict = combineRequired([...checks.map((k) => k.verdict), ...(gap ? (["unknown"] as const) : [])]);
  const top = findings.find((f) => f.repeat === "yes");
  const bad = checks.find((k) => k.verdict === "fail") ?? checks.find((k) => k.verdict === "unknown");
  const idle = d.untried.length - untried.length;
  const left = [
    ...(untried.length ? [` ${untried.length} more ${untried.length === 1 ? "was" : "were"} not tried, so nothing is known about ${untried.length === 1 ? "it" : "them"}.`] : []),
    ...(idle ? [` The behaviours were not run at ${count(idle, "width")}.`] : []),
    ...(asked.scenarios && lacking.length ? [` ${capital(lacking.join(", "))} cannot be tried on this part.`] : []),
  ].join("");
  const headline = top ? `${sentence(t, top)} ${needed(t, top)}`.trim() : bad ? bad.detail : `Nothing broke in the ${count(tried, "mix", "mixes")} of width, state and content that ${tried === 1 ? "was" : "were"} tried.${left}`;

  const smallest = top && top.mix.length > 1 && top.fine.length ? [`Looked at and fine: ${top.fine.map(t.say).join("; ")}.`] : [];
  const lead = top ? [...(top.mix.length ? ["It came back on a fresh page."] : []), ...smallest, ...otherWidths(t, top, d.widths)] : [];
  const why = new Map<string, number>();
  for (const p of shut) { const b = t.shut(p.mix)!; if (!b.step) why.set(b.why, (why.get(b.why) ?? 0) + 1); }
  const steps = shut.length - [...why.values()].reduce((a, b) => a + b, 0);
  const at = top && t.at(top.mix);
  const look = at && { widths: [at.width], ...(at.state ? { states: [at.state] } : {}), ...(at.scenario ? { scenarios: [at.scenario] } : {}) };
  const bigger = ({ quick: "standard", standard: "deep" } as const)[asked.budget as "quick" | "standard"];
  return {
    verdict, headline, checks, where, part, lead,
    details: { mixes: { planned: total, tried }, pages: d.spent, ...(lead.length ? { show: lead } : {}) },
    full: {
      mixes: looks.map((l) => ({ at: t.say(l.mix), ...(l.acts ? { behaviours: true } : {}), failed: l.checks.filter((k) => k.verdict === "fail").map((k) => k.id) })),
      findings: findings.map((f) => ({ check: f.id, mix: t.say(f.mix), detail: f.detail, cameBack: f.repeat, fine: f.fine.map(t.say), notKnown: f.open.map(t.say) })),
      notTried: untried.map((p) => t.say(p.mix)),
    },
    evidence: top && !top.acts ? await pictures(ctx, t, top, c.play?.see?.[top.id]) : [],
    notes: [...new Set(looks.flatMap((l) => l.sight?.notes ?? []))],
    tested: `${tried} of ${count(total, "mix", "mixes")}: ${count(d.widths.length + 1, "width")} (${[c.viewport.width, ...d.widths.map((w) => w.at.width!)].sort((a, b) => a - b).join(", ")} px), ${count(d.states.length + 1, "state")}, ${count(d.contents.length + 1, "kind")} of content`,
    skipped: [
      ...(late > 0 ? [`${count(late, "mix", "mixes")}: ${d.found ? t.stopped.replace(/\.$/, "").replace(/^T/, "t") : "the part was not found in the normal look"}`] : []),
      ...[...why].map(([reason, n]) => `${count(n, "mix", "mixes")}: ${reason}`),
      ...(steps ? [`${count(steps, "mix", "mixes")}: the page could not be brought there`] : []),
      ...byReason(c.play, lacking),
      ...(c.checks.length ? [`the behaviours ${idle ? `at ${count(idle, "width")}, and ` : ""}with other content or in other states`] : []),
      "the widths in between", "whether the keyboard focus can be seen", "the look against a design",
    ],
    next: [
      ...(at ? [action("See why", "why", { part: part.key, width: at.width, ...(at.state ? { state: at.state } : {}), ...(at.scenario ? { scenario: at.scenario } : {}) })] : []),
      ...(look && Object.keys(c.play?.changes ?? {}).length ? [action("Try the changes the part file lists", "preview", { part: part.key, ...look })] : []),
      ...(late > 0 && bigger ? [action("Try more mixes", "chaos", { ...spec, budget: bigger })] : []),
    ],
  };
}

/** Content the part file has nothing for, by what is missing. */
function byReason(play: LoadedPart["part"]["play"], list: readonly Scenario[]): string[] {
  const by = new Map<string, string[]>();
  for (const x of list) { const why = unsupported(play, x)!; by.set(why, [...(by.get(why) ?? []), x]); }
  return [...by].map(([why, names]) => `${names.join(", ")}: ${why}`);
}

/** The failing mix next to a look that is fine: at the same width when that is fine, so the two can be compared. */
async function pictures(ctx: CheckContext, t: Trials, f: Finding, see: string | undefined): Promise<string[]> {
  const width = f.mix.filter((x) => x.kind === "width");
  const same = f.mix.length > width.length && t.has(width);
  const good = f.mix.length ? (same && same.sight && verdictOf(same, f.id) === "pass" ? same : t.has([])) : undefined;
  const bad = t.has(f.mix)?.sight ?? t.has(width)?.sight;
  if (!bad) return [];
  const target = t.e.part.part.target;
  const panel = (label: string, s: Sight, color: string) => { const box = s.boxes.get(see ?? target); return { label: `${label}: ${s.label}`, image: s.image, marks: box ? [{ box, color }] : [] }; };
  const boxes = [good?.sight, bad].flatMap((s) => (s?.boxes.get(target) ? [s.boxes.get(target)!] : []));
  const crop = boxes.length ? unionOf(boxes) : { x: 0, y: 0, width: bad.image.width, height: bad.image.height };
  return [await saveEvidence(ctx.outDir, "stress-fine-and-broken", await sideBySide([...(good?.sight ? [panel("Fine", good.sight, "#1a7f4b")] : []), panel("Broken", bad, "#e11d48")], crop))];
}
