import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { groupFindings, problemSigs, shownProblems } from "./compact.js";
import { vacatedBox } from "./compare.js";
import { ensureOutDir, replaceFile } from "./report.js";
import type { CompareResult, Finding, Severity } from "./types.js";

/**
 * Iteration tracking for the correction loop. Each inspection is appended to
 * <outDir>/history.json. The status says whether the last change helped and
 * whether the agent should keep going.
 */

export type ProgressStatus =
  | "first-run"
  | "improved"
  | "regressed"
  | "stalled"
  | "target-reached"
  | "limit-reached";

export interface IterationRecord {
  iteration: number;
  at: string;
  matchRatio: number;
  counts: Record<Severity, number>;
  /**
   * Weighted problem score: 9 per high, 3 per medium, 1 per low problem (a group of findings that
   * say the same thing on several elements counts once). A higher score from low findings alone is
   * not a regression while the pixel match holds (see worse()).
   */
  score: number;
  keys: string[];
  /**
   * The part of `score` that comes from high and medium position problems (see onlyMovesGrew).
   * Missing in older histories, which are then compared by the whole score.
   */
  severeMoves?: number;
  /** How far elements with a position finding are from their place, [x, y] in px, without repeats. */
  offsets?: number[][];
  /** The same for the high and medium ones only. */
  severeOffsets?: number[][];
  /** Keys of the high and medium findings (see clearedOne). */
  severeKeys?: string[];
  /** Device pixel ratio of the capture, when not 1. Rounds captured at another ratio are never compared. */
  captureScale?: number;
  /**
   * How `counts` and `score` were computed. Missing in histories from before grouping (1): those
   * rounds counted every element, so they are never compared with newer rounds.
   */
  scoring?: number;
  /** Problem id to signature (see problemSigs), for follow-ups that send only what changed. */
  problems?: Record<string, string>;
  /** Signature of the warnings, so unchanged warnings are not repeated. */
  warnings?: string;
}

/**
 * Version of the problem counting in recordFor. Records of another version are not compared, so
 * a change in counting never reads as an improvement. 1: one per finding. 2: one per group key.
 * 3: one per problem as the MCP result shows it (estimated colours clustered).
 */
export const SCORING_VERSION = 3;

export interface Progress {
  iteration: number;
  maxIterations: number;
  status: ProgressStatus;
  shouldContinue: boolean;
  reason: string;
  resolved: string[];
  introduced: string[];
  previousMatchRatio?: number;
  matchRatio: number;
  /** True when an earlier history for a different reference or page was discarded. */
  restarted?: boolean;
  /** The last comparable round's problems (id to signature); undefined on a first or new baseline. */
  previousProblems?: Record<string, string>;
  /** The warnings are the same as in the last comparable round. */
  warningsUnchanged?: boolean;
}

export interface LoopOptions {
  /**
   * Stop after this many inspections. One that finds nothing big left ends the count and is the
   * first of the next one. Default: the limit saved with this history (a call that
   * leaves it out keeps the limit the loop started with), else 6. A later call can lower the
   * saved limit but not raise it; raising needs `reset`.
   */
  maxIterations?: number;
  /** Start a new history instead of appending. */
  reset?: boolean;
  /**
   * Identifies the task (reference image, page, viewport). A history saved under a
   * different signature is not comparable and is discarded.
   */
  signature?: string;
  /**
   * What is worked on: the reference and the page, without the settings of the comparison. When only
   * settings changed, the rounds start anew but the approved limit stays.
   */
  task?: string;
  /** Device pixel ratio the page was captured at. Default 1. */
  captureScale?: number;
}

const WEIGHT: Record<Severity, number> = { high: 9, medium: 3, low: 1 };
const RATIO_EPSILON = 0.002;
/** A pixel-match fall larger than this counts as a regression even when the score dropped. */
const RATIO_REGRESSION = 0.02;

/** How far a position finding's element is from its place. Empty, which equals no other, when it does not say. */
function offsetOf(f: Finding): number[] {
  const place = vacatedBox(f);
  return place && f.region ? [f.region.x - place.x, f.region.y - place.y] : [];
}

const offsetsOf = (findings: Finding[]) => [...new Map(findings.map(offsetOf).map((o) => [o.join(), o])).values()];

