import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auto } from "../src/front/auto.js";
import { requiredChecks, stillId } from "../src/front/checks-of.js";
import { cssChanges } from "../src/front/cli.js";
import { confinePath, confineUrl } from "../src/confine.js";

test("a part named next to a recipe of another part is refused", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "di-both-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  await mkdir(join(dir, "design-checks", "recipes"), { recursive: true });
  for (const name of ["one", "two"]) await writeFile(join(dir, "design-checks", `${name}.json`), JSON.stringify({ version: 1, component: name, url: "p.html", target: "body", viewport: { width: 800, height: 600 } }));
  await writeFile(join(dir, "design-checks", "recipes", "saved.json"), JSON.stringify({ schemaVersion: 1, name: "saved", targetKey: "one", task: "check" }));
  const ctx = { baseDir: dir, outDir: join(dir, "out"), readPath: (p: string) => confinePath(p, { baseDir: dir }), pageUrl: (u: string) => confineUrl(u, { baseDir: dir }) } as unknown as Parameters<typeof auto>[0];
  await assert.rejects(auto(ctx, { recipe: "saved", part: "two" }), /is about the part "one", not "two"/);
});

test("a semicolon between quotes or brackets does not end a CSS declaration", () => {
  assert.deepEqual(cssChanges('.a { background: url("data:image/png;base64,AA"); content: "x;y:z"; gap: 4px }').map((c) => [c.property, c.value]), [["background", 'url("data:image/png;base64,AA")'], ["content", '"x;y:z"'], ["gap", "4px"]]);
});

test('".card" and "#card" can both be kept, and a selector alone keeps its name', () => {
  const keep = [".card", "#card", "#nav"];
  const ids = requiredChecks({ part: { keep, checks: [] } } as unknown as Parameters<typeof requiredChecks>[0]);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(stillId("#nav", keep), "still-nav");
});
