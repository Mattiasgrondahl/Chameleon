// The responsive stress tester: the narrowest range of window widths where a layout breaks.
//
// A page can be fine at every usual size and broken in between, so a few fixed sizes prove little.
// Widths are measured cheaply (no screenshots) in one page: the ends, the page's own breakpoints and
// evenly spread points first, then halving between a good and a bad neighbour until they touch.
import { z } from "zod";
import { InputError } from "../capture.js";
import { loadImage } from "../compare.js";
import type { DomElement } from "../types.js";
import { saveEvidence, sideBySide } from "./evidence.js";
import { badSelector, blindSpots, layoutProblems, onPage, stepSchema, takeStep, type CheckContext, type LayoutProblem } from "./page.js";
import { rowsOf } from "./paint.js";
import type { Verdict } from "./verdict.js";

export const stressSchema = z
  .object({
    version: z.literal(1),
    url: z.string().min(1),
    from: z.number().int().min(200).max(4000),
    to: z.number().int().min(200).max(4000),
    height: z.number().int().min(200).max(4000).default(800),
    /** Widths to include whatever else is picked. */
    widths: z.array(z.number().int().min(200).max(4000)).max(50).default([]),
    /** Most widths to measure. */
    budget: z.number().int().min(2).max(2000).default(40),
    /** Measure every width. */
    exhaustive: z.boolean().default(false),
    /** Only problems of this element and what is in it. */
    selector: z.string().min(1).max(400).optional(),
    /** Steps that bring the page into the state to test (open a menu), taken once. */
    steps: z.array(stepSchema).max(30).default([]),
  })
  .strict()
  .refine((s) => s.from < s.to, "from must be smaller than to");
export type StressSpec = z.infer<typeof stressSchema>;

export interface FailingRange {
  /** First and last measured width with the problem. */
  from: number;
  to: number;
  problem: string;
  selector: string;
  detail: string;
  /** Both neighbours were measured again and the edge held. Otherwise the range may be larger. */
  exactFrom: boolean;
  exactTo: boolean;
}

export interface StressResult {
  verdict: Verdict;
  ranges: FailingRange[];
  /** Widths where items wrap differently from the width before. Not a mistake by itself. */
  rewraps: { between: [number, number]; selector: string }[];
  tested: number[];
  coverage: string;
  breakpoints: number[];
  evidence: string[];
  notes: string[];
}

/** Widths named in the page's own media queries. Style sheets of other sites cannot be read. */
const BREAKPOINTS = `(() => {
  const found = new Set();
  const add = (t) => { for (const m of String(t).matchAll(/(\\d+(?:\\.\\d+)?)(px|em|rem)/g)) found.add(Math.round(m[1] * (m[2] === 'px' ? 1 : 16))); };
  const walk = (rules) => { for (const r of rules) { if (r.media && /width/.test(r.media.mediaText)) add(r.media.mediaText); if (r.cssRules) walk(r.cssRules); } };
  for (const s of document.styleSheets) { try { walk(s.cssRules); } catch { /* another site's */ } }
  return [...found];
})()`;

/** Said when there is nothing on the page that could break: an app that did not start looks like this. */
export const EMPTY_PAGE = "The page shows nothing: no words, no picture and no box.";
const SHOWS_NOTHING = `(() => {
  const body = document.body;
  if (!body) return true;
  if (body.innerText.trim()) return false;
  return ![...body.querySelectorAll('*')].some((e) => {
    const b = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (b.width * b.height < 1) return false;
    // A web component can hide what it draws from scripts.
    return e.shadowRoot || e.tagName.includes('-') || /^(img|svg|canvas|video|iframe|frame|object|embed|input|button|select|textarea)$/i.test(e.tagName)
      || s.backgroundImage !== 'none' || !/^(transparent|rgba\\(0, 0, 0, 0\\))$/.test(s.backgroundColor) || parseFloat(s.borderTopWidth) > 0;
  });
})()`;

