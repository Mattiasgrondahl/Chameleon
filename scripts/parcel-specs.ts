// The specs that compare two runs of examples/scene/parcel_run.py. Boxes, points and events come from the
// JSON files next to the pictures: this is how an export of your own scene would be turned into specs.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { exportSchema, project, type SceneExport } from "../src/scene/export.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = async (...path: string[]) => JSON.parse(await readFile(join(...path), "utf8")) as Json;

export const VIEWS = ["front", "side", "oblique"] as const;

/** One picture per view. The nominal scale is declared: a camera that was zoomed does not say so itself. */
export async function modelViews(root: string, ref: string, cur: string, set = "views-torso", names: readonly string[] = VIEWS): Promise<Json[]> {
  const [r, c] = [await read(root, ref, set, "views.json"), await read(root, cur, set, "views.json")];
  const of = (side: Json, id: string) => (side.views as Json[]).find((v) => v.id === id)!;
  return names.map((id) => ({
    id,
    projection: "orthographic",
    yaw: of(r, id).yaw,
    pixelsPerUnit: of(r, id).nominalPixelsPerUnit,
    reference: { image: `${ref}/${set}/${of(r, id).image}` },
    current: { image: `${cur}/${set}/${of(c, id).image}` },
  }));
}

/** Where the parcel stands in the picture after the contact: the ring comes from there. */
function emitter(e: SceneExport): { x: number; y: number } {
  const t = e.events.find((v) => v.id === "parcel-contact")!.t;
  const at = e.tracks.find((v) => v.id === "parcel")!.samples.find((s) => s.t === t)!.at!;
  const p = project(e, e.camera!.samples.find((s) => s.t === t)!, at as [number, number, number]);
  if (!p || !("x" in p)) throw new Error("The parcel is behind the camera.");
  return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
}

const JOINTS = { pelvis: "pelvis", chest: "waist", hipL: "hip-L", kneeL: "knee-L", ankleL: "ankle-L", heelL: "heel-L", toeL: "toe-L", hipR: "hip-R", kneeR: "knee-R", ankleR: "ankle-R", heelR: "heel-R", toeR: "toe-R", shoulderR: "shoulder", elbowR: "elbow", wristR: "wrist", handR: "hand" };

/** Shape, light and surfaces. */
export async function stillSpecs(root: string, ref: string, cur: string): Promise<Record<string, Json>> {
  const [still, now] = [await read(root, ref, "still", "regions.json"), await read(root, cur, "still", "regions.json")];
  const [board, boardNow] = [await read(root, ref, "material", "regions.json"), await read(root, cur, "material", "regions.json")];
  const box = (v: Json) => ({ x: v.x, y: v.y, width: v.width, height: v.height });
  const patch = (id: string, name: string, role: string) => (still.regions[name] && now.regions[name] ? [{ id, role, reference: box(still.regions[name]), current: box(now.regions[name]) }] : []);
  const surface = (dir: string, r: Json, key: string) => ({ image: `${dir}/material/${r.images[key].image}`, swatch: box(r.regions.swatch), card: box(r.regions.card), ball: box(r.regions.parcelBall), control: box(r.regions.controlBall), pxPerUnit: r.pixelsPerUnit });
  const chip = (dir: string, r: Json) => ({ image: `${dir}/material/${r.images.a.image}`, swatch: box(r.regions.paint), card: box(r.regions.card) });
  return {
    model: { version: 1, op: "model", subject: "torso", views: await modelViews(root, ref, cur), confirm: ["oblique"] },
    light: {
      version: 1, op: "light", display: "srgb",
      reference: { image: `${ref}/still/beauty.png` }, current: { image: `${cur}/still/beauty.png` },
      patches: [...patch("card", "card", "neutral"), ...patch("lit-floor", "floorLit", "lit"), ...patch("shaded-floor", "floorShaded", "shade"), ...patch("torso", "torso", "subject"), ...patch("sky", "background", "background")],
      shadow: { reference: { contact: still.shadow.contact, tip: still.shadow.tip }, current: { contact: now.shadow.contact, tip: now.shadow.tip } },
    },
    material: { version: 1, op: "material", display: "srgb", setups: ["a", "b"].map((id) => ({ id, reference: surface(ref, board, id), current: surface(cur, boardNow, id) })) },
    paint: { version: 1, op: "material", display: "srgb", setups: [{ id: "chip", reference: chip(ref, board), current: chip(cur, boardNow) }] },
  };
}

/** Everything that moves. The clip takes Blender the longest to draw. */
export async function clipSpecs(root: string, ref: string, cur: string): Promise<Record<string, Json>> {
  const [a, b] = await Promise.all([ref, cur].map(async (d) => exportSchema.parse(await read(root, d, "clip", "export.json"))));
  const sides = { reference: { file: `${ref}/clip/export.json` }, current: { file: `${cur}/clip/export.json` } };
  const plant = a.events.find((e) => e.id === "foot-plant")!.t;
  const release = a.events.find((e) => e.id === "hand-release")!.t;
  const range = (id: string) => a.tracks.find((t) => t.id === id)!.samples;
  return {
    camera: { version: 1, op: "camera", ...sides, fixed: ["marker-a-px", "marker-b-px", "pole-top-px"], verify: [{ image: "marker-a-px", world: "marker-a" }, { image: "marker-b-px", world: "marker-b" }] },
    animation: { version: 1, op: "animation", ...sides, roles: JOINTS, body: ["hipL", "kneeL", "ankleL"], contacts: [{ role: "heelR", from: plant, to: range("heel-R").at(-1)!.t }], hold: [{ hand: "handR", object: "handle", from: 0, to: release }], tolerances: { place: 0.05 } },
    vfx: { version: 1, op: "vfx", subject: "contact ring", pass: "alpha", event: "parcel-contact", emitter: { reference: emitter(a), current: emitter(b) }, reference: { runs: [{ seed: a.source.seed, side: sides.reference }] }, current: { runs: [{ seed: b.source.seed, side: sides.current }] } },
    timeline: { version: 1, op: "timeline", ...sides, relations: [["foot-plant", "hand-release"], ["hand-release", "parcel-contact"], ["parcel-contact", "spark-onset"], ["parcel-contact", "camera-settle"]].map(([from, to]) => ({ id: `${from}_${to}`, from, to, toleranceMs: 20 })) },
  };
}

export const parcelSpecs = async (root: string, ref: string, cur: string): Promise<Record<string, Json>> => ({ ...(await stillSpecs(root, ref, cur)), ...(await clipSpecs(root, ref, cur)) });
