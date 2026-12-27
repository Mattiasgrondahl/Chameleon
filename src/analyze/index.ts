import { createContext } from "./context.js";
import { reportColors, reportFontSizes } from "./appearance.js";
import { measureBorderedControls, measureContainers } from "./containers.js";
import { reportDisplacements } from "./displacement.js";
import { dedupe, demoteContainerEffects, demoteEdgeFollowers, isNoOp, make } from "./findings.js";
import { clip } from "./geometry.js";
import { dominant, foreign } from "./pixels.js";
import { dropHeldEffects, heldFills } from "./held.js";
import { locateElements } from "./locate.js";
import { reportFlow } from "./flow.js";
import { centredWidths, dropFollowerWidths, insetPadding, liftWidths } from "./owners.js";
import { locateReflows, reportReflows } from "./reflow.js";
import { reportRegions } from "./regions.js";
import { gridSlots, movedAway, swappedNeighbours } from "./slots.js";
import { reportText } from "./text.js";
import type { Finding } from "../types.js";
import type { Ctx } from "./context.js";
import type { AnalysisInput, AnalysisResult } from "./types.js";

/**
 * Element-level analysis.
 *
 * Every textured element of the implementation (text, buttons, icons, images)
 * is searched for in the reference image with zero-mean normalised
 * cross-correlation. Where it is found tells us how far it is off. Containers
 * with their own background are then measured in the reference by growing a
 * box of their background colour around their located children, which gives
 * padding, size and corner radius. Values read from the DOM are measured;
 * values read off the reference image are estimated.
 */

export type { AnalysisInput, AnalysisResult } from "./types.js";
export { parseCssColor, toHex } from "./pixels.js";
export { coverage, elementAt } from "./geometry.js";
export type { EdgeOwner } from "./edges.js";
export { coveredBy } from "./findings.js";

/** A width that would reach past the picture cannot have been read off it. */
const beyondPage = (f: Finding, width: number): boolean => f.category === "size" && Number(/width ≈ (\d+)px/.exec(f.expected)?.[1] ?? 0) > width;

/** A box measured wider than what is around it, while one like it beside it kept its width: something else was taken for it. */
function dropMisread(ctx: Ctx): void {
  const wrong = new Set<string>();
  for (const [index, s] of ctx.solved) {
    const el = ctx.byIndex.get(index);
    if (!el || s.ref.width <= s.cur.width + 1) continue;
    const by = s.ref.width - s.cur.width;
    const outside = ctx.ancestors(el).some((a) => {
      const o = ctx.solved.get(a.index);
      return el.box.width <= a.box.width && el.box.width + by > a.box.width + (o ? o.ref.width - o.cur.width : 0) + 1;
    });
    const like = ctx.elements.some((o) => { const t = ctx.solved.get(o.index); return o !== el && o.parent === el.parent && t && Math.abs(o.box.width - el.box.width) <= 1 && Math.abs(t.ref.width - t.cur.width) <= 2; });
    if (!outside || !like) continue;
    wrong.add(el.selector);
    ctx.solved.delete(index);
  }
  if (wrong.size) ctx.findings = ctx.findings.filter((f) => !(wrong.has(f.element ?? "") && (f.category === "size" || f.category === "spacing" || f.category === "border-radius")));
}

/**
 * Two neighbours in a row that stand further apart in the design, with something drawn in between
 * that nothing on this page was found at: an item is missing there. The move of the one that closed
 * up is then its effect.
 */
