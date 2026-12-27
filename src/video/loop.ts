// Recreating something takes several tries. This keeps what each try measured and says whether the last one got
// closer. What was not measured is never counted as closer.
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Verdict } from "../checks/verdict.js";
import { ensureOutDir, replaceFile } from "../report.js";

export const LOOP_FILE = "video-loop.json";
export type Trend = "first-run" | "matched" | "improved" | "regressed" | "stalled" | "mixed" | "insufficient-evidence";

/** One measured thing: how far off, in units of what is allowed. 1 is just at the limit. Null: not known. */
export type Marks = Record<string, number | null>;
interface Try {
  sha: string;
  verdict: Verdict;
  marks: Marks;
  trend: Trend;
}
export interface LoopAnswer {
  trend: Trend;
  /** Number of this try. */
  run: number;
  better: string[];
  worse: string[];
  /** Known before, not known now. */
  lost: string[];
  stop?: string;
}
const KEEP_TRIES = 20;
const KEEP_KEYS = 30;

export const loopKey = (parts: unknown): string => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);

/** Entries that are only there when something is wrong: a cut too many, or another number of movements. */
const fault = (id: string) => /^extra-|-moves$|^effects$/.test(id);

/** What was compared, in words: "mover: duration, distance; picture". */
function namesOf(marks: Marks): string {
  const by = new Map<string, string[]>();
  for (const id of Object.keys(marks).filter((k) => marks[k] !== null)) {
    const at = id.lastIndexOf("-");
    const [of, what] = at > 0 && !/^\d+$/.test(id.slice(at + 1)) ? [id.slice(0, at), id.slice(at + 1)] : [id, ""];
    by.set(of, [...(by.get(of) ?? []), ...(what ? [what] : [])]);
  }
  const text = [...by].map(([of, list]) => (list.length ? `${of} ${list.join(", ")}` : of));
  return text.slice(0, 4).join("; ") + (text.length > 4 ? ` and ${text.length - 4} more` : "");
}

/** Under 1 all is well, so only what is above counts, and a change has to be more than a wobble. */
const over = (v: number) => Math.max(0, v - 1);
const moved = (a: number, b: number) => Math.abs(over(b) - over(a)) > Math.max(0.15, 0.1 * over(a));

export function judgeTry(before: readonly Try[], now: Omit<Try, "trend">): LoopAnswer {
  const run = before.length + 1;
  const last = before[before.length - 1];
  const known = Object.values(now.marks).filter((v) => v !== null).length;
  const base = { run, better: [] as string[], worse: [] as string[], lost: [] as string[] };
  if (now.verdict === "pass" && known) return { trend: "matched", ...base, stop: `Within the tolerance: ${namesOf(now.marks)}. Nothing else was compared.` };
  if (!known) return { trend: "insufficient-evidence", ...base, stop: "Nothing could be measured. Fix the recording first, not the animation." };
  if (!last) return { trend: "first-run", ...base };
  for (const [id, was] of Object.entries(last.marks)) {
    const is = now.marks[id];
    if (was === null) continue;
    if (is === undefined && fault(id) && now.marks.range !== null) base.better.push(id);
    else if (is === undefined || is === null) base.lost.push(id);
    else if (moved(was, is)) (over(is) < over(was) ? base.better : base.worse).push(id);
  }
  for (const [id, is] of Object.entries(now.marks)) if (last.marks[id] === undefined && fault(id) && is !== null) base.worse.push(id);
  const trend: Trend = base.lost.length && !base.worse.length ? "insufficient-evidence" : base.better.length && base.worse.length ? "mixed" : base.better.length ? "improved" : base.worse.length ? "regressed" : "stalled";
  const tail = [...before.slice(-2).map((t) => t.trend), trend];
  const same = last.sha === now.sha;
  const stop = same ? "This is the same recording as last time. Record the new version first." : tail.length === 3 && tail.every((t) => t === "stalled") ? "Three tries changed nothing. Try another cause, or ask the user." : tail.length === 3 && tail.every((t) => t === "regressed") ? "Three tries made it worse. Go back to the best one." : run >= KEEP_TRIES ? "That was the last try that is counted. Ask the user how to go on." : undefined;
  return { trend, ...base, ...(stop ? { stop } : {}) };
}

/** Notes this try in the report folder and compares it with the ones before. */
export async function trackLoop(outDir: string, key: string, now: Omit<Try, "trend">): Promise<LoopAnswer> {
  const file = join(outDir, LOOP_FILE);
  let all: Record<string, Try[]> = {};
  try {
    const is = await lstat(file);
    if (is.isFile() && is.size < 2_000_000) {
      const read = JSON.parse(await readFile(file, "utf8")) as { version?: number; loops?: Record<string, Try[]> };
      if (read.version === 1 && read.loops && typeof read.loops === "object") all = Object.fromEntries(Object.entries(read.loops).filter(([k, v]) => /^[0-9a-f]{24}$/.test(k) && Array.isArray(v) && v.every((t) => t && typeof t === "object" && t.marks && typeof t.marks === "object")));
    }
  } catch {
    // None yet, or damaged: then this is the first try.
  }
  const before = all[key] ?? [];
  const answer = judgeTry(before, now);
  delete all[key];
  all[key] = [...before, { ...now, trend: answer.trend }].slice(-KEEP_TRIES);
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_KEYS))) delete all[k];
  await ensureOutDir(outDir);
  await replaceFile(file, JSON.stringify({ version: 1, loops: all }));
  return answer;
}
