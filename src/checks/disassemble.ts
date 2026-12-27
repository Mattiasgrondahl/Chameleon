// The visual disassembler: which boxes a picture is made of, before any code exists.
//
// It reports shapes, not meanings: a rectangle can be a button, a badge or a panel, and that is for
// the reader to decide. Nothing hidden under something else is made up.
import { z } from "zod";
import { toHex } from "../analyze/pixels.js";
import { InputError } from "../capture.js";
import { loadInput } from "../inspect.js";
import type { RawImage } from "../compare.js";
import type { Rect } from "../types.js";
import { saveEvidence, sideBySide } from "./evidence.js";
import { rectSchema, type CheckContext } from "./page.js";
import { boxLike, colorDistance, paintRegions, rowsOf, type PaintRegion, type RGB } from "./paint.js";
import { area, contains, iou, rasterCrop, right, round2, bottom, unionOf } from "./verdict.js";

export const disassembleSchema = z
  .object({
    version: z.literal(1),
    image: z.string().min(1),
    scale: z.number().min(1).max(8).default(1),
    /** Only this part of the image, px after scaling. */
    crop: rectSchema.optional(),
    maxRegions: z.number().int().min(1).max(400).default(80),
  })
  .strict();
export type DisassembleSpec = z.infer<typeof disassembleSchema>;

export interface Region {
  id: string;
  box: Rect;
  color: string;
  /** The smallest region that holds it. A guess from where it lies, not from code. */
  parent?: string;
  /** Not one flat colour (a gradient, a picture). */
  varied?: boolean;
  /** Why the outline may be wrong. */
  uncertain?: string;
}

export interface RegionGroup {
  /** Regions that look like repeats: same size, evenly spaced. */
  members: string[];
  rows: number;
  columns: number;
  width: number;
  height: number;
  gapX?: number;
  gapY?: number;
  /** What is inside or how it is filled differs between them. */
  differs: boolean;
}

export interface Breakdown {
  size: { width: number; height: number };
  background: string;
  regions: Region[];
  groups: RegionGroup[];
  hints: string[];
  truncated: boolean;
}

const MIN_SIDE = 8;

/** Split an image into nested boxes and repeated cells. */
export function breakDown(img: RawImage, max = 80): Breakdown {
  const flat = paintRegions(img, { minSide: MIN_SIDE, max: 3000 });
  const candidates: (PaintRegion & { varied?: boolean })[] = joinSplit(flat.regions.filter(boxLike));
  // A second look that follows slow colour changes finds panels with a gradient.
  const soft = paintRegions(img, { minSide: 24, max: 1000, follow: true, tolerance: 5 });
  for (const r of soft.regions) if (boxLike(r) && !candidates.some((c) => iou(c.box, r.box) > 0.85)) candidates.push({ ...r, varied: true });
  const whole = { x: 0, y: 0, width: img.width, height: img.height };
  const page = candidates.filter((c) => iou(c.box, whole) > 0.98).sort((a, b) => b.pixels - a.pixels)[0];
  const kept: typeof candidates = [];
  for (const c of candidates.sort((a, b) => area(b.box) - area(a.box))) {
    if (c === page || iou(c.box, whole) > 0.98) continue;
    // Slivers are lines and stripes; strokes of letters are small and thin.
    if (Math.min(c.box.width, c.box.height) < MIN_SIDE || Math.max(c.box.width / c.box.height, c.box.height / c.box.width) > 60) continue;
    if (area(c.box) < 120 || kept.some((k) => iou(k.box, c.box) > 0.9)) continue;
    // The bands a gradient breaks into lie inside the panel found by the second look.
    if (!c.varied && candidates.some((v) => v.varied && contains(v.box, c.box, 1) && v.box.width - c.box.width <= 2 && area(c.box) < 0.6 * area(v.box))) continue;
    kept.push(c);
  }
  const list = kept.slice(0, max);
  const ids = new Map(list.map((c, i) => [c, `r${i + 1}`]));
  const regions = list.map((c): Region => {
    const parent = list.filter((p) => p !== c && area(p.box) > area(c.box) && contains(p.box, c.box, 1)).sort((a, b) => area(a.box) - area(b.box))[0];
    const crossed = list.some((o) => o !== c && iou(o.box, c.box) > 0 && !contains(o.box, c.box, 1) && !contains(c.box, o.box, 1));
    return {
      id: ids.get(c)!,
      box: c.box,
      color: toHex(c.color),
      ...(parent ? { parent: ids.get(parent)! } : {}),
      ...(c.varied ? { varied: true } : {}),
      ...(crossed ? { uncertain: "something overlaps it, so part of its outline is hidden" } : c.edge < 0.75 ? { uncertain: "its outline is partly covered or rounded" } : {}),
    };
  });
  const groups = repeats(regions, img);
  return { size: { width: img.width, height: img.height }, background: toHex(page?.color ?? corner(img)), regions, groups, hints: groups.map((g) => describe(g, regions)), truncated: flat.truncated || kept.length > max };
}

