// Movements as a screen recording gives them: colours that shift a little, and pictures far apart.
import assert from "node:assert/strict";
import { test } from "node:test";
import { meant } from "../src/video/index.js";
import type { Picture } from "../src/video/open.js";
import { pathOf, type Move } from "../src/video/path.js";
import { Tracker, type Seen } from "../src/video/track.js";

/** A blue card of 100 x 80 px on white, in the blue a coded picture gives it at that moment. */
function card(t: number, blue: number): Picture {
  const [width, height] = [320, 200];
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 60; y < 140; y++) for (let x = 50; x < 150; x++) data.set([52, 81, blue, 255], (y * width + x) * 4);
  return { t, width, height, data };
}

test("a colour that shifts by a few levels is no change of size", () => {
  const tracker = new Tracker(card(0, 140), { x: 50, y: 60, width: 100, height: 80 }, 320, "color");
  const seen = [130, 126, 140, 128].map((blue, i) => tracker.feed(card(16 * (i + 1), blue)));
  for (const s of seen) assert.deepEqual([Math.round(s.width!), Math.round(s.height!)], [100, 80]);
});

const at = (t: number, x: number): Seen => ({ t, status: "seen", x, y: 100, width: 40, height: 40, score: 1 });
const video = { width: 1280, height: 720 };

test("steps in a recording with few pictures are not called linear", () => {
  // steps(5) over 1.5 s: a picture only where it jumps.
  const list = [at(0, 200), at(1000, 200), at(1216, 200), ...[280, 360, 440, 520, 600].map((x, i) => at(1516 + 300 * i, x)), at(3800, 600), at(3900, 600)];
  const [move] = pathOf(list, video).moves;
  assert.equal(move.easing.verdict, "unknown");
  assert.match(move.easing.why!, /a glide and a row of jumps/);
  assert.equal(move.suggestions, undefined);
});

test("the same way with a picture every 16 ms keeps its curve", () => {
  const list = Array.from({ length: 160 }, (_, i) => at(16 * i, 200 + 400 * Math.min(1, Math.max(0, (16 * i - 480) / 1500))));
  assert.equal(pathOf(list, video).moves[0].easing.best?.id, "linear");
});

test("of a way there and a way back, the first says when it starts", () => {
  const m = (startMs: number, distancePx: number) => ({ m: { startMs, distancePx } as Move });
  assert.equal(meant([m(1212, 298), m(1816, 299.5)])!.m.startMs, 1212);
  assert.equal(meant([m(100, 20), m(900, 300)])!.m.startMs, 900);
  assert.equal(meant([]), undefined);
});

test("a square that spins is not said to change its size", () => {
  // The box of a square of 60 px that turns: from 60 to 85 px and back, around the same 3600 px of colour.
  const list = Array.from({ length: 90 }, (_, i): Seen => {
    const a = (Math.max(0, Math.min(60, i - 15)) / 60) * 3 * Math.PI;
    const side = 60 * (Math.abs(Math.cos(a)) + Math.abs(Math.sin(a)));
    return { ...at(16 * i, 600), width: side, height: side, fill: 3600 / side ** 2 };
  });
  const answer = pathOf(list, video);
  assert.equal(answer.turns, true);
  assert.deepEqual([answer.sizes, answer.moves], [[], []]);
});

test("a square that grows keeps its change of size", () => {
  const list = Array.from({ length: 90 }, (_, i): Seen => {
    const side = 60 + 40 * Math.max(0, Math.min(1, (i - 15) / 60));
    return { ...at(16 * i, 600), width: side, height: side, fill: 0.99 };
  });
  assert.equal(pathOf(list, video).sizes.length, 1);
});
