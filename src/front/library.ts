// Approved parts by name, so that a new screen can use them again. design-checks/library.json holds names
// only: each entry points to a lock the owner approved, and says which revision was meant. The lock stays
// the only place where something is approved. Nothing here writes to the project.
import { existsSync } from "node:fs";
import { lstat, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { InputError } from "../capture.js";
import { approvedNames, BASELINE_DIR, readApproved, readJson, sha256 } from "../checks/baseline.js";
import { regionChange } from "../checks/debug.js";
import { saveEvidence, sideBySide } from "../checks/evidence.js";
import { lockFrom, type LockSpec } from "../checks/lock.js";
import type { CheckContext } from "../checks/page.js";
import { bottom, combineRequired, rasterCrop, right, round2, type Check } from "../checks/verdict.js";
import { loadImage, type RawImage } from "../compare.js";
import { Experiment, labelOf } from "../lab/experiment.js";
import type { Rect } from "../types.js";
import { locksFor } from "../rewind/run.js";
import { loadPart, notALink, partNames, PARTS_DIR, type LoadedPart } from "./part.js";
import { nameSchema } from "./play.js";
import { action, ask, type Action, type FrontResult } from "./result.js";
import { asStarted, type SpecOf } from "./specs.js";

export const LIBRARY_FILE = `${PARTS_DIR}/library.json`;
const MAX_BYTES = 200_000;
const MAX_PICTURE = 60_000_000;

const entrySchema = z
  .object({
    name: nameSchema,
    /** What kind of part it is: button, panel, card. */
    role: nameSchema,
    theme: nameSchema.optional(),
    /** The states it is meant for. These are words of the library: the lock knows only the steps that were taken. */
    states: z.array(nameSchema).max(12).optional(),
    lock: nameSchema,
    /** Which part of the lock, when it has more than one. */
    item: z.string().regex(/^[\w-]{1,60}$/).optional(),
    /** The approval that is meant. A later one does not take its place by itself. */
    revision: z.number().int().min(1),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    note: z.string().max(300).optional(),
  })
  .strict();
type Entry = z.output<typeof entrySchema>;
export const librarySchema = z
  .object({ version: z.literal(1), entries: z.array(entrySchema).max(200) })
  .strict()
  .refine((l) => new Set(l.entries.map((e) => e.name)).size === l.entries.length, "every entry needs a name of its own");

type Item = LockSpec["items"][number] & { box: Rect; file?: string };
interface Lock { spec: LockSpec; page: string; items: Item[]; revision: number; digest: string; dir: string }
/** An entry and what became of its approval. Only `current` ones may be reused. */
interface Known { e: Entry; status: "current" | "stale" | "withdrawn" | "unclear"; why: string; lock?: Lock; item?: Item; theme: string; /** The approved picture, once it is known to be that one. */ png?: Buffer }

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** The library lies beside the part files and is none. */
const partsOf = (ctx: CheckContext): Promise<string[]> => partNames(ctx.baseDir);
const sizeOf = (b: { width: number; height: number }): string => `${round2(b.width)} by ${round2(b.height)} px`;

async function lockNamed(ctx: CheckContext, name: string): Promise<Lock | undefined | "unreadable"> {
  try {
    const a = await readApproved(ctx.baseDir, name);
    if (!a) return undefined;
    // lockFrom checks the whole manifest, so the places and picture names in it can be used after it.
    const spec = lockFrom(a.manifest, String(a.manifest.url));
    return spec ? { spec, page: String(a.manifest.url), items: a.manifest.items as Item[], revision: a.manifest.revision, digest: a.digest, dir: a.dir } : "unreadable";
  } catch {
    return "unreadable";
  }
}

async function look(ctx: CheckContext, e: Entry): Promise<Known> {
  const lock = await lockNamed(ctx, e.lock);
  const theme = e.theme ?? (typeof lock === "object" ? lock.spec.colorScheme : "not known");
  const say = (status: Known["status"], why: string, more: Partial<Known> = {}): Known => ({ e, status, why, theme, ...more });
  if (!lock) return say("withdrawn", `the approved lock "${e.lock}" is no longer there`);
  if (lock === "unreadable") return say("unclear", `the approved lock "${e.lock}" cannot be read`);
  if (lock.revision !== e.revision || lock.digest !== e.digest) return say("stale", lock.revision !== e.revision ? `it means revision ${e.revision} of the lock "${e.lock}", and revision ${lock.revision} is approved now` : `the lock "${e.lock}" is not the one that was meant, although the revision has the same number`, { lock });
  const item = e.item ? lock.items.find((i) => i.id === e.item) : lock.items.length === 1 ? lock.items[0] : undefined;
  if (!item) return say(e.item ? "withdrawn" : "unclear", e.item ? `the lock "${e.lock}" has no part "${e.item}" any more` : `the lock "${e.lock}" has ${lock.items.length} parts, and the entry does not say which one. Add "item": one of ${lock.items.map((i) => i.id).join(", ")}`, { lock });
  if ((e.theme === "light" || e.theme === "dark") && e.theme !== lock.spec.colorScheme) return say("unclear", `the entry says ${e.theme}, and the lock was approved in ${lock.spec.colorScheme}`, { lock });
  if (item.kind === "geometry") return say("current", `approved as revision ${e.revision}`, { lock, item });
  const file = join(lock.dir, item.file ?? "");
  const info = await lstat(file).catch(() => undefined);
  const shown = `its approved picture ${BASELINE_DIR}/${e.lock}/${item.file ?? "(not named)"}`;
  if (!info?.isFile()) return say("unclear", `${shown} is missing. Put the file back, or lock the part again`, { lock });
  // The name of the picture is the start of its digest, and the manifest was approved with that name in it.
  const png = info.size <= MAX_PICTURE ? await readFile(file) : undefined;
  if (!png || `${sha256(png).slice(0, 16)}.png` !== item.file) return say("unclear", `${shown} was changed after the approval. Put the approved file back, or lock the part again`, { lock });
  return say("current", `approved as revision ${e.revision}`, { lock, item, png });
}

/** The state of the page that was approved, as far as the lock knows it. */
const openedAs = (l: Lock): string => (l.spec.steps.length ? `after ${count(l.spec.steps.length, "step")}` : "as the page opens");
/** What only the library says. Anybody can write that file, so none of it is called approved. */
const named = (k: Known): string[] => [...(k.e.theme && k.e.theme !== k.lock?.spec.colorScheme ? [k.e.theme] : []), ...(k.e.states ?? [])];
const claim = (k: Known): string => (named(k).length ? `${LIBRARY_FILE} names it for ${named(k).join(", ")}. The approval itself does not say that.` : "");

async function readLibrary(ctx: CheckContext): Promise<Known[] | undefined> {
  for (const p of [PARTS_DIR, LIBRARY_FILE]) notALink(join(ctx.baseDir, p));
  const file = join(ctx.baseDir, LIBRARY_FILE);
  if (!existsSync(file)) return undefined;
  if ((await stat(file)).size > MAX_BYTES) throw new InputError(`${LIBRARY_FILE} is larger than ${MAX_BYTES / 1000} KB. It holds names only.`);
  const r = librarySchema.safeParse(await readJson(file, "Library"));
  if (!r.success) throw new InputError(`${LIBRARY_FILE} is not valid. ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "file"}: ${i.message}`.slice(0, 200)).join("; ")}.`);
  return Promise.all(r.data.entries.map((e) => look(ctx, e)));
}

const describe = (k: Known): string => `${k.e.role}, ${k.lock?.spec.colorScheme ?? "theme not known"}${named(k).length ? `, named for ${named(k).join(", ")}` : ""}`;

export async function library(ctx: CheckContext, s: SpecOf<"library">): Promise<FrontResult> {
  const op = s.op ?? "list";
  if (op !== "compare" && s.part) throw new InputError("--part goes with library compare.");
  if (op === "list" && s.name) throw new InputError(`To see one approved part: design-inspector library show ${s.name}`);
  const all = await readLibrary(ctx);
  if (!all) return candidates(ctx, op);
  // To compare, --state is a state of the part of today, when that part has it. It asks nothing of the entry then.
  const ofPart = op === "compare" && !!s.name && !!s.part && !!s.state && !!(await loadPart(ctx, s.part)).part.play?.states?.[s.state];
  const fits = all.filter((k) => (!s.role || k.e.role === s.role) && (!s.theme || k.theme === s.theme) && (ofPart || !s.state || k.e.states?.includes(s.state)));
  if (op === "list") return list(all, fits, s, await unnamed(ctx, all));
  const named = s.name ? fits.filter((k) => k.e.name === s.name) : fits;
  if (named.length === 1) return op === "show" ? show(ctx, named[0]) : op === "compare" ? compare(ctx, named[0], s) : reuse(ctx, named[0], s);
  // Never a guess: parts with the same role can differ in theme, state or size.
  const there = s.name ? all.find((k) => k.e.name === s.name) : undefined;
  const near = (named.length ? named : s.name && !there ? all.filter((k) => k.e.name.split("-").some((w) => s.name!.split("-").includes(w)) || k.e.role === s.name) : fits).slice(0, 3);
  const next = near.map((k) => action(`${k.e.name} (${describe(k)})`, "library", { op, name: k.e.name, ...(s.part ? { part: s.part } : {}) }));
  const unlisted = !there && s.name ? (await unnamed(ctx, all)).filter((f) => f.entry.name === s.name || f.entry.lock === s.name) : [];
  if (unlisted.length) return { ...ask("input", `"${s.name}" is approved, and ${LIBRARY_FILE} does not name it yet. Add the entry shown to "entries" and choose the role yourself.`), details: { show: unlisted.slice(0, 4).map((f) => JSON.stringify(f.entry)) }, full: { entries: unlisted.map((f) => f.entry) } };
  if (there) return ask("input", `"${s.name}" (${describe(there)}) does not fit what was asked for: ${wanted(s)}. The library does not name it for that.`);
  return ask("input", s.name ? `There is no approved part "${s.name}" in ${LIBRARY_FILE}.${near.length ? " Is it one of these?" : ` It has: ${all.slice(0, 8).map((k) => k.e.name).join(", ") || "nothing yet"}.`}` : near.length ? `Which one? ${named.length} approved parts fit.` : nothing(all, s), next);
}

const wanted = (s: SpecOf<"library">): string => [s.role && `role ${s.role}`, s.theme && `theme ${s.theme}`, s.state && `state ${s.state}`].filter(Boolean).join(", ");
/** Nothing fits. A part in another theme is named, and is not offered as the same. */
function nothing(all: readonly Known[], s: SpecOf<"library">): string {
  const other = s.role ? all.filter((k) => k.e.role === s.role) : [];
  return `The library has nothing with ${wanted(s) || "that name"}.${other.length ? ` It has ${other.slice(0, 3).map((k) => `${k.e.name} (${describe(k)})`).join(", ")}, which is not the same.` : ""}`;
}

function list(all: readonly Known[], fits: readonly Known[], s: SpecOf<"library">, rest: readonly { entry: Entry; text: string }[]): FrontResult {
  const good = fits.filter((k) => k.status === "current");
  const more = rest.length ? ` ${count(rest.length, "approved part")} ${rest.length === 1 ? "is" : "are"} not in ${LIBRARY_FILE} yet: ${rest.slice(0, 4).map((f) => f.entry.name).join(", ")}${rest.length > 4 ? " and more" : ""}.` : "";
  const add = rest.length ? ["Not in the library yet. Add to \"entries\" what you want to keep, and choose the role yourself:", ...rest.slice(0, 3).map((f) => JSON.stringify(f.entry))] : [];
  if (!fits.length) return { verdict: "unknown", headline: `${all.length ? nothing(all, s) : `${LIBRARY_FILE} has no entries yet.`}${more}`, checks: [], tested: count(all.length, "entry", "entries"), ...(rest.length ? { details: { show: add }, full: { notInLibrary: rest.map((f) => f.entry) } } : {}) };
  const only = [s.state, s.theme].filter((x) => x && fits.some((k) => named(k).includes(x)));
  const checks = fits.map((k): Check => ({ id: k.e.name, verdict: k.status === "current" ? "pass" : "unknown", detail: k.status === "current" ? `${k.e.name} (${describe(k)}): ${k.why}.` : `${k.e.name} (${describe(k)}) cannot be reused as it is: ${k.why}.` }));
  return {
    verdict: combineRequired(checks.map((c) => c.verdict)), checks,
    headline: `${good.length} of ${count(fits.length, "approved part")} can be reused.${only.length ? ` That it is for ${only.join(" and ")} is what ${LIBRARY_FILE} says, not the approval.` : ""}${good.length < fits.length ? ` ${checks.find((c) => c.verdict !== "pass")!.detail}` : ""}${more}`,
    details: { show: [...good.slice(0, 12).map((k) => `${k.e.name}  ${describe(k)}, ${sizeOf(k.item!.box)}`), ...add], more: Math.max(0, good.length - 12) || undefined },
    full: { entries: fits.map((k) => ({ ...k.e, theme: k.theme, status: k.status, why: k.why })), ...(rest.length ? { notInLibrary: rest.map((f) => f.entry) } : {}) },
    tested: `${count(all.length, "entry", "entries")} in ${LIBRARY_FILE}`, skipped: ["whether the pages still look as approved: a check of the part does that"],
    notes: [`What you approved is the lock. The role, the states and other theme names are the words of ${LIBRARY_FILE}, which approves nothing.`],
    next: good.slice(0, 1).flatMap((k) => [action("See it", "library", { op: "show", name: k.e.name }), action("Plan how to use it again", "library", { op: "reuse", name: k.e.name })]),
  };
}

/** With the names of the project in place of these, every line can be used as it stands. */
const HOW = [
  `1. Name the part in a file, for example buy-lock.json: ${JSON.stringify({ version: 1, name: "buy-button", url: "shop.html", viewport: { width: 1280, height: 800 }, items: [{ id: "button", selector: "#buy", kind: "pixels" }] })}`,
  "2. Run: design-inspector check lock buy-lock.json. Look at the picture. If it is right, you approve it yourself in a terminal: design-inspector approve buy-button",
  `3. Run: design-inspector library list. It then shows the text for ${LIBRARY_FILE}.`,
];

/** The approved parts that no entry names, each with the entry that would name it. */
async function unnamed(ctx: CheckContext, all: readonly Known[]): Promise<{ entry: Entry; text: string }[]> {
  const found: { entry: Entry; text: string }[] = [];
  const taken = new Set(all.map((k) => k.e.name));
  for (const name of await approvedNames(ctx.baseDir)) {
    const l = await lockNamed(ctx, name);
    if (typeof l !== "object") continue;
    for (const i of l.items) {
      if (all.some((k) => k.e.lock === name && (k.e.item ?? (l.items.length === 1 ? i.id : undefined)) === i.id)) continue;
      const of = `${name}-${i.id}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60);
      const base = l.items.length > 1 ? of : name;
      // Two entries with one name make the whole library invalid.
      let free = base;
      for (let n = 2; taken.has(free); n++) free = `${base.slice(0, 56)}-${n}`;
      taken.add(free);
      found.push({ entry: { name: free, role: "part", theme: l.spec.colorScheme, lock: name, item: i.id, revision: l.revision, digest: l.digest }, text: `${name}, part ${i.id} (${i.selector}): ${sizeOf(i.box)}, ${l.spec.colorScheme}, revision ${l.revision}` });
    }
  }
  return found;
}

