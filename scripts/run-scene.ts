// A 3D box that looks right from the front, corrected with the scene inspector: `npm run example:scene`.
//
// The author of the box is this script: it draws pictures from three numbers and changes only those
// numbers. It never sees the reference's numbers, and the plugin never changes the box.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { boxView } from "../test/scene-fixtures.js";
import { correct, type Author, type Params } from "./scene-loop.js";

const root = resolve(".design-inspector/scene-example");
await rm(root, { recursive: true, force: true });
await mkdir(join(root, "reference"), { recursive: true });
const ctx: CheckContext = { baseDir: root, outDir: join(root, "report"), readPath: (p) => join(root, p), pageUrl: (u) => u };
const YAW = { front: 0, side: 90, oblique: 45 } as const;
type ViewName = keyof typeof YAW;

for (const [name, yaw] of Object.entries(YAW)) await writeFile(join(root, "reference", `${name}.png`), await boxView([{ w: 2, h: 3, d: 1.2 }], yaw, { size: 768 }));

const views = (folder: string, names: ViewName[]) => names.map((id) => ({ id, projection: "orthographic", yaw: YAW[id], pixelsPerUnit: 100, reference: { image: `reference/${id}.png` }, current: { image: `${folder}/${id}.png` } }));
async function draw(p: Params, folder: string, names: ViewName[]): Promise<unknown[]> {
  await mkdir(join(root, folder), { recursive: true });
  for (const id of names) await writeFile(join(root, folder, `${id}.png`), await boxView([{ w: p.width, h: p.height, d: p.depth }], YAW[id], { size: 768, ppu: 100 * (id === "side" ? p.sideZoom : 1) }));
  return views(folder, names);
}
const author: Author = {
  limits: { width: [0.05, 5], height: [0.05, 5], depth: [0.05, 5], sideZoom: [0.25, 4] },
  render: (p, folder) => draw(p, folder, ["front", "side"]),
  control: (name) => (name === "camera-scale:side" ? "sideZoom" : ["width", "height", "depth"].includes(name) ? name : undefined),
};
const look = async (title: string, list: unknown[], more: object = {}) => {
  const r = await runCheck(ctx, "scene", { version: 1, op: "model", subject: "torso", views: list, ...more });
  console.log(`${title}\n  ${r.verdict === "pass" ? "ok " : r.verdict === "fail" ? "NO " : "?  "} ${r.headline}`);
  return r;
};
const keep = async (name: string) => writeFile(join(root, name), await readFile(join(ctx.outDir, "check-scene.html")));

const thin = { width: 2, height: 3, depth: 0.6, sideZoom: 1 };
const front = await look("1. The front view alone:", await draw(thin, "front-only", ["front"]));
for (const n of front.notes.slice(0, 1)) console.log(`      ${n}`);
await look("\n2. The front and the side:", await draw(thin, "thin", ["front", "side"]));
await keep("1-side-view.html");
const trick = await look("\n3. The side camera zoomed until the width fits:", await draw({ ...thin, sideZoom: 2 }, "trick", ["front", "side"]));
await keep("2-camera-trick.html");

console.log("\n4. The author follows the answers, starting from the trick, one number at a time:");
const loop = await correct(ctx, author, { ...thin, sideZoom: 2 }, { subject: "torso" }, 3, (s) => console.log(`  ${s}`));
console.log(`  stopped: ${loop.stopped}`);

// The corrected numbers go to disk, are read back, and are drawn again in a new folder.
await writeFile(join(root, "corrected.json"), JSON.stringify(loop.params, null, 2));
const saved = JSON.parse(await readFile(join(root, "corrected.json"), "utf8")) as Params;
const last = await look("\n5. The saved box, drawn again, with a view that was never used above:", await draw(saved, "final", ["front", "side", "oblique"]), { confirm: ["oblique"] });
await keep("3-corrected.html");

console.log(`\nOpen these in a browser, in this order:\n  ${["1-side-view.html", "2-camera-trick.html", "3-corrected.html"].map((f) => join(root, f)).join("\n  ")}`);
process.exit(front.verdict === "pass" && trick.verdict === "fail" && last.verdict === "pass" && last.details.confirmed === "pass" ? 0 : 1);
