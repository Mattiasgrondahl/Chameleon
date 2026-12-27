// What is remembered about videos: measurements, and what was learned from them. It lies in a folder of the
// user's own, outside every project, and holds no picture and no video. What was said is only kept word for
// word when the user chose that.
//
//   <root>/analyses/<key>.json     measured timeline of one content with one setting: made again when lost
//   <root>/lessons/<id>.json       what was learned from one video or transcript
//   <root>/collections.json        named lists of lessons
import { lstat, readdir, rm, stat, utimes } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { InputError } from "../capture.js";
import { sha256 } from "../checks/baseline.js";
import { withHistoryLock } from "../history.js";
import { replaceFile } from "../report.js";
import { inside, readLimited, real, realFolder } from "../rewind/store.js";
import { finite, idSchema } from "../scene/common.js";
import { BASES, KINDS } from "./knowledge.js";
import { ANALYSIS_VERSION, type Analysis } from "./timeline.js";

const MAX_FILE = 8_000_000;
/** Measurements can be made again, so the oldest go when there are too many. Lessons are never removed by themselves. */
export const MAX_ANALYSES = 200;
export const MAX_ANALYSES_BYTES = 100_000_000;
const OLD_MS = 90 * 24 * 3_600_000;
export const MAX_LESSONS = 500;
export const LESSON_ID = /^vid-[0-9a-f]{10}$/;

const text = (n: number) => z.string().max(n);
const ref = text(40);
export const itemSchema = z
  .object({ id: ref, kind: z.enum(KINDS), text: text(700), basis: z.enum(BASES), by: z.enum(["rule", "agent"]), start: finite.optional(), end: finite.optional(), from: z.array(ref).max(20).optional(), scene: ref.optional(), frame: ref.optional(), name: text(120).optional(), value: text(80).optional(), check: text(200).optional() })
  .strict();
const segmentSchema = z.object({ id: ref, start: finite.optional(), end: finite.optional(), text: text(700), suspicious: z.boolean().optional() }).strict();
const lessonSchema = z
  .object({
    version: z.literal(1),
    id: z.string().regex(LESSON_ID),
    title: text(160),
    topics: z.array(text(60)).max(20),
    video: z.object({ name: text(255), sha: z.string().regex(/^[0-9a-f]{64}$/), durationMs: finite }).strict().optional(),
    transcript: z.object({ name: text(255), sha: z.string().regex(/^[0-9a-f]{64}$/), kind: text(20), timed: z.boolean(), pieces: z.number().int() }).strict().optional(),
    chapters: z.array(z.object({ id: ref, start: finite.optional(), end: finite.optional(), terms: z.array(text(60)).max(8), scenes: z.array(ref).max(20), pieces: z.tuple([ref, ref]) }).strict()).max(2000),
    items: z.array(itemSchema).max(1000),
    /** Only when the user asked to keep the words. */
    segments: z.array(segmentSchema).max(20_000).optional(),
  })
  .strict();
export type Lesson = z.output<typeof lessonSchema>;

function defaultRoot(): string {
  if (process.platform === "win32") return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "design-inspector", "video");
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "design-inspector", "video");
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "design-inspector", "video");
}

export function videoRoot(projectDirs: readonly string[]): string {
  const raw = process.env.DESIGN_INSPECTOR_VIDEO_DIR || defaultRoot();
  if (!isAbsolute(raw) || /^[\\/]{2}/.test(raw)) throw new InputError("DESIGN_INSPECTOR_VIDEO_DIR must be a full path on this computer, not a network or device path.");
  const root = real(raw);
  if (/^[\\/]{2}/.test(root)) throw new InputError("The folder for what is remembered about videos leads to another computer. Choose one on this computer.");
  if (projectDirs.some((p) => inside(root, real(p)))) throw new InputError("The folder for what is remembered about videos lies inside the project, where it could be shared by accident. Set DESIGN_INSPECTOR_VIDEO_DIR to a folder outside it.");
  return root;
}

