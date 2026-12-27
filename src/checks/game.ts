// The game inspector: a HUD or menu compared from screenshots alone, with an optional layout export.
//
// From pictures it reports distances on the screen and nothing about code. With a Roblox export it can
// also name the instance, say when the parent moved and the child only followed, and work out scale
// and offset from captures at several sizes. The export is a file: nothing talks to Studio.
import { z } from "zod";
import { InputError } from "../capture.js";
import type { RawImage } from "../compare.js";
import { loadInput } from "../inspect.js";
import type { Rect } from "../types.js";
import { readJson } from "./baseline.js";
import { saveEvidence, sideBySide } from "./evidence.js";
import { rectSchema, type CheckContext } from "./page.js";
import { boxLike, colorDistance, paintRegions, type PaintRegion } from "./paint.js";
import { area, edgeError, IDENTITY, iou, round2, summarizeChecks, toRaster, unionOf, type Check, type Mapping, type Verdict } from "./verdict.js";

const num = z.number().finite();
const mapping = z.object({ originX: num, originY: num, pixelsPerUnit: num.positive() }).strict();
const sizeOf = z.object({ x: z.tuple([num, num]), y: z.tuple([num, num]) }).strict();
const nodeSchema = z
  .object({
    id: z.string().min(1).max(200),
    parent: z.string().max(200).nullable(),
    class: z.string().max(80),
    name: z.string().max(200).optional(),
    rect: z.object({ x: num, y: num, w: num.nonnegative(), h: num.nonnegative() }).strict(),
    visible: z.boolean().default(true),
    rotation: num.optional(),
    clips: z.boolean().optional(),
    anchorPoint: z.tuple([num, num]).optional(),
    size: sizeOf.optional(),
    position: sizeOf.optional(),
  })
  .strict();
export const exportSchema = z
  .object({
    version: z.literal(1),
    platform: z.literal("roblox"),
    captureId: z.string().min(1).max(200),
    viewport: z.object({ width: num.positive(), height: num.positive() }).strict(),
    mapping: mapping.default(IDENTITY),
    nodes: z.array(nodeSchema).min(1).max(5000),
  })
  .strict();
export type GameExport = z.infer<typeof exportSchema>;
type GameNode = z.infer<typeof nodeSchema>;

/** So many boxes of a picture are read, the largest first. */
const MOST_BOXES = 400;

/** The boxes of a picture. Letters and other small shapes are regions too: they are left out before the count, not after it. */
function boxesOf(img: RawImage): { boxes: PaintRegion[]; more: boolean } {
  const { regions, truncated } = paintRegions(img, { max: 20_000, minSide: 6 });
  const boxes = regions.filter(boxLike);
  return { boxes: boxes.slice(0, MOST_BOXES), more: truncated || boxes.length > MOST_BOXES };
}

const still = z.object({ image: z.string().min(1), scale: z.number().min(1).max(8).default(1), captureId: z.string().max(200).optional() }).strict();
export const gameSchema = z
  .object({
    version: z.literal(1),
    reference: still,
    current: still.extend({ export: z.string().min(1).optional() }).strict(),
    /** Parts to compare, in image px. Without `current`, the part is looked for by its look. */
    pairs: z.array(z.object({ id: z.string().regex(/^[\w-]{1,60}$/), reference: rectSchema, current: rectSchema.optional(), node: z.string().max(200).optional() }).strict()).max(100).default([]),
    /** Also match clear boxes by themselves. */
    auto: z.boolean().default(true),
    masks: z.array(rectSchema).max(50).default([]),
    /** Allowed difference of an edge, in screen units. */
    tolerance: z.number().min(0).max(200).default(2),
    /** More exports of the same screen at other sizes, to work out scale and offset. */
    samples: z.array(z.string().min(1)).max(12).default([]),
  })
  .strict();
export type GameSpec = z.infer<typeof gameSchema>;

