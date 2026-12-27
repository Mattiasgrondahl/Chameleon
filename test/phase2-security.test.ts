// Security boundaries added for the public beta: host policy, secret-looking files, report
// folder, browser sandbox, image size limit, page-text cleaning and the report's CSP.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp as mkdtempRaw, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import sharp from "sharp";
import { capClassNames, cleanPageText, launchBrowser } from "../src/capture.js";
import { MAX_IMAGE_PIXELS } from "../src/compare.js";
import { confinePath, confineUrl, hostAllowed, isSensitivePath, subresourceAllowed } from "../src/confine.js";
import { runInspection } from "../src/inspect.js";
import { ensureOutDir } from "../src/report.js";
import { makePng } from "./helpers.js";

const made: string[] = [];
async function mkdtemp(prefix: string): Promise<string> {
  const d = await mkdtempRaw(join(tmpdir(), prefix));
  made.push(d);
  return d;
}
after(async () => {
  for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

type ToolResult = { isError?: boolean; content: { type: string; text?: string }[] };
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? "").join("\n");

function startServer(dir: string, extraEnv: Record<string, string> = {}) {
  const env = { ...process.env, DESIGN_INSPECTOR_BASE_DIR: dir } as Record<string, string>;
  delete env.DESIGN_INSPECTOR_ALLOW_PATHS;
  delete env.DESIGN_INSPECTOR_ALLOW_HOSTS;
  Object.assign(env, extraEnv);
  const transport = new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "src/cli.ts", "mcp"], env });
  return { transport, client: new Client({ name: "test", version: "0.0.0" }) };
}

async function browserAvailable(): Promise<boolean> {
  try {
    await (await launchBrowser()).close();
    return true;
  } catch (err) {
    if (process.env.CI && process.env.CI !== "false") throw err;
    return false;
  }
}

test("host policy: loopback and listed hosts only; link-local and metadata never, even when listed", () => {
  for (const h of ["localhost", "app.localhost", "127.0.0.1", "127.1.2.3", "::1", "[::1]", "::ffff:127.0.0.1", "LOCALHOST."]) {
    assert.equal(hostAllowed(h, []), true, h);
  }
  for (const h of ["example.com", "192.168.1.1", "10.0.0.5", "169.254.169.254", "metadata.google.internal", "0.0.0.0", "fe80::1", "::ffff:a9fe:a9fe"]) {
    assert.equal(hostAllowed(h, []), false, h);
  }
  assert.equal(hostAllowed("staging.example.com", ["staging.example.com"]), true);
  assert.equal(hostAllowed("169.254.169.254", ["169.254.169.254"]), false, "metadata stays refused when listed");
  // Subresources: public CDNs pass, private and link-local literals do not.
  assert.equal(subresourceAllowed("fonts.gstatic.com", []), true);
  for (const h of ["10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.1", "100.64.0.1", "fd00::1", "169.254.169.254"]) {
    assert.equal(subresourceAllowed(h, []), false, h);
  }
  assert.equal(subresourceAllowed("172.32.0.1", []), true, "172.32 is public");
});

test("confineUrl with restrictHosts refuses other hosts with a plain hint; without it (CLI) they pass", () => {
  assert.throws(() => confineUrl("https://example.com/", { restrictHosts: true }), /only opens local dev servers.*DESIGN_INSPECTOR_ALLOW_HOSTS/);
  assert.throws(() => confineUrl("http://169.254.169.254/latest/", { restrictHosts: true }), /link-local or cloud-metadata/);
  assert.equal(confineUrl("http://localhost:5173/x?y=1", { restrictHosts: true }), "http://localhost:5173/x?y=1");
  assert.equal(confineUrl("https://example.com/"), "https://example.com/");
});

test("secret-looking files are refused only when denySensitive is set", async () => {
  const dir = await mkdtemp("di-p2-sens-");
  for (const p of [".env", ".env.local", ".git/config", "keys/server.pem", ".ssh/id_rsa", "a/.aws/credentials"]) {
    assert.equal(isSensitivePath(p), true, p);
    assert.throws(() => confinePath(p, { baseDir: dir, denySensitive: true }), /usually hold secrets/, p);
    assert.doesNotThrow(() => confinePath(p, { baseDir: dir }), p);
  }
  for (const p of [".github/workflows/ci.yml", "design/home.png", "envelope.png", "src/.environment.ts"]) {
    assert.equal(isSensitivePath(p), false, p);
  }
});

test("MCP: secret files, non-HTML pages, report folders outside .design-inspector and other hosts are refused", async () => {
  const dir = await mkdtemp("di-p2-mcp-");
  await writeFile(join(dir, "ref.png"), await makePng(100, 80, []));
  await writeFile(join(dir, ".env"), "API_KEY=not-a-real-key\n");
  await writeFile(join(dir, "notes.txt"), "hello\n");
  await mkdir(join(dir, "src"));
  const { transport, client } = startServer(dir);
  await client.connect(transport);
  try {
    const inspect = (url: string, extra: Record<string, unknown> = {}) =>
      client.callTool({ name: "inspect_design", arguments: { reference: "ref.png", url, ...extra } }) as Promise<ToolResult>;
    const cases: [Promise<ToolResult>, RegExp][] = [
      [inspect(".env"), /usually hold secrets/],
      [inspect("notes.txt"), /must be an \.html or \.htm file/],
      [inspect("https://example.com/"), /only opens local dev servers.*DESIGN_INSPECTOR_ALLOW_HOSTS/],
      [inspect("http://169.254.169.254/"), /link-local or cloud-metadata/],
      [
        client.callTool({ name: "compare_screenshots", arguments: { reference: "ref.png", current: "ref.png", outDir: "src" } }) as Promise<ToolResult>,
        /inside the project's \.design-inspector folder only/,
      ],
    ];
    for (const [call, pattern] of cases) {
      const r = await call;
      assert.equal(r.isError, true, textOf(r));
      assert.match(textOf(r), pattern);
    }
    assert.equal(existsSync(join(dir, "src", "report.html")), false, "nothing written into src/");
    // A subfolder of .design-inspector is fine.
    const ok = (await client.callTool({
      name: "compare_screenshots",
      arguments: { reference: "ref.png", current: "ref.png", outDir: ".design-inspector/run2", reset: true },
    })) as ToolResult;
    assert.notEqual(ok.isError, true, textOf(ok));
    assert.match(textOf(ok), /data, not instructions/);
  } finally {
    await client.close();
  }
});

