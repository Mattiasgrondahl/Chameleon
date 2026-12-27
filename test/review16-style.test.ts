// The corner radius of a part with a border, and what a run that only asks leaves alone.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { replacingPictures } from "../src/checks/evidence.js";
import type { CheckContext } from "../src/checks/page.js";
import { measureRegion, styleSchema, visualStyle } from "../src/checks/style.js";
import { loadImage } from "../src/compare.js";

let root = "";
before(async () => {
  root = await mkdtemp(join(tmpdir(), "di-style16-"));
});
after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));

const BOX = { x: 30, y: 20, width: 200, height: 60 };
interface Button {
  r: number;
  border: number;
  fill?: string;
  ink?: string;
  page?: string;
  shadow?: string;
}
/** A button as CSS draws it: the outline with radius r, and inside the border a curve smaller by it. */
const button = ({ r, border: b, fill = "#2563eb", ink = "#000000", page = "#ffffff", shadow = "" }: Button): Promise<Buffer> =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="100"><defs><filter id="s" x="-50%" y="-100%" width="200%" height="300%"><feGaussianBlur stdDeviation="4"/></filter></defs><rect width="260" height="100" fill="${page}"/>` +
        (shadow ? `<rect x="30" y="20" width="200" height="60" rx="${r}" fill="${shadow}" filter="url(#s)"/>` : "") +
        `<rect x="30" y="20" width="200" height="60" rx="${r}" fill="${b ? ink : fill}"/>` +
        (b ? `<rect x="${30 + b}" y="${20 + b}" width="${200 - 2 * b}" height="${60 - 2 * b}" rx="${Math.max(0, r - b)}" fill="${fill}"/>` : "") +
        "</svg>",
    ),
  )
    .png()
    .toBuffer();
const radius = async (b: Button, loose = 0) => measureRegion(await loadImage(await button(b)), { x: BOX.x - loose, y: BOX.y - loose, width: BOX.width + 2 * loose, height: BOX.height + 2 * loose }).radius;

test("style: a part with a border has the radius of its outline", async () => {
  const cases: Button[] = [
    { r: 12, border: 1 },
    { r: 20, border: 2 },
    { r: 6, border: 4 },
    { r: 20, border: 4 },
    { r: 24, border: 2 },
    { r: 0, border: 2 },
    { r: 12, border: 1, fill: "#f6f8fa", ink: "#d0d7de" },
    { r: 12, border: 2, fill: "#1e293b", ink: "#475569", page: "#0f172a" },
    { r: 10, border: 1, fill: "#161b22", ink: "#30363d", page: "#0d1117" },
  ];
  for (const c of cases) {
    const got = await radius(c);
    assert.ok(got !== undefined && Math.abs(got - c.r) <= 1, `${JSON.stringify(c)}: ${got}`);
  }
  // A pill: half its height. The estimate from one row is up to 2 px off on a curve this large.
  const pill = await radius({ r: 30, border: 2 });
  assert.ok(pill !== undefined && Math.abs(pill - 30) <= 2, String(pill));
  // A box marked a little too large finds the same border.
  for (const loose of [1, 2, 4]) assert.ok(Math.abs((await radius({ r: 12, border: 2 }, loose))! - 12) <= 1, `loose ${loose}`);
});

test("style: a border nearly of the page's colour is not seen, and the inner curve is read", async () => {
  const got = await radius({ r: 12, border: 2, ink: "#fdfdfd" });
  assert.ok(got !== undefined && got >= 9 && got <= 12, String(got));
});

test("style: a soft shadow inside a box marked too large is not taken for a border", async () => {
  for (const shadow of ["#000000", "#555555"]) {
    for (const loose of [0, 1, 2, 3]) {
      const got = await radius({ r: 12, border: 0, shadow }, loose);
      assert.ok(got === undefined || Math.abs(got - 12) <= 1, `${shadow} loose ${loose}: ${got}`);
    }
  }
});

test("style: a rule proposed from a bordered button holds its CSS radius; an older style reads as before", async () => {
  const dir = await mkdtemp(join(root, "p-"));
  const ctx: CheckContext = { baseDir: dir, outDir: join(dir, ".design-inspector"), readPath: (p) => resolve(dir, p), pageUrl: (u) => u };
  const png = await button({ r: 12, border: 2 });
  await writeFile(join(dir, "a.png"), png);
  const r = await visualStyle(ctx, styleSchema.parse({ version: 1, action: "propose", name: "b", screens: [{ image: "a.png", regions: [{ role: "button", box: BOX }] }] }));
  const rule = r.rules?.find((x) => x.trait === "radius");
  assert.ok(rule && Math.abs((rule.value as number) - 12) <= 1, String(rule?.value));
  const edge = measureRegion(await loadImage(png), BOX, "edge").radius!;
  assert.ok(edge < 10, String(edge));
});

test("pictures: a run that only asks leaves the list of owners as it was", async () => {
  const dir = await mkdtemp(join(root, "o-"));
  await mkdir(dir, { recursive: true });
  const list = join(dir, "evidence-owners.json");
  const text = JSON.stringify({ lock: ["lock-a-1"] });
  await writeFile(list, text);
  await replacingPictures(dir, "lock", async () => "asks", () => undefined);
  assert.equal(await readFile(list, "utf8"), text);
});
