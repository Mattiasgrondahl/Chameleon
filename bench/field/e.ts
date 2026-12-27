import { A, mk, on } from "../setkit.js";
import type { BenchPage } from "../pages.js";

/* ------------------------------------------------------------------ lobby */

const operator = (tone: string, initials: string, name: string, role: string, state: string, label: string) =>
  `<li class="op"><span class="avatar" style="--tone:${tone}">${initials}</span><div class="who"><b>${name}</b><small>${role}</small></div><span class="state is-${state}">${label}</span></li>`;

const OPS = [
  operator("#7c5cff", "VK", "Vekka", "Captain, level 48", "ready", "Ready"),
  operator("#1f9e8f", "OR", "Orrin_9", "Medic, level 31", "ready", "Ready"),
  operator("#c4543a", "MT", "Mothlight", "Breacher, level 52", "gear", "In loadout"),
  operator("#3d74c9", "SU", "Suda", "Scout, level 17", "ready", "Ready"),
  operator("#8a7f3c", "HJ", "Hobnail Jo", "Engineer, level 40", "away", "Away"),
];

const match = (map: string, mode: string, seats: string, ping: string) =>
  `<tr><td>${map}</td><td>${mode}</td><td class="num">${seats}</td><td class="num">${ping}</td></tr>`;

const line = (who: string, at: string, text: string) => `<li class="msg"><b>${who}</b><time>${at}</time><p>${text}</p></li>`;

