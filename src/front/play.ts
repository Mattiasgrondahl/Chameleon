// What a part file says about playing with the part: its states, what must stay visible, and which
// content may be swapped for test content. Everything here is a name or a selector of the owner's own
// page. There is no field for a script, a value to insert, a permission or a verdict.
import { z } from "zod";
import { stepSchema } from "../checks/steps.js";

const selector = z.string().min(1).max(400);
/** What a refused name should have looked like. The length is only said to a name that is too long. */
export const nameRule = (name: unknown, most = 60): string => `small letters, digits and dashes${typeof name === "string" && name.length > most ? `, at most ${most} characters` : ""}`;
/** Names a recipe or a command uses. */
export const nameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/, { error: (issue) => nameRule(issue.input) });
const named = <T extends z.ZodType>(value: T, most: number) => z.record(nameSchema, value).refine((r) => Object.keys(r).length <= most, `at most ${most}`);

const timing = z
  .object({
    /** What starts it. Taken once for each measurement, on a fresh page. */
    trigger: stepSchema,
    /** It counts as finished when a person can see this, at rest (or, with `gone`, no longer see it). */
    ready: selector,
    gone: z.boolean().optional(),
    /** Slowest time that is acceptable, in ms. Without it nothing is called too slow. */
    mostMs: z.number().positive().max(60_000).optional(),
  })
  .strict();
export type Timing = z.infer<typeof timing>;

const cssValue = z.object({ selector, property: z.string().min(1).max(60), value: z.string().min(1).max(200) }).strict();

export const playSchema = z
  .object({
    /** Further states, each with the steps that lead there from the state the part file opens. */
    states: named(z.array(stepSchema).min(1).max(30), 12).optional(),
    /** Parts a person must always be able to see and reach, by a name of your own. */
    see: named(selector, 20).optional(),
    /** Labels that hold names or words, and may be filled with longer ones. */
    text: z.array(selector).min(1).max(10).optional(),
    /** The repeated item of a list, and the most copies the page should cope with. */
    list: z.object({ item: selector, most: z.number().int().min(2).max(200).default(60) }).strict().optional(),
    /** Pictures that may be missing. */
    images: selector.optional(),
    /** The page supports right-to-left text. */
    rtl: z.boolean().optional(),
    /** The attribute that switches the loading state on. */
    loading: z.object({ target: selector, attribute: z.enum(["aria-busy", "data-state", "data-loading"]), value: z.string().regex(/^[\w-]{1,40}$/) }).strict().optional(),
    /** CSS changes worth previewing, by a name of your own. They are tried in a throwaway page, never written anywhere. */
    changes: named(z.array(cssValue).min(1).max(6), 8).optional(),
    /** What a change is meant to reach: this edge of this element has this size, at the size the part file opens. */
    goal: z.object({ selector, what: z.enum(["width", "height", "left", "top"]), px: z.number().min(0).max(10_000) }).strict().optional(),
    /** Interactions that can be timed. */
    timing: named(timing, 8).optional(),
  })
  .strict();
export type Play = z.infer<typeof playSchema>;

/** Every content variation the engine knows. A recipe names them; it cannot bring its own. */
export const SCENARIOS = {
  normal: "The content as it is.",
  "long-label": "Names are several words longer.",
  "unbroken-label": "Names are one long word without a space.",
  localized: "Words are about 40% longer and have accents, as in a translation.",
  rtl: "The part runs from right to left.",
  "empty-list": "The list has no items.",
  "one-item": "The list has one item.",
  "many-items": "The list has as many items as the part file allows.",
  "missing-images": "Pictures do not load.",
  loading: "The loading state is on.",
  "large-text": "Text is 1.3 times as large.",
} as const;
export type Scenario = keyof typeof SCENARIOS;
export const SCENARIO_NAMES = Object.keys(SCENARIOS) as Scenario[];

/** Why a part cannot be tried with a scenario, or undefined when it can. */
export function unsupported(play: Play | undefined, s: Scenario): string | undefined {
  if (s === "normal" || s === "large-text") return undefined;
  if (s === "long-label" || s === "unbroken-label" || s === "localized") return play?.text ? undefined : 'the part file lists no "text"';
  if (s === "rtl") return play?.rtl ? undefined : 'the part file does not say "rtl": true';
  if (s === "missing-images") return play?.images ? undefined : 'the part file names no "images"';
  if (s === "loading") return play?.loading ? undefined : 'the part file describes no "loading" switch';
  return play?.list ? undefined : 'the part file describes no "list"';
}
