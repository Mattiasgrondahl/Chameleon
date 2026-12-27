# Parcel Run

A small original scene for trying out the scene inspectors: a toy courier made of plain shapes takes a step, plants its foot and lowers a striped parcel onto a pedestal. On contact a ring of amber sparks spreads and fades while the camera moves along a shallow arc.

One script builds it, draws it and writes down every number that belongs to the pictures. Change one parameter and you have a "current" side with exactly one known mistake.

**Blender is optional.** Design Inspector reads the pictures and JSON files, never Blender itself. You only need Blender (tested with 5.2.3 LTS on Windows, with a graphics card) to make this example. Nothing is installed or downloaded.

## Run it

```bash
blender --background --factory-startup --python-exit-code 1 --offline-mode \
  --python parcel_run.py -- --out my-runs/ref
```

About 20 seconds on a desktop computer. The script starts from an empty scene and refuses to run inside an open Blender window.

| Option | What it does |
|---|---|
| `--out <folder>` | Required. Has to be new or empty: one folder per trial, never overwritten. |
| `--params params.json` | Changes parameters, see below. |
| `--only views,still,material,clip` | Makes only these parts. |
| `--open <run>/scene.blend` | Opens a saved scene in this fresh process and draws its views again, to show that a correction was really saved. It needs the `run.json` of that run next to it, and takes no other option but `--out`. Scripts inside the file stay switched off. |

Exit code 0: done. 2: an input was refused, with the reason. 1: a check failed. `run.json` is written last, so a folder without it is a run that did not finish.

## Parameters

A JSON object, for example `{ "torsoDepth": 0.6, "parcelStripes": 4 }`. It is data only. Any other name, type or size is refused.

| Name | Default | Limits | Changes |
|---|---:|---|---|
| `torsoWidth` | 2 | 1.4 to 2.6 | torso, in scene units (the shoulder moves with it) |
| `torsoDepth` | 1.2 | 0.3 to 2 | torso |
| `torsoHeight` | 3 | 2.4 to 3.8 | torso, upwards |
| `antennaSide` | `"left"` | `"left"`, `"right"` | the side of the courier, so a mirrored copy can be told |
| `paint` | `[0.13, 0.36, 0.78]` | 0 to 1 each | enamel colour, sRGB |
| `parcelStripes` | 8 | 2 to 32, whole | pairs of stripes across the parcel and across the swatch |
| `parcelRoughness` | 0.35 | 0.1 to 1 | finish of the parcel and of its test ball |
| `keyAzimuth` | -16 | -180 to 180 | where the key light stands, degrees, like the yaw of a view |
| `keyElevation` | 44 | 15 to 85 | its height angle, degrees |
| `keyEnergy` | 3 | 0 to 20 | its strength |
| `exposure` | 0 | -4 to 4 | stops, for the still and the clip |
| `cameraShift` | 0 | -3 to 3 | moves the camera path to the right without turning it, in units |
| `cameraFov` | 28 | 15 to 60 | vertical angle of view, degrees |
| `sideCameraScale` | 1 | 0.25 to 2 | zooms the side view only (a wrong way to repair a depth) |
| `bootSlide` | 0 | -0.4 to 0.4 | how far the planted right boot creeps forward, in units |
| `burstDelayMs` | 0 | 0 to 350 | how long after contact the sparks start. They last 400 ms; past 100 the end of the clip cuts them off |
| `burstRadius` | 1.4 | 0.9 to 2.5 | how far the ring spreads, in units |
| `seed` | 7 | 0 to 1000000, whole | the scatter of the sparks |
| `cardVisible` | true | | the grey card |
| `flatBillboard` | false | | replaces the courier with a flat picture of its front. The front view stays the same, all others do not. Has no clip. |

## What you get

Everything uses scene units, +Z up, right-handed. The courier looks along -Y. Yaw 0 looks at its front, 90 at its left side. Pixels count from the top left corner, y down.

| File | What it is |
|---|---|
| `views/front.png`, `side.png`, `oblique.png` | Yaw 0, 90 and 45. Orthographic, 768 x 768 px, 100 px per unit, standing pose. One exact flat colour per part, hard edges, clear ground. |
| `views/views.json` | Per view: yaw, px per unit, origin, the px of two fixed points of the scene (they are not drawn), whether anything is cut off. Also the colour of each part. `pixelsPerUnit` is what the camera really used, `nominalPixelsPerUnit` what it should be. |
| `views-torso/` | The same for the torso alone, because legs and arm overlap. Default sizes: 200 x 300, 120 x 300 and 226 x 300 px. |
| `still/beauty.png`, `regions.json` | A lit picture, and boxes that lie fully inside the card, lit and shaded floor, torso, parcel and background. A box is `null` when there is no even patch. Also the px of foot and tip of the pole's shadow. `clear` is false when another shadow covers it or it leaves the picture. |
| `material/a.png`, `b.png`, `regions.json` | A striped swatch of 256 px, a ball with the finish of the parcel, a ball that never changes, the torso colour without gloss and a neutral card, under two light directions. |
| `clip/export.json` | The scene export that the inspectors read: joints, parcel, grip, markers, camera, events. 0 to 1200 ms, every 50 ms. The markers are there twice: in the world, and as px with ids ending in `-px`. |
| `clip/frame-*.png`, `clean-*.png`, `effect-*.png` | Each moment complete, without the sparks, and the sparks alone on clear ground. Alone means that nothing stands in front of them, so there are more of them than in the complete picture. |
| `scene.blend` | The scene to look at and edit. Frame -10 is the standing pose, 0 to 24 the clip. |
| `run.json` | Parameters, Blender version, seconds, the true size of each part, and the checks that were made. |

The lit pictures use the plain sRGB curve (view transform "Standard"), not AgX or a film look.

The right boot is planted from 300 ms to the end. The hand lets go at 650 ms, the parcel lands at 700 ms, the camera settles at 1000 ms.

## Good to know

- Each run checks itself: known points are drawn and found again in the picture, and the part colours are compared byte for byte.
- The same parameters give the same views, numbers and movement, byte for byte. The lit pictures come from the graphics card: between two runs a few pixels can differ by 1 of 255.
- If you edit the torso by hand in `scene.blend`, move the visor and the badge with it. They are pieces of their own. A new run with other parameters does that for you.
- `torsoWidth` moves the arm, so the parcel lands off the middle of the pedestal.
- The courier turns into a flat picture only for `flatBillboard`. Nothing here is a scan, a brand or a character from elsewhere.
