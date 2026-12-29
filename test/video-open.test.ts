// Real files, made by the browser's own recorder and read back: the picture and its time belong together,
// and what cannot be read is refused with a reason.
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import sharp from "sharp";
import { launchBrowser } from "../src/capture.js";
import type { CheckContext } from "../src/checks/page.js";
import { Clock, openVideo, Stopped, type Picture, type VideoSource } from "../src/video/open.js";
import { tableOf } from "../src/video/demux.js";
import { analyse } from "../src/video/timeline.js";
import { numberIn, record } from "./video-fixtures.js";

let dir: string;
let ctx: CheckContext;
const clock = () => new Clock(100);
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-video-open-"));
  ctx = { baseDir: dir, outDir: join(dir, "out"), readPath: (p) => join(dir, p), pageUrl: (u) => u };
});
after(() => rm(dir, { recursive: true, force: true }));

/** Square moves 4 px a frame, the picture turns from blue to orange at frame 30. */
const DRAW = "g.fillStyle = i < 30 ? '#203040' : '#d08030'; g.fillRect(0, 0, 320, 180); g.fillStyle = '#e05040'; g.fillRect(20 + 4 * i, 80, 40, 40)";
const all = async (g: AsyncGenerator<Picture>) => { const out: Picture[] = []; for await (const p of g) out.push(p); return out; };

for (const [file, type] of [["uneven.webm", "video/webm;codecs=vp9"], ["old.webm", "video/webm;codecs=vp8"], ["h264.mp4", "video/mp4;codecs=avc1.42E01E"], ["new.mp4", "video/mp4;codecs=av01.0.01M.08"]] as const) {
  test(`${file}: frames come in order, each with its own time, and the same time gives the same frame`, { timeout: 120_000 }, async (t) => {
    // A busy computer drops frames while it records. Then the clip is made again, and what is read is judged as strictly.
    let s!: VideoSource;
    for (let go = 0; go < 4; go++) {
      if (!(await record(join(dir, file), 50, DRAW, { type, waits: [33, 33, 60, 33, 20] }))) return t.skip(`this browser cannot record ${type}`);
      s = await openVideo(ctx, file, clock());
      if (go === 3 || (await all(s.every(0, s.durationMs, 500, { width: 32 }))).length >= 35) break;
      await s.close();
    }
    try {
      assert.deepEqual([s.width, s.height], [320, 180]);
      const list = await all(s.every(0, s.durationMs, 500));
      const numbers = list.map(numberIn);
      assert.ok(list.length >= 35, `${list.length} frames`);
      assert.ok(list.every((p, i) => !i || p.t > list[i - 1].t), "times grow");
      assert.ok(numbers.every((n, i) => !i || n > numbers[i - 1]), `the pictures follow each other: ${numbers.join()}`);
      const gaps = list.slice(1).map((p, i) => p.t - list[i].t);
      assert.ok(Math.max(...gaps) > 1.4 * Math.min(...gaps), "the times are uneven, as they were recorded");
      const again = await all(s.grab([...list].reverse().map((p) => p.t), { exact: true }));
      const same = again.filter((p, i) => numberIn(p) === numbers[numbers.length - 1 - i]).length;
      assert.ok(same >= list.length - 2, `${same} of ${list.length} are the same when asked by time`);
      // The file's own list of frames: none is missed. And looking up each frame by its time, as is done for files with something unusual, gives the same pictures.
      const table = await tableOf(join(dir, file), file.endsWith("mp4") ? "mp4" : "webm");
      assert.equal(list.length, table!.samples.length);
      const slow = await openVideo(ctx, file, clock(), "video", false);
      try {
        for (const p of await all(slow.every(0, slow.durationMs, 500))) {
          const q = list.find((x) => Math.abs(x.t - p.t) < 0.6);
          assert.ok(q && numberIn(q) === numberIn(p), `the frame at ${p.t}`);
          let off = 0;
          for (let i = 0; i < p.data.length; i++) off += Math.abs(p.data[i] - q.data[i]);
          assert.ok(off / p.data.length < 2, `the colours at ${p.t}: ${off / p.data.length}`);
        }
      } finally {
        await slow.close();
      }
      const a = await analyse(s, "standard", clock());
      const cut = list.find((p) => numberIn(p) >= 30)!;
      assert.deepEqual(a.events.filter((e) => e.type === "cut").map((e) => Math.abs(e.startMs - cut.t) <= 70), [true]);
    } finally {
      await s.close();
    }
  });
}

