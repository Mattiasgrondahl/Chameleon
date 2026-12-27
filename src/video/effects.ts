// Effects in a video: what lights up, spreads and fades against the picture without it. Built on the same
// measurement as the effect check of the scene tools; here there is no second clip, only what the frames say.
import type { Rect } from "../types.js";
import { median, type Mask, type Raster } from "../scene/common.js";
import { growth } from "../scene/vfx.js";
import { groupsOf, hollow, isRing, measureFrame, noiseLevel, type Shot } from "../scene/vfx-frames.js";
import { fitEasing, writeAs, type EasingAnswer } from "./easing.js";
import { cropIn, round3, type Picture } from "./open.js";
import { hex } from "./timeline.js";

export type Basis = "measured" | "estimated" | "unknown";
export interface Said<T> {
  value?: T;
  basis: Basis;
  note?: string;
}
export type Shape = "whole-picture" | "ring" | "streak" | "many-pieces" | "one-area";
export interface Effect {
  startMs: number;
  peakMs: number;
  endMs: number;
  durationMs: number;
  /** Start and end can be this much earlier or later. */
  errorMs: number;
  /** What it looks like, from the px. Not what it was made with. */
  shape: Said<Shape>;
  /** px of the video. No start when what is seen first is no smaller than the largest: then it is not its true size. */
  radius: Said<{ start?: number; largest: number; atMs: number }>;
  expansionPxPerS: Said<number>;
  expansionEasing?: EasingAnswer;
  /** Largest change of linear light over the region, 0 to 1, and which way. */
  brightness: Said<{ peakChange: number; way: "brighter" | "darker" | "both" }>;
  colour: Said<string>;
  /** When there are several clear ones, up to three. Then colour has no value. */
  colours?: string[];
  /** Largest share of the region it covers. */
  coverage: Said<number>;
  /** From the strongest moment, or from the end of the hold, until it is nearly gone. */
  fadeMs: Said<number>;
  /** It comes, stays as it is, and goes. */
  hold?: { fromMs: number; toMs: number; inMs: number; holdMs: number; outMs?: number; /** Its strength goes up and down meanwhile, by this share of the strongest. */ pulse?: number };
  pieces: Said<number>;
  centre: { x: number; y: number };
  box: Rect;
  suggestions: { basis: "suggestion"; css?: string; roblox?: string; three?: string };
}
export interface EffectsAnswer {
  verdict: "found" | "none" | "unknown";
  effects: Effect[];
  /** Change of a colour channel (0 to 255) that counts as more than noise. */
  level: number;
  frames: number;
  /** What was taken for the picture without the effect: the middle of the frames in this time. One for each scene. */
  clean: { fromMs: number; toMs: number; given: boolean }[];
  warnings: string[];
}

/** `dense`: when something changed at all four edges, as in a shaking picture, the same frame with only the dense part that holds most of the change.
    `main`: the share of the changed px that the largest piece holds. `pair`: the two largest, when they hold nearly all. `largest`: where the first of them is, px of the video. `around`: the share of all directions in which something lies. `most`: the strongest change of a channel, 0 to 255. */
type Frame = Omit<Shot, "behind" | "parts" | "fan"> & { main: number; largest?: Rect; pair?: [Rect, Rect]; around: number; most: number; seen?: Seen; px?: Changed; dense?: Frame };
/** The colours of the px themselves where they changed most. `plain`: no more colourful than the picture behind. */
interface Seen {
  colours: string[];
  plain: boolean;
}
/** The changed px of a frame: enough to measure a part of it again. */
interface Changed {
  at: Uint32Array;
  rgba: Uint32Array;
}
const force = (s: Frame) => s.light + s.dark + s.colour;
/** Below this share of its strongest moment an effect is over. What a codec leaves behind is weaker still. */
const OVER = 0.01;
/** A rest that is this much of the strongest moment, and stays, is a new picture and no trace. */
const STAYS = 0.2;
/** A whole other picture for no longer than this, ms, is a flash and no scene. */
const BRIEF = 500;
/** So many frames are looked at for the clean picture. */
const EARLY = 8;
/** Px of all frames that are kept for a second look: 8 bytes each. */
const KEEP = 12_000_000;
/** The largest difference of a channel between two px as red, green, blue and opacity in one number. */
const apartBy = (p: number, q: number) => Math.max(Math.abs((p >>> 24) - (q >>> 24)), Math.abs(((p >>> 16) & 255) - ((q >>> 16) & 255)), Math.abs(((p >>> 8) & 255) - ((q >>> 8) & 255)));
const asRaster = (p: Picture): Raster => ({ width: p.width, height: p.height, data: p.data, transparent: false });

/** Feed it frames in order. `region` in px of the video. */
export class EffectMeter {
  private scenes: SceneMeter[] = [];
  private readonly store = { left: KEEP };
  private at = -1;
  /** The scene before the last break still gets the frames after it for a moment, in case it comes back. */
  private before?: { scene: SceneMeter; t: number; frames: number };

  /**
   * `plate`: the picture without the effect. Without it, the first quiet frames are taken for that.
   * `breaks`: where one scene turns into another, ms. Each scene has its own clean picture. For a cut both times are
   * the same; what is seen during a fade belongs to neither scene.
   */
  constructor(private readonly region: Rect, private readonly width: number, private readonly plate?: Picture, private readonly breaks: readonly { fromMs: number; toMs: number }[] = []) {}

  feed(p: Picture): void {
    const scene = (t: number) => this.breaks.filter((b) => b.toMs <= t + 0.5).length;
    if (this.breaks.some((b) => p.t > b.fromMs + 0.5 && p.t < b.toMs - 0.5)) return;
    const n = scene(p.t);
    if (n !== this.at) {
      this.at = n;
      const last = this.scenes[this.scenes.length - 1];
      if (this.before && p.t - this.before.t <= BRIEF && this.before.scene.shows(p)) {
        // The picture from before the last break is back: what lay between was an effect, and no scene.
        this.before = undefined;
        this.scenes.pop();
        this.scenes[this.scenes.length - 1].feed(p);
        return;
      }
      this.close();
      if (last) this.before = { scene: last, t: p.t, frames: last.end() };
      this.scenes.push(new SceneMeter(this.region, this.width, this.store, this.plate && scene(this.plate.t) === n ? this.plate : undefined));
    }
    if (this.before && p.t - this.before.t > BRIEF) this.close();
    this.before?.scene.feed(p);
    this.scenes[this.scenes.length - 1].feed(p);
  }

  /** The scene from before a break is over for good. */
  private close(): void {
    this.before?.scene.end(this.before.frames);
    this.before = undefined;
  }

