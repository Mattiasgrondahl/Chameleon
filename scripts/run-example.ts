import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { captureScreenshot } from "../src/capture.js";
import { runInspection } from "../src/inspect.js";
import { summarize } from "../src/report.js";

// 1. Render the "design" (reference.html) to the reference image.
// 2. Inspect the implementation (current.html, with deliberate mistakes) against it.
const size = { width: 800, height: 500 };
const url = (name: string) => pathToFileURL(resolve("examples/basic", name)).href;

// Write the generated reference into .design-inspector/ (git-ignored), never into the tracked
// examples/ folder, so running the example leaves the working tree clean. It is named design.png,
// not reference.png: the report writes its own reference.png into the same folder and refuses to
// overwrite an input image there.
const exampleDir = resolve(".design-inspector/example");
await mkdir(exampleDir, { recursive: true });
const referencePath = resolve(exampleDir, "design.png");
await writeFile(referencePath, await captureScreenshot({ url: url("reference.html"), ...size }));

const { result, progress, paths } = await runInspection({
  reference: referencePath,
  url: url("current.html"),
  outDir: ".design-inspector/example",
  reset: true,
});

console.log(summarize(result, progress));
console.log(`\nReport: ${paths.html}`);
