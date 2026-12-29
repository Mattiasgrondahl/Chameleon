// The visual debugger: which CSS change to try first, tested in a throwaway browser page.
//
// 1. Measure: painted boxes in the design and on the page (paint.ts), and how the page was laid out.
// 2. Reason: a few root causes with single-property candidates (causes.ts).
// 3. Try: each candidate in a fresh page, compared with the same design and the same measurements.
// 4. Challenge: a candidate that hides something, moves a protected part, or breaks another window
//    width is rejected, however good the picture looks.
// Nothing is written to the project. A trial supports a change; it does not prove what the author meant.
import { resolve } from "node:path";
import { capturePage, InputError, NotTriedError, type CaptureOptions, type CaptureResult, type CaptureSession, type StyleOverride } from "../capture.js";
import { compareImages, loadImage, type RawImage } from "../compare.js";
import { covered, explained } from "../diagnose.js";
import { groupFindings } from "../compact.js";
import { captureOptionsFrom, defaultViewportHeight, loadInput, normaliseUrl, type InspectOptions } from "../inspect.js";
import type { CompareResult, DomElement, Finding, Rect } from "../types.js";
import { causeFromFinding, causeFromLead, findCauses, geometry, TOL, type Cause, type Geometry } from "./causes.js";
import { saveEvidence, sideBySide } from "./evidence.js";
import { matchPaint, paintRegions } from "./paint.js";
import { combineRequired, edgeError, round2, unionOf, type Check, type Verdict } from "./verdict.js";

/** A change the caller wants tested, for example the agent's own idea. */
export interface OwnTry {
  selector: string;
  /** Property to value. More than one property counts as a bigger change. */
  css: Record<string, string>;
}

export interface DebugOptions extends InspectOptions {
  /** Look at this element only. An ancestor that causes its error is still reported. */
  selector?: string;
  /** Elements that must not move or change. */
  protect?: string[];
  /** Window widths a change must not break. Default: one narrower width chosen from the change. */
  controls?: number[];
  /** Changes to test besides the ones worked out here. */
  tries?: OwnTry[];
  /** Most changes to try. 0 only measures. Default 3. */
  maxTrials?: number;
  /** Stop trying after this many ms. Default 60000. */
  budgetMs?: number;
}

export interface Trial {
  id: string;
  change: { selectors: string[]; css: Record<string, string> };
  why: string;
  /** Sum of the edge errors of all measured boxes, CSS px; changed pixels when no box could be measured. */
  errorBefore: number;
  errorAfter: number;
  unit: "css-px" | "changed-pixels";
  /** Changed pixels against the design, same size for every trial. */
  changedPixelsBefore: number;
  changedPixelsAfter: number;
  guards: Check[];
  verdict: "supported" | "rejected" | "no-improvement" | "not-run";
  /** The first reason it was not supported. */
  reason?: string;
}

export interface DebugResult {
  /** "incomplete": a limit stopped it, so an untested candidate may be better. */
  execution: "complete" | "incomplete";
  /** Of the page as it is now. A supported trial does not change it. */
  currentVerdict: Verdict;
  matchRatio: number;
  measuredBoxes: number;
  primary?: {
    target: string;
    kind: string;
    summary: string;
    observation: Record<string, number | string>;
    explanation: "trial-supported" | "likely" | "unresolved";
    /** The supported change with the smallest remaining error. */
    trial?: { selectors: string[]; css: Record<string, string> };
    alternatives: string[];
    uncertainty?: string;
  };
  trials: Trial[];
  /** Errors that stay when the supported change is applied: separate mistakes. */
  remaining: { target: string; kind: string; summary: string }[];
  /** Ids of ordinary problems that go away with the supported change. */
  explained: string[];
  otherCauses: number;
  evidence: string[];
  notes: string[];
  next: string;
}

/** What an inspection already took and compared, so nothing is read or captured twice. */
export interface TrialStart {
  reference: RawImage;
  /** The page at 1x with its layout, and its comparison before causes are looked for. */
  page?: CaptureResult;
  before?: CompareResult;
  /** Its findings with likely causes first (diagnose.ts). Worked out here when not given. */
  passive?: Finding[];
}

/** The debugger's result with what an inspection needs to tell it through its own findings. */
export interface TrialRun {
  result: DebugResult;
  /** The findings that are left with the supported change in place. */
  after?: Finding[];
  /** Computed value of each declaration of that change, before and after. */
  applied?: { before: string; after: string }[];
}

/** Properties a trial may set. Layout and paint only: nothing that loads a file or runs anything. */
const PROPERTIES =
  /^(?:(?:min-|max-)?(?:width|height|inline-size|block-size)|(?:column-|row-)?gap|(?:padding|margin)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|flex(?:-(?:basis|grow|shrink|wrap|direction))?|grid-template-(?:columns|rows)|grid-auto-flow|justify-(?:content|items|self)|align-(?:content|items|self)|box-sizing|font-(?:size|weight|style)|line-height|letter-spacing|text-align|text-transform|white-space|overflow-wrap|color|background-color|border(?:-(?:top|right|bottom|left))?-(?:width|color|style)|border-(?:(?:top|bottom)-(?:left|right)-)?radius|opacity|overflow(?:-[xy])?|top|right|bottom|left|inset|translate|display|position|aspect-ratio|object-fit)$/;
