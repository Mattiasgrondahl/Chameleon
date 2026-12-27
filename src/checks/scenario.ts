// The interaction inspector: replay a few steps on a local page and find the first state that is wrong.
import { z } from "zod";
import { InputError, PageLeftError } from "../capture.js";
import { compareImages, loadImage, type RawImage } from "../compare.js";
import { groupFindings, plainProblemsOf } from "../compact.js";
import { loadInput, shrink } from "../inspect.js";
import { saveEvidence, sideBySide } from "./evidence.js";
import { blindSpots, layoutProblems, onPage, rectSchema, StepError, stepSchema, takeStep, TRUNCATED, viewportSchema, type CheckContext, type Step } from "./page.js";
import { summarizeChecks, type Check, type Verdict } from "./verdict.js";

const captureStep = z
  .object({
    op: z.literal("capture"),
    state: z.string().regex(/^[\w-]{1,60}$/, "a state name has letters, digits, - and _"),
    /** Design image of this state. Without one, only the layout is checked. */
    reference: z.string().min(1).optional(),
    masks: z.array(rectSchema).max(50).optional(),
    /** Pixels of the design image per CSS pixel: 2 for a 2x export. */
    scale: z.number().min(1).max(8).default(1),
  })
  .strict();

export const scenarioSchema = z
  .object({
    version: z.literal(1),
    scenario: z.string().min(1).max(80),
    url: z.string().min(1),
    viewport: viewportSchema,
    steps: z.array(z.union([captureStep, stepSchema])).min(1).max(60),
    /** Longest time for the whole replay. */
    timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  })
  .strict()
  .refine((s) => s.steps.some((x) => x.op === "capture"), "a scenario needs at least one capture step")
  .refine((s) => {
    const names = s.steps.flatMap((x) => (x.op === "capture" ? [x.state] : []));
    return new Set(names).size === names.length;
  }, "every capture needs a state name of its own");
export type ScenarioSpec = z.infer<typeof scenarioSchema>;
type CaptureStep = z.infer<typeof captureStep>;

export interface StateResult extends Check {
  state: string;
  /** What is wrong, in plain words. */
  problems: string[];
}

export interface ScenarioResult {
  verdict: Verdict;
  states: StateResult[];
  firstFailure?: { state: string; lastGood?: string; steps: Step[]; verified: boolean };
  /** The step that could not be taken, when the replay stopped. */
  stopped?: string;
  evidence: string[];
  notes: string[];
}

interface Seen {
  result: StateResult;
  image: RawImage;
  reference?: RawImage;
}

export async function replayScenario(ctx: CheckContext, spec: ScenarioSpec): Promise<ScenarioResult> {
  const references = new Map<CaptureStep, RawImage>();
  // One page is opened for all states, at one pixel ratio.
  const scales = new Set(spec.steps.flatMap((s) => (s.op === "capture" && s.reference ? [s.scale] : [])));
  if (scales.size > 1) throw new InputError("The design images of one scenario need the same scale. Export them all at one size, or make one scenario per scale.");
  const [scale = 1] = scales;
  // Every design image is read before the browser starts, so a wrong path fails at once.
  for (const s of spec.steps) if (s.op === "capture" && s.reference) references.set(s, await loadInput("Reference image", ctx.readPath(s.reference), s.scale));

  const replay = async (steps: ScenarioSpec["steps"]): Promise<{ seen: Seen[]; stopped?: string; warnings: string[] }> => {
    const seen: Seen[] = [];
    let stopped: string | undefined;
    const started = Date.now();
    // The page is captured at the design's pixel ratio and shrunk like it: see shrink().
    const open = { url: spec.url, ...spec.viewport, ...(scale > 1 ? { deviceScaleFactor: scale } : {}) };
    const warnings = await onPage(ctx, open, spec.timeoutMs + 20_000, true, async (session) => {
      for (const [i, step] of steps.entries()) {
        if (Date.now() - started > spec.timeoutMs) {
          stopped = `Stopped before step ${i + 1}: the scenario took longer than ${spec.timeoutMs} ms.`;
          return;
        }
        let shot: Awaited<ReturnType<typeof session.capture>>;
        try {
          if (step.op !== "capture") {
            await takeStep(session, step);
            continue;
          }
          shot = await session.capture({ layout: true });
        } catch (err) {
          if (!(err instanceof StepError || err instanceof PageLeftError)) throw err;
          stopped = `Step ${i + 1} failed. ${err.message}`;
          return;
        }
        for (const n of await blindSpots(session, shot.truncated)) blind.add(n);
        let image = await loadImage(shot.screenshot);
        if (image.width > spec.viewport.width) image = await loadImage(await shrink(shot.screenshot, scale));
        const problems = layoutProblems(shot.elements, shot.overflowX, spec.viewport.width).map((p) => p.detail);
        const reference = references.get(step);
        if (reference) {
          const r = await compareImages(reference, image, { elements: shot.elements, masks: step.masks });
          problems.push(...plainProblemsOf(groupFindings(r.findings).filter((g) => g.group.severity !== "low")));
        }
        const verdict: Verdict = problems.length ? "fail" : shot.truncated ? "unknown" : "pass";
        seen.push({
          image,
          reference,
          result: { id: `state-${step.state}`, state: step.state, verdict, detail: problems[0] ?? (shot.truncated ? TRUNCATED : reference ? "It matches its design." : "Nothing is cut off or runs past the window. No design was given for it."), problems: problems.slice(0, 5) },
        });
      }
    });
    return { seen, stopped, warnings };
  };

  const blind = new Set<string>();
  const { seen, stopped, warnings } = await replay(spec.steps);
  const states = seen.map((s) => s.result);
  // States after a stopped step were never seen.
  for (const s of spec.steps) {
    if (s.op === "capture" && !states.some((r) => r.state === s.state)) states.push({ id: `state-${s.state}`, state: s.state, verdict: "unknown", detail: "Not reached.", problems: [] });
  }
  const evidence: string[] = [];
  const at = seen.findIndex((s) => s.result.verdict === "fail");
  let firstFailure: ScenarioResult["firstFailure"];
  if (at >= 0) {
    const bad = seen[at];
    const good = seen[at - 1];
    const index = spec.steps.findIndex((s) => s.op === "capture" && s.state === bad.result.state);
    // The shortest way there: the same steps without the captures in between, replayed from the start.
    const steps = spec.steps.slice(0, index).filter((s): s is Step => s.op !== "capture");
    const check = await replay([...steps, spec.steps[index]]);
    const verified = check.seen[0]?.result.verdict === "fail" && check.seen[0].result.problems[0] === bad.result.problems[0];
    firstFailure = { state: bad.result.state, ...(good ? { lastGood: good.result.state } : {}), steps, verified };
    const panels = [...(good ? [{ label: `Last good state: ${good.result.state}`, image: good.image }] : []), { label: `First wrong state: ${bad.result.state}`, image: bad.image }, ...(bad.reference ? [{ label: "Its design", image: bad.reference }] : [])];
    evidence.push(await saveEvidence(ctx.outDir, "scenario-first-failure", await sideBySide(panels, { x: 0, y: 0, ...spec.viewport }, 0)));
  }
  const verdict = summarizeChecks(states).verdict;
  // A replay that stopped early did not show what it was asked to.
  return { verdict: stopped && verdict === "pass" ? "unknown" : verdict, states, ...(firstFailure ? { firstFailure } : {}), ...(stopped ? { stopped } : {}), evidence, notes: [...warnings, ...blind] };
}
