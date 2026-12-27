// A small local page for one result: the answer first, the pictures next, the numbers behind a fold.
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { plainText } from "../capture.js";
import { escapeHtml } from "../report.js";
import { cssText, type DebugResult } from "./debug.js";
import { readEvidence } from "./evidence.js";
import type { Film } from "../scene/common.js";
import { say as clock } from "../video/timeline.js";
import type { Verdict } from "./verdict.js";

export interface Table {
  title: string;
  head: string[];
  /** Plain text, escaped when the page is made. */
  rows: string[][];
}

export interface PageContent {
  title: string;
  verdict: Verdict;
  headline: string;
  /** Extra sentences under the headline. */
  lead?: string[];
  /** What a picture shows, also in words. */
  list?: { title: string; items: string[] };
  /** An answer that judges nothing has no tag. */
  untagged?: boolean;
  /** Nothing was compared: a pass means that it was done, and not that something fits. */
  done?: boolean;
  rows: { verdict: Verdict; text: string }[];
  evidence: string[];
  /** Pictures to flick through. The ones in here are not shown a second time. */
  films?: Film[];
  /** What was found, as lists of facts. */
  tables?: Table[];
  notes: string[];
  /** What was not looked at, and why. Only the simple commands say it, and they call a mistake "found". */
  skipped?: string[];
  /** What can be done next, with the command for a terminal. */
  next?: { label: string; command?: string }[];
  details: unknown;
}

/** Said in words, never only by colour. */
const SAY: Record<Verdict, string> = { pass: "Fits", fail: "Differs", unknown: "Not known", skipped: "Not checked" };

/**
 * One film: a row of radio buttons and the picture of the chosen one. The arrow keys step through it, no
 * script is needed, and on paper (or without styles) every picture is shown.
 */
async function filmHtml(outDir: string, f: Film, n: number): Promise<{ css: string; html: string }> {
  const frames = (await Promise.all(f.frames.map(async (x) => ({ ...x, png: await readEvidence(outDir, x.evidence).catch(() => undefined) })))).filter((x) => x.png);
  if (!frames.length) return { css: "", html: "" };
  const img = (x: (typeof frames)[number], i: number) => `<img class="r${i}" alt="${escapeHtml(`${f.title}: ${x.label}`)}" src="data:image/png;base64,${x.png!.toString("base64")}">`;
  const box = (inside: string) => `<fieldset class="film"><legend>${escapeHtml(f.title)}</legend>
${inside}</fieldset>`;
  // One picture has nothing to switch to. A lone radio button would look unfinished and take the first Tab stop.
  if (frames.length === 1) return { css: "", html: box(`<p>${escapeHtml(frames[0].label)}</p>\n${img(frames[0], 0)}`) };
  const start = Math.min(frames.length - 1, Math.max(0, f.start ?? 0));
  const css = frames.map((_, i) => `#f${n}-${i}:checked~.reel .r${i}`).join(",") + "{display:block}";
  const html = box(`${frames.map((x, i) => `<input type="radio" name="f${n}" id="f${n}-${i}"${i === start ? " checked" : ""}><label for="f${n}-${i}">${escapeHtml(x.label)}</label>`).join("\n")}
<div class="reel">${frames.map(img).join("")}</div>`);
  return { css, html };
}

