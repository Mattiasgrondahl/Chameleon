// "When did this start?" A record keeps what every required check of a part said on one day. Read later,
// the records tell when a check was first seen failing. They never tell why, or which change did it, and
// between two records nothing is known. Nothing here approves anything or changes a saved look.
import { relative } from "node:path";
import sharp from "sharp";
import { InputError, PageLeftError } from "../capture.js";
import { readApproved, sha256 } from "../checks/baseline.js";
import { saveEvidence, sideBySide } from "../checks/evidence.js";
import { StepError, type CheckContext } from "../checks/page.js";
import { combineRequired, edgeError, rasterCrop, round2, type Check, type Verdict } from "../checks/verdict.js";
import { loadImage } from "../compare.js";
import { Experiment, labelOf, NotSupported, OutOfBudget, type Conditions } from "../lab/experiment.js";
import { HIDE, WATCH } from "../rewind/private.js";
import { locksFor } from "../rewind/run.js";
import { listLooks, openStore } from "../rewind/store.js";
import { takeSurvey } from "../rewind/survey.js";
import type { Film } from "../scene/common.js";
import type { Rect } from "../types.js";
import { LAYOUT, requiredChecks, stillId } from "./checks-of.js";
import { addCheckpoint, listCheckpoints, MAX_PICTURE, openCheckpoints, pictureOf, type Checkpoint, type CheckpointDraft } from "./checkpoints.js";
import { folderOf, loadPart, partNames, type LoadedPart } from "./part.js";
import { action, ask, type FrontResult } from "./result.js";
import { pageSha } from "./runs.js";
import type { SpecOf } from "./specs.js";

export type Historical = "pass" | "fail" | "unknown";

/**
 * A check can fail, recover and fail again, so every record is looked at, in order. `episodeStart` is the
 * first failure since the last pass that was seen. A record that does not say (`gap`) may hide a recovery.
 */
