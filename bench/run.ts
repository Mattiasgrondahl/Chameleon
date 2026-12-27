/**
 * Quality benchmark: how often does design-inspector name the injected mistake, and how often does
 * it stay quiet when nothing changed? A measurement, not a gate: exits 0 unless the harness itself
 * fails.
 *
 *   npm run bench                     all scenarios
 *   npm run bench -- --filter blog    only scenarios whose id contains "blog"
 *   npm run bench -- --verbose        print the top findings of every miss
 *   npm run bench -- --set holdout    only the held-out scenarios (bench/holdout.ts)
 *   npm run bench -- --set dev        the development set (bench/develop.ts): tune on this one
 *   npm run bench -- --set validation the validation set (bench/validation.ts): totals only
 *   npm run bench -- --set field      90 mistakes on five fuller pages (bench/field): tune on these
 *   npm run bench -- --set field-unseen  64 on four others (bench/field-unseen): totals only
 *   npm run bench -- --no-causes      without the shared-cause step (inspect's option causes: false)
 *   npm run bench -- --trials 3       with changes tried in a throwaway page (inspect's option trials)
 *
 * Writes bench/results/latest.json and bench/results/latest.md (gitignored); with --set NAME,
 * bench/results/NAME.json and NAME.md instead.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { platform, release } from "node:os";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, type CaptureResult } from "../src/capture.js";
import { groupFindings, selectorTotals } from "../src/compact.js";
import { compareImages, loadImage } from "../src/compare.js";
import { explained } from "../src/diagnose.js";
import { inspectWithTrials } from "../src/trials.js";
import type { Finding, Rect } from "../src/types.js";
import { ALL_PAGES, renderPage, type BenchPage } from "./pages.js";
import { NOISE_MASKS, SCENARIOS, type Answer, type MistakeScenario, type NoiseKind, type Scenario } from "./scenarios.js";
import { HOLDOUT_PAGES, HOLDOUT_SCENARIOS } from "./holdout.js";
import { DEV_PAGES, DEV_SCENARIOS } from "./develop.js";
import { VALIDATION_PAGES, VALIDATION_SCENARIOS } from "./validation.js";
import { changedProperties, matches, matchesStrict } from "./score.js";

const args = process.argv.slice(2);
const filterIdx = args.indexOf("--filter");
const filter = filterIdx >= 0 ? args[filterIdx + 1] : undefined;
const causes = !args.includes("--no-causes");
const trialsIdx = args.indexOf("--trials");
const trials = trialsIdx >= 0 ? Number(args[trialsIdx + 1]) : 0;
const verbose = args.includes("--verbose") || args.includes("-v");
const setIdx = args.indexOf("--set");
const set = setIdx >= 0 ? args[setIdx + 1] : "main";
interface BenchSet { scenarios: Scenario[]; pages: Record<string, BenchPage>; out: string; title: string }
/** The sets: scenarios, pages, the result file name and the title suffix. The default set is unchanged. */
const SETS: Record<string, BenchSet> = {
  main: { scenarios: SCENARIOS, pages: ALL_PAGES, out: "latest", title: "" },
  holdout: { scenarios: HOLDOUT_SCENARIOS, pages: HOLDOUT_PAGES, out: "holdout", title: " (held-out set)" },
  dev: { scenarios: DEV_SCENARIOS, pages: DEV_PAGES, out: "dev", title: " (development set)" },
  validation: { scenarios: VALIDATION_SCENARIOS, pages: VALIDATION_PAGES, out: "validation", title: " (validation set)" },
};
// The sealed applications are loaded only when that set is asked for by name. No other run, and no
// type check (the path is not a literal the compiler follows), reads the file.
if (set === "sealed") {
  const file = "./sealed.js";
  const m = (await import(file)) as { SEALED_SCENARIOS: Scenario[]; SEALED_PAGES: Record<string, BenchPage> };
  SETS.sealed = { scenarios: m.SEALED_SCENARIOS, pages: m.SEALED_PAGES, out: "sealed", title: " (sealed applications)" };
}
// Fuller pages, each file with its own pages and mistakes.
if (set === "field" || set === "field-unseen") {
  const files = set === "field" ? ["a", "b", "c", "d", "e"] : ["p", "q", "r", "s"];
  const parts = (await Promise.all(files.map((f) => import(`./${set}/${f}.js`)))) as { SCENARIOS: Scenario[]; PAGES: Record<string, BenchPage> }[];
  SETS[set] = { scenarios: parts.flatMap((p) => p.SCENARIOS), pages: Object.assign({}, ...parts.map((p) => p.PAGES)), out: set, title: set === "field" ? " (fuller pages)" : " (fuller pages, unseen)" };
}
if (!Object.hasOwn(SETS, set)) {
  console.error(`Unknown --set ${set}: use main (default), holdout, dev, field, field-unseen, sealed or validation.`);
  process.exit(2);
}
/** Every set but the main one also reports per page and lists the top findings of each miss. */
const holdout = set !== "main";
/** These sets are for totals: their misses are printed only with --verbose (see bench/validation.ts). */
const totalsOnly = set === "sealed" || ((set === "validation" || set === "field-unseen") && !verbose);
if (set === "sealed" && (filterIdx >= 0 || verbose)) throw new Error("Sealed runs must be complete and aggregate only.");
const SET_SCENARIOS = SETS[set].scenarios;
const SET_PAGES = SETS[set].pages;
/** The other modes of Inspect keep their own result file. */
const outName = `${SETS[set].out}${trials ? "-trials" : causes ? "" : "-no-causes"}`;

