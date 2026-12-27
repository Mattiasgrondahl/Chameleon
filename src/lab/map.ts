// The dependency map: what is connected to one element. Three relations, never mixed up:
//   contains             it lies inside the other one
//   could affect         worked out from how the page is laid out, nothing was tried
//   moved in this trial  seen, when one CSS value was changed in a throwaway page
import sharp from "sharp";
import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import { edgeError, round2 } from "../checks/verdict.js";
import { nameSchema, SCENARIO_NAMES } from "../front/play.js";
import { forReading } from "../front/runs.js";
import { cssChange, type CssChange } from "../front/specs.js";
import { normaliseUrl } from "../inspect.js";
import { escapeHtml } from "../report.js";
import type { DomElement, Rect } from "../types.js";
import type { Conditions } from "./experiment.js";

export type Relation = "contains" | "could affect" | "moved in this trial";
export interface Link { from: string; to: string; kind: Relation; why: string }

const size = z.number().int().min(1).max(10_000);
const whereSchema = z.object({ selector: z.string().min(1).max(2_000).optional(), check: z.string().max(200).optional(), width: size.optional(), height: size.optional(), state: nameSchema.optional(), scenario: z.enum(SCENARIO_NAMES).optional(), css: z.array(cssChange).max(6).optional() });
export type Where = z.output<typeof whereSchema>;
/** What a run kept about one finding. It is read from a file, so it is checked like any input. */
export const whereOf = (v: unknown): Where => whereSchema.safeParse(v).data ?? {};
/** Only the conditions, for looking at the same place with another change. */
export function conditionsOf(v: unknown): Conditions | undefined {
  const { width, height, state, scenario } = whereOf(v);
  return width ? { width, ...(height ? { height } : {}), ...(state ? { state } : {}), ...(scenario ? { scenario } : {}) } : undefined;
}
/** Whether an address is the page a run was about. A run keeps no query and no sign-in of a server address. */
export function sameAddress(ctx: CheckContext, url: string, kept: unknown): boolean {
  const full = (u: string) => { const at = normaliseUrl(ctx.pageUrl(forReading(ctx, { url: u }).url), ctx.baseDir); return URL.canParse(at) ? new URL(at).href : at; };
  return typeof kept === "string" && full(url) === full(kept);
}

export const WINDOW = "the window";
const near = (a: number, b: number, by = 0.6): boolean => Math.abs(a - b) <= by;
const px = (n: number): string => `${round2(n)} px`;
export const boxIn = (e: DomElement): Rect => e.layout?.box ?? e.box;
const free = (e: DomElement): boolean => /absolute|fixed/.test(e.layout?.position ?? "");
const isRow = (e?: DomElement): boolean => /flex/.test(e?.layout?.display ?? "") && !/column/.test(e!.layout!.flexDirection);
const isColumn = (e?: DomElement): boolean => /flex/.test(e?.layout?.display ?? "") && !isRow(e);
const isGrid = (e?: DomElement): boolean => /grid/.test(e?.layout?.display ?? "");
export const roomIn = (e: DomElement): number => boxIn(e).width - e.layout!.padding[1] - e.layout!.padding[3] - e.layout!.border[1] - e.layout!.border[3];

/** What the computed layout does not tell about an element. */
export interface Fact {
  /** Which axes it cuts off: overflow-x: clip leaves the other one open. */
  cuts?: { x: boolean; y: boolean };
  /** As it was written: a percentage is no longer one in the computed layout. */
  width: string;
  /** Custom properties that decide a value of it, tried on the open page. */
  vars: { name: string; property: string }[];
  /** For an absolute or fixed box: what it is placed against. That is often not its parent. */
  against?: string;
  /** The box whose width a container query for it asks about. */
  container?: string;
  /** Pixels on the screen for one CSS pixel. 0: turned or stretched, so one number does not say it. */
  scale: number;
}

export const pathOf = (elements: readonly DomElement[], e: DomElement): DomElement[] => {
  const out: DomElement[] = [];
  for (let p = elements[e.parent]; p && !out.includes(p); p = elements[p.parent]) out.unshift(p);
  return out;
};

/** Whether its width comes from the box around it. */
function fluid(e: DomElement, parent: DomElement | undefined, f?: Fact): boolean {
  if (!f || free(e)) return false;
  if (/%/.test(f.width)) return true;
  if (f.width !== "auto") return false;
  if (isGrid(parent)) return true;
  if (/inline|contents/.test(e.layout!.display) || /^(img|video|canvas|svg|input|button|select)$/.test(e.tag)) return false;
  return isRow(parent) ? e.layout!.flexGrow > 0 || e.layout!.flexShrink > 0 : true;
}

