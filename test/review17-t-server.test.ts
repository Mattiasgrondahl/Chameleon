// The server as a program: answers about a page that is not the meant one, a redirect without end,
// a browser that goes away, paths that are no paths, and long messages.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { capturePage, closeSharedBrowser, plainNavigationError, saysOtherPage, sharedBrowserForTest } from "../src/capture.js";
import { confinePath } from "../src/confine.js";
import { plainText } from "../src/errors.js";
import { nextSteps } from "../src/report.js";

const ROOT = join(import.meta.dirname, "..");
let dir: string;
let server: Server;
let base: string;
let client: Client;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-t-server-"));
  server = createServer((q, res) => {
    if (q.url === "/loop") return void res.writeHead(302, { location: "/loop" }).end();
    res.writeHead(200, { "content-type": "text/html" }).end("<h1>ok</h1>");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await client?.close();
  await closeSharedBrowser();
  server.closeAllConnections();
  server.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
});

async function mcp(baseDir: string): Promise<Client> {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", import.meta.resolve("tsx"), join(ROOT, "src", "cli.ts"), "mcp"], cwd: dir, env: { ...(process.env as Record<string, string>), DESIGN_INSPECTOR_BASE_DIR: baseDir }, stderr: "ignore" }));
  return c;
}
const answer = async (c: Client, name: string, args: Record<string, unknown>) =>
  ((await c.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0].text;

test("a redirect or an error page is not styled after the design without a look", () => {
  assert.ok(saysOtherPage("The page redirected from http://localhost/a to http://localhost/login, so"));
  assert.ok(saysOtherPage("The server answered 404 for http://localhost/a, so"));
  assert.ok(!saysOtherPage("Less than half of the picture matches."));
  const result = { findings: [{ severity: "high" }], warnings: [], warningCodes: ["other-page"] } as unknown as Parameters<typeof nextSteps>[0];
  assert.match(nextSteps(result)[0], /^Change nothing yet.*may not be the page you meant.*fix item 1/);
});

test("an address given as a file is named as one, and not quoted whole", () => {
  for (const path of [`data:image/png;base64,${"A".repeat(5000)}`, "https://example.com/a.png"]) {
    assert.throws(() => confinePath(path, { baseDir: dir }), (e: Error) => /address where a file is needed/.test(e.message) && e.message.length < 200);
  }
});

test("a long message keeps its end, where the reason is", () => {
  const cut = plainText(`Nothing at http://localhost/${"x".repeat(5000)} (connection refused).`, 2000);
  assert.match(cut, /more characters/);
  assert.match(cut, /\(connection refused\)\.$/);
  assert.ok(cut.length < 2100);
});

test("a redirect without end is called that", async () => {
  assert.match(plainNavigationError("page.goto: net::ERR_TOO_MANY_REDIRECTS", new URL(`${base}/loop`))!, /redirects again and again/);
  await assert.rejects(capturePage({ url: `${base}/loop`, width: 300, height: 200, allowHttpRequest: () => true }), /redirects again and again/);
});

test("a browser that goes away during a capture is told in plain words, and the next capture works", async () => {
  const options = { url: `${base}/ok`, width: 300, height: 200, reuseBrowser: true };
  await capturePage(options);
  const browser = (await sharedBrowserForTest())!;
  const running = capturePage({ ...options, waitMs: 8_000 });
  setTimeout(() => void browser.close(), 2_000);
  await assert.rejects(running, /The browser closed while the page was captured/);
  await capturePage(options);
});

test("a project folder that is not there is said, and an unknown id is not silence", async () => {
  const gone = await mcp(join(dir, "nowhere"));
  assert.match(await answer(gone, "find_inputs", {}), /does not exist or is not a folder/);
  await gone.close();
  client = await mcp(dir);
  await mkdir(join(dir, ".design-inspector"), { recursive: true });
  await writeFile(join(dir, ".design-inspector", "report.json"), JSON.stringify({ findings: [] }));
  assert.deepEqual(JSON.parse(await answer(client, "get_findings", { ids: ["p000000"] })).unknownIds, ["p000000"]);
});
