/**
 * Token cost of the MCP tools, measured through the real MCP server on fixed local fixtures:
 * the tool list Claude loads, the skill text, and each kind of inspect result (first look,
 * unchanged follow-up, changed follow-up, regression, success, error) on built-in pages and on
 * all 40 held-out mistakes. It also scores the compact result's first problem against the
 * held-out answers, with the same rules as `npm run bench` (bench/score.ts).
 *
 *   npm run bench:tokens [label]
 *
 * No tokenizer ships with the project and nothing is sent anywhere, so tokens are ESTIMATED as
 * characters / 3.5 (a cautious ratio for JSON and code; plain English is closer to 4).
 * Characters are exact. Writes bench/results/<label>.json and <label>-raw.json (gitignored).
 */
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { capturePage, closeSharedBrowser } from "../src/capture.js";
import type { FindingCategory } from "../src/types.js";
import { HOLDOUT_PAGES, HOLDOUT_SCENARIOS } from "./holdout.js";
import { renderPage } from "./pages.js";
import type { MistakeScenario } from "./scenarios.js";
import { changedProperties, matches, matchesStrict } from "./score.js";
import { readSelector } from "../src/selectors.js";

const CHARS_PER_TOKEN = 3.5;
const est = (chars: number) => Math.round(chars / CHARS_PER_TOKEN);

/** Targets in estimated tokens, per operation. */
const BUDGET: Record<string, number> = {
  initial: 1300,
  unchanged: 400,
  changed: 650,
  regressed: 650,
  success: 180,
  error: 100,
  toolList: 1300,
};

interface Flags {
  padding?: boolean;
  colour?: boolean;
  font?: boolean;
  missing?: boolean;
  /** A mistake on one card only (its own class). */
  one?: boolean;
}

/** A grid of n cards. Each flag plants one mistake in a shared rule, so it repeats on every card. */
function grid(n: number, f: Flags): string {
  let h =
    "<!doctype html><html><head><style>body{margin:0;font-family:Arial,sans-serif;background:#fff}" +
    `.g{display:flex;flex-wrap:wrap;gap:12px;padding:16px}.c{width:260px;padding:${f.padding ? 10 : 20}px;border-radius:8px;border:1px solid #ccc;background:#f8f8f8}` +
    `.c h3{margin:0 0 8px;font-size:${f.font ? 14 : 18}px;color:#111}.c p{margin:0 0 8px;font-size:13px;color:#555}` +
    `.hot{background:${f.one ? "#fde68a" : "#f8f8f8"}}` +
    `.b{display:inline-block;padding:6px 12px;background:${f.colour ? "#dc2626" : "#2563eb"};color:#fff;border-radius:4px}</style></head><body><div class="g">`;
  for (let i = 0; i < n; i++) {
    const skip = f.missing && i % 7 === 0;
    h += `<div class="c${i === 2 ? " hot" : ""}"><h3>Item ${i}</h3>${skip ? "" : `<p>Description text for item number ${i}.</p>`}<span class="b">Buy</span></div>`;
  }
  return `${h}</div></body></html>`;
}

/** A page of different parts (header, hero, cards, footer): unrelated mistakes, one each. */
function mixed(f: Flags): string {
  const css =
    "body{margin:0;font-family:Arial,sans-serif;background:#fff;color:#111}" +
    `header{display:flex;justify-content:space-between;align-items:center;padding:${f.padding ? 8 : 16}px 32px;border-bottom:1px solid #e5e7eb}` +
    ".logo{font-weight:700;font-size:20px}nav a{margin-left:20px;color:#374151;text-decoration:none;font-size:14px}" +
    `.hero{padding:48px 32px;background:#eef2ff}.hero h1{margin:0 0 12px;font-size:${f.font ? 30 : 36}px}.hero p{margin:0;font-size:16px;color:#4b5563;line-height:24px}` +
    `.cta{display:inline-block;margin-top:20px;padding:10px 18px;border-radius:6px;background:${f.colour ? "#dc2626" : "#4f46e5"};color:#fff}` +
    ".row{display:flex;gap:16px;padding:32px}.tile{flex:1;padding:16px;border:1px solid #e5e7eb;border-radius:8px}.tile h4{margin:0 0 6px}" +
    `footer{padding:24px 32px;background:#111827;color:#9ca3af;font-size:13px}`;
  const tiles = ["Fast", "Safe", "Simple"].map((t) => `<div class="tile"><h4>${t}</h4><p>${t} by default.</p></div>`).join("");
  return `<!doctype html><html><head><style>${css}</style></head><body><header><div class="logo">Acme</div><nav><a>Docs</a><a>Pricing</a><a>Blog</a></nav></header><section class="hero"><h1>Build pages faster</h1><p>One tool for the whole team.</p>${f.missing ? "" : '<a class="cta">Start free</a>'}</section><div class="row">${tiles}</div><footer>© Acme</footer></body></html>`;
}

