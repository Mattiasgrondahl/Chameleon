/** Frozen application split. Never import these layouts into development fixtures. */
import { A, mk, noiseFor, on, page } from "./setkit.js";
import type { Scenario } from "./scenarios.js";

const tide = page("seal-tides", `
body{background:#082c3c;color:#dbf8ed}main{max-width:780px;margin:60px auto}
header{letter-spacing:4px;color:#85e4d3}section{display:grid;grid-template-columns:180px 1fr;gap:46px;margin:32px 0}
strong{font:56px Georgia}p{font:18px/28px Georgia;margin:0}
.time{border-top:1px solid #639398;padding:14px;display:flex;justify-content:space-between}
`, `<main class="almanac"><header>HARBOUR / TIDAL OUTLOOK</header><section class="level"><strong>3.64 m</strong><p class="notice">The outer pier is under water from noon until early afternoon. Use the high path around the cove for a clear view of the returning boats.</p></section><div class="turns">${["04:12 Low","10:31 High","16:55 Low","23:08 High"].map(x=>`<div class="time">${x}</div>`).join("")}</div></main>`);

const ceramic = page("seal-kiln", `
body{background:#fff6e8;color:#4a2010}article{width:860px;margin:40px auto}
h1{font:48px Georgia} .rack{display:flex;gap:18px;flex-wrap:wrap}
.swatch{width:186px;background:#edd0af;padding:12px;border-radius:14px}i{display:block;height:105px;background:#873921;margin-bottom:12px}
`, `<article class="catalog"><h1 class="name">Field glaze archive</h1><div class="rack">${["Ash","Iron","Quartz","Clay","Salt","Pine","Chalk"].map((x,i)=>`<div class="swatch"><i style="opacity:0.${i+3}"></i>${x}</div>`).join("")}</div></article>`);

const recital = page("seal-recital", `
body{background:white;color:#201747}aside{width:230px;float:left;padding:44px;background:#eeeaff;height:700px}
main{margin-left:280px;padding-top:48px;width:580px}h2{font:36px Georgia;margin:0}
p{font:17px/25px Arial} .act{padding:16px 0;border-bottom:1px dashed #898097;font:21px Georgia}
`, `<aside>STUDIO 09<br>Winter season</aside><main class="program"><h2 class="title">Viola and piano</h2><p class="intro">Join the chamber ensemble in the east atrium for a programme of original arrangements and improvisations. The second half includes an audience request.</p><section class="sequence">${["Prelude","Caprice","Intermezzo","Finale"].map(x=>`<div class="act">${x}</div>`).join("")}</section></main>`);

const trail = page("seal-trail", `
body{background:#e2ebd5}main{padding:56px}h1{font:700 40px Arial}
section{display:flex;gap:28px;align-items:flex-start}details{width:260px;flex:none;background:#2e4933;color:white;padding:22px}
p{font:20px/32px Georgia;margin:0}footer{margin-top:30px;display:flex;gap:14px}span{background:white;padding:10px 20px;border-radius:20px}
`, `<main class="route"><h1 class="summit">West ridge traverse</h1><section class="directions"><details open class="key"><summary>Route notes</summary>12 km / 480 m climb</details><p class="way">Depart from the river bridge and follow the yellow markers into the pine woods. Cross the old stone wall and take the path along the ridge to the lookout.</p></section><footer class="gear"><span>Water</span><span>Compass</span><span>Shell</span><span>Torch</span></footer></main>`);

export const SEALED_PAGES = Object.fromEntries([tide, ceramic, recital, trail].map(p => [p.id, p]));
export const SEALED_SCENARIOS: Scenario[] = [
  mk("width", tide.id, "almanac", [A(on("main.almanac"),"size",/width/)], {css:"main{max-width:712px}"}),
  mk("gap", tide.id, "columns", [A(on("section.level"),"spacing",/gap/)], {css:"section{gap:20px}"}),
  mk("type", tide.id, "leading", [A(on("p.notice"),"typography",/line-height/)], {css:"p{line-height:36px}"}),
  mk("missing", tide.id, "turn", [A(on("div.turns","div.time"),"missing-element")], {body:b=>b.replace('<div class="time">10:31 High</div>',"")}),
  mk("paint", tide.id, "ink", [A(on("header"),"color",/color/)], {css:"header{color:#ffdd66}"}),
  mk("width", ceramic.id, "catalog", [A(on("article.catalog"),"size",/width/)], {css:"article{width:800px}"}),
  mk("gap", ceramic.id, "rack", [A(on("div.rack"),"spacing",/gap/)], {css:".rack{gap:26px}"}),
  mk("extra", ceramic.id, "sample", [A(on("div.rack","div.swatch"),"unexpected-element")], {body:b=>b.replace('<div class="rack">','<div class="rack"><div class="swatch"><i></i>Birch</div>')}),
  mk("type", ceramic.id, "title", [A(on("h1.name"),"typography",/font-size/)], {css:"h1{font-size:38px}"}),
  mk("paint", ceramic.id, "glaze", [A(on("div.swatch"),"color",/background/)], {css:".swatch{background:#f3b787}"}),
  mk("width", recital.id, "program", [A(on("main.program"),"size",/width/)], {css:"main{width:500px}"}),
  mk("type", recital.id, "leading", [A(on("p.intro"),"typography",/line-height/)], {css:"p{line-height:19px}"}),
  mk("extra", recital.id, "encore", [A(on("section.sequence","div.act"),"unexpected-element")], {body:b=>b.replace("</section>",'<div class="act">Encore</div></section>')}),
  mk("missing", recital.id, "piece", [A(on("section.sequence","div.act"),"missing-element")], {body:b=>b.replace('<div class="act">Caprice</div>',"")}),
  mk("type", recital.id, "heading", [A(on("h2.title"),"typography",/font-size/)], {css:"h2{font-size:44px}"}),
  mk("gap", trail.id, "route", [A(on("section.directions"),"spacing",/gap/)], {css:"section{gap:52px}"}),
  mk("type", trail.id, "leading", [A(on("p.way"),"typography",/line-height/)], {css:"p{line-height:25px}"}),
  mk("extra", trail.id, "gear", [A(on("footer.gear","span"),"unexpected-element")], {body:b=>b.replace("</footer>","<span>Hat</span></footer>")}),
  mk("missing", trail.id, "compass", [A(on("footer.gear","span"),"missing-element")], {body:b=>b.replace("<span>Compass</span>","")}),
  mk("padding", trail.id, "inset", [A(on("main.route"),"spacing",/padding/)], {css:"main{padding:32px}"}),
  ...noiseFor(SEALED_PAGES,"noise"),
];
