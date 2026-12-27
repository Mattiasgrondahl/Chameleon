// Turns a request in plain words into one capability, or into the one question that is missing. No
// model: a list of words, so it does the same thing every time. An agent reads the request itself and
// uses this table as its guide. Nothing here opens a page, reads a file or allows anything.
import { CAPABILITIES, capability, type Capability } from "./capabilities.js";
import { action, type Action } from "./result.js";
import { commandFor, quoted } from "./specs.js";

export interface Route {
  capability?: Capability;
  /** What to say, and the one question to ask when something is missing. */
  say: string;
  next: Action[];
}

/** What the person already gave, as far as it is known. */
export interface Given { images?: number; page?: boolean; result?: boolean }

const go = (id: string, say: string, next: Action[] = []): Route => ({ capability: capability(id), say, next });

/** Follow-ups and requests that need more than a list of words. The first match wins. */
const FIRST: [RegExp, (g: Given) => Route | undefined][] = [
  [/^\s*(show me|show it|open it)\W*$|\b(show|open|see|where is|find) (me )?(the|my|that) (last )?(report|results?)\b/i, () => ({ say: "The report page of the last result shows it.", next: [action("Explain the last finding", "why")] })],
  [/^\s*why\W*$/i, () => go("map", "This looks at the last finding close up.", [action("Explain the last finding", "why")])],
  [/\b(check|run|do|try|test|repeat) (it |that |this |the (last |same )?(check|test) )?again\b|\bre-?(check|run)\b|\brepeat (it|that|the)\b|\bonce (more|again)\b|\b(another look|look again)\b/i, () => ({ say: "This runs the last check again, on the page as it is now.", next: [action("Run the last check again", "auto", { again: true })] })],
  [/\bsafer (one|option|change|fix)\b/i, () => go("predict", "This previews the changes of the part again under the conditions of the last finding, and says which one holds.", [action("Preview the changes", "preview")])],
  [/\b(do|check|run|test) (everything|it all|all of it)\b/i, () => ({ say: "It starts with checks that only look: the page against its design, the window widths, and the parts you approved. Clicks, test content, timing and recordings are separate, and each needs your yes. Which page is it?", next: [action("Look at a page", "auto", { url: "<page>" })] })],
  [/\bapprove\b|\baccept\b.*\b(baseline|as (the )?new)\b/i, () => ({ say: "Only you can approve, in a terminal: design-inspector approve <name>. No check does it for you.", next: [] })],
];

/** Work for somebody else, as an order: this tool looks at things and changes nothing. */
const NOT_OURS = /^\W*((please|can you|could you|i want (you )?to|i need (you )?to) )*(delete|erase|translate|order|buy|book|deploy|publish|upload|send|mail|write|commit|push|merge|rename|download|generate|host)\s+(me|us|a|an|the|this|that|these|those|my|our|your|it|them|all|some)\b/i;
/** A button may be labelled "Order" or "Send us a message": a control that is said to be wrong is a report, not an order. */
const REPORT = /\b(button|link|banner|form|summary|card|menu|field|label|badge|icon)s? (is|are|isn't|looks?|overlaps?|overflows?|does(n't| not))\b/i;
/** Asked why, when or how fast, a request is about that, whatever else it names. The first one counts. */
const ASKS = ["speed", "history", "debugger", "library", "rewind", "map"];
/** What such a question can be about. */
const ABOUT = ["inspect", "compare", "responsive", "regions", "lock", "game", "chaos", "style", "scenario", "predict"];