  answer(givenPlate: boolean): EffectsAnswer {
    this.close();
    const all = this.scenes.map((s) => s.answer(givenPlate));
    if (all.length < 2) return all[0] ?? { verdict: "unknown", effects: [], level: 0, frames: 0, clean: [], warnings: ["No frame was seen."] };
    const effects = all.flatMap((a) => a.effects);
    return {
      verdict: effects.length ? "found" : all.some((a) => a.verdict === "unknown") ? "unknown" : "none",
      effects,
      level: Math.max(...all.map((a) => a.level)),
      frames: all.reduce((n, a) => n + a.frames, 0),
      clean: all.flatMap((a) => a.clean),
      warnings: all.flatMap((a, i) => a.warnings.map((w) => `In the scene from ${Math.round(this.scenes[i].from)} ms: ${w}`)),
    };
  }
}

/** One scene, against one clean picture. */
class SceneMeter {
  from = 0;
  private plate?: Raster;
  private clean?: { fromMs: number; toMs: number; given: boolean };
  private level = 12;
  private early: Picture[] = [];
  private settled = false;
  private seen = 0;
  private list: Frame[] = [];
  private box?: Rect;
  /** When an effect began with a flash that is given on its own, ms. */
  private readonly split: number[] = [];

  constructor(private readonly region: Rect, private readonly width: number, private readonly store: { left: number }, plate?: Picture) {
    if (plate) [this.plate, this.clean] = [asRaster(plate), { fromMs: plate.t, toMs: plate.t, given: true }];
  }

  feed(p: Picture): void {
    if (!this.box) {
      this.from = p.t;
      const k = p.width / this.width;
      const own = cropIn(this.region, this.width, Math.round(p.height / k), "region");
      const [x, y] = [Math.min(p.width - 1, Math.floor(own.x * k)), Math.min(p.height - 1, Math.floor(own.y * k))];
      this.box = { x, y, width: Math.max(1, Math.min(p.width - x, Math.round(own.width * k))), height: Math.max(1, Math.min(p.height - y, Math.round(own.height * k))) };
    }
    this.seen++;
    if (this.settled) return this.measure(p);
    this.early.push(p);
    if (this.early.length === EARLY) this.settle();
  }

  /** Is this the picture without the effect? */
  shows(p: Picture): boolean {
    const { mask } = measureFrame(asRaster(p), this.plate, { region: this.box!, level: Math.max(20, 2 * this.level) });
    return mask.bits.reduce((n, v) => n + v, 0) < 0.02 * this.box!.width * this.box!.height;
  }

  /** How many frames count so far, or: only the first so many do. */
  end(frames?: number): number {
    if (!this.settled) this.settle();
    if (frames !== undefined) this.seen -= this.list.splice(frames).length;
    return this.list.length;
  }

  /** The clean picture and the noise, from the first frames. */
  private settle(): void {
    this.settled = true;
    const first = this.early;
    if (!first.length) return;
    let used = 1;
    let skip = 0;
    if (!this.plate) {
      const q = quietest(first, this.box!);
      this.plate = middleOf(first.slice(q.from, q.to + 1));
      this.clean = { fromMs: first[q.from].t, toMs: first[q.to].t, given: false };
      used = q.to - q.from + 1;
      skip = q.from;
    }
    // The quietest of the first frames says how much changes without any effect. A frame that is itself in the middle lies nearer to it than a later one.
    const near = used > 2 ? Math.sqrt((used + 1) / (used - 1)) : 1;
    const quiet = Math.min(...first.map((q) => near * noiseLevel(asRaster(q), this.plate!, this.box!)).filter((n, i) => i > 0 || n > 0));
    this.level = Math.max(10, Math.min(30, Number.isFinite(quiet) ? quiet : 10));
    first.forEach((q, i) => {
      this.measure(q);
      // A key frame looks a little different from the frames after it. That is no effect.
      const s = this.list[this.list.length - 1];
      if (i < skip && s.area < 0.02 * this.region.width * this.region.height && s.most < 5 * this.level) this.list.pop();
    });
    this.early = [];
  }

  private measure(p: Picture): void {
    const s = this.look(asRaster(p), this.box!, p.t);
    const px = s.area && s.area <= 0.25 * this.region.width * this.region.height ? this.keep(p, s.mask) : undefined;
    this.list.push({ ...s.frame, ...(px ? { px } : {}) });
  }

  /** `inner`: px that do not count. */
  private look(r: Raster, box: Rect, t: number, inner?: Uint8Array): { frame: Frame; mask: Mask; area: number } {
    const o = { region: box, level: this.level, scale: this.width / r.width, ...(inner ? { leave: inner } : {}) };
    let { shot, mask } = measureFrame(r, this.plate, o);
    const single = singles(mask, box);
    if (single) inner?.forEach((v, i) => { if (v) single[i] = 1; });
    if (single) ({ shot, mask } = measureFrame(r, this.plate, { ...o, leave: single }));
    let { most, strength } = strengthOf(r, this.plate!, mask, box);
    const weak = tracesIn(mask, strength, most, box);
    if (weak) {
      (single ?? inner)?.forEach((v, i) => { if (v) weak[i] = 1; });
      ({ shot, mask } = measureFrame(r, this.plate, { ...o, leave: weak }));
      ({ most, strength } = strengthOf(r, this.plate!, mask, box));
    }
    const { behind: _b, parts: _p, fan, ...rest } = shot;
    // Where any light is taken away, the difference is not the colour of the effect.
    const seen = mixed(shot.vec) ? seenIn(r, this.plate!, strength, most) : undefined;
    const frame = { ...rest, ...piecesOf(mask, box, o.scale), around: fan.filter((n) => n > 0.2 / 36).length / 36, most, ...(seen ? { seen } : {}), t };
    const outside = inner || !shot.bounds || shot.area > 0.7 * this.region.width * this.region.height ? undefined : besideDense(mask, strength, box);
    return { frame: { ...frame, ...(outside ? { dense: this.look(r, box, t, outside).frame } : {}) }, mask, area: shot.area };
  }

  private keep(p: Picture, mask: Mask): Changed | undefined {
    const at: number[] = [];
    for (let i = 0; i < mask.bits.length; i++) if (mask.bits[i]) at.push(i);
    if (at.length > this.store.left) return undefined;
    this.store.left -= at.length;
    const from = new DataView(p.data.buffer, p.data.byteOffset, p.data.byteLength);
    return { at: Uint32Array.from(at), rgba: Uint32Array.from(at, (i) => from.getUint32(i * 4)) };
  }

