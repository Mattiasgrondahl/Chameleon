// Runs one of the simple commands. The terminal and the MCP tool both come here through runCheck, so
// they get the same answer, the same limits and the same permission checks.
import { join } from "node:path";
import { InputError, PageLeftError } from "../capture.js";
import type { CheckContext } from "../checks/page.js";
import { StepError } from "../checks/page.js";
import { resultPage } from "../checks/result-page.js";
import type { CheckOutcome } from "../checks/run.js";
import { PermissionNeeded } from "../lab/experiment.js";
import { ensureOutDir, replaceFile } from "../report.js";
import { CAPABILITIES, exampleHere } from "./capabilities.js";
import { ask, type FrontResult } from "./result.js";
import { route } from "./route.js";
import { findRun, forReading, isCut, laterCheck, REPEATS, saveRun, sinceThen } from "./runs.js";
import { asStarted, commandFor, FRONT, type FrontKind, type SpecOf } from "./specs.js";

/** What an answer that repeats an earlier check says first, and about that check. */
interface Before { headline: string; note: string }

const TITLES: Record<FrontKind, string> = {
  auto: "Design Inspector", help: "What can be checked", demo: "Demo", chaos: "Stress test", why: "Why", preview: "Preview of a change", history: "History", speed: "Timing", library: "Approved parts",
};

/** Loaded one by one: help and the menu open no browser, and should not wait for the code that does. */
const RUN: { [K in FrontKind]: (ctx: CheckContext, s: SpecOf<K>) => Promise<FrontResult> } = {
  auto: async (ctx, s) => (await import("./auto.js")).auto(ctx, s),
  help: async (_, s) => help(s.ask),
  demo: async (ctx, s) => (await import("./demo.js")).demo(ctx, s),
  chaos: async (ctx, s) => (await import("../lab/chaos.js")).chaos(ctx, s),
  why: async (ctx, s) => (await import("../lab/why.js")).why(ctx, s),
  preview: async (ctx, s) => (await import("../lab/preview.js")).preview(ctx, s),
  history: async (ctx, s) => (await import("./history.js")).history(ctx, s),
  speed: async (ctx, s) => (await import("../lab/speed.js")).speed(ctx, s),
  library: async (ctx, s) => (await import("./library.js")).library(ctx, s),
};

export async function runFront(ctx: CheckContext, kind: FrontKind, spec: Record<string, unknown>, before?: Before): Promise<CheckOutcome> {
  if (kind === "auto" && spec.again) {
    // An answer about the earlier check would look like one about what was named now.
    const odd = Object.keys(spec).find((k) => k !== "again" && k !== "version" && spec[k] !== undefined);
    const typed = odd === "url" ? "the page" : `--${odd === "colorScheme" ? "color-scheme" : odd}`;
    if (odd) throw new InputError(`--again runs an earlier check just as it was, so ${typed} would do nothing. Leave one of the two away.`);
    const { run, changed } = await findRun(ctx, spec.again === true ? undefined : String(spec.again), (r) => REPEATS.includes(r.check));
    if (run.notAgain) throw new InputError(`${run.id} cannot be run again from its record: ${run.notAgain}. Name the page again.`);
    if (!REPEATS.includes(run.check)) throw new InputError(`${run.id} is a result of "${run.check}", which is not a check that can be run again. Name the id of a ${REPEATS.map((k) => (k === "auto" ? "check" : k === "chaos" ? "stress" : k)).join(", ")} result, or use --again alone.`);
    const old = FRONT[run.check as FrontKind].safeParse(run.spec);
    if (!old.success || (old.data as { again?: unknown }).again) throw new InputError(`${run.id} cannot be run again: its record is not complete.`);
    const later = spec.again === true ? await laterCheck(ctx, run) : undefined;
    return runFront(ctx, run.check as FrontKind, old.data, {
      headline: later ? `The last thing you ran was "${later}", which cannot be repeated from here. This is the check before it: ` : "",
      note: `${await sinceThen(ctx, run, changed)} Before (${run.id}): ${short(run.headline, 220)}`.trim(),
    });
  }
  let r: FrontResult;
  try {
    r = await (RUN[kind] as (c: CheckContext, s: Record<string, unknown>) => Promise<FrontResult>)(ctx, spec);
  } catch (err) {
    if (err instanceof PermissionNeeded) r = ask("permission", err.message);
    else if (err instanceof StepError || err instanceof PageLeftError) r = { verdict: "unknown", headline: `The page could not be brought into the state that was asked for: ${err.message}.`, checks: [] };
    else if (err instanceof Error && /^No browser is available/.test(err.message)) r = ask("browser", "A page cannot be opened: no browser was found. Run design-inspector doctor to see what is missing. Comparing two still images works without one.");
    else throw err;
  }
  return finish(ctx, kind, spec, r, before);
}

/** Longest reply, characters of JSON: about 600 tokens. */
const REPLY = 2_050;
const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

