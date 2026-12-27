// A second look at elements the first search did not find. It looks for the whole element at one size;
// text in another font size often breaks into other lines, so here only the start of its first line is
// looked for, at many sizes. A picture is looked for at other sizes, and a plain patch of colour is
// compared at its own place, where only its corners can differ.
import { cornerRadius } from "./analyze/containers.js";
import { dominant, inkBox, luma, parseCssColor, pixel, stdDev } from "./analyze/pixels.js";
import { search } from "./analyze/search.js";
import { bottom, right } from "./checks/verdict.js";
/** Each one costs a few dozen searches. */
const MAX_ELEMENTS = 24;
const REACH = 48;
/** Parts of one drawing lie over each other and move together. */
const SHAPE = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "g", "use", "text"]);
const crosses = (a, b) => a.x < right(b) - 1 && right(a) > b.x + 1 && a.y < bottom(b) - 1 && bottom(a) > b.y + 1;
/** For each finding that only says "not found" or "looks different", one that says what it is, where that can be told. */
export function reread(ref, cur, elements, findings, places, painted) {
    const out = new Map();
    const texts = new Set(elements.filter((e) => e.text && e.isLeaf).map((e) => e.selector));
    // A text in another size can also be taken for one that the design does not have.
    const vague = findings.filter((f) => f.severity !== "low" && f.element && (f.category === "content" || (f.category === "unexpected-element" && texts.has(f.element))));
    if (!vague.length)
        return out;
    const [w, h] = [cur.width, Math.min(ref.height, cur.height)];
    const [curL, refL] = [luma(cur.data, w * h), luma(ref.data, w * h)];
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const inside = (o, e) => {
        for (let p = o; p; p = byIndex.get(p.parent))
            if (p === e)
                return true;
        return false;
    };
    const clipped = (r) => {
        const [x, y] = [Math.max(0, Math.round(r.x)), Math.max(0, Math.round(r.y))];
        const b = { x, y, width: Math.min(w, Math.round(right(r))) - x, height: Math.min(h, Math.round(bottom(r))) - y };
        return b.width >= 4 && b.height >= 4 ? b : undefined;
    };
    // When three of a kind say nothing, neither do the others of that kind.
    const silent = new Map();
    const drawings = new Map();
    for (const f of vague.slice(0, MAX_ELEMENTS)) {
        const e = bySelector.get(f.element);
        const kind = f.element.split(" > ").pop().replace(/:nth-of-type\(\d+\)/g, "");
        if ((silent.get(kind) ?? 0) >= 3)
            continue;
        const box = e && clipped(e.box);
        if (!e || !box)
            continue;
        const over = elements.filter((o) => o.layout && !SHAPE.has(o.tag) && !SHAPE.has(e.tag) && o.index > e.index && !inside(o, e) && crosses(o.box, box));
        if (over.length) {
            // What lies over it was looked for along with it. Where nothing lies, it can be the same as in the design.
            if (!e.text && sameAround(box, over))
                out.set(f, { ...f, severity: "low", confidence: "low", suggestion: `What lies over ${e.selector} moved or changed; the rest of it is as in the design. If it remains: ${f.suggestion}` });
            if (!e.text)
                continue;
        }
        // The shapes of a drawing have the size that the drawing has.
        const drawing = SHAPE.has(e.tag) ? drawingOf(e) : undefined;
        if (drawing) {
            if (!drawings.has(drawing)) {
                const all = clipped(drawing.box);
                drawings.set(drawing, all && stdDev(curL, w, all) >= 6 ? pictureSize(drawing, all) : undefined);
            }
            const size = drawings.get(drawing);
            if (size)
                out.set(f, { confidence: "medium", basis: "estimated", element: drawing.selector, region: { ...drawing.box }, ...size });
            else
                silent.set(kind, (silent.get(kind) ?? 0) + 1);
            continue;
        }
        const made = e.text ? textSize(e, box) : e.isLeaf ? corners(e, box) ?? (plainFill(e) ? (sizedBox(e) ? undefined : patchSize(e, box)) : stdDev(curL, w, box) >= 6 ? pictureSize(e, box) : undefined) : undefined;
        if (!made)
            silent.set(kind, (silent.get(kind) ?? 0) + 1);
        else
            out.set(f, { confidence: "medium", basis: "estimated", element: e.selector, region: { ...e.box }, ...made });
    }
    // Text beside a drawing of another size moved with it. A plain part of a box of another size has its size from that box.
    const sized = new Set([...out.values()].filter((m) => m.category === "size").map((m) => bySelector.get(m.element)));
    for (const f of vague.slice(0, MAX_ELEMENTS)) {
        const e = bySelector.get(f.element);
        if (!e || out.has(f))
            continue;
        if (!e.text && e.isLeaf && plainFill(e)) {
            const by = sizedBox(e);
            if (by)
                out.set(f, { ...f, severity: "low", confidence: "low", suggestion: `Probably a side effect of the size finding on ${by.element}. Fix that first, then re-inspect. If it remains: ${f.suggestion}` });
            continue;
        }
        const drawing = e.text ? [...sized].find((d) => inside(d, e)) : undefined;
        const beside = drawing && clipped({ x: right(drawing.box) + 1, y: e.box.y, width: right(e.box) - right(drawing.box) - 1, height: e.box.height });
        const ink = beside && inkBox(cur.data, w, beside);
        if (drawing && ink && ink.width >= 12 && (search(curL, refL, w, h, ink, REACH)?.score ?? 0) >= 0.85) {
            out.set(f, { ...f, severity: "low", confidence: "low", suggestion: `Probably a side effect of the size finding on ${drawing.selector}. Fix that first, then re-inspect. If it remains: ${f.suggestion}` });
        }
    }
    // Like drawings of one size get one answer, or none when they do not agree.
    const answers = new Map();
    const kindOf = (d) => `${d.selector.split(" > ").pop().replace(/:nth-of-type\(\d+\)/g, "")}|${Math.round(d.box.width)}x${Math.round(d.box.height)}`;
    for (const [d, size] of drawings) {
        if (!size)
            continue;
        const of = answers.get(kindOf(d)) ?? new Map();
        answers.set(kindOf(d), of.set(size.expected.replace(/ \(.*/, ""), (of.get(size.expected.replace(/ \(.*/, "")) ?? 0) + 1));
    }
    const widthIn = (t) => Number(/width ≈ ([\d.]+)px/.exec(t)?.[1]);
    for (const [f, made] of out) {
        const d = bySelector.get(made.element ?? "");
        const of = d && drawings.has(d) ? [...answers.get(kindOf(d)).keys()] : [];
        if (of.length > 1 && Math.max(...of.map(widthIn)) - Math.min(...of.map(widthIn)) > 3)
            out.delete(f);
    }
    // A shape that was not found is in a drawing like those that have another size.
    for (const f of drawings.size ? findings : []) {
        const e = bySelector.get(f.element ?? "");
        const d = e && SHAPE.has(e.tag) && !out.has(f) && f.severity !== "low" && ["content", "unexpected-element", "size"].includes(f.category) ? drawingOf(e) : undefined;
        const like = d && [...out.values()].find((m) => drawings.has(bySelector.get(m.element)) && kindOf(bySelector.get(m.element)) === kindOf(d));
        if (!d || !like)
            continue;
        out.set(f, { ...like, key: `size|${d.selector}|width/height`, element: d.selector, region: { ...d.box }, suggestion: like.suggestion.split(like.element).join(d.selector) });
        drawings.set(d, drawings.get(d));
    }
    // Several shapes of one drawing say one thing.
    const once = new Map();
    for (const [f, made] of out) {
        if (!drawings.size || !drawings.has(bySelector.get(made.element ?? "")))
            continue;
        if (once.has(made.key))
            out.set(f, once.get(made.key));
        else
            once.set(made.key, made);
    }
    // One rule draws like things: what was read for certain on one of them goes for the one that was not.
    for (const [f, made] of out) {
        if (made.property !== "width/height")
            continue;
        const e = bySelector.get(f.element);
        if (SHAPE.has(e.tag))
            continue;
        const twin = [...out.values()].find((m) => m.property === "border-radius" && bySelector.get(m.element).parent === e.parent && Math.abs(bySelector.get(m.element).box.width - e.box.width) <= 1);
        if (twin)
            out.set(f, { ...twin, key: `border-radius|${e.selector}|border-radius`, element: e.selector, region: { ...e.box }, suggestion: twin.suggestion.replace(twin.element, e.selector) });
    }
    return out;
    /** The finding about the size of a box around it. */
    function sizedBox(e) {
        for (let p = byIndex.get(e.parent), n = 0; p && n < 4; p = byIndex.get(p.parent), n++) {
            const f = findings.find((g) => g.severity !== "low" && g.category === "size" && g.element === p.selector);
            if (f)
                return f;
        }
        return undefined;
    }
    /** A patch of one colour: how far that colour goes in the design where the patch is. */
    function patchSize(e, box) {
        const color = parseCssColor(e.style.backgroundColor);
        if (!color || color.alpha < 0.95)
            return undefined;
        const near = clipped({ x: box.x - 40, y: box.y - 40, width: box.width + 80, height: box.height + 80 });
        const is = (x, y) => { const p = pixel(ref.data, w, x, y); return Math.abs(p[0] - color.rgb[0]) + Math.abs(p[1] - color.rgb[1]) + Math.abs(p[2] - color.rgb[2]) <= 12; };
        // The nearest place to its middle that has the colour, along the lines through it.
        const [mx, my] = [box.x + Math.floor(box.width / 2), box.y + Math.floor(box.height / 2)];
        let from;
        for (let r = 0; r <= Math.max(box.width, box.height) / 2 + 6 && !from; r++) {
            from = [[mx - r, my], [mx + r, my], [mx, my - r], [mx, my + r], [mx - r, my - r], [mx + r, my + r], [mx - r, my + r], [mx + r, my - r]].find(([x, y]) => x >= near.x && y >= near.y && x < right(near) && y < bottom(near) && is(x, y));
        }
        if (!from)
            return undefined;
        const met = new Set([from[1] * w + from[0]]);
        const todo = [from];
        let [x0, y0, x1, y1] = [from[0], from[1], from[0], from[1]];
        for (let next = todo.pop(); next; next = todo.pop()) {
            const [x, y] = next;
            // It goes on past everything near: not this patch.
            if (x <= near.x || y <= near.y || x >= right(near) - 1 || y >= bottom(near) - 1)
                return undefined;
            [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
            for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]])
                if (!met.has(v * w + u) && is(u, v)) {
                    met.add(v * w + u);
                    todo.push([u, v]);
                }
        }
        const [tw, th] = [x1 - x0 + 1, y1 - y0 + 1];
        const wrongW = Math.abs(tw - box.width) >= 2;
        const wrongH = Math.abs(th - box.height) >= 2;
        if ((!wrongW && !wrongH) || tw < 4 || th < 3 || met.size < 0.7 * tw * th)
            return undefined;
        const sides = [["width", tw, box.width, wrongW], ["height", th, box.height, wrongH]].filter((s) => s[3]);
        const property = sides.map((s) => s[0]).join("/");
        return {
            key: `size|${e.selector}|${property}`, category: "size", property, severity: sides.some((s) => Math.abs(s[1] - s[2]) >= 8) ? "high" : "medium",
            expected: sides.map((s) => `${s[0]} ≈ ${s[1]}px`).join(", "), actual: sides.map((s) => `${s[0]} ${s[2]}px`).join(", "),
            suggestion: `Set ${sides.map((s) => `${s[0]}: ${s[1]}px`).join(" and ")} on ${e.selector}: its colour goes that far in the design. What is beside and below it moves with it.`,
        };
    }
    function drawingOf(e) {
        let p = byIndex.get(e.parent);
        while (p && SHAPE.has(p.tag))
            p = byIndex.get(p.parent);
        return p?.tag === "svg" ? p : undefined;
    }
    /** One plain colour, whose width and height say nothing about each other. */
    function plainFill(e) {
        return !/^(img|svg|canvas|video|picture|object|iframe|input)$/.test(e.tag) && (parseCssColor(e.style.backgroundColor)?.alpha ?? 0) > 0.05;
    }
    /** The box looks the same in both pictures, apart from where something lies over it in either. */
    function sameAround(box, over) {
        const covered = over.flatMap((o) => {
            const [m, b] = [places.moved.get(o.index), painted(o) ?? places.boxes.get(o.index)?.then];
            // Its shadow reaches further than its box.
            return [o.box, ...(m ? [{ ...o.box, x: o.box.x + m.dx, y: o.box.y + m.dy }] : []), ...(b ? [b] : [])].map((r) => ({ x: r.x - 2, y: r.y - 2, width: r.width + 4, height: r.height + 4 }));
        });
        let [of, same] = [0, 0];
        for (let y = box.y; y < bottom(box); y += 2) {
            for (let x = box.x; x < right(box); x += 2) {
                if (covered.some((r) => x >= r.x && x < right(r) && y >= r.y && y < bottom(r)))
                    continue;
                of++;
                const [p, q] = [pixel(cur.data, w, x, y), pixel(ref.data, w, x, y)];
                if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) <= 18)
                    same++;
            }
        }
        return of >= 0.15 * (box.width / 2) * (box.height / 2) && same >= 0.97 * of;
    }
    /** The scale at which a piece of the page is in the design, if that fits clearly better than its own size. */
    function scaleOf(piece, sizes, least) {
        const plain = search(curL, refL, w, h, piece, REACH)?.score ?? 0;
        // Mostly the same at its own size: it is what it shows that differs.
        if (plain >= 0.7)
            return undefined;
        let best = { s: 1, score: 0 };
        const look = (s) => {
            const m = search(curL, refL, w, h, piece, REACH, s);
            if (m && m.score > best.score)
                best = { s, score: m.score };
        };
        for (const s of sizes)
            look(s);
        const [at] = [best.s];
        for (const d of [-0.02, -0.01, 0.01, 0.02])
            look(at + d);
        return (best.score >= least && best.score >= plain + 0.06) || (best.score >= least - 0.08 && best.score >= plain + 0.25) ? best.s : undefined;
    }
    function textSize(e, box) {
        const size = parseFloat(e.style.fontSize);
        const line = parseFloat(e.style.lineHeight) || 1.2 * size;
        const first = clipped({ x: box.x, y: box.y + parseFloat(e.style.paddingTop || "0"), width: box.width, height: Math.min(line, box.height) });
        const ink = first && inkBox(cur.data, w, first);
        if (!ink || ink.width < 24)
            return undefined;
        // In the design the line can end earlier, so only its start is compared.
        const piece = { ...ink, width: Math.round(Math.min(ink.width, Math.max(4 * size, 0.45 * ink.width))) };
        const step = size >= 24 ? 1 : 0.5;
        const sizes = [];
        for (let v = Math.ceil(0.62 * size); v <= 1.6 * size; v += step)
            if (Math.abs(v - size) >= 0.05 * size)
                sizes.push(v / size);
        const s = scaleOf(piece, sizes, 0.84);
        if (s === undefined)
            return undefined;
        const then = Math.round(size * s * 2) / 2;
        return {
            key: `typography|${e.selector}|font-size`, category: "typography", property: "font-size", severity: Math.abs(1 - s) >= 0.1 ? "high" : "medium",
            expected: `font-size ≈ ${then}px (the start of its text matches the reference at ${s.toFixed(2)}x)`, actual: `font-size ${e.style.fontSize}`,
            suggestion: `Set font-size of ${e.selector} to about ${then}px. Its lines then break at other words, and what is below it moves.`,
        };
    }
    function pictureSize(e, box) {
        const sizes = [];
        for (let v = 0.5; v <= 1.8; v += 0.03)
            if (Math.abs(v - 1) > 0.05)
                sizes.push(v);
        const s = scaleOf(box, sizes, 0.88);
        if (s === undefined)
            return undefined;
        const [tw, th] = [Math.round(e.box.width * s), Math.round(e.box.height * s)];
        if (Math.max(Math.abs(tw - e.box.width), Math.abs(th - e.box.height)) < 2)
            return undefined;
        return {
            key: `size|${e.selector}|width/height`, category: "size", property: "width/height", severity: Math.abs(tw - e.box.width) >= 8 || Math.abs(1 - s) >= 0.2 ? "high" : "medium",
            expected: `width ≈ ${tw}px, height ≈ ${th}px (it matches the reference at ${s.toFixed(2)}x)`, actual: `width ${Math.round(e.box.width)}px, height ${Math.round(e.box.height)}px`,
            suggestion: `Set the size of ${e.selector} to about ${tw}x${th}px. What is beside and below it moves with it.`,
        };
    }
    /** The same patch of colour at the same place, with other corners. */
    function corners(e, box) {
        if (box.width < 8 || box.height < 8)
            return undefined;
        const near = elements.filter((o) => o.parent === e.parent).map((o) => places.moved.get(o.index)).filter((m) => m !== undefined);
        const core = { x: box.x + Math.floor(box.width / 4), y: box.y + Math.floor(box.height / 4), width: Math.ceil(box.width / 2), height: Math.ceil(box.height / 2) };
        const color = dominant(cur.data, w, core).color;
        const far = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
        for (const m of [{ dx: 0, dy: 0 }, ...near]) {
            const at = { ...box, x: box.x + Math.round(m.dx), y: box.y + Math.round(m.dy) };
            if (at.x < 3 || at.y < 3 || right(at) > w - 3 || bottom(at) > h - 3)
                continue;
            const [mx, my] = [Math.floor(box.width / 2), Math.floor(box.height / 2)];
            // Filled up to the middle of each side, and something else just past it.
            const sides = (img, b) => [[b.x + 2, b.y + my, -4], [right(b) - 3, b.y + my, 4]].every(([x, y, d]) => far(pixel(img, w, x, y), color) <= 18 && far(pixel(img, w, x + d, y), color) > 24)
                && [[b.y + 2, -4], [bottom(b) - 3, 4]].every(([y, d]) => far(pixel(img, w, b.x + mx, y), color) <= 18 && far(pixel(img, w, b.x + mx, y + d), color) > 24);
            if (!sides(cur.data, box) || !sides(ref.data, at))
                continue;
            const inner = (b) => ({ x: b.x + 1, y: b.y + 1, width: b.width - 2, height: b.height - 2 });
            const [then, now] = [cornerRadius(ref.data, w, inner(at), color, 18), cornerRadius(cur.data, w, inner(box), color, 18)];
            if (Math.abs(then - now) < 2)
                return undefined;
            const half = Math.round(Math.min(box.width, box.height) / 2);
            const css = parseFloat(e.style.borderTopLeftRadius) || 0;
            const own = Math.min(half, e.style.borderTopLeftRadius.includes("%") ? (css / 100) * Math.min(box.width, box.height) : css);
            const want = Math.max(0, Math.min(half, Math.round(own + then - now)));
            return {
                key: `border-radius|${e.selector}|border-radius`, category: "border-radius", property: "border-radius", severity: "medium",
                expected: `border-radius ≈ ${want}px${want >= half - 1 ? " (round)" : ""}`, actual: `border-radius ${e.style.borderTopLeftRadius}`,
                suggestion: `Set border-radius of ${e.selector} to ${want >= half - 1 ? "50%" : `about ${want}px`}: it has the same colour at the same place, only its corners differ.`,
            };
        }
        return undefined;
    }
}
