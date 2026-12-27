# Parcel Run: one small original scene for trying out the six scene inspectors. See README.md.
#
#   blender --background --factory-startup --python-exit-code 1 --offline-mode \
#     --python parcel_run.py -- --out <new folder> [--params params.json] [--only views,still,material,clip]
#     [--open <run folder>/scene.blend]
#
# Coordinates: right-handed, +Z up, the courier looks along -Y, so its left side is +X. Yaw turns a camera
# (and the key light) around +Z: 0 is in front of the courier, 90 at its left side, -90 at its right side.
import argparse
import hashlib
import json
import math
import os
import random
import shutil
import sys
import time

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Quaternion, Vector

VERSION = 1
PARTS_OF_RUN = ("views", "still", "material", "clip")

# ---- Parameters: a fixed list with limits. A params file is data, nothing in it is ever run. ---------------
# name: (kind, default, limits). Kinds: number, whole, yes/no, one of, colour (three sRGB numbers 0..1).
PARAMS = {
    "torsoWidth": ("number", 2.0, (1.4, 2.6)),
    "torsoDepth": ("number", 1.2, (0.3, 2.0)),
    "torsoHeight": ("number", 3.0, (2.4, 3.8)),
    "antennaSide": ("one of", "left", ("left", "right")),
    "paint": ("colour", [0.13, 0.36, 0.78], (0.0, 1.0)),
    "parcelStripes": ("whole", 8, (2, 32)),
    "parcelRoughness": ("number", 0.35, (0.1, 1.0)),
    "keyAzimuth": ("number", -16.0, (-180.0, 180.0)),
    "keyElevation": ("number", 44.0, (15.0, 85.0)),
    "keyEnergy": ("number", 3.0, (0.0, 20.0)),
    "exposure": ("number", 0.0, (-4.0, 4.0)),
    "cameraShift": ("number", 0.0, (-3.0, 3.0)),
    "cameraFov": ("number", 28.0, (15.0, 60.0)),
    "sideCameraScale": ("number", 1.0, (0.25, 2.0)),
    "bootSlide": ("number", 0.0, (-0.4, 0.4)),
    "burstDelayMs": ("number", 0.0, (0.0, 350.0)),
    "burstRadius": ("number", 1.4, (0.9, 2.5)),
    "seed": ("whole", 7, (0, 1_000_000)),
    "cardVisible": ("yes/no", True, None),
    "flatBillboard": ("yes/no", False, None),
}


class Refused(Exception):
    """An input that this script does not accept."""


def check_param(name, value):
    if name not in PARAMS:
        raise Refused(f'there is no parameter "{name}". Known: {", ".join(PARAMS)}.')
    kind, _, limits = PARAMS[name]
    # The limits first: a whole number with hundreds of digits is too large for isfinite. A "not a number" fails them.
    number = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    if kind == "yes/no":
        if not isinstance(value, bool):
            raise Refused(f"{name} has to be true or false.")
        return value
    if kind == "one of":
        if not isinstance(value, str) or value not in limits:
            raise Refused(f"{name} has to be one of: {', '.join(limits)}.")
        return value
    values = value if kind == "colour" else [value]
    if kind == "colour" and not (isinstance(value, list) and len(value) == 3):
        raise Refused(f"{name} needs three numbers.")
    if not all(number(v) and limits[0] <= v <= limits[1] for v in values) or (kind == "whole" and not isinstance(value, int)):
        raise Refused(f"{name} has to be {'a whole number' if kind == 'whole' else 'a number'} from {limits[0]} to {limits[1]}.")
    return [float(v) for v in values] if kind == "colour" else value if kind == "whole" else float(value)


def read_json(path, what):
    try:
        if os.path.getsize(path) > 1_000_000:
            raise Refused(f"{what} is too large.")
        with open(path, encoding="utf-8") as f:
            value = json.load(f)
    except (OSError, ValueError, RecursionError) as e:
        raise Refused(f"{what} could not be read as JSON ({type(e).__name__}).") from None
    if not isinstance(value, dict):
        raise Refused(f"{what} has to be a JSON object.")
    return value


# ---- Fixed measures of the scene, in scene units and ms ----------------------------------------------------
VIEW_PX, PPU, VIEW_Z = 768, 100, 2.9
VIEWS = {"front": 0, "side": 90, "oblique": 45}
# Two fixed points that belong to nothing: they tell a zoomed camera from a resized object.
# They are never drawn into the views, and they stay in the picture at twice the zoom.
CALIBRATION = {"m1": (-1.3, -1.3, 1.1), "m2": (1.3, 1.3, 4.7)}
STILL_SIZE, CLIP_SIZE, BOARD_SIZE = (1280, 720), (480, 270), (960, 540)
STEP_MS, END_MS, NEUTRAL = 50, 1200, -10  # one Blender frame is 50 ms; frame -10 holds the neutral pose
PLANT, RELEASE, CONTACT, BURST_MS, SETTLE = 300, 650, 700, 400, 1000
TORSO_Z, HIP_X, HIP_Z, ANKLE_Z = 1.75, 0.45, 1.65, 0.5
THIGH, SHIN, UPPER, FORE, HAND = 0.66, 0.66, 0.95, 0.90, 0.25
TOE_Y, HEEL_Y = -0.80, 0.42
ARM_Z, PARCEL, HANDLE = 2.2, (0.95, 0.95, 0.80), 0.20  # HANDLE: from the top of the parcel to its grip
PEDESTAL = (-1.4, -1.62, 1.15)
MARKERS = {"marker-a": (3.9, 6.5, 2.6), "marker-b": (16.6, 0.9, 4.4)}
POLE = (-4.0, 0.55, 1.5)
LAST_YAW = -54  # where the camera ends, and where the card looks
CARD = (0.95, -3.45, 0.95)

PALETTE = {  # sRGB, 0..1
    "coral": (0.93, 0.36, 0.30), "cream": (0.97, 0.92, 0.82), "slate": (0.20, 0.23, 0.30), "ink": (0.07, 0.09, 0.16),
    "amber": (1.00, 0.67, 0.12), "floor": (0.80, 0.78, 0.76), "teal": (0.36, 0.60, 0.60), "sky": (0.72, 0.80, 0.86), "neutral": (0.737, 0.737, 0.737),
}
# One flat colour per part in the id pictures, 0..255.
ID = {
    "torso": (40, 90, 200), "visor": (20, 24, 40), "eyes": (250, 240, 200), "badge": (240, 200, 160), "beacon": (255, 170, 30), "antenna": (230, 60, 170),
    "pelvis": (90, 90, 90), "leg-L": (60, 160, 60), "leg-R": (130, 210, 110), "boot-L": (200, 40, 40), "boot-R": (255, 130, 110),
    "shoulder": (120, 60, 160), "arm": (190, 140, 230), "hand": (0, 170, 170), "parcel": (150, 90, 30), "handle": (90, 230, 230),
}


def linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def smooth(t, a, b):
    k = min(1.0, max(0.0, (t - a) / (b - a)))
    return k * k * (3 - 2 * k)


def turn(yaw, pitch=0.0):
    """The direction from the scene to something standing at this yaw and height angle."""
    a, b = math.radians(yaw), math.radians(pitch)
    return Vector((math.sin(a) * math.cos(b), -math.cos(a) * math.cos(b), math.sin(b)))


# ---- Building blocks ----------------------------------------------------------------------------------------
def material(name, color, roughness=0.5, coat=0.0, emit=0.0, specular=0.5):
    m = bpy.data.materials.new(name)
    if not m.node_tree:
        m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    rgba = (*[linear(c) for c in color], 1)
    b.inputs["Base Color"].default_value = rgba
    b.inputs["Roughness"].default_value = roughness
    b.inputs["Specular IOR Level"].default_value = specular
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.12
    b.inputs["Emission Color"].default_value = rgba
    b.inputs["Emission Strength"].default_value = emit
    return m


