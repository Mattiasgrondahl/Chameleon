// The timeline inspector: do the named moments of two sides keep the same distance in time?
//
// Every time carries its own uncertainty. A distance passes only when all of its uncertainty lies inside
// the tolerance and fails only when all of it lies outside. Two sides share a time axis only when both say
// what their 0 ms is and say the same. Otherwise each side is only compared with itself.
import { z } from "zod";
import { InputError } from "../capture.js";
import { saveEvidence } from "../checks/evidence.js";
import type { CheckContext } from "../checks/page.js";
import { round2, type Verdict } from "../checks/verdict.js";
import { finite, idSchema, loadRaster, median, pairPicture, quantity, signed, svgPicture, svgText, verdictOf, type Cause, type Film, type SceneCheck, type SceneOutcome } from "./common.js";
import { loadExport, sideSchema, type LoadedExport, type SceneFrameFile } from "./export.js";

const eventSchema = z.object({ id: idSchema, t: finite, error: finite.nonnegative().optional() }).strict();

export const timelineSchema = z
  .object({
    version: z.literal(1),
    op: z.literal("timeline"),
    reference: sideSchema,
    current: sideSchema,
    /** Moments marked by hand, on top of those in the exports. */
    events: z.object({ reference: z.array(eventSchema).max(200).default([]), current: z.array(eventSchema).max(200).default([]) }).strict().optional(),
    /** How long after `from` does `to` come? Only what is declared here is checked. */
    relations: z.array(z.object({ id: idSchema, from: idSchema, to: idSchema, toleranceMs: finite.nonnegative() }).strict()).max(50).default([]),
    order: z.array(idSchema).min(2).max(50).optional(),
    /** Compare the times themselves. It needs the same known clock on both sides. */
    absolute: z.object({ toleranceMs: finite.nonnegative(), events: z.array(idSchema).min(1).max(50).optional() }).strict().optional(),
  })
  .strict();
export type TimelineSpec = z.infer<typeof timelineSchema>;

const EPS = 1e-6;
type Mark = { t: number; error: number };
type Marks = Map<string, Mark>;

/** A rule between two moments. Without `from` the moment is held against the shared clock. */
interface Link {
  from?: string;
  to: string;
  tolerance: number;
  verdict: Verdict;
  /** The two changed places. */
  swap?: boolean;
}

/** What an error of `error` allows us to say about a deviation. */
const judge = (delta: number, error: number, tolerance: number): Verdict => (Math.abs(delta) + error <= tolerance + EPS ? "pass" : Math.abs(delta) - error > tolerance + EPS ? "fail" : "unknown");

const ms = (n: number) => `${round2(Math.abs(n))} ms`;
/** `Y` or, when the sentence has named it, nothing: 20 ms after Y. */
const gap = (n: number, from?: string) => (Math.abs(n) < 0.005 ? (from ? `together with ${from}` : "0 ms") : `${ms(n)} ${n < 0 ? "before" : "after"}${from ? ` ${from}` : ""}`);
const late = (n: number) => `${ms(n)} ${n < 0 ? "early" : "late"}`;
export const names = (list: readonly string[], most = 3): string => {
  const shown = list.length > most ? [...list.slice(0, most), `${list.length - most} more`] : [...list];
  return shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
};

function marksOf(e: LoadedExport, extra: readonly z.infer<typeof eventSchema>[], label: string): Marks {
  const out: Marks = new Map();
  for (const v of [...e.events, ...extra]) {
    if (out.has(v.id)) throw new InputError(`The ${label} has two times for the event "${v.id}".`);
    out.set(v.id, { t: v.t, error: v.error ?? 0 });
  }
  return out;
}