async function folder(root: string, sub: string, make: boolean): Promise<string> {
  const dir = join(root, sub);
  try {
    await realFolder(root, make);
    await realFolder(dir, make);
  } catch {
    // The path holds the name of the user, and this can go to an agent.
    throw new InputError(`Refused: the folder "${sub}", in which videos are remembered, is a link or not a folder, or cannot be made. The place: design-inspector video list`);
  }
  return dir;
}
/** One at a time, and without the path in the message when that fails. */
async function locked<T>(dir: string, run: () => Promise<T>): Promise<T> {
  try {
    return await withHistoryLock(dir, run);
  } catch (err) {
    if (err instanceof Error && err.message.includes(dir)) throw new InputError(err.message.replaceAll(dir, "the folder in which videos are remembered"));
    throw err;
  }
}

// ---- Measurements --------------------------------------------------------------------------------

/** The content, the settings and the version of the measuring: when any of them changes it is measured again. */
export const analysisKey = (sha: string, settings: unknown): string => sha256(JSON.stringify([ANALYSIS_VERSION, sha, settings])).slice(0, 32);

export async function readAnalysis(root: string, key: string, use = true): Promise<Analysis | undefined> {
  try {
    const file = join(await folder(root, "analyses", false), `${key}.json`);
    const { digest, analysis } = JSON.parse(await readLimited(file, MAX_FILE)) as { digest: string; analysis: Analysis };
    // A file that was changed or cut off is not believed.
    if (analysis?.version !== ANALYSIS_VERSION || digest !== sha256(JSON.stringify(analysis))) return undefined;
    if (use) await utimes(file, new Date(), new Date()).catch(() => undefined);
    return analysis;
  } catch (err) {
    if (err instanceof InputError) throw err;
    return undefined;
  }
}

export async function writeAnalysis(root: string, key: string, analysis: Analysis): Promise<void> {
  const dir = await folder(root, "analyses", true);
  await replaceFile(join(dir, `${key}.json`), JSON.stringify({ digest: sha256(JSON.stringify(analysis)), analysis }));
  await tidy(dir);
}

/** The widest and most detailed measurement of one content, if there is one. */
export async function findAnalysis(root: string, sha: string): Promise<Analysis | undefined> {
  const dir = await folder(root, "analyses", false);
  let best: Analysis | undefined;
  let bestKey = "";
  for (const n of await readdir(dir).catch(() => [] as string[])) {
    if (!/^[0-9a-f]{32}\.json$/.test(n)) continue;
    // Looking through them is no use of them, or none would ever grow old.
    const a = await readAnalysis(root, n.slice(0, -5), false);
    if (a?.video.sha !== sha) continue;
    const [was, is] = [best ? best.range.to - best.range.from : -1, a.range.to - a.range.from];
    if (is > was || (is === was && a.looked > best!.looked)) [best, bestKey] = [a, n.slice(0, -5)];
  }
  return best && (await readAnalysis(root, bestKey));
}

/** Oldest measurements beyond the limits, and those nobody used for three months. */
async function tidy(dir: string): Promise<void> {
  const files: { file: string; at: number; bytes: number }[] = [];
  for (const n of await readdir(dir)) {
    if (!/^[0-9a-f]{32}\.json$/.test(n)) continue;
    const s = await lstat(join(dir, n)).catch(() => undefined);
    if (s?.isFile()) files.push({ file: join(dir, n), at: s.mtimeMs, bytes: s.size });
  }
  files.sort((a, b) => b.at - a.at);
  let bytes = 0;
  for (const [i, f] of files.entries()) {
    bytes += f.bytes;
    if (i && (i >= MAX_ANALYSES || bytes > MAX_ANALYSES_BYTES || Date.now() - f.at > OLD_MS)) await rm(f.file, { force: true }).catch(() => undefined);
  }
}

// ---- Lessons -------------------------------------------------------------------------------------

/** The same video with the same words is the same lesson, whatever the files are called. */
export const lessonId = (videoSha: string | undefined, transcriptSha: string | undefined): string => `vid-${sha256(`${videoSha ?? ""}|${transcriptSha ?? ""}`).slice(0, 10)}`;

