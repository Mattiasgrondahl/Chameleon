// The scene export: one side (the reference or the current scene) as plain data. A script in Blender, in
// Roblox Studio or by hand writes it; this tool only reads it. Docs: docs/SCENES.md.
//
// Nothing in it is executed, and nothing is guessed: what is missing stays unknown, and a value that was
// hidden, outside the picture or lost says so.
import { dirname, isAbsolute, join } from "node:path";
import { z } from "zod";
import { InputError, plainText } from "../capture.js";
import { readJson } from "../checks/baseline.js";
import type { CheckContext } from "../checks/page.js";
import { rectSchema } from "../checks/page.js";
import { finite, idSchema, unitSchema } from "./common.js";

const vec2 = z.tuple([finite, finite]);
const vec3 = z.tuple([finite, finite, finite]);
const quat = z.tuple([finite, finite, finite, finite]);
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
/** x, y, z, w. */
export type Quat = [number, number, number, number];

const time = finite;
const rising = (list: readonly { t: number }[]) => list.every((p, i) => i === 0 || p.t > list[i - 1].t);
const RISING = "times must strictly increase, with no time twice";

/** Where a point is in the sense of the camera: seen, behind something, outside the picture, or not found. */
export const STATES = ["seen", "hidden", "outside", "lost"] as const;

const sampleSchema = z
  .object({
    t: time,
    /** Null when the place is not known. Never write the origin for a point that was not found. */
    at: z.union([vec2, vec3, z.null()]),
    state: z.enum(STATES).optional(),
    /** How far the place itself may be off, in the unit of the track. */
    error: finite.nonnegative().optional(),
  })
  .strict();

const trackSchema = z
  .object({
    id: idSchema,
    /** image: px from the top left corner, y down. world: scene units, 3 numbers. */
    space: z.enum(["image", "world"]),
    parent: idSchema.nullable().optional(),
    samples: z.array(sampleSchema).min(1).max(4000).refine(rising, RISING),
  })
  .strict();
export type Track = z.infer<typeof trackSchema>;
export type Sample = Track["samples"][number];

