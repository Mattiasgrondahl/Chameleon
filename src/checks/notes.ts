// Visual instructions: what a person drew on a screenshot, as goals that can be measured.
//
// Every goal is worked out from where the element was when the note was made. Checking twice, or
// after a half-done edit, asks for the same final place and never for "another 20 px".
import { z } from "zod";
import type { Rect } from "../types.js";
import { loadImage, type RawImage } from "../compare.js";
import { saveEvidence, sideBySide } from "./evidence.js";
import { readApproved, sha256 } from "./baseline.js";
import { lockFrom, visualLock } from "./lock.js";
import { boxOf, onPage, rectSchema, stepSchema, takeStep, viewportSchema, type CheckContext } from "./page.js";
import { bottom, edgeError, right, round2, summarizeChecks, unionOf, type Check, type Verdict } from "./verdict.js";

const base = { id: z.string().regex(/^[\w-]{1,60}$/), target: z.string().min(1).max(400), tolerance: z.number().min(0).max(100).default(1) };
/** The element's box when the note was made, CSS px in the window. */
const from = rectSchema;
const edge = z.enum(["left", "right", "top", "bottom", "center-x", "center-y"]);

export const noteSchema = z.discriminatedUnion("operation", [
  z.object({ ...base, operation: z.literal("move"), from, dx: z.number().optional(), dy: z.number().optional() }).strict(),
  z.object({ ...base, operation: z.literal("resize"), from, width: z.number().positive().optional(), height: z.number().positive().optional() }).strict(),
  z.object({ ...base, operation: z.literal("align"), edge, anchor: z.string().min(1).max(400), anchorEdge: edge.optional(), offset: z.number().default(0) }).strict(),
  z.object({ ...base, operation: z.literal("gap"), anchor: z.string().min(1).max(400), axis: z.enum(["x", "y"]), size: z.number() }).strict(),
  z.object({ ...base, operation: z.literal("preserve"), from }).strict(),
  z.object({ id: base.id, operation: z.literal("note"), target: z.string().max(400).optional(), text: z.string().min(1).max(1000) }).strict(),
]);
export type Note = z.infer<typeof noteSchema>;

export const notesSchema = z
  .object({
    version: z.literal(1),
    url: z.string().min(1),
    viewport: viewportSchema,
    /** Digest of the screenshot the notes were drawn on. */
    sourceId: z.string().max(80).optional(),
    steps: z.array(stepSchema).max(30).default([]),
    /** A lock that has to hold as well. */
    lock: z.string().optional(),
    notes: z
      .array(noteSchema)
      .min(1)
      .max(100)
      .refine((l) => l.every((n) => (n.operation === "move" ? n.dx !== undefined || n.dy !== undefined : n.operation !== "resize" || n.width !== undefined || n.height !== undefined)), "a move needs dx or dy, and a resize needs a width or a height"),
  })
  .strict();
export type NotesSpec = z.infer<typeof notesSchema>;

export interface NotesResult {
  verdict: Verdict;
  checks: Check[];
  evidence: string[];
  notes: string[];
}

const edgeOf = (b: Rect, e: z.infer<typeof edge>): number =>
  e === "left" ? b.x : e === "right" ? right(b) : e === "top" ? b.y : e === "bottom" ? bottom(b) : e === "center-x" ? b.x + b.width / 2 : b.y + b.height / 2;

