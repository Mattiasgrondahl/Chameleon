import { make } from "./findings.js";
import { clip, union } from "./geometry.js";
import { dist, dominant, pixel, stdDev } from "./pixels.js";
import { base } from "./rows.js";
import { scoreAt } from "./search.js";
/**
 * Same-size items in a grid that wraps (cards, tiles, size buttons). An item added or removed in
 * the middle pushes every later item one place on, into the next row at the end of a row. Element
 * by element that reads as a colour, text and position change on every later item. Slot by slot it
 * is one thing: the items before place k are where they were, and each later item shows what the
 * reference has one place before it (an extra item at k) or one place after it (an item is
 * missing before k).
 */
/** Share of the pixels of `box` here that differ from the reference at `box` moved by (dx, dy). */
function difference(ctx, box, dx, dy) {
    const { ref, cur, w, h } = ctx;
    let n = 0;
    let off = 0;
    for (let y = box.y; y < box.y + box.height; y += 2) {
        for (let x = box.x; x < box.x + box.width; x += 2) {
            const rx = x + dx;
            const ry = y + dy;
            if (rx < 0 || ry < 0 || rx >= w || ry >= h)
                return 1;
            n++;
            if (dist(pixel(cur, w, x, y), pixel(ref, w, rx, ry)) > 30)
                off++;
        }
    }
    return n > 0 ? off / n : 1;
}
const SAME = 0.012;
/** Unequal labels can cross a row boundary after an edit. Read the runs
 * of their common fill through the top padding. Validate the scan against
 * the DOM first, then require exactly one edit and match every other label. */
