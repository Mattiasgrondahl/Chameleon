import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { rm } from "node:fs/promises";
import { confinePath, confineUrl } from "../src/confine.js";

// The long name: a Windows account can have a short one (RUNNER~1) in its temporary folder.
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "di-confine-")));
const base = join(root, "project");
const outside = join(root, "outside");
mkdirSync(join(base, "sub"), { recursive: true });
mkdirSync(outside);
writeFileSync(join(base, "a.png"), "x");
writeFileSync(join(outside, "secret.png"), "x");
const saved = process.env.DESIGN_INSPECTOR_ALLOW_PATHS;
delete process.env.DESIGN_INSPECTOR_ALLOW_PATHS;
after(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
  if (saved === undefined) delete process.env.DESIGN_INSPECTOR_ALLOW_PATHS;
  else process.env.DESIGN_INSPECTOR_ALLOW_PATHS = saved;
});

test("allows files inside base, relative and absolute, even if missing", () => {
  assert.equal(confinePath("a.png", { baseDir: base }), join(base, "a.png"));
  assert.equal(confinePath(join(base, "sub", "new.png"), { baseDir: base }), join(base, "sub", "new.png"));
});

test(".. traversal is refused with a hint", () => {
  assert.throws(() => confinePath("../outside/secret.png", { baseDir: base }), /outside the project folder.*DESIGN_INSPECTOR_ALLOW_PATHS/s);
  assert.throws(() => confinePath("sub/../../outside/secret.png", { baseDir: base }), /Refused/);
});

test("a sibling folder with the same name prefix is outside", () => {
  mkdirSync(join(root, "project-evil"), { recursive: true });
  assert.throws(() => confinePath(join(root, "project-evil", "x.png"), { baseDir: base }), /Refused/);
});

test("symlink pointing out of base is refused", (t) => {
  try {
    symlinkSync(outside, join(base, "link"), process.platform === "win32" ? "junction" : "dir");
  } catch {
    return t.skip("cannot create symlink here");
  }
  assert.throws(() => confinePath("link/secret.png", { baseDir: base }), /Refused/);
});

test("names that Windows reads as another name are refused", { skip: process.platform === "win32" ? false : "Windows only" }, () => {
  mkdirSync(join(base, ".git"), { recursive: true });
  writeFileSync(join(base, ".env"), "KEY=1");
  writeFileSync(join(base, "page.html"), "<p>");
  const o = { baseDir: base, denySensitive: true };
  for (const p of [".env ", ".env .", ".env.", ".git./config", ".git /config", "site.pem.", "site.pem ", ".env::$DATA", "link./secret.png", "link /secret.png"]) {
    assert.throws(() => confinePath(p, o), /Refused/, p);
    assert.throws(() => confineUrl(pathToFileURL(base).href + "/" + p.replaceAll(" ", "%20"), o), /Refused/, p);
  }
  for (const p of ["page.html", "./page.html", "sub/../page.html"]) assert.equal(confinePath(p, o), join(base, "page.html"));
});

test("extraRoots and env var widen the allowed set", () => {
  const file = join(outside, "secret.png");
  assert.equal(confinePath(file, { baseDir: base, extraRoots: [outside] }), file);
  process.env.DESIGN_INSPECTOR_ALLOW_PATHS = ["/nonexistent-zzz", outside].join(delimiter);
  try {
    assert.equal(confinePath(file, { baseDir: base }), file);
  } finally {
    delete process.env.DESIGN_INSPECTOR_ALLOW_PATHS;
  }
});

test("UNC paths refused", () => {
  assert.throws(() => confinePath("\\\\server\\share\\a.png", { baseDir: base }), /UNC/);
  assert.throws(() => confinePath("//server/share/a.png", { baseDir: base }), /UNC/);
  assert.throws(() => confineUrl("\\\\server\\share\\a.png", { baseDir: base }), /UNC/);
});

test("file://host refused, localhost and empty host ok", () => {
  assert.throws(() => confineUrl("file://evil.example/share/a.png", { baseDir: base }), /host "evil.example"/);
  const ok = pathToFileURL(join(base, "a.png")).href;
  assert.equal(confineUrl(ok, { baseDir: base }), ok);
  const local = confineUrl(ok.replace("file:///", "file://localhost/"), { baseDir: base });
  assert.match(local, /^file:\/\/\/.*a\.png$/);
  assert.equal(local, ok);
});

test("file URL keeps query and hash, outside file URL refused", () => {
  const u = pathToFileURL(join(base, "a.png")).href + "?v=1#top";
  assert.equal(confineUrl(u, { baseDir: base }), u);
  assert.throws(() => confineUrl(pathToFileURL(join(outside, "secret.png")).href, { baseDir: base }), /Refused/);
});

test("http(s) untouched, other schemes refused, plain paths confined", () => {
  assert.equal(confineUrl("http://localhost:3000/x?y=1", { baseDir: base }), "http://localhost:3000/x?y=1");
  assert.equal(confineUrl("https://example.com", { baseDir: base }), "https://example.com");
  assert.throws(() => confineUrl("javascript:alert(1)", { baseDir: base }), /only http/);
  assert.throws(() => confineUrl("ftp://x/y", { baseDir: base }), /only http/);
  assert.equal(confineUrl("a.png", { baseDir: base }), join(base, "a.png"));
  assert.throws(() => confineUrl("../outside/secret.png", { baseDir: base }), /Refused/);
});

test("Windows drive letters are treated as paths, not URL schemes", { skip: process.platform !== "win32" }, () => {
  assert.equal(confineUrl(join(base, "a.png"), { baseDir: base }), join(base, "a.png"));
  const other = base.toUpperCase().startsWith("C:") ? "D:\\nope\\x.png" : "C:\\Windows\\win.ini";
  assert.throws(() => confineUrl(other, { baseDir: base }), /Refused/);
  // lower-case, forward-slash spelling of the same file still resolves inside base
  const alt = join(base, "a.png").replace(/\\/g, "/").toLowerCase();
  assert.equal(confinePath(alt, { baseDir: base }).toLowerCase(), join(base, "a.png").toLowerCase());
});

test("empty and NUL input refused", () => {
  assert.throws(() => confinePath("", { baseDir: base }), /empty/);
  assert.throws(() => confinePath("a\0.png", { baseDir: base }), /NUL/);
  assert.throws(() => confineUrl("  ", { baseDir: base }), /empty/);
});
