// What every element of a page looks like in one state, and what differs between two such surveys.
//
// The snapshot used for design comparison leaves out hidden elements, border colours and three of the
// four corners. A change of look has to be checked against all of them, on every element: a colour set
// on a panel can reach the text in a field inside it, and a shared class can reach another panel.
import type { CaptureSession } from "../capture.js";
import { cleanPageText, InputError } from "../capture.js";
import { sha256 } from "../checks/baseline.js";
import type { Rect } from "../types.js";
import type { Field, FieldValues } from "./spec.js";
import type { Identity } from "./store.js";

/** Names of the compared values, in the order they are read. */
export const TRAITS = [
  "color", "background-color", "background-image", "background-clip",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-top", "border-right", "border-bottom", "border-left",
  "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius",
  "outline", "box-shadow", "text-shadow", "opacity", "visibility", "display", "position", "z-index", "transform", "filter",
  "pointer-events", "cursor", "clip-path", "overflow", "padding", "font-family", "font-size", "font-weight", "font-style",
  "line-height", "letter-spacing", "text-align", "text-decoration", "text-transform", "fill", "stroke", "::before", "::after", "::placeholder",
  "list-style", "background-position", "background-size", "background-repeat", "word-spacing", "text-indent", "text-stroke", "object-fit", "accent-color",
  // Last, so that a plan made before it was read can still be used.
  "animation",
] as const;
export type Trait = (typeof TRAITS)[number];

/** One element: where it is in the tree, its box, its looks and its content (hashed). */
export interface Row {
  /** Child numbers from the body down. Weak on its own, exact between two loads of one page. */
  p: string;
  tag: string;
  /** For messages. */
  label: string;
  box: [number, number, number, number];
  shown: boolean;
  /** Index into Survey.styles. */
  style: number;
  content: string;
  /** The same without ids and hidden values, which some pages make up anew on every load. */
  loose?: string;
  /** Cut off at the side and at the bottom, for a box that hides its overflow and does not scroll. */
  cut?: [number, number];
}

export interface Survey {
  rows: Row[];
  styles: string[][];
  truncated: boolean;
  /** How far the page reaches past the window, CSS px. */
  overflowX: number;
  /** Path of the target, and of each keep selector (undefined: not exactly one element). */
  target?: string;
  matches: number;
  keep: (string | undefined)[];
  mayInherit: string[];
  /** Paths of the parts that are not compared. */
  ignore: string[];
  /** Path of the element with the keyboard focus. */
  focus?: string;
}

export interface Contrast {
  p: string;
  label: string;
  what: "text" | "placeholder" | "focus ring" | "edge" | "fill" | "inside" | "icon";
  /** 24 px and more, or 18.66 px and bold. */
  large?: true;
  /** Undefined when a picture or gradient lies behind it. */
  ratio?: number;
  /** It lies on a solid gradient of the part's own: another ground behind that does not reach it. */
  own?: true;
  /** A button or link with words or an icon on it. */
  says?: true;
}

/** A box of text, an icon, a picture or a field. */
export interface Mark {
  p: string;
  label: string;
  /** What can be seen of it: cut to the boxes that hide what reaches past their edges. */
  box: Rect;
  kind: "text" | "icon" | "photo" | "field" | "drawing";
  /** Which box of its element it is, and how many there are. */
  n: number;
  of: number;
  /** It is cut off, scrolled away or under something else: its place shows other things. */
  covered?: true;
  /** Generated content beside other content: only the box of both is known. */
  rough?: true;
}

/** The target as it is now. */
export interface Target {
  fields: FieldValues;
  /** The computed colours and radii, readable or not, to compare with later. */
  identity: Omit<Identity, "name"> & { name: string };
  box: Rect;
  /** How far shadow and outline reach past the box. */
  reach: number;
  /** Whether it hides what reaches past its edges. */
  clips: boolean;
  shown: boolean;
  /** Boxes of text and controls inside, for the corner test. `own`: on a colour or picture that goes with it. */
  inner: { label: string; box: Rect; own?: true }[];
  /** Classes of the part that other parts use too: a rule for the class would change those as well. */
  shares: { name: string; with: string[] }[];
  contrast: Contrast[];
  /** Boxes of text, icons and pictures on or over the part, wherever they are in the tree. */
  marks: Mark[];
  /** Width of the widest border side. */
  border: number;
  /** Its background fills the window around it as well: the body of a page that has none on html. */
  canvas?: true;
  /** Why its colours are not seen as they are set. */
  faded?: string;
}

export interface Seen {
  survey: Survey;
  target?: Target;
  redact: Rect[];
  /** Boxes of the parts that are not compared. */
  ignore: Rect[];
  /** Parts painted over without being listed: private fields and texts that repeat what is in them. */
  covered: string[];
  /** Redaction selectors that match nothing. */
  unmatched: string[];
  /** Boxes of embedded frames. */
  frames: Rect[];
}

const MAX_ELEMENTS = 6000;

/** Longest id, class or tag name that is told. */
const MAX_NAME = 40;
// A page chooses its ids and classes, and a whole sentence fits in one. It is told as a selector writes
// it: up to the first space or quote, other signs with a backslash, and cut when it is long.
const NAMED = String.raw`((v) => {
  const cut = [...(/^[\p{L}\p{N}\p{M}!#-&(-\/:-@\[-_{-~]*/u.exec(v) || [""])[0]].slice(0, ${MAX_NAME}).join("");
  return cut.replace(/[^\p{L}\p{N}\p{M}_-]/gu, "\\$&") + (cut === v ? "" : "…");
})`;
/** An id, a class or a tag name of the page as it may be told. */
export const pageName = new Function(`return ${NAMED}`)() as (v: string) => string;

