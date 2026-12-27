# Visual Rewind

*Yesterday's inventory design. Today's working search.*

You liked how a part of your page looked last week. Since then it gained a search field, better keyboard control and a new markup. Reverting the file would bring the old look back and throw the new work away.

Visual Rewind keeps pictures and paint values of **one part** of a page, on your computer, when you ask for it. Later you choose an old look and the properties you want back, for example only the background and the corners. It tries those values on **today's** page in a throwaway browser page, and checks that everything else still looks and works as it does today. You get a short plan. After you or your agent made the edit, it checks the edited page from a fresh start.

It never edits your files, needs no Git, and cannot recover a look that was never recorded.

## Try it

From this repository, offline:

```bash
npm run example:rewind
```

It takes about 20 seconds, prints each step, and lists the pages to open. The last step switches the search off on purpose, and the tool refuses that version although it looks right.

## Use it on your page

1. **Describe the part once**, in a file such as `inventory.json`. Your agent can write it: ask for "a Visual Rewind component file for my inventory".

   ```json
   {
     "version": 1,
     "component": "inventory",
     "url": "http://localhost:3000/",
     "target": "#inventory",
     "viewport": { "width": 1280, "height": 800 },
     "widths": [800],
     "keep": ["#hud", "#shop"],
     "checks": [{
       "id": "search",
       "steps": [
         { "op": "type", "target": "#search", "text": "coral" },
         { "op": "expect", "target": "#inventory .item", "is": "count", "value": 1 }
       ]
     }]
   }
   ```

   `keep` lists other parts that must stay exactly as they are. `checks` say what has to work. Without a check there is no pass, only "not known". All fields are in the [spec](../skills/design-inspector/checks.md#rewind-bring-back-part-of-an-earlier-look).

2. **Record a look** whenever you like one. Nothing is recorded by itself.

   ```bash
   design-inspector rewind record inventory.json --label "Lagoon"
   ```

   `--dry-run` shows the picture first and saves nothing.

3. **Look at the timeline.** `design-inspector rewind history inventory.json` writes `rewind.html`. Drag the slider or use the arrow keys, choose a look and tick what you want back. The page shows the command for step 4. It runs nothing itself.

4. **Preview.**

   ```bash
   design-inspector rewind preview inventory.json --from look-0001-a648cbb2 --fields background,corners
   ```

   Groups: `background`, `text`, `border`, `corners`. Single properties: `background-color`, `color`, the four `border-…-color` and the four `border-…-radius`. A preview that passes writes `rewind-plan.json` and names the plan.

5. **Hand it over.** `design-inspector rewind plan inventory.json --plan <id>` checks that the page is still the one that was previewed, and prints the exact values, what must stay, and shared classes to leave alone. The plan allows no edit by itself.

6. **Verify** after the edit: `design-inspector rewind verify inventory.json --plan <id>`. Only this step can say "verified". It opens the page afresh, without any preview values.

In Claude Code the same steps are the `rewind` check of `run_check`. Removing looks is a terminal command only.

## What is checked

At every width in the file, before and after each behaviour:

- the chosen values are really on screen, not hidden under something else;
- no other visible property of any element in the part changed: text, size, place, other colours, focus, state, and animations, also endless ones that pictures do not show;
- the parts in `keep` and the rest of the page are the same;
- text, placeholders, icons, lines and edges did not become hard to see. This is read from the picture as well as from the styles, so it also covers a canvas, a picture in the background or a bar drawn with a plain box. What scrolls, or lies below the window, is scrolled to;
- each behaviour does what it did today. One that is broken today already is reported as not known, never as preserved;
- what lies below the window or inside a scrolling part is pictured too, and `verify` compares those pictures with the preview;
- approved locks (`check lock`) still hold. A conflict names the property and the lock. The lock wins.

### Files that do not load

A page with listed behaviours is opened without anything from outside this computer, so a step cannot send anything out. What is then missing is handled in two ways:

- Without a style sheet, a picture or a script that the page waits for, the page is not the one people see. The answer is "not known", and it names the file. Give the page a local copy of it.
- Data that a page asks for, its tab icon, and from outside a font or a script that nobody waits for (statistics) do not stop anything. A note names them. Every picture of the run is made without them, so they are compared alike.

## Where looks are kept

Outside your project, so they are not committed by accident:

| System | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\design-inspector\rewind` |
| macOS | `~/Library/Application Support/design-inspector/rewind` |
| Linux | `$XDG_DATA_HOME/design-inspector/rewind` or `~/.local/share/design-inspector/rewind` |

`DESIGN_INSPECTOR_REWIND_DIR` chooses another one. A folder inside the project, a link or a network path is refused. A component keeps at most 200 looks or 200 MB; then it asks you to remove some. Nothing is removed by itself. `design-inspector rewind forget inventory.json --look <id>` (or `--plan <id>`, `--plans`, `--all`) says what it would remove, and removes it only with `--yes`. A look takes the plans made from it with it: without the look they cannot be used. A plan that cannot be read stays, because nobody can say which look it shows; the command says so, and `--plans` removes it. Files, folders and links that were not made by Rewind are left alone. When one of them names a saved picture or cannot be read, that picture stays, and the command says so and ends with exit code 2. It then also removes the pictures and pages of a component with that name in the report folder, and says so. They can be made again. Two component files with the same name and the same report folder share these. Approved baselines are never touched.

`design-inspector history <part> --record` keeps its records in the same private folder, under `_checks`: at most 200 for each part, and the oldest makes room. `rewind forget <file> --all` removes them together with the looks, and what `history` left of them in the report folder: its pictures, its last page and its results. Without `--yes` it names each of these files.

A picture can hold private text. These fields are always painted over, and what they hold is not kept in any form:

- password fields, also after the page shows the password, in the same field, a new one or as plain text;
- fields for card numbers (also in four boxes), the day a card runs out, its security code, PINs and one-time codes: known by their `autocomplete`, name, id, label, placeholder or the words just before them (in English), by a value that is a valid card number, or as a row of boxes for one character each;
- what such a field holds or held, wherever else the page repeats it: in a sentence, in another field or its placeholder, on a button, in a row of a list box, or split into groups or single characters, however it is spaced. A valid card number in plain text is painted over as well, also when each group of it is an element of its own.

The colours of a private field are still checked, so its text has to stay readable. The rest of a text that holds a private word is still compared. What was painted over and so not compared is listed in the notes, and you are told when half of the part or more was painted over. Typing in a check is refused only for fields that are clearly for a password, card or code.

Anything else that is private you list in `redact`: names, addresses, balances, a field named in another language, and a code or PIN that the page shows as plain text without a field for it ("Your code is 482917", a list of backup codes). An embedded frame inside the part has to be in `redact`, or nothing is recorded. Look at `record --dry-run` once before the first real recording.

## Limits

- Ten paint properties. No sizes, spacing, fonts, shadows, gradients, images, see-through colours or colours outside sRGB: those are named as "cannot be brought back", never approximated.
- One element per component file, up to four window widths, one theme and one state. A look is saved at one width. What the part looked like then at the other widths is not known, and a preview says so.
- A page with more elements than are read (a very long table, for example) gives "not known": use a page with less on it.
- Pages on this computer only: localhost or a local HTML file.
- A look with another theme, window size or state than the file now asks for is not mixed in. A part whose tag, id or place changed needs your yes (`--rebind`), and one with another role is refused.
- It checks what your file lists, at the widths it lists. A behaviour you did not list is not tested.
- Every behaviour is run at least three times per width, against your real local server. If it changes something there (a new row, a counter), put that part in `ignore`, or point the file at test data.
- The edge of a panel or field that no longer shows is told and does not stop a preview, as long as what is in it still shows. At most nine screenfuls of a long or scrolling part are looked at; you are told when there are more.
- Inside a closed shadow root nothing can be read, so a private field there is not found: put its element in `redact`.
- Some changes are not noticed because no picture or listed property shows them: `user-select`, `lang`, `title`, `transition`, `spellcheck`, `data-*`, the fill of a native progress bar, an endless animation that a script starts with `element.animate()`, and changed `@keyframes` steps in a style sheet the browser does not let us read (a linked one of a local HTML file, or one from another server).
- When the browser draws a native control, or a few edge pixels, differently from one time to the next, two pictures that agree outvote a third. You are told when that happened.
- Ids and class names of elements are kept in a plan. Do not put private data in them. The address of the page is kept without user name, password, query and fragment; its path is kept. Plans from earlier builds hold the full address: remove them with `rewind forget <file> --plans --yes`. They can still be used, but `verify` then ends as not known, because they say nothing about animations.
- A page that switches its own animations on and off can count as not the same twice. List such parts in `ignore`.
- Something drawn with `inherit`, such as the tail of a speech bubble, follows the new background and counts as changed.
- Text that falls under a contrast of 3 to 1 stops a preview. Text that is under it today already stops one only when it loses more than a tenth of its contrast; otherwise you are told. Small text between 3 and 4.5 to 1 is allowed, and you are told.
- A pale line, icon or row that hardly stood out and no longer does at all is told; it does not always stop a preview.
- What a script does some seconds after the page has loaded (it sets the colour back, for example) is not seen.
- The pictures in a saved look and in a plan show the whole window, not only the part. They stay on your disk, outside the project. Put private things in `redact` wherever they are in the window.
- An embedded frame inside the part must be in `redact`: what it shows cannot be checked. A frame elsewhere in the window is painted over when it holds a private field.
- A page that never looks the same twice gives "not known" until the moving part is in `ignore`.
- Tested on two original pages and about a hundred small test pages in a Chromium browser on Windows. Not yet tried on real projects, in Firefox or in Safari.
