// One entry for all checks: the CLI and the MCP server both come here, so they accept the same specs
// and give the same verdicts.
import { createHash } from "node:crypto";
import { lstat, mkdir, utimes } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { InputError, plainText } from "../capture.js";
import { withHistoryLock } from "../history.js";
import { ensureOutDir, replaceFile } from "../report.js";
import { disassemble, disassembleSchema } from "./disassemble.js";
import { replacingPictures } from "./evidence.js";
import { gameSchema, inspectGame } from "./game.js";
import { lockSchema, visualLock } from "./lock.js";
import { inspectMotion, motionSchema } from "./motion.js";
import { checkNotes, notesSchema } from "./notes.js";
import type { CheckContext } from "./page.js";
import { resultPage, videoTables, type Table } from "./result-page.js";
import { replayScenario, scenarioSchema } from "./scenario.js";
import type { Action, Need } from "../front/result.js";
import { FRONT, type FrontKind } from "../front/specs.js";
import { rewind, rewindSchema } from "../rewind/run.js";
import type { Film } from "../scene/common.js";
import { fitReply, runScene, sayCause, sceneOp, SCENE_TITLES, shortScene } from "../scene/index.js";
import { fitVideo, runVideo } from "../video/index.js";
import { inspectScene, sceneSchema } from "./scene.js";
import { EMPTY_PAGE, stressSchema, stressTest } from "./stress.js";
import { styleSchema, visualStyle } from "./style.js";
import { round2, type Check, type Verdict } from "./verdict.js";

export const CHECKS = ["lock", "stress", "scenario", "instructions", "regions", "style", "game", "motion", "scene", "video", "rewind", "auto", "help", "demo", "chaos", "why", "preview", "history", "speed", "library"] as const;
export type CheckName = (typeof CHECKS)[number];

/** What a caller gets: short, with ids to ask for more. The whole result is in `file`. */
export interface CheckOutcome {
  check: CheckName;
  verdict: Verdict;
  /** Nothing was compared: a pass means that it was done, and not that something fits. */
  done?: true;
  /** One line for a person. */
  headline: string;
  /** Failures first, then what could not be judged. Passed ones are only counted. */
  problems: { id: string; verdict: Verdict; detail: string }[];
  passed: number;
  details: Record<string, unknown>;
  evidence: string[];
  notes: string[];
  /** Relative to the report folder. */
  file: string;
  page: string;
  /** Only from the simple commands (src/front). Handle of this result, for "why" and "check again". */
  run?: string;
  /** What was looked at, and what was not. */
  tested?: string;
  skipped?: string[];
  /** What can be done next, as the spec of another check. */
  next?: Action[];
  /** There is no answer yet, because this is missing. */
  needs?: Need;
}

const SHOWN = 12;
/** A scene check names its causes as well, so it lists fewer single measurements. */
const SHOWN_IN_SCENE = 5;
const PICTURES_IN_SCENE = 4;

