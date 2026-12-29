// Test runner behind `npm test`. Why it exists: `--test-timeout` needs Node 20.11+, but the
// package supports Node 20.10. So the flag is added only where Node knows it. On 20.10 the
// per-test timeout is missing (CI's job timeout still stops a hang). It also expands the
// test/*.test.ts glob itself, because Node 20 does not and Windows shells do not either.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const [major, minor] = process.versions.node.split(".").map(Number);
const hasTestTimeout = major > 20 || (major === 20 && minor >= 11);

// `npm test -- --shard=2/6` runs one of six parts, for CI: every sixth file, so no part gets all slow ones.
const extra = process.argv.slice(2);
const at = extra.findIndex((a) => a.startsWith("--shard="));
let [part, parts] = [1, 1];
if (at >= 0) {
  [part, parts] = extra.splice(at, 1)[0].slice("--shard=".length).split("/").map(Number);
  if (!(Number.isInteger(part) && Number.isInteger(parts) && part >= 1 && part <= parts)) {
    console.error("--shard needs a part and a total, such as --shard=2/6.");
    process.exit(2);
  }
}

const all = readdirSync("test").filter((f) => f.endsWith(".test.ts")).sort().map((f) => `test/${f}`);
const files = all.filter((_, i) => i % parts === part - 1);
const args = ["--import", "tsx", "--test", process.env.TEST_FILES_AT_ONCE ? `--test-concurrency=${Number(process.env.TEST_FILES_AT_ONCE)}` : "--test-concurrency=4"];
// It counts for a whole file too. GitHub's computers are slower and set a longer one in ci.yml.
if (hasTestTimeout) args.push(process.env.TEST_TIMEOUT_MS ? `--test-timeout=${Number(process.env.TEST_TIMEOUT_MS)}` : "--test-timeout=300000");
args.push(...files, ...extra);

const r = spawnSync(process.execPath, args, { stdio: "inherit" });
process.exit(r.status ?? 1);
