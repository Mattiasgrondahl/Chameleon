// One frame of an effect: which px show it, against its clean plate or by its opacity, and what they say.
// The comparison of clips is in vfx.ts.
import type { Rect } from "../types.js";
import { median, toLinear, type Blob, type Mask, type Raster } from "./common.js";

/** What one frame shows. Lengths in px of the reference picture, light as linear light (0 to 1). */
export interface Shot {
  /** ms after the event, or on the clock of the clip when there is none. */
  t: number;
  lost: boolean;
  active: boolean;
  /** px that show the effect. */
  area: number;
  /** The same for px at least half as strong as the strongest ones: it stays when only the brightness changes. */
  core: number;
  coreReach: number;
  /** Half its strength is hardly above the noise level, so its soft edge cannot be seen. */
  faint: boolean;
  /** Per active px: the change of light, or the opacity in an alpha pass. */
  level: number;
  /** Alpha pass: how bright the effect itself is, whatever its opacity. */
  glow: number;
  /** Sums over the picture, kept apart: added light, taken light, and change of colour. */
  light: number;
  dark: number;
  colour: number;
  lightArea: number;
  darkArea: number;
  vec: [number, number, number];
  /** Distance from the emitter (or from the middle) within which 10, 50 and 90 percent of the px lie. */
  r10: number;
  r50: number;
  r90: number;
  /** The 90 percent distance from the effect's own middle, and the scatter of all distances. */
  own: number;
  scatter: number;
  cx: number;
  cy: number;
  /** Main direction in degrees: 0 is right, 90 is up. And the narrowest angle that holds 80 percent. */
  angle: number;
  arc: number;
  /** 0: all around, 1: all in one direction. */
  focus: number;
  /** How the px spread over 36 directions around the effect's own middle. It tells one random burst from another. */
  fan: number[];
  /** Light of the clean plate in GRID x GRID cells of the region, and the cells the effect reaches (x0, y0, x1, y1). */
  behind?: Float32Array;
  cells: [number, number, number, number];
  bounds?: Rect;
  /** It touches the edge of the picture or region: its size is only a lower bound. */
  clipped: boolean;
  /** Connected groups of px. Overlapping particles are one group. */
  pieces: number;
  /** Root mean square of their areas, px. */
  pieceSize: number;
  /** The largest of them, at most 12. */
  parts: Blob[];
  /** For red, green and blue: how far its light sits from the middle of all light, x and y. */
  tint: number[];
  /** Share of the GRID x GRID cells of the region in which it changes more than a few px. */
  cover: number;
}

const LIN = Float64Array.from({ length: 256 }, (_, i) => toLinear(i));
export const EMPTY: Omit<Shot, "t"> = { lost: false, active: false, area: 0, core: 0, coreReach: 0, faint: false, level: 0, glow: 0, light: 0, dark: 0, colour: 0, lightArea: 0, darkArea: 0, vec: [0, 0, 0], r10: 0, r50: 0, r90: 0, own: 0, scatter: 0, cx: 0, cy: 0, angle: 0, arc: 360, focus: 0, fan: [], cells: [0, 0, 0, 0], clipped: false, pieces: 0, pieceSize: 0, parts: [], tint: [0, 0, 0, 0, 0, 0], cover: 0 };
const coded = (d: Uint8Array, p: number, c: number) => (d[p + 3] === 255 ? d[p + c] : Math.round((d[p + c] * d[p + 3]) / 255));
const change = (a: Uint8Array, b: Uint8Array, p: number) => Math.max(Math.abs(coded(a, p, 0) - coded(b, p, 0)), Math.abs(coded(a, p, 1) - coded(b, p, 1)), Math.abs(coded(a, p, 2) - coded(b, p, 2)));

/** Of a large area every fourth px is enough for shares and means. */
const thin = (area: number) => (area > 40_000 ? 3 : 0);
/** A picture as one number per px, to skip equal ones quickly. */
const words = (d: Uint8Array) => (d.byteOffset % 4 ? undefined : new Uint32Array(d.buffer, d.byteOffset, d.length >> 2));