function reportRowHoles(ctx: Ctx): void {
  const { ref, w, h, anchors, byIndex } = ctx;
  const rows = new Map<number, typeof found>();
  const found = [...anchors.values()].filter((a) => a.scale === 1);
  for (const a of found) rows.set(a.el.parent, [...(rows.get(a.el.parent) ?? []), a]);
  for (const [index, items] of rows) {
    const parent = byIndex.get(index);
    if (!parent || parent.text || !/flex|grid/.test(parent.layout?.display ?? "")) continue;
    items.sort((a, b) => a.el.box.x - b.el.box.x);
    for (let i = 1; i < items.length; i++) {
      const [a, b] = [items[i - 1], items[i]];
      const [left, right] = [a.el.box.x + a.el.box.width, b.el.box.x];
      if (Math.abs(a.el.box.y - b.el.box.y) > 4 || Math.abs(a.dy) > 2 || Math.abs(b.dy) > 2) continue;
      const hole = { x: left + a.dx, y: a.el.box.y, width: right + b.dx - (left + a.dx), height: a.el.box.height };
      if (hole.width - (right - left) < 12 || ctx.elements.some((e) => e.parent === index && e.box.x >= left && e.box.x + e.box.width <= right)) continue;
      const area = clip({ x: hole.x + 2, y: hole.y, width: hole.width - 4, height: hole.height }, w, h);
      if (!area) continue;
      const ink = foreign(ref, w, area, dominant(ref, w, area).color, 40);
      const box = ink.box;
      if (!box || ink.share < 0.02 || box.width < 8 || box.height < 6 || found.some((o) => o.refBox.x < box.x + box.width && box.x < o.refBox.x + o.refBox.width && o.refBox.y < box.y + box.height && box.y < o.refBox.y + o.refBox.height)) continue;
      ctx.flag(box, box);
      ctx.findings.push(
        make("missing-element", parent, undefined, {
          severity: "high",
          confidence: "medium",
          basis: "estimated",
          region: box,
          expected: `An element of about ${box.width}x${box.height}px between ${a.el.selector} and ${b.el.selector}`,
          actual: "Nothing there",
          suggestion: `Add the missing element inside ${parent.selector}, between ${a.el.selector} and ${b.el.selector} (the reference shows it at (${box.x}, ${box.y})). Check for a hidden or deleted element first.`,
        }),
      );
      for (const f of ctx.findings) {
        if (f.category === "position" && (f.element === a.el.selector || f.element === b.el.selector)) {
          f.severity = "low";
          f.suggestion = `Probably a side effect of the missing element in ${parent.selector}. ${f.suggestion}`;
        }
      }
    }
  }
}

export function analyzeElements(input: AnalysisInput): AnalysisResult {
  const ctx = createContext(input);
  locateElements(ctx);
  heldFills(ctx);
  const reflows = locateReflows(ctx);

  const { anchors, unmatched, ancestors, descendantsOf } = ctx;
  for (const a of anchors.values()) {
    for (const anc of ancestors(a.el)) {
      const list = descendantsOf.get(anc.index) ?? [];
      list.push(a);
      descendantsOf.set(anc.index, list);
    }
  }
  /** Every textured descendant, located or not, with the ancestors it sits under. */
  ctx.textured = [
    ...[...anchors.values()].map((a) => ({ el: a.el, box: a.ink })),
    ...unmatched.map((u) => ({ el: u.el, box: u.box })),
  ].map((t) => ({ ...t, chain: ancestors(t.el).map((e) => e.index) }));

  reportFontSizes(ctx);
  measureContainers(ctx);
  measureBorderedControls(ctx);
  dropMisread(ctx);
  liftWidths(ctx);
  centredWidths(ctx);
  insetPadding(ctx);
  reportColors(ctx);
  reportReflows(ctx, reflows);
  reportFlow(ctx);
  reportDisplacements(ctx);
  reportText(ctx);
  dropHeldEffects(ctx);
  reportRegions(ctx);
  dropFollowerWidths(ctx);
  gridSlots(ctx);
  reportRowHoles(ctx);
  swappedNeighbours(ctx);
  movedAway(ctx);

  const findings = demoteEdgeFollowers(
    demoteContainerEffects(
      dedupe(ctx.findings).filter((f) => !isNoOp(f) && !beyondPage(f, input.width)),
      ctx.elements,
    ),
    ctx.elements,
  );
  // Keep the relative strength of matches for tie-breaking, but reference
  // pixels alone cannot establish the computed CSS or DOM in the design.
  const priority = (f: typeof findings[number]) =>
    f.category === "missing-element" || f.category === "unexpected-element" ||
    f.property === "width" || f.property === "gap" || f.property === "padding" || f.property === "line-height"
      ? 0 : f.category === "position" ? 2 : 1;
  findings.sort((a, b) => priority(a) - priority(b) || Number(b.confidence === "high") - Number(a.confidence === "high"));
  for (const f of findings) if (f.basis === "estimated" && f.confidence === "high") f.confidence = "medium";
  const places = {
    // Text whose wording changed is found only in part, which says little about its place.
    moved: new Map([...anchors].filter(([i, a]) => a.scale === 1 && !ctx.textChanged.has(i)).map(([i, a]) => [i, { dx: a.dx, dy: a.dy }])),
    texts: new Map([...anchors].flatMap(([i, a]) => (a.self && a.scale === 1 && !ctx.textChanged.has(i) ? [[i, a.self.refInk.y - a.self.ink.y] as const] : []))),
    lost: new Set(ctx.elements.filter((e) => (e.isLeaf || e.text) && !anchors.has(e.index)).map((e) => e.index)),
    boxes: new Map([...ctx.solved].map(([i, s]) => [i, { now: s.cur, then: s.ref }])),
  };
  return { findings, edges: ctx.edges, places, warnings: ctx.warnings };
}