export function recordFor(result: CompareResult, iteration: number, at: string): IterationRecord {
  // Counted per problem, not per element: one shared rule wrong on 240 cards is one problem, and
  // finding it on more cards after an edit (the element search has a budget) is not a regression.
  // The same problems the MCP result shows (groupFindings), each counted at its worst severity.
  const counts: Record<Severity, number> = { high: 0, medium: 0, low: 0 };
  let severeMoves = 0;
  for (const { group } of groupFindings(result.findings)) {
    counts[group.severity]++;
    if (group.category === "position" && group.severity !== "low") severeMoves += WEIGHT[group.severity];
  }
  const moves = result.findings.filter((f) => f.category === "position");
  return {
    iteration,
    at,
    matchRatio: result.matchRatio,
    counts,
    score: counts.high * WEIGHT.high + counts.medium * WEIGHT.medium + counts.low * WEIGHT.low,
    keys: [...new Set(result.findings.map((f) => f.key))],
    severeMoves,
    offsets: offsetsOf(moves),
    severeOffsets: offsetsOf(moves.filter((f) => f.severity !== "low")),
    severeKeys: [...new Set(result.findings.filter((f) => f.severity !== "low").map((f) => f.key))],
    scoring: SCORING_VERSION,
    problems: problemSigs(result.findings),
    warnings: (result.warnings ?? []).join("\n"),
  };
}