/** Read and check an export: unique ids, known parents, no loops. */
export function parseExport(value: unknown): GameExport {
  const r = exportSchema.safeParse(value);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new InputError(`The game export is not valid: ${i.path.join(".") || "file"}: ${i.message}.`);
  }
  const byId = new Map<string, GameNode>();
  for (const n of r.data.nodes) {
    if (byId.has(n.id)) throw new InputError(`The game export has two nodes with the id "${n.id}". Ids must be unique; names need not be.`);
    byId.set(n.id, n);
  }
  for (const n of r.data.nodes) {
    let steps = 0;
    for (let p = n.parent; p !== null; p = byId.get(p)!.parent) {
      if (!byId.has(p)) throw new InputError(`The node "${n.id}" has the parent "${p}", which is not in the export.`);
      if (++steps > r.data.nodes.length) throw new InputError(`The parents of the node "${n.id}" form a loop.`);
    }
  }
  return r.data;
}

/** Where a node is drawn on the screenshot. The mapping already holds the inset, so it is added once. */
export const nodeBox = (n: GameNode, m: Mapping): Rect | undefined => (n.rect.w > 0 && n.rect.h > 0 ? toRaster({ x: n.rect.x, y: n.rect.y, width: n.rect.w, height: n.rect.h }, m) : undefined);

export interface SizeSample {
  parent: number;
  child: number;
}

/**
 * Scale and offset of `child = parent * scale + offset` from sizes at different parent sizes. Two
 * samples give a guess; a third has to agree, or something else (a constraint) sets the size.
 */
export function inferAxis(samples: readonly SizeSample[], minSpan = 10): { scale: number; offset: number; confirmed: boolean } | { problem: string } {
  const list = [...samples].filter((s) => [s.parent, s.child].every(Number.isFinite) && s.parent > 0 && s.child >= 0).sort((a, b) => a.parent - b.parent);
  const [a, b] = [list[0], list[list.length - 1]];
  if (!a || !b || b.parent - a.parent < minSpan) return { problem: "All captures have about the same parent size. One more at another size tells scale from offset." };
  const scale = (b.child - a.child) / (b.parent - a.parent);
  const offset = a.child - a.parent * scale;
  const bad = list.find((s) => Math.abs(s.parent * scale + offset - s.child) > 1);
  if (bad) return { problem: `At a parent size of ${round2(bad.parent)} the size is ${round2(bad.child)}, not ${round2(bad.parent * scale + offset)}: it does not grow evenly. Look for a size constraint, a layout or automatic size.` };
  return { scale: Math.round(scale * 1e4) / 1e4, offset: round2(offset), confirmed: new Set(list.map((s) => Math.round(s.parent))).size > 2 };
}

export interface GameResult {
  verdict: Verdict;
  unit: string;
  checks: Check[];
  /** What a node's size follows from, when several exports were given. */
  sizes: { node: string; axis: "x" | "y"; rule: string }[];
  evidence: string[];
  notes: string[];
}

interface Pair {
  id: string;
  want: Rect;
  is?: Rect;
  why?: string;
  node?: GameNode;
}

