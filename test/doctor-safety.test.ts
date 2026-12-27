// The doctor / check_setup write probe follows the same rule as the inspections: only a real
// .design-inspector folder, never through a link, and it leaves nothing behind.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { runDoctor } from "../src/doctor.js";

const made: string[] = [];
after(async () => {
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), "di-doctor-"));
  made.push(d);
  return d;
};
const folderCheck = async (baseDir: string) => (await runDoctor({ baseDir, browserTimeoutMs: 1 })).checks.find((c) => c.name === "Report folder");

test("a .design-inspector link is refused and nothing is written where it points", { timeout: 60_000 }, async (t) => {
  const project = await tmp();
  const elsewhere = await tmp();
  try {
    // A junction needs no admin rights on Windows; a dir symlink elsewhere.
    await symlink(elsewhere, join(project, ".design-inspector"), process.platform === "win32" ? "junction" : "dir");
  } catch {
    return t.skip("links cannot be created here");
  }
  const check = await folderCheck(project);
  assert.equal(check?.ok, false);
  assert.match(check?.detail ?? "", /link/);
  assert.deepEqual(await readdir(elsewhere), []);
});

test("a file named .design-inspector is reported, not replaced", { timeout: 60_000 }, async () => {
  const project = await tmp();
  await writeFile(join(project, ".design-inspector"), "mine");
  const check = await folderCheck(project);
  assert.equal(check?.ok, false);
  assert.match(check?.detail ?? "", /not a folder/);
});

test("the probe leaves no file behind and removes only a folder it created", { timeout: 60_000 }, async () => {
  const fresh = await tmp();
  assert.equal((await folderCheck(fresh))?.ok, true);
  assert.equal(existsSync(join(fresh, ".design-inspector")), false, "folder created by the check is removed");

  const existing = await tmp();
  await mkdir(join(existing, ".design-inspector"));
  await writeFile(join(existing, ".design-inspector", "report.json"), "{}");
  assert.equal((await folderCheck(existing))?.ok, true);
  assert.deepEqual(await readdir(join(existing, ".design-inspector")), ["report.json"], "only the user's file remains");
});
