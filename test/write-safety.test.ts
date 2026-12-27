// A failed report write must not advance the loop or damage the last good report, and two
// inspections at once must not lose a round. Compare mode only (no browser), disposable folders.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { runInspection } from "../src/inspect.js";
import { makePng } from "./helpers.js";

const made: string[] = [];
after(async () => {
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "di-write-"));
  made.push(dir);
  await writeFile(join(dir, "ref.png"), await makePng(120, 60, [{ x: 10, y: 10, width: 40, height: 20, color: "#2563eb" }]));
  await writeFile(join(dir, "cur.png"), await makePng(120, 60, [{ x: 10, y: 10, width: 40, height: 20, color: "#dc2626" }]));
  const out = join(dir, "out");
  const run = (reset = false) => runInspection({ reference: join(dir, "ref.png"), current: join(dir, "cur.png"), outDir: out, reset });
  const rounds = async () => JSON.parse(await readFile(join(out, "history.json"), "utf8")).iterations.length as number;
  return { out, run, rounds };
}

test("a failed report write keeps the history and the last report, and the retry is the same round", async () => {
  const { out, run, rounds } = await setup();
  const first = await run(true);
  assert.equal(first.progress.iteration, 1);
  const before = await readFile(join(out, "report.json"), "utf8");

  // Something that is not a report file sits where report.html goes: the write is refused.
  await rm(join(out, "report.html"));
  await mkdir(join(out, "report.html"));
  await assert.rejects(run(), /Refused to write/);
  assert.equal(await rounds(), 1, "the failed inspection was not recorded");
  assert.equal(await readFile(join(out, "report.json"), "utf8"), before, "the last good report is untouched");
  assert.deepEqual((await readdir(out)).filter((n) => n.endsWith(".tmp") || n.endsWith(".lock")), [], "no temp or lock files left");

  await rm(join(out, "report.html"), { recursive: true });
  const retry = await run();
  assert.equal(retry.progress.iteration, 2, "the retry is the round that failed, not a later one");
  assert.equal(await rounds(), 2);
});

test("two inspections at once each get their own round", async () => {
  const { run, rounds } = await setup();
  await run(true);
  const [a, b] = await Promise.all([run(), run()]);
  assert.deepEqual([a.progress.iteration, b.progress.iteration].sort(), [2, 3]);
  assert.equal(await rounds(), 3);
});

test("review: a move that fails between the renames leaves the whole previous report, not a mix", async () => {
  const { replaceFiles } = await import("../src/report.js");
  const { rename } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "di-write-mix-"));
  made.push(dir);
  const names = ["report.json", "report.html", "diff.png", "current.png", "reference.png"];
  for (const n of names) await writeFile(join(dir, n), `A-${n}`);
  // Each failure point in turn: while moving old files aside, and while moving new files in.
  for (let failAt = 1; failAt <= 10; failAt++) {
    let calls = 0;
    const move = async (from: string, to: string) => {
      if (++calls === failAt) throw Object.assign(new Error("EPERM: held open"), { code: "EPERM" });
      await rename(from, to);
    };
    await assert.rejects(replaceFiles(names.map((n) => [join(dir, n), `B-${n}`] as [string, string]), move), /EPERM/);
    for (const n of names) assert.equal(await readFile(join(dir, n), "utf8"), `A-${n}`, `fail at move ${failAt}: ${n}`);
    assert.deepEqual((await readdir(dir)).filter((f) => f.startsWith(".")), [], `fail at move ${failAt}: no temp or backup left`);
  }
  await replaceFiles(names.map((n) => [join(dir, n), `B-${n}`] as [string, string]));
  for (const n of names) assert.equal(await readFile(join(dir, n), "utf8"), `B-${n}`);
});

test("review: leftovers of a killed inspection are put back or removed", async () => {
  const { sweepLeftovers } = await import("../src/report.js");
  const dir = await mkdtemp(join(tmpdir(), "di-write-sweep-"));
  made.push(dir);
  // pid 999999 is not running; the backup's target is missing, so it goes back.
  await writeFile(join(dir, ".report.json.999999.abcdef12.bak"), "old");
  await writeFile(join(dir, ".report.html.999999.abcdef12.tmp"), "half");
  await writeFile(join(dir, "diff.png"), "new");
  await writeFile(join(dir, ".diff.png.999999.abcdef12.bak"), "old");
  await sweepLeftovers(dir);
  assert.deepEqual((await readdir(dir)).sort(), ["diff.png", "report.json"]);
  assert.equal(await readFile(join(dir, "report.json"), "utf8"), "old");
  assert.equal(await readFile(join(dir, "diff.png"), "utf8"), "new");
});

