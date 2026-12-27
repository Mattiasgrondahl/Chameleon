// The new abilities through their public doors: the command line, the MCP server and the local pages.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { capturePage } from "../src/capture.js";
import { notesSchema } from "../src/checks/notes.js";
import { browserAvailable, closeSharedBrowser, INVENTORY, withCss, withFixture, type Folder } from "./checks-fixtures.js";

after(() => closeSharedBrowser());
const ready = await browserAvailable();
const opts = { timeout: 180_000, skip: ready ? false : "no browser" };
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const at = { width: 1280, height: 600 };
const WIDE = withCss(INVENTORY, ".vault{max-width:1120px}");
const TSX = pathToFileURL(join(ROOT, "node_modules", "tsx", "dist", "loader.mjs")).href;

const cli = (cwd: string, ...args: string[]) =>
  new Promise<{ code: number; out: string; err: string }>((done) => {
    execFile(process.execPath, ["--import", TSX, join(ROOT, "src", "cli.ts"), ...args], { cwd }, (e, out, err) => done({ code: e ? Number(e.code) : 0, out, err }));
  });
const spec = async (f: Folder, name: string, value: unknown) => {
  await writeFile(join(f.dir, name), JSON.stringify(value));
  return name;
};

test("cli debug: names the cause, rejects my fixed width at 800, and says that nothing was changed", opts, () =>
  withFixture(INVENTORY, WIDE, at, async (f) => {
    const r = await cli(f.dir, "debug", "--reference", "design.png", "--url", "index.html", "--protect", ".hud", "--control", "800", "--try", ".vault { width: 1120px; max-width: none }");
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /main\.vault is 960px wide; the design has 1120px\./);
    assert.match(r.out, /rejected {2}\.vault \{ width: 1120px; max-width: none \} {2}At 800 px the page becomes 320 px wider/);
    assert.match(r.out, /holds {5}main\.vault \{ max-width: 1120px \} {2}error 1248 to 0 px/);
    assert.match(r.out, /the trial was not saved/);
    const page = await readFile(join(f.dir, ".design-inspector", "debug.html"), "utf8");
    assert.match(page, /The page itself has not been changed/);
    assert.doesNotMatch(page, /<script|https?:\/\/(?!www\.w3\.org)/);
    assert.equal((await cli(f.dir, "debug", "--reference", "design.png", "--url", "index.html", "--try", "nonsense")).code, 2);
  }));

