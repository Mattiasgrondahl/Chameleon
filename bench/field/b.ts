/** Two pages: a booking analytics overview (1440x900) and a documentation article (1280x800). */
import { A, mk, on } from "../setkit.js";
import type { BenchPage } from "../pages.js";

// ---------------------------------------------------------------- analytics overview

const crossingsCss = `
:root{--ink:#17261f;--soft:#5d6d64;--line:#d9e0d8;--paper:#fff;--pine:#1f5c46;--pine-tint:#e3efe8;--rust:#b4472a}
.topbar{position:sticky;top:0;display:flex;align-items:center;gap:36px;height:60px;padding:0 32px;background:var(--ink);color:#e8efe9}
.topbar__logo{display:flex;align-items:center;gap:10px;font-size:16px;font-weight:700}
.topbar__nav{display:flex;gap:4px}
.topbar__nav a{padding:7px 14px;border-radius:4px;font-size:14px;color:#b4c4ba}
.topbar__nav a.is-active{background:#2b4035;color:#fff}
.topbar__user{margin-left:auto;display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:#d8b45a;color:#3a2c08;font-size:12px;font-weight:700}
.page{max-width:1240px;margin:0 auto;padding:28px 0}
.page__head{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:20px}
.page__head h1{margin:0;font-size:26px;line-height:32px;font-weight:650;letter-spacing:-.01em}
.page__head p{margin:4px 0 0;font-size:14px;line-height:20px;color:var(--soft)}
.btn{border:0;border-radius:4px;padding:10px 18px;font:600 14px/20px inherit;font-family:inherit;color:#fff;background:var(--pine)}
.filters{display:flex;align-items:center;gap:10px;padding:12px 16px;margin-bottom:20px;border:1px solid var(--line);border-radius:6px;background:var(--paper)}
.filters__label{margin-right:6px;font-size:13px;font-weight:600;color:var(--soft)}
.chip{display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border:1px solid var(--line);border-radius:4px;background:#f7f9f6;font:13px/18px inherit;font-family:inherit;color:var(--ink)}
.chip.is-on{border-color:var(--pine);background:var(--pine-tint);color:var(--pine);font-weight:600}
.filters__reset{margin-left:auto;font-size:13px;color:var(--pine);text-decoration:underline;text-underline-offset:3px}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-bottom:20px}
.kpi{padding:16px 20px 18px;border:1px solid var(--line);border-top:3px solid var(--pine);border-radius:6px;background:var(--paper)}
.kpi h2{margin:0;font-size:13px;line-height:18px;font-weight:500;color:var(--soft)}
.kpi strong{display:block;margin:6px 0 4px;font-size:28px;line-height:1.25;font-weight:650;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.kpi__delta{margin:0;font-size:13px;line-height:18px;color:var(--pine)}
.kpi__delta--down{color:var(--rust)}
.split{display:grid;grid-template-columns:minmax(0,1fr) 460px;gap:20px;align-items:start}
.panel{border:1px solid var(--line);border-radius:6px;background:var(--paper)}
.panel__head{display:flex;align-items:baseline;justify-content:space-between;padding:16px 20px 12px;border-bottom:1px solid var(--line)}
.panel__head h2{margin:0;font-size:16px;line-height:22px;font-weight:650}
.panel__head span,.panel__head a{font-size:13px;color:var(--soft)}
.bars{display:flex;align-items:stretch;gap:22px;height:248px;margin:24px 24px 0;padding:0;list-style:none}
.bars li{flex:1;display:flex;flex-direction:column;justify-content:flex-end;font-size:12px;line-height:28px;text-align:center;color:var(--soft)}
.bars i{display:block;height:calc(var(--v)*1%);border-radius:3px 3px 0 0;background:#8fb8a3}
.bars .now i{background:var(--pine)}
.panel__note{margin:12px 24px 0;padding:12px 0 16px;border-top:1px dashed var(--line);font-size:13px;line-height:20px;color:var(--soft)}
.routes{width:100%;border-collapse:collapse;font-size:14px}
.routes th{padding:10px 20px;text-align:left;font-size:12px;font-weight:600;color:var(--soft);background:#f7f9f6}
.routes td{padding:0 20px;height:48px;border-top:1px solid #e9eee8}
.routes .num{text-align:right;font-variant-numeric:tabular-nums}
`;

const chevron = `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 3.5l3 3 3-3"/></svg>`;
const kpi = (title: string, value: string, delta: string, down = false) =>
  `<article class="kpi"><h2>${title}</h2><strong>${value}</strong><p class="kpi__delta${down ? " kpi__delta--down" : ""}">${delta}</p></article>`;
