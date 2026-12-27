# Quality benchmark

`npm run bench` measures how well design-inspector finds real CSS mistakes, and how quiet it stays when
nothing changed. It is a measurement, not a test: it always exits 0 unless the harness itself fails
(the browser does not start, or a scenario throws). Use it before and after a change to the analysis
and compare the numbers.

The benchmark lives in `bench/`. It is not part of the published package (`bench/` is not in the
`files` list of `package.json`), and `npm run typecheck` checks it together with `src/` and `test/`.

## What it measures

Every scenario renders a self-contained page (no network, system fonts only) with the project's own
capture code (`capturePage`, Playwright Chromium, shared browser) and compares a reference image with
the current page using `compareImages`, exactly as the CLI does.

There are two kinds of scenario.

**Mistake scenarios (64).** The reference is the clean page. The current page has one injected
mistake: extra CSS (for example `.card{padding:16px}`) or an edited body (a removed list item, an
added badge). Each scenario lists the acceptable answers: a regular expression for the finding's
`element` selector, the allowed categories and, optionally, a regular expression for `property`.

- **recall@1**: the first finding whose severity is not `low` matches an answer. This is what an agent
  that fixes the top finding first will act on.
- **recall@any**: any finding, of any severity, matches an answer.
- **mean non-low**: the average number of medium and high findings. Lower means less to read for the
  same mistake (one mistake can still have several correct findings, such as one per card).
- **strict@1, strict@any** (added 2026-12-17): as recall@1 and recall@any, plus one check. A
  finding that names a specific style property (font-size, font-weight, line-height, a colour,
  border-radius) must name one the scenario's CSS actually changed. Answers without a `property`
  used to accept any property, so a font-size finding counted for a font-weight mistake. The answers
  were not changed; the check reads the changed properties from the injected CSS.
- **wrong@1**: the top finding is on an answer element in an allowed category but names a property
  the mistake did not change (a wrong diagnosis in the right place).
- **precision**: the share of medium and high findings on mistake scenarios that strictly match an
  answer. Findings on neighbours that really moved count against it, so 100% is not the goal; it
  shows how much of what the agent reads points at the actual edit.

**Noise scenarios (60).** The current page is unchanged. The reference is the same page put through
one source of noise: a JPEG (libjpeg or mozjpeg), WebP or 8-bit PNG export, a re-render shifted by
1 px or 0.5 px with a CSS transform, a whole-pixel image shift (optionally then re-encoded), or masks.

- **noise-clean rate**: the share of noise scenarios with no medium or high findings.

### Scenario groups

| Group | Count | Pages | Source |
| --- | ---: | --- | --- |
| core | 30 | pricing, hero, login, blog, dashboard, features (1000x700), 5 mistakes each | mistake probe |
| variant | 10 | blog (row padding), blog3, feat2 (icons), ulcard (list items) | mistake probe 2 |
| noise-page mistake | 12 | the 12 noise pages (1280x900), one mistake each | noise probe |
| noise-page mistake, degraded ref | 12 | the same 12 mistakes, reference exported as mozjpeg 80, WebP 80, PNG-8 or shifted 1 px | noise probe |
| noise | 60 | 12 noise pages x (identical reference + 4 of 12 noise variants, each variant used 4 times) | noise probe |

The 12 noise pages are landing, plans (pricing cards), table, form, dashboard, article, cards, dark,
modal, list, footer and tabs. The noise variants are `ijg75`, `ijg85-444`, `moz60`, `moz80`,
`webp60`, `webp80`, `png8`, `css-shift1x`, `css-shift0.5`, `img-shift1y`, `img-shift1x1y-moz80`
and `mask-webp75`.

## How to run

```sh
npm install
npx playwright install chromium   # once, if Playwright's Chromium is not installed yet
npm run bench                      # all 124 scenarios, about 1 minute
npm run bench -- --filter blog     # only scenarios whose id or group contains "blog"
npm run bench -- --verbose         # print the top findings of every scenario
npm run bench -- --set holdout     # the held-out set only (see below), about 25 s
npm run bench -- --set field       # 90 mistakes on fuller pages, tuned on, about 2 minutes
```

The console shows one line per scenario (`TOP1`, `ANY` (matched only below the top), `MISS`,
`CLEAN`, `NOISY`, `ERROR`) with the top findings of every miss, then a table per group. The run
writes:

- `bench/results/latest.json`: the summary, per-group and per-noise-variant numbers, and every
  scenario's result with its top findings.
- `bench/results/latest.md`: a short Markdown summary with the list of misses.
- `bench/results/pages/`: the generated HTML pages, so a miss can be opened in a browser.

`bench/results/` is gitignored. Results are deterministic on one machine (two runs in a row give the
same numbers); a different Chromium version, operating system or font set can change them.

## How to add a scenario

Pages are in `bench/pages.ts`, scenarios in `bench/scenarios.ts`.

1. To use a new page, add it to `MISTAKE_PAGES` (with the `M(id, css, body)` helper, 1000x700) or to
   `NOISE_BODIES` (1280x900, the body carries its own `<style>`). Page ids must be unique across both
   (the module throws otherwise). Keep pages self-contained: no external URLs, system fonts only.
