import { MATCH, STRONG } from "./constants.js";
import { area, clip, inset, union } from "./geometry.js";
import { dist, dominant, foreign, matchFraction, parseCssColor, pixel, px, toHex } from "./pixels.js";
import { describeShift, fmt, make, severityForPx } from "./findings.js";
/** Grow `start` while the strip just outside it is mostly `color`. Null if it runs into `limit`. */
export function growBox(buf, w, start, color, tol, limit) {
    let L = start.x;
    let T = start.y;
    let R = start.x + start.width - 1;
    let B = start.y + start.height - 1;
    const lx = limit.x;
    const ly = limit.y;
    const rx = limit.x + limit.width - 1;
    const by = limit.y + limit.height - 1;
    for (let round = 0; round < 8; round++) {
        const before = [L, T, R, B].join();
        while (L - 1 >= lx && matchFraction(buf, w, L - 1, T, L - 1, B, color, tol) >= 0.6)
            L--;
        while (R + 1 <= rx && matchFraction(buf, w, R + 1, T, R + 1, B, color, tol) >= 0.6)
            R++;
        while (T - 1 >= ly && matchFraction(buf, w, L, T - 1, R, T - 1, color, tol) >= 0.6)
            T--;
        while (B + 1 <= by && matchFraction(buf, w, L, B + 1, R, B + 1, color, tol) >= 0.6)
            B++;
        if ([L, T, R, B].join() === before)
            break;
    }
    if (L <= lx || T <= ly || R >= rx || B >= by)
        return null;
    return { x: L, y: T, width: R - L + 1, height: B - T + 1 };
}
/**
 * `growBox` stops where a side's strip is less than 60% box-coloured. On a strongly rounded fill (a
 * circle, a pill) that happens well inside the shape, where the curve cuts off more than 40% of the
 * strip, so the box comes out smaller than the shape. A rounded side still reaches out at its middle:
 * each side is moved out while the middle of the strip just past it is mostly box-coloured. A
 * straight side, whose outside is the surroundings along its whole length, does not move.
 * What stands in the box, such as a bar across it, is passed when the fill goes on behind it.
 */
export function extendRounded(buf, w, box, color, tol, limit, outside) {
    // With the outside colour known, an anti-aliased pixel on the curve counts when it is closer to
    // the fill than to the outside (more than half covered); otherwise it must be within `tol`.
    const share = (x0, y0, x1, y1) => {
        if (!outside || dist(outside, color) <= 2 * tol) {
            const same = matchFraction(buf, w, x0, y0, x1, y1, color, tol);
            return { fill: same, near: same };
        }
        let hit = 0;
        let closer = 0;
        let n = 0;
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                n++;
                const p = pixel(buf, w, x, y);
                // Only a blend of the two is a half-covered pixel. A border in a colour of its own is not.
                const d = [outside[0] - color[0], outside[1] - color[1], outside[2] - color[2]];
                const t = Math.max(0, Math.min(1, ((p[0] - color[0]) * d[0] + (p[1] - color[1]) * d[1] + (p[2] - color[2]) * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2)));
                if (t < 0.5)
                    closer++;
                if (t < 0.5 && dist(p, [color[0] + t * d[0], color[1] + t * d[1], color[2] + t * d[2]]) <= Math.max(2 * tol, 16))
                    hit++;
            }
        }
        return n > 0 ? { fill: hit / n, near: closer / n } : { fill: 0, near: 0 };
    };
    let L = box.x;
    let T = box.y;
    let R = box.x + box.width - 1;
    let B = box.y + box.height - 1;
    const lx = limit.x;
    const ly = limit.y;
    const rx = limit.x + limit.width - 1;
    const by = limit.y + limit.height - 1;
    const midY = () => {
        const c = (T + B) / 2;
        const half = Math.max(1, Math.floor((B - T + 1) / 8));
        return [Math.round(c - half), Math.round(c + half)];
    };
    const midX = () => {
        const c = (L + R) / 2;
        const half = Math.max(1, Math.floor((R - L + 1) / 8));
        return [Math.round(c - half), Math.round(c + half)];
    };
    // Up to where the fill itself was seen. Behind it can still come a border, or the end of what stands in the box.
    let [left, top, right, bottom] = [L, T, R, B];
    for (let step = 0; step < 64; step++) {
        let moved = false;
        const go = (s, on, seen) => {
            if (s.near < 0.5)
                return;
            on();
            moved = true;
            if (s.fill >= 0.5)
                seen();
        };
        const [y0, y1] = midY();
        if (L - 1 > lx)
            go(share(L - 1, y0, L - 1, y1), () => L--, () => (left = L));
        if (R + 1 < rx)
            go(share(R + 1, y0, R + 1, y1), () => R++, () => (right = R));
        const [x0, x1] = midX();
        if (T - 1 > ly)
            go(share(x0, T - 1, x1, T - 1), () => T--, () => (top = T));
        if (B + 1 < by)
            go(share(x0, B + 1, x1, B + 1), () => B++, () => (bottom = B));
        if (!moved)
            break;
    }
    return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}
/** The pixel `along` the top or bottom edge and `down` the left or right edge from `corner` of `box`. */
function cornerPixel(buf, w, box, corner, along, down) {
    const x = corner === "tr" || corner === "br" ? box.x + box.width - 1 - along : box.x + along;
    const y = corner === "bl" || corner === "br" ? box.y + box.height - 1 - down : box.y + down;
    return pixel(buf, w, x, y);
}
/**
 * Estimate the radius of one corner (top-left by default). The first box-coloured pixel in the top
 * row and in the left column sits at offset o = r - sqrt(r - 0.25) from the corner
 * (pixel centres are half a pixel inside the edge), which inverts to
 * r = o + sqrt(o) + 0.5. The two offsets are averaged.
 */
export function cornerRadius(buf, w, box, color, tol, outside, corner = "tl") {
    const max = Math.floor(Math.min(box.width, box.height) / 2);
    const at = (a, d) => cornerPixel(buf, w, box, corner, a, d);
    // With a clear contrast to the outside colour, the boundary is placed where the anti-aliased
    // coverage crosses 50% (interpolated between pixel centres): the first pixel within `tol` of the
    // fill sits a pixel or more past the curve on a strong contrast, which overestimates the radius.
    const out = outside ?? at(0, 0);
    const span = dist(out, color);
    if (span >= Math.max(24, 2 * tol) && max >= 2) {
        const d = [color[0] - out[0], color[1] - out[1], color[2] - out[2]];
        const len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
        const cov = (p) => ((p[0] - out[0]) * d[0] + (p[1] - out[1]) * d[1] + (p[2] - out[2]) * d[2]) / len;
        const cross = (get) => {
            let prev = cov(get(0));
            if (prev >= 0.5)
                return 0;
            for (let k = 1; k < max; k++) {
                const t = cov(get(k));
                if (t >= 0.5)
                    return k - 0.5 + (0.5 - prev) / Math.max(1e-6, t - prev);
                prev = t;
            }
            return max;
        };
        const o = (cross((k) => at(k, 0)) + cross((k) => at(0, k))) / 2;
        return o < 0.4 ? 0 : o + Math.sqrt(o) + 0.5;
    }
    let along = 0;
    while (along < max && dist(at(along, 0), color) > tol)
        along++;
    let down = 0;
    while (down < max && dist(at(0, down), color) > tol)
        down++;
    const o = (along + down) / 2;
    return o < 0.75 ? 0 : o + Math.sqrt(o) + 0.5;
}
/**
 * The first corner of `box` where its own fill shows just inside the curve of `radius`: a child
 * that covers a corner (an image or a coloured header clipped by overflow:hidden) hides the
 * container's own corner shape there, and measuring against the fill would read the
 * child's pixels (a gradient, dithering) as the corner. Null when no corner shows the fill.
 */