test("cli check, approve and exit codes: fails, cannot tell (--strict), bad spec", opts, () =>
  withFixture(INVENTORY, INVENTORY, at, async (f) => {
    const lock = await spec(f, "lock.json", { version: 1, name: "hud", url: "index.html", viewport: at, items: [{ id: "hud", selector: ".hud" }] });
    const first = await cli(f.dir, "check", "lock", lock);
    assert.deepEqual([first.code, /approve hud/.test(first.out)], [0, true]);
    assert.equal((await cli(f.dir, "check", "lock", lock, "--strict")).code, 1);
    assert.match((await cli(f.dir, "approve", "hud")).out, /Approved lock "hud", revision 1/);
    assert.ok(existsSync(join(f.dir, "design-baselines", "hud", "baseline.json")));
    assert.equal((await cli(f.dir, "check", "lock", lock, "--strict")).code, 0);
    await f.write("index.html", withCss(INVENTORY, ".hud{right:18px}"));
    const moved = await cli(f.dir, "check", "lock", lock, "--summary", "sum.md");
    assert.equal(moved.code, 1);
    assert.match(await readFile(join(f.dir, "sum.md"), "utf8"), /### lock: \*\*differs\*\*[\s\S]*- fail: hud moved by -6 px/);
    for (const [args, text] of [
      [["check", "lok", lock], /Did you mean lock/],
      [["check", "lock", "none.json"], /none\.json does not exist/],
      [["check", "stress", lock], /stress spec is not valid/],
      [["check", "lock", await spec(f, "v9.json", { version: 9 })], /has version 9; this release reads version 1/],
      [["approve", "../x"], /not a baseline name/],
      [["approve", "nope"], /no proposal "nope"/],
    ] as [string[], RegExp][]) {
      const r = await cli(f.dir, ...args);
      assert.equal(r.code, 2, args.join(" "));
      assert.match(r.err, text);
    }
  }));

test("cli inspect: --fail-on counts problems, the summary is appended and page text cannot format it", opts, () =>
  withFixture(withCss(INVENTORY, ".hud{background:#00ffcc}"), INVENTORY, at, async (f) => {
    await writeFile(join(f.dir, "sum.md"), "kept\n");
    const go = (...x: string[]) => cli(f.dir, "inspect", "--reference", "design.png", "--url", "index.html", "--reset", ...x);
    const bad = await go("--fail-on", "medium", "--summary", "sum.md");
    assert.equal(bad.code, 1, bad.err);
    assert.match(bad.out, /Failed: 1 problem of severity medium or worse/);
    const text = await readFile(join(f.dir, "sum.md"), "utf8");
    assert.match(text, /^kept\n### Design check: 1 difference/);
    assert.match(text, /\| high \| aside\.hud \| background-color \|/);
    assert.equal((await go()).code, 0, "without a gate the exit code is as before");
    assert.equal((await go("--fail-on", "huge")).code, 2);
    await f.write("index.html", INVENTORY);
    assert.equal((await go("--fail-on", "low")).code, 0);
  }));

async function withServer(dir: string, run: (call: (name: string, args: object) => Promise<{ isError?: boolean; content: { type: string; text?: string; data?: string }[] }>, client: Client) => Promise<void>): Promise<void> {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", TSX, join(ROOT, "src", "cli.ts"), "mcp"], env: { ...(process.env as Record<string, string>), DESIGN_INSPECTOR_BASE_DIR: dir }, stderr: "ignore" }));
  try {
    await run((name, args) => client.callTool({ name, arguments: args as Record<string, unknown> }, undefined, { timeout: 120_000 }) as never, client);
  } finally {
    await client.close();
  }
}

test("mcp: test_fix, its picture, a check, and no way to approve", opts, () =>
  withFixture(INVENTORY, WIDE, at, (f) =>
    withServer(f.dir, async (call, client) => {
      const r = await call("test_fix", { reference: "design.png", url: "index.html", protect: [".hud"] });
      const j = JSON.parse(r.content[0].text as string);
      assert.equal(r.isError, undefined, r.content[0].text);
      assert.deepEqual([j.phase, j.currentVerdict, j.sourceChanged, j.primary.explanation], ["trial", "fail", false, "trial-supported"]);
      assert.deepEqual(j.primary.trial.css, { "max-width": "1120px" });
      assert.ok(r.content[0].text!.length / 3.5 < 650, `${Math.round(r.content[0].text!.length / 3.5)} tokens`);
      const pic = await call("get_evidence", { id: j.evidence[0] });
      assert.equal(pic.content[0].type, "image");
      for (const id of ["../report", "nope"]) assert.equal((await call("get_evidence", { id })).isError, true);
      const tools = (await client.listTools()).tools.map((t) => t.name);
      assert.deepEqual(tools.filter((t) => /approve/.test(t)), []);
      const lock = await call("run_check", { check: "lock", spec: { version: 1, name: "hud", url: "index.html", viewport: at, items: [{ id: "hud", selector: ".hud" }] } });
      assert.match(JSON.parse(lock.content[0].text as string).headline, /The owner approves it with: design-inspector approve hud/);
      assert.equal(existsSync(join(f.dir, "design-baselines")), false);
    })));

test("mcp: the new tools keep the file and host limits", opts, () =>
  withFixture(INVENTORY, INVENTORY, at, async (f) => {
    const project = join(f.dir, "project");
    await mkdir(project);
    await writeFile(join(project, "a.html"), `${INVENTORY}<img src="../design.png">`);
    await withServer(project, async (call) => {
      const text = async (name: string, args: object) => {
        const r = await call(name, args);
        return `${r.isError ? "ERROR " : ""}${r.content[0].text}`;
      };
      const v = { version: 1 };
      assert.match(await text("run_check", { check: "regions", spec: { ...v, image: "../design.png" } }), /^ERROR/);
      assert.match(await text("run_check", { check: "regions", spec: { ...v, image: join(f.dir, "design.png") } }), /^ERROR/);
      assert.match(await text("run_check", { check: "game", spec: { ...v, reference: { image: "x.png" }, current: { image: "x.png", export: "../../secret.json" } } }), /^ERROR/);
      for (const url of ["http://example.com/", "http://10.0.0.5/", "../index.html", "file:///etc/passwd"]) {
        assert.match(await text("run_check", { check: "stress", spec: { ...v, url, from: 400, to: 402 } }), /^ERROR/, url);
        assert.match(await text("test_fix", { reference: "a.png", url }), /^ERROR/, url);
      }
      assert.match(await text("run_check", { check: "stress", spec: { ...v, url: "a.html", from: 400, to: 402 } }), /Blocked 1 local file outside the allowed folders/);
      assert.match(await text("run_check", { check: "regions", outDir: "../../out", spec: { ...v, image: "a.png" } }), /^ERROR.*Refused outDir/);
    });
  }));

test("instruction editor: drag, zoom, a 2x picture, keyboard entry, undo, cancel, and hostile page text", opts, () => {
  const evil = INVENTORY.replace('class="hud">', 'class="hud" id="x"></aside><aside class="&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;">');
  return withFixture(evil, "<!doctype html><p>", at, async (f) => {
    const { writeEditor } = await import("../src/checks/editor.js");
    const file = await writeEditor({ baseDir: f.dir, outDir: join(f.dir, ".design-inspector"), readPath: (p) => p, pageUrl: (u) => u, reuseBrowser: true }, { url: f.url, ...at });
    const html = await readFile(file, "utf8");
    assert.doesNotMatch(html, /<img src=x/);
    // The same page with a picture of twice the pixels: CSS px must not change.
    const twice = html.replace('viewBox="0 0 1280 600"', 'viewBox="0 0 2560 1200"').replace(/<image width="1280" height="600"/, '<image width="2560" height="1200"').replace('"scale":1,', '"scale":2,');
    assert.notEqual(twice, html);
    await writeFile(join(f.dir, "twice.html"), twice);
    for (const name of [file, join(f.dir, "twice.html")]) {
      await capturePage({
        url: pathToFileURL(name).href, width: 1400, height: 1000, reuseBrowser: true, dom: false, sessionMs: 60_000,
        session: async ({ page }) => {
          const notes = async () => notesSchema.parse({ ...((await page.evaluate("window.designInspectorNotes()")) as object) }).notes;
          const sheet = (await page.locator("#sheet").boundingBox())!;
          // The picture is fitted into its frame, so it is smaller than 1:1 and has bars.
          const zoom = Math.min(sheet.width / 1280, sheet.height / 600);
          const x0 = sheet.x + (sheet.width - 1280 * zoom) / 2;
          const y0 = sheet.y + (sheet.height - 600 * zoom) / 2;
          const p = { x: x0 + 700 * zoom, y: y0 + 8 * zoom };
          await page.mouse.move(p.x, p.y);
          await page.mouse.down();
          await page.mouse.move(p.x, p.y + 20 * zoom, { steps: 4 });
          await page.mouse.up();
          await page.getByRole("button", { name: "Add" }).click();
          const [n] = await notes();
          assert.ok(n.operation === "move" && n.target === "main.vault" && Math.abs((n.dy ?? 0) - 20) <= 1 && Math.abs(n.dx ?? 0) <= 1, JSON.stringify(n));
          assert.ok(n.operation === "move" && Math.abs(n.from.width - 960) <= 0.1, "boxes stay in CSS px");
          // A cancelled drag leaves no instruction behind.
          await page.mouse.move(p.x, p.y);
          await page.mouse.down();
          await page.mouse.move(p.x + 40, p.y);
          await page.keyboard.press("Escape");
          await page.mouse.up();
          await page.getByRole("button", { name: "Add" }).click();
          assert.equal((await notes()).length, 1);
          // By keyboard only.
          await page.locator("#target").selectOption("main.vault");
          await page.locator("#op").selectOption("resize");
          await page.getByLabel("Width, px").fill("1120");
          await page.keyboard.press("Enter");
          const two = await notes();
          assert.ok(two[1].operation === "resize" && two[1].width === 1120);
          await page.getByRole("button", { name: "Undo" }).click();
          assert.equal((await notes()).length, 1);
        },
      });
    }
  });
});
