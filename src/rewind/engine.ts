// Looking at the component in one state of the page, with or without values from an earlier look.
//
// Three inputs decide three things. The saved look: the values of the chosen fields. Today's page:
// everything that has to survive. The page with those values on it: what really rendered and worked.
import { setTimeout as sleep } from "node:timers/promises";
import sharp from "sharp";
import { cleanPageText, InputError, MOVE_SCRIPT, STOP_SCRIPT, type CaptureSession, type LostRequest } from "../capture.js";
import { loadImage, type RawImage } from "../compare.js";
import { onPage, StepError, takeStep, type CheckContext } from "../checks/page.js";
import { rasterCrop, type Verdict } from "../checks/verdict.js";
import { isLoopbackHost } from "../confine.js";
import type { Rect } from "../types.js";
import { encodePaint, FIELDS, type Behaviour, type Component, type ExpectStep, type Field, type FieldValues, type TypeStep } from "./spec.js";
import { ANY_PRIVATE, FIRM, HIDE, PRIVATE, WATCH } from "./private.js";
import { takeSurvey, type Seen, type SurveyArgs, type Target } from "./survey.js";

/** A chosen field and the value it gets. */
export interface Paint {
  field: Field;
  value: string | number;
}

export interface Shot extends Seen {
  width: number;
  /** "base", or the id of the behaviour that led here. */
  state: string;
  /** The window as a picture, with the redacted parts already painted over. */
  image: RawImage;
  /** The state could not be reached. Nothing else of this shot can be trusted then. */
  stop?: string;
  behaviour?: { verdict: Verdict; detail: string };
  /** Chosen fields whose value was not in effect at the end, although it was set again. */
  lost: Field[];
  /** The page replaced the element while the steps ran, so the values were set a second time. */
  again: boolean;
  /** Reasons not to trust how the page was drawn (a missing font, a failed file). */
  unclean: string[];
  notes: string[];
  browser: string;
  /** The rest of a part that is longer than the window, or scrolls inside: one picture for each screenful. */
  further: { image: RawImage; seen: Seen }[];
  /** There are more screenfuls than were looked at. */
  notAll: boolean;
  /** After this check the part is closed or gone, on a page that was reached as it should be. */
  away?: true;
  /** Looks that agreed took the place of one that was drawn a little differently. */
  voted?: true;
}

const EXPECT_MS = 2_000;
const STATE_MS = 40_000;
const UNCLEAN = /did not load|fallback font|web font|server answered [45]|^Blocked|did not finish loading|error page|stabilising style/i;
/** The two warnings about requests. Which of them matter is told by `needed`. */
const LOST = /^\d+ files? the page needs did not load|^Blocked \d+ requests? to /;
/** Style sheets of these hosts hold only fonts. Without them the page is drawn in its next font, the same in every opening. */
const FONT_HOSTS = /^(fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net|api\.fontshare\.com|rsms\.me)$/i;
const ASYNC_SCRIPTS = `[...document.scripts].filter((s) => s.src && s.async).map((s) => s.src)`;

/**
 * A lost request without which the page is not the one people see: a style sheet, a picture, a script
 * the page waits for, anything of the page's own that is drawn. Not needed: data a page asks for,
 * its icon in the tab, and from outside a font or a script nobody waits for (statistics). The page
 * is opened twice and compared, so what these leave open is the same every time.
 */
function needed(l: LostRequest, later: ReadonlySet<string>): boolean {
  let outside = false;
  let host = "";
  try {
    const u = new URL(l.url);
    host = u.hostname;
    outside = /^https?:$/.test(u.protocol) && !isLoopbackHost(host);
  } catch {
    // Not an address: judged by its kind alone.
  }
  if (l.type === "script") return !(outside && later.has(l.url));
  if (l.type === "font") return !outside;
  if (l.type === "stylesheet") return !(outside && FONT_HOSTS.test(host));
  return l.type === "image" || l.type === "media" || l.type === "document";
}
export const WITHOUT = "Compared without what did not load and does not decide how the page is drawn:";
const shownHost = (l: LostRequest): string => { try { return cleanPageText(new URL(l.url).host).slice(0, 80) || "a file"; } catch { return "an address"; } };

/** The page keeps asking its server for something. Fine, as long as it looks the same twice. */
export const BUSY = "The page keeps loading data, so it was looked at some seconds after it had loaded.";

interface Before {
  value: string;
  priority: string;
}

// Built from text, so the page side needs no DOM types and tsx adds no helpers to it.
const SET = new Function(
  "el",
  "list",
  `return list.map(({ field, css, back }) => {
     const was = { value: el.style.getPropertyValue(field), priority: el.style.getPropertyPriority(field) };
     if (back) { if (back.value) el.style.setProperty(field, back.value, back.priority); else el.style.removeProperty(field); }
     else el.style.setProperty(field, css, "important");
     return was;
   });`,
) as (el: unknown, list: { field: Field; css?: string; back?: Before }[]) => Before[];

