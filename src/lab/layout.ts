// What a person can get to see of a part, and what in it is cut off or runs over. Everything here
// measures the page as it is open right now; which conditions it is under is decided elsewhere.
import type { CaptureSession } from "../capture.js";
import { boxOf } from "../checks/page.js";
import type { Check } from "../checks/verdict.js";
import { LAYOUT, slug } from "../front/checks-of.js";
import type { Component } from "../rewind/spec.js";
import type { DomElement, Rect } from "../types.js";

/** How much of an element a person can get to see, by scrolling where the page scrolls, and what lies over it. */
interface Reach {
  share: number;
  by: string;
  /** It would be in reach if the page itself were not kept from scrolling. */
  locked: boolean;
  /** A style for screen readers hides it. */
  veiled: boolean;
  /** Wholly outside the window, the way a closed drawer is put away. */
  parked: boolean;
  /** A picture is cropped by its frame on purpose. */
  picture: boolean;
  /** Shares of it that are covered, and that lie under something that may be see-through. */
  hid: number;
  unsure: number;
  over: string;
  /** Points of it that could be tested. */
  points: number;
  /** How much of it may be covered before it counts. */
  limit: number;
  /** A share of its words is not drawn, because a shape cuts it. */
  shorn?: number;
}
interface Found { root?: Reach; see: Reach[]; faults: { key: string; detail: string }[]; doubts: string[]; notes: string[] }

