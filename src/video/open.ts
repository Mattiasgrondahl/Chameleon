// A local video as a list of pictures with their real times.
//
// The browser that is installed anyway decodes the file. It gets the file through a file input, in a page
// that may load nothing else, so nothing is uploaded and nothing is fetched. A frame rate is never assumed:
// every picture carries the time the decoder reported for it, also when another time was asked for.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import sharp from "sharp";
import { z } from "zod";
import { InputError, launchBrowser, plainText } from "../capture.js";
import type { CheckContext } from "../checks/page.js";
import { finite, loadRaster, MAX_RASTER_PIXELS } from "../scene/common.js";
import type { Rect } from "../types.js";
import { endsEarly, Heaped, lacksIndex, pictureCodec, tableOf, type Track } from "./demux.js";

export const MAX_VIDEO_BYTES = 2_000_000_000;
export const MAX_DURATION_MS = 4 * 3_600_000;
export const MAX_SEQUENCE = 2_000;
const OPEN_MS = 30_000;
const NOTHING_MS = 400;
/** So much later than the time limit a step inside the browser is given up. Most steps are done long before. */
const GRACE_MS = 2_000;
const SEEK_MS = 15_000;

const path = z.string().min(1).max(1000);
const time = finite.min(0).max(MAX_DURATION_MS);
export const timeSchema = time;

/** A video file, a list of pictures with times, or a folder of pictures with the rate they were saved at. */
export const videoSchema = z.union([
  path,
  z.object({ frames: z.array(z.object({ t: time, image: path }).strict()).min(1).max(MAX_SEQUENCE) }).strict(),
  z.object({ folder: path, fps: z.number().positive().max(1000) }).strict(),
]);
export type VideoInput = z.output<typeof videoSchema>;

/** One picture, RGBA. `t` is the time the frame really has, in ms. */
export interface Picture {
  t: number;
  width: number;
  height: number;
  data: Uint8Array;
}

export interface GrabOptions {
  /** Width of the picture that comes back. Never larger than the frame. */
  width?: number;
  /** Part of the frame, in px of the frame. */
  crop?: Rect;
  /**
   * The last frame that starts at or before the time asked. Without it a neighbour can come back in a file
   * with uneven times, with its own true time all the same. It costs a few seeks more.
   */
  exact?: boolean;
}

export interface VideoSource {
  kind: "video" | "frames";
  /** File name only: folders say who somebody is. */
  name: string;
  /** Digest of the content. Two names for the same file are one video. */
  sha: string;
  bytes: number;
  width: number;
  height: number;
  durationMs: number;
  /** The file is cut off. Its frames end at `at`, ms; `says`: the length it states, when that is clearly longer. */
  breaks?: { at: number; says?: number };
  /** The time of every frame, in order, where the file itself tells them. */
  times?: readonly number[];
  /** Pictures at these times, in the order asked. A time between two frames gives the frame shown then. */
  grab(times: readonly number[], o?: GrabOptions): AsyncGenerator<Picture>;
  /** Every frame from one time to another, at most `max`. */
  every(from: number, to: number, max: number, o?: GrabOptions): AsyncGenerator<Picture>;
  close(): Promise<void>;
}

/** The time for a run is used up, or the caller gave up. */
export class Stopped extends Error {}

export class Clock {
  private readonly end: number;
  constructor(seconds: number, private readonly signal?: AbortSignal) {
    this.end = Date.now() + seconds * 1000;
  }
  /** Was it cancelled, or is it this many ms past the end? For work that cannot be stopped half way. */
  past(ms: number): boolean {
    return !!this.signal?.aborted || Date.now() > this.end + ms;
  }
  get over(): boolean {
    return !!this.signal?.aborted || Date.now() > this.end;
  }
  /** Stop here, unless there is time left. */
  check(): void {
    if (this.signal?.aborted) throw new Stopped("The run was cancelled.");
    if (Date.now() > this.end) throw new Stopped("The time limit of this run was reached. Give a shorter range, or a larger \"seconds\".");
  }
}

export const round3 = (n: number): number => Math.round(n * 1000) / 1000;

const NO_LINK = "A web address cannot be opened: this tool works offline and downloads nothing. Save the video as a file in the project when you may, and pass its path. A transcript can be passed as .srt, .vtt or .txt.";