/** No library yet: what could go into one. The owner writes the file, by hand. */
async function candidates(ctx: CheckContext, op: string): Promise<FrontResult> {
  const found = await unnamed(ctx, []);
  const first = found[0];
  return {
    verdict: op === "list" ? "skipped" : "unknown", checks: [],
    headline: first ? `There is no library yet. ${count(found.length, "approved part")} could go into one.` : "There is no library yet, and nothing is approved in this project. It starts with one lock, in three steps.",
    details: { show: first ? [...found.slice(0, 8).map((f) => f.text), ...[`To add one, write this into ${LIBRARY_FILE} and choose the role yourself:`, JSON.stringify({ version: 1, entries: [first.entry] })]] : HOW },
    full: { library: { version: 1, entries: found.map((f) => f.entry) } },
    lead: first ? [`The whole file for ${LIBRARY_FILE} is under "All values". Copy what you want to keep, and write "button", "panel" or the like as the role.`] : HOW.map(asStarted),
    notes: first ? ["Nothing was written. An entry only points to what you approved."] : [],
  };
}

/** The approved picture. Undefined: only size and place were approved. */
async function approvedPicture(k: Known): Promise<{ png?: Buffer; image?: RawImage; why: string }> {
  if (!k.png) return { why: "Only its size and place were approved, not its look." };
  const image = await loadImage(k.png).catch(() => undefined);
  return image ? { image, png: await pngOf(image), why: "" } : { why: "Its approved picture is not an image." };
}
const raw = (i: RawImage) => sharp(i.data, { raw: { width: i.width, height: i.height, channels: 4 } });
const pngOf = (i: RawImage): Promise<Buffer> => raw(i).png().toBuffer();
const cut = async (i: RawImage, r: Rect): Promise<RawImage> => loadImage(await raw(i).extract({ left: r.x, top: r.y, width: r.width, height: r.height }).png().toBuffer());
/** The browser puts the edges of a box on whole pixels. The crop holds every pixel the box touches, so it can be one wider. */
function drawn(b: Rect, crop: Rect): Rect {
  const [x, y] = [Math.max(crop.x, Math.round(b.x)), Math.max(crop.y, Math.round(b.y))];
  const [width, height] = [Math.min(crop.x + crop.width, Math.round(right(b))) - x, Math.min(crop.y + crop.height, Math.round(bottom(b))) - y];
  return width > 0 && height > 0 ? { x: x - crop.x, y: y - crop.y, width, height } : { x: 0, y: 0, width: crop.width, height: crop.height };
}
type Colour = [number, number, number];
/** Whether a colour can be a letter drawn a little further on. Letters have coloured fringes, so each channel is on its own, and a thin line comes out weaker or stronger by up to the contrast that is there. */
const redrawn = (v: Colour, near: readonly Colour[]): boolean => v.every((x, c) => {
  const [least, most] = [Math.min(...near.map((q) => q[c])), Math.max(...near.map((q) => q[c]))];
  return x >= least - (most - least) - 8 && x <= most + (most - least) + 8;
});
/** Whether a colour is a mix of two of these, as a soft edge is. */
const mixOf = ([r, g, b]: Colour, near: readonly Colour[]): boolean => near.some((p, n) => near.slice(n).some((q) => {
  const [dr, dg, db] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const t = Math.max(0, Math.min(1, ((r - p[0]) * dr + (g - p[1]) * dg + (b - p[2]) * db) / (dr * dr + dg * dg + db * db || 1)));
  return Math.hypot(r - p[0] - t * dr, g - p[1] - t * dg, b - p[2] - t * db) <= 14;
}));
/**
 * Share of pixels that differ in a way that drawing the same thing less than a pixel further on does not
 * explain. `at` is where it stands on the page of today, and its edge may mix with what lies around it there.
 * What lay around the approved one is not known, so its outermost pixels are not looked for.
 */
