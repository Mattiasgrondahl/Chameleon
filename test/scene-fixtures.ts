// Pictures for the scene tests, drawn from plain geometry. What is expected is worked out by hand in the
// tests, never read from the inspectors.
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import sharp from "sharp";
import type { CheckContext } from "../src/checks/page.js";

export type RGBA = readonly [number, number, number, number];
export const WHITE: RGBA = [255, 255, 255, 255];
export const CLEAR: RGBA = [0, 0, 0, 0];

const made: string[] = [];
// At the very end: a server that a test started may still have its folder open before that.
process.on("exit", () => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 4 }); });

/** A folder of its own, and the context the check runner would pass. */
export async function sceneDir(): Promise<{ dir: string; ctx: CheckContext; put: (name: string, png: Buffer | string) => Promise<string> }> {
  const dir = await mkdtemp(join(tmpdir(), "di-scene-"));
  made.push(dir);
  const ctx = { baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p: string) => resolve(dir, p), pageUrl: (u: string) => u } as CheckContext;
  const put = async (name: string, data: Buffer | string) => {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), data);
    return name;
  };
  return { dir, ctx, put };
}

/** A picture from a function of the pixel centre. */
export async function draw(width: number, height: number, at: (x: number, y: number) => RGBA): Promise<Buffer> {
  const px = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) px.set(at(x + 0.5, y + 0.5), (y * width + x) * 4);
  return sharp(px, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/** White where the function says so, see-through elsewhere. */
export const drawMask = (width: number, height: number, on: (x: number, y: number) => boolean): Promise<Buffer> => draw(width, height, (x, y) => (on(x, y) ? WHITE : CLEAR));

export interface Box3 {
  w: number;
  h: number;
  d: number;
  /** Centre: x to the right, y up, z towards the front camera. */
  x?: number;
  y?: number;
  z?: number;
}

/** The outline of upright boxes in a level orthographic view turned by `yaw` degrees (0: from the front). */
export function boxView(boxes: readonly Box3[], yaw: number, o: { size?: number; ppu?: number } = {}): Promise<Buffer> {
  const { size = 512, ppu = 100 } = o;
  const a = (yaw * Math.PI) / 180;
  const rects = boxes.map((b) => {
    const wide = ppu * (b.w * Math.abs(Math.cos(a)) + b.d * Math.abs(Math.sin(a)));
    const cx = size / 2 + ppu * ((b.x ?? 0) * Math.cos(a) - (b.z ?? 0) * Math.sin(a));
    const cy = size / 2 - ppu * (b.y ?? 0);
    return { l: cx - wide / 2, r: cx + wide / 2, t: cy - (ppu * b.h) / 2, b: cy + (ppu * b.h) / 2 };
  });
  return drawMask(size, size, (x, y) => rects.some((r) => x > r.l && x < r.r && y > r.t && y < r.b));
}
