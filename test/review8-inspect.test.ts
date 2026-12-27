// Defects an independent review of 2026-12-23 proved in Inspect: what the browser loads without
// asking, trials that only hid a difference, and text findings about something inside the text.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, test } from "node:test";
import sharp from "sharp";
import { capturePage, cookiesOf, type CaptureOptions } from "../src/capture.js";
import { confineUrl, directHosts, hostAllowed, isLoopbackHost, LOCAL_HOSTS, subresourceAllowed } from "../src/confine.js";
import { runInspection, type InspectOptions } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser, withFixture } from "./checks-fixtures.js";

const ready = await browserAvailable();
const open: (() => void)[] = [];
after(async () => {
  await closeSharedBrowser();
  for (const c of open) c();
});

async function serve(pages: Record<string, string>, host = "127.0.0.1"): Promise<{ url: string; host: string; hits: string[] }> {
  const hits: string[] = [];
  const s = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    hits.push(path);
    if (path === "/pic.svg") return void res.writeHead(200, { "content-type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="#00f"/></svg>');
    if (pages[path] === undefined) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">${pages[path]}`);
  });
  await new Promise<void>((r) => s.listen(0, host, r));
  open.push(() => (s.closeAllConnections(), s.close()));
  const { port } = s.address() as AddressInfo;
  return { url: `http://${host}:${port}`, host: `${host}:${port}`, hits };
}
const cap = (url: string, o: Partial<CaptureOptions> = {}) => capturePage({ url, width: 400, height: 300, reuseBrowser: true, waitUntil: "load", ...o });
const pixel = async (png: Buffer, left: number, top: number) => (await sharp(png).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()).toString("hex");
const script = (js: string) => `<script>${js}</script>`;