// Built from text, so the page side needs no DOM types and tsx adds no helpers to it.
const PAGE_SIDE = String.raw`(arg) => {
  const skip = new Set(["SCRIPT", "STYLE", "LINK", "TEMPLATE", "META", "NOSCRIPT", "TITLE", "BASE"]);
  const all = [], paths = new Map(), parentOf = new Map();
  let truncated = false;
  const walk = (node, path, up) => {
    let i = 0;
    for (const c of node.children) {
      if (skip.has(c.tagName)) continue;
      if (all.length >= arg.max) { truncated = true; return; }
      const p = path + "/" + i++;
      all.push(c); paths.set(c, p); parentOf.set(c, up);
      if (c.shadowRoot) walk(c.shadowRoot, p + "/s", c);
      walk(c, p, c);
    }
  };
  if (document.body) { all.push(document.body); paths.set(document.body, "b"); parentOf.set(document.body, document.documentElement); walk(document.body, "b", document.body); }
  const find = (sel) => all.filter((e) => e.matches(sel));
  const r2 = (n) => Math.round(n * 100) / 100;
  const boxOf = (e) => { const b = e.getBoundingClientRect(); return { x: r2(b.x), y: r2(b.y), width: r2(b.width), height: r2(b.height) }; };
  const seen = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && (typeof e.checkVisibility !== "function" || e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })); };
  const named = ${NAMED};
  const label = (e) => {
    const cls = typeof e.className === "string" ? e.className.split(/[ \t\n\f\r]+/).filter(Boolean).slice(0, 2) : [];
    // A piece of an icon has no name anyone knows. The icon does.
    if (e.ownerSVGElement && !e.id) return label(e.ownerSVGElement);
    return [e.id ? "#" + named(e.id) : "", ...cls.map((c) => "." + named(c))].reduce((s, x) => (s.length + x.length > 100 ? s : s + x), named(e.tagName.toLowerCase()));
  };
  const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const known = new Map();
  const rgba = (css) => {
    if (known.has(css)) return known.get(css);
    const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(css);
    let v;
    if (m) v = [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
    else if (ctx && CSS.supports("color", css)) {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      v = [d[0], d[1], d[2], Math.round(d[3] / 2.55) / 100];
    }
    known.set(css, v);
    return v;
  };
  const hex = (c) => "#" + c.slice(0, 3).map((n) => n.toString(16).padStart(2, "0")).join("");
  const over = (a, b) => [0, 1, 2].map((i) => Math.round(a[i] * a[3] + b[i] * (1 - a[3]))).concat(1);
  const light = (c) => { const f = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return r2((x + 0.05) / (y + 0.05)); };
  const base = matchMedia("(prefers-color-scheme: dark)").matches && /dark/.test(getComputedStyle(document.documentElement).colorScheme) ? [18, 18, 18, 1] : [255, 255, 255, 1];
  // What lies behind an element, as one colour. Undefined when a picture or gradient is part of it.
  const behind = new Map();
  // Where an element is drawn: slotted content lies on the shadow tree around its slot.
  const drawnIn = (e) => e.assignedSlot || parentOf.get(e);
  const ground = (e) => {
    if (!e) return base;
    if (behind.has(e)) return behind.get(e);
    const s = getComputedStyle(e);
    const c = rgba(s.backgroundColor);
    let v;
    if (s.backgroundImage !== "none") v = undefined;
    else if (c && c[3] === 1) v = c;
    else { const under = ground(e === document.documentElement ? null : drawnIn(e)); v = under && c ? over(c, under) : under; }
    behind.set(e, v);
    return v;
  };
  const side = (s, n) => { const w = s.getPropertyValue("border-" + n + "-width"), k = s.getPropertyValue("border-" + n + "-style"); return parseFloat(w) > 0 && k !== "none" && k !== "hidden" ? w + " " + k : ""; };
  const outline = (s) => (parseFloat(s.outlineWidth) > 0 && s.outlineStyle !== "none" ? [s.outlineWidth, s.outlineStyle, s.outlineColor, s.outlineOffset].join(" ") : "");
  const pseudo = (e, which) => {
    const s = getComputedStyle(e, which);
    if (which !== "::placeholder" && (s.content === "none" || s.content === "normal" || s.content === "")) return "";
    const keys = which === "::placeholder" ? ["color", "opacity", "fontSize"] : ["content", "color", "backgroundColor", "backgroundImage", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "borderTopWidth", "borderRadius", "boxShadow", "opacity", "display", "width", "height", "transform", "position"];
    return keys.map((k) => (k === "content" ? clean(s[k]) : s[k])).join("|");
  };
  // What is private is not read, not even as a hash: a number of four digits is found from its hash
  // by trying them all.
  const kept = globalThis[Symbol.for("design-inspector.secret")], held = kept.values(), every = truncated ? kept.all() : all, secret = every.filter((e) => kept.is(e, held));
  const hush = new Set(secret), told = every.filter((e) => kept.says(e, held));
  // A hidden field that is private only for its value: a token made up on every load can look like the number of a card in one of them.
  const byValue = new Set(all.filter((e) => e.localName === "input" && e.type === "hidden" && hush.has(e) && !arg.redact.some((s) => e.matches(s))));
  for (const e of all) if (hush.has(parentOf.get(e)) || held.slots.has(e) || arg.redact.some((s) => e.matches(s))) hush.add(e);
  // Of a text that repeats what a private field holds, only that is left out. The rest is compared.
  const clean = (v) => kept.cut(v, held);
  // What an animation does is in its @keyframes. Tools write a new name for it whenever its file changes,
  // so its steps are read as well: they tell whether it is still the same one.
  const steps = new Map();
  const stepsIn = (root) => {
    if (steps.has(root)) return steps.get(root);
    const found = new Map(), read = (list) => { for (const r of list) { if (r instanceof CSSKeyframesRule) found.set(r.name, (found.get(r.name) || "") + r.cssText.slice(r.cssText.indexOf("{"))); else if (r.styleSheet) sheet(r.styleSheet); else if (r.cssRules && !(r instanceof CSSStyleRule)) read(r.cssRules); } };
    // A style sheet from another server cannot be read. The name has to do then.
    const sheet = (s) => { try { read(s.cssRules); } catch (_) {} };
    steps.set(root, found);
    for (const s of [...(root.styleSheets || []), ...(root.adoptedStyleSheets || [])]) sheet(s);
    return found;
  };
  // Endless animations are taken off before the picture, so only the styles tell of them.
  const parts = (v) => (v || "").split(/, (?![^(]*\))/);
  const motion = (e, s) => {
    if (!s.animationName || s.animationName === "none") return [];
    const nth = (k, i) => { const l = parts(s[k]); return l[i % l.length]; };
    return parts(s.animationName).flatMap((n, i) => {
      if (n === "none") return [];
      const name = n.replace(/^"|"$/g, "").replace(/\\(.)/g, "$1"), text = [e.shadowRoot, e.getRootNode(), document].filter(Boolean).map((r) => stepsIn(r).get(name)).find((x) => x !== undefined);
      const usual = [["animationIterationCount", "1"], ["animationTimingFunction", "ease"], ["animationDelay", "0s"], ["animationDirection", "normal"], ["animationFillMode", "none"], ["animationPlayState", "running"], ["animationComposition", "replace"], ["animationTimeline", "auto"], ["animationRangeStart", "normal"], ["animationRangeEnd", "normal"]];
      return [[named(name) + (text === undefined ? "" : "{" + JSON.stringify(text) + "}"), nth("animationDuration", i), ...usual.map(([k, v]) => [nth(k, i), v]).filter(([x, v]) => x && x !== v).map(([x]) => x)].join(" ")];
    });
  };
  const moves = (e, s) => [...motion(e, s), ...["::before", "::after"].flatMap((w) => { const q = getComputedStyle(e, w); return !q.content || q.content === "none" || q.content === "normal" ? [] : motion(e, q).map((m) => w + " " + m); })].join(" & ");
  const styles = [], index = new Map();
  const sides = ["top", "right", "bottom", "left"], corners = ["top-left", "top-right", "bottom-right", "bottom-left"];
  const attrs = ["role", "type", "tabindex", "href", "name", "for", "placeholder", "disabled", "readonly", "hidden", "open", "contenteditable", "src", "alt", "title", "onclick", "inert", "action", "method", "enctype", "target", "formaction", "formmethod", "required", "maxlength", "minlength", "pattern", "min", "max", "step", "autocomplete", "multiple", "accept", "draggable", "popover", "popovertarget", "download", "form", "novalidate", "formnovalidate", "list", "inputmode", "srcset", "command", "commandfor"];
  const styleOf = (e, s) => {
    const b = sides.map((n) => side(s, n));
    const svg = e instanceof SVGElement, field = e.tagName === "INPUT" || e.tagName === "TEXTAREA";
    const v = [
      s.color, s.backgroundColor, s.backgroundImage, s.backgroundClip,
      ...sides.map((n, i) => (b[i] ? s.getPropertyValue("border-" + n + "-color") : "")), ...b,
      ...corners.map((c) => s.getPropertyValue("border-" + c + "-radius")),
      outline(s), s.boxShadow, s.textShadow, s.opacity, s.visibility, s.display, s.position, s.zIndex, s.transform, s.filter,
      s.pointerEvents, s.cursor, s.clipPath, s.overflowX + " " + s.overflowY, s.padding, s.fontFamily, s.fontSize, s.fontWeight, s.fontStyle,
      s.lineHeight, s.letterSpacing, s.textAlign, s.textDecorationLine === "none" ? "" : [s.textDecorationLine, s.textDecorationStyle, s.textDecorationColor].join(" "), s.textTransform,
      svg ? s.fill : "", svg ? s.stroke : "", hush.has(e) ? "" : pseudo(e, "::before"), hush.has(e) ? "" : pseudo(e, "::after"), field ? pseudo(e, "::placeholder") : "",
      s.display === "list-item" ? [s.listStyleType, s.listStyleImage, s.listStylePosition].join(" ") : "", ...(s.backgroundImage === "none" ? ["", "", ""] : [s.backgroundPosition, s.backgroundSize, s.backgroundRepeat]),
      s.wordSpacing, s.textIndent, parseFloat(s.webkitTextStrokeWidth) > 0 ? s.webkitTextStrokeWidth + " " + s.webkitTextStrokeColor : "", /^(IMG|VIDEO|CANVAS)$/.test(e.tagName) ? s.objectFit + " " + s.objectPosition : "",
      s.accentColor === "auto" ? "" : s.accentColor, moves(e, s),
    ];
    const key = v.join("\u0001");
    if (!index.has(key)) { index.set(key, styles.length); styles.push(v); }
    return index.get(key);
  };
  const idPlace = new Map(all.filter((e) => e.id).map((e) => [e.id, "@" + paths.get(e)]));
  const refs = /^(for|href|form|list|popovertarget|commandfor|aria-(labelledby|describedby|controls|owns|activedescendant|details|errormessage|flowto))$/;
  const place = (v) => v.split(/(\s+|#)/).map((x) => idPlace.get(x) || x).join("");
  const ownText = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).filter(Boolean).join(" ");
  const rows = all.map((e) => {
    const s = getComputedStyle(e), b = boxOf(e);
    const listed = [...e.attributes].filter((a) => a.name.startsWith("aria-") || a.name.startsWith("on") || attrs.includes(a.name));
    const aria = listed.map((a) => a.name + "=" + a.value).sort(), loosely = listed.map((a) => a.name + "=" + (refs.test(a.name) ? place(a.value) : a.value)).sort();
    const rest = [e.checked === true ? "checked" : "", e.disabled === true ? "disabled" : ""], value = "value" in e && e.type !== "password" ? String(e.value) : "";
    const quiet = hush.has(e), names = listed.map((a) => a.name).sort();
    const row = {
      p: paths.get(e), tag: e.tagName.toLowerCase(), label: label(e), box: [b.x, b.y, b.width, b.height], shown: seen(e), style: styleOf(e, s),
      content: quiet ? ["private", ...names].join("\u0001") : [e.id, ownText(e), value, ...rest, ...aria].map(clean).join("\u0001"), // Without the value of a hidden field nothing of it is private: read alike in every load.
      loose: quiet && !(byValue.has(e) && !hush.has(parentOf.get(e)) && !held.slots.has(e)) ? ["private", ...names].join("\u0001") : [ownText(e), e.type === "hidden" ? "" : value, ...rest, ...loosely].map(clean).join("\u0001"),
    };
    const clips = (o) => o === "hidden" || o === "clip";
    if ((clips(s.overflowX) || clips(s.overflowY)) && s.textOverflow !== "ellipsis" && e !== document.body) {
      const x = clips(s.overflowX) ? e.scrollWidth - e.clientWidth : 0, y = clips(s.overflowY) ? e.scrollHeight - e.clientHeight : 0;
      if (x > 1 || y > 1) row.cut = [x > 1 ? x : 0, y > 1 ? y : 0];
    }
    return row;
  });
  const one = (sel) => { const m = find(sel); return m.length === 1 ? paths.get(m[0]) : undefined; };
  const hits = find(arg.target);
  const active = (() => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a && a !== document.body ? a : null; })();
  const survey = {
    rows, styles, truncated, overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    matches: hits.length, target: hits.length === 1 ? paths.get(hits[0]) : undefined, keep: arg.keep.map(one), mayInherit: arg.mayInherit.flatMap((s) => find(s).map((e) => paths.get(e))), ignore: arg.ignore.flatMap((s) => find(s).map((e) => paths.get(e))),
    focus: active ? paths.get(active) : undefined,
  };
  const textBoxes = (e) => { const range = document.createRange(); return [...e.childNodes].flatMap((n) => { if (n.nodeType !== 3 || !n.data.trim()) return []; range.selectNodeContents(n); return [...range.getClientRects()]; }); };
  // What is left of a box after everything around it that hides or scrolls what reaches past its edge.
  const cutTo = (e, m, self) => {
    let [l, u, r, d] = [m.x, m.y, m.x + m.width, m.y + m.height], place = "static";
    for (let x = e; x && x !== document.documentElement && x !== document.body; x = drawnIn(x)) {
      const q = getComputedStyle(x), holds = q.position !== "static" || q.transform !== "none" || q.filter !== "none";
      if (x !== e && (place === "fixed" ? q.transform === "none" && q.filter === "none" : place === "absolute" && !holds)) continue;
      if ((x !== e || self) && q.display !== "inline" && q.display !== "contents") {
        const b = x.getBoundingClientRect();
        if (q.overflowX !== "visible") { l = Math.max(l, b.left + x.clientLeft); r = Math.min(r, b.right - parseFloat(q.borderRightWidth)); }
        if (q.overflowY !== "visible") { u = Math.max(u, b.top + x.clientTop); d = Math.min(d, b.bottom - parseFloat(q.borderBottomWidth)); }
      }
      // An open dialog or popover is drawn above the page, whatever is around it.
      if (x.matches(":modal, :popover-open")) break;
      place = q.position === "sticky" || q.position === "relative" ? "static" : q.position;
    }
    return new DOMRect(l, u, Math.max(0, r - l), Math.max(0, d - u));
  };
  // Where a placed ::before or ::after is, from its computed distances to the box it is placed in. Good
  // enough for what is only left out of a comparison.
  const placed = (x, q) => {
    let at = x;
    if (/absolute|fixed/.test(q.position)) while (at && getComputedStyle(at).position === "static" && getComputedStyle(at).transform === "none") at = drawnIn(at);
    if (q.position === "fixed") at = null;
    const b = at ? at.getBoundingClientRect() : new DOMRect(0, 0, innerWidth, innerHeight), n = (v) => parseFloat(v) || 0;
    if (!/absolute|fixed/.test(q.position) || q.left === "auto" || q.top === "auto") return b;
    const m = q.transform === "none" ? { e: 0, f: 0 } : new DOMMatrix(q.transform), more = q.boxSizing === "border-box" ? [0, 0] : [n(q.paddingLeft) + n(q.paddingRight) + n(q.borderLeftWidth) + n(q.borderRightWidth), n(q.paddingTop) + n(q.paddingBottom) + n(q.borderTopWidth) + n(q.borderBottomWidth)];
    return new DOMRect(b.x + (at ? at.clientLeft : 0) + n(q.left) + n(q.marginLeft) + m.e, b.y + (at ? at.clientTop : 0) + n(q.top) + n(q.marginTop) + m.f, n(q.width) + more[0], n(q.height) + more[1]);
  };
  // A part to paint over is as large as all of it that shows: text that runs out of its box and shadow
  // trees too, but nothing that is scrolled away or cut off, or what lies beside it would be covered.
  // Where generated content is placed cannot be read for certain, so in a private part a placed one covers the window.
  const whole = (hidden, loosely) => (e) => {
    const root = paths.get(e), list = [];
    for (const x of all) {
      if (x !== e && !paths.get(x).startsWith(root + "/")) continue;
      const b = x.getBoundingClientRect(), field = /^(INPUT|TEXTAREA|SELECT)$/.test(x.tagName), xs = getComputedStyle(x);
      // A field draws no generated content.
      const loose = hidden || field ? [] : ["::before", "::after"].map((w) => getComputedStyle(x, w)).filter((q) => !["none", "normal", ""].includes(q.content) && (/absolute|fixed/.test(q.position) || q.transform !== "none" || q.float !== "none"));
      list.push(cutTo(x, b, false), ...textBoxes(x).map((m) => cutTo(x, m, true)));
      if ((b.width > 0 || b.height > 0) && !field) list.push(cutTo(x, new DOMRect(b.x, b.y, xs.overflowX === "visible" ? Math.max(b.width, x.scrollWidth || 0) : b.width, xs.overflowY === "visible" ? Math.max(b.height, x.scrollHeight || 0) : b.height), false));
      if (seen(x)) for (const q of loose) list.push(loosely ? cutTo(x, placed(x, q), false) : new DOMRect(0, 0, innerWidth, innerHeight));
    }
    for (let i = list.length - 1; i >= 0; i--) if (!(list[i].width > 0 && list[i].height > 0)) list.splice(i, 1);
    if (!list.length) return [];
    const x = Math.min(...list.map((b) => b.left)), y = Math.min(...list.map((b) => b.top));
    return [{ x: x - 1, y: y - 1, width: Math.max(...list.map((b) => b.right)) - x + 2, height: Math.max(...list.map((b) => b.bottom)) - y + 2 }];
  };
  const out = { survey, redact: [...arg.redact.flatMap((s) => find(s)).flatMap(whole(arg.hidden)), ...secret.flatMap(whole(false)), ...told.flatMap((e) => textBoxes(e).map((b) => ({ x: b.x - 3, y: b.y - 3, width: b.width + 6, height: b.height + 6 })))], covered: [...new Set([...secret, ...told].filter(seen).map(label))].slice(0, 12), ignore: arg.ignore.flatMap((s) => find(s)).flatMap(whole(false, true)), unmatched: arg.redact.filter((s) => !find(s).length), frames: find("iframe, frame, object, embed").map(boxOf).filter((b) => b.width > 0 && b.height > 0) };
  if (hits.length !== 1) return out;
  const t = hits[0], s = getComputedStyle(t);
  // The canvas above holds sRGB only and clips what lies outside it. On a wider one such a colour
  // differs from what was read, by more than rounding does.
  let wide;
  const clipped = (css, c) => {
    if (/^rgba?\(/.test(css)) return false;
    wide ||= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { colorSpace: "display-p3", willReadFrequently: true });
    const read = (v) => { wide.clearRect(0, 0, 1, 1); wide.fillStyle = v; wide.fillRect(0, 0, 1, 1); return wide.getImageData(0, 0, 1, 1, { colorSpace: "display-p3" }).data; };
    const [is, got] = [read(css), read(hex(c))];
    return [0, 1, 2].some((i) => Math.abs(is[i] - got[i]) > 2);
  };
  const colour = (css) => { const c = rgba(css); return !c ? { no: "its colour could not be read" } : c[3] < 1 ? { no: c[3] === 0 ? "it is fully see-through" : "it is partly see-through" } : clipped(css, c) ? { no: "it lies outside the sRGB colours" } : { value: hex(c) }; };
  const fields = {
    "background-color": s.backgroundImage !== "none" ? { no: "a picture or gradient covers it" } : s.backgroundClip === "text" ? { no: "it only fills the letters" } : colour(s.backgroundColor),
    color: colour(s.color),
  };
  for (const n of sides) {
    const kind = s.getPropertyValue("border-" + n + "-style");
    fields["border-" + n + "-color"] = !side(s, n) ? { no: "there is no border on that side" } : s.borderImageSource !== "none" ? { no: "a picture is used as the border" } : /groove|ridge|inset|outset/.test(kind) ? { no: "a " + kind + " border shows its colour in shades" } : colour(s.getPropertyValue("border-" + n + "-color"));
  }
  for (const c of corners) {
    const v = s.getPropertyValue("border-" + c + "-radius");
    const m = /^([\d.]+(?:e\+?\d+)?)px$/.exec(v);
    fields["border-" + c + "-radius"] = !m ? { no: /%/.test(v) ? "it is a share of the size, not a length" : "its two halves differ" } : +m[1] > 4096 ? { no: "it stands for a fully round end, not for a length" } : { value: r2(+m[1]) };
  }
  const roles = { A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", IMG: "img", UL: "list", OL: "list", LI: "listitem", NAV: "navigation", MAIN: "main", ASIDE: "complementary", FORM: "form", TABLE: "table", DIALOG: "dialog", HEADER: "banner", FOOTER: "contentinfo", H1: "heading", H2: "heading", H3: "heading", H4: "heading" };
  const roleOf = (e) => e.getAttribute("role") || (e.tagName === "INPUT" ? "input-" + e.type : roles[e.tagName] || "");
  const inside = all.filter((e) => e !== t && paths.get(e).startsWith(paths.get(t) + "/"));
  const around = [];
  for (let e = parentOf.get(t); e && e !== document.documentElement && around.length < 8; e = parentOf.get(e)) around.push((e.tagName.toLowerCase() + (e.id ? "#" + e.id : "")).slice(0, 80));
  const control = (e) => /^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(e.tagName) || (e.tagName === "A" && e.hasAttribute("href")) || ["button", "checkbox", "switch", "tab", "option", "radio", "menuitem"].includes(e.getAttribute("role") || "");
  const shadows = [...s.boxShadow.replace(/rgba?\([^)]*\)|color\([^)]*\)|oklch\([^)]*\)/g, "").split(",")].filter((x) => !/inset/.test(x)).map((x) => { const [a = 0, b = 0, blur = 0, spread = 0] = (x.match(/-?[\d.]+px/g) || []).map(parseFloat); return Math.max(Math.abs(a), Math.abs(b)) + blur + spread; });
  // A shadow or blur made by a filter, on the part or on anything around it, follows its outline as well.
  const filtered = [];
  for (let e = t; e && e !== document.documentElement; e = drawnIn(e)) for (const m of getComputedStyle(e).filter.matchAll(/(drop-shadow|blur)\(((?:[^()]|\([^)]*\))*)\)/g)) { const n = (m[2].replace(/[a-z-]+\([^)]*\)/g, "").match(/-?[\d.]+px/g) || []).map(parseFloat); filtered.push(m[1] === "blur" ? 3 * (n[0] || 0) : Math.max(Math.abs(n[0] || 0), Math.abs(n[1] || 0)) + 3 * (n[2] || 0)); }
  const contrast = [], inner = [], marks = [];
  // How much of an element is left after its own opacity and that of everything around it.
  const strength = (e) => { let o = 1; for (let x = e; x && x !== document.documentElement; x = drawnIn(x)) o *= +getComputedStyle(x).opacity; return o; };
  const ink = (e, css, own = 1) => { const c = rgba(css); return c && [c[0], c[1], c[2], c[3] * strength(e) * own]; };
  // Whether an element is written on a gradient without a clear spot, on itself or around it in the part.
  const solid = (s) => s.backgroundImage !== "none" && s.backgroundClip !== "text" && (/rgba?\([^)]*\)$/.test(s.backgroundColor) && (rgba(s.backgroundColor) || [0, 0, 0, 0])[3] === 1 || (!/url\(|image-set|element\(|rgba\(| \/ |transparent/.test(s.backgroundImage) && /gradient\(/.test(s.backgroundImage) && s.backgroundRepeat === "repeat"));
  const onOwn = (e) => { for (let x = e; x; x = drawnIn(x)) { const q = getComputedStyle(x), c = rgba(q.backgroundColor); if (solid(q)) return true; if (q.backgroundImage !== "none" || x === t) return false; if (c && c[3] === 1) return false; } return false; };
  // Generated content that shows something. An empty one only clears a float.
  const drawnBy = (e) => ["::before", "::after"].flatMap((w) => { const q = getComputedStyle(e, w); if (["none", "normal", ""].includes(q.content) || q.display === "none") return []; const c = rgba(q.backgroundColor), text = q.content !== '""'; return text || (c && c[3] > 0) || q.backgroundImage !== "none" || parseFloat(q.borderTopWidth) > 0 || parseFloat(q.borderBottomWidth) > 0 ? [{ w, q, text, back: c }] : []; });
  // What hangs out of the part, such as a caption under a card, lies on what is behind the part.
  const edge = t.getBoundingClientRect();
  const apartFrom = (b) => b.width > 0 && b.height > 0 && (b.right <= edge.left || b.left >= edge.right || b.bottom <= edge.top || b.top >= edge.bottom);
  const hangs = (e) => { const b = e.getBoundingClientRect(), c = e !== t && apartFrom(b) && cutTo(e, b, false); return !!c && c.width > 0 && c.height > 0; };
  const beside = (e) => {
    if (!e || e === t) return ground(e ? drawnIn(e) : null);
    const s = getComputedStyle(e), c = rgba(s.backgroundColor);
    if (s.backgroundImage !== "none") return undefined;
    if (c && c[3] === 1) return c;
    const under = beside(drawnIn(e));
    return under && c ? over(c, under) : under;
  };
  // Whether it lies on something of its own inside the part, or only on the part.
  const mat = (e) => { for (let x = e; x && x !== t; x = drawnIn(x)) { const q = getComputedStyle(x), c = rgba(q.backgroundColor); if (/^(IMG|CANVAS|VIDEO)$/.test(x.tagName) || q.backgroundImage !== "none" || (c && c[3] >= 0.5)) return { own: true }; } return {}; };
  // Left of the page or above it, where nobody can scroll: words for screen readers.
  const away = (e) => { const l = textBoxes(e); return l.length > 0 && l.every((b) => b.right + scrollX <= 0 || b.bottom + scrollY <= 0); };
  const focusOf = new Set();
  for (let e = active; e && e !== t; e = parentOf.get(e)) focusOf.add(e);
  // A closed panel has no height of its own, and the words in it are there to be read once it opens.
  const folded = (e) => ownText(e) && (typeof e.checkVisibility !== "function" || e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) && textBoxes(e).some((b) => b.width > 1 && b.height > 1);
  for (const e of [t, ...inside]) {
    if (!seen(e) && !folded(e)) continue;
    const es = getComputedStyle(e), out1 = hangs(e), bg = out1 ? beside(e) : ground(e), name = label(e), p = paths.get(e);
    const big = (q) => (parseFloat(q.fontSize) >= 24 || (parseFloat(q.fontSize) >= 18.66 && +q.fontWeight >= 700) ? { large: true } : {});
    const put = (what, fg, on, at = p, q = es) => contrast.push({ p: at, label: name, what, ...big(q), ...(fg && on ? { ratio: ratio(fg[3] === 1 ? fg : over(fg, on), on) } : onOwn(e) ? { own: true } : {}) });
    const field = e.tagName === "INPUT" || e.tagName === "TEXTAREA";
    // The browser writes something into these without a text node or a value: the chosen option, "mm/dd/yyyy".
    if (e.tagName === "SELECT" || (field && !e.value && /^(date|time|month|week|datetime-local)$/.test(e.type))) put("text", ink(e, es.webkitTextFillColor), bg);
    else if (field && !/^(checkbox|radio|range|color|file|image|hidden)$/.test(e.type)) {
      if (e.value) put("text", ink(e, es.webkitTextFillColor), bg);
      else if (e.placeholder) { const q = getComputedStyle(e, "::placeholder"); put("placeholder", ink(e, q.webkitTextFillColor, +q.opacity), bg); }
    } else if (ownText(e) && !(es.clip === "rect(0px, 0px, 0px, 0px)" || (e.offsetWidth <= 1 && e.offsetHeight <= 1) || away(e))) {
      put("text", ink(e, e instanceof SVGElement ? es.fill : es.webkitTextFillColor), bg);
      for (const b of textBoxes(e)) if (inner.length < 400) inner.push({ ...mat(e), label: name, box: { x: b.x, y: b.y, width: b.width, height: b.height } });
    }
    for (const { w, q, text, back } of drawnBy(e)) if (text) put("text", ink(e, q.webkitTextFillColor, +q.opacity), q.backgroundImage !== "none" ? undefined : bg && back && back[3] > 0 ? over(back, bg) : bg, p + w, q);
    const under = out1 ? beside(drawnIn(e)) : ground(drawnIn(e));
    // An icon is as clear as its clearest line. A larger drawing is judged by its pixels alone.
    if (e.tagName === "svg" && under) {
      const b = e.getBoundingClientRect(), lines = [];
      if (b.width >= 8 && b.width <= 64 && b.height >= 8 && b.height <= 64) for (const x of e.querySelectorAll("*")) {
        if (!(x instanceof SVGGeometryElement) || x.closest("defs, clipPath, mask, symbol, pattern")) continue;
        const q = getComputedStyle(x);
        for (const [css, own] of [[q.fill, +q.fillOpacity], [parseFloat(q.strokeWidth) > 0 ? q.stroke : "none", +q.strokeOpacity]]) { const c = css === "none" ? null : ink(x, css, own); if (c && c[3] > 0) lines.push(ratio(over(c, under), under)); }
      }
      if (lines.length) contrast.push({ p, label: name, what: "icon", ratio: Math.max(...lines) });
    }
    // The ring can be on the element or on a box around it (:focus-within). A negative offset draws it on the element itself.
    const ringOf = active && (e === active || (e !== t && focusOf.has(e)));
    if (ringOf && parseFloat(es.outlineWidth) > 0 && es.outlineStyle !== "none") {
      const on = parseFloat(es.outlineOffset) <= -parseFloat(es.outlineWidth) ? bg : under;
      let ring = rgba(es.outlineColor);
      // The browser's own ring (outline: auto) has a second line beside its colour, white, or nearly black in a
      // dark colour scheme. It is seen when either of the two stands out from what lies behind it.
      if (es.outlineStyle === "auto" && ring && ring[3] > 0 && on) {
        const dark = /dark/.test(es.colorScheme) && (!/light/.test(es.colorScheme) || matchMedia("(prefers-color-scheme: dark)").matches);
        const second = dark ? [16, 16, 16, 1] : [255, 255, 255, 1];
        if (ratio(second, on) > ratio(over(ring, on), on)) ring = second;
      }
      put("focus ring", ring, on);
    }
    else if (ringOf && under) {
      // A ring drawn as a shadow. The layer that stands out most counts.
      const rings = (es.boxShadow.match(/[a-z]+\([^)]*\) 0px 0px 0px [\d.]+px(?! inset)/g) || []).filter((x) => !/ 0px$/.test(x)).map((x) => rgba(x.replace(/\) .*/, ")"))).filter((c) => c && c[3] > 0).map((c) => over(c, under));
      if (rings.length) put("focus ring", rings.sort((a, b) => ratio(b, under) - ratio(a, under))[0], under);
    }
    // A slider or a tick box is drawn by the browser, not with its background: only the picture shows it.
    // How a colour differs from another, as a ratio: two colours of one brightness can still be told apart.
    const differ = (a, b) => { const d = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]); return Math.max(ratio(a, b), d >= 150 ? 1.5 : d >= 90 ? 1.2 : 1); };
    // An empty box that is only its colour: the filled part of a bar, a column of a chart, a dot. There
    // is nothing else to know it by once it has the colour of what lies behind it.
    if (e !== t && e instanceof HTMLElement && !e.childElementCount && !e.shadowRoot && !ownText(e) && !/^(INPUT|TEXTAREA|SELECT|IMG|VIDEO|CANVAS|IFRAME|OBJECT|EMBED|PROGRESS|METER)$/.test(e.tagName) && under && bg && es.backgroundImage === "none") {
      // One with a line around it is still known by that, but not whether it is filled.
      const alone = es.boxShadow === "none" && !outline(es) && !sides.some((n) => side(es, n)) && !drawnBy(e).length;
      const c = rgba(es.backgroundColor), b = e.getBoundingClientRect(), on = c && c[3] > 0 ? over([c[0], c[1], c[2], c[3] * strength(e)], under) : undefined;
      if (on && b.width >= 3 && b.height >= 3) {
        contrast.push({ p, label: name, what: alone ? "fill" : "inside", ratio: differ(on, under) });
        if (b.width <= 64 && b.height <= 64) { const cut = parseFloat(es.borderTopLeftRadius) > 0 ? 0.15 : 0.05; inner.push({ ...mat(e), label: name, box: { x: b.x + b.width * cut, y: b.y + b.height * cut, width: b.width * (1 - 2 * cut), height: b.height * (1 - 2 * cut) } }); }
      }
    }
    if (e instanceof SVGGeometryElement && e.ownerSVGElement && under && es.fill !== "none" && es.stroke !== "none" && parseFloat(es.strokeWidth) > 0) {
      const c = rgba(es.fill), b = e.getBoundingClientRect(), [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      const lies = [...e.ownerSVGElement.querySelectorAll("*")].some((o) => o !== e && o instanceof SVGGeometryElement && (o.compareDocumentPosition(e) & 4) && getComputedStyle(o).fill !== "none" && (() => { const m = o.getBoundingClientRect(); return x > m.left && x < m.right && y > m.top && y < m.bottom; })());
      if (c && c[3] === 1 && !lies && b.width >= 6 && b.height >= 6) contrast.push({ p, label: name, what: "inside", ratio: differ(c, under) });
    }
    if (e !== t && /^(IMG|CANVAS|svg)$/.test(e.tagName)) { const b = e.getBoundingClientRect(); if (b.width <= 64 && b.height <= 64) inner.push({ ...mat(e), label: name, box: { x: b.x + b.width * 0.12, y: b.y + b.height * 0.12, width: b.width * 0.76, height: b.height * 0.76 } }); }
    const native = e.tagName === "INPUT" && /^(checkbox|radio|range|color)$/.test(e.type) && es.appearance !== "none";
    if (e !== t && control(e)) {
      // A corner cuts into what a control shows. A row without a look of its own shows its words and
      // icons, which are listed by themselves; one that fills the corner of the part is rounded with it.
      const eb = boxOf(e), tb0 = boxOf(t), lined = sides.filter((n) => side(es, n)).length === 4 || outline(es) !== "", filled = under && bg && ratio(bg, under) > 1.02;
      const w = (n) => (side(s, n) ? parseFloat(s.getPropertyValue("border-" + n + "-width")) : 0);
      const flush = [eb.x - tb0.x - w("left"), tb0.x + tb0.width - w("right") - eb.x - eb.width].some((d) => d < 1.5) && [eb.y - tb0.y - w("top"), tb0.y + tb0.height - w("bottom") - eb.y - eb.height].some((d) => d < 1.5);
      if (native || (flush ? lined : lined || filled || sides.some((n) => side(es, n)) || es.boxShadow !== "none" || es.backgroundImage !== "none")) inner.push({ ...mat(e), label: name, box: eb });
      else if (field || e.tagName === "SELECT") inner.push({ ...mat(e), label: name, box: { x: eb.x + parseFloat(es.paddingLeft), y: eb.y + parseFloat(es.paddingTop), width: Math.max(0, eb.width - parseFloat(es.paddingLeft) - parseFloat(es.paddingRight)), height: Math.max(0, eb.height - parseFloat(es.paddingTop) - parseFloat(es.paddingBottom)) } });
      const edges = [];
      if (under && bg) edges.push(ratio(bg, under));
      // What draws the outline of a field: a border on any side, an outline, or a shadow without blur.
      const drawn = [...sides.filter((n) => side(es, n)).map((n) => es.getPropertyValue("border-" + n + "-color")), ...(outline(es) ? [es.outlineColor] : []), ...(es.boxShadow.match(/[a-z]+\([^)]*\) 0px 0px 0px -?[\d.]+px/g) || []).filter((x) => !/ 0px$/.test(x)).map((x) => x.replace(/\) 0px.*/, ")"))];
      if (under) for (const css of drawn) { const c = rgba(css); if (c && c[3] > 0) edges.push(ratio(over(c, under), under)); }
      // Words meant for a screen reader only do not help anyone who looks at it.
      const unseen = (x) => { for (; x; x = x === e ? null : parentOf.get(x)) { const q = getComputedStyle(x); if ((x.offsetWidth <= 1 && x.offsetHeight <= 1) || q.clip === "rect(0px, 0px, 0px, 0px)" || /^inset\((50|100)%/.test(q.clipPath)) return true; } return false; };
      const says = e.tagName !== "INPUT" && e.tagName !== "TEXTAREA" && e.tagName !== "SELECT" && [e, ...e.querySelectorAll("*")].some((x) => (/^(svg|IMG)$/.test(x.tagName) ? x.getBoundingClientRect().width > 2 : !!ownText(x)) && seen(x) && strength(x) > 0.05 && !unseen(x));
      if (edges.length && !native) contrast.push({ p, label: name, what: "edge", ratio: Math.max(...edges), ...(says ? { says: true } : {}) });
    }
  }
  // Whatever is drawn on or over the part, wherever it is in the tree. Judged by its pixels.
  const tb = t.getBoundingClientRect();
  const paints = (e) => { const q = getComputedStyle(e), c = rgba(q.backgroundColor); return +q.opacity > 0.05 && ((c && c[3] >= 0.5) || q.backgroundImage !== "none" || /^(IMG|VIDEO|CANVAS|IFRAME|OBJECT|EMBED)$/.test(e.tagName)); };
  // Whether something else is drawn over most of a box.
  const under = (e, m) => {
    if (getComputedStyle(e).pointerEvents === "none") return false;
    let hid = 0;
    for (const f of [0.1, 0.5, 0.9]) {
      const [x, y] = [m.x + m.width * f, m.y + m.height / 2];
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      const list = e.getRootNode().elementsFromPoint(x, y), at = list.indexOf(e);
      if (at < 0 || list.slice(0, at).some((o) => !e.contains(o) && paints(o))) hid++;
    }
    return hid >= 2;
  };
  for (const e of all) {
    if (!seen(e) || (e instanceof SVGElement && e.tagName !== "svg" && !ownText(e))) continue;
    const b = e.getBoundingClientRect(), p = paths.get(e), name = label(e);
    const kind = /^(IMG|VIDEO|CANVAS|IFRAME|FRAME|OBJECT|EMBED)$/.test(e.tagName) ? (b.width * b.height > 4096 ? "photo" : "icon") : e.tagName === "svg" || (e.tagName.includes("-") && !e.shadowRoot && !e.childElementCount) ? "icon" : e !== t && /conic-gradient/.test(getComputedStyle(e).backgroundImage) ? "drawing" : "";
    // The inside of a field, clear of its border and round corners: what is written there.
    const field = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName), fs = field && getComputedStyle(e), in1 = field ? Math.ceil(parseFloat(fs.borderTopWidth) + Math.min(parseFloat(fs.borderTopLeftRadius) || 0, b.height / 2) * 0.3) + 1 : 0;
    const boxes = [...textBoxes(e).map((m) => [p, m, "text"]), ...(field ? [[p, new DOMRect(b.x + in1, b.y + in1, b.width - 2 * in1, b.height - 2 * in1), e.type === "file" ? "icon" : "field"]] : []), ...(kind && e !== t ? [[p, b, kind]] : []), ...drawnBy(e).map((g) => [p + g.w, b, "text", ownText(e) || e.childElementCount || /absolute|fixed/.test(g.q.position) || g.q.transform !== "none"])];
    for (const [k, [at, full, sort, rough]] of boxes.entries()) {
      const cut = cutTo(e, full, sort === "text"), gone = cut.width < Math.min(4, full.width) || cut.height < full.height * 0.5, m = gone ? full : cut;
      if (!(m.width > 0 && m.height > 0 && m.x < tb.right && tb.x < m.right && m.y < tb.bottom && tb.y < m.bottom)) continue;
      if (marks.length >= 2000) break;
      const same = boxes.filter((o) => o[0] === at && (o[2] === "text" || o[2] === "field") === (sort === "text" || sort === "field"));
      marks.push({ p: at, label: name, kind: sort, box: { x: r2(m.x), y: r2(m.y), width: r2(m.width), height: r2(m.height) }, n: same.indexOf(boxes[k]), of: same.length, ...(gone || under(e, m) ? { covered: true } : {}), ...(rough ? { rough: true } : {}) });
    }
  }
  let tinted = false;
  for (let e = t; e && e !== document.documentElement; e = drawnIn(e)) if (getComputedStyle(e).mixBlendMode !== "normal" || getComputedStyle(e).filter.replace(/drop-shadow\(((?:[^()]|\([^)]*\))*)\)|none/g, "").trim()) tinted = true;
  const heading = inside.find((e) => /^H[1-6]$/.test(e.tagName));
  out.target = {
    fields, box: boxOf(t), shown: seen(t), clips: s.overflowX !== "visible" || s.overflowY !== "visible",
    border: Math.max(0, ...sides.map((n) => (side(s, n) ? parseFloat(s.getPropertyValue("border-" + n + "-width")) : 0))),
    reach: Math.ceil(Math.max(0, ...shadows, ...filtered, outline(s) ? parseFloat(s.outlineWidth) + Math.max(0, parseFloat(s.outlineOffset)) : 0)),
    identity: { tag: t.tagName.toLowerCase(), id: t.id.slice(0, 200), role: roleOf(t).slice(0, 200), type: (t.getAttribute("type") || "").slice(0, 200), name: (hush.has(t) ? "" : t.getAttribute("aria-label") || (heading && ![...heading.querySelectorAll("*"), heading].some((e) => hush.has(e)) && heading.textContent) || "").split("\u0001").map(clean).join("").trim().slice(0, 500), around, parts: inside.map(roleOf).filter(Boolean).map((x) => x.slice(0, 16)).sort().slice(0, 80) },
    inner, contrast, marks,
    ...(t === document.body && getComputedStyle(document.documentElement).backgroundImage === "none" && (rgba(getComputedStyle(document.documentElement).backgroundColor) || [0, 0, 0, 1])[3] === 0 ? { canvas: true } : {}),
    ...(strength(t) < 0.99 ? { faded: "the part is partly see-through" } : tinted ? { faded: "a filter changes its colours" } : {}),
    shares: [...t.classList].slice(0, 30).map((c) => ({ name: named(c), with: all.filter((e) => e !== t && e.classList.contains(c) && !paths.get(e).startsWith(paths.get(t) + "/")).slice(0, 3).map(label) })).filter((x) => x.with.length),
  };
  return out;
}`;

