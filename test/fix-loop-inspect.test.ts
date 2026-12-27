import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { confineUrl } from "../src/confine.js";
import { suggestViewport } from "../src/discover.js";
import { assertLocalFileExists, normaliseUrl, pageKey, runInspection, tallReferenceWarning } from "../src/inspect.js";
import { redactText } from "../src/redact.js";
import { makePng } from "./helpers.js";

// Inputs of an inspection: reference size, local page paths, history identity, error text. No browser.

const dirs: string[] = [];
async function tempDir(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), name));
  dirs.push(dir);
  return dir;
}
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

test("bug 10: a design the size of one phone screen is not called much taller than a screen", () => {
  for (const [width, height] of [[390, 844], [375, 812], [375, 667], [393, 852], [412, 915], [360, 640], [440, 956]]) {
    assert.equal(tallReferenceWarning({ width, height }, { url: "http://x/" }), undefined, `${width}x${height}`);
    assert.equal(suggestViewport(width, height).suggestedViewport.fullPage, false, "find_inputs says the same");
  }
  for (const [width, height] of [[768, 1024], [1024, 1366], [1440, 900], [600, 1024], [712, 1138], [800, 1280]]) {
    assert.equal(tallReferenceWarning({ width, height }, { url: "http://x/" }), undefined, `${width}x${height}`);
  }
  for (const [width, height] of [[390, 1200], [390, 2400], [1440, 3200], [600, 1100], [800, 1500], [480, 1024]]) {
    assert.match(tallReferenceWarning({ width, height }, { url: "http://x/" }) ?? "", /much taller than a screen/, `${width}x${height}`);
  }
});

test("bug 12: a local page path keeps its ?query, #anchor or #/route", async () => {
  const dir = await tempDir("di-fix-loop-url-");
  const file = join(dir, "app.html");
  await writeFile(file, "<!doctype html><p>x</p>");
  const href = pathToFileURL(file).href;
  for (const suffix of ["#/settings", "?state=open", "#top", "?a=1#/b"]) {
    assert.equal(normaliseUrl(`app.html${suffix}`, dir), href + suffix, `relative ${suffix}`);
    assert.equal(normaliseUrl(file + suffix, "/elsewhere"), href + suffix, `absolute ${suffix}`);
    assert.doesNotThrow(() => assertLocalFileExists(normaliseUrl(file + suffix, dir)));
  }
  assert.equal(normaliseUrl("localhost:3000/page.html#x", dir), "localhost:3000/page.html#x", "scheme-like input is left alone");
});

test("bug 12: # is a legal character in file and folder names", async () => {
  const dir = await tempDir("di-fix-loop-hash-");
  await writeFile(join(dir, "a.html"), "");
  await writeFile(join(dir, "a.html#b.html"), "");
  await mkdir(join(dir, "c#proj"));
  await mkdir(join(dir, "c"));
  await writeFile(join(dir, "c#proj", "p.html"), "");
  assert.equal(normaliseUrl("a.html#b.html", dir), pathToFileURL(join(dir, "a.html#b.html")).href, "an existing file wins");
  assert.equal(normaliseUrl("c#proj/p.html#/x", dir), `${pathToFileURL(join(dir, "c#proj", "p.html")).href}#/x`);
  assert.equal(normaliseUrl("c#proj/nope.html", dir), pathToFileURL(join(dir, "c#proj", "nope.html")).href);
});

test("a page path of thousands of # characters is refused at once", async () => {
  const dir = await tempDir("di-fix-loop-long-");
  await writeFile(join(dir, "app.html"), "");
  const start = Date.now();
  assert.throws(() => confineUrl(`../a/${"#".repeat(20_000)}`, { baseDir: dir }), /outside the project folder/);
  normaliseUrl(`a/${"?".repeat(20_000)}`, dir);
  // One file lookup per character took about 25 seconds and blocked the MCP server.
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
  const long = `#/x?${"#".repeat(500)}`;
  assert.equal(normaliseUrl(`app.html${long}`, dir), pathToFileURL(join(dir, "app.html")).href + long, "a long suffix is kept");
});

