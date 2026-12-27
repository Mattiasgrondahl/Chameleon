import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";

// Review round 3, lane "tests": guards the test suite itself so browser tests cannot drift back to
// skipping silently on CI or leaking temp folders.
const testDir = resolve("test");

async function testFiles(): Promise<Array<{ name: string; src: string }>> {
  const names = (await readdir(testDir)).filter((n) => n.endsWith(".test.ts"));
  return Promise.all(names.map(async (name) => ({ name, src: await readFile(join(testDir, name), "utf8") })));
}

test("every test file that probes launchBrowser() fails on CI instead of skipping", async () => {
  const offenders: string[] = [];
  for (const { name, src } of await testFiles()) {
    if (!/await\s*\(\s*await\s+launchBrowser\(\)\s*\)\.close\(\)/.test(src)) continue;
    // A bare `catch {` right after the probe swallows the error without a CI check.
    const probe = src.slice(src.search(/launchBrowser\(\)\s*\)\.close\(\)/));
    const catchBlock = probe.slice(0, 400);
    if (!/process\.env\.CI/.test(catchBlock)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], "these files skip silently on CI when no browser launches");
});

test("every test file that creates a folder under tmpdir() removes it again", async () => {
  const offenders: string[] = [];
  for (const { name, src } of await testFiles()) {
    if (!/(mkdir|mkdtemp)\(\s*(join\(\s*)?tmpdir\(\)|join\(\s*tmpdir\(\)/.test(src)) continue;
    if (!/\brm\(/.test(src)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], "these files leave temp folders behind");
});

test("every test file with a file-level after() hook that captures pages closes the shared browser", async () => {
  const offenders: string[] = [];
  for (const { name, src } of await testFiles()) {
    if (!/^after\(/m.test(src) || !/\bcapturePage\b/.test(src)) continue;
    const hook = src.slice(src.search(/^after\(/m), src.search(/^after\(/m) + 400);
    if (!/closeSharedBrowser\(\)/.test(hook)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], "these files can leave the shared browser open after their tests");
});
