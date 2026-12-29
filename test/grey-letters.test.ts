// macOS, Linux and phones draw letters with grey edges, Windows with coloured ones. These pages are drawn
// in greys on every computer, because three findings were missed or wrong there and nowhere else.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { capturePage } from "../src/capture.js";
import { runInspection } from "../src/inspect.js";
import type { Finding } from "../src/types.js";
import { browserAvailable, closeSharedBrowser } from "./checks-fixtures.js";

const launch = chromium.launch;
chromium.launch = (o) => launch.call(chromium, { ...o, args: [...(o?.args ?? []), "--disable-lcd-text"] });
const ready = await browserAvailable();
const skip = !ready && "no browser";
const dir = await mkdtemp(join(tmpdir(), "di-grey-"));
after(async () => {
  await closeSharedBrowser();
  chromium.launch = launch;
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
});

let n = 0;
async function inspect(now: string, then: string): Promise<Finding[]> {
  const at = join(dir, String(++n));
  const html = (body: string) => `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff;color:#222;font:16px/24px Arial}</style>${body}`;
  await writeFile(`${at}-now.html`, html(now));
  await writeFile(`${at}-then.html`, html(then));
  const o = { width: 520, height: 260, reuseBrowser: true };
  await writeFile(`${at}.png`, (await capturePage({ ...o, url: pathToFileURL(`${at}-then.html`).href })).screenshot);
  return (await runInspection({ ...o, url: pathToFileURL(`${at}-now.html`).href, reference: `${at}.png`, baseDir: dir, outDir: at })).result.findings;
}
const said = (l: Finding[]) => l.map((f) => `${f.severity} ${f.category} ${f.property ?? "-"} ${f.element} ${f.expected}`).join("\n");

test("another number in a sentence or on a button is told as changed text", { skip }, async () => {
  for (const [a, b] of [["48", "73"], ["12", "95"]]) {
    for (const page of [(v: string) => `<p>There are ${v} boats in the harbour</p>`, (v: string) => `<style>.x{margin:20px;width:200px;padding:10px 20px;background:#0066cc;color:#fff}</style><div class="x">Pay ${v} now</div>`]) {
      const l = await inspect(page(a), page(b));
      assert.ok(l.some((f) => f.category === "content" && f.severity !== "low"), said(l));
    }
  }
});

test("the words after a changed bold word are a side effect, and other words are not", { skip }, async () => {
  const page = (word: string, last = "ten") => `<style>p{margin:24px;width:460px}</style><p>You have <b>${word}</b> bookings this week. The first boat leaves on Monday, and the last one is back on Friday evening. Please be there ${last} minutes early.</p>`;
  const l = await inspect(page("two"), page("three"));
  assert.equal(l[0].element, "b", said(l));
  assert.ok(!l.some((f) => f.element === "p" && f.severity !== "low"), said(l));
  const other = await inspect(page("two", "forty"), page("three"));
  assert.ok(other.some((f) => f.element === "p" && f.severity !== "low"), said(other));
});

test("the round corners of a box in the colour of the page are read from its border", { skip }, async () => {
  const tag = (r: number) => `<style>#t{display:inline-block;margin:24px;padding:4px 12px;background:#fff;border:1px solid #475569;border-radius:${r}px}</style><span id="t">Vegan</span>`;
  for (const [now, then] of [[0, 10], [10, 0], [4, 12], [12, 4]]) {
    const l = await inspect(tag(now), tag(then));
    const value = Number(/≈ (\d+)px/.exec(l.find((f) => f.property === "border-radius" && f.element === "#t")?.expected ?? "")?.[1] ?? NaN);
    // Without a graphics card the browser itself draws a corner up to a pixel rounder.
    assert.ok(Math.abs(value - then) <= 1, `${now} to ${then}: ${said(l)}`);
  }
  assert.deepEqual(await inspect(tag(6), tag(6)), []);
});