def striped(name, count, width, roughness, specular=0.5, around=True):
    """`count` pairs of stripes over `width` units, along object x, and also y so that they go around a box."""
    m = material(name, PALETTE["coral"], roughness, specular=specular)
    n, link = m.node_tree.nodes, m.node_tree.links.new
    where, split, add, mul, frac, half, mix = (n.new(k) for k in ("ShaderNodeTexCoord", "ShaderNodeSeparateXYZ", "ShaderNodeMath", "ShaderNodeMath", "ShaderNodeMath", "ShaderNodeMath", "ShaderNodeMix"))
    add.operation, mul.operation, frac.operation, half.operation, mix.data_type = "ADD", "MULTIPLY_ADD", "FRACT", "LESS_THAN", "RGBA"
    mul.inputs[1].default_value, mul.inputs[2].default_value, half.inputs[1].default_value = count / width, 100 + (0 if around else count / 2), 0.5
    link(where.outputs["Object"], split.inputs[0])
    link(split.outputs["X"], add.inputs[0])
    if around:
        link(split.outputs["Y"], add.inputs[1])
    else:
        add.inputs[1].default_value = 0
    link(add.outputs[0], mul.inputs[0])
    link(mul.outputs[0], frac.inputs[0])
    link(frac.outputs[0], half.inputs[0])
    link(half.outputs[0], mix.inputs["Factor"])
    a, b = [s for s in mix.inputs if s.type == "RGBA"]
    a.default_value, b.default_value = [(*[linear(c) for c in PALETTE[p]], 1) for p in ("cream", "coral")]
    link(next(s for s in mix.outputs if s.type == "RGBA"), n["Principled BSDF"].inputs["Base Color"])
    return m


def add(name, mesh, mat, collection, parent=None, at=(0, 0, 0), part=None, rot=(0, 0, 0)):
    o = bpy.data.objects.new(name, mesh)
    o.location, o.rotation_euler, o.parent = at, rot, parent
    if mesh and mat:
        mesh.materials.append(mat)
    if part:
        o["part"] = part
        o.color = (*[linear(c / 255) for c in ID[part]], 1)
    collection.objects.link(o)
    return o


def mesh_of(name, verts, faces, smooth_faces=True):
    m = bpy.data.meshes.new(name)
    m.from_pydata(verts, [], faces)
    m.validate()
    m.shade_smooth() if smooth_faces else m.shade_flat()
    return m


def box(name, size, bevel=0.0):
    """A box around its own centre."""
    x, y, z = (s / 2 for s in size)
    v = [(i * x, j * y, k * z) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]
    m = mesh_of(name, v, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], False)
    m["bevel"] = bevel
    return m


def soft_box(name, size, rim=0.07):
    """A box with exactly sharp outlines whose shading bends near the edges, so it looks like pressed enamel."""
    h = [s / 2 for s in size]
    verts, faces, normals = [], [], []
    for axis in range(3):
        u, w = (axis + 1) % 3, (axis + 2) % 3
        for side in (-1, 1):
            start = len(verts)
            us, ws = ([-h[k], -h[k] + rim, h[k] - rim, h[k]] for k in (u, w))
            for i in range(4):
                for j in range(4):
                    p, n = [0, 0, 0], [0, 0, 0]
                    p[axis], p[u], p[w] = side * h[axis], us[i], ws[j]
                    n[axis], n[u], n[w] = side, {0: -1, 3: 1}.get(i, 0), {0: -1, 3: 1}.get(j, 0)
                    verts.append(p)
                    normals.append(Vector(n).normalized())
            for i in range(3):
                for j in range(3):
                    a = start + i * 4 + j
                    f = (a, a + 4, a + 5, a + 1)
                    faces.append(f if side > 0 else f[::-1])
    m = mesh_of(name, verts, faces)
    m.normals_split_custom_set_from_vertices(normals)
    return m


def lathe(name, profile, axis="Z", steps=40):
    """Turn a list of (radius, height) around an axis."""
    verts, faces = [], []
    for r, h in profile:
        for i in range(steps):
            a = 2 * math.pi * i / steps
            p = (r * math.cos(a), r * math.sin(a), h)
            verts.append(p if axis == "Z" else (p[2], p[0], p[1]))
    for k in range(len(profile) - 1):
        for i in range(steps):
            j = (i + 1) % steps
            faces.append((k * steps + i, k * steps + j, (k + 1) * steps + j, (k + 1) * steps + i))
    faces += [tuple(range(steps))[::-1], tuple(range((len(profile) - 1) * steps, len(profile) * steps))]
    m = mesh_of(name, verts, faces)
    m.set_sharp_from_angle(angle=math.radians(40))
    return m


def rod(name, radius, a, b, axis="Z", round_=0.04):
    r = min(round_, radius * 0.6, (b - a) / 2.5)
    arc = [(math.sin(i * math.pi / 8), 1 - math.cos(i * math.pi / 8)) for i in range(5)]
    low = [(radius - r + r * s, a + r * c) for s, c in arc]
    return lathe(name, low + [(q, a + b - h) for q, h in reversed(low)], axis)


def ball(name, radius, squash=1.0):
    n = 20
    return lathe(name, [(max(1e-4, radius * math.sin(math.pi * i / n)), -radius * squash * math.cos(math.pi * i / n)) for i in range(n + 1)])


def bow(name, width, height, thick):
    """The carrying handle: a bent tube in the x-z plane from z = 0 to its middle line at `height`."""
    path = [(-width / 2, 0.0)] + [(-width / 2 * math.cos(math.pi * i / 12), height * (0.35 + 0.65 * math.sin(math.pi * i / 12))) for i in range(13)] + [(width / 2, 0.0)]
    verts, faces, k = [], [], 12
    for i, (x, z) in enumerate(path):
        (x0, z0), (x1, z1) = path[max(0, i - 1)], path[min(len(path) - 1, i + 1)]
        d = Vector((x1 - x0, 0, z1 - z0)).normalized()
        side = Vector((-d.z, 0, d.x))
        for j in range(k):
            a = 2 * math.pi * j / k
            verts.append(Vector((x, 0, z)) + side * (thick * math.cos(a)) + Vector((0, thick * math.sin(a), 0)))
    for i in range(len(path) - 1):
        for j in range(k):
            q = (j + 1) % k
            faces.append((i * k + j, i * k + q, (i + 1) * k + q, (i + 1) * k + j))
    return mesh_of(name, verts, faces)


def camera(name, collection, ortho=None, fov=None):
    c = bpy.data.cameras.new(name)
    c.sensor_fit, c.clip_start, c.clip_end = "VERTICAL", 0.1, 200
    if ortho:
        c.type, c.ortho_scale = "ORTHO", ortho
    else:
        c.angle = math.radians(fov)
    o = add(name, c, None, collection)
    o.rotation_mode = "QUATERNION"
    return o


def aim(o, position, direction):
    o.location, o.rotation_quaternion = position, Vector(direction).to_track_quat("-Z", "Y")


def sun(name, collection, energy, yaw, pitch, angle, color=(1, 1, 1), shadow=True):
    s = bpy.data.lights.new(name, "SUN")
    s.energy, s.angle, s.color, s.use_shadow = energy, math.radians(angle), color, shadow
    o = add(name, s, None, collection)
    o.rotation_mode = "QUATERNION"
    aim(o, turn(yaw, pitch) * 12, -turn(yaw, pitch))
    return o


