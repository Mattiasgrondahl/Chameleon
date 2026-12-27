// Pictures that back up what was measured in a video: sheets with times, two clips over each other, and paths.
import sharp from "sharp";
import { blobs, svgPicture, svgText } from "../scene/common.js";
import type { Rect } from "../types.js";
import type { Picture, VideoSource } from "./open.js";
import { PIXEL } from "./signal.js";

export const pngOf = (p: Picture): Promise<Buffer> => sharp(Buffer.from(p.data.buffer, p.data.byteOffset, p.data.byteLength), { raw: { width: p.width, height: p.height, channels: 4 } }).removeAlpha().png().toBuffer();
const fit = (p: Picture, w: number, h: number) => sharp(Buffer.from(p.data.buffer, p.data.byteOffset, p.data.byteLength), { raw: { width: p.width, height: p.height, channels: 4 } }).resize(w, h, { fit: "contain", background: "#d7dbe2" }).png().toBuffer();

export interface Tile {
  label: string;
  picture: Picture;
  /** In px of the picture. */
  marks?: { box: Rect; label?: string }[];
}
/** Frames in reading order, each with a line of text above it. At most `cols` in a row. */
export async function sheet(tiles: readonly Tile[], cols = Math.min(4, Math.ceil(Math.sqrt(tiles.length))), side = 320): Promise<Buffer> {
  const ratio = Math.max(...tiles.map((t) => t.picture.height / t.picture.width));
  const [w, h, bar] = [side, Math.max(24, Math.min(side * 2, Math.round(side * ratio))), 24];
  const rows = Math.ceil(tiles.length / cols);
  const [W, H] = [cols * (w + 8) - 8, rows * (h + bar + 8) - 8];
  let svg = "";
  let over = "";
  const layers: { input: Buffer; left: number; top: number }[] = [];
  for (const [i, t] of tiles.entries()) {
    const [x, y] = [(i % cols) * (w + 8), Math.floor(i / cols) * (h + bar + 8)];
    svg += `<rect x="${x}" y="${y}" width="${w}" height="${bar}" fill="#111827"/>${svgText(x + 7, y + 17, t.label, { color: "#fff" })}`;
    layers.push({ input: await fit(t.picture, w, h), left: x, top: y + bar });
    const s = Math.min(w / t.picture.width, h / t.picture.height);
    const [ox, oy] = [x + (w - t.picture.width * s) / 2, y + bar + (h - t.picture.height * s) / 2];
    for (const m of t.marks ?? []) over += `<rect x="${ox + m.box.x * s}" y="${oy + m.box.y * s}" width="${Math.max(2, m.box.width * s)}" height="${Math.max(2, m.box.height * s)}" fill="none" stroke="#ff7a00" stroke-width="2"/>${m.label ? svgText(ox + m.box.x * s + 2, oy + Math.max(12, m.box.y * s - 4), m.label, { color: "#ff7a00", bold: true }) : ""}`;
  }
  if (over) layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${over}</svg>`), left: 0, top: 0 });
  return sharp(await svgPicture(W, H, svg)).composite(layers).png().toBuffer();
}

/** `b` in the size of `a`, so that the two can be laid over each other. */
export async function sameSize(a: Picture, b: Picture): Promise<Picture> {
  if (a.width === b.width && a.height === b.height) return b;
  const data = await sharp(Buffer.from(b.data.buffer, b.data.byteOffset, b.data.byteLength), { raw: { width: b.width, height: b.height, channels: 4 } }).resize(a.width, a.height, { fit: "fill" }).raw().toBuffer();
  return { t: b.t, width: a.width, height: a.height, data: new Uint8Array(data) };
}

/**
 * Whether two clips show the same change. Each list holds the picture before it and pictures after it, all of one size.
 * Only the px that changed in either clip count: something elsewhere that rests in another place says nothing about it.
 */
export function sameChange(a: readonly Picture[], b: readonly Picture[]): boolean {
  const off = (p: Picture, q: Picture, i: number) => Math.abs(p.data[i] - q.data[i]) > PIXEL || Math.abs(p.data[i + 1] - q.data[i + 1]) > PIXEL || Math.abs(p.data[i + 2] - q.data[i + 2]) > PIXEL;
  let [changed, apart] = [0, 0];
  for (let k = 1; k < a.length; k++) for (let i = 0; i < a[0].data.length; i += 4) {
    if (!off(a[0], a[k], i) && !off(b[0], b[k], i)) continue;
    changed++;
    if (off(a[k], b[k], i)) apart++;
  }
  return changed > 0 && apart <= 0.25 * changed;
}

// ---- Two clips, frame by frame ----------------------------------------------------------------------

/** Frames of a clip, small, as red, green and blue. */
export interface Reel {
  width: number;
  height: number;
  t: number[];
  px: Uint8Array[];
  /** Usual distance between two frames, ms. */
  gap: number;
}
const REEL_WIDTH = 240;
/** Above this every second frame is dropped, so that a long clip does not fill the memory. */
const REEL_FRAMES = 600;

/** A part of the picture, as shares of its width and height, and the size in which it is looked at. */
export interface Grid {
  part: Rect;
  width: number;
  height: number;
}
const WHOLE: Rect = { x: 0, y: 0, width: 1, height: 1 };

/**
 * Frames on one grid. Two files of one recording can be 600x336 and 800x450, and the browser gives whole px
 * only. It also makes some files small in a rough way. Then every edge would differ, so both are put on the grid here.
 */
async function* onGrid(src: VideoSource, from: number, to: number, most: number, g: Grid): AsyncGenerator<{ t: number; px: Uint8Array }> {
  const [x0, y0, x1, y1] = [g.part.x * src.width, g.part.y * src.height, (g.part.x + g.part.width) * src.width, (g.part.y + g.part.height) * src.height];
  const crop = { x: Math.floor(x0 + 0.001), y: Math.floor(y0 + 0.001), width: 0, height: 0 };
  crop.width = Math.min(src.width, Math.ceil(x1 - 0.001)) - crop.x;
  crop.height = Math.min(src.height, Math.ceil(y1 - 0.001)) - crop.y;
  const all = crop.width === src.width && crop.height === src.height;
  // Twice as fine a picture is asked for. The last step, which decides how an edge or a letter looks, is the same for both.
  for await (const p of src.every(from, to, most, { width: Math.min(crop.width, 2 * g.width), ...(all ? {} : { crop }) })) {
    const exact = p.width === g.width && p.height === g.height && Math.abs(crop.width - x1 + x0) < 0.01 && Math.abs(crop.height - y1 + y0) < 0.01;
    const px = exact ? new Uint8Array(g.width * g.height * 3) : resized(p, { x: (x0 - crop.x) / crop.width, y: (y0 - crop.y) / crop.height, width: (x1 - x0) / crop.width, height: (y1 - y0) / crop.height }, g.width, g.height);
    if (exact) for (let i = 0, k = 0; k < px.length; i += 4, k += 3) { px[k] = p.data[i]; px[k + 1] = p.data[i + 1]; px[k + 2] = p.data[i + 2]; }
    yield { t: p.t, px: softened(px, g.width, g.height) };
  }
}
/** The mean over the area of each px of the grid. */
function resized(p: Picture, part: Rect, w: number, h: number): Uint8Array {
  const share = (n: number, from: number, long: number, m: number) => Array.from({ length: m }, (_, i) => {
    let [a, b] = [(from + (long * i) / m) * n, (from + (long * (i + 1)) / m) * n];
    // Finer than the picture itself: a mix of the two neighbours.
    if (b - a < 1) [a, b] = [(a + b) / 2 - 0.5, (a + b) / 2 + 0.5];
    const list: [number, number][] = [];
    for (let k = Math.floor(a); k < b - 1e-9; k++) list.push([Math.min(n - 1, Math.max(0, k)), (Math.min(b, k + 1) - Math.max(a, k)) / (b - a)]);
    return list;
  });
  const [across, down] = [share(p.width, part.x, part.width, w), share(p.height, part.y, part.height, h)];
  const mid = new Float32Array(w * p.height * 3);
  for (let y = 0, o = 0; y < p.height; y++) for (let x = 0; x < w; x++, o += 3) for (const [k, v] of across[x]) { const i = (y * p.width + k) * 4; mid[o] += v * p.data[i]; mid[o + 1] += v * p.data[i + 1]; mid[o + 2] += v * p.data[i + 2]; }
  const out = new Uint8Array(w * h * 3);
  const line = 3 * w;
  for (let y = 0; y < h; y++) for (let x = 0; x < line; x++) { let s = 0.5; for (const [k, v] of down[y]) s += v * mid[k * line + x]; out[y * line + x] = s; }
  return out;
}

export async function reelOf(src: VideoSource, span: { from: number; to: number }, most: number, size?: { width: number; height: number }): Promise<Reel> {
  const width = size?.width ?? Math.min(REEL_WIDTH, src.width);
  const height = size?.height ?? Math.max(1, Math.round((src.height * width) / src.width));
  const out: Reel = { width, height, t: [], px: [], gap: 0 };
  let [every, n] = [1, 0];
  let last: { t: number; px: Uint8Array } | undefined;
  for await (const p of onGrid(src, span.from, span.to, most, { part: WHOLE, width, height })) {
    last = p;
    if (n++ % every) continue;
    out.t.push(p.t);
    out.px.push(p.px);
    if (out.t.length >= REEL_FRAMES) { every *= 2; out.t = out.t.filter((_, i) => i % 2 === 0); out.px = out.px.filter((_, i) => i % 2 === 0); }
  }
  // The last frame is how the clip ends. It stays also when it is one of those that are left out.
  if (last && out.t[out.t.length - 1] !== last.t) { out.t.push(last.t); out.px.push(last.px); }
  out.gap = usualGap(out.t);
  return out;
}
const usualGap = (t: readonly number[]) => t.slice(1).map((x, i) => x - t[i]).sort((x, y) => x - y)[(t.length - 1) >> 1] ?? 0;

/** The mean of 3x3 px. Browsers make some files small in a rough way and others smoothly, and thin letters then look different. */
function softened(p: Uint8Array, w: number, h: number): Uint8Array {
  const rows = new Uint16Array(p.length);
  const out = new Uint8Array(p.length);
  const line = 3 * w;
  for (let y = 0; y < h; y++) for (let x = 0, k = y * line; x < line; x++, k++) rows[k] = p[x < 3 ? k : k - 3] + p[k] + p[x >= line - 3 ? k : k + 3];
  for (let y = 0; y < h; y++) for (let x = 0, k = y * line; x < line; x++, k++) out[k] = (rows[y ? k - line : k] + rows[k] + rows[y < h - 1 ? k + line : k] + 4) / 9;
  return out;
}
/** The same colour coded twice is up to this far apart. Grain comes on top of it: see levelOf. */
const OTHER_COLOUR = 14;
/** What this share of the change around a moment, and of the strength of a colour, adds to it. Files that do not say how their colours are coded are read in two ways, which are up to an eighth apart. */
const LESS_EXACT = 0.12;
const strong = (p: Uint8Array, k: number) => Math.max(p[k], p[k + 1], p[k + 2]) - Math.min(p[k], p[k + 1], p[k + 2]);
const THIN = 0.3;
/** A spot smaller than this share of what is swept around it can come from where the frames fall. */
const STEP = 0.2;
/** How far a thing is looked for from one frame to the next, px of the grid. */
const FARTHEST = 48;
const apartBy = (a: Uint8Array, b: Uint8Array, k: number) => Math.max(Math.abs(a[k] - b[k]), Math.abs(a[k + 1] - b[k + 1]), Math.abs(a[k + 2] - b[k + 2]));

/** How far apart two colours have to be to be two. A clean recording shows a dark card on a dark page, a grainy one does not. */
export function levelOf(reels: readonly Reel[]): number {
  const grain = reels.map((r) => {
    const by = r.px.slice(1).map((p, i) => { const d: number[] = []; for (let k = 0; k < p.length; k += 3 * 29) d.push(apartBy(r.px[i], p, k)); return d.sort((x, y) => x - y)[Math.floor(0.8 * d.length)]; }).sort((x, y) => x - y);
    return by[by.length >> 2] ?? 0;
  });
  return Math.min(60, OTHER_COLOUR + 3 * Math.max(...grain));
}

export interface Course {
  startMs: number;
  endMs: number;
  /** How much later or earlier the two would be with twice the threshold, ms: a slow start or end has no clear moment. */
  errorMs: number;
}
/** When each of the two leaves how it was at first, and when it becomes what it is in the end. Undefined when nothing changes. */
export function coursesOf(reels: readonly Reel[], level: number): (Course | undefined)[] {
  // The mean over all px that ever change is much finer than a single px: a slow start or end is still seen.
  const both = reels.map((r) => changing(r, level));
  const where = [...both[0].keys()].filter((i) => both.some((l) => l[i])).map((i) => i * 3);
  if (!where.length) return reels.map(() => undefined);
  const unlike = (a: Uint8Array, b: Uint8Array) => where.reduce((s, k) => s + apartBy(a, b, k), 0) / where.length;
  const far = reels.map((r) => {
    const [first, last] = [0, r.px.length - 1].map((i) => r.px.map((p) => unlike(p, r.px[i])));
    const most = Math.max(1e-6, ...first, ...last);
    // As shares of the largest change, so that a smaller change is not over sooner.
    return { first: first.map((v) => v / most), last: last.map((v) => v / most), least: Math.min(0.1, Math.max(0.015, 0.6 / most)) };
  });
  // One measure for both, or the same slow end would be over sooner in the one with more grain.
  // Grain and coding are there also while nothing changes: the frames beside the first and the last show how much.
  const usual = (l: readonly number[]) => 1.2 * Math.max(0, ...l.filter((v) => v < 0.08));
  const least = Math.max(...far.map((f) => f.least));
  const quiet = least + Math.max(...far.map((f) => usual(f.first.slice(1, 4))));
  const still = least + Math.max(...far.map((f) => usual(f.last.slice(-4, -1))));
  return reels.map((r, i) => {
    const [{ first, last }, end] = [far[i], r.px.length - 1];
    if (end < 2) return undefined;
    // From where it is clear that something happens, back to where it began. One frame that wobbles is not it, but a
    // swing past the end is, so what lies after it has to be quiet up to the last frame.
    const clear = (n: number) => Math.max(0.04, 1.6 * least, n);
    const find = (k: number) => {
      const [p, q] = [clear(k * quiet), clear(k * still)];
      let a = first.findIndex((v, i) => v > p && (first[i + 1] ?? v) > p);
      while (a > 1 && first[a - 1] > k * quiet) a--;
      let z = end;
      while (z > 0 && !(last[z] > q && last[z - 1] > q)) z--;
      while (z > 0 && z < end - 1 && last[z + 1] > k * still) z++;
      return a < 1 || z < 1 || z >= end ? undefined : { startMs: r.t[a - 1], endMs: r.t[z + 1] };
    };
    const [one, two] = [find(1), find(2)];
    return one && { ...one, errorMs: two ? 0.5 * (Math.abs(two.startMs - one.startMs) + Math.abs(two.endMs - one.endMs)) : r.gap };
  });
}
/** 1 for every px that is not the same all the time. */
export function changing(r: Reel, level = OTHER_COLOUR): Uint8Array {
  const out = new Uint8Array(r.width * r.height);
  // Frames are left out in a long clip, but never so many that a change of a twentieth of a second falls between two,
  // and never the last one: what is different only at the end is a change too.
  const step = Math.max(1, Math.min(Math.floor(r.px.length / 60), Math.floor(45 / Math.max(1, r.gap))));
  for (let i = step; i < r.px.length + step - 1; i += step) {
    const p = r.px[Math.min(i, r.px.length - 1)];
    for (let j = 0, k = 0; j < out.length; j++, k += 3) if (!out[j] && apartBy(p, r.px[0], k) > level) out[j] = 1;
  }
  return out;
}

/**
 * When something first changes outside `skip`, and stays changed for a few frames: ms of the clip, the last frame before it.
 * Undefined when nothing does.
 */
export function firstChange(r: Reel, level: number, skip: Uint8Array): number | undefined {
  const held = Math.max(2, Math.ceil(45 / Math.max(1, r.gap)));
  const bits = new Uint8Array(r.width * r.height);
  for (let i = 1, run = 0; i < r.px.length; i++) {
    for (let j = 0; j < bits.length; j++) bits[j] = !skip[j] && apartBy(r.px[i], r.px[0], 3 * j) > level ? 1 : 0;
    run = (blobs({ width: r.width, height: r.height, bits })[0]?.area ?? 0) >= LEAST_PIECE ? run + 1 : 0;
    if (run >= held) return r.t[i - run];
  }
  return undefined;
}
/** px of a small picture that hang together and change: fewer are coding. */
const LEAST_PIECE = 6;

/** What changes at a place in one clip and in the other, over their whole length. */
export interface There {
  /** Something comes, goes or changes here in the first clip only, or in the second only. */
  only?: "reference" | "current";
  how?: "appears" | "vanishes" | "changes";
  /** The areas that change here in both, as shares of the picture, when one is clearly larger. */
  areas?: [Rect, Rect];
}
export function changesAt(reels: readonly [Reel, Reel], masks: readonly [Uint8Array, Uint8Array], at: Rect, level: number): There {
  const { width: w, height: h } = reels[0];
  const [x0, y0, x1, y1] = [Math.floor(at.x * w + 0.01), Math.floor(at.y * h + 0.01), Math.ceil((at.x + at.width) * w - 0.01), Math.ceil((at.y + at.height) * h - 0.01)];
  const [mine, ring]: number[][] = [[], []];
  for (let y = Math.max(0, y0 - 2); y < Math.min(h, y1 + 2); y++) for (let x = Math.max(0, x0 - 2); x < Math.min(w, x1 + 2); x++) (x >= x0 && x < x1 && y >= y0 && y < y1 ? mine : ring).push(y * w + x);
  const share = (m: Uint8Array, l: readonly number[]) => l.reduce((s, i) => s + m[i], 0) / Math.max(1, l.length);
  const [first, last] = [reels.map((r) => r.px[0]), reels.map((r) => r.px[r.px.length - 1])];
  if (mine.filter((i) => apartBy(first[0], first[1], 3 * i) > level).length > 0.1 * mine.length) return {};
  for (const [i, only] of (["reference", "current"] as const).entries()) {
    // Something that ends here in the other clip is not missing there. It only goes another way.
    if (share(masks[i], mine) < 0.4 || share(masks[1 - i], mine) > 0.05 || share(masks[1 - i], ring) > 0.1) continue;
    const mean = (p: Uint8Array, l: readonly number[]) => [0, 1, 2].map((c) => l.reduce((s, k) => s + p[3 * k + c], 0) / Math.max(1, l.length));
    // How much it stands out from what is around it.
    const out = (p: Uint8Array) => { const [a, b] = [mean(p, mine), mean(p, ring)]; return Math.max(...a.map((v, c) => Math.abs(v - b[c]))); };
    const [before, after] = [out(first[i]), out(last[i])];
    return { only, how: after > before + level ? "appears" : before > after + level ? "vanishes" : "changes" };
  }
  const areas = masks.map((bits) => blobs({ width: w, height: h, bits }).find((b) => b.area >= SURE_PIECE && b.x < x1 + 1 && b.x + b.width > x0 - 1 && b.y < y1 + 1 && b.y + b.height > y0 - 1));
  const [p, q] = areas;
  const other = (k: "width" | "height") => !!p && !!q && Math.abs(p[k] - q[k]) > Math.max(3, 0.12 * Math.max(p[k], q[k]));
  return other("width") || other("height") ? { areas: [p!, q!].map((b) => ({ x: b.x / w, y: b.y / h, width: b.width / w, height: b.height / h })) as [Rect, Rect] } : {};
}
const SURE_PIECE = 12;

/** The area that something covers which never rests, in both clips, when one is clearly larger. */
export function coverOf(reels: readonly [Reel, Reel], masks: readonly [Uint8Array, Uint8Array], level: number): [Rect, Rect] | undefined {
  const { width: w, height: h } = reels[0];
  const box = (bits: Uint8Array) => { const [b, ...more] = blobs({ width: w, height: h, bits }, SURE_PIECE); return b && !more.length ? b : undefined; };
  const found = reels.map((r, i) => {
    const all = box(masks[i]);
    // It has to have been everywhere well before the clip ends, or a longer clip would only show more of it.
    const n = Math.ceil(0.7 * r.px.length);
    const most = box(changing({ ...r, t: r.t.slice(0, n), px: r.px.slice(0, n) }, level));
    return all && most && all.width - most.width <= 1 && all.height - most.height <= 1 ? all : undefined;
  });
  const [p, q] = found;
  if (!p || !q || (["width", "height"] as const).every((k) => Math.abs(p[k] - q[k]) <= Math.max(3, 0.12 * Math.max(p[k], q[k])))) return undefined;
  return [p, q].map((b) => ({ x: b.x / w, y: b.y / h, width: b.width / w, height: b.height / h })) as [Rect, Rect];
}

export interface Lined {
  /** Time in the reference, ms of the clip. */
  t: number;
  /** px that differ, of the small picture, and where. */
  off: number;
  box?: Rect;
  /** The largest piece of them that hangs together, in shares of the whole picture, and how many px it has. */
  spot: number;
  at?: Rect;
  /** Its mean colour in the reference and in the current clip. */
  colours?: [number[], number[]];
}
/**
 * What of one frame cannot be found in the frames of the other clip around the same moment. One px to the side is the
 * same: `b` has to lie within what its neighbours in `a` show, and `a` within what those in `b` show. The second is
 * what finds a small thing that `b` does not have.
 */
function unlikeAt(t: number, a: readonly Shot[], q: Uint8Array, w: number, h: number, level: number, part: Rect, skip?: Uint8Array, ways = true): Lined {
  const [lo, hi] = [Uint8Array.from(a[0].px), Uint8Array.from(a[0].px)];
  for (const { px: p } of a.slice(1)) for (let k = 0; k < p.length; k++) { if (p[k] < lo[k]) lo[k] = p[k]; else if (p[k] > hi[k]) hi[k] = p[k]; }
  const bits = new Uint8Array(w * h);
  for (let n = 0, k = 0; n < bits.length; n++, k += 3) {
    if (skip?.[n] || (q[k] >= lo[k] - level && q[k] <= hi[k] + level && q[k + 1] >= lo[k + 1] - level && q[k + 1] <= hi[k + 1] + level && q[k + 2] >= lo[k + 2] - level && q[k + 2] <= hi[k + 2] + level)) continue;
    const [x, y] = [n % w, Math.floor(n / w)];
    for (let c = 0; c < 3 && !bits[n]; c++) {
      // What moves is coded less exactly than what stands still, and a strong colour less exactly than a grey one.
      const by = level + LESS_EXACT * (hi[k + c] - lo[k + c] + Math.min(strong(q, k), strong(lo, k)));
      let [low, high, least, most] = [255, 0, 255, 0];
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
        const i = (v * w + u) * 3 + c;
        low = Math.min(low, lo[i]); high = Math.max(high, hi[i]); least = Math.min(least, q[i]); most = Math.max(most, q[i]);
      }
      // Thin letters are sharp in one file and soft in the other, so one px alone may stand out from its neighbours.
      const thin = by + THIN * (high - low);
      if (q[k + c] < low - by || q[k + c] > high + by || lo[k + c] > most + thin || hi[k + c] < least - thin) bits[n] = 1;
    }
  }
  // Single px are coding. Only what holds together counts.
  const held = new Uint8Array(w * h);
  let off = 0;
  for (let y = 0, n = 0; y < h; y++) for (let x = 0; x < w; x++, n++) {
    if (!bits[n]) continue;
    let near = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) near += bits[n + dy * w + dx];
    if (near >= 4) { held[n] = 1; off++; }
  }
  if (!off) return { t, off, spot: 0 };
  const list = blobs({ width: w, height: h, bits: held });
  const [x0, y0, x1, y1] = [Math.min(...list.map((b) => b.x)), Math.min(...list.map((b) => b.y)), Math.max(...list.map((b) => b.x + b.width)), Math.max(...list.map((b) => b.y + b.height))];
  // A fast thing is seen at a few places only, and the other clip shows it between two of them. What such a step
  // leaves is a small part of what it sweeps over there.
  const swept = (p: Rect) => {
    let n = 0;
    for (let y = Math.max(0, p.y - p.height); y < Math.min(h, p.y + 2 * p.height); y++) for (let x = Math.max(0, p.x - p.width); x < Math.min(w, p.x + 2 * p.width); x++) { const k = (y * w + x) * 3; if (hi[k] - lo[k] > level || hi[k + 1] - lo[k + 1] > level || hi[k + 2] - lo[k + 2] > level) n++; }
    return n;
  };
  const b = list.find((x) => { const all = swept(x); return x.area >= STEP * all && !(ways && all > 2 * x.area && onItsWay(x, held, a, q, w, h, level)); });
  const box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  if (!b) return { t, off, box, spot: 0 };
  const mean = (p: Uint8Array) => { const s = [0, 0, 0, 0]; for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) { const n = y * w + x; if (held[n]) { for (let c = 0; c < 3; c++) s[c] += p[n * 3 + c]; s[3]++; } } return s.slice(0, 3).map((v) => v / s[3]); };
  return { t, off, box, spot: b.area, at: { x: part.x + (b.x / w) * part.width, y: part.y + (b.y / h) * part.height, width: (b.width / w) * part.width, height: (b.height / h) * part.height }, colours: [mean(a[0].px), mean(q)] };
}
/**
 * Whether a spot shows a thing between the places where two frames of the other clip have it. A stroke of a letter that
 * goes further than its own width from one frame to the next is never seen in between. Then what is around it is found
 * back in the frame before and on in the frame after, on one line, and the spot has to be found there with it.
 */
function onItsWay(b: Rect & { area: number }, held: Uint8Array, a: readonly Shot[], q: Uint8Array, w: number, h: number, level: number): boolean {
  if (b.area <= 12 || a.length < 2) return false;
  const pad = Math.max(4, Math.round(0.5 * Math.max(b.width, b.height)));
  const [spot, ring]: number[][] = [[], []];
  for (let y = Math.max(0, b.y - pad); y < Math.min(h, b.y + b.height + pad); y++) for (let x = Math.max(0, b.x - pad); x < Math.min(w, b.x + b.width + pad); x++) (held[y * w + x] ? spot : ring).push(y * w + x);
  const some = (l: readonly number[], n: number) => l.filter((_, i) => i % Math.ceil(l.length / n) === 0).sort((i, j) => ((i * 7919) % 101) - ((j * 7919) % 101));
  const mid = [0, 1, 2].map((c) => { const v = ring.map((n) => q[n * 3 + c]).sort((i, j) => i - j); return v[v.length >> 1]; });
  // What stands out from the ground says where it is. The ground looks the same everywhere.
  const out = (n: number) => mid.some((v, c) => Math.abs(q[n * 3 + c] - v) > 2 * level);
  const marks = ring.filter(out);
  const plain = marks.length < 0.1 * ring.length;
  const [mine, near] = [some(spot, 40), [...some(marks, 40), ...some(ring.filter((n) => !out(n)), 20)]];
  if (near.length < 8) return false;
  // A thing that is missing on a plain ground looks like the ground, which is found everywhere.
  if (plain && mid.every((v, c) => Math.abs(mine.reduce((n, k) => n + q[k * 3 + c], 0) / mine.length - v) <= 1.5 * level)) return false;
  const reach = Math.min(FARTHEST, Math.round(0.2 * Math.max(w, h)));
  const room = 1.5 * level;
  const shots = [...a].sort((x, y) => x.t - y.t);
  for (let i = 1; i < shots.length; i++) {
    const [from, to] = [shots[i - 1].px, shots[i].px];
    // It may also get stronger or fainter on the way: `f` is how much of the way it has gone. The answer is how far off it is.
    const miss = (l: readonly number[], f: number, bx: number, by: number, ax: number, ay: number): number => {
      let [left, sum] = [0.12 * l.length, 0];
      for (let i = 0; i < l.length; i++) {
        const n = l[i];
        const x = n % w;
        const y = (n - x) / w;
        let most = 255;
        if (x >= bx && x - bx < w && y >= by && y - by < h && x + ax >= 0 && x + ax < w && y + ay >= 0 && y + ay < h) {
          most = 0;
          for (let c = 0, u = 3 * (n - by * w - bx), v = 3 * (n + ay * w + ax), z = 3 * n; c < 3; c++) most = Math.max(most, Math.abs(from[u + c] * (1 - f) + to[v + c] * f - q[z + c]));
        }
        // One of the first few is enough to say no to nearly all of the places.
        if (most > room && ((left -= 1) < 0 || i < 8)) return Infinity;
        sum += most;
      }
      return sum / l.length;
    };
    const places: { off: number; f: number; b: [number, number]; a: [number, number] }[] = [];
    for (let sy = -reach; sy <= reach; sy++) for (let sx = -reach; sx <= reach; sx++) {
      const far = Math.max(Math.abs(sx), Math.abs(sy));
      if (far < 2 || sx * sx + sy * sy > reach * reach) continue;
      for (let k = 0; k <= far; k++) {
        const bx = Math.round((sx * k) / far);
        const by = Math.round((sy * k) / far);
        // On a plain ground only the thing itself can say no.
        const off = miss(plain ? mine : near, k / far, bx, by, sx - bx, sy - by);
        if (off < Infinity) places.push({ off, f: k / far, b: [bx, by], a: [sx - bx, sy - by] });
      }
    }
    if (plain) { if (places.some((p) => miss(near, p.f, ...p.b, ...p.a) < Infinity)) return true; continue; }
    // Where its surroundings fit best, the spot has to fit too. Along an edge they fit in many places, and then in most of these.
    const best = places.reduce((m, p) => Math.min(m, p.off), Infinity);
    const good = places.filter((p) => p.off <= 1.2 * best + 1);
    if (good.length && good.filter((p) => miss(mine, p.f, ...p.b, ...p.a) < Infinity).length >= 0.5 * good.length) return true;
  }
  return false;
}

/** A frame and its time. */
interface Shot { t: number; px: Uint8Array }

/** Which frames of a clip count for a moment: the one that is shown then, the next one, and those up to `slack` ms away. */
function around(t: readonly number[], at: number, slack: number): number[] {
  let i = 0;
  while (i + 1 < t.length && t[i + 1] <= at + 0.5) i++;
  return [i, ...t.flatMap((x, k) => (k !== i && (Math.abs(x - at) <= slack || (k === i + 1 && t[i] < at - 0.5)) ? [k] : []))];
}
/**
 * How many px of the current clip cannot be found in the reference around the same moment: one px to the side, or in
 * a frame up to `slack` ms away, is still the same. Frames that show the same movement fall on other moments.
 * `lag`: time in the current clip minus time in the reference. `ways` false: only `off` is asked for, which is quicker.
 */
export function lineUp(a: Reel, b: Reel, lag: number, slack: number, times?: readonly number[], skip?: Uint8Array, level = OTHER_COLOUR, ways = true): Lined[] {
  const out: Lined[] = [];
  for (const t of times ?? (a.gap >= b.gap ? a.t : b.t.map((t) => t - lag))) {
    if (t < a.t[0] - 0.5 || t > a.t[a.t.length - 1] + a.gap || t + lag < b.t[0] - 0.5 || t + lag > b.t[b.t.length - 1] + b.gap) continue;
    // The frame that is shown at that moment.
    const j = shownAt(b, t + lag);
    out.push(unlikeAt(t, around(a.t, b.t[j] - lag, slack).map((i) => ({ t: a.t[i], px: a.px[i] })), b.px[j], a.width, a.height, level, WHOLE, skip, ways));
  }
  return out;
}

/** px of the finest part that a frame is looked at in: a picture 480 px wide has about as many. */
const CLOSE_PX = 130_000;
/** The parts of the picture in which something changes, three at most, with `pad` px around them, each as finely as both files and `CLOSE_PX` allow. */
export function partsOf(mask: Uint8Array, r: Reel, a: VideoSource, b: VideoSource, pad = 4): Grid[] {
  const boxes: Rect[] = blobs({ width: r.width, height: r.height, bits: mask }, 2).slice(0, 200).map((p) => ({ x: p.x - pad, y: p.y - pad, width: p.width + 2 * pad, height: p.height + 2 * pad }));
  const join = (p: Rect, q: Rect): Rect => { const [x, y] = [Math.min(p.x, q.x), Math.min(p.y, q.y)]; return { x, y, width: Math.max(p.x + p.width, q.x + q.width) - x, height: Math.max(p.y + p.height, q.y + q.height) - y }; };
  const more = (p: Rect, q: Rect) => { const all = join(p, q); return all.width * all.height - p.width * p.height - q.width * q.height; };
  while (boxes.length > 1) {
    let best = { by: Infinity, i: 0, j: 0 };
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const by = more(boxes[i], boxes[j]); if (by < best.by) best = { by, i, j }; }
    if (boxes.length <= 3 && best.by > 0) break;
    boxes[best.i] = join(boxes[best.i], boxes[best.j]);
    boxes.splice(best.j, 1);
  }
  const [W, H] = [Math.min(a.width, b.width), Math.min(a.height, b.height)];
  return boxes.map((p) => {
    // In whole px of the reference, so that at one size nothing has to be mixed.
    const [x0, x1] = [Math.max(0, Math.floor((p.x / r.width) * a.width)), Math.min(a.width, Math.ceil(((p.x + p.width) / r.width) * a.width))];
    const [y0, y1] = [Math.max(0, Math.floor((p.y / r.height) * a.height)), Math.min(a.height, Math.ceil(((p.y + p.height) / r.height) * a.height))];
    const part = { x: x0 / a.width, y: y0 / a.height, width: (x1 - x0) / a.width, height: (y1 - y0) / a.height };
    const [w, h] = [part.width * W, part.height * H];
    const k = Math.min(1, Math.sqrt(CLOSE_PX / (w * h)));
    const width = Math.max(4, Math.round(w * k));
    return { part, width, height: Math.max(4, Math.round((width * (y1 - y0)) / (x1 - x0))) };
  });
}

/**
 * The same as lineUp for one part of the picture, read anew and as finely as the files have it. Only the frames around
 * the present moment are kept. `toRef` and `toCur` turn the times of one clip into those of the other. One answer for each slack.
 */
export async function closeUp(a: VideoSource, b: VideoSource, g: Grid, span: { from: number; to: number }, toRef: (t: number) => number, toCur: (t: number) => number, slacks: readonly number[], most: number, level: number, ignore: readonly Rect[] = []): Promise<Lined[][]> {
  const out: Lined[][] = slacks.map(() => []);
  const reach = Math.max(...slacks);
  const skip = maskOf(ignore, g);
  const [t, px]: [number[], Uint8Array[]] = [[], []];
  const refs = onGrid(a, span.from, span.to, most, g);
  let [done, gap] = [false, 0];
  for await (const q of onGrid(b, Math.max(0, toCur(span.from)), toCur(span.to), most, g)) {
    const at = toRef(q.t);
    while (!done && !(t.length > 1 && t[t.length - 2] > at + reach)) {
      const p = await refs.next();
      if (p.done) { done = true; break; }
      if (t.length) gap = p.value.t - t[t.length - 1];
      t.push(p.value.t);
      px.push(p.value.px);
    }
    if (!t.length || at < t[0] - 0.5 || at > t[t.length - 1] + gap) continue;
    for (const [i, slack] of slacks.entries()) out[i].push(unlikeAt(at, around(t, at, slack).map((k) => ({ t: t[k], px: px[k] })), q.px, g.width, g.height, level, g.part, skip));
    while (t.length > 2 && t[1] < at - reach) { t.shift(); px.shift(); }
  }
  await refs.return(undefined);
  return out;
}
/** 1 where nothing is compared. `ignore`: shares of the picture. */
export function maskOf(ignore: readonly Rect[], g: Grid): Uint8Array | undefined {
  if (!ignore.length) return undefined;
  const out = new Uint8Array(g.width * g.height);
  for (const b of ignore) for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) {
    const [u, v, w, h] = [g.part.x + (x / g.width) * g.part.width, g.part.y + (y / g.height) * g.part.height, g.part.width / g.width, g.part.height / g.height];
    if (u + w > b.x && u < b.x + b.width && v + h > b.y && v < b.y + b.height) out[y * g.width + x] = 1;
  }
  return out;
}
/** px of the largest piece that differs in every one of `n` frames in a row, and the frame in which that is so. Coding flickers, a difference stays. */
export function lasting(list: readonly Lined[], n: number): { px: number; in?: Lined } {
  let best: { px: number; in?: Lined } = { px: 0 };
  for (let i = 0; i < list.length; i++) {
    const run = list.slice(i, i + n);
    if (run.length < Math.min(n, list.length)) break;
    const px = Math.min(...run.map((l) => l.spot));
    if (px > best.px) best = { px, in: run.reduce((m, l) => (l.spot > m.spot ? l : m)) };
  }
  return best;
}
const shownAt = (r: Reel, t: number) => { let i = 0; while (i + 1 < r.t.length && r.t[i + 1] <= t + 0.5) i++; return i; };

/** What is usually seen at each px, over both clips. */
export function groundOf(reels: readonly Reel[]): Picture {
  const { width, height } = reels[0];
  const list = reels.flatMap((r) => { const step = Math.max(1, r.px.length / 12); return Array.from({ length: Math.min(12, r.px.length) }, (_, i) => r.px[Math.floor(i * step)]); });
  const data = new Uint8Array(width * height * 4).fill(255);
  const v = new Uint8Array(list.length);
  for (let n = 0; n < width * height; n++) for (let c = 0; c < 3; c++) {
    for (let i = 0; i < list.length; i++) v[i] = list[i][n * 3 + c];
    data[n * 4 + c] = v.sort()[list.length >> 1];
  }
  return { t: 0, width, height, data };
}

/**
 * Both at once. Where they agree it is grey. A px belongs to the clip that is further from what is usually seen there:
 * blue for the reference, orange for the current one. Violet where both are as far from it, or nothing is known of it.
 */
export function ghost(a: Picture, b: Picture, ground?: Picture): Picture {
  const data = new Uint8Array(a.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const [p, q] = [0.299 * a.data[i] + 0.587 * a.data[i + 1] + 0.114 * a.data[i + 2], 0.299 * b.data[i] + 0.587 * b.data[i + 1] + 0.114 * b.data[i + 2]];
    const off = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    const base = 90 + 0.5 * ((p + q) / 2);
    const k = Math.min(1, Math.max(0, off - 18) / 60);
    let to = [150, 60, 190];
    if (ground) {
      const n = i / 4;
      const g = (Math.min(ground.height - 1, Math.floor(((Math.floor(n / a.width) + 0.5) * ground.height) / a.height)) * ground.width + Math.min(ground.width - 1, Math.floor((((n % a.width) + 0.5) * ground.width) / a.width))) * 4;
      const far = (d: Uint8Array) => Math.max(Math.abs(d[i] - ground.data[g]), Math.abs(d[i + 1] - ground.data[g + 1]), Math.abs(d[i + 2] - ground.data[g + 2]));
      const [x, y] = [far(a.data), far(b.data)];
      if (Math.min(x, y) < 0.5 * Math.max(x, y)) to = x > y ? [0, 114, 230] : [235, 120, 0];
    }
    for (let c = 0; c < 3; c++) data[i + c] = base * (1 - k) + to[c] * k;
    data[i + 3] = 255;
  }
  return { t: b.t, width: a.width, height: a.height, data };
}
/** Half of each. */
export function blend(a: Picture, b: Picture): Picture {
  const data = new Uint8Array(a.data.length);
  for (let i = 0; i < data.length; i++) data[i] = i % 4 === 3 ? 255 : (a.data[i] + b.data[i]) >> 1;
  return { t: b.t, width: a.width, height: a.height, data };
}

export interface Way {
  label: string;
  color: string;
  /** Shares of the picture, with times. */
  points: readonly (readonly [number, number, number])[];
}
/** The ways of things over a frame. Dots are evenly spaced in time, so close dots mean slow. */
export async function wayPicture(under: Picture, ways: readonly Way[], title: string, side = 720): Promise<Buffer> {
  const [w, h] = [side, Math.max(40, Math.round((side * under.height) / under.width))];
  let over = `<rect width="${w}" height="${h}" fill="#fff" fill-opacity="0.55"/>`;
  let legend = svgText(8, 18, title, { color: "#fff" });
  // A name that does not fit beside the others goes into the next line, not out of the picture.
  const perRow = Math.max(1, Math.floor(w / 200));
  for (const [i, way] of ways.entries()) {
    const p = way.points.map(([, x, y]) => `${(x * w).toFixed(1)},${(y * h).toFixed(1)}`).join(" ");
    over += `<polyline points="${p}" fill="none" stroke="${way.color}" stroke-width="2.5"/>`;
    const [a, z] = [way.points[0], way.points[way.points.length - 1]];
    if (a && z) for (let k = 0; k <= 24; k++) {
      const t = a[0] + ((z[0] - a[0]) * k) / 24;
      const j = Math.max(1, way.points.findIndex((q) => q[0] >= t));
      const [u, v] = [way.points[j - 1] ?? a, way.points[j] ?? z];
      const f = v[0] > u[0] ? (t - u[0]) / (v[0] - u[0]) : 0;
      over += `<circle cx="${((u[1] + f * (v[1] - u[1])) * w).toFixed(1)}" cy="${((u[2] + f * (v[2] - u[2])) * h).toFixed(1)}" r="${k === 0 ? 6 : 3.2}" fill="${way.color}"/>`;
    }
    const [lx, ly] = [(i % perRow) * 200, Math.floor(i / perRow) * 18];
    legend += `<rect x="${8 + lx}" y="${28 + ly}" width="12" height="12" fill="${way.color}"/>${svgText(25 + lx, 39 + ly, way.label, { color: "#fff" })}`;
  }
  const bar = 48 + 18 * Math.max(0, Math.ceil(ways.length / perRow) - 1);
  return sharp(await svgPicture(w, h + bar, `<rect width="${w}" height="${bar}" fill="#111827"/>${legend}`))
    .composite([{ input: await fit(under, w, h), left: 0, top: bar }, { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${over}</svg>`), left: 0, top: bar }])
    .png()
    .toBuffer();
}