const lobby: BenchPage = {
  id: "e-lobby",
  width: 1440,
  height: 820,
  base: `*,*::before,*::after{box-sizing:border-box}
html,body{height:100%}
body{margin:0;font:400 14px/1.45 "Segoe UI",system-ui,-apple-system,Roboto,sans-serif;color:#d5dbe6;background:#0b0e14}
h1,h2,p,ul,ol,table{margin:0;padding:0}ul,ol{list-style:none}button{font:inherit;color:inherit;border:0;cursor:pointer}a{color:inherit;text-decoration:none}`,
  css: `:root{--ink:#eef2f9;--mute:#8490a5;--panel:#131824;--panel-2:#1a2130;--line:#262f42;--amber:#f2b134;--mint:#4fd1a1;--cut:3px;--display:Bahnschrift,"DIN Alternate","Franklin Gothic Medium","Arial Narrow",sans-serif}
.screen{display:grid;grid-template-rows:64px 1fr 76px;height:820px;background:radial-gradient(900px 420px at 60% -80px,#1d2740 0,transparent 70%),#0b0e14}
.topbar{display:flex;align-items:center;gap:32px;padding:0 24px;border-bottom:1px solid var(--line)}
.logo{display:flex;align-items:center;gap:10px;font:600 21px/1 var(--display);letter-spacing:.14em;text-transform:uppercase;color:var(--ink)}
.logo svg{width:26px;height:26px;fill:var(--amber)}
.topbar nav{display:flex;align-self:stretch;gap:4px}
.topbar nav a{display:flex;align-items:center;padding:0 16px;font:500 15px/1 var(--display);letter-spacing:.06em;color:var(--mute);border-bottom:3px solid transparent}
.topbar nav a[aria-current]{color:var(--ink);border-bottom-color:var(--amber)}
.wallet{margin-left:auto;display:flex;align-items:center;gap:8px;padding:7px 12px;background:var(--panel-2);border:1px solid var(--line);border-radius:var(--cut);font-weight:600;color:var(--ink)}
.wallet svg{width:16px;height:16px;fill:var(--amber)}
.lobby{display:grid;grid-template-columns:300px minmax(0,1fr) 340px;gap:16px;padding:20px 24px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:var(--cut);padding:18px}
.panel h2{font:600 17px/1.2 var(--display);letter-spacing:.05em;text-transform:uppercase;color:var(--ink)}
.squad h2{display:flex;justify-content:space-between;margin-bottom:16px}
.squad h2 span{color:var(--mute)}
.roster{display:flex;flex-direction:column;gap:10px}
.op{display:flex;align-items:center;gap:12px;padding:10px;background:var(--panel-2);border-left:3px solid var(--line)}
.op:first-child{border-left-color:var(--amber)}
.avatar{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:var(--cut);background:var(--tone);font:600 15px/1 var(--display);color:#fff}
.who{flex:1;min-width:0}.who b{display:block;color:var(--ink);font-weight:600}.who small{font-size:12px;color:var(--mute)}
.state{font-size:12px;font-weight:600;color:var(--mute)}.state.is-ready{color:var(--mint)}.state.is-gear{color:var(--amber)}
.invite{width:100%;margin-top:14px;padding:11px;background:transparent;border:1px dashed #3a4660;border-radius:var(--cut);color:#aab5c9;font-weight:600}
.centre{display:flex;flex-direction:column;gap:16px;min-width:0}
.feature{padding:24px;border:1px solid #35415d;border-radius:var(--cut);background:linear-gradient(100deg,#253253 0,#27304a 45%,#5b3a34 100%)}
.feature .eyebrow{font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--amber)}
.feature h1{margin:6px 0 8px;font:600 36px/1.1 var(--display);color:#fff}
.feature p{max-width:52ch;color:#c5cde0}
.facts{margin-top:18px;font-size:13px;font-weight:600;color:#dfe5f2}
.browser{flex:1}
.browser header{display:flex;align-items:center;justify-content:space-between;gap:24px;margin-bottom:14px}
.chips{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;max-width:460px}
.chips button{padding:6px 14px;background:var(--panel-2);border:1px solid var(--line);border-radius:var(--cut);font-size:13px;color:#aab5c9}
.chips button[aria-pressed=true]{background:#33291a;border-color:#80612a;color:var(--amber)}
.matches{width:100%;border-collapse:collapse;table-layout:fixed}
.matches th{padding:8px 12px;text-align:left;font-size:12px;font-weight:600;color:var(--mute);border-bottom:1px solid var(--line)}
.matches td{padding:12px;border-bottom:1px solid #1e2636}
.matches th:nth-child(1){width:46%}.matches th:nth-child(3),.matches th:nth-child(4){width:16%}
.matches .num{text-align:right;font-variant-numeric:tabular-nums}
.matches td:first-child{color:var(--ink);font-weight:600}
.comms{display:flex;flex-direction:column}
.log{flex:1;margin-top:16px}
.msg{margin-bottom:14px}.msg b{font-weight:600;color:#9fc1ff}.msg time{margin-left:8px;font-size:12px;color:#66728a}
.msg p{font-size:14px;line-height:1.4;color:#c9d1df}
.say{padding:12px 14px;background:#0d111a;border:1px solid var(--line);border-radius:var(--cut);color:#6f7b92}
.queue{display:flex;align-items:center;gap:20px;padding:0 24px;background:#10141e;border-top:1px solid var(--line)}
.queue p{color:var(--mute)}
.cta{margin-left:auto;padding:13px 44px;background:var(--amber);border-radius:var(--cut);font:600 18px/1.2 var(--display);letter-spacing:.06em;text-transform:uppercase;color:#1c1404}
.ghost{padding:12px 20px;background:var(--panel-2);border:1px solid var(--line);border-radius:var(--cut);font-weight:600}`,
  body: `<div class="screen">
<header class="topbar"><a class="logo" href="#"><svg viewBox="0 0 24 24"><path d="M12 1l4 7 7 4-7 4-4 7-4-7-7-4 7-4z"/></svg>Cinderway</a>
<nav><a href="#" aria-current="page">Lobby</a><a href="#">Loadout</a><a href="#">Contracts</a></nav>
<div class="wallet"><svg viewBox="0 0 16 16"><path d="M8 0l7 5-7 11L1 5z"/></svg>12,480</div></header>
<main class="lobby">
<aside class="panel squad"><h2>Your squad <span>5 / 6</span></h2><ul class="roster">${OPS.join("")}</ul><button class="invite">Invite a friend</button></aside>
<div class="centre">
<section class="feature"><span class="eyebrow">Weekend contract</span><h1>Hold the Saltworks</h1><p>Keep three furnaces burning for twelve minutes while the tide comes in. Squads that finish without a revive earn the Brinewalker cloak.</p><div class="facts">4 to 6 players, double scrap, ends in 1 d 7 h</div></section>
<section class="panel browser"><header><h2>Open matches</h2><div class="chips"><button aria-pressed="true">All modes</button><button>Siege</button><button>Convoy</button><button>Skirmish</button><button>Has seats</button></div></header>
<table class="matches"><thead><tr><th>Map</th><th>Mode</th><th class="num">Players</th><th class="num">Ping</th></tr></thead><tbody>${[
    match("Saltworks", "Siege", "9 / 12", "21 ms"),
    match("Low Quarry", "Convoy", "4 / 8", "34 ms"),
    match("Glasshouse", "Skirmish", "11 / 12", "19 ms"),
    match("Ferry Nine", "Siege", "6 / 12", "48 ms"),
    match("Ashen Dam", "Convoy", "7 / 8", "102 ms"),
  ].join("")}</tbody></table></section>
</div>
<aside class="panel comms"><h2>Squad chat</h2><ol class="log">${[
    line("Vekka", "20:41", "Saltworks again? I still have two flares and a grudge from last night."),
    line("Mothlight", "20:42", "Swapping to the short ram, give me a minute. The long one keeps catching on the furnace doors."),
    line("Orrin_9", "20:44", "Bringing extra bandages. Nobody stands in the water this time."),
    line("Vekka", "20:45", "Jo, are you back before we queue?"),
  ].join("")}</ol><div class="say">Message your squad</div></aside>
</main>
<footer class="queue"><button class="ghost">Change mode</button><p>Siege, ranked. Usual wait is about two minutes.</p><button class="cta">Find match</button></footer>
</div>`,
};

