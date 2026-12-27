# Architecture

The engine is a plain TypeScript library with no AI dependency. The CLI and the MCP server are thin wrappers around `runInspection`. The Claude Code plugin is the MCP server plus a skill that tells the agent how to run the loop.

```
src/
  types.ts     Shared types: findings, regions, DOM elements, results
  errors.ts    The error for bad input, apart from capture.ts so that help and menu start without the browser library
  capture.ts   Playwright capture under fixed conditions, DOM snapshot, browser fallback, URL allow-list
  compare.ts   Decode, pad to a shared canvas, mask, pixelmatch, group regions, merge findings
  analyze.ts   Re-exports analyze/index.ts (the import path the rest of the code uses)
  analyze/     Element-level analysis (see below), one module per concern:
    index.ts         analyzeElements: runs the steps below in order; public exports
    types.ts         AnalysisInput, AnalysisResult, internal Anchor, Unit, Match, RGB
    constants.ts     Match thresholds, search limits, time budget, font-size scales
    context.ts       Ctx: input, luminance, shared state between steps, pixel helpers (hasDiff, samePixels, settleEdges)
    geometry.ts      Rectangles: clip, area, overlap, union, inset, coverage, elementAt
    pixels.ts        CSS colour and length parsing, dominant colour, ink colour, ink box, foreign share, matchFraction
    search.ts        Templates, normalised cross-correlation, search with coarse and refine passes, scoreAt
    locate.ts        Step 1: anchor elements, sibling consensus (1a), wide search (1b)
    appearance.ts    Step 2 font-size findings, step 4 colour findings
    containers.ts    Step 3: growBox, ringColor, cornerRadius, gapContent, container measurement
    flow.ts          Before step 5, check aligned widths, wrapping, line pitch and leading or trailing rows
    displacement.ts  Step 5: edge checks (edgesChanged, edgeHeld, rightEdgeShift), padding moves, grouped moves
    rows.ts          Step 5: missing or extra rows, row spacing, vertical gaps and column widths or gaps (one row or a wrapped grid)
    held.ts          Switches and bars whose outline is in place: their fill, knob, filled part and thickness
    owners.ts        Who owns a width: lifts widths of boxes that fill a wrapper onto the wrapper, centred widths, side padding of a page-wide box, drops follower widths
    slots.ts         Equal-size grids and variable-width wrapped labels, checked in reading order
    text.ts          Step 6: changed and unmatched text, textRender (line height, ink ratio)
    regions.ts       Step 7: remaining diff regions (corners, edge strips, missing or extra content)
    findings.ts      Finding builder, severity, wording helpers, dedupe, coveredBy
  history.ts   Iteration history and loop status (improved, regressed, stalled, done), history lock
  diagnose.ts  After the comparison: shared causes first, their side effects low
  shifts.ts    The space between what is stacked: which margin, padding, gap or height made everything below it move
  across.ts    The same from left to right: gaps, spreading, column widths, wrapping, text alignment
  reread.ts    A second look at elements that were not found: another font size, picture size or corner
  sharpen.ts   What can be read straight off both pictures: colours, borders that one side lacks, the width of outlined boxes, line height, a column that moved
  scrollbar.ts The scrollbar of a design that was photographed with one: found, left out and said in a warning
  smoothing.ts Text smoothed in another way (greys or colours, half a pixel lower), which is not a difference
  report.ts    report.json, report.html, text summary; staged report writes with rollback
  compact.ts   The MCP result: findings grouped into problems with ids, follow-up deltas, plain problems
  selectors.ts Response-local selector references for inspection and get_findings
  redact.ts    URLs and local paths as shown in warnings, errors, reports and history
  inspect.ts   runInspection: capture or load, compare, history, report
  cli.ts       inspect, compare, doctor and mcp commands
  mcp.ts       MCP server: inspect_design, compare_screenshots, find_inputs, get_findings, check_setup
  confine.ts   Keeps the MCP tools' paths and file: URLs inside the project folder; host rules, and the lookup of where a host name leads
  checks/      The visual debugger (debug, causes, paint) and the checks of `check` / run_check, one file each;
               run.ts is their one entry, verdict.ts the shared pass/fail/unknown and coordinates
  scene/       The operations of `check scene` for 3D work, one file each; common.ts measures pictures and
               draws evidence, export.ts reads the scene export and projects points
  front/       The simple commands: what exists, what was asked, whether it is allowed, saved checks and runs
  lab/         The checks of one part in a throwaway page: stress, why, preview, speed
  summary.ts   Markdown for CI and the --fail-on gate
  pinned.ts    Fetches a page's resources from public names with the address check inside the connection (DNS pinning)
  discover.ts  find_inputs: likely design images and dev servers on localhost
  doctor.ts    Setup checks shared by `doctor` and check_setup
skills/design-inspector/SKILL.md   Agent workflow: find inputs, inspect, fix, verify, stop, summarise
.claude-plugin/                    Plugin and marketplace manifests; plugin.json declares the MCP server (dist/cli.js mcp)
```

