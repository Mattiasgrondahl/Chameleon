// find_inputs: a dev server that is up is never reported as down, and images left out are counted.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { findImages, findServers } from "../src/discover.js";

const cleanups: (() => Promise<unknown>)[] = [];
after(async () => {
  for (const c of cleanups) await c();
});
function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "di-fix-discover-")));
  cleanups.push(() => rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return d;
}
/** Listen on 127.0.0.1 (default: a free port) until the tests end. */
function listen(server: net.Server, port = 0): Promise<number> {
  const open = new Set<net.Socket>();
  server.on("connection", (s) => {
    open.add(s);
    s.on("error", () => undefined).on("close", () => open.delete(s));
  });
  cleanups.push(() => new Promise((done) => {
    for (const s of open) s.destroy();
    server.close(done);
  }));
  return new Promise((done, fail) => server.once("error", fail).listen(port, "127.0.0.1", () => done((server.address() as net.AddressInfo).port)));
}
const page = (title: string): http.RequestListener => (_q, res) => res.end(`<title>${title}</title>`);
/** A project whose dev script is `dev`, plus what else package.json holds. */
function project(dev: string, more: { scripts?: object; dependencies?: object } = {}): string {
  const d = tmp();
  writeFileSync(join(d, "package.json"), JSON.stringify({ ...more, scripts: { ...more.scripts, dev } }));
  return d;
}

/** A throwaway self-signed certificate, written as DER by hand: Node can sign but not issue one. */
function selfSigned(): { key: string; cert: string } {
  const der = (tag: number, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts);
    const len = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
    return Buffer.concat([Buffer.from([tag, ...len]), body]);
  };
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const algorithm = der(0x30, der(0x06, Buffer.from("2a8648ce3d040302", "hex"))); // ecdsa-with-SHA256
  const name = der(0x30, der(0x31, der(0x30, der(0x06, Buffer.from("550403", "hex")), der(0x0c, Buffer.from("localhost"))))); // CN=localhost
  const valid = der(0x30, der(0x17, Buffer.from("200101000000Z")), der(0x17, Buffer.from("491231235959Z")));
  const body = der(0x30, der(0x02, Buffer.from([1])), algorithm, name, valid, name, publicKey.export({ type: "spki", format: "der" }));
  const cert = der(0x30, body, algorithm, der(0x03, Buffer.from([0]), sign("sha256", body, privateKey)));
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").replace(/.{64}/g, "$&\n")}\n-----END CERTIFICATE-----\n`,
  };
}

test("a server that accepts connections but is slow to answer is running, without a start command", async () => {
  const port = await listen(http.createServer(() => undefined)); // still compiling its first page
  const r = await findServers(project(`next dev -p ${port}`), { probeTimeoutMs: 300 });
  const hit = r.servers.find((s) => s.port === port);
  assert.equal(hit?.running, true, JSON.stringify(r));
  assert.equal(hit.status, undefined);
  assert.equal(hit.confidence, "medium", "it did not answer, so it is not certain");
  assert.match(hit.note ?? "", /did not answer/);
  assert.equal(r.startCommand, undefined);
});

test("a silent listener on a common default port is not taken for this project's server", async (t) => {
  try {
    await listen(net.createServer(), 4321);
  } catch {
    return t.skip("port 4321 is in use");
  }
  const r = await findServers(tmp(), { probeTimeoutMs: 300 });
  assert.equal(r.servers.find((s) => s.port === 4321), undefined, JSON.stringify(r));
});

test("a silent listener on another script's port, or on a framework's default port, does not hide the start command", async (t) => {
  const tunnel = await listen(net.createServer());
  const db = await findServers(project("vite --port 45999", { scripts: { db: `ssh-tunnel -p ${tunnel}` } }), { probeTimeoutMs: 300 });
  assert.equal(db.servers.find((s) => s.port === tunnel && s.running), undefined, JSON.stringify(db));
  assert.equal(db.startCommand, "npm run dev");
  // The same port written for the dev server as well: there it may be the server, still compiling.
  const both = await findServers(project(`vite --port ${tunnel}`, { scripts: { db: `ssh-tunnel -p ${tunnel}` } }), { probeTimeoutMs: 300 });
  assert.equal(both.servers.find((s) => s.port === tunnel)?.running, true, JSON.stringify(both));
  try {
    await listen(net.createServer(), 6006);
  } catch {
    return t.skip("port 6006 is in use");
  }
  const book = await findServers(project("storybook dev", { dependencies: { storybook: "1" } }), { probeTimeoutMs: 300 });
  assert.equal(book.servers.find((s) => s.port === 6006)?.running, false, JSON.stringify(book));
  assert.equal(book.startCommand, "npm run dev");
});

