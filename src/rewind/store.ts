// Where saved looks are kept: a folder of the user's own, outside every project.
//
//   <root>/<project>/<component>/records/<id>.json   one look, never changed after it is written
//                               /images/<sha256>.png  pictures, named by their content
//                               /plans/<id>.json      a passed preview: the plan and what today's page was like
//                               /index.json           the order, and which records there should be
//
// A picture is written before the record that names it, and the record before the index, each to a
// temp file that is moved into place. So a crash leaves a file too many, never a record without its
// picture. The records are the truth: an index that is missing or broken is made again from them.
import { randomBytes } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { InputError } from "../capture.js";
import { sha256 } from "../checks/baseline.js";
import { rectSchema, viewportSchema } from "../checks/page.js";
import { withHistoryLock } from "../history.js";
import { replaceFile, sweepLeftovers } from "../report.js";
import { FIELDS, type Field } from "./spec.js";

/** Most looks and bytes kept for one component. Nothing is removed to make room: the owner decides. */
export const MAX_RECORDS = 200;
export const MAX_STORE_BYTES = 200_000_000;
/** No JSON file of the store is larger than this. */
const MAX_FILE = 8_000_000;
/** A plan holds one row for each element, width and state. */
const MAX_PLAN = 48_000_000;
const RECORD_ID = /^look-\d{4}-[0-9a-f]{8}$/;
const PLAN_ID = /^plan-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
/** The number of a look has four digits. */
const LAST = 9999;

const hex = z.string().regex(/^#[0-9a-f]{6}$/);
const observed = z.union([z.object({ value: z.union([hex, z.number().min(0).max(4096)]) }).strict(), z.object({ no: z.string().max(200) }).strict()]);
const short = z.string().max(200);
export const identitySchema = z
  .object({ tag: short, id: short, role: short, type: short, name: z.string().regex(/^[0-9a-f]{0,16}$/), around: z.array(short).max(8), parts: z.array(z.string().max(16)).max(80) })
  .strict();
export type Identity = z.infer<typeof identitySchema>;

const recordSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().regex(RECORD_ID),
    seq: z.number().int().min(1).max(LAST),
    component: short,
    at: z.iso.datetime(),
    label: z.string().max(80),
    viewport: viewportSchema,
    pixelRatio: z.literal(1),
    colorScheme: z.enum(["light", "dark"]),
    state: short,
    target: z.string().max(400),
    /** File name or last part of the address, to tell where it was seen. */
    page: short,
    browser: short,
    tool: short,
    identity: identitySchema,
    box: rectSchema,
    /** Part of the element was outside the window, so the picture does not show all of it. */
    partly: z.boolean(),
    fields: z.object(Object.fromEntries(FIELDS.map((f) => [f, observed])) as Record<Field, typeof observed>).strict(),
    picture: z.object({ sha: z.string().regex(SHA), width: z.number().int().positive(), height: z.number().int().positive() }).strict(),
    /** Areas painted over before the picture was written. */
    redacted: z.number().int().min(0),
    digest: z.string().regex(SHA),
  })
  .strict();
export type LookRecord = z.infer<typeof recordSchema>;
export type Unavailable = { id: string; unavailable: string };

export interface Store {
  dir: string;
  component: string;
  notes: string[];
}

/** The digest of a record without its own digest. */
const digestOf = ({ digest: _own, ...rest }: Record<string, unknown>): string => sha256(JSON.stringify(rest));

function defaultRoot(): string {
  if (process.platform === "win32") return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "design-inspector", "rewind");
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "design-inspector", "rewind");
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "design-inspector", "rewind");
}

export const inside = (path: string, folder: string): boolean => {
  const r = relative(folder, path);
  return r === "" || (!r.startsWith("..") && !isAbsolute(r));
};
/** The path with links and letter case resolved, as far as it exists. */
export function real(path: string): string {
  const full = resolve(path);
  if (existsSync(full)) return realpathSync.native(full);
  const up = resolve(full, "..");
  return up === full ? full : join(real(up), relative(up, full));
}

