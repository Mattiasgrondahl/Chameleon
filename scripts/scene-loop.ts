// The loop of an author who corrects a 3D scene with the answers of the scene inspectors. The author
// lives here, outside the plugin: the plugin measures and proposes, and never changes a scene.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";

export type Params = Record<string, number>;

/** Something that can draw a scene from a few numbers. Every try goes into a folder of its own. */
export interface Author {
  /** The numbers it accepts, with their limits. Everything else is refused. */
  limits: Record<string, readonly [number, number]>;
  /** Draws the scene and gives the `views` of a model spec. `folder` is new and empty. */
  render: (params: Params, folder: string) => Promise<unknown[]>;
  /** Which of its numbers a control named in an answer is. */
  control: (name: string) => string | undefined;
}

export interface Round {
  folder: string;
  params: Params;
  verdict: CheckOutcome["verdict"];
  headline: string;
  tried?: string;
  accepted: boolean;
}

export interface LoopResult {
  stopped: "every fitted view passes" | "no change is supported by the evidence" | "the changes go back and forth" | "no improvement" | "round limit";
  params: Params;
  rounds: Round[];
}

interface Size {
  part?: string;
  axis: string;
  value: number;
  reference: number;
  slack: number;
  fits: boolean;
  views: string[];
}

interface Seen {
  /** Views that show nothing to go by: no picture, no subject, or one that runs out of the picture. */
  blind: Set<string>;
  sizes: Size[];
  /** Views in which something fails. */
  broken: Set<string>;
  /** Numbers that the answer wants to have changed. */
  wanted: Set<string>;
}

/**
 * Did the change do what it was meant to do? That a complaint is gone proves nothing: it is also gone when the
 * picture is missing. So what was changed has to be measured, and to fit, and nothing else may get worse.
 */
export function worked(control: string, before: Seen, after: Seen): boolean {
  if (after.blind.size || after.wanted.has(control)) return false;
  const [camera] = control.match(/(?<=^camera-scale:).*/) ?? [];
  const name = (z: Size) => `${z.part ? `${z.part}.` : ""}${z.axis}`;
  const measured = camera !== undefined ? after.sizes.some((z) => z.views.includes(camera)) : control === "scale" ? after.sizes.length > 0 && after.sizes.some((z) => z.fits) : after.sizes.some((z) => name(z) === control && z.fits);
  const off = (z: Size) => Math.abs(z.value - z.reference);
  const worse = before.sizes.some((b) => { const a = after.sizes.find((z) => name(z) === name(b)); return !a || (!a.fits && off(a) > off(b) + b.slack); });
  return measured && !worse && [...after.broken].every((v) => before.broken.has(v));
}

/** From the result file: the answer itself lists only the first few of each. */
async function details(ctx: CheckContext, r: CheckOutcome): Promise<Seen> {
  const f = JSON.parse(await readFile(join(ctx.outDir, r.file), "utf8")) as { checks: { view?: string; id: string; verdict: string }[]; causes: { change?: { control: string } }[]; measured: { sizes?: Size[] } };
  return { blind: new Set(f.checks.filter((c) => c.verdict !== "pass" && /-(view|seen|cut|pose)$/.test(c.id)).map((c) => c.view ?? c.id)), sizes: f.measured.sizes ?? [], broken: new Set(f.checks.filter((c) => c.verdict === "fail").map((c) => c.view ?? c.id)), wanted: new Set(f.causes.flatMap((c) => (c.change ? [c.change.control] : []))) };
}

/**
 * Correct one number at a time. A change is kept when what it was meant to correct is measured and fits, and every
 * view that fitted still fits. It may uncover a second mistake in a view that was wrong already: setting a
 * zoomed camera back shows the size it was hiding. The view kept apart is not part of any spec here: it is looked at once, afterwards.
 */
export async function correct(ctx: CheckContext, author: Author, start: Params, spec: Record<string, unknown>, maxRounds = 3, say: (s: string) => void = () => undefined): Promise<LoopResult> {
  const compare = (views: unknown[]) => runCheck(ctx, "scene", { version: 1, op: "model", ...spec, views });
  const look = async (params: Params, folder: string) => compare(await author.render(params, folder));
  let params = { ...start };
  // The start is drawn twice at the same time, and compared one after the other: both write one report.
  const [first, second] = await Promise.all([author.render(params, "round-0"), author.render(params, "round-0-again")]);
  let now = await compare(first);
  const rounds: Round[] = [{ folder: "round-0", params, verdict: now.verdict, headline: now.headline, accepted: true }];
  say(`start    ${now.verdict === "pass" ? "ok " : "NO "} ${now.headline}`);
  // The same scene drawn again has to give the same answer, or later differences mean nothing.
  const again = await compare(second);
  let before = await details(ctx, again);
  if (again.headline !== now.headline || again.verdict !== now.verdict) throw new Error("The same scene gives two answers: the drawing is not repeatable.");
  const seen = new Set([JSON.stringify(params)]);
  for (let n = 1; now.verdict !== "pass"; n++) {
    if (n > maxRounds) return { stopped: "round limit", params, rounds };
    const causes = (now.details.causes ?? []) as { change?: { control: string; from: number; to: number } }[];
    const options = causes.flatMap((c) => {
      const key = c.change && author.control(c.change.control);
      if (!c.change || !key) return [];
      const [lo, hi] = author.limits[key];
      // The answer gives a ratio of what is there to what should be there: it holds for any unit.
      const to = Math.min(hi, Math.max(lo, params[key] * (c.change.to / c.change.from)));
      return [{ key, control: c.change.control, to: Number(to.toPrecision(4)) }];
    });
    const next = options.find((o) => !seen.has(JSON.stringify({ ...params, [o.key]: o.to })));
    if (!next) return { stopped: options.length ? "the changes go back and forth" : "no change is supported by the evidence", params, rounds };
    const tried = { ...params, [next.key]: next.to };
    seen.add(JSON.stringify(tried));
    const r = await look(tried, `round-${n}`);
    const after = await details(ctx, r);
    const accepted = worked(next.control, before, after);
    rounds.push({ folder: `round-${n}`, params: tried, verdict: r.verdict, headline: r.headline, tried: `${next.key} ${params[next.key]} to ${next.to}`, accepted });
    say(`round ${n}  ${r.verdict === "pass" ? "ok " : "NO "} ${next.key} ${params[next.key]} to ${next.to}: ${accepted ? "kept" : "taken back"}. ${r.headline}`);
    if (accepted) {
      params = tried;
      now = r;
      before = after;
    } else if (options.length === 1) return { stopped: "no improvement", params, rounds };
  }
  return { stopped: "every fitted view passes", params, rounds };
}
