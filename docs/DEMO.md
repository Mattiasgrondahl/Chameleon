# Demos to record

The `npm run` commands on this page need a clone of the repository.

## Visual Rewind in 25 seconds

"Yesterday's inventory design. Today's working search." Run `npm run example:rewind` first (about 15 seconds, offline): it makes all pages below in `.design-inspector/rewind-example/` and prints their paths. The edited page is made by the script, in a copy. The tool itself edits nothing, so do not say that it does.

| Seconds | Show |
|---|---|
| 0 to 4 | `app/index.html`, today's page. Type `coral` in the search: one item is left. |
| 4 to 10 | `1-timeline.html`. Drag the slider from Current to Lagoon. The badge says "Historical image". |
| 10 to 15 | Tick Background and Corners. The command appears. Border and text stay unticked. |
| 15 to 19 | `2-preview.html`: today's page with the old green and round corners. The badge says "Rendered preview". |
| 19 to 23 | `app/edited.html`, after the edit. Type `coral` again: it still works, and the shop on the right is unchanged. |
| 23 to 25 | `3-verified.html`: "Verified after edit". |

The terminal shows one more thing worth a second clip: the same look with a dead search field is refused.

## A 3D model in 30 seconds

Preparation, with Blender installed (it opens nothing of yours and downloads nothing):

```bash
npm run example:parcel -- "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"
```

It takes about a minute, so run it before you record. Then show these files from `.design-inspector/parcel-example/`:

| Seconds | On the screen | Say |
| --- | --- | --- |
| 0 to 6 | `start/views-torso/front.png` next to `reference/views-torso/front.png` | "From the front, the copy is perfect." |
| 6 to 13 | `1-start.html`, the side view | "From the side it is not. Somebody zoomed the camera until the depth looked right. The height gives it away." |
| 13 to 22 | the terminal, rounds 1 and 2 | "Camera back, then the depth, one number at a time. Design Inspector measures. It never touches the scene." |
| 22 to 30 | `2-corrected.html`, the line about the view kept apart | "The scene was saved, opened again, and checked from an angle nobody had used before." |

Without Blender, `npm run example:scene` tells the same story with a plain box.

# The debugger in 30 seconds

Everything comes from this repository and runs offline. Record your own terminal: do not type the output, let the commands print it.

## Preparation

```bash
npm run build
node dist/cli.js inspect --reference examples/inventory/design.png --url examples/inventory/index.html --reset
```

`examples/inventory/index.html` is an inventory whose `max-width` is too small. `design.png` was drawn from the same page with `max-width: 1120px`, 1280x600. `states.html` is a second page with a drawer.

## The recording

1. Open `examples/inventory/index.html` in a window 1280 px wide. The fourth filter has wrapped onto a second row. Show `design.png` next to it.
2. Run the debugger, with the fixed width most people would try first:

   ```bash
   node dist/cli.js debug --reference examples/inventory/design.png --url examples/inventory/index.html --protect ".hud" --control 800 --try ".vault { width: 1120px; max-width: none }"
   ```

   Both changes match the design at 1280. The fixed width is rejected because the page becomes 320 px wider than an 800 px window.
3. Open `.design-inspector/debug.html`: the page now, the design and the trial at one scale, and the rejected idea at 800 px.
4. Copy the folder, change `max-width` to `1120px` in the copy, and inspect the copy. It reports no differences. The original is untouched.

## Second scene

The drawer in `states.html` is cut off only between 743 and 749 px, and only once it is open. Save this as `stress.json`:

```json
{ "version": 1, "url": "examples/inventory/states.html", "from": 360, "to": 1280, "budget": 24,
  "steps": [{ "op": "click", "target": "[data-test=open-inventory]" }, { "op": "waitVisible", "target": "[data-test=inventory]" },
            { "op": "click", "target": "[data-test=tile-violet]" }, { "op": "waitVisible", "target": "[data-test=details]" }] }
```

```bash
node dist/cli.js check stress stress.json
```

## Third scene

`examples/inventory/motion.json` holds two pop-ups that end at the same size. One starts later and has no bounce.

```bash
node dist/cli.js check motion examples/inventory/motion.json
```

Show `.design-inspector/check-motion.html` with both curves.

## Say what it is

These are small made-up pages. They show what the tool does, not how well it does on your project. For that, see the [benchmark](BENCHMARK.md) and its limits.