const week = (label: string, v: number, now = false) => `<li${now ? ' class="now"' : ""}><i style="--v:${v}"></i>${label}</li>`;
const route = (name: string, trips: string, fill: string) => `<tr><td>${name}</td><td class="num">${trips}</td><td class="num">${fill}</td></tr>`;
const vesselChip = `<button class="chip">Any vessel ${chevron}</button>`;

const crossings: BenchPage = {
  id: "b-crossings",
  base: `*{box-sizing:border-box}body{margin:0;background:#eff2ec;font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif;color:#17261f}a{color:inherit;text-decoration:none}`,
  width: 1440,
  height: 900,
  css: crossingsCss,
  body: `<header class="topbar"><a class="topbar__logo"><svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="#d8b45a" stroke-width="2"><path d="M3 12h16l-3 6H6zM11 3v9M11 4l5 5h-5"/></svg>Crossings</a><nav class="topbar__nav"><a class="is-active">Overview</a><a>Routes</a><a>Vessels</a><a>Passengers</a></nav><span class="topbar__user">MO</span></header>
<main class="page">
<div class="page__head"><div class="page__title"><h1>Booking overview</h1><p>All harbours, 3 March to 27 April</p></div><button class="btn">Export report</button></div>
<section class="filters"><span class="filters__label">Filter by</span><button class="chip is-on">Last 8 weeks ${chevron}</button>${vesselChip}<button class="chip">All ticket types ${chevron}</button><button class="chip">Foot and car ${chevron}</button><a class="filters__reset">Reset filters</a></section>
<section class="kpis">${kpi("Tickets sold", "48,210", "6.4% more than prior period")}${kpi("Revenue", "€912,480", "9.1% more than prior period")}${kpi("Average fare", "€18.93", "2.5% more than prior period")}${kpi("Cancelled sailings", "17", "5 more than prior period", true)}</section>
<div class="split">
<section class="panel panel--chart"><header class="panel__head"><h2>Revenue by week</h2><span>Thousand euros</span></header><ol class="bars">${week("W10", 46)}${week("W11", 52)}${week("W12", 49)}${week("W13", 61)}${week("W14", 58)}${week("W15", 72)}${week("W16", 80)}${week("W17", 88, true)}</ol><p class="panel__note">Week 17 includes the spring holiday timetable with four extra evening sailings.</p></section>
<section class="panel panel--routes"><header class="panel__head"><h2>Busiest routes</h2><a>See all</a></header><table class="routes"><thead><tr><th>Route</th><th class="num">Trips</th><th class="num">Seats filled</th></tr></thead><tbody>${route("North Quay to Skerry", "412", "87%")}${route("Skerry to Lowen", "356", "81%")}${route("Lowen to Holm Point", "298", "74%")}${route("North Quay to Holm Point", "264", "69%")}${route("Marsh Pier to Skerry", "190", "58%")}</tbody></table></section>
</div>
</main>`,
};

// ---------------------------------------------------------------- documentation article

const docsCss = `
.site-header{position:sticky;top:0;z-index:2;min-height:3.5rem;display:flex;align-items:center;border-bottom:1px solid #e4e1ee;background:#fff}
.wrap{width:92%;max-width:75rem;margin-inline:auto}
.row{display:flex;align-items:center}
.gap-2{gap:.5rem}
.gap-6{gap:1.5rem}
.push{margin-left:auto}
.text-sm{font-size:.875rem;line-height:1.25rem}
.text-xs{font-size:.75rem;line-height:1rem}
.muted{color:#6b6580}
.strong{font-weight:600}
.wordmark{font-family:Georgia,"Times New Roman",serif;font-size:1.25rem;font-weight:700;color:#3b2a86}
.search{width:15rem;padding:.4rem .75rem;border:1px solid #d6d1e6;border-radius:999px;background:#faf9fd}
.layout{display:flex;align-items:flex-start}
.sidebar{flex:0 0 14rem;padding-block:1.75rem;padding-right:1.5rem}
.sidebar h3{margin:0 0 .5rem;font-size:.75rem;line-height:1rem;letter-spacing:.06em;text-transform:uppercase;color:#6b6580}
.sidebar ul{margin:0 0 1.5rem;padding:0;list-style:none}
.sidebar li a{display:block;margin-inline:-.625rem 0;padding:.375rem .625rem;border-radius:.5rem;font-size:.9rem;line-height:1.3rem}
.sidebar li a[aria-current]{background:#ece8fb;color:#3b2a86;font-weight:600}
.doc{flex:1 1 0;min-width:0;max-width:43rem;padding:1.75rem 2.5rem;border-left:1px solid #e4e1ee}
.doc h1{margin:.5rem 0 .75rem;font:700 2.125rem/1.2 Georgia,"Times New Roman",serif}
.doc h2{margin:2rem 0 .5rem;font:700 1.375rem/1.3 Georgia,"Times New Roman",serif}
.doc p{margin:0 0 1rem;font-size:1rem;line-height:1.6}
.doc p code{padding:.1em .35em;border-radius:.3em;background:#f1eff8;font-size:.875em}
code,pre{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace}
.codeblock{margin:0 0 1.25rem;border-radius:.75rem;overflow:hidden;background:#1d1733;color:#e6e1f7}
.codeblock figcaption{padding:.5rem 1.125rem;border-bottom:1px solid #372e57;font-size:.75rem;line-height:1.25rem;color:#a99fd0}
.codeblock pre{margin:0;padding:.875rem 1.125rem;font-size:.8125rem;line-height:1.375rem}
.codeblock b{font-weight:400;color:#f3b27a}
.codeblock em{font-style:normal;color:#9fdcb4}
.callout{display:flex;align-items:flex-start;gap:.75rem;margin:0 0 1rem;padding:.875rem 1rem;border-left:4px solid #6a4fd0;background:#f3f0fd}
.callout svg{flex:none;width:1.25rem;height:1.25rem;color:#6a4fd0}
.callout p{margin:0;font-size:.9rem;line-height:1.35rem}
.callout--warn{border-color:#d08a1c;background:#fdf5e4}
.callout--warn svg{color:#b06f0c}
.toc{flex:0 0 13rem;margin-left:auto;padding-top:2.25rem}
.toc ol{margin:.75rem 0 1.25rem;padding:0;list-style:none;border-left:2px solid #e4e1ee}
.toc li{padding:.25rem 0 .25rem .875rem;font-size:.85rem;line-height:1.25rem;color:#6b6580}
.toc li.here{margin-left:-2px;border-left:2px solid #6a4fd0;color:#3b2a86}
`;

