// Two blind-authored pages: a hiring pipeline (desktop) and a museum home page (tablet).
import { A, mk, on } from "../setkit.js";
import type { BenchPage } from "../pages.js";

/* ------------------------------------------------------------------ hiring pipeline */

const pipelineBase = `
*,*::before,*::after{box-sizing:border-box}
html{font-size:16px}
body{margin:0;background:var(--ground);color:var(--ink);font:400 .875rem/1.45 "Segoe UI",system-ui,-apple-system,"Helvetica Neue",sans-serif}
h1,h2,h3,p,ol,ul,dl,dd,blockquote{margin:0;padding:0}
ol,ul{list-style:none}
a{color:inherit;text-decoration:none}
button{font:inherit;color:inherit;cursor:pointer}
:root{--ground:#f3f5f4;--sheet:#fff;--ink:#17231f;--ink-2:#5b6a64;--line:#d9dfdc;--pine:#12594a;--pine-soft:#dcebe5;--plum:#7a3560;--plum-soft:#f3e3ed;--amber-soft:#fbedcf;--amber:#7d5200;--r:.375rem}
`;

const pipelineCss = `
.topbar{position:sticky;top:0;display:flex;align-items:center;height:3.5rem;padding:0 5rem;background:var(--pine);color:#fff}
.topbar__home{display:flex;align-items:center;gap:.5rem;font-weight:600;font-size:1rem}
.topbar__nav{display:flex;margin-left:2.5rem}
.topbar__nav a{padding:.375rem .75rem;border-radius:var(--r);color:#c5ddd5}
.topbar__nav a[aria-current]{background:rgb(255 255 255 / .14);color:#fff}
.topbar__nav a + a{margin-left:.25rem}
.search{display:flex;align-items:center;gap:.5rem;width:16rem;height:2.125rem;margin-left:auto;padding:0 .75rem;border-radius:var(--r);background:#0c4539;color:#a9c9bf;font-size:.8125rem}
.wrap{max-width:80rem;margin-inline:auto;padding-top:1.75rem}
.job{display:flex;align-items:flex-end;justify-content:space-between}
.job__crumb{color:var(--ink-2);font-size:.8125rem}
.job h1{margin-top:.25rem;font-size:1.75rem;line-height:1.25;font-weight:600;letter-spacing:-.01em}
.job__meta{margin-top:.375rem;color:var(--ink-2)}
.job__actions{display:flex;gap:.625rem}
.btn{height:2.25rem;padding:0 1rem;border:1px solid var(--line);border-radius:var(--r);background:var(--sheet);font-weight:600}
.btn--solid{border-color:var(--pine);background:var(--pine);color:#fff}
.stages{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:.75rem;margin-top:1.5rem;margin-bottom:1.5rem}
.stage{display:flex;align-items:baseline;justify-content:space-between;padding:.75rem 1rem;border:1px solid var(--line);border-radius:var(--r);background:var(--sheet);color:var(--ink-2)}
.stage strong{color:var(--ink);font-size:1.25rem;line-height:1.2;font-weight:600}
.stage--now{border-color:var(--pine);background:var(--pine-soft);color:var(--pine)}
.stage--now strong{color:var(--pine)}
.split{display:grid;grid-template-columns:minmax(0,1fr) 22rem;gap:1.5rem;align-items:start}
.list,.panel{border:1px solid var(--line);border-radius:.5rem;background:var(--sheet)}
.list__bar{display:flex;align-items:center;justify-content:space-between;padding:.875rem 1.25rem}
.list__bar h2{font-size:1rem;font-weight:600}
.chips{display:flex;gap:.375rem}
.chip{padding:.1875rem .75rem;border:1px solid var(--line);border-radius:99px;font-size:.8125rem;color:var(--ink-2)}
.chip--on{border-color:var(--ink);background:var(--ink);color:#fff}
.people{width:100%;border-collapse:collapse;text-align:left}
.people th{padding:.5rem 1.25rem;border-block:1px solid var(--line);background:#fafbfa;font-size:.75rem;font-weight:600;color:var(--ink-2)}
.people td{padding:.75rem 1.25rem;border-bottom:1px solid #e9edeb;vertical-align:middle}
.people tr:last-child td{border-bottom:0}
.people .num{text-align:right;font-variant-numeric:tabular-nums}
.people .is-open td{background:#f2f8f5}
.who b{display:block;font-weight:600}
.who small{font-size:.8125rem;color:var(--ink-2)}
.pill{display:inline-block;padding:.125rem .5rem;border-radius:.25rem;font-size:.75rem;font-weight:600;background:var(--pine-soft);color:var(--pine)}
.pill--wait{background:var(--amber-soft);color:var(--amber)}
.pill--offer{background:var(--plum-soft);color:var(--plum)}
.panel{padding:1.25rem}
.panel__top{display:flex;align-items:center;gap:.875rem}
.avatar{flex:none;display:grid;place-items:center;width:3rem;height:3rem;border-radius:50%;background:var(--plum);color:#fff;font-weight:600}
.panel h2{font-size:1.125rem;line-height:1.3;font-weight:600}
.panel__role{color:var(--ink-2)}
.facts{display:grid;grid-template-columns:auto 1fr;gap:.375rem 1.25rem;margin-top:1rem;padding-block:1rem;border-block:1px solid var(--line)}
.facts dt{color:var(--ink-2)}
.panel h3{margin-top:1rem;font-size:.875rem;font-weight:600}
.scores{display:flex;flex-direction:column;gap:.625rem;margin-top:.625rem}
.scores li{display:grid;grid-template-columns:8rem 1fr;align-items:center}
.bar{height:.375rem;border-radius:99px;background:linear-gradient(90deg,var(--pine) var(--v),#e3e8e6 0)}
.quote{margin-top:1.125rem;padding:.75rem .875rem;border-left:3px solid var(--plum);background:#faf5f8;line-height:1.5}
.panel__foot{display:grid;grid-template-columns:1fr 1fr;gap:.625rem;margin-top:1.125rem}
`;