test("review: a lock left by a dead process is taken over at once; a stale lock is taken by one waiter only", async () => {
  const { withHistoryLock } = await import("../src/history.js");
  const { utimes } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "di-write-lock-"));
  made.push(dir);
  await writeFile(join(dir, ".history.lock"), "999999 deadbeef0000");
  const start = Date.now();
  await withHistoryLock(dir, async () => undefined);
  assert.ok(Date.now() - start < 5000, `took ${Date.now() - start} ms`);
  let inside = 0;
  let most = 0;
  for (let trial = 0; trial < 30; trial++) {
    // The live pid of this process, but ten minutes old: stale by age.
    await writeFile(join(dir, ".history.lock"), `${process.pid} stale${trial}`);
    const old = new Date(Date.now() - 600_000);
    await utimes(join(dir, ".history.lock"), old, old);
    await Promise.all(
      [1, 2, 3].map(() =>
        withHistoryLock(dir, async () => {
          inside++;
          most = Math.max(most, inside);
          await new Promise((r) => setTimeout(r, 15));
          inside--;
        }),
      ),
    );
  }
  assert.equal(most, 1, "never two holders at once");
  assert.deepEqual((await readdir(dir)).filter((f) => f.startsWith(".history.lock")), [], "no lock or aside file left");
});

// The take-over used to move the lock aside, check it, and put a wrong one back with link(). While
// it was aside a third process could create a lock, and the holder whose lock had been moved then
// shared the folder with it. Each step is checked here on its own, in a fixed order: no timing.
test("a late take-over never touches a lock that is in use, and the lock is never moved away", async () => {
  const { removeLockHolding, withHistoryLock } = await import("../src/history.js");
  const { utimes } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "di-write-claim-"));
  made.push(dir);
  const lock = join(dir, ".history.lock");
  const names = async () => (await readdir(dir)).filter((f) => f.startsWith(".history.lock")).sort();

  // Waiter A saw the stale lock "S". Before it acts, waiter B took S over and now holds the folder.
  // A's take-over of S must leave B's lock where it is: a third process still cannot create one.
  await writeFile(lock, "4242 fresh-holder-B");
  assert.equal(await removeLockHolding(lock, "999999 stale-S"), false);
  assert.equal(await readFile(lock, "utf8"), "4242 fresh-holder-B");
  await assert.rejects(writeFile(lock, "4343 third-C", { flag: "wx" }), /EEXIST/);
  assert.deepEqual(await names(), [".history.lock"], "no claim or aside file left");

  // The lock that was seen is removed, once.
  assert.equal(await removeLockHolding(lock, "4242 fresh-holder-B"), true);
  assert.equal(await removeLockHolding(lock, "4242 fresh-holder-B"), false);
  assert.deepEqual(await names(), []);

  // While one process holds the claim on a token, a second one does not remove that lock.
  await writeFile(lock, "999999 stale-S");
  const { createHash } = await import("node:crypto");
  const claim = `${lock}.${createHash("sha256").update("999999 stale-S").digest("hex").slice(0, 16)}.claim`;
  await writeFile(claim, "5555");
  assert.equal(await removeLockHolding(lock, "999999 stale-S"), false);
  assert.equal(await readFile(lock, "utf8"), "999999 stale-S");
  assert.deepEqual(await names(), [".history.lock", claim.slice(dir.length + 1)].sort(), "a live claim is left alone");

  // A claim left by a process that died is cleared, and the stale lock is then taken over.
  const old = new Date(Date.now() - 60_000);
  await utimes(claim, old, old);
  let ran = false;
  await withHistoryLock(dir, async () => {
    ran = true;
    assert.match(await readFile(lock, "utf8"), new RegExp(`^${process.pid} `), "the new holder's own lock");
  });
  assert.ok(ran);
  assert.deepEqual(await names(), [], "lock and claim are gone after the run");
});

// An owner that is slow enough to be judged stale releases only its own lock.
test("a holder whose lock was taken over does not remove the new holder's lock", async () => {
  const { withHistoryLock } = await import("../src/history.js");
  const dir = await mkdtemp(join(tmpdir(), "di-write-own-"));
  made.push(dir);
  const lock = join(dir, ".history.lock");
  await withHistoryLock(dir, async () => {
    // Someone took this lock over and holds the folder now.
    await rm(lock);
    await writeFile(lock, "4242 new-holder");
  });
  assert.equal(await readFile(lock, "utf8"), "4242 new-holder");
});

test("review: an unreadable history is reported, not replaced; updateHistory takes the lock", async () => {
  const { updateHistory } = await import("../src/history.js");
  const { out, run } = await setup();
  await run(true);
  await run();
  const before = await readFile(join(out, "history.json"), "utf8");
  await writeFile(join(out, "history.json"), before.slice(0, -3));
  await assert.rejects(run(), /could not be read \(it is not valid JSON\)/);
  assert.equal(await readFile(join(out, "history.json"), "utf8"), before.slice(0, -3), "left for the user to look at");
  assert.equal((await run(true)).progress.iteration, 1, "reset starts a new loop");
  const fresh = await mkdtemp(join(tmpdir(), "di-write-upd-"));
  made.push(fresh);
  const res = { matchRatio: 1, findings: [], warnings: [] } as unknown as Parameters<typeof updateHistory>[1];
  await Promise.all([updateHistory(fresh, res, { signature: "s" }), updateHistory(fresh, res, { signature: "s" })]);
  assert.equal(JSON.parse(await readFile(join(fresh, "history.json"), "utf8")).iterations.length, 2);
});