/** Decide the loop status from the history, newest record last. Pure, for testing. */
export function evaluate(fullHistory: IterationRecord[], maxIterations: number): Progress {
  const cur = fullHistory[fullHistory.length - 1];
  // Only rounds scored and captured the same way are compared: an older version counted every
  // element, and its higher score would make an unchanged page look improved; a 1x capture against
  // a shrunk design shows scaling noise that a 2x capture does not.
  const sameScoring = (r: IterationRecord) => (r.scoring ?? 1) === (cur.scoring ?? 1);
  const comparable = (r: IterationRecord) => sameScoring(r) && (r.captureScale ?? 1) === (cur.captureScale ?? 1);
  const history = fullHistory.filter(comparable);
  // Only the round just before this one shows what the last change did.
  const last = fullHistory[fullHistory.length - 2] as IterationRecord | undefined;
  const prev = last && comparable(last) ? last : undefined;
  const resolved = prev ? prev.keys.filter((k) => !cur.keys.includes(k)) : [];
  const introduced = prev ? cur.keys.filter((k) => !prev.keys.includes(k)) : [];
  const lastShown = shownProblems(history.slice(0, -1).map((r) => r.problems));
  const base = {
    iteration: cur.iteration,
    maxIterations,
    resolved,
    introduced,
    previousMatchRatio: prev?.matchRatio,
    matchRatio: cur.matchRatio,
    ...(lastShown && cur.problems ? { previousProblems: lastShown } : {}),
    ...(prev && prev.warnings !== undefined && prev.warnings === cur.warnings ? { warningsUnchanged: true } : {}),
  };

  if (nothingBig(cur)) {
    return {
      ...base,
      status: "target-reached",
      shouldContinue: false,
      reason:
        cur.counts.low === 0
          ? "No findings remain."
          : "No high or medium findings remain. Review the low ones by eye before calling it done.",
    };
  }
  const bigPixelDrop = prev !== undefined && cur.matchRatio < prev.matchRatio - RATIO_REGRESSION;
  const regressed = prev !== undefined && worse(cur, prev);
  // Only low findings grew; with a clearly better pixel match that is progress.
  const lowGrew = prev !== undefined && !regressed && cur.score > prev.score;
  const split = lowGrew && cur.matchRatio > prev!.matchRatio + RATIO_EPSILON;
  // The last change may not have regressed against prev while the page is still worse than an
  // earlier inspection (a regression followed by a run without progress). Say where to go back to.
  const revertAdvice = (stopping: boolean): string => {
    if (prev && regressed) {
      return ` The last change made things worse (score ${prev.score} -> ${cur.score}, pixel match ${pct(prev.matchRatio)} -> ${pct(cur.matchRatio)}): ${stopping ? "revert it before reporting" : "revert it before the next fix"}.`;
    }
    if (last && !prev && sameScoring(last) && (last.captureScale ?? 1) > (cur.captureScale ?? 1)) {
      return ` The page is now too big to capture at ${last.captureScale}x: if the last change was not meant to make it bigger, revert it ${stopping ? "before reporting" : "before the next fix"}.`;
    }
    const earlier = history.slice(0, -1);
    // A clean inspection beats every other, and ended its count: its number may be used again since.
    const clean = earlier.filter(nothingBig).pop();
    const best = clean ?? bestOf(earlier);
    if (best && worse(cur, best)) {
      return (
        (clean ? " The page is worse than after the last clean inspection" : ` The page is worse than after inspection ${best.iteration}`) +
        ` (score ${best.score} -> ${cur.score}, ` +
        `pixel match ${pct(best.matchRatio)} -> ${pct(cur.matchRatio)}): revert the changes made since then ${stopping ? "before reporting" : "before the next fix"}.`
      );
    }
    return "";
  };

  if (cur.iteration >= maxIterations) {
    // The loop stops either way, but a change that made things worse must not be left in place.
    const revert = revertAdvice(true);
    return {
      ...base,
      status: "limit-reached",
      shouldContinue: false,
      reason: `Reached the limit of ${maxIterations} inspections. Report the remaining findings to the user instead of continuing. A new task starts with reset (CLI: --reset); ask the user first.${revert}`,
    };
  }
  if (!prev) {
    return {
      ...base,
      status: "first-run",
      shouldContinue: true,
      // Shown to people in the summary and report.html, so no agent instructions here: the
      // skill decides what to do next (review only, or fixes after the user's approval).
      reason: !last
        ? STOCK_REASONS["first-run"]
        : !sameScoring(last)
        ? "The saved inspections were scored by an older version of design-inspector, so this one is a new starting point: it is not compared with them, and nothing is counted as fixed or improved."
        : `The last inspection captured the page at ${last.captureScale ?? 1}x and this one at ${cur.captureScale ?? 1}x, so this one is a new starting point: the two are not compared, and nothing is counted as fixed or improved.${revertAdvice(false)}`,
    };
  }

  // Severity first: fewer low findings (often a merge of split findings) is not progress when a
  // high or medium finding was added. Symmetric with worse() and lowOnly().
  const improved = compareSeverity(cur, prev) < 0 || cur.matchRatio > prev.matchRatio + RATIO_EPSILON;
  if (split) {
    // The new findings may include a high or medium one when other severe findings went away
    // (for example three medium became one high), so say what really changed.
    const addedSevere = cur.counts.high > prev.counts.high || cur.counts.medium > prev.counts.medium;
    const added = severeScore(cur) > severeScore(prev)
      ? `Another big or medium problem is gone, but more position findings are big or medium now (high ${prev.counts.high} -> ${cur.counts.high}, medium ${prev.counts.medium} -> ${cur.counts.medium}): often elements that a remaining problem still pushes out of place. `
      : addedSevere
      ? `The count of high or medium findings changed (high ${prev.counts.high} -> ${cur.counts.high}, medium ${prev.counts.medium} -> ${cur.counts.medium}) but the weighted score of those did not get worse, and low findings went ${prev.counts.low} -> ${cur.counts.low}. `
      : `No new high or medium finding; only low findings were added (${prev.counts.low} -> ${cur.counts.low}), usually one finding split into smaller ones on child elements. `;
    return {
      ...base,
      status: "improved",
      shouldContinue: true,
      reason: `The pixel match rose from ${pct(prev.matchRatio)} to ${pct(cur.matchRatio)}. ${added}The last change helped. Continue with the next finding.`,
    };
  }
  if (regressed) {
    return {
      ...base,
      status: "regressed",
      shouldContinue: true,
      reason:
        bigPixelDrop && cur.score < prev.score
          ? `Fewer weighted findings, but the pixel match fell from ${pct(prev.matchRatio)} to ${pct(cur.matchRatio)}. ` +
            "The change probably broke the surrounding layout: check `introduced` and the diff image, and revert it if so."
          : STOCK_REASONS.regressed,
    };
  }
  if (improved) {
    return { ...base, status: "improved", shouldContinue: true, reason: STOCK_REASONS.improved };
  }

  // Not better: stop after two non-improving runs in a row. A round with nothing big left is where a
  // new loop starts (see nextRound): the step from it to the first findings was no attempt to fix them.
  const before = history.length > 2 ? history[history.length - 3] : undefined;
  const stalledTwice =
    before !== undefined && !nothingBig(before) && !(compareSeverity(prev, before) < 0 || prev.matchRatio > before.matchRatio + RATIO_EPSILON);
  const revert = revertAdvice(stalledTwice);
  const lows = lowGrew
    ? ` Only low findings were added (${prev.counts.low} -> ${cur.counts.low}) and the pixel match did not move, so this is not a regression.`
    : "";
  return {
    ...base,
    status: "stalled",
    shouldContinue: !stalledTwice,
    reason: stalledTwice
      ? `No progress in two inspections. Stop and tell the user which findings could not be fixed reliably.${lows}${revert}`
      : `No measurable progress. Try a different fix once; if that also fails, stop.${lows}${revert}`,
  };
}