const VALUE = /^[-\w\s.,%()#+*/]{1,120}$/;

/** What to write in place of a property that is refused, where there is a plain answer. */
function instead(property: string): string {
  if (property.startsWith("--")) return " Set the property that uses the variable, on the element.";
  if (property === "background") return " Use background-color.";
  const side = /^(border(?:-(?:top|right|bottom|left))?)$/.exec(property)?.[1];
  return side ? ` Use ${side}-width, ${side}-style and ${side}-color.` : "";
}

export function checkOverride(o: StyleOverride): void {
  if (!PROPERTIES.test(o.property)) throw new InputError(`Trials can set layout, size, spacing, colour and text properties, not "${o.property.slice(0, 40)}".${instead(o.property)}`);
  if (!VALUE.test(o.value) || /url|expression|var\s*\(|env\s*\(/i.test(o.value)) throw new InputError(`"${o.value.slice(0, 60)}" is not a plain CSS value for ${o.property}.`);
  if (!o.selector || o.selector.length > 400) throw new InputError("A trial needs the selector of one element.");
}

interface Located {
  selector: string;
  count: number;
  box?: Rect;
}

/** Where the caller's own selectors are on the page. A selector may match one element only. */
async function locate(s: CaptureSession, selectors: readonly string[]): Promise<Located[]> {
  const out: Located[] = [];
  for (const selector of selectors) {
    const l = s.page.locator(selector);
    const count = await l.count().catch(() => {
      throw new InputError(`"${selector.slice(0, 120)}" is not a valid selector.`);
    });
    const box = count === 1 ? ((await l.boundingBox()) ?? undefined) : undefined;
    out.push({ selector, count, ...(box ? { box } : {}) });
  }
  return out;
}

interface Shot {
  image: RawImage;
  elements: DomElement[];
  overflowX: number;
  located: Located[];
  result: CaptureResult;
}

export const debugDesign = async (o: DebugOptions): Promise<DebugResult> => (await runTrials(o)).result;

export async function runTrials(o: DebugOptions, start?: TrialStart): Promise<TrialRun> {
  if (!o.url) throw new InputError("The debugger needs a page (url), not a screenshot: it tries changes in a browser.");
  const base = o.baseDir ?? process.cwd();
  const outDir = resolve(base, o.outDir ?? ".design-inspector");
  const maxTrials = o.maxTrials ?? 3;
  if (!Number.isInteger(maxTrials) || maxTrials < 0 || maxTrials > 12) throw new InputError("maxTrials must be a whole number from 0 to 12.");
  const started = Date.now();
  const budget = o.budgetMs ?? 60_000;
  const spent = () => Date.now() - started > budget;
  const notes: string[] = [];

  const reference = start?.reference ?? (await loadInput("Reference image", resolve(base, o.reference), o.referenceScale));
  const width = o.width ?? reference.width;
  // With fullPage the window is a real screen, and the capture grows to the page: in every trial too.
  const height = o.height ?? (o.fullPage ? defaultViewportHeight(reference, { width, fullPage: true }) : Math.min(reference.height, 10_000));
  const url = normaliseUrl(o.url, base);
  const own = (o.tries ?? []).map((t) => Object.entries(t.css).map(([property, value]) => ({ selector: t.selector, property, value, all: true })));
  own.flat().forEach(checkOverride);
  if (own.some((t) => !t.length)) throw new InputError("A change to try needs at least one CSS property.");
  const named = [...(o.selector ? [o.selector] : []), ...(o.protect ?? [])];
  const options: CaptureOptions = { ...captureOptionsFrom({ ...o, url }), url, width, height, fullPage: o.fullPage, layout: true };
  const take = async (size: { width: number; height: number }, overrides?: StyleOverride[]): Promise<Shot> => {
    let located: Located[] = [];
    let overflowX = 0;
    const result = await capturePage({
      ...options,
      ...size,
      overrides,
      session: async (s) => {
        located = await locate(s, named);
      },
    });
    overflowX = result.overflowX ?? 0;
    return { image: await loadImage(result.screenshot), elements: result.elements, overflowX, located, result };
  };

  // The inspection's own capture will do, unless the caller names elements that have to be found first.
  const given = named.length ? undefined : start?.page;
  const page: Shot = given
    ? { image: await loadImage(given.screenshot), elements: given.elements, overflowX: given.overflowX ?? 0, located: [], result: given }
    : await take({ width, height });
  const lost = page.located.filter((l) => l.count !== 1);
  if (lost.length) throw new InputError(`${lost[0].selector} matches ${lost[0].count} elements on the page. Give a selector that matches exactly one.`);
  const compare = (s: Shot) => compareImages(reference, s.image, { threshold: o.threshold, masks: o.masks, elements: s.elements, pageColors: s.result.pageColors });
  const before = (given && start?.before) || (await compare(page));
  // Nothing under a mask counts, neither as a box nor as a change.
  const plan = covered(reference, o.masks);
  const design = paintRegions(plan);
  const measure = (s: Shot) => {
    const { matches, counts } = matchPaint(s.elements, paintRegions(covered(s.image, o.masks)), design, plan);
    return { geo: geometry(s.elements, matches), counts, matches };
  };
  const now = measure(page);
  const scope = o.selector ? scopeOf(page.elements, page.located[0].box) : undefined;
  const passive = start?.passive ?? explained(reference, page.image, { masks: o.masks, elements: page.elements, pageColors: page.result.pageColors }, before.findings, before.places);
  const causes = relevant(inOrder(allCauses(page.elements, now, asInspected(before.findings, passive)), passive, page.elements), scope, page.elements);
  const seen = [...now.geo.values()].filter((g) => !g.inferred);
  // An element that looks as designed keeps its values, also when it shares its class with a wrong one.
  const [wanted, drawn] = [covered(reference, o.masks), covered(page.image, o.masks)];
  for (const cause of causes) {
    for (const c of cause.candidates) {
      if (c.selectors.length < 2) continue;
      const wrong = c.selectors.filter((s) => {
        const e = page.elements.find((x) => x.selector === s);
        const about = /^margin/.test(c.property) ? page.elements.find((x) => x.index === e?.parent) : e;
        return s === cause.target || !about || regionChange(wanted, drawn, about.box) !== 0;
      });
      if (wrong.length) c.selectors = wrong;
    }
  }

  // The same page again, unchanged: what differs between two captures is noise, not a finding.
  let noise = 0;
  let faintNoise = 0;
  let stable = true;
  if (own.length || (maxTrials > 0 && causes.length)) {
    const again = await take({ width, height });
    noise = changedPixels(covered(page.image, o.masks), covered(again.image, o.masks));
    faintNoise = changedPixels(covered(page.image, o.masks), covered(again.image, o.masks), FAINT);
    stable = sameLayout(page.elements, again.elements) && noise <= 0.002 * reference.width * reference.height;
    if (!stable) notes.push("The page changes by itself between two captures (moving or random content), so changes were not tried. Mask or stop that content first.");
  }

  const trials: Trial[] = [];
  const shots = new Map<string, { shot: Shot; findings: Finding[]; places: typeof before.places; left: ReturnType<typeof measure> }>();
  const errorOf = (s: Shot): number => {
    const at = new Map(s.elements.map((e) => [e.selector, e.layout?.box ?? e.box]));
    // A box that is gone is as wrong as its whole size.
    return seen.reduce((sum, g) => sum + edgeError(at.get(g.el.selector) ?? { x: -1e4, y: -1e4, width: 0, height: 0 }, g.then), 0);
  };
  const measured = seen.some((g) => edgeError(g.now, g.then) > TOL);
  const control = new Map<number, Shot>();
  const queue: { change: StyleOverride[]; why: string; cause?: Cause }[] = [
    ...own.map((change) => ({ change, why: "asked for" })),
    ...causes.flatMap((cause) => cause.candidates.map((c) => ({ change: c.selectors.map((selector) => ({ selector, property: c.property, value: c.value })).concat(Object.entries(c.also ?? {}).flatMap(([property, value]) => c.selectors.map((selector) => ({ selector, property, value })))), why: c.why, cause }))),
  ];
  let incomplete = false;
  let winnerCause: Cause | undefined;
  /** The cause with a change that helps, when none explains the differences: the first, or one that helps clearly more. */
  let helped: { cause: Cause; left: number } | undefined;
  const causeOf = new Map<Trial, Cause | undefined>();
  /** Trials that could not be looked at in a narrower window. */
  const unchecked = new Set<Trial>();
  // Nearly all that differed is right with the change. Nothing that was tried first can outweigh that.
  const clears = (t: Trial): boolean => t.changedPixelsBefore - noise > 20 && t.changedPixelsAfter <= noise + CLEARED * t.changedPixelsBefore;
  // Room as large as an item that is missing puts all after it right, and the item is still missing.
  const onlyRoom = (t: Trial): boolean => {
    for (const f of passive) {
      const by = f.severity !== "low" && f.category === "missing-element" ? Number(/ sits? (\d+(?:\.\d+)?)px /.exec(f.actual)?.[1]) : NaN;
      if (!(by > 0)) continue;
      const list = page.elements.find((e) => e.selector === f.element);
      const room = t.change.selectors.some((s) => {
        const e = page.elements.find((x) => x.selector === s);
        if (!e || !(related(page.elements, list, e) || related(page.elements, e, list!))) return false;
        return Object.entries(t.change.css).some(([k, v]) => { const had = lengthOf(e, k); return had !== undefined && Math.abs(Math.abs(parseFloat(v) - had) - by) <= 3; });
      });
      if (room) return true;
    }
    return false;
  };
  // A change that only helps a little, or leaves its own target wrong, does not explain the differences.
  const settles = (t: Trial, cause: Cause | undefined): boolean => {
    if (!cause) return true;
    const tried = shots.get(t.id)?.shot;
    const [then, was] = [covered(reference, o.masks), covered(page.image, o.masks)];
    const is = tried && covered(tried.image, o.masks);
    for (const selector of t.change.selectors) {
      const el = page.elements.find((e) => e.selector === selector);
      const moved = tried?.elements.find((e) => e.selector === selector);
      if (!el || !moved || !is) continue;
      // Its own place has to look right with the change, not only a little less wrong: a flat colour
      // over what should be a gradient.
      const area = unionOf([el.box, moved.box]);
      const property = Object.keys(t.change.css)[0];
      const [pt, pr, pb, pl] = moved.layout?.padding ?? [0, 0, 0, 0];
      const text = { x: moved.box.x + pl, y: moved.box.y + pt, width: moved.box.width - pl - pr, height: moved.box.height - pt - pb };
      // A size or weight of letters is about the letters. The colour around them can be another mistake.
      if (el.text && /^(font|letter|word|line)-/.test(property)) {
        const left = lettersOff(then, is, text) / Math.max(1, lettersOff(then, was, area));
        if (!sameWriting(then, is, text) || left > 0.35) return false;
        // Other letter-spacing looks much like a font size that is a step away. The right size leaves nothing.
        const [size, had] = [parseFloat(t.change.css["font-size"] ?? ""), parseFloat(el.style.fontSize)];
        if (size > 0 && Math.abs(size / had - 1) <= 0.08 && left > 0.03) return false;
        continue;
      }
      if (t.unit !== "css-px" && (regionChange(then, is, area) ?? 0) > 0.35 * (regionChange(then, was, area) ?? 0)) return false;
      // A box as wide as its text gets wider with other or bolder words. A width set on it hides that
      // from the boxes, and the text is still wrong.
      if (el.text && /width|flex-basis/.test(property) && (regionChange(then, is, text) ?? 0) > 0.02 && (snug(was, el) || !sameWriting(then, is, text))) return false;
    }
    // One of several that is further from the design with the change does not share the mistake.
    if (is && t.change.selectors.length > 1 && t.change.selectors.some((s) => {
      const [a, b] = [page, tried].map((x) => x.elements.find((e) => e.selector === s)?.box);
      return a && b && (regionChange(then, is, unionOf([a, b])) ?? 0) > (regionChange(then, was, unionOf([a, b])) ?? 0) + 0.005;
    })) return false;
    const g = now.geo.get(page.elements.find((e) => e.selector === cause.target)?.index ?? -1);
    // Where the box is was worked out and not seen, or it is a guess which box it is: another answer can look the same.
    if (t.unit !== "css-px" || (clears(t) && !cause.ambiguous && !g?.inferred)) return true;
    // An edge that was right and is wrong with the change: something else moved the rest.
    const edges = (b: Rect) => [b.x, b.y, b.x + b.width, b.y + b.height];
    for (const s of seen) {
      const at = tried?.elements.find((e) => e.selector === s.el.selector);
      if (!at) continue;
      const [want, had, has] = [edges(s.then), edges(s.now), edges(at.layout?.box ?? at.box)];
      if (want.some((v, i) => Math.abs(v - had[i]) <= TOL && Math.abs(v - has[i]) > TOL + 1)) return false;
    }
    const at = g && shots.get(t.id)?.shot.elements.find((e) => e.selector === g.el.selector);
    return !cause.ambiguous && t.errorAfter <= Math.max(2 * TOL, 0.35 * t.errorBefore) && (!g || !at || edgeError(at.layout?.box ?? at.box, g.then) <= TOL + 1);
  };
  for (const item of queue) {
    if (!stable || trials.length >= maxTrials + own.length) break;
    // The first cause with a change that explains the differences is the one to report. Its own candidates still compete.
    if (winnerCause && item.cause !== winnerCause) break;
    // The same edit on fewer elements is no rival of one that already explains the differences.
    if (winnerCause && trials.some((t) => t.verdict === "supported" && causeOf.get(t) === item.cause && item.change.every((c) => t.change.css[c.property] === c.value && t.change.selectors.includes(c.selector)))) continue;
    if (spent()) {
      incomplete = true;
      notes.push(`Stopped after ${Math.round(budget / 1000)} s; not every candidate was tried.`);
      break;
    }
    const css = Object.fromEntries(item.change.map((c) => [c.property, c.value]));
    const selectors = [...new Set(item.change.map((c) => c.selector))];
    const id = `t${trials.length + 1}`;
    // How something is painted does not show in where the boxes are.
    const geometric = measured && !item.change.every((c) => /color$|radius$|^opacity$|-style$/.test(c.property));
    const trial: Trial = {
      id,
      change: { selectors, css },
      why: item.why,
      errorBefore: round2(geometric ? errorOf(page) : before.diffPixels),
      errorAfter: 0,
      unit: geometric ? "css-px" : "changed-pixels",
      changedPixelsBefore: before.diffPixels,
      changedPixelsAfter: 0,
      guards: [],
      verdict: "not-run",
    };
    trials.push(trial);
    causeOf.set(trial, item.cause);
    try {
      const shot = await take({ width, height }, item.change);
      const after = await compare(shot);
      trial.changedPixelsAfter = after.diffPixels;
      trial.errorAfter = round2(geometric ? errorOf(shot) : after.diffPixels);
      shots.set(id, { shot, findings: after.findings, places: after.places, left: measure(shot) });
      trial.guards = [
        guardVisible(page, shot, item.change),
        guardOverflow(page, shot, width),
        ...guardProtected(page, shot, o.protect ?? []),
        guardPixels(before.diffPixels, after.diffPixels, noise),
      ];
      let floor = geometric ? TOL : noise;
      if (!geometric && Math.abs(trial.errorBefore - trial.errorAfter) <= noise) {
        // White on a very light grey: below what counts as a changed pixel, so it is counted more finely.
        const fine = (s: Shot) => changedPixels(plan, covered(s.image, o.masks), FAINT);
        [trial.errorBefore, trial.errorAfter, floor] = [fine(page), fine(shot), faintNoise];
      }
      let better = trial.errorBefore - trial.errorAfter > floor;
      // What it changes may not be a box that could be measured: then the picture decides.
      if (!better && geometric && before.diffPixels - after.diffPixels > Math.max(2 * noise, 20)) {
        [trial.unit, trial.errorBefore, trial.errorAfter, better] = ["changed-pixels", before.diffPixels, after.diffPixels, true];
      }
      // A flat colour on a pattern gets a few edge pixels right by chance. That explains nothing.
      if (better && item.change.every((c) => /color$|^opacity$/.test(c.property)) && !winsWhereItPaints(plan, page, shot, selectors, o.masks)) better = false;
      const failed = () => trial.guards.find((g) => g.verdict !== "pass");
      if (!better) {
        trial.verdict = "no-improvement";
        trial.reason = `The error stays at ${trial.errorAfter} ${unitName(trial.unit)} (was ${trial.errorBefore}).`;
        continue;
      }
      if (!failed()) {
        for (const w of o.controls ?? defaultControls(item.change, page, width)) {
          let narrow = control.get(w);
          if (!narrow) control.set(w, (narrow = await take({ width: w, height })));
          const seen = guardControl(narrow, await take({ width: w, height }, item.change), w, o.protect ?? [], item.change);
          // A page that was never made for that window says little against the change there: then it stays open.
          if (!o.controls && narrow.overflowX > 0.1 * w && seen.some((g) => g.verdict !== "pass")) {
            const note = `At ${w} px the page is ${Math.round(narrow.overflowX)} px wider than the window as it is, so changes could not be checked at that width.`;
            if (!notes.includes(note)) notes.push(note);
            unchecked.add(trial);
            continue;
          }
          trial.guards.push(...seen);
        }
      }
      const bad = failed();
      trial.verdict = combineRequired(trial.guards.map((g) => g.verdict)) === "pass" ? "supported" : "rejected";
      if (bad) trial.reason = bad.detail;
      if (trial.verdict !== "supported" || !item.cause) continue;
      if (onlyRoom(trial)) {
        trial.verdict = "rejected";
        trial.reason = "It only makes room where an item is missing, and the item is still missing.";
        continue;
      }
      // The first cause cannot be tested (a missing element, say). A lower one that only helps would hide it.
      if (!causes[0].candidates.length && !clears(trial)) {
        trial.verdict = "rejected";
        trial.reason = `It helps with a part only (${trial.errorBefore} to ${trial.errorAfter} ${unitName(trial.unit)}), and a difference that no single change can test comes before it.`;
      } else if (settles(trial, item.cause)) winnerCause ??= item.cause;
      else if (!helped || trial.changedPixelsAfter < 0.8 * helped.left) helped = { cause: item.cause, left: trial.changedPixelsAfter };
    } catch (err) {
      trial.reason = err instanceof Error ? err.message.split("\n")[0] : String(err);
      trial.verdict = err instanceof NotTriedError ? "not-run" : "rejected";
    }
  }

  winnerCause ??= helped?.cause;
  // Another cause can have a change that helps a little too: it is not a rival of the one reported.
  const supported = trials.filter((t) => t.verdict === "supported" && (!causeOf.get(t) || causeOf.get(t) === winnerCause)).sort((a, b) => a.errorAfter - b.errorAfter || Object.keys(a.change.css).length - Object.keys(b.change.css).length);
  // A change the caller asked for that holds is the one answered about. What else differs with it, also
  // where a change worked out here would do better, is then told under "remaining".
  const best = supported.find((t) => t.why === "asked for") ?? supported[0];
  const cause = winnerCause ?? causes[0];
  const floorOf = (t: Trial) => (t.unit === "css-px" ? TOL : noise);
  const partly = !!best && best.why !== "asked for" && !settles(best, winnerCause);
  if (partly) notes.push("The best change explains only part of the differences, or which box it is about is not certain. Treat it as a hint.");
  const ties = best ? supported.filter((t) => t !== best && Math.abs(t.errorAfter - best.errorAfter) <= floorOf(best)) : [];
  const after = best && shots.get(best.id);
  // What stays is told with the numbers an inspection of the changed page would give.
  const stays = after ? asInspected(after.findings, explained(reference, after.shot.image, { masks: o.masks, elements: after.shot.elements, pageColors: after.shot.result.pageColors }, after.findings, after.places)) : [];
  const remainingCauses = after ? relevant(allCauses(after.shot.elements, after.left, stays), scope, after.shot.elements) : [];
  const beforeGroups = groupFindings(before.findings).filter((g) => g.group.severity !== "low");
  const stillThere = new Set(after ? groupFindings(after.findings).filter((g) => g.group.severity !== "low").map((g) => g.group.id) : []);

  const evidence: string[] = [];
  const target = cause && now.geo.get(page.elements.find((e) => e.selector === cause.target)?.index ?? -1);
  const targetBox = target ? unionOf([target.now, target.then]) : (page.located[0]?.box ?? page.elements.find((e) => e.selector === cause?.target)?.box);
  if (cause && targetBox) {
    evidence.push(
      await saveEvidence(
        outDir,
        `debug-${cause.kind}`,
        await sideBySide(
          [
            { label: `Page now (${width} px window)`, image: page.image, marks: target ? [{ box: target.now }] : undefined },
            { label: "Design", image: reference, marks: target ? [{ box: target.then, color: "#16a34a" }] : undefined },
            ...(after ? [{ label: `Trial, not saved: ${cssText(best.change.css)}`, image: after.shot.image }] : []),
          ],
          targetBox,
        ),
      ),
    );
  }
  // The clearest failed idea is worth a picture too: it shows why the simple fix is not enough.
  const brokenAt = (t: Trial) => t.guards.flatMap((g) => (g.verdict === "fail" ? Number(/^width-(\d+)/.exec(g.id)?.[1]) : [])).find((w) => w !== width && control.has(w));
  const failedControl = trials.find((t) => t.verdict === "rejected" && brokenAt(t) !== undefined);
  if (failedControl) {
    const w = brokenAt(failedControl) as number;
    const change = failedControl.change;
    const shot = await take({ width: w, height }, Object.entries(change.css).flatMap(([property, value]) => change.selectors.map((selector) => ({ selector, property, value })))).catch(() => undefined);
    if (shot) {
      evidence.push(
        await saveEvidence(
          outDir,
          "debug-counterexample",
          await sideBySide([{ label: `Page now at ${w} px`, image: control.get(w)!.image }, { label: `Rejected at ${w} px: ${cssText(change.css)}`, image: shot.image }], { x: 0, y: 0, width: w, height }),
        ),
      );
    }
  }

  // A change the caller asked for is told as that change: what was worked out from the boxes may be about
  // another property, and would read as if it were the answer.
  const asked = best?.why === "asked for" ? best : undefined;
  const clean = before.findings.every((f) => f.severity === "low");
  const result: DebugResult = {
    execution: incomplete ? "incomplete" : "complete",
    currentVerdict: clean && !causes.length ? "pass" : "fail",
    matchRatio: Number(before.matchRatio.toFixed(4)),
    measuredBoxes: seen.length,
    ...(asked
      ? {
          primary: {
            target: asked.change.selectors[0],
            kind: "asked",
            summary: `Your change holds: ${asked.change.selectors[0]} { ${cssText(asked.change.css)} }. ${asked.unit === "css-px" ? "Box error" : "Changed pixels"}: ${asked.errorBefore} before, ${asked.errorAfter} with it.`,
            observation: {},
            explanation: "likely",
            trial: asked.change,
            alternatives: ties.map((t) => cssText(t.change.css)),
          },
        }
      : cause
      ? {
          primary: {
            target: cause.target,
            kind: cause.kind,
            summary: cause.summary,
            observation: cause.observation,
            explanation: best ? (ties.length ? "unresolved" : partly || unchecked.has(best) ? "likely" : "trial-supported") : cause.candidates.length ? "likely" : "unresolved",
            ...(best ? { trial: best.change } : {}),
            alternatives: ties.map((t) => cssText(t.change.css)),
            ...(cause.uncertainty ? { uncertainty: cause.uncertainty } : {}),
          },
        }
      : {}),
    trials,
    remaining: remainingCauses.map(({ target: t, kind, summary }) => ({ target: t, kind, summary })),
    explained: after ? beforeGroups.filter((g) => !stillThere.has(g.group.id)).map((g) => g.group.id) : [],
    // With the caller's own change told, the causes worked out here are all others: those still there.
    otherCauses: asked ? remainingCauses.length : Math.max(0, causes.length - (cause ? 1 : 0)),
    evidence,
    notes,
    next: nextStep(cause, best, ties, trials, clean, remainingCauses.length, partly),
  };
  return { result, ...(after ? { after: after.findings, applied: after.shot.result.applied } : {}) };
}

const unitName = (u: Trial["unit"]): string => (u === "css-px" ? "px of box error" : "changed pixels");
export const cssText = (css: Record<string, string>): string => Object.entries(css).map(([k, v]) => `${k}: ${v}`).join("; ");

function nextStep(cause: Cause | undefined, best: Trial | undefined, ties: Trial[], trials: Trial[], clean: boolean, left: number, partly: boolean): string {
  if (!cause && !best) return clean ? "Nothing to debug: the page matches the design at this size." : "No box or value could be tied to one cause. Look at the ordinary findings, or pass a selector to look closer.";
  if (ties.length) return "Several changes fit equally well at the tested widths. Check how the source sets this value, or give a design image at another width.";
  if (best && partly) return "The best change helps but does not explain everything. Read the source of that part before editing.";
  if (best) return `Make this change where the source defines it, then inspect again: the trial was not saved.${left ? " Then debug the rest: other mistakes remain." : ""}`;
  if (!trials.length) return cause?.candidates.length ? "Nothing was tried yet. Allow trials to test the likely change." : `No single change can be tested. ${cause?.uncertainty ?? ""}`.trim();
  return "No tested change held. Read why each one failed before editing.";
}

function allCauses(elements: DomElement[], m: { geo: Map<number, Geometry>; counts: ReturnType<typeof matchPaint>["counts"] }, findings: readonly Finding[]): Cause[] {
  const boxes = findCauses(elements, m.geo, m.counts);
  // Ordinary findings stand in where boxes show nothing: a text size, a colour, a width of unpainted content.
  const bySelector = new Map(elements.map((e) => [e.selector, e]));
  const covered = (f: Finding) => {
    const e = bySelector.get(f.element ?? "");
    return !e || boxes.some((c) => c.kind !== "background-color" && related(elements, bySelector.get(c.target), e)) || boxes.some((c) => c.target === f.element && c.kind === f.property);
  };
  // Boxes with a change to test lead. Without one, the ordinary findings say more: they also read text.
  const testable = boxes.filter((c) => c.candidates.length);
  const strong = testable.filter((c) => c.kind !== "background-color");
  const extra = findings
    .filter((f) => f.severity !== "low" && (strong.length ? !covered(f) || isPaint(f) : true))
    .map((f) => causeFromFinding(f, elements))
    .filter((c) => !boxes.some((b) => b.target === c.target && c.candidates[0]?.property === b.kind));
  return [...strong, ...extra, ...testable.filter((c) => !strong.includes(c)), ...boxes.filter((c) => !c.candidates.length)];
}

/**
 * The findings with the numbers the inspection gives for the same box and property. It counts what the
 * first comparison does not, such as items that are narrower as well, and one gap has to have one value
 * in every tool. Only a finding that names the same things takes them, and it keeps its own weight.
 */
export function asInspected(findings: readonly Finding[], inspected: readonly Finding[]): Finding[] {
  const names = (f: Finding) => f.expected.match(/[a-z][a-z -]*(?= ≈)/gi)?.join();
  return findings.map((f) => {
    const named = f.element && f.property ? names(f) : undefined;
    const told = named && inspected.find((p) => p.element === f.element && p.category === f.category && p.property === f.property && names(p) === named);
    return told ? { ...f, expected: told.expected, actual: told.actual } : f;
  });
}

/** How many problems of the inspection are looked at before the causes read from the boxes alone. */
const LEADS = 3;
/** The share of the changed pixels that may be left when a change is said to explain the picture. */
const CLEARED = 0.1;

/**
 * The causes in the order of the inspection's own answer: what it puts first is tried first. A cause
 * that the boxes give as well keeps its own, more exact wording and candidates.
 */
function inOrder(boxes: Cause[], passive: readonly Finding[], elements: readonly DomElement[]): Cause[] {
  const big = passive.filter((f) => f.severity !== "low");
  const groups = groupFindings(big).map((g) => g.members).sort((a, b) => big.indexOf(a[0]) - big.indexOf(b[0])).slice(0, LEADS);
  const same = (c: Cause, lead: Cause): boolean => {
    const [a, b] = [c.candidates[0]?.property, lead.candidates[0]?.property].map((p) => p?.replace(/^(?:max-|min-)?width$|^flex-basis$/, "width").replace(/^(?:row|column)-/, "").replace(/^padding.*/, "padding"));
    return c.target === lead.target && (a === b || (!b && c.kind === "missing-or-extra"));
  };
  const first: Cause[] = [];
  for (const g of groups) {
    const lead = causeFromLead(g, elements);
    if (hugsText(elements.find((e) => e.selector === lead.target), lead)) continue;
    const known = boxes.find((c) => same(c, lead));
    // One edit of a shared rule tells more than the same edit on the first of its elements. Where the
    // boxes leave open what it is, a good trial of this reading would hide that.
    const cause = known && !(lead.candidates[0]?.selectors.length > (known.candidates[0]?.selectors.length ?? 0)) ? known : lead;
    if (!first.includes(cause)) first.push(cause);
  }
  // One that no change can test says no more than that something is off there: what can be tried tells more.
  const untried = first.filter((c) => !c.candidates.length && c.observation.category !== "missing-element" && c.observation.category !== "unexpected-element" && c.kind !== "missing-or-extra");
  const lead = first.filter((c) => !untried.includes(c));
  return [...lead, ...boxes.filter((c) => !first.includes(c) && !lead.some((l) => same(c, l))), ...untried];
}

/** A button or label as wide as its own words looks the same with another width, padding or font: a trial cannot tell which it is. */
function hugsText(e: DomElement | undefined, lead: Cause): boolean {
  const l = e?.layout;
  if (!e?.text || !e.isLeaf || !l || !/^(padding(-.*)?|font-size)$/.test(lead.candidates[0]?.property ?? "")) return false;
  return e.tag === "button" || /^inline/.test(l.display);
}

/** What a length of an element is now, in px. */
function lengthOf(e: DomElement, property: string): number | undefined {
  const l = e.layout;
  if (!l) return undefined;
  const [, kind, side] = /^(padding|margin)-(top|right|bottom|left)$/.exec(property) ?? [];
  if (kind) return (kind === "padding" ? l.padding : l.margin)[["top", "right", "bottom", "left"].indexOf(side)];
  return property === "row-gap" ? l.rowGap : property === "column-gap" ? l.columnGap : /^(min-|max-)?height$/.test(property) ? l.box.height : /^((min-|max-)?width|flex-basis)$/.test(property) ? l.box.width : undefined;
}

/** Colours do not follow from a layout cause. */
const isPaint = (f: Finding): boolean => f.property === "color" || f.property === "background-color";

/** True when `e` is `anc` or inside it. */
function related(elements: readonly DomElement[], anc: DomElement | undefined, e: DomElement): boolean {
  if (!anc) return false;
  const byIndex = new Map(elements.map((x) => [x.index, x]));
  for (let p: DomElement | undefined = e; p; p = byIndex.get(p.parent)) if (p === anc) return true;
  return false;
}

/** The snapshot element at a box: the deepest one with that size and place. */
function scopeOf(elements: readonly DomElement[], box: Rect | undefined): DomElement | undefined {
  if (!box) return undefined;
  return elements.filter((e) => edgeError(e.layout?.box ?? e.box, box) <= 1).sort((a, b) => b.depth - a.depth)[0];
}

/** With a scope: causes inside it, and causes on an ancestor that also move it. */
function relevant(causes: Cause[], scope: DomElement | undefined, elements: readonly DomElement[]): Cause[] {
  if (!scope) return causes;
  const here = elements.find((e) => e.selector === scope.selector);
  if (!here) return causes;
  const at = (c: Cause) => elements.find((e) => e.selector === c.target);
  return causes.filter((c) => {
    const t = at(c);
    return t && (related(elements, here, t) || related(elements, t, here));
  });
}

/** Widths where a change could go wrong: under the size it sets or the size it replaces. */
function defaultControls(change: readonly StyleOverride[], page: Shot, width: number): number[] {
  // Only paint cannot break a layout.
  if (change.every((c) => /color$|^border(-\w+)?-style$|radius$|^font-style$/.test(c.property))) return [];
  const target = page.elements.find((e) => e.selector === change[0].selector);
  const values = change.flatMap((c) => [...c.value.matchAll(/(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])));
  const from = Math.min(width, target?.box.width ?? width, ...values.filter((v) => v >= 320));
  const w = Math.max(320, Math.round((from * 0.8) / 10) * 10);
  return w < width ? [w] : [];
}

/** Sum of the channel differences from which a pixel counts as changed, and the finer one for faint colours. */
const CHANGED = 24;
const FAINT = 6;

function changedPixels(a: RawImage, b: RawImage, over = CHANGED): number {
  // A full page is often not as high as the design: what only one of them has counts as changed.
  const [width, height] = [Math.min(a.width, b.width), Math.min(a.height, b.height)];
  let n = a.width * a.height + b.width * b.height - 2 * width * height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [i, j] = [(y * a.width + x) * 4, (y * b.width + x) * 4];
      if (Math.abs(a.data[i] - b.data[j]) + Math.abs(a.data[i + 1] - b.data[j + 1]) + Math.abs(a.data[i + 2] - b.data[j + 2]) > over) n++;
    }
  }
  return n;
}

/** The least part of the wrong pixels in its own box that a colour has to put right. */
const LEAST_WIN = 0.01;

function winsWhereItPaints(design: RawImage, page: Shot, trial: Shot, selectors: readonly string[], masks?: Rect[]): boolean {
  const [was, is] = [covered(page.image, masks), covered(trial.image, masks)];
  let [before, after] = [0, 0];
  for (const e of page.elements.filter((x) => selectors.includes(x.selector))) {
    const area = e.box.width * e.box.height;
    before += (regionChange(design, was, e.box) ?? 0) * area;
    after += (regionChange(design, is, e.box) ?? 0) * area;
  }
  // Nothing to win inside: what it changes lies outside its box, or is too faint to count here.
  return before === 0 || before - after > LEAST_WIN * before || before === after;
}

function sameLayout(a: readonly DomElement[], b: readonly DomElement[]): boolean {
  return a.length === b.length && a.every((e, i) => e.selector === b[i].selector && edgeError(e.box, b[i].box) <= 1);
}

/** Nothing that was visible may disappear: hiding a part also makes a difference go away. */
function guardVisible(page: Shot, trial: Shot, change: readonly StyleOverride[]): Check {
  const id = "nothing-hidden";
  const faint = change.find((c) => c.property === "opacity" && !(parseFloat(c.value) >= 0.5));
  if (faint) return { id, verdict: "fail", detail: `It makes ${faint.selector} nearly invisible.` };
  const [was, is] = [visibleShare(page), visibleShare(trial)];
  const gone = page.elements.filter((e) => !is.has(e.selector));
  if (gone.length) return { id, verdict: "fail", detail: `${gone.length} visible element${gone.length > 1 ? "s" : ""} disappeared (first: ${gone[0].selector}).` };
  // Pushed out of the window or behind a clipping edge, though still on the page.
  const less = [...was].find(([s, share]) => share > 0.1 && (is.get(s) as number) < share - 0.1);
  if (less) return { id, verdict: "fail", detail: `Less of ${less[0]} can be seen (${Math.round((is.get(less[0]) as number) * 100)}%, was ${Math.round(less[1] * 100)}%).` };
  return { id, verdict: "pass", detail: "Everything that was visible still is." };
}

/**
 * The share of each element that a person can get to see: not past the left or top of the page, which
 * cannot be scrolled to, and not cut off by a box around it. Past the right edge is guardOverflow's part.
 */
export function visibleShare(s: { elements: readonly DomElement[] }): Map<string, number> {
  const byIndex = new Map(s.elements.map((e) => [e.index, e]));
  const out = new Map<string, number>();
  for (const e of s.elements) {
    const b = e.layout?.box ?? e.box;
    let [l, t, r, bt] = [Math.max(0, b.x), Math.max(0, b.y), b.x + b.width, b.y + b.height];
    for (let p = byIndex.get(e.parent); p; p = byIndex.get(p.parent)) {
      const c = p.layout;
      if (!c?.clips || c.scrolls) continue;
      [l, t, r, bt] = [Math.max(l, c.box.x), Math.max(t, c.box.y), Math.min(r, c.box.x + c.box.width), Math.min(bt, c.box.y + c.box.height)];
    }
    out.set(e.selector, (Math.max(0, r - l) * Math.max(0, bt - t)) / Math.max(1, b.width * b.height));
  }
  return out;
}

function guardOverflow(page: Shot, trial: Shot, width: number): Check {
  const id = `width-${width}`;
  // Content that no longer fits its box is cut off there, or lies over what comes next. Boxes that
  // scroll, and text that ends in an ellipsis, are meant to hold more than they show.
  const cut = (s: Shot) => new Map(s.elements.filter((e) => e.layout && !e.layout.scrolls && !e.layout.ellipsis).map((e) => [e.selector, e.layout!.overflowX + e.layout!.overflowY]));
  const was = cut(page);
  const more = [...cut(trial)].find(([s, n]) => was.has(s) && n > (was.get(s) as number) + 2);
  if (trial.overflowX > page.overflowX + 1) return { id, verdict: "fail", detail: `At ${width} px the page becomes ${Math.round(trial.overflowX)} px wider than the window.` };
  if (more) return { id, verdict: "fail", detail: `At ${width} px, content of ${more[0]} no longer fits by ${Math.round(more[1])} px.` };
  return { id, verdict: "pass", detail: `At ${width} px nothing new is cut off or scrolls sideways.` };
}

function guardProtected(page: Shot, trial: Shot, protect: readonly string[]): Check[] {
  return protect.map((selector): Check => {
    const id = "protected";
    const a = page.located.find((l) => l.selector === selector);
    const b = trial.located.find((l) => l.selector === selector);
    if (!a?.box) return { id, verdict: "unknown", detail: `${selector} is not visible, so it cannot be protected.` };
    if (!b?.box) return { id, verdict: "fail", detail: `${selector} disappeared.` };
    const moved = edgeError(a.box, b.box);
    if (moved > 1) return { id, verdict: "fail", detail: `${selector} moved or changed size by ${round2(moved)} px.` };
    const px = regionChange(page.image, trial.image, a.box);
    if (px === undefined) return { id, verdict: "unknown", detail: `${selector} lies outside the window, so its look cannot be compared. Use a taller window.` };
    return px > 0.005
      ? { id, verdict: "fail", detail: `${selector} looks different (${(px * 100).toFixed(1)}% of its pixels).` }
      : { id, verdict: "pass", detail: `${selector} did not change.` };
  });
}

/** Whether a box is as wide as its text and padding: then its width is most likely not set anywhere. */
function snug(img: RawImage, el: DomElement): boolean {
  const [bt, br, bb, bl] = el.layout?.border ?? [0, 0, 0, 0];
  const [pt, pr, pb, pl] = el.layout?.padding ?? [0, 0, 0, 0];
  const [x0, x1] = [Math.ceil(el.box.x + bl + pl), Math.min(img.width, Math.floor(el.box.x + el.box.width - br - pr))];
  const [y0, y1] = [Math.ceil(el.box.y + bt + pt), Math.min(img.height, Math.floor(el.box.y + el.box.height - bb - pb))];
  const ink = (x: number): boolean => {
    for (let y = y0 + 1; y < y1; y++) for (let c = 0; c < 3; c++) if (Math.abs(img.data[(y * img.width + x) * 4 + c] - img.data[((y - 1) * img.width + x) * 4 + c]) > 24) return true;
    return false;
  };
  let [l, r] = [x0, x1 - 1];
  while (l < r && !ink(l)) l++;
  while (r > l && !ink(r)) r--;
  return l - x0 + (x1 - 1 - r) <= 6;
}

/** The area of a box that lies in both pictures. */
function shared(a: RawImage, b: RawImage, box: Rect): Rect | undefined {
  const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
  const width = Math.min(a.width, b.width, Math.ceil(box.x + box.width)) - x, height = Math.min(a.height, b.height, Math.ceil(box.y + box.height)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

/** How far each pixel of an area is from its most common colour, 0 to 1: the letters, whatever their colour. */
function letters(img: RawImage, { x, y, width: w, height: h }: Rect): Float32Array {
  const at = (i: number) => ((y + Math.floor(i / w)) * img.width + x + (i % w)) * 4;
  const count = new Map<number, number>();
  for (let i = 0; i < w * h; i++) { const k = at(i), c = (img.data[k] << 16) | (img.data[k + 1] << 8) | img.data[k + 2]; count.set(c, (count.get(c) ?? 0) + 1); }
  const bg = [...count].reduce((m, c) => (c[1] > m[1] ? c : m))[0];
  const far = Float32Array.from({ length: w * h }, (_, i) => { const k = at(i); return Math.abs(img.data[k] - (bg >> 16)) + Math.abs(img.data[k + 1] - ((bg >> 8) & 255)) + Math.abs(img.data[k + 2] - (bg & 255)); });
  const most = far.reduce((m, v) => Math.max(m, v), 0);
  return most > 30 ? far.map((v) => v / most) : far.fill(0);
}

/** Pixels of the letters in a box that are not the same in both pictures, whatever the colours. */
function lettersOff(a: RawImage, b: RawImage, box: Rect): number {
  const r = shared(a, b, box);
  if (!r) return 0;
  const [p, q] = [letters(a, r), letters(b, r)];
  let n = 0;
  for (let i = 0; i < p.length; i++) if (Math.abs(p[i] - q[i]) > 0.2) n++;
  return n;
}

/** Whether the same letters are written in a box of both pictures, give or take a pixel and whatever their colour. */
export function sameWriting(a: RawImage, b: RawImage, box: Rect): boolean {
  const r = shared(a, b, box);
  if (!r) return true;
  const { width: w, height: h } = r;
  const [p, q] = [a, b].map((img) => letters(img, r).map((v) => (v > 0.5 ? 1 : 0)));
  const held = (m: Float32Array, n: Float32Array): [number, number] => {
    let [of, near] = [0, 0];
    for (let i = 0; i < m.length; i++) {
      if (!m[i]) continue;
      of++;
      const [x, y] = [i % w, Math.floor(i / w)];
      search: for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) if (n[v * w + u]) { near++; break search; }
    }
    return [of, near];
  };
  const [[n1, k1], [n2, k2]] = [held(p, q), held(q, p)];
  return k1 >= 0.95 * n1 && k2 >= 0.95 * n2 && Math.min(n1, n2) >= 0.7 * Math.max(n1, n2);
}

/** Share of a box's pixels that differ between two images. Undefined when none of it is in the picture. */
export function regionChange(a: RawImage, b: RawImage, box: Rect): number | undefined {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(a.width, b.width, Math.ceil(box.x + box.width));
  const y1 = Math.min(a.height, b.height, Math.ceil(box.y + box.height));
  let n = 0;
  let all = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * a.width + x) * 4;
      const j = (y * b.width + x) * 4;
      all++;
      if (Math.abs(a.data[i] - b.data[j]) + Math.abs(a.data[i + 1] - b.data[j + 1]) + Math.abs(a.data[i + 2] - b.data[j + 2]) > 24) n++;
    }
  }
  return all ? n / all : undefined;
}

