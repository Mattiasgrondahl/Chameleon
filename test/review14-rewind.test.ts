// Pages people really have: what the picture shows decides, not only the computed value.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { PRESS, trial, why } from "./rewind-helpers.js";

after(closeSharedBrowser);

const page = (css: string, body: string, script = PRESS, attrs = ""): string =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px sans-serif;color:#111}#card{position:absolute;left:40px;top:40px;width:320px;padding:20px}${css}</style><body${attrs}>${body}<script>${script}</script></body></html>`;
const GO = '<button id="go" type="button" style="background:#fff;color:#000;border:1px solid #000">Go</button> <span id="said" style="background:#000;color:#fff">wait</span>';
const card = (inner: string): string => `<div id="card">${inner}</div>`;
interface Two { css?: string; then: string; now: string; body: string; fields: string[]; file?: Record<string, unknown>; script?: string }
const run = (o: Two) => trial({ then: page((o.css ?? "") + o.then, o.body, o.script), now: page((o.css ?? "") + o.now, o.body, o.script), fields: o.fields, ...(o.file ? { file: o.file } : {}) });

describe("a preview that has to pass", { concurrency: 3 }, () => {
  const icon = (size: number, line: number) => ({
    css: "#go{border:0;background:#fff;padding:8px}", then: "#go{color:#7c3aed}", now: "#go{color:#334155}", fields: ["text"], file: { target: "#go", mayInherit: ["#go *"] },
    body: `<button id="go" type="button" aria-label="Menu"><svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${line}"><path d="M3 6h18M3 12h18M3 18h18"/></svg></button><span id="said">wait</span>`,
  });
  const cases: Record<string, Two> = {
    "a line icon of 16 px": icon(16, 2),
    "a thin line icon": icon(24, 1.5),
    "a dialog that lies between two pixels": { css: "#card{left:50%;top:50%;transform:translate(-50%,-50%);height:201px;width:321px;background:#fff;border:1px solid}", then: "#card{border-color:#2563eb}", now: "#card{border-color:#334155}", body: card(GO), fields: ["border"] },
    "a white card with a soft shadow on a white page": { css: "#card{background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.1)}", then: "#card{border-radius:16px}", now: "#card{border-radius:4px}", body: card(GO), fields: ["corners"] },
    "a check mark drawn by ::before": { css: "#card{background:#fff}.i::before{content:'\\2713  '}", then: "#card{color:#1d4ed8}", now: "#card{color:#111827}", body: card(`<p class="i">Free delivery</p>${GO}`), fields: ["text"], file: { mayInherit: ["#card", "#card *"] } },
    "words for a screen reader, far off the page": { css: "#card{color:#fff}.v{position:absolute;left:-9999px}", then: "#card{background:#1e3a8a}", now: "#card{background:#3b82f6}", body: card(`<span class="v">Close the panel</span>${GO}`), fields: ["background"] },
    "a caption under the card": { css: ".help{position:absolute;left:0;top:100%;margin-top:6px;color:#475569}", then: "#card{background:#1e293b}", now: "#card{background:#fff}", body: card(`${GO}<div class="help">Prices include tax</div>`), fields: ["background"] },
    "the body of a short page": { then: "body{background:#eef2ff}", now: "body{background:#fff}", body: `<div style="padding:20px">${GO}</div>`, fields: ["background"], file: { target: "body" } },
  };
  for (const [name, o] of Object.entries(cases)) test(name, async () => {
    const { r } = await run(o);
    assert.equal(r.verdict, "pass", JSON.stringify(r.problems, null, 1));
  });
  test("a search field in a shadow tree", async () => {
    const script = 'customElements.define("my-search",class extends HTMLElement{connectedCallback(){const r=this.attachShadow({mode:"open"});r.innerHTML=\'<input id="q" aria-label="Search"><span id="n">0 found</span>\';r.querySelector("#q").addEventListener("input",()=>{r.querySelector("#n").textContent="1 found"})}})';
    const { r } = await run({ then: "#card{background:#dbeafe}", now: "#card{background:#fff}", body: '<my-search id="card"></my-search>', script, fields: ["background"], file: { checks: [{ id: "search", steps: [{ op: "type", target: "#q", text: "a" }, { op: "expect", target: "#n", is: "text", value: "1 found" }] }] } });
    assert.equal(r.verdict, "pass", JSON.stringify(r.problems, null, 1));
  });
});

