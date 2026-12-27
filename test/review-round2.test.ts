import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, dedupeByKey, loadImage, vacatedBox } from "../src/compare.js";
import { tallReferenceWarning } from "../src/inspect.js";
import * as lib from "../src/index.js";
import type { Finding } from "../src/types.js";

// Review round 2: findings merged by key, moved elements not also reported at their old place,
// a warning for tall references, and the public exports.

const base = (over: Partial<Finding>): Finding => ({
  key: "k",
  category: "spacing",
  severity: "low",
  confidence: "low",
  basis: "estimated",
  expected: "e",
  actual: "a",
  suggestion: "s",
  ...over,
});

test("findings with the same key merge: regions joined, strongest severity and confidence", () => {
  const out = dedupeByKey([
    base({ key: "position|div.a|", category: "position", severity: "low", confidence: "high", region: { x: 0, y: 0, width: 10, height: 10 }, suggestion: "first" }),
    base({ key: "other||" }),
    base({ key: "position|div.a|", category: "position", severity: "high", confidence: "low", region: { x: 20, y: 30, width: 10, height: 10 }, suggestion: "severe" }),
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].key, "position|div.a|", "the first finding keeps its place");
  assert.equal(out[0].severity, "high");
  assert.equal(out[0].confidence, "high");
  assert.equal(out[0].suggestion, "severe", "the more severe finding's text wins");
  assert.deepEqual(out[0].region, { x: 0, y: 0, width: 30, height: 40 });
});

test("a merged finding keeps a region when only one side has one", () => {
  const out = dedupeByKey([
    base({ key: "x", severity: "high" }),
    base({ key: "x", region: { x: 5, y: 5, width: 2, height: 2 } }),
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].region, { x: 5, y: 5, width: 2, height: 2 });
});

test("dedupe does not change the caller's findings", () => {
  const a = base({ key: "x", region: { x: 0, y: 0, width: 1, height: 1 } });
  const b = base({ key: "x", severity: "high", region: { x: 4, y: 4, width: 1, height: 1 } });
  dedupeByKey([a, b]);
  assert.deepEqual(a.region, { x: 0, y: 0, width: 1, height: 1 });
  assert.deepEqual(b.region, { x: 4, y: 4, width: 1, height: 1 });
});

test("vacatedBox reads the reference position of a position finding", () => {
  const f = base({
    category: "position",
    region: { x: 100, y: 50, width: 40, height: 20 },
    expected: "top-left ≈ (70, 80)",
    actual: "top-left (100, 50)",
  });
  assert.deepEqual(vacatedBox(f), { x: 70, y: 80, width: 40, height: 20 });
  assert.equal(vacatedBox({ ...f, category: "spacing" }), undefined);
  assert.equal(vacatedBox({ ...f, expected: "somewhere" }), undefined);
  assert.equal(vacatedBox({ ...f, region: undefined }), undefined);
  assert.deepEqual(
    vacatedBox({ ...f, expected: "top-left ≈ (-10, 50)" }),
    { x: -10, y: 50, width: 40, height: 20 },
    "negative coordinates parse",
  );
});

test("tall reference without height warns and suggests fullPage", () => {
  const w = tallReferenceWarning({ width: 1440, height: 3200 }, { url: "http://x/" });
  assert.match(w ?? "", /fullPage/);
  assert.match(w ?? "", /height 900/);
  assert.match(tallReferenceWarning({ width: 375, height: 1200 }, { url: "http://x/" }) ?? "", /height 812/, "1.5 x width rule");
  assert.equal(tallReferenceWarning({ width: 1440, height: 900 }, { url: "http://x/" }), undefined, "a normal screen");
  assert.equal(tallReferenceWarning({ width: 1440, height: 3200 }, { url: "http://x/", fullPage: true }), undefined);
  assert.equal(tallReferenceWarning({ width: 1440, height: 3200 }, { url: "http://x/", height: 3200 }), undefined, "height given");
  assert.equal(tallReferenceWarning({ width: 1440, height: 3200 }, {}), undefined, "no capture, no warning");
});

test("the library exports the round-1 additions", () => {
  assert.equal(typeof lib.InputError, "function");
  assert.ok(new lib.InputError("x") instanceof Error);
  assert.deepEqual([...lib.WAIT_UNTIL_VALUES], ["load", "domcontentloaded", "networkidle"]);
  assert.equal(typeof lib.normaliseUrl, "function");
  assert.equal(lib.pageKey("http://a.test/p/?q=1#x"), "http://a.test/p");
  assert.equal(typeof lib.closeSharedBrowser, "function");
  assert.equal(typeof lib.ensureOutDir, "function");
});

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
  dir = join(tmpdir(), `di-round2-${process.pid}`);
  await mkdir(dir, { recursive: true });
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function movedBadge(curLeft: number, searchRadius?: number) {
  const html = async (name: string, left: number) => {
    const file = join(dir, `${name}-${curLeft}-${searchRadius ?? "default"}.html`);
    await writeFile(
      file,
      `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff;font-family:Arial,sans-serif}` +
        `.badge{position:absolute;top:60px;left:${left}px;width:180px;padding:12px;background:#1d4ed8;color:#fff;font-size:16px;border-radius:6px}</style>` +
        `<div class="badge">Moved badge text</div>`,
    );
    return pathToFileURL(file).href;
  };
  const size = { width: 600, height: 300 };
  const ref = await capturePage({ url: await html("ref", 40), ...size, dom: false });
  const cur = await capturePage({ url: await html("cur", curLeft), ...size });
  return compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), {
    elements: cur.elements,
    ...(searchRadius === undefined ? {} : { searchRadius }),
  });
}

// Shipped defaults (what CLI and MCP use): a 140px move sits inside the wide search, with a margin
// below its 160px edge so small sampling changes do not make this flaky.
test("a moved element gets no visual-difference finding for the spot it left (defaults)", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await movedBadge(180);
  const pos = r.findings.filter((f) => f.category === "position");
  assert.ok(pos.length >= 1, JSON.stringify(r.findings));
  const stray = r.findings.filter((f) => f.category === "visual-difference" && f.severity !== "low");
  assert.equal(stray.length, 0, `old spot reported again: ${JSON.stringify(stray)}`);
  const keys = r.findings.map((f) => f.key);
  assert.equal(new Set(keys).size, keys.length, "keys are unique");
});

// Library-only option: runInspection/compareImages accept searchRadius; CLI and MCP do not expose it.
test("a 260px move is matched as a move when the library caller widens searchRadius", async (t) => {
  if (!available) return t.skip("no browser");
  const r = await movedBadge(300, 400);
  const pos = r.findings.filter((f) => f.category === "position");
  assert.ok(pos.length >= 1, JSON.stringify(r.findings));
  const stray = r.findings.filter((f) => f.category === "visual-difference" && f.severity !== "low");
  assert.equal(stray.length, 0, `old spot reported again: ${JSON.stringify(stray)}`);
  const keys = r.findings.map((f) => f.key);
  assert.equal(new Set(keys).size, keys.length, "keys are unique");
});
