// From what was said to things that can be looked up. Simple rules pick out sentences that look like steps,
// values, warnings and so on. They are claims of the speaker and stay marked as that. Nothing becomes true by
// being said, nor by being said in two videos.
import { round3 } from "./open.js";
import { suspicious } from "./transcript.js";
export const KINDS = ["objective", "prerequisite", "software", "technique", "step", "parameter", "shortcut", "explanation", "mistake", "troubleshooting", "code", "limitation", "exercise", "verification"];
export const BASES = ["observed", "claimed", "inferred", "verified", "uncertain"];
const STOP = new Set("a about actually after again all also am an and any are as at be because been before being but by can could did do does doing done down each even for from get gets getting go goes going gonna got had has have he her here him his how i if in into is it its just kind know let like little look lot make makes many may me more most much my need no not now of off okay ok on one only or other our out over really right say see she should so some something sort still stuff such take than that the their them then there these they thing things think this those through to too two up us use used using very want was way we well were what when where which while who will with would yeah you your och att det som en ett är på för med den av till har inte om vi så här kan ska".split(" "));
const plainWords = (text) => (text.toLowerCase().replace(/colour/g, "color").normalize("NFC").match(/[\p{L}\p{N}][\p{L}\p{N}_.+#-]*/gu) ?? []).map((w) => w.replace(/[.+-]+$/, "")).filter((w) => w.length > 1 && !STOP.has(w));
export const words = (text) => plainWords(text).map(stem);
/** Endings of English words, so that "easing" finds "ease" and "keyframes" finds "keyframe". The end of "swing" is none. */
const stem = (w) => (w.length > 3 && /^[a-z]+$/.test(w) ? (w.length > 4 ? w.replace(/(?:ies)$/, "y").replace(/(?<=[aeiouy].*)(?:ing|(?<!e)ed|es|s)$/, "") : w).replace(/e$/, "") : w);
/** Work with the hands, and other verbs that are nouns as well: a step only with something they are done to. */
const HANDWORK = "(?!(?:leave|give|take)\\s+(?:an?|it|this|us|the\\s+video)\\s+(?:an?\\s+)?(?:like|comment|thumbs|try|go|look|break)\\b)(?:push|pull|pump|shift|flip|fill|draw|lift|hold|fold|cut|mix|stir|pour|cover|wrap|weigh|sand|drill|tighten|loosen|undo|screw|unscrew|glue|tape|measure|mark|clean|wipe|dust|heat|preheat|cool|leave|take|give|start|find|load|route|trap|close|lock|bring|roll|slide|tuck|trim|stick|attach|detach|fasten|install|register|warp|soften|smooth|blend|crop|mask|split|join|merge|group|record|spread|sew|paint|melt|centre|center|align|test|output|spray|clamp|twist|plug|fix|let|build|swap|replace|assign|tick|toggle|hide)\\s+(?:(?:out|off|up|down|in|along|over|around)\\s+)?(?:(?:the|an?|it|them|this|these|those|your|all|each|every|both|some|two|three|four|any|by\\s+\\w+ing|with\\s+an?|\\d+)\\b|#|[a-z]+ing\\b)";
const RULES = [
    ["objective", /\b(in this (video|tutorial|lesson|part)|today (we|i)('re| are|'ll| will)|(i('m| am)|we('re| are)) going to (show|teach|learn|make|build|create)|you('ll| will) learn|by the end)\b/i],
    ["prerequisite", /\b(you('ll| will)? (need|have to have|should (already )?(know|have))|before (we|you) (start|begin)\b(?=(?:[^.!?]|\.(?=\d))*\b(?:need|install\w*|download\w*|grab|enable|update|add|import|create|save|back up|set up|make sure|open(?! source)|get (?:a|an|the|your)|have (?:a|an|the|your|installed|got)|you(?:'ll| will)? (?:have|need|use)|you should (?:know|have))\b)|make sure (you have|to have|you('ve| have) (installed|got))|requires?|prerequisites?)\b/i],
    ["shortcut", /\b(?:ctrl|control|cmd|command|shift|alt|option)\s*(?:\+|-|and|plus)\s*(?!a\s+(?!(?:to|and|then|again|twice|once|on|in|at|with|or|if|when|before|after|now)(?![\w-]))[a-z]{2})[a-z0-9]\b|\b(?:press|hit|tap)\s+(?!a\s+(?!(?:to|and|then|again|twice|once|on|in|at|with|or|if|when|before|after|now)(?![\w-]))[a-z]{2})(?:the\s+)?(?:(?:ctrl|control|cmd|command|shift|alt|option)\s+)?["']?(?:[a-z0-9]|tab|space|enter|escape|esc|f\d{1,2})["']?(?=\s|[.,!]|$)/i],
    // "Jag har aldrig sett" warns of nothing: "aldrig" counts behind an order, or behind "man ska".
    ["mistake", /\b(don'?t(?! (?:need|have to|worry|know)\b)|do not(?! (?:need|have to)\b)|(?:is|was) (?:a|the|my) (?:\w+ )?mistake|never|avoid|careful|common mistake|people often|make sure (?:you )?(?:don'?t|not)|the (?:mistake|problem) (?:is|here|most))\b|\b(?:undvik|(?:man|du) (?:ska|bör|får) (?:aldrig|inte)|(?:tänk på|glöm inte) att (?:aldrig|inte)|var försiktig med)(?![a-zåäö])|(?:^|[.!?;:,]\s*)(?:(?:så|och|men|nu)\s+)?(?!(?:jag|du|vi|man|han|hon|de|det|den|har|hade|är|var|blir|nästan|nej|förr|kanske|så)\s)[a-zåäö]+ aldrig(?![a-zåäö])/i],
    ["troubleshooting", /\b(if (it|this|that|you|your|the)\b.{0,60}\b(doesn'?t|does not|isn'?t|not working|don'?t see|breaks?|wrong|weird|crash\w*|error|you forgot)|to fix (this|that|it)|the fix)\b/i],
    ["verification", /\b((you|we) should (now )?(see|have|get|hear)|check (that|if|whether)|to test (this|it)|let'?s test|verify)\b/i],
    ["exercise", /\b(try (it|this|to|and|making)|practi[cs]e|challenge|homework|experiment with|on your own)\b/i],
    ["limitation", /\b(only works?|does(n'?t| not) (work|support)|won'?t work|limit(ed|ation)|not supported|can(no|')t (be|do))\b/i],
    ["parameter", /\b(?:set|change|put|turn|make|increase|decrease|lower|raise|use|keep|bring)\b.{0,70}?\b(?:to|at|of|is|=)?\s*-?\.?\d/i],
    ["explanation", /\b(because|the reason|that'?s why|this means|which means|so that|the idea is|basically what)\b/i],
    ["step", new RegExp(`^(?:(?!(?:don'?t|never|avoid|not?)\\b)\\p{L}{2,20}:\\s+)?(?:(?:for|on|in|inside|with|at|under|from)\\s[^,.]{1,40},\\s*|(?:when|if|once|after|before|while|as soon as|to)\\s[^,.]{1,60},\\s*)?(?:(?:um+|uh+|er+|hmm+|well|yeah|please|so|now|and|then|next|okay|ok|alright|first of all|first(?:ly)?|second(?:ly)?|finally|lastly|also|instead|always|carefully|slowly|gently|after that|from here|once (?:you|we)[^,]{0,40},?|(?:what )?(?:you|we|i)(?:'re| are|'ll| will)?(?: just)?(?: (?:want|need|going|have|can|gonna))?(?: to)?|go ahead and|let'?s|just|gonna)[\\s,]+){0,6}(?:(?:click|select|press|hit|go to|open|add|create|insert|drag|drop|choose|pick|type|name|rename|set|change|move|rotate|scale|delete|remove|copy|duplicate|paste|save|export|import|enable|disable|turn (?:on|off)|scroll|right[- ]click|double[- ]click|connect|parent|grab|extrude|bake|render|apply|switch|check|uncheck|(?<!\\bi\\s)use|write|call|put|place|make|adjust|increase|decrease|lower|raise)\\b|${HANDWORK})`, "iu")],
];
const STEP = RULES.find(([k]) => k === "step")[1];
/** Many captions write "don’t". The rules know the apostrophe of the keyboard, and would read the order without its "not". */
const straight = (text) => text.replaceAll("’", "'");
/** A sentence with a value is kept as the value. It can be a step of the work all the same. */
export const isStep = (text) => STEP.test(straight(text));
const SOFTWARE = /\b(Blender|Roblox Studio|Roblox|After Effects|Premiere(?: Pro)?|Photoshop|Illustrator|Figma|Unity|Unreal(?: Engine)?|Godot|Maya|Cinema ?4D|Houdini|Three\.?js|React|Vue|Svelte|Tailwind(?: CSS)?|CSS|HTML|JavaScript|TypeScript|Luau|Python|VS ?Code|GSAP|Framer(?: Motion)?|Lottie|Spline|Substance(?: Painter)?|ZBrush|DaVinci Resolve|Procreate|Moon Animator)\b/g;
/** Captions in small letters. "Unity" and "maya" are also everyday words, so they need a word like "in" before them. */
const PLAIN_NAMES = ["Blender", "Roblox Studio", "Roblox", "After Effects", "Photoshop", "Figma", "Godot", "Cinema 4D", "Houdini", "Tailwind CSS", "CSS", "HTML", "JavaScript", "TypeScript", "Luau", "ZBrush", "DaVinci Resolve", "Moon Animator"];
const COMMON_NAMES = ["Unity", "Unreal", "Maya", "React", "Vue", "Premiere", "Illustrator", "Python"];
const SMALL_SOFTWARE = new RegExp(`\\b(${PLAIN_NAMES.join("|").toLowerCase()})\\b|\\b(?:in|open|inside|using|into)\\s+(${COMMON_NAMES.join("|").toLowerCase()})\\b`, "g");
const softwareIn = (text) => [
    ...[...text.matchAll(SOFTWARE)].map((m) => m[1]),
    ...[...text.matchAll(SMALL_SOFTWARE)].map((m) => [...PLAIN_NAMES, ...COMMON_NAMES].find((n) => n.toLowerCase() === (m[1] ?? m[2]))),
];
/** "kHz", "mAh" and "dBFS" have a capital in the middle, as names in code do. */
const CODE = /\b(?!(?:[kKMGmµ]Hz|dB(?:FS|TP|u|m|i|A|C|V)?|mAh|[km]Wh?|[kh]Pa|mmHg|keV|kbps|kB|kJ|mV|mA|e\.g|i\.e|a\.m|p\.m)(?![\w(:]|\.\w))(?:[A-Za-z_]\w*(?:\.|::|:)[A-Za-z_]\w*(?:\(\))?|[a-z]+[A-Z]\w+\(?\)?|[A-Za-z_]\w*\(\))/;
const MOST_ITEMS = 160;
const LONG = 220;
const STOPS = /[.!?]["')]?(?=\s|$)/g;
/** Automatic captions have no full stops. Counted by words, for a caption can be one word or ten. */
export function hasStops(t) {
    let [stops, n] = [0, 0];
    for (const s of t.segments) {
        stops += (s.text.match(STOPS) ?? []).length;
        n += s.text.split(" ").length;
    }
    return stops * 40 >= n;
}
/** When a word in the middle of a cue is said: so far into it as it stands in the text. */
const within = (s, part) => (s.start === undefined || s.end === undefined ? s.start : Math.round(s.start + part * (s.end - s.start)));
/** Whole sentences again: captions break them where the line was full. */
export function sentences(t) {
    if (!hasStops(t))
        return cutRuns(t);
    const out = [];
    let now;
    const push = () => { if (now?.text)
        out.push(now); now = undefined; };
    for (const s of t.segments) {
        if (s.suspicious) {
            push();
            continue;
        }
        if (now && t.timed && s.start - (now.end ?? s.start) > 1500)
            push();
        // One cue can hold the end of a sentence and the start of the next. "10 ... no ... 7" goes on.
        let read = 0;
        for (const b of s.text.split(/(?<!\b(?:[Aa]pprox|e\.g|i\.e|vs)\.)(?:(?<=[.!?])\s+(?=[\p{Lu}"'])|(?<=[!?]|(?<!\.)\.)\s+(?=\d))/u)) {
            const start = within(s, read / s.text.length);
            read += b.length + 1;
            if (!now)
                now = { text: b, from: [s.id], ...(start !== undefined ? { start } : {}), ...(s.end !== undefined ? { end: s.end } : {}) };
            else {
                now.text += ` ${b}`;
                if (!now.from.includes(s.id))
                    now.from.push(s.id);
                if (s.end !== undefined)
                    now.end = s.end;
            }
            if ((/[.!?]["')]?$/.test(b) && !/\b(?:approx|e\.g|i\.e|vs)\.$/i.test(b)) || now.text.length > 260)
                push();
        }
    }
    push();
    return out;
}
const OPENS = /^(?:so|now|then|okay|ok|alright|next|finally|also|and|but|if|don'?t|never|because)$/i;
const DOES_IT = /^(?:set|add|use|go|open|click|press|hit|change|create|insert|select|turn|drag|make|check|keep|move|rotate|scale|duplicate|rename|delete|apply|export|import|convert)$/i;
/** After these a sentence is not over: "to | set", "don't | use", "right | now". */
const HOLDS = /^(?:to|at|of|the|a|an|and|or|but|so|then|now|is|are|be|if|when|that|which|who|you|we|i|they|people|don'?t|never|not|can|can't|could|should|will|would|must|just|please|let'?s|gonna|sorry|wait|one|first|also|with|for|in|on|by|from|than|as|even|right|until|because|okay|ok|alright|this|these|your|my|its|it's|set|make|sure|about|see|what|how|and,|we're|you're|i'm|i'll|i'd|we'll|you'll|either|once|often|always|usually|accidentally)$/i;
const ENDS_SO = 30;
/** A number and its unit stay together: "48 | pixels". */
const NUMBER_WORD = /^(?:[-−.]?\d[\d.,]*|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand|point|minus|negative)$/i;
/** A number with its unit, at the end of a caption. */
const UNIT_WORD = /^(?:pixels?|px|ms|milliseconds?|seconds?|met(?:er|re)s?|percent|degrees?|studs?|fps|frames?)$/i;
/** What goes on with an amount: "12 pixels | wide", "40 pixels | of padding". */
const GOES_WITH = /^(?:and|or|by|to|of|for|per|a|wide|high|tall|long|deep|thick|square|in|on|at|from|between|with|as|is|are|later|apart|away|down|up|left|right|each|more|less|around|above|below|under|over|before|after|into|past|toward|towards|through|along|behind|beyond|inside|outside|near|than|ahead|early|late|ago|longer|shorter|bigger|smaller|larger|wider|narrower|taller|higher|lower|thicker|thinner|faster|slower|closer|further|farther)$/i;
/** A whole caption that says by itself what something is: "the gap between the dots is twelve pixels". */
const STATEMENT = /^the (?:[\w-]+ ){1,5}?(?:is|are) ([\w.-]+)(?: (?:pixels?|px|ms|milliseconds?|seconds?|met(?:er|re)s?|percent|degrees?|studs?))?$/i;
/** Where one caption ends and the next begins, a statement may end as well. */
function ends(words, next, caption) {
    const last = words[words.length - 1];
    if (UNIT_WORD.test(last) && NUMBER_WORD.test(words[words.length - 2] ?? ""))
        return !GOES_WITH.test(next);
    if (/^\d/.test(last) && NUMBER_WORD.test(last))
        return /^(?:the|keep|if)$/i.test(next);
    return !HOLDS.test(last) && !/^(?:between|onto|into|than|like)$/i.test(last) && NUMBER_WORD.test(STATEMENT.exec(caption)?.[1] ?? "");
}
/** Text without full stops: one run of words, cut before words that open a new thought. */
function cutRuns(t) {
    const out = [];
    let now;
    const push = () => { if (now) {
        const { words: w, ...rest } = now;
        out.push({ text: w.join(" "), ...rest });
    } now = undefined; };
    for (const s of t.segments) {
        if (s.suspicious) {
            push();
            continue;
        }
        if (now && t.timed && s.start - (now.end ?? s.start) > 1500)
            push();
        const own = s.text.split(" ");
        for (const [i, w] of own.entries()) {
            if (now) {
                const last = now.words[now.words.length - 1];
                const next = own[i + 1] ?? "";
                const opens = DOES_IT.test(w) || (OPENS.test(w) && !(/^and$/i.test(w) && !/^then$/i.test(next)) && !(/^so$/i.test(w) && /^that$/i.test(next)));
                // "if it doesn't glow turn on bloom" is one thought.
                const told = /^(?:if|when)$/i.test(now.words[0]) && now.words.length < 9 && DOES_IT.test(w);
                if (/[.!?]["')]?$/.test(last) || (i === 0 && ends(now.words, w, s.text)) || (!told && !HOLDS.test(last) && ((opens && now.words.length >= 3) || (now.words.length >= ENDS_SO && !/^\d/.test(w) && !NUMBER_WORD.test(last)))))
                    push();
            }
            if (!now) {
                const start = within(s, i / own.length);
                now = { words: [], from: [], ...(start !== undefined ? { start } : {}) };
            }
            now.words.push(w);
            if (now.from[now.from.length - 1] !== s.id)
                now.from.push(s.id);
            if (s.end !== undefined)
                now.end = s.end;
        }
    }
    push();
    return out;
}
export function extract(t, a) {
    let items = [];
    const warnings = [];
    const seen = new Set();
    const software = new Map();
    let orders = 0;
    let corrected = 0;
    const picked = new Set();
    const list = sentences(t).filter((s) => { const bad = suspicious(s.text); if (bad)
        orders++; return !bad; });
    const comma = t.segments.some((s) => COMMA_DECIMAL.test(s.text));
    const whereOf = (s) => ({ ...(s.start !== undefined ? { start: s.start } : {}), ...(s.end !== undefined ? { end: s.end } : {}), from: s.from.slice(0, 6), ...(a && s.start !== undefined ? nearest(a, s.start) : {}) });
    const short = (text, most) => (text.length > most ? `${text.slice(0, most - 1).replace(/\s+\S*$/, "")}…` : text);
    /** Sentences that corrected the one before: their numbers were read with it. */
    let used = 0;
    let fixed = new Set();
    for (const [i, s] of list.entries()) {
        const said = valuesOf(s.text, list.slice(i + 1, i + 3).map((x) => x.text), comma);
        const own = used-- > 0;
        const values = [...(own ? said.values.filter((v) => !fixed.has(v.name)) : said.values), ...colours(straight(s.text), straight(list[i + 1]?.text ?? ""))];
        if (!own) {
            used = said.used;
            fixed = new Set(said.values.map((v) => v.name));
            corrected += said.changed;
        }
        const where = whereOf(s);
        for (const name of softwareIn(s.text))
            if (!software.has(name.toLowerCase()))
                software.set(name.toLowerCase(), { id: "", kind: "software", text: name, basis: "claimed", by: "rule", ...where });
        const bag = words(s.text);
        if (bag.length < 2 && !values.length)
            continue;
        const kinds = RULES.filter(([, r]) => r.test(straight(s.text))).map(([k]) => k).filter((k) => k !== "parameter");
        if (CODE.test(s.text))
            kinds.push("code");
        // "A variant is one version of a component": kept under what it explains.
        const term = kinds.length ? undefined : definedIn(s.text);
        if (term)
            kinds.push("explanation");
        // A number somebody warns about is no value. One that could not be read for sure leaves only the sentence.
        const set = values.length || (!own && (!said.denied && RULES.some(([k, r]) => k === "parameter" && r.test(digits(straight(s.text))))));
        if (said.poor && !kinds.includes("mistake"))
            kinds.unshift("mistake");
        // A number that was not understood: the sentence is kept without a value, so that a question can find it.
        const weak = !kinds.length && !set && !own && said.open && !said.others;
        if (weak)
            kinds.push(said.denied ? "explanation" : "parameter");
        if (own)
            picked.add(i);
        if (!kinds.length && !set)
            continue;
        picked.add(i);
        // One sentence is one item, and each value in it is one more.
        const first = set ? kinds.filter((k) => k !== "explanation" && k !== "step").slice(0, 1) : kinds.slice(0, 1);
        const add = (kind, value) => {
            const rest = kind === "parameter" ? list.slice(i + 1, i + 1 + said.used) : [];
            const text = rest.length ? short([s, ...rest].map((x) => x.text).join(" "), 2 * LONG) : short(s.text, LONG);
            const key = `${kind}:${(rest.length ? words(text) : bag).join(" ")}:${value ? `${value.name}=${value.value}` : ""}`;
            if (seen.has(key))
                return;
            seen.add(key);
            const end = rest[rest.length - 1]?.end;
            items.push({ id: "", kind, text, basis: "claimed", by: "rule", ...where, ...(end !== undefined ? { end } : {}), ...(value ?? (term ? { name: term.slice(0, 100) } : {})), ...(weak ? { weak } : {}) });
        };
        if (set && !values.length)
            add("parameter");
        for (const v of values)
            add("parameter", { name: v.name, value: v.value });
        for (const kind of first)
            add(kind);
    }
    // Where there is too much, sentences that were not understood go first.
    const sure = items.filter((x) => !x.weak).length;
    let room = Math.max(0, MOST_ITEMS - sure);
    const found = items.length;
    items = items.filter((x) => !x.weak || room-- > 0).slice(0, MOST_ITEMS);
    const left = found - items.length;
    if (orders)
        warnings.push(`${orders} more ${orders === 1 ? "sentence reads" : "sentences read"} like orders to an assistant and ${orders === 1 ? "was" : "were"} left out.`);
    if (corrected)
        warnings.push(`${corrected} ${corrected === 1 ? "value was" : "values were"} taken back by the speaker. The later number is kept, or none where that was not clear.`);
    if (left)
        warnings.push(`${left} more sentences looked useful and were left out. Learn a shorter part, or search the transcript.`);
    if (list.length > 1 && !hasStops(t))
        warnings.push("The transcript has no full stops. Where a sentence ends was guessed, so some things are only pieces of one.");
    const all = [...software.values(), ...items];
    const missed = list.length - picked.size;
    if (list.length >= 8 && picked.size < 0.45 * list.length)
        warnings.push(`${missed} of ${list.length} sentences were not picked. Read the transcript for steps that are missing.`);
    else if (all.length < Math.min(5, list.length / 10))
        warnings.push("Few sentences matched. The rules need English in whole sentences: read the transcript and add notes.");
    return { items: all.map(({ weak: _, ...x }, i) => ({ ...x, id: `k${i + 1}` })), warnings };
}
function nearest(a, t) {
    const scene = a.scenes.find((s) => t >= s.startMs && t < s.endMs);
    const frame = [...a.frames].reverse().find((f) => f.t <= t + 500);
    return { ...(scene ? { scene: scene.id } : {}), ...(frame && (!scene || frame.scene === scene.id) ? { frame: frame.id } : {}) };
}
// ---- Numbers ---------------------------------------------------------------------------------------
// A wrong number is worse than none: what can be read in two ways is left out, and the sentence stays.
const UNITS = [
    [/^frames? (?:per|a) second$|^fps$/, "fps"], [/^%$|^percent$|^per cent$/, "%"], [/^px$|^pixels?$/, "px"], [/^ms$|^millisec(?:ond)?s?$/, "ms"], [/^s$|^secs?$|^seconds?$/, "s"], [/^min$|^mins$|^minutes?$/, "min"], [/^h$|^hrs?$|^hours?$/, "h"],
    [/^frames?$/, "frames"], [/^°$|^deg$|^degrees?$/, "°"], [/^studs?$/, "studs"], [/^rad(?:ians?)?$/, "rad"], [/^kelvin$/, "K"], [/^mm$|^millimet(?:er|re)s?$/, "mm"], [/^cm$|^centimet(?:er|re)s?$/, "cm"], [/^km$|^kilomet(?:er|re)s?$/, "km"], [/^m$|^met(?:er|re)s?$/, "m"], [/^inch(?:es)?$/, "in"], [/^f(?:oo|ee)t$|^ft$/, "ft"],
    [/^khz$|^kilohertz$/, "khz"], [/^hz$|^hertz$/, "hz"], [/^kg$|^kilo(?:gram)?s?$/, "kg"], [/^g$|^grams?$/, "g"], [/^db$|^decibels?$/, "db"], [/^r?em$|^pt$|^v[hw]$|^bpm$|^x$/, ""],
];
const unitOf = (u) => { const w = u.toLowerCase().replace(/\s+/g, " "); const known = UNITS.find(([r]) => r.test(w)); return known?.[1] || w; };
const UNIT = String.raw `(?:frames?\s+(?:per|a)\s+second|per\s?cent|%|°|(?:milli|centi|kilo)?met(?:er|re)s?|millisec(?:ond)?s?|seconds?|secs?|minutes?|mins?|hours?|hrs?|frames?|pixels?|degrees?|radians?|rad|kelvin|units|studs?|inch(?:es)?|foot|feet|kilohertz|hertz|kilo(?:gram)?s?|grams?|decibels?|fps|bpm|deg|px|ms|mm|cm|km|kg|khz|hz|db|rem|em|vh|vw|pt|ft|[smghx](?!\s*[\d'’]))`;
/** Units a thing of the lesson is measured in. Hours and kilos are mostly small talk. */
const TIME = new Set(["ms", "s", "min", "h", "frames"]);
const LIFE = new Set(["min", "h", "kg", "g", "km", "ft"]);
/** Units that hardly anybody uses outside of such work. */
const CRAFT = new Set(["ms", "s", "px", "fps", "frames", "studs", "units", "hz", "khz", "db"]);
/** Words that are the name of a setting in most tools. "The gain is 0.7" says a value, "the answer is 42" does not. */
const SETTING = "(?:acceleration|alpha|amount|amplitude|angle|anisotropy|aperture|attack|attenuation|bevel|bias|bloom|blur|bounce|brightness|buoyancy|capacity|contrast|cooldown|count|curvature|damping|debounce|delay|density|depth|diameter|displacement|dissipation|distance|distortion|drag|duration|elasticity|emission|energy|exposure|factor|fade|falloff|feather|force|fov|frequency|fresnel|friction|gain|gamma|gap|glow|gravity|hardness|height|hue|index|inset|intensity|interval|iso|iterations|jitter|kerning|length|lifetime|lift|loudness|margin|mass|metallic|metalness|multiplier|noise|octaves|offset|opacity|overshoot|padding|perspective|pitch|pivot|power|priority|quality|queue|radius|range|rate|ratio|refraction|release|resolution|roll|rotation|roughness|saturation|scale|segments|seed|sharpness|size|skew|softness|spacing|specular|speed|spin|spread|stagger|stiffness|strength|stroke|subdivisions|substeps|tempo|tension|tessellation|thickness|threshold|tiling|tilt|tint|torque|translucency|transmission|transparency|turbulence|variation|velocity|vignette|viscosity|volume|weight|width|wobble|yaw|zoom)s?";
/** A word that can stand in a name: no article, no verb, nothing that joins. */
const IN_NAME = "(?!(?:the|a|an|its|it|your|my|his|her|our|their|this|that|these|those|is|are|was|were|be|has|have|to|of|in|on|at|if|when|and|or|but|with|for|from|by|not|no|same|which|we|you|i|he|she|they|default|original|old|previous|former|usual|here|there|than|as|so|then|now)\\b)[\\w-]+";
const SETTING_NAME = "(?:(?:" + IN_NAME + "\\s+){0,3}?" + "(?:\\w+-)*" + SETTING + "|(?:max|min)(?:imum)?\\s+[\\w-]+|(?:" + IN_NAME + "\\s+){1,3}?time)";
/** "The roughness of the wood", "emission rate over time": the setting stands before what it belongs to. */
const NAMED_SETTING = new RegExp("(?:^\\s*|\\b(?:the|a|an|its|your|each|every|both|and|so|now|then|that)\\s+)(" + SETTING_NAME + "(?:\\s+of\\s+[\\w\\s-]{1,30})?)(?:\\s+(?:over|on|in|for|per|at|from)\\s+[\\w\\s-]{1,30})?$", "i");
const START = "^\\s*(?:(?:and|so|now|then|also|okay|ok|well|the|a|an|your|its)\\s+)*";
/** "Blur radius 12", "with a slope blur at intensity 0.25". */
const RIGHT_BEFORE = new RegExp("(?:" + START + "|\\b(?:at|with)\\s+)(" + SETTING_NAME + ")(?:\\s+of)?$", "i");
const ONLY_SETTING = new RegExp(START + "(?:for\\s+(?:the\\s+)?)?(" + SETTING_NAME + ")$", "i");
const IS_SETTING = new RegExp("^" + SETTING + "$", "i");
const NAMES_SETTING = new RegExp("\\b" + SETTING + "\\b", "i");
const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SPOKEN = [...SMALL, ...TENS, "hundred", "thousand"].join("|");
const SPOKEN_RUN = new RegExp(String.raw `\b(?:(?:minus|negative|a(?=\s+(?:hundred|thousand)))\s+)?(?:${SPOKEN})(?:(?:-|\s+)(?:(?:and|point|minus|negative)\s+)?(?:${SPOKEN}))*\b`, "gi");
/** "zero point two five" as 0.25. Several numbers in a row, or anything else that is no number, stays as it is. */
function spoken(run) {
    const w = run.toLowerCase().split(/[\s-]+/);
    const out = [];
    let i = 0;
    while (i < w.length) {
        if (out.length && w[i] === "and") {
            out.push("and");
            i++;
        }
        // Two numbers without a word between them can be one, or two.
        else if (out.length && !/^(?:minus|negative)$/.test(w[i]))
            return run;
        let sign = "";
        if (/^(?:minus|negative)$/.test(w[i])) {
            if (out.length && out[out.length - 1] !== "and")
                return run;
            sign = "minus ";
            i++;
        }
        if (w[i] === "a")
            i++;
        let [whole, part, any] = [0, 0, false];
        const below100 = () => {
            const t = TENS.indexOf(w[i]);
            if (t >= 0) {
                part += 20 + 10 * t;
                i++;
                const o = SMALL.indexOf(w[i]);
                if (o > 0 && o < 10) {
                    part += o;
                    i++;
                }
                return true;
            }
            const s = SMALL.indexOf(w[i]);
            if (s >= 0) {
                part += s;
                i++;
                return true;
            }
            return false;
        };
        for (;;) {
            if (any && w[i] === "and" && /hundred|thousand/.test(w[i - 1]) && (SMALL.includes(w[i + 1]) || TENS.includes(w[i + 1])))
                i++;
            const read = (!any || /hundred|thousand|and/.test(w[i - 1])) && below100();
            if (w[i] === "hundred") {
                part = Math.max(1, part) * 100;
                i++;
                any = true;
                continue;
            }
            if (w[i] === "thousand") {
                whole += Math.max(1, part) * 1000;
                part = 0;
                i++;
                any = true;
                continue;
            }
            if (!read)
                break;
            any = true;
        }
        if (!any)
            return run;
        let digits = String(whole + part);
        if (w[i] === "point") {
            i++;
            let tail = "";
            for (;;) {
                const was = i;
                part = 0;
                if (!below100())
                    break;
                tail += String(part);
                if (i === was)
                    break;
            }
            if (!tail)
                return run;
            digits += `.${tail}`;
        }
        out.push(sign + digits);
    }
    return out.join(" ");
}
/** What is one amount in two pieces, in one: "1 minute and 30 seconds", "between a depth of 5 and 20". */
const TWO_UNITS = new RegExp(String.raw `(?<!\d[.,])\b(\d+(?:\.\d+|,\d{1,2}(?!\d))?)\s*(${UNIT})\s+(?:and\s+)?(\d+(?:\.\d+|,\d{1,2}(?!\d))?)\s*(${UNIT})(?!\w)(?!\s+(?:later|after|before|earlier))`, "gi");
const AMOUNT = String.raw `(?:minus\s|[-−])?\d*\.?\d+(?:\s*${UNIT}(?!\w))?`;
const START_END = new RegExp(String.raw `\bstarts?\s+(?:off\s+)?(?:at|with)\s+(${AMOUNT})\s+and\s+(?:then\s+)?(?:ends?|goes)\s+(?:up\s+|down\s+)?(?:at|to|with)\s+(?=${AMOUNT})`, "gi");
const BETWEEN_OF = new RegExp(String.raw `\b(between|from)\s+(an?\s+(?:[\w-]+\s+){1,4}?)of\s+(?=${AMOUNT}\s+(?:and|to)\s+${AMOUNT})`, "gi");
function together(text) {
    return text
        .replace(/\b(?:um+|uh+|erm*)\b,?\s*/gi, "")
        .replace(TWO_UNITS, (all, a, u, b, v) => {
        const [x, y] = [DIM[unitOf(u)], DIM[unitOf(v)]];
        const [first, second] = [a, b].map((n) => Number(n.replace(",", ".")));
        if (!x || !y || x[0] !== y[0] || second * y[1] >= x[1])
            return all;
        const sum = first * x[1] + second * y[1];
        // 1.2 s, but 90 s: a part of a minute is no number people use.
        return x[1] / y[1] >= 100 && unitOf(u) !== "min" ? `${round3(sum / x[1])} ${unitOf(u)}` : `${round3(sum / y[1])} ${unitOf(v)}`;
    })
        .replace(/\b(\d+)\s+min(?:ute)?s?\s+(\d{1,2})(?=\s*(?:$|[.,;!?]))/gi, (all, m, s) => (Number(s) < 60 ? `${Number(m) * 60 + Number(s)} seconds` : all))
        .replace(START_END, "is from $1 to ")
        .replace(BETWEEN_OF, "$2$1 ");
}
/** The text as the rules read it: spoken numbers in digits, and "two and a half" in one. */
export function digits(text) {
    return together(text
        .replace(SPOKEN_RUN, (run, at) => {
        const after = text.slice(at + run.length);
        // "this one", "one of them": no number. "to one", "one second" are.
        if (/^one$/i.test(run) && !/^\s+and a half\b/i.test(after) && (/^\s+of\b/i.test(after) || !(/\b(?:to|at|of|by|be|is|minus|with)\s+$/i.test(text.slice(0, at)) || new RegExp(`^\\s+${UNIT}(?!\\w)`, "i").test(after))))
            return run;
        return spoken(run);
    })
        .replace(/\b(\d+)\s+point\s+(\d+)\b/gi, "$1.$2")
        .replace(/\b(\d+) and a half\b/gi, "$1.5")
        .replace(/\b(?:an?|1|one) (second|minute|hour|day|week|month|year) and a half\b/gi, "1.5 $1s")
        .replace(/\bhalf an? (second|minute|hour)\b/gi, "0.5 $1s")
        .replace(/\b(\d+(?:\.\d+)?)\s+(hundred|thousand|million)\b/gi, (_, n, by) => String(round3(Number(n) * { hundred: 100, thousand: 1000, million: 1e6 }[by.toLowerCase()]))));
}
const NUMBER = String.raw `(?:\d+\/\d+|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+[.,]\d+|\d+|\.\d+)`;
const ITEM = new RegExp(String.raw `((?:minus|negative)\s+|[-−])?(${NUMBER})(?:\s*-?(${UNIT}))?(?![\p{L}\p{N}_]|[.:/]\d)`, "iuy");
const PLACE = "(?:frame|layer|step|keyframe|version|slot|number|line|page|chapter|part|level|scene|row|column|track|channel|episode|lesson|option|day|player|figure|blender|godot|unity|unreal|figma|maya)";
const PLACE_BEFORE = new RegExp(`\\b${PLACE}s?\\s+$`, "i");
const SMALL_WORDS = new Set("a an and are as at be because before but by down each every first for from high if in into is it long now of off on once only or out over per so than that the then this to tall thick too under up when where which while who wide with without more less better here there today please instead anyway also maybe feels looks works seems sounds should would can will does has makes gives".split(" "));
/** Does this text write a decimal with a comma somewhere? Then "1,500" can be 1.5 and 1500. */
const COMMA_DECIMAL = /\b0,\d*[2-9]\d*\b|\b\d+,(?:\d{1,2}|\d{4,})\s*(?:%|px|ms|s|seconds?|m|meters?)(?!\w)/i;
function numberOf(raw, comma) {
    if (raw.includes("/"))
        return { n: raw, doubt: false };
    const thousands = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(raw);
    if (thousands)
        return { n: raw.replaceAll(",", ""), doubt: comma || /^\d{3},\d{3},\d{3}$/.test(raw) };
    const plain = raw.replace(",", ".").replace(/^\./, "0.").replace(/^0+(?=\d)/, "");
    // "45,45" can be two numbers. "0,3" can not.
    return { n: plain, doubt: raw.includes(",") ? !comma && (!/^0,\d+$/.test(raw) || /^0,[01]$/.test(raw)) : comma && /^\d{1,3}\.\d{3}$/.test(raw) };
}
function numbersIn(t, comma) {
    const out = [];
    const item = (at) => {
        ITEM.lastIndex = at;
        const m = ITEM.exec(t);
        if (!m)
            return undefined;
        const { n, doubt } = numberOf(m[2], comma);
        return { part: { n: `${m[1] && Number(n) !== 0 ? "-" : ""}${n}`, unit: m[3] ? unitOf(m[3]) : "" }, end: at + m[0].length, doubt, signed: !!m[1], raw: m[2] };
    };
    for (let i = 0; i < t.length; i++) {
        if (!/[\d.\-−mn]/i.test(t[i]) || !/^(?:(?:minus|negative)\s+|[-−])?\.?\d/i.test(t.slice(i, i + 14)))
            continue;
        const skip = () => { while (/[\w.,/:]/.test(t[i + 1] ?? ""))
            i++; };
        // Part of a name, a version, a clock time or a price.
        if (/[\p{L}\p{N}_.#/$€£-]$/u.test(t.slice(0, i)) || /\d[:,]$/.test(t.slice(0, i))) {
            skip();
            continue;
        }
        const one = item(i);
        if (!one) {
            skip();
            continue;
        }
        const before = t.slice(Math.max(0, i - 24), i);
        if (!one.signed && PLACE_BEFORE.test(before)) {
            // "frames 10 to 20" are two places.
            const second = /s\s+$/i.test(before) ? /^\s*(?:to|and|through|-)\s*(?=\d)/i.exec(t.slice(one.end)) : null;
            i = ((second && item(one.end + second[0].length)?.end) || one.end) - 1;
            continue;
        }
        const num = { at: i, end: one.end, shape: "one", parts: [one.part], per: "", doubt: one.doubt };
        const lead = /\b(from|between)\s+$/i.exec(before);
        if (lead)
            num.at -= lead[0].length;
        let last = one;
        for (;;) {
            const rest = t.slice(num.end);
            const sep = /^(?:\s*(?:x|×)\s*|\s+by\s+)(?=[-−.\d])|^\s+to\s+(?=(?:minus\s|negative\s|[-−.])?\d)|^\s*[–—-]\s*(?=\d)|^\s+(?:and|or(?:\s+even)?)\s+(?=(?:minus\s|negative\s|[-−.])?\d)|^,\s*(?=(?:minus\s|negative\s|[-−.])?\d)|^\s+(?=(?:minus\s|negative\s|[-−.])?\d)/i.exec(rest)?.[0];
            if (!sep)
                break;
            const word = sep.trim().toLowerCase().replace(/\s+even$/, "");
            const next = item(num.end + sep.length);
            if (!next) {
                if (word !== "and" && word !== "or" && word !== ",")
                    num.doubt = true;
                break;
            }
            // "to 5, 10 is too much", "0.6 meters, 0.8 is": the next number begins something new.
            if (word === "," && ((last.part.unit && !next.part.unit) || /^\s*(?:is|are|was|were|looks|feels|would)\b/i.test(t.slice(next.end))))
                break;
            let shape;
            if (/^(?:x|×|by)$/.test(word))
                shape = "size";
            else if (word === "to")
                shape = lead?.[1].toLowerCase() === "from" ? "from" : "range";
            // "12, 12, 0 and 0" is one list to its end.
            else if (word === "and" && num.shape === "list" && num.parts.length > 1 && END.test(t.slice(next.end)))
                shape = "list";
            else if (word === "and" && num.shape === "list" && /^\s*(?:are|is|were|all|both|look|feel|would)\b/i.test(t.slice(next.end))) {
                num.doubt = true;
                break;
            }
            else if (word === "and") {
                if (lead?.[1].toLowerCase() !== "between")
                    break;
                shape = "between";
            }
            else if (word === "or")
                shape = "or";
            else if (word === "" || word === ",") {
                if (word === "" && next.signed && /minus/i.test(t.slice(num.end, num.end + 8)))
                    num.doubt = true;
                if (word === "" && /^\d{1,3}$/.test(last.raw) && /^\d{3}$/.test(next.raw))
                    num.doubt = true;
                shape = "list";
            }
            else
                shape = "range";
            if (num.shape !== "one" && num.shape !== shape) {
                if (shape === "list" && word === ",")
                    break;
                num.doubt = true;
            }
            num.shape = shape;
            num.parts.push(next.part);
            num.doubt ||= next.doubt;
            num.end = next.end;
            last = next;
        }
        const after = t.slice(num.end);
        if (num.shape === "list" && /^\s*(?:is|are|was|were|looks?|feels?|would|people|times)\b/i.test(after))
            num.doubt = true;
        // "5 plus 3", "2 thirds", "3 dozen": the number alone says something else.
        if (/^\s*(?:plus|minus|times|divided|[+*/]\s*\d|(?:a |one )?(?:half|halves|quarters?|thirds?|fourths?|fifths?|tenths?|hundredths?|thousandths?|dozen|billion)\b)/i.test(after))
            num.doubt = true;
        const per = /^\s*(?:per|\/)\s*(second|sec|s|minute|min|frame)\b/i.exec(after);
        if (per) {
            num.per = /^s/i.test(per[1]) ? "s" : /^m/i.test(per[1]) ? "min" : "frame";
            num.end += per[0].length;
        }
        const noun = /^\s+([a-z][a-z-]+)/i.exec(t.slice(num.end))?.[1].toLowerCase();
        if (noun && !per && !num.parts[num.parts.length - 1].unit && !SMALL_WORDS.has(noun)) {
            num.noun = noun;
            num.counted = num.parts[0].n === "1" ? noun : /^\s+((?:[a-z-]{3,}\s+)?[a-z-]{2,}[a-rt-z]s)\b/i.exec(t.slice(num.end))?.[1].toLowerCase();
            if (num.counted && /^\S+s\s/.test(num.counted))
                num.counted = noun;
            if (num.shape === "list")
                num.doubt = true;
        }
        // "the spacing between the 3 cards" is about the cards that are there.
        if (!(num.noun && num.shape === "one" && /\bthe\s+$/i.test(before)))
            out.push(num);
        i = num.end - 1;
    }
    return out;
}
const show = (n) => {
    const units = new Set(n.parts.map((p) => p.unit).filter(Boolean));
    const last = n.parts[n.parts.length - 1].unit;
    const per = n.per ? `/${n.per}` : "";
    if (n.shape === "one")
        return `${n.parts[0].n}${last ? ` ${last}` : ""}${per}`;
    // One unit at the end holds for all of them.
    const same = units.size <= 1 && (n.shape !== "list" || !units.size || n.parts.every((p) => p.unit));
    const joint = { list: ", ", size: " x ", or: " or ", from: " to ", range: "-", between: "-" }[n.shape];
    const all = n.parts.map((p) => (same || !p.unit ? p.n : `${p.n} ${p.unit}`));
    return `${all.join(joint === "-" && n.parts.some((p) => p.n.startsWith("-")) ? " to " : joint)}${same && units.size ? ` ${[...units][0]}` : ""}${per}`;
};
const DET = "(?:the|a|an|its|their|your|our|his|her|this|that|each|every|both|all|my)";
const SET = "(?:set|change|put|turn|make|increase|decrease|reduce|lower|raise|use|keep|bring|bump|drop|adjust|leave|crank|dial)";
const SETS = new RegExp(`\\b${SET}\\b`, "i");
const SET_VERB = new RegExp(`(?<!\\b(?:the|a|an|this|that)\\s)\\b${SET}\\b(?! sure\\b)`, "gi");
/** Movements that say themselves what is measured: "rotate it by 90 degrees". */
const MEASURE = "(?:rotate|scale|move|offset|extrude|inset|resize|shift|nudge|spin|tilt)";
const ANIMATE = "(?:animate|fade|tween|transition|slide|blend|grow|shrink|move|spin|rotate|scale|pop)";
/** Words that name nothing, and verbs. "The drag" is a name all the same. */
const NOTHING = /^(?:is|are|was|has|have|had|then|it|its|this|that|they|them|you|we|i|there|he|she|what|which|who|because|if|when|people|someone|everybody|everyone|my|our|not|no|go|goes|going|wait|see)$/i;
const ACT = /^(?:come|click|select|press|hit|open|add|create|insert|drag|choose|pick|type|name|delete|remove|copy|paste|save|export|import|enable|disable|connect|bake|render|apply|switch|check|call|place|look|move|rotate|scale)$/i;
const noName = (w) => NOTHING.test(w) || ACT.test(w);
const DENY = /\b(?:don'?t|do not|never|avoid|not|n't|shouldn'?t|mustn'?t|can'?t|cannot|won'?t|isn'?t|aren'?t|wasn'?t|doesn'?t|wouldn'?t|without|instead of|rather than|than)\b/i;
/** Not what to do, but what somebody did or could do. */
const NOT_NOW = new RegExp(`\\b(?:if|when|unless|whenever)\\s+(?:you|we|i|they|people|someone)\\s+(?:\\w+\\s+)?${SET}\\b|\\b(?:at first|originally|by default|used to|last time|last week|previously|had)\\b`, "i");
/** Of all that stands before a number, the part since the speaker began to talk about himself or to somebody. */
const SINCE = /\b(?:but|instead|whereas|i|we|you|let'?s)\b/i;
const PEOPLE = "(?:people|folks|beginners|newcomers|newbies|artists|designers|developers|programmers|animators|creators|students|tutorials|guides|courses|videos|websites|sites|channels)";
const DO_SET = "(?:sets?|puts?|uses?|using|leaves?|keeps?|makes?|cranks?|turns?|raises?|lowers?|goe?s?|runs?|says?|told|tells?|thinks?|recommends?|picks?|chooses?|sets? up|swears? by)";
/** What other people do is no advice of the speaker. */
const OTHERS = new RegExp("\\b(?:" + PEOPLE + "|every(?:one|body)|some(?:one|body)|others|(?:most|many|some|a lot of|lots of|plenty of|other)\\s+(?:of\\s+(?:the|these|those)\\s+)?(?!of\\b)(?:[\\w-]+\\s+)?[\\w-]+s)\\s+(?:[\\w'-]+\\s+){0,4}?" + DO_SET + "\\b", "i");
/** One person who is not the speaker, and what he does himself. What a teacher says to do can be the advice of the lesson. */
const SOMEBODY = "(?:an?|my|our|one of (?:my|our)) (?:[\\w-]+ )?(?:friend|colleague|co-?worker|neighbou?r|brother|sister|cousin|boss|teacher|mate|buddy|dad|mum|mom|mother|father|wife|husband|flatmate|roommate|student)s?\\b";
const ONE_DOES = new RegExp("\\b" + SOMEBODY + "\\s+(?:(?!(?:told|tells?|taught|teaches|says?|said|showed|shows|recommend\\w*|asked|wants?)\\b)[\\w'-]+\\s+){0,4}?(?:sets?|puts?|uses?|leaves?|keeps?|makes?|cranks?|turns?|raises?|lowers?|goe?s?|went|runs?|ran|has|had|likes?|prefers?|picks?|chooses?|swears? by)\\b", "i");
const PEOPLE_DO = new RegExp("\\b(?:" + PEOPLE + "|every(?:one|body)|some(?:one|body)|others)\\s+(?:[\\w'-]+\\s+){0,4}?" + DO_SET + "\\b", "i");
const SLIP = /\b(?:accidentally|mistakenly|wrongly|by (?:accident|mistake)|(?:mistake|error) (?:[\w-]+ ){0,3}(?:is|was|to)|(?:i|we)(?:'ve| have)? (?:once|tried))\b/i;
const LONG_AGO = /\b(?:in|on) (?:the|my|our|an?) (?:very )?(?:other|old|older|last|first|previous|earlier) (?:[\w-]+ )?(?:video|version|tutorial|lesson|episode|try|attempt|test|take|project|game|build|draft)\b/i;
const WAS_SET = /\b(?:was|were) (?:set|at)\b/i;
/** "You could set it to 50, but it would tear." */
const COULD = new RegExp(`\\b(?:could|might|would)\\b.*\\b${SET}\\b|\\b(?:could|might) (?:want to )?go\\b`, "i");
const BUT = /^[^.!?;]*?\bbut\b/i;
/** What is said about a value that is wrong, right behind it. */
const POOR = "(?:(?:is|was|are|were|looks?|looked|feels?|felt|seems?|sounds?|would (?:be|look|feel))\\s+(?:(?!not\\b|never\\b)[\\w-]+\\s+){0,2}?(?:wrong|bad|ugly|weird|terrible|awful|horrible|cheap|broken|sticky|robotic|unnatural|a mistake|too(?! bad\\b) \\w+)|(?:kills?|destroys?|ruins?|breaks?(?! up)|wrecks?|spoils?|clips?|clipped|crashe[sd]|exploded|froze|burns?|(?:does|do|did|wo|will)\\s?(?:n'?t|not) work)\\b)";
const POOR_HERE = new RegExp("^(?:(?!\\b(?:if|or|otherwise|because|when|until|unless|so|since|as|before|after|not)\\b)[^.;!?,\\d])*,?\\s*\\b(?:which|(?:and |but )?(?:then )?(?:that|this|it))\\s+(?:just |really |simply )?" + POOR, "i");
const POOR_NEXT = new RegExp("^(?:(?:and|but|yeah|honestly|no)[\\s,]+)*(?:that|this|it|which)\\s+(?:just |really |simply )?" + POOR, "i");
const plainIs = (t) => t.replace(/\b(that|this|it|which)'s\b/gi, "$1 is");
/** "Stay at 0.7", behind a number that is not to be taken. */
const RATHER = /(?:^|\b(?:stay|stick|keep (?:it|this|that)|leave (?:it|this|that)|set (?:it|this|that)|put (?:it|this|that)|make (?:it|this|that)|(?:go|goes|went|came)(?: with| for| down| up| back)?|used?|take|pick|prefer|but))\s*(?:at|near|around|with|to|by|below|under)?\s*$/i;
/** "For the final render, go down to 0.03": the setting that was just named has another value in another case. */
const OTHER_CASE = /^(?:(?:and|but)\s+)?(?:for|on|in)\s[^,.]{1,40},\s*(?:(?:i|we|you)(?:'d| would| can)?\s+)?go\b/i;
const LIMIT = /\s*\b(under|below|above|over|at least|at most|less than|more than|within|no more than)\s*$/i;
const HEDGE = /(?:\s*\b(?:about|around|roughly|approximately|exactly|like|something like|only|just|say|precisely|almost|nearly|maybe|even))+\s*$/i;
const COMPARED = /^\s*(?:(?:[a-z]+\s+)?(?:below|above|brighter|darker)\s*(?:$|[.,;!?])|(?:more|less|fewer|longer|shorter|later|earlier|faster|slower|bigger|smaller|higher|larger|wider)\b)/i;
const IN_PLACE = new RegExp(`\\b(?:at|on|in|by|from|after|before) (?:the )?${PLACE} \\d+\\b`, "gi");
/** The words of a name, and x, y, z, which are names of their own. */
function nameOf(raw) {
    const w = (raw.replace(IN_PLACE, " ").toLowerCase().normalize("NFC").match(/[\p{L}\p{N}][\p{L}\p{N}_.#-]*/gu) ?? []).filter((x) => !/^(?:each|every|both)$/.test(x)).map((x) => x.replace(/[.-]+$/, ""));
    const own = w.filter((x, i) => /^[xyz]$/.test(x) || (/^(?:in|out)$/.test(x) && /^(?:fade|ease|zoom)$/.test(w[i - 1] ?? "")) || (x.length > 1 && !STOP.has(x)));
    return own.slice(0, 4).join(" ").slice(0, 100);
}
/** A sentence with more numbers than this is a table or a mess. */
const MOST_NUMBERS = 16;
const DONE = { setting: "set", using: "use", putting: "put", keeping: "keep", changing: "change", making: "make", turning: "turn", raising: "raise", lowering: "lower" };
const DOING = new RegExp(`\\b(I|we|you)(?:'m|'re| am| are)\\s+(?:(?:just|now|also|gonna be|going to be)\\s+)*(${Object.keys(DONE).join("|")})\\b`, "gi");
/** A sentence is read for itself, and before that when it may correct the ones in front of it: the last few are remembered. */
const lately = new Map();
function readOf(sentence, comma) {
    const key = `${comma} ${sentence}`;
    let got = lately.get(key);
    if (!got) {
        // "I'm setting it to 5" says the same as "I set it to 5".
        const t = digits(sentence.replaceAll("’", "'").replace(/\bapprox\b\.?/gi, "approximately").replace(DOING, (_, who, verb) => `${who} ${DONE[verb.toLowerCase()]}`));
        got = { t, reads: readNumbers(t, numbersIn(t, comma).slice(0, MOST_NUMBERS)) };
        if (lately.size >= 8)
            lately.clear();
        lately.set(key, got);
    }
    return { t: got.t, reads: got.reads.map((r) => ({ ...r })) };
}
/** What each number in a sentence belongs to. No name, no value. */
function readNumbers(t, nums) {
    const out = [];
    let since = 0;
    for (const [k, num] of nums.entries()) {
        const left = t.slice(since, num.at);
        since = num.end;
        const right = t.slice(num.end);
        const pieces = left.split(/[,;]\s+|:\s+(?=\S)|\.{2,}\s*|[.!?]\s+|\s+(?:and|but|so|then|because|or|while|plus)\s+/i);
        let seg = pieces[pieces.length - 1];
        const prior = pieces[pieces.length - 2]?.trim() ?? "";
        const r = { num };
        out.push(r);
        const linked = pieces.length === 2 && !/\bbut\s*$/i.test(left) && !!out[k - 1]?.denied && !SETS.test(seg);
        if (DENY.test(seg.replace(LIMIT, "")) || /^(?:never|don'?t)$/i.test(prior) || linked || NOT_NOW.test(seg) || /^\s*(?:(?:before|at first|originally|by default|last time)\s*(?:$|[.,!?]|and\b)|instead of me)/i.test(right) || /\?\s*$/.test(right))
            r.denied = true;
        const before = t.slice(Math.max(0, num.at - 240), num.at).split(/[.!?]\s+/).pop();
        const own = before.split(SINCE).pop();
        const clause = before.split(/\b(?:but|so|instead)\b/i).pop();
        const might = COULD.test(seg) && BUT.test(right);
        r.poor = might || PEOPLE_DO.test(own) || SLIP.test(clause);
        r.others = OTHERS.test(own) || PEOPLE_DO.test(own) || ONE_DOES.test(own);
        if (r.poor || r.others || WAS_SET.test(own) || LONG_AGO.test(clause))
            r.denied = true;
        if (COMPARED.test(right))
            continue;
        seg = seg.replace(HEDGE, "");
        if (r.denied)
            seg = seg.replace(/\s+(?:not|never)\s*$/i, "").replace(/\b(set|put|use|leave|keep|make|crank|turn|raise|lower)s\b/gi, "$1");
        const unit = num.parts[num.parts.length - 1].unit;
        // "Over 0.4 seconds" is how long, and no limit.
        const limit = /\bover\s*$/i.test(seg) && TIME.has(unit) ? null : LIMIT.exec(seg);
        if (limit)
            seg = seg.slice(0, limit.index).replace(HEDGE, "");
        const joined = num.shape === "from" || num.shape === "between" || !!limit;
        const named = nameFor(seg.trimEnd(), right, num, unit, joined, k ? out[k - 1] : undefined, left, t.slice(0, num.at), prior);
        const name = named && nameOf(named);
        if (name)
            r[r.denied ? "about" : "name"] = limit ? `${name} ${limit[1].toLowerCase()}` : name;
    }
    return out;
}
const END = /^\s*(?:$|[.,;!?)]|and\b|so\b|for\b|but\b|because\b|then\b)/i;
/** Behind a number that says what something is, nothing may follow that makes it another number. */
const GOES_ON = /^\s*(?:wide|high|tall|thick|long|deep|big|large|to|on|in|at|when|if|per|or|with|while|now|here|before|after|until|by|as|which|unless|instead|of course|from (?:the )?(?:left|right|top|bottom|start|side|front|back)|is (?:enough|plenty|fine|good|right|what|all|perfect|ok|okay|safe)|works?)\b/i;
const closes = (right) => END.test(right) || GOES_ON.test(right);
/** Lengths and angles are also what rooms and roads have. */
const WORLDLY = new Set(["°", "m", "cm", "mm", "in"]);
function nameFor(seg, right, num, unit, joined, before, left, all, prior) {
    let m;
    // "Increase it by 20 percent" does not say how much it is then.
    if (/\b(?:increase|decrease|reduce|lower|raise|bump|boost|drop|dial|turn)\b.*\bby$|\b(?:make|set)\b.*\b(?:\w{3,}er|more|less)\s+by$/i.test(seg))
        return undefined;
    // emit(20)
    if ((m = /([A-Za-z_]\w*)\($/.exec(seg)) && /^\)/.test(right))
        return m[1];
    // opacity: 0.5, duration = 0.3
    if ((m = /^\s*(?:(?:local|const|let|var|and)\s+)?([A-Za-z][\w.-]*(?:\s+[\w-]+){0,2})\s*[:=]$/.exec(seg)) && END.test(right) && !NOTHING.test(m[1]))
        return m[1];
    const verbs = [...seg.matchAll(SET_VERB)];
    const verb = verbs[verbs.length - 1];
    const rest = verb ? seg.slice(verb.index + verb[0].length) : undefined;
    // a delay of 80 ms, an opacity of 40%
    if ((m = /(?:^|.*\b)(a|an|the|its|with|use|to|set|change)\s+((?:[\w-]+\s+){1,4})of$/i.exec(seg))) {
        const own = m[2].trim();
        if (/\b(?:group|couple|total|team|bunch|set|list|lot|kind|pair|out|one|some|most|instead|top|end|side|middle|because|tree|room|crowd)$/i.test(own))
            return undefined;
        // "At a speed of 30 the trail breaks" tells what happens then.
        if (/^\s*at\s+an?\b/i.test(seg) && !closes(right))
            return undefined;
        return /^an?$/i.test(m[1]) ? (num.noun && !verb ? undefined : own) : verb ? own : undefined;
    }
    // The glow lasts 300 ms. The drag should be 2. The radius goes from 8 to 16.
    const says = /^(.*?)\s*\b((?:(?:should|must|needs? to|has to|have to|can|will)\s+(?:also\s+|still\s+)?)?(?:(?:is|are|be) at|is|are|be|lasts?|takes?|runs? (?:for|at)|stays? (?:for|at)|goes (?:up |down )?to|goes|went|lies at|sits at)|(?:should|must|will) stay)$/i.exec(seg);
    if (says) {
        const [subject, how] = [says[1], says[2]];
        const must = /^(?:should|must|needs?|has|have)\b/i.test(how);
        const goes = /\b(?:goes|went)\b/i.test(how);
        if (/goes$|went$/i.test(how) && num.shape !== "from")
            return undefined;
        // "If the size is 3": not said to be so.
        if (!must && /\b(?:if|when|whenever|whether|unless|suppose|imagine|assuming|asks?|asked|(?:might|may|could|would) (?:think|say|expect))\b/i.test(subject))
            return undefined;
        const setting = num.noun ? undefined : NAMED_SETTING.exec(subject)?.[1];
        if (setting && !/^(?:min|h|km)$/.test(unit) && (must || closes(right)))
            return setting;
        if (!must && !goes && !joined && (!unit || LIFE.has(unit)))
            return undefined;
        if (!must && !goes && WORLDLY.has(unit) && !/^\s*(?:wide|high|tall|thick|long|deep|big|large)\b/i.test(right) && !/\bat$/i.test(how))
            return undefined;
        if (must && (LIFE.has(unit) && unit !== "min") || num.noun || /^\s*(?:below|above|away|apart|ago|left|old|behind|outside)\b/i.test(right))
            return undefined;
        // "4 px down and 12 px blur" is more than one thing.
        if (!must && !goes && !closes(right))
            return undefined;
        const known = new RegExp(`(?:^|.*\\b)(?:the|a|an|its|your|each|every)\\s+((?:[\\w-]+\\s*){1,5})$`, "i").exec(subject)?.[1];
        const np = known ?? /^\s*(?:(?:and|now|so|then|also|okay|ok)\s+)*((?:[\w-]+\s*){1,3})$/i.exec(subject)?.[1];
        if (!np || np.trim().split(/\s+/).some((w) => (known ? NOTHING.test(w) : noName(w)) || /^(?:to|thing|video|tutorial|lesson|part|mine|yours|friend|brother|sister|here|there)$/i.test(w)))
            return undefined;
        return np;
    }
    // Blur radius 12 is enough. Scroll speed, 0.6. Cooling rate, I use 0.9.
    if (!num.noun && closes(right)) {
        if ((m = RIGHT_BEFORE.exec(seg)))
            return m[1];
        if ((!seg.trim() || /^\s*(?:i|we|you)\s+(?:would\s+)?(?:use|take|go with|like)$/i.test(seg)) && (m = ONLY_SETTING.exec(prior)))
            return m[1];
    }
    // stay around 12 for the wave height
    if (!num.noun && /\b(?:stay|keep it|use|take|go)\s*(?:at|with|to|for|near)?$/i.test(seg) && (m = new RegExp("^\\s*for\\s+(?:the|your)\\s+(" + SETTING_NAME + ")\\s*(?:$|[.,;!?])", "i").exec(right)))
        return m[1];
    // an opacity from 0 to 0.6
    if (joined && num.parts.length > 1 && (m = new RegExp("\\b(?:a|an|the|its|with)\\s+(" + SETTING_NAME + ")$", "i").exec(seg)))
        return m[1];
    const to = /(?:\b(?:to|at)|=)$/i;
    if (rest !== undefined) {
        if (to.test(rest) || joined || (/\bby$/i.test(rest) && /^(?:increase|decrease|reduce|lower|raise|bump|drop)$/i.test(verb[0]) === false)) {
            const own = rest.replace(to, "").trim();
            // Too long to be a name: something else stands between.
            if (/\b(?:is|are|should|which|who)\b/i.test(own) || own.split(/\s+/).length > 9)
                return undefined;
            if (nameOf(own))
                return own;
            // with the threshold set to 3
            if (/^set$/i.test(verb[0]) && (m = /\b(?:the|its|a|an|your|with)\s+((?:[\w-]+\s+){1,3}?)(?:(?:is|are|was|were|be)\s+)?$/i.exec(seg.slice(0, verb.index))))
                return m[1];
            return topicOf(all);
        }
        // use 8 leaves
        if (/^use$/i.test(verb[0]) && !rest.trim())
            return num.noun ? num.counted : topicOf(all);
        // make the button 24 by 24 px
        if (/^(?:make|set|keep)$/i.test(verb[0]) && unit && (m = new RegExp(`^\\s+${DET}\\s+((?:[\\w-]+\\s*){1,3})$`, "i").exec(rest)))
            return m[1];
    }
    if (num.noun && /\b(?:add|use|create|insert)\b.*\bwith$/i.test(seg))
        return num.counted;
    if (/\b(?:emit|spawn|draw)$/i.test(seg))
        return num.counted;
    // tween it back in 0.12 seconds: the verb can stand before another number
    if (TIME.has(unit) && !LIFE.has(unit) && /\b(?:in|over|for)$/i.test(seg)) {
        const whole = all.split(/[.!?;]\s+/).pop().trimEnd();
        if ((m = new RegExp(`\\b(?:the|a|an|each|every|your)\\s+((?:[\\w-]+\\s+){1,2}${ANIMATE}s)\\b[^,;]{0,40}$`, "i").exec(whole)))
            return m[1];
        if ((m = new RegExp(`\\b(${ANIMATE})\\s+(?:(?:it|them|this|that|the|a|an|each|every|your|its)\\s+)?([^,;]{0,40})\\s(?:in|over|for)$`, "i").exec(whole)))
            return `${m[1]} ${m[2].replace(/\b(?:to|from|back|out|in|away|up|down|over)\b.*$/i, "")}`;
    }
    if (TIME.has(unit) && !LIFE.has(unit) && (m = /\b(fade|zoom|ease)s?\s+(in|out)\s+(?:in|over|for)$/i.exec(seg)))
        return `${m[1]} ${m[2]}`;
    if (unit === "fps" && /\b(?:at|in|with)$/i.test(seg) && !/\b(?:ran|was|were|dropped|had)\b/i.test(seg))
        return "frame rate";
    if (num.shape === "from" && (m = new RegExp(`\\b${ANIMATE}\\s+(?:${DET}\\s+)?((?:[\\w-]+\\s*){1,4})$`, "i").exec(seg)))
        return m[1];
    // rotate the torus by 90 degrees, scale it to 1.2
    if ((m = new RegExp(`\\b(${MEASURE}|delay)\\b\\s*((?:[\\w'-]+\\s+){0,5}?)(?:(?:up|down|left|right|out|back|in|forward|away)\\s*)?(?:(?:by|to)\\s)?$`, "i").exec(`${seg} `))) {
        const scaled = /^scale$/i.test(m[1]) && /\bto$/i.test(seg);
        if ((unit && !TIME.has(unit)) || (unit === "frames" && /^(?:offset|shift|move)$/i.test(m[1])) || (TIME.has(unit) && /^delay$/i.test(m[1])) || (scaled && !unit))
            return m[2].trim().split(/\s+/).some((w) => noName(w) && !/^(?:it|its|them|this|that)$/i.test(w)) ? undefined : `${m[1]} ${m[2]}`;
    }
    // ... to 1920 and the height to 1080
    if (before?.name && !before.denied && (to.test(seg) || joined) && (m = /(?:^|,\s*|\b(?:and|plus|then|with)\s+)(the\s+|its\s+|a\s+)?((?:[\w-]+\s+){0,3}[\w-]+)\s+(?:to|at)$/i.exec(`${left.replace(HEDGE, "").replace(LIMIT, "").trimEnd()}${joined ? " to" : ""}`))) {
        if (!m[2].split(/\s+/).some((w) => (m[1] ? NOTHING.test(w) : noName(w)) || /^(?:to|at|up|down|on|in)$/i.test(w)))
            return m[2];
    }
    // set the width and height to 48 px
    const two = before === undefined || !before.denied ? new RegExp(`\\b${SET}\\s+(?:${DET}\\s+)?([\\w-]+(?:\\s+[\\w-]+)?)\\s+and\\s+(?:${DET}\\s+)?([\\w-]+(?:\\s+[\\w-]+)?)\\s+to$`, "i").exec(left.replace(HEDGE, "").trimEnd()) : null;
    if (two && ![two[1], two[2]].some((w) => w.split(/\s+/).some(noName)))
        return `${two[1]} ${two[2]}`;
    if (/\b(?:i|we|you|let'?s)\s+(?:would\s+)?(?:use|take|pick|choose|go with)$/i.test(seg))
        return num.noun ? undefined : topicOf(all);
    return undefined;
}
/** "For the drag I use 2", "LightEmission, put it at 1". */
function topicOf(all) {
    const s = all.split(/[.!?;]\s+/).pop();
    return (/^(?:(?:and|now|so|then|okay|ok)[\s,]+)*for (?:the |your |a )?((?:[\w-]+\s*){1,3}?)(?:,\s|\s+(?=(?:i|we|you|let'?s)\s))/i.exec(s) ?? /^(?:(?:and|now|so|then|okay|ok)[\s,]+)*(?:the )?((?:[\w-]+\s*){1,3}),\s+(?:i |we |you )?(?:put|set|keep|make) it\b/i.exec(s))?.[1];
}
/** Between numbers of one kind only: seconds never correct meters. */
const DIM = { ms: ["time", 1], s: ["time", 1000], min: ["time", 60_000], h: ["time", 3_600_000], mm: ["length", 0.001], cm: ["length", 0.01], m: ["length", 1], km: ["length", 1000], hz: ["rate", 1], khz: ["rate", 1000], g: ["mass", 0.001], kg: ["mass", 1], "%": ["%", 1], "°": ["angle", 1], rad: ["angle", 180 / Math.PI] };
const dimOf = (unit) => DIM[unit]?.[0] ?? unit;
/** Words by which a speaker takes back a number. */
const TAKEN_BACK = /\b(?:sorry|scratch that|i mean|i meant|make (?:that|those)|no,? (?:wait|no)|wait,? no|or rather|correction|actually,? (?:no|make|let'?s)|let'?s (?:go with|make it|say|do)|(?:on )?second thoughts?|changed? my mind|(?:just )?(?:joking|kidding)|but (?:i'?d|i would) (?:rather )?(?:go with|use|take|prefer))\b|(?:^|[.,!]\s*)(?:actually\b,?|(?:hold|hang) on(?=\s*[,.!])|no(?:,|(?=\s+(?:that|it)'?s\b)|(?=\s*(?:\.{2,}\s*|…\s*)?\d)))/i;
const UNEASY = /\b(?:hmm+|wait|no|nope|too [a-z]+|(?:a lot|much|a bit)\b.{0,12}$|nervous|weird|ugly|not (?:right|good|great|nice))\b/i;
const IS_TOO = /\b(?:that'?s|that is|it'?s|it is|which is|this is|looks|feels) (?:a (?:bit|little) |way |far |much |just |still )*too [a-z]+/i;
/** "Make that 18, 24 lights up the room": the old number right behind the new one is talked about, and makes no list with it. */
function withoutOld(old, r) {
    const [fresh, again] = r.num.parts;
    if (old.shape !== "one" || r.num.shape !== "list" || r.num.parts.length !== 2 || again.n !== old.parts[0].n || fresh.n === again.n)
        return r;
    return { ...r, num: { ...r.num, shape: "one", parts: [fresh], doubt: false, noun: undefined, counted: undefined } };
}
/** What is said after a value about the value. "doubt": it was taken back, and it is not clear for what. */
function fixOf(old, tail, reads, uneasy) {
    const cue = TAKEN_BACK.exec(tail);
    const makeIt = uneasy || (cue && UNEASY.test(tail)) ? /\bmake it\b/i.exec(tail) : null;
    const unit = old.num.parts[old.num.parts.length - 1].unit;
    const value = show(old.num);
    const free = (cue || makeIt ? reads.map((r) => withoutOld(old.num, r)) : reads).filter((r) => {
        if (r.denied || (r.name && words(r.name).join() !== words(old.name).join()))
            return false;
        const u = r.num.parts[r.num.parts.length - 1].unit;
        if (u && unit && dimOf(u) !== dimOf(unit))
            return false;
        return (!r.num.noun || r.num.noun === old.num.noun) && !/^\s*of\b/i.test(tail.slice(r.num.end));
    });
    const better = free.filter((r) => /^\s*(?:is|looks|feels|works) (?:way |much |a lot |a bit )?better\b/i.test(tail.slice(r.num.end)));
    if (!cue && !makeIt && !better.length)
        return undefined;
    const from = Math.max(cue ? lastOf(tail, TAKEN_BACK) : 0, makeIt?.index ?? 0);
    let next = better.length ? better : free.filter((r) => r.num.at >= from);
    // "2, sorry, not 2" takes it back, with nothing sure in its place.
    if (!next.length)
        return free.length || reads.some((r) => r.denied && r.num.parts[0].n === old.num.parts[0].n) ? "doubt" : undefined;
    const kinds = new Set(next.map((r) => show(r.num)));
    if (kinds.size > 1)
        next = next.filter((r) => show(r.num) !== value && !IS_TOO.test(`it's ${tail.slice(r.num.end).replace(/^\s*(?:is|was|looks|feels) /i, "")}`.split(/[.!?,]/)[0]));
    if (new Set(next.map((r) => `${show(r.num).split(" ")[0]}`)).size !== 1)
        return "doubt";
    const num = next.find((r) => r.num.parts[0].unit)?.num ?? next[0].num;
    if (num.doubt || /^\s*(?:works?|is fine|is ok|also|too\b(?!\s+\w)|as well)\b/i.test(tail.slice(num.end)))
        return "doubt";
    if (!unit || num.parts[num.parts.length - 1].unit)
        return { num };
    // "make that 350" after 400 ms means ms. After 0.4 s it would be another unit, or a mistake.
    const by = Math.abs(Number(num.parts[0].n) / Number(old.num.parts[0].n));
    return by >= 0.1 && by <= 10 ? { num: { ...num, per: num.per || old.num.per, parts: num.parts.map((p) => ({ ...p, unit })) } } : "doubt";
}
function lastOf(text, r) {
    let at = 0;
    for (const m of text.matchAll(new RegExp(r.source, "gi")))
        at = m.index + m[0].length;
    return at;
}
/** "Change it from 5 to 1" ends at 1. "Set the curve from -1 to 1" is both. */
const CHANGES = new RegExp(`\\b(?:change|turn|increase|decrease|reduce|lower|raise|bring|bump|drop|adjust|crank|dial|${MEASURE}|goes|went)\\b`, "i");
/** The thing a value is for, behind it: "12 px on cards". */
const WHERE = String.raw `(on|for)\s+(?:(?:the|a|an|your|all)\s+)?((?!(?:second|minute|moment|while|bit|now|example|instance|it|that|this|them)s?\b)[a-z][\w-]*(?:\s+(?!(?:and|or|but|so|then|it|is|are|looks?|if|when|because|only|just|too|as|in|on|for|with|to|at)\b)[a-z][\w-]*)?)`;
const THEN_ELSE = new RegExp(String.raw `^\s+${WHERE}\s*(?:,\s*(?:(?:and|but)\s+)?|\s(?:and|but)\s+)(?:(?:only|just|then)\s+)?$`, "i");
const THERE = new RegExp(String.raw `^\s+${WHERE}(?![\w-])`, "i");
/** "10 px on buttons and 12 px on cards": two values, each of its own thing, and neither is the value of all. */
function shared(t, reads, i) {
    const out = [];
    for (let k = i;; k++) {
        const { num } = reads[k];
        const next = reads[k + 1];
        const more = next && !next.denied && !next.num.doubt && !next.num.noun ? THEN_ELSE.exec(t.slice(num.end, next.num.at)) : null;
        const here = more ?? (out.length ? THERE.exec(t.slice(num.end)) : null);
        if (!here)
            return undefined;
        out.push({ at: `${here[1]} ${here[2]}`.toLowerCase(), num, read: reads[k] });
        if (!more)
            break;
    }
    // "8 on phones and 16 px on desktop": one unit holds for both, and two kinds of unit are two other things.
    const units = out.map((x) => x.num.parts[x.num.parts.length - 1].unit);
    const unit = units.find(Boolean) ?? "";
    if (units.some((u) => u && dimOf(u) !== dimOf(unit)))
        return undefined;
    return out.map((x) => ({ ...x, num: { ...x.num, parts: x.num.parts.map((p) => ({ ...p, unit: p.unit || unit })) } }));
}
/** "Stay at 0.7", after a number of the same thing that is not to be taken. */
function ratherOf(old, reads, t, next, comma) {
    const unit = old.num.parts[old.num.parts.length - 1].unit;
    const fits = (x, text) => {
        const u = x.num.parts[x.num.parts.length - 1].unit;
        const lead = text.split(/[.,;!?]\s+|\s+so\s+/i).pop().replace(HEDGE, "");
        // "Rim light, 65 percent" begins something new.
        const bare = !!lead.trim() || !/[a-z]/i.test(text.replace(/\b(?:no|instead|rather|better|so|but)\b/gi, ""));
        return bare && !x.name && !x.denied && !x.num.doubt && !x.num.noun && !(u && unit && dimOf(u) !== dimOf(unit)) && RATHER.test(lead);
    };
    const own = reads[reads.indexOf(old) + 1];
    if (own)
        return fits(own, t.slice(old.num.end, own.num.at)) ? { num: own.num, used: 0, t, reads, at: reads.indexOf(own) } : undefined;
    for (const [k, n] of next.entries()) {
        const { t: nt, reads: got } = readOf(n, comma);
        const x = got[0];
        if (x)
            return fits(x, nt.slice(0, x.num.at)) ? { num: x.num, used: k + 1, t: nt, reads: got, at: 0 } : undefined;
        // Only a word about the wrong number may stand between.
        if (!/^(?:that|this|it|which)\b/i.test(nt))
            return undefined;
    }
    return undefined;
}
/** All values of a sentence. What comes "next" is looked at for corrections: how many of those sentences were used is told. */
function valuesOf(sentence, next = [], comma) {
    const dec = comma ?? COMMA_DECIMAL.test(digits(sentence));
    const { t, reads } = readOf(sentence, dec);
    if (!reads.length && !/\d/.test(t))
        return { values: [], denied: false, poor: false, others: false, open: false, changed: 0, used: 0 };
    const values = [];
    let changed = 0;
    let used = 0;
    const rather = (r, name) => {
        const other = ratherOf(r, reads, t, next, dec);
        if (!other)
            return;
        used = Math.max(used, other.used);
        const own = name.replace(/ (?:under|below|above|over|at least|at most|less than|more than|within|no more than)$/, "");
        const two = shared(other.t, other.reads, other.at);
        if (two)
            for (const x of two)
                values.push({ name: `${own} ${x.at}`.slice(0, 100), value: show(x.num).slice(0, 78), read: r });
        else
            values.push({ name: own, value: show(other.num).slice(0, 78), read: r });
    };
    for (const [i, r] of reads.entries()) {
        if (r.about)
            rather(r, r.about);
        if (!r.name)
            continue;
        let num = r.num;
        // What follows it, up to the next thing that has a name of its own.
        const called = words(r.name).join();
        const until = reads.findIndex((x, k) => k > i && (x.name ?? x.about) && words((x.name ?? x.about)).join() !== called);
        const own = reads.slice(i + 1, until < 0 ? undefined : until);
        const tail = t.slice(r.num.end, until < 0 ? undefined : reads[until].num.at);
        const shifted = own.map((x) => ({ ...x, num: { ...x.num, at: x.num.at - r.num.end, end: x.num.end - r.num.end } }));
        let fix = fixOf(r, tail, shifted, false);
        // "1 for a glow, but then ..., so maybe 0.7"
        if (!fix && shifted.some((x) => !x.name && !x.denied && !x.num.noun && /\b(?:but|maybe|hmm)\b[^.]*\bmaybe\s*$/i.test(tail.slice(0, x.num.at))))
            fix = "doubt";
        const last = i === reads.length - 1 || !reads.slice(i + 1).some((x) => x.name ?? x.about);
        if (!fix && last) {
            let uneasy = UNEASY.test(tail) && !own.length;
            let rejected = 0;
            for (const [k, n] of next.entries()) {
                const { t: nt, reads: got } = readOf(n, dec);
                // From the next thing with a name on, it is about that.
                const other = got.findIndex((x) => x.name && words(x.name).join() !== called);
                fix = other === 0 ? undefined : fixOf(r, other < 0 ? nt : nt.slice(0, got[other].num.at), other < 0 ? got : got.slice(0, other), uneasy);
                if (fix) {
                    used = k + 1;
                    break;
                }
                // A short word about it may stand between, and nothing else.
                if (other >= 0 || nt.length > 80 || !UNEASY.test(nt))
                    break;
                if (IS_TOO.test(nt))
                    rejected = k + 1;
                uneasy = true;
            }
            if (!fix && rejected) {
                fix = "doubt";
                used = rejected;
            }
        }
        if (!fix && (POOR_HERE.test(plainIs(t.slice(r.num.end))) || (last && next.length && POOR_NEXT.test(plainIs(next[0].replaceAll("’", "'")))))) {
            r.denied = r.poor = true;
            rather(r, r.name);
            continue;
        }
        if (fix === "doubt")
            num = undefined;
        else if (fix)
            num = fix.num;
        if (fix)
            changed++;
        // The same name again in one breath was a correction, or it is one more thing: the first of them was dealt with.
        if (fix && values.some((v) => v.name === r.name))
            continue;
        // "The first one has a scale of 12, the second one 24": none of them is the value.
        if (num && !fix && /^[,;]?\s*(?:and\s+)?the\s+(?:second|third|other|next|last)\s+(?:one\s+)?(?:(?:is|has|at|of|an?|[\w-]+ of)\s+)*[-−.]?\d/i.test(t.slice(num.end)))
            num = undefined;
        if (!num || num.doubt) {
            if (fix)
                for (const x of own)
                    x.name = undefined;
            continue;
        }
        if (num.shape === "from" && CHANGES.test(t.slice(0, r.num.at)) && !new RegExp(`\\b(?:animate|fade|tween|transition)\\b[^.]*$`, "i").test(t.slice(0, r.num.at)))
            num = { ...num, shape: "one", parts: [num.parts[1]] };
        if (!fix && last && num.shape === "one" && next.length && OTHER_CASE.test(next[0])) {
            const [x] = readOf(next[0], dec).reads;
            if (x && !x.name && !x.denied && !x.num.doubt && !x.num.noun && x.num.shape === "one") {
                num = { ...num, shape: "or", parts: [...num.parts, ...x.num.parts] };
                used = Math.max(used, 1);
            }
        }
        const two = fix ? undefined : shared(t, reads, i);
        if (two) {
            for (const x of two) {
                values.push({ name: `${r.name} ${x.at}`.slice(0, 100), value: show(x.num).slice(0, 78), read: r });
                if (x.read !== r)
                    x.read.name = undefined;
            }
            continue;
        }
        const ratio = num.shape === "range" && !num.parts.some((p) => p.unit) && /\bratio\b/.test(r.name);
        // "4 to 1" is no range, unless something goes down.
        const [from, to] = num.parts.map((p) => Number(p.n) * (DIM[p.unit || num.parts[num.parts.length - 1].unit]?.[1] ?? 1));
        if (num.shape === "range" && !ratio && from > to)
            continue;
        values.push({ name: r.name, value: ratio ? num.parts.map((p) => p.n).join(":") : show(num).slice(0, 78), read: r });
        if (fix)
            for (const x of own)
                x.name = undefined;
    }
    // Two numbers under one name in one sentence: which is meant is not known.
    const clear = values.filter((v) => !values.some((x) => x.name === v.name && x.value !== v.value));
    return { values: clear, denied: reads.some((r) => r.denied), poor: reads.some((r) => r.poor && (r.name || r.about)), others: reads.length > 0 && reads.every((r) => r.others), open: reads.some((r) => CRAFT.has(r.num.parts[r.num.parts.length - 1].unit)) || (reads.length > 0 && NAMES_SETTING.test(t)) || reads.some((r) => !r.num.noun && /\S/.test(t.slice(0, r.num.at)) && RATHER.test(t.slice(Math.max(0, r.num.at - 40), r.num.at))), changed, used };
}
// ---- Colours ---------------------------------------------------------------------------------------
/** "#2F6FED", "#fff", "hex FF2D95". No number is read from such a code. */
const COLOUR_CODE = /(?<![\p{L}\p{N}_&/#.-])(?:#|\bhex(?:\s+(?:code|value|colou?r))?\s*:?\s+#?)([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![\p{L}\p{N}_-])/giu;
const HUES = "red|green|blue|yellow|orange|purple|violet|pink|brown|black|white|gr[ae]y|teal|cyan|magenta|turquoise|gold|silver|beige|navy";
const PAINTED = "colou?rs?|fill|stroke|background|foreground|tint|glow|emission|shade|accent|primary|secondary|border|shadow|highlight|gradient|outline|text|surface|base|button|link|icon|brand|swatch";
/** "#123456" is also the number of an issue: a word about colour or about what is coloured has to be there. */
const SAYS_COLOUR = new RegExp(`\\b(?:${PAINTED}|hex|${HUES})\\b`, "i");
/** A code of digits alone needs one of the plainer words. */
const SAYS_SURELY = new RegExp(`\\b(?:colou?rs?|fill|stroke|background|foreground|tint|shade|accent|swatch|hex|${HUES})\\b`, "i");
const NUMBERED = /\b(?:issues?|tickets?|bugs?|pull request|pr|order|invoice|number|episode)\s*:?\s*$/i;
const PAINTED_NAME = new RegExp(`(?:(?!(?:the|a|an|its|your|my|our|their|set|make|use|used|using|pick|choose|change|turn|give|put|keep|is|are|to|of|and|or|but|then|so|now|it|this|that|for|with|in|on|at|i|we|you|hex|code|pure|same|hot|dark|light|bright|as|if|${HUES})\\b)\\b[a-z-]+\\s+){0,2}\\b(?:[a-z]+-)?(?:${PAINTED})(?:\\s+colou?rs?)?(?![\\w-]|\\s+(?:the|a|an|your|its|this|that|all|each|every)\\b)`, "gi");
/** "Colour the paper #ffcc88", "make the lid #222": the value is that of what is named. */
const PAINTS = /\b(?:colou?r|paint|tint|make|keep|turn)\s+(?:(?:the|a|an|your|its|this|that|all|each|every)\s+)+((?!(?:it|them|sure)\b)[a-z-]+(?:\s+(?!(?:to|a|in|with)\b)[a-z-]+)?)(?:\s+(?:to|in|with))?\s*$/i;
const PAINTED_BEHIND = /^\s*,?\s*(?:for|on|as)\s+(?:(?:the|a|an|your|all)\s+)?([a-z-]+(?:\s+colou?r)?)/i;
/** "a #fff border". In "#000 text to #fff" the word behind the code is what the next code is for. */
const PAINTED_AFTER = new RegExp(`^\\s+((?:${PAINTED}))(?![\\w-]|\\s*(?:(?:to|is|are|of|hex)\\b|[=:#]|colou?r))`, "i");
const BAD_COLOUR = new RegExp("^\\s*,?\\s*(?:which\\s+)?" + POOR, "i");
/** The colours that a sentence sets, each under the name of what it colours. */
function colours(sentence, next = "") {
    const found = [...sentence.matchAll(COLOUR_CODE)].filter((m) => (m[0].startsWith("#") || (m[1].length > 3 && (/\d/.test(m[1]) || m[1] === m[1].toUpperCase()))));
    // A question sets nothing, and a code that the next sentence takes back is not followed.
    if (!found.length || !SAYS_COLOUR.test(sentence) || /\?\s*$/.test(sentence) || (TAKEN_BACK.test(next) && new RegExp(COLOUR_CODE.source, "iu").test(next)))
        return [];
    const out = [];
    let since = 0;
    let name = "";
    for (const m of found) {
        const before = sentence.slice(since, m.index);
        const end = m.index + m[0].length;
        since = end;
        const behind = sentence.slice(end);
        let own = [...before.matchAll(PAINTED_NAME)].pop()?.[0] ?? PAINTS.exec(before)?.[1];
        const named = own ? null : (PAINTED_BEHIND.exec(behind) ?? PAINTED_AFTER.exec(behind));
        // "#fff for the text and #000 for the background": what is named behind this code is not the name of the next one.
        if (named)
            [own, since] = [named[1], end + named[0].length];
        if (own)
            name = nameOf(own);
        const clause = before.split(/[.!;,]\s+|\b(?:and|but|so|then)\b/i).pop();
        // "#111" for the text is a grey, though it is digits only.
        if (NUMBERED.test(before) || (/^\d+$/.test(m[1]) && !SAYS_SURELY.test(sentence) && !(own && /^(\d)\1+$/.test(m[1]))))
            continue;
        if (DENY.test(clause) || NOT_NOW.test(clause) || OTHERS.test(clause) || ONE_DOES.test(clause) || BAD_COLOUR.test(behind))
            continue;
        const code = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
        const value = `#${code.toUpperCase()}`;
        // "from #000 to #fff": a change ends at the second one, and anything else runs over both.
        const last = out[out.length - 1];
        if (last && /^\s*(?:to|->|→)\s*$/i.test(sentence.slice(last.end, m.index)) && /\bfrom\s*$/i.test(sentence.slice(0, last.at))) {
            last.value = /\b(?:change|turn|switch|bring|set|make)\b/i.test(sentence.slice(0, last.at)) ? value : `${last.value} to ${value}`;
            last.end = end;
        }
        else
            out.push({ name: name || "colour", value, at: m.index, end });
    }
    // Two codes under one name: which is meant is not known.
    const clear = out.filter((v) => !out.some((x) => x.name === v.name && x.value !== v.value));
    return clear.filter((v, i) => clear.findIndex((x) => x.name === v.name) === i).map(({ name, value }) => ({ name, value }));
}
/** "Set the duration to 0.3 seconds": the first value of a sentence. */
export function valueIn(text) {
    const v = valuesOf(text).values[0];
    return v && { name: v.name, value: v.value };
}
/** Parts of the talk: a new one where a scene changes or a pause is long, about one a minute. */
export function chapters(t, a) {
    const out = [];
    let own = [];
    const count = new Map();
    for (const s of t.segments)
        for (const w of new Set(words(s.text)))
            count.set(w, (count.get(w) ?? 0) + 1);
    const push = () => {
        if (!own.length)
            return;
        const n = new Map();
        for (const s of own)
            if (!s.suspicious)
                for (const w of s.text.toLowerCase().match(/[\p{L}][\p{L}\p{N}_-]{2,}/gu) ?? [])
                    if (!STOP.has(w))
                        n.set(w, (n.get(w) ?? 0) + 1);
        const score = (w, k) => k / Math.sqrt(1 + (count.get(stem(w)) ?? 0));
        const [start, end] = [own[0].start, own[own.length - 1].end ?? own[own.length - 1].start];
        out.push({ id: `c${out.length + 1}`, ...(start !== undefined ? { start, end: end } : {}), terms: [...n].sort((x, y) => score(y[0], y[1]) - score(x[0], x[1])).slice(0, 5).map(([w]) => w.slice(0, 60)), scenes: start !== undefined && a ? a.scenes.filter((s) => s.startMs < end && s.endMs > start).map((s) => s.id).slice(0, 12) : [], pieces: [own[0].id, own[own.length - 1].id] });
        own = [];
    };
    for (const s of t.segments) {
        if (own.length) {
            if (t.timed) {
                const last = own[own.length - 1];
                const long = s.start - own[0].start;
                const pause = s.start - (last.end ?? s.start);
                const cut = a?.scenes.some((x) => x.startMs > last.start && x.startMs <= s.start + 300 && x.begins !== "start");
                if (long > 90_000 || (long > 25_000 && (pause > 2500 || cut)))
                    push();
            }
            else if (own.length >= 12)
                push();
        }
        own.push(s);
    }
    push();
    return out;
}
/** "Do" and "do not" share all other words, and say the opposite. */
const denied = (text) => (text.match(/\b(?:not|no|never|without|avoid|stop|cannot|inte|aldrig|ej|\w+n['’]?t)\b/gi) ?? []).length % 2;
/** "Fade in" and "fade out" are two things, though such small words count for nothing elsewhere. */
const nameKey = (i) => [...words(i.name ?? ""), ...((i.name ?? "").toLowerCase().match(/\b(?:in|out)\b/g) ?? [])].sort().join(" ");
/** Is it the same amount? 0.3 s and 300 ms are, 50% and 0.5 can be, and a number without a unit can have any. */
function sameValue(a, b) {
    if (a === b)
        return true;
    const [x, y] = [a, b].map((v) => numbersIn(v.replace(/\/([a-z]\w*)$/i, " per $1"), false)[0]);
    // Words, or things of another make: nothing to compare.
    if (!x || !y)
        return a.toLowerCase() === b.toLowerCase();
    const range = (n) => n.shape === "range" || n.shape === "from";
    const same = (p, q) => {
        // "1/50" is one number, and 0.33 is as good as 1/3.
        const part = p.n.includes("/") || q.n.includes("/");
        const [m, n] = [p.n, q.n].map((v) => { const [over, under] = v.split("/").map(Number); return under === undefined ? over : over / under; });
        if (Number.isNaN(m) || Number.isNaN(n))
            return p.n === q.n;
        const near = (u, v, by = 1e-6) => Math.abs(u - v) <= (part ? 0.02 : by) * Math.max(part ? 0 : 1, Math.abs(u), Math.abs(v));
        // Nobody says radians to the last digit: 1.57 is 90 degrees.
        if (p.unit && q.unit)
            return dimOf(p.unit) !== dimOf(q.unit) || near(m * (DIM[p.unit]?.[1] ?? 1), n * (DIM[q.unit]?.[1] ?? 1), dimOf(p.unit) === "angle" && p.unit !== q.unit ? 0.005 : undefined);
        const unit = p.unit || q.unit;
        return near(m, n) || (unit === "%" && near(p.unit ? m / 100 : m, q.unit ? n / 100 : n)) || (unit === "ms" && near(p.unit ? m : m * 1000, q.unit ? n : n * 1000)) || (unit === "s" && near(p.unit ? m * 1000 : m, q.unit ? n * 1000 : n));
    };
    if (range(x) !== range(y)) {
        const [r, one] = range(x) ? [x, y] : [y, x];
        const [low, high] = r.parts.map((p) => Number(p.n)).sort((u, v) => u - v);
        return one.parts.length !== 1 || (Number(one.parts[0].n) >= low && Number(one.parts[0].n) <= high) || r.parts.some((p) => same(p, one.parts[0]));
    }
    // "20 by 30" and "2" differ. One number of several can still be the one that is meant.
    if (x.parts.length !== y.parts.length) {
        const [many, one] = x.parts.length > y.parts.length ? [x, y] : [y, x];
        return one.parts.length === 1 && many.parts.some((p) => same({ ...p, unit: p.unit || many.parts[many.parts.length - 1].unit }, one.parts[0]));
    }
    return x.parts.every((p, i) => same({ ...p, unit: p.unit || (range(x) ? x.parts[1].unit : "") }, { ...y.parts[i], unit: y.parts[i].unit || (range(y) ? y.parts[1].unit : "") }));
}
/** Words that make another thing of a setting: the outer radius is not the inner one, and a limit is no value. */
const OTHER_THING = /\b(?:max\w*|min\w*|inner|outer|start\w*|end\w*|in|out|open\w*|clos\w*|enter\w*|exit\w*|top|bottom|left|right|front|back|[xyz]|first|second|third|last|horizontal|vertical|old|new|hover\w*|active|pressed|under|below|above|over|at (?:least|most)|less than|more than|within|random|total|base|line|time of)\b/;
/** "Fade" and "fade time" are one thing. */
const FILLER = /^(?:time|duration|value|amount|count|size|length|settings?)$/;
const GENERAL = new RegExp(`^(?:${SETTING}|${MEASURE}|time|value|number|position|colou?r|level)$`, "i");
/** All words of one name stand in the other: "transition" and "transition transform". A radius and a border radius are too far apart, and so are a border and its radius. */
function near(short, long) {
    const [x, y] = [short, long].map((n) => n.split(" "));
    const own = new Set(words(short));
    const extra = y.filter((w) => !words(w).some((v) => own.has(v)) && !FILLER.test(w));
    return ![...own].some((w) => !words(long).includes(w)) && !extra.some((w) => GENERAL.test(w)) && !(extra.length && x.every((w) => GENERAL.test(w))) && !x.every((w) => FILLER.test(w));
}
/** Same kind of unit, and not the same amount. */
export function otherAmount(a, b) {
    const [m, n] = [a, b].map((v) => numbersIn(v, false)[0]).map((v) => v && v.parts[v.parts.length - 1].unit);
    return m !== undefined && n !== undefined && dimOf(m) === dimOf(n) && !sameValue(a, b);
}
/** Are these two names for one setting? "Drawer width" and "drawer shadow" are not. */
export function oneThing(a, b) {
    if (nameKey(a) === nameKey(b))
        return true;
    const [x, y] = [a.name ?? "", b.name ?? ""];
    return !OTHER_THING.test(x) && !OTHER_THING.test(y) && (words(x).length <= words(y).length ? near(x, y) : near(y, x));
}
const placeOf = (t) => ({ video: t.video, id: t.item.id, ...(t.item.start !== undefined ? { start: round3(t.item.start) } : {}) });
/** The same said in several videos is one thing with several sources. That makes it common, not true. "check" is called now and then: it can stop the work. */
export function merge(list, check = () => { }) {
    const groups = [];
    const kin = new Map();
    for (const [i, t] of list.entries()) {
        if (i % 200 === 0)
            check();
        const bag = new Set(words(t.item.text));
        // What was checked, what was seen and what was only said are never put together: one would lend its weight to the other.
        const key = JSON.stringify([t.item.kind, t.item.value, t.item.basis, denied(t.item.text), nameKey(t.item)]);
        const alikes = kin.get(key) ?? [];
        if (!alikes.length)
            kin.set(key, alikes);
        const same = alikes.find((g) => {
            const both = [...bag].filter((w) => g.bag.has(w)).length;
            return both / Math.max(1, bag.size + g.bag.size - both) >= 0.6;
        });
        if (same) {
            same.in.push(placeOf(t));
            continue;
        }
        const g = { item: t.item, bag, in: [placeOf(t)] };
        groups.push(g);
        alikes.push(g);
    }
    return { groups: groups.map(({ item, in: where }) => ({ item, in: where })), conflicts: conflictsIn(list, check) };
}
/** Where videos set one thing to different values. "check" is called now and then: it can stop the search. With "about", only things that may be called like one of those are looked at. */
export function conflictsIn(list, check = () => { }, about) {
    const called = about && new Set(about.flatMap((i) => words(i.name ?? "")));
    const byName = new Map();
    const add = (map, key, x) => { const l = map.get(key); if (l)
        l.push(x);
    else
        map.set(key, [x]); };
    for (const t of list) {
        if (!t.item.name || !t.item.value)
            continue;
        const own = called ? words(t.item.name) : [];
        if (!own.length || own.some((w) => called.has(w)))
            add(byName, nameKey(t.item), t);
    }
    const compared = new Map();
    const equal = (a, b) => {
        if (a === b)
            return true;
        const key = `${a}\n${b}`;
        let r = compared.get(key);
        if (r === undefined)
            compared.set(key, (r = sameValue(a, b)));
        return r;
    };
    /** The values of each video, each once. */
    const perVideo = (l) => { const m = new Map(); for (const t of l)
        (m.get(t.video) ?? m.set(t.video, new Set()).get(t.video)).add(t.item.value); return m; };
    const share = (p, q) => [...p].some((a) => q.has(a)) || [...p].some((a) => [...q].some((b) => equal(a, b)));
    // One video can set the same thing twice. Only two videos that have no value in common contradict each other.
    const differ = (l) => { check(); const videos = [...perVideo(l).values()]; return videos.some((v, i) => videos.slice(i + 1).some((w) => !share(v, w))); };
    const conflicts = [...byName].filter(([key, l]) => key && differ(l)).map(([, l]) => ({ name: l[0].item.name, values: l.map((t) => ({ value: t.item.value, ...placeOf(t) })) }));
    // Two names that are nearly the same can be one thing. That is said as possible, and only where no value of the two videos agrees.
    const named = [...byName.values()].filter((l) => !OTHER_THING.test(l[0].item.name)).map((l) => ({ l, own: words(l[0].item.name) })).filter((x) => x.own.length);
    const having = new Map();
    for (const x of named)
        for (const w of new Set(x.own))
            add(having, w, x);
    for (const x of named) {
        check();
        for (const y of having.get(x.own[0])) {
            if (y.own.length <= x.own.length || !near(x.l[0].item.name, y.l[0].item.name))
                continue;
            const both = [...x.l, ...y.l];
            const [all, xs, ys] = [both, x.l, y.l].map(perVideo);
            if ([...xs].some(([v, p]) => [...ys].some(([w, q]) => v !== w && !share(all.get(v), all.get(w)) && [...p].some((a) => [...q].some((b) => otherAmount(a, b))))))
                conflicts.push({ name: x.l[0].item.name, maybe: true, values: both.map((t) => ({ value: t.item.value, ...placeOf(t) })) });
        }
    }
    return conflicts;
}
/** Words that stand in every tutorial. They find nothing by themselves. */
const WORK = new Set(["set", "add", "change", "put", "create", "turn", "happen", "work", "video", "tutorial", "value"].map(stem));
const ASKS_SIZE = new Set(["long", "big", "large", "high", "tall", "wide", "thick", "far", "fast", "quick", "quickly", "strong", "loud", "deep", "often", "bright", "hot", "warm", "cold", "heavy", "dense", "rough", "transparent", "dark"].map(stem));
/** What a question is about, without the words that only make it a question. */
function topicWords(question) {
    const plain = new Map(plainWords(question.replace(/\b(?:ca|do|does|did|is|are|was|were|should|would|could|wo|has|have)n['’]t\b/gi, "not")).map((w) => [stem(w), w]));
    const all = [...plain.keys()];
    const asks = /\bhow\b/i.test(question);
    const own = all.filter((w) => !WORK.has(w) && !(asks && ASKS_SIZE.has(w)));
    return { all, own: own.length ? own : all, plain };
}
/** What English puts behind a word without making another word of it. "Back" and "background" are two. */
const ENDING = /^(?:|s|es|ed|er|ers|or|est|ing|ly|ion|ions|ation|ment|ness)$/;
const LONG_ENDING = /^(?:|s|es|d|ed|r|rs|er|ers|or|st|est|ing|ly|ion|ions|ation|ment|ness|y|t|ty|cy|ce|al)$/;
function alike(a, b) {
    let n = 0;
    while (n < a.length && a[n] === b[n])
        n++;
    const end = n >= 5 ? LONG_ENDING : n === 4 ? ENDING : /^s?$/;
    return a === b || (n >= 3 && end.test(a.slice(n)) && end.test(b.slice(n)));
}
const hits = (own, w) => (own.has(w) ? 1 : w.length > 2 && [...own].some((o) => alike(o, w)) ? 0.5 : 0);
/** The words of a text, and the parts of "ease-out" and "LightEmission". */
function bagOf(text) {
    const bag = new Set(words(text));
    if (/[\p{L}\d][-_.]\p{L}|\p{Ll}\p{Lu}/u.test(text))
        for (const w of words(text.replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 ").replace(/[-_.]/g, " ")))
            bag.add(w);
    return bag;
}
/** "How loud" asks for a volume, though no word is the same. */
const MEANT = { loud: "volume loudness gain", strong: "strength intensity power opacity", bright: "brightness intensity energy", fast: "speed rate velocity duration", quick: "speed rate velocity duration", quickly: "speed rate velocity duration", long: "duration length lifetime time", big: "size scale radius width height", large: "size scale radius width height", wide: "width", high: "height", tall: "height", thick: "thickness", deep: "depth", dense: "density", rough: "roughness", transparent: "transparency opacity alpha", dark: "brightness opacity", far: "distance range offset", often: "rate frequency interval", many: "count amount", hot: "temperature", warm: "temperature", cold: "temperature", heavy: "weight mass" };
/** How much of a name a question asks for: "radius" is all of "radius", and half of "major radius". */
export function nameMatch(question, name, meant = false) {
    const ask = new Set(words(`${question}${meant ? ` ${(question.toLowerCase().match(/[a-z]+/g) ?? []).map((w) => (Object.hasOwn(MEANT, w) ? MEANT[w] : "")).join(" ")}` : ""}`));
    const own = words(name);
    return own.filter((w) => ask.has(w)).length / Math.max(1, own.length);
}
/** Words of the question that no text has. */
export function notMentioned(question, texts) {
    const { own, plain } = topicWords(question);
    const bags = texts.map(bagOf);
    const asks = /\bhow\b/i.test(question);
    // "Must" and "why" only make it a question: no video is expected to say them.
    return own.filter((w) => !(asks && ASKS_SIZE.has(w)) && !/^(?:must|might|shall|why)$/.test(w) && !bags.some((b) => hits(b, w))).map((w) => plain.get(w).replace("color", "colour"));
}
/** How well a text answers a question: rare words count more, and a text without any word of the topic is no answer. */
export function ranker(question, texts) {
    const { all, own: ask } = topicWords(question);
    const bags = texts.map(bagOf);
    const weight = new Map(all.map((w) => [w, Math.log(1 + bags.length / (0.5 + bags.filter((b) => b.has(w)).length))]));
    return (text) => {
        const own = bagOf(text);
        let s = 0;
        for (const w of ask)
            s += hits(own, w) * weight.get(w);
        if (!s)
            return 0;
        for (const w of all)
            if (!ask.includes(w))
                s += 0.1 * hits(own, w) * weight.get(w);
        return s / Math.sqrt(1 + own.size / 40);
    };
}
/** "How long" wants a time, "how many" a number, and "how far does it turn" an angle. */
export function wantedIn(question) {
    if (/\bhow long\b|\b(?:duration|how many (?:seconds|milliseconds|ms|frames))\b/i.test(question))
        return "time";
    if (/\bhow far\b.*\b(?:turn|rotate|tilt|spin|lean|swing|bend|twist)(?:s|ed|ing)?\b/i.test(question))
        return "angle";
    if (/\bhow (?:big|large|wide|high|tall|thick|far|deep)\b/i.test(question))
        return "size";
    if (/\bhow (?:fast|quick(?:ly)?)\b/i.test(question))
        return "speed";
    if (/\bhow (?:much|many|strong|loud|bright|often|hot|warm|cold|heavy|dense|rough|transparent|dark)\b/i.test(question))
        return "number";
    return undefined;
}
/** Of the values that one sentence sets, those a question asks for, the best first. Numbers that answer something else are not shown as the answer. */
export function valuesFor(question, text, values) {
    const wanted = wantedIn(question);
    const asked = words(question);
    const told = !!wanted && gives(text, wanted);
    const fits = (v) => !!wanted && gives(`${v.name} to ${v.value}`, wanted);
    // Two names that are asked for alike: "the contrast pivot" is a pivot.
    const last = (v) => Math.max(...words(v.name).map((w) => asked.lastIndexOf(w)));
    const list = values.map((v) => ({ v, match: nameMatch(question, v.name, true) })).filter((x) => x.match > 0 && (!told || fits(x.v)));
    if (!list.length && values.length === 1 && fits(values[0]) && numbersIn(digits(text), false).length === 1)
        return [...values];
    return list.sort((x, y) => y.match - x.match || last(y.v) - last(x.v)).map((x) => x.v);
}
/** A time that is said roughly. It is one as well, though no number is read from it. */
const ROUGH_TIME = /\b(?:(?:few|several|some|couple(?: of)?)\s+(?:seconds?|minutes?|hours?|days?|weeks?|moments?)|overnight)\b/i;
/** "The ball falls 2 m": what stands right before the number makes it a way gone, and not how big anything is. */
const GONE = /\b(?:falls?|fell|drops?|moves?|travels?|slides?|flies)(?:\s+(?:it|by|about|around|up|down|left|right|over|only|just|another|nearly|roughly))*\s*$/i;
const BIGNESS = /\bhow\s+(?:big|large|wide|thick)\b/i;
/** "How loud" asks for a volume. The one value of that name, when whatever else the question names is in the name too. */
function onlyNamed(question, values) {
    const how = /\bhow\s+(\w+)/i.exec(question)?.[1].toLowerCase() ?? "";
    // "How many" and "how much" are of anything at all.
    if (!Object.hasOwn(MEANT, how) || how === "many")
        return undefined;
    const meant = words(MEANT[how]);
    const own = values.filter((v) => words(v.name).some((w) => meant.includes(w)));
    const one = own[0];
    if (!one || own.some((v) => !sameValue(v.value, one.value)))
        return undefined;
    const name = bagOf(one.name);
    return topicWords(question).own.every((w) => w === stem(how) || hits(name, w) > 0) ? one : undefined;
}
/**
 * The one value of the kind a question asks for, where the video has no other. It may well be what is meant, though
 * no word says so. "texts" is all that was said: a second number of the kind anywhere in it, read as a value or
 * not, and there is no "only one". A count has too many kinds of things to be told this way.
 */
export function onlyValue(question, values, texts) {
    const wanted = wantedIn(question);
    if (!wanted)
        return undefined;
    if (wanted === "number")
        return onlyNamed(question, values);
    const ofKind = (n) => {
        const unit = n.parts[n.parts.length - 1].unit;
        if (wanted === "angle")
            return unit === "°" || unit === "rad";
        if (wanted === "size")
            return LENGTHS.includes(unit);
        if (wanted === "speed")
            return !!n.per || unit === "fps" || TIME.has(unit);
        return TIME.has(unit) || /^(?:day|night|week|month|year)s?$/.test(n.noun ?? "");
    };
    if (wanted === "time" && texts.some((t) => ROUGH_TIME.test(t)))
        return undefined;
    const big = BIGNESS.test(question);
    const read = texts.flatMap((t, at) => { const said = digits(t); return numbersIn(said, false).filter((n) => ofKind(n) && !(big && GONE.test(said.slice(0, n.at)))).map((n) => ({ value: show(n), at })); });
    // "Set the duration to 0.6" and "set the width to 40" have no unit, and their name tells the kind.
    const named = values.filter((v) => {
        const n = numbersIn(v.value, false)[0];
        return !!n && gives(`${v.name} to ${v.value}`, wanted) && (wanted !== "size" || ofKind(n) || MEASURES.test(v.name));
    });
    const one = named[0] ?? read[0];
    // A long row of numbers is not one value.
    if (!one || one.value.length > 40 || [...named, ...read].some((v) => !sameValue(v.value, one.value)))
        return undefined;
    const said = one.name === undefined ? texts[one.at] : "";
    // A number that was not read as a value can still be one to leave alone, or somebody else's.
    if (said && readOf(said, false).reads.some((r) => r.denied || r.others))
        return undefined;
    // "How long" does not ask for a delay, and "how high" not for a radius. "How wide" does ask for a width.
    const how = /\bhow\s+(\w+)/i.exec(question)?.[1].toLowerCase() ?? "";
    const asked = new Set(words(`${question} ${Object.hasOwn(MEANT, how) ? MEANT[how] : ""}`));
    const about = (one.name ?? said).toLowerCase();
    const other = wanted === "time" ? !!one.name && one.name.split(" ").some((w) => /^(?:rate|speed|scale|size)$/.test(w) && !asked.has(stem(w))) : wanted === "size" && (about.match(/[a-z]+/g) ?? []).some((w) => MEASURES.test(w) && !asked.has(stem(w)));
    const lag = (wanted === "time" || wanted === "speed") && LAG.test(about) && !WAITS.test(question);
    return other || lag ? undefined : one;
}
// ---- Is it an answer? ------------------------------------------------------------------------------
// A shared word is not one. What a question asks for has to stand in the place itself, and what it is about there
// or right before it.
/** What tells a colour, a key and so on without the word for it. */
const TELLS = [
    [/^colou?r$/, /#[0-9a-f]{3,8}\b|\b(?:hex|hash)\s+(?=[a-f]*\d)[0-9a-f]{6}\b|\brgba?\b|\bhsl\b|\b(?:red|green|blue|yellow|orange|purple|violet|pink|brown|black|white|gr[ae]y|teal|cyan|magenta|turquoise|gold|silver|beige)\b/i],
    [/^(?:key|shortcut|hotkey)$/, /\b(?:ctrl|control|cmd|command|shift|alt|option|escape|esc|tab|enter|return|space(?:\s?bar)?|backspace|delete|arrow|F\d{1,2})\b|\b(?:press|hit|tap)\s+(?:the\s+)?[a-z0-9]\b/i],
    [/^(?:format|extension)$/, /\b(?:format|gltf|glb|fbx|obj|usdz?|stl|png|jpe?g|webp|gif|svg|pdf|tiff?|exr|mp[34]|mov|webm|prores|wav|ogg|flac|aac|json|csv)\b/i],
    [/^(?:cost|price|expensive)$/, /[$€£]\s?\d|\d\s?(?:[$€£]|(?:euros?|dollars?|pounds?|bucks|cents?|kronor|kr)\b)|\bfree\b/i],
];
/** Words that ask for an amount, and the units that give it. */
const LENGTHS = ["px", "mm", "cm", "m", "km", "in", "ft", "studs", "units"];
const AMOUNTS = [
    [/^(?:frequency|pitch)$/, ["hz", "khz"]], [/^(?:angle|rotation|tilt)$/, ["°", "rad"]], [/^(?:weight|weigh|heavy|mass)$/, ["kg", "g"]], [/^(?:temperature|hot|warm|cold)$/, ["°", "K"]],
    [/^(?:size|dimensions?|distance|space|spacing|width|height|depth|length|thickness)$/, LENGTHS], [/^(?:time|duration|last)$/, [...TIME]], [/^(?:volume|loudness)$/, ["db"]],
];
const measured = (n) => n.parts[n.parts.length - 1].unit || (/^(?:day|night|week|month|year|time)s?$/.test(n.noun ?? "") ? "h" : "");
/** Words of a question that say nothing about its subject. */
const ASKING = new Set(["need", "want", "choose", "pick", "recommend", "give", "become", "between", "until", "during", "against", "without", "state", "exactly", "last", "people", "person", "why", "mean", "used"].map(stem));
const DEFINED = "(?:,\\s[^,.]{1,30},|\\s\\([^)]{1,30}\\))?\\s+(?:(?:simply|just|basically|really|actually|only)\\s+)?(?:(?:means?|stands? for)\\s+\\S|(?:is|are)\\s+(?:(?:basically|simply|just)\\s+)?(?:(?:an?(?!\\s+(?:bit|little|lot|few|mess|must|shame|problem)\\b)|the|how|what|when|where|any|something|some|one (?:of|version|kind|sort|type|way|part))\\s+[a-z]|(?!(?:in|on|at|too|very|not|as|now|\\w+ing|\\w+ed)\\b)[a-z-]+\\s+(?:that|which)\\b))";
/** "A variant is one version of a component." What it is called, when a sentence says what something is. */
const DEFINES = new RegExp(`^(?:(?:so|and|now|well|okay|ok|by the way|remember),?\\s+)*(?:(a|an|the)\\s+)?((?:[\\p{L}][\\p{L}\\d-]*\\s+){0,2}[\\p{L}][\\p{L}\\d-]*)${DEFINED}`, "iu");
/** "The trick is the light", "the next one is a lamp": nothing is explained. */
const NO_TERM = /\b(?:this|that|these|those|it|its|he|she|they|we|you|i|here|there|what|which|who|where|when|how|why|if|as|or|and|but|not|to|my|your|our|his|her|their|all|one|ones|thing|things|step|part|problem|reason|trick|secret|key|idea|goal|point|rest|result|answer|question|way|mistake|difference|best|worst|only|first|second|third|next|last|other|same|main|biggest|video|lesson|tutorial|name|now|today|everything|nothing|something|someone|everyone)\b/i;
export function definedIn(text) {
    const m = DEFINES.exec(text.replaceAll("’", "'"));
    const name = m?.[2].replace(/\s+(?:simply|just|basically|really|actually|only)$/i, "").toLowerCase();
    return name && !NO_TERM.test(name) && !/\d/.test(digits(text.replace(/\bone\b/gi, ""))) ? name : undefined;
}
const VERBS = "(?:is|are|was|were|do|does|did|should|can|could|would|will|has|have|must|of|for|in|on|at|to|with|from|between|when|first|set|called|used|\\w{3,}s)";
const PROPERTY = new RegExp(`\\b(?:what|which)(?:(?:'s| is| are| was| were)\\s+the)?\\s+(?!(?:is|are|was|were|do|does|did|should|can|could|would|will|has|have|must|to|happen\\w*|the|a|an|i|we|you)\\b)((?:[\\w-]+\\s+){0,3}?[\\w-]+)(?=\\s+${VERBS}\\b|\\s*[?.!]*\\s*$)`, "i");
function askedIn(question) {
    const q = question.replaceAll("’", "'").trim();
    const wanted = wantedIn(q);
    const term = /^(?:(?:so|and|ok|okay),?\s+)?what(?:'s|\s+is|\s+are|\s+does|\s+do)\s+(?!the\b)(?:an?\s+)?((?:[\w-]+\s+){0,2}?[\w-]+)(\s+(?:mean|stand for|do))?\s*[?.!]*\s*$/i.exec(q);
    const what = wanted ? [] : words(PROPERTY.exec(q)?.[1] ?? "").filter((w) => !WORK.has(w));
    // "Which one did they choose": who does it is nobody, so the doing says nothing.
    const verb = what.length ? words(/\b(?:do|does|did|should|can|would)\s+(?:i|we|you|he|she|they|it)\s+(\w+)/i.exec(q)?.[1] ?? "") : [];
    const own = topicWords(q).own.filter((w) => what.includes(w) || (!ASKING.has(w) && !verb.includes(w)));
    return { ...(term && !/^(?:this|that|it|they|i|we|you|there)\b/i.test(term[1]) ? { term: term[1] } : {}), does: /\bdo$/i.test(term?.[2] ?? ""), what, own, ...(wanted ? { wanted } : {}) };
}
/** "How high" is no width, and "how far" no size. */
const MEASURES = /\b(?:width|height|depth|radius|diameter|thickness|size|gap|padding|margin|spacing)\b/;
/** "Move hip bone: 5 px" is said of the hip as well. */
const DOES_MOVE = new RegExp(`^(?:${MEASURE}|${ANIMATE})\\b`, "i");
/** Times that are not how long a thing itself takes. */
const LAG = /\b(?:delay|stagger|interval|pause|cooldown|debounce)\b/;
/** A question that asks for one of those. */
const WAITS = /\b(?:wait|pause|before|until|after|between|apart|delay\w*|stagger\w*|interval|cooldown|debounce)\b/i;
function amountFor(q, a, text, values, own) {
    const ask = /\bhow\s+(\w+)(?:\s+(\w+))?/i.exec(q);
    const how = (ask?.[1] ?? "").toLowerCase();
    const names = (Object.hasOwn(MEANT, how) ? MEANT[how] : "").split(" ").filter(Boolean);
    const t = digits(text);
    // "If it takes less than 200 ms, ...": a number about something else.
    const nums = numbersIn(t, false).filter((n) => { const c = t.slice(0, n.at).split(/[.!?;]\s+/).pop(); return !(/^\s*(?:if|when|unless)\b[^,]*$/i.test(c) && /\b(?:less|more|longer|under|over|above|below)\b[^,]*$/i.test(c) && !a.own.some((w) => own(w, bagOf(c)))); });
    if (!nums.length)
        return false;
    // What falls 2 m is not 2 m big. A card that grows to 300 px as it slides in is 300 px big.
    if (BIGNESS.test(q) && !values.length && nums.every((n) => GONE.test(t.slice(0, n.at))))
        return false;
    const noun = a.own.find((w) => words(ask?.[2] ?? "").includes(w));
    const named = (n) => names.some((w) => new RegExp(`\\b${w}\\b`).test(n.name)) || (!!noun && own(noun, bagOf(n.name)));
    if (/^(?:many|much)$/.test(how)) {
        if (values.some((v) => (named(v) && !(how === "many" && TIME.has(measured(numbersIn(v.value, false)[0] ?? nums[0])))) || (!!noun && nameMatch(q, v.name) === 1 && !/[a-z%°]/i.test(v.value))))
            return true;
        const unit = unitOf(ask?.[2] ?? "");
        const units = AMOUNTS.find(([r]) => r.test(ask?.[2] ?? ""))?.[1];
        // Of something that is counted, the number has to stand with it.
        if (how === "many")
            return nums.some((n) => (!!n.noun && !!noun && words(`${n.counted ?? ""} ${n.noun}`).some((w) => alike(w, noun))) || n.parts.some((p) => p.unit && p.unit === unit) || (!n.noun && !measured(n) && a.own.length > 1));
        if (units)
            return nums.some((n) => units.includes(measured(n)));
        // A time is no pressure, and no cost. Degrees are no amount of wax.
        return nums.some((n) => !TIME.has(measured(n)) && (measured(n) !== "°" || /\b(?:rotat\w*|turn\w*|tilt\w*|angle|lean\w*|bend\w*|bent|swing\w*)\b/i.test(t))) || (!!noun && values.some((v) => a.own.some((w) => own(w, bagOf(v.name)))));
    }
    if (/^(?:hot|warm|cold|heavy)$/.test(how))
        return nums.some((n) => AMOUNTS.find(([r]) => r.test(how))[1].includes(measured(n))) || values.some((v) => /\btemperature|weight|mass\b/.test(v.name));
    if (how === "often")
        return values.some(named) || /\b(?:every|per|each|times)\b/i.test(t);
    if (how === "loud")
        return values.some(named) || nums.some((n) => measured(n) === "db" || /^(?:lufs|db\w*)$/.test(n.noun ?? ""));
    // "Rate over time" is no time.
    const asked = new Set(words(q));
    const other = (name) => name.split(" ").some((w) => (a.wanted === "time" ? /^(?:rate|speed|scale|size)$/ : MEASURES).test(w) && !asked.has(stem(w)));
    // "How long is the fade" does not ask for its delay, and "how wide is the drawer" not for its shadow.
    const giving = values.filter((v) => gives(`${v.name} to ${v.value}`, a.wanted));
    const strange = (v) => (a.wanted === "time" ? LAG.test(v.name) && !WAITS.test(q) : a.wanted === "size" && !named(v) && !DOES_MOVE.test(v.name) && words(v.name).some((w) => asked.has(w)) && words(v.name).some((w) => !asked.has(w)));
    if (giving.length && giving.every(strange))
        return false;
    const fits = values.filter((v) => (named(v) && !(a.wanted === "time" && other(v.name))) || (!other(v.name) && gives(`${v.name} to ${v.value}`, a.wanted)));
    if (fits.length)
        return a.wanted !== "number" || fits.some((v) => named(v) || !TIME.has(measured(numbersIn(v.value, false)[0] ?? nums[0])));
    // Where something begins is not how high it is.
    if (a.wanted === "size" && /\b(?:offset|position|starts?|begins?)\b/i.test(t) && ![how, ...names].some((w) => new RegExp(`\\b${w}\\b`, "i").test(t)))
        return false;
    // The number with another name is not the one that was asked for, unless the text says "620 px wide".
    if (values.length && a.wanted !== "time" && !new RegExp(`\\b${how}\\b`, "i").test(t))
        return false;
    return gives(t, a.wanted) && (a.wanted !== "number" || nums.some((n) => !TIME.has(measured(n))));
}
/** Does this place answer the question, as far as words can tell? "before" is what was said right in front of it, and what the whole lesson is about. */
export function answers(question, text, values = [], before = "", after = "") {
    if (/\?["')]?\s*$/.test(text))
        return false;
    // "200 ms." "No, that's too slow. Let's go with 250."
    if (!values.length && TAKEN_BACK.test(after) && /\d/.test(digits(text)) && /\d/.test(digits(after)))
        return false;
    const a = askedIn(question);
    if (a.term) {
        const x = a.term.replace(/[^\p{L}\p{N} -]/gu, "").replace(/s$/i, "").split(/\s+/).join("\\s+");
        if (new RegExp(`(?<![\\p{L}-])${x}s?${a.does ? `(?:${DEFINED}|\\s+(?!is\\b)[a-z]{2,}s\\b)` : DEFINED}`, "iu").test(text))
            return true;
        return false;
    }
    if (!a.own.length)
        return false;
    // The number of a friend is no answer, unless the question is about other people.
    const { reads } = readOf(text, false);
    if (reads.length && reads.every((r) => r.others) && (a.wanted || a.what.length) && !new RegExp(`\\b(?:${PEOPLE}|every(?:one|body)|some(?:one|body)|others?|most|friend|colleague|neighbou?r|teacher)\\b`, "i").test(question))
        return false;
    const t = digits(text);
    const bag = bagOf(`${text} ${values.map((v) => v.name).join(" ")}`);
    const near = bagOf(before);
    const has = (w, b) => hits(b, w) > 0;
    const nums = numbersIn(t, false);
    const head = a.what[a.what.length - 1];
    const { plain } = topicWords(question);
    const word = (w) => plain.get(w) ?? w;
    /** Told by what stands there, though the word may be missing. */
    const told = (w) => {
        const said = TELLS.find(([r]) => r.test(word(w)))?.[1];
        if (said)
            return said.test(text);
        const units = AMOUNTS.find(([r]) => r.test(word(w)))?.[1];
        return units ? nums.some((n) => units.includes(measured(n)) || (n.shape === "size" && units === LENGTHS)) || (has(w, bag) && nums.length > 0) : undefined;
    };
    if (a.what.some((w) => !(w === head ? (told(w) ?? has(w, bag)) : has(w, bag) || told(w))))
        return false;
    if (head && IS_SETTING.test(word(head)) && !nums.length && !SETS.test(text))
        return false;
    if (a.wanted && !amountFor(question, a, text, values, has))
        return false;
    const rest = a.own.filter((w) => !a.what.includes(w) && !(a.wanted && told(w)));
    const here = rest.filter((w) => has(w, bag) || told(w)).length;
    if (rest.some((w) => !has(w, bag) && !told(w) && !has(w, near)))
        return false;
    const called = !!head && values.some((v) => has(head, bagOf(v.name)));
    if (!here && rest.length && !called) {
        if (!head || !TELLS.some(([r]) => r.test(word(head))))
            return false;
        // "Colour the paper": told of the paper, and not of the rope in the sentence before.
        if ([...text.matchAll(/^\W*(?:\w+\s+){0,2}?(?:the|an?|your|its)\s+([a-z]+)/gi)].some((m) => words(m[1]).some((w) => !a.what.some((x) => alike(x, w)))))
            return false;
    }
    if (!a.what.length && !here)
        return false;
    // The setting is named, its number is one the speaker did not mean, and other settings stand there with theirs.
    if (values.length && TAKEN_BACK.test(`${text} ${after}`) && a.own.some((w) => IS_SETTING.test(word(w)) && !values.some((v) => has(w, bagOf(v.name)))))
        return false;
    if (!a.what.length && !a.wanted && here * 2 < rest.length)
        return false;
    // A question about what does not work is not answered by how it works.
    if (!a.what.length && !a.wanted && /\b(?:no|not|\w+n't)\b/i.test(question.replaceAll("’", "'")) && !/\b(?:no|not|never|nothing|without|missing|forgot|too|\w+n't)\b/i.test(text.replaceAll("’", "'")))
        return false;
    // A place that has all of the question can hold the reason too, but only when it says more than the question does.
    if (/^\s*(?:and\s+|so\s+)?why\b/i.test(question))
        return /\b(?:because|since|otherwise|(?<=\S\s)so|or|if|reason|causes?|makes?|means|forgot|due|wrong|mistake|too)\b/i.test(text) || (DENY.test(text) ? /,\s/.test(text) : rest.length > 2 && bag.size >= 2 * rest.length);
    if (/^\s*(?:and\s+)?when\b/i.test(question))
        return nums.some((n) => TIME.has(measured(n)) || !n.noun) || /\b(?:when|after|before|until|once|while|as soon as)\b/i.test(text);
    return true;
}
/** How well a place that answers suits the question: "what is X" by the words that explain X, and "how fast" by a speed before a duration. */
export function suits(question, text, values) {
    const how = /\bhow\s+(\w+)/i.exec(question)?.[1].toLowerCase() ?? "";
    if (askedIn(question).term && definedIn(text))
        return 1;
    if (!Object.hasOwn(MEANT, how))
        return Math.max(0, ...values.map((v) => nameMatch(question, v.name)));
    const bag = bagOf(`${values.length ? "" : text} ${values.map((v) => v.name).join(" ")}`);
    const at = words(MEANT[how]).findIndex((w) => bag.has(w));
    return at < 0 ? 0 : 1 / (1 + at);
}
/** Can it hold what the question wants in a form that is not read here, such as "3 beats" or "until the next day"? Then nobody may say that it does not. */
export function mayGive(text, wanted) {
    if (wanted === "time" && /\b(?:seconds?|minutes?|hours?|days?|nights?|weeks?|months?|years?|moment|overnight)\b/i.test(text))
        return true;
    return gives(text, wanted) || numbersIn(digits(text), false).some((n) => { const unit = n.parts[n.parts.length - 1].unit; return !unit || (unit === "°" && wanted === "size"); });
}
/** Does a text give what the question wants? A time without a unit counts when it is called one. */
export function gives(text, wanted) {
    const t = digits(text);
    return numbersIn(t, false).some((n) => {
        const unit = n.parts[n.parts.length - 1].unit;
        if (wanted === "number")
            return true;
        if (wanted === "speed")
            return !!n.per || unit === "fps" || TIME.has(unit) || /\bspeed\b/i.test(t.slice(Math.max(0, n.at - 40), n.at));
        if (wanted === "angle")
            return unit === "°" || unit === "rad";
        if (wanted === "time")
            return TIME.has(unit) || /^(?:day|night|week|month|year)s?$/.test(n.noun ?? "") || (!unit && !n.noun && /\b(?:(?<!\bover )time|duration|delay|lifetime|debounce|cooldown|interval)\b/i.test(t.slice(Math.max(0, n.at - 40), n.at)));
        return unit ? !TIME.has(unit) && unit !== "fps" && unit !== "°" : !n.noun;
    });
}
