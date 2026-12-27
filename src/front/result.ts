// The one result all simple commands give. The terminal, the MCP tool and the report page only format it.
import type { Check, Verdict } from "../checks/verdict.js";
import type { Film } from "../scene/common.js";
import type { LoadedPart } from "./part.js";
import type { FrontKind } from "./specs.js";

/** Something the person can do next. The command for a terminal is made from it (specs.ts). */
export interface Action {
  label: string;
  check: string;
  spec: Record<string, unknown>;
}

/** Why there is no answer: something has to be named, allowed or installed first. */
export type Need = "target" | "input" | "permission" | "browser";

export interface FrontResult {
  verdict: Verdict;
  /** The strongest finding in one line. */
  headline: string;
  checks: Check[];
  /** Short: it is part of the reply. */
  details?: Record<string, unknown>;
  /** Only in the result file. */
  full?: Record<string, unknown>;
  /** More sentences for the report page. */
  lead?: string[];
  /** What a picture shows, also in words, on the report page. */
  list?: { title: string; items: string[] };
  evidence?: string[];
  films?: Film[];
  notes?: string[];
  /** What was looked at, in one phrase: "4 widths, 2 states". */
  tested?: string;
  /** What was not, and why. */
  skipped?: string[];
  next?: Action[];
  needs?: Need;
  part?: LoadedPart;
  /** Conditions each finding was seen under, by its id, for a later "why". */
  where?: Record<string, unknown>;
}

/** The answer when one thing is missing: a question, not a guess. */
export const ask = (needs: Need, question: string, next: Action[] = []): FrontResult => ({ verdict: "unknown", headline: question, checks: [], needs, next });

export const action = (label: string, check: FrontKind, spec: Record<string, unknown> = {}): Action => ({ label, check, spec });
