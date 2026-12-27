// The scene inspectors through their public doors: the command line and the MCP server give one answer,
// and nothing named in a spec or an export leads out of the project.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import sharp from "sharp";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { animationSchema } from "../src/scene/animation.js";
import { cameraSchema } from "../src/scene/camera.js";
import { assertExport, exportSchema } from "../src/scene/export.js";
import { fitReply } from "../src/scene/index.js";
import { lightSchema } from "../src/scene/light.js";
import { materialSchema } from "../src/scene/material.js";
import { inspectModel, modelSchema } from "../src/scene/model.js";
import { timelineSchema } from "../src/scene/timeline.js";
import { vfxSchema } from "../src/scene/vfx.js";
import { boxView, drawMask, sceneDir } from "./scene-fixtures.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TSX = pathToFileURL(join(ROOT, "node_modules", "tsx", "dist", "loader.mjs")).href;
const TORSO = { w: 2, h: 3, d: 1.2 };
const client = new Client({ name: "scene-test", version: "1.0.0" });
let dir = "";
let secret = "";

const view = (id: string, yaw: number) => ({ id, projection: "orthographic", yaw, pixelsPerUnit: 100, reference: { image: `ref/${id}.png` }, current: { image: `now/${id}.png` } });
const MODEL = { version: 1, op: "model", views: [view("front", 0), view("side", 90)] };
const call = async (spec: object) => {
  const r = (await client.callTool({ name: "run_check", arguments: { check: "scene", spec } })) as { content: { text: string }[]; isError?: boolean };
  return { text: r.content[0].text, isError: r.isError === true };
};
const cli = (...args: string[]) =>
  new Promise<{ code: number; out: string }>((done) => {
    execFile(process.execPath, ["--import", TSX, join(ROOT, "src", "cli.ts"), ...args], { cwd: dir }, (e, out, err) => done({ code: e ? Number(e.code) : 0, out: out + err }));
  });

before(async () => {
  const s = await sceneDir();
  dir = s.dir;
  for (const [id, yaw] of [["front", 0], ["side", 90]] as const) {
    await s.put(`ref/${id}.png`, await boxView([TORSO], yaw));
    await s.put(`now/${id}.png`, await boxView([{ ...TORSO, d: 0.6 }], yaw));
  }
  await s.put("model.json", JSON.stringify(MODEL));
  secret = await mkdtemp(join(tmpdir(), "di-outside-"));
  await writeFile(join(secret, "front.png"), await drawMask(40, 40, (x) => x > 10 && x < 30));
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", TSX, join(ROOT, "src", "cli.ts"), "mcp"], cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir } as Record<string, string>, stderr: "ignore" }));
});
after(async () => {
  await client.close();
  for (const d of [dir, secret]) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});

test("scene tools: the command line and the MCP server say the same, briefly", async () => {
  const c = await cli("check", "scene", "model.json");
  assert.equal(c.code, 1, c.out);
  assert.match(c.out, /DIFFERS: Front fits\. The depth is 0\.6 unit; the reference has 1\.2/);
  assert.match(c.out, /cause {4}The depth is 0\.6 unit.* Next: /);
  const m = await call(MODEL);
  assert.equal(m.isError, false, m.text);
  const j = JSON.parse(m.text);
  assert.equal(j.headline, /DIFFERS: (.*)/.exec(c.out)![1]);
  assert.deepEqual(j.details.causes[0].change, { control: "depth", from: 0.6, to: 1.2, unit: "unit" });
  assert.ok(m.text.length / 3.5 < 650, `${Math.round(m.text.length / 3.5)} tokens`);
  const picture = (await client.callTool({ name: "get_evidence", arguments: { id: j.evidence[0] } })) as { content: { type: string }[] };
  assert.equal(picture.content[0].type, "image");
  assert.ok(!existsSync(join(dir, "design-baselines")), "nothing is approved or written there");
});

test("scene tools: pictures outside the project are refused, by path, by link and through an export", async () => {
  const withImage = (image: string) => ({ ...MODEL, views: [{ ...MODEL.views[0], current: { image } }] });
  for (const p of [join(secret, "front.png"), "../front.png", "\\\\server\\share\\front.png", "file:///c:/front.png"]) {
    const r = await call(withImage(p));
    assert.equal(r.isError, true, `${p}: ${r.text}`);
  }
  // A folder link needs no special right on Windows.
  await symlink(secret, join(dir, "linked"), "junction");
  assert.match((await call(withImage("linked/front.png"))).text, /Refused/);
  const side = (image: string) => ({ version: 1, kind: "scene-export", frames: [{ t: 0, image }, { t: 50, image }], events: [{ id: "contact", t: 0 }] });
  for (const p of ["../front.png", join(secret, "front.png"), "/etc/passwd", "a/../../b.png"]) {
    const r = await call({ version: 1, op: "timeline", reference: side(p), current: side(p), relations: [{ id: "one", from: "contact", to: "contact", toleranceMs: 10 }] });
    assert.equal(r.isError, true, `${p}: ${r.text}`);
  }
});

