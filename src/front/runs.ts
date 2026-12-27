// The last results of this project, so that "why", "check again" and "show me" have something to point
// to. They lie in the report folder. A result of another project, or of a part that changed since, is
// refused with what to do instead: an answer about something else would be worse than none.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { InputError, plainText } from "../capture.js";
import { readJson, sha256 } from "../checks/baseline.js";
import type { CheckContext } from "../checks/page.js";
import type { Verdict } from "../checks/verdict.js";
import { splitPageSuffix } from "../confine.js";
import { normaliseUrl } from "../inspect.js";
import { redactText, redactUrl } from "../redact.js";
import { replaceFile } from "../report.js";
import { projectKey } from "../rewind/store.js";
import { loadPart, notALink, type LoadedPart } from "./part.js";
import { loadRecipe } from "./recipe.js";
import { commandFor, FRONT } from "./specs.js";

const DIR = "runs";
const KEEP = 30;
export const RUN_ID = /^r-[0-9a-f]{10}$/;
/** Checks that can be run again. An explanation or a list is nothing to repeat. */
export const REPEATS: readonly string[] = ["auto", "chaos", "preview", "speed"];

const runSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(RUN_ID),
  at: z.string(),
  project: z.string(),
  check: z.string(),
  spec: z.record(z.string(), z.unknown()),
  /** Why this run cannot be repeated from here. */
  notAgain: z.string().optional(),
  part: z.object({ key: z.string().optional(), digest: z.string() }).optional(),
  /** Content of the page file, when the page is a file. */
  pageSha: z.string().optional(),
  /** Content of the other files the spec names: the recipe, the design, the screenshot, the page before a change. */
  files: z.record(z.string(), z.string()).optional(),
  verdict: z.enum(["pass", "fail", "unknown", "skipped"]),
  headline: z.string(),
  problems: z.array(z.object({ id: z.string(), verdict: z.string(), detail: z.string() })),
  /** What a later "why" needs to look at one finding again. */
  where: z.record(z.string(), z.unknown()).optional(),
});
export type Run = z.output<typeof runSchema> & { verdict: Verdict };

/** Fingerprint of a page that is a file. A page from a server cannot be known this way. */
export function pageSha(ctx: CheckContext, url: string): string | undefined {
  try {
    const u = new URL(normaliseUrl(ctx.pageUrl(url), ctx.baseDir));
    return u.protocol === "file:" ? sha256(readFileSync(fileURLToPath(new URL(u.pathname, "file:///")))) : undefined;
  } catch {
    return undefined;
  }
}

/** An address without a name, password, query or fragment, and whether it had one. A file may have a # in its name. */
function cutAddress(raw: string, baseDir: string): { url: string; cut: boolean } {
  const t = raw.trim();
  if (!/^[a-z][a-z0-9+.-]+:/i.test(t)) {
    const { path, suffix } = splitPageSuffix(t, baseDir);
    return { url: `${path}${suffix.startsWith("?") ? "?…" : ""}`, cut: suffix !== "" };
  }
  const url = redactText(redactUrl(t));
  return { url, cut: url !== t && url !== `${t}/` && url !== (URL.canParse(t) ? new URL(t).href : t) };
}

/**
 * The one place that makes a result ready to be read or kept: no control characters, and no address with
 * something that may be secret. `known` are the addresses of this run, which a sentence can name in part.
 */
export function forReading<T>(ctx: CheckContext, v: T, known: readonly unknown[] = []): T {
  const cuts = known.flatMap((u) => { const c = typeof u === "string" ? cutAddress(u, ctx.baseDir) : undefined; return c?.cut ? [[(u as string).trim(), c.url]] : []; });
  return JSON.parse(JSON.stringify(v), (key, x: unknown) => {
    if (typeof x !== "string") return x;
    if (key === "url" || key === "against") { const c = cutAddress(x, ctx.baseDir); return c.cut ? c.url : x; }
    // A selector is no address. Cut, it would name something else.
    return key === "selector" ? plainText(x) : redactText(cuts.reduce((t, [from, to]) => t.split(from).join(to), plainText(x)));
  }) as T;
}