// Runs in the page, in one go: it scrolls to test what lies over what, and puts everything back before
// the page can notice. Built from text, so the page side needs no DOM types and tsx adds no helpers to it.
const LOOK = new Function(
  "a",
  String.raw`const html = document.documentElement, names = new Map(), clips = new Map();
   const css = (e) => getComputedStyle(e);
   // The parent as it is drawn: through the slot or the host of a web component.
   const up = (e) => e.assignedSlot || e.parentElement || e.getRootNode().host || null;
   const holds = (big, e) => { for (let p = e; p; p = up(p)) if (p === big) return true; return false; };
   const name = (e) => e.localName + (e.getAttribute("id") ? "#" + e.getAttribute("id") : e.classList.length ? "." + e.classList[0] : "");
   const called = (e) => names.get(e) || name(e);
   const rect = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
   const meet = (a, b) => ({ l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) });
   const area = (a) => Math.max(0, a.r - a.l) * Math.max(0, a.b - a.t);
   const px = (n) => Math.round(n) + " px";

   // The overflow of the body belongs to the window, unless <html> has one of its own.
   const free = css(html).overflowX === "visible" && css(html).overflowY === "visible";
   const locked = /hidden|clip/.test(css(free && document.body ? document.body : html).overflowY);
   const moves = !locked && html.scrollHeight > innerHeight + 1;
   const windowBox = (fixed, open) => ({ l: fixed ? 0 : -scrollX, r: innerWidth - (fixed ? 0 : scrollX), t: fixed || (locked && !open) ? 0 : -scrollY, b: open ? 1e9 : fixed || locked ? innerHeight : Math.max(innerHeight, html.scrollHeight - scrollY) });

   // How far a box can still be scrolled each way. Some count from the right or the bottom, so it is tried.
   const span = (p, k, side) => { const now = p[k], to = (v) => { p.scrollTo({ [side]: v, behavior: "instant" }); return p[k]; }; const way = [to(-1e7) - now, to(1e7) - now]; to(now); return way; };
   const clipOf = (p, s) => {
     if (clips.has(p)) return clips.get(p);
     const paint = /paint|strict|content/.test(s.contain), b = p.getBoundingClientRect();
     const zoom = (n) => (Math.abs(n - 1) < 0.01 || !isFinite(n) || !n ? 1 : n), kx = zoom(b.width / p.offsetWidth), ky = zoom(b.height / p.offsetHeight);
     const l = b.left + p.clientLeft * kx, t = b.top + p.clientTop * ky;
     const c = { e: p, x: paint || s.overflowX !== "visible", y: paint || s.overflowY !== "visible", l, t, r: l + p.clientWidth * kx, b: t + p.clientHeight * ky,
       sx: /auto|scroll/.test(s.overflowX) && p.scrollWidth > p.clientWidth, sy: /auto|scroll/.test(s.overflowY) && p.scrollHeight > p.clientHeight, dx: [0, 0], dy: [0, 0] };
     if (c.sx) c.dx = span(p, "scrollLeft", "left").map((n) => n * kx);
     if (c.sy) c.dy = span(p, "scrollTop", "top").map((n) => n * ky);
     clips.set(p, c);
     return c;
   };
   const holdsFixed = (s) => [s.transform, s.filter, s.perspective, s.translate, s.rotate, s.scale, s.backdropFilter].some((v) => v && v !== "none") || /transform|filter|perspective|translate|rotate|scale/.test(s.willChange) || /paint|layout|strict|content/.test(s.contain);
   // The boxes that clip an element, the nearest first. An absolute or fixed one is only clipped by the
   // boxes its place is measured from.
   const chain = (e, self) => {
     const list = [];
     let kind = self ? "static" : css(e).position;
     for (let p = self ? e : up(e); p && p !== html; p = up(p)) {
       const s = css(p);
       if (s.display === "contents") continue;
       const line = s.display === "inline", held = !line && holdsFixed(s);
       if (kind === "fixed" ? !held : kind === "absolute" && !held && s.position === "static") continue;
       kind = s.position;
       if (line || /^table-(row|col|head|foot)/.test(s.display) || (p === document.body && free)) continue;
       const c = clipOf(p, s);
       if (c.x || c.y) list.push(c);
     }
     // A clip-path cuts whatever is drawn inside it, wherever its place is measured from.
     for (let p = e; p && p !== html; p = up(p)) {
       const s = css(p), c = s.display !== "contents" && inset(p, s);
       if (c) list.push(c);
     }
     return { list, fixed: kind === "fixed" };
   };
   // inset() as a box that clips. Null: there is none, or it is another shape.
   const inset = (p, s) => {
     const m = /^inset\(([^()]*?)(?: round [^()]*)?\)/.exec(s.clipPath);
     if (!m) return null;
     const v = m[1].trim().split(/ +/), b = p.getBoundingClientRect(), n = [v[0], v[1] || v[0], v[2] || v[0], v[3] || v[1] || v[0]].map((x, i) => parseFloat(x) * (x.endsWith("%") ? (i % 2 ? b.width : b.height) / 100 : 1));
     if (!n.some((x) => x > 0)) return null;
     return { e: p, clip: true, x: true, y: true, l: b.left + n[3], t: b.top + n[0], r: b.right - n[1], b: b.bottom - n[2], sx: false, sy: false, dx: [0, 0], dy: [0, 0] };
   };
   // Whether a point lies outside the round corners of a box.
   const rounded = (p, x, y) => {
     const s = css(p), b = p.getBoundingClientRect();
     const r = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map((k) => { const v = s["border" + k + "Radius"].split(" "), of = (n, size) => parseFloat(n) * (n.endsWith("%") ? size / 100 : 1); return [of(v[0], b.width), of(v[1] || v[0], b.height)]; });
     // Radii that do not fit along a side are all made smaller by one factor, so a pill stays a pill.
     const f = Math.min(1, ...[[b.width, r[0][0] + r[1][0]], [b.width, r[3][0] + r[2][0]], [b.height, r[0][1] + r[3][1]], [b.height, r[1][1] + r[2][1]]].map(([size, sum]) => (sum ? size / sum : 1)));
     return r.some(([w, h], i) => {
       const rx = w * f, ry = h * f, dx = i === 0 || i === 3 ? b.left + rx - x : x - (b.right - rx), dy = i < 2 ? b.top + ry - y : y - (b.bottom - ry);
       return dx > 0 && dy > 0 && (dx / rx) ** 2 + (dy / ry) ** 2 > 1;
     });
   };
   // The share of e that a shape other than a box keeps from being drawn: of its words, or of the whole of
   // it when it is a control or has a ground of its own and much of that is gone. What the shape is
   // cannot be worked out, so the page is asked what it draws at each place.
   const shorn = (e) => {
     let shaped = false;
     for (let p = e; p && p !== html && !shaped; p = up(p)) { const s = css(p); shaped = s.display !== "contents" && s.clipPath !== "none" && !/^inset\([^()]*(\)| round )/.test(s.clipPath); }
     if (!shaped) return 0;
     let all = 0, gone = 0, size = 0, lost = 0;
     const test = (x, y) => (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight ? undefined : !e.getRootNode().elementsFromPoint(x, y).some((h) => holds(e, h)));
     if (!/^(img|picture|video|canvas|svg)$/.test(e.localName) && (e.matches("button,input,select,textarea,summary,[role=button]") || fill(css(e)) >= 0.5)) {
       const b = e.getBoundingClientRect();
       for (let i = 0; i < 100; i++) { const hit = test(b.left + (b.width * ((i % 10) + 0.5)) / 10, b.top + (b.height * (Math.floor(i / 10) + 0.5)) / 10); if (hit !== undefined) { size++; if (hit) lost++; } }
     }
     const walk = (n) => {
       for (const c of n.childNodes) {
         if (c.nodeType === 1) walk(c);
         else if (c.nodeType === 3 && /\S/.test(c.data)) for (const q of lines(c).slice(0, 20)) for (let k = 0; k < 10; k++) {
           const hit = test(q.left + (q.width * (k + 0.5)) / 10, q.top + q.height / 2);
           if (hit === undefined) continue;
           all++;
           if (hit) gone++;
         }
       }
     };
     walk(e);
     // A round or six-sided button loses about a quarter of its box, and that is how it looks.
     return Math.max(gone / (all || 1), lost / (size || 1) > 0.3 ? lost / size : 0);
   };
   // Where a point has to be now to be seen at some scroll position.
   const view = (list, w) => {
     const v = w ? { ...w } : { l: -1e9, t: -1e9, r: 1e9, b: 1e9 };
     for (const c of [...list].reverse()) {
       if (c.x) { v.l = Math.max(v.l, c.l); v.r = Math.min(v.r, c.r); if (v.r - v.l < (c.sx ? 8 : 1)) { v.l = 1e9; v.r = -1e9; } v.l += c.dx[0]; v.r += c.dx[1]; }
       if (c.y) { v.t = Math.max(v.t, c.t); v.b = Math.min(v.b, c.b); if (v.b - v.t < (c.sy ? 8 : 1)) { v.t = 1e9; v.b = -1e9; } v.t += c.dy[0]; v.b += c.dy[1]; }
     }
     return v;
   };

   // Hidden for the eye and kept for screen readers.
   const veiled = (e, s) => {
     if (/opacity\(0\)/.test(s.filter) || /^inset\((100%|50%)\)$|^inset\([^)]*100%|^circle\(0/.test(s.clipPath)) return true;
     const m = /absolute|fixed/.test(s.position) && /rect\((.+)\)/.exec(s.clip);
     if (m) { const [t, r, b, l] = m[1].split(/[ ,]+/).map(parseFloat); if (r <= l || b <= t) return true; }
     const b = e.getBoundingClientRect();
     return b.width <= 2 && b.height <= 2 && s.overflowX !== "visible";
   };
   const floats = (s) => /absolute|fixed/.test(s.position) || s.transform !== "none" || s.translate !== "none";
   const apart = (a, b) => a.r <= b.l + 1 || a.l >= b.r - 1 || a.b <= b.t + 1 || a.t >= b.b - 1;

   // --- what lies over what ---
   const alpha = (c) => { const m = /[,/] *([\d.]+)(%?)\)$/.exec(c); return c === "transparent" ? 0 : m && (c.startsWith("rgba") || c.includes("/")) ? m[1] / (m[2] ? 100 : 1) : 1; };
   const fill = (s) => {
     if (/text/.test(s.webkitBackgroundClip || s.backgroundClip)) return 0;
     let a = Math.max(alpha(s.backgroundColor), /blur/.test(s.backdropFilter) ? 0.8 : 0);
     if (a < 0.75 && /url\(/.test(s.backgroundImage)) a = NaN;
     else if (a < 0.75 && /gradient/.test(s.backgroundImage) && (s.backgroundImage.match(/[a-z]+\([^()]*\)/g) || []).every((c) => alpha(c) >= 0.75)) a = 1;
     return a;
   };
   const dot = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
   // Where a placed ::before or ::after is. Null: it is not placed. When it is turned, the box is the one
   // around it, and what it hides of that is not known.
   const placed = (h, f) => {
     if (!/absolute|fixed/.test(f.position)) return null;
     let base = h;
     while (base && base !== html && css(base).position === "static" && !holdsFixed(css(base))) base = up(base);
     if (f.position === "fixed" && !(base && holdsFixed(css(base)))) base = null;
     const o = base && base !== html ? base.getBoundingClientRect() : null, fixed = f.position === "fixed";
     const n = (k) => parseFloat(f[k]) || 0, out = f.boxSizing === "border-box" ? 0 : 1;
     const l = (o ? o.left + base.clientLeft : fixed ? 0 : -scrollX) + parseFloat(f.left) + n("marginLeft"), t = (o ? o.top + base.clientTop : fixed ? 0 : -scrollY) + parseFloat(f.top) + n("marginTop");
     const w = parseFloat(f.width) + out * (n("paddingLeft") + n("paddingRight") + n("borderLeftWidth") + n("borderRightWidth"));
     const d = parseFloat(f.height) + out * (n("paddingTop") + n("paddingBottom") + n("borderTopWidth") + n("borderBottomWidth"));
     if (![l, t, w, d].every(isFinite)) return null;
     if (f.transform === "none" && f.translate === "none") return { l, t, r: l + w, b: t + d };
     const by = (v, size) => parseFloat(v || "0") * (String(v).endsWith("%") ? size / 100 : 1);
     const shift = f.translate === "none" ? [] : f.translate.split(" "), m = new DOMMatrix(f.transform === "none" ? undefined : f.transform), [ox, oy] = f.transformOrigin.split(" ").map(parseFloat);
     const at = [[0, 0], [w, 0], [0, d], [w, d]].map(([x, y]) => [l + ox + m.a * (x - ox) + m.c * (y - oy) + m.e + by(shift[0], w), t + oy + m.b * (x - ox) + m.d * (y - oy) + m.f + by(shift[1], d)]);
     const xs = at.map((q) => q[0]), ys = at.map((q) => q[1]);
     return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys), turned: !!(m.b || m.c) || !m.is2D };
   };
   // A wide solid border hides as a fill does.
   const edge = (s, b, x, y) => {
     const on = [["Top", y - b.top], ["Right", b.right - x], ["Bottom", b.bottom - y], ["Left", x - b.left]].filter(([k, d]) => d < parseFloat(s["border" + k + "Width"]));
     return on.length ? Math.min(...on.map(([k]) => (s["border" + k + "Style"] === "solid" ? alpha(s["border" + k + "Color"]) : 0))) : 0;
   };
   // How much one layer hides at this point of e: 0 nothing, 1 all of it, NaN when that cannot be told.
   const hides = (h, x, y, e) => {
     const s = css(h), b = h.getBoundingClientRect(), at = x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
     let a = at ? Math.max(fill(s), edge(s, b, x, y)) : 0, drawn = 0, struck = false;
     for (const w of ["::before", "::after", "::backdrop"]) {
       const f = pseudo(h, w);
       if (!f || f.visibility !== "visible") continue;
       const box = w !== "::backdrop" && placed(h, f);
       if (box ? x >= box.l && x <= box.r && y >= box.t && y <= box.b : !at || (parseFloat(f.width) > b.width * 0.9 && parseFloat(f.height) > b.height * 0.9)) {
         const ink = fill(f) * f.opacity;
         drawn = Math.max(drawn, box && box.turned && ink >= 0.25 ? NaN : ink);
         struck = struck || !!box;
       }
     }
     // A box around e is listed over it only for what it draws on top, not for its own ground.
     a = struck && holds(h, e) ? drawn : Math.max(a, drawn);
     if (h instanceof SVGGeometryElement) a = s.fill === "none" ? 1 : alpha(s.fill) * s.fillOpacity;
     else if (!(a >= 0.75) && at) {
       if (h.localName === "video") a = 1;
       else if (h.localName === "img" || h.localName === "canvas") {
         const [w, d] = h.localName === "img" ? [h.naturalWidth, h.naturalHeight] : [h.width, h.height];
         // A picture of another site cannot be read, and a blank canvas may be one that cannot.
         if (w && d) try { dot.clearRect(0, 0, 1, 1); dot.drawImage(h, Math.min(w - 1, ((x - b.left) / b.width) * w), Math.min(d - 1, ((y - b.top) / b.height) * d), 1, 1, 0, 0, 1, 1); a = dot.getImageData(0, 0, 1, 1).data[3] / 255 || (h.localName === "img" ? 0 : NaN); } catch { a = NaN; }
       } else if (/^(iframe|object|embed)$/.test(h.localName)) a = NaN;
     }
     return a;
   };
   const faint = (h, e) => { let o = 1; for (let p = h; p && !holds(p, e); p = up(p)) if (css(p).display !== "contents") o *= css(p).opacity; return o; };
   const pseudo = (h, w) => { const s = getComputedStyle(h, w); return w === "::backdrop" ? (h.localName === "dialog" && h.matches(":modal") ? s : undefined) : s.content !== "none" && s.content !== "normal" && s.display !== "none" ? s : undefined; };
   const lines = (n) => { const r = document.createRange(); r.selectNodeContents(n); return [...r.getClientRects()].filter((q) => q.width > 0 && q.height > 0).slice(0, 200); };
   const wordsAt = (h, x, y) => [...h.childNodes].some((n) => n.nodeType === 3 && /\S/.test(n.data) && lines(n).some((q) => x >= q.left && x <= q.right && y >= q.top + q.height * 0.2 && y <= q.bottom - q.height * 0.12));
   // What lies over e at this point of the window. Undefined: e is not drawn there.
   const drawn = /^(img|video|canvas|svg|iframe|button|input|select|textarea)$/;
   const overAt = (e, x, y, words) => {
     let clear = 1, by, most = 0, unsure, print = false;
     for (const h of e.getRootNode().elementsFromPoint(x, y)) {
       if (h === e || holds(e, h)) {
         const word = wordsAt(h, x, y);
         let bare = !word;
         for (let p = h; bare && p; p = p === e ? null : up(p)) bare = !drawn.test(p.localName) && fill(css(p)) === 0;
         return { word, bare, ...(clear <= 0.25 ? { on: 2, by, print } : unsure ? { on: 1, by: unsure } : { on: 0 }) };
       }
       const ink = faint(h, e);
       let a = ink ? hides(h, x, y, e) * ink : 0;
       if (Number.isNaN(a)) { unsure = unsure || h; a = 0; }
       if (a < 0.75 && ink > 0.25 && words && wordsAt(h, x, y)) { a = 1; print = true; }
       if (a > most) { most = a; by = h; }
       clear *= 1 - a;
     }
   };
   // Points of e, in px from its corner. Each counts as open when nothing lies over it at some scroll position.
   const cover = (e, points, words) => {
     const { list, fixed } = chain(e), rolls = list.filter((c) => c.sx || c.sy), was = rolls.map((c) => [c.e, c.e.scrollLeft, c.e.scrollTop]), home = [scrollX, scrollY];
     const all = points.map(([x, y]) => ({ x, y, on: undefined }));
     const test = (q) => {
       const b = e.getBoundingClientRect();
       for (const p of all) {
         const [x, y] = [b.left + p.x, b.top + p.y];
         if (p.on === 0 || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
         p.at = q;
         const o = overAt(e, x, y, words);
         if (o && !(p.on <= o.on)) Object.assign(p, o);
       }
     };
     const bring = (p, q) => {
       for (const c of rolls) {
         const b = e.getBoundingClientRect(), f = c.e.getBoundingClientRect();
         c.e.scrollTo({ behavior: "instant", left: c.e.scrollLeft + (c.sx ? b.left + p.x - f.left - f.width * q : 0), top: c.e.scrollTop + (c.sy ? b.top + p.y - f.top - f.height * q : 0) });
       }
       if (moves && !fixed) scrollTo({ behavior: "instant", left: scrollX, top: scrollY + e.getBoundingClientRect().top + p.y - innerHeight * q });
     };
     test(0);
     let turns = 60;
     if (rolls.length || (moves && !fixed)) for (const q of [0.5, 0.2, 0.8]) for (const p of all) if (p.on !== 0 && p.at !== q && turns-- > 0) { bring(p, q); test(q); p.at = q; }
     for (const [r, left, top] of was.reverse()) r.scrollTo({ left, top, behavior: "instant" });
     scrollTo({ left: home[0], top: home[1], behavior: "instant" });
     // Empty room around the words of a box that draws nothing itself is not missed by anybody.
     const hit = all.filter((p) => p.on !== undefined), full = hit.filter((p) => !p.bare), known = full.length > 2 ? full : hit, of = (n) => known.filter((p) => p.on === n), hid = of(2), count = new Map();
     for (const p of hid.length ? hid : of(1)) count.set(p.by, (count.get(p.by) || 0) + 1);
     return { points: known.length, hid: hid.length / (known.length || 1), unsure: of(1).length / (known.length || 1), by: [...count].sort((x, y) => y[1] - x[1]).map((x) => x[0])[0], print: hid.length > 0 && hid.every((p) => p.print), word: known.filter((p) => p.word) };
   };

   /** The one rule for the part, for what must be seen and for what must stay. */
   const sight = (e, whole) => {
     const b = rect(e), s = css(e), size = area(b), { list, fixed } = chain(e), out = { share: 0, by: "", locked: false, veiled: false, parked: false, picture: /^(img|picture|video|canvas|svg)$/.test(e.localName), hid: 0, unsure: 0, over: "", points: 0, limit: 0.12 };
     for (let p = e; p && p !== html; p = up(p)) if (css(p).display !== "contents" && veiled(p, css(p))) return { ...out, veiled: true };
     if (!size) return out;
     const seen = (v) => area(meet(b, v)) / size, edge = "the edge of the window";
     let last = 1, most = 0;
     const step = (now, by) => { if (last - now > most + 0.001) { most = last - now; out.by = by; } last = now; };
     list.forEach((c, i) => step(seen(view(list.slice(0, i + 1))), c.clip ? (c.e === e ? "its own clip-path" : "the clip-path of " + name(c.e)) : c.e === document.body ? edge : name(c.e)));
     const v = view(list, windowBox(fixed));
     step(seen(v), edge);
     // Round corners of a box that clips cut too. A sliver at a corner is how such a card looks.
     for (const c of list) {
       if (c.clip || c.sx || c.sy) continue;
       const open = meet(b, v);
       let gone = 0;
       for (let i = 0; i < 100; i++) {
         const x = open.l + ((open.r - open.l) * ((i % 10) + 0.5)) / 10, y = open.t + ((open.b - open.t) * (Math.floor(i / 10) + 0.5)) / 10;
         if (!rounded(e, x, y) && rounded(c.e, x, y)) gone++;
       }
       if (gone > 10) { step(last * (1 - gone / 100), name(c.e)); break; }
     }
     out.share = last;
     out.shorn = shorn(e);
     out.locked = locked && !fixed && seen(view(list.filter((c) => c.e !== document.body), windowBox(false, true))) - last > 0.02;
     if (last < 0.02) for (let p = e; p && p !== html; p = up(p)) if (css(p).transform !== "none" || css(p).translate !== "none" || p.getAttribute("aria-hidden") === "true" || p.inert) out.parked = true;
     if (last < 0.02) return out;
     const r = meet(b, v), at = [];
     for (let i = 0; i < 10; i++) for (let k = 0; k < 10; k++) at.push([r.l - b.l + ((r.r - r.l) * (k + 0.5)) / 10, r.t - b.t + ((r.b - r.t) * (i + 0.5)) / 10]);
     const c = cover(e, at, !whole);
     // A button in a field and a caption on a picture are meant to lie there.
     if (out.picture || /^(input|select|textarea)$/.test(e.localName)) out.limit = 0.5;
     // Covered words count sooner than covered room around them.
     else if (!whole && c.word.length > 2 && c.word.filter((p) => p.on === 2).length / c.word.length >= 0.25) out.limit = 0;
     return Object.assign(out, { hid: c.hid, unsure: c.unsure, points: c.points, over: c.by ? name(c.by) : "" });
   };

   // --- what is in the part ---
   const inspect = (root) => {
     const items = [], solid = [], inside = new Set(), notes = new Set(), doubts = new Set(), spoilt = new Set();
     let left = 6000;
     const walk = (e, decor) => {
       if (left-- < 0) return void doubts.add("The part holds more than is read, so not all of it was looked at.");
       const s = css(e);
       if (s.display === "none") return;
       inside.add(e);
       if (s.display !== "contents" && (+s.opacity === 0 || veiled(e, s))) return;
       decor = decor || e.getAttribute("aria-hidden") === "true";
       const shown = s.visibility === "visible" && e.checkVisibility();
       const field = e.matches("button,input,select,textarea,summary,[role=button]") && e.type !== "hidden", b = rect(e);
       if (shown && area(b) >= 1) {
         if (field) items.push({ e, field, decor, rects: [b] });
         if (field || fill(s) >= 0.5 || /^(img|video|canvas)$/.test(e.localName)) solid.push({ e, b });
       }
       if (/^(svg|select|textarea|iframe|object|video|canvas)$/.test(e.localName)) return;
       // Words pushed out by their indent make room for a picture of them.
       const words = shown && !/^-\d{3}|^\d{3,}%/.test(s.textIndent), flat = /^horizontal/.test(s.writingMode);
       const slot = e.localName === "slot" ? e.assignedNodes({ flatten: true }) : [];
       for (const n of e.shadowRoot ? e.shadowRoot.childNodes : slot.length ? slot : e.childNodes) {
         if (n.nodeType === 1) walk(n, decor);
         // The letters themselves: a line has some room above and below them.
         else if (n.nodeType === 3 && words && /\S/.test(n.data)) items.push({ e, field: false, decor, rects: lines(n).map((q) => ({ l: q.left, r: q.right, t: q.top + (flat ? q.height * 0.2 : 0), b: q.bottom - (flat ? q.height * 0.12 : 0) })) });
       }
     };
     walk(root, false);

     // A picture stretched far from its own shape. An SVG keeps its shape by itself, and a tiny one is a spacer.
     const squashed = [];
     for (const e of inside) {
       if (e.localName !== "img" || !(e.naturalWidth > 8 && e.naturalHeight > 8) || /\.svg([?#]|$)|^data:image\/svg/i.test(e.currentSrc)) continue;
       const s = css(e), w = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), h = e.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
       if (s.objectFit !== "fill" || s.visibility !== "visible" || w < 24 || h < 24 || e.closest("[aria-hidden=true]")) continue;
       const n = w / h / (e.naturalWidth / e.naturalHeight);
       if (n > 1.5 || n < 1 / 1.5) squashed.push({ e, say: name(e) + " is drawn " + px(w) + " by " + px(h) + ", far from the shape of its picture (" + e.naturalWidth + " by " + e.naturalHeight + ")." });
     }
     const looked = new Set();
     for (const it of items) {
       if (it.decor || looked.has(it.e)) continue;
       looked.add(it.e);
       if (shorn(it.e) > 0.2) doubts.add(called(it.e) + " is cut to a shape, and part of it is not drawn. Whether that is meant is not known.");
     }

     const block = (e) => { while (e && /^(inline|contents)$/.test(css(e).display) && up(e)) e = up(e); return e; };
     // Dots, or words that fade out, tell that there is more.
     const fades = (c) => /gradient/.test(css(c.e).maskImage || css(c.e).webkitMaskImage);
     const dots = (it, c) => {
       const s = css(c.e);
       if (it.field || s.textOverflow === "clip" || /flex|grid/.test(s.display) || c.r - c.l < 1.5 * parseFloat(s.fontSize)) return false;
       for (let p = it.e; p !== c.e; p = up(p)) if (!p || !/^(inline|contents)/.test(css(p).display)) return false;
       return true;
     };
     const clamped = (c) => { const s = css(c.e), n = +s.webkitLineClamp; return n > 0 && /box|flow-root/.test(s.display) && c.b - c.t >= 0.9 * n * (parseFloat(s.lineHeight) || 1.1 * parseFloat(s.fontSize)); };
     // Something that floats and lies wholly outside, such as a closed drawer.
     const parked = (e, v) => { for (let p = e; p && inside.has(p) && p !== root; p = up(p)) if (floats(css(p)) && apart(rect(p), v)) return p; };
     const putAway = (e) => css(e).transform !== "none" || css(e).translate !== "none" || e.getAttribute("aria-hidden") === "true" || e.inert;
     // 2: slides as big as their frame and beside it, 1: a row that is made to move, 0: neither.
     // Whether an endless animation moves it: an endless pulse of colour or of size carries nothing into view. 2: it does, 1: its
     // frames cannot be read. The capture has stopped it by now, so the style sheets are asked.
     const runs = (p) => {
       const s = css(p), count = s.animationIterationCount.split(", ");
       let out = 0;
       s.animationName.split(", ").forEach((n, i) => {
         if (n === "none" || count[i % count.length] !== "infinite") return;
         let found = false, unread = false;
         const look = (rules) => {
           for (const r of rules) {
             if (r instanceof CSSKeyframesRule) {
               if (r.name !== n) continue;
               found = true;
               if ([...r.cssRules].some((f) => [...f.style].some((k) => (k === "transform" ? /translate|matrix|var\(/.test(f.style.transform) : /^(translate|left|top|right|bottom|margin|inset)/.test(k))))) out = 2;
             } else if (r.styleSheet) sheetOf(r.styleSheet);
             else if (r.cssRules) look(r.cssRules);
           }
         };
         const sheetOf = (x) => { try { look(x.cssRules); } catch { unread = true; } };
         const root = p.getRootNode();
         for (const x of [...root.styleSheets, ...root.adoptedStyleSheets, ...(root === document ? [] : [...document.styleSheets])]) sheetOf(x);
         if (!found && unread) out = out || 1;
       });
       return out;
     };
     // The capture has switched transitions off, so its sheet is set aside while the page's own are read.
     const eases = (p, what) => {
       const still = globalThis[Symbol.for("design-inspector.still")], was = still && still.disabled;
       if (still) still.disabled = true;
       const s = css(p), out = s.transitionDuration.split(",").some((d) => parseFloat(d) > 0) && what.test(s.transitionProperty);
       if (still) still.disabled = was;
       return out;
     };
     const shifts = (p) => { const s = css(p); return s.transform !== "none" || s.translate !== "none" || eases(p, /all|transform|translate|top|margin/) || runs(p) > 0; };
     const slides = (e, c, k) => {
       const long = (p) => (k === "x" ? p.offsetWidth : p.offsetHeight), full = k === "x" ? c.e.clientWidth : c.e.clientHeight;
       let may = c.e[k === "x" ? "scrollLeft" : "scrollTop"] ? 1 : 0;
       for (let p = c.e; p; p = up(p)) if (/carousel|slide/.test(p.getAttribute("aria-roledescription") || "")) return 2;
       for (let p = e; p && p !== c.e; p = up(p)) {
         const s = css(p), like = p.parentElement ? [...p.parentElement.children].filter((o) => Math.abs(long(o) - full) <= 2) : [];
         if (/carousel|slide/.test(p.getAttribute("aria-roledescription") || "")) return 2;
         const b = rect(p), aside = k === "x" ? b.l >= c.r - 1 || b.r <= c.l + 1 : b.t >= c.b - 1 || b.b <= c.t + 1;
         // Rows under one another are how any page is built, so there something has to be able to move them.
         if (like.length > 1 && like.includes(p) && aside && full > 40 && (k === "x" || may || shifts(p) || shifts(p.parentElement))) return 2;
         const moved = runs(p);
         if (moved === 2) return 2;
         if (moved) may = 1;
         const row = p.children.length > 1 && (k === "x" ? p.scrollWidth : p.scrollHeight) > full + 1;
         if (row && (s.transform !== "none" || eases(p, /all|transform|translate|left|top|margin/) || /transform/.test(s.willChange))) may = 1;
       }
       return may;
     };

     // A fill of stars or a two-colour word: a clipped copy that lies on the same words.
     const own = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("").trim();
     const copy = (c) => floats(css(c.e)) && items.some((z) => !z.field && !holds(c.e, z.e) && own(z.e) === c.e.textContent.trim() && z.rects.some((q) => !apart(q, rect(c.e))) && !chain(z.e, true).list.some((o) => o.clip));
     const cut = new Map(), spills = new Map(), past = {};
     const far = (side, e, n) => { if (!past[side] || past[side].n < n) past[side] = { e, n }; };
     const beyond = (b, w) => ({ left: w.l - b.l, right: b.r - w.r, top: w.t - b.t, bottom: b.b - w.b });
     for (const it of items) {
       const { list, fixed } = chain(it.e, !it.field), inner = list.filter((c) => inside.has(c.e)), slack = it.field ? 2 : 1;
       // Closed on purpose: nothing at all of the box is open.
       if (inner.some((c) => (c.x && c.r - c.l <= 2) || (c.y && c.b - c.t <= 2))) continue;
       for (const q of it.rects) {
         let held = false;
         for (const k of ["x", "y"]) {
           const [lo, hi] = k === "x" ? ["l", "r"] : ["t", "b"];
           const i = inner.findIndex((_, n) => { const v = view(inner.slice(0, n + 1)); return Math.max(v[lo] - q[lo], q[hi] - v[hi]) > (k === "x" ? slack : Math.max(slack, (q[hi] - q[lo]) * 0.15)); });
           if (i < 0) continue;
           held = true;
           const c = inner[i], v = view(inner.slice(0, i + 1)), n = Math.min(q[hi] - q[lo], Math.max(v[lo] - q[lo], q[hi] - v[hi]));
           if (fades(c) || (k === "x" ? dots(it, c) : clamped(c)) || (c.clip && copy(c))) continue;
           const away = parked(it.e, c), slide = away ? 0 : slides(it.e, c, k);
           if (away) (putAway(away) ? notes : doubts).add(called(away) + " lies wholly outside " + called(c.e) + ", as something closed does, so it was not judged.");
           else if (slide === 2) notes.add("The slides of " + called(c.e) + " outside its frame were not looked at.");
           else if (slide) doubts.add(called(c.e) + " cuts off " + called(it.e) + ". It may be a row that slides, so whether that is meant is not known.");
           else if (it.decor) notes.add(called(c.e) + " cuts off words that are marked as decoration (aria-hidden).");
           else { const f = cut.get(c.e) || { x: 0, y: 0 }; f[k] = Math.max(f[k], n, k === "x" ? c.e.scrollWidth - c.e.clientWidth : c.e.scrollHeight - c.e.clientHeight); cut.set(c.e, f); spoilt.add(it.e).add(c.e); }
         }
         // What can be seen of it, and whether that is where it belongs.
         const r = meet(q, view(inner));
         if (it.decor || r.r - r.l <= 1 || r.b - r.t <= 1) continue;
         const w = windowBox(fixed), all = view(list, w), full = area(all) ? all : w, open = meet(r, view(list));
         const away = area(open) > 1 && parked(it.e, w);
         if (away) notes.add(called(away) + " lies wholly outside the window, as something closed does, so it was not judged.");
         else if (area(open) > 1) {
           const off = beyond(open, full);
           for (const side in off) if (off[side] > slack) {
             let top = it.e, n = off[side];
             for (let p = it.e; p && inside.has(p); p = up(p)) { const m = beyond(rect(p), w)[side]; if (m > 1 && names.has(p)) { top = p; n = Math.max(n, m); } }
             far(side, top, n);
           }
         }
         if (it.field || held) continue;
         // The nearest box around the words that they stick out of. What floats or is pulled out lies where it is meant to.
         let home, x = 0, y = 0, own = true;
         for (let p = block(it.e), wide = true, high = true; p; p = block(up(p)), own = false) {
           const s = css(p), c = inner.find((c) => c.e === p), o = beyond(r, rect(p));
           if (c && c.x) wide = false;
           if (c && c.y) high = false;
           x = wide ? Math.max(o.left, o.right) : 0;
           y = high ? Math.max(o.top, o.bottom) : 0;
           // The tail of a letter may hang over: a line that is set tight does that.
           if (x > 1 || y > (q.b - q.t) * 0.35) { home = p; break; }
           if (!inside.has(p) || p === root || (!wide && !high) || floats(s) || [s.marginTop, s.marginRight, s.marginBottom, s.marginLeft].some((m) => parseFloat(m) < 0)) break;
         }
         if (!home) continue;
         const b = rect(home), out = beyond(r, rect(root)), s = css(home), roll = inner.find((c) => c.sx || c.sy);
         const strips = [{ ...r, r: Math.min(r.r, b.l) }, { ...r, l: Math.max(r.l, b.r) }, { ...r, b: Math.min(r.b, b.t) }, { ...r, t: Math.max(r.t, b.b) }].filter((z) => area(z) > 0);
         const near = (e, z) => strips.some((t) => { const m = meet(t, z); return m.r - m.l > 2 && m.b - m.t > 2; }) && !holds(e, home) && !holds(home, e) && (!roll || holds(roll.e, e));
         // Words that run on over empty ground bother nobody, and neither does a page that is longer than its first screen.
         if (((fill(s) > 0 || s.borderRightWidth !== "0px") && (x > 1 || b.b - b.t < innerHeight * 0.9)) || (!roll && (out.left > 1 || out.right > 1 || (own && (out.top > 1 || out.bottom > 1))))
           || solid.some((z) => near(z.e, z.b) && !(z.b.l <= b.l && z.b.t <= b.t && z.b.r >= b.r && z.b.b >= b.b)) || items.some((z) => !z.field && !z.decor && z.rects.some((t) => near(z.e, t)))) {
           const f = spills.get(it.e) || { x: 0, y: 0, home };
           spills.set(it.e, { x: Math.max(f.x, x), y: Math.max(f.y, y), home });
           spoilt.add(it.e).add(home);
         }
       }
     }

     // The side the page scrolls to when it is too wide. There, anything that reaches out does it.
     const long = css(html).direction === "rtl" ? "left" : "right";
     if (a.wide > 1) {
       let least = Infinity;
       for (const [e, depth] of depths) {
         if (!inside.has(e) || depth >= least) continue;
         const { list, fixed } = chain(e), n = beyond(meet(rect(e), view(list)), windowBox(fixed))[long];
         if (n > 1 && n < 1e8) { least = depth; past[long] = { e, n }; }
       }
     }
     return { items, solid, inside, notes, doubts, spoilt, cut, spills, past, squashed };
   };

   const sheet = new CSSStyleSheet(), sheets = [...document.adoptedStyleSheets];
   // Layers that let clicks through are drawn all the same.
   sheet.replaceSync("*{pointer-events:auto!important}");
   const depths = [];
   try {
     document.adoptedStyleSheets = [...sheets, sheet];
     let lost = 0;
     for (const [q, depth] of a.list) {
       let e = document;
       try {
         for (const step of q.split(" >> ")) {
           if (/^nth=/.test(step)) throw 0;
           if (e !== document) e = e.shadowRoot;
           e = e.querySelector(step.replace(/^:scope > /, ""));
         }
         if (e) { if (!names.has(e)) names.set(e, q); depths.push([e, depth]); }
       } catch { lost++; }
     }
     const see = a.see.map((e) => sight(e)), faults = [];
     if (!a.root) return { see, faults, doubts: [], notes: [] };
     const root = sight(a.root, true);
     const p = inspect(a.root), { past } = p;
     const add = (kind, e, detail) => faults.push({ key: kind + "|" + called(e), detail });
     const b = rect(a.root), w = windowBox(chain(a.root).fixed);
     // Of the part itself every edge counts, not only what is written in it.
     if (root.share >= 0.02 && root.share < 0.98 && root.by === "the edge of the window") for (const [side, n] of [["left", w.l - b.l], ["right", b.r - w.r]]) if (n > 1 && !(past[side] && past[side].n >= n)) past[side] = { e: a.root, n };
     const wide = "the window, which is " + px(a.width) + " wide.";
     if (past.left && past.right && past.left.e === past.right.e) add("page-overflow", past.left.e, called(past.left.e) + " reaches " + px(past.left.n) + " past the left edge and " + px(past.right.n) + " past the right edge of " + wide);
     else {
       if (past.right) add("page-overflow", past.right.e, called(past.right.e) + " reaches " + px(past.right.n) + " past " + wide);
       if (past.left) add("page-overflow", past.left.e, called(past.left.e) + " reaches " + px(past.left.n) + " past the left edge of " + wide);
     }
     for (const side of ["top", "bottom"]) if (past[side] && !(root.share < 0.98)) {
       const say = called(past[side].e) + " reaches " + px(past[side].n) + " past the " + side + " of the window, and the page cannot be scrolled there.";
       if (a.acted && locked) p.doubts.add(say); else add("out-of-reach", past[side].e, say);
     }
     for (const [e, f] of p.cut) add("cut-off", e, "Content of " + called(e) + " is cut off by " + [f.x > 1 ? px(f.x) + " at the side" : "", f.y > 1 ? px(f.y) + " at the bottom" : ""].filter(Boolean).join(" and ") + ".");
     for (const [e, f] of p.spills) { const who = names.has(e) ? e : f.home; add("spills", who, "The text of " + called(who) + " runs " + (f.x > 1 ? px(f.x) + " out of its box." : px(f.y) + " out of its box at the top or bottom.")); }

     for (const z of p.squashed) add("squashed", z.e, z.say);

     // Words and controls that lie under something else of the part. A cut-off name was told already.
     let turns = 40;
     const told = new Set();
     for (const it of p.items) {
       if (it.decor || p.spoilt.has(it.e) || told.has(it.e) || /checkbox|radio/.test(it.e.type || "")) continue;
       const over = (e, z) => it.rects.some((q) => { const m = meet(q, z); return m.r - m.l > 3 && m.b - m.t > 3; }) && !p.spoilt.has(e) && !holds(e, it.e) && !holds(it.e, e);
       if (!p.solid.some((z) => over(z.e, z.b)) && !p.items.some((z) => !z.field && !z.decor && z.rects.some((t) => over(z.e, t)))) continue;
       if (turns-- <= 0) { p.doubts.add("Too much lies over each other to look at all of it."); break; }
       const c0 = rect(it.e), at = [];
       for (const q of it.rects.slice(0, 6)) for (let k = 0; k < 10; k++) for (const y of it.field ? [0.1, 0.3, 0.5, 0.7, 0.9] : [0.3, 0.7]) at.push([q.l - c0.l + ((q.r - q.l) * (k + 0.5)) / 10, q.t - c0.t + (q.b - q.t) * y]);
       const c = cover(it.e, at, !it.field);
       if (!c.by || !p.inside.has(c.by) || c.hid + c.unsure < (it.field ? 0.5 : 0.15)) continue;
       told.add(it.e);
       const say = called(c.by) + " lies over " + (it.field ? "" : "the words of ") + called(it.e);
       if (c.hid < c.unsure) p.notes.add(say + ". Whether it can be seen through was not measured.");
       else if (c.print) add("over", it.e, say + ", so neither can be read well.");
       // What a click opens may lie over the rest. Something that hides all of a text may be the next one in a pile.
       else if (a.acted) p.notes.add(say + " in this state. An open menu does that, and nothing is concluded from it.");
       else if (c.hid > 0.9 && !it.field) p.doubts.add(say + " and hides them. Whether that is meant is not known.");
       else add("over", it.e, say + " and hides " + Math.round(c.hid * 100) + "% of " + (it.field ? "it." : "them."));
     }
     if (lost) p.notes.add(lost + " elements could not be named, so a problem in one of them may be told without its place.");
     return { root, see, faults, doubts: [...p.doubts], notes: [...p.notes] };
   } finally {
     document.adoptedStyleSheets = sheets;
   }`,
) as (a: unknown) => Found;