describe("what a page can reach", { skip: !ready && "no browser" }, () => {
  test("speculation rules reach no refused host, wherever the page hides them", async () => {
    const refused = await serve({});
    const rules = (name: string) => `{"prefetch":[{"source":"list","urls":["${refused.url}/${name}"],"eagerness":"immediate"}]}`;
    const made = (name: string) => `const s=document.createElement("script");s.type="speculationrules";s.textContent=${JSON.stringify(rules(name))};`;
    const tag = (name: string) => `<script type="speculationrules">${rules(name)}</script>`;
    const pages = {
      "/typeflip": script(`${made("typeflip")}document.body.append(s);s.type="text/plain"`),
      "/untyped": script(`${made("untyped")}document.body.append(s);s.removeAttribute("type")`),
      "/shadow": '<div id="h"></div>' + script(`${made("shadow")}h.attachShadow({mode:"open"}).append(s)`),
      "/closed": '<div id="h"></div>' + script(`${made("closed")}h.attachShadow({mode:"closed"}).append(s)`),
      "/declared": `<div><template shadowrootmode="closed">${tag("declared")}</template></div>`,
      "/override": script(`Element.prototype.remove=function(){};${made("override")}document.body.append(s)`),
      "/svg": `<svg>${tag("svg")}</svg>`,
    };
    const own = await serve(pages);
    const visit = (path: string, more: Partial<CaptureOptions>) => cap(own.url + path, { waitMs: 700, allowHttpRequest: (u) => u.origin === own.url, ...more });
    await visit("/typeflip", {});
    assert.deepEqual(refused.hits, ["/typeflip"], "the browser does load it when nothing stops it, so this test can fail");
    refused.hits.length = 0;
    for (const p of Object.keys(pages)) await visit(p, { directHosts: [own.host] });
    assert.deepEqual(refused.hits, []);
  });

  test("the page, its pictures and its data still load", async () => {
    const other = await serve({});
    const own = await serve({ "/": `<img src="/pic.svg" style="display:block"><img src="${other.url}/pic.svg" style="display:block">` });
    // The second server is allowed but is not a host the browser can connect to by itself.
    const r = await cap(own.url, { allowHttpRequest: () => true, directHosts: [own.host] });
    assert.deepEqual([await pixel(r.screenshot, 20, 20), await pixel(r.screenshot, 20, 70)], ["0000ff", "0000ff"]);
    assert.deepEqual(r.warnings, []);
  });

  test("a listed address is written the way the browser reads it", () => {
    assert.deepEqual(directHosts(["10.0.0.7", "fd00::1", "dev.example", "169.254.169.254"]).slice(LOCAL_HOSTS.length), ["10.0.0.7", "[fd00::1]", "dev.example"]);
  });

  test("other names of this computer open", async () => {
    const own = await serve({ "/": '<img src="/pic.svg" style="display:block">' });
    const { port } = new URL(own.url);
    // 127.0.0.2 is this computer on Windows and Linux; macOS has to be told.
    for (const host of ["app.localhost", "localhost.", ...(process.platform === "darwin" ? [] : ["127.0.0.2"])]) {
      const at = host === "127.0.0.2" ? await serve({ "/": '<img src="/pic.svg" style="display:block">' }, host) : own;
      const r = await cap(`http://${host}:${host === "127.0.0.2" ? new URL(at.url).port : port}/`, { allowHttpRequest: () => true, directHosts: directHosts([]) });
      assert.equal(await pixel(r.screenshot, 20, 20), "0000ff", host);
    }
  });

  test("a cookie that comes with a redirect is kept, one for another host is not", () => {
    const from = new URL("http://127.0.0.2:3000/login/now");
    const [c, ...none] = cookiesOf("sid=a=b; Path=/; HttpOnly; SameSite=Lax; Max-Age=60\nx=1; Domain=example.com\n=bad", from);
    assert.deepEqual([c.name, c.value, c.domain, c.path, c.httpOnly, c.secure, c.sameSite], ["sid", "a=b", "127.0.0.2", "/", true, false, "Lax"]);
    assert.ok(c.expires! > Date.now() / 1000);
    assert.deepEqual(none, []);
    assert.deepEqual(cookiesOf("a=1; Domain=.shop.example", new URL("https://my.shop.example/x/y")).map((k) => [k.domain, k.path]), [[".shop.example", "/x"]]);
    assert.deepEqual(cookiesOf("a=1; Domain=com\nb=1; Secure", new URL("http://shop.com/")), []);
  });
  test("a full-page picture shows what comes in with the scroll position", async () => {
    const css = "<style>.s{height:400px}.b{width:200px;height:100px;background:#00f;animation:in linear both;animation-timeline:view();animation-range:entry 0% cover 40%}@keyframes in{from{opacity:0;transform:translateY(80px)}}</style>";
    const s = await serve({ "/": css + '<div class="s"><div class="b"></div></div>'.repeat(3) });
    const r = await cap(s.url, { fullPage: true });
    assert.deepEqual([await pixel(r.screenshot, 50, 50), await pixel(r.screenshot, 50, 450), await pixel(r.screenshot, 50, 850)], ["0000ff", "0000ff", "0000ff"]);
    assert.deepEqual(r.elements.filter((e) => e.box.width === 200).map((e) => e.box.y), [0, 400, 800]);
  });
  test("a full-page picture leaves alone what does not wait for the page to scroll", async () => {
    const css = "<style>.g{height:500px}.b{width:200px;height:100px;background:#00f}@keyframes t{to{opacity:1}}@keyframes h{from{background:#f00}}@keyframes c{0%,100%{transform:scale(.5)}}";
    const shot = async (style: string, html: string) => cap((await serve({ "/": `${css}${style}</style>${html}` })).url, { fullPage: true });
    // Hidden by the page itself until the animation ends.
    const hidden = await shot(".b{opacity:0;animation:t linear forwards;animation-timeline:view();animation-range:entry}", '<div class="g"></div><div class="b"></div><div class="g"></div>');
    assert.equal(await pixel(hidden.screenshot, 50, 550), "0000ff");
    assert.deepEqual(hidden.warnings, []);
    // On the first screen in part.
    const partly = await shot(".b{opacity:0;animation:t linear forwards;animation-timeline:view();animation-range:entry 0% entry 80%}", '<div style="height:220px"></div><div class="b"></div><div class="g"></div>');
    assert.equal(await pixel(partly.screenshot, 50, 250), "0000ff");
    // A header that another section further down drives.
    const header = await shot("body{timeline-scope:--s}.h{height:60px;background:#0a0;animation:h linear both;animation-timeline:--s;animation-range:entry}.s{view-timeline:--s;height:200px}", '<div class="h"></div><div class="g"></div><div class="s"></div>');
    assert.equal(await pixel(header.screenshot, 50, 30), "ff0000");
    // A sideways carousel follows its own scroll position.
    const row = await shot(".c{display:flex;width:300px;overflow-x:auto;scrollbar-width:none}.i{flex:0 0 100px;height:100px;background:#00f;animation:c linear both;animation-timeline:view(inline)}", `<div class="g"></div><div class="c">${'<div class="i"></div>'.repeat(4)}</div><div class="g"></div>`);
    assert.equal(await pixel(row.screenshot, 5, 505), "ffffff");
  });
});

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
const tried = (l: Finding[]) => l.filter((f) => /^Tried in a throwaway page/.test(f.suggestion));

