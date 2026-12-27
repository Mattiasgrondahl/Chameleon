// What an assistant is sent, and the browser's own focus ring on a darker look.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import type { CheckOutcome } from "../src/checks/run.js";
import { compactRewind } from "../src/rewind/run.js";
import { trial, why } from "./rewind-helpers.js";

after(closeSharedBrowser);

describe("the reply to an assistant", () => {
  const folder = "C:\\Users\\someone\\AppData\\Local\\design-inspector\\rewind\\0123456789abcdef\\card";
  const outcome = (details: Record<string, unknown>): CheckOutcome => ({ check: "rewind", verdict: "pass", headline: "Saved.", problems: [], passed: 0, details, evidence: [], notes: [], file: "check-rewind.json", page: "check-rewind.html" });

  test("leaves out the folder of the saved looks, which holds the name of the user", () => {
    const sent = compactRewind(outcome({ component: "card", id: "look-0001-1a2b3c4d", keptIn: folder }));
    assert.equal(sent.id, "look-0001-1a2b3c4d");
    assert.ok(!("keptIn" in sent));
    assert.doesNotMatch(JSON.stringify(sent), /someone/);
  });

  test("gives each value as it is, and keeps why one could not be read", () => {
    const sent = compactRewind(outcome({ values: { "background-color": { value: "#123e44" }, "border-top-left-radius": { value: 0 }, color: { no: "the part is partly see-through" } } }));
    assert.deepEqual(sent.values, { "background-color": "#123e44", "border-top-left-radius": 0, color: { no: "the part is partly see-through" } });
  });

  test("a reply without values gets none", () => {
    assert.ok(!("values" in compactRewind(outcome({ total: 0 }))));
  });
});

describe("a focus ring on a darker background", () => {
  const page = (card: string, css = ""): string =>
    `<!doctype html><html lang="en"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px sans-serif;color:#111}#card{position:absolute;left:40px;top:40px;width:320px;padding:20px;${card}}input{background:#fff;color:#000;border:1px solid #777}#said{background:#000;color:#fff}${css}</style><body><div id="card"><input id="q" aria-label="Find"> <span id="said">wait</span></div><script>document.getElementById('q').oninput=()=>{document.getElementById('said').textContent='done'}</script></body></html>`;
  const preview = async (css: string): Promise<CheckOutcome> =>
    (await trial({ then: page("background:#1e1b4b", css), now: page("background:#fff", css), fields: ["background"], file: { checks: [{ id: "find", steps: [{ op: "type", target: "#q", text: "a" }, { op: "expect", target: "#said", is: "text", value: "done" }] }] } })).r;

  test("the browser's own ring has a white line too, so it is still seen", async () => {
    const r = await preview("");
    assert.equal(r.verdict, "pass", JSON.stringify(r.problems, null, 1));
  });

  test("a ring of one dark colour is still told as hard to see", async () => {
    const r = await preview("#q:focus-visible{outline:2px solid #1e1b4b;outline-offset:2px}");
    assert.equal(r.verdict, "fail", JSON.stringify(r.problems, null, 1));
    assert.match(why(r, "readable"), /focus ring of input#q is hard to see/);
  });

  test("in a dark colour scheme the second line is dark, and a dark ring of the page's own stays hard to see", async () => {
    const r = await preview(":root{color-scheme:dark}#q:focus-visible{outline:auto 2px #1e1b4b;outline-offset:2px}");
    assert.equal(r.verdict, "fail", JSON.stringify(r.problems, null, 1));
    assert.match(why(r, "readable"), /focus ring of input#q is hard to see/);
  });
});