  /** What was already there, always the same, in the three frames before: a trace that has nothing to do with what begins then. */
  private tracesBefore(a: number, z: number): Map<number, number> | undefined {
    const near = this.list.slice(Math.max(0, a - 3), a).map((s) => s.px);
    if (near.length < 3 || near.some((x) => !x) || this.list.slice(a, z + 1).some((s) => s.area && !s.px)) return undefined;
    const [first, ...others] = near.map((x) => new Map(Array.from(x!.at, (i, n) => [i, x!.rgba[n]])));
    const same = [...first].filter(([i, c]) => others.every((o) => o.has(i) && apartBy(o.get(i)!, c) < this.level));
    return same.length ? new Map(same) : undefined;
  }

  /** The same frames, but only what lies in one part of the picture. Frames outside of a to z are empty. */
  private only(box: Rect, a: number, z: number, leave?: Map<number, number>): Frame[] {
    const r: Raster = { ...this.plate!, data: Uint8Array.from(this.plate!.data) };
    const [to, plain] = [new DataView(r.data.buffer), new DataView(this.plate!.data.buffer, this.plate!.data.byteOffset)];
    return this.list.map((s, i) => {
      const px = i >= a && i <= z ? s.px : undefined;
      px?.at.forEach((j, n) => {
        const was = leave?.get(j);
        if (was === undefined || apartBy(was, px.rgba[n]) >= this.level) to.setUint32(j * 4, px.rgba[n]);
      });
      const { frame } = this.look(r, box, s.t);
      px?.at.forEach((j) => to.setUint32(j * 4, plain.getUint32(j * 4)));
      return frame;
    });
  }

  answer(givenPlate: boolean): EffectsAnswer {
    if (!this.settled) this.settle();
    const list = this.list;
    const warnings: string[] = [];
    const given = givenPlate && !!this.clean?.given;
    const none = { effects: [], level: Math.round(this.level), frames: this.seen, clean: this.clean ? [this.clean] : [], warnings };
    if (list.length < 3) return { verdict: "unknown", ...none, warnings: ["Fewer than three frames were seen."] };
    if (list[0].area >= this.least) warnings.push(given ? "The effect is already there in the first frame, so its start is not seen." : "The first frame already differs from the ones after it. Give the time of a frame without the effect (plate), in a terminal with --plate <time>.");
    const effects = this.effectsIn(list, this.box!, given, warnings, true).sort((x, y) => x.startMs - y.startMs);
    if (this.split.length) warnings.push(`${this.split.length > 1 ? "The effects" : "The effect"} at ${this.split.join(", ")} ms ${this.split.length > 1 ? "begin" : "begins"} with a flash. The flash and what comes after it are given as two effects. The second one may have begun under the flash.`);
    const lit = given ? undefined : alwaysLit(effects);
    if (lit) return { verdict: "unknown", ...none, warnings: [lit] };
    if (effects.length && effects.every((e) => e.brightness.value!.way === "both" && e.shape.value !== "whole-picture")) warnings.push("It makes some places brighter and others darker, as a thing that moves does too. To follow a thing, use op track.");
    return { verdict: effects.length ? "found" : warnings.length ? "unknown" : "none", ...none, effects, warnings: [...new Set(warnings)] };
  }

  /** A part this small is grain or a trace of the codec. */
  private get least(): number {
    return Math.max(12, 0.0006 * this.region.width * this.region.height);
  }

  private effectsIn(list: readonly Frame[], box: Rect, given: boolean, warnings: string[], split: boolean): Effect[] {
    const on = list.map((s) => s.area >= this.least);
    const runs = (is: (i: number) => boolean, from: number, to: number) => {
      const out: { a: number; z: number }[] = [];
      for (let i = from; i <= to; i++) {
        if (!is(i)) continue;
        let j = i;
        while (j < to && (is(j + 1) || (j + 2 <= to && is(j + 2) && list[j + 2].t - list[j].t < 120))) j++;
        out.push({ a: i, z: j });
        i = j;
      }
      return out;
    };
    const parts = runs((i) => on[i], 0, list.length - 1).flatMap(({ a, z }) => {
      const peak = Math.max(...list.slice(a, z + 1).map(force));
      // Weak and always the same: a trace that a codec leaves before or after it.
      const steady = (from: number, to: number) => {
        const near = from < a || to > z ? [] : list.slice(from, to + 1).map(force);
        return near.length > 2 && Math.max(...near) < 1.25 * Math.min(...near);
      };
      const rest = (i: number) => force(list[i]) < 0.03 * peak && (steady(i - 2, i) || steady(i, i + 2));
      return runs((i) => on[i] && force(list[i]) >= OVER * peak && !rest(i), a, z);
    });
    const peaks = parts.map(({ a, z }) => list.slice(a, z + 1).reduce((x, s) => (force(s) > force(x) ? s : x)));
    // Next to a strong change a codec leaves weak px here and there. That is no second effect.
    const strongest = peaks.reduce((x, s) => (force(s) > force(x) ? s : x), peaks[0]);
    const traces = peaks.map((s, i) => force(s) < OVER * force(strongest) && (s.pieces >= 4 || parts[i].z - parts[i].a < 2 || s.most < 0.15 * strongest.most));
    // A picture that never comes back is no effect: the scene itself is another one from there on.
    return parts.map((p, i) => ({ ...p, top: peaks[i] })).filter((_, i) => !traces[i]).flatMap(({ a, z, top }) => {
      const when = `From ${Math.round(list[a].t)} to ${Math.round(list[z].t)} ms`;
      const leaves = leavesPlace(list.slice(a, z + 1));
      const boxes = split ? this.placesIn(a, z) : [];
      const places = boxes.map((b) => this.only(b, a, z));
      // The old and the new place of one thing are no two effects.
      if (places.length > 1 && (!leaves || places.some((own) => leavesPlace(own.slice(a, z + 1))))) {
        const each = places.map((own, i) => this.effectsIn(own, boxes[i], given, warnings, false));
        const all = each.flat();
        if (each.filter((e) => e.length).length > 1) warnings.unshift(`From ${Math.round(Math.min(...all.map((e) => e.startMs)))} to ${Math.round(Math.max(...all.map((e) => e.endMs)))} ms ${each.length} places change at the same time. Each is measured on its own.`);
        return all;
      }
      // Brighter here and darker there, from edge to edge, but not everywhere: edges that are now somewhere else.
      const [bounds, cover] = [top.bounds, top.area / (this.region.width * this.region.height)];
      if (bounds && cover < 0.7 && wayOf(top) === "both" && this.region.width > 0.9 * this.width && bounds.width > 0.8 * this.region.width && bounds.height > 0.8 * this.region.height) { warnings.push(`${when} the whole picture moves. That is not counted as an effect: op camera measures it. An effect during such a movement cannot be measured, only looked at with op frames.`); return []; }
      if (leaves) { warnings.push(`${when} a thing leaves its place and moves. That is not counted as an effect: op track follows it.`); return []; }
      let stays = z === list.length - 1;
      if (stays && z > a) {
        const tail = list.slice(Math.max(a, z - 4), z + 1);
        const areas = tail.map((s) => s.area);
        const [left, peak] = [Math.max(...tail.map(force)), Math.max(...list.slice(a, z + 1).map(force))];
        // What is left can flicker a little. As weak as this it is a trace all the same.
        if (left >= 0.03 * peak && (Math.max(...areas) - Math.min(...areas) >= 0.05 * Math.max(...areas) || z - a < 6)) {
          if (a <= 1 && !given) { warnings.push("The picture changes from the first frame to the last. Neither a start nor an end is seen, so it is not counted as an effect. Give a range that begins before the effect."); return []; }
          warnings.push("The last effect is still there in the last frame, so its end is not seen.");
        } else if (left >= STAYS * peak && (a > 1 || given) && this.lives(a, z)) warnings.push("The last effect is still there in the last frame, so its end is not seen.");
        else if (left >= STAYS * peak) { warnings.push(`From ${Math.round(list[a].t)} ms something changed and stayed. That is not counted as an effect.`); return []; }
        else {
          while (z > a && force(list[z - 1]) <= 1.2 * left) z--;
          stays = false;
          warnings.push(`After ${Math.round(list[z].t)} ms a weak trace of the effect stays in the picture.`);
        }
      }
      const traced = this.tracesBefore(a, z);
      const rest = afterFlash(list.slice(a, z + 1), this.region.width * this.region.height);
      if (rest) {
        this.split.push(Math.round(list[a].t));
        return [this.describe(list, a, a + rest - 1, false), this.describe(list, a + rest, z, stays)];
      }
      const dense = denseOf(list.slice(a, z + 1));
      if (dense) {
        warnings.push(`${when} the whole picture moves or shakes under the effect. So only the part with most of the change was measured, and its size is estimated. Op camera measures the movement.`);
        const e = this.describe(list.map((s, i) => dense[i - a] ?? s), a, z, stays);
        return [{ ...e, radius: { value: e.radius.value, basis: "estimated", note: "Measured in a picture that moves or shakes." } }];
      }
      if (!traced) return [this.describe(list, a, z, stays)];
      const own = this.only(box, a, z, traced);
      const peak = Math.max(...own.map(force));
      return peak ? [this.describe(own, own.findIndex((s) => force(s) >= OVER * peak), z, stays)] : [];
    });
  }

