// Where the results of earlier checks are kept: beside the looks of Visual Rewind, in the owner's
// private folder, and apart from them.
//
//   <root>/<project>/_checks/<part>/check-000001-1a2b3c4d.json   one record, never changed afterwards
//                                   check-000001-1a2b3c4d.png    a small picture, when one may be kept
//
// A record holds verdicts, sizes and paint values. It holds no words of the page, no address and no path.
// It says what was seen on that day and approves nothing. The underscore keeps the folder apart from
// every part, whose name cannot start with one.
import { randomBytes } from "node:crypto";
import { lstat, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { sha256 } from "../checks/baseline.js";
import type { CheckContext } from "../checks/page.js";
import { withHistoryLock } from "../history.js";
import { replaceFile } from "../report.js";
import { FIELDS } from "../rewind/spec.js";
import { leftBehind, nameOwner, projectKey, realFolder, storeRoot } from "../rewind/store.js";
import { folderOf, type LoadedPart } from "./part.js";

/** Most records of one part. The oldest one makes room for a new one. */
export const MAX_CHECKPOINTS = 200;
const MAX_JSON = 400_000;
export const MAX_PICTURE = 600_000;
const ID = /^check-\d{6}-[0-9a-f]{8}$/;
const SHA = /^[0-9a-f]{64}$/;

const short = z.string().max(300);
const checkSchema = z
  .object({
    id: z.string().min(1).max(120),
    verdict: z.enum(["pass", "fail", "unknown"]),
    /** Digest of what the check asked. Answers to two different questions are not one series. */
    def: z.string().regex(/^[0-9a-f]{16}$/),
    /** The window and state it was seen under: "800 px, selected". */
    at: short.optional(),
    why: short.optional(),
  })
  .strict();
const recordSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().regex(ID),
    part: z.string().max(60),
    at: z.iso.datetime(),
    label: z.string().max(80),
    /** The part file as it was. */
    digest: z.string().regex(/^[0-9a-f]{32}$/),
    /** Content of the page file, when the page is a file. */
    pageSha: z.string().regex(SHA).optional(),
    browser: z.string().max(60),
    /** Some files of the page did not load. */
    incomplete: z.boolean(),
    /** Digest of which ones. Two records that lack the same files can be held against each other. */
    lost: z.string().regex(/^[0-9a-f]{16}$/).optional(),
    checks: z.array(checkSchema).max(200),
    /** Where the part and the things that must be seen were, for each look: x, y, width, height. */
    boxes: z.record(short, z.record(z.string().max(120), z.tuple([z.number(), z.number(), z.number(), z.number()]))),
    /** Colours and corners of the part as it opens. */
    paint: z.partialRecord(z.enum(FIELDS), z.union([z.string().regex(/^#[0-9a-f]{6}$/), z.number()])),
    picture: z.string().regex(SHA).optional(),
    /** Why there is no picture. */
    noPicture: short.optional(),
    sum: z.string().regex(SHA),
  })
  .strict();
export type Checkpoint = z.output<typeof recordSchema>;
export type CheckpointDraft = Omit<Checkpoint, "schemaVersion" | "id" | "part" | "picture" | "sum">;

const sumOf = ({ sum: _own, ...rest }: Record<string, unknown>): string => sha256(JSON.stringify(rest));
const numberOf = (id: string): number => Number(id.slice(6, 12));

export interface Checkpoints {
  dir: string;
  part: string;
  /** The project folder it belongs to. */
  folder: string;
  notes: string[];
}

/** The records of one part. Nothing is created here without `make`. */
export async function openCheckpoints(ctx: CheckContext, p: LoadedPart, make = false): Promise<Checkpoints> {
  const folder = folderOf(p, ctx.baseDir);
  const root = storeRoot([folder, ctx.baseDir]);
  const project = join(root, projectKey(folder));
  const dir = join(project, "_checks", p.part.component);
  // Asked once the project has its folder and before the part has one: then the note stays right after the first record.
  await realFolder(project, make);
  const notes = await leftBehind(root, projectKey(folder), join("_checks", p.part.component), `Recorded checks of "${p.part.component}"`);
  for (const d of [join(project, "_checks"), dir]) await realFolder(d, make);
  return { dir, part: p.part.component, folder, notes };
}

const idsIn = async (dir: string): Promise<string[]> =>
  (await readdir(dir).catch(() => [] as string[])).flatMap((f) => (f.endsWith(".json") && ID.test(f.slice(0, -5)) ? [f.slice(0, -5)] : [])).sort();

/** A plain file within its limit. A link is never followed. */
async function plainFile(path: string, most: number): Promise<Buffer | undefined> {
  const s = await lstat(path).catch(() => undefined);
  return s?.isFile() && s.size <= most ? readFile(path).catch(() => undefined) : undefined;
}

async function readOne(store: Checkpoints, id: string): Promise<Checkpoint | undefined> {
  try {
    const r = recordSchema.parse(JSON.parse(String(await plainFile(join(store.dir, `${id}.json`), MAX_JSON))));
    return r.id === id && r.part === store.part && r.sum === sumOf(r) ? r : undefined;
  } catch {
    return undefined;
  }
}

/**
 * All records in the order they were made. The number in the name decides, not the clock: two records can
 * have the same time, and a clock can be set back. `broken`: they are there and cannot be used.
 * `gone`: their number was given and they are not there. `missing`: the places of both. Records gone in a
 * row are one place: a single file name can claim a number far ahead, so they are never counted out one by one.
 */
export async function listCheckpoints(store: Checkpoints): Promise<{ records: Checkpoint[]; broken: number; gone: number; missing: { n: number; gone?: number }[] }> {
  const ids = (await idsIn(store.dir)).slice(-MAX_CHECKPOINTS);
  const records = (await Promise.all(ids.map((id) => readOne(store, id)))).filter((r): r is Checkpoint => !!r);
  const read = new Set(records.map((r) => numberOf(r.id)));
  const runs = ids.flatMap((id, i) => {
    const [before, here] = [numberOf(ids[i - 1] ?? id), numberOf(id)];
    return here - before > 1 ? [{ n: before + 1, gone: here - before - 1 }] : [];
  });
  const gone = runs.reduce((sum, r) => sum + r.gone, 0);
  const unread = [...new Set(ids.map(numberOf))].filter((n) => !read.has(n)).map((n) => ({ n }));
  const missing: { n: number; gone?: number }[] = [...unread, ...runs];
  return { records, broken: ids.length - records.length, gone, missing };
}

export async function pictureOf(store: Checkpoints, r: Checkpoint): Promise<Buffer | undefined> {
  const png = r.picture ? await plainFile(join(store.dir, `${r.id}.png`), MAX_PICTURE) : undefined;
  return png && sha256(png) === r.picture ? png : undefined;
}

/** Keep one record. The picture is written first, so that no record names one that is not there. */
export async function addCheckpoint(store: Checkpoints, draft: CheckpointDraft, png?: Buffer): Promise<Checkpoint> {
  await realFolder(store.dir, true);
  await nameOwner(join(store.dir, "..", ".."), store.folder);
  return withHistoryLock(store.dir, async () => {
    const ids = await idsIn(store.dir);
    const id = `check-${String(numberOf(ids.at(-1) ?? "check-000000") + 1).padStart(6, "0")}-${randomBytes(4).toString("hex")}`;
    // Parsed first: what is written is what a later run can read.
    const { sum: _none, ...body } = recordSchema.parse({ ...draft, schemaVersion: 1, id, part: store.part, ...(png ? { picture: sha256(png) } : {}), sum: "0".repeat(64) });
    const record: Checkpoint = { ...body, sum: sumOf(body) };
    if (png) await replaceFile(join(store.dir, `${id}.png`), png);
    await replaceFile(join(store.dir, `${id}.json`), `${JSON.stringify(record)}\n`);
    for (const old of [...ids, id].slice(0, -MAX_CHECKPOINTS)) for (const f of [`${old}.json`, `${old}.png`]) await rm(join(store.dir, f), { force: true });
    return record;
  });
}
