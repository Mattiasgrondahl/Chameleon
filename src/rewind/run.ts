// Visual Rewind: keep how one component looks at chosen moments, and bring single paint properties of an
// earlier look back to the component as it is today.
//
//   record   save today's look
//   history  list the saved looks and write the timeline page
//   preview  put chosen values on today's page in a throwaway browser and check what survives
//   plan     check that the page is still the one the preview was made on, and say what to change
//   verify   look at the edited page fresh, with nothing put on it
//
// Nothing here edits a project, approves a baseline or removes a saved look.
import { existsSync } from "node:fs";
import { lstat, readdir, readFile, rm } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { InputError } from "../capture.js";
import { approvedNames, readApproved, readJson, sha256 } from "../checks/baseline.js";
import { saveEvidence, sideBySide } from "../checks/evidence.js";
import { lockFrom, visualLock } from "../checks/lock.js";
import { rectSchema, StepError, type CheckContext } from "../checks/page.js";
import { rasterCrop, unionOf, type Check, type Verdict } from "../checks/verdict.js";
import type { CheckOutcome } from "../checks/run.js";
import { loadImage, type RawImage } from "../compare.js";
import { normaliseUrl } from "../inspect.js";
import { redactUrl } from "../redact.js";
import { ensureOutDir, replaceFile } from "../report.js";
import { readOwnPackage } from "../doctor.js";
import type { Rect } from "../types.js";
import { assertClean, BUSY, WITHOUT, canBeSeen, changedPixels, colourShows, FAINT, crop, grow, observe, OutOfTime, paintOn, pool, whole, type Paint, type Shot } from "./engine.js";
import { componentDigest, componentSchema, encodePaint, expandFields, FIELDS, GROUPS, rewindStatus, widthsOf, type Component, type Field, type FieldValues, type RewindStatus } from "./spec.js";
import { addLook, forget, listLooks, named, MAX_STORE_BYTES, openStore, putPlan, readImage, readLook, readPlan, usage, type Identity, type LookRecord, type Store } from "./store.js";
import { clippedByCorners, differences, harderToSee, isInside, outsideCorners, pageName, settle, slim, TRAITS, withoutMotion, type Contrast, type Difference, type Row, type Survey } from "./survey.js";
import { lit, outsideRound, stillClear, vanished, type Lit } from "./standout.js";
import { writeTimeline, type TimelineShot } from "./timeline.js";

export const REWIND_OPS = ["record", "history", "preview", "plan", "verify"] as const;

export const rewindSchema = z
  .object({
    version: z.literal(1),
    op: z.enum(REWIND_OPS),
    /** The component file. */
    file: z.string().min(1),
    /** record: a name for this look. */
    label: z.string().max(80).optional(),
    /** record: show what would be saved, and save nothing. */
    dry: z.boolean().optional(),
    /** preview: id of the saved look. */
    from: z.string().max(60).optional(),
    /** preview: background, corners, border, text, or single properties. */
    fields: z.array(z.string().max(60)).max(14).optional(),
    /** preview: the owner looked, and it is the same part although its tag, id or place changed. */
    rebind: z.boolean().optional(),
    /** plan, verify: id of the plan a passed preview gave. */
    plan: z.string().max(60).optional(),
    /** verify: another address of the edited page, such as a copy. */
    url: z.string().max(2000).optional(),
    /** history: 1 is the newest ten. */
    page: z.number().int().min(1).max(100).optional(),
  })
  .strict();
export type RewindSpec = z.infer<typeof rewindSchema>;

export interface RewindResult {
  verdict: Verdict;
  headline: string;
  checks: Check[];
  details: Record<string, unknown>;
  evidence: string[];
  notes: string[];
}

/** Longest time for one preview or verification. */
const LIMIT_MS = 240_000;
const AT_ONCE = 6;
/** Unmasked share of the part below which nothing is said about it. */
const MIN_OPEN = 0.2;
const PAGE = 10;

interface Opened {
  c: Component;
  store: Store;
  url: string;
  folder: string;
  /** The component file as the caller can type it again. */
  shown: string;
}