async function finish(ctx: CheckContext, kind: FrontKind, spec: Record<string, unknown>, found: FrontResult, before?: Before): Promise<CheckOutcome> {
  // From here on everything can be shown and kept. An address that was cut opens another page, so it is asked for.
  const safe = <T>(v: T): T => forReading(ctx, v, [spec.url, spec.against, found.part?.part.url]);
  const r: FrontResult = { ...safe({ ...found, part: undefined }), part: found.part };
  const next = r.next?.map((n, i) => ({ ...n, spec: isCut(ctx, found.next![i].spec) ? { ...n.spec, ...(n.spec.url ? { url: "<page>" } : {}), ...(n.spec.against ? { against: "<page before the change>" } : {}) } : n.spec })) ?? [];
  const order = { fail: 0, unknown: 1, skipped: 2, pass: 3 };
  const problems = r.checks.filter((c) => c.verdict === "fail" || c.verdict === "unknown").sort((a, b) => order[a.verdict] - order[b.verdict]).map(({ id, verdict, detail }) => ({ id, verdict, detail }));
  const skipped = [...(r.skipped ?? []), ...r.checks.filter((c) => c.verdict === "skipped").map((c) => c.detail)].map((s) => s.replace(/\.$/, ""));
  // A question or a list of tools is no result: nothing is written for it.
  const kept = !r.needs && kind !== "help";
  if (kept) await ensureOutDir(ctx.outDir);
  const run = !kept || kind === "library" ? undefined : await saveRun(ctx, { check: kind, spec, part: r.part, verdict: r.verdict, headline: r.headline, problems, where: r.where });
  // The step that explains this result names it: another check may be the last one by then.
  const steps = next.map((n) => (run && n.check === "why" && n.spec.run === undefined && (n.spec.finding !== undefined || !Object.keys(n.spec).length) ? { ...n, spec: { ...n.spec, run } } : n));
  const full: CheckOutcome = {
    check: kind, verdict: r.verdict, headline: `${before?.headline ?? ""}${r.headline}`, problems, passed: r.checks.filter((c) => c.verdict === "pass").length,
    details: r.details ?? {}, evidence: r.evidence ?? [], notes: [...(before ? [before.note] : []), ...(r.notes ?? [])], file: `check-${kind}.json`, page: `check-${kind}.html`,
    ...(run ? { run } : {}), ...(r.tested ? { tested: r.tested } : {}), ...(skipped.length ? { skipped } : {}), ...(steps.length ? { next: steps } : {}), ...(r.needs ? { needs: r.needs } : {}),
  };
  if (!kept) return fit(full);
  await replaceFile(join(ctx.outDir, full.file), JSON.stringify({ ...full, ...r.full, checks: r.checks }, null, 2));
  await replaceFile(join(ctx.outDir, full.page), await resultPage(ctx.outDir, {
    title: TITLES[kind], verdict: r.verdict, headline: full.headline, lead: [...(r.tested ? [`Looked at: ${r.tested}.`] : []), ...(r.lead ?? [])], list: r.list, untagged: r.verdict === "skipped", rows: r.checks.map((c) => ({ verdict: c.verdict, text: c.detail })),
    evidence: full.evidence, films: r.films, notes: full.notes, skipped, next: steps.map((n) => { const command = commandFor(n.check, n.spec); return { label: n.label, command: command && asStarted(command) }; }), details: r.full ?? r.details ?? {},
  }));
  return fit(full);
}

/** The reply, short enough to be read each time. What is left out is counted, and is in the result file. */
function fit(o: CheckOutcome): CheckOutcome {
  const out: CheckOutcome = structuredClone(o);
  const size = () => JSON.stringify(out).length;
  const more = (n: number) => { if (out.problems.length > n) out.problems.splice(n); };
  out.headline = short(out.headline, 400);
  more(8);
  const steps: (() => unknown)[] = [
    () => out.evidence.splice(4),
    () => out.notes.splice(2),
    () => more(5),
    () => out.skipped && out.skipped.length > 4 && out.skipped.splice(3, Infinity, `and ${o.skipped!.length - 3} more`),
    () => (out.problems = out.problems.map((p) => ({ ...p, detail: short(p.detail, 160) }))),
    () => more(3),
    () => (out.notes = out.notes.map((n) => short(n, 140))),
    () => (out.skipped = out.skipped?.map((n) => short(n, 110))),
    () => out.next?.splice(2),
    () => (out.details = { ...(Array.isArray(o.details.show) ? { show: (o.details.show as string[]).slice(0, 4).map((l) => short(l, 220)) } : {}), inFile: o.file }),
    () => (out.details = { inFile: o.file }),
    () => out.evidence.splice(1),
  ];
  for (const step of steps) {
    if (size() <= REPLY) break;
    step();
  }
  if (out.problems.length < o.problems.length) out.notes.push(o.problems.length - out.problems.length === 1 ? `1 more finding is in ${o.file}.` : `${o.problems.length - out.problems.length} more findings are in ${o.file}.`);
  return out;
}

/** What can be checked: all of it, or the closest thing to a request. */
function help(text?: string): FrontResult {
  if (text) {
    const r = route(text);
    return { verdict: "skipped", headline: r.capability ? `${r.capability.name}. ${r.say}` : r.say, checks: [], details: r.capability ? { id: r.capability.id, needs: r.capability.needs, limit: r.capability.limit, example: exampleHere(r.capability.example), ...(r.capability.read ? { read: r.capability.read } : {}) } : {}, next: r.next };
  }
  return { verdict: "skipped", headline: "Name a page, a screenshot or two images, or say in your own words what looks wrong.", checks: [], details: { can: CAPABILITIES.map((c) => `${c.id}: ${c.say}`) }, next: [] };
}
