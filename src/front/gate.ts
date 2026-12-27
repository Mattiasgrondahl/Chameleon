// Who may do what. Asking for something, being able to do it and being allowed to do it are three
// separate questions, and only this file answers the last one.
//
//   look   open a page and measure it
//   try    CSS values in a throwaway page, when the command that was used is about trying them
//   play   click through the page or swap its content, in a throwaway page
//   save   write a recipe into the project
//
// There is no operation for approving a baseline: only `design-inspector approve`, typed by the owner, does that.

export type Operation = "menu" | "look" | "try" | "play" | "save";
export type Budget = "quick" | "standard" | "deep";
export const BUDGETS = ["quick", "standard", "deep"] as const satisfies readonly Budget[];

export interface Gate {
  available: boolean;
  /** One page, picture or part is named. */
  targetBound: boolean;
  /** The target lies inside this project (or is a bundled example). */
  scopeValid: boolean;
  /** Worked out from what the owner allowed (grants.ts), never from a spec, a recipe or a page. */
  trustedGrant: boolean;
  /** The work happens in a page that is thrown away. */
  isolated: boolean;
  /** Decides how much is looked at. It never allows anything. */
  budget: Budget;
}

export type Decision = "show-help" | "unavailable" | "blocked" | "need-target" | "need-permission" | "allowed";

export function gate(op: Operation, g: Gate): Decision {
  if (op === "menu") return "show-help";
  if (!g.available) return "unavailable";
  if (!g.scopeValid) return "blocked";
  if (!g.targetBound) return "need-target";
  if (op === "look") return "allowed";
  if (!g.trustedGrant) return "need-permission";
  if (op === "save") return "allowed";
  return g.isolated ? "allowed" : "blocked";
}

/** Hard limits of one run: pages opened, and time. */
export const LIMITS: Record<Budget, { pages: number; ms: number }> = {
  quick: { pages: 8, ms: 60_000 },
  standard: { pages: 30, ms: 150_000 },
  deep: { pages: 90, ms: 400_000 },
};