export async function openVideo(ctx: CheckContext, input: VideoInput, clock: Clock, label = "video", quick = true): Promise<VideoSource> {
  if (typeof input !== "string") return "frames" in input ? sequence(ctx, input.frames, label, clock) : folder(ctx, input.folder, input.fps, label, clock);
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(input) || /^(www\.[^/\\]+\/|(m\.)?youtube\.com\/|youtu\.be\/)/i.test(input)) throw new InputError(`${label}: ${NO_LINK}`);
  if (plainText(input) !== input) throw new InputError(`${label}: the file name holds control characters.`);
  const file = ctx.readPath(input);
  const name = basename(file);
  const info = await stat(file).catch(() => undefined);
  if (info?.isDirectory()) throw new InputError(`${label}: ${name} is a folder. For a folder of pictures write {"folder": "...", "fps": 30} with the rate they were saved at.`);
  if (!info?.isFile()) throw new InputError(`${label}: ${name} was not found.`);
  if (info.size > MAX_VIDEO_BYTES) throw new InputError(`${label}: ${name} is ${Math.round(info.size / 1e6)} MB; at most ${MAX_VIDEO_BYTES / 1e6} MB are read. Cut out the part that matters.`);
  if (!info.size) throw new InputError(`${label}: ${name} is empty.`);
  const kind = await sniff(file);
  if (kind === "gif" || kind === "webp") return animated(file, name, info.size, label, clock);
  if (kind !== "mp4" && kind !== "webm") throw new InputError(`${label}: ${name} is ${kind ? `an ${kind} file`.replace("an s", "a s") : "not a video this tool knows"}. It reads mp4, mov, webm, mkv, GIF, and folders of PNG or JPEG frames.`);
  // Said here: the browser would only say that it cannot decode the file, or give up after a long wait.
  if (kind === "mp4" && (await lacksIndex(file))) throw new InputError(`${label}: ${name} has no index (the "moov" part): the recording was not finished, or the end of the file is missing. Copy it again from where it was recorded, or record it again.`);
  const sha = await shaOf(file, clock);
  // The table is also read when it is not used: a file that is made to do harm is found by it.
  const table = await tableOf(file, kind, () => clock.check()).catch((err) => {
    if (err instanceof Heaped) throw new InputError(`${label}: ${name} is damaged: it states far more frames than it holds. Save it again with another program.`);
    throw err;
  });
  const track = quick ? table : undefined;
  return decode(ctx, file, name, info.size, sha, clock, label, track, track ? !!track.cut : await endsEarly(file, kind));
}