function beyondShift(then: RawImage, page: RawImage, at: Rect): number {
  const [w, h] = [Math.min(then.width, at.width), Math.min(then.height, at.height)];
  const of = (i: RawImage, x: number, y: number): Colour => { const k = (y * i.width + x) * 4; return [i.data[k], i.data[k + 1], i.data[k + 2]]; };
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [was, is] = [of(then, x, y), of(page, at.x + x, at.y + y)];
    if (Math.abs(was[0] - is[0]) + Math.abs(was[1] - is[1]) + Math.abs(was[2] - is[2]) <= 24) continue;
    const [before, now]: [Colour[], Colour[]] = [[], []];
    for (let j = y - 1; j <= y + 1; j++) for (let i = x - 1; i <= x + 1; i++) {
      if (at.x + i < 0 || at.y + j < 0 || at.x + i >= page.width || at.y + j >= page.height) continue;
      now.push(of(page, at.x + i, at.y + j));
      before.push(i >= 0 && j >= 0 && i < w && j < h ? of(then, i, j) : now.at(-1)!);
    }
    const edge = !x || !y || x === w - 1 || y === h - 1;
    if (edge ? !mixOf(is, before) : !redrawn(is, before) || !redrawn(was, now)) n++;
  }
  return n / (w * h);
}