/* ------------------------------------------------------------------ stays */

const stay = (sky: string, name: string, place: string, blurb: string, tags: string[], score: string, price: string) =>
  `<article class="stay"><div class="photo" style="background:${sky}"></div><div class="stay-body"><h3>${name}</h3><p class="place muted">${place}</p><p class="blurb">${blurb}</p><div class="tags flex">${tags.map((t) => `<span class="tag">${t}</span>`).join("")}</div></div><div class="deal"><span class="score">${score}</span><strong class="price">${price}</strong><span class="per muted">per night</span></div></article>`;

const opt = (label: string, count: number, checked = false) =>
  `<li class="opt"><label class="flex items-center"><i class="box${checked ? " is-on" : ""}"></i>${label}</label><span class="muted">${count}</span></li>`;

const pin = (x: number, y: number, price: string, active = false) => `<span class="pin${active ? " pin--active" : ""}" style="left:${x}%;top:${y}%">${price}</span>`;

const stays: BenchPage = {
  id: "e-stays",
  width: 1280,
  height: 900,
  base: `*{box-sizing:border-box;margin:0;padding:0}
html{font-size:16px}
body{font-family:Avenir,"Avenir Next","Trebuchet MS",Verdana,sans-serif;font-size:.9375rem;line-height:1.5;color:#22302c;background:#f7f4ee}
ul,ol{list-style:none}a{color:inherit;text-decoration:none}`,
  css: `:root{--pine:#1f5b4d;--pine-soft:#e2ede8;--clay:#c8593a;--sand:#e6dfd2;--card:#fff;--soft:#6d7a74}
.wrap{width:100%;max-width:75rem;margin-inline:auto}
.flex{display:flex}.items-center{align-items:center}.justify-between{justify-content:space-between}.muted{color:var(--soft)}
.masthead{background:var(--pine);color:#fff;padding:1.125rem 0 3.25rem}
.brand{font:italic 700 1.5rem/1.2 Georgia,"Times New Roman",serif}
.links{gap:1.75rem;font-size:.9375rem;color:#d3e4dd}
.links .join{padding:.375rem 1rem;border:1px solid #6f9e91;border-radius:99rem;color:#fff}
.search{display:grid;grid-template-columns:1.4fr 1fr 1fr auto;align-items:center;height:4rem;margin-top:-2rem;padding:0 .5rem 0 0;background:var(--card);border-radius:1rem;box-shadow:0 .5rem 1.5rem rgb(31 60 50/.14)}
.field{padding:0 1.25rem;border-right:1px solid var(--sand);line-height:1.3}
.field small{display:block;font-size:.75rem;color:var(--soft)}.field b{font-weight:600}
.go{margin-left:.5rem;padding:.75rem 1.5rem;background:var(--clay);color:#fff;font-weight:700;border-radius:.75rem}
.layout{display:grid;grid-template-columns:13rem minmax(0,1fr) 19rem;gap:1.75rem;align-items:start;padding-top:1.75rem}
.filters h2{font-size:.9375rem;font-weight:700;margin-bottom:.625rem}
.filters ul + h2{margin-top:1.5rem;padding-top:1.25rem;border-top:1px solid var(--sand)}
.opt{display:flex;justify-content:space-between;padding:.25rem 0;font-size:.875rem}
.opt label{gap:.625rem}
.box{width:1.125rem;height:1.125rem;border:1.5px solid #b9b3a5;border-radius:.3125rem;background:#fff}
.box.is-on{background:var(--pine);border-color:var(--pine);box-shadow:inset 0 0 0 3px #fff}
.results-head{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:1rem}
.results-head h1{font:700 1.5rem/1.25 Georgia,"Times New Roman",serif}
.results-head span{font-size:.875rem}
.stay + .stay{margin-top:.875rem}
.stay{display:grid;grid-template-columns:10rem minmax(0,1fr) 6.5rem;background:var(--card);border:1px solid var(--sand);border-radius:1.125rem;overflow:hidden}
.photo{min-height:8rem}
.stay-body{padding:.875rem 1rem}
.stay-body h3{font-size:1.0625rem;font-weight:700;line-height:1.3}
.place{font-size:.8125rem}
.blurb{margin-top:.25rem;font-size:.875rem;line-height:1.45;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.tags{flex-wrap:wrap;gap:.375rem;margin-top:.5rem}
.tag{padding:.125rem .5rem;background:var(--pine-soft);color:var(--pine);font-size:.75rem;border-radius:.375rem}
.deal{display:flex;flex-direction:column;align-items:flex-end;padding:.875rem 1rem .875rem 0;line-height:1.3}
.score{margin-bottom:auto;padding:.1875rem .5rem;background:var(--pine);color:#fff;font-size:.8125rem;font-weight:700;border-radius:.5rem}
.price{font-size:1.25rem}.per{font-size:.8125rem}
.map{position:sticky;top:1rem;aspect-ratio:19/30;border-radius:1.125rem;overflow:hidden;background:#dfe8d8;border:1px solid #cfd9c6}
.map svg{display:block;width:100%;height:100%}
.pin{position:absolute;transform:translate(-50%,-50%);padding:.1875rem .625rem;background:#fff;border-radius:99rem;font-size:.8125rem;font-weight:700;box-shadow:0 2px 6px rgb(0 0 0/.22)}
.pin--active{background:var(--clay);color:#fff}`,
  body: `<header class="masthead"><div class="wrap flex items-center justify-between"><a class="brand" href="#">Larkstay</a><nav class="links flex items-center"><a href="#">Saved trips</a><a href="#">Help</a><a class="join" href="#">Sign in</a></nav></div></header>
<div class="wrap">
<form class="search"><div class="field"><small>Where</small><b>Vellmar Coast</b></div><div class="field"><small>Dates</small><b>14 to 18 May</b></div><div class="field"><small>Guests</small><b>2 adults</b></div><a class="go" href="#">Update</a></form>
<main class="layout">
<aside class="filters"><h2>Type of stay</h2><ul class="opts">${opt("Guesthouse", 24, true)}${opt("Cottage", 17, true)}${opt("Small hotel", 31)}${opt("Farm stay", 6)}</ul><h2>Good to have</h2><ul class="opts">${opt("Breakfast", 38)}${opt("Sea view", 12, true)}${opt("Parking", 45)}</ul></aside>
<section class="results"><div class="results-head"><h1>41 places near the water</h1><span class="muted">Sorted by distance</span></div>
<div class="stays">${[
    stay("linear-gradient(170deg,#a9cfe0 0 46%,#4f8a96 46% 62%,#d9c49a 62%)", "Harbourmaster's House", "Old Quay, 90 m from the beach", "Four quiet rooms above the net sheds, with a shared kitchen and a stove that is lit every evening from October to May.", ["Breakfast", "Sea view"], "9.4", "€118"),
    stay("linear-gradient(165deg,#f0cfa6 0 40%,#b7794f 40% 58%,#6d8159 58%)", "Fennel Barn", "Upper Vell, 1.2 km from the beach", "A converted hay barn with its own orchard. Bikes are free to borrow and the path to the cove starts at the gate.", ["Parking", "Dogs welcome"], "9.1", "€96"),
    stay("linear-gradient(175deg,#cdd8e8 0 52%,#8795ad 52% 70%,#56627a 70%)", "Pension Aurel", "Station Road, 600 m from the beach", "Family-run since the ferry days, freshly painted, and the only place in town where the bread is baked downstairs.", ["Breakfast", "Lift"], "8.8", "€84"),
    stay("linear-gradient(160deg,#bfe0d2 0 44%,#5da08a 44% 60%,#e9dcc0 60%)", "The Tide Rooms", "Mole End, 40 m from the beach", "Six rooms on stilts over the marsh, reached by a boardwalk. Binoculars and rubber boots are waiting by the door.", ["Sea view", "Sauna"], "9.6", "€142"),
  ].join("")}</div></section>
<aside class="map"><svg viewBox="0 0 190 300" preserveAspectRatio="none"><path fill="#a8cfdc" d="M0 0h92c-14 40 22 66 6 108s-46 50-38 96 30 58 14 96H0z"/><path fill="none" stroke="#fff" stroke-width="4" d="M128 0c-10 60 26 90 8 140s-44 70-30 160M190 96c-40 4-60 20-92 18M190 214c-40-10-60 4-84 10"/></svg>${pin(56, 24, "€118", true)}${pin(78, 38, "€96")}${pin(66, 60, "€84")}${pin(44, 78, "€142")}</aside>
</main></div>`,
};

