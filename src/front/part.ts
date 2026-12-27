// The part file: one JSON file about one part of a page, used by every feature that needs to know more
// than an address. It is the component file of Visual Rewind, with an optional "play" section.
//
//   design-checks/<name>.json           a part
//   design-checks/recipes/<name>.json   a saved check of a part (recipe.ts)
import { existsSync, lstatSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { InputError } from "../capture.js";
import { readApproved, readJson, sha256 } from "../checks/baseline.js";
import { lockFrom } from "../checks/lock.js";
import type { CheckContext, Step } from "../checks/page.js";
import { locksFor } from "../rewind/run.js";
import { componentSchema, componentDigest, type Component } from "../rewind/spec.js";
import { nameRule, nameSchema } from "./play.js";
import { closest } from "./specs.js";

export const PARTS_DIR = "design-checks";
export type Part = Component;

export interface LoadedPart {
  part: Part;
  /** Name of the part, or undefined for one made from an address and a selector. */
  key?: string;
  /** Full path of the file, and as the caller can type it. */
  file?: string;
  shown?: string;
  /** Changes with everything in the file. */
  digest: string;
  /** Approved locks of this page that take steps. Checking them clicks, so they need the same yes as the part. */
  locks?: { name: string; steps: Step[] }[];
}

/** Refuse a folder or file of ours that is a link: it could lead outside the project. */
export function notALink(path: string): void {
  let s;
  try {
    s = lstatSync(path);
  } catch {
    return;
  }
  if (s.isSymbolicLink()) throw new InputError(`Refused: ${path} is a link. Use a real file or folder.`);
}

export async function partNames(baseDir: string): Promise<string[]> {
  return (await readdir(join(baseDir, PARTS_DIR)).catch(() => [] as string[])).flatMap((f) => (f.endsWith(".json") && f !== "library.json" && nameSchema.safeParse(f.slice(0, -5)).success ? [f.slice(0, -5)] : [])).sort();
}

async function locksWithSteps(ctx: CheckContext, url: string): Promise<{ name: string; steps: Step[] }[]> {
  // A page that may not be opened is refused by whoever opens it. Until then its address is not touched.
  try { ctx.pageUrl(url); } catch { return []; }
  const { sure } = await locksFor(ctx, url);
  const all = await Promise.all(sure.map(async (name) => ({ name, steps: lockFrom((await readApproved(ctx.baseDir, name))?.manifest, url)?.steps ?? [] })));
  return all.filter((l) => l.steps.length);
}

/** A selector the browser refused is named with the file and field it stands in, so that can be fixed. */
export function whereNamed(p: LoadedPart, err: unknown): never {
  const bad = err instanceof InputError ? /^"([\s\S]*)" is not a valid selector\.$/.exec(err.message)?.[1] : undefined;
  const find = (v: unknown, path: string): string | undefined => {
    if (typeof v === "string") return v.slice(0, 120) === bad ? path : undefined;
    for (const [k, x] of Object.entries(v && typeof v === "object" ? v : {})) {
      const found = find(x, path ? `${path}.${k}` : k);
      if (found) return found;
    }
    return undefined;
  };
  const field = bad && p.shown ? find(p.part, "") : undefined;
  if (field) throw new InputError(`${(err as Error).message} It is in ${p.shown}, "${field}".`);
  throw err;
}

/** A part by its name. Names only: neither a recipe nor a page can point somewhere else. */
export async function loadPart(ctx: CheckContext, name: string): Promise<LoadedPart> {
  if (!nameSchema.safeParse(name).success) throw new InputError(`"${name.slice(0, 80)}" is not the name of a part: ${nameRule(name)}.`);
  const shown = `${PARTS_DIR}/${name}.json`;
  for (const p of [join(ctx.baseDir, PARTS_DIR), join(ctx.baseDir, shown)]) notALink(p);
  const file = ctx.readPath(shown);
  if (!existsSync(file)) {
    const known = await partNames(ctx.baseDir);
    const near = closest(name, known);
    throw new InputError(`There is no part "${name}" (${shown}). ${near ? `Did you mean "${near}"? ` : ""}${known.length ? `Known here: ${known.slice(0, 8).join(", ")}.` : "No part is described in this project yet. A page address and a selector work without one."}`);
  }
  const r = componentSchema.safeParse(await readJson(file, "Part file"));
  if (!r.success) {
    const list = r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "file"}: ${i.message}`.slice(0, 200));
    throw new InputError(`The part file ${shown} is not valid. ${list.join("; ")}.`);
  }
  if (r.data.component !== name) throw new InputError(`${shown} describes "${r.data.component}". Give the file and the "component" in it the same name.`);
  return { part: r.data, key: name, file, shown, digest: componentDigest(r.data), locks: await locksWithSteps(ctx, r.data.url) };
}

/** A part that is only an address, a selector and a size: enough to look, not to play. */
export function adHocPart(o: { url: string; selector?: string; width?: number; height?: number; colorScheme?: "light" | "dark" }): LoadedPart {
  const part = componentSchema.parse({ version: 1, component: "page", url: o.url, target: o.selector ?? "body", viewport: { width: o.width ?? 1280, height: o.height ?? 800 }, ...(o.colorScheme ? { colorScheme: o.colorScheme } : {}) });
  return { part, digest: sha256(JSON.stringify(part)).slice(0, 32) };
}

/** Where Rewind keeps the looks of this part: they belong to the folder of the file. */
export const folderOf = (p: LoadedPart, baseDir: string): string => (p.file ? dirname(p.file) : baseDir);