async function open(ctx: CheckContext, spec: RewindSpec): Promise<Opened> {
  const file = ctx.readPath(spec.file);
  const parsed = componentSchema.safeParse(await readJson(file, "Component file"));
  if (!parsed.success) {
    const list = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "file"}: ${i.message}`);
    throw new InputError(`The component file is not valid. ${list.join("; ")}.`);
  }
  const folder = dirname(file);
  const short = relative(ctx.baseDir, resolve(file)).replace(/\\/g, "/");
  return { c: parsed.data, folder, url: parsed.data.url, store: await openStore(folder, parsed.data.component, [ctx.baseDir]), shown: /^[\w./ -]+$/.test(short) ? (/ /.test(short) ? `"${short}"` : short) : "<component file>" };
}

export async function rewind(ctx: CheckContext, spec: RewindSpec): Promise<RewindResult> {
  const o = await open(ctx, spec);
  const result = await { record, history, preview, plan: handOff, verify }[spec.op](ctx, o, spec);
  return { ...result, details: { component: o.c.component, ...result.details }, notes: [...new Set([...o.store.notes, ...result.notes])] };
}

/** Remove saved looks or plans. Only the CLI calls this, for the owner; without `sure` it only counts. */
export async function forgetLooks(ctx: CheckContext, file: string, what: { id: string } | "all" | "plans", sure: boolean): Promise<string> {
  const { store, c } = await open(ctx, { version: 1, op: "history", file });
  const listed = (l: string[]) => `${l.slice(0, 3).join(", ")}${l.length > 3 ? ` and ${l.length - 3} more` : ""}`;
  if (!sure) {
    const one = typeof what === "object" ? await named(store, what.id) : undefined;
    const also = await copiesOf(ctx.outDir, c.component, what);
    const n = (await listLooks(store)).looks.length;
    const k = what === "all" ? new Set((await recordedChecks(store.dir)).files.map((f) => f.split(".")[0])).size : 0;
    return `Would remove ${what === "all" ? `all ${n} saved ${n === 1 ? "look" : "looks"}${k ? `, ${k} recorded ${k === 1 ? "check" : "checks"}` : ""} and every plan` : what === "plans" ? "every plan" : `${what.id}${one?.record && one.plans.length ? ` and ${plansFrom(one.plans.length)}` : ""}`} of ${c.component} in ${store.dir}${also.length ? `, and in the report folder ${also.join(", ")}` : ""}.${mayShow(one?.unread ?? 0)} This cannot be undone. Add --yes to do it.`;
  }
  const r = await forget(store, what);
  if (what === "all") {
    const old = await recordedChecks(store.dir);
    for (const f of old.files) {
      r.bytes += (await lstat(join(old.dir, f))).size;
      await rm(join(old.dir, f), { force: true });
      r.removed++;
    }
  }
  const copies = await copiesOf(ctx.outDir, c.component, what);
  for (const f of copies) await rm(join(ctx.outDir, f), { force: true });
  const said = `Removed ${r.removed} ${r.removed === 1 ? "file" : "files"} of ${c.component}, ${Math.round(r.bytes / 1000)} KB${copies.length ? `, and ${copies.length === 1 ? "the copy" : `${copies.length} copies`} of it in the report folder (${copies.slice(0, 3).join(", ")}${copies.length > 3 ? ", ..." : ""})` : ""}. Approved baselines were not touched.${r.plans ? ` With it went ${plansFrom(r.plans)}: without the look it cannot be used.` : ""}${mayShow(r.unread)}`;
  // Pictures that stay although they were to go are an error, so that a script does not take it for done.
  if (r.kept) throw new InputError(`${r.kept} saved ${r.kept === 1 ? "picture was" : "pictures were"} kept, because of ${listed(r.because)}: it names ${r.kept === 1 ? "the picture" : "a picture"} or cannot be read. Move it out of ${store.dir}; the next forget then removes what is left. Done so far: ${said}`);
  return `${said}${what === "all" && r.others.length ? ` Left alone, because it was not made here: ${listed(r.others)} in ${store.dir}.` : ""}`;
}

const plansFrom = (n: number): string => (n === 1 ? "the plan made from it" : `the ${n} plans made from it`);
const mayShow = (unread: number): string => (unread ? ` ${unread} ${unread === 1 ? "plan" : "plans"} could not be read, so may show this look too. "rewind forget --plans" removes every plan.` : "");

/** What `history --record` kept for the part of this name. Only files it made itself, and nothing behind a link. */
async function recordedChecks(storeDir: string): Promise<{ dir: string; files: string[] }> {
  const dir = join(dirname(storeDir), "_checks", basename(storeDir));
  for (const d of [dirname(dir), dir]) if (await lstat(d).then((s) => s.isSymbolicLink() || !s.isDirectory(), () => true)) return { dir, files: [] };
  return { dir, files: (await readdir(dir, { withFileTypes: true })).filter((f) => f.isFile() && /^check-\d{6}-[0-9a-f]{8}\.(json|png)$/.test(f.name)).map((f) => f.name) };
}

/**
 * Pictures and pages this component left in the report folder: they show what is forgotten. They go by
 * the name of the component, so those of another component file with the same name count too.
 * Nothing behind a link is looked at: no picture is ever written there.
 */
async function copiesOf(outDir: string, component: string, which: { id: string } | "all" | "plans"): Promise<string[]> {
  const out: string[] = [];
  const plansOnly = which === "plans";
  // Several dashes are one in the name of a picture.
  const start = (of: string): string => `${of}-${component}-`.replace(/-+/g, "-");
  const shows: [string, RegExp][] = [
    [start("rewind"), plansOnly ? /^(then-now|preview-\d+)\.png$/ : /^(now|then-now|(preview|verify)-\d+)\.png$/],
    ...(which === "all" ? [[start("history"), /^(now|then-now|\d+)\.png$/] as [string, RegExp]] : []),
  ];
  const linked = async (path: string): Promise<boolean> => lstat(path).then((s) => s.isSymbolicLink(), () => true);
  if (await linked(outDir)) return out;
  const filesIn = async (dir: string): Promise<string[]> => ((await linked(join(outDir, dir))) ? [] : (await readdir(join(outDir, dir), { withFileTypes: true }).catch(() => [])).flatMap((f) => (f.isFile() ? [f.name] : [])));
  // The name of a picture ends after 60 characters: of a long component it can have lost what comes last.
  const cut = (f: string, first: string): boolean => f.length === 64 && ["now", "then-now", "preview-", "verify-"].some((end) => `${first}${end}`.startsWith(f.slice(0, -4)));
  for (const f of await filesIn("evidence")) if (shows.some(([first, end]) => (f.startsWith(first) && end.test(f.slice(first.length))) || cut(f, first))) out.push(join("evidence", f));
  // These files are written again by every command, for whichever component it was about. They say which.
  const read = async (name: string): Promise<string> => ((await lstat(join(outDir, name)).catch(() => undefined))?.isFile() ? readFile(join(outDir, name), "utf8").catch(() => "") : "");
  const field = async (name: string, of: (v: any) => unknown): Promise<boolean> => { try { return of(JSON.parse(await read(name))) === component; } catch { return false; } };
  if (await field("rewind-plan.json", (v) => v.componentKey)) out.push("rewind-plan.json");
  if (plansOnly) return out;
  if ((await read("rewind.html")).includes(`<meta name="rewind-component" content="${component}">`)) out.push("rewind.html");
  if (await field("check-rewind.json", (v) => v.details?.component)) out.push("check-rewind.json", ...(existsSync(join(outDir, "check-rewind.html")) ? ["check-rewind.html"] : []));
  if (which !== "all") return out;
  // What "history" said about the recorded checks, which go with the looks.
  if (await field("check-history.json", (v) => v.component)) out.push("check-history.json", ...(existsSync(join(outDir, "check-history.html")) ? ["check-history.html"] : []));
  for (const f of await filesIn("runs")) if (f.endsWith(".json") && (await field(join("runs", f), (v) => (v.check === "history" ? v.part?.key : undefined)))) out.push(join("runs", f));
  return out;
}

const clip = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** A result as an agent gets it: what decides, once. Everything else is in the file it names. */
export function compactRewind(r: CheckOutcome): Record<string, unknown> {
  // The same thing at two widths is one problem.
  const same = new Map<string, { verdict: string; widths: string[]; text: string }>();
  for (const p of r.problems) {
    const [, w, text] = /^At (\d+) px (.*)$/s.exec(p.detail) ?? [undefined, "", p.detail];
    const key = `${p.verdict} ${text}`;
    const had = same.get(key);
    if (had) had.widths.push(w ?? "");
    else same.set(key, { verdict: p.verdict, widths: w ? [w] : [], text });
  }
  const all = [...same.values()];
  // Not sent: the folder of the saved looks, which holds the name of the user. The command line and the result file have it.
  const { selection: _s, stays: _t, preserve: _p, looks, component: _c, timeline, planFile: _f, notPossible, keptIn: _k, values, ...details } = r.details;
  const list = looks as { id: string; at?: string; label?: string; changed?: string[]; otherTrack?: string; unavailable?: string }[] | undefined;
  return {
    verdict: r.verdict,
    headline: clip(r.headline, 420),
    ...(all.length && all[0].text !== r.headline
      ? { problems: all.slice(0, 4).map((p) => ({ verdict: p.verdict, detail: clip(`${p.widths.length ? `At ${p.widths.join(" and ")} px ` : ""}${p.text}`, 260) })), ...(all.length > 4 ? { moreProblems: all.length - 4 } : {}) }
      : {}),
    ...(r.passed ? { passed: r.passed } : {}),
    ...details,
    // Each value as it is. One that could not be read keeps its reason.
    ...(values ? { values: Object.fromEntries(Object.entries(values as FieldValues).map(([field, v]) => [field, "value" in v ? v.value : v])) } : {}),
    ...(Array.isArray(notPossible) ? { notPossible: clip(notPossible.map((n: unknown) => (typeof n === "string" ? n : Object.values(n as object).join(": "))).join("; "), 300) } : {}),
    ...(list ? { looks: list.map((l) => ({ id: l.id, ...(l.unavailable ? { unavailable: clip(l.unavailable, 60) } : { at: l.at?.slice(0, 16), label: clip(l.label ?? "", 40) }), ...(l.otherTrack ? { otherTrack: clip(l.otherTrack, 40) } : {}), ...(l.changed?.length ? { changed: `${clip(l.changed[0], 60)}${l.changed.length > 1 ? ` and ${l.changed.length - 1} more` : ""}` } : {}) })) } : {}),
    ...(r.evidence.length ? { evidence: r.evidence.slice(0, 4) } : {}),
    ...(r.notes.length ? { notes: r.notes.slice(0, 2).map((n) => clip(n, 200)) } : {}),
    file: r.file,
    ...(timeline ? { timeline } : {}),
  };
}

// ---- record ----

const lastPart = (url: string): string => {
  try {
    return (basename(new URL(url).pathname) || new URL(url).host).slice(0, 200);
  } catch {
    return basename(url.split(/[?#]/)[0]).slice(0, 200);
  }
};

async function record(ctx: CheckContext, o: Opened, spec: RewindSpec): Promise<RewindResult> {
  const { c, store } = o;
  const s = await observe(ctx, c, o.url, { width: c.viewport.width });
  assertClean(s);
  const open = uncovered(s);
  if (open) throw new InputError(`Not recorded, so that nothing private is saved by accident: ${open}`);
  if (s.notes.includes(BUSY)) {
    const two = await observe(ctx, c, o.url, { width: c.viewport.width });
    assertClean(two);
    if (changedPixels(s.image, two.image, [...s.ignore, ...two.ignore], s.target!.box).count) throw new InputError('Not recorded: the page keeps loading data and the component does not look the same twice. List what changes by itself in "ignore".');
  }
  const t = s.target!;
  t.fields = asSeen(s);
  const cut = await crop(s.image, t.box);
  if (!cut) throw new InputError(`${c.target} lies outside the ${c.viewport.width}x${c.viewport.height} window. Raise the viewport height in the component file.`);
  const partly = cut.box.width * cut.box.height < 0.98 * t.box.width * t.box.height;
  const evidence = [await saveEvidence(ctx.outDir, `rewind-${c.component}-now`, cut.png)];
  const painted = s.redact.filter((r) => overlaps(r, cut.box)).length;
  const shut = Math.round((1 - openShare(s)) * 100);
  const notes = [...s.notes, ...(shut >= 50 ? [`${shut}% of the part is painted over or ignored, because it is in "redact" or "ignore" or is a private field. A look with so little in it cannot be brought back.`] : []), ...(partly ? ["Part of the component lies outside the window, so the picture does not show all of it."] : []), "Kept: the picture of this part, its paint values and where it was seen. Not kept: page source, text, cookies or anything typed."];
  const { looks } = await listLooks(store);
  const last = looks.filter((l): l is LookRecord => !("unavailable" in l)).at(-1);
  const same = last && last.picture.sha === sha256(cut.png) && last.state === c.state && last.colorScheme === c.colorScheme && JSON.stringify(last.fields) === JSON.stringify(t.fields) && (spec.label === undefined || spec.label === last.label);
  const about = { component: c.component, state: c.state, viewport: `${c.viewport.width}x${c.viewport.height}`, colorScheme: c.colorScheme, paintedOver: painted, values: t.fields };
  if (spec.dry) return { verdict: "pass", headline: "Nothing was saved. This is the picture that would be.", checks: [], details: about, evidence, notes };
  if (same) return { verdict: "pass", headline: `${c.component} looks as in ${last.id}, the last saved look, so nothing was added.`, checks: [], details: { ...about, id: last.id, already: true }, evidence, notes };
  const r = await addLook(
    store,
    o.folder,
    {
      at: new Date().toISOString(), label: spec.label ?? "", viewport: c.viewport, colorScheme: c.colorScheme, state: c.state, target: c.target, page: lastPart(normaliseUrl(o.url, ctx.baseDir)), browser: s.browser, tool: readOwnPackage().version ?? "",
      identity: t.identity as Identity, box: t.box, partly, fields: t.fields as LookRecord["fields"], redacted: painted, width: cut.box.width, height: cut.box.height,
    },
    cut.png,
  );
  const used = await usage(store);
  return { verdict: "pass", headline: `Saved as ${r.id}${r.label ? ` ("${r.label}")` : ""}. ${used.records} ${used.records === 1 ? "look" : "looks"} of ${c.component} so far.`, checks: [], details: { ...about, id: r.id, keptIn: store.dir, usedMB: Math.round(used.bytes / 1e4) / 100, limitMB: MAX_STORE_BYTES / 1e6 }, evidence, notes };
}

/** The values of a look, without the colours that could not be seen in it: nobody chose those by looking at it. */
function asSeen(s: Shot): FieldValues {
  const t = s.target!;
  const out = { ...t.fields };
  const drop = (f: Field, no: string) => { if ("value" in out[f]) out[f] = { no }; };
  if (t.faded) for (const f of FIELDS) if (f.endsWith("color")) drop(f, t.faded);
  const v = out["background-color"];
  if ("value" in v && !colourShows(s, String(v.value))) drop("background-color", "something covers it");
  return out;
}

const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const covers = (a: Rect, b: Rect): boolean => a.x <= b.x + 1 && a.y <= b.y + 1 && a.x + a.width >= b.x + b.width - 1 && a.y + a.height >= b.y + b.height - 1;

/** Why a picture of this page must not be kept or shown: something that should be painted over is not. */
function uncovered(s: Shot): string | undefined {
  if (s.survey.truncated) return MANY;
  if (s.unmatched.length) return `${s.unmatched[0]}, which should be painted over, matches nothing. Correct "redact" in the component file.`;
  if (s.target && s.frames.some((f) => overlaps(grow(f, -1), s.target!.box) && !s.redact.some((r) => covers(r, f)))) return 'an embedded frame lies in the component, and what it shows cannot be checked. Add it to "redact" in the component file.';
  return undefined;
}

const MANY = "The page has more elements than are read, so some were not looked at. Use a page with less on it.";

// ---- history ----

/** What differs from the look before it, in a few words. */
function changes(a: LookRecord | undefined, b: LookRecord): string[] {
  if (!a) return [];
  const show = (f: Field, r: LookRecord) => { const v = r.fields[f]; return "value" in v ? String(v.value) : "none"; };
  const out = FIELDS.filter((f) => show(f, a) !== show(f, b)).map((f) => `${f} ${show(f, a)} to ${show(f, b)}`);
  return out.length > 4 ? [...out.slice(0, 4), `${out.length - 4} more`] : out;
}

async function history(ctx: CheckContext, o: Opened, spec: RewindSpec): Promise<RewindResult> {
  const { c, store } = o;
  const { looks, notes } = await listLooks(store);
  if (!looks.length) {
    return { verdict: "unknown", headline: `No look of ${c.component} was saved yet. Save today's with: design-inspector rewind record ${o.shown} --label "name". Earlier looks cannot be recovered.`, checks: [], details: { looks: [], total: 0 }, evidence: [], notes };
  }
  // The page as it is now, for the timeline. A page that cannot be opened does not hide the history.
  let today: Shot | undefined;
  try {
    today = await observe(ctx, c, o.url, { width: c.viewport.width });
    const off = today.stop ?? uncovered(today);
    if (off) {
      notes.push(`Today's page is not shown: ${off}`);
      today = undefined;
    }
  } catch (err) {
    notes.push(`Today's page is not shown: ${(err as Error).message}`);
  }
  const page = spec.page ?? 1;
  const newest = [...looks].reverse();
  const readable = looks.filter((l): l is LookRecord => !("unavailable" in l));
  const shown = newest.slice((page - 1) * PAGE, page * PAGE).map((l) => ("unavailable" in l ? { id: l.id, unavailable: l.unavailable } : { id: l.id, at: l.at, label: l.label, state: l.state, colorScheme: l.colorScheme, viewport: `${l.viewport.width}x${l.viewport.height}`, ...(track(c, l) ? { otherTrack: track(c, l) } : {}), changed: changes(readable[readable.indexOf(l) - 1], l) }));
  await timeline(ctx, o, { today });
  return { verdict: "pass", headline: `${looks.length} saved ${looks.length === 1 ? "look" : "looks"} of ${c.component}. The timeline is in rewind.html.`, checks: [], details: { total: looks.length, page, pages: Math.ceil(looks.length / PAGE), looks: shown, keptIn: store.dir, timeline: "rewind.html" }, evidence: [], notes };
}