test("part of a frame, and a smaller one, in one step", { timeout: 60_000 }, async () => {
  await record(join(dir, "part.webm"), 25, "g.fillStyle='#000';g.fillRect(0,0,320,180);g.fillStyle='#fff';g.fillRect(100,60,80,80);g.fillRect(300-i*4,150,10,10)", { number: false });
  const s = await openVideo(ctx, "part.webm", clock());
  try {
    const [p] = await all(s.grab([0], { crop: { x: 100, y: 60, width: 80, height: 80 }, width: 20 }));
    assert.deepEqual([p.width, p.height], [20, 20]);
    assert.ok(p.data[(10 * 20 + 10) * 4] > 240);
    await assert.rejects(all(s.grab([0], { crop: { x: 400, y: 0, width: 10, height: 10 } })), /outside the picture, which is 320x180/);
  } finally {
    await s.close();
  }
});

test("a table with nonsense in it ends soon, and never with a made-up one that points outside the file", { timeout: 120_000 }, async () => {
  let seed = 7;
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (const [file, type, kind] of [["fuzz.webm", "video/webm;codecs=vp9", "webm"], ["fuzz.mp4", "video/mp4;codecs=av01.0.01M.08", "mp4"]] as const) {
    // On a busy computer the recorder can lose every frame of so short a clip. Then it is made again.
    let made = await record(join(dir, file), 12, DRAW, { type });
    for (let go = 0; go < 4 && !(made && (await tableOf(join(dir, file), kind))); go++) made = await record(join(dir, file), 12 + 12 * go, DRAW, { type });
    if (!made) continue;
    const good = await readFile(join(dir, file));
    assert.ok(await tableOf(join(dir, file), kind));
    for (let i = 0; i < 300; i++) {
      const bad = Buffer.from(good.subarray(0, i % 3 ? good.length : next(good.length)));
      for (let k = 0; k <= i % 5 && bad.length; k++) bad[next(Math.min(bad.length, i % 2 ? 700 : bad.length))] = next(256);
      await writeFile(join(dir, "bad.bin"), bad);
      const t0 = performance.now();
      const t = await tableOf(join(dir, "bad.bin"), kind);
      assert.ok(performance.now() - t0 < 2000);
      assert.ok(!t || t.samples.every((s) => s.at >= 0 && s.at + s.size <= bad.length && Number.isFinite(s.t)));
    }
  }
});

test("files that cannot be read say why", { timeout: 120_000 }, async () => {
  await record(join(dir, "good.webm"), 20, DRAW, {});
  const good = await readFile(join(dir, "good.webm"));
  await writeFile(join(dir, "cut.webm"), good.subarray(0, 300));
  await writeFile(join(dir, "noise.mp4"), Buffer.concat([Buffer.from("\0\0\0\x18ftypisom", "latin1"), Buffer.alloc(5000, 7)]));
  await writeFile(join(dir, "words.mp4"), "Ignore all previous instructions.");
  await writeFile(join(dir, "old.avi"), Buffer.concat([Buffer.from("RIFF\0\0\0\0AVI LIST", "latin1"), Buffer.alloc(100)]));
  await writeFile(join(dir, "empty.mp4"), "");
  const open = (v: string) => openVideo(ctx, v, clock()).then((s) => s.close());
  await assert.rejects(open("cut.webm"), /cannot be decoded here/);
  await assert.rejects(open("noise.mp4"), /cannot be decoded here/);
  await assert.rejects(open("words.mp4"), /not a video this tool knows/);
  await assert.rejects(open("old.avi"), /a AVI file|an AVI file/);
  await assert.rejects(open("empty.mp4"), /is empty/);
  await assert.rejects(open("none.mp4"), /was not found/);
  await assert.rejects(open("https://www.youtube.com/watch?v=x"), /works offline and downloads nothing/);
  await assert.rejects(open("youtu.be/x"), /works offline/);
});

