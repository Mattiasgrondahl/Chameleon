// When a check of a part was first seen failing, from records in a private folder.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { saveEvidence } from "../src/checks/evidence.js";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck, type CheckOutcome } from "../src/checks/run.js";
import { loadImage } from "../src/compare.js";
import { addCheckpoint, listCheckpoints, MAX_CHECKPOINTS, openCheckpoints, pictureOf, type Checkpoint, type CheckpointDraft } from "../src/front/checkpoints.js";
import { allow } from "../src/front/grants.js";
import { dayOf, historySummary, type Historical } from "../src/front/history.js";
import { loadPart } from "../src/front/part.js";
import { forgetLooks } from "../src/rewind/run.js";

const TEMP = mkdtempSync(join(tmpdir(), "di-front-history-"));
process.env.DESIGN_INSPECTOR_REWIND_DIR = join(TEMP, "store");
const SAMPLES = join(import.meta.dirname, "..", "examples", "playground");
after(async () => { await closeSharedBrowser(); await rm(TEMP, { recursive: true, force: true }); });

interface Lab { dir: string; ctx: CheckContext; run: (spec: Record<string, unknown>) => Promise<CheckOutcome>; file: () => Promise<Record<string, any>> }
async function lab(): Promise<Lab> {
  const dir = await mkdtemp(join(TEMP, "app-"));
  await mkdir(join(dir, "design-checks"));
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => join(dir, p), pageUrl: (u) => u };
  return { dir, ctx, run: (spec) => runCheck(ctx, "history", spec), file: async () => JSON.parse(await readFile(join(ctx.outDir, "check-history.json"), "utf8")) };
}
/** The bundled settings page. Playing with it needs no yes. */
async function sample(): Promise<Lab> {
  const l = await lab();
  await copyFile(join(SAMPLES, "settings.html"), join(l.dir, "settings.html"));
  await copyFile(join(SAMPLES, "design-checks", "settings.json"), join(l.dir, "design-checks", "settings.json"));
  return l;
}
const storeOf = async (l: Lab, name: string) => openCheckpoints(l.ctx, await loadPart(l.ctx, name));

