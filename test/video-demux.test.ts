// The reader of the tables in a video file, with files built here byte by byte: good ones, and ones made to do harm.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { endsEarly, Heaped, tableOf } from "../src/video/demux.js";

let dir: string;
before(async () => { dir = await mkdtemp(join(tmpdir(), "di-video-demux-")); });
after(() => rm(dir, { recursive: true, force: true }));

// ---- MP4 -----------------------------------------------------------------------------------------

const u32 = (...n: number[]): Buffer => { const b = Buffer.alloc(n.length * 4); n.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const u16 = (...n: number[]): Buffer => { const b = Buffer.alloc(n.length * 2); n.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b; };
const box = (type: string, ...body: Buffer[]): Buffer => { const b = Buffer.concat(body); return Buffer.concat([u32(b.length + 8), Buffer.from(type, "latin1"), b]); };
const FTYP = box("ftyp", Buffer.from("isom"), u32(0));
const AVCC = box("avcC", Buffer.from([1, 0x42, 0, 0x1e, 0xff, 0xe0, 0]));
const TKHD = box("tkhd", u32(0, 0, 0, 1, 0, 0, 0, 0, 0, 0), u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), u32(0, 0));
const HDLR = box("hdlr", u32(0, 0), Buffer.from("vide"), Buffer.alloc(13));
const MDHD = box("mdhd", u32(0, 0, 0, 1000, 0, 0));
const avc1 = (...more: Buffer[]): Buffer => box("avc1", Buffer.alloc(24), u16(320, 180), Buffer.alloc(50), ...more);
const stsd = (entry: Buffer): Buffer => box("stsd", u32(0, 1), entry);
const trak = (...stbl: Buffer[]): Buffer => box("trak", TKHD, box("mdia", MDHD, HDLR, box("minf", box("stbl", ...stbl))));
const FRAME = 100;
/** `n` frames of 40 ms, all in one piece at `at`. */
const table = (n: number, at: number): Buffer[] => [stsd(avc1(AVCC)), box("stts", u32(0, 1, n, 40)), box("stsc", u32(0, 1, 1, n, 1)), box("stsz", u32(0, FRAME, n)), box("stco", u32(0, 1, at)), box("stss", u32(0, 1, 1))];
/** The table in front, or behind the frames. */
const mp4 = (n: number, front = true): Buffer => {
  const film = box("mdat", Buffer.alloc(n * FRAME, 1));
  const at = FTYP.length + 8 + (front ? box("moov", trak(...table(n, 0))).length : 0);
  const moov = box("moov", trak(...table(n, at)));
  return Buffer.concat(front ? [FTYP, moov, film] : [FTYP, film, moov]);
};
const LIVE = box("moov", trak(stsd(avc1(AVCC)), box("stts", u32(0, 0)), box("stsc", u32(0, 0)), box("stsz", u32(0, 0, 0)), box("stco", u32(0, 0))), box("mvex", box("trex", u32(0, 1, 1, 40, FRAME, 0x10000))));
/** One frame each, from the time given in the part itself. */
const moof = (k: number, run: Buffer = box("trun", u32(1, 1, 88))): Buffer => box("moof", box("mfhd", u32(0, k)), box("traf", box("tfhd", u32(0x20020, 1, k ? 0x10000 : 0)), box("tfdt", u32(0, k * 40)), run));

const at = async (name: string, data: Buffer): Promise<string> => { const f = join(dir, name); await writeFile(f, data); return f; };

test("a whole mp4 is read, and text behind its end is no damage", async () => {
  for (const front of [true, false]) {
    const good = mp4(25, front);
    const whole = await tableOf(await at("good.mp4", good), "mp4");
    assert.deepEqual([whole?.samples.length, whole?.cut, whole?.samples[24].t, whole?.codec], [25, undefined, 960, "avc1.42001e"]);
    for (const tail of ["TAG a name that somebody gave it", "free text at the end", "x"]) {
      const f = await at("tail.mp4", Buffer.concat([good, Buffer.from(tail.padEnd(tail.length > 1 ? 128 : 1, " "))]));
      assert.deepEqual(await tableOf(f, "mp4"), whole, tail);
      assert.equal(await endsEarly(f, "mp4"), false, tail);
    }
  }
});

