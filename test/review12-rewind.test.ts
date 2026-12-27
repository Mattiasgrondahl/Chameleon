// Defects a sixth, short independent check proved in the fixes before it, in Visual Rewind: private
// fields told by a longer label, ordinary numbers taken for a code, outlined drawings and icon tiles
// reported as lost, and a moving part that is not compared but was waited for.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { card, PRESS, trial, why } from "./rewind-helpers.js";

after(closeSharedBrowser);

const SAFE = '<button id="go" type="button" style="background:#fff">Go</button><span id="said" style="color:#fff;background:#000">wait</span>';
const on = (from: string, now: string, body: string, css = "", file?: Record<string, unknown>, js = "") => {
  const page = (c: string) => card(`${css}#card{background:${c}}`, SAFE + body, `${PRESS};${js}`);
  return trial({ then: page(from), now: page(now), ...(file ? { file } : {}) });
};
const painted = (r: { notes?: unknown }) => /Painted over as private/.test(JSON.stringify(r.notes));

describe("which fields are private", { concurrency: 3 }, () => {
  const secret: Record<string, string> = {
    "a code from your e-mail": '<label>Enter the verification code from your email <input id="r1" inputmode="numeric" maxlength="6" value="482913"></label>',
    "a code of letters sent to your e-mail": '<label>Enter the code we sent to your email <input name="code" value="HJ4K2P"></label>',
    "the PIN of an account": '<label>Account PIN <input name="accountPin" type="tel" value="482913"></label>',
    "the access token of a project": '<label>Project access token <input name="projectAccessToken" value="fake-x7Kd92mQp4Lz"></label>',
    "a Maestro number in a German form": '<label>Kartennummer <input name="kartennummer" value="6759 6498 2643 8453"></label>',
  };
  for (const [name, body] of Object.entries(secret)) test(`${name} is`, async () => assert.ok(painted((await on("#ffeecc", "#ffffff", body)).r)));

  const number = (label: string, name: string, value: string) => `<label>${label} <input name="${name}" type="number" value="${value}" style="width:60px"></label>`;
  const plain: Record<string, string> = {
    "a hotel search beside a promo code": `<div style="display:flex">${number("Adults", "a", "2")}${number("Children", "c", "0")}${number("Rooms", "r", "1")}${number("Nights", "n", "3")}</div><label>Promo code <input name="promo" value=""></label>`,
    "the amount of a one-time donation": '<p>One-time donation</p><input name="amount" value="2500">',
    "the price of a token": '<label>Price per token <input name="price" value="0.002"></label>',
  };
  for (const [name, body] of Object.entries(plain)) test(`${name} is not`, async () => assert.ok(!painted((await on("#ffeecc", "#ffffff", body)).r)));
});

describe("what still shows", { concurrency: 3 }, () => {
  const bars = `<svg id="bars" width="300" height="100">${[40, 80, 60, 90].map((h, i) => `<rect x="${10 + i * 70}" y="${100 - h}" width="48" height="${h}" fill="#f59e0b" stroke="#0f172a" stroke-width="2"/>`).join("")}</svg>`;
  const at = [[20, 80], [70, 45], [120, 62], [170, 30], [220, 50], [270, 18]];
  const line = `<svg id="line" width="300" height="100"><polyline points="${at.join(" ")}" fill="none" stroke="#f59e0b" stroke-width="3"/>${at.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7" fill="#f59e0b" stroke="#0f172a" stroke-width="2"/>`).join("")}</svg>`;
  const kept: Record<string, [body: string, css?: string]> = {
    "bars whose outline takes the colour of the card": [bars],
    "points on a line whose outline takes the colour of the card": [line],
    "a tile with a mark made of plain bars": ['<div id="tile"><i></i><i></i><i></i></div>', "#tile{width:44px;height:44px;margin:8px 0;padding:12px 10px;background:#0f172a;display:flex;flex-direction:column;justify-content:space-between}#tile i{height:3px;background:#fff}"],
  };
  for (const [name, [body, css]] of Object.entries(kept)) {
    test(`${name} stop nothing`, async () => {
      const { r } = await on("#0f172a", "#ffffff", body, css);
      assert.equal(r.verdict, "pass", why(r, "readable"));
      assert.match(JSON.stringify(r.notes), /edge of .* no longer shows/);
    });
  }

  test("a swatch that vanishes is a loss, also with words for a screen reader on it", async () => {
    const swatch = (c: string) => `<button type="button" class="sw" style="background:${c}"><span class="sr">Mist</span></button>`;
    const css = ".sw{width:32px;height:32px;border:0;border-radius:50%;padding:0}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}";
    const { r } = await on("#f3f4f6", "#ffffff", swatch("#b91c1c") + swatch("#f3f4f6"), css);
    assert.equal(r.verdict, "fail");
  });
});

test("what is not compared is not waited for", async () => {
  const rows = Array.from({ length: 40 }, (_, i) => `<p>Row ${i}</p>`).join("");
  const js = "const x=document.getElementById('live').getContext('2d');let n=0;(function f(){x.fillStyle='hsl('+(n+=7)+',80%,50%)';x.fillRect(0,0,120,30);requestAnimationFrame(f)})()";
  const time = async (script: string) => {
    const from = Date.now();
    const { r } = await on("#ffeecc", "#ffffff", `<canvas id="live" width="120" height="30"></canvas>${rows}`, "", { ignore: ["#live"] }, script);
    assert.equal(r.verdict, "pass", r.headline);
    return Date.now() - from;
  };
  const [still, moving] = [await time(""), await time(js)];
  assert.ok(moving <= still * 2 + 5_000, `${moving} ms with a moving part, ${still} ms without`);
});
