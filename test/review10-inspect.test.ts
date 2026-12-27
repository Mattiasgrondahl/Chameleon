// Defects a fourth independent review proved in Inspect: a sign-in that got lost on a redirect, parts
// of a full-page picture that stayed blank, and findings that named the wrong element or property.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, test } from "node:test";
import sharp from "sharp";
import { capturePage, type CaptureOptions } from "../src/capture.js";
import { runInspection, type InspectOptions } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
const open: (() => void)[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const c of open) c();
});

type Answer = { status?: number; headers?: Record<string, string>; body: string };
async function serve(answer: (path: string, cookie: string) => Answer): Promise<number> {
  const s = createServer((req, res) => {
    const a = answer((req.url ?? "/").split("?")[0], req.headers.cookie ?? "");
    res.writeHead(a.status ?? 200, { "content-type": "text/html; charset=utf-8", ...a.headers }).end(a.body);
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  open.push(() => (s.closeAllConnections(), s.close()));
  return (s.address() as AddressInfo).port;
}
const cap = (url: string, o: Partial<CaptureOptions> = {}) => capturePage({ url, width: 400, height: 300, reuseBrowser: true, waitUntil: "load", ...o });
const pixel = async (png: Buffer, left: number, top: number) => (await sharp(png).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()).toString("hex");
const page = (css: string, html: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;color:#222;font:16px/24px Arial}${css}</style>${html}<p style="margin:24px">Pick a day and we bring it to the harbour before noon.</p>`;
async function inspect(then: string, now: string, more: Partial<InspectOptions> = {}): Promise<Finding[]> {
  const size = { width: 720, height: 360 };
  let found: Finding[] = [];
  await withFixture(now, then, size, async (f) => {
    found = (await runInspection({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true, ...more })).result.findings;
  });
  return found;
}
const said = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual} | ${f.suggestion}`).join("\n");
const big = (l: Finding[]) => l.filter((f) => f.severity !== "low").map((f) => [f.category, f.property ?? "", f.element ?? ""].join(" "));

describe("what the page shows", { concurrency: 3, skip: ready ? false : "no browser" }, () => {
  test("a cookie set by a redirect is sent to where it leads", async () => {
    const port = await serve((path, cookie): Answer => {
      if (path === "/session") return { status: 302, headers: { "set-cookie": "sid=1; Path=/; HttpOnly", location: "/me" }, body: "" };
      if (path === "/me") return { headers: { "content-type": "application/json" }, body: JSON.stringify({ in: /sid=1/.test(cookie) && /theme=light/.test(cookie) }) };
      return { headers: { "set-cookie": "theme=light; Path=/" }, body: `<!doctype html><body style="margin:0"><script>fetch("/session").then((r) => r.json()).then((m) => { document.body.style.background = m.in ? "#00ff00" : "#ff0000"; })</script>` };
    });
    for (const host of ["localhost", "127.0.0.1"]) {
      const shot = await cap(`http://${host}:${port}/`, { waitUntil: "networkidle", allowHttpRequest: () => true });
      assert.equal(await pixel(shot.screenshot, 5, 5), "00ff00", host);
    }
  });

  test("a full-page picture of a page whose body scrolls holds all of it, and one that scrolls elsewhere says so", async () => {
    const tall = '<div style="height:900px"></div><div style="height:100px;background:#0000ff"></div>';
    const port = await serve((path) => ({
      body: path === "/body"
        ? `<!doctype html><style>html,body{height:100%;margin:0;overflow-x:hidden}</style>${tall}`
        : `<!doctype html><style>body{margin:0}main{height:100vh;overflow:auto}</style><main id="app">${tall}</main>`,
    }));
    const body = await cap(`http://127.0.0.1:${port}/body`, { fullPage: true });
    assert.equal((await sharp(body.screenshot).metadata()).height, 1000);
    assert.equal(await pixel(body.screenshot, 50, 950), "0000ff");
    assert.deepEqual(body.warnings, []);
    assert.match((await cap(`http://127.0.0.1:${port}/app`, { fullPage: true })).warnings.join(), /scrolls inside "?main#app/);
  });

  test("what an animation brings in while scrolling is shown where it ends, and what it takes away stays", async () => {
    const at = async (css: string, y: number) => {
      const port = await serve(() => ({ body: `<!doctype html><style>body{margin:0}.g{height:500px}.b{width:200px;height:100px;background:#00f;animation:k linear both;animation-timeline:view()}${css}</style><div class="g"></div><div class="b"></div><div class="g"></div>` }));
      return pixel((await cap(`http://127.0.0.1:${port}/`, { fullPage: true })).screenshot, 50, y);
    };
    assert.equal(await at("@keyframes k{to{transform:none}}.b{transform:translateY(60px);animation-range:entry}", 510), "0000ff");
    assert.equal(await at("@keyframes k{to{opacity:1}}.b{opacity:.3;animation-range:entry}", 550), "0000ff");
    assert.equal(await at("@keyframes k{to{opacity:0}}.b{animation-range:exit}", 550), "0000ff");
    assert.equal(await at("@keyframes k{from{transform:translateY(60px)}}.b{animation-range:entry}", 510), "0000ff");
  });
});

