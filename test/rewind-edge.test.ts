// Pages on which a change of look goes wrong, or on which nothing can be said.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { BODY, card, cardFile, PRESS, trial, why } from "./rewind-helpers.js";

after(closeSharedBrowser);

const DARK = "#card{background:#203040;color:#ffffff}";

test("a plain change passes", async () => {
  const { r } = await trial({ then: card("#card{background:#ffeecc}", BODY, PRESS), now: card("", BODY, PRESS) });
  assert.equal(r.verdict, "pass", JSON.stringify(r.problems));
});

test("text, a typed value or a placeholder that can no longer be read fails", async () => {
  const light = "#card{background:#f4f6f8}";
  const text = await trial({ then: card(light, BODY, PRESS), now: card(DARK, BODY, PRESS) });
  assert.equal(text.r.verdict, "fail");
  assert.match(why(text.r, "readable"), /text of p is hard to see: contrast 13.* to 1\.\d+/);
  const field = '<input id="f" aria-label="f" style="background:transparent;color:inherit" placeholder="Search">';
  const place = await trial({ then: card(light, BODY + field, PRESS), now: card(`${DARK} p,span{color:#808080} #f::placeholder{color:#dddddd}`, BODY + field, PRESS) });
  assert.match(why(place.r, "readable"), /placeholder of input#f/);
});

test("a text colour that leaks into the parts inside fails, unless they may follow", async () => {
  const then = card("#card{color:#7a1020}", BODY, PRESS);
  const now = card("", BODY, PRESS);
  const { r } = await trial({ then, now, fields: ["text"] });
  assert.equal(r.verdict, "fail");
  assert.match(why(r, "component"), /color of p went from .*mayInherit/);
  const ok = await trial({ then, now, fields: ["text"], file: { mayInherit: ["#card p", "#said"] } });
  assert.equal(ok.r.verdict, "pass", JSON.stringify(ok.r.problems));
});

test("a border that follows the text colour is an unasked change", async () => {
  const { r } = await trial({ then: card("#card{color:#7a1020;border-color:currentColor}", BODY, PRESS), now: card("#card{border-color:currentColor}", BODY, PRESS), fields: ["text"], file: { mayInherit: ["#card *"] } });
  assert.match(why(r, "component"), /border-top-color of div#card/);
});

test("the page's own look under the pointer stays, and the rest is brought back", async () => {
  const hover = "#card:hover{background:#ffff00}";
  const { r, l } = await trial({ then: card(`#card{background:#ffeecc}${hover}`, BODY, PRESS), now: card(hover, BODY, PRESS) });
  assert.equal(r.verdict, "pass", JSON.stringify(r.problems));
  const all = JSON.parse(await readFile(join(l.ctx.outDir, "check-rewind.json"), "utf8")) as { checks: { id: string; detail: string }[] };
  assert.match(all.checks.find((c) => c.id === "background-color@600")?.detail ?? "", /After "press" the page's own value stays/);
});

test("a width with a value of its own keeps it", async () => {
  const media = "@media(max-width:450px){#card{background:#ccffcc}}";
  const { r, l } = await trial({ then: card(`#card{background:#ffeecc}${media}`, BODY, PRESS), now: card(media, BODY, PRESS), file: { widths: [420] } });
  assert.equal(r.verdict, "pass", JSON.stringify(r.problems));
  assert.match(await readFile(join(l.ctx.outDir, "check-rewind.json"), "utf8"), /At 420 px the page has a value of its own for background-color/);
});

test("a part the page draws anew gets the values again, and a page that sets its own is not a pass", async () => {
  const anew = `${PRESS};const go=document.getElementById('go');go.addEventListener('click',()=>{const c=document.getElementById('card');const n=c.cloneNode(true);n.removeAttribute('style');c.replaceWith(n)})`;
  const { r } = await trial({ then: card("#card{background:#ffeecc}", BODY, anew), now: card("", BODY, anew) });
  assert.equal(r.verdict, "pass", JSON.stringify(r.problems));
  assert.match(r.notes.join(" "), /drew #card anew/);
  const own = `${PRESS};setInterval(()=>document.getElementById('card').style.setProperty('background','#ddeeff','important'),10)`;
  const set = await trial({ then: card("#card{background:#ffeecc}", BODY, PRESS), now: card("", BODY, own) });
  assert.notEqual(set.r.verdict, "pass");
});

test("a value nobody can see is not a pass", async () => {
  const cover = '<div style="position:absolute;inset:0;background:#ddeeff"></div>';
  const { r } = await trial({ then: card("#card{background:#ffeecc}", BODY + cover, PRESS), now: card("", BODY + cover, PRESS), file: { checks: [{ id: "press", steps: [{ op: "focus", target: "#go" }, { op: "key", key: "Enter" }, { op: "expect", target: "#said", is: "text", value: "done" }] }] } });
  assert.equal(r.verdict, "unknown");
  assert.match(why(r, "background-color"), /something covers it/);
});

test("something broken today is not called preserved", async () => {
  const { r } = await trial({ then: card("#card{background:#ffeecc}", BODY, PRESS), now: card("", BODY) });
  assert.equal(r.verdict, "unknown");
  assert.match(why(r, "works-press"), /already broken today/);
});

test("expectations that hold before anything is done prove nothing", async () => {
  const file = { checks: [{ id: "press", steps: [{ op: "click", target: "#go" }, { op: "expect", target: "#said", is: "text", value: "wait" }] }] };
  const { r } = await trial({ then: card("#card{background:#ffeecc}", BODY), now: card("", BODY), file });
  assert.equal(r.verdict, "unknown");
  assert.match(why(r, "works-press"), /proves nothing/);
});

test("without a behaviour to check there is no pass", async () => {
  const { r } = await trial({ then: card("#card{background:#ffeecc}", BODY), now: card("", BODY), file: { checks: [] } });
  assert.equal(r.verdict, "unknown");
  assert.match(why(r, "behaviour"), /lists no behaviour/);
});

test("a state that is not reached leaves the result open", async () => {
  const { l, id } = await trial({ then: card("#card{background:#ffeecc}", BODY, PRESS), now: card("", BODY, PRESS) });
  await l.write("component.json", cardFile({ widths: [420], steps: [{ op: "click", target: "#go", timeoutMs: 1000 }] }));
  await l.write("index.html", card("@media(max-width:450px){#go{display:none}}", BODY, PRESS));
  const r = await l.run({ op: "preview", from: id, fields: ["background"] });
  assert.equal(r.verdict, "unknown");
  assert.match(why(r, "page@420"), /could not be reached: click #go/);
  assert.equal(r.details.plan, undefined);
});
