// What must never be kept: which parts of a page are private, and how they are left out of a picture.
// Everything here runs in the page. It is built from text, so the page side needs no DOM types and
// tsx adds no helpers to it.

/** Fields that say themselves what they hold. Others are told by their name, their value or their past. */
const SECRET = 'input[type=password], [autocomplete*="cc-" i], [autocomplete*="one-time-code" i], [autocomplete*="password" i]';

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
export const WATCH = String.raw`(() => {
  const k = Symbol.for("design-inspector.secret");
  if (globalThis[k]) { globalThis[k].scan(); return; }
  const seen = new WeakSet(), names = new Set(), last = new Map(), known = new WeakSet(), mine = new WeakSet(), past = new Set();
  let roots = [];
  const field = (e) => (e.localName === "input" || e.localName === "textarea") && !/^(checkbox|radio|range|color|file|image|button|submit|reset)$/.test(e.type);
  // The name of a field is read piece by piece (name, id, label ...), because each says one thing.
  // A piece that ends in another word is about something else: "forgot-password-email", "card label".
  const PASS = /pass ?word(?!less)|(?<!com)pass ?(wd|code|phrase|key)|\bpwd\b|^(user ?)?pass$|\bpw$|passwort|kennwort|contrase|mot de passe/i, NUMBER = /card ?(security )?(number|num|no(?! ?show)|nr)\b|\bcc ?(number|num|no|exp)\b|\bkarten(nummer|nr)\b|num[eé]ro de (la )?carte\b|n[uú]mero de (la )?tarjeta\b/i, CHECK = /cv[cvn]2?\b|\bcv2\b|\bcsc\b|security ?code|otps?\d?\b|one ?time ?(code|pass|pin)|verification ?code/i;
  const SURE = /card ?verif|\b(auth\w*|log ?in|sign ?in|sms|2 ?fa|mfa|two ?(factor|step)( auth\w*)?|\d ?digit|recovery|backup|security|verif\w*|secret|one ?time) ?(codes?|tokens?|keys?|pins?)\b|\b(2 ?fa|mfa)\b|\bapi ?(key|token|secret)\b|client ?secret|memorable word/i;
  const PIN = /\bpin ?\d?\b(?! ?(title|name|message|note|board|colou?r|to\b))/i;
  const KEY = /\btoken$|\bconfirm\w* ?(tokens?|keys?)\b|\b(access|activation) ?(codes?|tokens?|keys?)\b/i;
  const MAYBE = /^verification$|^authenticator$|\bconfirm\w* ?codes?\b|\bcodes?\b.{0,30}\b(sent|text(ed)?|e?mailed|authenticator|phone)\b/i;
  const ENDS = /\b(e ?mail|e ?mail address|user ?name|login|length|len|expir\w*|age|days|hint|strength|policy|label|name|title|type|size|count|category|colou?r|message|note|status|rules?)$/i;
  // But in "the code from your email" the last word only tells where the code came from.
  const VIA = /\b(from|sent|in|by|via|to|with|for|on)\b( [\w']+){0,3} (e ?mail|e ?mail address|message|login|user ?name|name)$/i;
  const ends = (p) => ENDS.test(p) && !VIA.test(p);
  const ABOUT = /^(e ?mail|user ?name|search|find|filter)\b/i;
  const MEMBER = /loyalty|library|member|gift|student|reward|bonus|insurance|health|\bsim\b|business|\bid card/i;
  const OTHER = /zip|post|area|country|promo|discount|coupon|voucher|gift|currency|language|dial|sort|product|item|colou?r|\bqr\b|\bbar|source|hex|sku|order|room|class|course|refer|invite|account|cost|\btax|bank|branch|project|booking|reserv|flight|\bhsn?\b|\bsac\b|\bsic\b|naics|tariff|commodity|\bean\b|\bupc\b|\bgtin\b|isbn|categor|merchant|depart|region|\bstate\b|error|\bmap\b/i;
  // A PIN is a postal code in some countries, and a mark on a map. A token can be a colour or a thing with a price.
  const PLACE = /zip|post|area|\bmap\b|\bcity\b|\bstate\b|region|address/i, THING = /colou?r|\bcost|price|\bper\b|design|currency|language|amount|\bcount\b|promo|discount|coupon|voucher|gift/i;
  // The day a card runs out. Many other things run out too.
  const RUNS = /\bexp(iry|ires?|iration)?\b( ?(date|day|month|year|mm|yy))*|\bvalid (thru|through|until)\b|\bg[uü]ltig bis\b|\bablauf|^mm ?\/? ?(yy(yy)?|jj(jj)?|aa(aa)?)$|^(mm|yy|yyyy)$/i, ELSE = /pass ?word|token|\bkey\b|coupon|voucher|promo|link|invit|food|batch|licen[cs]e|passport|\bid\b|contract|domain|certificate/i;
  const NEAR = /verif|two.?(step|factor)|authenticat|one.?time.{0,3}(code|pass|pin)|\bcode\b.{0,30}\b(sent|text(ed)?|e-?mailed)\b/i;
  // Words that stand on many pages anyway: a field filled with one of them gives nothing away.
  const PLAIN = /^(pass ?word|passwort|demo|test|testing|admin|user|guest|root|secret|example|login|welcome|changeme|hello|name|email)$/i;
  // Groups of digits stand apart by any kind of space or dash, also one that does not break the line.
  const bare = (v) => v.replace(/(\d)[\s\u2010-\u2015-]+(?=\d)/g, "$1"), tight = (v) => v.replace(/[\s\u2010-\u2015-]+/g, "");
  // Numbers of cards that exist: how they start, how long they are, and their check digit.
  const card = (v) => { const d = v.replace(/[\s.\u2010-\u2015-]/g, ""); if (!/^(4(\d{15}|\d{18})|5[1-5]\d{14}|(5018|5020|5038|5893|6304|6703|6759|676[1-3])\d{8,15}|(60|508|81|82)\d{13,14}(?<=^\d{16})|2[2-7]\d{14}|3[47]\d{13}|3(0[0-5]|[689]\d)\d{11}|35\d{14}|6(011|5\d\d|4[4-9]\d|2\d\d)\d{12,15})$/.test(d)) return false; let sum = 0; for (let i = 0; i < d.length; i++) { let n = +d[d.length - 1 - i]; if (i % 2 && (n *= 2) > 9) n -= 9; sum += n; } return sum % 10 === 0; };
  const cards = (text) => {
    const out = [];
    for (const m of text.matchAll(/\d(?:[\s.\u2010-\u2015-]{0,30}\d){12,}/g)) {
      const groups = [...m[0].matchAll(/\d+/g)].map((g) => [g.index, g.index + g[0].length]);
      find: for (let a = 0; a < groups.length; a++) for (let b = groups.length - 1; b >= a; b--) { const [from, to] = [groups[a][0], groups[b][1]]; if (b - a < 19 && card(m[0].slice(from, to))) { out.push([m.index + from, m.index + to]); a = b; continue find; } }
    }
    return out;
  };
  const tidy = (v) => (v || "").replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, "$1$3 $2$4").replace(/[_$\s.\[\]()-]+/g, " ").replace(/[\s:*?!]+$/, "").trim();
  // The words of a label, without what is written in a field inside it.
  const words = (n) => (n.nodeType === 3 ? n.data : /^(textarea|select|input|script|style)$/.test(n.localName || "") ? " " : [...n.childNodes].map(words).join(""));
  const byId = (e, attr) => (e.getAttribute(attr) || "").split(/\s+/).map((i) => { const l = i && e.getRootNode().getElementById && e.getRootNode().getElementById(i); return l ? words(l) : ""; });
  const named = (e) => [e.name, e.id].map(tidy).filter(Boolean);
  // A hint in the field tells how to fill it in ("Enter 4 digits", "e.g. 123"), not always what it is.
  const HINT = /^(e ?g|eg|ex|example|enter|type|at least|min|max|must|use|up to|optional|required|z ?b)\b|\d|\b(characters?|digits?|letters?)\b/i;
  const ahead = (e) => {
    for (let x = e, n = 0; x && n < 3; x = x.parentElement, n++) {
      let b = x.previousSibling;
      while (b && !(b.nodeType === 3 ? b.data.trim() : b.nodeType === 1 && words(b).trim())) b = b.previousSibling;
      if (b) return tidy(words(b));
    }
    return "";
  };
  const pieces = (e) => {
    const lettered = (l) => l.map(tidy).filter((p) => /\p{L}/u.test(p));
    const host = e.getRootNode().host, hints = lettered([e.title, e.placeholder]), own = lettered([e.getAttribute("aria-label"), ...[...(e.labels || [])].map(words), ...byId(e, "aria-labelledby"), ...(host ? ["name", "id", "label", "placeholder", "aria-label"].map((a) => host.getAttribute(a)) : [])]);
    if (own.length || hints.some((p) => !HINT.test(p) || ABOUT.test(p) || /e ?mail/i.test(p))) return [...own, ...hints];
    // Nothing names it. Then the words right before it are read, when they are as short as a label.
    const t = ahead(e);
    return t.length <= 60 && /(\bpin|cv[cvn]2?|\bcsc|\bcodes?|\botp|card (security )?number|password|passcode|\bexp(iry|ires?|iration)?( ?(date|day|month|year))?|valid (thru|through|until)|g[uü]ltig bis)$/i.test(t) ? [t, ...hints] : hints;
  };
  // The words before it name another thing: an amount, a place, an order. "Check your phone" names none.
  const SAYS = /\b(your|we|us|you|check|open|send|sent|look|use|enter|type|get|got|tap|see|go|read|find|confirm|approve|from|on|to|in|via|by|app)\b/i;
  const another = (e) => { const t = ahead(e); return t.length <= 30 && !/verif|cod|digit|\bpin\b|\botp\b/i.test(t) && !SAYS.test(t) && (OTHER.test(t) || THING.test(t) || PLACE.test(t) || /amount|quantit|\bqty\b|\btotal\b|\bprice\b|\bnumber$|\bdate$|\byear$|\bage$|phone|mobile/i.test(t)); };
  const firmly = (e, list) => { const member = list.some((p) => MEMBER.test(p)); return list.some((p) => !ends(p) && ((PASS.test(p) && !ABOUT.test(p) && !/^(email|number)$/.test(e.type)) || CHECK.test(p) || (NUMBER.test(p) && !member))); };
  const near = (e, re) => { for (let up = e.parentElement, n = 0; up && n < 5; up = up.parentElement, n++) { const t = words(up); if (t.length > 600) return false; if (re.test(t)) return true; } return false; };
  // A code typed into a row of boxes for one character each. Often nothing but the text above says what it is.
  const single = (x) => x.maxLength === 1 || (x.maxLength < 0 && /^(text|tel|number|password)$/.test(x.type) && x.value.length === 1);
  const row = (e) => {
    if (e.localName !== "input" || !single(e)) return undefined;
    for (let up = e.parentElement, n = 0; up && n < 6; up = up.parentElement, n++) {
      const all = [...up.querySelectorAll("input")], boxes = all.filter(single);
      if (e.maxLength === 1 && all.some((x) => /one-time-code/i.test(x.autocomplete || ""))) return boxes;
      if (boxes.length < 4) continue;
      const said = near(e, /verif|two.?(step|factor)|authenticat|one.?time.{0,3}(code|pass|pin)|(?<!\b(promo|promotion|discount|coupon|voucher|gift|post|postal|zip|area|country|referral|invite|product|item|qr|bar|source)\W{0,3})\bcode\b|\bpin\b|\botp\b/i);
      const named1 = boxes.some((x) => pieces(x).some((p) => !/digit|char|code|\bpin\b|\botp\b|verif|\d/i.test(p)));
      if (boxes.every((x) => x.maxLength === 1) && (said || !named1)) return said || (boxes.length <= 12 && boxes.some((x) => /\d/.test(x.value))) || boxes.every((x) => !x.value) ? boxes : undefined;
      // Fields that each have a name of their own, as in "Adults 2, Rooms 1", are not one code.
      if (named1) return undefined;
      const y = e.getBoundingClientRect().top;
      return said && boxes.length <= 12 && boxes.every((x) => Math.abs(x.getBoundingClientRect().top - y) <= 4) ? boxes : undefined;
    }
    return undefined;
  };
  // Many pages write "new-password" on a search or address field to keep the browser from filling it in.
  const quiet = (e) => {
    if (e.type === "password" || /cc-|one-time-code/i.test(e.autocomplete || "")) return false;
    if (e.type === "search" || /^(searchbox|combobox)$/.test(e.getAttribute("role") || "")) return true;
    const list = [...named(e), ...pieces(e)];
    return list.some((p) => ABOUT.test(p) || /\b(search|street|address|city|town|country|company|first name|last name|full name|phone)\b/i.test(p)) && !list.some((p) => PASS.test(p) || CHECK.test(p) || SURE.test(p) || KEY.test(p) || MAYBE.test(p) || PIN.test(p) || /\bcodes?\b/i.test(p));
  };
  const surely = (e) => seen.has(e) || (e.matches(${JSON.stringify(SECRET)}) && !quiet(e)) || !!(e.id && names.has("#" + e.id)) || !!(e.name && names.has(e.name));
  const firm = (e) => surely(e) || (field(e) && (card(e.value || "") || firmly(e, named(e))));
  // Fields that stand together with this one: in its form, or in the smallest part with more than one.
  const beside = (e) => { const f = e.closest("form"); if (f) return [...f.querySelectorAll("input")].filter((x) => x !== e); for (let up = e.parentElement, n = 0; up && n < 6; up = up.parentElement, n++) { const l = [...up.querySelectorAll("input")].filter((x) => x !== e); if (l.length) return l; } return []; };
  const titled = (e) => { const g = e.closest("fieldset, [role=group]"), l = g && g.querySelector("legend"); return g ? [l ? words(l) : "", g.getAttribute("aria-label"), ...byId(g, "aria-labelledby")].map(tidy) : []; };
  const expiry = (e, own) => { const list = [...own, ...(own.some((p) => PLACE.test(p)) ? [] : titled(e))]; return runsOut(e, list) && !own.some((p) => CHECK.test(p) || NUMBER.test(p) || PASS.test(p)); };
  const runsOut = (e, list) => list.some((p) => RUNS.test(p) && !ELSE.test(p)) && (list.some((p) => /\bcard\b|\bcc\b/i.test(p) && !MEMBER.test(p)) || beside(e).some((x) => x.matches('[autocomplete*="cc-" i]') || firmly(x, [...named(x), ...pieces(x)].filter((p) => !PASS.test(p)))));
  // India writes "PIN code" for its postal code. An e-mail address beside it is no place.
  const postal = (e, list) => /postal-code/i.test(e.autocomplete || "") || (list.some((p) => /\bpin ?code\b/i.test(p)) && /^(\d{6})?$/.test(e.value) && !list.some((p) => /bank|\batm\b|card|account|\bupi\b/i.test(p)) && beside(e).some((x) => !/^(email|password|url)$/.test(x.type) && [...named(x), ...pieces(x)].some((p) => /\b(city|town|street|address|state|district|locality|landmark)\b/i.test(p) && !/mail|\bip\b|\bweb|\burl\b/i.test(p))));
  // A card number in boxes for four digits each. Each box can have a name of its own, then the group says it.
  const quad = (e) => {
    const short = (x) => x.localName === "input" && x.maxLength >= 4 && x.maxLength <= 6;
    if (e.localName !== "input" || !short(e)) return undefined;
    for (let up = e.parentElement, n = 0; up && n < 5; up = up.parentElement, n++) {
      const boxes = [...up.querySelectorAll("input")].filter((x) => short(x) && !(/cc-(csc|exp)|postal|one-time/i.test(x.autocomplete || "") || [...named(x), ...pieces(x)].some((p) => !NUMBER.test(p) && (CHECK.test(p) || RUNS.test(p) || SURE.test(p) || /\b(zip|post\w*)\b/i.test(p)))));
      if (boxes.length < 3) continue;
      if (!boxes.includes(e)) return undefined;
      const said = titled(e);
      return boxes.length <= 5 && (card(boxes.map((x) => x.value).join("")) || said.some((p) => NUMBER.test(p) && !MEMBER.test(p))) ? boxes : undefined;
    }
    return undefined;
  };
  // Told by the field itself, whatever other fields hold.
  const alone = (e) => {
    if (surely(e)) return true;
    if (e.localName === "select") return expiry(e, [...named(e), ...pieces(e)]);
    if (!field(e)) return false;
    if (firm(e)) return true;
    const own = pieces(e), list = [...named(e), ...own];
    if (postal(e, list)) return false;
    if (expiry(e, list) || quad(e)) return true;
    const other = list.some((p) => OTHER.test(p));
    if (firmly(e, own) || list.some((p) => SURE.test(p) && !ends(p)) || (!other && list.some((p) => MAYBE.test(p) && !ends(p))) || (!list.some((p) => PLACE.test(p)) && /^(\d{3,12})?$/.test(e.value) && list.some((p) => PIN.test(p) && !ends(p))) || (!list.some((p) => THING.test(p)) && list.some((p) => KEY.test(p) && !ends(p))) || byId(e, "aria-describedby").some((p) => CHECK.test(p) || SURE.test(p))) return true;
    if (e.maxLength >= 3 && e.maxLength <= 4 && named(e).some((p) => /\bcid$/i.test(p))) return true;
    if (!other && /^\d{4,8}$/.test(e.value) && ((list.some((p) => /\bcodes?\b/i.test(p) && !ends(p)) && (e.inputMode === "numeric" || (e.maxLength >= 4 && e.maxLength <= 8) || list.some((p) => /\b(enter|your|the|type)\b.{0,24}\bcodes?\b/i.test(p)) || near(e, NEAR))) || (!own.length && !another(e) && near(e, NEAR)))) return true;
    return !!row(e);
  };
  // What is looked for elsewhere on the page: anything a clear field holds, and of others only what looks like a code.
  // A month or a year by itself stands in many places; the two together do not.
  const DAY = /^(\d{1,2}) ?[/.-] ?(\d{2}|\d{4})$/;
  const worth = (e, v) => v.length >= 3 && !PLAIN.test(v) && (DAY.test(v) || !expiry(e, [...named(e), ...pieces(e)]) || pieces(e).some((p) => SURE.test(p) || /\b(codes?|pin|otp)\b/i.test(p))) && (firm(e) || firmly(e, pieces(e)) || seen.has(e) || (v.length >= 4 && (/\d/.test(v) || /^[A-Z]+$/.test(v) || /^[a-z]{3,}(-[a-z]{3,})+$/i.test(v))));
  const valueOf = (e) => { const four = quad(e); if (four) return four.map((x) => x.value).join(" "); const boxes = e.maxLength === 1 || (e.value || "").length === 1 ? row(e) : undefined; return boxes ? boxes.map((x) => x.value).join("") : e.value || ""; };
  const note = (e, whole) => {
    if (!e.matches || !field(e)) return;
    if (e.type === "password") { seen.add(e); if (e.id) names.add("#" + e.id); if (e.name) names.add(e.name); }
    if (!e.value || !(mine.has(e) || seen.has(e) || alone(e))) return;
    mine.add(e);
    const v = valueOf(e).trim();
    if (!worth(e, v)) return;
    last.set(e, v);
    if (whole && past.size < 500) past.add(v);
  };
  const each = (n) => { if (n.nodeType === 1) for (const e of [n, ...n.querySelectorAll("*")]) { note(e, true); if (e.shadowRoot) look(e.shadowRoot); } };
  const take = (list) => { for (const m of list) { if (m.type === "attributes" && /^password$/i.test(m.oldValue || "")) { seen.add(m.target); note(m.target, true); } m.addedNodes.forEach(each); m.removedNodes.forEach(each); } };
  const look = (root) => {
    if (!roots.includes(root)) roots.push(root);
    for (const e of root.querySelectorAll("*")) { note(e, true); if (e.shadowRoot) look(e.shadowRoot); }
    if (known.has(root)) return;
    known.add(root);
    new MutationObserver(take).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["type"], attributeOldValue: true });
  };
  addEventListener("input", (e) => note(e.composedPath()[0]), true);
  // Some pages draw a number in groups, or a code with an element for each character.
  const spread = (held) => {
    const slots = new Set(), texts = [];
    for (const r of roots) {
      const walk = document.createTreeWalker(r, 4), nodes = [];
      texts.push(nodes);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.trim() && !(n.parentElement && /^(script|style|textarea|option|noscript|template)$/.test(n.parentElement.localName))) nodes.push(n);
      // A card number with an element for each group or digit. Cells of a table are numbers of their own.
      for (let i = 0; i < nodes.length; i++) {
        const near = nodes[i].parentElement && nodes[i].parentElement.parentElement, part = [];
        for (let j = i; j < nodes.length && part.length < 19; j++) {
          const p = nodes[j].parentElement, d = nodes[j].data.trim();
          if (!p || (p.parentElement !== near && p !== nodes[i].parentElement) || /^(td|th)$/.test(p.localName) || !/^(\d|\d{4,7})$/.test(d)) break;
          part.push(d);
          if (part.length < 3 || !/^(4,4,4,4(,[1-3])?|4,6,[45]|1(,1){12,18})$/.test(part.map((x) => x.length).join()) || !card(part.join(""))) continue;
          for (const n of nodes.slice(i, j + 1)) slots.add(n.parentElement);
          held.add(part.join(""));
        }
      }
    }
    const list = [...held].map(tight).filter((v) => v.length >= 4);
    if (!list.length) return slots;
    for (const nodes of texts) {
      const from = [];
      let all = "";
      for (const n of nodes) {
        for (let i = 0; i < n.data.length; i++) if (!/[\s\u2010-\u2015-]/.test(n.data[i])) { all += n.data[i]; from.push([n, i]); }
      }
      const word = (c) => /[\p{L}\p{N}]/u.test(c || "");
      for (const v of list) for (let i = all.indexOf(v); i >= 0; i = all.indexOf(v, i + 1)) {
        const part = from.slice(i, i + v.length), nodes = new Set(part.map((x) => x[0])), [a, b] = [part[0], part[part.length - 1]];
        if (nodes.size < 2 || word(a[0].data[a[1] - 1]) || word(b[0].data[b[1] + 1])) continue;
        if (v.length < 6 && [...nodes].some((n) => n.data.trim().length > 1)) continue;
        for (const n of nodes) if (n.parentElement) slots.add(n.parentElement);
      }
    }
    return slots;
  };
  const values = () => {
    roots = roots.filter((r) => r === document || (r.host && r.host.isConnected));
    const list = new Set([...last.values(), ...past]);
    for (const r of roots) for (const e of r.querySelectorAll("input, textarea")) if (e.value && alone(e)) { const v = valueOf(e).trim(); if (worth(e, v)) list.add(v); }
    // A day is written with and without spaces around its line, and chosen in one field or in two.
    for (const r of roots) {
      const parts = [...r.querySelectorAll("input, select")].filter((e) => e.value && (e.localName === "select" || e.type === "month" || field(e)) && expiry(e, [...named(e), ...pieces(e)]));
      const said = parts.map((e) => { const o = e.localName === "select" && e.selectedOptions[0], t = [o ? o.textContent.trim() : "", e.value.trim()]; return t.find((x) => /^\d{1,2}$|^20\d\d$|^20\d\d-\d\d$|^(0[1-9]|1[0-2])\d\d$/.test(x)) || t.find((x) => /^\d{1,2}\b/.test(x)) || ""; });
      said.forEach((v, i) => {
        const whole = /^(20\d\d)-(\d\d)$/.exec(v) || (/^(0[1-9]|1[0-2])(\d\d)$/.exec(v) && !/^20/.test(v) ? [0, "20" + v.slice(2), v.slice(0, 2)] : undefined);
        const m = whole ? whole[2] : (/^(0?[1-9]|1[0-2])\b/.exec(v) || [])[1], y = whole ? whole[1] : m && /^(20)?\d\d$/.test(said[i + 1] || "") ? said[i + 1] : "";
        if (m && y) list.add(m + "/" + y);
      });
    }
    for (const v of [...list]) { const d = DAY.exec(v); if (d) for (const m of new Set([d[1], d[1].padStart(2, "0"), d[1].replace(/^0/, "")])) for (const y of new Set([d[2], d[2].slice(-2), "20" + d[2].slice(-2)])) for (const s of ["/", " / "]) list.add(m + s + y); }
    const held = new Set([...list].map(bare));
    return { held, slots: spread(held) };
  };
  const at = (text, v) => { for (let i = text.indexOf(v); i >= 0; i = text.indexOf(v, i + 1)) if (!/[\p{L}\p{N}]/u.test(text[i - 1] || "") && !/[\p{L}\p{N}]/u.test(text[i + v.length] || "")) return i; return -1; };
  // Three digits stand in many places. They count when they are all of a text, or the text says what they are.
  // The digits of a number stand together or in groups. After the number other digits can follow, but not
  // after a single space or dash: then they are more groups of a longer number.
  // A password with letters in it is the same one however it is spaced: with a space that does not break
  // the line, over two lines of the source, or in groups. A short one only where it has a space itself.
  const forms = new Map();
  const form = (v) => {
    let r = forms.get(v);
    if (!r) {
      if (forms.size > 2000) forms.clear();
      const GAP = "[\\s\\u2010-\\u2015-]", exact = (c) => c.replace(/[.*+?^$(){}|[\]\\\/]/g, "\\$&"), t = tight(v), any = t.length >= 6 && /\p{L}/u.test(t);
      const body = any ? [...t].map(exact).join(GAP + "*") : [...v.replace(/\s+/g, " ")].map((c, i, l) => (c === " " ? "\\s+" : (/\d/.test(c) && /\d/.test(l[i - 1] || "") ? GAP + "{0,30}" : "") + exact(c))).join("");
      const [ONE, start, end] = ["[ \\u00a0\\u202f\\u2010-\\u2015-]", !any && /^\d/.test(v), !any && /\d$/.test(v)];
      forms.set(v, (r = new RegExp("(?<![\\p{L}\\p{N}])" + (start ? "(?<!\\d" + ONE + ")" : "") + body + "(?![\\p{L}\\p{N}])" + (end ? "(?!" + ONE + "\\d)" : ""), "gu")));
    }
    r.lastIndex = 0;
    return r;
  };
  const has = (text, v, about) => (v.length === 3 ? text.trim() === v || (/cv[cvn]|\bcsc\b|security/i.test(text + " " + (about || "")) && at(text, v) >= 0) : at(text, v) >= 0 || form(v).test(text));
  const tells = (text, h, about) => !!text && (cards(text).length > 0 || [...h.held].some((v) => has(text, v, about)));
  const cut = (text, h) => {
    if (!tells(text, h)) return text;
    let t = text;
    for (const [a, b] of cards(t).reverse()) t = t.slice(0, a) + "\u2022" + t.slice(b);
    for (const v of [...h.held].sort((a, b) => b.length - a.length)) { if (v.length > 3) t = t.replace(form(v), "\u2022"); for (let i = at(t, v); i >= 0; i = at(t, v)) t = t.slice(0, i) + "\u2022" + t.slice(i + v.length); }
    return t;
  };
  // Generated content is told as a style sheet writes it: a line break in it is "\a ".
  const written = (c) => (c.match(/"(?:[^"\\]|\\[^])*"/g) || []).map((x) => x.slice(1, -1).replace(/\\([0-9a-f]{1,6}) ?|\\([^])/gi, (_, n, x) => (n ? String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)) : x))).join("");
  // The rows of a list box are painted over one by one. A browser that does not say where they are gets all of the list painted over.
  const listed = (o, h) => tells(o.label, h) || (o.localName === "option" && tells(o.textContent, h));
  const placed = (o) => { const b = o.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  const is = (e, h = values()) => {
    if (alone(e) || (mine.has(e) && firm(e))) return true;
    // The browser writes the value of a field or a button, and the hint in an empty field. No text node holds them.
    if (field(e) || (e.localName === "input" && /^(button|submit|reset)$/.test(e.type))) return tells(e.value || e.placeholder, h);
    if (e.localName === "select") return [...e.selectedOptions].some((o) => listed(o, h)) || ((e.size > 1 || e.multiple) && [...e.querySelectorAll("option, optgroup")].some((o) => listed(o, h) && !placed(o)));
    if (e.localName === "option" || e.localName === "optgroup") return listed(e, h) && placed(e);
    // Generated content has no text of its own to paint over, so all of the element is.
    return h.held.size > 0 && ["::before", "::after"].some((w) => { const c = getComputedStyle(e, w).content; return /^"/.test(c) && tells(written(c), h); });
  };
  const says = (e, h = values()) => {
    if (/^(input|textarea|select|option|script|style)$/.test(e.localName)) return false;
    if (h.slots.has(e)) return true;
    const text = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("").trim();
    if (!text) return false;
    const by = e.parentElement ? words(e.parentElement).trim() : "";
    return tells(text, h, by.length <= 40 ? by : "");
  };
  globalThis[k] = { is, says, firm, values, cut, scan: () => look(document), all: () => roots.flatMap((r) => [...r.querySelectorAll("*")]) };
  look(document);
})()`;