const queue: BenchPage = {
  id: "b-queuedocs",
  base: `*,*::before,*::after{box-sizing:border-box}html{font-size:16px}body{margin:0;background:#fff;color:#241f38;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif}a{color:inherit;text-decoration:none}`,
  width: 1280,
  height: 800,
  css: docsCss,
  body: `<header class="site-header"><div class="wrap row gap-6"><a class="wordmark">lamplight docs</a><nav class="row gap-6 text-sm"><a class="strong">Guides</a><a class="muted">Reference</a><a class="muted">Changelog</a></nav><div class="search push text-sm muted">Search the docs</div></div></header>
<div class="wrap layout">
<aside class="sidebar"><h3>Get started</h3><ul><li><a>Install the worker</a></li><li><a>Send a first job</a></li><li><a>Project layout</a></li></ul><h3>Running jobs</h3><ul><li><a>Schedules</a></li><li><a aria-current="page">Retries and backoff</a></li><li><a>Timeouts</a></li><li><a>Dead letters</a></li></ul><h3>Operate</h3><ul><li><a>Metrics</a></li><li><a>Scaling workers</a></li></ul></aside>
<main class="doc"><div class="row gap-2 text-xs muted"><span>Guides</span><span>/</span><span>Running jobs</span></div>
<h1>Retries and backoff</h1>
<p class="lede">A job that throws is put back on the queue and tried again after a delay. Set how many attempts it gets, and how long to wait between them, with the <code>retry</code> option.</p>
<div class="callout"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="8"/><path d="M10 9v5M10 5.5v1"/></svg><p>Every job has three attempts by default. You only need this page to change that number or the delay.</p></div>
<h2>Set a retry policy</h2>
<p>Pass the policy when you define the job. The delay doubles after each failed attempt until it reaches the ceiling.</p>
<figure class="codeblock"><figcaption>jobs/send-invoice.ts</figcaption><pre>export const sendInvoice = <b>job</b>(<em>"send-invoice"</em>, {
  retry: { attempts: <b>5</b>, delay: <em>"10s"</em>, ceiling: <em>"5m"</em> },
  run: async ({ invoiceId }) =&gt; mail(invoiceId),
});</pre></figure>
<div class="callout callout--warn"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 2.5l8 14.5H2zM10 8v4M10 13.5v1.5"/></svg><p>Write jobs so that running them twice is harmless. An attempt can fail after its work is done.</p></div>
<h2>Stop retrying early</h2>
<p>Throw a <code>GiveUp</code> error when another attempt cannot help, such as a deleted invoice.</p>
</main>
<aside class="toc"><div class="text-sm strong">On this page</div><ol><li class="here">Set a retry policy</li><li>Stop retrying early</li><li>Watch failed attempts</li><li>Default values</li></ol><a class="text-sm muted">Edit this page</a></aside>
</div>`,
};

export const PAGES: Record<string, BenchPage> = { [crossings.id]: crossings, [queue.id]: queue };

// ---------------------------------------------------------------- mistakes

