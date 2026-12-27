// A part of the design that is not on the page leaves its space empty, and everything after it moves up.
// Told as "margin-bottom should be 152px" it sends the reader the wrong way: the part has to be added.
// Where only the space differs, the space is what is told.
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

const T = { timeout: 240_000, skip: (await browserAvailable()) ? false : "no browser" };
let dir = "";
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-missing-"));
});
after(async () => {
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
});

const CSS = `*{box-sizing:border-box}body{margin:0;padding:40px;font:16px/24px Arial,sans-serif;color:#1f2937;background:#f8fafc}
.card{width:360px;padding:20px;background:#fff;border:1px solid #cbd5e1;border-radius:12px}h2{margin:0 0 8px;font-size:22px;line-height:28px}p{margin:0 0 12px}
.pic{height:140px;border-radius:8px;background:linear-gradient(120deg,#0ea5e9,#7c3aed)}.next{width:360px;margin-top:24px;padding:20px;background:#e0f2fe;border-radius:12px}
.two{display:flex;gap:24px;align-items:flex-start}.two .card{width:290px}.bar{height:56px;margin:-40px -40px 24px;padding:16px 40px;background:#0f172a;color:#fff}
.row{height:44px;padding:10px;border-bottom:1px solid #cbd5e1}hr{border:0;border-top:1px solid #cbd5e1;margin:12px 0}`;
const NEXT = '<div class="next">Opens on Monday at nine.</div>';
const TEXT = "<h2>River walk</h2><p>Three hours along the old canal, with a stop at the mill.</p>";
const PIC = '<div class="pic"></div>';
const MORE = "<p>Bring water.</p>";
const card = (inner: string, style = "") => `<div class="card" style="${style}">${inner}</div>`;

let n = 0;
async function told(design: string, page: string): Promise<Finding[]> {
  const size = { width: 760, height: 620, reuseBrowser: true };
  const file = async (body: string) => {
    const path = join(dir, `p${n++}.html`);
    await writeFile(path, `<!doctype html><html lang="en"><meta charset="utf-8"><title>t</title><style>${CSS}</style>${body}`);
    return pathToFileURL(path).href;
  };
  const reference = join(dir, `d${n}.png`);
  await writeFile(reference, (await capturePage({ url: await file(design), ...size, dom: false })).screenshot);
  const { result } = await runInspection({ reference, url: await file(page), outDir: join(dir, "out"), reset: true, ...size });
  return result.findings.filter((f) => f.severity !== "low");
}
const said = (list: Finding[]) => list.map((f) => `[${f.severity}] ${f.category} ${f.property ?? ""} ${f.element ?? ""}: ${f.expected} | ${f.actual}`).join("\n");

/** Exactly one thing is told: this is missing. */
async function missing(design: string, page: string, what: RegExp) {
  const list = await told(design, page);
  assert.deepEqual(list.map((f) => f.category), ["missing-element"], said(list));
  assert.match(list[0].expected, what);
}

test("a picture that is missing at the start, in the middle or at the end of a card is told as missing", T, async () => {
  await missing(card(PIC + TEXT) + NEXT, card(TEXT) + NEXT, /318x140px block at \(61, 61\) in the design, above h2/);
  await missing(card(TEXT + PIC + MORE) + NEXT, card(TEXT + MORE) + NEXT, /318x140px block at \(61, 157\) in the design, below p/);
  await missing(card(TEXT + PIC) + NEXT, card(TEXT) + NEXT, /318x140px block at \(61, 157\) in the design, below p/);
});

test("a missing paragraph, section, bar, row or line is told as missing, and once", T, async () => {
  await missing(card(`${TEXT}<p>Bring water and good shoes. Dogs are welcome.</p>`) + NEXT, card(TEXT) + NEXT, /block at \(6\d, 16\d\) in the design, below p/);
  await missing(`${card(TEXT)}<div class="next" style="background:#fef3c7">Rain or shine.<br>Tickets at the gate.</div>${NEXT}`, card(TEXT) + NEXT, /360x88px block at \(40, 202\) in the design, below div\.card/);
  await missing(`<div class="bar">Canal tours</div>${card(TEXT)}${NEXT}`, card(TEXT) + NEXT, /760x56px block at \(0, 0\) in the design, above div\.card/);
  const rows = (names: string[]) => card(names.map((x) => `<div class="row">${x} hours</div>`).join("")) + NEXT;
  await missing(rows(["One", "Two", "Three", "Four"]), rows(["One", "Two", "Four"]), /4 items in the reference/);
  await missing(card(`${TEXT}<hr>${MORE}`) + NEXT, card(TEXT + MORE) + NEXT, /318x1px block/);
});

test("in one of two columns it does not make the space under both of them wrong", T, async () => {
  const two = (left: string, right: string, style = "") => `<div class="two" style="${style}">${card(left)}${card(right)}</div>${NEXT}`;
  await missing(two(TEXT + PIC, TEXT + MORE), two(TEXT, TEXT + MORE), /248x140px block at \(61, 157\)/);
  await missing(two(TEXT + MORE, TEXT + PIC), two(TEXT + MORE, TEXT), /248x140px block at \(375, 157\)/);
  await missing(two(TEXT + PIC, TEXT + MORE, "align-items:stretch"), two(TEXT, TEXT + MORE, "align-items:stretch"), /248x140px block at \(61, 157\)/);
});

test("where only the space is different, the space is told and nothing is said to be missing", T, async () => {
  for (const [design, page, value] of [
    [card(TEXT.replace("<p>", '<p style="margin-bottom:60px">') + MORE), card(TEXT + MORE), /margin bottom ≈ 60px/],
    [card(TEXT, "padding-bottom:70px"), card(TEXT), /padding bottom ≈ 70px/],
    [card(TEXT, "padding-top:70px"), card(TEXT), /padding top ≈ 70px/],
  ] as const) {
    const list = await told(design + NEXT, page + NEXT);
    assert.equal(list.length, 1, said(list));
    assert.match(list[0].expected, value);
  }
  // A picture that is only higher in the design is on the page already.
  const list = await told(card(TEXT + '<div class="pic" style="height:200px"></div>') + NEXT, card(TEXT + PIC) + NEXT);
  assert.ok(list.length > 0 && !list.some((f) => f.category === "missing-element"), said(list));
});