# ---- The scene ----------------------------------------------------------------------------------------------
def prepare(scene, sky, strength):
    r = scene.render
    r.engine, r.fps, r.dither_intensity, r.film_transparent, r.filter_size = "BLENDER_EEVEE", 1000 // STEP_MS, 0.0, False, 1.5
    r.resolution_percentage, r.use_compositing, r.use_sequencer, r.use_file_extension = 100, False, False, True
    r.pixel_aspect_x = r.pixel_aspect_y = 1.0
    r.use_border = False
    r.image_settings.file_format, r.image_settings.color_mode, r.image_settings.color_depth, r.image_settings.compression = "PNG", "RGBA", "8", 60
    # Date, render time, file name and host would make every file different, and say things about this computer.
    for p in r.bl_rna.properties:
        if p.identifier.startswith("use_stamp"):
            setattr(r, p.identifier, False)
    scene.display_settings.display_device = "sRGB"
    scene.view_settings.view_transform, scene.view_settings.look, scene.view_settings.gamma = "Standard", "None", 1.0
    e = scene.eevee
    e.use_raytracing, e.use_shadows, e.shadow_ray_count, e.shadow_step_count = False, True, 2, 6
    w = bpy.data.worlds.new(scene.name)
    if not w.node_tree:
        w.use_nodes = True
    # The colour that the camera sees and the light that falls from all sides are set apart.
    n, link = w.node_tree.nodes, w.node_tree.links.new
    n.clear()
    out, mix, path, seen, light = (n.new(k) for k in ("ShaderNodeOutputWorld", "ShaderNodeMixShader", "ShaderNodeLightPath", "ShaderNodeBackground", "ShaderNodeBackground"))
    seen.inputs[0].default_value, seen.inputs[1].default_value = (*[linear(c) for c in sky], 1), 1.0
    light.inputs[0].default_value, light.inputs[1].default_value = (0.9, 0.95, 1.0, 1), strength
    link(path.outputs["Is Camera Ray"], mix.inputs[0])
    link(light.outputs[0], mix.inputs[1])
    link(seen.outputs[0], mix.inputs[2])
    link(mix.outputs[0], out.inputs[0])
    scene.world = w


def build(p):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = "parcel-run"
    prepare(scene, PALETTE["sky"], 0.42)
    scene.view_settings.exposure = p["exposure"]
    scene.frame_start, scene.frame_end = 0, END_MS // STEP_MS
    C = {}
    for name in ("courier", "rig", "set", "markers", "card", "effect", "lights", "cameras"):
        C[name] = bpy.data.collections.new(name)
        scene.collection.children.link(C[name])
    M = {k: material(k, PALETTE[k], 0.45) for k in ("coral", "cream", "slate")}
    M["enamel"] = material("enamel", p["paint"], 0.32, coat=0.5)
    M["ink"] = material("visor-glass", PALETTE["ink"], 0.12)
    M["eye"] = material("eye", PALETTE["cream"], 0.4, emit=0.75)
    M["amber"] = material("beacon-amber", PALETTE["amber"], 0.25, emit=0.55)
    M["parcel"] = striped("parcel-stripes", p["parcelStripes"], PARCEL[0], p["parcelRoughness"])

    # The joints: empties, each hanging from the one before it. Meshes hang from the joints.
    J = {}

    def joint(name, parent, at):
        o = add(name, None, None, C["rig"], J.get(parent), at)
        o.empty_display_size = 0.15
        J[name] = o

    joint("pelvis", None, (0, 0, 1.7))
    joint("waist", "pelvis", (0, 0, 0))
    for s, x in (("L", HIP_X), ("R", -HIP_X)):
        joint(f"hip-{s}", "pelvis", (x, 0, HIP_Z - 1.7))
        joint(f"knee-{s}", f"hip-{s}", (0, 0, -THIGH))
        joint(f"ankle-{s}", f"knee-{s}", (0, 0, -SHIN))
        joint(f"heel-{s}", f"ankle-{s}", (0, HEEL_Y, -ANKLE_Z))
        joint(f"toe-{s}", f"ankle-{s}", (0, TOE_Y, -ANKLE_Z))
    joint("shoulder", "waist", (-(p["torsoWidth"] / 2 + 0.4), 0, ARM_Z))
    joint("elbow", "shoulder", (0, 0, -UPPER))
    joint("wrist", "elbow", (0, 0, -FORE))
    joint("hand", "wrist", (0, 0, -HAND))

    def piece(name, mesh, mat, on, at=(0, 0, 0), part=None, rot=(0, 0, 0)):
        o = add(name, mesh, M[mat], C["courier"], J.get(on) if isinstance(on, str) else on, at, part, rot)
        if mesh.get("bevel"):
            b = o.modifiers.new("round edges", "BEVEL")
            b.width, b.segments, b.use_clamp_overlap = mesh["bevel"], 5, True
            mesh.shade_smooth()
        return o

    W, D, H = p["torsoWidth"], p["torsoDepth"], p["torsoHeight"]
    low = TORSO_Z - 1.7
    front = -D / 2
    piece("torso", soft_box("torso", (W, D, H)), "enamel", "waist", (0, 0, low + H / 2), "torso")
    piece("visor", box("visor", (1.5, 0.06, 0.78), 0.028), "ink", "waist", (0, front - 0.03, low + H - 0.88), "visor")
    for s, x in (("L", 0.34), ("R", -0.34)):
        piece(f"eye-{s}", rod(f"eye-{s}", 0.12, -0.02, 0.02), "eye", "waist", (x, front - 0.07, low + H - 0.88), "eyes", (math.pi / 2, 0, 0)).scale = (1, 1.75, 1)
    piece("badge", box("badge", (0.56, 0.05, 0.4), 0.02), "cream", "waist", (0.5, front - 0.02, low + 0.75), "badge")
    piece("badge-mark", box("badge-mark", (0.2, 0.05, 0.2), 0.02), "coral", "waist", (0.5, front - 0.04, low + 0.75), "badge")
    piece("beacon-base", rod("beacon-base", 0.24, 0, 0.1), "slate", "waist", (-0.35, 0, low + H), "beacon")
    piece("beacon", rod("beacon", 0.18, 0.08, 0.38, round_=0.1), "amber", "waist", (-0.35, 0, low + H), "beacon")
    side = 1 if p["antennaSide"] == "left" else -1
    ax = side * (W / 2 - 0.22)
    piece("antenna-base", rod("antenna-base", 0.13, 0, 0.12), "slate", "waist", (ax, 0, low + H), "antenna")
    piece("antenna-rod", rod("antenna-rod", 0.035, 0.1, 0.85, round_=0.01), "slate", "waist", (ax, 0, low + H), "antenna")
    piece("antenna-tip", ball("antenna-tip", 0.13), "coral", "waist", (ax, 0, low + H + 0.92), "antenna")
    piece("pelvis-block", box("pelvis-block", (1.35, 0.62, 0.3), 0.08), "slate", "pelvis", (0, 0, -0.08), "pelvis")
    for s in ("L", "R"):
        leg, boot = f"leg-{s}", f"boot-{s}"
        piece(f"thigh-{s}", rod(f"thigh-{s}", 0.17, -THIGH, 0.0), "slate", f"hip-{s}", part=leg)
        piece(f"knee-cap-{s}", rod(f"knee-cap-{s}", 0.23, -0.2, 0.2, "X"), "cream", f"knee-{s}", part=leg)
        piece(f"shin-{s}", rod(f"shin-{s}", 0.15, -SHIN, 0.0), "slate", f"knee-{s}", part=leg)
        length, mid = HEEL_Y - TOE_Y, (HEEL_Y + TOE_Y) / 2
        piece(f"sole-{s}", box(f"sole-{s}", (0.8, length, 0.14), 0.045), "slate", f"ankle-{s}", (0, mid, 0.07 - ANKLE_Z), boot)
        piece(f"boot-{s}", box(f"boot-{s}", (0.74, length - 0.05, 0.36), 0.13), "coral", f"ankle-{s}", (0, mid, 0.29 - ANKLE_Z), boot)
        piece(f"cuff-{s}", rod(f"cuff-{s}", 0.27, -0.09, 0.09), "cream", f"ankle-{s}", (0, 0, 0.02), boot)
    piece("shoulder-cap", rod("shoulder-cap", 0.31, -0.21, 0.4 + 0.02, "X", 0.08), "cream", "shoulder", part="shoulder")
    piece("upper-arm", rod("upper-arm", 0.14, -UPPER, -0.1), "slate", "shoulder", part="arm")
    piece("elbow-hinge", rod("elbow-hinge", 0.2, -0.2, 0.2, "X"), "cream", "elbow", part="arm")
    piece("fore-arm", rod("fore-arm", 0.12, -FORE, 0.0), "slate", "elbow", part="arm")
    piece("palm", rod("palm", 0.19, -0.12, 0.08), "cream", "wrist", part="hand")
    for s, y in (("front", -0.12), ("back", 0.12)):
        piece(f"finger-{s}", box(f"finger-{s}", (0.2, 0.07, 0.26), 0.025), "cream", "wrist", (0, y, -0.2), "hand")
    parcel = piece("parcel", box("parcel", PARCEL, 0.045), "parcel", None, part="parcel")
    piece("parcel-handle", bow("parcel-handle", 0.46, HANDLE, 0.04), "slate", parcel, (0, 0, PARCEL[2] / 2), "handle")
    J["parcel"] = parcel
    J["handle"] = add("handle", None, None, C["rig"], parcel, (0, 0, PARCEL[2] / 2 + HANDLE))
    J["handle"].empty_display_size = 0.15

    # Around it.
    top = PEDESTAL[2]
    table = [(0.42, 0), (0.42, 0.06), (0.38, 0.1), (0.16, 0.14), (0.12, 0.3), (0.12, top - 0.3), (0.2, top - 0.2), (0.62, top - 0.17), (0.68, top - 0.12), (0.68, top - 0.04), (0.64, top)]
    M["floor"] = material("floor", PALETTE["floor"], 1.0, specular=0.0)
    add("floor", lathe("floor", [(60, -0.2), (60, 0.0)], steps=96), M["floor"], C["set"])
    add("pedestal", lathe("pedestal", table), material("pedestal", PALETTE["teal"], 0.8, specular=0.2), C["set"], at=(PEDESTAL[0], PEDESTAL[1], 0))
    add("pole", rod("pole", 0.045, 0, POLE[2], round_=0.005), M["slate"], C["set"], at=(POLE[0], POLE[1], 0))
    for (name, at), mat in zip(MARKERS.items(), ("coral", "cream")):
        o = add(name, ball(name, 0.3), M[mat], C["markers"], at=at)
        o["mark"] = name
        add(f"{name}-post", rod(f"{name}-post", 0.07, 0, at[2] - 0.25), M["slate"], C["set"], at=(at[0], at[1], 0))
    facing = (0, 0, math.radians(LAST_YAW))
    add("card", box("card", (1.2, 0.04, 0.9)), material("neutral-card", PALETTE["neutral"], 1.0, specular=0.0), C["card"], at=CARD, rot=facing)
    add("card-frame", box("card-frame", (1.3, 0.04, 1.0), 0.015), M["slate"], C["card"], at=Vector(CARD) + turn(LAST_YAW) * -0.03, rot=facing)
    add("card-foot", rod("card-foot", 0.05, 0, CARD[2] - 0.45), M["slate"], C["card"], at=(*(Vector(CARD) + turn(LAST_YAW) * -0.03).xy, 0))
    show(C["card"], p["cardVisible"])

    sun("key", C["lights"], p["keyEnergy"], p["keyAzimuth"], p["keyElevation"], 2.5, (1.0, 0.97, 0.92))
    sun("fill", C["lights"], 0.55, 15, 30, 20, (0.85, 0.92, 1.0), False)

    for name, yaw in VIEWS.items():
        c = camera(f"view-{name}", C["cameras"], ortho=VIEW_PX / PPU / (p["sideCameraScale"] if name == "side" else 1))
        aim(c, Vector((0, 0, VIEW_Z)) + turn(yaw) * 30, -turn(yaw))
    J["cam"] = camera("clip-camera", C["cameras"], fov=p["cameraFov"])
    scene.camera = J["cam"]
    animate(scene, p, J, C["effect"])
    return scene, C


