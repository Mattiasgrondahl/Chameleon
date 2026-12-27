// Defects a fifth independent review proved in Visual Rewind: private words the page repeats elsewhere,
// ordinary fields taken for private ones, parts that vanish from a chart, and pages that are still
// moving when they are looked at.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { openStore } from "../src/rewind/store.js";
import { card, PRESS, trial, why, type Lab } from "./rewind-helpers.js";

after(closeSharedBrowser);

const SAFE = '<button id="go" type="button" style="background:#fff">Go</button><span id="said" style="color:#fff;background:#000">wait</span>';
type More = { css?: string; js?: string; file?: Record<string, unknown> };
const on = (from: string, now: string, body: string, { css = "", js = "", file }: More = {}) => {
  const page = (c: string) => card(`${css}#card{background:${c}}`, SAFE + body, `${PRESS};${js}`);
  return trial({ then: page(from), now: page(now), ...(file ? { file } : {}) });
};
/** Every word written to disk, without the pictures. */
async function written(l: Lab): Promise<string> {
  const store = await openStore(l.app, "card");
  let text = "";
  for (const dir of [l.ctx.outDir, store.dir]) {
    for (const f of await readdir(dir, { recursive: true })) if (/\.(html|json)$/.test(f)) text += (await readFile(join(dir, f), "utf8")).replace(/base64,[A-Za-z0-9+/=]+/g, "");
  }
  return text;
}

describe("private words are not written", { concurrency: 3 }, () => {
  const card16 = '<input name="cc" autocomplete="cc-number" value="4111 1111 1111 1111" aria-label="n">';
  const cases: Record<string, { body: string; js?: string; says: string; secret: RegExp }> = {
    "a code that a message repeats once its field is empty": { body: '<input id="otp" autocomplete="one-time-code" value="482917" aria-label="Code"><p id="m">-</p>', js: "document.getElementById('go').addEventListener('click',()=>{document.getElementById('otp').value='';document.getElementById('m').textContent='Code 482917 is not valid.'})", says: "Welcome", secret: /482917/ },
    "a card number in a sentence": { body: `${card16}<p id="m">Paid with Visa 4111 1111 1111 1111 today</p>`, says: "Paid", secret: /1111 1111/ },
    "a card number drawn in groups": { body: `${card16}<p id="m">${["4111", "1111", "1111", "1111"].map((g) => `<span>${g}</span>`).join(" ")}</p>`, says: "Paid", secret: /4111/ },
    "a password in the value of another field": { body: '<input type="password" value="Rex2019x" aria-label="p"><p id="m">postgres://app:Rex2019x@db</p>', says: "Ready", secret: /Rex2019x/ },
  };
  for (const [name, c] of Object.entries(cases)) {
    test(name, async () => {
      const file = { checks: [{ id: "press", steps: [{ op: "click", target: "#go" }, { op: "expect", target: "#m", is: "text", value: c.says }] }] };
      const { l, r } = await on("#ffeecc", "#ffffff", c.body, { js: c.js, file });
      assert.notEqual(r.verdict, "pass");
      assert.doesNotMatch(JSON.stringify(r).replace(/base64,[A-Za-z0-9+/=]+/g, "") + (await written(l)), c.secret);
    });
  }
});