export function historySummary(states: readonly Historical[]) {
  let [firstFail, lastPass, episodeStart, recoveries] = [-1, -1, -1, 0];
  let [gap, uncertainStart] = [false, false];
  for (const [i, state] of states.entries()) {
    if (state === "pass") {
      if (episodeStart !== -1) recoveries++;
      lastPass = i;
      episodeStart = -1;
      gap = uncertainStart = false;
    } else if (state === "fail") {
      if (firstFail === -1) firstFail = i;
      if (episodeStart === -1) {
        episodeStart = i;
        uncertainStart = gap || lastPass === -1;
      }
    } else gap = true;
  }
  return { firstFail, lastPass, episodeStart, uncertainStart, recoveries, latest: states.at(-1) ?? ("unknown" as Historical), gapSincePass: gap };
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const clip = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec"];
/** "3 May 10:12", on the clock of this computer. The year only when it is not this one. */
export function dayOf(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? "" : ` ${d.getFullYear()}`} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
const number = (r: Checkpoint): number => Number(r.id.slice(6, 12));
/** The time as the clock on the wall showed it. It goes back when somebody sets it, and when summer time ends. */
const wall = (r: Checkpoint): number => Date.parse(r.at) - new Date(r.at).getTimezoneOffset() * 60_000;
const wentBack = (l: readonly Checkpoint[]): boolean => l.some((r, i) => i > 0 && wall(r) < wall(l[i - 1]) && dayOf(r.at) !== dayOf(l[i - 1].at));
const CLOCK = "the clock of this computer went back in between";
const period = (l: readonly Checkpoint[]): string => (wentBack(l) ? `from record ${number(l[0])} to record ${number(l.at(-1)!)} (${CLOCK})` : dayOf(l[0].at) === dayOf(l.at(-1)!.at) ? `all of ${dayOf(l[0].at)}` : `from ${dayOf(l[0].at)} to ${dayOf(l.at(-1)!.at)}`);
const span = (l: readonly Checkpoint[]): string => (l.length === 1 ? `1 record, of ${dayOf(l[0].at)}` : `${l.length} records, ${period(l)}`);
const between = (a: Checkpoint, b: Checkpoint): string => (wentBack([a, b]) ? `between record ${number(a)} and record ${number(b)} (${CLOCK})` : dayOf(a.at) === dayOf(b.at) ? `between record ${number(a)} and record ${number(b)} (both ${dayOf(a.at)})` : `between ${dayOf(a.at)} and ${dayOf(b.at)}`);

/** Raised when a check starts to mean something else, so that old answers are not mixed with new ones. */
const RULES = 1;
/** What each check asks, as a digest. A changed selector, window size, theme or step makes it another question. */
async function questions(ctx: CheckContext, p: LoadedPart, locks: readonly string[]): Promise<Map<string, string>> {
  const c = p.part;
  const page = [RULES, c.url, c.target, c.viewport, c.widths, c.colorScheme, c.state, c.steps];
  const of = (...v: unknown[]) => sha256(JSON.stringify(v)).slice(0, 16);
  const states = c.play?.states ?? {};
  const out = new Map<string, string>([[LAYOUT, of(page, states)]]);
  for (const [id, sel] of Object.entries(c.play?.see ?? {})) out.set(id, of(page, states, sel));
  for (const b of c.checks) out.set(b.id, of(page, b));
  for (const sel of c.keep) out.set(stillId(sel, c.keep), of(page, sel));
  for (const name of locks) out.set(`lock-${name}`, of(RULES, await readApproved(ctx.baseDir, name).then((a) => a?.digest, () => "unreadable")));
  return out;
}

export async function history(ctx: CheckContext, s: SpecOf<"history">): Promise<FrontResult> {
  if (!s.part) {
    const parts = await partNames(ctx.baseDir);
    return ask("target", parts.length ? "The history of which part?" : "No part is described in this project yet, so there is no history. docs/COMMANDS.md shows how to describe one.", parts.slice(0, 4).map((part) => action(`History of "${part}"`, "history", { part })));
  }
  if (s.record && s.finding) throw new InputError("A record always keeps every required check. Leave --check away.");
  if (s.label !== undefined && !s.record) throw new InputError("A label is for a new record: add --record.");
  const part = await loadPart(ctx, s.part);
  return s.record ? record(ctx, part, s.label ?? "") : tell(ctx, part, s.finding);
}

// ---- keeping one record ----

/** The page came as something else than what people see. A failure in it would say nothing about the part. */
const NOT_THE_PAGE = /server answered [45]|error page/i;
const FILES_LOST = /did not load|did not finish loading/i;

/**
 * What a neighbour is measured against: the first record that found nothing wrong with it and had all its
 * files, or else one that lacked the same files as today's page. A record that called it wrong never
 * becomes the measure. When the measure is lost and such records are left, nobody can tell any more: "gone".
 */
function measureOf(records: readonly Checkpoint[], holes: boolean, id: string, def: string | undefined, at: string, lost: string | undefined): Checkpoint | "gone" | "incomplete" | undefined {
  const asked = records.flatMap((r) => { const k = r.checks.find((x) => x.id === id && x.def === def); return k ? [{ r, k }] : []; });
  // The first record of all does not know either. One that could not know keeps a reason.
  const good = asked.filter(({ k }) => k.verdict === "pass" || (k.verdict === "unknown" && !k.why));
  const seen = good.filter(({ r }) => r.boxes[at]?.[id]);
  const whole = seen.find(({ r }) => !r.incomplete);
  if (!whole && holes && good.length < asked.length) return "gone";
  return (whole ?? seen.find(({ r }) => r.lost !== undefined && r.lost === lost))?.r ?? (seen.length ? "incomplete" : undefined);
}
const startOver = (part: LoadedPart): string => `If the place of today is right, you can start over from it: design-inspector rewind forget ${part.shown} --all. It removes every record and saved look of this part.`;

async function record(ctx: CheckContext, part: LoadedPart, label: string): Promise<FrontResult> {
  const c = part.part;
  // The deep budget is only a ceiling. A record with holes would be of little use later.
  const e = await Experiment.start(ctx, part, { uses: { play: true }, budget: "deep" });
  const answers = new Map<string, { verdict: Verdict; detail: string; at?: string }[]>(requiredChecks(part).map((id) => [id, []]));
  const put = (id: string, verdict: Verdict, detail: string, at?: string) => void answers.set(id, [...(answers.get(id) ?? []), { verdict, detail, at }]);
  const boxes: CheckpointDraft["boxes"] = {};
  const notes = new Set<string>();
  const see = Object.entries(c.play?.see ?? {});
  const widths = [c.viewport.width, ...c.widths];
  const states = Object.keys(c.play?.states ?? {});
  const all: Conditions[] = widths.flatMap((width) => [{ width }, ...states.map((state) => ({ width, state }))]);
  let looked = 0;
  for (const at of all) {
    const label = labelOf(at);
    try {
      const sight = await e.look(at);
      looked++;
      for (const n of sight.notes) if (NOT_THE_PAGE.test(n)) throw new InputError(`Nothing was recorded, because the page was not there as it should be. ${n}`); else notes.add(n);
      for (const k of sight.checks) put(answers.has(k.id) ? k.id : LAYOUT, k.verdict, k.detail, label);
      const box = (sel: string) => { const b = sight.boxes.get(sel); return b && ([b.x, b.y, b.width, b.height].map(round2) as [number, number, number, number]); };
      boxes[label] = Object.fromEntries([["part", c.target], ...see, ...c.keep.map((sel) => [stillId(sel, c.keep), sel])].flatMap(([id, sel]) => { const b = box(sel); return b ? [[id, b]] : []; }));
    } catch (err) {
      if (!(err instanceof StepError || err instanceof PageLeftError || err instanceof NotSupported || err instanceof OutOfBudget)) throw err;
      for (const id of [LAYOUT, ...see.map(([id]) => id)]) put(id, "unknown", `This state could not be looked at: ${err.message}`, label);
    }
  }
  for (const width of widths) for (const k of await e.behaviours({ width })) put(k.id, k.verdict, k.detail, `${width} px`);
  const locks = await e.locks([]);
  for (const k of locks) put(k.id, k.verdict, k.detail);

  const store = await openCheckpoints(ctx, part, true);
  const asks = await questions(ctx, part, locks.map((k) => k.id.slice("lock-".length)));
  const { records, broken, gone } = await listCheckpoints(store);
  const holes = broken + gone > 0 || (records.length > 0 && number(records[0]) > 1);
  const files = [...notes].filter((n) => FILES_LOST.test(n)).sort();
  const lost = files.length ? sha256(JSON.stringify(files)).slice(0, 16) : undefined;
  const lostMeasure = new Set<string>();
  const first = labelOf({ width: c.viewport.width });
  for (const sel of c.keep) {
    const id = stillId(sel, c.keep);
    const is = boxes[first]?.[id];
    const was = measureOf(records, holes, id, asks.get(id), first, lost);
    if (!boxes[first]) put(id, "unknown", `${sel} was not looked at.`, first);
    else if (!is) put(id, "fail", `${sel} is not visible.`, first);
    else if (was === "gone") {
      lostMeasure.add(id);
      put(id, "unknown", `${sel} cannot be judged: the record it was measured against is gone, and a later one already found it changed.`, first);
    } else if (was === "incomplete") put(id, "unknown", `${sel} was only recorded while other files of the page did not load, so there is nothing to compare it with yet.`, first);
    else if (!was) put(id, "unknown", `${sel} is recorded for the first time, so there is nothing to compare it with yet.`, first);
    else {
      const off = edgeError(rect(was.boxes[first][id]), rect(is));
      put(id, off > 1 ? "fail" : "pass", off > 1 ? `${sel} moved or changed size by ${round2(off)} px since ${dayOf(was.at)}.` : `${sel} has the place and size it had on ${dayOf(was.at)}. Its colours are not compared.`, first);
    }
  }
  const { png, no, paint, browser } = await picture(e, part);

  // One answer for each check: a failure anywhere is a failure, a hole anywhere is no pass.
  const checks = [...answers].map(([id, list]): Check & { at?: string } => {
    const verdict = combineRequired(list.map((a) => a.verdict));
    const a = list.find((x) => x.verdict === verdict) ?? list[0];
    return { id, verdict, detail: verdict === "pass" || !a?.at ? (a?.detail ?? `"${id}" was not run.`) : `At ${a.at}: ${a.detail}`, ...(a?.at ? { at: a.at } : {}) };
  });
  // The words of a page can be in what a behaviour saw or in an error, so those are not kept.
  const own = new Set([LAYOUT, ...see.map(([id]) => id), ...c.keep.map((s) => stillId(s, c.keep))]);
  const saved = await addCheckpoint(store, {
    at: new Date().toISOString(), label, digest: part.digest, browser, incomplete: files.length > 0, ...(lost ? { lost } : {}), boxes, paint,
    ...(pageSha(ctx, c.url) ? { pageSha: pageSha(ctx, c.url) } : {}), ...(no ? { noPicture: no } : {}),
    checks: checks.map((k) => ({ id: k.id, verdict: k.verdict as Historical, def: asks.get(k.id) ?? "0".repeat(16), ...(k.verdict !== "pass" && k.at ? { at: k.at } : {}), ...((k.verdict === "fail" && own.has(k.id)) || lostMeasure.has(k.id) ? { why: clip(k.detail, 280) } : {}) })),
  }, png);
  const evidence = png ? [await saveEvidence(ctx.outDir, `history-${part.key}-now`, png)] : [];
  // At the first record only the neighbours are open: there is no earlier one to hold them against.
  const fresh = !records.length && checks.every((k) => k.verdict === "pass" || (k.verdict === "unknown" && k.id.startsWith("still-") && k.detail.includes("for the first time")));
  const bad = checks.find((k) => k.verdict === "fail") ?? checks.find((k) => k.verdict === "unknown");
  return {
    verdict: combineRequired(checks.map((k) => k.verdict)), checks, part, evidence,
    headline: `${bad && fresh ? `This is the first record of "${part.key}". ${count(checks.filter((k) => k.verdict === "pass").length, "check")} hold today, and its neighbours can be compared from the next record on.` : bad ? bad.detail : `All ${checks.length} required checks of "${part.key}" hold today.`} Kept as record ${number(saved)}.`,
    where: Object.fromEntries(checks.flatMap((k) => { const at = all.find((a) => labelOf(a) === k.at); return k.verdict === "fail" && at ? [[k.id, { ...at, check: k.id }]] : []; })),
    tested: `${count(widths.length, "width")}, ${count(states.length + 1, "state")}${c.checks.length ? `, ${count(c.checks.length, "behaviour")}` : ""}${looked < all.length ? ` (${count(all.length - looked, "look")} did not work out)` : ""}`,
    details: { record: saved.id },
    full: { component: saved.part, record: saved },
    notes: [...store.notes, ...(lostMeasure.size ? [startOver(part)] : []), no ? `No picture was kept: ${no}` : "Kept in your private folder: the answer of each check, sizes, colours and a small picture. No words of the page. A record approves nothing.", ...(saved.incomplete ? ["Some files of the page did not load. The record says so."] : []), ...notes],
    // One record alone cannot tell when something started.
    next: [records.length ? action("See when something started", "history", { part: part.key }) : action("After the next change, keep the results again", "history", { part: part.key, record: true }), ...(bad?.verdict === "fail" ? [action("See why", "why", { part: part.key, finding: bad.id })] : [])],
  };
}

const rect = ([x, y, width, height]: readonly number[]): Rect => ({ x, y, width, height });

/** A small picture of the part with everything private painted over, or the reason why none may be kept. */
async function picture(e: Experiment, p: LoadedPart): Promise<{ png?: Buffer; no?: string; paint: CheckpointDraft["paint"]; browser: string }> {
  const { target, redact, viewport } = p.part;
  let out: Awaited<ReturnType<typeof picture>> = { no: "the part could not be opened again.", paint: {}, browser: "" };
  try {
    await e.open({ width: viewport.width }, async (s) => {
      const browser = s.page.context().browser()?.version() ?? "";
      // The same steps as when a look is saved: remember private fields, hide what is listed, take the
      // picture, then ask the page where all of that was and paint it over.
      await s.page.evaluate(WATCH);
      await s.page.evaluate(`${HIDE}("on", ${JSON.stringify(redact)})`).catch(() => false);
      const { screenshot } = await s.capture({ dom: false });
      const hidden = (await s.page.evaluate(`${HIDE}("held")`).catch(() => false)) === true;
      await s.page.evaluate(`${HIDE}("off")`);
      const seen = await takeSurvey(s, { target, redact, keep: [], mayInherit: [], ignore: [], hidden });
      const paint = Object.fromEntries(Object.entries(seen.target?.fields ?? {}).flatMap(([f, v]) => ("value" in v ? [[f, v.value]] : [])));
      const image = await loadImage(screenshot);
      const at = seen.target?.shown ? rasterCrop(seen.target.box, image) : undefined;
      const frame = at && seen.frames.some((f) => f.x < at.x + at.width && at.x < f.x + f.width && f.y < at.y + at.height && at.y < f.y + f.height);
      const no = seen.survey.truncated ? "the page has more elements than are read, so something private could be missed."
        : seen.unmatched.length ? `${seen.unmatched[0]}, listed in "redact", matches nothing. Correct it in the part file.`
        : !at ? "the part is not visible as it opens."
        : frame ? "an embedded page lies in the part, and what it shows cannot be checked." : undefined;
      if (no || !at) { out = { no, paint, browser }; return; }
      for (const b of seen.redact) {
        const r = b.width > 0 && b.height > 0 ? rasterCrop(b, image) : undefined;
        for (let y = r?.y ?? 0; r && y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) image.data.writeUInt32LE(0xff808080, (y * image.width + x) * 4);
      }
      const png = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).extract({ left: at.x, top: at.y, width: at.width, height: at.height }).resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true }).png().toBuffer();
      out = png.length > MAX_PICTURE ? { no: "it is too large.", paint, browser } : { png, paint, browser };
    });
  } catch (err) {
    if (!(err instanceof StepError || err instanceof PageLeftError || err instanceof OutOfBudget)) throw err;
  }
  return out;
}

