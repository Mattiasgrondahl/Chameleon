// Identity, privacy and values that cannot be carried over.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { closeSharedBrowser } from "../src/capture.js";
import { BODY, card, cardFile, lab, PRESS, trial, why } from "./rewind-helpers.js";

after(closeSharedBrowser);

test("two parts with the same id: nothing is tried", async () => {
  const twice = card("", BODY, PRESS).replace("</body>", '<div id="card">two</div></body>');
  const { r } = await trial({ then: card("#card{background:#ffeecc}", BODY, PRESS), now: twice });
  assert.equal(r.verdict, "unknown");
  assert.match(r.headline, /matches 2 elements/);
});

test("the same id on another kind of part is blocked, a changed tag needs a yes", async () => {
  const then = card("#card{background:#ffeecc}", BODY, PRESS);
  const other = card("", BODY, PRESS).replace('<div id="card">', '<div id="card" role="dialog">');
  const blocked = await trial({ then, now: other, more: { rebind: true } });
  assert.equal(blocked.r.verdict, "unknown");
  assert.match(blocked.r.headline, /another kind of part/);
  const tag = card("", BODY, PRESS).replace('<div id="card">', '<section id="card">').replace("</div>", "</section>");
  const asked = await trial({ then, now: tag });
  assert.match(asked.r.headline, /it was <div>, now <section>.*--rebind/);
  assert.equal(asked.r.evidence.length, 1);
  const r = await asked.l.run({ op: "preview", from: asked.id, fields: ["background"], rebind: true });
  assert.equal(r.verdict, "pass", JSON.stringify(r.problems));
  assert.match(r.notes.join(" "), /because you said so/);
});

test("a look from another theme or state is not mixed in", async () => {
  const { l, id } = await trial({ then: card("#card{background:#ffeecc}", BODY, PRESS), now: card("", BODY, PRESS) });
  for (const [more, say] of [[{ colorScheme: "dark" }, /light theme/], [{ state: "closed" }, /state open/]] as const) {
    await l.write("component.json", cardFile(more));
    const r = await l.run({ op: "preview", from: id, fields: ["background"] });
    assert.equal(r.verdict, "unknown");
    assert.match(r.headline, say);
  }
});

test("values that cannot be carried over are named, not guessed", async () => {
  const cases: [string, string[], RegExp][] = [
    ["#card{background:linear-gradient(red,blue)}", ["background"], /picture or gradient/],
    ["#card{background:rgba(0,0,0,.5)}", ["background"], /partly see-through/],
    ["#card{border-radius:10%}", ["corners"], /share of the size/],
    ["#card{border-radius:20px/10px}", ["corners"], /two halves differ/],
    ["#card{border:0}", ["border"], /no border on that side/],
    ["#card{border-style:ridge}", ["border"], /ridge border/],
  ];
  await Promise.all(cases.map(async ([css, fields, say]) => {
    const l = await lab();
    await l.write("component.json", cardFile());
    await l.write("index.html", card(css, BODY, PRESS));
    const id = (await l.run({ op: "record" })).details.id;
    await l.write("index.html", card("#card{border-radius:7px;background:#aabbcc;border-color:#123456}", BODY, PRESS));
    const r = await l.run({ op: "preview", from: id, fields });
    assert.equal(r.verdict, "unknown", css);
    assert.match(r.headline, say, css);
  }));
});

test("nothing chosen, nothing different or nothing saved is said plainly", async () => {
  const { l, id, r } = await trial({ then: card("", BODY, PRESS) });
  assert.equal(r.verdict, "unknown");
  assert.match(r.headline, /already has these values/);
  await assert.rejects(l.run({ op: "preview", from: id }), /Say what to bring back/);
  await assert.rejects(l.run({ op: "preview", from: id, fields: ["width"] }), /cannot be brought back/);
  await assert.rejects(l.run({ op: "preview", fields: ["background"] }), /which saved look/);
  await assert.rejects(l.run({ op: "preview", from: "look-0009-00000000", fields: ["background"] }), /it is missing.*other looks are not affected/);
  const empty = await lab();
  await empty.write("component.json", cardFile());
  assert.match((await empty.run({ op: "history" })).headline, /No look .* saved yet.*cannot be recovered/);
});