const X = crossings.id;
const Q = queue.id;
const kpiValue = /article\.kpi(:nth-of-type\(\d+\))? > strong$/;
// The missing chip's own place: the chip before it, the second chip, or a chip without a position.
const vesselSpot = /(^|[ >])button\.chip(\.is-on:nth-of-type\(1\)|:nth-of-type\(2\))?$/;
// The first sidebar list and the row added to it.
const firstList = /(^|[ >])ul:nth-of-type\(1\)$/;
const addedRow = /(^|[ >])ul:nth-of-type\(1\) > li:nth-of-type\(3\)( > a)?$/;
const articleText = /^(main\.doc > )?p(\.lede)?:nth-of-type\(\d+\)$/;
const articleHeading = /^(main\.doc > )?h2:nth-of-type\(\d+\)$/;
// Both headings follow a callout, and its bottom margin collapses with the heading's top margin.
const calloutBox = on("div.callout", "div.callout.callout--warn");
// The icon or the shape drawn in it.
const calloutIcon = /(div\.callout[^ ]* > svg( > (path|circle))?|^circle)$/;
const tocRow = /(^|[ >])ol > li:nth-of-type\(3\)$/;

export const SCENARIOS = [
  mk("width", X, "page max-width 1240->1200", [A(on("main.page"), "size", /width/), A(on("main.page"), "spacing", /^padding(-left|-right|-inline.*)?$/)], { css: ".page{max-width:1200px}" }),
  mk("track", X, "routes column 460->420", [A(on("div.split"), ["size", "spacing"], /column|track|grid/), A(on("section.panel.panel--routes"), "size", /width|column|track/)], { css: ".split{grid-template-columns:760px 420px}" }),
  mk("gap", X, "kpi gap 16->28", [A(on("section.kpis"), "spacing", /gap|spacing|margin/), A(on("article.kpi"), ["spacing", "position"], /gap|spacing|margin/)], { css: ".kpis{gap:28px}" }),
  mk("padding", X, "filter bar vertical padding 12->20", [A(on("section.filters"), "spacing", /padding/), A(on("section.filters"), "size", /height/)], { css: ".filters{padding-block:20px}" }),
  mk("type", X, "kpi value 28->34", [A(kpiValue, "typography", /size/)], { css: ".kpi strong{font-size:34px}" }),
  mk("align", X, "number columns left aligned", [A(on("td.num", "th.num"), "position"), A(on("td.num", "th.num"), ["typography", "spacing"], /align/)], { css: ".routes .num{text-align:left}" }),
  mk("missing", X, "vessel filter missing", [A(on("section.filters"), "missing-element"), A(vesselSpot, "missing-element")], { body: (b) => b.replace(vesselChip, "") }),
  mk("colour", X, "export button dark ink instead of pine", [A(on("button.btn"), "color", /background/)], { css: ".btn{background:var(--ink)}" }),
  mk("size", X, "bar chart height 248->216", [A(on("ol.bars"), "size", /height/)], { css: ".bars{height:216px}" }),

  mk("size", Q, "header height 56->72", [A(on("header.site-header"), "size", /height/), A(on("header.site-header"), "spacing", /padding/)], { css: ".site-header{min-height:4.5rem}" }),
  mk("width", Q, "sidebar 224->256", [A(on("aside.sidebar"), "size", /width|basis|flex/)], { css: ".sidebar{flex-basis:16rem}" }),
  mk("extra", Q, "extra sidebar link", [A(addedRow, "unexpected-element"), A(firstList, "unexpected-element")], { body: (b) => b.replace("<li><a>Send a first job</a></li>", "<li><a>Send a first job</a></li><li><a>Local development</a></li>") }),
  mk("type", Q, "article line-height 1.6->1.85", [A(articleText, "typography", /line|leading|height/)], { css: ".doc > p{line-height:1.85}" }),
  mk("margin", Q, "h2 margin-top 32->48", [A(articleHeading, "spacing", /^(margin|padding)(-top|-block(-start)?)?$|gap|spacing/), A(articleHeading, "position"), A(calloutBox, "spacing", /^margin(-bottom|-block(-end)?)?$|gap|spacing/)], { css: ".doc h2{margin-top:3rem}" }),
  mk("padding", Q, "code padding 14/18->24/28", [A(on("pre"), "spacing", /padding|margin/)], { css: ".codeblock pre{padding:1.5rem 1.75rem}" }),
  mk("size", Q, "callout icon 20->28", [A(calloutIcon, "size", /width|height|size/)], { css: ".callout svg{width:1.75rem;height:1.75rem}" }),
  mk("radius", Q, "code block radius 12->4", [A(on("figure.codeblock"), "border-radius")], { css: ".codeblock{border-radius:.25rem}" }),
  mk("wording", Q, "on-this-page entry wording", [A(tocRow, "content")], { body: (b) => b.replace("<li>Watch failed attempts</li>", "<li>Inspect failed jobs</li>") }),
];