## Element analysis (analyze/)

1. **Anchor** every textured element (text, button, icon, image). Unchanged ones (no differing pixels) anchor at their own position. Others are first tried at the displacements that at least two elements already share (cheap on a long page where everything below a change shifted), then searched in the reference within 48px using zero-mean normalised cross-correlation on luminance, which tolerates uniform colour changes. A text leaf with its own background (button, badge) is searched by its text, so a padding change is not mistaken for a move. Flat shapes without text (a solid bar) are searched with a few pixels of their surroundings. Text elements that only match at another size are searched over scales 0.67 to 1.5, then refined in 0.01 steps, giving a font-size estimate. Right-aligned or centred text whose sideways offset is explained by a different text width is marked as changed text, not as moved. Content drawn half a pixel off (a fractional `left` or transform) matches a copy of the implementation averaged with its neighbour pixel and counts as in place. **Sibling consensus:** rows of near-identical content (a list, a table) can lock onto a neighbour row; when three or more siblings disagree, the displacement that fits all of them best is given to every sibling that fits it about as well. Elements still unmatched are then searched within 160px: the 3 largest are searched in full, and any displacement found (the consensus shifts first) is tried directly on the rest.
2. **Typography:** elements that only match at another size get a font-size finding.
3. **Containers** with an opaque background distinct from their surroundings (including buttons and badges, as containers of their own text) are measured in the reference by growing a box of their background colour around their located children. The implementation is measured the same way so systematic bias cancels. Padding comes from child-to-edge gaps. A side counts only when the child defining that edge was located at normal scale and touches the content edge. A wider gap that contains content becomes a `missing-element` finding instead of padding. Size, position, corner radius (diagonal walk at the corner) and background colour follow. When nothing inside a container moved, an edge of the grown reference box that differs from the current one is kept where it is unless the strip between them really changed, so JPEG noise or a faint separator cannot leak the box into a same-coloured neighbour. In a row of equal-height siblings the bottom gap follows the row, so it is not read as padding. A button or badge whose background matches its surroundings (an outline button) is measured inside its border, whose colour is read off the pixels of its top edge. Containers whose pixels are identical in both images are skipped.
4. **Colour** of each located element is compared at the matched position: the dominant colour for backgrounds, attributed to the element whose computed background matches, and the strongest 15% of ink pixels for text.
5. **Flow and displacement.** `flow.ts` checks for shared width changes, text reflow and missing or extra rows before grouping moves. It checks glyph positions on separate lines to estimate line-height and keeps independent horizontal movement. **Leftover displacement** is grouped by shared offset and attributed to the top-most moved elements, or to the lowest common ancestor when that explains the whole group. When that container's visible edge (border, gradient, shadow) stayed put, the content moved inside it, so the finding is padding (top and left, or right), not position. The edge test ignores other elements that touch it (a banner above a card), and a widened gap that holds new content is reported as a missing element instead. Rows at the end of a list that all moved down or up by the same amount (from the first row on, using the list's own top edge) give one `missing-element`, `unexpected-element` or margin finding instead of one move per row. For stacked rows, a measured container height change can distinguish a gap from a change in each row's height. For columns, the analyser checks visible right edges before deciding between a shared width and a gap. Containers are tested deepest first, so a padding change shared by sibling cards lands on the cards, and new content in a container whose edge held (an extra icon) is an unexpected element, not a move of the container. A strip along a filled box's right edge that only one image covers is a width finding on that box (a sidebar), not a move of its neighbour.
6. **Changed text** gets one `content` finding; **unmatched** textured elements become `content` findings, marked as likely side effects when inside a container with a spacing or size finding. Unmatched text drawn at the same place in the reference is compared line by line: a constant change in line pitch is a `line-height` finding; otherwise the finding says the text renders differently, with the ink ratio (heavier or lighter glyphs), since font weight is not measured.
   **Width ownership** (`owners.ts`, after step 3 and again after step 7). A block that fills its parent has no width of its own. Boxes that fill one transparent wrapper and are all wider or narrower by the same amount give one `width` finding on the wrapper; a centred text column whose content starts further left and ends further right is a width change, not a move; content that all sits the same distance sideways inside a box as wide as the page is that box's side padding. A width finding on a box that fills an element with a width or side-padding finding of its own, or a same-rule twin of it, is dropped. **Grid places** (`slots.ts`): same-size items of one parent are compared with the reference at their own place and at the place before and after, so one extra or missing item is one finding. An unmatched element where the reference shows plain background is an `unexpected-element`, unless the reference has like-sized content elsewhere that the page lacks (then it may have moved further than the search reaches).
