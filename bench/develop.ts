/**
 * Development set (`npm run bench -- --set dev`), written 2026-12-21.
 *
 * Six page kinds that are in neither the tuning set (bench/pages.ts) nor the held-out set
 * (bench/holdout.ts): an invoice, a gallery, an article, an admin screen, a sign-up screen and an
 * agenda. 36 single mistakes, weighted towards what the held-out set showed the analyser is worst
 * at (a parent's width or max-width, a missing item, an extra item, line height, gap), plus a
 * few of the kinds it already finds, to see that they stay found.
 *
 * This is tuning data: the analyser may be changed until these pass. The answers were written
 * before the first run and say what a correct diagnosis names (the element whose CSS or markup
 * was edited), so they are changed only when an answer is wrong, never to raise a score.
 * Scores on this set say nothing about new pages; bench/validation.ts and the held-out set do.
 */
import type { BenchPage } from "./pages.js";
import type { Scenario } from "./scenarios.js";
import { A, mk, noiseFor, on, page } from "./setkit.js";

const item = (what: string, price: string) => `<div class="item"><span>${what}</span><span>${price}</span></div>`;
const invoice = page(
  "d-invoice",
  ".sheet{max-width:720px;margin:32px auto;background:#fff;border:1px solid #d9dee7;border-radius:10px;padding:32px}" +
    ".top{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:28px}" +
    ".brand{font-size:22px;font-weight:700;color:#1b2a4a}" +
    ".meta{text-align:right;font-size:13px;line-height:20px;color:#55607a}" +
    ".bill{display:flex;gap:40px;margin-bottom:24px}.bill div{flex:1;font-size:14px;line-height:21px}" +
    ".bill b{display:block;font-size:12px;color:#7a849b;text-transform:uppercase;margin-bottom:4px}" +
    ".items{border-top:2px solid #1b2a4a}" +
    ".item{display:flex;justify-content:space-between;padding:12px 0;border-bottom:1px solid #e6e9f0;font-size:14px}" +
    ".item span:last-child{font-weight:700}" +
    ".total{display:flex;justify-content:flex-end;gap:32px;margin-top:16px;font-size:16px;font-weight:700}" +
    ".note{margin:24px 0 0;font-size:13px;line-height:20px;color:#55607a}" +
    ".paid{display:inline-block;background:#dcf5e6;color:#176b3a;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;margin-top:8px}",
  `<div class="sheet"><div class="top"><div><div class="brand">Northwind Studio</div><span class="paid">PAID</span></div><div class="meta">Invoice 2041<br>Issued 3 March<br>Due 17 March</div></div>` +
    `<div class="bill"><div><b>Billed to</b>Harbour Cafe Ltd<br>12 Quay Street<br>Bristol</div><div><b>Project</b>Menu redesign and print files<br>Phase two</div></div>` +
    `<div class="items">${item("Menu layout, four pages", "640.00")}${item("Illustration set", "380.00")}${item("Print preparation", "120.00")}${item("Two rounds of revisions", "90.00")}</div>` +
    `<div class="total"><span>Total</span><span>1,230.00</span></div>` +
    `<p class="note">Payment by bank transfer within fourteen days. Thank you for working with us on this project; the source files are included in the shared folder and stay available for one year.</p></div>`,
);

const tile = (colour: string, name: string, count: string) =>
  `<div class="tile"><div class="ph" style="background:${colour}"></div><div class="cap">${name}<small>${count}</small></div></div>`;
const gallery = page(
  "d-gallery",
  ".wrap{padding:28px 36px}.wrap h1{font-size:26px;margin:0 0 6px}.sub{font-size:14px;color:#5b6577;margin:0 0 18px}" +
    ".chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:22px}" +
    ".chip{font-size:13px;padding:6px 12px;border-radius:999px;background:#e8ecf3;color:#27364f}.chip.on{background:#27364f;color:#fff}" +
    ".grid{display:flex;flex-wrap:wrap;gap:16px}" +
    ".tile{width:216px;background:#fff;border:1px solid #dfe3ea;border-radius:8px;overflow:hidden}.ph{height:120px}" +
    ".cap{padding:10px 12px;font-size:14px;font-weight:700}.cap small{display:block;font-weight:400;color:#6b7486;font-size:12px;margin-top:2px}",
  `<div class="wrap"><h1>Summer collection</h1><p class="sub">Seven albums, updated last weekend</p>` +
    `<div class="chips"><span class="chip on">All</span><span class="chip">Coast</span><span class="chip">Mountains</span><span class="chip">City walks</span><span class="chip">Family</span><span class="chip">Food</span></div>` +
    `<div class="grid">${tile("#9fc3d6", "Harbour at dawn", "24 photos")}${tile("#d9b98c", "Dune path", "18 photos")}${tile("#a8c7a0", "Pine ridge", "31 photos")}${tile("#c7a6c9", "Old town", "12 photos")}${tile("#e0c36f", "Market day", "27 photos")}${tile("#8fb0c9", "Ferry crossing", "9 photos")}${tile("#d39a8a", "Garden lunch", "15 photos")}</div></div>`,
);

