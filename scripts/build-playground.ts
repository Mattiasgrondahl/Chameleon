// Draws the pictures and works out the findings that examples/playground/index.html shows. Every finding
// in it comes from the real engine: nothing is written by hand. Run it after a change of the sample pages
// or of the engine: npx tsx scripts/build-playground.ts
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { closeSharedBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import type { RawImage } from "../src/compare.js";
import { readOwnPackage } from "../src/doctor.js";
import { corrected, measure, PICTURES, PLAYGROUND, settingsCase, setupOf } from "../src/front/demo.js";

/** Settings of the page that get an answer without a terminal, with what they are called in the list. */
const LIST: [string, string][] = [
  ["clean", "The correct page"],
  ["cap-960", "Too narrow"],
  ["cap-960-odd", "Too narrow, and one wrong colour"],
  ["odd", "One wrong colour"],
  ["at-390-cap-960", "Too narrow, on a phone"],
  ["pad-40", "Too much space inside"],
  ["gap-28", "Gaps too wide"],
  ["line-ff8a3c", "Wrong border colour"],
  ["long", "Long names"],
  ["at-390-long", "Long names, on a phone"],
  ["no-art", "Pictures missing"],
];
const SHOWN = 4;

const png = (i: RawImage): Promise<Buffer> => sharp(i.data, { raw: { width: i.width, height: i.height, channels: 4 } }).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
const out = await mkdtemp(join(tmpdir(), "di-playground-"));
const ctx: CheckContext = { baseDir: PLAYGROUND, outDir: out, readPath: (p) => join(PLAYGROUND, p), pageUrl: (u) => u };
try {
  const cases: Record<string, unknown> = {};
  for (const [name, title] of LIST) {
    const m = await measure(ctx, setupOf(name)!);
    cases[name] = { title, found: m.main.slice(0, SHOWN).map((f) => f.text), more: Math.max(0, m.main.length - SHOWN), smaller: m.small.length, after: corrected(m) };
    console.log(`${name}: ${m.main.length} found, ${m.small.length} smaller. ${corrected(m)}`);
    if (name === "cap-960-odd") for (const [k, file] of Object.entries(PICTURES)) await writeFile(join(PLAYGROUND, file), await png(m.pictures[k as keyof typeof PICTURES]));
  }
  const s = await settingsCase(ctx);
  // Without the label the report puts on top, and without the empty lower half.
  for (const [i, file] of [[1, "settings-found.png"], [2, "settings-corrected.png"]] as const) {
    const shot = sharp(await readFile(join(out, "evidence", `${s.evidence![i]}.png`)));
    await shot.extract({ left: 0, top: 26, width: 390, height: 540 }).png({ compressionLevel: 9 }).toFile(join(PLAYGROUND, file));
  }
  const data = { version: readOwnPackage().version, cases, settings: s.lead!.map((l) => l.replace(/^\d\. [^:]+: /, "")) };
  await writeFile(join(PLAYGROUND, "cases.js"), `// Made by scripts/build-playground.ts with the real engine. Do not edit by hand.\nwindow.playground = ${JSON.stringify(data, null, 1)};\n`);
  console.log(`Written: cases.js and 4 pictures, engine version ${data.version}.`);
} finally {
  await closeSharedBrowser();
  await rm(out, { recursive: true, force: true });
}
