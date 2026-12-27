import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { angleBetween, assertExport, exportSchema, focalPx, loadExport, placeAt, project, type Quat, type SceneExport } from "../src/scene/export.js";
import { cameraSchema, inspectCamera } from "../src/scene/camera.js";
import { sceneDir } from "./scene-fixtures.js";

const make = (more: object = {}): SceneExport => exportSchema.parse({ version: 1, kind: "scene-export", ...more });
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const camera = (sample: object, more: object = {}) => ({ picture: { width: 800, height: 600 }, camera: { projection: "perspective", samples: [{ t: 0, position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 90, ...sample }], ...more } });
const S45 = Math.SQRT1_2;

test("export: a camera that looks along -Z puts right to the right and up to the top", () => {
  const e = make(camera({}));
  // 90 degrees over 600 px of height: 300 px per unit at distance 1.
  near(focalPx(90, "vertical", e.picture!), 300);
  const p = project(e, e.camera!.samples[0], [1, 0.5, -2]);
  assert.deepEqual(p, { x: 550, y: 225, depth: 2, state: "seen" });
  assert.deepEqual(project(e, e.camera!.samples[0], [0, 0, 1]), { state: "behind" });
  assert.deepEqual(project(e, e.camera!.samples[0], [0, 0, 0]), { state: "behind" });
  assert.equal((project(e, e.camera!.samples[0], [9, 0, -1]) as { state: string }).state, "outside");
});

test("export: turned cameras, both hands, a horizontal angle and pixels that are not square", () => {
  // Turned by +90 degrees around Y, -Z becomes -X: a point at -X lies ahead, and -Z lies to its right.
  const turned = make(camera({ rotation: [0, S45, 0, S45] }));
  const p = project(turned, turned.camera!.samples[0], [-2, 0, -1]) as { x: number; y: number };
  near(p.x, 400 + 300 / 2);
  near(p.y, 300);
  // Looking along +Z with up +Y: +X is right for a left-handed space, left for a right-handed one.
  for (const [handedness, x] of [["left", 550], ["right", 250]] as const) {
    const e = make({ ...camera({}, { looksAlong: "+Z" }), coordinates: { up: "+Y", handedness } });
    near((project(e, e.camera!.samples[0], [1, 0, 2]) as { x: number }).x, x);
  }
  const wide = make(camera({ fov: 90 }, { fovAxis: "horizontal" }));
  near((project(wide, wide.camera!.samples[0], [1, 0, -1]) as { x: number }).x, 800);
  const squeezed = make({ ...camera({}), picture: { width: 800, height: 600, pixelAspect: 2 } });
  near((project(squeezed, squeezed.camera!.samples[0], [1, 0, -1]) as { x: number }).x, 400 + 150);
  const flat = make({ picture: { width: 400, height: 200 }, camera: { projection: "orthographic", samples: [{ t: 0, position: [0, 0, 5], rotation: [0, 0, 0, 1], unitsHigh: 4 }] } });
  assert.deepEqual(project(flat, flat.camera!.samples[0], [1, 1, -20]), { x: 250, y: 50, depth: 25, state: "seen" });
});

test("export: q and -q are one orientation, and rounding never gives NaN", () => {
  const q: Quat = [0, S45, 0, S45];
  near(angleBetween(q, q.map((v) => -v) as Quat), 0, 1e-5);
  near(angleBetween([0, 0, 0, 1], q), 90, 1e-5);
  assert.ok(Number.isNaN(angleBetween([0, 0, 0, 0], q)));
});

test("export: nothing is read across a gap, a cut, a lost sample or the ends", () => {
  const s = [{ t: 0, at: [0, 0] }, { t: 100, at: [10, 20] }, { t: 200, at: null }, { t: 300, at: [30, 0] }, { t: 900, at: [90, 0] }] as Parameters<typeof placeAt>[0];
  assert.deepEqual(placeAt(s, 50, 150), [5, 10]);
  assert.deepEqual(placeAt(s, 100, 150), [10, 20]);
  for (const t of [-1, 150, 200, 250, 600, 901]) assert.equal(placeAt(s, t, 150), undefined, String(t));
  assert.equal(placeAt(s, 50, 150, [80]), undefined);
  assert.deepEqual(placeAt(s, 0, 150, [80]), [0, 0]);
});

