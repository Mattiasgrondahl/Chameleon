// What stood out in the part and no longer does, told from two pictures of it. A page can draw in
// ways its styles do not show (an icon, a canvas, native controls, a closed shadow tree), so the
// question is asked of the pixels: every shape that had an edge before must still have one.
import type { RawImage } from "../compare.js";
import type { Rect } from "../types.js";

/** Where an edge is looked for around a pixel: thin lines are drawn over two or three pixels. */
const AROUND: readonly (readonly [number, number])[] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-2, 0], [2, 0], [0, -2], [0, 2], [-2, -2], [2, -2], [-2, 2], [2, 2]];

const LINEAR = Float64Array.from({ length: 256 }, (_, i) => ((i / 255) <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));

/** A picture with the brightness of each pixel worked out once. */
export interface Lit {
  img: RawImage;
  light: Float32Array;
}
export function lit(img: RawImage): Lit {
  const light = new Float32Array(img.width * img.height);
  for (let i = 0, k = 0; i < light.length; i++, k += 4) light[i] = 0.2126 * LINEAR[img.data[k]] + 0.7152 * LINEAR[img.data[k + 1]] + 0.0722 * LINEAR[img.data[k + 2]] + 0.05;
  return { img, light };
}

/** The strongest contrast between a pixel and what is right beside it, and the largest colour difference. */
function edgeAt({ img, light }: Lit, x: number, y: number): [ratio: number, apart: number] {
  const { width, height, data } = img;
  const i = y * width + x;
  let [ratio, apart] = [1, 0];
  for (const [dx, dy] of AROUND) {
    const [nx, ny] = [x + dx, y + dy];
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    const j = ny * width + nx;
    const r = light[i] > light[j] ? light[i] / light[j] : light[j] / light[i];
    if (r > ratio) ratio = r;
    const d = Math.abs(data[i * 4] - data[j * 4]) + Math.abs(data[i * 4 + 1] - data[j * 4 + 1]) + Math.abs(data[i * 4 + 2] - data[j * 4 + 2]);
    if (d > apart) apart = d;
  }
  return [ratio, apart];
}

export interface Vanished {
  box: Rect;
  /**
   * "gone": something that was drawn. "edge": the outline of a filled panel whose content still
   * shows. "faint": something flat that hardly stood out before and now does not at all.
   */
  kind: "gone" | "edge" | "faint";
}

export interface Panel {
  box: Rect;
  /** Top left, top right, bottom right, bottom left. */
  radii: readonly number[];
  /** Its own colour is still clearly another one than what lies behind it. */
  known?: boolean;
}

export interface Asked {
  area: Rect;
  /** Pixels that are not judged: ignored and redacted parts, and the outline of the part itself. */
  skip: (x: number, y: number) => boolean;
  /** Boxes of icons and drawings. */
  icons: readonly Rect[];
  /** Boxes of photos: their light side may melt into a light card. */
  photos: readonly Rect[];
  /** Boxes of pies and gauges drawn as a gradient. Each of their pieces means something. */
  drawings?: readonly Rect[];
  /** Boxes of text, icons, pictures and fields: what makes a panel more than a shape. */
  content: readonly Rect[];
  /** Boxes of the elements inside the part. */
  panels: readonly Panel[];
}

const KEPT = 1;
const LOST = 2;
const FAINT = 3;
/** Fewer lost pixels than this are not a shape. */
const LEAST = 24;
/** An svg or picture up to this size is one icon. A larger one is a drawing with parts of its own. */
const ICON_AREA = 4096;

const holds = (m: Rect, x: number, y: number): boolean => x + 0.5 >= m.x && y + 0.5 >= m.y && x + 0.5 < m.x + m.width && y + 0.5 < m.y + m.height;
const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Whether a pixel lies on a step between two flat colours, not in the slope of a shadow. */
function onStep({ img }: Lit, x: number, y: number): boolean {
  const { width, height, data } = img;
  const i = (y * width + x) * 4;
  const far = (dx: number, dy: number): number => {
    const [nx, ny] = [x + dx, y + dy];
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) return 0;
    const j = (ny * width + nx) * 4;
    return Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
  };
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const one = far(dx, dy); return one >= 12 && Math.abs(far(2 * dx, 2 * dy) - one) <= 0.2 * one; });
}

