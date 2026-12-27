import { FLAT_PAD, STRONG } from "./constants.js";
import { area, clip, coverage, elementAt, inset, overlap, union } from "./geometry.js";
import { away, dist, inkBox, parseCssColor, pixel, px, stdDev } from "./pixels.js";
import { changedTextFinding, fmt, make, severityForPx } from "./findings.js";
import { ringColor, solidRadiusFinding } from "./containers.js";
import { edgeOwners } from "./edges.js";
import { rightEdgeShift } from "./displacement.js";
/** Step 7: diff regions not explained by the passes before: corners, edges, missing or extra content. */
export function reportRegions(ctx) {
    const { input, ref, w, h, elements, anchors, refL, curL, hasDiff, flag, flagged, findings, textChanged } = ctx;
    // 7. Diff regions not explained above: changed text, missing or unexpected content.
    /** Visible text of a located, unmoved text element now and in the reference (computed on demand). */
    const textInks = new Map();
    const inksOf = (a) => {
        let v = textInks.get(a.el.index);
        if (!v) {
            const r = inkBox(ref, w, a.box);
            v = r ? [a.ink, r] : [a.ink];
            textInks.set(a.el.index, v);
        }
        return v;
    };
    /** Corners told without a value: another box of the same make may have one (see below). */
    const unmeasured = [];
    const reportCorner = (el, region) => {
        // A small solid element whose corners can be measured gets a value (one finding per element).
        const valued = el.isLeaf && !el.text ? solidRadiusFinding(ctx, el) : null;
        if (valued) {
            findings.push({ ...valued, region });
            return;
        }
        const finding = make("border-radius", el, "border-radius", {
            severity: "low",
            confidence: "medium",
            basis: "estimated",
            region,
            expected: "a different border-radius",
            actual: `border-radius ${el.style.borderTopLeftRadius}`,
            suggestion: `Compare the corner radius of ${el.selector} (or of the parent that clips it) with the reference; only the corners differ, nothing moved.`,
        });
        findings.push(finding);
        unmeasured.push({ el, finding });
    };
    /**
     * A small difference that starts at the very corner of a box and stays inside its corner square
     * is the corner's shape: a different border-radius (of the box, or of an overflow:hidden parent
     * clipping its content). The box with a radius (or else a border) is named.
     */
    const cornerOf = (r) => {
        let best;
        let bestRank = -1;
        for (const e of elements) {
            // A radius is never drawn larger than half the box ("999px" makes a pill).
            const rad = drawnRadius(e);
            const span = Math.max(16, 2 * rad);
            if (r.width > span || r.height > span)
                continue;
            const b = e.box;
            const corners = [
                [b.x, b.y],
                [b.x + b.width, b.y],
                [b.x, b.y + b.height],
                [b.x + b.width, b.y + b.height],
            ];
            const touches = corners.some(([cx, cy]) => cx >= r.x - 3 && cx <= r.x + r.width + 3 && cy >= r.y - 3 && cy <= r.y + r.height + 3 &&
                Math.abs(cx - (r.x + r.width / 2)) <= span && Math.abs(cy - (r.y + r.height / 2)) <= span);
            if (!touches)
                continue;
            const rank = rad > 0 ? 2 : px(e.style.borderTopWidth) > 0 ? 1 : 0;
            if (rank > bestRank || (rank === bestRank && best && area(e.box) > area(best.box))) {
                best = e;
                bestRank = rank;
            }
        }
        return bestRank >= 1 ? best : undefined;
    };
    for (const r of input.regions) {
        // The border or shadow of a box: named after the box by the caller, from the same pixels.
        if (ctx.edges.has(r))
            continue;
        if (coverage(r, flagged) >= 0.5)
            continue;
        const at = elementAt(elements, r);
        const region = { x: r.x, y: r.y, width: r.width, height: r.height };
        const corner = cornerOf(region);
        if (corner) {
            flag(region);
            reportCorner(corner, region);
            continue;
        }
        // Square boxes have no line or radius to go by: the pixels must show the design rounding them off.
        const squared = squaredCorners(ctx, region);
        if (squared.length) {
            flag(region);
            for (const el of squared)
                reportCorner(el, region);
            continue;
        }
        // One region around several boxes can hold nothing but their border lines. Each box is then asked
        // about its own lines, and named for them like a box whose border differs alone.
        const lines = borderLines(ctx, r);
        if (lines) {
            ctx.edges.set(r, lines);
            for (const o of lines)
                ctx.edged.set(o.el.index, o.kind);
            continue;
        }
        // A strip along the right edge of a filled box (a sidebar) that the box covers in one image
        // only: the box is wider or narrower in the reference.
        {
            let edge;
            for (const e of elements) {
                const R = e.box.x + e.box.width;
                const vOverlap = Math.min(e.box.y + e.box.height, r.y + r.height) - Math.max(e.box.y, r.y);
                if (vOverlap < r.height * 0.8 || e.box.width <= r.width)
                    continue;
                if (Math.abs(R - r.x) > 1 && Math.abs(R - (r.x + r.width)) > 1)
                    continue;
                if (edge && area(e.box) <= area(edge.e.box))
                    continue;
                const shift = rightEdgeShift(ctx, e, r.width + 4);
                // The strip between the two edges is the whole region.
                if (shift === null || Math.abs(Math.abs(shift) - r.width) > 2)
                    continue;
                if (Math.abs((shift > 0 ? R : R + shift) - r.x) > 2)
                    continue;
                edge = { e, shift };
            }
            if (edge) {
                const { e, shift } = edge;
                flag(region);
                findings.push(make("size", e, "width", {
                    severity: severityForPx(Math.abs(shift)),
                    confidence: "medium",
                    basis: "estimated",
                    region: union([clip(e.box, w, h) ?? e.box, region]),
                    expected: `width ≈ ${fmt(e.box.width + shift)} (its right edge sits ${Math.abs(shift)}px further ${shift > 0 ? "right" : "left"} in the reference)`,
                    actual: `width ${fmt(e.box.width)}`,
                    suggestion: `Make ${e.selector} about ${Math.abs(shift)}px ${shift > 0 ? "wider" : "narrower"} (its width, flex-basis, min-width or padding).`,
                }));
                continue;
            }
        }
        // The pixels here are the reference's moved by a pixel or two (or half a pixel): the page or this
        // content is offset slightly (a 1px misalignment, a sub-pixel re-render), and nothing appeared,
        // vanished or changed. Reported low, like any shift of a pixel or two.
        // Content that the locate pass already found in place with a strong match (half a pixel off,
        // re-rasterised) has independent evidence of being unchanged, so a looser fit is enough there:
        // re-drawn glyphs are not an exact average of their old pixels.
        const inPlaceContent = [...anchors.values()]
            .filter((a) => a.scale === 1 && a.dx === 0 && a.dy === 0 && a.score >= STRONG && !textChanged.has(a.el.index))
            .map((a) => a.box);
        const off = offsetMatch(ctx, region, coverage(region, inPlaceContent) >= 0.5 ? 0.4 : 0.25);
        if (off) {
            flag(region);
            findings.push(make("position", at, undefined, {
                severity: "low",
                confidence: "medium",
                basis: "estimated",
                region,
                expected: `the same content about ${off.label} away`,
                actual: `a shift of ${off.label} (nothing is missing or extra)`,
                suggestion: `Usually nothing to fix: a sub-pixel or 1px offset of ${at?.selector ?? "this content"} (or of the whole page) against the reference. Align it only if the design must match to the pixel.`,
            }));
            continue;
        }
        // Texture is measured with a few pixels of surroundings too: a flat bar or dot that is missing
        // has one colour inside its diff box, and only its edge against the background shows content.
        const grown = clip({ x: r.x - FLAT_PAD, y: r.y - FLAT_PAD, width: r.width + 2 * FLAT_PAD, height: r.height + 2 * FLAT_PAD }, w, h) ?? r;
        const sRef = stdDev(refL, w, r);
        const sCur = stdDev(curL, w, r);
        const gRef = stdDev(refL, w, grown);
        const gCur = stdDev(curL, w, grown);
        const missing = (sRef > 12 && sCur < 4) || (gRef > 12 && gCur < 4);
        const extra = !missing && ((sCur > 12 && sRef < 4) || (gCur > 12 && gRef < 4));
        if (!missing && !extra)
            continue;
        // Mostly inside the text of an element found in place: its wording differs ("Pro plan!" for
        // "Pro plan"), which is not an unexpected or missing element.
        let host;
        for (const a of anchors.values()) {
            if (!a.el.text || a.scale !== 1 || a.dx !== 0 || a.dy !== 0 || a.self || overlap(r, a.box) === 0)
                continue;
            if (host && area(a.box) >= area(host.box))
                continue;
            if (hasDiff(a.box) && coverage(r, inksOf(a)) >= 0.5)
                host = a;
        }
        if (host) {
            flag(region);
            findings.push(changedTextFinding(host.el, region));
            continue;
        }
        if (missing) {
            flag(region);
            findings.push(make("missing-element", at, undefined, {
                severity: area(r) >= 1000 ? "high" : "medium",
                confidence: "medium",
                basis: "estimated",
                region,
                // A colour alone tells a reader nothing: it is often the page's own. Size and place do.
                expected: `A ${r.width}x${r.height}px block at (${r.x}, ${r.y}) in the design${besideItsLike(elements, region) ? ", the same size as the part next to it" : ""}`,
                actual: `Empty area${at ? ` inside ${at.selector}` : ""}`,
                suggestion: `Add the element shown in the reference at (${r.x}, ${r.y}), ${r.width}x${r.height}px${at ? `, inside ${at.selector}` : ""}.`,
            }));
        }
        else {
            flag(region);
            findings.push(make("unexpected-element", at, undefined, {
                severity: "medium",
                confidence: "medium",
                basis: "estimated",
                region,
                expected: "Empty area in the reference",
                actual: `Content${at ? ` from ${at.selector}` : ""}`,
                suggestion: `Remove or move ${at?.selector ?? "the element"} at (${r.x}, ${r.y}); the reference has nothing there.`,
            }));
        }
    }
    // A box cut off by the screen edge cannot be measured; one like it that was measured has the answer.
    for (const { el, finding } of unmeasured) {
        const twin = findings.find((f) => {
            if (f.property !== "border-radius" || !f.expected.startsWith("border-radius ≈"))
                return false;
            const o = elements.find((e) => e.selector === f.element);
            return !!o && o.tag === el.tag && Math.abs(o.box.width - el.box.width) <= 1 && Math.abs(o.box.height - el.box.height) <= 1 &&
                o.style.backgroundColor === el.style.backgroundColor && o.style.borderTopLeftRadius === el.style.borderTopLeftRadius;
        });
        if (!twin)
            continue;
        finding.severity = twin.severity;
        finding.expected = twin.expected;
        finding.actual = twin.actual;
        finding.suggestion = `Set border-radius of ${el.selector} as for ${twin.element}; only its corners differ, it did not move or change colour.`;
    }
    reportMovedFills(ctx);
}
/** A block smaller than this is not compared with its neighbours: many small things share a size. */
const PART_MIN_AREA = 2000;
/** A box of the page of the block's size stands right beside it, or right above or below it. */
function besideItsLike(elements, r) {
    if (area(r) < PART_MIN_AREA)
        return false;
    const near = (a, b) => Math.abs(a - b) <= 2;
    /** The room between two stretches on one axis is not more than the block itself takes there. */
    const next = (a, b, length) => Math.abs(a - b) >= length - 2 && Math.abs(a - b) <= 2 * length;
    return elements.some(({ box: b }) => near(b.width, r.width) && near(b.height, r.height) &&
        ((near(b.y, r.y) && next(b.x, r.x, r.width)) || (near(b.x, r.x) && next(b.y, r.y, r.height))));
}
/** The radius the browser draws: never more than half the box. */
function drawnRadius(e) {
    const css = e.style.borderTopLeftRadius.trim();
    const r = /%$/.test(css) ? (px(css) / 100) * Math.min(e.box.width, e.box.height) : px(css);
    return Math.min(r, e.box.width / 2, e.box.height / 2);
}
/** The solid background colour of a box, or null. */
function solidFill(e) {
    const c = parseCssColor(e.style.backgroundColor);
    return c && c.alpha >= 0.95 ? c.rgb : null;
}
/** A corner further in than this is not looked at. */
const CORNER_REACH = 32;
/**
 * The square, solid boxes whose corners the design rounds off, when that explains the region: each
 * differing pixel lies in a corner of one of them, this page shows the box's colour there, and the
 * design shows what is around the box (or a blend of the two, along the curve). The very tip of each
 * corner must be gone, and no more than a curve takes: a dot or a badge missing on a corner is not this.
 */
