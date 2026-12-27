# Checks: what each one needs

`run_check` takes `check` and `spec` (JSON). On the command line: `design-inspector check <kind> <spec.json>`. Every spec has `"version": 1`. Paths are relative to the project folder. Boxes are `{ "x", "y", "width", "height" }`. Page checks use CSS px, image checks use image px after `scale`.

A result has a `verdict`: `pass`, `fail`, or `unknown`. `unknown` means it could not be observed: never report it as fine. A `pass` with `done: true` compared nothing: it is no "fits". `problems` lists failures first. `evidence` holds ids for `get_evidence`. `notes` say what was not checked.

Pages in checks with `steps` have to be local. Steps: `click`, `hover`, `focus`, `waitVisible`, `waitHidden` (each with `target`, a selector that matches one element) and `key` (`Tab`, `Shift+Tab`, `Enter`, `Escape`, `Space`, arrows, `Home`, `End`). Take only steps the user would be fine with: a click can change data on their dev server.

## lock: parts that must not change

```json
{ "version": 1, "name": "hud", "url": "http://localhost:5173/", "viewport": { "width": 1280, "height": 720 },
  "items": [{ "id": "nav", "selector": "nav", "kind": "pixels" }, { "id": "hud", "selector": ".hud", "kind": "geometry", "tolerance": 1 }],
  "masks": [], "editable": [".inventory"], "steps": [] }
```

`geometry` checks size and place, `pixels` also the look. `anchor` (a selector) measures the place from another element. The first run only proposes a lock. **Only the user approves it**, with `design-inspector approve hud` in a terminal. Never run that for them. `"propose": true` proposes a new revision.

## stress: widths where the layout breaks

```json
{ "version": 1, "url": "http://localhost:5173/", "from": 360, "to": 1440, "height": 800, "budget": 40, "steps": [] }
```

Finds content past the window or cut off. Boxes that scroll are fine. `exhaustive: true` measures every width (use a short range). `selector` limits it to one part. `unknown` with no ranges means that some widths were not measured.

## scenario: the first wrong state

```json
{ "version": 1, "scenario": "details", "url": "http://localhost:5173/", "viewport": { "width": 744, "height": 600 },
  "steps": [{ "op": "capture", "state": "closed" }, { "op": "click", "target": "#open" }, { "op": "waitVisible", "target": "#panel" },
            { "op": "capture", "state": "open", "reference": "designs/open.png" }] }
```

Without a `reference`, a state is checked only for content that is cut off or runs past the window. For a 2x export add `"scale": 2` to its `capture`; all design images of one scenario need the same scale.

## instructions: what the user drew

The user runs `design-inspector annotate --url <url> --width <px> --height <px>`, draws, and gives you `instructions.json`. Pass its content as `spec`. Operations: `move`, `resize`, `align`, `gap`, `preserve`, `note`. Goals are measured from where the part was when it was drawn. Follow a `note` as a wish: it cannot pass by itself. `"lock": "hud"` also points out conflicts with a lock.

## regions: what a picture is made of

```json
{ "version": 1, "image": "designs/inventory.png", "scale": 1, "crop": { "x": 0, "y": 0, "width": 800, "height": 500 } }
```

Boxes, colours, a likely nesting and repeated cells, before any code exists. It does not name buttons or read text: look at the picture for that.

## style: does a new screen fit the approved ones

```json
{ "version": 1, "action": "propose", "name": "menus", "tolerance": 1, "screens": [
  { "image": "shots/shop.png", "theme": "dark", "regions": [{ "role": "panel", "variant": "primary", "box": { "x": 40, "y": 40, "width": 400, "height": 300 } }] }] }
```

Then the user approves it: `design-inspector approve menus`. After that: `{ "version": 1, "action": "check", "name": "menus", "screen": { ... } }`. Measured: fill colour, padding, height, corner radius. Screens that disagree give no rule.

## game: a HUD or menu from screenshots

```json
{ "version": 1, "reference": { "image": "design.png" }, "current": { "image": "game.png", "export": "hud.json", "captureId": "shot-7" },
  "pairs": [{ "id": "panel", "node": "panel", "reference": { "x": 320, "y": 118, "width": 640, "height": 520 } }], "tolerance": 2 }
```