const article = page(
  "d-article",
  ".col{max-width:620px;margin:0 auto;padding:40px 0}" +
    ".kicker{font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#a0522d;margin:0 0 10px}" +
    ".col h1{font-size:34px;line-height:40px;margin:0 0 12px}" +
    ".by{display:flex;align-items:center;gap:10px;font-size:13px;color:#5d6675;margin-bottom:24px}" +
    ".av{width:32px;height:32px;border-radius:50%;background:#c9a27e}" +
    ".lead{font-size:18px;line-height:28px;margin:0 0 18px;color:#2a3342}" +
    ".body{font-size:15px;line-height:24px;margin:0 0 16px;color:#38414f}" +
    ".quote{border-left:4px solid #a0522d;background:#fbf3ec;padding:14px 18px;margin:0 0 16px;font-size:16px;line-height:24px;font-style:italic}" +
    ".tags{display:flex;gap:8px;margin-top:8px}.tag{font-size:12px;background:#e3e7ee;border-radius:4px;padding:4px 8px}",
  `<div class="col"><p class="kicker">Field notes</p><h1>What a year of slow mornings taught me about work</h1>` +
    `<div class="by"><div class="av"></div><span>Mara Lindqvist</span><span>6 min read</span></div>` +
    `<p class="lead">I stopped opening my laptop before nine. Nothing fell apart, and a few things I had been putting off for months finally got done.</p>` +
    `<p class="body">The first week felt like skipping school. I walked to the bakery, read on the bench outside and came back with a short list written on the paper bag. The list was always shorter than the one I used to make at my desk.</p>` +
    `<blockquote class="quote">A short list made away from the screen was worth more than a long one made in front of it.</blockquote>` +
    `<p class="body">By spring the habit had a shape. One hard thing before lunch, messages after, and a walk when the afternoon got slow. I still miss days, but I no longer miss whole weeks.</p>` +
    `<div class="tags"><span class="tag">Habits</span><span class="tag">Remote work</span><span class="tag">Writing</span></div></div>`,
);

const stat = (label: string, value: string) => `<div class="stat"><span>${label}</span><b>${value}</b></div>`;
const row = (name: string, state: string) => `<div class="row"><span>${name}</span><em>${state}</em></div>`;
const admin = page(
  "d-admin",
  ".app{display:flex;min-height:700px}.side{width:210px;background:#1f2937;color:#d5dae3;padding:20px 14px}" +
    ".logo{font-weight:700;font-size:17px;color:#fff;margin-bottom:22px}" +
    ".nav a{display:block;padding:9px 10px;border-radius:6px;font-size:14px;color:#d5dae3;text-decoration:none;margin-bottom:4px}.nav a.cur{background:#374151;color:#fff}" +
    ".main{flex:1;padding:26px 30px}.head{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px}.head h1{font-size:22px;margin:0}" +
    ".btn{background:#2f6fed;color:#fff;font-size:13px;font-weight:700;padding:9px 14px;border-radius:6px}" +
    ".stats{display:flex;gap:18px;margin-bottom:22px}.stat{flex:1;background:#fff;border:1px solid #e1e5ec;border-radius:8px;padding:16px}" +
    ".stat span{font-size:12px;color:#687385}.stat b{display:block;font-size:24px;margin-top:6px}" +
    ".panel{background:#fff;border:1px solid #e1e5ec;border-radius:8px;max-width:520px}.panel h2{font-size:15px;margin:0;padding:14px 16px;border-bottom:1px solid #e1e5ec}" +
    ".row{display:flex;justify-content:space-between;padding:12px 16px;font-size:14px;border-bottom:1px solid #eef0f4}.row:last-child{border-bottom:0}.row em{font-style:normal;color:#687385}",
  `<div class="app"><aside class="side"><div class="logo">Fernway</div><nav class="nav"><a class="cur" href="#">Overview</a><a href="#">Bookings</a><a href="#">Guests</a><a href="#">Payouts</a><a href="#">Settings</a></nav></aside>` +
    `<div class="main"><div class="head"><h1>Overview</h1><span class="btn">New booking</span></div>` +
    `<div class="stats">${stat("Nights booked", "148")}${stat("Occupancy", "82%")}${stat("Open requests", "7")}</div>` +
    `<div class="panel"><h2>Arrivals today</h2>${row("Cabin 3, Okafor family", "Checked in")}${row("Loft, D. Marchetti", "After 4pm")}${row("Cabin 1, Sato", "Key at desk")}${row("Garden room, Lindholm", "Late arrival")}</div></div></div>`,
);

