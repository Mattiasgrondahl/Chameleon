# Checks of one part, and follow-ups

`run_check` with the `check` and `spec` below. `version` can be left out. The same words work in a terminal: `design-inspector check --part inventory`, `stress`, `why`, `preview`, `history`, `speed`, `library`.

A result has `verdict` (`pass`, `fail`, `unknown`), `headline`, `problems`, `tested`, `skipped` (say it), `next` (the spec of a sensible next check) and `run` (its handle). `needs` means there is no answer yet:

- `target` or `input`: ask the question in `headline`, nothing more.
- `permission`: the user has to allow clicks and test content for this part. Give them the command from `headline` for their own terminal. **Never run `allow` or `approve` yourself**, and do not look for a way around it.
- `browser`: no browser was found. Two still images can still be compared.

## The part file

`design-checks/<name>.json` describes one part. Offer to write it when a check needs it, show it first, and only name things you found in the page.

```json
{ "version": 1, "component": "inventory", "url": "http://localhost:5173/", "target": "#inventory",
  "viewport": { "width": 1280, "height": 800 }, "widths": [800], "keep": ["#hud", "#shop"],
  "play": {
    "states": { "selected": [{ "op": "click", "target": "#item-moon-kite" }] },
    "see": { "search-visible": "#search" },
    "text": ["#grid .name"], "list": { "item": "#grid .item", "most": 40 }, "images": "#grid img",
    "changes": { "wider": [{ "selector": "#inventory", "property": "max-width", "value": "1120px" }] },
    "goal": { "selector": "#inventory", "what": "width", "px": 1120 },
    "timing": { "select-item": { "trigger": { "op": "click", "target": "#item-moon-kite" }, "ready": "#details" } } } }
```

`see`: what must always be visible. `keep`: neighbours that must stay as they are. `text`, `list`, `images`, `rtl`, `loading`: what may be swapped for test content. Everything in `play` is optional. Never put a step there that buys, sends or deletes something.

## The checks

| `check` | `spec` | Answers |
|---|---|---|
| `auto` | `{ "part": "<name>" }` (the `<name>` of `design-checks/<name>.json`, not a path), `{ "url" }`, `{ "url", "reference" }`, `{ "image" }`, `{ "reference", "image" }`, `{ "again": true }` | Picks the check that fits and only looks. `again` stands alone. One image gives a list of regions and the verdict `skipped`, which is no pass |
| `chaos` | `{ "part", "states", "scenarios", "widths", "budget" }`, all but `part` optional | The smallest mix of width, state and content that breaks it |
| `why` | `{ "run", "finding" }`, both optional; `"try": [{ "selector", "property", "value" }]` shows what a change moves; or `{ "url", "selector" }` with no earlier result | What contains the element, what could affect it, what moved in the trial |
| `preview` | `{ "part", "changes": ["wider"] }` or `{ "part", "tries": [[{ "selector", "property", "value" }]], "want": { "selector", "what": "width", "px": 960 } }`; `{ "url", "tries" }` can stand for a part, with `"selector"` for what to measure and `"widths": [390, 800]` if wanted | What each change reaches and what it breaks, also next to the part (`neighbours`) |
| `history` | `{ "part", "finding" }`; `"record": true` only when the user asks to record | When a check first failed, from records |
| `speed` | `{ "part", "timing", "against" }` | Whether an interaction became slower than on the page in `against` |
| `library` | `{ "op": "list" }`, `show`, `compare`, `reuse` with `"name"` | Approved parts and a plan to reuse one. States and themes it is "named for" are not approved: say so |
| `demo` | `{}` | The sample |

A `selector` beside `url` names exactly one element. A selector in `tries` changes every element it matches. At most 6 `tries` of 6 entries each. Without `widths`, `preview` also looks at a phone width.

After `auto` with a `reference`, the report is `.design-inspector/check/report.html`. For its findings, give `get_findings` `outDir: ".design-inspector/check"`: without it, it finds none or an older one.

`budget`: `quick` (default), `standard`, `deep`. It decides how much is looked at and never what is allowed. Start with `quick`, but leave `budget` out for `speed` with `against`: a quick run is too small to compare two pages. `ready` in a timing is the element whose own fade or slide ends the wait, not a wrapper around it.

Scenarios: `long-label`, `unbroken-label`, `localized`, `rtl`, `empty-list`, `one-item`, `many-items`, `missing-images`, `loading`, `large-text`.

## Follow-ups

"Show me": the report page of the last result, or `get_evidence`. "Why": `why`. "Try the safer one": `preview` with the same part and `"run"` of the finding. "Check again": the same call again. `auto` with `"again": true` repeats only the newest check, a preview too. A refused handle says what to run instead: do that, do not guess another target. Say "moved in this trial" and "holds under the conditions tested", not "the cause" or "safe".
