// Captions as they really come: curly apostrophes, "approx." and "e.g.", a decimal comma, a range whose end has
// another unit. And a local file whose name begins like a web address.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { extract, onlyValue, otherAmount, words } from "../src/video/knowledge.js";
import { parseTranscript } from "../src/video/transcript.js";

const srt = (said: readonly string[]) => said.map((p, i) => `${i + 1}\n00:00:${String(i * 4).padStart(2, "0")},000 --> 00:00:${String(i * 4 + 3).padStart(2, "0")},900\n${p}\n`).join("\n");
const items = (...said: string[]) => extract(parseTranscript(srt(said), "said.srt")).items;
const values = (...said: string[]) => items(...said).flatMap((i) => (i.value ? [`${i.name}: ${i.value}`] : []));
const kinds = (...said: string[]) => items(...said).map((i) => i.kind);

test("a curly apostrophe reads like a straight one: a warning is no value to set", () => {
  const said = ["Don't use #FF0000 for the background colour.", "Don't click Apply yet.", "You'll need Blender.", "It doesn't work with alpha."];
  const curly = said.map((s) => s.replaceAll("'", "’"));
  assert.deepEqual(values(curly[0]), []);
  assert.deepEqual(kinds(curly[0]), ["mistake"]);
  assert.deepEqual(kinds(...curly), kinds(...said));
});

test("a button and a wall are no keys, and \"e.g.\" is no code", () => {
  assert.ok(!kinds("If you hit a wall, start again.", "When you press a button the menu opens.", "That gives you more control and a cleaner result.").includes("shortcut"));
  assert.ok(kinds("Press A to select everything.").includes("shortcut"));
  assert.ok(!kinds("Use a warm colour, e.g. orange.", "Make the edges soft, i.e. blurry.").includes("code"));
});

test("a value behind \"approx.\", with a decimal comma, or as a range over two units is kept", () => {
  assert.match(values("Set the radius to approx. 12 px.").join(), /radius: .*12 px/);
  assert.match(values("The duration should be 800 ms to 1.2 s.").join(), /duration: .*800 ms.*1\.2 s/);
  assert.match(values("The fade takes 1,5 s and 200 ms.").join(), /1\.7 s/);
});

test("one number is not the same as two, and a speed is the same thing as speeds", () => {
  assert.equal(onlyValue("how long is the fade", [], ["Use 200 or 400 ms.", "The popup waits 900 ms."]), undefined);
  assert.equal(otherAmount("24 x 24 px", "48 px"), true);
  assert.equal(new Set(words("speed speeds")).size, 1);
  assert.notEqual(words("speed")[0], "sp");
});

test("a file on this computer may be called youtube", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-video-name-"));
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => join(dir, p), pageUrl: (u) => u };
  const look = (video: string) => runCheck(ctx, "video", { version: 1, op: "look", private: true, video }).then((r) => JSON.stringify(r), (e: Error) => e.message);
  try {
    assert.doesNotMatch(await look("youtube-intro.webm"), /fetches nothing|address/);
    for (const link of ["youtube.com/watch?v=abc", "youtu.be/abc", "www.example.com/a.mp4", "https://example.com/a.mp4"]) assert.match(await look(link), /address|link|fetch/i, link);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  }
});