const field = (label: string, value: string) => `<div class="f"><label>${label}</label><div class="in">${value}</div></div>`;
const signup = page(
  "d-signup",
  ".split{display:flex;height:700px}.promo{width:380px;background:#243b6b;color:#fff;padding:48px 36px}" +
    ".promo h2{font-size:28px;line-height:34px;margin:0 0 14px}.promo p{font-size:15px;line-height:23px;margin:0 0 20px;color:#d5def0}" +
    ".promo ul{margin:0;padding:0;list-style:none}.promo li{font-size:14px;padding:8px 0;border-top:1px solid #3b5489}" +
    ".form{flex:1;padding:48px 60px}.form h1{font-size:24px;margin:0 0 6px}.hint{font-size:13px;color:#667085;margin:0 0 22px}" +
    ".box{max-width:360px}.f{margin-bottom:14px}.f label{display:block;font-size:13px;font-weight:700;margin-bottom:5px}" +
    ".f .in{height:38px;border:1px solid #c9d0db;border-radius:6px;background:#fff;padding:0 10px;font-size:14px;line-height:36px;color:#8a93a3}" +
    ".terms{font-size:12px;line-height:18px;color:#667085;margin:4px 0 16px}" +
    ".go{background:#243b6b;color:#fff;text-align:center;font-weight:700;font-size:14px;padding:11px;border-radius:6px}",
  `<div class="split"><div class="promo"><h2>Plan every trip in one shared place</h2><p>Routes, bookings and packing lists stay together, so nobody has to dig through a group chat the night before.</p>` +
    `<ul><li>Offline maps for every stop</li><li>Split costs without a spreadsheet</li><li>Invite friends with one link</li></ul></div>` +
    `<div class="form"><h1>Create your account</h1><p class="hint">Free for groups of up to six people</p>` +
    `<div class="box">${field("Full name", "Ada Kowalczyk")}${field("Email", "ada@example.org")}${field("Home city", "Gdansk")}` +
    `<p class="terms">By continuing you agree to the terms of use and confirm that you have read how we handle travel data.</p><div class="go">Create account</div></div></div></div>`,
);

const ev = (time: string, what: string, where: string, badge: string) =>
  `<div class="ev"><div class="time">${time}</div><div class="what">${what}<small>${where}</small></div>${badge}</div>`;
const agenda = page(
  "d-agenda",
  ".page{max-width:680px;margin:0 auto;padding:30px 0}.page h1{font-size:24px;margin:0 0 18px}" +
    ".day{margin-bottom:22px}.day h2{font-size:13px;text-transform:uppercase;color:#6a7385;margin:0 0 8px;letter-spacing:.5px}" +
    ".ev{display:flex;align-items:center;gap:14px;background:#fff;border:1px solid #e0e4eb;border-radius:8px;padding:12px 14px;margin-bottom:8px}" +
    ".time{width:64px;font-size:13px;font-weight:700;color:#35518a}.what{flex:1;font-size:14px}.what small{display:block;font-size:12px;color:#6a7385;margin-top:2px}" +
    ".badge{font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;background:#e6edfb;color:#35518a}.badge.warn{background:#fdecc8;color:#8a5a00}" +
    ".foot{font-size:13px;line-height:20px;color:#6a7385;border-top:1px solid #e0e4eb;padding-top:14px;margin:0}",
  `<div class="page"><h1>This week</h1>` +
    `<div class="day"><h2>Monday</h2>${ev("09:30", "Supplier call", "Phone, 30 minutes", `<span class="badge">Call</span>`)}${ev("11:00", "Stock count", "Back room", "")}${ev("15:15", "Window display", "With Jonas", `<span class="badge warn">Bring ladder</span>`)}</div>` +
    `<div class="day"><h2>Tuesday</h2>${ev("10:00", "Delivery from the print shop", "Side entrance", `<span class="badge">Delivery</span>`)}${ev("13:30", "Lunch with the landlord", "Cafe on the corner", "")}</div>` +
    `<p class="foot">Times are local. Anything marked with a badge needs someone at the shop, so swap shifts in the group before changing an entry here.</p></div>`,
);

