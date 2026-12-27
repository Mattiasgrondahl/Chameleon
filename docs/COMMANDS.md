# Commands on one page

You need to remember one: **check**. It looks at whatever you name and picks the check that fits.

| In Claude Code | In a terminal | |
|---|---|---|
| `/design-inspector:demo` | `design-inspector demo` | See it work on a sample page |
| `/design-inspector:check` | `design-inspector` | A short menu |
| `/design-inspector:check does my page break on phones?` | `design-inspector check index.html` | Every window width, no design image needed |
| `/design-inspector:check design.png http://localhost:3000` | `design-inspector check http://localhost:3000 design.png` | What differs from the design |
| `/design-inspector:check compare old.png with new.png` | `design-inspector check --reference old.png --image new.png` | Two pictures, no browser needed |
| `/design-inspector:check why?` | `design-inspector why` | Explain the last finding |
| `/design-inspector:check again` | `design-inspector check --again` | Run the last check again |
| `/design-inspector:preview make the inventory wider` | `design-inspector preview inventory` | What a change fixes and breaks |

In Claude Code you can also just say it, without a command. `/design-inspector:fix`, `:report` and `:example` work as before, and so does every older terminal command (`design-inspector --help` lists them).

**In a terminal** the plain command understands files, addresses, names and options, not free text. For a wish in your own words: `design-inspector help "does it break on phones"` tells you the command. The command is there after `npm link` in the plugin folder. Without that, type `node "<plugin folder>/dist/cli.js"` in its place: the commands it prints then have the same form.

**Quotes on Windows.** Put double quotes around a value with spaces: `design-inspector check "C:\My project\index.html"`. A selector that starts with `#` needs them too, because PowerShell reads `#` as a comment: `--selector "#menu"`. PowerShell, cmd and Git Bash all accept that. Inside a value use single quotes: `--selector "[data-role='big box']"`. Put lists in quotes too: `--widths "1280,390"`. In Git Bash, `allow` needs a real console: `winpty design-inspector.cmd allow <part>`.

**Exit codes.** `0` fine or not known, `1` something was found, `2` something is missing or not allowed yet, `3` a runtime error. The demo ends with `0` although it shows a mistake: it made it itself. `--strict` also gives `1` when something could not be judged. `--json` prints the result for a script and never waits for an answer.

## Everything it can check

