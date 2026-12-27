/**
 * Benchmark scenarios.
 *
 * mistake: the reference is the clean page; the current page has one injected mistake (extra CSS
 *   and/or an edited body). The expectation says which element and category a correct top
 *   finding names. `refNoise` optionally degrades the reference first (a lossy design export).
 * noise: the reference is the same page put through a lossy encoder, shifted or masked; the
 *   current page is unchanged. The expectation is "no medium or high findings".
 *
 * Sources: review5/mistakes/probe.mts (30 cases on 6 pages), review5/mistakes/probe2.mts
 * (10 variants on 3 pages) and review5/noise/probe.mts (12 pages, one mutation each, plus the
 * lossy, shift and mask variants).
 */
import type { FindingCategory } from "../src/types.js";
import { MISTAKE_PAGES, NOISE_PAGES } from "./pages.js";

/** How the reference image is degraded (applied to the clean reference screenshot). */
export type NoiseKind =
  | { kind: "self" }
  | { kind: "jpeg"; quality: number; mozjpeg?: boolean; chroma444?: boolean }
  | { kind: "webp"; quality: number }
  | { kind: "png8"; colours?: number }
  /** Re-render the reference with the whole body translated (sub-pixel or whole-pixel). */
  | { kind: "css-shift"; dx: number; dy: number }
  /** Shift the reference image by whole pixels (edge pixels repeated), then optionally encode. */
  | { kind: "img-shift"; dx: number; dy: number; then?: NoiseKind }
  /** Compare with masks; `then` degrades the reference first. */
  | { kind: "mask"; then?: NoiseKind };

/** One acceptable answer: all given fields must match the finding. */
export interface Answer {
  /** Tested against finding.element (a CSS selector). */
  element: RegExp;
  category: FindingCategory[];
  /** Tested against finding.property when given. */
  property?: RegExp;
}

interface Base {
  id: string;
  /** Group for the summary table. */
  group: string;
  page: string;
}

export interface MistakeScenario extends Base {
  type: "mistake";
  /** Short description of the injected mistake. */
  mistake: string;
  css?: string;
  body?: (body: string) => string;
  refNoise?: NoiseKind;
  /** Any of these answers counts as correct. */
  expect: Answer[];
}

export interface NoiseScenario extends Base {
  type: "noise";
  noise: NoiseKind;
}

export type Scenario = MistakeScenario | NoiseScenario;

/** Masks used by the mask variants (canvas coordinates of the 1280x900 noise pages). */
export const NOISE_MASKS = [
  { x: 100, y: 50, width: 333, height: 211 },
  { x: 0, y: 600, width: 1280, height: 37 },
];

const A = (element: RegExp, category: FindingCategory | FindingCategory[], property?: RegExp): Answer => ({
  element,
  category: Array.isArray(category) ? category : [category],
  ...(property ? { property } : {}),
});

function mk(group: string, page: string, mistake: string, expect: Answer[], edit: { css?: string; body?: (b: string) => string; refNoise?: NoiseKind } = {}): MistakeScenario {
  return { type: "mistake", id: `${page}/${mistake}`, group, page, mistake, expect, ...edit };
}

