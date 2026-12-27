/**
 * Validation set (`npm run bench -- --set validation`), written 2026-12-21.
 *
 * Four page kinds that are in none of the other sets: a recipe, an inbox, a product page and a
 * team directory. 24 single mistakes of the same kinds as the development set.
 *
 * Rules: written together with bench/develop.ts, with the answers fixed before the first run. The
 * analyser is never changed because of a case here. Run it to see whether a change made on the
 * development set carries over to pages it was not made on; read the totals, not the misses, while
 * a change is in progress. Once a miss here has driven a change, move the page to the development
 * set and write a new one.
 */
import type { BenchPage } from "./pages.js";
import type { Scenario } from "./scenarios.js";
import { A, mk, noiseFor, on, page } from "./setkit.js";

const step = (text: string) => `<p class="step">${text}</p>`;
const recipe = page(
  "v-recipe",
  ".card{max-width:700px;margin:28px auto;background:#fffdf8;border:1px solid #e6dfd1;border-radius:12px;padding:28px 32px}" +
    ".card h1{font-size:28px;margin:0 0 8px}.facts{display:flex;gap:24px;font-size:13px;color:#7b6f5a;margin-bottom:20px}" +
    ".cols{display:flex;gap:36px}.ing{width:220px}" +
    ".ing h2,.steps h2{font-size:14px;text-transform:uppercase;letter-spacing:.5px;margin:0 0 10px;color:#8a4b2a}" +
    ".ing ul{margin:0;padding:0;list-style:none}.ing li{font-size:14px;padding:7px 0;border-bottom:1px dashed #e0d7c6}" +
    ".steps{flex:1}.step{font-size:14px;line-height:22px;margin:0 0 12px}" +
    ".tip{background:#f6ecd9;border-radius:8px;padding:12px 14px;font-size:13px;line-height:19px;margin-top:6px}",
  `<div class="card"><h1>Lemon and thyme roast chicken</h1><div class="facts"><span>Serves four</span><span>20 minutes to prepare</span><span>One hour in the oven</span></div>` +
    `<div class="cols"><div class="ing"><h2>Ingredients</h2><ul><li>One whole chicken</li><li>Two lemons</li><li>Fresh thyme</li><li>Six garlic cloves</li><li>Olive oil</li><li>Sea salt</li></ul></div>` +
    `<div class="steps"><h2>Method</h2>${step("Heat the oven to 200 degrees. Pat the chicken dry and rub it with oil, salt and the leaves from half the thyme.")}` +
    `${step("Halve the lemons and tuck them inside with the garlic and the rest of the thyme. Roast for one hour, basting twice with the juices from the tin.")}` +
    `${step("Rest the chicken under foil for fifteen minutes before carving.")}<div class="tip">Squeeze the roasted lemons over the meat just before serving.</div></div></div></div>`,
);

const fold = (name: string, count: string, cur = false) => `<div class="fold${cur ? " cur" : ""}"><span>${name}</span><span>${count}</span></div>`;
const msg = (from: string, subject: string, when: string) => `<div class="msg"><span class="from">${from}</span><span class="subj">${subject}</span><span class="when">${when}</span></div>`;
const inbox = page(
  "v-inbox",
  ".mail{display:flex;height:700px}.rail{width:190px;background:#eceff4;border-right:1px solid #dde1e8;padding:18px 12px}" +
    ".rail .new{background:#c2410c;color:#fff;font-weight:700;font-size:14px;text-align:center;padding:10px;border-radius:8px;margin-bottom:16px}" +
    ".fold{display:flex;justify-content:space-between;font-size:14px;padding:8px 10px;border-radius:6px}.fold.cur{background:#d6deec;font-weight:700}" +
    ".list{flex:1;background:#fff}.bar{display:flex;gap:8px;padding:12px 18px;border-bottom:1px solid #dde1e8}" +
    ".pill{font-size:12px;padding:5px 10px;border:1px solid #cdd3dd;border-radius:999px;background:#fff}" +
    ".msg{display:flex;gap:16px;align-items:baseline;padding:13px 18px;border-bottom:1px solid #eceff4}" +
    ".from{width:150px;font-size:14px;font-weight:700}.subj{flex:1;font-size:14px;color:#3c4656}.when{font-size:12px;color:#7a8496}",
  `<div class="mail"><div class="rail"><div class="new">Write</div>${fold("Inbox", "12", true)}${fold("Starred", "3")}${fold("Sent", "")}${fold("Drafts", "2")}${fold("Archive", "")}</div>` +
    `<div class="list"><div class="bar"><span class="pill">Unread</span><span class="pill">With files</span><span class="pill">From people</span><span class="pill">This week</span></div>` +
    `${msg("Ines Barros", "Photos from the workshop", "09:12")}${msg("City Library", "Your reservation is ready", "08:40")}${msg("Tomas Vrba", "Quote for the kitchen shelves", "Yesterday")}` +
    `${msg("Rail tickets", "Booking confirmed for Friday", "Yesterday")}${msg("Noor Haddad", "Can we move the call?", "Monday")}${msg("Bike repair", "Ready for collection", "Monday")}${msg("Lena Fischer", "Minutes from the allotment meeting", "Sunday")}</div></div>`,
);

