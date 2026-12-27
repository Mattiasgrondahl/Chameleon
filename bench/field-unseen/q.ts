import { A, mk, on } from "../setkit.js";
import type { BenchPage } from "../pages.js";

/* ------------------------------------------------------------------ */
/* Page 1: hospital appointment portal. BEM, custom properties, rem.  */
/* ------------------------------------------------------------------ */

const portalCss = `
:root{--ink:#17263c;--muted:#5b6b82;--line:#dbe3ee;--surface:#fff;--brand:#2446b8;--brand-soft:#e6ecfd;--ok:#11694a;--ok-soft:#dcf3e8;--wait:#8a4b08;--wait-soft:#fdeed6;--r-lg:.875rem;--r-sm:.5rem;--shadow:0 1px 2px rgb(23 38 60/.06),0 6px 18px rgb(23 38 60/.05)}
.topbar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:2rem;height:3.75rem;padding:0 2rem;background:var(--surface);border-bottom:1px solid var(--line)}
.topbar__logo{display:flex;align-items:center;gap:.625rem;font-weight:700;font-size:1.0625rem;color:var(--brand)}
.topbar__nav{display:flex;gap:1.5rem;font-size:.9375rem}
.topbar__nav a{color:var(--muted);text-decoration:none;line-height:3.75rem}
.topbar__nav a[aria-current]{color:var(--ink);font-weight:600;box-shadow:inset 0 -3px var(--brand)}
.topbar__user{margin-left:auto;font-size:.875rem;color:var(--muted)}
.portal{max-width:70rem;margin:0 auto;padding:1.75rem 1.5rem}
.welcome{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:1.25rem}
.welcome__title{margin:0;font-size:1.75rem;line-height:1.25;font-weight:700;letter-spacing:-.01em}
.welcome__text{margin:.25rem 0 0;color:var(--muted)}
.btn{display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface);color:var(--ink);font-family:inherit;font-size:.875rem;font-weight:600;line-height:1.25;padding:.5rem .875rem}
.btn--primary{background:var(--brand);border-color:var(--brand);color:#fff;padding:.6875rem 1.25rem}
.strip{background:var(--surface);border-radius:var(--r-lg);box-shadow:var(--shadow);padding:1rem 1.25rem 1.25rem;margin-bottom:1.5rem}
.strip__head{display:flex;justify-content:space-between;align-items:center;margin-bottom:.75rem}
.strip__month{margin:0;font-size:1rem;font-weight:600}
.strip__legend{font-size:.8125rem;color:var(--muted)}
.strip__days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:.625rem;list-style:none;margin:0;padding:0}
.day{display:grid;justify-items:center;padding:.5rem 0 .625rem;border:1px solid var(--line);border-radius:.625rem;font-size:.8125rem;color:var(--muted)}
.day__num{font-size:1.25rem;line-height:1.4;font-weight:600;color:var(--ink)}
.day--off{background:#f3f6fa}
.day--on{background:var(--brand);border-color:var(--brand);color:#d5dffc}
.day--on .day__num{color:#fff}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 20rem;gap:1.5rem;align-items:start}
.section-title{margin:0 0 .75rem;font-size:1.125rem;line-height:1.5rem;font-weight:600}
.visits{display:grid;gap:.875rem}
.visit{display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:1rem;align-items:center;background:var(--surface);border-radius:var(--r-lg);box-shadow:var(--shadow);padding:1.125rem 1.25rem}
.visit__icon{display:grid;place-items:center;width:3rem;height:3rem;border-radius:50%;background:var(--brand-soft);color:var(--brand)}
.visit__name{margin:0;font-size:1.0625rem;line-height:1.5rem;font-weight:600}
.visit__who{margin:0;font-size:.875rem;color:var(--muted)}
.visit__when{margin:.375rem 0 0;font-size:.875rem;font-weight:600}
.visit__side{display:flex;flex-direction:column;align-items:flex-end;gap:.75rem}
.status{padding:.1875rem .625rem;border-radius:99px;font-size:.75rem;font-weight:600;line-height:1rem}
.status--ok{background:var(--ok-soft);color:var(--ok)}
.status--wait{background:var(--wait-soft);color:var(--wait)}
.panel{background:var(--surface);border-radius:var(--r-lg);box-shadow:var(--shadow);padding:1.125rem 1.25rem}
.panel + .panel{margin-top:1rem}
.panel__title{margin:0 0 .75rem;font-size:1rem;line-height:1.5rem;font-weight:600}
.team{list-style:none;margin:0;padding:0}
.team__member{display:flex;align-items:center;gap:.75rem;padding:.5rem 0;font-size:.875rem;line-height:1.25rem}
.team__member + .team__member{border-top:1px solid var(--line)}
.team__initials{flex:none;display:grid;place-items:center;width:2.25rem;height:2.25rem;border-radius:var(--r-sm);background:#eef2f7;font-size:.75rem;font-weight:700;color:var(--muted)}
.team__role{display:block;color:var(--muted);font-size:.8125rem}
.panel--prep{background:#17263c;color:#e4eaf4}
.prep{margin:0;padding-left:1.125rem;font-size:.875rem;line-height:1.375rem}
.prep li + li{margin-top:.375rem}
`;