describe("what a finding names", { concurrency: 3, skip: ready ? false : "no browser" }, () => {
  test("another number is not another font weight, and a bolder one still is", async () => {
    const css = "td{border:1px solid #ccc;padding:8px 16px}b{font-size:28px;line-height:36px;margin:24px;display:block}";
    const table = (n: string) => `<table style="margin:24px"><tr><td>Boats</td><td>${n}</td></tr></table>`;
    for (const [then, now] of [["73", "48"], ["3.1", "2.4"], ["11:15", "10:30"]]) {
      const f = await inspect(page(css, table(then)), page(css, table(now)));
      assert.ok(f.length > 0 && f.every((x) => x.property !== "font-weight"), said(f));
      const g = await inspect(page(css, `<b>${then}</b>`), page(css, `<b>${now}</b>`));
      assert.ok(g.length > 0 && g.every((x) => x.property !== "font-weight"), said(g));
    }
    const h = await inspect(page(css, "<b>10:30</b>"), page(`${css}b{font-weight:400}`, "<b>10:30</b>"));
    assert.ok(h.some((x) => x.property === "font-weight"), said(h));
  });

  test("tighter letters are never a tried font size", async () => {
    const css = "h2{margin:24px;font:700 28px/36px Arial}";
    const f = await inspect(page(`${css}h2{letter-spacing:-.02em}`, "<h2>Tickets and prices</h2>"), page(css, "<h2>Tickets and prices</h2>"), { trials: 3 });
    assert.doesNotMatch(said(f), /Tried in a throwaway page: font-size/);
    assert.match(said(f), /letter-spacing/);
  });

  test("the words after a changed bold word are not other words", async () => {
    const html = (who: string) => `<p id="t" style="margin:24px">Your order for <b>${who}</b> leaves today.</p>`;
    const f = await inspect(page("", html("Tom Lake")), page("", html("Ann Reed")));
    assert.deepEqual(big(f), ["content  b"], said(f));
  });

  test("a wider space between an icon and its label does not move the button", async () => {
    const css = "button{display:flex;align-items:center;margin:24px;padding:8px 16px;border:0;background:#0f766e;color:#fff;font:16px/24px Arial}i{width:14px;height:14px}";
    const button = "<button><i></i>Save and go</button>";
    for (const icon of ["#fde047", "#fff"]) {
      const f = await inspect(page(`${css}i{background:${icon}}button{gap:14px}`, button), page(`${css}i{background:${icon}}button{gap:6px}`, button));
      assert.ok(f.every((x) => !/Move button|did not move/.test(x.suggestion)), said(f));
      assert.ok(f.some((x) => x.category === "spacing" && x.element === "button" && x.severity !== "low"), said(f));
    }
  });

  test("a section in a slightly other colour is named itself, not the card on it", async () => {
    const css = ".w{padding:24px;height:240px}.c{background:#fff;padding:16px;border-radius:8px}";
    const html = '<div class="w"><h3 style="margin:0 0 12px">Boats</h3><div class="c">Swift, ten seats</div></div>';
    for (const [then, now] of [["#e2e8f0", "#f1f5f9"], ["#0f766e", "#1e293b"]]) {
      const f = await inspect(page(`${css}.w{background:${then}}`, html), page(`${css}.w{background:${now}}`, html));
      assert.deepEqual(big(f), ["color background-color div.w"], said(f));
      assert.match(f[0].expected, new RegExp(then));
    }
  });
});
