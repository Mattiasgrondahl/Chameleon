// Small pictures that back up a result, and the folder they live in.
//
// Results carry an id, not an image: the agent (or the person) asks for the one picture that matters.
// Ids are plain names inside the report's own evidence folder, never paths.
import { AsyncLocalStorage } from "node:async_hooks";
import { lstat, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { RawImage } from "../compare.js";
import { InputError } from "../capture.js";
import { ensureOutDir, escapeHtml, replaceFile } from "../report.js";
import type { Rect } from "../types.js";
import { rasterCrop } from "./verdict.js";

const DIR = "evidence";
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Older pictures are removed beyond these limits. */
const KEEP_FILES = 80;
const KEEP_BYTES = 60_000_000;
/** A picture is shrunk to this size, so one request never returns a huge image. */
const MAX_SIDE = 1600;
/** Which check drew each picture. It lies beside the folder, which holds pictures only. */
const OWNERS = "evidence-owners.json";

/** The ids saved while one check runs. */
const drawn = new AsyncLocalStorage<Set<string>>();

export const evidenceId = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "picture";

/** Save a PNG under an id (a later one with the same id replaces it) and drop the oldest beyond the limits. */
export async function saveEvidence(outDir: string, name: string, png: Buffer): Promise<string> {
  const id = evidenceId(name);
  await ensureOutDir(outDir);
  const dir = join(outDir, DIR);
  await mkdir(dir, { recursive: true });
  if ((await lstat(dir)).isSymbolicLink()) throw new InputError(`Refused to write pictures: ${dir} is a link. Remove it.`);
  await replaceFile(join(dir, `${id}.png`), png);
  drawn.getStore()?.add(id);
  const files = await Promise.all(
    (await readdir(dir)).filter((f) => f.endsWith(".png")).map(async (f) => ({ f, s: await stat(join(dir, f)).catch(() => undefined) })),
  );
  let bytes = 0;
  const newest = files.filter((x) => x.s).sort((a, b) => b.s!.mtimeMs - a.s!.mtimeMs);
  for (const [i, x] of newest.entries()) {
    bytes += x.s!.size;
    if (i >= KEEP_FILES || bytes > KEEP_BYTES) await rm(join(dir, x.f), { force: true }).catch(() => undefined);
  }
  return id;
}

/**
 * Run one check. Pictures that an earlier run of it drew and this answer does not have are removed, so
 * that an old picture is never taken for one of the new answer. Only pictures that are written down as
 * drawn by the same check go. `answered` says what a run answered; a run that failed or only asked for
 * something has no answer, and removes nothing: what it drew is written down for `asked`.
 */
export async function replacingPictures<T>(outDir: string, asked: string, run: () => Promise<T>, answered: (result: T) => { check: string; evidence: readonly string[] } | undefined): Promise<T> {
  const made = new Set<string>();
  let answer: { check: string; evidence: readonly string[] } | undefined;
  try {
    const result = await drawn.run(made, run);
    answer = answered(result);
    return result;
  } finally {
    // Keeping the list must not replace the result, or the error, of the check itself.
    await handOver(outDir, made, asked, answer).catch(() => undefined);
  }
}

async function handOver(outDir: string, made: ReadonlySet<string>, asked: string, answer: { check: string; evidence: readonly string[] } | undefined): Promise<void> {
  const list = join(outDir, OWNERS);
  const known = (await lstat(list).catch(() => undefined))?.isFile();
  if (!made.size && (!known || !answer)) return;
  const owners = new Map<string, string[]>();
  try {
    const read: unknown = known ? JSON.parse(await readFile(list, "utf8")) : {};
    // The file lies in the project, so only plain ids are taken from it: never a path.
    for (const [check, ids] of Object.entries(read ?? {})) if (Array.isArray(ids)) owners.set(check, ids.filter((x): x is string => typeof x === "string" && ID.test(x)));
  } catch {
    // Not readable: nothing is known about older pictures, so none is removed.
  }
  // A picture belongs to whoever drew it last.
  for (const [check, ids] of owners) owners.set(check, ids.filter((x) => !made.has(x)));
  const dir = join(outDir, DIR);
  const isFolder = await lstat(dir).then((s) => s.isDirectory(), () => false);
  const here = new Set(isFolder ? await readdir(dir) : []);
  if (answer) {
    const keep = new Set([...made, ...answer.evidence]);
    const left = [...made];
    for (const id of owners.get(answer.check) ?? []) {
      // One that cannot be removed now stays on the list for the next run.
      const stays = keep.has(id) || (here.has(`${id}.png`) && !(await rm(join(dir, `${id}.png`), { force: true }).then(() => true, () => false)));
      if (stays) left.push(id);
      else here.delete(`${id}.png`);
    }
    owners.set(answer.check, left);
  } else if (made.size) owners.set(asked, [...(owners.get(asked) ?? []), ...made]);
  const rest = [...owners].map(([check, ids]) => [check, [...new Set(ids)].filter((x) => here.has(`${x}.png`))] as const).filter(([, ids]) => ids.length);
  await replaceFile(list, JSON.stringify(Object.fromEntries(rest)));
}

export async function readEvidence(outDir: string, id: string): Promise<Buffer> {
  if (!ID.test(id)) throw new InputError(`"${id.slice(0, 80)}" is not an evidence id.`);
  const file = join(outDir, DIR, `${id}.png`);
  const info = await lstat(file).catch(() => undefined);
  if (!info?.isFile() || (await lstat(join(outDir, DIR))).isSymbolicLink()) {
    throw new InputError(`No picture "${id}". It was never made, or a newer check replaced it: run the check again.`);
  }
  return readFile(file);
}

export interface Panel {
  label: string;
  image: RawImage;
  /** Boxes to outline, in the image's pixels. */
  marks?: { box: Rect; color?: string; label?: string }[];
}

const LABEL = 26;
const GAP = 12;

/**
 * The same crop of several images, next to each other (under each other when wide), at one scale. The
 * crop is one box for all panels, so a size or place difference shows; no panel is fitted to its content.
 */
export async function sideBySide(panels: readonly Panel[], crop: Rect, pad = 24): Promise<Buffer> {
  const canvas = { width: Math.max(...panels.map((p) => p.image.width)), height: Math.max(...panels.map((p) => p.image.height)) };
  const box = rasterCrop({ x: crop.x - pad, y: crop.y - pad, width: crop.width + 2 * pad, height: crop.height + 2 * pad }, canvas) ?? { x: 0, y: 0, ...canvas };
  const across = box.width <= box.height * 1.4;
  const cells = panels.length;
  const total = across ? { w: box.width * cells + GAP * (cells - 1), h: box.height + LABEL } : { w: box.width, h: (box.height + LABEL) * cells + GAP * (cells - 1) };
  // Small crops are enlarged in whole steps, so pixels stay pixels.
  const zoom = Math.max(1, Math.min(3, Math.floor(Math.min(1200 / total.w, 900 / total.h))));
  const width = Math.max(200, across ? box.width * zoom * cells + GAP * (cells - 1) : box.width * zoom);
  const height = across ? box.height * zoom + LABEL : (box.height * zoom + LABEL) * cells + GAP * (cells - 1);
  const layers: { input: Buffer; left: number; top: number }[] = [];
  for (const [i, p] of panels.entries()) {
    const left = across ? i * (box.width * zoom + GAP) : 0;
    const top = across ? 0 : i * (box.height * zoom + LABEL + GAP);
    const r = rasterCrop(box, p.image);
    if (r) {
      const part = await sharp(p.image.data, { raw: { width: p.image.width, height: p.image.height, channels: 4 } })
        .extract({ left: r.x, top: r.y, width: r.width, height: r.height })
        .resize(r.width * zoom, r.height * zoom, { kernel: "nearest" })
        .png()
        .toBuffer();
      layers.push({ input: part, left: left + (r.x - box.x) * zoom, top: top + LABEL + (r.y - box.y) * zoom });
    }
    layers.push({ input: overlay(p, box, zoom), left, top });
  }
  const png = await sharp({ create: { width, height, channels: 3, background: "#f3f4f6" } }).composite(layers).png().toBuffer();
  if (Math.max(width, height) <= MAX_SIDE) return png;
  return sharp(png).resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside" }).png().toBuffer();
}

/** The label and the outlines of one panel. Text goes through escapeHtml: selectors come from the page. */
function overlay(p: Panel, box: Rect, zoom: number): Buffer {
  const w = Math.max(200, box.width * zoom);
  const h = box.height * zoom + LABEL;
  const marks = (p.marks ?? []).map((m) => {
    const x = (m.box.x - box.x) * zoom;
    const y = (m.box.y - box.y) * zoom + LABEL;
    const c = m.color ?? "#e11d48";
    // Beside the box, so the part stays readable; inside only when there is room on neither side.
    const under = y + m.box.height * zoom;
    const at = y - LABEL >= 14 ? y - 3 : under + 14 <= h ? under + 12 : y + 13;
    const text = m.label ? `<text x="${x + 3}" y="${at}" font-family="sans-serif" font-size="12" font-weight="bold" fill="#fff" stroke="${c}" stroke-width="3" paint-order="stroke">${escapeHtml(m.label)}</text>` : "";
    return `<rect x="${x + 1}" y="${y + 1}" width="${Math.max(1, m.box.width * zoom - 2)}" height="${Math.max(1, m.box.height * zoom - 2)}" fill="none" stroke="${c}" stroke-width="2"/>${text}`;
  });
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${LABEL}" fill="#111827"/>` +
      `<text x="8" y="18" font-family="sans-serif" font-size="13" fill="#fff">${escapeHtml(p.label)}</text>${marks.join("")}</svg>`,
  );
}