function squaredCorners(ctx, r) {
    const { ref, cur, w, h, elements, diffMask } = ctx;
    if (area(r) > 100_000)
        return [];
    const boxes = elements.flatMap((e) => {
        const fill = solidFill(e);
        const b = e.box;
        if (!fill || b.width < 8 || b.height < 8 || px(e.style.borderTopWidth) > 0 || drawnRadius(e) > 0 || overlap(b, r) === 0)
            return [];
        return [{ e, fill, reach: Math.min(CORNER_REACH, Math.floor(b.width / 2), Math.floor(b.height / 2)) }];
    });
    if (!boxes.length)
        return [];
    boxes.sort((a, b) => area(a.e.box) - area(b.e.box));
    const corners = new Map();
    let changed = 0;
    let other = 0;
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            if (!diffMask[y * w + x])
                continue;
            changed++;
            const found = boxes.some(({ e, fill, reach }) => {
                const b = e.box;
                const right = x - b.x >= b.width / 2;
                const bottom = y - b.y >= b.height / 2;
                const dx = Math.floor(right ? b.x + b.width - 1 - x : x - b.x);
                const dy = Math.floor(bottom ? b.y + b.height - 1 - y : y - b.y);
                if (dx < 0 || dy < 0 || dx >= reach || dy >= reach)
                    return false;
                const here = pixel(cur, w, x, y);
                if (dist(here, fill) > 8)
                    return false;
                const ox = Math.round(right ? b.x + b.width + 1 : b.x - 2);
                const oy = Math.round(bottom ? b.y + b.height + 1 : b.y - 2);
                const around = ox >= 0 && oy >= 0 && ox < w && oy < h ? pixel(cur, w, ox, oy) : ringColor(cur, w, h, b, 1, 2);
                if (!around || dist(around, fill) < 24)
                    return false;
                // How far the design's pixel is from the box's colour towards the colour around it.
                const there = pixel(ref, w, x, y);
                const span = [0, 1, 2].map((k) => around[k] - fill[k]);
                const t = span.reduce((sum, v, k) => sum + v * (there[k] - fill[k]), 0) / span.reduce((sum, v) => sum + v * v, 0);
                if (t < -0.1 || t > 1.1 || dist(there, [0, 1, 2].map((k) => fill[k] + t * span[k])) > 16)
                    return false;
                const key = `${e.index} ${right} ${bottom}`;
                const c = corners.get(key) ?? { el: e, right, bottom, gone: [], tip: false };
                c.gone.push([dx, dy]);
                c.tip ||= dx <= 1 && dy <= 1 && t >= 0.6;
                corners.set(key, c);
                return true;
            });
            // No more pixels can differ than the region has, so this many others settle it.
            if (!found && ++other > area(r) * 0.05)
                return [];
        }
    }
    if (!changed || other > changed * 0.05)
        return [];
    const all = [...corners.values()];
    const rounded = ({ el: { box: b }, right, bottom, gone }) => 
    // A corner cut by the edge of the picture shows only a part of its shape.
    roundedOff(gone, Math.min(b.width, b.height) / 2, (dx, dy) => {
        const x = Math.round(right ? b.x + b.width - 1 - dx : b.x + dx);
        const y = Math.round(bottom ? b.y + b.height - 1 - dy : b.y + dy);
        return x >= 0 && y >= 0 && x < w && y < h;
    });
    if (all.some((c) => !c.tip || !rounded(c)))
        return [];
    return [...new Set(all.map((c) => c.el))];
}
/**
 * The pixels of a corner that are gone, given by their distance from its two sides, have the shape that
 * a radius of at most `most` cuts off: a quarter circle. The strips that a box of another size or place
 * leaves along its sides have not, and a square piece has not. `seen`: the place is inside the picture.
 */