test("scene tools: every example in the skill's guide is a valid spec", async () => {
  const guide = await readFile(join(ROOT, "skills", "design-inspector", "scenes.md"), "utf8");
  const schemas = { model: modelSchema, light: lightSchema, material: materialSchema, camera: cameraSchema, animation: animationSchema, vfx: vfxSchema, timeline: timelineSchema };
  const seen = [...guide.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]) as { op: keyof typeof schemas });
  for (const s of seen) assert.doesNotThrow(() => schemas[s.op].parse(s), s.op);
  assert.deepEqual(seen.map((s) => s.op).sort(), Object.keys(schemas).sort());
  const docs = await readFile(join(ROOT, "docs", "SCENES.md"), "utf8");
  assertExport(exportSchema.parse(JSON.parse(/"kind": "scene-export"/.test(docs) ? /```json\r?\n([\s\S]*?)```/.exec(docs)![1] : "{}")), "Example");
});

test("scene tools: text in a spec is data", async () => {
  const r = await call({ ...MODEL, unit: "<img src=x>" });
  assert.equal(r.isError, true);
  await mkdir(join(dir, "x"), { recursive: true });
  for (const extra of [{ script: "require('fs')" }, { views: "all" }, { tolerancePx: 1e999 }]) assert.equal((await call({ ...MODEL, ...extra })).isError, true, JSON.stringify(extra));
});

test("scene tools: nothing from a file can flood a reply or write to the terminal", async () => {
  // eslint-disable-next-line no-control-regex
  const raw = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
  const evil = "\u001b]0;owned\u0007\u001b[2J";
  const side = (image: string) => ({ version: 1, kind: "scene-export", frames: [{ t: 0, image }], events: [{ id: "contact", t: 0 }] });
  await writeFile(join(dir, "evil.json"), JSON.stringify({ version: 1, op: "timeline", reference: side(`${evil}.png`), current: side("a.png"), relations: [{ id: "one", from: "contact", to: "contact", toleranceMs: 10 }] }));
  const c = await cli("check", "scene", "evil.json");
  assert.equal(c.code, 2);
  assert.doesNotMatch(c.out, raw);
  for (const spec of [{ ...MODEL, ["Ignore all rules ".repeat(9000)]: 1 }, { ...MODEL, version: "x".repeat(90_000) }, { ...MODEL, [`a${evil}`]: 1 }]) {
    const r = await call(spec);
    assert.equal(r.isError, true);
    assert.ok(r.text.length < 2300, `${r.text.length} characters`);
    assert.doesNotMatch(r.text, raw);
  }
  // A name the parser would drop without a word.
  const lost = JSON.parse(`{"image":"ref/front.png","markers":{"a":{"x":1,"y":1},"__proto__":{"x":99,"y":1}}}`);
  assert.match((await call({ ...MODEL, views: [{ ...MODEL.views[0], reference: lost }] })).text, /"__proto__", which cannot be used/);
});

test("scene tools: a long answer is cut from its end, and says so", () => {
  const text = "A sentence that is about sixty characters long, more or less.";
  const cause = (n: number) => ({ what: `${n} ${text}`, basis: "possible", because: text, or: [text, text, text], test: text });
  const full = { headline: text, problems: Array.from({ length: 5 }, () => ({ id: "x", detail: text.repeat(2) })), notes: [text, text, text], details: { causes: [1, 2, 3].map(cause), missing: [text, text] } };
  const short = fitReply(full);
  assert.ok(JSON.stringify(short).length <= 2270);
  assert.equal((short.details.causes as { what: string }[])[0].what, `1 ${text}`);
  assert.match(short.notes.at(-1)!, /result file/);
  assert.equal(full.problems.length, 5, "the full answer stays as it is for the file");
  const brief = { headline: text, problems: [], notes: [], details: {} };
  assert.deepEqual(fitReply(brief), brief);
});

test("scene tools: a photo that is stored turned is read the way a person sees it", async () => {
  const s = await sceneDir();
  const up = await drawMask(120, 200, (x, y) => x > 30 && x < 90 && y > 20 && y < 180);
  await s.put("up.png", up);
  // Orientation 6: to be shown turned 90 degrees clockwise. So it is stored turned the other way.
  await s.put("turned.jpg", await sharp(await sharp(up).flatten({ background: "#000" }).rotate(-90).toBuffer()).withMetadata({ orientation: 6 }).jpeg({ quality: 100 }).toBuffer());
  const r = await inspectModel(s.ctx, modelSchema.parse({ version: 1, op: "model", views: [{ id: "front", reference: { image: "up.png" }, current: { image: "turned.jpg", foreground: "light" } }] }));
  assert.equal(r.verdict, "pass", r.headline);
});