2. Add a mistake with `mk(group, page, description, answers, { css, body, refNoise })`:
   - `css` is appended in a style tag after the body, so it wins over a rule of the same specificity;
   - `body` is a function from the clean body to the edited one (the module throws if it changes
     nothing);
   - `refNoise` degrades the reference first, for a mistake seen through a lossy design export;
   - `answers` is a list of `A(elementRegExp, category or categories, propertyRegExp?)`. Write the
     answer a person would accept, not what the tool prints today: allow every selector form that
     names the right element (for example `div.c(\.pro|:nth-of-type\(2\))`), and every category
     that describes the cause.
3. To add noise, add a `NoiseKind` to `NOISE_VARIANTS` or a new `noise` entry; the expectation is
   always "no medium or high findings".
4. Run `npm run typecheck` and `npm run bench -- --filter <your id>`, then a full run, and update the
   baseline below if the totals changed.

Keep the full run under about 5 minutes. A scenario costs 200 to 1000 ms.

## Held-out set

**Read this section before quoting any accuracy number.** The main set above is the tuning set: the
analyser was changed over many rounds until those 124 scenarios passed, and several of its
scenarios were written alongside the fixes. Its numbers therefore overstate real accuracy. The
held-out numbers below are the better estimate of what to expect on a page the tool has not seen.

A top finding can match an element and category while naming the wrong CSS property.
On 2026-12-21 this happened once in 40 held-out mistakes. The first suggestion was correct
under strict scoring in 25 cases, and 62 of 120 medium or high findings matched a strict
answer. A correct answer can appear alongside several secondary effects.

**The held-out set is partly seen since 2026-12-21.** See "How it was made blind" below. Use the
validation totals further down as a second, smaller check.

### What it is

`bench/holdout.ts`, run with `npm run bench -- --set holdout`. It writes
`bench/results/holdout.json` and `bench/results/holdout.md` instead of `latest.*`.

- 8 page kinds that the main set does not have: checkout form (1000x720), kanban board (1100x700),
  chat (1000x700), docs page with code blocks (1100x760), mobile profile (390x844), data table
  (1100x720), testimonials (1200x800) and settings (1000x720).
- 40 mistake scenarios, 5 per page: padding 4, margin 3, gap 3, font size 4, font weight 3,
  colour 3, border radius 3, width 3, missing element 4, extra element 3, wrong text 3,
  line height 2, border colour 2.
- 24 noise scenarios, 3 per page: an identical reference, a JPEG quality 80 reference and a
  reference shifted by one whole pixel.

### How it was made blind

- The pages, mistakes and expected answers were written without reading the analyser source
  (`src/analyze/`, `src/compare.ts`), from the README and the finding schema only.
- The expected answers name the element a developer would edit (or its container, for a missing
  element), with every category a reasonable reader would accept. They were fixed before the
  first run and not changed after it: the sha256 of `bench/holdout.ts` was the same before the
  first run and after the second.
- Nothing in `src/` was changed against these scenarios. Do not tune the analyser on them; use them
  to check that a change made for the main set generalises. When a held-out scenario starts to
  drive changes, it is tuning data, and a new held-out set is needed.
- **2026-12-21: two cases were looked at.** A check run in the middle of that round showed two
  settings-page cases worse than before (a heading margin and a row label font size). Which
  finding ranked first in those two cases was read. The same kinds of mistake were then written on
  development pages (`bench/develop.ts`, group `later`, answers fixed before their first run), and
  the fix was made against those. No held-out page, selector, text or answer appears in `src/` or
  `test/`, and no answer was changed. Even so, two of the 40 cases have informed a change, and the
  held-out run also prints the findings of every miss, which were on screen during the final
  verification after the analyser was frozen. Treat the set as partly seen: its figures are no
  longer a clean estimate. The separate sealed measurement below predates the new layout changes.

### Frozen application split, 2026-12-21

Four original applications in `bench/sealed.ts` are entirely separate from development. Each has five single edits, a self comparison, a JPEG export and a one-pixel shift. The pre-run SHA-256 manifest in `bench/sealed.sha256` covers the fixtures, answers, scoring helpers, runner and original source. It identifies the baseline, so changed source files will differ today.

The single baseline run used Chromium 160.0.8195.19 with no errors. Both top and any-rank strict accuracy were 13/20 (65.0%). Medium/high precision was 19/56 (33.9%), compact precision 13/50 (26.0%), and noise-clean 12/12. The runner saves only totals and refuses a repeat when the result exists. No post-change score was collected. Retire this split to development if it informs a change. Four applications are too few to establish generalisation.

### Results

The newest totals are the rows of 2026-12-24. The tables by kind and by page below them are from
2026-12-21: later runs were read for totals only.

Measured with `npm run bench -- --set holdout` on Windows 10.0.19045,
Node 24.19.0, Playwright 1.66.0 and Chromium 160.0.8195.19. All 64 scenarios ran in
26.0 seconds with zero errors. The expected answers stayed fixed.

| Set | Mistakes | recall@1 | recall@any | Noise | noise-clean |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tuning set (main), 2026-12-24 | 64 | 98.4% (63) | 100.0% (64) | 60 | 96.7% (58) |
| **Held-out set, 2026-12-24** | 40 | **75.0% (30)** | **85.0% (34)** | 24 | **100.0% (24)** |
| Tuning set (main), 2026-12-21 | 64 | 98.4% (63) | 100.0% (64) | 60 | 95.0% (57) |
| Held-out set, 2026-12-21 | 40 | 65.0% (26) | 80.0% (32) | 24 | 91.7% (22) |
| Held-out set, 2026-12-18 | 40 | 62.5% (25) | 72.5% (29) | 24 | 91.7% (22) |