export const DEV_PAGES: Record<string, BenchPage> = Object.fromEntries([invoice, gallery, article, admin, signup, agenda].map((p) => [p.id, p]));

const W = "dev width";
const MISS = "dev missing";
const EXTRA = "dev extra";
const LH = "dev line-height";
const GAP = "dev gap";
const OTHER = "dev other";

const mistakes: Scenario[] = [
  // invoice
  mk(W, "d-invoice", "sheet max-width 720->640", [A(on("div.sheet"), "size", /width/)], { css: ".sheet{max-width:640px}" }),
  mk(MISS, "d-invoice", "missing third line item", [A(on("div.items", "div.item"), "missing-element")], { body: (b) => b.replace(item("Print preparation", "120.00"), "") }),
  mk(EXTRA, "d-invoice", "extra line item", [A(on("div.items", "div.item"), "unexpected-element")], {
    body: (b) => b.replace(item("Print preparation", "120.00"), item("Rush fee", "60.00") + item("Print preparation", "120.00")),
  }),
  mk(LH, "d-invoice", "note line-height 20->26", [A(on("p.note"), "typography", /line-height/)], { css: ".note{line-height:26px}" }),
  mk(GAP, "d-invoice", "bill gap 40->16", [A(on("div.bill"), "spacing", /gap/)], { css: ".bill{gap:16px}" }),
  mk(OTHER, "d-invoice", "item padding 12->8", [A(on("div.item"), "spacing", /padding/)], { css: ".item{padding:8px 0}" }),
  // gallery
  mk(W, "d-gallery", "tile width 216->196", [A(on("div.tile"), "size", /width/)], { css: ".tile{width:196px}" }),
  mk(GAP, "d-gallery", "grid gap 16->20", [A(on("div.grid"), "spacing", /gap/)], { css: ".grid{gap:20px}" }),
  mk(MISS, "d-gallery", "missing third chip", [A(on("div.chips", "span.chip"), "missing-element")], { body: (b) => b.replace(`<span class="chip">Mountains</span>`, "") }),
  mk(EXTRA, "d-gallery", "extra tile in the first row", [A(on("div.grid", "div.tile"), "unexpected-element")], {
    body: (b) => b.replace(tile("#a8c7a0", "Pine ridge", "31 photos"), tile("#b9b0d8", "Night train", "6 photos") + tile("#a8c7a0", "Pine ridge", "31 photos")),
  }),
  mk(EXTRA, "d-gallery", "extra chip at the end", [A(on("div.chips", "span.chip"), "unexpected-element")], {
    body: (b) => b.replace(`<span class="chip">Food</span>`, `<span class="chip">Food</span><span class="chip">Archive</span>`),
  }),
  mk(OTHER, "d-gallery", "wrap side padding 36->20", [A(on("div.wrap"), "spacing", /padding/)], { css: ".wrap{padding:28px 20px}" }),
  // article
  mk(W, "d-article", "column max-width 620->540", [A(on("div.col"), "size", /width/)], { css: ".col{max-width:540px}" }),
  mk(LH, "d-article", "body line-height 24->28", [A(on("p.body"), "typography", /line-height/)], { css: ".body{line-height:28px}" }),
  mk(MISS, "d-article", "missing pull quote", [A(on("div.col", "blockquote.quote"), "missing-element")], { body: (b) => b.replace(/<blockquote.*?<\/blockquote>/, "") }),
  mk(EXTRA, "d-article", "extra tag", [A(on("div.tags", "span.tag"), "unexpected-element")], {
    body: (b) => b.replace(`<span class="tag">Writing</span>`, `<span class="tag">Writing</span><span class="tag">Routines</span>`),
  }),
  mk(OTHER, "d-article", "lead margin-bottom 18->36", [A(on("p.lead"), ["spacing", "position"]), A(on("p.body"), ["spacing", "position"])], { css: ".lead{margin-bottom:36px}" }),
  mk(OTHER, "d-article", "h1 font 34->30", [A(on("h1"), "typography", /font-size/)], { css: ".col h1{font-size:30px}" }),
  // admin
  mk(W, "d-admin", "sidebar width 210->250", [A(on("aside.side"), "size", /width/)], { css: ".side{width:250px}" }),
  mk(W, "d-admin", "panel max-width 520->440", [A(on("div.panel"), "size", /width/)], { css: ".panel{max-width:440px}" }),
  mk(GAP, "d-admin", "stats gap 18->30", [A(on("div.stats"), "spacing", /gap/)], { css: ".stats{gap:30px}" }),
  mk(MISS, "d-admin", "missing third nav link", [A(on("nav.nav", "a"), "missing-element")], { body: (b) => b.replace(`<a href="#">Guests</a>`, "") }),
  mk(EXTRA, "d-admin", "extra row in the panel", [A(on("div.panel", "div.row"), "unexpected-element")], {
    body: (b) => b.replace(row("Cabin 1, Sato", "Key at desk"), row("Cabin 1, Sato", "Key at desk") + row("Studio, P. Almeida", "Confirmed")),
  }),
  mk(OTHER, "d-admin", "button colour blue->teal", [A(on("span.btn"), "color", /background/)], { css: ".btn{background:#0f8a7e}" }),
  // sign-up
  mk(W, "d-signup", "form box max-width 360->300", [A(on("div.box"), "size", /width/)], { css: ".box{max-width:300px}" }),
  mk(W, "d-signup", "promo width 380->320", [A(on("div.promo"), "size", /width/)], { css: ".promo{width:320px}" }),
  mk(MISS, "d-signup", "missing email field", [A(on("div.box", "div.f"), "missing-element")], { body: (b) => b.replace(field("Email", "ada@example.org"), "") }),
  mk(EXTRA, "d-signup", "extra promo bullet", [A(on("ul", "li"), "unexpected-element")], {
    body: (b) => b.replace("<li>Invite friends with one link</li>", "<li>Invite friends with one link</li><li>Print a paper copy</li>"),
  }),
  mk(LH, "d-signup", "promo text line-height 23->19", [A(on("p"), "typography", /line-height/)], { css: ".promo p{line-height:19px}" }),
  mk(OTHER, "d-signup", "field margin-bottom 14->22", [A(on("div.f", "div.box"), "spacing")], { css: ".f{margin-bottom:22px}" }),
  // agenda
  mk(W, "d-agenda", "page max-width 680->600", [A(on("div.page"), "size", /width/)], { css: ".page{max-width:600px}" }),
  mk(MISS, "d-agenda", "missing second Monday event", [A(on("div.day", "div.ev"), "missing-element")], { body: (b) => b.replace(ev("11:00", "Stock count", "Back room", ""), "") }),
  mk(EXTRA, "d-agenda", "extra badge on an event", [A(on("span.badge", "div.ev"), "unexpected-element")], {
    body: (b) => b.replace(ev("11:00", "Stock count", "Back room", ""), ev("11:00", "Stock count", "Back room", `<span class="badge">Two people</span>`)),
  }),
  mk(GAP, "d-agenda", "event gap 14->26", [A(on("div.ev"), "spacing", /gap/)], { css: ".ev{gap:26px}" }),
  mk(W, "d-agenda", "time column width 64->88", [A(on("div.time"), "size", /width/)], { css: ".time{width:88px}" }),
  mk(LH, "d-agenda", "footer line-height 20->25", [A(on("p.foot"), "typography", /line-height/)], { css: ".foot{line-height:25px}" }),
];

