/**
 * Held-out benchmark set: 8 page kinds that the main set does not have, 5 single mistakes each
 * plus 3 noise variants each. Written blind (without reading the analyser), and the expected
 * answers were fixed before the first run. Do not tune the analyser against these scenarios;
 * use them to check that a change to the main set generalises.
 *
 *   npm run bench -- --set holdout
 *
 * Expected answers name the element a developer would have to edit (or its container, for a
 * missing element, or a sibling pushed by a margin), with the categories a reasonable reader
 * would accept for that mistake. Categories the README lists as "not detected as a value"
 * (font weight, border colour) accept the finding kinds the README says they show up as.
 */
import type { FindingCategory } from "../src/types.js";
import type { BenchPage } from "./pages.js";
import type { Answer, MistakeScenario, NoiseKind, NoiseScenario, Scenario } from "./scenarios.js";

const BASE =
  '*{box-sizing:border-box}body{margin:0;background:#f9fafb;font-family:system-ui,"Segoe UI",Arial,sans-serif;color:#111827}';

const P = (id: string, width: number, height: number, css: string, body: string): BenchPage => ({ id, base: BASE, css, body, width, height });

// --- 1. Checkout form ---
const checkout = P(
  "h-checkout",
  1000,
  720,
  `.co{display:grid;grid-template-columns:1fr 360px;gap:32px;padding:40px}.title{font-size:28px;margin:0 0 24px;font-weight:700}.form{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:28px;margin:0}.form h2{font-size:18px;margin:0 0 16px}.field{margin-bottom:16px}.field label{display:block;font-size:13px;font-weight:600;color:#374151;margin-bottom:6px}.inp{display:block;width:100%;height:40px;border:1px solid #d1d5db;border-radius:8px;padding:0 12px;font-size:15px;background:#fff;font-family:inherit;color:#111827}.row2{display:grid;grid-template-columns:1fr 1fr;gap:16px}.pay{display:block;width:100%;height:48px;border:0;border-radius:10px;background:#111827;color:#fff;font-size:16px;font-weight:600;margin-top:8px;font-family:inherit}.summary{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:24px;align-self:start}.summary h2{font-size:18px;margin:0 0 16px}.item{display:flex;justify-content:space-between;font-size:14px;padding:10px 0;border-bottom:1px solid #f3f4f6;color:#374151}.total{display:flex;justify-content:space-between;font-size:18px;font-weight:700;padding-top:16px}.secure{font-size:12px;color:#6b7280;margin:16px 0 0;text-align:center}`,
  `<div class="co"><div><h1 class="title">Checkout</h1><form class="form"><h2>Shipping details</h2><div class="field"><label>Full name</label><input class="inp" value="Jane Cooper"></div><div class="field"><label>Email</label><input class="inp" value="jane@example.com"></div><div class="field"><label>Address</label><input class="inp" value="4517 Washington Ave"></div><div class="row2"><div class="field"><label>City</label><input class="inp" value="Manchester"></div><div class="field"><label>Postcode</label><input class="inp" value="M1 4BT"></div></div><button class="pay" type="button">Pay $142.00</button></form></div><aside class="summary"><h2>Order summary</h2><div class="item"><span>Wool beanie</span><span>$38.00</span></div><div class="item"><span>Canvas tote</span><span>$54.00</span></div><div class="item"><span>Ceramic mug x2</span><span>$40.00</span></div><div class="item"><span>Shipping</span><span>$10.00</span></div><div class="total"><span>Total</span><span>$142.00</span></div><p class="secure">Payments are encrypted and secure.</p></aside></div>`,
);

// --- 2. Kanban board ---
const kcard = (text: string, tag: string, tagCls: string) =>
  `<div class="card"><p class="ct">${text}</p><span class="tag ${tagCls}">${tag}</span><span class="av"></span></div>`;
const kcol = (title: string, cards: string[]) =>
  `<div class="col"><div class="colhead"><span>${title}</span><span class="count">${cards.length}</span></div>${cards.join("")}</div>`;