Noise on 2026-12-21: identical reference 8/8, JPEG 80 8/8, whole-pixel shift 6/8 (chat: a medium `content`
"renders differently" finding on a name; profile: a medium font-size finding at 0.96x).

| Mistake | recall@1 | strict@1 | recall@any |
| --- | ---: | ---: | ---: |
| Padding | 3/4 | 3/4 | 4/4 |
| Margin | 2/3 | 2/3 | 2/3 |
| Gap | 2/3 | 2/3 | 2/3 |
| Font size | 3/4 | 3/4 | 3/4 |
| Font weight | 3/3 | 2/3 | 3/3 |
| Colour | 3/3 | 3/3 | 3/3 |
| Border radius | 2/3 | 2/3 | 3/3 |
| Width | 1/3 | 1/3 | 3/3 |
| Missing element | 1/4 | 1/4 | 1/4 |
| Extra element | 1/3 | 1/3 | 2/3 |
| Wrong text | 2/3 | 2/3 | 2/3 |
| Line height | 1/2 | 1/2 | 2/2 |
| Border colour | 2/2 | 2/2 | 2/2 |

Against 2026-12-18 only three rows moved: width (0/3 to 1/3 first, 1/3 to 3/3 anywhere) and
padding (3/4 to 4/4 anywhere). Missing elements, extra elements, line height and gap did not
change on this set, although the same kinds improved on the development and validation pages.
Case by case, three got better (two from missed to found lower down, one from missed to first)
and none got a worse rank. In two cases a correct finding was lost or demoted without a rank
change: the kanban column width has two correct medium or high findings instead of three (and 8
instead of 13 in all), and for the extra hint on the settings page the correct finding is now low
(it still counts under "anywhere").

| Page | recall@1 | recall@any | noise-clean |
| --- | ---: | ---: | ---: |
| Checkout | 3/5 | 4/5 | 3/3 |
| Kanban | 1/5 | 2/5 | 3/3 |
| Chat | 2/5 | 4/5 | 2/3 |
| Docs | 4/5 | 4/5 | 3/3 |
| Profile | 4/5 | 4/5 | 2/3 |
| Table | 4/5 | 5/5 | 3/3 |
| Testimonials | 5/5 | 5/5 | 3/3 |
| Settings | 3/5 | 4/5 | 3/3 |

#### Strict scoring and precision

The original weight comparison is retained below. Before that fix, three top findings
matched the expected element but named font size for a weight change. One still does.

| Set | recall@1 | strict@1 | wrong@1 | strict@any | precision |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tuning set, before the weight fix | 98.4% (63) | 98.4% (63) | 0 | 100.0% (64) | 90.8% |
| Tuning set, after | 98.4% (63) | 98.4% (63) | 0 | 100.0% (64) | 90.2% |
| Held-out set, before the weight fix | 57.5% (23) | 50.0% (20) | 3 | 62.5% (25) | 35.9% |
| Held-out set, after | 57.5% (23) | 55.0% (22) | 1 | 70.0% (28) | 37.9% |
| Tuning set, flow analysis (2026-12-18) | 98.4% (63) | 98.4% (63) | 0 | 100.0% (64) | 90.2% (129/143) |
| Held-out set, flow analysis (2026-12-18) | 62.5% (25) | 60.0% (24) | 1 | 72.5% (29) | 40.7% (61/150) |
| Tuning set, width ownership (2026-12-21) | 98.4% (63) | 98.4% (63) | 0 | 100.0% (64) | 90.8% (129/142) |
| Held-out set, width ownership (2026-12-21) | 65.0% (26) | 62.5% (25) | 1 | 80.0% (32) | 51.7% (62/120) |
| Held-out set, edge followers (2026-12-21, review round) | 65.0% (26) | 62.5% (25) | 1 | 80.0% (32) | 52.1% (62/119) |
| Held-out set, bug fixes (2026-12-22) | 65.0% (26) | 62.5% (25) | 1 | 80.0% (32) | 53.4% (62/116) |
| Tuning set, shared causes and named backgrounds (2026-12-23) | 98.4% (63) | 98.4% (63) | 0 | 100.0% (64) | 93.5% (129/138) |
| Held-out set, shared causes and named backgrounds (2026-12-23) | 70.0% (28) | 67.5% (27) | 1 | 82.5% (33) | 56.8% (63/111) |
| Tuning set, causes on fuller pages (2026-12-24) | 98.4% (63) | 98.4% (63) | 0 | 100.0% (64) | 93.5% (129/138) |
| **Held-out set, causes on fuller pages (2026-12-24)** | **75.0% (30)** | **72.5% (29)** | **1** | **85.0% (34)** | **69.8% (60/86)** |

There are only 40 held-out mistakes. A rough 95% margin around 60% is ±15 percentage
points, even assuming independent cases. Several cases share each page. A change of a few
hits is within that uncertainty: one more first hit and three more hits anywhere are not, by
themselves, evidence of better accuracy. The clearer change is in what is reported besides the
answer: 120 medium or high findings on the 40 mistakes instead of 150, with one more of them
correct.