test("an mp4 that breaks off is called cut off, also right at the end of a part", async () => {
  const good = mp4(25);
  const [film, table] = [good.length - 25 * FRAME, await tableOf(await at("good.mp4", good), "mp4")];
  for (const [name, end] of [["in a frame", film + 10 * FRAME + 7], ["between two frames", film + 10 * FRAME]] as const) {
    const t = await tableOf(await at("cut.mp4", good.subarray(0, end)), "mp4");
    assert.deepEqual([t?.cut, t?.lostFrom, t?.samples], [true, 400, table!.samples.slice(0, 10)], name);
  }
  // The table at the end is gone as a whole: that it ends early is all that can be said.
  const f = await at("gone.mp4", mp4(25, false).subarray(0, 900));
  assert.equal(await tableOf(f, "mp4"), undefined);
  assert.equal(await endsEarly(f, "mp4"), true);
  // One place that is wrong, with good ones after it, is a wrong table and no file that breaks off.
  const two = [stsd(avc1(AVCC)), box("stts", u32(0, 1, 3, 40)), box("stsc", u32(0, 1, 1, 1, 1)), box("stsz", u32(0, FRAME, 3)), box("stco", u32(0, 3, 20, 1e9, 30))];
  assert.equal(await tableOf(await at("odd.mp4", Buffer.concat([FTYP, box("moov", trak(...two)), box("mdat", Buffer.alloc(500))])), "mp4"), undefined);
});

test("a live recording in parts is read, and one that ends in a part is cut off", async () => {
  const film = Buffer.concat([FTYP, LIVE, ...Array.from({ length: 10 }, (_, k) => Buffer.concat([moof(k), box("mdat", Buffer.alloc(FRAME, 1))]))]);
  const whole = await tableOf(await at("live.mp4", film), "mp4");
  assert.deepEqual([whole?.samples.map((s) => s.t), whole?.cut], [Array.from({ length: 10 }, (_, k) => k * 40), undefined]);
  const t = await tableOf(await at("live.mp4", film.subarray(0, film.length - 60)), "mp4");
  assert.deepEqual([t?.samples.length, t?.cut, t?.lostFrom], [9, true, 360]);
});

// ---- WebM ----------------------------------------------------------------------------------------

/** A length in eight bytes, whatever it is: so it can also say more than there is. */
const len = (n: number): Buffer => Buffer.concat([Buffer.from([1]), Buffer.from(n.toString(16).padStart(14, "0"), "hex")]);
const el = (id: string, body: Buffer = Buffer.alloc(0), says = body.length): Buffer => Buffer.concat([Buffer.from(id, "hex"), len(says), body]);
const track = (...more: Buffer[]): Buffer => el("ae", Buffer.concat([el("d7", Buffer.from([1])), el("83", Buffer.from([1])), el("86", Buffer.from("V_MPEG4/ISO/AVC")), el("e0", Buffer.concat([el("b0", u16(320)), el("ba", u16(180))])), ...more]));
const PRIV = el("63a2", Buffer.from([1, 0x42, 0, 0x1e, 0xff, 0xe0, 0]));
const simple = (t: number, key = true): Buffer => el("a3", Buffer.concat([Buffer.from([0x81]), u16(t), Buffer.from([key ? 0x80 : 0]), Buffer.alloc(20, 1)]));
const webm = (...parts: Buffer[]): Buffer => Buffer.concat([el("1a45dfa3"), el("18538067", Buffer.concat(parts))]);
const cluster = (t: number, ...parts: Buffer[]): Buffer => el("1f43b675", Buffer.concat([el("e7", u32(t)), ...parts]));
const many = (n: number, f: (i: number) => Buffer): Buffer => Buffer.concat(Array.from({ length: n }, (_, i) => f(i)));

test("a webm is read, and one with a second video track or parts that run out of each other is not", async () => {
  const film = cluster(0, simple(0), simple(40, false), el("a0", Buffer.concat([el("a1", Buffer.from([0x81, 0, 80, 0, 9, 9])), el("fb", Buffer.from([0xd8]))])));
  const of = async (...tracks: Buffer[]) => tableOf(await at("a.webm", webm(el("1654ae6b", Buffer.concat(tracks)), film)), "webm");
  const good = await of(track(PRIV));
  assert.deepEqual(good?.samples.map((s) => [s.t, s.key]), [[0, true], [40, false], [80, false]]);
  assert.equal(await of(track(PRIV), track(PRIV)), undefined);
  // It says that it goes on into what comes after it.
  assert.equal(await of(track(el("63a2", Buffer.from([1, 0x42, 0, 0x1e, 0xff, 0xe0, 0]), 40))), undefined);
});

// ---- Made to do harm -----------------------------------------------------------------------------