<!-- capabilities:start -->
| Ask | What it answers | Command | Needs | Limit |
|---|---|---|---|---|
| "Show me what this can do." | **Demo.** Show on a made-up page what a finding looks like. | `design-inspector demo` | nothing of yours; clicks and swaps content in a throwaway page; no browser needed | A sample page, so it says nothing about yours. |
| "Does this page match the mockup?" | **Compare a page with a design.** What differs from the design image, and which CSS likely does it. | `design-inspector check --page inventory.html --reference <design.png>` | a page and the design image; looks | Values read off an image are estimates (marked ≈). |
| "Compare these two images." | **Compare two images.** Which areas of two screenshots differ. | `design-inspector check --reference <design.png> --image <screenshot.png>` | two images of the same size, and which one is the target; looks; no browser needed | Areas and pixels only: an image has no elements or CSS. |
| "Why does it not start?" | **Check the setup.** Whether Node, the browser and the build are ready. | `design-inspector doctor` | nothing; looks; no browser needed | It installs nothing. |
| "Which parent causes this?" | **Find the CSS to change first.** The change that most likely fixes a difference, tested in a throwaway page. | `design-inspector debug --reference <design.png> --url inventory.html` | a page and the design image; tries CSS in a throwaway page | A change that fits is a likely cause, not proof of what your source says. |
| "Did the HUD change?" | **Protected parts.** Whether parts you approved are still as approved. | `design-inspector check lock <spec.json>` | a lock you approved; looks | It never approves anything itself. |
| "Does my website break on phones?" | **Window widths.** At which widths the layout breaks. No design image needed. | `design-inspector check --page inventory.html` | a page; looks | Widths that were not measured are named, not assumed fine. |
| "Check this open drawer." | **Steps and states.** The first wrong state after clicks, hovers and keys. | `design-inspector check scenario <spec.json>` | the steps, on a local page; clicks and swaps content in a throwaway page, after your yes | Only listed steps are taken, and none on a real site. |
| "Verify the alignment I marked." | **Instructions drawn on a screenshot.** Whether what you marked is done. | `design-inspector check instructions <spec.json>` | instructions.json from the drawing page; looks | A wish without a measure is left for a person. |
| "Break this screenshot into parts." | **Regions of an image.** Boxes, colours and repeated cells in a screenshot. | `design-inspector check --image <screenshot.png>` | one image; looks; no browser needed | Regions are read off pixels and can merge or split. |
| "Does this match our style?" | **Project style.** Whether a screen follows the style of approved screens. | `design-inspector check style <spec.json>` | approved screens; looks | Only traits that several approved screens share. |
| "Compare my game HUD." | **Game screens.** Whether HUD parts sit where the reference has them, in studs or pixels. | `design-inspector check game <spec.json>` | two images, or an exported layout; looks; no browser needed | It does not look into a running game or Studio. |
| "Why is this popup late?" | **Motion.** Whether two clips move the same way, from their frames. | `design-inspector check motion <spec.json>` | frames with times, or tracks; looks; no browser needed | Frames and tracks only. For video files there is Videos. |
| "Learn this video tutorial." | **Videos.** What happens in a video, how things in it move, and what a tutorial says. | `design-inspector video look <clip.webm>` | a video file, and a transcript for what is said; looks | It cannot listen, and fetches nothing from the internet. |
| "Is my subject centred?" | **Framing.** Whether the subject sits where the reference has it. | `design-inspector check scene <spec.json>` | landmarks in both images; looks; no browser needed | It says nothing about depth. |
| "The old inventory looked better." | **Earlier looks.** How one part looked before, and what of that can come back. | `design-inspector rewind history design-checks/inventory.json` | looks you saved; looks | Only saved looks. It never rolls back code. |
| "Check the depth from front and side." | **3D shape.** Whether a model has the right shape, from several views. | `design-inspector check scene <spec.json>` | renders of two or more sides; looks; no browser needed | One view cannot show depth. |
| "Compare this shadow." | **Light.** Which light differs: direction, strength, softness, colour. | `design-inspector check scene <spec.json>` | matching renders; looks; no browser needed | Both renders need the same geometry and camera. |
| "Is this the same metal?" | **Material.** Whether colour, roughness or finish differs. | `design-inspector check scene <spec.json>` | matching renders; looks; no browser needed | Light and material can look alike in one render. |
| "Is my camera lower than in the reference?" | **Camera.** Whether the camera moved, turned or zoomed. | `design-inspector check scene <spec.json>` | matching points in both images; looks; no browser needed | Without a known size there are no metres. |
| "Do the feet slide?" | **Animation.** Where a walk, jump or gesture differs in time and pose. | `design-inspector check scene <spec.json>` | joint tracks; looks; no browser needed | Tracks, not video. |
| "Is my explosion too slow?" | **Effects.** Whether particles, flashes and glow match in time and size. | `design-inspector check scene <spec.json>` | frames of both effects; looks; no browser needed | Random effects need several runs. |
| "What breaks this inventory?" | **Long names and other surprises.** Which mix of width, state and content breaks a part, cut down to the smallest one. | `design-inspector stress inventory` | a part file, and your yes for clicks and test content; clicks and swaps content in a throwaway page, after your yes | Mixes that were not tried are counted, not assumed fine. |
| "Why is the search cut off?" | **Why, and what is connected.** What a finding looks like close up, what contains it, and what moves with it. | `design-inspector why` | an earlier result, or a page and an element; looks | What moved in a trial is shown as that, not as the only cause. |
| "What happens if I make the inventory wider?" | **Preview a change.** What a CSS change fixes and what it breaks, before you edit anything. | `design-inspector preview inventory --try "#inventory { max-width: 960px }"` | the change, and a page or part; tries CSS in a throwaway page | Only the widths and states it looked at. It changes no file. |
| "When did the search start to clip?" | **When did it start.** When a check of a part first failed, from what you recorded. | `design-inspector history inventory` | recorded checks of a part; looks | Between two records, the moment is not known. |
| "Does opening an item feel slow?" | **Is it slower.** Whether one interaction became slower, from paired runs. | `design-inspector speed inventory` | an interaction described in a part file, and your yes; clicks and swaps content in a throwaway page, after your yes | This computer, now. Close results are called undecided. |
| "Use the button we already approved." | **Approved parts.** Which approved parts exist, and whether one can be reused. | `design-inspector library list` | locks you approved, named in design-checks/library.json; looks | It gives a plan. It approves and rewrites nothing. |
<!-- capabilities:end -->