describe("a preview that must not pass", { concurrency: 3 }, () => {
  test("a rounder corner that leaves the text outside the shape", async () => {
    const { r } = await run({ css: "#card{background:#111827;color:#fff;padding:10px 16px}", then: "#card{border-radius:999px}", now: "#card{border-radius:8px}", body: card(`<strong>Upload finished</strong><br>12 files were saved<br>to the shared folder<br>and can be opened<br>by your whole team<br>${GO}`), fields: ["corners"] });
    assert.equal(r.verdict, "fail");
    assert.match(why(r, "readable"), /leaves strong outside the shape/);
  });
  test("a heading that still fills the square corner", async () => {
    const { r } = await run({ css: "#card{background:#fff;border:1px solid #cbd5e1;padding:0}h2{margin:0;padding:12px;background:#2563eb;color:#fff}", then: "#card{border-radius:12px}", now: "#card{border-radius:4px}", body: card(`<h2>Invoice</h2><div style="padding:20px">${GO}</div>`), fields: ["corners"] });
    assert.equal(r.verdict, "unknown");
    assert.match(why(r, "border-top-left"), /something in the part still fills it/);
  });
  test("a colour that something covered in the saved look", async () => {
    const { r } = await run({ css: "#card{padding:0}#in{padding:20px;color:#fff}", then: "#card{background:#fff}#in{background:#1e3a8a}", now: "#card{background:#fde68a}#in{color:#111}", body: card(`<div id="in">Total ${GO}</div>`), fields: ["background"] });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, /something covers it/);
  });
  test("a colour that was half see-through in the saved look", async () => {
    const { r } = await run({ then: "#card{background:#1e3a8a;opacity:.3}", now: "#card{background:#fde68a}", body: card(GO), fields: ["background"] });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, /partly see-through/);
  });
});

test("a caption under the card that turns white on a white page is found", async () => {
  const { r } = await run({ css: "#card{background:#1e293b}.help{position:absolute;left:0;top:100%;margin-top:6px}", then: "#card{color:#fff}", now: "#card{color:#94a3b8}", body: card(`<p>Total</p>${GO}<div class="help">Prices include tax</div>`), fields: ["text"], file: { mayInherit: ["#card", "#card *"] } });
  assert.equal(r.verdict, "fail", JSON.stringify(r.details));
  assert.match(why(r, "readable"), /div\.help/);
});

test("what is said about another width, and every shared class is named", async () => {
  const body = `<div id="card" class="flex flex-col gap-4 p-6 bg-white">${GO}</div><div class="flex flex-col gap-4 p-6 bg-white">Other</div>`;
  const { l, r } = await run({ then: "#card{border-radius:16px;background:#dbeafe}", now: "#card{border-radius:4px;background:#dbeafe}", body, fields: ["corners"], file: { widths: [400] } });
  assert.equal(r.verdict, "pass", JSON.stringify(r.problems, null, 1));
  assert.match(r.notes.join(" "), /saved at 600 px only.*at 400 px is not known/);
  assert.match(JSON.stringify(r.details.handOff), /flex, flex-col, gap-4, p-6, bg-white/);
  await writeFile(join(l.app, "index.html"), page("#card{border-radius:16px;background:#dbeafe}", body));
  const v = await l.run({ op: "verify", plan: r.details.plan as string });
  assert.equal(v.verdict, "pass", JSON.stringify(v.problems));
  assert.match(v.notes.join(" "), /saved at 600 px only/);
});