/** The colours that fill most of a picture, most first. Edges of letters and gradients give many small ones, which are left out. */
export function mainColours(i: RawImage): { color: string; share: number }[] {
  const n = new Map<number, number>();
  for (let p = 0; p < i.data.length; p += 4) { const c = (i.data[p] << 16) | (i.data[p + 1] << 8) | i.data[p + 2]; n.set(c, (n.get(c) ?? 0) + 1); }
  const all = i.data.length / 4;
  return [...n].filter(([, k]) => k / all >= 0.03).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c, k]) => ({ color: `#${c.toString(16).padStart(6, "0")}`, share: Math.round((k / all) * 100) }));
}
const apart = (a: string, b: string): number => [1, 3, 5].reduce((n, i) => n + Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)), 0);
const colourText = (l: ReturnType<typeof mainColours>): string => l.map((c) => `${c.color} (${c.share}%)`).join(", ");

/**
 * What could stand in place of an out-of-date entry. Only entries that can work: one for the part it means,
 * or one for each part the lock has now, to choose from.
 */
function renewed(e: Entry, l: Lock): { entries: Entry[]; say: string } {
  // "light" and "dark" must agree with the lock. Any other theme name is the library's own.
  const turned = (e.theme === "light" || e.theme === "dark") && e.theme !== l.spec.colorScheme;
  const next: Entry = { ...e, ...(turned ? { theme: l.spec.colorScheme } : {}), revision: l.revision, digest: l.digest };
  const theme = turned ? ` The lock is approved in ${l.spec.colorScheme} now, and what is shown says so.` : "";
  if (e.item ? l.items.some((i) => i.id === e.item) : l.items.length === 1) return { entries: [next], say: `If that is the part you mean, put the entry shown in place of the old one in ${LIBRARY_FILE} yourself.${theme}` };
  return { entries: l.items.map((i) => ({ ...next, item: i.id })), say: `${e.item ? `It has no part "${e.item}" now.` : "It has more than one part now."} Its parts are ${l.items.map((i) => i.id).join(", ")}. If one is the part you mean, put only that entry in place of the old one in ${LIBRARY_FILE} yourself.${theme}` };
}

