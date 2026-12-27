// Windows refuses a file that is just being removed ("operation not permitted"). An inspection that
// starts at that moment waits for it; one in a folder it cannot write to still fails, and soon.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { withHistoryLock } from "../src/history.js";

const windows = process.platform === "win32" ? false : "Windows only";

/** Makes `file` one that is being removed, and lets go of it when told to. */
async function removing(file: string) {
  const script = `$ErrorActionPreference='Stop'; $s=[IO.FileShare]'ReadWrite,Delete'
$a=[IO.File]::Open($env:LOCK_FILE,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,$s)
$b=New-Object IO.FileStream -ArgumentList @($env:LOCK_FILE,[IO.FileMode]::Open,[IO.FileAccess]::Read,$s,[int]4096,[IO.FileOptions]::DeleteOnClose)
$b.Close(); [Console]::Out.WriteLine('ready'); [void][Console]::In.ReadLine(); $a.Close()`;
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, LOCK_FILE: file }, stdio: ["pipe", "pipe", "inherit"] });
  const gone = new Promise<void>((r) => child.once("exit", () => r()));
  await new Promise<void>((r, no) => {
    child.stdout.once("data", () => r());
    child.once("exit", () => no(new Error("the helper stopped")));
  });
  return { release: () => (child.stdin.end("\n"), gone) };
}

test("a lock that is just being removed is waited for, but not without end", { skip: windows, timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-lock-gone-"));
  const held = await removing(join(dir, ".history.lock"));
  try {
    await assert.rejects(withHistoryLock(dir, async () => "in", 300), { code: "EPERM" });
    const waiting = withHistoryLock(dir, async () => "in");
    setTimeout(() => void held.release(), 300);
    assert.equal(await waiting, "in");
  } finally {
    await held.release();
    await rm(dir, { recursive: true, force: true });
  }
});