def show(collection, on):
    collection.hide_render = collection.hide_viewport = not on


# ---- Movement: every pose is worked out from the time, then written as keys, so scene.blend can be scrubbed ----
def bend(a, b, first, second, forward):
    """Two bones in the y-z plane from a to b. Gives the turn about x of both, measured from hanging down."""
    dy, dz = b[0] - a[0], b[1] - a[1]
    far = math.hypot(dy, dz)
    if not abs(first - second) < far < first + second:
        raise RuntimeError(f"a limb cannot reach its place ({far:.3f} units, it has {first + second:.3f})")
    base = math.atan2(dy, -dz)
    one = base - forward * math.acos((first**2 + far**2 - second**2) / (2 * first * far))
    knee = (a[0] + first * math.sin(one), a[1] - first * math.cos(one))
    return one, math.atan2(b[0] - knee[0], knee[1] - b[1])


def pose(t, p):
    """The moment t in ms; None is the neutral standing pose. Places are (y, z) in the world."""
    if t is None:
        return {"root": 0.0, "dip": 0.0, "lean": 0.0, "L": (0.0, ANKLE_Z, 0.0), "R": (0.0, ANKLE_Z, 0.0), "grip": (0.0, ARM_Z + 1.7 - UPPER - FORE - HAND + 0.03), "parcel": None}
    go = smooth(t, 0, 470)
    step = min(1.0, t / PLANT)
    # The right boot swings, lands flat at PLANT and then stays. `bootSlide` is the mistake: it creeps on.
    lift = math.sin(math.pi * step) if t < PLANT else 0.0
    creep = p["bootSlide"] * min(1.0, max(0.0, (t - PLANT) / (END_MS - PLANT)))
    right = (0.35 - 1.05 * smooth(t, 0, PLANT) - creep, ANKLE_Z + 0.34 * lift, -math.radians(16) * lift)
    # The left boot rolls over its toe.
    up = math.radians(17) * smooth(t, 200, 520)
    toe = 0.1 + TOE_Y
    left = (toe - TOE_Y * math.cos(up) - ANKLE_Z * math.sin(up), -TOE_Y * math.sin(up) + ANKLE_Z * math.cos(up), up)
    over = PEDESTAL[2] + PARCEL[2] + HANDLE
    drop = 0.06
    y = -0.12 + (PEDESTAL[1] + 0.12) * smooth(t, 60, 540)
    z = 2.0 + 0.72 * smooth(t, 0, 330) - (2.72 - over - drop) * smooth(t, 400, RELEASE)
    held = (y, z)
    if t > RELEASE:
        away = smooth(t, RELEASE, 980)
        z += 0.42 * away
        y += 0.38 * smooth(t, RELEASE + 60, 1050)
        held = (PEDESTAL[1], over + drop * (1 - min(1.0, (t - RELEASE) / (CONTACT - RELEASE)) ** 2))
    lean = math.radians(-3 * smooth(t, 0, 200) + 11 * smooth(t, 230, RELEASE) - 5 * smooth(t, RELEASE + 50, 1100))
    dip = 0.05 * math.sin(math.pi * step) + 0.10 * smooth(t, 250, RELEASE) - 0.05 * smooth(t, RELEASE + 50, 1100)
    return {"root": -0.45 * go, "dip": dip, "lean": lean, "L": left, "R": right, "grip": (y, z), "parcel": held}


def apply(q, J):
    J["pelvis"].location = (0, q["root"], 1.7 - q["dip"])
    J["waist"].rotation_euler.x = q["lean"]
    for s in ("L", "R"):
        y, z, pitch = q[s]
        a, b = bend((q["root"], HIP_Z - q["dip"]), (y, z), THIGH, SHIN, 1)
        J[f"hip-{s}"].rotation_euler.x, J[f"knee-{s}"].rotation_euler.x, J[f"ankle-{s}"].rotation_euler.x = a, b - a, pitch - b
    from_ = (q["root"] - ARM_Z * math.sin(q["lean"]), 1.7 - q["dip"] + ARM_Z * math.cos(q["lean"]))
    a, b = bend(from_, (q["grip"][0], q["grip"][1] + HAND), UPPER, FORE, -1)
    J["shoulder"].rotation_euler.x, J["elbow"].rotation_euler.x, J["wrist"].rotation_euler.x = a - q["lean"], b - a, -b
    y, z = q["parcel"] or q["grip"]
    J["parcel"].location = (J["shoulder"].location.x, y, z - HANDLE - PARCEL[2] / 2)


def clip_camera(t, p):
    """A shallow arc around the courier. cameraShift moves the whole path to the right without turning it."""
    away = turn(LAST_YAW - 22 * (1 - smooth(t, 0, SETTLE)), 10)
    q = (-away).to_track_quat("-Z", "Y")
    return Vector((-0.2, -0.75, 2.55)) + away * 14.5 + q @ Vector((p["cameraShift"], 0, 0)), q


