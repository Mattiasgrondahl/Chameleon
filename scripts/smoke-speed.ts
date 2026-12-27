// The timing check on the sample inventory, which can do needless layout work before the same result.
// It prints what it measured and is not part of the tests: times depend on the computer and its load.
// Run it with: npx tsx scripts/smoke-speed.ts [standard|deep]. A quick run is too small for a comparison.
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeSharedBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";

const from = fileURLToPath(new URL("../examples/playground/", import.meta.url));
const dir = await mkdtemp(join(tmpdir(), "di-speed-"));
process.env.DESIGN_INSPECTOR_REWIND_DIR = `${dir}-store`;
const ctx: CheckContext = { baseDir: dir, outDir: join(dir, "report"), readPath: (p) => resolve(dir, p), pageUrl: (u) => u };
const budget = process.argv[2] ?? "standard";
let wrong = 0;
try {
  await copyFile(join(from, "inventory.html"), join(dir, "inventory.html"));
  await mkdir(join(dir, "design-checks"));
  const part = JSON.parse(await readFile(join(from, "design-checks", "inventory.json"), "utf8")) as Record<string, unknown>;
  const put = (name: string, url: string) => writeFile(join(dir, "design-checks", `${name}.json`), JSON.stringify({ ...part, component: name, url }));
  await put("slowed", "inventory.html?slow=1");
  await put("same", "inventory.html");
  for (const [name, want] of [["slowed", "fail"], ["same", "unknown"]] as const) {
    const began = Date.now();
    const r = await runCheck(ctx, "speed", { part: name, timing: "select-item", against: "inventory.html", budget });
    const { rawMs, decision } = JSON.parse(await readFile(join(ctx.outDir, r.file), "utf8")) as { rawMs: unknown; decision: unknown };
    if (r.verdict !== want) wrong++;
    console.log(`${r.verdict === want ? "as expected" : `NOT AS EXPECTED (${want})`}  ${name}: ${r.headline}`);
    console.log(`  ${r.tested}, in ${Math.round((Date.now() - began) / 1000)} s`);
    console.log(`  ${JSON.stringify(decision)}\n  ${JSON.stringify(rawMs)}`);
  }
} finally {
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true });
}
process.exitCode = wrong ? 1 : 0;
