// Visual lock: parts of a page that have to stay as the owner approved them while the rest changes.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { InputError, type CaptureOptions, type CaptureSession } from "../capture.js";
import { loadImage, type RawImage } from "../compare.js";
import { redactUrl } from "../redact.js";
import type { Rect } from "../types.js";
import { propose, readApproved, sha256 } from "./baseline.js";
import { saveEvidence, sideBySide } from "./evidence.js";
import { boxOf, onPage, rectSchema, stepSchema, takeStep, viewportSchema, type CheckContext } from "./page.js";
import { area, edgeError, rasterCrop, round2, summarizeChecks, unionOf, type Check, type Verdict } from "./verdict.js";

const item = z
  .object({
    id: z.string().regex(/^[\w-]{1,60}$/),
    selector: z.string().min(1).max(400),
    /** "geometry": size and place. "pixels": size, place and look. */
    kind: z.enum(["geometry", "pixels"]).default("geometry"),
    /** Allowed difference of each edge, CSS px. */
    tolerance: z.number().min(0).max(100).default(1),
    /** Allowed share of changed pixels, for "pixels". */
    pixelTolerance: z.number().min(0).max(0.5).default(0.002),
    /** Measure the place from this element, not from the window. */
    anchor: z.string().min(1).max(400).optional(),
  })
  .strict();

export const lockSchema = z
  .object({
    version: z.literal(1),
    name: z.string(),
    url: z.string().min(1),
    viewport: viewportSchema,
    colorScheme: z.enum(["light", "dark"]).default("light"),
    /** Steps into the state that is locked. */
    steps: z.array(stepSchema).max(30).default([]),
    items: z.array(item).min(1).max(60),
    /** Areas that change by themselves (a score, a clock), CSS px in the window. */
    masks: z.array(rectSchema).max(50).default([]),
    /** Parts being worked on. A lock that overlaps one still holds; the overlap is pointed out. */
    editable: z.array(z.string().min(1).max(400)).max(30).default([]),
  })
  .strict();
export type LockSpec = z.infer<typeof lockSchema>;

const saved = item.extend({ box: rectSchema, place: z.object({ x: z.number(), y: z.number() }).strict(), file: z.string().regex(/^[0-9a-f]{16}\.png$/).optional() });
const manifestSchema = lockSchema.extend({ kind: z.literal("lock"), revision: z.number(), previous: z.string().nullable(), page: z.string(), items: z.array(saved) }).strict();

export interface LockResult {
  verdict: Verdict;
  mode: "checked" | "proposed";
  checks: Check[];
  revision?: number;
  /** What the owner has to run to approve the proposal. */
  approveWith?: string;
  evidence: string[];
  notes: string[];
}

interface Seen {
  image: RawImage;
  boxes: Map<string, Rect | undefined>;
  counts: Map<string, number>;
  warnings: string[];
}

async function look(ctx: CheckContext, spec: LockSpec, trial: LockTrial = {}): Promise<Seen> {
  const boxes = new Map<string, Rect | undefined>();
  const counts = new Map<string, number>();
  let image: RawImage | undefined;
  const warnings = await onPage({ ...ctx, colorScheme: spec.colorScheme }, { url: spec.url, ...spec.viewport, ...(trial.refuseWrites ? { refuseWrites: trial.refuseWrites } : {}) }, 60_000, spec.steps.length > 0, async (s) => {
    trial.opened?.(s);
    for (const step of spec.steps) await takeStep(s, step);
    await trial.prepare?.(s);
    image = await loadImage((await s.capture({ dom: false })).screenshot);
    for (const sel of new Set([...spec.items.flatMap((i) => [i.selector, ...(i.anchor ? [i.anchor] : [])]), ...spec.editable])) {
      const r = await boxOf(s, sel);
      boxes.set(sel, r.box);
      counts.set(sel, r.count);
    }
  });
  return { image: image as RawImage, boxes, counts, warnings };
}

const cut = (img: RawImage, r: Rect): Promise<Buffer> =>
  sharp(img.data, { raw: { width: img.width, height: img.height, channels: 4 } }).extract({ left: r.x, top: r.y, width: r.width, height: r.height }).png().toBuffer();

/** Check approved locks against a page as it would be with a change (see rewind). Never proposes and saves no picture. */
export interface LockTrial {
  /** Runs on the page once it is in the locked state. */
  prepare?: (s: CaptureSession) => Promise<void>;
  /** Runs before the first step. */
  opened?: (s: CaptureSession) => void;
  /** Refuse what the page sends to its server, and tell. */
  refuseWrites?: CaptureOptions["refuseWrites"];
}

/** The approved lock under a name, as a spec for the same page. Undefined when it is another kind of baseline. */
export function lockFrom(manifest: unknown, url: string): LockSpec | undefined {
  const m = manifestSchema.safeParse(manifest);
  if (!m.success) return undefined;
  const { version, name, viewport, colorScheme, steps, items, masks } = m.data;
  return { version, name, url, viewport, colorScheme, steps, masks, editable: [], items: items.map(({ box: _box, place: _place, file: _file, ...i }) => i) };
}