/** Why a look belongs to another state or theme than the component file asks for. */
const track = (c: Component, l: LookRecord): string | undefined => (l.state !== c.state ? `state ${l.state}` : l.colorScheme !== c.colorScheme ? `${l.colorScheme} theme` : undefined);

// ---- which part, which values ----

/** Whether today's part is the one that was recorded. `block`: never carried over. `ask`: a person has to look. */
function samePart(was: LookRecord, now: Shot, c: Component): { block?: string; ask: string[]; notes: string[] } {
  const [a, b] = [was.identity, now.target!.identity];
  const other = track(c, was);
  if (other) return { block: `${was.id} was recorded in another setting (${other}). Record a look in this one, or use a component file for that one.`, ask: [], notes: [] };
  if (a.role !== b.role || a.type !== b.type) return { block: `${c.target} was a ${a.role || a.tag}${a.type ? ` (${a.type})` : ""} when ${was.id} was recorded and is a ${b.role || b.tag}${b.type ? ` (${b.type})` : ""} now, so it is another kind of part. Record it under a component name of its own.`, ask: [], notes: [] };
  const ask: string[] = [];
  if (a.tag !== b.tag) ask.push(`it was <${a.tag}>, now <${b.tag}>`);
  if (a.id !== b.id) ask.push(`its id was "${pageName(a.id)}", now "${pageName(b.id)}"`);
  if (a.around.join(" ") !== b.around.join(" ")) ask.push("it is inside other parts than before");
  if (was.viewport.width !== c.viewport.width) ask.push(`it was recorded at ${was.viewport.width} px and is shown at ${c.viewport.width} px`);
  if (a.parts.length >= 3) {
    const left = [...b.parts];
    const kept = a.parts.filter((p) => { const i = left.indexOf(p); if (i >= 0) left.splice(i, 1); return i >= 0; }).length;
    if (kept / a.parts.length < 0.5) ask.push(`only ${kept} of the ${a.parts.length} parts it had are still in it`);
  }
  return { ask, notes: a.name !== b.name ? ["Its heading or label is different from when it was recorded."] : [] };
}

interface Chosen {
  paint: (Paint & { from: string | number })[];
  /** Asked for and not possible. */
  no: { field: Field; why: string }[];
  /** Asked for and already so. */
  same: Field[];
}

function choose(was: FieldValues, now: FieldValues, fields: readonly Field[]): Chosen {
  const out: Chosen = { paint: [], no: [], same: [] };
  for (const field of fields) {
    const [h, n] = [was[field], now[field]];
    if ("no" in h) out.no.push({ field, why: `in the saved look ${h.no}` });
    else if ("no" in n) out.no.push({ field, why: `today ${n.no}` });
    else if (h.value === n.value) out.same.push(field);
    else {
      encodePaint(field, h.value);
      out.paint.push({ field, value: h.value, from: n.value });
    }
  }
  return out;
}

// ---- judging ----

/** Today's page in one state, as far as later checks need it. Saved with a plan. */
interface Kept {
  width: number;
  state: string;
  survey: Survey;
  contrast: Contrast[];
  fields: FieldValues;
  box: Rect;
  reach: number;
  /** Fields with a value of their own here, at this width or in this state. They stay as they are. */
  own: Field[];
  /** The behaviour that led here worked. */
  works: boolean;
  /** Text whose styles say it is harder to read, and whose pictures showed that it is not. */
  fine?: string[];
}

const where = (state: string): string => (state === "base" ? "" : ` (after "${state}")`);
const say = (list: readonly string[], n = 3): string => `${list.slice(0, n).join(" ")}${list.length > n ? ` ${list.length - n} more.` : ""}`;

/** The checks every preview and verification must answer, from the component file and the project alone. */
function requiredChecks(c: Component, fields: readonly Field[], locks: readonly string[]): string[] {
  return [
    ...widthsOf(c).flatMap((w) => [
      `page@${w}`, ...fields.map((f) => `${f}@${w}`), `component@${w}`, `others@${w}`, `picture@${w}`, `readable@${w}`,
      ...c.keep.map((_, i) => `keep-${i + 1}@${w}`), ...c.checks.map((b) => `works-${b.id}@${w}`),
    ]),
    ...(c.checks.length ? [] : ["behaviour"]),
    ...locks.map((l) => `lock-${l}`),
  ];
}

interface Pair {
  was: Kept;
  is: Shot;
  /** Pixels that must be the same: against which picture, and where they need not be. */
  picture: RawImage;
  /** Today's picture, in a preview: what stood out in it has to stand out still. */
  today?: Shot;
  skip: Rect[];
  /** In a verification: what the preview saw outside the window, by scrolling. */
  more?: View[];
}
interface View {
  picture: RawImage;
  skip: Rect[];
}

/** Where a survey keeps the four corner radii. */
const ROUND = (["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"] as const).map((f) => TRAITS.indexOf(f));

/** Text, icons, lines and controls of the part that showed today and do not with the chosen values. */
function gone(today: Pick<Shot, "target" | "ignore" | "redact">, is: Pick<Shot, "target" | "ignore" | "redact" | "survey">, was: Lit, now: Lit): { gone: string[]; edges: string[]; faint: string[] } {
  const [a, b] = [today.target!, is.target!];
  const area = b.box.width > 0 && b.box.height > 0 ? rasterCrop(b.box, now.img) : undefined;
  if (!area) return { gone: [], edges: [], faint: [] };
  const hidden = [...today.ignore, ...today.redact, ...is.ignore, ...is.redact];
  const corners = (["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"] as const).map((f) => [a.fields[f], b.fields[f]].map((v) => ("value" in v ? Number(v.value) : undefined)));
  // A radius that could not be read is taken as none and as fully round: neither outline is judged.
  const outlines = [[a.box, 0, a.border], [b.box, 1, b.border]].flatMap(([box, n, border]) => [0, 1e4].map((unread) => ({ box: box as Rect, radii: corners.map((c) => c[n as number] ?? unread), border: border as number })));
  const inBox = (m: Rect, x: number, y: number) => x + 0.5 >= m.x && y + 0.5 >= m.y && x + 0.5 < m.x + m.width && y + 0.5 < m.y + m.height;
  const shown = b.marks.filter((m) => !m.covered);
  const of = (kind: string) => shown.filter((m) => m.kind === kind).map((m) => m.box);
  const radius = (css: string, r: Row): number => (parseFloat(css) || 0) * (/%/.test(css) ? Math.min(r.box[2], r.box[3]) / 100 : 1);
  const known = new Set(b.contrast.filter((x) => x.what === "inside" && (x.ratio ?? 0) >= 1.5).map((x) => x.p));
  const panels = is.survey.rows.filter((r) => r.shown && r.p !== is.survey.target && isInside(r.p, is.survey.target)).map((r) => ({
    box: { x: r.box[0], y: r.box[1], width: r.box[2], height: r.box[3] },
    radii: ROUND.map((i) => radius(is.survey.styles[r.style][i], r)),
    known: known.has(r.p),
  }));
  const list = vanished(was, now, {
    area,
    skip: (x, y) => hidden.some((m) => inBox(m, x, y)) || outlines.some((o) => outsideRound(o.box, o.radii, x + 0.5, y + 0.5) > -(o.border + 3)),
    icons: of("icon"), photos: of("photo"), content: shown.filter((m) => m.kind !== "drawing").map((m) => m.box), drawings: of("drawing"), panels,
  });
  const rows = is.survey.rows.filter((r) => r.shown);
  const name = (v: Rect): string => {
    const [cx, cy] = [v.x + v.width / 2, v.y + v.height / 2];
    let best: { label: string; area: number } | undefined;
    for (const r of rows) {
      const [x, y, w, h] = r.box;
      if (cx < x - 3 || cy < y - 3 || cx > x + w + 3 || cy > y + h + 3 || v.width > w + 20 || v.height > h + 20) continue;
      if (!best || w * h <= best.area) best = { label: r.label, area: w * h };
    }
    return best?.label ?? "something";
  };
  const named = (kind: string): string[] => [...new Set(list.filter((v) => v.kind === kind).map((v) => name(v.box)))];
  return { gone: named("gone"), edges: named("edge"), faint: named("faint") };
}

