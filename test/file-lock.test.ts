import assert from "node:assert/strict";
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { loadImage } from "../src/compare.js";

test("a design can be replaced or deleted right after it was read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-lock-"));
  try {
    for (const format of ["webp", "jpeg", "png"] as const) {
      const file = join(dir, `design.${format}`);
      await writeFile(file, await sharp({ create: { width: 400, height: 300, channels: 3, background: "#2f6fb2" } }).toFormat(format).toBuffer());
      const image = await loadImage(file);
      assert.deepEqual([image.width, image.height], [400, 300]);
      await unlink(file);
    }
    await assert.rejects(loadImage(join(dir, "gone.png")));
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