test("a font or a file that did not load is not a sound base", async () => {
  const font = "@font-face{font-family:x;src:url(nope.woff2)}#card{font-family:x,sans-serif}";
  const l = await lab();
  await l.write("component.json", cardFile());
  await l.write("index.html", card(font, BODY, PRESS));
  await assert.rejects(l.run({ op: "record" }), /Not recorded, because the page was not drawn as it should be/);
  const { r } = await trial({ then: card("#card{background:#ffeecc}", BODY, PRESS), now: card(font, BODY, PRESS) });
  assert.equal(r.verdict, "unknown");
  assert.match(why(r, "page@600"), /not drawn as it should be/);
});

test("a part that is ignored as a whole cannot pass, and one that moves by itself is named", async () => {
  const then = card("#card{background:#ffeecc}", BODY, PRESS);
  const all = await trial({ then, now: card("", BODY, PRESS), file: { ignore: ["#card"] } });
  assert.equal(all.r.verdict, "unknown");
  const clock = "setInterval(()=>{document.getElementById('t').textContent=String(performance.now())},5);";
  const body = `${BODY}<i id="t">0</i>`;
  const moving = await trial({ then: card("#card{background:#ffeecc}", body, PRESS), now: card("", body, PRESS + ";" + clock) });
  assert.equal(moving.r.verdict, "unknown");
  assert.match(why(moving.r, "page@600"), /not the same twice.*i#t.*"ignore"/);
  const told = await trial({ then: card("#card{background:#ffeecc}", body, PRESS), now: card("#t{display:block;width:200px;height:20px;overflow:hidden}", body, PRESS + ";" + clock), file: { ignore: ["#t"] } });
  assert.equal(told.r.verdict, "pass", JSON.stringify(told.r.problems));
});

test("private parts are painted over in everything that is written", async () => {
  const l = await lab();
  const body = `${BODY}<p id="mail" style="background:#ff00ff;color:#ff00ff">someone@example.com</p><input type="password" aria-label="p" value="hunter2" style="background:#00ff00">`;
  await l.write("component.json", cardFile({ redact: ["#mail"] }));
  await l.write("index.html", card("#card{height:260px}", body, PRESS));
  const r = await l.run({ op: "record", label: "x" });
  assert.equal(r.details.paintedOver, 2);
  const folder = r.details.keptIn as string;
  const { loadImage } = await import("../src/compare.js");
  for (const f of [join(folder, "images", (await readdir(join(folder, "images")))[0]), join(l.ctx.outDir, "evidence", `${r.evidence[0]}.png`)]) {
    const img = await loadImage(f);
    for (let i = 0; i < img.data.length; i += 4) assert.ok(!(img.data[i + 1] < 20 && img.data[i] > 235 && img.data[i + 2] > 235) && !(img.data[i] < 20 && img.data[i + 1] > 235 && img.data[i + 2] < 20), "no pixel of a private part is left");
  }
  const saved = await readFile(join(folder, "records", (await readdir(join(folder, "records")))[0]), "utf8");
  assert.doesNotMatch(saved, /example\.com|hunter2|Hello/);
  await l.write("component.json", cardFile({ redact: ["#mial"] }));
  await assert.rejects(l.run({ op: "record" }), /#mial, which should be painted over, matches nothing/);
});

test("an embedded frame inside the part is not recorded unseen", async () => {
  const l = await lab();
  const body = `${BODY}<iframe id="fr" title="f" srcdoc="<p>secret</p>" width="100" height="50"></iframe>`;
  await l.write("component.json", cardFile());
  await l.write("index.html", card("", body, PRESS));
  await assert.rejects(l.run({ op: "record" }), /embedded frame lies in the component/);
  await l.write("component.json", cardFile({ redact: ["#fr"] }));
  assert.equal((await l.run({ op: "record" })).verdict, "pass");
});

test("a dry run saves nothing, and the same look is not saved twice", async () => {
  const l = await lab();
  await l.write("component.json", cardFile());
  await l.write("index.html", card("", BODY, PRESS));
  assert.match((await l.run({ op: "record", dry: true })).headline, /Nothing was saved/);
  assert.equal((await l.run({ op: "history" })).details.total, 0);
  const a = await l.run({ op: "record", label: "a" });
  const b = await l.run({ op: "record" });
  assert.equal(b.details.id, a.details.id);
  assert.equal(b.details.already, true);
  const c = await l.run({ op: "record", label: "b" });
  assert.notEqual(c.details.id, a.details.id, "another name is another look");
});

test("typing goes only into a text field of the part itself", async () => {
  const fields = '<input id="pw" type="password" aria-label="p"><input id="cc" autocomplete="cc-number" aria-label="c">';
  const page = card("", BODY + fields, PRESS).replace("</body>", '<input id="out" aria-label="o" style="position:absolute;top:300px"></body>');
  const say: [string, RegExp][] = [["#pw", /password fields/], ["#cc", /password, card or code/], ["#out", /not inside the component/], ["#go", /not a text field/]];
  await Promise.all(say.map(async ([target, m]) => {
    const { r } = await trial({ then: page.replace("#ddeeff", "#ffeecc"), now: page, file: { checks: [{ id: "press", steps: [{ op: "type", target, text: "x" }, { op: "expect", target: "#said", is: "text", value: "done" }] }] } });
    assert.equal(r.verdict, "unknown");
    assert.match(why(r, "works-press"), m);
  }));
});

test("only pages on this computer are opened", async () => {
  const l = await lab();
  await l.write("component.json", cardFile({ url: "https://example.com/" }));
  await assert.rejects(l.run({ op: "record" }), /local pages only/);
});

test("text in a saved name or a page cannot become part of the timeline's code", async () => {
  const l = await lab();
  await l.write("component.json", cardFile());
  await l.write("index.html", card("", BODY, PRESS).replace('id="card"', 'id="card" aria-label="</script><script>alert(1)</script>"'));
  await l.run({ op: "record", label: "</script><img src=x onerror=alert(1)>" });
  await l.run({ op: "history" });
  const html = await readFile(join(l.ctx.outDir, "rewind.html"), "utf8");
  assert.equal((html.match(/<script/g) ?? []).length, 2);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /default-src 'none'/);
});

test("a settings panel keeps its newer switch: other markup, other names, same path", async () => {
  const page = (css: string, more: string, script: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><style>body{margin:0;background:#eef1f4;font:16px sans-serif}form{margin:30px;padding:24px;width:min(360px,80vw);${css}}label{display:block;margin:12px 0}.side{position:absolute;right:20px;top:30px;width:100px;height:80px;background:#d0d7de}</style><body><form id="prefs"><fieldset style="border:0;padding:0;margin:0"><legend>Sound</legend><label><input type="checkbox" id="music"> Music</label>${more}</fieldset></form><aside class="side">Help</aside><script>${script}</script></body></html>`;
  const script = "document.getElementById('quiet').onchange=(e)=>{document.getElementById('state').textContent=e.target.checked?'Quiet at night':'Always on'}";
  const more = '<label><input type="checkbox" id="quiet"> Quiet hours</label><output id="state">Always on</output>';
  const l = await lab();
  await l.write("component.json", JSON.stringify({ version: 1, component: "sound-prefs", url: "settings.html", target: "#prefs", viewport: { width: 700, height: 420 }, widths: [500], state: "settings", keep: [".side"], checks: [{ id: "quiet-hours", steps: [{ op: "focus", target: "#quiet" }, { op: "key", key: "Space" }, { op: "expect", target: "#quiet", is: "state", name: "checked", value: "true" }, { op: "expect", target: "#state", is: "text", value: "Quiet at night" }] }] }));
  await l.write("settings.html", page("background:#fff4d6;border:2px solid #b98900;border-radius:16px", "", ""));
  const id = (await l.run({ op: "record", label: "Warm" })).details.id;
  const now = page("background:#ffffff;border:2px solid #57606a;border-radius:2px", more, script);
  await l.write("settings.html", now);
  const files = await l.manifest();
  const r = await l.run({ op: "preview", from: id, fields: ["background", "border"] });
  assert.equal(r.verdict, "pass", JSON.stringify(r.problems));
  assert.equal((r.details.stays as Record<string, unknown>)["border-top-left-radius"], 2);
  assert.equal(await l.manifest(), files);
  await l.write("edited.html", now.replace("background:#ffffff;border:2px solid #57606a", "background:#fff4d6;border:2px solid #b98900"));
  assert.equal((await l.run({ op: "verify", plan: r.details.plan, url: "edited.html" })).details.status, "verified-after-edit");
});
