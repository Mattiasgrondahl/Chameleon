import assert from "node:assert/strict";
import { mkdir, mkdtemp as mkdtempRaw, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, InputError, launchBrowser, plainNavigationError } from "../src/capture.js";
import {
  maskCoverageWarning,
  maskedShare,
  RETINA_REFERENCE_CODE,
  retinaReferenceWarning,
  retinaWidthWarning,
  runInspection,
} from "../src/inspect.js";

// Every temp folder is recorded so the file-level hook below can remove it.
const made: string[] = [];
async function mkdtemp(prefix: string): Promise<string> {
  const d = await mkdtempRaw(prefix);
  made.push(d);
  return d;
}
after(async () => {
  await closeSharedBrowser();
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 3 });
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

/** A flat PNG of one colour, written to dir/name. */
async function png(dir: string, name: string, width: number, height: number): Promise<string> {
  const path = join(dir, name);
  await sharp({ create: { width, height, channels: 3, background: "#336699" } }).png().toFile(path);
  return path;
}

test("plainNavigationError maps the common network errors to one sentence with a next step", () => {
  const url = new URL("http://localhost:3000/");
  assert.match(plainNavigationError("net::ERR_CONNECTION_REFUSED at http://localhost:3000/", url)!, /Nothing is answering.*Start your dev server/);
  assert.match(plainNavigationError("net::ERR_NAME_NOT_RESOLVED at x", url)!, /could not be found/);
  assert.match(plainNavigationError("net::ERR_CERT_AUTHORITY_INVALID at x", url)!, /certificate.*ignoreHTTPSErrors/);
  assert.match(plainNavigationError("net::ERR_CONNECTION_RESET at x", url)!, /closed the connection/);
  assert.match(plainNavigationError("net::ERR_UNSAFE_PORT at x", new URL("http://localhost:6000/"))!, /refuses to open port 6000/);
  assert.equal(plainNavigationError("net::ERR_SOMETHING_ELSE", url), undefined);
});

test("retinaReferenceWarning fires for about 2x and 3x widths only", () => {
  assert.match(retinaReferenceWarning(2880, 1440)!, /2x \(retina\)/);
  assert.match(retinaReferenceWarning(1170, 390)!, /3x/);
  assert.equal(retinaReferenceWarning(1440, 1440), undefined);
  assert.equal(retinaReferenceWarning(1600, 1440), undefined);
});

test("retinaWidthWarning flags common 2x/3x export widths and never normal 1x widths", () => {
  assert.match(retinaWidthWarning(2880, 1800)!, /2x \(retina\) export of a 1440px design.*referenceScale 2/);
  assert.match(retinaWidthWarning(1170, 2532)!, /3x .* 390px design/);
  for (const w of [1440, 1920, 1280, 1366, 800]) assert.equal(retinaWidthWarning(w, 900), undefined, String(w));
});

test("default flow (no width): a 2880px reference still gets the retina warning", async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const dir = await mkdtemp(join(tmpdir(), "di-ux-retina-default-"));
  const ref = await png(dir, "ref.png", 2880, 400);
  const page = join(dir, "page.html");
  await writeFile(page, '<!doctype html><body style="margin:0;background:#336699"></body>');
  const r = await runInspection({ reference: ref, url: pathToFileURL(page).href, outDir: join(dir, "out"), baseDir: dir, reuseBrowser: true });
  assert.match(r.result.warnings[0], /common size for a 2x \(retina\) export of a 1440px design/);
  assert.deepEqual(r.warningCodes, [RETINA_REFERENCE_CODE]);
});

test("maskedShare counts overlapping masks once; small masks give no warning", () => {
  const canvas = { width: 400, height: 200 };
  assert.equal(maskedShare(undefined, canvas), 0);
  assert.equal(maskedShare([{ x: 0, y: 0, width: 400, height: 200 }], canvas), 1);
  assert.equal(maskedShare([{ x: 0, y: 0, width: 200, height: 200 }, { x: 0, y: 0, width: 200, height: 200 }], canvas), 0.5);
  assert.equal(maskCoverageWarning(0.1), undefined);
  assert.match(maskCoverageWarning(0.6)!, /hide 60%.*not reported/);
});

test("a mask over the whole image warns instead of reporting a clean match", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-mask-"));
  const ref = await png(dir, "ref.png", 200, 100);
  const cur = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#dc2626" } }).png().toFile(join(dir, "cur.png")).then(() => join(dir, "cur.png"));
  const r = await runInspection({ reference: ref, current: cur, masks: [{ x: 0, y: 0, width: 200, height: 100 }], outDir: join(dir, "out"), baseDir: dir });
  assert.match(r.result.warnings[0], /masks hide 100% of the image.*means nothing/);
});

