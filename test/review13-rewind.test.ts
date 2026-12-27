// Everyday components that a preview refused, or passed although something vanished: clipped lists,
// panels that close, dropdowns and icons, files from outside, outlined fields, tall parts and fades.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { BODY, card, PRESS, trial, why } from "./rewind-helpers.js";

after(closeSharedBrowser);

const SAFE = '<button id="go" type="button" style="background:#fff;color:#000">Go</button><span id="said" style="color:#fff;background:#000">wait</span>';
const go = { id: "go", steps: [{ op: "click", target: "#go" }, { op: "expect", target: "#said", is: "text", value: "done" }] };
const all = (r: unknown) => JSON.stringify(r, null, 1);
const colours = (from: string, now: string, body: string, css = "", file?: Record<string, unknown>, js = "") => {
  const page = (c: string) => card(`${css}#card{background:${c}}`, SAFE + body, `${PRESS};${js}`);
  return trial({ then: page(from), now: page(now), ...(file ? { file } : {}) });
};
const corners = (from: number, now: number, body: string, css = "", file?: Record<string, unknown>) => {
  const page = (r: number) => card(`#card{background:#fff;border-radius:${r}px}${css}`, body, PRESS);
  return trial({ then: page(from), now: page(now), fields: ["corners"], ...(file ? { file } : {}) });
};