export async function inspectTimeline(ctx: CheckContext, spec: TimelineSpec): Promise<SceneOutcome> {
  if (!spec.relations.length && !spec.order && !spec.absolute) throw new InputError('Say what has to hold: "relations", "order" or "absolute".');
  const [reference, current] = [await loadExport(ctx, spec.reference, "Reference"), await loadExport(ctx, spec.current, "Current")];
  const [ref, cur] = [marksOf(reference, spec.events?.reference ?? [], "reference"), marksOf(current, spec.events?.current ?? [], "current side")];
  const sameClock = reference.clock !== null && reference.clock === current.clock;

  const seenIds = new Set<string>();
  for (const r of spec.relations) {
    if (seenIds.has(r.id)) throw new InputError(`Two relations have the id "${r.id}".`);
    seenIds.add(r.id);
    if (r.from === r.to) throw new InputError(`The relation "${r.id}" goes from "${r.from}" to itself.`);
  }
  if (spec.order && new Set(spec.order).size < spec.order.length) throw new InputError('"order" names an event twice.');

  const checks: SceneCheck[] = [];
  const missing: string[] = [];
  const notes: string[] = [];
  const links: Link[] = [];
  const data: Record<string, unknown> = {};
  /** Says which side lacks one of these events, or nothing when all are there. */
  const lacks = (ids: readonly string[]): string | undefined => {
    const gone = ([["reference", ref], ["current side", cur]] as const).flatMap(([label, m]) => {
      const list = ids.filter((id) => !m.has(id));
      for (const id of list) missing.push(`The time of "${id}" in the ${label}.`);
      return list.length ? [`the ${label} has no time for ${names(list.map((x) => `"${x}"`))}`] : [];
    });
    return gone.length ? `Not compared: ${gone.join(", and ")}.` : undefined;
  };

  // ---- Distances inside each side
  const distances: object[] = [];
  for (const r of spec.relations) {
    const id = `relation-${r.id}`;
    const none = lacks([r.from, r.to]);
    if (none) {
      checks.push({ id, verdict: "unknown", detail: none });
      continue;
    }
    const [a0, a1, b0, b1] = [ref.get(r.from)!, ref.get(r.to)!, cur.get(r.from)!, cur.get(r.to)!];
    const [was, now] = [a1.t - a0.t, b1.t - b0.t];
    const error = a0.error + a1.error + b0.error + b1.error;
    const verdict = judge(now - was, error, r.toleranceMs);
    links.push({ from: r.from, to: r.to, tolerance: r.toleranceMs, verdict });
    distances.push({ id: r.id, from: r.from, to: r.to, reference: was, current: now, delta: now - was, error, low: now - was - error, high: now - was + error, toleranceMs: r.toleranceMs, verdict });
    if (verdict === "unknown") missing.push(`Finer times for "${r.from}" and "${r.to}", such as frames that lie closer together.`);
    checks.push({
      id, verdict, q: quantity(now, was, "ms", error ? { error } : {}),
      detail: `${r.to} comes ${gap(now, r.from)}; in the reference ${gap(was)} (${signed(now - was)} ms${error ? `, known to ${round2(error)} ms` : ""}, allowed ${round2(r.toleranceMs)})${verdict === "unknown" ? ". The times are too coarse to decide" : ""}.`,
    });
  }

  // ---- Times on the shared clock
  if (spec.absolute) {
    const { toleranceMs, events } = spec.absolute;
    const ids = events ?? [...new Set([...spec.relations.flatMap((r) => [r.from, r.to]), ...(spec.order ?? []), ...(spec.relations.length || spec.order ? [] : [...ref.keys(), ...cur.keys()])])];
    const none = sameClock ? lacks(ids) : undefined;
    if (!sameClock) {
      checks.push({ id: "clock", verdict: "unknown", detail: reference.clock !== null && current.clock !== null ? "The two exports count from different moments, so their times do not compare." : "One of the exports does not say what happens at 0 ms, so times do not compare across the two sides." });
      missing.push('The same "clock" in both exports: what happens at 0 ms.');
    } else {
      const seen = ids.filter((id) => ref.has(id) && cur.has(id)).map((id) => {
        const [a, b] = [ref.get(id)!, cur.get(id)!];
        return { id, a, b, delta: b.t - a.t, verdict: judge(b.t - a.t, a.error + b.error, toleranceMs) };
      });
      for (const s of seen) links.push({ to: s.id, tolerance: toleranceMs, verdict: s.verdict });
      const off = seen.filter((s) => s.verdict === "fail").sort((x, y) => x.a.t - y.a.t);
      const worst = [...(off.length ? off : seen)].sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))[0];
      const verdict: Verdict = off.length ? "fail" : none || !seen.length || seen.some((s) => s.verdict === "unknown") ? "unknown" : "pass";
      checks.push({
        id: "clock", verdict, ...(worst ? { q: quantity(worst.b.t, worst.a.t, "ms", { error: worst.a.error + worst.b.error }) } : {}),
        detail: off.length ? `On the shared clock ${off.length} of ${seen.length} moments are off. First ${off[0].id}, ${late(off[0].delta)}; most ${worst.id}, ${late(worst.delta)}.` : none ?? (!seen.length ? "No side has an event, so no moment was compared on the shared clock." : verdict === "pass" ? `All ${seen.length} moments lie within ${round2(toleranceMs)} ms on the shared clock.` : "On the shared clock the times are too coarse to decide."),
      });
      data.onClock = seen.map((s) => ({ id: s.id, reference: s.a.t, current: s.b.t, delta: s.delta, verdict: s.verdict }));
    }
  }

  // ---- Order
  if (spec.order) {
    const none = lacks(spec.order);
    /** Every two of them, not only neighbours: a coarse time between two others must not hide that these changed places. */
    const pairs = (m: Marks) => spec.order!.filter((id) => m.has(id)).flatMap((a, i, l) => l.slice(i + 1).map((b) => {
      const [by, error] = [m.get(a)!.t - m.get(b)!.t, m.get(a)!.error + m.get(b)!.error];
      return { a, b, wrong: by - error, open: by + error > EPS };
    }));
    const [was, now] = [pairs(ref), pairs(cur)];
    const swapped = (list: typeof now) => list.filter((p) => p.wrong > EPS).sort((p, q) => q.wrong - p.wrong);
    const [[against], [wrong, ...more]] = [swapped(was), swapped(now)];
    const verdict: Verdict = against ? "unknown" : wrong ? "fail" : none || [...was, ...now].some((p) => p.open) ? "unknown" : "pass";
    // The two may shift against each other by their distance in the reference before they change places.
    if (verdict === "fail") for (const { a, b } of [wrong, ...more]) if (ref.has(a) && ref.has(b)) links.push({ from: a, to: b, tolerance: Math.max(0, ref.get(b)!.t - ref.get(a)!.t), verdict: "fail", swap: true });
    checks.push({
      id: "order", verdict,
      detail: against ? `The reference itself has ${against.b} before ${against.a}, so the declared order cannot be right for it.` : wrong ? `${wrong.b} comes ${gap(cur.get(wrong.b)!.t - cur.get(wrong.a)!.t, wrong.a)}, but has to come after it.` : none ?? (verdict === "pass" ? `The ${spec.order.length} moments come in the declared order.` : "Some moments lie so close together that their order is not certain."),
    });
  }

  // ---- Answer
  const { causes, parts, used } = explain(links, ref, cur, sameClock);
  const groups = parts.flatMap((p) => p.groups).sort((a, b) => ref.get(a[0])!.t - ref.get(b[0])!.t);
  const verdict = verdictOf(checks);
  const loose = new Set(groups.flat());
  const kept = (parts.find((p) => p.groups.includes(groups[0])) ?? parts[0])?.fits.filter((id) => links.some((l) => l.verdict === "pass" && (l.from === id || l.to === id))) ?? [];
  const shifted = sameClock && !spec.absolute ? parts.find((p) => p.ids.length > 1 && Math.abs(p.base) > EPS) : undefined;
  if (shifted) notes.push(`On the shared clock ${parts.length > 1 ? `the part with ${shifted.ids[0]}` : "the sequence as a whole"} runs ${late(shifted.base)}. That is not checked: declare "absolute" if it matters.`);
  if (!sameClock && !spec.absolute) notes.push("The two sides do not share a known clock, so only distances inside each side are compared.");
  const bare = used.filter((id) => !ref.get(id)!.error && !cur.get(id)!.error);
  if (bare.length) notes.push(`No error is given for ${bare.length === used.length ? "the events" : names(bare)}, so that counts as exact.`);

  // Without a shared clock, each part is laid over the reference by the moments that stand still.
  const shift = (id: string) => (sameClock ? 0 : (parts.find((p) => p.ids.includes(id))?.base ?? 0));
  const at = groups.length ? [...loose].map((id) => used.indexOf(id)) : [0];
  const shown = used.map((id, i) => ({ id, i, far: Math.min(...at.map((o) => Math.abs(o - i))) })).sort((a, b) => a.far - b.far).slice(0, 24).sort((a, b) => a.i - b.i).map((x) => x.id);
  if (shown.length < used.length) notes.push(`The picture leaves out ${used.length - shown.length} of ${used.length} moments${groups.length ? ", those furthest from the ones that are off" : ""}.`);
  const evidence = [await saveEvidence(ctx.outDir, "scene-timeline-strip", await stripPicture(shown, ref, cur, shift, sameClock, loose))];
  const films: Film[] = [];
  const first = groups[0]?.[0] ?? links.find((l) => l.verdict === "fail")?.to;
  if (first) {
    const film = await momentFilm(ctx, reference, current, ref.get(first)!.t, cur.get(first)!.t, shift(first), first, notes);
    if (film) films.push(film);
  }
  const good = kept.length > 1 ? `${names(kept)} keep their timing. ` : "";
  return {
    verdict,
    headline: causes.length ? `${good}${causes[0].what}` : verdict === "pass" ? `All ${checks.length === 1 ? "that was declared fits" : `${checks.length} timing rules hold`}.` : `${good}${checks.find((c) => c.verdict === (verdict === "fail" ? "fail" : "unknown"))?.detail ?? "Nothing could be compared."}`,
    checks, causes, missing: [...new Set(missing)], evidence, notes, ...(films.length ? { films } : {}),
    data: { ...data, clock: { reference: reference.clock, current: current.clock, shared: sameClock }, relations: distances, events: used.map((id) => ({ id, reference: ref.get(id), current: cur.get(id) })) },
  };
}

