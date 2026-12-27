// Defects a fourth independent review proved in Visual Rewind, each as a test: a finished page that was
// not looked at below the window, filled shapes that vanished without a word, shapes with a rim that
// were called lost, and what is private.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import { closeSharedBrowser } from "../src/capture.js";
import { FIRM, PRIVATE, WATCH } from "../src/rewind/private.js";
import { card, PRESS, trial, why } from "./rewind-helpers.js";

after(closeSharedBrowser);

/** Controls that stay readable on any card, so only the thing under test can fail. */
const SAFE = '<button id="go" type="button" style="background:#fff">Go</button><span id="said" style="color:#fff;background:#000">wait</span>';
const on = (from: string, now: string, body: string, css = "", script = PRESS, file?: Record<string, unknown>) =>
  trial({ then: card(`${css}#card{background:${from}}`, SAFE + body, script), now: card(`${css}#card{background:${now}}`, SAFE + body, script), ...(file ? { file } : {}) });

describe("a filled shape that takes the colour of the part", { concurrency: 3 }, () => {
  const lost: Record<string, [body: string, from?: string]> = {
    "the columns of a chart that stand on an axis": [`<div style="display:flex;align-items:flex-end;gap:10px;height:90px;width:240px;border-bottom:2px solid #6b7280">${[80, 50, 65].map((h) => `<i class="ic" style="flex:1;height:${h}px;background:#4f46e5"></i>`).join("")}</div>`, "#4f46e5"],
    "the filled part of a framed meter": ['<div style="width:200px;height:12px;border:1px solid #111;margin-top:12px"><i class="ic" style="display:block;width:45%;height:100%;background:#dc2626"></i></div>', "#dc2626"],
    "the filled part of a battery": ['<svg class="ic" width="28" height="14" style="display:block;margin-top:12px"><rect x="1" y="1" width="22" height="12" rx="2" fill="none" stroke="#111" stroke-width="2"/><rect x="3" y="3" width="12" height="8" fill="#16a34a"/><rect x="24" y="4" width="3" height="6" fill="#111"/></svg>', "#16a34a"],
    "the dot in a ring": ['<i style="display:block;width:18px;height:18px;border:2px solid #111;border-radius:50%;padding:3px;margin-top:12px"><i class="ic" style="display:block;width:8px;height:8px;border-radius:50%;background:#2563eb"></i></i>', "#2563eb"],
  };
  for (const [name, [body, from]] of Object.entries(lost)) {
    test(name, async () => {
      const { r } = await on(from ?? "#203040", "#ffffff", body);
      assert.equal(r.verdict, "fail", r.headline);
      assert.match(why(r, "readable"), /ic\b|svg/);
    });
  }
  test("a dot that a rounder corner cuts off", async () => {
    const page = (radius: number) => card(`#card{overflow:hidden;border-radius:${radius}px}`, `${SAFE}<i class="ic" style="position:absolute;right:6px;top:6px;width:10px;height:10px;border-radius:50%;background:#dc2626"></i>`, PRESS);
    const { r } = await trial({ then: page(60), now: page(4), fields: ["corners"] });
    assert.equal(r.verdict, "fail", r.headline);
  });
});

describe("a coloured shape with a white rim on a card that turns white", { concurrency: 3 }, () => {
  const kept: Record<string, string> = {
    "a colour swatch": '<i style="display:block;width:28px;height:28px;border-radius:50%;background:#dc2626;border:3px solid #fff;margin-top:12px"></i>',
    "the thumb of a slider": '<div style="position:relative;height:20px;margin-top:12px"><i style="position:absolute;left:0;right:0;top:8px;height:4px;background:#8b5cf6"></i><i style="position:absolute;left:40%;top:0;width:20px;height:20px;border-radius:50%;background:#dc2626;border:3px solid #fff"></i></div>',
    "a dot on a round picture": '<div style="position:relative;width:44px;height:44px;border-radius:50%;background:#2563eb;margin-top:12px"><i style="position:absolute;right:-3px;bottom:-1px;width:14px;height:14px;border-radius:50%;background:#16a34a;border:2px solid #fff"></i></div>',
    "a map pin": '<svg width="40" height="44" viewBox="0 0 28 36" style="margin-top:12px"><path d="M14 2C7 2 2 7 2 14c0 8 12 20 12 20s12-12 12-20C26 7 21 2 14 2z" fill="#dc2626" stroke="#fff" stroke-width="3"/></svg>',
  };
  for (const [name, body] of Object.entries(kept)) {
    test(name, async () => {
      const { r } = await on("#ffffff", "#1f2937", body);
      assert.equal(r.verdict, "pass", why(r, "readable"));
    });
  }
});