const pct = (n: number): string => `${Math.round(n * 100)}%`;

/** Whether a person can get to see it, in one sentence. The same for the part, for "see" and for "keep". */
function judge(sel: string, r: Reach, acted: boolean): Omit<Check, "id"> {
  const past = r.by || "the edge of its box";
  if (r.veiled) return { verdict: "fail", detail: `${sel} cannot be seen: its style hides it and leaves it for screen readers only.` };
  // While a dialog is open the page behind it is often kept from scrolling.
  if (r.locked && acted) return { verdict: "unknown", detail: `${sel} lies outside the window, and in this state the page cannot be scrolled to it.` };
  if (r.share < 0.02) return { verdict: "fail", detail: `${sel} cannot be seen: it lies past ${past}${r.locked ? ", and the page cannot be scrolled" : ""}.` };
  if (r.share < 0.98 && !(r.picture && r.share >= 0.5 && r.by !== "the edge of the window")) return { verdict: "fail", detail: `Only ${pct(r.share)} of ${sel} can be seen: ${past} cuts it off.` };
  if (!r.points) return { verdict: "unknown", detail: `Whether something lies over ${sel} could not be measured: the page keeps it out of use, as an open dialog does.` };
  if (r.hid > r.limit) return { verdict: "fail", detail: r.hid >= 0.9 ? `${sel} is covered by ${r.over}.` : `${sel} is covered by ${r.over}: about ${pct(r.hid)} of it cannot be seen.` };
  if (r.hid + r.unsure > r.limit && r.unsure) return { verdict: "unknown", detail: `${sel} lies under ${r.over}. Whether that can be seen through could not be measured.` };
  if ((r.shorn ?? 0) > 0.2) return { verdict: "unknown", detail: `${sel} is cut to a shape, and part of it is not drawn. Whether that is meant is not known.` };
  return { verdict: "pass", detail: r.share < 0.98 ? `${sel} can be seen: its frame shows ${pct(r.share)} of the picture.` : `${sel} can be seen in full.` };
}