const pct = (r: number) => `${(r * 100).toFixed(1)}%`;

/**
 * The plain reason of a status, which says nothing the status and the skill's table do not. The
 * agent's compact result leaves these out; summaries and report.html still show them.
 */
export const STOCK_REASONS = {
  "first-run": "This is the starting point. Later checks are compared with it.",
  improved: "The last change helped. Continue with the next finding.",
  regressed: "The last change made things worse. Revert it or fix the newly introduced findings before anything else.",
} as const;

/**
 * No high or medium finding was added (only low findings may have grown). A finding that
 * splits into several smaller child findings when an element moves toward the target
 * looks like this, so it must not read as a regression.
 */
function lowOnly(cur: IterationRecord, ref: IterationRecord): boolean {
  return cur.counts.high <= ref.counts.high && cur.counts.medium <= ref.counts.medium;
}

/**
 * A severe problem that is not a position went away, another one is left, the pixel match rose, and
 * only severe position findings grew, each as far off as some element already was before the change.
 * Fixing one of two mistakes looks like this: what the other one pushes away is now off by that push
 * alone. Undoing the change would undo a correct fix. An element that is off by a new distance was
 * moved by the change itself, so that stays a regression.
 */
function onlyMovesGrew(cur: IterationRecord, ref: IterationRecord): boolean {
  if (cur.severeMoves === undefined || ref.severeMoves === undefined || !cur.severeOffsets || !ref.offsets) return false;
  const left = severeScore(cur) - cur.severeMoves;
  const before = ref.offsets;
  const wasOff = ([x, y]: number[]) => before.some((o) => Math.abs(o[0] - x) <= 1 && Math.abs(o[1] - y) <= 1);
  return (
    cur.matchRatio > ref.matchRatio + RATIO_EPSILON &&
    left > 0 &&
    left < severeScore(ref) - ref.severeMoves &&
    cur.severeOffsets.every(wasOff)
  );
}

/**
 * A high or medium problem went away, the pixel match rose, nothing counts for more in all, and what
 * is high or medium now is on elements that already had a finding. A mistake that was only seen
 * through another one gets its own name once the other is fixed, and that name can weigh more.
 */
function clearedOne(cur: IterationRecord, ref: IterationRecord): boolean {
  if (!cur.severeKeys || !ref.severeKeys) return false;
  const now = new Set(cur.keys);
  const elementOf = (key: string) => key.split("|")[1];
  const known = new Set(ref.keys.map(elementOf));
  return (
    cur.matchRatio > ref.matchRatio + RATIO_EPSILON &&
    cur.score <= ref.score &&
    ref.severeKeys.some((k) => !now.has(k)) &&
    cur.severeKeys.every((k) => known.has(elementOf(k)))
  );
}

/** No high or medium problem is left: the loop's target. */
function nothingBig(r: IterationRecord): boolean {
  return r.counts.high === 0 && r.counts.medium === 0;
}

/**
 * cur is worse than ref: worse by compareSeverity, or a lower pixel match without being better
 * by compareSeverity, or a big pixel drop. Low findings alone never make a regression while the pixel match holds:
 * the loop's target ignores them, and their number grows when one finding splits.
 */
function worse(cur: IterationRecord, ref: IterationRecord): boolean {
  // A big fall in the pixel match is a regression even when the weighted score dropped:
  // a change that breaks the surrounding layout can turn many findings into a few large ones.
  if (cur.matchRatio < ref.matchRatio - RATIO_REGRESSION) return true;
  if (lowOnly(cur, ref) && cur.matchRatio >= ref.matchRatio - RATIO_EPSILON) return false;
  if (onlyMovesGrew(cur, ref) || clearedOne(cur, ref)) return false;
  const c = compareSeverity(cur, ref);
  return (c > 0 || cur.matchRatio < ref.matchRatio - RATIO_EPSILON) && !(c < 0);
}