test("a server that answered before and is compiling now is still running on the next call", async () => {
  let compiling = false;
  const port = await listen(http.createServer((_q, res) => void (compiling || res.end("{}"))));
  const dir = project(`next dev -p ${port}`);
  assert.equal((await findServers(dir)).servers.find((s) => s.port === port)?.status, 200);
  compiling = true;
  const again = await findServers(dir, { probeTimeoutMs: 300 });
  assert.equal(again.servers.find((s) => s.port === port)?.running, true, JSON.stringify(again));
  assert.equal(again.startCommand, undefined);
});

test("a script value that is not text does not hide the scripts after it", async () => {
  const port = await listen(http.createServer(page("Web")));
  for (const odd of [["how to run"], null, 5]) {
    const r = await findServers(project(`vite --port ${port}`, { scripts: { "//": odd } }));
    assert.equal(r.servers.find((s) => s.port === port)?.title, "Web", JSON.stringify(r));
  }
});

test("an https dev server is found with its https URL", async () => {
  const port = await listen(https.createServer(selfSigned(), page("Secure App")));
  const r = await findServers(project(`vite --https --port ${port}`));
  const hit = r.servers.find((s) => s.port === port);
  assert.equal(hit?.running, true, JSON.stringify(r));
  assert.equal(hit.url, `https://127.0.0.1:${port}/`);
  assert.equal(hit.status, 200);
  assert.equal(hit.title, "Secure App");
  assert.match(hit.note ?? "", /ignoreHTTPSErrors/);
  assert.equal(r.startCommand, undefined);
});

test("a port that speaks neither http nor https is not a server", async () => {
  const port = await listen(net.createServer((s) => s.once("data", () => s.end("nope\r\n"))));
  const r = await findServers(project(`db --port ${port}`), { probeTimeoutMs: 500 });
  assert.equal(r.servers.find((s) => s.port === port)?.running, false, JSON.stringify(r));
  assert.equal(r.startCommand, "npm run dev");
});

test("every port a script names is tried, not only the first", async () => {
  const web = await listen(http.createServer(page("Web")));
  const api = await listen(http.createServer((_q, res) => res.writeHead(404).end()));
  const dev = (apiPort: number) => `concurrently "node api.js --port ${apiPort}" "vite --port ${web}"`;
  const both = await findServers(project(dev(api)));
  assert.deepEqual(both.servers.filter((s) => s.port === api || s.port === web).map((s) => [s.running, s.status]).sort(), [[true, 200], [true, 404]]);
  const free = await listen(net.createServer());
  await cleanups.pop()!(); // closed again: nothing listens there
  const one = await findServers(project(dev(free)));
  assert.equal(one.servers.find((s) => s.port === web)?.title, "Web", JSON.stringify(one));
  assert.equal(one.startCommand, undefined);
});

test("find_inputs says when it found more images than it lists", async () => {
  const dir = tmp();
  mkdirSync(join(dir, "designs"));
  const image = sharp({ create: { width: 1440, height: 900, channels: 3, background: "#ddd" } }).png();
  const add = (i: number) => image.clone().toFile(join(dir, "designs", `page-${i}.png`));
  for (let i = 1; i <= 8; i++) await add(i);
  const info: { truncated?: boolean; found?: number } = {};
  await findImages(dir, info);
  assert.deepEqual(info, { truncated: false, found: 8 });
  await add(9);
  assert.equal((await findImages(dir, info)).length, 8);
  assert.deepEqual(info, { truncated: true, found: 9 });

  const client = new Client({ name: "fix-mcp", version: "0" });
  const env = { ...process.env, DESIGN_INSPECTOR_BASE_DIR: dir } as Record<string, string>;
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "src/cli.ts", "mcp"], env }));
  try {
    const r = await client.callTool({ name: "find_inputs", arguments: {} });
    const j = JSON.parse((r.content as { text: string }[])[0].text);
    assert.deepEqual([j.images.length, j.imagesTruncated, j.imagesFound], [8, true, 9]);
  } finally {
    await client.close();
  }
});