/** Check a spec, with a message that names the field and what is allowed there. */
function parse<T extends z.ZodType>(schema: T, spec: unknown, check: CheckName): z.output<T> {
  // The parser drops such a key without a word, and then something that was asked for is not compared.
  if (JSON.stringify(spec)?.includes('"__proto__":')) throw new InputError(`The ${check} spec has a field named "__proto__", which cannot be used as a name.`);
  const r = schema.safeParse(spec);
  if (r.success) return r.data;
  const flat = (issues: z.core.$ZodIssue[]): z.core.$ZodIssue[] => issues.flatMap((i) => (i.code === "invalid_union" && i.errors.length ? flat(i.errors[i.errors.length - 1] as z.core.$ZodIssue[]).map((e) => ({ ...e, path: [...i.path, ...e.path] })) : [i]));
  // "Expected object, received undefined" is no help to the person who left a field out.
  const why = (i: z.core.$ZodIssue): string => (i.code !== "invalid_type" ? i.message : /received undefined$/.test(i.message) ? "this is missing" : /received NaN$/.test(i.message) ? "this has to be a number" : i.message);
  const list = flat(r.error.issues).slice(0, 3).map((i) => `${i.path.join(".") || "spec"}: ${why(i)}`.slice(0, 300));
  const version = (spec as { version?: unknown } | null)?.version;
  if (version !== undefined && version !== 1) throw new InputError(`This ${check} spec has version ${JSON.stringify(version)?.slice(0, 40)}; this release reads version 1.`);
  // A guessed field name costs a second call, unless the answer says which names there are.
  const shape = (schema as { shape?: Record<string, unknown> }).shape;
  const known = shape && r.error.issues.some((i) => i.code === "unrecognized_keys" && !i.path.length) ? ` It takes: ${Object.keys(shape).join(", ")}.` : "";
  throw new InputError(`The ${check} spec is not valid. ${list.join("; ")}.${known}`);
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function runCheck(ctx: CheckContext, check: CheckName, spec: unknown): Promise<CheckOutcome> {
  const run = async (): Promise<CheckOutcome> => {
    if (!Object.hasOwn(FRONT, check)) return runSpec(ctx, check, spec);
    const { runFront } = await import("../front/run.js");
    const kind = check as FrontKind;
    return runFront(ctx, kind, parse<z.ZodType>(FRONT[kind], spec, check) as Record<string, unknown>);
  };
  // Help writes nothing.
  if (check === "help") return run();
  // Each operation of a check draws its own pictures: a comparison does not take away those of a look.
  const op = (spec as { op?: unknown } | null | undefined)?.op;
  const drawer = (name: string) => (typeof op === "string" ? `${name} ${op}` : name);
  // Runs into one folder share report and evidence files, so the second one waits. One turn for all
  // kinds: "--again" writes the report of another kind.
  const turn = await turnOf(ctx.outDir);
  const told = setTimeout(() => console.error("Another check is still writing to this report folder. Waiting for it to finish."), 3_000);
  return withHistoryLock(turn, async () => {
    clearTimeout(told);
    // A long check must not look abandoned to the one that waits.
    const beat = setInterval(() => void utimes(join(turn, ".history.lock"), new Date(), new Date()).catch(() => undefined), 10_000);
    try {
      // The saved looks of a part keep their pictures until the person has them forgotten.
      const keeps = check === "history" || check === "rewind";
      return await replacingPictures(ctx.outDir, drawer(check), run, (r) => (keeps || r.needs ? undefined : { check: drawer(r.check), evidence: r.evidence }));
    } finally {
      clearInterval(beat);
    }
  }, TURN_WAIT_MS).finally(() => clearTimeout(told));
}

const TURN_WAIT_MS = 600_000;

/** The folder whose lock is the turn for a report folder. Outside it: a run that only asks writes nothing into the project. */
export async function turnOf(outDir: string): Promise<string> {
  // The same folder can be written in two ways where capitals do not count.
  const path = /^(win32|darwin)$/.test(process.platform) ? resolve(outDir).toLowerCase() : resolve(outDir);
  const name = `design-inspector-turn-${process.getuid?.() ?? 0}-${createHash("sha256").update(path).digest("hex").slice(0, 16)}`;
  const dir = join(tmpdir(), name);
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const is = await lstat(dir);
    if (is.isDirectory() && (process.getuid === undefined || is.uid === process.getuid())) return dir;
  } catch {
    // no such folder can be made there
  }
  // On a shared computer someone else may have taken the name, and could keep every run waiting.
  return join(homedir(), ".cache", "design-inspector", name);
}

