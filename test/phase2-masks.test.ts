// Mask behaviour, tested by what comes out (no finding under a mask, no value read off the mask
// paint, changes next to a mask still found, a partly masked element reported only on its visible
// part). Mutation check (2026-12-17): removing the mask paint makes these tests fail. Removing the
// masked-element filter or the readsMask filter in src/compare.ts does not: in every case tried
// (an element 60%, 90% and 96% under a mask) the colour analysis reads only differing pixels, so
// no mask paint reaches a finding anyway. Those two filters are kept as a safety net.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import { runInspection } from "../src/inspect.js";
import { makePng } from "./helpers.js";

const made: string[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function browserAvailable(): Promise<boolean> {
  try {
    await (await launchBrowser()).close();
    return true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return false;
  }
}

const AD = { x: 120, y: 20, width: 60, height: 40 };

test("pixel diff: a difference fully under a mask is ignored, the same difference unmasked is found", async () => {
  const ref = await loadImage(await makePng(240, 120, [{ ...AD, color: "#2563eb" }]));
  const cur = await loadImage(await makePng(240, 120, [{ ...AD, color: "#dc2626" }]));
  const open = await compareImages(ref, cur);
  assert.ok(open.findings.length > 0, "unmasked difference is reported");
  assert.ok(open.matchRatio < 0.95);

  const masked = await compareImages(ref, cur, { masks: [{ x: AD.x - 4, y: AD.y - 4, width: AD.width + 8, height: AD.height + 8 }] });
  assert.equal(masked.findings.length, 0, JSON.stringify(masked.findings.map((f) => f.category)));
  assert.equal(masked.matchRatio, 1, "masked pixels do not count against the match");
});

test("pixel diff: a mask only hides its own area; a difference next to it is still found", async () => {
  const other = { x: 20, y: 20, width: 40, height: 40 };
  const ref = await loadImage(await makePng(240, 120, [{ ...AD, color: "#2563eb" }, { ...other, color: "#111111" }]));
  const cur = await loadImage(await makePng(240, 120, [{ ...AD, color: "#dc2626" }, { ...other, color: "#16a34a" }]));
  const r = await compareImages(ref, cur, { masks: [{ x: AD.x - 4, y: AD.y - 4, width: AD.width + 8, height: AD.height + 8 }] });
  assert.ok(r.findings.length > 0);
  for (const f of r.findings) {
    const reg = f.region!;
    assert.ok(reg.x + reg.width <= AD.x - 4 || reg.x >= AD.x + AD.width + 4, `finding inside the mask: ${JSON.stringify(reg)}`);
  }
});

test("DOM analysis: an element under a mask gets no finding; the same change unmasked does", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const dir = await mkdtemp(join(tmpdir(), "di-p2-mask-"));
  made.push(dir);
  const page = (badge: string) =>
    `<!doctype html><body style="margin:0;background:#fff;font:16px Arial">` +
    `<div style="position:absolute;left:20px;top:20px;width:160px;height:60px;background:#e5e7eb"></div>` +
    `<div class="badge" style="position:absolute;left:220px;top:30px;width:80px;height:40px;background:${badge};border-radius:6px"></div></body>`;
  await writeFile(join(dir, "ref.html"), page("#2563eb"));
  await writeFile(join(dir, "cur.html"), page("#dc2626"));
  const shot = await launchBrowser();
  try {
    const p = await shot.newPage({ viewport: { width: 340, height: 100 } });
    await p.goto(pathToFileURL(join(dir, "ref.html")).href);
    await writeFile(join(dir, "ref.png"), await p.screenshot());
  } finally {
    await shot.close();
  }
  const run = (masks: { x: number; y: number; width: number; height: number }[] | undefined, out: string) =>
    runInspection({ reference: join(dir, "ref.png"), url: pathToFileURL(join(dir, "cur.html")).href, masks, outDir: join(dir, out), baseDir: dir, reuseBrowser: true });

  const open = await run(undefined, "open");
  assert.ok(open.result.findings.some((f) => f.element?.includes("badge")), "unmasked badge change is reported on the badge");

  const masked = await run([{ x: 214, y: 24, width: 92, height: 52 }], "masked");
  assert.equal(masked.result.findings.length, 0, JSON.stringify(masked.result.findings.map((f) => `${f.category} ${f.element} ${f.actual}`)));
});

