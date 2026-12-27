import type { DiffRegion, DomElement, Finding, Rect } from "../types.js";
import { DEFAULT_TIME_BUDGET_MS } from "./constants.js";
import { edgeOwners, type EdgeKind, type EdgeOwner } from "./edges.js";
import { area, clip } from "./geometry.js";
import { dist, luma, pixel } from "./pixels.js";
import type { Anchor, AnalysisInput } from "./types.js";

/**
 * State shared by the analysis passes: the input, values derived from it once, the elements
 * located so far, the findings and the regions they explain. Each pass reads what the earlier
 * ones left here and adds its own results.
 */
export interface Ctx {
  input: AnalysisInput;
  ref: Buffer;
  cur: Buffer;
  w: number;
  h: number;
  diffMask: Uint8Array;
  elements: DomElement[];
  radius: number;
  deadline: number;
  warnings: string[];
  refL: Float32Array;
  curL: Float32Array;
  findings: Finding[];
  byIndex: Map<number, DomElement>;
  canvasArea: number;
  /** True when pixelmatch found a difference in `r`. */
  hasDiff: (r: Rect) => boolean;
  /** True when every pixel of `r` is (nearly) identical in both images. */
  samePixels: (r: Rect) => boolean;
  /** Share of the pixels of `r` that differ by more than `tol` between the two images. */
  changedShare: (r: Rect | null, tol: number) => number;
  /** See settleEdges in createContext. */
  settleEdges: (rb: Rect, cb: Rect, tol: number) => Rect;
  /** Located elements by DOM index. */
  anchors: Map<number, Anchor>;
  /** Textured elements not found in the reference. Later passes remove the ones they explain. */
  unmatched: { el: DomElement; box: Rect }[];
  /** Elements whose text differs from the reference (see changedText). */
  textChanged: Set<number>;
  /** Boxes whose outline is in the reference where it is here (see heldFills). */
  held: Set<number>;
  /** Unmatched elements that the wide search covered (up to WIDE_RADIUS), for the not-found text. */
  wideSearched: Set<number>;
  /** Ancestors of `el`, nearest first. */
  ancestors: (el: DomElement) => DomElement[];
  /** Located elements under each ancestor. */
  descendantsOf: Map<number, Anchor[]>;
  /** Every textured descendant, located or not, with the ancestors it sits under. */
  textured: { el: DomElement; box: Rect; chain: number[] }[];
  /** Containers already measured (deepest first): where they are now and in the reference. */
  solved: Map<number, { cur: Rect; ref: Rect }>;
  explained: Set<number>;
  /** Containers with a padding or size finding; wrapping changes inside them are side effects. */
  spacingContainers: Set<number>;
  /** Regions explained by a finding; diff regions mostly inside them are not reported again. */
  flagged: Rect[];
  flag: (...rects: Rect[]) => void;
  /** Located elements inside `row`, the row itself included. */
  anchorsIn: (row: DomElement) => Anchor[];
  /** Regions that are the edge (border, shadow) of a box. */
  edges: Map<DiffRegion, EdgeOwner[]>;
  /** What differs along the edge of a box that is itself in place, by element index. */
  edged: Map<number, EdgeKind>;
  /** Position findings of measured containers (step 3), with the offset they report. */
  containerMoves: { el: DomElement; dx: number; dy: number; finding: Finding }[];
}

