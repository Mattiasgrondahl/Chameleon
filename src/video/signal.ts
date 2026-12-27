// What two small pictures say about each other. Everything here is counted from pixels; nothing is named.
import type { Rect } from "../types.js";
import type { Picture } from "./open.js";

/** Width at which a whole video is looked through. */
export const SMALL = 160;
/** A channel has to change by this much (of 255) to count. Two codecs can be 11 apart on the same colour. */
export const PIXEL = 24;

export interface Difference {
  /** Mean change of all channels, 0 to 1. */
  mean: number;
  /** Share of the px that changed. */
  share: number;
  /** Where they are, in shares of the picture. */
  box?: Rect;
}

export function difference(a: Picture, b: Picture, pixel = PIXEL): Difference {
  const [p, q, w, h] = [a.data, b.data, a.width, a.height];
  if (b.width !== w || b.height !== h) throw new Error("pictures of two sizes");
  let [sum, n, x0, y0, x1, y1] = [0, 0, w, h, -1, -1];
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const r = Math.abs(p[i] - q[i]);
      const g = Math.abs(p[i + 1] - q[i + 1]);
      const c = Math.abs(p[i + 2] - q[i + 2]);
      sum += r + g + c;
      if (r <= pixel && g <= pixel && c <= pixel) continue;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return { mean: sum / (w * h * 765), share: n / (w * h), ...(n ? { box: { x: x0 / w, y: y0 / h, width: (x1 - x0 + 1) / w, height: (y1 - y0 + 1) / h } } : {}) };
}

export interface Tone {
  /** Mean brightness as stored, 0 to 1 (Rec. 601 weights). */
  luma: number;
  /** Mean colour, 0 to 255. */
  rgb: [number, number, number];
  /** Scatter of the brightness, 0 to 1. Near 0: one plain colour. */
  spread: number;
}

export function toneOf(p: Picture): Tone {
  let [r, g, b, s, ss] = [0, 0, 0, 0, 0];
  const n = p.width * p.height;
  for (let i = 0; i < n * 4; i += 4) {
    const y = 0.299 * p.data[i] + 0.587 * p.data[i + 1] + 0.114 * p.data[i + 2];
    r += p.data[i];
    g += p.data[i + 1];
    b += p.data[i + 2];
    s += y;
    ss += y * y;
  }
  const mean = s / n;
  return { luma: mean / 255, rgb: [r / n, g / n, b / n], spread: Math.sqrt(Math.max(0, ss / n - mean * mean)) / 255 };
}

/**
 * How well `m` is a mix of `a` and `b`: the share of b (0 to 1) and what the mix leaves unexplained,
 * next to the distance between a and b. A dissolve or a fade leaves little, movement leaves much.
 */
export function mixOf(a: Picture, b: Picture, m: Picture): { share: number; rest: number } {
  let [ab, am] = [0, 0];
  const n = a.data.length;
  for (let i = 0; i < n; i++) {
    if (i % 4 === 3) continue;
    const d = b.data[i] - a.data[i];
    ab += d * d;
    am += d * (m.data[i] - a.data[i]);
  }
  if (!ab) return { share: 0, rest: 1 };
  const k = am / ab;
  let [off, all] = [0, 0];
  for (let i = 0; i < n; i++) {
    if (i % 4 === 3) continue;
    const d = b.data[i] - a.data[i];
    off += Math.abs(m.data[i] - a.data[i] - k * d);
    all += Math.abs(d);
  }
  return { share: k, rest: off / all };
}

export interface Gray {
  width: number;
  height: number;
  v: Float32Array;
}
export function grayOf(p: Picture): Gray {
  const v = new Float32Array(p.width * p.height);
  for (let i = 0; i < v.length; i++) v[i] = 0.299 * p.data[i * 4] + 0.587 * p.data[i * 4 + 1] + 0.114 * p.data[i * 4 + 2];
  return { width: p.width, height: p.height, v };
}

/** When the best shift leaves less than this, it is the same picture that moved. A pan leaves up to 0.4, a cut 0.67 and more. */
export const MOVED = 0.55;

/** Best shift of the whole picture, found on a quarter of the size and then to the px, and the share of the difference that it leaves. */
export function wholeShift(a: Gray, b: Gray): { dx: number; dy: number; left: number } {
  const [p, q] = [quarter(a), quarter(b)];
  /** Mean difference when `g` is shifted. */
  const off = (g: Gray, h: Gray, dx: number, dy: number) => {
    let [s, n] = [0, 0];
    for (let y = Math.max(0, dy); y < Math.min(g.height, g.height + dy); y += 2) for (let x = Math.max(0, dx); x < Math.min(g.width, g.width + dx); x += 2) { s += Math.abs(h.v[y * g.width + x] - g.v[(y - dy) * g.width + x - dx]); n++; }
    return s / n;
  };
  const best = (g: Gray, h: Gray, x0: number, y0: number, rx: number, ry: number) => {
    let r = { dx: 0, dy: 0, e: Infinity };
    for (let dy = y0 - ry; dy <= y0 + ry; dy++) for (let dx = x0 - rx; dx <= x0 + rx; dx++) { const e = off(g, h, dx, dy); if (e < r.e) r = { dx, dy, e }; }
    return r;
  };
  const rough = best(p, q, 0, 0, Math.floor(p.width * 0.35), Math.floor(p.height * 0.35));
  const fine = best(a, b, rough.dx * 4, rough.dy * 4, 3, 3);
  const none = off(a, b, 0, 0);
  return { dx: fine.dx, dy: fine.dy, left: none > 0 ? fine.e / none : 1 };
}

function quarter(g: Gray): Gray {
  const [width, height] = [g.width >> 2, g.height >> 2];
  const v = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let s = 0;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += g.v[(y * 4 + j) * g.width + x * 4 + i];
    v[y * width + x] = s / 16;
  }
  return { width, height, v };
}

export const toPx = (b: Rect, width: number, height: number): Rect => ({ x: Math.round(b.x * width), y: Math.round(b.y * height), width: Math.max(1, Math.round(b.width * width)), height: Math.max(1, Math.round(b.height * height)) });

export function join(a: Rect | undefined, b: Rect | undefined): Rect | undefined {
  if (!a || !b) return a ?? b;
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}
