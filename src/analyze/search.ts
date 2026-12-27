import type { Rect } from "../types.js";
import { COARSE_SAMPLES, MAX_SAMPLES, SHORTLIST } from "./constants.js";
import type { Match } from "./types.js";

// ---------- template search ----------
/** A template cut from the implementation: sample offsets and mean-centred luminance. */
export interface Template {
  tw: number;
  th: number;
  us: Int32Array;
  vs: Int32Array;
  tv: Float32Array;
  tNorm: number;
}

export function makeTemplate(curL: Float32Array, w: number, box: Rect, scale: number, maxSamples: number): Template | null {
  const tw = Math.max(2, Math.round(box.width * scale));
  const th = Math.max(2, Math.round(box.height * scale));
  const step = Math.max(1, Math.ceil(Math.sqrt((tw * th) / maxSamples)));
  // Typed from the start: very many of these are made, and lists that grow cost more than the sums.
  const n = Math.ceil(tw / step) * Math.ceil(th / step);
  const us = new Int32Array(n);
  const vs = new Int32Array(n);
  const raw = new Float64Array(n);
  let sum = 0;
  let at = 0;
  for (let v = 0; v < th; v += step) {
    const sy = Math.min(box.y + box.height - 1, box.y + Math.floor(v / scale));
    for (let u = 0; u < tw; u += step) {
      const sx = Math.min(box.x + box.width - 1, box.x + Math.floor(u / scale));
      us[at] = u;
      vs[at] = v;
      raw[at] = curL[sy * w + sx];
      sum += raw[at++];
    }
  }
  const mean = sum / n;
  const tv = new Float32Array(n);
  let tNorm = 0;
  for (let i = 0; i < n; i++) {
    tv[i] = raw[i] - mean;
    tNorm += tv[i] * tv[i];
  }
  if (tNorm < 1e-6) return null;
  return { tw, th, us, vs, tv, tNorm: Math.sqrt(tNorm) };
}

/** Each sample's place in a picture `w` wide: worked out once for a template, not at every position it is tried. */
function offsets(t: Template, w: number): Int32Array {
  const off = new Int32Array(t.tv.length);
  for (let i = 0; i < off.length; i++) off[i] = t.vs[i] * w + t.us[i];
  return off;
}

/** ncc() with those places given, for a template whose origin is pixel `base` of the reference. */
function nccAt(t: Template, off: Int32Array, refL: Float32Array, base: number): number {
  const tv = t.tv;
  const n = tv.length;
  let sI = 0;
  let sI2 = 0;
  let sTI = 0;
  for (let i = 0; i < n; i++) {
    const v = refL[base + off[i]];
    sI += v;
    sI2 += v * v;
    sTI += tv[i] * v;
  }
  const varI = sI2 - (sI * sI) / n;
  return varI < 1e-6 ? 0 : sTI / (t.tNorm * Math.sqrt(varI));
}

/** Zero-mean normalised cross-correlation of a template placed at (ox, oy) in the reference. */
export function ncc(t: Template, refL: Float32Array, w: number, ox: number, oy: number): number {
  const n = t.tv.length;
  let sI = 0;
  let sI2 = 0;
  let sTI = 0;
  for (let i = 0; i < n; i++) {
    const v = refL[(oy + t.vs[i]) * w + ox + t.us[i]];
    sI += v;
    sI2 += v * v;
    sTI += t.tv[i] * v;
  }
  const varI = sI2 - (sI * sI) / n;
  return varI < 1e-6 ? 0 : sTI / (t.tNorm * Math.sqrt(varI));
}

/**
 * Find `box` of the implementation inside the reference, searching origins
 * within `radius` px. Normalised cross-correlation makes a uniform colour
 * change (red button vs blue button) still match.
 *
 * Two passes keep it fast: a coarse scan (every `stride` px, about 400 samples)
 * shortlists the best positions, then each is refined at full sampling in a
 * 3x3 neighbourhood. The unmoved position is always checked. Near-ties prefer
 * the smallest displacement.
 */
