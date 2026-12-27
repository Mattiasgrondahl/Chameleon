import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { componentDigest, componentSchema, encodePaint, expandFields, FIELDS, GROUPS, rewindStatus } from "../src/rewind/spec.js";
import { addLook, forget, listLooks, openStore, putPlan, readLook, readPlan, storeRoot, type LookDraft } from "../src/rewind/store.js";
import { clippedByCorners, harderToSee } from "../src/rewind/survey.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const draft = (label = ""): LookDraft => ({
  at: new Date().toISOString(), label, viewport: { width: 100, height: 100 }, colorScheme: "light", state: "open", target: "#a", page: "index.html", browser: "1", tool: "0",
  identity: { tag: "div", id: "a", role: "", type: "", name: "", around: ["body"], parts: [] }, box: { x: 0, y: 0, width: 1, height: 1 }, partly: false,
  fields: Object.fromEntries(FIELDS.map((f) => [f, f.endsWith("radius") ? { value: 4 } : { value: "#112233" }])) as LookDraft["fields"], redacted: 0, width: 1, height: 1,
});
async function place(): Promise<{ project: string; root: string }> {
  const dir = await mkdtemp(join(tmpdir(), "di-store-"));
  const [project, root] = [join(dir, "project"), join(dir, "looks")];
  await mkdir(project);
  process.env.DESIGN_INSPECTOR_REWIND_DIR = root;
  return { project, root };
}

test("only typed colours and lengths become CSS", () => {
  assert.equal(encodePaint("background-color", "#123E44"), "#123e44");
  assert.equal(encodePaint("border-top-left-radius", 20), "20px");
  for (const [f, v] of [["color", "inherit"], ["border-top-right-radius", -1], ["border-top-right-radius", Number.NaN], ["color", "#fff; display:none"], ["color", "url(x)"], ["border-top-left-radius", "20px"], ["background-color", 3], ["display", "none"], ["--token", "#123456"]] as const) {
    assert.throws(() => encodePaint(f as never, v), /cannot be brought back|not a value/, `${f} ${v}`);
  }
});

test("fields are chosen by group or name, never as free text", () => {
  assert.deepEqual(expandFields(["corners", "background"]), ["background-color", ...GROUPS.corners]);
  assert.deepEqual(expandFields(["color", "text"]), ["color"]);
  assert.throws(() => expandFields(["constructor"]), /cannot be brought back/);
  assert.throws(() => expandFields(["width"]), /Choose from/);
  assert.throws(() => expandFields([]), /Say what to bring back/);
  assert.equal(Object.values(GROUPS).flat().length, FIELDS.length);
});

test("a result needs exactly the required answers", () => {
  const need = ["paint@1280", "search@800", "shop@800"];
  const good = need.map((id) => ({ id, verdict: "pass" as const }));
  assert.equal(rewindStatus("preview", need, good), "preview-passed");
  assert.equal(rewindStatus("fresh-source", need, good), "verified-after-edit");
  assert.equal(rewindStatus("fresh-source", [], []), "incomplete");
  assert.equal(rewindStatus("preview", need, good.slice(1)), "incomplete");
  assert.equal(rewindStatus("preview", need, [...good, ...good]), "incomplete");
  assert.equal(rewindStatus("preview", need, [...good, { id: "extra", verdict: "pass" }]), "incomplete");
  assert.equal(rewindStatus("preview", need, [{ id: "search@800", verdict: "fail" }]), "failed");
  assert.equal(rewindStatus("preview", need, [...good.slice(0, 2), { id: "shop@800", verdict: "unknown" }]), "incomplete");
  assert.equal(rewindStatus("preview", need, [...good.slice(0, 2), { id: "shop@800", verdict: "skipped" }]), "incomplete");
});