describe("a rounder corner", { concurrency: 3 }, () => {
  const list = "#card{overflow:hidden;padding:0;border:1px solid #cbd5e1}.r{display:block;width:100%;padding:16px 20px;border:0;background:transparent;text-align:left}";
  const rows = '<button class="r" id="go" type="button">Delivery times</button><button class="r" type="button">Returns</button><div class="r"><span id="said">wait</span></div>';
  test("rounds the rows of a clipped list with it", async () => {
    const { r } = await corners(12, 0, rows, list);
    assert.equal(r.verdict, "pass", all(r));
  });
  test("still may not cut into a button that lies in it", async () => {
    const { r } = await corners(28, 0, `<button id="x" type="button" style="position:absolute;left:3px;top:3px;width:24px;height:24px;border:1px solid #334155;padding:0">x</button>${BODY}`, "#card{overflow:hidden;position:relative;padding:40px}");
    assert.equal(r.verdict, "fail", all(r));
    assert.match(why(r, "readable"), /cuts into button#x/);
  });
  test("is seen on a part taller than the window, by scrolling to it", async () => {
    const { r } = await corners(14, 0, BODY + Array.from({ length: 40 }, (_, i) => `<p>Line ${i + 1}</p>`).join(""));
    assert.equal(r.verdict, "pass", all(r));
  });
});

describe("a check that closes or removes the part", { concurrency: 3 }, () => {
  const close = (js: string) => ({ body: '<button id="no" type="button" style="background:#fff;color:#000">Cancel</button>', js: `document.getElementById('no').onclick=()=>{const c=document.getElementById('card');${js}}` });
  const file = { checks: [go, { id: "cancel", steps: [{ op: "click", target: "#no" }, { op: "expect", target: "#card", is: "hidden" }] }] };
  for (const [name, js] of [["hides it", "c.hidden=true"], ["takes it away", "c.remove()"], ["fades it out first", "c.style.transition='opacity .2s';c.style.opacity=0;c.addEventListener('transitionend',()=>{c.hidden=true})"]] as const) {
    test(`${name}: judged by what it expects`, async () => {
      const c = close(js);
      const { r } = await colours("#dbeafe", "#ffffff", c.body, "#card[hidden]{display:none}", file, c.js);
      assert.equal(r.verdict, "pass", all(r));
    });
  }
  test("and what differs beside it is still told", async () => {
    const js = "document.getElementById('no').onclick=()=>{const c=document.getElementById('card'),blue=getComputedStyle(c).backgroundColor==='rgb(219, 234, 254)';c.remove();if(blue)document.body.append('Leftover words')}";
    const { r } = await colours("#dbeafe", "#ffffff", close("").body, "", file, js);
    assert.equal(r.verdict, "fail", all(r));
  });
});

describe("what gets hard to see", { concurrency: 3 }, () => {
  const lost: Record<string, string> = {
    "the words of a dropdown": '<select id="s" style="background:transparent;border:0;color:#64748b;appearance:none"><option>Newest first</option></select>',
    "an empty date field": '<input id="d" type="date" style="background:transparent;border:0;color:#64748b">',
    "a line icon": '<svg id="i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="2"><path d="M4 4l16 16M20 4L4 20"/></svg>',
  };
  for (const [name, body] of Object.entries(lost)) test(name, async () => {
    const { r } = await colours("#475569", "#ffffff", body);
    assert.equal(r.verdict, "fail", all(r));
    assert.match(why(r, "readable"), /hard to see/);
  });
  test("an icon that was pale before is not what a preview breaks", async () => {
    const { r } = await colours("#f1f5f9", "#ffffff", '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2"><path d="M4 4l16 16"/></svg>');
    assert.equal(r.verdict, "pass", all(r));
  });

  const field = (css: string) => `<input id="em" value="Ada" style="background:#fff;border:0;padding:8px;${css}">`;
  for (const [name, css] of [["a ring", "box-shadow:inset 0 0 0 1px #6b7280"], ["an outline", "outline:1px solid #6b7280"], ["a line under it", "border-bottom:2px solid #374151"]] as const) {
    test(`a field is still told by ${name}`, async () => {
      const { r } = await colours("#ffffff", "#f3f4f6", field(css));
      assert.equal(r.verdict, "pass", all(r));
    });
  }
  test("a field with nothing around it is not", async () => assert.equal((await colours("#ffffff", "#e5e7eb", field(""))).r.verdict, "fail"));

  test("a placeholder mixed from the text colour follows it where the text may", async () => {
    const page = (c: string) => card(`#card{background:#fff;color:${c}}#q{color:inherit}#q::placeholder{color:color-mix(in oklab,currentcolor 60%,transparent)}`, `<p>Orders of today</p>${SAFE}<input id="q" placeholder="Search">`, PRESS);
    const { r } = await trial({ then: page("#1e293b"), now: page("#7c2d12"), fields: ["text"], file: { mayInherit: ["#card *"] } });
    assert.equal(r.verdict, "pass", all(r));
  });
});

describe("files that do not load", { concurrency: 3 }, () => {
  const fine: Record<string, string> = {
    "a font style sheet from outside": '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
    "statistics from outside": '<script async src="https://stats.invalid/s.js"></script>',
    "data the page asks for": "<script>fetch('https://api.invalid/me').catch(()=>{})</script>",
    "an icon for the tab": '<link rel="icon" href="missing.ico">',
  };
  for (const [name, tag] of Object.entries(fine)) test(`${name} stops nothing and is said`, async () => {
    const { r } = await colours("#dbeafe", "#ffffff", tag);
    assert.equal(r.verdict, "pass", all(r));
    if (!/tab/.test(name)) assert.match(all(r), /Compared without what did not load/);
  });
  for (const [name, tag] of [["a style sheet", '<link rel="stylesheet" href="https://cdn.invalid/bootstrap.css">'], ["a script the page waits for", '<script src="https://cdn.invalid/vue.js"></script>']] as const) {
    test(`${name} from outside does, without advice that cannot help`, async () => {
      await assert.rejects(colours("#dbeafe", "#ffffff", tag), (e: Error) => /cdn\.invalid is missing.*local copy/.test(e.message) && !/ALLOW_HOSTS/.test(e.message));
    });
  }
  test("a picture of the page's own does too", async () => {
    await assert.rejects(colours("#dbeafe", "#ffffff", '<img src="gone.png" width="40" height="40">'), /did not load/);
  });
});