/** The folder all looks live in. Not in the project: they are private, and a project gets shared. */
export function storeRoot(projectDirs: readonly string[]): string {
  const raw = process.env.DESIGN_INSPECTOR_REWIND_DIR || defaultRoot();
  if (!isAbsolute(raw) || /^[\\/]{2}/.test(raw)) throw new InputError("DESIGN_INSPECTOR_REWIND_DIR must be a full path on this computer, not a network or device path.");
  const root = real(raw);
  if (/^[\\/]{2}/.test(root)) throw new InputError("The folder for saved looks leads to another computer. Choose one on this computer.");
  if (projectDirs.some((p) => inside(root, real(p)))) throw new InputError("The folder for saved looks lies inside the project, where it could be shared by accident. Set DESIGN_INSPECTOR_REWIND_DIR to a folder outside it.");
  return root;
}

export async function realFolder(path: string, make: boolean): Promise<void> {
  if (make) await mkdir(path, { recursive: true });
  const s = await lstat(path).catch(() => undefined);
  if (s && (s.isSymbolicLink() || !s.isDirectory())) throw new InputError(`Refused: ${path} is a link or not a folder. Saved looks are kept in a real folder.`);
}

/** Tells projects apart without keeping their path in a file name. */
export const projectKey = (dir: string): string => {
  const path = realpathSync.native(dir);
  return sha256(process.platform === "win32" ? path.toLowerCase() : path).slice(0, 16);
};

/** Which folder a part of the store belongs to, so that it can be told again after the project was moved. */
export async function nameOwner(project: string, folder: string): Promise<void> {
  const [file, text] = [join(project, "project.json"), JSON.stringify({ folder: realpathSync.native(folder) })];
  if ((await readFile(file, "utf8").catch(() => "")) !== text) await replaceFile(file, text);
}

/** A project that was moved or renamed has another key. What was kept for it under `sub` is still there: say so. */
export async function leftBehind(root: string, key: string, sub: string, what: string): Promise<string[]> {
  const notes: string[] = [];
  if (existsSync(join(root, key, sub))) return notes;
  for (const other of await readdir(root).catch(() => [] as string[])) {
    if (!/^[0-9a-f]{16}$/.test(other) || !(await readdir(join(root, other, sub)).catch(() => [])).length) continue;
    const was = await readFile(join(root, other, "project.json"), "utf8").then((t) => String((JSON.parse(t) as { folder?: unknown }).folder), () => "");
    // A folder cannot be renamed to one that is there already: a yes of the owner can have made it.
    if (was && !existsSync(was)) notes.push(`${what} were saved for a folder that is no longer there. If this project was moved, ${existsSync(join(root, key)) ? `put the folder ${join(root, other, sub)} in the place of ${join(root, key, sub)}` : `rename ${join(root, other)} to ${key}`}.`);
  }
  return notes;
}

/** The store of one component. `folder` is where its component file is; nothing is created until something is saved. */
export async function openStore(folder: string, component: string, projectDirs: readonly string[] = [folder]): Promise<Store> {
  const root = storeRoot([folder, ...projectDirs]);
  const project = join(root, projectKey(folder));
  const dir = join(project, component);
  for (const p of [project, dir, ...["records", "images", "plans"].map((d) => join(dir, d))]) await realFolder(p, false);
  return { dir, component, notes: await leftBehind(root, projectKey(folder), component, `Looks of "${component}"`) };
}

export async function readLimited(file: string, most = MAX_FILE): Promise<string> {
  const s = await lstat(file).catch(() => undefined);
  if (!s) throw new Error("it is missing");
  if (!s.isFile()) throw new Error("it is not a plain file");
  if (s.size > most) throw new Error("it is too large");
  return readFile(file, "utf8");
}

interface Index {
  version: 1;
  next: number;
  ids: string[];
}