const kanban = P(
  "h-kanban",
  1100,
  700,
  `.topbar{display:flex;align-items:center;justify-content:space-between;padding:16px 24px;background:#fff;border-bottom:1px solid #e5e7eb}.topbar h1{font-size:20px;margin:0}.newbtn{background:#4f46e5;color:#fff;border-radius:8px;padding:8px 14px;font-size:14px;font-weight:600}.board{display:flex;gap:20px;padding:24px;align-items:flex-start}.col{width:300px;background:#f1f5f9;border-radius:12px;padding:12px}.colhead{display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#475569;margin:4px 4px 12px}.count{background:#e2e8f0;border-radius:999px;padding:2px 8px;font-size:12px}.card{background:#fff;border-radius:8px;padding:12px 14px;margin-bottom:10px;box-shadow:0 1px 2px rgba(15,23,42,.08);border:1px solid #e2e8f0}.ct{margin:0 0 10px;font-size:14px;line-height:20px;color:#0f172a}.tag{display:inline-block;font-size:11px;font-weight:600;padding:2px 8px;border-radius:4px;margin-right:6px}.t-bug{background:#fee2e2;color:#b91c1c}.t-feat{background:#dbeafe;color:#1d4ed8}.t-ops{background:#dcfce7;color:#15803d}.av{float:right;width:22px;height:22px;border-radius:50%;background:#c7d2fe}`,
  `<header class="topbar"><h1>Sprint 14</h1><span class="newbtn">+ New task</span></header><main class="board">${kcol("To do", [
    kcard("Fix login redirect loop on Safari", "Bug", "t-bug"),
    kcard("Add CSV export to invoices", "Feature", "t-feat"),
    kcard("Rotate staging database credentials", "Ops", "t-ops"),
  ])}${kcol("In progress", [kcard("Dark mode for the settings page", "Feature", "t-feat"), kcard("Crash when uploading a 0 byte file", "Bug", "t-bug")])}${kcol("Done", [
    kcard("Upgrade Node to the current LTS", "Ops", "t-ops"),
    kcard("Onboarding checklist", "Feature", "t-feat"),
  ])}</main>`,
);

// --- 3. Chat UI ---
const conv = (name: string, prev: string, colour: string, active = false) =>
  `<div class="conv${active ? " active" : ""}"><div class="ava" style="background:${colour}"></div><div><p class="cname">${name}</p><p class="cprev">${prev}</p></div></div>`;
const chat = P(
  "h-chat",
  1000,
  700,
  `.app{display:flex;height:700px}.side{width:280px;background:#fff;border-right:1px solid #e5e7eb;padding:16px;flex:none}.side h2{font-size:18px;margin:0 0 12px}.search{height:36px;border-radius:8px;background:#f3f4f6;color:#9ca3af;font-size:14px;line-height:36px;padding:0 12px;margin-bottom:12px}.conv{display:flex;gap:10px;align-items:center;padding:10px;border-radius:10px}.conv.active{background:#eef2ff}.ava{width:40px;height:40px;border-radius:50%;flex:none}.cname{font-size:14px;font-weight:600;margin:0}.cprev{font-size:13px;color:#6b7280;margin:2px 0 0}.main{flex:1;display:flex;flex-direction:column;background:#f9fafb}.head{padding:16px 24px;background:#fff;border-bottom:1px solid #e5e7eb;font-weight:600;font-size:16px}.thread{flex:1;padding:24px;display:flex;flex-direction:column;gap:12px}.msg{max-width:420px;padding:10px 14px;border-radius:16px;font-size:14px;line-height:20px}.msg.in{background:#fff;border:1px solid #e5e7eb;align-self:flex-start}.msg.out{background:#4f46e5;color:#fff;align-self:flex-end}.time{font-size:11px;color:#9ca3af;align-self:center}.composer{display:flex;gap:8px;padding:16px 24px;background:#fff;border-top:1px solid #e5e7eb}.box{flex:1;height:40px;border:1px solid #d1d5db;border-radius:20px;padding:0 16px;line-height:38px;color:#9ca3af;font-size:14px}.send{width:40px;height:40px;border-radius:50%;background:#4f46e5;flex:none}`,
  `<div class="app"><aside class="side"><h2>Messages</h2><div class="search">Search</div>${conv("Maya Chen", "Sounds good, see you then", "#f9a8d4", true)}${conv("Design team", "Leo: new mockups are up", "#93c5fd")}${conv("Omar Haddad", "Can you review my PR?", "#fcd34d")}${conv("Ana Silva", "Thanks!", "#86efac")}</aside><section class="main"><div class="head">Maya Chen</div><div class="thread"><div class="time">Today 09:41</div><div class="msg in">Hey! Are we still on for the design review this afternoon?</div><div class="msg out">Yes, 3pm in the small meeting room. I will bring the printed flows so we can mark them up together.</div><div class="msg in">Perfect. Can you also invite Leo? He did most of the onboarding screens and should hear the feedback first hand.</div><div class="msg out">Sounds good, see you then</div></div><div class="composer"><div class="box">Write a message</div><div class="send"></div></div></section></div>`,
);

