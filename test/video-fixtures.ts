// Clips for the video tests, drawn by code. Nothing here comes from a real video.
import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Browser } from "playwright";
import { launchBrowser } from "../src/capture.js";
import { Clock, openVideo, type GrabOptions, type Picture, type VideoSource } from "../src/video/open.js";

/** Colour of a pixel at a time. Coordinates are pixel centres. */
export type Paint = (x: number, y: number, t: number) => readonly [number, number, number];

/** A video made of a function, with exactly the frame times given: as exact as a test can be. */
export function painted(times: readonly number[], paint: Paint, size: { width?: number; height?: number; end?: number; name?: string } = {}): VideoSource & { drawn: number } {
  const [width, height] = [size.width ?? 320, size.height ?? 180];
  const last = times[times.length - 1];
  const end = size.end ?? last + (times.length > 1 ? last - times[times.length - 2] : 0);
  const shown = (t: number) => { let i = times.length - 1; while (i > 0 && times[i] > t + 0.5) i--; return i; };
  // A frame is painted once, with four points a pixel, so an edge between two pixels is a mix, as in a real
  // frame. Smaller pictures and parts are made from that, as a decoder does it.
  const whole = new Map<number, Float32Array>();
  const full = (i: number): Float32Array => {
    const had = whole.get(i);
    if (had) return had;
    const out = new Float32Array(width * height * 3);
    for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p += 3) for (const [dx, dy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const q = paint(x + dx, y + dy, times[i]);
      out[p] += q[0] / 4; out[p + 1] += q[1] / 4; out[p + 2] += q[2] / 4;
    }
    if (whole.size > 150) whole.delete(whole.keys().next().value as number);
    whole.set(i, out);
    return out;
  };
  const draw = (i: number, o: GrabOptions = {}): Picture => {
    self.drawn++;
    const c = o.crop ?? { x: 0, y: 0, width, height };
    const w = Math.max(1, Math.min(c.width, Math.round(o.width ?? c.width)));
    const h = Math.max(1, Math.round((c.height * w) / c.width));
    const src = full(i);
    const data = new Uint8Array(w * h * 4);
    if (w === width && h === height) {
      for (let p = 0, q = 0; p < data.length; p += 4, q += 3) { data[p] = src[q]; data[p + 1] = src[q + 1]; data[p + 2] = src[q + 2]; data[p + 3] = 255; }
      return { t: times[i], width: w, height: h, data };
    }
    const [kx, ky] = [c.width / w, c.height / h];
    for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) {
      const [x0, x1, y0, y1] = [c.x + x * kx, c.x + (x + 1) * kx, c.y + y * ky, c.y + (y + 1) * ky];
      let [r, g, b, n] = [0, 0, 0, 0];
      for (let j = Math.floor(y0); j < Math.min(height, y1 - 1e-6); j++) for (let k = Math.floor(x0); k < Math.min(width, x1 - 1e-6); k++) {
        const a = (Math.min(x1, k + 1) - Math.max(x0, k)) * (Math.min(y1, j + 1) - Math.max(y0, j));
        const q = (j * width + k) * 3;
        r += a * src[q]; g += a * src[q + 1]; b += a * src[q + 2]; n += a;
      }
      data[p] = r / n; data[p + 1] = g / n; data[p + 2] = b / n; data[p + 3] = 255;
    }
    return { t: times[i], width: w, height: h, data };
  };
  const self = {
    kind: "frames" as const, name: size.name ?? "painted", sha: "0".repeat(64), bytes: 1, width, height, durationMs: end, drawn: 0,
    async *grab(list: readonly number[], o?: GrabOptions) { for (const t of list) yield draw(shown(t), o); },
    async *every(from: number, to: number, max: number, o?: GrabOptions) { for (let i = shown(from), n = 0; i < times.length && n < max && (!n || times[i] <= to + 0.5); i++, n++) yield draw(i, o); },
    close: async () => undefined,
  };
  return self;
}

/** Evenly spaced frame times. */
export const rate = (fps: number, ms: number): number[] => Array.from({ length: Math.floor((ms * fps) / 1000) + 1 }, (_, i) => Math.round((i * 1_000_000) / fps) / 1000);
/** Times that jump about, always the same way. */
export const uneven = (ms: number): number[] => { const out = [0]; for (let i = 0; out[out.length - 1] < ms; i++) out.push(out[out.length - 1] + [17, 33, 50, 33, 84][i % 5]); return out; };

