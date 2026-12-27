// From measured boxes to root causes. Input: where each painted box is now and where the design has
// it, and how the browser laid the page out. Output: a few causes, the outermost first, each with
// single CSS changes that could be tried. Nothing here decides that a cause is right: debug.ts tries
// the candidates in a browser and measures.
import { parseCssColor, toHex } from "../analyze/pixels.js";
import type { DomElement, ElementLayout, Finding, Rect } from "../types.js";
import { rowsOf, shownBorder, type BoxMatch, type CountDifference } from "./paint.js";
import { bottom, edgeError, right, round2 } from "./verdict.js";

/** One property set to one value, on one element or on like siblings that share a rule. */
export interface Candidate {
  selectors: string[];
  property: string;
  value: string;
  /** More properties of the same edit, for example the other sides of one padding. */
  also?: Record<string, string>;
  /** What in the measurements suggests it. */
  why: string;
}

export type CauseKind = "width" | "tracks" | "gap" | "distribution" | "padding" | "height" | "background-color" | "position" | "missing-or-extra" | "finding";

export interface Cause {
  target: string;
  kind: CauseKind;
  /** One sentence with the measured numbers. */
  summary: string;
  /** Measured values, for example { widthCssPx: 960, referenceWidthCssPx: 1120 }. */
  observation: Record<string, number | string>;
  candidates: Candidate[];
  /** What the measurements cannot tell. */
  uncertainty?: string;
  /** Measured boxes inside the target that are off by more than the tolerance. */
  affected: number;
  depth: number;
  /** Which box it is in the design is a guess, so a good trial does not settle it. */
  ambiguous?: boolean;
  /** Elements (by index) whose own size or place follows from this cause. */
  follows?: number[];
}

/** An element's border box now and in the design. */
export interface Geometry {
  el: DomElement;
  now: Rect;
  then: Rect;
  /** Worked out from the boxes inside it, not seen. */
  inferred?: boolean;
  match?: BoxMatch;
}

/** A difference up to this many px is measuring noise. */
export const TOL = 2;

const mid = (v: number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const spread = (v: number[]): number => (v.length ? Math.max(...v) - Math.min(...v) : 0);
const px = (n: number): string => `${round2(Math.round(n * 2) / 2)}px`;

const contentBox = (box: Rect, l: ElementLayout): { left: number; right: number; top: number; bottom: number } => ({
  left: box.x + l.border[3] + l.padding[3],
  right: right(box) - l.border[1] - l.padding[1],
  top: box.y + l.border[0] + l.padding[0],
  bottom: bottom(box) - l.border[2] - l.padding[2],
});

/** Every element whose design box is known, by index. Unpainted containers are worked out from what fills them. */
export function geometry(elements: readonly DomElement[], matches: ReadonlyMap<number, BoxMatch>): Map<number, Geometry> {
  const geo = new Map<number, Geometry>();
  for (const [index, m] of matches) {
    const b = shownBorder(m.el);
    const grow = (r: Rect): Rect => ({ x: r.x - b[3], y: r.y - b[0], width: r.width + b[1] + b[3], height: r.height + b[0] + b[2] });
    geo.set(index, { el: m.el, now: m.el.layout?.box ?? m.el.box, then: grow(m.then), match: m });
  }
  const kidsOf = childrenOf(elements);
  // Children come after their parent in the snapshot, so backwards is bottom-up.
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    const l = el.layout;
    if (!l || geo.has(el.index) || l.transformed) continue;
    const kids = (kidsOf.get(el.index) ?? []).flatMap((k) => geo.get(k.index) ?? []).filter((g) => inFlow(g.el));
    if (!kids.length) continue;
    const c = contentBox(l.box, l);
    const spans = kids.some((k) => Math.abs(k.now.x - c.left) <= 1 && Math.abs(right(k.now) - c.right) <= 1);
    const fluid = l.display.includes("grid") || kids.some((k) => (k.el.layout?.flexGrow ?? 0) > 0);
    const flush = kids.some((k) => Math.abs(k.now.x - c.left) <= 1) && kids.some((k) => Math.abs(right(k.now) - c.right) <= 1);
    if (!spans && !(fluid && flush)) continue;
    // Measured from the outermost child on each side, which can stick out (a negative margin).
    const x = l.box.x + Math.min(...kids.map((k) => k.then.x)) - Math.min(...kids.map((k) => k.now.x));
    const r = right(l.box) + Math.max(...kids.map((k) => right(k.then))) - Math.max(...kids.map((k) => right(k.now)));
    const y = Math.min(...kids.map((k) => k.then.y)) - (Math.min(...kids.map((k) => k.now.y)) - l.box.y);
    const b = Math.max(...kids.map((k) => bottom(k.then))) + (bottom(l.box) - Math.max(...kids.map((k) => bottom(k.now))));
    if (r - x < 1 || b - y < 1) continue;
    geo.set(el.index, { el, now: l.box, then: { x, y, width: r - x, height: b - y }, inferred: true });
  }
  return geo;
}

function childrenOf(elements: readonly DomElement[]): Map<number, DomElement[]> {
  const out = new Map<number, DomElement[]>();
  for (const e of elements) {
    const list = out.get(e.parent);
    if (list) list.push(e);
    else out.set(e.parent, [e]);
  }
  return out;
}

const inFlow = (e: DomElement): boolean => e.layout?.position !== "absolute" && e.layout?.position !== "fixed";
const isGrid = (l: ElementLayout): boolean => l.display.includes("grid");
const isRowFlex = (l: ElementLayout): boolean => l.display.includes("flex") && l.flexDirection.startsWith("row");
const dW = (g: Geometry): number => g.then.width - g.now.width;
const dH = (g: Geometry): number => g.then.height - g.now.height;