/** Moments that rules tie together. Nothing is declared about the time between two parts. */
interface Part {
  ids: string[];
  /** By how much the moments that stand still are late, ms. */
  base: number;
  /** What moved together: the cause first, then those that go with it. */
  groups: string[][];
  /** Certain to keep their time against the ones that stand still. */
  fits: string[];
}

/** One name for all ids that these pairs join, directly or over others. */
function joined(ids: readonly string[], pairs: readonly (readonly [string, string])[]): (id: string) => string {
  const up = new Map(ids.map((id) => [id, id]));
  const top = (id: string): string => (up.get(id) === id ? id : top(up.get(id)!));
  for (const [a, b] of pairs) if (up.has(a) && up.has(b)) up.set(top(b), top(a));
  return top;
}

/** Which moments moved, and which only follow? Every part is read by itself. */
function explain(links: readonly Link[], ref: Marks, cur: Marks, sameClock: boolean): { causes: Cause[]; parts: Part[]; used: string[] } {
  const used = [...new Set(links.flatMap((l) => (l.from ? [l.from, l.to] : [l.to])))].sort((a, b) => ref.get(a)!.t - ref.get(b)!.t);
  const onClock = links.find((l) => !l.from)?.to;
  const part = joined(used, links.map((l) => [l.from ?? onClock!, l.to]));
  const causes: { at: number; cause: Cause }[] = [];
  const parts = [...new Set(used.map(part))].map((p) => explainPart(used.filter((id) => part(id) === p), links.filter((l) => part(l.to) === p), ref, cur, sameClock, (id, cause) => causes.push({ at: ref.get(id)!.t, cause })));
  return { causes: causes.sort((a, b) => a.at - b.at).map((c) => c.cause), parts, used };
}