// ---- reading them ----

/** Record `n`. Without `r` it is damaged or gone: it says nothing, and it still has its place in the order. */
/** `gone`: how many records in a row, from number `n`, are no longer there. */
interface Point { n: number; gone?: number; r?: Checkpoint; state: Historical; at?: string; why?: string }
type Read = Point & { r: Checkpoint };
/** `other`: records that asked another question under this name, and whether one of those saw it fail. */
interface Story { id: string; verdict: Historical; detail: string; points: Point[]; other: number; otherFailed: boolean; sum: ReturnType<typeof historySummary>; last?: Read; start?: Read }

/** One check over time, in sentences. Only what the records say: an interval, never a cause. */
function storyOf(id: string, points: Point[], other: number, otherFailed: boolean): Story {
  const sum = historySummary(points.map((p) => p.state));
  // Only a record that was read can say anything.
  const says = points.filter((p): p is Read => p.state !== "unknown");
  const known = says.at(-1);
  const silent = (from: number, to: number) => points.slice(from + 1, to).reduce((sum, p) => sum + (p.state === "unknown" ? p.gone ?? 1 : 0), 0);
  const [last, start] = [points[sum.lastPass] as Read | undefined, points[sum.episodeStart] as Read | undefined];
  const firstFail = points[sum.firstFail] as Read | undefined;
  const out: string[] = [];
  const base = { id, points, other, otherFailed, sum, last, start };
  // A lock asks something else once it is approved again. The part file has nothing to do with that.
  const lock = id.startsWith("lock-") ? id.slice("lock-".length) : undefined;
  const under = lock ? `under another approval of the lock "${lock}"` : "with another version of the part file";
  if (!known) return { ...base, verdict: "unknown", detail: other ? `"${id}" was only recorded ${under}, so there is nothing to compare.${otherFailed ? " It was seen failing then." : ""}${lock ? " Record again to compare with the approval of today." : ""}` : points.length === 1 && id.startsWith("still-") ? `"${id}" compares records with each other, so it needs a second one.` : `No record says whether "${id}" held.` };
  if (start) {
    if (last) out.push(`"${id}" started to fail ${between(last.r, start.r)}.`);
    else out.push(`"${id}" already failed on ${dayOf(start.r.at)}, in the first record that says anything about it. When that started is not known.`);
    if (last && silent(sum.lastPass, sum.episodeStart)) out.push(`${count(silent(sum.lastPass, sum.episodeStart), "record")} in between ${silent(sum.lastPass, sum.episodeStart) === 1 ? "does" : "do"} not say.`);
    if (start.why) out.push(start.why);
    if (sum.firstFail < sum.episodeStart) out.push(`It is not the first time: it was first seen failing in record ${firstFail!.n}, on ${dayOf(firstFail!.r.at)}, and recovered ${sum.recoveries === 1 ? "once" : `${sum.recoveries} times`} since.`);
    if (silent(sum.episodeStart, points.indexOf(known))) out.push("Some records since then do not say, so it may have held for a while.");
  } else if (sum.firstFail >= 0) {
    const failed = says.filter((p) => p.state === "fail").at(-1)!;
    const back = says[says.indexOf(failed) + 1];
    out.push(`"${id}" passes again. It recovered ${between(failed.r, back.r)}, and was first seen failing on ${dayOf(firstFail!.r.at)}.`);
  } else {
    out.push(`"${id}" passed in ${says.length === 1 ? `the one record that says anything about it, on ${dayOf(known.r.at)}` : `all ${says.length} records that say anything about it, ${period(says.map((p) => p.r))}`}.`);
    const holes = silent(points.indexOf(says[0]), points.indexOf(known));
    if (holes) out.push(`${count(holes, "record")} in between ${holes === 1 ? "does" : "do"} not say.`);
  }
  const end = points.at(-1)!;
  if (sum.latest === "unknown") out.push(end.r ? `The last record, on ${dayOf(end.r.at)}, does not say how it is now.${end.why ? ` ${end.why}` : ""}` : `The last record, number ${end.n}, cannot be read, so how it is now is not known.`);
  if (other) out.push(`${count(other, "other record")}, made ${under}, ${other === 1 ? "is" : "are"} not counted${otherFailed ? `, and ${other === 1 ? "it" : "one of them"} saw it fail` : ""}.`);
  if (start?.r.incomplete) out.push("Some files of the page did not load in that record, which can be the reason.");
  return { ...base, verdict: sum.latest, detail: out.join(" ") };
}

