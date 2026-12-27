// The command line refuses every option a command does not use, names files and folders for what they are,
// and prints commands that can be typed. The server leaves out names with hidden characters.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import sharp from "sharp";
import { assertName, readJson } from "../src/checks/baseline.js";
import { specFrom } from "../src/front/cli.js";
import { nameSchema } from "../src/front/play.js";
import { typedReply } from "../src/front/specs.js";

const ROOT = join(import.meta.dirname, "..");
const TSX = import.meta.resolve("tsx");
let dir: string;
/** Stands where dist/cli.js of an installed plugin stands, in a folder with a space in its name. */
let installed: string;
let env: Record<string, string>;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-review16-server-"));
  installed = join(dir, "plug in", "cli.js");
  await mkdir(join(dir, "plug in"));
  await writeFile(join(dir, "plug in", "package.json"), '{"type":"module"}');
  await writeFile(installed, `await import(${JSON.stringify(pathToFileURL(join(ROOT, "src", "cli.ts")).href)});\n`);
  await mkdir(join(dir, "Üb erung"));
  await mkdir(join(dir, "a folder.json"));
  await writeFile(join(dir, "Üb erung", "index.html"), "<!doctype html>");
  env = { ...(process.env as Record<string, string>), DESIGN_INSPECTOR_BASE_DIR: dir, PATH: "" };
  delete env.Path;
});
after(async () => rm(dir, { recursive: true, force: true, maxRetries: 4 }));

const cli = (args: string[], script = join(ROOT, "src", "cli.ts")) =>
  new Promise<{ code: number; out: string; err: string }>((done) => {
    // A command that starts the server after all must not wait for input, or for ever.
    execFile(process.execPath, ["--import", TSX, script, ...args], { cwd: dir, env, timeout: 120_000 }, (e, out, err) => done({ code: Number(e?.code ?? 0), out, err })).stdin?.end();
  });

test("an option a command does not use is refused by its name", async () => {
  const two = ["compare", "--reference", "a.png", "--current", "a.png"];
  const cases: [string[], RegExp][] = [
    [[...two, "--url", "nothere.html"], /--url does nothing with compare\./],
    [[...two, "--full-page"], /--full-page does nothing with compare\./],
    [[...two, "--color-scheme", "dark"], /--color-scheme does nothing with compare\./],
    [[...two, "--width", "800"], /--width does nothing with compare\./],
    [["inspect", "--reference", "a.png", "--url", "x.html", "--current", "a.png"], /--current does nothing with inspect\./],
    [["doctor", "--url", "nothere.html"], /--url does nothing with doctor\./],
    [["mcp", "--reset"], /--reset does nothing with mcp\./],
    [["demo", "--strict"], /--strict does nothing with demo\./],
    [["help", "check", "--json"], /--json does nothing with help check\./],
    [["help", "phones", "--browser", "chrome"], /--browser does nothing with help\./],
    [["check", "regions", "s.json", "--browser", "chrome"], /--browser does nothing with check regions\./],
    [["check", "video", "s.json", "--timeout", "5000"], /--timeout does nothing with check video\./],
    [["video", "list", "--strict"], /--strict does nothing with video list\./],
    [["rewind", "forget", "c.json", "--summary", "s.md"], /--summary does nothing with rewind forget\./],
  ];
  await Promise.all(cases.map(async ([args, said]) => {
    const r = await cli(args);
    assert.equal(r.code, 2, `${args.join(" ")}: ${r.out}${r.err}`);
    assert.match(r.err, said, args.join(" "));
  }));
});
test("the options a command does use are taken", async () => {
  const taken: string[][] = [
    ["compare", "--reference", "none.png", "--current", "none.png", "--mask", "0,0,5,5", "--threshold", "0.1", "--reset", "--fail-on", "low", "--summary", "s.md", "--reference-scale", "2", "--max-iterations", "2"],
    ["check", "lock", "none.json", "--browser", "chrome", "--timeout", "5000", "--wait", "1", "--strict"],
    ["video", "list", "--json"],
    ["debug", "--reference", "none.png", "--url", "none.html", "--full-page", "--mask", "0,0,5,5"],
  ];
  for (const args of taken) assert.doesNotMatch((await cli(args)).err, /does nothing with/, args.join(" "));
});

const words = (w: string): string => {
  try {
    specFrom("auto", [w], {}, dir);
    return "";
  } catch (err) {
    return (err as Error).message;
  }
};

test("a name with a space that is there is not taken for a wish", () => {
  assert.match(words("Üb erung"), /is a folder\. Name an HTML file in it: design-inspector check --page "Üb erung.index\.html"/);
  assert.match(words("a folder.json"), /is a folder\. Name an HTML file in it\./);
  assert.match(words("why is it cut off"), /For a wish in your own words: design-inspector help "why is it cut off"/);
  // A sentence with a slash may be either, so both are answered.
  assert.match(words("why is the and/or button cut"), /There is no file "why is the and\/or button cut" here\. For a wish in your own words: /);
});
test("an empty list says that a value is needed", () => {
  for (const flag of ["widths", "states"]) {
    for (const empty of ["", " , "]) assert.throws(() => specFrom(flag === "widths" ? "auto" : "chaos", [], { [flag]: [empty] }, dir), new RegExp(`--${flag}: it needs a value\\.`));
  }
});
test("an empty value of a text option is said the same way", async () => {
  const r = await cli(["check", "Üb erung/index.html", "--selector", ""]);
  assert.equal(r.code, 2);
  assert.match(r.err, /--selector: it needs a value\./);
});

