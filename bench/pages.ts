/**
 * Benchmark pages: realistic, self-contained HTML (no network, system fonts only).
 *
 * Two families:
 * - "mistake" pages (1000x700, from the review5 mistake probes): small product UIs that get
 *   one injected CSS or markup mistake per scenario.
 * - "noise" pages (1280x900, from the review5 noise probes): twelve page types that are compared
 *   against lossy, shifted or masked copies of themselves, and also get one real mistake each.
 *
 * A page is `base` + `css` in one style tag, then `body`. Scenario CSS goes in a second style
 * tag after the body, so it wins over the page's own rules of the same specificity.
 */

export interface BenchPage {
  id: string;
  /** Reset and body defaults. */
  base: string;
  /** Page-specific CSS (empty when the body carries its own style tag). */
  css: string;
  body: string;
  width: number;
  height: number;
}

/** Build the HTML document for a page, with optional extra CSS and a replacement body. */
export function renderPage(page: BenchPage, extraCss = "", body = page.body): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${page.id}</title><style>${page.base}${page.css}</style></head><body>${body}<style>${extraCss}</style></body></html>`;
}

const MISTAKE_BASE =
  "*{box-sizing:border-box}body{margin:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a}";
const NOISE_BASE =
  "*{box-sizing:border-box}body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#111827}";

const M = (id: string, css: string, body: string): BenchPage => ({ id, base: MISTAKE_BASE, css, body, width: 1000, height: 700 });

// --- Mistake pages (review5/mistakes/probe.mts and probe2.mts) ---

const pricingCard = (t: string, p: string) =>
  `<div class="card"><h3>${t}</h3><p class="price">${p}</p><ul><li>Unlimited projects</li><li>Priority support</li><li>Custom domains</li><li>Team analytics</li></ul><a class="btn" href="#">Choose ${t}</a></div>`;

const blogPost = (t: string, d: string) => `<article class="post"><h3>${t}</h3><p class="meta">${d} · 5 min read</p></article>`;
const BLOG_CSS = `.list{max-width:720px;margin:40px auto}.post{padding:20px 0;border-bottom:1px solid #e2e8f0}.post h3{margin:0 0 6px;font-size:20px;color:#0f172a}.meta{font-size:13px;color:#64748b;margin:0}.tag{display:inline-block;margin-left:8px;padding:2px 8px;border-radius:4px;background:#ecfdf5;color:#047857;font-size:12px}`;

const FEAT_CSS = `.sec{padding:56px 48px;background:#fff}.sec h2{text-align:center;font-size:30px;margin:0 0 40px}.cols{display:flex;gap:32px}.f{flex:1}.ic{width:44px;height:44px;border-radius:10px;background:#e0e7ff;margin-bottom:16px}.f h4{margin:0 0 8px;font-size:18px}.f p{margin:0;font-size:15px;line-height:22px;color:#475569}`;
const feature = (t: string, text: string) => `<div class="f"><div class="ic"></div><h4>${t}</h4><p>${text}</p></div>`;
const LONG_FEATURE = "Everything you need to move quickly and keep your work organised in one place.";
const SHORT_FEATURE = "Everything you need to move quickly.";

export const MISTAKE_PAGES: Record<string, BenchPage> = {
  pricing: M(
    "pricing",
    `.wrap{padding:40px}.h{text-align:center;font-size:32px;margin:0 0 32px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}.card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px}.card h3{margin:0 0 8px;font-size:18px}.price{font-size:36px;font-weight:700;margin:0 0 16px}.card ul{list-style:none;padding:0;margin:0 0 20px}.card li{font-size:14px;line-height:24px;color:#475569}.btn{display:block;text-align:center;background:#2563eb;color:#fff;padding:10px;border-radius:8px;text-decoration:none;font-size:15px}`,
    `<div class="wrap"><h2 class="h">Simple pricing</h2><div class="grid">${pricingCard("Starter", "$9")}${pricingCard("Pro", "$29")}${pricingCard("Team", "$79")}</div></div>`,
  ),
  hero: M(
    "hero",
    `nav{display:flex;align-items:center;justify-content:space-between;padding:20px 48px;background:#fff;border-bottom:1px solid #e2e8f0}.logo{font-weight:700;font-size:20px}nav a{margin-left:24px;color:#334155;text-decoration:none;font-size:15px}.hero{max-width:640px;margin:80px auto 0;text-align:center}.hero h1{font-size:48px;line-height:56px;margin:0 0 16px}.hero p{font-size:18px;line-height:28px;color:#475569;margin:0 0 32px}.cta{display:inline-block;background:#2563eb;color:#fff;padding:14px 28px;border-radius:8px;text-decoration:none;font-size:16px}`,
    `<nav><span class="logo">Acme</span><div><a href="#">Product</a><a href="#">Pricing</a><a href="#">Docs</a><a href="#">Login</a></div></nav><section class="hero"><h1>Build faster with Acme</h1><p>The all-in-one platform that helps teams ship products their customers love, without the busywork.</p><a class="cta" href="#">Start free trial</a></section>`,
  ),
  login: M(
    "login",
    `.box{width:380px;margin:60px auto;background:#fff;border-radius:12px;padding:32px;box-shadow:0 4px 16px rgba(15,23,42,.08)}h2{margin:0 0 24px;font-size:24px}label{display:block;font-size:14px;color:#334155;margin:0 0 6px}input{display:block;width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:6px;font-size:15px;margin:0 0 16px}button{width:100%;padding:12px;background:#0f172a;color:#fff;border:0;border-radius:6px;font-size:15px}.forgot{display:block;margin-top:16px;text-align:center;font-size:14px;color:#2563eb}`,
    `<div class="box"><h2>Sign in</h2><label>Email</label><input value="ada@example.com"><label>Password</label><input type="password" value="secret12"><button>Sign in</button><a class="forgot" href="#">Forgot password?</a></div>`,
  ),
  blog: M(
    "blog",
    BLOG_CSS,
    `<div class="list">${blogPost("Designing calm interfaces", "Mar 3")}${blogPost("A guide to CSS grid", "Feb 21")}${blogPost("Why we rewrote our editor", "Feb 9")}${blogPost("Shipping on Fridays", "Jan 30")}${blogPost("Notes on typography", "Jan 12")}</div>`,
  ),
  blog3: M(
    "blog3",
    BLOG_CSS,
    `<div class="list">${blogPost("Designing calm interfaces", "Mar 3")}${blogPost("A guide to CSS grid", "Feb 21")}${blogPost("Why we rewrote our editor", "Feb 9")}</div>`,
  ),
  dash: M(
    "dash",
    `.app{display:flex;min-height:700px}aside{width:220px;background:#0f172a;color:#cbd5e1;padding:24px}aside div{padding:8px 0;font-size:14px}main{flex:1;padding:32px}h1{margin:0 0 24px;font-size:26px}.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}.tile{background:#fff;border-radius:10px;padding:20px;box-shadow:0 1px 3px rgba(0,0,0,.1)}.tile small{display:block;color:#64748b;font-size:13px}.tile b{display:block;font-size:28px;margin-top:8px;color:#16a34a}`,
    `<div class="app"><aside><div>Overview</div><div>Customers</div><div>Invoices</div><div>Settings</div></aside><main><h1>Overview</h1><div class="tiles"><div class="tile"><small>Revenue</small><b>$48,210</b></div><div class="tile"><small>Customers</small><b>1,284</b></div><div class="tile"><small>Churn</small><b>2.1%</b></div></div></main></div>`,
  ),
  features: M(
    "features",
    FEAT_CSS,
    `<section class="sec"><h2>Why teams choose us</h2><div class="cols">${feature("Fast setup", LONG_FEATURE)}${feature("Secure by default", LONG_FEATURE)}${feature("Works everywhere", LONG_FEATURE)}</div></section>`,
  ),
  feat2: M(
    "feat2",
    FEAT_CSS,
    `<section class="sec"><h2>Why teams choose us</h2><div class="cols">${feature("Fast setup", SHORT_FEATURE)}${feature("Secure by default", SHORT_FEATURE)}${feature("Works everywhere", SHORT_FEATURE)}</div></section>`,
  ),
  ulcard: M(
    "ulcard",
    `.card{width:300px;margin:40px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px}.card ul{list-style:none;padding:0;margin:0}.card li{font-size:14px;line-height:24px;color:#475569}`,
    `<div class="card"><ul><li>Unlimited projects</li><li>Priority support</li><li>Custom domains</li><li>Team analytics</li><li>Audit log</li></ul></div>`,
  ),
};

// --- Noise pages (review5/noise/pages.mts) ---

const NOISE_BODIES: Record<string, string> = {
  landing: `<style>nav{display:flex;justify-content:space-between;align-items:center;padding:16px 48px;border-bottom:1px solid #e5e7eb}nav a{margin-left:24px;color:#4b5563;text-decoration:none;font-size:14px}.logo{font-weight:700;font-size:20px;color:#4f46e5}.hero{padding:80px 48px;background:linear-gradient(135deg,#eef2ff,#fdf2f8);text-align:center}.hero h1{font-size:48px;margin:0 0 16px}.hero p{font-size:18px;color:#6b7280;max-width:560px;margin:0 auto 32px}.btn{display:inline-block;padding:12px 28px;border-radius:8px;background:#4f46e5;color:#fff;font-weight:600}.btn2{background:#fff;color:#4f46e5;border:1px solid #c7d2fe;margin-left:12px}.feat{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;padding:48px}.feat div{padding:24px;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.12)}.feat h3{margin:0 0 8px;font-size:18px}.feat p{margin:0;font-size:14px;color:#6b7280;line-height:20px}</style><nav><span class="logo">Acme</span><div><a>Product</a><a>Pricing</a><a>Docs</a><a>Login</a></div></nav><section class="hero"><h1>Ship faster with Acme</h1><p>The all-in-one platform for teams who want to build, test and deploy without the busywork.</p><span class="btn">Start free</span><span class="btn btn2">Book a demo</span></section><section class="feat"><div><h3>Fast</h3><p>Deploys in seconds from any branch with zero config.</p></div><div><h3>Secure</h3><p>SSO, audit logs and role based access out of the box.</p></div><div><h3>Scalable</h3><p>From one user to ten thousand on the same plan.</p></div></section>`,
  plans: `<style>body{background:#f9fafb}.g{display:flex;gap:24px;padding:48px;justify-content:center}.c{width:300px;background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:32px}.c.pro{border:2px solid #4f46e5;position:relative}.tag{position:absolute;top:-12px;left:50%;transform:translateX(-50%);background:#4f46e5;color:#fff;font-size:12px;padding:4px 12px;border-radius:999px}.price{font-size:40px;font-weight:700;margin:16px 0}.price small{font-size:14px;color:#6b7280;font-weight:400}ul{list-style:none;padding:0;margin:24px 0;font-size:14px;color:#374151}li{padding:6px 0;border-bottom:1px solid #f3f4f6}li:before{content:"\\2713 ";color:#10b981}button{width:100%;padding:12px;border-radius:8px;border:0;background:#111827;color:#fff;font-size:15px}</style><div class="g">${["Starter", "Pro", "Team"].map((n, i) => `<div class="c ${i == 1 ? "pro" : ""}">${i == 1 ? '<span class="tag">Popular</span>' : ""}<h3>${n}</h3><div class="price">$${[9, 29, 79][i]}<small>/mo</small></div><ul><li>${5 * (i + 1)} projects</li><li>Unlimited builds</li><li>Email support</li><li>Custom domains</li></ul><button>Choose ${n}</button></div>`).join("")}</div>`,
  table: `<style>body{padding:32px}table{border-collapse:collapse;width:100%;font-size:14px}th{text-align:left;background:#f3f4f6;padding:10px 12px;color:#374151;font-weight:600;border-bottom:2px solid #d1d5db}td{padding:10px 12px;border-bottom:1px solid #e5e7eb}tr:nth-child(even) td{background:#f9fafb}.s{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px}.ok{background:#d1fae5;color:#065f46}.no{background:#fee2e2;color:#991b1b}</style><h2>Invoices</h2><table><tr><th>ID</th><th>Customer</th><th>Date</th><th>Amount</th><th>Status</th></tr>${Array.from({ length: 14 }, (_, i) => `<tr><td>#INV-${1000 + i}</td><td>Customer ${String.fromCharCode(65 + i)} Ltd</td><td>2026-0${(i % 9) + 1}-1${i % 10}</td><td>$${(i * 137.5 + 99).toFixed(2)}</td><td><span class="s ${i % 3 ? "ok" : "no"}">${i % 3 ? "Paid" : "Overdue"}</span></td></tr>`).join("")}</table>`,
  form: `<style>body{background:#f3f4f6;display:flex;justify-content:center;padding:48px}.f{background:#fff;width:420px;padding:32px;border-radius:12px;box-shadow:0 10px 25px rgba(0,0,0,.08)}label{display:block;font-size:13px;font-weight:600;margin:16px 0 6px;color:#374151}input,select,textarea{width:100%;padding:10px 12px;border:1px solid #d1d5db;border-radius:6px;font-size:14px;font-family:inherit}textarea{height:80px}.row{display:flex;gap:12px}.chk{display:flex;align-items:center;gap:8px;font-size:13px;margin-top:16px}button{margin-top:24px;width:100%;padding:12px;background:#2563eb;color:#fff;border:0;border-radius:6px;font-size:15px}</style><div class="f"><h2 style="margin:0">Create account</h2><div class="row"><div style="flex:1"><label>First name</label><input value="Ada"></div><div style="flex:1"><label>Last name</label><input placeholder="Lovelace"></div></div><label>Email</label><input placeholder="you@example.com"><label>Role</label><select><option>Engineer</option></select><label>Bio</label><textarea>Hello</textarea><div class="chk"><input type="checkbox" checked style="width:auto"> I agree to the terms</div><button>Sign up</button></div>`,
  dashboard: `<style>body{display:flex;background:#f8fafc}aside{width:220px;background:#0f172a;color:#cbd5e1;min-height:900px;padding:24px 16px}aside div{padding:10px 12px;border-radius:6px;font-size:14px;margin-bottom:4px}aside .a{background:#1e293b;color:#fff}main{flex:1;padding:32px}.k{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}.k div{background:#fff;border-radius:10px;padding:20px;border:1px solid #e2e8f0}.k b{display:block;font-size:28px;margin-top:6px}.k span{font-size:12px;color:#64748b}.chart{margin-top:24px;background:#fff;border-radius:10px;border:1px solid #e2e8f0;padding:20px}</style><aside><div style="font-weight:700;color:#fff;font-size:18px">Panel</div>${["Overview", "Orders", "Customers", "Reports", "Settings"].map((x, i) => `<div class="${i ? "" : "a"}">${x}</div>`).join("")}</aside><main><h2 style="margin-top:0">Overview</h2><div class="k">${["Revenue", "Orders", "Users", "Churn"].map((x, i) => `<div><span>${x}</span><b>${["$48.2k", "1,204", "8,931", "2.4%"][i]}</b></div>`).join("")}</div><div class="chart"><svg width="100%" height="220" viewBox="0 0 700 220" preserveAspectRatio="none"><polyline fill="none" stroke="#6366f1" stroke-width="3" points="0,180 70,150 140,160 210,110 280,120 350,80 420,95 490,60 560,70 630,40 700,50"/><polygon fill="rgba(99,102,241,.12)" points="0,220 0,180 70,150 140,160 210,110 280,120 350,80 420,95 490,60 560,70 630,40 700,50 700,220"/>${[0, 1, 2, 3].map((i) => `<line x1="0" x2="700" y1="${i * 55}" y2="${i * 55}" stroke="#e2e8f0"/>`).join("")}</svg></div></main>`,
  article: `<style>article{max-width:680px;margin:48px auto;font-family:Georgia,serif;font-size:18px;line-height:30px;color:#1f2937}h1{font-family:Arial;font-size:36px;line-height:44px}.meta{font-family:Arial;font-size:14px;color:#6b7280;display:flex;align-items:center;gap:10px}.av{width:36px;height:36px;border-radius:50%;background:linear-gradient(#f59e0b,#ef4444)}blockquote{border-left:4px solid #4f46e5;margin:24px 0;padding:4px 20px;color:#4b5563;font-style:italic}code{background:#f3f4f6;padding:2px 6px;border-radius:4px;font-size:15px}</style><article><h1>Why small teams win at design systems</h1><div class="meta"><div class="av"></div>Jane Doe · 6 min read</div><p>Design systems are often seen as something only large companies can afford. In practice the opposite is true: a <code>tokens.json</code> file and a handful of components go a long way.</p><blockquote>Consistency is a feature your users notice even when they cannot name it.</blockquote><p>Start with colour and spacing. Then type. Then the three components you use most. Resist the urge to build everything at once, and measure what people actually reach for.</p></article>`,
  cards: `<style>body{background:#fafafa;padding:32px}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:20px}.p{background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,.08)}.img{height:140px}.b{padding:14px}.b h4{margin:0 0 4px;font-size:15px}.b span{color:#16a34a;font-weight:700}.b small{display:block;color:#9ca3af;font-size:12px;margin-top:4px}.st{color:#f59e0b;font-size:13px}</style><div class="g">${Array.from({ length: 8 }, (_, i) => `<div class="p"><div class="img" style="background:linear-gradient(${i * 45}deg,hsl(${i * 40},70%,70%),hsl(${i * 40 + 60},70%,50%))"></div><div class="b"><h4>Product ${i + 1}</h4><span>$${19 + i * 7}.00</span><div class="st">★★★★☆</div><small>Free shipping</small></div></div>`).join("")}</div>`,
  dark: `<style>body{background:#0b1020;color:#e5e7eb;padding:40px}.c{background:#121a2f;border:1px solid #1f2a44;border-radius:14px;padding:24px;margin-bottom:16px;display:flex;align-items:center;gap:16px}.i{width:44px;height:44px;border-radius:10px;background:#1d4ed8}.t{flex:1}.t b{display:block}.t span{font-size:13px;color:#94a3b8}.tg{width:44px;height:24px;border-radius:12px;background:#22c55e;position:relative}.tg:after{content:"";position:absolute;right:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#fff}</style><h2>Notifications</h2>${["Email", "Push", "SMS", "Slack", "Weekly digest"].map((x) => `<div class="c"><div class="i"></div><div class="t"><b>${x}</b><span>Receive ${x.toLowerCase()} updates about your account</span></div><div class="tg"></div></div>`).join("")}`,
  modal: `<style>body{background:#e5e7eb}.bg{position:fixed;inset:0;background:rgba(17,24,39,.5)}.m{position:absolute;left:50%;top:120px;transform:translateX(-50%);width:440px;background:#fff;border-radius:12px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.3)}.x{position:absolute;right:16px;top:16px;color:#9ca3af}.acts{display:flex;justify-content:flex-end;gap:8px;margin-top:24px}.acts span{padding:8px 16px;border-radius:6px;border:1px solid #d1d5db;font-size:14px}.acts .d{background:#dc2626;color:#fff;border-color:#dc2626}</style><p style="padding:24px">Background page content that is dimmed behind the dialog.</p><div class="bg"></div><div class="m"><span class="x">✕</span><h3 style="margin-top:0">Delete project?</h3><p style="color:#4b5563;font-size:14px;line-height:22px">This permanently removes the project, its deployments and all environment variables. This cannot be undone.</p><div class="acts"><span>Cancel</span><span class="d">Delete</span></div></div>`,
  list: `<style>body{padding:32px;background:#fff}.r{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid #f1f5f9}.a{width:40px;height:40px;border-radius:50%;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700}.n{flex:1}.n b{font-size:14px}.n div{font-size:13px;color:#64748b}.time{font-size:12px;color:#94a3b8}.dot{width:8px;height:8px;border-radius:50%;background:#3b82f6}</style><h3>Inbox</h3>${Array.from({ length: 9 }, (_, i) => `<div class="r"><div class="a" style="background:hsl(${i * 37},60%,50%)">${"ABCDEFGHI"[i]}</div><div class="n"><b>Person ${i + 1}</b><div>Re: quarterly planning notes and the follow up ${i}</div></div><span class="time">${i + 1}h</span>${i % 2 ? '<span class="dot"></span>' : ""}</div>`).join("")}`,
  footer: `<style>body{display:flex;flex-direction:column;min-height:900px}.sp{flex:1;padding:40px}footer{background:#111827;color:#9ca3af;padding:40px 48px;display:grid;grid-template-columns:2fr 1fr 1fr 1fr;gap:24px;font-size:14px}footer b{color:#fff;display:block;margin-bottom:12px}footer a{display:block;margin:6px 0}.bot{background:#030712;color:#6b7280;padding:16px 48px;font-size:12px;display:flex;justify-content:space-between}</style><div class="sp"><h1>About us</h1><p>We make tools.</p></div><footer><div><b>Acme Inc.</b>Building the future of deployment since 2019.</div><div><b>Product</b><a>Features</a><a>Pricing</a><a>Changelog</a></div><div><b>Company</b><a>About</a><a>Careers</a><a>Blog</a></div><div><b>Legal</b><a>Privacy</a><a>Terms</a></div></footer><div class="bot"><span>© 2026 Acme</span><span>Made with care</span></div>`,
  tabs: `<style>body{padding:32px}.tabs{display:flex;border-bottom:1px solid #e5e7eb}.tabs div{padding:10px 16px;font-size:14px;color:#6b7280}.tabs .on{color:#2563eb;border-bottom:2px solid #2563eb;margin-bottom:-1px}.al{margin-top:20px;padding:12px 16px;border-radius:8px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-size:14px}.pg{display:flex;gap:6px;margin-top:24px}.pg span{width:32px;height:32px;display:flex;align-items:center;justify-content:center;border:1px solid #e5e7eb;border-radius:6px;font-size:13px}.pg .on{background:#2563eb;color:#fff;border-color:#2563eb}.bar{height:8px;background:#e5e7eb;border-radius:4px;margin-top:24px}.bar div{width:62%;height:100%;background:#10b981;border-radius:4px}.chips{margin-top:24px;display:flex;gap:8px;flex-wrap:wrap}.chips span{padding:4px 10px;border:1px dashed #9ca3af;border-radius:999px;font-size:12px}</style><div class="tabs"><div class="on">General</div><div>Security</div><div>Billing</div><div>Members</div></div><div class="al">⚠ Your trial ends in 3 days. Add a payment method to keep access.</div><div class="pg">${[1, 2, 3, 4, 5].map((i) => `<span class="${i == 2 ? "on" : ""}">${i}</span>`).join("")}</div><div class="bar"><div></div></div><div class="chips">${["react", "vue", "svelte", "solid", "angular", "qwik"].map((x) => `<span>${x}</span>`).join("")}</div>`,
};

export const NOISE_PAGES: Record<string, BenchPage> = Object.fromEntries(
  Object.entries(NOISE_BODIES).map(([id, body]) => [id, { id, base: NOISE_BASE, css: "", body, width: 1280, height: 900 }]),
);

for (const id of Object.keys(NOISE_PAGES)) if (id in MISTAKE_PAGES) throw new Error(`Page id ${id} is used twice`);

export const ALL_PAGES: Record<string, BenchPage> = { ...MISTAKE_PAGES, ...NOISE_PAGES };