export const inBox = (x: number, y: number, bx: number, by: number, w: number, h = w) => x >= bx && x < bx + w && y >= by && y < by + h;
/** A busy, still background, so that a camera has something to hold on to. */
export const noise = (x: number, y: number, cell = 8): number => { const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)]; const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };

/**
 * A real file from the browser's own recorder. `draw` is the body of a function of (g, i) that paints frame i
 * on a canvas; every frame also carries its number as ten black and white squares in the first row.
 */
export async function record(file: string, frames: number, draw: string, o: { type?: string; width?: number; height?: number; waits?: number[]; number?: boolean } = {}): Promise<{ type: string } | undefined> {
  const [w, h, type] = [o.width ?? 320, o.height ?? 180, o.type ?? "video/webm;codecs=vp9"];
  const browser: Browser = await launchBrowser("auto");
  try {
    const page = await browser.newPage();
    await page.setContent(`<canvas id="c" width="${w}" height="${h}"></canvas>`);
    const data = (await page.evaluate(`(async () => {
      if (!MediaRecorder.isTypeSupported(${JSON.stringify(type)})) return null;
      const c = document.getElementById("c"), g = c.getContext("2d");
      const draw = (g, i) => { ${draw} };
      const s = c.captureStream(0), track = s.getVideoTracks()[0];
      const r = new MediaRecorder(s, { mimeType: ${JSON.stringify(type)}, videoBitsPerSecond: 6e6 });
      const parts = []; r.ondataavailable = (e) => parts.push(e.data);
      const waits = ${JSON.stringify(o.waits ?? [40])};
      r.start();
      for (let i = 0; i < ${frames}; i++) {
        draw(g, i);
        if (${o.number !== false}) for (let b = 0; b < 10; b++) { g.fillStyle = (i >> b) & 1 ? "#fff" : "#000"; g.fillRect(b * 16, 0, 16, 16); }
        track.requestFrame();
        await new Promise((ok) => setTimeout(ok, waits[i % waits.length]));
      }
      const stopped = new Promise((ok) => (r.onstop = ok)); r.stop(); await stopped;
      const b = new Uint8Array(await new Blob(parts).arrayBuffer());
      let t = ""; for (let i = 0; i < b.length; i += 8190) t += btoa(String.fromCharCode(...b.subarray(i, i + 8190)));
      return t;
    })()`)) as string | null;
    if (!data) return undefined;
    await writeFile(file, Buffer.from(data, "base64"));
    return { type };
  } finally {
    await browser.close();
  }
}

/** The number a frame of `record` carries. */
export function numberIn(p: Picture): number {
  let n = 0;
  const k = p.width / 320;
  for (let b = 0; b < 10; b++) if (p.data[(Math.floor(8 * k) * p.width + Math.floor((b * 16 + 8) * k)) * 4] > 128) n |= 1 << b;
  return n;
}

/** The recorder drops frames in its first half second, and a busy computer drops more. Footage with a hole while something moves would test the recorder and not the measuring, so it is thrown away and made again. */
export async function recordClean(file: string, shoot: () => Promise<unknown>, from: number, to: number, largest = 60): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await shoot();
    const src = await openVideo({ baseDir: dirname(file), outDir: dirname(file), readPath: (p) => p, pageUrl: (u) => u }, file, new Clock(60));
    const times: number[] = [];
    try {
      for await (const p of src.every(0, src.durationMs, 300, { width: 48 })) times.push(p.t);
    } finally {
      await src.close();
    }
    if (times[0] < 60 && times.every((t, k) => !k || t < from || times[k - 1] > to || t - times[k - 1] < largest)) return;
  }
  throw new Error("This computer is too busy to record a clean clip. Close other programs and try again.");
}

/** The same clip, but with the list of its frame times, as most files have it. */
export const listed = (times: readonly number[], paint: Paint, size?: Parameters<typeof painted>[2]): VideoSource & { drawn: number } => Object.assign(painted(times, paint, size), { times });
