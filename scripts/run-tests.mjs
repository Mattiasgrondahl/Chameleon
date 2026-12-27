// Test runner behind `npm test`. Why it exists: `--test-timeout` needs Node 20.11+, but the
// package supports Node 20.10. So the flag is added only where Node knows it. On 20.10 the
// per-test timeout is missing (CI's job timeout still stops a hang). It also expands the
// test/*.test.ts glob itself, because Node 20 does not and Windows shells do not either.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const [major, minor] = process.versions.node.split(".").map(Number);
const hasTestTimeout = major > 20 || (major === 20 && minor >= 11);

const files = readdirSync("test").filter((f) => f.endsWith(".test.ts")).sort().map((f) => `test/${f}`);
const args = ["--import", "tsx", "--test", "--test-concurrency=4"];
if (hasTestTimeout) args.push("--test-timeout=300000");
args.push(...files, ...process.argv.slice(2));

const r = spawnSync(process.execPath, args, { stdio: "inherit" });
process.exit(r.status ?? 1);