test("the component file is strict, and any change to it changes its digest", () => {
  const base = { version: 1, component: "a", url: "index.html", target: "#a", viewport: { width: 100, height: 100 } };
  const ok = componentSchema.parse(base);
  assert.notEqual(componentDigest(ok), componentDigest({ ...ok, keep: ["#b"] }));
  for (const bad of [{ script: "x" }, { component: "../a" }, { widths: [100] }, { checks: [{ id: "x", steps: [{ op: "click", target: "#a" }] }] }, { checks: [{ id: "x", steps: [{ op: "expect", target: "#a", is: "visible" }] }] }, { checks: [{ id: "x", steps: [{ op: "eval", code: "1" }, { op: "expect", target: "#a", is: "visible" }] }] }]) {
    assert.equal(componentSchema.safeParse({ ...base, ...bad }).success, false, JSON.stringify(bad));
  }
});

test("the history lives outside the project and on this computer", async () => {
  const { project } = await place();
  process.env.DESIGN_INSPECTOR_REWIND_DIR = join(project, "looks");
  assert.throws(() => storeRoot([project]), /inside the project/);
  for (const bad of ["\\\\server\\share", "//server/share", "\\\\?\\C:\\x", "looks"]) {
    process.env.DESIGN_INSPECTOR_REWIND_DIR = bad;
    assert.throws(() => storeRoot([project]), /full path on this computer/, bad);
  }
});

test("a link in the history is refused", async () => {
  const { project, root } = await place();
  const s = await openStore(project, "card");
  const real = join(root, "..", "elsewhere");
  await mkdir(real);
  await mkdir(join(s.dir, ".."), { recursive: true });
  await symlink(real, s.dir, "junction");
  await assert.rejects(openStore(project, "card"), /is a link/);
});

test("looks survive a new start, share pictures, and keep their order", async () => {
  const { project } = await place();
  const s = await openStore(project, "card");
  const a = await addLook(s, project, draft("one"), PNG);
  const b = await addLook(s, project, draft("two"), PNG);
  const again = await openStore(project, "card");
  assert.deepEqual((await listLooks(again)).looks.map((l) => l.id), [a.id, b.id]);
  assert.equal((await readdir(join(s.dir, "images"))).length, 1);
  assert.equal((await readLook(again, a.id)).record.label, "one");
});

test("writes at the same time lose nothing", async () => {
  const { project } = await place();
  const s = await openStore(project, "card");
  const made = await Promise.all(Array.from({ length: 8 }, (_, i) => addLook(s, project, draft(String(i)), PNG)));
  const { looks } = await listLooks(s);
  assert.equal(looks.length, 8);
  assert.equal(new Set(made.map((m) => m.seq)).size, 8);
});

test("a broken index is made again, and a broken look leaves the others usable", async () => {
  const { project } = await place();
  const s = await openStore(project, "card");
  const a = await addLook(s, project, draft("a"), PNG);
  const b = await addLook(s, project, draft("b"), PNG);
  await writeFile(join(s.dir, "index.json"), "{ not json");
  const r = await listLooks(s);
  assert.deepEqual(r.looks.map((l) => l.id), [a.id, b.id]);
  assert.match(r.notes.join(), /damaged and was made again/);
  const file = join(s.dir, "records", `${a.id}.json`);
  await writeFile(file, (await readFile(file, "utf8")).replace("#112233", "#445566"));
  await assert.rejects(readLook(s, a.id), /changed after it was saved/);
  const c = await addLook(s, project, draft("c"), PNG);
  await rm(join(s.dir, "records", `${b.id}.json`));
  const { looks } = await listLooks(s);
  assert.deepEqual(looks.map((l) => ("unavailable" in l ? l.unavailable : l.label)), ["its record was changed after it was saved", "it is missing", "c"]);
  assert.equal(c.seq, 3);
});