function notCurrent(k: Known): FrontResult {
  const why = `"${k.e.name}" cannot be reused as it is: ${k.why}.`;
  const fresh = k.status === "stale" ? renewed(k.e, k.lock!) : undefined;
  return {
    verdict: "unknown", headline: why, checks: [{ id: k.e.name, verdict: "unknown", detail: why }],
    // The digest is printed nowhere else, so the entry is given whole. The owner still writes it.
    details: { status: k.status, ...(fresh ? { show: fresh.entries.slice(0, 8).map((e) => JSON.stringify(e)) } : {}) },
    notes: [fresh ? `Look at the lock as it is approved now. ${fresh.say}` : "The library never repairs an entry or approves anything by itself."],
    next: [action("See what else is approved", "library", { op: "list", role: k.e.role })],
  };
}

/** What was approved, in values. */
async function facts(k: Known): Promise<{ values: Record<string, unknown>; lines: string[]; png?: Buffer; image?: RawImage; why: string }> {
  const { lock, item } = k as Known & { lock: Lock; item: Item };
  const p = await approvedPicture(k);
  const colours = p.image ? mainColours(p.image) : [];
  return {
    ...p,
    values: { status: k.status, role: k.e.role, theme: lock.spec.colorScheme, ...(named(k).length ? { namedFor: named(k) } : {}), size: [round2(item.box.width), round2(item.box.height)], window: [lock.spec.viewport.width, lock.spec.viewport.height], approved: item.kind === "pixels" ? "size, place and look" : "size and place", ...(colours.length ? { colours } : {}), revision: lock.revision, page: lock.page, selector: item.selector },
    lines: [`Size ${sizeOf(item.box)} in a window of ${sizeOf(lock.spec.viewport)}, ${lock.spec.colorScheme} theme`, ...(colours.length ? [`Main colours: ${colourText(colours)}`] : []), `Approved: ${item.kind === "pixels" ? "size, place and look" : "size and place"}, ${openedAs(lock)}, revision ${lock.revision}`, ...(named(k).length ? [claim(k)] : [])],
  };
}