// --- review5 core mistakes: 6 pages x 5 ---
const CORE = "core";
const core: MistakeScenario[] = [
  // pricing
  mk(CORE, "pricing", "card padding 24->16", [A(/div\.card/, "spacing", /padding/)], { css: ".card{padding:16px}" }),
  mk(CORE, "pricing", "grid gap 24->12", [A(/div\.grid$/, "spacing", /gap/)], { css: ".grid{gap:12px}" }),
  mk(CORE, "pricing", "price font 36->30", [A(/p\.price/, "typography", /font-size/)], { css: ".price{font-size:30px}" }),
  mk(CORE, "pricing", "btn radius 8->0", [A(/a\.btn/, "border-radius")], { css: ".btn{border-radius:0}" }),
  mk(CORE, "pricing", "missing li in two cards", [A(/ul|li/, "missing-element")], {
    body: (b) => b.replace("<li>Priority support</li>", "").replace(/(Pro<\/h3>.*?)<li>Custom domains<\/li>/, "$1"),
  }),
  // hero
  mk(CORE, "hero", "h1 margin-bottom 16->32", [A(/h1/, ["spacing", "position"]), A(/(^|[ >])p(\b|:)/, ["spacing", "position"])], {
    css: ".hero h1{margin-bottom:32px}",
  }),
  mk(CORE, "hero", "cta background blue->violet", [A(/a\.cta/, "color", /background/)], { css: ".cta{background:#7c3aed}" }),
  mk(CORE, "hero", "h1 font 48->40", [A(/h1/, "typography", /font-size/)], { css: ".hero h1{font-size:40px}" }),
  mk(CORE, "hero", "extra badge above h1", [A(/span/, ["unexpected-element", "content"])], {
    body: (b) =>
      b.replace(
        "<h1>",
        `<span style="display:inline-block;background:#dbeafe;color:#1e40af;padding:4px 12px;border-radius:999px;font-size:13px;margin-bottom:16px">New: v2 is here</span><h1>`,
      ),
  }),
  mk(CORE, "hero", "hero max-width 640->520", [A(/section\.hero/, ["size", "spacing"])], { css: ".hero{max-width:520px}" }),
  // login
  mk(CORE, "login", "input padding 10->6", [A(/input/, ["spacing", "size"])], { css: "input{padding:6px 12px}" }),
  mk(CORE, "login", "box radius 12->4", [A(/div\.box$/, "border-radius")], { css: ".box{border-radius:4px}" }),
  mk(CORE, "login", "button width 100%->auto", [A(/button/, "size", /width/)], { css: "button{width:auto;padding:12px 24px}" }),
  mk(CORE, "login", "missing forgot link", [A(/div\.box|forgot/, "missing-element")], { body: (b) => b.replace(/<a class="forgot".*?<\/a>/, "") }),
  mk(CORE, "login", "label colour slate->red", [A(/label/, "color")], { css: "label{color:#dc2626}" }),
  // blog
  mk(CORE, "blog", "post padding 20->28", [A(/article\.post/, "spacing")], { css: ".post{padding:28px 0}" }),
  mk(CORE, "blog", "meta font 13->15", [A(/p\.meta/, "typography", /font-size/)], { css: ".meta{font-size:15px}" }),
  mk(CORE, "blog", "title colour", [A(/h3/, "color")], { css: ".post h3{color:#1d4ed8}" }),
  mk(CORE, "blog", "missing middle post", [A(/div\.list|article/, "missing-element")], {
    body: (b) => b.replace(/<article class="post"><h3>Why we.*?<\/article>/, ""),
  }),
  mk(CORE, "blog", "extra tag on 2nd post", [A(/span\.tag|h3/, ["unexpected-element", "content"])], {
    body: (b) => b.replace("A guide to CSS grid</h3>", `A guide to CSS grid<span class="tag">CSS</span></h3>`),
  }),
  // dashboard
  mk(CORE, "dash", "sidebar width 220->260", [A(/aside/, "size", /width/)], { css: "aside{width:260px}" }),
  mk(CORE, "dash", "tile gap 20->32", [A(/div\.tiles$/, "spacing", /gap/)], { css: ".tiles{gap:32px}" }),
  mk(CORE, "dash", "tile padding 20->12", [A(/div\.tile\b/, "spacing", /padding/)], { css: ".tile{padding:12px}" }),
  mk(CORE, "dash", "stat colour green->slate", [A(/(^|[ >])b$/, "color")], { css: ".tile b{color:#0f172a}" }),
  mk(CORE, "dash", "h1 margin-bottom 24->40", [A(/h1/, ["spacing", "position"]), A(/div\.tiles$/, ["spacing", "position"])], {
    css: "h1{margin-bottom:40px}",
  }),
  // features
  mk(CORE, "features", "icon missing in 2nd col", [A(/div\.ic|div\.f/, "missing-element")], {
    body: (b) => b.replace(/(Fast setup.*?<div class="f">)<div class="ic"><\/div>/, "$1"),
  }),
  mk(CORE, "features", "icon radius 10->22", [A(/div\.ic/, "border-radius")], { css: ".ic{border-radius:22px}" }),
  mk(CORE, "features", "h2 font 30->36", [A(/h2/, "typography", /font-size/)], { css: ".sec h2{font-size:36px}" }),
  mk(CORE, "features", "h4 colour", [A(/h4/, "color")], { css: ".f h4{color:#2563eb}" }),
  mk(CORE, "features", "section padding 56->32", [A(/section\.sec/, "spacing", /padding/)], { css: ".sec{padding:32px 48px}" }),
];