/** A border-box size as the CSS value of a width or height property of this element. */
function cssSize(border: number, l: ElementLayout, axis: "x" | "y"): string {
  const [a, b] = axis === "x" ? [1, 3] : [0, 2];
  const extra = l.boxSizing === "content-box" ? l.border[a] + l.border[b] + l.padding[a] + l.padding[b] : 0;
  return px(Math.max(0, border - extra));
}

/** Single changes that would give an element the design's width, most fitting first. */
function widthCandidates(el: DomElement, want: number, parent: DomElement | undefined): { candidates: Candidate[]; uncertainty: string } {
  const l = el.layout as ElementLayout;
  const v = cssSize(want, l, "x");
  const extra = l.boxSizing === "content-box" ? l.box.width - parseFloat(cssSize(l.box.width, l, "x")) : 0;
  const one = (property: string, value: string, why: string): Candidate => ({ selectors: [el.selector], property, value, why });
  const available = parent?.layout ? contentBox(parent.layout.box, parent.layout) : undefined;
  const room = available ? available.right - available.left - l.margin[1] - l.margin[3] : undefined;
  if (l.maxWidth !== undefined && Math.abs(l.maxWidth + extra - l.box.width) <= 1) {
    return {
      candidates: [one("max-width", v, `its max-width of ${px(l.maxWidth)} is what holds it at ${px(l.box.width)}`)],
      uncertainty: "The design shows one width only. Keep the rule fluid: a fixed width would match here and break narrower screens.",
    };
  }
  if (l.minWidth !== undefined && want < l.box.width && Math.abs(l.minWidth + extra - l.box.width) <= 1) {
    return { candidates: [one("min-width", v, `its min-width of ${px(l.minWidth)} is what holds it at ${px(l.box.width)}`)], uncertainty: "The design shows one width only." };
  }
  if (parent?.layout && isRowFlex(parent.layout) && inFlow(el)) {
    return { candidates: [one("flex-basis", v, "it is a flex item that does not grow")], uncertainty: "In the source this can be width or flex-basis." };
  }
  if (room !== undefined && Math.abs(l.box.width + l.margin[1] + l.margin[3] - (available!.right - available!.left)) <= 1.5) {
    return want < l.box.width
      ? { candidates: [one("max-width", v, "it fills its parent now, and the design has it narrower")], uncertainty: "It can also be a width, or side margins." }
      : { candidates: [], uncertainty: "It already fills its parent, so something around it is narrower than in the design." };
  }
  const fills = available !== undefined && Math.abs(want - (available.right - available.left)) <= 1.5;
  return {
    candidates: [...(fills ? [one("width", "100%", "in the design it is as wide as its parent")] : []), one("width", v, "nothing else sets its size")],
    uncertainty: fills ? "One screenshot cannot tell a percentage from a fixed width." : "The design shows one width only.",
  };
}

/** The spaces between neighbours in each row. Never across a row break. */
const interior = (rows: Rect[][]): number[] => rows.flatMap((r) => r.slice(1).map((b, i) => b.x - right(r[i])));
const between = (rows: Rect[][]): number[] => rows.slice(1).map((r, i) => Math.min(...r.map((b) => b.y)) - Math.max(...rows[i].map(bottom)));

/** How the free space of a row is shared, or undefined when it fits no justify-content value. */
function distribution(row: Rect[], left: number, end: number, gap: number): string | undefined {
  if (row.length < 2) return undefined;
  const a = row[0].x - left;
  const c = end - right(row[row.length - 1]);
  const inner = interior([row]);
  if (spread(inner) > 1.5) return undefined;
  const b = mid(inner);
  const eq = (x: number, y: number) => Math.abs(x - y) <= 1.5;
  if (eq(a, 0) && eq(c, 0)) return eq(b, gap) ? undefined : "space-between";
  if (eq(a, b) && eq(c, b) && b > 1.5) return "space-evenly";
  if (eq(a, c) && eq(a, b / 2) && b > 1.5) return "space-around";
  if (!eq(b, gap)) return undefined;
  return eq(a, 0) ? "flex-start" : eq(c, 0) ? "flex-end" : eq(a, c) ? "center" : undefined;
}

