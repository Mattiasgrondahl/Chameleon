// The skill and the command texts tell the assistant what to call and what to tell the user. Each rule
// here is checked against the text, and against the code wherever the code is what makes it true.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { REPEATS } from "../src/front/runs.js";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const skill = read("skills/design-inspector/SKILL.md");
const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

test("after a fix, the check that found the problem is run again, not the newest one", () => {
  // "again" takes the newest of these, so a preview between the check and the fix would be repeated.
  assert.ok(REPEATS.includes("preview"));
  const step5 = /## 5\. Verify([\s\S]*?)\| status \|/.exec(skill)?.[1] ?? "";
  assert.match(step5, /make the call that found it again instead, with the same `check` and `spec`/);
  assert.match(step5, /`\{"again": true\}` repeats only the newest check, which may have been a preview/);
  assert.match(skill, /After a fix: the same call again \|/);
  assert.doesNotMatch(skill, /After a fix: `auto` with `again: true`/);
});

test("a comparison is told from other checks by what its page says, not by the time it was written", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-skill-"));
  dirs.push(dir);
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u };
  const picture = (file: string, background: string) => sharp({ create: { width: 320, height: 240, channels: 3, background } }).png().toFile(join(dir, file));
  await picture("design.png", "#ffffff");
  await picture("shot.png", "#dddddd");
  const page = () => readFile(join(ctx.outDir, "check-auto.html"), "utf8");

  await runCheck(ctx, "auto", { reference: "design.png", image: "shot.png" });
  assert.match(await page(), /check\/report\.html/);
  // A later check of another kind leaves check/report.html where it was.
  await runCheck(ctx, "auto", { image: "shot.png" });
  assert.doesNotMatch(await page(), /check\/report\.html/);
  assert.ok(await readFile(join(ctx.outDir, "check", "report.html"), "utf8"));

  const report = read("commands/report.md");
  assert.match(report, /`check-auto\.html` and it names `check\/report\.html`/);
  assert.doesNotMatch(report, /seconds/);
});

test("the texts hold whatever the tools take and print", () => {
  // Phones: a wide and a narrow width are asked for, whatever a preview adds by itself.
  assert.match(skill, /For phones, give `widths` with a wide and a narrow one, such as `\[1280, 320\]`/);
  assert.match(skill, /`fullPage` and `masks` where its inputs list them; where they do not, ignore a page-height line under `remaining`/);
  // A reply can hold the bare word, which a plugin install does not put on the path. No sentence may
  // forbid the longer form, and each text that hands over a command gives it.
  for (const file of ["skills/design-inspector/SKILL.md", "commands/preview.md", "commands/video.md"]) {
    assert.match(read(file), /\/dist\/cli\.js\\?"`/, file);
    assert.doesNotMatch(read(file), /as printed|do not retype/, file);
  }
  // Skill text is not sure to have the variable filled in; command text does.
  assert.doesNotMatch(skill, /CLAUDE_PLUGIN_ROOT/);
});