/** Which items share a row, for every container with several items. */
function rowShape(elements: readonly DomElement[]): Map<string, string> {
  const kids = new Map<number, DomElement[]>();
  for (const e of elements) if (e.layout?.position === "static" || e.layout?.position === "relative") kids.set(e.parent, [...(kids.get(e.parent) ?? []), e]);
  const out = new Map<string, string>();
  for (const e of elements) {
    const list = kids.get(e.index);
    if (list && list.length > 1 && /flex|grid/.test(e.layout?.display ?? "")) out.set(e.selector, rowsOf(list, (k) => k.box).map((r) => r.length).join("+"));
  }
  return out;
}

interface Sample {
  problems: LayoutProblem[];
  rows: Map<string, string>;
}

export async function stressTest(ctx: CheckContext, spec: StressSpec): Promise<StressResult> {
  const { from, to, height } = spec;
  const total = to - from + 1;
  const limit = spec.exhaustive ? Math.max(spec.budget, total) : spec.budget;
  const samples = new Map<number, Sample>();
  const notes: string[] = [];
  const evidence: string[] = [];
  let breakpoints: number[] = [];
  let ranges: FailingRange[] = [];
  let truncated = false;
  let late = false;
  let blank = false;
  const allowed = 20_000 + limit * 300;
  const warnings = await onPage(ctx, { url: spec.url, width: to, height }, allowed + 60_000, spec.steps.length > 0, async (s) => {
    for (const step of spec.steps) await takeStep(s, step);
    const scope = spec.selector
      ? await s.page.locator(spec.selector).count().catch((err: unknown) => {
          if (!badSelector(err)) throw err;
          throw new InputError(`"${spec.selector!.slice(0, 120)}" is not a valid selector.`);
        })
      : 1;
    if (scope !== 1) throw new InputError(`${spec.selector} matches ${scope} elements. Give a selector that matches exactly one.`);
    const read = async (w: number): Promise<Sample> => {
      await s.resize(w, height);
      const shot = await s.capture({ screenshot: false, layout: true });
      truncated ||= shot.truncated;
      let problems = layoutProblems(shot.elements, shot.overflowX, w);
      if (spec.selector) {
        const inside = (await s.page.locator(spec.selector).evaluate((el, list) => list.map((q) => {
          const root = el as unknown as { matches(q: string): boolean; querySelector(q: string): unknown };
          try { return root.matches(q) || root.querySelector(q) !== null; } catch { return true; }
        }), shot.elements.map((e) => e.selector))) as boolean[];
        // Looked at by itself: the page names one box past the window, which can be in another part.
        const own = layoutProblems(shot.elements.filter((_, i) => inside[i]), shot.overflowX, w).filter((p) => p.selector !== "html");
        // Overflow that no element owns can come from this part as well: it stays.
        // A box around the part that cuts the part itself off is this part's problem too.
        const around = problems.filter((p) => p.key.startsWith("cut-off|") && !own.some((o) => o.key === p.key));
        const cuts = (await s.page.locator(spec.selector).evaluate((el, list) => {
          type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };
          type Node_ = { nodeType: number; textContent: string };
          type El = { tagName: string; children: Iterable<El>; childNodes: Iterable<Node_>; getBoundingClientRect(): Box; contains(other: unknown): boolean };
          const page = globalThis as unknown as {
            document: { querySelector(q: string): El | null; createRange(): { selectNodeContents(n: unknown): void; getBoundingClientRect(): Box } };
            getComputedStyle(e: El): { overflowX: string; overflowY: string };
          };
          // What a person reads or uses in the part: its own box, its words and its controls.
          const root = el as unknown as El;
          const boxes: Box[] = [root.getBoundingClientRect()];
          // No named function in here: tsx would add a helper the page does not have.
          const left = [root];
          for (let e = left.pop(); e; e = left.pop()) {
            const style = page.getComputedStyle(e);
            if (/^(img|svg|canvas|video|iframe|input|button|select|textarea)$/i.test(e.tagName)) boxes.push(e.getBoundingClientRect());
            // What a box inside the part holds back is that box's own matter.
            if (style.overflowX !== "visible" || style.overflowY !== "visible") continue;
            for (const n of e.childNodes) {
              if (n.nodeType !== 3 || !n.textContent.trim()) continue;
              const range = page.document.createRange();
              range.selectNodeContents(n);
              boxes.push(range.getBoundingClientRect());
            }
            left.push(...e.children);
          }
          return list.map((q) => {
            try {
              const box = page.document.querySelector(q);
              if (!box || !box.contains(el)) return false;
              const b = box.getBoundingClientRect();
              return boxes.some((a) => a.width > 0 && a.height > 0 && (a.right > b.right + 1 || a.bottom > b.bottom + 1 || a.left < b.left - 1 || a.top < b.top - 1));
            } catch { return false; }
          });
        }, around.map((p) => p.selector))) as boolean[];
        problems = [...own, ...around.filter((_, i) => cuts[i]), ...problems.filter((p) => p.selector === "html")];
      }
      return { problems, rows: rowShape(shot.elements) };
    };
    const until = Date.now() + allowed;
    const measure = async (w: number) => {
      if (samples.has(w) || samples.size >= limit || w < from || w > to) return;
      if (Date.now() > until) {
        late = true;
        return;
      }
      samples.set(w, await read(w));
    };
    breakpoints = ((await s.page.evaluate(BREAKPOINTS)) as number[]).filter((b) => b >= from - 1 && b <= to + 1).sort((a, b) => a - b);
    await measure(from);
    await measure(to);
    for (const w of spec.widths) await measure(w);
    for (const b of breakpoints) for (const w of [b - 1, b, b + 1]) await measure(w);
    if (spec.exhaustive) for (let w = from; w <= to; w++) await measure(w);
    else {
      // Half of what is left goes to an even spread, so agreeing ends do not hide a bad middle.
      const spread = Math.max(1, Math.floor((limit - samples.size) / 2));
      for (let i = 1; i <= spread; i++) await measure(Math.round(from + ((to - from) * i) / (spread + 1)));
      for (;;) {
        const known = [...samples.keys()].sort((a, b) => a - b);
        const gaps = known.slice(1).flatMap((w, i) => (w - known[i] > 1 && keysOf(samples.get(w)!) !== keysOf(samples.get(known[i])!) ? [[known[i], w]] : []));
        if (!gaps.length || samples.size >= limit || late) break;
        for (const [a, b] of gaps) await measure(Math.floor((a + b) / 2));
      }
    }
    notes.push(...(await blindSpots(s, truncated)));
    blank = (await s.page.evaluate(SHOWS_NOTHING)) as boolean;
    if (blank) notes.unshift(EMPTY_PAGE);
    ranges = findRanges(samples);
    // An edge counts as exact only when both neighbours are measured again and agree.
    const again = async (key: string, bad: number, good: number) => {
      if (!samples.has(good)) return false;
      const has = async (w: number) => (await read(w)).problems.some((p) => sameProblem(p) === sameProblem({ key }));
      return (await has(bad)) && !(await has(good));
    };
    for (const r of ranges) {
      r.exactFrom = r.from === from || (await again(r.problem, r.from, r.from - 1));
      r.exactTo = r.to === to || (await again(r.problem, r.to, r.to + 1));
    }
    for (const [i, r] of ranges.slice(0, 3).entries()) {
      // Fine is a width without any problem, not only without this one.
      const good = [...samples].filter(([, v]) => !v.problems.length).map(([w]) => w).sort((a, b) => Math.abs(a - r.from) - Math.abs(b - r.from))[0];
      const shoot = async (w: number) => {
        await s.resize(w, height);
        // The named part is brought into the window and outlined. Only the window is scrolled:
        // scrolling a box that hides its overflow would undo the very cut that is to be shown.
        const part = r.selector === "html" ? undefined : s.page.locator(r.selector).first();
        const shown = part && (await part.count()) ? part : undefined;
        await shown?.evaluate("(el) => window.scrollTo(0, Math.max(0, el.getBoundingClientRect().bottom + window.scrollY - window.innerHeight))");
        const box = (await shown?.boundingBox()) ?? undefined;
        const image = await loadImage((await s.capture({ dom: false })).screenshot);
        await s.page.evaluate("window.scrollTo(0, 0)");
        return { image, marks: box ? [{ box, label: r.selector }] : [] };
      };
      const bad = await shoot(r.from);
      const panels = [{ label: `Broken at ${r.from} px`, ...bad }];
      if (good !== undefined) panels.push({ label: `Fine at ${good} px`, ...(await shoot(good)) });
      evidence.push(await saveEvidence(ctx.outDir, `stress-${i + 1}`, await sideBySide(panels, { x: 0, y: 0, width: bad.image.width, height: bad.image.height }, 0)));
    }
  });
  notes.push(...warnings);
  const tested = [...samples.keys()].sort((a, b) => a - b);
  const all = tested.length === total;
  if (late) notes.push("The page was too slow to measure every planned width in time.");
  if (!all) notes.push(`${total - tested.length} of ${total} widths were not measured. A problem that shows only between two measured widths can be missed${ranges.length ? "" : ", so this is no pass"}: raise budget or set exhaustive.`);
  const rewraps = tested.slice(1).flatMap((w, i) => {
    const [a, b] = [samples.get(tested[i])!.rows, samples.get(w)!.rows];
    return [...b].filter(([sel, shape]) => a.has(sel) && a.get(sel) !== shape).map(([selector]) => ({ between: [tested[i], w] as [number, number], selector }));
  });
  return {
    // A range that was only sampled is not known to be fine.
    verdict: ranges.length ? "fail" : all && !truncated && !blank ? "pass" : "unknown",
    ranges,
    rewraps: rewraps.slice(0, 20),
    tested,
    coverage: `${tested.length} of ${total} widths from ${from} to ${to}`,
    breakpoints,
    evidence,
    notes,
  };
}