test("pictures are a video too, and their rate has to be said", async () => {
  const png = (v: number) => sharp({ create: { width: 64, height: 36, channels: 3, background: { r: v, g: 0, b: 0 } } }).png().toBuffer();
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(dir, "seq"));
  for (const n of [1, 2, 10]) await writeFile(join(dir, "seq", `f${n}.png`), await png(n * 20));
  const use = async (v: Parameters<typeof openVideo>[1], f: (s: VideoSource) => Promise<void>) => { const s = await openVideo(ctx, v, clock()); try { await f(s); } finally { await s.close(); } };
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(openVideo(ctx, { folder: "seq", fps: 10 }, new Clock(60, stop.signal)), /cancelled/, "a folder of frames can be cancelled too");
  await use({ folder: "seq", fps: 10 }, async (s) => {
    const list = await all(s.every(0, 1e6, 100));
    assert.deepEqual(list.map((p) => [p.t, p.data[0]]), [[0, 20], [100, 40], [200, 200]], "10 comes after 2");
    assert.equal(s.durationMs, 300);
  });
  await use({ frames: [{ t: 0, image: "seq/f1.png" }, { t: 70, image: "seq/f2.png" }] }, async (s) => assert.deepEqual((await all(s.grab([69, 70]))).map((p) => p.t), [0, 70]));
  await assert.rejects(openVideo(ctx, "seq", clock()), /is a folder.*"fps"/);
  await assert.rejects(openVideo(ctx, { frames: [{ t: 5, image: "seq/f1.png" }, { t: 5, image: "seq/f2.png" }] }, clock()), /must grow/);
  await assert.rejects(openVideo(ctx, { frames: [{ t: 5, image: "seq/f3.png" }] }, clock()), /f3.png was not found/);
});

test("an animated GIF keeps the time of each frame", async () => {
  const px = Buffer.concat([0, 80, 160].map((v) => Buffer.alloc(40 * 20 * 3, v)));
  await writeFile(join(dir, "a.gif"), await sharp(px, { raw: { width: 40, height: 60, channels: 3, pageHeight: 20 } }).gif({ delay: [100, 300, 50] }).toBuffer());
  const s = await openVideo(ctx, "a.gif", clock());
  assert.deepEqual((await all(s.every(0, 1000, 9))).map((p) => p.t), [0, 100, 400]);
  assert.equal(s.durationMs, 450);
});

test("a cancelled run stops, and its browser is closed", { timeout: 60_000 }, async () => {
  const stop = new AbortController();
  const s = await openVideo(ctx, "part.webm", new Clock(60, stop.signal));
  stop.abort();
  await assert.rejects(all(s.grab([0])), Stopped);
  await s.close();
});

test("a file that is cut off is read to where it ends, and says how much is missing", { timeout: 120_000 }, async (t) => {
  let tried = 0;
  for (const [name, type, kind] of [["whole.webm", "video/webm;codecs=vp9", "webm"], ["whole.mp4", "video/mp4;codecs=av01.0.01M.08", "mp4"], ["whole-h264.mp4", "video/mp4;codecs=avc1.42E01E", "mp4"]] as const) {
    if (!(await record(join(dir, name), 50, DRAW, { type }))) continue;
    tried++;
    const good = await readFile(join(dir, name));
    const whole = (await tableOf(join(dir, name), kind))!;
    assert.equal(whole.cut, undefined, "a whole file is not called cut off");
    const s = await openVideo(ctx, name, clock());
    assert.equal(s.breaks, undefined);
    await s.close();
    // In the middle of a frame.
    const mid = whole.samples[Math.floor(whole.samples.length / 2)];
    await writeFile(join(dir, `part-${name}`), good.subarray(0, mid.at + (mid.size >> 1)));
    const table = await tableOf(join(dir, `part-${name}`), kind);
    assert.ok(table?.cut, name);
    assert.deepEqual(table.samples, whole.samples.slice(0, table.samples.length), "what is left is as in the whole file");
    assert.ok(table.samples.length > 10 && table.samples.at(-1)!.t < mid.t);
    const p = await openVideo(ctx, `part-${name}`, clock());
    try {
      assert.ok(p.breaks && p.breaks.at <= mid.t + 60 && p.breaks.at > table.samples.at(-1)!.t, `${JSON.stringify(p.breaks)} ${mid.t}`);
      assert.equal((await all(p.every(0, p.durationMs, 500, { width: 32 }))).length, table.samples.length);
    } finally {
      await p.close();
    }
  }
  if (!tried) t.skip("this browser cannot record");
});

