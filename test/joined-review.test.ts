// What a review of joined changes found: each case here gave a wrong answer once.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { capturePage, closeSharedBrowser } from "../src/capture.js";
import { inspectMotion, motionSchema } from "../src/checks/motion.js";
import { layoutProblems, onPage, type CheckContext } from "../src/checks/page.js";
import { runCheck, turnOf } from "../src/checks/run.js";
import { specFrom } from "../src/front/cli.js";
import { swapContent } from "../src/lab/content.js";
import { runInspection } from "../src/inspect.js";

const store = (process.env.DESIGN_INSPECTOR_REWIND_DIR = mkdtempSync(join(tmpdir(), "di-joined-store-")));
const dirs: string[] = [store];
after(async () => {
  await closeSharedBrowser();
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 4 });
});
const opts = { timeout: 300_000 };
async function page(html: string): Promise<{ dir: string; url: string; ctx: CheckContext }> {
  const dir = await mkdtemp(join(tmpdir(), "di-joined-"));
  dirs.push(dir);
  await writeFile(join(dir, "page.html"), `<!doctype html><meta charset="utf-8">${html}`);
  return { dir, url: pathToFileURL(join(dir, "page.html")).href, ctx: { baseDir: dir, outDir: join(dir, ".out"), readPath: (p) => join(dir, p), pageUrl: (u) => u, reuseBrowser: true } };
}
const shot = (url: string, more: Record<string, unknown> = {}) => capturePage({ url, width: 400, height: 300, reuseBrowser: true, ...more });

test("a page that wants WebRTC is not blamed for what is switched off here", opts, async () => {
  const guard = { allowHttpRequest: () => true };
  const looks = await page(`<p id="p"></p><script>p.textContent = "RTCPeerConnection" in window ? "call" : "not supported"</script>`);
  const a = await shot(looks.url, guard);
  assert.ok(a.elements.some((e) => e.text === "call"));
  assert.deepEqual(a.warnings, []);
  const said = /^The page tried to use "?RTCPeerConnection"?, which is switched off here .* not a mistake of the page\.$/;
  // In a frame as well, and never as an error of the page.
  for (const html of ["<p>Hi</p><script>new RTCPeerConnection()</script>", '<p>Hi</p><iframe srcdoc="<script>try { new RTCPeerConnection() } catch {}</script>"></iframe>']) {
    const { warnings } = await shot((await page(html)).url, guard);
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0], said);
  }
  // What connects to nothing works, what a page looks at is there, and the real one cannot be reached.
  const asks = await page(`<p id="p">loading</p><script>(async () => {
    await RTCPeerConnection.generateCertificate({ name: "ECDSA", namedCurve: "P-256" });
    const real = [RTCPeerConnection.prototype.constructor, Object.getPrototypeOf(RTCPeerConnection), webkitRTCPeerConnection].filter((c) => { try { new c(); return c !== Function.prototype; } catch { return false; } });
    p.textContent = ["addTrack" in RTCPeerConnection.prototype ? "call" : "none", real.length].join(" ");
  })()</script>`);
  const c = await shot(asks.url, guard);
  assert.ok(c.elements.some((e) => e.text === "call 0"), JSON.stringify(c.elements.map((e) => e.text)));
  assert.ok(!c.warnings.some((w) => w.includes("JavaScript error")), c.warnings.join("\n"));
});

test("a value is only said to lose as a rule when it does", opts, async () => {
  const { url } = await page('<style>main #b{width:100px}</style><main><div id="a">x</div><div id="b" style="transition:opacity 1s">y</div></main>');
  const of = async (...css: [string, string, string][]) => (await shot(url, { overrides: css.map(([selector, property, value]) => ({ selector, property, value })) })).applied!;
  // padding-left is written after padding, so it wins there as well.
  assert.deepEqual((await of(["#a", "padding", "10px"], ["#a", "padding-left", "30px"])).map((x) => [x.after, x.plain]), [["10px", undefined], ["30px", undefined]]);
  assert.deepEqual((await of(["#b", "width", "50px"])).map((x) => [x.after, x.plain]), [["50px", "100px"]]);
  // A transition can be tried too, and what the page had is not put back over it.
  assert.deepEqual((await of(["#b", "transition-duration", "3s"])).map((x) => x.after), ["3s"]);
  // The change itself holds a stronger line: that is not the doing of the page.
  assert.deepEqual((await of(["#a", "width", "100px"], ["main > div:first-child", "width", "200px"])).map((x) => [x.after, x.plain, x.own]), [["100px", undefined, undefined], ["200px", "100px", true]]);
});