export function fillCorner(buf, w, box, color, tol, radius) {
    const max = Math.floor(Math.min(box.width, box.height) / 2);
    // Not deeper than a quarter of the box, clear of centred content (an avatar's initial).
    const deepest = Math.floor(max / 2);
    const m = Math.min(deepest, Math.max(6, Math.ceil(radius) + 2));
    if (m < 1)
        return "tl";
    for (const c of ["tl", "tr", "bl", "br"]) {
        // Points on the diagonal just past the curve. A larger radius (in the reference) moves the curve
        // further in, so the walk goes on to three times that depth (a header strip clipped into the
        // corner covers the diagonal all along and still rejects the corner).
        for (let k = m; k <= Math.min(deepest, 3 * m); k++) {
            const ok = [
                [k, k],
                [k + 1, k],
                [k, k + 1],
                [k + 1, k + 1],
            ].every(([a, d]) => dist(cornerPixel(buf, w, box, c, a, d), color) <= tol);
            if (ok)
                return c;
        }
    }
    return null;
}
/**
 * `box` without the rows and columns along the two edges of `corner` that hold none of the fill. A box
 * grown from a fill can come out a pixel past it (content that moved by a pixel, another padding), and
 * a corner read with such an empty row is a large round corner where there is none.
 */
export function shapeBox(buf, w, box, corner, color) {
    let fit = box;
    for (const side of ["down", "along"]) {
        for (let step = 0; step < 2 && Math.min(fit.width, fit.height) > 4; step++) {
            const out = cornerPixel(buf, w, fit, corner, 0, 0);
            if (dist(out, color) < 6)
                break;
            const length = side === "down" ? fit.width : fit.height;
            const filled = [1, 2, 3].some((q) => {
                const v = Math.floor((length * q) / 4);
                const p = side === "down" ? cornerPixel(buf, w, fit, corner, v, 0) : cornerPixel(buf, w, fit, corner, 0, v);
                return dist(p, color) <= dist(p, out);
            });
            if (filled)
                break;
            fit =
                side === "down"
                    ? { ...fit, y: fit.y + (corner[0] === "t" ? 1 : 0), height: fit.height - 1 }
                    : { ...fit, x: fit.x + (corner[1] === "l" ? 1 : 0), width: fit.width - 1 };
        }
    }
    return fit;
}
/**
 * The corner radius of a small solid element (an icon tile, a dot, an avatar without content) that
 * sits at the same place with the same fill in both images: the box grown from its middle in each
 * image must match its DOM box within a pixel, and the fill must stand out from what is around it.
 * Null when it cannot be measured that way, or when the two corners measure alike. `expected` is the
 * CSS radius that would draw the reference corner.
 */
export function solidRadius(ctx, el) {
    const { ref, cur, w, h } = ctx;
    const bg = parseCssColor(el.style.backgroundColor);
    const box = clip(el.box, w, h);
    if (px(el.style.borderTopWidth) > 0)
        return null;
    if (!bg || bg.alpha < 0.95 || !box || box.width < 8 || box.height < 8 || box.width !== el.box.width || box.height !== el.box.height)
        return null;
    const around = ringColor(cur, w, h, box, 2, 3);
    if (!around)
        return null;
    const contrast = dist(bg.rgb, around);
    if (contrast < 12)
        return null;
    const tol = Math.max(4, Math.min(18, contrast * 0.5));
    const limit = clip({ x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 }, w, h);
    const mid = clip({ x: box.x + Math.floor(box.width / 2) - 1, y: box.y + Math.floor(box.height / 2) - 1, width: 2, height: 2 }, w, h);
    if (!limit || !mid)
        return null;
    const refAround = ringColor(ref, w, h, box, 2, 3) ?? around;
    const measure = (buf, out) => {
        if (dist(dominant(buf, w, mid).color, bg.rgb) > tol)
            return null;
        const g = growBox(buf, w, mid, bg.rgb, tol, limit);
        if (!g)
            return null;
        const e = extendRounded(buf, w, g, bg.rgb, tol, limit, out);
        const ok = Math.abs(e.x - box.x) <= 1 &&
            Math.abs(e.y - box.y) <= 1 &&
            Math.abs(e.x + e.width - box.x - box.width) <= 1 &&
            Math.abs(e.y + e.height - box.y - box.height) <= 1;
        return ok ? e : null;
    };
    const rb = measure(ref, refAround);
    const cb = measure(cur, around);
    if (!rb || !cb)
        return null;
    // Measured on the DOM box in both images (the grown boxes only confirm the element is there), with
    // the colour around it as the outside of the curve.
    const rRef = cornerRadius(ref, w, box, bg.rgb, tol, refAround);
    const rCur = cornerRadius(cur, w, box, bg.rgb, tol, around);
    const half = Math.min(box.width, box.height) / 2;
    const css = el.style.borderTopLeftRadius.trim();
    const current = Math.min(half, /%$/.test(css) ? (px(css) / 100) * Math.min(box.width, box.height) : px(css));
    const expected = Math.max(0, Math.min(Math.round(half), Math.round(current + rRef - rCur)));
    if (Math.abs(rRef - rCur) < 1.5 || Math.abs(expected - Math.min(current, half)) < 2)
        return null;
    return { expected, current };
}
/** A border-radius finding with a value for a small solid element (see solidRadius), or null. */
export function solidRadiusFinding(ctx, el) {
    const r = solidRadius(ctx, el);
    if (!r)
        return null;
    const delta = Math.abs(r.expected - r.current);
    return make("border-radius", el, "border-radius", {
        severity: delta >= 4 || delta >= 0.15 * Math.min(el.box.width, el.box.height) ? "medium" : "low",
        confidence: "medium",
        basis: "estimated",
        region: clip(el.box, ctx.w, ctx.h) ?? el.box,
        expected: `border-radius ≈ ${r.expected}px`,
        actual: `border-radius ${el.style.borderTopLeftRadius}`,
        suggestion: `Set border-radius of ${el.selector} to about ${r.expected}px; only its corners differ, it did not move or change colour.`,
    });
}
/**
 * Form controls (input, select, textarea) draw a border ring around their value, and usually sit on
 * a background of the same colour as their own, so the container pass cannot grow their box. Their
 * border is found in the reference instead: the nearest rows (and columns) of the border colour to
 * the current edges, confirmed by the side border between them. A changed height is reported as
 * padding (the value stays centred), a changed width as size. The element's not-found finding, if
 * any, is dropped: the box was found, only its size differs.
 */