async function runSpec(ctx: CheckContext, check: CheckName, spec: unknown): Promise<CheckOutcome> {
  let verdict: Verdict;
  let checks: Check[] = [];
  let details: Record<string, unknown> = {};
  let evidence: string[] = [];
  let notes: string[] = [];
  let headline = "";
  let title = TITLES[check as keyof typeof TITLES];
  let lead: string[] = [];
  let films: Film[] = [];
  let tables: Table[] = [];
  let done = false;
  let full: Record<string, unknown> = {};
  let shown = SHOWN;
  switch (check) {
    case "lock": {
      const { propose, ...s } = parse(lockSchema.extend({ propose: z.boolean().default(false) }), spec, check);
      const r = await visualLock(ctx, s, propose);
      ({ verdict, checks, evidence, notes } = r);
      if (r.mode === "proposed") {
        headline = `Lock "${s.name}" is proposed, not in force. The owner approves it with: ${r.approveWith}`;
        details = { mode: r.mode, approveWith: r.approveWith, items: checks.map((c) => c.detail) };
        checks = [];
        done = true;
      } else {
        headline = verdict === "pass" ? (checks.length === 1 ? "The locked part is as approved." : `All ${checks.length} locked parts are as approved.`) : "A locked part changed or could not be checked.";
        details = { mode: r.mode, revision: r.revision };
      }
      break;
    }
    case "stress": {
      const s = parse(stressSchema, spec, check);
      const r = await stressTest(ctx, s);
      ({ verdict, evidence, notes } = r);
      checks = r.ranges.map((x) => ({ id: `${x.from}-${x.to}`, verdict: "fail" as const, detail: `From ${x.from} to ${x.to} px${x.exactFrom && x.exactTo ? "" : " (the range may be larger)"}: ${x.detail}` }));
      headline = r.ranges.length ? `The layout breaks in ${count(r.ranges.length, "width range")}, first at ${r.ranges[0].from} px.` : verdict === "pass" ? "Nothing breaks at any width in the range." : notes.includes(EMPTY_PAGE) ? EMPTY_PAGE : r.tested.length <= s.to - s.from ? "Nothing broke at the measured widths; others were not measured." : "Nothing broke, but not all of the page could be looked at.";
      details = { coverage: r.coverage, breakpoints: r.breakpoints, ...(r.ranges[0] ? { replay: { url: s.url, width: r.ranges[0].from, height: s.height, steps: s.steps } } : {}), ...(r.rewraps.length ? { rewraps: r.rewraps.slice(0, 5) } : {}) };
      break;
    }
    case "scenario": {
      const s = parse(scenarioSchema, spec, check);
      const r = await replayScenario(ctx, s);
      ({ verdict, evidence, notes } = r);
      checks = r.states;
      headline = r.firstFailure ? `The first wrong state is "${r.firstFailure.state}"${r.firstFailure.lastGood ? `; "${r.firstFailure.lastGood}" was still fine` : ""}.` : r.stopped ? r.stopped : r.verdict !== "pass" ? `${r.states.filter((x) => x.verdict !== "pass").length} of ${count(r.states.length, "state")} could not be judged.` : r.states.length === 1 ? "The state is fine." : `All ${r.states.length} states are fine.`;
      details = { ...(r.firstFailure ? { firstFailure: r.firstFailure } : {}), ...(r.stopped ? { stopped: r.stopped } : {}) };
      break;
    }
    case "instructions": {
      const r = await checkNotes(ctx, parse(notesSchema, spec, check));
      ({ verdict, checks, evidence, notes } = r);
      headline = verdict === "pass" ? "Every measurable instruction is met." : "Some instructions are not met or cannot be judged.";
      details = { forPeople: checks.filter((c) => c.verdict === "skipped").map((c) => c.detail) };
      break;
    }
    case "regions": {
      const r = await disassemble(ctx, parse(disassembleSchema, spec, check));
      ({ evidence, notes } = r);
      verdict = r.regions.length ? "pass" : "unknown";
      done = true;
      headline = `${count(r.regions.length, "region")}, ${count(r.groups.length, "group")} of repeated cells.`;
      const all = r.regions.map((x) => ({ id: x.id, box: [x.box.x, x.box.y, x.box.width, x.box.height], color: x.color, ...(x.parent ? { in: x.parent } : {}), ...(x.varied ? { varied: true } : {}), ...(x.uncertain ? { uncertain: x.uncertain } : {}) }));
      details = { size: r.size, background: r.background, hints: r.hints, regions: all.slice(0, 40) };
      if (all.length > 40) {
        full = { ...details, regions: all, groups: r.groups };
        notes = [...notes, `The reply lists 40 of ${all.length} regions; all are in the result file.`];
      }
      break;
    }
    case "style": {
      const s = parse(styleSchema, spec, check);
      const r = await visualStyle(ctx, s);
      ({ verdict, checks, evidence, notes } = r);
      done = r.mode === "proposed";
      headline = r.mode === "proposed" ? `${count(r.rules?.length ?? 0, "rule")} proposed, not in force. The owner approves them with: ${r.approveWith}` : verdict === "pass" ? "This screen follows the approved style." : "This screen leaves the approved style, or part of it has no approved example.";
      details = r.mode === "proposed" ? { mode: r.mode, approveWith: r.approveWith, rules: r.rules?.map((x) => `${x.key} ${x.trait}: ${x.value} ± ${x.tolerance} (${count(x.support, "screen")})`), unresolved: r.unresolved } : { mode: r.mode, revision: r.revision };
      break;
    }
    case "game": {
      const r = await inspectGame(ctx, parse(gameSchema, spec, check));
      ({ verdict, checks, evidence, notes } = r);
      headline = verdict === "pass" ? "Every compared part is where the reference has it." : verdict === "fail" ? "Some parts are off." : "Some parts could not be compared.";
      details = { unit: r.unit, ...(r.sizes.length ? { sizes: r.sizes } : {}) };
      break;
    }
    case "motion": {
      const r = await inspectMotion(ctx, parse(motionSchema, spec, check));
      ({ verdict, checks, evidence, notes } = r);
      const worst = [...r.curves].filter((c) => c.worst).sort((a, b) => Math.abs(b.worst!.value) - Math.abs(a.worst!.value))[0];
      // A difference of 0 next to "not known" would read as a match.
      headline = verdict === "pass" ? "Both clips move the same way." : verdict === "fail" && worst?.worst ? `The largest difference is ${Math.round(Math.abs(worst.worst.value) * 100) / 100} px at ${worst.worst.t} ms.` : (checks.find((c) => c.verdict === verdict)?.detail ?? "The movement could not be compared.");
      // The reply prints what differs or is not known. A curve that was compared all the way and is
      // the same is only named; the page and the file keep every one.
      const equal = r.curves.filter((c) => c.coverage === 1 && c.worst && round2(c.worst.value) === 0 && checks.every((k) => !k.id.startsWith(`${c.property}-`) || k.verdict === "pass"));
      details = { curves: r.curves.filter((c) => !equal.includes(c)), ...(equal.length ? { same: `Compared in both clips and equal: ${equal.map((c) => c.property).join(", ")}.` } : {}) };
      full = { curves: r.curves };
      break;
    }
    case "rewind": {
      ({ verdict, headline, checks, details, evidence, notes } = await rewind(ctx, parse(rewindSchema, spec, check)));
      done = !checks.length;
      break;
    }
    case "scene": {
      const op = sceneOp(spec);
      if (op) {
        const r = await runScene(ctx, op, (schema) => parse(schema, spec, check));
        ({ verdict, headline, checks, evidence, notes } = r);
        details = shortScene(r);
        full = { op, causes: r.causes, missing: r.missing, measured: r.data };
        title = SCENE_TITLES[op];
        lead = [...r.causes.map(sayCause), ...r.missing.map((m) => `Still needed: ${m}`)];
        films = r.films ?? [];
        shown = SHOWN_IN_SCENE;
        break;
      }
      const r = inspectScene(parse(sceneSchema, spec, check));
      ({ verdict, checks, notes } = r);
      headline = verdict === "pass" ? "The framing fits." : (r.worst ?? checks.find((c) => c.verdict !== "pass")?.detail ?? "The framing could not be compared.");
      break;
    }
    case "video": {
      const r = await runVideo(ctx, spec, (schema) => parse(schema, spec, check));
      ({ verdict, headline, checks, evidence, notes, details, title } = r);
      if (r.missing.length) details = { ...details, missing: r.missing };
      full = { op: r.op, causes: r.causes, missing: r.missing, measured: r.data };
      lead = [...r.causes.map(sayCause), ...r.missing.map((m) => `Still needed: ${m}`)];
      films = r.films ?? [];
      tables = videoTables(details, r.data);
      done = r.op !== "compare";
      shown = SHOWN_IN_SCENE;
      break;
    }
    default:
      throw new Error(`No check ${check}.`);
  }
  const order = { fail: 0, unknown: 1, skipped: 2, pass: 3 };
  const problems = checks.filter((c) => c.verdict === "fail" || c.verdict === "unknown").sort((a, b) => order[a.verdict] - order[b.verdict]);
  if (problems.length > shown) notes = [...notes, `${problems.length - shown} more are in the result file.`];
  const file = `check-${check}.json`;
  const page = `check-${check}.html`;
  const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v), (_, x: unknown) => (typeof x === "string" ? plainText(x) : x)) as T;
  const outcome: CheckOutcome = clean({
    check,
    verdict,
    ...(done && verdict === "pass" ? { done } : {}),
    headline,
    problems: problems.slice(0, shown).map(({ id, verdict: v, detail }) => ({ id, verdict: v, detail })),
    passed: checks.filter((c) => c.verdict === "pass").length,
    details,
    evidence: films.length ? evidence.slice(0, PICTURES_IN_SCENE) : evidence,
    notes,
    file,
    page,
  });
  await ensureOutDir(ctx.outDir);
  await replaceFile(join(ctx.outDir, file), JSON.stringify({ ...outcome, evidence, ...full, checks }, null, 2));
  await replaceFile(
    join(ctx.outDir, page),
    await resultPage(ctx.outDir, {
      title,
      verdict,
      headline,
      rows: checks.map((c) => ({ verdict: c.verdict, text: c.detail })),
      lead,
      evidence,
      films,
      tables,
      done,
      notes,
      details: Object.keys(full).length ? full : details,
    }),
  );
  return check === "scene" ? fitReply(outcome) : check === "video" ? fitVideo(outcome) : outcome;
}

const TITLES: Record<Exclude<CheckName, FrontKind>, string> = {
  lock: "Visual lock",
  stress: "Responsive stress test",
  scenario: "Interaction replay",
  instructions: "Visual instructions",
  regions: "Regions of an image",
  style: "Project style",
  game: "Game screen",
  motion: "Motion",
  scene: "Framing",
  video: "Video",
  rewind: "Visual Rewind",
};
