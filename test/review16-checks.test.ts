// The checks on pictures and pages say what was looked at: every box, not only the largest, and no
// "all fine" beside "not known".
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import type { CheckContext } from "../src/checks/page.js";
import { runCheck } from "../src/checks/run.js";
import { browserAvailable, closeSharedBrowser, rects } from "./checks-fixtures.js";

let root = "";
before(async () => {
  root = await mkdtemp(join(tmpdir(), "di-checks16-"));
});
after(async () => {
  await closeSharedBrowser();
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
});
const ready = await browserAvailable();
const web = { timeout: 180_000, skip: ready ? false : "no browser" };

async function lab() {
  const dir = await mkdtemp(join(root, "p-"));
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => resolve(dir, p), pageUrl: (u) => pathToFileURL(resolve(dir, u)).href };
  const game = async (reference: Box[], current: Box[], more: object = {}) => {
    await writeFile(join(dir, "a.png"), await rects(1000, 600, "#182028", reference));
    await writeFile(join(dir, "b.png"), await rects(1000, 600, "#182028", current));
    return runCheck(ctx, "game", { version: 1, reference: { image: "a.png" }, current: { image: "b.png" }, ...more });
  };
  return { dir, ctx, game };
}
type Box = { x: number; y: number; w: number; h: number; fill: string };
/** So many equal slots, 12 in a row. */
const slots = (n: number, size = 40): Box[] => Array.from({ length: n }, (_, i) => ({ x: 10 + (i % 12) * 70, y: 10 + Math.floor(i / 12) * 70, w: size, h: size, fill: "#d8b050" }));
const small: Box = { x: 940, y: 540, w: 20, h: 20, fill: "#e02020" };

test("game: a small box that is missing is seen, however many larger ones there are", async () => {
  const l = await lab();
  const r = await l.game([...slots(60), small], slots(60));
  assert.equal(r.verdict, "unknown");
  assert.match(JSON.stringify(r.problems), /1 box like the one at \(940, 540\), 20x20; this screen has 0/);
});

test("game: the same picture with more than 60 equal boxes is a pass", async () => {
  const l = await lab();
  const r = await l.game(slots(72), slots(72));
  assert.deepEqual([r.verdict, r.problems.length], ["pass", 0]);
});

test("game: two pairs with one name are both judged, also one named as the tool names its own", async () => {
  const l = await lab();
  const [a, b] = [{ x: 100, y: 100, w: 80, h: 40, fill: "#3080e0" }, { x: 500, y: 100, w: 80, h: 40, fill: "#30c060" }];
  const box = (r: Box, dx = 0) => ({ x: r.x + dx, y: r.y, width: r.w, height: r.h });
  const moved = [{ ...a, x: a.x + 60 }, b];
  const twice = await l.game([a, b], moved, { auto: false, pairs: [{ id: "button", reference: box(a), current: box(a, 60) }, { id: "button", reference: box(b), current: box(b) }] });
  assert.equal(twice.verdict, "fail");
  const own = await l.game([a, b], moved, { pairs: [{ id: "auto-1", reference: box(a), current: box(a, 60) }] });
  assert.equal(own.verdict, "fail");
});

test("game: what lies under a mask is not counted as missing", async () => {
  const l = await lab();
  const r = await l.game([...slots(3), small], slots(3), { masks: [{ x: small.x, y: small.y, width: small.w, height: small.h }] });
  assert.equal(r.verdict, "pass", JSON.stringify(r.problems));
});

test("regions: the reply says when it lists only some, and the file has all", async () => {
  const l = await lab();
  await writeFile(join(l.dir, "a.png"), await rects(1000, 600, "#182028", slots(72)));
  const r = await runCheck(l.ctx, "regions", { version: 1, image: "a.png", maxRegions: 200 });
  assert.equal((r.details.regions as unknown[]).length, 40);
  assert.ok(r.notes.some((n) => /lists 40 of 72 regions/.test(n)), r.notes.join("\n"));
  const kept = JSON.parse(await readFile(join(l.ctx.outDir, "check-regions.json"), "utf8")) as { regions?: unknown[]; details?: { regions?: unknown[] } };
  assert.equal((kept.regions ?? kept.details?.regions)?.length, 72);
});

test("scenario and stress: the headline says why nothing is known", web, async () => {
  const l = await lab();
  await writeFile(join(l.dir, "many.html"), `<!doctype html><body>${"<i>x</i> ".repeat(1700)}`);
  const many = await runCheck(l.ctx, "scenario", { version: 1, scenario: "many", url: "many.html", viewport: { width: 600, height: 400 }, steps: [{ op: "capture", state: "start" }] });
  assert.equal(many.verdict, "unknown");
  assert.equal(many.headline, "1 of 1 state could not be judged.");
  await writeFile(join(l.dir, "empty.html"), "<!doctype html><body>");
  const empty = await runCheck(l.ctx, "stress", { version: 1, url: "empty.html", from: 400, to: 404 });
  assert.deepEqual([empty.verdict, empty.headline], ["unknown", "The page shows nothing: no words, no picture and no box."]);
});
