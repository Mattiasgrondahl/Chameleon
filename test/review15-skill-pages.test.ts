// What the pages of the skill say about calls has to be what the calls take.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FRONT } from "../src/front/specs.js";
import { thingSchema } from "../src/video/clip.js";
import { compareSchema } from "../src/video/compare.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "skills", "design-inspector");
const page = (name: string): string => readFileSync(join(DIR, name), "utf8").replace(/\r\n/g, "\n");
const row = (name: string, first: string): string => page(name).split("\n").find((l) => l.startsWith(`| ${first} |`))!;

test("video.md: the tolerances of compare are told with their units", () => {
  const side = { video: "a.webm" };
  const spec = { version: 1, op: "compare", reference: side, current: side };
  assert.ok(!compareSchema.safeParse({ ...spec, tolerance: { distance: 3 } }).success);
  assert.ok(!compareSchema.safeParse({ ...spec, tolerance: { pixels: 10 } }).success);
  assert.ok(compareSchema.safeParse({ ...spec, tolerance: { timeMs: 80, distance: 0.04, shape: 0.1, pixels: 0.1 } }).success);
  assert.match(page("video.md"), /`tolerance: \{timeMs, distance, shape, pixels\}` \(ms, then shares 0 to 1, not px/);
});

test("video.md: hold is told as part of the result, not of the spec", () => {
  assert.match(row("video.md", "The camera, or an effect"), /Result `hold`/);
});

test("video.md: the box of a thing has its form, and the time bar of frame pictures is told", () => {
  const track = row("video.md", '"Copy this animation"');
  const keys = /box: \{([a-z,]+)\}/.exec(track)?.[1].split(",");
  assert.ok(keys, track);
  const box = Object.fromEntries(keys.map((k) => [k, 10]));
  assert.ok(thingSchema.safeParse({ id: "a", box, at: 0 }).success);
  assert.ok(!thingSchema.safeParse({ id: "a", box: [10, 10, 10, 10] }).success);
  assert.match(track, /room along the way/);
  assert.match(row("video.md", "To see moments"), /24px time bar/);
  assert.ok(page("video.md").length <= 5000, `${page("video.md").length} characters`);
});

test("parts.md: preview and why are told without a part file or an earlier result", () => {
  const try1 = [[{ selector: "#menu", property: "max-width", value: "960px" }]];
  assert.ok(FRONT.why.safeParse({ url: "http://localhost:5173/", selector: "#menu" }).success);
  assert.ok(FRONT.preview.safeParse({ url: "http://localhost:5173/", selector: "#menu", widths: [390, 800], tries: try1 }).success);
  assert.match(row("parts.md", "`why`"), /`\{ "url", "selector" \}` with no earlier result/);
  const preview = row("parts.md", "`preview`");
  for (const word of ['`{ "url", "tries" }`', '`"selector"`', '"widths"']) assert.ok(preview.includes(word), word);
});

test("parts.md: the limits of a trial are the ones the call has", () => {
  const change = { selector: "a", property: "color", value: "red" };
  const takes = (tries: number, entries: number) => FRONT.preview.safeParse({ url: "u", tries: Array(tries).fill(Array(entries).fill(change)) }).success;
  assert.deepEqual([takes(6, 6), takes(7, 1), takes(1, 7)], [true, false, false]);
  assert.match(page("parts.md"), /At most 6 `tries` of 6 entries each/);
  assert.match(page("parts.md"), /A `selector` beside `url` names exactly one element/);
});

test("parts.md: a part is named, not given as a path", () => {
  assert.ok(!FRONT.auto.safeParse({ part: "design-checks/plans.json" }).success);
  assert.ok(FRONT.auto.safeParse({ part: "plans" }).success);
  assert.match(row("parts.md", "`auto`"), /\{ "part": "<name>" \}.*not a path/);
});

test("checks.md: a pass that compared nothing is told", () => {
  assert.match(page("checks.md"), /`done: true` compared nothing/);
});

test("the pages point to the documents of the plugin from their own folder", () => {
  for (const [name, doc] of [["scenes.md", "SCENES.md"], ["checks.md", "CHECKS.md"]]) {
    const link = new RegExp(`\\]\\(([^)]*docs/${doc})\\)`).exec(page(name))?.[1];
    assert.ok(link, `${name} has no link to ${doc}`);
    assert.ok(existsSync(resolve(DIR, link)), link);
  }
});
