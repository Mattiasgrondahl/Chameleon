import { randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { InputError } from "./errors.js";
import type { Progress } from "./history.js";
import type { CompareResult, Finding, FindingCategory, Severity } from "./types.js";

export interface ReportMeta {
  referenceName: string;
  currentSource: string;
  generatedAt: string;
  threshold: number;
  browserVersion?: string;
}

export interface ReportPaths {
  dir: string;
  json: string;
  html: string;
  diffPng: string;
  currentPng: string;
  referencePng: string;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const MATCH_RATIO_NOTE =
  "Share of compared pixels within the colour threshold. Not a perceptual or design-accuracy score: large flat backgrounds inflate it and small meaningful changes barely move it.";

export function buildJson(result: CompareResult, meta: ReportMeta, progress?: Progress): object {
  return {
    tool: "design-inspector",
    schemaVersion: 2,
    meta,
    // The previous round's problem signatures only drive the MCP follow-up; not report data.
    // previousProblems stays: get_findings needs it to page through problems in the same order as
    // the MCP result (new and changed first). It holds ids and value signatures only.
    progress,
    domAnalysis: result.domAnalysis,
    warnings: result.warnings,
    canvas: result.canvas,
    referenceSize: result.referenceSize,
    currentSize: result.currentSize,
    diffPixels: result.diffPixels,
    comparedPixels: result.totalPixels,
    matchRatio: result.matchRatio,
    matchRatioNote: MATCH_RATIO_NOTE,
    regions: result.regions,
    findings: result.findings,
    ...(result.trial ? { trial: result.trial } : {}),
    ...(result.selectorTotals ? { selectorTotals: result.selectorTotals } : {}),
    ...(result.belowPx ? { belowPx: result.belowPx } : {}),
  };
}

/** What was left out when the page is taller than what was captured. */
export function belowNote(result: CompareResult): string | undefined {
  return result.belowPx ? `Only the first ${result.canvas.height} px of the page were compared. The page goes on below.` : undefined;
}

/** Warnings (InspectOutcome.warningCodes) that put the findings in doubt until the design file is checked. */
const DOUBTFUL_DESIGN = new Set(["retina-reference", "clear-reference", "empty-reference", "bar-on-design", "partial-reference"]);

/** Plain names for the three severities. */
const SEVERITY_WORD: Record<Severity, string> = { high: "big", medium: "medium", low: "small" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * One plain sentence that says how the page stands: what to fix and what to ignore.
 * "3 things to fix (2 big, 1 medium), 5 small ones you can ignore".
 */
export function verdictLine(result: CompareResult, progress?: Progress): string {
  const n: Record<Severity, number> = { high: 0, medium: 0, low: 0 };
  for (const f of result.findings) n[f.severity]++;
  const fix = n.high + n.medium;
  const small = n.low === 1 ? "1 small one" : `${n.low} small ones`;
  if (fix === 0 && n.low === 0) {
    // Zero findings is not proof of a match: warnings (and masked areas, which are not visible here) can hide differences.
    const caveat = result.warnings.length ? " (but read the warnings first)" : "";
    return `No differences found${caveat}`;
  }
  if (fix === 0) {
    const lead = progress?.status === "target-reached" ? "Done: nothing big left" : "Nothing big to fix";
    // A warning about the design file can be why they are small.
    return `${lead}, ${small} you can ignore (look at them by eye)${result.warningCodes?.length ? ", but read the warnings first" : ""}`;
  }
  const parts = [n.high ? `${n.high} ${SEVERITY_WORD.high}` : "", n.medium ? `${n.medium} ${SEVERITY_WORD.medium}` : ""].filter(Boolean);
  const head = `${plural(fix, "thing", "things")} to fix (${parts.join(", ")})`;
  return n.low ? `${head}, ${small} you can ignore` : head;
}

/** "padding-left" -> "padding left". Used only inside sentences; escaped later for HTML. */
const words = (property: string) => property.replace(/[-_]+/g, " ").trim().toLowerCase();

/** Plain colour wording for the two colour properties; anything else falls back to words(). */
const COLOR_NOUN: Record<string, string> = { color: "text colour", "background-color": "background colour" };

/** Opening phrase per category. A property, when present, names the thing more precisely. */
const LEAD: Record<FindingCategory, (property?: string) => string> = {
  "size-mismatch": () => "Your page is a different size from the design",
  "visual-difference": () => "This area looks different from the design",
  // The property already names the space ("padding left", "gap", "row spacing"): no extra noun.
  spacing: (p) => (p ? `The ${words(p)} is off` : "The spacing is off"),
  position: () => "Something is in the wrong place",
  size: (p) => (p ? `The ${words(p)} is wrong` : "Something is the wrong size"),
  color: (p) => `The ${(p && (COLOR_NOUN[p] ?? words(p))) || "colour"} is different`,
  typography: (p) => (p ? `The ${words(p)} is different` : "The text styling is different"),
  "border-radius": () => "The corner rounding is different",
  "missing-element": () => "Something from the design is missing",
  "unexpected-element": () => "There is something extra that is not in the design",
  // Most content findings are an element that moved or resized, not changed text: stay neutral.
  content: () => "This text or its box may be different",
};

/**
 * A plain sentence for one finding, raw selector in parentheses. Unknown categories fall
 * back to the old technical format so nothing is ever lost.
 */
export function describeFinding(f: Finding): string {
  const lead = LEAD[f.category];
  if (!lead) {
    const target = [f.element, f.property].filter(Boolean).join(" ");
    return `${f.category}${target ? ` ${target}` : ""}: expected ${f.expected}; actual ${f.actual}`;
  }
  const where = f.element ? ` (${f.element})` : "";
  // For these two the expected text is already a full description.
  if (f.category === "missing-element" || f.category === "unexpected-element") return `${lead(f.property)}${where}. ${f.expected}`;
  // The content finding's expected text is a placeholder: the actual text says what was seen.
  // Without quoted text the element is a box (an icon, an avatar), not text: say so.
  if (f.category === "content") {
    if (f.actual.startsWith('"')) return `${lead(f.property)}${where}: ${f.actual}`;
    const far = /^Element was not found in the reference within (\d+px)$/.exec(f.actual);
    const detail = far ? `it was not found within ${far[1]} of its place in the design` : lowerFirst(f.actual);
    return `This part may have moved, changed or be missing${where}: ${detail}`;
  }
  // Pixel-only findings: name the two colours instead of the analyser's region statistics.
  if (f.category === "visual-difference") {
    const ref = /differing pixels are (#[0-9a-f]{6})/i.exec(f.expected)?.[1];
    const cur = /differing pixels are (#[0-9a-f]{6})/i.exec(f.actual)?.[1];
    if (ref && cur) return `${lead(f.property)}${where}: the changed pixels are about ${ref} in the design and ${cur} on your page`;
    return `${lead(f.property)}${where}: ${lowerFirst(f.actual)}`;
  }
  // expected and actual are not always the same kind of value (a space change next to a position).
  const pos = /^top-left\s*(\(.*\))\s*$/.exec(f.actual);
  if (pos) return `${lead(f.property)}${where}: the design has ${f.expected}; your page has it at ${pos[1]}`;
  return `${lead(f.property)}${where}: the design has ${f.expected}; your page has ${f.actual}`;
}

/** "Element was ..." becomes "element was ...", for use after a colon. Hex values and selectors are left alone. */
function lowerFirst(s: string): string {
  return /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}

/**
 * Sentence for the person, from forUser.problems: no selector (it is in findings[] for when they
 * ask) and a note saying which number is a rough guess. When the finding names an element and a
 * CSS property, the page's value comes from the browser and is exact; only the design's value was
 * read off the image. Big and medium findings only.
 */
export function describeForUser(f: Finding): string {
  const full = describeFinding(f);
  // Remove the exact selector text: selectors can hold nested parentheses (:nth-of-type(2)).
  const sentence = f.element ? full.replace(` (${f.element})`, "") : full;
  if (f.basis !== "estimated") return sentence;
  return f.element && f.property
    ? `${sentence} (the design's number is a rough guess read off the image; your page's number is exact)`
    : `${sentence} (rough guess, check by eye)`;
}

/** Plain importance label, with a caution when the number is only a rough guess. */
export function friendlyTag(f: Finding): string {
  const tag = f.severity === "high" ? "Big difference" : f.severity === "medium" ? "Noticeable" : "Minor";
  return f.basis === "estimated" && f.confidence === "low" ? `${tag} (rough guess, check by eye)` : tag;
}

const STATUS_PHRASE: Record<Progress["status"], string> = {
  "first-run": "first look",
  improved: "making progress",
  regressed: "got worse",
  stalled: "no progress",
  "target-reached": "nothing big left",
  "limit-reached": "round limit reached",
};

/** "Round 2 of 6: no progress, stopping." plus the reason and resolved/new counts. */
function roundLine(p: Progress): string {
  return (
    `Round ${p.iteration} of ${p.maxIterations}: ${STATUS_PHRASE[p.status]}, ${p.shouldContinue ? "keep going" : "stopping"}. ${p.reason}` +
    (p.resolved.length ? ` Fixed ${p.resolved.length}.` : "") +
    (p.introduced.length ? ` New ${p.introduced.length}.` : "")
  );
}

/**
 * 2 to 4 plain lines on what to do next, chosen from the loop state. Problems are named by their
 * number in the list, or by `ids` (one per finding) where the reader has no numbered list.
 */
export function nextSteps(result: CompareResult, progress?: Progress, audience: "agent" | "user" = "agent", ids?: string[]): string[] {
  const fixNums = result.findings.flatMap((f, i) => (f.severity === "low" ? [] : [ids?.[i] ?? i + 1])).slice(0, 3);
  const top = `${ids ? "" : fixNums.length > 1 ? "items " : "item "}${fixNums.join(", ")}`;
  const steps: string[] = [];
  const status = progress?.status ?? "first-run";
  if (fixNums.length && result.warningCodes?.some((c) => DOUBTFUL_DESIGN.has(c))) {
    // The warning can be wrong (a design that really is that wide), so the way on is said too.
    steps.push(`Change nothing yet: read the warnings and check the design file first. If they do not apply to it, fix ${top}.`);
  } else if (fixNums.length && result.warningCodes?.includes("other-page")) {
    // A login or error page must not be styled after the design. It can be the meant one (a 404 design).
    steps.push(`Change nothing yet: read the warnings, this may not be the page you meant. If it is, fix ${top}.`);
  } else if (status === "regressed") {
    // Checked first: a regression that leaves only small findings is still a regression.
    steps.push("Undo the last change first: it made things worse.");
    steps.push(fixNums.length ? `Then fix ${top} and run the check again.` : "Then run the check again.");
  } else if (status === "target-reached" || fixNums.length === 0) {
    steps.push(result.findings.length ? "Nothing big is left. Look at the small ones by eye in report.html." : "No differences were found. Check the page by eye against the design.");
    steps.push("If something still looks off to you, say what and where.");
  } else if (status === "limit-reached" || (status === "stalled" && progress && !progress.shouldContinue)) {
    if (audience === "user") {
      steps.push("The fixing rounds have stopped. What is left could not be fixed automatically.");
      steps.push("Look at the difference pictures in the report and decide what to change by hand.");
    } else {
      steps.push("Stop here and tell the user what is left and what could not be fixed.");
      steps.push("Point them to report.html to see the differences.");
    }
  } else if (status === "stalled") {
    steps.push(`Try a different fix for ${top}; if that fails too, stop.`);
    steps.push("Run the check again after the change.");
  } else {
    steps.push(`Fix ${top} first.`);
    steps.push("Run the check again to see if it helped.");
  }
  if (result.findings.some((f) => f.basis === "estimated" && f.confidence === "low")) {
    steps.push("Items marked rough guess are read off the image: check them by eye before changing code.");
  }
  return steps.slice(0, 4);
}

export function summarize(result: CompareResult, progress?: Progress, limit = 10): string {
  const pct = (result.matchRatio * 100).toFixed(2);
  const lines = [verdictLine(result, progress)];
  if (progress) lines.push(roundLine(progress));
  if (result.warnings.length) {
    lines.push("Check first:");
    for (const w of result.warnings) lines.push(`  - ${w}`);
  }
  const below = belowNote(result);
  if (below) lines.push(below);
  lines.push(`Findings: ${result.findings.length}`);
  result.findings.slice(0, limit).forEach((f, i) => {
    lines.push(`  ${i + 1}. ${friendlyTag(f)}: ${describeFinding(f)}`);
    lines.push(`     [${f.severity}/${f.confidence} ${f.basis}] ${f.category} expected ${f.expected}; actual ${f.actual}`);
    lines.push(`     -> ${f.suggestion}`);
  });
  if (result.findings.length > limit) lines.push(`  ... ${result.findings.length - limit} more in report.json`);
  lines.push("Next steps:");
  for (const s of nextSteps(result, progress, "user")) lines.push(`  - ${s}`);
  // The pixel match is only a footnote: it is not a design-accuracy score.
  lines.push(
    `(Footnote: pixel match ${pct}%, ${result.diffPixels} of ${result.totalPixels} compared pixels differ. ` +
      `Reference ${result.referenceSize.width}x${result.referenceSize.height}, implementation ${result.currentSize.width}x${result.currentSize.height}` +
      (result.domAnalysis ? ", DOM analysis on" : ", pixel-only (no DOM)") +
      ")",
  );
  return lines.join("\n");
}

/**
 * Create the report directory. When this call creates it, also write a .gitignore
 * containing "*" so screenshots and reports stay out of the user's repository. An
 * existing directory (possibly holding tracked files) is left alone, except a folder named
 * .design-inspector (or one inside it): that one is always ours, so a missing ignore file is
 * added there too (a folder copied or created by hand would otherwise get committed).
 */
export async function ensureOutDir(outDir: string): Promise<void> {
  const created = await mkdir(outDir, { recursive: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST" && err.code !== "ENOTDIR") throw err;
    throw new InputError(`The report folder ${outDir} is a file, or is inside one. Choose another --out.`);
  });
  const ours = outDir.split(/[\\/]+/).includes(".design-inspector");
  if (created === undefined && !ours) return;
  await writeFile(join(outDir, ".gitignore"), "# Created by design-inspector: local reports, do not commit.\n*\n", { flag: "wx" }).catch(
    () => undefined,
  );
}

const dataUri = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;

/**
 * An image shown through a CSS class rule, so the same screenshot can appear twice without embedding
 * it twice. Not through a CSS variable: Chromium drops a variable's value over about 2 MB.
 */
const panel = (name: string, label: string, aspect: string, overlay = "") =>
  `<div class="frame i-${name}" role="${overlay ? "group" : "img"}" aria-label="${escapeHtml(label)}" style="aspect-ratio:${aspect}">${overlay}</div>`;

const SEV_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

interface Card {
  element?: string;
  /** The same problem on several elements, said once. */
  repeated?: boolean;
  items: { f: Finding; n: number }[];
}

/** A colour read off the image scatters by a few units from one element to the next. */
const ESTIMATED_COLOUR = /≈ #([0-9a-f]{6})\b/i;
const COLOUR_SCATTER = 24;

const saidAs = (f: Finding) =>
  JSON.stringify([f.category, f.property, f.expected.replace(ESTIMATED_COLOUR, "≈ #?"), f.actual, f.severity, f.confidence, f.basis]);

/** One key per problem: findings that read the same, their estimated colours close to the first one's. */
function problemKeys(findings: Finding[]): string[] {
  const seeds = new Map<string, number[][]>();
  return findings.map((f) => {
    const said = saidAs(f);
    const hex = ESTIMATED_COLOUR.exec(f.expected)?.[1];
    const colour = hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) : [];
    const list = seeds.get(said) ?? [];
    seeds.set(said, list);
    let at = list.findIndex((seed) => seed.every((v, i) => Math.abs(v - colour[i]) <= COLOUR_SCATTER));
    if (at < 0) at = list.push(colour) - 1;
    return `${said}${at}`;
  });
}

/**
 * Findings grouped into cards. The same problem on two or more elements (one rule styling a list)
 * is one card; the others go by element (findings without one share a "whole page" card).
 * Cards are ordered by their worst severity, then by the position of their first finding.
 */
function cardsOf(findings: Finding[]): Card[] {
  const keys = problemKeys(findings);
  const places = new Map<string, Set<string>>();
  findings.forEach((f, i) => {
    if (f.element) places.set(keys[i], (places.get(keys[i]) ?? new Set()).add(f.element));
  });
  const groups = new Map<string, Card>();
  findings.forEach((f, i) => {
    const repeated = !!f.element && places.get(keys[i])!.size > 1;
    const key = repeated ? keys[i] : (f.element ?? "");
    const g = groups.get(key) ?? { element: f.element, repeated, items: [] };
    g.items.push({ f, n: i + 1 });
    groups.set(key, g);
  });
  const worst = (g: { items: { f: Finding }[] }) => Math.min(...g.items.map((x) => SEV_RANK[x.f.severity]));
  return [...groups.values()].sort((a, b) => worst(a) - worst(b) || a.items[0].n - b.items[0].n);
}

/** The finding's sentence without its selector, for a card that names the elements itself. */
const sentenceOf = (f: Finding) => (f.element ? describeFinding(f).replace(` (${f.element})`, "") : describeFinding(f));

const severityTag = (f: Finding) => `<span class="sev ${f.severity}">${escapeHtml(friendlyTag(f))}</span>`;

const detailsOf = (f: Finding) =>
  `<details><summary>Details</summary><small>${escapeHtml(f.severity)} severity, ${escapeHtml(f.confidence)} confidence, ${escapeHtml(f.basis)} · ${escapeHtml(f.category)}${f.property ? ` · ${escapeHtml(f.property)}` : ""}<br>Expected: ${escapeHtml(f.expected)}<br>Actual: ${escapeHtml(f.actual)}</small></details>`;

function cardHtml(g: Card): string {
  if (g.repeated) {
    const { f, n } = g.items[0];
    const list = g.items.map((x) => `<li id="f${x.n}" class="item"><span class="num">${x.n}</span> <code>${escapeHtml(x.f.element ?? "")}</code></li>`).join("");
    const one = g.items.every((x) => x.f.suggestion === f.suggestion);
    return `<section class="card"><h3>${g.items.length} places</h3>
<div>${severityTag(f)} ${escapeHtml(sentenceOf(f))}</div>
<div class="fix">${one ? "" : `Each as number ${n}: `}${escapeHtml(f.suggestion)}</div>
${detailsOf(f)}
<details><summary>Show the ${g.items.length} places</summary><ul>${list}</ul></details></section>`;
  }
  const items = g.items
    .map(
      ({ f, n }) => `<li id="f${n}" class="item">
<div><span class="num">${n}</span> ${severityTag(f)} ${escapeHtml(sentenceOf(f))}</div>
<div class="fix">${escapeHtml(f.suggestion)}</div>
${detailsOf(f)}
</li>`,
    )
    .join("");
  const title = g.element ? `<code>${escapeHtml(g.element)}</code>` : "Whole page or an area";
  return `<section class="card"><h3>${title}</h3><ul>${items}</ul></section>`;
}

/** A local file by its name only: the whole path fills a phone screen and shows the user name in a screenshot. */
const shortSource = (source: string): string => {
  if (!/^(file:|[a-z]:[\\/]|\/)/i.test(source)) return source;
  const last = source.split(/[\\/]/).filter(Boolean).pop() ?? source;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

const shortTime = (iso: string): string => iso.replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d):[\d.]+Z$/, "$1 $2 UTC");

export function buildHtml(result: CompareResult, meta: ReportMeta, progress?: Progress): string {
  const { width, height } = result.canvas;
  // Numbered boxes on the picture link to the finding they belong to (#f<N>).
  const markers = result.findings
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.region);
  const boxes = markers
    .map(({ f, i }) => {
      const r = f.region!;
      const style = `left:${(r.x / width) * 100}%;top:${(r.y / height) * 100}%;width:${(r.width / width) * 100}%;height:${(r.height / height) * 100}%`;
      const label = `Finding ${i + 1}. ${friendlyTag(f)}. ${LEAD[f.category]?.(f.property) ?? f.category}`;
      return `<a class="box ${f.severity}" href="#f${i + 1}" style="${style}" aria-label="${escapeHtml(label)}" title="${escapeHtml(friendlyTag(f))}"><span>${i + 1}</span></a>`;
    })
    .join("");
  // Two findings can start at exactly the same pixel. Give each a separate
  // target without moving the drawn regions or requiring JavaScript.
  const jump = markers.length > 1
    ? `<details class="jump"><summary>Jump to a finding by number</summary><nav aria-label="Finding numbers">${markers
        .map(({ i }) => `<a href="#f${i + 1}" aria-label="Go to finding ${i + 1}">${i + 1}</a>`).join("")}</nav></details>`
    : "";
  const cards = cardsOf(result.findings).map(cardHtml).join("");
  const pct = (result.matchRatio * 100).toFixed(2);
  const aspect = `${width} / ${height}`;
  const verdict = verdictLine(result, progress);
  const warningBlock = result.warnings.length
    ? `<div class="note"><strong>Check first.</strong><ul>${result.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul></div>`
    : "";
  const tried = result.trial?.trials.length
    ? `<section class="card"><h3>Changes tried in a throwaway page</h3><p>No file was edited.</p><ul>${result.trial.trials
        .map((t) => {
          const css = Object.entries(t.change.css).map(([k, v]) => `${k}: ${v}`).join("; ");
          const why = t.reason ?? `the error went from ${t.errorBefore} to ${t.errorAfter} ${t.unit === "css-px" ? "px" : "changed pixels"}`;
          return `<li><code>${escapeHtml(`${t.change.selectors[0]} { ${css} }`)}</code> ${t.verdict === "supported" ? "held" : "did not hold"}: ${escapeHtml(why)}</li>`;
        })
        .join("")}</ul></section>`
    : "";
  const below = belowNote(result);
  const belowLine = below ? `<p class="muted">${escapeHtml(below)}</p>` : "";
  const progressLine = progress ? `<p><strong>${escapeHtml(roundLine(progress))}</strong></p>` : "";
  const steps = `<div class="next"><strong>What to do next</strong><ol>${nextSteps(result, progress, "user")
    .map((s) => `<li>${escapeHtml(s)}</li>`)
    .join("")}</ol></div>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Design Inspector: ${escapeHtml(verdict)}</title>
<style>
.i-ref{background-image:url("${dataUri(result.referencePng)}")}.i-cur{background-image:url("${dataUri(result.currentPng)}")}.i-diff{background-image:url("${dataUri(result.diffPng)}")}
:root{--fg:#1b1f24;--muted:#57606a;--bg:#fff;--line:#d0d7de;--note:#fff8c5;--note-line:#d4a72c;--next:#ddf4ff;--next-line:#0969da}
@media (prefers-color-scheme:dark){:root{--fg:#e6edf3;--muted:#8d96a0;--bg:#0d1117;--line:#30363d;--note:#2b2111;--note-line:#9e6a03;--next:#0c2d4a;--next-line:#388bfd}}
body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:var(--fg);background:var(--bg);overflow-wrap:anywhere}
@media (max-width:480px){body{margin:16px}}
h1{margin:0 0 4px;font-size:13px;font-weight:600;color:var(--muted)}h2{margin:8px 0}.muted{color:var(--muted)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:16px;margin:16px 0}
figure{margin:0}figcaption{font-weight:600;margin-bottom:4px}
.frame{position:relative;border:1px solid var(--line);background-size:100% 100%;background-repeat:no-repeat}
.box{position:absolute;border:2px solid;box-sizing:border-box;display:block;text-decoration:none}
/* Keep number links above every overlapping rectangle, including later ones. */
.box span{position:absolute;z-index:1;top:-1px;left:-1px;font:600 11px system-ui;color:#fff;padding:0 4px;line-height:16px}
.box:focus-visible span{z-index:2;outline:2px solid #fff;box-shadow:0 0 0 4px #1b1f24}
.jump{margin-top:8px}.jump summary{cursor:pointer;color:var(--next-line)}
.jump nav{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.jump a{display:grid;place-items:center;min-width:32px;min-height:32px;padding:0 4px;color:var(--fg);background:var(--next);border-radius:4px}
.high{--c:#cf222e}.medium{--c:#935e00}.low{--c:#0969da}
.box{border-color:var(--c);background:color-mix(in srgb,var(--c) 14%,transparent)}.box span{background:var(--c)}
.sev{color:#fff;background:var(--c);border-radius:4px;padding:0 6px;font-weight:600}
.card{border:1px solid var(--line);border-radius:8px;padding:8px 12px;margin:12px 0}.card h3{margin:0 0 4px;font-size:14px}
.card ul{list-style:none;margin:0;padding:0}.item{padding:6px 0;border-top:1px solid var(--line)}.item:first-child{border-top:0}
.item:target{outline:2px solid var(--next-line);outline-offset:2px}
.num{font-weight:700}.fix{color:var(--muted);margin-top:2px}
code{font-size:12px}
.note{background:var(--note);border:1px solid var(--note-line);padding:8px 12px;margin:12px 0}.note ul{margin:4px 0 0;padding-left:20px}
.next{background:var(--next);border:1px solid var(--next-line);padding:8px 12px;margin:12px 0}.next ol{margin:4px 0 0;padding-left:20px}
.foot{color:var(--muted);font-size:12px;margin-top:24px}
/* The pictures and tags are backgrounds, which browsers leave off paper unless told. */
.frame,.box,.box span,.sev{-webkit-print-color-adjust:exact;print-color-adjust:exact}
</style></head><body>
<h1>Design Inspector report</h1>
<h2>${escapeHtml(verdict)}</h2>
<p class="muted">Reference: ${escapeHtml(meta.referenceName)} · Implementation: ${escapeHtml(shortSource(meta.currentSource))} · ${escapeHtml(shortTime(meta.generatedAt))}${meta.browserVersion ? ` · Chromium ${escapeHtml(meta.browserVersion)}` : ""}</p>
${belowLine}
${progressLine}
${warningBlock}
${steps}
<div class="grid">
<figure><figcaption>Reference</figcaption>${panel("ref", "reference", aspect)}</figure>
<figure><figcaption>Implementation</figcaption>${panel("cur", "implementation", aspect)}</figure>
<figure><figcaption>Difference (red)</figcaption>${panel("diff", "difference", aspect)}</figure>
<figure><figcaption>Findings on implementation${boxes ? " (click a number)" : ""}</figcaption>${panel("cur", "implementation with findings", aspect, boxes)}${jump}</figure>
</div>
<h2>Findings (${result.findings.length})</h2>
${tried}${cards}
<p class="foot">Pixel match ${pct}% (${result.diffPixels} of ${result.totalPixels} compared pixels differ, colour threshold ${meta.threshold}). ${result.domAnalysis ? "DOM analysis was on." : "Pixel-only comparison: no DOM data."} This is not a design-accuracy score. <em>Measured</em> findings come straight from pixels or the DOM. <em>Estimated</em> findings read a value off the reference image (for example "padding ≈ 24px") and can be a few pixels off: check them before applying.</p>
</body></html>`;
}

export async function writeReport(
  outDir: string,
  result: CompareResult,
  meta: ReportMeta,
  progress?: Progress,
): Promise<ReportPaths> {
  await ensureOutDir(outDir);
  await sweepLeftovers(outDir);
  const paths: ReportPaths = {
    dir: outDir,
    json: join(outDir, "report.json"),
    html: join(outDir, "report.html"),
    diffPng: join(outDir, "diff.png"),
    currentPng: join(outDir, "current.png"),
    referencePng: join(outDir, "reference.png"),
  };
  await replaceFiles([
    [paths.json, JSON.stringify(buildJson(result, meta, progress), null, 2)],
    [paths.html, buildHtml(result, meta, progress)],
    [paths.diffPng, result.diffPng],
    [paths.currentPng, result.currentPng],
    [paths.referencePng, result.referencePng],
  ]);
  return paths;
}

/**
 * Replace several report files as one step, as far as a file system allows. Every target is
 * checked and every new file written to a temp file first; then every existing target is moved
 * aside to a backup, and only then are the new files moved in. A failure at any point puts the
 * backups back and removes what was moved in, so the folder holds the whole previous report or
 * the whole new one, never a mix (a file another program holds open, for one, stops it at the
 * backup step, before anything was replaced). Only a crash in the middle leaves backups, which
 * the next write puts back or removes (sweepLeftovers).
 */
export async function replaceFiles(entries: [string, string | Buffer][], move: (from: string, to: string) => Promise<void> = renameRetrying): Promise<void> {
  for (const [path] of entries) await assertReplaceable(path);
  const staged: { temp: string; path: string; backup?: string; placed?: boolean }[] = [];
  try {
    for (const [path, data] of entries) {
      const item = { temp: tempName(path), path };
      staged.push(item);
      await writeFile(item.temp, data, { flag: "wx" });
    }
    for (const item of staged) {
      if (!(await lstat(item.path).catch(() => undefined))) continue;
      const backup = tempName(item.path, "bak");
      await move(item.path, backup);
      item.backup = backup;
    }
    for (const item of staged) {
      await move(item.temp, item.path);
      item.placed = true;
    }
  } catch (err) {
    for (const item of staged) {
      if (item.placed) await rm(item.path, { force: true }).catch(() => undefined);
      if (item.backup) await renameRetrying(item.backup, item.path).catch(() => undefined);
      await rm(item.temp, { force: true }).catch(() => undefined);
    }
    throw err;
  }
  await Promise.all(staged.map((s) => (s.backup ? rm(s.backup, { force: true }).catch(() => undefined) : undefined)));
}

/** True unless the process is known to be gone. */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/**
 * Temp files and backups left by an inspection that was killed mid-write (their pid is gone): a
 * temp file is removed; a backup goes back to its name when that is empty (the old file), else it
 * is removed (the new file was already in place).
 */
export async function sweepLeftovers(outDir: string): Promise<void> {
  const names = await readdir(outDir).catch(() => [] as string[]);
  for (const name of names) {
    const m = /^\.(.+)\.(\d+)\.[0-9a-f]{8}\.(tmp|bak)$/.exec(name);
    if (!m || Number(m[2]) === process.pid || processAlive(Number(m[2]))) continue;
    const file = join(outDir, name);
    const target = join(outDir, m[1]);
    if (m[3] === "bak" && !(await lstat(target).catch(() => undefined))) await rename(file, target).catch(() => undefined);
    else await rm(file, { force: true }).catch(() => undefined);
  }
}

async function assertReplaceable(path: string): Promise<void> {
  const existing = await lstat(path).catch(() => undefined);
  if (existing && !existing.isFile() && !existing.isSymbolicLink()) {
    throw new Error(`Refused to write ${path}: something other than a report file is there. Move it away or choose another report folder.`);
  }
}

const tempName = (path: string, kind: "tmp" | "bak" = "tmp") => join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(4).toString("hex")}.${kind}`);

/**
 * Write a report file without ever writing through what is already at `path`. The data goes to a
 * new temp file next to it (created exclusively, so an existing name, link or not, is never
 * opened), which then replaces the directory entry by rename. A symlink or hard link at `path`
 * is replaced, not followed: the file it pointed at keeps its content. An interrupted write
 * leaves the old file and at most a stray temp file, never a half-written report. A directory or
 * other non-file at `path` is refused.
 */
export async function replaceFile(path: string, data: string | Buffer): Promise<void> {
  await assertReplaceable(path);
  const temp = tempName(path);
  try {
    await writeFile(temp, data, { flag: "wx" });
    await renameRetrying(temp, path);
  } catch (err) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw err;
  }
}

/** Windows refuses a rename over a file another process has open for a moment (a virus scan, a viewer). */
async function renameRetrying(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw err;
      await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
    }
  }
}
