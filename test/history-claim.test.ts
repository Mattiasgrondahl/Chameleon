import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeLockHolding, withHistoryLock } from "../src/history.js";

// A process that dies inside removeLockHolding leaves a staging directory, or a claim on a token
// that no later process will ever try again. Nothing else would remove them: the next holder of
// the folder lock clears the ones whose process is gone, and leaves a live process's alone.
test("leftovers of a crash inside the claim are cleared by the next lock holder, live ones kept", async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), "di-claim-sweep-"));
  const old = new Date(Date.now() - 60_000);
  const make = async (name: string, marker: string | null, mtime = old) => {
    const p = join(dir, name);
    await fs.mkdir(p);
    if (marker) {
      await fs.writeFile(join(p, marker), "");
      await fs.utimes(join(p, marker), mtime, mtime);
    }
    await fs.utimes(p, mtime, mtime);
  };
  const dead = "999999-" + "c".repeat(24);
  const mine = `${process.pid}-${"d".repeat(24)}`;
  try {
    await make(".history.lock.0123456789abcdef.claim." + dead, dead); // staging dir, crashed before rename
    await make(".history.lock.1111111111111111.claim", dead); // claim of a token nobody retries
    await make(".history.lock.2222222222222222.claim", null); // emptied by a release that crashed before rmdir
    await make(".history.lock.3333333333333333.claim", mine); // a live process holds this one
    await make(".history.lock.4444444444444444.claim." + dead, null, new Date()); // just created: may be in use
    await fs.writeFile(join(dir, "unrelated.claim"), "keep");
    await withHistoryLock(dir, async () => undefined);
    assert.deepEqual((await fs.readdir(dir)).sort(), [
      ".history.lock.3333333333333333.claim",
      ".history.lock.4444444444444444.claim." + dead,
      "unrelated.claim",
    ]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a stale claim observer cannot remove a replacement, even after a crash", async () => {
  const dir = await fs.mkdtemp(join(tmpdir(),"di-claim-"));
  const lock = join(dir,".history.lock"), token = "999999 stale";
  const path = lock+"."+createHash("sha256").update(token).digest("hex").slice(0,16)+".claim";
  const old = join(path,"999999-"+"a".repeat(24));
  const live = join(path,process.pid+"-"+"b".repeat(24));
  const original = fs.lstat;
  try {
    await fs.writeFile(lock,token);
    await fs.mkdir(path);
    await fs.writeFile(old,"");
    await fs.utimes(old,new Date(0),new Date(0));
    // Another waiter recovers the old claim, then a different owner claims it
    // between our metadata read and the actual cleanup.
    let changed = false;
    fs.lstat = (async (p: string) => {
      const result = await original(p);
      if (p === old && !changed) {
        changed = true;
        await fs.unlink(old);
        await fs.rmdir(path);
        await fs.mkdir(path);
        await fs.writeFile(live,"");
        await fs.utimes(live,new Date(0),new Date(0));
      }
      return result;
    }) as typeof fs.lstat;
    syncBuiltinESMExports();
    assert.equal(await removeLockHolding(lock,token),false);
    assert.ok(changed);
    assert.equal(await removeLockHolding(lock,token),false);
    assert.equal(await fs.readFile(live,"utf8"),"");
    assert.equal(await fs.readFile(lock,"utf8"),token);
    await fs.unlink(live);
    await fs.writeFile(old,"");
    await fs.utimes(old,new Date(0),new Date(0));
    assert.equal(await removeLockHolding(lock,token),false);
    assert.equal(await removeLockHolding(lock,token),true);
    assert.deepEqual(await fs.readdir(dir),[]);
  } finally {
    fs.lstat = original;
    syncBuiltinESMExports();
    await fs.rm(dir,{recursive:true,force:true});
  }
});
