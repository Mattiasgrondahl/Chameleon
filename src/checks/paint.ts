// Painted boxes: areas of one flat colour in an image, and which page element each one is.
//
// The element analyser finds an element in the design by its picture (template matching), so a box
// that is resized AND moved is lost: nothing looks the same any more. A box with a flat fill still
// has its colour. Finding the areas of each colour gives the design's boxes directly, whatever
// their size or place. Used by the visual debugger, the disassembler and the game and style checks.
import type { RawImage } from "../compare.js";
import type { DomElement, Rect } from "../types.js";
import { parseCssColor } from "../analyze/pixels.js";
import { area, bottom, right } from "./verdict.js";

export type RGB = [number, number, number];

export interface PaintRegion {
  box: Rect;
  color: RGB;
  /** Pixels of this colour in the region. */
  pixels: number;
  /** pixels divided by the box's area. A panel full of buttons has a low fill. */
  fill: number;
  /** Share of the box's outline that has this colour. A rectangle is near 1, also with things on it. */
  edge: number;
}

export interface PaintOptions {
  /** Colour distance (RGB) that still counts as the same fill. */
  tolerance?: number;
  /** Smallest side of a region, px. */
  minSide?: number;
  /** At most this many regions, largest first. */
  max?: number;
  /** Compare each pixel with its neighbour, not with where the run started: follows a gradient. */
  follow?: boolean;
}

/** An image with more pixels than this is not segmented: the arrays would take too much memory. */
export const MAX_PAINT_PIXELS = 24_000_000;

export const colorDistance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * Connected areas of one colour, largest first. Runs of like pixels in each row are joined with
 * the runs they touch in the row above. Every pixel is compared with the colour its run started
 * with, not with its neighbour, so a gradient breaks up instead of becoming one region (see `follow`).
 */
