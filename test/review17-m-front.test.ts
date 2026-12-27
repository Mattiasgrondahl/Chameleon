// Ordinary file names in other languages are listed, the help stays in columns when its commands are long,
// and a ";" inside a value of --try stays in the value.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { declarations } from "../src/front/specs.js";
import { hidesText } from "../src/mcp.js";

const ROOT = join(import.meta.dirname, "..");
const TSX = import.meta.resolve("tsx");

test("a file name with the marks of its language or an emoji is not taken for a hidden one", () => {
  const usual = [
    "home.png",
    "heart \u2764\uFE0F.png",
    "family \u{1F468}\u200D\u{1F469}\u200D\u{1F467}.png",
    "\u2764\uFE0F\u200D\u{1F525}.png",
    "key 1\uFE0F\u20E3.png",
    "flag \u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}.png",
    "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645.png",
    "\u0915\u094D\u200D\u0937.png",
    "\u05E9\u05DC\u05D5\u05DD\u200F.png",
    "\u200F\u05E9\u05DC\u05D5\u05DD.png",
  ];
  for (const name of usual) assert.equal(hidesText(name), false, JSON.stringify(name));
  const hidden = [
    "home\u202Egnp.design.png",
    "home\u200B.png",
    "home\u2066x\u2069.png",
    "a\u2028b.png",
    // Several in a row, and tag letters, can spell what nobody sees.
    "a\u200C\u200D\u200C\u200Cb.png",
    "a\uFE0F\uFE0Fb.png",
    // One between any two Latin letters or digits spells just as well, or turns the order around.
    "i\u200Cg\u200Dn\u200Eo.png",
    "inv\u200F123-456.png",
    "123\u200F-456.png",
    "a\uFE0Fb.png",
    "a\u{E0069}\u{E0067}\u{E006E}.png",
    "\u{1F3F4}\u{E0067}\u{E0062}\u{E0078}\u{E0079}\u{E007A}\u{E007F}.png",
  ];
  for (const name of hidden) assert.equal(hidesText(name), true, JSON.stringify(name));
});

test("a \";\" between quotes or brackets does not end a declaration", () => {
  assert.deepEqual(declarations(' background: url("data:image/png;base64,AA"); color: red ').map((d) => d.trim()), ['background: url("data:image/png;base64,AA")', "color: red"]);
});

test("started under a long path, each explanation of --help stands under its command", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-review17-front-"));
  try {
    const installed = join(dir, "plug in", "cli.js");
    await mkdir(join(dir, "plug in"));
    await writeFile(join(dir, "plug in", "package.json"), '{"type":"module"}');
    await writeFile(installed, `await import(${JSON.stringify(pathToFileURL(join(ROOT, "src", "cli.ts")).href)});\n`);
    const env: Record<string, string | undefined> = { ...process.env, PATH: "" };
    delete env.Path;
    const help = (script: string) => new Promise<string>((done, fail) => execFile(process.execPath, ["--import", TSX, script, "--help"], { cwd: dir, env, timeout: 120_000 }, (e, out) => (e ? fail(e) : done(out))));
    const [long, short] = await Promise.all([help(installed), help(join(ROOT, "src", "cli.ts"))]);
    const commands = (text: string) => text.slice(0, text.indexOf("Options of inspect")).split("\n");
    // No explanation follows its command on one line, and all of them start in one column.
    assert.ok(!commands(long).some((l) => /^ {2}node .* {2,}\S/.test(l)), long);
    assert.deepEqual([...new Set(commands(long).filter((l) => /^ {3}/.test(l)).map((l) => /^ */.exec(l)![0].length))], [6], long);
    assert.match(long, /^ {2}node "[^"]*cli\.js"\n {6}Show a short menu$/m);
    assert.match(long, /^ {2}node "[^"]*cli\.js" demo\n {6}See it work on a sample page$/m);
    // Under its own short name the help keeps its two columns.
    assert.match(short, /^ {2}design-inspector demo {5}See it work on a sample page$/m);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  }
});