/** Put typed values on the one element, or take them off again. Only fields and values encodePaint knows get here. */
async function put(s: CaptureSession, target: string, list: { field: Field; css?: string; back?: Before }[]): Promise<Before[]> {
  const l = s.page.locator(target);
  const n = await l.count();
  if (n !== 1) throw new StepError(n ? `${target} matches ${n} elements, not one` : `${target} is not on the page any more`);
  return l.evaluate(SET, list);
}
export const paintOn = async (s: CaptureSession, target: string, paint: readonly Paint[]): Promise<Before[]> => put(s, target, paint.map((p) => ({ field: p.field, css: encodePaint(p.field, p.value) })));

const VISIBLE = new Function("els", "return els.filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && (typeof el.checkVisibility !== 'function' || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })); }).length") as (els: unknown[]) => number;
const FOCUSED = new Function("el", "return el.getRootNode().activeElement === el") as (el: unknown) => boolean;
const GUARD = new Function("el", "const g = { el, hit: false, on: (e) => { if (e.composedPath()[0] !== el) { g.hit = true; e.preventDefault(); e.stopImmediatePropagation(); } } }; el.__typing = g; addEventListener('beforeinput', g.on, true)") as (el: unknown) => void;
const UNGUARD = new Function("el", "const g = el.__typing; delete el.__typing; if (g) removeEventListener('beforeinput', g.on, true); return !!g && g.hit") as (el: unknown) => boolean;
const STATE = new Function("el", "name", "return name === 'checked' || name === 'disabled' || name === 'open' || name === 'selected' ? String(el[name] ?? el.hasAttribute(name)) : String(el.getAttribute(name))") as (el: unknown, name: string) => string;
const FIELD = new Function("el", "target", "return { type: (el.type || '').toLowerCase(), tag: el.tagName, inside: (() => { for (let x = el; x; x = (x.getRootNode() || {}).host) if (x.closest(target)) return true; return false; })() }") as (el: unknown, target: string) => { type: string; tag: string; inside: boolean };

/** Remembers private fields, in the page and in the pages embedded in it. */
export async function watch(s: CaptureSession): Promise<void> {
  await s.page.evaluate(WATCH);
  // A frame that does not answer is taken as private when the picture is made.
  await Promise.all(s.page.frames().slice(1, 21).map((f) => Promise.race([f.evaluate(WATCH), sleep(500)]).catch(() => undefined)));
}

/** Type into a field of the component. Not into a password, card or code field, and not anywhere else on the page. */
async function typeInto(s: CaptureSession, c: Component, step: TypeStep): Promise<void> {
  const l = s.page.locator(step.target);
  const say = (why: string) => new StepError(`type into ${step.target}: ${why}`);
  const n = await l.count();
  if (n !== 1) throw say(n ? `it matches ${n} elements, not one` : "nothing on the page matches it");
  const f = await l.evaluate(FIELD, c.target);
  if (!f.inside) throw say("it is not inside the component");
  if (!(f.tag === "TEXTAREA" || (f.tag === "INPUT" && /^(text|search|email|tel|url|number)$/.test(f.type)))) throw say(f.type === "password" ? "nothing is typed into password fields" : "it is not a text field");
  await watch(s);
  if (await l.evaluate(FIRM)) throw say("nothing is typed into password, card or code fields");
  try {
    await l.fill("", { timeout: 5_000 });
    if (step.text) {
      // A page can move the focus while keys arrive. Then nothing more is typed, and nothing elsewhere.
      await l.evaluate(GUARD);
      await l.pressSequentially(step.text, { timeout: 10_000 });
      if (await l.evaluate(UNGUARD)) throw new Error("the page moved the focus to another field");
    }
  } catch (err) {
    throw say(/timeout/i.test((err as Error).message) ? "not possible (hidden, covered or not editable)" : (err as Error).message.split("\n")[0]);
  }
  s.assertStayed();
}

// Browsers paint only what changed, and the edge of a round control comes out a little different
// depending on what was painted before it. Everything is painted anew before the picture is taken.
const REPAINT = `(async () => {
  const s = new CSSStyleSheet();
  s.replaceSync("html { opacity: 0.999 !important; transition: none !important; }");
  const frames = () => new Promise((r) => { const t = setTimeout(r, 500); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); r(); })); });
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
  await frames();
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== s);
  await frames();
})()`;

/** Boxes of embedded pages that show a private field. What they show is not surveyed, only whether they do. */
async function privateFrames(s: CaptureSession): Promise<Rect[]> {
  const out: Rect[] = [];
  for (const f of s.page.frames().slice(1, 21)) {
    const el = await f.frameElement().catch(() => undefined);
    const box = await el?.boundingBox().catch(() => null);
    if (!box) continue;
    // One that cannot be asked is taken as private.
    if (await Promise.race([f.evaluate(WATCH).then(() => f.evaluate(ANY_PRIVATE)), sleep(2_000, true)]).catch(() => true)) out.push(box);
  }
  return out;
}