const outDir = join(import.meta.dirname, "results");
const pageDir = join(outDir, "pages", outName);

interface ScenarioResult {
  id: string;
  type: Scenario["type"];
  group: string;
  page: string;
  ms: number;
  findings: number;
  nonLow: number;
  /** mistake: top non-low finding matches. */
  recallAt1?: boolean;
  /** mistake: any finding matches. */
  recallAny?: boolean;
  /** noise: no medium/high findings. */
  clean?: boolean;
  /** mistake: top non-low finding matches strictly (right element, category and property). */
  strictAt1?: boolean;
  /** mistake: any finding matches strictly. */
  strictAny?: boolean;
  /** mistake: the top non-low finding is on an answer element but names the wrong property. */
  wrongAt1?: boolean;
  /** mistake: non-low findings that match strictly (precision numerator). */
  nonLowCorrect?: number;
  /** mistake: medium/high problems among the first 10 of the compact (grouped) result, as the MCP tools show them. */
  compactNonLow?: number;
  /** mistake: those of them that match strictly (compact precision numerator). */
  compactCorrect?: number;
  top: string[];
  error?: string;
}

/** Problems a first inspection shows in full (the MCP default for maxFindings). */
const COMPACT_SHOWN = 10;

const fmt = (f: Finding) =>
  `${f.severity}/${f.confidence} ${f.category} ${f.element ?? "-"}${f.property ? ` [${f.property}]` : ""}: ${f.expected} -> ${f.actual}`;

// Answer matching (lenient and strict) lives in score.ts, shared with the token benchmark.

let fileSeq = 0;
async function pageUrl(page: BenchPage, extraCss = "", body?: string): Promise<string> {
  const file = join(pageDir, `${String(fileSeq++).padStart(3, "0")}-${page.id}.html`);
  await writeFile(file, renderPage(page, extraCss, body));
  return pathToFileURL(file).href;
}

async function capture(page: BenchPage, extraCss = "", body?: string, dom = true): Promise<CaptureResult & { url: string }> {
  const url = await pageUrl(page, extraCss, body);
  return { url, ...(await capturePage({ url, width: page.width, height: page.height, dom, layout: dom, reuseBrowser: true })) };
}

/** What Inspect reports for a captured page, in the mode this run measures (the steps of runInspection). */
async function inspected(ref: Buffer, cur: CaptureResult & { url: string }, masks: Rect[], page: BenchPage): Promise<Finding[]> {
  const [reference, current] = [await loadImage(ref), await loadImage(cur.screenshot)];
  const options = { elements: cur.elements, masks, pageColors: cur.pageColors };
  const before = await compareImages(reference, current, options);
  const passive = causes ? explained(reference, current, options, before.findings, before.places) : before.findings;
  if (!trials || !before.findings.some((f) => f.severity !== "low")) return passive;
  const o = { reference: "", url: cur.url, width: page.width, height: page.height, masks, maxTrials: trials, outDir: join(outDir, "trials"), reuseBrowser: true };
  return (await inspectWithTrials(o, { reference, page: cur, before }, before.findings, passive)).findings;
}

