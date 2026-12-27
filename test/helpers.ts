import sharp from "sharp";

interface Block {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

/** Build a synthetic PNG: white background plus solid rectangles. */
export async function makePng(
  width: number,
  height: number,
  blocks: Block[] = [],
): Promise<Buffer> {
  const composites = await Promise.all(
    blocks.map(async (b) => ({
      input: await sharp({
        create: { width: b.width, height: b.height, channels: 3, background: b.color },
      })
        .png()
        .toBuffer(),
      left: b.x,
      top: b.y,
    })),
  );
  return sharp({
    create: { width, height, channels: 3, background: "#ffffff" },
  })
    .composite(composites)
    .png()
    .toBuffer();
}
