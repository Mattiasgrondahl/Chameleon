import { A, mk, on } from "../setkit.js";
import type { BenchPage } from "../pages.js";

/* ------------------------------------------------------------------ board */

const card = (tone: string, tag: string, title: string, due: string, who: string, extra = "") =>
  `<article class="card">${extra}<span class="tag tag--${tone}">${tag}</span><h3 class="card__title">${title}</h3><footer class="card__foot"><time class="card__due">${due}</time><span class="avatar avatar--${who.toLowerCase()}">${who}</span></footer></article>`;

const column = (key: string, name: string, count: number, cards: string[]) =>
  `<section class="lane lane--${key}"><header class="lane__head"><h2 class="lane__name">${name}</h2><span class="lane__count">${count}</span></header><div class="lane__cards">${cards.join("")}</div></section>`;

const board: BenchPage = {
  id: "a-board",
  width: 1440,
  height: 900,
  base: `*,*::before,*::after{box-sizing:border-box}body,h1,h2,h3,p{margin:0}button{font:inherit;color:inherit}`,
  css: `
:root{--ink:#e8e6df;--ink-dim:#9aa0ab;--bg:#15181d;--rail:#1b1f26;--lane:#1d2129;--card:#282d37;--line:#343a46;--amber:#f2b857;--teal:#5fc7b4;--rose:#ee8a8f;--sky:#86b6f2;--r-s:6px;--r-m:10px}
body{background:var(--bg);color:var(--ink);font:14px/1.45 "Segoe UI",system-ui,-apple-system,sans-serif}
.shell{display:grid;grid-template-columns:224px minmax(0,1fr);height:900px}
.rail{background:var(--rail);border-right:1px solid var(--line);padding:20px 14px;display:flex;flex-direction:column}
.rail__brand{display:flex;align-items:center;gap:10px;font-size:16px;font-weight:700;padding:0 8px;margin-bottom:28px}
.rail__brand svg{width:26px;height:26px;color:var(--amber)}
.rail__label{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-dim);padding:0 8px;margin-bottom:8px}
.rail__link{display:block;padding:8px;border-radius:var(--r-s);color:#c4c8d0;text-decoration:none}
.rail__link + .rail__link{margin-top:2px}
.rail__link--on{background:#2c323d;color:var(--ink);font-weight:600}
.rail__plan{margin-top:auto;border:1px solid var(--line);border-radius:var(--r-m);padding:14px;color:var(--ink-dim);font-size:13px}
.rail__plan strong{display:block;color:var(--ink);margin-bottom:4px}
.work{padding:24px 28px;min-width:0}
.top{display:flex;align-items:center;gap:16px;margin-bottom:18px}
.top__title{font-size:24px;line-height:1.25;font-weight:650;letter-spacing:-.01em}
.top__people{display:flex;margin-left:auto}
.top__people .avatar{width:32px;height:32px;border:2px solid var(--bg);font-size:11px}
.top__people .avatar + .avatar{margin-left:-8px}
.btn{border:0;border-radius:var(--r-s);background:var(--amber);color:#231a08;font-weight:650;padding:9px 16px}
.filters{display:flex;align-items:center;gap:8px;padding-bottom:16px;border-bottom:1px solid var(--line);margin-bottom:20px}
.chip{border:1px solid var(--line);border-radius:99px;padding:5px 13px;font-size:13px;color:#c4c8d0}
.chip--on{background:var(--ink);border-color:var(--ink);color:var(--bg)}
.filters__sum{margin-left:auto;font-size:13px;color:var(--ink-dim)}
.lanes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;align-items:start}
.lane{background:var(--lane);border-radius:14px;padding:14px 12px 12px;border-top:3px solid var(--tone)}
.lane--next{--tone:#6d7583}.lane--doing{--tone:var(--amber)}.lane--review{--tone:var(--sky)}.lane--done{--tone:var(--teal)}
.lane__head{display:flex;align-items:center;gap:8px;padding:0 4px;margin-bottom:12px}
.lane__name{font-size:14px;font-weight:650}
.lane__count{min-width:22px;padding:1px 6px;border-radius:99px;background:#323845;color:var(--ink-dim);font-size:12px;text-align:center}
.lane__cards{display:flex;flex-direction:column;gap:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r-m);padding:12px}
.card__cover{display:block;width:100%;aspect-ratio:5/2;border-radius:var(--r-s);margin-bottom:12px;background:#3a5a63}
.tag{display:inline-block;font-size:11px;font-weight:600;line-height:18px;padding:0 8px;border-radius:4px}
.tag--design{background:#4a3140;color:#f4a9bd}.tag--build{background:#24433f;color:#83dccb}.tag--copy{background:#4a3d22;color:#f5cc80}.tag--field{background:#2b3c57;color:#a4c8f7}
.card__title{font-size:15px;line-height:1.35;font-weight:600;margin:8px 0 12px}
.card__foot{display:flex;align-items:center;justify-content:space-between}
.card__due{font-size:12px;color:var(--ink-dim)}
.avatar{display:grid;place-items:center;width:24px;height:24px;border-radius:50%;font-size:10px;font-weight:700;color:#1a1d22;background:#c9b6f0}
.avatar--mo{background:#f0c9a0}.avatar--jt{background:#9fd8cb}.avatar--re{background:#c9b6f0}
`,
  body: `<div class="shell"><aside class="rail"><div class="rail__brand"><svg viewBox="0 0 26 26" fill="currentColor"><path d="M3 5h9v16H3zM14 5h9v9h-9z"/></svg>Tideboard</div><p class="rail__label">Workspace</p><nav class="rail__nav"><a class="rail__link" href="#">Inbox</a><a class="rail__link rail__link--on" href="#">Boards</a><a class="rail__link" href="#">Timeline</a><a class="rail__link" href="#">Files</a><a class="rail__link" href="#">People</a></nav><div class="rail__plan"><strong>Studio plan</strong>9 of 12 seats in use</div></aside><main class="work"><header class="top"><h1 class="top__title">Harbour walk guide</h1><div class="top__people"><span class="avatar avatar--mo">MO</span><span class="avatar avatar--jt">JT</span><span class="avatar avatar--re">RE</span></div><button class="btn">New card</button></header><div class="filters"><span class="chip chip--on">All work</span><span class="chip">Assigned to me</span><span class="chip">Due this week</span><span class="chip">Blocked</span><span class="filters__sum">10 cards, 3 due soon</span></div><div class="lanes">${[
    column("next", "Up next", 3, [
      card("copy", "Copy", "Write audio notes for the lock keeper's cottage", "14 May", "RE"),
      card("field", "Fieldwork", "Photograph the east pier at low tide", "16 May", "MO"),
      card("build", "Build", "Offline map download", "21 May", "JT"),
    ]),
    column("doing", "In progress", 3, [
      card("design", "Design", "Route card with stops and walking time", "9 May", "MO", '<svg class="card__cover" viewBox="0 0 250 100" preserveAspectRatio="none" fill="none"><path d="M0 62c40-14 70 10 110 0s80-34 140-22v60H0z" fill="#27434b"/><path d="M18 40c40 34 70-24 112-6s52 26 98-8" stroke="#f2b857" stroke-width="3" stroke-dasharray="7 6"/></svg>'),
      card("build", "Build", "Location prompts that respect quiet hours", "10 May", "JT"),
      card("copy", "Copy", "Shorten the welcome text", "12 May", "RE"),
    ]),
    column("review", "In review", 2, [
      card("design", "Design", "High contrast palette for bright sunlight", "7 May", "MO"),
      card("field", "Fieldwork", "Check step-free path past the boatyard", "8 May", "RE"),
    ]),
    column("done", "Done", 2, [
      card("build", "Build", "Stop list with saved position", "2 May", "JT"),
      card("copy", "Copy", "Agree place names with the harbour office", "30 Apr", "RE"),
    ]),
  ].join("")}</div></main></div>`,
};