**Compact precision** counts problems as the MCP tools show them: findings grouped into
problems, the first 10 only. `npm run bench` prints it since 2026-12-21, scored like the token
benchmark (`element`, `on` or `rule` as the selector). Held-out: 42/91 (46.2%), from 40/109
(36.7%) on 2026-12-18. Tuning set: 65/76 (85.5%), from 65/77 (84.4%). The token benchmark gives
the same held-out figure from the real MCP responses.

### Development and validation sets

Added 2026-12-21, as a first small step towards the split in [V0.3-PLAN.md](V0.3-PLAN.md). Both
are far smaller than that plan asks for, they are not split by application, and they come from one
author and one style of page.

- **Development** (`bench/develop.ts`, `npm run bench -- --set dev`): 6 pages (invoice, gallery,
  article, admin, signup, agenda), 41 mistakes and 18 noise cases, aimed at the weak kinds (width
  and max-width in nested layouts, missing and extra items in repeated and wrapping layouts, line
  height, gap). The analyser was changed against this set, so it is tuning data. Answers were fixed
  before the first run of each case; five cases (group `later`) were added during the round.
- **Validation** (`bench/validation.ts`, `npm run bench -- --set validation`): 4 other pages
  (recipe, inbox, product, team), 24 mistakes and 12 noise cases. Only its totals were read: the
  run prints no finding of a miss unless `--verbose` is passed, and no case in it was used to
  change the analyser. It is still the same author's pages, so it measures less than a blind set.

| Set | recall@1 | recall@any | precision | compact precision | noise-clean |
| --- | ---: | ---: | ---: | ---: | ---: |
| Development, before the round | 44.4% (16/36) | 47.2% (17/36) | 12.2% (17/139) | - | 18/18 |
| Development, after | 85.4% (35/41) | 85.4% (35/41) | 50.0% (39/78) | 50.7% (36/71) | 18/18 |
| Validation, before the round | 37.5% (9/24) | 37.5% (9/24) | 6.8% (9/132) | - | 12/12 |
| Validation, after | 62.5% (15/24) | 62.5% (15/24) | 15.8% (15/95) | 21.7% (15/69) | 12/12 |
| Development, review round | 85.4% (35/41) | 85.4% (35/41) | 55.7% (39/70) | 57.1% (36/63) | 18/18 |
| Validation, review round | 66.7% (16/24) | 66.7% (16/24) | 21.3% (16/75) | 25.8% (16/62) | 12/12 |

Read it this way: the development figure overstates (the analyser was fitted to it); the
validation figure is the more honest of the two, and its precision is still very low. About 21 of
every 100 medium or high findings there named the planted mistake. Validation by kind, first
finding: width 4/8, gap 2/4, missing 4/4, extra 3/4, line height 2/2, other 1/2. Parent width and
gap stay the weakest kinds on pages the analyser was not fitted to; the width cases still carry 36
medium or high findings for 8 mistakes.

The review round (2026-12-21) changed the analyser only against new development probes
(`bench/dev-layout.ts`), not against any validation or held-out case: content and positions that
follow a box's moved edges, child widths inside a resized box, a fluid column beside a resized
fixed one, a centred box whose content moved to both sides, and wrapped labels of their own widths
whose gap changed. One known miss is kept as a probe: a text-only column whose ragged line ends do
not show how far its right edge moved.

Development misses that remain, and why: a column `gap` against a fixed-width neighbour column
cannot be told from that column's width without a visible edge (two cases); row padding is
reported as `row-spacing`, which the strict answer does not accept; a heading whose text rewraps
at another font size; and a font-size change in a row with mixed content.

The weight fix measures ink: scaling text keeps the ink per area, a weight change moves it by a
fifth or more, at the same text height, and bolder text is wider. It was built on its own fixtures
(`test/weight.test.ts`, `test/review4-analyzeB.test.ts`), not on the held-out pages, and measured
on both sets after each change (two changes, the second after an independent code review). It
fixes 2 of the 3 held-out font-weight mistakes. On the third (checkout labels 600 to 400) the
top labels match best at 1.05x to 1.07x with too little ink difference, so they are still called
font-size.
Noise rates did not change; tuning-set precision went from 90.8% to 90.2% (one more medium
finding across the 64 mistakes).

What the gap means: appearance findings on the element itself (colour, font weight, border colour,
most radius and padding changes) carry over to new pages. Layout changes whose effect is spread
over many other elements (width, missing elements, line height, a margin or gap that moves a
block) mostly do not: the tool reports where the pixels moved, not what was edited.

### Historical analysis of the held-out misses (2026-12-15)

These counts describe the original run, before the weight and flow changes.

From the 17 top-finding misses and the 2 noisy cases, grouped by the code path that produced the
top finding, most misses explained first. One miss can have two causes.

1. **Knock-on moves are not tied back to one cause (7 misses).** Leftover moved elements are
   grouped by an identical offset (`reportDisplacements` in `src/analyze/displacement.ts`). One
   edit that moves elements by different amounts (a centred `max-width`: left-aligned content
   moves one way and right-aligned content the other; a column gap: column 2 moves by g, column 3
   by 2g, with measured cards inside each) splits into several groups. None of them covers the
   container, so each moved child gets its own high `position` finding. The width rules that do
   name the cause (`sidebarWidth`, `centredWidth`, the edge walk) need a filled sidebar, a single
   multi-line centred text, or a box to the left, and `itemGaps` needs the items' own offsets to
   agree. Kanban column gap, settings `max-width`, chat sidebar width and profile bio
   `margin-bottom` fail this way; settings row-label font size, settings extra hint and kanban
   column width rank the knock-ons first.
