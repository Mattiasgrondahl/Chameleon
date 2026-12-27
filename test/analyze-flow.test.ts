import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fixtures, inspectFixture } from "../bench/dev.js";
import { closeSharedBrowser } from "../src/capture.js";

after(closeSharedBrowser);

async function diagnoses(name: keyof typeof fixtures) {
  const { findings } = await inspectFixture(fixtures[name]);
  for (const f of findings) {
    if (f.basis === "estimated") assert.notEqual(f.confidence, "high", f.key);
  }
  return findings.filter(f => f.severity !== "low");
}

for (const [name, selector, width] of [
  ["tracks", "section:nth-of-type(1)", 242],
  ["shorter", "section:nth-of-type(1)", 242],
  ["centered", "main", 560],
  ["painted", "main", 560],
  ["fixedLeft", "main", 560],
  ["nested", "main", 560],
  ["rail", "aside", 228],
  ["rewrap", "main", 390],
] as const) {
  test(`${name}: name the width responsible for reflow once`, async () => {
    const fs = await diagnoses(name);
    assert.deepEqual(fs.map(f => [f.element, f.property]), [[selector, "width"]]);
    assert.ok(fs[0].expected.includes(`${width}px`));
    assert.match(fs[0].suggestion, /width/);
  });
}

test("a real gutter change leaves each column width alone", async () => {
  const fs = await diagnoses("gutter");
  assert.deepEqual(fs.map(f => [f.element, f.property]), [["main", "gap"]]);
  assert.match(fs[0].expected, /17px/);
});

test("the total height change is explained by the gaps between rows", async () => {
  const fs = await diagnoses("rowGap");
  assert.deepEqual(fs.map(f => [f.element, f.property]), [["main", "gap"]]);
  assert.match(fs[0].expected, /11px/);
});

test("a stationary outer edge with moving content is padding", async () => {
  const fs = await diagnoses("insetParent");
  assert.deepEqual(fs.map(f => [f.element, f.property]), [["main", "padding"]]);
  assert.match(fs[0].expected, /18px/);
});

test("insets belong to the containers, with no child moves", async () => {
  const fs = await diagnoses("inset");
  assert.ok(fs.length);
  assert.ok(fs.every(f => f.element?.startsWith("section") && f.property === "padding" && /14px/.test(f.expected)));
});

test("a translation is still a position difference, with estimated confidence", async () => {
  const fs = await diagnoses("movement");
  assert.deepEqual(fs.map(f => [f.element, f.category, f.confidence]), [["main", "position", "medium"]]);
});

test("the width cause ranks first and unrelated color findings survive", async () => {
  const fs = await diagnoses("unrelated");
  assert.equal(fs[0].property, "width");
  assert.ok(fs.some(f => f.category === "color"));
  assert.ok(!fs.some(f => f.property === "gap" || f.category === "position"));
});

for (const name of ["tighter", "looser", "plain"] as const) {
  test(`${name}: measure line-height without moving following content`, async () => {
    const fs = await diagnoses(name);
    assert.deepEqual(fs.map(f => [f.element, f.property]), [["article", "line-height"]]);
    assert.match(fs[0].expected, /26px/);
    assert.match(fs[0].suggestion, /line-height/);
  });
}

test("keep a separate horizontal move after a line-height change", async () => {
  const fs = await diagnoses("independent");
  assert.equal(fs[0].property, "line-height");
  const move = fs.find(f => f.category === "position" && f.element === "footer");
  assert.ok(move);
  assert.match(move.suggestion, /19px left/);
  assert.doesNotMatch(move.suggestion, /18px (up|down)/);
});

for (const name of ["colorOnly", "shortCopy"] as const) {
  test(`${name}: different ink alone cannot prove a pitch or width change`, async () => {
    const fs = await diagnoses(name);
    assert.deepEqual(fs.map(f => f.category), [name === "colorOnly" ? "color" : "content"]);
  });
}

for (const name of ["removed", "endMissing", "bareMissing", "firstRemoved", "added", "endExtra", "bareExtra", "firstAdded"] as const) {
  test(`${name}: identify the changed row without a second layout fix`, async () => {
    const fs = await diagnoses(name);
    const missing = /removed|missing/i.test(name);
    assert.deepEqual(fs.map(f => f.category), [missing ? "missing-element" : "unexpected-element"]);
    if (!missing) assert.equal(fs[0].element, name === "firstAdded" ? "span" : "small");
  });
}
