import assert from "node:assert/strict";
import { test } from "node:test";
import { COARSE_SAMPLES, MAX_SAMPLES, SHORTLIST } from "../src/analyze/constants.js";
import * as searching from "../src/analyze/search.js";
import type { Rect } from "../src/types.js";

// The template search is made faster by not doing work twice. It has to find exactly what the plain way finds.

const { makeTemplate, ncc, search, scoreAt } = searching;

/** Repeatable noise in [0, 1). */
function random(seed: number): () => number {
  let s = seed;
  return () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32;
}

/** A grey picture of blocks. With few greys and a pattern that repeats, many places score exactly the same. */
function picture(w: number, h: number, seed: number, repeat: boolean): Float32Array {
  const next = random(seed);
  const greys = Array.from({ length: 64 }, () => Math.floor(next() * 4) * 60.5);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) out[y * w + x] = repeat ? greys[((y >> 2) % 4) * 4 + ((x >> 2) % 4)] : greys[((y >> 3) * 7 + (x >> 3)) % 64] + (next() < 0.1 ? 13.25 : 0);
  }
  return out;
}

/** The search with nothing saved: every position scored by ncc(), all of them sorted, the best few refined. */
function plain(curL: Float32Array, refL: Float32Array, w: number, h: number, box: Rect, radius: number, scale: number, stride: number) {
  const full = makeTemplate(curL, w, box, scale, MAX_SAMPLES);
  if (!full) return null;
  const coarse = makeTemplate(curL, w, box, scale, COARSE_SAMPLES) ?? full;
  const inside = (ox: number, oy: number) => ox >= 0 && oy >= 0 && ox + full.tw <= w && oy + full.th <= h;
  const all: { dx: number; dy: number; s: number }[] = [];
  for (let dy = -radius; dy <= radius; dy += stride) {
    for (let dx = -radius; dx <= radius; dx += stride) {
      if (inside(box.x + dx, box.y + dy)) all.push({ dx, dy, s: ncc(coarse, refL, w, box.x + dx, box.y + dy) });
    }
  }
  all.sort((a, b) => b.s - a.s);
  const done = new Set<string>();
  const results: { dx: number; dy: number; s: number }[] = [];
  for (const seed of [{ dx: 0, dy: 0 }, ...all.slice(0, SHORTLIST)]) {
    for (let ddy = -stride + 1; ddy < stride; ddy++) {
      for (let ddx = -stride + 1; ddx < stride; ddx++) {
        const [dx, dy] = [seed.dx + ddx, seed.dy + ddy];
        if (Math.abs(dx) > radius || Math.abs(dy) > radius || done.has(`${dx},${dy}`)) continue;
        done.add(`${dx},${dy}`);
        if (inside(box.x + dx, box.y + dy)) results.push({ dx, dy, s: ncc(full, refL, w, box.x + dx, box.y + dy) });
      }
    }
  }
  if (!results.length) return null;
  const best = Math.max(...results.map((r) => r.s));
  const near = results.filter((r) => r.s >= best - 0.02);
  const least = Math.min(...near.map((r) => Math.abs(r.dx) + Math.abs(r.dy)));
  const pick = near.find((r) => Math.abs(r.dx) + Math.abs(r.dy) === least)!;
  return { refBox: { x: box.x + pick.dx, y: box.y + pick.dy, width: full.tw, height: full.th }, score: pick.s };
}

test("search finds what scoring and sorting every position finds, ties and edges included", () => {
  const [w, h] = [96, 80];
  const next = random(7);
  for (let n = 0; n < 120; n++) {
    const repeat = n % 2 === 0;
    const curL = picture(w, h, 1 + (n % 5), repeat);
    const refL = n % 3 === 0 ? picture(w, h, 9 + n, repeat) : picture(w, h, 1 + (n % 5), repeat);
    const [bw, bh] = [4 + Math.floor(next() * 60), 4 + Math.floor(next() * 40)];
    // Every fourth box is at the left or top edge, where part of the positions fall outside.
    const box = { x: n % 4 === 0 ? 0 : Math.floor(next() * (w - bw)), y: n % 4 === 1 ? 0 : Math.floor(next() * (h - bh)), width: bw, height: bh };
    const radius = [3, 8, 24, 200][n % 4];
    const scale = [1, 1, 0.82, 1.3][(n >> 2) % 4];
    const stride = n % 7 === 0 ? 1 : 2;
    assert.deepEqual(search(curL, refL, w, h, box, radius, scale, stride), plain(curL, refL, w, h, box, radius, scale, stride), `case ${n}`);
  }
});

test("search keeps only the best few positions and does not sort them all", () => {
  const curL = picture(160, 120, 3, false);
  const sort = Array.prototype.sort;
  let longest = 0;
  Array.prototype.sort = function (this: unknown[], compare?: (a: unknown, b: unknown) => number) {
    longest = Math.max(longest, this.length);
    return sort.call(this, compare);
  } as typeof sort;
  let found: ReturnType<typeof search>;
  try {
    found = search(curL, curL, 160, 120, { x: 40, y: 40, width: 50, height: 30 }, 24);
  } finally {
    Array.prototype.sort = sort;
  }
  assert.equal(found?.score.toFixed(6), "1.000000");
  assert.ok(longest <= SHORTLIST + 1, `a list of ${longest} positions was sorted`);
});

test("a box scored at many displacements is read once", () => {
  const [w, h] = [96, 80];
  const curL = picture(w, h, 3, false);
  const refL = picture(w, h, 4, false);
  const box = { x: 10, y: 8, width: 30, height: 20 };
  let reads = 0;
  const counted = new Proxy(curL, {
    get(target, key) {
      if (typeof key === "string") reads++;
      return Reflect.get(target, key);
    },
  });
  const at = searching.placer(counted, refL, w, h, box);
  const once = reads;
  assert.ok(once > 0);
  for (const [dx, dy] of [[0, 0], [1, -1], [5, 7], [-10, -8], [56, 52]]) {
    assert.deepEqual(at(dx, dy), scoreAt(curL, refL, w, h, box, dx, dy));
    assert.equal(at(dx, dy)?.score, ncc(makeTemplate(curL, w, box, 1, MAX_SAMPLES)!, refL, w, box.x + dx, box.y + dy));
  }
  assert.equal(reads, once);
  // Outside the picture, and a box of one colour, have no score.
  assert.equal(at(-11, 0), null);
  assert.equal(at(57, 0), null);
  assert.equal(searching.placer(new Float32Array(w * h), refL, w, h, box)(0, 0), null);
});