/** Sizes, places and paint that differ between two records, under the condition that failed. */
function changedBetween(a: Read, b: Read): string[] {
  const [was, is] = [a.r.boxes[b.at ?? ""] ?? {}, b.r.boxes[b.at ?? ""] ?? {}];
  const say = ([x, y, w, h]: readonly number[]) => `${w} by ${h} px at ${x}, ${y}`;
  return [
    ...Object.keys({ ...was, ...is }).flatMap((id) => (!was[id] || !is[id] ? [`${id} is ${is[id] ? "new" : "no longer visible"}`] : edgeError(rect(was[id]), rect(is[id])) > 1 ? [`${id} went from ${say(was[id])} to ${say(is[id])}`] : [])),
    ...(Object.keys(b.r.paint) as (keyof Checkpoint["paint"])[]).flatMap((f) => (a.r.paint[f] !== undefined && a.r.paint[f] !== b.r.paint[f] ? [`${f} of the part went from ${a.r.paint[f]} to ${b.r.paint[f]}`] : [])),
  ];
}

const SHOWN = 8;

async function tell(ctx: CheckContext, part: LoadedPart, finding?: string): Promise<FrontResult> {
  const store = await openCheckpoints(ctx, part);
  const { records, broken, gone, missing } = await listCheckpoints(store);
  const saved = await openStore(folderOf(part, ctx.baseDir), part.part.component, [ctx.baseDir]).then(listLooks);
  const looks = saved.looks.flatMap((l) => ("unavailable" in l ? [] : [{ id: l.id, at: l.at, label: l.label, check: "not recorded", ...(l.state !== part.part.state || l.colorScheme !== part.part.colorScheme ? { otherSetting: `${l.state}, ${l.colorScheme}` } : {}) }]));
  const again = action("Keep today's results", "history", { part: part.key, record: true });
  const file = relative(ctx.baseDir, part.file ?? "").replace(/\\/g, "/");
  const notes = [
    ...(broken ? [`${count(broken, "record")} cannot be read (damaged, too large or from another version) and ${broken === 1 ? "was" : "were"} left out.`] : []),
    ...(gone ? [`${count(gone, "record")} in between ${gone === 1 ? "is" : "are"} no longer there.`] : []),
    ...(looks.length ? [`${count(looks.length, "saved look")} of this part ${looks.length === 1 ? "shows" : "show"} how it looked, not whether a check held. To bring a look back is another command: design-inspector rewind history ${file}`] : []),
    ...saved.notes,
    ...store.notes,
  ];
  if (!records.length) {
    const why = broken ? `${count(broken, "record")} of "${part.key}" ${broken === 1 ? "is there but" : "are there but"} cannot be read` : `Nothing is recorded for "${part.key}" yet`;
    return { verdict: "unknown", headline: `${why}, so nobody can tell when something started. Keep today's results now, and again after each change.`, checks: looks.map((l) => ({ id: l.id, verdict: "unknown", detail: `The look of ${dayOf(l.at)}${l.label ? ` ("${l.label}")` : ""}: check not recorded.` })), full: { component: store.part, looks }, part, notes, next: [again] };
  }
  const { sure, unsure } = await locksFor(ctx, part.part.url);
  const asks = await questions(ctx, part, [...sure, ...unsure.map((u) => u.name)]);
  const old = [...new Set(records.flatMap((r) => r.checks.map((k) => k.id)))].filter((id) => !asks.has(id));
  let ids = [...asks.keys()];
  if (finding) {
    // A finding of an earlier check can carry the window it was seen in, or the element of the layout.
    const id = [...ids, ...old].find((k) => k === finding) ?? ids.find((k) => finding.startsWith(`${k}@`) || (k === LAYOUT && finding.startsWith(`${LAYOUT}-`)));
    if (!id) throw new InputError(`"${finding.slice(0, 60)}" is not a check of "${part.key}". It has: ${[...ids, ...old].join(", ")}.`);
    ids = [id];
  }
  const stories = ids.map((id) => {
    // A check the part file no longer has is read as it was asked last.
    const def = asks.get(id) ?? records.flatMap((r) => r.checks.filter((k) => k.id === id)).at(-1)?.def;
    let [other, otherFailed] = [0, false];
    const points = records.flatMap((r): Point[] => {
      const k = r.checks.find((x) => x.id === id);
      if (k && k.def !== def) { other++; otherFailed ||= k.verdict === "fail"; return []; }
      return [{ n: number(r), r, state: k?.verdict ?? "unknown", at: k?.at, why: k?.why }];
    });
    const unread = missing.map((m): Point => ({ ...m, state: "unknown" }));
    return storyOf(id, [...points, ...unread].sort((a, b) => a.n - b.n), other, otherFailed);
  });
  if (stories.some((x) => x.verdict === "unknown" && x.points.at(-1)?.why)) notes.push(startOver(part));
  // A failure whose start is known says most, then other failures, then what is not known, then what recovered.
  const weight = (x: Story) => (x.verdict === "fail" ? (x.last ? 0 : 1) : x.verdict === "unknown" ? (x.start ? 2 : 3) : x.sum.firstFail >= 0 ? 4 : x.otherFailed ? 4.5 : 5);
  const top = [...stories].sort((a, b) => weight(a) - weight(b))[0];
  const changed = top.last && top.start ? changedBetween(top.last, top.start) : [];
  const lead: string[] = [];
  if (top.last && top.start) {
    const [a, b] = [top.last.r.pageSha, top.start.r.pageSha];
    if (changed.length) lead.push(`What else changed between those two records${top.start.at ? ` at ${top.start.at}` : ""}: ${changed.join("; ")}.`);
    if (a && b) lead.push(a === b ? "The page file is the same in both records, so the difference comes from something it loads, its data or the browser." : "The page file itself is not the same in the two records.");
    if (top.last.r.browser !== top.start.r.browser) lead.push("The two records were made with different versions of the browser.");
  }
  const { evidence, films } = await pictures(ctx, part, store, records, top);
  if (evidence.length) lead.push(`The pictures show the part as it opens at ${part.part.viewport.width} px.${top.start?.at && top.start.at !== `${part.part.viewport.width} px` ? ` The failure was seen at ${top.start.at}.` : ""}`);
  // The records keep their own order. A look is put in where its time falls.
  const timeline = top.points.map((p) => ({ at: p.r?.at ?? "", text: `${{ pass: "passed ", fail: "failed ", unknown: "unknown" }[p.state]}  ${(p.gone ?? 1) > 1 ? `records ${p.n} to ${p.n + p.gone! - 1}` : `record ${p.n}`}${!p.r ? (p.gone ? ": no longer there" : ": cannot be read") : p.r.label ? ` "${p.r.label}"` : ""}` }));
  for (const l of looks) {
    const i = timeline.findIndex((t) => t.at > l.at);
    timeline.splice(i < 0 ? timeline.length : i, 0, { at: l.at, text: `unknown  ${l.id}${l.label ? ` "${l.label}"` : ""}: a look, check not recorded` });
  }
  const show = timeline.map((t) => `${(t.at ? dayOf(t.at) : "").padEnd(12)}  ${t.text}`);
  const notComparable = [false, true].flatMap((lock) => {
    const these = stories.filter((x) => x.other && x.id.startsWith("lock-") === lock);
    return these.length ? [`${count(Math.max(...these.map((x) => x.other)), "record")} made ${lock ? "under another approval of the lock" : "when the part file asked something else"}: not comparable for ${these.map((x) => x.id).join(", ")}`] : [];
  });
  const clear = top.verdict === "pass" && top.sum.firstFail < 0;
  return {
    verdict: combineRequired(stories.map((x) => x.verdict)), part, lead, evidence, films, notes,
    headline: clear && stories.length > 1 && !stories.some((x) => x.other) ? `No check of "${part.key}" was seen failing in ${span(records)}.` : top.detail,
    checks: stories.map((x) => ({ id: x.id, verdict: x.verdict, detail: x.detail })),
    details: { check: top.id, records: records.length, show: [`Records of "${top.id}":`, ...(show.length > SHOWN ? [`${show.length - SHOWN} earlier ones are in the report`] : []), ...show.slice(-SHOWN)] },
    full: { component: store.part, timeline: show, checks: Object.fromEntries(stories.map((x) => [x.id, { ...x.sum, recoveries: x.sum.recoveries, notComparable: x.other, series: x.points.map((p) => ({ record: p.r?.id ?? p.n, ...(p.r ? { at: p.r.at } : {}), state: p.state, ...(p.at ? { seenAt: p.at } : {}), ...(p.why ? { why: p.why } : {}) })) }])), looks, changed, keptIn: store.dir },
    tested: span(records),
    skipped: [
      "the page as it is today",
      "what happened between two records",
      ...notComparable,
      ...(!finding && old.length ? [`${old.join(", ")}: no longer in the part file`] : []),
    ],
    where: Object.fromEntries(stories.flatMap((x) => { const m = /^(\d+) px(?:, ([a-z0-9-]+))?$/.exec(x.start?.at ?? ""); return x.verdict === "fail" && m ? [[x.id, { width: Number(m[1]), ...(m[2] ? { state: m[2] } : {}), check: x.id }]] : []; })),
    next: [...(top.verdict === "fail" ? [action("See why, on today's page", "why", { part: part.key, finding: top.id })] : []), again],
  };
}