test("reading a value as a rule does not change which element is the last", opts, async () => {
  const { url } = await page("<style>body>section:not(:last-child){margin-bottom:40px}</style><section>One</section><section class=\"f\">Two</section>");
  const of = async (...css: [string, string, string][]) => (await shot(url, { overrides: css.map(([selector, property, value]) => ({ selector, property, value })) })).applied!;
  assert.deepEqual((await of(["section:last-child", "padding-top", "20px"], [".f", "margin-bottom", "8px"])).map((x) => [x.after, x.plain]), [["20px", undefined], ["8px", undefined]]);
});

test("words cut off entirely are found next to a decoration that reaches further", opts, async () => {
  const problems = async (inner: string) => {
    const { ctx } = await page(`<style>*{box-sizing:border-box}body,h1,p{margin:0}#hero{position:relative;overflow:hidden;width:300px;height:100px}h1{height:100px;font-size:20px}i{position:absolute;left:0;bottom:-120px;width:200px;height:150px;background:#cdf}</style><div id="hero"><h1>Title</h1>${inner}<i></i></div>`);
    let out: string[] = [];
    await onPage(ctx, { url: "page.html", width: 800, height: 400 }, 30_000, false, async (s) => {
      const c = await s.capture({ layout: true });
      out = layoutProblems(c.elements, c.overflowX, 800).map((p) => p.key);
    });
    return out;
  };
  assert.deepEqual(await problems("<p>All of this text</p><button>Buy now</button>"), ["cut-off|#hero"]);
  assert.deepEqual(await problems(""), []);
  // Hidden on purpose, placed against the window, or cut off by a smaller box already.
  assert.deepEqual(await problems('<p style="opacity:0">Shown on hover</p>'), []);
  assert.deepEqual(await problems('<div style="position:fixed;left:0;bottom:0">Cookies</div>'), []);
  assert.deepEqual(await problems('<div style="position:absolute;left:0;top:10px;height:30px;overflow:hidden"><p>One</p><p>Two</p><p>Three</p></div>'), ["cut-off|#hero > div"]);
  // The words of a component count, and so do those after a great many boxes.
  assert.deepEqual(await problems('<x-a></x-a><script>document.querySelector("x-a").attachShadow({ mode: "open" }).innerHTML = "<p>Lost words</p>"</script>'), ["cut-off|#hero"]);
  assert.deepEqual(await problems(`<div style="height:0;overflow:hidden">${"<b></b>".repeat(2100)}</div><p>Lost words</p>`), ["cut-off|#hero"]);
  // A line as high as its letters fits.
  assert.deepEqual(await problems("<style>#hero h1{font-size:100px;line-height:1}</style>"), []);
});

test("lines that run from right to left leave their box on the left", opts, async () => {
  const problems = async (inner: string) => {
    const { ctx } = await page(`<style>body{margin:0 0 0 500px}#c{position:relative;overflow:hidden;width:300px;height:100px}i{position:absolute;top:0;width:450px;height:50px;background:#cdf}span{flex:none;width:300px}</style><div id="c" dir="rtl">${inner}</div>`);
    let out: string[] = [];
    await onPage(ctx, { url: "page.html", width: 1400, height: 400 }, 30_000, false, async (s) => {
      out = layoutProblems((await s.capture({ layout: true })).elements, 0, 1400).map((p) => p.key);
    });
    return out;
  };
  assert.deepEqual(await problems('<h2>Title</h2><i style="left:-200px"></i>'), []);
  assert.deepEqual(await problems('<div style="display:flex;width:600px"><span>a</span><span>Lost words</span></div><i style="right:-400px"></i>'), ["cut-off|#c"]);
});

test("a longer label grows by its words, not by the indentation of the source", opts, async () => {
  const { ctx } = await page('<div id="box"><b class="t">Save</b><b class="t">\n          Save\n   </b></div>');
  await onPage(ctx, { url: "page.html", width: 400, height: 200 }, 30_000, false, async (s) => {
    assert.equal(await swapContent(s, "#box", { text: [".t"] } as never, "localized"), 2);
    const [a, b] = (await s.page.evaluate("[...document.querySelectorAll('.t')].map((e) => e.innerText.trim())")) as string[];
    assert.equal(a, b);
  });
  const two = await page('<p id="box" class="t">Shop by <b>brand</b></p>');
  await onPage(two.ctx, { url: "page.html", width: 400, height: 200 }, 30_000, false, async (s) => {
    await swapContent(s, "#box", { text: [".t"] } as never, "localized");
    assert.match((await s.page.evaluate("document.querySelector('#box').innerText")) as string, / brand$/);
  });
});