def animate(scene, p, J, effect):
    rng = random.Random(p["seed"])
    n = 40
    glow = material("spark", (0, 0, 0), 1.0, specular=0.0)
    b, node = glow.node_tree.nodes["Principled BSDF"], glow.node_tree.nodes.new("ShaderNodeObjectInfo")
    glow.surface_render_method = "BLENDED"
    glow.node_tree.links.new(node.outputs["Color"], b.inputs["Emission Color"])
    glow.node_tree.links.new(node.outputs["Alpha"], b.inputs["Alpha"])
    b.inputs["Emission Strength"].default_value = 1.0
    shape = ball("spark", 0.09)
    shape.materials.append(glow)
    sparks = []
    for i in range(n):
        o = add(f"spark-{i:02d}", shape, None, effect)
        o.visible_shadow = False
        sparks.append((o, 2 * math.pi * (i + rng.uniform(-0.3, 0.3)) / n, rng.uniform(0.9, 1.0), rng.uniform(0.7, 1.25), rng.uniform(0.10, 0.34)))
    rig = [J[k] for k in ("pelvis", "waist", "shoulder", "elbow", "wrist", "parcel")] + [J[f"{k}-{s}"] for k in ("hip", "knee", "ankle") for s in ("L", "R")]
    amber = [linear(c) for c in PALETTE["amber"]]
    onset = CONTACT + p["burstDelayMs"]
    for frame in (NEUTRAL, *range(END_MS // STEP_MS + 1)):
        t = None if frame == NEUTRAL else frame * STEP_MS
        apply(pose(t, p), J)
        for o in rig:
            for path in ("location", "rotation_euler"):
                o.keyframe_insert(path, frame=frame)
        cam = J["cam"]
        cam.location, cam.rotation_quaternion = clip_camera(SETTLE if t is None else t, p)
        for path in ("location", "rotation_quaternion"):
            cam.keyframe_insert(path, frame=frame)
        # A delay moves the whole burst. One longer than 100 ms is cut off by the end of the clip.
        on = t is not None and onset <= t < onset + BURST_MS
        k = (t - onset) / BURST_MS if on else 0.0
        for o, a, reach, size, hop in sparks:
            # It starts just outside the parcel, so the first spark can be seen from the first moment on.
            r = reach * (0.72 + (p["burstRadius"] - 0.72) * (1 - (1 - k) ** 2.2))
            o.location = (J["parcel"].location.x + r * math.cos(a), PEDESTAL[1] + r * math.sin(a), PEDESTAL[2] + 0.1 + hop * math.sin(math.pi * min(1.0, k * 1.15)))
            o.scale = (size * (1 - 0.45 * k),) * 3
            o.color = (*amber, 1 - smooth(k, 0.35, 1.05))
            o.hide_render = o.hide_viewport = not on
            for path in ("location", "scale", "color", "hide_render", "hide_viewport"):
                o.keyframe_insert(path, frame=frame)


# ---- From the world to the picture ----------------------------------------------------------------------------
def project(cam, size, point):
    """px from the top left corner, y down. Worked out here on purpose, then compared with Blender's own answer."""
    w, h = size
    v = cam.matrix_world.inverted() @ Vector(point)
    if cam.data.type == "ORTHO":
        scale = h / cam.data.ortho_scale
    else:
        if v.z > -1e-6:
            return None
        scale = h / 2 / math.tan(cam.data.angle_y / 2) / -v.z
    return w / 2 + v.x * scale, h / 2 - v.y * scale


CHECKS = []


def check(name, ok, **values):
    CHECKS.append({"check": name, "ok": bool(ok), **values})
    if not ok:
        raise RuntimeError(f"check failed: {name} {values}")


def check_projection(scene, cam, size, points, name):
    worst = 0.0
    scene.render.resolution_x, scene.render.resolution_y = size  # Blender's own function reads the shape of the picture here
    for q in points:
        ours, theirs = project(cam, size, q), world_to_camera_view(scene, cam, Vector(q))
        worst = max(worst, math.hypot(ours[0] - theirs.x * size[0], ours[1] - (1 - theirs.y) * size[1]))
    check(f"{name}: projection agrees with Blender", worst < 0.01, maxPx=round(worst, 5))


def render(scene, cam, size, path, samples=None):
    r = scene.render
    scene.camera, (r.resolution_x, r.resolution_y) = cam, size
    if samples:
        scene.eevee.taa_render_samples = samples
    r.filepath = path
    bpy.ops.render.render(write_still=True, scene=scene.name)
    r.filepath = "//"


def pixels(path):
    """The bytes of a picture, top row first."""
    i = bpy.data.images.load(path)
    i.colorspace_settings.name = "Non-Color"
    a = np.empty(i.size[0] * i.size[1] * 4, dtype=np.float32)
    i.pixels.foreach_get(a)
    out = np.rint(a.reshape(i.size[1], i.size[0], 4)[::-1] * 255).astype(np.uint8)
    bpy.data.images.remove(i)
    return out


class IdPass:
    """Flat exact colours, hard edges, transparent ground, and only the objects that `keep` lets through."""

    def __init__(self, scene, keep):
        self.scene, self.keep = scene, keep

    def __enter__(self):
        s = self.scene
        self.objects = [(o, o.hide_render) for o in s.objects if o.type == "MESH"]
        self.collections = [(c, c.hide_render) for c in s.collection.children]
        self.exposure, self.engine = s.view_settings.exposure, s.render.engine
        for o, was in self.objects:
            o.hide_render = not self.keep(o)
        for c, _ in self.collections:
            c.hide_render = False
        s.view_settings.exposure = 0
        s.render.engine, s.render.film_transparent, s.display.render_aa = "BLENDER_WORKBENCH", True, "OFF"
        d = s.display.shading
        d.light, d.color_type, d.show_shadows, d.show_cavity, d.show_object_outline, d.show_specular_highlight = "FLAT", "OBJECT", False, False, False, False

    def __exit__(self, *_):
        s = self.scene
        for o, was in self.objects + self.collections:
            o.hide_render = was
        s.view_settings.exposure, s.render.engine, s.render.film_transparent = self.exposure, self.engine, False


def centre_of(path):
    a = pixels(path)[..., 3] > 0
    ys, xs = np.nonzero(a)
    return (float(xs.mean() + 0.5), float(ys.mean() + 0.5)) if len(xs) else None


def check_marks(scene, cam, size, points, folder, name):
    """Render each known point as a small ball and look where its middle really is in the picture."""
    worst = 0.0
    for k, q in enumerate(points):
        radius = 0.06 if cam.data.type == "ORTHO" else 0.12
        o = add("check-ball", ball("check-ball", radius), None, scene.collection, at=q)
        path = os.path.join(folder, f".check-{k}.png")
        with IdPass(scene, lambda other: other == o):
            render(scene, cam, size, path)
        seen, want = centre_of(path), project(cam, size, q)
        os.remove(path)
        bpy.data.objects.remove(o)
        worst = max(worst, math.hypot(seen[0] - want[0], seen[1] - want[1]) if seen else math.inf)
    check(f"{name}: known points are drawn where they should be", worst < 0.6, maxPx=round(worst, 3))


# ---- Output: the views --------------------------------------------------------------------------------------------
def extent(a):
    ys, xs = np.nonzero(a)
    return {"x": int(xs.min()), "y": int(ys.min()), "width": int(np.ptp(xs)) + 1, "height": int(np.ptp(ys)) + 1} if len(xs) else None


def id_view(scene, cam, path, parts):
    with IdPass(scene, lambda o: o.get("part") in parts):
        render(scene, cam, (VIEW_PX, VIEW_PX), path)
    a = pixels(path)
    solid = a[..., 3] > 0
    known = {ID[k] for k in parts}
    found = {tuple(int(v) for v in c) for c in np.unique(a[solid][:, :3], axis=0)}
    check(f"{os.path.basename(path)}: only exact part colours", found <= known and set(np.unique(a[..., 3])) <= {0, 255}, colours=len(found))
    box_ = extent(solid)
    check(f"{os.path.basename(path)}: shows the subject", bool(box_))
    return a, box_


def views(scene, out):
    scene.frame_set(NEUTRAL)
    parts = sorted({o["part"] for o in scene.objects if o.get("part") in ID}, key=list(ID).index)
    sizes = {}
    for folder, keep in (("views", parts), ("views-torso", ["torso"])):
        os.mkdir(os.path.join(out, folder))
        listed = []
        for name in VIEWS:
            cam = scene.objects[f"view-{name}"]
            size = (VIEW_PX, VIEW_PX)
            # A scene that was opened again may have been edited: its cameras still have to look where the file says.
            looks = cam.matrix_world.to_quaternion() @ Vector((0, 0, -1))
            check(f"{name}: the camera looks level from yaw {VIEWS[name]}", cam.data.type == "ORTHO" and (looks + turn(VIEWS[name])).length < 1e-4)
            points = list(CALIBRATION.values())
            _, box_ = id_view(scene, cam, os.path.join(out, folder, f"{name}.png"), keep)
            if folder == "views":
                check_projection(scene, cam, size, points, name)
                check_marks(scene, cam, size, points, os.path.join(out, folder), name)
            else:
                sizes[name] = box_
            at = {k: project(cam, size, v) for k, v in CALIBRATION.items()}
            origin = project(cam, size, (0, 0, 0))
            listed.append({
                "id": name, "image": f"{name}.png", "yaw": VIEWS[name], "pitch": 0, "projection": "orthographic",
                "pixelsPerUnit": round(VIEW_PX / cam.data.ortho_scale, 4), "nominalPixelsPerUnit": PPU,
                "origin": {"x": round(origin[0], 3), "y": round(origin[1], 3)}, "markers": {k: {"x": round(x, 3), "y": round(y, 3)} for k, (x, y) in at.items()}, "subjectBox": box_,
                "cutOff": min(box_["x"], box_["y"]) <= 0 or max(box_["x"] + box_["width"], box_["y"] + box_["height"]) >= VIEW_PX,
            })
        dump(os.path.join(out, folder, "views.json"), {
            "version": 1, "kind": "parcel-run-views", "unit": "unit", "sizePx": [VIEW_PX, VIEW_PX], "pose": "neutral",
            "note": "pixelsPerUnit is what the camera really used. nominalPixelsPerUnit is what every view should have.",
            "parts": [{"id": k, "color": list(ID[k])} for k in keep], "calibrationPoints": {k: list(v) for k, v in CALIBRATION.items()}, "views": listed,
        })
    return sizes


def flatten(scene, C, folder):
    """The negative control: what the front camera sees, as coloured pieces on a card 0.02 units thick."""
    scene.frame_set(NEUTRAL)
    cam, path = scene.objects["view-front"], os.path.join(folder, ".front.png")
    parts = list(ID)
    layers = []
    for keep, wanted, near, far in ((["torso"], ["torso"], 0.0, 0.01), (parts, [k for k in parts if k != "torso"], -0.01, 0.0)):
        a, _ = id_view(scene, cam, path, keep)
        os.remove(path)
        layers += [(k, (a[..., 3] > 0) & (a[..., :3] == ID[k]).all(-1), near, far) for k in wanted]
    mats = {}
    # A part made of several pieces takes the surface of its largest one.
    for o in sorted(C["courier"].objects, key=lambda o: -math.prod(o.dimensions)):
        mats.setdefault(o["part"], o.data.materials[0])
        if o.name != "parcel":
            bpy.data.objects.remove(o)
    # The parcel object carries the grip joint, so it stays, without its shape.
    keeper = scene.objects["parcel"]
    keeper.name, keeper.hide_render, keeper.hide_viewport = "parcel-joint", True, True
    del keeper["part"]
    for name, mask, near, far in layers:
        done, live = [], {}
        for y in range(VIEW_PX + 1):
            row = np.concatenate([[0], mask[y].astype(np.int8), [0]]) if y < VIEW_PX else np.zeros(VIEW_PX + 2, np.int8)
            edges = np.flatnonzero(np.diff(row))
            runs = set(zip(edges[::2].tolist(), edges[1::2].tolist()))
            for r in [r for r in live if r not in runs]:
                done.append((*r, live.pop(r), y))
            for r in runs:
                live.setdefault(r, y)
        verts, faces = [], []
        for x0, x1, y0, y1 in done:
            n = len(verts)
            X, Z = [(x - VIEW_PX / 2) / PPU for x in (x0, x1)], [VIEW_Z - (y - VIEW_PX / 2) / PPU for y in (y1, y0)]
            verts += [(x, y, z) for x in X for y in (near, far) for z in Z]
            faces += [tuple(n + i for i in f) for f in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3))]
        if verts:
            add(f"flat-{name}", mesh_of(f"flat-{name}", verts, faces, False), mats[name], C["courier"], part=name)