const EMPTY = new Function("el", "return !el.textContent.trim() && !el.querySelector('img,svg,canvas,video,button,input')") as (el: unknown) => boolean;

/** What a look is taken under, as far as it changes what an answer means. */
interface Under { state?: string; scenario?: string }
/** `cut`: what is wrong with a part to keep that is still there, by its selector. */
export interface Measured { checks: Check[]; boxes: Map<string, Rect>; notes: string[]; cut: Map<string, string> }

/** Where everything is that the part file names, one answer for each "see" entry, and one for the layout. */
export async function measure(s: CaptureSession, part: Component, shot: { elements: DomElement[]; truncated: boolean; overflowX: number }, width: number, at: Under = {}): Promise<Measured> {
  const checks: Check[] = [];
  const boxes = new Map<string, Rect>();
  const cut = new Map<string, string>();
  const see = Object.entries(part.play?.see ?? {});
  const acted = !!at.state || part.steps.length > 0;
  const target = await boxOf(s, part.target);
  if (!target.box) {
    // A list without items has no height. That is how it should be.
    const empty = at.scenario === "empty-list" && target.count === 1 && (await s.page.locator(part.target).evaluate(EMPTY));
    const detail = target.count > 1 ? `${part.target} matches ${target.count} elements, so it is not certain which part is meant.` : `${part.target} is ${target.count ? "not visible" : "not on the page"}.`;
    checks.push(empty ? { id: LAYOUT, verdict: "unknown", detail: `${part.target} is empty and takes no room. Name the box around it as the target to see what the page shows instead.` } : { id: LAYOUT, verdict: "fail", detail });
    for (const [id, sel] of see) checks.push({ id, verdict: "unknown", detail: `${sel} was not looked for, because the part was not found.` });
  }
  const named: { sel: string; box: Rect; id?: string }[] = [];
  for (const sel of part.keep) {
    const b = await boxOf(s, sel);
    if (b.box) named.push({ sel, box: b.box });
  }
  if (target.box) {
    boxes.set(part.target, target.box);
    for (const [id, sel] of see) {
      const b = await boxOf(s, sel);
      if (b.box) named.push({ sel, box: b.box, id });
      else checks.push({ id, verdict: "fail", detail: b.count > 1 ? `${sel} matches ${b.count} elements, not one.` : `${sel} is ${b.count ? "hidden" : "gone"}.` });
    }
  }
  const handle = (sel: string) => s.page.locator(sel).elementHandle();
  const found: Found = await s.page.evaluate(LOOK, { root: target.box ? await handle(part.target) : null, see: await Promise.all(named.map((n) => handle(n.sel))), list: shot.elements.map((e) => [e.selector, e.depth]), wide: shot.overflowX, width, acted });
  named.forEach(({ sel, box, id }, i) => {
    const r = found.see[i];
    const said = judge(sel, r, acted);
    if (id) checks.push({ id, ...said });
    // Something to keep that nobody can get to see is not there any more.
    const there = r.share >= 0.02 || (r.locked && acted);
    if (id || there) boxes.set(sel, box);
    if (!id && there && r.share < 0.98 && said.verdict === "fail") cut.set(sel, said.detail);
  });
  const { root, doubts, notes } = found;
  if (root) {
    const said = judge(part.target, root, acted);
    const wrong = root.share < 0.02 ? [] : found.faults;
    if (root.parked && !root.veiled) doubts.unshift(`${part.target} lies wholly outside the window, as a closed drawer does. Name the state that opens it to have it looked at.`);
    else if (said.verdict === "unknown") doubts.unshift(said.detail);
    // How far it reaches past the side of the window was said already.
    else if (said.verdict === "fail" && !wrong.some((w) => root.by === "the edge of the window" && w.key.startsWith("page-overflow"))) {
      if (root.share < 0.98) wrong.unshift({ key: `out-of-sight|${part.target}`, detail: said.detail });
      // What a click opens may lie over the part.
      else if (acted) notes.push(`${said.detail} An open menu or dialog does that, and nothing is concluded from it.`);
      else wrong.unshift({ key: `covered|${part.target}`, detail: said.detail });
    }
    for (const w of wrong.slice(0, 8)) checks.push({ id: `${LAYOUT}-${slug(w.key)}`, verdict: "fail", detail: w.detail });
    if (wrong.length > 8) notes.unshift(`${wrong.length - 8} more layout problems in one look are not listed.`);
    if (shot.truncated) doubts.push("Not every element was read, so a cut-off one can be missed.");
    if (!wrong.length) checks.push({ id: LAYOUT, verdict: doubts.length ? "unknown" : "pass", detail: doubts.shift() ?? "Nothing in the part is cut off or runs out of its box." });
  }
  return { checks, boxes, notes: [...notes, ...doubts].slice(0, 4), cut };
}