test("a fixed button is not said to be cut off by a box around it", opts, async () => {
  const { ctx } = await page('<style>.wrap{height:100px;overflow:hidden;width:300px}#help{position:fixed;left:40px;top:300px}</style><div class="wrap"><p>hello</p><button id="help">Help</button></div>');
  const r = await runCheck(ctx, "why", { url: "page.html", selector: "#help" });
  assert.match(r.headline, /^#help is at 40, 300 on the screen/);
});

test("a picture is cut off by the box it is placed against, like any other element", opts, async () => {
  const { ctx } = await page('<style>#card{position:relative;overflow:hidden;width:200px;height:100px}#ic{position:absolute;left:170px;top:0;width:60px;height:60px}</style><div id="card"><svg id="ic" viewBox="0 0 6 6"><rect width="6" height="6"/></svg></div>');
  assert.match((await runCheck(ctx, "why", { url: "page.html", selector: "#ic" })).headline, /^#ic is cut off: it reaches 30 px past the right edge of #card/);
  // A page that is moved holds its fixed boxes itself.
  const moved = await page('<style>body{margin:40px;width:200px;transform:translateZ(0)}#d{position:fixed;left:70px;top:0;width:60px}</style><p>x</p><div id="d">d</div>');
  assert.doesNotMatch(JSON.stringify(await runCheck(moved.ctx, "why", { url: "page.html", selector: "#d" })), /fixed to the window/);
});

test("a preview names the window in which the value loses", opts, async () => {
  const { ctx } = await page("<style>body{margin:0}.card{max-width:300px;height:80px;background:#246}@media(max-width:600px){main .card{max-width:200px}}</style><main><div class=\"card\"></div></main>");
  const r = await runCheck(ctx, "preview", { url: "page.html", selector: ".card", widths: [1280, 390], tries: [[{ selector: ".card", property: "max-width", value: "350px" }]] });
  assert.match(r.headline, /Written as shown, \.card \{ max-width: 350px \} would change nothing at 390 px: a stronger rule wins there\./);
});

test("a name that is a part and a saved check: options and --save still mean the part", async () => {
  const { dir } = await page("<p>x</p>");
  await mkdir(join(dir, "design-checks", "recipes"), { recursive: true });
  const part = (more: object) => writeFile(join(dir, "design-checks", "card.json"), JSON.stringify({ version: 1, component: "card", url: "page.html", target: "p", viewport: { width: 800, height: 400 }, ...more }));
  await part({});
  await writeFile(join(dir, "design-checks", "recipes", "card.json"), JSON.stringify({ version: 1, name: "card", task: "check", targetKey: "card", sweep: true }));
  const names = (kind: "auto" | "chaos", values: Record<string, unknown>) => { const s = specFrom(kind, ["card"], values, dir); return [s.part, s.recipe]; };
  assert.deepEqual(names("chaos", {}), [undefined, "card"]);
  assert.deepEqual(names("auto", {}), [undefined, "card"]);
  assert.deepEqual(names("chaos", { with: ["long-label"] }), ["card", undefined]);
  assert.deepEqual(names("auto", { save: "card" }), ["card", undefined]);
  await part({ play: { states: { open: [{ op: "click", target: "p" }] } } });
  assert.deepEqual(names("chaos", {}), ["card", undefined]);
});

test("a width that is wrong by itself is not a side effect of a missing item", opts, async () => {
  const html = (p: string, w: number) => `<style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/24px Arial}p{margin:0}.c{display:flex;flex-direction:column;align-items:flex-start;gap:12px;padding:20px;width:400px}button{width:${w}px;height:40px;background:#25d;color:#fff;border:0}</style><div class="c"><p>Account settings</p>${p}<button>Save</button></div>`;
  const good = await page(html("<p>Choose how we contact you about orders</p>", 120));
  await writeFile(join(good.dir, "design.png"), (await shot(good.url, { width: 600, height: 400 })).screenshot);
  await writeFile(join(good.dir, "page.html"), `<!doctype html><meta charset="utf-8">${html("", 200)}`);
  const found = (await runInspection({ reference: join(good.dir, "design.png"), url: good.url, baseDir: good.dir, outDir: join(good.dir, "out"), allowFileUrl: () => true })).result.findings;
  const width = found.find((f) => f.element?.includes("button") && f.property === "width");
  assert.ok(width && width.severity !== "low", JSON.stringify(found));
});

test("nor is one in a row that has room for all of them", opts, async () => {
  const html = (middle: string, w: number) => `<style>*{box-sizing:border-box}body{margin:0;background:#fff;font:16px/24px Arial}.c{display:flex;gap:20px;padding:20px;width:560px}button{margin-left:auto;width:${w}px;height:40px;background:#25d;color:#fff;border:0}</style><div class="c"><span>Orders</span>${middle}<button>Save</button></div>`;
  const good = await page(html("<span>Settings</span>", 120));
  await writeFile(join(good.dir, "design.png"), (await shot(good.url, { width: 700, height: 300 })).screenshot);
  await writeFile(join(good.dir, "page.html"), `<!doctype html><meta charset="utf-8">${html("", 200)}`);
  const found = (await runInspection({ reference: join(good.dir, "design.png"), url: good.url, baseDir: good.dir, outDir: join(good.dir, "out"), allowFileUrl: () => true })).result.findings;
  const width = found.find((f) => f.element?.includes("button") && f.property === "width");
  assert.ok(width && width.severity !== "low", JSON.stringify(found));
});

test("a moment without a shape is not put down to the samples", async () => {
  const clip = (seen: boolean) => ({ points: [0, 50, 100].map((t) => ({ t, box: t === 50 && !seen ? null : { x: t, y: 0, width: 10, height: 10 } })) });
  const spec = motionSchema.safeParse({ version: 1, reference: clip(true), current: clip(false) });
  if (!spec.success) return assert.fail(JSON.stringify(spec.error.issues));
  const dir = await mkdtemp(join(tmpdir(), "di-joined-"));
  dirs.push(dir);
  const r = await inspectMotion({ baseDir: dir, outDir: dir, readPath: (p: string) => p, pageUrl: (u: string) => u } as never, spec.data);
  assert.match(JSON.stringify(r), /the shape was not seen there, or the samples are more than/);
});

test("the turn of a report folder moves when its name is taken in the shared folder", async () => {
  const out = join(tmpdir(), `di-turn-${process.pid}`);
  const usual = await turnOf(out);
  assert.ok(usual.startsWith(tmpdir()));
  await rm(usual, { recursive: true });
  await writeFile(usual, "not a folder");
  try {
    assert.ok((await turnOf(out)).startsWith(join(homedir(), ".cache", "design-inspector")));
  } finally {
    await rm(usual);
  }
  if (process.platform === "win32") assert.equal(await turnOf(out.toUpperCase()), await turnOf(out));
});

test("a wrong field name is answered with the names there are", async () => {
  const { ctx } = await page("<p>x</p>");
  await assert.rejects(runCheck(ctx, "auto", { url: "page.html", design: "a.png" }), /Unrecognized key: "design"\. It takes: .*\bimage/);
});

test("help, menu and doctor start without the browser and the picture library", async () => {
  const seen = new Set<string>();
  const packages = new Set<string>();
  const walk = async (file: string): Promise<void> => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = await readFile(file, "utf8");
    for (const [, from] of text.matchAll(/^(?:import|export)(?! type)[^;]*? from "([^"]+)"/gm)) {
      if (from.startsWith(".")) await walk(join(dirname(file), from.replace(/\.js$/, ".ts")));
      else packages.add(from);
    }
  };
  for (const f of ["cli.ts", "front/menu.ts", "doctor.ts"]) await walk(join("src", f));
  assert.ok(seen.size > 8);
  assert.deepEqual([...packages].filter((p) => !p.startsWith("node:")), ["zod"]);
});

