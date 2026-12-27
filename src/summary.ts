// A short Markdown summary for a pull request or a CI job page, and the severity gate. No service is
// contacted: the text is appended to a file (for GitHub Actions, the one in GITHUB_STEP_SUMMARY).
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { groupFindings } from "./compact.js";
import type { CheckOutcome } from "./checks/run.js";
import { FRONT } from "./front/specs.js";
import type { ReportMeta } from "./report.js";
import type { CompareResult, Severity } from "./types.js";

const ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** Problems at least this severe, counted as the agent sees them: one per shared mistake. */
export function problemsFrom(result: CompareResult, from: Severity): number {
  return groupFindings(result.findings, result.selectorTotals).filter((g) => ORDER[g.group.severity] <= ORDER[from]).length;
}

/** Page text in a table cell: no line breaks, no cell borders, no Markdown or HTML of its own. */
const cell = (s: string): string =>
  s
    .replace(/\s+/g, " ")
    .slice(0, 160)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/[\\`*_[\]|!#@~]/g, (c) => `\\${c}`);

const SHOWN = 10;

export function inspectionMarkdown(result: CompareResult, meta: ReportMeta, size: string, gate?: { failOn: Severity; count: number }): string {
  const groups = groupFindings(result.findings, result.selectorTotals);
  const big = groups.filter((g) => g.group.severity !== "low");
  const lines = [
    `### Design check: ${big.length ? `${big.length} difference${big.length > 1 ? "s" : ""}` : "no medium or big differences"}`,
    "",
    `${cell(meta.currentSource)} against ${cell(meta.referenceName)}, one size only (${size}). Pixel match ${(result.matchRatio * 100).toFixed(1)}%, a rough number that plain backgrounds push up.`,
    ...(gate ? ["", `Gate: ${gate.count ? `**failed**, ${gate.count}` : "passed, 0"} problem${gate.count === 1 ? "" : "s"} of severity ${gate.failOn} or worse.`] : []),
    ...(result.warnings.length ? ["", ...result.warnings.slice(0, 5).map((w) => `- ${cell(w)}`)] : []),
  ];
  if (groups.length) {
    lines.push("", "| Severity | Where | What | Design | Page |", "| --- | --- | --- | --- | --- |");
    for (const { group: g } of groups.slice(0, SHOWN)) {
      lines.push(`| ${g.severity} | ${cell(g.element ?? g.on ?? g.rule ?? "page")}${g.count && g.count > 1 ? ` (${g.count})` : ""} | ${cell(g.property ?? g.category)} | ${cell(g.expected)} | ${cell(g.actual)} |`);
    }
    if (groups.length > SHOWN) lines.push("", `${groups.length - SHOWN} more in the report.`);
  }
  return `${lines.join("\n")}\n\n`;
}

const SAY = { pass: "fits", fail: "**differs**", unknown: "**could not be judged**", skipped: "not checked" } as const;

export function checkMarkdown(o: CheckOutcome): string {
  const lines = [`### ${o.check}: ${o.verdict === "fail" && Object.hasOwn(FRONT, o.check) ? "found" : o.done ? "done" : SAY[o.verdict]}`, "", cell(o.headline)];
  if (typeof o.details.coverage === "string") lines.push("", `Measured ${cell(o.details.coverage)}.`);
  if (o.problems.length) lines.push("", ...o.problems.map((p) => `- ${p.verdict}: ${cell(p.detail)}`));
  if (o.notes.length) lines.push("", ...o.notes.slice(0, 5).map((n) => `- ${cell(n)}`));
  return `${lines.join("\n")}\n\n`;
}

/** Added to the end: a job can hold several summaries, and nothing in the file is replaced. */
export async function writeSummary(file: string, text: string): Promise<void> {
  // Refused for the root of a drive, which is there. What really cannot be written fails below.
  await mkdir(dirname(file), { recursive: true }).catch(() => undefined);
  await appendFile(file, text, "utf8");
}
