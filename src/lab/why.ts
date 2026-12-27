// "Why": goes back to one finding (or one element), and shows what is around it and what is connected.
// The layout tells what could affect it. Only a trial in a throwaway page shows what does move, and
// even that is one observation: it never proves that nothing else could be the reason.
import { InputError, NotTriedError, type StyleOverride } from "../capture.js";
import { saveEvidence, sideBySide } from "../checks/evidence.js";
import { checkOverride, regionChange } from "../checks/debug.js";
import { boxOf, layoutProblems, type CheckContext } from "../checks/page.js";
import { round2, unionOf, type Check, type Verdict } from "../checks/verdict.js";
import { loadImage } from "../compare.js";
import { LAYOUT, slug, stillId } from "../front/checks-of.js";
import { adHocPart, loadPart, type LoadedPart } from "../front/part.js";
import { action, ask, type FrontResult } from "../front/result.js";
import { findRun, type Run } from "../front/runs.js";
import { COMMAND, cssText, type CssChange, type FrontKind, type SpecOf } from "../front/specs.js";
import { loadInput } from "../inspect.js";
import type { DomElement, Rect } from "../types.js";
import { Experiment, labelOf, OutOfBudget, sameSight, stillThere, type Conditions, type Sight } from "./experiment.js";
import { boxIn, doesTo, drawMap, groupMoves, linksAround, movesOf, ownFaults, pathOf, roomIn, sameAddress, sameBoxes, sharing, walk, whereOf, WINDOW, type Entry, type Fact, type Group, type Link, type Own, type Where } from "./map.js";
import { around, neighbours, severalOf } from "./preview.js";

type Spec = SpecOf<"why">;
interface Finding { id: string; said: string; where: Where; run: Run }
interface About { part: LoadedPart; at: Conditions; selector?: string; finding?: Finding; changed: boolean }

export async function why(ctx: CheckContext, s: Spec): Promise<FrontResult> {
  const about = await aboutWhat(ctx, s);
  if ("headline" in about) return about;
  const { part, at, finding } = about;
  const check = finding && (finding.where.check ?? finding.id.split("@")[0]);
  const behaves = part.part.checks.some((c) => c.id === check);
  const e = await Experiment.start(ctx, part, { uses: { css: true, play: behaves || !!at.state || !!(at.scenario && at.scenario !== "normal") }, budget: "standard" });
  try {
    // A preview of a page sets its rule on every element the rule names. Several are not one part.
    if (!part.key && at.css?.length && !s.selector && (await severalOf(e, at, [part.part.target])).size) part.part.target = "body";
    return await explain(ctx, s, e, about, check);
  } catch (err) {
    if (err instanceof NotTriedError) return ask("input", `The change could not be tried: ${err.message}`);
    if (err instanceof OutOfBudget) return { verdict: "unknown", headline: `This took too long, so nothing is concluded. ${err.message}`, checks: [], part };
    throw err;
  }
}

/** Which page, which element and which conditions: from the words of the caller, or from an earlier result. */
async function aboutWhat(ctx: CheckContext, s: Spec): Promise<About | FrontResult> {
  if (s.part && s.url) throw new InputError("Name a part or a page, not both: the part file already says where the part is.");
  const more = { ...(s.state ? { state: s.state } : {}), ...(s.scenario ? { scenario: s.scenario } : {}) };
  if (!s.run && !s.finding && (s.part || s.url)) {
    const part = s.part ? await loadPart(ctx, s.part) : adHocPart({ url: s.url!, selector: s.selector, width: s.width });
    return { part, at: { width: s.width ?? part.part.viewport.width, ...more }, selector: s.selector ?? (s.url ? part.part.target : undefined), changed: false };
  }
  // A history that names no failure has nothing to explain, and must not stand before an earlier result that does.
  const { run, part: known, changed } = await findRun(ctx, s.run, (r) => ["auto", "chaos", "preview", "history", "speed"].includes(r.check) && (r.check !== "history" || r.problems.some((p) => p.verdict === "fail")));
  if (!s.run && run.check === "speed") return ask("input", `The last result, ${run.id}, is a timing. The layout cannot explain that. Name an earlier result, or an element to look at.`, [action("Look at one element", "why", { url: "<page>", selector: "<selector>" })]);
  if (s.part && s.part !== known?.key) throw new InputError(`The result ${run.id} is about ${known ? `"${known.key}"` : "a page"}, not about "${s.part}".`);
  if (s.url && !sameAddress(ctx, s.url, known?.part.url ?? run.spec.url)) throw new InputError(`The result ${run.id} is about another page than ${s.url.slice(0, 200)}. Name the page alone, or the result alone.`);
  const has = (id: string) => Object.hasOwn(run.where ?? {}, id);
  // What a change should reach is no fault that can be looked at again, so it is only taken when it is named.
  const found = run.problems.filter((p) => has(p.id) && !/\/(goal|took-effect)$/.test(p.id));
  const pick = found.find((p) => p.verdict === "fail") ?? found[0] ?? run.problems[0];
  const id = s.finding ?? pick?.id;
  if (!id) return ask("target", `The result ${run.id} ${run.verdict === "pass" ? "found nothing wrong" : "names no finding"}, so there is nothing to explain. Name an element to see what it is connected to.`, [action("Look at one element", "why", { url: "<page>", selector: "<selector>" })]);
  const problem = run.problems.find((p) => p.id === id);
  if (!problem && !has(id)) throw new InputError(`The result ${run.id} has no finding "${id.slice(0, 80)}". It has: ${run.problems.slice(0, 5).map((p) => p.id).join(", ") || "none"}.`);
  // A preview of an earlier result took the page and the colours from there.
  const from = run.check === "preview" && !known && typeof run.spec.run === "string" ? (await findRun(ctx, run.spec.run)).run : undefined;
  const cut = run.notAgain ?? from?.notAgain;
  if (cut) throw new InputError(`${run.id} cannot be opened again from its record: ${cut}. Name the page and the element: design-inspector why --page <page> --selector <selector>`);
  const where = whereOf(run.where?.[id]);
  const spec = { url: from?.spec.url, colorScheme: from?.spec.colorScheme, ...run.spec } as { url?: unknown; selector?: unknown; width?: unknown; height?: unknown; colorScheme?: unknown; tries?: CssChange[][] };
  if (!known && typeof spec.url !== "string") return ask("input", "That result is about pictures only. To see what is connected, the page itself is needed.", [action("Compare the page with the design", "auto", { url: "<page>", ...(typeof run.spec.reference === "string" ? { reference: run.spec.reference } : {}) })]);
  const number = (v: unknown) => (typeof v === "number" ? v : undefined);
  const selector = s.selector ?? where.selector;
  // A preview is about the element it was asked for, also when the harm is to a neighbour.
  const target = run.check === "preview" ? spec.selector ?? spec.tries?.[0]?.[0]?.selector : selector ?? spec.selector;
  const part = known ?? adHocPart({ url: spec.url as string, selector: typeof target === "string" ? target : undefined, width: where.width ?? number(spec.width), height: where.height ?? number(spec.height), ...(spec.colorScheme === "dark" ? { colorScheme: "dark" as const } : {}) });
  const at: Conditions = {
    width: s.width ?? where.width ?? part.part.viewport.width, ...(where.height ? { height: where.height } : {}),
    ...(where.state ? { state: where.state } : {}), ...(where.scenario ? { scenario: where.scenario } : {}), ...more,
    // A part file names one element with each selector. A rule about a page is for every element it names.
    ...(where.css ? { css: known ? where.css : where.css.map((c) => ({ ...c, all: true })) } : {}),
  };
  return { part, at, selector, finding: { id, said: problem?.detail ?? "", where, run }, changed };
}