/** Clean reference screenshots, one per page. */
const refCache = new Map<string, Buffer>();
async function cleanReference(page: BenchPage): Promise<Buffer> {
  let shot = refCache.get(page.id);
  if (!shot) {
    shot = (await capture(page, "", undefined, false)).screenshot;
    refCache.set(page.id, shot);
  }
  return shot;
}

async function shiftImage(png: Buffer, dx: number, dy: number): Promise<Buffer> {
  const m = await sharp(png).metadata();
  const big = await sharp(png)
    .extend({ left: Math.max(0, dx), top: Math.max(0, dy), right: Math.max(0, -dx), bottom: Math.max(0, -dy), extendWith: "copy" })
    .png()
    .toBuffer();
  return sharp(big)
    .extract({ left: Math.max(0, -dx), top: Math.max(0, -dy), width: m.width!, height: m.height! })
    .png()
    .toBuffer();
}

/** Degrade a reference screenshot. Returns the image and the masks to compare with. */
async function degrade(page: BenchPage, png: Buffer, n: NoiseKind): Promise<{ image: Buffer; masks: Rect[] }> {
  switch (n.kind) {
    case "self":
      return { image: png, masks: [] };
    case "jpeg":
      return {
        image: await sharp(png)
          .jpeg({ quality: n.quality, mozjpeg: n.mozjpeg ?? false, ...(n.chroma444 ? { chromaSubsampling: "4:4:4" } : {}) })
          .toBuffer(),
        masks: [],
      };
    case "webp":
      return { image: await sharp(png).webp({ quality: n.quality }).toBuffer(), masks: [] };
    case "png8":
      return { image: await sharp(png).png({ palette: true, ...(n.colours ? { colours: n.colours } : {}) }).toBuffer(), masks: [] };
    case "css-shift": {
      const shot = await capture(page, `body{transform:translate(${n.dx}px,${n.dy}px)}`, undefined, false);
      return { image: shot.screenshot, masks: [] };
    }
    case "img-shift": {
      const shifted = await shiftImage(png, n.dx, n.dy);
      return n.then ? degrade(page, shifted, n.then) : { image: shifted, masks: [] };
    }
    case "mask": {
      const inner = n.then ? await degrade(page, png, n.then) : { image: png, masks: [] };
      return { image: inner.image, masks: [...inner.masks, ...NOISE_MASKS] };
    }
  }
}

async function runMistake(s: MistakeScenario, page: BenchPage): Promise<Omit<ScenarioResult, "id" | "type" | "group" | "page" | "ms">> {
  let ref = await cleanReference(page);
  let masks: Rect[] = [];
  if (s.refNoise) ({ image: ref, masks } = await degrade(page, ref, s.refNoise));
  const cur = await capture(page, s.css ?? "", s.body ? s.body(page.body) : undefined);
  const r = { findings: await inspected(ref, cur, masks, page) };
  const nonLow = r.findings.filter((f) => f.severity !== "low");
  const changed = changedProperties(s.css);
  const strict = (f: Finding) => matchesStrict(f, s.expect, changed);
  // The same findings as the agent reads them: grouped into problems, the first ones only. A
  // problem names its elements by element, by on (+ nth) or by rule, as in bench/tokens.ts.
  const problems = groupFindings(r.findings, selectorTotals(cur.elements.map((e) => e.selector)))
    .slice(0, COMPACT_SHOWN)
    .map((g) => ({ ...g.group, element: g.group.element ?? g.group.on ?? g.group.rule }))
    .filter((g) => g.severity !== "low");
  return {
    compactNonLow: problems.length,
    compactCorrect: problems.filter((g) => matchesStrict(g, s.expect, changed)).length,
    findings: r.findings.length,
    nonLow: nonLow.length,
    recallAt1: nonLow.length > 0 && matches(nonLow[0], s.expect),
    recallAny: r.findings.some((f) => matches(f, s.expect)),
    strictAt1: nonLow.length > 0 && strict(nonLow[0]),
    strictAny: r.findings.some(strict),
    wrongAt1: nonLow.length > 0 && matches(nonLow[0], s.expect) && !strict(nonLow[0]),
    nonLowCorrect: nonLow.filter(strict).length,
    top: r.findings.slice(0, verbose ? 8 : 3).map(fmt),
  };
}