function wrappedLabels(ctx, parent, items, boxes) {
    const first = boxes[0], rowY = [...new Set(boxes.map(b => b.y))];
    if (rowY.length < 2 || items.some(e => !e.isLeaf || !e.text) || first.height < 16 ||
        boxes.some(b => b.width < 16 || b.height !== first.height))
        return;
    const band = clip(parent.box, ctx.w, ctx.h);
    if (!band || band.width !== parent.box.width || band.height !== parent.box.height)
        return;
    const yPad = Math.floor(first.height / 5);
    const fill = pixel(ctx.cur, ctx.w, first.x + Math.floor(first.width / 2), first.y + yPad);
    function scan(buf, area) {
        const runs = [];
        for (const y of rowY) {
            let start = -1;
            for (let x = area.x; x <= area.x + area.width; x++) {
                const inside = x < area.x + area.width && dist(pixel(buf, ctx.w, x, y + yPad), fill) < 10;
                if (inside && start < 0)
                    start = x;
                if (!inside && start >= 0) {
                    runs.push({ x: start, y, width: x - start, height: first.height });
                    start = -1;
                }
            }
        }
        return runs;
    }
    const now = scan(ctx.cur, band);
    if (now.length !== boxes.length || now.some((r, i) => Math.abs(r.x - boxes[i].x) > 2 ||
        r.y !== boxes[i].y || Math.abs(r.width - boxes[i].width) > 3))
        return;
    const ref = scan(ctx.ref, band);
    if (Math.abs(ref.length - now.length) !== 1 || ref.some(r => r.width < 14))
        return;
    const same = (i, j) => {
        const a = now[i], b = ref[j];
        if (!a || !b || Math.abs(a.width - b.width) > 2)
            return false;
        const inner = { x: a.x + 4, y: a.y + 3, width: a.width - 8, height: a.height - 6 };
        return [-1, 0, 1].some(d => {
            const dx = b.x - a.x + d, dy = b.y - a.y;
            // Fractional flex origins change text anti-aliasing. Compare the
            // glyph pattern, with a colour check in addition to correlation.
            // A label half a pixel off differs along most of its edges, though its pattern is clearly the same.
            const score = scoreAt(ctx.curL, ctx.refL, ctx.w, ctx.h, inner, dx, dy)?.score ?? 0;
            return score >= 0.82 && difference(ctx, inner, dx, dy) < (score >= 0.85 ? 0.22 : 0.18);
        });
    };
    const extra = now.length > ref.length;
    const k = now.findIndex((_, i) => !same(i, i));
    if (k < 0 || Math.min(now.length, ref.length) - k < 2)
        return;
    for (let i = k; i < Math.min(now.length, ref.length); i++)
        if (!(extra ? same(i + 1, i) : same(i, i + 1)))
            return;
    return { k, extra };
}
export function gridSlots(ctx) {
    const { w, h } = ctx;
    const childrenOf = new Map();
    for (const e of ctx.elements)
        childrenOf.set(e.parent, [...(childrenOf.get(e.parent) ?? []), e]);
    for (const [p, items] of childrenOf) {
        const parent = ctx.byIndex.get(p);
        if (!parent || items.length < 3)
            continue;
        const first = items[0];
        // One rule, one size, in reading order, on a regular grid, each wholly on the canvas.
        if (!items.every((e) => base(e.selector) === base(first.selector) && Math.abs(e.box.height - first.box.height) <= 1))
            continue;
        if (items.some((e, i) => i > 0 && (e.box.y < items[i - 1].box.y - 1 || (Math.abs(e.box.y - items[i - 1].box.y) <= 1 && e.box.x <= items[i - 1].box.x))))
            continue;
        const boxes = items.map((e) => clip(e.box, w, h));
        if (boxes.some((b, i) => !b || b.width !== items[i].box.width || b.height !== items[i].box.height))
            continue;
        const slots = boxes;
        const n = slots.length;
        if (items.some(e => Math.abs(e.box.width - first.box.width) > 1)) {
            const edit = wrappedLabels(ctx, parent, items, slots);
            if (edit)
                reportEdit(ctx, parent, items, slots, edit.k, edit.extra);
            continue;
        }
        // The items must differ from each other, or a shifted item looks like the one it replaced.
        const inPlace = slots.map((s) => difference(ctx, s, 0, 0) <= SAME);
        if (inPlace.every(Boolean))
            continue;
        const k = inPlace.indexOf(false);
        const from = (i, j) => difference(ctx, slots[i], slots[j].x - slots[i].x, slots[j].y - slots[i].y) <= SAME;
        /** The place after the last one, when the grid shows where it is. */
        const perRow = slots.findIndex((s) => s.y > slots[0].y + 1);
        const cols = perRow < 0 ? n : perRow;
        const nextSlot = (() => {
            const last = slots[n - 1];
            const inLastRow = slots.filter((s) => Math.abs(s.y - last.y) <= 1).length;
            if (inLastRow < cols && cols >= 2)
                return { ...last, x: last.x + (slots[1].x - slots[0].x) };
            if (perRow > 0 && n > perRow)
                return { ...slots[0], y: last.y + (slots[perRow].y - slots[0].y) };
            return null;
        })();
        const flat = (buf, r) => stdDev(buf, w, r) <= 3;
        // Two items that show each other, with every other item in place, changed places: one thing to
        // say, and nothing to add, remove or space differently.
        const other = slots.findIndex((_, j) => j > k && from(k, j) && from(j, k));
        if (other > 0 && !from(k, k) && inPlace.every((same, i) => same || i === k || i === other)) {
            reportSwap(ctx, parent, [items[k], items[other]], [slots[k], slots[other]]);
            continue;
        }
        // Extra at k: every later item shows what the reference has one place before it. The last
        // place is new, so nothing is tested there when k is the last item: the reference is empty there.
        const later = slots.map((_, i) => i).filter((i) => i > k);
        // An item that the design shows at a later place is not extra either: it stands in another order.
        const extra = later.length > 0 ? later.every((i) => from(i, i - 1)) && !from(k, k) && !later.some((j) => from(k, j)) : flat(ctx.refL, slots[k]) && dominant(ctx.ref, w, slots[k]).share >= 0.97 && !flat(ctx.curL, slots[k]);
        // Missing before k: every item from k on shows what the reference has one place after it.
        const shifted = slots.map((_, i) => i).filter((i) => i >= k && i < n - 1);
        // The last item is checked against the place after it where the canvas shows that place; where
        // it does not, two shifted items are needed.
        const next = nextSlot && nextSlot.x + nextSlot.width <= w && nextSlot.y + nextSlot.height <= h ? nextSlot : null;
        const lastFits = next !== null && difference(ctx, slots[n - 1], next.x - slots[n - 1].x, next.y - slots[n - 1].y) <= SAME;
        const missing = !extra && (shifted.length > 0 ? shifted.every((i) => from(i, i + 1)) && (next === null ? shifted.length >= 2 : lastFits) : lastFits);
        if (!extra && !missing)
            continue;
        reportEdit(ctx, parent, items, slots, k, extra);
    }
}
function reportEdit(ctx, parent, items, slots, k, extra) {
    // Findings on the items from k on, and on what is inside them, compare each with a different
    // item of the reference: they are not findings about these items.
    const moved = new Set(items.slice(k).map((e) => e.index));
    const inMoved = (e) => {
        for (let at = e; at; at = ctx.byIndex.get(at.parent))
            if (moved.has(at.index))
                return true;
        return false;
    };
    const bySelector = new Map(ctx.elements.map((e) => [e.selector, e]));
    ctx.findings = ctx.findings.filter((f) => !(f.element && inMoved(bySelector.get(f.element))));
    const region = union(slots.slice(k));
    ctx.flag(region);
    const item = items[k];
    const places = slots.length - k - 1;
    ctx.findings.push(extra
        ? make("unexpected-element", item, undefined, {
            severity: "high",
            confidence: "medium",
            basis: "estimated",
            region: slots[k],
            expected: places > 0 ? `No item at this place in the reference: it shows the next item here` : "No item at this place in the reference (plain background)",
            actual: `Extra item ${item.selector}${places > 0 ? `; the ${places} after it each sit one place further on` : ""}`,
            suggestion: `Remove ${item.selector} from ${parent.selector}, or check that the reference really leaves it out. The items after it are unchanged: they only moved one place.`,
        })
        : make("missing-element", parent, undefined, {
            severity: "high",
            confidence: "medium",
            basis: "estimated",
            region,
            expected: `One more item before ${item.selector} (the reference shows another item at its place)`,
            actual: `Missing; ${item.selector}${places > 0 ? ` and the ${places} after it each sit` : " sits"} one place earlier`,
            suggestion: `Add the missing item before ${item.selector} in ${parent.selector}. Check for a hidden or deleted element first. The items after it are unchanged: they only moved one place.`,
        }));
}
/** Is the element one of these, or inside one of them? */
function within(ctx, e, roots) {
    for (let at = e; at; at = ctx.byIndex.get(at.parent))
        if (roots.has(at.index))
            return true;
    return false;
}
/** Takes away what was said about these elements and what is in them. */
function dropFindingsOn(ctx, roots) {
    const bySelector = new Map(ctx.elements.map((e) => [e.selector, e]));
    ctx.findings = ctx.findings.filter((f) => !(f.element && within(ctx, bySelector.get(f.element), roots)));
    ctx.unmatched = ctx.unmatched.filter((u) => !within(ctx, u.el, roots));
}
function reportSwap(ctx, parent, pair, places) {
    const [first, second] = pair;
    dropFindingsOn(ctx, new Set([first.index, second.index]));
    const region = union(places);
    ctx.flag(region);
    ctx.findings.push(make("position", first, undefined, {
        severity: "high",
        confidence: "medium",
        basis: "estimated",
        region,
        expected: `${second.selector} before ${first.selector}`,
        actual: `${first.selector} stands before ${second.selector}`,
        suggestion: `Swap ${first.selector} and ${second.selector} in ${parent.selector}: the design has them in the other order. Nothing is extra or missing, and their spacing stays.`,
    }));
}
/**
 * Two neighbours that were both found in the design, each on the other side of the other there,
 * changed places. Said as moves (or as one extra item), following the advice would not give the
 * design's order.
 */