export function search(
  curL: Float32Array,
  refL: Float32Array,
  w: number,
  h: number,
  box: Rect,
  radius: number,
  scale = 1,
  /** Spacing of the coarse scan. Text has 1px strokes, so more than 2 loses the true position. */
  stride = 2,
  /** Candidates within this score of the best count as ties; the smallest displacement wins. */
  tie = 0.02,
): Match | null {
  const full = makeTemplate(curL, w, box, scale, MAX_SAMPLES);
  if (!full) return null;
  const coarse = makeTemplate(curL, w, box, scale, COARSE_SAMPLES) ?? full;
  const { tw, th } = full;
  const inside = (ox: number, oy: number) => ox >= 0 && oy >= 0 && ox + tw <= w && oy + th <= h;

  const coarseAt = offsets(coarse, w);
  const fullAt = coarse === full ? coarseAt : offsets(full, w);
  // The best few of the coarse scan, best first. Equal scores stay in the order they were met. Only these are
  // kept: sorting every position to drop all but a few cost as much as scoring many of them.
  const shortlist: { dx: number; dy: number; s: number }[] = [];
  for (let dy = -radius; dy <= radius; dy += stride) {
    for (let dx = -radius; dx <= radius; dx += stride) {
      const ox = box.x + dx;
      const oy = box.y + dy;
      if (!inside(ox, oy)) continue;
      const s = nccAt(coarse, coarseAt, refL, oy * w + ox);
      let i = shortlist.length;
      if (i === SHORTLIST && !(s > shortlist[i - 1].s)) continue;
      while (i > 0 && s > shortlist[i - 1].s) i--;
      shortlist.splice(i, 0, { dx, dy, s });
      if (shortlist.length > SHORTLIST) shortlist.pop();
    }
  }
  const seeds = [{ dx: 0, dy: 0 }, ...shortlist];

  const done = new Set<number>();
  let best = -2;
  const results: { dx: number; dy: number; s: number }[] = [];
  for (const seed of seeds) {
    for (let ddy = -stride + 1; ddy < stride; ddy++) {
      for (let ddx = -stride + 1; ddx < stride; ddx++) {
        const dx = seed.dx + ddx;
        const dy = seed.dy + ddy;
        if (Math.abs(dx) > radius || Math.abs(dy) > radius) continue;
        const key = dy * 100_000 + dx;
        if (done.has(key)) continue;
        done.add(key);
        const ox = box.x + dx;
        const oy = box.y + dy;
        if (!inside(ox, oy)) continue;
        const s = nccAt(full, fullAt, refL, oy * w + ox);
        results.push({ dx, dy, s });
        if (s > best) best = s;
      }
    }
  }
  if (best <= -2) return null;
  let pick = { dx: 0, dy: 0, d: Infinity, s: -2 };
  for (const r of results) {
    if (r.s < best - tie) continue;
    const d = Math.abs(r.dx) + Math.abs(r.dy);
    if (d < pick.d) pick = { dx: r.dx, dy: r.dy, d, s: r.s };
  }
  return { refBox: { x: box.x + pick.dx, y: box.y + pick.dy, width: tw, height: th }, score: pick.s };
}

/**
 * Scores of `box` at known displacements (no search), null where it falls outside the image. The box is read once,
 * however many places are asked about.
 */
export function placer(curL: Float32Array, refL: Float32Array, w: number, h: number, box: Rect): (dx: number, dy: number) => Match | null {
  const t = makeTemplate(curL, w, box, 1, MAX_SAMPLES);
  if (!t) return () => null;
  const off = offsets(t, w);
  return (dx, dy) => {
    const ox = box.x + dx;
    const oy = box.y + dy;
    if (ox < 0 || oy < 0 || ox + t.tw > w || oy + t.th > h) return null;
    return { refBox: { x: ox, y: oy, width: t.tw, height: t.th }, score: nccAt(t, off, refL, oy * w + ox) };
  };
}

/** Score of `box` placed at a known displacement (no search). Null if it falls outside the image. */
export function scoreAt(
  curL: Float32Array,
  refL: Float32Array,
  w: number,
  h: number,
  box: Rect,
  dx: number,
  dy: number,
): Match | null {
  return placer(curL, refL, w, h, box)(dx, dy);
}