/** Everything about one width except the behaviours and the page itself. */
function judge(c: Component, w: number, paint: readonly Paint[], every: readonly Pair[], put: (id: string, verdict: Verdict, detail: string) => void, unmade: ReadonlySet<string> = new Set()): string[] {
  const at = `At ${w} px`;
  // Where a behaviour stopped working the page ends up in another state. That is told once, as the
  // behaviour; what looks different after it is only the consequence.
  const pairs = every.filter((p) => !(p.was.works && p.is.behaviour?.verdict === "fail"));
  const text = paint.some((p) => p.field === "color");
  const all: (Difference & { state: string })[] = [];
  for (const { was, is } of pairs) {
    for (const d of differences(was.survey, is.survey, mayDiffer(was, paint))) all.push({ ...d, state: was.state });
  }
  const base = pairs[0].is.survey;
  const told = (list: readonly (Difference & { state: string })[]) => say([...new Set(list.map((d) => (d.state === "base" ? d.detail : `${d.detail.replace(/\.$/, "")}${where(d.state)}.`)))]);
  const keepOf = (p: string) => pairs[0].was.survey.keep.findIndex((k) => isInside(p, k));
  const keep = all.filter((d) => keepOf(d.p) >= 0);
  const rest = all.filter((d) => keepOf(d.p) < 0);
  const mine = rest.filter((d) => isInside(d.p, base.target));
  const others = rest.filter((d) => !isInside(d.p, base.target));
  const leak = mine.some((d) => d.trait === "color" && d.p !== base.target) && text ? ' Text inside takes over the colour: leave "text" out, or list the parts that may in "mayInherit".' : "";
  put(`component@${w}`, mine.length ? "fail" : "pass", mine.length ? `${at} something else in ${c.component} changed: ${told(mine)}${leak}` : `${at} everything else in ${c.component} is as it is today.`);
  put(`others@${w}`, others.length ? "fail" : "pass", others.length ? `${at} another part of the page changed: ${told(others)}` : `${at} the other parts of the page are as they are today.`);
  for (const [i, sel] of c.keep.entries()) {
    const lost = pairs.find((p) => !p.was.survey.keep[i] || !p.is.survey.keep[i]);
    const bad = keep.filter((d) => keepOf(d.p) === i);
    if (bad.length) put(`keep-${i + 1}@${w}`, "fail", `${at} ${sel} changed: ${told(bad)}`);
    else put(`keep-${i + 1}@${w}`, lost ? "unknown" : "pass", lost ? `${at} ${sel} does not name exactly one part${where(lost.was.state)}, so it was not checked.` : `${at} ${sel} is as it is today.`);
  }
  // Where the edit has not been made the part looks different for that reason alone, and that is told
  // already. Its own pixels are no second fault; those around it still are.
  const own = (p: Pair, t: Shot["target"]): Rect[] => (unmade.has(p.was.state) && t ? [grow(unionOf([p.was.box, t.box]), Math.max(p.was.reach, t.reach) + 1)] : []);
  const moved = pairs.flatMap((p) => [{ state: p.was.state, further: false, ...changedPixels(p.picture, p.is.image, [...p.skip, ...own(p, p.is.target)]) }, ...(p.more ?? []).flatMap((v, n) => (p.is.further[n] ? [{ state: p.was.state, further: true, ...changedPixels(v.picture, p.is.further[n].image, [...v.skip, ...own(p, p.is.further[n].seen.target)]) }] : []))]).filter((x) => x.count > 0);
  const other = pairs.find((p) => p.more && p.more.length !== p.is.further.length);
  const open = pairs[0].is.target ? openShare(pairs[0].is) : 0;
  if (moved.length) put(`picture@${w}`, "fail", `${at} ${moved[0].count} pixels changed where nothing should, around (${moved[0].box?.x}, ${moved[0].box?.y})${moved[0].further ? " after scrolling to it" : ""}${where(moved[0].state)}.`);
  else if (other) put(`picture@${w}`, "unknown", `${at} ${c.component} scrolls further or less far than in the preview${where(other.was.state)}, so what lies outside the window was not compared.`);
  else if (open < MIN_OPEN) put(`picture@${w}`, "unknown", `${at} "ignore" and "redact" cover ${Math.round((1 - open) * 100)}% of the part, too much to judge it.`);
  else if (unmade.size) put(`picture@${w}`, "unknown", `${at} the picture of ${c.component} itself was not judged, because the edit has not been made. Around it nothing changed.`);
  else put(`picture@${w}`, "pass", `${at} the picture is the same where nothing should change.`);
  const worse: string[] = [];
  const unsure = new Set<string>();
  const softer = new Set<string>();
  let unseen = false;
  for (const { was, is, picture, today } of pairs) {
    const [before, now] = [lit(picture), lit(is.image)];
    /** The same place in both pictures: the window as it opens, then what is reached by scrolling. */
    const views = [{ marks: is.target?.marks ?? [], before, now, covered: is.redact }];
    const looks = today ? [gone(today, is, before, now)] : [];
    for (const [n, f] of (today?.further ?? []).entries()) {
      const g = is.further[n];
      if (!g?.seen.target || !f.seen.target || g.image.width !== f.image.width || g.image.height !== f.image.height) { unseen = true; continue; }
      const [a, b] = [lit(f.image), lit(g.image)];
      looks.push(gone(f.seen, g.seen, a, b));
      views.push({ marks: g.seen.target.marks, before: a, now: b, covered: g.seen.redact });
    }
    const inks = (s: Survey) => { const rows = new Map(s.rows.map((r) => [r.p, s.styles[r.style]?.[0]])); return (p: string) => rows.get(p.split("::")[0]); };
    const [inkWas, inkIs] = [inks(was.survey), inks(is.survey)];
    const first = pairs[0];
    const same = (x: Contrast, l: readonly Contrast[] | undefined) => l?.some((y) => y.p === x.p && y.what === x.what && y.ratio === x.ratio) ?? false;
    // Something that looks exactly as before, or stands out as it did, is as readable as before. That
    // is asked where it can be seen: a closed panel, or a row further down, has other things in its place.
    const asBefore = (x: Contrast): boolean => {
      const key = `${x.p}|${x.what}`;
      if (x.own && was.contrast.some((y) => y.own && y.p === x.p && y.what === x.what) && inkWas(x.p) === inkIs(x.p)) return true;
      if (was.fine?.includes(key)) return true;
      // In another state it is what it was when the page opened.
      if (first.was !== was && first.was.fine?.includes(key) && same(x, first.is.target?.contrast)) return true;
      const ring = x.what === "focus ring";
      const looked = new Map<number, boolean>();
      let of = 0;
      for (const v of views) {
        const mine = v.marks.filter((m) => m.p === x.p), written = mine.filter((m) => m.kind === "text" || m.kind === "field");
        for (const m of !ring && written.length ? written : mine) {
          of = Math.max(of, m.of);
          // Painted over in both pictures. That says nothing about how it can be read.
          if (x.ratio !== undefined && v.covered.some((r) => overlaps(r, m.box))) return false;
          const b = ring ? grow(m.box, 8) : m.box;
          if (looked.has(m.n) || m.covered || !(b.width > 0 && b.height > 0 && b.x >= 0 && b.y >= 0 && b.x + b.width <= v.now.img.width && b.y + b.height <= v.now.img.height)) continue;
          looked.set(m.n, !changedPixels(v.before.img, v.now.img, [], b).count || (!ring && !m.rough && stillClear(v.before, v.now, b) === true));
        }
      }
      return looked.size > 0 && looked.size === of && [...looked.values()].every(Boolean);
    };
    const fine = new Set<string>();
    const r = harderToSee(was.contrast, is.target?.contrast ?? [], (x) => { const ok = asBefore(x); if (ok) fine.add(`${x.p}|${x.what}`); return ok; });
    if (today) was.fine = [...fine];
    for (const x of r.softer) softer.add(x);
    if (today) {
      worse.push(...[...new Set(looks.flatMap((l) => l.gone))].filter((l) => !r.worse.some((x) => x.includes(l))).map((l) => `${l} no longer stands out from what is behind it${where(was.state)}.`));
      for (const l of new Set(looks.flatMap((x) => x.edges))) softer.add(`The edge of ${l} no longer shows. What is in it still does.`);
      for (const l of new Set(looks.flatMap((x) => x.faint))) softer.add(`${l} hardly stood out and no longer does at all.`);
      if (today.notAll) softer.add(`Only the first ${today.further.length + 1} screens of what scrolls in it were looked at.`);
    }
    worse.push(...r.worse.map((x) => `${x.replace(/\.$/, "")}${where(was.state)}.`));
    for (const u of r.unsure) unsure.add(u);
  }
  const radii = (f: FieldValues) => Object.fromEntries(Object.entries(f).flatMap(([k, v]) => (k.endsWith("radius") && "value" in v ? [[k, v.value]] : []))) as Partial<Record<Field, number>>;
  const t = pairs[0].is.target;
  if (t) for (const l of clippedByCorners(t, radii(t.fields), radii(pairs[0].was.fields))) worse.push(`The rounder corner cuts into ${l}.`);
  if (t) for (const l of outsideCorners(t, radii(t.fields), radii(pairs[0].was.fields))) worse.push(`The rounder corner leaves ${l} outside the shape of the part.`);
  if (worse.length) put(`readable@${w}`, "fail", `${at} ${say([...new Set(worse)])}`);
  else if (unseen) put(`readable@${w}`, "unknown", `${at} what of ${c.component} lies outside the window could not be compared.`);
  else put(`readable@${w}`, unsure.size ? "unknown" : "pass", unsure.size ? `${at} a picture or gradient lies behind ${[...unsure].slice(0, 3).join(", ")}, so whether it can still be read has to be looked at.` : `${at} no text, picture, focus ring or control became hard to see.${softer.size ? ` ${say([...softer], 1)}` : ""}`);
  return [...softer].map((x) => `${at}: ${x}`);
}

/** What was painted over without being listed. Nobody asked for that, so it is said. */
function coveredNote(shots: readonly Shot[]): string[] {
  const all = [...new Set(shots.flatMap((s) => [...s.covered, ...s.further.flatMap((f) => f.seen.covered)]))];
  return all.length ? [`Painted over as private, so what it shows was not compared: ${all.slice(0, 4).join(", ")}${all.length > 4 ? ` and ${all.length - 4} more` : ""}.`] : [];
}

/** Share of the part that is neither ignored nor painted over. */
function openShare(s: Shot): number {
  const b = s.target!.box;
  const r = b.width > 0 && b.height > 0 ? rasterCrop(b, s.image) : undefined;
  if (!r) return 0;
  const boxes = [...s.ignore, ...s.redact].filter((x) => overlaps(x, r));
  if (!boxes.length) return 1;
  let [open, of] = [0, 0];
  for (let y = r.y; y < r.y + r.height; y += 2) for (let x = r.x; x < r.x + r.width; x += 2) { of++; if (!boxes.some((m) => x >= m.x && y >= m.y && x < m.x + m.width && y < m.y + m.height)) open++; }
  return open / of;
}

/** What a judgement allows to differ from today: the chosen fields, where they have no value of their own. */
const mayDiffer = (was: Kept, paint: readonly Paint[]) => {
  const allowed = new Set<string>(paint.filter((p) => !was.own.includes(p.field)).map((p) => p.field));
  return { allowed, textColour: allowed.has("color") };
};
const asPlanned = (was: Kept, paint: readonly Paint[]) => (s: Shot): boolean => !differences(was.survey, s.survey, mayDiffer(was, paint)).length;

/** Browsers draw a native control a little differently now and then: this many pixels are looked at again. */
const FLICKER = 64;
/** A pixel at the edge of something round comes out this much lighter or darker. More is another picture. */
const SLIGHT = 90;
const NATIVE = /^(input|select|progress|meter)$/;
/** Whether two pictures differ only in how the browser drew a control, or only slightly. Undefined when they do not differ. */
function drawnOtherwise(pictures: readonly View[], is: Shot): boolean | undefined {
  const shots = [is, ...is.further.map((f) => ({ image: f.image, survey: f.seen.survey }))];
  if (pictures.length !== shots.length) return undefined;
  let count = 0;
  for (const [n, v] of pictures.entries()) {
    const p = changedPixels(v.picture, shots[n].image, v.skip);
    count += p.count;
    if (!p.count || p.most! <= SLIGHT) continue;
    const controls = shots[n].survey.rows.filter((r) => r.shown && NATIVE.test(r.tag)).map((r) => grow({ x: r.box[0], y: r.box[1], width: r.box[2], height: r.box[3] }, 3));
    if (changedPixels(v.picture, shots[n].image, [...v.skip, ...controls]).count) return false;
  }
  return count ? count <= FLICKER : undefined;
}
/**
 * The first look that agrees, when most looks do. The one that did not agree counts already as one against, and
 * two more against settle it: a real difference costs two looks.
 */
