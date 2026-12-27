// The scene check with an `op`: which inspector a spec goes to, and what of its answer is short enough
// for a tool's reply. A spec without `op` is the older framing check (src/checks/scene.ts).
import { InputError } from "../capture.js";
import { animationSchema, inspectAnimation } from "./animation.js";
import { cameraSchema, inspectCamera } from "./camera.js";
import { inspectLight, lightSchema } from "./light.js";
import { inspectMaterial, materialSchema } from "./material.js";
import { inspectModel, modelSchema } from "./model.js";
import { inspectTimeline, timelineSchema } from "./timeline.js";
import { inspectVfx, vfxSchema } from "./vfx.js";
export const SCENE_OPS = ["model", "light", "material", "camera", "animation", "vfx", "timeline"];
export const SCENE_TITLES = {
    model: "3D model",
    light: "Lighting",
    material: "Material",
    camera: "Camera",
    animation: "Character animation",
    vfx: "Effect",
    timeline: "Timeline",
};
/** The `op` of a scene spec. Undefined: the framing check. */
export function sceneOp(spec) {
    const op = spec?.op;
    if (op === undefined)
        return undefined;
    if (typeof op !== "string" || !SCENE_OPS.includes(op))
        throw new InputError(`The scene check has no op ${JSON.stringify(op)?.slice(0, 60)}. It has ${SCENE_OPS.join(", ")}, and without "op" it compares framing.`);
    return op;
}
export async function runScene(ctx, op, parse) {
    switch (op) {
        case "model":
            return inspectModel(ctx, parse(modelSchema));
        case "light":
            return inspectLight(ctx, parse(lightSchema));
        case "material":
            return inspectMaterial(ctx, parse(materialSchema));
        case "camera":
            return inspectCamera(ctx, parse(cameraSchema));
        case "animation":
            return inspectAnimation(ctx, parse(animationSchema));
        case "vfx":
            return inspectVfx(ctx, parse(vfxSchema));
        case "timeline":
            return inspectTimeline(ctx, parse(timelineSchema));
    }
}
const SHOWN_CAUSES = 3;
/** What a tool's reply says about the causes. The rest is in the result file. */
export function shortScene(r) {
    return {
        ...(r.data.confirmed ? { confirmed: r.data.confirmed } : {}),
        ...(r.causes.length ? { causes: r.causes.slice(0, SHOWN_CAUSES).map((c, i) => ({ what: c.what, basis: c.basis, ...(i === 0 || c.basis !== "measured" ? { because: c.because } : {}), ...(c.or?.length ? { or: c.or } : {}), ...(i === 0 && c.test ? { test: c.test } : {}), ...(c.change ? { change: c.change } : {}) })) } : {}),
        ...(r.causes.length > SHOWN_CAUSES ? { moreCauses: r.causes.length - SHOWN_CAUSES } : {}),
        ...(r.missing.length ? { missing: r.missing.slice(0, 3) } : {}),
    };
}
/** A reply is read by a model that pays for every word, and its texts name things from the input. */
const REPLY_CHARS = 2270;
/** Leave out the least useful parts until a reply is short enough. The result file and the report hold all of it. */
export function fitReply(full) {
    const o = structuredClone(full);
    const causes = (o.details.causes ?? []);
    const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
    let left = false;
    const steps = [
        () => o.problems.length > 3 && o.problems.splice(3),
        () => causes.slice(1).forEach((c) => delete c.because),
        () => o.notes.length > 2 && o.notes.splice(2),
        () => causes.forEach((c, i) => c.or && c.or.splice(i ? 1 : 2)),
        () => causes.length > 2 && ((o.details.moreCauses = Number(o.details.moreCauses ?? 0) + causes.length - 2), causes.splice(2)),
        () => o.problems.length > 1 && o.problems.splice(1),
        () => {
            o.headline = short(o.headline, 400);
            o.problems.forEach((p) => (p.detail = short(p.detail, 200)));
            o.notes = o.notes.map((n) => short(n, 200));
            causes.forEach((c) => Object.assign(c, { what: short(c.what, 300) }, c.because && { because: short(c.because, 200) }, c.or && { or: c.or.map((x) => short(x, 120)) }, c.test && { test: short(c.test, 200) }));
            if (Array.isArray(o.details.missing))
                o.details.missing = o.details.missing.slice(0, 2).map((m) => short(m, 200));
        },
    ];
    for (const step of steps) {
        const size = JSON.stringify(o).length;
        if (size + 60 <= REPLY_CHARS || (!left && size <= REPLY_CHARS))
            break;
        step();
        left ||= JSON.stringify(o).length < size;
    }
    if (left)
        o.notes.push("Shortened: the rest is in the result file.");
    return o;
}
export const sayCause = (c) => `${c.what.replace(/(?<![.!?:…。！？])$/, ".")} ${{ measured: "Measured", likely: "Likely", possible: "Possible, not certain" }[c.basis]}: ${c.because}${c.or?.length ? ` It could also be this: ${c.or.join(" ")}` : ""}${c.test ? ` Next: ${c.test}` : ""}`;
