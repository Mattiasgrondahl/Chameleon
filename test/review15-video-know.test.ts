// A question whose answer the video has, though no word of the question stands next to it.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { noWayOfItsOwn } from "../src/video/index.js";
import { notMentioned, onlyValue } from "../src/video/knowledge.js";

let dir: string;
let ctx: CheckContext;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-video-ask-"));
  ctx = { baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => join(dir, p), pageUrl: (u) => u };
});
after(() => rm(dir, { recursive: true, force: true }));

const ask = async (said: readonly string[], question: string) => {
  await writeFile(join(dir, "said.srt"), said.map((p, i) => `${i + 1}\n00:00:${String(i * 4).padStart(2, "0")},000 --> 00:00:${String(i * 4 + 3).padStart(2, "0")},900\n${p}\n`).join("\n"));
  const r = await runCheck(ctx, "video", { version: 1, op: "ask", transcript: "said.srt", private: true, question });
  assert.ok(JSON.stringify(r).length <= 2270);
  return { ...r, found: r.details.found as { value?: string; said?: string; text?: string; likely?: boolean; basis: string }[] };
};

test("the one time a video gives is listed as likely, and stays a claim that is not known to be meant", async () => {
  const said = ["In this video we slide a small card in when a ticket is saved.", "Set the duration to 600 milliseconds and use ease out so it slows down at the end.", "Never animate the left property, use transform instead."];
  for (const question of ["how long does the card take", "how long does it take", "how long is the slide"]) {
    const r = await ask(said, question);
    assert.equal(r.verdict, "unknown", question);
    assert.match(r.headline, /one time only, 600 ms.*not known/, question);
    assert.deepEqual([r.found[0].value, r.found[0].likely, r.found[0].basis], ["duration: 600 ms", true, "claimed"], question);
    assert.doesNotMatch(r.notes.join(" "), /Not mentioned: long/, question);
  }
  // A time that no setting was read from is one as well.
  const scaled = await ask(["We build a dialog.", "The dialog scales from 0.9 to 1 in 250 milliseconds."], "how long does the dialog take to open");
  assert.match(scaled.headline, /one time only, 250 ms/);
  assert.equal(scaled.found[0].likely, true);
  const wide = await ask(["Let's animate a side menu.", "Slide it in from the left with a width of 280 pixels."], "how wide is the menu");
  assert.equal(wide.found[0].value, "width: 280 px");
  assert.match((await ask(["This is a button click.", "Set the volume to minus 12 decibels."], "how loud should it be")).headline, /-12 db/);
});

test("with a second time, a rough one, a delay or somebody else's, there is no only one", async () => {
  const card = "The card slides in.";
  for (const said of [
    ["Set the duration to 600 milliseconds.", "Then wait 2 seconds."],
    ["Set the duration to 600 milliseconds.", "Let it dry for a few days."],
    ["Set the delay to 80 milliseconds."],
    ["My friend uses 3 seconds."],
    ["Never wait 5 seconds."],
  ]) assert.ok(!(await ask([...said, card], "how long does the card take")).found.some((f) => f.likely), said.join(" "));
  assert.equal(onlyValue("how high does it hang", [{ name: "glow radius", value: "40 px" }], ["Set the glow radius to 40 pixels."]), undefined);
  assert.equal(onlyValue("how many cards are there", [{ name: "count", value: "3" }], ["Set the count to 3."]), undefined);
  assert.equal(onlyValue("how strong is the blur", [{ name: "opacity", value: "40%" }], ["Set the opacity to 40%."]), undefined);
  assert.equal(onlyValue("how long is it", [], []), undefined);
  assert.equal(onlyValue("what colour is it", [{ name: "duration", value: "2 s" }], ["Set the duration to 2 seconds."]), undefined);
});

test("a distance is not a size, the software is named when asked for, and a word that only asks is not reported missing", async () => {
  const said = ["We are making a bouncing ball in Blender.", "The ball falls 2 meters."];
  assert.equal((await ask(said, "how big is the ball")).verdict, "unknown");
  assert.equal((await ask(said, "how high does the ball fall")).verdict, "pass");
  assert.equal((await ask(said, "what software is this")).verdict, "pass");
  assert.ok(!(await ask(said, "how big is the ball")).found.some((f) => f.likely), "a way gone is not listed as the one size");
  // A number that is not the way gone still answers, though something moves in the same sentence.
  assert.equal((await ask(["The card grows to 300 pixels as it slides in."], "how big is the card")).verdict, "pass");
  assert.equal(onlyValue("how long is it", [], ["1 ".repeat(200) + "seconds"]), undefined, "a long row of numbers is no one value");
  assert.deepEqual(notMentioned("how long does it take", ["Set the duration to 2 seconds."]), []);
});

test("a box with no way of its own is told to be drawn larger", () => {
  assert.match(noWayOfItsOwn("card"), /box of card .*no way of its own.*larger box that leaves room for the movement.*time of the change/);
});