async function runNoise(s: Extract<Scenario, { type: "noise" }>, page: BenchPage): Promise<Omit<ScenarioResult, "id" | "type" | "group" | "page" | "ms">> {
  const cur = await capture(page);
  const { image, masks } = await degrade(page, cur.screenshot, s.noise);
  const r = { findings: await inspected(image, cur, masks, page) };
  const bad = r.findings.filter((f) => f.severity !== "low");
  return { findings: r.findings.length, nonLow: bad.length, clean: bad.length === 0, top: bad.slice(0, verbose ? 8 : 3).map(fmt) };
}

const pct = (n: number, d: number) => (d === 0 ? "-" : `${((100 * n) / d).toFixed(1)}%`);
const ratio = (n: number, d: number) => (d === 0 ? null : Math.round((1000 * n) / d) / 1000);

async function main(): Promise<number> {
  if (set === "sealed" && existsSync(join(outDir, "sealed.json"))) throw new Error("Sealed results already recorded.");
  await mkdir(pageDir, { recursive: true });
  const scenarios = SET_SCENARIOS.filter((s) => !filter || s.id.includes(filter) || s.group.includes(filter));
  const results: ScenarioResult[] = [];
  let browserVersion = "unknown";
  const t0 = Date.now();

  // Read the browser version once (also warms the shared browser).
  try {
    const first = SET_PAGES[scenarios[0]?.page ?? Object.keys(SET_PAGES)[0]];
    browserVersion = (await capture(first, "", undefined, false)).browserVersion;
  } catch (e) {
    console.error(`Could not start the browser: ${(e as Error).message}`);
    return 1;
  }

  for (const s of scenarios) {
    const page = SET_PAGES[s.page];
    const t = Date.now();
    try {
      const r = s.type === "mistake" ? await runMistake(s, page) : await runNoise(s, page);
      results.push({ id: s.id, type: s.type, group: s.group, page: s.page, ms: Date.now() - t, ...r });
    } catch (e) {
      results.push({ id: s.id, type: s.type, group: s.group, page: s.page, ms: Date.now() - t, findings: 0, nonLow: 0, top: [], error: (e as Error).stack ?? String(e) });
    }
    const r = results[results.length - 1];
    if (set === "sealed") continue;
    const mark = r.error ? "ERROR" : r.type === "mistake" ? `${r.wrongAt1 ? "WRONG" : r.recallAt1 ? "TOP1" : r.recallAny ? "ANY " : "MISS"}` : r.clean ? "CLEAN" : "NOISY";
    console.log(`${mark.padEnd(5)} ${String(r.ms).padStart(5)}ms  ${r.id}  (${r.findings} findings, ${r.nonLow} non-low)`);
    if (r.error) console.log(`      ${r.error.split("\n")[0]}`);
    else if (!totalsOnly && (verbose || mark === "MISS" || mark === "ANY " || mark === "NOISY" || mark === "WRONG")) for (const line of r.top) console.log(`      ${line}`);
  }
  await closeSharedBrowser();

  const mistakes = results.filter((r) => r.type === "mistake" && !r.error);
  const noise = results.filter((r) => r.type === "noise" && !r.error);
  const groups = [...new Set(results.map((r) => r.group))];
  const byGroup = groups.map((g) => {
    const rs = results.filter((r) => r.group === g && !r.error);
    const m = rs.filter((r) => r.type === "mistake");
    const n = rs.filter((r) => r.type === "noise");
    return {
      group: g,
      count: rs.length,
      recallAt1: ratio(m.filter((r) => r.recallAt1).length, m.length),
      recallAny: ratio(m.filter((r) => r.recallAny).length, m.length),
      strictAt1: ratio(m.filter((r) => r.strictAt1).length, m.length),
      wrongAt1: m.filter((r) => r.wrongAt1).length,
      noiseClean: ratio(n.filter((r) => r.clean).length, n.length),
      meanNonLow: ratio(rs.reduce((a, r) => a + r.nonLow, 0), rs.length),
    };
  });
  const byPage = [...new Set(results.map((r) => r.page))].map((p) => {
    const rs = results.filter((r) => r.page === p && !r.error);
    const m = rs.filter((r) => r.type === "mistake");
    const n = rs.filter((r) => r.type === "noise");
    return {
      page: p,
      recallAt1: ratio(m.filter((r) => r.recallAt1).length, m.length),
      recallAny: ratio(m.filter((r) => r.recallAny).length, m.length),
      noiseClean: ratio(n.filter((r) => r.clean).length, n.length),
    };
  });
  const noiseByVariant = [...new Set(noise.map((r) => r.id.split("/")[1]))].map((v) => {
    const rs = noise.filter((r) => r.id.split("/")[1] === v);
    return { variant: v, count: rs.length, clean: rs.filter((r) => r.clean).length };
  });
  const totalMs = Date.now() - t0;
  const summary = {
    date: new Date().toISOString(),
    platform: `${platform()} ${release()}`,
    node: process.version,
    browserVersion,
    set,
    filter: filter ?? null,
    totalMs,
    scenarios: results.length,
    errors: results.filter((r) => r.error).length,
    mistakes: {
      count: mistakes.length,
      recallAt1: ratio(mistakes.filter((r) => r.recallAt1).length, mistakes.length),
      recallAny: ratio(mistakes.filter((r) => r.recallAny).length, mistakes.length),
      strictAt1: ratio(mistakes.filter((r) => r.strictAt1).length, mistakes.length),
      strictAny: ratio(mistakes.filter((r) => r.strictAny).length, mistakes.length),
      /** Top finding on the right element but naming a property the scenario did not change. */
      wrongPropertyAt1: mistakes.filter((r) => r.wrongAt1).length,
      /** Share of medium/high findings that strictly match an expected answer. Side effects of a
       * real change (neighbours that moved) count against it, so 1.0 is not the goal. */
      precision: ratio(mistakes.reduce((a, r) => a + (r.nonLowCorrect ?? 0), 0), mistakes.reduce((a, r) => a + r.nonLow, 0)),
      /** The same share over the problems of the compact result (first 10, grouped): what the agent reads. */
      compactPrecision: ratio(mistakes.reduce((a, r) => a + (r.compactCorrect ?? 0), 0), mistakes.reduce((a, r) => a + (r.compactNonLow ?? 0), 0)),
      compactCounts: [mistakes.reduce((a, r) => a + (r.compactCorrect ?? 0), 0), mistakes.reduce((a, r) => a + (r.compactNonLow ?? 0), 0)],
      meanNonLowFindings: ratio(mistakes.reduce((a, r) => a + r.nonLow, 0), mistakes.length),
    },
    noise: {
      count: noise.length,
      cleanRate: ratio(noise.filter((r) => r.clean).length, noise.length),
      meanNonLowFindings: ratio(noise.reduce((a, r) => a + r.nonLow, 0), noise.length),
    },
    byGroup,
    ...(holdout ? { byPage } : {}),
    noiseByVariant,
    results,
  };

  if (set === "sealed") {
    const { date, platform, node, totalMs, scenarios, errors, mistakes, noise } = summary;
    const totals = { date, platform, node, browserVersion, totalMs, scenarios, errors, mistakes, noise,
      rawCounts: [results.reduce((n,r) => n + (r.nonLowCorrect ?? 0), 0),
        results.reduce((n,r) => n + (r.type === "mistake" && !r.error ? r.nonLow : 0), 0)] };
    await writeFile(join(outDir, "sealed.json"), JSON.stringify(totals, null, 2), { flag: "wx" });
    console.log(JSON.stringify(totals));
    return errors ? 1 : 0;
  }
  // Table
  const rows = [["group", "n", "recall@1", "strict@1", "wrong@1", "recall@any", "noise-clean", "mean non-low"]];
  for (const g of byGroup) {
    const show = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
    rows.push([g.group, String(g.count), show(g.recallAt1), show(g.strictAt1), String(g.wrongAt1), show(g.recallAny), show(g.noiseClean), g.meanNonLow === null ? "-" : g.meanNonLow.toFixed(2)]);
  }
  const mHit1 = mistakes.filter((r) => r.recallAt1).length;
  const mStrict1 = mistakes.filter((r) => r.strictAt1).length;
  const mStrictAny = mistakes.filter((r) => r.strictAny).length;
  const mWrong1 = mistakes.filter((r) => r.wrongAt1).length;
  const mHitAny = mistakes.filter((r) => r.recallAny).length;
  const nClean = noise.filter((r) => r.clean).length;
  const nonLowAll = mistakes.reduce((a, r) => a + r.nonLow, 0);
  const correctAll = mistakes.reduce((a, r) => a + (r.nonLowCorrect ?? 0), 0);
  rows.push(["ALL", String(results.length), pct(mHit1, mistakes.length), pct(mStrict1, mistakes.length), String(mWrong1), pct(mHitAny, mistakes.length), pct(nClean, noise.length), "-"]);
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("  ");
  console.log("\n" + rows.map(line).join("\n"));
  console.log(`\nChromium ${browserVersion}, ${results.length} scenarios in ${(totalMs / 1000).toFixed(1)} s, ${summary.errors} errors.`);

  const md = [
    `# design-inspector benchmark${SETS[set].title}`,
    ``,
    `${summary.date}, ${summary.platform}, Node ${summary.node}, Chromium ${browserVersion}${filter ? `, filter "${filter}"` : ""}.`,
    ``,
    `- Mistakes: recall@1 ${mHit1}/${mistakes.length} (${pct(mHit1, mistakes.length)}), recall@any ${mHitAny}/${mistakes.length} (${pct(mHitAny, mistakes.length)}), mean non-low findings ${summary.mistakes.meanNonLowFindings ?? "-"}`,
    `- Strict (the property must be one the mistake changed): strict@1 ${mStrict1}/${mistakes.length} (${pct(mStrict1, mistakes.length)}), strict@any ${mStrictAny}/${mistakes.length} (${pct(mStrictAny, mistakes.length)}), wrong property at #1: ${mWrong1}`,
    `- Precision: ${correctAll}/${nonLowAll} medium/high findings on mistake scenarios match an answer strictly (${pct(correctAll, nonLowAll)}; side effects of a real change count against it)`,
    `- Compact precision: ${summary.mistakes.compactCounts[0]}/${summary.mistakes.compactCounts[1]} medium/high problems among the first ${COMPACT_SHOWN} of the grouped result match an answer strictly (${pct(summary.mistakes.compactCounts[0], summary.mistakes.compactCounts[1])})`,
    `- Noise: clean ${nClean}/${noise.length} (${pct(nClean, noise.length)})`,
    `- Runtime ${(totalMs / 1000).toFixed(1)} s, ${summary.errors} errors`,
    ``,
    `| ${rows[0].join(" | ")} |`,
    `| ${rows[0].map((_, i) => (i === 0 ? "---" : "---:")).join(" | ")} |`,
    ...rows.slice(1).map((r) => `| ${r.join(" | ")} |`),
    ``,
    `## Misses`,
    ``,
    ...results
      .filter((r) => r.error || (r.type === "mistake" && !r.strictAt1) || (r.type === "noise" && !r.clean))
      .map((r) => {
        const mark = r.error ? "ERROR" : r.type === "mistake" ? (r.wrongAt1 ? "wrong-property" : r.recallAny ? "any-only" : "miss") : "noisy";
        // Held-out set: list the top 3 findings of every miss, one per line.
        if (holdout) return [`- ${mark} \`${r.id}\``, ...r.top.slice(0, 3).map((t) => `  - ${t.replace(/\|/g, "\\|")}`)].join("\n");
        return `- ${mark} \`${r.id}\`${r.top[0] ? `: ${r.top[0].replace(/\|/g, "\\|")}` : ""}`;
      }),
    ``,
  ].join("\n");

  await writeFile(join(outDir, `${outName}.json`), JSON.stringify(summary, null, 2));
  await writeFile(join(outDir, `${outName}.md`), md);
  console.log(`Wrote ${join(outDir, `${outName}.json`)} and ${outName}.md`);
  return summary.errors > 0 ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  async (e) => {
    console.error(e);
    await closeSharedBrowser().catch(() => {});
    process.exit(1);
  },
);
