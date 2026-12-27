/** Local diagnosis fixtures. Run with node --import tsx bench/dev.ts. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { capturePage, closeSharedBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";

const base = "*{box-sizing:border-box}body{margin:0;background:#fff;color:#203146;font:16px/22px Arial}h2,p{margin:0}";
const panel = (name: string, value: string) =>
  `<section><h2>${name}</h2><p>${value}</p><p>Next delivery</p></section>`;
const rack = "<main>" + panel("Cedar", "27 crates") + panel("Ash", "17 pallets") + panel("Oak", "13 bundles") + "</main>";
const columns = "main{display:flex;gap:17px;padding:24px}section{width:242px;background:#dee7ef;padding:14px}section p{background:white;margin-top:10px;padding:9px}";
const memo = "The river path follows the old railway for several miles. Bring waterproof shoes and pack a bottle of water before leaving the station.";
const copy = `<main><article>${memo}</article><footer>Updated this week</footer></main>`;
const prose = "main{width:390px;margin:32px}article{padding:18px;background:#e2eef5;line-height:26px}footer{margin-top:12px}";
const order = (note: boolean, last = false) => {
  const hint = note ? "<small>Collect at the north entrance</small>" : "";
  return `<main><h2>Workshop</h2><div>Repair and restore</div>${last ? "" : hint}<strong>Schedule</strong><p>Monday at noon</p>${last ? hint : ""}</main>`;
};
const schedule = "main{width:380px;margin:36px;background:#e6eef7;padding:22px;display:grid;gap:11px}small{display:block;color:#375578}";
const reader = "main{margin:30px auto;width:560px}header,footer{display:flex;justify-content:space-between}article{margin:20px 0}";
const journal = `<main><header><b>Field notes</b><span>Archive</span></header><article>${memo}</article><footer><span>Previous</span><strong>Continue</strong></footer></main>`;
const split = "main{display:flex;height:360px}aside{width:228px;background:#26344c;color:white;padding:17px}section{flex:1;padding:20px}section p{display:flex;justify-content:space-between;margin:18px 0}";
const library = "<main><aside>Reading lists</aside><section><h2>My shelves</h2><p><span>Maps</span><b>25 titles</b></p><p><span>Memoirs</span><b>14 titles</b></p></section></main>";

interface Fixture { css: string; html: string; change?: string; current?: string }
export const fixtures = {
  tracks: { css: columns, html: rack, change: "section{width:216px}" },
  gutter: { css: columns, html: rack, change: "main{gap:31px}" },
  inset: { css: columns, html: rack, change: "section{padding:23px}" },
  centered: { css: reader, html: journal, change: "main{width:492px}" },
  painted: { css: reader + "main{padding:18px;background:#d7e4f2}", html: journal, change: "main{width:492px}" },
  fixedLeft: { css: reader + "main{margin-left:42px}", html: journal, change: "main{width:492px}" },
  nested: { css: reader + "header,footer{padding:16px;background:#dae5f4}", html: journal, change: "main{width:492px}" },
  insetParent: { css: reader + "main{padding:18px;background:#d7e4f2}", html: journal, change: "main{padding:28px}" },
  rowGap: { css: schedule, html: order(false), change: "main{gap:20px}" },
  rail: { css: split, html: library, change: "aside{width:196px}" },
  tighter: { css: prose, html: copy, change: "article{line-height:20px}" },
  looser: { css: prose, html: copy, change: "article{line-height:32px}" },
  plain: { css: prose + "article{padding:0;background:none}", html: copy, change: "article{line-height:21px}" },
  independent: { css: prose, html: copy, change: "article{line-height:20px}footer{transform:translateX(19px)}" },
  shorter: { css: columns, html: rack, change: "section{width:261px}" },
  shortCopy: { css: prose, html: copy, current: copy.replace(memo, "Walk to the next station.") },
  colorOnly: { css: prose, html: copy, change: "article{color:#c52932}" },
  removed: { css: schedule, html: order(true), current: order(false) },
  added: { css: schedule, html: order(false), current: order(true) },
  endMissing: { css: schedule, html: order(true, true), current: order(false) },
  endExtra: { css: schedule, html: order(false), current: order(true, true) },
  bareExtra: { css: schedule + "main{background:none}", html: order(false), current: order(true, true) },
  bareMissing: { css: schedule + "main{background:none}", html: order(true, true), current: order(false) },
  firstRemoved: { css: schedule, html: order(false).replace("<main>", "<main><span>Notice</span>"), current: order(false) },
  firstAdded: { css: schedule, html: order(false), current: order(false).replace("<main>", "<main><span>Notice</span>") },
  movement: { css: reader, html: journal, change: "main{transform:translateX(12px)}" },
  rewrap: { css: prose, html: copy, change: "main{width:318px}" },
  unrelated: { css: columns, html: rack, change: "section{width:220px}h2{color:#bb1234}" },
} satisfies Record<string, Fixture>;

export async function inspectFixture(f: Fixture) {
  const dir = await mkdtemp(join(tmpdir(), "di-development-"));
  try {
    async function render(name: string, css: string, html: string, dom: boolean) {
      const file = join(dir, name + ".html");
      await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${base}${css}</style>${html}`);
      return capturePage({ url: pathToFileURL(file).href, width: 940, height: 480, dom, reuseBrowser: true });
    }
    const ref = await render("design", f.css, f.html, false);
    const cur = await render("current", f.css + (f.change ?? ""), f.current ?? f.html, true);
    return compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    for (const [name, fixture] of Object.entries(fixtures)) {
      if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) continue;
      const { findings } = await inspectFixture(fixture);
      console.log(name, findings.filter(f => f.severity !== "low").map(f =>
        `${f.category} ${f.element} ${f.expected} / ${f.actual}`).join("\n  "));
    }
  } finally {
    await closeSharedBrowser();
  }
}
