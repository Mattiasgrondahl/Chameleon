/**
 * How often the visual debugger's first cause is right, on the public sets.
 *
 *   npx tsx bench/debug.ts          the main set
 *   npx tsx bench/debug.ts dev      the development set (the debugger was changed against it)
 *
 * Counted on its own: a cause whose trial held ("trial-supported") must name the element and a
 * property the mistake changed. A cause without a trial is counted by element and category only.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { capturePage, closeSharedBrowser } from "../src/capture.js";
import { debugDesign } from "../src/checks/debug.js";
import type { FindingCategory } from "../src/types.js";
import { DEV_PAGES, DEV_SCENARIOS } from "./develop.js";
import { ALL_PAGES, renderPage } from "./pages.js";
import { SCENARIOS } from "./scenarios.js";
import { changedProperties, matches, matchesStrict } from "./score.js";

const dev = process.argv[2] === "dev";
const pages = dev ? DEV_PAGES : ALL_PAGES;
const categoryOf = (p: string): FindingCategory =>
  /gap|padding|margin/.test(p) ? "spacing" : /color/.test(p) ? "color" : /font|line-height/.test(p) ? "typography" : /radius/.test(p) ? "border-radius" : "size";
const propertyOf = (p: string): string => (/^(?:max-|min-)?width$|flex-basis|grid-template/.test(p) ? "width" : /gap/.test(p) ? "gap" : /padding/.test(p) ? "padding" : p);

let n = 0;
let right = 0;
let supported = 0;
let supportedRight = 0;
let ms = 0;
for (const s of dev ? DEV_SCENARIOS : SCENARIOS) {
  // A degraded reference image is another question.
  if (s.type !== "mistake" || s.refNoise) continue;
  const page = pages[s.page];
  const size = { width: page.width, height: page.height };
  const dir = await mkdtemp(join(tmpdir(), "di-bench-debug-"));
  try {
    const design = join(dir, "design.html");
    await writeFile(design, renderPage(page));
    await writeFile(join(dir, "page.html"), renderPage(page, s.css ?? "", s.body ? s.body(page.body) : undefined));
    await writeFile(join(dir, "design.png"), (await capturePage({ url: pathToFileURL(design).href, ...size, dom: false, reuseBrowser: true })).screenshot);
    await rm(design);
    const start = Date.now();
    const { primary: p } = await debugDesign({ reference: join(dir, "design.png"), url: join(dir, "page.html"), baseDir: dir, ...size, reuseBrowser: true });
    ms += Date.now() - start;
    n++;
    const property = Object.keys(p?.trial?.css ?? {})[0];
    const counts = p?.kind === "missing-or-extra" ? (p.observation.items < p.observation.referenceItems ? "missing-element" : "unexpected-element") : undefined;
    const ok = !p
      ? false
      : property
        ? matchesStrict({ element: p.target, category: categoryOf(property), property: propertyOf(property) }, s.expect, changedProperties(s.css))
        : counts
          ? s.expect.some((a) => a.category.includes(counts))
          : matches({ element: p.target, category: p.kind === "finding" ? (String(p.observation.category) as FindingCategory) : categoryOf(p.kind) }, s.expect);
    if (ok) right++;
    if (p?.explanation === "trial-supported") {
      supported++;
      if (ok) supportedRight++;
    }
    if (!ok) console.log(`MISS ${s.id}: ${p?.summary ?? "no cause"}`);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}
console.log(`${dev ? "development" : "main"} set: first cause right ${right}/${n}; trial-supported ${supported}, of those right ${supportedRight}; ${Math.round(ms / n)} ms each`);
await closeSharedBrowser();
