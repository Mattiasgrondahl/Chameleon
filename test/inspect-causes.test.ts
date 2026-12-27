// Three Inspect failures of 2026-12-23: a card's edge blamed on its text, other wording called a font
// weight, and a gap lost when the row also moved. Each with the change in both directions, a second
// mistake that has to survive, and pages where nothing may be reported.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";
import { CARDS, inspectCase, show, strong, TILES, words, type InspectCase } from "./inspect-fixtures.js";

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
const card = (f: Finding) => f.element?.endsWith("section.note.a:nth-of-type(1)") ?? false;
const inside = (f: Finding) => /section\.note.* > /.test(f.element ?? "");
const cards = (css: string, o: Partial<InspectCase>): InspectCase => ({ ...CARDS, css: CARDS.css + css, ...o });
const tiles = (css: string, o: Partial<InspectCase>): InspectCase => ({ ...TILES, css: TILES.css + css, ...o });
const RED = ".a{border-color:#e11d48}";

// ---- A card's border or shadow ----

for (const [name, c] of Object.entries({
  "on the page": { ...CARDS, now: RED },
  "with round corners": cards(".note{border-radius:14px}", { now: RED }),
  "in a parent that cuts the card off": cards("main{height:150px;overflow:hidden;padding-bottom:0}", { now: RED }),
}))
  on(`a wrong border colour ${name} names the card and the colour, not its text`, c, (big) => {
    assert.equal(big.length, 1);
    assert.ok(card(big[0]));
    assert.equal(big[0].property, "border-color");
    assert.match(big[0].expected, /#c9d2dc/);
  });

on("the other way round, the design's border colour is read", { ...CARDS, design: RED }, (big) => {
  assert.equal(big.length, 1);
  assert.match(big[0].expected, /border-color ≈ #e11d48/);
});

for (const [name, c] of Object.entries({
  "a missing shadow": { ...CARDS, design: ".a{box-shadow:0 8px 24px rgba(10,20,40,.35)}" },
  "an extra shadow": { ...CARDS, now: ".a{box-shadow:0 8px 24px rgba(10,20,40,.35)}" },
  "a shadow on round corners": cards(".note{border-radius:14px}", { now: ".a{box-shadow:0 8px 24px rgba(10,20,40,.35)}" }),
  "an inset shadow": { ...CARDS, now: ".a{box-shadow:inset 0 0 14px rgba(10,20,40,.6)}" },
}))
  on(`${name} is told as the card's edge, without a made-up value`, c, (big) => {
    assert.equal(big.length, 1);
    assert.ok(card(big[0]));
    assert.equal(big[0].property, undefined);
    assert.match(big[0].suggestion, /box-shadow/);
    assert.match(big[0].suggestion, /does not tell which/);
  });

on("two wrong borders are two cards, and no text", { ...CARDS, now: ".note{border-color:#e11d48}" }, (big) => {
  assert.equal(big.length, 2);
  assert.ok(big.every((f) => f.property === "border-color" && !inside(f)));
});

on("a wrong title colour alone stays with the title", { ...CARDS, now: ".a h3{color:#e11d48}" }, (big) => {
  assert.equal(big.length, 1);
  assert.match(big[0].element ?? "", /> h3$/);
  assert.equal(big[0].property, "color");
});

on("a wrong border and a wrong title are both reported", { ...CARDS, now: `${RED}.a h3{color:#c2410c}` }, (big) => {
  assert.ok(big.some((f) => card(f) && f.property === "border-color"));
  assert.ok(big.some((f) => /> h3$/.test(f.element ?? "") && f.property === "color"));
});

on("a larger title does not push the border finding down", { ...CARDS, now: `${RED}.a h3{font-size:24px}` }, (big) => {
  assert.ok(big.some((f) => card(f) && f.property === "border-color"));
  assert.ok(big.some((f) => f.property === "font-size"));
});

on("a label close to the edge keeps its own finding", { ...CARDS, now: `${RED}.a small{color:#c2410c}` }, (big) => {
  assert.ok(big.some((f) => card(f) && f.property === "border-color"));
  assert.ok(big.some((f) => /> small$/.test(f.element ?? "") && f.property === "color"));
});

on("equal cards give nothing", CARDS, (_, all) => assert.equal(all.length, 0));

// ---- Wording and weight ----

const LONG = "Everything that happened this month.";
for (const [name, c] of Object.entries({
  "Equip for Remove": words("Equip", "Remove"),
  "Play for Save": words("Play", "Save"),
  "a longer sentence": words("All that happened in this month.", LONG),
  "words in another font": words("Users, roles and limits", "Members and permissions", "font:18px Georgia"),
  "a button": words("Equip", "Remove", "display:inline-block;padding:10px 22px;background:#1d4ed8;color:#fff;font-weight:600"),
  "other words that are bold as well": words("All that happened in this month.", LONG, "", { design: ".lead{font-weight:700}" }),
  "a line that breaks elsewhere": words("Crates leave the harbour at seven and come back", "Crates leave the harbour at seven and come back", "width:250px", { design: ".lead{width:230px}", height: 200 }),
}))
  on(`${name}: a text difference, no font weight`, c, (big) => {
    assert.ok(big.length >= 1);
    assert.ok(!big.some((f) => f.property === "font-weight"));
    assert.ok(big.some((f) => f.category === "content" && /wording|text/i.test(f.actual + f.suggestion)));
  });

on("a changed number in a sentence is not low", words("Total 48 crates", "Total 73 crates"), (big) => {
  assert.equal(big.length, 1);
  assert.equal(big[0].category, "content");
});

for (const [name, c] of Object.entries({
  "bolder in the design": words(LONG, LONG, "", { design: ".lead{font-weight:700}" }),
  "lighter in the design": words(LONG, LONG, "", { now: ".lead{font-weight:700}" }),
  "on three lines": words("Crates leave the harbour at seven and come back before the tide turns again.", "Crates leave the harbour at seven and come back before the tide turns again.", "width:220px", { design: ".lead{font-weight:700}", height: 260 }),
}))
  on(`the same words ${name} are still a font weight`, c, (big) => {
    assert.equal(big.length, 1);
    assert.equal(big[0].property, "font-weight");
  });

on("another font is not called a weight", words(LONG, LONG, "", { design: ".lead{font-family:Georgia}" }), (big) => {
  assert.ok(big.length && !big.some((f) => f.property === "font-weight"));
});

// ---- A row that moved and whose gap changed ----

const gap = (big: Finding[]) => big.filter((f) => f.property === "gap");
const items = (big: Finding[]) => big.filter((f) => /^i:nth/.test(f.element ?? ""));

on("a gap alone is a gap", { ...TILES, design: ".shelf{gap:12px}" }, (big) => {
  assert.equal(big.length, 1);
  assert.match(gap(big)[0].expected, /≈ 12px/);
});

on("a row that only moved has no gap finding", { ...TILES, design: ".shelf{margin-top:44px}" }, (big) => {
  assert.equal(gap(big).length, 0);
  assert.deepEqual(big.map((f) => f.category), ["position"]);
});

for (const [name, c, want] of [
  ["in the design", { ...TILES, design: ".shelf{gap:12px;margin-top:44px}" }, 12],
  ["on the page", { ...TILES, now: ".shelf{gap:12px;margin-top:44px}" }, 24],
] as [string, InspectCase, number][])
  on(`a row moved 24px with a 12px other gap ${name} gives both`, c, (big) => {
    assert.match(gap(big)[0]?.expected ?? "", new RegExp(`≈ ${want}px`));
    assert.ok(big.some((f) => f.category === "position" && f.element === "div.shelf"));
    assert.equal(items(big).length, 0);
  });

on("a larger heading above explains the move, not the gap", tiles("header{height:auto}h2{line-height:1.6}", { design: ".shelf{gap:12px}h2{font-size:32px}" }), (big) => {
  assert.equal(gap(big).length, 1);
  assert.ok(big.some((f) => f.property === "font-size"));
  assert.ok(!big.some((f) => f.category === "position"));
});

on("grid items that share the width get no width of their own", tiles(".shelf{display:grid;grid-template-columns:repeat(4,1fr)}", { design: ".shelf{gap:12px;margin-top:32px}" }), (big) => {
  assert.equal(gap(big).length, 1);
  assert.equal(items(big).length, 0);
});

on("a wrapped row that moved keeps its gap", tiles(".shelf{flex-wrap:wrap;width:300px;margin-top:10px}", { design: ".shelf{gap:12px;margin-top:26px}", height: 400 }), (big) => {
  assert.equal(gap(big).length, 1);
  assert.equal(items(big).length, 0);
});

on("equal rows give nothing", TILES, (_, all) => assert.equal(all.length, 0));

// A chip that moved up with its row, further than the row is high below it: around its old place the
// design shows the page, and the row is closer to the chip than to the page.
for (const [name, gap, colours] of [["dark", 38, ["#12171d", "#27464f", "#3a6470"]], ["light", 54, ["#ffffff", "#d6dbe8", "#b9c2dc"]]] as const) {
  test(`a row of chips that only moved is not told to change its own padding (${name})`, async () => {
    const [page, bar, chip] = colours;
    const list = await inspectCase({
      html: `<div class="hero"><h2>Night ferries</h2><p>Three crossings before dawn</p></div><nav class="bar"><i>North 4</i><i>Island 11</i><i>Mole 7</i></nav>`,
      css: `body{background:${page};color:${name === "dark" ? "#eee" : "#222"}}.hero{margin:20px 24px 0;padding:18px;background:${bar}}h2,p{margin:0}.bar{display:flex;gap:10px;margin:14px 24px 0;padding:12px 16px;background:${bar}}i{font-style:normal;padding:4px 12px;border-radius:7px;background:${chip}}`,
      now: `.hero{padding-bottom:${18 + gap}px}`,
    });
    assert.ok(strong(list).some((f) => /hero/.test(f.element ?? "")), show(list));
    assert.deepEqual(strong(list).filter((f) => !/hero/.test(f.element ?? "")), [], show(list));
  });
}