/** The window as it is now and what is on it, with nothing private in the picture. */
async function look(s: CaptureSession, args: Omit<SurveyArgs, "hidden">): Promise<{ image: RawImage; seen: Seen }> {
  await watch(s);
  await s.page.evaluate(`${HIDE}("on", ${JSON.stringify(args.redact)})`).catch(() => false);
  try {
    await s.page.evaluate(REPAINT);
    const frames = await privateFrames(s);
    const { screenshot } = await s.capture({ dom: false });
    // Asked after the picture: a page can set its own style sheets again at any time.
    const hidden = await s.page.evaluate(`${HIDE}("held")`).catch(() => false);
    await s.page.evaluate(`${HIDE}("off")`);
    const seen = await takeSurvey(s, { ...args, hidden: hidden === true });
    return { image: paintOver(await loadImage(screenshot), [...seen.redact, ...frames]), seen };
  } finally {
    await s.page.evaluate(`${HIDE}("off")`).catch(() => undefined);
  }
}

/** Screenfuls of a part that does not fit the window, and of what scrolls inside it. */
const MOST_FURTHER = 8;
// Goes to the n-th of them and says how many there are.
const FURTHER = new Function(
  "t",
  "n",
  `const up = (e) => e.assignedSlot || e.parentElement || (e.getRootNode() || {}).host;
   const can = (e, k) => /auto|scroll/.test(getComputedStyle(e)["overflow" + k]);
   const stops = [];
   let box = up(t);
   while (box && box !== document.documentElement && box !== document.body && !(can(box, "Y") && box.scrollHeight > box.clientHeight + 4)) box = up(box);
   if (!box || box === document.body) box = document.scrollingElement;
   const top = box === document.scrollingElement ? 0 : box.getBoundingClientRect().top, high = box.clientHeight || innerHeight;
   const from = t.getBoundingClientRect().top - top + box.scrollTop, tall = t.getBoundingClientRect().height;
   for (let y = high * 0.85; from + tall > y + high * 0.15 + 4; y += high * 0.85) stops.push([box, y, 0]);
   const all = [t];
   for (const e of all) { all.push(...e.children); if (e.shadowRoot) all.push(...e.shadowRoot.children); }
   for (const e of all) {
     const ys = [0], xs = [0];
     if (can(e, "Y") && e.clientHeight > 8) for (let y = e.clientHeight * 0.85; y + e.clientHeight * 0.15 + 4 < e.scrollHeight; y += e.clientHeight * 0.85) ys.push(y);
     if (can(e, "X") && e.clientWidth > 8) for (let x = e.clientWidth * 0.85; x + e.clientWidth * 0.15 + 4 < e.scrollWidth; x += e.clientWidth * 0.85) xs.push(x);
     for (const y of ys) for (const x of xs) if (x || y) stops.push([e, y, x]);
   }
   const at = stops[n];
   if (at) { if (at[0] !== box) at[0].scrollIntoView({ block: "center", behavior: "instant" }); at[0].scrollTo({ top: at[1], left: at[2], behavior: "instant" }); }
   return stops.length;`,
) as (t: unknown, n: number) => number;

// What of the part is where, so that a step that opens or fills something can be told from one that does not.
const LAYOUT = new Function(
  "t",
  `const all = [t], b0 = t.getBoundingClientRect(), out = [];
   for (const e of all) { all.push(...e.children); if (e.shadowRoot) all.push(...e.shadowRoot.children); }
   for (const e of all) { const b = e.getBoundingClientRect(); out.push([Math.round(b.x - b0.x), Math.round(b.y - b0.y), Math.round(b.width), Math.round(b.height), e.scrollWidth, e.scrollHeight, e.getAttribute("class") || "", typeof e.checkVisibility !== "function" || e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })].join()); }
   // What is drawn into a canvas, or behind a closed door, can change without anything moving.
   return all.some((e) => /^(CANVAS|VIDEO|IFRAME|OBJECT|EMBED)$/.test(e.tagName) || (e.tagName.includes("-") && !e.shadowRoot)) ? "" : out.join(";");`,
) as (t: unknown) => string;

// Boxes of what is not compared, and of embedded pages. What moves there is not waited for.
const NOT_LOOKED_AT = `((list) => {
  const out = [], look = (root) => { for (const e of root.querySelectorAll("*")) { if (e.localName === "iframe" || list.some((s) => e.matches(s))) { const b = e.getBoundingClientRect(); out.push([b.x, b.y, b.right, b.bottom]); } if (e.shadowRoot) look(e.shadowRoot); } };
  look(document);
  return out;
})`;

/**
 * Waits until what starts when it is scrolled to has come to rest: the same picture three times in a
 * row, apart from the parts that are not compared. Tells whether it did.
 */