test("a missing or damaged picture makes only its look unavailable, and saving it again repairs it", async () => {
  const { project } = await place();
  const s = await openStore(project, "card");
  const a = await addLook(s, project, draft("a"), PNG);
  const png = join(s.dir, "images", `${a.picture.sha}.png`);
  await writeFile(png, "x");
  await assert.rejects(readLook(s, a.id), /its picture is damaged/);
  await rm(png);
  await assert.rejects(readLook(s, a.id), /its picture is missing/);
  await addLook(s, project, draft("b"), PNG);
  assert.equal((await readLook(s, a.id)).record.label, "a");
});

test("ids are names inside the history, never paths", async () => {
  const { project } = await place();
  const s = await openStore(project, "card");
  for (const id of ["../../x", "look-0001-zzzzzzzz", "C:\\x", ""]) {
    await assert.rejects(readLook(s, id), /is not the id of a saved look/);
    await assert.rejects(readPlan(s, id), /is not the id of a plan/);
  }
});

test("a plan that was changed by hand is refused", async () => {
  const { project } = await place();
  const s = await openStore(project, "card");
  const { id } = await putPlan(s, project, { selection: 1 }, new Map([["a", PNG]]));
  assert.equal((await readPlan(s, id)).selection, 1);
  const file = join(s.dir, "plans", `${id}.json`);
  await writeFile(file, (await readFile(file, "utf8")).replace('"selection":1', '"selection":2'));
  await assert.rejects(readPlan(s, id), /changed after it was saved/);
});

test("forget removes what is named and keeps a picture that is still used", async () => {
  const { project } = await place();
  const s = await openStore(project, "card");
  const a = await addLook(s, project, draft("a"), PNG);
  const b = await addLook(s, project, draft("b"), PNG);
  await forget(s, { id: a.id });
  assert.deepEqual((await listLooks(s)).looks.map((l) => l.id), [b.id]);
  assert.equal((await readdir(join(s.dir, "images"))).length, 1);
  await assert.rejects(forget(s, { id: a.id }), /There is no saved look/);
  await forget(s, "all");
  assert.equal((await readdir(join(s.dir, "images"))).length, 0);
  assert.equal((await addLook(s, project, draft("c"), PNG)).seq, 3, "a number is not used twice");
});

test("a project that was moved is told where its looks are", async () => {
  const { project, root } = await place();
  await addLook(await openStore(project, "card"), project, draft(), PNG);
  const moved = join(root, "..", "moved");
  const { rename } = await import("node:fs/promises");
  await rename(project, moved);
  assert.match((await openStore(moved, "card")).notes.join(), /If this project was moved, rename/);
});

test("contrast that falls under 3 is a loss, a small change is not", () => {
  const c = (ratio?: number, what: "text" | "edge" = "text") => [{ p: "b/0", label: "p", what, ratio }];
  assert.equal(harderToSee(c(8), c(1.2)).worse.length, 1);
  assert.equal(harderToSee(c(8), c(4)).worse.length, 0);
  assert.equal(harderToSee(c(2), c(2)).worse.length, 0);
  assert.equal(harderToSee(c(2), c(1.5)).worse.length, 1);
  assert.equal(harderToSee(c(1.4, "edge"), c(1, "edge")).worse.length, 1);
  assert.deepEqual(harderToSee(c(8), c(undefined)).unsure, ["text of p"]);
});

test("a rounder corner is a problem only where it cuts into something", () => {
  const box = { x: 0, y: 0, width: 200, height: 100 };
  const inner = [{ label: "p", box: { x: 2, y: 2, width: 50, height: 20 } }];
  const [now, was] = [{ "border-top-left-radius": 30 }, { "border-top-left-radius": 2 }];
  assert.deepEqual(clippedByCorners({ box, clips: true, inner }, now, was), ["p"]);
  assert.deepEqual(clippedByCorners({ box, clips: false, inner }, now, was), []);
  assert.deepEqual(clippedByCorners({ box, clips: true, inner: [{ label: "p", box: { x: 20, y: 20, width: 50, height: 20 } }] }, now, was), []);
});
