import type { DomElement, Rect } from "../types.js";
import type { Ctx } from "./context.js";
import { MATCH, STRONG } from "./constants.js";
import { fmt, make, severityForPx } from "./findings.js";
import { clip, union } from "./geometry.js";
import { anchorAt } from "./locate.js";
import { px } from "./pixels.js";
import { makeTemplate, ncc } from "./search.js";

/**
 * Items in a flow that wraps (tags, chips, buttons, cards). When the gap changes, some items move to
 * another row: far to the side, one row up or down, and onto a place where the reference shows a
 * different item. Item by item that reads as missing, extra and changed content. Taken together it
 * is one layout: the same items, in the same order, broken into rows elsewhere. So the whole flow
 * is laid out again in the reference, one gap at a time, and a gap is accepted only when every item
 * is found where that layout puts it.
 */

/** Largest gap tried, in px. */
const MAX_GAP = 160;

/** A flow found again in the reference. */
export interface Reflow {
  parent: DomElement;
  kids: DomElement[];
  /** Space between the items of a row, now and in the reference. */
  gap: { cur: number; ref: number };
  /** Space between the rows; undefined with one row only. */
  rowGap: { cur?: number; ref?: number };
  /** Number of items that sit in another row than in the reference. */
  rewrapped: number;
  /** Where each item sits in the reference, relative to its place here. */
  moves: { dx: number; dy: number }[];
}

const right = (r: Rect) => r.x + r.width;
const bottom = (r: Rect) => r.y + r.height;
const mean = (vs: number[]) => vs.reduce((s, v) => s + v, 0) / vs.length;
const even = (vs: number[], by: number) => Math.max(...vs) - Math.min(...vs) <= by;

/** Children in rows, when they lie in document order from left to right and top to bottom. */
function rowsOf(kids: DomElement[]): DomElement[][] {
  const rows: DomElement[][] = [];
  for (const k of kids) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(k.box.y - row[0].box.y) <= 1 && k.box.x > row[row.length - 1].box.x) row.push(k);
    else rows.push([k]);
  }
  return rows;
}

/** The row each item is in, by its index. */
const rowNumbers = (rows: DomElement[][]) => new Map(rows.flatMap((r, i) => r.map((k) => [k.index, i] as const)));