2. **Ranking is by severity and confidence only (6 misses, all ranking).** `compareImages` sorts
   findings by severity, then confidence (`src/compare.ts`). `demoteSideEffects` and
   `demoteContainerEffects` demote some effects, but a measured child size (a card 28px narrower)
   or a measured move is high/high, while the cause is often estimated at medium. Severity comes
   from the pixel delta (`severityForPx`: under 4px is low), so a 4px radius change on three
   inputs never reaches the top. Affects kanban column width, settings label font size, settings
   extra hint, testimonials quote line height, checkout input radius and table cell padding.
3. **Missing and extra elements are named on the list or the region, not on the item (5 misses).**
   `listGap` (`src/analyze/rows.ts`) reports `missing-element` on the list whose child is gone
   (`div.st`), and the region fallback names the deepest current element around the empty area
   (`elementAt`, `div.co`). When the slot left behind is flat it becomes `margin-top` or
   `padding-bottom` of the neighbour instead (chat timestamp divider, settings hint). An extra
   inline item that wraps (a tag in a card) is reported as a moved tag. Affects checkout secure
   note, settings missing row, chat timestamp divider, kanban extra tag and settings extra hint.
4. **Line height is measured only for text that no longer matches (3 misses).** `textRender`
   (`src/analyze/text.ts`) reads line pitch only for unmatched text. A paragraph whose lines still
   match shows up as its card's height or the next element's `margin-top`; one that does not
   match can get a generic `content` finding or a false border radius. Multi-line text with a
   fixed `line-height` (a code block) cannot match any font-size scale, so a 13 to 14px font
   change in `pre` became `content` and `line-height`. Affects chat bubble line height,
   testimonials quote line height and docs code font size.
5. **Font-size search fits at the edge of its range and close to 1 (1 miss, 1 noisy).**
   `SCALES` (`src/analyze/constants.ts`) starts at 0.67; a small pagination label matched at
   exactly 0.67x and outranked the correct row-spacing finding (table). A whole-pixel shifted
   reference gave a medium font-size finding at 0.96x (profile). A fit at the bound or within a few
   percent of 1 is weak evidence.
6. **Changed text in repeated items.** A one-word change in a kanban card gave only a low
   `visual-difference` on a different card, because the cards share most of their pixels.
7. **Row-spacing selector of mixed rows.** `stackedRows` names rows with different selectors
   `list > *` (`tbody > *`); the diagnosis was right but the selector names no real element.

## Results on the tuning set, 2026-12-21

The totals of 2026-12-24 are under "Token use" below: 63/64 first, 64/64 anywhere, 58/60 clean. This section keeps the detail by group.

Measured 2026-12-21 with `npm run bench` on the same machine and versions as the held-out
run. The 124 scenarios took 58.4 seconds with zero errors.

| Group | n | recall@1 | recall@any | noise-clean | mean non-low |
| --- | ---: | ---: | ---: | ---: | ---: |
| core | 30 | 100.0% (30) | 100.0% (30) | - | 1.83 |
| variant | 10 | 100.0% (10) | 100.0% (10) | - | 1.40 |
| noise-page mistake | 12 | 100.0% (12) | 100.0% (12) | - | 3.25 |
| noise-page mistake, degraded ref | 12 | 91.7% (11) | 100.0% (12) | - | 2.83 |
| noise | 60 | - | - | 95.0% (57) | 0.12 |
| **All** | 124 | **98.4% (63/64)** | **100.0% (64/64)** | **95.0% (57/60)** | - |
| *Earlier baseline* | 124 | *60.9% (39/64)* | *75.0% (48/64)* | *90.0% (54/60)* | - |

Mean non-low findings per mistake went from 2.84 in the earlier baseline to 2.219, and on noise pages from 0.65 to 0.117.
No group got worse.

Noise-clean rate per variant: every variant is clean in every case except `css-shift1x` 3/4 and
`css-shift0.5` 2/4. `img-shift1x1y-moz80` went from 1/4 to 4/4.

What is still wrong:

- `list/avatar radius 50%->6px [ref webp80]` (recall@any only): against a WebP 80 reference, one
  avatar gets a high `font-size ≈ 12px (0.73x)` finding first, and the correct radius findings are
  capped at low confidence because the reference is lossy.
- `dashboard/css-shift1x`: a medium `visual-difference` on the sidebar (`aside`).
- `modal/css-shift0.5`: a high `position` finding on the dialog (reference top-left estimated
  at (421, 137), current (420, 120)).
- `tabs/css-shift0.5`: a medium text `color` finding on a span.

These numbers come from synthetic pages, not real designs, and from the set the analyser was tuned
on. See the held-out set above for the better estimate, and the README limits.

## Baseline

Measured 2026-12-15 on Windows 10 Pro (10.0.19045), Node 24.19.0, Playwright 1.66.0 with Chromium
160.0.8195.19, design-inspector 0.2.0, before the last round of analyser changes. 124 scenarios in 50 s, 0 errors.
Kept for comparison; the misses listed below are the ones the later changes fixed.

