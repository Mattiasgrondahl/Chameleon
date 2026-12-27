import { A, mk, on } from "../setkit.js";
import type { BenchPage } from "../pages.js";

/* ------------------------------------------------------------------ podcast player (dark) */

const podcast: BenchPage = {
  id: "c-podcast",
  width: 390,
  height: 844,
  base: `*,*::before,*::after{box-sizing:border-box}
html{font-size:16px}
body,h1,h2,p,ol,ul,figure{margin:0;padding:0}
ol,ul{list-style:none}
button{font:inherit;color:inherit;background:none;border:0;padding:0}
svg{display:block}`,
  css: `:root{--ink:#14121c;--sheet:#211d2e;--raised:#2e2940;--line:#3a3450;--text:#f4f0fa;--soft:#a79fbd;--glow:#ffb454;--rose:#e8607a}
body{min-height:100vh;background:var(--ink);color:var(--text);font-family:Bahnschrift,"DIN Alternate","Franklin Gothic Medium",sans-serif;line-height:1.4}
.player{display:flex;flex-direction:column;min-height:100vh;max-width:27rem;margin:0 auto}
.topbar{display:grid;grid-template-columns:2.5rem 1fr 2.5rem;align-items:center;padding:.75rem 1rem .5rem}
.topbar button{display:grid;place-items:center;height:2.5rem}
.source{text-align:center;font-size:.875rem;line-height:1.3}
.source small{display:block;color:var(--soft);font-size:.75rem}
.cover{width:15rem;aspect-ratio:1;margin:.5rem auto 0;border-radius:1.5rem;overflow:hidden;background:#2b4a63}
.cover svg{width:100%;height:100%}
.now{display:flex;align-items:center;gap:1rem;margin-top:1.25rem;padding:0 1.5rem}
.now hgroup{flex:1;min-width:0}
.now h1{font-size:1.375rem;font-weight:600;line-height:1.2}
.now p{margin-top:.25rem;color:var(--soft);font-size:.875rem}
.save{flex:none;display:grid;place-items:center;width:2.75rem;height:2.75rem;border:1px solid var(--line);border-radius:50%;color:var(--glow)}
.scrub{margin-top:1.25rem;padding:0 1.5rem}
.rail{height:.375rem;border-radius:1rem;background:var(--raised)}
.rail i{display:block;position:relative;width:42%;height:100%;border-radius:inherit;background:var(--glow)}
.rail i::after{content:"";position:absolute;right:-.4375rem;top:-.25rem;width:.875rem;height:.875rem;border-radius:50%;background:var(--text)}
.times{display:flex;justify-content:space-between;margin-top:.5rem;color:var(--soft);font-size:.75rem;font-variant-numeric:tabular-nums}
.transport{display:flex;justify-content:center;align-items:center;gap:1.75rem;margin-top:.5rem}
.transport button{display:grid;place-items:center;min-width:2rem;height:2rem;font-size:.9375rem}
.transport .play{width:4rem;height:4rem;border-radius:50%;background:var(--glow);color:var(--ink)}
.tools{display:flex;justify-content:center;gap:.5rem;margin-top:1rem}
.tools a{display:flex;align-items:center;gap:.375rem;padding:.375rem .875rem;border-radius:.625rem;background:var(--raised);font-size:.8125rem}
.queue{flex:1;margin-top:1.25rem;padding:1rem 1.25rem 0;border-radius:1.5rem 1.5rem 0 0;background:var(--sheet)}
.queue header{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:.625rem}
.queue h2{font-size:1rem;font-weight:600}
.queue header a{color:var(--glow);font-size:.8125rem}
.queue li{display:grid;grid-template-columns:2.75rem minmax(0,1fr) auto;column-gap:.75rem;align-items:center;padding:.5rem 0}
.queue li + li{border-top:1px solid var(--line)}
.art{aspect-ratio:1;border-radius:.5rem;background:var(--rose)}
.art.sea{background:linear-gradient(160deg,#3f8f9b 55%,#1f5261 55%)}
.art.sand{background:linear-gradient(20deg,#c98b4b 40%,#ecd2a0 40%)}
.queue h3{margin:0;overflow:hidden;font-size:.9375rem;font-weight:400;line-height:1.3;text-overflow:ellipsis;white-space:nowrap}
.queue li p{color:var(--soft);font-size:.75rem}
.queue time{color:var(--soft);font-size:.8125rem}`,
  body: `<main class="player">
<header class="topbar">
<button aria-label="Close player"><svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 8l6 6 6-6"/></svg></button>
<p class="source"><small>Playing from your list</small>Late Evening Walks</p>
<button aria-label="More"><svg width="22" height="22" viewBox="0 0 22 22" fill="currentColor"><circle cx="4" cy="11" r="2"/><circle cx="11" cy="11" r="2"/><circle cx="18" cy="11" r="2"/></svg></button>
</header>
<figure class="cover"><svg viewBox="0 0 240 240" role="img" aria-label="Lighthouse at dusk"><rect width="240" height="240" fill="#2b4a63"/><circle cx="172" cy="78" r="34" fill="#ffb454"/><path d="M0 168q60-22 120 0t120 0v72H0z" fill="#16303f"/><path d="M74 176l9-96h22l9 96z" fill="#f4e9dc"/><path d="M80 112h28l2 20H78z" fill="#e8607a"/><path d="M80 80l14-18 14 18z" fill="#14121c"/></svg></figure>
<section class="now">
<hgroup><h1>The Lighthouse That Moved Twice in One Winter</h1><p>Small Coast Stories, episode 48</p></hgroup>
<button class="save" aria-label="Save episode"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 3h10v14l-5-4-5 4z"/></svg></button>
</section>
<section class="scrub" aria-label="Progress"><div class="rail"><i></i></div><div class="times"><span>18:42</span><span>-25:50</span></div></section>
<div class="transport">
<button class="rate">1.2x</button>
<button class="back" aria-label="Back 15 seconds"><svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 8a9 9 0 1 1-3 7M8 3v6h6"/></svg></button>
<button class="play" aria-label="Pause"><svg width="26" height="26" viewBox="0 0 26 26" fill="currentColor"><path d="M6 4h5v18H6zM15 4h5v18h-5z"/></svg></button>
<button class="ahead" aria-label="Ahead 30 seconds"><svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 8a9 9 0 1 0 3 7M20 3v6h-6"/></svg></button>
<button class="sleep" aria-label="Sleep timer"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 14A8 8 0 0 1 10 5a8 8 0 1 0 9 9z"/></svg></button>
</div>
<nav class="tools"><a>Transcript</a><a>Chapters</a><a>Share</a></nav>
<section class="queue">
<header><h2>Up next</h2><a>Edit queue</a></header>
<ol>
<li><div class="art sea"></div><div><h3>Ferries, Fog and a Missing Bell</h3><p>Small Coast Stories</p></div><time>38 min</time></li>
<li><div class="art"></div><div><h3>Why Tomatoes Taste of Summer</h3><p>The Slow Pantry</p></div><time>24 min</time></li>
<li><div class="art sand"></div><div><h3>A Map Drawn From Memory</h3><p>Paper Roads</p></div><time>51 min</time></li>
</ol>
</section>
</main>`,
};