// --- 4. Documentation page with sidebar nav and code blocks ---
const docs = P(
  "h-docs",
  1100,
  760,
  `.top{height:56px;display:flex;align-items:center;padding:0 24px;border-bottom:1px solid #e5e7eb;background:#fff;font-weight:700;font-size:16px}.layout{display:flex}.nav{width:240px;padding:24px 16px;border-right:1px solid #e5e7eb;background:#fafafa;height:704px;flex:none}.navgrp{margin-bottom:20px}.navgrp h4{font-size:12px;text-transform:uppercase;color:#6b7280;margin:0 0 8px 10px;letter-spacing:.05em}.navgrp a{display:block;font-size:14px;color:#374151;text-decoration:none;padding:6px 10px;border-radius:6px}.navgrp a.cur{background:#e0e7ff;color:#3730a3;font-weight:600}.doc{max-width:760px;padding:32px 48px;background:#fff}.doc h1{font-size:32px;font-weight:700;margin:0 0 12px}.lead{font-size:17px;line-height:26px;color:#4b5563;margin:0 0 24px}.doc h2{font-size:22px;margin:28px 0 10px}.txt{font-size:15px;line-height:24px;color:#374151;margin:0 0 16px}pre.code{background:#0f172a;color:#e2e8f0;border-radius:8px;padding:16px 20px;font-family:Consolas,"Courier New",monospace;font-size:13px;line-height:20px;margin:0 0 20px}.note{border-left:4px solid #f59e0b;background:#fffbeb;padding:12px 16px;font-size:14px;line-height:20px;color:#92400e;border-radius:0 6px 6px 0}`,
  `<div class="top">Acme Docs</div><div class="layout"><nav class="nav"><div class="navgrp"><h4>Getting started</h4><a href="#">Introduction</a><a href="#" class="cur">Installation</a><a href="#">Configuration</a></div><div class="navgrp"><h4>Guides</h4><a href="#">Authentication</a><a href="#">Webhooks</a><a href="#">Rate limits</a><a href="#">Errors</a></div></nav><article class="doc"><h1>Installation</h1><p class="lead">Install the SDK, set your API key and send your first request in under five minutes.</p><h2>Install the package</h2><p class="txt">The SDK supports Node 20 and later. Add it to your project with your package manager of choice.</p><pre class="code">npm install @acme/sdk
# or
pnpm add @acme/sdk</pre><h2>Create a client</h2><p class="txt">Read the key from an environment variable so it never ends up in your repository.</p><pre class="code">import { Acme } from "@acme/sdk";

const acme = new Acme({ apiKey: process.env.ACME_KEY });</pre><div class="note">Keys that start with sk_test only work against the sandbox. Use a live key in production.</div></article></div>`,
);

