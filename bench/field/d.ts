// Two pages: an orchard irrigation landing page and a radio station settings screen.
import { A, mk, on } from "../setkit.js";
import type { BenchPage } from "../pages.js";

/* ------------------------------------------------------------------ landing page: BEM, custom properties, rem, grid */

const landing: BenchPage = {
  id: "d-orchard-landing",
  width: 1440,
  height: 1100,
  base: `
*,*::before,*::after{box-sizing:border-box}
:root{--ink:#12312f;--ink-soft:#4b6562;--mist:#dcebe7;--paper:#fbfdfc;--rule:#c3d5d1;--water:#1f7a99;--clay:#c9561f;--wrap:73rem;--head:Bahnschrift,"DIN Alternate","Arial Narrow",sans-serif}
body{margin:0;background:var(--paper);color:var(--ink);font:400 1rem/1.5 "Segoe UI",Roboto,"Helvetica Neue",sans-serif}
h1,h2,h3,p,ul,figure{margin:0;padding:0}
ul{list-style:none}
a{color:inherit;text-decoration:none}
svg{display:block}`,
  css: `
.wrap{max-width:var(--wrap);margin-inline:auto}
.site-header{border-bottom:1px solid var(--rule);background:var(--paper)}
.site-header__row{display:flex;align-items:center;gap:2.5rem;height:4rem}
.brand{display:flex;align-items:center;gap:.5rem;font:600 1.25rem/1 var(--head)}
.brand svg{width:1.625rem;height:1.625rem;color:var(--water)}
.site-nav{display:flex;gap:1.75rem;font-size:.9375rem;color:var(--ink-soft)}
.site-nav [aria-current]{color:var(--ink);font-weight:600}
.site-header__actions{display:flex;align-items:center;gap:1.25rem;margin-left:auto;font-size:.9375rem}
.btn{display:inline-flex;align-items:center;padding:.6875rem 1.25rem;border:1.5px solid var(--ink);border-radius:3px;font-weight:600;line-height:1.375rem}
.btn--small{padding:.375rem .875rem}
.btn--primary{background:var(--clay);border-color:var(--clay);color:#fff}
.hero{background:var(--mist);padding:3.25rem 0 3.5rem}
.hero__grid{display:grid;grid-template-columns:minmax(0,1fr) 29rem;column-gap:5rem;align-items:center}
.hero__kicker{color:var(--water);font-weight:600;font-size:.9375rem;margin-bottom:.75rem}
.hero h1{font:600 3.5rem/1.08 var(--head);letter-spacing:-.01em;margin-bottom:1.25rem}
.hero__lede{font-size:1.125rem;line-height:1.6;color:var(--ink-soft);max-width:34rem;margin-bottom:1.75rem}
.hero__cta{display:flex;flex-wrap:wrap;gap:.75rem;margin-bottom:.875rem}
.hero__note{font-size:.875rem;color:var(--ink-soft)}
.preview{background:#fff;border:1.5px solid var(--ink);border-radius:3px;box-shadow:8px 8px 0 #b4d0c9}
.preview__top{display:flex;justify-content:space-between;align-items:center;padding:.875rem 1.125rem;border-bottom:1px solid var(--rule)}
.preview__top strong{font:600 1.0625rem/1.3 var(--head)}
.preview__tag{background:#fbe5d8;color:#8d3a12;font-size:.8125rem;font-weight:600;padding:.125rem .5rem;border-radius:2px}
.preview__chart{width:100%;aspect-ratio:3/1;padding:.75rem 1.125rem 0}
.preview__zones{padding:.5rem 1.125rem .875rem}
.preview__zones li{display:grid;grid-template-columns:6.5rem 1fr 3.5rem;gap:.75rem;align-items:center;padding:.3125rem 0;font-size:.875rem}
.preview__zones b{text-align:right;font-weight:600}
.meter{height:.5rem;background:var(--mist);border-radius:2px}
.meter i{display:block;height:100%;background:var(--water);border-radius:2px}
.growers{border-bottom:1px solid var(--rule)}
.growers__row{display:flex;justify-content:space-between;align-items:center;height:5rem;color:var(--ink-soft)}
.growers__row li{display:flex;align-items:center;gap:.5rem;font:600 1.0625rem/1 var(--head)}
.growers__row svg{width:1.375rem;height:1.375rem}
.features{padding:2.75rem 0 2.5rem}
.section-head{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:1.75rem}
.section-head h2{font:600 1.875rem/1.2 var(--head)}
.section-head a{color:var(--water);font-weight:600;font-size:.9375rem}
.feature-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:1.5rem}
.feature{border-top:3px solid var(--ink);padding-top:1rem}
.feature svg{width:1.75rem;height:1.75rem;color:var(--water);margin-bottom:.625rem}
.feature h3{font:600 1.1875rem/1.3 var(--head);margin-bottom:.25rem}
.feature p{font-size:.9375rem;color:var(--ink-soft);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.plans{background:var(--ink);color:#e9f3f0;padding:1.75rem 0}
.plans__grid{display:grid;grid-template-columns:1.2fr 1fr 1fr;gap:1.25rem;align-items:center}
.plans__copy h2{font:600 1.625rem/1.2 var(--head);margin-bottom:.375rem}
.plans__copy p{color:#a9c4be;font-size:.9375rem;max-width:22rem}
.plan{display:flex;justify-content:space-between;align-items:center;border:1px solid #3d605c;border-radius:3px;padding:1rem 1.25rem}
.plan h3{font:600 1.0625rem/1.4 var(--head)}
.plan p{font-size:.875rem;color:#a9c4be}
.plan__price{font:600 1.75rem/1 var(--head)}
.plan--pick{background:#e9f3f0;border-color:#e9f3f0;color:var(--ink)}
.plan--pick p{color:var(--ink-soft)}
.site-footer{display:flex;align-items:center;gap:1.5rem;height:3.5rem;font-size:.875rem;color:var(--ink-soft)}
.site-footer span{margin-right:auto}`,
  body: `
<header class="site-header"><div class="wrap site-header__row">
  <a class="brand" href="#"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M2 8c4-5 7 5 11 0s6-3 9-1M2 16c4-5 7 5 11 0s6-3 9-1"/></svg>Rillwise</a>
  <nav class="site-nav"><a href="#" aria-current="page">Product</a><a href="#">Growers</a><a href="#">Pricing</a><a href="#">Field notes</a></nav>
  <div class="site-header__actions"><a href="#">Log in</a><a class="btn btn--small" href="#">Start free</a></div>
</div></header>
<main>
<section class="hero"><div class="wrap hero__grid">
  <div class="hero__copy">
    <p class="hero__kicker">Irrigation planning for small orchards</p>
    <h1>Water the block, not the whole hill</h1>
    <p class="hero__lede">Rillwise reads your soil probes and the week's forecast, then tells you which valves to open, for how long, and which days to leave alone.</p>
    <div class="hero__cta"><a class="btn btn--primary" href="#">Plan your first block</a><a class="btn btn--ghost" href="#">See a sample season</a></div>
    <p class="hero__note">Free for one block. Works with the probes you own.</p>
  </div>
  <figure class="preview">
    <div class="preview__top"><strong>Block 4, late pears</strong><span class="preview__tag">Skip Thursday</span></div>
    <svg class="preview__chart" viewBox="0 0 420 120" preserveAspectRatio="none"><path d="M0 30H420M0 70H420M0 110H420" stroke="#dcebe7" stroke-width="1.5"/><path d="M0 40L60 58L120 76L180 34L240 50L300 70L360 26L420 44V110H0Z" fill="#d3e8ef"/><path d="M0 40L60 58L120 76L180 34L240 50L300 70L360 26L420 44" fill="none" stroke="#1f7a99" stroke-width="3"/></svg>
    <ul class="preview__zones">
      <li><span>Upper row</span><span class="meter"><i style="width:72%"></i></span><b>41 min</b></li>
      <li><span>Creek side</span><span class="meter"><i style="width:38%"></i></span><b>22 min</b></li>
      <li><span>New grafts</span><span class="meter"><i style="width:54%"></i></span><b>30 min</b></li>
    </ul>
  </figure>
</div></section>
<section class="growers"><ul class="wrap growers__row">
  <li><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="14" r="8"/><path d="M11 7c0-4 3-6 6-6 0 4-3 6-6 6"/></svg>Hollin Farm</li>
  <li><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l10 18H2z"/></svg>Stonepeak Cider</li>
  <li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><circle cx="12" cy="12" r="9"/><path d="M12 3v18"/></svg>Two Gates</li>
  <li><svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 4h7v7H4zM13 13h7v7h-7zM13 4h7v7h-7z"/></svg>Marrow &amp; Pip</li>
  <li><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c6 5 8 14 0 20C4 16 6 7 12 2"/></svg>Fennick Orchards</li>
  <li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M3 18L9 6l4 8 3-5 5 9"/></svg>High Tarn Co-op</li>
</ul></section>
<section class="wrap features">
  <div class="section-head"><h2>Built around the way a day in the orchard runs</h2><a href="#">All features</a></div>
  <div class="feature-grid">
    <article class="feature"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3c5 6 6 9 6 12a6 6 0 0 1-12 0c0-3 1-6 6-12z"/></svg><h3>Probe readings</h3><p>Moisture at three depths, checked every hour and drawn per block.</p></article>
    <article class="feature"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16"/><path d="M3 10h18M8 2v5M16 2v5"/></svg><h3>Valve calendar</h3><p>A week of start times you can print, text to the crew or change by hand.</p></article>
    <article class="feature"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 15a4 4 0 1 1 1-8 6 6 0 0 1 11 2 3 3 0 0 1 0 6zM8 19v2M12 19v2M16 19v2"/></svg><h3>Rain holds</h3><p>Runs pause when enough rain is due and pick up again when it misses.</p></article>
    <article class="feature"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 21V9M10 21V4M16 21v-8M22 21H2"/></svg><h3>Season report</h3><p>Litres per tree and per tonne, ready for your water licence renewal.</p></article>
  </div>
</section>
<section class="plans"><div class="wrap plans__grid">
  <div class="plans__copy"><h2>Priced by the block</h2><p>Pay for the months you irrigate. Winter is free on every plan.</p></div>
  <div class="plan"><div><h3>Smallholding</h3><p>Up to 6 blocks</p></div><span class="plan__price">$18</span></div>
  <div class="plan plan--pick"><div><h3>Working orchard</h3><p>Up to 40 blocks, crew logins</p></div><span class="plan__price">$54</span></div>
</div></section>
</main>
<footer class="wrap site-footer"><span>Made in a packing shed, not a boardroom.</span><a href="#">Privacy</a><a href="#">Terms</a><a href="#">Contact</a></footer>`,
};