/** The index, or one made from the records when it is missing, broken or behind. */
async function readIndex(store: Store): Promise<{ index: Index; note?: string }> {
  const names = await readdir(join(store.dir, "records")).catch(() => [] as string[]);
  const files = names.flatMap((n) => (n.endsWith(".json") && RECORD_ID.test(n.slice(0, -5)) ? [n.slice(0, -5)] : [])).sort();
  const highest = Number(files.at(-1)?.slice(5, 9) ?? 0);
  const rebuilt: Index = { version: 1, next: highest + 1, ids: files };
  const file = join(store.dir, "index.json");
  if (!existsSync(file)) return { index: rebuilt, ...(files.length ? { note: "The list of looks was missing and was made again from the saved records." } : {}) };
  try {
    const i = JSON.parse(await readLimited(file)) as Index;
    if (i.version !== 1 || !Number.isInteger(i.next) || i.next < 1 || !Array.isArray(i.ids) || !i.ids.every((x) => typeof x === "string" && RECORD_ID.test(x))) throw new Error("not a list");
    // The count goes past the last number only when that number was given. Else no look could be saved any more.
    if (i.next > LAST && highest < LAST) throw new Error("not a count");
    // A record that another process wrote just before a crash is on disk and not in the list.
    const ids = [...new Set([...i.ids, ...files])].sort();
    return { index: { version: 1, next: Math.max(i.next, highest + 1), ids } };
  } catch {
    return { index: rebuilt, note: "The list of looks was damaged and was made again from the saved records." };
  }
}

export async function usage(store: Store): Promise<{ bytes: number; records: number }> {
  let bytes = 0;
  let records = 0;
  for (const d of ["records", "images", "plans"]) {
    for (const f of await readdir(join(store.dir, d)).catch(() => [] as string[])) {
      bytes += (await stat(join(store.dir, d, f)).catch(() => undefined))?.size ?? 0;
      if (d === "records" && f.endsWith(".json") && RECORD_ID.test(f.slice(0, -5))) records++;
    }
  }
  return { bytes, records };
}

async function prepare(store: Store, folder: string, adds: number): Promise<void> {
  await realFolder(resolve(store.dir, ".."), true);
  for (const p of [store.dir, ...["records", "images", "plans"].map((d) => join(store.dir, d))]) await realFolder(p, true);
  await nameOwner(join(store.dir, ".."), folder);
  const used = await usage(store);
  if (used.bytes + adds > MAX_STORE_BYTES) throw new InputError(`The saved looks of "${store.component}" take ${Math.round(used.bytes / 1e6)} MB; at most ${MAX_STORE_BYTES / 1e6} MB are kept. Remove some with: design-inspector rewind forget. Nothing was removed.`);
}

/** Save a picture under its content. One that is there but damaged is written again. */
async function putImage(store: Store, png: Buffer): Promise<string> {
  const sha = sha256(png);
  const file = join(store.dir, "images", `${sha}.png`);
  const there = await readFile(file).catch(() => undefined);
  if (!there || sha256(there) !== sha) await replaceFile(file, png);
  return sha;
}

export async function readImage(store: Store, sha: string): Promise<Buffer> {
  if (!SHA.test(sha)) throw new InputError("That is not a picture of this store.");
  const file = join(store.dir, "images", `${sha}.png`);
  if (!(await lstat(file).catch(() => undefined))?.isFile()) throw new Error("its picture is missing");
  const png = await readFile(file);
  if (sha256(png) !== sha) throw new Error("its picture is damaged");
  return png;
}

export type LookDraft = Omit<LookRecord, "schemaVersion" | "id" | "seq" | "component" | "picture" | "digest" | "pixelRatio"> & { width: number; height: number };