# ---- Output: the still ------------------------------------------------------------------------------------------------
def patches(scene, cam, size, cell=8):
    """Find the largest square of the picture that shows one flat, evenly lit surface, for each thing of interest."""
    w, h = size
    graph = bpy.context.evaluated_depsgraph_get()
    key = scene.objects["key"]
    to_sun = key.matrix_world.to_quaternion() @ Vector((0, 0, 1))
    side = to_sun.orthogonal().normalized()
    up = to_sun.cross(side)
    spread = math.tan(key.data.angle)  # twice the half angle: well clear of the soft edge
    rays = [to_sun] + [(to_sun + (side * math.cos(a) + up * math.sin(a)) * spread).normalized() for a in (0, math.pi / 2, math.pi, 3 * math.pi / 2)]
    turned, eye = cam.matrix_world.to_quaternion(), cam.matrix_world.translation
    f = h / 2 / math.tan(cam.data.angle_y / 2)
    cols, rows = w // cell, h // cell
    best = {}
    above = [(None, 0)] * (cols + 1)
    for j in range(rows):
        line, left = [(None, 0)], (None, 0)
        for i in range(cols):
            d = turned @ Vector(((i + 0.5) * cell - w / 2, h / 2 - (j + 0.5) * cell, -f)).normalized()
            hit, at, normal, _, o, _ = scene.ray_cast(graph, eye, d)
            if not hit:
                label = "background"
            elif o.name in ("floor", "card", "torso", "flat-torso", "parcel", "flat-parcel"):
                lit = [normal.dot(r) > 0.02 and not scene.ray_cast(graph, at + normal * 0.002, r)[0] for r in rays]
                state = "lit" if all(lit) else "shaded" if not any(lit) else "edge"
                label = (o.name.replace("flat-", ""), tuple(round(v, 2) for v in normal), state)
            else:
                label = None
            # The side of the largest even square that ends in this cell.
            near = (above[i], above[i + 1], line[i])
            n = 1 + min(s if k == label else 0 for k, s in near) if label else 0
            line.append((label, n))
            if n > best.get(label, (0,))[0]:
                best[label] = (n, i, j)
        above = line

    def of(name, state=None):
        found = [(n, i, j, k) for k, (n, i, j) in best.items() if (k == name if isinstance(k, str) else k and k[0] == name and (state is None or k[2] == state)) and n >= 4]
        if not found:
            return None
        n, i, j, k = max(found, key=lambda v: v[0])
        # One cell of margin all around, then at most 96 px from the middle.
        x, y, s = (i - n + 2) * cell, (j - n + 2) * cell, (n - 2) * cell
        cut = max(0, s - 96) // 2
        return {"x": x + cut, "y": y + cut, "width": s - 2 * cut, "height": s - 2 * cut, **({} if isinstance(k, str) else {"light": k[2]})}

    return {"card": of("card"), "floorLit": of("floor", "lit"), "floorShaded": of("floor", "shaded"), "torso": of("torso"), "parcel": of("parcel"), "background": of("background")}