/* ------------------------------------------------------------------- shop */

const lamp = (shade: string, bg = "") =>
  `<svg viewBox="0 0 100 100" fill="none"${bg}><path d="M34 24h32l12 30H22z" fill="${shade}"/><path d="M48 54h4v26h-4z" fill="#6b5a45"/><path d="M34 80h32v5H34z" fill="#6b5a45"/></svg>`;

const shop: BenchPage = {
  id: "a-shop",
  width: 1280,
  height: 960,
  base: `*{box-sizing:border-box;margin:0;padding:0}ul,ol{list-style:none}a{color:inherit;text-decoration:none}fieldset{border:0;min-width:0}button{font:inherit;color:inherit;background:none;border:0}`,
  css: `
body{font-family:"Gill Sans","Gill Sans MT",Calibri,"Trebuchet MS",sans-serif;font-size:1rem;line-height:1.5;color:#26302b;background:#fff}
.wrap{width:92%;max-width:72rem;margin-inline:auto}
.masthead{position:sticky;top:0;background:#fff;border-bottom:1px solid #dcdfd8}
.masthead .wrap{display:flex;align-items:center;height:4rem}
.logo{font:italic 1.5rem/1 Palatino,"Palatino Linotype",Georgia,serif;color:#1d4a3a}
.menu{display:flex;margin-left:3rem}
.menu li + li{margin-left:1.75rem}
.tools{display:flex;gap:1.25rem;margin-left:auto}
.tools svg{display:block;width:1.375rem;height:1.375rem;stroke:currentColor;stroke-width:1.6;fill:none}
.crumbs{display:flex;padding:1rem 0;font-size:.875rem;color:#6c766f}
.crumbs li + li::before{content:"/";margin:0 .5rem;color:#b3bab4}
.product{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);column-gap:3.5rem;align-items:start}
.gallery{display:grid;grid-template-columns:4.5rem 1fr;gap:1rem}
.thumbs li{aspect-ratio:1;background:#eceee6;margin-bottom:.75rem;padding:.5rem}
.thumbs li.is-current{outline:2px solid #1d4a3a}
.thumbs svg{display:block;width:100%}
.stage{display:grid;place-items:center;aspect-ratio:10/9;background:#e6e9df}
.stage svg{width:68%}
.detail h1{font:400 2.125rem/1.2 Palatino,"Palatino Linotype",Georgia,serif;margin-bottom:.5rem}
.detail .maker{font-size:.8125rem;letter-spacing:.06em;color:#6c766f;margin-bottom:.375rem}
.stars{display:flex;align-items:center;gap:.5rem;font-size:.875rem;margin-bottom:1rem}
.stars svg{width:5.5rem;height:1rem;fill:#c2832b}
.stars a{text-decoration:underline}
.pricebox{display:flex;align-items:baseline;flex-wrap:wrap;gap:0 .75rem;background:#f4f1e8;border-left:4px solid #c2832b;padding:.875rem 1.125rem;margin-bottom:1.25rem}
.pricebox strong{font-size:1.75rem;line-height:1.3;font-weight:600}
.pricebox s{color:#7d857f}
.pricebox small{flex-basis:100%;font-size:.875rem;color:#4e5a53}
.opt{margin-bottom:1.125rem}
.opt legend{font-weight:600;font-size:.9375rem;margin-bottom:.5rem}
.swatches,.sizes{display:flex;flex-wrap:wrap;gap:.625rem}
.swatches li{width:2.25rem;height:2.25rem;border-radius:50%;border:1px solid #0002}
.swatches li.is-current{box-shadow:0 0 0 2px #fff,0 0 0 4px #1d4a3a}
.sizes li{min-width:6rem;padding:.5rem .75rem;border:1px solid #aeb6af;text-align:center;font-size:.9375rem}
.sizes li.is-current{border-color:#1d4a3a;background:#1d4a3a;color:#fff}
.buy{display:grid;grid-template-columns:7rem 1fr;gap:.75rem;margin-bottom:1.125rem}
.qty{display:flex;justify-content:space-between;align-items:center;border:1px solid #aeb6af;padding:0 .875rem}
.add{height:3rem;background:#c2832b;color:#fff;font-weight:600;font-size:1.0625rem;border-radius:2px}
.promise{font-size:.9375rem;border-top:1px solid #dcdfd8}
.promise li{padding:.5rem 0;border-bottom:1px solid #dcdfd8}
.more{margin-top:2rem}
.tabs{display:flex;border-bottom:1px solid #dcdfd8}
.tabs li{padding:.625rem 1.25rem;color:#6c766f}
.tabs li.is-current{color:#1d4a3a;font-weight:600;border-bottom:3px solid #1d4a3a;margin-bottom:-1px}
.panel{display:grid;grid-template-columns:3fr 2fr;gap:3rem;padding-top:1.25rem}
.panel p{max-width:60ch;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}
.panel table{width:100%;border-collapse:collapse;font-size:.9375rem}
.panel th,.panel td{text-align:left;padding:.3125rem 0;border-bottom:1px solid #e6e9df;font-weight:400}
.panel th{width:40%;color:#6c766f}
`,
  body: `<header class="masthead"><div class="wrap"><a class="logo" href="#">Fenwick &amp; Loam</a><ul class="menu"><li><a href="#">Lighting</a></li><li><a href="#">Tables</a></li><li><a href="#">Textiles</a></li><li><a href="#">Journal</a></li></ul><div class="tools"><svg viewBox="0 0 22 22"><path d="M15 15l5 5M9 16A7 7 0 1 0 9 2a7 7 0 0 0 0 14z"/></svg><svg viewBox="0 0 22 22"><path d="M4 7h14l1 13H3zM8 7a3 3 0 0 1 6 0"/></svg></div></div></header>
<main class="wrap"><ol class="crumbs"><li>Home</li><li>Lighting</li><li>Table lamps</li></ol>
<div class="product"><section class="gallery"><ul class="thumbs"><li class="is-current">${lamp("#5d7f6b")}</li><li>${lamp("#b9654a")}</li><li>${lamp("#d9b46a")}</li><li>${lamp("#4d6480")}</li></ul><figure class="stage">${lamp("#5d7f6b")}</figure></section>
<section class="detail"><p class="maker">Made in Norfolk</p><h1>Orchard linen table lamp</h1><div class="stars"><svg viewBox="0 0 88 16"><path d="M8 1l2 5h5l-4 3 2 6-5-4-5 4 2-6-4-3h5zM26 1l2 5h5l-4 3 2 6-5-4-5 4 2-6-4-3h5zM44 1l2 5h5l-4 3 2 6-5-4-5 4 2-6-4-3h5zM62 1l2 5h5l-4 3 2 6-5-4-5 4 2-6-4-3h5zM80 1l2 5h5l-4 3 2 6-5-4-5 4 2-6-4-3h5z"/></svg><a href="#">126 reviews</a></div>
<div class="pricebox"><strong>£148</strong><s>£172</s><small>Includes VAT and a warm white bulb</small></div>
<fieldset class="opt"><legend>Shade: Moss</legend><ul class="swatches"><li class="is-current" style="background:#5d7f6b"></li><li style="background:#b9654a"></li><li style="background:#d9b46a"></li><li style="background:#4d6480"></li></ul></fieldset>
<fieldset class="opt"><legend>Height</legend><ul class="sizes"><li>38 cm</li><li class="is-current">46 cm</li><li>58 cm</li><li>72 cm</li></ul></fieldset>
<div class="buy"><div class="qty"><button>−</button><span>1</span><button>+</button></div><button class="add">Add to basket</button></div>
<ul class="promise"><li>Free delivery in 3 to 5 days</li><li>Returns accepted for 60 days</li><li>Shade can be replaced separately</li></ul></section></div>
<section class="more"><ul class="tabs"><li class="is-current">Description</li><li>Care</li><li>Delivery</li></ul><div class="panel"><p>The shade is cut from washed linen and stitched by hand over a powder-coated frame. The turned oak stem is finished with hard wax oil, so small marks can be rubbed out at home. A fabric-covered cable runs through the foot and leaves the lamp steady on uneven tables. Each one is signed underneath.</p><table><tbody><tr><th>Stem</th><td>Oiled European oak</td></tr><tr><th>Shade</th><td>Washed linen</td></tr><tr><th>Cable</th><td>2.2 m, inline switch</td></tr></tbody></table></div></section></main>`,
};