export async function addLook(store: Store, folder: string, draft: LookDraft, png: Buffer): Promise<LookRecord> {
  await prepare(store, folder, png.length);
  return withHistoryLock(store.dir, async () => {
    const { index } = await readIndex(store);
    if (index.next > LAST) throw new InputError(`The numbers for looks of "${store.component}" are used up: the last one, ${LAST}, was given. Remove that look with: design-inspector rewind forget. Nothing was removed.`);
    if (index.ids.length >= MAX_RECORDS) throw new InputError(`"${store.component}" has ${index.ids.length} saved looks; at most ${MAX_RECORDS} are kept. Remove some with: design-inspector rewind forget. Nothing was removed.`);
    const { width, height, ...rest } = draft;
    const picture = { sha: await putImage(store, png), width, height };
    const body = { schemaVersion: 1 as const, id: `look-${String(index.next).padStart(4, "0")}-${randomBytes(4).toString("hex")}`, seq: index.next, component: store.component, pixelRatio: 1 as const, ...rest, picture };
    // Parsed first: what is written is what a later run can read. The digest is taken over that form.
    const { digest: _none, ...clean } = recordSchema.parse({ ...body, digest: "0".repeat(64) });
    const record: LookRecord = { ...clean, digest: digestOf(clean) };
    await replaceFile(join(store.dir, "records", `${record.id}.json`), `${JSON.stringify(record, null, 1)}\n`);
    await replaceFile(join(store.dir, "index.json"), JSON.stringify({ version: 1, next: index.next + 1, ids: [...index.ids, record.id] } satisfies Index));
    return record;
  });
}

/** One saved look, checked: its form, its digest, its component and its picture. */
export async function readLook(store: Store, id: string): Promise<{ record: LookRecord; png: Buffer }> {
  if (!RECORD_ID.test(id)) throw new InputError(`"${id.slice(0, 60)}" is not the id of a saved look. Ids look like look-0001-1a2b3c4d; "history" lists them.`);
  const gone = (why: string) => new InputError(`The look ${id} cannot be used: ${why}. The other looks are not affected.`);
  try {
    const json = JSON.parse(await readLimited(join(store.dir, "records", `${id}.json`))) as unknown;
    const r = recordSchema.safeParse(json);
    if (!r.success) throw new Error("its record is damaged or from another version");
    if (r.data.digest !== digestOf(r.data)) throw new Error("its record was changed after it was saved");
    if (r.data.id !== id || r.data.component !== store.component) throw new Error("it belongs to another component");
    return { record: r.data, png: await readImage(store, r.data.picture.sha) };
  } catch (err) {
    throw gone(err instanceof SyntaxError ? "its record is damaged" : (err as Error).message);
  }
}

/** All looks in the order they were saved. What cannot be read is listed as unavailable, never left out. */
export async function listLooks(store: Store): Promise<{ looks: (LookRecord | Unavailable)[]; notes: string[] }> {
  const { index, note } = await readIndex(store);
  const looks = await Promise.all(
    index.ids.map((id) =>
      readLook(store, id).then(
        (r): LookRecord | Unavailable => r.record,
        (err: Error): LookRecord | Unavailable => ({ id, unavailable: /: (.*?)\. The other/.exec(err.message)?.[1] ?? "it cannot be read" }),
      ),
    ),
  );
  return { looks, notes: [...store.notes, ...(note ? [note] : [])] };
}

/** Save a passed preview. The pictures in it are given by name and come back as their content ids. */
export async function putPlan(store: Store, folder: string, plan: object, pictures: ReadonlyMap<string, Buffer>): Promise<{ id: string; saved: Record<string, unknown> }> {
  await prepare(store, folder, [...pictures.values()].reduce((n, p) => n + p.length, 0));
  return withHistoryLock(store.dir, async () => {
    const images: Record<string, string> = {};
    for (const [name, png] of pictures) images[name] = await putImage(store, png);
    const id = `plan-${randomBytes(6).toString("hex")}`;
    const body = { id, ...plan, images };
    const saved = { ...body, digest: sha256(JSON.stringify(body)) };
    const text = JSON.stringify(saved);
    if (Buffer.byteLength(text) > MAX_PLAN) throw new InputError("The plan is too large to keep: the page has too many elements for this many widths and checks. List fewer of them in the component file.");
    await replaceFile(join(store.dir, "plans", `${id}.json`), text);
    return { id, saved };
  });
}

