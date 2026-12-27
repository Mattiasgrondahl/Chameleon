// Correct a scene in Blender with the answers of the scene inspectors:
//
//   npm run example:parcel -- "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"
//
// Add "fresh" for a courier with another shape, colour, antenna side and stripe count, and other mistakes.
//
// Blender draws an original scene from a fixed list of numbers, each try in a folder of its own. This script
// is the author: it changes numbers. The plugin only measures. No scene of yours is opened or changed.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { modelViews, stillSpecs } from "./parcel-specs.js";
import { correct, type Author, type Params } from "./scene-loop.js";

const blender = process.argv[2] ?? process.env.BLENDER ?? "";
if (!/^blender(\.exe)?$/i.test(basename(blender)) || !existsSync(blender)) {
  console.error('Give the path of Blender: npm run example:parcel -- "<path of blender>". Without Blender: npm run example:scene.');
  process.exit(2);
}
const started = Date.now();
const root = resolve(".design-inspector/parcel-example");
const script = resolve("examples/scene/parcel_run.py");
await rm(root, { recursive: true, force: true });
await mkdir(root, { recursive: true });
const ctx: CheckContext = { baseDir: root, outDir: join(root, "report"), readPath: (p) => join(root, p), pageUrl: (u) => u };

/** A new Blender process with factory settings: it shares nothing with a Blender you have open. */
async function draw(folder: string, ...more: string[]): Promise<void> {
  await promisify(execFile)(blender, ["--background", "--factory-startup", "--offline-mode", "--python-exit-code", "1", "--python", script, "--", "--out", join(root, folder), ...more], { maxBuffer: 1 << 26, timeout: 180_000 });
}
async function run(folder: string, params: Record<string, unknown>, only: string): Promise<void> {
  const file = join(root, `${folder}.json`);
  await writeFile(file, JSON.stringify(params));
  await draw(folder, "--params", file, "--only", only);
}
const look = async (title: string, spec: Record<string, unknown>) => {
  const r = await runCheck(ctx, "scene", spec);
  console.log(`${title}\n  ${r.verdict === "pass" ? "ok " : r.verdict === "fail" ? "NO " : "?  "} ${r.headline}`);
  return r;
};
const model = async (folder: string, names: string[], more: object = {}) => ({ version: 1, op: "model", subject: "torso", views: await modelViews(root, "reference", folder, "views-torso", names), ...more });

// Two mistakes: the torso is not deep enough, and the parcel has too few stripes. A third number is a
// trick: the side camera is zoomed in, until the torso looks as deep as it should.
const fresh = process.argv[3] === "fresh";
const look0 = fresh ? { paint: [0.72, 0.3, 0.16], antennaSide: "right" } : {};
const wanted = fresh ? { torsoWidth: 1.6, torsoHeight: 3.4, torsoDepth: 1.5, parcelStripes: 12 } : {};
const start: Params = fresh ? { torsoWidth: 2.2, torsoHeight: 3.4, torsoDepth: 0.9, parcelStripes: 8, sideCameraScale: 1.3 } : { torsoWidth: 2, torsoHeight: 3, torsoDepth: 0.6, parcelStripes: 4, sideCameraScale: 2 };
await Promise.all([run("reference", { ...look0, ...wanted }, "views,still,material"), run("start", { ...look0, ...start }, "views,still,material")]);

const front = await look("1. The front view alone:", await model("start", ["front"]));
await look("\n2. With the side view:", await model("start", ["front", "side"]));
await writeFile(join(root, "1-start.html"), await readFile(join(ctx.outDir, "check-scene.html")));

console.log("\n3. The author follows the answers, one number at a time, at most three rounds:");
const author: Author = {
  limits: { torsoDepth: [0.3, 2], torsoWidth: [1.4, 2.6], torsoHeight: [2.4, 3.8], sideCameraScale: [0.25, 2] },
  render: async (p, folder) => {
    await run(folder, { ...look0, ...p }, "views");
    return modelViews(root, "reference", folder, "views-torso", ["front", "side"]);
  },
  control: (name) => ({ depth: "torsoDepth", width: "torsoWidth", height: "torsoHeight", "camera-scale:side": "sideCameraScale" })[name],
};
const loop = await correct(ctx, author, start, { subject: "torso" }, 3, (s) => console.log(`  ${s}`));
console.log(`  stopped: ${loop.stopped}`);

// The right shape must not hide the wrong pattern.
const surface = async (folder: string) => (await stillSpecs(root, "reference", folder)).material;
const stripes = await look("\n4. The shape fits now. The surface of the parcel:", await surface("start"));
const change = ((stripes.details.causes ?? []) as { change?: { control: string; from: number; to: number } }[]).find((c) => c.change?.control.startsWith("pattern repeats"))?.change;
const fixed: Params = { ...loop.params, ...(change ? { parcelStripes: Math.round(loop.params.parcelStripes * (change.to / change.from)) } : {}) };

// The corrected scene is saved by one Blender process and drawn again by a new one.
await run("corrected", { ...look0, ...fixed }, "views,still,material");
await draw("reopened", "--open", join(root, "corrected", "scene.blend"));
const last = await look("\n5. The saved scene, opened again, with a view that was never used above:", await model("reopened", ["front", "side", "oblique"], { confirm: ["oblique"] }));
await writeFile(join(root, "2-corrected.html"), await readFile(join(ctx.outDir, "check-scene.html")));
const after = await look("\n6. Its surface:", await surface("corrected"));

const ok = (fresh || front.verdict === "pass") && stripes.verdict === "fail" && last.verdict === "pass" && last.details.confirmed === "pass" && after.verdict === "pass";
console.log(`\n${ok ? "Corrected" : "Not corrected"} in ${Math.round((Date.now() - started) / 1000)} s. Look at these, in this order:`);
console.log(`  ${["start/still/beauty.png", "1-start.html", "corrected/still/beauty.png", "2-corrected.html", "corrected/scene.blend"].map((f) => join(root, f)).join("\n  ")}`);
process.exit(ok ? 0 : 1);