/* ------------------------------------------------------------------ food order (light) */

const order: BenchPage = {
  id: "c-order",
  width: 390,
  height: 844,
  base: `*{box-sizing:border-box;margin:0;padding:0}
body{background:#faf6ee;color:#26302a;font:15px/1.4 "Segoe UI",system-ui,-apple-system,Roboto,sans-serif}
table{border-collapse:collapse;border-spacing:0}
button{font:inherit;border:none;cursor:pointer}`,
  css: `/* utilities */
.flex{display:flex}.col{flex-direction:column}.items-center{align-items:center}.between{justify-content:space-between}.grow{flex:1 1 0;min-width:0}
.muted{color:#6d766f}.small{font-size:13px}.bold{font-weight:600}.mt-16{margin-top:16px}
/* page */
.screen{min-height:844px;max-width:430px;margin-left:auto;margin-right:auto}
.head{height:56px;padding:0 16px;border-bottom:1px solid #e6dfd0;background:#fff}
.head__title{margin-left:12px;font:700 19px/1.2 "Palatino Linotype",Palatino,Georgia,serif}
.head__link{color:#1d6b48;font-size:14px;font-weight:600}
.content{width:100%;padding:14px 16px 0}
.drop{display:grid;grid-template-columns:1.6fr 1fr;border:1px solid #e0d8c6;border-radius:14px;background:#fff}
.drop__cell{padding:10px 14px}
.drop__cell + .drop__cell{border-left:1px solid #e0d8c6}
.drop__label{font-size:12px;color:#6d766f}
.sec-title{margin-bottom:6px;font:700 17px/1.3 "Palatino Linotype",Palatino,Georgia,serif}
.line{display:flex;align-items:center;padding:8px 0;border-bottom:1px dashed #d9cfba}
.line__pic{flex:none;width:52px;height:52px;margin-right:12px;border-radius:10px}
.line__opts{display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:1}
.qty{margin:0 14px 0 10px;border:1px solid #cfc6b2;border-radius:99px;background:#fff}
.qty button{width:26px;height:26px;background:transparent;color:#1d6b48;font-weight:600}
.price{width:3.4em;text-align:right;font-variant-numeric:tabular-nums}
.extras{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:10px}
.extra{overflow:hidden;border-radius:10px;background:#fff;box-shadow:0 1px 3px rgba(70,55,20,.16)}
.extra__pic{aspect-ratio:2/1}
.extra__text{padding:6px 8px 8px;font-size:13px;line-height:1.3}
.tips{display:flex;flex-wrap:wrap;gap:8px}
.tip{padding:5px 13px;border:1px solid #cfc6b2;border-radius:99px;background:#fff;font-size:14px}
.tip--on{border-color:#1d6b48;background:#e3f0e6;color:#1d6b48}
.sums{width:100%;margin-top:14px;font-size:14px}
.sums th{padding:3px 0;font-weight:400;text-align:left}
.sums td{padding:3px 0;text-align:right}
.paybar{position:sticky;bottom:0;margin-top:auto;padding:12px 16px 16px;border-top:1px solid #e6dfd0;background:#fff}
.paybar__sum{font-size:20px;font-weight:700;line-height:1.2}
.paybar__go{width:58%;height:50px;border-radius:12px;background:#1d6b48;color:#fff;font-size:16px;font-weight:600}
.p-soup{background:radial-gradient(circle,#d9572f 0 42%,#f6e6cf 43% 60%,#e9d9bb 61%)}
.p-rice{background:radial-gradient(circle,#f4d58a 0 40%,#7a9a55 41% 58%,#dfe6cd 59%)}
.p-bread{background:linear-gradient(135deg,#c98d4a 50%,#eccf9d 50%)}
.p-tea{background:linear-gradient(#b8652a 60%,#f0d3a8 60%)}
.p-cake{background:linear-gradient(#f3dfe0 45%,#a34b56 45%)}
.p-dip{background:linear-gradient(90deg,#a9bf72 50%,#d9e2b4 50%)}`,
  body: `<div class="screen flex col">
<div class="head flex items-center"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#26302a" stroke-width="2"><path d="M12 4l-6 6 6 6"/></svg><h1 class="head__title grow">Fennel &amp; Rye Kitchen</h1><a class="head__link">Add dishes</a></div>
<div class="content">
<div class="drop">
<div class="drop__cell"><div class="drop__label">Deliver to</div><div class="bold">18 Alder Court, Flat 3</div></div>
<div class="drop__cell"><div class="drop__label">Arrives</div><div class="bold">25-35 min</div></div>
</div>
<h2 class="sec-title mt-16">Your order</h2>
<div class="line"><div class="line__pic p-soup"></div><div class="grow"><div class="bold">Roast tomato soup</div><div class="line__opts muted small">Large, no cream</div></div><div class="qty flex items-center"><button>-</button><span>1</span><button>+</button></div><div class="price">$8.50</div></div>
<div class="line"><div class="line__pic p-rice"></div><div class="grow"><div class="bold">Herb rice bowl</div><div class="line__opts muted small">Chickpeas, lemon</div></div><div class="qty flex items-center"><button>-</button><span>2</span><button>+</button></div><div class="price">$23.00</div></div>
<div class="line"><div class="line__pic p-bread"></div><div class="grow"><div class="bold">Rye flatbread</div><div class="line__opts muted small">Sea salt, warm</div></div><div class="qty flex items-center"><button>-</button><span>1</span><button>+</button></div><div class="price">$4.25</div></div>
<h2 class="sec-title mt-16">Goes well with</h2>
<div class="extras">
<div class="extra"><div class="extra__pic p-tea"></div><div class="extra__text">Iced black tea<div class="muted">$3.20</div></div></div>
<div class="extra"><div class="extra__pic p-cake"></div><div class="extra__text">Plum cake<div class="muted">$5.00</div></div></div>
<div class="extra"><div class="extra__pic p-dip"></div><div class="extra__text">Green dip<div class="muted">$2.75</div></div></div>
</div>
<h2 class="sec-title mt-16">Tip your courier</h2>
<div class="tips"><span class="tip">None</span><span class="tip">$2</span><span class="tip tip--on">$3</span><span class="tip">$5</span><span class="tip">$8</span><span class="tip">Other</span></div>
<table class="sums"><tbody>
<tr><th>Subtotal</th><td>$35.75</td></tr>
<tr><th>Delivery</th><td>$2.90</td></tr>
<tr><th>Courier tip</th><td>$3.00</td></tr>
</tbody></table>
</div>
<div class="paybar flex items-center between"><div><div class="muted small">Total</div><div class="paybar__sum">$41.65</div></div><button class="paybar__go">Place order</button></div>
</div>`,
};

