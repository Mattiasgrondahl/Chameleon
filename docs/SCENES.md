# 3D scenes: models, light, materials, cameras, animation and effects

`check scene` compares pictures and data of a 3D scene with a reference. It works with exports from Blender, Roblox Studio or any other tool, and needs none of them installed. It measures and proposes. It never changes a scene: you, or the agent, do that.

Each spec has an `op`:

| Question | `op` |
| --- | --- |
| Which size of the model is wrong, seen from several sides? | `model` |
| Why is the scene too dark, too warm or lit from the wrong side? | `light` |
| Is it the colour, the pattern or the shine of a surface? | `material` |
| Does the camera move the same way, or only end in the same place? | `camera` |
| Is the pose, the path or the foot contact off? | `animation` |
| Does the effect start on time, and is it as large? | `vfx` |
| Do foot, hand, parcel and sparks happen in the right order? | `timeline` |

Without `op`, `check scene` compares framing, as before. The spec of each one, with an example: [scenes.md](../skills/design-inspector/scenes.md).

```bash
design-inspector check scene model.json
```

## See it work

```bash
npm run example:scene
```

From a clone of this repository, offline, in a few seconds. A box looks perfect from the front. From the side its depth is half of what it should be. Zooming the side camera until the width fits does not pass, because the height no longer fits. The script then follows the answers one number at a time, saves the box, draws it again, and a view that was never used confirms the result.

With Blender installed, the same loop runs on an original toy courier, and the scene it corrects is saved, opened again by a new process and drawn once more:

```bash
npm run example:parcel -- "<path of blender>"
npm run example:parcel -- "<path of blender>" fresh
```

`fresh` takes a courier with another shape, colour and pattern, and other mistakes. The scene and its parameters: [examples/scene](../examples/scene/README.md).

## How to read an answer

- **Verdict.** `pass`, `fail` or `unknown`. A view, a frame or a joint that is missing gives `unknown`, never `pass`.
- **Causes**, best supported first. `measured`: the inputs leave no other reading. `likely`: another reading is less plausible. `possible`: the inputs cannot tell. `or` names what else it could be, and `test` the cheapest way to find out.
- **`change`** is a number to try, from and to. It is only there when the inputs support it.
- **`missing`** says which input would settle something.
- **`confirmed`** is about the views you kept apart with `confirm`. They are never used to find a cause. Keep one: a model can fit every view that was used to correct it and still be wrong.

There is no total score. Pixels, milliseconds, colours and scene units stay apart.

## 3D models

Give one picture per view, reference and current, with the subject on a transparent ground. For an opaque picture, say with `foreground` how to find the subject:

- `"light"` for white on black, `"dark"` for black on white, or `{ "color": [255, 0, 0] }` for one colour.
- `"polygon"` for an outline you traced by hand: the corners in `polygon` are then the subject itself. Trace each side on its own picture. With any other `foreground`, a `polygon` only limits where to look.


- Orthographic views with `pixelsPerUnit` and `yaw` (0 front, 90 side) give sizes in scene units. Without them, the answer stays in pixels and says what is missing.
- `markers` are two or more fixed points of the scene that do not belong to the model. They tell a zoomed camera from a larger model.
- `parts` measures each colour of an id picture by itself.
- `confirm` names the views to keep apart. A view from behind, or the same picture again, confirms nothing.
- `required` names the views that must be there. A view that is not in it may be missing, and the answer then says that it was not compared.

Render both sides at about the same size and scale. A very large difference is refused, because the comparison would need too much memory.

Outlines cannot show hollows, back details, bevels, the mesh or the rig. Two different models can have the same outline in every view you give.

## The scene export

`camera`, `animation`, `vfx` and `timeline` read one JSON file per side. You write it with a script of your own. Nothing in it is run.

```json
{
  "version": 1, "kind": "scene-export", "unit": "stud", "clock": "scene start",
  "source": { "app": "Blender", "appVersion": "5.2", "renderer": "EEVEE", "seed": 1, "display": "srgb" },
  "coordinates": { "up": "+Z", "handedness": "right" },
  "picture": { "width": 480, "height": 270 },
  "camera": { "projection": "perspective", "looksAlong": "-Z", "fovAxis": "vertical",
    "samples": [{ "t": 0, "position": [0, -9, 2], "rotation": [0.7071068, 0, 0, 0.7071068], "fov": 40 }] },
  "floor": 0,
  "tracks": [{ "id": "heel_L", "space": "world", "parent": null,
    "samples": [{ "t": 0, "at": [0, 0, 0] }, { "t": 50, "at": null, "state": "hidden" }] }],
  "events": [{ "id": "parcel-contact", "t": 400, "error": 25 }],
  "cuts": [],
  "frames": [{ "t": 0, "image": "frame-0000.png", "clean": "clean-0000.png", "mask": "effect-0000.png" }]
}
```

- `t` is in ms and always rises. `clock` says what happens at 0. Write `null` when you do not know it. A delay between the two sides is then never told as a mistake: `timeline` compares distances inside each side, `animation` lines the clips up by their movement and calls the delay only possible, `camera` compares the times as they are, and `vfx` counts from the event.
- For `vfx`, export frames from before the event as well. Without them nothing shows that the clean pictures fit, and causes are only possible.
- `space` is `image` (px from the top left corner, two numbers) or `world` (scene units, three numbers).
- A point that is hidden, outside the picture or lost has `"at": null` and a `state`. Never write the origin instead.
- `rotation` is a unit quaternion in the order x, y, z, w. The camera looks along its own -Z with +Y up, as in Blender, glTF and Roblox.
- `fov` is in degrees along `fovAxis`. Roblox's `FieldOfView` is vertical. Blender's angle belongs to the longer side by default: convert it.
- `cuts` are the times at which a new shot starts. Nothing is read across them.
- Picture paths lie in or below the folder of the export file.

### Values from Roblox

You write the export with a script of your own. This tool never talks to Studio. The table follows Roblox's documentation and is tested with exports written by hand, not yet with a place in Studio.

| Export | Roblox |
| --- | --- |
| `unit`, `coordinates` | `"stud"`, `{ "up": "+Y", "handedness": "right" }` |
| `picture` | `Camera.ViewportSize`, and a screenshot of exactly that size |
| camera `position` | `Camera.CFrame.Position` |
| camera `rotation` | from `Camera.CFrame:ToAxisAngle()`: the axis times sin(angle / 2), then cos(angle / 2) |
| camera `fov`, `fovAxis` | `Camera.FieldOfView`, `"vertical"` |
| a `world` track | the `Position` of a part, or the `WorldPosition` of an attachment or a bone |
| an `image` track | the first two numbers of `Camera:WorldToViewportPoint(position)` |
| `t` | seconds since the event named in `clock`, times 1000 |

- One Blender unit is not one stud. Measure one object of known size in both before you compare numbers.
- `Size` of a MeshPart is the box around it, not its shape. Compare outlines in pictures.
- The properties of a ParticleEmitter do not say what the player sees. Compare frames.