// Added 2026-12-21, after the first analyser changes made on this set moved two held-out cases
// down (a heading margin above stacked panels, a label size inside a panel). The held-out pages
// are not used: these are the same two kinds of mistake on the pages of this set, with the
// answers fixed before their first run.
const later: Scenario[] = [
  mk(OTHER, "d-admin", "head margin-bottom 20->36", [A(on("div.head"), ["spacing", "position"]), A(on("div.stats"), ["spacing", "position"])], { css: ".head{margin-bottom:36px}" }),
  mk(OTHER, "d-agenda", "h1 margin-bottom 18->30", [A(on("h1"), ["spacing", "position"]), A(on("div.day"), ["spacing", "position"])], { css: ".page h1{margin-bottom:30px}" }),
  mk(OTHER, "d-admin", "row text font 14->16", [A(/div\.row(:nth-of-type\(\d+\))? > span$/, "typography", /font-size/)], { css: ".row span{font-size:16px}" }),
  mk(OTHER, "d-signup", "label font 13->15", [A(on("label"), "typography", /font-size/)], { css: ".f label{font-size:15px}" }),
  mk(OTHER, "d-agenda", "event title font 14->16", [A(on("div.what"), "typography", /font-size/)], { css: ".what{font-size:16px}" }),
];

export const DEV_SCENARIOS: Scenario[] = [...mistakes, ...later, ...noiseFor(DEV_PAGES, "dev noise")];
