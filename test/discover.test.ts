import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { rm } from "node:fs/promises";
import { after, test } from "node:test";
import sharp from "sharp";
import { findImages, findServers, suggestViewport } from "../src/discover.js";

const made: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "di-discover-")));
  made.push(d);
  return d;
};
after(async () => {
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 3 });
});
async function png(path: string, w: number, h: number) {
  mkdirSync(dirname(path), { recursive: true });
  await sharp({ create: { width: w, height: h, channels: 3, background: "#ddd" } }).png().toFile(path);
}

test("suggestViewport: retina, phone, full page", () => {
  assert.deepEqual(suggestViewport(2880, 1800), { likelyRetina: true, suggestedViewport: { width: 1440, height: 900, fullPage: false } });
  assert.deepEqual(suggestViewport(1440, 900), { likelyRetina: false, suggestedViewport: { width: 1440, height: 900, fullPage: false } });
  assert.equal(suggestViewport(1170, 2532).suggestedViewport.width, 390);
  const tall = suggestViewport(1440, 5000).suggestedViewport;
  assert.equal(tall.fullPage, true);
  assert.equal(tall.height, 900);
});

test("findImages ranks designs first, drops icons, skips ignored dirs", async () => {
  const d = tmp();
  await png(join(d, "designs", "home-mockup.png"), 1440, 900);
  await png(join(d, "misc", "photo.png"), 800, 600);
  await png(join(d, "icon.png"), 64, 64);
  await png(join(d, "logo.png"), 512, 512);
  await png(join(d, "node_modules", "pkg", "design.png"), 1440, 900);
  await png(join(d, "dist", "design.png"), 1440, 900);
  await png(join(d, "a", "b", "c", "d", "e", "deep-design.png"), 1440, 900); // depth 5: too deep
  writeFileSync(join(d, "notes.txt"), "no");
  const r = await findImages(d);
  assert.equal(r[0].relPath, "designs/home-mockup.png");
  assert.equal(r[0].width, 1440);
  assert.ok(r.some((i) => i.relPath === "misc/photo.png"));
  assert.ok(!r.some((i) => /icon|logo|node_modules|dist|deep-design/.test(i.relPath)));
});

test("findImages returns at most 8 and an empty list for an empty dir", async () => {
  assert.deepEqual(await findImages(tmp()), []);
  const d = tmp();
  for (let i = 0; i < 11; i++) await png(join(d, "designs", `screen${i}.png`), 1280, 800);
  assert.equal((await findImages(d)).length, 8);
});

test("findImages reports truncated when the image limit is hit, and not otherwise", async () => {
  const small = tmp();
  await png(join(small, "design.png"), 1440, 900);
  const a: { truncated?: boolean } = {};
  await findImages(small, a);
  assert.equal(a.truncated, false);

  // 201 image files: more than the 200 metadata reads. Empty files are enough, the limit is by count.
  const big = tmp();
  mkdirSync(join(big, "shots"));
  for (let i = 0; i < 201; i++) writeFileSync(join(big, "shots", `s${i}.png`), "");
  const b: { truncated?: boolean } = {};
  await findImages(big, b);
  assert.equal(b.truncated, true);
});

function serve(title: string): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((ok) => {
    const s = http.createServer((_q, res) => res.end(`<html><head><title>${title}</title></head><body>hi</body></html>`));
    s.listen(0, "127.0.0.1", () =>
      ok({
        port: (s.address() as AddressInfo).port,
        close: () => new Promise<void>((r) => { s.closeAllConnections?.(); s.close(() => r()); }),
      }),
    );
  });
}

test("findServers finds a running server by script port, with title and high confidence", async () => {
  const srv = await serve("My App");
  try {
    const d = tmp();
    writeFileSync(join(d, "package.json"), JSON.stringify({ scripts: { dev: `vite --port ${srv.port}` }, devDependencies: { vite: "1" } }));
    const r = await findServers(d);
    const hit = r.servers.find((s) => s.port === srv.port);
    assert.ok(hit, JSON.stringify(r));
    assert.equal(hit.running, true);
    assert.equal(hit.status, 200);
    assert.equal(hit.title, "My App");
    assert.equal(hit.confidence, "high");
    assert.equal(r.startCommand, undefined);
  } finally {
    await srv.close();
  }
});

test("findServers reads PORT from .env", async () => {
  const srv = await serve("Env App");
  try {
    const d = tmp();
    writeFileSync(join(d, ".env"), `PORT=${srv.port}\n`);
    const r = await findServers(d);
    assert.equal(r.servers.find((s) => s.port === srv.port)?.source, ".env");
  } finally {
    await srv.close();
  }
});

test("findServers reads serve's --listen / -l port from a script, and not ls -l", async () => {
  const srv = await serve("Serve App");
  try {
    for (const dev of [`npx serve -l ${srv.port} .`, `serve --listen ${srv.port}`]) {
      const d = tmp();
      writeFileSync(join(d, "package.json"), JSON.stringify({ scripts: { dev, list: "ls -l src" } }));
      const r = await findServers(d);
      assert.equal(r.servers.find((s) => s.port === srv.port)?.source, 'package.json script "dev"', dev);
    }
  } finally {
    await srv.close();
  }
});

test("findServers: nothing running gives startCommand, unverified guess, static index.html", async () => {
  const d = tmp();
  writeFileSync(join(d, "package.json"), JSON.stringify({ scripts: { dev: "vite --port 59871" }, devDependencies: { vite: "1" } }));
  writeFileSync(join(d, "pnpm-lock.yaml"), "");
  writeFileSync(join(d, "index.html"), "<title>x</title>");
  const r = await findServers(d, { probeTimeoutMs: 200 });
  assert.equal(r.startCommand, "pnpm run dev");
  const file = r.servers.find((s) => s.kind === "file");
  assert.match(file!.url, /^file:\/\/\/.*index\.html$/);
  const guess = r.servers.find((s) => s.kind === "http");
  assert.equal(guess?.port, 59871);
  assert.equal(guess?.running, false);
});

test("findServers: no package.json, extra-port hit works and gives no start command", async () => {
  const srv = await serve("Other");
  try {
    const r = await findServers(tmp(), { extraPorts: [srv.port] });
    assert.equal(r.servers.find((s) => s.port === srv.port)?.running, true);
    assert.equal(r.startCommand, undefined);
  } finally {
    await srv.close();
  }
});