/** Long, deeply nested class names, as utility-class or CSS-module pages have. */
function longSelectors(f: Flags): string {
  const cls = (s: string) => `${s}__x8f3k2-module_${s}-container_with-a-long-generated-suffix-a1b2c3d4`;
  let h = `<!doctype html><html><head><style>body{margin:0;font-family:Arial,sans-serif}.${cls("list")}{display:flex;flex-direction:column;gap:10px;padding:20px}.${cls("item")}{padding:${f.padding ? 6 : 14}px;border:1px solid #ddd;border-radius:6px}.${cls("label")}{font-size:${f.font ? 12 : 15}px;color:${f.colour ? "#b91c1c" : "#1f2937"}}</style></head><body><main><div class="${cls("list")}">`;
  for (let i = 0; i < 12; i++) h += `<div class="${cls("item")}"><span class="${cls("label")}">Row ${i}</span></div>`;
  return `${h}</div></main></body></html>`;
}

/** A page that throws and asks for a file that is not there: warnings on every round. */
function withWarnings(f: Flags): string {
  return grid(6, f).replace("</body>", '<img src="missing-image.png" alt=""><script>throw new Error("boom")</script></body>');
}

interface Fixture {
  name: string;
  width: number;
  height: number;
  fullPage: boolean;
  html: (f: Flags) => string;
}

const FIXTURES: Fixture[] = [
  { name: "typical", width: 1200, height: 900, fullPage: false, html: (f) => grid(8, f) },
  { name: "heavy", width: 1200, height: 900, fullPage: true, html: (f) => grid(300, f) },
  { name: "mixed", width: 1100, height: 700, fullPage: false, html: mixed },
  { name: "long-selectors", width: 900, height: 800, fullPage: false, html: longSelectors },
  { name: "warnings", width: 1200, height: 700, fullPage: false, html: withWarnings },
];

type ToolResult = { isError?: boolean; content: { type: string; text?: string; data?: string }[] };
type Group = { id: string; category: FindingCategory; severity: string; element?: string; on?: string; rule?: string; property?: string };

function parse(r: ToolResult): Record<string, unknown> | undefined {
  for (const c of r.content) {
    try {
      const j = JSON.parse(c.text ?? "");
      if (j && typeof j === "object") return j;
    } catch {
      // not JSON
    }
  }
  return undefined;
}

function measure(r: ToolResult) {
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
  const imageB64 = r.content.filter((c) => c.type === "image").reduce((a, c) => a + (c.data?.length ?? 0), 0);
  const parsed = parse(r);
  const findings = Array.isArray(parsed?.findings) ? (parsed!.findings as unknown[]).length : undefined;
  const status = (parsed?.progress as { status?: string } | undefined)?.status;
  return { chars: text.length, tokensEst: est(text.length), imageB64, findings, status, isError: r.isError ?? false };
}
type Row = ReturnType<typeof measure>;

/** median, p95 (nearest rank), max and how many rows exceed the budget. */
function stats(rows: Row[], budget: number | undefined) {
  const t = rows.map((r) => r.tokensEst).sort((a, b) => a - b);
  const at = (q: number) => t[Math.min(t.length - 1, Math.ceil(q * t.length) - 1)];
  return {
    n: t.length,
    median: t.length ? (t.length % 2 ? t[(t.length - 1) / 2] : Math.round((t[t.length / 2 - 1] + t[t.length / 2]) / 2)) : 0,
    p95: t.length ? at(0.95) : 0,
    max: t.length ? t[t.length - 1] : 0,
    ...(budget ? { budget, overBudget: t.filter((x) => x >= budget).length } : {}),
  };
}

