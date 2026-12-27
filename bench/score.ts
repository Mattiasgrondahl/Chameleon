/**
 * Benchmark answer matching, shared by bench/run.ts (raw analyzer output) and bench/tokens.ts
 * (compact MCP output), so both are scored by the same rules. Moved here unchanged from run.ts.
 */
import type { FindingCategory } from "../src/types.js";
import type { Answer } from "./scenarios.js";

/** The fields a match looks at: a raw finding, or a compact problem with its selector. */
export interface Matchable {
  category: FindingCategory;
  element?: string;
  property?: string;
}

export function matches(f: Matchable, answers: Answer[]): boolean {
  return answers.some(
    (a) =>
      a.category.includes(f.category) &&
      f.element !== undefined &&
      a.element.test(f.element) &&
      (a.property === undefined || (f.property !== undefined && a.property.test(f.property))),
  );
}

// Strict scoring (added 2026-12-17). The answers above stay as they are; strict scoring only adds
// one check on top: a finding that names a specific style property (font-size, font-weight, a
// colour, ...) must name one the scenario actually changed, read from the scenario's injected CSS.
// So a font-size finding no longer counts for a font-weight mistake. Spacing, size and position
// properties are not checked: a padding change legitimately shows up as moved or resized boxes.
const SPECIFIC = /^(font-size|font-weight|font-family|line-height|letter-spacing|color|background(-color)?|border(-\w+)?-color|border-radius)$/;
const family = (p: string) => (/^background/.test(p) ? "background-color" : /^border(-\w+)?-color$/.test(p) ? "border-color" : p);

/** Specific properties the scenario's CSS changes (empty for body edits). */
export function changedProperties(css: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const m of (css ?? "").matchAll(/([a-z-]+)\s*:/g)) if (SPECIFIC.test(m[1])) out.add(family(m[1]));
  return out;
}

/** A lenient match whose property, if specific, is one the scenario changed. */
export function matchesStrict(f: Matchable, answers: Answer[], changed: Set<string>): boolean {
  if (!matches(f, answers)) return false;
  if (f.property === undefined || !SPECIFIC.test(f.property)) return true;
  return changed.has(family(f.property));
}