export function measureBorderedControls(ctx) {
    const { ref, cur, w, h, elements, findings, hasDiff, flag } = ctx;
    for (const el of elements) {
        if (!el.isLeaf || !/^(input|select|textarea)$/i.test(el.tag))
            continue;
        const bw = Math.round(px(el.style.borderTopWidth));
        const box = clip(el.box, w, h);
        if (bw < 1 || bw > 4 || !box || box.width !== el.box.width || box.height !== el.box.height || box.width < 16 || box.height < 12)
            continue;
        const r = Math.max(8, Math.round(box.height * 0.6));
        const near = clip({ x: box.x - 4, y: box.y - r, width: box.width + 8, height: box.height + 2 * r }, w, h);
        if (!near || !hasDiff(near))
            continue;
        if (findings.some((f) => f.element === el.selector && (f.category === "size" || f.category === "spacing")))
            continue;
        const x0 = box.x + Math.floor(box.width / 4);
        const x1 = box.x + Math.ceil((box.width * 3) / 4);
        const line = dominant(cur, w, { x: x0, y: box.y, width: x1 - x0, height: bw });
        if (line.share < 0.8)
            continue;
        const border = line.color;
        const insideRow = clip({ x: x0, y: box.y + bw + 1, width: x1 - x0, height: 1 }, w, h);
        const outside = ringColor(cur, w, h, box, 1, 2);
        if (!insideRow || !outside)
            continue;
        const inside = dominant(cur, w, insideRow).color;
        const contrast = Math.min(dist(border, inside), dist(border, outside));
        if (contrast < 20)
            continue;
        const tol = Math.max(6, contrast * 0.4);
        const y0 = box.y + Math.floor(box.height / 4);
        const y1 = box.y + Math.ceil((box.height * 3) / 4);
        const rowIs = (buf, y) => y >= 0 && y < h && matchFraction(buf, w, x0, y, x1, y, border, tol) >= 0.8;
        const colIs = (buf, x, ya, yb) => x >= 0 && x < w && yb > ya && matchFraction(buf, w, x, ya, x, yb, border, tol) >= 0.8;
        const top = box.y;
        const bottom = box.y + box.height - 1;
        const left = box.x;
        const right = box.x + box.width - 1;
        if (!rowIs(cur, top) || !rowIs(cur, bottom) || !colIs(cur, left, y0, y1) || !colIs(cur, right, y0, y1))
            continue;
        const nearest = (from, reach, is) => {
            for (let d = 0; d <= reach; d++) {
                if (is(from + d))
                    return from + d;
                if (d > 0 && is(from - d))
                    return from - d;
            }
            return null;
        };
        const rTop = nearest(top, r, (y) => rowIs(ref, y));
        const rBottom = nearest(bottom, r, (y) => rowIs(ref, y));
        if (rTop === null || rBottom === null || rBottom - rTop < 8)
            continue;
        // The side borders must run between the two rows found, or they belong to different boxes.
        if (!colIs(ref, left, rTop + 3, rBottom - 3) || !colIs(ref, right, rTop + 3, rBottom - 3))
            continue;
        const ry0 = rTop + Math.floor((rBottom - rTop) / 4);
        const ry1 = rTop + Math.ceil(((rBottom - rTop) * 3) / 4);
        const rw = Math.max(8, Math.round(box.width * 0.3));
        const rLeft = nearest(left, rw, (x) => colIs(ref, x, ry0, ry1));
        const rRight = nearest(right, rw, (x) => colIs(ref, x, ry0, ry1));
        const dH = rBottom - rTop - (bottom - top);
        const dW = rLeft !== null && rRight !== null && rRight - rLeft >= 8 ? rRight - rLeft - (right - left) : 0;
        if (Math.abs(dH) < 3 && Math.abs(dW) < 3)
            continue;
        const refBox = { x: rLeft ?? left, y: rTop, width: box.width + dW, height: box.height + dH };
        flag(box, refBox);
        if (Math.abs(dH) >= 3) {
            const pt = px(el.style.paddingTop);
            const pb = px(el.style.paddingBottom);
            const addT = Math.round(dH / 2);
            const addB = dH - addT;
            findings.push(make("spacing", el, "padding", {
                severity: severityForPx(Math.abs(dH)),
                confidence: "medium",
                basis: "estimated",
                region: box,
                expected: `padding top ≈ ${fmt(Math.max(0, pt + addT))}, bottom ≈ ${fmt(Math.max(0, pb + addB))} (its border box is ${Math.abs(dH)}px ${dH > 0 ? "taller" : "shorter"} in the reference)`,
                actual: `padding top ${fmt(pt)}, bottom ${fmt(pb)}`,
                suggestion: `Set the vertical padding of ${el.selector} to about ${fmt(Math.max(0, pt + addT))} (or its height to about ${fmt(box.height + dH)}). Content below it moved only because of this; do not move it.`,
            }));
        }
        if (Math.abs(dW) >= 3) {
            findings.push(make("size", el, "width", {
                severity: severityForPx(Math.abs(dW)),
                confidence: "medium",
                basis: "estimated",
                region: box,
                expected: `width ≈ ${fmt(box.width + dW)}`,
                actual: `width ${fmt(box.width)}`,
                suggestion: `Change the width of ${el.selector} to about ${fmt(box.width + dW)} (check width, padding-left/right or the parent's width).`,
            }));
        }
        ctx.unmatched = ctx.unmatched.filter((u) => u.el.index !== el.index);
        ctx.explained.add(el.index);
    }
}
/** An edge shows in `buf` along the middle of all four sides of `r`. */
function outlined(buf, w, h, r) {
    const step = (x, y, dx, dy) => {
        const [ax, ay] = [x - 2 * dx, y - 2 * dy];
        return ax >= 0 && ay >= 0 && ax < w && ay < h && dist(pixel(buf, w, ax, ay), pixel(buf, w, x + dx, y + dy)) > 6;
    };
    const along = (from, length, at) => {
        let [hits, n] = [0, 0];
        for (let v = from + Math.floor(length / 4); v < from + Math.ceil((length * 3) / 4); v++, n++)
            if (at(v))
                hits++;
        return n > 0 && hits >= 0.9 * n;
    };
    return (along(r.x, r.width, (x) => step(x, r.y, 0, 1)) && along(r.x, r.width, (x) => step(x, r.y + r.height - 1, 0, -1)) &&
        along(r.y, r.height, (y) => step(r.x, y, 1, 0)) && along(r.y, r.height, (y) => step(r.x + r.width - 1, y, -1, 0)));
}
/** Dominant colour of a ring just outside `r`. */
export function ringColor(buf, w, h, r, gap, thickness) {
    const outer = clip({
        x: r.x - gap - thickness,
        y: r.y - gap - thickness,
        width: r.width + 2 * (gap + thickness),
        height: r.height + 2 * (gap + thickness),
    }, w, h);
    if (!outer)
        return null;
    const inner = { x: r.x - gap, y: r.y - gap, width: r.width + 2 * gap, height: r.height + 2 * gap };
    const d = dominant(buf, w, outer, inner);
    return d.share > 0 ? d.color : null;
}
/**
 * A wider gap on side `s` of container `c` in the reference that holds content, while the same
 * gap here is empty, is a missing element, not padding: reports it and returns "missing".
 * "both" when both gaps hold content (the side is just not measurable), "empty" when the
 * reference gap holds nothing (a real padding change).
 */