// A page made for these tests: a till with private fields.
const TILL = (more = "") => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Till</title><style>*{box-sizing:border-box}body{margin:0;background:#ffffff;font:16px/20px sans-serif}
#till{position:relative;width:500px;height:300px;margin:20px;background:#ddeeff;overflow:hidden}#till>*{position:absolute}
#pay{left:20px;top:240px;width:100px;height:40px}#pin{left:20px;top:20px;width:200px;height:30px}#card{left:20px;top:70px;width:200px;height:30px}#owner{left:20px;top:120px;width:200px;height:20px}#said{left:140px;top:250px}
#clock{position:absolute;left:600px;top:20px;width:80px;height:30px;background:#334455}${more}</style>
<div id="till"><input id="pin" name="pin" aria-label="PIN" value="7391"><input id="card" aria-label="Card number" value="4111 1111 1111 1111"><b id="owner">Ada Example</b><button id="pay" type="button">Pay</button><span id="said">open</span></div><div id="clock"></div>
<script>document.getElementById("pay").onclick=()=>{document.getElementById("said").textContent="paid"}</script></html>`;
async function till(more: Record<string, unknown> = {}): Promise<Lab> {
  const l = await lab();
  await writeFile(join(l.dir, "till.html"), TILL());
  await writeFile(join(l.dir, "design-checks", "till.json"), JSON.stringify({ version: 1, component: "till", url: "till.html", target: "#till", viewport: { width: 800, height: 400 }, redact: ["#owner"], keep: ["#clock"], checks: [{ id: "pays", steps: [{ op: "click", target: "#pay" }, { op: "expect", target: "#said", is: "text", value: "paid" }] }], play: { see: { "pay-visible": "#pay" } }, ...more }));
  return l;
}
const yes = async (l: Lab) => void (await allow(l.ctx, await loadPart(l.ctx, "till")));

const year = new Date().getFullYear();
const on = (month: number, day: number, hour: number, minute: number): string => new Date(year, month - 1, day, hour, minute).toISOString();
let real: Promise<Checkpoint> | undefined;
/** The settings page with these answers of "save-visible" in its history, made from one real record. */
async function settings(list: [string, Historical | "absent"][]): Promise<Lab> {
  const { schemaVersion: _a, id: _b, part: _c, sum: _d, picture: _e, ...draft } = await (real ??= (async () => {
    const l = await sample();
    const r = await l.run({ part: "settings", record: true });
    assert.equal(r.verdict, "pass", r.headline);
    return (await listCheckpoints(await storeOf(l, "settings"))).records[0];
  })());
  const l = await sample();
  const store = await storeOf(l, "settings");
  for (const [at, state] of list) {
    const checks: CheckpointDraft["checks"] = draft.checks.flatMap((k) => (k.id !== "save-visible" ? [k] : state === "absent" ? [] : [{ id: k.id, def: k.def, verdict: state, ...(state === "fail" ? { at: "1280 px", why: "At 1280 px: #save is gone." } : {}) }]));
    await addCheckpoint(store, { ...draft, at, checks });
  }
  return l;
}
const save = { part: "settings", finding: "save-visible" };

test("the first failure ever and the start of the current failures are two things", () => {
  const h = historySummary(["pass", "fail", "pass", "fail"]);
  assert.deepEqual([h.firstFail, h.episodeStart, h.lastPass, h.recoveries, h.uncertainStart], [1, 3, 2, 1, false]);
  assert.equal(historySummary(["pass", "unknown", "fail"]).uncertainStart, true);
  assert.equal(historySummary(["fail"]).uncertainStart, true);
  assert.equal(historySummary(["fail", "pass"]).episodeStart, -1);
  assert.equal(historySummary(["fail", "pass"]).firstFail, 0);
  assert.equal(historySummary(["pass", "fail", "unknown"]).latest, "unknown");
  assert.equal(historySummary([]).firstFail, -1);
  // A search by halves would take one change for the only one. Every record counts.
  const many = historySummary(["pass", "fail", "pass", "pass", "fail", "pass", "pass", "pass", "fail"]);
  assert.deepEqual([many.firstFail, many.recoveries, many.lastPass, many.episodeStart], [1, 2, 7, 8]);
});

test("without a record nothing is claimed, and the command that keeps one is given", async () => {
  const l = await sample();
  const r = await l.run({ part: "settings" });
  assert.equal(r.verdict, "unknown");
  assert.match(r.headline, /^Nothing is recorded for "settings" yet/);
  assert.deepEqual(r.next?.[0].spec, { part: "settings", record: true });
  assert.equal((await l.run({})).needs, "target");
  await assert.rejects(l.run({ part: "settings", label: "x" }), /add --record/);
});

test("the start is an interval between two records", async () => {
  const l = await settings([[on(5, 1, 8, 0), "pass"], [on(5, 3, 10, 12), "pass"], [on(5, 5, 9, 40), "fail"], [on(5, 6, 9, 0), "fail"]]);
  const r = await l.run(save);
  assert.equal(r.verdict, "fail");
  assert.match(r.headline, /"save-visible" started to fail between 3 May 10:12 and 5 May 09:40\./);
  assert.ok(r.skipped?.includes("what happened between two records"));
  // Asked about everything, the failing check still comes first, and the other one is reported too.
  const all = await l.run({ part: "settings" });
  assert.equal(all.headline, r.headline);
  assert.deepEqual([all.problems.length, all.passed], [1, 1]);
});

test("a failure that came back names both times", async () => {
  const r = await (await settings([[on(3, 1, 8, 0), "pass"], [on(3, 2, 8, 0), "fail"], [on(3, 3, 8, 0), "pass"], [on(3, 4, 8, 0), "fail"]])).run(save);
  assert.match(r.headline, /between 3 Mar 08:00 and 4 Mar 08:00/);
  assert.match(r.headline, /first seen failing in record 2, on 2 Mar 08:00, and recovered once since/);
});

test("a check that recovered passes, and its failure is still told", async () => {
  const r = await (await settings([[on(3, 1, 8, 0), "pass"], [on(3, 2, 8, 0), "fail"], [on(3, 3, 8, 0), "pass"]])).run(save);
  assert.equal(r.verdict, "pass");
  assert.match(r.headline, /passes again\. It recovered between 2 Mar 08:00 and 3 Mar 08:00, and was first seen failing on 2 Mar 08:00/);
});

test("holes are told, never filled", async () => {
  const gap = await (await settings([[on(3, 1, 8, 0), "pass"], [on(3, 2, 8, 0), "unknown"], [on(3, 3, 8, 0), "fail"]])).run(save);
  assert.match(gap.headline, /between 1 Mar 08:00 and 3 Mar 08:00\. 1 record in between does not say/);
  const only = await (await settings([[on(3, 1, 8, 0), "fail"], [on(3, 2, 8, 0), "fail"]])).run(save);
  assert.match(only.headline, /already failed on 1 Mar 08:00, in the first record that says anything about it\. When that started is not known/);
  assert.doesNotMatch(only.headline, /between/);
  // The first record was made before this check was there.
  const late = await (await settings([[on(3, 1, 8, 0), "absent"], [on(3, 2, 8, 0), "fail"]])).run(save);
  assert.match(late.headline, /already failed on 2 Mar 08:00, in the first record that says anything/);
  const open = await (await settings([[on(3, 1, 8, 0), "pass"], [on(3, 2, 8, 0), "fail"], [on(3, 3, 8, 0), "unknown"]])).run(save);
  assert.equal(open.verdict, "unknown");
  assert.match(open.headline, /The last record, on 3 Mar 08:00, does not say how it is now/);
  const hidden = await (await settings([[on(3, 1, 8, 0), "pass"], [on(3, 2, 8, 0), "fail"], [on(3, 3, 8, 0), "unknown"], [on(3, 4, 8, 0), "fail"]])).run(save);
  assert.match(hidden.headline, /it may have held for a while/);
});

test("two records with the same time keep their order", async () => {
  const at = on(3, 2, 8, 0);
  const r = await (await settings([[at, "pass"], [at, "fail"]])).run(save);
  assert.match(r.headline, /between record 1 and record 2 \(both 2 Mar 08:00\)/);
});

test("a clock that went back does not make an interval that runs backwards", async () => {
  const l = await settings([[on(3, 1, 9, 0), "pass"], [on(3, 1, 8, 30), "pass"], [on(3, 1, 8, 10), "fail"]]);
  const r = await l.run(save);
  assert.match(r.headline, /between record 2 and record 3 \(the clock of this computer went back in between\)/);
  assert.equal(r.tested, "3 records, from record 1 to record 3 (the clock of this computer went back in between)");
  const fine = await (await settings([[on(3, 1, 9, 0), "pass"], [on(3, 1, 8, 30), "pass"], [on(3, 2, 8, 0), "unknown"], [on(3, 3, 8, 0), "pass"]])).run(save);
  assert.match(fine.headline, /passed in all 3 records that say anything about it, from record 1 to record 4 \(the clock .*\)\. 1 record in between does not say\./);
});

test("a record of another part file version is not mixed in", async () => {
  const l = await settings([[on(3, 1, 8, 0), "pass"], [on(3, 2, 8, 0), "fail"]]);
  const file = join(l.dir, "design-checks", "settings.json");
  const was = await readFile(file, "utf8");
  const change = async (from: string, to: string) => { assert.ok(was.includes(from)); await writeFile(file, was.replace(from, to)); };
  await change('"save-visible": "#save"', '"save-visible": "#test"');
  let r = await l.run(save);
  assert.equal(r.verdict, "unknown");
  assert.match(r.headline, /another version of the part file/);
  await change('"viewport"', '"colorScheme": "dark", "viewport"');
  r = await l.run({ part: "settings" });
  assert.equal(r.verdict, "unknown");
  assert.match(r.skipped!.join(), /2 records made when the part file asked something else: not comparable for layout, save-visible/);
  // Something these checks do not depend on: the records still count.
  await change('"text":', '"rtl": true, "text":');
  assert.equal((await l.run(save)).verdict, "fail");
  // A check with a new name is still there under its old one, as it was asked last.
  await change('"save-visible"', '"store-visible"');
  assert.match((await l.run(save)).headline, /between 1 Mar 08:00 and 2 Mar 08:00/);
  assert.match((await l.run({ part: "settings" })).skipped!.join(), /save-visible: no longer in the part file/);
  await assert.rejects(l.run({ part: "settings", finding: "nothing" }), /is not a check of "settings"/);
});

test("damaged, oversized, changed and deleted records are left out and counted", async () => {
  const l = await settings([1, 2, 3, 4, 5, 6].map((d) => [on(3, d, 8, 0), "pass"]));
  const store = await storeOf(l, "settings");
  const { dir } = store;
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  await writeFile(join(dir, files[1]), "{ not json");
  await writeFile(join(dir, files[2]), (await readFile(join(dir, files[2]), "utf8")).padEnd(500_000));
  await writeFile(join(dir, files[3]), (await readFile(join(dir, files[3]), "utf8")).replace('"verdict":"pass"', '"verdict":"fail"'));
  await rm(join(dir, files[4]));
  const got = await listCheckpoints(store);
  assert.deepEqual([got.records.length, got.broken, got.gone], [2, 3, 1]);
  const r = await l.run({ part: "settings" });
  assert.match(r.notes.join(" "), /3 records cannot be read .* were left out\. 1 record in between is no longer there/);
  assert.match(r.headline, /No check of "settings" was seen failing in 2 records/);
});

test("a file name far ahead does not fill the history with empty places", async () => {
  const l = await settings([[on(3, 1, 8, 0), "pass"], [on(3, 2, 8, 0), "pass"]]);
  const { dir } = await storeOf(l, "settings");
  await writeFile(join(dir, "check-009999-00000000.json"), "{");
  const r = await l.run({ part: "settings" });
  assert.match(r.notes.join(" "), /9996 records in between are no longer there/);
  assert.ok((r.details.show as string[]).some((line) => line.includes("records 3 to 9998: no longer there")));
  assert.ok((r.details.show as string[]).length < 10);
});

test("a folder that is a link is refused", async () => {
  const l = await sample();
  const { dir } = await storeOf(l, "settings");
  const outside = await mkdtemp(join(TEMP, "outside-"));
  await mkdir(join(dir, ".."), { recursive: true });
  await symlink(outside, dir, "junction");
  await assert.rejects(l.run({ part: "settings" }), /is a link or not a folder/);
  await assert.rejects(l.run({ part: "settings", record: true }), /is a link or not a folder/);
  assert.deepEqual(await readdir(outside), []);
});

test("the oldest records make room", async () => {
  const l = await sample();
  const part = await loadPart(l.ctx, "settings");
  const store = await openCheckpoints(l.ctx, part);
  const draft: CheckpointDraft = { at: on(1, 1, 1, 1), label: "", digest: part.digest, browser: "", incomplete: false, checks: [], boxes: {}, paint: {} };
  await addCheckpoint(store, { ...draft, label: "first" });
  // The numbers between are taken by files that hold nothing: only their names count here.
  for (let n = 2; n < MAX_CHECKPOINTS; n++) for (const end of ["json", "png"]) await writeFile(join(store.dir, `check-${String(n).padStart(6, "0")}-00000000.${end}`), "");
  await addCheckpoint(store, { ...draft, label: "last" }, Buffer.from([1]));
  assert.equal((await listCheckpoints(store)).records[0].label, "first");
  await addCheckpoint(store, { ...draft, label: "one more" }, Buffer.from([2]));
  await addCheckpoint(store, { ...draft, label: "and another" }, Buffer.from([3]));
  assert.deepEqual((await listCheckpoints(store)).records.map((r) => r.label), ["last", "one more", "and another"]);
  const files = await readdir(store.dir);
  assert.deepEqual([files.filter((f) => f.endsWith(".json")).length, files.filter((f) => f.endsWith(".png")).length], [200, 200]);
  assert.ok(!files.some((f) => /^check-00000[12]-/.test(f)));
});

test("a page of your own is only recorded after your yes, and nothing private is kept", async () => {
  const l = await till();
  const store = await storeOf(l, "till");
  assert.equal((await l.run({ part: "till", record: true })).needs, "permission");
  assert.equal(existsSync(store.dir), false);
  await yes(l);
  const r = await l.run({ part: "till", record: true, label: "one" });
  assert.match(r.headline, /This is the first record of "till"\. 3 checks hold today/);
  assert.deepEqual(r.problems.map((p) => p.id), ["still-clock"]);
  const [record] = (await listCheckpoints(store)).records;
  // By hand from the CSS: a margin of 20, 500 by 300, and the button at 20, 240 in it.
  assert.deepEqual(record.boxes["800 px"].part, [20, 20, 500, 300]);
  assert.deepEqual(record.boxes["800 px"]["pay-visible"], [40, 260, 100, 40]);
  assert.equal(record.paint["background-color"], "#ddeeff");
  const [name] = (await readdir(store.dir)).filter((f) => f.endsWith(".json"));
  const { pageSha: _p, picture: _q, sum: _s, digest: _d, checks, ...rest } = JSON.parse(await readFile(join(store.dir, name), "utf8"));
  const text = JSON.stringify([rest, checks.map(({ def: _f, ...k }: { def: string }) => k)]);
  for (const secret of ["7391", "4111", "Ada", "paid", "till.html", "app-", "file:"]) assert.ok(!text.includes(secret), secret);
  // The PIN, the card number and what "redact" lists are painted over. The rest of the part is not.
  const image = await loadImage((await pictureOf(store, record))!);
  assert.deepEqual([image.width, image.height], [500, 300]);
  const at = (x: number, y: number) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)];
  for (const [x, y] of [[30, 35], [100, 85], [40, 130]]) assert.deepEqual(at(x, y), [128, 128, 128], `${x},${y}`);
  assert.deepEqual(at(400, 150), [0xdd, 0xee, 0xff]);
});

test("a page that breaks and is repaired is followed, and nothing gets approved", async () => {
  const l = await till();
  await yes(l);
  const page = (more = "") => writeFile(join(l.dir, "till.html"), TILL(more));
  await l.run({ part: "till", record: true });
  // The button lies past the lower edge of a box that hides it, and the neighbour moved by 7 px.
  await page("#pay{top:310px}#clock{left:607px}");
  const bad = await l.run({ part: "till", record: true });
  assert.equal(bad.verdict, "fail");
  assert.match(bad.problems.find((p) => p.id === "still-clock")!.detail, /moved or changed size by 7 px/);
  assert.ok(bad.problems.some((p) => p.id === "pay-visible" && p.verdict === "fail"));
  const r = await l.run({ part: "till", finding: "pay-visible" });
  assert.equal(r.verdict, "fail");
  assert.match((await l.file()).changed.join(), /pay-visible went from 100 by 40 px at 40, 260 to 100 by 40 px at 40, 330/);
  assert.ok(r.evidence.includes("history-till-then-now"));
  await page();
  await l.run({ part: "till", record: true });
  assert.match((await l.run({ part: "till", finding: "pay-visible" })).headline, /passes again/);
  assert.equal(existsSync(join(l.dir, "design-baselines")), false);
  assert.deepEqual(await readdir(join(l.dir, "design-checks")), ["till.json"]);
});

const still = async (l: Lab) => (await listCheckpoints(await storeOf(l, "till"))).records.map((r) => r.checks.find((k) => k.id === "still-clock")!.verdict);
const keep = (l: Lab) => l.run({ part: "till", record: true });

test("a place that was called wrong never becomes the measure by itself", async () => {
  const l = await till();
  await yes(l);
  await keep(l);
  await writeFile(join(l.dir, "till.html"), TILL("#clock{left:650px}"));
  await keep(l);
  const { dir } = await storeOf(l, "till");
  const [first] = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  await writeFile(join(dir, first), "{ not json");
  const third = await keep(l);
  assert.equal(third.verdict, "unknown");
  assert.match(third.headline, /#clock cannot be judged: the record it was measured against is gone, and a later one already found it changed/);
  // Nor by being recorded twice.
  await keep(l);
  assert.deepEqual(await still(l), ["fail", "unknown", "unknown"]);
  const told = await l.run({ part: "till", finding: "still-clock" });
  assert.equal(told.verdict, "unknown");
  assert.doesNotMatch(told.headline, /passes again|recovered/);
  assert.match(told.notes.join(), /start over from it: design-inspector rewind forget design-checks\/till\.json --all/);
  assert.ok(JSON.stringify(told).length < 2300);
});

test("a record made while a stylesheet was missing is no measure for complete ones", async () => {
  const l = await till();
  await writeFile(join(l.dir, "till.html"), TILL().replace("<div id=", '<link rel="stylesheet" href="clock.css"><div id='));
  await yes(l);
  await keep(l);
  await writeFile(join(l.dir, "clock.css"), "#clock{height:80px!important}");
  const second = await keep(l);
  assert.match(second.headline, /#clock was only recorded while other files of the page did not load/);
  await keep(l);
  await writeFile(join(l.dir, "clock.css"), "#clock{height:60px!important}");
  await keep(l);
  assert.deepEqual(await still(l), ["unknown", "unknown", "pass", "fail"]);
  // A page that always lacks the same file can still be followed.
  const other = await till();
  const page = (more = "") => writeFile(join(other.dir, "till.html"), TILL(more).replace("<div id=", '<link rel="stylesheet" href="never.css"><div id='));
  await page();
  await yes(other);
  await keep(other);
  await keep(other);
  await page("#clock{left:650px}");
  await keep(other);
  assert.deepEqual(await still(other), ["unknown", "pass", "fail"]);
});

test("after the project was moved, the records are still pointed to", async () => {
  const l = await sample();
  await l.run({ part: "settings", record: true });
  const was = await storeOf(l, "settings");
  const dir = `${l.dir}-moved`;
  await rename(l.dir, dir);
  const ctx: CheckContext = { ...l.ctx, baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => join(dir, p) };
  const said = await runCheck(ctx, "history", { part: "settings" });
  assert.match(said.notes.join(), /Recorded checks of "settings" were saved for a folder that is no longer there\. If this project was moved, rename /);
  // Recorded before anybody read that: it is said again, and what it says still can be done.
  const again = (await runCheck(ctx, "history", { part: "settings", record: true })).notes.join();
  const now = await openCheckpoints(ctx, await loadPart(ctx, "settings"));
  assert.ok(again.includes(`put the folder ${was.dir} in the place of ${now.dir}.`), again);
  await rm(now.dir, { recursive: true });
  await rename(was.dir, now.dir);
  assert.equal((await listCheckpoints(now)).records.length, 1);
  assert.deepEqual((await openCheckpoints(ctx, await loadPart(ctx, "settings"))).notes, []);
});

test("the next step fits what is there: one record tells no start, and why is asked about this finding", async () => {
  const l = await till();
  await yes(l);
  const steps = (r: CheckOutcome) => r.next?.map((n) => [n.check, n.spec.part, n.spec.record ?? n.spec.finding]);
  assert.deepEqual(steps(await keep(l)), [["history", "till", true]]);
  await writeFile(join(l.dir, "till.html"), TILL("#pay{top:310px}"));
  const broken = await keep(l);
  assert.deepEqual(steps(broken), [["history", "till", undefined], ["why", "till", broken.problems[0].id]]);
  const told = await l.run({ part: "till", finding: "pay-visible" });
  assert.deepEqual(steps(told), [["why", "till", "pay-visible"], ["history", "till", true]]);
  // The step that is offered can be taken.
  const why = await runCheck(l.ctx, "why", told.next![0].spec);
  assert.equal(why.needs, undefined, why.headline);
});

test("forgetting everything also removes what the history left in the report folder, and only of this part", async () => {
  const l = await till();
  await yes(l);
  await keep(l);
  await writeFile(join(l.dir, "till.html"), TILL("#pay{top:310px}"));
  await keep(l);
  await l.run({ part: "till", finding: "pay-visible" });
  await runCheck(l.ctx, "why", { url: "till.html", selector: "#pay" });
  const [evidence, runs] = [join(l.ctx.outDir, "evidence"), join(l.ctx.outDir, "runs")];
  const mine = ["history-till-1.png", "history-till-2.png", "history-till-now.png", "history-till-then-now.png"];
  for (const f of mine) assert.ok(existsSync(join(evidence, f)), f);
  await writeFile(join(evidence, "history-till-two-1.png"), "another part");
  const other = { version: 1, id: "r-00000000aa", check: "history", part: { key: "till-two" } };
  await writeFile(join(runs, "r-00000000aa.json"), JSON.stringify(other));
  const baseline = join(l.dir, "design-baselines", "history-till-1.png");
  await mkdir(join(l.dir, "design-baselines"));
  await writeFile(baseline, "approved");
  const files = async () => (await readdir(l.ctx.outDir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).sort();
  const before = await files();
  const asked = await forgetLooks(l.ctx, "design-checks/till.json", "all", false);
  assert.deepEqual(await files(), before);
  // Plans and single looks are something else.
  await forgetLooks(l.ctx, "design-checks/till.json", "plans", true);
  assert.deepEqual(await files(), before);
  await forgetLooks(l.ctx, "design-checks/till.json", "all", true);
  const after = await files();
  const removed = before.filter((f) => !after.includes(f)).map((f) => f.slice(l.ctx.outDir.length + 1));
  // Four pictures, the last result with its page, and three results. The dry run named each of them.
  assert.equal(removed.length, 9, removed.join());
  for (const f of removed) assert.ok(asked.includes(f), f);
  assert.ok(existsSync(join(evidence, "history-till-two-1.png")) && existsSync(join(runs, "r-00000000aa.json")) && existsSync(baseline));
  assert.ok(existsSync(join(l.ctx.outDir, "check-why.json")));
});

test("a picture is found by the name it was given, however long or odd the name of the part is", async () => {
  for (const component of ["a--b-", "x".repeat(53), "y".repeat(48), "z".repeat(41)]) {
    const l = await till();
    await writeFile(join(l.dir, "design-checks", `${component}.json`), JSON.stringify({ version: 1, component, url: "till.html", target: "#till", viewport: { width: 800, height: 400 } }));
    for (const end of ["now", "then-now", "12"]) await saveEvidence(l.ctx.outDir, `history-${component}-${end}`, Buffer.from("x"));
    await saveEvidence(l.ctx.outDir, "history-other-1", Buffer.from("x"));
    await forgetLooks(l.ctx, `design-checks/${component}.json`, "all", true);
    assert.deepEqual(await readdir(join(l.ctx.outDir, "evidence")), ["history-other-1.png"], component);
  }
});

test("forgetting follows no link in the report folder", async () => {
  const l = await till();
  const elsewhere = await mkdtemp(join(TEMP, "elsewhere-"));
  await mkdir(l.ctx.outDir, { recursive: true });
  for (const d of ["evidence", "runs"]) {
    await mkdir(join(elsewhere, d));
    await symlink(join(elsewhere, d), join(l.ctx.outDir, d), "junction");
  }
  await writeFile(join(elsewhere, "evidence", "history-till-1.png"), "not ours");
  await writeFile(join(elsewhere, "runs", "r-00000000aa.json"), JSON.stringify({ check: "history", part: { key: "till" } }));
  // A folder that only has such a name is no file of ours either.
  await mkdir(join(l.ctx.outDir, "check-history.json"));
  assert.doesNotMatch(await forgetLooks(l.ctx, "design-checks/till.json", "all", false), /report folder/);
  await forgetLooks(l.ctx, "design-checks/till.json", "all", true);
  assert.deepEqual([...(await readdir(join(elsewhere, "evidence"))), ...(await readdir(join(elsewhere, "runs")))], ["history-till-1.png", "r-00000000aa.json"]);
});

test("a saved look shows no check, and stays as it is", async () => {
  const l = await till();
  await yes(l);
  await runCheck(l.ctx, "rewind", { version: 1, op: "record", file: "design-checks/till.json", label: "Blue" });
  const looks = join((await storeOf(l, "till")).dir, "..", "..", "till", "records");
  const read = async () => Promise.all((await readdir(looks)).map((f) => readFile(join(looks, f), "utf8")));
  const before = await read();
  const r = await l.run({ part: "till", finding: "pays" });
  assert.equal(r.verdict, "unknown");
  assert.match(r.problems[0].detail, /"Blue".*check not recorded/);
  assert.match(r.notes.join(), /design-inspector rewind history design-checks\/till\.json/);
  await l.run({ part: "till", record: true });
  const again = await l.run({ part: "till", finding: "pays" });
  assert.equal(again.verdict, "pass");
  assert.match((again.details.show as string[]).join("\n"), /unknown {2}look-0001-[0-9a-f]{8} "Blue": a look, check not recorded/);
  assert.equal(before.length, 1);
  assert.deepEqual(await read(), before);
  // The owner can remove both together. Without a clear yes it only counts, and a foreign file stays.
  const kept = (await storeOf(l, "till")).dir;
  await writeFile(join(kept, "note.txt"), "mine");
  const all = (sure: boolean) => forgetLooks(l.ctx, "design-checks/till.json", "all", sure);
  assert.match(await all(false), /1 saved look, 1 recorded check and every plan of till/);
  assert.ok((await readdir(kept)).length > 1);
  assert.match(await all(true), /^Removed \d+ files of till/);
  assert.deepEqual(await readdir(kept), ["note.txt"]);
});

test("what could not be run is kept as not known", async () => {
  const l = await till({ redact: ["#nobody"], play: { see: { "pay-visible": "#pay" }, states: { sent: [{ op: "click", target: "#nowhere", timeoutMs: 200 }] } } });
  await yes(l);
  const r = await l.run({ part: "till", record: true });
  assert.equal(r.verdict, "unknown");
  assert.match(r.notes.join(), /No picture was kept: #nobody, listed in "redact", matches nothing/);
  const [record] = (await listCheckpoints(await storeOf(l, "till"))).records;
  assert.deepEqual(Object.fromEntries(record.checks.map((k) => [k.id, k.verdict])), { layout: "unknown", "pay-visible": "unknown", pays: "pass", "still-clock": "unknown" });
  assert.equal(record.picture, undefined);
});

test("times are written as a person says them", () => {
  assert.equal(dayOf(on(5, 3, 10, 12)), "3 May 10:12");
  assert.equal(dayOf(new Date(2001, 8, 9, 7, 5).toISOString()), "9 Sept 2001 07:05");
});

test("a record that cannot be read still has its place, and says nothing", async () => {
  const l = await settings([[on(3, 1, 8, 0), "pass"], [on(3, 2, 8, 0), "fail"], [on(3, 3, 8, 0), "pass"], [on(3, 4, 8, 0), "fail"]]);
  const { dir } = await storeOf(l, "settings");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  await writeFile(join(dir, files[2]), "{");
  const hidden = await l.run(save);
  assert.match(hidden.headline, /between 1 Mar 08:00 and 2 Mar 08:00\..*it may have held for a while/);
  await writeFile(join(dir, files[3]), "{");
  const end = await l.run(save);
  assert.equal(end.verdict, "unknown");
  assert.match(end.headline, /The last record, number 4, cannot be read/);
  for (const f of files) await writeFile(join(dir, f), "{");
  assert.match((await l.run(save)).headline, /^4 records of "settings" are there but cannot be read/);
});

test("a failure under an earlier question is not forgotten, and a lock approved again is no changed part file", async () => {
  const l = await settings([[on(3, 1, 8, 0), "fail"]]);
  const file = join(l.dir, "design-checks", "settings.json");
  await writeFile(file, (await readFile(file, "utf8")).replace('"viewport"', '"colorScheme": "dark", "viewport"'));
  for (let i = 0; i < 2; i++) await l.run({ part: "settings", record: true });
  const r = await l.run({ part: "settings" });
  assert.match(r.headline, /1 other record, made with another version of the part file, is not counted, and it saw it fail\./);
  assert.doesNotMatch(r.headline, /No check of/);
  // The same under the name of a lock: what changed is the approval.
  const store = await storeOf(l, "settings");
  const { schemaVersion: _a, id: _b, part: _c, sum: _d, picture: _e, ...draft } = (await listCheckpoints(store)).records[0];
  for (const def of ["0", "1"]) await addCheckpoint(store, { ...draft, checks: [{ id: "lock-gone", def: def.repeat(16), verdict: "pass" }] });
  assert.match((await l.run({ part: "settings", finding: "lock-gone" })).headline, /made under another approval of the lock "gone"/);
});
