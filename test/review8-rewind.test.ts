// Defects an independent review proved in Visual Rewind, each as a test: previews that passed although
// something was lost, private content that was written, and ordinary pages that could never pass.
import assert from "node:assert/strict";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { approve } from "../src/checks/baseline.js";
import { visualLock } from "../src/checks/lock.js";
import { loadImage } from "../src/compare.js";
import { addLook, forget, openStore, readLook } from "../src/rewind/store.js";
import { harderToSee } from "../src/rewind/survey.js";
import { BODY, card, cardFile, lab, PRESS, trial, why, type Lab } from "./rewind-helpers.js";

after(closeSharedBrowser);

const THEN = "#card{background:#ffeecc}";
/** Controls that stay readable on any card, so only the thing under test can fail. */
const SAFE = '<button id="go" type="button" style="background:#fff">Go</button><span id="said" style="color:#fff;background:#000">wait</span>';
const onDark = (body: string, css = "", script = PRESS, from = "#203040") => trial({ then: card(`#card{background:${from}}${css}`, SAFE + body, script), now: card(css, SAFE + body, script) });

describe("something on the part vanishes against the old colour", { concurrency: 3 }, () => {
  const lost: Record<string, () => ReturnType<typeof trial>> = {
    "an icon": () => onDark('<svg id="ic" width="40" height="40" viewBox="0 0 40 40"><path d="M5 5h30v30h-30z" fill="#203040"/></svg>'),
    "generated text": () => onDark('<i id="ic"></i>', '#ic::before{content:"SALE";color:#203040;font-size:30px}'),
    "text drawn on a canvas": () => onDark('<canvas id="ic" width="200" height="60"></canvas>', "", `${PRESS};const x=document.getElementById('ic').getContext('2d');x.fillStyle='#203040';x.font='30px sans-serif';x.fillText('Balance',5,40)`),
    "text in a closed shadow tree": () => onDark('<x-a id="ic"></x-a>', "", `${PRESS};customElements.define('x-a',class extends HTMLElement{constructor(){super();this.attachShadow({mode:'closed'}).innerHTML='<p style="color:#203040">Shadow text</p>'}})`),
    "a heading laid over the part": () => {
      const page = (css: string) => card(`${css}#ic{position:absolute;left:60px;top:150px;color:#203040;font-size:24px}`, SAFE, PRESS).replace("</div><script>", '</div><h1 id="ic">Our prices</h1><script>');
      return trial({ then: page("#card{background:#203040}"), now: page("") });
    },
    "text with a fill colour": () => onDark('<p id="ic" style="color:#fff;-webkit-text-fill-color:#203040">Filled text</p>'),
    "the bars of a menu button": () => onDark('<button id="ic" aria-label="Menu" style="background:none;border:0;padding:8px"><span></span><span></span><span></span></button>', "#ic span{display:block;width:40px;height:6px;margin:4px;background:#203040}"),
    "the filled part of a progress bar": () => onDark('<div style="width:200px;height:14px"><div id="ic" style="width:60%;height:14px;background:#203040"></div></div>'),
    "a line": () => onDark('<hr id="ic" style="border:0;height:3px;background:#203040">'),
    "the dots of a list": () => onDark('<ul id="ic"><li style="color:#888">One</li><li style="color:#888">Two</li></ul>', "#ic li::marker{color:#203040}"),
    "a word beside a dot that stays": () => onDark('<svg id="ic" width="200" height="50"><circle cx="25" cy="25" r="22" fill="#ff8800"/><path fill="#203040" d="M60 10h8v30h-8zM75 10h8v30h-8zM90 10h8v30h-8z"/></svg>'),
    "a picture in the background": () => onDark('<i id="ic"></i>', `#ic{display:inline-block;width:40px;height:40px;background:url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><path d="M5 5h30v30h-30z" fill="#203040"/></svg>')}")}`),
    "the name of a chosen file": () => onDark('<input id="ic" type="file" aria-label="File">'),
    "an icon below the window": () => onDark('<div style="margin-top:450px"><svg id="ic" width="40" height="40"><path d="M5 5h30v30h-30z" fill="#203040"/></svg></div>', "#card{height:700px}"),
    "an icon further down in a list": () => onDark('<div style="height:80px;overflow-y:auto"><p style="background:#000;color:#fff;margin:0;height:200px">List</p><svg id="ic" width="40" height="40"><path d="M5 5h30v30h-30z" fill="#203040"/></svg></div>'),
    "faint text": () => onDark('<p id="ic" style="opacity:.35;color:#111">Faint text here</p>', "", PRESS, "#8899aa"),
  };
  for (const [name, run] of Object.entries(lost)) {
    test(name, async () => {
      const { r } = await run();
      assert.equal(r.verdict, "fail", r.headline);
      assert.match(why(r, "readable"), /ic\b/);
      assert.equal(r.details.plan, undefined);
    });
  }
  test("a focus ring drawn as a shadow", async () => {
    const { r } = await trial({ then: card("#card{background:#2458d3}#go:focus{outline:none;box-shadow:0 0 0 4px #2458d3}", BODY.replace("<span", '<span style="background:#fff"'), PRESS), now: card("#go:focus{outline:none;box-shadow:0 0 0 4px #2458d3}", BODY.replace("<span", '<span style="background:#fff"'), PRESS) });
    assert.match(why(r, "readable"), /focus ring of button#go/);
  });
});

describe("what still shows is not called lost", { concurrency: 3 }, () => {
  const glass = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="none" stroke="#666"><circle cx="7" cy="7" r="5"/><path d="M11 11l4 4"/></svg>')}`;
  const kept: Record<string, [body: string, css?: string]> = {
    "a white field on a blue card that turns white": ['<input id="ic" aria-label="Name" style="background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:10px">'],
    "a slider the browser draws": ['<input type="range" id="ic" aria-label="Volume">'],
    "a white disc with a tick": ['<svg id="ic" width="48" height="48"><circle cx="24" cy="24" r="22" fill="#fff" stroke="#cbd5e1"/><path d="M14 25l7 7 14-15" fill="none" stroke="#16a34a" stroke-width="5"/></svg>'],
    "white words on a picture": ['<div style="position:relative;height:70px"><svg width="250" height="70" style="display:block"><rect width="250" height="70" fill="#1e3a5f"/></svg><b id="ic" style="position:absolute;left:20px;top:20px;color:#fff">Lake house</b></div>'],
    "white words of an icon": ['<svg id="ic" width="120" height="40"><rect width="120" height="40" fill="#b91c1c"/><text x="20" y="26" fill="#fff" font-size="18">SALE</text></svg>'],
    "a search field with a picture in it": [`<input id="ic" type="search" placeholder="Search products" style="width:220px;padding:8px 8px 8px 30px;border:1px solid #475569;border-radius:8px;background:#fff url(&quot;${glass}&quot;) no-repeat 8px center">`],
  };
  for (const [name, [body, css]] of Object.entries(kept)) {
    test(name, async () => {
      const { r } = await trial({ then: card(`#card{background:#ffffff}${css ?? ""}`, SAFE + body, PRESS), now: card(`#card{background:#1e40af}${css ?? ""}`, SAFE + body, PRESS) });
      assert.equal(r.verdict, "pass", why(r, "readable"));
    });
  }
  test("a round control looks the same every time it is drawn", async () => {
    const body = `${BODY}<br><label>Name <input id="q"></label><br><label><input type="radio" checked name="r"> A</label>`;
    const checks = [{ id: "type", steps: [{ op: "type", target: "#q", text: "abc" }, { op: "expect", target: "#q", is: "value", value: "abc" }] }];
    const all = await Promise.all([1, 2, 3, 4].map(() => trial({ then: card("#card{background:#ffffff}", body, PRESS), now: card("#card{background:#f1f5f9}", body, PRESS), file: { checks } })));
    assert.deepEqual(all.map(({ r }) => r.verdict), ["pass", "pass", "pass", "pass"], all.map(({ r }) => why(r, "page")).join(" "));
  });
});

describe("what can be told from the picture", { concurrency: 3 }, () => {
  const corners = (then: string, now: string, body = BODY) => trial({ then: card(then, body, PRESS), now: card(now, body, PRESS), fields: ["corners"] });
  test("a header that still covers the square corner is not a round corner", async () => {
    const css = "#card{padding:0;border:0;border-radius:";
    const { r } = await corners(`${css}24px}`, `${css}0}`, `<div style="background:#204060;color:#fff;height:50px">Title</div>${BODY}`);
    assert.equal(r.verdict, "unknown");
    assert.match(why(r, "border-top-left-radius"), /cannot be told/);
  });
  test("a layer in the part's own colour that still fills the square corner, also when the colour changes", async () => {
    const css = '#card{border:0;isolation:isolate}#card::before{content:"";position:absolute;inset:0;background:inherit;z-index:-1}';
    const { r } = await trial({ then: card(`${css}#card{background:#ffeecc;border-radius:24px}`, BODY, PRESS), now: card(`${css}#card{border-radius:0}`, BODY, PRESS), fields: ["background", "corners"] });
    assert.notEqual(r.verdict, "pass");
    assert.match(why(r, "border-top-left-radius"), /still drawn up to its old corner/);
  });
  test("a white card with a thin border on a white page passes both ways", async () => {
    const css = (r: number) => `#card{background:#fff;border:1px solid #d0d7de;border-radius:${r}px}`;
    const both = await Promise.all([corners(css(12), css(6)), corners(css(6), css(12))]);
    for (const { r } of both) assert.equal(r.verdict, "pass", why(r, "border"));
  });
  test("two close text colours", async () => {
    const { r } = await trial({ then: card("#card{color:#1f2937}", BODY, PRESS), now: card("#card{color:#111827}", BODY, PRESS), fields: ["text"], file: { mayInherit: ["#card *"] } });
    assert.equal(r.verdict, "pass", why(r, "color"));
  });
  test("an icon and a line in the text colour follow it, an icon of another colour does not", async () => {
    const icon = (stroke: string) => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2"><path d="M5 12h14"/></svg><a href="#" style="color:inherit">more</a>`;
    const { r } = await trial({ then: card("#card{color:#7a1020}", BODY + icon("currentColor"), PRESS), now: card("", BODY + icon("currentColor"), PRESS), fields: ["text"], file: { mayInherit: ["#card *"] } });
    assert.equal(r.verdict, "pass", why(r, "component"));
  });
  test("text on a gradient of its own that looks exactly as before", async () => {
    const css = "#go{background:linear-gradient(#4f46e5,#4338ca);color:#fff}";
    const { r } = await trial({ then: card(`#card{background:#eef2ff}${css}`, BODY, PRESS), now: card(css, BODY, PRESS) });
    assert.equal(r.verdict, "pass", why(r, "readable"));
  });
  test("an empty box that clears a float is not content", async () => {
    const css = '.w::before{content:"";display:table}.t{background:#fff;color:#111;padding:20px}';
    const body = `<div class="w"><div class="t">Tile ${SAFE}</div></div>`;
    const { r } = await trial({ then: card(`#card{background:#ffffff}${css}`, body, PRESS), now: card(`#card{background:#203040}${css}`, body, PRESS) });
    assert.equal(r.verdict, "pass", why(r, "readable"));
  });
  test("small text that falls under 4.5 is told, also when the preview passes", async () => {
    const page = (css: string) => card(`${css}#card{color:#000}#go{background:#fff}`, BODY, PRESS);
    const { r } = await trial({ then: page("#card{background:#5d5d5d}"), now: page("") });
    assert.equal(r.verdict, "pass", why(r, "readable"));
    assert.match(r.notes[0], /gets harder to read: contrast 17\.\d+ to 3\.\d+\. Small text should have 4\.5/);
    const one = (ratio: number, large?: true) => [{ p: "b/0", label: "p", what: "text" as const, ratio, ...(large ? { large } : {}) }];
    assert.equal(harderToSee(one(8), one(4)).softer.length, 1);
    assert.equal(harderToSee(one(8, true), one(4, true)).softer.length, 0);
    assert.equal(harderToSee(one(4), one(3.5)).softer.length, 0);
  });
});

describe("a page that is a little different on every load", { concurrency: 3 }, () => {
  test("ids made up anew are compared by the place they name", async () => {
    const js = `${PRESS};const i='f'+Math.random().toString(36).slice(2);document.getElementById('n').id=i;document.getElementById('l').setAttribute('for',i);document.getElementById('w').id='mui-'+Math.floor(Math.random()*1e5)`;
    const body = `<div id="w">${BODY}<label id="l">Name <input id="n"></label><input type="hidden" name="csrf"></div>`;
    const token = `${js};document.querySelector('[name=csrf]').value=Math.random()`;
    const { l, r } = await trial({ then: card(THEN, body, token), now: card("", body, token) });
    assert.equal(r.verdict, "pass", why(r, "page"));
    await l.write("index.html", card(THEN, body, token));
    assert.equal((await l.run({ op: "verify", plan: r.details.plan })).details.status, "verified-after-edit");
  });
  test("an id that was steady is still compared exactly", async () => {
    const body = `${BODY}<p id="item-1">One</p>`;
    const { l, r } = await trial({ then: card(THEN, body, PRESS), now: card("", body, PRESS) });
    await l.write("index.html", card(THEN, body.replace("item-1", "item-2"), PRESS));
    const v = await l.run({ op: "verify", plan: r.details.plan });
    assert.equal(v.verdict, "fail");
    assert.match(why(v, "component"), /content or an attribute/);
  });
  test("a page that keeps asking its server", async (t) => {
    let css = THEN;
    const server = createServer((q, a) => void (q.url === "/" ? a.setHeader("content-type", "text/html").end(card(css, BODY, `${PRESS};setInterval(()=>fetch('/d'),300)`)) : a.end("x"))).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    t.after(() => server.close());
    const l = await lab();
    await l.write("component.json", cardFile({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }));
    const id = (await l.run({ op: "record" })).details.id;
    css = "";
    const r = await l.run({ op: "preview", from: id, fields: ["background"] });
    assert.equal(r.verdict, "pass", why(r, "page"));
  });
});

/** Pixels in the one colour the private text of these pages has. */
async function secretPixels(file: string | Buffer): Promise<number> {
  const i = await loadImage(file);
  let n = 0;
  for (let k = 0; k < i.data.length; k += 4) if (i.data[k] > 200 && i.data[k + 1] < 60 && i.data[k + 2] > 200) n++;
  return n;
}
async function written(l: Lab): Promise<{ pixels: number; text: string }> {
  let [pixels, text] = [0, ""];
  for (const f of await readdir(l.ctx.outDir, { recursive: true }).catch(() => [] as string[])) {
    const path = join(l.ctx.outDir, f);
    if (f.endsWith(".png")) pixels = Math.max(pixels, await secretPixels(path));
    if (!/\.(html|json)$/.test(f)) continue;
    const s = await readFile(path, "utf8");
    text += s;
    for (const m of s.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g)) pixels = Math.max(pixels, await secretPixels(Buffer.from(m[1], "base64")));
  }
  return { pixels, text };
}