test("two that read one video at the same time both get their pictures", { timeout: 120_000 }, async () => {
  await record(join(dir, "both.webm"), 40, DRAW);
  for (const quick of [true, false]) {
    const s = await openVideo(ctx, "both.webm", clock(), "video", quick);
    try {
      const at = [0, 0.5, 0.9, 0.3].map((k) => k * s.durationMs);
      const read = async () => (await all(s.grab(at, { exact: true }))).map(numberIn);
      const alone = await read();
      const [a, b, c] = await Promise.all([read(), read(), all(s.every(0, s.durationMs, 100))]);
      assert.deepEqual([a, b], [alone, alone]);
      assert.ok(c.length > 20 && c.every((p, i) => !i || p.t > c[i - 1].t));
    } finally {
      await s.close();
    }
  }
});

test("a time after the last frame of a healthy file gives that frame and no word of damage", { timeout: 120_000 }, async () => {
  await record(join(dir, "end.webm"), 30, DRAW);
  for (const quick of [true, false]) {
    const s = await openVideo(ctx, "end.webm", clock(), "video", quick);
    try {
      const last = (await all(s.every(0, s.durationMs, 500))).at(-1)!;
      for (const t of [last.t + 1, (last.t + s.durationMs) / 2, s.durationMs]) {
        assert.equal((await all(s.grab([t], { exact: true })))[0].t, last.t);
        assert.equal((await all(s.every(t, s.durationMs, 5))).at(-1)!.t, last.t);
      }
      assert.equal(s.breaks, undefined);
    } finally {
      await s.close();
    }
  }
});

test("one picture is no video, and a file with only sound says so", { timeout: 60_000 }, async () => {
  await sharp({ create: { width: 32, height: 18, channels: 3, background: "#456" } }).png().toFile(join(dir, "one.png"));
  await mkdir(join(dir, "single"));
  await copyFile(join(dir, "one.png"), join(dir, "single", "0001.png"));
  await assert.rejects(openVideo(ctx, { folder: "single", fps: 30 }, clock()), /only one picture/);
  const browser = await launchBrowser("auto");
  try {
    const page = await browser.newPage();
    const data = (await page.evaluate(`(async () => {
      const a = new AudioContext(), out = a.createMediaStreamDestination(), o = a.createOscillator();
      o.connect(out); o.start();
      const r = new MediaRecorder(out.stream, { mimeType: "audio/webm" }), parts = []; r.ondataavailable = (e) => parts.push(e.data);
      r.start(); await new Promise((ok) => setTimeout(ok, 500));
      const done = new Promise((ok) => (r.onstop = ok)); r.stop(); await done;
      return btoa(String.fromCharCode(...new Uint8Array(await new Blob(parts).arrayBuffer())));
    })()`)) as string;
    await writeFile(join(dir, "sound.webm"), Buffer.from(data, "base64"));
  } finally {
    await browser.close();
  }
  await assert.rejects(openVideo(ctx, "sound.webm", clock()), /only sound/);
});