// --- review5 variants (probe2.mts) ---
const VAR = "variant";
const variants: MistakeScenario[] = [
  mk(VAR, "blog", "post padding 20->16", [A(/article\.post/, "spacing")], { css: ".post{padding:16px 0}" }),
  mk(VAR, "blog", "post padding 20->24", [A(/article\.post/, "spacing")], { css: ".post{padding:24px 0}" }),
  mk(VAR, "blog", "no border, padding 20->28", [A(/article\.post/, "spacing")], { css: ".post{padding:28px 0;border:0}" }),
  mk(VAR, "blog3", "3 rows padding 20->28", [A(/article\.post/, "spacing")], { css: ".post{padding:28px 0}" }),
  mk(VAR, "feat2", "icon missing 1st col", [A(/div\.ic|div\.f/, "missing-element")], { body: (b) => b.replace(`<div class="ic"></div>`, "") }),
  mk(VAR, "feat2", "icon colour", [A(/div\.ic/, "color", /background/)], { css: ".ic{background:#fde68a}" }),
  mk(VAR, "feat2", "icon radius 10->4", [A(/div\.ic/, "border-radius")], { css: ".ic{border-radius:4px}" }),
  mk(VAR, "feat2", "icon size 44->56", [A(/div\.ic/, "size")], { css: ".ic{width:56px;height:56px}" }),
  mk(VAR, "ulcard", "missing middle li", [A(/ul|li/, "missing-element")], { body: (b) => b.replace("<li>Custom domains</li>", "") }),
  mk(VAR, "ulcard", "extra middle li", [A(/li/, "unexpected-element")], {
    body: (b) => b.replace("<li>Custom domains</li>", "<li>Custom domains</li><li>SSO login</li>"),
  }),
];

// --- review5 noise-page mutations (noise/probe.mts MUT), clean and degraded reference ---
const NOISE_MUT: Record<string, { css: string; mistake: string; expect: Answer[] }> = {
  landing: { css: ".btn:not(.btn2){background:#16a34a}", mistake: "primary button colour", expect: [A(/span\.btn(?!\.btn2)(?!.*btn2)/, "color")] },
  plans: { css: ".c.pro{padding:16px}", mistake: "pro card padding 32->16", expect: [A(/div\.c(\.pro|:nth-of-type\(2\))/, ["spacing", "size"])] },
  table: { css: "th{background:#dbeafe}", mistake: "header cell background", expect: [A(/th|tr/, "color")] },
  form: { css: "button{background:#dc2626}", mistake: "submit button colour", expect: [A(/button/, "color")] },
  dashboard: { css: "aside{width:260px}", mistake: "sidebar width 220->260", expect: [A(/aside/, "size")] },
  article: { css: "h1{font-size:30px}", mistake: "h1 font 36->30", expect: [A(/h1/, "typography")] },
  cards: { css: ".b h4{color:#dc2626}", mistake: "card title colour", expect: [A(/h4/, "color")] },
  dark: { css: ".tg{background:#ef4444}", mistake: "toggle colour", expect: [A(/div\.tg/, "color")] },
  modal: { css: ".acts .d{background:#2563eb;border-color:#2563eb}", mistake: "danger button colour", expect: [A(/span\.d|div\.acts > span/, "color")] },
  list: { css: ".a{border-radius:6px}", mistake: "avatar radius 50%->6px", expect: [A(/div\.a(\b|:)/, "border-radius")] },
  footer: { css: "footer{padding:24px 48px}", mistake: "footer padding 40->24", expect: [A(/footer/, ["spacing", "size"])] },
  tabs: { css: ".al{background:#fee2e2}", mistake: "alert background", expect: [A(/div\.al/, "color")] },
};

