import { MATCH } from "./constants.js";
import { fmt, make } from "./findings.js";
import { area, clip, outsideCorner } from "./geometry.js";
import { anchorAt } from "./locate.js";
import { dist, foreign, parseCssColor, pixel, px, toHex } from "./pixels.js";
/**
 * The colour a box has in the reference when its outline is there exactly where it is here, or null.
 * Read just inside the four sides, clear of the round corners, wherever this page shows the box's
 * own colour. What lies on it may have moved: its colours (`parts`) are passed over.
 */
function outlineColor({ ref, cur, w, h }, el, box, fill, parts) {
    const border = Math.round(px(el.style.borderTopWidth));
    const round = Math.min(/%$/.test(el.style.borderTopLeftRadius) ? Infinity : px(el.style.borderTopLeftRadius), Math.min(box.width, box.height) / 2);
    const [l, t, r, b] = [box.x, box.y, box.x + box.width - 1, box.y + box.height - 1];
    const inside = [];
    const sides = [[0, -1], [0, 1], [-1, 0], [1, 0]].map(([nx, ny]) => {
        const [from, to] = nx ? [t, b] : [l, r];
        // Half a circle still has a side: its middle.
        const clear = Math.min(round, (to - from) / 2 - 1);
        let [of, edge, own] = [0, 0, 0];
        for (let k = Math.ceil(from + clear); k <= to - clear; k++) {
            const at = (out) => (nx ? [nx < 0 ? l - out : r + out, k] : [k, ny < 0 ? t - out : b + out]);
            const [ix, iy] = at(-border - 1);
            const [ox, oy] = at(border ? -Math.floor(border / 2) : 2);
            if (ox < 0 || oy < 0 || ox >= w || oy >= h)
                return undefined;
            of++;
            const [here, there] = [pixel(cur, w, ix, iy), pixel(ref, w, ix, iy)];
            if (dist(pixel(cur, w, ox, oy), here) > 6 && dist(there, pixel(ref, w, ox, oy)) > 6)
                edge++;
            if (dist(here, fill) > 6)
                continue;
            if (parts.some((p) => dist(there, p) <= 6 && dist(fill, p) > 24))
                continue;
            own++;
            inside.push(there);
        }
        return { of, edge, own };
    });
    if (sides.some((s) => !s || !s.of || s.edge < 0.9 * s.of) || inside.length < 8)
        return null;
    // Its own colour shows above and below, and at one end at least.
    if (!sides[0]?.own || !sides[1]?.own || !(sides[2]?.own || sides[3]?.own))
        return null;
    const color = inside.map((c) => [c, inside.filter((o) => dist(o, c) <= 6).length]).reduce((a, c) => (c[1] > a[1] ? c : a));
    return color[1] >= 0.8 * inside.length ? color[0] : null;
}
/**
 * A bar (a progress bar, a meter) of another thickness: its top, its ends and its colours are where
 * they are here, and it reaches further down, or less far, along its whole length.
 */
function barHeight(ctx, el, box, fill, parts) {
    const { ref, cur, w, h, findings, flag, held } = ctx;
    if (box.width < 5 * box.height || box.y < 2)
        return;
    const deep = (buf, x) => {
        const color = pixel(buf, w, x, box.y + 1);
        let n = 0;
        while (box.y + n < h && n < 4 * box.height && dist(pixel(buf, w, x, box.y + n), color) <= 6)
            n++;
        return n;
    };
    const tall = [];
    let [of, own] = [0, 0];
    for (let x = box.x + box.height; x < box.x + box.width - box.height; x += 2) {
        of++;
        if (dist(pixel(cur, w, x, box.y + 1), pixel(ref, w, x, box.y + 1)) > 6)
            continue;
        if (dist(pixel(ref, w, x, box.y - 1), pixel(ref, w, x, box.y + 1)) <= 6 || Math.abs(deep(cur, x) - box.height) > 1)
            continue;
        if (dist(pixel(cur, w, x, box.y + 1), fill) <= 6)
            own++;
        tall.push(deep(ref, x));
    }
    const height = tall.sort((a, b) => a - b)[Math.floor(tall.length / 2)];
    if (of < 8 || !own || Math.abs(height - box.height) < 2 || tall.filter((t) => Math.abs(t - height) <= 1).length < 0.9 * of)
        return;
    flag({ ...box, height: Math.max(height, box.height) });
    held.add(el.index);
    // What fills it fits a thicker bar at more than one height.
    for (const p of parts) {
        const own = clip(p.box, w, h);
        if (own)
            ctx.anchors.set(p.index, anchorAt(ctx, p, own, 0, 0, 0.99));
    }
    findings.push(make("size", el, "height", {
        severity: Math.abs(height - box.height) >= 4 ? "high" : "medium",
        confidence: "high",
        basis: "estimated",
        region: box,
        expected: `height ≈ ${height}px`,
        actual: `height ${fmt(el.box.height)}`,
        suggestion: `Set height of ${el.selector} to about ${height}px.`,
    }));
}
const plain = (e) => !e.text && e.isLeaf && !/^(img|svg|canvas|video|input|textarea|select)$/i.test(e.tag);
/**
 * Switches and bars: a small box that is in the same place in another colour, with a knob or a filled
 * part on it that may be elsewhere. Measured by what lies on them they would seem narrower, or moved
 * to the next row, where the same switch is in the other state. They are told by their outline.
 */
