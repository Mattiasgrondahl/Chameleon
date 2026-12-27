// Visual Rewind: what may be brought back, and the component file that says what has to survive.
//
// A saved look decides the values of a few chosen paint properties. Everything else is decided by the
// page as it is today: its content, its behaviour, its other parts.
import { z } from "zod";
import { InputError } from "../capture.js";
import { sha256 } from "../checks/baseline.js";
import { stepSchema, viewportSchema } from "../checks/page.js";
import type { Check } from "../checks/verdict.js";
import { nameRule, playSchema } from "../front/play.js";

/** The only properties a rewind may set. Longhands, so one never brings another along. */
export const FIELDS = [
  "background-color",
  "color",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
] as const;
export type Field = (typeof FIELDS)[number];

/** Short names for what people choose. */
export const GROUPS = {
  background: ["background-color"],
  text: ["color"],
  border: ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color"],
  corners: ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"],
} as const satisfies Record<string, readonly Field[]>;
export type Group = keyof typeof GROUPS;

/** An observed value: a colour as #rrggbb, a corner in CSS px, or why it cannot be carried over. */
export type FieldValue = { value: string | number } | { no: string };
export type FieldValues = Record<Field, FieldValue>;

const isRadius = (f: Field): boolean => f.endsWith("radius");
/** No corner is larger than this, CSS px. */
const MAX_RADIUS = 4096;

/** The CSS value of a field. Nothing but a six-digit colour or a plain px length gets through. */
export function encodePaint(field: Field, value: unknown): string {
  if (!FIELDS.includes(field)) throw new InputError(`${String(field).slice(0, 40)} cannot be brought back.`);
  if (isRadius(field)) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_RADIUS) return `${value}px`;
  } else if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  throw new InputError(`That is not a value ${field} can be set to.`);
}

/** Groups and single properties as a list of fields, each once, in a fixed order. */
export function expandFields(names: readonly string[]): Field[] {
  const picked = new Set<Field>();
  for (const n of names) {
    if (Object.hasOwn(GROUPS, n)) for (const f of GROUPS[n as Group]) picked.add(f);
    else if ((FIELDS as readonly string[]).includes(n)) picked.add(n as Field);
    else throw new InputError(`"${n.slice(0, 60)}" cannot be brought back. Choose from: ${[...Object.keys(GROUPS), ...FIELDS].join(", ")}.`);
  }
  if (!picked.size) throw new InputError(`Say what to bring back: ${Object.keys(GROUPS).join(", ")}, or a single property.`);
  return FIELDS.filter((f) => picked.has(f));
}

const selector = z.string().min(1).max(400);
const typeStep = z.object({ op: z.literal("type"), target: selector, text: z.string().max(200) }).strict();
const expectStep = z
  .object({
    op: z.literal("expect"),
    target: selector,
    is: z.enum(["count", "text", "value", "visible", "hidden", "focused", "state"]),
    /** For count: how many visible elements. For text and value: the exact words. For state: the attribute's value. */
    value: z.union([z.string().max(300), z.number().int().min(0).max(10_000)]).optional(),
    /** For state. */
    name: z.string().regex(/^(aria-[a-z]+|checked|disabled|selected|open)$/).optional(),
  })
  .strict()
  .refine((e) => (e.is === "count" ? typeof e.value === "number" : ["text", "value", "state"].includes(e.is) ? typeof e.value === "string" : e.value === undefined), "count needs a number; text, value and state need a string; visible, hidden and focused need none")
  .refine((e) => (e.is === "state") === (e.name !== undefined), "state needs a name such as aria-pressed; nothing else has one");
export type ExpectStep = z.infer<typeof expectStep>;
export type TypeStep = z.infer<typeof typeStep>;

const behaviour = z
  .object({ id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, { error: (issue) => nameRule(issue.input, 40) }), steps: z.array(z.union([expectStep, typeStep, stepSchema])).min(1).max(40) })
  .strict()
  .refine((b) => b.steps.some((s) => s.op === "expect"), "a behaviour needs at least one expect step")
  .refine((b) => b.steps.some((s) => s.op !== "expect"), "a behaviour needs something to do before what is expected");
export type Behaviour = z.infer<typeof behaviour>;

const unique = (list: readonly unknown[]): boolean => new Set(list).size === list.length;

/** The component file: which part of which page, and what must survive a change of its look. */
export const componentSchema = z
  .object({
    version: z.literal(1),
    component: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/, { error: (issue) => nameRule(issue.input) }),
    url: z.string().min(1),
    /** The one element whose look is kept and brought back. */
    target: selector,
    viewport: viewportSchema,
    /** Other window widths to check. */
    widths: z.array(z.number().int().min(200).max(10_000)).max(3).default([]),
    colorScheme: z.enum(["light", "dark"]).default("light"),
    /** Name of the state the steps lead to. Looks of different states are kept apart. */
    state: z.string().regex(/^[\w-]{1,40}$/).default("open"),
    steps: z.array(stepSchema).max(30).default([]),
    /** CSS selectors painted over before any picture is written. */
    redact: z.array(selector).max(30).default([]),
    /** CSS selectors of parts that change by themselves (a clock, a score). Not compared. */
    ignore: z.array(selector).max(30).default([]),
    /** CSS selectors of other parts that must stay exactly as they are. */
    keep: z.array(selector).max(20).default([]),
    /** CSS selectors inside the component that may take over its text colour. */
    mayInherit: z.array(selector).max(30).default([]),
    /** What has to work as it does today. */
    checks: z.array(behaviour).max(8).default([]),
    /** States, content to vary and timings, for the checks that play with the part. Rewind does not use it. */
    play: playSchema.optional(),
  })
  .strict()
  .refine((s) => unique(s.checks.map((c) => c.id)), "every behaviour needs an id of its own")
  .refine((s) => unique([s.viewport.width, ...s.widths]), "every width once")
  .refine((s) => unique(s.keep), "every keep selector once");
export type Component = z.infer<typeof componentSchema>;

/** Changes when anything in the component file does, so requirements cannot be dropped after a preview. */
export const componentDigest = (c: Component): string => sha256(JSON.stringify(c)).slice(0, 32);

export const widthsOf = (c: Component): number[] => [c.viewport.width, ...c.widths];

export type RewindStatus = "preview-passed" | "verified-after-edit" | "failed" | "incomplete";

/**
 * The result of a preview or a verification. `required` is put together from the component file and the
 * locks, never from what was reported: a missing, doubled or unexpected answer is not a pass.
 */
export function rewindStatus(phase: "preview" | "fresh-source", required: readonly string[], results: readonly Pick<Check, "id" | "verdict">[]): RewindStatus {
  const expected = new Set(required);
  if (!expected.size || expected.size !== required.length || required.some((k) => !k.trim())) return "incomplete";
  if (phase !== "preview" && phase !== "fresh-source") return "incomplete";
  const seen = new Set<string>();
  let missing = false;
  let failed = false;
  for (const r of results) {
    if (!expected.has(r.id) || seen.has(r.id)) missing = true;
    seen.add(r.id);
    if (r.verdict === "fail") failed = true;
    else if (r.verdict !== "pass") missing = true;
  }
  if (failed) return "failed";
  if (missing || required.some((k) => !seen.has(k))) return "incomplete";
  return phase === "preview" ? "preview-passed" : "verified-after-edit";
}
