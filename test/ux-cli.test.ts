import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

function cli(...args: string[]) {
  const r = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test("CLI --version prints the package.json version and exits 0", () => {
  const want = JSON.parse(readFileSync("package.json", "utf8")).version;
  const r = cli("--version");
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), want);
  assert.equal(cli("-v").out.trim(), want);
});

test("CLI unknown option suggests the nearest one and drops the long parseArgs hint", () => {
  const r = cli("inspect", "--widht", "5");
  assert.equal(r.code, 2);
  assert.match(r.out, /Unknown option '--widht'\. Did you mean --width\?/);
  assert.doesNotMatch(r.out, /place it at the end of the command/);
  assert.doesNotMatch(r.out, /negative value/i);
  // Nothing close: no guess.
  const far = cli("inspect", "--zzzzzzzzzz");
  assert.equal(far.code, 2);
  assert.doesNotMatch(far.out, /Did you mean/);
});

test("CLI new options are validated: --reference-scale range, exit code 2", () => {
  const base = ["compare", "--reference", "x.png", "--current", "y.png"];
  const r = cli(...base, "--reference-scale", "9");
  assert.equal(r.code, 2);
  assert.match(r.out, /--reference-scale must be a number, at least 1 and at most 8/);
  assert.equal(cli(...base, "--reference-scale", "abc").code, 2);
});

test("CLI help lists doctor, --version, --reference-scale and --ignore-https-errors", () => {
  const r = cli("--help");
  assert.equal(r.code, 0);
  for (const word of ["doctor", "--version", "--reference-scale", "--ignore-https-errors"]) assert.ok(r.out.includes(word), word);
});

test("CLI doctor reports each check and exits 0 (all pass) or 1 (a check failed)", { timeout: 60_000 }, () => {
  const r = cli("doctor");
  assert.ok(r.code === 0 || r.code === 1, `exit ${r.code}`);
  for (const name of ["Node version", "Built files", "Playwright version", "Report folder", "Browser"]) {
    assert.match(r.out, new RegExp(`(PASS|FAIL)  ${name}:`));
  }
  // A failed check always carries a fix line.
  if (r.code === 1) assert.match(r.out, /Fix: /);
});

test("CLI: a mistyped command suggests the right one", () => {
  const r = cli("inpsect");
  assert.equal(r.code, 2);
  assert.match(r.out, /Unknown command "inpsect"\. Did you mean inspect\?/);
});
