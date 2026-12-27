// Videos that do not open: the reason is read from the file itself, so that the user learns what to do.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { CheckContext } from "../src/checks/page.js";
import { lacksIndex, pictureCodec } from "../src/video/demux.js";
import { Clock, openVideo } from "../src/video/open.js";

let dir: string;
let ctx: CheckContext;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "di-video-phone-"));
  ctx = { baseDir: dir, outDir: join(dir, "out"), readPath: (p) => join(dir, p), pageUrl: (u) => u };
});
after(() => rm(dir, { recursive: true, force: true }));

const u32 = (...n: number[]): Buffer => { const b = Buffer.alloc(n.length * 4); n.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const box = (type: string, ...body: Buffer[]): Buffer => { const b = Buffer.concat(body); return Buffer.concat([u32(b.length + 8), Buffer.from(type, "latin1"), b]); };
const FTYP = box("ftyp", Buffer.from("isom"), u32(0));
const track = (handler: string, codec: string): Buffer => box("trak", box("mdia", box("hdlr", u32(0, 0), Buffer.from(handler), Buffer.alloc(13)), box("minf", box("stbl", box("stsd", u32(0, 1), box(codec, Buffer.alloc(78)))))));
const film = box("mdat", Buffer.alloc(4000, 1));

const at = async (name: string, ...data: Buffer[]): Promise<string> => { const f = join(dir, name); await writeFile(f, Buffer.concat(data)); return f; };

test("an mp4 without its index is told from one that has it, or that nobody can tell about", async () => {
  const moov = box("moov", track("vide", "avc1"));
  assert.equal(await lacksIndex(await at("whole.mp4", FTYP, film, moov)), false);
  assert.equal(await lacksIndex(await at("front.mp4", FTYP, moov, film.subarray(0, 100))), false);
  // The recording stopped in the middle of the frames: their part states more than there is, or "up to the end".
  assert.equal(await lacksIndex(await at("cut.mp4", FTYP, film.subarray(0, 900))), true);
  assert.equal(await lacksIndex(await at("open.mp4", FTYP, u32(0), Buffer.from("mdat"), Buffer.alloc(500, 1))), true);
  assert.equal(await lacksIndex(await at("noise.mp4", FTYP, Buffer.alloc(500, 7))), false);
});

test("such a file is refused at once, with what to do", async () => {
  await at("broken.mp4", FTYP, film.subarray(0, 900));
  await assert.rejects(openVideo(ctx, "broken.mp4", new Clock(30)), /broken\.mp4 has no index.*not finished.*record it again/);
});

test("the codec of the picture is read from an mp4 or mov, and a file with only sound has none", async () => {
  assert.equal(await pictureCodec(await at("pro.mov", FTYP, film, box("moov", track("soun", "mp4a"), track("vide", "apcn"))), "mp4"), "apcn");
  assert.equal(await pictureCodec(await at("sound.mp4", FTYP, box("moov", track("soun", "mp4a"))), "mp4"), "");
  assert.equal(await pictureCodec(await at("none.mp4", FTYP, film), "mp4"), undefined);
});

test("the codec of the picture is read from a mkv or webm", async () => {
  // One byte of length is enough for parts this small.
  const part = (id: number[], ...body: Buffer[]): Buffer => { const b = Buffer.concat(body); return Buffer.concat([Buffer.from([...id, 0x80 | b.length]), b]); };
  const head = part([0x1a, 0x45, 0xdf, 0xa3]);
  const entry = (type: number, codec: string) => part([0xae], part([0x83], Buffer.from([type])), part([0x86], Buffer.from(codec)));
  const mkv = (...entries: Buffer[]) => [head, part([0x18, 0x53, 0x80, 0x67], part([0x16, 0x54, 0xae, 0x6b], ...entries))];
  assert.equal(await pictureCodec(await at("hevc.mkv", ...mkv(entry(2, "A_OPUS"), entry(1, "V_MPEGH/ISO/HEVC"))), "webm"), "V_MPEGH/ISO/HEVC");
  assert.equal(await pictureCodec(await at("sound.mkv", ...mkv(entry(2, "A_OPUS"))), "webm"), "");
});
