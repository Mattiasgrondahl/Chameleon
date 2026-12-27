// Visual DNA: measurable habits of a project's approved screens, and whether a new screen keeps them.
//
// Rules are only proposed. The owner approves them (baseline.ts), and only approved rules can fail a
// check. A role without examples stays unclassified: nothing is known, so nothing is judged.
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { InputError } from "../capture.js";
import { toHex } from "../analyze/pixels.js";
import type { RawImage } from "../compare.js";
import { loadInput } from "../inspect.js";
import type { Rect } from "../types.js";
import { propose, readApproved, sha256 } from "./baseline.js";
import { saveEvidence, sideBySide } from "./evidence.js";
import { cropImage } from "./disassemble.js";
import { rectSchema, type CheckContext } from "./page.js";
import { colorDistance, paintRegions, type RGB } from "./paint.js";
import { area, bottom, right, round2, summarizeChecks, type Check, type Verdict } from "./verdict.js";

const word = z.string().regex(/^[\w-]{1,40}$/);
const regionSchema = z.object({ role: word, variant: word.default("default"), state: word.default("rest"), box: rectSchema }).strict();
const screenSchema = z
  .object({
    image: z.string().min(1),
    scale: z.number().min(1).max(8).default(1),
    theme: word.default("default"),
    regions: z.array(regionSchema).min(1).max(200),
  })
  .strict();

export const styleSchema = z.discriminatedUnion("action", [
  z.object({ version: z.literal(1), action: z.literal("propose"), name: z.string(), screens: z.array(screenSchema).min(1).max(40), tolerance: z.number().min(0).max(50).default(1) }).strict(),
  z.object({ version: z.literal(1), action: z.literal("check"), name: z.string(), screen: screenSchema }).strict(),
]);
export type StyleSpec = z.infer<typeof styleSchema>;
type Screen = z.infer<typeof screenSchema>;
type RegionSpec = z.infer<typeof regionSchema>;

/** What is measured of one region. A value that cannot be told from the picture is left out. */
export interface Traits {
  fill?: string;
  paddingX?: number;
  paddingY?: number;
  height: number;
  radius?: number;
}

const TRAITS = ["fill", "paddingX", "paddingY", "height", "radius"] as const;
type Trait = (typeof TRAITS)[number];

const ruleSchema = z.object({
  key: z.string(),
  trait: z.enum(TRAITS),
  value: z.union([z.number(), z.string()]),
  tolerance: z.number(),
  /** Independent screens that support it. */
  support: z.number(),
  sources: z.array(z.object({ image: z.string(), value: z.union([z.number(), z.string()]) })),
});
export type Rule = z.infer<typeof ruleSchema>;
const manifestSchema = z.object({ version: z.literal(1), kind: z.literal("style"), name: z.string(), revision: z.number(), previous: z.string().nullable(), rules: z.array(ruleSchema), unresolved: z.array(z.string()),
  /** Corner radii are CSS values. Without it they are what older releases read: where the fill starts on the edge row. */
  radii: z.literal("css").optional() });

/** Colour distance from which a fill and what is around it can be told apart. */
const TOLD_APART = 6;

