import { STRONG } from "./constants.js";
import { area, clip, union } from "./geometry.js";
import { dist, dominant, pixel, px, stdDev } from "./pixels.js";
import { scoreAt } from "./search.js";
import { fmt, make, SEV_RANK, severityForPx } from "./findings.js";
/** A selector without its trailing position: what siblings made by one rule have in common. */
export const base = (s) => s.replace(/:nth-of-type\(\d+\)$/, "");
/**
 * `group` (moved by (0, dy) together) is the tail of the children of `list`, and the children
 * before it did not move. In the reference, the strip of height |dy| where the first moved row
 * now starts holds a row that is missing here (dy > 0); here, the strip just above it holds an
 * extra row (dy < 0). An empty strip is a spacing change before the first moved row. Reports one
 * finding and returns true; returns false when the pattern does not apply.
 * With `axis` "x" the same holds for items side by side (a nav, a toolbar) moved by (dy, 0): the
 * slot is a column of width |dy| before the first moved item. Only a slot that holds an item (one
 * missing here, or extra here) is reported on that axis: an empty slot there is as likely a margin
 * of the content inside its box as a gap in the row, and is left to the position finding.
 */
export function listGap(ctx, list, group, ids, dy, axis = "y") {
    const { ref, cur, w, h, elements, byIndex, refL, curL, anchorsIn, ancestors, samePixels, flag, findings } = ctx;
    if (Math.abs(dy) < 8)
        return false;
    // The knob of a switch that is in place moved inside it, not with a list.
    if (group.some((a) => ancestors(a.el).some((e) => ctx.held.has(e.index))))
        return false;
    const X = axis === "x";
    const children = elements.filter((e) => e.parent === list.index);
    // Side by side, in document order from left to right (a row-reverse row is not read).
    if (X && children.some((c, i) => i > 0 && (c.box.x < children[i - 1].box.x + children[i - 1].box.width - 1 ||
        Math.min(c.box.y + c.box.height, children[0].box.y + children[0].box.height) - Math.max(c.box.y, children[0].box.y) <= 0))) {
        return false;
    }
    const rowOf = (el) => {
        let e = el;
        while (e && e.parent !== list.index)
            e = byIndex.get(e.parent);
        return e;
    };
    const rows = new Set();
    for (const a of group) {
        const r = rowOf(a.el);
        if (!r)
            return false;
        rows.add(r.index);
    }
    let k = children.findIndex((c) => rows.has(c.index));
    if (k < 0)
        return false;
    // An extra row whose own text is found nowhere can still hold a piece (a price, an icon) that
    // matched the same piece of the row before it, one row away: that piece "moved" with the rows
    // after it. The row itself is the extra one when the next row moved by exactly its pitch.
    if (dy < 0 && k + 1 < children.length && rows.has(children[k + 1].index)) {
        const c = children[k];
        const pitch = X ? children[k + 1].box.x - c.box.x : children[k + 1].box.y - c.box.y;
        const unfound = ctx.unmatched.some((u) => u.el === c || ancestors(u.el).includes(c));
        if (unfound && Math.abs(pitch + dy) <= 2)
            k++;
    }
    // The first row moved too: only a missing first row (dy > 0) is told apart from a moved list, by
    // the content the reference has where the first row starts now (see flatSlot below).
    if (k === 0 && dy < 0)
        return false;
    const prev = children[k - 1];
    // The row just before the moved ones was found in place, so it is not an extra row.
    const prevAnchors = prev ? anchorsIn(prev) : [];
    /** Part of `prev` matched nothing in the reference. */
    const prevUnfound = prev !== undefined && ctx.unmatched.some((u) => u.el === prev || ancestors(u.el).includes(prev));
    // An extra row can share a decoration with the row that was there (found in place), but its
    // own text is found nowhere.
    const prevStill = prevAnchors.length > 0 && prevAnchors.every((a) => a.dx === 0 && a.dy === 0) && !prevUnfound;
    // An extra first row: it matched nothing (bar a repeated decoration) and the rows after it moved
    // up by exactly its pitch.
    const extraFirst = k === 1 && dy < 0 && !prevStill && prevUnfound &&
        Math.abs(-dy - (X ? children[1].box.x - children[0].box.x : children[1].box.y - children[0].box.y)) <= 2;
    if (dy < 0 && k < 2 && !prevStill && !extraFirst)
        return false;
    // Everything located from the first moved row on moved together. A decoration repeated on every
    // row (check icon, bullet, avatar) matched in place, but it fits the reference one row away too.
    const repeats = (a) => a.dx === 0 && a.dy === 0 && !a.self && (scoreAt(curL, refL, w, h, a.ink, X ? dy : 0, X ? 0 : dy)?.score ?? 0) >= STRONG;
    if (!children.slice(k).every((c) => anchorsIn(c).every((a) => ids.has(a.el.index) || repeats(a))))
        return false;
    // ...and the rows before it stayed (an extra row just before it may match nothing).
    const still = children.slice(0, dy < 0 && !prevStill ? k - 1 : k).flatMap(anchorsIn);
    if ((still.length === 0 && k > 0 && !extraFirst) || still.some((a) => a.dx !== 0 || a.dy !== 0))
        return false;
    // An item that would be called extra, but that the design shows at another place, stands in
    // another order. Removing it would take away something the design has.
    if (dy < 0 && k > 0 && anchorsIn(children[k - 1]).some((a) => a.el === children[k - 1] && a.scale === 1 && (a.dx !== 0 || a.dy !== 0)))
        return false;
    const first = children[k];
    const fb = clip(first.box, w, h);
    if (!fb)
        return false;
    const slot = clip(X
        ? { x: dy > 0 ? fb.x : fb.x + dy, y: fb.y, width: Math.abs(dy), height: fb.height }
        : { x: fb.x, y: dy > 0 ? fb.y : fb.y + dy, width: fb.width, height: Math.abs(dy) }, w, h);
    if (!slot)
        return false;
    const flatSlot = stdDev(dy > 0 ? refL : curL, w, slot) <= 12;
    if (X && flatSlot)
        return false;
    if (k === 0) {
        // The whole list moved, with nothing in the reference where its first row starts now.
        if (flatSlot || children.length < 3)
            return false;
        // A missing first row starts below an unchanged strip; content that runs on into the slot from
        // above (a taller banner) is not a row of this list.
        const above = clip(X ? { x: fb.x - 3, y: fb.y, width: 3, height: fb.height } : { x: fb.x, y: fb.y - 3, width: fb.width, height: 3 }, w, h);
        if (!above || !samePixels(above))
            return false;
    }
    /**
     * A picture, a banner or another plain box before the moved rows that starts as it does in the
     * reference, and is only higher or lower there: the strip is a part of it, or of what follows it.
     */
    const resized = () => {
        if (X || !prev || prevStill || !prev.isLeaf || prev.text)
            return false;
        const pb = clip(prev.box, w, h);
        if (!pb || pb.height < 1.3 * Math.abs(dy) || pb.height < 24)
            return false;
        const line = (buf, y) => Array.from({ length: 24 }, (_, i) => pixel(buf, w, Math.round(pb.x + ((i + 0.5) * pb.width) / 24), y));
        const alike = (a, b) => a.filter((c, i) => dist(c, b[i]) <= 12).length >= 21;
        const end = pb.y + pb.height;
        const last = end + dy - 3;
        if (last < pb.y + 2 || end + Math.max(0, dy) + 2 >= h || pb.y < 2)
            return false;
        // Its first rows are the same, and above them both pages show something else.
        if (!alike(line(ref, pb.y + 2), line(cur, pb.y + 2)) || alike(line(ref, pb.y + 2), line(ref, pb.y - 2)))
            return false;
        // It ends |dy| px further up or down: its last rows are there, and the page around it after them.
        return alike(line(ref, last), line(cur, end - 3)) && !alike(line(ref, end + dy + 2), line(ref, last)) && alike(line(ref, end + dy + 2), line(cur, end + 2));
    };
    if (resized() && prev) {
        const pb = clip(prev.box, w, h) ?? slot;
        for (const a of group)
            flag(a.box, { ...a.box, y: a.box.y + dy });
        flag(union([pb, { ...pb, height: Math.max(1, Math.min(h - pb.y, pb.height + dy)) }]));
        ctx.unmatched = ctx.unmatched.filter((u) => u.el !== prev);
        findings.push(make("size", prev, "height", {
            severity: severityForPx(Math.abs(dy)),
            confidence: "medium",
            basis: "estimated",
            region: pb,
            expected: `height ≈ ${fmt(prev.box.height + dy)}`,
            actual: `height ${fmt(prev.box.height)}`,
            suggestion: `Make ${prev.selector} about ${Math.abs(dy)}px ${dy > 0 ? "taller" : "shorter"}; everything after it in ${list.selector} moved with it.`,
        }));
        return true;
    }
    // Content in the strip here, but the row before it is in place: not an extra row.
    if (!flatSlot && dy < 0 && prevStill)
        return false;
    /**
     * An empty strip can still belong to the row before: a header or banner that is taller in the
     * reference (its colour fills the strip there) or taller here (its box covers the strip).
     */
    const prevOwns = () => {
        if (!prev || !prevStill)
            return false;
        const pb = clip(prev.box, w, h);
        if (!pb)
            return false;
        if (dy < 0)
            return slot.y >= pb.y && slot.y + slot.height <= pb.y + pb.height + 1;
        const strip = clip({ x: slot.x, y: pb.y + pb.height - 5, width: slot.width, height: 3 }, w, h);
        const top = clip({ x: fb.x, y: fb.y, width: fb.width, height: Math.min(3, fb.height) }, w, h);
        if (!strip || !top || pb.y + pb.height > fb.y + 1)
            return false;
        const inSlot = dominant(ref, w, slot);
        const prevBottom = dominant(cur, w, strip);
        const gap = dominant(cur, w, top);
        // The strip has the colour of the row before (a near-white header on a white page counts:
        // rendered fills are exact, so a small but clear difference is enough).
        const sepFill = dist(prevBottom.color, gap.color);
        // What lies below it has its colour too: it has no fill that could reach further down.
        const under = clip({ x: slot.x, y: pb.y + pb.height + 1, width: slot.width, height: Math.min(3, fb.y - pb.y - pb.height - 2) }, w, h);
        const bare = !X && under !== null && under.height > 0 && dist(dominant(cur, w, under).color, prevBottom.color) <= 4;
        if (!bare &&
            inSlot.share >= 0.6 &&
            prevBottom.share >= 0.6 &&
            sepFill > 4 &&
            dist(inSlot.color, prevBottom.color) < Math.min(10, sepFill / 2)) {
            return true;
        }
        // A row before with the page's own colour and a bottom border (a white header with a rule
        // under it): the border sits |dy| lower in the reference, so the strip is inside that row.
        const row = (buf, y) => {
            const r = clip({ x: slot.x, y, width: slot.width, height: 1 }, w, h);
            return r ? dominant(buf, w, r) : null;
        };
        const line = row(cur, pb.y + pb.height - 1);
        const refLine = row(ref, pb.y + pb.height - 1 + dy);
        const refOld = row(ref, pb.y + pb.height - 1);
        return (line !== null &&
            refLine !== null &&
            refOld !== null &&
            line.share >= 0.6 &&
            refLine.share >= 0.6 &&
            dist(line.color, prevBottom.color) > 10 &&
            dist(refLine.color, line.color) < 10 &&
            dist(refOld.color, line.color) > 10);
    };
    const short = !X && dy > 0 && !flatSlot ? shortColumn(ctx, prev, slot) : undefined;
    for (const a of group)
        flag(a.box, X ? { ...a.box, x: a.box.x + dy } : { ...a.box, y: a.box.y + dy });
    flag(slot);
    const earlier = X ? "further left" : "higher";
    const later = X ? "further right" : "lower";
    const where = `(${slot.x}, ${slot.y}), ${slot.width}x${slot.height}px`;
    if (flatSlot && prevOwns()) {
        const pb = clip(prev.box, w, h) ?? slot;
        flag(pb);
        findings.push(make("spacing", prev, "padding-bottom", {
            severity: severityForPx(Math.abs(dy)),
            confidence: "medium",
            basis: "estimated",
            region: pb,
            expected: `${prev.selector} about ${Math.abs(dy)}px ${dy > 0 ? "taller" : "shorter"}`,
            actual: `height ${fmt(prev.box.height)}`,
            suggestion: `Make ${prev.selector} about ${Math.abs(dy)}px ${dy > 0 ? "taller" : "shorter"} (its padding-bottom or height); everything after it in ${list.selector} moved with it.`,
        }));
    }
    else if (flatSlot) {
        findings.push(make("spacing", first, "margin-top", {
            severity: severityForPx(Math.abs(dy)),
            confidence: "medium",
            basis: "estimated",
            region: fb,
            expected: `${Math.abs(dy)}px ${dy > 0 ? "more" : "less"} space before ${first.selector}`,
            actual: `top-left (${first.box.x}, ${first.box.y})`,
            suggestion: `${dy > 0 ? "Add" : "Remove"} about ${Math.abs(dy)}px of space before ${first.selector} in ${list.selector} (its margin-top or the list's gap); everything after it moved with it.`,
        }));
    }
    else if (short && prev) {
        findings.push(make("size", prev, "height", {
            severity: severityForPx(dy),
            confidence: "medium",
            basis: "estimated",
            region: union([clip(prev.box, w, h) ?? slot, slot]),
            expected: `height ≈ ${fmt(prev.box.height + dy)}`,
            actual: `height ${fmt(prev.box.height)}`,
            suggestion: `${prev.selector} is ${dy}px shorter than in the design: something may be missing inside it, in or below ${short.selector}. Check for a hidden or deleted element there, such as a picture. Do not add space after ${prev.selector}.`,
        }));
    }
    else if (dy > 0) {
        findings.push(make("missing-element", list, undefined, {
            severity: area(slot) >= 1000 ? "high" : "medium",
            confidence: "medium",
            basis: "estimated",
            region: slot,
            expected: `An item of about ${slot.width}x${slot.height}px before ${first.selector} (reference shows it at ${where})`,
            actual: `Missing; the items after it sit ${dy}px ${earlier}`,
            suggestion: `Add the missing item before ${first.selector} in ${list.selector} (reference shows it at ${where}). Check for a hidden or deleted element first.`,
        }));
    }
    else {
        const extra = children[k - 1];
        ctx.unmatched = ctx.unmatched.filter((u) => u.el !== extra && !ancestors(u.el).includes(extra));
        findings.push(make("unexpected-element", extra, undefined, {
            severity: "medium",
            confidence: "medium",
            basis: "estimated",
            region: slot,
            expected: `No item before ${first.selector} in the reference`,
            actual: `Extra item ${extra.selector} at ${where}; the items after it sit ${-dy}px ${later}`,
            suggestion: `Remove ${extra.selector} from ${list.selector}, or check that the reference really leaves it out.`,
        }));
    }
    // A box around the list that is taller or shorter by just this row (a card holding the list) was
    // measured as a height change in step 3: a side effect of this finding.
    if (!X) {
        for (const a of [list, ...ancestors(list)]) {
            const s = ctx.solved.get(a.index);
            if (!s || Math.abs(s.ref.height - s.cur.height - dy) > 2)
                continue;
            const cause = findings[findings.length - 1];
            if (cause.region && (cause.category === "missing-element" || cause.category === "unexpected-element")) {
                const bottom = Math.max(s.ref.y + s.ref.height, s.cur.y + s.cur.height);
                const y = bottom - Math.abs(dy);
                cause.region = union([cause.region, { ...s.cur, y, height: Math.abs(dy) }]);
                flag(cause.region);
            }
            for (let i = findings.length - 1; i >= 0; i--) {
                const f = findings[i];
                if (f.category === "size" && f.property === "height" && f.element === a.selector)
                    findings.splice(i, 1);
            }
        }
    }
    return true;
}
/**
 * The column of `block` that alone makes it taller in the reference: what the reference shows in
 * `strip`, just after the block, is drawn under that one column only, and already differs inside
 * the block, below the column's last content. Then the block is only shorter here because something
 * in that column is, and nothing is missing after it. An item that is really missing after the
 * block changes nothing inside it, or reaches outside the column.
 */
