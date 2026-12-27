// The timeline page: today's screen, the saved looks, what can be brought back, and what a preview showed.
//
// One local file with its pictures inside. It controls nothing: choosing values gives a command to run,
// and a real preview or a verification appears here after that command has run.
import { createHash } from "node:crypto";
import { escapeHtml } from "../report.js";
import type { Check } from "../checks/verdict.js";
import type { Rect } from "../types.js";
import { GROUPS, type FieldValues, type RewindStatus } from "./spec.js";

export interface TimelineShot {
  width: number;
  png: Buffer;
}
export interface TimelineData {
  component: string;
  target: string;
  state: string;
  scheme: string;
  viewport: { width: number; height: number };
  /** The component file, as typed in a command. */
  file: string;
  total: number;
  /** Saved looks that cannot be read. */
  missing: number;
  looks: { id: string; at: string; label: string; state: string; scheme: string; box: Rect; fields: FieldValues; other?: string; png: Buffer; thumb: Buffer }[];
  today?: { png: Buffer; box: Rect; fields: FieldValues };
  /** After an edit, "today" is the page the preview was made on. */
  todayIsBefore: boolean;
  preview?: { look: string; paint: readonly { field: string; value: string | number; from: string | number }[]; shots: TimelineShot[]; checks: readonly Check[]; status: RewindStatus; plan?: string };
  verified?: { status: RewindStatus; checks: readonly Check[]; shots: TimelineShot[] };
}

const uri = (png: Buffer): string => `data:image/png;base64,${png.toString("base64")}`;