const visit = (icon: string, name: string, who: string, when: string, tone: string, status: string, action: string) =>
  `<article class="visit"><div class="visit__icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon}</svg></div><div class="visit__body"><h3 class="visit__name">${name}</h3><p class="visit__who">${who}</p><p class="visit__when">${when}</p></div><div class="visit__side"><span class="status status--${tone}">${status}</span><button class="btn" type="button">${action}</button></div></article>`;

const member = (initials: string, name: string, role: string) =>
  `<li class="team__member"><span class="team__initials">${initials}</span><div>${name}<span class="team__role">${role}</span></div></li>`;

const day = (name: string, num: number, note: string, mod = "") =>
  `<li class="day${mod}"><span>${name}</span><span class="day__num">${num}</span><span>${note}</span></li>`;

const portalBody = `
<header class="topbar">
  <div class="topbar__logo"><svg width="26" height="26" viewBox="0 0 26 26"><rect width="26" height="26" rx="7" fill="#2446b8"/><path d="M13 6v14M6 13h14" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/></svg>Harrowmere Hospital</div>
  <nav class="topbar__nav"><a href="#" aria-current="page">Appointments</a><a href="#">Test results</a><a href="#">Prescriptions</a><a href="#">Messages</a></nav>
  <div class="topbar__user">Ines Okafor</div>
</header>
<main class="portal">
  <div class="welcome">
    <div><h1 class="welcome__title">Good morning, Ines</h1><p class="welcome__text">You have three appointments in the next two weeks.</p></div>
    <button class="btn btn--primary" type="button">Book an appointment</button>
  </div>
  <section class="strip">
    <div class="strip__head"><h2 class="strip__month">9 to 15 March 2026</h2><span class="strip__legend">Times shown are free slots at Main Building</span></div>
    <ol class="strip__days">${day("Mon", 9, "4 free")}${day("Tue", 10, "Your visit", " day--on")}${day("Wed", 11, "2 free")}${day("Thu", 12, "7 free")}${day("Fri", 13, "1 free")}${day("Sat", 14, "Closed", " day--off")}${day("Sun", 15, "Closed", " day--off")}</ol>
  </section>
  <div class="layout">
    <section>
      <h2 class="section-title">Coming up</h2>
      <div class="visits">
        ${visit('<path d="M3 12h4l3-8 4 16 3-8h4"/>', "Cardiology follow-up", "Dr Samir Haddad, Level 3, Room 14", "Tue 10 March, 09:40", "ok", "Confirmed", "Reschedule")}
        ${visit('<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>', "Fasting blood test", "Phlebotomy, Ground floor, Desk B", "Mon 16 March, 08:15", "wait", "Awaiting referral", "View details")}
        ${visit('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', "Physiotherapy, session 4", "Lena Brandt, Annex, Studio 2", "Fri 20 March, 14:00", "ok", "Confirmed", "Reschedule")}
      </div>
    </section>
    <aside>
      <section class="panel"><h2 class="panel__title">Your care team</h2><ul class="team">${member("SH", "Dr Samir Haddad", "Consultant cardiologist")}${member("LB", "Lena Brandt", "Physiotherapist")}${member("MO", "Maeve Olin", "Specialist nurse")}</ul></section>
      <section class="panel panel--prep"><h2 class="panel__title">Before Tuesday</h2><ul class="prep"><li>Bring your current medication list</li><li>Arrive 15 minutes early for an ECG</li><li>Avoid caffeine from midnight</li></ul></section>
    </aside>
  </div>
</main>`;

