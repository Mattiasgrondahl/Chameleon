// Two product pages: an email client (p-mail) and a course player (p-course), eight single mistakes each.
import { A, mk, on } from "../setkit.js";
import type { BenchPage } from "../pages.js";

/* ------------------------------------------------------------------ email */

const mailBase = `:root{--ink:#1f2a24;--muted:#69756d;--line:#dde3da;--paper:#fcfcf9;--side:#f1f4ee;--moss:#2f6b4f;--tint:#e3ede5;--r:6px}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:0.875rem/1.45 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif}
h1,h2,h3,p,ul{margin:0;padding:0}ul{list-style:none}button{font:inherit;color:inherit;cursor:pointer}
svg{display:block;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}`;

const mailCss = `
.mail{display:grid;grid-template-columns:232px 384px minmax(0,1fr);grid-template-rows:60px minmax(0,1fr);height:900px;overflow:hidden}
.topbar{grid-column:1/-1;display:flex;align-items:center;padding:0 20px;background:#fff;border-bottom:1px solid var(--line)}
.topbar__brand{display:flex;align-items:center;gap:10px;width:212px;font-size:1.0625rem;font-weight:650;letter-spacing:-0.01em}
.topbar__brand svg{color:var(--moss)}
.search{display:flex;align-items:center;gap:10px;width:460px;height:36px;padding:0 10px 0 12px;background:var(--side);border:1px solid var(--line);border-radius:var(--r);color:var(--muted)}
.topbar__status{margin-left:auto;color:var(--muted);font-size:0.8125rem}
.avatar{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:#d8c7a4;color:#4d3d1b;font-size:0.75rem;font-weight:600}
.topbar .avatar{margin-left:16px}
.folders{display:flex;flex-direction:column;padding:16px 12px;background:var(--side);border-right:1px solid var(--line)}
.compose{display:flex;align-items:center;justify-content:center;gap:8px;height:40px;margin-bottom:18px;border:0;border-radius:var(--r);background:var(--moss);color:#fff;font-weight:600}
.compose::before{content:"+";font-size:1.25rem;font-weight:400;line-height:1}
.folders__list{display:flex;flex-direction:column;gap:2px}
.folder{display:flex;align-items:center;gap:11px;height:34px;padding:0 10px;border-radius:var(--r);color:#3d4a42}
.folder svg{color:var(--muted)}
.folder b{margin-left:auto;font-size:0.75rem;font-weight:600;color:var(--muted)}
.folder--on{background:var(--tint);color:#1d4a35;font-weight:600}
.folder--on svg,.folder--on b{color:var(--moss)}
.folders__title{margin:24px 10px 8px;font-size:0.75rem;font-weight:600;color:var(--muted)}
.label{display:flex;align-items:center;gap:12px;padding:6px 12px;color:#3d4a42}
.label::before{content:"";width:10px;height:10px;border-radius:3px;background:var(--dot)}
.quota{margin-top:auto;padding:14px 10px 4px;border-top:1px solid var(--line);font-size:0.75rem;color:var(--muted)}
.quota::before{content:"";display:block;height:6px;margin-bottom:8px;border-radius:3px;background:linear-gradient(90deg,var(--moss) 62%,#d6ddd3 62%)}
.threads{overflow:hidden;background:#fff;border-right:1px solid var(--line)}
.threads__head{display:flex;align-items:baseline;justify-content:space-between;height:56px;padding:16px 18px 0;border-bottom:1px solid var(--line)}
.threads__head h1{font-size:1.125rem;line-height:1.3;font-weight:650}
.threads__head span{font-size:0.8125rem;color:var(--muted)}
.thread{display:grid;grid-template-columns:1fr auto;column-gap:12px;padding:16px 18px;border-bottom:1px solid var(--line)}
.thread strong{font-weight:500}
.thread time{font-size:0.75rem;line-height:1.7;color:var(--muted)}
.thread h3{grid-column:1/-1;margin-top:1px;font-size:0.875rem;font-weight:400}
.thread p{grid-column:1/-1;margin-top:3px;font-size:0.8125rem;color:var(--muted);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.thread--new strong,.thread--new h3{font-weight:650}
.thread--open{background:var(--tint);box-shadow:inset 3px 0 0 var(--moss)}
.reader{overflow:hidden}
.tools{display:flex;align-items:center;gap:6px;height:56px;padding:0 36px;border-bottom:1px solid var(--line);color:var(--muted)}
.tools button{height:32px;padding:0 12px;border:1px solid var(--line);border-radius:var(--r);background:#fff;color:#3d4a42}
.tools span{margin-left:auto;font-size:0.8125rem}
.letter{max-width:740px;padding:26px 36px 0}
.letter__title{font-size:1.5rem;line-height:1.25;font-weight:650;letter-spacing:-0.015em}
.sender{display:grid;grid-template-columns:40px 1fr auto;column-gap:12px;align-items:center;margin-top:20px}
.sender .avatar{grid-row:span 2;width:40px;height:40px;background:#c9dccf;color:#1d4a35;font-size:0.875rem}
.sender strong{font-weight:600}.sender time{font-size:0.8125rem;color:var(--muted)}
.sender small{grid-column:2/-1;font-size:0.8125rem;color:var(--muted)}
.letter__body{margin-top:22px;font-size:0.9375rem;line-height:1.6}
.letter__body p+p,.letter__body ul,.letter__body ul+p{margin-top:12px}
.letter__body li{position:relative;padding-left:18px}
.letter__body li::before{content:"";position:absolute;left:3px;top:0.65em;width:5px;height:5px;border-radius:50%;background:var(--moss)}
.files{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-top:22px}
.file{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r);background:#fff;font-size:0.8125rem;line-height:1.35}
.file::before{content:attr(data-type);flex:none;padding:8px 5px;border-radius:4px;background:var(--tint);color:var(--moss);font-size:0.6875rem;font-weight:700;line-height:1}
.file small{display:block;font-size:0.75rem;color:var(--muted)}
.reply{margin-top:22px;border:1px solid #c9d2c7;border-radius:var(--r);background:#fff}
.reply__text{height:72px;padding:12px 14px;color:var(--muted)}
.reply__foot{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:8px 8px 8px 14px;border-top:1px solid var(--line);font-size:0.8125rem;color:var(--muted)}
.reply__buttons{display:flex;gap:8px}
.btn{height:32px;padding:0 14px;border:1px solid var(--line);border-radius:var(--r);background:#fff;color:var(--ink);font-weight:500}
.btn--main{border-color:var(--moss);background:var(--moss);color:#fff}`;