/** Distances as a histogram with four steps per px, so a million px need no sorting. */
class Distances {
  private bins = new Uint32Array(64);
  private n = 0;
  private s = 0;
  private s2 = 0;
  add(r: number): void {
    const i = Math.floor(r * 4);
    if (i >= this.bins.length) {
      const more = new Uint32Array(Math.max(i + 1, this.bins.length * 2));
      more.set(this.bins);
      this.bins = more;
    }
    this.bins[i]++;
    this.n++;
    this.s += r;
    this.s2 += r * r;
  }
  at(q: number): number {
    let left = q * this.n;
    for (let i = 0; i < this.bins.length; i++) {
      if (this.bins[i] >= left && this.bins[i]) return (i + left / this.bins[i]) / 4;
      left -= this.bins[i];
    }
    return 0;
  }
  get scatter(): number {
    return this.n ? Math.sqrt(Math.max(0, this.s2 / this.n - (this.s / this.n) ** 2)) : 0;
  }
}

/** The narrowest angle that holds `share` of the counts of a round histogram, in bins. */
function narrowest(h: Uint32Array, share: number): number {
  const need = h.reduce((a, b) => a + b, 0) * share;
  let best = h.length;
  let sum = 0;
  for (let a = 0, b = 0; a < h.length; a++) {
    while (sum < need && b < a + h.length) sum += h[b++ % h.length];
    if (sum >= need) best = Math.min(best, b - a);
    sum -= h[a];
  }
  return best;
}

const GRID = 24;
/** The cell of each px along one side of the region. */
const cellsOf = (size: number) => Uint8Array.from({ length: size }, (_, v) => Math.floor((v / size) * GRID));

/** One plate often serves many frames. */
const backdrops = new WeakMap<Raster, { box: string; cells: Float32Array }>();

function backdrop(plate: Raster, box: Rect): Float32Array {
  const id = `${box.x} ${box.y} ${box.width} ${box.height}`;
  const known = backdrops.get(plate);
  if (known?.box === id) return known.cells;
  const [sum, n] = [new Float32Array(GRID * GRID), new Uint32Array(GRID * GRID)];
  const [cx, cy] = [cellsOf(box.width), cellsOf(box.height)];
  const skip = thin(box.width * box.height);
  for (let y = 0; y < box.height; y++) {
    for (let x = 0, p = ((y + box.y) * plate.width + box.x) * 4; x < box.width; x++, p += 4) {
      if ((x + 2 * y) & skip) continue;
      const c = cy[y] * GRID + cx[x];
      sum[c] += 0.2126 * LIN[coded(plate.data, p, 0)] + 0.7152 * LIN[coded(plate.data, p, 1)] + 0.0722 * LIN[coded(plate.data, p, 2)];
      n[c]++;
    }
  }
  const cells = sum.map((v, i) => (n[i] ? v / n[i] : 0));
  backdrops.set(plate, { box: id, cells });
  return cells;
}

/** Connected groups of set px (sides and corners), largest first, joined from the stretches of each row. */
export function groupsOf(m: Mask, box: Rect): Blob[] {
  const { width: w, bits } = m;
  const [y0, x1, y1] = [box.y, box.x + box.width, box.y + box.height];
  const [from, to, up]: [number[], number[], number[]] = [[], [], []];
  const root = (i: number) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  const rows = [0];
  for (let y = y0; y < y1; y++) {
    let above = y > y0 ? rows[rows.length - 2] : 0;
    const end = rows[rows.length - 1];
    for (let x = box.x, i = y * w + x; x < x1; x++, i++) {
      if (!bits[i]) continue;
      const a = x;
      while (x + 1 < x1 && bits[i + 1]) x++, i++;
      const n = from.length;
      from.push(a);
      to.push(x);
      up.push(n);
      while (above < end && to[above] < a - 1) above++;
      for (let j = above; j < end && from[j] <= x + 1; j++) up[root(n)] = root(j);
    }
    rows.push(from.length);
  }
  const out = new Map<number, Blob & { right: number }>();
  for (let r = 0; r + 1 < rows.length; r++) for (let j = rows[r]; j < rows[r + 1]; j++) {
    const g = out.get(root(j));
    if (!g) out.set(root(j), { x: from[j], y: y0 + r, width: 0, height: 1, area: to[j] - from[j] + 1, right: to[j] });
    else {
      g.x = Math.min(g.x, from[j]);
      g.right = Math.max(g.right, to[j]);
      g.height = y0 + r - g.y + 1;
      g.area += to[j] - from[j] + 1;
    }
  }
  return [...out.values()].map(({ right, ...g }) => ({ ...g, width: right - g.x + 1 })).sort((a, b) => b.area - a.area);
}