export interface SurveyArgs {
  target: string;
  keep: readonly string[];
  mayInherit: readonly string[];
  redact: readonly string[];
  ignore: readonly string[];
  /** The redacted parts were hidden while the picture was taken. */
  hidden: boolean;
}

const short = (s: string): string => (s ? sha256(s).slice(0, 12) : "");

/** Survey the page as it is. Content leaves the page only as hashes; addresses in styles as well. */
export async function takeSurvey(s: CaptureSession, a: SurveyArgs): Promise<Seen> {
  let seen: Seen;
  try {
    seen = (await s.page.evaluate(`(${PAGE_SIDE})(${JSON.stringify({ ...a, max: MAX_ELEMENTS })})`)) as Seen;
  } catch (err) {
    const bad = /'([^']{1,400})' is not a valid selector/.exec((err as Error).message);
    if (bad) throw new InputError(`"${cleanPageText(bad[1]).slice(0, 120)}" is not a valid CSS selector.`);
    throw err;
  }
  for (const r of seen.survey.rows) {
    r.content = short(r.content.replace(/\u0001+$/g, ""));
    r.loose = short((r.loose ?? "").replace(/\u0001+$/g, ""));
    r.label = cleanPageText(r.label);
  }
  for (const m of [...(seen.target?.marks ?? []), ...(seen.target?.contrast ?? []), ...(seen.target?.inner ?? [])]) m.label = cleanPageText(m.label);
  // A picture's address can carry a token, and a generated text is content.
  // Only that piece is hashed: the colours beside it have to stay readable.
  const hide = (x: string): string => {
    const y = x.replace(/"(?:[^"\\]|\\.)*"/g, (q) => `#${short(q)}`).replace(/url\((?!#[0-9a-f]{12}\))[^)]*\)/g, (q) => `url(#${short(q)})`);
    return y.length > 300 || y.includes('"') ? `#${short(x)}` : y;
  };
  seen.survey.styles = seen.survey.styles.map((v) => v.map(hide));
  if (seen.target) {
    seen.target.identity.name = short(seen.target.identity.name);
    seen.target.shares = seen.target.shares.map((x) => ({ name: cleanPageText(x.name), with: x.with.map(cleanPageText) }));
  }
  return seen;
}