  /** The px that changed go on changing among each other until the end, as a fire does. A new picture that stays, a page that turned dark for example, does not. Something that goes about, or light in one place and dark in another, can be a thing that moves. */
  private lives(a: number, z: number): boolean {
    const late = this.list.slice((a + z) >> 1, z + 1);
    const wide = (f: (s: Frame) => number) => Math.max(...late.map(f)) - Math.min(...late.map(f));
    if (late.length < 8 || late.some((s) => !s.px || wayOf(s) === "both") || Math.hypot(wide((s) => s.cx), wide((s) => s.cy)) > 0.5 * median(late.map((s) => s.own))!) return false;
    const own = late.map((s) => s.px);
    return own.slice(1).every((now, i) => {
      const was = new Map(Array.from(own[i]!.at, (j, n) => [j, own[i]!.rgba[n]]));
      let [same, both] = [0, 0];
      now!.at.forEach((j, n) => { const c = was.get(j); if (c === undefined) return; both++; if (apartBy(c, now!.rgba[n]) < 2 * this.level) same++; });
      const all = now!.at.length + was.size - both;
      return 1 - same / Math.max(1, all) > 0.03;
    });
  }

  /** Where the px of these frames lie, when that is in two to four places that stay clearly apart. In px of the frames. */
  private placesIn(a: number, z: number): Rect[] {
    const own = this.list.slice(a, z + 1);
    const top = Math.max(...own.map(force));
    if (own.some((s) => !s.px && force(s) >= 0.1 * top)) return [];
    const { width, height, data } = this.plate!;
    const sum = new Float32Array(width * height);
    const plain = new DataView(data.buffer, data.byteOffset);
    for (const s of own) s.px?.at.forEach((i, n) => {
      sum[i] += apartBy(s.px!.rgba[n], plain.getUint32(i * 4));
    });
    const mask = { width, height, bits: Uint8Array.from(sum, (v) => (v ? 1 : 0)) };
    const wide = closed(mask, this.box!);
    const all = groupsOf(wide.mask, this.box!).map((g) => {
      let v = 0;
      for (let y = g.y; y < g.y + g.height; y++) for (let x = g.x; x < g.x + g.width; x++) v += sum[y * width + x];
      return { ...g, v };
    }).sort((x, y) => y.v - x.v);
    const big = all.filter((g) => g.v >= 0.05 * all[0].v);
    if (big.length < 2 || big.length > 4) return [];
    const free = (p: Rect, q: Rect) => Math.max(p.x - q.x - q.width, q.x - p.x - p.width, p.y - q.y - q.height, q.y - p.y - p.height);
    const apart = big.every((p, i) => big.slice(i + 1).every((q) => free(p, q) > Math.max(6, 0.5 * Math.min(Math.max(p.width, p.height), Math.max(q.width, q.height)))));
    return apart ? big.map(({ x, y, width: w, height: h }) => ({ x, y, width: w, height: h })) : [];
  }