function roundedOff(gone, most, seen) {
    // A round piece that lies over the corner bulges into the box and fills most of its square.
    const side = gone.reduce((far, [dx, dy]) => Math.max(far, dx + 1, dy + 1), 0);
    if (side >= 5 && gone.length > 0.65 * side * side)
        return false;
    // Pixels at the curve are blended, and may or may not count as differing.
    const room = Math.max(1, 0.35 * gone.length);
    for (let radius = 2; radius <= Math.min(2 * CORNER_REACH, Math.ceil(most)); radius++) {
        const cut = (dx, dy) => dx < radius && dy < radius && Math.hypot(radius - dx - 0.5, radius - dy - 0.5) > radius;
        const reach = Math.min(radius, CORNER_REACH);
        let round = 0;
        for (let dy = 0; dy < reach; dy++)
            for (let dx = 0; dx < reach; dx++)
                if (cut(dx, dy) && seen(dx, dy))
                    round++;
        const both = gone.filter(([dx, dy]) => cut(dx, dy)).length;
        if (gone.length - both + (round - both) <= room)
            return true;
    }
    return false;
}
/**
 * The border colours of the boxes a region reaches around, when its differing pixels lie on their
 * lines (or on text of theirs that a finding already names), or null.
 */
function borderLines(ctx, r) {
    const { ref, cur, w, h, elements, diffMask, findings } = ctx;
    const boxes = elements.filter((e) => px(e.style.borderTopWidth) > 0 && overlap(e.box, r) >= 0.6 * area(e.box));
    // A box by itself was looked at before the passes ran.
    if (boxes.length < 2 || boxes.length > 60)
        return null;
    const owners = boxes.flatMap((e) => {
        const x = Math.max(r.x, Math.floor(e.box.x) - 1);
        const y = Math.max(r.y, Math.floor(e.box.y) - 1);
        const width = Math.min(r.x + r.width, Math.ceil(e.box.x + e.box.width) + 1) - x;
        const height = Math.min(r.y + r.height, Math.ceil(e.box.y + e.box.height) + 1) - y;
        // A box laid out on a fraction of a pixel is often drawn one pixel shorter or narrower than its
        // rounded size, which would put its far line inside it.
        for (const [dw, dh] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
            const drawn = { ...e, box: { ...e.box, width: e.box.width - dw, height: e.box.height - dh } };
            const own = edgeOwners({ ref, cur, w, h, mask: diffMask }, elements.map((o) => (o === e ? drawn : o)), { ...r, x, y, width, height })
                .find((o) => o.el === drawn && o.kind === "border" && o.colors);
            if (own)
                return [{ ...own, el: e }];
        }
        return [];
    });
    if (!owners.length)
        return null;
    const named = new Set(findings.map((f) => f.element));
    const texts = elements.filter((e) => e.text && named.has(e.selector)).map((e) => e.box);
    const inside = (b, x, y) => x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height;
    let changed = 0;
    let other = 0;
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            if (!diffMask[y * w + x] || texts.some((t) => inside(t, x, y)))
                continue;
            changed++;
            const onLine = owners.some(({ el }) => {
                const b = el.box;
                if (!inside(b, x, y))
                    return false;
                const dx = Math.min(x - b.x, b.x + b.width - 1 - x);
                const dy = Math.min(y - b.y, b.y + b.height - 1 - y);
                const corner = drawnRadius(el) + 2;
                // One pixel more, for a far line drawn a pixel inside the rounded size.
                return Math.min(dx, dy) < Math.max(1, Math.round(px(el.style.borderTopWidth))) + 1 || (dx < corner && dy < corner);
            });
            if (!onLine)
                other++;
        }
    }
    return other <= changed * 0.08 ? owners : null;
}
/** A moved box smaller than this (area, and each side) is left to the other passes. */
const MOVED_MIN_AREA = 2000;
const MOVED_MIN_SIDE = 24;
/**
 * A flat box has no texture to be located by, and when it moves, a finding on the text around it can
 * cover both its places. It is named here when the design does not have its colour where it is, and
 * has one patch of that colour, of its size, somewhere else.
 */
