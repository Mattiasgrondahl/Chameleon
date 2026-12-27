// Content that is swapped in for a test has to still be there when the page is looked at, and a layout
// finding has to be about something a person would miss.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { closeSharedBrowser } from "../src/capture.js";
import { layoutProblems, onPage, takeStep, type CheckContext } from "../src/checks/page.js";
import { stressSchema, stressTest } from "../src/checks/stress.js";
import { allow } from "../src/front/grants.js";
import { loadPart } from "../src/front/part.js";
import type { Scenario } from "../src/front/play.js";
import { Experiment, NotSupported } from "../src/lab/experiment.js";
import { browserAvailable } from "./checks-fixtures.js";

const store = (process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-content-store-")));
const dirs: string[] = [store];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});
const opts = { timeout: 300_000, skip: (await browserAvailable()) ? false : "no browser" };
const CSS = "<style>body{margin:0;font:16px/20px Arial}.row{display:flex;gap:4px;width:300px;overflow:hidden}.name{white-space:nowrap}button{flex:none}</style>";
const ROW = (name: string) => `${CSS}<div id="box"><div class="row"><span class="name">${name}</span><button id="go">Go</button></div></div>`;

async function project(html: string, part: Record<string, unknown> = {}): Promise<{ ctx: CheckContext; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), "di-content-"));
  dirs.push(dir);
  await mkdir(join(dir, "design-checks"));
  await writeFile(join(dir, "page.html"), `<!doctype html>${html}`);
  await writeFile(join(dir, "design-checks", "box.json"), JSON.stringify({ version: 1, component: "box", url: "page.html", viewport: { width: 800, height: 400 }, target: "#box", ...part }));
  return { dir, ctx: { baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true } };
}
async function look(html: string, scenario: Scenario, part: Record<string, unknown> = { play: { text: [".name"] } }) {
  const { ctx } = await project(html, part);
  await allow(ctx, await loadPart(ctx, "box"));
  const e = await Experiment.start(ctx, await loadPart(ctx, "box"), { uses: { play: true }, budget: "standard" });
  return e.look({ width: 800, scenario });
}

test("content the page draws again is not tried, never fine", opts, async () => {
  const redraw = `${ROW("Ada")}<script>setInterval(()=>{const n=document.querySelector(".name");if(n.textContent!=="Ada")n.textContent="Ada"},20)</script>`;
  await assert.rejects(look(redraw, "long-label"), (err: Error) => err instanceof NotSupported && /drew its own content again/.test(err.message));
});

test("localized text gets longer also without Latin vowels, and large text reaches shadow roots", opts, async () => {
  for (const name of ["Настройки профиля", "Zurück für Gäste"]) {
    const sight = await look(ROW(name), "localized");
    const said = sight.elements.find((e) => e.selector.includes("span"))!.text;
    assert.ok(said.length >= name.length * 1.3, said);
  }
  const shadow = `${CSS}<div id="box"><x-card></x-card></div><script>document.querySelector("x-card").attachShadow({mode:"open"}).innerHTML='<b style="font-size:16px">Name</b>'</script>`;
  const sight = await look(shadow, "large-text", {});
  assert.equal(sight.elements.find((e) => e.tag === "b")?.style.fontSize, "20.8px");
});

test("a list that the part's own steps wait for is there to be changed", opts, async () => {
  const late = `<div id="box"><ul id="l"></ul></div><script>setTimeout(()=>{l.innerHTML="<li>One</li><li>Two</li>"},700)</script>`;
  const sight = await look(late, "empty-list", { steps: [{ op: "waitVisible", target: "#l li >> nth=0" }], play: { list: { item: "#l li", most: 9 } } });
  assert.ok(!sight.elements.some((e) => e.tag === "li"));
});

