// More forms people really build: what is private in them is painted over, and ordinary values are not.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { forgetLooks } from "../src/rewind/run.js";
import { card, cardFile, lab, PRESS, trial, why } from "./rewind-helpers.js";

after(closeSharedBrowser);

const painted = async (body: string): Promise<number> => {
  const l = await lab();
  await l.write("component.json", cardFile());
  await l.write("index.html", card("#card{width:480px;height:320px}", body, PRESS));
  return (await l.run({ op: "record", label: "x" })).details.paintedOver as number;
};
const NUMBER = '<div><label>Card number <input value="4000 0566 5566 5556"></label></div>';

describe("private, however the form says it", { concurrency: 4 }, () => {
  const cases: Record<string, [string, number]> = {
    "an expiry that only its placeholder names": ['<input placeholder="Card number" value="4000 0566 5566 5556"><input placeholder="MM / YY" value="08 / 27"><input placeholder="CVC" value="737">', 3],
    "an expiry with a label that is not tied to it": [`${NUMBER}<div><label>Expiry date</label><input value="08 / 27"></div>`, 2],
    "month and year under one legend": [`${NUMBER}<fieldset><legend>Expiration date</legend><select aria-label="Month"><option>08</option></select><select aria-label="Year"><option>2027</option></select></fieldset>`, 3],
    "a CVV with an example in the field": ['<div>CVV</div><input placeholder="e.g. 123" value="737">', 1],
    "a PIN with a hint in the field": ['<label>PIN</label><input placeholder="Enter 4 digits" value="4829">', 1],
    "a shown password with a hint in the field": ['<label>Password</label><input type="text" placeholder="At least 8 characters" value="Tr0ub4dor">', 1],
    "a card number that may not break": ["<p>4000&nbsp;0566&nbsp;5566&nbsp;5556</p>", 1],
    "a card number over two lines of the source": ["<p>4000 0566\n          5566 5556</p>", 1],
    "a code repeated with a space that does not break": ['<label>Verification code <input value="482917"></label><p>You typed 482&nbsp;917</p>', 2],
    "a day repeated from two lists": [`${NUMBER}<label>Expiry month <select><option>08</option></select></label><label>Expiry year <select><option>2027</option></select></label><p>Expires <b>08/27</b></p>`, 4],
    "a sign-in PIN beside an email address": ['<label>Email address <input name="email" value="ada@example.com"></label><label>PIN code <input id="pin" maxlength="6" value="482913"></label><p>Your PIN is 482913</p>', 2],
    "a one-time code sent to a phone": ['<label>Enter the number we sent to your phone <input autocomplete="one-time-code" value="771204"></label>', 1],
    "a one-time code in a search field": ['<label>From the app <input type="search" autocomplete="one-time-code" value="771204"></label>', 1],
    "a field after Check your phone": ['<h3>Two-step verification</h3><p>Check your phone</p><input inputmode="numeric" value="605318">', 1],
    "a field after Open your bank app": ["<h2>Verify it's you</h2><p>Open your bank app</p><input value=\"482913\">", 1],
    "a grouped code with a number after a dash": ['<label>Verification code <input value="482913"></label><p>Code 482 913 \u2013 10 minutes left</p>', 2],
    "a grouped code with a number on the next line": ['<label>Verification code <input value="482913"></label><p>Code 482 913\n10 minutes left</p>', 2],
    "a security code beside other short card fields": ['<fieldset><legend>Card number, expiry and security code</legend><input aria-label="Card number" maxlength="19" value="4000 0566 5566 5556"><input aria-label="Expiry" maxlength="5" value="12/27"><input aria-label="CVC" maxlength="4" value="7391"><input aria-label="ZIP" maxlength="5" value="90210"></fieldset><p>Code entered: 7391</p>', 4],
    "an SMS code that expires": ['<label>Card number <input autocomplete="cc-number" value="4000 0566 5566 5556"></label><label>SMS code (expires in 10 minutes) <input value="482913"></label><p>x 482913</p>', 3],
    "a card number in four boxes with a security code": ['<fieldset><legend>Card number</legend><input maxlength="4" value="4000"><input maxlength="4" value="0566"><input maxlength="4" value="5566"><input maxlength="4" value="5556"><input aria-label="CVC" maxlength="4" value="7391"></fieldset><p>4000 0566 5566 5556</p>', 6],
    "a day repeated from one month field": [`${NUMBER}<label>Expiry date <input type="month" value="2027-08"></label><p>Expires <b>08/27</b></p>`, 3],
  };
  for (const [name, [body, n]] of Object.entries(cases)) test(name, async () => assert.equal(await painted(body), n));
});

