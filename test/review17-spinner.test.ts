// A spinner turns without end, so the design and the capture show it at different angles. That is no
// mistake of the page. A spinner of another size or in another colour still is one.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage } from "../src/capture.js";
import { compareImages, loadImage, turning } from "../src/compare.js";
import type { DomElement, Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";

const T = { timeout: 180_000, skip: (await browserAvailable()) ? false : "no browser" };
let dir = "";
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-spinner-"));
});
after(async () => {
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
});

let n = 0;
const CSS = `*{box-sizing:border-box}body{margin:0;padding:30px;font:16px/24px Arial,sans-serif;background:#fff;color:#1f2937}
.card{width:320px;padding:20px;background:#e0f2fe;border-radius:10px}
.spin{width:48px;height:48px;margin-top:24px;border:6px solid #dddddd;border-top-color:#2563eb;border-radius:50%}
.turn{animation:s 1s linear infinite}.shake{animation:w .4s infinite}.pulse{animation:p 1s infinite}.once{animation:s 1s linear}
@keyframes s{to{transform:rotate(1turn)}}@keyframes w{50%{transform:rotate(-6deg)}}@keyframes p{50%{opacity:.4;transform:scale(1.1)}}`;
async function shot(spinner: string, dom: boolean) {
  const file = join(dir, `p${n++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${CSS}</style><div class="card">Uploading 3 of 8 files</div>${spinner}`);
  return capturePage({ url: pathToFileURL(file).href, width: 500, height: 300, dom, reuseBrowser: true });
}
async function told(design: string, page: string): Promise<{ all: Finding[]; big: Finding[]; elements: DomElement[] }> {
  const [a, b] = [await shot(design, false), await shot(page, true)];
  const all = (await compareImages(await loadImage(a.screenshot), await loadImage(b.screenshot), { elements: b.elements, masks: [] })).findings;
  return { all, big: all.filter((f) => f.severity !== "low"), elements: b.elements };
}
const said = (list: Finding[]) => list.map((f) => `[${f.severity}] ${f.category} ${f.property ?? ""} ${f.element ?? ""}: ${f.expected} | ${f.actual} | ${f.suggestion}`).join("\n");

test("a spinner at another angle is a small thing and is told as what it is", T, async () => {
  const { all, big, elements } = await told('<div class="spin" style="transform:rotate(130deg)"></div>', '<div class="spin turn"></div>');
  assert.deepEqual(elements.map((e) => !!e.turns), elements.map((e) => /\.turn/.test(e.selector)));
  assert.equal(big.length, 0, said(big));
  assert.ok(all.some((f) => /turns without end/.test(f.suggestion)), said(all));
});

test("a spinner of another size or colour, and a part that stands still, keep the weight of the finding", T, async () => {
  const spin = '<div class="spin turn"></div>';
  for (const [design, page] of [
    ['<div class="spin"></div>', '<div class="spin turn" style="width:80px;height:80px"></div>'],
    ['<div class="spin" style="transform:rotate(130deg);border-top-color:#dc2626"></div>', spin],
    ['<div class="spin" style="transform:rotate(130deg);border-width:12px"></div>', spin],
    ['<div class="spin" style="transform:rotate(130deg)"></div>', '<div class="spin"></div>'],
  ]) {
    const { all, big } = await told(design, page);
    assert.ok(big.length > 0, `${design}\n${said(all)}`);
  }
});

test("only what turns half round or more again and again counts as turning", T, async () => {
  for (const kind of ["shake", "pulse", "once", ""]) {
    const { elements } = await shot(`<div class="spin ${kind}"></div>`, true);
    assert.equal(elements.some((e) => e.turns), false, kind);
  }
});

test("what lies in a turning part turns with it, and other findings keep their weight", () => {
  const element = (index: number, parent: number, selector: string, turns?: true) => ({ index, parent, selector, box: { x: 10 * index, y: 0, width: 40, height: 40 }, ...(turns ? { turns } : {}) }) as unknown as DomElement;
  const elements = [element(0, -1, "main"), element(1, 0, "svg", true), element(2, 1, "svg > circle"), element(3, 0, "p")];
  const finding = (category: Finding["category"], over: Partial<Finding>) => ({ key: "k", category, severity: "medium", confidence: "medium", basis: "measured", expected: "a", actual: "b", suggestion: "c", ...over }) as Finding;
  const findings = [
    finding("visual-difference", { element: "svg > circle" }), finding("content", { element: "svg" }), finding("visual-difference", { region: { x: 12, y: 2, width: 30, height: 30 } }),
    finding("color", { element: "svg" }), finding("content", { element: "p" }), finding("visual-difference", { region: { x: 12, y: 2, width: 90, height: 30 } }),
  ];
  const plain = Buffer.alloc(120 * 60 * 4, 200);
  assert.deepEqual(turning(findings, elements, plain, plain, 120, 60).map((f) => f.severity), ["low", "low", "low", "medium", "medium", "medium"]);
  // Something else in the ring: not only turned.
  assert.deepEqual(turning(findings, elements, plain, Buffer.alloc(120 * 60 * 4, 90), 120, 60), findings);
});