export async function readLesson(root: string, id: string): Promise<Lesson | undefined> {
  if (!LESSON_ID.test(id)) throw new InputError(`"${id.slice(0, 40)}" is not the id of something learned. It looks like vid-0123456789; op "ask" without an id lists them.`);
  const file = join(await folder(root, "lessons", false), `${id}.json`);
  if (!(await lstat(file).catch(() => undefined))) return undefined;
  try {
    const { digest, lesson } = JSON.parse(await readLimited(file, 4 * MAX_FILE)) as { digest: string; lesson: unknown };
    if (digest !== sha256(JSON.stringify(lesson))) throw new Error("changed");
    const l = lessonSchema.parse(lesson);
    if (l.id !== id) throw new Error("another one");
    return l;
  } catch {
    throw new InputError(`What was saved as ${id} is damaged and is not used. Learn the video again, or remove it with: design-inspector video forget ${id}`);
  }
}

export async function listLessons(root: string): Promise<{ list: Lesson[]; damaged: string[] }> {
  const dir = await folder(root, "lessons", false);
  const [list, damaged]: [Lesson[], string[]] = [[], []];
  for (const n of (await readdir(dir).catch(() => [] as string[])).sort()) {
    const id = n.replace(/\.json$/, "");
    if (!LESSON_ID.test(id)) continue;
    const l = await readLesson(root, id).catch(() => undefined);
    if (l) list.push(l);
    else damaged.push(id);
  }
  return { list, damaged };
}

/** Change a lesson, or make it. Two runs at once wait for each other, so no note is lost. */
export async function changeLesson(root: string, id: string, change: (was: Lesson | undefined) => Lesson): Promise<Lesson> {
  const dir = await folder(root, "lessons", true);
  return locked(dir, async () => {
    const was = await readLesson(root, id).catch(() => undefined);
    if (!was && (await readdir(dir)).filter((n) => n.endsWith(".json")).length >= MAX_LESSONS) throw new InputError(`${MAX_LESSONS} lessons are saved, and no more are kept. Remove some with: design-inspector video forget <id>. Nothing was removed.`);
    const lesson = lessonSchema.parse(change(was));
    await replaceFile(join(dir, `${id}.json`), JSON.stringify({ digest: sha256(JSON.stringify(lesson)), lesson }));
    return lesson;
  });
}

// ---- Collections ---------------------------------------------------------------------------------

const collectionsSchema = z.object({ version: z.literal(1), collections: z.record(idSchema, z.array(z.string().regex(LESSON_ID)).max(200)) }).strict();
export async function readCollections(root: string): Promise<Record<string, string[]>> {
  await realFolder(root, false);
  const file = join(root, "collections.json");
  if (!(await lstat(file).catch(() => undefined))) return {};
  try {
    return collectionsSchema.parse(JSON.parse(await readLimited(file, MAX_FILE))).collections;
  } catch {
    throw new InputError(`The list of collections is damaged. The lessons themselves are not affected. Remove ${"collections.json"} from the folder that "design-inspector video list" shows.`);
  }
}
async function changeCollections(root: string, change: (all: Record<string, string[]>) => void): Promise<void> {
  await realFolder(root, true);
  await locked(root, async () => {
    const all = await readCollections(root);
    change(all);
    await replaceFile(join(root, "collections.json"), JSON.stringify({ version: 1, collections: all }));
  });
}
export const addToCollection = (root: string, name: string, id: string): Promise<void> => changeCollections(root, (all) => { all[name] = [...new Set([...(Object.hasOwn(all, name) ? all[name] : []), id])]; });

// ---- Forgetting ----------------------------------------------------------------------------------