def still(scene, p, out):
    folder = os.path.join(out, "still")
    os.mkdir(folder)
    scene.frame_set(NEUTRAL)
    cam = scene.objects["clip-camera"]
    check_projection(scene, cam, STILL_SIZE, [*MARKERS.values(), POLE], "still")
    render(scene, cam, STILL_SIZE, os.path.join(folder, "beauty.png"), 64)
    to_sun = turn(p["keyAzimuth"], p["keyElevation"])
    top = Vector(POLE)
    tip = top - to_sun * (top.z / to_sun.z)
    graph, eye = bpy.context.evaluated_depsgraph_get(), cam.matrix_world.translation

    def own(k):
        """Is the shadow at this part of its length cast by the pole alone, and can the camera see it?"""
        q = Vector((top.x, top.y, 0)).lerp(tip, k) + Vector((0, 0, 0.002))
        up = scene.ray_cast(graph, q, to_sun)
        seen = scene.ray_cast(graph, eye, (q - eye).normalized(), distance=(q - eye).length - 0.02)
        x, y = project(cam, STILL_SIZE, q)
        return (up[4].name == "pole" if up[0] else k > 1) and not (up[0] and k > 1) and not seen[0] and 0 <= x <= STILL_SIZE[0] and 0 <= y <= STILL_SIZE[1]

    px = lambda q: dict(zip("xy", (round(v, 2) for v in project(cam, STILL_SIZE, q))))
    dump(os.path.join(folder, "regions.json"), {
        "version": 1, "kind": "parcel-run-regions", "image": "beauty.png", "sizePx": list(STILL_SIZE), "display": "srgb",
        "displayNote": 'Blender view transform "Standard", look "None": the file is plain sRGB, not AgX or filmic.', "exposureStops": p["exposure"],
        "regions": patches(scene, cam, STILL_SIZE),
        "shadow": {"of": "pole", "contact": px((POLE[0], POLE[1], 0)), "top": px(top), "tip": px(tip), "clear": all(own(k) for k in (0.25, 0.5, 0.75, 0.95, 1.1)), "world": {"contact": [POLE[0], POLE[1], 0.0], "top": list(POLE), "tip": [round(v, 5) for v in tip]}},
        "key": {"azimuth": p["keyAzimuth"], "elevation": p["keyElevation"], "toLight": [round(v, 6) for v in to_sun], "sizeDegrees": 2.5},
    })


# ---- Output: the material board ----------------------------------------------------------------------------------------
def material_board(p, out):
    folder = os.path.join(out, "material")
    os.mkdir(folder)
    s = bpy.data.scenes.new("material-board")
    prepare(s, (0.33, 0.35, 0.39), 0.25)
    root = s.collection
    per = 128  # px per unit
    w, h = BOARD_SIZE
    cam = camera("board-camera", root, ortho=h / per)
    aim(cam, (0, -20, 0), (0, 1, 0))
    dark = (0.42, 0.44, 0.48)
    things = {
        "swatch": (striped("swatch-stripes", p["parcelStripes"], 2.0, 1.0, 0.0, False), box("swatch", (2, 0.1, 2)), (-2.4, 0.0), (256, 256)),
        "parcelBall": (material("ball-parcel-finish", dark, p["parcelRoughness"]), ball("parcel-ball", 0.85), (0.0, 0.0), (217, 217)),
        "controlBall": (material("ball-control", dark, 0.35), ball("control-ball", 0.85), (2.3, 0.0), (217, 217)),
        "card": (material("board-card", PALETTE["neutral"], 1.0, specular=0.0), box("board-card", (1.5, 0.1, 0.5)), (2.3, -1.5), (192, 64)),
        "paint": (material("board-paint", p["paint"], 1.0, specular=0.0), box("board-paint", (1.5, 0.1, 0.5)), (0.0, -1.5), (192, 64)),
    }
    regions = {}
    for name, (mat, mesh, (x, z), (pw, ph)) in things.items():
        o = add(f"board-{name}", mesh, mat, root, at=(x, 0, z))
        if "Ball" in name:
            mesh.shade_smooth()
        cx, cy = w / 2 + x * per, h / 2 - z * per
        regions[name] = {"x": round(cx - pw / 2), "y": round(cy - ph / 2), "width": pw, "height": ph}
        check_projection(s, cam, BOARD_SIZE, [(x - pw / per / 2, 0, z + ph / per / 2)], f"board {name}")
    lights = {"a": (-45, 40), "b": (40, 55)}
    for name, (yaw, pitch) in lights.items():
        lamp = sun(f"board-key-{name}", root, 2.4, yaw, pitch, 6, shadow=False)
        render(s, cam, BOARD_SIZE, os.path.join(folder, f"{name}.png"), 64)
        lamp.hide_render = lamp.hide_viewport = True
    dump(os.path.join(folder, "regions.json"), {
        "version": 1, "kind": "parcel-run-material", "sizePx": list(BOARD_SIZE), "display": "srgb", "pixelsPerUnit": per, "projection": "orthographic",
        "images": {k: {"image": f"{k}.png", "light": {"azimuth": y, "elevation": e, "toLight": [round(v, 6) for v in turn(y, e)], "sizeDegrees": 6}} for k, (y, e) in lights.items()},
        "regions": regions, "stripesAcrossSwatch": p["parcelStripes"],
        "note": "parcelBall has the roughness of the parcel, controlBall always has 0.35. Both have one plain grey colour. paint is the colour of the torso without gloss.",
    })


