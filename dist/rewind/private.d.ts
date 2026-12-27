/**
 * Remembers private fields from the first look on. A page shows a password by changing the type of the
 * field, or by drawing a new one in its place, and either way it stays private: the element, a field
 * with its name or id, and any field or text that holds the same value. What a code or card field held
 * stays private too after the page empties or removes it. Running it again looks for shadow trees and
 * fields that came since.
 *   is(element, held)    a private field   says(element, held)   its own text holds what such a field holds
 *   firm(element)        a field that nothing is typed into       values()   what private fields hold or held
 *   cut(text, held)      the text without what is private in it
 */
export declare const WATCH: string;
/** Whether an element shows something private: itself, in a private part, or with one inside. */
export declare const PRIVATE: (el: unknown, list: string[]) => boolean;
/** Whether a field is a password, card or code field by its type, its name, its past or its value. */
export declare const FIRM: (el: unknown) => boolean;
/** Whether a document shows something private at all. For embedded pages, which are not surveyed. */
export declare const ANY_PRIVATE = "(() => { const w = globalThis[Symbol.for(\"design-inspector.secret\")], held = w.values(); return w.all().some((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && (w.is(e, held) || w.says(e, held)); }); })()";
export declare const HIDE = "((what, list) => {\n  const k = Symbol.for(\"design-inspector.hide\"), was = globalThis[k];\n  const rootsOf = () => { const roots = [document]; for (const r of roots) for (const e of r.querySelectorAll(\"*\")) if (e.shadowRoot) roots.push(e.shadowRoot); return roots; };\n  const inside = (r, l) => { for (let e = r.host; e; e = e.assignedSlot || e.parentElement || (e.getRootNode() || {}).host) if (l.some((s) => e.matches(s))) return true; return false; };\n  const rule = (sel, css) => { const n = \":not(#x#x#x#x)\", s = [\":is(\" + sel + \")\" + n, \":is(\" + sel + \")\" + n + \" *\"]; return [...s, ...s.flatMap((x) => [x + \"::before\", x + \"::after\"])].join(\", \") + \" { \" + css + \" }\"; };\n  const fill = (sheet, sels, css) => sheet.replaceSync(sels.map((s) => rule(s, css)).join(\"\\n\"));\n  if (what === \"on\") {\n    if (!list.length) return true;\n    const put = rootsOf().map((r) => [r, new CSSStyleSheet(), r !== document && inside(r, list) ? [\"*\"] : list]);\n    globalThis[k] = { put, list };\n    for (const [r, s, sels] of put) { fill(s, sels, \"opacity: 0 !important; transition: none !important;\"); r.adoptedStyleSheets = [...r.adoptedStyleSheets, s]; }\n    return true;\n  }\n  if (!was) return true;\n  if (what === \"held\") return rootsOf().length === was.put.length && was.put.every(([r, s, sels]) => [...r.adoptedStyleSheets].includes(s) && sels.every((sel) => [...r.querySelectorAll(\":is(\" + sel + \"), :is(\" + sel + \") *\")].every((e) => getComputedStyle(e).opacity === \"0\")));\n  // Taken off in two steps, so that no transition starts on the way back.\n  for (const [, s, sels] of was.put) fill(s, sels, \"transition: none !important;\");\n  for (const [r] of was.put) { const e = r.querySelector(\"*\"); if (e) getComputedStyle(e).opacity; }\n  for (const [r, s] of was.put) r.adoptedStyleSheets = [...r.adoptedStyleSheets].filter((x) => x !== s);\n  delete globalThis[k];\n  return true;\n})";