export async function outvoted<T>(again: () => Promise<T>, agrees: (x: T) => boolean): Promise<T | undefined> {
  let good: T | undefined;
  for (let [agreed, bad] = [0, 1]; bad < 3; ) {
    const x = await again();
    if (!agrees(x)) bad++;
    else {
      good ??= x;
      if (++agreed > bad) return good;
    }
  }
  return undefined;
}
/** The same look taken again when only a few pixels differ from what is expected: at most five in all, and most of them have to agree with it. */
async function steady(is: Shot, pictures: readonly View[], alike: (s: Shot) => boolean, again: () => Promise<Shot>): Promise<Shot> {
  // Only the drawing may differ. A text, a value or a style that is another one is the page's doing,
  // and so is a dot in another colour.
  if (!drawnOtherwise(pictures, is) || trouble([is]) || !alike(is)) return is;
  const agrees = (s: Shot): boolean => !trouble([s]) && s.lost.length === is.lost.length && s.behaviour?.verdict === is.behaviour?.verdict && s.further.length === is.further.length && drawnOtherwise(pictures, s) === undefined && alike(s);
  const good = await outvoted(again, agrees);
  return good ? { ...good, voted: true } : is;
}
const VOTED = "The browser drew a control a little differently in one opening. Most of the openings agreed with the rest, so they counted.";
const viewsOf = (s: Shot, more: readonly Rect[]): View[] => [{ picture: s.image, skip: [...more, ...s.ignore] }, ...s.further.map((f) => ({ picture: f.image, skip: f.seen.ignore }))];

/** Reasons nothing can be said about a width: a state that was not reached, a page not fully drawn. */
function trouble(shots: readonly Shot[]): string | undefined {
  for (const s of shots) {
    if (s.stop) return `${s.stop}${where(s.state)}`;
    if (s.unclean.length) return `The page was not drawn as it should be: ${s.unclean[0]}`;
    const open = uncovered(s);
    if (open) return open;
  }
  return undefined;
}

// ---- locks ----

/** Approved locks of the page the component is on, and those it is not certain about. */
export async function locksFor(ctx: CheckContext, url: string): Promise<{ sure: string[]; unsure: { name: string; why: string }[] }> {
  const address = (u: string) => { const r = redactUrl(normaliseUrl(u, ctx.baseDir)); const cut = r.indexOf("?…"); return { page: (cut < 0 ? r : r.slice(0, cut)).toLowerCase(), query: cut >= 0 }; };
  const here = address(url);
  const sure: string[] = [];
  const unsure: { name: string; why: string }[] = [];
  for (const name of await approvedNames(ctx.baseDir)) {
    let of: { page: string; query: boolean };
    try {
      const m = (await readApproved(ctx.baseDir, name))?.manifest;
      if (!m || m.kind !== "lock") continue;
      if (!lockFrom(m, url)) throw new Error("it cannot be read");
      of = address(String(m.url));
    } catch (err) {
      unsure.push({ name, why: (err as Error).message });
      continue;
    }
    if (of.page !== here.page) continue;
    if (of.query === here.query) sure.push(name);
    else unsure.push({ name, why: "it is for this page with other values in its address" });
  }
  return { sure, unsure };
}

async function checkLocks(ctx: CheckContext, c: Component, url: string, paint: readonly Paint[], locks: Awaited<ReturnType<typeof locksFor>>, put: (id: string, verdict: Verdict, detail: string) => void): Promise<void> {
  const run = async (name: string, list: readonly Paint[]) => {
    const spec = lockFrom((await readApproved(ctx.baseDir, name))?.manifest, url);
    if (!spec) throw new InputError(`The lock ${name} cannot be read.`);
    return visualLock({ ...ctx, reuseBrowser: true }, spec, false, {
      // The part may not be there in the state a lock is about. Then nothing of it can break the lock.
      prepare: async (s) => void (list.length && (await s.page.locator(c.target).count()) === 1 && (await paintOn(s, c.target, list))),
    });
  };
  for (const name of locks.sure) {
    const id = `lock-${name}`;
    try {
      const r = await run(name, paint);
      const bad = r.checks.find((x) => x.verdict === "fail");
      if (r.verdict === "pass") put(id, "pass", `The approved lock "${name}" holds.`);
      else if (!bad) put(id, "unknown", `The approved lock "${name}" could not be checked: ${r.checks.find((x) => x.verdict !== "pass")?.detail ?? "nothing in it was seen."}`);
      else if (paint.length && (await run(name, [])).verdict !== "pass") put(id, "unknown", `The approved lock "${name}" is already broken today: ${bad.detail}`);
      else {
        const by: string[] = [];
        for (const p of paint) if ((await run(name, [p])).verdict === "fail") by.push(p.field);
        put(id, "fail", `${by.length ? `${by.join(", ")} ${by.length > 1 ? "conflict" : "conflicts"} with` : "This breaks"} the approved lock "${name}": ${bad.detail} The lock stays as it is; only the owner can change it.`);
      }
    } catch (err) {
      if (!(err instanceof InputError) && !(err instanceof StepError)) throw err;
      put(id, "unknown", `The approved lock "${name}" could not be checked: ${err.message}`);
    }
  }
  for (const u of locks.unsure) put(`lock-${u.name}`, "unknown", `The approved lock "${u.name}" was not checked: ${u.why}.`);
}

// ---- preview ----

const STATUS: Record<RewindStatus, Verdict> = { "preview-passed": "pass", "verified-after-edit": "pass", failed: "fail", incomplete: "unknown" };

/** Collects answers; whatever was asked and not answered is added as unknown, so it shows. */
function answers(required: readonly string[]) {
  const checks: Check[] = [];
  return {
    checks,
    put: (id: string, verdict: Verdict, detail: string) => void checks.push({ id, verdict, detail }),
    finish(phase: "preview" | "fresh-source", why: string): RewindStatus {
      for (const id of required) if (!checks.some((c) => c.id === id)) checks.push({ id, verdict: "unknown", detail: `${id}: ${why}` });
      // What a person cares about first: a function that is gone, then the chosen values, then the rest.
      const rank = (id: string): number => ["works-", "lock-", "background-", "border-", "color@", "keep-", "others", "component", "readable", "picture"].findIndex((p) => id.startsWith(p));
      checks.sort((x, y) => rank(x.id) - rank(y.id) || required.indexOf(x.id) - required.indexOf(y.id));
      return rewindStatus(phase, required, checks);
    },
  };
}

const css = (p: Paint): string => encodePaint(p.field, p.value);
/** "background #262b36 to #123e44, corners 4 to 20 px": a whole group with one value is named once. */
function inShort(paint: readonly (Paint & { from: string | number })[]): string {
  const left = new Map(paint.map((p) => [p.field, `${p.from} to ${p.value}${typeof p.value === "number" ? " px" : ""}`]));
  const out: string[] = [];
  for (const [name, fields] of Object.entries(GROUPS)) {
    const values = fields.map((f) => left.get(f));
    if (values[0] && values.every((v) => v === values[0])) {
      out.push(`${name} ${values[0]}`);
      for (const f of fields) left.delete(f);
    }
  }
  return [...out, ...[...left].map(([f, v]) => `${f} ${v}`)].join(", ");
}
const listed = (paint: readonly (Paint & { from: string | number })[]) => paint.map((p) => ({ field: p.field, fromCurrent: p.from, toHistorical: p.value, ...(typeof p.value === "number" ? { unit: "css-px" as const } : {}) }));