async function show(ctx: CheckContext, k: Known): Promise<FrontResult> {
  if (k.status !== "current") return notCurrent(k);
  const f = await facts(k);
  return {
    verdict: f.png || k.item!.kind === "geometry" ? "pass" : "unknown", checks: [],
    headline: `"${k.e.name}" is an approved ${k.e.role}, ${k.lock!.spec.colorScheme}, ${sizeOf(k.item!.box)}, ${openedAs(k.lock!)}.${[f.why, claim(k)].filter(Boolean).map((t) => ` ${t}`).join("")}`,
    details: { ...f.values, show: f.lines }, lead: [...f.lines, ...(k.e.note ? [`Note in the library: ${k.e.note}`] : [])],
    evidence: f.png ? [await saveEvidence(ctx.outDir, `library-${k.e.name}`, f.png)] : [],
    skipped: ["corners and type as CSS values: a lock keeps a picture and a size"],
    next: [action("Plan how to use it again", "library", { op: "reuse", name: k.e.name })],
  };
}

/** The steps that lead to a state of a part, to tell whether a lock was made in it. */
const stepsTo = (p: LoadedPart, state?: string): string => JSON.stringify([...p.part.steps, ...((state && p.part.play?.states?.[state]) || [])]);

/** A part of today next to the approved one. Only what is different, and no word on which one is better. */
async function compare(ctx: CheckContext, k: Known, s: SpecOf<"library">): Promise<FrontResult> {
  if (!s.part) return ask("target", `Which part should be compared with "${k.e.name}"?`, (await partsOf(ctx)).slice(0, 4).map((part) => action(part, "library", { op: "compare", name: k.e.name, part })));
  if (k.status !== "current") return notCurrent(k);
  const part = await loadPart(ctx, s.part);
  const { lock, item } = k as Known & { lock: Lock; item: Item };
  if (part.part.colorScheme !== lock.spec.colorScheme) {
    return { verdict: "unknown", headline: `Not compared: "${k.e.name}" was approved in the ${lock.spec.colorScheme} theme, and "${s.part}" is ${part.part.colorScheme}.`, checks: [], part, next: [action("Look for the other theme", "library", { op: "list", role: k.e.role, theme: part.part.colorScheme })] };
  }
  const e = await Experiment.start(ctx, part, { uses: { play: s.state !== undefined }, budget: "quick" });
  const at = { width: part.part.viewport.width, ...(s.state ? { state: s.state } : {}) };
  const sight = await e.look(at);
  const box = sight.boxes.get(part.part.target);
  if (!box) return { verdict: "unknown", headline: `Not compared: ${part.part.target} is not visible at ${sight.label}.`, checks: [], part };
  const checks: Check[] = [];
  const put = (id: string, verdict: Check["verdict"], detail: string) => void checks.push({ id, verdict, detail });
  const [dw, dh] = [round2(box.width - item.box.width), round2(box.height - item.box.height)];
  const same = Math.abs(dw) <= item.tolerance && Math.abs(dh) <= item.tolerance;
  put("size", same ? "pass" : "fail", same ? `Its size is as approved: ${sizeOf(box)}.` : `It is ${sizeOf(box)}, approved ${sizeOf(item.box)}.`);
  const f = await facts(k);
  const crop = rasterCrop(box, sight.image);
  const evidence: string[] = [];
  if (!f.image) put("look", "unknown", f.why);
  else if (!crop || crop.width * crop.height < 0.9 * box.width * box.height) put("look", "unknown", "Part of it lies outside the window, so its look was not compared.");
  else {
    const inside = drawn(box, crop);
    const place = { ...inside, x: inside.x + crop.x, y: inside.y + crop.y };
    const now = await cut(sight.image, place);
    const [a, b] = [mainColours(f.image), mainColours(now)];
    if (a[0] && b[0]) put("colour", apart(a[0].color, b[0].color) > 24 ? "fail" : "pass", `Its main colour is ${b[0].color}, approved ${a[0].color}.`);
    // Pixels are only compared at the same size: a wider button is another picture everywhere.
    if (lock.spec.masks.some((m) => m.x < item.box.x + item.box.width && item.box.x < m.x + m.width && m.y < item.box.y + item.box.height && item.box.y < m.y + m.height)) put("look", "unknown", "Part of the approved picture was masked, so the rest of its look was not compared.");
    else if (!same) put("look", "unknown", "The sizes differ, so the pictures were not compared point by point.");
    else {
      const then = await cut(f.image, drawn(item.box, { x: Math.max(0, Math.floor(item.box.x + 1e-6)), y: Math.max(0, Math.floor(item.box.y + 1e-6)), width: f.image.width, height: f.image.height }));
      const share = regionChange(then, now, { x: 0, y: 0, width: then.width, height: then.height }) ?? 1;
      const shifted = [box.x - item.box.x, box.y - item.box.y, right(box) - right(item.box), bottom(box) - bottom(item.box)].some((d) => Math.abs(d - Math.round(d)) > 0.02);
      if (share > item.pixelTolerance && shifted && beyondShift(then, sight.image, place) <= item.pixelTolerance) put("look", "unknown", `Its look cannot be told exactly: it stands at ${round2(box.x)}, ${round2(box.y)}, and the approved one at ${round2(item.box.x)}, ${round2(item.box.y)}. On another part of a pixel, edges and letters are drawn a little differently, and what differs is no more than that. Put both on whole pixels to compare thin edges and letters.`);
      else put("look", share > item.pixelTolerance ? "fail" : "pass", share > item.pixelTolerance ? `${(share * 100).toFixed(1)}% of its picture differs: words, corners, type or colours.` : "Its picture is as approved, words and corners included.");
    }
    evidence.push(await saveEvidence(ctx.outDir, `library-${k.e.name}-compare`, await sideBySide([{ label: `Approved: ${k.e.name}`, image: f.image }, { label: `Now: ${part.key}`, image: now }], { x: 0, y: 0, width: Math.max(f.image.width, now.width), height: Math.max(f.image.height, now.height) }, 0)));
  }
  const bad = checks.filter((c) => c.verdict === "fail");
  const [was, is] = [lock.spec.viewport, { width: at.width, height: part.part.viewport.height }];
  const windows = was.height !== is.height ? `It was approved in a window of ${sizeOf(was)} and looked at in one of ${sizeOf(is)}.`
    : was.width !== is.width ? `It was approved in a window ${was.width} px wide and looked at in one ${is.width} px wide.` : "";
  return {
    verdict: combineRequired(checks.map((c) => c.verdict)), checks, evidence, part, 
    notes: ["This is a comparison. It approves nothing and changes no lock.", ...(windows ? [windows] : []), ...(named(k).length ? [claim(k)] : []), ...(stepsTo(part, s.state) !== JSON.stringify(lock.spec.steps) ? [`"${k.e.name}" was approved ${openedAs(lock)}. "${part.key}" was looked at ${s.state ? `in the state "${s.state}"` : "as its part file opens it"}.`] : []), ...sight.notes],
    headline: bad.length ? `"${part.key}" is not like "${k.e.name}". ${bad[0].detail}${windows && bad[0].id === "size" ? ` ${windows} A size that follows the window can be the reason.` : ""}` : checks.some((c) => c.verdict === "unknown") ? `"${part.key}" could only be compared in part with "${k.e.name}". ${checks.find((c) => c.verdict === "unknown")!.detail}` : `"${part.key}" looks like "${k.e.name}" at ${labelOf(at)}.`,
    details: { approved: f.values, now: { size: [round2(box.width), round2(box.height)] } }, tested: `${labelOf(at)}, ${lock.spec.colorScheme} theme`,
    skipped: ["other widths and states", "whether it does the same when it is used"], where: Object.fromEntries(bad.map((c) => [c.id, { ...at, check: c.id }])),
    next: bad.length ? [action("Plan how to use the approved one", "library", { op: "reuse", name: k.e.name })] : [],
  };
}