export async function inspectGame(ctx: CheckContext, spec: GameSpec): Promise<GameResult> {
  const ref = await loadInput("Reference image", ctx.readPath(spec.reference.image), spec.reference.scale);
  const cur = await loadInput("Current image", ctx.readPath(spec.current.image), spec.current.scale);
  const notes: string[] = [];
  const sameShape = Math.abs(ref.width / ref.height - cur.width / cur.height) < 0.01;
  // Different resolutions of one shape are compared as shares of the screen; other shapes are not comparable.
  const zoom = cur.width / ref.width;
  if (!sameShape) notes.push(`The screens have different shapes (${ref.width}x${ref.height} and ${cur.width}x${cur.height}), so places cannot be compared directly. Capture the same shape.`);
  const exp = spec.current.export ? parseExport(await readJson(ctx.readPath(spec.current.export), "Game export")) : undefined;
  if (exp) {
    if (spec.current.captureId !== undefined && exp.captureId !== spec.current.captureId) throw new InputError(`The export belongs to the capture "${exp.captureId}", not to "${spec.current.captureId}". Export and screenshot have to be made together.`);
    const covered = toRaster({ x: 0, y: 0, width: exp.viewport.width, height: exp.viewport.height }, { ...exp.mapping, originX: 0, originY: 0 });
    if (Math.abs(covered.width - cur.width) > 2 || Math.abs(covered.height - cur.height) > 2) throw new InputError(`The export describes a ${round2(covered.width)}x${round2(covered.height)} screen; the image is ${cur.width}x${cur.height}. Check pixelsPerUnit and scale.`);
    if (spec.current.captureId === undefined) notes.push("No captureId was given for the screenshot, so nothing proves that it and the export show the same moment.");
  }
  const m = exp?.mapping ?? IDENTITY;
  const unit = exp ? "game UI units" : "screenshot px";
  const seen = boxesOf(cur).boxes;
  const masked = (b: Rect) => spec.masks.some((k) => iou(k, b) > 0 && overlapShare(b, k) > 0.5);

  const pairs: Pair[] = spec.pairs.map((p) => {
    const want = scaleBox(p.reference, zoom);
    const node = p.node === undefined ? undefined : exp?.nodes.find((n) => n.id === p.node);
    if (p.node !== undefined && !node) return { id: p.id, want, why: exp ? `The export has no node "${p.node}".` : "A node was named, but no export was given." };
    if (node) {
      const is = nodeBox(node, m);
      const why = hiddenBy(exp as GameExport, node);
      return is && !why ? { id: p.id, want, is, node } : { id: p.id, want, node, why: why ?? `The node "${node.id}" has no size.` };
    }
    if (p.current) return { id: p.id, want, is: p.current };
    const found = findLike(ref, cur, p.reference, want, seen);
    return typeof found === "string" ? { id: p.id, want, why: found } : { id: p.id, want, is: found };
  });
  const uneven: Check[] = [];
  if (spec.auto) {
    const taken = pairs.flatMap((p) => (p.is ? [p.is] : []));
    const { boxes, more } = boxesOf(ref);
    const wanted = boxes.filter((r) => area(r.box) < 0.95 * ref.width * ref.height);
    // What a mask covers may come and go, so it is not counted.
    const found = matchAlike(wanted.filter((r) => !masked(scaleBox(r.box, zoom))), seen.filter((r) => !masked(r.box)), zoom);
    if (more) uneven.push({ id: "not-compared", verdict: "unknown", detail: `The reference has more than ${MOST_BOXES} boxes, so its smallest ones were not compared. Name them in pairs.` });
    // Another number of alike boxes: something may be missing, covered or repainted. That is not a fit.
    for (const [i, u] of found.uneven.filter((x) => !pairs.some((p) => iou(p.want, scaleBox(x.box, zoom)) > 0.8)).slice(0, 8).entries()) {
      const b = u.box;
      uneven.push({ id: `count-${i + 1}`, verdict: "unknown", detail: `The reference has ${u.reference} box${u.reference > 1 ? "es" : ""} like the one at (${b.x}, ${b.y}), ${b.width}x${b.height}; this screen has ${u.current}. One can be missing, covered or look different.` });
    }
    const auto = found.pairs.filter((a) => !taken.some((t) => iou(t, a.is) > 0.8) && !pairs.some((p) => iou(p.want, a.want) > 0.8));
    const ids = Array.from({ length: auto.length + pairs.length }, (_, i) => `auto-${i + 1}`).filter((id) => !pairs.some((p) => p.id === id));
    pairs.push(...auto.map((a, i) => ({ id: ids[i], ...a })));
  }
  if (!pairs.length && !uneven.length) notes.push("Nothing was compared: no pairs were given and no clear boxes were found.");

  const results = new Map<Pair, Check>();
  const wrong: Pair[] = [];
  const per = m.pixelsPerUnit;
  for (const p of pairs) {
    const name = p.node ? `${p.id} (${p.node.class} ${p.node.id})` : p.id;
    if (!sameShape || !p.is) {
      results.set(p, { id: p.id, verdict: "unknown", detail: p.why ? `${name}: ${p.why}` : `${name}: not compared, the screens have different shapes.` });
      continue;
    }
    if (masked(p.is)) {
      results.set(p, { id: p.id, verdict: "skipped", optional: true, detail: `${name} lies under a mask.` });
      continue;
    }
    const off = edgeError(p.want, p.is) / per;
    // The direction is a word, so the number beside it has no sign.
    const way = (v: number, more: string, less: string) => `${round2(Math.abs(v) / per)} ${v > 0 ? more : less}`;
    const share = (v: number, of: number) => `${round2((v / of) * 100)}% of the screen`;
    const [dx, dy, dw, dh] = [p.is.x - p.want.x, p.is.y - p.want.y, p.is.width - p.want.width, p.is.height - p.want.height];
    const parts = [
      Math.abs(dw) / per > spec.tolerance ? way(dw, "wider", "narrower") : "",
      Math.abs(dh) / per > spec.tolerance ? way(dh, "taller", "shorter") : "",
      Math.abs(dx) / per > spec.tolerance ? `${way(dx, "to the right", "to the left")} (${share(Math.abs(dx), cur.width)})` : "",
      Math.abs(dy) / per > spec.tolerance ? `${way(dy, "down", "up")} (${share(Math.abs(dy), cur.height)})` : "",
    ].filter(Boolean);
    const odd = p.node?.rotation ? " It is rotated, so its box is not its outline." : p.node?.clips ? " It clips its content." : "";
    results.set(p, off <= spec.tolerance ? { id: p.id, verdict: "pass", detail: `${name} fits within ${spec.tolerance} ${unit}.` } : { id: p.id, verdict: "fail", detail: `${name} is ${parts.join(", ") || `off by ${round2(off)}`} (${unit}).${odd}` });
    if (off > spec.tolerance) wrong.push(p);
  }
  // A child that is off by exactly what its parent is off by did not go wrong itself.
  if (exp) {
    for (const p of wrong) {
      const parent = wrong.find((o) => o !== p && o.node && p.node && isAbove(exp, o.node.id, p.node.id));
      if (!parent) continue;
      const rel = (x: Pair) => [x.is!.x - x.want.x, x.is!.y - x.want.y];
      const [a, b] = [rel(p), rel(parent)];
      const near = (v: number) => Math.abs(v) <= spec.tolerance * per;
      if (near(a[0] - b[0]) && near(a[1] - b[1]) && near(p.is!.width - p.want.width) && near(p.is!.height - p.want.height)) {
        results.set(p, { id: p.id, verdict: "skipped", optional: true, detail: `${p.id} only follows ${parent.id}, which is off by the same amount.` });
      }
    }
  }

  const sizes = exp && spec.samples.length ? await axisRules(ctx, exp, spec) : [];
  const evidence: string[] = [];
  if (wrong.length) {
    const boxes = wrong.slice(0, 8).flatMap((p) => [p.want, p.is as Rect]);
    evidence.push(await saveEvidence(ctx.outDir, "game-difference", await sideBySide([{ label: "Now (red), reference place (green)", image: cur, marks: wrong.slice(0, 8).flatMap((p) => [{ box: p.is as Rect, label: p.id }, { box: p.want, color: "#16a34a" }]) }], unionOf(boxes))));
  }
  if (!exp) notes.push("Only pictures were compared. Which instance, script or property causes a difference cannot be told from them.");
  const checks = [...results.values(), ...uneven];
  return { verdict: summarizeChecks(checks).verdict, unit, checks, sizes, evidence, notes };
}