/** Root causes of the measured differences, outermost first. */
export function findCauses(elements: readonly DomElement[], geo: ReadonlyMap<number, Geometry>, counts: readonly CountDifference[]): Cause[] {
  const byIndex = new Map(elements.map((e) => [e.index, e]));
  const kidsOf = childrenOf(elements);
  const causes: Cause[] = [];
  const inside = (e: DomElement, anc: DomElement): boolean => {
    for (let p: DomElement | undefined = e; p; p = byIndex.get(p.parent)) if (p === anc) return true;
    return false;
  };
  const affected = (t: DomElement): number => [...geo.values()].filter((g) => !g.inferred && inside(g.el, t) && edgeError(g.now, g.then) > TOL).length;
  const add = (t: DomElement, c: Omit<Cause, "target" | "affected" | "depth">) => {
    if (causes.some((o) => o.target === t.selector && o.kind === c.kind)) return;
    causes.push({ target: t.selector, affected: affected(t), depth: t.depth, ...c });
  };
  /** Items already explained by a cause on their container. */
  const explained = new Set<number>();

  for (const [index, kids0] of kidsOf) {
    const p = byIndex.get(index);
    const l = p?.layout;
    if (!p || !l || l.transformed || l.writingMode !== "horizontal-tb" || !(isGrid(l) || isRowFlex(l))) continue;
    const flow = kids0.filter(inFlow);
    const kids = flow.flatMap((k) => geo.get(k.index) ?? []);
    if (kids.length < 2 || kids.length !== flow.length) continue;
    const box = geo.get(index);
    const nowRows = rowsOf(kids, (g) => g.now);
    const thenRows = rowsOf(kids, (g) => g.then);
    const boxes = (rows: Geometry[][], k: "now" | "then") => rows.map((r) => r.map((g) => g[k]));
    const gNow = interior(boxes(nowRows, "now"));
    const gThen = interior(boxes(thenRows, "then"));
    const same = !box || Math.abs(dW(box)) <= TOL;
    const kept = kids.every((g) => Math.abs(dW(g)) <= TOL);
    const mark = () => kids.forEach((g) => explained.add(g.el.index));
    const follows = kids.map((g) => g.el.index);

    // The free space of one row is shared in another way.
    if (isRowFlex(l) && same && kept && nowRows.length === 1 && thenRows.length === 1) {
      const c = contentBox(l.box, l);
      const cThen = box ? contentBox(box.then, l) : c;
      const was = distribution(boxes(nowRows, "now")[0], c.left, c.right, l.columnGap);
      const want = distribution(boxes(thenRows, "then")[0], cThen.left, cThen.right, l.columnGap);
      if (want && was !== want) {
        const first = nowRows[0][0];
        add(p, {
          kind: "distribution",
          summary: `The free space in ${p.selector} is shared differently: the space before the first item is ${px(first.now.x - c.left)} (design ${px(first.then.x - cThen.left)}), between items ${px(mid(gNow))} (design ${px(mid(gThen))}).`,
          observation: { gapCssPx: round2(mid(gNow)), referenceGapCssPx: round2(mid(gThen)), startCssPx: round2(first.now.x - c.left), referenceStartCssPx: round2(first.then.x - cThen.left) },
          candidates: [{ selectors: [p.selector], property: "justify-content", value: want, why: `the design's spaces are those of ${want}` }],
          uncertainty: "Auto margins or an extra spacer can give the same picture.",
          follows,
        });
        mark();
        continue;
      }
    }

    // Another number of equal columns: every item's size and place follows from it.
    const cols = (rows: unknown[][]) => Math.max(...rows.map((r) => r.length));
    if (isGrid(l) && cols(nowRows) !== cols(thenRows) && spread(kids.map((g) => g.then.width)) <= TOL) {
      const n = cols(thenRows);
      add(p, {
        kind: "tracks",
        summary: `${p.selector} has ${cols(nowRows)} columns; the design has ${n} (${nowRows.length} rows, design ${thenRows.length}).`,
        observation: { columns: cols(nowRows), referenceColumns: n, rows: nowRows.length, referenceRows: thenRows.length },
        candidates: [{ selectors: [p.selector], property: "grid-template-columns", value: `repeat(${n}, minmax(0, 1fr))`, why: "the design's items are equally wide in that many columns" }],
        uncertainty: "The tracks may be written another way (auto-fill, fixed widths).",
        follows,
      });
      mark();
      continue;
    }

    // The space between items. The computed gap has to be what is seen now, or something else makes it.
    // Another gap moves the items against each other: where none does, an item has another width.
    const apart = spread(kids.map((g) => g.then.x - g.now.x)) >= TOL || nowRows.length !== thenRows.length;
    const colOff = apart && gNow.length > 0 && gThen.length > 0 && spread(gNow) <= 1.5 && spread(gThen) <= 1.5 && Math.abs(mid(gNow) - l.columnGap) <= 1 && Math.abs(mid(gThen) - mid(gNow)) >= TOL;
    const rNow = between(boxes(nowRows, "now"));
    const rThen = between(boxes(thenRows, "then"));
    const rowOff = rNow.length > 0 && rThen.length > 0 && spread(rNow) <= 1.5 && spread(rThen) <= 1.5 && Math.abs(mid(rNow) - l.rowGap) <= 1 && Math.abs(mid(rThen) - mid(rNow)) >= TOL;
    if (colOff || rowOff) {
      const [cw, rw] = [mid(gThen), mid(rThen)];
      const property = colOff && rowOff ? "gap" : colOff ? "column-gap" : "row-gap";
      const value = colOff && rowOff ? `${px(rw)} ${px(cw)}` : px(colOff ? cw : rw);
      const wraps = nowRows.length !== thenRows.length ? ` It also changes the wrapping: ${nowRows.length} rows, design ${thenRows.length}.` : "";
      const item = kids[0];
      const share = Math.abs(dW(item)) > TOL ? ` The items share the rest of the width, so each is ${px(Math.abs(dW(item)))} ${dW(item) > 0 ? "narrower" : "wider"} than in the design.` : "";
      add(p, {
        kind: "gap",
        summary: `The ${colOff ? "space between the columns" : "space between the rows"} of ${p.selector} is ${px(colOff ? mid(gNow) : mid(rNow))}; the design has ${px(colOff ? cw : rw)}.${share}${wraps}`,
        observation: {
          ...(colOff ? { columnGapCssPx: round2(mid(gNow)), referenceColumnGapCssPx: round2(cw) } : {}),
          ...(rowOff ? { rowGapCssPx: round2(mid(rNow)), referenceRowGapCssPx: round2(rw) } : {}),
          rows: nowRows.length,
          referenceRows: thenRows.length,
        },
        candidates: [{ selectors: [p.selector], property, value, why: "every space between its items is off by the same amount" }],
        follows,
      });
      mark();
      continue;
    }

    // Same total, other shares: one column owns the change and the others take up the rest.
    if (same && !kept && nowRows.length === thenRows.length && cols(nowRows) === cols(thenRows)) {
      const row = [...nowRows].sort((a, b) => b.length - a.length)[0];
      const changed = row.filter((g) => Math.abs(dW(g)) > TOL).sort((a, b) => a.now.width - b.now.width);
      if (changed.length >= 2 && Math.abs(changed.reduce((s, g) => s + dW(g), 0)) <= TOL) {
        const list = (fixed: Geometry) => row.map((g) => (g === fixed ? px(g.then.width) : Math.abs(dW(g)) > TOL ? "minmax(0, 1fr)" : px(g.now.width))).join(" ");
        const [a, b] = changed;
        if (!isGrid(l)) {
          // In a flex row the size belongs to the item, not to the row.
          add(a.el, {
            kind: "width",
            summary: `${a.el.selector} is ${px(a.now.width)} wide; the design has ${px(a.then.width)}. ${b.el.selector} beside it takes up the rest.`,
            observation: { widthCssPx: round2(a.now.width), referenceWidthCssPx: round2(a.then.width) },
            candidates: [{ selectors: [a.el.selector], property: "flex-basis", value: px(a.then.width), why: "the narrower item is the fixed one, the wider takes up the rest" }],
            uncertainty: "In the source this can be width or flex-basis.",
            follows: follows.filter((i) => i !== a.el.index),
          });
          mark();
          continue;
        }
        add(p, {
          kind: "tracks",
          summary: `The columns of ${p.selector} share its width differently: ${row.map((g) => `${px(g.now.width)} (design ${px(g.then.width)})`).join(", ")}.`,
          observation: { trackCssPx: round2(a.now.width), referenceTrackCssPx: round2(a.then.width) },
          candidates: [a, b].map((g, i) => ({ selectors: [p.selector], property: "grid-template-columns", value: list(g), why: i ? "the wider column is the fixed one" : "the narrower column is the fixed one, the wider takes up the rest" })),
          uncertainty: "At this width both columns fit. Another window width shows which one is fixed.",
          follows,
        });
        mark();
      }
    }
  }

  // A width that was only worked out from what is inside can be wrong: content laid out in another way
  // is narrower than its box. In a row packed from its start, a narrower box would have moved the one
  // after it, and a wider one pushed it. Where that one is where it was, the box has its width.
  const held = (g: Geometry): boolean => {
    const p = byIndex.get(g.el.parent);
    const l = p?.layout;
    if (!g.inferred || !p || !l || Math.abs(dW(g)) <= TOL) return false;
    // A box that fills one which has its width has that width too.
    const pg = geo.get(p.index);
    if (pg && held(pg)) {
      const c = contentBox(l.box, l);
      const m = g.el.layout?.margin ?? [0, 0, 0, 0];
      return Math.abs(g.now.width + m[1] + m[3] - (c.right - c.left)) <= 1.5;
    }
    // Packed from the right in a right-to-left row, and in a reversed one. "start" and "left" name a side
    // of the page, which in such a row can be the other end.
    const reversed = l.flexDirection === "row-reverse";
    const back = (l.direction === "rtl") !== reversed;
    const fromStart = /^(normal|flex-start)?$/.test(l.justifyContent) || (l.justifyContent === "start" && !reversed) || (l.justifyContent === "left" && !back);
    if (!isRowFlex(l) || !fromStart || !inFlow(g.el)) return false;
    const start = (r: Rect) => (back ? -right(r) : r.x);
    const siblings = (kidsOf.get(p.index) ?? []).filter(inFlow);
    const row = siblings.flatMap((k) => geo.get(k.index) ?? []).filter((o) => o.now.y < bottom(g.now) && g.now.y < bottom(o.now)).sort((a, b) => start(a.now) - start(b.now));
    const at = row.indexOf(g);
    const next = row[at + 1];
    if (!next || Math.abs(start(next.then) - start(next.now)) > TOL) return false;
    // More room than the gap between them can be an automatic margin, which keeps that one in its place.
    if (start(next.now) - start(g.now) - g.now.width > l.columnGap + 1.5) return false;
    // Nothing before it may have made room: each is where it was, and as wide.
    return row.slice(0, at).every((o) => Math.abs(dW(o)) <= TOL && Math.abs(start(o.then) - start(o.now)) <= TOL);
  };

  // Widths: the outermost box that changed owns it. What fills it, or shares it, follows.
  const owners = new Map<number, Geometry[]>();
  for (const g of geo.values()) {
    if (Math.abs(dW(g)) <= TOL || explained.has(g.el.index)) continue;
    let top = g;
    for (;;) {
      const p = byIndex.get(top.el.parent);
      const pg = p && geo.get(p.index);
      if (!p?.layout || !pg || Math.abs(dW(pg)) <= TOL || Math.sign(dW(pg)) !== Math.sign(dW(top)) || held(pg)) break;
      const c = contentBox(p.layout.box, p.layout);
      const m = top.el.layout?.margin ?? [0, 0, 0, 0];
      const fills = Math.abs(top.now.width + m[1] + m[3] - (c.right - c.left)) <= 1.5;
      if (!fills && !isGrid(p.layout) && !(top.el.layout?.flexGrow ?? 0)) break;
      top = pg;
    }
    if (explained.has(top.el.index) || held(top)) continue;
    owners.set(top.el.index, [...(owners.get(top.el.index) ?? []), g]);
  }
  const done = new Set<number>();
  for (const [index] of owners) {
    if (done.has(index)) continue;
    const g = geo.get(index) as Geometry;
    if (!g.el.layout) continue;
    // Like siblings (cards of one class) with the same change share a rule: one cause, tried on all of them.
    const like = [...owners.keys()].map((i) => geo.get(i) as Geometry).filter((o) => o.el.parent === g.el.parent && o.el.tag === g.el.tag && Math.abs(o.now.width - g.now.width) <= 1 && Math.abs(o.then.width - g.then.width) <= TOL);
    like.forEach((o) => done.add(o.el.index));
    const { candidates, uncertainty } = widthCandidates(g.el, g.then.width, byIndex.get(g.el.parent));
    // Without a fill, less padding inside the same box moves its content just as a wider box does.
    const pad = Math.min(g.el.layout.padding[1], g.el.layout.padding[3]) - dW(g) / 2;
    const inner: Candidate[] = g.inferred && dW(g) > 0 && pad >= 0 ? [{ selectors: [g.el.selector], property: "padding-inline", value: px(pad), why: "it has no fill, so its padding can be what differs" }] : [];
    add(g.el, {
      kind: "width",
      summary: `${g.el.selector}${like.length > 1 ? ` and ${like.length - 1} like it are` : " is"} ${px(g.now.width)} wide; the design has ${px(g.then.width)}.`,
      observation: { widthCssPx: round2(g.now.width), referenceWidthCssPx: round2(g.then.width) },
      candidates: [...candidates.map((c) => ({ ...c, selectors: like.map((o) => o.el.selector) })), ...inner],
      uncertainty: g.inferred ? `Worked out from the boxes inside it, since it has no fill of its own: its side padding can look the same. ${uncertainty}` : uncertainty,
      ...(like.some((o) => o.match?.ambiguous) ? { ambiguous: true } : {}),
      follows: like.flatMap((o) => owners.get(o.el.index) ?? []).map((m) => m.el.index).filter((i) => !like.some((o) => o.el.index === i)),
    });
  }

  for (const g of geo.values()) {
    const l = g.el.layout;
    if (!l || g.inferred || l.transformed) continue;
    const kids = (kidsOf.get(g.el.index) ?? []).filter(inFlow).flatMap((k) => geo.get(k.index) ?? []);
    // An item beside it, as high before and after, whose content fills its own: the line is as high
    // as that one needs, and the room under this one's content is not this one's padding.
    const inRow = [...geo.values()].some((o) => {
      const ol = o.el.layout;
      if (o === g || !ol || o.el.parent !== g.el.parent || Math.abs(o.now.y - g.now.y) > TOL || Math.abs(o.now.height - g.now.height) > TOL || Math.abs(o.then.height - g.then.height) > TOL) return false;
      const low = (kidsOf.get(o.el.index) ?? []).filter(inFlow).flatMap((k) => geo.get(k.index) ?? []).map((k) => bottom(k.then));
      return low.length > 0 && bottom(o.then) - ol.border[2] - Math.max(...low) <= ol.padding[2] + TOL;
    });
    if (kids.length) addInsets(g, l, kids, inRow, add);
    // A box with something in it is as high as that: a fixed height would only cover up the cause.
    else if (g.el.isLeaf && !g.el.text && Math.abs(dH(g)) > TOL && !explained.has(g.el.index)) {
      add(g.el, {
        kind: "height",
        summary: `${g.el.selector} is ${px(g.now.height)} high; the design has ${px(g.then.height)}.`,
        observation: { heightCssPx: round2(g.now.height), referenceHeightCssPx: round2(g.then.height) },
        candidates: [{ selectors: [g.el.selector], property: "height", value: cssSize(g.then.height, l, "y"), why: "only its height differs" }],
        uncertainty: "In the source this can be its padding, line height or height.",
      });
    }
    if (g.match?.by === "place") {
      const now = parseCssColor(g.el.style.backgroundColor);
      add(g.el, {
        kind: "background-color",
        summary: `${g.el.selector} is ${now ? toHex(now.rgb) : g.el.style.backgroundColor}; the box in its place in the design is ${toHex(g.match.color)}.`,
        observation: { color: now ? toHex(now.rgb) : g.el.style.backgroundColor, referenceColor: toHex(g.match.color) },
        candidates: [{ selectors: [g.el.selector], property: "background-color", value: toHex(g.match.color), why: "the design's box of the same size and place has this fill" }],
      });
    }
    // A box outside the flow does not move because of others.
    const off = [g.then.x - g.now.x, g.then.y - g.now.y];
    if (!inFlow(g.el) && Math.abs(dW(g)) <= TOL && Math.abs(dH(g)) <= TOL && Math.hypot(off[0], off[1]) > TOL) {
      add(g.el, {
        kind: "position",
        summary: `${g.el.selector} sits ${px(Math.abs(off[0]))} too far ${off[0] < 0 ? "right" : "left"} and ${px(Math.abs(off[1]))} too far ${off[1] < 0 ? "down" : "up"}.`,
        observation: { dxCssPx: round2(off[0]), dyCssPx: round2(off[1]) },
        candidates: [{ selectors: [g.el.selector], property: "translate", value: `${px(off[0])} ${px(off[1])}`, why: "only its place differs" }],
        uncertainty: "The trial only shows that the place is wrong. In the source this is top, right, bottom, left or a margin.",
      });
    }
  }
  for (const c of counts) {
    // The closest element that holds them all.
    let p = byIndex.get(c.parent);
    while (p && !c.elements.every((e) => inside(e, p as DomElement))) p = byIndex.get(p.parent);
    p ??= c.elements[0];
    const n = c.design.length - c.elements.length;
    add(p, {
      kind: "missing-or-extra",
      summary: `The design has ${c.design.length} boxes like ${c.elements[0].selector}; the page has ${c.elements.length}.`,
      observation: { items: c.elements.length, referenceItems: c.design.length },
      candidates: [],
      uncertainty: `${Math.abs(n)} ${n > 0 ? "missing here, or covered" : "too many here"}. Which one it is cannot be told from equal boxes.`,
    });
  }
  // Two boxes side by side, one wider and one narrower by as much: the one that grows into the free
  // space takes up what the other left. (Without a grow factor, the narrower box is taken as the fixed one.)
  const at = (selector: string) => [...geo.values()].find((g) => g.el.selector === selector);
  const beside = (a: DomElement, b: DomElement) => a.parent === b.parent && a.box.y < b.box.y + b.box.height && b.box.y < a.box.y + a.box.height;
  for (const c of [...causes]) {
    const e = c.kind === "width" && causes.includes(c) ? at(c.target) : undefined;
    const other = e && causes.find((o) => {
      const g = o !== c && o.kind === "width" ? at(o.target) : undefined;
      return !!g && beside(e.el, g.el) && Math.abs(dW(e) + dW(g)) <= TOL + 1;
    });
    const g = other && at(other.target);
    if (!e || !g || !other) continue;
    const [growE, growG] = [e.el.layout?.flexGrow ?? 0, g.el.layout?.flexGrow ?? 0];
    const [owner, rest, restEl] = (growE === growG ? e.now.width <= g.now.width : growE < growG) ? [c, other, g.el] : [other, c, e.el];
    owner.follows = [...new Set([...(owner.follows ?? []), restEl.index, ...(rest.follows ?? [])])];
    owner.affected += rest.affected;
    causes.splice(causes.indexOf(rest), 1);
  }
  // A cause that explains the most comes first; among equals the outermost. Colours do not move anything.
  const late = (c: Cause) => (c.kind === "background-color" ? 1 : 0);
  return causes.sort((a, b) => late(a) - late(b) || b.affected - a.affected || a.depth - b.depth);
}