const row = (name: string, from: string, step: string, pill: string, kind: string, days: string, score: string, open = "") =>
  `<tr${open}><td class="who"><b>${name}</b><small>${from}</small></td><td>${step}</td><td><span class="pill${kind}">${pill}</span></td><td class="num">${days}</td><td class="num">${score}</td></tr>`;

const pipelineBody = `
<header class="topbar">
  <a class="topbar__home" href="#"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 4h14M5 10h10M8 16h4"/></svg>Talent desk</a>
  <nav class="topbar__nav"><a href="#" aria-current="page">Jobs</a><a href="#">Candidates</a><a href="#">Interviews</a></nav>
  <div class="search"><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M10 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM9 9l4 4"/></svg>Search people or roles</div>
</header>
<main class="wrap">
  <div class="job">
    <div>
      <p class="job__crumb">Jobs / Engineering</p>
      <h1>Senior Backend Engineer</h1>
      <p class="job__meta">Lisbon or remote, opened 4 November, hiring manager Odile Brandt</p>
    </div>
    <div class="job__actions"><button class="btn" type="button">Share</button><button class="btn btn--solid" type="button">Add candidate</button></div>
  </div>
  <ol class="stages">
    <li class="stage">Applied<strong>48</strong></li>
    <li class="stage">Screen<strong>21</strong></li>
    <li class="stage stage--now">Interview<strong>5</strong></li>
    <li class="stage">Reference check<strong>3</strong></li>
    <li class="stage">Offer<strong>1</strong></li>
  </ol>
  <div class="split">
    <section class="list">
      <div class="list__bar"><h2>In interview</h2><div class="chips"><span class="chip chip--on">Everyone</span><span class="chip">Needs feedback</span><span class="chip">Mine</span></div></div>
      <table class="people">
        <thead><tr><th>Candidate</th><th>Next step</th><th>Status</th><th class="num">Days</th><th class="num">Score</th></tr></thead>
        <tbody>
          ${row("Ines Kovac", "Referred by Tomas", "System design, Tue 10:30", "Booked", "", "4", "4.6", ' class="is-open"')}
          ${row("Bayo Adeyemi", "Careers page", "Pairing session, Wed 14:00", "Booked", "", "6", "4.2")}
          ${row("Mirela Stan", "Sourced", "Waiting on two scorecards", "Feedback due", " pill--wait", "9", "3.9")}
          ${row("Joon-ho Baek", "Careers page", "Team lunch, Thu 12:15", "Booked", "", "11", "4.4")}
          ${row("Samir Haddad", "Referred by Lucie", "Compensation call, Fri 09:00", "Offer draft", " pill--offer", "18", "4.8")}
        </tbody>
      </table>
    </section>
    <aside class="panel">
      <div class="panel__top"><span class="avatar">IK</span><div><h2>Ines Kovac</h2><p class="panel__role">Staff engineer in freight logistics</p></div></div>
      <dl class="facts"><dt>Location</dt><dd>Zagreb, open to move</dd><dt>Notice</dt><dd>Six weeks</dd><dt>Expects</dt><dd>74k to 80k</dd></dl>
      <h3>Scorecard</h3>
      <ul class="scores">
        <li>Coding<span class="bar" style="--v:92%"></span></li>
        <li>System design<span class="bar" style="--v:78%"></span></li>
        <li>Communication<span class="bar" style="--v:88%"></span></li>
        <li>Ownership<span class="bar" style="--v:70%"></span></li>
      </ul>
      <blockquote class="quote">Walked us through a queue outage calmly and named her own mistake first.</blockquote>
      <div class="panel__foot"><button class="btn" type="button">Decline</button><button class="btn btn--solid" type="button">Move forward</button></div>
    </aside>
  </div>
</main>`;

