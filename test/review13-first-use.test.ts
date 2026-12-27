// What a newcomer meets first: the loop's verdict after a correct fix, the debugger on ordinary
// buttons and pale cards, a rule for several elements, and a part looked at by itself.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CheckContext } from "../src/checks/page.js";
import { debugDesign } from "../src/checks/debug.js";
import { stressSchema, stressTest } from "../src/checks/stress.js";
import { measureRegion } from "../src/checks/style.js";
import { evaluate, type IterationRecord } from "../src/history.js";
import { loadImage } from "../src/compare.js";
import { browserAvailable, closeSharedBrowser, withFixture, type Folder } from "./checks-fixtures.js";

const ready = await browserAvailable();
const opts = { concurrency: 3, skip: ready ? false : "no browser" };
after(closeSharedBrowser);
const ctx = (f: Folder): CheckContext => ({ baseDir: f.dir, outDir: join(f.dir, "out"), readPath: (p) => resolve(f.dir, p), pageUrl: (u) => u, reuseBrowser: true });
const size = { width: 720, height: 420 };
const page = (css: string, html: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;color:#222;font:16px/24px Arial}${css}</style>${html}`;

describe("the loop after a correct fix", () => {
  const round = (iteration: number, matchRatio: number, high: number, medium: number, low: number, keys: string[], severeKeys: string[]): IterationRecord =>
    ({ iteration, at: "", matchRatio, counts: { high, medium, low }, score: 9 * high + 3 * medium + low, keys, severeKeys, severeMoves: 0, offsets: [], severeOffsets: [], scoring: 3 });
  const before = round(1, 0.951, 0, 1, 6, ["typography|h1|font-size", "position|#t|top-left", "position|#a|top-left"], ["typography|h1|font-size"]);

  test("a second mistake that gets its own name is not a regression", () => {
    const p = evaluate([before, round(2, 0.97, 1, 0, 0, ["spacing|#t|margin-top"], ["spacing|#t|margin-top"])], 6);
    assert.equal(p.status, "improved");
    assert.doesNotMatch(p.reason, /worse|revert/i);
  });
  test("a high finding on an element that was right still is", () => {
    assert.equal(evaluate([before, round(2, 0.97, 1, 0, 0, ["spacing|#new|margin-top"], ["spacing|#new|margin-top"])], 6).status, "regressed");
  });
  test("and so is one that comes with the old problem still there, or with a higher score", () => {
    assert.equal(evaluate([before, round(2, 0.97, 1, 1, 0, ["spacing|#t|margin-top", "typography|h1|font-size"], ["spacing|#t|margin-top", "typography|h1|font-size"])], 6).status, "regressed");
    assert.equal(evaluate([before, round(2, 0.97, 2, 0, 0, ["spacing|#t|margin-top", "size|#a|width"], ["spacing|#t|margin-top", "size|#a|width"])], 6).status, "regressed");
  });
});

describe("the debugger", opts, () => {
  const buttons = (extra = "") => page(`.b{display:inline-block;margin:20px 0 0 20.3px;padding:6px 12px;background:#0d6efd;color:#fff;border:1px solid #0d6efd;font-size:15px}.c{border-color:transparent;background:#198754}.p{margin:30px 20px;padding:20px;background:#dbe4ee}${extra}`,
    ["New order", "Log in", "Save changes", "Export", "Add product", "Close"].map((t, i) => `<a class="b${i % 2 ? " c" : ""}">${t}</a>`).join("") + '<div class="p">Orders of today</div>');
  test("a border in the colour of the fill is no wrong width", () =>
    withFixture(buttons(), buttons(), size, async (f) => {
      const r = await debugDesign({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true });
      assert.equal(r.currentVerdict, "pass", r.primary?.summary);
      assert.equal(r.primary, undefined);
    }));
  test("and does not hide the real mistake", () =>
    withFixture(buttons(), buttons(".p{padding:36px 20px}"), size, async (f) => {
      const r = await debugDesign({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true });
      assert.match(r.primary?.target ?? "", /\.p|div/, r.primary?.summary);
    }));

  const cards = (r: number, pad = 16) => page(`body{background:#f5f7fa}main{display:flex;gap:20px;padding:24px}.card{flex:1;height:120px;padding:${pad}px;background:#fff;border-radius:${r}px}`, '<main><div class="card">Open</div><div class="card">Paid</div><div class="card">Late</div></main>');
  test("white cards on a pale page: the right radius holds and a wrong one does not", () =>
    withFixture(cards(4), cards(12), size, async (f) => {
      const o = { reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true, maxTrials: 1 };
      const r = await debugDesign({ ...o, tries: [{ selector: ".card", css: { "border-radius": "12px" } }, { selector: ".card", css: { "border-radius": "0px" } }] });
      assert.deepEqual(r.trials.slice(0, 2).map((t) => t.verdict), ["supported", "no-improvement"], JSON.stringify(r.trials));
    }));
  test("a rule of your own is put on every element it matches", () =>
    withFixture(cards(12), cards(12, 32), size, async (f) => {
      const o = { reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true, maxTrials: 1 };
      const r = await debugDesign({ ...o, tries: [{ selector: ".card", css: { padding: "32px" } }, { selector: ".cart", css: { padding: "32px" } }] });
      assert.equal(r.trials[0].verdict, "supported", r.trials[0].reason);
      assert.equal(r.trials[1].verdict, "not-run");
      assert.match(r.trials[1].reason ?? "", /\.cart matches 0 elements/);
    }));
  test("the command works in a new folder on a page that already matches", () =>
    withFixture(cards(12), cards(12), size, async (f) => {
      const cwd = await mkdtemp(join(tmpdir(), "di-new-"));
      try {
        const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
        const tsx = import.meta.resolve("tsx");
        const out = await new Promise<string>((ok, no) => execFile(process.execPath, ["--import", tsx, cli, "debug", "--reference", f.reference, "--url", f.url], { cwd }, (e, so, se) => (e ? no(new Error(so + se)) : ok(so))));
        assert.match(out, /Nothing to debug/);
        assert.ok(existsSync(join(cwd, ".design-inspector", "debug.json")));
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    }));
});

describe("one part by itself", opts, () => {
  const wide = page(".bar{display:flex;width:470px;height:40px;background:#334155}.pay{margin-left:auto;width:90px;background:#f59e0b}section div div{width:600px;height:50px;background:#cbd5e1}.s{width:200px;overflow-x:auto}.s p{width:900px;height:20px;background:#a3e635}",
    '<div class="bar"><b class="pay" id="pay">Pay</b></div><section><div><div></div></div></section><div class="s" id="s"><p></p></div>');
  test("stress names it when it lies past the window, also when another part reaches further in", () =>
    withFixture(wide, wide, size, async (f) => {
      const run = (selector: string) => stressTest(ctx(f), stressSchema.parse({ version: 1, url: f.url, from: 380, to: 381, exhaustive: true, selector }));
      for (const s of ["#pay", ".bar"]) assert.equal((await run(s)).verdict, "fail", s);
      assert.equal((await run("#s")).verdict, "pass", "a part that scrolls fits");
    }));

  test("the corner of a card is read by how far it differs from the page, or left out", async () => {
    const read = async (bg: string, r: number) => {
      let is: number | undefined;
      await withFixture("", page(`body{background:${bg}}div{position:absolute;left:40px;top:40px;width:300px;height:100px;background:#fff;border-radius:${r}px}`, "<div></div>"), size, async (f) => {
        is = measureRegion(await loadImage(f.reference), { x: 40, y: 40, width: 300, height: 100 }).radius;
      });
      return is;
    };
    for (const bg of ["#f5f7fa", "#eef1f5", "#111827"]) {
      assert.equal(await read(bg, 0), 0, bg);
      const r = (await read(bg, 12)) ?? 0;
      assert.ok(r >= 9 && r <= 13, `${bg}: ${r}`);
    }
    assert.equal(await read("#fefefe", 12), undefined);
    assert.equal(await read("#fefefe", 0), undefined);
  });
});