function explainPart(ids: string[], links: readonly Link[], ref: Marks, cur: Marks, sameClock: boolean, add: (id: string, cause: Cause) => void): Part {
  const [failing, holding] = [links.filter((l) => l.verdict === "fail"), links.filter((l) => l.verdict !== "fail")];
  const touches = (l: Link, id: string) => l.from === id || l.to === id;
  const list = ids.map((id) => {
    // A moment may be off by what its broken rules allow. Only without one, the others count.
    const own = [failing, holding.filter((l) => l.from), holding].map((s) => s.filter((l) => touches(l, id))).find((s) => s.length)!;
    return { id, t: ref.get(id)!.t, delta: cur.get(id)!.t - ref.get(id)!.t, error: ref.get(id)!.error + cur.get(id)!.error, tol: Math.min(...own.map((l) => l.tolerance)) };
  });

  type Entry = (typeof list)[number];
  const of = new Map(list.map((e) => [e.id, e]));
  const clockFails = new Set(failing.flatMap((l) => (l.from ? [] : [l.to])));
  const offClock = (id: string) => clockFails.has(id);
  const torn = failing.filter((l) => l.from);
  const same = (a: Entry, b: Entry) => Math.abs(a.delta - b.delta) <= a.error + b.error + a.tol + EPS;
  const broken = (a: string, b: string) => torn.some((l) => touches(l, a) && touches(l, b));
  const siblings = (a: string, b: string) => torn.some((l) => l.to === a && torn.some((m) => m.from === l.from && m.to === b));
  const readFrom = (still: Pick<Entry, "delta" | "error" | "tol"> & { id?: string }) => {
    const fit = (e: Entry) => e.id === still.id || judge(e.delta - still.delta, e.error + still.error, e.tol) === "pass";
    const off = list.filter((e) => judge(e.delta - still.delta, e.error, e.tol) === "fail");
    const linked = joined(off.map((e) => e.id), holding.map((l) => [l.from ?? l.to, l.to]));
    const all: string[][] = [];
    let near: string[][] = [];
    for (const e of list) {
      if (fit(e)) near = [];
      if (!off.includes(e)) continue;
      // A delay is passed on by rules that hold. Without one, equal delays have to lie side by side or count from the same moment.
      const g = all.find((x) => !x.some((o) => broken(o, e.id)) && (x.some((o) => linked(o) === linked(e.id)) || (same(e, of.get(x[0])!) && (near.includes(x) || x.some((o) => siblings(o, e.id))))));
      if (g) g.push(e.id);
      else near.push(all[all.push([e.id]) - 1]);
    }
    // The cause is the first one with a rule to a moment outside the group that does not hold.
    const hits = (l: Link, g: string[]) => g.some((id) => touches(l, id));
    const groups = all.filter((g) => failing.some((l) => hits(l, g))).map((g) => {
      const first = g.find((id) => links.some((l) => l.verdict !== "pass" && touches(l, id) && !(g.includes(l.from ?? "") && g.includes(l.to))))!;
      return [first, ...g.filter((id) => id !== first)];
    });
    const rest = failing.filter((l) => !groups.some((g) => hits(l, g)));
    return { still, groups, rest, fits: list.filter(fit).map((e) => e.id), cost: rest.some((l) => !l.from) ? Infinity : groups.length + rest.length, moved: groups.flat() };
  };
  // What stands still is a choice: the clock, or else the first moment, unless another needs fewer findings and moves no more moments.
  const held = ids.some(offClock);
  const stills = [...(held ? [{ delta: 0, error: 0, tol: 0 }] : []), ...list.filter((e) => !held || holding.some((l) => !l.from && l.to === e.id && l.verdict === "pass"))];
  if (sameClock) stills.sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta));
  const readings = stills.map(readFrom);
  const best = readings.reduce((a, b) => (b.cost < a.cost && b.moved.length <= a.moved.length ? b : a));
  const { still, groups, rest, fits, moved } = best;
  const level = (id: string, r = best) => of.get(id)!.delta - (offClock(id) ? 0 : r.still.delta);
  // Without the clock, those that agree with each other may as well be the ones that moved.
  const sure = sameClock && Math.abs(still.delta) + still.error <= (failing.some((l) => l.swap && touches(l, still.id ?? "")) ? 0 : still.tol) + EPS;
  const said = new Set([moved.join()]);
  const instead = readings
    .filter((r, i) => !sure && !r.rest.length && (r.cost <= best.cost || r.moved.length < moved.length || (sameClock && !i)))
    .sort((a, b) => a.moved.length - b.moved.length)
    .filter((r) => !said.has(r.moved.join()) && said.add(r.moved.join()))
    .slice(0, 2)
    .map((r) => `${names(r.groups.map((g) => `${g[0]}${r.groups.length > 1 ? "" : " itself"} comes ${late(level(g[0], r))}${g.length > 1 ? ` (with ${names(g.slice(1), 2)})` : ""}`), 2)}, and the rest is right.`);

  const speed = playedAt(list);
  const plays = speed ? [`The whole sequence plays ${speed.factor > 1 ? "slower" : "faster"}: it takes ${round2(speed.factor)} times as long as the reference.`] : [];
  if (speed && list.length > 3 && groups.length > 1) {
    const [{ id, t, delta, error, tol }, end] = [list[0], list[list.length - 1].delta];
    // Played slower from 0 ms on, the first moment is late as well. Only what lies beyond that is a late start.
    if (offClock(id) && Math.abs(delta - (speed.factor - 1) * t) > error + tol + EPS)
      add(id, { what: `The sequence starts ${late(delta)}.`, basis: "likely", because: `That is where ${id} lies on the shared clock.`, test: `Look at what starts ${id}.`, change: { control: id, from: round2(t + delta), to: round2(t), unit: "ms" } });
    add(id, {
      what: plays[0], basis: "likely", because: `The ${list.length} moments drift apart evenly, from ${late(sameClock ? delta : 0)} to ${late(sameClock ? end : end - delta)}.`,
      or: ["Several moments were moved one by one."], test: "Play it at the speed of the reference and compare again.",
      change: { control: "duration", from: round2(speed.now), to: round2(speed.was), unit: "ms" },
    });
    return { ids, base: still.delta, groups, fits };
  }
  groups.forEach((g, i) => {
    const [first, ...more] = g;
    const [e, at] = [of.get(first)!, ids.indexOf(first)];
    const all = more.length > 0 && more.length === ids.length - 1 - at && !ids.slice(0, at).some((id) => g.includes(id));
    // Measured best from a moment that stands still, by a rule that ends here.
    const near = [...[...failing, ...holding].flatMap((l) => (l.from && l.to === first ? [l.from] : [])), ...failing.flatMap((l) => (l.from === first ? [l.to] : []))].filter((id) => !g.includes(id));
    const anchor = near.find((id) => !moved.includes(id)) ?? near[0];
    const dist = (m: Marks) => round2(m.get(first)!.t - (anchor ? m.get(anchor)!.t : 0));
    const error = e.error + (offClock(first) || first === still.id ? 0 : still.error);
    const last = groups[i - 1]?.[0];
    const twin = groups.slice(0, i).find((o) => same(e, of.get(o[0])!))?.[0];
    const coarse = holding.find((l) => l.verdict === "unknown" && l.from && l.to === first && !fits.includes(l.from) && !moved.includes(l.from))?.from;
    const or = [
      ...(instead.length && i ? ["What stands still in this reading was moved instead."] : instead),
      ...(twin ? [`It follows ${twin}, which is off by the same amount.`] : []),
      ...(coarse ? [`It follows ${coarse}, whose time is too coarse to show it.`] : []),
      ...plays,
      ...(more.length ? ["Each of them was moved on its own."] : []),
    ].slice(0, 2);
    add(first, {
      what: `${first} comes ${late(level(first))}${error ? `, known to ${ms(error)}` : ""}${all ? ", and everything after it follows" : more.length ? `, and ${names(more)} with it` : ""}.`,
      basis: !or.length ? "measured" : instead.length && instead.length + groups.length > 2 ? "possible" : "likely",
      because: more.length ? `${more.every((id) => same(e, of.get(id)!)) ? "They are off by the same amount" : "The rules between them hold"}, so one delay is enough to explain them.` : last && !twin ? `It is off by another amount than ${last} (${late(level(last))}), so this is a mistake of its own.` : fits.length > 1 ? `${names(fits)} fit with each other${sameClock && !sure ? `, but run ${late(still.delta)} on the shared clock` : ""}.` : `Measured ${anchor ? `against ${anchor}` : "on the shared clock"}.`,
      ...(or.length ? { or } : {}),
      test: instead.length ? (sameClock ? 'Declare "absolute" if the times on the shared clock have to hold.' : 'Give both exports the same "clock": what happens at 0 ms.') : more.length ? `Move ${first} alone and see whether the rest follows.` : `Look at what starts ${first}.`,
      change: { control: anchor ? `${first} after ${anchor}` : first, from: dist(cur), to: dist(ref), unit: "ms" },
    });
  });
  for (const l of rest) add(l.to, { what: `${l.to} comes ${gap(cur.get(l.to)!.t - cur.get(l.from!)!.t, l.from)} instead of ${gap(ref.get(l.to)!.t - ref.get(l.from!)!.t)}.`, basis: "possible", because: "Both still fit the other moments, so no single one stands out: small shifts add up.", or: speed ? plays : ["Several moments were moved a little."], test: "Look at the moments between them." });
  return { ids, base: still.delta, groups, fits };
}

