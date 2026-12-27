// What a page that is plainly wrong must never be told: that nothing big is left. And a row that runs from
// right to left is read as the same row in a mirror.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage } from "../src/capture.js";
import { loadImage } from "../src/compare.js";
import { compareAndExplain, grounded } from "../src/diagnose.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";

// Asked before any suite is declared: a wait between two suites would leave the hooks below unrun.
const ready = await browserAvailable();
let dir = "";
let n = 0;
before(async () => { dir = await mkdtemp(join(tmpdir(), "di-review15-")); });
after(async () => {
  await closeSharedBrowser();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const finding = (element: string, category: Finding["category"], severity: Finding["severity"], blames?: [Finding["category"], string]): Finding => ({
  key: `${category}|${element}|`, category, element, severity, confidence: "low", basis: "measured", expected: "a", actual: "b",
  suggestion: blames ? `Probably a side effect of the ${blames[0]} finding on ${blames[1]}. Fix that first, then re-inspect. If it remains: Set it on ${element}.` : `Set it on ${element}.`,
});
const weights = (list: readonly Finding[]) => grounded([...list]).map((f) => `${f.element} ${f.severity}`);

describe("side effects without a cause", () => {
  test("findings that only blame each other get their weight back, and what hangs off them stays low", () => {
    const ring = [finding("a", "size", "low", ["size", "b"]), finding("b", "size", "low", ["size", "a"]), finding("c", "size", "low", ["size", "a"]), finding("p", "position", "low", ["content", "a"])];
    assert.deepEqual(weights(ring), ["a medium", "b medium", "c low", "p low"]);
    assert.equal(grounded(ring)[0].suggestion, "Set it on a.");
    const long = [finding("a", "size", "low", ["size", "b"]), finding("b", "size", "low", ["size", "c"]), finding("c", "size", "low", ["size", "a"])];
    assert.deepEqual(weights(long), ["a medium", "b medium", "c medium"]);
  });

  test("a chain that ends in a real cause is left as it is, however small that cause", () => {
    for (const severity of ["high", "low"] as const) {
      const chain = [finding("a", "position", "low", ["position", "b"]), finding("b", "position", "low", ["spacing", "c"]), finding("c", "spacing", severity)];
      assert.deepEqual(grounded(chain), chain);
    }
    assert.deepEqual(grounded([]), []);
  });

  test("a cause that is not listed is believed only while something big is told", () => {
    const gone = finding("p", "position", "low", ["content", "x"]);
    assert.deepEqual(weights([gone, finding("h1", "color", "high")]), ["p low", "h1 high"]);
    assert.deepEqual(weights([gone]), ["p medium"]);
  });
});

const BASE = "*{box-sizing:border-box;margin:0;padding:0}body{font:16px/1.5 Arial,sans-serif;color:#1f2937;background:#fff}";
/** What is said about a page with `changed` added to its styles, the design being the page without it. */
async function compare(width: number, height: number, css: string, body: string, changed: string): Promise<Finding[]> {
  const shot = async (styles: string, dom: boolean) => {
    const file = join(dir, `p${n++}.html`);
    await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${styles}</style>${body}`);
    return capturePage({ url: pathToFileURL(file).href, width, height, dom, layout: dom, reuseBrowser: true });
  };
  const [ref, cur] = [await shot(css, false), await shot(css + changed, true)];
  return (await compareAndExplain(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements, pageColors: cur.pageColors })).findings;
}
const show = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.element} [${f.property ?? ""}] ${f.expected} | ${f.actual}`).join("\n");
const big = (l: Finding[]) => l.filter((f) => f.severity !== "low");

const PICTURE = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><rect width='40' height='40' fill='%2338bdf8'/><circle cx='20' cy='20' r='12' fill='%230369a1'/></svg>`;
const card = (t: string) => `<div class="card"><img class="ph" alt="" src="${PICTURE}"><div class="tx"><h3>${t}</h3><p>Cold but worth it.</p></div></div>`;
const LIST = "body{padding:32px;direction:rtl}.it{display:flex;gap:16px;align-items:center;padding:14px;border-bottom:1px solid #eee}.ic{width:40px;height:40px;border-radius:8px;background:#38bdf8}";
const ITEMS = ["الملف الشخصي", "الإشعارات", "الخصوصية والأمان"].map((t) => `<div class="it"><div class="ic"></div><div>${t}</div></div>`).join("");

describe("a page that is plainly wrong", { skip: !ready && "no browser" }, () => {
  test("pictures that are too short are not ones that only moved, whatever fills the room below them", async () => {
    const css = "body{padding:16px}.card{border:1px solid #ddd;border-radius:12px;overflow:hidden;margin-bottom:16px}.tx{padding:16px}.ph{display:block;width:100%;height:160px;object-fit:cover}";
    const found = await compare(420, 640, css, card("Morning swim") + card("Trail run"), ".ph{height:130px}.tx{padding-top:46px}");
    assert.ok(big(found).some((f) => /img\.ph/.test(f.element ?? "")), show(found));
  });

  test("boxes of one wrong height are not each a side effect of another", async () => {
    const css = "body{padding:40px}.row{display:flex;gap:16px}.sq{width:120px;height:80px;background:#059669;border-radius:8px}";
    const found = await compare(700, 400, css, '<h2>Tiles</h2><div class="row"><div class="sq"></div><div class="sq"></div><div class="sq"></div></div><p>Caption below the tiles.</p>', ".sq{height:110px}");
    assert.ok(big(found).some((f) => f.property === "height" && /sq/.test(f.element ?? "")), show(found));
  });

  test("right to left, a wrong gap is told as the gap", async () => {
    const found = await compare(700, 400, LIST, ITEMS, ".it{gap:32px}");
    assert.deepEqual(big(found).map((f) => f.property), ["gap", "gap", "gap"], show(found));
    const then = Number(/≈ (\d+)px/.exec(big(found)[0].expected)?.[1]);
    assert.ok(Math.abs(then - 16) <= 1, show(found));
    assert.deepEqual(await compare(700, 400, LIST, ITEMS, ""), []);
  });

  test("right to left, more padding on one side than on the other does not lose the gap", async () => {
    const css = LIST.replace("padding:14px;", "padding:14px 70px 14px 6px;");
    const found = await compare(700, 400, css, ITEMS, ".it{gap:32px}");
    assert.deepEqual(big(found).map((f) => f.property), ["gap", "gap", "gap"], show(found));
    assert.deepEqual(await compare(700, 400, css, ITEMS, ""), []);
  });

  test("right to left, the side a row is packed to is named as the style sheet names it", async () => {
    const css = "body{padding:32px;direction:rtl}.row{display:flex;gap:12px}.b{padding:8px 16px;background:#111827;color:#fff}";
    const found = await compare(700, 300, css, '<div class="row"><div class="b">שמור</div><div class="b">ביטול</div><div class="b">מחיקה מלאה</div></div>', ".row{justify-content:flex-end}");
    assert.equal(big(found)[0]?.expected, "justify-content ≈ flex-start", show(found));
  });
});