/** Runs in the page. Plain script, no libraries. All text goes in through textContent. */
const SCRIPT = `
const data = JSON.parse(document.getElementById('data').textContent);
const $ = (id) => document.getElementById(id);
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids); return e; };
let view = data.verified ? 'verified' : data.preview ? 'preview' : 'current';
let at = data.preview ? Math.max(0, data.looks.findIndex((l) => l.id === data.preview.look)) : data.looks.length - 1;
let width = data.viewport.width;
let picked = new Set(data.preview ? data.preview.paint.map((p) => p.field) : []);
const value = (fields, f) => fields && fields[f] ? fields[f].value : undefined;
const unit = (v) => typeof v === 'number' ? v + ' px' : v;
const day = (iso) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const name = (l) => l.label || l.id;
const BADGE = {
  current: [data.todayIsBefore ? 'Before the edit' : 'Current', 'now'],
  history: ['Historical image', 'old'],
  preview: ['Rendered preview', 'trial'],
  verified: data.verified && data.verified.status === 'verified-after-edit' ? ['Verified after edit', 'ok'] : ['Not verified', 'bad'],
};
const place = (e, b) => { const v = data.viewport; e.style.left = 100 * b.x / v.width + '%'; e.style.top = 100 * b.y / v.height + '%'; e.style.width = 100 * b.width / v.width + '%'; e.style.height = 100 * b.height / v.height + '%'; };
function stage() {
  const l = data.looks[at];
  const [text, cls] = BADGE[view];
  $('badge').textContent = text; $('badge').className = 'badge ' + cls;
  const shots = view === 'preview' ? data.preview.shots : view === 'verified' ? data.verified.shots : [];
  const shot = shots.find((s) => s.width === width) || shots[0];
  const src = shot ? shot.src : data.today && data.today.src;
  $('screen').hidden = !src;
  if (src) $('screen').src = src;
  $('screen').alt = view === 'history' ? 'Today\\'s screen, with the saved picture of the part laid over it' : text + (shot ? ' at ' + shot.width + ' px' : '');
  const ring = $('ring'), old = $('old');
  ring.hidden = !data.today || shots.length > 0;
  if (data.today) place(ring, data.today.box);
  old.hidden = view !== 'history';
  if (view === 'history' && l) {
    old.src = l.src; old.alt = 'Saved look ' + name(l);
    if (data.today) { old.classList.add('laid'); place(old, data.today.box); } else { old.classList.remove('laid'); old.removeAttribute('style'); }
  }
  const same = l && data.today && Math.abs(l.box.width - data.today.box.width) < 2 && Math.abs(l.box.height - data.today.box.height) < 2;
  $('caption').textContent = view === 'history' && l
    ? 'A saved picture of ' + name(l) + (data.today ? ' laid over today\\'s screen. Only an image: nothing in it works.' : '. Only an image: nothing in it works.') + (same || !data.today ? '' : ' It was ' + Math.round(l.box.width) + ' x ' + Math.round(l.box.height) + ' px, today it is ' + Math.round(data.today.box.width) + ' x ' + Math.round(data.today.box.height) + ' px, so it does not fill the space.')
    : view === 'preview' ? 'Really rendered: today\\'s page with the chosen values, in a throwaway browser. The page itself has not been changed.'
    : view === 'verified' ? 'The edited page, opened fresh with nothing put on it.'
    : data.today ? (data.todayIsBefore ? 'The page as it was when the preview was made.' : 'The page as it is now.') : 'Today\\'s page could not be shown.';
  const sizes = $('sizes');
  sizes.replaceChildren(...(shots.length > 1 ? shots.map((s) => { const b = el('button', { type: 'button', textContent: s.width + ' px' }); b.setAttribute('aria-pressed', String(s.width === (shot && shot.width))); b.onclick = () => { width = s.width; stage(); }; return b; }) : []));
  for (const b of document.querySelectorAll('#views button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  document.querySelectorAll('#strip button').forEach((b, i) => { const on = i === at; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; b.classList.toggle('shown', on && view === 'history'); });
  $('slider').value = at;
  if (l) $('slider').setAttribute('aria-valuetext', name(l) + ', ' + day(l.at));
  $('which').textContent = l ? name(l) + ' \\u00b7 ' + day(l.at) : '';
}
function go(i, focus) {
  at = Math.max(0, Math.min(data.looks.length - 1, i)); view = 'history';
  stage(); fields(); command();
  const b = document.querySelectorAll('#strip button')[at];
  if (b) { if (focus) b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
function why(f) {
  const l = data.looks[at];
  if (!l) return 'no look is chosen';
  if (l.other) return 'recorded in another setting (' + l.other + ')';
  const a = l.fields[f], b = data.today && data.today.fields[f];
  if ('no' in a) return 'then: ' + a.no;
  if (!b) return 'today\\'s page is not shown';
  if ('no' in b) return 'today: ' + b.no;
  return a.value === b.value ? (brought(l, f) ? 'brought back' : 'same as today') : '';
}
// A property that the checked edit took from this look: chosen, and now the same as today.
const brought = (l, f) => !!(l && data.verified && data.verified.status === 'verified-after-edit' && data.preview.look === l.id && data.preview.paint.some((p) => p.field === f));
const eligible = (f) => !why(f);
const swatch = (v) => { const s = el('span', { className: 'swatch' }); if (typeof v === 'string') s.style.background = v; else { s.classList.add('corner'); s.style.borderTopLeftRadius = Math.min(14, (v || 0) / 1.5) + 'px'; } s.setAttribute('aria-hidden', 'true'); return s; };
const TITLES = { background: 'Background', text: 'Text colour', border: 'Border colour', corners: 'Corners' };
function fields() {
  const l = data.looks[at], rows = [];
  for (const [group, list] of Object.entries(data.groups)) {
    const all = (o) => list.every((f) => JSON.stringify(o[f]) === JSON.stringify(o[list[0]]));
    const together = l && all(l.fields) && (!data.today || all(data.today.fields));
    for (const [title, set] of together ? [[TITLES[group], list]] : list.map((f) => [f.replace('border-', '').replace(/-/g, ' '), [f]])) {
      const f = set[0], no = why(f);
      const box = el('input', { type: 'checkbox', checked: (!no || brought(l, f)) && set.every((x) => picked.has(x)), disabled: !!no });
      box.onchange = () => { for (const x of set) box.checked ? picked.add(x) : picked.delete(x); command(); };
      const now = value(data.today && data.today.fields, f), then = value(l && l.fields, f);
      const vals = el('span', { className: 'vals' });
      // A label, its swatch and its value wrap as one, so no value is left alone on a line.
      const pair = (...parts) => el('span', { className: 'pair' }, ...parts);
      if (then !== undefined) vals.append(pair(swatch(then), el('span', { textContent: unit(then) })));
      if (then !== undefined && now !== undefined) vals.append(pair(el('span', { className: 'dim', textContent: 'today' }), swatch(now), el('span', { textContent: unit(now) })));
      rows.push(el('label', { className: 'field' + (no ? ' off' : '') }, box, el('span', { className: 'title', textContent: title }), vals, el('span', { className: 'dim', textContent: no })));
    }
  }
  $('fields').replaceChildren(...rows);
}
function command() {
  const l = data.looks[at];
  const names = [];
  const left = new Set([...picked].filter(eligible));
  for (const [g, list] of Object.entries(data.groups)) if (list.every((f) => left.has(f))) { names.push(g); list.forEach((f) => left.delete(f)); }
  names.push(...left);
  const made = data.preview && l && data.preview.look === l.id && data.preview.paint.length === [...picked].filter((f) => eligible(f) || brought(l, f)).length && data.preview.paint.every((p) => picked.has(p.field));
  const done = made && data.verified && data.verified.status === 'verified-after-edit';
  $('command').textContent = done ? 'Nothing is left to do for this choice. Choose another look or other properties to try them.' : !l || !names.length ? 'Choose a look and at least one property. Everything else stays as it is today.'
    : made && data.verified ? 'design-inspector rewind preview ' + data.file + ' --from ' + l.id + ' --fields ' + names.join(',')
    : made && data.preview.plan ? 'design-inspector rewind verify ' + data.file + ' --plan ' + data.preview.plan
    : 'design-inspector rewind preview ' + data.file + ' --from ' + l.id + ' --fields ' + names.join(',');
  $('copy').disabled = done || !l || !names.length;
  $('step').textContent = done ? 'Done' : !l || !names.length ? 'Next' : made && !data.verified && data.preview.plan ? 'After the edit was made, check it with' : 'See it on the real page with';
}
function evidence() {
  const src = data.verified || data.preview;
  const list = src ? src.checks : [];
  $('evidence').hidden = !list.length;
  if (!list.length) return;
  const rank = { fail: 0, unknown: 1, skipped: 2, pass: 3 }, word = { fail: 'Broken', unknown: 'Not known', skipped: 'Not checked', pass: 'Holds' };
  const bad = list.filter((c) => c.verdict !== 'pass').length;
  $('sum').textContent = (data.verified ? 'Check after the edit: ' : 'What the preview showed: ') + (bad ? bad + ' of ' + list.length + ' need a look' : 'all ' + list.length + ' hold');
  $('evidence').open = bad > 0;
  $('checks').replaceChildren(...[...list].sort((a, b) => rank[a.verdict] - rank[b.verdict]).map((c) => el('li', { className: c.verdict }, el('b', { textContent: word[c.verdict] }), ' ' + c.detail)));
}
for (const [v, text, on] of [['current', data.todayIsBefore ? 'Before' : 'Today', !!data.today], ['history', 'Saved look', data.looks.length > 0], ['preview', 'Preview', !!data.preview], ['verified', 'After the edit', !!data.verified]]) {
  if (!on) continue;
  const b = el('button', { type: 'button', textContent: text }); b.dataset.view = v; b.onclick = () => { view = v; stage(); }; $('views').append(b);
}
$('strip').append(...data.looks.map((l, i) => { const b = el('button', { type: 'button' }, el('span', { className: 'thumb' }, el('img', { src: l.thumb, alt: '', loading: 'lazy' })), el('span', { className: 'name', textContent: name(l) }), el('span', { className: 'dim', textContent: day(l.at) + (l.other ? ' \\u00b7 ' + l.other : '') })); b.setAttribute('role', 'option'); b.onclick = () => go(i); return b; }));
$('strip').addEventListener('keydown', (e) => { const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: data.looks.length - 1 }[e.key]; if (to === undefined) return; e.preventDefault(); go(to, true); });
$('slider').max = data.looks.length - 1;
$('slider').disabled = data.looks.length < 2;
$('slider').addEventListener('input', (e) => go(Number(e.target.value)));
$('discard').hidden = !data.preview || !!data.verified;
$('discard').onclick = () => { data.preview = undefined; picked = new Set(); view = 'current'; document.querySelector('#views [data-view=preview]').remove(); $('discard').hidden = true; stage(); fields(); command(); evidence(); $('say').textContent = 'Preview put away. Nothing was changed by it.'; };
$('copy').onclick = async () => { let ok = true; try { await navigator.clipboard.writeText($('command').textContent); } catch (_) { ok = false; getSelection().selectAllChildren($('command')); } $('say').textContent = ok ? 'Copied.' : 'Selected: press Ctrl+C.'; };
stage(); fields(); command(); evidence();
`;