/** What one parent does to what is in it, in a few words. */
export function doesTo(e: DomElement): string {
  const l = e.layout!;
  return [isGrid(e) ? "a grid" : isRow(e) ? "a row" : /flex/.test(l.display) ? "a column" : "", px(boxIn(e).width) + " wide", l.maxWidth !== undefined ? `at most ${px(l.maxWidth)}` : "", l.scrolls ? "scrolls" : l.clips ? "cuts off what does not fit" : "", l.position === "fixed" ? "fixed to the window" : ""].filter(Boolean).join(", ");
}

/** Why `a` could change where `b` is or how large it is, when both have the same parent. */
function beside(a: DomElement, b: DomElement, parent: DomElement | undefined): string | undefined {
  if (free(a) || free(b)) return undefined;
  const name = parent?.selector ?? "the page";
  if (isGrid(parent)) return `in the same grid, ${name}`;
  const [x, y] = [boxIn(a), boxIn(b)];
  if (isRow(parent)) return Math.min(x.y + x.height, y.y + y.height) - Math.max(x.y, y.y) > 0 || parent!.layout!.flexWrap === "wrap" ? `in the same row, ${name}` : undefined;
  if (isColumn(parent) && b.layout!.flexGrow > 0) return `in the same column, ${name}`;
  return a.index < b.index ? "the upper one decides where the lower one starts" : undefined;
}

const INNER = "the inner width follows the outer one";
/** All relations around one element that the layout tells, without trying anything. */
export function linksAround(elements: readonly DomElement[], subject: DomElement, facts: ReadonlyMap<string, Fact>): Link[] {
  const links: Link[] = [];
  const put = (from: string, to: string, kind: Relation, why: string) => void (from !== to && !links.some((l) => l.from === from && l.to === to && l.kind === kind) && links.push({ from, to, kind, why }));
  const kids = (p: number) => elements.filter((e) => e.parent === p && e.index !== p);
  for (const x of [subject, ...pathOf(elements, subject).reverse()]) {
    const parent = elements[x.parent];
    const holder = parent?.selector ?? WINDOW;
    put(holder, x.selector, "contains", parent ? doesTo(parent) : "");
    const { against, container } = facts.get(x.selector) ?? {};
    if (x.layout!.position === "fixed" && (against ?? WINDOW) === WINDOW) put(WINDOW, x.selector, "could affect", "fixed to the window");
    else if (x.layout!.position !== "fixed" && fluid(x, parent, facts.get(x.selector))) put(holder, x.selector, "could affect", INNER);
    if (against) put(against, x.selector, "could affect", "it is placed against this box");
    if (container) put(container, x.selector, "could affect", "a container query asks how wide this box is");
    const all = kids(x.parent);
    // In a plain column only the one right before it decides where it starts. One that grows gets what the others leave.
    const plain = !isRow(parent) && !isGrid(parent) && !(isColumn(parent) && x.layout!.flexGrow > 0);
    const earlier = all.filter((o) => o.index < x.index && !free(o)).slice(-1);
    for (const o of plain ? earlier : all) if (o !== x) { const why = beside(o, x, parent); if (why) put(o.selector, x.selector, "could affect", why); }
  }
  const parent = elements[subject.parent];
  for (const o of kids(subject.parent)) if (o !== subject) { const why = beside(subject, o, parent); if (why) put(subject.selector, o.selector, "could affect", why); }
  for (const k of kids(subject.index)) if (fluid(k, subject, facts.get(k.selector)) || isRow(subject) || isGrid(subject)) put(subject.selector, k.selector, "could affect", isRow(subject) || isGrid(subject) ? "the outer box shares out its room" : INNER);
  for (const [sel, f] of facts) for (const v of f.vars) put(v.name, sel, "could affect", `sets ${v.property}`);
  return links;
}

/** What leads to `root` (or away from it), nearest first. Each one is visited once, so a circle ends. */
export function walk(links: readonly Link[], root: string, way: "into" | "from", kind: Relation = "could affect", most = 40): { direct: Link[]; indirect: string[]; left: number } {
  const [here, there] = way === "into" ? (["to", "from"] as const) : (["from", "to"] as const);
  const seen = new Set([root]);
  const direct: Link[] = [];
  const indirect: string[] = [];
  let left = 0;
  for (let edge = [root], depth = 0; edge.length; depth++) {
    const next: string[] = [];
    for (const at of edge) for (const l of links) {
      if (l.kind !== kind || l[here] !== at || seen.has(l[there])) continue;
      seen.add(l[there]);
      next.push(l[there]);
      if (direct.length + indirect.length >= most) left++;
      else if (depth === 0) direct.push(l);
      else indirect.push(l[there]);
    }
    edge = next;
  }
  return { direct, indirect, left };
}