  private describe(list: readonly Frame[], a: number, z: number, open: boolean): Effect {
    const own = list.slice(a, z + 1);
    const top = own.reduce((x, s) => (force(s) > force(x) ? s : x), own[0]);
    // The last faint px say little about its size.
    const large = own.filter((s) => force(s) >= 0.1 * force(top)).reduce((x, s) => (s.own > x.own ? s : x), top);
    // When the size stays the same for long, noise decides which frame is the very largest. It is there from the first one that is as good as that.
    const there = own.findIndex((s) => s.own >= 0.97 * large.own && force(s) >= 0.1 * force(top));
    const later = own.slice(there + 1, own.indexOf(large) + 1);
    const big = later.length >= 4 && large.t - own[there].t > 0.3 * (own[own.length - 1].t - own[0].t) && median(later.map((s) => s.own))! <= 1.01 * own[there].own ? own[there] : large;
    const wide = own.reduce((x, s) => (s.area > x.area ? s : x), own[0]);
    const region = this.region.width * this.region.height;
    const end = open ? list[z].t : (list[z + 1]?.t ?? list[z].t);
    const start = own[0].t;
    const gap = Math.max(a ? start - list[a - 1].t : 0, end - list[z].t);
    const clipped = own.some((s) => s.clipped);
    const cover = Math.min(1, wide.area / region);
    const strong = own.filter((s) => force(s) >= 0.25 * force(top));
    // Sparks begin as one spot: how many they are is seen when they have flown apart.
    const late = strong.slice(strong.length >> 1);
    const apart = strong.filter((s) => s.main < 0.8 && s.pieces >= 4);
    const flown = (median(late.map((s) => s.main)) ?? 0) < 0.8 && (median(late.map((s) => s.pieces)) ?? 0) >= 4;
    const whole = !flown && (median(strong.map((s) => s.main)) ?? 0) >= 0.8;
    const box = (whole ? wide.largest : wide.bounds) ?? this.region;
    const long = Math.max(box.width, box.height) / Math.max(1, Math.min(box.width, box.height));
    const pieces = whole ? 1 : Math.round(median((flown ? apart.filter((s) => force(s) >= 0.5 * force(top)).concat(apart.slice(0, 1)) : strong).map((s) => s.pieces)) ?? 0);
    const ring = strong.length >= 2 && (median(strong.map((s) => s.around)) ?? 0) >= 0.6 && isRing(strong.map((s) => ({ ...s, pieces: s.main >= 0.8 ? 1 : s.pieces, parts: [], fan: [] })));
    const travel = Math.hypot(strong[strong.length - 1].cx - strong[0].cx, strong[strong.length - 1].cy - strong[0].cy);
    const shape: Shape = cover > 0.7 && !ring ? "whole-picture" : ring ? "ring" : pieces >= 4 ? "many-pieces" : long > 2.6 || travel > 1.5 * Math.min(box.width, box.height) ? "streak" : "one-area";
    const few = own.length < 3;
    // It grows only as long as it has not reached its largest size.
    const r = own.map((s) => ({ t: s.t, r: s.own }));
    const speed = growth(r, 0.06 * big.own);
    const grows = shape !== "whole-picture" && big.own - own[0].own > Math.max(3, 0.15 * big.own);
    const before = own.slice(0, own.indexOf(big) + 1);
    const easing = grows && before.length >= 4 ? fitEasing(before.map((s) => ({ t: s.t, p: (s.own - own[0].own) / (big.own - own[0].own) })), Math.max(0.01, 1 / (big.own - own[0].own)), { before: false, after: own.indexOf(big) < own.length - 2 }) : undefined;
    // Linear light back to a colour, scaled to its strongest channel: its tint, not its strength.
    const most = Math.max(...top.vec.map(Math.abs), 1e-6);
    const coded = (v: number) => { const x = Math.max(0, v / most); return 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055); };
    const tint = hex(top.vec.map(coded));
    const way = wayOf(top);
    // Where it changes the px most, least of the background is mixed in.
    const deep = strong.reduce((x, s) => (s.most > x.most ? s : x), top);
    const seen = mixed(top.vec) ? (deep.seen ?? top.seen) : undefined;
    const tints = seen && !(way === "darker" && seen.plain) ? seen.colours : undefined;
    const held = holdOf(own, start, open ? undefined : end) ?? pulseOf(own, big.own, start, open ? undefined : end);
    const pulse = held?.pulse ? `, its strength going down and up by about ${Math.round(100 * held.pulse)}% meanwhile` : "";
    const peakMs = held ? held.fromMs : top.t;
    const goes = held ? held.toMs : top.t;
    const faded = own.find((s) => s.t > goes && force(s) <= 0.1 * force(top))?.t ?? (open ? undefined : end);
    // What is seen first cannot be larger than it ever gets: then those px are not all of the effect.
    const from = own[0].own <= big.own ? round3(own[0].own) : undefined;
    const sizeNote = clipped ? { note: "It touches the edge of the region, so this is the least it can be." } : {};
    const dur = round3(end - start);
    const css = easing?.best && easing.verdict !== "unknown" ? writeAs(easing.best) : undefined;
    const pct = (v: number) => Math.round(v * 1000) / 1000;
    return {
      startMs: start, peakMs, endMs: end, durationMs: dur, errorMs: round3(gap),
      shape: few ? { basis: "unknown", note: "Fewer than three frames show it." } : { value: shape, basis: "estimated" },
      radius: { value: { ...(from === undefined ? {} : { start: from }), largest: round3(big.own), atMs: big.t }, basis: clipped ? "estimated" : "measured", ...sizeNote },
      expansionPxPerS: !grows ? { basis: "unknown", note: "Its size does not grow clearly." } : speed && before.length >= 3 ? { value: Math.round(speed.speed), basis: clipped ? "estimated" : "measured", ...sizeNote } : { basis: "unknown", note: "Too few frames show it growing." },
      ...(easing && easing.verdict !== "unknown" ? { expansionEasing: easing } : {}),
      brightness: { value: { peakChange: pct(top.level), way }, basis: "measured" },
      colour: !tints && way === "darker" ? { basis: "unknown", note: "It takes light away, so it has no colour of its own to measure." }
        : !tints ? { value: tint, basis: "estimated", note: "The colour of the added light. On a coloured background the effect itself can differ." }
        : tints.length > 1 ? { basis: "estimated", note: `Several colours: ${tints.join(", ")}. Seen in the px where it is strongest.` }
        : { value: tints[0], basis: "estimated", note: "The colour of the px where it is strongest. Where it is not opaque, the background is mixed in." },
      ...(tints && tints.length > 1 ? { colours: tints } : {}),
      coverage: { value: pct(cover), basis: "measured" },
      fadeMs: faded === undefined ? { basis: "unknown", note: "Its end is not in the range." } : { value: round3(faded - goes), basis: "measured" },
      ...(held ? { hold: held } : {}),
      pieces: { value: pieces, basis: "estimated", note: "Pieces that overlap count as one." },
      centre: { x: round3(top.cx), y: round3(top.cy) },
      box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) },
      suggestions: {
        basis: "suggestion",
        ...(held ? {
          css: `${grows ? `scale(${pct(own[0].own / big.own)}) to scale(1), ` : ""}opacity 0 to 1 in ${Math.round(held.inMs)}ms, hold ${Math.round(held.holdMs)}ms${pulse}${held.outMs === undefined ? "" : `, back to 0 in ${Math.round(held.outMs)}ms`}`,
          roblox: `Tween transparency: ${pct(held.inMs / 1000)} s in, ${pct(held.holdMs / 1000)} s hold${pulse}${held.outMs === undefined ? "" : `, ${pct(held.outMs / 1000)} s out`}`,
        } : grows ? {
          css: `@keyframes: scale(${pct(own[0].own / big.own)}) to scale(1) and opacity 1 to 0, ${css?.css ?? `${Math.round(dur)}ms`}`,
          roblox: `${shape === "many-pieces" ? "ParticleEmitter: Lifetime" : "Tween Size and Transparency over"} ${pct(dur / 1000)} s, final size ${pct((2 * big.own) / this.width)} of the picture's width${css?.roblox ? `, ${css.roblox}` : ""}`,
          three: `scale from ${pct(own[0].own / big.own)} to 1 over ${pct((big.t - start) / 1000)} s, opacity to 0 at ${pct(dur / 1000)} s`,
        } : { css: `opacity 0 to 1 in ${Math.round(top.t - start)}ms, back to 0 in ${Math.round(end - top.t)}ms`, roblox: `Tween transparency: ${pct((top.t - start) / 1000)} s in, ${pct((end - top.t) / 1000)} s out` }),
      },
    };
  }
}