export function swappedNeighbours(ctx) {
    const rows = new Map();
    for (const a of ctx.anchors.values())
        if (a.scale === 1)
            rows.set(a.el.parent, [...(rows.get(a.el.parent) ?? []), a.el]);
    for (const [p, found] of rows) {
        const parent = ctx.byIndex.get(p);
        if (!parent || found.length < 2)
            continue;
        for (const axis of ["x", "y"]) {
            const size = axis === "x" ? "width" : "height";
            const across = axis === "x" ? "y" : "x";
            const depth = axis === "x" ? "height" : "width";
            const order = [...found].sort((a, b) => a.box[axis] - b.box[axis]);
            for (let i = 0; i + 1 < order.length; i++) {
                const a = ctx.anchors.get(order[i].index);
                const b = ctx.anchors.get(order[i + 1].index);
                // In one line here and there, one wholly after the other here, and the other way round there.
                const lined = (p1, q) => Math.min(p1[across] + p1[depth], q[across] + q[depth]) > Math.max(p1[across], q[across]);
                const before = (p1, q) => p1[axis] + p1[size] <= q[axis] + 1;
                if (!lined(a.box, b.box) || !lined(a.refBox, b.refBox) || !before(a.box, b.box) || !before(b.refBox, a.refBox))
                    continue;
                // Two that changed places still take up the same room together. When they do not, one of them was
                // found in a look-alike further on, such as the same line of the next row.
                const room = (p1, q) => Math.max(p1[axis] + p1[size], q[axis] + q[size]) - Math.min(p1[axis], q[axis]);
                if (Math.abs(room(a.box, b.box) - room(a.refBox, b.refBox)) > 12)
                    continue;
                reportSwap(ctx, parent, [a.el, b.el], [a.box, b.box]);
                i++;
            }
        }
    }
    farSwaps(ctx);
}
/**
 * The same for two neighbours too wide to be found in each other's place by the search: their pictures
 * are compared right there.
 */
