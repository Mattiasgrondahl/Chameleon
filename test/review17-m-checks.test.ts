import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { gameSchema, inspectGame } from "../src/checks/game.js";

test("small shapes that are no boxes do not count towards the boxes of a game screen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "di-game17-"));
  try {
    let body = "";
    for (let i = 0; i < 6; i++) body += `<rect x="${20 + i * 160}" y="20" width="120" height="${60 + i * 8}" fill="#2255cc"/>`;
    // More than 400 thin crosses: regions of the picture, but no boxes.
    for (let y = 0; y < 22; y++) for (let x = 0; x < 30; x++) body += `<path d="M${24 + x * 30} ${200 + y * 20}h2v4h4v2h-4v4h-2v-4h-4v-2h4z" fill="#000" shape-rendering="crispEdges"/>`;
    const png = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="700"><rect width="1000" height="700" fill="#fff"/>${body}</svg>`)).png().toBuffer();
    await sharp(png).toFile(join(dir, "a.png"));
    const ctx = { baseDir: dir, outDir: join(dir, "o"), readPath: (p: string) => resolve(dir, p), pageUrl: (u: string) => u };
    const r = await inspectGame(ctx, gameSchema.parse({ version: 1, reference: { image: "a.png" }, current: { image: "a.png" } }));
    assert.equal(r.checks.find((c) => c.id === "not-compared"), undefined);
    assert.equal(r.verdict, "pass");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
