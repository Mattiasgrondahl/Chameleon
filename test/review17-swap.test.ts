// Two neighbours in the wrong order are told as one swap, and nothing else is told as one.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";

let available = false;
let dir = "";
before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = await mkdtemp(join(tmpdir(), "di-review17-swap-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function told(css: string, design: string, page: string) {
  const shot = async (name: string, body: string) => {
    const file = join(dir, name);
    await writeFile(file, `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff;font-family:Arial,sans-serif}${css}</style>${body}`);
    return capturePage({ url: pathToFileURL(file).href, width: 700, height: 360 });
  };
  const ref = await shot("design.html", design);
  const cur = await shot("page.html", page);
  const r = await compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
  return r.findings.filter((f) => f.severity !== "low");
}

for (const [name, css] of [["beside", ".box{display:flex;gap:16px}"], ["above", ".box{display:flex;flex-direction:column;align-items:flex-start;gap:16px}"]] as const) {
  test(`two parts ${name} each other in the wrong order are one swap`, async (t) => {
    if (!available) return t.skip("no browser");
    const all = `.box{padding:40px}.a,.b{padding:12px 20px;color:#fff;font-size:18px;border-radius:6px}.a{background:#1d4ed8}.b{background:#b45309}${css}`;
    const [a, b] = ['<div class="a">Save the draft</div>', '<div class="b">Throw it away now</div>'];
    const f = await told(all, `<div class="box">${b}${a}</div>`, `<div class="box">${a}${b}</div>`);
    assert.equal(f.length, 1, JSON.stringify(f));
    assert.match(f[0].suggestion, /^Swap /);
  });
}
