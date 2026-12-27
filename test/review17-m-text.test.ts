// Text that the reference draws on the page's place is not the same text when the reference has
// another line of it. On pictures drawn here, without a browser.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage } from "../src/capture.js";
import { loadImage } from "../src/compare.js";
import { compareAndExplain } from "../src/diagnose.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";
import type { Ctx } from "../src/analyze/context.js";
import { textNearby } from "../src/analyze/text.js";
import type { DomElement, Rect } from "../src/types.js";

const ready = await browserAvailable();
after(() => closeSharedBrowser());

const W = 160;
const H = 90;
const BOX = { x: 20, y: 10, width: 120, height: 70 };

function fill(buf: Buffer, r: Rect, grey: number): void {
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) buf.set([grey, grey, grey, 255], (y * W + x) * 4);
}
/** A line of six upright strokes, as letters are seen along a row. */
function line(buf: Buffer, y: number): void {
  for (let i = 0; i < 6; i++) fill(buf, { x: 40 + i * 8, y, width: 2, height: 12 }, 0);
}
function picture(...lines: number[]): Buffer {
  const buf = Buffer.alloc(W * H * 4, 255);
  for (const y of lines) line(buf, y);
  return buf;
}
function found(ref: Buffer, cur: Buffer): { dx: number; dy: number } | null {
  const style = { backgroundColor: "rgba(0, 0, 0, 0)", borderTopLeftRadius: "0px" } as unknown as DomElement["style"];
  const el = { index: 0, parent: -1, depth: 0, selector: "p", tag: "p", box: BOX, isLeaf: true, text: "llllll", style } as DomElement;
  return textNearby({ ref, cur, w: W, h: H, elements: [el], deadline: Date.now() + 60_000 } as unknown as Ctx, el, BOX);
}

test("a second line that only the reference has means the text is not the same", () => {
  assert.equal(found(picture(20, 48), picture(20)), null);
  assert.equal(found(picture(20, 48), picture(48)), null);
  assert.deepEqual(found(picture(20, 48), picture(20, 48)), { dx: 0, dy: 0 });
});

test("a line or a box drawn under the text is not another line of it", () => {
  const [ref, cur] = [picture(20), picture(20)];
  fill(ref, { x: 24, y: 50, width: 100, height: 2 }, 0);
  fill(ref, { x: 24, y: 58, width: 100, height: 16 }, 128);
  assert.deepEqual(found(ref, cur), { dx: 0, dy: 0 });
});

test("a box with square corners is not told to change the corners that are round", { skip: !ready && "no browser" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-corners17-"));
  const shot = async (name: string, radius: number, dom: boolean) => {
    const file = join(dir, `${name}.html`);
    await writeFile(file, `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff;font:14px/20px Arial}.card{margin:30px;width:240px;height:120px;padding:16px;background:#c7d2fe;border-radius:${radius}px}</style><div class="card">Monthly report</div>`);
    return capturePage({ url: pathToFileURL(file).href, width: 600, height: 220, dom, layout: dom, reuseBrowser: true });
  };
  try {
    const ref = await shot("design", 16, false);
    for (const [radius, words] of [[0, /to about 16px\.$/], [4, /to about 16px, on the corners that are round now\.$/]] as const) {
      const cur = await shot(`page${radius}`, radius, true);
      const r = await compareAndExplain(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements, pageColors: cur.pageColors });
      assert.match(r.findings.find((f) => f.property === "border-radius")?.suggestion ?? "", words);
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