export interface Move { selector: string; tag: string; parent?: string; dx: number; dy: number; dw: number; dh: number; /** Against its parent: what is left when the parent moved too. */ rx: number; ry: number; gone?: "gone" | "came" }

/** What changed place or size between two looks. Elements are matched by their selector, never by their looks. */
export function movesOf(before: readonly DomElement[], after: readonly DomElement[]): { moved: Move[]; rode: string[] } {
  const now = new Map(after.map((e) => [e.selector, e]));
  const was = new Set(before.map((e) => e.selector));
  const shift = new Map<string, { dx: number; dy: number }>();
  const moved: Move[] = [];
  const rode: string[] = [];
  for (const e of before) {
    const to = now.get(e.selector);
    const parent = before[e.parent]?.selector;
    if (!to) { moved.push({ selector: e.selector, tag: e.tag, parent, dx: 0, dy: 0, dw: 0, dh: 0, rx: 0, ry: 0, gone: "gone" }); continue; }
    const [a, b] = [boxIn(e), boxIn(to)];
    const d = { dx: b.x - a.x, dy: b.y - a.y, dw: b.width - a.width, dh: b.height - a.height };
    shift.set(e.selector, d);
    if (Object.values(d).every((v) => near(v, 0))) continue;
    const p = (parent !== undefined && shift.get(parent)) || { dx: 0, dy: 0 };
    const m = { selector: e.selector, tag: e.tag, parent, ...d, rx: d.dx - p.dx, ry: d.dy - p.dy };
    if ([m.dw, m.dh, m.rx, m.ry].every((v) => near(v, 0))) rode.push(e.selector);
    else moved.push(m);
  }
  for (const e of after) if (!was.has(e.selector)) moved.push({ selector: e.selector, tag: e.tag, parent: after[e.parent]?.selector, dx: 0, dy: 0, dw: 0, dh: 0, rx: 0, ry: 0, gone: "came" });
  // Inside something that appeared or went away, everything did.
  const all = new Map(moved.map((m) => [m.selector, m]));
  return { moved: moved.filter((m) => !m.gone || all.get(m.parent ?? "")?.gone !== m.gone), rode };
}

const size2 = (n: number, more: string, less: string): string => (near(n, 0) ? "" : `${px(Math.abs(n))} ${n > 0 ? more : less}`);
const place = (x: number, y: number): string => [size2(x, "to the right", "to the left"), size2(y, "down", "up")].filter(Boolean).join(" and ");

export interface Group { name: string; members: string[]; text: string }
/** Neighbours that changed in the same way are one group. */
export function groupMoves(moved: readonly Move[]): Group[] {
  const by = new Map<string, Move[]>();
  const keys = new Map<string, string>();
  for (const m of moved) {
    const resized = !near(m.dw, 0) || !near(m.dh, 0);
    // The one name in each of eight cards is one group as well: their cards already are.
    const key = [keys.get(m.parent ?? "") ?? m.parent, m.tag, m.gone, Math.round(m.dw), Math.round(m.dh), ...(resized ? [] : [Math.round(m.rx), Math.round(m.ry)])].join("|");
    keys.set(m.selector, key);
    by.set(key, [...(by.get(key) ?? []), m]);
  }
  const tag = new Map(moved.map((m) => [m.selector, m.tag]));
  return [...by.values()].map((list) => {
    const m = list[0];
    const many = list.length > 1;
    const change = [size2(m.dw, "wider", "narrower"), size2(m.dh, "higher", "lower in height")].filter(Boolean).join(" and ");
    const screen = place(m.dx, m.dy);
    const own = place(m.rx, m.ry);
    const holders = new Set(list.map((x) => x.parent)).size;
    const inside = holders > 1 ? `${holders} ${tag.get(m.parent ?? "")} elements` : (m.parent ?? WINDOW);
    const where = many && (change || holders > 1) ? (change ? "" : `${own} inside each`) : own === screen ? screen : `${screen || "in the same place"} on screen, ${own || "in the same place"} inside ${m.parent ?? WINDOW}`;
    return { name: many ? `${list.length} ${m.tag} in ${inside}` : m.selector, members: list.map((x) => x.selector), text: m.gone === "gone" ? "can no longer be seen" : m.gone === "came" ? "can be seen now" : `${many && change ? "each " : ""}${[change, where].filter(Boolean).join(", ")}` };
  });
}

