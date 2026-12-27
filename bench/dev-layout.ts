/** Extra development probes only. No scored application is reused here. */
import { pathToFileURL } from "node:url";
import { inspectFixture } from "./dev.js";
import { closeSharedBrowser } from "../src/capture.js";

const blurb = "Select a recording to edit its start and end points. Zoom into the waveform for a precise selection and use the space key to listen to the result before saving your changes.";
const editor = "<main><aside>Library<br>My recordings</aside><section><header>Track editor</header><p>"+blurb+"</p><footer>Save selection</footer></section></main>";
const tracks = "main{margin:38px;display:grid;grid-template-columns:196px 1fr;gap:32px}aside{background:#e8eaf7;padding:15px}header{font-weight:bold}p{margin:12px 0}";
const nested = "<main><section><div><header>Now playing</header><p>"+blurb+"</p><footer>Return to library</footer></div></section></main>";
const frame = "main{max-width:620px;margin:40px auto}section{padding:18px}header,footer{padding:9px;background:#dce7ed}p{margin:18px 0}";
const tags = (items: string[]) => "<main>"+items.map(t=>"<span>"+t+"</span>").join("")+"</main><footer>Choose a category</footer>";
const all = ["Strings","Flute","Percussion","Voice","Keys","Bass","Brass","Woodwind","Organ"];
const wrap = "main{display:flex;flex-wrap:wrap;width:396px;gap:12px;margin:28px}span{padding:9px;background:#cbeeee;border-radius:8px}footer{margin:28px}";
const prose = "main{width:326px;margin:26px}p{font:17px/23.5px Georgia;padding:12px 18px;background:#e6eeff}footer{margin-top:14px}";
const list = "main{display:grid;gap:8px;margin:30px;width:342px}span{padding:6px;background:#eef3ec}";
const reduced = all.filter(t=>t!=="Percussion");
const cards = ["Strings","Brass","Keys"].map(t=>"<article><h3>"+t+"</h3><p>"+blurb.slice(0,70)+"</p></article>").join("");
const words = (list: string[], tag: string) => list.map(t=>"<"+tag+">"+t+"</"+tag+">").join("");
const tagRow = {css:".tags{display:flex;gap:8px;margin:40px}span{padding:4px 10px;background:#f0e6d8;border-radius:10px;font-size:14px}",html:"<div class=\"tags\">"+words(["Mill","Hill","Kiln","Well","Lily","Quill"],"span")+"</div>"};
const pillRows = {css:".pills{display:flex;flex-wrap:wrap;gap:12px;width:520px;margin:24px}a{padding:8px 11px;background:#dfe9f7;border-radius:16px}",html:"<nav class=\"pills\">"+words(["Ivy","Willow","Lilac","Fern","Iris","Holly","Lily","Juniper","Wild"],"a")+"</nav>"};
const thinText = {css:".bar{display:flex;align-items:center;gap:14px;margin:30px}b{padding:6px 10px;background:#2b3c57;color:#fff}em{font-style:normal}",html:"<div class=\"bar\"><b>Home</b><em>Will</em><em>Mill</em><em>Hill</em></div>"};
const treeRow = {css:".tags{display:flex;flex-wrap:wrap;gap:8px 12px;width:360px;margin:40px;padding:12px;list-style:none;background:#f6f3ec}li{padding:4px 10px;border:1px solid #8a7a5a;border-radius:4px}",html:"<ul class=\"tags\">"+words(["Oak","Birch","Hazel","Rowan","Willow","Alder","Ash","Elm","Yew","Larch"],"li")+"</ul>"};
const ports = ["Harbour","Ferry","Island","Pier","Lantern","Dusk","Walkers","Wall","Tide"];
const portList = (items: string[]) => "<div class=\"chips\">"+words(items,"span")+"</div>";
const portRow = {css:".chips{display:flex;flex-wrap:wrap;gap:10px;width:430px;margin:30px}span{padding:6px 12px;background:#e3eef0;border-radius:12px}",html:portList(ports)};
const portCard = {css:".card{width:460px;margin:24px;padding:16px;border:1px solid #9ab;background:#fbfbf8}h2{font-size:20px;margin-bottom:12px}.set{display:flex;flex-wrap:wrap;gap:8px}a{padding:5px 12px;background:#24516a;color:#fff;border-radius:6px}.note{margin-top:14px}footer{margin:24px;padding:12px;background:#e8e2f3}",html:"<div class=\"card\"><h2>Pick a harbour</h2><div class=\"set\">"+words(ports,"a")+"</div><p class=\"note\">You can change this later.</p></div><footer>Ferries run until midnight.</footer>"};
export const layouts = {
  // A changed gap that moves items to another row: the same items, wrapped at other places.
  reflowTight: {...treeRow,change:".tags{gap:8px 3px}"},
  reflowWide: {...treeRow,change:".tags{column-gap:26px}"},
  reflowBoth: {...treeRow,change:".tags{gap:20px}"},
  reflowChips: {...portRow,change:".chips{gap:34px}"},
  reflowColumn: {...portRow,change:".chips{column-gap:30px}"},
  reflowUp: {...portRow,change:".chips{gap:2px}"},
  reflowColour: {...portRow,change:".chips{gap:34px}span:nth-of-type(8){background:#f3c9a4}"},
  // Two rows further apart inside a card: the card is taller and the footer below it moves along.
  reflowCard: {...portCard,change:".set{gap:20px}"},
  // Not a gap: a narrower box, wider items, a swapped order, and an item that is really missing.
  reflowNarrow: {...portRow,change:".chips{width:360px}"},
  reflowPad: {...portRow,change:"span{padding:6px 18px}"},
  reflowOrder: {...portRow,current:portList(["Lantern",...ports.filter(t=>t!=="Lantern")])},
  reflowMissing: {...portRow,current:"<style>.chips{gap:34px}</style>"+portList(ports.filter(t=>t!=="Dusk"))},
  // Items sized by their content: more padding pushes the later ones along, as a changed gap does.
  tagPad: {...tagRow,change:"span{padding:4px 14px}"},
  tagPadLess: {...tagRow,change:"span{padding:4px 7px}"},
  pillPad: {...pillRows,change:"a{padding:8px 14px}"},
  pillPadTall: {...pillRows,change:"a{padding:11px 14px}"},
  tagGap: {...tagRow,change:".tags{gap:14px}"},
  pillGap: {...pillRows,change:".pills{gap:15px}"},
  // Text of 1px vertical strokes, moved by an odd number of pixels, and the same text really resized.
  thinMoved: {...thinText,change:"b{padding-right:17px}"},
  thinResized: {...thinText,change:"em{font-size:17px}"},
  clear: {css:frame+"header,footer{background:none;display:flex;justify-content:space-between}",html:nested.replace("Now playing","<b>Now</b><span>Listen</span>").replace("Return to library","<b>Back</b><span>Library</span>"),change:"main{max-width:518px}"},
  pane: {css:tracks+"section{padding:10px;background:#d1ede9}",html:editor,change:"main{gap:16px}"},
  paneEnd: {css:tracks+"section{padding:10px;background:#d1ede9}main{grid-template-columns:1fr 196px}aside{grid-column:2;grid-row:1}",html:editor,change:"main{gap:46px}"},
  shift: {css:tracks,html:editor,change:"section{transform:translateX(12px)}"},
  split: {css:tracks,html:editor,change:"main{gap:12px}"},
  fixedRight: {css:tracks+"main{grid-template-columns:1fr 196px}aside{grid-column:2;grid-row:1}",html:editor,change:"main{gap:58px}"},
  rail: {css:tracks,html:editor,change:"main{grid-template-columns:226px 1fr}"},
  limit: {css:frame,html:nested,change:"main{max-width:518px}"},
  left: {css:frame+"main{margin:40px}",html:nested,change:"main{width:528px}"},
  line: {css:prose,html:nested,change:"p{line-height:30.5px}"},
  lineInt: {css:prose,html:nested,change:"p{line-height:30px}"},
  // A smaller fractional pitch: 16.1 - 1.5 is not exactly 14.6 in floating point.
  lineFine: {css:prose.replace("17px/23.5px","13px/14.6px"),html:nested,change:"p{line-height:16.1px}"},
  // Width owners whose children only follow: fr tracks, space-between, a text column, a sidebar.
  frWrap: {css:".wrap{max-width:780px;margin:30px auto;display:grid;grid-template-columns:repeat(3,1fr);gap:20px}article{background:#eef2f8;padding:14px}h3{margin:0 0 6px}",html:"<div class=\"wrap\">"+cards+"</div>",change:".wrap{max-width:700px}"},
  ends: {css:"header{max-width:760px;margin:24px auto;display:flex;justify-content:space-between}nav a{margin-left:18px}b{font-size:20px}section{max-width:760px;margin:0 auto;background:#eef3ea;padding:20px}",html:"<header><b>Harbour</b><nav><a>Times</a><a>Fares</a><a>Contact</a></nav></header><section><p>"+blurb+"</p></section>",change:"header{max-width:680px}"},
  tracks: {css:".page{max-width:820px;margin:20px auto;display:grid;grid-template-columns:2fr 1fr;gap:24px}.main{background:#eef2f8;padding:16px}.side{background:#f6efe4;padding:16px}",html:"<div class=\"page\"><div class=\"main\"><h2>Timetable</h2><p>"+blurb+"</p></div><div class=\"side\"><h3>Notes</h3><p>Zoom in first</p></div></div>",change:".page{max-width:720px}"},
  // Known miss: a text-only column whose ragged line ends hide how far its right edge moved.
  band: {css:"section{background:#eaf1f7;padding:24px 0}.col{max-width:520px;margin:0 auto}p{margin:0 0 12px}",html:"<section><div class=\"col\"><h2>About</h2><p>"+blurb+"</p><p>"+blurb+"</p></div></section>",change:".col{max-width:440px}"},
  sidebar: {css:".app{display:flex;margin:20px}aside{width:240px;background:#26344c;color:#fff;padding:16px;height:300px}.body{flex:1;padding:16px}.body p{background:#f1f4f9;padding:10px}",html:"<div class=\"app\"><aside>Menu</aside><div class=\"body\"><h2>Inbox</h2><p>"+blurb+"</p></div></div>",change:"aside{width:200px}"},
  railRight: {css:".app{display:grid;grid-template-columns:1fr 220px;gap:20px;margin:20px}.main{background:#f1f4f9;padding:14px}aside{background:#26344c;color:#fff;padding:14px}",html:"<div class=\"app\"><div class=\"main\"><h2>Departures</h2><p>"+blurb+"</p></div><aside><h3>Alerts</h3><p>None today</p></aside></div>",change:".app{grid-template-columns:1fr 260px}"},
  sheet: {css:".sheet{max-width:720px;margin:30px auto;padding:20px;background:#f7f5ef}.row{display:flex;justify-content:space-between;padding:8px 0}",html:"<div class=\"sheet\"><h2>Invoice</h2><div class=\"row\"><span>Design</span><span>420.00</span></div><div class=\"row\"><span>Hosting</span><span>36.00</span></div></div>",change:".sheet{max-width:640px}"},
  chipGap: {css:wrap.replace("width:396px","width:430px").replace("gap:12px","gap:10px"),html:tags(all),change:"main{gap:22px}"},
  extra: {css:wrap,html:tags(reduced),current:tags(all)},
  missing: {css:wrap,html:tags(all),current:tags(reduced)},
  wrapGap: {css:wrap,html:tags(all),change:"main{gap:18px}"},
  repaint: {css:wrap,html:tags(all),current:tags(all.map(t=>t==="Percussion"?"Drums":t))},
  listMissing: {css:list,html:tags(all),current:tags(reduced)},
  listGap: {css:list,html:tags(all),change:"main{gap:14px}"},
  dual: {css:tracks,html:editor,change:"main{gap:12px}header{color:#c40018}"},
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    for (const [k,v] of Object.entries(layouts)) {
      if (process.argv.length > 2 && !process.argv.slice(2).includes(k)) continue;
      const {findings} = await inspectFixture(v);
      console.log(k, findings.filter(f=>f.severity!=="low").map(f=>[f.element,f.property??f.category,f.expected,f.actual].join(" ")).join(" | "));
    }
  } finally { await closeSharedBrowser(); }
}