/** Px that stand almost alone: grain, and what a codec leaves. Undefined when there are none. */
function singles(m: Mask, box: Rect): Uint8Array | undefined {
  let out: Uint8Array | undefined;
  const w = m.width;
  for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x, i = y * w + x; x < box.x + box.width; x++, i++) {
    if (!m.bits[i]) continue;
    let n = 0;
    for (let b = Math.max(0, y - 1); b <= Math.min(m.height - 1, y + 1) && n < 3; b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) n += m.bits[b * w + a];
    if (n < 3) (out ??= new Uint8Array(m.bits.length))[i] = 1;
  }
  return out;
}

/** Px in groups that are weak all over, away from a strong change: what a codec leaves here and there. They would say that a small effect is large. */
function tracesIn(m: Mask, strength: Uint8Array, most: number, box: Rect): Uint8Array | undefined {
  let out: Uint8Array | undefined;
  for (const g of groupsOf(closed(m, box).mask, box)) {
    const rows = Array.from({ length: g.height }, (_, y) => [(g.y + y) * m.width + g.x, (g.y + y) * m.width + g.x + g.width]);
    if (rows.some(([a, z]) => strength.subarray(a, z).some((v) => v >= 0.15 * most))) continue;
    out ??= new Uint8Array(m.bits.length);
    for (const [a, z] of rows) out.fill(1, a, z);
  }
  return out;
}

/** Small gaps are closed: a bright background makes holes in a ring. */
function closed(m: Mask, box: Rect): { mask: Mask; gap: number } {
  const gap = Math.max(1, Math.round(m.width / 160));
  const [w, x1, y1] = [m.width, box.x + box.width, box.y + box.height];
  const [wide, bits] = [new Uint8Array(m.bits.length), new Uint8Array(m.bits.length)];
  for (let y = box.y; y < y1; y++) for (let x = box.x; x < x1; x++) if (m.bits[y * w + x]) wide.fill(1, y * w + Math.max(box.x, x - gap), y * w + Math.min(x1, x + gap + 1));
  for (let y = box.y; y < y1; y++) for (let x = box.x; x < x1; x++) if (wide[y * w + x]) for (let b = Math.max(box.y, y - gap); b <= Math.min(y1 - 1, y + gap); b++) bits[b * w + x] = 1;
  return { mask: { ...m, bits }, gap };
}

/** How many pieces count, and the share of the largest. For that one small gaps are closed. */
function piecesOf(m: Mask, box: Rect, k: number): Pick<Frame, "pieces" | "main" | "largest" | "pair"> {
  const { mask, gap } = closed(m, box);
  const groups = groupsOf(mask, box);
  if (!groups.length) return { pieces: 0, main: 0 };
  const all = groups.reduce((n, g) => n + g.area, 0);
  const [a, b] = groups;
  const apart = groupsOf(m, box);
  const largest = { x: (a.x + gap) * k, y: (a.y + gap) * k, width: Math.max(1, a.width - 2 * gap) * k, height: Math.max(1, a.height - 2 * gap) * k };
  return { pieces: apart.filter((g) => g.area >= 0.02 * apart[0].area).length, main: a.area / all, largest, ...(b && a.area + b.area >= 0.8 * all ? { pair: [a, b] as [Rect, Rect] } : {}) };
}

const wayOf = (s: Frame) => (s.light > 4 * s.dark ? "brighter" : s.dark > 4 * s.light ? "darker" : "both");

/** Some light is added and some is taken away, or only taken away. */
const mixed = (v: readonly number[]) => Math.min(...v) < -0.02 * Math.max(...v.map(Math.abs));

/** How much each px changed, and the most that is no single hot px. */
function strengthOf(r: Raster, plate: Raster, m: Mask, box: Rect): { most: number; strength: Uint8Array } {
  const strength = new Uint8Array(m.bits.length);
  const ladder = new Uint32Array(256);
  let n = 0;
  for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x, i = y * m.width + x; x < box.x + box.width; x++, i++) if (m.bits[i]) {
    const p = i * 4;
    strength[i] = Math.max(Math.abs(r.data[p] - plate.data[p]), Math.abs(r.data[p + 1] - plate.data[p + 1]), Math.abs(r.data[p + 2] - plate.data[p + 2]));
    ladder[strength[i]]++;
    n++;
  }
  let most = 255;
  for (let k = ladder[255]; k < 0.02 * n && most > 0; ) k += ladder[--most];
  return { most: n ? most : 0, strength };
}

/** The px that changed most are the ones where least of the background is mixed in. */
function seenIn(r: Raster, plate: Raster, strength: Uint8Array, most: number): Seen {
  const at = (d: Raster, i: number) => [d.data[i * 4], d.data[i * 4 + 1], d.data[i * 4 + 2]];
  const spread = (c: number[]) => Math.max(...c) - Math.min(...c);
  // By hue in 12 steps, and one for greys.
  const bins = Array.from({ length: 13 }, (_, step) => ({ step, px: [] as number[] }));
  const [now, before]: [number[], number[]] = [[], []];
  for (let i = 0; i < strength.length; i++) if (strength[i] >= Math.max(1, 0.6 * most)) {
    const c = at(r, i);
    bins[hueStep(c)].px.push(i);
    if (strength[i] < 0.8 * most) continue;
    now.push(spread(c));
    before.push(spread(at(plate, i)));
  }
  const all = bins.reduce((n, b) => n + b.px.length, 0);
  const found: typeof bins = [];
  for (const b of bins.filter((x) => x.px.length).sort((x, y) => y.px.length - x.px.length)) {
    // A colour on the border of two steps lies in both of them.
    const near = found.find((f) => f.step < 12 && b.step < 12 && [1, 11].includes(Math.abs(f.step - b.step)));
    if (near) near.px = near.px.concat(b.px);
    else found.push({ ...b });
  }
  const colours = found.filter((f) => f.px.length >= 0.12 * all).sort((x, y) => y.px.length - x.px.length).slice(0, 3).map(({ px }) => {
    const top = median(px.map((i) => strength[i]).sort((x, y) => y - x).slice(0, Math.ceil(0.1 * px.length))) ?? 0;
    const best = px.filter((i) => strength[i] >= 0.9 * top).map((i) => at(r, i));
    return hex([0, 1, 2].map((k) => median(best.map((c) => c[k])) ?? 0));
  });
  return { colours, plain: (median(now) ?? 0) < (median(before) ?? 0) + 20 };
}
/** Twelve steps around the colour wheel, and 12 for a grey. */
function hueStep([r, g, b]: number[]): number {
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
  if (hi - lo < 24) return 12;
  const h = hi === r ? (g - b) / (hi - lo) : hi === g ? 2 + (b - r) / (hi - lo) : 4 + (r - g) / (hi - lo);
  return Math.floor(h * 2 + 12) % 12;
}