const rowsOf = (kids: readonly DomElement[]): DomElement[][] => {
  const rows: DomElement[][] = [];
  for (const k of [...kids].sort((a, b) => boxIn(a).y - boxIn(b).y)) {
    const row = rows[rows.length - 1];
    if (row && boxIn(k).y < boxIn(row[0]).y + boxIn(row[0]).height / 2) row.push(k);
    else rows.push([k]);
  }
  return rows.map((r) => r.sort((a, b) => boxIn(a).x - boxIn(b).x));
};

/** What a row or grid did with room it lost or won. Said only when the measured numbers add up. */
export function sharing(before: readonly DomElement[], after: readonly DomElement[]): string[] {
  const out: string[] = [];
  const now = new Map(after.map((e) => [e.selector, e]));
  for (const p of before) {
    const to = now.get(p.selector);
    if (!to || !(isRow(p) || isGrid(p))) continue;
    const kids = before.filter((e) => e.parent === p.index && !free(e));
    const then = kids.flatMap((k) => now.get(k.selector) ?? []);
    if (kids.length < 2 || then.length !== kids.length) continue;
    const [a, b] = [rowsOf(kids), rowsOf(then)];
    if (a.length !== b.length) { out.push(`The ${kids.length} items of ${p.selector} went from ${a.length} ${a.length > 1 ? "rows" : "row"} to ${b.length}.`); continue; }
    if (a[0].length < 2 || a[0].length !== b[0].length) continue;
    const width = (e: DomElement) => boxIn(e).width;
    const gaps = (r: DomElement[]) => r.slice(1).map((e, i) => boxIn(e).x - boxIn(r[i]).x - width(r[i]));
    const each = a[0].map((e, i) => width(b[0][i]) - width(e));
    const [g, h] = [gaps(a[0]), gaps(b[0])];
    const total = roomIn(to) - roomIn(p);
    if (!a[0].every((e) => near(width(e), width(a[0][0]))) || !each.every((d) => near(d, each[0])) || !g.every((v) => near(v, g[0])) || !h.every((v) => near(v, h[0]))) continue;
    const n = a[0].length;
    if (near(each[0], 0) || !near(total, n * each[0] + (n - 1) * (h[0] - g[0]), 1.5)) continue;
    const did = (v: number) => `${v < 0 ? "lost" : "won"} ${px(Math.abs(v))}`;
    if (near(g[0], h[0])) out.push(`${p.selector} ${did(total)}. Its ${n} equal columns each ${did(each[0])}, while the gaps stayed at ${px(g[0])}.`);
    else if (near(total, 0)) out.push(`The gaps in ${p.selector} went from ${px(g[0])} to ${px(h[0])}, so its ${n} equal columns each ${did(each[0])}.`);
  }
  return out;
}

export interface Own { selector: string; text: string }
/** One of several alike that is off by itself: its parent and its neighbours do not explain that. */
export function ownFaults(elements: readonly DomElement[], parents: ReadonlySet<number>): Own[] {
  const out: Own[] = [];
  for (const p of parents) {
    const kids = elements.filter((e) => e.parent === p && !free(e));
    for (const row of rowsOf(kids)) {
      const like = row.filter((e) => row.filter((o) => o.tag === e.tag && near(boxIn(o).height, boxIn(e).height, 1)).length > row.length / 2);
      if (like.length < 3) continue;
      const odd = <T>(value: (e: DomElement) => T, same: (a: T, b: T) => boolean): [DomElement, T] | undefined => {
        const off = like.filter((e) => like.filter((o) => same(value(o), value(e))).length === 1);
        const rest = like.find((e) => !off.includes(e));
        return off.length === 1 && rest ? [off[0], value(rest)] : undefined;
      };
      const y = odd((e) => boxIn(e).y, (a, b) => near(a, b, 1));
      if (y) out.push({ selector: y[0].selector, text: `sits ${place(0, boxIn(y[0]).y - y[1])} from the ${like.length - 1} next to it` });
      const c = odd((e) => e.style.backgroundColor, (a, b) => a === b);
      if (c) out.push({ selector: c[0].selector, text: `has the background ${c[0].style.backgroundColor}, and the ${like.length - 1} next to it have ${c[1]}` });
    }
  }
  return out;
}

export const sameBoxes = (a: DomElement, b?: DomElement): boolean => !!b && edgeError(boxIn(a), boxIn(b)) <= 0.6;

export interface Entry { title: string; text: string }
export interface MapPicture { path: Entry[]; subject: Entry; could: Entry[]; tried?: Entry; moved: Entry[]; stayed: string[] }