`<spec.json>` files are described in [CHECKS.md](CHECKS.md), and for 3D, light, cameras and effects in [SCENES.md](SCENES.md).

## Describe a part once

Stress tests, previews, history and timing are about one part of a page, for example the inventory. Its file says where it is, how to reach its states, and what must always hold. Ask Claude to write it for you, or save `design-checks/inventory.json`:

```json
{
  "version": 1,
  "component": "inventory",
  "url": "http://localhost:3000/",
  "target": "#inventory",
  "viewport": { "width": 1280, "height": 800 },
  "widths": [800],
  "keep": ["#hud", "#shop"],
  "play": {
    "states": { "selected": [{ "op": "click", "target": "#item-moon-kite" }] },
    "see": { "search-visible": "#search" },
    "text": ["#grid .name"],
    "list": { "item": "#grid .item", "most": 40 },
    "changes": { "wider": [{ "selector": "#inventory", "property": "max-width", "value": "1120px" }] },
    "goal": { "selector": "#inventory", "what": "width", "px": 1120 }
  }
}
```

Only the lines up to `viewport` are needed. It is the same file that [Visual Rewind](REWIND.md) uses. A working one is [examples/playground/design-checks/inventory.json](../examples/playground/design-checks/inventory.json).

| Field | Meaning |
|---|---|
| `keep` | Neighbours that have to stay where they are and look the same |
| `checks` | Things that must work, as steps with an expected result ([REWIND.md](REWIND.md)) |
| `play.states` | Names for states, and the steps that lead there |
| `play.see` | What must always be visible, by a name of your own |
| `play.text`, `list`, `images`, `rtl`, `loading` | What may be swapped for test content |
| `play.changes`, `goal` | CSS worth trying, and what it should reach |
| `play.timing` | An interaction to time: `trigger`, `ready` (the element that has to be visible and at rest; with `"gone": true` the one that has to disappear), and `mostMs` if you have a limit |

## How to read the answers

An answer is one of three: **fits**, **found**, or **not known**. "Not known" means that something was not looked at or could not be decided. It is never shown as fine. "Looked at" and "Not looked at" say what an answer is about.