export function createContext(input: AnalysisInput): Ctx {
  const { ref, cur, width: w, height: h, diffMask, elements } = input;
  const radius = input.searchRadius ?? 48;
  const deadline = Date.now() + (input.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS);
  const warnings: string[] = [];
  const refL = luma(ref, w * h);
  const curL = luma(cur, w * h);
  const findings: Finding[] = [];
  const byIndex = new Map(elements.map((e) => [e.index, e]));
  const canvasArea = w * h;

  const hasDiff = (r: Rect): boolean => {
    for (let y = r.y; y < r.y + r.height; y++) {
      for (let x = r.x; x < r.x + r.width; x++) if (diffMask[y * w + x]) return true;
    }
    return false;
  };
  /** True when every pixel of `r` is (nearly) identical in both images. */
  const samePixels = (r: Rect): boolean => {
    for (let y = r.y; y < r.y + r.height; y++) {
      let o = (y * w + r.x) * 4;
      for (let x = r.x; x < r.x + r.width; x++, o += 4) {
        if (Math.abs(ref[o] - cur[o]) > 2 || Math.abs(ref[o + 1] - cur[o + 1]) > 2 || Math.abs(ref[o + 2] - cur[o + 2]) > 2) return false;
      }
    }
    return true;
  };
  /** Share of the pixels of `r` that differ by more than `tol` between the two images. */
  const changedShare = (r: Rect | null, tol: number): number => {
    if (!r) return 0;
    let n = 0;
    for (let y = r.y; y < r.y + r.height; y++) {
      for (let x = r.x; x < r.x + r.width; x++) if (dist(pixel(ref, w, x, y), pixel(cur, w, x, y)) > tol) n++;
    }
    return n / area(r);
  };
  /**
   * An edge of `refBox` that differs from the same edge of `curBox` while the pixels between the two
   * edges are (nearly) the same in both images did not move: the growth leaked into a neighbour of
   * the same colour, or stopped early, in one image only (JPEG noise, a faint separator). Such an edge
   * is set to where it is now. A real edge change turns the strip between the edges from background
   * to surroundings, so most of its pixels differ by about the contrast, which exceeds `tol`.
   */
  const settleEdges = (rb: Rect, cb: Rect, tol: number): Rect => {
    let L = rb.x;
    let T = rb.y;
    let R = rb.x + rb.width;
    let B = rb.y + rb.height;
    const cR = cb.x + cb.width;
    const cB = cb.y + cb.height;
    const y0 = Math.max(T, cb.y);
    const y1 = Math.min(B, cB);
    const x0 = Math.max(L, cb.x);
    const x1 = Math.min(R, cR);
    const backed = (r: Rect) => r.width > 0 && r.height > 0 && changedShare(clip(r, w, h), tol) >= 0.5;
    if (L !== cb.x && !backed({ x: Math.min(L, cb.x), y: y0, width: Math.abs(L - cb.x), height: y1 - y0 })) L = cb.x;
    if (R !== cR && !backed({ x: Math.min(R, cR), y: y0, width: Math.abs(R - cR), height: y1 - y0 })) R = cR;
    if (T !== cb.y && !backed({ x: x0, y: Math.min(T, cb.y), width: x1 - x0, height: Math.abs(T - cb.y) })) T = cb.y;
    if (B !== cB && !backed({ x: x0, y: Math.min(B, cB), width: x1 - x0, height: Math.abs(B - cB) })) B = cB;
    return { x: L, y: T, width: R - L, height: B - T };
  };
  const anchors = new Map<number, Anchor>();
  /** Elements whose text differs from the reference (see changedText). */
  const textChanged = new Set<number>();
  /** Unmatched elements that the wide search covered (up to WIDE_RADIUS), for the not-found text. */
  const wideSearched = new Set<number>();
  const ancestors = (el: DomElement): DomElement[] => {
    const out: DomElement[] = [];
    let p = byIndex.get(el.parent);
    while (p) {
      out.push(p);
      p = byIndex.get(p.parent);
    }
    return out;
  };
  const descendantsOf = new Map<number, Anchor[]>();
  /** Containers already measured (deepest first): where they are now and in the reference. */
  const solved = new Map<number, { cur: Rect; ref: Rect }>();
  const explained = new Set<number>();
  /** Containers with a padding or size finding; wrapping changes inside them are side effects. */
  const spacingContainers = new Set<number>();
  const flagged: Rect[] = [];
  const flag = (...rects: Rect[]) => flagged.push(...rects);
  /** Located elements inside `row`, the row itself included. */
  const anchorsIn = (row: DomElement): Anchor[] => {
    const own = anchors.get(row.index);
    return [...(own ? [own] : []), ...(descendantsOf.get(row.index) ?? [])];
  };
  const edges = new Map<DiffRegion, EdgeOwner[]>();
  const edged = new Map<number, EdgeKind>();
  for (const r of input.regions) {
    const owners = edgeOwners({ ref, cur, w, h, mask: diffMask }, elements, r);
    if (!owners.length) continue;
    edges.set(r, owners);
    for (const o of owners) edged.set(o.el.index, o.kind);
  }
  return {
    input,
    ref,
    cur,
    w,
    h,
    diffMask,
    elements,
    radius,
    deadline,
    warnings,
    refL,
    curL,
    findings,
    byIndex,
    canvasArea,
    hasDiff,
    samePixels,
    changedShare,
    settleEdges,
    anchors,
    unmatched: [],
    textChanged,
    wideSearched,
    ancestors,
    descendantsOf,
    textured: [],
    solved,
    held: new Set<number>(),
    explained,
    spacingContainers,
    flagged,
    flag,
    anchorsIn,
    edges,
    edged,
    containerMoves: [],
  };
}