| Group | n | recall@1 | recall@any | noise-clean | mean non-low |
| --- | ---: | ---: | ---: | ---: | ---: |
| core | 30 | 56.7% (17) | 70.0% (21) | - | 2.67 |
| variant | 10 | 40.0% (4) | 70.0% (7) | - | 1.80 |
| noise-page mistake | 12 | 75.0% (9) | 83.3% (10) | - | 3.58 |
| noise-page mistake, degraded ref | 12 | 75.0% (9) | 83.3% (10) | - | 3.42 |
| noise | 60 | - | - | 90.0% (54) | 0.65 |
| **All** | 124 | **60.9% (39/64)** | **75.0% (48/64)** | **90.0% (54/60)** | - |

Noise-clean rate per variant: every lossy export (JPEG, mozjpeg, WebP, PNG-8), the identical
reference, the whole-pixel shift and the masks are clean in every case. The misses are
`css-shift1x` 3/4, `css-shift0.5` 2/4 and `img-shift1x1y-moz80` 1/4 (table, dashboard, modal and
tabs pages).

Mistakes not found at the top (25), grouped by the cause visible in the top finding:

- A layout change is reported on its effects instead of its cause: the moved or resized neighbours
  come first (`pricing` grid gap and price font size reported as card sizes, `hero` max-width as a
  moved `p`, `login` input padding and button width as moved elements, `dash` and `dashboard`
  sidebar width as a moved heading, `dash` h1 margin as moved tiles, `article` h1 font size as a
  moved article, `feat2` icon size as a `div.cols` margin).
- Row spacing with a changed border or a large change is reported as moved rows
  (`blog` post padding 20->28, with and without the border), and a font-size change also gets a
  row-spacing finding first (`blog` meta font size).
- A missing element is reported as moved siblings (`features` and `feat2` missing icon, `pricing`
  missing list items).
- A larger or smaller corner radius on a small box is reported as `content` (radius 10->22) or only
  at low severity (radius 10->4), and on avatars as padding or font-size findings (`list`).
- List item added or removed: the card height comes first, the correct missing/unexpected finding
  second (`ulcard`, counted under recall@any).

## Token use

`npm run bench:tokens [label]` drives the real MCP server over stdio on local fixtures and
measures every response the agent reads. Characters are exact. Tokens are an **estimate**:
characters / 3.5 (cautious for JSON; English prose is closer to 4). No tokenizer was run and
nothing is sent anywhere, so these are not actual tokenizer counts.

Fixtures: five built-in pages (8 cards; 300 cards full-page; a mixed page with header, hero, tiles
and footer; 12 rows with 72- to 74-character generated class names, which the capture cuts to 60; a page with a JavaScript error and a
missing image, so warnings repeat every round), each run as first look, unchanged follow-up,
partly fixed follow-up, regression and success; plus all 40 held-out mistakes as first look,
unchanged follow-up and success (the clean page).

Measured 2026-12-21 with `npx tsx bench/tokens.ts final7`, against `final6` from earlier that day. The table uses the same character-based estimates as `final4`. No model tokenizer was run.

| Operation | n | Median | p95 | Max `final6` | Max `final7` | Target | Over |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| First look | 45 | 481 | 1228 | 1346 | 1299 | < 1300 | 0 |
| Unchanged follow-up | 45 | 166 | 223 | 227 | 227 | < 400 | 0 |
| Changed follow-up | 5 | 464 | 561 | 711 | 561 | < 650 | 0 |
| Regression | 5 | 505 | 620 | 791 | 620 | < 650 | 0 |
| Success | 45 | 140 | 155 | 155 | 155 | < 180 | 0 |
| Error | 1 | 59 | 59 | 59 | 59 | < 100 | 0 |