const sz = (n: string, sel = false) => `<div class="sz${sel ? " sel" : ""}">${n}</div>`;
const product = page(
  "v-product",
  ".pd{max-width:860px;margin:36px auto;display:flex;gap:40px}.shot{width:360px;height:400px;border-radius:12px;background:#d8c7b0}" +
    ".info{flex:1}.info h1{font-size:26px;margin:0 0 6px}.price{font-size:22px;font-weight:700;color:#0f5132;margin:0 0 14px}" +
    ".desc{font-size:14px;line-height:22px;color:#48505e;margin:0 0 16px}" +
    ".sizes{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px;max-width:300px}" +
    ".sz{width:54px;text-align:center;font-size:13px;padding:8px 0;border:1px solid #c8ced8;border-radius:6px;background:#fff}.sz.sel{border-color:#0f5132;background:#e3f3ea;font-weight:700}" +
    ".buy{display:inline-block;background:#0f5132;color:#fff;font-weight:700;font-size:15px;padding:12px 28px;border-radius:8px}" +
    ".spec{margin:20px 0 0;padding:0;list-style:none;border-top:1px solid #d5dae1}.spec li{display:flex;justify-content:space-between;font-size:13px;padding:9px 0;border-bottom:1px solid #d5dae1}",
  `<div class="pd"><div class="shot"></div><div class="info"><h1>Waxed canvas field jacket</h1><p class="price">189.00</p>` +
    `<p class="desc">Cut from heavy cotton and waxed by hand, with a corduroy collar and four bellows pockets. It softens with wear and can be rewaxed at home every second winter.</p>` +
    `<div class="sizes">${sz("44")}${sz("46")}${sz("48", true)}${sz("50")}${sz("52")}${sz("54")}${sz("56")}</div><span class="buy">Add to basket</span>` +
    `<ul class="spec"><li><span>Fabric</span><span>Waxed cotton, 340 g</span></li><li><span>Lining</span><span>Wool blend</span></li><li><span>Made in</span><span>Porto</span></li><li><span>Care</span><span>Brush clean, do not wash</span></li></ul></div></div>`,
);

const person = (name: string, role: string) => `<div class="person"><div class="face"></div><div class="who"><b>${name}</b><span>${role}</span></div></div>`;
const team = page(
  "v-team",
  ".dir{padding:30px 40px}.hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:22px}.hd h1{font-size:24px;margin:0}" +
    ".search{width:240px;height:36px;border:1px solid #cbd2dc;border-radius:18px;background:#fff;font-size:13px;line-height:34px;padding:0 14px;color:#8b94a3}" +
    ".people{display:flex;flex-wrap:wrap;gap:18px}" +
    ".person{width:292px;display:flex;gap:12px;align-items:center;background:#fff;border:1px solid #e0e4ea;border-radius:10px;padding:14px}" +
    ".face{width:46px;height:46px;border-radius:50%;background:#b7c4dd;flex:none}.who b{display:block;font-size:15px}.who span{font-size:13px;color:#677184}" +
    ".more{margin:20px 0 0;font-size:13px;line-height:20px;color:#677184;max-width:560px}",
  `<div class="dir"><div class="hd"><h1>People</h1><div class="search">Search by name or team</div></div>` +
    `<div class="people">${person("Amara Nwosu", "Operations lead")}${person("Jonas Petersen", "Warehouse")}${person("Lucia Ferrer", "Customer care")}${person("Hiro Tanaka", "Buying")}` +
    `${person("Greta Olsen", "Finance")}${person("Samir Rahal", "Deliveries")}${person("Petra Novak", "Shop floor")}${person("Owen Hughes", "Repairs")}</div>` +
    `<p class="more">Eight people work across the two shops. New starters appear here after their first week, once their photo and team have been added by the office.</p></div>`,
);

export const VALIDATION_PAGES: Record<string, BenchPage> = Object.fromEntries([recipe, inbox, product, team].map((p) => [p.id, p]));

const W = "val width";
const MISS = "val missing";
const EXTRA = "val extra";
const LH = "val line-height";
const GAP = "val gap";
const OTHER = "val other";

