// Defects a sixth, short independent check proved in the fixes before it, in Inspect: the page blamed
// for what ::before paints, soft letter edges on a new background, the size of a switch, corners drawn
// by a border, and full-page pictures of dark pages, reveals and app shells.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, test } from "node:test";
import sharp from "sharp";
import { capturePage, type CaptureOptions } from "../src/capture.js";
import { runInspection } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
const open: (() => void)[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const c of open) c();
});

const page = (css: string, html: string) => `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;color:#222;font:16px/24px Arial}${css}</style>${html}`;
async function inspect(then: string, now: string): Promise<Finding[]> {
  const size = { width: 720, height: 420 };
  let found: Finding[] = [];
  await withFixture(now, then, size, async (f) => {
    found = (await runInspection({ reference: f.reference, url: f.url, ...size, baseDir: f.dir, reuseBrowser: true })).result.findings;
  });
  return found;
}
const said = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element ?? "-"}: ${f.expected} | ${f.actual} | ${f.suggestion}`).join("\n");
const big = (l: Finding[]) => l.filter((f) => f.severity !== "low").map((f) => [f.category, f.property ?? "", f.element ?? ""].join(" "));

const rows = '<div class="r"><span>Weekly mail</span><span class="sw" id="s1"><i></i></span></div><div class="r"><span>Text alerts</span><span class="sw" id="s2"><i></i></span></div>';
const SWITCH = ".r{display:flex;justify-content:space-between;align-items:center;margin:20px;padding:12px 0;border-bottom:1px solid #e5e7eb}.sw{width:44px;height:24px;border-radius:12px;background:#2563eb;padding:2px;display:block}.sw i{display:block;width:20px;height:20px;border-radius:50%;background:#fff}";

describe("what a finding names", { concurrency: 3, skip: ready ? false : "no browser" }, () => {
  const side = (c: string) => page(`.pg{position:relative;height:400px;padding-left:260px}.pg::before{content:"";position:absolute;left:0;top:0;bottom:0;width:240px;background:${c}}`, '<div class="pg"><h2>Boats</h2><p>Three leave today.</p></div>');
  test("what ::before paints is not the background of the page", async () => {
    const l = await inspect(side("#dbeafe"), side("#f1f5f9"));
    assert.ok(l.length > 0 && !l.some((f) => f.element === "body"), said(l));
  });

  test("a new background of the page is one finding, letters included", async () => {
    const text = (c: string) => page(`body{background:${c}}main{margin:30px;width:600px}`, "<main><h1>Harbour news</h1><p>The ferry leaves at nine, at noon and at four.</p><p>Bring a coat: it is cold on deck.</p></main>");
    const l = await inspect(text("#a7f3d0"), text("#ffffff"));
    assert.deepEqual(l.map((f) => `${f.element} ${f.property}`), ["body background-color"], said(l));
    assert.match(l[0].suggestion, /What lies on it is not what changed/);
  });

  test("a wider or moved switch is the switch, not its knob", async () => {
    const wide = await inspect(page(`${SWITCH}.sw{width:56px}`, rows), page(SWITCH, rows));
    for (const id of ["#s1", "#s2"]) assert.ok(big(wide).includes(`size width ${id}`), said(wide));
    const left = await inspect(page(`${SWITCH}#s1{margin-right:20px}`, rows), page(SWITCH, rows));
    assert.ok(big(left).some((f) => f.startsWith("position") && f.endsWith("#s1")), said(left));
  });

  test("a border shows a corner on a box in the colour of the page", async () => {
    const tag = (r: number) => page(`#t{display:inline-block;margin:24px;padding:4px 12px;background:#fff;border:1px solid #475569;border-radius:${r}px}`, '<span id="t">Vegan</span>');
    const l = await inspect(tag(0), tag(6));
    assert.ok(l.some((f) => f.property === "border-radius" && f.element === "#t" && /≈ 0px/.test(f.expected)), said(l));
  });
});

describe("a full-page picture", { concurrency: 3, skip: ready ? false : "no browser" }, () => {
  async function shot(html: string, o: Partial<CaptureOptions> = {}) {
    const s = createServer((_req, res) => void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html>${html}`));
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    open.push(() => (s.closeAllConnections(), s.close()));
    const r = await capturePage({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/`, width: 400, height: 300, reuseBrowser: true, waitUntil: "load", fullPage: true, ...o });
    const pixel = async (left: number, top: number) => (await sharp(r.screenshot).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()).toString("hex");
    return { ...r, pixel, size: await sharp(r.screenshot).metadata() };
  }
  test("a dark <html> behind a see-through body stays dark", async () => {
    const r = await shot('<style>html{background:#0f172a;color:#fff}html,body{height:100%;margin:0;overflow-x:hidden}#root{height:100%}</style><body><div id="root"><div style="height:1000px">Boats</div></div>');
    assert.deepEqual([r.size.height, await r.pixel(200, 150), await r.pixel(200, 900)], [1000, "0f172a", "0f172a"]);
  });

  test("a decoration at the foot of the body stays on the first screen", async () => {
    const r = await shot('<style>html{background:#fff}html,body{height:100%;margin:0;overflow-x:hidden}body{position:relative;background:#eef3f8}body::after{content:"";position:absolute;right:0;bottom:0;width:100px;height:50px;background:#f00}</style><body><div style="height:1000px"></div>');
    assert.deepEqual([await r.pixel(350, 275), await r.pixel(350, 975)], ["ff0000", "eef3f8"]);
  });

  test("a reveal is shown at its end, at the fold and with an end told as a length", async () => {
    const box = (css: string, before: number) => `<style>body{margin:0}.g{height:${before}px}.e{height:900px}.b{width:200px;height:100px;background:#00f;animation:k linear both;animation-timeline:view()}${css}</style><div class="g"></div><div class="b"></div><div class="e"></div>`;
    const fold = await shot(box("@keyframes k{from{opacity:0;transform:translateY(60px)}}.b{animation-range:entry 0% cover 40%}", 250));
    assert.equal(await fold.pixel(50, 260), "0000ff");
    for (const end of ["cover 150px", "cover 40vh", "cover calc(10% + 50px)"]) assert.equal(await (await shot(box(`@keyframes k{to{opacity:1;transform:none}}.b{opacity:.2;transform:translateY(60px);animation-range:entry 0% ${end}}`, 500))).pixel(50, 510), "0000ff", end);
  });

  test("a shell that is still fading in is told", async () => {
    const r = await shot('<style>html,body{margin:0;height:100%}body{overflow:hidden;display:flex}main{flex:1;overflow:auto;animation:f .6s .3s both}@keyframes f{from{opacity:0}}</style><body><main><div style="height:900px"></div></main>');
    assert.match(r.warnings.join("\n"), /scrolls inside main/);
  });
});