/** What a picture shows, from the start of its id. The id itself says nothing to a reader. First match wins. */
const CAPTIONS: [RegExp, string][] = [
  [/^stress-fine-and-broken$/, "The part where it breaks, next to where it fits when that was seen"],
  [/^stress-\d/, "Where the page breaks"],
  [/^why-map$/, "What could affect the part, what contains it and what moved"],
  [/^why-page$/, "The page now, and in the trial when something moved"],
  [/^part-\d/, "The part where a check failed, marked"],
  [/^style-/, "What differs from the project style, marked"],
  [/^lock-.*-proposal$/, "What the proposed lock would keep, marked"],
  [/^lock-/, "A locked part now (red) and in its approved place (green)"],
  [/^history-.*-then-now$/, "The part when it last passed and when it first failed"],
  [/^history-/, "The part as it was seen"],
  [/^library-.*-compare$/, "The approved part and the part now"],
  [/^library-/, "The approved part"],
  [/^rewind-.*-then-now$/, "A saved look and the part today"],
  [/^rewind-.*-verify-/, "The preview next to the page now"],
  [/^rewind-.*-preview-/, "The part today and with the chosen values"],
  [/^rewind-/, "The part now"],
  [/^debug-counterexample$/, "The page now, and a rejected change at another width"],
  [/^debug-/, "The page now and the design"],
  [/^regions$/, "The regions found in the image, marked"],
  [/^instructions$/, "What is there now (red) and what was asked for (green)"],
  [/^game-difference$/, "The game screen now (red), with the reference places (green)"],
  [/^motion-curve$/, "The movement over time, reference and now"],
  [/^motion-frames$/, "Frames of the movement, reference and now"],
  [/^scenario-first-failure$/, "The first step that failed"],
  [/^when-it-is-done$/, "The page when the timed action is done"],
  [/^time-of-each-run$/, "How long each run took"],
  [/^scene-material-swatch$/, "The material, reference and now side by side"],
  [/^scene-material-colours$/, "The colours of the material, reference and now"],
  [/^scene-material-repeat$/, "How well the pattern repeats, reference and now"],
  [/^scene-material-highlight$/, "The highlight on the material, reference and now"],
  [/^scene-light-pair$/, "The lighting, reference and now side by side"],
  [/^scene-light-patches$/, "The lit patches, reference and now"],
  [/^scene-light-(shadow|edge)$/, "The shadow, reference and now"],
  [/^scene-timeline-strip$/, "Frames of both sequences, side by side"],
  [/^scene-animation-/, "The movement of the joints, reference and now"],
  [/^scene-camera-/, "The camera, reference and now"],
  [/^scene-model-/, "The shape of the model, reference and now"],
  [/^scene-vfx-/, "The effect, reference and now"],
  [/^video-look/, "Key frames, numbered, with their times"],
  [/^video-learn/, "Key frames, numbered, with their times"],
  [/^video-frames?/, "Frames, with the times they really have"],
  [/^video-track-way$/, "Where it went. Dots are evenly spaced in time"],
  [/^video-track-frames/, "What was followed, marked"],
  [/^video-camera/, "The view at the start, in the middle and at the end"],
  [/^video-effects/, "Each effect at its start, strongest and end"],
  [/^video-views/, "Views that differ, marked"],
  [/^video-ask/, "Frames at the places found"],
  [/^video-paths$/, "Where each thing went: blue in the reference, orange now. Dots are evenly spaced in time"],
  [/^video-compare/, "Both videos, reference and now"],
];
const caption = (id: string): string => CAPTIONS.find(([re]) => re.test(id))?.[1] ?? id.replace(/-/g, " ");

// ---- Tables of what a video step found. A field that is not named here is still shown, so none is lost.

type Row = Record<string, unknown>;
type Column = [key: string, head: string, show?: (v: unknown) => string];