/**
 * The frames that differ least from each other: the first of the first three that is like the one after it, and all
 * after it that are still like it. The very first frame of a file is a key frame, which looks a little different.
 */
function quietest(first: readonly Picture[], box: Rect): { from: number; to: number } {
  const differ = (a: Picture, b: Picture) => {
    const [seen, area] = [new Uint32Array(256), box.width * box.height];
    for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x, p = (y * a.width + x) * 4; x < box.x + box.width; x++, p += 4) seen[Math.max(Math.abs(a.data[p] - b.data[p]), Math.abs(a.data[p + 1] - b.data[p + 1]), Math.abs(a.data[p + 2] - b.data[p + 2]))]++;
    // Grain is everywhere, so nine of ten px say how much it is.
    let [usual, left] = [0, 0.9 * area];
    while (usual < 255 && left > seen[usual]) left -= seen[usual++];
    let n = 0;
    for (let v = Math.max(10, Math.ceil(3.1 * usual + 2)); v < 256; v++) n += seen[v];
    return n / area;
  };
  const LIKE = 0.0003;
  for (let from = 0; from < Math.min(3, first.length - 1); from++) {
    if (differ(first[from], first[from + 1]) > LIKE) continue;
    let to = from + 1;
    while (to + 1 < first.length && differ(first[from], first[to + 1]) <= LIKE) to++;
    return { from, to };
  }
  return { from: 0, to: 0 };
}

/** For every px and channel the middle value: what only one frame shows is not in it. */
function middleOf(list: readonly Picture[]): Raster {
  if (list.length < 3) return asRaster(list[0]);
  const data = new Uint8Array(list[0].data.length);
  const v = new Uint8Array(list.length);
  for (let i = 0; i < data.length; i++) {
    for (let k = 0; k < v.length; k++) {
      const x = list[k].data[i];
      let j = k;
      for (; j > 0 && v[j - 1] > x; j--) v[j] = v[j - 1];
      v[j] = x;
    }
    data[i] = v[v.length >> 1];
  }
  return { ...asRaster(list[0]), data };
}

/** It stays at its strongest: a flat top, and not the round top of something that rises and falls all the time. */
function holdOf(own: readonly Frame[], start: number, end: number | undefined): Effect["hold"] {
  // Codec noise makes one frame stronger than the ones beside it.
  const v = own.map((_, i) => median(own.slice(Math.max(0, i - 1), i + 2).map(force)) ?? 0);
  const top = Math.max(...v);
  /** How long it is at least this strong, ms, read between the frames. */
  const wide = (k: number) => {
    const a = v.findIndex((x) => x >= k * top);
    let z = v.length - 1;
    while (v[z] < k * top) z--;
    const between = (i: number, j: number) => own[i].t + ((k * top - v[i]) / (v[j] - v[i])) * (own[j].t - own[i].t);
    return { a, z, ms: (z < v.length - 1 ? between(z + 1, z) : own[z].t) - (a ? between(a - 1, a) : own[a].t) };
  };
  const { a, z } = wide(0.93);
  if (z - a < 4 || own[z].t - own[a].t < 90 || Math.min(...v.slice(a, z + 1)) < 0.85 * top) return undefined;
  // A round top is only half as wide near its peak as a little lower down.
  if (wide(0.97).ms < 0.75 * wide(0.9).ms) return undefined;
  return { fromMs: own[a].t, toMs: own[z].t, inMs: round3(own[a].t - start), holdMs: round3(own[z].t - own[a].t), ...(end === undefined ? {} : { outMs: round3(end - own[z].t) }) };
}

/** It has its full size and keeps it, but its strength goes down and comes back, not by more than half. */
function pulseOf(own: readonly Frame[], size: number, start: number, end: number | undefined): Effect["hold"] {
  const v = own.map((_, i) => median(own.slice(Math.max(0, i - 1), i + 2).map(force)) ?? 0);
  const top = Math.max(...v);
  const strong = v.map((x) => x >= 0.85 * top);
  const a = strong.indexOf(true);
  const low = Math.min(...v.slice(a, strong.lastIndexOf(true) + 1));
  // It can also go at a weak moment of its pulse.
  const z = v.map((x) => x >= low).lastIndexOf(true);
  if (z - a < 6 || own[z].t - own[a].t < 0.5 * (own[own.length - 1].t - start) || low >= 0.85 * top || low < 0.5 * top || own.slice(a, z + 1).some((s) => s.own < 0.93 * size)) return undefined;
  return { fromMs: own[a].t, toMs: own[z].t, inMs: round3(own[a].t - start), holdMs: round3(own[z].t - own[a].t), ...(end === undefined ? {} : { outMs: round3(end - own[z].t) }), pulse: Math.round(100 * (1 - low / top)) / 100 };
}

/**
 * An explosion often begins with a flash that is much stronger, or much wider, than all that follows. Where that rest
 * begins, when it is more than the flash that dies away: it changes its px nearly as much, but at one place, or as pieces that fly apart.
 */
function afterFlash(own: readonly Frame[], region: number): number | undefined {
  const rest = (is: (s: Frame) => boolean) => {
    const f = own.length - [...own].reverse().findIndex((s) => !is(s));
    return f > own.length || own.length - f < 4 || own[own.length - 1].t - own[f].t < 100 ? undefined : f;
  };
  const most = (l: readonly Frame[]) => Math.max(...l.map((s) => s.most));
  const f = rest((s) => s.area < 0.7 * region);
  if (f && own[f].area < 0.35 * region && f <= own.length / 3 && own.slice(0, f).every((s) => s.area > 0.7 * region) && most(own.slice(f)) >= 0.6 * most(own.slice(0, f))) return f;
  const g = rest((s) => s.pieces >= 4);
  if (!g) return undefined;
  const [before, after] = [own.slice(0, g), own.slice(g)];
  const size = (l: readonly Frame[]) => Math.max(...l.map((s) => s.own));
  const strongest = Math.max(...before.map(force));
  const one = before.every((s) => s.main >= 0.8 && s.pieces < 4);
  return one && Math.max(...after.map(force)) < 0.25 * strongest && after[0].most >= 0.4 * most(before) && size(after) >= 1.3 * Math.max(after[0].own, size(before)) ? g : undefined;
}

