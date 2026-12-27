// Differences that belong to the edge of a box: its border, or a shadow around or inside it. The
// middle of such a region holds no differing pixel, so the element there (often a text) is not what
// changed. The owner is found from where the differing pixels lie.
import type { DomElement, Rect } from "../types.js";
import { clip, overlap } from "./geometry.js";
import { dist, parseCssColor, pixel, px, toHex } from "./pixels.js";
import type { RGB } from "./types.js";

/**
 * "border": on the border line of the box, one colour here and another in the reference.
 * "outside": around the box, which is itself in place. "inside": along the inner side of its edge.
 */
export type EdgeKind = "border" | "outside" | "inside";

export interface EdgeOwner {
  el: DomElement;
  kind: EdgeKind;
  /** The differing pixels of this box's edge. */
  region: Rect;
  pixels: number;
  /** Border colours in the reference and here. Only for "border". */
  colors?: { ref: string; cur: string };
}

interface Images {
  ref: Buffer;
  cur: Buffer;
  w: number;
  h: number;
  mask: Uint8Array;
}

/** A shadow further out than this is not looked for. */
const REACH = 64;
/** An inner shadow or border is this deep at most. */
const DEPTH = 24;
/** Smaller boxes have no edge that can be told from their inside. */
const MIN_SIDE = 32;
/** Share of a region's differing pixels (those over text left out) that must lie on the edge. */
const SHARE = 0.92;

const inBox = (b: Rect, x: number, y: number): boolean => x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height;
const rule = (s: string): string => s.replace(/:nth-of-type\(\d+\)/g, "");

/** Depth of a pixel inside a box: 0 on its outermost line. */
const depthOf = (b: Rect, x: number, y: number): number => Math.min(x - b.x, y - b.y, b.x + b.width - 1 - x, b.y + b.height - 1 - y);

/** Points along the four sides, clear of the rounded corners, `d` px inside the edge (negative: outside). */
function along(b: Rect, clear: number, d: number): [number, number][][] {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < 24; i++) {
    const t = (i + 0.5) / 24;
    xs.push(Math.floor(b.x + clear + t * (b.width - 2 * clear)));
    ys.push(Math.floor(b.y + clear + t * (b.height - 2 * clear)));
  }
  return [
    xs.map((x) => [x, b.y + d]),
    ys.map((y) => [b.x + b.width - 1 - d, y]),
    xs.map((x) => [x, b.y + b.height - 1 - d]),
    ys.map((y) => [b.x + d, y]),
  ];
}

/**
 * The boxes whose edge holds the differing pixels of region `r`, or [] when they lie anywhere else.
 * Several boxes only when they are alike (cards of one rule whose shadows run together). Pixels over
 * text inside the box are left out of the count: they are another matter, with findings of their own.
 */
