// Computers without a graphics card, and macOS: found by the first tests on GitHub's own machines.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import sharp from "sharp";
import { outvoted } from "../src/rewind/run.js";
import { launchBrowser, screenshotForCapture } from "../src/capture.js";
import type { RawImage } from "../src/compare.js";
import { alike } from "../src/lab/preview.js";
import { pageScrollbar } from "../src/scrollbar.js";

const picture = (change: (data: Buffer) => void = () => {}, width = 200, height = 100): RawImage => {
  const data = Buffer.alloc(width * height * 4, 200);
  change(data);
  return { data, width, height } as RawImage;
};

test("a hair's difference in a few pixels is the same picture, and nothing more is", () => {
  const few = (n: number, by: number) => picture((d) => { for (let i = 0; i < n; i++) d[i * 4 * 7] += by; });
  assert.ok(alike(picture(), picture()));
  assert.ok(alike(picture(), few(4, 5)), "4 of 20,000 pixels by 5 of 255");
  assert.ok(!alike(picture(), few(5, 5)), "more pixels than that");
  assert.ok(!alike(picture(), few(1, 9)), "one pixel that is really another colour");
  assert.ok(!alike(picture(), picture(undefined, 100, 200)), "another shape with as many pixels");
});

const EMPTY = "page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot";
const tall = (height: number, message = EMPTY) => {
  const clips: number[] = [];
  return {
    clips,
    page: {
      screenshot: async (o?: { clip?: { width: number; height: number; y: number } }) => {
        if (!o?.clip) throw new Error(message);
        clips.push(o.clip.y);
        return sharp({ create: { width: o.clip.width, height: o.clip.height, channels: 3, background: o.clip.y ? "#00ff00" : "#ff0000" } }).png().toBuffer();
      },
      isClosed: () => false,
      waitForTimeout: async () => {},
    } as Parameters<typeof screenshotForCapture>[0],
    size: { width: 40, height },
  };
};

test("a page too tall to be drawn at once is taken in parts where the browser refuses the whole", async () => {
  const t = tall(20_000);
  const warnings: string[] = [];
  const png = await screenshotForCapture(t.page, true, warnings, t.size);
  const meta = await sharp(png).metadata();
  assert.deepEqual([meta.width, meta.height], [40, 20_000]);
  assert.deepEqual(t.clips, [0, 8_000, 16_000]);
  const at = async (top: number) => (await sharp(png).extract({ left: 5, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()).toString("hex");
  assert.deepEqual([await at(7_999), await at(8_000), await at(19_999)], ["ff0000", "00ff00", "00ff00"]);
  assert.deepEqual(warnings, [], "the picture is whole, so there is nothing to warn about");
});

test("the same refusal on a page of ordinary height, and any other error, still fails", async () => {
  const small = tall(900);
  const warnings: string[] = [];
  await assert.rejects(screenshotForCapture(small.page, true, warnings, small.size), /Unable to capture/);
  assert.equal(warnings.length, 1);
  const other = tall(20_000, "page.screenshot: Target closed");
  await assert.rejects(screenshotForCapture(other.page, true, [], other.size), /Target closed/);
  assert.deepEqual([...small.clips, ...other.clips], []);
});

test("a browser that is not installed leaves no temporary folders behind", async (t) => {
  const make = fsp.mkdtemp;
  const made: string[] = [];
  t.after(() => fsp.rm(other, { recursive: true, force: true }));
  const other = await make(join(tmpdir(), "playwright-artifacts-"));
  fsp.mkdtemp = (async (...a: Parameters<typeof make>) => { const d = await make(...a); made.push(String(d)); return d; }) as typeof make;
  try {
    // As on a computer without that browser: Playwright itself looks for it, and does not find it.
    await assert.rejects(launchBrowser("chrome", { launch: (o) => chromium.launch({ ...o, channel: undefined, executablePath: join(tmpdir(), "no-such-browser") }) }), /No browser is available/);
  } finally {
    fsp.mkdtemp = make;
  }
  assert.ok(made.length >= 2, "Playwright made its folders");
  assert.deepEqual(made.filter((d) => existsSync(d)), []);
  assert.ok(existsSync(other), "a folder of another program stays");
});

test("the scrollbar of macOS is known in a design, and a card with grey lines is none", () => {
  const picture = (bar: boolean): RawImage => {
    const [width, height] = [400, 300];
    const data = Buffer.alloc(width * height * 4, 255);
    const row = [0xe8, 0xfa, 0xfa, 0xfa, 0xc1, 0xc1, 0xc1, 0xc1, 0xc1, 0xc1, 0xc1, 0xc1, 0xfa, 0xfa, 0xed];
    for (let y = 0; y < height; y++) {
      row.forEach((v, i) => {
        const handle = v === 0xc1 && (bar ? y < 5 || y > 120 : y % 40 > 20);
        data.fill(handle ? 0xfa : v, (y * width + width - 15 + i) * 4, (y * width + width - 15 + i) * 4 + 3);
      });
    }
    return { data, width, height };
  };
  assert.equal(pageScrollbar(picture(true)), 15);
  assert.equal(pageScrollbar(picture(false)), undefined);
});

test("a look that is drawn otherwise is outvoted by most of the others, and never by fewer", async () => {
  const vote = async (looks: string) => {
    let n = 0;
    const x = await outvoted(async () => ({ n, same: looks[n++] === "y" }), (l) => l.same);
    return [x?.n, n];
  };
  assert.deepEqual(await vote("yy"), [0, 2]);
  assert.deepEqual(await vote("nyyy"), [1, 4]);
  assert.deepEqual(await vote("ynyy"), [0, 4]);
  assert.deepEqual(await vote("nn"), [undefined, 2]);
  assert.deepEqual(await vote("yynn".slice(1)), [undefined, 3]);
});
