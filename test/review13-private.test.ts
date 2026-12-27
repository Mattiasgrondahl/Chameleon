// What a saved picture leaves out: all of what is private, and nothing that only lies beside it.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile, rename, symlink } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { forgetLooks } from "../src/rewind/run.js";
import { card, cardFile, lab, PRESS, trial, why } from "./rewind-helpers.js";

after(closeSharedBrowser);

const SAFE = '<button id="go" type="button" style="background:#fff;color:#000">Go</button><span id="said" style="color:#fff;background:#000">wait</span>';
const on = (body: string, css = "", file?: Record<string, unknown>, today = "#1e293b") => {
  const page = (c: string) => card(`#card{background:${c};width:480px;height:320px}${css}`, SAFE + body, PRESS);
  return trial({ then: page("#ffffff"), now: page(today), ...(file ? { file } : {}) });
};
/** How many places of the part a record paints over. */
const painted = async (body: string, css = ""): Promise<number> => {
  const l = await lab();
  await l.write("component.json", cardFile());
  await l.write("index.html", card(`#card{width:480px;height:320px}${css}`, body, PRESS));
  return (await l.run({ op: "record", label: "x" })).details.paintedOver as number;
};
const input = (label: string, attrs: string) => `<label>${label} <input ${attrs}></label>`;
const CARD = input("Card number", 'name="cardNumber" value="4000 0566 5566 5556"');

describe("what lies beside a private or ignored part is still judged", { concurrency: 3 }, () => {
  const icon = '<img id="pic" alt="" style="margin-top:12px" width="24" height="24" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2224%22%3E%3Crect width=%2224%22 height=%2224%22 fill=%22white%22/%3E%3C/svg%3E">';
  const log = `<div id="log" style="height:60px;overflow:auto;background:#fff;color:#000">${Array.from({ length: 30 }, (_, i) => `<div>Line ${i}</div>`).join("")}</div>`;
  const cases: Record<string, [string, Record<string, unknown>?]> = {
    "a long key in a short field": [`<div style="display:flex;gap:8px"><input aria-label="API key" value="fake_live_51Hq8a2JxPq9TzW4LmN7RvB3cD6eFgH1iJkL0oPqRsTuVwXyZ" style="width:180px">${icon}</div>`],
    "a scrolling log that is ignored": [log + icon, { ignore: ["#log"] }],
    "a scrolling log that is painted over": [log + icon, { redact: ["#log"] }],
  };
  for (const [name, [body, file]] of Object.entries(cases)) test(name, async () => {
    const { r } = await on(body, "", file);
    assert.equal(r.verdict, "fail", JSON.stringify(r, null, 1));
    assert.match(why(r, "drawn") + why(r, "readable") + JSON.stringify(r.problems), /pic/);
  });

  for (const [name, css] of [["before", "#live{position:relative;padding-left:14px}#live::before{content:'';position:absolute;left:0;top:6px;width:8px;height:8px;background:#16a34a}"], ["after, on the part itself", "#live::after{content:'';position:absolute;right:6px;bottom:6px;width:8px;height:8px;background:#16a34a}"]] as const) {
    test(`an ignored clock with a placed mark: ::${name}`, async () => {
      const { r } = await on('<span id="live" style="background:#fff;color:#000">12:01:44</span>', css, { ignore: ["#live"] }, "#dbeafe");
      assert.equal(r.verdict, "pass", JSON.stringify(r, null, 1));
      assert.doesNotMatch(JSON.stringify(r.notes), /100%/);
    });
  }
});