export function gapContent(ctx, c, s, refGap, curGap, refColor, curColor, tol, fallback, report = true) {
    const { ref, cur, w, h, flag, findings } = ctx;
    const rg = inset(refGap, 3);
    if (!rg)
        return "empty";
    const inRef = foreign(ref, w, rg, refColor, tol);
    if (inRef.share < 0.02 || !inRef.box)
        return "empty";
    const cg = inset(curGap, 3);
    const inCur = cg ? foreign(cur, w, cg, curColor, tol) : { share: 0, box: null };
    if (inCur.share >= 0.005)
        return "both";
    if (!report)
        return "missing";
    const color = toHex(dominant(ref, w, inRef.box).color);
    const where = { top: "above", bottom: "below", left: "left of", right: "right of" }[s];
    const region = clip(union([curGap.width > 0 && curGap.height > 0 ? curGap : fallback, refGap]), w, h) ?? fallback;
    flag(region, inRef.box);
    findings.push(make("missing-element", c, undefined, {
        severity: area(inRef.box) >= 400 ? "high" : "medium",
        confidence: "medium",
        basis: "estimated",
        region,
        expected: `An element of about ${inRef.box.width}x${inRef.box.height}px (mostly ${color}) ${where} the existing content of ${c.selector}`,
        actual: "Nothing there",
        suggestion: `Add the missing element ${where} the current content inside ${c.selector} (reference shows it at (${inRef.box.x}, ${inRef.box.y}), ${inRef.box.width}x${inRef.box.height}px). Check for a hidden or deleted element first.`,
    }));
    return "missing";
}
/** Step 3: containers with their own background: padding, size, position, radius, colour. */
export function measureContainers(ctx) {
    const { ref, cur, w, h, elements, byIndex, canvasArea, findings, anchors, ancestors, descendantsOf, textured, solved, explained, spacingContainers, flag, textChanged, samePixels, hasDiff, settleEdges } = ctx;
    // 3. Containers with their own background: padding, size, position, radius, colour.
    // A text leaf with its own background (button, badge) is a container of its own text.
    const selfAnchor = (e) => {
        const a = anchors.get(e.index);
        return a?.self && a.scale === 1 && a.score >= MATCH ? a : undefined;
    };
    const containers = elements
        .filter((e) => (!e.isLeaf && (descendantsOf.get(e.index)?.length ?? 0) > 0) || selfAnchor(e))
        .sort((a, b) => b.depth - a.depth);
    for (const c of containers) {
        // Told by its outline already: a switch or a bar (see held.ts).
        if (solved.has(c.index))
            continue;
        const own = selfAnchor(c);
        // What defines this container's content box: located children, where a nested container that
        // was already measured stands in for everything inside it (so the inner box's own padding is not
        // mistaken for the outer one's).
        /** True when a measured container sits between this chain's element and `c`. */
        const underSolved = (chain) => {
            for (const idx of chain) {
                if (idx === c.index)
                    return false;
                if (solved.has(idx))
                    return true;
            }
            return false;
        };
        const nested = [...solved.entries()].filter(([idx]) => {
            const chain = ancestors(byIndex.get(idx)).map((e) => e.index);
            return chain.includes(c.index) && !underSolved(chain);
        });
        const kids = (descendantsOf.get(c.index) ?? []).filter((a) => a.scale === 1 && a.score >= MATCH && !underSolved(ancestors(a.el).map((e) => e.index)));
        const units = own?.self
            ? [{ cur: own.self.ink, ref: own.self.refInk, ink: own.self.ink, refInk: own.self.refInk, score: own.score }]
            : [
                ...kids.map((k) => ({ cur: k.box, ref: k.refBox, ink: k.ink, refInk: k.refInk, score: k.score })),
                ...nested.map(([, s]) => ({ cur: s.cur, ref: s.ref, ink: s.cur, refInk: s.ref, score: 1 })),
            ];
        if (units.length === 0)
            continue;
        // The filled part of a bar tells how far it is filled, not how large the bar is.
        const flat = (e) => !e.text && e.isLeaf && !/^(img|svg|canvas|video|input|textarea|select)$/i.test(e.tag) && (parseCssColor(e.style.backgroundColor)?.alpha ?? 0) > 0.5;
        // It is left out only when the ends of the bar are where they are in the reference.
        const stays = (x, out) => {
            const y = Math.round(c.box.y + c.box.height / 2);
            const [i, o] = [Math.round(x - 2 * out), Math.round(x + 2 * out)];
            if (y < 0 || y >= h || i < 0 || i >= w || o < 0 || o >= w)
                return true;
            return dist(pixel(ref, w, o, y), pixel(cur, w, o, y)) <= 12 && dist(pixel(ref, w, i, y), pixel(ref, w, o, y)) > 6;
        };
        if (!own && !nested.length && kids.every((k) => flat(k.el) && k.el.box.height >= 0.6 * c.box.height && k.el.box.width < c.box.width) && stays(c.box.x, -1) && stays(c.box.x + c.box.width - 1, 1))
            continue;
        // A child found further from where the others were found than the box is tall or wide was
        // matched to the same-looking piece of another box (the time in the next row of a list): the
        // box cannot hold both. Without a majority there is nothing to measure it by.
        if (!own && units.length >= 2) {
            const mid = (v) => v.slice().sort((a, b) => a - b)[Math.floor((v.length - 1) / 2)];
            const mx = mid(units.map((u) => u.ref.x - u.cur.x));
            const my = mid(units.map((u) => u.ref.y - u.cur.y));
            const stray = (u) => Math.abs(u.ref.y - u.cur.y - my) >= c.box.height || Math.abs(u.ref.x - u.cur.x - mx) >= c.box.width;
            const strays = units.filter(stray).length;
            if (strays * 2 >= units.length)
                continue;
            if (strays > 0)
                units.splice(0, units.length, ...units.filter((u) => !stray(u)));
        }
        const bg = parseCssColor(c.style.backgroundColor);
        const box = clip(c.box, w, h);
        if (!bg || bg.alpha < 0.95 || !box || area(box) > canvasArea * 0.9)
            continue;
        const outside = ringColor(cur, w, h, box, 2, 3);
        if (!outside)
            continue;
        // A button or badge whose background matches its surroundings (a white bordered or outline
        // button on a white page) is measured inside its border instead: the border stops the growth in
        // both images, so the padding box is compared. The border is read off the pixels at the middle
        // of its top edge.
        let contrast = dist(bg.rgb, outside);
        if (contrast < 6 && own) {
            const bw = Math.round(px(c.style.borderTopWidth));
            const mid = bw >= 1 ? clip({ x: box.x + Math.floor(box.width / 4), y: box.y, width: Math.ceil(box.width / 2), height: bw }, w, h) : null;
            const line = mid ? dominant(cur, w, mid) : null;
            if (line && line.share >= 0.8 && dist(line.color, bg.rgb) >= 12) {
                contrast = dist(line.color, bg.rgb);
            }
        }
        if (contrast < 6)
            continue;
        // The pixels in and just around the container are the same in both images and nothing inside it
        // moved: it measures the same in both, so skip the costly measurement. It still stands for its
        // content in an enclosing container. The pixels are compared directly: the diff mask leaves out
        // anti-aliased pixels, which is all a small corner-radius change consists of.
        const near = clip({ x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 }, w, h);
        const same = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
        /** Nothing inside the container moved. */
        const inPlace = (!own || (own.dx === 0 && own.dy === 0)) &&
            kids.every((k) => k.dx === 0 && k.dy === 0) &&
            nested.every(([, s]) => same(s.cur, s.ref));
        // Only a shadow around it or inside its edge differs. Growing its fill would stop at that shadow
        // in one image, and read it as another padding or size.
        const shadow = inPlace && (ctx.edged.get(c.index) ?? "border") !== "border";
        if (near && inPlace && (shadow || samePixels(near))) {
            if (!own)
                solved.set(c.index, { cur: box, ref: box });
            continue;
        }
        /**
         * Nothing inside moved and pixelmatch found no difference in or around the box: only a faint
         * tint or anti-aliasing differs. Its edges and padding are then the same in both images, so no
         * padding, size or position finding is made from the measurement (a faint tint can stop the
         * growth in one image only and fake one). A corner-radius change, which is anti-aliased only, is
         * still checked against the corner pixels.
         */
        const quiet = near !== null && inPlace && !hasDiff(near);
        /**
         * Everything inside moved together by at most a couple of pixels (a 1px offset of the whole page
         * or a sub-pixel re-render): the box most likely moved with it. Its edges are then checked the
         * same way as in place, against the current box moved by that shift, so a growth that leaked
         * into a neighbour's shadow or the gap above in one image only does not fake a padding, position
         * or radius change. Null when the content moved by different amounts or further.
         */
        const drift = (() => {
            if (inPlace)
                return null;
            const offs = [
                ...(own ? [[own.dx, own.dy]] : []),
                ...kids.map((k) => [k.dx, k.dy]),
                ...nested.map(([, s]) => [s.ref.x - s.cur.x, s.ref.y - s.cur.y]),
            ];
            if (offs.length === 0)
                return null;
            const med = (v) => v.slice().sort((a, b) => a - b)[Math.floor(v.length / 2)];
            const sx = med(offs.map((o) => o[0]));
            const sy = med(offs.map((o) => o[1]));
            if (Math.max(Math.abs(sx), Math.abs(sy)) > 2)
                return null;
            return offs.every((o) => Math.abs(o[0] - sx) <= 1 && Math.abs(o[1] - sy) <= 1) ? { dx: sx, dy: sy } : null;
        })();
        const curInner = union(units.map((u) => u.cur));
        const refInner = union(units.map((u) => u.ref));
        // Horizontal gaps use the visible content (ink); see dPad below. The block boxes of right-aligned
        // or RTL text, translated by the ink offset, can reach past the container's edge in the reference,
        // so the start boxes and the ring take their horizontal extent from the ink.
        const inkCur = union(units.map((u) => u.ink));
        const inkRef = union(units.map((u) => u.refInk));
        let refRing = ringColor(ref, w, h, { x: inkRef.x, y: refInner.y, width: inkRef.width, height: refInner.height }, 1, 2);
        const tol = Math.max(4, Math.min(18, contrast * 0.5));
        // A button's text found to nearly fill its box (compression noise along the edges read as ink)
        // puts the ring around it outside the button, on the page. The reference fill is then read
        // inside the button's reference box instead; a button whose reference fill really is the page
        // colour still reads as that.
        if (own && refRing && dist(refRing, outside) <= tol && dist(bg.rgb, outside) > 24) {
            const bwOwn = Math.ceil(px(c.style.borderTopWidth)) + 1;
            const inner = clip(inset({ ...box, x: box.x + own.dx, y: box.y + own.dy }, bwOwn) ?? box, w, h);
            const d = inner ? dominant(ref, w, inner) : null;
            refRing = d && d.share >= 0.3 ? d.color : null;
        }
        // The reference background is the colour just around its content. A slightly different tint
        // (closer than 30 but further than `tol`) is still the reference's own fill: growing with the
        // current colour instead would stop at the content in the reference and fake a padding change.
        // That only holds when the content leaves room for the fill to show. Children that span the box
        // (an image and a caption in a card without padding, full-width rows) put the ring on the border
        // or outside it: in the reference it is then the page colour, and growing with that floods the
        // page around the box and fakes a padding, size and position change as soon as the box moved.
        // The same ring on this page shows which case it is: if it is not the fill here, it is not there.
        const curRing = own ? null : ringColor(cur, w, h, { x: inkCur.x, y: curInner.y, width: inkCur.width, height: curInner.height }, 1, 2);
        const ringShowsFill = !curRing || dist(curRing, bg.rgb) <= tol;
        // One row in another colour is not the background: that shows wherever this page shows its own.
        const across = (color) => {
            let [fill, kept] = [0, 0];
            for (let y = box.y; y < box.y + box.height; y += 2) {
                for (let x = box.x; x < box.x + box.width; x += 2) {
                    if (dist(pixel(cur, w, x, y), bg.rgb) > 6)
                        continue;
                    const p = pixel(ref, w, x, y);
                    if (dist(p, color) <= 6)
                        fill++;
                    else if (dist(p, bg.rgb) <= 6)
                        kept++;
                }
            }
            return fill >= kept;
        };
        // A button or badge whose fill is where it was kept its colour: the ring around its ink is then
        // what lies around it, recoloured.
        const keptFill = !!own && dist(dominant(ref, w, box).color, bg.rgb) <= 6;
        const refBg = !keptFill && ringShowsFill && refRing && dist(refRing, bg.rgb) > Math.min(30, tol) && (own || across(refRing)) ? refRing : bg.rgb;
        const grow = Math.max(40, Math.round(Math.max(box.width, box.height) * 0.5));
        // A button or badge may fill its parent's width in the reference (width: 100%), far more than
        // `grow` beyond its box here: its parent's box is in reach too.
        const ownParent = own ? byIndex.get(c.parent) : undefined;
        const limit = clip(union([
            { x: box.x - grow, y: box.y - grow, width: box.width + 2 * grow, height: box.height + 2 * grow },
            ...(ownParent ? [{ x: ownParent.box.x - 2, y: box.y - grow, width: ownParent.box.width + 4, height: box.height + 2 * grow }] : []),
        ]), w, h);
        const refStart = clip({ x: inkRef.x - 1, y: refInner.y - 1, width: inkRef.width + 2, height: refInner.height + 2 }, w, h);
        const curStart = clip({ x: inkCur.x - 1, y: curInner.y - 1, width: inkCur.width + 2, height: curInner.height + 2 }, w, h);
        if (!limit || !refStart || !curStart)
            continue;
        const grownRaw = growBox(ref, w, refStart, refBg, tol, limit);
        if (!grownRaw)
            continue;
        // What lies around the box in the reference is read where the box is there. Read at its place on
        // this page, a chip that moved up out of its row would take the page for its surroundings, and
        // then the row and the chips beside it for itself.
        const by = own ?? drift ?? { dx: 0, dy: 0 };
        const grown = extendRounded(ref, w, grownRaw, refBg, tol, limit, ringColor(ref, w, h, { ...box, x: box.x + by.dx, y: box.y + by.dy }, 2, 3) ?? outside);
        // Measure the implementation the same way so systematic bias (shadows, anti-aliasing) cancels.
        const curGrown = growBox(cur, w, curStart, bg.rgb, tol, limit);
        const curBox = curGrown ? extendRounded(cur, w, curGrown, bg.rgb, tol, limit, outside) : box;
        // With nothing inside moved, an edge only moved if the pixels between its two positions changed.
        // With no difference at all around it (`quiet`), the box is where it is now.
        // Another colour with nothing moved and the outline where it is: what the growth says of the edges
        // then comes from the colour, not from the layout.
        const recoloured = inPlace && dist(refBg, bg.rgb) > 24 && outlined(ref, w, h, curBox);
        const refBox = quiet || recoloured
            ? curBox
            : inPlace
                ? settleEdges(grown, curBox, tol)
                : drift
                    ? settleEdges(grown, { ...curBox, x: curBox.x + drift.dx, y: curBox.y + drift.dy }, tol)
                    : grown;
        const confidence = units.every((u) => u.score >= STRONG) ? "high" : "medium";
        // Remember this container so an enclosing one measures against its box, not against the text inside.
        // A self-measured leaf is not: it stays a located child of its parent (see the end of this pass).
        if (!own)
            solved.set(c.index, { cur: curBox, ref: refBox });
        const computed = {
            top: px(c.style.paddingTop),
            right: px(c.style.paddingRight),
            bottom: px(c.style.paddingBottom),
            left: px(c.style.paddingLeft),
        };
        // Vertical gaps use whole child boxes (block flow fills the height). Horizontal
        // gaps use the visible content, and a side is only measurable when that content
        // touches the content edge: left-aligned short text says nothing about padding-right.
        const contentLeft = c.box.x + px(c.style.borderLeftWidth ?? c.style.borderTopWidth) + computed.left;
        const contentRight = c.box.x + c.box.width - px(c.style.borderRightWidth ?? c.style.borderTopWidth) - computed.right;
        // A child that spans the content width (a full-width row with a rule under it, an image) is as
        // wide as the box in both images: when the box is wider or narrower in the reference, its ink
        // there is not its ink here moved, so it says nothing about the padding at the sides. The
        // horizontal gaps are then read off the other children only. A leaf's own text is not such a
        // child: a button is as wide as its label plus its padding, so the label still tells the padding.
        const resized = Math.abs(refBox.width - curBox.width) >= 3;
        const hUnits = resized && !own ? units.filter((u) => !(u.ink.x <= contentLeft + 4 && u.ink.x + u.ink.width >= contentRight - 4)) : units;
        const hCur = hUnits.length > 0 ? union(hUnits.map((u) => u.ink)) : null;
        const hRef = hUnits.length > 0 ? union(hUnits.map((u) => u.refInk)) : null;
        const dPad = {
            top: refInner.y - refBox.y - (curInner.y - curBox.y),
            right: hCur && hRef ? refBox.x + refBox.width - (hRef.x + hRef.width) - (curBox.x + curBox.width - (hCur.x + hCur.width)) : 0,
            bottom: refBox.y + refBox.height - (refInner.y + refInner.height) - (curBox.y + curBox.height - (curInner.y + curInner.height)),
            left: hCur && hRef ? hRef.x - refBox.x - (hCur.x - curBox.x) : 0,
        };
        // A side is only measurable when the child that defines that edge was located at normal scale.
        // Content that defines this container's edges: textured descendants not inside a nested measured
        // container, plus those containers' boxes.
        const edgeBoxes = [
            ...textured.filter((t) => t.chain.includes(c.index) && !underSolved(t.chain)).map((t) => t.box),
            ...nested.map(([, s]) => s.cur),
        ];
        const edge = union(edgeBoxes.length > 0 ? edgeBoxes : units.map((u) => u.ink));
        const measurable = {
            top: curInner.y <= edge.y + 2,
            bottom: curInner.y + curInner.height >= edge.y + edge.height - 2,
            left: hCur !== null && Math.abs(hCur.x - contentLeft) <= 4 && (resized || hCur.x <= edge.x + 2),
            right: hCur !== null &&
                Math.abs(contentRight - (hCur.x + hCur.width)) <= 4 &&
                (resized || hCur.x + hCur.width >= edge.x + edge.width - 2),
        };
        // In a row of equal-height siblings (flex or grid items stretched to the tallest one, or fixed
        // heights), the gap below the content follows the row, not this element's padding: a padding
        // change on one card would read as padding-bottom changes on all the others.
        if (!own &&
            elements.some((e) => e.parent === c.parent &&
                e.index !== c.index &&
                Math.abs(e.box.y - c.box.y) <= 2 &&
                Math.abs(e.box.height - c.box.height) <= 2 &&
                (e.box.x >= c.box.x + c.box.width - 1 || e.box.x + e.box.width <= c.box.x + 1))) {
            measurable.bottom = false;
        }
        // What is placed with left and top (the knob of a switch) keeps its distance whatever the padding is.
        if (!own && kids.length > 0 && kids.every((k) => k.el.layout?.position === "absolute"))
            Object.assign(measurable, { top: false, right: false, bottom: false, left: false });
        const all = ["top", "right", "bottom", "left"];
        let containerFlagged = false;
        // A side whose content does not reach the content edge (left-aligned text and the right side)
        // says nothing about the padding there: the gap it shows changes with the box, so it cannot
        // explain a width change away.
        // One exception: the measurable side changed, and the box is wider or narrower by exactly twice
        // that. Then the same padding changed on both sides (`padding: 10px` on a box sized by its
        // content), and the other side is taken to mirror it.
        const one = measurable.left !== measurable.right ? (measurable.left ? dPad.left : dPad.right) : 0;
        const mirrored = Math.abs(one) >= 2 && Math.abs(refBox.width - curBox.width - 2 * one) <= 2;
        const padWidth = mirrored ? 2 * one : (measurable.left ? dPad.left : 0) + (measurable.right ? dPad.right : 0);
        // A wider gap in the reference that holds content is a missing element, not padding.
        const ib = (r) => ({ right: r.x + r.width, bottom: r.y + r.height });
        const refGap = {
            top: { x: refBox.x, y: refBox.y, width: refBox.width, height: refInner.y - refBox.y },
            bottom: { x: refBox.x, y: ib(refInner).bottom, width: refBox.width, height: ib(refBox).bottom - ib(refInner).bottom },
            left: { x: refBox.x, y: refBox.y, width: inkRef.x - refBox.x, height: refBox.height },
            right: { x: ib(inkRef).right, y: refBox.y, width: ib(refBox).right - ib(inkRef).right, height: refBox.height },
        };
        const curGap = {
            top: { x: curBox.x, y: curBox.y, width: curBox.width, height: curInner.y - curBox.y },
            bottom: { x: curBox.x, y: ib(curInner).bottom, width: curBox.width, height: ib(curBox).bottom - ib(curInner).bottom },
            left: { x: curBox.x, y: curBox.y, width: inkCur.x - curBox.x, height: curBox.height },
            right: { x: ib(inkCur).right, y: curBox.y, width: ib(curBox).right - ib(inkCur).right, height: curBox.height },
        };
        // A button or badge whose reference box stopped growing at content of its own (the next word of a
        // longer label) rather than at its surroundings was not measured to its edge: its wording differs.
        if (own) {
            const refOut = ringColor(ref, w, h, refBox, 1, 2);
            /** Distance of `p` from the blends of the background and the surroundings (an anti-aliased or rounded edge). */
            const offEdge = (p, a, b) => {
                const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
                const len = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
                const t = len > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / len)) : 0;
                return dist(p, [a[0] + t * ab[0], a[1] + t * ab[1], a[2] + t * ab[2]]);
            };
            // The middle half of the rows, clear of rounded ends; two columns past the edge.
            const y0 = refBox.y + Math.floor(refBox.height / 4);
            const y1 = refBox.y + Math.ceil((refBox.height * 3) / 4);
            for (const s of ["left", "right"]) {
                if (!refOut || dPad[s] === 0 || dist(refOut, refBg) <= tol)
                    continue;
                let content = 0;
                for (let k = 0; k < 2; k++) {
                    const x = s === "right" ? refBox.x + refBox.width + k : refBox.x - 1 - k;
                    if (x < 0 || x >= w)
                        continue;
                    let column = 0;
                    for (let y = y0; y < y1; y++)
                        if (offEdge(pixel(ref, w, x, y), refBg, refOut) > Math.max(30, tol * 2))
                            column++;
                    // A column that is off-colour from top to bottom is the box's own border (a bordered field
                    // that is wider or narrower in the reference), not the next word of a label.
                    if (column < (y1 - y0) * 0.9)
                        content += column;
                }
                if (content < 2)
                    continue;
                measurable[s] = false;
                textChanged.add(c.index);
                containerFlagged = true;
            }
        }
        const contentTol = Math.max(30, tol * 2);
        for (const s of all) {
            if (!measurable[s] || dPad[s] < 2)
                continue;
            // A button or badge (a text leaf with its own background) holds nothing but its text: content in
            // its own gap that the reference has and this page lacks is changed wording, not a missing element.
            const gap = gapContent(ctx, c, s, refGap[s], curGap[s], refBg, bg.rgb, contentTol, box, !own);
            if (gap === "empty")
                continue;
            measurable[s] = false;
            if (gap === "missing") {
                containerFlagged = true;
                if (own)
                    textChanged.add(c.index);
            }
        }
        // A button or badge that spans its parent's content width in the reference but not here was
        // made full-width there (width: 100% or display: block): its width changed, not its padding,
        // although centred text cannot tell the two apart.
        const fillsParent = (() => {
            if (!own || !ownParent)
                return false;
            const pbw = px(ownParent.style.borderTopWidth);
            const pL = ownParent.box.x + pbw + px(ownParent.style.paddingLeft);
            const pR = ownParent.box.x + ownParent.box.width - pbw - px(ownParent.style.paddingRight);
            return (Math.abs(refBox.x - pL) <= 2 &&
                Math.abs(refBox.x + refBox.width - pR) <= 2 &&
                curBox.width < pR - pL - 8 &&
                Math.abs(refBox.y - curBox.y) <= 2 &&
                Math.abs(refBox.height - curBox.height) <= 2);
        })();
        // Padding cannot go below 0: a side whose estimate clamps to (or rounds to) the current value asks
        // for no change (a rounded fill whose corners changed shape moves the ink box, not the padding).
        const clamped = (s) => Math.max(-computed[s], dPad[s]);
        const sides = all.filter((s) => measurable[s] &&
            Math.abs(clamped(s)) >= 2 &&
            fmt(computed[s] + clamped(s)) !== fmt(computed[s]) &&
            !(fillsParent && (s === "left" || s === "right")));
        const unmeasured = all.filter((s) => !measurable[s]);
        if (sides.length > 0) {
            const expected = sides.map((s) => `${s} ≈ ${fmt(Math.max(0, computed[s] + dPad[s]))}`).join(", ");
            const actual = sides.map((s) => `${s} ${fmt(computed[s])}`).join(", ");
            const measuredSides = all.filter((s) => measurable[s]);
            const uniform = all.every((s) => computed[s] === computed.top) &&
                measuredSides.every((s) => Math.abs(dPad[s] - dPad.top) <= 1);
            const note = unmeasured.length
                ? ` (${unmeasured.join(" and ")} cannot be measured from this design; assumed to match)`
                : "";
            findings.push(make("spacing", c, "padding", {
                severity: severityForPx(Math.max(...sides.map((s) => Math.abs(clamped(s))))),
                confidence,
                basis: "estimated",
                region: box,
                expected: `padding ${expected}`,
                actual: `padding ${actual}`,
                // A table row or row group takes no padding in CSS: the room is that of its cells.
                suggestion: /^table-(row|row-group|header-group|footer-group)$/.test(c.layout?.display ?? "")
                    ? `Add to the padding of the cells in ${c.selector} (${sides.map((s) => `${s} about ${fmt(dPad[s])}`).join(", ")}): a table row takes no padding of its own.`
                    : uniform
                        ? `Set padding of ${c.selector} to about ${fmt(Math.max(0, computed.top + dPad.top))}${note}.`
                        : `Adjust padding of ${c.selector}: ${expected}.`,
            }));
            containerFlagged = true;
            spacingContainers.add(c.index);
        }
        // Size changes not already explained by the padding change or by a nested container that
        // grew or shrank (that one has its own finding).
        const dW = refBox.width - curBox.width;
        const dH = refBox.height - curBox.height;
        const nestedDW = nested.reduce((s, [, n]) => s + (n.ref.width - n.cur.width), 0);
        const nestedDH = nested.reduce((s, [, n]) => s + (n.ref.height - n.cur.height), 0);
        const sizeExpected = [];
        const sizeActual = [];
        const props = [];
        if (fillsParent) {
            sizeExpected.push(`width ≈ ${fmt(c.box.width + dW)} (it spans the content width of its parent in the reference: width 100%)`);
            sizeActual.push(`width ${fmt(c.box.width)}`);
            props.push("width");
        }
        else if (Math.abs(dW) >= 3 &&
            Math.abs(dW - padWidth) >= 3 &&
            Math.abs(dW - padWidth - nestedDW) >= 3 &&
            // A width that only shows once an unmeasurable side is left out needs the box to have edges:
            // the same measurement on this page must give the box the DOM has. A cell whose fill runs on
            // into its neighbours grows to a different place in each image under compression noise.
            ((Math.abs(dW - (dPad.left + dPad.right)) >= 3 && Math.abs(dW - (dPad.left + dPad.right) - nestedDW) >= 3) ||
                (Math.abs(curBox.x - box.x) <= 2 && Math.abs(curBox.x + curBox.width - (box.x + box.width)) <= 2))) {
            sizeExpected.push(`width ≈ ${fmt(c.box.width + dW)}`);
            sizeActual.push(`width ${fmt(c.box.width)}`);
            props.push("width");
        }
        if (Math.abs(dH) >= 3 && Math.abs(dH - (dPad.top + dPad.bottom)) >= 3 && Math.abs(dH - (dPad.top + dPad.bottom) - nestedDH) >= 3) {
            sizeExpected.push(`height ≈ ${fmt(c.box.height + dH)}`);
            sizeActual.push(`height ${fmt(c.box.height)}`);
            props.push("height");
        }
        if (props.length > 0) {
            findings.push(make("size", c, props.join("/"), {
                severity: severityForPx(Math.max(Math.abs(dW), Math.abs(dH))),
                confidence,
                basis: "estimated",
                region: box,
                expected: sizeExpected.join(", "),
                actual: sizeActual.join(", "),
                suggestion: `Change the size of ${c.selector}: ${sizeExpected.join(", ")} (check width/height, content or child margins).`,
            }));
            containerFlagged = true;
            spacingContainers.add(c.index);
        }
        const dx = refBox.x - curBox.x;
        const dy = refBox.y - curBox.y;
        // A self-measured leaf's move is reported with the leftovers (step 5), so a parent's padding
        // change can still explain it.
        if (!own && Math.max(Math.abs(dx), Math.abs(dy)) >= 3) {
            const moveFinding = make("position", c, undefined, {
                severity: severityForPx(Math.max(Math.abs(dx), Math.abs(dy))),
                confidence,
                basis: "estimated",
                region: box,
                expected: `top-left ≈ (${c.box.x + dx}, ${c.box.y + dy})`,
                actual: `top-left (${c.box.x}, ${c.box.y})`,
                suggestion: `Move ${c.selector} ${describeShift(dx, dy)} (check its margin, position or the parent's layout).`,
            });
            findings.push(moveFinding);
            // Siblings that all moved alike are merged later (step 5): a row before them changed.
            ctx.containerMoves.push({ el: c, dx, dy, finding: moveFinding });
            containerFlagged = true;
        }
        // A percentage radius (50% for a circle) is a share of the box, and a radius past half the
        // shorter side draws the same as half of it.
        const halfSide = Math.min(c.box.width, c.box.height) / 2;
        const cssRadius = c.style.borderTopLeftRadius.trim();
        const curRadius = Math.min(halfSide, /%$/.test(cssRadius) ? (px(cssRadius) / 100) * 2 * halfSide : px(cssRadius));
        // Measured at a corner where the container's own fill shows in both images: a child covering a
        // corner (an image clipped by overflow:hidden) would be read as the corner shape.
        const curCorner = fillCorner(cur, w, curBox, bg.rgb, tol, curRadius);
        const corner = curCorner && fillCorner(ref, w, refBox, refBg, tol, curRadius) === curCorner ? curCorner : null;
        const refShape = corner ? shapeBox(ref, w, refBox, corner, refBg) : refBox;
        // A box in the colour of what is around it shows its corner only by its border.
        const line = Math.round(px(c.style.borderTopWidth));
        const lineRadius = (buf, r, fill) => {
            const outer = line >= 1 ? inset(r, -line) : null;
            if (!outer || outer.x < 3 || outer.y < 3 || outer.x + outer.width > w - 3 || outer.y + outer.height > h - 3)
                return undefined;
            const around = ringColor(buf, w, h, outer, 1, 2);
            const top = dominant(buf, w, { x: outer.x + Math.floor(outer.width / 4), y: outer.y, width: Math.ceil(outer.width / 2), height: 1 });
            if (!around || dist(around, fill) > tol || top.share < 0.8 || dist(top.color, around) < 24)
                return undefined;
            return cornerRadius(buf, w, outer, top.color, tol, around);
        };
        const [lineRef, lineCur] = [lineRadius(ref, refBox, refBg), lineRadius(cur, curBox, bg.rgb)];
        const byLine = lineRef !== undefined && lineCur !== undefined;
        const rRef = byLine ? lineRef : corner ? cornerRadius(ref, w, refShape, refBg, tol, undefined, corner) : 0;
        const rCur = byLine ? lineCur : corner ? cornerRadius(cur, w, shapeBox(cur, w, curBox, corner, bg.rgb), bg.rgb, tol, undefined, corner) : 0;
        const expectedRadius = Math.max(0, Math.min(Math.round(halfSide), Math.round(curRadius + rRef - rCur)));
        // A corner whose pixels are the same in both images did not change shape, whatever the
        // measurement says. It is checked when the corner is in the same place in both, or a pixel or
        // two apart (a page offset by 1px): the reference corner is then compared with the current one
        // where each is.
        const cdx = refBox.x - curBox.x;
        const cdy = refBox.y - curBox.y;
        const side = Math.min(Math.ceil(Math.max(rRef, rCur)) + 2, curBox.width, curBox.height);
        const cornerPatch = Math.max(Math.abs(cdx), Math.abs(cdy)) <= 2
            ? clip({
                x: corner === "tr" || corner === "br" ? curBox.x + curBox.width - side : curBox.x,
                y: corner === "bl" || corner === "br" ? curBox.y + curBox.height - side : curBox.y,
                width: side,
                height: side,
            }, w, h)
            : null;
        /** The pixels of `r` here match those of the reference at `r` moved by (cdx, cdy), except for a stray few. */
        const sameCorner = (r) => {
            if (cdx === 0 && cdy === 0)
                return samePixels(r);
            let off = 0;
            let n = 0;
            for (let y = r.y; y < r.y + r.height; y++) {
                for (let x = r.x; x < r.x + r.width; x++) {
                    const rx = x + cdx;
                    const ry = y + cdy;
                    if (rx < 0 || ry < 0 || rx >= w || ry >= h)
                        continue;
                    n++;
                    if (dist(pixel(cur, w, x, y), pixel(ref, w, rx, ry)) > 6)
                        off++;
                }
            }
            return n > 0 && off <= n * 0.01;
        };
        // A suggestion that rounds (or clamps at 0) to the current radius asks for no change.
        // Without a colour of its own in the reference there is no corner to see, unless a border draws it.
        const bordered = parseFloat(c.style.borderTopWidth) > 0 && expectedRadius < curRadius;
        const lost = !byLine && !bordered && dist(refBg, ringColor(ref, w, h, box, 2, 3) ?? outside) < 6;
        // Where the box is as its surroundings are, the corner outside the curve counts as filled. In one of
        // the pictures only, the two measurements say nothing about each other.
        const blends = (buf, r, fill) => dist(ringColor(buf, w, h, inset(r, -Math.ceil(px(c.style.borderTopWidth))) ?? r, 1, 2) ?? fill, fill) <= tol;
        const alike = blends(ref, refBox, refBg) === blends(cur, curBox, bg.rgb);
        // A round corner is empty along its diagonal too, for almost 0.3 of the radius. Where the fill is there already,
        // the box was taken for a few pixels larger than it is, and its straight side was read as a corner.
        const k = Math.floor(0.15 * rRef);
        const round = byLine || !corner || rRef < 16 || dist(cornerPixel(ref, w, refShape, corner, k, k), refBg) > tol;
        if (round && !lost && alike && Math.abs(rRef - rCur) >= 3 && Math.abs(expectedRadius - curRadius) >= 2 && !(cornerPatch && sameCorner(cornerPatch))) {
            const expected = expectedRadius;
            findings.push(make("border-radius", c, "border-radius", {
                severity: Math.abs(expected - curRadius) >= 6 ? "medium" : "low",
                confidence: "medium",
                basis: "estimated",
                region: box,
                expected: `border-radius ≈ ${expected}px`,
                actual: `border-radius ${c.style.borderTopLeftRadius}`,
                suggestion: `Set border-radius of ${c.selector} to about ${expected}px${curRadius > 0 ? ", on the corners that are round now" : ""}.`,
            }));
            containerFlagged = true;
        }
        if (dist(refBg, bg.rgb) > 24) {
            findings.push(make("color", c, "background-color", {
                severity: dist(refBg, bg.rgb) >= 80 ? "high" : "medium",
                confidence: "medium",
                basis: "estimated",
                region: box,
                expected: `background-color ≈ ${toHex(refBg)}`,
                actual: `background-color ${toHex(bg.rgb)} (${c.style.backgroundColor})`,
                suggestion: `Set background-color of ${c.selector} to ${toHex(refBg)}.`,
            }));
            containerFlagged = true;
        }
        if (containerFlagged)
            flag(box, refBox);
        if (own) {
            // The leaf now stands for its background box. A resize that keeps the left edge, the centre or
            // the right edge in place (left-aligned, centred or right-aligned layout) is explained by the
            // padding or size finding; any other displacement is a move.
            const resized = (d, dSize) => [0, -dSize / 2, -dSize].some((v) => Math.abs(d - v) <= 2);
            // In the element's own (DOM) coordinates, so an enclosing container compares like with like.
            own.refBox = { x: own.box.x + dx, y: own.box.y + dy, width: own.box.width + dW, height: own.box.height + dH };
            own.refInk = own.refBox;
            own.dx = dx;
            own.dy = dy;
            if ((dW !== 0 || dH !== 0) && resized(dx, dW) && resized(dy, dH))
                explained.add(c.index);
            continue;
        }
        // Children that moved exactly as the container's position and padding predict are explained.
        // Of a box of which nothing was said, text further in than its padding moved by itself, unless
        // something beside it pushed it.
        const pushed = (k) => elements.some((e) => e.parent === k.parent && e !== k && e.box.x + e.box.width <= k.box.x + 1 && e.box.y < k.box.y + k.box.height && e.box.y + e.box.height > k.box.y);
        const alone = (k) => !containerFlagged && !measurable.left && Math.abs(k.dx) >= 3 && Math.abs(k.dy) <= 1 && !pushed(k.el);
        const expDx = dx + dPad.left;
        const expDy = dy + dPad.top;
        for (const k of kids) {
            if (Math.abs(k.dx - expDx) <= 2 && Math.abs(k.dy - expDy) <= 2 && !alone(k))
                explained.add(k.el.index);
        }
    }
}