function guardPixels(before: number, after: number, noise: number): Check {
  return after > before + noise
    ? { id: "picture-closer", verdict: "fail", detail: `The picture as a whole moves away from the design (${before} to ${after} changed pixels).` }
    : { id: "picture-closer", verdict: "pass", detail: `Changed pixels go from ${before} to ${after}.` };
}

/** The same change at another window width: it may not hide, cut off or push anything there. */
function guardControl(page: Shot, trial: Shot, width: number, protect: readonly string[], change: readonly StyleOverride[]): Check[] {
  const overflow = guardOverflow(page, trial, width);
  const visible = guardVisible(page, trial, change);
  // A part the page hides at this width anyway has nothing to protect here.
  const shownIn = (sel: string) => [page, trial].some((s) => s.located.some((l) => l.selector === sel && l.box));
  const checks: Check[] = [overflow.verdict === "fail" ? overflow : visible.verdict === "fail" ? { ...visible, id: `width-${width}`, detail: `At ${width} px: ${visible.detail}` } : overflow];
  return [...checks, ...guardProtected(page, trial, protect.filter(shownIn)).map((c) => ({ ...c, id: `width-${width}-protected`, detail: `At ${width} px: ${c.detail}` }))];
}

const NTH = /:nth-of-type\((\d+)\)/g;

