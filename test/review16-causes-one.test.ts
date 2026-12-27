// One wrong rule is told once, with its right value, and what only follows from it is told as that:
// a list that lacks an item, a line height, items on another line of the row, borders that add up.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage } from "../src/capture.js";
import { runInspection } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";

const T = { timeout: 180_000, skip: (await browserAvailable()) ? false : "no browser" };
let dir = "";
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-one16-"));
});
after(async () => {
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
});

let n = 0;
const html = (css: string, body: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/1.5 Arial}h3,p{margin:0}ul{margin:20px;padding:0;list-style:none}${css}</style><body>${body}`;
/** The findings that matter (not the low ones) when `page` is compared with a picture of `design`. */
async function told(design: [css: string, body: string], page: [css: string, body: string]): Promise<Finding[]> {
  const id = n++;
  const [right, wrong, reference] = [join(dir, `r${id}.html`), join(dir, `w${id}.html`), join(dir, `r${id}.png`)];
  await writeFile(right, html(...design));
  await writeFile(wrong, html(...page));
  const shot = await capturePage({ url: pathToFileURL(right).href, width: 800, height: 600, dom: false, reuseBrowser: true });
  await writeFile(reference, shot.screenshot);
  const { result } = await runInspection({ reference, url: wrong, outDir: join(dir, `out${id}`), reset: true, reuseBrowser: true });
  return result.findings.filter((f) => f.severity !== "low");
}
const said = (list: Finding[]) => list.map((f) => `[${f.severity}] ${f.category} ${f.property ?? ""} ${f.element ?? ""}: ${f.expected} | ${f.actual}`).join("\n");
const NAMES = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"];
const items = (skip = -1) => NAMES.map((x, i) => (i === skip ? "" : `<li>Entry ${x} ${i}</li>`)).join("");
const cards = [1, 2, 3].map((i) => `<div class="card"><h3>Card number ${i}</h3><p>Short text ${"abc ".repeat(i)}</p></div>`).join("");

test("an item that a list lacks is told as that alone, not as padding of the next item", T, async () => {
  const css = "li{padding:8px;border-bottom:1px solid #ccc;width:300px}.after{margin:20px;background:#eee;padding:10px}";
  const body = (skip?: number) => `<ul>${items(skip)}</ul><div class="after">After the list</div>`;
  const list = await told([css, body()], [css, body(2)]);
  assert.ok(list.some((f) => f.category === "missing-element"), said(list));
  assert.ok(!list.some((f) => /padding|margin/.test(f.property ?? "")), said(list));
});

test("the line height of a list is told for every row, also when nothing stands below the list", T, async () => {
  const css = (line: number) => `li{line-height:${line}px}`;
  for (const after of ["", '<p style="margin:20px">Text after</p>']) {
    const list = await told([css(32), `<ul>${items()}</ul>${after}`], [css(22), `<ul>${items()}</ul>${after}`]);
    assert.match(said(list), /10px taller/, said(list));
    assert.doesNotMatch(said(list), /more space before/, said(list));
  }
});

test("wrong align-items is found when the tallest item is a plain box", T, async () => {
  const css = (align: string) => `.c{display:flex;gap:16px;margin:20px;align-items:${align}}.a{height:120px;width:200px;background:#cde}.b{width:200px;background:#fdd;padding:8px}`;
  const body = '<div class="c"><div class="a"></div><div class="b">Short one</div><div class="b">Short two</div></div>';
  const list = await told([css("center"), body], [css("flex-start"), body]);
  assert.ok(list.some((f) => f.property === "align-items" && /center/.test(f.expected)), said(list));
  assert.ok(!list.some((f) => f.category === "position"), said(list));
});

test("borders of stacked cards that are too thick, or not in the design, are no other fault of the later cards", T, async () => {
  const css = (border: string) => `.w{padding:20px}.card{${border}padding:16px;margin-bottom:16px;width:400px}`;
  const body = `<div class="w">${cards}</div>`;
  const thick = await told([css("border:1px solid #888;"), body], [css("border:4px solid #888;"), body]);
  assert.ok(thick.some((f) => /border/.test(f.property ?? "")), said(thick));
  assert.ok(!thick.some((f) => f.category === "position"), said(thick));
  const extra = await told([css(""), body], [css("border:1px solid #888;"), body]);
  assert.ok(extra.some((f) => /border/.test(f.property ?? "")), said(extra));
  assert.ok(!extra.some((f) => /padding/.test(f.property ?? "")), said(extra));
});

test("the width of wrapping cards is the one that puts every card right", T, async () => {
  const css = (width: number) => `.g{display:flex;flex-wrap:wrap;gap:16px;margin:20px;width:700px}.g div{width:${width}px;height:90px;background:#dde;padding:12px}`;
  const body = '<div class="g"><div>One</div><div>Two</div><div>Three</div><div>Four</div><div>Five</div></div>';
  const list = await told([css(220), body], [css(200), body]);
  assert.ok(list.some((f) => /≈ 220px/.test(f.expected)), said(list));
  assert.doesNotMatch(said(list), /≈ 210px/);
});
