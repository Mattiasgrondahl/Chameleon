// The instruction editor: one local page with a screenshot to draw on. It saves nothing by itself; the
// person downloads a JSON file, and that file goes to `check instructions`.
import { createHash } from "node:crypto";
import { join } from "node:path";
import sharp from "sharp";
import { ensureOutDir, escapeHtml, replaceFile } from "../report.js";
import { redactUrl } from "../redact.js";
import type { Rect } from "../types.js";
import { onPage, takeStep, type CheckContext, type Step } from "./page.js";

interface EditorData {
  url: string;
  viewport: { width: number; height: number };
  /** Screenshot pixels per CSS px. */
  scale: number;
  sourceId: string;
  steps: Step[];
  elements: { s: string; b: [number, number, number, number] }[];
}

/** Runs in the editor page. Plain script, no libraries. All page text goes in through textContent. */
const SCRIPT = `
const data = JSON.parse(document.getElementById('data').textContent);
const svg = document.getElementById('sheet');
const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const round = (n) => Math.round(n * 100) / 100;
let notes = [];
const undo = [];
let picked = null, draft = null, start = null;
// A point on the screen as CSS px of the page. The matrix takes care of zoom, letterboxing and scroll.
const at = (e) => {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  return { x: p.x / data.scale, y: p.y / data.scale };
};
const under = (p) => data.elements.filter(({ b }) => p.x >= b[0] && p.y >= b[1] && p.x < b[0] + b[2] && p.y < b[1] + b[3]).sort((a, c) => a.b[2] * a.b[3] - c.b[2] * c.b[3])[0];
const boxOf = (s) => data.elements.find((e) => e.s === s)?.b;
const rect = (b, cls) => {
  const r = document.createElementNS(NS, 'rect');
  const k = data.scale;
  for (const [n, v] of [['x', b[0]], ['y', b[1]], ['width', b[2]], ['height', b[3]]]) r.setAttribute(n, v * k);
  r.setAttribute('class', cls);
  return r;
};
const goal = (n) => {
  const b = boxOf(n.target);
  if (!b || !n.from) return null;
  if (n.operation === 'move') return [n.from.x + n.dx, n.from.y + n.dy, b[2], b[3]];
  if (n.operation === 'resize') return [b[0], b[1], n.width ?? b[2], n.height ?? b[3]];
  return null;
};
function draw() {
  svg.querySelectorAll('rect').forEach((r) => r.remove());
  for (const n of notes) { const b = n.target && boxOf(n.target); if (b) svg.append(rect(b, 'kept')); const g = goal(n); if (g) svg.append(rect(g, 'goal')); }
  if (picked) svg.append(rect(picked.b, 'picked'));
  if (draft) svg.append(rect(draft, 'goal'));
  $('where').textContent = picked ? picked.s + '  ' + picked.b.map(round).join(', ') + ' (x, y, width, height in CSS px; image px: ' + picked.b.map((v) => round(v * data.scale)).join(', ') + ')' : 'Nothing picked. Click a part of the picture, or choose it in the list.';
  const list = $('list');
  list.replaceChildren(...notes.map((n, i) => {
    const li = document.createElement('li');
    const t = document.createElement('span');
    t.textContent = describe(n);
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Remove'; b.setAttribute('aria-label', 'Remove instruction ' + (i + 1));
    b.onclick = () => { keep(); notes = notes.filter((_, j) => j !== i); draw(); };
    li.append(t, ' ', b);
    return li;
  }));
  $('save').disabled = notes.length === 0;
  $('undo').disabled = undo.length === 0;
}
const describe = (n) => n.operation === 'note' ? 'Note: ' + n.text : n.operation === 'move' ? 'Move ' + n.target + ' by ' + n.dx + ', ' + n.dy + ' px' : n.operation === 'resize' ? 'Resize ' + n.target + ' to ' + (n.width ?? 'same') + ' x ' + (n.height ?? 'same') : n.operation === 'align' ? 'Line up ' + n.edge + ' of ' + n.target + ' with ' + n.anchor + ' + ' + n.offset + ' px' : n.operation === 'gap' ? n.size + ' px between ' + n.target + ' and ' + n.anchor : 'Keep ' + n.target + ' where it is';
const keep = () => { undo.push(JSON.stringify(notes)); };
const pick = (e) => { picked = e ? e : null; draft = null; $('target').value = e ? e.s : ''; $('dx').value = 0; $('dy').value = 0; if (e) { $('w').value = round(e.b[2]); $('h').value = round(e.b[3]); } draw(); };
svg.addEventListener('pointerdown', (e) => {
  const p = at(e);
  const hit = under(p);
  if (!hit) return;
  if (!picked || picked.s !== hit.s) pick(hit);
  start = p;
  svg.setPointerCapture(e.pointerId);
});
svg.addEventListener('pointermove', (e) => {
  if (!start || !picked) return;
  const p = at(e);
  const [dx, dy] = [round(p.x - start.x), round(p.y - start.y)];
  if (Math.abs(dx) + Math.abs(dy) < 1) return;
  $('op').value = 'move'; fields();
  $('dx').value = dx; $('dy').value = dy;
  draft = [picked.b[0] + dx, picked.b[1] + dy, picked.b[2], picked.b[3]];
  draw();
});
svg.addEventListener('pointerup', () => { start = null; });
const cancel = () => { start = null; draft = null; $('dx').value = 0; $('dy').value = 0; draw(); };
svg.addEventListener('pointercancel', cancel);
addEventListener('keydown', (e) => { if (e.key === 'Escape') cancel(); });
for (const e of data.elements) for (const id of ['target', 'anchor']) { const o = document.createElement('option'); o.value = e.s; o.textContent = e.s; $(id).append(o); }
$('target').onchange = () => pick(data.elements.find((e) => e.s === $('target').value));
const fields = () => { for (const f of document.querySelectorAll('[data-for]')) f.hidden = !f.dataset.for.split(' ').includes($('op').value); };
$('op').onchange = fields;
$('form').onsubmit = (ev) => {
  ev.preventDefault();
  const op = $('op').value;
  const say = (t) => { $('say').textContent = t; };
  const id = 'n' + (Math.max(0, ...notes.map((n) => Number(n.id.slice(1)))) + 1);
  const num = (k) => Number($(k).value);
  if (op === 'note') { if (!$('text').value.trim()) return say('Write the note first.'); keep(); notes.push({ id, operation: 'note', text: $('text').value.trim(), ...(picked ? { target: picked.s } : {}) }); $('text').value = ''; say('Added.'); return draw(); }
  if (!picked) return say('Pick the part it is about first.');
  const from = { x: picked.b[0], y: picked.b[1], width: picked.b[2], height: picked.b[3] };
  const base = { id, operation: op, target: picked.s, tolerance: num('tol') };
  let n;
  if (op === 'move') { if (!num('dx') && !num('dy')) return say('Enter how far to move it, or drag it.'); n = { ...base, from, dx: num('dx'), dy: num('dy') }; }
  if (op === 'resize') n = { ...base, from, width: num('w'), height: num('h') };
  if (op === 'preserve') n = { ...base, from };
  if (op === 'align' || op === 'gap') {
    const anchor = $('anchor').value;
    if (!anchor || anchor === picked.s) return say('Choose the other part.');
    n = op === 'align' ? { ...base, anchor, edge: $('edge').value, offset: num('offset') } : { ...base, anchor, axis: $('axis').value, size: num('size') };
  }
  keep(); notes.push(n); draft = null; say('Added.'); draw();
};
$('undo').onclick = () => { const last = undo.pop(); if (last) { notes = JSON.parse(last); draw(); } };
const result = () => ({ version: 1, url: data.url, viewport: data.viewport, sourceId: data.sourceId, steps: data.steps, notes });
$('save').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(result(), null, 2)], { type: 'application/json' }));
  a.download = 'instructions.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
window.designInspectorNotes = result;
fields(); draw();
`;