const DEGRADE: [string, NoiseKind][] = [
  ["moz80", { kind: "jpeg", quality: 80, mozjpeg: true }],
  ["webp80", { kind: "webp", quality: 80 }],
  ["png8", { kind: "png8" }],
  ["img-shift1x", { kind: "img-shift", dx: 1, dy: 0 }],
];

const noisePageNames = Object.keys(NOISE_PAGES);
const noiseMut: MistakeScenario[] = [];
noisePageNames.forEach((page, i) => {
  const m = NOISE_MUT[page];
  if (!m) throw new Error(`No mutation for noise page ${page}`);
  noiseMut.push(mk("noise-page mistake", page, m.mistake, m.expect, { css: m.css }));
  const [label, refNoise] = DEGRADE[i % DEGRADE.length];
  const s = mk("noise-page mistake, degraded ref", page, `${m.mistake} [ref ${label}]`, m.expect, { css: m.css, refNoise });
  noiseMut.push(s);
});

// --- noise: identical page, degraded reference. Each page gets "self" plus 4 of 12 variants. ---
const NOISE_VARIANTS: [string, NoiseKind][] = [
  ["ijg75", { kind: "jpeg", quality: 75 }],
  ["ijg85-444", { kind: "jpeg", quality: 85, chroma444: true }],
  ["moz60", { kind: "jpeg", quality: 60, mozjpeg: true }],
  ["moz80", { kind: "jpeg", quality: 80, mozjpeg: true }],
  ["webp60", { kind: "webp", quality: 60 }],
  ["webp80", { kind: "webp", quality: 80 }],
  ["png8", { kind: "png8" }],
  ["css-shift1x", { kind: "css-shift", dx: 1, dy: 0 }],
  ["css-shift0.5", { kind: "css-shift", dx: 0.5, dy: 0.5 }],
  ["img-shift1y", { kind: "img-shift", dx: 0, dy: 1 }],
  ["img-shift1x1y-moz80", { kind: "img-shift", dx: 1, dy: 1, then: { kind: "jpeg", quality: 80, mozjpeg: true } }],
  ["mask-webp75", { kind: "mask", then: { kind: "webp", quality: 75 } }],
];

const noise: NoiseScenario[] = [];
noisePageNames.forEach((page, i) => {
  noise.push({ type: "noise", id: `${page}/self`, group: "noise", page, noise: { kind: "self" } });
  for (let k = 0; k < 4; k++) {
    const [label, n] = NOISE_VARIANTS[(4 * i + k) % NOISE_VARIANTS.length];
    noise.push({ type: "noise", id: `${page}/${label}`, group: "noise", page, noise: n });
  }
});

export const SCENARIOS: Scenario[] = [...core, ...variants, ...noiseMut, ...noise];

// Fail fast on a typo in a page name or a body edit that no longer applies.
for (const s of SCENARIOS) {
  const page = MISTAKE_PAGES[s.page] ?? NOISE_PAGES[s.page];
  if (!page) throw new Error(`Scenario ${s.id}: unknown page ${s.page}`);
  if (s.type === "mistake" && s.body && s.body(page.body) === page.body) throw new Error(`Scenario ${s.id}: body edit changes nothing`);
}