/** Shapes that stood out in `was` and do not in `is`. Both pictures show the same place. */
export function vanished(was: Lit, is: Lit, o: Asked): Vanished[] {
  const { x: x0, y: y0, width, height } = o.area;
  const state = new Uint8Array(width * height);
  const clear = new Uint8Array(width * height);
  let any = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [px, py] = [x + x0, y + y0];
      const [r, d] = edgeAt(was, px, py);
      const strong = r >= 1.5 || d >= 150;
      if ((!strong && r < 1.08) || o.skip(px, py)) continue;
      const [r1, d1] = edgeAt(is, px, py);
      const i = y * width + x;
      if (!strong) {
        if (r1 >= 1.02 || d1 >= 6 || !onStep(was, px, py)) continue;
        state[i] = FAINT;
        any = true;
        continue;
      }
      const lost = (r1 < 1.2 && d1 < 90) || (r >= 3 && r1 < 1.5 && d1 < 90);
      state[i] = lost ? LOST : KEPT;
      if (d1 < 45 && (d >= 250 || (r >= 2.2 && d >= 180))) clear[i] = 1;
      any ||= lost;
    }
  }
  if (!any) return [];
  // Shapes first, then the lost pieces of each.
  const shapeOf = new Int32Array(state.length);
  const sizes: number[] = [0];
  const flood = (start: number, of: Int32Array, id: number, take: (s: number) => boolean): number[] => {
    const list = [start];
    of[start] = id;
    for (let k = 0; k < list.length; k++) {
      const [cx, cy] = [list[k] % width, Math.floor(list[k] / width)];
      for (let ny = Math.max(0, cy - 1); ny <= Math.min(height - 1, cy + 1); ny++) for (let nx = Math.max(0, cx - 1); nx <= Math.min(width - 1, cx + 1); nx++) {
        const j = ny * width + nx;
        if (!of[j] && take(state[j])) {
          of[j] = id;
          list.push(j);
        }
      }
    }
    return list;
  };
  const strong = (s: number) => s === KEPT || s === LOST;
  for (let i = 0; i < state.length; i++) if (strong(state[i]) && !shapeOf[i]) sizes.push(flood(i, shapeOf, sizes.length, strong).length);

  const at = (img: RawImage, x: number, y: number): number => (y * img.width + x) * 4;
  const same = (img: RawImage, i: number, c: readonly number[]): boolean => Math.abs(img.data[i] - c[0]) + Math.abs(img.data[i + 1] - c[1]) + Math.abs(img.data[i + 2] - c[2]) <= 12;
  const inArea = (b: Rect): Rect => { const [l, t] = [Math.max(x0, Math.floor(b.x)), Math.max(y0, Math.floor(b.y))]; return { x: l, y: t, width: Math.max(0, Math.min(x0 + width, Math.ceil(b.x + b.width)) - l), height: Math.max(0, Math.min(y0 + height, Math.ceil(b.y + b.height)) - t) }; };
  /** The colour that changed around a box, before and after: what the shape lay on. */
  const groundAround = (b: Rect): [number[], number[]] | undefined => {
    const count = new Map<string, number>();
    const [l, t, r, m] = [Math.max(x0, b.x - 3), Math.max(y0, b.y - 3), Math.min(x0 + width, b.x + b.width + 3), Math.min(y0 + height, b.y + b.height + 3)];
    for (let y = t; y < m; y++) for (let x = l; x < r; x++) {
      if (x >= b.x + 1 && x < b.x + b.width - 1 && y >= b.y + 1 && y < b.y + b.height - 1) { x = b.x + b.width - 2; continue; }
      const [i, j] = [at(was.img, x, y), at(is.img, x, y)];
      const [p, q] = [was.img.data.subarray(i, i + 3), is.img.data.subarray(j, j + 3)];
      if (p[0] === q[0] && p[1] === q[1] && p[2] === q[2]) continue;
      const key = `${p.join()}|${q.join()}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    let best: [string, number] | undefined;
    for (const e of count) if (!best || e[1] > best[1]) best = e;
    return best && (best[0].split("|").map((c) => c.split(",").map(Number)) as [number[], number[]]);
  };
  /** Share of a box that shows the ground itself: little of a filled panel, most of a ring or a line. */
  const openness = (b: Rect, ground: [number[], number[]] | undefined): number => {
    if (!ground || b.width * b.height === 0) return 0;
    let n = 0;
    for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) if (same(was.img, at(was.img, x, y), ground[0]) && same(is.img, at(is.img, x, y), ground[1])) n++;
    return n / (b.width * b.height);
  };
  // What is still there, as pieces of its own. A line that runs on past a box says nothing about it.
  const keptOf = new Int32Array(state.length);
  const keptBox: Rect[] = [{ x: 0, y: 0, width: 0, height: 0 }];
  for (let i = 0; i < state.length; i++) {
    if (state[i] !== KEPT || keptOf[i]) continue;
    let [l, t, r, b] = [width, height, -1, -1];
    for (const k of flood(i, keptOf, keptBox.length, (s) => s === KEPT)) {
      const [x, y] = [k % width, Math.floor(k / width)];
      l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
    }
    keptBox.push({ x: x0 + l, y: y0 + t, width: r - l + 1, height: b - t + 1 });
  }
  const within = (a: Rect, b: Rect, by: number): boolean => a.x >= b.x - by && a.y >= b.y - by && a.x + a.width <= b.x + b.width + by && a.y + a.height <= b.y + b.height + by;
  /** Pixels still there that a panel can be known by: what it holds, or a side of its own. */
  const keptIn = (b: Rect, p: Rect, held: readonly Rect[]): number => {
    let n = 0;
    for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) {
      const k = keptOf[(y - y0) * width + x - x0];
      if (k && (within(keptBox[k], p, 12) || held.some((m) => holds(m, x, y)))) n++;
    }
    return n;
  };
  /** Whether a lost outline has the same outline still there right inside it: only its rim melted away. */
  const rimOf = (list: readonly number[], box: Rect, joined = false): boolean => {
    if (Math.min(box.width, box.height) < (joined ? 5 : 8)) return false;
    let n = 0;
    const own = new Set<number>();
    // A dot on a line is one piece with the line, so its pixels are taken and not its box.
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const k of list) {
      const [x, y] = [k % width, Math.floor(k / width)];
      let near = false;
      for (let ny = Math.max(0, y - 7); ny <= Math.min(height - 1, y + 7); ny++) for (let nx = Math.max(0, x - 7); nx <= Math.min(width - 1, x + 7); nx++) {
        const j = keptOf[ny * width + nx];
        if (j && (joined ? holds(box, nx + x0, ny + y0) : within(keptBox[j], box, 0))) {
          near = true;
          own.add(j);
          left = Math.min(left, nx + x0); right = Math.max(right, nx + x0 + 1); top = Math.min(top, ny + y0); bottom = Math.max(bottom, ny + y0 + 1);
        }
      }
      if (near) n++;
    }
    if (n < 0.8 * list.length || !own.size) return false;
    if (joined) return left - box.x <= 8 && top - box.y <= 8 && box.x + box.width - right <= 8 && box.y + box.height - bottom <= 8;
    const all = [...own].map((j) => keptBox[j]);
    const [l, t] = [Math.min(...all.map((m) => m.x)), Math.min(...all.map((m) => m.y))];
    return l - box.x <= 8 && t - box.y <= 8 && box.x + box.width - Math.max(...all.map((m) => m.x + m.width)) <= 8 && box.y + box.height - Math.max(...all.map((m) => m.y + m.height)) <= 8;
  };
  // A photo covers its box. A drawing on a clear ground lets the part show through.
  const small = o.icons.filter((b) => b.width * b.height <= ICON_AREA);
  const covers = (b: Rect): boolean => { const r = inArea(b); return r.width > 0 && r.height > 0 && openness(r, groundAround(r)) <= 0.25; };
  const photos = [...o.photos, ...small].filter(covers);
  const icons = small.filter((b) => !photos.includes(b));
  // A drawing on a clear ground is made of parts: a slice, a bar, a line. None is the edge of a panel.
  const open = [...o.photos.filter((b) => !photos.includes(b)), ...o.icons.filter((b) => b.width * b.height > ICON_AREA)];
  const drawings = [...(o.drawings ?? []), ...open];
  /** Whether something still there lies on the lost piece itself, with its colour all around. */
  const carries = (box: Rect, ground: [number[], number[]] | undefined): boolean => {
    if (!ground) return false;
    const count = new Map<string, number>();
    for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) {
      const i = at(was.img, x, y);
      if (same(is.img, at(is.img, x, y), ground[1]) && !same(was.img, i, ground[0])) { const key = was.img.data.subarray(i, i + 3).join(); count.set(key, (count.get(key) ?? 0) + 1); }
    }
    const fill = [...count].sort((a, b) => b[1] - a[1])[0]?.[0].split(",").map(Number);
    if (!fill) return false;
    return keptBox.some((k, n) => {
      if (!n || !within(k, box, 0)) return false;
      let [on, of] = [0, 0];
      const look = (x: number, y: number) => { if (x < 0 || y < 0 || x >= was.img.width || y >= was.img.height) return; of++; if (same(was.img, at(was.img, x, y), fill)) on++; };
      for (let x = k.x - 3; x < k.x + k.width + 3; x++) { look(x, k.y - 3); look(x, k.y + k.height + 2); }
      for (let y = k.y - 2; y < k.y + k.height + 2; y++) { look(k.x - 3, y); look(k.x + k.width + 2, y); }
      return on >= 0.6 * of;
    });
  };
  /** Whether what is still there lies in the middle of a tile, as an icon does. The knob of a switch lies at one end or fills it. */
  const centred = (p: Rect): boolean => {
    const own = keptBox.filter((k, n) => n && within(k, { x: p.x + 3, y: p.y + 3, width: p.width - 6, height: p.height - 6 }, 0));
    if (!own.length) return false;
    const [l, t] = [Math.min(...own.map((k) => k.x)), Math.min(...own.map((k) => k.y))];
    const [w, h] = [Math.max(...own.map((k) => k.x + k.width)) - l, Math.max(...own.map((k) => k.y + k.height)) - t];
    return Math.abs(l + w / 2 - p.x - p.width / 2) <= 0.12 * p.width && Math.abs(t + h / 2 - p.y - p.height / 2) <= 0.12 * p.height && Math.max(w / p.width, h / p.height) <= 0.72;
  };
  const pieceOf = new Int32Array(state.length);
  const out: Vanished[] = [];
  /** Short bits of an outline that a line cuts into pieces. */
  const bits: Vanished[] = [];
  let pieces = 0;
  for (let i = 0; i < state.length; i++) {
    if ((state[i] !== LOST && state[i] !== FAINT) || pieceOf[i]) continue;
    const kind = state[i];
    const list = flood(i, pieceOf, ++pieces, (s) => s === kind);
    if (list.length < LEAST) continue;
    let [l, t, r, b] = [width, height, -1, -1];
    for (const k of list) {
      const [x, y] = [k % width, Math.floor(k / width)];
      l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
    }
    const box = { x: x0 + l, y: y0 + t, width: r - l + 1, height: b - t + 1 };
    const [long, short] = [Math.max(box.width, box.height), Math.min(box.width, box.height)];
    const [mx, my] = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
    const inIcon = icons.some((m) => holds(m, mx, my));
    if (kind === FAINT) {
      // The soft rim of a clear shape is not a shape of its own.
      let rim = 0;
      for (const k of list) {
        const [x, y] = [k % width, Math.floor(k / width)];
        search: for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) if (strong(state[ny * width + nx])) { rim++; break search; }
      }
      if (rim < 0.3 * list.length && long >= 6 && !photos.some((m) => meets(m, box)) && !o.content.some((m) => !o.icons.includes(m) && !open.includes(m) && holds(m, mx, my))) out.push({ box, kind: inIcon ? "gone" : "faint" });
      continue;
    }
    const share = list.length / sizes[shapeOf[i]];
    if (photos.some((m) => holds(m, mx, my))) {
      if (share < 0.5) continue;
    } else if (share < 0.35) {
      // Only a part of what it touches: a line that crosses others, the filled half of a bar. It is
      // judged by its own size, when it was clear to see and nothing of it is left. The dim end of a
      // fading line was not clear, and the soft rim of a letter is only drawn a little lighter.
      let seen = 0;
      for (const k of list) seen += clear[k];
      // The end of a filled piece between two lines, as in a battery, is short: nothing but letters looks like it.
      const between = long >= 6 && !o.content.some((m) => !o.icons.includes(m) && !o.photos.includes(m) && holds(m, mx, my));
      if (seen < LEAST || !((long >= 12 && long >= 3 * short) || list.length >= 60 || between)) continue;
    }
    // The outline of a filled panel is no loss as long as the panel is known by something else: what
    // it holds, or another side of it. A ring, a frame or an icon has the same ground inside as
    // outside; a small plain shape, such as the track of a switch, has nothing in it to know it by.
    const ground = groundAround(box);
    const panel = (p: Rect, reach: number): boolean => {
      const inner = inArea({ x: p.x - reach, y: p.y - reach, width: p.width + 2 * reach, height: p.height + 2 * reach });
      if (inner.width <= 0 || inner.height <= 0 || openness(inArea(p), ground) > 0.3) return false;
      const least = Math.min(p.width, p.height);
      if ((least < 32 || (least < 48 && Math.max(p.width, p.height) <= 2.5 * least && !centred(p))) && !o.content.some((m) => meets(m, p) && m.width * m.height < p.width * p.height)) return false;
      const held = o.content.filter((m) => meets(m, p) && m.width * m.height < p.width * p.height);
      return keptIn(inner, p, held) >= 12;
    };
    // Round pictures that overlap have one outline between them, so every pixel may belong to another panel.
    const beside = (): boolean => {
      const near = o.panels.filter((p) => p.box.width >= 8 && p.box.height >= 8 && meets(p.box, { x: box.x - 3, y: box.y - 3, width: box.width + 6, height: box.height + 6 }) && (p.known || panel(p.box, 3)));
      let n = 0;
      if (near.length) for (const k of list) if (near.some((p) => Math.abs(outsideRound(p.box, p.radii, x0 + (k % width) + 0.5, y0 + Math.floor(k / width) + 0.5)) <= 3)) n++;
      return n >= 0.8 * list.length;
    };
    const drawn = drawings.some((m) => holds(m, mx, my) && within(box, m, 3));
    const edge = drawn ? carries(box, ground) || (openness(box, ground) <= 0.53 && rimOf(list, box, true)) : (openness(box, ground) <= 0.53 && rimOf(list, box)) || (!inIcon && (panel({ x: box.x + 5, y: box.y + 5, width: box.width - 10, height: box.height - 10 }, 0) || beside()));
    const piece: Vanished = { box, kind: edge ? "edge" : "gone" };
    out.push(piece);
    if (drawn && !edge && list.length < 40 && short <= 5) bits.push(piece);
  }
  // Such a bit goes with the rest of its outline, right beside it.
  for (const v of bits) if (out.some((e) => e.kind === "edge" && meets(e.box, { x: v.box.x - 8, y: v.box.y - 8, width: v.box.width + 16, height: v.box.height + 16 }))) v.kind = "edge";
  return out;
}

/** Whether what was clear in a box (3 to 1 and more) is still nearly as clear. Undefined when nothing was. */
export function stillClear(was: Lit, is: Lit, box: Rect): boolean | undefined {
  let [of, ok] = [0, 0];
  for (let y = Math.max(0, Math.floor(box.y)); y < Math.min(was.img.height, box.y + box.height); y++) for (let x = Math.max(0, Math.floor(box.x)); x < Math.min(was.img.width, box.x + box.width); x++) {
    const [r] = edgeAt(was, x, y);
    if (r < 3) continue;
    of++;
    if (edgeAt(is, x, y)[0] >= Math.min(3, r * 0.9)) ok++;
  }
  return of < 8 ? undefined : ok >= of * 0.9;
}

/** How far a point lies outside a box with round corners; negative inside. Corners: top left, top right, bottom right, bottom left. */
export function outsideRound(box: Rect, radii: readonly number[], x: number, y: number): number {
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  const r = Math.min(radii[y < cy ? (x < cx ? 0 : 1) : x < cx ? 3 : 2], box.width / 2, box.height / 2);
  const [qx, qy] = [Math.abs(x - cx) - box.width / 2 + r, Math.abs(y - cy) - box.height / 2 + r];
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}
