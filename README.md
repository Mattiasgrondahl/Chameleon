<img src=".claude-plugin/icon.png" alt="A colourful chameleon on a branch" width="120">

# Design Inspector

Give your coding agent eyes. Design Inspector compares a reference design image with your running web page and tells the agent what is off, element by element (measured from the page where it can, a rough guess from the image where it cannot), then checks whether each fix helped.

```
3 things to fix (2 big, 1 medium), 1 small one you can ignore
  1. Big difference: The padding is off (div.card): the design has padding top ≈ 24px, bottom ≈ 24px, left ≈ 24px; your page has padding top 12px, bottom 12px, left 12px
  2. Big difference: The background colour is different (button): the design has background-color ≈ #2563eb; your page has background-color #dc2626 (rgb(220, 38, 38))
  3. Noticeable: The corner rounding is different (div.card): the design has border-radius ≈ 11px; your page has border-radius 0px
```

(Shortened output of `npm run example`, a card with three deliberate mistakes. The true radius is 12px: values marked ≈ are read off the image.)

> **Status: v0.2, early.** Works on web pages in Chromium-based browsers. Tested on controlled examples, not yet on many real projects. Feedback and bug reports are very welcome.

## Quick start

1. **Install the plugin.** `/plugin marketplace add Mattiasgrondahl/Chameleon`, then `/plugin install design-inspector@design-inspector-marketplace`. Claude Code installs the npm dependencies itself from `package-lock.json`. Details are under [Install](#install).
2. **Start your page** (for example `npm run dev`) and have your design image ready (a PNG export at 1x size).
3. **Run `/design-inspector:check design.png http://localhost:3000`.** It lists what is different and changes nothing. Run `/design-inspector:fix` to have Claude propose fixes; it edits only after you say yes.

Slash commands:

| Command | What it does |
|---|---|
| `/design-inspector:check` | Looks only, changes no code. Takes a design image and a URL, only a page, two images, or your own words ("does it break on phones?", "why?", "check again"). |
| `/design-inspector:preview` | Tries a change in a throwaway page and says what it fixes and what it breaks. |
| `/design-inspector:demo` | Shows on a sample page how it works. |
| `/design-inspector:fix` | Inspects, shows what it would fix and in which files, and asks. After your yes it fixes only that, re-checks, and stops when done or stuck. Things only you can decide (font weight, a 1x export) go to a "Needs you" list. |
| `/design-inspector:report` | Opens the newest report and sums it up in 3 lines. |
| `/design-inspector:example` | Runs the bundled example (read from the plugin folder) so you can see it work. |

## See it in half a minute

Run these in a clone of this repository. (A packed copy, made with `npm pack`, has no lockfile and no scripts. Install that one in a project and run `npx design-inspector demo`.)

```bash
npm ci                  # once
node dist/cli.js demo
```

It breaks a sample page on purpose, finds the mistake, tries three corrections and shows which one also holds on a phone. It uses nothing of yours. In Claude Code, after installing the plugin: `/design-inspector:demo`. To play with it yourself, open `examples/playground/index.html`.

Then check your own page. Give its path or address, for example `C:/my-site/index.html` or `http://localhost:3000`. You need to remember one word:

```bash
node dist/cli.js check index.html              # does it break at any window width?
node dist/cli.js check index.html design.png   # what differs from the design?
node dist/cli.js why                           # why, and what is connected?
```

Without a command it shows a short menu. In Claude Code, just ask: *"does this page break on phones?"* All commands are on [one page](docs/COMMANDS.md).

## How it works

1. Captures your page with Playwright under fixed conditions (pinned viewport, device pixel ratio 1, entry animations finished and infinite ones cancelled, fonts loaded) plus a DOM snapshot with computed styles.
2. Diffs it against the reference image with a colour-aware pixel diff that ignores anti-aliasing.
3. Locates each element of your page in the reference image (normalised cross-correlation), then measures padding, position, size, corner radius, colour and font size from where things actually are.
4. Reports findings with a CSS selector, the property, expected vs actual values, severity, confidence and a `basis`: **measured** (from the DOM or pixels) or **estimated** (read off the reference image, marked ≈). To save tokens the MCP result sends `basis` only when it is measured.
5. Tracks iterations: each run says whether the last change **improved**, **regressed** or **stalled**, and when to stop.

Everything runs locally. No account, no API key, no upload. The engine does not use AI; the Claude Code plugin lets Claude act on the findings.

## Install

You need Node 20.10+ and a Chromium-based browser. Google Chrome or Microsoft Edge work. Otherwise run `npx playwright@1.66.0 install chromium --no-shell` (the version must match the Playwright in `package.json`, or the downloaded browser build is not found).

### As a Claude Code plugin

```
/plugin marketplace add Mattiasgrondahl/Chameleon
/plugin install design-inspector@design-inspector-marketplace
```

The path of a local copy of this repository works in the same place.

The repository does not contain `node_modules`. When it installs a plugin from a marketplace, Claude Code installs the dependencies from `package-lock.json` itself (the author checked this with Claude Code 2.1.335 on Windows: `doctor` passed all checks in the installed copy). If that step was skipped or failed, the server stops with "playwright is not installed. Run `npm ci` ..."; run `npm ci` once in the installed plugin folder.

Then ask Claude something like *"make my page match design.png"*. You do not have to name the image or the port: the skill first calls `find_inputs` to look for design images in the project and dev servers on localhost, and says what it picked ("Design: X / Page: Y"). If no dev server is running, it shows you the start script and asks before running it.

Claude then inspects and shows the problems in plain words, with the fixes it proposes and the files it would change. **It edits nothing until you say yes.** After your yes it fixes only what you approved, re-inspects, stops when done or when progress stalls, and ends with a fixed summary (Result, Fixed, Left alone, Needs you, Check yourself, Undo). Your other uncommitted changes are left alone, and Undo reverts only Claude's edits. Say "just check" or use `/design-inspector:check` if you only want the list.

### As an MCP server for other agents

```bash
git clone https://github.com/Mattiasgrondahl/Chameleon.git && cd Chameleon && npm ci
claude mcp add design-inspector -- node "$(pwd)/dist/cli.js" mcp
```

Tools:

| Tool | What it does |
|---|---|
| `inspect_design` | Page URL vs reference image, with DOM analysis. Use when a page should look like a design and does not. |
| `compare_screenshots` | Two images, pixel-only. Use only when you already have both. |
| `find_inputs` | Read-only. Lists likely design images in the project (build and cache folders are skipped; at most 8 images, the best named first; `imagesFound` says how many there are, and any image can be given by its path) and dev servers answering on localhost, plus a start command from `package.json` when none answers. Page titles and file names are untrusted data. |
| `get_findings` | Read-only. More problems from the last inspection, by id or the next ones, read from the saved `report.json`; runs no new inspection. |
| `test_fix` | Tries single CSS changes in a throwaway page and says which one holds. Never edits files. |
| `run_check`, `get_evidence` | All other checks and their pictures: the ones under [Beyond comparing](#beyond-comparing), and stress tests, "why", previews, history, timing and approved parts ([docs/COMMANDS.md](docs/COMMANDS.md)). |
| `check_setup` | Makes no lasting changes (it starts a headless browser and writes then deletes a small temp file in the report folder). Checks Node, the build, Playwright, a browser that starts and a writable report folder; each failure comes with one plain fix. Same checks as the `doctor` command. |

`inspect_design` also takes `trials`, `waitUntil`, `timeoutMs`, `referenceScale` (for a 2x or 3x export, see Limits), `colorScheme` (`dark` for a dark-mode design) and `ignoreHTTPSErrors`. The two inspect tools return one status line (verdict, round, continue or stop) and one compact JSON block, kept small because the agent reads it on every round: `forUser` (up to 5 problems in plain words, the next step and the report path), `progress` (status, whether to continue, the reason, and the ids fixed since the last round), `matchRatio`, `warnings`, `counts` (findings, problems, unchanged) and the problems. One problem is one change of one property on related elements: the same element type (`div.card`) with the same expected and actual values. Unrelated elements with equal values stay separate problems. Each problem has a stable `id`, its `confidence` is the lowest of its elements, and it names its elements: `element`, or `on` plus `nth` (their 1-based `:nth-of-type` positions; `of` is how many elements share that selector path). A shared CSS `rule` is suggested only when every element on the page it could match is affected (counted generously, so it is never too wide), and only as a candidate to confirm in the source. Problems come most important first. On a follow-up in the same loop, only new and changed problems are sent in full; unchanged ones are listed by id and repeated warnings are counted. `maxFindings` counts problems (default 10, and 5 on a re-inspection in the same loop, at most 200); `more` says how many are not shown and the offset at which `get_findings` returns them, without a new inspection. Images are never sent; `report.json` keeps every finding and `report.html` shows them with pictures. Token figures are in [docs/BENCHMARK.md](docs/BENCHMARK.md#token-use). The MCP tools open only local dev servers (localhost, 127.0.0.1, ::1) or HTML files in the project, read only inside the project folder (and the plugin's `examples/`), never open secret-looking files (`.env`, `.git`, keys), and write reports only inside `.design-inspector/`. See [Privacy and safety](#privacy-and-safety) and [SECURITY.md](SECURITY.md).

### As a CLI

```bash
npm ci
node dist/cli.js inspect --reference design.png --url http://localhost:3000
node dist/cli.js compare --reference design.png --current screenshot.png
node dist/cli.js doctor    # checks Node, the build, the browser and the report folder; exit 1 if a check fails
```

The short commands `check`, `demo`, `stress`, `why`, `preview`, `history`, `speed`, `library`, `allow` and `help` are explained in [docs/COMMANDS.md](docs/COMMANDS.md), with their options: `--page`, `--image`, `--part` (or `--component`), `--recipe`, `--widths`, `--state`, `--states`, `--with`, `--budget`, `--again`, `--run`, `--finding` (or `--check`), `--change`, `--want`, `--timing`, `--against`, `--record`, `--role`, `--theme`, `--save`, `--json` and `--remove`. The commands below give full control and work as before.

`--url` takes an http(s) URL, a `file://` URL or a local HTML file path. A local path that does not exist is reported as such (exit code 2).

Options: `--width`, `--height` (default: the reference size; with `--full-page` a screen height instead: 900, or 812 below 768px wide, at most the reference height), `--full-page`, `--mask x,y,w,h` (repeatable, for dynamic content; width and height must be positive), `--wait <ms>` (extra settle time before capture), `--wait-until load|domcontentloaded|networkidle` (default `networkidle` for http(s), capped at 5 s after load so pages that poll or stream still get captured, with a warning; `load` for `file://`), `--timeout <ms>` (page load timeout, default 30000), `--threshold 0.1`, `--reference-scale 2` (the reference is a 2x or 3x export: shrink it by this factor first, 1 to 8), `--ignore-https-errors` (accept a self-signed certificate, local https dev server only), `--color-scheme light|dark` (the `prefers-color-scheme` the page sees, default `light`), `--browser auto|chromium|chrome|msedge`, `--out <dir>`, `--max-iterations 6`, `--reset`, `--fail-below 0.98`. Run `--help` for details.

Exit codes: `0` ok, `1` match ratio below `--fail-below`, `2` bad input (invalid option or mask, an unknown option (the message suggests the nearest one), unsupported URL, a local page file that does not exist, a page that cannot be reached (connection refused, unknown host, certificate error), a reference or screenshot that cannot be read or decoded), `3` runtime error. `doctor` exits `1` when a check fails. An unknown command suggests the nearest one.

The report starts with a one-sentence verdict (for example "3 things to fix (2 big, 1 medium), 5 small ones you can ignore") and a few next steps, and lists warnings in a "Check first" block next to the findings, for example when the reference looks like a 2x export, when the server answered with an HTTP error status (400 or higher, so the capture may show an error page), when the network never went idle, when a web font never loaded (the capture waits at most 5 s, then uses the fallback font), when the page threw JavaScript errors or files it needs did not load, when a dark design is compared with a page captured in light mode, or when `--full-page` chose the window height itself.

Each run writes `report.html` (side by side, diff, numbered findings), `report.json`, `history.json` and PNGs to `.design-inspector/`. It also writes a `.gitignore` into `.design-inspector/` (when it is missing) so the reports stay out of your repository. A custom `--out` folder that already exists is left alone.

The iteration history belongs to one task: the reference image, the page (origin and path; the query string and plain `#anchors` are ignored, `#/` hash routes count), the viewport, `--full-page`, the masks and the threshold. Changing any of these starts a new history. In `compare` mode the screenshot file name is not part of it, so numbered screenshots continue the same history.

Try the bundled example, a card with three deliberate mistakes. The `npm run` commands need a clone of the repository:

```bash
npm run example
```

Three more realistic demos (spacing and colour, missing text, several mistakes at once), each a small project with its own dev server and a note on what the tool really reports, are in [examples/demos](examples/demos/README.md).

### Beyond comparing

| Command | Answers |
|---|---|
| `design-inspector debug` | Which one CSS change to try first. Tested in a throwaway browser page, and rejected when it hides something, moves a part you protect (`--protect`) or breaks another width (`--control`). |
| `design-inspector check <kind> <spec.json>` | `lock` (protected parts unchanged), `stress` (widths where the layout breaks), `scenario` (first wrong state after clicks), `instructions` (what you drew), `regions` (boxes in an image), `style`, `game`, `motion`, `scene`, `video`. |
| `design-inspector check scene <spec.json>` with an `op` | For 3D work, from pictures and data you export: which size is wrong although the front looks right, light, surfaces, camera path, animation, effects and their timing. Guide: [docs/SCENES.md](docs/SCENES.md). |
| `design-inspector rewind <step> <component.json>` | "Yesterday's design, today's working search": save how one part looks, then bring back single paint properties of an earlier look and check that everything else still works. Guide: [docs/REWIND.md](docs/REWIND.md). |
| `design-inspector video <step> <video>` | What happens in a video file, how things in it move, whether your copy moves the same, and what a tutorial says when you add its transcript. Nothing is fetched. Guide: [docs/VIDEO.md](docs/VIDEO.md). |
| `design-inspector annotate` | Makes a local page to draw instructions on a screenshot. |
| `design-inspector approve <name>` | Makes a proposed lock or style the approved one. For you, not for an agent. |

```bash
design-inspector debug --reference design.png --url http://localhost:3000 --protect ".hud" --control 800 --try ".card { padding: 24px }"
```

Also for `debug`: `--selector` (one element) and `--trials`. With `inspect`, `--trials 3` tries the likeliest changes in a throwaway page and puts what held first (about twice the time; default 0).

Options of `rewind`: `record` takes `--label` and `--dry-run`; `history` takes `--page` for older looks; `preview` takes `--from`, `--fields` and `--rebind`; `plan` and `verify` take `--plan`; `forget` takes `--look`, `--plan`, `--plans` or `--all`, and removes nothing without `--yes`. Try it with `npm run example:rewind`. The 3D checks: `npm run example:scene`.

Options of `video`: `--from`, `--to` and `--at` (times such as `1.5s` or `1:05`), `--box`, `--detail`, and `--fps` for a folder of pictures. `effects` takes `--plate <time>`, a time without the effect. `compare` takes `--align`, `--camera` and `--effects`. `learn`, `ask` and `draft` take `--transcript`, `--title`, `--topic`, `--collection`, `--id`, `--video` and `--description`. `--keep-transcript` also remembers the words, and `--private` remembers nothing. `forget` takes an id, `--collection`, `--measurements` or `--all`, and removes nothing without `--yes`. `--seconds` limits how long a step takes. Try it with `npm run example:video`.

 For CI: `--fail-on high|medium|low`, `--summary <file>` (Markdown) and, for `check`, `--strict`. Agents get the same through the MCP tools `test_fix`, `run_check` and `get_evidence`. Details, specs and limits: [docs/CHECKS.md](docs/CHECKS.md). A demo to follow: [docs/DEMO.md](docs/DEMO.md).

## What it detects

| Category | Example | Basis |
|---|---|---|
| `spacing` | padding ≈ 24px vs 12px; the gap between items in a row; the spacing of every row in a list | estimated |
| `position` | element 24px too far right | estimated |
| `size` | width/height differs beyond the padding change; a sidebar that is narrower than in the reference | estimated |
| `color` | background or text colour | estimated hex vs computed style |
| `typography` | font-size ≈ 22px vs 28px; line-height of multi-line text | estimated |
| `border-radius` | ≈ 10px vs 0px; a corner that differs on a card that clips its content | estimated |
| `missing-element` / `unexpected-element` | content only in one image (also the first row of a list, or an extra icon in a card) | estimated |
| `content` | text that changed, renders differently in place (weight, font), or was not found near its spot | estimated, low confidence |
| `visual-difference` | any other differing region, with the nearest element: a colour change (with both colours), an edge that moved, or content that shifted | measured |
| `size-mismatch` | screenshot sizes differ | measured |

`position`, `size`, `missing-element`, `unexpected-element`, `content` and `visual-difference` findings usually have no `property`: the suggestion names what to check.

Knock-on effects (siblings pushed down by a bigger heading, text that wraps after a padding change) are marked low severity, ranked below their cause, and point at it. Every element finding must rest on differing pixels near it, so an estimate read off unchanged pixels is dropped.

Content that is only a pixel or two off, or half a pixel (a fractional position), gives low findings. A page-wide 1px offset does not keep the loop going.

When `selectors` is present, numbers in `element`, `on`, `rule` or `elements` refer to that response's array, starting at zero. This applies to inspection and each `get_findings` page. Strings are literal. Use problem ids across calls because the array can change.

## Limits

Read these before trusting a number.

- **Estimates are estimates.** Values read off the reference (≈) can be a few pixels off, especially corner radius. The CSS you write should use your design system's nearest value.
- **Use the same rendering.** The reference must be a 1x export in CSS pixels. `--width`/`--height` do not rescale it. A warning for a 2x or 3x reference fires when the reference is about twice or three times as wide as the page (when you pass `--width` or use `compare` mode), and with the default viewport when the image is exactly a common 2x or 3x export width (2880, 2560, 1170, ...). An unusual width (a 2x export of an 800px page is 1600px) is not caught, so check the image size yourself. Export again at 1x or pass `--reference-scale 2` (or 3) to shrink it first. For a full-page export taller than one screen, pass `--full-page` with `--width` set to the frame width. The window height then defaults to a typical screen (900px, or 812px below 768px wide) and the report says so; pass `--height` with the screen height the design was made for if it differs. Without `--full-page` the window is as tall as the whole reference, so `vh`-sized and fixed elements render at the wrong size. Fonts that differ between the design tool and the browser show up as differences.
- **Prefer a PNG reference.** A JPEG or lossy WebP reference is handled: the implementation is compressed the same way before comparing.
  - A JPEG is matched at its own quality, with libjpeg or mozjpeg tables, whichever it used. A WebP is re-encoded as WebP at the quality whose encoder settings match.
  - Colours of thin text are still approximate. Spacing, position and radius estimates of 6px or less get low confidence.
  - A reference whose compression cannot be reproduced (a JPEG with other tables, a WebP from another encoder) gets a warning. Its estimated colour, radius, spacing, position and content findings are then low, except clearly different colours.
- **Full-page captures** show parts that fade or slide in while scrolling as they end. Reveals made with a mask, horizontal carousels, pinned scenes and parallax can still show another moment than a visitor sees.
- **Masks** hide their area in both images. Elements almost entirely under a mask are not analysed, and findings that would read the mask paint are dropped.
- **Pixel match is not a quality score.** It is the share of pixels within the colour threshold. Flat backgrounds inflate it; small meaningful changes barely move it. Low-contrast lines and areas (a light grey border on white, a faint tint) are caught by a second, stricter pass, but only as lines or areas, not single pixels.
- **Font weight is a rough guess.** Text that is bolder or lighter at the same size gets a `font-weight` finding with a direction and a guessed value (current weight ± 200) when its ink, height and width all point at weight. Smaller weight steps can still be reported as a font size about 5% off, or as a `content` finding with the ink difference (1 of 3 held-out font-weight mistakes still is; see docs/BENCHMARK.md).
- **Not detected yet:** another font family or capitals set by `text-transform` (said only as text that looks different), italic text (can be missed altogether), underlines, line height of single-line text, border colour as a property when the box also moved or changed its size, the values of a shadow (a changed one is reported on its box, without a value), a border swapped for a shadow, which of two equal cards comes first, gradients, images that differ in content, responsive breakpoints (one viewport per run). A changed corner on a card that clips its content is reported without a radius value.
- Padding can only be measured on sides where content touches the edge (left-aligned short text says nothing about padding-right). The finding says which sides it could not measure.
- Letter spacing, line breaks and borders are read only where the pictures show them plainly: the letters of a line one by one, a line that is nowhere near its place in the other picture. Otherwise they stay a general finding on the box.
- Boxes with their own background (cards, and also buttons and badges) are measured fully. Cards drawn only by a border, gradient or shadow are not: a padding change there is reported from how far the content moved (top and left, or right for right-aligned content), but a change to the bottom padding or the height is not reported yet.
- Solid bars and other flat shapes without text are found when they are missing, extra or moved. A row missing from (or added to) a vertical list, the first row included, usually gives one finding (on the list, or on the extra row), not one move finding per row below it. A missing or extra item in a row of links (a nav) gives one finding too. Rows that each grew or shrank by the same amount give one row-spacing finding. Two rows are enough when both changed their padding. Items in a row whose offsets grow step by step give one `gap` finding on their parent: three or more side by side, or two that share the row's width. Two fixed-width items look the same as a margin on the second, so they get position findings.
- Elements that changed both size and colour may come back as low-confidence `content` findings. Changed text is reported as a `content` finding ("differs from the reference") when it is found in place, and as low-confidence content otherwise. Moves up to 160px are found by a wide search, for one element or many. An element moved further shows up as a missing element plus a low-confidence `content` finding.
- Large pages are analysed within a time budget (20 s). If it runs out, the report says which part was skipped; mask busy areas or fix the findings and inspect again.
- **Measured quality on synthetic pages, 2026-12-24.** The [held-out benchmark](docs/BENCHMARK.md#held-out-set) tests 40 single mistakes across 8 page kinds. Real designs are harder: do not expect this accuracy on them.
  - The first medium or high finding matched the expected element and category in 30/40 cases (75.0%). Requiring the right property where the benchmark checks it gave 29/40 (72.5%).
  - A correct finding appeared somewhere in 34/40 cases (85.0%). On unchanged pages, 24/24 comparisons (100%) produced no medium or high finding.
  - Precision was 60/86 (69.8%), so about 70% of medium and high findings identified the planted mistake. Check the proposed cause before editing. A neighbour can move because its container changed.
  - **Fuller pages, seen for the first time.** This is the figure to plan with. 64 mistakes on 4 busier pages were written apart from the tool and run for totals only, after the code was frozen: the first finding was right in 34/64 cases (53.1%), a correct one appeared somewhere in 52/64 cases (81.3%), and precision was 77/176 (43.8%). The version before got 32/64 (50.0%) first and 65/291 (22.3%) precision. So it now says far less that is wrong, but the first finding is right only about half the time. On 5 pages of the same kind that the analyser was changed against, the first finding is right in 78/90 cases (86.7%), which overstates.
  - **Latest round, 2026-12-24.** The figures above and the validation figures below are from the version before it; those sets were not run again. On three newly written pages that nobody working on the analyser read, the first finding was right in 47/60 cases (78.3%, before the round 42/60), a correct one appeared somewhere in 53/60 (88.3%), precision was 95/145 (65.5%), and 33/33 unchanged pages were clean. The benchmark checks which element and property is named, not whether the value is right.
  - These samples are small. A few more or fewer hits would change the percentages substantially.
  - **The held-out set is partly seen.** On 2026-12-21 two held-out cases got worse in a check run. Which finding led in those two cases was looked at, the same kind of mistake was written on development pages, and the fix was made there. No held-out page, selector, text or answer is used in the code or the tests, but the set has informed one change and is no longer a clean estimate. Every run since then was read for totals only.
  - **Validation set, totals only.** 24 mistakes on 4 further pages that were never used to fix a case: the first finding was right in 20/24 cases (83.3%), 12/12 unchanged pages were clean, and precision was 25/36 (69.4%). On the 6 development pages the analyser was changed against, the first finding was right in 41/41 cases (100%) and precision was 52/55 (94.5%), which overstates.
  - **Historical comparison.** Before the font-weight fix, recall@1 was 57.5% (23/40). The original review found that 3 of those 23 hits are wrong diagnoses, all confusing weight with size. In the current run the first finding has the right element and category but the wrong property once. On 2026-12-23 the held-out figures were 28/40 (70.0%) for the first finding, 27/40 (67.5%) strict, 33/40 (82.5%) anywhere and 63/111 (56.8%) precision. On 2026-12-22 the held-out figures were 26/40 (65.0%) for the first finding, 25/40 (62.5%) strict, 32/40 (80.0%) anywhere and 62/116 (53.4%) precision. On 2026-12-18 the held-out figures were 25/40 (62.5%) for the first finding, 24/40 (60.0%) strict, 29/40 (72.5%) anywhere and 61/150 (40.7%) precision.
  - On the tuning set, strict top accuracy was 63/64 (98.4%), recall at any rank was 64/64 (100%), precision was 130/139 (93.5%) and 58/60 noise cases were clean (96.7%). The analyser was developed on that set, so those figures overstate performance on new pages.
  - **The debugger** names one cause and tests it. On 93 public single-mistake pages its first cause was right in 93/93 cases, counted more leniently than above. When it said `trial-supported` (61 times) it was right every time. The six it used to miss were fixed on these same pages, so that figure overstates. All of them are synthetic with one mistake each: expect less on real pages.
  - **Sealed baseline before the latest layout changes.** On four new applications the original analyser scored 13/20 (65.0%) strict first diagnoses, 19/56 (33.9%) precision and 12/12 clean noise checks. We ran this split only once. It cannot measure improvement. See the [benchmark plan](docs/V0.3-PLAN.md).
- Tested in Chromium on Windows with synthetic examples. Results on other platforms and real designs are not yet verified at scale.

## Privacy and safety

Two modes, with different rules:

- **In Claude Code (the MCP tools the agent calls)**, the tool is restricted, because the agent may act on text it read somewhere:
  - **Pages:** only local dev servers (`localhost`, `127.0.0.1`, `::1`, `*.localhost`) or an `.html` file in the project. Redirects are checked too, so a local page cannot send the browser elsewhere. Add hosts you own with `DESIGN_INSPECTOR_ALLOW_HOSTS=staging.example.com`. Link-local and cloud-metadata addresses (`169.254.x.x`) are never opened.
  - **What the checks add:** `scenario`, and any check with `steps`, takes only listed steps (no scripts, no typing) on local pages, and lets the page contact nothing but your computer. A trial sets one plain CSS value in a page that is thrown away. No MCP tool can approve a lock or a style.
  - **What the page loads:** images, scripts and fonts from public hosts (CDNs, web fonts) load; requests to private-network addresses (`10.x`, `192.168.x`, ...), to host names that a lookup shows to lead to one, and to local files outside the project are blocked, with a warning. Resources from public names are fetched by the tool over a connection pinned to the checked address, so a DNS answer that changes in between is refused too; WebSockets may reach only local and listed hosts. SECURITY.md says what is still open (WebRTC, listed hosts).
  - **Files:** reads only inside the project (and the plugin's `examples/`); `DESIGN_INSPECTOR_ALLOW_PATHS` adds folders. Secret-looking files (`.env`, `.git/`, SSH and cloud keys, `*.pem`) are never opened, even inside the project.
  - **Writes:** reports only, only inside `.design-inspector/`.
  - **Code changes:** Claude edits only after you approve a shown list of fixes, and asks before running a start command from `package.json`.
- **The CLI** (`design-inspector inspect ...`) is your own command and is not restricted: it opens any URL or file you give it.

Both modes: the browser runs with Chromium's OS sandbox when the system allows it (it falls back without it, and says so for non-local pages), downloads and service workers are off, images over 64 megapixels are refused, and page text in findings is cleaned and marked as untrusted data. Screenshots and reports stay on disk in `.design-inspector/`, which gets its own `.gitignore`. Nothing is uploaded. Details and the threat model: [SECURITY.md](SECURITY.md).

## Development

```bash
npm ci
npm test          # unit tests, plus browser tests when a browser is available
npm run build     # dist/ is committed because the Claude Code plugin runs it directly
npm run bench     # quality benchmark: recall and noise numbers, about 1 minute
```

`npm test` runs at most 4 test files at once and gives each test 5 minutes, so a hung browser fails the run instead of stalling it.

See [CONTRIBUTING.md](CONTRIBUTING.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the [roadmap](docs/ROADMAP.md).

## License

MIT. See [LICENSE](LICENSE). Not affiliated with or endorsed by Anthropic.