const portal: BenchPage = {
  id: "q-portal",
  base: '*{box-sizing:border-box}body{margin:0;background:#f0f4f9;font:400 1rem/1.5 "Segoe UI",system-ui,-apple-system,sans-serif;color:#17263c}',
  css: portalCss,
  body: portalBody,
  width: 1280,
  height: 860,
};

/* ------------------------------------------------------------------ */
/* Page 2: recipe on a tablet. Serif headings, hairlines, utilities.  */
/* ------------------------------------------------------------------ */

const recipeCss = `
h1,h2{font-family:"Iowan Old Style","Palatino Linotype",Palatino,serif;font-weight:700;margin:0}
.bar{position:sticky;top:0;background:#1f3a2d;color:#f2f5ec}
.bar .wrap{display:flex;align-items:center;height:48px}
.bar a{color:inherit;text-decoration:none;font-size:13px;margin-left:22px}
.bar strong{font:700 19px "Palatino Linotype",Palatino,serif;margin-right:auto}
.wrap{width:92%;max-width:720px;margin-left:auto;margin-right:auto}
.kicker{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#a63d1e;margin:24px 0 4px}
h1{font-size:38px;line-height:1.15}
.lede{margin:8px 0 14px;font-size:16px;line-height:1.5;color:#4b564e;max-width:60ch;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.tags{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px;padding:0;list-style:none}
.tag{padding:3px 12px;border:1px solid #b9c6b4;border-radius:3px;font-size:13px;line-height:20px;color:#2f5140}
.photo{aspect-ratio:10/3;background:#e9c46a;overflow:hidden}
.photo svg{display:block;width:100%;height:100%}
.facts{position:relative;display:flex;width:86%;margin:-30px auto 0;background:#fff;border:1px solid #cfd8ca}
.facts div{flex:1;padding:10px 0;text-align:center;font-size:12px;color:#667067}
.facts div + div{border-left:1px solid #cfd8ca}
.facts b{display:block;font-size:17px;line-height:22px;color:#1d2a22}
.cols{display:grid;grid-template-columns:15em 1fr;gap:32px;align-items:start}
.mt-28{margin-top:28px}
.pantry{background:#eaf0e4;padding:16px 18px 18px}
h2{font-size:21px;line-height:28px}
.items{list-style:none;margin:8px 0 14px;padding:0;font-size:14px}
.items li{display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px dotted #9fb097;line-height:20px}
.items span{color:#667067}
.shop{display:block;width:100%;border:0;border-radius:3px;background:#a63d1e;color:#fff;font-family:inherit;font-size:14px;font-weight:700;line-height:20px;padding:9px}
.steps{list-style:none;margin:10px 0 0;padding:0}
.step{position:relative;padding-left:44px;margin-bottom:14px;font-size:15px;line-height:22px}
.step svg{position:absolute;left:0;top:1px}
.step b{display:block}
.facts-table{width:100%;margin-top:8px;border-collapse:collapse;font-size:13px}
.facts-table th,.facts-table td{padding:7px 10px;text-align:right;border-bottom:1px solid #cfd8ca;line-height:18px}
.facts-table th:first-child{text-align:left;padding-left:0}
.facts-table thead th{border-bottom:2px solid #1f3a2d;color:#4b564e;font-weight:400}
`;

const step = (n: number, title: string, text: string) =>
  `<li class="step"><svg width="28" height="28" viewBox="0 0 28 28"><circle cx="14" cy="14" r="13" fill="none" stroke="#a63d1e" stroke-width="1.5"/><text x="14" y="19" text-anchor="middle" font-size="14" font-weight="700" fill="#a63d1e">${n}</text></svg><b>${title}</b>${text}</li>`;

