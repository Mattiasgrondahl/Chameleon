// A wide border on one side is the box's own paint: a padding that changed and an icon that is missing
// are still told as what they are. And a wider sidebar does not hide a fault of its own beside it.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";

const T = { timeout: 180_000, skip: (await browserAvailable()) ? false : "no browser" };
let dir = "";
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-borders16-"));
});
after(async () => {
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
});

let n = 0;
async function shot(css: string, body: string, dom: boolean, width: number) {
  const file = join(dir, `p${n++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:14px/20px Arial,sans-serif;color:#222}${css}</style>${body}`);
  return capturePage({ url: pathToFileURL(file).href, width, height: 500, dom, reuseBrowser: true });
}
/** What is told when the page is `page` and the design is `design`. */
async function told(css: string, design: string, page: string, width = 700): Promise<Finding[]> {
  const [a, b] = [await shot(css, design, false, width), await shot(css, page, true, width)];
  return (await compareImages(await loadImage(a.screenshot), await loadImage(b.screenshot), { elements: b.elements, masks: [] })).findings;
}
const said = (list: Finding[]) => list.map((f) => `[${f.severity}] ${f.category} ${f.property ?? ""} ${f.element ?? ""}: ${f.expected} | ${f.actual}`).join("\n");

test("the padding of a box with a wide border at the left is told as padding", T, async () => {
  const css = ".q{margin:40px;width:500px;background:#dde8f5;border-left:0 solid #1d4ed8}.q p{margin:0;font-size:16px}";
  const quote = (border: number, padding: number) => `<div class="q" style="border-left-width:${border}px;padding:16px 16px 16px ${padding}px"><p>Deploys are frozen on Friday afternoons.</p><p>Ask the release owner before merging.</p></div>`;
  for (const border of [0, 4, 12]) {
    const list = await told(css, quote(border, 32), quote(border, 16));
    assert.ok(list.some((f) => f.category === "spacing" && /padding/.test(f.property ?? "") && /left ≈ 32px/.test(f.expected)), `${border}px\n${said(list)}`);
    assert.ok(!list.some((f) => f.category === "position"), `${border}px\n${said(list)}`);
  }
});

test("an icon that is missing in a card with a wide border is missing, on whichever side the border is", T, async () => {
  const css = ".card{margin:40px;width:500px;border:1px solid #bbb;padding:16px;background:#fff}.ic{width:40px;height:40px;background:#e11d48;margin-bottom:12px}h3{margin:0 0 8px;font-size:18px}p{margin:0}";
  const card = (border: string, icon: boolean) => `<div class="card" style="${border}">${icon ? '<div class="ic"></div>' : ""}<h3>Release checklist</h3><p>Three steps before shipping the build.</p></div>`;
  for (const border of ["", "border-left:8px solid #1d4ed8", "border-top:8px solid #1d4ed8"]) {
    const list = await told(css, card(border, true), card(border, false));
    assert.ok(list.some((f) => f.category === "missing-element"), `${border}\n${said(list)}`);
    assert.ok(!list.some((f) => /padding/.test(f.property ?? "")), `${border}\n${said(list)}`);
  }
});

test("a button of another width is told beside a sidebar of another width", T, async () => {
  const css = ".wrap{display:flex;height:400px}.side{background:#1f2937;color:#fff;padding:16px;flex:none}.main{flex:1;padding:24px}.tiles{display:flex;gap:16px}.tile{flex:1;background:#dbeafe;border:1px solid #60a5fa;padding:12px;height:90px}.btn{margin-top:24px;display:block;height:44px;background:#111827;color:#fff;border:0;border-radius:6px}";
  const page = (side: number, button: number) => `<div class="wrap"><div class="side" style="width:${side}px">Menu<br>Home<br>Reports</div><div class="main"><div class="tiles"><div class="tile">Revenue</div><div class="tile">Orders</div><div class="tile">Visits</div></div><button class="btn" style="width:${button}px">Export</button></div></div>`;
  const both = await told(css, page(240, 320), page(200, 200), 900);
  assert.ok(both.some((f) => f.element?.startsWith("div.side") && /width/.test(f.property ?? "")), said(both));
  assert.ok(both.some((f) => f.element === "button.btn" && /width ≈ 320px/.test(f.expected)), said(both));
  // The sidebar alone moves and narrows what is beside it: that is one finding.
  const one = await told(css, page(240, 200), page(200, 200), 900);
  assert.ok(!one.some((f) => f.element === "button.btn" && f.severity !== "low"), said(one));
});

test("the width of a box is found behind bars that stand in it, and a border of its own colour is not counted", T, async () => {
  const css = (width: number, border = "") => `.l{max-width:${width}px;margin:30px auto;padding:16px;background:#d6e2c8;${border}}.l i{display:block;height:44px;margin-bottom:10px;background:#59724a}`;
  const body = '<div class="l"><i></i><i></i><i></i></div>';
  for (const border of ["", "border:3px solid #7a5c2e;"]) {
    const [a, b] = [await shot(css(900, border), body, false, 1280), await shot(css(820, border), body, true, 1280)];
    const { findings } = await compareImages(await loadImage(a.screenshot), await loadImage(b.screenshot), { elements: b.elements, masks: [] });
    const width = findings.filter((f) => f.element === "div.l" && f.property === "width");
    assert.ok(width.some((f) => /≈ (89[6-9]|90[0-4])px/.test(f.expected)), said(findings));
  }
});
