// Defects an independent review of 2026-12-23 proved in the capture. Each test but the one about
// a shadow root (a guard: Chrome already lists those animations) failed before its fix.
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import sharp from "sharp";
import { capturePage, closeSharedBrowser, setCaptureDeadlineForTest, type CaptureOptions } from "../src/capture.js";

type Handler = (path: string, req: IncomingMessage, res: ServerResponse) => boolean;
const open: (() => void)[] = [];
async function serve(pages: Record<string, string>, extra?: Handler): Promise<{ url: string; hits: string[] }> {
  const hits: string[] = [];
  const s = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    hits.push(path);
    if (extra?.(path, req, res)) return;
    if (pages[path] === undefined) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">${pages[path]}`);
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  open.push(() => (s.closeAllConnections(), s.close()));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, hits };
}
const cap = (url: string, o: Partial<CaptureOptions> = {}) => capturePage({ url, width: 400, height: 300, reuseBrowser: true, waitUntil: "load", ...o });
const pixel = async (png: Buffer, left: number, top: number) => (await sharp(png).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()).toString("hex");
const script = (js: string) => `<script>${js}</script>`;
after(async () => {
  setCaptureDeadlineForTest(undefined);
  await closeSharedBrowser();
  for (const c of open) c();
});

test("a page cannot reach a refused host through speculation rules", async () => {
  const refused = await serve({ "/x": "no" });
  const rules = (path: string) => `{"prefetch":[{"source":"list","urls":["${refused.url}/${path}"],"eagerness":"immediate"}]}`;
  const own = await serve({
    "/tag": `<script type="speculationrules">${rules("tag")}</script>`,
    "/late": script(`const s=document.createElement("script");s.type="speculationrules";s.textContent=${JSON.stringify(rules("late"))};document.body.append(s)`),
    "/nested": script(`const d=document.createElement("div");const s=document.createElement("script");s.type="SpeculationRules";s.textContent=${JSON.stringify(rules("nested"))};d.append(s);document.body.append(d)`),
    "/header": "<p>header</p>",
  }, (path, _req, res) => {
    if (path === "/rules.json") return res.writeHead(200, { "content-type": "application/speculationrules+json" }).end(rules("header")), true;
    if (path === "/header") res.setHeader("speculation-rules", '"/rules.json"');
    return false;
  });
  for (const p of ["/tag", "/late", "/nested", "/header"]) await cap(own.url + p, { waitMs: 700, allowHttpRequest: (u) => u.origin === own.url });
  assert.deepEqual(refused.hits, []);
});

test("an animation that follows the scroll position is left where it is", async () => {
  const s = await serve({ "/": `<style>@keyframes sh{to{height:20px;background:#f00}}#hd{position:sticky;top:0;height:100px;background:#00f;animation:sh linear both;animation-timeline:scroll(root);animation-range:0 200px}</style><div id="hd"></div><div style="height:2000px"></div>` });
  const r = await cap(s.url);
  assert.equal(await pixel(r.screenshot, 200, 60), "0000ff");
  assert.equal(r.elements.find((e) => e.selector === "#hd")?.box.height, 100);
});

test("an animation inside a shadow root is settled too", async () => {
  const s = await serve({ "/": '<div id="h"></div>' + script(`h.attachShadow({mode:"open"}).innerHTML='<style>@keyframes a{from{height:20px}to{height:120px}}i{display:block;width:200px;background:#00f;animation:a 60s linear both}</style><i></i>'`) });
  assert.equal((await cap(s.url)).elements.find((e) => e.tag === "i")?.box.height, 120);
});

test("parts nobody can see are not listed", async () => {
  const hide: Record<string, string> = {
    translate: "overflow:hidden;height:0;translate:0 0", willchange: "overflow:hidden;height:0;will-change:transform", contain: "overflow:hidden;height:0;contain:layout",
    backdrop: "overflow:hidden;height:0;backdrop-filter:blur(1px)", rotate: "overflow:hidden;height:0;rotate:0deg",
  };
  const plain: Record<string, string> = { clippath: "clip-path:inset(100%)", paint: "contain:paint;height:0", filter: "filter:opacity(0)" };
  const s = await serve({
    "/": "<style>p{width:120px;height:24px;margin:0}.abs p{position:absolute;top:0}</style>" +
      Object.entries(hide).map(([k, v]) => `<div class="abs" style="${v}"><p class="g-${k}">${k}</p></div>`).join("") +
      Object.entries(plain).map(([k, v]) => `<div style="${v}"><p class="g-${k}">${k}</p></div>`).join("") +
      '<div style="clip-path:inset(10%);filter:opacity(.5)"><p class="shown">shown</p></div>',
  });
  const r = await cap(s.url);
  assert.deepEqual(r.elements.filter((e) => e.text).map((e) => e.text), ["shown"]);
});

test("a download is not taken for another document", async () => {
  const s = await serve({ "/": '<a id="dl" href="/file.bin">Get</a><a id="tab" href="#two">Tab</a>' }, (path, _req, res) => {
    if (path !== "/file.bin") return false;
    res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=f.bin" }).end("abc");
    return true;
  });
  await cap(s.url, {
    session: async (x) => {
      await x.page.locator("#dl").click();
      await x.page.waitForTimeout(400);
      await x.page.locator("#tab").click();
      await x.page.waitForTimeout(100);
      x.assertStayed();
    },
  });
});

test("a page that hangs does not take the captures beside it down", async () => {
  const s = await serve({ "/plain": "<p id=p>plain</p>", "/hang": "<p>h</p>" + script("onload=()=>setTimeout(()=>{for(;;);},100)") });
  await cap(s.url + "/plain");
  setCaptureDeadlineForTest(2500);
  const bad = cap(s.url + "/hang", { waitMs: 600 }).then(() => "finished", () => "stopped");
  await new Promise((r) => setTimeout(r, 1000));
  setCaptureDeadlineForTest(undefined);
  const good = cap(s.url + "/plain", { waitMs: 3500 }).then((r) => r.elements.length, (e: Error) => e.message);
  assert.deepEqual(await Promise.all([bad, good]), ["stopped", 1]);
  assert.equal((await cap(s.url + "/plain")).elements.length, 1);
});

test("a full page too large to compare is refused with its size", async () => {
  const s = await serve({ "/": '<div style="height:400000px">x</div>' });
  await assert.rejects(cap(s.url, { fullPage: true }), /The page is 400x400000 px, more than the 64 million pixels/);
});

test("a page that replaces itself with content without an address says so", async () => {
  const s = await serve({ "/": script("onload=()=>location.replace(URL.createObjectURL(new Blob(['<p>b</p>'],{type:'text/html'})))") });
  assert.match((await cap(s.url, { waitMs: 500 })).warnings.join("\n"), /replaced itself with blob/);
});