const pipeline: BenchPage = { id: "s-pipeline", base: pipelineBase, css: pipelineCss, body: pipelineBody, width: 1440, height: 900 };

/* ------------------------------------------------------------------ museum home page */

const museumBase = `
* { box-sizing: border-box; margin: 0; padding: 0; }
body { background: #ffffff; color: #1d1a2b; font-family: Candara, "Gill Sans", "Trebuchet MS", sans-serif; font-size: 16px; line-height: 1.4; }
a { color: inherit; }
svg { display: block; }
`;

const museumCss = `
.wrap { width: 100%; max-width: 46rem; margin: 0 auto; }
.u-serif { font-family: "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif; font-weight: 400; }
.u-caps { font-size: 0.75rem; letter-spacing: 0.08em; text-transform: uppercase; }

#masthead { border-bottom: 2px solid #1d1a2b; }
#masthead .wrap { display: flex; align-items: center; height: 60px; }
#masthead .name { font-size: 1.375rem; margin-right: auto; }
#masthead nav a { margin-left: 22px; text-decoration: none; }
#masthead .tickets { margin-left: 26px; padding: 8px 16px; background: #1d1a2b; color: #fff; text-decoration: none; }

.hero { background: #2b2350; color: #f4f1ff; padding: 32px 0 76px; }
.hero .wrap { display: grid; grid-template-columns: 1.35fr 1fr; column-gap: 40px; align-items: center; }
.hero .u-caps { color: #ffc94d; }
.hero h1 { margin: 10px 0 14px; font-size: 2.75rem; line-height: 1.08; }
.hero .lead { max-width: 25em; font-size: 1.0625rem; color: #cfc8ec; }
.hero .cta { display: inline-block; margin-top: 20px; padding: 10px 20px; background: #ffc94d; color: #1d1a2b; text-decoration: none; }
.hero svg { width: 100%; height: auto; }

.today { margin-top: -44px; }
.today ul { display: flex; list-style: none; background: #fff; border: 2px solid #1d1a2b; }
.today li { flex: 1; padding: 14px 20px; }
.today li + li { border-left: 1px solid #c9c5d6; }
.today li strong { display: block; font-size: 1.125rem; font-weight: 700; }
.today .u-caps { color: #6a6480; }

.shows { padding: 30px 0 34px; }
.shows header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 18px; }
.shows h2, .hours h2 { font-size: 1.75rem; line-height: 1.2; }
.shows .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 24px; }
.show .art { aspect-ratio: 3 / 2; overflow: hidden; }
.show .art svg { width: 100%; height: 100%; }
.show h3 { margin-top: 12px; font-size: 1.25rem; line-height: 1.25; }
.show p { margin-top: 6px; line-height: 1.4; color: #4a455d; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.show time { display: block; margin-top: 10px; font-size: 0.875rem; font-weight: 700; color: #a3264f; }

.hours { background: #eceaf4; padding: 26px 0; }
.hours .wrap { display: grid; grid-template-columns: 1fr 1.4fr; column-gap: 48px; }
.hours .note { margin-top: 10px; color: #4a455d; }
.hours table { width: 100%; border-collapse: collapse; }
.hours th, .hours td { padding: 5px 0; border-bottom: 1px solid #c9c5d6; font-weight: 400; text-align: left; }
.hours td { text-align: right; font-weight: 700; }

.foot { background: #1d1a2b; color: #cfc8ec; padding: 23px 0; }
.foot ul { display: flex; flex-wrap: wrap; gap: 8px 24px; list-style: none; }
.foot .legal { margin-top: 10px; font-size: 0.875rem; color: #9992b3; }
`;