export function heldFills(ctx) {
    const { ref, cur, w, h, elements, anchors, unmatched, solved, findings, flag, hasDiff, held } = ctx;
    for (const c of elements) {
        const bg = parseCssColor(c.style.backgroundColor);
        const box = clip(c.box, w, h);
        if (!bg || bg.alpha < 0.95 || !box || c.text || box.height > 80 || box.height < 3 || box.width < 1.2 * box.height)
            continue;
        // A thicker bar differs below its box here.
        if (!hasDiff(box) && !(box.width >= 5 * box.height && hasDiff(clip({ ...box, height: 2 * box.height }, w, h) ?? box)))
            continue;
        const on = elements.filter((e) => e.index !== c.index && e.depth > c.depth && ctx.ancestors(e).includes(c));
        if (on.length > 4 || (on.length === 0 && !plain(c)))
            continue;
        const parts = on.filter((e) => plain(e) && (parseCssColor(e.style.backgroundColor)?.alpha ?? 0) > 0.5 && e.box.height >= 0.5 * box.height && e.box.width < box.width);
        if (on.length > 0 && !parts.length)
            continue;
        // Without a part of its own, one is drawn by ::before or ::after.
        if (on.length === 0 && foreign(cur, w, box, bg.rgb, 30).share < 0.1)
            continue;
        const there = outlineColor(ctx, c, box, bg.rgb, parts.map((p) => parseCssColor(p.style.backgroundColor)?.rgb ?? bg.rgb));
        if (!there) {
            barHeight(ctx, c, box, bg.rgb, parts);
            continue;
        }
        held.add(c.index);
        const other = dist(there, bg.rgb) > 24;
        const round = Math.min(/%$/.test(c.style.borderTopLeftRadius) ? Infinity : px(c.style.borderTopLeftRadius), Math.min(box.width, box.height) / 2);
        const astray = parts.filter((p) => {
            const a = anchors.get(p.index);
            return a && (a.refBox.x < box.x - 2 || a.refBox.y < box.y - 2 || a.refBox.x + a.refBox.width > box.x + box.width + 2 || a.refBox.y + a.refBox.height > box.y + box.height + 2);
        });
        const self = on.length === 0 && anchors.get(c.index);
        const asides = self && (self.dx !== 0 || self.dy !== 0);
        let told = other || astray.length > 0 || asides;
        for (const p of parts) {
            const color = parseCssColor(p.style.backgroundColor)?.rgb;
            const own = clip(p.box, w, h);
            if (!color || !own)
                continue;
            // Where the same part is in the reference, by its colour. One of another size is not placed.
            const extent = (img) => {
                let [a, b, c, d] = [Infinity, Infinity, -1, -1];
                for (let y = box.y; y < box.y + box.height; y++) {
                    for (let x = box.x; x < box.x + box.width; x++) {
                        if (dist(pixel(img, w, x, y), color) > 12 || outsideCorner(box, round, x, y))
                            continue;
                        [a, b, c, d] = [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)];
                    }
                }
                return [a, b, c, d];
            };
            let [x0, y0, x1, y1] = extent(ref);
            // Round ends hide the outermost pixels of a part; as many are hidden on the page.
            if (round > 1 && x1 >= 0) {
                const [a, , b] = extent(cur);
                const hides = (n, most) => (n > 0 && n <= most ? n : 0);
                const [left, right] = [hides(a - own.x, round), hides(own.x + own.width - 1 - b, round)];
                if (x0 <= box.x + left)
                    x0 -= left;
                if (Math.abs(own.x + own.width - box.x - box.width) > 2 || x1 >= box.x + box.width - 1 - right)
                    x1 += right;
            }
            const [dw, high] = [x1 - x0 + 1 - own.width, Math.abs(y1 - y0 + 1 - own.height) <= 1 && Math.abs(y0 - own.y) <= 1];
            // The filled part of a bar starts at the same end and is longer or shorter there.
            const ends = Math.abs(x0 - own.x) <= 1 ? 1 : Math.abs(x1 - (own.x + own.width - 1)) <= 1 ? -1 : 0;
            if (high && ends && Math.abs(dw) >= 3 && own.width >= 4 && (Math.abs(own.x - box.x) <= 2 || Math.abs(own.x + own.width - box.x - box.width) <= 2)) {
                const share = (n) => `${Math.round((100 * n) / box.width)}%`;
                flag(box);
                findings.push(make("size", p, "width", {
                    severity: Math.abs(dw) >= 8 ? "high" : "medium",
                    confidence: "high",
                    basis: "estimated",
                    region: box,
                    expected: `width ≈ ${x1 - x0 + 1}px (${share(x1 - x0 + 1)} of ${c.selector})`,
                    actual: `width ${fmt(p.box.width)} (${share(own.width)})`,
                    suggestion: `Set the width of ${p.selector} to about ${share(x1 - x0 + 1)} of ${c.selector}: the bar itself is in place, its filled part ends elsewhere.`,
                }));
                anchors.set(p.index, anchorAt(ctx, p, own, 0, 0, 0.99));
                held.add(p.index);
                told = true;
                continue;
            }
            if (!other && !astray.includes(p))
                continue;
            if (Math.abs(dw) <= 2 && Math.abs(y1 - y0 + 1 - own.height) <= 2) {
                const [dx, dy] = [x0 - own.x, y0 - own.y].map((d) => (Math.abs(d) <= 1 ? 0 : d));
                anchors.set(p.index, anchorAt(ctx, p, own, dx, dy, Math.max(MATCH, 0.99)));
                const lost = unmatched.findIndex((u) => u.el.index === p.index);
                if (lost >= 0)
                    unmatched.splice(lost, 1);
            }
            else
                anchors.delete(p.index);
        }
        if (!told)
            continue;
        if (self)
            anchors.set(c.index, anchorAt(ctx, c, box, 0, 0, 0.99));
        solved.set(c.index, { cur: box, ref: box });
        if (!other)
            continue;
        flag(box);
        const color = toHex(there);
        findings.push(make("color", c, "background-color", {
            severity: dist(there, bg.rgb) >= 80 && area(box) >= 400 ? "high" : "medium",
            confidence: "high",
            basis: "estimated",
            region: box,
            expected: `background-color ≈ ${color}`,
            actual: `background-color ${toHex(bg.rgb)} (${c.style.backgroundColor})`,
            suggestion: `Set background-color of ${c.selector} to ${color}.`,
        }));
    }
}
/**
 * Text of a card is matched with the bar in it. When only that bar differs, and is told, the text of
 * the card and the corners of the bar are not findings of their own.
 */
