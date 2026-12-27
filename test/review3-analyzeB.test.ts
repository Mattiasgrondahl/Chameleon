import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import pixelmatch from "pixelmatch";
import sharp from "sharp";
import { analyzeElements } from "../src/analyze.js";
import { capturePage, closeSharedBrowser, launchBrowser } from "../src/capture.js";
import { compareImages, loadImage } from "../src/compare.js";
import type { CompareResult, Finding } from "../src/types.js";

// Text and false-positive heuristics fixed in review round 3 (lane analyzeB). Each test must stay fixed.
let available = false;
let dir = "";
let counter = 0;

before(async () => {
  try {
    await (await launchBrowser()).close();
    available = true;
  } catch (err) {
    // On CI a missing browser is a broken setup, not a reason to skip half the suite.
    if (process.env.CI && process.env.CI !== "false") throw err;
    return;
  }
  dir = await mkdtemp(join(tmpdir(), "di-review3-analyzeB-"));
});
after(async () => {
  await closeSharedBrowser();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const BASE = "body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif}";
async function page(css: string, body: string): Promise<string> {
  const file = join(dir, `p${counter++}.html`);
  await writeFile(file, `<!doctype html><meta charset="utf-8"><style>${BASE}${css}</style>${body}`);
  return pathToFileURL(file).href;
}

async function run(refCss: string, curCss: string, refBody: string, curBody = refBody, size = { width: 900, height: 700 }): Promise<CompareResult> {
  const ref = await capturePage({ url: await page(refCss, refBody), ...size, dom: false });
  const cur = await capturePage({ url: await page(curCss, curBody), ...size });
  return compareImages(await loadImage(ref.screenshot), await loadImage(cur.screenshot), { elements: cur.elements });
}
const important = (r: { findings: Finding[] }): Finding[] => r.findings.filter((f) => f.severity !== "low");
const show = (f: Finding[]) => JSON.stringify(f.map((x) => `${x.severity} ${x.category} ${x.element} ${x.property ?? ""} ${x.expected} | ${x.actual}`));
/** A border-radius finding must never suggest the radius the element already has. */
const noOpRadius = (f: Finding[]) =>
  f.filter((x) => x.category === "border-radius" && x.expected.match(/\d+/)?.[0] === x.actual.match(/\d+/)?.[0]);

// #8 and #11: a lossy reference of the very same page. analyzeElements is fed the raw JPEG against
// the PNG (no matching compression), so the noise is as strong as it gets.
test("JPEG noise in a zebra table gives no padding, position or radius findings for unchanged cells", async (t) => {
  if (!available) return t.skip("no browser");
  const rows = ["Ada Lovelace", "Alan Turing", "Grace Hopper", "Linus T.", "Margaret H.", "Ken T."];
  for (const stripe of ["#fafafa", "#f5f5f5", "#f0f4ff"]) {
    const css = `body{color:#1f2937}table{border-collapse:collapse;margin:32px;width:600px;font-size:14px}td{padding:10px 12px;border-bottom:1px solid #f3f4f6}tr:nth-child(even) td{background:${stripe}}`;
    const body = "<table>" + rows.map((c, i) => `<tr><td>INV-00${i + 1}</td><td>${c}</td><td>$${i}0.00</td></tr>`).join("") + "</table>";
    const cap = await capturePage({ url: await page(css, body), width: 800, height: 400 });
    const cur = await loadImage(cap.screenshot);
    for (const quality of [85, 75]) {
      const ref = await loadImage(await sharp(cap.screenshot).jpeg({ quality, chromaSubsampling: "4:4:4" }).toBuffer());
      const out = Buffer.alloc(cur.width * cur.height * 4);
      pixelmatch(ref.data, cur.data, out, cur.width, cur.height, { threshold: 0.1, includeAA: false, diffColor: [255, 0, 0] });
      const diffMask = new Uint8Array(cur.width * cur.height);
      for (let i = 0; i < diffMask.length; i++) if (out[i * 4] === 255 && out[i * 4 + 1] === 0 && out[i * 4 + 2] === 0) diffMask[i] = 1;
      const r = analyzeElements({ ref: ref.data, cur: cur.data, width: cur.width, height: cur.height, diffMask, regions: [], elements: cap.elements });
      const f = important(r);
      assert.deepEqual(f, [], `${stripe} q${quality}: ${show(f)}`);
      assert.deepEqual(noOpRadius(r.findings), [], show(r.findings));
    }
  }
});

// The same guard must keep a real edge change of a box whose content stayed in place.
test("a padding-bottom change of a card whose text did not move is still reported", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (p: number) => `.card{position:absolute;left:60px;top:60px;width:300px;padding:16px 16px ${p}px;background:#eef2ff;border-radius:8px}.card p{margin:0;font-size:15px}`;
  const body = `<div class="card"><p>Quarterly revenue is up</p></div>`;
  const f = important(await run(css(36), css(16), body));
  assert.ok(f.some((x) => x.category === "spacing" && x.element === "div.card" && /bottom ≈ 36px/.test(x.expected)), show(f));
});

// #2: a right-aligned row with a smaller gap. Each link only moved.
test("links that only moved in a right-aligned row are not reported as changed text", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (g: number) => `.links{position:absolute;top:60px;right:60px;display:flex;gap:${g}px;font-size:15px}.links a{color:#1d4ed8;text-decoration:none}`;
  for (const [body, gaps] of [
    [`<div class="links"><a href="#">Privacy</a><a href="#">Terms</a><a href="#">Contact</a></div>`, [20, 12]],
    [`<div class="links"><a href="#">About</a><a href="#">Blog</a><a href="#">Careers</a></div>`, [24, 16]],
  ] as const) {
    const f = important(await run(css(gaps[0]), css(gaps[1]), body));
    assert.ok(!f.some((x) => x.category === "content"), show(f));
    // Since review 4 the shared gap change is one gap finding on the row (it was a move per link).
    const g = f.find((x) => x.category === "spacing" && x.property === "gap" && x.element === "div.links");
    assert.ok(g, show(f));
    // Estimated from rounded text positions: within 1px.
    const est = Number(/≈ (\d+)px/.exec(g.expected)?.[1]);
    assert.ok(Math.abs(est - gaps[0]) <= 1, g.expected);
    assert.ok(!f.some((x) => x.category === "position"), show(f));
  }
  // A real wording change in right-aligned text is still a text change.
  const one = `.links{position:absolute;top:60px;right:60px;font-size:15px}.links a{color:#1d4ed8;text-decoration:none}`;
  const f = important(await run(one, one, `<div class="links"><a href="#">Privacy policy</a></div>`, `<div class="links"><a href="#">Privacy polic</a></div>`));
  assert.ok(f.some((x) => x.category === "content" && /differs from the reference/.test(x.actual)), show(f));
});