test("what a missing item explains is its share, and no more", opts, async () => {
  const box = (css: string, items: string[]) => `<style>.r{width:620px;margin:20px;${css}}.r>div{box-sizing:border-box;height:60px;padding:8px;white-space:nowrap;overflow:hidden;color:#fff}.r>div:nth-child(1){background:#c33}.r>div:nth-child(2){background:#373}.r>div:nth-child(3){background:#36c}.r>div:nth-child(4){background:#960}</style><div class="r">${items.join("")}</div>`;
  const item = (text: string, css = "") => `<div style="${css}">${text}</div>`;
  const named = (n: number, css = "") => ["Alpha", "Bravo", "Charlie", "Delta"].slice(0, n).map((t) => item(t, css));
  const fixed = "width:100px;flex:none";
  const tracks = "display:grid;grid-template-columns:200px 200px 200px;gap:10px;justify-items:start";
  // The severity of the first item's width.
  const first = async (design: string, now: string) => {
    const p = await page(design);
    await writeFile(join(p.dir, "design.png"), (await shot(p.url, { width: 700, height: 200 })).screenshot);
    await writeFile(join(p.dir, "page.html"), `<!doctype html><meta charset="utf-8">${now}`);
    const found = (await runInspection({ reference: join(p.dir, "design.png"), url: p.url, baseDir: p.dir, outDir: join(p.dir, "out"), allowFileUrl: () => true })).result.findings;
    return found.find((f) => f.property === "width" && f.element?.endsWith(":nth-of-type(1)"))?.severity ?? "none";
  };
  // Wrong by itself.
  assert.equal(await first(box(tracks, [item("Alpha", "width:140px"), item("Bravo", "width:200px"), item("Charlie", "width:200px")]), box(tracks, [item("Alpha", "width:200px"), item("Bravo", "width:200px")])), "high");
  const grow = (most: number, n: number) => box("display:flex;gap:10px", [item("Alpha", `flex:1;max-width:${most}px`), ...["Bravo", "Charlie", "Delta"].slice(0, n).map((t) => item(t, fixed))]);
  assert.equal(await first(grow(140, 3), grow(240, 2)), "high");
  // Only wider because one is missing.
  const shares = (css: string, one: string) => first(box(css, named(4, one)), box(css, named(3, one)));
  for (const [css, one] of [["display:flex;gap:10px", "flex:1"], ["display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(100px,1fr))", ""], ["display:flex", "width:150px;margin:0 20px"]]) {
    assert.ok(["low", "none"].includes(await shares(css, one)), css);
  }
});

