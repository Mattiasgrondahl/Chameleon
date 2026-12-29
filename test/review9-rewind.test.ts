// Defects a third independent review proved in Visual Rewind, each as a test: things that were lost
// without a word, ordinary cards that were refused, private content that was written, and a page that
// is wrong only sometimes.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { loadImage } from "../src/compare.js";
import { openStore } from "../src/rewind/store.js";
import { harderToSee } from "../src/rewind/survey.js";
import { BODY, card, cardFile, lab, PRESS, trial, why, type Lab } from "./rewind-helpers.js";

after(closeSharedBrowser);

const THEN = "#card{background:#ffeecc}";
/** Controls that stay readable on any card, so only the thing under test can fail. */
const SAFE = '<button id="go" type="button" style="background:#fff">Go</button><span id="said" style="color:#fff;background:#000">wait</span>';
const on = (from: string, now: string, body: string, css = "") => trial({ then: card(`${css}#card{background:${from}}`, SAFE + body, PRESS), now: card(`${css}#card{background:${now}}`, SAFE + body, PRESS) });
const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

describe("something is lost that its surroundings used to hide", { concurrency: 3 }, () => {
  const DARK = "#203040", LIGHT = "#ffffff";
  const lost: Record<string, [body: string, css?: string, from?: string]> = {
    "text in a closed panel with the next heading over it": ['<div style="height:0;overflow:hidden"><p id="ic" style="margin:0;color:#334155">We ship in two days</p></div><div style="background:#e5e7eb;color:#000;padding:8px">Returns</div>'],
    "text in a panel folded to nothing": ['<div style="display:grid;grid-template-rows:0fr"><div id="ic" style="overflow:hidden;color:#334155">We ship in two days</div></div>'],
    "the last row of a list with a bar under it": ['<div style="height:60px;overflow-y:auto"><p style="background:#fff;margin:0;height:90px">Started</p><p id="ic" style="margin:0;color:#334155">Done</p></div><div style="background:#fff;height:50px">Total</div>'],
    "a ring around a number": ['<svg id="ic" width="90" height="90"><circle cx="45" cy="45" r="38" fill="none" stroke="#203040" stroke-width="8"/><rect x="28" y="33" width="34" height="24" fill="#fff"/><text x="31" y="51" font-size="16" fill="#000">72%</text></svg>'],
    "a line that crosses the lines of a chart": [`<svg id="ic" width="200" height="80">${[10, 30, 50, 70].map((y) => `<path d="M0 ${y}H200" stroke="#94a3b8" stroke-width="2"/>`).join("")}<path d="M4 74L60 40L120 56L196 6" fill="none" stroke="#203040" stroke-width="3"/></svg>`],
    "the filled part of a thin bar on its track": ['<div style="width:200px;height:6px;background:#94a3b8;margin-top:20px"><i id="ic" style="display:block;width:60%;height:6px;background:#203040"></i></div>'],
    "a wide logo": [`<img id="ic" alt="Acme" width="200" height="50" src="${svgUrl('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50"><path fill="#0f172a" d="M10 8h12v34H10zM34 8h12v34H34zM58 8h12v34H58zM90 8h40v12H90zM90 30h40v12H90z"/></svg>')}">`],
    "a star after the words of a label": ['<label id="ic" style="color:#888">Name</label>', '#ic::after{content:" *";color:#203040}'],
    "a mark in the far corner of a table": ['<div style="height:100px;width:200px;overflow:auto"><div style="position:relative;width:500px;height:200px"><i id="ic" style="position:absolute;right:0;bottom:0;width:60px;height:30px;background:#203040"></i></div></div>'],
    "a light grey icon": ['<svg id="ic" width="40" height="40"><path d="M5 5h30v30h-30z" fill="#d1d5db"/></svg>', "", "#d1d5db"],
    "a pale field": ['<input id="ic" aria-label="Name" style="border:0;background:#f3f4f6;padding:10px;width:200px">', "", "#f3f4f6"],
  };
  for (const [name, [body, css, from]] of Object.entries(lost)) {
    test(name, async () => {
      const { r } = await on(from ?? DARK, LIGHT, body, css);
      assert.equal(r.verdict, "fail", r.headline);
      assert.match(why(r, "readable"), /ic\b/);
    });
  }
  test("a pale row that no longer stands out is told, and stops nothing", async () => {
    const { r } = await on("#dbeafe", "#ffffff", '<div style="background:#dbeafe;padding:10px" id="ic">Drafts</div><p>Sent</p>');
    assert.equal(r.verdict, "pass", why(r, "readable"));
    assert.match(JSON.stringify(r.notes), /div#ic hardly stood out and no longer does at all/);
  });
});

describe("ordinary cards on which nothing is lost", { concurrency: 3 }, () => {
  const face = svgUrl('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#0ea5e9"/><circle cx="20" cy="15" r="8" fill="#fde68a"/></svg>');
  const kept: Record<string, [from: string, now: string, body: string, css?: string]> = {
    "a white tile known by its shadow": ["#ffffff", "#1e293b", '<div style="background:#fff;color:#111;padding:16px;margin-top:12px;box-shadow:0 4px 8px rgba(0,0,0,.3)">Total 42</div>'],
    "round pictures that overlap, with a white rim": ["#ffffff", "#1e293b", `<div style="margin-top:12px">${`<img alt="" src="${face}" style="width:40px;height:40px;border-radius:50%;border:2px solid #fff;margin-right:-10px">`.repeat(3)}</div>`],
    "a grey caption that was weak before": ["#f8fafc", "#ffffff", '<p style="color:#9ca3af">Updated today</p>'],
    "large words from light on dark to dark on light": ["#ffffff", "#0f172a", '<p style="font-size:28px;margin:4px 0;background:#fff;color:#111">$12</p>'],
    "words on a gradient further down": ["#ffffff", "#1e293b", '<div style="height:420px"></div><button type="button" style="border:0;padding:10px;color:#fff;background:linear-gradient(#4f46e5,#4338ca)">Buy</button>', "#card{height:auto}"],
  };
  for (const [name, [from, now, body, css]] of Object.entries(kept)) {
    test(name, async () => {
      const { l, r } = await on(from, now, body, css);
      assert.equal(r.verdict, "pass", why(r, "readable"));
      await l.write("index.html", card(`${css ?? ""}#card{background:${from}}`, SAFE + body, PRESS));
      const v = await l.run({ op: "verify", plan: r.details.plan });
      assert.equal(v.details.status, "verified-after-edit", v.problems.map((p) => p.detail).join(" "));
    });
  }
  test("text that is weak today is told when it gets a little weaker, and fails when it gets much weaker", () => {
    const one = (ratio: number) => [{ p: "b/0", label: "p", what: "text" as const, ratio }];
    assert.match(harderToSee(one(2.54), one(2.43)).softer.join(), /already hard to read today/);
    assert.equal(harderToSee(one(2.54), one(2.43)).worse.length, 0);
    assert.equal(harderToSee(one(2.54), one(1.9)).worse.length, 1);
  });
});

/** The most pixels in the one colour the private text has, over every picture that was written, and all text. */
async function written(l: Lab): Promise<{ pixels: number; text: string }> {
  let [pixels, text] = [0, ""];
  const count = async (file: string | Buffer) => {
    const i = await loadImage(file);
    let n = 0;
    for (let k = 0; k < i.data.length; k += 4) if (i.data[k] > 200 && i.data[k + 1] < 60 && i.data[k + 2] > 200) n++;
    pixels = Math.max(pixels, n);
  };
  const store = await openStore(l.app, "card");
  for (const dir of [l.ctx.outDir, store.dir]) {
    for (const f of await readdir(dir, { recursive: true })) {
      if (f.endsWith(".png")) await count(join(dir, f));
      if (!/\.(html|json)$/.test(f)) continue;
      const s = await readFile(join(dir, f), "utf8");
      text += s;
      for (const m of s.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g)) await count(Buffer.from(m[1], "base64"));
    }
  }
  return { pixels, text };
}