/** Do the moments drift apart evenly, as in a clip that plays at another speed? Two of them always do. */
function playedAt(list: readonly { t: number; delta: number; tol: number }[]): { factor: number; was: number; now: number } | undefined {
  const n = list.length;
  if (n < 3) return undefined;
  const [mt, md] = [list.reduce((s, e) => s + e.t, 0) / n, list.reduce((s, e) => s + e.delta, 0) / n];
  const spread = list.reduce((s, e) => s + (e.t - mt) ** 2, 0);
  if (!(spread > 0)) return undefined;
  const k = list.reduce((s, e) => s + (e.t - mt) * (e.delta - md), 0) / spread;
  const was = list[n - 1].t - list[0].t;
  const drift = Math.abs(k) * was;
  // The fit has to be much better than the drift itself, or a wide tolerance would call anything even.
  if (1 + k <= 0 || drift <= EPS || !list.every((e) => Math.abs(e.delta - md - k * (e.t - mt)) <= Math.min(e.tol, drift * 0.1) + EPS)) return undefined;
  return { factor: 1 + k, was, now: was * (1 + k) };
}

// ---- Pictures --------------------------------------------------------------------------------------

const short = (s: string) => (s.length > 22 ? `${s.slice(0, 21)}…` : s);

/** Both sides as two rows on one time axis. A line joins the same moment in both. */
async function stripPicture(ids: readonly string[], ref: Marks, cur: Marks, shift: (id: string) => number, sameClock: boolean, off: ReadonlySet<string>): Promise<Buffer> {
  const [W, H, L, R] = [1000, 330, 90, 70];
  if (!ids.length) return svgPicture(W, 80, svgText(20, 40, "No moment has a time on both sides."));
  const zero = sameClock ? 0 : ref.get(ids[0])!.t;
  const all = ids.flatMap((id) => [ref.get(id)!, { ...cur.get(id)!, t: cur.get(id)!.t - shift(id) }].flatMap((m) => [m.t - m.error, m.t + m.error]));
  const [t0, t1] = [Math.min(...all), Math.max(...all)];
  const x = (t: number) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
  const [top, low] = [140, 220];
  let svg = `${svgText(12, 22, sameClock ? "When things happen, ms on the shared clock" : `When things happen, ms after ${short(ids[0])}`, { bold: true })}${svgText(12, top + 5, "reference", { color: "#0072e6" })}${svgText(12, low + 5, "now", { color: "#c25e00" })}<line x1="${L}" x2="${W - R}" y1="${top}" y2="${top}" stroke="#0072e6" stroke-width="2"/><line x1="${L}" x2="${W - R}" y1="${low}" y2="${low}" stroke="#c25e00" stroke-width="2"/>`;
  ids.forEach((id, i) => {
    const [a, b] = [ref.get(id)!, cur.get(id)!];
    const [xa, xb] = [x(a.t), x(b.t - shift(id))];
    const lane = (i % 3) * 26;
    const bad = off.has(id);
    svg += `<line x1="${xa}" x2="${xb}" y1="${top}" y2="${low}" stroke="${bad ? "#c25e00" : "#9ca3af"}" stroke-width="${bad ? 3 : 1}"${bad ? "" : ' stroke-dasharray="4 4"'}/>`;
    for (const [m, cx, y, color, far] of [[a, xa, top, "#0072e6", -1], [b, xb, low, "#c25e00", 1]] as const) {
      if (m.error) svg += `<rect x="${cx - x(t0 + m.error) + L}" y="${y - 6}" width="${2 * (x(t0 + m.error) - L)}" height="12" fill="${color}" fill-opacity="0.25"/>`;
      svg += `<line x1="${cx}" x2="${cx}" y1="${y}" y2="${y + far * (16 + lane)}" stroke="${color}" stroke-opacity="0.4"/><circle cx="${cx}" cy="${y}" r="6" fill="${color}"/>${svgText(cx, y + far * (18 + lane) + (far > 0 ? 10 : 0), `${short(id)} ${round2(m.t - zero - (far > 0 ? shift(id) : 0))}`, { size: 12, anchor: "middle", bold: bad })}`;
    }
  });
  return svgPicture(W, H, svg);
}

