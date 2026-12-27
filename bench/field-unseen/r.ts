// Two blind test pages: a phone banking home screen and a tablet event programme.
import { A, mk, on } from "../setkit.js";
import type { BenchPage } from "../pages.js";

/* ------------------------------------------------------------------ */
/* 1. Phone banking home: BEM names, rem tokens, soft tinted surfaces  */
/* ------------------------------------------------------------------ */

const bankBase = `
*,*::before,*::after{box-sizing:border-box}
:root{--ink:#1d1430;--muted:#6f6783;--paper:#f3f1f8;--surface:#fff;--plum:#4b2a8c;--plum-soft:#e6def6;--mint:#12805c;--line:#ebe7f3;--r-lg:1.25rem;--r-md:.875rem}
body{margin:0;background:var(--paper);color:var(--ink);font:400 .9375rem/1.4 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
h1,h2,p,ul{margin:0;padding:0}
ul{list-style:none}
a{color:inherit;text-decoration:none}
button{font:inherit;color:inherit;border:0;background:none;padding:0}
svg{display:block;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}`;

const bankCss = `
.screen{width:100%;height:844px;overflow:hidden;position:relative;padding:.875rem 1.25rem 0}
.topbar{display:flex;align-items:center;gap:.75rem;margin-bottom:1.125rem}
.topbar__avatar{width:2.5rem;height:2.5rem;border-radius:50%;background:#f4b79a;color:#5b2411;display:grid;place-items:center;font-weight:600;font-size:.875rem}
.topbar__hello{flex:1;font-size:.8125rem;color:var(--muted);line-height:1.3}
.topbar__hello strong{display:block;color:var(--ink);font-size:1rem;font-weight:600}
.topbar__btn{width:2.5rem;height:2.5rem;border-radius:50%;background:var(--surface);display:grid;place-items:center}
.balance{margin-bottom:1.125rem}
.balance__label{font-size:.8125rem;color:var(--muted)}
.balance__row{display:flex;align-items:baseline;justify-content:space-between}
.balance__amount{font-size:2.375rem;font-weight:600;line-height:1.2;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.balance__delta{font-size:.8125rem;font-weight:600;color:var(--mint);background:#d9f1e7;border-radius:99px;padding:.1875rem .625rem}
.deck{display:flex;gap:.75rem;margin:0 -1.25rem 1.125rem 0;overflow:hidden}
.bankcard{flex:0 0 15rem;aspect-ratio:1.72;border-radius:var(--r-lg);padding:1rem 1.125rem;color:#fff;background:var(--plum);display:flex;flex-direction:column;justify-content:space-between}
.bankcard--joint{background:#d9573c}
.bankcard__top{display:flex;justify-content:space-between;align-items:center;font-weight:600}
.bankcard__chip{width:1.875rem;height:1.375rem;border-radius:.3125rem;background:#f0d9a2}
.bankcard__sum{font-size:1.25rem;font-weight:600;font-variant-numeric:tabular-nums}
.bankcard__no{font-size:.75rem;opacity:.8;letter-spacing:.08em}
.actions{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.5rem;margin-bottom:1.125rem}
.action{display:flex;flex-direction:column;align-items:center;gap:.375rem;font-size:.75rem;font-weight:500}
.action__icon{width:3rem;height:3rem;border-radius:var(--r-md);background:var(--plum-soft);color:var(--plum);display:grid;place-items:center}
.panel{background:var(--surface);border-radius:var(--r-lg);padding:.875rem 1rem .25rem}
.panel__head{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:.25rem}
.panel__title{font-size:1rem;font-weight:600}
.panel__more{font-size:.8125rem;font-weight:600;color:var(--plum)}
.txn{display:grid;grid-template-columns:2.25rem minmax(0,1fr) auto;column-gap:.75rem;align-items:center;padding:.625rem 0;border-top:1px solid var(--line)}
.txn:first-child{border-top:0}
.txn__icon{width:2.25rem;height:2.25rem;border-radius:.75rem;display:grid;place-items:center;background:var(--tint,#eee);color:var(--tone,#333)}
.txn__name{font-weight:600;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.txn__meta{font-size:.75rem;color:var(--muted);line-height:1.35}
.txn__sum{font-weight:600;font-variant-numeric:tabular-nums}
.txn__sum--in{color:var(--mint)}
.tabbar{position:absolute;inset:auto 0 0;height:4.25rem;background:var(--surface);border-top:1px solid var(--line);display:flex;justify-content:space-around;padding:.625rem .75rem 0}
.tabbar__item{display:flex;flex-direction:column;align-items:center;gap:.125rem;font-size:.6875rem;color:var(--muted);width:4rem}
.tabbar__item--on{color:var(--plum);font-weight:600}`;