/** Weighted score of the high and medium findings only. */
function severeScore(r: IterationRecord): number {
  return r.counts.high * WEIGHT.high + r.counts.medium * WEIGHT.medium;
}

/**
 * Negative when a is better than b, positive when worse, 0 when equal. The high/medium score
 * decides; low findings break the tie only when the high and medium counts are the same. So a
 * drop in low findings (findings merging back) never outweighs an added high or medium one,
 * just as a rise in low findings (a split) never counts as a regression.
 */
function compareSeverity(a: IterationRecord, b: IterationRecord): number {
  const d = severeScore(a) - severeScore(b);
  if (d !== 0) return d;
  if (a.counts.high === b.counts.high && a.counts.medium === b.counts.medium) return a.counts.low - b.counts.low;
  return 0;
}

/** The best record: by compareSeverity, ties broken by the higher pixel match. */
function bestOf(records: IterationRecord[]): IterationRecord | undefined {
  let best: IterationRecord | undefined;
  for (const r of records) {
    if (!best) {
      best = r;
      continue;
    }
    const c = compareSeverity(r, best);
    if (c < 0 || (c === 0 && r.matchRatio > best.matchRatio)) best = r;
  }
  return best;
}

/** Read, evaluate and save in one step (tests and simple callers). runInspection uses prepareHistory. */
export async function updateHistory(outDir: string, result: CompareResult, options: LoopOptions = {}): Promise<Progress> {
  return withHistoryLock(outDir, async () => {
    const prepared = await prepareHistory(outDir, result, options);
    await prepared.commit();
    return prepared.progress;
  });
}

/** True unless the process is known to be gone (another user's process counts as alive). */
function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** Grace period before checking for an abandoned claim. */
const CLAIM_STALE_MS = 10_000;

// Publish a nonempty directory atomically. A stale observer can unlink only
// the marker it inspected. rmdir cannot remove a replacement with a new marker.
async function releaseClaim(path: string, marker: string): Promise<void> {
  await unlink(join(path, marker)).catch(() => undefined);
  await rmdir(path).catch(() => undefined);
}

async function recoverClaim(path: string): Promise<void> {
  const info = await lstat(path).catch(() => undefined);
  if (!info || info.isSymbolicLink()) return;
  if (info.isFile()) {
    // Legacy claims were files. unlink cannot remove a new directory.
    if (Date.now() - info.mtimeMs > CLAIM_STALE_MS) await unlink(path).catch(() => undefined);
    return;
  }
  if (!info.isDirectory()) return;
  const names = await readdir(path).catch(() => undefined);
  if (!names) return;
  if (!names.length) {
    await rmdir(path).catch(() => undefined);
    return;
  }
  const marker = names[0];
  if (names.length !== 1 || !/^\d+-[a-f0-9]{24}$/.test(marker)) return;
  const m = await lstat(join(path, marker)).catch(() => undefined);
  if (m?.isFile() && Date.now() - m.mtimeMs > CLAIM_STALE_MS && !alive(Number(marker.split("-")[0])))
    await releaseClaim(path, marker);
}

/**
 * Remove the lock that holds `token`, and only that one. The lock file is never moved away and put
 * back, so there is no moment in which a lock that is in use is missing from its place (a moment in
 * which another process could create a second one).
 *
 * The right to remove the lock with a given token is a directory, named after that token and
 * created exclusively: one process at a time holds it, whether it is the owner releasing its lock or
 * a waiter taking over a stale one. While the claim is held and the lock still holds the token,
 * nothing else can remove the lock, and nothing can replace it (a lock is only ever created where
 * none exists), so the check and the removal cannot be separated by someone else's lock.
 *
 * Returns true when this call removed the lock. Exported for the tests.
 */