const HELD = `const w = globalThis[Symbol.for("design-inspector.secret")], held = w.values();`;

/** Whether an element shows something private: itself, in a private part, or with one inside. */
export const PRIVATE = new Function(
  "el",
  "list",
  `${HELD}
   const own = (e) => w.is(e, held) || w.says(e, held) || list.some((s) => e.matches(s));
   for (let e = el; e; e = e.parentElement || (e.getRootNode() || {}).host) if (own(e)) return true;
   return [...el.querySelectorAll("*")].some(own);`,
) as (el: unknown, list: string[]) => boolean;

/** Whether a field is a password, card or code field by its type, its name, its past or its value. */
export const FIRM = new Function("el", `return globalThis[Symbol.for("design-inspector.secret")].firm(el)`) as (el: unknown) => boolean;

/** Whether a document shows something private at all. For embedded pages, which are not surveyed. */
export const ANY_PRIVATE = `(() => { ${HELD} return w.all().some((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && (w.is(e, held) || w.says(e, held)); }); })()`;

// Redacted parts are made see-through while the picture is taken, with all they draw outside their
// boxes, and their boxes are painted over after that. Nothing in the document changes, so the page
// does not notice. Everything inside gets the same rule: a menu or dialog in the top layer, and what
// is inside an element without a box of its own, do not follow the element around them.
//   HIDE("on", list)  HIDE("held") tells after the picture whether all of it was in force  HIDE("off")
export const HIDE = `((what, list) => {
  const k = Symbol.for("design-inspector.hide"), was = globalThis[k];
  const rootsOf = () => { const roots = [document]; for (const r of roots) for (const e of r.querySelectorAll("*")) if (e.shadowRoot) roots.push(e.shadowRoot); return roots; };
  const inside = (r, l) => { for (let e = r.host; e; e = e.assignedSlot || e.parentElement || (e.getRootNode() || {}).host) if (l.some((s) => e.matches(s))) return true; return false; };
  const rule = (sel, css) => { const n = ":not(#x#x#x#x)", s = [":is(" + sel + ")" + n, ":is(" + sel + ")" + n + " *"]; return [...s, ...s.flatMap((x) => [x + "::before", x + "::after"])].join(", ") + " { " + css + " }"; };
  const fill = (sheet, sels, css) => sheet.replaceSync(sels.map((s) => rule(s, css)).join("\\n"));
  if (what === "on") {
    if (!list.length) return true;
    const put = rootsOf().map((r) => [r, new CSSStyleSheet(), r !== document && inside(r, list) ? ["*"] : list]);
    globalThis[k] = { put, list };
    for (const [r, s, sels] of put) { fill(s, sels, "opacity: 0 !important; transition: none !important;"); r.adoptedStyleSheets = [...r.adoptedStyleSheets, s]; }
    return true;
  }
  if (!was) return true;
  if (what === "held") return rootsOf().length === was.put.length && was.put.every(([r, s, sels]) => [...r.adoptedStyleSheets].includes(s) && sels.every((sel) => [...r.querySelectorAll(":is(" + sel + "), :is(" + sel + ") *")].every((e) => getComputedStyle(e).opacity === "0")));
  // Taken off in two steps, so that no transition starts on the way back.
  for (const [, s, sels] of was.put) fill(s, sels, "transition: none !important;");
  for (const [r] of was.put) { const e = r.querySelector("*"); if (e) getComputedStyle(e).opacity; }
  for (const [r, s] of was.put) r.adoptedStyleSheets = [...r.adoptedStyleSheets].filter((x) => x !== s);
  delete globalThis[k];
  return true;
})`;