/** The frames of a shaking picture, each with only the dense part. Not when it lies now here and now there: then it is a part of the movement. */
function denseOf(own: readonly Frame[]): Frame[] | undefined {
  const top = Math.max(...own.map(force));
  const dense = own.map((s) => s.dense);
  const strong = dense.filter((c): c is Frame => !!c?.bounds && force(c) >= 0.25 * top);
  if (strong.length < 3) return undefined;
  const [x, y] = [median(strong.map((s) => s.cx))!, median(strong.map((s) => s.cy))!];
  if (!strong.every((s) => Math.hypot(s.cx - x, s.cy - y) < 0.5 * s.own && wayOf(s) !== "both")) return undefined;
  // A frame in which it could not be told from the edges around it says nothing about its size, so the size from before stays.
  const largest = 1.1 * Math.max(...strong.map((s) => s.own));
  let last = strong[0];
  return own.map((s, i) => {
    const now = dense[i] ?? s;
    if (now.own <= largest) last = now;
    return { ...last, t: s.t };
  });
}

/** When px changed at all four edges: all that lies beside the one dense part that holds most of the change. A moved picture alone changes its edges and leaves gaps between them. */
function besideDense(m: Mask, strength: Uint8Array, box: Rect): Uint8Array | undefined {
  const c = Math.max(4, Math.round(m.width / 60));
  const [w, h] = [Math.ceil(box.width / c), Math.ceil(box.height / c)];
  const [n, sum] = [new Uint32Array(w * h), new Uint32Array(w * h)];
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    const i = (box.y + y) * m.width + box.x + x;
    if (!m.bits[i]) continue;
    const k = Math.floor(y / c) * w + Math.floor(x / c);
    n[k]++;
    sum[k] += strength[i];
  }
  const some = (from: number, step: number, count: number) => { for (let i = 0; i < count; i++) if (n[from + i * step]) return true; return false; };
  if (!some(0, 1, w) || !some((h - 1) * w, 1, w) || !some(0, w, h) || !some(w - 1, w, h)) return undefined;
  // Where fine structure lies close together a moved picture fills its cells too, but not as strongly as an effect.
  const mean = Float32Array.from(sum, (v) => v / c / c);
  const weak = 0.2 * Math.max(...mean);
  const cells = { width: w, height: h, bits: Uint8Array.from(n, (v, k) => (mean[k] >= weak && v >= 0.7 * Math.min(c, box.width - (k % w) * c) * Math.min(c, box.height - Math.floor(k / w) * c) ? 1 : 0)) };
  const g = groupsOf(cells, { x: 0, y: 0, width: w, height: h })[0];
  if (!g) return undefined;
  // A cell more on each side: the soft edge of a glow does not fill its cells.
  const [x0, y0, x1, y1] = [Math.max(0, g.x - 1), Math.max(0, g.y - 1), Math.min(w, g.x + g.width + 1), Math.min(h, g.y + g.height + 1)];
  let own = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) own += sum[y * w + x];
  if (own < 0.6 * sum.reduce((a, b) => a + b, 0) || (x1 - x0) * (y1 - y0) > 0.5 * w * h) return undefined;
  const out = new Uint8Array(m.bits.length).fill(1);
  for (let y = box.y + y0 * c; y < Math.min(box.y + box.height, box.y + y1 * c); y++) out.fill(0, y * m.width + box.x + x0 * c, y * m.width + Math.min(box.x + box.width, box.x + x1 * c));
  return out;
}

/** One place that gets darker again and again and hardly rests between: a light that was already on in the frame taken for the clean one. */
function alwaysLit(list: readonly Effect[]): string | undefined {
  if (list.length < 2 || list.every((e) => e.brightness.value!.way === "brighter")) return undefined;
  const size = Math.max(...list.map((e) => e.radius.value!.largest));
  if (list.some((e) => Math.hypot(e.centre.x - list[0].centre.x, e.centre.y - list[0].centre.y) > 0.5 * size)) return undefined;
  if (list.reduce((n, e) => n + e.durationMs, 0) < 0.6 * (list[list.length - 1].endMs - list[0].startMs)) return undefined;
  const steps = list.slice(1).map((e, i) => e.peakMs - list[i].peakMs);
  const step = median(steps) ?? 0;
  const even = steps.length > 1 && steps.every((s) => Math.abs(s - step) <= 0.15 * step);
  const low = list.filter((e) => e.brightness.value!.way !== "brighter").reduce((x, e) => (e.brightness.value!.peakChange > x.brightness.value!.peakChange ? e : x));
  return `The first frames were taken as the picture without the effect, but they seem to show it already: one place gets weaker again and again${even ? `, about every ${Math.round(step)} ms,` : ""} and hardly rests. Give the time of a frame without it (plate), or its weakest moment, ${Math.round(low.peakMs)} ms, to measure how it pulses. In a terminal: --plate <time>.`;
}

/** Two places of about one size change, one of them always the same and the other further and further away: where a thing was, and where it is. */
function leavesPlace(own: readonly Frame[]): boolean {
  const top = Math.max(...own.map(force));
  const strong = own.filter((s) => force(s) >= 0.25 * top);
  const pairs = strong.flatMap((s) => (s.pair ? [s.pair] : []));
  if (pairs.length < 3 || pairs.length < 0.3 * strong.length) return false;
  const off = (a: Rect, b: Rect) => Math.max(Math.abs(a.x + a.width / 2 - b.x - b.width / 2) / Math.max(a.width, b.width), Math.abs(a.y + a.height / 2 - b.y - b.height / 2) / Math.max(a.height, b.height));
  const alike = (a: Rect, b: Rect, k: number) => Math.max(a.width / b.width, b.width / a.width, a.height / b.height, b.height / a.height) < k;
  // Just after it leaves, what it uncovers is only an edge of its place. In the middle of the way more is seen of it.
  return [...pairs[pairs.length >> 1], ...pairs[pairs.length - 1]].some((place) => {
    const others: Rect[] = [];
    for (const [a, b] of pairs) {
      const [near, far] = off(a, place) <= off(b, place) ? [a, b] : [b, a];
      if (off(near, place) > 0.25 || !alike(near, place, 1.5) || !alike(far, place, 2)) continue;
      others.push(far);
    }
    return others.length >= Math.max(3, 0.5 * pairs.length) && others.some((o) => off(o, others[0]) > 0.25);
  });
}
export { hollow };