test("hidden-on-purpose boxes and empty decoration are not cut-off content; cut-off words are", opts, async () => {
  const html = `<style>body{margin:0}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}section{position:relative;overflow:hidden;height:80px}i{position:absolute;right:-160px;top:0;width:300px;height:60px;background:#ccd}p{white-space:nowrap;margin:0}#cut{width:60px;overflow:hidden}#wide{width:900px;height:9px}</style>
<span class="sr">Search the whole catalogue</span><section id="hero"><h1>Hi</h1><i></i></section><div id="cut"><p>A long line of words that is cut</p></div><div id="wide"></div>`;
  const { ctx } = await project(html);
  await onPage(ctx, { url: "page.html", width: 400, height: 400 }, 20_000, false, async (s) => {
    const shot = await s.capture({ layout: true });
    const found = layoutProblems(shot.elements, shot.overflowX, 400);
    assert.deepEqual(found.map((p) => p.selector), ["#wide", "#cut"]);
    assert.match(found[0].detail, /wider than the window: #wide reaches past it\.$/);
  });
});

test("a named part that the box around it cuts off is found", opts, async () => {
  const { ctx } = await project(`<style>.card{width:200px;height:60px;overflow:hidden;white-space:nowrap}button{padding:8px 16px}</style><div class="card"><span>Price 12 coins today</span> <button id="buy">Buy it now</button></div>`);
  const r = await stressTest(ctx, stressSchema.parse({ version: 1, url: "page.html", from: 600, to: 602, selector: "#buy" }));
  assert.equal(r.verdict, "fail");
  assert.match(r.ranges[0].detail, /div\.card.* is cut off/);
  // The picture outlines what is named.
  const raw = await sharp(join(ctx.outDir, "evidence", `${r.evidence[0]}.png`)).removeAlpha().raw().toBuffer();
  assert.ok(raw.some((v, i) => i % 3 === 0 && v === 0xe1 && raw[i + 1] === 0x1d && raw[i + 2] === 0x48));
});

test("nothing is clicked once the page has left between two steps", opts, async () => {
  const seen: string[] = [];
  const serve = async (html: string) => {
    const server = createServer((q, r) => { seen.push(q.url!); r.setHeader("content-type", "text/html"); r.end(html); });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
  };
  const other = await serve(`<button id="b" onclick="fetch('/clicked')">Delete</button>`);
  const first = await serve(`<button id="a" onclick="setTimeout(()=>location.href='${other.url}',300)">Open</button>`);
  const { ctx } = await project("");
  try {
    await assert.rejects(
      onPage(ctx, { url: first.url, width: 400, height: 300 }, 20_000, true, async (s) => {
        await takeStep(s, { op: "click", target: "#a" });
        await takeStep(s, { op: "waitVisible", target: "#b" });
        await takeStep(s, { op: "click", target: "#b" });
      }),
      /it opened another page/,
    );
    assert.ok(!seen.includes("/clicked"));
  } finally {
    for (const s of [first.server, other.server]) { s.closeAllConnections(); s.close(); }
  }
});

test("a step does not load another page, also while its click is still waiting", opts, async () => {
  let hits = 0;
  const other = createServer((_q, s) => (hits++, s.end('<button id="b">Delete everything</button>')));
  const first = createServer((_q, s) => s.setHeader("content-type", "text/html").end(`<button id="a" onclick="setTimeout(()=>location='http://127.0.0.1:${(other.address() as AddressInfo).port}/',300)">a</button><button id="b" disabled>b</button>`));
  for (const s of [other, first]) await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  try {
    const { ctx } = await project("<p>x</p>");
    await assert.rejects(
      onPage(ctx, { url: `http://127.0.0.1:${(first.address() as AddressInfo).port}/`, width: 400, height: 300 }, 30_000, true, async (s) => {
        await takeStep(s, { op: "click", target: "#a" });
        await takeStep(s, { op: "click", target: "#b", timeoutMs: 2_000 });
      }),
      /click #b: it opened another page/,
    );
    assert.equal(hits, 0);
  } finally {
    for (const s of [other, first]) (s.closeAllConnections(), s.close());
  }
});

test("a column squeezed to a pixel is told, and so are the words of a part its card cuts off", opts, async () => {
  const { ctx, dir } = await project(`${CSS}<div style="display:flex"><aside style="flex:none;width:320px">menu</aside><main style="flex:1;min-width:0;overflow:hidden"><h1>All your orders</h1></main></div>
<div class="card" style="width:200px;overflow:hidden"><div id="wrap"><span style="white-space:nowrap">Price 12 coins today and a lot more words to read</span></div></div>`);
  const url = join(dir, "page.html");
  const narrow = await stressTest(ctx, stressSchema.parse({ version: 1, url, from: 320, to: 322, exhaustive: true }));
  assert.ok(narrow.ranges.some((r) => r.selector.startsWith("main") && r.from === 320), JSON.stringify(narrow.ranges));
  const part = await stressTest(ctx, stressSchema.parse({ version: 1, url, from: 600, to: 610, budget: 2, selector: "#wrap" }));
  assert.match(part.ranges.map((r) => r.detail).join(), /div\.card.* is cut off/);
});

test("larger text: a ticking node does not stop it, a closed shadow root does", opts, async () => {
  const large = async (body: string) => look(body, "large-text", {});
  await large('<div id="box"><p>Hello there</p><div id="t"><span>0</span></div></div><script>let n=0;setInterval(()=>{t.innerHTML="<span>"+ ++n+"</span>"},30)</script>');
  await large('<style>x-dot{display:block;width:20px;height:20px}</style><div id="box"><p>Hello</p><x-dot></x-dot></div>');
  await assert.rejects(large('<div id="box"><x-card> </x-card></div><script>document.querySelector("x-card").attachShadow({mode:"closed"}).innerHTML="<p>inside</p>"</script>'), NotSupported);
});

test("a badge past a side that is not clipped, and a picture that is only decoration, are not cut off", opts, async () => {
  const problems = async (html: string): Promise<string[]> => {
    const { ctx } = await project(html);
    let out: string[] = [];
    await onPage(ctx, { url: "page.html", width: 800, height: 400 }, 30_000, false, async (s) => {
      const shot = await s.capture({ layout: true });
      out = layoutProblems(shot.elements, shot.overflowX, 800).map((p) => p.key);
    });
    return out;
  };
  const badge = (overflow: string) => `<style>#b{position:relative;margin:40px;width:200px;height:60px;${overflow}}#b b{position:absolute;left:20px;top:50px;height:30px}</style><div id="b"><b>New item</b></div>`;
  assert.deepEqual(await problems(badge("overflow-x:clip")), []);
  assert.deepEqual(await problems(badge("overflow:clip")), ["cut-off|#b"]);
  const blob = (hidden: string) => `<style>#h{position:relative;width:400px;height:100px;overflow:hidden}svg{position:absolute;left:300px;top:0;width:200px;height:80px}</style><div id="h"><h1>Hello</h1><svg${hidden}><circle cx="100" cy="40" r="40"/></svg></div>`;
  assert.deepEqual(await problems(blob(' aria-hidden="true"')), []);
  assert.deepEqual(await problems(blob("")), ["cut-off|#h"]);
});
