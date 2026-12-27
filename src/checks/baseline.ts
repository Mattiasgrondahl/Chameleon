// Approved files: a lock or a set of style rules the owner has agreed to.
//
// A check only proposes. The proposal waits in the report folder; approving it is a command the owner
// runs in a terminal, and is not offered to agents. An approval names the revision it replaces, so two
// people cannot overwrite each other, and the manifest is moved into place last, so a crash leaves
// the earlier approval as it was.
import { createHash, randomBytes } from "node:crypto";
import { copyFile, lstat, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { InputError } from "../capture.js";
import { ensureOutDir } from "../report.js";

/** The folder for approved files, in the project, meant to be committed. */
export const BASELINE_DIR = "design-baselines";
const NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;
/** No JSON file read by the checks is larger than this. */
export const MAX_JSON_BYTES = 2_000_000;

export const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

export function assertName(name: string): string {
  if (!NAME.test(name)) throw new InputError(`"${name.slice(0, 60)}" is not a baseline name: use small letters, digits and dashes${name.length > 60 ? ", at most 60 characters" : ""}.`);
  return name;
}

/** Read a JSON file with a size limit. The text is data: nothing in it is run. */
export async function readJson(path: string, what: string): Promise<unknown> {
  const info = await stat(path).catch(() => undefined);
  if (info?.isDirectory()) throw new InputError(`${what} ${path} is a folder, not a file.`);
  if (!info?.isFile()) throw new InputError(`${what} ${path} does not exist.`);
  if (info.size > MAX_JSON_BYTES) throw new InputError(`${what} ${path} is ${info.size} bytes; at most ${MAX_JSON_BYTES} are read.`);
  try {
    return JSON.parse((await readFile(path, "utf8")).replace(/^﻿/, ""));
  } catch (err) {
    throw new InputError(`${what} ${path} is not valid JSON: ${(err as Error).message}`);
  }
}

export interface Manifest {
  version: number;
  kind: "lock" | "style";
  name: string;
  /** Counts up with each approval. */
  revision: number;
  /** Digest of the manifest it replaced. */
  previous: string | null;
  [key: string]: unknown;
}

const dirOf = (baseDir: string, name: string): string => join(baseDir, BASELINE_DIR, assertName(name));
const proposalOf = (outDir: string, name: string): string => join(outDir, "proposals", assertName(name));

async function notALink(path: string): Promise<void> {
  if ((await lstat(path).catch(() => undefined))?.isSymbolicLink()) throw new InputError(`Refused: ${path} is a link. Baselines are kept in a real folder.`);
}

/** The approved manifest and its digest, or undefined when nothing is approved under this name. */
export async function readApproved(baseDir: string, name: string): Promise<{ manifest: Manifest; digest: string; dir: string } | undefined> {
  const dir = dirOf(baseDir, name);
  const file = join(dir, "baseline.json");
  if (!(await stat(file).catch(() => undefined))) return undefined;
  await notALink(join(baseDir, BASELINE_DIR));
  await notALink(dir);
  const manifest = (await readJson(file, "Baseline")) as Manifest;
  if (manifest?.version !== 1) {
    throw new InputError(`Baseline ${name} has version ${JSON.stringify(manifest?.version)}; this release reads version 1. It was left as it is.`);
  }
  return { manifest, digest: sha256(await readFile(file)), dir };
}

/** Names of everything approved in this project. */
export async function approvedNames(baseDir: string): Promise<string[]> {
  const root = join(baseDir, BASELINE_DIR);
  await notALink(root);
  return (await readdir(root).catch(() => [] as string[])).filter((n) => NAME.test(n)).sort();
}

/** Put a proposal in the report folder. It has no effect until the owner approves it. */
export async function propose(baseDir: string, outDir: string, m: Omit<Manifest, "revision" | "previous">, files: ReadonlyMap<string, Buffer>): Promise<{ dir: string; replaces: number }> {
  const now = await readApproved(baseDir, m.name as string);
  await ensureOutDir(outDir);
  const dir = proposalOf(outDir, m.name as string);
  await notALink(join(outDir, "proposals"));
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const [name, data] of files) await writeFile(join(dir, name), data);
  const manifest = { ...m, revision: (now?.manifest.revision ?? 0) + 1, previous: now?.digest ?? null };
  await writeFile(join(dir, "baseline.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { dir, replaces: now?.manifest.revision ?? 0 };
}

/**
 * Make a proposal the approved baseline. Refused when another approval happened since the proposal was
 * made. Only the CLI calls this, for the owner.
 */
export async function approve(baseDir: string, outDir: string, name: string): Promise<Manifest> {
  const from = proposalOf(outDir, name);
  const manifest = (await readJson(join(from, "baseline.json"), "Proposal").catch(() => {
    throw new InputError(`There is no proposal "${name}" to approve. Run the check that proposes it first.`);
  })) as Manifest;
  const root = join(baseDir, BASELINE_DIR);
  await mkdir(root, { recursive: true });
  await notALink(root);
  const dir = dirOf(baseDir, name);
  await mkdir(dir, { recursive: true });
  await notALink(dir);
  // One approval at a time: the lock file is created exclusively and always removed.
  const lock = join(dir, ".approving");
  const held = await open(lock, "wx").catch(async () => {
    const age = Date.now() - ((await stat(lock).catch(() => undefined))?.mtimeMs ?? 0);
    if (age < 60_000) throw new InputError(`Another approval of "${name}" is running. Try again when it is done.`);
    await rm(lock, { force: true });
    return open(lock, "wx");
  });
  try {
    const now = await readApproved(baseDir, name);
    if ((now?.digest ?? null) !== manifest.previous) {
      throw new InputError(`"${name}" was approved again since this proposal was made. Run the check again and look at the new proposal.`);
    }
    // Files are named by their content, so the ones the current baseline uses are never touched.
    for (const f of (await readdir(from)).filter((x) => x.endsWith(".png"))) {
      if (await stat(join(dir, f)).catch(() => undefined)) continue;
      const part = join(dir, `.${randomBytes(6).toString("hex")}.part`);
      await copyFile(join(from, f), part);
      await rename(part, join(dir, f));
    }
    const part = join(dir, `.${randomBytes(6).toString("hex")}.part`);
    await copyFile(join(from, "baseline.json"), part);
    await rename(part, join(dir, "baseline.json"));
    const used = JSON.stringify(manifest);
    for (const f of await readdir(dir)) if ((f.endsWith(".png") && !used.includes(f)) || f.endsWith(".part")) await rm(join(dir, f), { force: true });
    await rm(from, { recursive: true, force: true });
    return manifest;
  } finally {
    await held.close();
    await rm(lock, { force: true });
  }
}