describe("private fields", { concurrency: 3 }, () => {
  const ordinary: Record<string, string> = {
    "the e-mail field of a forgotten password": '<input id="forgot-password-email" type="email" value="" aria-label="E-mail">',
    "the least length of a password": '<input id="min" name="minPasswordLength" type="number" value="" aria-label="Minimum password length">',
    "the number of a phone": '<input id="imei" name="imei" value="" aria-label="IMEI">',
  };
  const typed: Record<string, string> = { imei: "352099001761481", min: "12" };
  for (const [name, body] of Object.entries(ordinary)) {
    test(`${name} can be typed into`, async () => {
      const id = /id="([^"]+)"/.exec(body)![1];
      const file = { checks: [{ id: "press", steps: [{ op: "type", target: `#${id}`, text: typed[id] ?? "me@site.test" }, { op: "click", target: "#go" }, { op: "expect", target: "#said", is: "text", value: "done" }] }] };
      const { r } = await on("#ffeecc", "#ffffff", body, { file });
      assert.equal(r.verdict, "pass", r.headline + why(r, "works-press"));
    });
  }

  test("a text that repeats an account code is still compared, and what is not compared is told", async () => {
    const page = (c: string, total: string, extra = "") => card(`#card{background:${c}}`, `${SAFE}<input inputmode="numeric" maxlength="4" value="4000" aria-label="Account code"><p id="t">4000 Sales, total ${total}</p>${extra}`, PRESS);
    const { l, r } = await trial({ then: page("#ffeecc", "1200.00"), now: page("#ffffff", "1200.00") });
    assert.equal(r.verdict, "pass", r.headline);
    await l.write("index.html", page("#ffeecc", "9900.00"));
    assert.equal((await l.run({ op: "verify", plan: r.details.plan })).details.status, "failed");
    const pw = await on("#ffeecc", "#ffffff", '<input type="password" value="Rex2019x" aria-label="p">');
    assert.match(JSON.stringify(pw.r.notes), /Painted over as private, so what it shows was not compared/);
  });

  test("the words of a private field have to stay readable", async () => {
    const { r } = await on("#ffeecc", "#203040", '<input type="password" value="Rex2019x" aria-label="p" style="background:none;border:1px solid #888;color:#ffeecc">');
    assert.equal(r.verdict, "fail", r.headline);
    assert.match(why(r, "readable"), /input/);
  });
});

describe("a part of a drawing that takes the colour of the card", { concurrency: 3 }, () => {
  const pie = (a: string, inside = "") => `<div class="ic" style="width:100px;height:100px;border-radius:50%;background:conic-gradient(${a});display:grid;place-items:center">${inside}</div>`;
  const lost: Record<string, [string, string]> = {
    "a slice of a pie": [pie("#1e3a8a 0 45%,#f59e0b 0 75%,#b91c1c 0"), "#f59e0b"],
    "a slice of a ring with a sum in it": [pie("#1e3a8a 0 45%,#16a34a 0 75%,#b91c1c 0", '<b style="width:60px;height:60px;border-radius:50%;background:#fff;color:#111;display:grid;place-items:center">$940</b>'), "#16a34a"],
    "a switch as large as on a phone": ['<span class="ic" style="display:block;position:relative;margin-top:12px;width:51px;height:31px;border-radius:16px;background:#16a34a"><i style="position:absolute;right:2px;top:2px;width:27px;height:27px;border-radius:50%;background:#fff"></i></span>', "#16a34a"],
  };
  for (const [name, [body, from]] of Object.entries(lost)) {
    test(name, async () => {
      const { r } = await on(from, "#ffffff", body, { css: "p{background:#fff}" });
      assert.equal(r.verdict, "fail", r.headline);
      assert.match(why(r, "readable"), /ic\b|\bb\b|\bi\b/);
    });
  }
  test("a pale button with words on it is a note, not a failure", async () => {
    const { r } = await on("#f3f4f6", "#ffffff", '<button type="button" style="border:0;border-radius:8px;padding:8px 16px;margin-top:12px;background:#f3f4f6;color:#1f2937">Cancel</button>');
    assert.equal(r.verdict, "pass", why(r, "readable"));
    assert.match(JSON.stringify(r.notes), /hardly stood out/);
  });
  test("a pale chart on a canvas is told", async () => {
    const { r } = await on("#bfdbfe", "#ffffff", '<canvas class="ic" width="240" height="80" style="display:block"></canvas>', { js: "{const x=document.querySelector('.ic').getContext('2d');x.fillStyle='#bfdbfe';[60,30,75].forEach((h,i)=>x.fillRect(i*80,80-h,50,h))}" });
    assert.match(JSON.stringify(r.notes) + why(r, "readable"), /canvas/);
  });
});

test("a drawing that moves when it comes into view is waited for", async () => {
  const js = "new IntersectionObserver((l,o)=>{if(l.some(e=>e.isIntersecting)){o.disconnect();const x=document.getElementById('cv').getContext('2d');let t=0;const f=()=>{t+=1;x.clearRect(0,0,200,80);x.fillStyle='#1d4ed8';x.fillRect(10,80-t,40,t);x.fillRect(80,80-t*1.3,40,t*1.3);if(t<50)requestAnimationFrame(f)};f()}}).observe(document.getElementById('cv'))";
  const { r } = await on("#ffeecc", "#ffffff", '<div style="height:600px"></div><canvas id="cv" width="200" height="80"></canvas>', { css: "#card{height:auto!important}", js });
  assert.equal(r.verdict, "pass", r.headline + r.problems.map((p) => p.detail).join(" "));
});