test("a folder given as a spec file is called a folder", async () => {
  await assert.rejects(readJson(join(dir, "a folder.json"), "Spec"), /Spec .* is a folder, not a file\./);
  await assert.rejects(readJson(join(dir, "none.json"), "Spec"), /does not exist\./);
});

test("a name that is only too long is told the length", () => {
  const long = "a-".repeat(36);
  assert.match(nameSchema.safeParse(long).error!.issues[0].message, /at most 60 characters/);
  assert.equal(nameSchema.safeParse("My Menu").error!.issues[0].message, "small letters, digits and dashes");
  assert.throws(() => assertName(long), /at most 60 characters\./);
});

test("a command put into a printed JSON reply leaves it readable", async () => {
  const { withProgram } = await import("../src/front/specs.js");
  const named = 'node "C:/a b/cli.js"';
  const printed = withProgram(JSON.stringify({ say: "Run: design-inspector check --again" }), named);
  assert.equal((JSON.parse(printed) as { say: string }).say, `Run: ${named} check --again`);
  assert.equal(withProgram("Run: design-inspector check --again", named), `Run: ${named} check --again`);
});
test("installed as a plugin, --help, the menu and --json name a command that runs", async () => {
  const file = installed.replaceAll("\\", "/");
  const [help, menu, asked] = await Promise.all([cli(["--help"], installed), cli(["--json"], installed), cli(["help", "does it break on phones", "--json"], installed)]);
  assert.ok(help.out.includes(`node "plug in/cli.js" demo`) || help.out.includes(`node "${file}" demo`), help.out);
  assert.doesNotMatch(help.out, /^ {2}design-inspector /m);
  for (const r of [menu, asked]) {
    assert.doesNotThrow(() => JSON.parse(r.out), r.out);
    assert.doesNotMatch(r.out, /design-inspector (check|demo|why|help)/);
  }
});

test("a reply that was long already keeps all it had", () => {
  const long = `node "C:/Users/${"a".repeat(60)}/dist/cli.js"`;
  const reply = { headline: "Learned.", problems: [], details: { items: Array.from({ length: 40 }, (_, i) => `item ${i} ${"x".repeat(50)}`) }, notes: ["Remove it: design-inspector video forget vid-1"], file: "check-video.json" };
  const out = typedReply(reply, long) as typeof reply & { commands: string };
  assert.deepEqual(out.details, reply.details);
  assert.ok(out.commands.includes(long));
});
test("where a reply has to be shortened, what is left out is counted once", () => {
  const long = `node "C:/Users/${"a".repeat(80)}/dist/cli.js"`;
  const reply = {
    headline: "To allow it, run: design-inspector allow card", file: "check-auto.json",
    problems: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, detail: "x".repeat(300) })),
    notes: ["3 more findings are in check-auto.json."], details: { show: ["one", "two", "three", "four"] },
  };
  assert.ok(JSON.stringify(reply).length <= 2_270);
  const out = typedReply(reply, long) as typeof reply & { moreInFile?: number };
  assert.ok(JSON.stringify(out).length <= 2_270, String(JSON.stringify(out).length));
  assert.equal(out.moreInFile, undefined);
  assert.deepEqual(out.notes, [`${3 + 5 - out.problems.length} more findings are in check-auto.json.`]);
});

test("find_inputs leaves out a name with characters that cannot be seen, and says so", async () => {
  const png = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#336699" } }).png().toBuffer();
  await mkdir(join(dir, "designs"));
  await writeFile(join(dir, "designs", "home.png"), png);
  await writeFile(join(dir, "designs", "home\u202Egnp.design.png"), png);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", TSX, join(ROOT, "src", "cli.ts"), "mcp"], cwd: dir, env, stderr: "ignore" }), { timeout: 240_000 });
  try {
    // A tool without arguments is called without any: that stays allowed.
    const r = (await client.callTool({ name: "find_inputs" }, undefined, { timeout: 240_000 })) as { isError?: boolean; content: { text: string }[] };
    assert.ok(!r.isError, r.content[0].text);
    assert.doesNotMatch(r.content[0].text, /\u202E/);
    const reply = JSON.parse(r.content[0].text) as { images: { path: string }[]; imagesLeftOut: string };
    assert.deepEqual(reply.images.map((i) => i.path.replaceAll("\\", "/")), ["designs/home.png"]);
    assert.match(reply.imagesLeftOut, /^1 with characters in the name that cannot be seen\. Rename it\.$/);
  } finally {
    await client.close();
  }
});