const museumBody = `
<header id="masthead"><div class="wrap">
  <span class="name u-serif">Museum of Light</span>
  <nav><a href="#">Visit</a><a href="#">Exhibitions</a><a href="#">Learn</a><a href="#">Shop</a></nav>
  <a class="tickets" href="#">Book a visit</a>
</div></header>
<section class="hero"><div class="wrap">
  <div class="copy">
    <p class="u-caps">New this winter</p>
    <h1 class="u-serif">How a lamp crossed the sea</h1>
    <p class="lead">Two centuries of lighthouse lenses, taken apart and lit again in the old turbine hall.</p>
    <a class="cta" href="#">See the exhibition</a>
  </div>
  <svg viewBox="0 0 280 280" fill="none" stroke="#ffc94d" stroke-width="5"><circle cx="140" cy="140" r="130" fill="#3a3069" stroke="none"/><path d="M140 34c58 0 92 48 92 106s-34 106-92 106-92-48-92-106S82 34 140 34ZM140 66c34 0 56 34 56 74s-22 74-56 74-56-34-56-74 22-74 56-74Z"/><circle cx="140" cy="140" r="24" fill="#ffc94d"/></svg>
</div></section>
<div class="today"><div class="wrap"><ul>
  <li><span class="u-caps">Today</span><strong>10:00 to 18:00</strong></li>
  <li><span class="u-caps">Admission</span><strong>12, under 18 free</strong></li>
  <li><span class="u-caps">Next tour</span><strong>11:30, main hall</strong></li>
</ul></div></div>
<section class="shows"><div class="wrap">
  <header><h2 class="u-serif">On show now</h2><a href="#">All exhibitions</a></header>
  <div class="grid">
    <article class="show"><div class="art"><svg viewBox="0 0 240 160" preserveAspectRatio="xMidYMid slice"><path fill="#f3b8a0" d="M0 0h240v160H0z"/><circle cx="120" cy="92" r="46" fill="#a3264f"/><path fill="#5c1a3a" d="M0 112h240v48H0z"/></svg></div><h3 class="u-serif">Neon after midnight</h3><p>Shop signs rescued from the harbour district, wired up and humming.</p><time>Until 2 March</time></article>
    <article class="show"><div class="art"><svg viewBox="0 0 240 160" preserveAspectRatio="xMidYMid slice"><path fill="#bcdcd8" d="M0 0h240v160H0z"/><path fill="#1f6f78" d="M40 160 120 30l80 130z"/><path fill="#ffc94d" d="M120 30 240 0v70z"/></svg></div><h3 class="u-serif">Prisms and proofs</h3><p>Notebooks and glass from the people who split daylight in a dark room.</p><time>Until 19 April</time></article>
    <article class="show"><div class="art"><svg viewBox="0 0 240 160" preserveAspectRatio="xMidYMid slice"><path fill="#2b2350" d="M0 0h240v160H0z"/><path stroke="#ffc94d" stroke-width="10" d="M30 130V60M75 130V30M120 130V75M165 130V45M210 130V85"/></svg></div><h3 class="u-serif">A street of candles</h3><p>One winter evening in 1810, rebuilt house by house at full size.</p><time>Opens 8 January</time></article>
  </div>
</div></section>
<section class="hours"><div class="wrap">
  <div><h2 class="u-serif">Opening hours</h2><p class="note">Last entry is 45 minutes before closing. The cafe opens half an hour earlier.</p></div>
  <table><tbody>
    <tr><th>Monday</th><td>Closed</td></tr>
    <tr><th>Tuesday to Thursday</th><td>10:00 to 18:00</td></tr>
    <tr><th>Friday</th><td>10:00 to 21:00</td></tr>
    <tr><th>Weekend</th><td>09:30 to 18:00</td></tr>
  </tbody></table>
</div></section>
<footer class="foot"><div class="wrap">
  <ul><li>Getting here</li><li>Accessibility</li><li>School groups</li><li>Venue hire</li><li>Become a member</li><li>Press and media</li></ul>
  <p class="legal">3 Turbine Yard, open since 1974. Registered charity.</p>
</div></footer>`;