# ---- Output: the clip --------------------------------------------------------------------------------------------------
def clip(scene, C, p, out):
    folder = os.path.join(out, "clip")
    os.mkdir(folder)
    cam = scene.objects["clip-camera"]
    graph = bpy.context.evaluated_depsgraph_get()
    joints = [("pelvis", None), ("waist", "pelvis")]
    for s in ("L", "R"):
        joints += [(f"hip-{s}", "pelvis"), (f"knee-{s}", f"hip-{s}"), (f"ankle-{s}", f"knee-{s}"), (f"heel-{s}", f"ankle-{s}"), (f"toe-{s}", f"ankle-{s}")]
    joints += [("shoulder", "waist"), ("elbow", "shoulder"), ("wrist", "elbow"), ("hand", "wrist"), ("parcel", None), ("handle", "parcel")]
    world = {k: [] for k, _ in joints}
    fixed = {**MARKERS, "pole-top": POLE}
    flat = {k: [] for k in fixed}
    cams, frames, seconds = [], [], 0.0
    points = [*MARKERS.values(), POLE]
    nice = lambda v: [round(x, 6) + 0.0 for x in v]
    for frame in range(END_MS // STEP_MS + 1):
        t = frame * STEP_MS
        scene.frame_set(frame)
        graph.update()
        for k in world:
            world[k].append({"t": t, "at": nice(scene.objects[k].evaluated_get(graph).matrix_world.translation)})
        q = cam.matrix_world.to_quaternion().normalized()
        cams.append({"t": t, "position": nice(cam.matrix_world.translation), "rotation": [round(v, 9) + 0.0 for v in (q.x, q.y, q.z, q.w)], "fov": round(math.degrees(cam.data.angle_y), 6)})
        for k, at in fixed.items():
            x, y = project(cam, CLIP_SIZE, at)
            eye = cam.matrix_world.translation
            d = Vector(at) - eye
            hit, _, _, _, o, _ = scene.ray_cast(graph, eye, d.normalized(), distance=d.length - (0.32 if k in MARKERS else 0.06))
            state = "outside" if not (0 <= x <= CLIP_SIZE[0] and 0 <= y <= CLIP_SIZE[1]) else "hidden" if hit else "seen"
            flat[k].append({"t": t, "at": [round(x, 4), round(y, 4)], "state": state})
        if frame in (0, END_MS // STEP_MS):
            check_projection(scene, cam, CLIP_SIZE, points, f"clip {t} ms")
            check_marks(scene, cam, CLIP_SIZE, [q_ for q_ in points if all(0 < v < m for v, m in zip(project(cam, CLIP_SIZE, q_), CLIP_SIZE))], folder, f"clip {t} ms")
        name = lambda kind: os.path.join(folder, f"{kind}-{t:04d}.png")
        show(C["effect"], False)
        render(scene, cam, CLIP_SIZE, name("clean"), 32)
        show(C["effect"], True)
        if any(not o.hide_render for o in C["effect"].objects):
            render(scene, cam, CLIP_SIZE, name("frame"), 32)
        else:
            shutil.copyfile(name("clean"), name("frame"))  # no spark exists at this moment: it is the same picture
        others = [c for c in C.values() if c != C["effect"]]
        was = [c.hide_render for c in others]
        for c in others:
            c.hide_render = True
        scene.render.film_transparent = True
        render(scene, cam, CLIP_SIZE, name("effect"), 32)
        scene.render.film_transparent = False
        for c, v in zip(others, was):
            c.hide_render = v
        frames.append({"t": t, "image": f"frame-{t:04d}.png", "clean": f"clean-{t:04d}.png", "mask": f"effect-{t:04d}.png"})
    onset = CONTACT + p["burstDelayMs"]
    dump(os.path.join(folder, "export.json"), {
        "version": 1, "kind": "scene-export",
        "source": {"app": "Blender", "appVersion": bpy.app.version_string, "renderer": "EEVEE", "seed": p["seed"], "samples": 32, "display": "srgb"},
        "unit": "unit", "coordinates": {"up": "+Z", "handedness": "right"},
        "picture": {"width": CLIP_SIZE[0], "height": CLIP_SIZE[1], "pixelAspect": 1},
        "clock": "clip-start",
        "camera": {"projection": "perspective", "looksAlong": "-Z", "fovAxis": "vertical", "samples": cams},
        "cuts": [], "floor": 0,
        "tracks": [{"id": k, "space": "world", "parent": up, "samples": world[k]} for k, up in joints]
        + [{"id": k, "space": "world", "samples": [{"t": s["t"], "at": nice(at)} for s in flat[k]]} for k, at in fixed.items()]
        + [{"id": f"{k}-px", "space": "image", "samples": v} for k, v in flat.items()],
        "events": [{"id": k, "t": t} for k, t in (("foot-plant", PLANT), ("hand-release", RELEASE), ("parcel-contact", CONTACT), ("spark-onset", onset), ("camera-settle", SETTLE))],
        "frames": frames,
    })
    return {"stance": {"foot": "R", "joints": ["heel-R", "toe-R", "ankle-R"], "fromMs": PLANT, "toMs": END_MS}, "effect": {"emitter": nice((scene.objects["parcel"].matrix_world.translation.x, PEDESTAL[1], PEDESTAL[2])), "onsetMs": onset, "endMs": min(END_MS, onset + BURST_MS)}}


# ---- Files --------------------------------------------------------------------------------------------------------------
def dump(path, value):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(value, f, indent=1, allow_nan=False)
        f.write("\n")


def bounds(scene):
    """The real extent of each part in the neutral pose, after modifiers and all transforms."""
    scene.frame_set(NEUTRAL)
    graph, found = bpy.context.evaluated_depsgraph_get(), {}
    for o in scene.objects:
        part = o.get("part")
        if o.type != "MESH" or not part:
            continue
        e = o.evaluated_get(graph)
        m = e.to_mesh()
        a = np.empty(len(m.vertices) * 3, dtype=np.float32)
        m.vertices.foreach_get("co", a)
        a = a.reshape(-1, 3) @ np.array(e.matrix_world.to_3x3()).T + np.array(e.matrix_world.translation)
        e.to_mesh_clear()
        lo, hi = found.get(part, (a.min(0), a.max(0)))
        found[part] = (np.minimum(lo, a.min(0)), np.maximum(hi, a.max(0)))
    return {k: {"min": [round(float(v), 4) for v in lo], "max": [round(float(v), 4) for v in hi], "size": [round(float(v), 4) for v in hi - lo]} for k, (lo, hi) in found.items()}


def arguments():
    a = argparse.ArgumentParser(prog="parcel_run.py", allow_abbrev=False)
    a.add_argument("--out", required=True, help="a new or empty folder")
    a.add_argument("--params", help="a JSON file with parameters")
    a.add_argument("--only", help="a list out of views,still,material,clip")
    a.add_argument("--open", help="scene.blend of an earlier run: draw its views again")
    return a.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])


def main():
    if not bpy.app.background or not bpy.app.factory_startup:
        raise Refused("start Blender with --background --factory-startup, so that no open scene and no add-on is touched.")
    args = arguments()
    parts = [v.strip() for v in args.only.split(",")] if args.only else list(PARTS_OF_RUN)
    if any(v not in PARTS_OF_RUN for v in parts):
        raise Refused(f"--only takes a list out of {','.join(PARTS_OF_RUN)}.")
    given = read_json(args.params, "The params file") if args.params else {}
    if args.open and (args.params or args.only):
        raise Refused("--open draws the views of a saved scene as it is. It takes no --params and no --only.")
    out = os.path.abspath(args.out)
    if os.path.exists(out) and (not os.path.isdir(out) or os.listdir(out)):
        raise Refused("the --out folder has to be new or empty: one folder per trial.")
    p = {k: check_param(k, given[k]) if k in given else v[1] for k, v in PARAMS.items()}
    for k in given:
        check_param(k, given[k])
    run = {"version": VERSION, "kind": "parcel-run", "blender": bpy.app.version_string}
    seconds, extra, sizes = {}, {}, None

    def timed(name, work):
        start = time.perf_counter()
        value = work()
        seconds[name] = round(time.perf_counter() - start, 2)
        return value

    if args.open:
        source = os.path.abspath(args.open)
        beside = os.path.join(os.path.dirname(source), "run.json")
        if not source.endswith(".blend") or not os.path.isfile(source) or not os.path.isfile(beside):
            raise Refused("--open needs a .blend file with the run.json of its run next to it.")
        old = read_json(beside, "The run.json of that scene")
        if old.get("kind") != "parcel-run" or old.get("version") != VERSION or not isinstance(old.get("params"), dict):
            raise Refused("that run.json was not written by this script.")
        with open(source, "rb") as f:
            run["opened"] = {"file": os.path.basename(source), "sha256": hashlib.sha256(f.read()).hexdigest()}
        run["paramsOfOpenedRun"] = {k: check_param(k, v) for k, v in old["params"].items()}
        # use_scripts=False: a script inside the file stays asleep.
        bpy.ops.wm.open_mainfile(filepath=source, load_ui=False, use_scripts=False)
        scene = bpy.data.scenes.get("parcel-run")
        if not scene or any(f"view-{v}" not in scene.objects for v in VIEWS):
            raise Refused("that file does not hold the scene of this script.")
        # Nodes that write files of their own stay out of it, whatever the opened file says.
        scene.render.use_compositing = scene.render.use_sequencer = False
        os.makedirs(out, exist_ok=True)
        sizes = timed("views", lambda: views(scene, out))
        parts = ["views"]
    else:
        run["params"] = p
        os.makedirs(out, exist_ok=True)
        scene, C = timed("build", lambda: build(p))
        if p["flatBillboard"]:
            timed("flatten", lambda: flatten(scene, C, out))
            if "clip" in parts:
                parts.remove("clip")
                extra["left out"] = "clip: a flat picture has no joints to move."
        if "views" in parts:
            sizes = timed("views", lambda: views(scene, out))
        if "still" in parts:
            timed("still", lambda: still(scene, p, out))
        if "clip" in parts:
            extra.update(timed("clip", lambda: clip(scene, C, p, out)))
    run.update({"made": parts, "pose": f"frame {NEUTRAL} is the neutral pose, frame 0 to {END_MS // STEP_MS} the clip, {STEP_MS} ms each", "bounds": bounds(scene), **extra})
    if sizes:
        run["torsoPx"] = {k: [v["width"], v["height"]] for k, v in sizes.items()}
    if not args.open:
        if "material" in parts:
            timed("material", lambda: material_board(p, out))
        bpy.context.window.scene = scene if bpy.context.window else None
        scene.render.resolution_x, scene.render.resolution_y, scene.camera = *STILL_SIZE, scene.objects["clip-camera"]
        # copy=True: the list of recent files of the user is left alone.
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, "scene.blend"), compress=True, copy=True)
    # Written last: a folder without run.json is a run that did not finish.
    dump(os.path.join(out, "run.json"), {**run, "seconds": seconds, "checks": CHECKS})
    print(f"Parcel Run: {', '.join(parts)} done in {sum(seconds.values()):.0f} s, {len(CHECKS)} checks passed.")


try:
    main()
except Refused as e:
    print(f"Parcel Run: {e}", file=sys.stderr)
    sys.stderr.flush()
    sys.exit(2)