Works with two pictures alone (`current` box in a pair, or matched by itself). `export` is an optional Roblox layout file the user makes (see [CHECKS.md](../../docs/CHECKS.md)). `samples` (exports at other screen sizes) work out scale and offset. Never turn a result from pictures into a code change without looking at the code.

## motion: when and how something moves

```json
{ "version": 1, "trigger": "the click", "properties": ["width"],
  "reference": { "start": { "x": 170, "y": 70, "width": 60, "height": 60 }, "frames": [{ "t": 0, "image": "ref/0.png" }, { "t": 50, "image": "ref/50.png" }] },
  "current": { "points": [{ "t": 0, "box": { "x": 170, "y": 70, "width": 60, "height": 60 } }, { "t": 50, "box": null }] } }
```

Each clip is `frames` with a `start` box (follows one flat-coloured shape) or `points`. `t` is ms after the trigger. Without `trigger`, delays stay unknown.

## scene: how a subject sits in the frame

```json
{ "version": 1, "tolerance": 2, "reference": { "width": 1600, "height": 900, "subject": { "x": 480, "y": 180, "width": 640, "height": 540 } },
  "current": [{ "t": 0, "width": 1600, "height": 900, "subject": { "x": 560, "y": 180, "width": 640, "height": 540 } }] }
```

You mark `subject`, `anchors` (named points), `horizon` and `active` (the picture without bars). `tolerance` is in percentage points. It cannot say whether the camera or the subject moved.

With an `op` (`model`, `light`, `material`, `camera`, `animation`, `vfx`, `timeline`) it compares a 3D scene from exported pictures and data: read [scenes.md](scenes.md).

## rewind: bring back part of an earlier look

Keeps the look of one component and puts single paint properties of an old look on today's page. For "I liked last week's version, but keep the new features". Work on the user's words only: never record, preview or edit unasked.

The component file (in the project, once per component):

```json
{ "version": 1, "component": "inventory", "url": "http://localhost:3000/", "target": "#inventory", "viewport": { "width": 1280, "height": 800 }, "widths": [800],
  "colorScheme": "light", "state": "open", "steps": [], "keep": ["#hud"], "redact": [".email"], "ignore": ["#clock"], "mayInherit": [],
  "checks": [{ "id": "search", "steps": [{ "op": "type", "target": "#search", "text": "coral" }, { "op": "expect", "target": "#inventory .item", "is": "count", "value": 1 }] }] }
```

- `steps` open the state; `checks` say what must work. Steps: those of `scenario`, and in checks also `type` (text fields inside the target; never a real password, name or card) and `expect` with `is`: `count`, `text`, `value`, `visible`, `hidden`, `focused`, or `state` (`name`: `aria-pressed`, `checked`, ...; `value`: a string). Every check needs an `expect` that is false before its steps. Write checks for each thing the user added since the old look.
- `keep`: other parts that must not change. `redact`: private parts anywhere in the window, painted over. Password, card, PIN and code fields with usual English names are found without it; names, mail addresses, balances and codes shown as plain text are not. `ignore`: parts that change by themselves, or because a check changes them on the server (each check runs three times or more). A frame or a closed shadow root inside the part must be in `redact`. `mayInherit`: parts inside that may take a new text colour.

The spec for each step, all with `"version": 1, "file": "inventory.json"`:

| `op` | Also | Gives |
|---|---|---|
| `record` | `label`, `dry` | saves today's look. Show `dry: true` first when the part can hold private text |
| `history` | `page` | the saved looks, newest first, and `rewind.html` |
| `preview` | `from`, `fields` (`background`, `corners`, `border`, `text` or one CSS name), `rebind` | `plan` when everything holds |
| `plan` | `plan` | whether the plan still fits the page, and `handOff` |
| `verify` | `plan`, `url` | `verified-after-edit` or what is wrong |

1. `history`: let the user choose the look and the properties. Give the path of `rewind.html`.
2. `preview`. `fail`: say what it would break and stop. `unknown`: say what could not be checked; do not call it safe.
3. `plan`, then show the user the values and the files you would change, and wait for a yes. A plan or a passed preview is not a yes.
4. Edit only those values, only on that component, as `handOff` says: a rule of its own when a class is shared, the project's token when there is one.
5. `verify`. Say "restored" only for `verified-after-edit`. On `fail`, undo your edit or fix it, and verify again.

`rebind: true` only after the user looked at both pictures and said it is the same part. A lock that conflicts wins: report it. Never remove looks: that is the user's own command.