const isLayout = (check: string): boolean => check === LAYOUT || check.startsWith(`${LAYOUT}-`);
/** The element in the name of a layout finding, as long as it is on the page. */
const inName = (check: string, sight: Sight): string | undefined => sight.elements.find((e) => ["cut-off", "spills", "page-overflow", "out-of-reach", "over", "out-of-sight", "covered", "squashed"].some((k) => `${LAYOUT}-${slug(`${k}|${e.selector}`)}` === check))?.selector;

/** Which element a finding is about, when the run did not keep one. */
function elementOf(check: string | undefined, part: LoadedPart, sight: Sight): string {
  const { play, keep, target } = part.part;
  if (!check) return target;
  if (play?.see && Object.hasOwn(play.see, check)) return play.see[check];
  const near = keep.find((k) => stillId(k, keep) === check);
  if (near) return near;
  return inName(check, sight) ?? target;
}

interface Row { holder: number; need: number; room: number; widest: string; width: number; own: boolean }
/** Text that keeps a box wide: a line that may not wrap, or one long word. `index` is what to change, `box` is what it keeps wide. */
interface Stiff { index: number; box: number; line: boolean; value: string; width: number }
/** A value that moves a box away from where the layout put it. */
interface Shift { index: number; property: string; reset: string; dx: number; dy: number }
interface Seen { stiff: Stiff[]; shifts: Shift[]; sight: Sight; subject?: DomElement; count: number; facts: Map<string, Fact>; rows: Row[]; /** What lies over it. */ over?: string; unread: number; paint?: Paint }