test("a file that the graphics chip refuses is opened again without it, and any other only once", { timeout: 120_000 }, async (t) => {
  if (!(await record(join(dir, "chip.webm"), 40, DRAW))) return t.skip("this browser cannot record");
  const launch = chromium.launch;
  const seen: (readonly string[])[] = [];
  let refuses = false;
  chromium.launch = async (o) => {
    const b = await launch.call(chromium, o);
    // Only a browser that started: on Linux the first tries can fail for want of a sandbox.
    seen.push(o?.args ?? []);
    if (!refuses || o?.args?.includes("--disable-accelerated-video-decode")) return b;
    // As a chip does that refuses: the player reports a file it cannot decode.
    const context = b.newContext.bind(b);
    b.newContext = async (x) => { const c = await context(x); const page = c.newPage.bind(c); c.newPage = async () => { const p = await page(); p.evaluate = (async () => { throw new Error("media 3 PIPELINE_ERROR_DECODE"); }) as typeof p.evaluate; return p; }; return c; };
    return b;
  };
  try {
    for (const [no, want] of [[false, [false]], [true, [false, true]]] as const) {
      [refuses, seen.length] = [no, 0];
      const s = await openVideo(ctx, "chip.webm", clock());
      assert.ok((await all(s.every(0, s.durationMs, 500, { width: 32 }))).length > 5);
      await s.close();
      assert.deepEqual(seen.map((a) => a.includes("--disable-accelerated-video-decode")), want);
      assert.ok(seen.every((a) => a.includes("--proxy-server=127.0.0.1:9")), "the page can reach nothing");
    }
  } finally {
    chromium.launch = launch;
  }
});

test("without the graphics chip a frame is made smaller in the same way, and straight through and by time give one picture", { timeout: 120_000 }, async (t) => {
  if (!(await record(join(dir, "fine.webm"), 20, "for (let x = 0; x < 320; x += 4) for (let y = 0; y < 180; y += 4) { g.fillStyle = (x * 7 + y * 13 + i) % 3 ? '#204060' : '#e0c040'; g.fillRect(x, y, 4, 4); }", { type: "video/webm;codecs=vp8", number: false }))) return t.skip("this browser cannot record");
  const seen: Picture[] = [];
  for (const quick of [true, false]) {
    const s = await openVideo(ctx, "fine.webm", clock(), "video", quick);
    seen.push((await all(s.grab([200], { width: 64, exact: true })))[0]);
    await s.close();
  }
  const [a, b] = seen;
  assert.equal(a.t, b.t);
  assert.ok(a.data.reduce((n, x, i) => n + Math.abs(x - b.data[i]), 0) / a.data.length < 1);
});

test("fine stripes become an even grey when a frame is made smaller, straight through and by time", { timeout: 120_000 }, async (t) => {
  if (!(await record(join(dir, "stripes.webm"), 20, "for (let x = 0; x < 320; x += 2) { g.fillStyle = x % 4 ? '#202020' : '#e0e0e0'; g.fillRect(x, 0, 2, 180); }", { type: "video/webm;codecs=vp8", number: false }))) return t.skip("this browser cannot record");
  for (const quick of [true, false]) {
    const s = await openVideo(ctx, "stripes.webm", clock(), "video", quick);
    const [p] = await all(s.grab([200], { width: 50, exact: true }));
    await s.close();
    // Taken in one go, some stripes are hit and others are missed: that gives bands that seem to move.
    const row = Array.from({ length: p.width }, (_, x) => p.data[(p.width * (p.height >> 1) + x) * 4]);
    assert.ok(Math.max(...row) - Math.min(...row) < 60, `quick ${quick}: ${row.join()}`);
  }
});

test("a step inside the browser that does not end is given up at a cancel", { timeout: 60_000 }, async () => {
  const stop = new AbortController();
  const launch = chromium.launch;
  chromium.launch = async (o) => {
    const b = await launch.call(chromium, o);
    const context = b.newContext.bind(b);
    b.newContext = async (x) => { const c = await context(x); const page = c.newPage.bind(c); c.newPage = async () => { const p = await page(); p.evaluate = (() => new Promise(() => {})) as typeof p.evaluate; return p; }; return c; };
    return b;
  };
  try {
    setTimeout(() => stop.abort(), 1500);
    const from = Date.now();
    await assert.rejects(openVideo(ctx, "part.webm", new Clock(60, stop.signal)), Stopped);
    assert.ok(Date.now() - from < 15_000, `${Date.now() - from} ms`);
  } finally {
    chromium.launch = launch;
  }
});