const HASH = createHash("sha256").update(SCRIPT).digest("base64");
const CSP = `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${HASH}'`;
/** JSON inside a script element: no "<" may end it early. */
const inert = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");

export function editorPage(data: EditorData, png: Buffer): string {
  const [w, h] = [data.viewport.width * data.scale, data.viewport.height * data.scale];
  const field = (id: string, label: string, value: number, ops: string) => `<label data-for="${ops}">${label} <input id="${id}" type="number" step="any" value="${value}"></label>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>Draw instructions</title>
<style>
:root{color-scheme:light dark}body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#eef1f5;color:#17202e}
@media (prefers-color-scheme:dark){body{background:#12161d;color:#e6ebf2}}
main{max-width:90rem;margin:0 auto;padding:1rem;display:grid;gap:1rem}
svg{width:100%;max-height:70vh;background:#8a94a3;touch-action:none;cursor:crosshair}
rect{fill:none;stroke-width:${2 * data.scale};vector-effect:none}.picked{stroke:#e11d48}.goal{stroke:#16a34a;stroke-dasharray:${8 * data.scale} ${4 * data.scale}}.kept{stroke:#2563eb}
form{display:flex;flex-wrap:wrap;gap:.75rem;align-items:end}label{display:grid;gap:.2rem;font-size:.875rem}[hidden]{display:none!important}
input,select,button{font:inherit;padding:.35rem .5rem;max-width:22rem}input[type=number]{width:7rem}:focus-visible{outline:3px solid #2563eb;outline-offset:2px}
#where{font-family:ui-monospace,monospace;font-size:.8125rem;overflow-wrap:anywhere}li{margin:.3rem 0}
</style></head><body><main>
<h1>Draw instructions on ${escapeHtml(redactUrl(data.url))}</h1>
<p>Click a part to pick it, drag it to where it should be, or fill in the numbers. Every instruction becomes a goal that can be measured. Nothing is sent anywhere.</p>
<svg id="sheet" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Screenshot of the page"><image width="${w}" height="${h}" href="data:image/png;base64,${png.toString("base64")}"/></svg>
<p id="where" role="status"></p>
<form id="form">
<label>Part <select id="target"><option value="">Choose</option></select></label>
<label>Instruction <select id="op"><option value="move">Move it</option><option value="resize">Resize it</option><option value="align">Line it up with</option><option value="gap">Set the space to</option><option value="preserve">Keep it as it is</option><option value="note">Note for a person</option></select></label>
<label data-for="align gap">Other part <select id="anchor"><option value="">Choose</option></select></label>
<label data-for="align">Edge <select id="edge"><option>left</option><option>right</option><option>top</option><option>bottom</option><option>center-x</option><option>center-y</option></select></label>
<label data-for="gap">Direction <select id="axis"><option value="x">side by side</option><option value="y">above each other</option></select></label>
${field("dx", "Right, px", 0, "move")}${field("dy", "Down, px", 0, "move")}${field("w", "Width, px", 0, "resize")}${field("h", "Height, px", 0, "resize")}${field("offset", "Offset, px", 0, "align")}${field("size", "Space, px", 16, "gap")}${field("tol", "Allowed difference, px", 1, "move resize align gap preserve")}
<label data-for="note">Text <input id="text" maxlength="1000"></label>
<button>Add</button> <button type="button" id="undo">Undo</button> <button type="button" id="save">Download instructions.json</button>
<span id="say" role="status"></span>
</form>
<ol id="list" aria-label="Instructions"></ol>
</main>
<script type="application/json" id="data">${inert(data)}</script>
<script>${SCRIPT}</script>
</body></html>
`;
}