describe("private parts are not written", { concurrency: 3 }, () => {
  const MAIL = '<p id="mail" style="color:#f0f">someone@example.com</p>';
  const cases: Record<string, [string, string?, string?]> = {
    "text that runs out of its box": ['<p id="mail" style="width:60px;white-space:nowrap;color:#f0f">someone@example.com</p>'],
    "generated text placed elsewhere": ['<p id="mail" data-m="someone@example.com" style="width:20px;height:20px"></p>', "#mail::after{content:attr(data-m);color:#f0f;position:absolute;left:60px;top:140px}"],
    "generated text moved from its place": ['<p id="mail" data-m="someone@example.com" style="width:20px;height:20px"></p>', "#mail::after{content:attr(data-m);color:#f0f;position:relative;left:60px;top:80px}"],
    "a list marker outside its item": ['<ul style="padding-left:160px"><li id="mail">x</li></ul>', '#mail::marker{content:"someone@example.com ";color:#f0f}'],
    "a shadow of the text": ['<span id="mail" style="color:transparent;text-shadow:0 60px 0 #f0f">someone@example.com</span>'],
    "an open shadow tree": ['<x-a id="mail"></x-a>', "", `;document.getElementById('mail').attachShadow({mode:'open'}).innerHTML='<p style="color:#f0f;position:absolute;left:60px;top:140px">someone@example.com</p>'`],
  };
  for (const [name, [body, css, js]] of Object.entries(cases)) {
    test(name, async () => {
      const l = await lab();
      await l.write("component.json", cardFile({ redact: ["#mail"] }));
      await l.write("index.html", card(css ?? "", BODY + body, PRESS + (js ?? "")));
      const r = await l.run({ op: "record" });
      const dir = join(r.details.keptIn as string, "images");
      for (const f of await readdir(dir)) assert.equal(await secretPixels(join(dir, f)), 0);
      assert.equal((await written(l)).pixels, 0);
    });
  }
  test("a card number, a code, and a password that the page shows", async () => {
    const pink = "color:#f0f;font:bold 20px sans-serif";
    const body = `${BODY}<input autocomplete="billing cc-number" value="4111111111111111" style="${pink}" aria-label="a"><input autocomplete="section-a one-time-code" value="918273" style="${pink}" aria-label="b"><input id="pw" type="password" value="hunter2secret" style="${pink}" aria-label="c"><button id="eye" type="button">Show</button>`;
    const js = `${PRESS};document.getElementById('eye').onclick=()=>{document.getElementById('pw').type='text'}`;
    const checks = [{ id: "eye", steps: [{ op: "click", target: "#eye" }, { op: "expect", target: "#pw", is: "value", value: "x" }] }];
    const { l, r } = await trial({ then: card(THEN, body, js), now: card("", body, js), file: { checks } });
    const out = await written(l);
    assert.equal(out.pixels, 0);
    assert.doesNotMatch(JSON.stringify(r) + out.text, /hunter2|918273|41111111/);
  });
  test("a failed expectation does not tell the private text", async () => {
    const body = `${BODY}<div id="box">${MAIL}</div><input id="pw" type="password" value="hunter2" aria-label="p">`;
    const checks = [["a", "#mail", "text"], ["b", "#pw", "value"], ["c", "#box", "text"]].map(([id, target, is]) => ({ id, steps: [{ op: "click", target: "#go" }, { op: "expect", target, is, value: "x" }] }));
    const { l, r } = await trial({ then: card(THEN, body, PRESS), now: card("", body, PRESS), file: { redact: ["#mail"], checks } });
    const all = JSON.stringify(r) + (await written(l)).text;
    assert.doesNotMatch(all, /someone@example|hunter2/);
    assert.match(all, /private, so not shown/);
  });
  test("a redact selector that stopped matching, in a preview, a verification and the history", async () => {
    const other = BODY + MAIL.replace('id="mail"', 'id="email"');
    const file = { redact: ["#mail"] };
    const a = await trial({ then: card(THEN, BODY + MAIL, PRESS), now: card("", other, PRESS), file });
    assert.equal(a.r.verdict, "unknown");
    assert.match(a.r.headline, /#mail, which should be painted over, matches nothing/);
    await a.l.run({ op: "history" });
    assert.equal((await written(a.l)).pixels, 0);
    const b = await trial({ then: card(THEN, BODY + MAIL, PRESS), now: card("", BODY + MAIL, PRESS), file });
    await b.l.write("index.html", card(THEN, other, PRESS));
    assert.equal((await b.l.run({ op: "verify", plan: b.r.details.plan })).verdict, "unknown");
    assert.equal((await written(b.l)).pixels, 0);
  });
  test("a frame that came into the part since", async () => {
    const { l, r } = await trial({ then: card(THEN, BODY, PRESS), now: card("", `${BODY}<iframe title="f" width="250" height="60" srcdoc="<p style='color:#f0f'>someone@example.com</p>"></iframe>`, PRESS) });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, /embedded frame/);
    assert.equal((await written(l)).pixels, 0);
  });
  test("keys do not reach another field when the page moves the focus", async () => {
    const other = '<input id="out" type="password" style="position:absolute;top:300px"><script>';
    const js = `${PRESS};const q=document.getElementById('q'),o=document.getElementById('out');q.oninput=()=>o.focus();window.addEventListener('keyup',()=>document.getElementById('said').textContent='got '+o.value)`;
    const page = (css: string) => card(css, `${BODY}<input id="q" aria-label="q">`, js).replace("<script>", other);
    const { r } = await trial({ then: page(THEN), now: page(""), file: { checks: [{ id: "s", steps: [{ op: "type", target: "#q", text: "abc" }, { op: "expect", target: "#said", is: "text", value: "got bc" }] }] } });
    assert.equal(r.verdict, "unknown");
    assert.match(why(r, "works-s"), /moved the focus to another field/);
  });
});