async function quiet(s: CaptureSession, skip: readonly string[], ms = 2_500): Promise<boolean> {
  const until = Date.now() + ms;
  const boxes = (await s.page.evaluate(`${NOT_LOOKED_AT}(${JSON.stringify(skip)})`).catch(() => [])) as number[][];
  const same = async (a: Buffer, b: Buffer): Promise<boolean> => {
    if (a.equals(b)) return true;
    if (!boxes.length) return false;
    const [x, y] = await Promise.all([a, b].map((v) => sharp(v).raw().toBuffer({ resolveWithObject: true })));
    const { width, height, channels } = x.info;
    if (width !== y.info.width || height !== y.info.height) return false;
    // A JPEG mixes what is within one block of 16 pixels.
    const off = boxes.map(([l, t, r, d]) => [Math.floor(l / 16) * 16 - 16, Math.floor(t / 16) * 16 - 16, Math.ceil(r / 16) * 16 + 16, Math.ceil(d / 16) * 16 + 16]);
    for (let py = 0; py < height; py++) {
      const row = off.filter((m) => py >= m[1] && py < m[3]);
      for (let px = 0; px < width; px++) {
        const m = row.find((q) => px >= q[0] && px < q[2]);
        if (m) { px = m[2] - 1; continue; }
        const i = (py * width + px) * channels;
        for (let c = 0; c < channels; c++) if (x.data[i + c] !== y.data[i + c]) return false;
      }
    }
    return true;
  };
  // What starts on scrolling starts with a frame, and on a slow computer that can come after three pictures.
  await s.page.evaluate(`Promise.race([new Promise((ok) => { let n = 3; const f = () => (n-- ? requestAnimationFrame(f) : ok()); f(); }), new Promise((ok) => setTimeout(ok, 1000))])`).catch(() => undefined);
  let last: Buffer | undefined;
  for (let alike = 0; alike < 2 && Date.now() < until; ) {
    const now = await s.page.screenshot({ type: "jpeg", quality: 60, timeout: 5_000 }).catch(() => undefined);
    if (!now) return true;
    alike = last && (await same(last, now)) ? alike + 1 : 0;
    last = now;
    if (alike >= 2) return true;
    await sleep(150);
  }
  return false;
}

const words = (t: string): string => cleanPageText(t.replace(/\s+/g, " ")).slice(0, 80);

/** Whether an expectation holds now, and what was seen. */
async function holds(s: CaptureSession, c: Component, e: ExpectStep): Promise<{ ok: boolean; saw: string }> {
  const l = s.page.locator(e.target);
  if (e.is === "count") {
    const n = await l.evaluateAll(VISIBLE);
    return { ok: n === e.value, saw: `${n} visible` };
  }
  const n = await l.count();
  if (e.is === "hidden") {
    const shown = await l.evaluateAll(VISIBLE);
    return { ok: shown === 0, saw: shown ? "it is visible" : "it is not visible" };
  }
  if (n !== 1) return { ok: false, saw: n ? `it matches ${n} elements` : "it is not there" };
  if (e.is === "visible") {
    const ok = (await l.evaluateAll(VISIBLE)) === 1;
    return { ok, saw: ok ? "it is visible" : "it is not visible" };
  }
  if (e.is === "focused") {
    const ok = await l.evaluate(FOCUSED);
    return { ok, saw: ok ? "it has the focus" : "it does not have the focus" };
  }
  const value = e.is === "text" ? (await l.innerText()).replace(/\s+/g, " ").trim() : e.is === "value" ? await l.inputValue().catch(() => "") : await l.evaluate(STATE, e.name as string);
  // What is painted over in pictures is not told in words either.
  return { ok: value === e.value, saw: value !== e.value && (await l.evaluate(PRIVATE, c.redact)) ? "it is something else (private, so not shown)" : `"${words(value)}"` };
}

const wanted = (e: ExpectStep): string => `${e.target} ${e.is}${e.name ? ` ${e.name}` : ""}${e.value !== undefined ? ` ${typeof e.value === "string" ? `"${e.value}"` : e.value}` : ""}`;