/** Capture the page and write the editor next to the reports. */
export async function writeEditor(ctx: CheckContext, o: { url: string; width: number; height: number; steps?: Step[] }): Promise<string> {
  let png: Buffer | undefined;
  let elements: EditorData["elements"] = [];
  await onPage(ctx, o, 60_000, !!o.steps?.length, async (s) => {
    for (const step of o.steps ?? []) await takeStep(s, step);
    const shot = await s.capture({ layout: true });
    png = shot.screenshot;
    const inView = (b: Rect) => b.x < o.width && b.y < o.height && b.x + b.width > 0 && b.y + b.height > 0;
    elements = shot.elements.filter((e) => inView(e.box) && e.box.width >= 4 && e.box.height >= 4).map((e) => ({ s: e.selector, b: [e.layout!.box.x, e.layout!.box.y, e.layout!.box.width, e.layout!.box.height] as [number, number, number, number] }));
  });
  const image = png as unknown as Buffer;
  const meta = await sharp(image).metadata();
  const data: EditorData = {
    // The whole address: without its query or route the check would open another page. The file stays local.
    url: o.url,
    viewport: { width: o.width, height: o.height },
    scale: (meta.width ?? o.width) / o.width,
    sourceId: `sha256-${createHash("sha256").update(image).digest("hex").slice(0, 32)}`,
    steps: o.steps ?? [],
    elements,
  };
  await ensureOutDir(ctx.outDir);
  const file = join(ctx.outDir, "annotate.html");
  await replaceFile(file, editorPage(data, image));
  return file;
}
