// What the DOM snapshot lists: only elements a person can see, and all of a form's content.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";

let available = false;
let dir = "";
let counter = 0;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-fix-snapshot-"));
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
  }
});
after(async () => {
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function snapshot(html: string, fullPage = false) {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff;font:16px Arial}p{margin:0}</style>${html}`);
  return (await capturePage({ url: pathToFileURL(file).href, width: 600, height: 400, fullPage, reuseBrowser: true })).elements;
}

test("elements hidden by a parent are not in the snapshot", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const elements = await snapshot(
    `<h3 class="shown-q">Question</h3><div style="max-height:0;overflow:hidden"><p class="gone-answer">Closed answer</p></div>
     <nav style="opacity:0;position:absolute;top:0;left:0"><a class="gone-menu">Menu item</a></nav>
     <details><summary class="shown-sum">More</summary><p class="gone-details">Closed content</p></details>
     <div style="overflow:hidden;height:0;position:relative"><p class="gone-abs" style="position:absolute;top:10px">clipped</p></div>
     <div style="width:300px;overflow:hidden;display:flex"><p class="shown-slide" style="flex:0 0 300px">one</p><p class="gone-slide" style="flex:0 0 300px">two</p></div>`,
  );
  const classes = elements.map((e) => e.selector).join("\n");
  assert.doesNotMatch(classes, /gone-/);
  for (const c of ["shown-q", "shown-sum", "shown-slide"]) assert.match(classes, new RegExp(c));
});

test("elements that escape a hidden or clipping parent stay in the snapshot", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const elements = await snapshot(
    `<div style="overflow:hidden;height:0"><p class="abs" style="position:absolute;top:10px;left:10px">abs</p><p class="fix" style="position:fixed;top:40px;left:10px">fixed</p></div>
     <div style="display:contents;opacity:0"><p class="contents" style="margin-top:80px">contents</p></div>
     <div style="visibility:hidden"><p class="vis" style="visibility:visible">visible child</p></div>
     <div style="height:0"><p class="overflow">drawn outside its parent</p></div>
     <my-x><p class="slotted">slotted</p></my-x><script>customElements.define('my-x',class extends HTMLElement{constructor(){super();this.attachShadow({mode:'open'}).innerHTML='<section><slot></slot></section>'}})</script>
     <div style="height:3000px"></div><div style="content-visibility:auto;contain-intrinsic-size:100px"><p class="far">far down</p></div>`,
    true,
  );
  const classes = elements.map((e) => e.selector).join("\n");
  for (const c of ["abs", "fix", "contents", "vis", "overflow", "slotted", "far"]) assert.match(classes, new RegExp(`\\.${c}\\b`), c);
});

test("a form with a field named children or id keeps its content and its selector", { timeout: 120_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const list = async (field: string) =>
    (await snapshot(`<form id="booking"><label>Adults</label><input name="adults">${field}<button class="buy">Book</button></form>`)).map((e) => e.selector);
  assert.equal((await list('<input name="kids">')).length, 5);
  for (const field of ['<input name="children">', '<input id="children">', '<select name="children"></select>', '<input name="id">']) {
    const got = await list(field);
    assert.equal(got.length, 5, `${field}: ${got}`);
    assert.equal(got[0], "#booking", field);
    assert.ok(got.includes("button.buy"), `${field}: ${got}`);
  }
});