/** Does the background differ where either side shows the effect? An effect in front of something white is hardly seen. */
export function otherBackdrop(a: Shot, b: Shot): boolean {
  if (!a.behind || !b.behind) return false;
  const [x0, y0, x1, y1] = [Math.min(a.cells[0], b.cells[0]), Math.min(a.cells[1], b.cells[1]), Math.max(a.cells[2], b.cells[2]), Math.max(a.cells[3], b.cells[3])];
  let n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (Math.abs(a.behind[y * GRID + x] - b.behind[y * GRID + x]) > 0.02 + 0.1 * Math.min(a.behind[y * GRID + x], b.behind[y * GRID + x])) n++;
  return n >= Math.max(1, 0.03 * (x1 - x0 + 1) * (y1 - y0 + 1));
}

/** Written anew for every frame: a large array per frame costs more than the sums. */
let power = new Float32Array(0);

/** `leave`: px that do not count (1), because something else stands there. */
export function measureFrame(r: Raster, plate: Raster | undefined, o: { region: Rect; level: number; emitter?: { x: number; y: number }; scale?: number; leave?: Uint8Array }): { shot: Omit<Shot, "t">; mask: Mask } {
  const { width: w, height: h, data: d } = r;
  const k = o.scale ?? 1;
  const bits = new Uint8Array(w * h);
  if (power.length < w * h) power = new Float32Array(w * h);
  const s: Omit<Shot, "t"> = { ...EMPTY, vec: [0, 0, 0] };
  const [x0, y0, x1, y1] = [o.region.x, o.region.y, o.region.x + o.region.width, o.region.y + o.region.height];
  const [column, row, full] = [cellsOf(o.region.width), cellsOf(o.region.height), new Uint32Array(GRID * GRID)];
  let [bx0, by0, bx1, by1, edge, sx, sy, most, sumLevel, sumGlow] = [w, h, -1, -1, 0, 0, 0, 0, 0, 0];
  let [vr, vg, vb] = [0, 0, 0];
  // Plain numbers here: a sum kept in the object is much slower.
  let [light, dark, colour, lit, unlit, area] = [0, 0, 0, 0, 0, 0];
  // Weight, x and y of the light of each channel.
  const at = new Float64Array(9);
  const q = plate?.data;
  const [dw, qw] = [words(d), q && words(q)];
  for (let y = y0; y < y1; y++) {
    for (let x = x0, i = y * w + x0, p = i * 4; x < x1; x++, i++, p += 4) {
      let v: number;
      let cr: number;
      let cg: number;
      let cb: number;
      if (q) {
        // The strength for the core is the change as stored: most engines blend stored values, so a weaker
        // copy of a soft effect keeps its shape there, and not in linear light.
        if (dw && qw && dw[i] === qw[i]) continue;
        v = change(d, q, p);
        if (v < o.level || (o.leave && o.leave[i])) continue;
        cr = LIN[coded(d, p, 0)] - LIN[coded(q, p, 0)];
        cg = LIN[coded(d, p, 1)] - LIN[coded(q, p, 1)];
        cb = LIN[coded(d, p, 2)] - LIN[coded(q, p, 2)];
        const y709 = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
        if (y709 >= 0) {
          light += y709;
          lit++;
        } else {
          dark -= y709;
          unlit++;
        }
        colour += Math.max(cr, cg, cb) - Math.min(cr, cg, cb);
        sumLevel += Math.max(Math.abs(cr), Math.abs(cg), Math.abs(cb));
      } else {
        if (d[p + 3] < o.level) continue;
        const a = d[p + 3] / 255;
        cr = LIN[d[p]];
        cg = LIN[d[p + 1]];
        cb = LIN[d[p + 2]];
        const top = Math.max(cr, cg, cb);
        light += a * (0.2126 * cr + 0.7152 * cg + 0.0722 * cb);
        colour += a * (top - Math.min(cr, cg, cb));
        sumLevel += a;
        sumGlow += a * top;
        // Black smoke has no light of its own, but it still has a shape.
        v = a * (0.05 + top);
        cr *= a;
        cg *= a;
        cb *= a;
      }
      vr += cr;
      vg += cg;
      vb += cb;
      const ar = Math.abs(cr);
      const ag = Math.abs(cg);
      const ab = Math.abs(cb);
      at[0] += ar, at[1] += ar * x, at[2] += ar * y;
      at[3] += ag, at[4] += ag * x, at[5] += ag * y;
      at[6] += ab, at[7] += ab * x, at[8] += ab * y;
      bits[i] = 1;
      power[i] = v;
      full[row[y - y0] * GRID + column[x - x0]]++;
      if (v > most) most = v;
      area++;
      sx += x + 0.5;
      sy += y + 0.5;
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      if (y > by1) by1 = y;
      if (x === x0 || y === y0 || x === x1 - 1 || y === y1 - 1) edge++;
    }
  }
  Object.assign(s, { light, dark, colour, lightArea: lit, darkArea: unlit, area });
  s.vec = [vr, vg, vb];
  const mask = { width: w, height: h, bits };
  if (!s.area) return { shot: s, mask };
  const [all, most1] = [at[0] + at[3] + at[6] || 1, Math.max(at[0], at[3], at[6]) || 1];
  const middle = [(at[1] + at[4] + at[7]) / all, (at[2] + at[5] + at[8]) / all];
  // A channel with little light has no place worth naming, so it counts by its share.
  s.tint = [1, 2, 4, 5, 7, 8].map((j) => ((at[j] - at[j - ((j - 1) % 3) - 1] * middle[(j - 1) % 3]) / most1) * k);
  s.cover = full.filter((n) => n > (0.05 * o.region.width * o.region.height) / GRID ** 2).length / GRID ** 2;
  s.level = sumLevel / s.area;
  s.glow = plate ? 0 : sumGlow / sumLevel;
  s.cx = sx / s.area;
  s.cy = sy / s.area;
  s.bounds = { x: bx0 * k, y: by0 * k, width: (bx1 - bx0 + 1) * k, height: (by1 - by0 + 1) * k };
  s.clipped = edge > 0;
  const from = o.emitter ?? { x: s.cx, y: s.cy };
  const [far, own, core] = [new Distances(), new Distances(), new Distances()];
  const turn = new Uint32Array(360);
  const fan = new Array<number>(36).fill(0);
  let [ux, uy] = [0, 0];
  const ladder = new Uint32Array(1024);
  for (let y = by0; y <= by1; y++) for (let x = bx0, i = y * w + x; x <= bx1; x++, i++) if (bits[i]) ladder[Math.min(1023, Math.floor((power[i] / most) * 1024))]++;
  let strong = 1023;
  // The strongest 2 percent give the peak: one hot px must not decide.
  for (let n = ladder[1023]; n < s.area * 0.02 && strong > 0; ) n += ladder[--strong];
  const half = (((strong + 0.5) / 1024) * most) / 2;
  s.faint = (plate ? half : (255 * half) / (0.05 + s.glow)) < 1.35 * o.level;
  const skip = thin(s.area);
  let counted = 0;
  for (let y = by0; y <= by1; y++) {
    const ey = s.cy - y - 0.5;
    const dy = from.y - y - 0.5;
    for (let x = bx0, i = y * w + x; x <= bx1; x++, i++) {
      if (!bits[i]) continue;
      const strongPx = power[i] >= half;
      if (strongPx) s.core++;
      if ((x + 2 * y) & skip) continue;
      const ex = x + 0.5 - s.cx;
      const dx = x + 0.5 - from.x;
      const dist = Math.sqrt(dx * dx + dy * dy);
      far.add(dist);
      own.add(o.emitter ? Math.sqrt(ex * ex + ey * ey) : dist);
      if (strongPx) core.add(dist);
      if (dist >= 2) {
        ux += dx / dist;
        uy += dy / dist;
      }
      const around = Math.atan2(ey, ex);
      fan[Math.floor((around / (2 * Math.PI) + 1) * 36) % 36]++;
      counted++;
      if (dist >= 2) turn[((Math.floor(((o.emitter ? Math.atan2(dy, dx) : around) * 180) / Math.PI) % 360) + 360) % 360]++;
    }
  }
  [s.r10, s.r50, s.r90, s.own, s.coreReach, s.scatter] = [far.at(0.1) * k, far.at(0.5) * k, far.at(0.9) * k, own.at(0.9) * k, core.at(0.9) * k, far.scatter * k];
  s.angle = (Math.atan2(uy, ux) * 180) / Math.PI;
  s.arc = narrowest(turn, 0.8);
  s.focus = Math.hypot(ux, uy) / counted;
  s.fan = fan.map((n) => n / counted);
  if (plate) s.behind = backdrop(plate, o.region);
  const cell = (v: number, from: number, size: number) => Math.min(GRID - 1, Math.floor(((v - from) / size) * GRID));
  s.cells = [cell(bx0, x0, o.region.width), cell(by0, y0, o.region.height), cell(bx1, x0, o.region.width), cell(by1, y0, o.region.height)];
  const groups = groupsOf(mask, { x: bx0, y: by0, width: bx1 - bx0 + 1, height: by1 - by0 + 1 });
  s.pieces = groups.length;
  s.pieceSize = Math.sqrt(groups.reduce((n, g) => n + (g.area * k * k) ** 2, 0) / groups.length);
  s.parts = groups.slice(0, 12).map((g) => ({ x: g.x * k, y: g.y * k, width: g.width * k, height: g.height * k, area: g.area * k * k }));
  s.cx *= k;
  s.cy *= k;
  for (const f of ["area", "core", "lightArea", "darkArea"] as const) s[f] *= k * k;
  return { shot: s, mask };
}

/** The level from which a change is more than noise, read from a frame that should show no effect. */
export function noiseLevel(raster: Raster, plate: Raster, box: Rect): number {
  const seen = new Uint32Array(256);
  for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) seen[change(raster.data, plate.data, (y * raster.width + x) * 4)]++;
  const share = (part: number) => {
    let left = part * box.width * box.height;
    let i = 0;
    while (i < 255 && left > seen[i]) left -= seen[i++];
    return i;
  };
  return Math.max(3.1 * share(0.9) + (share(0.9) ? 2 : 0), Math.min(30, 1.5 * share(0.999)));
}

// ---- Shapes --------------------------------------------------------------------------------------

export const hollow = (s: Shot) => s.r10 >= 0.5 * s.r90;
/** Single sparks at one distance are no ring. */
export const isRing = (list: readonly Shot[]) => list.filter((s) => hollow(s) && s.pieces <= 3 && s.focus < 0.5).length > list.length / 2;
/** Most of it goes one way. A few sparks all around leave a gap somewhere as well, so the gap alone says nothing. */
export const isDirected = (list: readonly Shot[]) => (median(list.map((s) => s.focus)) ?? 0) >= 0.5;
export const thickness = (s: Shot) => (s.r90 - s.r10) / 0.8;