export function dropHeldEffects(ctx) {
    const { ref, cur, w, h, findings, held } = ctx;
    const told = [...held].flatMap((i) => ctx.byIndex.get(i) ?? []).filter((e) => findings.some((f) => f.element === e.selector && f.category === "size"));
    if (!told.length)
        return;
    const kept = findings.filter((f) => {
        if (f.category === "border-radius")
            return !told.some((e) => e.selector === f.element);
        // A part that was found by its own colour, at another length, has the right colour and is there.
        if ((f.category === "content" || f.category === "color") && told.some((e) => e.selector === f.element && !e.text && e.isLeaf && ctx.anchors.has(e.index) && findings.some((g) => g.element === f.element && g.property === "width")))
            return false;
        if (f.category !== "content")
            return true;
        const el = ctx.elements.find((e) => e.selector === f.element);
        const inside = el && told.filter((e) => ctx.ancestors(e).includes(el));
        const box = el && clip(el.box, w, h);
        if (!inside?.length || !box)
            return true;
        for (let y = box.y; y < box.y + box.height; y++) {
            for (let x = box.x; x < box.x + box.width; x++) {
                if (dist(pixel(ref, w, x, y), pixel(cur, w, x, y)) <= 60)
                    continue;
                // A bar that is thicker there reaches out of its box, and moves the lower edge of the card.
                if (!inside.some((e) => x >= e.box.x - 1 && x <= e.box.x + e.box.width && y >= e.box.y - 1))
                    return true;
            }
        }
        return false;
    });
    findings.splice(0, findings.length, ...kept);
}
