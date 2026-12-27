// Small original pages for the three Inspect failures of 2026-12-23 (card edge, wording, row gap).
// Each case is one page plus CSS or wording for the design. The engine gets the two pictures and the
// page, as from a user; what is expected is written down in the tests, from the CSS alone.
import { runInspection } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { withFixture } from "./checks-fixtures.js";

export interface InspectCase {
  html: string;
  css: string;
  /** Extra CSS of the page that is inspected, and of the design. */
  now?: string;
  design?: string;
  /** The design's body when its wording differs. */
  designHtml?: string;
  width?: number;
  height?: number;
}

const doc = (css: string, html: string) =>
  `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:16px/24px Arial}${css}</style>${html}`;

/** Ordinary Inspect on one case. Returns every finding, the low ones too. */
export async function inspectCase(c: InspectCase): Promise<Finding[]> {
  const size = { width: c.width ?? 760, height: c.height ?? 360 };
  return withFixture(doc(c.css + (c.now ?? ""), c.html), doc(c.css + (c.design ?? ""), c.designHtml ?? c.html), size, async (f) => {
    const { result } = await runInspection({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true });
    return result.findings;
  });
}

export const strong = (list: Finding[]): Finding[] => list.filter((f) => f.severity !== "low");
export const show = (list: Finding[]): string =>
  list.map((f) => `${f.severity} ${f.category}/${f.property ?? "-"} ${f.element ?? "-"} | ${f.expected} | ${f.actual}`).join("\n");

/** Two cards with a heading, a sentence and a label close to the lower edge. */
export const CARDS: InspectCase = {
  html:
    `<main><section class="note a"><h3>Harbour log</h3><p>Tide tables for the week</p><small>Edited today</small></section>` +
    `<section class="note b"><h3>Crew list</h3><p>Seven names, two on leave</p><small>Edited Monday</small></section></main>`,
  css:
    "body{background:#eef1f4}main{display:flex;gap:48px;padding:48px}" +
    ".note{position:relative;width:300px;height:130px;background:#fff;border:2px solid #c9d2dc;padding:20px;color:#1d2733}" +
    "h3{margin:0 0 8px;font-size:20px}p{margin:0}small{position:absolute;left:20px;bottom:3px;font-size:12px;line-height:14px}",
};

/** A row of four tiles under a heading. */
export const TILES: InspectCase = {
  html: `<header><h2>Shelf</h2></header><div class="shelf"><i>A1</i><i>B2</i><i>C3</i><i>D4</i></div><footer>Four of nine shown</footer>`,
  css:
    "body{background:#f7f5ef;color:#222}header{height:40px;padding:0 20px}h2{margin:0;font-size:22px}" +
    ".shelf{display:flex;gap:24px;margin:20px 20px 0}i{flex:0 0 80px;height:70px;background:#2f5d50;color:#fff;font-style:normal;padding:22px 26px}" +
    "footer{position:absolute;left:20px;top:300px}",
};

/** One sentence that differs, over one that does not. */
export function words(now: string, then: string, css = "", o: Partial<InspectCase> = {}): InspectCase {
  const html = (w: string) => `<p class="lead">${w}</p><p class="rest">Nothing changes in this line.</p>`;
  return { html: html(now), designHtml: html(then), css: `body{background:#fff;color:#222}p{margin:24px 24px 0}.lead{${css}}`, width: 520, height: 160, ...o };
}