export function edgeOwners(img: Images, elements: readonly DomElement[], r: Rect): EdgeOwner[] {
  const { w, h } = img;
  const near = elements.filter((e) => {
    if (e.box.width < MIN_SIDE || e.box.height < MIN_SIDE) return false;
    const b = clip(e.box, w, h);
    // The region reaches across the box, not only along one of its sides.
    if (!b || overlap(b, r) < 0.6 * b.width * b.height) return false;
    // It has something to show an edge: a border, a fill or a shadow.
    return px(e.style.borderTopWidth) > 0 || (parseCssColor(e.style.backgroundColor)?.alpha ?? 0) > 0 || (e.style.boxShadow !== "" && e.style.boxShadow !== "none");
  });
  if (!near.length || near.length > 60) return [];
  // Counted before they are listed: a region can hold millions, of which only every so many are looked at.
  let all = 0;
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) if (img.mask[y * w + x]) all++;
  // Every so many pixels tell the same on a big region.
  const step = Math.max(1, Math.ceil(all / 20_000));
  const pixels = Math.ceil(all / step);
  if (pixels < 40) return [];
  const xs = new Int32Array(pixels);
  const ys = new Int32Array(pixels);
  for (let y = r.y, n = 0; y < r.y + r.height; y++) {
    for (let x = r.x; x < r.x + r.width; x++) {
      if (!img.mask[y * w + x]) continue;
      if (n % step === 0) {
        xs[n / step] = x;
        ys[n / step] = y;
      }
      n++;
    }
  }
  const byIndex = new Map(elements.map((e) => [e.index, e]));
  const inside = (e: DomElement, anc: DomElement): boolean => {
    for (let p = byIndex.get(e.parent); p; p = byIndex.get(p.parent)) if (p === anc) return true;
    return false;
  };
  /** Whether a box holds any of the pixels from (x0, y0) to (x1, y1): others need not be asked about each pixel. */
  const reaches = (b: Rect, x0: number, y0: number, x1: number, y1: number): boolean => b.x <= x1 && b.y <= y1 && b.x + b.width > x0 && b.y + b.height > y0;
  const [rx, ry] = [r.x + r.width - 1, r.y + r.height - 1];
  const found = near.flatMap((el) => {
    const texts = elements.filter((e) => e.text && e !== el && inside(e, el)).map((e) => e.box).filter((b) => reaches(b, r.x, r.y, rx, ry));
    // A neighbour's own pixels are not this box's shadow.
    const b = el.box;
    const others = near.filter((e) => e !== el && !inside(e, el) && !inside(el, e)).map((e) => e.box)
      .filter((o) => reaches(o, Math.max(r.x, b.x - REACH), Math.max(r.y, b.y - REACH), Math.min(rx, b.x + b.width - 1 + REACH), Math.min(ry, b.y + b.height - 1 + REACH)));
    const border = Math.max(0, Math.round(px(el.style.borderTopWidth)));
    const clear = Math.min(px(el.style.borderTopLeftRadius), el.box.width / 3, el.box.height / 3) + 2;
    const count = { border: 0, outside: 0, inside: 0 };
    let counted = 0;
    let left = Infinity, top = Infinity, right = -1, bottom = -1;
    const mine: number[] = [];
    for (let i = 0; i < pixels; i++) {
      const x = xs[i];
      const y = ys[i];
      if (texts.some((t) => inBox(t, x, y))) continue;
      counted++;
      const d = depthOf(el.box, x, y);
      const kind: EdgeKind | undefined =
        d < 0 ? (d >= -REACH && !others.some((o) => inBox(o, x, y)) ? "outside" : undefined) : d < Math.max(1, border) ? "border" : inCorner(el.box, clear, x, y) ? "border" : d < border + DEPTH ? "inside" : undefined;
      if (!kind) continue;
      count[kind]++;
      mine.push(i);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    const total = count.border + count.outside + count.inside;
    if (total < 40) return [];
    const region = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
    return [{ el, border, clear, count, counted, mine, region, total }];
  });
  if (!found.length) return [];

  // One box holds the pixels, or like boxes hold them together.
  const groups = new Map<string, typeof found>();
  for (const f of found) {
    // Alike by how they look, not by selector: cards with ids of their own are still one row of cards.
    const s = f.el.style;
    // Not by fill: one card of a row set apart by its colour lost the same shadow as the others.
    const look = [f.el.tag, s.borderTopWidth, s.borderTopLeftRadius, s.boxShadow].join();
    const key = `${look}|${f.el.parent}|${Math.round(f.el.box.width)}x${Math.round(f.el.box.height)}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const options = [...found.map((f) => [f]), ...[...groups.values()].filter((g) => g.length > 1)].flatMap((g) => {
    const held = new Set(g.flatMap((f) => f.mine)).size;
    const share = held / Math.max(1, Math.min(...g.map((f) => f.counted)));
    const owners = share >= SHARE ? g.map((f) => classify(img, f)) : [];
    return owners.length && owners.every((o) => o !== undefined) ? [{ share, size: g.length, owners: owners as EdgeOwner[] }] : [];
  });
  const shadowed = (o: (typeof options)[number]): number => {
    const { kind, el } = o.owners[0];
    return kind !== "border" && el.style.boxShadow && el.style.boxShadow !== "none" ? 1 : 0;
  };
  // The box that holds the most; of boxes with one outline, the one whose shadow it can be, then the
  // one with a border, then the inner one.
  options.sort((a, b) => b.share - a.share || a.size - b.size || shadowed(b) - shadowed(a) || px(b.owners[0].el.style.borderTopWidth) - px(a.owners[0].el.style.borderTopWidth) || b.owners[0].el.depth - a.owners[0].el.depth);
  return options[0]?.owners ?? [];
}

/** Inside one of the corner squares, where a rounded border runs. */
function inCorner(b: Rect, side: number, x: number, y: number): boolean {
  const dx = Math.min(x - b.x, b.x + b.width - 1 - x);
  const dy = Math.min(y - b.y, b.y + b.height - 1 - y);
  return dx < side && dy < side;
}

function classify(
  { ref, cur, w, h, mask }: Images,
  f: { el: DomElement; border: number; clear: number; count: Record<EdgeKind, number>; total: number; region: Rect },
): EdgeOwner | undefined {
  const { el, border, clear, count, total, region } = f;
  const at = (buf: Buffer, [x, y]: [number, number]): RGB | undefined => (x < 0 || y < 0 || x >= w || y >= h ? undefined : pixel(buf, w, x, y));
  /** Share of the points along the visible sides for which `ok` holds. A side cut off by a box around it is not counted. */
  const share = (d: number, ok: (p: [number, number]) => boolean | undefined): number => {
    const all = along(el.box, clear, d).flatMap((side) => side.map(ok)).filter((v) => v !== undefined);
    return all.length ? all.filter(Boolean).length / all.length : 0;
  };
  const alike = (p: [number, number]): boolean | undefined => {
    const [a, b] = [at(ref, p), at(cur, p)];
    return a && b ? dist(a, b) <= 6 : undefined;
  };
  // Just inside the border the box looks the same in both pictures, so it is in place.
  const fillHolds = share(border + 1, alike) >= 0.85;
  if (border > 0 && fillHolds && count.border >= 0.9 * total) {
    const line = Math.floor(border / 2);
    // Border colours, side by side. A side whose line did not change says nothing.
    const sides = along(el.box, clear, line).map((side) => {
      const changed = side.filter((p) => alike(p) === false);
      return changed.length >= side.length / 2 ? { ref: middle(changed.map((p) => at(ref, p) as RGB)), cur: middle(changed.map((p) => at(cur, p) as RGB)) } : undefined;
    }).filter((s) => s !== undefined);
    if (!sides.length) return undefined;
    const [first] = sides;
    const even = sides.every((s) => dist(s.ref, first.ref) <= 12 && dist(s.cur, first.cur) <= 12) &&
      share(line, (p) => (alike(p) === false ? dist(at(ref, p) as RGB, first.ref) <= 12 : undefined)) >= 0.9;
    const beside = middle(along(el.box, clear, border + 1).flat().map((q) => at(ref, q)).filter((c) => c !== undefined));
    // The reference has a line there too: it stands out from the fill beside it.
    const lined = share(line, (p) => (alike(p) === false ? dist(at(ref, p) as RGB, beside) > 8 : undefined)) >= 0.8;
    return { el, kind: "border", region, pixels: total, ...(even && lined ? { colors: { ref: toHex(first.ref), cur: toHex(first.cur) } } : {}) };
  }
  // A shadow shows along at least three sides. A box that moved or grew leaves strips along one or two.
  const around = (dir: 1 | -1): boolean =>
    [0, 1, 2, 3].filter((side) => {
      const hit = Array.from({ length: 24 }, (_, i) =>
        Array.from({ length: 12 }, (_, k) => along(el.box, clear, dir > 0 ? border + k : -1 - k)[side][i]).some(([x, y]) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x]),
      );
      return hit.filter(Boolean).length >= 12;
    }).length >= 3;
  if (count.outside >= 0.5 * total && count.inside <= 0.05 * total && fillHolds) {
    // The box ends at the same line in both pictures: what is beside the line differs from it in each.
    const stands = (buf: Buffer) => share(-1, (p) => {
      const q: [number, number] = [p[0] < el.box.x ? p[0] + 1 : p[0] >= el.box.x + el.box.width ? p[0] - 1 : p[0], p[1] < el.box.y ? p[1] + 1 : p[1] >= el.box.y + el.box.height ? p[1] - 1 : p[1]];
      const [a, b] = [at(buf, p), at(buf, q)];
      return a && b ? dist(a, b) > 3 : undefined;
    });
    if (stands(ref) >= 0.7 && stands(cur) >= 0.7 && around(-1)) return { el, kind: "outside", region, pixels: total };
    return undefined;
  }
  if (count.inside >= 0.5 * total && count.outside <= 0.05 * total && Math.min(el.box.width, el.box.height) >= 2 * (DEPTH + border) + 8) {
    // What is around the box is the same, and so is its inside further from the edge.
    if (share(-2, alike) >= 0.85 && share(border + DEPTH, alike) >= 0.6 && around(1)) return { el, kind: "inside", region, pixels: total };
  }
  return undefined;
}

/** The middle value per channel. */
function middle(list: readonly RGB[]): RGB {
  const mid = (k: number) => list.map((c) => c[k]).sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
  return [mid(0), mid(1), mid(2)];
}