const cameraSchema = z
  .object({
    projection: z.enum(["perspective", "orthographic"]),
    /** The direction the camera looks in its own space. Blender, glTF and Roblox: -Z. Its up is +Y. */
    looksAlong: z.enum(["-Z", "+Z"]).default("-Z"),
    /** Which side of the picture the angle spans. Roblox's FieldOfView is vertical. */
    fovAxis: z.enum(["vertical", "horizontal"]).default("vertical"),
    samples: z
      .array(
        z
          .object({
            t: time,
            position: vec3,
            rotation: quat,
            /** Perspective: the angle of view in degrees along `fovAxis`. */
            fov: finite.gt(0).lt(179).optional(),
            /** Orthographic: how many scene units fit into the picture's height. */
            unitsHigh: finite.positive().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(4000)
      .refine(rising, RISING),
  })
  .strict();
export type CameraTrack = z.infer<typeof cameraSchema>;

const eventSchema = z.object({ id: idSchema, t: time, error: finite.nonnegative().optional() }).strict();
const relative = z.string().min(1).max(400).refine((p) => plainText(p) === p, "a file name cannot hold control characters");
const frameSchema = z.object({ t: time, image: relative, /** The same moment without the effect. */ clean: relative.optional(), /** The effect or the subject alone, on transparent ground. */ mask: relative.optional() }).strict();
export type SceneFrameFile = z.infer<typeof frameSchema>;

export const exportSchema = z
  .object({
    version: z.literal(1),
    kind: z.literal("scene-export"),
    /** Who made it and with what settings. Shown to people, never acted on. */
    source: z
      .object({
        app: z.string().max(60).optional(),
        appVersion: z.string().max(60).optional(),
        renderer: z.string().max(60).optional(),
        seed: z.number().int().optional(),
        samples: z.number().int().positive().optional(),
        /** How the pictures were made ready for a screen: "srgb" for the plain curve. */
        display: z.string().max(60).optional(),
      })
      .strict()
      .default({}),
    unit: unitSchema.default("unit"),
    coordinates: z.object({ up: z.enum(["+Y", "+Z"]), handedness: z.enum(["right", "left"]) }).strict().default({ up: "+Y", handedness: "right" }),
    picture: z.object({ width: z.number().int().positive().max(20_000), height: z.number().int().positive().max(20_000), /** The picture without its bars. */ active: rectSchema.optional(), /** Width of a pixel over its height. */ pixelAspect: finite.positive().default(1) }).strict().optional(),
    /** What happens at t = 0, in ms. Null when it is not known: then only times within one side compare. */
    clock: z.string().min(1).max(60).nullable().default(null),
    camera: cameraSchema.optional(),
    /** Times at which a new shot starts. Nothing is drawn across them. */
    cuts: z.array(time).max(200).default([]),
    /** Height of the floor along `up`, in scene units. */
    floor: finite.optional(),
    tracks: z.array(trackSchema).max(200).default([]),
    events: z.array(eventSchema).max(200).default([]),
    frames: z.array(frameSchema).max(2000).refine(rising, RISING).default([]),
  })
  .strict();
export type SceneExport = z.infer<typeof exportSchema>;

/** One side of a comparison: the export itself, or the file it is in. */
export const sideSchema = z.union([z.object({ file: z.string().min(1).max(400) }).strict(), exportSchema]);
export type Side = z.input<typeof sideSchema>;

export interface LoadedExport extends SceneExport {
  /** Turns a picture path of this export into one the caller may read. */
  picturePath: (p: string) => string;
}

/** Read and check one side. Pictures named in a file lie in or under the folder of that file. */
export async function loadExport(ctx: Pick<CheckContext, "readPath">, side: z.output<typeof sideSchema>, label: string): Promise<LoadedExport> {
  const fromFile = "file" in side;
  const value = fromFile ? await readJson(ctx.readPath(side.file), `${label} export`) : side;
  const r = exportSchema.safeParse(value);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new InputError(`The ${label.toLowerCase()} export is not valid: ${i.path.join(".") || "file"}: ${i.message.slice(0, 300)}.`);
  }
  assertExport(r.data, label);
  const folder = fromFile ? dirname(side.file) : "";
  return { ...r.data, picturePath: (p) => join(folder, p) };
}

/** What a schema cannot say: unique names, known parents, the numbers a track's space needs. */
export function assertExport(e: SceneExport, label: string): void {
  const bad = (why: string): never => {
    throw new InputError(`The ${label.toLowerCase()} export is not valid: ${why}`);
  };
  const byId = new Map<string, Track>();
  for (const t of e.tracks) {
    if (byId.has(t.id)) bad(`two tracks have the id "${t.id}".`);
    byId.set(t.id, t);
    const size = t.space === "world" ? 3 : 2;
    for (const s of t.samples) {
      if (s.at && s.at.length !== size) bad(`the track "${t.id}" is in ${t.space} space, so each place needs ${size} numbers.`);
      if (!s.at && s.state === "seen") bad(`the track "${t.id}" says "seen" at ${s.t} ms without a place.`);
    }
  }
  for (const t of e.tracks) {
    let steps = 0;
    for (let p = t.parent; p !== null && p !== undefined; p = byId.get(p)!.parent) {
      if (!byId.has(p)) bad(`the track "${t.id}" has the parent "${p}", which is not in it.`);
      if (++steps > e.tracks.length) bad(`the parents of "${t.id}" form a loop.`);
    }
  }
  const events = new Set<string>();
  for (const v of e.events) {
    if (events.has(v.id)) bad(`two events have the id "${v.id}".`);
    events.add(v.id);
  }
  if (e.camera) {
    if (!e.picture) bad(`a camera needs "picture" with its width and height.`);
    for (const s of e.camera.samples) {
      if (Math.abs(Math.hypot(...s.rotation) - 1) > 0.01) bad(`the camera rotation at ${s.t} ms is not a unit quaternion (x, y, z, w).`);
      if (e.camera.projection === "perspective" ? s.fov === undefined : s.unitsHigh === undefined) bad(`the camera at ${s.t} ms needs ${e.camera.projection === "perspective" ? '"fov"' : '"unitsHigh"'}.`);
    }
  }
  const a = e.picture?.active;
  if (a && (a.x < 0 || a.y < 0 || a.x + a.width > e.picture!.width || a.y + a.height > e.picture!.height)) bad(`"picture.active" lies outside the picture.`);
  for (const f of e.frames) {
    for (const p of [f.image, f.clean, f.mask]) {
      if (p && (isAbsolute(p) || /^[a-z]:/i.test(p) || /^[\\/]/.test(p) || p.split(/[\\/]+/).includes(".."))) bad(`"${p}" has to be a path inside the export's own folder.`);
    }
  }
}

export const trackOf = (e: SceneExport, id: string): Track | undefined => e.tracks.find((t) => t.id === id);

/** Is there a cut after `a` and at or before `b`? */
export const cutBetween = (cuts: readonly number[], a: number, b: number): boolean => cuts.some((c) => c > a && c <= b);

/**
 * The place at `t`, straight between two neighbouring samples. Undefined outside them, across a sample
 * without a place, across a cut and across a gap longer than `maxGapMs`.
 */
export function placeAt(samples: readonly Sample[], t: number, maxGapMs: number, cuts: readonly number[] = []): number[] | undefined {
  let lo = 0;
  let hi = samples.length - 1;
  if (hi < 0 || t < samples[0].t || t > samples[hi].t) return undefined;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  const b = samples[lo];
  if (b.t === t) return b.at ?? undefined;
  const a = samples[lo - 1];
  if (!a.at || !b.at || b.t - a.t > maxGapMs || cutBetween(cuts, a.t, b.t)) return undefined;
  const k = (t - a.t) / (b.t - a.t);
  return a.at.map((v, i) => v + ((b.at as number[])[i] - v) * k);
}

// ---- The camera ----------------------------------------------------------------------------------

/** Turn a vector by a unit quaternion. */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const [tx, ty, tz] = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}

/** The angle between two orientations in degrees. q and -q are the same orientation. */
export function angleBetween(a: Quat, b: Quat): number {
  const norm = Math.hypot(...a) * Math.hypot(...b);
  if (!(norm > 0)) return NaN;
  const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) / norm);
  return (2 * Math.acos(dot) * 180) / Math.PI;
}

