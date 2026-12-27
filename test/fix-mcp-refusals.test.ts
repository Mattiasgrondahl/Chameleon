// A refusal may only name DESIGN_INSPECTOR_ALLOW_PATHS where setting it helps: for reading files.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { confinePath, confineUrl } from "../src/confine.js";
import { confineReportDir } from "../src/mcp.js";

const made: string[] = [];
const tmp = () => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), "di-fix-refuse-")));
  made.push(d);
  return d;
};
after(async () => {
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 3 });
});

/** The message of a refusal, with DESIGN_INSPECTOR_ALLOW_PATHS set to `allow` during the call. */
function refusal(run: () => unknown, allow?: string): string {
  const saved = process.env.DESIGN_INSPECTOR_ALLOW_PATHS;
  delete process.env.DESIGN_INSPECTOR_ALLOW_PATHS;
  if (allow) process.env.DESIGN_INSPECTOR_ALLOW_PATHS = allow;
  try {
    run();
  } catch (err) {
    return (err as Error).message;
  } finally {
    delete process.env.DESIGN_INSPECTOR_ALLOW_PATHS;
    if (saved !== undefined) process.env.DESIGN_INSPECTOR_ALLOW_PATHS = saved;
  }
  return assert.fail("was not refused");
}

test("an outDir outside .design-inspector names the real rule, whether or not ALLOW_PATHS lists it", () => {
  const base = tmp();
  const outside = tmp();
  for (const [outDir, allow] of [
    [join(outside, "reports"), undefined],
    [join(outside, "reports"), outside],
    ["reports", undefined],
    ["\\\\nas\\designs", undefined],
  ] as const) {
    const m = refusal(() => confineReportDir(outDir, base), allow);
    assert.match(m, /^Refused outDir .*\.design-inspector folder only/);
    assert.doesNotMatch(m, /ALLOW_PATHS/);
  }
  assert.equal(confineReportDir(undefined, base), join(base, ".design-inspector"));
  assert.equal(confineReportDir(".design-inspector/card", base), join(base, ".design-inspector", "card"));
});

test("network paths stay refused, without advice that cannot help", () => {
  const base = tmp();
  for (const run of [
    () => confinePath("\\\\nas\\designs\\home.png", { baseDir: base }),
    () => confinePath("//nas/designs/home.png", { baseDir: base }),
    () => confineUrl("file://nas/designs/home.html", { baseDir: base }),
  ]) {
    for (const allow of [undefined, "\\\\nas\\designs"]) {
      const m = refusal(run, allow);
      assert.match(m, /network/);
      assert.doesNotMatch(m, /ALLOW_PATHS/);
    }
  }
  // Where the variable does work, the hint stays.
  assert.match(refusal(() => confinePath(join(tmp(), "a.png"), { baseDir: base })), /DESIGN_INSPECTOR_ALLOW_PATHS/);
});

test("in a project on a network path the advice is to move the project, not the file", { skip: process.platform !== "win32" && "UNC paths exist on Windows only" }, () => {
  const baseDir = "\\\\127.0.0.1\\no-such-share\\app";
  for (const run of [
    () => confinePath("designs/home.png", { baseDir }),
    () => confinePath(`${baseDir}\\designs\\home.png`, { baseDir }),
    () => confineReportDir(undefined, baseDir),
  ]) {
    const m = refusal(run);
    assert.match(m, /open the project from a local folder/);
    assert.doesNotMatch(m, /copy the file|ALLOW_PATHS/);
  }
});

test("/report sends only subfolders of .design-inspector to get_findings", () => {
  const text = readFileSync(join(import.meta.dirname, "..", "commands", "report.md"), "utf8");
  assert.match(text, /`outDir` only for a subfolder of `\.design-inspector`/);
});