function reportMovedFills(ctx) {
    const { ref, cur, w, h, elements, findings, ancestors, flag, input } = ctx;
    /** The design's patches of one colour that reach into a differing region. */
    const patches = new Map();
    const patchesOf = (fill) => {
        let found = patches.get(fill.join());
        if (found)
            return found;
        found = [];
        const visited = new Uint8Array(w * h);
        // Every box looked for is wider and higher than this step.
        const step = MOVED_MIN_SIDE / 4;
        for (const r of input.regions) {
            for (let y = r.y; y < r.y + r.height; y += step) {
                for (let x = r.x; x < r.x + r.width; x += step) {
                    if (visited[y * w + x] || dist(pixel(ref, w, x, y), fill) > 6)
                        continue;
                    const patch = colourPatch(ref, w, h, visited, y * w + x, fill);
                    if (patch.box.width >= MOVED_MIN_SIDE - 2 && patch.box.height >= MOVED_MIN_SIDE - 2)
                        found.push(patch);
                }
            }
        }
        patches.set(fill.join(), found);
        return found;
    };
    for (const el of elements) {
        const b = el.box;
        const fill = solidFill(el);
        if (!fill || !el.isLeaf || el.text || b.width < MOVED_MIN_SIDE || b.height < MOVED_MIN_SIDE || area(b) < MOVED_MIN_AREA)
            continue;
        const box = clip(b, w, h);
        if (!box || Math.abs(box.width - b.width) > 1 || Math.abs(box.height - b.height) > 1)
            continue;
        // "Not found" says only that the search lost it, which finding it again answers.
        const lost = (f) => f.category === "content" && f.element === el.selector && /was not found/.test(f.actual);
        if (findings.some((f) => f.element === el.selector && !lost(f)))
            continue;
        const up = new Set(ancestors(el).map((a) => a.selector));
        if (findings.some((f) => up.has(f.element ?? "") && /^(size|spacing|position)$/.test(f.category)))
            continue;
        const inner = inset(box, Math.max(2, Math.ceil(drawnRadius(el) * 0.3)));
        if (!inner)
            continue;
        /** Share of the pixels of `r` (every third one) that have the box's colour. */
        const share = (buf, r) => {
            let n = 0;
            let hit = 0;
            for (let y = r.y; y < r.y + r.height; y += 3) {
                for (let x = r.x; x < r.x + r.width; x += 3) {
                    n++;
                    if (dist(pixel(buf, w, x, y), fill) <= 6)
                        hit++;
                }
            }
            return n ? hit / n : 0;
        };
        if (share(cur, inner) < 0.98 || share(ref, inner) > 0.2)
            continue;
        // Of the box's size, as full as a box with these corners is, and not the box itself or a twin that stayed.
        const places = patchesOf(fill)
            .filter((p) => Math.abs(p.box.width - box.width) <= 2 && Math.abs(p.box.height - box.height) <= 2)
            .filter((p) => p.pixels >= 0.95 * (area(box) - 0.86 * drawnRadius(el) ** 2) && overlap(p.box, box) === 0 && share(cur, p.box) <= 0.2)
            .map((p) => p.box);
        if (places.length !== 1)
            continue;
        const [then] = places;
        flag(box, then);
        // Neither is it missing from where the design has it: that is the same box.
        const answered = (f) => lost(f) || (f.category === "missing-element" && !!f.region && overlap(f.region, then) >= 0.8 * Math.max(area(f.region), area(then)));
        for (let i = findings.length - 1; i >= 0; i--)
            if (answered(findings[i]))
                findings.splice(i, 1);
        findings.push(make("position", el, undefined, {
            severity: severityForPx(Math.max(Math.abs(then.x - box.x), Math.abs(then.y - box.y))),
            confidence: "medium",
            basis: "estimated",
            region: box,
            expected: `top-left ≈ (${then.x}, ${then.y})`,
            actual: `top-left (${box.x}, ${box.y})`,
            suggestion: `Move ${el.selector} to where the design has it: check float, order, alignment, position and transform.`,
        }));
    }
}
/** The connected pixels of one colour from `start`: how many, and the rectangle around them. */
function colourPatch(buf, w, h, visited, start, color) {
    // A page's background is millions of pixels: nothing is made per pixel.
    const stack = [start];
    visited[start] = 1;
    let pixels = 0;
    let left = w;
    let top = h;
    let right = 0;
    let bottom = 0;
    const visit = (i, x, y) => {
        if (visited[i] || away(buf, w, x, y, color) > 6)
            return;
        visited[i] = 1;
        stack.push(i);
    };
    while (stack.length) {
        const i = stack.pop();
        const x = i % w;
        const y = (i - x) / w;
        pixels++;
        if (x < left)
            left = x;
        if (x > right)
            right = x;
        if (y < top)
            top = y;
        if (y > bottom)
            bottom = y;
        if (x > 0)
            visit(i - 1, x - 1, y);
        if (x < w - 1)
            visit(i + 1, x + 1, y);
        if (y > 0)
            visit(i - w, x, y - 1);
        if (y < h - 1)
            visit(i + w, x, y + 1);
    }
    return { box: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, pixels };
}
/** Offsets of up to two pixels, and of half a pixel (the average of two or four neighbours), tried by offsetMatch. */
const WHOLE = [-2, -1, 0, 1, 2].flatMap((dy) => [-2, -1, 0, 1, 2].map((dx) => [dx, dy])).filter(([dx, dy]) => dx !== 0 || dy !== 0);
const HALF_KERNELS = [
    [[0, 0], [1, 0]],
    [[0, 0], [0, 1]],
    [[0, 0], [1, 0], [0, 1], [1, 1]],
];
/**
 * The region's pixels (with a margin of two pixels) are the reference's moved by up to two pixels,
 * or by half a pixel: the mean luma error at the best such offset is a small part of the error in
 * place. Returns a label for the offset, or null when no offset explains the difference (content
 * appeared, vanished or changed). Large regions are sampled on a grid.
 */