/** Each fills what is read as far as it goes, in another way. */
const HARM: Record<string, () => Buffer> = {
  "tracks.webm": () => webm(el("1654ae6b", many(1000, () => track(el("63a2", Buffer.alloc(0), 30_000_000)))), Buffer.alloc(31_000_000)),
  "private.webm": () => webm(el("1654ae6b", track(el("63a2", Buffer.alloc(30_000_000, 1)))), cluster(0, simple(0))),
  "name.webm": () => webm(el("1654ae6b", el("ae", Buffer.concat([el("83", Buffer.from([1])), el("86", Buffer.alloc(30_000_000, 65))])))),
  "number.webm": () => webm(el("1549a966", el("2ad7b1", Buffer.alloc(30_000_000, 1)))),
  "tiny.webm": () => webm(el("1654ae6b", track(PRIV)), Buffer.alloc(16_000_000, Buffer.from([0xec, 0x80]))),
  "groups.webm": () => { const g = el("a0", Buffer.alloc(198, Buffer.from([0xec, 0x80]))); return webm(el("1654ae6b", track(PRIV)), Buffer.alloc(g.length * 80_000, g)); },
  "frames.webm": () => webm(el("1654ae6b", track(PRIV)), many(20, (c) => cluster(c * 30_000, many(30_000, (i) => simple(i))))),
  "empty.mp4": () => Buffer.concat([FTYP, box("moov", Buffer.alloc(31_000_000, box("free")))]),
  "tracks.mp4": () => { const t = box("trak", Buffer.alloc(8 * 990, box("free")), HDLR); return Buffer.concat([FTYP, box("moov", Buffer.alloc(t.length * 1000, t))]); },
  "nested.mp4": () => { let b = box("trak"); for (let i = 0; i < 2000; i++) b = box(i % 2 ? "trak" : "mdia", b); return Buffer.concat([FTYP, box("moov", b)]); },
  "decoder.mp4": () => { const t = table(1, 60); t[0] = stsd(avc1(box("avcC", Buffer.alloc(30_000_000, 1)))); return Buffer.concat([FTYP, box("moov", trak(...t))]); },
  // Small files that say how much they hold.
  "count.mp4": () => { const t = table(0xffffffff, 60); return Buffer.concat([FTYP, box("moov", trak(...t))]); },
  "most.mp4": () => { const t = table(500_000, 0); t[3] = box("stsz", u32(0, 1, 500_000)); t.push(box("ctts", u32(0, 1, 500_000, 0))); return Buffer.concat([FTYP, box("moov", trak(...t)), box("mdat", Buffer.alloc(600_000))]); },
  "run.mp4": () => Buffer.concat([FTYP, LIVE, moof(0, box("trun", u32(1, 0xffffffff, 88))), box("mdat", Buffer.alloc(100))]),
  "parts.mp4": () => Buffer.concat([FTYP, LIVE, many(120_000, (k) => moof(k))]),
  "heads.mp4": () => Buffer.concat([FTYP, Buffer.alloc(8 * 1_000_000, box("free"))]),
};

test("a file made to use up the memory or the time is given up soon", { timeout: 240_000 }, async (t) => {
  // In a process of its own, so what it takes can be told from what the test takes. With a cap, in case it is not given up.
  const code = `const { tableOf, endsEarly } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, "../src/video/demux.ts")).href)});
    const file = process.argv[1], kind = file.split(".").at(-1), start = process.memoryUsage.rss(), t0 = performance.now();
    let most = 0;
    const seen = setInterval(() => { most = Math.max(most, process.memoryUsage.rss()); }, 5);
    const t = await tableOf(file, kind); if (!t) await endsEarly(file, kind);
    clearInterval(seen);
    console.log(JSON.stringify([t ? t.samples.length : 0, Math.round((Math.max(most, process.memoryUsage.rss()) - start) / 1e6), Math.round(performance.now() - t0)]));`;
  for (const [name, make] of Object.entries(HARM)) {
    const file = await at(name, make());
    const r = spawnSync(process.execPath, ["--max-old-space-size=600", "--import", "tsx", "--input-type=module", "-e", code, file], { encoding: "utf8", timeout: 30_000 });
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    const [frames, mb, ms] = JSON.parse(r.stdout) as [number, number, number];
    t.diagnostic(`${name}: ${mb} MB, ${ms} ms`);
    assert.ok(mb < 200, `${name}: ${mb} MB`);
    assert.ok(ms < 15_000, `${name}: ${ms} ms`);
    // These two are only large, and hold what they say.
    assert.equal(frames > 0, name === "most.mp4" || name === "parts.mp4", `${name}: ${frames} frames`);
    await rm(file);
  }
});

test("a file whose frames lie on top of each other is refused, and one that shares a little is not", async () => {
  // Every frame is said to run to the end of the file.
  const heap = (n: number, fill: number) => {
    const of = (from: number) => { const t = table(n, from); t[2] = box("stsc", u32(0, 1, 1, 1, 1)); t[3] = box("stsz", u32(0, 0, n), u32(...Array.from({ length: n }, (_, i) => fill - i * FRAME))); t[4] = box("stco", u32(0, n), u32(...Array.from({ length: n }, (_, i) => from + i * FRAME))); return box("moov", trak(...t)); };
    return Buffer.concat([FTYP, of(FTYP.length + of(0).length + 8), box("mdat", Buffer.alloc(fill, 1))]);
  };
  await assert.rejects(tableOf(await at("heap.mp4", heap(100, 1_000_000)), "mp4"), Heaped);
  assert.equal((await tableOf(await at("shares.mp4", heap(10, 5_000)), "mp4"))?.samples.length, 10);
});