test("one of the items that share a row is missing or too many: that is said, at its place, and not a narrower row", opts, async () => {
  const card = (name: string) => `<div class="card"><b>${name}</b><p>${name} plan for small teams</p></div>`;
  const row = (names: string[], css = "display:flex;gap:16px") => `<style>*{box-sizing:border-box}body{margin:0;font:14px/20px Arial;background:#f4f5f7}.r{margin:20px;${css}}.card{flex:1;height:120px;padding:16px;border:1px solid #ccc;border-radius:8px;background:#fff;color:#222}p{margin:8px 0}</style><div class="r">${names.map(card).join("")}</div>`;
  const read = async (design: string, now: string) => {
    const p = await page(design);
    await writeFile(join(p.dir, "design.png"), (await shot(p.url, { width: 700, height: 200 })).screenshot);
    await writeFile(join(p.dir, "page.html"), `<!doctype html><meta charset="utf-8">${now}`);
    return (await runInspection({ reference: join(p.dir, "design.png"), url: p.url, baseDir: p.dir, outDir: join(p.dir, "out"), allowFileUrl: () => true })).result.findings.filter((f) => f.severity !== "low");
  };
  const all = ["Free", "Team", "Business", "Global"];
  for (const [gone, place] of [["Global", /4 items, each about 153px wide: one more after the last one/], ["Team", /one more before div\.card:nth-of-type\(2\)/], ["Free", /one more before .*div\.card:nth-of-type\(1\)/]] as const) {
    const found = await read(row(all), row(all.filter((n) => n !== gone)));
    assert.deepEqual(found.map((f) => [f.category, f.element]), [["missing-element", "div.r"]], gone);
    assert.match(found[0].expected, place);
  }
  // And the other way round: one too many.
  const more = await read(row(["Free", "Business", "Global"]), row(all));
  assert.deepEqual(more.map((f) => [f.category, f.element]), [["unexpected-element", "div.card:nth-of-type(2)"]]);
  assert.match(more[0].actual, /^4 items; div\.card:nth-of-type\(2\) is one too many, so each is 56px narrower$/);
  // The same width of every card, for another reason.
  const three = all.slice(1);
  for (const [css, category] of [["display:flex;gap:16px;max-width:480px", "size"], ["display:flex;gap:40px", "spacing"]] as const) {
    const found = await read(row(three, css), row(three));
    // Alone: text that wraps because its card is narrower is no mistake of its own.
    assert.deepEqual(found.map((f) => f.category), [category], css);
  }
  // A word that is another one still is.
  const word = await read(row(three, "display:flex;gap:16px;max-width:480px").replace("<b>Global", "<b>Export"), row(three));
  assert.deepEqual(word.map((f) => [f.category, f.element?.split(" > ").pop()]), [["size", "div.r"], ["content", "b"]]);
});