- **check** of a page measures some of the widths between 320 and 1440 px. When it finds nothing it says so for those widths, and the answer stays "not known", because the widths in between were not looked at. Name one width and only that one is measured. Name several and the range between them is looked at.
- **check** of a part says "fits" only when all widths, states, behaviours and locks of its file were tried. Without your yes to clicks the answer is "not known" and names the command that allows them.
- **stress** looks at the normal page first, then at every single change, then at mixes, and names the smallest mix that still breaks. A failure counts only when it comes back on a fresh page. "Fits" is about the widths, states and content it lists, so a width in between can still be broken. A list that scrolls, a name that ends in dots and a bar that something can be scrolled out from under are not failures. Whether a closed drawer, a sliding row or a layer that may be see-through is meant that way is "not known". When a page draws its list again after a click, the test content is gone, and that mix is listed as not tried.
- **why** shows three different things and keeps them apart: what *contains* the element, what *could affect* it, and what *moved in this trial*. The last one was seen, and it still is not proof of a cause in your source. It explains the last result of check, stress, preview or history and says which one; a history counts only when it names a failure. After a comparison with a design, a wrong colour is answered with the rule that sets it, and no change is tried. A timing cannot be explained this way. A trial that only hides the element proves nothing and is called "could not be measured".
- **preview** tries each change on a fresh page, checks that it took effect, and then looks at every required check at each width and state, and at what is around the part: a neighbour that is hidden, pushed out of sight, run into or cut off counts against the change, also when no file names it. What the page already gets wrong today is told apart from what gets worse. When two changes behave alike it says so and leaves the choice to you.
- **history** knows only what you recorded with `--record`. It names the time between two records, never the change that did it. A check can fail, recover and fail again, and it tells the first time apart from the current one. A neighbour in `keep` is measured against the first complete record. If that one is lost and a later one already found the neighbour changed, the answer is "not known".
- **speed** times one interaction on this computer. Without `--against <page before the change>` it gives the middle time and calls it too slow only when your part file has `mostMs`. With it, both pages are timed in turns, which needs at least the standard budget. The clock stops when a person can see the result: inside the window, not covered, and no longer fading or moving. A result below the edge of the window is "not known", so give the part a window that is high enough. A page that is done sooner but looks different at the end is not called faster. "Undecided" is normal: the difference is within the noise, or within one animation frame.
- **library** lists parts you approved and named in `design-checks/library.json`. An entry counts only while the approved lock and its picture are still the same. The states and further themes it names are words of that file, not part of the approval. `library reuse` gives a plan and what the approval does not cover.

## Save a check

Add `--save <name>` to `check`, `stress`, `preview` or `speed`. It writes `design-checks/recipes/<name>.json`, and after that `design-inspector check --recipe <name>` does the same again. Nothing is saved unless you ask. A page without a part file needs `--selector`; its part file is written too. A saved check cannot hold a design image, a page to compare with, or the conditions of an earlier result. That is said before anything runs, and so is a name that is taken.

```bash
design-inspector stress inventory --states selected --with long-label --widths 1280,390 --save long-names
design-inspector check --recipe long-names
```

A recipe holds names and sizes only: the part, states, content, window sizes, how much to look at, and whether it looks for window widths where the page breaks (`sweep`). It has no picture, address, selector, script, permission or result. It can put a check first, but every check that the part requires still runs.

## Use an approved part again

A library entry points to a lock you approved. The entry itself approves nothing.

1. Name the part in a file, for example `buy-lock.json`:

   ```json
   { "version": 1, "name": "buy-button", "url": "shop.html", "viewport": { "width": 1280, "height": 800 },
     "items": [{ "id": "button", "selector": "#buy", "kind": "pixels" }] }
   ```
2. Run `design-inspector check lock buy-lock.json` and look at the picture. If it is right, approve it yourself in a terminal: `design-inspector approve buy-button`.
3. Run `design-inspector library list`. It prints the text for `design-checks/library.json`, with the revision and the digest of what you approved. Choose the role yourself, for example `button`.

After that, "use the button we already approved" gives a plan for it.

## Test content

<!-- scenarios:start -->
| Name | What is changed in the throwaway page |
|---|---|
| `normal` | The content as it is. |
| `long-label` | Names are several words longer. |
| `unbroken-label` | Names are one long word without a space. |
| `localized` | Words are about 40% longer and have accents, as in a translation. |
| `rtl` | The part runs from right to left. |
| `empty-list` | The list has no items. |
| `one-item` | The list has one item. |
| `many-items` | The list has as many items as the part file allows. |
| `missing-images` | Pictures do not load. |
| `loading` | The loading state is on. |
| `large-text` | Text is 1.3 times as large. |
<!-- scenarios:end -->

## Options of the simple commands

`--budget quick`, `standard` or `deep` decides how much is looked at. It never allows more.