// --- 5. Mobile profile screen (390px wide) ---
const profile = P(
  "h-profile",
  390,
  844,
  `body{background:#fff}.bar{height:56px;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:17px;border-bottom:1px solid #e5e7eb;background:#fff}.cover{height:120px;background:#c7d2fe}.pf{padding:0 20px;margin-top:-44px}.avatar{width:88px;height:88px;border-radius:50%;background:#6366f1;border:4px solid #fff}.name{font-size:22px;font-weight:700;margin:12px 0 2px}.handle{font-size:14px;color:#6b7280;margin:0 0 12px}.bio{font-size:15px;line-height:22px;color:#374151;margin:0 0 16px}.stats{display:flex;gap:24px;margin-bottom:20px}.stat b{display:block;font-size:17px}.stat span{font-size:13px;color:#6b7280}.actions{display:flex;gap:10px;margin-bottom:24px}.follow{flex:1;height:40px;border-radius:10px;background:#111827;color:#fff;font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center}.msgbtn{flex:1;height:40px;border-radius:10px;border:1px solid #d1d5db;background:#fff;font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center}.badge{display:inline-block;vertical-align:middle;margin-left:8px;background:#ede9fe;color:#6d28d9;font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px}.photos{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}.ph{height:114px;background:#e5e7eb}.ph:nth-child(2){background:#fde68a}.ph:nth-child(3){background:#bfdbfe}.ph:nth-child(4){background:#fecaca}.ph:nth-child(5){background:#bbf7d0}.ph:nth-child(6){background:#ddd6fe}`,
  `<div class="bar">Profile</div><div class="cover"></div><div class="pf"><div class="avatar"></div><h2 class="name">Sofia Lindqvist</h2><p class="handle">@sofialind</p><p class="bio">Product designer in Stockholm. Into type, bikes and very strong coffee. Currently building calm software.</p><div class="stats"><div class="stat"><b>128</b><span>Posts</span></div><div class="stat"><b>4.2k</b><span>Followers</span></div><div class="stat"><b>312</b><span>Following</span></div></div><div class="actions"><div class="follow">Follow</div><div class="msgbtn">Message</div></div></div><div class="photos"><div class="ph"></div><div class="ph"></div><div class="ph"></div><div class="ph"></div><div class="ph"></div><div class="ph"></div></div>`,
);

// --- 6. Data table with filters and pagination ---
const row = (id: string, name: string, date: string, amount: string, status: string) =>
  `<tr><td>${id}</td><td>${name}</td><td>${date}</td><td>${amount}</td><td><span class="status ${status}">${status[0].toUpperCase() + status.slice(1)}</span></td></tr>`;
const table = P(
  "h-table",
  1100,
  720,
  `.wrap{padding:32px}.hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px}.hd h1{font-size:24px;margin:0}.export{border:1px solid #d1d5db;background:#fff;border-radius:8px;padding:8px 14px;font-size:14px;font-weight:500}.filters{display:flex;gap:12px;margin-bottom:16px}.chip{height:34px;display:flex;align-items:center;padding:0 12px;border:1px solid #d1d5db;border-radius:8px;background:#fff;font-size:13px;color:#374151}.chip.on{background:#eff6ff;border-color:#93c5fd;color:#1d4ed8}.dt{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e5e7eb}.dt th{text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.03em;color:#6b7280;background:#f9fafb;padding:10px 16px;border-bottom:1px solid #e5e7eb;font-weight:600}.dt td{padding:12px 16px;font-size:14px;border-bottom:1px solid #f3f4f6}.status{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:600}.paid{background:#dcfce7;color:#166534}.pending{background:#fef9c3;color:#854d0e}.failed{background:#fee2e2;color:#991b1b}.pager{display:flex;justify-content:space-between;align-items:center;margin-top:16px;font-size:13px;color:#6b7280}.pages{display:flex;gap:6px}.pg{min-width:32px;height:32px;display:flex;align-items:center;justify-content:center;border:1px solid #d1d5db;border-radius:6px;background:#fff;color:#374151}.pg.cur{background:#111827;color:#fff;border-color:#111827}`,
  `<div class="wrap"><div class="hd"><h1>Invoices</h1><span class="export">Export CSV</span></div><div class="filters"><div class="chip on">All</div><div class="chip">Paid</div><div class="chip">Pending</div><div class="chip">Failed</div><div class="chip">Last 30 days</div></div><table class="dt"><thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Amount</th><th>Status</th></tr></thead><tbody>${[
    row("INV-1042", "Northwind Ltd", "12 Nov 2026", "$1,240.00", "paid"),
    row("INV-1041", "Blue Harbor Co", "11 Nov 2026", "$380.50", "pending"),
    row("INV-1040", "Kestrel Labs", "10 Nov 2026", "$2,900.00", "paid"),
    row("INV-1039", "Juniper &amp; Sons", "08 Nov 2026", "$145.00", "failed"),
    row("INV-1038", "Orbit Media", "07 Nov 2026", "$760.00", "paid"),
    row("INV-1037", "Fable Studio", "05 Nov 2026", "$1,015.25", "pending"),
    row("INV-1036", "Granite Works", "03 Nov 2026", "$499.00", "paid"),
    row("INV-1035", "Lumen Health", "01 Nov 2026", "$3,320.00", "paid"),
  ].join(
    "",
  )}</tbody></table><div class="pager"><span>Showing 1 to 8 of 64</span><div class="pages"><span class="pg">&lsaquo;</span><span class="pg cur">1</span><span class="pg">2</span><span class="pg">3</span><span class="pg">&rsaquo;</span></div></div></div>`,
);