describe("what lies outside the window is compared too", { concurrency: 3 }, () => {
  const rows = Array.from({ length: 12 }, (_, i) => `<p style="margin:0;padding:8px;background:#fff">Row ${i + 1}</p>`).join("");
  const end = '<canvas id="cv" width="60" height="20"></canvas><ul style="margin:0"><li>Bread</li></ul><i id="flag" style="display:block;width:16px;height:16px;background:linear-gradient(90deg,#16a34a 50%,#dc2626 50%) 0 0/32px 16px"></i>';
  const draw = `${PRESS};const x=document.getElementById('cv').getContext('2d');x.fillStyle='#16a34a';x.beginPath();x.arc(10,10,8,0,7);x.fill()`;
  const places = { "below the window": ["#card{height:auto}", rows + end], "in a part that scrolls": ["", `<div style="height:90px;overflow-y:auto">${rows}${end}</div>`] };
  const changes: Record<string, (html: string) => string> = {
    "a drawing": (h) => h.replace("x.fill()", "0"),
    "the dots of a list": (h) => h.replace("</style>", "ul{list-style:none}</style>"),
    "the place of a background": (h) => h.replace("</style>", "#flag{background-position:-16px 0!important}</style>"),
  };
  for (const [place, [css, body]] of Object.entries(places)) {
    test(place, async () => {
      const { l, r } = await on("#ddeeff", "#fff7ed", body, css, draw);
      assert.equal(r.verdict, "pass", r.problems.map((p) => p.detail).join(" "));
      const done = card(`${css}#card{background:#ddeeff}`, SAFE + body, draw);
      const verify = async (html: string) => {
        await l.write("index.html", html);
        return (await l.run({ op: "verify", plan: r.details.plan })).details.status;
      };
      assert.equal(await verify(done), "verified-after-edit");
      for (const [what, change] of Object.entries(changes)) {
        assert.notEqual(change(done), done);
        assert.equal(await verify(change(done)), "failed", what);
      }
    });
  }
  test("what a step opens further down is looked at", async () => {
    const body = '<div style="height:90px;overflow-y:auto"><div id="more" hidden><p style="background:#fff;height:200px;margin:0">Shipping</p><svg id="ic" width="40" height="40"><path d="M5 5h30v30h-30z" fill="#203040"/></svg></div></div>';
    const { r } = await on("#203040", "#ffffff", body, "", `${PRESS};document.getElementById('go').addEventListener('click',()=>{document.getElementById('more').hidden=false})`);
    assert.equal(r.verdict, "fail", r.headline);
    assert.match(why(r, "readable"), /ic\b/);
  });
});

test("a form attribute that another edit changed is noticed", async () => {
  const body = '<form id="f"></form><button id="pay" form="f" style="background:#fff">Pay</button>';
  const { l, r } = await on("#ddeeff", "#fff7ed", body);
  await l.write("index.html", card("#card{background:#ddeeff}", SAFE + body.replace(' form="f"', ""), PRESS));
  assert.equal((await l.run({ op: "verify", plan: r.details.plan })).details.status, "failed");
});

test("what is private, and into which fields nothing is typed", async () => {
  const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch());
  try {
    const page = await browser.newPage();
    const ask = async (html: string, selector = "#x") => {
      await page.goto("about:blank");
      await page.setContent(html);
      await page.evaluate(WATCH);
      const e = page.locator(selector);
      return { hidden: await e.evaluate(PRIVATE as never, [] as never), firm: await e.evaluate(FIRM as never) };
    };
    const field = (label: string, more = "") => `<label for="x">${label}</label><input id="x" value="918273" ${more}>`;
    for (const label of ["Authentication code", "Login code", "SMS code", "2FA code", "6-digit code", "Enter the code we sent you", "Recovery code", "CVN", "PIN"]) assert.equal((await ask(field(label))).hidden, true, label);
    for (const label of ["Pin title", "One-time amount", "Promo code", "Zip code", "Order number", "Cc (notify)"]) assert.deepEqual(await ask(field(label)), { hidden: false, firm: false }, label);
    for (const name of ["cardcvc", "creditcardnumber", "cardNumber", "password", "otp"]) assert.equal((await ask(`<input id="x" name="${name}">`)).firm, true, name);
    assert.equal((await ask('<span id="l">Security code</span><input id="x" aria-labelledby="l" value="123">')).hidden, true);
    // What a private field holds is private wherever it is repeated, but not one of the words every page has.
    const repeated = (value: string, text: string) => ask(`<input type="password" value="${value}"><p id="x">${text}</p>`);
    assert.equal((await repeated("Tr0ub4dor", "Your password is Tr0ub4dor.")).hidden, true);
    assert.equal((await repeated("Tr0ub4dor", "Your password is safe.")).hidden, false);
    assert.equal((await repeated("password", "Enter your password")).hidden, false);
    assert.equal((await ask('<input name="cardNumber" value="4242424242424242"><p id="x">4242 4242 4242 4242</p>')).hidden, true);
    assert.equal((await ask('<p id="x">4242 4242 4242 4242</p>')).hidden, true);
  } finally {
    await browser.close();
  }
});