const recipeBody = `
<header class="bar"><div class="wrap"><strong>Spoon &amp; Sill</strong><a href="#">Weeknight</a><a href="#">Baking</a><a href="#">Preserves</a><a href="#">Saved</a></div></header>
<main class="wrap">
  <p class="kicker">One pan suppers</p>
  <h1>Roast squash and butter bean stew</h1>
  <p class="lede">Sweet squash, soft beans and a sharp spoonful of green sauce. It tastes better the next day, so make the full pot and keep half.</p>
  <ul class="tags"><li class="tag">Vegan</li><li class="tag">Gluten free</li><li class="tag">Freezes well</li><li class="tag">High in fibre</li><li class="tag">Under one hour</li><li class="tag">Autumn</li><li class="tag">Batch cooking</li></ul>
  <figure class="photo" style="margin:0"><svg viewBox="0 0 720 216" preserveAspectRatio="xMidYMid slice"><rect y="150" width="720" height="66" fill="#d9a441"/><ellipse cx="360" cy="176" rx="190" ry="16" fill="#b98528"/><path d="M190 84h340c0 62-66 96-170 96S190 146 190 84z" fill="#1f3a2d"/><ellipse cx="360" cy="84" rx="170" ry="30" fill="#f2f5ec"/><ellipse cx="360" cy="86" rx="150" ry="23" fill="#c8551f"/><circle cx="310" cy="84" r="11" fill="#f0a43a"/><circle cx="372" cy="92" r="12" fill="#f0a43a"/><circle cx="424" cy="82" r="10" fill="#f6ead0"/><path d="M336 78q16-14 34 0q-18 10-34 0z" fill="#5d8a4a"/></svg></figure>
  <div class="facts"><div><b>15 min</b>Prep</div><div><b>40 min</b>Cook</div><div><b>4</b>Servings</div><div><b>Easy</b>Skill</div></div>
  <div class="cols mt-28">
    <section class="pantry"><h2>Ingredients</h2><ul class="items"><li>Squash <span>900 g</span></li><li>Butter beans <span>2 tins</span></li><li>Red onions <span>2</span></li><li>Vegetable stock <span>600 ml</span></li><li>Smoked paprika <span>2 tsp</span></li><li>Parsley <span>1 bunch</span></li><li>Lemon <span>1</span></li></ul><button class="shop" type="button">Add to shopping list</button></section>
    <section><h2>Method</h2><ol class="steps">${step(1, "Roast the squash", "Cut into wedges, oil well and roast at 210 C for 25 minutes until the edges catch.")}${step(2, "Soften the onions", "Cook slowly with the paprika and a pinch of salt for ten minutes. Do not let them brown.")}${step(3, "Simmer together", "Add beans, stock and squash. Bubble gently for 15 minutes, then crush a few beans.")}${step(4, "Finish with green sauce", "Blend parsley, lemon and oil. Spoon over each bowl just before serving.")}</ol></section>
  </div>
  <section class="nutrition mt-28"><h2>Nutrition</h2>
    <table class="facts-table"><thead><tr><th>Amount</th><th>Energy</th><th>Fat</th><th>Carbs</th><th>Fibre</th><th>Protein</th><th>Salt</th></tr></thead><tbody><tr><th>Per serving</th><td>386 kcal</td><td>11 g</td><td>52 g</td><td>14 g</td><td>13 g</td><td>1.1 g</td></tr><tr><th>Daily intake</th><td>19%</td><td>16%</td><td>20%</td><td>47%</td><td>26%</td><td>18%</td></tr></tbody></table>
  </section>
</main>`;

const recipe: BenchPage = {
  id: "q-recipe",
  base: '*{box-sizing:border-box}body{margin:0;background:#fbfcf8;font:16px/1.5 "Trebuchet MS","Gill Sans",Verdana,sans-serif;color:#1d2a22}',
  css: recipeCss,
  body: recipeBody,
  width: 834,
  height: 1112,
};

export const PAGES = { [portal.id]: portal, [recipe.id]: recipe };