export async function readPlan(store: Store, id: string): Promise<Record<string, unknown>> {
  if (!PLAN_ID.test(id)) throw new InputError(`"${id.slice(0, 60)}" is not the id of a plan. A preview that passed gives one.`);
  try {
    const json = JSON.parse(await readLimited(join(store.dir, "plans", `${id}.json`), MAX_PLAN)) as Record<string, unknown>;
    const { digest, ...body } = json;
    if (digest !== sha256(JSON.stringify(body)) || json.id !== id) throw new Error("it was changed after it was saved");
    return json;
  } catch (err) {
    throw new InputError(`The plan ${id} cannot be used: ${err instanceof SyntaxError ? "it is damaged" : (err as Error).message}. Run the preview again.`);
  }
}

/** What a removal did, and what of it the owner has to know. */
export interface Forgotten {
  removed: number;
  bytes: number;
  /** Pictures that were to go and are still there. */
  kept: number;
  /** What keeps them: it names one, or it cannot be read, so it may. */
  because: string[];
  /** Other things in the folders of the store. They were not made here, so they stay. */
  others: string[];
  /** Plans that went because their look did, and plans that cannot be read, so may be from it. */
  plans: number;
  unread: number;
}

/** Most files looked at below one folder that somebody put into the store. */
const MOST_FILES = 500;

/**
 * All text in an entry of records/ or plans/, for the pictures it names. The store makes plain files only,
 * but a person can have put a copy of them in a folder there. Undefined when some of it cannot be read:
 * a link, which is never followed, a file that is locked or too large, or more than a few hundred files.
 */
async function textsIn(path: string, left = { files: MOST_FILES }): Promise<string[] | undefined> {
  if (left.files-- <= 0) return undefined;
  const s = await lstat(path).catch(() => undefined);
  if (s?.isFile()) return readLimited(path, MAX_PLAN).then((t) => [t], () => undefined);
  if (!s?.isDirectory()) return undefined;
  const names = await readdir(path).catch(() => undefined);
  if (!names) return undefined;
  const out: string[] = [];
  for (const n of names) {
    const more = await textsIn(join(path, n), left);
    if (!more) return undefined;
    out.push(...more);
  }
  return out;
}

const isFile = async (path: string): Promise<boolean> => (await lstat(path).catch(() => undefined))?.isFile() ?? false;

/**
 * What forgetting one look or plan takes. Refused when there is no such thing, so that the answer before
 * "--yes" is the answer with it. The plans made from a look go with it: without it they cannot be used,
 * and they hold pictures of the page. Of a plan that cannot be read nobody can say, so it is only counted.
 */
export async function named(store: Store, id: string): Promise<{ record?: string; plans: string[]; unread: number }> {
  const none = `There is no saved look or plan ${id.slice(0, 60)}.`;
  if (!existsSync(store.dir)) throw new InputError(none);
  for (const p of [store.dir, ...["records", "images", "plans"].map((d) => join(store.dir, d))]) await realFolder(p, false);
  const plan = PLAN_ID.test(id);
  const file = join(store.dir, plan ? "plans" : "records", `${id}.json`);
  if (!(plan ? existsSync(file) : (await readIndex(store)).index.ids.includes(id))) throw new InputError(none);
  if (existsSync(file) && !(await isFile(file))) throw new InputError(`${file} is a folder or a link, not a file that was made here. Nothing was removed.`);
  if (plan) return { plans: [id], unread: 0 };
  const plans: string[] = [];
  let unread = 0;
  for (const f of await readdir(join(store.dir, "plans")).catch(() => [] as string[])) {
    const path = join(store.dir, "plans", f);
    if (!f.endsWith(".json") || !PLAN_ID.test(f.slice(0, -5)) || !(await isFile(path))) continue;
    try {
      if ((JSON.parse(await readLimited(path, MAX_PLAN)) as { historicalCapture?: unknown }).historicalCapture === id) plans.push(f.slice(0, -5));
    } catch {
      unread++;
    }
  }
  return { record: id, plans, unread };
}

