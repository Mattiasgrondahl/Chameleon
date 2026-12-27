// Inspect with trials (option `trials`): what the visual debugger saw when it tried a change, told
// through the ordinary findings. Without trials a shared cause is a likely one, worked out from the
// boxes (diagnose.ts). A trial can support it, put another one first, or show that it was wrong:
// a finding is a side effect here only when it really went away in the page the change was tried on.
import { runTrials, cssText, type DebugOptions, type DebugResult, type TrialRun, type TrialStart } from "./checks/debug.js";
import { supportedTrial } from "./compact.js";
import type { Finding, FindingCategory, Severity } from "./types.js";

const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
const big = (f: Finding): boolean => f.severity !== "low";

/** Try changes for an inspection. `compared` are its findings as compared, `passive` those with likely causes first. */
export async function inspectWithTrials(o: DebugOptions, start: TrialStart, compared: Finding[], passive: Finding[]): Promise<{ findings: Finding[]; trial: DebugResult }> {
  const run = await runTrials(o, { ...start, passive });
  return { findings: tellTrials(compared, passive, run), trial: run.result };
}

/** How the ordinary findings name what a CSS property sets. */
function partOf(property: string): { category: FindingCategory; property: string } {
  if (/^((column|row)-)?gap$/.test(property)) return { category: "spacing", property: "gap" };
  if (/^(padding|margin)/.test(property)) return { category: "spacing", property: property.startsWith("p") ? "padding" : "margin" };
  if (/^(justify|align)-/.test(property)) return { category: "spacing", property };
  if (/^(max-|min-)?(width|inline-size)$|^flex(-basis)?$/.test(property)) return { category: "size", property: "width" };
  if (/^(max-|min-)?(height|block-size)$/.test(property)) return { category: "size", property: "height" };
  if (/color$/.test(property)) return { category: "color", property };
  if (/radius$/.test(property)) return { category: "border-radius", property: "border-radius" };
  if (/^(font|line|letter|text|white)-/.test(property)) return { category: "typography", property };
  return { category: "size", property };
}

const says = (f: Finding, part: ReturnType<typeof partOf>): boolean =>
  f.category === part.category && (f.property === part.property || (part.category === "size" && (f.property ?? "").includes(part.property)) || (part.property === "gap" && f.property === "row-spacing"));

/** The findings of an inspection with what the trials showed. */
export function tellTrials(raw: Finding[], passive: Finding[], run: TrialRun): Finding[] {
  const { result, after } = run;
  const best = supportedTrial(result);
  if (!best || !after || result.primary?.explanation === "likely") {
    // A likely cause whose change was tried and made nothing better was wrong: say what was measured.
    const wrong = (f: Finding) => {
      const on = result.trials.filter((t) => t.change.selectors.includes(f.element ?? ""));
      return on.length > 0 && on.every((t) => t.verdict === "no-improvement");
    };
    return passive.some((f) => big(f) && /Not tried yet\./.test(f.suggestion) && wrong(f)) ? raw : passive;
  }
  const { selectors, css } = best.change;
  const names = Object.keys(css);
  const part = partOf(names[0]);
  const left = new Set(after.filter(big).map((f) => f.key));
  const rawBig = new Map(raw.filter(big).map((f) => [f.key, f]));
  const isOwn = (f: Finding) => selectors.includes(f.element ?? "") && says(f, part);
  const own = [passive, raw].map((list) => list.filter((f) => big(f) && isOwn(f))).find((list) => list.length) ?? [];
  const gone = [...rawBig.values()].filter((f) => !isOwn(f) && !left.has(f.key));
  const severity = [...own, ...gone].reduce<Severity>((s, f) => (RANK[f.severity] < RANK[s] ? f.severity : s), "medium");

  const widths = [...new Set(best.guards.flatMap((g) => /^width-(\d+)$/.exec(g.id)?.[1] ?? []))];
  const tie = result.primary?.alternatives ?? [];
  const suggestion =
    `Tried in a throwaway page: ${cssText(css)} on ${selectors[0]}${selectors.length > 1 ? ` and ${selectors.length - 1} like it` : ""}. ` +
    `${best.unit === "css-px" ? "Box error" : "Changed pixels"} ${best.errorBefore} before, ${best.errorAfter} with it; nothing broke at ${widths.join(" and ")} px. ` +
    (tie.length ? `This fits equally well: ${tie.join(" or ")}. Read the source to choose. ` : "Set it where the source defines it. ") +
    (gone.length ? `${gone.length} other finding${gone.length > 1 ? "s go" : " goes"} away with it.` : "Then re-inspect.");
  const told = { severity, confidence: tie.length ? ("medium" as const) : ("high" as const), suggestion };
  const lead: Finding[] = own.length
    ? own.map((f) => ({ ...f, ...told }))
    : selectors.map((element, i): Finding => {
        const region = [...raw, ...passive].find((f) => f.element === element && f.region)?.region;
        // Declarations are applied element by element or property by property; with one of either the place is the same.
        const before = names.length === 1 || selectors.length === 1 ? run.applied?.[i]?.before : undefined;
        return { ...told, key: `${part.category}|${element}|${part.property}`, ...part, basis: "estimated", ...(region ? { region } : {}), element, expected: `${names[0]} ≈ ${css[names[0]]}`, actual: `${names[0]} ${before || "as on the page"}` };
      });

  const leadKeys = new Set(lead.map((f) => f.key));
  const aboutThis = (f: Finding, element: string | undefined) => f.suggestion.startsWith("Probably a side effect of") && f.suggestion.includes(` finding on ${element}. Fix that first`);
  const rest = passive.flatMap((f): Finding[] => {
    if (leadKeys.has(f.key)) return [];
    const was = rawBig.get(f.key);
    if (was && !left.has(f.key)) return [{ ...was, severity: "low", confidence: "low", suggestion: `A side effect of the ${lead[0].category} finding on ${lead[0].element}: it went away when that was tried. Fix that first, then re-inspect.` }];
    // Said to follow from this cause, and still there with the change in place: a finding of its own.
    if (was && !big(f) && selectors.some((s) => aboutThis(f, s))) return [was];
    // A likely cause that no comparison reported. It stays when something of it is left.
    if (big(f) && !raw.some((r) => r.key === f.key)) {
      const holds = result.remaining.some((c) => c.target === f.element) || passive.some((g) => left.has(g.key) && aboutThis(g, f.element));
      return holds ? [f] : [];
    }
    return [f];
  });
  // A second mistake that the first one covered up: it can only be measured with the change in place.
  const alreadyTold = new Set([...lead, ...rest].filter(big).map((f) => f.element));
  // Boxes in a row push each other along, so only the first of them is measured from the right place.
  const second = after
    .filter((f) => big(f) && (f.category === "size" || f.category === "spacing") && !alreadyTold.has(f.element) && result.remaining.some((c) => c.target === f.element))
    .sort((a, b) => (a.region ? a.region.x + a.region.y : 0) - (b.region ? b.region.x + b.region.y : 0))
    .slice(0, 1)
    .map(({ region: _region, ...f }): Finding => ({ ...f, confidence: f.confidence === "high" ? "medium" : f.confidence, suggestion: `Seen with that change in place, not before: ${f.suggestion}` }));
  const again = new Set(second.map((f) => f.key));
  // The tried change first among equals; the rest keeps its order.
  return [...lead, ...second, ...rest.filter((f) => !again.has(f.key))].map((f, i) => ({ f, i })).sort((a, b) => RANK[a.f.severity] - RANK[b.f.severity] || a.i - b.i).map((x) => x.f);
}
