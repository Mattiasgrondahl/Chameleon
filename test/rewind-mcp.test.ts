// Visual Rewind through the real MCP server and the real command line: the same steps, the same
// answers, and what an agent may not do.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { EXAMPLE, lab, type Lab } from "./rewind-helpers.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const node = ["--import", pathToFileURL(join(root, "node_modules/tsx/dist/esm/index.mjs")).href, join(root, "src/cli.ts")];
let l: Lab;
let client: Client;
before(async () => {
  l = await lab();
  await copyFile(join(EXAMPLE, "component.json"), join(l.app, "component.json"));
  client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [...node, "mcp"], cwd: l.app, env: { ...(process.env as Record<string, string>), DESIGN_INSPECTOR_BASE_DIR: l.app, DESIGN_INSPECTOR_REWIND_DIR: l.store }, stderr: "ignore" }));
});
after(() => client.close());

interface Reply {
  size: number;
  text: string;
  error: boolean;
  json: { verdict: string; headline: string; problems?: { detail: string }[]; note: string } & Record<string, never>;
}
async function ask(spec: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<Reply> {
  const r = (await client.callTool({ name: "run_check", arguments: { check: "rewind", spec: { version: 1, file: "component.json", ...spec }, ...extra } })) as { isError?: boolean; content: { text: string }[] };
  const text = r.content[0].text;
  return { text, size: text.length, error: !!r.isError, json: r.isError ? (undefined as never) : (JSON.parse(text) as Reply["json"]) };
}
const cli = async (...args: string[]): Promise<{ code: number; out: string }> =>
  promisify(execFile)(process.execPath, [...node, "rewind", ...args], { cwd: l.app, env: { ...process.env, DESIGN_INSPECTOR_REWIND_DIR: l.store } }).then((r) => ({ code: 0, out: r.stdout }), (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: e.stdout + e.stderr }));
/** Estimated as everywhere in this project: 3.5 characters a token. */
const tokens = (r: Reply) => Math.round(r.size / 3.5);
const use = (v: string) => copyFile(join(EXAMPLE, "versions", `${v}.html`), join(l.app, "index.html"));

test("the whole path works through MCP, in short replies, and the command line sees the same history", async () => {
  await use("1-lagoon");
  const first = await ask({ op: "record", label: "Lagoon" });
  assert.equal(first.json.verdict, "pass", first.text);
  await use("3-slate");
  assert.equal((await cli("record", "component.json", "--label", "Slate")).code, 0);
  const id = first.json.id as string;
  const history = await ask({ op: "history" });
  assert.equal((history.json.looks as unknown[]).length, 2);
  const preview = await ask({ op: "preview", from: id, fields: ["background", "corners"] });
  assert.equal(preview.json.verdict, "pass", preview.text);
  assert.match(preview.json.note, /data|untrusted|never/i);
  const plan = preview.json.plan as string;
  const again = await cli("preview", "component.json", "--from", id, "--fields", "background,corners");
  assert.equal(again.code, 0, again.out);
  assert.ok(again.out.includes(preview.json.headline), again.out);
  const handOff = await ask({ op: "plan", plan });
  assert.equal(handOff.json.verdict, "pass");
  const before = await ask({ op: "verify", plan });
  assert.equal(before.json.verdict, "fail");
  assert.match(before.json.problems?.[0].detail ?? "", /^At 1280 and 800 px background-color is #262b36, not #123e44/);
  // Everything wrong at once: the old page itself.
  await copyFile(join(EXAMPLE, "versions", "1-lagoon.html"), join(l.app, "old.html"));
  const worst = await ask({ op: "verify", plan, url: "old.html" });
  assert.equal(worst.json.verdict, "fail");
  for (const [name, r] of Object.entries({ first, history, preview, handOff, before, worst })) assert.ok(tokens(r) <= 650, `${name}: about ${tokens(r)} tokens\n${r.text}`);
  const page = await l.read("index.html");
  await l.write("edited.html", page.replace("  #shop { border-color", "  #inventory { background-color: #123E44; border-radius: 20px }\n  #shop { border-color"));
  const [a, b] = [await ask({ op: "verify", plan, url: "edited.html" }), await cli("verify", "component.json", "--plan", plan, "--url", "edited.html")];
  assert.equal(a.json.status, "verified-after-edit", a.text);
  assert.equal(b.code, 0, b.out);
  for (let i = 0; i < 9; i++) await ask({ op: "record", label: `A look with quite a long name, number ${i}` });
  const long = await ask({ op: "history" });
  assert.equal((long.json.looks as unknown[]).length, 10);
  assert.ok(tokens(long) <= 650, `a full page of history: about ${tokens(long)} tokens\n${long.text}`);
  console.log(`# tokens: ${Object.entries({ first, history, preview, handOff, before, worst, long }).map(([k, r]) => `${k} ${tokens(r)}`).join(", ")}`);
});

test("an agent cannot delete looks, leave the project or open another host", async () => {
  assert.ok((await ask({ op: "forget", from: "all" })).error);
  assert.match((await ask({ op: "history", file: "../component.json" })).text, /Refused|outside/);
  await l.write("far.json", (await l.read("component.json")).replace("index.html", "https://example.com/"));
  assert.match((await ask({ op: "record", file: "far.json" })).text, /Refused|local pages only|not allowed/);
  await l.write("up.json", (await l.read("component.json")).replace("index.html", "../../secret.html"));
  assert.match((await ask({ op: "record", file: "up.json" })).text, /Refused|outside/);
  assert.match((await ask({ op: "history" }, { outDir: "../elsewhere" })).text, /Refused outDir/);
});

test("the command line refuses what does nothing, and forget asks first", async () => {
  for (const [args, say] of [
    [["preview"], /needs a step/],
    [["rewrite", "component.json"], /needs a step/],
    [["history", "component.json", "--label", "x"], /--label does nothing with rewind history/],
    [["verify", "component.json", "--from", "look-0001-aaaaaaaa"], /--from does nothing with rewind verify/],
    [["forget", "component.json"], /needs one of/],
    [["forget", "component.json", "--all", "--plans"], /needs one of/],
  ] as const) {
    const r = await cli(...args);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, say);
  }
  const asked = await cli("forget", "component.json", "--all");
  assert.match(asked.out, /Would remove all 11 saved looks and every plan.*cannot be undone.*--yes/);
  assert.equal(((await ask({ op: "history" })).json.looks as unknown[]).length, 10);
  assert.match((await cli("forget", "component.json", "--all", "--yes")).out, /Removed \d+ files/);
  assert.equal((await ask({ op: "history" })).json.verdict, "unknown");
});

test("the tool list is short, and still says what each tool is for", async () => {
  const { tools } = await client.listTools();
  const size = JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }))).length;
  assert.ok(size / 3.5 <= 1300, `about ${Math.round(size / 3.5)} tokens`);
  assert.equal(tools.length, 8);
  for (const t of tools) assert.ok(t.description && t.title && t.inputSchema.type === "object", t.name);
  // What is left out of the list is still enforced.
  const r = (await client.callTool({ name: "inspect_design", arguments: { reference: "a.png", url: "index.html", trials: 99 } })) as { isError?: boolean; content: { text: string }[] };
  assert.ok(r.isError);
  assert.match(r.content[0].text, /trials/);
});