/** The last picture where the check passed next to the first where it failed, and all of them to step through. */
async function pictures(ctx: CheckContext, part: LoadedPart, store: Awaited<ReturnType<typeof openCheckpoints>>, records: Checkpoint[], top: Story): Promise<{ evidence: string[]; films: Film[] }> {
  const evidence: string[] = [];
  if (top.last && top.start) {
    const pngs = await Promise.all([top.last, top.start].map((p) => pictureOf(store, p.r)));
    if (pngs[0] && pngs[1]) {
      const [was, is] = await Promise.all([loadImage(pngs[0]), loadImage(pngs[1])]);
      const box = { x: 0, y: 0, width: Math.max(was.width, is.width), height: Math.max(was.height, is.height) };
      evidence.push(await saveEvidence(ctx.outDir, `history-${part.key}-then-now`, await sideBySide([{ label: `Last seen passing, ${dayOf(top.last.r.at)}`, image: was }, { label: `First seen failing, ${dayOf(top.start.r.at)}`, image: is }], box, 0)));
    }
  }
  const frames: { label: string; evidence: string }[] = [];
  for (const r of records.slice(-SHOWN)) {
    const png = await pictureOf(store, r);
    if (png) frames.push({ label: `${dayOf(r.at)}${r.label ? ` ${r.label}` : ""}: ${{ pass: "passed", fail: "failed", unknown: "not known" }[top.points.find((p) => p.r === r)?.state ?? "unknown"]}`, evidence: await saveEvidence(ctx.outDir, `history-${part.key}-${number(r)}`, png) });
  }
  return { evidence: [...evidence, ...frames.map((f) => f.evidence)], films: frames.length > 1 ? [{ title: `"${part.key}" over time, with the answer of "${top.id}"`, frames, start: frames.length - 1 }] : [] };
}