const museum: BenchPage = { id: "s-museum", base: museumBase, css: museumCss, body: museumBody, width: 834, height: 1194 };

export const PAGES: Record<string, BenchPage> = { [pipeline.id]: pipeline, [museum.id]: museum };

/* ------------------------------------------------------------------ mistakes */

const P = pipeline.id;
const M = museum.id;

export const SCENARIOS = [
  mk("track", P, "side panel column 22rem->24rem", [
    A(on("div.split"), ["size", "position"], /grid|column|track|template/),
    A(on("aside.panel"), "size", /width|size|column/),
  ], { css: ".split{grid-template-columns:minmax(0,1fr) 24rem}" }),
  mk("padding", P, "table cell padding-block .75rem->1rem", [
    A(/(^|[ >])td(\.[\w-]+)*(:nth-of-type\(\d+\))?$/, "spacing", /^(?!.*(left|right|inline)).*(padding|spacing)/),
    A(/(^|tbody > )tr(\.is-open)?:nth-of-type\(\d+\)$/, "spacing", /^(?!.*(left|right|inline)).*(padding|spacing)/),
    A(/(^|[ >])(td(\.[\w-]+)*|tr(\.is-open)?:nth-of-type\(\d+\))(:nth-of-type\(\d+\))?$/, "size", /height/),
  ], { css: ".people td{padding-block:1rem}" }),
  mk("margin", P, "stage strip margin-bottom 1.5rem->2.25rem", [
    A(on("ol.stages"), "spacing", /^(?!.*(top|left|right|inline)).*(margin|gap|padding|spacing)/),
    A(on("div.split"), "spacing", /^(?!.*(bottom|left|right|inline|column)).*(margin|gap|padding|spacing)/),
  ], { css: ".stages{margin-bottom:2.25rem}" }),
  mk("type", P, "job title font-size 1.75rem->2.125rem", [
    A(on("h1"), "typography", /size|^font$/),
  ], { css: ".job h1{font-size:2.125rem}" }),
  mk("gap", P, "scorecard list gap .625rem->1rem", [
    A(on("ul.scores"), "spacing", /gap|spacing/),
    A(/ul\.scores > li(:nth-of-type\(\d+\))?$/, "spacing", /^(?!.*(left|right|inline|column)).*(gap|margin|padding|spacing)/),
  ], { css: ".scores{gap:1rem}" }),
  mk("radius", P, "stage card radius .375rem->.875rem", [
    A(/(^|[ >])li\.stage(\.stage--now)?(:nth-of-type\(\d+\))?$/, "border-radius"),
  ], { css: ".stages .stage{border-radius:.875rem}" }),
  mk("missing", P, "reference check stage missing", [
    A(on("ol.stages"), "missing-element"),
    A(/(^|[ >])li\.stage(\.stage--now)?(:nth-of-type\(\d+\))?$/, "missing-element"),
  ], { body: (b) => b.replace('<li class="stage">Reference check<strong>3</strong></li>', "") }),
  mk("wording", P, "primary button Add candidate->Add new applicant", [
    A(/div\.job__actions(:nth-of-type\(\d+\))? > button\.btn\.btn--solid(:nth-of-type\(2\))?$/, "content"),
  ], { body: (b) => b.replace("Add candidate", "Add new applicant") }),

  mk("width", M, "page wrapper max-width 46rem->43.5rem", [
    A(on("div.wrap"), "size", /width|size/),
    A(on("div.wrap"), "spacing", /^(?!.*(top|bottom|block)).*(padding|margin)/),
    A(on("#masthead", "section.hero", "div.today", "section.shows", "section.hours", "footer.foot"), "spacing", /padding-(left|right|inline)/),
  ], { css: ".wrap{max-width:43.5rem}" }),
  mk("type", M, "exhibition text line-height 1.4->1.65", [
    A(/article\.show(:nth-of-type\(\d+\))? > p$/, "typography", /line-?height|leading/i),
  ], { css: ".show p{line-height:1.65}" }),
  mk("size", M, "exhibition picture aspect-ratio 3/2->4/3", [
    A(on("div.art"), "size", /height|aspect|size/),
    A(/div\.art > svg$/, "size", /height|aspect|size/),
  ], { css: ".show .art{aspect-ratio:4/3}" }),
  mk("padding", M, "hero padding-bottom 76px->52px", [
    A(on("section.hero"), "spacing", /^(?!.*(top|left|right|inline)).*(padding|spacing)/),
    A(on("section.hero"), "size", /height/),
  ], { css: ".hero{padding-bottom:52px}" }),
  mk("align", M, "hero columns align-items center->start", [
    A(/section\.hero(:nth-of-type\(\d+\))? > div\.wrap$/, "position", /align|place/),
    A(on("div.copy"), "position"),
    A(on("div.copy"), "spacing", /^(?!.*(left|right|inline)).*(margin|padding)/),
  ], { css: ".hero .wrap{align-items:start}" }),
  mk("extra", M, "extra row in the opening hours", [
    A(/tr:nth-of-type\(4\)( > t[hd])?$/, "unexpected-element"),
    A(/(^|[ >])(table|tbody)$/, "unexpected-element"),
  ], { body: (b) => b.replace("<tr><th>Weekend</th>", "<tr><th>Public holidays</th><td>11:00 to 16:00</td></tr>\n    <tr><th>Weekend</th>") }),
  mk("gap", M, "footer links gap 24px->40px, last link wraps", [
    A(/footer\.foot .*ul$/, "spacing", /^(?!row).*(gap|spacing)/),
    A(/(footer\.foot .*ul > li(:nth-of-type\(\d+\))?|^li:nth-of-type\([456]\))$/, "spacing", /^(?!.*(top|bottom|block|row)).*(gap|margin|padding|spacing)/),
  ], { css: ".foot ul{column-gap:40px}" }),
  mk("colour", M, "opening hours background uses the sand tint", [
    A(on("section.hours"), "color", /background/),
  ], { css: ".hours{background:#f6ecd6}" }),
];