describe("a trial that only hides the difference", { skip: !ready && "no browser" }, () => {
  const button = "button{margin:24px;padding:8px 16px;border:0;background:#0f766e;color:#fff;font:16px/24px Arial}";
  test("a width is not the answer to other words", async () => {
    const l = await inspect(page(button, "<button>Save and continue</button>"), page(button, "<button>Save</button>"), { trials: 4 });
    assert.deepEqual(tried(l), [], said(l));
    assert.ok(l.length > 0);
  });
  test("a width is not the answer to a larger font", async () => {
    const l = await inspect(page(`${button}button{font-size:20px}`, "<button>Save and continue</button>"), page(button, "<button>Save and continue</button>"), { trials: 4 });
    assert.deepEqual(tried(l), [], said(l));
    assert.match(said(l), /font-size ≈ 20px/);
  });
  test("a flat colour is not the answer to a pattern", async () => {
    const css = "div{width:300px;height:120px;margin:24px;background:#1e293b}";
    const l = await inspect(page(`${css}div{background:repeating-linear-gradient(45deg,#1e293b 0 10px,#64748b 10px 20px)}`, "<div></div>"), page(css, "<div></div>"), { trials: 4 });
    assert.deepEqual(tried(l), [], said(l));
  });
  test("a width that is the answer is still told as tried", async () => {
    const css = "div{width:200px;height:120px;margin:24px;background:#1e293b}";
    const l = await inspect(page(`${css}div{width:240px}`, "<div></div>"), page(css, "<div></div>"), { trials: 4 });
    assert.match(tried(l)[0]?.suggestion ?? said(l), /width: 240px on div/);
  });
  test("a second mistake that the first one covered up is told as well", async () => {
    const css = "main{display:flex;gap:16px;padding:20px;background:#29343f;width:640px}i{flex:0 0 120px;height:90px;background:#d9b779}";
    const html = "<main><i></i><i></i><i></i></main>";
    const l = await inspect(page(`${css}main{gap:60px}i:nth-of-type(1){flex-basis:132px}`, html), page(css, html), { trials: 4 });
    assert.match(tried(l)[0]?.suggestion ?? said(l), /gap: 60px on main/);
    const second = l.find((f) => f.element === "i:nth-of-type(1)" && f.severity !== "low");
    assert.match(second?.expected ?? said(l), /width ≈ 132px/);
    assert.match(second?.suggestion ?? "", /^Seen with that change in place/);
    // Boxes in a row push each other along: with two of them wrong only the first is measured right.
    const two = await inspect(page(`${css}main{gap:60px}i:nth-of-type(1){flex-basis:132px}i:nth-of-type(3){flex-basis:100px}`, html), page(css, html), { trials: 4 });
    assert.deepEqual(two.filter((f) => /^Seen with/.test(f.suggestion)).map((f) => f.element), ["i:nth-of-type(1)"], said(two));
  });
  test("a right change is told as tried although the same element has another mistake", async () => {
    const html = "<button>Save and go</button>";
    const width = await inspect(page(`${button}button{width:200px;color:#fde047}`, html), page(`${button}button{width:150px}`, html), { trials: 4 });
    assert.match(tried(width)[0]?.suggestion ?? said(width), /width: 200px on button/);
    const font = await inspect(page(`${button}button{font-size:18px;background:#be123c}`, html), page(button, html), { trials: 4 });
    assert.match(tried(font)[0]?.suggestion ?? said(font), /font-size: 18px on button/);
  });
  test("a button as wide as its text gets its padding told, not a width", async () => {
    const html = "<button>Save and continue</button>";
    const l = await inspect(page(`${button}button{padding:8px 32px}`, html), page(button, html), { trials: 4 });
    assert.match(said(l), /high spacing padding button/);
    assert.deepEqual(tried(l), [], said(l));
  });
  test("a padding that moves an edge that was right is not the answer to another word", async () => {
    const css = "main{display:flex;gap:12px;padding:16px;background:#f1f5f9;width:680px}b{font-weight:400;padding:8px 14px;background:#0f766e;color:#fff}";
    const row = (w: string) => page(css, `<main><b>${w}</b><b>Boats today</b><b>Continue to pay</b><b>Your plan</b></main>`);
    const l = await inspect(row("Save"), row("Orders"), { trials: 4 });
    assert.deepEqual(tried(l), [], said(l));
  });
});

