import assert from "node:assert/strict";
import { test } from "node:test";
import { extract, sentences } from "../src/video/knowledge.js";
import { parseTranscript } from "../src/video/transcript.js";

const items = (text: string) => extract(parseTranscript(text, "a.txt")).items;
const values = (text: string) => items(text).flatMap((i) => (i.value ? [`${i.name}: ${i.value}`] : []));
const kinds = (text: string) => items(text).map((i) => i.kind);
const cues = (...said: string[]) => said.map((s, i) => `00:00:0${i},000 --> 00:00:0${i + 1},000\n${s}`).join("\n\n");

test("many lines of noise under one time are read in no time", () => {
  let text = "";
  for (let i = 0; i < 2000; i++) text += `${Math.floor(i / 60)}:${String(i % 60).padStart(2, "0")}\nword\n`;
  text += `999:00\n${"[Music]\n".repeat(3990)}`;
  const from = Date.now();
  assert.equal(parseTranscript(text, "a.txt").kind, "timed-text");
  assert.ok(Date.now() - from < 5000, `${Date.now() - from} ms`);
});

test("a colour that is named behind its code does not name the next one", () => {
  assert.deepEqual(values("Use #fff for the text and #000 for the background."), ["text: #FFFFFF", "background: #000000"]);
  assert.deepEqual(values("Add a #fff border and a #000 shadow."), ["border: #FFFFFF", "shadow: #000000"]);
  assert.deepEqual(values("Set the background to #000 text to #fff."), ["background: #000000", "text: #FFFFFF"]);
});

test("a damaged cue is told, also with spaces in its time or behind its number", () => {
  const t = parseTranscript("00:00:01, 000 --> 00:00:02,000\nhello\n\n00:00:03,000 --> 00:00:04,000\nbye", "a.srt");
  assert.match(t.warnings.join(" "), /1 cue was damaged/);
  assert.throws(() => parseTranscript("1 00:00:01,000 --> 00:00:02,000\nhello", "a.srt"), /damaged/);
  assert.deepEqual(parseTranscript(cues("go from 1.5 --> 2.5 here"), "a.srt").segments.map((s) => s.text), ["go from 1.5 --> 2.5 here"]);
});

test("an amount goes on in the next caption", () => {
  for (const [first, next] of [["rotate it 90 degrees", "around the z axis"], ["move it 2 studs", "above the floor"], ["make it 4 pixels", "thinner"]]) {
    assert.deepEqual(sentences(parseTranscript(cues(first, next), "a.srt")).map((s) => s.text), [`${first} ${next}`]);
  }
});

test("the key A before a place, and a version with a point", () => {
  assert.ok(kinds("Press A on your keyboard to select everything.").includes("shortcut"));
  assert.ok(!kinds("Press a button on the panel.").includes("shortcut"));
  assert.ok(kinds("Before you start, in Blender 4.2, install the add-on.").includes("prerequisite"));
});