/** Picture pixels per scene unit at distance 1 (perspective), along the picture's height. */
export function focalPx(fovDegrees: number, axis: "vertical" | "horizontal", picture: { width: number; height: number; pixelAspect?: number }): number {
  const half = Math.tan((fovDegrees * Math.PI) / 360);
  // A pixel that is wider than high covers more of the scene: measured in pixel heights, the picture is wider.
  return axis === "vertical" ? picture.height / 2 / half : (picture.width * (picture.pixelAspect ?? 1)) / 2 / half;
}

export type Projected = { x: number; y: number; depth: number; state: "seen" | "outside" } | { state: "behind" };

/** Where a world point falls in the picture (px, y down). A point at or behind the camera has no place in it. */
export function project(e: Pick<SceneExport, "camera" | "picture" | "coordinates">, s: CameraTrack["samples"][number], world: Vec3): Projected | undefined {
  if (!e.camera || !e.picture) return undefined;
  const { width, height, pixelAspect } = e.picture;
  const [qx, qy, qz, qw] = s.rotation;
  const local = rotate([-qx, -qy, -qz, qw], [world[0] - s.position[0], world[1] - s.position[1], world[2] - s.position[2]]);
  const depth = e.camera.looksAlong === "-Z" ? -local[2] : local[2];
  if (!(depth > 1e-9)) return { state: "behind" };
  const scale = e.camera.projection === "perspective" ? focalPx(s.fov as number, e.camera.fovAxis, e.picture) / depth : height / (s.unitsHigh as number);
  // Looking along +Z with +Y up, +X is on the right in a left-handed space and on the left in a right-handed one.
  const toRight = (e.camera.looksAlong === "-Z") === (e.coordinates.handedness === "right") ? local[0] : -local[0];
  const x = width / 2 + (toRight * scale) / pixelAspect;
  const y = height / 2 - local[1] * scale;
  return { x, y, depth, state: x >= 0 && y >= 0 && x <= width && y <= height ? "seen" : "outside" };
}