/** Run one listed behaviour on the open page and say whether it still works. */
export async function behave(s: CaptureSession, c: Component, b: Behaviour): Promise<{ verdict: Verdict; detail: string }> {
  const expects = b.steps.filter((x): x is ExpectStep => x.op === "expect");
  // Reading a value asks whether it is private, which only works once private fields are remembered.
  await watch(s);
  const before = await Promise.all(expects.map((e) => holds(s, c, e)));
  let met = 0;
  for (const step of b.steps) {
    try {
      if (step.op === "type") await typeInto(s, c, step);
      else if (step.op === "expect") {
        const until = Date.now() + EXPECT_MS;
        let r = await holds(s, c, step);
        while (!r.ok && Date.now() < until) {
          await sleep(50);
          r = await holds(s, c, step);
        }
        if (!r.ok) return { verdict: "fail", detail: `"${b.id}" does not work: expected ${wanted(step)}, but ${r.saw}.` };
        met++;
      } else await takeStep(s, step);
      await watch(s);
    } catch (err) {
      if (!(err instanceof StepError)) throw err;
      return { verdict: "fail", detail: `"${b.id}" does not work: ${err.message}.` };
    }
  }
  // An expectation that held before anything was done says nothing about what the steps do.
  if (before.every((x) => x.ok)) return { verdict: "unknown", detail: `"${b.id}" proves nothing: everything it expects was already so before its first step.` };
  return { verdict: "pass", detail: `"${b.id}" works: ${met} of ${expects.length} expectations met.` };
}

/** Paint over every part that must not be kept. Done before a picture is compared, saved or shown. */
function paintOver(img: RawImage, boxes: readonly Rect[]): RawImage {
  if (!boxes.length) return img;
  const data = Buffer.from(img.data);
  for (const b of boxes) {
    const r = b.width > 0 && b.height > 0 ? rasterCrop(b, img) : undefined;
    if (!r) continue;
    for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) data.writeUInt32LE(0xff808080, (y * img.width + x) * 4);
  }
  return { ...img, data };
}

export interface Ask {
  width: number;
  check?: Behaviour;
  paint?: readonly Paint[];
  /** Fields that have a value of their own in this state today; the paint is taken off before looking. */
  drop?: ReadonlySet<Field>;
  /** Also look at what of the part lies outside the window; after a check, when its steps changed the layout. */
  further?: boolean;
}

/** Stands for a part that a check removed from the page. */
const NOT_THERE: Target = {
  fields: Object.fromEntries(FIELDS.map((f) => [f, { no: "the part is not on the page then" }])) as FieldValues,
  box: { x: 0, y: 0, width: 0, height: 0 }, shown: false, clips: false, border: 0, reach: 0, inner: [], contrast: [], marks: [], shares: [],
  identity: { tag: "", id: "", role: "", type: "", name: "", around: [], parts: [] },
};

