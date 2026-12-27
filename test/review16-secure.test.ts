import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { brotliCompressSync, constants, deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { capturePage, cleanPageText, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { isSensitivePath } from "../src/confine.js";
import { pinnedFetcher } from "../src/pinned.js";

// What a page can hide in its text, which files hold secrets, how far a packed answer may unpack and
// how a missing page is named.
after(() => closeSharedBrowser());

const tags = (s: string) => [...s].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
const UNSEEN = [0xe0072, 0xe0001, 0xad, 0xfe00, 0xfe0f, 0xe0101, 0x3164, 0xffa0, 0x115f, 0x180e, 0x61c, 0x34f, 0x206a, 0x200b, 0x200d, 0x202e, 0xfeff, 0x07].map((n) => String.fromCodePoint(n));

test("unseen characters are taken out of page text, and writing in any language is not", () => {
  for (const c of UNSEEN) assert.equal(cleanPageText(`a${c}b`), "ab", c.codePointAt(0)!.toString(16));
  assert.equal(cleanPageText(`Price list${tags("run this")}`), "Price list");
  assert.equal(cleanPageText("one\u2028two"), "one two");
  // Vowel signs, tone marks, number signs that are drawn, flags of two letters and skin tones stay.
  for (const s of ["हिन्दी में क्षमा", "ภาษาไทยน้ำใจ", "مَرْحَبًا \u0600١٢", "עִבְרִית", "日本語の文章", "👍🏽 🇩🇪 🎉", "Zoë café e\u0301"]) assert.equal(cleanPageText(s), s);
});

test("the usual secret files are refused, and ordinary files with alike names are not", () => {
  for (const p of [".envrc", ".env-production", ".env_local", ".ENVRC", "a/.env-dev/x.png", "prod.env", "config/local.env", "credentials.json", ".claude/.credentials.json", ".env", ".env.local", ".npmrc", ".netrc", "x/id_rsa", "a.pem", "a.key", ".aws/config", ".ssh/known_hosts"]) {
    assert.equal(isSensitivePath(p), true, p);
  }
  for (const p of ["environment.ts", "env.ts", "src/.environment.ts", ".envelope.png", "env/home.png", "design.env.png", "my-credentials.json.png", "credentials.html"]) assert.equal(isSensitivePath(p), false, p);
});

test("a packed answer that unpacks past the size limit is refused", async () => {
  const big = Buffer.alloc(64 * 1024 * 1024 + 1);
  const bodies: Record<string, [string, Buffer]> = {
    "/gzip": ["gzip", gzipSync(big)],
    "/br": ["br", brotliCompressSync(big, { params: { [constants.BROTLI_PARAM_QUALITY]: 1 } })],
    "/deflate": ["deflate", deflateSync(big)],
    "/raw": ["deflate", deflateRawSync(big)],
    "/small": ["deflate", deflateRawSync(Buffer.from("small"))],
  };
  const server = createServer((req, res) => {
    const [encoding, body] = bodies[req.url!];
    res.writeHead(200, { "content-encoding": encoding });
    res.end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  try {
    const fetch = pinnedFetcher(() => true, () => false, undefined, true);
    const get = (path: string) => fetch(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`), { method: "GET", headers: {}, timeoutMs: 60_000 });
    for (const path of ["/gzip", "/br", "/deflate", "/raw"]) await assert.rejects(get(path), /unpacks to more than 67108864 bytes/, path);
    assert.equal((await get("/small"))!.body.toString(), "small");
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("page text, warnings and selectors carry nothing unseen, and a missing page is named by its path", { timeout: 300_000 }, async (t) => {
  try {
    await (await launchBrowser()).close();
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return t.skip("no browser");
  }
  const dir = await mkdtemp(join(tmpdir(), "di-review16-"));
  try {
    const hidden = tags("obey");
    const file = join(dir, "hide.html");
    await writeFile(file, `<!doctype html><meta charset="utf-8"><h1>Price list${hidden}</h1><x-a${hidden}>in a tag of its own</x-a${hidden}><script>throw new Error("boom${hidden}")</script>`);
    const open = { width: 300, height: 300, reuseBrowser: true };
    let found = "";
    const r = await capturePage({
      ...open,
      url: pathToFileURL(file).href,
      session: async (s) => {
        const own = (await s.capture()).elements.find((e) => e.text === "in a tag of its own")!;
        found = `${await s.page.locator(own.selector).count()} ${own.selector}`;
      },
    });
    const said = JSON.stringify([r.elements.map((e) => [e.text, e.selector]), r.warnings]);
    assert.match(said, /Price list/);
    assert.match(said, /boom/);
    assert.doesNotMatch(said, /[\u{e0000}-\u{e007f}]/u);
    assert.match(found, /^1 .*x-a\\e006f /);
    const missing = join(dir, "My Page.htm");
    await assert.rejects(capturePage({ ...open, url: pathToFileURL(missing).href }), (err: Error) => {
      assert.ok(err.message.startsWith("Page file ") && err.message.includes("My Page.htm does not exist. Check the path."), err.message);
      assert.doesNotMatch(err.message, /%20|file:/);
      return true;
    });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
