# The visual debugger and the checks

`inspect` compares a page with a design and lists what is off. The commands here answer narrower questions. All of them run on your computer, write only to `.design-inspector/`, and never edit your files.

| Question | Command | State |
| --- | --- | --- |
| Which one change explains these differences? | `design-inspector debug` | tested in a real browser on original pages |
| Did a protected part change? | `check lock` | tested |
| At which window widths does the layout break? | `check stress` | tested |
| Which click breaks the screen? | `check scenario` | tested, local pages only |
| Is what I drew on the screenshot done? | `annotate`, `check instructions` | tested |
| What is this picture made of? | `check regions` | tested on drawn images; photos and thin outlines give little |
| Does a new screen follow the approved ones? | `check style` | tested; four traits only |
| Is the game HUD where the design has it? | `check game` | pictures tested; the Roblox export is a file format of this tool, not tried with Studio |
| Does an animation start and move the same way? | `check motion` | tested with drawn frames of flat shapes |
| Is the subject framed the same way? | `check scene` | tested; you mark the subject by hand |
| Which part of a 3D scene is off: shape, light, surface, camera, movement or effect? | `check scene` with an `op` | tested on drawn fixtures and on one original Blender scene. Guide: [SCENES.md](SCENES.md) |
| What happens in this video, and does my recording move the same way? | `video` | tested on recordings made by the tests; no filmed material. Guide: [VIDEO.md](VIDEO.md) |
| Can I have an earlier look back and keep the new features? | `rewind` | tested on original pages; ten paint properties. Guide: [REWIND.md](REWIND.md) |

The spec of each check, with an example: [checks.md](../skills/design-inspector/checks.md).

## The debugger

```bash
design-inspector debug --reference design.png --url http://localhost:5173 --protect ".hud" --control 800
```

1. It measures the painted boxes of the design and of the page by their fill colour, so it also finds a box that changed size and place at once.
2. It reads how the browser laid the page out (what limits a width, gaps, tracks, padding) and works out a few causes, the outermost first.
3. It tries single CSS changes, each in a new browser page that is thrown away. `--try ".card { padding: 24px }"` tests your own idea on everything that the selector matches, as a style sheet would. A try that could not be made is shown as `untried`, not as rejected.
4. A change is rejected when something visible disappears or is cut off, a `--protect` element moves or looks different, the picture gets worse as a whole, or another window width breaks. A change that breaks the page at 800 px is wrong, however well it fits at 1280.
5. What stays wrong with the best change in place is listed as a separate mistake.

`trial-supported` means that the change made this page match this picture and nothing tested broke. It does not mean that the author wrote the rule that way: a percentage and a fixed width can look the same in one screenshot. When two changes fit equally well, both are named.

It looks at one screen, or with `--full-page` at the whole page, needs a page that looks the same twice in a row, and works best where boxes have a fill. Without filled boxes it falls back to the findings of `inspect`.

## Approving

A lock or a style starts as a proposal in `.design-inspector/proposals/`. Look at the picture or the rules, then:

```bash
design-inspector approve hud
```

This writes `design-baselines/hud/`, which you commit. No tool offered to an agent can approve. An agent that may run shell commands in your project can run any command, this one too, so keep Claude Code's permission prompt on for it, and review changes in `design-baselines/` like code. Two approvals at once cannot overwrite each other, and a crash leaves the earlier one in force.

## In CI

```bash
design-inspector inspect --reference design.png --url http://localhost:5173 --fail-on medium --summary summary.md
design-inspector check stress stress.json --strict --summary summary.md
```

- `--fail-on high|medium|low` exits with 1 when a problem of that severity or worse is found.
- `check` exits with 1 when something differs. `--strict` also exits with 1 when something could not be judged.
- `--summary` adds Markdown to the end of a file. In GitHub Actions, use `"$GITHUB_STEP_SUMMARY"`.
- [examples/ci/design-check.yml](../examples/ci/design-check.yml) is a workflow to adapt. It has not been run on GitHub.

Fonts and browser versions differ between computers. Make the design images and the locks on the system that checks them, or allow a tolerance.

## The Roblox export

`check game` reads this file; you write it with a script of your own. The tool does not talk to Studio.

```json
{
  "version": 1, "platform": "roblox", "captureId": "shot-7",
  "viewport": { "width": 1280, "height": 720 },
  "mapping": { "originX": 0, "originY": 36, "pixelsPerUnit": 1 },
  "nodes": [
    { "id": "hud", "parent": null, "class": "Frame", "rect": { "x": 0, "y": 0, "w": 1280, "h": 684 }, "visible": true },
    { "id": "panel", "parent": "hud", "class": "Frame", "rect": { "x": 320, "y": 82, "w": 640, "h": 520 }, "visible": true }
  ]
}
```

`rect` is what the game measured (`AbsolutePosition`, `AbsoluteSize`). `mapping` says where the point (0, 0) lies on the screenshot. If your `rect` values already contain the top bar, `originY` is 0: the inset is added once. Every `id` must be unique; names need not be. `captureId` ties the file to its screenshot.

Sizes at two screen sizes give scale and offset; a third confirms them. When the third does not fit, the answer says so: a size constraint, a layout or automatic size is at work.

## Limits

- One theme, one zoom level and one browser at a time.
- Painted boxes are found by their colour. Gradients, photos, transparent fills and boxes drawn only by a border are not.
- `stress` and `scenario` see layout, not taste: they report content that is cut off or runs past the window. Text drawn on a canvas and content inside iframes are not looked at. The simple `stress`, `why` and `preview` also report words that run out of their box, things of the part that lie over each other, pictures stretched far from their own shape, and a part, a `see` or a `keep` element that lies under something or cannot be scrolled to. Text inside an SVG is not looked at.
- `motion` follows one flat-coloured shape. Rotation, fades and textured sprites need boxes given by hand.
- `scene` without an `op` compares places in the picture. Depth, lens and lighting cannot be read from it.