/** Compare with the approved lock, or, when none exists or `update` is set, propose one from the page as it is. */
export async function visualLock(ctx: CheckContext, spec: LockSpec, update = false, trial?: LockTrial): Promise<LockResult> {
  const approved = await readApproved(ctx.baseDir, spec.name);
  if (trial && !approved) throw new InputError(`The lock ${spec.name} is no longer there.`);
  if (!approved || update) return proposeLock(ctx, spec, approved?.manifest.revision);
  const parsed = manifestSchema.safeParse(approved.manifest);
  if (!parsed.success) throw new InputError(`Baseline ${spec.name} is not a lock this release can read. It was left as it is.`);
  const base = parsed.data;
  // The approved conditions decide, not the ones in the spec: another size or theme is another picture.
  const now = await look(ctx, { ...base, url: spec.url, editable: spec.editable }, trial);
  const checks: Check[] = [];
  const notes = [...now.warnings];
  if (JSON.stringify([base.viewport, base.colorScheme, base.steps]) !== JSON.stringify([spec.viewport, spec.colorScheme, spec.steps])) {
    notes.push(`Checked as approved: ${base.viewport.width}x${base.viewport.height}, ${base.colorScheme}. The spec asks for something else; propose a new lock to change that.`);
  }
  const masks = base.masks;
  const wrong: { was: Rect; is: Rect; file?: string }[] = [];
  for (const i of base.items) {
    const at = now.boxes.get(i.selector);
    const n = now.counts.get(i.selector) ?? 0;
    const put = (verdict: Verdict, detail: string) => checks.push({ id: i.id, verdict, detail });
    if (!at) {
      put("fail", n > 1 ? `${i.selector} now matches ${n} elements, so the locked part is not certain.` : `${i.selector} is ${n ? "no longer visible" : "gone"}.`);
      continue;
    }
    const origin = i.anchor ? now.boxes.get(i.anchor) : { x: 0, y: 0 };
    if (!origin) {
      put("unknown", `Its anchor ${i.anchor} is not visible, so its place cannot be measured.`);
      continue;
    }
    for (const e of spec.editable) {
      const box = now.boxes.get(e);
      if (box && rasterCrop(at, { width: 1e6, height: 1e6 }) && overlapArea(at, box) > 0) notes.push(`${e} is being edited and overlaps the locked ${i.id}. The lock still holds there.`);
    }
    // Compared where it stands, not recentred: a part that moved looks the same when cut out alone.
    const want: Rect = { x: i.place.x + origin.x, y: i.place.y + origin.y, width: i.box.width, height: i.box.height };
    const off = edgeError(want, at);
    if (off > i.tolerance) {
      const dx = round2(at.x - want.x);
      const dy = round2(at.y - want.y);
      const size = Math.abs(at.width - want.width) > i.tolerance || Math.abs(at.height - want.height) > i.tolerance;
      put("fail", size ? `${i.id} is ${round2(at.width)}x${round2(at.height)}, approved ${round2(want.width)}x${round2(want.height)}.` : `${i.id} moved by ${dx} px sideways and ${dy} px down${i.anchor ? `, measured from ${i.anchor}` : ""}.`);
      wrong.push({ was: want, is: at, file: i.file });
      continue;
    }
    if (i.kind === "geometry" || !i.file) {
      put("pass", `${i.id} is where it was approved, within ${i.tolerance} px.`);
      continue;
    }
    const crop = rasterCrop(at, now.image);
    if (!crop) {
      put("unknown", `${i.id} lies outside the window.`);
      continue;
    }
    // The name of the picture is the start of its digest, and the approval covers the name.
    const png = await readFile(join(approved.dir, i.file)).catch(() => undefined);
    if (png && `${sha256(png).slice(0, 16)}.png` !== i.file) {
      put("unknown", `The approved picture of ${i.id} was changed after the approval. Put the approved file back, or lock it again.`);
      continue;
    }
    const before = png && (await loadImage(png).catch(() => undefined));
    if (!before) {
      put("unknown", `The approved picture of ${i.id} is missing or not an image.`);
      continue;
    }
    const { changed, valid } = compareCrop(before, now.image, crop, masks);
    if (valid < 0.2) put("unknown", `Masks cover ${Math.round((1 - valid) * 100)}% of ${i.id}, too much to judge the rest.`);
    else if (changed > i.pixelTolerance) {
      put("fail", `${i.id} looks different: ${(changed * 100).toFixed(1)}% of its pixels changed (${(i.pixelTolerance * 100).toFixed(1)}% allowed).`);
      wrong.push({ was: want, is: at, file: i.file });
    } else put("pass", `${i.id} looks as approved${valid < 1 ? ` (${Math.round(valid * 100)}% of it compared, the rest is masked)` : ""}.`);
  }
  // Asked for, but not what the owner approved: it was not checked, and that has to show.
  for (const i of spec.items) {
    const b = base.items.find((x) => x.id === i.id);
    const same = b && (["selector", "kind", "tolerance", "pixelTolerance", "anchor"] as const).every((k) => b[k] === i[k]);
    if (!same) checks.push({ id: `${i.id}-new`, verdict: "unknown", detail: `${i.id} (${i.selector}) is ${b ? "asked for in another way than" : "not part of what was"} approved in revision ${base.revision}. Propose a new lock to include it.` });
  }
  const evidence: string[] = [];
  for (const w of trial ? [] : wrong.slice(0, 3)) {
    const panels = [{ label: "Now (red), approved place (green)", image: now.image, marks: [{ box: w.is }, { box: w.was, color: "#16a34a" }] }];
    evidence.push(await saveEvidence(ctx.outDir, `lock-${spec.name}-${evidence.length + 1}`, await sideBySide(panels, unionOf([w.was, w.is]))));
  }
  return { verdict: summarizeChecks(checks).verdict, mode: "checked", checks, revision: base.revision, evidence, notes: [...new Set(notes)] };
}