/* ------------------------------------------------------------------ settings screen: utilities, semantic tags, em, flex with margins */

const settings: BenchPage = {
  id: "d-station-settings",
  width: 834,
  height: 1112,
  base: `
*{box-sizing:border-box;margin:0;padding:0}
body{background:#16181f;color:#e4e6ee;font-family:Tahoma,Verdana,"DejaVu Sans",sans-serif;font-size:14px;line-height:1.4}
button,input,select{font:inherit;color:inherit}
ul{list-style:none}
table{border-collapse:collapse;width:100%}
a{color:inherit;text-decoration:none}`,
  css: `
.row{display:flex;align-items:center}
.grow{flex:1 1 0;min-width:0}
.muted{color:#979cb0}
.small{font-size:12px}
.nowrap{white-space:nowrap}
#top{height:52px;padding:0 20px;background:#1d2029;border-bottom:1px solid #2e3240}
#top .dot{width:10px;height:10px;border-radius:50%;background:#ff6f61;margin-right:10px}
#top b{font-size:15px}
#top .crumb{margin-left:10px}
#top .face{width:30px;height:30px;border-radius:50%;background:#465b8c;text-align:center;line-height:30px;font-size:12px;font-weight:bold}
#shell{display:flex;align-items:flex-start;min-height:calc(100vh - 52px)}
aside{width:196px;flex:none;padding:22px 12px}
aside h2{font-size:12px;font-weight:normal;padding:0 10px;margin-bottom:8px}
aside a{display:flex;align-items:center;padding:8px 10px;border-radius:8px;color:#b6bacb}
aside a+a{margin-top:2px}
aside a svg{width:16px;height:16px;margin-right:10px;flex:none}
aside a.on{background:#2a2f3f;color:#fff}
main{flex:1;min-width:0;align-self:stretch;display:flex;flex-direction:column;border-left:1px solid #2e3240;padding:22px 24px 0}
main>h1{font-size:22px;line-height:1.3;font-weight:bold}
main>h1+p{margin-bottom:18px}
.panel{background:#1d2029;border:1px solid #2e3240;border-radius:12px;padding:16px 18px}
.panel+.panel{margin-top:16px}
.panel>h2{font-size:15px;line-height:20px;margin-bottom:12px}
.art{width:56px;height:56px;border-radius:10px;flex:none;margin-right:14px;background:#2b3a5e}
.field{display:grid;grid-template-columns:10em minmax(0,1fr);align-items:center;margin-top:10px}
.field label{color:#b6bacb;padding-right:1em}
.field input,.field select{width:100%;height:34px;padding:0 10px;background:#14161c;border:1px solid #3a3f51;border-radius:7px;appearance:none}
.switches{margin:0 -18px -6px}
.switches li{display:flex;align-items:center;padding:9px 18px;border-top:1px solid #2e3240}
.switches .hint{font-size:12px;line-height:1.35;color:#979cb0;max-width:32em}
.sw{width:38px;height:22px;border-radius:11px;background:#434960;flex:none;padding:3px}
.sw::before{content:"";display:block;width:16px;height:16px;border-radius:50%;background:#fff}
.sw.yes{background:#4f8df5}
.sw.yes::before{margin-left:16px}
th{font-size:12px;font-weight:normal;color:#979cb0;text-align:left;padding-bottom:6px}
td{border-top:1px solid #2e3240;padding:7px 0}
th:last-child,td:last-child{text-align:right}
.btn{height:32px;padding:0 14px;border-radius:7px;border:1px solid #3a3f51;background:#2a2f3f;white-space:nowrap}
.btn.go{background:#4f8df5;border-color:#4f8df5;color:#0d1424;font-weight:bold}
.btn.red{background:transparent;border-color:#a4434a;color:#ff9a9a}
.panel.danger{border-color:#6b3238;background:#231c23}
#save{position:sticky;bottom:0;display:flex;justify-content:space-between;column-gap:16px;align-items:center;margin:auto -24px 0;padding:11px 24px;background:#1d2029;border-top:1px solid #2e3240}
#save .btn+.btn{margin-left:8px}`,
  body: `
<header id="top" class="row"><span class="dot"></span><b>Harbour 88</b><span class="crumb muted grow">Station settings</span><span class="face">IN</span></header>
<div id="shell">
<aside><h2 class="muted">Settings</h2><nav>
  <a href="#" class="on"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M8 7v7M5 14h6M4 10a5 5 0 1 1 8 0"/></svg>Station</a>
  <a href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="8" cy="5" r="3"/><path d="M2 14c1-5 11-5 12 0"/></svg>Presenters</a>
  <a href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 3h12v11H2zM2 7h12"/></svg>Show schedule</a>
  <a href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 8h2l2-5 3 10 2-5h3"/></svg>Streams</a>
  <a href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 4h12M2 8h12M2 12h7"/></svg>Playout logs</a>
  <a href="#"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 4h12v8H2zM2 7h12"/></svg>Billing</a>
</nav></aside>
<main>
  <h1>Station</h1>
  <p class="muted">How Harbour 88 appears to listeners and presenters.</p>
  <section class="panel" id="profile">
    <h2>Profile</h2>
    <div class="row"><svg class="art" viewBox="0 0 56 56"><circle cx="28" cy="28" r="17" fill="none" stroke="#ffb199" stroke-width="4"/><circle cx="28" cy="28" r="6" fill="#ff6f61"/></svg><div class="grow"><div>Cover art</div><div class="muted small">Square PNG or JPG, at least 1200 px.</div></div><button class="btn">Replace</button></div>
    <div class="field"><label>Station name</label><input value="Harbour 88"></div>
    <div class="field"><label>Studio time zone</label><select><option>Lisbon (UTC+0)</option></select></div>
    <div class="field"><label>Contact email</label><input value="studio@harbour88.example"></div>
  </section>
  <section class="panel" id="alerts">
    <h2>Alerts</h2>
    <ul class="switches">
      <li><div class="grow"><div>Dead air</div><p class="hint">Call the duty engineer after 20 seconds of silence on the main stream.</p></div><span class="sw yes"></span></li>
      <li><div class="grow"><div>Late presenter</div><p class="hint">Message the studio group when nobody has checked in ten minutes before a live show.</p></div><span class="sw yes"></span></li>
      <li><div class="grow"><div>Listener peaks</div><p class="hint">Send a note when a show passes its best audience of the last month.</p></div><span class="sw"></span></li>
    </ul>
  </section>
  <section class="panel" id="desks">
    <h2>Signed-in desks</h2>
    <table><thead><tr><th>Desk</th><th>Place</th><th>Last used</th></tr></thead><tbody>
      <tr><td>Studio A console</td><td class="muted">Quay Street</td><td>On air now</td></tr>
      <tr><td>Newsroom laptop</td><td class="muted">Quay Street</td><td>Today, 08:12</td></tr>
      <tr><td>Outside broadcast kit</td><td class="muted">Market Hall</td><td>Saturday</td></tr>
    </tbody></table>
  </section>
  <section class="panel danger" id="danger">
    <h2>Danger zone</h2>
    <div class="row"><div class="grow"><div>Close this station</div><p class="muted small">Streams stop at once. Recordings are kept for 30 days.</p></div><button class="btn red">Close station</button></div>
  </section>
  <footer id="save"><span class="muted">3 unsaved changes</span><div class="nowrap"><button class="btn">Discard</button><button class="btn go">Save changes</button></div></footer>
</main>
</div>`,
};

