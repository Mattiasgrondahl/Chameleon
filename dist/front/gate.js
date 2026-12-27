// Who may do what. Asking for something, being able to do it and being allowed to do it are three
// separate questions, and only this file answers the last one.
//
//   look   open a page and measure it
//   try    CSS values in a throwaway page, when the command that was used is about trying them
//   play   click through the page or swap its content, in a throwaway page
//   save   write a recipe into the project
//
// There is no operation for approving a baseline: only `design-inspector approve`, typed by the owner, does that.
export const BUDGETS = ["quick", "standard", "deep"];
export function gate(op, g) {
    if (op === "menu")
        return "show-help";
    if (!g.available)
        return "unavailable";
    if (!g.scopeValid)
        return "blocked";
    if (!g.targetBound)
        return "need-target";
    if (op === "look")
        return "allowed";
    if (!g.trustedGrant)
        return "need-permission";
    if (op === "save")
        return "allowed";
    return g.isolated ? "allowed" : "blocked";
}
/** Hard limits of one run: pages opened, and time. */
export const LIMITS = {
    quick: { pages: 8, ms: 60_000 },
    standard: { pages: 30, ms: 150_000 },
    deep: { pages: 90, ms: 400_000 },
};