/** Remove looks or plans the owner names, and the pictures nothing uses any more. Only the CLI offers this. */
export async function forget(store: Store, what: { id: string } | "all" | "plans"): Promise<Forgotten> {
  if (!existsSync(store.dir)) {
    if (typeof what === "object") await named(store, what.id);
    return { removed: 0, bytes: 0, kept: 0, because: [], others: [], plans: 0, unread: 0 };
  }
  for (const p of [store.dir, ...["records", "images", "plans"].map((d) => join(store.dir, d))]) await realFolder(p, false);
  return withHistoryLock(store.dir, async () => {
    const before = await usage(store);
    // What a write that was cut off left behind, so it holds no picture back.
    for (const d of ["records", "images", "plans"]) await sweepLeftovers(join(store.dir, d));
    const { index } = await readIndex(store);
    let removed = 0;
    /** What the removed files said: their pictures are the ones that have to go. */
    const said: string[] = [];
    // Only a plain file was made here. A folder or a link with such a name is left alone.
    const drop = async (folder: string, id: string) => {
      const file = join(store.dir, folder, `${id}.json`);
      if (!(await isFile(file))) return;
      said.push(await readLimited(file, MAX_PLAN).catch(() => ""));
      await rm(file, { force: true });
      removed++;
    };
    const one = typeof what === "object" ? await named(store, what.id) : undefined;
    const ids = what === "all" ? index.ids : one?.record ? [one.record] : [];
    for (const id of one?.plans ?? []) await drop("plans", id);
    for (const id of ids) await drop("records", id);
    if (what === "all" || what === "plans") for (const f of await readdir(join(store.dir, "plans")).catch(() => [] as string[])) if (f.endsWith(".json") && PLAN_ID.test(f.slice(0, -5))) await drop("plans", f.slice(0, -5));
    await replaceFile(join(store.dir, "index.json"), JSON.stringify({ ...index, ids: index.ids.filter((i) => !ids.includes(i)) } satisfies Index));
    // A picture stays while any record or plan names it, one that cannot be parsed included. One that
    // cannot be read now may name any picture, so none is removed then.
    const entries: { name: string; own: boolean; texts?: string[] }[] = [];
    for (const d of ["records", "plans"]) {
      const names = await readdir(join(store.dir, d)).catch((err: NodeJS.ErrnoException) => (err.code === "ENOENT" ? [] : undefined));
      if (!names) entries.push({ name: d, own: true });
      for (const f of names ?? []) {
        const path = join(store.dir, d, f);
        const own = f.endsWith(".json") && (d === "records" ? RECORD_ID : PLAN_ID).test(f.slice(0, -5));
        const file = await isFile(path);
        entries.push({ name: `${d}/${f}`, own: own && file, ...(own && !file ? {} : { texts: await textsIn(path) }) });
      }
    }
    let kept = 0;
    const because = new Set<string>();
    for (const f of await readdir(join(store.dir, "images")).catch(() => [] as string[])) {
      const sha = f.slice(0, -4);
      const file = join(store.dir, "images", f);
      if (f !== `${sha}.png` || !SHA.test(sha) || !(await isFile(file))) continue;
      const by = entries.filter((e) => !e.texts || e.texts.some((t) => t.includes(sha)));
      if (!by.length) await rm(file, { force: true });
      // One that another look or plan uses stays for that. Of the rest the owner is told.
      else if (!by.some((e) => e.own && e.texts) && (what === "all" || said.some((t) => !t || t.includes(sha)))) {
        kept++;
        for (const e of by) because.add(e.name);
      }
    }
    return { removed, bytes: before.bytes - (await usage(store)).bytes, kept, because: [...because], others: entries.filter((e) => !e.own).map((e) => e.name), plans: one?.record ? one.plans.length : 0, unread: one?.unread ?? 0 };
  });
}