test("DOM analysis: a masked element next to a real change gets no finding read off the mask paint", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const dir = await mkdtemp(join(tmpdir(), "di-p2-mask2-"));
  made.push(dir);
  // The badge (masked) changes colour; the tag right next to it (not masked) changes colour too,
  // so there are differing pixels near the badge and its findings are not dropped for lack of them.
  const page = (badge: string, tag: string) =>
    `<!doctype html><body style="margin:0;background:#fff;font:16px Arial">` +
    `<div class="badge" style="position:absolute;left:40px;top:30px;width:80px;height:40px;background:${badge};border-radius:6px"></div>` +
    `<div class="tag" style="position:absolute;left:128px;top:30px;width:60px;height:40px;background:${tag}"></div></body>`;
  await writeFile(join(dir, "ref.html"), page("#2563eb", "#111827"));
  await writeFile(join(dir, "cur.html"), page("#dc2626", "#16a34a"));
  const shot = await launchBrowser();
  try {
    const p = await shot.newPage({ viewport: { width: 240, height: 100 } });
    await p.goto(pathToFileURL(join(dir, "ref.html")).href);
    await writeFile(join(dir, "ref.png"), await p.screenshot());
  } finally {
    await shot.close();
  }
  const r = await runInspection({
    reference: join(dir, "ref.png"),
    url: pathToFileURL(join(dir, "cur.html")).href,
    masks: [{ x: 38, y: 28, width: 84, height: 44 }],
    outDir: join(dir, "out"),
    baseDir: dir,
    reuseBrowser: true,
  });
  assert.ok(r.result.findings.some((f) => f.element?.includes("tag")), "the unmasked change is reported");
  const onBadge = r.result.findings.filter((f) => f.element?.includes("badge"));
  assert.deepEqual(onBadge.map((f) => `${f.category} ${f.actual}`), [], "nothing reported on the masked badge");
});

test("DOM analysis: a partly masked element (60% under the mask) gets no finding read off the mask paint", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const dir = await mkdtemp(join(tmpdir(), "di-p2-mask3-"));
  made.push(dir);
  // The badge changes colour; the mask covers its left 60%, so most of what the analyser would
  // sample there is mask paint. The tag beyond it changes too and must still be reported.
  const page = (badge: string, tag: string) =>
    `<!doctype html><body style="margin:0;background:#fff;font:16px Arial">` +
    `<div class="badge" style="position:absolute;left:40px;top:30px;width:100px;height:40px;background:${badge}"></div>` +
    `<div class="tag" style="position:absolute;left:170px;top:30px;width:50px;height:40px;background:${tag}"></div></body>`;
  await writeFile(join(dir, "ref.html"), page("#2563eb", "#111827"));
  await writeFile(join(dir, "cur.html"), page("#dc2626", "#16a34a"));
  const shot = await launchBrowser();
  try {
    const p = await shot.newPage({ viewport: { width: 260, height: 100 } });
    await p.goto(pathToFileURL(join(dir, "ref.html")).href);
    await writeFile(join(dir, "ref.png"), await p.screenshot());
  } finally {
    await shot.close();
  }
  const r = await runInspection({
    reference: join(dir, "ref.png"),
    url: pathToFileURL(join(dir, "cur.html")).href,
    masks: [{ x: 40, y: 30, width: 60, height: 40 }],
    outDir: join(dir, "out"),
    baseDir: dir,
    reuseBrowser: true,
  });
  assert.ok(r.result.findings.some((f) => f.element?.includes("tag")), "the unmasked change is reported");
  const grey = r.result.findings.filter((f) => /#(7f7f7f|808080|818181|7e7e7e)/i.test(`${f.expected} ${f.actual}`));
  assert.deepEqual(grey.map((f) => `${f.category} ${f.element} ${f.expected}`), [], "no value read off the mask paint");
  const onBadge = r.result.findings.filter((f) => f.element?.includes("badge") && (f.region ? f.region.x < 100 : false));
  assert.deepEqual(onBadge.map((f) => `${f.category} ${f.expected}`), [], "no finding located mostly under the mask");
});