export interface Moment {
  label: string;
  ref?: SceneFrameFile;
  cur?: SceneFrameFile;
}

/** Frames of both sides next to each other, each with its own time. Broken pictures are said, not fatal. */
export async function framePairs(ctx: CheckContext, reference: LoadedExport, current: LoadedExport, moments: readonly Moment[], name: string, title: string, notes: string[]): Promise<Film | undefined> {
  const film: Film = { title, frames: [] };
  for (const [i, m] of moments.slice(0, 6).entries()) {
    if (!m.ref && !m.cur) continue;
    try {
      const a = m.ref && (await loadRaster(ctx, reference.picturePath(m.ref.image), "Reference frame"));
      const b = m.cur && (await loadRaster(ctx, current.picturePath(m.cur.image), "Current frame"));
      const png = await pairPicture({ label: m.ref ? `Reference, ${round2(m.ref.t)} ms` : "Reference", raster: a }, { label: m.cur ? `Now, ${round2(m.cur.t)} ms` : "Now", raster: b });
      film.frames.push({ label: `${m.label}: reference ${m.ref ? `${round2(m.ref.t)} ms` : "no frame"}, now ${m.cur ? `${round2(m.cur.t)} ms` : "no frame"}`, evidence: await saveEvidence(ctx.outDir, `${name}-${i + 1}`, png) });
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      notes.push(`A frame could not be shown: ${err.message}`);
      break;
    }
  }
  return film.frames.length ? film : undefined;
}