describe("not private", { concurrency: 4 }, () => {
  const cases: Record<string, string> = {
    "a postal code named PIN code": '<label>City <input value="Pune"></label><label>PIN code <input value="411001"></label>',
    "an amount on a verified account": '<p>Your account is verified.</p><div><label>Amount</label><input value="2500"></div>',
    "a postal code under Verify your address": '<h3>Verify your address</h3><div><label>ZIP</label><input value="94107"></div>',
    "an order number of a verified seller": '<p>Verified seller</p><div>Order number</div><input value="100482">',
    "guests and rooms with one digit each": ["Adults", "Children", "Infants", "Rooms"].map((t, i) => `<label>${t} <input maxlength="1" value="${[2, 1, 1, 1][i]}"></label>`).join(""),
    "a customs code": '<label>HSN code <input maxlength="8" value="84713010"></label>',
    "the number under a German barcode": "<p>4006381333023</p>",
    "an email field after a link about passwords": '<a href="#">Forgot password</a><input placeholder="Email" value="ada@example.com">',
  };
  for (const [name, body] of Object.entries(cases)) test(name, async () => assert.equal(await painted(body), 0));
});

//
test("a page with more elements than are read is not recorded, and no picture of it is kept", async () => {
  const l = await lab();
  await l.write("component.json", cardFile());
  const cells = Array.from({ length: 6200 }, () => "<i></i>").join("");
  await l.write("index.html", card("", `<div style="height:20px;overflow:auto">${cells}</div><input type="password" value="hunter22">`, PRESS));
  await assert.rejects(l.run({ op: "record", label: "x" }), /more elements than are read/);
  const h = await l.run({ op: "history" });
  assert.match(JSON.stringify(h), /more elements than are read|No look of card/);
  assert.ok(!existsSync(join(l.ctx.outDir, "evidence", "rewind-card-now.png")));
});

test("a search field that keeps autofill away is typed into", async () => {
  const page = (c: string) => card(`#card{background:${c};width:480px;height:240px}`, '<label style="color:#fff">Search products <input id="q" type="search" autocomplete="new-password"></label><b id="said" style="color:#fff">-</b>', 'document.querySelector("#q").addEventListener("input", (e) => { document.querySelector("#said").textContent = e.target.value; });');
  const { r } = await trial({ then: page("#7f1d1d"), now: page("#1e293b"), file: { checks: [{ id: "search", steps: [{ op: "type", target: "#q", text: "coral" }, { op: "expect", target: "#said", is: "text", value: "coral" }] }] } });
  assert.equal(r.verdict, "pass", why(r, "search") + JSON.stringify(r.problems));
});

test("forgetting one component leaves the reports of another with a name like it", async () => {
  const l = await lab();
  await l.write("component.json", cardFile());
  await l.write("other.json", cardFile({ component: "card-list" }));
  await l.write("index.html", card("", "<p>Payslip</p>", PRESS));
  await l.run({ op: "record", label: "x" });
  await l.run({ op: "record", label: "x", file: "other.json" } as never);
  await l.run({ op: "history", file: "other.json" } as never);
  await mkdir(l.ctx.outDir, { recursive: true });
  await writeFile(join(l.ctx.outDir, "rewind-plan.json"), JSON.stringify({ componentKey: "card-list" }));
  const asked = await forgetLooks(l.ctx, "component.json", "all", false);
  assert.match(asked, /in the report folder evidence.rewind-card-now\.png\./);
  await forgetLooks(l.ctx, "component.json", "all", true);
  assert.ok(existsSync(join(l.ctx.outDir, "rewind.html")) && existsSync(join(l.ctx.outDir, "rewind-plan.json")));
  assert.deepEqual(await readdir(join(l.ctx.outDir, "evidence")), ["rewind-card-list-now.png"]);
  assert.match(await forgetLooks(l.ctx, "other.json", "plans", true), /rewind-plan\.json/);
  assert.ok(existsSync(join(l.ctx.outDir, "rewind.html")));
});