// --- 7. Marketing page with testimonials ---
const tcard = (quote: string, name: string, role: string, colour: string) =>
  `<div class="tcard"><div class="stars">&#9733;&#9733;&#9733;&#9733;&#9733;</div><p class="quote">${quote}</p><div class="who"><div class="pic" style="background:${colour}"></div><div><p class="wname">${name}</p><p class="wrole">${role}</p></div></div></div>`;
const marketing = P(
  "h-testimonials",
  1200,
  800,
  `.mk{padding:64px 80px;text-align:center}.eyebrow{font-size:13px;font-weight:700;color:#7c3aed;letter-spacing:.08em;text-transform:uppercase;margin:0 0 12px}.mk h2{font-size:36px;line-height:44px;margin:0 0 12px}.sub{font-size:18px;line-height:28px;color:#6b7280;max-width:600px;margin:0 auto 48px}.tgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;text-align:left}.tcard{background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:28px}.stars{color:#f59e0b;font-size:16px;letter-spacing:2px;margin-bottom:12px}.quote{font-size:15px;line-height:24px;color:#374151;margin:0 0 20px}.who{display:flex;align-items:center;gap:12px}.pic{width:44px;height:44px;border-radius:50%;flex:none}.wname{font-size:14px;font-weight:600;margin:0}.wrole{font-size:13px;color:#6b7280;margin:0}.logos{display:flex;justify-content:center;gap:48px;margin-top:48px}.logo{width:110px;height:28px;background:#d1d5db;border-radius:4px}`,
  `<section class="mk"><p class="eyebrow">Testimonials</p><h2>Loved by teams everywhere</h2><p class="sub">Thousands of teams use Relay to plan, ship and learn faster. Here is what a few of them say.</p><div class="tgrid">${tcard(
    "We replaced three tools with Relay in a week. Planning meetings are half as long and nobody asks where the latest spec lives any more.",
    "Priya Raman",
    "Head of Product, Kestrel",
    "#fbcfe8",
  )}${tcard("The onboarding was the smoothest I have seen. Our support team was productive on day one without a single training session.", "Tom Becker", "Support Lead, Orbit", "#bfdbfe")}${tcard(
    "Relay is the first tool our engineers and designers both actually like. That alone was worth the switch.",
    "Lucía Ortega",
    "CTO, Fable Studio",
    "#bbf7d0",
  )}</div><div class="logos"><div class="logo"></div><div class="logo"></div><div class="logo"></div><div class="logo"></div><div class="logo"></div></div></section>`,
);

// --- 8. Settings page with toggles ---
const opt = (label: string, hint: string, on: boolean) =>
  `<div class="opt"><div><p class="lbl">${label}</p>${hint ? `<p class="hint">${hint}</p>` : ""}</div><div class="tog${on ? " on" : ""}"></div></div>`;