<!-- options:start -->
| Option | For | Meaning |
|---|---|---|
| `--page <file or URL>` | check, stress, why, preview | The page: an HTML file, or a page on localhost. |
| `--url <url>` | check, stress, why, preview | The same as --page. |
| `--reference <image>` | check, preview | The design: the picture it should look like. |
| `--image <image>` | check | A screenshot, instead of a page. |
| `--part <name>` | check, stress, why, preview, history, speed, library | A part described in design-checks/<name>.json. |
| `--component <name>` | check, stress, why, preview, history, speed, library | The same as --part. |
| `--recipe <name>` | check, stress, preview, speed | A saved check. |
| `--selector <css>` | check, stress, why, preview | Look at this one element. |
| `--width <px>` | check, why | Window width. |
| `--height <px>` | check | Window height. |
| `--widths <px,px>` | check, stress, preview | Window widths to look at. |
| `--color-scheme <mode>` | check | light or dark. |
| `--state <name>` | why, library | One state of the part. |
| `--states <name,name>` | stress, preview | States of the part to try. |
| `--with <name,name>` | stress, why, preview | Content to try: long-label, unbroken-label, localized, rtl, empty-list, one-item, many-items, missing-images, loading, large-text. |
| `--budget <size>` | check, stress, preview, speed | quick, standard or deep: how much is looked at. It never allows more. |
| `--again` | check | Run the last check again. It stands alone, without a page or part next to it. |
| `--run <id>` | why, preview | An earlier result. Without it, the last one. |
| `--finding <id>` | why, history | One finding of that result. |
| `--check <id>` | why, history | The same as --finding. |
| `--change <name,name>` | preview | Changes the part file lists. |
| `--try <css rule>` | why, preview | A change of your own, for example "#menu { max-width: 960px }". Repeatable. |
| `--want <goal>` | preview | What it should reach, for example "#menu width 960". |
| `--timing <name>` | speed | An interaction the part file describes. |
| `--against <file or URL>` | speed | The page before the change. |
| `--record` | history | Keep today's look and check results. |
| `--label <text>` | history | A name for what is kept. |
| `--role <name>` | library | Only this kind of part, for example button. |
| `--theme <name>` | library | Only this theme. |
<!-- options:end -->

Also: `--save <name>`, `--json`, `--out <folder>`, `--strict`, `--summary <file>`, `--browser <name>`, `--timeout <ms>`, `--wait <ms>`.

## What is kept, and what needs your yes

| | |
|---|---|
| **Always allowed** | Looking: opening a local page, measuring it, comparing pictures |
| **Allowed by the command itself** | `preview` and `why` try CSS in a page that is thrown away. `check` never does |
| **Needs your yes** | Clicking through states, the steps of an approved lock, swapping content and timing. `design-inspector allow <part>` shows what will be done and asks at the keyboard. It holds for 30 days, for this project, and only while the part file and the approved locks of its page that take steps stay as they are. `allow <part> --remove` takes it back |
| **Only you, in a terminal** | `design-inspector approve <name>` for locks and styles. No check, recipe or agent tool does it |
| **Never** | Changing your source files, installing something, or sending anything away |

While it clicks, requests that send something to a server (POST, PUT, PATCH, DELETE) are refused, also while the page closes. A shared worker is not started, and the answer says so. If the address leads to another server, nothing is clicked. A page that saves with a plain link, or over an open WebSocket, is not covered: use test data there.

| Where | What |
|---|---|
| `.design-inspector/` in the project | Reports, pictures, and the last 30 results for "why" and "check again". Addresses are kept without user name, password, query and fragment, so a check of such an address cannot be repeated from its record: name the page again. Not for your repository. Delete it whenever you like |
| `design-checks/` in the project | Part files, recipes and the list of approved parts, written when you ask. Made to be shared with the project |
| `design-baselines/` in the project | Locks and styles you approved |
| Your private folder, outside every project ([where it is](REWIND.md#where-looks-are-kept)) | Saved looks, at most 200 recorded checks for each part, and what you allowed. `design-inspector rewind forget <part file> --all` removes looks and records, and what `history` left of them in the report folder. `DESIGN_INSPECTOR_REWIND_DIR` moves the folder |

**Needs a browser:** everything about a page. **Works without one:** comparing two pictures, regions of a picture, game screens, motion, and all 3D, light and effect checks. **Needs something from you:** a design image, frames or renders, and for 3D the exports named in [SCENES.md](SCENES.md).