/** A colour that differs from a design, as the comparison said it. */
interface Colour { property: string; design: string; about: boolean }
function colourOf(said: string): Colour | undefined {
  const m = /\bdesign (?:text )?(color|background-color|border-color)\b( ≈)? (#[0-9a-f]{6})/i.exec(said);
  return m ? { property: m[1].toLowerCase(), design: m[3].toLowerCase(), about: !!m[2] } : undefined;
}
/** A declaration that decides a value, and where it stands. Without a value only the file is known. */
interface Source { rule?: string; name: string; value?: string; file: string }
interface Paint { value: string; set?: Source; through?: Source }

// Which declaration sets a colour is not worked out from selectors and layers: each one that declares it
// is given another value, on this page only, and the one that the element answers to is the one. The rules
// of a linked file cannot be read on a page from a folder, so such a sheet is switched off and on instead.
const SET_BY = new Function(
  "el",
  "property",
  `const read = () => getComputedStyle(el).getPropertyValue(property);
   const old = el.getAttribute("style");
   el.style.setProperty("transition", "none", "important");
   const was = read();
   const rules = [], shut = [];
   const walk = (list, sheet) => { for (const r of list) {
     if (rules.length >= 4000) return;
     if (r.style && r.selectorText) rules.push({ style: r.style, rule: r.selectorText, sheet });
     if (r.styleSheet) { try { walk(r.styleSheet.cssRules, r.styleSheet); } catch { shut.push(r.styleSheet); } }
     if (r.cssRules) walk(r.cssRules, sheet);
   } };
   for (const sheet of document.styleSheets) { try { if (!sheet.disabled) walk(sheet.cssRules, sheet); } catch { shut.push(sheet); } }
   for (let p = el; p; p = p.parentElement) if (p.hasAttribute("style")) rules.push({ style: p.style, on: p });
   const file = (x) => { if (x.on) return "the style attribute of " + x.on.tagName.toLowerCase();
     if (!x.sheet.href) return "a <style> block of the page";
     const last = x.sheet.href.split(/[?#]/)[0].split("/").pop();
     try { return decodeURIComponent(last); } catch { return last; } };
   let tries = 300;
   const find = (name) => {
     const long = name === "border-color" ? "border-top-color" : name;
     for (const x of rules) {
       const s = x.style;
       if (![...s].includes(long) || tries-- <= 0) continue;
       const kept = s.cssText;
       s.setProperty(name, "rgb(1, 2, 3)", s.getPropertyPriority(long));
       const hit = read() !== was;
       s.cssText = kept;
       if (!hit) continue;
       const written = [name, "background", "border", "border-top", "border-bottom", "border-left", "border-right"].find((k) => (k === name ? new RegExp("(^|; )" + k + ":").test(kept) : s.getPropertyValue(k))) || name;
       return { rule: x.rule && x.rule.slice(0, 80), name: written, value: s.getPropertyValue(written).slice(0, 80), file: file(x) };
     }
     for (const sheet of shut) {
       if (sheet.disabled) continue;
       sheet.disabled = true;
       const hit = read() !== was;
       sheet.disabled = false;
       if (hit) return { name, file: file({ sheet }) };
     }
   };
   const set = find(property);
   const custom = set && set.value && /var\\(\\s*(--[\\w-]+)/.exec(set.value);
   const through = custom ? find(custom[1]) : undefined;
   if (old === null) el.removeAttribute("style"); else el.setAttribute("style", old);
   const n = /^rgba?\\((\\d+), (\\d+), (\\d+)(, 1)?\\)$/.exec(was);
   return { value: n ? "#" + n.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, "0")).join("") : was, set, through };`,
) as (el: unknown, property: string) => Paint;

/** The colour it has, the design's, and what sets it, in a sentence or two. */
function paintSaid(colour: Colour, paint: Paint): string {
  const design = `${colour.about ? "about " : ""}${colour.design}`;
  if (paint.value.toLowerCase() === colour.design) return `Its ${colour.property} is ${paint.value} now, as the design has it, so what differs is something else.`;
  const at = (s: Source) => (s.value === undefined ? `a rule in ${s.file}` : `${s.rule ? `${s.rule} { ${s.name}: ${s.value} }` : `${s.name}: ${s.value}`} in ${s.file}`);
  const by = paint.set ? `${paint.set.value === undefined ? "It is set by " : ""}${at(paint.set)}${paint.set.value === undefined ? "" : " sets it"}${paint.through ? `, and ${at(paint.through)} sets ${paint.through.name}` : ""}.` : "The rule that sets it was not found.";
  return `Its ${colour.property} is ${paint.value}, and the design has ${design}. ${by}`;
}

// Reads what the snapshot does not hold: widths as they were written, the custom properties each rule
// uses, and rows whose items need more room than there is. Built from text, like the other page scripts.
const READ = new Function(
  "el",
  "list",
  `const at = new Map();
   list.forEach((q, i) => { try { const e = document.querySelector(q); if (e && !at.has(e)) at.set(e, i); } catch {} });
   const index = (e) => at.has(e) ? at.get(e) : -1;
   // Pixels on the screen for one CSS pixel, or 0 when a turn or a stretch makes that more than one number.
   const scaleOf = (e) => { let k = e.currentCSSZoom || 1; for (let p = e; p; p = p.parentElement) {
     const s = getComputedStyle(p), z = (s.scale || "none") === "none" ? [1] : s.scale.split(" ").map(Number);
     const m = new DOMMatrix(s.transform === "none" ? "" : s.transform);
     if ((s.rotate || "none") !== "none" || Math.abs(m.b) + Math.abs(m.c) + Math.abs(m.a - m.d) > 0.001 || (z[1] ?? z[0]) !== z[0]) return 0;
     k *= m.a * z[0];
   } return k; };
   let holder = -1;
   for (let p = el.parentElement; p && holder < 0; p = p.parentElement) holder = index(p);
   const name = (e) => at.has(e) ? list[at.get(e)] : e.id ? "#" + e.id : e.tagName.toLowerCase() + (e.classList.length ? "." + e.classList[0] : "");
   const near = new Set([el, ...el.children]), rows = [];
   for (let p = el.parentElement, c = el; p; c = p, p = p.parentElement) {
     near.add(p);
     [...p.children].slice(0, 60).forEach((k) => near.add(k));
     const s = getComputedStyle(p);
     if (!/flex/.test(s.display) || /column/.test(s.flexDirection) || s.flexWrap !== "nowrap" || /auto|scroll/.test(s.overflowX)) continue;
     const k0 = scaleOf(p);
     if (!k0) continue;
     const kids = [...p.children].filter((k) => { const q = getComputedStyle(k); return q.display !== "none" && !/absolute|fixed/.test(q.position); });
     const n = (v) => parseFloat(v) || 0;
     const wide = kids.map((k) => { const q = getComputedStyle(k); return { k, w: k.getBoundingClientRect().width / k0, m: Math.max(0, n(q.marginLeft)) + Math.max(0, n(q.marginRight)) }; });
     const need = wide.reduce((a, b) => a + b.w + b.m, 0) + n(s.columnGap) * Math.max(0, kids.length - 1);
     const room = p.clientWidth - n(s.paddingLeft) - n(s.paddingRight);
     const most = wide.sort((a, b) => b.w - a.w)[0];
     if (most && need > room + 1) rows.push({ holder: index(p), need, room, widest: name(most.k), width: most.w, own: most.k === c });
   }
   const s = getComputedStyle(el), b = el.getBoundingClientRect();
   const over = [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.25], [0.5, 0.75]].map(([x, y]) => document.elementFromPoint(b.x + b.width * x, b.y + b.height * y)).filter((h) => h && b.width * b.height > 0 && !el.contains(h) && !h.contains(el)).map((h) => { while (h.parentElement && !h.parentElement.contains(el)) h = h.parentElement; return h; });
   const top = over.length >= 3 ? name(over[0]) : undefined;
   // How narrow a box can get is measured, not guessed from the words: scripts without spaces, hyphens and
   // break rules all decide where a line may end. Text is the cause only when letting it wrap makes the box narrower.
   const styled = (e, css, read) => { const old = e.getAttribute("style"); for (const [k, v] of css) e.style.setProperty(k, v, "important");
     const out = read(); if (old === null) e.removeAttribute("style"); else e.setAttribute("style", old); return out; };
   const narrowest = (b) => styled(b, [["transition", "none"], ["width", "min-content"], ["min-width", "0"], ["max-width", "none"], ["flex", "none"]], () => b.offsetWidth);
   const unwraps = (e) => { const ws = e && getComputedStyle(e).whiteSpace; return ws === "nowrap" || ws === "pre"; };
   const stiff = [], px = (v) => parseFloat(v) || 0;
   list.slice(0, 600).forEach((q, i) => { let e; try { e = document.querySelector(q); } catch {} if (!e) return;
     const line = unwraps(e);
     if (line ? unwraps(e.parentElement) : ![...e.childNodes].some((t) => t.nodeType === 3 && t.data.trim())) return;
     let b = e; while (b && getComputedStyle(b).display === "inline") b = b.parentElement;
     if (!b || (b !== el && index(b) < 0)) return;
     const value = line ? (getComputedStyle(e).whiteSpace === "pre" ? "pre-wrap" : "normal") : "anywhere";
     const before = narrowest(b);
     if (styled(e, [[line ? "white-space" : "overflow-wrap", value]], () => narrowest(b)) >= before - 1) return;
     // overflow-wrap: break-word breaks a word inside the width a box was given, and only there.
     if (!line && getComputedStyle(e).overflowWrap !== "normal" && b.scrollWidth <= b.clientWidth + 1 && b.offsetWidth < before - 1) return;
     const c = getComputedStyle(b);
     stiff.push({ index: i, box: index(b), line, value, width: before - px(c.paddingLeft) - px(c.paddingRight) - px(c.borderLeftWidth) - px(c.borderRightWidth) });
   });
   const shifts = [];
   for (let p = el; p && p !== document.body; p = p.parentElement) {
     const q = getComputedStyle(p), i = index(p), v = (x) => parseFloat(x) || 0;
     if (p !== el && i < 0) continue;
     const add = (property, reset, dx, dy) => { if (Math.abs(dx) > 1 || Math.abs(dy) > 1) shifts.push({ index: i, property, reset, dx, dy }); };
     // The computed left of a box that was moved by its right is that value turned round, so ask which was written.
     const written = (k) => { try { return String(p.computedStyleMap().get(k)) !== "auto"; } catch { return true; } };
     if (q.position === "relative") {
       add(written("left") && (q.direction !== "rtl" || !written("right")) ? "left" : "right", "auto", v(q.left), 0);
       add(written("top") ? "top" : "bottom", "auto", 0, v(q.top));
     }
     if (q.transform !== "none") { const m = new DOMMatrix(q.transform); add("transform", "none", m.e, m.f); }
     if (q.translate && q.translate !== "none") { const [x, y] = q.translate.split(" "); add("translate", "none", x.endsWith("%") ? v(x) * p.offsetWidth / 100 : v(x), y && y.endsWith("%") ? v(y) * p.offsetHeight / 100 : v(y)); }
     add("margin-left", "0px", Math.min(0, v(q.marginLeft)), 0);
     add("margin-top", "0px", 0, Math.min(0, v(q.marginTop)));
   }
   const used = [...near].filter((e) => at.has(e)).slice(0, 200);
   const vars = new Map(used.map((e) => [e, []])), asks = new Map();
   let unread = 0, left = 4000;
   const take = (e, css) => { for (const m of css.matchAll(/([\\w-]+)\\s*:\\s*([^;]*var\\([^;]*)/g)) if (!m[1].startsWith("--")) for (const v of m[2].matchAll(/var\\(\\s*(--[\\w-]+)/g)) if (!vars.get(e).some((x) => x.name === v[1] && x.property === m[1])) vars.get(e).push({ name: v[1], property: m[1] }); };
   const read = (rules, box) => { for (const r of rules) {
     if (left-- < 0) return;
     if (r.media && !matchMedia(r.media.mediaText).matches) continue;
     if (r.selectorText && r.style && r.style.cssText.includes("var(")) for (const e of used) { try { if (e.matches(r.selectorText)) take(e, r.style.cssText); } catch {} }
     if (box && r.selectorText) for (const e of used) { try { if (!asks.has(e) && e.matches(r.selectorText)) for (let p = e.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.containerType !== "normal" && (!box.containerName || s.containerName.split(" ").includes(box.containerName))) { asks.set(e, name(p)); break; } } } catch {} }
     if (r.cssRules && r.cssRules.length) read(r.cssRules, "containerQuery" in r ? r : box);
   } };
   for (const sheet of document.styleSheets) { try { if (!sheet.disabled) read(sheet.cssRules); } catch { unread++; } }
   for (const e of used) if ((e.getAttribute("style") || "").includes("var(")) take(e, e.getAttribute("style"));
   // A rule that lost, or one in a query that does not hold, uses the property as well and decides nothing.
   // So each one is given other values, on this page only: one that decides something shows it.
   let tries = 300;
   const decides = (e, v) => {
     if (tries-- <= 0) { if (tries === -1) unread++; return false; }
     const old = e.getAttribute("style"), now = () => getComputedStyle(e).getPropertyValue(v.property);
     e.style.setProperty("transition", "none", "important");
     const was = now();
     const hit = ["initial", "1px", "3", "#010203"].some((x) => { e.style.setProperty(v.name, x, "important"); return now() !== was; });
     if (old === null) e.removeAttribute("style"); else e.setAttribute("style", old);
     return hit;
   };
   const against = (e) => {
     const place = getComputedStyle(e).position;
     if (!/absolute|fixed/.test(place)) return undefined;
     if (e.offsetParent && e.offsetParent !== document.body) return name(e.offsetParent);
     // An svg has no offsetParent, and for a fixed box or one in the body it does not tell the body from the window.
     for (let p = e.parentElement; p; p = p.parentElement) {
       const c = getComputedStyle(p);
       const holds = [c.transform, c.filter, c.perspective, c.translate, c.rotate, c.scale, c.backdropFilter].some((v) => v && v !== "none") || /transform|filter|perspective|translate|rotate|scale/.test(c.willChange) || /paint|layout|strict|content/.test(c.contain);
       if (p !== document.documentElement && (holds || (place === "absolute" && c.position !== "static"))) return name(p);
     }
     return "${WINDOW}";
   };
   const width = (e) => { try { return String(e.computedStyleMap().get("width")); } catch { return ""; } };
   return { stiff, shifts, index: index(el), holder, tag: el.tagName.toLowerCase(), box: { x: b.x, y: b.y, width: b.width, height: b.height }, display: s.display, position: s.position, rows, over: top, unread,
     facts: used.map((e) => [list[at.get(e)], { width: width(e), scale: scaleOf(e), cuts: { x: getComputedStyle(e).overflowX !== "visible", y: getComputedStyle(e).overflowY !== "visible" }, against: against(e), container: asks.get(e), vars: vars.get(e).filter((v) => decides(e, v)) }]) };`,
) as (el: unknown, list: string[]) => { index: number; holder: number; tag: string; box: Rect; display: string; position: string; rows: Row[]; stiff: Stiff[]; shifts: Shift[]; over?: string; unread: number; facts: [string, Fact][] };

/** Look at the page a second time, unchanged, and read what the map needs while it is open. */
async function read(e: Experiment, at: Conditions, selector: string, first: Sight, colour?: Colour): Promise<Seen> {
  const out: Seen = { sight: first, count: 0, facts: new Map(), rows: [], stiff: [], shifts: [], unread: 0 };
  await e.open(at, async (s) => {
    const shot = await s.capture({ layout: true });
    out.sight = { ...first, elements: shot.elements, image: await loadImage(shot.screenshot) };
    out.count = (await boxOf(s, selector)).count;
    if (out.count !== 1) return;
    const r = await s.page.locator(selector).evaluate(READ, shot.elements.map((x) => x.selector));
    if (colour) out.paint = await s.page.locator(selector).evaluate(SET_BY, colour.property);
    Object.assign(out, { facts: new Map(r.facts), rows: r.rows, stiff: r.stiff, shifts: r.shifts, over: r.over, unread: r.unread });
    if (r.index >= 0) { out.subject = shot.elements[r.index]; return; }
    // It is there and lies where nothing of it can be seen, so the snapshot left it out.
    const blank = { border: [0, 0, 0, 0], padding: [0, 0, 0, 0], margin: [0, 0, 0, 0], boxSizing: "border-box", flexDirection: "row", flexWrap: "nowrap", flexGrow: 0, flexShrink: 1, clips: false, scrolls: false } as unknown as NonNullable<DomElement["layout"]>;
    out.subject = { index: shot.elements.length, parent: r.holder, depth: 0, selector, tag: r.tag, box: r.box, isLeaf: true, text: "", style: { backgroundColor: "" } as DomElement["style"], layout: { ...blank, box: r.box, display: r.display, position: r.position } };
  });
  return out;
}

/** Something of this element that could be seen in the first look and cannot be in the second. */
function lost(first: Sight, now: Sight, selector: string): string | undefined {
  const e = first.elements.find((x) => x.selector === selector);
  const left = new Set(now.elements.map((x) => x.selector));
  return e && first.elements.find((x) => !left.has(x.selector) && (x === e || pathOf(first.elements, x).includes(e)))?.selector;
}

/** The same question as the finding, asked again. `first` is the look without the trial. A finding whose subject is gone is not settled. */
async function askAgain(ctx: CheckContext, e: Experiment, part: LoadedPart, check: string, f: Finding | undefined, sight: Sight, label: string, first = sight): Promise<Omit<Check, "id"> & { id?: string }> {
  const unknown = (detail: string) => ({ verdict: "unknown" as const, detail });
  const bad = sight.checks.filter((c) => c.verdict === "fail" && isLayout(c.id));
  // The history keeps every fault of the layout under one name.
  if (check === LAYOUT && bad.length) return bad.find((c) => f?.said.includes(c.detail)) ?? bad[0];
  const same = sight.checks.find((c) => c.id === check);
  if (same) return same;
  const away = bad.find((c) => c.id === LAYOUT && (!sight.boxes.has(part.part.target) || / cannot be seen/.test(c.detail)));
  if (isLayout(check)) {
    if (away) return unknown(`${away.detail} So nothing can be said about this finding.`);
    const doubt = sight.checks.find((c) => c.id === LAYOUT && c.verdict === "unknown");
    if (doubt && (first === sight || !first.checks.some((c) => c.detail === doubt.detail))) return doubt;
    const about = check === LAYOUT ? part.part.target : inName(check, first);
    if (!about) return unknown("The element of this finding cannot be seen on the page any more, so nothing can be said about it.");
    const gone = lost(first, sight, about);
    return gone ? unknown(`${gone} can no longer be seen, so this could not be measured.`) : { verdict: "pass", detail: "Nothing in the part is cut off or runs out of its box any more." };
  }
  if (part.part.checks.some((c) => c.id === check)) return (await e.behaviours(sight.at)).find((c) => c.id === check)!;
  if (f && part.part.keep.some((k) => stillId(k, part.part.keep) === check)) {
    // It compares two looks. Only a finding about a change has both.
    if (!f.where.css?.length) return unknown("Whether something moved since an earlier look cannot be seen from the page as it is now.");
    const { css: _, ...plain } = sight.at;
    return stillThere(part, await e.look(plain), sight).find((c) => c.id === check)!;
  }
  if (check === "neighbours" && f?.where.css?.length) {
    const { css: _, ...plain } = sight.at;
    const today = await e.look(plain);
    return neighbours(around(part, today, sight, sight.at.css ?? []), today);
  }
  if (check.startsWith("lock-")) return (await e.locks(sight.at.css ?? [])).find((c) => c.id === check) ?? unknown("There is no such approved lock any more.");
  const selector = f?.where.selector;
  if (f && selector && typeof f.run.spec.reference === "string") {
    const [was, is] = [first, sight].map((x) => x.elements.find((y) => y.selector === selector)?.box);
    if (!is) return unknown(`${selector} cannot be seen, so it was not compared with the design.`);
    const design = await loadInput("Reference image", ctx.readPath(f.run.spec.reference));
    if (design.width !== sight.image.width) return unknown(`The design is ${design.width} px wide and this look ${sight.image.width} px, so they were not compared again.`);
    // Where it was counts too: a box that only got smaller covers less that could be wrong.
    const area = was ? unionOf([was, is]) : is;
    const off = regionChange(design, sight.image, area) ?? 0;
    if (off > 0.002) return { verdict: "fail", detail: `${selector} still differs from the design: ${round2(off * 100)}% of its pixels.` };
    // A box that is too small looks right inside. The design goes on right next to it.
    const next = regionChange(design, sight.image, { x: area.x - 6, y: area.y - 6, width: area.width + 12, height: area.height + 12 }) ?? 0;
    return next > 0.002 ? { verdict: "fail", detail: `${selector} looks like the design inside, but right next to it the page still differs, so its size or place may be off.` } : { verdict: "pass", detail: `Where ${selector} is now, the page looks like the design.` };
  }
  // The widths check names the element that is cut off or reaches out, and that one was looked at.
  if (selector && (f?.run.check === "auto" || f?.run.check === "chaos")) {
    const gone = lost(first, sight, selector);
    if (away || gone) return unknown(`${gone ?? selector} cannot be seen, so nothing can be said about this finding.`);
    if (bad[0]) return bad[0];
    // The widths check counts every box that is cut off, also one with nothing to read in what is cut off.
    // Both have to give the same answer about the same page, so the same rule is asked here.
    const still = layoutProblems(sight.elements, 0, sight.at.width).find((p) => p.selector === selector);
    if (still) return { verdict: "fail", detail: `${still.detail} There are no words and no control in what is cut off, so it may be meant that way.` };
    return { verdict: "pass", detail: `At ${label} nothing of ${selector} is cut off or reaches out of the window.` };
  }
  return unknown("This finding cannot be measured again from its record.");
}

/** Boxes around it that do not hold it: they lie between an absolute box and what that is placed against. */
function notHolding(all: readonly DomElement[], subject: DomElement, facts: ReadonlyMap<string, Fact>): Set<string> {
  const past = new Set<string>();
  for (const x of [...pathOf(all, subject), subject]) {
    const to = facts.get(x.selector)?.against;
    for (const p of to ? pathOf(all, x).reverse() : []) { if (p.selector === to) break; past.add(p.selector); }
  }
  return past;
}

/** overflow-x: clip leaves the other side open, so each side is asked for itself. */
const cutsOf = (e: DomElement, facts: ReadonlyMap<string, Fact>): { x: boolean; y: boolean } => facts.get(e.selector)?.cuts ?? { x: true, y: true };
/** A box of a pixel or two that cuts is closed on purpose: text for screen readers only is kept like that. */
const veiled = (e: DomElement): boolean => !!e.layout?.clips && (e.box.width <= 2 || e.box.height <= 2);

interface Out { holder?: DomElement; side: "right" | "left" | "bottom" | "top"; by: number }
/** How far the element lies outside a box that hides what does not fit, or outside the window. What can be scrolled to is not cut off. */
function outside(all: readonly DomElement[], subject: DomElement, facts: ReadonlyMap<string, Fact>, width: number): Out | undefined {
  const past = notHolding(all, subject, facts);
  const a = boxIn(subject);
  for (const p of pathOf(all, subject).reverse()) {
    if (past.has(p.selector)) continue;
    if (p.layout!.scrolls) return undefined;
    if (!p.layout!.clips) continue;
    const b = boxIn(p);
    const [side, by] = ([["right", a.x + a.width - b.x - b.width], ["left", b.x - a.x], ["bottom", a.y + a.height - b.y - b.height], ["top", b.y - a.y]] as const).filter(([k]) => cutsOf(p, facts)[k === "right" || k === "left" ? "x" : "y"]).reduce((m, x) => (x[1] > m[1] ? x : m), ["right", 0] as const);
    if (by > 1) return { holder: p, side, by };
  }
  const right = a.x + a.width - width;
  if (right > 1 && right >= -a.x) return { side: "right", by: right };
  return a.x < -1 ? { side: "left", by: -a.x } : undefined;
}

/** What is wrong with the named element itself, in a sentence. It is the question behind "why". */
function faultOf(all: readonly DomElement[], subject: DomElement, facts: ReadonlyMap<string, Fact>, width: number): string | undefined {
  if (veiled(subject)) return undefined;
  const out = outside(all, subject, facts, width);
  if (out) {
    const a = boxIn(subject);
    const b = out.holder ? boxIn(out.holder) : { x: 0, y: a.y, width, height: a.height };
    const gone = a.x >= b.x + b.width || a.x + a.width <= b.x || a.y >= b.y + b.height || a.y + a.height <= b.y;
    const where = out.holder ? `${out.holder.selector}, which is ${round2(b.width)} by ${round2(b.height)} px and hides what does not fit` : "the window";
    return gone ? `${subject.selector} cannot be seen: it lies outside ${where}.` : `${subject.selector} is cut off: it reaches ${round2(out.by)} px past the ${out.side} edge of ${where}.`;
  }
  const l = subject.layout!;
  const cuts = cutsOf(subject, facts);
  const x = cuts.x && l.overflowX > 1 ? `${Math.round(l.overflowX)} px at the side` : "";
  const y = cuts.y && l.overflowY > 1 ? `${Math.round(l.overflowY)} px at the bottom` : "";
  return l.clips && !l.scrolls && (x || y) ? `Content of ${subject.selector} is cut off by ${[x, y].filter(Boolean).join(" and ")}.${l.ellipsis ? " It ends in an ellipsis, so that may be meant." : ""}` : undefined;
}

interface Reason { said: string; css: CssChange[] }
/** The box to change by one value, and by how much: what takes too much room, or else the nearest parent that decides sizes. */
function standardTrial(seen: Seen, width: number, finding?: string, design?: boolean): { reason?: Reason; css?: CssChange[] } {
  const all = seen.sight.elements;
  const subject = seen.subject!;
  const past = notHolding(all, subject, seen.facts);
  const path = pathOf(all, subject).filter((p) => !past.has(p.selector));
  // Sizes are measured on the screen and written in CSS. In a scaled box the two are not the same.
  const scale = (e: DomElement) => seen.facts.get(e.selector)?.scale ?? 1;
  const wide = (e: DomElement) => boxIn(e).width / scale(e);
  const room = (e: DomElement) => roomIn({ ...e, layout: { ...e.layout!, box: { ...boxIn(e), width: wide(e) } } });
  const set = (e: DomElement, property: string, border: number): CssChange[] => {
    const l = e.layout!;
    const [a, b] = property.endsWith("height") ? [0, 2] : [1, 3];
    const inside = l.boxSizing === "border-box" ? 0 : l.padding[a] + l.padding[b] + l.border[a] + l.border[b];
    return [{ selector: e.selector, property, value: `${round2(Math.max(0, border - inside))}px` }];
  };
  const tooWide = (e: DomElement, holder: string, has: number) => { const css = set(e, "max-width", has); return { reason: { said: `${e.selector} is ${round2(wide(e))} px wide, and ${holder} has ${round2(has)} px for it.`, css }, css }; };
  if (!finding && veiled(subject)) return {};
  const top = all.find((x) => x.selector === seen.over);
  // What lies over it is no reason for text that is cut off, and it can be a layer that nobody sees.
  if (top && (!finding || / is covered by | lies over /.test(finding))) {
    const free = /absolute|fixed/.test(top.layout!.position);
    const css = free ? [{ selector: top.selector, property: "position", value: "static" }] : [];
    return { reason: { said: `${top.selector} lies over ${subject.selector}${free ? `. Its position is ${top.layout!.position}, so the page makes no room for it` : ""}.`, css }, ...(free ? { css } : {}) };
  }
  if ([...path, subject].some((e) => !scale(e))) return {};
  // A cause that no trial may set is still the cause. It is said, and nothing else is tried in its place.
  const given = (said: string, css: CssChange[]): { reason: Reason; css?: CssChange[] } => {
    try { css.forEach(checkOverride); } catch { return { reason: { said: `${said} A trial cannot set ${css[0].property}, so this was not tried.`, css: [] } }; }
    return { reason: { said, css }, css };
  };
  const within = (x: DomElement, box: DomElement) => x === box || pathOf(all, x).includes(box);
  /** Text in `box` that cannot be made to fit into `has` px: no width set on a box helps against that. */
  const stiffIn = (box: DomElement, has: number) => {
    for (const t of seen.stiff) {
      const held = t.box < 0 ? subject : all[t.box];
      const x = t.index < 0 ? subject : all[t.index];
      if (!held || !x || !within(held, box) || past.has(held.selector)) continue;
      if (t.width + wide(held) - room(held) <= has + 1 && !(held === box && t.width > room(held) + 1)) continue;
      const n = Math.round(t.width);
      return t.line
        ? given(`${x.selector} has white-space: ${t.value === "normal" ? "nowrap" : "pre"}, so its text is one line of ${n} px that cannot wrap.`, [{ selector: x.selector, property: "white-space", value: t.value }])
        : given(`One word in ${x.selector} is ${n} px wide and cannot break.`, [{ selector: x.selector, property: "overflow-wrap", value: "anywhere" }]);
    }
    return undefined;
  };
  const row = seen.rows[0];
  const out = outside(all, subject, seen.facts, width);
  if (out) {
    const sign = out.side === "right" || out.side === "bottom" ? 1 : -1;
    const flat = out.side === "right" || out.side === "left";
    for (const t of seen.shifts) {
      const x = t.index < 0 ? subject : all[t.index];
      const d = flat ? t.dx : t.dy;
      if (!x || !within(subject, x) || (out.holder && within(out.holder, x)) || d * sign < out.by - 1) continue;
      const by = `${t.property}${t.property.startsWith("margin") ? " (negative)" : ""}`;
      return given(`${x.selector} is moved ${Math.round(Math.abs(d))} px by its ${by}.`, [{ selector: x.selector, property: t.property, value: t.reset }]);
    }
    if (out.holder && !finding) {
      const most = row && all.find((x) => x.selector === row.widest);
      const stiff = most && flat && row.need - row.room <= row.width / 2 && stiffIn(most, row.width - (row.need - row.room));
      if (stiff) return stiff;
      if (sign < 0) return {};
      const has = (flat ? wide(out.holder) : boxIn(out.holder).height / scale(out.holder));
      return { css: set(out.holder, flat ? "min-width" : "min-height", has + out.by / scale(out.holder)) };
    }
  }
  const l = subject.layout!;
  const cuts = l.clips ? cutsOf(subject, seen.facts) : { x: true, y: true };
  const side = cuts.x && l.overflowX > 1;
  // Its own box against what is in it: the boxes around it do not cut that off.
  if ((side || (cuts.y && l.overflowY > 1)) && (finding ? / is cut off by | px out of its box/.test(finding) : l.clips && !l.scrolls)) {
    const stiff = side && stiffIn(subject, wide(subject));
    if (stiff) return stiff;
    const child = side ? all.find((e) => e.parent === subject.index && !/absolute|fixed/.test(e.layout!.position) && wide(e) > room(subject) + 1) : undefined;
    if (child) return tooWide(child, subject.selector, room(subject));
    const has = side ? wide(subject) : boxIn(subject).height / scale(subject);
    const needs = has + (side ? l.overflowX : l.overflowY);
    const css = set(subject, side ? "min-width" : "min-height", needs);
    return { reason: { said: `${subject.selector} is ${round2(has)} px ${side ? "wide" : "high"}, and what is in it needs ${round2(needs)} px.`, css }, css };
  }
  // Text that spills out of its own box makes no box wider, so the loop below would not find it.
  const spill = side && !l.scrolls && !l.ellipsis ? stiffIn(subject, wide(subject)) : undefined;
  if (spill) return spill;
  for (const e of [...path, subject]) {
    // An absolute or fixed box gets no room from its parent. Only the window is too small for it.
    const p = /absolute|fixed/.test(e.layout!.position) ? undefined : all[e.parent];
    const has = p ? room(p) : width / scale(e);
    if ((p ? p.layout!.scrolls : pathOf(all, e).some((x) => x.layout!.scrolls)) || wide(e) <= has + 1 || has < 1) continue;
    // A row that is short of more than this box sticks out is the larger reason.
    if (row && row.need - row.room > wide(e) - has + 1) break;
    return stiffIn(e, has) ?? tooWide(e, p?.selector ?? WINDOW, has);
  }
  // Words that stick out of a box no wider than the window: no box is too wide, the text in one is.
  if (out && !out.holder && (out.side === "right" || out.side === "left")) {
    for (const p of [...path, subject].reverse()) { const stiff = stiffIn(p, wide(p)); if (stiff) return stiff; }
  }
  if (row) {
    const most = all.find((x) => x.selector === row.widest);
    const left = row.width - (row.need - row.room);
    // Wrapping one item only helps when the row is short of less than half of that item.
    const stiff = most && row.need - row.room <= row.width / 2 && stiffIn(most, left);
    if (stiff) return stiff;
    const said = `The items in ${all[row.holder]?.selector ?? "its row"} need ${Math.round(row.need)} px side by side, and there are ${Math.round(row.room)}. ${row.widest} takes the most: ${Math.round(row.width)} px.`;
    // No width helps an item whose text may not wrap, and its neighbours often may not either.
    // A box that cuts off what does not fit can be made narrower, text and all.
    const lines = seen.stiff.filter((t) => t.line && t.index >= 0 && all[t.index] && all[row.holder] && within(all[t.index], all[row.holder]) && ![all[t.index], ...pathOf(all, all[t.index])].some((x) => x !== all[row.holder] && within(x, all[row.holder]) && x.layout!.clips));
    if (most && lines.some((t) => within(all[t.index], most))) {
      return given(`${said} Text in it has white-space: nowrap and cannot wrap.`, lines.slice(0, 6).map((t) => ({ selector: all[t.index].selector, property: "white-space", value: t.value })));
    }
    if (most && left >= 8) return { reason: { said, css: set(most, "max-width", left) }, css: set(most, "max-width", left) };
    return { reason: { said, css: [] } };
  }
  // A difference from a design with no cause in the layout: a narrower box would be a change about something else.
  if (design) return {};
  const has = all.some((e) => e.parent === subject.index);
  const sizes = [...path].reverse().find((p) => /flex|grid/.test(p.layout!.display) || p.layout!.maxWidth !== undefined || !/^(auto)?$/.test(seen.facts.get(p.selector)?.width ?? ""));
  const on = !finding && has ? subject : (sizes ?? path[path.length - 1] ?? (subject.index < all.length ? subject : undefined));
  if (!on || wide(on) < 40) return {};
  return { css: set(on, "max-width", wide(on) - Math.min(80, Math.round(wide(on) / 10))) };
}

interface Trial { css: StyleOverride[]; sight: Sight; took: boolean; groups: Group[]; rode: number; shares: string[]; restored: boolean }

async function explain(ctx: CheckContext, s: Spec, e: Experiment, about: About, named?: string): Promise<FrontResult> {
  const { part, at, finding, changed } = about;
  const label = labelOf(at);
  const now = await e.look(at);
  // Without a finding, the first thing that is wrong with the part is the one to explain.
  const asked = named ?? (about.selector ? undefined : now.checks.find((c) => c.verdict === "fail")?.id);
  const answer = asked ? await askAgain(ctx, e, part, asked, finding, now, label) : undefined;
  const check = asked === LAYOUT ? (answer!.id ?? asked) : asked;
  const selector = about.selector ?? elementOf(check, part, now);
  // A difference from the design. A colour is answered by what sets it: no change of the layout is tried for it.
  const design = !!finding && typeof finding.run.spec.reference === "string" && !isLayout(check ?? "") && answer?.verdict === "fail";
  const colour = design && finding.where.selector === selector ? colourOf(finding.said) : undefined;
  const seen = await read(e, at, selector, now, colour);
  const steady = sameSight(now, seen.sight);
  const checks: Check[] = [];
  if (answer) checks.push({ id: "finding", verdict: answer.verdict, detail: answer.detail });
  const notes = [...(changed ? [`The page file changed since ${finding!.run.id}. This is about the page as it is now.`] : []), ...now.notes, ...(seen.unread ? ["Not every style sheet or rule could be read, so a custom property can be missing here."] : [])];
  if (!seen.subject) {
    if (seen.count > 1) return ask("input", `${selector} matches ${seen.count} elements. Name one of them, so that it is certain which one is meant.`);
    return { verdict: answer?.verdict === "fail" ? "fail" : "unknown", headline: `${selector} is not on the page at ${label}, so there is nothing to draw. ${answer?.detail ?? ""}`.trim(), checks, part, notes, tested: `${label}${of(finding)}` };
  }
  checks.push({ id: "replay", verdict: steady ? "pass" : "unknown", detail: steady ? "The page looks the same when it is opened twice without a change." : `The page changes by itself between two looks${drift(now, seen.sight)}, so nothing was tried and nothing is concluded.` });

  const plan = colour ? {} : standardTrial(seen, at.width, check && answer!.detail, design);
  const css = s.try ?? (answer?.verdict === "pass" ? undefined : plan.css);
  const trial = steady && css ? await tryIt(e, at, css, now) : undefined;
  let after: Omit<Check, "id"> | undefined;
  if (trial) {
    const rule = cssText(css!);
    checks.push({ id: "trial", verdict: trial.took && trial.groups.length ? "pass" : "unknown", detail: !trial.took ? `${rule} did not take effect: the page keeps its own value.` : trial.groups.length ? `${rule} took effect in the trial.` : `${rule} took effect, and nothing moved or changed size.` });
    checks.push({ id: "restored", verdict: trial.restored ? "pass" : "unknown", detail: trial.restored ? "Without the change the page looks as before again." : "Without the change the page did not look as before again, so nothing is concluded from the trial." });
    if (trial.restored && trial.took && check) after = await askAgain(ctx, e, part, check, finding, trial.sight, label, now);
  }
  // What the comparison found, in its own words, or for a colour as the page has it now.
  const said = !design ? undefined : colour && seen.paint ? paintSaid(colour, seen.paint) : finding.said && `The check said: ${finding.said}${/[.!?]$/.test(finding.said) ? "" : "."}`;
  return report(ctx, { s, about, part, at, label, selector, said, seen: { ...seen, ...(steady ? { sight: now, subject: now.elements[seen.subject.index] ?? seen.subject } : { subject: seen.subject }) }, steady, checks, answer, reason: plan.reason, fault: !answer && about.selector && steady ? faultOf(now.elements, now.elements[seen.subject.index] ?? seen.subject, seen.facts, at.width) : undefined, trial, after, notes, pages: e.pages, check });
}

/** Which result a finding comes from, as the person can name it. */
const of = (f?: Finding): string => (f ? `, for "${f.id}" of ${f.run.id} (${COMMAND[f.run.check as FrontKind]?.name ?? f.run.check})` : "");

/** The first things that are not the same in two looks at the same page. */
function drift(a: Sight, b: Sight): string {
  const now = new Map(b.elements.map((e) => [e.selector, e]));
  const off = a.elements.filter((e) => !sameBoxes(e, now.get(e.selector))).slice(0, 2).map((e) => e.selector);
  return off.length ? ` (${off.join(" and ")})` : "";
}

async function tryIt(e: Experiment, at: Conditions, css: CssChange[], now: Sight): Promise<Trial> {
  const sight = await e.look({ ...at, css: [...(at.css ?? []), ...css] });
  const restored = sameSight(now, await e.look(at));
  const { moved, rode } = movesOf(now.elements, sight.elements);
  const set = sight.applied.slice(at.css?.length ?? 0).some((a) => a.before !== a.after);
  const took = set || moved.length > 0 || !sameSight(now, sight, 0);
  return { css, sight, took, groups: restored && took ? groupMoves(moved) : [], rode: rode.length, shares: restored && took ? sharing(now.elements, sight.elements) : [], restored };
}

/** One value for each property: the last one is the one that counts. */
const together = (css: readonly StyleOverride[]): CssChange[] => [...new Map(css.map(({ selector, property, value }) => [`${selector}|${property}`, { selector, property, value }])).values()].slice(-6);

interface Told { s: Spec; about: About; part: LoadedPart; at: Conditions; label: string; selector: string; seen: Seen & { subject: DomElement }; steady: boolean; checks: Check[]; answer?: Omit<Check, "id">; reason?: Reason; said?: string; fault?: string; trial?: Trial; after?: Omit<Check, "id">; notes: string[]; pages: number; check?: string }

/** Causes that stand next to each other in the same way are one entry. */
function bundle(links: readonly Link[], elements: readonly DomElement[]): Entry[] {
  const tag = new Map(elements.map((e) => [e.selector, e.tag]));
  const by = new Map<string, Link[]>();
  for (const l of links) { const k = `${tag.get(l.from) ?? l.from}|${l.why}`; by.set(k, [...(by.get(k) ?? []), l]); }
  return [...by.values()].map((g) => ({ title: g.length > 2 ? `${g.length} ${tag.get(g[0].from)} elements` : g.map((l) => l.from).join(" and "), text: g[0].why }));
}
/** At most `most` entries. The rest is counted, never dropped without a word. */
const upTo = (list: Entry[], most: number): Entry[] => (list.length <= most ? list : [...list.slice(0, most - 1), { title: `and ${list.length - most + 1} more`, text: "in the result file" }]);
const say = (e: Entry): string => `${e.title} (${e.text})`;

async function report(ctx: CheckContext, r: Told): Promise<FrontResult> {
  const { about, part, at, label, selector, seen, trial, answer, reason, after } = r;
  const { subject } = seen;
  const all = subject.index < seen.sight.elements.length ? seen.sight.elements : [...seen.sight.elements, subject];
  const links = linksAround(all, subject, seen.facts);
  if (seen.over) links.unshift({ from: seen.over, to: subject.selector, kind: "could affect", why: "lies over it" });
  const into = walk(links, subject.selector, "into");
  const onto = walk(links, subject.selector, "from");
  // Neighbours in one row affect each other. They are named once.
  const outward = onto.direct.filter((l) => !into.direct.some((i) => i.from === l.to));
  const path = pathOf(all, subject);
  const parent = path[path.length - 1];
  const past = notHolding(all, subject, seen.facts);
  const does = (p: DomElement): string => (past.has(p.selector) ? `${round2(boxIn(p).width)} px wide, does not hold it or cut it off` : doesTo(p));
  const could = bundle(into.direct, all);
  if (into.indirect.length) could.push({ title: `${into.indirect.length + into.left} more, further away`, text: into.indirect.slice(0, 3).join(", ") });
  const moved = trial?.groups ?? [];
  const tried = trial && cssText(trial.css);
  for (const g of moved) for (const m of g.members) links.push({ from: trial!.css[0].selector, to: m, kind: "moved in this trial", why: g.text });

  // What is off by itself stays off whatever its parent does.
  const inside = (e: DomElement) => e === subject || pathOf(all, e).includes(subject);
  const own = ownFaults(all, new Set([subject.parent, ...all.filter(inside).map((e) => e.index)]));
  const kept = trial?.groups.length ? ownFaults(trial.sight.elements, new Set(trial.sight.elements.map((e) => e.index))) : [];
  const ownText = (o: Own) => `${o.selector} ${o.text}.${kept.some((k) => k.selector === o.selector && k.text === o.text) ? " It keeps that in the trial, so it is a difference of its own." : " That is a difference of its own."}`;

  const now = new Map(trial?.sight.elements.map((e) => [e.selector, e]));
  const aside = trial?.groups.length ? all.filter((e) => (part.part.keep.includes(e.selector) || e.layout?.position === "fixed") && e !== subject && sameBoxes(e, now.get(e.selector))).map((e) => e.selector) : [];
  const box = boxIn(subject);
  const from = parent ? boxIn(parent) : undefined;
  const place = `${round2(box.x)}, ${round2(box.y)} on the screen${from ? ` and ${round2(box.x - from.x)}, ${round2(box.y - from.y)} inside ${parent.selector}` : ""}; ${round2(box.width)} by ${round2(box.height)} px`;
  const lines = [
    `Where it is: ${place}`,
    `Contains it: ${[`${WINDOW} (${at.width} px)`, ...path.map((p) => `${p.selector} (${does(p)})`)].join(" > ")}`,
    `Could affect it: ${upTo(could, 6).map(say).join("; ") || "nothing that the layout tells"}`,
    ...(outward.length ? [`It could affect: ${upTo(bundle(outward.map((l) => ({ ...l, from: l.to })), all), 4).map(say).join("; ")}`] : []),
    ...(trial?.took ? [`Tried: ${tried}`] : []),
    ...(moved.length ? upTo(moved.map((g) => ({ title: g.name, text: g.text })), 6).map((g) => `Moved in this trial: ${g.title}: ${g.text}`) : []),
    ...(moved.length && trial!.rode ? [`${trial!.rode} more only went along with what is around them.`] : []),
    ...(aside.length ? [`Stayed where it is: ${aside.slice(0, 6).join(", ")}`] : []),
    ...own.slice(0, 3).map((o) => `On its own: ${ownText(o)}`),
  ];

  const shown = moved.find((g) => g.members.includes(selector)) ?? moved[0];
  const helped = answer?.verdict === "fail" && after?.verdict === "pass";
  const later = r.fault && trial ? trial.sight.elements.find((x) => x.selector === subject.selector) : undefined;
  const cured = !!later && !faultOf(trial!.sight.elements, later, seen.facts, at.width);
  const outcome = !trial ? "" : !trial.restored || !trial.took ? r.checks.find((c) => c.id === (trial.took ? "restored" : "trial"))!.detail
    : helped ? `With ${tried} in a trial the finding went away. That supports it as the reason, and does not rule out others.`
    : answer?.verdict === "fail" && after ? `With ${tried} in a trial the finding ${after.verdict === "fail" ? "stayed." : `could not be measured. ${after.detail}`}`
    : cured ? `With ${tried} in a trial that is no longer so.`
    : trial.shares[0] ? `Tried ${tried}: ${trial.shares[0]}`
    : shown ? `Tried ${tried}. ${shown.name}: ${shown.text}.` : `Tried ${tried}: nothing moved.`;
  const gone = answer?.verdict === "pass";
  const first = answer ? `${gone ? "The finding is not there any more. " : ""}${answer.detail.startsWith("At ") || answer.detail.includes(label) ? "" : `At ${label}: `}${answer.detail}` : r.fault ?? (own.length ? ownText(own[0]) : `${selector} is at ${place}.`);
  const unsure = !r.steady || (trial && !trial.restored);
  const inPlace = at.css?.length ? `Looked at with ${cssText(at.css as CssChange[])} in place. ` : "";
  const headline = inPlace + (!r.steady ? `${r.checks.find((c) => c.id === "replay")!.detail} The map shows only what lies around ${selector}.` : [first, r.said ?? "", gone ? "" : (reason?.said ?? ""), outcome].filter(Boolean).join(" "));
  const verdict: Verdict = unsure ? "unknown" : (answer?.verdict ?? "skipped");

  const evidence = [await saveEvidence(ctx.outDir, "why-map", await drawMap({
    path: [{ title: WINDOW, text: `${at.width} px wide` }, ...(path.length > 6 ? [{ title: `${path.length - 5} boxes`, text: path.slice(0, path.length - 5).map((p) => p.selector).join(" > ") }, ...path.slice(-5).map((p) => ({ title: p.selector, text: does(p) }))] : path.map((p) => ({ title: p.selector, text: does(p) })))],
    subject: { title: selector, text: `${round2(box.width)} by ${round2(box.height)} px` }, could: upTo(could, 10),
    ...(trial?.took ? { tried: { title: "Tried", text: tried! } } : {}), moved: upTo(moved.map((g) => ({ title: g.name, text: g.text })), 10), stayed: aside.slice(0, 6),
  }))];
  const mark = (x: DomElement | undefined, text: string, color?: string) => (x ? [{ box: boxIn(x), label: text, ...(color ? { color } : {}) }] : []);
  const panel = (name: string, x: Sight, list: readonly DomElement[]) => ({ label: `${name}, ${label}`, image: x.image, marks: [...mark(list.find((k) => k.selector === selector), selector), ...(trial && trial.css[0].selector !== selector ? mark(list.find((k) => k.selector === trial.css[0].selector), trial.css[0].selector, "#1d4ed8") : [])] });
  evidence.push(await saveEvidence(ctx.outDir, "why-page", await sideBySide([panel("Now", seen.sight, all), ...(moved.length ? [panel("In the trial", trial!.sight, trial!.sight.elements)] : [])], { x: 0, y: 0, width: seen.sight.image.width, height: seen.sight.image.height }, 0)));

  const target = part.key ? { part: part.key } : { url: part.part.url, selector: part.part.target };
  return {
    verdict, headline, checks: r.checks, part, evidence, notes: r.notes,
    ...(r.check ? { where: { finding: { ...at, check: r.check, selector } } } : {}),
    lead: trial?.shares.slice(1), list: { title: "The map in words", items: lines },
    details: { selector, show: lines },
    full: { selector, conditions: at, finding: about.finding?.id ?? r.check, pages: r.pages, contains: path.map((p) => p.selector), couldAffectIt: into, itCouldAffect: onto, links, ...(trial ? { trial: { css: trial.css, applied: trial.sight.applied, moved, rodeAlong: trial.rode, shares: trial.shares, stayed: aside } } : {}), own },
    tested: `${label}, opened ${r.pages} times${of(about.finding)}`,
    skipped: ["other window widths and states", ...(trial ? ["other changes: one value was tried, so other reasons are possible"] : ["a trial: nothing was changed, so nothing here was seen to move"])],
    next: [
      ...(helped && trial ? [action("Try that change everywhere before you use it", "preview", { ...target, tries: [together([...(at.css ?? []), ...trial.css])], ...(about.finding ? { run: about.finding.run.id } : { widths: [at.width], ...(at.state ? { states: [at.state] } : {}), ...(at.scenario ? { scenarios: [at.scenario] } : {}) }) })] : []),
      ...(gone ? [action("Run the check again", "auto", { again: about.finding?.run.id ?? true })] : []),
    ],
  };
}