/** Whether the address in a spec would lose something, so that nothing can be run from what is shown or kept. */
export const isCut = (ctx: CheckContext, spec: Record<string, unknown>): boolean => [spec.url, spec.against].some((u) => typeof u === "string" && cutAddress(u, ctx.baseDir).cut);

/** Digests of the files a spec names besides the page. A file that cannot be read has none. */
async function filesOf(ctx: CheckContext, spec: Record<string, unknown>): Promise<Record<string, string>> {
  const read: Record<string, (v: string) => string | undefined | Promise<string>> = {
    recipe: async (v) => sha256(JSON.stringify((await loadRecipe(ctx, v)).recipe)),
    reference: (v) => sha256(readFileSync(ctx.readPath(v))),
    image: (v) => sha256(readFileSync(ctx.readPath(v))),
    against: (v) => pageSha(ctx, v),
  };
  const out: Record<string, string> = {};
  for (const [key, digest] of Object.entries(read)) {
    try {
      const sha = typeof spec[key] === "string" ? await digest(spec[key]) : undefined;
      if (sha) out[key] = sha;
    } catch { /* the check itself says what is wrong with it */ }
  }
  return out;
}

export interface RunInput {
  check: string;
  spec: Record<string, unknown>;
  part?: LoadedPart;
  verdict: Verdict;
  headline: string;
  problems: { id: string; verdict: string; detail: string }[];
  /** For "why": the conditions each finding was seen under, by id. */
  where?: Record<string, unknown>;
}

/** The folder of the results. A link there would write and clean up somewhere else. */
function folder(ctx: CheckContext): string {
  const dir = join(ctx.outDir, DIR);
  notALink(dir);
  return dir;
}

export async function saveRun(ctx: CheckContext, r: RunInput): Promise<string> {
  const dir = folder(ctx);
  await mkdir(dir, { recursive: true });
  const id = `r-${randomBytes(5).toString("hex")}`;
  const url = r.part?.part.url ?? (typeof r.spec.url === "string" ? r.spec.url : undefined);
  const sha = url ? pageSha(ctx, url) : undefined;
  const files = await filesOf(ctx, r.spec);
  const run = {
    version: 1, id, at: new Date().toISOString(), project: projectKey(ctx.baseDir), check: r.check,
    spec: forReading(ctx, r.spec), ...(isCut(ctx, r.spec) ? { notAgain: "its address had a query, a fragment or a sign-in, which is not kept" } : {}),
    ...(r.part ? { part: { ...(r.part.key ? { key: r.part.key } : {}), digest: r.part.digest } } : {}), ...(sha ? { pageSha: sha } : {}), ...(Object.keys(files).length ? { files } : {}),
    verdict: r.verdict, headline: r.headline, problems: r.problems, ...(r.where ? { where: r.where } : {}),
  };
  await replaceFile(join(dir, `${id}.json`), `${JSON.stringify(run, null, 1)}\n`);
  const all = await list(dir);
  for (const old of all.slice(KEEP)) await rm(join(dir, `${old.id}.json`), { force: true });
  return id;
}

async function list(dir: string): Promise<Run[]> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => RUN_ID.test(f.replace(/\.json$/, "")) && f.endsWith(".json")).slice(0, 200);
  const runs = await Promise.all(files.map(async (f) => runSchema.safeParse(await readJson(join(dir, f), "Run").catch(() => undefined)).data));
  return runs.filter((r): r is Run => !!r).sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * The run with this id, or the newest one that `fits`. Throws when it belongs to another project, or
 * when the part file changed since.
 */
