// What a scene check says when little or nothing could be compared: it names what is out of the picture,
// and claims no fit, no size and no direction that nobody looked at.
import assert from "node:assert/strict";
import test from "node:test";
import { cameraSchema, inspectCamera } from "../src/scene/camera.js";
import { inspectLight, lightSchema } from "../src/scene/light.js";
import { modelSchema } from "../src/scene/model.js";
import { inspectTimeline, timelineSchema } from "../src/scene/timeline.js";
import { draw, sceneDir, type RGBA } from "./scene-fixtures.js";

const T = [0, 100, 200, 300, 400, 500];
type Sample = { at: [number, number] | null; state?: "seen" | "outside" };
const clip = (sample: (t: number) => Sample) => ({ version: 1, kind: "scene-export", clock: "start", picture: { width: 1000, height: 600 }, tracks: [{ id: "hero", space: "image", samples: T.map((t) => ({ t, ...sample(t) })) }] });
const outside: Sample = { at: null, state: "outside" };
const camera = async (reference: object, current: object) => inspectCamera((await sceneDir()).ctx, cameraSchema.parse({ version: 1, op: "camera", reference, current, subject: "hero" }));

test("camera: a subject that only leaves the picture has no other size", async () => {
  const path = (t: number): Sample => ({ at: [300 + t / 2, 300], state: "seen" });
  const r = await camera(clip(path), clip((t) => (t >= 400 ? outside : path(t))));
  assert.equal(r.verdict, "fail");
  assert.match(r.headline, /out of the picture/);
  assert.doesNotMatch(`${r.headline} ${JSON.stringify(r.causes)}`, /another size/);
});

test("camera: what is outside on both sides was not compared, so it is no pass", async () => {
  const r = await camera(clip(() => ({ at: [2500, 300] })), clip(() => ({ at: [-900, 40] })));
  assert.deepEqual([r.verdict, r.headline], ["unknown", "Nothing was compared: what was named is outside the picture on both sides."]);
});

test("camera: a subject never seen on both sides is not said to stay on its path", async () => {
  const r = await camera(clip(() => ({ at: [500, 300], state: "seen" })), clip(() => outside));
  const said = r.checks.map((c) => c.detail).join(" ");
  assert.match(said, /was not in the picture on both sides at any moment/);
  assert.doesNotMatch(said, /within 0%/);
});

test("light: a shadow too short for a direction is not said to keep it", async () => {
  const s = await sceneDir();
  const image = await s.put("s.png", await draw(400, 300, (x, y): RGBA => (x > 100 && x < 220 && y > 180 && y < 200 ? [60, 60, 60, 255] : [200, 200, 200, 255])));
  const shadow = (x: number) => ({ contact: { x: 100, y: 190 }, tip: { x, y: 190 } });
  const look = (current: number) => inspectLight(s.ctx, lightSchema.parse({ version: 1, op: "light", reference: { image }, current: { image }, shadow: { reference: shadow(220), current: shadow(current) } }));
  for (const tip of [100, 95]) assert.doesNotMatch(JSON.stringify(await look(tip)), /in the same direction|Only the length changed/, String(tip));
  assert.match(JSON.stringify(await look(160)), /in the same direction/);
});

test("timeline: without events nothing is too coarse", async () => {
  const none = { version: 1, kind: "scene-export", clock: "start" };
  const r = await inspectTimeline((await sceneDir()).ctx, timelineSchema.parse({ version: 1, op: "timeline", reference: none, current: none, absolute: { toleranceMs: 10 } }));
  assert.equal(r.verdict, "unknown");
  assert.match(JSON.stringify(r), /No side has an event/);
});

test("model: two parts with one name are refused", () => {
  const spec = { version: 1, op: "model", views: [{ id: "front", reference: { image: "a.png" }, current: { image: "b.png" } }], parts: [{ id: "leg", color: [0, 0, 255] }, { id: "leg", color: [255, 0, 0] }] };
  assert.match(modelSchema.safeParse(spec).error?.message ?? "", /two parts have the same id/);
});
