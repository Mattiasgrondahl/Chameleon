// Places where following the texts to the letter would give a wrong answer: each is checked against
// what the code does.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { suggestViewport } from "../src/discover.js";
import { REPEATS } from "../src/front/runs.js";
import { tallReferenceWarning } from "../src/inspect.js";
import { sheet } from "../src/video/pictures.js";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");
const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

test("a tall design is told apart also when nothing suggests fullPage", () => {
  // Both inputs named, so find_inputs is not called, and the inspection does not warn either.
  const size = { width: 1440, height: 1300 };
  assert.equal(suggestViewport(size.width, size.height).suggestedViewport.fullPage, true);
  assert.equal(tallReferenceWarning(size, { url: "http://localhost:5173/" }), undefined);
  // The number is the one find_inputs goes by.
  assert.equal(suggestViewport(1440, 1100).suggestedViewport.fullPage, false);
  assert.equal(suggestViewport(1440, 1101).suggestedViewport.fullPage, true);
  assert.match(read("skills/design-inspector/SKILL.md"), /or it is over 1100px high at 1x/);
});

test("the report of a comparison through run_check is told where it is", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-report-"));
  dirs.push(dir);
  const out = join(dir, ".design-inspector");
  const ctx: CheckContext = { baseDir: dir, outDir: out, readPath: (p) => join(dir, p), pageUrl: (u) => u };
  const png = await sharp({ create: { width: 320, height: 240, channels: 3, background: "#ffffff" } }).png().toBuffer();
  await writeFile(join(dir, "design.png"), png);
  await writeFile(join(dir, "shot.png"), png);
  await runCheck(ctx, "auto", { reference: "design.png", image: "shot.png" });
  // Without outDir, get_findings reads the folder itself, where this comparison wrote no report.
  assert.ok(existsSync(join(out, "check", "report.json")));
  assert.ok(!existsSync(join(out, "report.json")));
  const parts = read("skills/design-inspector/parts.md");
  assert.match(parts, /`\.design-inspector\/check\/report\.html`/);
  assert.match(parts, /`get_findings` `outDir: "\.design-inspector\/check"`/);
});

test("check again is not told as the check that found the problem", () => {
  assert.ok(REPEATS.includes("preview"));
  const parts = read("skills/design-inspector/parts.md");
  assert.match(parts, /"Check again": the same call again\./);
  assert.match(parts, /repeats only the newest check, a preview too/);
});

test("boxes read off frame pictures are turned back into video px", async () => {
  const data = new Uint8Array(1920 * 1080 * 4);
  const picture = { data, width: 1920, height: 1080, t: 0 };
  const shown = await sharp(await sheet([{ label: "0 ms", picture }])).metadata();
  assert.ok(shown.width! < picture.width, `${shown.width}`);
  const video = read("skills/design-inspector/video.md");
  assert.match(video, /scaled, under a 24px time bar: turn boxes back into video px/);
  assert.ok(video.length <= 5000, `${video.length} characters`);
});

test("/report does not open an older report beside a check that has its own page", () => {
  const report = read("commands/report.md");
  assert.match(report, /skip steps 1 and 2/);
  // The report folder may be one the user named, so the comparison is looked for beside its page.
  assert.match(report, /with that `check` folder as `outDir`/);
});
