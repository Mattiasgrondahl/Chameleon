// Different views of one thing in a video that goes around it: which frames show something new, and what can be
// measured in each. Which side a view shows is not said, because pixels do not tell the front from the back.
import type { Rect } from "../types.js";
import { blobs, extentOf } from "../scene/common.js";
import type { Picture } from "./open.js";
import { hex } from "./timeline.js";

const GRID = 20;
interface Look {
  t: number;
  /** Shares of the picture. */
  box: Rect;
  /** How much of each cell of the box the subject fills, and its colour there. */
  fill: Float32Array;
  color: Float32Array;
  ratio: number;
  colours: { color: string; share: number }[];
  cut: boolean;
  fillShare: number;
}
export interface View {
  id: string;
  t: number;
  /** px of the video. */
  box: Rect;
  widthToHeight: number;
  /** Share of its box that it fills. */
  filled: number;
  colours: { color: string; share: number }[];
  /** Difference to the nearest other view, 0 to 1. */
  apart: number;
  /** It touches the edge of the picture: part of it can be missing. */
  cut: boolean;
}
export interface ViewsAnswer {
  verdict: "found" | "unknown";
  views: View[];
  looked: number;
  /** Frames that show nothing the chosen ones do not show. */
  repeated: number;
  /** Largest and smallest width for the same height. A thing seen from several sides changes it, a flat card too. */
  widthToHeight?: { least: number; most: number };
  notes: string[];
}

function backdrop(p: Picture): { rgb: [number, number, number]; even: number } {
  const list: number[] = [];
  const m = Math.max(1, Math.round(0.02 * p.width));
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) if (x < m || y < m || x >= p.width - m || y >= p.height - m) list.push((y * p.width + x) * 4);
  const mid = (c: number) => list.map((i) => p.data[i + c]).sort((a, b) => a - b)[list.length >> 1];
  const rgb: [number, number, number] = [mid(0), mid(1), mid(2)];
  return { rgb, even: list.filter((i) => Math.max(Math.abs(p.data[i] - rgb[0]), Math.abs(p.data[i + 1] - rgb[1]), Math.abs(p.data[i + 2] - rgb[2])) < 26).length / list.length };
}

function lookAt(p: Picture): Look | undefined {
  const { rgb, even } = backdrop(p);
  if (even < 0.7) return undefined;
  const bits = new Uint8Array(p.width * p.height);
  for (let i = 0; i < bits.length; i++) bits[i] = Math.max(Math.abs(p.data[i * 4] - rgb[0]), Math.abs(p.data[i * 4 + 1] - rgb[1]), Math.abs(p.data[i * 4 + 2] - rgb[2])) > 26 ? 1 : 0;
  const mask = { width: p.width, height: p.height, bits };
  const found = blobs(mask, 0.004 * bits.length);
  if (!found.length || !extentOf(mask)) return undefined;
  // A white card on a white page is only its thin outline. What is printed on it can have more px, but lies inside. A line round most of the picture is a frame.
  const main = found.reduce((a, b) => (b.x <= a.x && b.y <= a.y && b.x + b.width >= a.x + a.width && b.y + b.height >= a.y + a.height && b.width * b.height < 0.6 * bits.length ? b : a));
  const [fill, color, n] = [new Float32Array(GRID * GRID), new Float32Array(GRID * GRID * 3), new Float32Array(GRID * GRID)];
  const bins = new Map<number, { n: number; c: [number, number, number] }>();
  let area = 0;
  for (let y = main.y; y < main.y + main.height; y++) for (let x = main.x; x < main.x + main.width; x++) {
    const k = Math.floor(((y - main.y) * GRID) / main.height) * GRID + Math.floor(((x - main.x) * GRID) / main.width);
    n[k]++;
    const i = y * p.width + x;
    if (!bits[i]) continue;
    area++;
    fill[k]++;
    const key = ((p.data[i * 4] >> 6) << 4) | ((p.data[i * 4 + 1] >> 6) << 2) | (p.data[i * 4 + 2] >> 6);
    const b = bins.get(key) ?? { n: 0, c: [0, 0, 0] };
    b.n++;
    for (let c = 0; c < 3; c++) { color[k * 3 + c] += p.data[i * 4 + c]; b.c[c] += p.data[i * 4 + c]; }
    bins.set(key, b);
  }
  for (let k = 0; k < fill.length; k++) { for (let c = 0; c < 3; c++) color[k * 3 + c] = fill[k] ? color[k * 3 + c] / fill[k] : 0; fill[k] = n[k] ? fill[k] / n[k] : 0; }
  return {
    t: p.t, fill, color, ratio: main.width / main.height, fillShare: area / (main.width * main.height),
    box: { x: main.x / p.width, y: main.y / p.height, width: main.width / p.width, height: main.height / p.height },
    colours: [...bins.values()].sort((a, b) => b.n - a.n).slice(0, 4).filter((b) => b.n > 0.04 * area).map((b) => ({ color: hex(b.c.map((v) => v / b.n)), share: Math.round((b.n / area) * 100) / 100 })),
    cut: main.x === 0 || main.y === 0 || main.x + main.width === p.width || main.y + main.height === p.height,
  };
}