/** What to use again, where it is, and what is not covered by the approval. A plan, and no edit. */
async function reuse(ctx: CheckContext, k: Known, s: SpecOf<"library">): Promise<FrontResult> {
  if (k.status !== "current") return notCurrent(k);
  const { lock, item } = k as Known & { lock: Lock; item: Item };
  const f = await facts(k);
  // The same selector on another page is another part.
  const parts = (await Promise.all((await partsOf(ctx)).map(async (n) => {
    const p = await loadPart(ctx, n).catch(() => undefined);
    return p?.part.target === item.selector && (await locksFor(ctx, p.part.url)).sure.includes(k.e.lock) ? [p] : [];
  }))).flat();
  // A state counts as approved only when the steps of the lock are the ones that lead to it.
  const states = parts.flatMap((p) => Object.keys(p.part.play?.states ?? {}).map((n) => ({ n, is: stepsTo(p, n) === JSON.stringify(lock.spec.steps) })));
  const approved = [...new Set(states.flatMap((x) => (x.is ? [x.n] : [])))];
  const missing = [...new Set(states.map((x) => x.n))].filter((n) => !approved.includes(n));
  const plan = [
    `Reuse ${item.selector} of ${lock.page}: the same markup, classes and design tokens, not a copy of its values.`,
    ...(parts.length ? [`It is described here as the part ${parts.map((p) => `"${p.key}"`).join(", ")}.`] : []),
    ...f.lines,
    ...(approved.length ? [`Approved states: ${approved.join(", ")}. The steps of the lock lead there.`] : []),
    `Not approved: ${[...missing.map((n) => `the state "${n}"`), `the ${lock.spec.colorScheme === "light" ? "dark" : "light"} theme`, `windows other than ${lock.spec.viewport.width} px wide`].join(", ")}.`,
    `Afterwards: describe the new one in ${PARTS_DIR}/<part>.json, compare it with this one, and check that the lock "${k.e.lock}" still holds.`,
  ];
  const next: Action[] = [action("Compare the new one with it", "library", { op: "compare", name: k.e.name, part: "<part>" }), ...parts.slice(0, 1).map((p) => action("Check that the approved one is unchanged", "auto", { part: p.key }))];
  return {
    verdict: "skipped", checks: [], lead: plan, headline: `Reuse "${k.e.name}" (${describe(k)}). It is a plan: nothing was changed.`,
    details: { show: plan }, full: { plan, approved: f.values, states: { approved, notApproved: missing }, asked: s },
    evidence: f.png ? [await saveEvidence(ctx.outDir, `library-${k.e.name}`, f.png)] : [], next,
    notes: [...(f.why ? [f.why] : []), "The plan is about how it was approved. Whether the page still looks like that was not checked now."],
  };
}