/** A thin line across a panel (a divider, a decorative stripe) cuts its colour in two. Joined again, it is one panel. */
function joinSplit(regions: PaintRegion[]): PaintRegion[] {
  const out = [...regions].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const LINE = 6;
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const [a, b] = [out[i].box, out[j].box];
      if (colorDistance(out[i].color, out[j].color) > 4) continue;
      const stacked = Math.abs(a.x - b.x) <= 1 && Math.abs(a.width - b.width) <= 1 && b.y - bottom(a) >= 0 && b.y - bottom(a) <= LINE;
      const beside = Math.abs(a.y - b.y) <= 1 && Math.abs(a.height - b.height) <= 1 && b.x - right(a) >= 0 && b.x - right(a) <= LINE;
      // Two cells of a tight grid are also this close: only parts of another size than each other are one panel.
      const cells = Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
      if (!(stacked || beside) || cells) continue;
      const box = unionOf([a, b]);
      const pixels = out[i].pixels + out[j].pixels;
      out[i] = { box, color: out[i].color, pixels, fill: pixels / area(box), edge: Math.min(out[i].edge, out[j].edge) };
      out.splice(j, 1);
      j = i;
    }
  }
  return out;
}

const corner = (img: RawImage): RGB => [img.data[0], img.data[1], img.data[2]];

/** Cells of one size inside one parent, three or more, or two side by side. */
function repeats(regions: readonly Region[], img: RawImage): RegionGroup[] {
  const out: RegionGroup[] = [];
  const used = new Set<string>();
  for (const r of regions) {
    if (used.has(r.id)) continue;
    const like = regions.filter((o) => !used.has(o.id) && o.parent === r.parent && Math.abs(o.box.width - r.box.width) <= 2 && Math.abs(o.box.height - r.box.height) <= 2);
    if (like.length < 2) continue;
    const rows = rowsOf(like, (x) => x.box);
    const columns = Math.max(...rows.map((x) => x.length));
    const gapsX = rows.flatMap((row) => row.slice(1).map((x, i) => x.box.x - right(row[i].box)));
    const gapsY = rows.slice(1).map((row, i) => row[0].box.y - bottom(rows[i][0].box));
    const even = (v: number[]) => v.length > 0 && Math.max(...v) - Math.min(...v) <= 3;
    // Two boxes of one size can be a coincidence: they have to stand in one line.
    if (like.length === 2 && rows.length === 2 && Math.abs(like[0].box.x - like[1].box.x) > 2) continue;
    if ((gapsX.length && !even(gapsX)) || (gapsY.length && !even(gapsY))) continue;
    like.forEach((x) => used.add(x.id));
    const first = look(img, like[0].box);
    out.push({
      members: rows.flat().map((x) => x.id),
      rows: rows.length,
      columns,
      width: r.box.width,
      height: r.box.height,
      ...(gapsX.length ? { gapX: round2(gapsX[0]) } : {}),
      ...(gapsY.length ? { gapY: round2(gapsY[0]) } : {}),
      differs: like.slice(1).some((x) => changed(first, look(img, x.box)) >= 2),
    });
  }
  return out;
}

