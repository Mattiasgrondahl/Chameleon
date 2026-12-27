// A design exported at 1.5x or 4x holds the findings back as a 2x one does, a bar on the design is
// also seen behind a padding finding, and a height difference beside colours is still its own problem.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage } from "../src/capture.js";
import { compactResult } from "../src/compact.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";
import { compareImages, type RawImage } from "../src/compare.js";
import type { Progress } from "../src/history.js";
import { barAboveFinding, designFileWarnings, runInspection } from "../src/inspect.js";
import type { CompareResult, Finding } from "../src/types.js";

const finding = (over: Partial<Finding> = {}): Finding => ({
  key: "k",
  category: "color",
  severity: "high",
  confidence: "high",
  basis: "estimated",
  element: "button",
  property: "color",
  expected: "text color ≈ #000000",
  actual: "color #ff0000",
  suggestion: "Set color of button to #000000.",
  region: { x: 0, y: 0, width: 10, height: 10 },
  ...over,
});
const png = Buffer.alloc(0);
const result = (findings: Finding[], over: Partial<CompareResult> = {}): CompareResult => ({
  canvas: { width: 1280, height: 800 },
  referenceSize: { width: 1280, height: 800 },
  currentSize: { width: 1280, height: 800 },
  diffPixels: 1,
  totalPixels: 100,
  matchRatio: 0.9,
  regions: [],
  findings,
  domAnalysis: true,
  warnings: [],
  diffPng: png,
  referencePng: png,
  currentPng: png,
  ...over,
});
const progress = { iteration: 1, maxIterations: 6, status: "first-run", shouldContinue: true, reason: "" } as Progress;
const run = (r: CompareResult) => compactResult(r, progress, { maxFindings: 8, paths: { dir: ".", html: "report.html" } } as never) as unknown as { text: string; json: { findings: unknown[]; forUser: { nextStep: string; problems?: string[] } } };

test("a 1.5x or 4x export holds the findings back like a 2x one", () => {
  for (const [scale, width, height] of [[1.5, 1920, 1200], [4, 5120, 3200]]) {
    const { text, json } = run(result([finding()], { referenceSize: { width, height }, warningCodes: ["retina-reference"] }));
    assert.match(text, new RegExp(`looks like a ${scale}x export`));
    assert.equal(json.findings.length, 0);
    assert.match(json.forUser.nextStep, new RegExp(`referenceScale ${scale}`));
  }
});

/** White, with dark marks over the rows from `top` to `bottom` between the columns `left` and `right`. */
function picture(width: number, height: number, top: number, bottom: number, left = 10, right = 30): RawImage {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = top; y < bottom; y++) data.fill(40, (y * width + left) * 4, (y * width + right) * 4);
  return { data, width, height };
}
const padding = () => finding({ category: "spacing", property: "padding", element: "h1", expected: "padding top ≈ 60px", actual: "padding top 16px" });
const wide = [{ selector: "h1", box: { x: 0, y: 0, width: 390, height: 90 } }];

test("a bar on the design is seen when the space is asked for as padding or margin", () => {
  const design = picture(390, 700, 10, 34);
  assert.equal(barAboveFinding(design, [padding()], wide)?.height, 44);
  const margin = finding({ category: "spacing", property: "margin-top", element: "h1", expected: "margin top ≈ 44px", actual: "margin top 0px" });
  assert.equal(barAboveFinding(design, [margin], wide)?.height, 44);
  // Blank space, a column beside other content, a few pixels, and less space are no bar.
  assert.equal(barAboveFinding(picture(390, 700, 80, 120), [padding()], wide), undefined);
  assert.equal(barAboveFinding(design, [padding()], [{ selector: "h1", box: { x: 120, y: 0, width: 270, height: 90 } }]), undefined);
  assert.equal(barAboveFinding(design, [{ ...padding(), expected: "padding top ≈ 24px" }], wide), undefined);
  assert.equal(barAboveFinding(design, [{ ...padding(), expected: "padding top ≈ 0px" }], wide), undefined);
  // The strip may be a part the page lacks, so the warning says to add it then.
  const [warning] = designFileWarnings(design, design, [padding()], { elements: wide });
  assert.match(warning.text, /If it is a part of the page, add the part\.$/);
});

test("a height difference beside a colour or a corner only is still a problem of its own", () => {
  const height = finding({ category: "size-mismatch", element: undefined, property: undefined, basis: "measured", expected: "1280x900px", actual: "1280x800px", suggestion: "Screenshot sizes differ." });
  const corner = finding({ category: "border-radius", property: "border-radius", expected: "border-radius ≈ 8px", actual: "border-radius 0px" });
  for (const other of [finding(), corner]) {
    const { text, json } = run(result([height, other]));
    assert.match(text, /^2 things to fix/);
    assert.equal(json.forUser.problems?.length, 2);
  }
});

test("the height is not said to go away when only a colour differs beside it", async () => {
  const design = picture(200, 300, 20, 60, 20, 80);
  const page = picture(200, 200, 20, 60, 20, 80);
  for (let y = 20; y < 60; y++) for (let x = 20; x < 80; x++) page.data.set([200, 30, 30, 255], (y * 200 + x) * 4);
  const elements = [{ index: 0, parent: -1, depth: 0, isLeaf: true, selector: "div", tag: "div", box: { x: 20, y: 20, width: 60, height: 40 }, style: { color: "rgb(0, 0, 0)", backgroundColor: "rgb(200, 30, 30)", fontSize: "16px", fontWeight: "400", lineHeight: "24px", padding: "0px", borderTopLeftRadius: "0px" }, text: "" }];
  const { findings } = await compareImages(design, page, { elements } as never);
  assert.ok(findings.some((f) => f.category === "color"), findings.map((f) => f.category).join());
  assert.match(findings.find((f) => f.category === "size-mismatch")!.suggestion, /check the space at the bottom/);
});

test("one long text that goes on under the design is told as not compared, one that ends there is not", { skip: !(await browserAvailable()) && "no browser" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-below17-"));
  try {
    const page = async (height: number) => {
      const file = join(dir, `p${height}.html`);
      await writeFile(file, `<!doctype html><title>t</title><style>body{margin:0;background:#fff;font:14px/20px Arial}pre{margin:0;height:${height}px;background:#e2e8f0}</style><pre>Log of the day</pre>`);
      return pathToFileURL(file).href;
    };
    const reference = join(dir, "d.png");
    const size = { width: 400, height: 300, reuseBrowser: true };
    await writeFile(reference, (await capturePage({ url: await page(300), ...size, dom: false })).screenshot);
    for (const [height, below] of [[900, 600], [300, undefined]] as const) {
      const { result } = await runInspection({ reference, url: await page(height), outDir: join(dir, "out"), reset: true, ...size });
      assert.equal(result.belowPx, below);
    }
  } finally {
    await closeSharedBrowser();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
