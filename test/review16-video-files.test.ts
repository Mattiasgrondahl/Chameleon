// Transcripts and drafts as files bring them: an arrow in what is said, long pieces without full stops, letters of
// another code page, names with brackets. And what is remembered: looking through it is no use of it.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { claimedSteps } from "../src/video/drafts.js";
import { parseTranscript, readTranscript } from "../src/video/transcript.js";

let dir: string;
before(async () => void (dir = await mkdtemp(join(tmpdir(), "di-video-files-"))));
after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
const all = (t: { segments: { text: string }[] }) => t.segments.map((s) => s.text).join(" ");

test("an arrow in what somebody says is no time of a caption", () => {
  const typed = parseTranscript("0:05 Choose File --> Export\n0:12 Set the scale to 2\n0:20 Click on Save\n", "said.txt");
  assert.equal(typed.segments.length, 3, JSON.stringify(typed));
  assert.match(typed.segments[0].text, /Choose File --> Export/);
  const srt = parseTranscript("1\n00:00:01,000 --> 00:00:04,000\nChoose File --> Export\n\n2\n00:00:05,000 --> 00:00:08,000\nSet the scale to 2\n", "said.srt");
  assert.equal(srt.segments.length, 2, JSON.stringify(srt));
  assert.match(srt.segments[0].text, /File --> Export/);
  // A damaged time is still one, and is told.
  assert.ok(parseTranscript("1\n00:00:01,000 --> 00:0x:04\nLost words\n\n2\n00:00:05,000 --> 00:00:08,000\nKept words\n", "said.srt").warnings.length);
});

test("nothing of a long piece without full stops is lost", () => {
  const words = Array.from({ length: 700 }, (_, i) => `word${i}`).join(" ");
  assert.equal(all(parseTranscript(words, "said.txt")), words);
  const timed = parseTranscript(`0:00 ${words}\n1:00 the end of it\n`, "said.txt");
  assert.ok(all(timed).startsWith(words), all(timed).slice(-80));
  assert.ok(timed.segments.every((s) => s.text.length <= 600));
  assert.equal(timed.segments[0].start, 0);
});

test("a transcript in another code page says that letters could not be read", async () => {
  await writeFile(join(dir, "old.txt"), Buffer.from("S\xe4tt radien till 12 px.\nDet \xe4r allt.\n", "latin1"));
  await writeFile(join(dir, "new.txt"), "Sätt radien till 12 px.\nDet är allt.\n");
  const ctx = { baseDir: dir, outDir: dir, readPath: (p: string) => join(dir, p), pageUrl: (u: string) => u };
  assert.match((await readTranscript(ctx, "old.txt")).warnings.join(" "), /not saved as UTF-8/);
  assert.doesNotMatch((await readTranscript(ctx, "new.txt")).warnings.join(" "), /UTF-8/);
});

test("a step that was only said counts as that, whatever stands in the name of its video", () => {
  const draft = (name: string) => `# x\n\n## Workflow\n\n1. Set the scale to 2 [claimed; ${name} 0:12]\n2. Save it [verified, bake; ${name}]\n\n## Limits\n`;
  assert.equal(claimedSteps(draft("Lesson one")), 1);
  assert.equal(claimedSteps(draft("Lesson one [dQw4w9Wg].webm")), 1);
});

test("the oldest measurement stays the oldest when all are looked through", async () => {
  const { findAnalysis } = await import("../src/video/store.js");
  const root = join(dir, "store");
  await mkdir(join(root, "analyses"), { recursive: true });
  const old = join(root, "analyses", `${"a".repeat(32)}.json`);
  await writeFile(old, JSON.stringify({ digest: "0", analysis: { version: 0 } }));
  const then = new Date(Date.now() - 50 * 86_400_000);
  await utimes(old, then, then);
  await findAnalysis(root, "f".repeat(64)).catch(() => undefined);
  assert.ok(Date.now() - (await stat(old)).mtimeMs > 40 * 86_400_000);
});