describe("private", { concurrency: 3 }, () => {
  const more: Record<string, [body: string, count: number, css?: string]> = {
    "the expiry of a card": [CARD + input("Expiry date (MM/YY)", 'name="expiry" value="08 / 27"'), 2],
    "an expiry month in a list": [CARD + '<label>Exp. month <select name="exp_month"><option>08</option></select></label>', 2],
    "a card expiry by itself": [input("Card expiry", 'name="x" value="08/27"'), 1],
    "a card number in four elements": ['<p><span>4000</span> <span>0566</span> <span>5566</span> <span>5556</span></p>', 4],
    "a security code told by its label, and its repeat": ['<p>CVC <b>737</b></p><label for=":r3:">CVC</label><input id=":r3:" value="737">', 2],
    "a card number in four named boxes": [`<fieldset><legend>Card number</legend>${["4000", "0566", "5566", "5556"].map((v, i) => `<input aria-label="Digits ${i * 4 + 1} to ${i * 4 + 4}" maxlength="4" value="${v}" size="4">`).join("")}</fieldset>`, 4],
    "a bank PIN": [input("PIN code", 'name="pin" value="482913"') + input("Account name", 'name="holder" value="Ada"'), 1],
  };
  for (const [name, [body, n, css]] of Object.entries(more)) test(name, async () => assert.equal(await painted(body, css), n));
});

describe("not private", { concurrency: 3 }, () => {
  const none: Record<string, string> = {
    "the postal code of India, and its repeat": `<h2>Delivery address</h2>${input("City", 'name="city" value="Bengaluru"')}${input("PIN code", 'name="pin" value="560001"')}<p>Delivering to 560001</p>`,
    "when a password runs out": input("Password expires after (days)", 'name="passwordExpiry" value="90"'),
    "when food or a coupon runs out": input("Expiry date", 'name="expiry" value="08/27"') + input("Product", 'name="product" value="Milk"'),
    "four numbers of a table": "<table><tr><td>4000</td><td>0566</td><td>5566</td><td>5556</td></tr></table>",
    "years beside each other": "<p><span>2021</span> <span>2022</span> <span>2023</span> <span>2024</span></p>",
  };
  for (const [name, body] of Object.entries(none)) test(name, async () => assert.equal(await painted(body), 0));
});

test("forgetting a component also removes the copies in the report folder, and of that component only", async () => {
  const l = await lab();
  await l.write("component.json", cardFile());
  await l.write("index.html", card("", '<p>Payslip</p>', PRESS));
  await l.run({ op: "record", label: "x" });
  await l.run({ op: "history" });
  const evidence = join(l.ctx.outDir, "evidence");
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, "rewind-card-wide-now.png"), "another component");
  assert.ok(existsSync(join(evidence, "rewind-card-now.png")) && existsSync(join(l.ctx.outDir, "rewind.html")));
  const asked = await forgetLooks(l.ctx, "component.json", "all", false);
  assert.ok(existsSync(join(evidence, "rewind-card-now.png")), asked);
  const said = await forgetLooks(l.ctx, "component.json", "all", true);
  assert.match(said, /in the report folder \(.*rewind-card-now\.png/);
  assert.deepEqual(await readdir(evidence), ["rewind-card-wide-now.png"]);
  assert.ok(!existsSync(join(l.ctx.outDir, "rewind.html")));
});

test("forgetting a component touches nothing behind a linked evidence folder", async () => {
  const l = await lab();
  await l.write("component.json", cardFile());
  await l.write("index.html", card("", "<p>Payslip</p>", PRESS));
  await l.run({ op: "record", label: "x" });
  const elsewhere = join(l.ctx.outDir, "..", "elsewhere");
  await mkdir(elsewhere, { recursive: true });
  await writeFile(join(elsewhere, "rewind-card-now.png"), "not ours");
  const evidence = join(l.ctx.outDir, "evidence");
  await mkdir(l.ctx.outDir, { recursive: true });
  if (existsSync(evidence)) await rename(evidence, join(l.ctx.outDir, "evidence-before"));
  await symlink(elsewhere, evidence, "junction");
  await forgetLooks(l.ctx, "component.json", "all", true);
  assert.deepEqual(await readdir(elsewhere), ["rewind-card-now.png"]);
});