test("bug 12: the error for a missing page does not repeat its query or fragment", async () => {
  const dir = await tempDir("di-fix-loop-missing-");
  for (const raw of ["nope.html?token=s3cret", join(dir, "nope.html?token=s3cret"), "nope.html#s3cret"]) {
    assert.throws(
      () => assertLocalFileExists(normaliseUrl(raw, dir)),
      (e: Error) => /nope\.html does not exist/.test(e.message) && !e.message.includes("s3cret"),
      raw,
    );
  }
});

test("bug 12: confineUrl checks the file without its suffix and keeps the suffix", async () => {
  const root = await tempDir("di-fix-loop-confine-");
  const baseDir = join(root, "project");
  await mkdir(baseDir);
  await writeFile(join(baseDir, "app.html"), "");
  await writeFile(join(baseDir, ".env"), "KEY=1");
  await writeFile(join(root, "outside.html"), "");
  const opts = { baseDir, denySensitive: true, restrictHosts: true };
  for (const suffix of ["#/settings", "?state=open"]) {
    const out = confineUrl(`app.html${suffix}`, opts);
    assert.ok(out.startsWith("file:///") && out.endsWith(`/app.html${suffix}`), out);
    assert.equal(confineUrl(join(baseDir, "app.html") + suffix, opts), out);
  }
  assert.throws(() => confineUrl("../outside.html#/x", opts), /outside the project folder/);
  assert.throws(() => confineUrl(`${join(root, "outside.html")}?x=1`, opts), /outside the project folder/);
  assert.throws(() => confineUrl("missing/../../nope.html#app.html", opts), /outside the project folder/);
  assert.throws(() => confineUrl(".env#x.html", opts), /usually hold secrets/);
  assert.throws(() => confineUrl("\\\\server\\share\\a.html#x", opts), /UNC/);
});

test("bug 14: on Windows another letter case of the same path is the same task", { skip: process.platform !== "win32" }, async () => {
  const dir = await tempDir("di-fix-loop-case-");
  await writeFile(join(dir, "design.png"), await makePng(60, 40));
  await writeFile(join(dir, "shot.png"), await makePng(60, 40, [{ x: 5, y: 5, width: 30, height: 20, color: "#c00000" }]));
  const run = (baseDir: string, reference: string, maxIterations?: number) =>
    runInspection({ baseDir, reference, current: "shot.png", outDir: join(dir, "out"), maxIterations });
  const upper = dir[0].toUpperCase() + dir.slice(1);
  const lower = dir[0].toLowerCase() + dir.slice(1);
  assert.equal((await run(upper, "design.png", 4)).progress.iteration, 1);
  const second = (await run(lower, "Design.PNG")).progress;
  assert.equal(second.iteration, 2, second.reason);
  assert.equal(second.maxIterations, 4);
  assert.equal(pageKey("file:///C:/site/Page.html#/A"), pageKey("file:///c:/Site/page.html#/A"));
  assert.notEqual(pageKey("file:///C:/site/page.html#/A"), pageKey("file:///C:/site/page.html#/a"), "a route is not a path");
});

test("bug 14: http pages stay case-sensitive", () => {
  assert.notEqual(pageKey("http://localhost:3000/Page"), pageKey("http://localhost:3000/page"));
});

test("bug 19: a Windows path with @2x in it stays whole in an error message", () => {
  for (const s of [
    "Reference image C:\\proj\\home@2x.png could not be read",
    'Reference image "C:\\proj\\home@2x.png" is not a PNG',
    "at C:\\p\\.pnpm\\sharp@0.33\\x.js",
  ]) {
    assert.equal(redactText(s), s);
  }
});

test("bug 19: credentials with a backslash are still removed", () => {
  for (const s of ["user:se\\cret@host/x", "DOM\\user:secret@host", 'Refused "user:secret@localhost": no', "c:secret@host"]) {
    const shown = redactText(s);
    assert.ok(!/se\\?cret/.test(shown) && shown.includes("…@"), shown);
  }
});
