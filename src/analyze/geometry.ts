import type { DomElement, Rect } from "../types.js";

// ---------- rectangles ----------

export function clip(r: Rect, w: number, h: number): Rect | null {
  const x0 = Math.max(0, Math.round(r.x));
  const y0 = Math.max(0, Math.round(r.y));
  const x1 = Math.min(w, Math.round(r.x + r.width));
  const y1 = Math.min(h, Math.round(r.y + r.height));
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export const area = (r: Rect) => r.width * r.height;

export function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

export function union(rects: Rect[]): Rect {
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.width));
  const y1 = Math.max(...rects.map((r) => r.y + r.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export const contains = (r: Rect, x: number, y: number) =>
  x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height;

export function inset(r: Rect, by: number): Rect | null {
  if (r.width <= 2 * by || r.height <= 2 * by) return null;
  return { x: r.x + by, y: r.y + by, width: r.width - 2 * by, height: r.height - 2 * by };
}

/** True when pixel (x, y) lies in a corner of `r` outside its rounding of radius `rad` (plus a 1.5px anti-aliased fringe). */
export function outsideCorner(r: Rect, rad: number, x: number, y: number): boolean {
  if (rad <= 0) return false;
  const cx = x + 0.5 < r.x + rad ? r.x + rad : x + 0.5 > r.x + r.width - rad ? r.x + r.width - rad : null;
  const cy = y + 0.5 < r.y + rad ? r.y + rad : y + 0.5 > r.y + r.height - rad ? r.y + r.height - rad : null;
  if (cx === null || cy === null) return false;
  return Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > rad - 1.5;
}

// ---------- coverage ----------

/** Fraction of `r` covered by the union of `rects` (overlaps counted once). */
export function coverage(r: Rect, rects: Rect[]): number {
  if (area(r) <= 0) return 0;
  const near = rects.filter((q) => overlap(r, q) > 0);
  if (near.length === 0) return 0;
  let covered = 0;
  for (let y = Math.floor(r.y); y < Math.ceil(r.y + r.height); y++) {
    const spans: [number, number][] = [];
    for (const q of near) {
      if (y < q.y || y >= q.y + q.height) continue;
      spans.push([Math.max(r.x, q.x), Math.min(r.x + r.width, q.x + q.width)]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    let end = -Infinity;
    for (const [a, b] of spans) {
      if (b <= end) continue;
      covered += b - Math.max(a, end);
      end = b;
    }
  }
  return covered / area(r);
}

/** Deepest captured element containing the centre of `r`. */
export function elementAt(elements: DomElement[], r: Rect): DomElement | undefined {
  let best: DomElement | undefined;
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  for (const e of elements) {
    if (!contains(e.box, cx, cy)) continue;
    if (!best || e.depth > best.depth || (e.depth === best.depth && area(e.box) < area(best.box))) best = e;
  }
  return best;
}
