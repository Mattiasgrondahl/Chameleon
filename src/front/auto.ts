// "check": the one command to know. It looks at what was named and picks the check that fits. It only
// looks: no CSS is tried and nothing is clicked, unless the owner allowed the part's own steps.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { groupFindings, plainProblemsOf } from "../compact.js";
import { InputError, PageLeftError } from "../capture.js";
import { disassemble } from "../checks/disassemble.js";
import { saveEvidence, sideBySide } from "../checks/evidence.js";
import { StepError, type CheckContext } from "../checks/page.js";
import { EMPTY_PAGE, stressTest } from "../checks/stress.js";
import { combineRequired, type Check } from "../checks/verdict.js";
import { splitPageSuffix } from "../confine.js";
import { runInspection } from "../inspect.js";
import { Experiment, labelOf, NotSupported, OutOfBudget, stillThere, type Conditions, type Sight } from "../lab/experiment.js";
import { requiredChecks, slug } from "./checks-of.js";
import type { Budget } from "./gate.js";
import { mayPlay } from "./grants.js";
import { loadPart, notALink, partNames, whereNamed, type LoadedPart } from "./part.js";
import { loadRecipe } from "./recipe.js";
import { action, ask, type FrontResult } from "./result.js";
import type { SpecOf } from "./specs.js";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const and = (l: readonly string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

type Spec = SpecOf<"auto">;
type Setting = Pick<Spec, "height" | "colorScheme">;

/** An option that does nothing here is refused: the answer would look as if it had been used. */
function refuse(s: Spec, keys: readonly (keyof Spec)[], why: string): void {
  const odd = keys.find((k) => s[k] !== undefined);
  if (odd) throw new InputError(`"${odd}" does nothing here: ${why}`);
}

/** The answer of the server when it was an error, in words that go before a finding. */
function errorPage(notes: readonly string[]): string {
  const status = notes.map((n) => /^The server answered (\d+)/.exec(n)?.[1]).find(Boolean);
  if (!status && notes.includes(EMPTY_PAGE)) return `${EMPTY_PAGE} Perhaps it did not load, or it needs a server. `;
  return status ? `The server answered ${status}, so this may be an error page and not the page you mean. ` : "";
}

export async function auto(ctx: CheckContext, s: Spec): Promise<FrontResult> {
  const asked = s.widths || s.width ? [...new Set([...(s.widths ?? []), ...(s.width ? [s.width] : [])])] : undefined;
  if (s.recipe || s.part) {
    const odd = (["url", "reference", "image", "selector"] as const).find((k) => s[k] !== undefined);
    if (odd) throw new InputError(`Name a part or ${odd === "url" ? "a page" : `"${odd}"`}, not both: the part file already says where the part is.`);
    const saved = s.recipe ? await loadRecipe(ctx, s.recipe) : undefined;
    if (saved && s.part && s.part !== saved.recipe.targetKey) throw new InputError(`The recipe "${s.recipe}" is about the part "${saved.recipe.targetKey}", not "${s.part}". Name one of the two.`);
    if (saved && saved.recipe.task !== "check") throw new InputError(`The recipe "${s.recipe}" is for ${saved.recipe.task}. Run: design-inspector ${saved.recipe.task === "chaos" ? "stress" : saved.recipe.task} --recipe ${s.recipe}`);
    const part = saved?.part ?? (await loadPart(ctx, s.part!));
    const views = asked?.map((width) => ({ width })) ?? (saved?.recipe.viewports.length ? saved.recipe.viewports : undefined);
    const budget = s.budget ?? saved?.recipe.budget ?? "quick";
    if (saved?.recipe.sweep) return sweepOf(ctx, part, { widths: views?.map((v) => v.width), height: s.height ?? saved.recipe.viewports[0]?.height, colorScheme: s.colorScheme, budget });
    return lookAtPart(ctx, part, { views, height: s.height, colorScheme: s.colorScheme, states: saved?.recipe.states, budget, first: saved?.recipe.requiredChecks });
  }
  if (s.url && s.image) return ask("input", "Is the implementation the page or the screenshot? Name one of them, and the design as the reference.");
  if (s.reference && (s.url || s.image)) return againstDesign(ctx, s);
  if (s.url) return widthsOnly(ctx, { url: s.url, selector: s.selector, budget: s.budget, widths: asked, height: s.height, colorScheme: s.colorScheme });
  if (s.image) {
    refuse(s, ["selector", "width", "height", "widths", "colorScheme"], "one screenshot is read as it is.");
    return regionsOf(ctx, s.image);
  }
  if (s.reference) return ask("input", "That is the design. What should it be compared with: a page, or a screenshot of it?", [action("Compare a page with it", "auto", { reference: s.reference, url: "<page>" }), action("Compare a screenshot with it", "auto", { reference: s.reference, image: "<screenshot.png>" })]);
  const parts = await partNames(ctx.baseDir);
  const narrowed = { ...(s.selector ? { selector: s.selector } : {}), ...(asked ? { widths: asked } : {}) };
  return ask("target", `What should be checked? Name a page, a screenshot, or two images.${Object.keys(narrowed).length ? ` ${and(Object.keys(narrowed).map((k) => `--${k}`))} only mean something with a page.` : ""}`, [
    ...parts.slice(0, 3).map((p) => action(`Check the part "${p}"`, "auto", { part: p })),
    action("Look at a page at every window width", "auto", { url: "<page>", ...narrowed }),
    action("Compare a page with a design", "auto", { url: "<page>", reference: "<design.png>" }),
    action("Try the example", "demo"),
  ]);
}

/** What a comparison with a design did not look at. `belowPx` is there when the page goes on under the picture. */
export function comparisonSkipped(r: { canvas: { height: number }; belowPx?: number }, page: boolean): string[] {
  return [...(r.belowPx ? [`the page below ${r.canvas.height} px`] : []), "other window widths", ...(page ? [] : ["elements and CSS: a screenshot has none"])];
}

/** The report has an entry for each place, so it can count more than the differences that are told here. */
export function reportSentence(entries: number, differences: number): string {
  const full = "The full comparison, with pictures, is in check/report.html.";
  return entries > differences ? `${full} It lists each place on its own, so it has ${entries} entries for ${differences === 1 ? "this one difference" : `these ${differences} differences`}.` : full;
}

/** A page or a screenshot against the design. The same inspection as `inspect` and `compare`. */
async function againstDesign(ctx: CheckContext, s: Spec): Promise<FrontResult> {
  if (s.selector) throw new InputError("One element cannot be cut out of a design image. Leave the selector away, or describe the part and use a lock for it.");
  refuse(s, ["widths"], 'a design is compared at one window width. Name it with "width".');
  if (s.image) refuse(s, ["width", "height", "colorScheme"], "a screenshot has the size and the colours it was taken with.");
  // Its own folder: a running fix loop keeps its history.
  const outDir = join(ctx.outDir, "check");
  notALink(outDir);
  const { result: r } = await runInspection({
    ...ctx, reference: ctx.readPath(s.reference!), ...(s.url ? { url: ctx.pageUrl(s.url) } : { current: ctx.readPath(s.image!) }),
    width: s.width, height: s.height, colorScheme: s.colorScheme, outDir, reset: true,
  });
  const groups = groupFindings(r.findings, r.selectorTotals);
  const weight = { high: 0, medium: 1, low: 2 };
  const sorted = [...groups].sort((a, b) => weight[a.group.severity] - weight[b.group.severity]);
  // Every row says where it is: two differences of one kind would read the same otherwise.
  const place = ({ element, region: b }: (typeof sorted)[number]["members"][number]) => (element ? ` (at ${element})` : b ? ` (at x ${Math.round(b.x)}, y ${Math.round(b.y)})` : "");
  const checks: Check[] = sorted.map((g) => ({ id: g.group.id, verdict: "fail", detail: `${plainProblemsOf([g])[0]}${place(g.members[0])}` }));
  const small = groups.filter((g) => g.group.severity === "low").length;
  return {
    verdict: checks.length ? "fail" : "pass",
    headline: errorPage(r.warnings) + (checks.length ? `${count(checks.length, "difference")} from the design${small ? ` (${small} small)` : ""}. The first: ${checks[0].detail}` : "It matches the design."),
    checks,
    details: { pixelMatch: Math.round(r.matchRatio * 1000) / 1000 },
    lead: [reportSentence(r.findings.length, checks.length)],
    notes: r.warnings.slice(0, 4),
    tested: `${r.currentSize.width} by ${r.currentSize.height} px${s.url ? "" : ", pixels only"}`,
    skipped: comparisonSkipped(r, !!s.url),
    where: Object.fromEntries(sorted.slice(0, 40).flatMap((g) => (g.members[0].element ? [[g.group.id, { selector: g.members[0].element, width: r.currentSize.width, height: r.currentSize.height }]] : []))),
    next: [...(checks.length && s.url && sorted.some((g) => g.members[0].element) ? [action("See why", "why")] : []), ...(s.url ? [action("Look at other window widths", "auto", { url: s.url })] : [])],
  };
}

/** A page without a design: where it breaks between a phone and a desktop. */
export async function widthsOnly(ctx: CheckContext, s: Setting & { url: string; selector?: string; budget?: Budget; widths?: number[]; part?: string }): Promise<FrontResult> {
  // One width that was asked for is that width. Several are the ends of a range, and are measured themselves.
  const [from, to] = s.widths?.length ? [Math.min(...s.widths), Math.max(...s.widths)] : [320, 1440];
  const { height = 800, colorScheme = ctx.colorScheme } = s;
  const r = await stressTest({ ...ctx, colorScheme }, { version: 1, url: s.url, from, to, height, widths: s.widths ?? [], budget: { quick: 24, standard: 60, deep: 200 }[s.budget ?? "quick"], exhaustive: false, selector: s.selector, steps: [] });
  const checks = r.ranges.map((x): Check => ({ id: `${x.from}-${x.to}`, verdict: "fail", detail: `${x.from === x.to ? `At ${x.from} px` : `From ${x.from} to ${x.to} px`}${x.exactFrom && x.exactTo ? "" : " (the range may be larger)"}: ${x.detail}` }));
  const wrong = errorPage(r.notes);
  // One width says nothing about the page at others, and an error page nothing about the page that was meant.
  const verdict = r.verdict === "pass" && (from === to || wrong) ? "unknown" : r.verdict;
  // "Not known" alone reads as a fault of the tool: the reason and the way to a pass stand with it.
  const open = verdict === "unknown" && !wrong;
  const reason = !open || from === to ? "" : r.tested.length <= to - from
    ? ", and this is not a pass: not every width was measured. For a pass, name the widths that count in a part file (parts.md)"
    : ", and this is not a pass: the page is too large to read as a whole. A part file can check what matters on it (parts.md)";
  const part = wrong || checks.length ? undefined : (s.part ?? (await partOf(ctx, s.url)));
  return {
    verdict, checks,
    headline: wrong.startsWith(EMPTY_PAGE) && !checks.length ? wrong.trim() : wrong + (checks.length ? `The layout breaks. ${checks[0].detail}` : from === to ? `No mistake at ${from} px: nothing is cut off inside its box or runs out at the side.` : `No mistake at the ${r.tested.length} widths that were measured: nothing is cut off inside its box or runs out at the side. Overlaps were not looked at${reason}.`),
    evidence: r.evidence,
    notes: [...(open && from === to && !checks.length ? ["Not a pass: one width says nothing about the others. For a pass, name the widths that count in a part file (parts.md)."] : []), ...r.notes.filter((n) => !/widths were not measured/.test(n) && n !== EMPTY_PAGE)],
    // The answer is the same with and without a selector when nothing is wrong, so it says that it was used.
    tested: `${from === to ? `1 width (${from} px)` : `${r.tested.length} widths from ${from} to ${to} px`}${s.height ? `, ${height} px high` : ""}${colorScheme === "dark" ? ", dark colours" : ""}${s.selector ? `, only ${s.selector.length > 80 ? `${s.selector.slice(0, 79)}…` : s.selector} and what is in it` : ""}`,
    skipped: [...(from === to ? ["other window widths"] : r.tested.length <= to - from ? [`${to - from + 1 - r.tested.length} widths in between (--budget deep looks at more)`] : []), "the look against a design", `${colorScheme === "dark" ? "light" : "dark"} colours`, "long names, empty lists and other content", "states that need a click", "things that lie over or under each other, and what is cut off at the top or bottom of the window (a part file looks at these: parts.md)"],
    where: Object.fromEntries(r.ranges.map((x) => [`${x.from}-${x.to}`, { selector: x.selector, width: x.from, ...(s.height ? { height } : {}) }])),
    next: wrong ? [] : [...(checks.length ? [action("See why", "why")] : []), ...(part ? [action(part === "<name>" ? "Describe a part (parts.md), then look for overlaps" : `Look for overlaps with the part "${part}"`, "auto", { part })] : []), action("Compare it with a design", "auto", { url: s.url, reference: "<design.png>" })],
  };
}

/** The part that is described for this page. "<name>": there is none yet. A part file that cannot be read is not offered. */
async function partOf(ctx: CheckContext, url: string): Promise<string> {
  for (const name of (await partNames(ctx.baseDir)).slice(0, 10)) if ((await loadPart(ctx, name).catch(() => undefined))?.part.url === url) return name;
  return "<name>";
}

/** A saved look at the widths of a page. Its part file only says where, so what else that file asks for was not tried. */
async function sweepOf(ctx: CheckContext, part: LoadedPart, o: Setting & { widths?: number[]; budget: Budget }): Promise<FrontResult> {
  const { url, target, viewport, colorScheme, steps, play } = part.part;
  const r = await widthsOnly(ctx, { url, selector: target, part: part.key, budget: o.budget, widths: o.widths, height: o.height ?? viewport.height, colorScheme: o.colorScheme ?? colorScheme });
  const more = requiredChecks(part).length > 1 || steps.length > 0 || Object.keys(play?.states ?? {}).length > 0;
  if (!more) return { ...r, part };
  const skipped = [`what else the part file asks for (design-inspector check --part ${part.key})`, ...r.skipped!];
  // A pass is taken back here, so the reason is said here as well.
  if (r.verdict !== "pass") return { ...r, part, skipped };
  return { ...r, part, skipped, verdict: "unknown", headline: `${r.headline} This is not a pass: the part file asks for more than window widths.` };
}

async function regionsOf(ctx: CheckContext, image: string): Promise<FrontResult> {
  const r = await disassemble(ctx, { version: 1, image, scale: 1, maxRegions: 80 });
  return {
    // Nothing was judged, so this is a list and no "fits".
    verdict: r.regions.length ? "skipped" : "unknown", checks: [],
    headline: `${count(r.regions.length, "region")} and ${count(r.groups.length, "group")} of repeated cells. An image alone cannot say what is wrong: that needs the design or the page.`,
    details: { size: r.size, regions: r.regions.slice(0, 8).map((x) => ({ id: x.id, box: [x.box.x, x.box.y, x.box.width, x.box.height], color: x.color })) },
    full: { regions: r.regions, groups: r.groups, hints: r.hints },
    evidence: r.evidence, notes: r.notes, lead: r.hints,
    tested: "one image", skipped: ["a comparison: there is nothing to compare it with"],
    next: [action("Compare it with a design", "auto", { reference: "<design.png>", image })],
  };
}

/** A described part: what its file says must hold, at each width and in each state. */
async function lookAtPart(ctx: CheckContext, file: LoadedPart, o: Setting & { views?: { width: number; height?: number }[]; states?: string[]; budget: Budget; first?: string[] }): Promise<FrontResult> {
  const c = { ...file.part, colorScheme: o.colorScheme ?? file.part.colorScheme };
  const part = { ...file, part: c };
  const known = Object.keys(c.play?.states ?? {});
  const states = o.states?.length ? o.states : known;
  const locks = part.locks ?? [];
  const allowed = await mayPlay(ctx, part);
  const wants = states.length + c.checks.length + locks.length > 0;
  const play = wants && allowed.ok;
  const named = (err: unknown) => whereNamed(part, err);
  const e = await Experiment.start(ctx, part, { uses: { play }, budget: o.budget }).catch(named);
  const own = [c.viewport.width, ...c.widths];
  // A height is only named when it is not the one of the part file.
  const views = [...new Map((o.views ?? own.map((width) => ({ width }))).map((v: { width: number; height?: number }): [string, Conditions] => {
    const height = o.height ?? v.height ?? c.viewport.height;
    return [`${v.width} ${height}`, { width: v.width, ...(height === c.viewport.height ? {} : { height }) }];
  })).values()];
  const all = views.flatMap((v): Conditions[] => [v, ...(play ? states.map((state) => ({ ...v, state })) : [])]);
  const checks: Check[] = [];
  const notes = new Set<string>();
  const where: Record<string, unknown> = {};
  const evidence: string[] = [];
  const late: string[] = [];
  let full = "";
  let first: Sight | undefined;
  for (const at of all) {
    const label = `${labelOf(at)}${at.height ? `, ${at.height} px high` : ""}`;
    try {
      const sight = await e.look(at).catch(named);
      first ??= sight;
      sight.notes.forEach((n) => notes.add(n));
      for (const k of sight.checks) {
        if (k.verdict === "pass" && checks.some((x) => x.id === k.id)) continue;
        const id = checks.some((x) => x.id === k.id) ? `${k.id}@${label.replace(/[^\w-]+/g, "-")}` : k.id;
        checks.push({ ...k, id, detail: k.verdict === "pass" ? k.detail : `At ${label}: ${k.detail}` });
        where[id] = { ...at, check: k.id };
      }
      if (sight.checks.some((k) => k.verdict === "fail") && evidence.length < 2) evidence.push(await saveEvidence(ctx.outDir, `part-${evidence.length + 1}`, await sideBySide([{ label, image: sight.image, marks: sight.checks.flatMap((k) => { const b = k.verdict === "fail" && sight.boxes.get(c.play?.see?.[k.id] ?? c.target); return b ? [{ box: b }] : []; }) }], { x: 0, y: 0, width: sight.image.width, height: sight.image.height }, 0)));
    } catch (err) {
      if (err instanceof OutOfBudget) { late.push(label); full = err.message; continue; }
      // What was found before stays. This one condition is not known.
      if (!(err instanceof StepError || err instanceof PageLeftError || err instanceof NotSupported)) throw err;
      const id = `reach-${slug(label)}`;
      checks.push({ id, verdict: "unknown", detail: `At ${label}: the page could not be brought there. ${err.message.replace(/\.$/, "")}.` });
      where[id] = at;
    }
  }
  if (play) checks.push(...(await e.behaviours({ width: c.viewport.width }).catch(named)));
  checks.push(...(await e.locks([])));
  if (first && c.keep.length) for (const k of stillThere(part, first, first)) if (k.verdict !== "pass") checks.push(k);

  // What the part file asks for and nobody looked at. With any of it, "fine" would be too much.
  const sizes = own.filter((w) => !views.some((v) => v.width === w && !v.height)).map((w) => (views.some((v) => v.width === w) ? `${w} by ${c.viewport.height} px` : `${w} px`));
  const left = [...sizes, ...known.filter((k) => !states.includes(k)).map((k) => `the state "${k}"`), ...(c.colorScheme === file.part.colorScheme ? [] : [`${file.part.colorScheme} colours`])];
  const clicks = wants && !allowed.ok ? and([...(states.length ? [count(states.length, "state")] : []), ...(c.checks.length ? [count(c.checks.length, "behaviour")] : []), ...(locks.length ? [`${count(locks.length, "lock")} with steps`] : [])]) : "";
  const gaps = [...(late.length ? [`${late.length} of ${all.length} looks (no room in this budget)`] : []), ...left, ...(clicks ? [clicks] : [])];
  const skipped = [
    ...(clicks && !allowed.ok ? [`${clicks}, until you allow it (design-inspector allow ${part.key}): ${allowed.why}`] : []),
    ...(left.length ? [`${and(left)}, which the part file asks for`] : []),
    ...(late.length ? [`${late.slice(0, 3).join("; ")}${late.length > 3 ? ` and ${late.length - 3} more` : ""}: ${full}`] : []),
    ...(c.keep.length ? ["whether neighbours changed: there is no earlier look in this check"] : []),
  ];
  skipped.push("colours and contrast (text that cannot be read is not reported)");
  // Checks a recipe names come first. All the others are reported as well.
  if (o.first?.length) checks.sort((a, b) => Number(o.first!.includes(b.id)) - Number(o.first!.includes(a.id)));
  // A lock that waits for the yes is one of the gaps, and says nothing by itself.
  const judged = checks.filter((k) => allowed.ok || k.verdict !== "unknown" || !locks.some((l) => k.id === `lock-${l.name}`));
  const said = combineRequired(judged.map((k) => k.verdict));
  const bad = judged.find((x) => x.verdict === "fail") ?? judged.find((x) => x.verdict === "unknown");
  const looked = all.length - late.length;
  const fine = `"${part.key}" is fine in ${looked === 1 ? "the one condition that was" : `all ${looked} conditions that were`} looked at`;
  return {
    verdict: said === "pass" && gaps.length ? "unknown" : said, checks, skipped, evidence, where, part, notes: [...notes],
    headline: bad ? bad.detail : `${fine}${gaps.length ? `, but not all of it was tried. Missing: ${gaps.join("; ")}` : ""}.${clicks ? ` Clicks need your yes: design-inspector allow ${part.key}` : ""}`,
    tested: `${count(views.length, "window size")} (${views.map((v) => (v.height ? `${v.width} by ${v.height}` : v.width)).join(", ")} px), ${count(play ? states.length + 1 : 1, "state")}${c.colorScheme === "dark" ? ", dark colours" : ""}`,
    next: [
      ...(bad?.verdict === "fail" ? [action("See why", "why")] : []),
      ...(clicks ? [] : [action("Try long names and other content", "chaos", { part: part.key })]),
    ],
  };
}

/** What a word without a dash means after `check`: a page, an image, or the name of a part or recipe. */
export function wordIs(word: string, baseDir: string): "page" | "image" | "name" | undefined {
  if (/\.(png|jpe?g|webp)$/i.test(word)) return "image";
  if (/^(https?|file):\/\//i.test(word) || /\.x?html?$/i.test(splitPageSuffix(word, baseDir).path)) return "page";
  return /^[a-z0-9][a-z0-9-]{0,59}$/.test(word) && (existsSync(`${baseDir}/design-checks/${word}.json`) || existsSync(`${baseDir}/design-checks/recipes/${word}.json`)) ? "name" : undefined;
}
