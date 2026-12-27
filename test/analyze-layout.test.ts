import assert from "node:assert/strict";
import { after, test } from "node:test";
import { layouts } from "../bench/dev-layout.js";
import { inspectFixture } from "../bench/dev.js";
import { closeSharedBrowser } from "../src/capture.js";

after(closeSharedBrowser);
async function visible(key: keyof typeof layouts) {
  const { findings } = await inspectFixture(layouts[key]);
  for (const f of findings) if (f.basis === "estimated") assert.notEqual(f.confidence, "high");
  return findings.filter(f => f.severity !== "low");
}

for (const name of ["limit","left","clear"] as const) {
  test(name + " identifies the outer width across nested wrappers", async () => {
    const fs = await visible(name);
    assert.deepEqual(fs.map(f => [f.element,f.property]), [["main","width"]]);
    assert.match(fs[0].expected, /620px/);
  });
}
for (const name of ["pane","paneEnd","split"] as const) {
  test(name + " leaves the fixed column alone", async () => {
    const fs = await visible(name);
    assert.deepEqual(fs.map(f => [f.element,f.property]), [["main","gap"]]);
    assert.match(fs[0].expected, /32px/);
  });
}
for (const name of ["line","lineInt"] as const) {
  test(name + " explains the follower with fractional leading", async () => {
    const fs = await visible(name);
    assert.deepEqual(fs.map(f => [f.element,f.property]), [["p","line-height"]]);
    assert.match(fs[0].expected, /23\.5px/);
  });
}
// (bench/dev-layout.ts `band`, a text-only column, is a known miss: ragged line ends hide its right edge.)
for (const [name, element] of [["frWrap","div.wrap"],["ends","header"],["tracks","div.page"],["sheet","div.sheet"]] as const) {
  test(name + ": a centred box that changed width is the one finding; what it holds follows", async () => {
    const fs = await visible(name);
    assert.deepEqual(fs.map(f => [f.element,f.category,f.property]), [[element,"size","width"]]);
  });
}
for (const name of ["sidebar","railRight"] as const) {
  test(name + ": the fixed column owns the change, the fluid one beside it follows", async () => {
    const fs = await visible(name);
    assert.deepEqual(fs.map(f => [f.element,f.property]), [["aside","width"]]);
  });
}
test("chips of their own widths that wrap: a changed gap is one gap finding", async () => {
  const fs = await visible("chipGap");
  assert.deepEqual(fs.map(f => [f.element,f.property]), [["main","gap"]]);
});
for (const [name, item, count, expected] of [
  ["tagPad","span",6,/right ≈ 10px, left ≈ 10px/],
  ["tagPadLess","span",6,/right ≈ 10px, left ≈ 10px/],
  ["pillPad","a",9,/right ≈ 11px, left ≈ 11px/],
  ["pillPadTall","a",9,/top ≈ 8px, right ≈ 11px, bottom ≈ 8px, left ≈ 11px/],
] as const) {
  test(name + ": items pushed along by their own padding are a padding change, not a gap", async () => {
    const fs = await visible(name);
    assert.equal(fs.length, count);
    for (const f of fs) {
      assert.ok(f.element?.startsWith(item + ":nth-of-type("));
      assert.equal(f.property, "padding");
      assert.match(f.expected, expected);
    }
  });
}
for (const [name, element, expected] of [["tagGap","div.tags",/≈ 8px/],["pillGap","nav.pills",/≈ 12px/]] as const) {
  test(name + ": the same items with only the gap changed stay one gap finding", async () => {
    const fs = await visible(name);
    assert.deepEqual(fs.map(f => [f.element,f.property]), [[element,"gap"]]);
    assert.match(fs[0].expected, expected);
  });
}
test("thin text moved by an odd number of pixels did not change its font size", async () => {
  const fs = await visible("thinMoved");
  assert.deepEqual(fs.map(f => [f.element,f.property]), [["b","padding"]]);
  assert.match(fs[0].expected, /right ≈ 10px/);
});
test("thin text that was resized is still reported as a font size", async () => {
  const fs = await visible("thinResized");
  const sizes = fs.filter(f => f.property === "font-size");
  assert.ok(sizes.length > 0);
  assert.ok(sizes.every(f => f.element?.startsWith("em:") && /≈ 16px/.test(f.expected)));
});
test("a fractional line-height is printed without floating-point noise", async () => {
  const fs = await visible("lineFine");
  assert.deepEqual(fs.map(f => [f.element,f.property]), [["p","line-height"]]);
  assert.match(fs[0].expected, /line-height ≈ 14\.6px$/);
  assert.match(fs[0].suggestion ?? "", /to about 14\.6px\./);
});
for (const [name, element, expected] of [
  ["reflowTight","ul.tags",/items ≈ 12px, rows ≈ 8px/],
  ["reflowWide","ul.tags",/items ≈ 12px, rows ≈ 8px/],
  ["reflowBoth","ul.tags",/items ≈ 12px, rows ≈ 8px/],
  ["reflowChips","div.chips",/items ≈ 10px, rows ≈ 10px/],
  ["reflowColumn","div.chips",/items ≈ 10px, rows ≈ 10px/],
  ["reflowUp","div.chips",/items ≈ 10px, rows ≈ 10px/],
  ["reflowCard","div.set",/items ≈ 8px, rows ≈ 8px/],
] as const) {
  test(name + ": items that wrap elsewhere because the gap changed are one gap finding", async () => {
    const fs = await visible(name);
    assert.deepEqual(fs.map(f => [f.element,f.property]), [[element,"gap"]]);
    assert.match(fs[0].expected, expected);
  });
}
test("a reflow leaves the colour change of an item in another row visible", async () => {
  assert.deepEqual((await visible("reflowColour")).map(f => [f.element,f.property]), [["div.chips","gap"],["span:nth-of-type(8)","background-color"]]);
});
test("items that wrap elsewhere for another reason are not a changed gap", async () => {
  for (const name of ["reflowNarrow","reflowPad","reflowOrder","reflowMissing"] as const) {
    const fs = await visible(name);
    assert.ok(fs.length > 0, name);
    assert.ok(fs.every(f => f.property !== "gap"), name);
  }
});
test("a gap leaves independent colour changes visible", async () => {
  assert.deepEqual((await visible("dual")).map(f=>f.property), ["gap","color"]);
});
test("a translation or rail resize is not a gap", async () => {
  const shift = await visible("shift"), rail = await visible("rail");
  assert.ok(shift.some(f=>f.category === "position"));
  assert.ok(rail.some(f=>f.element === "aside" && f.property === "width"));
  assert.ok([...shift,...rail].every(f=>f.property !== "gap"));
});
test("different-width labels crossing a row boundary identify one edit", async () => {
  assert.deepEqual((await visible("extra")).map(f=>[f.category,f.element]), [["unexpected-element","span:nth-of-type(3)"]]);
  assert.deepEqual((await visible("missing")).map(f=>[f.category,f.element]), [["missing-element","main"]]);
});
test("label replacements and spacing must not be interpreted as list edits", async () => {
  for (const name of ["repaint","wrapGap","listGap"] as const) {
    const fs = await visible(name);
    assert.ok(fs.length);
    assert.ok(fs.every(f=>!f.category.endsWith("-element")));
  }
  assert.equal((await visible("listMissing"))[0].category, "missing-element");
});