const words = (key: string): string => { const w = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ").toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
/** Any value in words. One that carries its basis says so, and "no value" is said as not known. */
function plain(v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return String(Math.abs(v) >= 10 ? Math.round(v * 10) / 10 : Math.round(v * 1000) / 1000);
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(", ");
  if (!isRow(v)) return plainText(String(v));
  if (typeof v.basis === "string" && ("value" in v || Object.keys(v).every((k) => k === "basis" || k === "note"))) return `${v.value === undefined ? "not known" : plain(v.value)}${v.basis === "measured" || v.value === undefined ? "" : ` (${plain(v.basis)})`}${v.note ? `. ${plain(v.note)}` : ""}`;
  return Object.entries(v).filter(([, x]) => plain(x)).map(([k, x]) => { const [, name, u] = /^(.+?)(Ms|Px)$/.exec(k) ?? ["", k, ""]; return `${words(name).toLowerCase()} ${plain(x)}${u && typeof x === "number" ? ` ${u.toLowerCase()}` : ""}`; }).join("; ");
}
const time = (v: unknown): string => (typeof v === "number" ? clock(v) : plain(v));
const unit = (u: string) => (v: unknown): string => (typeof v === "number" ? `${plain(v)}${u}` : plain(v));
const share = (v: unknown): string => (typeof v === "number" ? `${Math.round(100 * v)}%` : plain(v));
const kindOf = (v: unknown): string => ({ motion: "movement", static: "still" })[String(v)] ?? plain(v).replace(/-/g, " ");
const curveOf = (v: unknown): string => (v === "unknown" ? "not known" : plain(v));

const MOVE: Column[] = [["of", "Thing"], ["in", "In"], ["from", "Starts at", time], ["px", "Distance", unit(" px")], ["deg", "Direction, 0 is up", unit("°")], ["ms", "Seen moving for", unit(" ms")], ["wayPx", "Length of the way", unit(" px")], ["round", "Goes round"], ["easing", "Curve", curveOf], ["curveMs", "Whole curve takes", unit(" ms")], ["part", "Only a part was seen"], ["faint", "Too faint to see"], ["orAlso", "Fits as well"], ["onlyClosest", "Only the closest"], ["why", "Why"], ["try", "To write, a suggestion"]];
const SIZE: Column[] = [["of", "Thing"], ["from", "Starts at", time], ["size", "Size in px"], ["stays", "Side that stays"], ...MOVE.slice(MOVE.findIndex(([k]) => k === "ms"))];
const SPAN: Column[] = [["startMs", "From", time], ["endMs", "To", time]];
const ITEM: Column[] = [["at", "At", time], ["text", "Said or seen"], ["said", "Said or seen"], ["value", "Value"], ["kind", "Kind"], ["basis", "How it is known"], ["frame", "Frame"], ["video", "Video"], ["id", "Id"]];
/** Which fields of a list come first, and what a reader sees in place of their names. */
const LISTS: Record<string, { title: string; columns: Column[] }> = {
  scenes: { title: "Scenes", columns: [["id", "Scene"], ["from", "From", time], ["to", "To", time], ["begins", "Begins with"], ["frames", "Key frames"]] },
  events: { title: "What happens", columns: [["type", "What", kindOf], ["from", "From", time], ["to", "To", time], ["box", "Where: left, top, width, height"], ["light", "Light"], ["fade", "Fade"], ["estimated", "Estimated"]] },
  things: { title: "What was followed", columns: [["id", "Thing"], ["seen", "Clearly seen in", share], ["at", "Found at", time], ["box", "Where: left, top, width, height"]] },
  moves: { title: "Movements", columns: MOVE },
  sizes: { title: "Changes of size", columns: SIZE },
  shifts: { title: "Shifts of the view", columns: MOVE },
  zooms: { title: "Zooms", columns: MOVE },
  turns: { title: "Turns", columns: [["of", "Thing"], ...SPAN, ["from", "Starts at", time], ["degrees", "Turned by", unit("°")], ["clockwise", "Clockwise"], ["about", "About the point"], ...MOVE.slice(MOVE.findIndex(([k]) => k === "ms"))] },
  shakes: { title: "Shakes", columns: [...SPAN, ["amplitudePx", "Strength", unit(" px")], ["perSecond", "Times a second"], ["halfAfterMs", "Half as strong after", unit(" ms")]] },
  effects: { title: "Effects", columns: [["from", "Starts at", time], ["peak", "Strongest at", time], ["to", "Ends at", time], ["shape", "Shape"], ["radius", "Radius in px"], ["brightness", "Brightness"], ["colour", "Colour"], ["hold", "Stays at its strongest"]] },
  views: { title: "Views", columns: [["id", "View"], ["at", "At", time], ["box", "Where: left, top, width, height"], ["widthToHeight", "Width to height"], ["cut", "Cut off by the picture"]] },
  chapters: { title: "Parts of the talk", columns: [["at", "From", time], ["about", "Commonest words"], ["id", "Id"]] },
  found: { title: "Places found", columns: ITEM },
  items: { title: "Picked out", columns: ITEM },
  conflicts: { title: "Where the sources differ", columns: [["name", "About"], ["values", "Values"], ["maybe", "Perhaps two different things"]] },
  videos: { title: "Remembered videos", columns: [["title", "Title"], ["id", "Id"], ["things", "Things picked out"], ["topics", "Topics"]] },
};
const KIND_TITLES: Record<string, string> = { objective: "Goals", prerequisite: "Needed first", software: "Software", step: "Steps", parameter: "Values", mistake: "Mistakes to avoid", troubleshooting: "When it goes wrong", verification: "How to check it" };
const FACTS: Record<string, string> = { id: "Remembered as", draft: "Draft", offsetMs: "The current one starts later by, in ms", trend: "Against the last try", run: "Try", better: "Better", worse: "Worse", lost: "No longer measured", stop: "Stop, because", cuts: "Cuts at", slight: "Perhaps also, but too little to be sure", foreground: "In front: left, top, width, height" };
/** Too many rows are no help on a page: the result file has them all. */
const MOST_ROWS = 200;

function table(title: string, columns: readonly Column[], list: readonly Row[]): Table {
  const known = new Set(columns.map(([k]) => k));
  const all: ((r: Row) => string)[] = columns.map(([k, , show]) => (r) => (r[k] === undefined ? "" : (show ?? plain)(r[k])));
  const head = [...columns.map(([, h]) => h), "Also"];
  all.push((r) => plain(Object.fromEntries(Object.entries(r).filter(([k]) => !known.has(k)))));
  const shown = list.slice(0, MOST_ROWS);
  const used = all.map((f) => shown.map(f)).map((cells, i) => ({ head: head[i], cells })).filter((c) => c.cells.some(Boolean));
  return { title: `${title}${list.length > shown.length ? `, the first ${shown.length} of ${list.length}` : ""}`, head: used.map((c) => c.head), rows: shown.map((_, i) => used.map((c) => c.cells[i])) };
}

/** Both sides of a comparison, movement by movement. */
function sides(data: Row): Row[] {
  const out: { key: string; row: Row }[] = [];
  for (const [side, name] of [["reference", "Reference"], ["current", "Now"]] as const) {
    const things = isRow(data[side]) && Array.isArray(data[side].things) ? data[side].things.filter(isRow) : [];
    things.forEach((t, a) => (Array.isArray(t.moves) ? t.moves.filter(isRow) : []).forEach((m, b) => {
      const e = isRow(m.easing) ? m.easing : {};
      const best = isRow(e.best) && e.verdict !== "unknown" && !m.cut ? e.best : undefined;
      out.push({ key: `${String(a).padStart(3, "0")}-${String(b).padStart(3, "0")}`, row: { of: t.id, in: name, from: m.startMs, px: typeof m.distancePx === "number" ? Math.round(m.distancePx) : undefined, deg: typeof m.directionDeg === "number" ? Math.round(m.directionDeg) : undefined, ms: typeof m.durationMs === "number" ? Math.round(m.durationMs) : undefined, easing: best ? best.id : "unknown", ...(typeof best?.durationMs === "number" ? { curveMs: Math.round(best.durationMs) } : {}), ...(m.cut ? { part: "its beginning or its end was not in sight" } : best ? {} : { why: e.why }) } });
    }));
  }
  return out.sort((x, y) => x.key.localeCompare(y.key)).map((x) => x.row);
}

/** The main facts of a video step. `details` is what the reply is made from, before it is shortened. */
export function videoTables(details: Row, data: Row): Table[] {
  const out: Table[] = [];
  const facts: Row[] = [];
  const fact = (k: string, v: unknown) => { const value = plain(v); if (value) facts.push({ what: FACTS[k] ?? words(k), value }); };
  // The reply holds a choice of what was learned, and only a count of what the sources differ on.
  const all: Row = { ...details, ...(Array.isArray(data.items) ? { items: data.items } : {}), ...(Array.isArray(data.conflicts) ? { conflicts: data.conflicts } : {}) };
  for (const [k, v] of Object.entries(all)) {
    // The causes stand above, and what was left out of a reply is on the page.
    if (["causes", "moreCauses", "missing", "more", "reused"].includes(k)) continue;
    if (k === "video" && isRow(v)) { fact("video", v.name); fact("size in px", v.size); fact("length", time(v.ms)); continue; }
    if (k === "loop" && isRow(v)) { for (const [x, y] of Object.entries(v)) fact(x, y); continue; }
    if (k === "times" && Array.isArray(v)) { out.push(table("Frames", [["n", "Frame"], ["t", "Time it really has", time]], v.map((t, i) => ({ n: i + 1, t })))); continue; }
    if (k === "cuts" && Array.isArray(v)) { fact(k, v.map(time)); continue; }
    if (!Array.isArray(v) || !v.some(isRow)) { fact(k, v); continue; }
    const { title, columns } = LISTS[k] ?? { title: words(k), columns: [] };
    const rows = v.filter(isRow);
    if (k !== "items") { out.push(table(title, columns, k === "conflicts" ? rows.map((c) => ({ ...c, values: Array.isArray(c.values) ? c.values.map((x: unknown) => (isRow(x) ? `${plain(x.value)} (${plain(x.video)}${x.start !== undefined ? ` ${time(x.start)}` : ""})` : x)) : c.values })) : rows)); continue; }
    // One list for each kind: the steps, the values, what to avoid.
    const items = rows.map(({ by: _by, from: _from, scene: _scene, end: _end, start, name, value, kind, ...r }) => ({ kind: String(kind), ...r, at: r.at ?? start, value: value === undefined ? undefined : name === undefined ? value : `${plain(name)}: ${plain(value)}` }));
    for (const kind of new Set([...Object.keys(KIND_TITLES), ...items.map((i) => i.kind)])) {
      const some = items.filter((i) => i.kind === kind);
      if (some.length) out.push(table(KIND_TITLES[kind] ?? words(kind), columns, some.map(({ kind: _kind, ...i }) => i)));
    }
  }
  const both = sides(data);
  if (both.length) out.unshift(table("Movements, reference and now", MOVE, both));
  if (facts.length) out.push(table("In short", [["what", "What"], ["value", "Value"]], facts));
  return out;
}

/** On a narrow screen each row becomes a small block, and each value names its column. Two columns fit as they are. */
const tableHtml = (t: Table): string => `<h2>${escapeHtml(t.title)}</h2><div class="facts${t.head.length > 2 ? " wide" : ""}"><table role="table"><thead role="rowgroup"><tr role="row">${t.head.map((h) => `<th role="columnheader" scope="col">${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody role="rowgroup">
${t.rows.map((r) => `<tr role="row">${r.map((c, i) => `<td role="cell" data-head="${escapeHtml(t.head[i])}">${escapeHtml(c)}</td>`).join("")}</tr>`).join("\n")}
</tbody></table></div>`;

/** The one page outside the report folder that may be linked: it comes with the plugin. */
const PLAYGROUND = new URL("../../examples/playground/index.html", import.meta.url);
const REPORTS = ["check/report.html", "demo/report.html"];
/**
 * Only the reports written beside this page and the playground become links; every other word stays text,
 * as it can come from an inspected page. A report is named from the user's folder, so any tail of its
 * full path that starts a word counts.
 */
function linked(text: string, outDir: string): string {
  let html = escapeHtml(text);
  const link = (name: string, href: string): boolean => {
    const at = html.indexOf(name);
    if (at < 0 || (at > 0 && !/\s/.test(html[at - 1]!))) return false;
    html = `${html.slice(0, at)}<a href="${escapeHtml(href)}">${name}</a>${html.slice(at + name.length)}`;
    return true;
  };
  for (const report of REPORTS) {
    const parts = join(resolve(outDir), report).replace(/\\/g, "/").split("/");
    parts.slice(0, -1).some((_, i) => link(escapeHtml(parts.slice(i).join("/")), report));
  }
  link(escapeHtml(fileURLToPath(PLAYGROUND).replace(/\\/g, "/")), PLAYGROUND.href);
  return html;
}

/** No scripts, no network: all the page may do is show itself. */
const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";

export async function resultPage(outDir: string, c: PageContent): Promise<string> {
  const films = await Promise.all((c.films ?? []).map((f, i) => filmHtml(outDir, f, i)));
  const inFilm = new Set((c.films ?? []).flatMap((f) => f.frames.map((x) => x.evidence)));
  const pictures = await Promise.all(c.evidence.filter((id) => !inFilm.has(id)).map(async (id) => ({ id, png: await readEvidence(outDir, id).catch(() => undefined) })));
  const list = c.rows.filter((r) => r.verdict !== "pass");
  const passed = c.rows.filter((r) => r.verdict === "pass");
  const say = { ...SAY, ...(c.skipped ? { fail: "Found" } : {}), ...(c.done ? { pass: "Done" } : {}) };
  const row = (r: { verdict: Verdict; text: string }) => `<li class="${r.verdict}"><b>${say[r.verdict]}</b> ${linked(r.text, outDir)}</li>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${escapeHtml(c.title)}</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#17202e;--soft:#eef1f5;--line:#cbd3de;--bad:#b42318;--ok:#1a7f4b;--maybe:#8a5a00;--link:#0a58ca}
@media (prefers-color-scheme:dark){:root{--bg:#12161d;--fg:#e6ebf2;--soft:#1d232d;--line:#374151;--bad:#ff8a7a;--ok:#5fd39a;--maybe:#f0c060;--link:#8ab4ff}}
a{color:var(--link)}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{max-width:70rem;margin:0 auto;padding:1.5rem 1rem 4rem}
h1{font-size:1rem;font-weight:600;margin:0 0 .5rem}
h2{font-size:1.125rem;margin:1.75rem 0 .5rem}
.answer{font-size:1.5rem;line-height:1.3;margin:0 0 .75rem;text-wrap:balance}
.tag{display:inline-block;padding:.1rem .6rem;border:2px solid;border-radius:1rem;font-weight:600;margin-bottom:.75rem}
.pass b,.tag.pass{color:var(--ok)}.fail b,.tag.fail{color:var(--bad)}.unknown b,.skipped b,.tag.unknown,.tag.skipped{color:var(--maybe)}
ul{padding-left:1.2rem}li{margin:.35rem 0;overflow-wrap:anywhere}
figure{width:fit-content;min-width:min(20rem,100%);max-width:100%;box-sizing:border-box;margin:1.5rem 0;padding:.75rem;background:var(--soft);border-radius:.5rem}img{max-width:100%;height:auto;display:block}
figcaption{contain:inline-size;margin-top:.5rem;font-size:.875rem}
summary{cursor:pointer;padding:.4rem 0;font-weight:600}pre{overflow:auto;background:var(--soft);padding:1rem;border-radius:.5rem;font-size:.8125rem}
.film{margin:1.5rem 0;padding:.75rem;background:var(--soft);border:1px solid var(--line);border-radius:.5rem;min-width:0}.film legend{font-weight:600;padding:0 .4rem}
.film label{margin:0 .9rem 0 .2rem}.film input{accent-color:var(--ok)}.reel{margin-top:.6rem}
.facts{overflow-x:auto}table{border-collapse:collapse;font-size:.9375rem}th,td{text-align:left;vertical-align:top;padding:.35rem 1rem .35rem 0;border-bottom:1px solid var(--line)}td{max-width:28rem;overflow-wrap:break-word}
@media (max-width:45rem){.facts td{overflow-wrap:anywhere}.wide table,.wide tbody,.wide tr{display:block}.wide thead{position:absolute;clip-path:inset(50%);height:1px;width:1px;overflow:hidden}.wide tr{padding:.5rem 0;border-bottom:1px solid var(--line)}.wide td{display:grid;grid-template-columns:8.5rem minmax(0,1fr);gap:.5rem;max-width:none;border:0;padding:.1rem 0}.wide td:empty{display:none}.wide td::before{content:attr(data-head);font-weight:600}}
@media screen{.reel img{display:none}${films.map((f) => f.css).join("")}}
</style>
</head>
<body><main>
<h1>${escapeHtml(c.title)}</h1>
${c.untagged ? "" : `<p class="tag ${c.verdict}">${say[c.verdict]}</p>
`}<p class="answer">${escapeHtml(c.headline)}</p>
${(c.lead ?? []).map((l) => `<p>${linked(l, outDir)}</p>`).join("\n")}
${films.map((f) => f.html).join("\n")}
${(c.tables ?? []).filter((t) => t.rows.length).map(tableHtml).join("\n")}
${pictures.map((p) => (p.png ? `<figure><img alt="${escapeHtml(caption(p.id))}" src="data:image/png;base64,${p.png.toString("base64")}"><figcaption>${escapeHtml(caption(p.id))}</figcaption></figure>` : "")).join("\n")}
${c.list?.items.length ? `<h2>${escapeHtml(c.list.title)}</h2><ul>${c.list.items.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>` : ""}
${list.length ? `<h2>What was found</h2><ul>${list.map(row).join("")}</ul>` : ""}
${passed.length ? `<details><summary>${passed.length} ${c.done ? "without a problem" : "that fit"}</summary><ul>${passed.map(row).join("")}</ul></details>` : ""}
${c.next?.length ? `<h2>Next</h2><ul>${c.next.map((n) => `<li>${escapeHtml(n.label)}${n.command ? `<br><code>${escapeHtml(n.command)}</code>` : ""}</li>`).join("")}</ul>` : ""}
${c.skipped?.length ? `<h2>Not looked at</h2><ul>${c.skipped.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>` : ""}
${c.notes.length ? `<h2>Limits of this check</h2><ul>${c.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>` : ""}
<details><summary>All values</summary><pre>${escapeHtml(JSON.stringify(c.details, null, 2))}</pre></details>
</main></body></html>
`;
}

/** The debugger's result as such a page. The trial is always called a trial: the page itself is unchanged. */
export function debugContent(r: DebugResult): PageContent {
  const p = r.primary;
  const lead: string[] = [];
  if (p?.trial) lead.push(`Trying ${cssText(p.trial.css)} on ${p.trial.selectors[0]}${p.trial.selectors.length > 1 ? ` and ${p.trial.selectors.length - 1} like it` : ""} in a test browser brought the page to the design. The page itself has not been changed.`);
  if (p?.alternatives.length) lead.push(`This fits equally well: ${p.alternatives.join(" or ")}.`);
  if (p?.uncertainty) lead.push(p.uncertainty);
  if (r.explained.length) lead.push(`${r.explained.length} other problem${r.explained.length > 1 ? "s go" : " goes"} away with it.`);
  lead.push(r.next);
  return {
    title: "Visual debugger",
    verdict: r.currentVerdict,
    headline: p?.summary ?? r.next,
    lead: p ? lead : [],
    rows: [
      ...r.remaining.map((x) => ({ verdict: "fail" as const, text: `A separate mistake: ${x.summary}` })),
      ...r.trials.map((t) => ({ verdict: t.verdict === "supported" ? ("pass" as const) : t.verdict === "not-run" ? ("skipped" as const) : ("fail" as const), text: `Trial ${cssText(t.change.css)} on ${t.change.selectors[0]}: ${t.verdict === "supported" ? `it holds (error ${t.errorBefore} to ${t.errorAfter})` : (t.reason ?? t.verdict)}` })),
    ],
    evidence: r.evidence,
    notes: r.notes,
    details: r,
  };
}