export const SCENARIOS = [
  // Portal
  mk("track", portal.id, "aside column 20rem->17.5rem", [
    A(on("div.layout"), ["size", "spacing"], /grid-template|^grid$|columns?$|track/),
    A(on("aside"), "size", /width|column/),
  ], { css: ".layout{grid-template-columns:minmax(0,1fr) 17.5rem}" }),
  mk("gap", portal.id, "visit list gap 14->22", [
    A(on("div.visits"), "spacing", /gap|spacing|margin/),
    A(on("article.visit"), "spacing", /gap|margin|spacing/),
  ], { css: ".visits{gap:1.375rem}" }),
  mk("padding", portal.id, "calendar strip padding all sides 16/20->28", [
    A(on("section.strip"), "spacing", /padding|spacing/),
  ], { css: ".strip{padding:1.75rem}" }),
  mk("type", portal.id, "greeting font size 28->36", [
    A(on("h1.welcome__title"), "typography", /font-?size|^font$|^size$/i),
  ], { css: ".welcome__title{font-size:2.25rem}" }),
  mk("missing", portal.id, "second care team member missing", [
    A(on("ul.team"), "missing-element"),
    A(on("li.team__member"), "missing-element"),
    A(on("section.panel"), "missing-element"),
  ], { body: (b) => b.replace(member("LB", "Lena Brandt", "Physiotherapist"), "") }),
  mk("colour", portal.id, "selected day background wrong blue", [
    A(on("li.day.day--on"), "color", /background/),
  ], { css: ".day--on{background:#3f7fd6}" }),
  mk("size", portal.id, "visit icon circle 48->64", [
    A(on("div.visit__icon"), "size", /width|height|size/),
  ], { css: ".visit__icon{width:4rem;height:4rem}" }),
  mk("align", portal.id, "visit side column aligned left", [
    A(on("div.visit__side"), ["position", "spacing", "visual-difference"], /align|justify|^position$|^left$|^x$/),
    A(/div\.visit__side(:nth-of-type\(\d+\))? > (span\.status|button\.btn)[^ >]*$/, "position"),
    A(/div\.visit__side(:nth-of-type\(\d+\))? > (span\.status|button\.btn)[^ >]*$/, "spacing", /align|margin|left|right/),
  ], { css: ".visit__side{align-items:flex-start}" }),

  // Recipe
  mk("width", recipe.id, "wrapper max-width 720->672", [
    A(on("main.wrap", "div.wrap"), "size", /width/),
    A(on("main.wrap", "div.wrap"), "spacing", /padding(?!-(top|bottom|block))/),
  ], { css: ".wrap{max-width:672px}" }),
  mk("margin", recipe.id, "facts bar pulled up 30->10", [
    A(on("div.facts"), ["spacing", "position"], /margin|gap|spacing|position|^top$|^y$/),
    A(on("figure.photo"), "spacing", /margin(?!-(top|left|right))|gap|spacing/),
  ], { css: ".facts{margin-top:-10px}" }),
  mk("extra", recipe.id, "extra ingredient row", [
    A(on("ul.items"), "unexpected-element"),
    A(/ul\.items(:nth-of-type\(\d+\))? > li:nth-of-type\(5\)$/, "unexpected-element"),
    A(on("section.pantry"), "unexpected-element"),
  ], { body: (b) => b.replace("<li>Smoked paprika", "<li>Garlic cloves <span>4</span></li><li>Smoked paprika") }),
  mk("wording", recipe.id, "shopping button wording", [
    A(on("button.shop"), "content"),
  ], { body: (b) => b.replace("Add to shopping list", "Add to basket") }),
  mk("type", recipe.id, "step line height 22->26", [
    A(on("li.step", "ol.steps"), "typography", /line-?height/i),
    A(/li\.step(:nth-of-type\(\d+\))? > b$/, "typography", /line-?height/i),
  ], { css: ".step{line-height:26px}" }),
  mk("padding", recipe.id, "tag side padding 12->18, row wraps", [
    A(on("li.tag"), "spacing", /padding(?!-(top|bottom|block))|spacing/),
  ], { css: ".tag{padding:3px 18px}" }),
  mk("size", recipe.id, "photo ratio 10/3 -> 10/3.6", [
    A(on("figure.photo"), "size", /height|ratio|size/),
    A(/figure\.photo > svg$/, "size", /height|ratio|size/),
  ], { css: ".photo{aspect-ratio:10/3.6}" }),
  mk("radius", recipe.id, "tags fully rounded", [
    A(on("li.tag"), "border-radius"),
  ], { css: ".tag{border-radius:14px}" }),
];
