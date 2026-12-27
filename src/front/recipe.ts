// A saved check: which part, which conditions, how much. It can narrow what is looked at first. It
// cannot bring a script, a path, a selector, a value, a permission or a verdict, and it cannot leave out
// a check the part file or an approved lock requires.
import { existsSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { InputError } from "../capture.js";
import { readJson } from "../checks/baseline.js";
import { viewportSchema, type CheckContext } from "../checks/page.js";
import { replaceFile } from "../report.js";
import { requiredChecks } from "./checks-of.js";
import { BUDGETS } from "./gate.js";
import { loadPart, notALink, PARTS_DIR, type LoadedPart } from "./part.js";
import { nameRule, nameSchema, SCENARIO_NAMES } from "./play.js";

export const RECIPES_DIR = `${PARTS_DIR}/recipes`;
/** What a recipe can be about. */
export const TASKS = ["check", "chaos", "preview", "speed"] as const;

export const recipeSchema = z
  .object({
    schemaVersion: z.literal(1),
    name: nameSchema,
    /** A part of this project: design-checks/<targetKey>.json. */
    targetKey: nameSchema,
    task: z.enum(TASKS),
    viewports: z.array(viewportSchema).max(8).default([]),
    /** States of the part file. */
    states: z.array(nameSchema).max(12).default([]),
    scenarios: z.array(z.enum(SCENARIO_NAMES)).max(SCENARIO_NAMES.length).default([]),
    /** Changes or timings of the part file, for the tasks that need one. */
    use: z.array(nameSchema).max(8).default([]),
    /** Checks to look at first. All others that are required still run. */
    requiredChecks: z.array(z.string().min(1).max(80)).max(40).default([]),
    budget: z.enum(BUDGETS).default("quick"),
    /** This check looked at the page for window widths where it breaks, and at nothing else. It does that again. */
    sweep: z.literal(true).optional(),
  })
  .strict();
export type Recipe = z.output<typeof recipeSchema>;

export const recipeNames = async (baseDir: string): Promise<string[]> =>
  (await readdir(join(baseDir, RECIPES_DIR)).catch(() => [] as string[])).flatMap((f) => (f.endsWith(".json") && nameSchema.safeParse(f.slice(0, -5)).success ? [f.slice(0, -5)] : [])).sort();

/** Every name in a recipe has to exist in the part file: a name that means nothing would test nothing. */
function fits(r: Recipe, p: LoadedPart): void {
  const play = p.part.play;
  const known: [string, readonly string[], readonly string[]][] = [
    ["state", r.states, Object.keys(play?.states ?? {})],
    ["check", r.requiredChecks, requiredChecks(p)],
    ...(r.task === "preview" ? [["change", r.use, Object.keys(play?.changes ?? {})] as [string, string[], string[]]] : []),
    ...(r.task === "speed" ? [["timing", r.use, Object.keys(play?.timing ?? {})] as [string, string[], string[]]] : []),
  ];
  for (const [what, asked, has] of known) {
    const odd = asked.find((n) => !has.includes(n));
    if (odd) throw new InputError(`The recipe "${r.name}" names the ${what} "${odd}", which the part "${r.targetKey}" does not have. It has: ${has.join(", ") || "none"}.`);
  }
  // What a task does not use is refused: otherwise the answer would seem to be about it.
  if (r.use.length && r.task !== "preview" && r.task !== "speed") throw new InputError(`The recipe "${r.name}" has "use", which only preview and speed recipes have.`);
  if (r.scenarios.length && r.task === "check") throw new InputError(`The recipe "${r.name}" has "scenarios", which a check does not try. Only recipes for stress ("chaos"), preview and speed have them.`);
  if (r.task === "speed" && [r.viewports, r.states, r.scenarios, r.use].some((l) => l.length > 1)) throw new InputError(`The recipe "${r.name}" is for speed, which times one interaction under one condition. Name at most one window size, state, scenario and timing.`);
  if (r.sweep && (r.task !== "check" || r.states.length || r.requiredChecks.length || new Set(r.viewports.map((v) => v.height)).size > 1)) throw new InputError(`The recipe "${r.name}" has "sweep": it only looks for window widths where the page breaks. Next to it only "viewports" of one height and "budget" have a meaning.`);
}

export async function loadRecipe(ctx: CheckContext, name: string): Promise<{ recipe: Recipe; part: LoadedPart }> {
  if (!nameSchema.safeParse(name).success) throw new InputError(`"${name.slice(0, 80)}" is not the name of a recipe: ${nameRule(name)}.`);
  const shown = `${RECIPES_DIR}/${name}.json`;
  for (const p of [PARTS_DIR, RECIPES_DIR, shown]) notALink(join(ctx.baseDir, p));
  const file = ctx.readPath(shown);
  if (!existsSync(file)) {
    const known = await recipeNames(ctx.baseDir);
    throw new InputError(`There is no recipe "${name}" (${shown}). ${known.length ? `Saved here: ${known.slice(0, 8).join(", ")}.` : "Nothing is saved in this project yet: add --save <name> to a check that you want to keep."}`);
  }
  const r = recipeSchema.safeParse(await readJson(file, "Recipe"));
  if (!r.success) throw new InputError(`The recipe ${shown} is not valid. ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "file"}: ${i.message}`.slice(0, 200)).join("; ")}.`);
  if (r.data.name !== name) throw new InputError(`${shown} calls itself "${r.data.name}". Give the file and the "name" in it the same name.`);
  const part = await loadPart(ctx, r.data.targetKey);
  fits(r.data, part);
  return { recipe: r.data, part };
}

/** Write a recipe, because the owner asked for it. An existing one is only replaced by the same check. */
export async function saveRecipe(ctx: CheckContext, input: z.input<typeof recipeSchema>): Promise<string> {
  const recipe = recipeSchema.parse(input);
  fits(recipe, await loadPart(ctx, recipe.targetKey));
  const shown = `${RECIPES_DIR}/${recipe.name}.json`;
  for (const p of [PARTS_DIR, RECIPES_DIR, shown]) notALink(join(ctx.baseDir, p));
  const file = join(ctx.baseDir, shown);
  const text = `${JSON.stringify(recipe, null, 2)}\n`;
  if (existsSync(file) && JSON.stringify(recipeSchema.safeParse(await readJson(file, "Recipe").catch(() => undefined)).data) !== JSON.stringify(recipe)) {
    throw new InputError(`There already is another recipe "${recipe.name}". Choose another name, or remove ${shown} first.`);
  }
  await mkdir(join(ctx.baseDir, RECIPES_DIR), { recursive: true });
  await replaceFile(file, text);
  return shown;
}