/** One goal against the boxes of the page now. */
export function checkNote(n: Note, boxes: ReadonlyMap<string, { count: number; box?: Rect }>): Check & { want?: Rect } {
  if (n.operation === "note") return { id: n.id, verdict: "skipped", optional: true, detail: `For a person: ${n.text}` };
  const found = (sel: string): Rect | string => {
    const r = boxes.get(sel);
    if (r?.box) return r.box;
    return !r?.count ? `${sel} is not on the page.` : r.count > 1 ? `${sel} matches ${r.count} elements, so the target is not certain.` : `${sel} is not visible.`;
  };
  const t = found(n.target);
  if (typeof t === "string") return { id: n.id, verdict: "unknown", detail: t };
  const answer = (off: number, want: string, is: string, box?: Rect): Check & { want?: Rect } => ({
    id: n.id,
    verdict: Math.abs(off) <= n.tolerance ? "pass" : "fail",
    detail: Math.abs(off) <= n.tolerance ? `${n.target}: ${want}, as asked.` : `${n.target}: ${is}; asked for ${want} (off by ${round2(Math.abs(off))} px).`,
    ...(box ? { want: box } : {}),
  });
  switch (n.operation) {
    case "move": {
      // The direction nobody asked to change has to stay as it was.
      const want = { ...t, x: n.from.x + (n.dx ?? 0), y: n.from.y + (n.dy ?? 0) };
      const [ox, oy] = [Math.abs(t.x - want.x), Math.abs(t.y - want.y)];
      const off = Math.max(ox, oy);
      const at = (b: Rect) => [n.dx || ox > n.tolerance ? `x ${round2(b.x)}` : "", n.dy || oy > n.tolerance ? `y ${round2(b.y)}` : ""].filter(Boolean).join(", ") || "in place";
      return answer(off, at(want), at(t), want);
    }
    case "resize": {
      const want = { ...t, width: n.width ?? t.width, height: n.height ?? t.height };
      return answer(Math.max(Math.abs(t.width - want.width), Math.abs(t.height - want.height)), `${round2(want.width)}x${round2(want.height)}`, `${round2(t.width)}x${round2(t.height)}`, want);
    }
    case "preserve":
      return answer(edgeError(n.from, t), `unchanged at (${round2(n.from.x)}, ${round2(n.from.y)})`, `it moved or changed size, now ${round2(t.width)}x${round2(t.height)} at (${round2(t.x)}, ${round2(t.y)})`, n.from);
    case "align": {
      const a = found(n.anchor);
      if (typeof a === "string") return { id: n.id, verdict: "unknown", detail: `The anchor: ${a}` };
      const horizontal = (e: string) => e === "left" || e === "right" || e === "center-x";
      const anchorEdge = n.anchorEdge ?? n.edge;
      if (horizontal(n.edge) !== horizontal(anchorEdge)) return { id: n.id, verdict: "unknown", detail: `A ${n.edge} edge cannot line up with a ${anchorEdge} edge.` };
      const want = edgeOf(a, anchorEdge) + n.offset;
      const is = edgeOf(t, n.edge);
      return answer(is - want, `${n.edge} at ${round2(want)}`, `${n.edge} at ${round2(is)}`);
    }
    case "gap": {
      const a = found(n.anchor);
      if (typeof a === "string") return { id: n.id, verdict: "unknown", detail: `The anchor: ${a}` };
      const [first, second] = n.axis === "x" ? (a.x <= t.x ? [a, t] : [t, a]) : a.y <= t.y ? [a, t] : [t, a];
      const is = n.axis === "x" ? second.x - right(first) : second.y - bottom(first);
      return answer(is - n.size, `${round2(n.size)} px from ${n.anchor}`, `${round2(is)} px from ${n.anchor}`);
    }
  }
}

export async function checkNotes(ctx: CheckContext, spec: NotesSpec): Promise<NotesResult> {
  const boxes = new Map<string, { count: number; box?: Rect }>();
  let image: RawImage | undefined;
  let unchanged = false;
  const warnings = await onPage(ctx, { url: spec.url, ...spec.viewport }, 60_000, spec.steps.length > 0, async (s) => {
    for (const step of spec.steps) await takeStep(s, step);
    const { screenshot } = await s.capture({ dom: false });
    unchanged = spec.sourceId === `sha256-${sha256(screenshot).slice(0, 32)}`;
    image = await loadImage(screenshot);
    const names = spec.notes.flatMap((n) => [n.target, "anchor" in n ? n.anchor : undefined]).filter((x): x is string => !!x);
    for (const sel of new Set(names)) boxes.set(sel, await boxOf(s, sel));
  });
  const checks = spec.notes.map((n) => checkNote(n, boxes));
  // An instruction to move something the owner locked cannot be followed: say so before anyone edits.
  if (spec.lock) {
    const locked = await readApproved(ctx.baseDir, spec.lock);
    const items = (locked?.manifest.items ?? []) as { id: string; selector: string }[];
    spec.notes.forEach((n, i) => {
      const hit = n.operation !== "note" && n.operation !== "preserve" ? items.find((x) => x.selector === n.target) : undefined;
      if (hit && checks[i].verdict !== "pass") checks[i] = { id: n.id, verdict: "unknown", detail: `${n.target} is locked as "${hit.id}" in ${spec.lock}. Change the lock or drop this instruction.` };
    });
    if (!locked) checks.push({ id: "lock", verdict: "unknown", detail: `There is no approved lock "${spec.lock}".` });
    else {
      const held = lockFrom(locked.manifest, spec.url);
      if (!held) checks.push({ id: "lock", verdict: "unknown", detail: `The lock "${spec.lock}" could not be read, so it was not checked.` });
      else checks.push(...(await visualLock(ctx, held)).checks.filter((c) => c.verdict !== "pass").map((c) => ({ ...c, id: `lock-${c.id}` })));
    }
  }
  const evidence: string[] = [];
  const open = checks.filter((c) => c.verdict === "fail" && c.want);
  if (open.length && image) {
    const marks = open.slice(0, 6).flatMap((c) => {
      const n = spec.notes.find((x) => x.id === c.id);
      const now = n?.target ? boxes.get(n.target)?.box : undefined;
      return [...(now ? [{ box: now, label: c.id }] : []), { box: c.want as Rect, color: "#16a34a" }];
    });
    evidence.push(await saveEvidence(ctx.outDir, "instructions", await sideBySide([{ label: "Now (red), asked for (green)", image, marks }], unionOf(marks.map((m) => m.box)), 40)));
  }
  return { verdict: summarizeChecks(checks).verdict, checks: checks.map(({ want: _want, ...c }) => c), evidence, notes: [...warnings, ...(unchanged ? ["The page looks exactly as it did when the instructions were drawn."] : [])] };
}