export async function findRun(ctx: CheckContext, id?: string, fits: (r: Run) => boolean = () => true): Promise<{ run: Run; part?: LoadedPart; changed: boolean }> {
  const dir = folder(ctx);
  let run: Run | undefined;
  if (id !== undefined) {
    if (!RUN_ID.test(id)) throw new InputError(`"${id.slice(0, 40)}" is not the id of a result. It looks like r-0123456789 and is in the reply of a check.`);
    const file = join(dir, `${id}.json`);
    run = existsSync(file) ? runSchema.safeParse(await readJson(file, "Run")).data as Run | undefined : undefined;
    if (!run) throw new InputError(`There is no result ${id} in this project's report folder. Only the last ${KEEP} are kept. Run the check again.`);
  } else {
    run = (await list(dir)).find((r) => r.project === projectKey(ctx.baseDir) && fits(r));
    if (!run) throw new InputError("There is no earlier result to go back to in this project. Run a check first: design-inspector check");
  }
  if (run.project !== projectKey(ctx.baseDir)) throw new InputError(`The result ${run.id} belongs to another project folder. Run the check here first.`);
  let part = run.part?.key ? await loadPart(ctx, run.part.key) : undefined;
  if (part && part.digest !== run.part!.digest) throw new InputError(`The part file ${part.shown} changed since ${run.id}, so its findings may no longer be about the same thing. Check again: ${commandFor(run.check, run.spec) ?? `design-inspector check --part ${part.key}`}`);
  // The colours that were asked for go with the finding: in the others it may not be there.
  const { colorScheme } = run.spec;
  if (part && (colorScheme === "dark" || colorScheme === "light")) part = { ...part, part: { ...part.part, colorScheme } };
  const url = part?.part.url ?? (typeof run.spec.url === "string" ? run.spec.url : undefined);
  return { run, part, changed: run.pageSha !== undefined && url !== undefined && pageSha(ctx, url) !== run.pageSha };
}

const NAMED = { reference: "design image", image: "screenshot", against: "page before the change" };

/** What is not as it was in that run, in a sentence. Refuses a changed recipe: that is another check. */
export async function sinceThen(ctx: CheckContext, run: Run, pageChanged: boolean): Promise<string> {
  const [was, is] = [run.files ?? {}, await filesOf(ctx, run.spec)];
  if (was.recipe && is.recipe !== was.recipe) throw new InputError(`The recipe "${String(run.spec.recipe)}" changed since ${run.id}, so this would be another check. Run it by its name: ${commandFor(run.check, run.spec) ?? ""}`);
  const other = (Object.keys(NAMED) as (keyof typeof NAMED)[]).filter((k) => was[k] && is[k] !== was[k]).map((k) => NAMED[k]);
  const changed = [...(pageChanged ? ["page file"] : []), ...other];
  return [...(changed.length ? [`Changed since then: the ${changed.join(" and the ")}.`] : []), ...(run.pageSha && !pageChanged ? ["The page file itself is the same. Files it loads were not compared."] : [])].join(" ");
}

/** A check that ran after this one and left no record that can be repeated: a lock, a scene, an inspection. */
export async function laterCheck(ctx: CheckContext, run: Run): Promise<string | undefined> {
  const found: { at: number; name: string }[] = [];
  for (const f of await readdir(ctx.outDir).catch(() => [] as string[])) {
    const kind = f === "report.json" ? "inspect" : /^check-([a-z]+)\.json$/.exec(f)?.[1];
    if (!kind || (Object.hasOwn(FRONT, kind) && kind !== "library")) continue;
    const at = (await stat(join(ctx.outDir, f))).mtimeMs;
    if (at <= Date.parse(run.at)) continue;
    // Of the library commands only a comparison is a check. It says how the part looks now.
    if (kind === "library" && !((await readJson(join(ctx.outDir, f), "Result").catch(() => undefined)) as { details?: { now?: unknown } } | undefined)?.details?.now) continue;
    found.push({ at, name: kind === "inspect" || kind === "library" ? kind : `check ${kind}` });
  }
  return found.sort((a, b) => b.at - a.at)[0]?.name;
}
