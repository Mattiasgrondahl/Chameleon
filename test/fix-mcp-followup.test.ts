// Follow-up results of the MCP tools: what counts as fixed, how the next step names problems,
// where `more` points, and an explicit maxFindings.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { compactResult, groupFindings } from "../src/compact.js";
import { evaluate, recordFor, type Progress } from "../src/history.js";
import type { CompareResult, Finding } from "../src/types.js";
import { makePng } from "./helpers.js";

const png = Buffer.alloc(0);
const size = { width: 100, height: 100 };
const finding = (over: Partial<Finding> = {}): Finding => ({
  key: "k",
  category: "spacing",
  severity: "high",
  confidence: "high",
  basis: "estimated",
  element: "section.hero",
  property: "padding",
  expected: "padding left ≈ 36px",
  actual: "padding left 8px",
  suggestion: "Adjust padding of section.hero.",
  region: { x: 0, y: 0, width: 10, height: 10 },
  ...over,
});
const result = (findings: Finding[]): CompareResult => ({
  canvas: size, referenceSize: size, currentSize: size, diffPixels: 0, totalPixels: 100, matchRatio: 0.9,
  regions: [], findings, domAnalysis: true, warnings: [], diffPng: png, referencePng: png, currentPng: png,
});
const paths = { html: "/p/report.html", json: "/p/report.json" };
const progressOf = (...rounds: Finding[][]): Progress => evaluate(rounds.map((f, i) => recordFor(result(f), i + 1, "")), 6);
interface Json {
  forUser: { nextStep: string; problems: string[] };
  progress: { status: string; fixed?: string[]; fixedCount?: number };
  findings: { id: string; state?: string; element?: string; severity: string }[];
  unchanged?: string[];
  more?: string;
}
/** The result of the last of several rounds. */
const last = (rounds: Finding[][]): Json =>
  compactResult(result(rounds[rounds.length - 1]), progressOf(...rounds), { maxFindings: 5, paths }).json as unknown as Json;
const idOf = (f: Finding) => groupFindings([f])[0].group.id;
const card = (i: number, px: number) => finding({ element: `div.card:nth-of-type(${i})`, actual: `padding left ${px}px` });

test("a half-fixed problem keeps its id, is `changed`, and is not listed as fixed", () => {
  const colour = (hex: string) =>
    finding({ category: "color", property: "background-color", element: "a.cta", basis: "measured", expected: "background-color #2563eb", actual: `background-color ${hex}` });
  const moved = (y: number) => finding({ category: "position", property: undefined, element: "h2", expected: "top-left ≈ (16, 80)", actual: `top-left (16, ${y})` });
  for (const [before, after] of [
    [finding(), finding({ actual: "padding left 18px" })],
    // Fixing one side changes what is expected as well.
    [finding(), finding({ expected: "padding top ≈ 36px, left ≈ 36px", actual: "padding top 36px, left 8px" })],
    [colour("#dc2626"), colour("#9333ea")],
    [moved(20), moved(60)],
  ]) {
    const j = last([[before], [after]]);
    assert.deepEqual(j.findings.map((f) => [f.id, f.state]), [[idOf(before), "changed"]]);
    assert.equal(j.progress.fixed, undefined);
    assert.equal(j.progress.fixedCount, undefined);
  }
});

test("a finished problem is still listed as fixed, also next to one of the same kind on a sibling", () => {
  const hero = finding();
  const button = finding({ element: "a.cta" });
  assert.deepEqual(last([[hero, button], [button]]).progress.fixed, [idOf(hero)]);

  // Two cards with different wrong values share property and selector: two problems, two ids.
  const round1 = [card(1, 8), card(2, 12)];
  const ids = Object.fromEntries(groupFindings(round1).map((g) => [g.members[0].element, g.group.id]));
  const first = ids["div.card:nth-of-type(1)"];
  assert.notEqual(first, ids["div.card:nth-of-type(2)"]);
  assert.deepEqual(last([round1, [card(2, 12)]]).progress.fixed, [first], "card 1 is fixed, card 2 is not");
  const partly = last([round1, [card(1, 10), card(2, 12)]]);
  assert.equal(partly.progress.fixed, undefined, "card 1 is only partly fixed");
  assert.deepEqual(partly.findings.map((f) => f.state), ["changed"]);
  assert.equal(partly.unchanged?.length, 1);
});

test("the same kind of mistake newly made on another sibling is new, not a change of the approved one", () => {
  const j = last([[card(1, 8)], [card(1, 8), card(5, 2)]]);
  assert.equal(j.findings.find((f) => f.element === "div.card:nth-of-type(5)")?.state, "new");
  assert.equal(j.progress.fixed, undefined);
});

/** Ids of a first look by element. */
const idsIn = (round: Finding[]) => new Map(groupFindings(round).map((g) => [g.members[0].element!, g.group.id]));
const card1 = "div.card:nth-of-type(1)";
const card2 = "div.card:nth-of-type(2)";