/** The space between a painted box's edge and what is in it. */
function addInsets(g: Geometry, l: ElementLayout, kids: Geometry[], inRow: boolean, add: (t: DomElement, c: Omit<Cause, "target" | "affected" | "depth">) => void): void {
  const c = contentBox(l.box, l);
  const inset = (k: "now" | "then"): [number, number, number, number] => {
    const b = g[k];
    const r = kids.map((x) => x[k]);
    return [
      Math.min(...r.map((x) => x.y)) - b.y - l.border[0],
      right(b) - l.border[1] - Math.max(...r.map(right)),
      bottom(b) - l.border[2] - Math.max(...r.map(bottom)),
      Math.min(...r.map((x) => x.x)) - b.x - l.border[3],
    ];
  };
  const now = inset("now");
  const then = inset("then");
  // What was found outside the box is not its content: a like one in the box beside it was taken for it.
  if (then[3] >= g.then.width || then[1] >= g.then.width || then[0] >= g.then.height || then[2] >= g.then.height) return;
  // A side counts when an item sits against the padding there now.
  const flush = [
    Math.min(...kids.map((k) => k.now.y)) - c.top,
    c.right - Math.max(...kids.map((k) => right(k.now))),
    c.bottom - Math.max(...kids.map((k) => bottom(k.now))),
    Math.min(...kids.map((k) => k.now.x)) - c.left,
  ].map((d) => Math.abs(d) <= 1);
  const off = then.map((v, i) => (flush[i] && v >= 0 && Math.abs(v - now[i]) >= TOL ? v - now[i] : 0));
  // Items of a fixed size leave the right side free when only the box changed width.
  const spans = kids.some((k) => Math.abs(k.now.x - c.left) <= 1 && Math.abs(right(k.now) - c.right) <= 1);
  if (!spans && Math.abs(off[1] - off[3]) > 1.5) off[1] = 0;
  if (inRow && off[2] > 0 && then[2] > l.padding[2] + TOL) off[2] = 0;
  if (!off.some(Boolean)) return;
  const eq = (a: number, b: number) => off[a] !== 0 && off[b] !== 0 && Math.abs(then[a] - then[b]) <= 1.5;
  const all = eq(0, 1) && eq(1, 2) && eq(2, 3);
  const SIDES = ["top", "right", "bottom", "left"];
  const candidates: Candidate[] = [];
  const one = (property: string, v: number) => candidates.push({ selectors: [g.el.selector], property, value: px(v), why: "its edge is in place and its content is not" });
  if (all) one("padding", then[0]);
  else {
    if (eq(1, 3)) one("padding-inline", then[3]);
    if (eq(0, 2)) one("padding-block", then[0]);
    off.forEach((d, i) => {
      if (d && !(i % 2 ? eq(1, 3) : eq(0, 2))) one(`padding-${SIDES[i]}`, then[i]);
    });
  }
  const sides = off.flatMap((d, i) => (d ? [`${SIDES[i]} ${px(now[i])} (design ${px(then[i])})`] : []));
  add(g.el, {
    kind: "padding",
    summary: `The space inside ${g.el.selector} differs: ${sides.join(", ")}.`,
    observation: Object.fromEntries(off.flatMap((d, i) => (d ? [[`${SIDES[i]}CssPx`, round2(now[i])], [`reference${SIDES[i][0].toUpperCase()}${SIDES[i].slice(1)}CssPx`, round2(then[i])]] : []))),
    candidates,
    uncertainty: "A margin on its content looks the same.",
    follows: kids.map((k) => k.el.index),
  });
}