function shortColumn(ctx, block, strip) {
    const { ref, cur, w, h, elements, ancestors, changedShare } = ctx;
    if (!block)
        return undefined;
    // What is drawn behind the columns: the row just above the strip.
    const above = clip({ x: strip.x, y: strip.y - 3, width: strip.width, height: 3 }, w, h);
    if (!above)
        return undefined;
    const bg = dominant(cur, w, above).color;
    // From where to where something is drawn in the strip. A line across all of it (the block's own
    // bottom border) says nothing about a column; more than a few such rows are a filled band.
    let min = Infinity;
    let max = -Infinity;
    let rules = 0;
    for (let y = strip.y; y < strip.y + strip.height; y++) {
        const start = pixel(ref, w, strip.x, y);
        let first = -1;
        let last = -1;
        let across = true;
        for (let x = strip.x; x < strip.x + strip.width; x++) {
            const p = pixel(ref, w, x, y);
            if (across && dist(p, start) > 12)
                across = false;
            if (dist(p, bg) <= 24)
                continue;
            if (first < 0)
                first = x;
            last = x;
        }
        if (first < 0)
            continue;
        if (across) {
            if (++rules > 4)
                return undefined;
            continue;
        }
        min = Math.min(min, first);
        max = Math.max(max, last);
    }
    if (max < min)
        return undefined;
    const beside = (a, b) => (a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
    // The boxes that stand side by side at the end of the block: through wrappers, and past what is
    // stacked above them.
    const columns = (el) => {
        const kids = elements.filter((e) => e.parent === el.index);
        const side = kids.filter((k) => kids.some((o) => o !== k && beside(o.box, k.box)));
        if (side.length > 0 || kids.length === 0)
            return side;
        return columns(kids.reduce((a, b) => (b.box.y + b.box.height >= a.box.y + a.box.height ? b : a)));
    };
    // Between the end of the block and the strip an item after the block can begin, so it is not looked at.
    const bottom = Math.min(strip.y, Math.round(block.box.y + block.box.height));
    return columns(block).find((col) => {
        if (min < col.box.x - 2 || max >= col.box.x + col.box.width + 2)
            return false;
        const content = elements.filter((e) => (e.isLeaf || e.text) && (e === col || ancestors(e).includes(col)));
        const end = Math.round(Math.max(col.box.y, ...content.map((e) => e.box.y + e.box.height)));
        const band = clip({ x: col.box.x, y: end, width: col.box.width, height: bottom - end }, w, h);
        return band !== null && changedShare(band, 24) > 0.005;
    });
}
// 5a. Stacked rows (list items, table rows) whose offset grows by the same amount on every row:
// each row is taller (or further apart) in the reference. One finding on the rows' shared rule,
// instead of a move per row with a growing offset.
export function stackedRows(ctx, leftovers, consumed) {
    const { w, h, elements, byIndex, anchorsIn, flag, findings } = ctx;
    const parents = new Set();
    for (const a of leftovers) {
        parents.add(a.el.parent);
        const p = byIndex.get(a.el.parent);
        if (p)
            parents.add(p.parent);
    }
    const left = new Set(leftovers.map((a) => a.el.index));
    for (const p of parents) {
        const list = byIndex.get(p);
        if (!list)
            continue;
        const rows = elements.filter((e) => e.parent === p).sort((a, b) => a.box.y - b.box.y);
        if (rows.length < 2)
            continue;
        // Stacked one below the other, not side by side.
        if (rows.some((r, i) => i > 0 && r.box.y < rows[i - 1].box.y + rows[i - 1].box.height - 1))
            continue;
        let pts = [];
        /** Rows whose anchors disagree: one of them may have matched a neighbour row's identical text. */
        const odd = [];
        let ok = true;
        rows.forEach((r, k) => {
            const as = anchorsIn(r).filter((a) => a.scale === 1);
            if (as.length === 0)
                return;
            if (as.some((a) => consumed.has(a.el.index)))
                ok = false;
            const dy = as[0].dy;
            if (as.some((a) => Math.abs(a.dx) > 1 || Math.abs(a.dy - dy) > 1)) {
                odd.push({ k, as });
                return;
            }
            // A row explained elsewhere, or moved but not left over, is not part of this pattern.
            if (as.some((a) => Math.max(Math.abs(a.dx), Math.abs(a.dy)) >= 2 && !left.has(a.el.index)))
                ok = false;
            pts.push({ k, dy, as });
        });
        if (!ok || pts.length < 2)
            continue;
        // Disagreeing rows are only read with at least 3 agreeing ones to fit the step on.
        if (odd.length > 0 && pts.length < 3)
            continue;
        const fit = (qs) => {
            const n = qs.length;
            const mk = qs.reduce((s, q) => s + q.k, 0) / n;
            const md = qs.reduce((s, q) => s + q.dy, 0) / n;
            const sxx = qs.reduce((s, q) => s + (q.k - mk) ** 2, 0);
            const b = qs.reduce((s, q) => s + (q.k - mk) * (q.dy - md), 0) / sxx;
            return { a0: md - b * mk, b };
        };
        let { a0, b } = fit(pts);
        /** Rows after a run of same-kind rows; they moved by what the run adds up to. */
        let followers = [];
        let listRows = rows;
        if (Math.abs(b) < 2 || pts.some((q) => Math.abs(a0 + b * q.k - q.dy) > 1.2)) {
            // Not every row: a run of rows made by one rule (the fields of a form) followed by other
            // content (a note, a button). The run shows the growing offset; what comes after it moved by
            // the whole of it, and what comes before it stayed.
            if (odd.length > 0)
                continue;
            const kind = (k) => base(rows[k].selector);
            let found = false;
            for (let s = 0; s < pts.length && !found; s++) {
                let e = s;
                while (e + 1 < pts.length && pts[e + 1].k === pts[e].k + 1 && kind(pts[e + 1].k) === kind(pts[s].k))
                    e++;
                const run = pts.slice(s, e + 1);
                if (run.length < 3)
                    continue;
                const f = fit(run.map((q, i) => ({ ...q, k: i })));
                if (Math.abs(f.b) < 2 || run.some((q, i) => Math.abs(f.a0 + f.b * i - q.dy) > 1.2))
                    continue;
                const total = f.b * run.length;
                const before = pts.slice(0, s);
                const after = pts.slice(e + 1);
                if (before.some((q) => Math.abs(q.dy) > 1) || after.length === 0)
                    continue;
                if (after.some((q) => Math.abs(q.dy - total) > 1.5 && Math.abs(q.dy - total - f.a0) > 1.5))
                    continue;
                listRows = rows.slice(pts[s].k, pts[e].k + 1);
                followers = after;
                pts = run.map((q, i) => ({ ...q, k: i }));
                ({ a0, b } = f);
                found = true;
            }
            if (!found)
                continue;
        }
        if (odd.length > 0) {
            // Every anchor of a disagreeing row must fit the reference strongly at the predicted offset;
            // its own (wide) match locked onto the same text in another row.
            const extra = [];
            for (const o of odd) {
                const p = Math.round(a0 + b * o.k);
                const fits = o.as.every((a) => (scoreAt(ctx.curL, ctx.refL, w, h, a.self?.ink ?? a.ink, 0, p)?.score ?? 0) >= STRONG);
                if (!fits)
                    break;
                extra.push({ k: o.k, dy: p, as: o.as });
            }
            if (extra.length !== odd.length)
                continue;
            pts = [...pts, ...extra].sort((x, y) => x.k - y.k);
            ({ a0, b } = fit(pts));
        }
        const n = pts.length;
        if (pts.filter((q) => Math.abs(q.dy) >= 2).length < 2)
            continue;
        // Two rows always fit a line. Only the padding pattern is read from two: both rows made by one
        // rule, both moved in the same direction, the first by half the step (its own content shifted by
        // the padding above it) and the second by one and a half steps. A single row moved by its own
        // margin (the first stays) or a taller last row does not fit it.
        if (n === 2 &&
            (pts[0].k !== 0 || pts[1].k !== 1 || Math.abs(b) < 4 || Math.abs(a0 - b / 2) > 1 ||
                new Set(rows.map((r) => base(r.selector))).size !== 1 || Math.sign(pts[0].dy) !== Math.sign(pts[1].dy))) {
            continue;
        }
        for (const q of [...pts, ...followers])
            for (const a of q.as)
                consumed.add(a.el.index);
        // What follows the rows is drawn further down or up in the reference: that place is explained too.
        for (const q of followers)
            for (const a of q.as)
                flag(a.ink, a.refInk);
        // Content after the list (a total under the rows, a note) moved by what the rows add up to: n
        // steps when each row is taller, n - 1 when the gaps between them changed.
        const outer = byIndex.get(list.parent);
        if (outer && followers.length === 0) {
            const bottom = list.box.y + list.box.height;
            const total = b * pts.length;
            for (const a of anchorsIn(outer)) {
                if (consumed.has(a.el.index) || a.el.box.y < bottom - 1 || Math.abs(a.dx) > 1)
                    continue;
                if (Math.abs(a.dy - total) <= 1.5 || Math.abs(a.dy - (total - b)) <= 1.5) {
                    consumed.add(a.el.index);
                    flag(a.ink, a.refInk);
                }
            }
        }
        const step = Math.round(b);
        const bases = new Set(listRows.map((r) => base(r.selector)));
        const sel = bases.size === 1 ? [...bases][0] : `${list.selector} > *`;
        const rowEl = { ...listRows[0], selector: sel };
        const region = clip(union(listRows.map((r) => r.box)), w, h) ?? union(listRows.map((r) => r.box));
        flag(region, { ...region, height: region.height + Math.max(0, step * n) });
        // A changed gap contributes n - 1 steps to the enclosing height. A
        // per-row change contributes n. Require the measured outer edge too.
        const box = ctx.solved.get(list.index);
        const gaps = rows.slice(1).map((r, i) => r.box.y - rows[i].box.y - rows[i].box.height);
        if (box && n >= 3 && n === rows.length && Math.abs(a0) <= 1 && gaps[0] + step >= 0 &&
            gaps.every(g => Math.abs(g - gaps[0]) <= 1) &&
            Math.abs(box.ref.height - box.cur.height - (n - 1) * b) <= 1 &&
            Math.abs(box.ref.height - box.cur.height - n * b) > 1) {
            const extent = union([box.cur, box.ref]);
            flag(extent);
            for (let i = findings.length - 1; i >= 0; i--) {
                const f = findings[i];
                if (f.element === list.selector && f.category === "size" && f.property === "height")
                    findings.splice(i, 1);
            }
            findings.push(make("spacing", list, "gap", {
                severity: severityForPx(Math.abs(step * (n - 1))), confidence: "medium", basis: "estimated", region: extent,
                expected: `vertical gap ≈ ${fmt(gaps[0] + step)}`, actual: `vertical gap ${fmt(gaps[0])}`,
                suggestion: `Check row-gap or vertical margins in ${list.selector} (about ${fmt(gaps[0] + step)}). The ${n - 1} gaps account for its height and the row offsets.`,
            }));
            continue;
        }
        const padT = px(listRows[0].style.paddingTop);
        const padB = px(listRows[0].style.paddingBottom);
        const half = step / 2;
        // Where the extra space sits in each row: the first row's own offset tells. About half of the
        // step: split above and below the content (padding); none: after it; all of it: before it.
        const where = Math.abs(a0 - half) <= 1 && Math.abs(step) >= 2
            ? padT > 0 || padB > 0
                ? `padding-top ≈ ${fmt(Math.max(0, padT + half))} and padding-bottom ≈ ${fmt(Math.max(0, padB + half))} (now ${fmt(padT)} and ${fmt(padB)}), or the equivalent line-height or min-height`
                : `line-height or height about ${Math.abs(step)}px ${step > 0 ? "larger" : "smaller"} (or padding of about ${fmt(Math.abs(half))} above and below)`
            : Math.abs(a0) <= 1
                ? `about ${Math.abs(step)}px ${step > 0 ? "more" : "less"} space after each row (margin-bottom, or the list's gap)`
                : Math.abs(a0 - step) <= 1
                    ? `about ${Math.abs(step)}px ${step > 0 ? "more" : "less"} space before each row (margin-top, or the list's gap)`
                    : `about ${Math.abs(step)}px ${step > 0 ? "more" : "less"} height or spacing per row`;
        findings.push(make("spacing", rowEl, "row-spacing", {
            severity: severityForPx(Math.max(...pts.map((q) => Math.abs(q.dy)))),
            confidence: "medium",
            basis: "estimated",
            region,
            expected: `each row of ${list.selector} about ${Math.abs(step)}px ${step > 0 ? "taller" : "shorter"} (rows sit ${Math.abs(step)}px ${step > 0 ? "further apart" : "closer together"} per row)`,
            actual: `row offsets grow by ${Math.abs(step)}px per row, from ${pts[0].dy}px to ${pts[n - 1].dy}px`,
            suggestion: `Change the rows ${sel} in ${list.selector}: ${where}. One shared rule changed; do not move rows one by one.`,
        }));
    }
}
/**
 * The visible right edge of `e` (its border or fill against what is beside it, in the middle half
 * of its rows) sits `d` px further right in the reference, and not where it is here. With `lift` the
 * element is that much lower there.
 */
function edgeMoved(ctx, e, d, lift = 0) {
    const { ref, cur, w, h } = ctx;
    const b = clip(e.box, w, h);
    if (!b || d === 0 || b.height < 8)
        return false;
    const x = b.x + b.width - 1;
    const y0 = b.y + Math.floor(b.height / 4);
    const y1 = b.y + Math.ceil((b.height * 3) / 4);
    if (x + d < 0 || x + d >= w || x + 3 >= w || y0 + lift < 0 || y1 + lift > h)
        return false;
    /** Share of the rows where column xa of `pa` matches column xb of `pb`. */
    const same = (pa, xa, pb, xb) => {
        const da = pa === ref ? lift : 0;
        const db = pb === ref ? lift : 0;
        let n = 0;
        for (let y = y0; y < y1; y++)
            if (dist(pixel(pa, w, xa, y + da), pixel(pb, w, xb, y + db)) <= 10)
                n++;
        return n / Math.max(1, y1 - y0);
    };
    // A visible edge here: the edge column differs from the one just outside the box.
    if (same(cur, x, cur, x + 3) > 0.5)
        return false;
    return same(ref, x + d, cur, x) >= 0.9 && same(ref, x, cur, x) < 0.5;
}
/** A regular stride alone cannot distinguish a width change from a gap.
 * Check both colours across the actual boundary at its predicted location. */
export function rightEdgeAt(ctx, e, shift, left = false, lift = 0) {
    const b = clip(e.box, ctx.w, ctx.h);
    if (!b || b.height < 8 || b.y + lift < 0 || b.y + b.height + lift > ctx.h)
        return false;
    const x = left ? b.x : b.x + b.width;
    const r = x + shift;
    if (x < 1 || x >= ctx.w || r < 1 || r >= ctx.w)
        return false;
    let matches = 0;
    for (let k = 1; k <= 9; k++) {
        const y = b.y + Math.floor(k * b.height / 10);
        const inner = pixel(ctx.cur, ctx.w, x - 1, y);
        const outer = pixel(ctx.cur, ctx.w, x, y);
        if (dist(inner, outer) > 16 && dist(inner, pixel(ctx.ref, ctx.w, r - 1, y + lift)) <= 6 &&
            dist(outer, pixel(ctx.ref, ctx.w, r, y + lift)) <= 6)
            matches++;
    }
    return matches >= 6;
}
// 5a2. Items side by side (flex or grid columns) whose horizontal offset grows by the same amount
// from item to item: the gap between them changed. When the items share the row's width (the
// first starts at the parent's content edge and the last ends at the other), their widths change
// with it: n items and a gap change of g move item k by k*g/n. One finding on the parent instead
// of a move per item.
export function itemGaps(ctx, leftovers, consumed) {
    const { w, h, elements, byIndex, solved, anchorsIn, flag, findings } = ctx;
    const left = new Set(leftovers.map((a) => a.el.index));
    const childrenOf = new Map();
    for (const e of elements)
        childrenOf.set(e.parent, [...(childrenOf.get(e.parent) ?? []), e]);
    /** Horizontal shift of one item: of its measured box, or of everything located in it. */
    const shiftOf = (e) => {
        const s = solved.get(e.index);
        // Content already explained (a sidebar width change that reflowed the row) is not a gap.
        if (s)
            return anchorsIn(e).some((a) => consumed.has(a.el.index)) ? null : { dx: s.ref.x - s.cur.x, dy: s.ref.y - s.cur.y, as: anchorsIn(e) };
        const as = anchorsIn(e).filter((a) => a.scale === 1);
        if (as.length === 0)
            return null;
        const { dx, dy } = as[0];
        if (as.some((a) => Math.abs(a.dx - dx) > 1 || Math.abs(a.dy - dy) > 1 || consumed.has(a.el.index)))
            return null;
        // Moved, but already explained elsewhere (a padding change of the item itself).
        if (as.some((a) => Math.max(Math.abs(a.dx), Math.abs(a.dy)) >= 2 && !left.has(a.el.index)))
            return null;
        return { dx, dy, as };
    };
    /** The item's own box in the reference, when its edges were measured there. */
    const refBoxOf = (e) => {
        const s = solved.get(e.index);
        if (s) {
            return {
                x: e.box.x + s.ref.x - s.cur.x,
                y: e.box.y + s.ref.y - s.cur.y,
                width: e.box.width + s.ref.width - s.cur.width,
                height: e.box.height + s.ref.height - s.cur.height,
            };
        }
        const a = ctx.anchors.get(e.index);
        return a?.self && a.scale === 1 ? a.refBox : undefined;
    };
    /** The item's padding finding, and what its left and right sides differ by (reference minus current). */
    const sidePadding = (e) => {
        const at = findings.findIndex((x) => x.element === e.selector && x.property === "padding");
        if (at < 0)
            return null;
        const deltas = ["left", "right"].flatMap((side) => {
            const want = new RegExp(`\\b${side} ≈ (\\d+(?:\\.\\d+)?)px`).exec(findings[at].expected);
            const have = new RegExp(`\\b${side} (\\d+(?:\\.\\d+)?)px`).exec(findings[at].actual);
            return want && have ? [Number(want[1]) - Number(have[1])] : [];
        });
        return { at, deltas };
    };
    const total = (ds) => ds.reduce((s, v) => s + v, 0);
    /**
     * Items sized by their content (tags, chips, buttons) whose padding changed: each one pushes the
     * items after it along, so their offsets grow like those of a changed gap, but the space between
     * their boxes is the same in both images. The padding findings of the items are then the cause.
     * One side of one item may differ by a pixel or two only; what shows is how far the row moved, so
     * they are rated by that, as a gap would be.
     */
    const paddedItems = (rows, pts) => {
        const kids = rows.flat();
        const refs = kids.map(refBoxOf);
        if (refs.some((r) => r === undefined))
            return false;
        const refOf = new Map(kids.map((k, i) => [k.index, refs[i]]));
        const ref = (k) => refOf.get(k.index);
        const same = (a, b) => Math.abs(a - b) <= 1;
        const kept = rows.every((row, r) => {
            const above = rows[r - 1]?.[0];
            return (same(ref(row[0]).x, row[0].box.x) &&
                // The rows are as far apart as before (one row: it did not move).
                (above
                    ? same(ref(row[0]).y - ref(above).y - ref(above).height, row[0].box.y - above.box.y - above.box.height)
                    : same(ref(row[0]).y, row[0].box.y)) &&
                row.every((k, i) => {
                    const prev = row[i - 1];
                    return (same(ref(k).y - ref(row[0]).y, k.box.y - row[0].box.y) &&
                        (!prev || same(ref(k).x - ref(prev).x - ref(prev).width, k.box.x - prev.box.x - prev.box.width)));
                }));
        });
        if (!kept)
            return false;
        const grew = kids.map((k) => ref(k).width - k.box.width);
        const moved = Math.max(...pts.map((q) => Math.max(Math.abs(q.dx), Math.abs(q.dy))));
        if (moved < 2)
            return false;
        const pads = kids.map(sidePadding);
        if (!pads.every((f, i) => f !== null && f.deltas.length > 0 && total(f.deltas) !== 0 && same(total(f.deltas), grew[i])))
            return false;
        const severity = severityForPx(Math.max(moved, ...grew.map(Math.abs)));
        for (const f of pads) {
            const at = f.at;
            if (SEV_RANK[severity] < SEV_RANK[findings[at].severity])
                findings[at] = { ...findings[at], severity };
        }
        for (const q of pts)
            for (const a of q.as)
                consumed.add(a.el.index);
        for (const k of kids)
            flag(k.box, ref(k));
        return true;
    };
    for (const [p, kids0] of childrenOf) {
        const parent = byIndex.get(p);
        if (!parent || kids0.length < 2)
            continue;
        // One row, or a wrapped grid (same-size items in several rows that start at the same x): the
        // column of an item is its place in its own row, and every row must show the same pattern.
        const byRow = [...kids0].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
        const rowsOf = [];
        for (const k of byRow) {
            const row = rowsOf[rowsOf.length - 1];
            if (row && Math.abs(k.box.y - row[0].box.y) <= 2)
                row.push(k);
            else
                rowsOf.push([k]);
        }
        for (const row of rowsOf)
            row.sort((a, b) => a.box.x - b.box.x);
        if (rowsOf.some((row) => row.some((k, i) => i > 0 && k.box.x < row[i - 1].box.x + row[i - 1].box.width - 1)))
            continue;
        const wrapped = rowsOf.length > 1;
        const aligned = rowsOf.every((row) => row.length <= rowsOf[0].length && row.every((k, i) => Math.abs(k.box.x - rowsOf[0][i].box.x) <= 1 && Math.abs(k.box.width - rowsOf[0][i].box.width) <= 1));
        // Items of their own widths that wrap (tags, chips) line up in no columns. Their place in the
        // row still steps by the gap change, but a step also comes from each item getting wider (its
        // padding): so they are read only when no measured item changed width.
        const ownWidths = !aligned && kids0.every((k) => {
            const r = refBoxOf(k);
            return !r || Math.abs(r.width - k.box.width) <= 1;
        });
        if (wrapped && rowsOf[0].length < 2)
            continue;
        const kids = rowsOf.flat();
        /** Column of each item: its place in its own row. */
        const col = rowsOf.flatMap((row) => row.map((_, i) => i));
        const perRow = rowsOf[0].length;
        const pts = kids.map(shiftOf);
        if (pts.some((q) => q === null))
            continue;
        if (paddedItems(rowsOf, pts))
            continue;
        if (wrapped && !aligned && !ownWidths)
            continue;
        const raw = pts.map((q) => q.dy);
        // The row as a whole can have moved as well (a larger heading above it). That is another change:
        // it is taken out first, or it would hide the gap.
        const slack = wrapped ? 4 : 1;
        const lift = raw.every((v) => Math.abs(v) <= slack) ? 0 : raw.slice(0, rowsOf[0].length).sort((a, b) => a - b)[Math.floor(rowsOf[0].length / 2)];
        const dys = raw.map((v) => v - lift);
        /** Row of each item. */
        const rowIdx = rowsOf.flatMap((row, r) => row.map(() => r));
        const level = dys.every((v) => Math.abs(v) <= slack);
        if (!level && !wrapped)
            continue;
        const dxs = pts.map((q) => q.dx);
        const n = kids.length;
        const mk = col.reduce((s, v) => s + v, 0) / n;
        const md = dxs.reduce((s, v) => s + v, 0) / n;
        const b = dxs.reduce((s, v, k) => s + (col[k] - mk) * (v - md), 0) / col.reduce((s, v) => s + (v - mk) ** 2, 0);
        const a0 = md - b * mk;
        // A row is only read when its first or last item kept its place across, or the row is centred:
        // offsets that start anywhere else come from the box around it (its padding, its width).
        const centred = Math.abs(a0 + (b * (perRow - 1)) / 2) <= 1 && (!parent.layout || /center|space-around|space-evenly/.test(parent.layout.justifyContent) || !/flex|grid/.test(parent.layout.display));
        if (Math.abs(a0) > 1 && Math.abs(a0 + b * (perRow - 1)) > 1 && !(centred && !wrapped))
            continue;
        // (Two items: the first stays and the second moves; the widths are checked below.)
        if (Math.abs(b) < 2 || dxs.filter((v) => Math.abs(v) >= 2).length < Math.min(2, n - 1))
            continue;
        // Every step between neighbours is about the same: a single item that moved is not a gap.
        if (dxs.some((v, k) => Math.abs(a0 + b * col[k] - v) > 1) || dxs.some((v, k) => col[k] > 0 && Math.abs(v - dxs[k - 1] - b) > 1.5))
            continue;
        const border = px(parent.style.borderTopWidth);
        const contentL = parent.box.x + border + px(parent.style.paddingLeft);
        const contentR = parent.box.x + parent.box.width - border - px(parent.style.paddingRight);
        const last = kids[perRow - 1];
        const stretched = Math.abs(a0) <= 1 && Math.abs(kids[0].box.x - contentL) <= 1 && Math.abs(last.box.x + last.box.width - contentR) <= 1;
        const step = Math.round(b);
        const sharedWidth = Math.abs(a0) <= 1 && kids[0].box.width + step > 0 &&
            kids.every((k, i) => Math.abs(k.box.width - kids[0].box.width) <= 1 &&
                rightEdgeAt(ctx, k, Math.round(dxs[i] + b), false, lift));
        const dGap = Math.round(stretched ? perRow * b : b);
        const dW = stretched ? Math.round(-((perRow - 1) * b)) : 0;
        if (dGap === 0)
            continue;
        // `gap` on a grid that wraps sets the space between its rows too: each row then sits one more
        // gap change further down. Rows that moved any other way are not explained by a gap.
        const rowsToo = wrapped && !level && dys.every((v, k) => Math.abs(v - rowIdx[k] * dGap) <= 1.5);
        if (!level && !rowsToo)
            continue;
        // Two items always fit a line, and the second moved by its own margin looks the same. Only
        // items that share the row's width are read from two, and only when both measured boxes changed
        // width by the share of the gap (the first item's right edge moved too, not just the second).
        if (n === 2 && !sharedWidth) {
            if (!stretched)
                continue;
            const s0 = solved.get(kids[0].index);
            const ok = s0 ? Math.abs(s0.ref.width - s0.cur.width - dW) <= 1 : edgeMoved(ctx, kids[0], dW, lift);
            if (!ok)
                continue;
        }
        const gaps = kids.flatMap((k, i) => (col[i] > 0 ? [k.box.x - (kids[i - 1].box.x + kids[i - 1].box.width)] : []));
        const curGap = gaps.every((g) => Math.abs(g - gaps[0]) <= 1) ? gaps[0] : null;
        for (const q of pts)
            for (const a of q.as)
                consumed.add(a.el.index);
        // A measured item's own position finding (step 3) is replaced by this one.
        const sels = new Set(kids.map((k) => k.selector));
        for (let i = findings.length - 1; i >= 0; i--) {
            if (findings[i].category === "position" && sels.has(findings[i].element ?? ""))
                findings.splice(i, 1);
        }
        const region = clip(union(kids.map((k) => k.box)), w, h) ?? union(kids.map((k) => k.box));
        if (Math.abs(lift) >= 2) {
            // What moved the whole row is said on its own, unless the row's box already has it.
            if (!findings.some((f) => f.category === "position" && f.element === parent.selector)) {
                findings.push(make("position", parent, undefined, {
                    severity: severityForPx(Math.abs(lift)), confidence: "medium", basis: "estimated", region: clip(parent.box, w, h) ?? region,
                    expected: `top-left ≈ (${parent.box.x}, ${parent.box.y + lift})`, actual: `top-left (${parent.box.x}, ${parent.box.y})`,
                    suggestion: `Move ${parent.selector} ${Math.abs(lift)}px ${lift > 0 ? "down" : "up"} (check its margin or what is above it). The space between its items is a separate change.`,
                }));
            }
            flag(region, { ...region, y: region.y + lift });
        }
        if (sharedWidth) {
            const width = kids[0].box.width;
            const extent = { ...region, width: Math.min(w - region.x, region.width + Math.max(0, Math.round(perRow * b))) };
            // Each item already has a side-padding finding that accounts for the step (a box sized by its
            // content is wider by its padding): the padding is the cause, the widths and the shifts of
            // the later items follow from it. One measurable side stands for both when twice it fits.
            const byPadding = kids.every((k) => {
                const deltas = sidePadding(k)?.deltas ?? [];
                const sum = total(deltas);
                return deltas.length > 0 && (Math.abs(step - sum) <= 2 || (deltas.length === 1 && Math.abs(step - 2 * sum) <= 2));
            });
            if (byPadding) {
                flag(extent);
                continue;
            }
            for (let i = findings.length - 1; i >= 0; i--) {
                const f = findings[i];
                if (!sels.has(f.element ?? ""))
                    continue;
                if ((f.category === "size" && f.expected === `width ≈ ${fmt(width + step)}`) ||
                    (f.property === "padding" && /^padding right ≈ \d+px$/.test(f.expected)))
                    findings.splice(i, 1);
            }
            flag(extent);
            findings.push(make("size", kids[0], "width", {
                severity: severityForPx(Math.abs(step) * perRow), confidence: "medium", basis: "estimated", region: extent,
                expected: `width ≈ ${fmt(width + step)}`, actual: `width ${fmt(width)}`,
                suggestion: `Check the shared width of the ${n} ${wrapped ? "items" : "columns"} in ${parent.selector} (about ${fmt(width + step)} each). Their edges account for the shifts of later columns. Keep the gaps unchanged.`,
            }));
            continue;
        }
        // Wrapped rows that sit further apart make the box taller: what is below it, in its column,
        // moved down by the gap change of every row break and follows from it.
        if (rowsToo) {
            const drop = (rowsOf.length - 1) * dGap;
            const outer = byIndex.get(parent.parent);
            for (const a of outer ? anchorsIn(outer) : [...ctx.anchors.values()]) {
                if (a.scale !== 1 || a.el.box.y < parent.box.y + parent.box.height - 1 || Math.abs(a.dy - drop - lift) > 1 || Math.abs(a.dx) > 1)
                    continue;
                if (a.el.box.x >= parent.box.x + parent.box.width || a.el.box.x + a.el.box.width <= parent.box.x)
                    continue;
                ctx.explained.add(a.el.index);
                consumed.add(a.el.index);
                flag(a.ink, a.refInk);
                // Its move may have been reported already (step 3): the gap replaces that finding.
                for (let i = findings.length - 1; i >= 0; i--) {
                    if (findings[i].category === "position" && findings[i].element === a.el.selector)
                        findings.splice(i, 1);
                }
            }
        }
        flag(region, {
            x: region.x + Math.min(0, ...dxs),
            y: region.y + Math.min(0, ...raw),
            width: region.width + Math.max(0, ...dxs) - Math.min(0, ...dxs),
            height: region.height + Math.max(0, ...raw) - Math.min(0, ...raw),
        });
        const more = dGap > 0 ? "more" : "less";
        const widthNote = dW !== 0 ? `; each item about ${Math.abs(dW)}px ${dW < 0 ? "narrower" : "wider"} as a result, since they share the row's width` : "";
        findings.push(make("spacing", parent, "gap", {
            severity: severityForPx(Math.max(...dxs.map((v) => Math.abs(v)), Math.abs(dGap))),
            confidence: "medium",
            basis: "estimated",
            region,
            expected: curGap !== null
                ? `horizontal gap between the items ≈ ${fmt(Math.max(0, curGap + dGap))}${widthNote}`
                : `about ${Math.abs(dGap)}px ${more} space between the items${widthNote}`,
            actual: `${curGap !== null ? `gap ${fmt(curGap)} (measured between the item boxes); ` : ""}item offsets grow by about ${Math.round(b)}px per item, from ${dxs[0]}px to ${dxs[n - 1]}px`,
            suggestion: `Change the horizontal space between the children of ${parent.selector} by about ${dGap > 0 ? "+" : ""}${dGap}px (its column-gap or gap, or the items' horizontal margins)${dW !== 0 ? "; their widths follow from it" : ""}.${rowsToo ? ` Its rows sit ${Math.abs(dGap)}px ${dGap > 0 ? "further apart" : "closer together"} as well, so it is most likely gap, which sets both.` : ""} One shared rule changed; do not move or resize the items one by one.`,
        }));
    }
}