export interface Difference {
  p: string;
  label: string;
  /** Undefined for a change of place, size, content or structure. */
  trait?: Trait;
  detail: string;
}

export interface CompareOptions {
  /** Traits of the target that are meant to change. */
  allowed: ReadonlySet<string>;
  /** The target's text colour is one of them, so the parts in mayInherit may follow. */
  textColour: boolean;
}

const LOOSE = "~";
const MOTION = TRAITS.indexOf("animation");
/** Whether a plan with these styles was made before animations were read. */
export const withoutMotion = (s: Survey): boolean => s.styles.some((v) => v.length <= MOTION);
/** An animation without the name of its steps, where the steps themselves were read. */
const nameless = (v: string): string => v.replace(/[^\s{}]+\{/g, "{");
/** Which animations there are, without how long and how often they run. */
const which = (v: string): string => v.split(" & ").map((a) => a.split(" ").slice(0, a.startsWith("::") ? 2 : 1).join(" ")).join(" & ");
/** An animation for people. */
const movesAs = (v: string): string => v.replace(/^~/, "").replace(/\{[^{}]*\}/g, "") || "none";
const motionDiffers = (was: string | undefined, is: string, label: string): string | undefined => {
  if (was === undefined || (was.startsWith(LOOSE) ? nameless(was.slice(1)) === nameless(which(is)) : nameless(was) === nameless(is))) return undefined;
  const [a, b] = [movesAs(was), movesAs(is)];
  return a === b ? `The steps (@keyframes) of the animation ${show(b)} of ${label} are different.` : `animation of ${label} went from ${show(a)} to ${show(b)}.`;
};
/**
 * Two readings of today's page. Where only an id or a hidden value differs, the page makes it up on
 * every load: from then on that element is compared without it. The same for how long an animation runs
 * or waits, which some pages draw by lot. Everything else stays exact.
 */
export function settle(one: Survey, two: Survey): void {
  const other = new Map(two.rows.map((r) => [r.p, r]));
  for (const r of one.rows) {
    const o = other.get(r.p);
    if (o && o.content !== r.content && o.loose === r.loose) r.content = LOOSE + r.loose;
    const [a, b] = [one.styles[r.style]?.[MOTION], o && two.styles[o.style]?.[MOTION]];
    if (a && b && a !== b && nameless(a) !== nameless(b) && nameless(which(a)) === nameless(which(b))) r.style = one.styles.push(one.styles[r.style].map((v, i) => (i === MOTION ? LOOSE + which(a) : v))) - 1;
  }
}
/** What later comparisons need of a survey. */
export const slim = (s: Survey): Survey => ({ ...s, rows: s.rows.map(({ loose: _, ...r }) => r) });

/** Boxes are compared within this distance, CSS px. */
const PLACE = 0.5;

/**
 * A style with its colours left out and their see-through part kept. In a part that may take over the
 * text colour, one mixed from it (color-mix with currentcolor) follows as well, written as another colour.
 */
const uncoloured = (v: string): string =>
  v.replace(/\b(?:rgba?|hsla?|oklab|oklch|lab|lch|color)\(([^()]*)\)/g, (_, c: string) => {
    const parts = c.split(/[\s,/]+/).filter(Boolean);
    return `colour(${c.includes("/") || parts.length > (c.trim().startsWith("srgb") ? 4 : 3) ? parts[parts.length - 1] : "1"})`;
  });

/** Everything that differs from `was` to `is`, apart from what is meant to. */
export function differences(was: Survey, is: Survey, o: CompareOptions): Difference[] {
  const out: Difference[] = [];
  const before = new Map(was.rows.map((r) => [r.p, r]));
  const now = new Set(is.rows.map((r) => r.p));
  const inherit = new Set(is.mayInherit);
  const skip = [...was.ignore, ...is.ignore];
  const ignored = (p: string): boolean => skip.some((i) => isInside(p, i));
  const gone = was.rows.filter((r) => !now.has(r.p) && !ignored(r.p));
  for (const r of gone.slice(0, 3)) out.push({ p: r.p, label: r.label, detail: `${r.label} is gone.` });
  if (gone.length > 3) out.push({ p: gone[3].p, label: gone[3].label, detail: `${gone.length - 3} more elements are gone.` });
  for (const r of is.rows) {
    if (ignored(r.p)) continue;
    const w = before.get(r.p);
    if (!w) {
      out.push({ p: r.p, label: r.label, detail: `${r.label} is new.` });
      continue;
    }
    if (w.tag !== r.tag) {
      out.push({ p: r.p, label: r.label, detail: `${w.label} is now ${r.label}.` });
      continue;
    }
    const a = was.styles[w.style];
    const b = is.styles[r.style];
    for (const [i, trait] of TRAITS.entries()) {
      if (a[i] === b[i]) continue;
      if (trait === "animation") {
        const detail = motionDiffers(a[i], b[i], r.label);
        if (detail) out.push({ p: r.p, label: r.label, trait, detail });
        continue;
      }
      if (r.p === is.target && o.allowed.has(trait)) continue;
      // A line or an icon drawn in the text colour follows it. Nothing else of the value may differ.
      if (o.textColour && inherit.has(r.p) && (trait === "color" || a[i].replaceAll(a[0], "text") === b[i].replaceAll(b[0], "text") || (a[0] !== b[0] && uncoloured(a[i]) === uncoloured(b[i])))) continue;
      out.push({ p: r.p, label: r.label, trait, detail: `${trait} of ${r.label} went from ${show(a[i])} to ${show(b[i])}.` });
    }
    if (w.shown !== r.shown) out.push({ p: r.p, label: r.label, detail: `${r.label} is ${r.shown ? "now visible" : "no longer visible"}.` });
    else if (r.shown && r.box.some((v, i) => Math.abs(v - w.box[i]) > PLACE)) out.push({ p: r.p, label: r.label, detail: `${r.label} is at (${r.box[0]}, ${r.box[1]}) ${r.box[2]}x${r.box[3]}, was (${w.box[0]}, ${w.box[1]}) ${w.box[2]}x${w.box[3]}.` });
    if (w.content !== (w.content.startsWith(LOOSE) ? LOOSE + r.loose : r.content)) out.push({ p: r.p, label: r.label, detail: `The content or an attribute of ${r.label} is different.` });
    if (r.cut && (r.cut[0] > (w.cut?.[0] ?? 0) + 1 || r.cut[1] > (w.cut?.[1] ?? 0) + 1)) out.push({ p: r.p, label: r.label, detail: `Content of ${r.label} is now cut off.` });
  }
  if (is.overflowX > was.overflowX + 1) out.push({ p: "b", label: "page", detail: `The page is now ${Math.round(is.overflowX)} px wider than the window.` });
  return out;
}

const show = (v: string): string => cleanPageText(v || "none").slice(0, 60);
export const isInside = (p: string, root: string | undefined): boolean => root !== undefined && (p === root || p.startsWith(`${root}/`));

/**
 * Text, placeholders, focus rings and controls that became hard to see. `softer`: small text that is
 * still above 3 but fell under 4.5, the least WCAG AA asks for. `unchanged` tells from the picture
 * whether something is as clear as it was: on a gradient, and where the styles name the wrong ground
 * (text laid over a picture that is not around it in the tree).
 */
export function harderToSee(was: readonly Contrast[], is: readonly Contrast[], unchanged: (c: Contrast) => boolean = () => false): { worse: string[]; unsure: string[]; softer: string[] } {
  const before = new Map(was.map((c) => [`${c.p}|${c.what}`, c]));
  const worse: string[] = [];
  const unsure: string[] = [];
  const softer: string[] = [];
  for (const c of is) {
    const w = before.get(`${c.p}|${c.what}`);
    if (!w) continue;
    if (c.ratio === undefined || w.ratio === undefined) {
      if (c.what !== "edge" && c.what !== "fill" && c.what !== "inside" && c.what !== "icon" && !unchanged(c)) unsure.push(`${c.what} of ${c.label}`);
      continue;
    }
    if (c.what === "inside") {
      if (w.ratio >= 1.5 && c.ratio < 1.2) softer.push(`The inside of ${c.label} now has the colour of what lies behind it, so a filled one looks like an empty one.`);
    } else if (c.what === "icon") {
      // Icons that never had 3 to 1 are decoration, or judged by their pixels.
      if (w.ratio >= 3 && c.ratio < 3 && c.ratio < 0.9 * w.ratio && !unchanged(c)) worse.push(`The icon ${c.label} is hard to see: contrast ${w.ratio} to ${c.ratio}, at least 3 is needed.`);
    } else if (c.what === "fill") {
      if (w.ratio >= 1.5 && c.ratio < 1.2) worse.push(`${c.label} no longer stands out from what is behind it (contrast ${w.ratio} to ${c.ratio}).`);
    } else if (c.what === "edge") {
      // A pale button with words or an icon on it is still known by those.
      if (c.says && w.ratio < 1.15 && w.ratio >= 1.07 && c.ratio < 1.02) softer.push(`${c.label} hardly stood out and no longer does at all.`);
      else if ((w.ratio >= 1.15 && c.ratio < 1.05) || (w.ratio >= 1.07 && c.ratio < 1.02)) worse.push(`${c.label} can no longer be told from what is behind it (contrast ${w.ratio} to ${c.ratio}).`);
    } else if (c.ratio < w.ratio - 0.05 && c.ratio < 4.5 && unchanged(c)) continue;
    else if (w.ratio < 3 && c.ratio < w.ratio - 0.05 && c.ratio >= 0.9 * w.ratio) softer.push(`The ${c.what} of ${c.label} is already hard to read today, and gets a little harder: contrast ${w.ratio} to ${c.ratio}.`);
    else if (c.ratio < 3 && c.ratio < w.ratio - 0.05) worse.push(`The ${c.what} of ${c.label} is hard to see: contrast ${w.ratio} to ${c.ratio}, at least 3 is needed.`);
    else if (c.what !== "focus ring" && !c.large && w.ratio >= 4.5 && c.ratio < 4.5) softer.push(`The ${c.what} of ${c.label} gets harder to read: contrast ${w.ratio} to ${c.ratio}. Small text should have 4.5.`);
  }
  return { worse, unsure, softer };
}

/** Words, controls or icons that a rounder corner leaves outside the shape of a part that hides nothing. */
export function outsideCorners(t: Pick<Target, "box" | "clips" | "inner">, radii: Partial<Record<Field, number>>, was: Partial<Record<Field, number>>): string[] {
  if (t.clips) return [];
  // A line of text is higher than its letters.
  const inner = t.inner.filter((i) => !i.own).map((i) => ({ label: i.label, box: { ...i.box, y: i.box.y + i.box.height * 0.2, height: i.box.height * 0.6 } }));
  return clippedByCorners({ box: t.box, clips: true, inner }, radii, was);
}

const CORNER: Record<string, [number, number]> = { "border-top-left-radius": [0, 0], "border-top-right-radius": [1, 0], "border-bottom-right-radius": [1, 1], "border-bottom-left-radius": [0, 1] };

/** Text, controls, icons or dots that a rounder corner cuts into. Only a box that hides its overflow does that. */
export function clippedByCorners(t: Pick<Target, "box" | "clips" | "inner">, radii: Partial<Record<Field, number>>, was: Partial<Record<Field, number>>): string[] {
  if (!t.clips) return [];
  const out = new Set<string>();
  const { x, y, width, height } = t.box;
  for (const [field, [right, low]] of Object.entries(CORNER)) {
    const cutBy = (r: number | undefined, b: Rect): boolean => {
      if (!r) return false;
      const lim = Math.min(r, width / 2, height / 2);
      // Distance of the box's outermost corner from the two edges that meet here.
      const dx = right ? x + width - (b.x + b.width) : b.x - x;
      const dy = low ? y + height - (b.y + b.height) : b.y - y;
      return dx < lim && dy < lim && dx > -1 && dy > -1 && Math.hypot(lim - dx, lim - dy) > lim + 1;
    };
    for (const i of t.inner) if (cutBy(radii[field as Field], i.box) && !cutBy(was[field as Field], i.box)) out.add(i.label);
  }
  return [...out];
}