export async function removeLockHolding(lock: string, token: string): Promise<boolean> {
  const claim = `${lock}.${createHash("sha256").update(token).digest("hex").slice(0, 16)}.claim`;
  // Windows can rename a directory over a regular legacy claim file.
  // Honour existing claims before competing for the directory name.
  if (await lstat(claim).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
    return undefined;
  })) {
    await recoverClaim(claim);
    return false;
  }
  const marker = `${process.pid}-${randomBytes(12).toString("hex")}`;
  const staged = `${claim}.${marker}`;
  await mkdir(staged);
  try {
    await writeFile(join(staged, marker), "", { flag: "wx" });
    await rename(staged, claim);
  } catch (err) {
    await releaseClaim(staged, marker);
    if (!["EEXIST","ENOTEMPTY","ENOTDIR","EPERM","EACCES","EISDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
    await recoverClaim(claim);
    return false;
  }
  try {
    if ((await readFile(lock, "utf8").catch(() => undefined)) !== token) return false;
    await rm(lock, { force: true });
    return true;
  } catch {
    return false; // could not be removed now (held open on Windows): the caller tries again
  } finally {
    await releaseClaim(claim, marker);
  }
}

/**
 * Leftovers of a process that died inside removeLockHolding: a staging directory it never renamed,
 * or a claim on a token that no one will ask about again (lock tokens are random). recoverClaim
 * would clear them, but only if someone tried that token again, which never happens. The holder of
 * the folder lock clears them, with the same rule as recoverClaim: a marker of a process that is
 * gone, older than CLAIM_STALE_MS. An empty directory is cleared only when it is that old as well,
 * since a staging directory is empty for a moment after it is made.
 */
async function sweepClaims(outDir: string): Promise<void> {
  const names = await readdir(outDir).catch(() => [] as string[]);
  for (const name of names) {
    if (!/^\.history\.lock\.[0-9a-f]{16}\.claim(\.\d+-[a-f0-9]{24})?$/.test(name)) continue;
    const path = join(outDir, name);
    const info = await lstat(path).catch(() => undefined);
    if (!info || info.isSymbolicLink() || Date.now() - info.mtimeMs <= CLAIM_STALE_MS) continue;
    await recoverClaim(path);
  }
}

/** How long a lock may be held before it is taken over as stale (a crashed process). */
const LOCK_STALE_MS = 120_000;
const LOCK_WAIT_MS = 60_000;

/**
 * Run `fn` while holding outDir/.history.lock, so two inspections (two CLI runs, or the CLI and the
 * MCP server) never interleave their history read, report write and history save. The lock holds
 * the owner's pid and a random token: a lock whose process is gone (killed with Ctrl+C) or that is
 * older than LOCK_STALE_MS is taken over at once, and an owner removes only its own lock.
 * `waitMs` is shorter in tests.
 */
export async function withHistoryLock<T>(outDir: string, fn: () => Promise<T>, waitMs = LOCK_WAIT_MS): Promise<T> {
  await ensureOutDir(outDir);
  const lock = join(outDir, ".history.lock");
  const token = `${process.pid} ${randomBytes(6).toString("hex")}`;
  const deadline = Date.now() + waitMs;
  let refused = 0;
  for (;;) {
    try {
      await writeFile(lock, token, { flag: "wx" });
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      // Windows says this for a moment about a file that another run is just removing. A folder that
      // really cannot be written to says it every time.
      if (process.platform === "win32" && ["EPERM", "EACCES", "EBUSY"].includes(code) && refused++ < 100 && Date.now() <= deadline) {
        await new Promise((r) => setTimeout(r, 20));
        continue;
      }
      if (code !== "EEXIST") throw err;
      refused = 0;
      let unreadable = "";
      const seen = await readFile(lock, "utf8").catch((e: NodeJS.ErrnoException) => {
        unreadable = e.code ?? e.message;
        return undefined;
      });
      if (seen === undefined) {
        // ENOENT: released meanwhile, try again. Anything else: the lock is there but cannot be read
        // (another user's file, a folder, a file held open). That may pass, so wait, but not forever.
        if (Date.now() > deadline)
          throw new Error(`The lock ${lock} could not be read (${unreadable}). If no inspection is running, delete it, then run this one again.`);
        await new Promise((r) => setTimeout(r, unreadable === "ENOENT" ? 5 : 100));
        continue;
      }
      const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > LOCK_STALE_MS || !alive(Number(seen.split(" ")[0]))) {
        // Not removed (another waiter is at it, or the lock changed): wait a moment, then look again.
        if (!(await removeLockHolding(lock, seen))) await new Promise((r) => setTimeout(r, 20));
        // A claim whose process id now belongs to another process (or user) is never judged
        // abandoned, so this stale lock cannot be taken over safely: say what to delete.
        if (Date.now() > deadline)
          throw new Error(
            `A lock left by an inspection that stopped could not be removed from ${outDir}. If no inspection is running, delete .history.lock and any .history.lock.*.claim folder there, then run this one again.`,
          );
        continue;
      }
      if (Date.now() > deadline) throw new Error(`Another inspection is still writing to ${outDir}. Wait for it to finish, then run this one again.`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  try {
    await sweepClaims(outDir);
    return await fn();
  } finally {
    // A waiter that judged this lock stale (held longer than LOCK_STALE_MS) may be removing it at
    // this moment: then it is left to that waiter. Otherwise it is removed here, a few tries in case
    // the file is briefly held open.
    for (let i = 0; i < 5; i++) {
      if ((await readFile(lock, "utf8").catch(() => undefined)) !== token) break;
      if (await removeLockHolding(lock, token)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

/**
 * The number of the next round. A round with nothing big left ended its loop and is the starting
 * point (round 1) of the next one, so checking a finished page again and again does not use up the
 * rounds of the next fix. An unfinished loop counts on, past its limit too.
 */
function nextRound(history: IterationRecord[]): number {
  const last = history[history.length - 1];
  if (!last) return 1;
  return nothingBig(last) ? 2 : last.iteration + 1;
}

/**
 * The progress of this inspection and a commit that saves it. The history advances only when
 * commit runs, which runInspection does after the report was written: a failed report leaves the
 * history as it was, so the retry is the same round.
 */
export async function prepareHistory(
  outDir: string,
  result: CompareResult,
  options: LoopOptions = {},
): Promise<{ progress: Progress; commit: () => Promise<void> }> {
  const file = join(outDir, "history.json");
  let history: IterationRecord[] = [];
  let restarted = false;
  let savedMax: number | undefined;
  if (!options.reset) {
    try {
      const parsed = JSON.parse(await readFile(file, "utf8")) as {
        signature?: string;
        task?: string;
        maxIterations?: number;
        iterations?: IterationRecord[];
      };
      if (Array.isArray(parsed.iterations)) {
        const other = options.signature !== undefined && parsed.signature !== options.signature;
        if (other) restarted = parsed.iterations.length > 0;
        else history = parsed.iterations;
        // Another threshold or mask is no new task, so it does not lift the limit either.
        const same = !other || (options.task !== undefined && parsed.task === options.task);
        if (same && Number.isInteger(parsed.maxIterations) && (parsed.maxIterations as number) >= 1) savedMax = parsed.maxIterations;
      }
    } catch (err) {
      // No history yet: start one. Any other failure (a cut or hand-edited file, a file another
      // program holds) must not silently drop the rounds and the approved limit.
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error(
          `${file} could not be read (${err instanceof SyntaxError ? "it is not valid JSON" : (err as Error).message.split("\n")[0]}). ` +
            "Close any program that has it open and try again, or start a new loop with reset (the earlier rounds are then dropped).",
        );
      }
    }
  }
  const record = recordFor(result, nextRound(history), new Date().toISOString());
  if (options.captureScale !== undefined && options.captureScale !== 1) record.captureScale = options.captureScale;
  history.push(record);
  // The limit the loop started with is the one the user approved: a later call may lower it, but
  // raising it needs a new history (reset), so the agent cannot extend an approved loop by itself.
  const asked = options.maxIterations;
  const raised = savedMax !== undefined && asked !== undefined && asked > savedMax;
  const maxIterations: number = raised ? (savedMax as number) : (asked ?? savedMax ?? 6);
  const commit = async () => {
    await ensureOutDir(outDir);
    await replaceFile(file, JSON.stringify({ signature: options.signature, task: options.task, maxIterations, iterations: history }, null, 2));
  };
  const progress = evaluate(history, maxIterations);
  if (raised) {
    progress.reason = `${progress.reason} The loop limit stays ${savedMax}: it can only be raised with reset (ask the user first).`;
  }
  if (restarted) {
    progress.restarted = true;
    progress.reason = `Different reference, page, viewport or comparison settings (masks, threshold) than the saved history, so it was restarted. ${progress.reason}`;
  }
  return { progress, commit };
}