async function sniff(file: string): Promise<string | undefined> {
  const h = await open(file, "r");
  try {
    const b = Buffer.alloc(16);
    await h.read(b, 0, 16, 0);
    const s = b.toString("latin1");
    if (["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(s.slice(4, 8))) return "mp4";
    if (b.readUInt32BE(0) === 0x1a45dfa3) return "webm";
    if (s.startsWith("GIF8")) return "gif";
    if (s.startsWith("RIFF")) return s.slice(8, 12) === "WEBP" ? "webp" : s.slice(8, 11) === "AVI" ? "AVI" : undefined;
    if (s.startsWith("\x89PNG") || b.readUInt16BE(0) === 0xffd8) return "single picture";
    return undefined;
  } finally {
    await h.close();
  }
}

async function shaOf(file: string, clock: Clock): Promise<string> {
  const hash = createHash("sha256");
  for await (const part of createReadStream(file, { highWaterMark: 1 << 20 })) {
    clock.check();
    hash.update(part as Buffer);
  }
  return hash.digest("hex");
}

// ---- Video files ---------------------------------------------------------------------------------

/**
 * Runs in the page. A seek waits for the frame itself (requestVideoFrameCallback), which also tells the time
 * that frame has in the file. "seeked" alone says where the clock is, not which frame is shown.
 */
const PLAYER = `(async () => {
  const file = document.getElementById("f").files[0];
  const url = URL.createObjectURL(file);
  const make = async () => {
    const v = document.createElement("video");
    v.muted = true; v.preload = "auto"; v.src = url;
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error("media " + (v.error ? v.error.code + " " + v.error.message : "?"))); });
    return v;
  };
  const v = await make();
  if (!v.videoWidth) throw new Error("only sound");
  const say = (e) => new Error("media " + (v.error ? v.error.code + " " + v.error.message : e));
  const seek = (ms) => new Promise((ok, no) => {
    let t = null, there = false, timer;
    const done = () => { clearTimeout(timer); v.onseeked = v.onerror = null; ok(t); };
    const id = v.requestVideoFrameCallback((_, m) => { t = m.mediaTime * 1000; if (there) done(); });
    // Past the last frame there is nothing to show, and then no frame is ever reported.
    v.onseeked = () => { there = true; if (t !== null) return done(); clearTimeout(timer); timer = setTimeout(() => { v.cancelVideoFrameCallback(id); done(); }, ${NOTHING_MS}); };
    v.onerror = () => { clearTimeout(timer); no(say("error")); };
    timer = setTimeout(() => { v.onseeked = v.onerror = null; no(say("no frame at " + ms + " ms")); }, ${SEEK_MS});
    v.currentTime = Math.max(0, ms) / 1000;
  });
  if (!Number.isFinite(v.duration)) { await seek(1e12).catch(() => undefined); }
  // A file that was cut off can have a good start and not one picture.
  const opened = await seek(0.5);
  if (opened === null) throw new Error("no picture");
  const canvas = document.createElement("canvas");
  let g;
  // Smaller step by step, never to less than half at once. The browser smooths a picture in one go only when the
  // player itself is drawn, and not with every graphics chip: fine patterns then flicker as if they moved.
  const steps = [];
  const small = (p, o) => {
    let from = p, x = o.x, y = o.y, sw = o.sw, sh = o.sh;
    for (let n = 0; sw >= 2 * o.w && sh >= 2 * o.h && (sw > 2 * o.w || sh > 2 * o.h); n++) {
      const w = Math.max(o.w, Math.round(sw / 2)), h = Math.max(o.h, Math.round(sh / 2));
      let c = steps[n];
      if (!c || c.canvas.width !== w || c.canvas.height !== h) {
        const k = document.createElement("canvas");
        k.width = w; k.height = h;
        c = steps[n] = k.getContext("2d", { willReadFrequently: true });
        // The frame takes the place of the one before it, also where it lets something through.
        c.globalCompositeOperation = "copy";
      }
      c.drawImage(from, x, y, sw, sh, 0, 0, w, h);
      from = c.canvas; x = y = 0; sw = w; sh = h;
    }
    g.drawImage(from, x, y, sw, sh, 0, 0, o.w, o.h);
  };
  // A frame is drawn at the moment it is found. The browser does not always show it again for the same place.
  const draw = (o, from = v) => {
    if (!g || canvas.width !== o.w || canvas.height !== o.h) { canvas.width = o.w; canvas.height = o.h; g = canvas.getContext("2d", { willReadFrequently: true }); g.imageSmoothingQuality = "high"; }
    // A frame taken out of the player is made smaller in the same way on every computer. The player itself is not.
    let f = from;
    if (from === v && typeof VideoFrame !== "undefined") try { f = new VideoFrame(v); } catch { f = v; }
    try {
      // One that lies on its side has other lengths. The player turns it.
      const p = f !== from && (f.displayWidth !== v.videoWidth || f.displayHeight !== v.videoHeight || f.rotation || f.flip) ? v : f;
      small(p, o);
    } finally { if (f !== from) f.close(); }
  };
  const read = (o) => {
    const d = new Uint8Array(g.getImageData(0, 0, o.w, o.h).data.buffer);
    if (d.toBase64) return d.toBase64();
    let s = "";
    for (let i = 0; i < d.length; i += 24576) s += btoa(String.fromCharCode.apply(null, d.subarray(i, i + 24576)));
    return s;
  };
  const end = v.duration * 1000;
  // From here on there are no pictures, and this is the last place that had one. Counted, because one look can fail.
  let over = null;
  // ---- Straight through: every frame is decoded once, in order, with the time from the file. ----
  let table, dec, next = 0, last = -1, ready = [], broken = null, wake = null, ended = false;
  const drop = () => { for (const f of ready) f.close(); ready = []; if (dec && dec.state !== "closed") dec.close(); dec = null; };
  const start = (k) => {
    drop(); next = k; last = -1; ended = false;
    const mine = new VideoDecoder({
      output: (f) => { if (mine !== dec) return f.close(); ready.push(f); if (wake) wake(); },
      error: (e) => { if (mine !== dec) return; broken = e; if (wake) wake(); },
    });
    dec = mine; dec.ondequeue = () => { if (wake) wake(); };
    dec.configure(table.config);
  };
  const us = (i) => Math.round(table.t[i] * 1000);
  // The frame with this time, or null if the decoder gives none for it. It has to be closed.
  const one = async (i) => {
    const want = us(i);
    let k = i;
    while (!table.key[k]) k--;
    if (!dec || want <= last || k > next) start(k);
    for (;;) {
      if (broken) throw broken;
      while (ready.length) {
        const f = ready[0];
        if (f.timestamp > want + 1) return null;
        ready.shift(); last = f.timestamp;
        if (f.timestamp >= want - 1) return f;
        f.close();
      }
      if (next < table.t.length && dec.decodeQueueSize < 6) {
        const n = next++, d = await file.slice(table.at[n], table.at[n] + table.size[n]).arrayBuffer();
        dec.decode(new EncodedVideoChunk({ type: table.key[n] ? "key" : "delta", timestamp: us(n), data: d }));
        // Lets a frame that is ready come out before more is put in.
        if (n % 4 === 3) await new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = ok; c.port2.postMessage(0); });
      } else if (next >= table.t.length && ended) return null;
      else if (next >= table.t.length) { ended = true; await dec.flush(); }
      else await new Promise((ok, no) => { const timer = setTimeout(() => no(new Error("the decoder stands still")), ${SEEK_MS}); wake = () => { clearTimeout(timer); wake = null; ok(); }; });
    }
  };
  globalThis.di = {
    async table(x) {
      if (typeof VideoDecoder === "undefined") return false;
      const config = { codec: x.codec, codedWidth: x.width, codedHeight: x.height, hardwareAcceleration: "prefer-software" };
      if (x.description) config.description = Uint8Array.from(atob(x.description), (c) => c.charCodeAt(0));
      // Many files do not say how their colours are meant. Then the player's reading of them counts.
      const shown = new VideoFrame(v);
      config.colorSpace = shown.colorSpace.toJSON();
      shown.close();
      if (!(await VideoDecoder.isConfigSupported(config).catch(() => ({}))).supported) return false;
      if (x.width !== v.videoWidth || x.height !== v.videoHeight) return false;
      table = { ...x, config };
      // The player and the table have to agree on the first frame, its time and its picture. Else the player is right.
      let first = 0;
      for (let i = 1; i < Math.min(64, x.t.length); i++) if (x.t[i] < x.t[first]) first = i;
      if (Math.abs(opened - x.t[first]) >= 1.5) return false;
      const o = { x: 0, y: 0, sw: x.width, sh: x.height, w: 64, h: 36 };
      const pixels = () => g.getImageData(0, 0, o.w, o.h).data;
      draw(o);
      const want = pixels();
      const f = await one(first);
      if (!f) return false;
      try { draw(o, f); } finally { f.close(); }
      const got = pixels();
      let off = 0;
      for (let i = 0; i < got.length; i++) off += Math.abs(got[i] - want[i]);
      // Other colours: the player's pictures count then, and the times of the table are still right.
      return off / got.length < 1.5 || "times";
    },
    async frames(list, o) {
      const out = [];
      for (const i of list) {
        const f = await one(i);
        if (!f) { out.push(null); continue; }
        if (f.displayWidth !== v.videoWidth || f.displayHeight !== v.videoHeight) { f.close(); throw new Error("another size"); }
        try { draw(o, f); } finally { f.close(); }
        out.push({ t: table.t[i], d: read(o) });
      }
      return out;
    },
    size: { width: v.videoWidth, height: v.videoHeight, end },
    // The browser can show a frame some way after its own time (webm has no lengths of frames). What it shows
    // and the time it names always belong together, so that pair is what counts. "exact" looks a bit
    // further for the last frame that starts at or before the time asked.
    async at(list, o, exact) {
      const out = [];
      for (const ms of list) try {
        // A frame's own time, rounded, must not give the one before it.
        let p = Math.min(ms, end) + 0.5, lo = p, hi = null;
        if (over && over.seen > 2 && p >= over.from) p = lo = over.at;
        let t = await seek(p);
        if (t !== null) draw(o);
        if (exact) {
          if (t === null) t = -1;
          for (let step = 8; p + step <= end + 1 && step < 600; step *= 2) {
            const n = await seek(p + step);
            if (n === null || n > ms + 0.5) { hi = p + step; break; }
            t = n; lo = p + step; draw(o);
            if (ms - t < 1) { hi = lo; break; }
          }
          while (hi !== null && hi - lo > 4) {
            const m = (lo + hi) / 2, n = await seek(m);
            if (n === null || n > ms + 0.5) hi = m; else { t = n; lo = m; draw(o); }
          }
          if (t < 0) t = null;
        }
        // The very end can be past the last frame: go back until there is one.
        if (t === null && over && p >= over.from) { t = await seek(over.at); if (t !== null) { over.seen++; draw(o); } }
        for (let back = 10; t === null && back < 5000; back *= 2) {
          t = await seek(Math.max(0, p - back));
          if (t === null) continue;
          draw(o);
          // A place that is shown already reports no frame. Coming from another one it does.
          const again = await seek(p);
          if (again !== null && again > t) { t = again; draw(o); break; }
          if (back > 1000) over = { from: p, at: Math.max(0, p - back), seen: 1 };
        }
        if (t === null) throw new Error("no frame near " + ms + " ms");
        out.push({ t, d: read(o) });
      } catch (err) {
        // What came before the damage is good. The next call says what is wrong.
        if (!out.length) throw err;
        break;
      }
      return out;
    },
    // The time of the last frame there is, in a file that is cut off.
    async last() {
      let lo = 0.5, hi = end, t = opened;
      while (hi - lo > 10) {
        const m = (lo + hi) / 2;
        const n = await seek(m).catch(async () => { v.src = url; await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; }); return null; });
        if (n === null) hi = m; else { lo = m; t = n; }
      }
      return t;
    },
    // Frame by frame. "p" is a time at which the frame "from" is shown, "least" the shortest distance so far.
    async walk(from, p, to, least, n, o) {
      const out = [];
      const near = () => Math.max(8, least);
      for (let i = 0; i < n; i++) try {
        let lo = p, hi = null, r = null;
        for (let step = near() * 1.02; ; step *= 1.6) {
          const q = Math.min(p + step, end + 1);
          let t = await seek(q);
          for (let k = 0; k < 3 && t === null && q < end - 1; k++) t = await seek(q);
          if (t === null && q >= end - 1) return { out, p, least, done: true };
          if (t !== null && t > from + 0.01) { r = t; hi = q; draw(o); break; }
          lo = q;
          if (q > end) return { out, p, least, done: true };
        }
        while (r - from > near() * 1.25 && hi - lo > 4) {
          const m = (lo + hi) / 2, t = await seek(m);
          if (t > from + 0.01 && t <= r) { r = t; hi = m; draw(o); } else lo = m;
        }
        if (r > to + 0.5) return { out, p, least, done: true };
        out.push({ t: r, d: read(o) });
        least = Math.min(least || 1e9, r - from);
        from = r; p = hi;
      } catch (err) {
        if (!out.length) throw err;
        break;
      }
      return { out, p, least, done: false };
    },
  };
  return globalThis.di.size;
})()`;

/** What players call the codecs that phones, cameras and editing programs write and a browser may lack. */
const CODECS: [RegExp, string][] = [
  [/^(ap[c4][ohnsx]|V_PRORES)$/, "Apple ProRes"],
  [/^(hvc1|hev1|V_MPEGH\/ISO\/HEVC)$/, "HEVC (H.265)"],
  [/^dvh[1e]$/, "Dolby Vision"],
  [/^(mp4v|V_MPEG4\/ISO\/(SP|ASP|AP))$/, "MPEG-4 Part 2"],
  [/^(jpeg|mjp[ab]|V_MJPEG)$/, "Motion JPEG"],
];

/** Why a file the player opened shows no picture. The file itself says whether it has one. */
async function noPicture(file: string, kind: "mp4" | "webm"): Promise<string> {
  const codec = await pictureCodec(file, kind);
  const again = "Save it again as H.264 MP4 or WebM, or pass a folder of PNG frames.";
  if (codec === "") return "has only sound. This tool measures pictures: pass a file that has a picture.";
  if (codec === undefined) return `has only sound, or a picture in a codec this browser does not have. ${again}`;
  // The name comes out of the file. One that is not known could be any sentence, so only the four letters of an MP4 are repeated.
  const known = CODECS.find(([r]) => r.test(codec))?.[1] ?? (codec.length === 4 ? codec.trim() : "one that this tool does not know");
  return `has a picture in a codec this browser does not have (${known}). ${again}`;
}

/** A name that can never exist, so nothing could be reached even without the rule that answers for it. */
const HOME = "https://video.invalid/";
const EMPTY = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; media-src blob:; webrtc 'block'"><input type="file" id="f">`;
/** What the page may not load, the browser cannot reach either: every connection goes to a proxy that is not there. */
const NOWHERE = ["--proxy-server=127.0.0.1:9", "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"];
/** Some graphics chips refuse files that are whole, such as VP9 with the full range of colours. */
const NO_CHIP = "--disable-accelerated-video-decode";
class Refused extends InputError {}
/** More frames than this in one file are looked up by time: the table itself would be the slow part. */
const MOST_IN_TABLE = 400_000;

interface Raw {
  t: number;
  d: string;
}

/** So much of one video's frames is kept, in characters of base64, which is a byte each. */
const KEPT = 96_000_000;

/** Frames read straight through once. Following a thing and comparing two clips ask for the same ones again. */
export class Kept<T extends { d: string }> {
  private readonly frames = new Map<string, T>();
  private held = 0;
  constructor(private readonly most = KEPT) {}
  /** The frames with these numbers at one size. Only those that are not held are read, and null stays null. */
  async read(size: string, list: readonly number[], read: (rest: number[]) => Promise<(T | null)[]>): Promise<(T | null)[]> {
    const rest = [...new Set(list)].filter((i) => !this.frames.has(`${size}:${i}`));
    const got = rest.length ? await read(rest) : [];
    const fresh = new Map(rest.map((i, k) => [i, got[k] ?? null]));
    for (const [i, r] of fresh) {
      // Another read can have brought it in the meantime, and it must be counted once.
      if (!r || this.held + r.d.length > this.most || this.frames.has(`${size}:${i}`)) continue;
      this.frames.set(`${size}:${i}`, r);
      this.held += r.d.length;
    }
    return list.map((i) => this.frames.get(`${size}:${i}`) ?? fresh.get(i) ?? null);
  }
  clear(): void {
    this.frames.clear();
    this.held = 0;
  }
}

type Opening = [ctx: CheckContext, file: string, name: string, bytes: number, sha: string, clock: Clock, label: string, track: Track | undefined, cut: boolean];
/** With the graphics chip, and without it when that refuses the file. Not without it from the start: its other decoder gives up a whole H.264 file that is only cut off. */
async function decode(...o: Opening): Promise<VideoSource> {
  try {
    return await decodeWith([], ...o);
  } catch (err) {
    if (!(err instanceof Refused)) throw err;
    o[5].check();
    return decodeWith([NO_CHIP], ...o);
  }
}
async function decodeWith(args: string[], ...[ctx, file, name, bytes, sha, clock, label, track, cut]: Opening): Promise<VideoSource> {
  const browser: Browser = await launchBrowser(ctx.browser ?? "auto", { launch: (o) => chromium.launch({ ...o, args: [...(o.args ?? []), ...NOWHERE, ...args] }) });
  const close = () => browser.close().catch(() => undefined);
  try {
    const context = await browser.newContext({ offline: true, acceptDownloads: false, serviceWorkers: "block" });
    // Nothing is loaded over the network, whatever the file says.
    // The one page is made here. It has an https name, because browsers give VideoDecoder only to such pages.
    await context.route("**/*", (r) => (r.request().url() === HOME && r.request().isNavigationRequest() ? r.fulfill({ contentType: "text/html", body: EMPTY }) : r.abort()));
    const page: Page = await context.newPage();
    page.setDefaultTimeout(OPEN_MS);
    await page.goto(HOME);
    await page.setInputFiles("#f", file);
    // There is one player and one decoder. Two that ask at the same time take turns, or each would lead the other away.
    let turn: Promise<unknown> = Promise.resolve();
    const call = <T>(what: string, ms: number): Promise<T> => {
      const run = (): Promise<T> => {
        let timer: NodeJS.Timeout, watch: NodeJS.Timeout;
        const late = new Promise<never>((_, no) => {
          timer = setTimeout(() => no(new Error("late")), ms);
          // One step can take long in a file made for it. The browser goes with it, or it would go on by itself.
          watch = setInterval(() => {
            if (!clock.past(GRACE_MS)) return;
            clearInterval(watch);
            void close();
            try { clock.check(); } catch (err) { no(err as Error); }
          }, 200);
        });
        return Promise.race([page.evaluate(what) as Promise<T>, late]).finally(() => { clearTimeout(timer); clearInterval(watch); });
      };
      const mine = turn.then(run);
      turn = mine.catch(() => undefined);
      return mine;
    };
    let size: { width: number; height: number; end: number };
    try {
      size = await call(PLAYER, OPEN_MS);
    } catch (err) {
      if (err instanceof Stopped) throw err;
      const why = err instanceof Error ? err.message : String(err);
      if (why === "late") throw new InputError(`${label}: ${name} did not open within ${OPEN_MS / 1000} s.`);
      // The first bytes tell the two apart: WebM and MKV begin the same way.
      if (why.includes("only sound")) throw new InputError(`${label}: ${name} ${await noPicture(file, (await sniff(file)) === "webm" ? "webm" : "mp4")}`);
      throw new Refused(`${label}: ${name} cannot be decoded here. The file is damaged, cut off, or uses a codec this browser does not have. H.264, VP8, VP9 and AV1 usually work. Save it again in one of these, or pass a folder of frames.`);
    }
    if (size.width * size.height > MAX_RASTER_PIXELS) throw new InputError(`${label}: ${name} is ${size.width}x${size.height} px, more than ${MAX_RASTER_PIXELS / 1e6} million pixels.`);
    if (!Number.isFinite(size.end) || size.end <= 0) throw new InputError(`${label}: the length of ${name} cannot be read. Save the file again with another program.`);
    if (size.end > MAX_DURATION_MS) throw new InputError(`${label}: ${name} is longer than ${MAX_DURATION_MS / 3_600_000} hours. Cut out the part that matters.`);
    const { width, height } = size;
    // A long last picture is common in recordings. So only a file that is cut off is said to be too short.
    let breaks: VideoSource["breaks"];
    if (cut) {
      const t = track?.samples.map((s) => s.t).sort((a, b) => a - b);
      const gap = t && t.length > 1 ? (t[t.length - 1] - t[0]) / (t.length - 1) : 40;
      const last = t ? t[t.length - 1] : await call<number>("di.last()", 60_000).catch(() => undefined);
      if (last !== undefined) {
        const at = round3(Math.min(track?.lostFrom ?? Infinity, last + gap, size.end));
        breaks = { at, ...(size.end - at > Math.max(100, 3 * gap) ? { says: round3(size.end) } : {}) };
      }
    }
    const length = breaks?.says ? breaks.at : size.end;
    const cutOf = (o: GrabOptions = {}) => {
      const c = cropIn(o.crop, width, height, label);
      const w = Math.max(1, Math.min(c.width, Math.round(o.width ?? c.width)));
      return { x: c.x, y: c.y, sw: c.width, sh: c.height, w, h: Math.max(1, Math.round((c.height * w) / c.width)) };
    };
    const picture = (r: Raw, c: { w: number; h: number }): Picture => ({ t: round3(r.t), width: c.w, height: c.h, data: bytesOf(r.d, c.w * c.h * 4) });
    /** Large pictures one at a time, small ones in groups: each call has a cost of its own. */
    const group = (c: { w: number; h: number }) => Math.max(1, Math.min(12, Math.floor(1_000_000 / (c.w * c.h))));
    let good = -1;
    const failed = (err: unknown): never => {
      if (err instanceof Stopped || err instanceof InputError) throw err;
      // The latest frame that came back is not how far the file can be read: nobody asked for the ones in between.
      if (good >= 0) throw new Stopped(`${label}: ${name} stopped decoding. A frame at ${Math.floor(good)} ms was still read. The file may be damaged after that.`);
      throw new InputError(`${label}: ${name} stopped decoding part of the way. The file may be damaged there. Give a range before that point.`);
    };
    // The shown order: which sample is on screen from which time.
    let order: { t: number; i: number }[] | undefined;
    let listed: number[] | undefined;
    if (track && track.samples.length <= MOST_IN_TABLE) {
      const l = track.samples;
      const given = { codec: track.codec, description: track.description, width: track.width, height: track.height, t: l.map((x) => x.t), at: l.map((x) => x.at), size: l.map((x) => x.size), key: l.map((x) => (x.key ? 1 : 0)) };
      const agrees = await call<boolean | "times">(`di.table(${JSON.stringify(given)})`, OPEN_MS).catch(() => false);
      const all = l.map((x, i) => ({ t: x.t, i })).filter((x) => x.t >= 0 && x.t < (track.lostFrom ?? Infinity)).sort((a, b) => a.t - b.t);
      if (agrees && all.length) listed = all.map((x) => round3(x.t));
      if (agrees === true && all.length) order = all;
    }
    const shownAt = (t: number) => {
      let [lo, hi] = [0, order!.length - 1];
      while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (order![m].t <= t + 0.5) lo = m;
        else hi = m - 1;
      }
      return lo;
    };
    const kept = new Kept<Raw>();
    /** Null: this frame has no picture of its own. Undefined: the way straight through does not work for this file. */
    const straight = async (at: number[], c: ReturnType<typeof cutOf>): Promise<(Raw | null)[] | undefined> => {
      try {
        return await kept.read(JSON.stringify(c), at.map((k) => order![k].i), (rest) => call<(Raw | null)[]>(`di.frames(${JSON.stringify(rest)}, ${JSON.stringify(c)})`, SEEK_MS * 2 + 6_000 * rest.length));
      } catch {
        clock.check();
        order = undefined;
        return undefined;
      }
    };
    return {
      kind: "video",
      name,
      sha,
      bytes,
      width,
      height,
      durationMs: round3(length),
      ...(breaks ? { breaks } : {}),
      ...(listed ? { times: listed } : {}),
      async *grab(times, o) {
        const c = cutOf(o);
        const n = group(c);
        for (let i = 0; i < times.length; i += n) {
          clock.check();
          const part = times.slice(i, i + n);
          const quick = order && (await straight(part.map(shownAt), c));
          if (quick?.every((x) => x)) {
            for (const r of quick) { good = Math.max(good, r!.t); yield picture(r!, c); }
            continue;
          }
          const got = await call<Raw[]>(`di.at(${JSON.stringify(part)}, ${JSON.stringify(c)}, ${!!o?.exact})`, SEEK_MS * 2 + 6_000 * part.length).catch(failed);
          for (const r of got) { good = Math.max(good, r.t); yield picture(r, c); }
          if (got.length < part.length) failed(undefined);
        }
      },
      async *every(from, to, max, o) {
        const c = cutOf(o);
        clock.check();
        if (order) {
          let [k, n, seen] = [shownAt(from), 0, -1];
          while (order && k < order.length && n < max && (n === 0 || order[k].t <= to + 0.5)) {
            clock.check();
            const part: number[] = [];
            for (let j = k; j < order.length && part.length < Math.min(group(c), max - n) && ((n === 0 && !part.length) || order[j].t <= to + 0.5); j++) part.push(j);
            const got = await straight(part, c);
            if (!got) break;
            for (const r of got) if (r) { good = Math.max(good, r.t); yield picture(r, c); n++; seen = r.t; }
            k += part.length;
          }
          if (order || n >= max) return;
          // The rest of the file is looked up by time.
          if (seen >= 0) { from = seen + 1; max -= n; const after = seen; for await (const p of (this as VideoSource).every(from, to, max + 1, o)) if (p.t > after + 0.5) yield p; return; }
        }
        const [first] = await call<Raw[]>(`di.at([${Number(from)}], ${JSON.stringify(c)}, true)`, SEEK_MS * 2).catch(failed);
        good = Math.max(good, first.t);
        yield picture(first, c);
        let [at, p, least, left] = [first.t, Math.min(from, length) + 0.5, 0, max - 1];
        while (left > 0) {
          clock.check();
          const n = Math.min(left, group(c));
          const r = await call<{ out: Raw[]; p: number; least: number; done: boolean }>(`di.walk(${at}, ${p}, ${Number(Math.min(to, length))}, ${least}, ${n}, ${JSON.stringify(c)})`, SEEK_MS * 2 + 8_000 * n).catch(failed);
          for (const x of r.out) { good = Math.max(good, x.t); yield picture(x, c); }
          if (r.done || !r.out.length) return;
          at = r.out[r.out.length - 1].t;
          least = r.least;
          p = r.p;
          left -= r.out.length;
        }
      },
      close: () => {
        kept.clear();
        return close();
      },
    };
  } catch (err) {
    await close();
    throw err;
  }
}

function bytesOf(text: string, size: number): Uint8Array {
  const b = Buffer.from(text, "base64");
  if (b.length !== size) throw new Error("a frame came back with the wrong size");
  return new Uint8Array(b.buffer, b.byteOffset, b.length);
}

/** A crop in whole px inside the frame. */
export function cropIn(c: Rect | undefined, width: number, height: number, label: string): Rect {
  if (!c) return { x: 0, y: 0, width, height };
  const x = Math.max(0, Math.floor(c.x));
  const y = Math.max(0, Math.floor(c.y));
  const r = Math.min(width, Math.ceil(c.x + c.width));
  const b = Math.min(height, Math.ceil(c.y + c.height));
  if (r <= x || b <= y) throw new InputError(`${label}: the region lies outside the picture, which is ${width}x${height} px.`);
  return { x, y, width: r - x, height: b - y };
}

// ---- Pictures as a video ---------------------------------------------------------------------------

interface Still {
  t: number;
  load: () => Promise<{ width: number; height: number; data: Uint8Array }>;
}

/** Pictures behave like a video: the one shown at a time is the last one that started before it. */
async function stills(list: Still[], name: string, sha: string, bytes: number, label: string, last: number, clock: Clock): Promise<VideoSource> {
  if (!list.length) throw new InputError(`${label}: there is no picture.`);
  for (let i = 1; i < list.length; i++) if (list[i].t <= list[i - 1].t) throw new InputError(`${label}: the times of the frames must grow. Frame ${i + 1} has ${list[i].t} ms after ${list[i - 1].t} ms.`);
  const first = await list[0].load();
  const { width, height } = first;
  // The last few pictures, because neighbours are asked for again and again.
  const near = new Map<number, { width: number; height: number; data: Uint8Array }>([[0, first]]);
  const at = async (i: number, o: GrabOptions = {}): Promise<Picture> => {
    clock.check();
    let p = near.get(i);
    if (!p) {
      p = await list[i].load();
      if (p.width !== width || p.height !== height) throw new InputError(`${label}: frame ${i + 1} is ${p.width}x${p.height} px and the first one ${width}x${height} px.`);
      near.set(i, p);
      if (near.size > 3) near.delete(near.keys().next().value as number);
    }
    const c = cropIn(o.crop, width, height, label);
    const w = Math.max(1, Math.min(c.width, Math.round(o.width ?? c.width)));
    const h = Math.max(1, Math.round((c.height * w) / c.width));
    if (w === width && h === height && !o.crop) return { t: list[i].t, width, height, data: p.data };
    const { data } = await sharp(p.data, { raw: { width, height, channels: 4 } }).extract({ left: c.x, top: c.y, width: c.width, height: c.height }).resize(w, h, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
    return { t: list[i].t, width: w, height: h, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
  };
  const indexAt = (t: number) => {
    let i = 0;
    while (i + 1 < list.length && list[i + 1].t <= t + 0.5) i++;
    return i;
  };
  return {
    kind: "frames",
    name,
    sha,
    bytes,
    width,
    height,
    durationMs: round3(last),
    times: list.map((x) => x.t),
    async *grab(times, o) {
      for (const t of times) yield await at(indexAt(t), o);
    },
    async *every(from, to, max, o) {
      for (let i = indexAt(from), n = 0; i < list.length && n < max && (n === 0 || list[i].t <= to + 0.5); i++, n++) yield await at(i, o);
    },
    close: async () => undefined,
  };
}

async function sequence(ctx: CheckContext, frames: { t: number; image: string }[], label: string, clock: Clock, name = "frames"): Promise<VideoSource> {
  const hash = createHash("sha256");
  let bytes = 0;
  for (const f of frames) {
    clock.check();
    const at = ctx.readPath(f.image);
    const s = await stat(at).catch(() => undefined);
    if (!s?.isFile()) throw new InputError(`${label}: the frame ${basename(f.image)} was not found.`);
    bytes += s.size;
    if (bytes > MAX_VIDEO_BYTES) throw new InputError(`${label}: the frames are larger than ${MAX_VIDEO_BYTES / 1e6} MB together.`);
    hash.update(`${f.t}:`);
    for await (const part of createReadStream(at)) hash.update(part as Buffer);
  }
  if (frames.length < 2) throw new InputError(`${label}: there is only one picture, and one picture shows no movement and no time. Give two or more, or look at a single picture with the image tools.`);
  const list = frames.map((f): Still => ({ t: f.t, load: () => loadRaster(ctx, f.image, label) }));
  const step = frames.length > 1 ? (frames[frames.length - 1].t - frames[0].t) / (frames.length - 1) : 0;
  return stills(list, name, hash.digest("hex"), bytes, label, frames[frames.length - 1].t + step, clock);
}

async function folder(ctx: CheckContext, dir: string, fps: number, label: string, clock: Clock): Promise<VideoSource> {
  const at = ctx.readPath(dir);
  if (!(await stat(at).catch(() => undefined))?.isDirectory()) throw new InputError(`${label}: ${basename(dir)} is not a folder.`);
  const names = (await readdir(at)).filter((n) => /^\.(png|jpe?g|webp)$/i.test(extname(n))).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  if (!names.length) throw new InputError(`${label}: the folder ${basename(dir)} has no PNG, JPEG or WebP pictures.`);
  if (names.length > MAX_SEQUENCE) throw new InputError(`${label}: the folder has ${names.length} pictures; at most ${MAX_SEQUENCE} are read.`);
  return sequence(ctx, names.map((n, i) => ({ t: round3((i * 1000) / fps), image: join(dir, n) })), label, clock, basename(at));
}

async function animated(file: string, name: string, size: number, label: string, clock: Clock): Promise<VideoSource> {
  if (size > 200_000_000) throw new InputError(`${label}: ${name} is too large for an animated picture. Save it as a video.`);
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part as Buffer);
  const m = await sharp(file, { limitInputPixels: MAX_RASTER_PIXELS }).metadata().catch(() => undefined);
  if (!m?.pages || m.pages < 2 || !m.delay) throw new InputError(`${label}: ${name} is a single picture or damaged, not an animation.`);
  if (m.pages > MAX_SEQUENCE) throw new InputError(`${label}: ${name} has ${m.pages} frames; at most ${MAX_SEQUENCE} are read.`);
  let t = 0;
  const list = Array.from({ length: m.pages }, (_, page): Still => {
    const start = t;
    // Browsers show a frame without a time, or below 20 ms, for 100 ms.
    const wait = m.delay![page] ?? 0;
    t += wait < 20 ? 100 : wait;
    return {
      t: start,
      load: async () => {
        const { data, info } = await sharp(file, { page, limitInputPixels: MAX_RASTER_PIXELS }).toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
      },
    };
  });
  return stills(list, name, hash.digest("hex"), size, label, t, clock);
}