/** The colour just outside a box: over the middle of its top edge, else under it or beside it. */
function beside(img: RawImage, b: Rect): RGB | undefined {
  const [cx, cy] = [Math.floor(b.x + b.width / 2), Math.floor(b.y + b.height / 2)];
  const spot = [[cx, b.y - 1], [cx, b.y + b.height], [b.x - 1, cy], [b.x + b.width, cy]].find(([x, y]) => x >= 0 && y >= 0 && x < img.width && y < img.height);
  if (!spot) return undefined;
  const i = (spot[1] * img.width + spot[0]) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

/**
 * The border around a fill: one colour above it and at both sides, with a hard outer edge and no gap to
 * the fill. A shadow fades in, and an outline that stands apart has a gap, so neither counts.
 */
function borderAround(at: (x: number, y: number) => RGB | undefined, width: number, fill: Rect, inner: RGB, outside: RGB): { box: Rect; color: RGB } | undefined {
  const [mx, my] = [Math.floor(fill.x + fill.width / 2), Math.floor(fill.y + fill.height / 2)];
  const apart = (a: RGB, b: RGB) => colorDistance(a, b) > TOLD_APART;
  // From the edge of the part to the fill: first what is around the part, then nothing but the border.
  // Below 0 is outside the marked part.
  const side = (length: number, pixel: (i: number) => RGB | undefined) => {
    const inside = (i: number) => pixel(i)!;
    let from = 0;
    while (from < length && !apart(inside(from), outside)) from++;
    if (from >= length) return undefined;
    const color = inside(from);
    const before = pixel(from - 1) ?? outside;
    const beyond = pixel(from - 2) ?? before;
    const step = colorDistance(outside, color);
    // A hard edge: nearly the whole step is taken at once, with the same colour on either side of it.
    const soft = colorDistance(before, color) < 0.75 * step || colorDistance(beyond, before) > step / 3 || (from + 1 < length && colorDistance(color, inside(from + 1)) > step / 3);
    if (soft || !apart(color, inner)) return undefined;
    for (let i = from + 1; i < length; i++) if (!apart(inside(i), outside)) return undefined;
    return { from, color };
  };
  const above = side(fill.y, (i) => at(mx, i));
  const before = side(fill.x, (i) => at(i, my));
  const after = side(width - fill.x - fill.width, (i) => at(width - 1 - i, my));
  if (!above || !before || !after || apart(before.color, above.color) || apart(after.color, above.color)) return undefined;
  // The border under the fill is taken to be as thick as the one above it.
  return { color: above.color, box: { x: before.from, y: above.from, width: width - before.from - after.from, height: fill.height + 2 * (fill.y - above.from) } };
}

/** Measure one region: the flat fill away from its edges, and how far its content keeps from them. */
export function measureRegion(img: RawImage, box: Rect, radii: "css" | "edge" = "css"): Traits {
  const part = cropImage(img, { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) });
  const { regions } = paintRegions(part, { minSide: 1, max: 2000 });
  const out: Traits = { height: round2(box.height) };
  // The fill is the colour that reaches all four edges, also when content covers most of it. Without a
  // clear one (a gradient, a photo) there is none.
  // A border, or a sliver of what is around a box marked a little too large, is a thin ring outside it.
  const wide = regions.filter((r) => r.box.width >= 0.8 * part.width && r.box.height >= 0.8 * part.height && r.edge >= 0.5).sort((a, b) => area(b.box) - area(a.box));
  const ring = (r: (typeof wide)[number]) => r.pixels <= 12 * (r.box.width + r.box.height);
  const fill = wide.find((r) => !ring(r));
  if (!fill || fill.box.width < 0.9 * part.width - 12 || fill.box.height < 0.9 * part.height - 12) return out;
  const { x: fx, y: fy, width: fw, height: fh } = fill.box;
  out.fill = toHex(fill.color);
  const at = (x: number, y: number): RGB => {
    const i = (y * part.width + x) * 4;
    return [part.data[i], part.data[i + 1], part.data[i + 2]];
  };
  const isFill = (x: number, y: number) => colorDistance(at(x, y), fill.color) <= 16;
  // With a border, the CSS radius is that of the outline around the fill: inside it the curve is smaller,
  // and its first row mixes three colours. A style approved before CSS radii is read as it was then.
  const outside = radii === "css" ? beside(img, { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }) : undefined;
  const marked = (x: number, y: number): RGB | undefined => {
    // The part starts where the image does, also for a box that begins left of it or above it.
    const [px, py] = [Math.max(0, Math.round(box.x)) + x, Math.max(0, Math.round(box.y)) + y];
    const i = (py * img.width + px) * 4;
    return px >= 0 && py >= 0 && px < img.width && py < img.height ? [img.data[i], img.data[i + 1], img.data[i + 2]] : undefined;
  };
  const border = outside && borderAround(marked, part.width, fill.box, fill.color, outside);
  const { x: ox, y: oy, width: ow, height: oh } = border?.box ?? fill.box;
  const ink = border?.color ?? fill.color;
  // A rounded corner shows what is behind it: its size is where the fill starts on the edge rows.
  // On a pale page the two are close, so what counts as the fill follows from how close.
  const behind = colorDistance(border ? outside! : at(ox, oy), ink);
  const near = Math.min(16, Math.max(TOLD_APART / 2, behind / 2));
  let radius = 0;
  while (radius < Math.min(ow, oh) / 2 && colorDistance(at(ox + radius, oy), ink) > near) radius++;
  const around = border ? outside : beside(img, { x: Math.round(box.x) + fx, y: Math.round(box.y) + fy, width: fw, height: fh });
  // A square corner and a round one look the same where the fill and what is around it do.
  const told = radius > 0 || (around !== undefined && colorDistance(around, ink) > TOLD_APART);
  if (radius >= Math.min(ow, oh) / 2) radius = 0;
  else if (told) {
    // The curve leaves the first row well before the radius: where that row is half covered sits
    // about 0.94 * sqrt(r) short of r. Solved for r, so that the CSS value is what gets reported.
    let half = 0;
    while (half < radius && colorDistance(at(ox + half, oy), ink) > Math.max(TOLD_APART / 2, behind / 2)) half++;
    out.radius = radii === "css" ? Math.round(half + 0.94 * Math.sqrt(half)) : radius;
  }
  // Content: everything of another colour, looked for inside the corners' reach.
  const inset = Math.max(1, Math.ceil(Math.max(0, radius - (fx - ox)) * 0.3) + 1);
  let l = Infinity;
  let r = -1;
  let t = Infinity;
  let b = -1;
  for (let y = fy + inset; y < fy + fh - inset; y++) {
    for (let x = fx + inset; x < fx + fw - inset; x++) {
      if (isFill(x, y)) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > b) b = y;
    }
  }
  if (r >= 0) {
    // Content seldom fills the far side, so the near side is the padding, when the far one is not smaller.
    out.paddingX = Math.min(l - fx, fx + fw - 1 - r);
    out.paddingY = Math.min(t - fy, fy + fh - 1 - b);
  }
  return out;
}

