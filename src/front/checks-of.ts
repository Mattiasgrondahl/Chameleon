import { InputError } from "../errors.js";
import { sha256 } from "../checks/baseline.js";
import type { LoadedPart } from "./part.js";

export const LAYOUT = "layout";
/** A name for an id, at most 40 characters. What is cut off, or left out as a letter we do not write, still counts: a short hash keeps two such names apart. */
export function slug(s: string): string {
  const all = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "part";
  return all.length > 40 || /[^\x00-\x7f]/.test(s) ? `${all.slice(0, 33)}-${sha256(s).slice(0, 6)}` : all;
}
/** Two selectors of "keep" can give one name, as ".card" and "#card" do. Only then a hash keeps them apart. */
export function stillId(selector: string, keep: readonly string[]): string {
  const name = slug(selector);
  return keep.some((k) => k !== selector && slug(k) === name) ? `still-${name.slice(0, 33)}-${sha256(selector).slice(0, 6)}` : `still-${name}`;
}

/**
 * Every check this part requires, from its file. A run reports on all of them, whatever came back: a
 * recipe can name some of these, and cannot leave one out.
 */
export function requiredChecks(p: LoadedPart): string[] {
  const { part } = p;
  const ids = [LAYOUT, ...Object.keys(part.play?.see ?? {}), ...part.checks.map((c) => c.id), ...part.keep.map((s) => stillId(s, part.keep))];
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) throw new InputError(`The part file uses the name "${twice}" for two things. Every check needs a name of its own.`);
  return ids;
}