const HASH = createHash("sha256").update(SCRIPT).digest("base64");
const CSP = `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${HASH}'; base-uri 'none'; form-action 'none'`;

export function writeTimeline(d: TimelineData): string {
  const data = {
    file: d.file,
    viewport: d.viewport,
    groups: GROUPS,
    todayIsBefore: d.todayIsBefore,
    looks: d.looks.map(({ png, thumb, state: _s, scheme: _c, ...l }) => ({ ...l, src: uri(png), thumb: uri(thumb) })),
    today: d.today && { src: uri(d.today.png), box: d.today.box, fields: d.today.fields },
    preview: d.preview && { ...d.preview, shots: d.preview.shots.map((s) => ({ width: s.width, src: uri(s.png) })) },
    verified: d.verified && { ...d.verified, shots: d.verified.shots.map((s) => ({ width: s.width, src: uri(s.png) })) },
  };
  // In an inert block; "<" is escaped so no text in it can end the block.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const facts = [`State ${d.state}`, `${d.viewport.width} x ${d.viewport.height} px`, `${d.scheme} theme`, `${d.total} saved ${d.total === 1 ? "look" : "looks"}`, ...(d.missing ? [`${d.missing} cannot be read`] : []), ...(d.total - d.missing > d.looks.length ? [`${d.looks.length} of them are shown`] : [])];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="rewind-component" content="${escapeHtml(d.component)}">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(CSP)}">
<title>Visual Rewind: ${escapeHtml(d.component)}</title>
<style>
:root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--fg:#18202c;--dim:#5b6675;--line:#d3d9e2;--key:#2458d3;--on:#fff;--old:#8a5a00;--ok:#137548;--bad:#b42318}
@media (prefers-color-scheme:dark){:root{--bg:#0f1319;--card:#181e27;--fg:#e8edf4;--dim:#9aa6b6;--line:#323c4a;--key:#8fb0ff;--on:#0f1319;--old:#f0c060;--ok:#5fd39a;--bad:#ff8a7a}}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
main{max-width:72rem;margin:0 auto;padding:1rem 1rem 4rem;display:grid;gap:1rem}
header{display:flex;flex-wrap:wrap;gap:.25rem 1rem;align-items:center}
h1{font-size:1.35rem;line-height:1.2;margin:0;overflow-wrap:anywhere}h2{font-size:1rem;margin:0 0 .5rem}
.dim{color:var(--dim);font-size:.85rem}
.badge{margin-left:auto;padding:.2rem .7rem;border:2px solid;border-radius:1rem;font-weight:650;color:var(--fg)}
.badge.old{color:var(--old);border-style:dashed}.badge.trial{color:var(--key)}.badge.ok{color:var(--ok)}.badge.bad{color:var(--bad)}
button{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:.5rem;padding:.4rem .8rem;cursor:pointer}
button[aria-pressed=true]{background:var(--key);border-color:var(--key);color:var(--on)}button:disabled{opacity:.5;cursor:default}
:focus-visible{outline:3px solid var(--key);outline-offset:2px}
.bar{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}.bar .right{margin-left:auto}
.stage{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:.75rem;background:var(--card)}
#screen{display:block;width:100%;height:auto}
#ring{position:absolute;box-shadow:0 0 0 2px var(--key),0 0 0 4px var(--card);border-radius:3px;pointer-events:none}
#old{display:block;max-width:100%}#old.laid{position:absolute;object-fit:contain;object-position:top;background:rgb(12 16 23/.88);outline:2px dashed var(--old);outline-offset:3px}
#caption{margin:.5rem 0 0}
#slider{width:100%;accent-color:var(--key);margin:.25rem 0}
#strip{display:flex;gap:.6rem;overflow-x:auto;padding:4px}
#strip button{flex:0 0 11rem;display:grid;gap:.1rem;text-align:left;padding:.4rem}
#strip button[aria-selected=true]{border-color:var(--key);box-shadow:0 0 0 1px var(--key)}
.thumb{height:6.5rem;display:grid;place-items:center;background:var(--bg);border-radius:.35rem;overflow:hidden}.thumb img{max-width:100%;max-height:100%}
.name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.two{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))}
.card{background:var(--card);border:1px solid var(--line);border-radius:.75rem;padding:1rem;min-width:0}
.field{display:grid;grid-template-columns:auto minmax(6rem,auto) 1fr;gap:.1rem .6rem;align-items:center;padding:.45rem 0;border-top:1px solid var(--line)}
.field:first-child{border-top:0}.field input{width:1.1rem;height:1.1rem;accent-color:var(--key)}.field .title::first-letter{text-transform:uppercase}.field.off .title{color:var(--dim)}
.field>.dim{grid-column:2/-1}.field>.dim:empty{display:none}
.vals{display:flex;flex-wrap:wrap;gap:.35rem;align-items:center;justify-content:flex-end;font-variant-numeric:tabular-nums}
.pair{display:inline-flex;gap:.35rem;align-items:center;white-space:nowrap}
.swatch{print-color-adjust:exact;-webkit-print-color-adjust:exact;width:1.2rem;height:1.2rem;border:1px solid var(--dim);border-radius:.25rem}.swatch.corner{border-width:2px 0 0 2px;border-radius:0;border-color:var(--fg)}
pre{margin:.25rem 0 .75rem;padding:.7rem;background:var(--bg);border-radius:.5rem;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.85rem}
ul{padding-left:1.1rem;margin:.5rem 0 0}li{margin:.35rem 0;overflow-wrap:anywhere}.pass b{color:var(--ok)}.fail b{color:var(--bad)}.unknown b,.skipped b{color:var(--old)}
summary{cursor:pointer;font-weight:600}
@media (prefers-reduced-motion:no-preference){#old{animation:in .14s ease-out}@keyframes in{from{opacity:.4}}}
</style>
</head>
<body><main>
<header><h1>${escapeHtml(d.component)}</h1><span class="dim">${facts.map(escapeHtml).join(" · ")}</span><span id="badge" class="badge" role="status"></span></header>
<section aria-label="Screen">
<div class="bar"><span id="views" class="bar" role="group" aria-label="What is shown"></span><span id="sizes" class="bar right" role="group" aria-label="Window width"></span></div>
<div class="stage" style="margin-top:.75rem"><img id="screen" alt=""><div id="ring"></div><img id="old" alt=""></div>
<p id="caption" class="dim"></p>
</section>
<section class="card" aria-label="Timeline">
<div class="bar"><h2 style="margin:0">Saved looks</h2><span id="which" class="dim right"></span></div>
<input id="slider" type="range" min="0" step="1" aria-label="Saved look, oldest to newest">
<div id="strip" role="listbox" aria-orientation="horizontal" aria-label="Saved looks, oldest first"></div>
</section>
<div class="two">
<section class="card"><h2>Bring back</h2><p class="dim" style="margin:0 0 .5rem">What is not ticked stays as it is today.</p><div id="fields"></div></section>
<section class="card"><h2 id="step">Next</h2><pre id="command"></pre>
<div class="bar"><button id="copy" type="button">Copy command</button><button id="discard" type="button">Put preview away</button><span id="say" class="dim" role="status"></span></div>
<p class="dim">This page is a report. It cannot run a browser or change your project: run the command, then open this file again.</p>
<details id="evidence"><summary id="sum"></summary><ul id="checks"></ul></details></section>
</div>
</main>
<script type="application/json" id="data">${json}</script>
<script>${SCRIPT}</script>
</body></html>
`;
}