/** Removes exactly what is named. `all` is everything this file wrote, and nothing else that lies there. */
export async function forget(root: string, what: { id: string } | { collection: string } | { measurements: true } | { all: true }): Promise<{ lessons: number; measurements: number; collections: number }> {
  const done = { lessons: 0, measurements: 0, collections: 0 };
  const wipe = async (sub: "lessons" | "analyses", match: (n: string) => boolean) => {
    const dir = await folder(root, sub, false);
    if (!(await lstat(dir).catch(() => undefined))) return;
    // In turn with learning and noting, or what is written just now would come back.
    await locked(dir, () => wipeIn(dir, sub, match));
  };
  const wipeIn = async (dir: string, sub: "lessons" | "analyses", match: (n: string) => boolean) => {
    for (const n of await readdir(dir).catch(() => [] as string[])) {
      // A run that was killed while it wrote leaves its half written file.
      const half = /^\.(.+\.json)\.\d+\.[0-9a-f]+\.(?:tmp|bak)$/.exec(n);
      if (half && match(half[1])) { await rm(join(dir, n), { force: true }); continue; }
      if (!match(n) || !(await lstat(join(dir, n)).catch(() => undefined))?.isFile()) continue;
      await rm(join(dir, n));
      done[sub === "lessons" ? "lessons" : "measurements"]++;
    }
  };
  const own = (n: string) => (LESSON_ID.test(n.replace(/\.json$/, "")) && n.endsWith(".json")) || /^[0-9a-f]{32}\.json$/.test(n);
  if ("id" in what) {
    if (!LESSON_ID.test(what.id)) throw new InputError(`"${what.id.slice(0, 40)}" is not the id of something learned.`);
    const sha = await shaOf(root, what.id);
    await wipe("lessons", (n) => n === `${what.id}.json`);
    // Its measurements tell what is in the video too.
    if (sha) await wipeOf(root, sha, done);
    if (Object.values(await readCollections(root)).some((x) => x.includes(what.id))) await changeCollections(root, (all) => { for (const k of Object.keys(all)) { all[k] = all[k].filter((x) => x !== what.id); if (!all[k].length) { delete all[k]; done.collections++; } } });
  } else if ("collection" in what) {
    if (!Object.hasOwn(await readCollections(root), what.collection)) throw new InputError(`There is no collection "${what.collection}".`);
    await changeCollections(root, (all) => { delete all[what.collection]; });
    done.collections = 1;
  } else {
    await wipe("analyses", own);
    if ("all" in what) {
      await wipe("lessons", own);
      const file = join(root, "collections.json");
      if ((await lstat(file).catch(() => undefined))?.isFile()) { done.collections = Object.keys(await readCollections(root).catch(() => ({}))).length; await rm(file); }
    }
  }
  return done;
}
/** Also from a file that is damaged, or was written by an older version: what belongs to a video has to go with it. A name in quotes can hold any sign. */
const shaIn = (raw: string): string | undefined => /"video":\{(?:"(?:[^"\\]|\\.){0,2000}"|[^{}"]){0,600}?"sha":"([0-9a-f]{64})"/.exec(raw)?.[1];
async function shaOf(root: string, id: string): Promise<string | undefined> {
  const l = await readLesson(root, id).catch(() => undefined);
  return l ? l.video?.sha : shaIn(await readLimited(join(await folder(root, "lessons", false), `${id}.json`), 4 * MAX_FILE).catch(() => ""));
}
async function wipeOf(root: string, sha: string, done: { measurements: number }): Promise<void> {
  const dir = await folder(root, "analyses", false);
  for (const n of await readdir(dir).catch(() => [] as string[])) {
    if (!/^[0-9a-f]{32}\.json$/.test(n)) continue;
    if (shaIn(await readLimited(join(dir, n), MAX_FILE).catch(() => "")) === sha) { await rm(join(dir, n), { force: true }); done.measurements++; }
  }
}

export async function usageOf(root: string): Promise<{ lessons: number; measurements: number; bytes: number }> {
  const out = { lessons: 0, measurements: 0, bytes: 0 };
  for (const sub of ["lessons", "analyses"] as const) {
    const dir = await folder(root, sub, false);
    for (const n of await readdir(dir).catch(() => [] as string[])) {
      if (!n.endsWith(".json")) continue;
      out[sub === "lessons" ? "lessons" : "measurements"]++;
      out.bytes += (await stat(join(dir, n)).catch(() => undefined))?.size ?? 0;
    }
  }
  return out;
}