7. **Remaining pixel regions** that stay inside the corner square of a box with a radius or border become a `border-radius` finding on that box (no value). The rest become `missing-element` / `unexpected-element` (texture only on one side, also measured with a 4px margin so flat shapes count) or `visual-difference` with the nearest element, downgraded when a sibling or ancestor has a layout finding. Findings that share a key are merged into one.

## Comparison details (compare.ts)

- A lossy reference (JPEG, or WebP with a `VP8 ` bitstream) is detected from its bytes. The implementation is put through the same loss, at its own size before padding, before the pixel diff.
  - JPEG: the quality and the libjpeg or mozjpeg table preset that best fit the reference's luma quantisation table.
  - WebP: a WebP re-encode (sharp's libwebp) at the quality whose VP8 frame header (quantiser, loop filter) matches the reference's.
  - Estimated spacing, position and radius findings with a delta of 6px or less then get low confidence (severity unchanged).
- When the loss cannot be reproduced (a JPEG with other tables, a WebP whose re-encode still leaves its blocks different), the reference is marked noisy. That means a warning, no strict pass, and estimated colour, radius, spacing, position and content findings at low severity and confidence. A clearly different colour keeps its severity.
- Masks are painted on both images after the degradation. Elements with 90% or more of their box masked are not analysed, and findings mostly over a mask or reading its grey are dropped.
- A second pixelmatch pass at 0.3 × the threshold finds low-contrast changes. Its extra pixels count only in runs of 8 or more along a row or column (lines and areas). All differing pixels at the strict threshold are the evidence an element finding needs: a finding with none in or near its region (or the box it left) is dropped.
- Position findings that sit after an element with a layout finding in the same container chain, along the shift, are demoted to low and point at that cause.
  - A typography or content cause must be able to push that far (a large enough font-size change, not a weight change).
  - A move whose sibling's width share the analyzer already took out ("reported separately") keeps its severity.
  - A list-level finding (gap, row spacing, missing or extra item) also covers the place its last item left.
- Uncovered regions are described by the colours of their differing pixels: a shift found by a small offset search, a clear colour change (at least medium, both colours named), a straight moved edge (at least medium), or the same colours in a different pattern. A shift of a pixel or two is low.
- When every finding is low but 1% or more of the pixels differ, one page-level `visual-difference` summary is added (medium, or high from 5%). Regions whose content only shifted do not count towards it: a whole-pixel shift of up to 3px, or, under a low element finding, half a pixel.
- When the two images differ in size, regions are only looked for in the shared extent, so a real change at the edge never merges with the padding band. The pixel match still counts the whole canvas, and a `size-mismatch` finding covers the rest.

- **The same page, drawn in another way,** is not a mistake. A design with other text smoothing, half a pixel or a row lower, with the page's scrollbar, or exported as JPEG or WebP at twice the scale gives no medium or high finding. A scrollbar and the loss of the format are taken out before the pictures are compared. Other smoothing and an offset of half a pixel are still listed, as low findings. An area counts as "smoothed in another way" only when it has text, the coloured fringes are a few pixels wide and the colours balance out, so another colour is never taken for it. When the compression cannot be repeated, the result asks for a PNG.
- **A screenshot request that is never answered** is repeated once after 20 seconds (`askedAgain` in `capture.ts`). Any other error is passed on.

## Loop control (history.ts)

Each inspection appends `{matchRatio, counts, score, keys, scoring, problems, warnings}` to `history.json`. `counts` are per problem (findings grouped as in the MCP result, `src/compact.ts`), score = 9 × high + 3 × medium + 1 × low, and `scoring` is the counting version: records of another version are not compared. `problems` maps each problem id to a signature of its values, so the next MCP result can send only new and changed problems. Finding keys (`category|selector|property`) give resolved and introduced lists. The report files are staged and renamed together, and the history is written only after them, under a `.history.lock` per report folder.

Inspections are ranked by the high and medium part of the score (9 × high + 3 × medium). Low findings only break a tie when the high and medium counts are equal. So more low findings never make a regression, and apart from the second case below, fewer low ones never hide an added medium or high one.

Two cases where a worse rank or a new big finding is still progress, both only when the pixel match rose by more than 0.2 points. First, a big problem that is not a move went away, another is left, and only move findings grew, each to a distance that some element was already off by (`onlyMovesGrew`). Second, a big finding went away, the whole score did not grow, and every big finding now is on an element that already had some finding, also a low one (`clearedOne`). A second mistake that was only seen through the first one gets its own name then, and can weigh more.

A worse rank, or a lower pixel match without a better rank, is `regressed`; so is a pixel-match fall of more than 2 points even when the rank improved. More low findings only, with a pixel match more than 0.2 points better, is `improved` (a finding split into child findings), otherwise `stalled`. `stalled` and `limit-reached` compare the page with the best earlier inspection (by rank, then pixel match) and say to revert to it when the page is worse. Stops: no high or medium findings, iteration limit (default 6; the reason says to revert when the last change regressed), or two runs in a row without progress.

The history is tied to a signature: the reference path, size and modification time, the page (origin and path, plus `#/` hash routes; query strings and plain `#anchors` are ignored; `current` in compare mode, whatever the file name), the viewport, full-page mode, the threshold and the masks. A different signature restarts the history. The report directory gets a `.gitignore` when the tool creates it.

## Claim recovery

Each lock token has its own claim directory. A contender publishes a directory containing a unique PID and nonce marker. A waiter checks the marker age and process before removing an abandoned marker by its exact name. It can remove only an empty directory afterward. A crash before publication can leave a staging directory. A live process with a reused PID can delay recovery. Avoid mixing older and newer writers in one output folder.

## Result size

After grouping and pagination, both MCP paths replace repeated selector strings with zero-based indices only when the JSON shrinks. The optional `selectors` array belongs to one response. Only `element`, `on`, `rule` and entries in `elements` can contain indices. Text stays literal, including numeric strings. Stable ids and saved reports are independent of this encoding. The token benchmark resolves references before scoring.

## Diagnosis checks

The flow pass checks nested width ownership, fixed column edges, and half-pixel line spacing. For wrapped labels it checks the painted runs against current boxes and verifies the unchanged labels across the edit. The 12 additional layout tests exercise these cases and negative controls. The original analyser scored 13/20 strict first diagnoses on the sealed applications. The updated analyser was never run on those pages.

## The debugger and the checks (checks/)

- **One capture path.** Trials, widths and scenarios run on `capturePage` with its request filter, through three options: `overrides` (values set before the screenshot), `layout` (computed layout per element) and `session` (more work on the open page). There is no second way to open a page.
- **Painted boxes.** The element analysis finds an element by its picture, so a box that changes size and place at once is lost. `paint.ts` finds areas of one colour in both images and pairs them in reading order, each region once. Equal numbers are needed on both sides; otherwise the group is reported as a difference in number.
- **Causes, then trials.** `causes.ts` only proposes. `debug.ts` tries each candidate in a new browser context and measures the same boxes against the same design. A failed guard outweighs any improvement.
- **Unknown is a result.** A required check that could not observe its subject makes the whole result `unknown`. Skipped, optional checks do not.
- **A page that is already too wide.** Every trial also looks at a narrower window. When the page is more than 10% too wide there today and the trial fails there, the result is `likely` with a note, not `trial-supported`, because that window cannot tell.
- **What the debugger knows reaches `inspect`.** `diagnose.ts` reads likely causes from the boxes of every inspection and puts a shared cause before its side effects, marked as not tried. For what is stacked it follows the page from top to bottom: where the distance to the design changes, one layout value between the two places changed, and all below it only moved. For a row it lays the items out again with another value and asks whether every item is in the design just there. With the option `trials`, `trials.ts` tells what a tried change really did: a finding becomes a side effect only when it went away in the page the change was tried on.

## 3D scenes (scene/)

- **One check, seven operations.** A spec of `check scene` with an `op` goes to `scene/index.ts`; without one it is the framing check of before. No new MCP tool: the tool list stays under its size target.
- **No 3D program.** The input is pictures and one JSON file per side that the user exports. Nothing in them is run, and picture paths stay inside the folder of the export. `examples/scene/` makes such exports with Blender, outside the plugin.
- **One outcome type.** Checks with a delta (current minus reference, in its own unit), then causes with a basis, what else would explain the same numbers, and the cheapest test. Kinds of measurement are never added up to a score.
- **Missing is not zero.** A hidden joint, a lost frame, a clipped highlight or a view without a scale gives `unknown`. Values are never read across a cut or a long gap.
- **Views kept apart.** `confirm` views are measured but never used for a cause, so they can still contradict it.
- **The author is somebody else.** `scripts/scene-loop.ts` shows a correction loop: it draws each try in a new folder, keeps a change only when no view that fitted breaks, and stops after three rounds.

## Videos (video/)

- **One check, eleven operations.** `video/index.ts` holds their specs, runs them and shortens replies. No new MCP tool. The guide for users: [VIDEO.md](VIDEO.md).
- **The browser is the decoder.** `open.ts` gives every input the same interface: `grab` for frames at given times, `every` for all frames of a range. A picture is always returned with the time that the file gives it. After a seek the browser can still show an earlier frame, so the frame is asked for its own time and drawn at the moment it is found. A new kind of input is one more function that returns a `VideoSource`.
- **Every frame once.** `demux.ts` reads the tables of an MP4 or WebM: place, size, time and kind of each frame, and never a picture. With them the browser decodes a file straight through (`VideoDecoder`), so no frame is missed. Before that is trusted, the first frame has to have the same time and picture as in the player. When the table holds anything unusual, or the two do not agree, each frame is looked up by its time in the player, which is slower. A table tells too where a file breaks off.
- **A video file is not trusted.** `demux.ts` runs outside the browser, so a file made to do harm meets fixed limits there: a part must end inside the part it lies in, one value is at most 64 kB, an MP4 has at most 32 MB of tables, and there are limits for the parts, the frames (500,000) and the time. A file beyond them is left to the player in the browser. `test/video-demux.test.ts` builds such files. A new field must be checked before memory is taken for it.
- **Times, not frame numbers.** Nothing assumes a fixed rate. Thresholds are in ms, and the distance between the frames around a moment is its uncertainty.
- **From pixels to numbers.** `signal.ts` and `timeline.ts` find events, `track.ts` follows a thing, `path.ts` cuts its way into movements, `easing.ts` fits curves, `camera.ts` and `effects.ts` do the same for the whole picture and for bursts. Each has "not known" as an answer.
- **Comparing.** `compare.ts` takes the offset from the one thing that starts first in the reference, and judges everything else against it. A curve's own length is used only when both curves are certain and agree with what the frames show. Brightness alone is never a match. `loop.ts` keeps the last tries.
- **Learning.** `transcript.ts` reads subtitles, `knowledge.ts` picks items out with rules and keeps contradictions, `store.ts` keeps them outside the project under a lock, `drafts.ts` writes and checks skill drafts. The terminal part (`cli.ts`) alone can forget and approve.

## The simple commands (front/ and lab/)

`front/` decides what to run, `lab/` runs it.

- `front/capabilities.ts` is the one list of what exists. Help, the menu, routing (`route.ts`) and the table in COMMANDS.md are made from it. `front/specs.ts` holds the input of each command. The terminal (`cli.ts`), the MCP tool and the printed next steps all read these schemas, so a next step can be typed as it stands. How to add one: [ADDING.md](ADDING.md).
- `front/auto.ts` picks a check from what was given. It never clicks without a yes, and it never guesses a port or which image is the target.
- `front/gate.ts` keeps apart whether something can run, whether its target is known, and whether it is allowed. A budget is only an amount. `front/grants.ts` keeps the owner's yes outside the project, tied to the project folder and to a digest of the part file and of the steps of approved locks on its page. Only the two samples that load nothing beside themselves need no yes; they are known by their content, not by their name.
- `front/run.ts` turns every result into the same report, result file, run handle and short reply. `front/runs.ts` keeps the last 30 runs for "why" and "check again". A handle of another project, or of a part file or recipe that has changed, is refused. A changed page, design or screenshot is said first. `forReading()` is the one place that cuts passwords, queries and fragments from what is shown or kept.
- `lab/experiment.ts` is the only way these features open a page: a fresh page for each look, with permission, page count and time checked, with sending requests refused while it clicks, and with no click on another server than the one in the part file. `chaos.ts`, `why.ts`, `preview.ts` and `speed.ts` build on it. `history` and `library` read records and approved locks; neither writes an approval.
- `lab/layout.ts` measures one look in one go inside the page: what a person can get to see of the part and of each `see` and `keep` element by scrolling, what lies over it, and what in the part is cut off or runs out. It puts scroll positions back before the page can react. What it cannot measure is `unknown`. `chaos.ts`, `why.ts` and `preview.ts` read its kinds and sentences, so change them together.
- `lab/preview.ts` also compares the elements around the part before and after each change (`neighbours`), and opens the unchanged page a second time when a new failure needs it and the budget has a page to spare.
- What did not run is `unknown` or listed under `skipped`. A required check that is missing can never become a pass.

## Visual Rewind (rewind/)

- **Three pages, never mixed.** The saved look decides the values of the chosen fields and nothing else. Today's page decides everything that must stay. What is judged is a third page: today's with the values applied (preview), or the edited one as it is (verify).
- **The survey.** `survey.ts` reads every element of the page: boxes, visible traits, focus, state, contrast and a hash of its content (never the text). Today's page is read twice; what differs between the two readings is unstable and cannot be judged.
- **Required answers come from the component file** and the approved locks, before anything runs. `rewindStatus` compares ids: a missing, doubled or extra answer is not a pass.
- **Typed values only.** A record or plan holds hex colours and pixel lengths for ten properties. They are encoded again when used; no CSS text, URL or script is read from disk.
- **The store** (`store.ts`) lies outside the project, one folder per project folder and component. Records and plans carry their digest, pictures are named by theirs, writes are renamed into place under a lock, and the index can be rebuilt.
- **The timeline** (`timeline.ts`) is one file with one script, allowed by its hash. It shows commands to copy and has no way to run them.

## Decisions

- **Deterministic first.** No model calls in the engine, so results are reproducible and free.
- **Honest labels.** Every finding has `basis` and `confidence`; estimates show ≈.
- **Capture stability.** Viewport pinned, DPR 1, light scheme, reduced motion, entry animations run to their end state, infinite animations cancelled, caret off, fonts awaited. The page counts as loaded at `networkidle` for http(s) (capped at 5 s after load, with a warning, so polling or streaming pages still capture) and at `load` for `file://`; `waitUntil` and the timeout can be set. An HTTP status of 400 or higher adds a warning (the capture may be an error page). A local page path that does not exist is bad input (exit code 2) before any browser starts. A `fullPage` capture without a height uses a 900px window (812px below 768px wide, at most the reference height) with a warning, because the window sets what `100vh`, sticky and fixed elements see. A viewport capture that the page scrolled (a `#anchor`, a script) is scrolled back to the top with a warning. Full-page captures load `loading=lazy` images first, then wait for network idle again only when `networkidle` was asked for, the page is not `file://` and the first wait did reach idle. The DOM snapshot walks open shadow roots (selectors joined with `>>`) and gives every element a unique selector; uniqueness counts matches inside nested open shadow roots too, as Playwright's piercing CSS does, plus the host's own light-DOM descendants (which Playwright's `host >> path` also searches); when no plain path is unique, the path is anchored to the host (`host >> :scope > ...`). A selector that still matches several elements (a slotted light child and a shadow child with the same tag, classes and position) gets Playwright's ` >> nth=N`, with N read from Playwright.
- **Browser fallback.** Playwright Chromium (full, new headless), then the headless shell, then installed Chrome or Edge, so most machines need no extra download. Each launch has a 60 s watchdog: a launch that hangs moves on to the next browser, and a browser that starts after its timeout is closed. Navigation has its own page timeout; opening the context and the page has no watchdog yet.
- **dist/ is committed** so the plugin runs from the repository. Claude Code installs dependencies from `package-lock.json` with scripts disabled, so dependencies are pinned and need no install scripts. That install also fetches the devDependencies (TypeScript, tsx, about 45 MB on disk) because the plugin ships from the repository root; the CLI and MCP server never load them. Shipping the plugin from a subfolder with a runtime-only `package.json` would remove that cost.
- **MCP server declared in plugin.json**, not in a root `.mcp.json`, so opening this repository in Claude Code does not register a project-scope server whose `${CLAUDE_PLUGIN_ROOT}` path cannot resolve.