/** One frame before two sides part, the moment in each side, and the frame after. `shift` takes the current time to the reference's. */
async function momentFilm(ctx: CheckContext, reference: LoadedExport, current: LoadedExport, refAt: number, curAt: number, shift: number, name: string, notes: string[]): Promise<Film | undefined> {
  if (!reference.frames.length || !current.frames.length) return undefined;
  const [lo, hi] = [Math.min(refAt, curAt - shift), Math.max(refAt, curAt - shift)];
  const pick = (label: string, frames: readonly SceneFrameFile[], by: number) => {
    // Half as much again as the usual step allows for uneven frames. A picture from further away shows another moment.
    const step = 1.5 * (median(frames.slice(1).map((f, i) => f.t - frames[i].t)) ?? 0);
    const near = (f: SceneFrameFile | undefined, t: number, steps = 1) => (f && Math.abs(f.t - by - t) <= step * steps + EPS ? f : undefined);
    const at = (t: number) => near(frames.find((f) => f.t - by >= t - EPS), t);
    const gone = [lo, hi].filter((t) => !at(t));
    if (gone.length) notes.push(`The ${label} has no frame at ${names(gone.map((t) => `${round2(t + by)} ms`))}, where ${name} is compared.`);
    return { before: near(frames.filter((f) => f.t - by < lo - EPS).at(-1), lo), at, after: near(frames.filter((f) => f.t - by >= hi - EPS)[1], hi, 2) };
  };
  const [a, b] = [pick("reference", reference.frames, 0), pick("current side", current.frames, shift)];
  const list: Moment[] = [
    { label: "Before", ref: a.before, cur: b.before },
    { label: refAt <= curAt - shift ? `${name} in the reference` : `${name} now`, ref: a.at(lo), cur: b.at(lo) },
    { label: refAt <= curAt - shift ? `${name} now` : `${name} in the reference`, ref: a.at(hi), cur: b.at(hi) },
    { label: "After", ref: a.after, cur: b.after },
  ];
  const film = await framePairs(ctx, reference, current, list.filter((m, i) => !i || m.ref !== list[i - 1].ref || m.cur !== list[i - 1].cur), "scene-timeline-frame", `Around ${name}`, notes);
  if (film) film.start = Math.min(2, film.frames.length - 1);
  return film;
}