test("export: contradictions are refused with a plain message", () => {
  const track = (id: string, more: object = {}) => ({ id, space: "world", samples: [{ t: 0, at: [0, 0, 0] }], ...more });
  const bad = (value: object, say: RegExp) => assert.throws(() => assertExport(make(value), "Current"), say);
  bad({ tracks: [track("a"), track("a")] }, /two tracks have the id "a"/);
  bad({ tracks: [track("a", { parent: "b" })] }, /parent "b", which is not in it/);
  bad({ tracks: [track("a", { parent: "b" }), track("b", { parent: "a" })] }, /form a loop/);
  bad({ tracks: [track("a", { space: "image" })] }, /needs 2 numbers/);
  bad({ tracks: [track("a", { samples: [{ t: 0, at: null, state: "seen" }] })] }, /without a place/);
  bad({ events: [{ id: "x", t: 0 }, { id: "x", t: 5 }] }, /two events/);
  bad(camera({ rotation: [0, 0, 0, 2] }), /unit quaternion/);
  bad({ camera: camera({}).camera }, /needs "picture"/);
  bad(camera({ fov: undefined }), /needs "fov"/);
  bad({ picture: { width: 10, height: 10, active: { x: 5, y: 0, width: 9, height: 9 } } }, /outside the picture/);
  for (const image of ["../a.png", "/a.png", "C:\\a.png", "c:a.png", "x/../../a.png", "\\\\s\\a.png"]) bad({ frames: [{ t: 0, image }] }, /inside the export's own folder/);
  for (const v of [{ tracks: [track("a", { samples: [{ t: 0, at: [0, 0, 0] }, { t: 0, at: [1, 1, 1] }] })] }, { tracks: [track("a", { samples: [{ t: 0, at: [0, 0, Infinity] }] })] }, { run: "x" }, { version: 2 }]) assert.throws(() => make(v));
});

test("export: a file's pictures lie next to it", async () => {
  const s = await sceneDir();
  await mkdir(join(s.dir, "clip"));
  await writeFile(join(s.dir, "clip", "export.json"), JSON.stringify({ version: 1, kind: "scene-export", frames: [{ t: 0, image: "f/0.png" }] }));
  const e = await loadExport(s.ctx, { file: "clip/export.json" }, "Current");
  assert.equal(e.picturePath(e.frames[0].image).replace(/\\/g, "/"), "clip/f/0.png");
  await assert.rejects(loadExport(s.ctx, { file: "nope.json" }, "Current"), /does not exist/);
});

test("export: values in the way Roblox gives them, studs and Y up", async () => {
  // Written by hand after Roblox's conventions, not exported by Studio. The camera stands 20 studs in front of
  // the origin and 5 high, level, and looks along its own -Z. FieldOfView is vertical: 2 atan(1/2) makes a
  // picture of 720 px cover 20 studs at that distance, so 36 px are one stud.
  const fov = (2 * Math.atan(0.5) * 180) / Math.PI;
  const side = (o: { fov?: number; size?: number }) => {
    const e: SceneExport = exportSchema.parse({
      version: 1, kind: "scene-export", unit: "stud", clock: "round start", source: { app: "Roblox Studio", renderer: "synthetic" },
      coordinates: { up: "+Y", handedness: "right" }, picture: { width: 1280, height: 720 },
      camera: { projection: "perspective", looksAlong: "-Z", fovAxis: "vertical", samples: [0, 100].map((t) => ({ t, position: [0, 5, 20], rotation: [0, 0, 0, 1], fov: o.fov ?? fov })) },
    });
    const at = (x: number, y: number) => project(e, e.camera!.samples[0], [x, y, 0]) as { x: number; y: number };
    const size = o.size ?? 1;
    const track = (id: string, x: number, y: number) => ({ id, space: "image" as const, samples: [0, 100].map((t) => ({ t, at: [at(x, y).x, at(x, y).y] as [number, number] })) });
    return { ...e, tracks: [track("head", 0, 5 * size), track("hand", 1.5 * size, 3 * size), track("sign", -8, 5)] };
  };
  const ref = side({});
  assert.deepEqual(ref.tracks.map((t) => t.samples[0].at!.map(Math.round)), [[640, 360], [694, 432], [352, 360]]);
  const s = await sceneDir();
  const go = (now: SceneExport, more: object = {}) => inspectCamera(s.ctx, cameraSchema.parse({ version: 1, op: "camera", reference: ref, current: now, ...more }));
  assert.equal((await go(side({}), { subject: "head", fixed: ["sign"] })).verdict, "pass");
  // Without the camera's own data, a larger model and a zoom look alike in one point: the answer names both.
  const bare = (e: ReturnType<typeof side>) => ({ ...e, camera: undefined });
  const zoomed = await inspectCamera(s.ctx, cameraSchema.parse({ version: 1, op: "camera", reference: bare(ref), current: bare(side({ size: 1.2 })), subject: "hand" }));
  assert.equal(zoomed.verdict, "fail");
  assert.ok(zoomed.causes.every((c) => c.basis !== "measured"), JSON.stringify(zoomed.causes));
});