function farSwaps(ctx) {
    const lost = new Set(ctx.findings.filter((f) => f.category === "content" && f.actual.includes("was not found in the reference")).map((f) => f.element));
    if (lost.size < 2)
        return;
    const rows = new Map();
    for (const e of ctx.elements)
        if (lost.has(e.selector))
            rows.set(e.parent, [...(rows.get(e.parent) ?? []), e]);
    for (const [p, found] of rows) {
        const parent = ctx.byIndex.get(p);
        if (!parent)
            continue;
        for (let i = 0; i + 1 < found.length; i++) {
            const pair = [found[i], found[i + 1]];
            const [a, b] = pair.map((e) => clip(e.box, ctx.w, ctx.h));
            if (!a || !b || stdDev(ctx.curL, ctx.w, a) <= 8 || stdDev(ctx.curL, ctx.w, b) <= 8)
                continue;
            const all = union([a, b]);
            const beside = a.x + a.width <= b.x + 1 && Math.abs(a.y - b.y) <= 2;
            if (!beside && !(a.y + a.height <= b.y + 1 && Math.abs(a.x - b.x) <= 2))
                continue;
            const shows = (r, x, y) => [-1, 0, 1].some((d) => difference(ctx, r, x - r.x + (beside ? d : 0), y - r.y + (beside ? 0 : d)) <= SAME);
            if (!(beside ? shows(b, all.x, b.y) && shows(a, all.x + all.width - a.width, a.y) : shows(b, b.x, all.y) && shows(a, a.x, all.y + all.height - a.height)))
                continue;
            reportSwap(ctx, parent, [pair[0], pair[1]], [a, b]);
            i++;
        }
    }
}
/**
 * An element that was not found near its place, and whose picture is just where the design has
 * something this page lacks, is that something: it only stands elsewhere. Adding what is "missing"
 * would put a second one on the page.
 */
export function movedAway(ctx) {
    const holes = ctx.findings.filter((f) => f.category === "missing-element" && f.region && f.actual.startsWith("Empty area"));
    if (holes.length === 0)
        return;
    const bySelector = new Map(ctx.elements.map((e) => [e.selector, e]));
    const lost = ctx.findings.filter((f) => f.category === "unexpected-element" || (f.category === "content" && f.actual.includes("was not found in the reference")));
    for (const hole of holes) {
        const to = hole.region;
        const fits = lost.flatMap((f) => {
            const el = f.element ? bySelector.get(f.element) : undefined;
            const box = el && clip(el.box, ctx.w, ctx.h);
            if (!el || !box || !ctx.findings.includes(f) || Math.abs(box.width - to.width) > 4 || Math.abs(box.height - to.height) > 4)
                return [];
            // A plain patch looks like any other patch of its colour.
            if (stdDev(ctx.curL, ctx.w, box) <= 8)
                return [];
            for (let y = -3; y <= 3; y++)
                for (let x = -3; x <= 3; x++) {
                    const at = { x: to.x + x, y: to.y + y };
                    if (difference(ctx, box, at.x - box.x, at.y - box.y) <= 0.04)
                        return [{ el, box, at }];
                }
            return [];
        });
        if (fits.length !== 1)
            continue;
        const [{ el, box, at }] = fits;
        ctx.findings = ctx.findings.filter((f) => f !== hole);
        dropFindingsOn(ctx, new Set([el.index]));
        ctx.findings.push(make("position", el, undefined, {
            severity: "high",
            confidence: "medium",
            basis: "estimated",
            region: union([box, to]),
            expected: `top-left ≈ (${at.x}, ${at.y})`,
            actual: `top-left (${box.x}, ${box.y})`,
            suggestion: `Move ${el.selector} to about (${at.x}, ${at.y}): the design shows it there, not where it is now (check its alignment, float, order or position). It is not missing: do not add another one.`,
        }));
    }
}