const keyOf = (theme: string, r: RegionSpec): string => [theme, r.role, r.variant, r.state].join("/");

interface Sample {
  image: string;
  digest: string;
  traits: Traits;
}

/** Rules from samples: one vote per screen, and only where the screens agree. */
export function deriveRules(samples: ReadonlyMap<string, readonly Sample[]>, tolerance: number): { rules: Rule[]; unresolved: string[] } {
  const rules: Rule[] = [];
  const unresolved: string[] = [];
  for (const [key, all] of samples) {
    for (const trait of TRAITS) {
      // Twenty buttons on one screen, or one screen given twenty times, are one example.
      const byScreen = new Map<string, Sample[]>();
      for (const s of all) if (s.traits[trait] !== undefined) byScreen.set(s.digest, [...(byScreen.get(s.digest) ?? []), s]);
      if (!byScreen.size) continue;
      const votes = [...byScreen.values()].map((list) => ({ image: list[0].image, value: typical(list.map((s) => s.traits[trait] as number | string)) }));
      const value = typical(votes.map((v) => v.value));
      const agrees = votes.every((v) => off(v.value, value) <= (trait === "fill" ? 12 : Math.max(2, 2 * tolerance)));
      if (!agrees) {
        // Never averaged: two styles under one name need two names.
        unresolved.push(`${key} ${trait}: the screens disagree (${[...new Set(votes.map((v) => v.value))].join(", ")}). Give them different variants or themes.`);
        continue;
      }
      // Height follows from the content of most parts, so it needs more than one example.
      if (trait === "height" && votes.length < 2) continue;
      // The examples it comes from always fit it.
      const widest = Math.max(...votes.map((v) => off(v.value, value)));
      rules.push({ key, trait, value, tolerance: trait === "fill" ? 12 : Math.max(tolerance, round2(widest)), support: votes.length, sources: votes.slice(0, 10) });
    }
  }
  return { rules, unresolved };
}

/** The middle value; for colours the most common. */
function typical(values: readonly (number | string)[]): number | string {
  if (typeof values[0] === "number") return [...(values as number[])].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
  const count = new Map<string, number>();
  for (const v of values as string[]) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0][0];
}

const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const off = (a: number | string, b: number | string): number => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) : colorDistance(rgb(String(a)), rgb(String(b))));

export interface StyleResult {
  verdict: Verdict;
  mode: "checked" | "proposed";
  checks: Check[];
  rules?: Rule[];
  unresolved?: string[];
  approveWith?: string;
  revision?: number;
  evidence: string[];
  notes: string[];
}

async function read(ctx: CheckContext, screen: Screen): Promise<{ img: RawImage; digest: string }> {
  const path = ctx.readPath(screen.image);
  const img = await loadInput("Screen", path, screen.scale);
  for (const r of screen.regions) {
    if (r.box.x < 0 || r.box.y < 0 || right(r.box) > img.width + 1 || bottom(r.box) > img.height + 1) throw new InputError(`The ${r.role} region of ${screen.image} lies outside the image (${img.width}x${img.height}).`);
  }
  return { img, digest: sha256(await readFile(path)) };
}