export function paintRegions(img: RawImage, o: PaintOptions = {}): { regions: PaintRegion[]; truncated: boolean } {
  const { data, width: w, height: h } = img;
  if (w * h > MAX_PAINT_PIXELS) throw new RangeError(`The image has ${w * h} pixels; at most ${MAX_PAINT_PIXELS} can be split into regions. Crop it to one screen.`);
  const tol = o.tolerance ?? 10;
  const tol2 = tol * tol;
  const minSide = o.minSide ?? 4;
  // Union-find over runs. A noisy image has many runs, so the arrays grow as needed.
  let cap = Math.max(1024, h * 8);
  let parent = new Int32Array(cap);
  let x0 = new Int32Array(cap);
  let x1 = new Int32Array(cap);
  let row = new Int32Array(cap);
  let seed = new Int32Array(cap);
  const follow = o.follow === true;
  const colorAt = (x: number, y: number): number => {
    const i = (y * w + x) * 4;
    return (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
  };
  const grow = (a: Int32Array): Int32Array<ArrayBuffer> => {
    const b = new Int32Array(cap);
    b.set(a);
    return b;
  };
  const find = (start: number): number => {
    let i = start;
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const near = (a: number, b: number): boolean => {
    const dr = (a >> 16) - (b >> 16);
    const dg = ((a >> 8) & 255) - ((b >> 8) & 255);
    const db = (a & 255) - (b & 255);
    return dr * dr + dg * dg + db * db <= tol2;
  };
  let n = 0;
  let prevFrom = 0;
  let prevTo = 0;
  for (let y = 0; y < h; y++) {
    const from = n;
    let p = prevFrom;
    for (let x = 0; x < w; ) {
      const c = colorAt(x, y);
      let last = c;
      let end = x + 1;
      for (; end < w; end++) {
        const d = colorAt(end, y);
        if (!near(last, d)) break;
        if (follow) last = d;
      }
      if (n === cap) {
        cap *= 2;
        parent = grow(parent);
        x0 = grow(x0);
        x1 = grow(x1);
        row = grow(row);
        seed = grow(seed);
      }
      parent[n] = n;
      x0[n] = x;
      x1[n] = end;
      row[n] = y;
      seed[n] = c;
      while (p < prevTo && x1[p] <= x) p++;
      for (let q = p; q < prevTo && x0[q] < end; q++) {
        // The pixels that touch decide when following; the first colours of both runs otherwise.
        const touch = Math.max(x0[q], x);
        if (follow ? !near(colorAt(touch, y - 1), colorAt(touch, y)) : !near(seed[q], c)) continue;
        const a = find(q);
        const b = find(n);
        // The older run stays the root.
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
      n++;
      x = end;
    }
    prevFrom = from;
    prevTo = n;
  }
  const lengths = new Int32Array(n);
  for (let i = 0; i < n; i++) lengths[i] = x1[i] - x0[i];
  // The bounds go into the root's own entries first: a noisy image has millions of tiny regions, and
  // only those large enough become objects. The root is the oldest run, so its row is the top.
  const low = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const root = find(i);
    parent[i] = root;
    if (x0[i] < x0[root]) x0[root] = x0[i];
    if (x1[i] > x1[root]) x1[root] = x1[i];
    low[root] = row[i] + 1;
  }
  interface Acc { l: number; t: number; r: number; b: number; px: number; sum: number[] }
  const acc = new Map<number, Acc>();
  for (let i = 0; i < n; i++) {
    if (parent[i] === i && x1[i] - x0[i] >= minSide && low[i] - row[i] >= minSide) acc.set(i, { l: x0[i], t: row[i], r: x1[i], b: low[i], px: 0, sum: [0, 0, 0] });
  }
  for (let i = 0; i < n; i++) {
    const a = acc.get(parent[i]);
    if (!a) continue;
    const len = lengths[i];
    a.px += len;
    a.sum[0] += len * (seed[i] >> 16);
    a.sum[1] += len * ((seed[i] >> 8) & 255);
    a.sum[2] += len * (seed[i] & 255);
  }
  const kept = [...acc.values()].sort((a, b) => (b.r - b.l) * (b.b - b.t) - (a.r - a.l) * (a.b - a.t));
  const max = o.max ?? 2000;
  const regions = kept.slice(0, max).map((a): PaintRegion => {
    const box = { x: a.l, y: a.t, width: a.r - a.l, height: a.b - a.t };
    const color: RGB = [Math.round(a.sum[0] / a.px), Math.round(a.sum[1] / a.px), Math.round(a.sum[2] / a.px)];
    return { box, color, pixels: a.px, fill: a.px / area(box), edge: follow ? edgeFollow(img, box, tol) : edgeShare(img, box, color, tol) };
  });
  return { regions, truncated: kept.length > max };
}

/** Share of the box's outline pixels that have the colour. */
function edgeShare(img: RawImage, b: Rect, c: RGB, tol: number): number {
  let hit = 0;
  let n = 0;
  const at = (x: number, y: number) => {
    const i = (y * img.width + x) * 4;
    n++;
    if (colorDistance([img.data[i], img.data[i + 1], img.data[i + 2]], c) <= tol) hit++;
  };
  const stepX = Math.max(1, Math.floor(b.width / 200));
  const stepY = Math.max(1, Math.floor(b.height / 200));
  for (let x = b.x; x < right(b); x += stepX) {
    at(x, b.y);
    at(x, bottom(b) - 1);
  }
  for (let y = b.y; y < bottom(b); y += stepY) {
    at(b.x, y);
    at(right(b) - 1, y);
  }
  return n ? hit / n : 0;
}

/** Share of the box's outline that differs from the pixel just outside it: a gradient has no colour to compare with. */
function edgeFollow(img: RawImage, b: Rect, tol: number): number {
  let hit = 0;
  let n = 0;
  const at = (x: number, y: number) => [0, 1, 2].map((k) => img.data[(y * img.width + x) * 4 + k]);
  const pair = (x: number, y: number, ox: number, oy: number) => {
    n++;
    if (ox < 0 || oy < 0 || ox >= img.width || oy >= img.height || colorDistance(at(x, y), at(ox, oy)) > tol) hit++;
  };
  const stepX = Math.max(1, Math.floor(b.width / 200));
  const stepY = Math.max(1, Math.floor(b.height / 200));
  for (let x = b.x; x < right(b); x += stepX) {
    pair(x, b.y, x, b.y - 1);
    pair(x, bottom(b) - 1, x, bottom(b));
  }
  for (let y = b.y; y < bottom(b); y += stepY) {
    pair(b.x, y, b.x - 1, y);
    pair(right(b) - 1, y, right(b), y);
  }
  return n ? hit / n : 0;
}

/** A region that looks like a drawn box: most of its outline, or most of its area (a pill, a circle), is filled. */
export const boxLike = (r: PaintRegion): boolean => r.edge >= 0.5 || r.fill >= 0.7;

export interface BoxMatch {
  el: DomElement;
  /** The element's painted box now (inside its border). */
  now: Rect;
  /** The same box in the design. */
  then: Rect;
  /** "colour": the same fill. "place": another fill, in the slot its siblings leave for it. */
  by: "colour" | "place";
  /** The fill in the design. */
  color: RGB;
  /** Another region fits about as well: the identity is a guess. */
  ambiguous?: boolean;
}

/** A group whose number of boxes differs between the page and the design. */
export interface CountDifference {
  parent: number;
  elements: DomElement[];
  design: Rect[];
}

/** Boxes grouped into rows, each sorted by x. A box joins a row when its middle lies above the bottom of the row's first box. */
export function rowsOf<T>(items: readonly T[], box: (t: T) => Rect): T[][] {
  const rows: T[][] = [];
  for (const item of [...items].sort((a, b) => box(a).y - box(b).y || box(a).x - box(b).x)) {
    const mid = box(item).y + box(item).height / 2;
    const last = rows[rows.length - 1];
    if (last && mid < bottom(box(last[0]))) last.push(item);
    else rows.push([item]);
  }
  for (const r of rows) r.sort((a, b) => box(a).x - box(b).x);
  return rows;
}

/** Items in reading order: by row, then by column. */
export function readingOrder<T>(items: readonly T[], box: (t: T) => Rect): T[] {
  return rowsOf(items, box).flat();
}

const px = (s: string | undefined): number => {
  const n = parseFloat(s ?? "");
  return Number.isFinite(n) ? n : 0;
};

/** Border widths that show: a see-through border, or one in the colour of the fill, looks like more of the fill. */
export function shownBorder(e: DomElement): number[] {
  const l = e.layout;
  if (!l) return [0, 0, 0, 0];
  const fill = parseCssColor(e.style.backgroundColor);
  return l.border.map((w, i) => {
    const c = parseCssColor(l.lineColors?.[i] ?? "");
    const asFill = fill && l.fillUnderBorder && c && (c.alpha === 0 || (c.alpha === 1 && colorDistance(c.rgb, fill.rgb) <= SAME_FILL));
    return asFill ? 0 : w;
  });
}

/** Where an element's own fill is drawn: its border box less the borders that show. */
export function paintBox(e: DomElement): Rect {
  const b = e.layout?.box ?? e.box;
  const even = px(e.style.borderTopWidth);
  const [t, r, bt, l] = e.layout ? shownBorder(e) : [even, even, even, even];
  return { x: b.x + l, y: b.y + t, width: b.width - l - r, height: b.height - t - bt };
}

const sameSize = (a: Rect, b: Rect, tol: number) => Math.abs(a.width - b.width) <= tol && Math.abs(a.height - b.height) <= tol;
const sizeCost = (a: Rect, b: Rect) => Math.abs(Math.log(a.width / b.width)) + Math.abs(Math.log(a.height / b.height));

interface Drawn {
  el: DomElement;
  now: Rect;
  color: RGB;
}

/** Colour distance at which a design region still counts as the element's own fill (a lossy export shifts it a little). */
const SAME_FILL = 14;

/** The elements whose own fill shows as a region of its own. A covered fill, or one that runs into a neighbour's, says nothing. */
export function drawnBoxes(elements: readonly DomElement[], current: { regions: PaintRegion[] }): Drawn[] {
  const out: Drawn[] = [];
  for (const el of elements) {
    const c = parseCssColor(el.style.backgroundColor);
    if (!c || c.alpha < 1) continue;
    const now = paintBox(el);
    if (now.width < 4 || now.height < 4) continue;
    const seen = current.regions.some(
      (r) => colorDistance(r.color, c.rgb) <= SAME_FILL && Math.abs(r.box.x - now.x) <= 1.5 && Math.abs(r.box.y - now.y) <= 1.5 && sameSize(r.box, now, 3),
    );
    if (seen) out.push({ el, now, color: c.rgb });
  }
  return out;
}

/**
 * Which design region each painted element is. Elements of one kind (tag, fill, height) are matched as
 * a group, in reading order, against design regions of one height, so equal tiles never all match
 * the same region and a wrapped row keeps its order. Each region is used once. When the numbers
 * differ (an item is missing or extra), the group is left unmatched and reported in `counts`.
 */
export function matchPaint(
  elements: readonly DomElement[],
  current: { regions: PaintRegion[] },
  design: { regions: PaintRegion[] },
  canvas: { width: number; height: number },
): { matches: Map<number, BoxMatch>; counts: CountDifference[] } {
  const diagonal = Math.hypot(canvas.width, canvas.height);
  const drawn = drawnBoxes(elements, current);
  const groups = new Map<string, Drawn[]>();
  for (const d of drawn) {
    // Not by parent: the same card in several lists is one kind of box, and the design does not show parents.
    const key = `${d.el.tag}|${d.color.join(",")}|${Math.round(d.now.height)}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const free = new Set(design.regions.filter(boxLike));
  const matches = new Map<number, BoxMatch>();
  const counts: CountDifference[] = [];
  const biggest = (g: Drawn[]) => Math.max(...g.map((d) => area(d.now)));
  for (const g of [...groups.values()].sort((a, b) => biggest(b) - biggest(a))) {
    const same = [...free].filter((r) => colorDistance(r.color, g[0].color) <= SAME_FILL);
    const mine = g[0].now;
    if (g.length === 1) {
      const cost = (r: PaintRegion) => sizeCost(r.box, mine) + Math.hypot(r.box.x - mine.x, r.box.y - mine.y) / diagonal;
      const best = same.sort((a, b) => cost(a) - cost(b));
      // About three times the size in one direction is another thing.
      if (!best[0] || sizeCost(best[0].box, mine) > 1.1) continue;
      free.delete(best[0]);
      const ambiguous = best[1] !== undefined && cost(best[1]) - cost(best[0]) < 0.05;
      matches.set(g[0].el.index, { el: g[0].el, now: mine, then: best[0].box, by: "colour", color: best[0].color, ...(ambiguous ? { ambiguous } : {}) });
      continue;
    }
    const clusters: PaintRegion[][] = [];
    for (const r of same) {
      const c = clusters.find((k) => Math.abs(k[0].box.height - r.box.height) <= 2);
      if (c) c.push(r);
      else clusters.push([r]);
    }
    const off = (c: PaintRegion[]) => Math.abs(c[0].box.height - mine.height);
    const c = clusters
      .filter((k) => Math.abs(Math.log(k[0].box.height / mine.height)) <= 0.7)
      .sort((a, b) => Number(b.length === g.length) - Number(a.length === g.length) || off(a) - off(b))[0];
    if (!c) continue;
    if (c.length !== g.length) {
      counts.push({ parent: g[0].el.parent, elements: g.map((d) => d.el), design: c.map((r) => r.box) });
      continue;
    }
    const els = readingOrder(g, (d) => d.now);
    const regs = readingOrder(c, (r) => r.box);
    const ambiguous = regs.some((r, i) => sizeCost(r.box, els[i].now) > 1.1);
    els.forEach((d, i) => {
      free.delete(regs[i]);
      matches.set(d.el.index, { el: d.el, now: d.now, then: regs[i].box, by: "colour", color: regs[i].color, ...(ambiguous ? { ambiguous } : {}) });
    });
  }
  matchByPlace(drawn, matches, free, counts);
  return { matches, counts };
}

/** An item with another fill than in the design takes the free region of its siblings' size that lies in its place in their order. */
function matchByPlace(drawn: Drawn[], matches: Map<number, BoxMatch>, free: Set<PaintRegion>, counts: CountDifference[]): void {
  for (const d of drawn) {
    if (matches.has(d.el.index)) continue;
    const sibs = drawn.filter((s) => s.el.parent === d.el.parent && s !== d && sameSize(s.now, d.now, 2));
    const known = sibs.flatMap((s) => matches.get(s.el.index) ?? []);
    if (known.length < 2 || known.length !== sibs.length) continue;
    const at = readingOrder([d, ...sibs], (s) => s.now).indexOf(d);
    const fits = [...free].filter(
      (r) => sameSize(r.box, known[0].then, 2) && readingOrder([...known.map((k) => k.then), r.box], (b) => b).indexOf(r.box) === at,
    );
    if (fits.length !== 1) continue;
    free.delete(fits[0]);
    matches.set(d.el.index, { el: d.el, now: d.now, then: fits[0].box, by: "place", color: fits[0].color });
    // Its colour group was one short because of it: not a missing item.
    for (let i = counts.length - 1; i >= 0; i--) if (counts[i].parent === d.el.parent && counts[i].elements.includes(d.el)) counts.splice(i, 1);
  }
}