What `final7` changed: `progress.reason` is left out when it is the stock sentence of its status (the status and the skill's table say the same); on a follow-up, small problems that come after all big and medium ones are counted in `more` ("N small, to look at by eye: get_findings offset K") instead of being sent in full, as they already were when only small ones were left; and three fixed texts are shorter (the size-mismatch fix, the unexpected-element fix and the "not searched" warning). The first look still lists small problems. Some first-look savings also come from analyser changes that demote knock-on findings, so not every token saved is a format change. Across all 150 responses of `final7`, every selector reference decoded and every problem was listed, counted as unchanged or counted in `more`. Of the 150 responses whose problem count matched `final6`, 145 listed the same ids, 4 moved small problems to `more`, and 1 (a partly seen page, not inspected individually) differs through the analyser change.

The tool definitions cost an estimated 1,277 tokens. The skill description costs 110 and the body costs 2,638, down from 2,662 (one sample problem fewer in the example message). These costs are separate from response sizes.

Both inspection and `get_findings` can send a zero-based selector table. The table applies only within that response and only to selector fields. It is omitted if it would enlarge the JSON. Across 150 result payloads, 19 tables saved 729 characters in total. Decoding the references reproduced all 307 displayed findings from `final4`, with no changed ids, severity, selectors, group membership fields, warnings or pagination text. This comparison checks preservation of the displayed output. It does not establish that every original group was correct.

With `final6`, the 300-card first look and changed follow-up and the long-selector regression were over budget; with `final7` none is. Short or distinct selectors offer little reuse. Combining different diagnoses or pointing at another element's advice could direct edits to the wrong place. The result keeps those problems separate.

A four-call loop (first look, unchanged check, partial fix, success) fell from 2,225 to 2,217 estimated tokens on eight cards and from 2,426 to 2,422 on 300 cards. The 40 partly seen first looks went from 22,947 to 22,895.

The scorer resolves the selector references before matching. The partly seen compact responses scored 26/40 recall@1, 25/40 strict@1 and 32/40 strict@any. Precision among the first ten displayed medium or high problems remained 42/91 on that set and 65/76 on the tuning set. Raw precision counts individual findings.

**2026-12-22, `final8`**, after the bug fixes and the new tools. Largest first look 1293, unchanged 225, changed 559, regression 741 (target 650: missed, because a problem that is only half fixed is now reported again instead of as fixed), success 154. The tool list grew from 1,277 to 1,999 estimated tokens (target 1,300: missed) with `test_fix` (420), `run_check` (211) and `get_evidence` (86). The skill body grew from 2,638 to 2,951. `checks.md` is read only when a check is used.

**2026-12-23, `final9`**, after the tool texts were shortened. The tool list went from 1,999 to 1,299 estimated tokens (target 1,300) and now has eight tools. Largest first look 1,325 (target 1,300: one of 45 is over it), unchanged 225, changed 559, regression 592 (target 650), success 154. The skill body is 3,013.

**2026-12-23, all sets.** `inspect` now puts a cause that the boxes show first, and names the box whose background changed. The code was frozen on the public sets before the partly seen and validation sets were run, once, for their totals.

| Set | Strict first | Any rank | Correct of all medium and high | Compact precision | Noise-clean |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tuning | 63/64 → 63/64 | 64/64 → 64/64 | 129/142 → 129/138 | 65/76 → 65/73 | 57/60 → 57/60 |
| Development (tuned on) | 35/41 → 38/41 | 35/41 → 38/41 | 39/63 → 48/62 | 36/56 → 41/52 | 18/18 → 18/18 |
| Partly seen | 25/40 → 27/40 | 32/40 → 33/40 | 62/116 → 63/111 | not kept → 43/82 | 22/24 → 22/24 |
| Validation | 16/24 → 16/24 | 16/24 → 16/24 | 16/75 → 16/73 | not kept → 16/56 | 12/12 → 12/12 |

Two more first hits in 40 are within the uncertainty described above. On validation almost nothing changed: about four of five medium and high findings there are still side effects. With `--trials` (public sets only, since a trial opens the page again) wrong medium and high findings go from 9 to 3 on the tuning set and from 14 to 12 on the development set, with the same correct ones; the median run took 839 ms instead of 406 and 808 instead of 392. Without the shared causes (`--no-causes`) the development set gives 35/41 and 39/63.

**2026-12-24, all sets.** This round started from a check on fuller pages, which the earlier sets did not have: a store, a dashboard, a mail app, documentation and a booking form, with nested grids, tables, forms and long lists. The version of 2026-12-23 did far worse there than on the small pages.

- **Field** (`bench/field`, `--set field`): 90 mistakes on five such pages. The analyser was changed against them, so they are tuning data.
- **Field, unseen** (`bench/field-unseen`, `--set field-unseen`): 64 mistakes on four others. Pages and answers were written in a separate step, their checksums were recorded, and nobody working on the analyser read them. The old version was run once on them, and the new one twice, each time after the code was frozen and for totals only. The run prints no finding of a miss unless `--verbose` is passed.

The held-out and validation sets were run at the same two moments, also for totals only.

Why twice: a last review, after the first freeze, found real defects, some of them made in this round. For example, a wrong gap hid a wrong font size in the same cards, and rows 3px too close counted as done although the last one was 27px off. They were fixed on new small pages, the code was frozen again, and everything was run again. The table shows the second run. In the first run the unseen set gave 34/64, 52/64, 77/171 and compact 62/126; validation gave 20/24, 21/24, 25/33 and 21/29; the tuned field pages gave 182/243 and 126/180; the other rows were the same. So hiding fewer real mistakes cost a few more side effects.

| Set | Strict first | Any rank | Correct of all medium and high | Compact precision | Noise-clean |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Field, unseen** | 32/64 → 34/64 | 45/64 → 52/64 | 65/291 → 77/176 | 53/205 → 62/130 | none in the set |
| Field (tuned on) | 42/90 → 78/90 | 56/90 → 89/90 | 109/520 → 181/248 | 86/350 → 126/186 | none in the set |
| Tuning | 63/64 → 63/64 | 64/64 → 64/64 | 129/138 → 129/138 | 65/73 → 65/73 | 57/60 → 58/60 |
| Development (tuned on) | 38/41 → 41/41 | 38/41 → 41/41 | 48/62 → 53/57 | 41/52 → 43/47 | 18/18 → 18/18 |
| Partly seen | 27/40 → 29/40 | 33/40 → 34/40 | 63/111 → 60/86 | 43/82 → 40/64 | 22/24 → 24/24 |
| Validation | 16/24 → 20/24 | 16/24 → 21/24 | 16/73 → 25/36 | 16/56 → 21/31 | 12/12 → 12/12 |

Read it this way:

- The clear gain on unseen pages is less noise. Wrong medium and high findings fell from 226 to 99, and a correct one is somewhere in the list for 7 more of the 64 mistakes.
- The first finding is right in 34 of 64, two more than before. That is within chance. The rise from 42 to 78 on the tuned pages did not carry over: most of it is fitted to those pages.
- On the partly seen set three correct findings fewer are shown, next to 22 fewer wrong ones.
- One limit of the procedure: `npm run bench:tokens` also prints a compact total of the partly seen set, and it was run once before the freeze (28 of 40 first). No case was shown and nothing was changed because of it.
- The pages come from one author and one style again, and each has one mistake. Real pages have several.

The median comparison took 442 ms on the tuning set and 406 ms on the development set (406 and 392 on 2026-12-23), and about 0.8 s on the fuller pages. Times differ by more than 10% between runs. Token use: largest first look 1,284 (target 1,300), unchanged 225, changed 559, success 154. The largest result after a regression is 665 (target 650: missed by two of five).

**2026-12-24, second round (public pages and new unseen pages only).** The held-out, validation and field-unseen sets were not run in this round, so their figures above are from the version before it. Three new pages (60 mistakes, 12 pairs of two mistakes at once, 33 comparisons with nothing to find) were written in a separate step and read by nobody who works on the analyser. They were run for totals only: the old version once, the new one twice, because a public case led to one more fix after the first run. Both runs of the new version gave the same totals.

| Set | Strict first | Any rank | Correct of all medium and high | Compact precision | Noise-clean |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Three new pages, unseen** | 42/60 → 47/60 | 49/60 → 53/60 | 90/146 → 95/145 | 58/102 → 63/101 | 33/33 → 33/33 |
| Three new pages (tuned on) | 39/60 → 59/60 | 45/60 → 60/60 | 90/143 → 111/132 | 52/100 → 71/91 | 33/33 → 33/33 |
| Field (tuned on) | 78/90 → 79/90 | 89/90 → 89/90 | 181/248 → 181/246 | 126/186 → 126/184 | none in the set |
| Tuning | 63/64 → 63/64 | 64/64 → 64/64 | 129/138 → 130/139 | 65/73 → 66/74 | 58/60 → 58/60 |
| Development (tuned on) | 41/41 → 41/41 | 41/41 → 41/41 | 53/57 → 52/55 | 43/47 → 44/47 | 18/18 → 18/18 |

With two mistakes on one unseen page, 18 of the 24 mistakes are now named by a medium or high finding (14 before), and the first finding is one of them in 9 of 12 pairs (6 before).

Read it this way:

- Five more first hits in 60 on unseen pages is a small gain on a small sample. The rise from 39 to 59 on the tuned pages is mostly fitted to them.
- The gain is in finding more, not in saying less: about a third of the medium and high findings on unseen pages are still not the mistake.
- The scoring checks the element, the category and, where the answer lists one, the property. It does not check whether the value is right.
- One correct finding fewer on the development set is the same mistake told once instead of three times.
- The step that explains the findings takes about 0.2 s more on a page of 481 elements and 0.5 s more on one of 1,201, which is 3 to 5% of the whole comparison.
- Token use on the five public token cases: largest first look 1,233, unchanged 225, changed 559, regression 642, success 154. All are within their targets.

**2026-12-22, all sets after the bug fixes** (strict first, correct and all medium or high findings, clean): tuning 63/64, 129/142, 57/60; partly seen 25/40, 62/116, 22/24; development 35/41, 39/63, 18/18; validation 16/24, 16/75, 12/12. No set lost a correct finding.

### The visual debugger

Measured 2026-12-24 with `npx tsx bench/debug.ts` and `npx tsx bench/debug.ts dev`. One mistake per page, clean reference images only.

| Set | First cause right | Trial-supported | Of those right |
| --- | ---: | ---: | ---: |
| Main (not used to build the debugger, but used to tune the findings it falls back on) | 52/52 | 34 (was 26) | 34 |
| Development (the debugger was changed against it) | 41/41 (was 35/41) | 27 (was 15) | 27 |

A cause without a trial is counted by element and category, which is more lenient than strict@1 above, so the first column does not compare with it. These are the same synthetic pages as above. On its first run the debugger got 19 of the 41 development cases right and supported 5 wrong causes; the fixes after that were general (no fixed height on a box with content, alike boxes matched across parents), but they were found on these pages. After an independent review the rule for `trial-supported` became stricter (the change has to remove most of the error and put its own target right), which lowered the count from 48 to 42 on both sets together. It was 40 on 2026-12-23, 41 earlier on 2026-12-24 and is 61 now, and all 61 are right. A case takes about 1.4 s instead of 1.2 s. The held-out, validation and sealed sets were not used.

### Paired results for the additional layout checks

| Set | Strict first, before → after | Any rank | Raw precision | Compact precision | Noise-clean |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tuning | 63/64 → 63/64 | 64/64 | 129/142 | 65/76 | 57/60 |
| Partly seen | 25/40 → 25/40 | 32/40 | 62/120 | 42/91 | 22/24 |
| Development | 35/41 → 35/41 | 35/41 | 39/78 | 36/71 | 18/18 |
| Validation | 15/24 → 15/24 | 15/24 | 15/95 | 15/69 | 12/12 |

All other columns also stayed unchanged. No case lost a strict hit or a correct medium/high finding by count. The new development probes are separate from these denominators.

After the review round of the same day (edge followers, see above): Tuning 63/64, 129/142, 65/76, 57/60 (unchanged); Partly seen 25/40, 32/40, 62/119, 42/90, 22/24; Development 35/41, 35/41, 39/70, 36/63, 18/18; Validation 16/24, 16/24, 16/75, 16/62, 12/12. Only totals were compared on the partly seen and validation sets. They exercise nested owners, fixed-side gaps, wrapping labels, fractional leading and independent edits. Their results do not show a broader accuracy gain.