/** A box as 16 by 16 samples. */
function look(img: RawImage, b: Rect): number[] {
  const out: number[] = [];
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 16; j++) {
      const x = Math.min(img.width - 1, Math.floor(b.x + ((j + 0.5) * b.width) / 16));
      const y = Math.min(img.height - 1, Math.floor(b.y + ((i + 0.5) * b.height) / 16));
      const k = (y * img.width + x) * 4;
      out.push(img.data[k], img.data[k + 1], img.data[k + 2]);
    }
  }
  return out;
}

/** Samples that clearly differ. A small icon changes few of them, so an average would hide it. */
function changed(a: readonly number[], b: readonly number[]): number {
  let n = 0;
  for (let i = 0; i < a.length; i += 3) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 60) n++;
  return n;
}

function describe(g: RegionGroup, regions: readonly Region[]): string {
  const shape = g.rows > 1 && g.columns > 1 ? `a ${g.columns} by ${g.rows} grid` : g.rows > 1 ? "a column" : "a row";
  const gaps = [g.gapX !== undefined ? `${g.gapX} px between columns` : "", g.gapY !== undefined ? `${g.gapY} px between rows` : ""].filter(Boolean).join(", ");
  const inside = regions.find((r) => r.id === g.members[0])?.parent;
  const short = g.rows > 1 && g.members.length < g.rows * g.columns ? " (the last row is not full, or a cell is covered)" : "";
  return `${g.members.length} repeated cells in ${shape}${short}${inside ? ` inside ${inside}` : ""}: ${g.width}x${g.height}, ${gaps}, ${g.differs ? "same size, different content" : "all alike"}.`;
}

export async function disassemble(ctx: CheckContext, spec: DisassembleSpec): Promise<Breakdown & { evidence: string[]; notes: string[] }> {
  let img = await loadInput("Image", ctx.readPath(spec.image), spec.scale);
  const part = spec.crop && rasterCrop(spec.crop, img);
  if (spec.crop) img = cropImage(img, spec.crop);
  const r = breakDown(img, spec.maxRegions);
  const marks = r.regions.map((x) => ({ box: x.box, label: x.id.slice(1), color: x.uncertain ? "#d97706" : "#e11d48" }));
  const evidence = [await saveEvidence(ctx.outDir, "regions", await sideBySide([{ label: "Found regions (orange: outline uncertain)", image: img, marks }], { x: 0, y: 0, width: img.width, height: img.height }, 0))];
  // Places are those of the whole image, also for a crop.
  if (part) for (const x of r.regions) x.box = { ...x.box, x: x.box.x + part.x, y: x.box.y + part.y };
  return {
    ...r,
    evidence,
    notes: [
      "Colours are what the picture shows, with anything see-through already mixed in. Text, icons and what lies under other things are not read.",
      ...(r.truncated ? [`Only the ${spec.maxRegions} largest regions are listed. Pass a crop to look closer.`] : []),
      ...(r.regions.length ? [] : ["No clear boxes were found (thin outlines, photos or very low contrast). Give a crop of one part, or read the picture yourself."]),
    ],
  };
}

/** Part of an image as an image of its own. */
export function cropImage(img: RawImage, box: Rect): RawImage {
  const r = rasterCrop(box, img);
  if (!r) throw new InputError(`The crop lies outside the image (${img.width}x${img.height}).`);
  const data = Buffer.alloc(r.width * r.height * 4);
  for (let y = 0; y < r.height; y++) img.data.copy(data, y * r.width * 4, ((r.y + y) * img.width + r.x) * 4, ((r.y + y) * img.width + r.x + r.width) * 4);
  return { data, width: r.width, height: r.height };
}
