// Visual Rewind from start to end on the example inventory: `npm run example:rewind`.
//
// The three versions in examples/rewind are put in place one after another, as if days had passed. The
// edit at the end is made by this script, in a copy: the plugin itself never edits a page.
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { closeSharedBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";

const from = resolve("examples/rewind");
const root = resolve(".design-inspector/rewind-example");
const app = join(root, "app");
const outDir = join(root, "report");
await rm(root, { recursive: true, force: true });
await mkdir(app, { recursive: true });
// This example keeps its looks here, not among your own.
process.env.DESIGN_INSPECTOR_REWIND_DIR = join(root, "looks");
const ctx: CheckContext = { baseDir: app, outDir, readPath: (p) => join(app, p), pageUrl: (u) => u };
const run = async (spec: Record<string, unknown>) => {
  const r = await runCheck(ctx, "rewind", { version: 1, file: "component.json", ...spec });
  console.log(`${String(spec.op).padEnd(8)} ${r.verdict === "pass" ? "ok " : r.verdict === "fail" ? "NO " : "?  "} ${r.headline}`);
  for (const p of r.problems.slice(0, 4)) console.log(`             ${p.detail}`);
  return r;
};
const keep = (name: string) => copyFile(join(outDir, "rewind.html"), join(root, name));

await copyFile(join(from, "component.json"), join(app, "component.json"));
const ids: string[] = [];
for (const [file, label] of [["1-lagoon", "Lagoon"], ["2-ember", "Ember"], ["3-slate", "Slate"]]) {
  await copyFile(join(from, "versions", `${file}.html`), join(app, "index.html"));
  ids.push((await run({ op: "record", label })).details.id as string);
}
await run({ op: "history" });
await keep("1-timeline.html");

const preview = await run({ op: "preview", from: ids[0], fields: ["background", "corners"] });
await keep("2-preview.html");

const page = await readFile(join(app, "index.html"), "utf8");
const edit = "  #inventory { background-color: #123E44; border-radius: 20px }\n";
const edited = page.replace("  #shop { border-color", `${edit}  #shop { border-color`);
await writeFile(join(app, "edited.html"), edited);
const verified = await run({ op: "verify", plan: preview.details.plan, url: "edited.html" });
await keep("3-verified.html");

// The same edit with the search switched off: it looks right, and it is refused.
await writeFile(join(app, "broken.html"), edited.replace("search.addEventListener('input'", "search.addEventListener('never'"));
console.log("\nThe same look with a search field that does nothing:");
const broken = await run({ op: "verify", plan: preview.details.plan, url: "broken.html" });
await closeSharedBrowser();

console.log(`\nOpen these in a browser, in this order:\n  ${["app/index.html", "1-timeline.html", "2-preview.html", "app/edited.html", "3-verified.html"].map((f) => join(root, f)).join("\n  ")}`);
process.exit(preview.verdict === "pass" && verified.verdict === "pass" && broken.verdict === "fail" ? 0 : 1);