const ico = (d: string, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const action = (label: string, d: string) => `<a class="action" href="#"><span class="action__icon">${ico(d, 22)}</span>${label}</a>`;
const txn = (name: string, meta: string, sum: string, tint: string, tone: string, d: string, incoming = false) =>
  `<li class="txn"><span class="txn__icon" style="--tint:${tint};--tone:${tone}">${ico(d, 18)}</span><div class="txn__text"><p class="txn__name">${name}</p><p class="txn__meta">${meta}</p></div><span class="txn__sum${incoming ? " txn__sum--in" : ""}">${sum}</span></li>`;
const tab = (label: string, d: string, active = false) => `<a class="tabbar__item${active ? " tabbar__item--on" : ""}" href="#">${ico(d, 22)}${label}</a>`;

const txnBakery = txn("Pell Street Bakery", "Today, 08:12 · Food", "−£6.40", "#fdeedd", "#a4570f", "M5 11h14l-1.500 8h-11zM8 11a4 4 0 0 1 8 0");
const txnRail = txn("Northline Rail", "Yesterday, 18:47 · Travel", "−£23.80", "#dfeaf9", "#23548f", "M7 4h10v11H7zM7 10h10M9 19l-2 2M15 19l2 2");
const bankBody = `
<main class="screen">
  <header class="topbar">
    <span class="topbar__avatar">MO</span>
    <p class="topbar__hello">Good evening<strong>Marta Oyelaran</strong></p>
    <button class="topbar__btn" aria-label="Search">${ico("M11 4a7 7 0 1 1 0 14a7 7 0 0 1 0-14M16 16l4 4")}</button>
    <button class="topbar__btn" aria-label="Alerts">${ico("M6 17V11a6 6 0 0 1 12 0v6l1.500 1h-15zM10 21h4")}</button>
  </header>
  <section class="balance">
    <p class="balance__label">Available across 2 accounts</p>
    <div class="balance__row"><h1 class="balance__amount">£4,218.63</h1><span class="balance__delta">+£312 in May</span></div>
  </section>
  <section class="deck" aria-label="Cards">
    <article class="bankcard"><div class="bankcard__top"><span>Everyday</span><i class="bankcard__chip"></i></div><div><p class="bankcard__sum">£1,846.09</p><p class="bankcard__no">•••• 2207</p></div></article>
    <article class="bankcard bankcard--joint"><div class="bankcard__top"><span>Joint</span><i class="bankcard__chip"></i></div><div><p class="bankcard__sum">£2,372.54</p><p class="bankcard__no">•••• 8815</p></div></article>
  </section>
  <nav class="actions" aria-label="Quick actions">
    ${action("Send", "M5 19L19 5M9 5h10v10")}
    ${action("Request", "M19 5L5 19M15 19H5V9")}
    ${action("Top up", "M12 5v14M5 12h14")}
    ${action("Split bill", "M12 4v6M12 10l-6 9M12 10l6 9")}
  </nav>
  <section class="panel">
    <div class="panel__head"><h2 class="panel__title">Latest activity</h2><a class="panel__more" href="#">See all</a></div>
    <ul class="txns">
      ${txnBakery}
      ${txnRail}
      ${txn("Harbour Clinic payroll", "Yesterday, 06:00 · Salary", "+£2,140.00", "#d9f1e7", "#12805c", "M4 7h16v11H4zM4 11h16M9 7V4h6v3", true)}
      ${txn("Olu &amp; Finn Electric", "12 May · Household", "−£71.15", "#fbe3e3", "#a32d3b", "M13 3L6 13h5l-1 8 8-11h-5z")}
      ${txn("Quill Bookshop", "11 May · Shopping", "−£18.99", "#ebe3fa", "#4b2a8c", "M5 5h6l1 1 1-1h6v13h-6l-1 1-1-1H5zM12 6v13")}
    </ul>
  </section>
  <nav class="tabbar" aria-label="Main">
    ${tab("Home", "M4 11l8-7 8 7v9h-5v-6H9v6H4z", true)}
    ${tab("Cards", "M3 6h18v12H3zM3 10h18")}
    ${tab("Budgets", "M12 3v9h9a9 9 0 1 1-9-9M16 3.500A9 9 0 0 1 20.500 8H16z")}
    ${tab("Profile", "M12 4a4 4 0 1 1 0 8a4 4 0 0 1 0-8M4 20c1-4 4-6 8-6s7 2 8 6")}
  </nav>
</main>`;

const bank: BenchPage = { id: "r-bank", base: bankBase, css: bankCss, body: bankBody, width: 390, height: 844 };

/* ------------------------------------------------------------------ */
/* 2. Tablet event programme: semantic tags, utilities, hairlines      */
/* ------------------------------------------------------------------ */

const eventBase = `
*{box-sizing:border-box;margin:0;padding:0}
html{font-size:16px}
body{background:#faf6ec;color:#17221d;font-family:"Trebuchet MS","Gill Sans",Calibri,sans-serif;font-size:15px;line-height:1.5}
h1,h2,h3{font-family:"Palatino Linotype",Palatino,"Book Antiqua",serif;font-weight:700;line-height:1.15}
ol,ul{list-style:none}
a{color:inherit;text-decoration:none}`;

const eventCss = `
.wrap{max-width:738px;margin-inline:auto}
.flex{display:flex}.between{justify-content:space-between}.items-center{align-items:center}
.caps{font-size:11px;letter-spacing:.12em;text-transform:uppercase;font-weight:700}
.soft{color:#5d6a62}
body > header{background:#17382c;color:#f6efdc}
body > header .bar{height:60px}
.logo{font:700 20px/1 "Palatino Linotype",Palatino,serif}
.links{gap:26px;font-size:14px}
.ticket{background:#f2b134;color:#17221d;font-weight:700;padding:8px 16px;border-radius:2px}
.intro{display:grid;grid-template-columns:3fr 2fr;column-gap:36px;align-items:end;padding:32px 0 26px}
.intro h1{font-size:42px;letter-spacing:-.01em;margin-top:8px}
.intro > p{font-size:16px}
.days{position:sticky;top:0;background:#faf6ec;border-top:2px solid #17221d;border-bottom:1px solid #cfc7b2;display:flex}
.days a{padding:11px 20px 10px 0;margin-right:20px;font-weight:700;color:#7b857e}
.days a[aria-current]{color:#17221d;box-shadow:inset 0 -3px #d0482a}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 206px;column-gap:32px;align-items:start;margin-top:24px}
.sessions{display:grid;row-gap:14px}
.sessions article{display:grid;grid-template-columns:62px 1fr;padding-bottom:14px;border-bottom:1px solid #ddd5c0}
.sessions time{font-weight:700;font-variant-numeric:tabular-nums;padding-top:1px}
.sessions h3{font-size:19px}
.blurb{margin:4px 0 8px;font-size:14px;line-height:1.45;color:#445149;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.who{gap:8px;font-size:13px}
.who i{width:22px;height:22px;flex:none;border-radius:50%;background:radial-gradient(circle at 50% 42%,var(--skin) 32%,var(--coat) 34%)}
.room{margin-left:auto;background:#dfe8d6;color:#24523d;font-size:12px;font-weight:700;padding:2px 8px}
aside > section{border-top:2px solid #17221d;padding-top:10px}
aside > section + section{margin-top:22px}
aside h2{font-size:17px;margin-bottom:8px}
aside table{width:100%;border-collapse:collapse;font-size:13px}
aside td{padding:6px 0;border-bottom:1px dotted #b9b19b}
aside td:last-child{text-align:right;font-weight:700}
aside figure{background:#e9e1cb}
aside figure svg{display:block;width:100%;height:auto}
aside figcaption{font-size:13px;padding:8px 10px}
.speakers{margin-top:26px}
.speakers h2{font-size:24px}
.people{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:18px;margin-top:12px}
.people svg{display:block;width:100%;aspect-ratio:8/7;height:auto}
.people b{display:block;margin-top:8px;line-height:1.3}
.people span{font-size:13px}`;

const dot = (skin: string, coat: string) => `<i style="--skin:${skin};--coat:${coat}"></i>`;
const session = (time: string, title: string, blurb: string, who: string, room: string, skin: string, coat: string) =>
  `<li><article><time>${time}</time><div><h3>${title}</h3><p class="blurb">${blurb}</p><div class="who flex items-center">${dot(skin, coat)}<span>${who}</span><span class="room">${room}</span></div></div></article></li>`;
const person = (name: string, role: string, back: string, skin: string, coat: string, hair: string) =>
  `<li><svg style="background:${back}" viewBox="0 0 160 140" preserveAspectRatio="xMidYMax slice" role="img" aria-label="${name}"><path fill="${coat}" d="M22 200v-52c0-26 26-38 58-38s58 12 58 38v52z"/><path fill="${skin}" d="M68 88h24v28c0 14-24 14-24 0zM54 68a26 31 0 0 1 52 0a26 31 0 0 1-52 0"/><path fill="${hair}" d="M52 66c-4-46 60-46 56 0c-8-20-46-24-56 0z"/></svg><b>${name}</b><span class="soft">${role}</span></li>`;

const eventBody = `
<header><div class="wrap bar flex between items-center"><a class="logo" href="#">After Dark Forum</a><nav class="links flex items-center"><a href="#">Programme</a><a href="#">Venue</a><a href="#">Archive</a><a class="ticket" href="#">Book a seat</a></nav></div></header>
<div class="wrap page">
  <section class="intro"><div><p class="caps soft">17–19 September · Tallow Wharf</p><h1>Three days on how cities work at night</h1></div><p class="soft">Planners, nurses, drivers and bakers compare notes on light, noise, wages and the last bus home.</p></section>
  <nav class="days"><a href="#">Thu 17</a><a href="#" aria-current="page">Fri 18</a><a href="#">Sat 19</a></nav>
  <main class="layout">
    <ol class="sessions">
      ${session("09:30", "Streetlight is a public service", "What one coastal town learned after it dimmed every lamp for a winter, then asked residents where they had stopped walking and why.", "Ines Marchetti", "Boiler Hall", "#e9b48f", "#d0482a")}
      ${session("11:00", "The 3 a.m. bus and who rides it", "Two years of ticket data and forty interviews on route 88, from hospital cleaners to the people closing up kitchens across the river.", "Tobias Achterberg", "Rope Room", "#f0cba8", "#24523d")}
      ${session("13:45", "Quiet deliveries, loud mornings", "A practical session on kerb space, rubber-wheeled cages and the agreements that let shops restock without waking the street.", "Wanjiru Kamau", "Boiler Hall", "#8a5637", "#f2b134")}
      ${session("15:30", "Resting in public", "Benches, warm rooms and toilets: a walk through the places that let night workers sit down, and a plan for adding twelve more.", "Dov Lindqvist", "Rope Room", "#dba27c", "#3f5f8a")}
    </ol>
    <aside>
      <section><h2>On all day</h2><table><tbody><tr><td>Coffee bar</td><td>08:30</td></tr><tr><td>Book table</td><td>10:00</td></tr><tr><td>Harbour walk</td><td>17:15</td></tr></tbody></table></section>
      <section><h2>Getting here</h2><figure><svg viewBox="0 0 206 130" aria-hidden="true"><path d="M0 92c50-22 90 16 206-12v50H0z" fill="#b9d0d2"/><path d="M0 38h206M58 0v96M142 0v90" stroke="#fffaf0" stroke-width="9" fill="none"/><circle cx="142" cy="38" r="9" fill="#d0482a"/></svg><figcaption>Tram 4 to Wharf Gate, then six minutes on foot.</figcaption></figure></section>
      <section><h2>Access</h2><p class="soft">Step-free from the quay. Live captions in both rooms.</p></section>
    </aside>
  </main>
  <section class="speakers"><div class="flex between items-center"><h2>Friday’s speakers</h2><a class="caps" href="#">All 26 speakers</a></div>
    <ul class="people">
      ${person("Ines Marchetti", "Lighting engineer", "#f0c9b4", "#e9b48f", "#d0482a", "#3a2418")}
      ${person("Tobias Achterberg", "Transit researcher", "#c6d8c4", "#f0cba8", "#24523d", "#a8763e")}
      ${person("Wanjiru Kamau", "Freight planner", "#f6dc9f", "#8a5637", "#7a3b1d", "#1b1512")}
      ${person("Dov Lindqvist", "Architect", "#c3d0e0", "#dba27c", "#3f5f8a", "#77706a")}
    </ul>
  </section>
</div>`;

const event: BenchPage = { id: "r-programme", base: eventBase, css: eventCss, body: eventBody, width: 834, height: 1112 };

export const PAGES = { [bank.id]: bank, [event.id]: event };

export const SCENARIOS = [
  /* bank */
  mk("margin", "r-bank", "balance block margin-bottom 18->34", [
    A(on("section.balance"), "spacing", /margin|padding|gap|spacing/),
    A(on("section.deck"), "spacing", /margin|padding|gap|spacing/),
  ], { css: ".balance{margin-bottom:2.125rem}" }),
  mk("track", "r-bank", "quick actions in 3 columns, fourth wraps", [
    A(on("nav.actions"), ["size", "position", "spacing"], /columns|template|grid(?!-gap)|track|wrap|layout/),
    A(on("a.action"), "size"),
    A(/(^|[ >])a\.action:nth-of-type\(4\)$/, "position"),
  ], { css: ".actions{grid-template-columns:repeat(3,minmax(0,1fr))}" }),
  mk("type", "r-bank", "balance amount 38->30", [
    A(on("h1.balance__amount"), "typography", /size|^font$/),
  ], { css: ".balance__amount{font-size:1.875rem}" }),
  mk("missing", "r-bank", "second transaction missing", [
    A(on("ul.txns"), "missing-element"),
    A(on("li.txn"), "missing-element"),
    A(on("section.panel"), "missing-element"),
  ], { body: (b) => b.replace(txnRail, "") }),
  mk("padding", "r-bank", "transaction rows padding 10->14", [
    A(on("li.txn"), "spacing", /padding|spacing/),
    A(on("li.txn"), "size", /height/),
  ], { css: ".txn{padding:.875rem 0}" }),
  mk("radius", "r-bank", "bank cards radius 20->8", [
    A(on("article.bankcard", "article.bankcard.bankcard--joint"), "border-radius"),
  ], { css: ".bankcard{border-radius:.5rem}" }),
  mk("size", "r-bank", "action icon tiles 48->38", [
    A(on("span.action__icon"), "size", /width|height|size/),
  ], { css: ".action__icon{width:2.375rem;height:2.375rem}" }),
  mk("align", "r-bank", "transaction rows aligned to the bottom", [
    A(on("li.txn"), "position"),
    A(on("li.txn"), "spacing", /align|place/),
    A(on("span.txn__sum", "span.txn__sum.txn__sum--in"), "position"),
    A(on("span.txn__sum", "span.txn__sum.txn__sum--in"), "spacing", /margin|padding|align|place/),
  ], { css: ".txn{align-items:end}" }),

  /* programme */
  mk("width", "r-programme", "wrapper max-width 738->706", [
    A(on("div.wrap.page", "div.wrap.bar"), "size", /width/),
    A(on("div.wrap.page", "div.wrap.bar"), "spacing", /padding|margin/),
  ], { css: ".wrap{max-width:706px}" }),
  mk("track", "r-programme", "side column 206->238", [
    A(on("main.layout"), ["size", "position", "spacing"], /columns|template|grid(?!-gap)|width|track/),
    A(on("aside"), "size", /width/),
  ], { css: ".layout{grid-template-columns:minmax(0,1fr) 238px}" }),
  mk("gap", "r-programme", "sessions row gap 14->22", [
    A(on("ol.sessions"), "spacing", /gap|margin|spacing/),
    A(/ol\.sessions > li(:nth-of-type\(\d+\))?$/, "spacing"),
    A(/(^|> )li(:nth-of-type\(\d+\))? > article$/, "spacing", /margin/),
  ], { css: ".sessions{row-gap:22px}" }),
  mk("colour", "r-programme", "ticket button amber->orange red", [
    A(on("a.ticket"), "color", /background/),
  ], { css: ".ticket{background:#d0482a}" }),
  mk("extra", "r-programme", "extra row in the all-day table", [
    A(on("table", "tbody"), "unexpected-element"),
    A(/(^|> )aside > section:nth-of-type\(1\)$/, "unexpected-element"),
    A(/tr:nth-of-type\(3\)( > td(:nth-of-type\(\d+\))?)?$/, "unexpected-element"),
  ], { body: (b) => b.replace("<tr><td>Harbour walk", "<tr><td>Quiet room</td><td>09:00</td></tr><tr><td>Harbour walk") }),
  mk("wording", "r-programme", "first session names the wrong room", [
    A(/^li:nth-of-type\(1\) > article > .*span\.room(:nth-of-type\(\d+\))?$/, "content"),
  ], { body: (b) => b.replace('<span class="room">Boiler Hall', '<span class="room">Engine Hall') }),
  mk("type", "r-programme", "session blurb line-height 1.45->1.75", [
    A(on("p.blurb"), "typography", /line/),
  ], { css: ".blurb{line-height:1.75}" }),
  mk("size", "r-programme", "speaker portraits 8/7->4/3", [
    A(/(^|> )li(:nth-of-type\(\d+\))? > svg$/, "size", /height|aspect|size/),
  ], { css: ".people svg{aspect-ratio:4/3}" }),
];