describe("what is inside a text is not its wording", { skip: !ready && "no browser" }, () => {
  const wording = (l: Finding[]) => l.filter((f) => f.category === "content");
  test("an icon that points the other way", async () => {
    const icon = (d: string) => `<button>Options <svg width="12" height="12" viewBox="0 0 12 12"><path d="${d}" fill="none" stroke="#222" stroke-width="2"/></svg></button>`;
    const css = "button{margin:24px;padding:8px 16px;border:0;background:#ddd;font:16px/24px Arial}";
    const l = await inspect(page(css, icon("M2 8l4-4 4 4")), page(css, icon("M2 4l4 4 4-4")));
    assert.deepEqual(wording(l), [], said(l));
    assert.ok(l.length > 0, "the icon is still told");
  });
  test("a marked word", async () => {
    const html = "<p>Save <em>twenty</em> this week only</p>";
    const css = "p{margin:24px}em{font-style:normal}";
    const l = await inspect(page(`${css}em{background:#fde047}`, html), page(css, html));
    assert.deepEqual(wording(l), [], said(l));
    assert.match(said(l), /em/);
  });
  test("a changed number is still told as changed text", async () => {
    const css = "p{margin:24px}";
    const l = await inspect(page(css, "<p>There are 48 boats in the harbour</p>"), page(css, "<p>There are 73 boats in the harbour</p>"));
    assert.equal(wording(l).length, 1, said(l));
  });
  test("a changed number is told although something else lies in or over the text", async () => {
    const css = "p{margin:24px}button{position:relative;margin:24px;padding:8px 16px;border:0;background:#ddd;font:16px/24px Arial}i{position:absolute;inset:0}";
    const between = (a: number, b: number) => page(css, `<p>We sold ${a} <b>red</b> ${b} boats in the harbour this week</p>`);
    const layer = (n: number) => page(css, `<button>Pay ${n} euros now<i></i></button>`);
    for (const [then, now] of [[between(48, 21), between(73, 56)], [layer(48), layer(73)]]) {
      const l = await inspect(then, now);
      assert.equal(wording(l).length, 1, said(l));
    }
  });
  test("bolder text that does not line up is told as a possible font-weight", async () => {
    const css = "p{margin:24px}";
    const html = "<p>Orders placed before noon leave the same day.</p>";
    const l = await inspect(page(`${css}p{font-weight:bold}`, html), page(css, html));
    assert.match(said(l), /font-weight/);
  });
});