const scaleBox = (b: Rect, z: number): Rect => ({ x: b.x * z, y: b.y * z, width: b.width * z, height: b.height * z });
const overlapShare = (b: Rect, k: Rect): number => (Math.max(0, Math.min(b.x + b.width, k.x + k.width) - Math.max(b.x, k.x)) * Math.max(0, Math.min(b.y + b.height, k.y + k.height) - Math.max(b.y, k.y))) / area(b);

function isAbove(e: GameExport, top: string, node: string): boolean {
  const byId = new Map(e.nodes.map((n) => [n.id, n]));
  for (let p = byId.get(node)?.parent ?? null; p !== null; p = byId.get(p)?.parent ?? null) if (p === top) return true;
  return false;
}

/** Why a node cannot be seen although it is in the export: it or a parent is hidden, or a parent clips it away. */
function hiddenBy(e: GameExport, node: GameNode): string | undefined {
  const byId = new Map(e.nodes.map((n) => [n.id, n]));
  if (!node.visible) return `The node "${node.id}" is not visible.`;
  for (let p = node.parent === null ? undefined : byId.get(node.parent); p; p = p.parent === null ? undefined : byId.get(p.parent)) {
    if (!p.visible) return `It is not visible: its parent "${p.id}" is hidden.`;
    const r = p.rect;
    const n = node.rect;
    if (p.clips && (n.x >= r.x + r.w || n.y >= r.y + r.h || n.x + n.w <= r.x || n.y + n.h <= r.y)) return `It is not visible: its parent "${p.id}" clips it away.`;
  }
  return undefined;
}

