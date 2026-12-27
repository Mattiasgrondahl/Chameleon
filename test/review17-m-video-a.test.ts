// A file with a slow, even frame rate has no waits in it, and what is followed in such a file has no holes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Clock, type Picture } from "../src/video/open.js";
import { analyse } from "../src/video/timeline.js";
import { Tracker } from "../src/video/track.js";
import { inBox, painted, rate, type Paint } from "./video-fixtures.js";

const slide: Paint = (x, y, t) => (inBox(x, y, 20 + 200 * Math.min(1, Math.max(0, (t - 1000) / 4000)), 40, 80) ? [47, 125, 91] : [244, 241, 234]);

test("at one or two frames a second an even movement is one movement, not a row of sudden changes", async () => {
  // The last list has one frame missing after the movement: that one distance is a wait, the others are not.
  for (const times of [rate(1, 6000), rate(2, 6000), rate(2, 8000).filter((t) => t !== 6500)]) {
    const src = Object.assign(painted(times, slide, { width: 320, height: 180 }), { times, kind: "video" as const });
    const list = (await analyse(src, "standard", new Clock(120))).events;
    assert.deepEqual(list.map((e) => e.type), ["static", "motion", "static"], JSON.stringify(list));
    assert.deepEqual([list[1].startMs, list[1].endMs], [1000, 5000]);
  }
});

const [W, H] = [480, 270];
/** Red squares of 20 px on white, by their left edges. */
const squares = (t: number, lefts: readonly number[]): Picture => {
  const data = new Uint8Array(W * H * 4).fill(255);
  for (const x of lefts) for (let j = 100; j < 120; j++) for (let i = x; i < x + 20; i++) data.set([200, 30, 30], (j * W + i) * 4);
  return { t, width: W, height: H, data };
};

test("where all frames are far apart, one like it that comes up behind does not take its place", () => {
  for (const gap of [125, 200]) {
    const tracker = new Tracker(squares(0, [40]), { x: 40, y: 100, width: 20, height: 20 }, W);
    for (let i = 1; i <= 6; i++) {
      const at = 40 + 32 * i;
      // From the fourth frame on, a second one is where the first one was a frame before.
      const seen = tracker.feed(squares(i * gap, i >= 4 ? [at, at - 32] : [at]));
      assert.ok(Math.abs((seen.x ?? 0) - (at + 10)) < 2, `${gap} ms, frame ${i}: at ${at + 10}, told ${seen.x}`);
    }
  }
});