async function preview(ctx: CheckContext, o: Opened, spec: RewindSpec): Promise<RewindResult> {
  const { c, store } = o;
  if (!spec.from) throw new InputError('Say which saved look to use: "from" (--from) with an id from history.');
  if (!spec.fields?.length) throw new InputError('Say what to bring back: "fields" (--fields), such as background,corners. Everything else stays as it is.');
  const fields = expandFields(spec.fields);
  const { record: look, png: lookPng } = await readLook(store, spec.from);
  const locks = await locksFor(ctx, o.url);
  const widths = widthsOf(c);
  const states = [undefined, ...c.checks];
  const go = pool(AT_ONCE, LIMIT_MS);
  const notes: string[] = [];

  // Today's page, twice in every state: what differs between two looks at the same page is not a result.
  const first = await observe(ctx, c, o.url, { width: widths[0] });
  const shut = first.stop ?? uncovered(first);
  if (shut) return stopped(shut, notes);
  const same = samePart(look, first, c);
  notes.push(...same.notes);
  if (same.block) return stopped(same.block, notes);
  if (same.ask.length && !spec.rebind) return stopped(`${c.target} may not be the part that was recorded: ${same.ask.join("; ")}. Compare the two pictures. If it is the same part, run the preview again with rebind (--rebind).`, notes, [await compareLook(ctx, c, look, lookPng, first)]);
  if (same.ask.length) notes.push(`Taken as the same part because you said so, although ${same.ask.join("; ")}.`);
  const chosen = choose(look.fields as FieldValues, first.target!.fields, fields);
  for (const n of chosen.no) notes.push(`${n.field} cannot be brought back: ${n.why}.`);
  if (chosen.same.length) notes.push(`Already as in the saved look: ${chosen.same.join(", ")}.`);
  if (!chosen.paint.length) return stopped(chosen.no.length ? `None of the chosen properties can be brought back: ${chosen.no.map((n) => `${n.field}, ${n.why}`).join("; ")}.` : "Nothing to bring back: today's page already has these values.", notes, [], chosen.no.map((n) => ({ id: n.field, verdict: "unknown", detail: `${n.field}: ${n.why}` })));
  const { paint } = chosen;
  const required = requiredChecks(c, paint.map((p) => p.field), [...locks.sure, ...locks.unsure.map((u) => u.name)]);
  const a = answers(required);
  const kept: Kept[] = [];
  const softer: string[] = [];
  const shots = new Map<string, { today: Shot; trial: Shot }>();
  let why = "it was not reached.";
  try {
    await Promise.all(
      widths.map(async (w) => {
        const looks = await Promise.all(states.map(async (check) => ({ check, one: await go(() => observe(ctx, c, o.url, { width: w, check, further: true })), two: await go(() => observe(ctx, c, o.url, { width: w, check, further: true })) })));
        const off = trouble(looks.flatMap((l) => [l.one, l.two]));
        if (off) return a.put(`page@${w}`, "unknown", `At ${w} px: ${off}`);
        for (const l of looks) {
          settle(l.one.survey, l.two.survey);
          const d = differences(l.one.survey, l.two.survey, { allowed: new Set(), textColour: false });
          const again = () => go(() => observe(ctx, c, o.url, { width: w, check: l.check, further: true }));
          const same = (x: Shot) => (s: Shot) => !differences(x.survey, s.survey, { allowed: new Set(), textColour: false }).length;
          if (!d.length) l.two = await steady(l.two, viewsOf(l.one, l.two.ignore), same(l.one), again);
          // The odd one can be the first as well.
          if (!d.length && !l.two.voted) l.one = await steady(l.one, viewsOf(l.two, l.one.ignore), same(l.two), again);
          let p = changedPixels(l.one.image, l.two.image, [...l.one.ignore, ...l.two.ignore]);
          for (const [n, f] of l.one.further.entries()) if (!p.count && l.two.further[n]) p = changedPixels(f.image, l.two.further[n].image, [...f.seen.ignore, ...l.two.further[n].seen.ignore]);
          if (l.one.voted || l.two.voted) notes.push(VOTED);
          if (d.length || p.count) return a.put(`page@${w}`, "unknown", `At ${w} px the page is not the same twice${where(l.one.state)}: ${d[0]?.detail ?? `${p.count} pixels around (${p.box?.x}, ${p.box?.y})`} List parts that change by themselves in "ignore".`);
        }
        const base = looks[0].one.target!.fields;
        const values = (f: FieldValues, field: Field) => JSON.stringify(f[field]);
        const pairs: Pair[] = [];
        const works: (() => Promise<void>)[] = [];
        await Promise.all(
          looks.map(async ({ check, one, two }, i) => {
            // A field with another value at this width or in this state (a media query, hover, focus) keeps that value.
            const own = paint.filter((p) => values(base, p.field) !== values(first.target!.fields, p.field) || values(one.target!.fields, p.field) !== values(base, p.field)).map((p) => p.field);
            const ask = { width: w, check, paint, drop: new Set(own), further: true };
            let is = await go(() => observe(ctx, c, o.url, ask));
            const was: Kept = { width: w, state: one.state, survey: slim(one.survey), contrast: one.target!.contrast, fields: one.target!.fields, box: one.target!.box, reach: one.target!.reach, own, works: one.behaviour?.verdict !== "fail" };
            pairs[i] = { was, is, picture: one.image, today: one, skip: is.target ? [...(is.target.canvas && paint.some((p) => p.field === "background-color") ? [{ x: 0, y: 0, width: is.image.width, height: is.image.height }] : []), grow(unionOf([was.box, is.target.box]), Math.max(was.reach, is.target.reach) + 1), ...one.ignore, ...is.ignore] : [] };
            if (is.target) pairs[i].is = is = await steady(is, [{ picture: one.image, skip: pairs[i].skip }, ...is.further.map((f) => ({ picture: f.image, skip: [] }))], asPlanned(was, paint), () => go(() => observe(ctx, c, o.url, ask)));
            if (is.voted) notes.push(VOTED);
            if (!uncovered(is)) shots.set(`${w}|${was.state}`, { today: one, trial: is });
            if (check) works.push(async () => a.put(`works-${check.id}@${w}`, ...(await works3(one, two, is, w, () => go(() => observe(ctx, c, o.url, ask))))));
          }),
        );
        const bad = trouble(pairs.map((p) => p.is));
        if (bad) return a.put(`page@${w}`, "unknown", `At ${w} px, with the chosen values: ${bad}`);
        a.put(`page@${w}`, "pass", `At ${w} px the page was drawn in full, the same twice, in ${states.length} ${states.length === 1 ? "state" : "states"}.`);
        kept.push(...pairs.map((p) => p.was));
        for (const p of paint) a.put(`${p.field}@${w}`, ...applied(p, w, pairs, w === widths[0]));
        if (pairs.some((p) => p.is.again)) notes.push(`At ${w} px the page drew ${c.target} anew while the steps ran; the values were set again on the new one.`);
        softer.push(...judge(c, w, paint, pairs, a.put));
        for (const f of works) await f();
        const early = pairs[0].was.survey.rows.filter((r) => r.cut && isInside(r.p, pairs[0].was.survey.target));
        if (early.length) notes.push(`Already so today at ${w} px: content of ${early[0].label} is cut off.`);
      }),
    );
    if (!c.checks.length) a.put("behaviour", "unknown", 'The component file lists no behaviour to check. Add "checks", so a preview can show that today\'s functions still work.');
    await checkLocks(ctx, c, o.url, paint, locks, a.put);
  } catch (err) {
    if (!(err instanceof OutOfTime)) throw err;
    why = err.message;
    notes.push(err.message);
  }
  const status = a.finish("preview", why);
  notes.unshift(...softer.slice(0, 1).map((x) => `${x}${softer.length > 1 ? ` ${softer.length - 1} more.` : ""}`));
  const evidence = await pictures(ctx, c, shots, look, lookPng);
  const selection = listed(paint);
  let plan: string | undefined;
  if (status === "preview-passed") {
    const files = new Map<string, Buffer>();
    for (const [key, s] of shots) {
      files.set(`trial|${key}`, await whole(s.trial.image));
      for (const [n, f] of s.trial.further.entries()) files.set(`trial|${key}|${n + 1}`, await whole(f.image));
    }
    for (const w of widths) files.set(`today|${w}`, await whole(shots.get(`${w}|base`)!.today.image));
    const now = `current-${sha256(files.get(`today|${widths[0]}`)!).slice(0, 12)}`;
    const body: Omit<Plan, "id" | "images" | "digest"> = {
      schemaVersion: 1, operation: "restore-appearance", componentKey: c.component, historicalCapture: look.id, historicalDigest: look.digest, currentCapture: now, selection,
      preserve: { checks: c.checks.map((b) => b.id), keep: c.keep, widthsCssPx: widths, state: c.state, locks: locks.sure }, evidenceIds: evidence, status: "preview-only",
      at: new Date().toISOString(), component: withoutSecrets(c), componentDigest: componentDigest(c), page: redactUrl(normaliseUrl(o.url, ctx.baseDir)), browser: first.browser, shares: first.target!.shares, required, kept,
      skips: Object.fromEntries([...shots].flatMap(([k, s]) => [[k, [...s.trial.ignore, ...s.today.ignore]], ...s.trial.further.map((f, n) => [`${k}|${n + 1}`, [...f.seen.ignore, ...(s.today.further[n]?.seen.ignore ?? [])]])])),
      views: Object.fromEntries([...shots].map(([k, s]) => [k, s.trial.further.length])),
    };
    plan = (await putPlan(store, o.folder, body, files)).id;
    await ensureOutDir(ctx.outDir);
    const { schemaVersion, operation, componentKey, historicalCapture, currentCapture, preserve, evidenceIds } = body;
    await replaceFile(join(ctx.outDir, "rewind-plan.json"), `${JSON.stringify({ schemaVersion, operation, id: plan, componentKey, historicalCapture, currentCapture, selection, preserve, evidenceIds, status: "preview-only" }, null, 2)}\n`);
  }
  const lines = [...shots].filter(([k]) => k.endsWith("|base")).sort((x, y) => widths.indexOf(x[1].trial.width) - widths.indexOf(y[1].trial.width));
  await timeline(ctx, o, { today: first, preview: { look: look.id, paint, shots: await Promise.all(lines.map(async ([, s]) => shotFor(s.trial))), checks: a.checks, status, plan } });
  const head = inShort(paint);
  notes.push(...coveredNote([...shots.values()].map((s) => s.trial)), ...first.notes.filter((n) => n.startsWith(WITHOUT)));
  return {
    verdict: STATUS[status],
    headline: status === "preview-passed" ? `The preview works: ${head}, and everything else is as it is today. The page itself has not been changed.` : status === "failed" ? `The preview breaks something: ${head}.` : `The preview is incomplete: ${head}. Something could not be checked, so there is no plan.`,
    checks: a.checks,
    details: { status, component: c.component, from: look.id, selection, ...(chosen.no.length ? { notPossible: chosen.no } : {}), stays: stays(first, paint), widths, ...(plan ? { plan, planFile: "rewind-plan.json", handOff: handOffText(o, plan, paint, first.target!.shares) } : {}), timeline: "rewind.html" },
    evidence,
    notes: [...notes, ...oneWidth(widths, look.viewport.width), "Previews put the chosen values on the open page and hide transitions; the finished page is checked without either by verify."],
  };
}

/** Values of the part that were not chosen and stay. */
const stays = (s: Shot, paint: readonly Paint[]): Record<string, string | number> => Object.fromEntries(FIELDS.filter((f) => !paint.some((p) => p.field === f)).flatMap((f) => { const v = s.target!.fields[f]; return "value" in v ? [[f, v.value]] : []; }));

const stopped = (why: string, notes: string[], evidence: string[] = [], more: Check[] = []): RewindResult => ({ verdict: "unknown", headline: why, checks: [{ id: "start", verdict: "unknown", detail: why }, ...more], details: { status: "incomplete" }, evidence, notes });

const OTHER_WIDTH = "the value of the saved look";
/** A look is recorded at one width. What the part had at another one is not known. */
const oneWidth = (widths: readonly number[], at: number): string[] => (widths.some((w) => w !== at) ? [`The look was saved at ${at} px only. What the part looked like then at ${widths.filter((w) => w !== at).join(" or ")} px is not known.`] : []);