/** Open the page fresh, bring it into one state and look. The context is thrown away afterwards. */
export async function observe(ctx: CheckContext, c: Component, url: string, ask: Ask): Promise<Shot> {
  let shot: Shot | undefined;
  const empty = (stop: string, browser: string): Shot => ({
    width: ask.width, state: ask.check?.id ?? "base", image: { data: Buffer.alloc(4), width: 1, height: 1 } as RawImage, stop, lost: [], again: false, unclean: [], notes: [], browser,
    survey: { rows: [], styles: [], truncated: false, overflowX: 0, matches: 0, keep: [], mayInherit: [], ignore: [] }, redact: [], ignore: [], covered: [], unmatched: [], frames: [], further: [], notAll: false,
  });
  const args = { target: c.target, keep: c.keep, mayInherit: c.mayInherit, redact: c.redact, ignore: c.ignore };
  let lostRequests: readonly LostRequest[] = [];
  let later = new Set<string>();
  const onLost = (l: readonly LostRequest[]) => void (lostRequests = l);
  const warnings = await onPage({ ...ctx, colorScheme: c.colorScheme, reuseBrowser: true }, { url, width: ask.width, height: c.viewport.height, onLost }, STATE_MS, true, async (s) => {
    const browser = s.page.context().browser()?.version() ?? "";
    let behaviour: Shot["behaviour"];
    let back: Before[] = [];
    let before: string | undefined;
    const layout = async () => ((await s.page.locator(c.target).count()) === 1 ? s.page.locator(c.target).evaluate(LAYOUT) : undefined);
    if (lostRequests.some((l) => l.type === "script")) later = new Set((await s.page.evaluate(ASYNC_SCRIPTS)) as string[]);
    try {
      await watch(s);
      // A panel can wait for the end of its own transition before it closes.
      await s.page.evaluate(MOVE_SCRIPT);
      for (const step of c.steps) {
        await takeStep(s, step);
        await watch(s);
      }
      if (c.steps.length) {
        await s.page.evaluate(STOP_SCRIPT);
        await s.page.evaluate(MOVE_SCRIPT);
      }
      if (ask.paint) back = await paintOn(s, c.target, ask.paint);
      if (ask.check && ask.further) before = await layout();
      if (ask.check) behaviour = await behave(s, c, ask.check);
      await s.page.evaluate(STOP_SCRIPT);
      const there = !ask.check || (await s.page.locator(c.target).count()) > 0;
      if (there && ask.paint && ask.drop?.size) await put(s, c.target, ask.paint.flatMap((p, i) => (ask.drop?.has(p.field) ? [{ field: p.field, back: back[i] }] : [])));
    } catch (err) {
      if (!(err instanceof StepError)) throw err;
      shot = empty(`The state could not be reached: ${err.message}.`, browser);
      return;
    }
    // Where something never rests, the next places are given less time.
    const skip = [...c.ignore, ...c.redact];
    let rests = await quiet(s, skip);
    let { image, seen } = await look(s, args);
    const kept = ask.paint?.filter((p) => !ask.drop?.has(p.field)) ?? [];
    const off = () => kept.filter((p) => { const v = seen.target?.fields[p.field]; return !v || !("value" in v) || v.value !== (typeof p.value === "string" ? p.value.toLowerCase() : p.value); }).map((p) => p.field);
    let lost = off();
    let again = false;
    // The page drew the element anew while the steps ran. The same single match gets the values once more.
    if (lost.length && seen.survey.matches === 1) {
      await paintOn(s, c.target, kept);
      again = true;
      ({ image, seen } = await look(s, args));
      lost = off();
    }
    const further: Shot["further"] = [];
    let stops = 0;
    // After steps that moved and opened nothing, the rest is what it was when the page opened.
    if (ask.further && seen.target?.shown && !(ask.check && before && before === (await layout()))) {
      const l = s.page.locator(c.target);
      for (let n = 0; n < MOST_FURTHER; n++) {
        stops = await l.evaluate(FURTHER, n);
        if (n >= stops) break;
        rests = (await quiet(s, skip, rests ? 2_500 : 800)) && rests;
        const at = await look(s, args);
        further.push(at);
      }
    }
    shot = { ...seen, width: ask.width, state: ask.check?.id ?? "base", image, ...(behaviour ? { behaviour } : {}), lost, again, unclean: [], notes: [], browser, further, notAll: stops > MOST_FURTHER };
  });
  if (!shot) throw new Error("The page was not looked at.");
  const bad = lostRequests.filter((l) => needed(l, later));
  for (const w of warnings) if (/did not go idle/.test(w)) shot.notes.push(BUSY); else if (LOST.test(w) && lostRequests.length) continue; else (UNCLEAN.test(w) ? shot.unclean : shot.notes).push(w);
  if (bad.length) {
    const [first] = bad;
    const outside = !needed({ ...first, type: "font" }, later);
    shot.unclean.push(outside
      ? `a ${first.type} from ${shownHost(first)} is missing. A page with listed behaviour is opened without anything from outside this computer, so nothing can be sent there. Give the page a local copy of that file.`
      : (warnings.find((w) => LOST.test(w) && !w.startsWith("Blocked")) ?? `a ${first.type} from ${shownHost(first)} did not load.`));
  } else if (lostRequests.length) {
    const from = [...new Set(lostRequests.map((l) => `${shownHost(l)} (${l.type})`))];
    shot.notes.push(`${WITHOUT} ${from.slice(0, 3).join(", ")}${from.length > 3 ? ` and ${from.length - 3} more` : ""}.`);
  }
  // A check that closes or removes the part (Escape, Cancel) is judged by what it expects.
  if (!shot.stop && ask.check && shot.survey.matches < 2 && !shot.target?.shown) {
    shot.away = true;
    shot.target ??= NOT_THERE;
    shot.lost = [];
  }
  if (!shot.stop && !shot.away && shot.survey.matches !== 1) shot.stop = shot.survey.matches ? `${c.target} matches ${shot.survey.matches} elements. Give the part a selector of its own, such as an id: nothing is tried on a guess.` : `Nothing on the page matches ${c.target}.`;
  if (!shot.stop && !shot.away && !shot.target?.shown) shot.stop = `${c.target} is on the page but not visible in this state.`;
  return shot;
}