/** The gap of `parent` that puts every child where the reference shows it, or null. */
function solveFlow(ctx: Ctx, parent: DomElement, kids: DomElement[]): Reflow | null {
  const { w, h, curL, refL } = ctx;
  const border = px(parent.style.borderTopWidth);
  const left = parent.box.x + border + px(parent.style.paddingLeft);
  const width = right(parent.box) - border - px(parent.style.paddingRight) - left;
  // 1. Here, the children are packed to the left with one gap between items and one between rows.
  const rows = rowsOf(kids);
  if (rows.some((r) => Math.abs(r[0].box.x - left) > 1)) return null;
  const gaps = rows.flatMap((r) => r.slice(1).map((k, i) => k.box.x - right(r[i].box)));
  const rowGaps = rows.slice(1).map((r, i) => r[0].box.y - Math.max(...rows[i].map((k) => bottom(k.box))));
  if (gaps.length === 0 || gaps.some((g) => g < 0) || !even(gaps, 2)) return null;
  if (rowGaps.some((g) => g < 0) || (rowGaps.length > 0 && !even(rowGaps, 1))) return null;
  const gap = mean(gaps);
  // Items that fill every full row to its end share its width (fr tracks, flex-grow): they are then
  // resized by a changed gap instead of wrapped (see itemGaps).
  const full = rows.length > 1 ? rows.slice(0, -1) : rows;
  if (full.every((r) => Math.abs(right(r[r.length - 1].box) - left - width) <= 1)) return null;
  /** Every row holds as many items as fit in the content width with gap `g` (box sizes are rounded, so with some slack). */
  const fills = (list: DomElement[][], g: number): boolean =>
    list.every((r, i) => {
      const used = r.reduce((s, k) => s + k.box.width, 0) + g * (r.length - 1);
      const slack = 1 + r.length / 2;
      return used <= width + slack && (i === list.length - 1 || used + g + list[i + 1][0].box.width > width - slack);
    });
  if (!fills(rows, gap)) return null;

  const templates = kids.map((k) => makeTemplate(curL, w, k.box, 1, 1000));
  /** Best match of item `i` with its corner in the given range of the reference. */
  const best = (i: number, x0: number, x1: number, y0: number, y1: number): { x: number; y: number; s: number } => {
    const t = templates[i];
    let top = { x: x0, y: y0, s: -1 };
    if (!t) return top;
    for (let y = Math.max(0, y0); y <= Math.min(h - t.th, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(w - t.tw, x1); x++) {
        const s = ncc(t, refL, w, x, y);
        if (s > top.s) top = { x, y, s };
      }
    }
    return top;
  };
  // 2. The first item starts the flow: it is in place whatever the gap.
  const first = kids[0].box;
  const origin = best(0, first.x - 1, first.x + 1, first.y - 1, first.y + 1);
  if (origin.s < MATCH) return null;
  const reach = Math.max(40, ...rowGaps.map((g) => 2 * g));
  /**
   * Follow the items through the reference under gap `g`: each one sits `g` after the one before
   * it, or else starts the next row. Each place is measured from the last match, so fractions of a
   * pixel do not add up. The first row break reads the space between the rows, the others repeat it.
   */
  const follow = (g: number) => {
    const at = [origin];
    const list = [[kids[0]]];
    let rowBottom = origin.y + first.height;
    let rowGap: number | undefined;
    for (let i = 1; i < kids.length; i++) {
      const prev = at[i - 1];
      const x = prev.x + kids[i - 1].box.width + Math.round(g);
      let m = best(i, x - 2, x + 2, prev.y - 1, prev.y + 1);
      if (m.s >= MATCH) {
        list[list.length - 1].push(kids[i]);
        rowBottom = Math.max(rowBottom, m.y + kids[i].box.height);
      } else {
        const y = rowBottom + (rowGap ?? 0);
        m = best(i, origin.x - 1, origin.x + 1, rowGap === undefined ? y : y - 1, rowGap === undefined ? y + reach : y + 1);
        if (m.s < MATCH) return null;
        rowGap ??= m.y - rowBottom;
        list.push([kids[i]]);
        rowBottom = m.y + kids[i].box.height;
      }
      at.push(m);
    }
    const row = rowNumbers(list);
    const found = kids.flatMap((k, i) => (i > 0 && row.get(k.index) === row.get(kids[i - 1].index) ? [at[i].x - at[i - 1].x - kids[i - 1].box.width] : []));
    if (found.length === 0 || !even(found, 2)) return null;
    return { at, list, row, rowGap, gap: mean(found), score: mean(at.map((m) => m.s)) };
  };
  const fits: NonNullable<ReturnType<typeof follow>>[] = [];
  for (let g = 0; g <= Math.min(MAX_GAP, width / 2); g++) {
    const f = follow(g);
    if (f && f.score >= STRONG && fills(f.list, f.gap)) fits.push(f);
  }
  if (fits.length === 0) return null;
  const fit = fits.reduce((a, b) => (b.score > a.score ? b : a));
  // Items that look alike can fit under two gaps: then neither is known. (A pixel off is the same answer.)
  if (fits.some((f) => Math.abs(f.gap - fit.gap) > 3 || f.list.length !== fit.list.length)) return null;
  // One row in both images: nothing wraps, and the gap is read item by item (itemGaps).
  if (Math.abs(fit.gap - gap) < 1.5 || (rows.length === 1 && fit.list.length === 1)) return null;
  const now = rowNumbers(rows);
  return {
    parent,
    kids,
    gap: { cur: gap, ref: fit.gap },
    rowGap: { cur: rowGaps[0], ref: fit.rowGap },
    rewrapped: kids.filter((k) => now.get(k.index) !== fit.row.get(k.index)).length,
    moves: kids.map((k, i) => ({ dx: fit.at[i].x - k.box.x, dy: fit.at[i].y - k.box.y })),
  };
}

/**
 * Step 1c: find flows again as a whole and correct where their items were located, so
 * that the later passes compare each item with itself (its colour, say) and not with the item that
 * sits at its place in the reference.
 */