test("a 2x reference gets the retina warning first; referenceScale removes the need for it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-retina-"));
  const ref = await png(dir, "ref.png", 400, 200);
  const cur = await png(dir, "cur.png", 200, 100);
  const warned = await runInspection({ reference: ref, current: cur, outDir: join(dir, "out1"), baseDir: dir });
  assert.match(warned.result.warnings[0], /looks like a 2x \(retina\) export/);
  assert.deepEqual(warned.warningCodes, [RETINA_REFERENCE_CODE]);
  assert.deepEqual(warned.result.warningCodes, ["retina-reference"]);

  const scaled = await runInspection({ reference: ref, current: cur, referenceScale: 2, outDir: join(dir, "out2"), baseDir: dir });
  assert.equal(scaled.result.referenceSize.width, 200);
  assert.deepEqual(scaled.warningCodes, []);
  assert.ok(!scaled.result.warnings.some((w) => /retina/.test(w)));
});

test("referenceScale outside 1..8 is an InputError", async () => {
  await assert.rejects(runInspection({ reference: "a.png", current: "b.png", referenceScale: 0.5 }), InputError);
  await assert.rejects(runInspection({ reference: "a.png", current: "b.png", referenceScale: Number.NaN }), InputError);
});

test("unreadable inputs give plain messages that name the path and what to do", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-input-"));
  const good = await png(dir, "good.png", 20, 20);
  const text = join(dir, "notes.txt");
  await writeFile(text, "not an image");
  const run = (reference: string, current = good) => runInspection({ reference, current, outDir: join(dir, "out"), baseDir: dir });

  await assert.rejects(run(join(dir, "missing.png")), (e: Error) => e instanceof InputError && /missing\.png could not be read: the file was not found/.test(e.message));
  await assert.rejects(run(dir), (e: Error) => e instanceof InputError && /is a folder, not an image/.test(e.message));
  await assert.rejects(run(text), (e: Error) => e instanceof InputError && /notes\.txt is not a PNG, JPEG or WebP image\. Export the design as a PNG at 1x/.test(e.message));
  await assert.rejects(run(good, text), (e: Error) => e instanceof InputError && /Current screenshot .*notes\.txt is not a PNG/.test(e.message));
});

test("a report folder that holds the user's own reference image is refused before anything is written", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-overwrite-"));
  const out = join(dir, "out");
  await mkdir(out);
  const ref = await png(out, "reference.png", 20, 20);
  const cur = await png(dir, "cur.png", 20, 20);
  await assert.rejects(
    runInspection({ reference: ref, current: cur, outDir: out, baseDir: dir }),
    (e: Error) => e instanceof InputError && /would overwrite it/.test(e.message),
  );
  // The same for the current screenshot.
  const cur2 = await png(out, "current.png", 20, 20);
  const ref2 = await png(dir, "ref2.png", 20, 20);
  await assert.rejects(runInspection({ reference: ref2, current: cur2, outDir: out, baseDir: dir }), /would overwrite it/);
  // A different file name in the same folder is fine.
  const other = await png(out, "mydesign.png", 20, 20);
  await runInspection({ reference: other, current: cur, outDir: out, baseDir: dir });
});

test("a folder passed as the page gives a clear InputError", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-ux-dir-"));
  const ref = await png(dir, "ref.png", 20, 20);
  await assert.rejects(
    runInspection({ reference: ref, url: dir, outDir: join(dir, "out"), baseDir: dir }),
    (e: Error) => e instanceof InputError && /is a folder, not a page/.test(e.message),
  );
});

test("capture works under a strict style-src CSP, and an SVG document is a clear InputError", async (t) => {
  if (!(await browserAvailable())) {
    t.skip("No browser. Run: npx playwright@1.66.0 install chromium --no-shell");
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), "di-ux-capture-"));
  const html = join(dir, "csp.html");
  await writeFile(
    html,
    `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'none'"></head>` +
      `<body><p>hello</p></body></html>`,
  );
  const ok = await capturePage({ url: pathToFileURL(html).href, width: 300, height: 200 });
  assert.ok(ok.screenshot.length > 0);
  assert.ok(ok.elements.length > 0);
  assert.ok(!ok.warnings.some((w) => /security policy/.test(w)), "adopted stylesheet should work under CSP");

  const svg = join(dir, "pic.svg");
  await writeFile(svg, `<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="red"/></svg>`);
  await assert.rejects(
    capturePage({ url: pathToFileURL(svg).href, width: 100, height: 100 }),
    (e: Error) => e instanceof InputError && /not an HTML page/.test(e.message),
  );
});

test("a dead local server gives the plain connection-refused InputError", async (t) => {
  if (!(await browserAvailable())) {
    t.skip("No browser. Run: npx playwright@1.66.0 install chromium --no-shell");
    return;
  }
  // A port that was just free and is closed again: the connection is refused at once.
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((r) => server.close(() => r()));
  await assert.rejects(
    capturePage({ url: `http://127.0.0.1:${port}/`, width: 100, height: 100, timeoutMs: 10_000 }),
    (e: Error) => e instanceof InputError && /Nothing is answering at http:\/\/127\.0\.0\.1:\d+\/.*Start your dev server/.test(e.message),
  );
});