export const PAGES: Record<string, BenchPage> = { [podcast.id]: podcast, [order.id]: order };

const P = podcast.id;
const O = order.id;

export const SCENARIOS = [
  mk("width", P, "cover width 240->208", [A(on("figure.cover"), "size", /width|height|size/)], { css: ".cover{width:13rem}" }),
  mk("track", P, "queue row first column 44->60", [
    A(on("li"), ["size", "spacing"], /columns|track|template/),
    A(/(^|[ >])div\.art[^ >]*(:nth-of-type\(\d+\))?$/, "size", /width|height|size/),
  ], { css: ".queue li{grid-template-columns:3.75rem minmax(0,1fr) auto}" }),
  mk("gap", P, "transport gap 28->16", [
    A(on("div.transport"), "spacing", /gap|margin|spacing/),
    A(/(^|[ >])button\.(rate|back|play|ahead|sleep)[^ >]*$/, "spacing", /gap|margin|spacing/),
  ], { css: ".transport{gap:1rem}" }),
  mk("margin", P, "scrubber top margin 20->36", [
    A(on("section.scrub"), ["spacing", "position"], /margin|gap|spacing|top|^y$|position/),
    A(on("section.now"), "spacing", /margin|gap|spacing|padding(-bottom|-block.*)?$/),
    A(on("div.rail"), "spacing", /margin|gap|spacing/),
  ], { css: ".scrub{margin-top:2.25rem}" }),
  mk("padding", P, "queue sheet side padding 20->32", [A(on("section.queue"), "spacing", /padding|spacing/)], { css: ".queue{padding-left:2rem;padding-right:2rem}" }),
  mk("type", P, "episode title line height 1.2->1.5", [A(on("h1"), "typography", /line/)], { css: ".now h1{line-height:1.5}" }),
  mk("colour", P, "tool chips background too light", [A(/^(nav\.tools > )?a:nth-of-type\(\d+\)$/, "color", /background/)], { css: ".tools a{background:#4a4070}" }),
  mk("missing", P, "chapters chip missing", [
    A(on("nav.tools"), "missing-element"),
    A(/^(nav\.tools > )?a:nth-of-type\(\d+\)$/, "missing-element"),
  ], { body: (b) => b.replace("<a>Chapters</a>", "") }),
  mk("align", P, "source line left aligned", [A(on("p.source"), ["typography", "position"], /align|position|^x$|left/)], { css: ".source{text-align:left}" }),

  mk("padding", O, "tip pill side padding 13->20, row wraps", [
    A(/(^|[ >])span\.tip[^ >]*$/, "spacing", /padding|spacing/),
    A(/(^|[ >])span\.tip[^ >]*$/, "size", /width|size/),
  ], { css: ".tips .tip{padding-left:20px;padding-right:20px}" }),
  mk("track", O, "delivery card columns 1.6fr 1fr -> 1fr 1fr", [
    A(on("div.drop"), ["size", "spacing"], /columns|track|template/),
    A(on("div.drop__cell"), "size", /width|size|column/),
  ], { css: ".drop{grid-template-columns:1fr 1fr}" }),
  mk("type", O, "section titles 17->22", [A(/(^|[ >])h2[^ >]*$/, "typography", /size|^font$/)], { css: ".content .sec-title{font-size:22px}" }),
  mk("colour", O, "place order button wrong green", [A(on("button.paybar__go"), "color", /background/)], { css: ".paybar__go{background:#3f9a5f}" }),
  mk("radius", O, "delivery card radius 14->4", [A(on("div.drop"), "border-radius")], { css: ".drop{border-radius:4px}" }),
  mk("extra", O, "extra bag fee row", [
    A(/tr:nth-of-type\(3\)( > (th|td)[^ >]*)?$/, "unexpected-element"),
    A(/(^|[ >])(table\.sums|tbody)$/, "unexpected-element"),
  ], { body: (b) => b.replace("<tr><th>Courier tip", "<tr><th>Bag fee</th><td>$0.35</td></tr>\n<tr><th>Courier tip") }),
  mk("wording", O, "button says Continue", [A(on("button.paybar__go"), "content")], { body: (b) => b.replace(">Place order<", ">Continue<") }),
  mk("size", O, "dish pictures 52->64", [A(/(^|[ >])div\.line__pic[^ >]*$/, "size", /width|height|size/)], { css: ".line .line__pic{width:64px;height:64px}" }),
  mk("gap", O, "extras gap 10->22", [
    A(on("div.extras"), "spacing", /gap|margin|spacing/),
    A(on("div.extra"), "spacing", /gap|margin|spacing/),
  ], { css: ".extras{gap:22px}" }),
];