test("a mistake on another sibling than the fixed one is new, under another id, and the fix is reported", () => {
  const moved = (i: number, y: number) =>
    finding({ category: "position", property: undefined, element: `li:nth-of-type(${i})`, expected: "top-left ≈ (0, 10)", actual: `top-left (0, ${y})` });
  for (const [before, after] of [
    [card(1, 8), card(3, 2)],
    [card(1, 8), card(3, 8)], // the same values: the problem would have the same id on its own
    [moved(1, 30), moved(4, 240)],
    [finding({ element: "body > div:nth-of-type(1)" }), finding({ element: "body > div:nth-of-type(9)", expected: "padding top 4px", actual: "padding top 90px" })],
  ]) {
    const j = last([[before], [after]]);
    assert.deepEqual(j.progress.fixed, [idOf(before)]);
    assert.deepEqual(j.findings.map((f) => f.state), ["new"]);
    assert.notEqual(j.findings[0].id, idOf(before));
    // The new id stays from then on.
    assert.deepEqual(last([[before], [after], [after]]).unchanged, [j.findings[0].id]);
  }
});

test("a problem nobody touched keeps its id and stays unchanged when its siblings change", () => {
  const two = idsIn([card(1, 8), card(2, 12)]);
  const fixedOne = last([[card(1, 8), card(2, 12)], [card(2, 12)]]);
  assert.deepEqual(fixedOne.progress.fixed, [two.get(card1)]);
  assert.deepEqual(fixedOne.unchanged, [two.get(card2)]);
  assert.deepEqual(fixedOne.findings, []);
  const brokeOne = last([[card(1, 8)], [card(1, 8), card(5, 2)]]);
  assert.deepEqual(brokeOne.unchanged, [idOf(card(1, 8))]);
  assert.deepEqual(brokeOne.findings.map((f) => f.state), ["new"]);
});

test("one sibling finished and the other half-fixed in the same round: fixed and changed, each under its id", () => {
  const rounds = [[card(1, 8), card(2, 12)], [card(2, 20)]];
  const ids = idsIn(rounds[0]);
  const j = last(rounds);
  assert.deepEqual(j.progress.fixed, [ids.get(card1)]);
  assert.deepEqual(j.findings.map((f) => [f.id, f.state]), [[ids.get(card2), "changed"]]);
  // The id holds for the rest of the loop, although the values it was made from are gone.
  assert.deepEqual(last([...rounds, [card(2, 20)]]).unchanged, [ids.get(card2)]);
  assert.deepEqual(last([...rounds, [card(2, 30)], []]).progress.fixedCount, 1);
});

test("a problem that splits or merges is changed, and no part that is still wrong is called fixed", () => {
  const id = idOf(card(1, 8));
  const split = last([[card(1, 8), card(2, 8)], [card(1, 8), card(2, 20)]]);
  assert.equal(split.progress.fixed, undefined);
  assert.deepEqual(split.findings.map((f) => f.state), ["changed", "changed"]);
  assert.equal(split.findings.filter((f) => f.id === id).length, 1, "one part keeps the id, the other gets its own");
  const merged = last([[card(1, 8), card(2, 12)], [card(1, 20), card(2, 20)]]);
  assert.equal(merged.progress.fixed, undefined);
  assert.deepEqual(merged.findings.map((f) => f.state), ["changed"]);
});

test("a round saved without places (older version) is not compared with, instead of calling everything fixed", () => {
  const old = { ...recordFor(result([card(1, 8)]), 1, ""), problems: { pold123: "0sig000" } };
  const p = evaluate([old, recordFor(result([card(1, 8)]), 2, "")], 6);
  assert.equal(p.previousProblems, undefined);
  const j = compactResult(result([card(1, 8)]), p, { maxFindings: 5, paths }).json as unknown as Json;
  assert.equal(j.progress.fixed, undefined);
  assert.equal(j.findings.length, 1);
  assert.equal(j.findings[0].state, undefined);
});

test("get_findings knows a problem by the id it had in the first round", async () => {
  await withServer(async (dir, call) => {
    await mkdir(join(dir, ".design-inspector"));
    const rounds = [[card(1, 8), card(2, 12)], [card(2, 20)]];
    const save = (progress: unknown) => writeFile(join(dir, ".design-inspector", "report.json"), JSON.stringify({ findings: rounds[1], progress }));
    await save(progressOf(...rounds));
    const id = idsIn(rounds[0]).get(card2)!;
    assert.deepEqual((await call("get_findings", { ids: [id] })).findings.map((f) => [f.id, f.state]), [[id, "changed"]]);
    // A report of an older version, without places, can still be read.
    await save({ ...progressOf(...rounds), previousProblems: { pold123: "0sig000" } });
    assert.equal((await call("get_findings", {})).findings.length, 1);
  });
});