/** 0: the same. Outline, proportions and colours count. The size in the picture does not. */
function apart(a: Look, b: Look): number {
  let [shape, tone, both] = [0, 0, 0];
  for (let k = 0; k < a.fill.length; k++) {
    shape += Math.abs(a.fill[k] - b.fill[k]);
    const w = Math.min(a.fill[k], b.fill[k]);
    if (w < 0.2) continue;
    both += w;
    tone += (w * (Math.abs(a.color[k * 3] - b.color[k * 3]) + Math.abs(a.color[k * 3 + 1] - b.color[k * 3 + 1]) + Math.abs(a.color[k * 3 + 2] - b.color[k * 3 + 2]))) / 765;
  }
  return Math.min(1, shape / a.fill.length + (both ? (1.2 * tone) / both : 0) + 0.4 * Math.abs(Math.log(a.ratio / b.ratio)));
}

/** Below this two frames show the same view, as far as the pixels say. */
const SAME = 0.05;

export class ViewFinder {
  private readonly looks: Look[] = [];
  private looked = 0;
  feed(p: Picture): void {
    this.looked++;
    const l = lookAt(p);
    if (l) this.looks.push(l);
  }

  answer(most: number, video: { width: number; height: number }): ViewsAnswer {
    const notes: string[] = [];
    const all = this.looks;
    if (all.length < Math.max(1, 0.3 * this.looked)) return { verdict: "unknown", views: [], looked: this.looked, repeated: 0, notes: ["The thing does not stand on an even background, so its outline cannot be taken. Record it in front of one plain colour."] };
    // Whole views first: one that is cut off at the edge is taken only when it shows something new.
    const whole = all.filter((l) => !l.cut);
    const pool = whole.length >= 0.3 * all.length ? whole : all;
    if (pool !== whole) notes.push("In most frames the thing touches the edge of the picture, so proportions can be wrong.");
    const chosen = [pool[0]];
    const near = pool.map((l) => apart(l, pool[0]));
    while (chosen.length < most) {
      let k = 0;
      for (let i = 1; i < pool.length; i++) if (near[i] > near[k]) k = i;
      if (near[k] < SAME) break;
      chosen.push(pool[k]);
      pool.forEach((l, i) => (near[i] = Math.min(near[i], apart(l, pool[k]))));
    }
    chosen.sort((a, b) => a.t - b.t);
    const ratios = pool.map((l) => l.ratio).sort((a, b) => a - b);
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const size = (l: Look) => l.box.width * l.box.height;
    // From one look to the next a thing can turn or come closer, but not become three times as large.
    if (all.some((l, i) => i > 0 && Math.max(size(l), size(all[i - 1])) > 3 * Math.min(size(l), size(all[i - 1])))) notes.push("Its outline changes at once by a lot, so it is not certain that it is the same whole thing in every view.");
    notes.push("Which side a view shows is for you to judge. Lengths in depth, and sides that never face the camera, are not in the video.");
    return {
      verdict: "found",
      looked: this.looked,
      repeated: pool.length - chosen.length,
      widthToHeight: { least: r2(ratios[0]), most: r2(ratios[ratios.length - 1]) },
      views: chosen.map((l, i) => ({
        id: `v${i + 1}`, t: l.t, widthToHeight: r2(l.ratio), filled: r2(l.fillShare), colours: l.colours, cut: l.cut,
        box: { x: Math.round(l.box.x * video.width), y: Math.round(l.box.y * video.height), width: Math.round(l.box.width * video.width), height: Math.round(l.box.height * video.height) },
        apart: r2(chosen.length > 1 ? Math.min(...chosen.filter((o) => o !== l).map((o) => apart(o, l))) : 0),
      })),
      notes,
    };
  }
}