export const PAGES: Record<string, BenchPage> = { [lobby.id]: lobby, [stays.id]: stays };

const L = lobby.id;
const S = stays.id;

export const SCENARIOS = [
  mk("track", L, "squad column 300->260", [A(on("main.lobby"), ["size", "spacing"], /width|column|grid|track/), A(on("aside.panel.squad"), "size", /width/)], { css: ".lobby{grid-template-columns:260px minmax(0,1fr) 340px}" }),
  mk("gap", L, "roster gap 10->18", [A(on("ul.roster"), "spacing", /gap|margin|spacing/), A(on("li.op"), "spacing", /gap|margin|spacing/)], { css: ".roster{gap:18px}" }),
  mk("padding", L, "feature banner padding 24->36", [A(on("section.feature"), "spacing", /padding|spacing/)], { css: ".feature{padding:36px}" }),
  mk("type", L, "chat text line height 1.4->1.7", [A(/li\.msg(:nth-of-type\(\d+\))? > p$/, "typography", /line/)], { css: ".msg p{line-height:1.7}" }),
  mk("colour", L, "find match button amber->dark ochre", [A(on("button.cta"), "color", /background/)], { css: ".cta{background:#c4852a}" }),
  mk("missing", L, "third squad member missing", [A(on("ul.roster"), "missing-element"), A(on("li.op"), "missing-element"), A(on("aside.panel.squad"), "missing-element")], { body: (b) => b.replace(OPS[2], "") }),
  mk("size", L, "avatars 40->52", [A(on("span.avatar"), "size", /width|height|size/)], { css: ".avatar{width:52px;height:52px}" }),
  mk("align", L, "number cells left instead of right", [A(on("td.num"), "position"), A(on("td.num"), "typography", /align/)], { css: ".matches td.num{text-align:left}" }),
  mk("width", L, "mode chips max-width 460->340, row wraps", [A(on("div.chips"), ["size", "spacing"], /width|wrap|flex/)], { css: ".chips{max-width:340px}" }),

  mk("width", S, "page wrapper 75rem->70rem", [A(/(^|[ >])div\.wrap(\.flex[\w.-]*)?(:nth-of-type\(\d+\))?$/, "size", /width/), A(/(^|[ >])div\.wrap(\.flex[\w.-]*)?(:nth-of-type\(\d+\))?$/, "spacing", /padding|margin/)], { css: ".wrap{max-width:70rem}" }),
  mk("track", S, "photo column 10rem->8rem", [A(on("article.stay"), ["size", "spacing"], /width|column|grid|track/), A(on("div.photo"), "size", /width/)], { css: ".stay{grid-template-columns:8rem minmax(0,1fr) 6.5rem}" }),
  mk("margin", S, "space under results heading 1rem->2rem", [A(on("div.results-head", "div.stays"), "spacing", /margin|gap|spacing|padding/), A(on("section.results"), "spacing", /gap|spacing/), A(/article\.stay:nth-of-type\(1\)$/, "spacing", /margin|gap|spacing/), A(/(^|[ >])h1$/, "spacing", /margin|gap|spacing/)], { css: ".results-head{margin-bottom:2rem}" }),
  mk("type", S, "stay names 1.0625rem->1.3125rem", [A(/(^|[ >])h3(:nth-of-type\(\d+\))?$/, "typography", /size/)], { css: ".stay-body h3{font-size:1.3125rem}" }),
  mk("radius", S, "result card radius 1.125rem->.375rem", [A(on("article.stay"), "border-radius")], { css: ".stay{border-radius:.375rem}" }),
  mk("extra", S, "additional stay type in the filter", [A(/ul\.opts:nth-of-type\(1\)$/, "unexpected-element"), A(/^(ul\.opts:nth-of-type\(1\) > )?li\.opt:nth-of-type\(4\)$/, "unexpected-element"), A(/^(ul\.opts:nth-of-type\(1\) > )?li\.opt:nth-of-type\(4\) > .+$/, "unexpected-element")], { body: (b) => b.replace(opt("Farm stay", 6), opt("Houseboat", 3) + opt("Farm stay", 6)) }),
  mk("wording", S, "sort note names the wrong order", [A(/div\.results-head(:nth-of-type\(\d+\))? > span(\.muted)?$/, "content")], { body: (b) => b.replace("Sorted by distance", "Sorted by price") }),
  mk("padding", S, "card text padding .875rem 1rem->1.25rem 1.5rem", [A(on("div.stay-body"), "spacing", /padding|spacing/)], { css: ".stay-body{padding:1.25rem 1.5rem}" }),
  mk("size", S, "search bar 4rem->5rem high", [A(on("form.search"), "size", /height/), A(on("form.search"), "spacing", /padding(?!-(left|right|inline))/)], { css: ".search{height:5rem}" }),
];