const keysOf = (s: Sample): string => s.problems.map((p) => p.key).sort().join("\n");

/** A page that is too wide is one problem, whichever box reaches furthest at a width. */
const sameProblem = (p: { key: string }): string => (p.key.startsWith("page-overflow|") ? "page-overflow" : p.key);
const wider = (detail: string): number => Number(/(\d+) px wider/.exec(detail)?.[1] ?? 0);

/** Neighbouring measured widths with the same problem form one range. */
function findRanges(samples: ReadonlyMap<number, Sample>): FailingRange[] {
  const widths = [...samples.keys()].sort((a, b) => a - b);
  const open = new Map<string, FailingRange>();
  const out: FailingRange[] = [];
  for (const w of widths) {
    const here = samples.get(w)!.problems;
    for (const [key, r] of open) {
      if (here.some((p) => sameProblem(p) === key)) continue;
      out.push(r);
      open.delete(key);
    }
    for (const p of here) {
      const r = open.get(sameProblem(p));
      if (r) {
        r.to = w;
        // Told with the largest size in the range.
        const [a, b] = [wider(r.detail), wider(p.detail)];
        if (a !== b) r.detail = r.detail.replace(/(up to )?\d+ px wider/, `up to ${Math.max(a, b)} px wider`);
      } else open.set(sameProblem(p), { from: w, to: w, problem: p.key, selector: p.selector, detail: p.detail, exactFrom: false, exactTo: false });
    }
  }
  return [...out, ...open.values()].sort((a, b) => a.from - b.from);
}