/** What a finding says, in one sentence. */
function sentence(target: string, f: Finding): string {
  // Only a value reads on after "the design has". Words about content that name no number say nothing
  // that "actual" does not.
  if (/≈|^[\d#]/.test(f.expected)) return `${target}: ${f.actual}; the design has ${f.expected}.`;
  return f.category === "content" && !/\d/.test(f.expected) ? `${target}: ${f.actual}.` : `${target}: ${f.actual}. Expected: ${f.expected}.`;
}

/** An ordinary finding as a cause, with candidates to try where it names a value. Used where no painted box shows the cause. */
export function causeFromFinding(f: Finding, elements: readonly DomElement[]): Cause {
  const el = elements.find((e) => e.selector === f.element);
  return (
    (el && candidatesFrom(f, el, elements)) ?? {
      target: f.element ?? "the page",
      kind: "finding",
      summary: sentence(f.element ?? "The page", f),
      observation: { category: f.category, actual: f.actual, expected: f.expected },
      candidates: [],
      uncertainty: f.suggestion,
      affected: 0,
      depth: el?.depth ?? 0,
    }
  );
}

function candidatesFrom(f: Finding, el: DomElement, elements: readonly DomElement[]): Cause | undefined {
  if (!el.layout || !f.property) return undefined;
  const value = (re: RegExp) => re.exec(f.expected)?.[1];
  const make = (candidates: Candidate[], uncertainty?: string): Cause | undefined =>
    candidates.length
      ? { target: el.selector, kind: "finding", summary: sentence(el.selector, f), observation: { category: f.category, actual: f.actual, expected: f.expected }, candidates, uncertainty, affected: 0, depth: el.depth }
      : undefined;
  const one = (property: string, v: string | undefined): Candidate[] => (v ? [{ selectors: [el.selector], property, value: v, why: "read off the design image" }] : []);
  switch (f.property) {
    case "width": {
      const w = value(/width ≈ (\d+(?:\.\d+)?)px/);
      if (!w) return undefined;
      const r = widthCandidates(el, Number(w), elements.find((e) => e.index === el.parent));
      return make(r.candidates, r.uncertainty);
    }
    case "gap":
      return make(one("column-gap", value(/horizontal gap[^≈]*≈ (\d+(?:\.\d+)?px)/)).concat(one("row-gap", value(/vertical gap[^≈]*≈ (\d+(?:\.\d+)?px)/))));
    case "padding":
      return make([...f.expected.matchAll(/\b(top|right|bottom|left) ≈ (\d+(?:\.\d+)?px)/g)].map((m) => ({ selectors: [el.selector], property: `padding-${m[1]}`, value: m[2], why: "read off the design image" })));
    case "font-size":
    case "line-height":
    case "border-radius":
      return make(one(f.property, value(/≈ (\d+(?:\.\d+)?px)/)));
    case "color":
    case "background-color":
      return make(one(f.property, value(/(#[0-9a-f]{6})/i)));
    default:
      return undefined;
  }
}

/**
 * The change that the lead findings of an inspection ask for, as causes that can be tried. `group` is
 * one problem: the findings that say the same about like elements. A style sheet has one rule for them,
 * so the change is tried on every element with that name and the same value now, and on the named ones alone.
 */
export function causeFromLead(group: readonly Finding[], elements: readonly DomElement[]): Cause {
  const f = group[0];
  const el = elements.find((e) => e.selector === f.element);
  const named = [...new Set(group.flatMap((g) => g.element ?? []))];
  const edit = el?.layout && editFrom(f, el, el.layout);
  const cause = edit ? undefined : causeFromFinding(f, elements);
  const own: Candidate[] = edit
    ? [Object.entries(edit)].map(([[property, value], ...more]) => ({ selectors: named, property, value, ...(more.length ? { also: Object.fromEntries(more) } : {}), why: "the inspection reads it off the design image" }))
    : cause!.candidates.map((c) => ({ ...c, selectors: named }));
  // Nothing shows where the sides of such a box are: with another width it can look the same.
  const unseen = el?.layout && f.property === "padding" && /left|right/.test(f.expected) && !el.layout.border.some((b) => b > 0) && !((parseCssColor(el.style.backgroundColor)?.alpha ?? 0) > 0);
  return {
    ...(unseen ? { ambiguous: true, uncertainty: "The box itself is not drawn, so its side padding cannot be told from another width." } : {}),
    ...(cause ?? { target: f.element!, kind: "finding" as const, summary: sentence(f.element!, f), observation: { category: f.category, actual: f.actual, expected: f.expected }, affected: 0, depth: el!.depth }),
    candidates: own.flatMap((c) => {
      const all = el ? sameRule(el, c, elements) : named;
      return all.length > named.length && named.every((n) => all.includes(n)) ? [{ ...c, selectors: all }, c] : [c];
    }),
  };
}

const lastName = (selector: string): string => selector.split(" > ").pop()!.replace(/:nth-(?:of-type|child)\(\d+\)/g, "").replace(/ >> nth=\d+$/, "");

/** The elements that one style rule most likely covers: the same tag and classes, and the same value now. */
function sameRule(el: DomElement, c: Candidate, elements: readonly DomElement[]): string[] {
  const name = lastName(el.selector);
  // Without a class every paragraph or link of the page would be called alike.
  if (!name.includes(".")) {
    const box = (e: DomElement) => { const p = elements.find((x) => x.index === e.parent); return p && lastName(p.selector); };
    const up = box(el);
    // The same tag in the same box, or in each box of one class.
    return elements.filter((e) => (e.parent === el.parent || (up?.includes(".") && box(e) === up)) && lastName(e.selector) === name && sameValue(e, el, c)).map((e) => e.selector);
  }
  return elements.filter((e) => lastName(e.selector) === name && sameValue(e, el, c)).map((e) => e.selector);
}

function sameValue(a: DomElement, b: DomElement, c: Candidate): boolean {
  const near = (x: number | undefined, y: number | undefined) => x === y || Math.abs((x ?? NaN) - (y ?? NaN)) <= 0.5;
  const sides = ["top", "right", "bottom", "left"];
  return [c.property, ...Object.keys(c.also ?? {})].every((p) => {
    const side = sides.indexOf(p.split("-")[1]);
    const [l, m] = [a.layout, b.layout];
    if (!l || !m) return false;
    if (p.startsWith("padding")) return side < 0 || near(l.padding[side], m.padding[side]);
    if (p.startsWith("margin")) return side < 0 || near(l.margin[side], m.margin[side]);
    if (p === "column-gap") return near(l.columnGap, m.columnGap);
    if (p === "row-gap") return near(l.rowGap, m.rowGap);
    if (/width|flex-basis/.test(p)) return near(l.box.width, m.box.width);
    if (/height$/.test(p) && p !== "line-height") return near(l.box.height, m.box.height);
    if (p === "grid-template-columns") return l.gridTemplateColumns.split(" ").length === m.gridTemplateColumns.split(" ").length;
    if (p === "justify-content") return l.justifyContent === m.justifyContent;
    if (p === "border-radius") return a.style.borderTopLeftRadius === b.style.borderTopLeftRadius;
    if (p === "color") return a.style.color === b.style.color;
    if (p === "background-color") return a.style.backgroundColor === b.style.backgroundColor;
    if (p === "font-size") return a.style.fontSize === b.style.fontSize;
    if (p === "line-height") return a.style.lineHeight === b.style.lineHeight;
    return true;
  });
}

/** The declarations a finding about layout or text alignment asks for. Undefined for what causeFromFinding covers. */
function editFrom(f: Finding, el: DomElement, l: ElementLayout): Record<string, string> | undefined {
  const length = (name: string): string | undefined => new RegExp(`${name} ≈ (\\d+(?:\\.\\d+)?px)`).exec(f.expected)?.[1];
  switch (f.property) {
    case "margin-top":
    case "margin-bottom": {
      const v = length(f.property.replace("-", " "));
      return v ? { [f.property]: v } : undefined;
    }
    case "padding": {
      const sides = [...f.expected.matchAll(/\b(top|right|bottom|left) ≈ (\d+(?:\.\d+)?px)/g)];
      return sides.length ? Object.fromEntries(sides.map((m) => [`padding-${m[1]}`, m[2]])) : undefined;
    }
    case "letter-spacing": {
      const v = /letter-spacing ≈ (-?\d+(?:\.\d+)?px)/.exec(f.expected)?.[1];
      return v ? { "letter-spacing": v } : undefined;
    }
    case "border-width":
    case "border-top-width":
    case "border-right-width":
    case "border-bottom-width":
    case "border-left-width":
    case "border-color": {
      const v = new RegExp(`^${f.property} ≈ (#[0-9a-f]{6}|\\d+(?:\\.\\d+)?px)$`).exec(f.expected)?.[1];
      return v ? { [f.property]: v } : undefined;
    }
    case "width": {
      // Text that breaks into lines elsewhere needs room for its longest line.
      const longest = /^width ≈ (\d+)px.*longest line/.exec(f.expected);
      if (longest) return { "max-width": `${Number(longest[1]) + 2}px`, ...(l.maxWidth === undefined ? { width: `${Number(longest[1]) + 2}px` } : {}) };
      // Items as wide as their words that are all off by the same amount: the space beside the words is.
      const m = /and each item like it (\d+(?:\.\d+)?)px (narrower|wider)/.exec(f.expected);
      if (!m) return undefined;
      const by = (m[2] === "narrower" ? -1 : 1) * Number(m[1]) / 2;
      const [right, left] = [l.padding[1] + by, l.padding[3] + by];
      return Math.min(right, left) >= 0 ? { "padding-left": px(left), "padding-right": px(right) } : undefined;
    }
    case "height": {
      const v = length("height");
      if (!v) return undefined;
      const least = l.minHeight !== undefined && Math.abs(l.minHeight - parseFloat(cssSize(l.box.height, l, "y"))) <= 1;
      // A box with something in it is as high as that: a fixed height would only cover up the cause.
      if (!least && !l.ownHeight && !(el.isLeaf && !el.text)) return undefined;
      return { [least ? "min-height" : "height"]: cssSize(parseFloat(v), l, "y") };
    }
    case "width/height": {
      const [w, h] = [length("width"), length("height")];
      return w && h && (l.ownHeight || (el.isLeaf && !el.text)) ? { width: cssSize(parseFloat(w), l, "x"), height: cssSize(parseFloat(h), l, "y") } : undefined;
    }
    case "justify-content":
    case "align-items":
    case "text-align": {
      const v = new RegExp(`^${f.property} ≈ ([a-z-]+)$`).exec(f.expected)?.[1];
      return v ? { [f.property]: v } : undefined;
    }
    case "grid-template-columns": {
      const tracks = l.gridTemplateColumns.split(" ").map(parseFloat);
      const m = /^(?:a column|column (\d+)) ≈ (\d+(?:\.\d+)?)px/.exec(f.expected);
      const now = Number(/(\d+(?:\.\d+)?)px/.exec(f.actual)?.[1]);
      if (!m || tracks.length < 2 || tracks.some(Number.isNaN)) return undefined;
      const at = m[1] ? Number(m[1]) - 1 : tracks.findIndex((t) => Math.abs(t - now) <= 1);
      if (at < 0 || at >= tracks.length) return undefined;
      // The widest of the others takes up the rest, as the page can be any width.
      const rest = tracks.map((t, i) => ({ t, i })).filter((x) => x.i !== at).sort((a, b) => b.t - a.t)[0].i;
      return { "grid-template-columns": tracks.map((t, i) => (i === at ? `${m[2]}px` : i === rest ? "minmax(0, 1fr)" : px(t))).join(" ") };
    }
    default:
      return undefined;
  }
}