export function offsetMatch(ctx, r, share = 0.25) {
    const { refL, curL, w, h } = ctx;
    const g = clip({ x: r.x - 2, y: r.y - 2, width: r.width + 4, height: r.height + 4 }, w, h);
    if (!g)
        return null;
    // Content to line up: a flat window has nothing an offset could explain.
    if (Math.max(stdDev(refL, w, g), stdDev(curL, w, g)) < 4)
        return null;
    const step = Math.max(1, Math.ceil(Math.sqrt(area(g) / 150_000)));
    const total = Math.ceil(g.width / step) * Math.ceil(g.height / step);
    const at = (x, y) => curL[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    const err = (sample, limit = Infinity) => {
        let s = 0;
        let n = 0;
        for (let y = g.y; y < g.y + g.height; y += step) {
            for (let x = g.x; x < g.x + g.width; x += step) {
                s += Math.abs(refL[y * w + x] - sample(x, y));
                n++;
            }
            if (n >= total / 4 && s / n > limit * 3)
                return Infinity;
        }
        return n > 0 ? s / n : Infinity;
    };
    const e0 = err((x, y) => curL[y * w + x]);
    if (e0 < 0.5)
        return null;
    const goal = Math.max(0.6, e0 * share);
    let best = null;
    const consider = (dx, dy, e, label) => {
        if (!best || e < best.e)
            best = { dx, dy, e, label };
    };
    for (const [dx, dy] of WHOLE) {
        consider(dx, dy, err((x, y) => at(x - dx, y - dy), goal), `${Math.max(Math.abs(dx), Math.abs(dy))}px`);
    }
    for (const k of HALF_KERNELS) {
        for (const ox of [-1, 0]) {
            for (const oy of [-1, 0]) {
                const e = err((x, y) => {
                    let s = 0;
                    for (const [kx, ky] of k)
                        s += at(x + ox + kx, y + oy + ky);
                    return s / k.length;
                }, goal);
                consider(ox, oy, e, "half a pixel");
            }
        }
    }
    const b = best;
    return b && b.e <= goal ? { dx: b.dx, dy: b.dy, label: b.label } : null;
}
