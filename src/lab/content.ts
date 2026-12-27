// Swaps the content of a part for test content, in a throwaway page. What is put in is written here and
// nowhere else: a part file only says which elements hold it, and a recipe only names a scenario.
import type { CaptureSession } from "../capture.js";
import type { Play, Scenario } from "../front/play.js";

/** Added to a name. Synthetic words, so no private text is needed to make it long. */
const LONG = " of the Forgotten Lighthouse Keeper's Winter Collection";
const UNBROKEN = "oftheforgottenlighthousekeeperswintercollection";

interface Args {
  scenario: Scenario;
  target: string;
  play: Play;
  long: string;
  unbroken: string;
}

// Built from text, so the page side needs no DOM types and tsx adds no helpers to it.
const SWAP = new Function(
  "a",
  `const root = document.querySelector(a.target);
   const all = (q) => [...document.querySelectorAll(q)];
   const items = a.play.list ? all(a.play.list.item) : [];
   const texts = () => (a.play.text || []).flatMap(all);
   const each = (list, f) => { let n = 0; for (const el of list) if (f(el)) n++; return n; };
   // One check for each change. A page that draws itself again from its own data undoes them.
   const kept = (window.__diKept = []);
   // Every element under one, also inside open shadow roots.
   const deep = (el) => [el, ...[...(el.shadowRoot ? el.shadowRoot.children : []), ...el.children].flatMap(deep)];
   // The first run of words an element holds itself. What is in its children is theirs.
   const words = (el) => [...el.childNodes].find((n) => n.nodeType === 3 && n.data.trim());
   // An element counts only when its words changed, now or in an earlier round.
   const say = (f, has) => each(texts(), (el) => {
     const n = words(el);
     if (!n) return false;
     if (n.__put !== n.data && !(has && n.data.includes(has))) {
       const next = f(n.data);
       if (next === n.data) return false;
       n.data = next;
     }
     const put = (n.__put = n.data);
     kept.push(() => n.isConnected && n.data === put);
     return true;
   });
   const set = (el, name, value) => { el.setAttribute(name, value); kept.push(() => el.isConnected && el.getAttribute(name) === value); };
   const accents = { a: "\\u00e2", e: "\\u00eb", i: "\\u00ef", o: "\\u00f8", u: "\\u00fc", A: "\\u00c5", E: "\\u00c9", I: "\\u00ce", O: "\\u00d6", U: "\\u00db" };
   switch (a.scenario) {
     case "normal": return 1;
     case "long-label": return say((t) => t.trimEnd() + a.long, a.long);
     case "unbroken-label": return say((t) => t.replace(/\\s+/g, "") + a.unbroken, a.unbroken);
     // Longer in any script: accents where the letters take them, then part of the words once more.
     case "localized": return say((t) => {
       const next = t.replace(/[aeiouAEIOU]/g, (c) => accents[c] + (c >= "a" ? accents[c] : ""));
       // Counted as it is drawn: line breaks and indentation of the source are not.
       const seen = (s) => s.replace(/\\s+/g, " ").trim();
       const short = Math.ceil(seen(t).length * 1.35) - seen(next).length;
       // The space before what follows stays, or the two would be one long word.
       return short > 0 ? next.trimEnd() + " " + seen(next).slice(0, short) + t.slice(t.trimEnd().length) : next;
     });
     case "rtl": if (!root) return 0; set(root, "dir", "rtl"); return 1;
     case "empty-list": case "one-item": {
       items.slice(a.scenario === "one-item" ? 1 : 0).forEach((el) => el.remove());
       return items.length;
     }
     case "many-items": {
       if (!items.length) return 0;
       // Each one right after the last: what follows the list is pushed, as with real items.
       for (let i = items.length, last = items[i - 1]; i < a.play.list.most; i++) {
         const copy = items[i % items.length].cloneNode(true);
         for (const el of [copy, ...copy.querySelectorAll("[id]")]) el.removeAttribute("id");
         copy.__copy = true;
         last.after(copy);
         last = copy;
       }
       return items.length;
     }
     case "missing-images": return each(all(a.play.images), (el) => {
       const list = el.tagName === "IMG" ? [el] : [...el.querySelectorAll("img")];
       for (const img of list) {
         // What the page itself put in its place stays: a visitor would see that.
         if (img.__instead !== undefined && img.__instead === img.src) continue;
         if (img.parentElement.tagName === "PICTURE") img.parentElement.querySelectorAll("source").forEach((x) => x.remove());
         let failed = false;
         // At once, so that nobody looks in between, and again after what the page does a moment later.
         const told = () => { failed = true; img.__instead = img.src; };
         img.addEventListener("error", () => { told(); setTimeout(told); }, { once: true });
         img.removeAttribute("srcset");
         img.src = "data:image/png;base64,AAAA";
         const put = img.src;
         // Gone after the failure is the page's own fallback. Gone or set back before it is a redraw.
         kept.push(() => img.isConnected ? img.src === put || img.src === img.__instead : failed);
       }
       if (getComputedStyle(el).backgroundImage === "none") return list.length > 0;
       el.style.setProperty("background-image", "none", "important");
       kept.push(() => el.isConnected && el.style.backgroundImage === "none");
       return true;
     });
     case "loading": return each(all(a.play.loading.target), (el) => { set(el, a.play.loading.attribute, a.play.loading.value); return true; });
     case "large-text": {
       if (!root) return 0;
       // A second time starts from the page's own sizes again: what a click adds takes its size from what is large already.
       for (const el of deep(document.documentElement)) if (el.__larger && el.style.fontSize === el.__larger.now) el.style.setProperty("font-size", ...el.__larger.was);
       const list = deep(root);
       // A closed shadow root cannot be reached, so what it writes would stay small. Only an element that
       // has one refuses a new one. The slot keeps what a free element shows.
       const closed = (el) => {
         if (!el.localName.includes("-") || el.shadowRoot || !el.getBoundingClientRect().height) return false;
         try { el.attachShadow({ mode: "open" }).append(document.createElement("slot")); return false; } catch { return true; }
       };
       if (list.some(closed)) return -1;
       const sizes = list.map((el) => parseFloat(getComputedStyle(el).fontSize));
       list.forEach((el, i) => {
         if (!sizes[i] || !el.style) return;
         const was = [el.style.getPropertyValue("font-size"), el.style.getPropertyPriority("font-size")];
         el.style.setProperty("font-size", sizes[i] * 1.3 + "px", "important");
         const now = el.style.fontSize;
         el.__larger = { was, now };
       });
       // A clock or a ticker replaces its own nodes all the time, and the new ones take the size around
       // them. Most of the words still have to be the ones that were made larger.
       const held = list.filter((el) => el.__larger && words(el));
       kept.push(() => {
         const live = held.filter((el) => el.isConnected);
         return root.isConnected && live.length * 2 >= held.length && [root, ...live].every((el) => !el.__larger || el.style.fontSize === el.__larger.now);
       });
       return 1;
     }
   }
   return 0;`,
) as (a: Args) => number;

/**
 * How many places were changed. 0: the page has nothing of the kind, so the scenario says nothing about it.
 * -1: some of it cannot be reached.
 */
export async function swapContent(s: CaptureSession, target: string, play: Play | undefined, scenario: Scenario): Promise<number> {
  return s.page.evaluate(SWAP, { scenario, target, play: play ?? {}, long: LONG, unbroken: UNBROKEN });
}

const STILL = new Function(
  "a",
  `if (!/list|item/.test(a.scenario)) return (window.__diKept || []).every((f) => f());
   const items = [...document.querySelectorAll(a.item)];
   return a.scenario === "many-items" ? items.length >= a.most || items.some((el) => el.__copy) : items.length <= (a.scenario === "one-item" ? 1 : 0);`,
) as (a: { scenario: Scenario; item?: string; most?: number }) => boolean;

/** Whether what was put in is still there. A page that draws itself again from its own data undoes it. */
export async function stillSwapped(s: CaptureSession, play: Play | undefined, scenario: Scenario): Promise<boolean> {
  return scenario === "normal" || s.page.evaluate(STILL, { scenario, ...play?.list });
}