async function main() {
  const root = join(import.meta.dirname, "..");
  const work = await mkdtemp(join(tmpdir(), "di-tokens-"));
  const out: Record<string, unknown> = { charsPerToken: CHARS_PER_TOKEN, note: "tokensEst = chars / 3.5, an estimate; no tokenizer was run" };
  /** Every response's text, in call order, for reading what the agent really gets. */
  const raw: Record<string, unknown> = {};
  /** Every measured row by operation, across all fixtures and held-out pages. */
  const byOp: Record<string, Row[]> = {};
  const add = (op: string, r: Row) => (byOp[op] ??= []).push(r);
  try {
    // Built-in fixtures: a design screenshot of the clean page, and broken / partly fixed versions.
    for (const fx of FIXTURES) {
      const dir = join(work, fx.name);
      await mkdir(dir, { recursive: true });
      const variants: Record<string, Flags> = {
        design: {},
        broken: { padding: true, colour: true, font: true, missing: true, one: true },
        partly: { colour: true, missing: true },
      };
      for (const [v, flags] of Object.entries(variants)) await writeFile(join(dir, `${v}.html`), fx.html(flags));
      const shot = await capturePage({ url: pathToFileURL(join(dir, "design.html")).href, width: fx.width, height: fx.height, fullPage: fx.fullPage, dom: false });
      await writeFile(join(dir, "design.png"), shot.screenshot);
    }
    // Held-out mistakes: the clean page is the design; each mistake page is the implementation.
    const mistakes = HOLDOUT_SCENARIOS.filter((s): s is MistakeScenario => s.type === "mistake");
    const hold = join(work, "holdout");
    await mkdir(hold, { recursive: true });
    for (const page of Object.values(HOLDOUT_PAGES)) {
      await writeFile(join(hold, `${page.id}-clean.html`), renderPage(page));
      const shot = await capturePage({ url: pathToFileURL(join(hold, `${page.id}-clean.html`)).href, width: page.width, height: page.height, dom: false, reuseBrowser: true });
      await writeFile(join(hold, `${page.id}.png`), shot.screenshot);
    }
    for (const [i, s] of mistakes.entries()) {
      const page = HOLDOUT_PAGES[s.page];
      await writeFile(join(hold, `m${i}.html`), renderPage(page, s.css ?? "", s.body ? s.body(page.body) : undefined));
    }
    await closeSharedBrowser();

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", join(root, "src", "cli.ts"), "mcp"],
      cwd: root,
      env: { ...process.env, DESIGN_INSPECTOR_BASE_DIR: work } as Record<string, string>,
    });
    const client = new Client({ name: "bench-tokens", version: "0" });
    await client.connect(transport);
    const tools = await client.listTools();
    const toolList = JSON.stringify(tools.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })));
    out.toolList = {
      chars: toolList.length,
      tokensEst: est(toolList.length),
      budget: BUDGET.toolList,
      perTool: tools.tools.map((t) => ({ name: t.name, tokensEst: est(JSON.stringify({ name: t.name, description: t.description, input_schema: t.inputSchema }).length) })),
    };
    // The skill is loaded when it triggers; its description sits in the skill list all the time.
    const skill = await readFile(join(root, "skills", "design-inspector", "SKILL.md"), "utf8");
    const description = /^description: (.*)$/m.exec(skill)?.[1] ?? "";
    out.skill = { bodyChars: skill.length, bodyTokensEst: est(skill.length), descriptionTokensEst: est(description.length) };

    let n = 0;
    const call = async (args: Record<string, unknown>, name = "inspect_design") => {
      const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 300_000 })) as ToolResult;
      raw[`${++n}:${name}:${String(args.url ?? "")}`] = r.content.map((c) => c.text ?? `[${c.type}]`);
      return { row: measure(r), json: parse(r) };
    };

    for (const fx of FIXTURES) {
      // One page file, rewritten between calls like an agent's edits, so the loop history continues.
      const base = { reference: `${fx.name}/design.png`, url: `${fx.name}/page.html`, width: fx.width, height: fx.height, fullPage: fx.fullPage, outDir: `.design-inspector/${fx.name}` };
      const as = (v: string) => copyFile(join(work, fx.name, `${v}.html`), join(work, fx.name, "page.html"));
      const rows: Record<string, Row> = {};
      const step = async (key: string, op: string, args: Record<string, unknown>) => {
        rows[key] = (await call(args)).row;
        add(op, rows[key]);
      };
      await as("broken");
      await step("initial", "initial", { ...base, reset: true });
      await step("followUpSame", "unchanged", base);
      await as("partly");
      await step("followUpPartlyFixed", "changed", base);
      await as("broken");
      await step("regressed", "regressed", base);
      await as("design");
      await step("success", "success", base);
      await as("broken");
      rows.max200 = (await call({ ...base, reset: true, maxFindings: 200 })).row;
      const loop = ["initial", "followUpSame", "followUpPartlyFixed", "success"].reduce((a, k) => a + rows[k].chars, 0);
      out[fx.name] = { ...rows, fixLoop: { calls: 4, chars: loop, tokensEst: est(loop) } };
    }

    // Held-out: first look, unchanged follow-up, then the clean page (success).
    const compact = { strictAt1: 0, lenientAt1: 0, strictAny: 0, n: mistakes.length };
    const perMistake: unknown[] = [];
    for (const [i, s] of mistakes.entries()) {
      const base = { reference: `holdout/${s.page}.png`, url: `holdout/m${i}.html`, outDir: `.design-inspector/holdout-${i}` };
      const first = await call({ ...base, reset: true });
      add("initial", first.row);
      const same = await call(base);
      add("unchanged", same.row);
      await copyFile(join(hold, `${s.page}-clean.html`), join(hold, `m${i}.html`));
      const done = await call(base);
      add("success", done.row);
      // Score the compact result's first big or medium problem, as the agent would read it.
      // A problem names its elements by element, by on (+ nth), or by rule (all that match it).
      const groups = ((first.json?.findings as Group[] | undefined) ?? []).map((g) => ({
        ...g, element: readSelector(g.element ?? g.on ?? g.rule, first.json?.selectors),
      }));
      const top = groups.find((g) => g.severity !== "low");
      const changed = changedProperties(s.css);
      if (top && matches(top, s.expect)) compact.lenientAt1++;
      if (top && matchesStrict(top, s.expect, changed)) compact.strictAt1++;
      if (groups.some((g) => matchesStrict(g, s.expect, changed))) compact.strictAny++;
      perMistake.push({
        id: s.id,
        initial: first.row.tokensEst,
        unchanged: same.row.tokensEst,
        success: done.row.tokensEst,
        status: done.row.status,
        strictAt1: !!top && matchesStrict(top, s.expect, changed),
        strictAny: groups.some((g) => matchesStrict(g, s.expect, changed)),
      });
    }
    out.holdoutCompact = {
      ...compact,
      note: "first big or medium problem of the compact MCP result (selector = element or on), scored like npm run bench",
      strictAt1Pct: Math.round((1000 * compact.strictAt1) / compact.n) / 10,
      strictAnyPct: Math.round((1000 * compact.strictAny) / compact.n) / 10,
    };
    out.holdoutRows = perMistake;

    const err = await call({ reference: "nope.png", url: "typical/page.html" });
    add("error", err.row);
    out.error = err.row;
    out.findInputs = (await call({}, "find_inputs")).row;
    out.summary = Object.fromEntries(Object.entries(byOp).map(([op, rows]) => [op, stats(rows, BUDGET[op])]));
    await client.close();
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  const dest = join(import.meta.dirname, "results");
  await mkdir(dest, { recursive: true });
  const label = process.argv[2] ?? "tokens";
  await writeFile(join(dest, `${label}.json`), JSON.stringify(out, null, 2));
  await writeFile(join(dest, `${label}-raw.json`), JSON.stringify(raw, null, 1));
  console.log(JSON.stringify({ toolList: out.toolList, skill: out.skill, summary: out.summary, holdoutCompact: out.holdoutCompact }, null, 1));
}

await main();
