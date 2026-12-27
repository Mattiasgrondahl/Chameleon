// What is seen of a clip at its end, after a hole in its frame times, and in a clip of one or two frames.
import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { CAMERA_WIDTH, CameraTracker, cameraOf } from "../src/video/camera.js";
import type { Picture } from "../src/video/open.js";
import { changing, reelOf, wayPicture, type Reel } from "../src/video/pictures.js";
import { Tracker } from "../src/video/track.js";
import { painted } from "./video-fixtures.js";

const [W, H] = [480, 270];
/** Dark squares on white: [left, top, side]. */
const squares = (t: number, list: readonly (readonly [number, number, number])[]): Picture => {
  const data = new Uint8Array(W * H * 4).fill(255);
  for (const [x, y, w] of list) for (let j = y; j < y + w; j++) for (let i = x; i < x + w; i++) data.set([200, 30, 30], (j * W + i) * 4);
  return { t, width: W, height: H, data };
};

test("after a hole without frames, a thing that rested is not taken for one like it further along its way", () => {
  const other = [300, 100, 20] as const;
  for (const hole of [16, 200, 1000]) {
    const tracker = new Tracker(squares(0, [[20, 100, 20], other]), { x: 20, y: 100, width: 20, height: 20 }, W);
    let x = 20;
    for (let i = 1; i <= 8; i++) { x += 16; tracker.feed(squares(i * 16, [[x, 100, 20], other])); }
    const seen = tracker.feed(squares(128 + hole, [[x, 100, 20], other]));
    assert.ok(Math.abs((seen.x ?? 0) - (x + 10)) < 2, `after ${hole} ms: at ${x + 10}, told ${seen.x} (${seen.status})`);
  }
});

const reel = (n: number, on: (i: number) => boolean, gap = 16): Reel => {
  const r: Reel = { width: 40, height: 20, t: [], px: [], gap };
  for (let i = 0; i < n; i++) { r.t.push(i * gap); r.px.push(new Uint8Array(40 * 20 * 3).fill(on(i) ? 0 : 255)); }
  return r;
};

test("a change that is only in the last frame, or lasts a twentieth of a second, is a change", () => {
  const all = 40 * 20;
  const count = (r: Reel) => changing(r).reduce((a, b) => a + b, 0);
  assert.equal(count(reel(200, (i) => i >= 199)), all);
  assert.equal(count(reel(600, (i) => i >= 301 && i < 305)), all);
  assert.equal(count(reel(600, (i) => i >= 599)), all);
  assert.equal(count(reel(600, () => false)), 0);
});

test("the last frame of a long clip is kept when others are left out", async () => {
  for (const n of [599, 600, 602, 1203]) {
    const times = Array.from({ length: n }, (_, i) => i * 16);
    const src = painted(times, (_x, _y, t) => (t >= times[n - 1] ? [0, 0, 0] : [255, 255, 255]), { width: 40, height: 20 });
    const r = await reelOf(src, { from: 0, to: times[n - 1] }, 1e6, { width: 40, height: 20 });
    assert.equal(r.t[r.t.length - 1], times[n - 1], `${n} frames`);
    assert.ok(r.px[r.px.length - 1][0] < 20, `${n} frames`);
  }
});

test("one or two frames are too few to see how the picture moves, and nothing is wrong with the picture", () => {
  const h = 135;
  const still = (t: number): Picture => {
    const data = new Uint8Array(CAMERA_WIDTH * h * 4).fill(255);
    let r = 7;
    for (let y = 0; y < h; y += 6) for (let x = 0; x < CAMERA_WIDTH; x += 6) {
      r = (r * 1103515245 + 12345) % 2147483648;
      for (let j = y; j < Math.min(h, y + 6); j++) for (let i = x; i < Math.min(CAMERA_WIDTH, x + 6); i++) data.fill(r >> 16 & 255, (j * CAMERA_WIDTH + i) * 4, (j * CAMERA_WIDTH + i) * 4 + 3);
    }
    return { t, width: CAMERA_WIDTH, height: h, data };
  };
  for (const n of [1, 2]) {
    const c = new CameraTracker();
    for (let i = 0; i < n; i++) c.feed(still(i * 500));
    const a = cameraOf(c, { width: 800, height: 450 });
    assert.equal(a.verdict, "unknown");
    assert.match(a.why ?? "", n === 1 ? /only 1 frame here/ : /only 2 frames here/);
  }
});

test("the names of three compared things all stand inside the picture of their ways", async () => {
  const under: Picture = { t: 0, width: 800, height: 450, data: new Uint8Array(800 * 450 * 4).fill(255) };
  const ways = ["card", "menu", "badge"].flatMap((id, k) => [
    { label: `${id}, reference`, color: "#0072e6", points: [[0, 0.1, 0.2 + k * 0.2], [500, 0.5, 0.2 + k * 0.2]] as [number, number, number][] },
    { label: `${id}, current`, color: ["#e06000", "#e06001", "#e06002"][k], points: [[0, 0.1, 0.25 + k * 0.2], [500, 0.5, 0.25 + k * 0.2]] as [number, number, number][] },
  ]);
  const { data, info } = await sharp(await wayPicture(under, ways, "Ways")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  // The squares of colour before the names: the last one is only in the head of the picture when it was not pushed out.
  let last = 0;
  for (let y = 0; y < info.height - 405; y++) for (let x = 0; x < info.width; x++) { const i = (y * info.width + x) * info.channels; if (data[i] === 0xe0 && data[i + 1] === 0x60 && data[i + 2] === 2) last++; }
  assert.ok(last > 60, `${last} px of the sixth colour in the head, ${info.width}x${info.height}`);
});