export async function visualStyle(ctx: CheckContext, spec: StyleSpec): Promise<StyleResult> {
  if (spec.action === "propose") {
    const samples = new Map<string, Sample[]>();
    const seen = new Set<string>();
    const notes: string[] = [];
    for (const screen of spec.screens) {
      const { img, digest } = await read(ctx, screen);
      if (seen.has(digest)) notes.push(`${screen.image} is a copy of an earlier screen and adds no support.`);
      seen.add(digest);
      for (const r of screen.regions) {
        const key = keyOf(screen.theme, r);
        samples.set(key, [...(samples.get(key) ?? []), { image: screen.image, digest, traits: measureRegion(img, r.box) }]);
      }
    }
    const { rules, unresolved } = deriveRules(samples, spec.tolerance);
    const pale = [...samples].filter(([, all]) => all.some((s) => s.traits.fill !== undefined && s.traits.radius === undefined)).map(([key]) => key);
    if (pale.length) notes.push(`The corners of ${pale.join(", ")} cannot be read: the part and what is behind it have nearly the same colour. No rule for them is proposed.`);
    await propose(ctx.baseDir, ctx.outDir, { version: 1, kind: "style", name: spec.name, rules, unresolved, radii: "css" }, new Map());
    return {
      verdict: "unknown",
      mode: "proposed",
      checks: [],
      rules,
      unresolved,
      approveWith: `design-inspector approve ${spec.name}`,
      evidence: [],
      notes: [...notes, "These are proposals. The owner has to look at them and approve them before they can fail a check."],
    };
  }
  const approved = await readApproved(ctx.baseDir, spec.name);
  if (!approved) throw new InputError(`No approved style "${spec.name}". Propose one from finished screens, and have the owner approve it.`);
  const parsed = manifestSchema.safeParse(approved.manifest);
  if (!parsed.success) throw new InputError(`Baseline ${spec.name} is not a style this release can read. It was left as it is.`);
  const { img } = await read(ctx, spec.screen);
  const checks: Check[] = [];
  const evidence: string[] = [];
  for (const [i, r] of spec.screen.regions.entries()) {
    const key = keyOf(spec.screen.theme, r);
    const rules = parsed.data.rules.filter((x) => x.key === key);
    const id = `${r.role}-${i + 1}`;
    for (const u of parsed.data.unresolved.filter((x) => x.startsWith(`${key} `))) checks.push({ id: `${id}-open`, verdict: "unknown", detail: `No rule was approved for ${u}` });
    if (!rules.length) {
      checks.push({ id, verdict: "unknown", detail: `There is no approved example of ${key}, so it cannot be judged.` });
      continue;
    }
    const traits = measureRegion(img, r.box, parsed.data.radii ?? "edge");
    const failed: string[] = [];
    for (const rule of rules) {
      const is = traits[rule.trait];
      const name = `${id}-${rule.trait}`;
      if (is === undefined) checks.push({ id: name, verdict: "unknown", detail: `The ${WORDS[rule.trait]} of ${r.role} cannot be read from this picture.` });
      else {
        const d = off(is, rule.value);
        const ok = d <= rule.tolerance;
        checks.push({
          id: name,
          verdict: ok ? "pass" : "fail",
          detail: ok
            ? `${r.role}: ${WORDS[rule.trait]} ${is} fits.`
            : `${r.role}: ${WORDS[rule.trait]} is ${is}; approved is ${rule.value}${typeof is === "number" ? ` ± ${rule.tolerance}` : ""} (${rule.support} screen${rule.support > 1 ? "s" : ""}, for example ${rule.sources[0].image}).`,
        });
        if (!ok) failed.push(rule.trait);
      }
    }
    if (failed.length && evidence.length < 3) {
      evidence.push(await saveEvidence(ctx.outDir, `style-${id}`, await sideBySide([{ label: `${r.role} on this screen: ${failed.join(", ")}`, image: img, marks: [{ box: r.box }] }], r.box, 16)));
    }
  }
  return { verdict: summarizeChecks(checks).verdict, mode: "checked", checks, revision: parsed.data.revision, evidence, notes: [`Compared with ${join("design-baselines", spec.name)}, revision ${parsed.data.revision}.`] };
}

const WORDS: Record<Trait, string> = { fill: "colour", paddingX: "side padding", paddingY: "top and bottom padding", height: "height", radius: "corner radius" };