describe("the store and the timeline", { concurrency: 3 }, () => {
  test("a lock that is deleted after the preview is missed", async () => {
    const l = await lab();
    await l.write("component.json", cardFile());
    await l.write("index.html", card(THEN, BODY, PRESS));
    const from = (await l.run({ op: "record" })).details.id;
    await l.write("index.html", card("", BODY, PRESS));
    // A synthetic lock of this disposable page, approved by the test itself.
    await visualLock(l.ctx, { version: 1, name: "go", url: "index.html", viewport: { width: 600, height: 400 }, colorScheme: "light", steps: [], masks: [], editable: [], items: [{ id: "go", selector: "#go", kind: "geometry", tolerance: 1, pixelTolerance: 0.02 }] } as Parameters<typeof visualLock>[1]);
    await approve(l.ctx.baseDir, l.ctx.outDir, "go");
    const p = await l.run({ op: "preview", from, fields: ["background"] });
    assert.equal(p.verdict, "pass", p.headline);
    await rm(join(l.app, "design-baselines"), { recursive: true });
    await l.write("index.html", card(THEN, BODY, PRESS));
    const v = await l.run({ op: "verify", plan: p.details.plan });
    assert.equal(v.details.status, "incomplete");
    assert.match(why(v, "lock-go"), /not there any more/);
  });
  test("removing a look keeps every picture while a record cannot be read", async () => {
    const l = await lab();
    await l.write("component.json", cardFile());
    const ids: string[] = [];
    for (const css of ["", THEN]) {
      await l.write("index.html", card(css, BODY, PRESS));
      ids.push((await l.run({ op: "record" })).details.id as string);
    }
    const store = await openStore(l.app, "card");
    const { rename, mkdir } = await import("node:fs/promises");
    // A folder in its place cannot be read as a file, just like one another program holds open.
    const file = join(store.dir, "records", `${ids[0]}.json`);
    await rename(file, `${file}.away`);
    await mkdir(file);
    await forget(store, { id: ids[1] });
    await rm(file, { recursive: true });
    await rename(`${file}.away`, file);
    assert.equal((await readLook(store, ids[0])).record.id, ids[0]);
  });
  test("a plan whose picture is gone says so, and removing all leaves no picture", async () => {
    const { l, r } = await trial({ then: card(THEN, BODY, PRESS), now: card("", BODY, PRESS) });
    const store = await openStore(l.app, "card");
    const images = join(store.dir, "images");
    const plan = JSON.parse(await readFile(join(store.dir, "plans", `${r.details.plan}.json`), "utf8")) as { images: Record<string, string> };
    await rm(join(images, `${plan.images["today|600"]}.png`));
    await assert.rejects(l.run({ op: "plan", plan: r.details.plan }), /its picture is missing\. Run the preview again/);
    // What a program that was stopped half way leaves behind.
    await writeFile(join(images, ".x.png.999999.0123abcd.tmp"), "x");
    await forget(store, "all");
    assert.deepEqual(await readdir(images), []);
  });
  test("a form that sends its data elsewhere is another form", async () => {
    const form = (more: string) => `${BODY}<form id="f"${more}><input aria-label="n" name="n"></form>`;
    const { l, r } = await trial({ then: card(THEN, form(' action="/a"'), PRESS), now: card("", form(' action="/a"'), PRESS) });
    await l.write("index.html", card(THEN, form(' action="/b"'), PRESS));
    const v = await l.run({ op: "verify", plan: r.details.plan });
    assert.match(why(v, "component"), /form#f/);
  });
  test("an old look that is previewed is on the page, and after the edit today's values are the edited ones", async () => {
    const { l, id, r } = await trial({ then: card(THEN, BODY, PRESS), now: card("", BODY, PRESS) });
    const store = await openStore(l.app, "card");
    const { record, png } = await readLook(store, id);
    const { schemaVersion: _s, id: _i, seq: _q, component: _c, picture, digest: _d, ...rest } = record;
    for (let i = 0; i < 26; i++) await addLook(store, l.app, { ...rest, label: `n${i}`, width: picture.width, height: picture.height } as Parameters<typeof addLook>[2], png);
    await l.write("index.html", card(THEN, BODY, PRESS));
    const v = await l.run({ op: "verify", plan: r.details.plan });
    assert.equal(v.details.status, "verified-after-edit", why(v, "page"));
    const html = await readFile(join(l.ctx.outDir, "rewind.html"), "utf8");
    const data = JSON.parse(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]) as { looks: { id: string }[]; today: { fields: Record<string, { value: string }> } };
    assert.equal(data.looks[0].id, id);
    assert.equal(data.looks.length, 25);
    assert.equal(data.today.fields["background-color"].value, "#ffeecc");
  });
});