describe("private parts that change their shape are not written", { concurrency: 3 }, () => {
  const PINK = "color:#f0f;font:bold 20px sans-serif;";
  const MAIL = "someone@example.com";
  const field = (type: string) => `<input id="pw" name="password" type="${type}" value="hunter2secret" style="${PINK}" aria-label="p">`;
  const eye = '<button id="eye" type="button">Show</button>';
  const cases: Record<string, { body: string; js?: string; css?: string; redact?: string[]; click?: [target: string, shows: string] }> = {
    "a password in a field that is written anew": { body: `<div id="f">${field("password")}</div>${eye}`, js: `document.getElementById('eye').onclick=()=>{document.getElementById('f').innerHTML='${field("text")}'}`, click: ["#eye", "#pw[type=text]"] },
    "a password that is shown as plain text": { body: `<div id="f">${field("password")}</div>${eye}`, js: `document.getElementById('eye').onclick=()=>{document.getElementById('f').innerHTML='<b style="${PINK}">hunter2secret</b>'}`, click: ["#eye", "#f b"] },
    "a password in a shadow tree that came later": { body: `<div id="f"></div>${eye}`, js: `document.getElementById('eye').onclick=()=>{const h=document.createElement('x-a');document.getElementById('f').append(h);const r=h.attachShadow({mode:'open'});r.innerHTML='${field("password")}';setTimeout(()=>{r.querySelector('input').type='text'},30)}`, click: ["#eye", "#pw[type=text]"] },
    "a code in a row of boxes": { body: `<div>${[1, 2, 3, 4, 5, 6].map((d, i) => `<input ${i ? "" : 'autocomplete="one-time-code"'} maxlength="1" value="${d}" style="${PINK}width:26px" aria-label="Digit ${d}">`).join("")}</div>` },
    "a card number in a field that only its name gives away": { body: `<input name="cardNumber" value="4111 1111 1111 1111" style="${PINK}" aria-label="n">` },
    "a card number in a field with no name": { body: `<input value="4111-1111-1111-1111" style="${PINK}" aria-label="n">` },
    "a card field in an embedded page beside the part": { body: `</div><iframe title="Pay" style="position:absolute;left:350px;top:20px" width="240" height="60" srcdoc="<input autocomplete='cc-number' value='4111111111111111' style='${PINK}'>"></iframe><div>` },
    "generated text in a part without a box": { body: `<div id="mail" style="display:contents"><i data-m="${MAIL}" style="display:block;width:10px;height:10px"></i></div>`, css: `#mail i::after{content:attr(data-m);${PINK}position:absolute;left:60px;top:140px}`, redact: ["#mail"] },
    "generated text of a menu in the top layer": { body: `<div id="mail"><button id="eye" type="button" popovertarget="pp">Me</button><div id="pp" popover data-m="${MAIL}" style="margin:0;left:60px;top:200px;width:40px;height:20px;overflow:visible"></div></div>`, css: `#pp::after{content:attr(data-m);${PINK}position:absolute;left:60px;top:40px}`, redact: ["#mail"], click: ["#eye", "#pp"] },
    "generated text on a page that keeps setting its style sheets": { body: `<p id="mail" data-m="${MAIL}" style="width:20px;height:20px;margin:0"></p>`, css: `#mail::after{content:attr(data-m);${PINK}position:absolute;left:60px;top:140px}`, js: "const sh=new CSSStyleSheet();setInterval(()=>{document.adoptedStyleSheets=[sh]},15)", redact: ["#mail"] },
  };
  for (const [name, c] of Object.entries(cases)) {
    test(name, async () => {
      const page = (css: string) => card(css + (c.css ?? ""), BODY + c.body, PRESS + (c.js ? `;${c.js}` : ""));
      const steps = [{ op: "click", target: "#go" }, { op: "expect", target: "#said", is: "text", value: "done" }, ...(c.click ? [{ op: "click", target: c.click[0] }, { op: "expect", target: c.click[1], is: "visible" }] : [])];
      const { l, r } = await trial({ then: page(THEN), now: page(""), file: { checks: [{ id: "press", steps }], ...(c.redact ? { redact: c.redact } : {}) } });
      const out = await written(l);
      assert.equal(out.pixels, 0);
      // Checksums are left out: "4111" is in one of them now and then. They hold letters too, a card number does not.
      const said = (JSON.stringify(r) + out.text).replace(/base64,[A-Za-z0-9+/=]+/g, "").replace(/\b(?=[0-9]*[a-f])[0-9a-f]{8,64}\b/g, "");
      assert.equal(/.{0,40}(hunter2|someone@|4111).{0,40}/.exec(said)?.[0], undefined);
      assert.doesNotMatch(why(r, "works-press"), /does not work/);
    });
  }
  test("a private number cannot be worked out from a plan", async () => {
    const body = (code: string, sum: string) => `${BODY}<input id="otp" autocomplete="one-time-code" value="${code}" aria-label="Code"><p id="sum" title="${sum}">${sum}</p>`;
    const rows = async (code: string, sum: string) => {
      const { l, r } = await trial({ then: card(THEN, body(code, sum), PRESS), now: card("", body(code, sum), PRESS), file: { redact: ["#sum"] } });
      const plan = JSON.parse(await readFile(join((await openStore(l.app, "card")).dir, "plans", `${r.details.plan}.json`), "utf8")) as { kept: { survey: { rows: { label: string; content: string }[] } }[] };
      return plan.kept[0].survey.rows.filter((x) => /#(otp|sum)$/.test(x.label)).map((x) => x.content);
    };
    const [a, b] = await Promise.all([rows("918273", "4821"), rows("111111", "9999")]);
    assert.equal(a.length, 2);
    assert.deepEqual(a, b);
  });
  test("nothing is typed into a field that only its name shows to be private", async () => {
    const body = `${BODY}<input id="q" name="cardNumber" aria-label="n">`;
    const checks = [{ id: "t", steps: [{ op: "type", target: "#q", text: "4111" }, { op: "expect", target: "#q", is: "value", value: "4111" }] }];
    const { r } = await trial({ then: card(THEN, body, PRESS), now: card("", body, PRESS), file: { checks } });
    assert.equal(r.verdict, "unknown");
    assert.match(why(r, "works-t"), /nothing is typed into password, card or code fields/);
  });
  test("a private part with a transition of its own does not notice that it is left out", async () => {
    const js = `${PRESS};customElements.define('x-toast',class extends HTMLElement{connectedCallback(){const r=this.attachShadow({mode:'open'});r.innerHTML='<style>.m{transition:opacity .15s}</style><p class="m">${MAIL}</p>';r.querySelector('.m').addEventListener('transitionend',(e)=>e.target.remove())}})`;
    const { r } = await trial({ then: card(THEN, `${BODY}<x-toast></x-toast>`, js), now: card("", `${BODY}<x-toast></x-toast>`, js), file: { redact: [".m"] } });
    assert.equal(r.verdict, "pass", r.headline);
  });
});

test("a page that is wrong in some openings is not verified by a later one", async (t) => {
  const page = (css: string, n: number) => card(css, `${BODY}<p>Cart <b id="badge">${n}</b></p>`, PRESS);
  let html = (_: number) => page(THEN, 8);
  let n = 0;
  const server = createServer((q, a) => void (q.url === "/" ? a.setHeader("content-type", "text/html").end(html(++n)) : a.writeHead(204).end())).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const l = await lab();
  await l.write("component.json", cardFile({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }));
  const from = (await l.run({ op: "record" })).details.id;
  html = () => page("", 8);
  const r = await l.run({ op: "preview", from, fields: ["background"] });
  assert.equal(r.verdict, "pass", r.headline);
  n = 0;
  html = (k) => page(THEN, k <= 2 ? 3 : 8);
  const v = await l.run({ op: "verify", plan: r.details.plan });
  assert.equal(v.verdict, "fail");
  assert.match(why(v, "component"), /b#badge/);
});

test("an embedded page that only touches the part does not stop it", async () => {
  const body = `${BODY}</div><iframe title="Map" style="position:absolute;left:40px;top:240px;border:0" width="300" height="60" srcdoc="<p>Map</p>"></iframe><div>`;
  const { r } = await trial({ then: card(THEN, body, PRESS), now: card("", body, PRESS) });
  assert.equal(r.verdict, "pass", r.headline);
});