export const PAGES: Record<string, BenchPage> = { [landing.id]: landing, [settings.id]: settings };

const L = landing.id;
const S = settings.id;

/** Swap one piece of markup, and fail loudly when it is no longer in the page. */
const swap = (from: string, to: string) => (b: string): string => {
  if (b.split(from).length !== 2) throw new Error(`expected exactly one: ${from}`);
  return b.replace(from, () => to);
};
const cut = (from: string, end: string) => (b: string): string => {
  const i = b.indexOf(from);
  const j = b.indexOf(end, i);
  if (i < 0 || j < 0) throw new Error(`not found: ${from}`);
  return b.slice(0, i) + b.slice(j + end.length);
};

/** Any of the settings panels (each has an id, so that is how it is addressed). */
const PANEL = /#(profile|alerts|desks|danger)$/;

/** Space named on the lower, upper, vertical or horizontal side of an element (a side that is not named is fine). */
const BELOW = /(margin|padding)(?!-(top|left|right|inline))|gap|spacing/;
const VERTICAL = /(margin|padding)(?!-(left|right|inline))|spacing/;
const HORIZONTAL = /(margin|padding)(?!-(top|bottom|block))/;

export const SCENARIOS = [
  // --- landing page
  mk("width", L, "page wrapper max-width 73rem->70.5rem", [
    A(/\.wrap(\.[\w-]+)*(:nth-of-type\(\d+\))?$/, "size", /width/),
    A(/\.wrap(\.[\w-]+)*(:nth-of-type\(\d+\))?$/, "spacing", HORIZONTAL),
  ], { css: ":root{--wrap:70.5rem}" }),
  mk("track", L, "hero preview column 29rem->26.5rem", [
    A(/\.hero__grid$/, ["size", "spacing", "position"], /column(?!-gap)|track|template/),
    A(on("figure.preview"), "size", /width|column|track|size/),
  ], { css: ".hero__grid{grid-template-columns:minmax(0,1fr) 26.5rem}" }),
  mk("gap", L, "feature grid gap 24->40", [
    A(on("div.feature-grid"), "spacing", /gap|margin|spacing/),
    A(on("article.feature"), "spacing", /margin(?!-(top|bottom|block))|gap|spacing/),
  ], { css: ".feature-grid{gap:2.5rem}" }),
  mk("type", L, "hero headline 56px->50px", [
    A(/(^|[ >])h1$/, "typography", /size|^font$/),
  ], { css: ".hero h1{font-size:3.125rem}" }),
  mk("margin", L, "feature heading margin-bottom 28->16", [
    A(on("div.section-head"), "spacing", BELOW),
    A(/div\.section-head(:nth-of-type\(\d+\))? > h2$/, "spacing", /(margin|padding)(?!-(top|left|right|inline))/),
    A(on("div.feature-grid"), "spacing", /(margin|padding)(?!-(bottom|left|right|inline))|spacing/),
    A(on("article.feature"), "spacing", /margin(?!-(bottom|left|right|inline))/),
    A(/section\.wrap\.features(:nth-of-type\(\d+\))?$/, "spacing", /gap/),
  ], { css: ".section-head{margin-bottom:1rem}" }),
  mk("missing", L, "third grower logo missing", [
    A(/\.growers__row$/, ["missing-element"]),
    A(/\.growers__row > li:nth-of-type\([23]\)$/, "missing-element"),
  ], { body: cut('<li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><circle cx="12" cy="12" r="9"/>', "</li>") }),
  mk("wording", L, "second hero button says View demo", [
    A(on("a.btn.btn--ghost"), "content"),
  ], { body: swap(">See a sample season<", ">View demo<") }),
  mk("padding", L, "hero padding-bottom 56->32", [
    A(on("section.hero"), "spacing", /padding(?!-(top|left|right|inline))|spacing/),
    A(on("section.hero"), "size", /height/),
    A(/\.hero__grid$/, "spacing", /(margin|padding)(?!-(top|left|right|inline))/),
  ], { css: ".hero{padding-bottom:2rem}" }),
  mk("colour", L, "recommended plan card has the wrong background", [
    A(/div\.plan\.plan--pick(:nth-of-type\(\d+\))?$/, "color", /background|fill/),
  ], { css: ".plan--pick{background:#bcd9d1}" }),

  // --- settings screen
  mk("width", S, "sidebar width 196->224", [
    A(/(^|[ >])aside$/, "size", /width|basis|flex/),
    A(/#shell$/, ["size", "spacing", "position"], /column(?!-gap)|track|template/),
  ], { css: "aside{width:224px}" }),
  mk("track", S, "form label column 10em->7em", [
    A(on("div.field"), ["size", "spacing", "position"], /column(?!-gap)|track|template/),
    A(/div\.field(:nth-of-type\(\d+\))? > label$/, "size", /width|column|track|size/),
  ], { css: ".field{grid-template-columns:7em minmax(0,1fr)}" }),
  mk("size", S, "cover art 56->72", [
    A(/svg\.art$/, "size"),
  ], { css: ".art{width:72px;height:72px}" }),
  mk("padding", S, "alert rows vertical padding 9->14", [
    A(/^((#alerts > )?ul\.switches > )?li(:nth-of-type\(\d+\))?$/, "spacing", /padding(?!-(left|right|inline))|spacing/),
    A(/(^|[ >])li(:nth-of-type\(\d+\))? > div\.grow$/, "spacing", VERTICAL),
  ], { css: ".switches li{padding-top:14px;padding-bottom:14px}" }),
  mk("type", S, "alert hint line-height 1.35->1.7", [
    A(/p\.hint$/, "typography", /line|leading/),
  ], { css: ".switches .hint{line-height:1.7}" }),
  mk("margin", S, "space between panels 16->24", [
    A(PANEL, ["spacing", "position"], /margin(?!-(left|right|inline))|gap|spacing/),
    A(/(^|[ >])main$/, "spacing", /gap|margin|spacing/),
  ], { css: ".panel+.panel{margin-top:24px}" }),
  mk("extra", S, "one desk too many in the table", [
    A(/(^|[ >])(table|tbody)$/, "unexpected-element"),
    A(/^(tbody > )?tr:nth-of-type\(3\)( > td(\.muted)?(:nth-of-type\(\d+\))?)?$/, "unexpected-element"),
  ], { body: swap("<tr><td>Outside broadcast kit", '<tr><td>Studio B console</td><td class="muted">Quay Street</td><td>Yesterday</td></tr><tr><td>Outside broadcast kit') }),
  mk("radius", S, "panel corners 12->4", [
    A(PANEL, "border-radius"),
  ], { css: ".panel{border-radius:4px}" }),
  mk("align", S, "save bar buttons no longer pushed right", [
    A(/(footer)?#save$/, ["position", "spacing"], /justify|align|gap|spacing|position/),
    A(on("div.nowrap"), ["position", "spacing"]),
    A(/#save > span\.muted$/, ["position", "spacing", "size"], /margin-(right|inline)|flex|grow/),
  ], { css: "#save{justify-content:flex-start}" }),
];