const ico = (d: string, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 18 18"><path d="${d}"/></svg>`;
const folder = (name: string, d: string, count = "", mod = "") =>
  `<li class="folder${mod}">${ico(d)}<span>${name}</span>${count ? `<b>${count}</b>` : ""}</li>`;
const thread = (from: string, time: string, subject: string, text: string, mod = "") =>
  `<article class="thread${mod}"><strong>${from}</strong><time>${time}</time><h3>${subject}</h3><p>${text}</p></article>`;
const file = (name: string, size: string, type: string) => `<li class="file" data-type="${type}"><div>${name}<small>${size}</small></div></li>`;
const DRAFTS = folder("Drafts", "M3 15l1-4 8-8 3 3-8 8z", "3");

const mailBody = `<div class="mail">
<header class="topbar"><div class="topbar__brand">${ico("M2 4h14v10H2z M2 5l7 5 7-5", 22)}Larkpost</div>
<div class="search">${ico("M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3z M12 12l3 3", 16)}<span>Search mail, people and files</span></div>
<span class="topbar__status">Synced just now</span><span class="avatar">NO</span></header>
<aside class="folders"><button class="compose">New message</button>
<ul class="folders__list">${folder("Inbox", "M2 10l2-6h10l2 6v5H2z M2 10h4l1 2h4l1-2h4", "12", " folder--on")}${folder("Starred", "M9 2l2 5h5l-4 3 1.500 5L9 12l-4.500 3L6 10 2 7h5z")}${folder("Snoozed", "M9 3a6 6 0 1 0 0 12A6 6 0 0 0 9 3z M9 6v3l2 1", "2")}${DRAFTS}${folder("Sent", "M2 9l14-6-5 13-3-5z")}${folder("Archive", "M2 3h14v4H2z M3 7v8h12V7 M7 10h4")}</ul>
<h2 class="folders__title">Labels</h2>
<ul class="labels"><li class="label" style="--dot:#c9792f">Allotment</li><li class="label" style="--dot:#4a78a8">Workshop</li><li class="label" style="--dot:#9a5c8c">Travel</li></ul>
<div class="quota">9.3 GB of 15 GB used</div></aside>
<section class="threads"><header class="threads__head"><h1>Inbox</h1><span>12 unread</span></header>
${thread("Imke Verhoeven", "09:42", "Greenhouse plan and the revised quote", "I have moved the door to the south side and added two vents. The quote now includes the glass and the delivery from the yard.", " thread--open")}
${thread("Tobias Lund", "08:15", "Keys for the tool shed", "The old padlock is gone, so please collect a new key from me before Saturday. I am at the gate until noon.", " thread--new")}
${thread("Harbour Library", "Yesterday", "Two loans are due on Friday", "You can renew both titles once more. After that we have to pass them on to the next reader on the list.", " thread--new")}
${thread("Mirela Dascal", "Yesterday", "Photos from the spring market", "There are about forty of them. My favourites are the ones with the seed table and the rain on the awning.")}
${thread("Osric Penn", "Mon", "Re: Compost delivery", "Six cubic metres will do for the raised beds. Can the lorry get past the bollards on the lane?")}
${thread("Paulina Reyes", "Sun", "Train times for the coast", "The direct one leaves at 7:50 and the next one means a change with nine minutes to spare.")}
</section>
<main class="reader"><div class="tools"><button>Archive</button><button>Snooze</button><button>Delete</button><span>1 of 148</span></div>
<article class="letter"><h2 class="letter__title">Greenhouse plan and the revised quote</h2>
<div class="sender"><span class="avatar">IV</span><strong>Imke Verhoeven</strong><time>Today, 09:42</time><small>to Nadia Okafor and Tobias Lund</small></div>
<div class="letter__body"><p>Hello Nadia,</p><p>Thank you for walking the plot with me on Sunday. I have moved the door to the south side, so the path stays dry and the water butt can keep its place by the fence.</p><ul><li>Two roof vents that open by themselves above 24 degrees</li><li>A brick footing along the north wall, one course higher than before</li><li>Glass and delivery are now part of the price</li></ul><p>If you agree by Thursday, the yard can cut the frame this month and we could put it up before the last frost has passed.</p><p>Warm regards,<br>Imke</p></div>
<ul class="files">${file("Plan-south-door.pdf", "1.8 MB", "PDF")}${file("Quote-revised.pdf", "240 KB", "PDF")}${file("Plot-photo.jpg", "3.1 MB", "JPG")}</ul>
<div class="reply"><div class="reply__text">Reply to Imke and Tobias</div><div class="reply__foot"><span>Draft saved at 09:58</span><div class="reply__buttons"><button class="btn">Add file</button><button class="btn btn--main">Send reply</button></div></div></div></article></main>
</div>`;

const mail: BenchPage = { id: "p-mail", base: mailBase, css: mailCss, body: mailBody, width: 1440, height: 900 };

/* ----------------------------------------------------------------- course */

const courseBase = `html{font-size:16px}*{box-sizing:border-box;margin:0;padding:0}
body{background:#f4f1f7;color:#2a2136;font-family:"Trebuchet MS","Gill Sans",Verdana,sans-serif;font-size:.9375rem;line-height:1.5}
a{color:inherit;text-decoration:none}ol,ul{list-style:none}`;

const courseCss = `
.container{width:92%;max-width:72.5rem;margin-inline:auto}
.flex{display:flex}.items-center{align-items:center}.justify-between{justify-content:space-between}
.gap-2{gap:.5rem}.gap-3{gap:.75rem}.gap-6{gap:1.5rem}
.mb-2{margin-bottom:.5rem}.mb-4{margin-bottom:1rem}.mb-6{margin-bottom:1.5rem}.mb-10{margin-bottom:2.5rem}
.text-sm{font-size:.8125rem}.text-soft{color:#74687f}.serif{font-family:Georgia,"Times New Roman",serif}
.site-nav{position:sticky;top:0;z-index:2;background:#2b1b40;color:#e9e0f3}
.site-nav .container{height:3.5rem}
.site-nav strong{font-size:1.1875rem;font-weight:400;color:#fff}
.site-nav a[aria-current]{color:#ffb59c}
.initial{width:2rem;height:2rem;border-radius:50%;background:#ff8a65;color:#2b1b40;font-size:.8125rem;font-weight:700;line-height:2rem;text-align:center}
.hero{padding:1.5rem 0 6.5rem;background:#3a2657;color:#cfc0e2}
.hero h1{margin-top:.25rem;font-size:2rem;font-weight:400;line-height:1.2;color:#fff}
.hero-meta{margin-left:auto}
.course-grid{display:grid;grid-template-columns:minmax(0,1fr) 21.5rem;gap:1.75rem;align-items:start;margin-top:-5rem}
.player{position:relative;aspect-ratio:16/9;border-radius:1rem;overflow:hidden;background:radial-gradient(circle at 70% 25%,#8b6bb3,#4d3472 55%,#241536);box-shadow:0 .75rem 2rem rgb(43 27 64/.28)}
.play{position:absolute;inset:0;width:4.75rem;height:4.75rem;margin:auto;border-radius:50%;background:#ff8a65}
.play svg{display:block;width:100%;height:100%}
.caption{position:absolute;left:1.5rem;top:1.25rem;color:#fff;font-size:1.125rem}
.controls{position:absolute;left:1.5rem;right:1.5rem;bottom:1rem;color:#fff}
.scrub{flex:1;height:.3125rem;border-radius:1rem;background:linear-gradient(90deg,#ff8a65 38%,rgb(255 255 255/.35) 38%)}
.lesson-head h2{font-size:1.4375rem;font-weight:400;line-height:1.25}
.button{padding:.5625rem 1.125rem;border-radius:2rem;background:#e4dbee;color:#3a2657;font-size:.875rem;font-weight:700;white-space:nowrap}
.button-primary{background:#d9532c;color:#fff}
.lesson-copy{max-width:44rem}
.resources{display:flex;flex-wrap:wrap;gap:1rem}
.resource{flex:1 1 13rem;padding:.75rem 1rem;border-radius:.75rem;background:#fff}
.resource b{display:block;font-size:.9375rem}
.outline{padding:1.375rem 1.25rem 1rem;border-radius:1rem;background:#fff;box-shadow:0 .5rem 1.5rem rgb(43 27 64/.12)}
.outline h2{font-size:1.25rem;font-weight:400}
.meter{height:.625rem;border-radius:1rem;background:#ebe4f1;overflow:hidden}
.meter span{display:block;width:45%;height:100%;border-radius:inherit;background:#d9532c}
.unit{margin-top:1.125rem;padding-bottom:.375rem;color:#74687f;font-size:.75rem;font-weight:700}
.lesson{display:flex;align-items:center;gap:.75rem;margin-inline:-.625rem;padding:.4375rem .625rem;border-radius:.625rem}
.lesson span{flex:1}
.lesson small{color:#74687f;font-size:.8125rem}
.tick{flex:none;width:1.375rem;height:1.375rem}
.lesson.now{background:#fde9e2;color:#8f2f12;font-weight:700}`;

const done = `<svg class="tick" viewBox="0 0 22 22"><circle cx="11" cy="11" r="11" fill="#5b8f6b"/><path d="M6.500 11.500l3 3 6-6.500" fill="none" stroke="#fff" stroke-width="2"/></svg>`;
const todo = `<svg class="tick" viewBox="0 0 22 22"><circle cx="11" cy="11" r="10" fill="none" stroke="#c9bdd6" stroke-width="2"/></svg>`;
const current = `<svg class="tick" viewBox="0 0 22 22"><circle cx="11" cy="11" r="11" fill="#d9532c"/><path d="M9 7l6 4-6 4z" fill="#fff"/></svg>`;
const lesson = (mark: string, title: string, time: string, mod = "") => `<li class="lesson${mod}">${mark}<span>${title}</span><small>${time}</small></li>`;
const GRAIN = lesson(done, "Finding the grain", "11:20");
const PLAYER_OPEN = `<div class="player mb-6">`;

const courseBody = `<nav class="site-nav"><div class="container flex items-center gap-6"><strong class="serif">Folded &amp; Bound</strong><a href="#" aria-current="page">My courses</a><a href="#">Library</a><a href="#">Meetups</a><span class="text-sm" style="margin-left:auto">6 day streak</span><span class="initial">JT</span></div></nav>
<header class="hero"><div class="container flex items-center"><div><p class="text-sm">Bookbinding / Beginner course</p><h1 class="serif">Make your first hardback notebook</h1></div><p class="hero-meta text-sm">Taught by Rosalind Achebe</p></div></header>
<main class="container course-grid"><section>
${PLAYER_OPEN}<p class="caption serif">Lesson 5</p><a class="play" href="#" aria-label="Play"><svg viewBox="0 0 76 76"><path d="M31 25l22 13-22 13z" fill="#2b1b40"/></svg></a><div class="controls flex items-center gap-3 text-sm"><span>5:48</span><div class="scrub"></div><span>15:10</span></div></div>
<div class="lesson-head flex items-center justify-between mb-2"><h2 class="serif">Sewing the sections together</h2><div class="flex gap-2"><a class="button" href="#">Save note</a><a class="button button-primary" href="#">Mark as complete</a></div></div>
<p class="lesson-copy text-soft mb-4">Thread a waxed needle through five folded sections and lock each row with a kettle stitch, so that the spine stays flat and the pages open wide.</p>
<ul class="resources"><li class="resource"><b>Stitch diagram</b><span class="text-sm text-soft">PDF, 2 pages</span></li><li class="resource"><b>Tool checklist</b><span class="text-sm text-soft">PDF, 1 page</span></li><li class="resource"><b>Class discussion</b><span class="text-sm text-soft">18 replies</span></li></ul>
</section>
<aside class="outline"><div class="flex items-center justify-between mb-2"><h2 class="serif">Your progress</h2><span class="text-sm text-soft">45%</span></div><div class="meter mb-2"><span></span></div><p class="text-sm text-soft">4 of 9 lessons finished</p>
<h3 class="unit">Unit 1: Paper</h3><ol class="lessons">${lesson(done, "Tools and materials", "6:05")}${GRAIN}${lesson(done, "Folding the sections", "9:48")}${lesson(done, "Punching the holes", "7:32")}</ol>
<h3 class="unit">Unit 2: Binding</h3><ol class="lessons">${lesson(current, "Sewing the sections", "15:10", " now")}${lesson(todo, "Gluing the spine", "8:26")}${lesson(todo, "Cutting the boards", "10:14")}${lesson(todo, "Covering in cloth", "13:37")}${lesson(todo, "Casing in", "12:02")}</ol></aside></main>`;

const course: BenchPage = { id: "p-course", base: courseBase, css: courseCss, body: courseBody, width: 1280, height: 900 };

export const PAGES: Record<string, BenchPage> = { [mail.id]: mail, [course.id]: course };

/** Replace exactly one occurrence, and fail loudly when the page text has drifted. */
const swap = (from: string, to: string) => (b: string) => {
  if (b.split(from).length !== 2) throw new Error(`expected one match for: ${from.slice(0, 60)}`);
  return b.replace(from, () => to);
};

export const SCENARIOS = [
  mk("track", "p-mail", "message list column 384->344", [
    A(on("div.mail"), ["size", "spacing"], /template|columns|track|width/),
    A(on("section.threads"), "size", /width/),
  ], { css: ".mail{grid-template-columns:232px 344px minmax(0,1fr)}" }),
  mk("gap", "p-mail", "folder list gap 2->8", [
    A(on("ul.folders__list"), "spacing", /gap|spacing/),
    A(on("li.folder", "li.folder.folder--on"), "spacing", /gap|spacing|margin/),
  ], { css: ".folders__list{gap:8px}" }),
  mk("padding", "p-mail", "message row padding 16->22 top and bottom", [
    A(on("article.thread", "article.thread.thread--open", "article.thread.thread--new"), "spacing", /padding|spacing/),
  ], { css: ".thread{padding:22px 18px}" }),
  mk("type", "p-mail", "message title 24->30", [
    A(on("h2.letter__title"), "typography", /size|^font$/),
  ], { css: ".letter__title{font-size:1.875rem}" }),
  mk("type", "p-mail", "letter line height 1.6->1.8", [
    A(on("div.letter__body"), "typography", /line/),
    A(/^(div\.letter__body\S* > )?p:nth-of-type\(\d\)$|div\.letter__body\S* > ul/, "typography", /line/),
  ], { css: ".letter__body{line-height:1.8}" }),
  mk("missing", "p-mail", "drafts folder missing", [
    A(on("ul.folders__list"), "missing-element"),
    // The gap is between the third row and the row that is now fourth.
    A(/(^|[ >])li\.folder:nth-of-type\([34]\)( >> nth=\d+)?$/, "missing-element"),
  ], { body: swap(DRAFTS, "") }),
  mk("colour", "p-mail", "compose button blue instead of green", [
    A(on("button.compose"), "color", /background|fill/),
  ], { css: ".compose{background:#2f5d8c}" }),
  mk("align", "p-mail", "reply footer packed to the left", [
    A(on("div.reply__foot"), ["position", "spacing"], /justify|align|gap|spacing/),
    A(on("div.reply__buttons"), "position"),
    A(on("div.reply__buttons"), "spacing", /margin|gap|spacing/),
    A(/div\.reply__foot[^ >]* > span$/, "spacing", /margin|gap|spacing/),
  ], { css: ".reply__foot{justify-content:flex-start}" }),

  mk("width", "p-course", "container max-width 1160->1088", [
    A(/(^|[ >])(div|main)\.container[^ >]*( >> nth=\d+)?$/, "size", /width/),
    // Wider side gutters on the same containers give the identical picture.
    A(/(^|[ >])(div|main)\.container[^ >]*( >> nth=\d+)?$/, "spacing", /^(padding|margin)(-(left|right|inline).*)?$/),
  ], { css: ".container{max-width:68rem}" }),
  mk("margin", "p-course", "space under the video 24->40", [
    A(on("div.player", "div.player.mb-10"), "spacing", /margin|gap|spacing/),
    A(/div\.lesson-head[^ >]*$/, "spacing", /^(margin|padding)(-(top|block).*)?$|gap|spacing/),
  ], { body: swap(PLAYER_OPEN, PLAYER_OPEN.replace("mb-6", "mb-10")) }),
  mk("size", "p-course", "resource cards too wide, third one wraps", [
    A(on("li.resource"), "size", /width|flex|basis|size/),
  ], { css: ".resource{flex-basis:17rem}" }),
  mk("extra", "p-course", "extra lesson in unit 1", [
    A(/ol\.lessons(:nth-of-type\(1\))? > li\.lesson:nth-of-type\(3\)/, "unexpected-element"),
    A(/ol\.lessons:nth-of-type\(1\)$/, "unexpected-element"),
  ], { body: swap(GRAIN, GRAIN + lesson(done, "Choosing a thread", "5:51")) }),
  mk("wording", "p-course", "primary button says Complete", [
    A(on("a.button.button-primary"), "content"),
  ], { body: swap("Mark as complete", "Complete") }),
  mk("radius", "p-course", "video corners 16->4", [
    A(on("div.player", "div.player.mb-6"), "border-radius"),
  ], { css: ".player{border-radius:.25rem}" }),
  mk("size", "p-course", "lesson status icons 22->30", [
    A(/svg\.tick[^ >]*$/, "size", /width|height|size/),
  ], { css: ".tick{width:1.875rem;height:1.875rem}" }),
  mk("type", "p-course", "course title bold instead of regular", [
    A(on("h1.serif"), "typography", /weight|^font$/),
  ], { css: ".hero h1{font-weight:700}" }),
];