function applied(p: Paint & { from: string | number }, w: number, pairs: readonly Pair[], main: boolean): [Verdict, string] {
  const lost = pairs.find((x) => x.is.lost.includes(p.field));
  if (lost) return ["unknown", `At ${w} px ${p.field} did not hold: the page sets its own value again${where(lost.was.state)}.`];
  const base = pairs[0];
  if (base.was.own.includes(p.field)) {
    const v = base.was.fields[p.field];
    return ["pass", `At ${w} px the page has a value of its own for ${p.field} (${"value" in v ? v.value : v.no}); it stays.`];
  }
  const own = pairs.filter((x) => x.was.own.includes(p.field)).map((x) => x.was.state);
  let seen = canBeSeen(p.field, p.from, p.value, { ...base.is, image: base.picture, target: { ...base.is.target!, box: base.was.box } }, base.is);
  // The lower corners of a long part show in the pictures taken after scrolling to them.
  for (const [n, f] of base.is.further.entries()) {
    if (seen === true) break;
    const t = base.today?.further[n];
    if (t?.seen.target && f.seen.target && canBeSeen(p.field, p.from, p.value, { ...t.seen, image: t.image }, { ...f.seen, image: f.image }) === true) seen = true;
  }
  if (seen === FAINT) return ["pass", `At ${w} px ${p.field} is ${css(p)}; ${seen}, so only its value was read.`];
  if (seen !== true && main && /outside the window/.test(seen)) seen += "; a taller viewport in the component file shows it";
  if (seen !== true) return main || !/outside the window/.test(seen) ? ["unknown", `At ${w} px ${p.field} is ${css(p)}, but ${seen}.`] : ["pass", `At ${w} px ${p.field} is ${css(p)}; ${seen}, so only its value was read.`];
  return ["pass", `At ${w} px ${p.field} is ${css(p)}, ${main ? "as in the saved look" : OTHER_WIDTH}.${own.length ? ` After ${own.map((x) => `"${x}"`).join(", ")} the page's own value stays.` : ""}`];
}

/** One behaviour, on today's page twice and with the values once. A failure is tried again before it is told. */
async function works3(one: Shot, two: Shot, is: Shot, w: number, again: () => Promise<Shot>): Promise<[Verdict, string]> {
  const [a, b, r] = [one.behaviour!, two.behaviour!, is.behaviour!];
  const at = `At ${w} px `;
  if (/nothing is typed into|it is not inside the component|it is not a text field/.test(a.detail)) return ["unknown", `${at}this is not tried: ${a.detail}`];
  if (a.verdict === "fail" && b.verdict === "fail") return ["unknown", `${at}this is already broken today: ${a.detail}`];
  if (a.verdict !== b.verdict) return ["unknown", `${at}this works only sometimes on today's page: ${a.verdict === "fail" ? a.detail : b.detail}`];
  if (a.verdict !== "pass") return ["unknown", `${at}${a.detail}`];
  if (r.verdict === "pass") return ["pass", `${at}${r.detail}`];
  const second = await again();
  return second.behaviour?.verdict === "pass" ? ["unknown", `${at}this works only sometimes with the chosen values: ${r.detail}`] : ["fail", `${at}${r.detail} It works on today's page.`];
}

// ---- plan: is it still the same page? ----

/** The component file as a plan keeps it. Its address can hold a password or a token, so only the shown form is stored. */
const withoutSecrets = (c: Component): Component => ({ ...c, url: redactUrl(c.url) || "…" });

interface Plan {
  id: string;
  schemaVersion: 1;
  operation: "restore-appearance";
  componentKey: string;
  historicalCapture: string;
  historicalDigest: string;
  currentCapture: string;
  selection: { field: Field; fromCurrent: string | number; toHistorical: string | number; unit?: "css-px" }[];
  preserve: { checks: string[]; keep: string[]; widthsCssPx: number[]; state: string; locks: string[] };
  evidenceIds: string[];
  status: "preview-only";
  at: string;
  /** With the address as it may be shown. The digest is that of the whole file. */
  component: Component;
  componentDigest: string;
  page: string;
  browser: string;
  shares: { name: string; with: string[] }[];
  required: string[];
  kept: Kept[];
  skips: Record<string, Rect[]>;
  /** How many screenfuls outside the window were looked at, by width and state. */
  views: Record<string, number>;
  images: Record<string, string>;
  digest: string;
}

/** A box that is left out. It can be empty. */
const area = z.looseObject({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
const planShape = z.looseObject({
  schemaVersion: z.literal(1),
  operation: z.literal("restore-appearance"),
  componentKey: z.string(),
  historicalCapture: z.string(),
  historicalDigest: z.string(),
  componentDigest: z.string(),
  browser: z.string(),
  selection: z.array(z.object({ field: z.enum(FIELDS), fromCurrent: z.union([z.string(), z.number()]), toHistorical: z.union([z.string(), z.number()]), unit: z.literal("css-px").optional() }).strict()).min(1).max(FIELDS.length),
  component: componentSchema,
  preserve: z.looseObject({ checks: z.array(z.string()), keep: z.array(z.string()), widthsCssPx: z.array(z.number()), state: z.string(), locks: z.array(z.string()) }),
  shares: z.array(z.looseObject({ name: z.string(), with: z.array(z.string()) })),
  kept: z.array(z.looseObject({
    width: z.number(), state: z.string(), contrast: z.array(z.looseObject({ p: z.string(), what: z.string() })), fine: z.array(z.string()).optional(), fields: z.record(z.string(), z.union([z.looseObject({ value: z.union([z.string(), z.number()]) }), z.looseObject({ no: z.string() })])), box: rectSchema, reach: z.number(), own: z.array(z.string()), works: z.boolean(),
    survey: z.looseObject({
      rows: z.array(z.looseObject({ p: z.string(), tag: z.string(), label: z.string(), box: z.array(z.number()).length(4), shown: z.boolean(), style: z.number().int().min(0), content: z.string() })),
      // A plan made before animations were read has one value less.
      styles: z.array(z.array(z.string()).min(TRAITS.length - 1).max(TRAITS.length)),
      overflowX: z.number(), keep: z.array(z.string().nullable()), mayInherit: z.array(z.string()), ignore: z.array(z.string()),
    }).refine((s) => s.rows.every((r) => r.style < s.styles.length)),
  })).min(1),
  skips: z.record(z.string(), z.array(area)),
  images: z.record(z.string(), z.string()),
  views: z.record(z.string(), z.number().int().min(0).max(20)),
});

/** A plan of this component whose component file and saved look are still the ones it was made from. */
async function loadPlan(o: Opened, spec: RewindSpec): Promise<{ plan: Plan; paint: (Paint & { from: string | number })[] }> {
  if (!spec.plan) throw new InputError('Say which plan: "plan" (--plan) with the id a passed preview gave.');
  const raw = await readPlan(o.store, spec.plan);
  if (!planShape.safeParse(raw).success || raw.componentKey !== o.c.component) throw new InputError(`The plan ${spec.plan} cannot be read by this release. Run the preview again.`);
  const plan = raw as unknown as Plan;
  for (const sha of new Set(Object.values(plan.images))) await readImage(o.store, sha).catch((err: Error) => { throw new InputError(`The plan ${plan.id} cannot be used: ${err.message}. Run the preview again.`); });
  if (plan.componentDigest !== componentDigest(o.c)) {
    const [now, was] = [withoutSecrets(o.c), withoutSecrets(plan.component)];
    const keys = Object.keys(now).filter((k) => JSON.stringify(now[k as keyof Component]) !== JSON.stringify(was[k as keyof Component]));
    // What differs and is not in the plan is the part of the address that is not kept.
    throw new InputError(`The component file changed since this preview (${keys.join(", ") || "url"}), so the plan no longer says what has to survive. Run the preview again.`);
  }
  const { record: look } = await readLook(o.store, plan.historicalCapture);
  const fields = new Set<string>();
  const paint = plan.selection.map((s) => {
    // It is told as part of what to do, so it is a colour or a length like the value it goes to.
    try { encodePaint(s.field, s.fromCurrent); } catch { throw new InputError(`The plan ${plan.id} cannot be read by this release. Run the preview again.`); }
    const h = look.fields[s.field];
    if (fields.has(s.field) || look.digest !== plan.historicalDigest || !("value" in h) || h.value !== s.toHistorical) throw new InputError(`The plan ${plan.id} does not match the saved look ${look.id}. Run the preview again.`);
    fields.add(s.field);
    return { field: s.field, value: s.toHistorical, from: s.fromCurrent };
  });
  for (const w of widthsOf(o.c)) {
    const base = plan.kept.find((k) => k.width === w && k.state === "base");
    if (!base || !plan.images[`today|${w}`] || !plan.images[`trial|${w}|base`] || paint.some((p) => !plan.kept.every((k) => k.fields[p.field]))) throw new InputError(`The plan ${plan.id} is not complete. Run the preview again.`);
  }
  return { plan, paint };
}

/**
 * A name of the page inside an instruction. New ones come as a selector already; a plan made earlier can
 * hold one as the page wrote it. Anything but a plain name is put in quotes.
 */
const quoted = (name: string): string => {
  const [as] = /^(?:[\p{L}\p{N}\p{M}_#.-]|\\[!-/:-@[-`{-~]|…(?=[#.]|$))*/u.exec(name)!;
  const told = as === name && name.length <= 250 ? name : `${as.slice(0, 80).replace(/\\+$/, "")}…`;
  return /^[\w#.-]+$/.test(told) ? told : `"${told}"`;
};

function handOffText(o: Opened, plan: string, paint: readonly (Paint & { from: string | number })[], shares: Plan["shares"]): string[] {
  return [
    `On ${o.c.target} only: ${paint.map((p) => `${p.field}: ${css(p)} (now ${p.from}${typeof p.from === "number" ? "px" : ""})`).join("; ")}.`,
    "These are values seen on screen. Use the project's own token for a colour when it has one.",
    ...(shares.length === 1 ? [`The class ${quoted(shares[0].name)} is also on ${shares[0].with.slice(0, 3).map(quoted).join(", ")}: do not change its rule, add one that reaches only this part.`] : []),
    ...(shares.length > 1 ? [`Other parts use these classes too (${[...new Set(shares.flatMap((s) => s.with))].slice(0, 3).map(quoted).join(", ")}): ${shares.slice(0, 20).map((s) => quoted(s.name)).join(", ")}${shares.length > 20 ? ` and ${shares.length - 20} more` : ""}. Do not change their rules, add one that reaches only this part.`] : []),
    "Change nothing else: no markup, no script, no other property. This plan allows no edit by itself; the owner has to ask for it.",
    `After the edit: design-inspector rewind verify ${o.shown} --plan ${plan}`,
  ];
}

const NO_MOTION = "The plan was made by a release that did not look at animations, so one that was added or taken away since would not be noticed.";

async function handOff(ctx: CheckContext, o: Opened, spec: RewindSpec): Promise<RewindResult> {
  const { plan, paint } = await loadPlan(o, spec);
  const { c } = o;
  const checks: Check[] = [];
  if (plan.kept.some((k) => withoutMotion(k.survey))) checks.push({ id: "animation", verdict: "unknown", detail: NO_MOTION });
  for (const w of widthsOf(c)) {
    const s = await observe(ctx, c, o.url, { width: w });
    const put = (verdict: Verdict, detail: string) => checks.push({ id: `current@${w}`, verdict, detail: `At ${w} px ${detail}` });
    const off = trouble([s]);
    if (off) {
      put("unknown", `the page could not be compared: ${off}`);
      continue;
    }
    const was = plan.kept.find((k) => k.width === w && k.state === "base")!;
    const d = differences(was.survey, s.survey, { allowed: new Set(), textColour: false });
    const p = changedPixels(await loadImage(await readImage(o.store, plan.images[`today|${w}`])), s.image, [...(plan.skips[`${w}|base`] ?? []), ...s.ignore]);
    if (d.length || p.count) put("fail", `the page is not the one the preview was made on: ${d[0]?.detail ?? `${p.count} pixels changed around (${p.box?.x}, ${p.box?.y}).`}`);
    else put("pass", "the page is still the one the preview was made on.");
  }
  const verdict: Verdict = checks.some((x) => x.verdict === "fail") ? "fail" : checks.every((x) => x.verdict === "pass") ? "pass" : "unknown";
  return {
    verdict,
    headline: verdict === "pass" ? `The plan ${plan.id} is current.` : `The plan ${plan.id} is out of date or could not be checked. Run the preview again before changing anything.`,
    checks,
    details: { status: verdict === "pass" ? "current" : "stale", plan: plan.id, selection: plan.selection, preserve: plan.preserve, ...(verdict === "pass" ? { handOff: handOffText(o, plan.id, paint, plan.shares) } : {}) },
    evidence: [],
    notes: [],
  };
}

// ---- verify ----

async function verify(ctx: CheckContext, o: Opened, spec: RewindSpec): Promise<RewindResult> {
  const { plan, paint } = await loadPlan(o, spec);
  const { c, store } = o;
  const url = spec.url ?? o.url;
  const notes: string[] = [];
  if (spec.url) notes.push(`Checked at another address than the component file has: ${redactUrl(normaliseUrl(url, ctx.baseDir))}.`);
  const locks = await locksFor(ctx, o.url);
  // A lock that held for the preview cannot be dropped after it.
  for (const name of plan.preserve.locks) if (!locks.sure.includes(name) && !locks.unsure.some((u) => u.name === name)) locks.unsure.push({ name, why: "it was there when the preview was made and is not there any more" });
  const early = plan.kept.some((k) => withoutMotion(k.survey));
  const required = [...requiredChecks(c, paint.map((p) => p.field), [...locks.sure, ...locks.unsure.map((u) => u.name)]), ...(early ? ["animation"] : [])];
  const a = answers(required);
  if (early) a.put("animation", "unknown", NO_MOTION);
  const go = pool(AT_ONCE, LIMIT_MS);
  const widths = widthsOf(c);
  const states = [undefined, ...c.checks];
  const now = new Map<number, Shot>();
  let why = "it was not reached.";
  try {
    await Promise.all(
      widths.map(async (w) => {
        // Nothing is put on this page: no values, no earlier browser context.
        const looks = await Promise.all(states.map((check) => go(() => observe(ctx, c, url, { width: w, check, further: true }))));
        const off = trouble(looks) ?? (looks[0].browser !== plan.browser ? `The preview was made with browser ${plan.browser}, this is ${looks[0].browser}. Run the preview again.` : undefined);
        if (!looks[0].stop && !uncovered(looks[0])) now.set(w, looks[0]);
        if (off) return a.put(`page@${w}`, "unknown", `At ${w} px: ${off}`);
        a.put(`page@${w}`, "pass", `At ${w} px the page was opened fresh, with nothing put on it, in ${states.length} ${states.length === 1 ? "state" : "states"}.`);
        const pairs: Pair[] = [];
        for (const [i, is] of looks.entries()) {
          const was = plan.kept.find((k) => k.width === w && k.state === is.state);
          const png = plan.images[`trial|${w}|${is.state}`];
          if (!was || !png) throw new InputError(`The plan ${plan.id} has nothing about ${w} px. Run the preview again.`);
          const key = `${w}|${is.state}`;
          const [picture, skip] = [await loadImage(await readImage(store, png)), [...(plan.skips[key] ?? []), ...is.ignore]];
          const more: View[] = [];
          for (let n = 1; n <= (plan.views[key] ?? 0); n++) {
            const sha = plan.images[`trial|${key}|${n}`];
            if (!sha) throw new InputError(`The plan ${plan.id} is not complete. Run the preview again.`);
            more.push({ picture: await loadImage(await readImage(store, sha)), skip: [...(plan.skips[`${key}|${n}`] ?? []), ...(is.further[n - 1]?.seen.ignore ?? [])] });
          }
          looks[i] = await steady(is, [{ picture, skip }, ...more], asPlanned(was, paint), () => go(() => observe(ctx, c, url, { width: w, check: states[i], further: true })));
          if (looks[i].voted) notes.push(VOTED);
          if (looks[i].notAll) notes.push(`At ${w} px only the first ${looks[i].further.length + 1} screens of what scrolls in ${c.component} were compared.`);
          pairs[i] = { was, is: looks[i], picture, skip, more };
        }
        const unmade = new Set<string>();
        for (const p of paint) {
          const wrong = pairs.flatMap(({ was, is }) => {
            const [v, today] = [is.target!.fields[p.field], was.fields[p.field]];
            const goal = was.own.includes(p.field) ? ("value" in today ? today.value : undefined) : p.value;
            const got = "value" in v ? v.value : undefined;
            if (got !== goal && got === p.from && goal === p.value) unmade.add(was.state);
            return got === goal ? [] : [`${p.field} is ${got ?? `not readable (${"no" in v ? v.no : ""})`}${where(was.state)}, not ${goal}${got === p.from && goal === p.value ? ": the edit has not been made" : ""}`];
          });
          a.put(`${p.field}@${w}`, wrong.length ? "fail" : "pass", `At ${w} px ${wrong[0] ?? `${p.field} is ${pairs[0].was.own.includes(p.field) ? "the page's own value for this width" : `${css(p)}, ${w === widths[0] ? "as in the saved look" : OTHER_WIDTH}`}`}.`);
        }
        judge(c, w, paint, pairs, a.put, unmade);
        for (const [i, b] of c.checks.entries()) {
          let r = looks[i + 1].behaviour!;
          if (r.verdict === "fail") {
            const second = (await go(() => observe(ctx, c, url, { width: w, check: b }))).behaviour;
            if (second?.verdict !== "fail") r = { verdict: "unknown", detail: `this works only sometimes: ${r.detail}` };
          }
          a.put(`works-${b.id}@${w}`, r.verdict, `At ${w} px ${r.detail}`);
        }
      }),
    );
    if (!c.checks.length) a.put("behaviour", "unknown", "The component file lists no behaviour to check.");
    await checkLocks(ctx, c, url, [], locks, a.put);
  } catch (err) {
    if (!(err instanceof OutOfTime)) throw err;
    why = err.message;
    notes.push(err.message);
  }
  const status = a.finish("fresh-source", why);
  notes.push(...coveredNote([...now.values()]));
  const evidence: string[] = [];
  for (const w of widths) {
    const s = now.get(w);
    if (!s) continue;
    const goal = await loadImage(await readImage(store, plan.images[`trial|${w}|base`]));
    if (s.target) evidence.push(await saveEvidence(ctx.outDir, `rewind-${c.component}-verify-${w}`, await sideBySide([{ label: `Preview at ${w} px`, image: goal }, { label: "The page now", image: s.image }], s.target.box)));
  }
  const today = plan.kept.find((k) => k.width === widths[0] && k.state === "base")!;
  const before = { image: await readImage(store, plan.images[`today|${widths[0]}`]), box: today.box, fields: now.get(widths[0])?.target?.fields ?? today.fields };
  await timeline(ctx, o, {
    before,
    preview: { look: plan.historicalCapture, paint, shots: await Promise.all(widths.map(async (w) => ({ width: w, png: await readImage(store, plan.images[`trial|${w}|base`]) }))), checks: [], status: "preview-passed", plan: plan.id },
    verified: { status, checks: a.checks, shots: await Promise.all([...now.values()].sort((x, y) => widths.indexOf(x.width) - widths.indexOf(y.width)).map(shotFor)) },
  });
  return {
    verdict: STATUS[status],
    headline: status === "verified-after-edit" ? `Verified after the edit: ${c.component} has the chosen values, and everything checked works as before.` : status === "failed" ? `Not verified: the edited page is not what the preview showed.` : "Not verified: something could not be checked.",
    checks: a.checks,
    details: { status, plan: plan.id, component: c.component, selection: plan.selection, widths, untested: `Other widths than ${widths.join(" and ")} px, other themes than ${c.colorScheme}, and everything the component file does not list.`, timeline: "rewind.html" },
    evidence,
    notes: [...notes, ...oneWidth(widths, c.viewport.width), "A difference can come from the edit or from something else that changed since the preview."],
  };
}

// ---- pictures ----

const shotFor = async (s: Shot): Promise<TimelineShot> => ({ width: s.width, png: await whole(s.image) });

async function compareLook(ctx: CheckContext, c: Component, look: LookRecord, png: Buffer, s: Shot): Promise<string> {
  const then = await loadImage(png);
  const cut = await crop(s.image, s.target!.box);
  const nowImage = cut ? await loadImage(cut.png) : s.image;
  const size = { x: 0, y: 0, width: Math.max(then.width, nowImage.width), height: Math.max(then.height, nowImage.height) };
  return saveEvidence(ctx.outDir, `rewind-${c.component}-then-now`, await sideBySide([{ label: `Saved look ${look.id}`, image: then }, { label: "Today", image: nowImage }], size, 0));
}

async function pictures(ctx: CheckContext, c: Component, shots: ReadonlyMap<string, { today: Shot; trial: Shot }>, look: LookRecord, png: Buffer): Promise<string[]> {
  const out: string[] = [];
  const first = shots.get(`${c.viewport.width}|base`);
  if (first && !first.today.stop) out.push(await compareLook(ctx, c, look, png, first.today));
  for (const w of widthsOf(c)) {
    const s = shots.get(`${w}|base`);
    if (s?.trial.target && s.today.target) out.push(await saveEvidence(ctx.outDir, `rewind-${c.component}-preview-${w}`, await sideBySide([{ label: `Today at ${w} px`, image: s.today.image }, { label: "With the chosen values (rendered)", image: s.trial.image }], unionOf([s.today.target.box, s.trial.target.box]))));
  }
  return out;
}

interface TimelineInput {
  today?: Shot;
  before?: { image: Buffer; box: Rect; fields: FieldValues };
  preview?: { look: string; paint: readonly (Paint & { from: string | number })[]; shots: TimelineShot[]; checks: readonly Check[]; status: RewindStatus; plan?: string };
  verified?: { status: RewindStatus; checks: readonly Check[]; shots: TimelineShot[] };
}

/** Newest looks shown on the timeline page. */
const ON_PAGE = 24;

async function timeline(ctx: CheckContext, o: Opened, i: TimelineInput): Promise<void> {
  const { looks } = await listLooks(o.store);
  const usable = looks.filter((l): l is LookRecord => !("unavailable" in l));
  const readable = usable.filter((l, n) => n >= usable.length - ON_PAGE || l.id === i.preview?.look);
  const cards = await Promise.all(
    readable.map(async (r) => {
      const png = await readImage(o.store, r.picture.sha);
      return { id: r.id, at: r.at, label: r.label, state: r.state, scheme: r.colorScheme, box: r.box, fields: r.fields as FieldValues, other: track(o.c, r), png, thumb: await sharp(png).resize({ width: 220, height: 140, fit: "inside", withoutEnlargement: true }).png().toBuffer() };
    }),
  );
  const today = i.today?.target ? { png: await whole(i.today.image), box: i.today.target.box, fields: i.today.target.fields } : i.before ? { png: i.before.image, box: i.before.box, fields: i.before.fields } : undefined;
  await ensureOutDir(ctx.outDir);
  await replaceFile(join(ctx.outDir, "rewind.html"), writeTimeline({ component: o.c.component, target: o.c.target, state: o.c.state, scheme: o.c.colorScheme, viewport: o.c.viewport, file: o.shown, total: looks.length, missing: looks.length - looks.filter((l) => !("unavailable" in l)).length, looks: cards, today, todayIsBefore: !!i.before, preview: i.preview, verified: i.verified }));
}