const settings = P(
  "h-settings",
  1000,
  720,
  `.st{max-width:760px;margin:0 auto;padding:40px 24px}.st h1{font-size:26px;margin:0 0 4px}.desc{font-size:14px;color:#6b7280;margin:0 0 28px}.panel{background:#fff;border:1px solid #e5e7eb;border-radius:12px;margin-bottom:24px}.panel h3{font-size:15px;margin:0;padding:16px 20px;border-bottom:1px solid #e5e7eb}.opt{display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid #f3f4f6}.opt:last-child{border-bottom:0}.lbl{font-size:14px;font-weight:600;margin:0}.hint{font-size:13px;color:#6b7280;margin:2px 0 0}.tog{width:40px;height:22px;border-radius:999px;background:#d1d5db;position:relative;flex:none}.tog::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff}.tog.on{background:#16a34a}.tog.on::after{left:21px}.save{display:inline-block;background:#2563eb;color:#fff;border-radius:8px;padding:10px 18px;font-size:14px;font-weight:600}`,
  `<div class="st"><h1>Notifications</h1><p class="desc">Choose what we email you about and when.</p><section class="panel"><h3>Email</h3>${opt("Product updates", "News about features and improvements.", true)}${opt("Weekly digest", "", false)}${opt(
    "Mentions",
    "When someone mentions you in a comment.",
    true,
  )}</section><section class="panel"><h3>Push</h3>${opt("Direct messages", "", true)}${opt("Reminders", "Tasks that are due today.", false)}</section><span class="save">Save changes</span></div>`,
);

export const HOLDOUT_PAGES: Record<string, BenchPage> = Object.fromEntries(
  [checkout, kanban, chat, docs, profile, table, marketing, settings].map((p) => [p.id, p]),
);

// --- Answers ---

/** One element by tag and first class(es): matches the last step of the selector path. */
const S = (tagCls: string) =>
  new RegExp(`(^|[ >])${tagCls.replace(/[.]/g, "\\.")}(\\.[\\w-]+)*(:nth-of-type\\(\\d+\\))?$`);
const A = (element: RegExp, category: FindingCategory | FindingCategory[], property?: RegExp): Answer => ({
  element,
  category: Array.isArray(category) ? category : [category],
  ...(property ? { property } : {}),
});

// Mistake kinds, used as the group (per-category breakdown).
type Kind =
  | "padding"
  | "margin"
  | "gap"
  | "font-size"
  | "font-weight"
  | "colour"
  | "border-radius"
  | "width"
  | "missing"
  | "extra"
  | "wrong text"
  | "line-height"
  | "border colour";

function mk(kind: Kind, page: BenchPage, mistake: string, expect: Answer[], edit: { css?: string; body?: (b: string) => string }): MistakeScenario {
  return { type: "mistake", id: `${page.id}/${mistake}`, group: `holdout ${kind}`, page: page.id, mistake, expect, ...edit };
}

const SP: FindingCategory[] = ["spacing", "size"];
const MOVE: FindingCategory[] = ["spacing", "position"];
const WEIGHT: FindingCategory[] = ["content", "typography"];
const BORDER: FindingCategory[] = ["visual-difference", "color"];
const EXTRA: FindingCategory[] = ["unexpected-element", "content"];
const LH: FindingCategory[] = ["typography", "spacing"];