/** Runs jobs a few at a time and stops starting new ones after `ms`. */
export function pool(size: number, ms: number): <T>(job: () => Promise<T>) => Promise<T> {
  const until = Date.now() + ms;
  let free = size;
  const waiting: (() => void)[] = [];
  return async (job) => {
    if (free > 0) free--;
    else await new Promise<void>((r) => waiting.push(r));
    try {
      if (Date.now() > until) throw new OutOfTime(`Stopped after ${Math.round(ms / 1000)} s. Use fewer widths or checks, or a page that loads faster.`);
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}
export class OutOfTime extends Error {}

const has = (b: Rect, x: number, y: number): boolean => x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height;
export const grow = (b: Rect, by: number): Rect => ({ x: b.x - by, y: b.y - by, width: b.width + 2 * by, height: b.height + 2 * by });

/** Pixels that differ between two pictures of one window, outside the boxes to skip. */
export function changedPixels(a: RawImage, b: RawImage, skip: readonly Rect[], only?: Rect): { count: number; box?: Rect; most?: number } {
  if (a.width !== b.width || a.height !== b.height) return { count: a.width * a.height, box: { x: 0, y: 0, width: a.width, height: a.height } };
  let [count, most] = [0, 0];
  let [x0, y0, x1, y1] = [a.width, a.height, -1, -1];
  const area = only ? rasterCrop(only, a) : { x: 0, y: 0, width: a.width, height: a.height };
  if (!area) return { count: 0 };
  for (let y = area.y; y < area.y + area.height; y++) {
    const across = skip.filter((s) => y >= s.y - 1 && y < s.y + s.height + 1);
    for (let x = area.x; x < area.x + area.width; x++) {
      const i = (y * a.width + x) * 4;
      const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
      if (d <= 12) continue;
      if (across.some((s) => has(s, x + 0.5, y + 0.5))) continue;
      count++;
      most = Math.max(most, d);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
  }
  return count ? { count, most, box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } } : { count };
}

const pixel = (img: RawImage, x: number, y: number): number[] => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const apart = (a: readonly number[], b: readonly number[]): number => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** One picture and what is on it. */
export type Look = Seen & { image: RawImage };

/** The value is right and the picture agrees with it, as far as so pale a difference can tell. */
export const FAINT = "the part has almost the colour of what is around it";

/**
 * Whether a new value can be seen: the computed value alone can be right on a part that something
 * covers. True or false when the picture tells; a reason when it cannot.
 */
export function canBeSeen(field: Field, from: string | number, to: string | number, was: Look, is: Look): true | string {
  const [t, n] = [was.target, is.target];
  if (!t || !n) return "the part was not seen";
  const img = is.image;
  const skip = [...was.redact, ...is.redact, ...was.ignore, ...is.ignore];
  const value = (f: Field): number[] | undefined => { const v = n.fields[f]; return "value" in v && typeof v.value === "string" ? rgb(v.value) : undefined; };
  const near = (image: RawImage, x: number, y: number, c: number[], tol = 9): boolean => { const i = (y * image.width + x) * 4; return Math.abs(image.data[i] - c[0]) + Math.abs(image.data[i + 1] - c[1]) + Math.abs(image.data[i + 2] - c[2]) <= tol; };
  const count = (b: Rect, test: (x: number, y: number) => boolean): { hit: number; of: number } => {
    const r = b.width > 0 && b.height > 0 ? rasterCrop(b, img) : undefined;
    let [hit, of] = [0, 0];
    if (r) for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) if (!skip.some((s) => has(s, x + 0.5, y + 0.5))) { of++; if (test(x, y)) hit++; }
    return { hit, of };
  };
  const { x, y, width, height } = n.box;
  if (typeof to === "string" && typeof from === "string") {
    const [a, b] = [rgb(from), rgb(to)];
    // A thin line, or one that lies between two pixels, is never drawn in its full colour: it is mixed
    // with what is behind it. Then the pixel went part of the way from the old colour to the new one,
    // or lies between the new ground and the new colour as it lay between the old ones.
    const ground = (l: Look): number[] | undefined => { const v = l.target!.fields["background-color"]; return "value" in v ? rgb(String(v.value)) : undefined; };
    const [g0, g1] = [ground(was), ground(is)];
    const share = (d: number[], along: number[]): number => {
      const long = along.reduce((s, v) => s + v * v, 0);
      if (long < 300) return 0;
      const n = d.reduce((s, v, i) => s + v * along[i], 0) / long;
      return d.every((v, i) => Math.abs(v - n * along[i]) <= 8) && n <= 1.05 ? n : 0;
    };
    const minus = (p: number[], q: number[]): number[] => p.map((v, i) => v - q[i]);
    const mixed = (px: number, py: number): boolean => {
      const [now, then] = [pixel(img, px, py), pixel(was.image, px, py)];
      if (share(minus(now, then), minus(b, a)) >= 0.3) return true;
      if (!g0 || !g1) return false;
      const n = share(minus(now, g1), minus(b, g1));
      return n >= 0.3 && Math.abs(n - share(minus(then, g0), minus(a, g0))) <= 0.15;
    };
    if (field === "color") {
      let hit = 0;
      // The old and the new colour can be close to each other: a letter has to come nearer to the new one.
      for (const i of n.inner) hit += count(i.box, (px, py) => { const d = apart(pixel(img, px, py), b); return (d <= 60 && d < apart(pixel(was.image, px, py), b)) || mixed(px, py); }).hit;
      return hit >= 3 || "no letters in that colour can be seen";
    }
    const strip = 2;
    const line = field !== "background-color";
    const box = !line ? n.box : field === "border-top-color" ? { x, y, width, height: strip } : field === "border-bottom-color" ? { x, y: y + height - strip, width, height: strip } : field === "border-left-color" ? { x, y, width: strip, height } : { x: x + width - strip, y, width: strip, height };
    const { hit, of } = count(box, (px, py) => (near(was.image, px, py, a) && near(img, px, py, b)) || (line && mixed(px, py)));
    if (!of) return "that part lies outside the window or is painted over";
    return hit >= Math.max(3, field === "background-color" ? of * 0.005 : 3) || "nothing in that colour can be seen there: something covers it";
  }
  const [r0, r1] = [Number(from), Number(to)].map((r) => Math.min(r, width / 2, height / 2));
  const [right, low] = [/right/.test(field), /bottom/.test(field)];
  const size = Math.ceil(Math.max(r0, r1));
  const corner: Rect = { x: right ? x + width - size : x, y: low ? y + height - size : y, width: size, height: size };
  // Distance from the arc's centre for a pixel in the corner, for a radius.
  const out = (px: number, py: number, r: number): number => { const dx = right ? px + 0.5 - (x + width - r) : x + r - px - 0.5; const dy = low ? py + 0.5 - (y + height - r) : y + r - py - 0.5; return dx > 0 && dy > 0 ? Math.hypot(dx, dy) - r : -1; };
  const own = [value("background-color"), value(low ? "border-bottom-color" : "border-top-color"), value(right ? "border-right-color" : "border-left-color")].filter((c) => c !== undefined);
  // Between the two arcs: outside a rounder corner now, or inside a squarer one.
  const between = (px: number, py: number): boolean => (r1 > r0 ? out(px, py, r1) > 1 && out(px, py, r0) < 0 : out(px, py, r0) > 1 && out(px, py, r1) < 0);
  // What lies just past the corner. The part can have the same colour, then only its border tells.
  const [ox, oy] = [Math.floor(right ? x + width + 1 : x - 2), Math.floor(low ? y + height + 1 : y - 2)];
  const past = ox >= 0 && oy >= 0 && ox < img.width && oy < img.height ? pixel(img, ox, oy) : undefined;
  let moved = 0;
  let edge = 0;
  let full = 0;
  let slight = 0;
  const { hit, of } = count(corner, (px, py) => {
    if (!between(px, py)) return false;
    const now = pixel(img, px, py);
    const same = apart(now, pixel(was.image, px, py)) <= 9;
    const mine = own.some((c) => apart(now, c) <= 9);
    const outer = past !== undefined && apart(now, past) <= 24;
    if (!same) moved++;
    else if (apart(now, pixel(was.image, px, py)) > 0) slight++;
    if (r1 <= r0) return mine || !same;
    // Also a heading or a picture in the part that fills its old corner: nothing changed there.
    if (mine && !outer) edge++;
    else if (same && !outer) full++;
    return outer || (!mine && !same);
  });
  const { hit: could } = count(corner, between);
  if (!of) return "that corner lies outside the window or is painted over";
  // Less than a pixel's worth of corner: the computed value is all there is.
  if (could < 3) return true;
  if (r1 > r0 && edge > could * 0.1) return "the part is still drawn up to its old corner";
  if (r1 > r0 && full > could * 0.1) return "the corner cannot be told from what is around it: something in the part still fills it";
  // A white card on a white page with a soft shadow: the corner did change, by next to nothing.
  if (edge + full === 0 && hit >= could && moved < 3 && slight >= 3) return FAINT;
  return (hit >= could / 2 && moved >= Math.min(3, could / 2)) || "the corner cannot be told from what is around it";
}

/** Whether a colour is really on the part in a picture. True when none of the part can be judged. */
export function colourShows(s: Look, hex: string): boolean {
  const r = s.target ? rasterCrop(s.target.box, s.image) : undefined;
  if (!r) return true;
  const c = rgb(hex);
  // A button or a letter in the same colour is not the part itself.
  const skip = [...s.redact, ...s.ignore, ...s.target!.inner.map((i) => i.box)];
  let [hit, of] = [0, 0];
  for (let y = r.y; y < r.y + r.height; y++) {
    const across = skip.filter((b) => y >= b.y - 1 && y < b.y + b.height + 1);
    for (let x = r.x; x < r.x + r.width; x++) {
      if (across.some((b) => has(b, x + 0.5, y + 0.5))) continue;
      of++;
      if (apart(pixel(s.image, x, y), c) <= 9) hit++;
    }
  }
  return of < 100 || hit >= Math.max(3, of * 0.005);
}

export const crop = async (img: RawImage, box: Rect): Promise<{ png: Buffer; box: Rect } | undefined> => {
  const r = box.width > 0 && box.height > 0 ? rasterCrop(box, img) : undefined;
  if (!r) return undefined;
  return { png: await sharp(img.data, { raw: { width: img.width, height: img.height, channels: 4 } }).extract({ left: r.x, top: r.y, width: r.width, height: r.height }).png().toBuffer(), box: r };
};
export const whole = (img: RawImage): Promise<Buffer> => sharp(img.data, { raw: { width: img.width, height: img.height, channels: 4 } }).png().toBuffer();

/** A look can only be kept or judged when the page was drawn as it should be. */
export function assertClean(s: Shot): void {
  if (s.stop) throw new InputError(s.stop);
  if (s.unclean.length) throw new InputError(`Not recorded, because the page was not drawn as it should be: ${s.unclean[0]}`);
}