/** The one box on the current screen with the look of a reference part, or why there is none. */
function findLike(ref: RawImage, cur: RawImage, part: Rect, want: Rect, seen: readonly PaintRegion[]): Rect | string {
  const i = (Math.min(ref.height - 1, Math.floor(part.y + 2)) * ref.width + Math.min(ref.width - 1, Math.floor(part.x + part.width / 2))) * 4;
  const color = [ref.data[i], ref.data[i + 1], ref.data[i + 2]];
  const cost = (r: PaintRegion) => Math.abs(Math.log(r.box.width / want.width)) + Math.abs(Math.log(r.box.height / want.height)) + Math.hypot(r.box.x - want.x, r.box.y - want.y) / cur.width;
  const fits = seen.filter((r) => colorDistance(r.color, color) <= 20 && cost(r) < 1.2).sort((a, b) => cost(a) - cost(b));
  if (!fits.length) return "nothing like it was found on the current screen. Mark it by hand with `current`.";
  if (fits[1] && cost(fits[1]) - cost(fits[0]) < 0.05) return "two parts look alike, so which one it is stays open. Mark it by hand with `current`.";
  return fits[0].box;
}

/** Boxes of both screens with one fill, matched only when each side has the same number of them. */
function matchAlike(wanted: readonly PaintRegion[], seen: readonly PaintRegion[], zoom: number): { pairs: { want: Rect; is: Rect }[]; uneven: { box: Rect; reference: number; current: number }[] } {
  const out: { want: Rect; is: Rect }[] = [];
  const uneven: { box: Rect; reference: number; current: number }[] = [];
  const done = new Set<PaintRegion>();
  for (const w of wanted) {
    if (done.has(w)) continue;
    const alike = (r: PaintRegion, z: number) => colorDistance(r.color, w.color) <= 14 && Math.abs(Math.log((r.box.width * z) / (w.box.width * zoom))) < 0.4 && Math.abs(Math.log((r.box.height * z) / (w.box.height * zoom))) < 0.4;
    const a = wanted.filter((r) => alike(r, zoom));
    const b = seen.filter((r) => alike(r, 1));
    a.forEach((r) => done.add(r));
    if (a.length !== b.length) {
      uneven.push({ box: w.box, reference: a.length, current: b.length });
      continue;
    }
    const order = (l: PaintRegion[]) => [...l].sort((p, q) => p.box.y - q.box.y || p.box.x - q.box.x);
    const [x, y] = [order(a), order(b)];
    x.forEach((r, i) => out.push({ want: scaleBox(r.box, zoom), is: y[i].box }));
  }
  return { pairs: out, uneven };
}

async function axisRules(ctx: CheckContext, first: GameExport, spec: GameSpec): Promise<GameResult["sizes"]> {
  const all = [first, ...(await Promise.all(spec.samples.map(async (s) => parseExport(await readJson(ctx.readPath(s), "Game export")))))];
  const names = spec.pairs.flatMap((p) => p.node ?? []);
  const out: GameResult["sizes"] = [];
  for (const id of new Set(names)) {
    for (const axis of ["x", "y"] as const) {
      const side = axis === "x" ? "w" : "h";
      const samples = all.flatMap((e) => {
        const n = e.nodes.find((k) => k.id === id);
        const p = e.nodes.find((k) => k.id === n?.parent);
        return n && p ? [{ parent: p.rect[side], child: n.rect[side] }] : [];
      });
      if (samples.length < 2) continue;
      const r = inferAxis(samples);
      const rule = "problem" in r ? r.problem : `${r.scale} of its parent ${r.offset < 0 ? "-" : "+"} ${Math.abs(r.offset)}${r.confirmed ? "" : " (from two sizes only; a third would confirm it)"}`;
      out.push({ node: id, axis, rule });
    }
  }
  return out;
}