export function locateReflows(ctx: Ctx): Reflow[] {
  const { w, h, elements, anchors, ancestors } = ctx;
  const childrenOf = new Map<number, DomElement[]>();
  for (const e of elements) childrenOf.set(e.parent, [...(childrenOf.get(e.parent) ?? []), e]);
  const flows: Reflow[] = [];
  for (const [p, kids] of childrenOf) {
    const parent = ctx.byIndex.get(p);
    if (!parent || kids.length < 3 || Date.now() > ctx.deadline) continue;
    if (kids.some((k) => k.box.x < 0 || k.box.y < 0 || right(k.box) > w || bottom(k.box) > h || k.box.width < 8 || k.box.height < 8)) continue;
    const ids = new Set(kids.map((k) => k.index));
    const kidOf = (e: DomElement) => (ids.has(e.index) ? e : ancestors(e).find((a) => ids.has(a.index)));
    // Every item found and none in another row: nothing here needs a second look.
    if (!ctx.unmatched.some((u) => kidOf(u.el)) && ![...anchors.values()].some((a) => a.dy !== 0 && kidOf(a.el))) continue;
    const flow = solveFlow(ctx, parent, kids);
    if (!flow) continue;
    const moveOf = new Map(kids.map((k, i) => [k.index, flow.moves[i]]));
    for (const t of [...anchors.values(), ...ctx.unmatched]) {
      const move = moveOf.get(kidOf(t.el)?.index ?? -1);
      if (!move) continue;
      anchors.set(t.el.index, anchorAt(ctx, t.el, t.box, move.dx, move.dy, STRONG));
      ctx.textChanged.delete(t.el.index);
      ctx.explained.add(t.el.index);
    }
    ctx.unmatched = ctx.unmatched.filter((u) => !kidOf(u.el));
    flows.push(flow);
  }
  return flows;
}

/** One gap finding for each flow of several rows, instead of one per item and per box around it. */
export function reportReflows(ctx: Ctx, flows: Reflow[]): void {
  const { w, h, anchors, ancestors, flag } = ctx;
  for (const { parent, kids, gap, rowGap, rewrapped, moves } of flows) {
    const at = kids.map((k, i) => ({ ...k.box, x: k.box.x + moves[i].dx, y: k.box.y + moves[i].dy }));
    const region = clip(union([...kids.map((k) => k.box), ...at]), w, h) ?? parent.box;
    flag(region);
    // More or fewer rows, further apart or closer: the flow is taller or shorter by this much, and
    // what comes after it in its column moves along.
    const grow = Math.max(...at.map(bottom)) - Math.max(...kids.map((k) => bottom(k.box)));
    const inFlow = (e: DomElement) => ancestors(e).some((a) => a.index === parent.index);
    const follows = (e: DomElement, dx: number, dy: number) =>
      Math.abs(dx) <= 1 && Math.abs(dy - grow) <= 1 && e.box.y >= bottom(parent.box) - 1 && e.box.x < right(parent.box) && right(e.box) > parent.box.x;
    for (const a of anchors.values()) {
      if (a.scale !== 1 || Math.abs(grow) < 2 || !follows(a.el, a.dx, a.dy)) continue;
      ctx.explained.add(a.el.index);
      flag(a.ink, a.refInk);
    }
    const drop = new Set(ctx.containerMoves.filter((m) => inFlow(m.el) || follows(m.el, m.dx, m.dy)).map((m) => m.finding));
    ctx.containerMoves = ctx.containerMoves.filter((m) => !drop.has(m.finding));
    // The boxes around the flow are taller or shorter by the same amount.
    const followers = new Set<string>();
    for (const e of [parent, ...ancestors(parent)]) {
      const s = ctx.solved.get(e.index);
      if (!s || Math.abs(s.ref.height - s.cur.height - grow) > 2) continue;
      followers.add(e.selector);
      // Its bottom edge moved, and so did its lower corners.
      const y = Math.min(bottom(s.cur), bottom(s.ref));
      flag({ x: s.cur.x, y: y - 2, width: s.cur.width, height: Math.abs(grow) + 4 });
    }
    ctx.findings = ctx.findings.filter((f) => !drop.has(f) && !(f.category === "size" && f.property === "height" && followers.has(f.element ?? "")));
    ctx.spacingContainers.add(parent.index);
    const rowNote = rowGap.ref === undefined ? "" : `, rows ≈ ${fmt(rowGap.ref)} apart${rowGap.cur === undefined ? "" : ` (now ${fmt(rowGap.cur)})`}`;
    ctx.findings.push(
      make("spacing", parent, "gap", {
        severity: severityForPx(Math.max(...moves.map((m) => Math.max(Math.abs(m.dx), Math.abs(m.dy))))),
        confidence: "medium",
        basis: "estimated",
        region,
        expected: `horizontal gap between the items ≈ ${fmt(gap.ref)}${rowNote}`,
        actual: `gap ${fmt(gap.cur)} (measured between the item boxes)${rewrapped > 0 ? `; items in another row than in the reference: ${rewrapped} of ${kids.length}` : ""}`,
        suggestion: `Set the space between the children of ${parent.selector} to about ${fmt(gap.ref)} (its column-gap or gap, or the items' margins). All its items are in the reference, only spaced${rewrapped > 0 ? " and wrapped" : ""} differently: do not add, remove or move them one by one.`,
      }),
    );
  }
}
