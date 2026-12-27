import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { evaluate, type IterationRecord } from "../src/history.js";

// Loop and selector findings fixed in review round 4 (lane loop). Each test must stay fixed.
const rec = (iteration: number, high: number, medium: number, low: number, matchRatio: number, keys: string[] = []): IterationRecord => ({
  iteration,
  at: "2026-01-01T00:00:00.000Z",
  matchRatio,
  counts: { high, medium, low },
  score: high * 9 + medium * 3 + low,
  keys,
});

// #15: one finding split into several low child findings raised the score while the pixel
// match rose, and the loop said "regressed, revert it".
test("#15 more low findings with a clearly better pixel match is improved, not regressed", () => {
  const p = evaluate([rec(1, 0, 1, 1, 0.95), rec(2, 0, 1, 3, 0.99)], 6);
  assert.equal(p.status, "improved");
  assert.equal(p.shouldContinue, true);
  assert.doesNotMatch(p.reason, /revert/i);
  assert.match(p.reason, /low findings/);
});

test("#15 more low findings with a flat pixel match is stalled, not regressed", () => {
  // The recorded history from the review: score 4 -> 6, pixel match 0.995626 -> 0.995931.
  const p = evaluate([rec(1, 0, 1, 1, 0.995626), rec(2, 0, 1, 3, 0.995931)], 6);
  assert.equal(p.status, "stalled");
  assert.doesNotMatch(p.reason, /revert/i);
  assert.match(p.reason, /Only low findings were added \(1 -> 3\)/);
});

test("#15 a new medium finding, or low findings with a falling pixel match, still regress", () => {
  assert.equal(evaluate([rec(1, 0, 1, 1, 0.95), rec(2, 0, 2, 1, 0.99)], 6).status, "regressed");
  assert.equal(evaluate([rec(1, 0, 1, 1, 0.95), rec(2, 0, 1, 3, 0.94)], 6).status, "regressed");
  assert.equal(evaluate([rec(1, 0, 1, 1, 0.95), rec(2, 0, 1, 1, 0.9)], 6).status, "regressed");
});

// #16: a regression followed by a run without progress ended the loop without revert advice.
test("#16 stalled after a regression says to revert to the best earlier inspection", () => {
  // Scores 12, 21, 21 (4, 7, 7 medium findings), pixel match falling then flat.
  const h = [rec(1, 0, 4, 0, 0.9803), rec(2, 0, 7, 0, 0.975), rec(3, 0, 7, 0, 0.975)];
  assert.equal(evaluate(h.slice(0, 2), 6).status, "regressed");
  const p = evaluate(h, 6);
  assert.equal(p.status, "stalled");
  assert.equal(p.shouldContinue, false);
  assert.match(p.reason, /worse than after inspection 1 \(score 12 -> 21, pixel match 98\.0% -> 97\.5%\)/);
  assert.match(p.reason, /revert the changes made since then before reporting/);
  // The same history at the iteration limit gets the advice too.
  const limit = evaluate(h, 3);
  assert.equal(limit.status, "limit-reached");
  assert.match(limit.reason, /worse than after inspection 1/);
});

test("#16 a single stall after a regression asks to revert before the next fix", () => {
  // Scores 12, 21, 18, 18: inspection 2 regressed, 3 recovered part of it, 4 did not move.
  // One more try is allowed, but it must not be built on a page worse than inspection 1.
  const p = evaluate([rec(1, 0, 4, 0, 0.98), rec(2, 0, 7, 0, 0.97), rec(3, 0, 6, 0, 0.975), rec(4, 0, 6, 0, 0.975)], 8);
  assert.equal(p.status, "stalled");
  assert.equal(p.shouldContinue, true);
  assert.match(p.reason, /worse than after inspection 1/);
  assert.match(p.reason, /revert the changes made since then before the next fix/);
});

test("#16 no revert advice when the page is as good as the best earlier inspection", () => {
  const p = evaluate([rec(1, 0, 6, 0, 0.95), rec(2, 0, 4, 0, 0.97), rec(3, 0, 4, 0, 0.97), rec(4, 0, 4, 0, 0.97)], 6);
  assert.equal(p.status, "stalled");
  assert.equal(p.shouldContinue, false);
  assert.doesNotMatch(p.reason, /revert/i);
});

// #12: a shadow-DOM selector also matched a slotted light-DOM child with the same tag and class.
let available = false;
let dir = "";

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip half the suite.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = await mkdtemp(join(tmpdir(), "di-review4-loop-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const PAGES: Record<string, string> = {
  // A slotted light child shares tag and class with a nested shadow element.
  nested: `<x-c><span class="t">slotted A</span></x-c><script>
for (const h of document.querySelectorAll('x-c')) h.attachShadow({ mode: 'open' }).innerHTML = '<div class="w"><span class="t">inner</span><slot></slot></div>';</script>`,
  // Slotted light children and top-level shadow children with the same tag, class and position.
  topLevel: `<x-c><span class="t">slotted A</span><span class="t">slotted B</span></x-c><script>
for (const h of document.querySelectorAll('x-c')) h.attachShadow({ mode: 'open' }).innerHTML = '<span class="t">inner1</span><span class="t">inner2</span><slot></slot>';</script>`,
  // A shadow host in the light DOM of another host holds a matching element.
  lightHost: `<x-c><x-d></x-d></x-c><script>
for (const h of document.querySelectorAll('x-d')) h.attachShadow({ mode: 'open' }).innerHTML = '<b class="q">deep</b>';
for (const h of document.querySelectorAll('x-c')) h.attachShadow({ mode: 'open' }).innerHTML = '<b class="q">top</b><slot></slot>';</script>`,
};

test("#12 every captured selector matches exactly its own element next to slotted light children", { timeout: 60_000 }, async (t) => {
  if (!available) return t.skip("no browser");
  const browser = await launchBrowser();
  try {
    for (const [name, body] of Object.entries(PAGES)) {
      const file = join(dir, `${name}.html`);
      await writeFile(file, `<!doctype html><meta charset="utf-8">${body}`);
      const url = pathToFileURL(file).href;
      const cap = await capturePage({ url, width: 600, height: 400 });
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const texted = cap.elements.filter((e) => e.text);
        assert.ok(texted.length >= 2, `${name}: ${JSON.stringify(cap.elements.map((e) => e.selector))}`);
        for (const e of texted) {
          const texts = await page.locator(e.selector).evaluateAll((ns) => ns.map((n) => (n.textContent ?? "").trim()));
          assert.deepEqual(texts, [e.text], `${name}: ${e.selector}`);
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