describe("what a third review proved", { concurrency: 3, skip: ready ? false : "no browser" }, () => {
  test("a host name that means more than one host is never opened or let past the proxy", () => {
    for (const h of ["*,x.localhost", "*;x.localhost", "127.0.0.2,x.localhost", "*.localhost", "<x>.localhost"]) {
      assert.equal(isLoopbackHost(h), false, h);
      assert.equal(hostAllowed(h, [h]), false, h);
      assert.equal(subresourceAllowed(h, [h]), false, h);
      assert.throws(() => confineUrl(`http://${h}:3000/`, { restrictHosts: true }), h);
    }
    assert.deepEqual(directHosts(["*", "a;b", ".example.com", "<-loopback>", "example.com", "fd00::1"]).slice(-2), ["example.com", "[fd00::1]"]);
    for (const h of ["localhost", "app.localhost", "my-app_1.localhost", "localhost.", "127.0.0.2", "[::1]"]) assert.equal(isLoopbackHost(h), true, h);
  });

  test("a section that starts on the first screen and one that is folded away are shown in a full-page picture", async () => {
    const css = "<style>body{margin:0}.g{height:500px}.b{width:200px;height:100px;background:#00f;animation:k linear both;animation-timeline:view()}";
    const at = async (style: string, before: string, y: number) => pixel((await cap((await serve({ "/": `${css}${style}</style>${before}<div class="b"></div><div class="g"></div>` })).url, { fullPage: true })).screenshot, 50, y);
    const gap = '<div class="g"></div>';
    assert.equal(await at("@keyframes k{from{opacity:0}}.b{animation-range:entry}", '<div style="height:290px"></div>', 340), "0000ff");
    for (const base of ["clip-path:inset(0 100% 0 0)", "transform:scale(0)", "transform:translateX(-300px)", "width:0"]) {
      const to = base.startsWith("clip") ? "clip-path:inset(0)" : base.startsWith("width") ? "width:200px" : "transform:none";
      assert.equal(await at(`@keyframes k{to{${to}}}.b{${base};animation-range:entry}`, gap, 550), "0000ff", base);
    }
    assert.equal(await at("@keyframes k{0%,100%{opacity:0}25%,75%{opacity:1}}.b{opacity:0;animation-range:cover}", gap, 550), "0000ff");
  });

  test("a bolder or tighter heading is not told as a tried font size", async () => {
    const html = "<h3>Starter</h3><h2>Recent orders</h2>";
    const css = "h2,h3{margin:24px;font-family:'Segoe UI',Arial}h3{font-size:18px;line-height:28px;font-weight:600}h2{font-size:24px;line-height:32px;font-weight:600}";
    for (const rule of ["h3{font-weight:700}", "h2{letter-spacing:-.025em}"]) {
      const f = await inspect(page(css + rule, html), page(css, html), { trials: 3 });
      assert.doesNotMatch(said(f), /Tried in a throwaway page: font-size/, rule);
    }
    const real = await inspect(page(`${css}h3{font-size:20px;color:#4f46e5}`, html), page(css, html), { trials: 3 });
    assert.match(said(real), /Tried in a throwaway page: font-size: 20px on h3/);
  });

  test("a changed word beside a phrase that wraps is told on the right element", async () => {
    const html = (n: number) => `<p id="t" style="width:260px;margin:24px">We load ${n} boats at <b>dawn and sail before the tide turns whatever happens today</b></p>`;
    const f = await inspect(page("", html(48)), page("", html(73)));
    assert.deepEqual(f.map((x) => [x.category, x.element]), [["content", "#t"]], said(f));
  });
});
