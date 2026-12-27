// Defects an independent review of 2026-12-23 proved in Inspect. All but the two that guard
// a neighbouring case (a round corner, two separate names) failed before their fix.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";
import { CARDS, inspectCase, show, strong, TILES, type InspectCase } from "./inspect-fixtures.js";

const ready = await browserAvailable();
after(closeSharedBrowser);
function on(name: string, c: InspectCase, check: (big: Finding[], all: Finding[]) => void) {
  test(name, { skip: !ready && "no browser", timeout: 120_000 }, async () => {
    const all = await inspectCase(c);
    try {
      check(strong(all), all);
    } catch (err) {
      (err as Error).message += `\n${show(all)}`;
      throw err;
    }
  });
}
const REST = '<p class="rest">Nothing else changes on this page.</p>';
const box = (now: string, then: string, css: string): InspectCase => ({ html: `<div class="x">${now}</div>${REST}`, designHtml: `<div class="x">${then}</div>${REST}`, css: `body{background:#fff;color:#222}.rest{margin:20px}.x{margin:20px;${css}}`, width: 520, height: 200 });

for (const [name, c] of Object.entries({
  "a button": box("Pay 48 now", "Pay 73 now", "width:200px;padding:10px 20px;background:#0066cc;color:#fff;border-radius:9px"),
  "a dark badge": box("Step 2 of 9", "Step 5 of 9", "display:inline-block;padding:4px 12px;background:#222;color:#fff;border-radius:16px"),
  "a card with a fill": box("Order total 48", "Order total 73", "width:300px;padding:20px;background:#f3f4f6;border:1px solid #ccc"),
}))
  on(`other words on ${name} do not pass as a small matter`, c, (big) => {
    assert.ok(big.some((f) => f.category === "content" && f.element?.includes(".x")));
  });

on("a round corner is not a changed word", { ...box("Choose Pro", "Choose Pro", "width:200px;padding:10px 20px;background:#0066cc;color:#fff"), design: ".x{border-radius:9px}" }, (_big, all) => {
  assert.ok(all.length > 0 && !all.some((f) => f.category === "content"));
});

const LIST = "<ul><li>Alpha one</li><li>Beta two</li><li>Gamma three</li></ul>";
for (const [name, c] of Object.entries({
  "list rows": { html: LIST, css: "body{background:#fff;color:#222}ul{list-style:none;margin:20px;padding:0;width:300px}li{padding:10px;border-bottom:1px solid #cccccc}", design: "li{border-bottom-color:#cc0000}" },
  "a tab": { html: `<a class="x">Overview</a>${REST}`, css: "body{background:#fff;color:#222}.x{display:inline-block;margin:20px;padding:8px 4px;border-bottom:3px solid #0066cc}", design: ".x{border-bottom-color:#cc0000}" },
}))
  on(`a line under ${name} in another colour is not the text's colour`, { ...c, width: 520, height: 240 }, (_big, all) => {
    assert.ok(all.length > 0 && !all.some((f) => f.property === "color"));
  });

on("a card's edge and its fill are two findings, each with its own name", { ...CARDS, now: ".a{border-color:#e11d48}.b{box-shadow:0 8px 24px rgba(10,20,40,.35)}" }, (big, all) => {
  assert.equal(new Set(all.map((f) => f.key)).size, all.length);
  assert.ok(big.some((f) => /note\.a/.test(f.element ?? "")) && big.some((f) => /note\.b/.test(f.element ?? "")));
});

on("a shadow is put on the box that has one, not on a box of the same size inside it", { html: '<div class="out"><div class="in"><p>Harbour log</p></div></div>', css: "body{background:#eef1f4}.out{margin:40px;width:300px}.in{height:120px;background:#fff;padding:20px}p{margin:0}", now: ".out{box-shadow:0 8px 24px rgba(10,20,40,.35)}" }, (big) => {
  assert.equal(big.length, 1);
  assert.match(big[0].element ?? "", /\.out$/);
});

on("a row read from right to left keeps its gap when it also moved", { ...TILES, html: `<div dir="rtl">${TILES.html}</div>`, design: ".shelf{gap:36px;margin-top:32px}" }, (big) => {
  assert.ok(big.some((f) => f.property === "gap" && /36/.test(f.expected)));
});

on("a centred row with another gap is not a row of another width", { ...TILES, css: `${TILES.css}.shelf{justify-content:center}`, design: ".shelf{gap:36px}" }, (big) => {
  assert.ok(big.some((f) => f.property === "gap" && /36/.test(f.expected)));
  assert.ok(!big.some((f) => f.category === "size"));
});