export const PAGES: Record<string, BenchPage> = { [board.id]: board, [shop.id]: shop };

/** Elements that live inside one particular parent, whatever else the selector carries. */
const cardAvatar = /footer\.card__foot > span\.avatar[^ ]*$/;
const swatch = /ul\.swatches > li[^ ]*$/;
const sizeOption = /(ul\.sizes > li[^ ]*|^li\.is-current:nth-of-type\(2\))$/;
const menuItem = /ul\.menu > li[^ ]*$/;
const menuLink = /(^|> )li:nth-of-type\(\d\) > a$/;
/** Space between children, named on the parent (its own margin would move the first child too). */
const BETWEEN = /gap|spacing/;
const GAP = /gap|margin|spacing/;
/** Outer space of a block without a visible box, where margin and padding draw the same picture. */
const OUTER = /margin|padding|spacing/;
/** Track sizes, not column-gap. */
const WIDE = /width|columns|template|track/;

export const SCENARIOS = [
  mk("track", "a-board", "side rail track 224->256", [
    A(on("div.shell"), ["size", "spacing"], WIDE),
    A(on("aside.rail"), "size", /width/),
  ], { css: ".shell{grid-template-columns:256px minmax(0,1fr)}" }),
  mk("padding", "a-board", "card padding 12->16", [
    A(on("article.card"), "spacing", /padding|spacing/),
  ], { css: ".card{padding:16px}" }),
  mk("gap", "a-board", "gap between cards 10->18", [
    A(on("div.lane__cards"), "spacing", BETWEEN),
    A(on("article.card"), "spacing", GAP),
  ], { css: ".lane__cards{gap:18px}" }),
  mk("type", "a-board", "card title line height 1.35->1.6", [
    A(on("h3.card__title"), "typography", /line/),
  ], { css: ".card__title{line-height:1.6}" }),
  mk("margin", "a-board", "space under filters 20->36", [
    A(on("div.filters"), "spacing", /margin|spacing/),
    A(on("div.lanes"), "spacing", OUTER),
  ], { css: ".filters{margin-bottom:36px}" }),
  mk("extra", "a-board", "extra card in review lane", [
    A(/lane--review[^ ]* > div\.lane__cards > article\.card:nth-of-type\(2\)$/, "unexpected-element"),
    A(/lane--review[^ ]* > div\.lane__cards$/, "unexpected-element"),
    A(/section\.lane\.lane--review[^ ]*$/, "unexpected-element"),
  ], { body: (b) => b.replace('<span class="tag tag--field">Fieldwork</span><h3 class="card__title">Check step-free', (m) => `<span class="tag tag--build">Build</span><h3 class="card__title">Resize ferry timetable</h3><footer class="card__foot"><time class="card__due">8 May</time><span class="avatar avatar--jt">JT</span></footer></article><article class="card">${m}`) }),
  mk("align", "a-board", "card footer space-between->flex-start", [
    A(on("footer.card__foot"), "position"),
    A(on("footer.card__foot"), "spacing", /justify|align|gap|spacing/),
    A(cardAvatar, "position"),
    A(cardAvatar, "spacing", GAP),
    A(on("time.card__due"), "spacing", GAP),
  ], { css: ".card__foot{justify-content:flex-start}" }),
  mk("colour", "a-board", "card background one step lighter", [
    A(on("article.card"), "color", /background/),
  ], { css: ".card{background:#363d4b}" }),
  mk("size", "a-board", "card avatars 24->32", [
    A(cardAvatar, "size", /width|height|size/),
  ], { css: ".card__foot .avatar{width:32px;height:32px}" }),

  mk("width", "a-shop", "page wrapper max width 72rem->66rem", [
    A(on("div.wrap", "main.wrap"), "size", /width/),
    A(on("div.wrap", "main.wrap"), "spacing", /padding|margin/),
  ], { css: ".wrap{max-width:66rem}" }),
  mk("track", "a-shop", "product columns 7fr 5fr->3fr 2fr", [
    A(on("div.product"), ["size", "spacing"], WIDE),
    A(on("section.gallery", "section.detail"), "size", /width/),
  ], { css: ".product{grid-template-columns:minmax(0,3fr) minmax(0,2fr)}" }),
  mk("missing", "a-shop", "rating row missing", [
    A(on("section.detail"), "missing-element"),
    A(on("h1", "div.pricebox"), "missing-element"),
  ], { body: (b) => b.replace(/<div class="stars">.*?<\/div>/s, "") }),
  mk("wording", "a-shop", "add button wording", [
    A(on("button.add"), "content"),
  ], { body: (b) => b.replace("Add to basket", "Add to cart") }),
  mk("radius", "a-shop", "swatches round->6px", [
    A(swatch, "border-radius"),
  ], { css: ".swatches li{border-radius:6px}" }),
  mk("type", "a-shop", "product name 2.125rem->2.625rem", [
    A(on("h1"), "typography", /size|^font$/),
  ], { css: ".detail h1{font-size:2.625rem}" }),
  mk("padding", "a-shop", "breadcrumb bottom padding 1rem->2rem", [
    A(on("ol.crumbs"), "spacing", OUTER),
    A(on("ol.crumbs"), "size", /height/),
    A(on("div.product"), "spacing", OUTER),
  ], { css: ".crumbs{padding-bottom:2rem}" }),
  mk("size", "a-shop", "height options min width 6rem->7rem, row wraps", [
    A(sizeOption, "size", /width/),
    A(sizeOption, "spacing", /padding/),
  ], { css: ".sizes li{min-width:7rem}" }),
  mk("gap", "a-shop", "menu item spacing 1.75rem->2.5rem", [
    A(on("ul.menu"), "spacing", BETWEEN),
    A(menuItem, "spacing", /gap|margin|padding|spacing/),
    A(menuLink, "spacing", /gap|margin|padding|spacing/),
  ], { css: ".menu li + li{margin-left:2.5rem}" }),
];
