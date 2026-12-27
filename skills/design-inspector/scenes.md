# 3D scenes: the specs of `check scene` with an `op`

For a 3D model, light, material, camera, animation, effect or the timing between them. The user exports pictures and data from their own tool (Blender, Roblox Studio and so on). This plugin never opens or changes a scene. Ask for the exports you need, and never invent a scale, a view angle or an event time.

Tell the user the headline, the first cause and, when the basis is not `measured`, what else it could be (`or`). Change one thing, export again, compare again. Undo a change that breaks a view, a pose or a time that was right. Stop after three rounds without progress. Keep one view out of the work with `confirm`, and say so when it was never checked.

`reference` and `current` in the last four are scene exports: `{ "file": "ref/export.json" }`, or the same object inline. The format: [SCENES.md](../../docs/SCENES.md).

## model: which size is wrong

```json
{ "version": 1, "op": "model", "subject": "torso", "confirm": ["oblique"], "views": [
  { "id": "front", "projection": "orthographic", "yaw": 0, "pixelsPerUnit": 100, "reference": { "image": "ref/front.png" }, "current": { "image": "now/front.png" } },
  { "id": "side", "projection": "orthographic", "yaw": 90, "pixelsPerUnit": 100, "reference": { "image": "ref/side.png" }, "current": { "image": "now/side.png" } },
  { "id": "oblique", "projection": "orthographic", "yaw": 45, "pixelsPerUnit": 100, "reference": { "image": "ref/oblique.png" }, "current": { "image": "now/oblique.png" } } ] }
```

The subject stands on a transparent ground. For an opaque picture add `"foreground"` next to `"image"`: `"light"` (white on black), `"dark"`, or `{ "color": [255, 0, 0] }`. The front alone never proves the depth.

## light: exposure, key, fill, shadow

```json
{ "version": 1, "op": "light", "display": "srgb", "reference": { "image": "ref.png" }, "current": { "image": "now.png" },
  "patches": [ { "id": "card", "role": "neutral", "reference": { "x": 880, "y": 496, "width": 72, "height": 72 } },
    { "id": "lit-floor", "role": "lit", "reference": { "x": 92, "y": 308, "width": 96, "height": 96 } },
    { "id": "shaded-floor", "role": "shade", "reference": { "x": 384, "y": 488, "width": 48, "height": 48 } },
    { "id": "torso", "role": "subject", "reference": { "x": 584, "y": 280, "width": 64, "height": 64 } } ],
  "shadow": { "reference": { "contact": { "x": 297, "y": 603 }, "tip": { "x": 237, "y": 566 } }, "current": { "contact": { "x": 297, "y": 603 }, "tip": { "x": 250, "y": 540 } } } }
```

A neutral card is what tells a dark scene from a dark object. A patch in the shade tells the key light from exposure, and a self-lit sign (role `unlit`) tells exposure from the lamps. Without them the answer is only possible. `display` is `srgb`, `linear` or `tone-mapped`: with a film curve, picture values from 0 to 255 are given instead of stops. Without an `edge` line across the shadow in both pictures, only the marked points are compared, not how dark or soft the shadow is.

## material: colour, pattern, shine

```json
{ "version": 1, "op": "material", "display": "srgb", "setups": [ { "id": "left-light",
  "reference": { "image": "ref/a.png", "swatch": { "x": 45, "y": 142, "width": 256, "height": 256 }, "card": { "x": 678, "y": 430, "width": 192, "height": 64 }, "ball": { "x": 480, "y": 270, "r": 108 }, "control": { "x": 774, "y": 270, "r": 108 } },
  "current": { "image": "now/a.png", "swatch": { "x": 45, "y": 142, "width": 256, "height": 256 }, "card": { "x": 678, "y": 430, "width": 192, "height": 64 }, "ball": { "x": 480, "y": 270, "r": 108 }, "control": { "x": 774, "y": 270, "r": 108 } } } ] }
```

`swatch` is a flat piece that faces the camera and shows at least three repeats. Mark the same piece on both sides: it is also compared place by place. Give `pxPerUnit` on both sides when you know it: without it a wrong scale is at most likely, because a closer camera looks the same. A texture without a repeat can only pass or stay unknown. `ball` has the material. `control` is a second ball that is the same on both sides: without it, a rough surface and a large lamp look alike.

## camera: the whole path

```json
{ "version": 1, "op": "camera", "reference": { "file": "ref/export.json" }, "current": { "file": "now/export.json" }, "subject": "courier", "fixed": ["marker-near", "marker-far"], "tolerance": 1 }
```

`fixed` are points that stand still in the world, best at different depths: they tell a zoom from a moving camera. `tolerance` is in percent of the picture's width. When the two clocks differ, `"align": { "event": "parcel-contact" }` names an event that both exports have. Give the camera data as well when you can: with it a crop, a turn and a moved camera are told apart. Include the moment at which the camera starts or stops: on an even move, a delay and a steady offset look the same, and the answer then names both.

## animation: pose, path, feet, hands

```json
{ "version": 1, "op": "animation", "reference": { "file": "ref/export.json" }, "current": { "file": "now/export.json" },
  "roles": { "pelvis": "Hips", "hipL": "LeftUpLeg", "kneeL": "LeftLeg", "ankleL": "LeftFoot", "heelL": "LeftHeel", "handR": "RightHand" },
  "contacts": [ { "role": "heelL", "from": 200, "to": 400 } ], "hold": [ { "hand": "handR", "object": "parcel-handle", "from": 0, "to": 650 } ], "tolerances": { "place": 0.05 } }
```

`roles` maps joint names to track ids; give `{ "reference": {}, "current": {} }` when the rigs differ. `contacts` are the times at which the reference foot stands still. Give `floor` in both exports: without it, the height of a body of another size stays unknown. Export the same time span on both sides: a longer current clip gives unknown. For image tracks, name two `fixed` points that are far apart: one shows a pan, but not a zoom. Noisy tracks need an `error` on their samples.

## vfx: start, reach, pauses, layout, brightness, end

```json
{ "version": 1, "op": "vfx", "subject": "contact ring", "pass": "alpha", "event": "parcel-contact", "emitter": { "x": 240, "y": 150 },
  "reference": { "runs": [ { "seed": 1, "side": { "file": "ref/export.json" } } ] }, "current": { "runs": [ { "seed": 1, "side": { "file": "now/export.json" } } ] } }
```

`pass`: `alpha` (the effect alone on transparent ground, the `mask` of each frame), `difference` (frame against `clean`, best with an own `clean` for every frame), or `region` (neither: weak evidence). Start the clip before the event and let it run until the effect is gone, or causes are only possible. A `tolerance.ms` finer than the step between frames cannot pass. Several runs with other seeds show how much is chance.

## timeline: what follows what

```json
{ "version": 1, "op": "timeline", "reference": { "file": "ref/export.json" }, "current": { "file": "now/export.json" },
  "relations": [ { "id": "sparks-after-contact", "from": "parcel-contact", "to": "spark-onset", "toleranceMs": 20 } ] }
```

Only what you list is checked: `relations`, `order` (event names, first to last), or `absolute` (`{ "toleranceMs": 20 }`, each event against its own time in the reference). Events come from the exports. Add a relation from a cause to each event it sets off (contact to spark): only then is a late follower told as part of the same delay.