const COLOR: Record<Relation, string> = { contains: "#64748b", "could affect": "#b45309", "moved in this trial": "#1d4ed8" };
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The map as a picture: what holds the element in the middle, what could affect it on the left, what moved on the right. */
export async function drawMap(m: MapPicture): Promise<Buffer> {
  const W = 1200, BOX = 340, H = 46, GAP = 10, TOP = 64;
  const parts: string[] = [];
  const text = (x: number, y: number, s: string, o = "") => parts.push(`<text x="${x}" y="${y}" font-family="sans-serif" ${o || 'font-size="12" fill="#334155"'}>${escapeHtml(s)}</text>`);
  const bold = 'font-size="13" font-weight="bold" fill="#0f172a"';
  const box = (x: number, y: number, w: number, h: number, e: Entry, color: string, o: { fill?: string; line?: number; dash?: boolean } = {}) => {
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${o.fill ?? "#ffffff"}" stroke="${color}" stroke-width="${o.line ?? 2}"${o.dash ? ' stroke-dasharray="6 4"' : ""}/>`);
    text(x + 10, y + 18, cut(e.title, Math.floor((w - 16) / 8)), bold);
    text(x + 10, y + 35, cut(e.text, Math.floor((w - 16) / 7.3)));
  };
  // The parents lie around the element, as they do on the page.
  const step = Math.min(12, 60 / Math.max(1, m.path.length));
  const inner = TOP + m.path.length * H;
  const stack = (n: number) => TOP + n * (H + GAP);
  const mid = { x: 420, w: 360 };
  const deep = inner + H + 14;
  const right = m.moved.length + (m.tried ? 1 : 0);
  const height = Math.max(deep + m.path.length * step + 20, stack(m.could.length), stack(right)) + (m.stayed.length ? 44 : 16);
  text(20, 26, "Could affect it", `font-size="15" font-weight="bold" fill="${COLOR["could affect"]}"`);
  text(20, 46, m.could.length ? "worked out from the layout, not tried" : "nothing that the layout tells");
  text(mid.x, 26, "Contains it", `font-size="15" font-weight="bold" fill="${COLOR.contains}"`);
  text(mid.x, 46, "from the window inwards");
  text(W - BOX - 20, 26, "Moved in this trial", `font-size="15" font-weight="bold" fill="${COLOR["moved in this trial"]}"`);
  text(W - BOX - 20, 46, m.tried ? (m.moved.length ? "seen when one value was changed" : "nothing moved") : "nothing was tried");
  m.path.forEach((e, i) => box(mid.x + i * step, TOP + i * H, mid.w - 2 * i * step, deep - TOP - i * H + (m.path.length - i) * step, e, COLOR.contains));
  const own = { x: mid.x + m.path.length * step, y: inner, w: mid.w - 2 * m.path.length * step };
  box(own.x, own.y, own.w, H, m.subject, "#0f172a", { line: 3 });
  m.could.forEach((e, i) => {
    const y = stack(i);
    box(20, y, BOX, H, e, COLOR["could affect"], { dash: true });
    parts.push(`<path d="M${20 + BOX} ${y + H / 2} C${20 + BOX + 34} ${y + H / 2} ${own.x - 44} ${own.y + H / 2} ${own.x - 3} ${own.y + H / 2}" fill="none" stroke="${COLOR["could affect"]}" stroke-width="1.5" stroke-dasharray="6 4" marker-end="url(#a)"/>`);
  });
  const x = W - BOX - 20;
  if (m.tried) box(x, TOP, BOX, H, m.tried, COLOR["moved in this trial"], { fill: "#dbeafe", line: 3 });
  m.moved.forEach((e, i) => {
    const y = stack(i + 1);
    box(x + 24, y, BOX - 24, H, e, COLOR["moved in this trial"]);
    parts.push(`<path d="M${x + 10} ${i ? stack(i) + H / 2 : TOP + H} V${y + H / 2} H${x + 21}" fill="none" stroke="${COLOR["moved in this trial"]}" stroke-width="1.5" marker-end="url(#b)"/>`);
  });
  if (m.stayed.length) text(20, height - 16, cut(`Stayed where it is: ${m.stayed.join(", ")}`, 170), bold);
  const head = (id: string, c: string) => `<marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z" fill="${c}"/></marker>`;
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}"><defs>${head("a", COLOR["could affect"])}${head("b", COLOR["moved in this trial"])}</defs><rect width="100%" height="100%" fill="#f8fafc"/>${parts.join("")}</svg>`)).png().toBuffer();
}