/** What a video is called. `clip` and `recording` are left out: they are also words for other things. */
const FILM = "(?:videos?|gifs?|films?|movies?|trailers?|lectures?|episodes?|tutorials?|screen ?casts?|mp4s?|webms?|mov|mkv)";
/** A video as a part of a page: "the movie poster", "the gif is cropped". */
const PAGE_PART = new RegExp(`\\b${FILM} (\\w+ )?(captions?|grid|section|player|element|cards?|thumbnails?|embed|background|controls?|gallery|tiles?|column|area|box|page|list|poster|banner|button|link|menu|app|site|website)\\b|\\bvideos? still plays?\\b|\\b(padding|margins?|overlap\\w*)\\b`, "i");
const PAGE_SIZE = new RegExp(`\\b${FILM} (?:(?:on|in) (?:the|my|this) \\w+ )?(?:is|gets|gets? too|was|looks) (?:too )?(?:wide|wider|narrow|narrower|big|bigger|small|smaller|tall|taller|cut off|cropped|squashed|stretched)\\b`, "i");
const ON_PAGE = /\b(to|on|in) (the|my|this|a) (web ?)?(page|site|website)\b/i;
/** "Copy the animation in this gif on my site": the page is where it goes, and the video is where it comes from. */
const COPY = new RegExp(`\\b(copy|recreate|rebuild|remake|reproduce|like)\\b.*\\b(from|in|of) (the|a|an|this|that|my) (\\w+ )?(${FILM}|clip|recording)\\b`, "i");
const PAGE_SLOW = /\b(page|site|website|app|gallery|shop|player)\b.*\b(loads?|is|opens?|starts?|feels|gets|got|scrolls?) (\w+ )?(slow(ly)?|laggy|sluggish|choppy)\b/i;
const VIDEO_SOURCE = /\b(two|both|these|2) (\w+ )?clips\b|(?<!\bdifferent )\b(from|in|like|as|of|with) (the|a|an|this|that|my) (\w+ )?(video|clip|recording|tutorial)\b(?! (player|section|grid))/i;
/** These words mean a video wherever they stand, and a time such as 1:05 belongs to one. */
const SURELY_VIDEO = /\b(gifs?|films?|movies?|trailers?|lectures?|episodes?|tutorials?|screen ?casts?|mp4s?|webms?|mov|mkv|srt|vtt)\b|\b(videon|videorna|videoklipp\w*|filmen|klippet|inspelningen)(?![\p{L}])|\b(frame|still|picture|image|moment|second)\b.*\bat \d{1,2}:\d{2}\b|\bwhat (did|does|do) (he|she|they|the (speaker|teacher|narrator|presenter)) say\b/iu;
/** Work on a video, as an order. This tool only looks at videos. */
const MAKING = new RegExp(`^\\W*((please|can you|could you|i want (you )?to|i need (you )?to) )*(${[
  `(convert|compress|trim|crop|shorten|lengthen|rotate|flip|cut|merge|join|combine|split|speed up|slow down|edit|transcode|resize|mute|stabili[sz]e|upscale|reverse|dub|transcribe|caption|subtitle)\\b.*(\\b${FILM}|\\bclips?|\\brecordings?)\\b`,
  `(add|put|burn|insert|overlay|write|make|create)\\b.*\\b(subtitles?|captions|music|sound|a voice|watermark|voice-?over)\\b.*\\b${FILM}\\b`,
  `(download|upload|send|publish|host|delete|translate|buy)( me| us)? (a|an|the|my|this|that) (\\w+ ){0,2}${FILM}\\b`,
  `(remove|erase|blur|replace)\\b.*\\bfrom (the|my|this|a) (${FILM}|clip|recording)\\b`,
  `(make|create|generate|produce|render)( me| us)? (a|an) (\\w+ )?(video|clip|gif|film|movie|trailer)\\b`,
  `make (the|my|this) (${FILM}|clip|recording) (\\w+ )?(shorter|longer|louder|quieter|brighter|darker|sharper|faster|slower|vertical)\\b`,
].join("|")})`, "i");
/** A video that lies on the internet: a known site, a file behind an address, or an order to watch what is there. */
const FAR = /\bhttps?:\/\/\S*(\byoutu|vimeo|tiktok|twitch|dailymotion|\.(webm|mp4|mov|mkv|gif)\b)|^\W*((watch|learn|study)\b|(download|fetch|save|get)\b.*\b(videos?|clip|film|movie|tutorial|recording)\b).*\bhttps?:\/\/(?!localhost|127\.)/i;
/** What was learned from videos before, and what somebody says in one. */
const LEARNED = /\bskill\b.*\b(lessons?|learn(ed|t))\b|\b(lessons?|learn(ed|t))\b.*\bskill\b|\b(forget|which|what)\b.*\b(you|we) (have )?(learn(ed|t)|remember)\b|\b(he|she|they|(the|that|this) (speaker|teacher|lesson|course|guy)) (\w+ )?(say|said|mention\w*|recommend\w*|suggest\w*|use[ds]?|set)\b.*\b(in|from) (the|that|this) (lesson|course|talk)\b|\b(in|from) (the|that|this|my) (lesson|course|talk)\b.*\b(he|she|they|(the|that|this) (speaker|teacher|guy)) (\w+ )?(say|said|mention\w*|recommend\w*|suggest\w*|explain\w*|talk\w*)\b|\b(explained|mentioned|discussed|talked about) (in|during) (the|that|this|my) (lesson|course|talk)\b|^\W*(please )?(forget|delete|erase|wipe)\b.*\b(videos|lessons)\b.*\byou (have )?(learn(ed|t)|remember|know)\b/i;
/** "Which videos did I learn", in each order of these words. "Which value is in the tutorial I learned" asks for something else. */
const LISTING = /^\W*(which|what|list|show)( (me|all|of|the|my|our|your|other))* (videos?|lessons?|tutorials?)\b.*\b((have|did|do) (i|you|we)|(i|you|we)( have|'ve)?)( \w+)? (know|learn(ed|t)?|remember(ed)?|saved?)\b(?! (about|to|how)\b)/i;
/** All that was learned from videos, as a whole wish: "everything about fire" is not all of it. */
const KEPT = new RegExp(`^\\W*((please|can you|could you|i want (you )?to) )*(forget|delete|erase|wipe) (${[
  `(everything|all)( that)? (you|we) (have |'ve )?(learn(ed|t)|know|remember(ed)?|saved|kept)( (about|from|of) (all )?(the |my )?(${FILM}|lessons?))?`,
  `(all|all of|every one of) (the |my |your )?(${FILM}|lessons?) (that )?(you|we) (have |'ve )?(learn(ed|t)|know|remember(ed)?|saved|kept)( from)?`,
  `(all|all of)( (the|my|your))?( (saved|remembered|learned))? lessons`,
].join("|")})( please| now)?\\W*$|^\\W*(please )?forget (all|all of|every one of)( (the|my))? (videos|recordings|clips|tutorials)\\W*$`, "i");
const MEASURED = /^\W*(please )?(forget|delete|erase|wipe|clear) (all )?(of )?(the |my |your )?(?=.*\b(videos?|saved|remembered)\b)((saved|remembered|kept|old|video) )*measurements\b/i;
/** Whether a video on a page plays is a matter of the page, and not of what a file shows. */
const IN_PAGE = new RegExp(`\\b${FILM}\\b.*\\b(on|in) (my|our|the) (header|hero|footer|sidebar|banner|card|dialog|modal|app|shop|home ?page|landing page)\\b`, "i");
const PLAYBACK = /\b(auto-?plays?|buffer(s|ing)?|(does(n't| not)|will not|won't|not|never|stops?) (play(s|ing)?|start(s|ing)?|loop(s|ing)?))\b/i;
/** The same orders with a result this tool can help with: "convert the animation in this video to CSS". */
const FOR_CODE = /\b(css|code|gsap|luau|roblox|react|skill|steps|compare|copy)\b/i;

export function route(said: string, given: Given = {}): Route {
  const text = said.replace(/\u2019/g, "'");
  return filled(text, routeOf(text, given));
}

/** Names of files with these endings, in the order they are said. Half of a name never counts. */
const namesIn = (text: string, ending: string): string[] => [...new Set([...text.matchAll(new RegExp(`"([^"]+\\.(?:${ending}))"|(?<!\\w)'([^']+\\.(?:${ending}))'|(?<![^\\s"'(])([^\\s"'<>(),;]+\\.(?:${ending}))(?=[.?!,;:)]*(?:\\s|$))`, "gi"))].map((m) => m[1] ?? m[2] ?? m[3]))];
const pageIn = (text: string): string | undefined => { const l = namesIn(text, "html?"); return l.length === 1 && !/:\/\//.test(l[0]) ? l[0] : undefined; };

/** The page and the picture that a wish names, in place of the gaps for them. With two of a kind it is not known which is meant. */
function filled(text: string, r: Route): Route {
  const page = pageIn(text);
  const shots = namesIn(text, "png|jpe?g|webp");
  const shot = shots.length === 1 && !/:\/\//.test(shots[0]) ? shots[0] : undefined;
  if (r.capability?.id === "debugger") {
    const c = r.capability;
    return { ...r, capability: { ...c, example: c.example.replace("<design.png>", (shot && quoted(shot)) || "<design.png>").replace("inventory.html", (page && quoted(page)) || "<page>") } };
  }
  let used = false;
  const next = r.next.map((a) => {
    const spec = { ...a.spec };
    if (page && spec.url === "<page>" && commandFor("auto", { url: page })) { spec.url = page; used = true; }
    if (shot && page && spec.reference === "<design.png>" && commandFor("auto", { reference: shot })) spec.reference = shot;
    return { ...a, spec };
  });
  // What is given is not asked for again.
  const say = used && !next.some((a) => JSON.stringify(a.spec).includes('"<')) ? r.say.replace(/ ?(Which page( is it)?\?|Name the page and the design image\.)$/, "") : r.say;
  return { ...r, next, say: say || "Both are named." };
}

/** Of two pictures the target and the other one, when the names or the sentence say which is which. */
function targetOf(text: string): [string, string] | undefined {
  const l = namesIn(text, "png|jpe?g|webp");
  if (l.length !== 2 || l.some((f) => !quoted(f))) return undefined;
  const [x, y] = l.map((f) => Number(REFERENCE.test(f)) - Number(OWN.test(f)));
  return x === y ? undefined : x > y ? [l[0], l[1]] : [l[1], l[0]];
}

function routeOf(text: string, given: Given): Route {
  // An id or a draft can only be one of a video, whatever else is said. Only then does "approve" mean something else.
  const own = draftStep(text) ?? (idsIn(text).length || KEPT.test(text) || MEASURED.test(text) ? video(text) : undefined);
  if (own) return own;
  for (const [re, f] of FIRST) {
    const r = re.test(text) ? f(given) : undefined;
    if (r) return r;
  }
  const files = new Set(text.match(/[^\s"'<>]+\.(png|jpe?g|webp)\b/gi)).size;
  const images = given.images ?? (files || (/\b(this|my|the|a) (screenshot|image|picture)\b/i.test(text) ? 1 : 0));
  if (FAR.test(text)) { const c = capability("video"); return { capability: c, say: "This tool fetches nothing from the internet. Save the video as a file yourself, when you may, and give that file.", next: [] }; }
  if (images === 1 && !given.page && /\bwhat('?s| is) (wrong|off|in (it|this (picture|image|screenshot)))\b|\blook at (this|it)\b/i.test(text)) {
    return go("regions", "One image shows measurable regions and colours, not what was intended. To compare, name the picture or page it should look like.", [action("List the regions", "auto", { image: "<screenshot.png>" })]);
  }
  const two = images === 2 && !given.page && !pageIn(text) ? targetOf(text) : undefined;
  if (two) return go("compare", `${two[0]} is taken as the target, the one it should look like. If it is the other one, swap them.`, [action("Compare them", "auto", { reference: two[0], image: two[1] })]);
  if (images === 2 && !given.page) return go("compare", "Which of the two images is the target, the one it should look like?", [action("Compare them", "auto", { reference: "<target.png>", image: "<screenshot.png>" })]);
  const lower = text.toLowerCase();
  // "Match", "design" and "dialog" are in many requests, so those abilities only win with more hits.
  const scores = NOT_OURS.test(text) && !REPORT.test(text) ? [] : CAPABILITIES.map((c, i) => ({ c, i: ["scenario", "compare", "inspect"].indexOf(c.id) * 100 + i, hits: new Set(lower.match(c.words) ?? []).size })).filter((x) => x.hits).sort((a, b) => b.hits - a.hits || a.i - b.i);
  // A video as a part of a page is looked at like any other part. A video that is named as the source comes before what is in it.
  const file = /\S\.(webm|mp4|mov|mkv|srt|vtt)\b/i.test(text);
  const slowPage = !file && PAGE_SLOW.test(text);
  const part = !file && (slowPage || PAGE_PART.test(text) || PAGE_SIZE.test(text) || (ON_PAGE.test(text) && !COPY.test(text)));
  if (!part && MAKING.test(text) && !FOR_CODE.test(text)) {
    // Cutting is not done here, and where the cuts are is what it can say.
    if (/\binto (its |the |single )?scenes\b/i.test(text) && filesIn(text).films.length) return { ...video(text), say: "It cuts no files. It lists the scenes with their times." };
    return { say: "It only looks at videos. It makes, changes, converts and transcribes none, and it cannot listen. With a file it can say what happens, follow a movement or compare two recordings: design-inspector video look <clip.webm>", next: [] };
  }
  // "A tutorial" of this tool is the demo; every other one is something to learn from.
  const surely = !part && SURELY_VIDEO.test(text) && scores[0]?.c.id !== "playground" && !/\b(when|after|once|if) i (click|press|tap|hover)/i.test(text);
  if (!file && (part || IN_PAGE.test(text)) && new RegExp(`\\b${FILM}\\b`, "i").test(text) && PLAYBACK.test(text)) return { say: "Whether a video on a page plays is not something this tool checks. It can look at where the video sits on the page.", next: [action("Look at the window widths", "auto", { url: "<page>" })] };
  const source = file || surely || (!part && (LEARNED.test(text) || LISTING.test(text))) || (!part && VIDEO_SOURCE.test(text));
  const scored = part && (scores.length > 1 || PAGE_SIZE.test(text)) ? scores.filter((x) => x.c.id !== "video") : scores;
  if (source && (surely || scored[0]?.c.id !== "scenario")) return video(text);
  if (part && !scored.length) { const c = capability("responsive"); return { capability: c, ...answer(c, lower, given) }; }
  // "Only check my checkout button": a part of a page, looked at and never pressed.
  const only = /(\b(check|look at|test)\b.*\b(only|just)\b|\b(only|just) ((want|need) (you )?to )?(check|look at|test)\b|\blook (only|just) at\b|^\W*(only|just) (my|the|this|that)\b).*\b(button|field|menu|card|header|footer|nav\w*|sidebar|form|section|part|table|title|logo|banner|image|search|list|link)\b/i.test(text);
  if (only && !scored.some((x) => x.c.id === "library" || x.c.id === "lock")) return go("responsive", "It looks at that one part inside its page, and never presses it. Which page, and which selector?", [action("Look at one part", "auto", { url: "<page>", selector: "<css>" })]);
  const top = scored[0]?.c.id;
  const asked = ABOUT.includes(top) || ASKS.includes(top) ? ASKS.find((id) => scored.some((x) => x.c.id === id)) : undefined;
  const best = asked ? scored.find((x) => x.c.id === asked) : scored[0];
  if (!best) return { say: "That does not name something this tool can check. What should it look at: a page, or a picture of one?", next: [action("Look at a page", "auto", { url: "<page>" }), action("Look at a picture", "auto", { image: "<screenshot.png>" }), action("See a demo", "demo")] };
  if (best.c.id === "video") return video(text);
  const found = { capability: best.c, ...answer(best.c, lower, given) };
  // A second wish that needs only the page is not dropped without a word.
  if (best.c.mode === "play" && /\band\b/.test(lower) && scored.some((x) => x.c.id === "responsive")) {
    found.say += " The window widths are a second check, which needs only the page.";
    found.next = [...found.next, action("Look at the window widths", "auto", { url: "<page>" })];
  }
  return found;
}

function answer(c: Capability, text: string, given: Given): { say: string; next: Action[] } {
  switch (c.id) {
    case "playground": return { say: c.what, next: [action("Start the demo", "demo")] };
    case "inspect": return { say: "Name the page and the design image.", next: [action("Compare a page with a design", "auto", { url: "<page>", reference: "<design.png>" })] };
    case "compare": return { say: "Which image is the target, the one it should look like?", next: [action("Compare two images", "auto", { reference: "<target.png>", image: "<screenshot.png>" })] };
    case "regions": return { say: "Name the image.", next: [action("List the regions", "auto", { image: "<screenshot.png>" })] };
    case "responsive": return { say: "No design image is needed. Which page?", next: [action("Look at the window widths", "auto", { url: "<page>" })] };
    case "speed": return { say: "A screenshot cannot show speed. A timing needs one interaction described in a part file, and compares it with the page before the change.", next: [action("Time an interaction", "speed", { part: "<name>" })] };
    case "rewind": return { say: `This lists the looks you saved. It changes no code${/better|back/.test(text) ? ", and choosing one approves nothing" : ""}.`, next: [action("Show saved looks and checks", "history", { part: "<name>" })] };
    case "history": return { say: c.what, next: [action("Show the recorded checks", "history", { part: "<name>" })] };
    case "library": return { say: "This finds the approved part and gives a plan for using it. It rewrites nothing.", next: [action("List approved parts", "library", { op: "list" })] };
    case "chaos": return { say: "It clicks and swaps content in a throwaway page, so it needs a part file and your yes.", next: [action("Try long names and more", "chaos", { part: "<name>" })] };
    case "map": return given.result
      ? { say: "It starts from an earlier result.", next: [action("Explain the last finding", "why")] }
      : { say: "It starts from an earlier result. With none yet, look at the page first.", next: [action("Look at a page", "auto", { url: "<page>" }), action("Explain the last finding", "why")] };
    case "predict": return { say: "Name the part and the change.", next: [action("Preview a change", "preview", { part: "<name>", tries: [[{ selector: "<element, as a CSS selector>", property: "<CSS property>", value: "<new value>" }]] })] };
    case "model": return { say: /front/.test(text) && !/side|top|back/.test(text) ? "One view cannot show depth. A render from the side, with the same scale, is needed for that." : `Needed: ${c.needs}. ${c.limit}`, next: [] };
    default: return { say: `Needed: ${c.needs}. ${c.limit}`, next: [] };
  }
}

// ---- Videos: which step, and with which files ------------------------------------------------------

/** The files a wish names, in its order. A name with spaces counts when it stands in quotes. */
function filesIn(text: string): { films: string[]; words?: string } {
  const all = [...text.matchAll(/"([^"]+\.\w{2,4})"|(?<!\w)'([^']+\.\w{2,4})'|([^\s"'<>(),;]+\.(?:webm|mp4|mov|mkv|gif|srt|vtt|txt|sbv))\b/gi)].map((m) => m[1] ?? m[2] ?? m[3]);
  return { films: [...new Set(all.filter((f) => /\.(webm|mp4|mov|mkv|gif)$/i.test(f)))], words: all.find((f) => /\.(srt|vtt|txt|sbv)$/i.test(f)) };
}

const idsIn = (text: string): string[] => [...new Set((text.match(/\bvid-[0-9a-f]{10}\b/gi) ?? []).map((id) => id.toLowerCase()))];
/** Without the words that only say in which lesson to look. */
const withoutIds = (text: string): string => text.replace(/^\W*ask vid-[0-9a-f]{10}\b/i, "").replace(/,? ?(?:\b(?:in|from|of|according to) )?(?:\b(?:the|that|this|my) )?(?:\b(?:video|lesson|tutorial|clip|recording) )?\bvid-[0-9a-f]{10}\b,?/gi, "").replace(/\s+/g, " ").trim();

const TIME = "\\d{1,2}(?::\\d{2}){1,2}(?![\\w:])|\\d+(?:\\.\\d+)? ?(?:ms|milliseconds?|s|secs?|seconds?)\\b";
/** As the options take it: "3 seconds" is 3s. */
const timeOf = (t: string): string => (t.includes(":") ? t : `${parseFloat(t)}${/\d ?m/i.test(t) ? "ms" : "s"}`);
/** The moments it names. "The first 5 seconds" is a length, and no moment. */
const timesIn = (text: string): string[] => [...text.matchAll(new RegExp(`(?:\\b(?:at|after|around|near|and|or|to|the|frames?|stills?)(?: about)? |[,@] ?)(${TIME})|(${TIME})(?= into\\b)`, "gi"))].map((m) => timeOf(m[1] ?? m[2]));
const spanIn = (text: string): string => { const m = new RegExp(`\\b(?:from|between) (${TIME}) (?:to|and|until|till) (${TIME})`, "i").exec(text); return m ? ` --from ${timeOf(m[1])} --to ${timeOf(m[2])}` : ""; };

const REFERENCE = /(^|[^a-z])(ref(erence)?|orig(inal)?|target|goal|theirs?|old|before|expected)(?![a-z])/i;
const OWN = /(^|[^a-z])(mine|my|new|after|copy|current)(?![a-z])/i;
/** "Is a.webm the same as b.webm": the one behind such words is what it should look like. */
const LIKE = /\b(same( \w+)? as|like|as \w+ as|match(es)?|closer to|close to|against|identical to|versus|vs)\b/i;

/** The reference and the own recording. The names say it best, then the sentence, then the order. */
function pairOf(text: string, films: string[]): [string, string] {
  const [a, b] = films;
  if (!b) return a && OWN.test(a) && !REFERENCE.test(a) ? ["<reference.webm>", a] : [a ?? "<reference.webm>", "<yours.webm>"];
  const [x, y] = [a, b].map((f) => Number(REFERENCE.test(f)) - Number(OWN.test(f)));
  return x === y ? (LIKE.test(text.slice(text.indexOf(a) + a.length, text.indexOf(b))) ? [b, a] : [a, b]) : x > y ? [a, b] : [b, a];
}

const SPEAKER = "(?:he|she|they|(?:the|this|that) (?:speaker|teacher|narrator|presenter|author|host|guy|man|woman|tutorial|lecture|lesson|course|talk))(?: (?:in|from) (?:the|that|this) \\w+)?";
const ORDER = "^\\W*(?:(?:please|can you|could you|i want (?:you )?to|i need (?:you )?to) )*";
const SAYS = "(?:says?|said|mention(?:s|ed)?|recommend(?:s|ed)?|suggest(?:s|ed)?|warn(?:s|ed)?|explain(?:s|ed)?|talk(?:s|ed)?)";
type Step = "look" | "frames" | "track" | "camera" | "effects" | "views" | "compare" | "learn" | "ask" | "draft" | "list" | "forget";
const SHAKES = "\\b(?:screen|camera|view|shot|picture|scene)(?:'s)? (?:\\w+ )?shak\\w*|\\bshak(?:e|es|ing) of the (?:screen|camera|view|shot|picture|scene)|\\b(?:strength|force) of the shak\\w*|\\bhow (?:strong|bad|hard|violent) (?:is|are) the shak\\w*|\\b(?:is|are) there (?:any |a )?shak\\w*";
const COPYING = "(?:copy|recreate|rebuild|remake|reproduce|build|make my|convert|turn|kopiera)";
/** Which step a wish needs. The first line that fits wins, so what is said most plainly stands first. */
const STEPS: [Step, RegExp][] = [
  ["forget", new RegExp(`${ORDER}(?:forget|delete|erase|wipe)\\b`, "i")],
  ["list", /^\W*(which|what|list|show)\b.*\b(videos?|lessons?|tutorials?)\b.*\b(remember(ed)?|you (have )?(know|learn(ed|t)|saved))\b/i],
  ["list", LISTING],
  ["draft", /\bskill\b.*\b(lessons?|learn(ed|t))\b|\b(lessons?|learn(ed|t))\b.*\bskill\b/i],
  ["learn", /\bskills?\b/i],
  ["ask", new RegExp(`\\b${SPEAKER} (?:\\w+ )?(?:${SAYS}|use[sd]?|sets?)\\b|\\bthe (?:video|clip|recording) ${SAYS}\\b|\\bhow did they do\\b|\\b(?:search|look (?:through|up)|ask)\\b.*\\b(?:videos|lessons|learn(?:ed|t))\\b`, "i")],
  ["learn", /\b(learn|teach|study|take notes|note down|summari[sz]e (this|the|that|my) (\w+ )*(tutorials?|lectures?|lessons?|talk|episode))\b/i],
  ["ask", /\b(what|which) (point|time|moment|minute|part)\b.*\b(explain\w*|mention\w*|discuss\w*|talk\w* about)\b|\b(when|where) (is|are|was|were)\b.*\b(explained|mentioned|discussed|talked about)\b/i],
  ["camera", new RegExp(`${ORDER}${COPYING}\\b.*(?:\\bcamera (?:move\\w*|motion|path|work|pan|zoom)\\b|${SHAKES})`, "i")],
  ["track", new RegExp(`${ORDER}${COPYING}\\b|\\bi want my\\b.*\\b(?:like|move)\\b|\\bshould (?:play|move|look) `, "i")],
  ["views", /\b(all|every|each|different|several|other|reference) (sides?|angles?|views?|directions?)\b|\bviews? of\b/i],
  ["views", /\b(frames?|stills?|pictures?|images?|shots?)\b(?!.*\b(com(e|es|ing)|enter\w*|slid\w*|fl(y|ies|ying)|mov\w+|drops?|falls?|appears?|jumps?)\b).*\bfrom (behind|above|below|the (side|front|back|rear|top|bottom))\b/i],
  ["compare", /\bcompar\w+|\b(vs|versus|against|identical|differ(s|ent|ences?)?|match(es)?|closer to|than (the|in the) (original|reference))\b|\b(is|are|does|do|has|did)\b.*\b(same|like the (reference|original)|as \w+ as)\b|\bwhat changed between\b|\b(like|as) in the (reference|original)\b/i],
  ["frames", /\b(read|recogni[sz]e)\b.*\b(text|sign|words|letters|label)\b|\bwho (is|are)\b/i],
  ["frames", /\b(grab|get|give|show|pull|save|extract|need|see|want)\b.*\b(frames?(?! ?rate)|stills?|pictures?|images?|snapshots?)\b/i],
  ["camera", new RegExp(SHAKES, "i")],
  ["camera", /\bcamera\b|\b(panned|panning|dolly|handheld)\b|\b(view|shot|picture|scene) (\w+ )?(zoom|pan|tilt|shak|turn|rotat)\w*/i],
  ["look", /\bhow long\b.*\bfades?\b|\b(find|where|when|is there|are there|list)\b.*\b(flash(es)?|cuts?|fades?|scenes?)\b|\bscenes?\b/i],
  ["effects", /\b(flash\w*|glow\w*|explo(sions?|des?)|burst\w*|particles?|sparks?|sparkl\w+|smoke|vfx|effects?)\b/i],
  ["track", /\bhow (does|do|did) .*\b(open|close|appear|enter|come in)s?\b|\b(eas(es?|ing)|curve|how (fast|far|quick(ly)?|long|many (px|pixels|degrees))|rotat\w+|follow|track|timing|duration|speed|mov(e|es|ed|ing|ement)|motion|animat\w+|transitions?|bounc\w+|slid(e|es|ing)|spin\w*|swing\w*|wobbl\w+|shak(e|es|ing)|travel\w*)\b/i],
  ["learn", /\b(tutorials?|lectures?|lessons?|transcripts?|subtitles?|captions?|the talk|(main|the) (steps|points))\b/i],
];
/** One moment in a video is looked at, unless something else is asked about it. */
const MOMENT = /\b(show|see|look(s|ed)?|zoom|what is|what's|frames?|stills?|picture|image|grab|get|pull)\b/i;

function stepOf(text: string, films: string[], words?: string): Step {
  // A name such as "camera-move.mp4" says nothing about what is wanted.
  const said = [...films, ...(words ? [words] : [])].reduce((t, f) => t.split(f).join("…"), text);
  // With the words given as well and nothing else asked for, both are read.
  const step = STEPS.find(([, re]) => re.test(said))?.[0] ?? (films.length && words ? "learn" : "look");
  if (step === "learn" || step === "ask" || step === "forget") return step;
  if (films.length > 1) return "compare";
  if (timesIn(said).length && !spanIn(said) && MOMENT.test(said) && ["look", "frames", "camera", "views", "learn"].includes(step)) return "frames";
  return step;
}

const command = (step: string, rest: string, say: string): Route => ({ capability: { ...capability("video"), example: `design-inspector video ${step} ${rest}`.trim() }, say, next: [] });

/** What a skill is called. A name of one word could be any word, so it has to be said that it is one. */
const nameIn = (text: string): string | undefined => (/\b(?:called|named|call it|name it) ["']?([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(?![\w.-])/i.exec(text) ?? /\bdrafts? ["']?([a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?![\w.-])/i.exec(text) ?? /\b([a-z][a-z0-9]*(?:-[a-z0-9]+)+)["']? skill\b/i.exec(text))?.[1].toLowerCase();

/** What is done with a draft that is there. Making one is a step of its own. */
function draftStep(text: string): Route | undefined {
  if (!/\bskill drafts?\b|\bdrafts? (of|for) (a|the|my|this|that) skill\b|\bdraft ["']?[a-z][a-z0-9]*(-[a-z0-9]+)+(?![\w.-])/i.test(text) || /\b(make|write|create|turn(?! on)|build|generate|add)\b/i.test(text)) return undefined;
  const name = nameIn(text) ?? "<name>";
  const which = name === "<name>" ? " The names: design-inspector video drafts" : "";
  if (/^\W*(which|what|list|show( me)?|are there)\b.*\bdrafts\b/i.test(text)) return command("drafts", "", "It lists the drafts. None of them is in use because of that.");
  if (new RegExp(`${ORDER}(?:forget|delete|erase|wipe|remove)\\b`, "i").test(text)) return { say: "A draft is a folder in .design-inspector/skill-drafts. Delete that folder yourself, when you no longer want it.", next: [] };
  if (/\b(check|validate|safe|harmful|harmless|test)\b/i.test(text)) return command("validate", name, `It looks for known kinds of harmful content, by a list of rules. Read the draft as well.${which}`);
  if (/\b(approve|accept|install|activate|enable|use|turn on)\b/i.test(text)) return command("approve", name, `Only you can put a draft in use, in a terminal: it shows the whole draft and asks for a typed yes.${which}`);
  return undefined;
}

/** The command for a wish about a video, with the files, ids and times it names. */
function video(text: string): Route {
  const { films, words } = filesIn(text);
  const ids = idsIn(text);
  // A name that no shell would take as it is stays a gap to fill.
  const name = (f: string | undefined, gap: string) => (f && quoted(f)) || gap;
  const film = name(films[0], "<clip.webm>");
  const step = !films.length && words && !/\b(videos?|clips?)\b/i.test(text) ? (stepOf(text, []) === "ask" ? "ask" : "learn") : plan();
  const from = { film: films.length ? ` --video ${film}` : "", words: words || films.length ? ` --transcript ${name(words, "<words.srt>")}` : "" };
  const [a, b] = pairOf(text, films);
  const span = spanIn(text);
  const at = span ? [] : timesIn(text).slice(0, 6);
  // What was named and does not fit into the command is said: dropped in silence, it looks as if it was used.
  const first = new RegExp(`\\bfirst (${TIME})`, "i").exec(text);
  const unused = [...(at.length && ["look", "track", "camera", "effects", "views"].includes(step) ? [`For only the part around ${at[0]}, add --from and --to.`] : []), ...(first && !span && films.length && step !== "learn" && step !== "ask" ? [`For only the first ${timeOf(first[1])}, add --to ${timeOf(first[1])}.`] : []), ...(films.length && words && step !== "learn" && step !== "ask" ? ["This step looks at the pictures only. What is said is for: design-inspector video learn"] : [])];
  const part = film + span;
  const how: Record<Step, [string, string]> = {
    look: [part, "It lists scenes, cuts, flashes and movements with their times."],
    frames: [part + at.map((t) => ` --at ${t}`).join(""), /\b(who|read|recogni[sz]e)\b/i.test(text) ? "It reads no text and names nobody. It gives the pictures, and you look." : at.length ? "It gives the pictures at these times." : "It gives eight moments spread over the video. For others, add --at 1.5s, more than once if you like."],
    track: [part, "It says how far, how long and with which curve a thing moves. If it follows the wrong one, point it out with --box and --at."],
    camera: [part, "It measures shifts, zooms, turns and shaking of the whole picture."],
    effects: [part, "It measures start, length, size and colour of flashes and bursts. For one part of the picture add --box."],
    views: [part, "It picks frames that show the thing from different sides. Which side is which, you say."],
    compare: [`${name(a, "<reference.webm>")} ${name(b, "<yours.webm>")}`, "The first file is the reference, the second is your recording."],
    learn: [`${films.length || !words ? `${film} ` : ""}--transcript ${name(words, "<words.srt>")}`, `It cannot listen: what is said comes from the transcript. Without one, leave that out, and only the pictures are known.${/\bskill/i.test(text) ? " After that, a draft of a skill: design-inspector video draft <name> --id <vid-...>" : ""}`],
    ask: [`${name(withoutIds(text), '"your question"')}${ids.length ? ` --id ${ids[0]}` : ""}${from.film}${from.words}`, films.length || words ? "It looks in what is said, so it needs the transcript." : ids.length ? `It looks in what was learned from that video.${ids.length > 1 ? " It takes one id at a time." : ""}` : "It looks in what was learned from videos before. A new one comes first: design-inspector video learn <clip.webm> --transcript <words.srt>"],
    draft: [`${nameIn(text) ?? "<name>"} ${ids.length ? ids.map((id) => `--id ${id}`).join(" ") : "--id <vid-...>"}`, `It writes a draft that is not in use.${ids.length ? "" : " The ids: design-inspector video list"}`],
    list: ["", "It lists the videos that something was learned from."],
    forget: [ids[0] ?? (MEASURED.test(text) ? "--measurements" : KEPT.test(text) ? "--all" : "<vid-...>"), `Only you can remove things. This says what would go, and removes nothing yet.${ids.length > 1 ? " It takes one id at a time." : ids.length || KEPT.test(text) || MEASURED.test(text) ? "" : " The ids: design-inspector video list"}`],
  };
  return command(step, how[step][0], [how[step][1], ...unused].join(" "));

  /** An id stands for what was learned, and only these steps take one. */
  function plan(): Step {
    if (KEPT.test(text) || MEASURED.test(text)) return "forget";
    const s = stepOf(text, films, words);
    if (!ids.length || films.length) return s;
    return /\bskills?\b/i.test(text) ? "draft" : s === "forget" || s === "draft" ? s : "ask";
  }
}