const mistakes: MistakeScenario[] = [
  // checkout
  mk("padding", checkout, "form padding 28->20", [A(S("form.form"), SP)], { css: ".form{padding:20px}" }),
  mk("colour", checkout, "pay button background #111827->#2563eb", [A(S("button.pay"), "color")], { css: ".pay{background:#2563eb}" }),
  mk("border-radius", checkout, "input radius 8->4", [A(S("input.inp"), "border-radius")], { css: ".inp{border-radius:4px}" }),
  mk("missing", checkout, "missing secure note", [A(S("aside.summary"), "missing-element"), A(S("p.secure"), "missing-element"), A(S("div.total"), "missing-element")], {
    body: (b) => b.replace(/<p class="secure">.*?<\/p>/, ""),
  }),
  mk("font-weight", checkout, "label weight 600->400", [A(S("label"), WEIGHT)], { css: ".field label{font-weight:400}" }),

  // kanban
  mk("gap", kanban, "column gap 20->32", [A(S("main.board"), "spacing", /gap/)], { css: ".board{gap:32px}" }),
  mk("border-radius", kanban, "card radius 8->2", [A(S("div.card"), "border-radius")], { css: ".card{border-radius:2px}" }),
  mk("wrong text", kanban, "card title text changed", [A(S("p.ct"), "content"), A(S("div.card"), "content")], {
    body: (b) => b.replace("Add CSV export to invoices", "Add PDF export to invoices"),
  }),
  mk("extra", kanban, "extra tag on a card", [A(S("span.tag"), EXTRA), A(S("div.card"), EXTRA)], {
    body: (b) => b.replace(`Dark mode for the settings page</p><span class="tag t-feat">Feature</span>`, `Dark mode for the settings page</p><span class="tag t-feat">Feature</span><span class="tag t-bug">Bug</span>`),
  }),
  mk("width", kanban, "column width 300->272", [A(S("div.col"), "size", /width/)], { css: ".col{width:272px}" }),

  // chat
  mk("colour", chat, "outgoing bubble #4f46e5->#6366f1", [A(S("div.msg.out"), "color")], { css: ".msg.out{background:#6366f1}" }),
  mk("padding", chat, "bubble padding 10/14->6/10", [A(S("div.msg"), SP)], { css: ".msg{padding:6px 10px}" }),
  mk("line-height", chat, "bubble line-height 20->24", [A(S("div.msg"), LH)], { css: ".msg{line-height:24px}" }),
  mk("width", chat, "sidebar width 280->320", [A(S("aside.side"), "size", /width/)], { css: ".side{width:320px}" }),
  mk("missing", chat, "missing timestamp divider", [A(S("div.thread"), "missing-element"), A(S("div.time"), "missing-element"), A(S("div.msg"), "missing-element")], {
    body: (b) => b.replace(`<div class="time">Today 09:41</div>`, ""),
  }),

  // docs
  mk("margin", docs, "h2 margin-top 28->16", [A(S("h2"), MOVE), A(S("p.txt"), MOVE), A(S("pre.code"), MOVE)], { css: ".doc h2{margin-top:16px}" }),
  mk("font-size", docs, "code font 13->14", [A(S("pre.code"), "typography", /font-size/)], { css: "pre.code{font-size:14px}" }),
  mk("border colour", docs, "callout border amber->blue", [A(S("div.note"), BORDER)], { css: ".note{border-left-color:#3b82f6}" }),
  mk("wrong text", docs, "nav link text changed", [A(S("a"), "content"), A(S("div.navgrp"), "content")], { body: (b) => b.replace(`<a href="#">Configuration</a>`, `<a href="#">Settings</a>`) }),
  mk("font-weight", docs, "h1 weight 700->600", [A(S("h1"), WEIGHT)], { css: ".doc h1{font-weight:600}" }),

  // mobile profile
  mk("font-size", profile, "name font 22->20", [A(S("h2.name"), "typography", /font-size/)], { css: ".name{font-size:20px}" }),
  mk("gap", profile, "stats gap 24->16", [A(S("div.stats"), "spacing", /gap/)], { css: ".stats{gap:16px}" }),
  mk("border-radius", profile, "follow button radius 10->20", [A(S("div.follow"), "border-radius")], { css: ".follow{border-radius:20px}" }),
  mk("extra", profile, "extra badge after name", [A(S("span.badge"), EXTRA), A(S("h2.name"), EXTRA)], {
    body: (b) => b.replace(`Sofia Lindqvist</h2>`, `Sofia Lindqvist<span class="badge">Pro</span></h2>`),
  }),
  mk("margin", profile, "bio margin-bottom 16->8", [A(S("p.bio"), MOVE), A(S("div.stats"), MOVE)], { css: ".bio{margin-bottom:8px}" }),

  // data table
  mk("padding", table, "cell padding 12->8", [A(/(^|[ >])(td|tr|tbody|table\.dt)(\.[\w-]+)*(:nth-of-type\(\d+\))?$/, SP)], { css: ".dt td{padding:8px 16px}" }),
  mk("colour", table, "paid badge green->blue", [A(S("span.status"), "color")], { css: ".paid{background:#dbeafe;color:#1e40af}" }),
  mk("missing", table, "missing Failed filter chip", [A(S("div.filters"), "missing-element"), A(S("div.chip"), "missing-element")], {
    body: (b) => b.replace(`<div class="chip">Failed</div>`, ""),
  }),
  mk("font-weight", table, "header weight 600->400", [A(/(^|[ >])(th|tr|thead)(\.[\w-]+)*(:nth-of-type\(\d+\))?$/, WEIGHT)], { css: ".dt th{font-weight:400}" }),
  mk("border colour", table, "chip border #d1d5db->#9ca3af", [A(S("div.chip"), BORDER)], { css: ".chip:not(.on){border-color:#9ca3af}" }),

  // marketing testimonials
  mk("gap", marketing, "card grid gap 24->16", [A(S("div.tgrid"), "spacing", /gap/)], { css: ".tgrid{gap:16px}" }),
  mk("padding", marketing, "card padding 28->20", [A(S("div.tcard"), SP)], { css: ".tcard{padding:20px}" }),
  mk("line-height", marketing, "quote line-height 24->20", [A(S("p.quote"), LH)], { css: ".quote{line-height:20px}" }),
  mk("wrong text", marketing, "eyebrow text changed", [A(S("p.eyebrow"), "content")], { body: (b) => b.replace(`<p class="eyebrow">Testimonials</p>`, `<p class="eyebrow">Customer stories</p>`) }),
  mk("font-size", marketing, "h2 font 36->32", [A(S("h2"), "typography", /font-size/)], { css: ".mk h2{font-size:32px}" }),

  // settings
  mk("margin", settings, "h1 margin-bottom 4->16", [A(S("h1"), MOVE), A(S("p.desc"), MOVE)], { css: ".st h1{margin-bottom:16px}" }),
  mk("missing", settings, "missing Mentions row", [A(S("section.panel"), "missing-element"), A(S("div.opt"), "missing-element")], {
    body: (b) => b.replace(/<div class="opt"><div><p class="lbl">Mentions<\/p>.*?<div class="tog on"><\/div><\/div>/, ""),
  }),
  mk("font-size", settings, "row label font 14->16", [A(S("p.lbl"), "typography", /font-size/)], { css: ".lbl{font-size:16px}" }),
  mk("width", settings, "content max-width 760->680", [A(S("div.st"), "size", /width/), A(S("section.panel"), "size", /width/)], { css: ".st{max-width:680px}" }),
  mk("extra", settings, "extra hint under Weekly digest", [A(S("p.hint"), EXTRA), A(S("div.opt"), EXTRA)], {
    body: (b) => b.replace(`<p class="lbl">Weekly digest</p>`, `<p class="lbl">Weekly digest</p><p class="hint">A summary every Monday morning.</p>`),
  }),
];

const NOISE: [string, NoiseKind][] = [
  ["self", { kind: "self" }],
  ["jpeg80", { kind: "jpeg", quality: 80 }],
  ["img-shift1x", { kind: "img-shift", dx: 1, dy: 0 }],
];

const noise: NoiseScenario[] = Object.values(HOLDOUT_PAGES).flatMap((p) =>
  NOISE.map(([label, n]): NoiseScenario => ({ type: "noise", id: `${p.id}/${label}`, group: "holdout noise", page: p.id, noise: n })),
);

export const HOLDOUT_SCENARIOS: Scenario[] = [...mistakes, ...noise];

// Fail fast on a typo in a page name or a body edit that no longer applies.
for (const s of HOLDOUT_SCENARIOS) {
  const page = HOLDOUT_PAGES[s.page];
  if (!page) throw new Error(`Holdout scenario ${s.id}: unknown page ${s.page}`);
  if (s.type === "mistake" && s.body && s.body(page.body) === page.body) throw new Error(`Holdout scenario ${s.id}: body edit changes nothing`);
}