test("nextStep names problems by id on a follow-up and by number on the first look", () => {
  const a = finding({ element: "section.mid" });
  const b = finding({ element: "footer.foot", expected: "padding left ≈ 24px" });
  assert.match(last([[a, b]]).forUser.nextStep, /^Fix items 1, 2 first/);
  // Two that read the same to the person are one line of the list, with the number of places.
  const alike = last([[a, finding({ element: "footer.foot" })]]).forUser;
  assert.deepEqual([alike.problems.length, /2 places/.test(alike.problems[0]), /^Fix item 1 first/.test(alike.nextStep)], [1, true, true], JSON.stringify(alike));
  const improved = last([[a, b], [b]]);
  assert.equal(improved.progress.status, "improved");
  assert.equal(improved.forUser.nextStep, `Fix ${idOf(b)} first.`, "item 1 of the only numbered list is the one already fixed");
  const stalled = last([[a, b], [a, b]]);
  assert.equal(stalled.progress.status, "stalled");
  assert.ok(stalled.forUser.nextStep.includes(`for ${idOf(a)}, ${idOf(b)};`), stalled.forUser.nextStep);
  assert.doesNotMatch(stalled.forUser.nextStep, /item/);
});

type Call = (name: string, args: Record<string, unknown>) => Promise<Json>;
/** Run against a real MCP server on a fresh project folder. */
async function withServer(run: (dir: string, call: Call) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "di-fix-mcp-"));
  const client = new Client({ name: "fix-mcp", version: "0" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", "src/cli.ts", "mcp"],
        env: { ...process.env, DESIGN_INSPECTOR_BASE_DIR: dir } as Record<string, string>,
      }),
    );
    await run(dir, async (name, args) => {
      const r = await client.callTool({ name, arguments: args });
      const texts = (r.content as { text?: string }[]).map((c) => c.text ?? "");
      assert.ok(!r.isError, texts.join("\n"));
      return JSON.parse(texts.find((t) => t.startsWith("{"))!);
    });
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test("the offsets in `more` return exactly the problems that were not listed", async () => {
  const old = Array.from({ length: 15 }, (_, i) =>
    finding({ element: `h${i}.x`, category: "typography", property: "font-size", basis: "measured", expected: `font-size ${i + 20}px`, actual: "font-size 10px" }),
  );
  const fresh = [finding({ element: "nav.a" }), finding({ element: "nav.b", severity: "low" })];
  await withServer(async (dir, call) => {
    await mkdir(join(dir, ".design-inspector"));
    for (const round2 of [old, [...old, ...fresh]]) {
      const progress = progressOf(old, round2);
      const j = compactResult(result(round2), progress, { maxFindings: 5, paths }).json as unknown as Json;
      await writeFile(join(dir, ".design-inspector", "report.json"), JSON.stringify({ findings: round2, progress }));
      const listed = new Set([...(j.unchanged ?? []), ...j.findings.map((f) => f.id)]);
      const unlisted = groupFindings(round2).map((g) => g.group.id).filter((id) => !listed.has(id));

      const offset = Number(/3 unchanged not listed: (?:get_findings )?offset (\d+)/.exec(j.more ?? "")?.[1]);
      const page = (await call("get_findings", { offset })).findings.map((f) => f.id);
      assert.equal(page.length, 3, j.more);
      assert.ok(page.every((id) => unlisted.includes(id)), j.more);
      if (round2 === old) continue;
      const smallAt = Number(/^1 small, to look at by eye: get_findings offset (\d+)/.exec(j.more ?? "")?.[1]);
      const [next] = (await call("get_findings", { offset: smallAt, limit: 1 })).findings;
      assert.ok(unlisted.includes(next.id) && next.severity === "low", j.more);
    }
  });
});

test("an explicit maxFindings returns small problems on a follow-up too; the default only counts them", async () => {
  const block = (color: string) => ({ x: 20, y: 20, width: 80, height: 60, color });
  const small = (d: number) => ({ x: 20 + d, y: 220, width: 80, height: 50, color: "#7c3aed" });
  await withServer(async (dir, call) => {
    const put = async (name: string, color: string, d: number) => writeFile(join(dir, name), await makePng(480, 320, [block(color), small(d)]));
    const compare = (args: Record<string, unknown>) => call("compare_screenshots", { reference: "ref.png", current: "cur.png", ...args });
    await put("ref.png", "#2563eb", 0);
    for (const maxFindings of [undefined, 50]) {
      await put("cur.png", "#dc2626", 0);
      await compare({ reset: true });
      await put("cur.png", "#2563eb", 1);
      const j = await compare({ maxFindings });
      if (maxFindings) {
        assert.ok(j.findings.length > 0 && j.findings.every((f) => f.severity === "low"), JSON.stringify(j));
        assert.equal(j.more, undefined);
      } else {
        assert.deepEqual(j.findings, []);
        assert.match(j.more ?? "", /small, to look at by eye/);
      }
    }
  });
});