const mistakes: Scenario[] = [
  // recipe
  mk(W, "v-recipe", "card max-width 700->620", [A(on("div.card"), "size", /width/)], { css: ".card{max-width:620px}" }),
  mk(W, "v-recipe", "ingredients width 220->180", [A(on("div.ing"), "size", /width/)], { css: ".ing{width:180px}" }),
  mk(GAP, "v-recipe", "columns gap 36->20", [A(on("div.cols"), "spacing", /gap/)], { css: ".cols{gap:20px}" }),
  mk(MISS, "v-recipe", "missing third ingredient", [A(on("ul", "li"), "missing-element")], { body: (b) => b.replace("<li>Fresh thyme</li>", "") }),
  mk(EXTRA, "v-recipe", "extra method step", [A(on("div.steps", "p.step"), "unexpected-element")], {
    body: (b) => b.replace(step("Rest the chicken under foil for fifteen minutes before carving."), step("Turn the tin around halfway through.") + step("Rest the chicken under foil for fifteen minutes before carving.")),
  }),
  mk(LH, "v-recipe", "step line-height 22->26", [A(on("p.step"), "typography", /line-height/)], { css: ".step{line-height:26px}" }),
  // inbox
  mk(W, "v-inbox", "rail width 190->230", [A(on("div.rail"), "size", /width/)], { css: ".rail{width:230px}" }),
  mk(W, "v-inbox", "sender column width 150->120", [A(on("span.from"), "size", /width/)], { css: ".from{width:120px}" }),
  mk(MISS, "v-inbox", "missing fourth message", [A(on("div.list", "div.msg"), "missing-element")], { body: (b) => b.replace(msg("Rail tickets", "Booking confirmed for Friday", "Yesterday"), "") }),
  mk(EXTRA, "v-inbox", "extra filter pill", [A(on("div.bar", "span.pill"), "unexpected-element")], {
    body: (b) => b.replace(`<span class="pill">This week</span>`, `<span class="pill">This week</span><span class="pill">Muted</span>`),
  }),
  mk(OTHER, "v-inbox", "message padding 13->9", [A(on("div.msg"), "spacing", /padding/)], { css: ".msg{padding:9px 18px}" }),
  mk(GAP, "v-inbox", "filter bar gap 8->16", [A(on("div.bar"), "spacing", /gap/)], { css: ".bar{gap:16px}" }),
  // product
  mk(W, "v-product", "page max-width 860->760", [A(on("div.pd"), "size", /width/)], { css: ".pd{max-width:760px}" }),
  mk(W, "v-product", "photo width 360->300", [A(on("div.shot"), "size", /width/)], { css: ".shot{width:300px}" }),
  mk(EXTRA, "v-product", "extra size", [A(on("div.sizes", "div.sz"), "unexpected-element")], { body: (b) => b.replace(sz("56"), sz("56") + sz("58")) }),
  mk(MISS, "v-product", "missing second spec row", [A(on("ul.spec", "li"), "missing-element")], { body: (b) => b.replace("<li><span>Lining</span><span>Wool blend</span></li>", "") }),
  mk(LH, "v-product", "description line-height 22->18", [A(on("p.desc"), "typography", /line-height/)], { css: ".desc{line-height:18px}" }),
  mk(GAP, "v-product", "page gap 40->64", [A(on("div.pd"), "spacing", /gap/)], { css: ".pd{gap:64px}" }),
  // team
  mk(W, "v-team", "person card width 292->260", [A(on("div.person"), "size", /width/)], { css: ".person{width:260px}" }),
  mk(GAP, "v-team", "people gap 18->10", [A(on("div.people"), "spacing", /gap/)], { css: ".people{gap:10px}" }),
  mk(MISS, "v-team", "missing fifth person", [A(on("div.people", "div.person"), "missing-element")], { body: (b) => b.replace(person("Greta Olsen", "Finance"), "") }),
  mk(EXTRA, "v-team", "extra person at the end", [A(on("div.people", "div.person"), "unexpected-element")], {
    body: (b) => b.replace(person("Owen Hughes", "Repairs"), person("Owen Hughes", "Repairs") + person("Mina Calloway", "Design")),
  }),
  mk(W, "v-team", "footnote max-width 560->420", [A(on("p.more"), "size", /width/)], { css: ".more{max-width:420px}" }),
  mk(OTHER, "v-team", "directory side padding 40->24", [A(on("div.dir"), "spacing", /padding/)], { css: ".dir{padding:30px 24px}" }),
];

export const VALIDATION_SCENARIOS: Scenario[] = [...mistakes, ...noiseFor(VALIDATION_PAGES, "val noise")];