/**
 * The sentences of what is left, with one that is true of like siblings said once: on the first of
 * them, with the positions of the others. So many copies do not push another mistake out of the reply.
 */
function folded(left: DebugResult["remaining"]): string[] {
  const groups: { first: DebugResult["remaining"][number]; at: number; others: string[] }[] = [];
  const byText = new Map<string, typeof groups>();
  for (const x of left) {
    const key = x.summary.replace(NTH, "");
    const own = [...x.target.matchAll(NTH)].map((m) => m[1]);
    // The positions of the others are written where the sentence names the first: one that does not
    // name its element cannot take them, and the others would be lost.
    if (!x.summary.includes(x.target)) {
      groups.push({ first: x, at: -1, others: [] });
      continue;
    }
    const alike = byText.get(key) ?? [];
    byText.set(key, alike);
    // Alike means: the selectors differ in one position, the same one for the whole group.
    const joined = alike.some((g) => {
      const its = [...g.first.target.matchAll(NTH)].map((m) => m[1]);
      const differ = own.flatMap((n, i) => (n === its[i] ? [] : [i]));
      if (its.length !== own.length || differ.length !== 1 || (g.others.length && differ[0] !== g.at)) return false;
      g.at = differ[0];
      g.others.push(own[g.at]);
      return true;
    });
    if (joined) continue;
    const group = { first: x, at: -1, others: [] as string[] };
    alike.push(group);
    groups.push(group);
  }
  return groups.map(({ first, at, others }) => {
    if (!others.length) return first.summary;
    const parts = [...first.target.matchAll(NTH)];
    // The last step of the selector needs no name; one further up does.
    const step = first.target.slice(0, parts[at].index).split(/\s*>+\s*/).pop()!.split(/[.:#[]/)[0];
    const name = parts[at].index! + parts[at][0].length === first.target.length ? "" : `${step} `;
    const more = others.length > 8 ? ` and ${others.length - 8} more` : "";
    return first.summary.replace(first.target, () => `${first.target} (also ${name}nth ${others.slice(0, 8).join(", ")}${more})`);
  });
}

/** The result as an agent gets it: the answer, what was ruled out and why, and ids for the rest. */
export function compactDebug(r: DebugResult): Record<string, unknown> {
  const p = r.primary;
  const best = r.trials.find((t) => t.verdict === "supported" && p?.trial === t.change);
  const at = (t: Trial) => t.change.selectors.length > 1 ? [t.change.selectors[0], `+${t.change.selectors.length - 1} like it`] : t.change.selectors;
  return {
    phase: r.trials.length ? "trial" : "measure",
    execution: r.execution,
    currentVerdict: r.currentVerdict,
    // Said every time: a good trial is easily taken for a finished fix.
    sourceChanged: false,
    ...(p
      ? {
          primary: {
            target: p.target,
            summary: p.summary,
            observation: p.observation,
            explanation: p.explanation,
            ...(best
              ? { trial: { selectors: at(best), css: best.change.css, error: [best.errorBefore, best.errorAfter], unit: best.unit, held: best.guards.map((g) => g.id) } }
              : {}),
            ...(p.alternatives.length ? { alternatives: p.alternatives } : {}),
            ...(p.uncertainty ? { uncertainty: p.uncertainty } : {}),
          },
        }
      : {}),
    ...(r.trials.some((t) => t.verdict === "not-run") ? { untried: r.trials.filter((t) => t.verdict === "not-run").map((t) => ({ css: t.change.css, on: at(t)[0], why: t.reason ?? t.verdict })) } : {}),
    ...(r.trials.some((t) => t !== best && t.verdict !== "not-run") ? { rejected: r.trials.filter((t) => t.verdict !== "supported" && t.verdict !== "not-run").map((t) => ({ css: t.change.css, on: at(t)[0], why: t.reason ?? t.verdict })) } : {}),
    ...(r.remaining.length ? { remaining: folded(r.remaining).slice(0, 6) } : {}),
    ...(r.explained.length ? { explains: r.explained.slice(0, 12) } : {}),
    evidence: r.evidence,
    ...(r.notes.length ? { notes: r.notes } : {}),
    next: r.next,
  };
}
