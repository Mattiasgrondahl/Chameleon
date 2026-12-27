// Original pages for the checks in src/checks. Each is one page and one deliberate change; the design
// image is a separate render of the changed page. What is expected is worked out from the CSS here,
// never read from the engine, and nothing of it (no value, no hint, no file name) reaches the engine.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";

export const INVENTORY = await readFile(fileURLToPath(new URL("../examples/inventory/index.html", import.meta.url)), "utf8");

export interface Fixture {
  css: string;
  html: string;
  /** Added to the page that is inspected. */
  now?: string;
  /** Added to the design. */
  design?: string;
  width: number;
  height?: number;
  target: string;
  kind: string;
  /** Values the first cause has to report. */
  observation: Record<string, number>;
}

const box = (n: number, tag = "i") => Array.from({ length: n }, () => `<${tag}></${tag}>`).join("");
const reset = "*{box-sizing:border-box}body{margin:0;background:#f4f1ea}";

export const LAYOUTS: Record<string, Fixture> = {
  dashboardCap: {
    css: `${reset}main{max-width:1200px;margin:0 auto;padding:20px;background:#29343f}i{display:block;height:60px;margin-bottom:12px;background:#d9b779}`,
    html: `<main>${box(3)}</main>`, now: "main{max-width:960px}", width: 1440,
    target: "main", kind: "width", observation: { widthCssPx: 960, referenceWidthCssPx: 1200 },
  },
  productGap: {
    css: `${reset}main{width:1008px;display:grid;grid-template-columns:repeat(4,1fr);column-gap:16px}i{height:120px;background:#3c7a6b}`,
    html: `<main>${box(4)}</main>`, now: "main{column-gap:32px}", width: 1100,
    target: "main", kind: "gap", observation: { columnGapCssPx: 32, referenceColumnGapCssPx: 16 },
  },
  chipWrap: {
    css: `${reset}main{width:240px;display:flex;flex-wrap:wrap;column-gap:8px;row-gap:6px}i{flex:0 0 70px;height:28px;background:#a34d5c}`,
    html: `<main>${box(3)}</main>`, now: "main{column-gap:24px}", width: 600,
    target: "main", kind: "gap", observation: { columnGapCssPx: 24, referenceColumnGapCssPx: 8, rows: 2, referenceRows: 1 },
  },
  mailShell: {
    css: `${reset}main{width:1000px;display:grid;grid-template-columns:240px 1fr;height:300px}i{background:#33506b}b{background:#e8d9b5}`,
    html: "<main><i></i><b></b></main>", now: "main{grid-template-columns:300px 1fr}", width: 1100,
    target: "main", kind: "tracks", observation: { trackCssPx: 300, referenceTrackCssPx: 240 },
  },
  settingsPadding: {
    css: `${reset}main{width:480px;padding:24px;background:#4c4a78}i{display:block;height:50px;background:#efc7a2}`,
    html: `<main>${box(1)}</main>`, now: "main{padding-inline:40px}", width: 700,
    target: "main", kind: "padding", observation: { leftCssPx: 40, referenceLeftCssPx: 24, rightCssPx: 40, referenceRightCssPx: 24 },
  },
  toolbarSpread: {
    css: `${reset}main{width:360px;display:flex;justify-content:space-evenly}i{width:60px;height:40px;background:#7c3f8c}`,
    html: `<main>${box(3)}</main>`, now: "main{justify-content:space-between}", width: 600,
    target: "main", kind: "distribution", observation: { gapCssPx: 90, referenceGapCssPx: 45, startCssPx: 0, referenceStartCssPx: 45 },
  },
  pricingGap: {
    css: `${reset}main{width:912px;display:grid;grid-template-columns:repeat(3,1fr);gap:24px}i{height:200px;background:#2f6f9f}`,
    html: `<main>${box(3)}</main>`, now: "main{gap:48px}", width: 1000,
    target: "main", kind: "gap", observation: { columnGapCssPx: 48, referenceColumnGapCssPx: 24 },
  },
  chatColumn: {
    css: `${reset}section{width:800px}main{width:100%;height:220px;background:#5b7f3a}`,
    html: "<section><main></main></section>", now: "main{width:75%}", width: 1000,
    target: "main", kind: "width", observation: { widthCssPx: 600, referenceWidthCssPx: 800 },
  },
  inventoryTracks: {
    css: `${reset}main{width:640px;display:grid;grid-template-columns:repeat(6,1fr);gap:8px}i{height:70px;background:#c26b2f}`,
    html: `<main>${box(12)}</main>`, now: "main{grid-template-columns:repeat(5,1fr)}", width: 800,
    target: "main", kind: "tracks", observation: { columns: 5, referenceColumns: 6, rows: 3, referenceRows: 2 },
  },
  boardLanes: {
    css: `${reset}main{display:flex;column-gap:12px}i{flex:0 0 180px;height:260px;background:#466b8f}`,
    html: `<main>${box(4)}</main>`, now: "main{column-gap:32px}", width: 1000,
    target: "main", kind: "gap", observation: { columnGapCssPx: 32, referenceColumnGapCssPx: 12 },
  },
};

interface Size {
  width: number;
  height: number;
  deviceScaleFactor?: number;
}

export interface Folder {
  dir: string;
  url: string;
  reference: string;
  /** Write a page and return its address. */
  write(name: string, html: string): Promise<string>;
  /** Draw a page into an image file and return the file. */
  shot(html: string, name: string, size?: Size): Promise<string>;
}

/** A folder with a page and its design image, removed afterwards. */
export async function withFixture<T>(page: string, design: string, size: Size, run: (f: Folder) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "di-checks-"));
  const write = async (name: string, html: string) => {
    await writeFile(join(dir, name), html);
    return pathToFileURL(join(dir, name)).href;
  };
  const shot = async (html: string, name: string, s: Size = size) => {
    // The design's page is written, drawn and removed: only pixels are left for the engine.
    const href = await write("render.html", html);
    const { screenshot } = await capturePage({ url: href, ...s, dom: false, reuseBrowser: true });
    await rm(join(dir, "render.html"));
    await writeFile(join(dir, name), screenshot);
    return join(dir, name);
  };
  try {
    return await run({ dir, url: await write("index.html", page), reference: await shot(design, "design.png"), write, shot });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}

export const htmlOf = (f: Fixture, extra = ""): string => `<!doctype html><meta charset="utf-8"><style>${f.css}${extra}</style>${f.html}`;
export const withCss = (html: string, css: string): string => html.replace("</style>", `${css}</style>`);

/** An image of plain rectangles, painted in order. */
export async function rects(width: number, height: number, background: string, list: { x: number; y: number; w: number; h: number; fill: string }[]): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${background}"/>${list
    .map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${r.fill}" shape-rendering="crispEdges"/>`)
    .join("")}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export async function browserAvailable(): Promise<boolean> {
  try {
    await (await launchBrowser()).close();
    return true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return false;
  }
}

export { closeSharedBrowser };
