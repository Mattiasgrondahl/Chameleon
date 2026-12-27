import assert from "node:assert/strict";
import { test } from "node:test";
import { extract, notMentioned, valueIn } from "../src/video/knowledge.js";
import type { Transcript } from "../src/video/transcript.js";

const talk = (...lines: string[]): Transcript => ({ kind: "plain", name: "t.txt", sha: "x", timed: false, warnings: [], segments: lines.map((text, i) => ({ id: `t${i + 1}`, text })) });
const values = (...lines: string[]) => extract(talk(...lines)).items.flatMap((i) => (i.value ? [`${i.name}: ${i.value}`] : []));

test("a correction that goes on to talk about the old number gives the new one", () => {
  assert.deepEqual(values("Set the range to 24.", "Actually, make that 18, 24 lights up the whole room."), ["range: 18"]);
  assert.deepEqual(values("Set the range to 24.", "No wait, 18, 24 floods the room."), ["range: 18"]);
  assert.deepEqual(values("Set the blur to 8.", "Scratch that, 12, 8 barely shows."), ["blur: 12"]);
  assert.deepEqual(values("Set the delay to 300 ms.", "Sorry, I mean 200, 300 makes it drag."), ["delay: 200 ms"]);
  assert.equal(valueIn("Set the range to 24, no sorry, 18, 24 lights up the room.")?.value, "18");
  // A list that is a list stays one, and no half of it replaces a value.
  assert.deepEqual(values("Set the margins to 10, 20."), ["margins: 10, 20"]);
});

test("an order to use something is a step", () => {
  const kinds = (line: string) => extract(talk(line)).items.map((i) => i.kind);
  assert.deepEqual(kinds("Use ease-out for the easing, not linear."), ["step"]);
  assert.deepEqual(kinds("I use my imagination here."), []);
});

test("a key that is pressed after Ctrl is a shortcut without a plus, and a Swedish warning is a mistake", () => {
  const kinds = (line: string) => extract(talk(line)).items.map((i) => i.kind);
  assert.ok(kinds("Press Ctrl D to duplicate the lamp.").includes("shortcut"));
  assert.ok(kinds("Glöm inte att aldrig sätta Rate över 50, det laggar.").includes("mistake"));
});

test("words that only make a question are not named as missing", () => {
  assert.deepEqual(notMentioned("Why must the shadow stay?", ["The shadow stays."]), []);
});