const overlapArea = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Share of changed pixels among those not masked, and the share that is not masked. */
function compareCrop(before: RawImage, now: RawImage, at: Rect, masks: readonly Rect[]): { changed: number; valid: number } {
  let changed = 0;
  let valid = 0;
  const w = Math.min(before.width, at.width);
  const h = Math.min(before.height, at.height);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [px, py] = [at.x + x, at.y + y];
      if (masks.some((m) => px >= m.x && py >= m.y && px < m.x + m.width && py < m.y + m.height)) continue;
      valid++;
      const i = (y * before.width + x) * 4;
      const j = (py * now.width + px) * 4;
      if (Math.abs(before.data[i] - now.data[j]) + Math.abs(before.data[i + 1] - now.data[j + 1]) + Math.abs(before.data[i + 2] - now.data[j + 2]) > 30) changed++;
    }
  }
  return { changed: valid ? changed / valid : 0, valid: w * h ? valid / (w * h) : 0 };
}

async function proposeLock(ctx: CheckContext, spec: LockSpec, revision: number | undefined): Promise<LockResult> {
  const now = await look(ctx, spec);
  const checks: Check[] = [];
  const files = new Map<string, Buffer>();
  const items: z.infer<typeof saved>[] = [];
  for (const i of spec.items) {
    const box = now.boxes.get(i.selector);
    const origin = i.anchor ? now.boxes.get(i.anchor) : { x: 0, y: 0 };
    if (!box || !origin) {
      const [sel, n] = box ? [i.anchor as string, now.counts.get(i.anchor as string) ?? 0] : [i.selector, now.counts.get(i.selector) ?? 0];
      throw new InputError(`${sel} ${n > 1 ? `matches ${n} elements` : "is not visible"}. A lock needs exactly one visible element.`);
    }
    let file: string | undefined;
    if (i.kind === "pixels") {
      const crop = rasterCrop(box, now.image);
      if (!crop || area(crop) < 0.9 * area(box)) throw new InputError(`${i.selector} is partly outside the ${spec.viewport.width}x${spec.viewport.height} window, so its look cannot be locked.`);
      const png = await cut(now.image, crop);
      file = `${sha256(png).slice(0, 16)}.png`;
      files.set(file, png);
    }
    items.push({ ...i, box, place: { x: box.x - origin.x, y: box.y - origin.y }, ...(file ? { file } : {}) });
    checks.push({ id: i.id, verdict: "unknown", detail: `Proposed as it is now: ${round2(box.width)}x${round2(box.height)} at (${round2(box.x)}, ${round2(box.y)}).` });
  }
  const { url, editable: _editing, ...rest } = spec;
  await propose(ctx.baseDir, ctx.outDir, { ...rest, items, url: redactUrl(url), editable: [], kind: "lock", page: sha256(now.image.data).slice(0, 16) }, files);
  const evidence = [
    await saveEvidence(ctx.outDir, `lock-${spec.name}-proposal`, await sideBySide([{ label: `Proposed lock "${spec.name}"`, image: now.image, marks: items.map((i) => ({ box: i.box, label: i.id })) }], { x: 0, y: 0, ...spec.viewport }, 0)),
  ];
  return {
    verdict: "unknown",
    mode: "proposed",
    checks,
    ...(revision !== undefined ? { revision } : {}),
    approveWith: `design-inspector approve ${spec.name}`,
    evidence,
    notes: [...now.warnings, `${revision ? `Revision ${revision} stays in force` : "Nothing is locked yet"}: the owner has to look at the picture and approve it.`],
  };
}