// #6: shorter wording inside a button or a badge.
test("a shorter label in a button or badge is a text change, not a missing element or padding", async (t) => {
  if (!available) return t.skip("no browser");
  const css = `.b{position:absolute;left:60px;top:60px;border:0;background:#7c3aed;color:#fff;border-radius:6px;padding:10px 18px;font-size:16px}.bd{position:absolute;left:60px;top:240px;background:#fde68a;color:#92400e;border-radius:999px;padding:2px 10px;font-size:13px}`;
  for (const [refBody, curBody, sel] of [
    [`<button class="b">Buy now today</button>`, `<button class="b">Buy now</button>`, "button.b"],
    [`<span class="bd">New feature</span>`, `<span class="bd">New</span>`, "span.bd"],
  ] as const) {
    const f = important(await run(css, css, refBody, curBody));
    assert.ok(f.some((x) => x.category === "content" && x.element === sel), show(f));
    assert.ok(!f.some((x) => x.category === "missing-element" || x.category === "spacing"), show(f));
  }
});

// #10: half a pixel off is not "not found within 48px".
test("content drawn half a pixel off is not reported as not found", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (tag: string) =>
    `.c{margin:32px;width:300px;padding:20px;border:1px solid #e5e7eb;border-radius:12px}.tag{display:inline-block;font-size:12px;padding:2px 8px;border-radius:999px;background:#ecfdf5;color:#047857}.p{font-size:13px;color:#6b7280}${tag}`;
  const body = (tag: string, per = "/month") =>
    `<div class="c"><h3 style="margin:0 0 12px">Analytics</h3><span class="tag">${tag}</span> <span class="p">${per}</span></div>`;
  for (const shift of [".c{position:relative;left:0.5px}", ".c{position:relative;top:0.5px}"]) {
    for (const tag of ["New", "Beta"]) {
      const f = important(await run(css(""), css(shift), body(tag)));
      assert.deepEqual(f, [], show(f));
    }
  }
  // Real wording changes in place are still reported.
  let f = important(await run(css(""), css(""), body("Hot"), body("New")));
  assert.ok(f.some((x) => x.category === "content" && x.element?.includes("span.tag")), show(f));
  f = important(await run(css(""), css(""), body("New"), body("New", "/week")));
  assert.ok(f.some((x) => x.category === "content" && x.element?.includes("span.p")), show(f));
});

// #12: a tiny letter-spacing change of left-aligned paragraphs is not a wording change.
test("a 0.05px letter-spacing change is not reported as changed wording", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (ls: string) =>
    `.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;padding:32px;background:#f9fafb}.card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:20px}.card h3{margin:0 0 6px;font-size:18px}.card p{margin:0;color:#6b7280;font-size:14px;line-height:20px}${ls}`;
  const body = `<div class="grid">${["Analytics", "Automation", "Security", "Billing", "Teams", "Integrations"].map((t) => `<div class="card"><h3>${t}</h3><p>Everything you need for ${t.toLowerCase()} in one place, with sensible defaults.</p></div>`).join("")}</div>`;
  const r = await run(css(""), css("body,body *{letter-spacing:0.05px}"), body, body, { width: 1024, height: 700 });
  const f = r.findings.filter((x) => x.category === "content" && /differs from the reference here/.test(x.actual));
  assert.deepEqual(f, [], show(r.findings));
});

// #26: the not-found text names the distance that was really searched.
test("an element covered by the wide search says it was not found within 160px", async (t) => {
  if (!available) return t.skip("no browser");
  const css = (left: number, fill = "#1d4ed8") =>
    `.badge{position:absolute;top:60px;left:${left}px;width:180px;padding:12px;background:${fill};color:#fff;font-size:16px;border-radius:6px}`;
  const body = `<div class="badge">Moved badge text</div>`;
  // The very same badge in an empty place of the design is recognized there, and told with its exact place.
  const same = await run(css(40), css(300), body, body, { width: 600, height: 300 });
  const moved = same.findings.find((x) => x.element === "div.badge");
  assert.equal(moved?.category, "position", show(same.findings));
  assert.match(moved.expected, /\(40, 60\)/);
  assert.match(moved.actual, /\(300, 60\)/);
  assert.match(moved.suggestion, /do not add another one/);
  // One that also looks different there cannot be recognized: only the reach of the search can be told.
  const r = await run(css(40, "#fbbf24"), css(300), body, body, { width: 600, height: 300 });
  const f = r.findings.find((x) => x.category === "content" && x.element === "div.badge");
  assert.ok(f, show(r.findings));
  assert.match(f.actual, /within 160px/);
  assert.match(f.suggestion, /more than 160px/);
});