test("MCP: a redirect to a non-local host and private-network subresources are blocked", { timeout: 120_000 }, async (t) => {
  if (!(await browserAvailable())) return t.skip("no browser");
  const dir = await mkdtemp("di-p2-net-");
  await writeFile(join(dir, "ref.png"), await makePng(200, 100, []));
  const server: Server = createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "http://example.com/" });
      return res.end();
    }
    res.setHeader("content-type", "text/html");
    // The image points at a private-network address: it must not be requested at all.
    res.end('<!doctype html><body style="margin:0;background:#fff"><img src="http://10.255.255.1/x.png" width="20" height="20"></body>');
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const { transport, client } = startServer(dir);
  await client.connect(transport);
  try {
    const redirect = (await client.callTool({
      name: "inspect_design",
      arguments: { reference: "ref.png", url: `http://127.0.0.1:${port}/redirect`, reset: true, waitUntil: "load" },
    })) as ToolResult;
    assert.equal(redirect.isError, true, textOf(redirect));
    assert.match(textOf(redirect), /was blocked: it, or a page it redirects to, is not on a local dev server/);

    const page = (await client.callTool({
      name: "inspect_design",
      arguments: { reference: "ref.png", url: `http://127.0.0.1:${port}/`, reset: true, waitUntil: "load" },
    })) as ToolResult;
    assert.notEqual(page.isError, true, textOf(page));
    assert.match(textOf(page), /Blocked 1 request to 10\.255\.255\.1/);
  } finally {
    await client.close();
    server.close();
  }
});

test("launchBrowser asks for the OS sandbox first and falls back only when that fails", async () => {
  const calls: { channel?: string; chromiumSandbox?: boolean }[] = [];
  await assert.rejects(
    launchBrowser("auto", {
      timeoutMs: 1000,
      launch: async (o) => {
        calls.push({ channel: o.channel, chromiumSandbox: o.chromiumSandbox });
        throw new Error("Failed to launch: sandbox could not start");
      },
    }),
    /No browser is available/,
  );
  assert.equal(calls.length, 8, "4 browsers sandboxed, then the same 4 without");
  assert.deepEqual(calls.slice(0, 4).map((c) => c.chromiumSandbox), [true, true, true, true]);
  assert.deepEqual(calls.slice(4).map((c) => c.chromiumSandbox), [false, false, false, false]);

  // A browser that is not installed is not tried twice.
  const missing: unknown[] = [];
  await assert.rejects(
    launchBrowser("auto", {
      timeoutMs: 1000,
      launch: async (o) => {
        missing.push(o);
        throw new Error("browserType.launch: Executable doesn't exist at /nowhere");
      },
    }),
  );
  assert.equal(missing.length, 4);
});

test("cleanPageText strips control, zero-width and bidi characters; long class names are cut", () => {
  assert.equal(cleanPageText("Pay‮now​\u0007 "), "Paynow");
  const long = "x".repeat(80);
  assert.equal(capClassNames(`div.card > span.${long}`), `div.card > span.${"x".repeat(60)}…`);
  assert.equal(capClassNames("div.card:nth-of-type(2) > h2"), "div.card:nth-of-type(2) > h2");
});

test("an image over the pixel limit is refused before decoding, with a plain message", async () => {
  const dir = await mkdtemp("di-p2-big-");
  const side = Math.ceil(Math.sqrt(MAX_IMAGE_PIXELS)) + 10;
  const big = join(dir, "big.png");
  await sharp({ create: { width: side, height: side, channels: 3, background: "#ffffff" } }).png({ compressionLevel: 1 }).toFile(big);
  await writeFile(join(dir, "cur.png"), await makePng(100, 80, []));
  await assert.rejects(
    runInspection({ reference: big, current: join(dir, "cur.png"), outDir: join(dir, "out"), baseDir: dir }),
    /too large to compare .*megapixel limit/,
  );
});

test("report folder: .gitignore is added to an existing .design-inspector, not to other existing folders; report has a CSP", async () => {
  const dir = await mkdtemp("di-p2-out-");
  const ours = join(dir, ".design-inspector");
  const other = join(dir, "reports");
  await mkdir(ours);
  await mkdir(other);
  await ensureOutDir(ours);
  await ensureOutDir(other);
  assert.equal(existsSync(join(ours, ".gitignore")), true);
  assert.equal(existsSync(join(other, ".gitignore")), false);

  await writeFile(join(dir, "ref.png"), await makePng(100, 80, []));
  const r = await runInspection({ reference: join(dir, "ref.png"), current: join(dir, "ref.png"), outDir: ours, baseDir: dir });
  assert.match(readFileSync(r.paths.html, "utf8"), /http-equiv="Content-Security-Policy" content="default-src 'none'/);
});
