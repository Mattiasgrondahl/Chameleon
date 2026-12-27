// A page URL's credentials, query and fragment never reach what people or the agent read:
// warnings, errors, report.json, report.html, history.json and CLI output. Local servers and
// fictional markers only.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { closeSharedBrowser, launchBrowser, redactText, redactUrl, shownMessage, shownResource } from "../src/capture.js";
import { runInspection } from "../src/inspect.js";
import { makePng } from "./helpers.js";

const MARK = "FICTIONAL_SECRET_7Q2";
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

async function listen(server: Server): Promise<number> {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as { port: number }).port;
}

test("redactText removes credentials, query and fragment from every URL in a message", () => {
  const msg = `page.goto: net::ERR_CONNECTION_REFUSED at http://user:${MARK}@127.0.0.1:9/a?token=${MARK}#${MARK}.`;
  const out = redactText(msg);
  assert.doesNotMatch(out, new RegExp(MARK));
  assert.match(out, /http:\/\/127\.0\.0\.1:9\/a\?…\.$/);
  assert.equal(redactUrl(`ws://h/x?k=${MARK}`), "ws://h/x?…");
});

test("a local file the page needs is named relative to the page, without local folder names", () => {
  const page = new URL("file:///C:/Users/FICTIONAL_USER/site/index.html");
  assert.equal(shownResource("file:///C:/Users/FICTIONAL_USER/site/img/logo%20x.png", page), "img/logo x.png");
  assert.equal(shownResource("file:///C:/Users/FICTIONAL_USER/other/font.woff2", page), "…/font.woff2");
  assert.equal(shownResource(`http://127.0.0.1:5/a.css?k=${MARK}`, page), "http://127.0.0.1:5/a.css?…");
});

test("an HTTP error page: the marker is in no warning, report or history", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const dir = await mkdtemp(join(tmpdir(), "di-redact-"));
  made.push(dir);
  await writeFile(join(dir, "ref.png"), await makePng(200, 100, []));
  const server = createServer((_req, res) => {
    res.writeHead(404, { "content-type": "text/html" });
    res.end('<!doctype html><body style="margin:0;background:#fff"><p>not here</p></body>');
  });
  const port = await listen(server);
  try {
    const out = join(dir, "out");
    const r = await runInspection({
      reference: join(dir, "ref.png"),
      url: `http://127.0.0.1:${port}/page?session=${MARK}#${MARK}`,
      outDir: out,
      reset: true,
      waitUntil: "load",
      reuseBrowser: true,
    });
    assert.ok(r.result.warnings.some((w) => /answered 404/.test(w)), r.result.warnings.join("\n"));
    for (const text of [r.result.warnings.join("\n"), JSON.stringify(r.meta)]) assert.doesNotMatch(text, new RegExp(MARK));
    for (const name of ["report.json", "report.html", "history.json"]) {
      assert.doesNotMatch(await readFile(join(out, name), "utf8"), new RegExp(MARK), name);
    }
  } finally {
    server.close();
  }
});

test("a refused connection: the error and the CLI output carry no marker", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const dir = await mkdtemp(join(tmpdir(), "di-redact-cli-"));
  made.push(dir);
  await writeFile(join(dir, "ref.png"), await makePng(200, 100, []));
  // A port that was just free: nothing answers there.
  const probe = createServer();
  const port = await listen(probe);
  await new Promise<void>((r) => probe.close(() => r()));
  const url = `http://user:${MARK}@127.0.0.1:${port}/?token=${MARK}`;
  await assert.rejects(
    runInspection({ reference: join(dir, "ref.png"), url, outDir: join(dir, "out"), reset: true, waitUntil: "load", reuseBrowser: true }),
    (err: Error) => {
      assert.doesNotMatch(err.message, new RegExp(MARK));
      return true;
    },
  );
  const cli = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", "inspect", "--reference", join(dir, "ref.png"), "--url", url, "--out", join(dir, "cli")], {
    encoding: "utf8",
    timeout: 90_000,
  });
  assert.notEqual(cli.status, 0);
  assert.doesNotMatch(`${cli.stdout}\n${cli.stderr}`, new RegExp(MARK));
});

test("review: malformed URLs, other schemes, quotes and scheme-less credentials are redacted too", async () => {
  const { confineUrl } = await import("../src/confine.js");
  const { assertSupportedUrl } = await import("../src/capture.js");
  const { pageKey } = await import("../src/inspect.js");
  const leak = new RegExp(MARK);
  const messageOf = (f: () => unknown) => {
    try {
      f();
    } catch (err) {
      return (err as Error).message;
    }
    return "";
  };
  const cases = [
    redactText(`at http://user:${MARK}@host:99999/a?token=${MARK}`),
    redactText(`Refused "ftp://user:${MARK}@host/?token=${MARK}": no`),
    redactText(`Refused "http://example.com/?a='b'&token=${MARK}": no`),
    redactText(`at http://localhost/#a'b&token=${MARK}`),
    redactText(`Refused "user:${MARK}@localhost": not a URL`),
    messageOf(() => confineUrl(`http://user:${MARK}@localhost:99999/?token=${MARK}`, { restrictHosts: true })),
    messageOf(() => confineUrl(`ftp://user:${MARK}@host/?token=${MARK}`)),
    messageOf(() => confineUrl(`http://example.com/?token=${MARK}`, { restrictHosts: true })),
    messageOf(() => assertSupportedUrl(`http://user:${MARK}@[bad/?token=${MARK}`)),
    messageOf(() => assertSupportedUrl(`ftp://user:${MARK}@host/?token=${MARK}`)),
    pageKey(`http://u:${MARK}@localhost:3000/#/reset?token=${MARK}`),
  ];
  for (const c of cases) assert.doesNotMatch(c, leak, c);
  assert.equal(pageKey("http://localhost:3000/#/settings?tab=2"), "http://localhost:3000/#/settings", "the route still counts");
});

test("review: page messages and failed local files never show local folders", () => {
  const page = new URL(`file:///C:/Users/${MARK}/site/index.html`);
  assert.equal(shownResource(`file:///C:/Users/${MARK}/site/img/%E0%A4%A.png`, page), "img/%E0%A4%A.png", "a malformed escape is shown undecoded");
  const msg = shownMessage(`Failed to fetch dynamically imported module: file:///C:/Users/${MARK}/site/missing.js?token=${MARK}`, page);
  assert.equal(msg, "Failed to fetch dynamically imported module: missing.js");
  assert.doesNotMatch(shownMessage(`at http://localhost:5/app.js?k=${MARK}:3:7`, new URL("http://localhost:5/")), new RegExp(MARK));
});

test("review: the default report folder is refused when it is a link; nothing is written through it", async (t) => {
  const { symlink } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "di-redact-link-"));
  const elsewhere = await mkdtemp(join(tmpdir(), "di-redact-target-"));
  made.push(dir, elsewhere);
  await writeFile(join(dir, "ref.png"), await makePng(60, 40, []));
  await writeFile(join(dir, "cur.png"), await makePng(60, 40, []));
  try {
    await symlink(elsewhere, join(dir, ".design-inspector"), process.platform === "win32" ? "junction" : "dir");
  } catch {
    return t.skip("links cannot be created here");
  }
  await assert.rejects(runInspection({ reference: "ref.png", current: "cur.png", baseDir: dir }), /is a link/);
  const { readdir } = await import("node:fs/promises");
  assert.deepEqual(await readdir(elsewhere), []);
});
