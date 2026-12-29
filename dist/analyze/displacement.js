import { STRONG } from "./constants.js";
import { area, clip, inset, overlap, union } from "./geometry.js";
import { dist, dominant, foreign, inkBox, matchFraction, parseCssColor, pixel, px, toHex } from "./pixels.js";
import { gapContent, ringColor } from "./containers.js";
import { describeShift, fmt, make, severityForPx } from "./findings.js";
import { base, itemGaps, listGap, stackedRows } from "./rows.js";
import { scoreAt } from "./search.js";
/**
 * A move shows as differing pixels along the edges it moves: the strips of the content that it
 * covers here and did not cover there. An image or gradient whose match was pulled sideways by
 * something else (corners clipped by a different border-radius of an overflow:hidden parent; a
 * smooth gradient fits many offsets) has (almost) no difference along those edges, so it did not
 * move. Text is not checked: thin glyph strips are too sparse to tell.
 * Pixels in the corner squares of a rounded box around it (the element or a clipping ancestor;
 * max(16, 2 * radius) wide, as for the corner findings) are left out: a larger radius here clips
 * more of the content there, which differs only at the corners, and the match is then pulled
 * sideways. A real move also differs along the edges between the corners.
 */
function edgesChanged(ctx, a) {
    const { w, h, diffMask, ancestors } = ctx;
    if (a.el.text || a.self)
        return true;
    const r = a.ink;
    const corners = [];
    for (const e of [a.el, ...ancestors(a.el)]) {
        const rad = px(e.style.borderTopLeftRadius);
        if (rad <= 0)
            continue;
        const s = Math.max(16, 2 * rad);
        const b = e.box;
        for (const [cx, cy] of [[b.x, b.y], [b.x + b.width - s, b.y], [b.x, b.y + b.height - s], [b.x + b.width - s, b.y + b.height - s]]) {
            corners.push({ x: cx, y: cy, width: s, height: s });
        }
    }
    const inCorner = (x, y) => corners.some((c) => x >= c.x && x < c.x + c.width && y >= c.y && y < c.y + c.height);
    const sx = Math.min(Math.abs(a.dx), r.width);
    const sy = Math.min(Math.abs(a.dy), r.height);
    const strips = [
        sy > 0 ? { x: r.x, y: r.y, width: r.width, height: sy } : null,
        sy > 0 ? { x: r.x, y: r.y + r.height - sy, width: r.width, height: sy } : null,
        sx > 0 ? { x: r.x, y: r.y, width: sx, height: r.height } : null,
        sx > 0 ? { x: r.x + r.width - sx, y: r.y, width: sx, height: r.height } : null,
    ];
    let n = 0;
    let d = 0;
    for (const s0 of strips) {
        const s = s0 ? clip(s0, w, h) : null;
        if (!s)
            continue;
        for (let y = s.y; y < s.y + s.height; y++) {
            for (let x = s.x; x < s.x + s.width; x++) {
                if (corners.length > 0 && inCorner(x, y))
                    continue;
                n++;
                if (diffMask[y * w + x])
                    d++;
            }
        }
    }
    if (n === 0 && corners.length > 0) {
        // Every edge pixel is in a corner square (a short band along a rounded top edge): moved only if
        // the content differs somewhere outside the corners.
        const ri = clip(r, w, h);
        if (!ri)
            return true;
        let m = 0;
        let dd = 0;
        for (let y = ri.y; y < ri.y + ri.height; y++) {
            for (let x = ri.x; x < ri.x + ri.width; x++) {
                if (inCorner(x, y))
                    continue;
                m++;
                if (diffMask[y * w + x])
                    dd++;
            }
        }
        return m === 0 || dd >= Math.max(4, m * 0.01);
    }
    return n === 0 || d >= n * 0.25;
}
/**
 * True when the visible edge of `box` (border, gradient, shadow or a background that could not be
 * measured) sits at the same pixels in both images on the sides a shift by (dx, dy) would move:
 * the container stayed put and only its content moved. A strip straddling the edge is used; a
 * strip with nothing in it but the surrounding colour (a transparent wrapper) says nothing.
 * Only the half of the top and left edges next to the top-left corner is used (a padding change
 * moves the bottom and, for shrink-to-fit boxes, the right edge), and only edges inside the canvas
 * (a box cut off by the viewport has no visible edge there).
 * The outer half of a strip is only used when no other element (a banner or cover image just
 * above or beside the container) is there: that element's pixels are not the container's edge,
 * and a taller banner in the reference would otherwise read as more padding in the container.
 */
function edgeHeld(ctx, container, box, dx, dy) {
    const { ref, cur, w, h, elements, ancestors } = ctx;
    const full = container.box;
    const outside = ringColor(cur, w, h, box, 4, 3);
    if (!outside)
        return false;
    const related = new Set([container.index, ...ancestors(container).map((e) => e.index)]);
    const foreignAt = (r) => elements.some((e) => !related.has(e.index) && !ancestors(e).includes(container) && overlap(e.box, r) > 0);
    const strips = [];
    if (dy !== 0 && full.y >= 0) {
        const outer = { x: full.x, y: full.y - 3, width: Math.ceil(full.width / 2), height: 3 };
        if (foreignAt(outer)) {
            if (fillBeyond(ctx, outer, { ...outer, y: full.y }, "top") !== null)
                return false;
            strips.push({ ...outer, y: full.y });
        }
        else
            strips.push({ ...outer, height: 6 });
    }
    if (dx !== 0 && full.x >= 0) {
        const outer = { x: full.x - 3, y: full.y, width: 3, height: Math.ceil(full.height / 2) };
        if (foreignAt(outer)) {
            if (fillBeyond(ctx, outer, { ...outer, x: full.x }, "left") !== null)
                return false;
            strips.push({ ...outer, x: full.x });
        }
        else
            strips.push({ ...outer, width: 6 });
    }
    let seen = false;
    for (const s0 of strips) {
        const s = clip(s0, w, h);
        if (!s)
            continue;
        let edge = 0;
        let same = 0;
        for (let y = s.y; y < s.y + s.height; y++) {
            for (let x = s.x; x < s.x + s.width; x++) {
                const p = pixel(cur, w, x, y);
                if (dist(p, outside) <= 8)
                    continue;
                edge++;
                if (dist(p, pixel(ref, w, x, y)) <= 10)
                    same++;
            }
        }
        if (edge < Math.max(8, Math.max(s.width, s.height) * 0.5))
            continue;
        if (same < edge * 0.9)
            return false;
        seen = true;
    }
    return seen;
}
/**
 * How many px further right the visible right edge of `s` sits in the reference than here, or
 * null when it cannot be read. Only a box with a uniform fill along that edge (a sidebar or a
 * coloured panel) against a different colour beside it qualifies: the fill is followed in the
 * middle half of its rows, up to `reach` px either way. A gradient, an image or a fill that
 * matches its surroundings gives null.
 */
export function rightEdgeShift(ctx, s, reach) {
    const { ref, cur, w, h } = ctx;
    const b = clip(s.box, w, h);
    if (!b || b.width < reach + 8 || b.height < 8)
        return null;
    const R = b.x + b.width;
    if (R + reach + 2 > w)
        return null;
    const y0 = b.y + Math.floor(b.height / 4);
    const y1 = b.y + Math.ceil((b.height * 3) / 4);
    const inside = clip({ x: R - reach - 4, y: y0, width: reach + 4, height: y1 - y0 }, w, h);
    if (!inside)
        return null;
    const fill = dominant(cur, w, inside);
    if (fill.share < 0.95)
        return null;
    const colShare = (buf, x) => {
        let n = 0;
        for (let y = y0; y < y1; y++)
            if (dist(pixel(buf, w, x, y), fill.color) <= 12)
                n++;
        return n / Math.max(1, y1 - y0);
    };
    // A visible edge here, and the same fill well inside it in the reference.
    if (colShare(cur, R) > 0.2 || colShare(ref, R - reach - 4) < 0.95)
        return null;
    for (let x = R - reach - 3; x <= R + reach + 1; x++)
        if (colShare(ref, x) < 0.5)
            return x - R;
    return null;
}
/**
 * Step 5 (before the row and gap patterns): a filled box (a sidebar or panel) whose right edge sits
 * elsewhere in the reference, next to a block in the same row whose content reflowed with it. The
 * block's leading content moved by the full edge shift `D`; content further in moved by part of it
 * (columns of a grid or flex row in a fluid block share the width that is left, so item k moves by
 * less) and never the other way. One width finding on the box replaces a move of the content, a
 * gap change of the items in the block and their own position or width findings. Stretched images
 * and drawings in the block that matched nothing are side effects too.
 */
function sidebarWidth(ctx, consumed) {
    const { w, h, elements, findings, anchorsIn, ancestors, flag, byIndex } = ctx;
    const filled = (e) => {
        const bg = parseCssColor(e.style.backgroundColor);
        return bg !== null && bg.alpha > 0.95;
    };
    const done = new Set();
    for (const s of elements) {
        if (!filled(s) || done.has(s.parent))
            continue;
        // The block right after it in the same row.
        const sR = s.box.x + s.box.width;
        const blk = elements
            .filter((e) => e.parent === s.parent &&
            e.index !== s.index &&
            !e.isLeaf &&
            e.box.x >= sR - 1 &&
            e.box.x - sR <= 4 &&
            Math.min(e.box.y + e.box.height, s.box.y + s.box.height) - Math.max(e.box.y, s.box.y) > Math.min(e.box.height, s.box.height) * 0.5)
            .sort((a, b) => a.box.x - b.box.x)[0];
        // A block narrower than the box is more likely the one with a set width (a right sidebar): left
        // to the shared-displacement step, which tells the two apart.
        if (!blk || blk.box.width < s.box.width)
            continue;
        // The block ends at its parent's right content edge (it fills the rest of the row).
        const parent = byIndex.get(blk.parent);
        if (parent) {
            const pRight = parent.box.x + parent.box.width - px(parent.style.borderTopWidth) - px(parent.style.paddingRight);
            if (Math.abs(blk.box.x + blk.box.width - Math.min(pRight, w)) > 2)
                continue;
        }
        const as = anchorsIn(blk).filter((a) => a.scale === 1);
        if (as.length < 2)
            continue;
        const minX = Math.min(...as.map((a) => a.ink.x));
        const lead = as.filter((a) => a.ink.x <= minX + 2);
        const D = lead[0].dx;
        if (Math.abs(D) < 3 || !lead.every((a) => a.dx === D && Math.abs(a.dy) <= 1))
            continue;
        const lo = Math.min(0, D) - 1;
        const hi = Math.max(0, D) + 1;
        if (!as.every((a) => a.dx >= lo && a.dx <= hi && Math.abs(a.dy) <= 1))
            continue;
        // Something moved by less than D: otherwise this is a plain move of the whole block (handled
        // by the shared-displacement step, which also names the sidebar).
        if (as.every((a) => a.dx === D))
            continue;
        const shift = rightEdgeShift(ctx, s, Math.abs(D) + 4);
        if (shift === null || Math.sign(shift) !== Math.sign(D) || Math.abs(shift - D) > 1)
            continue;
        done.add(s.parent);
        for (const a of as)
            consumed.add(a.el.index);
        // Findings already made about the reflowed content (a measured tile's move or width) are its
        // side effects.
        const inBlk = new Set(elements.filter((e) => e === blk || ancestors(e).includes(blk)).map((e) => e.selector));
        for (let i = findings.length - 1; i >= 0; i--) {
            const f = findings[i];
            if (!inBlk.has(f.element ?? ""))
                continue;
            // A width that changed by more than the box did, or the other way, is a change of its own.
            const wide = /width ≈ (\d+(?:\.\d+)?)px/.exec(f.expected);
            const now = /width (\d+(?:\.\d+)?)px/.exec(f.actual);
            const grew = wide && now ? Number(wide[1]) - Number(now[1]) : 0;
            if (grew * Math.sign(D) > 2 || Math.abs(grew) > Math.abs(D) + 2)
                continue;
            if (f.category === "position" || (f.category === "size" && /width/.test(f.property ?? "")))
                findings.splice(i, 1);
        }
        // Images and drawings that stretched with the block match nothing in the reference.
        ctx.unmatched = ctx.unmatched.filter((u) => {
            if (u.el.text || !(u.el === blk || ancestors(u.el).includes(blk)))
                return true;
            flag(u.box);
            return false;
        });
        const sb = clip(s.box, w, h) ?? s.box;
        const strip = { x: sb.x + sb.width + Math.min(0, D), y: sb.y, width: Math.abs(D), height: sb.height };
        const region = union([sb, strip]);
        flag(region);
        // Everything in the block reflowed (edges of resized tiles and stretched drawings differ all
        // over it), so its differences are side effects of this finding.
        const bb = clip(blk.box, w, h);
        if (bb)
            flag(bb, clip({ ...bb, x: bb.x + D, width: bb.width - D }, w, h) ?? bb);
        for (const a of as)
            flag(a.box, { ...a.box, x: a.box.x + a.dx });
        const n = Math.abs(D);
        findings.push(make("size", s, "width", {
            severity: severityForPx(n),
            confidence: Math.min(...lead.map((a) => a.score)) >= STRONG ? "high" : "medium",
            basis: "estimated",
            region,
            expected: `width ≈ ${fmt(s.box.width + D)} (its right edge sits ${n}px further ${D > 0 ? "right" : "left"} in the reference)`,
            actual: `width ${fmt(s.box.width)}`,
            suggestion: `Make ${s.selector} about ${n}px ${D > 0 ? "wider" : "narrower"} (its width, flex-basis, min-width or padding). ${blk.selector} next to it fills the rest of the row: its content moved and its columns changed width only because of this; do not move or resize them.`,
        }));
    }
}
/**
 * A block of centred text (several lines) "moved" sideways only because it wraps differently: its
 * lines are wider (or narrower) in the reference around the same centre, so the box that holds
 * it is wider there (a max-width or width of a centred column). Its weak match lands at one side of
 * the wider text. Names the width of the nearest ancestor narrower than its parent (the
 * constrained box) instead of moving the text. True when reported.
 */
function centredWidth(ctx, a, dx) {
    const { ref, cur, w, h, byIndex, ancestors, flag, findings } = ctx;
    const el = a.el;
    const lh = px(el.style.lineHeight) || px(el.style.fontSize) * 1.2;
    if (!el.text || lh <= 0 || el.box.height < 1.8 * lh || Math.abs(dx) < 4)
        return false;
    // The constrained box: the nearest ancestor narrower than its parent and centred in it.
    // A top-level box is centred in the page (the body and html are not captured).
    const outer = (e) => byIndex.get(e.parent)?.box ?? { x: 0, y: 0, width: w, height: h };
    const box = ancestors(el).find((e) => {
        const pb = outer(e);
        if (e.box.width >= pb.width - 8)
            return false;
        const l = e.box.x - pb.x;
        const r = pb.x + pb.width - (e.box.x + e.box.width);
        return Math.abs(l - r) <= 2;
    });
    if (!box)
        return false;
    const pb = outer(box);
    // The ink of the text's rows, across the whole parent, in both images.
    const band = clip({ x: pb.x, y: el.box.y, width: pb.width, height: el.box.height }, w, h);
    if (!band)
        return false;
    const ic = inkBox(cur, w, band);
    const ir = inkBox(ref, w, band);
    if (!ic || !ir)
        return false;
    const dW = ir.width - ic.width;
    const centre = (r) => r.x + r.width / 2;
    // Wider or narrower by at least the offset on each side, about the same centre, and the text
    // fills its box here (within a ragged line).
    if (Math.abs(dW) < 2 * Math.abs(dx) - 8 || Math.abs(centre(ir) - centre(ic)) > 6)
        return false;
    if (Math.abs(ir.y - ic.y) > 3)
        return false;
    if (ic.width < box.box.width * 0.8)
        return false;
    const expected = Math.round(box.box.width + dW);
    const region = clip(union([box.box, { ...ir, height: ir.height }]), w, h) ?? box.box;
    flag(region, ir);
    findings.push(make("size", box, "width", {
        severity: severityForPx(Math.abs(dW)),
        confidence: "medium",
        basis: "estimated",
        region,
        expected: `width (or max-width) ≈ ${fmt(expected)}: the centred text in it is about ${Math.abs(dW)}px ${dW > 0 ? "wider" : "narrower"} in the reference and wraps differently`,
        actual: `width ${fmt(box.box.width)}`,
        suggestion: `Make ${box.selector} about ${Math.abs(dW)}px ${dW > 0 ? "wider" : "narrower"} (its width or max-width; it is centred, so both sides move). ${el.selector} inside it wraps differently only because of this; do not move it.`,
    }));
    return true;
}
/**
 * Measured containers (step 3) that are all the children of one parent and all moved by the same
 * offset along one axis moved as one block: a row before the parent (a heading with a larger
 * margin) or a missing row explains them. Their own move findings are replaced by one listGap
 * finding on the parent's parent.
 */
function mergeContainerMoves(ctx, consumed) {
    const { elements, byIndex, anchorsIn, findings } = ctx;
    // Boxes in several parents (a row of cards and the panel under it) that all moved down or up by
    // the same amount, with everything else that moved: one cause before the first of them. The
    // list is the nearest element that holds them all; listGap names the row or the space.
    const shifts = new Map();
    for (const m of ctx.containerMoves) {
        if (m.dx === 0 && Math.abs(m.dy) >= 8 && findings.includes(m.finding))
            shifts.set(m.dy, [...(shifts.get(m.dy) ?? []), m]);
    }
    for (const [dy, moves] of shifts) {
        const group = [...ctx.anchors.values()].filter((a) => a.scale === 1 && a.dx === 0 && Math.abs(a.dy - dy) <= 1 && !consumed.has(a.el.index));
        if (group.length < 2)
            continue;
        const chains = group.map((a) => ctx.ancestors(a.el).map((e) => e.index));
        const lca = chains[0].find((i) => chains.every((c) => c.includes(i)));
        const list = lca === undefined ? undefined : byIndex.get(lca);
        // Every moved box is a row of that list or inside one.
        if (!list || !moves.every((m) => ctx.ancestors(m.el).includes(list)))
            continue;
        const before = findings.length;
        const ids = new Set(group.map((a) => a.el.index));
        // One gap in the list itself, or in a row of it (an item missing from the first of two
        // groups: the rest of that group and everything after it moved).
        if (!listGap(ctx, list, group, ids, dy, "y") && !splitList(ctx, list, group, ids, dy))
            continue;
        const made = findings.splice(before);
        if (made.length === 0)
            continue;
        for (const m of moves) {
            const i = findings.indexOf(m.finding);
            if (i >= 0)
                findings.splice(i, 1);
        }
        findings.push(...made);
        for (const a of group)
            consumed.add(a.el.index);
    }
    const byParent = new Map();
    for (const m of ctx.containerMoves) {
        if (!findings.includes(m.finding))
            continue;
        byParent.set(m.el.parent, [...(byParent.get(m.el.parent) ?? []), m]);
    }
    for (const [p, moves] of byParent) {
        const parent = byIndex.get(p);
        if (!parent || moves.length < 2)
            continue;
        const { dx, dy } = moves[0];
        if (!moves.every((m) => m.dx === dx && m.dy === dy))
            continue;
        const axis = dx === 0 ? "y" : dy === 0 ? "x" : null;
        if (!axis)
            continue;
        // Every child of the parent with located content is one of them.
        const kids = elements.filter((e) => e.parent === p && anchorsIn(e).length > 0);
        if (kids.length !== moves.length || !kids.every((k) => moves.some((m) => m.el === k)))
            continue;
        const group = anchorsIn(parent).filter((a) => a.scale === 1);
        if (group.length === 0 || consumed.size > 0 && group.some((a) => consumed.has(a.el.index)))
            continue;
        const ids = new Set(group.map((a) => a.el.index));
        const list = byIndex.get(parent.parent);
        if (!list)
            continue;
        const before = findings.length;
        if (!listGap(ctx, list, group, ids, axis === "y" ? dy : dx, axis))
            continue;
        const made = findings.splice(before);
        for (const m of moves) {
            const i = findings.indexOf(m.finding);
            if (i >= 0)
                findings.splice(i, 1);
        }
        findings.push(...made);
        for (const a of group)
            consumed.add(a.el.index);
    }
}
/**
 * `group` moved by (0, dy) inside `list`, but listGap found no single gap there: the members sit
 * in several rows of `list` (cards of a grid, each missing a list item of its own) or a row holds
 * moved and unmoved content (a list inside a card, followed by the card's button). Each row is
 * tried on its own, recursively; members in a row that comes after a row explained this way moved
 * only because of it. True when every member is explained; nothing is reported otherwise.
 */
function splitList(ctx, list, members, ids, dy, depth = 0) {
    const { elements, byIndex, anchorsIn, findings, flagged } = ctx;
    if (members.length === 0)
        return true;
    if (depth > 0 && listGap(ctx, list, members, ids, dy, "y"))
        return true;
    if (depth > 4)
        return false;
    const rows = elements.filter((e) => e.parent === list.index).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
    const rowOf = (el) => {
        let e = el;
        while (e && e.parent !== list.index)
            e = byIndex.get(e.parent);
        return e;
    };
    const parts = new Map();
    for (const a of members) {
        const r = rowOf(a.el);
        if (!r)
            return false;
        parts.set(r.index, [...(parts.get(r.index) ?? []), a]);
    }
    const snapshot = { findings: findings.length, flagged: flagged.length, unmatched: ctx.unmatched };
    const undo = () => {
        findings.splice(snapshot.findings);
        flagged.splice(snapshot.flagged);
        ctx.unmatched = snapshot.unmatched;
        return false;
    };
    /** Bottom of the last row explained in each column of `list` (rows side by side are separate). */
    const explainedAbove = [];
    for (const r of rows) {
        const sub = parts.get(r.index);
        if (!sub)
            continue;
        // A row below an explained row in the same column, everything in it moved: a side effect.
        const after = explainedAbove.some((e) => r.box.y >= e.box.y + e.box.height - 1 && Math.min(r.box.x + r.box.width, e.box.x + e.box.width) - Math.max(r.box.x, e.box.x) > 0);
        // (A piece repeated on every row, found in place on the row before, fits the reference at the
        // shared offset too: it moved with the rest.)
        const alsoMoved = (a) => a.dx === 0 && a.dy === 0 && (scoreAt(ctx.curL, ctx.refL, ctx.w, ctx.h, a.self?.ink ?? a.ink, 0, dy)?.score ?? 0) >= STRONG;
        if (after && anchorsIn(r).every((a) => ids.has(a.el.index) || alsoMoved(a)))
            continue;
        if (sub.some((a) => a.el === r))
            return undo();
        if (!splitList(ctx, r, sub, ids, dy, depth + 1))
            return undo();
        explainedAbove.push(r);
    }
    return true;
}
/**
 * `group` moved by (0, dy) together. Per box C holding group members (a feature column, a card)
 * whose located content all moved: the first thing in C is a solid block (an icon tile, a colour
 * swatch) that is taller or shorter in the reference by dy (a size change), or C starts with moved
 * content here while the reference shows a solid block of about dy at the same place (the block is
 * missing). The content after the block moved only because of it. Reports one finding per rule
 * (columns made by one rule share it) and returns true when every such box is explained.
 */
function leadBlock(ctx, group, ids, dy) {
    const { ref, cur, w, h, elements, byIndex, anchorsIn, flag, findings } = ctx;
    if (Math.abs(dy) < 6)
        return false;
    const boxes = new Map();
    for (const a of group) {
        const c = byIndex.get(a.el.parent);
        if (!c)
            return false;
        boxes.set(c.index, c);
    }
    if (boxes.size === 0)
        return false;
    const hits = [];
    const near = (p, q) => dist(p, q) <= 16;
    for (const c of boxes.values()) {
        if (!anchorsIn(c).every((a) => ids.has(a.el.index)))
            return false;
        const kids = elements.filter((e) => e.parent === c.index).sort((a, b) => a.box.y - b.box.y);
        if (kids.length === 0)
            return false;
        const top = c.box.y + px(c.style.borderTopWidth) + px(c.style.paddingTop);
        const left = c.box.x + px(c.style.borderTopWidth) + px(c.style.paddingLeft);
        const f = kids[0];
        const bg = parseCssColor(f.style.backgroundColor);
        if (f.isLeaf && !f.text && bg && bg.alpha > 0.95 && !ids.has(f.index) && Math.abs(f.box.y - top) <= 2) {
            // The block is here: measure the block of its colour at the same top-left in the reference.
            const fb = clip(f.box, w, h);
            if (!fb || fb.width < 6 || fb.height < 6)
                return false;
            const px0 = fb.x + Math.min(Math.floor(fb.width / 2), 16);
            const py0 = fb.y + Math.min(Math.floor(fb.height / 2), 16);
            if (!near(pixel(ref, w, px0, py0), bg.rgb) || !near(pixel(cur, w, px0, py0), bg.rgb))
                return false;
            let t = py0;
            while (t - 1 >= 0 && near(pixel(ref, w, px0, t - 1), bg.rgb))
                t--;
            let b = py0;
            while (b + 1 < h && near(pixel(ref, w, px0, b + 1), bg.rgb))
                b++;
            let l = px0;
            while (l - 1 >= 0 && near(pixel(ref, w, l - 1, py0), bg.rgb))
                l--;
            let r = px0;
            while (r + 1 < w && near(pixel(ref, w, r + 1, py0), bg.rgb))
                r++;
            const hr = b - t + 1;
            const wr = r - l + 1;
            // Same top-left; the height differs by what the content after it moved.
            if (Math.abs(t - fb.y) > 2 || Math.abs(l - fb.x) > 2 || Math.abs(hr - fb.height - dy) > 2)
                return false;
            hits.push({ kind: "size", c, f, wr, hr });
            continue;
        }
        // Nothing before the moved content here; the reference has a solid block there.
        if (dy <= 0 || !ids.has(f.index) && !anchorsIn(f).some((a) => ids.has(a.el.index)))
            return false;
        if (Math.abs(f.box.y - top) > 2)
            return false;
        const slot = clip({ x: c.box.x, y: f.box.y, width: c.box.width, height: dy }, w, h);
        const ring = clip({ x: c.box.x, y: Math.max(0, f.box.y - 4), width: c.box.width, height: 3 }, w, h);
        if (!slot || !ring)
            return false;
        const around = dominant(cur, w, ring);
        if (around.share < 0.9)
            return false;
        const inRef = foreign(ref, w, slot, around.color, 30);
        if (!inRef.box || inRef.share < 0.02)
            return false;
        const blk = inRef.box;
        const fill = dominant(ref, w, blk);
        // A solid fill of its own (not text on the background, whose box is mostly background).
        if (fill.share < 0.8 || dist(fill.color, around.color) <= 12 || blk.height < 8 || blk.width < 8)
            return false;
        if (Math.abs(blk.y - f.box.y) > 2 || Math.abs(blk.x - left) > 2 || blk.y + blk.height > f.box.y + dy)
            return false;
        hits.push({ kind: "missing", c, first: f, box: blk, color: toHex(fill.color) });
    }
    for (const a of group)
        flag(a.box, { ...a.box, y: a.box.y + dy });
    // Everything located in each box moved because of the block: its differences are side effects.
    for (const hit of hits) {
        const cb = clip(hit.c.box, w, h);
        if (cb)
            flag(cb);
    }
    // One finding per rule: siblings made by one rule with the same change share it.
    const general = (sel) => sel.replace(/:nth-of-type\(\d+\)/g, "");
    const shared = new Map();
    for (const hit of hits) {
        const k = hit.kind === "size" ? `s|${general(hit.f.selector)}|${hit.wr}|${hit.hr}` : `m|${general(hit.c.selector)}|${hit.box.width}|${hit.box.height}`;
        shared.set(k, [...(shared.get(k) ?? []), hit]);
    }
    for (const list of shared.values()) {
        const hit = list[0];
        const many = list.length > 1;
        if (hit.kind === "size") {
            const f = many ? { ...hit.f, selector: general(hit.f.selector) } : hit.f;
            const props = [Math.abs(hit.wr - hit.f.box.width) >= 2 ? "width" : "", "height"].filter(Boolean);
            const expected = props.map((p) => (p === "width" ? `width ≈ ${fmt(hit.wr)}` : `height ≈ ${fmt(hit.hr)}`)).join(", ");
            // The boxes the blocks head: their content moved only because of this.
            const region = clip(union(list.map((x) => x.c.box)), w, h) ?? union(list.map((x) => x.c.box));
            flag(region);
            findings.push(make("size", f, props.join("/"), {
                severity: severityForPx(Math.abs(dy)),
                confidence: "medium",
                basis: "estimated",
                region,
                expected,
                actual: props.map((p) => (p === "width" ? `width ${fmt(hit.f.box.width)}` : `height ${fmt(hit.f.box.height)}`)).join(", "),
                suggestion: `Set the size of ${f.selector}${many ? ` (all ${list.length} of them, likely one shared rule)` : ""} to ${expected}. The content after it moved ${Math.abs(dy)}px only because of this; do not move it.`,
            }));
        }
        else {
            const c = many ? { ...hit.c, selector: general(hit.c.selector) } : hit.c;
            const region = union(list.map((x) => (x.kind === "missing" ? x.box : x.c.box)));
            flag(region);
            const where = `(${hit.box.x}, ${hit.box.y}), ${hit.box.width}x${hit.box.height}px`;
            findings.push(make("missing-element", c, undefined, {
                severity: area(hit.box) >= 400 ? "high" : "medium",
                confidence: "medium",
                basis: "estimated",
                region,
                expected: `An item of about ${hit.box.width}x${hit.box.height}px (mostly ${hit.color}) before ${base(hit.first.selector)} (reference shows it at ${where})`,
                actual: `Missing; the content after it sits ${dy}px higher`,
                suggestion: `Add the missing item at the top of ${c.selector}${many ? ` (all ${list.length} of them)` : ""}, before ${base(hit.first.selector)} (reference shows it at ${where}). Check for a hidden or deleted element first; do not move the content.`,
            }));
        }
    }
    return true;
}
/**
 * `group` (moved by (0, dy) together) is the tail of the children of `list`, and the child just
 * before it is text that matched nothing (it renders differently) while everything before that
 * stayed. When that text starts at the same place in both images and its ink ends |dy| lower in the
 * reference (dy > 0) or higher (dy < 0), it is taller or shorter there: it wraps to another number
 * of lines (font-size, letter-spacing or weight) or its line-height differs. Reported once on the
 * text instead of a move of everything after it (or of the container around them).
 */
function tallerText(ctx, list, group, ids, dy) {
    const { ref, cur, w, h, elements, byIndex, anchorsIn, ancestors, flag, findings } = ctx;
    if (Math.abs(dy) < 6)
        return false;
    const children = elements.filter((e) => e.parent === list.index).sort((a, b) => a.box.y - b.box.y);
    const rowOf = (el) => {
        let e = el;
        while (e && e.parent !== list.index)
            e = byIndex.get(e.parent);
        return e;
    };
    const rows = new Set(group.map((a) => rowOf(a.el)?.index));
    if (rows.has(undefined))
        return false;
    const k = children.findIndex((c) => rows.has(c.index));
    if (k < 1)
        return false;
    const prev = children[k - 1];
    // A heading whose first line was found at another size already has its finding: that size also made its lines more or fewer.
    const found = anchorsIn(prev);
    const sized = found.length === 1 && found[0].el === prev && found[0].scale !== 1 ? findings.find((f) => f.element === prev.selector && f.property === "font-size") : undefined;
    if (!prev.text || (found.length > 0 && !sized))
        return false;
    const unfound = ctx.unmatched.filter((u) => u.el === prev || ancestors(u.el).includes(prev));
    if (unfound.length === 0 && !sized)
        return false;
    // Every row after it moved with the group; every row before it stayed.
    if (!children.slice(k).every((c) => anchorsIn(c).every((a) => ids.has(a.el.index))))
        return false;
    if (children.slice(0, k - 1).flatMap(anchorsIn).some((a) => a.dx !== 0 || a.dy !== 0))
        return false;
    const pb = clip(prev.box, w, h);
    if (!pb)
        return false;
    const rb = clip({ ...pb, height: pb.height + dy }, w, h);
    if (!rb || rb.height < 4)
        return false;
    const ic = inkBox(cur, w, pb);
    const ir = inkBox(ref, w, rb);
    if (!ic || !ir)
        return false;
    // Starts at the same place; ends |dy| further down (or up) in the reference.
    if (Math.abs(ir.y - ic.y) > 3 || Math.abs(ir.y + ir.height - (ic.y + ic.height) - dy) > Math.max(6, Math.abs(dy) * 0.25))
        return false;
    ctx.unmatched = ctx.unmatched.filter((u) => !unfound.includes(u));
    const region = union([pb, rb]);
    flag(region);
    for (const a of group)
        flag(a.box, { ...a.box, y: a.box.y + dy });
    const lh = px(prev.style.lineHeight);
    const curLines = lh > 0 ? Math.round(prev.box.height / lh) : 0;
    const refLines = lh > 0 ? Math.round((prev.box.height + dy) / lh) : 0;
    const wraps = lh > 0 && curLines !== refLines && Math.abs(prev.box.height + dy - refLines * lh) <= Math.max(4, lh * 0.2);
    if (sized) {
        if (!wraps || (found[0].scale > 1) !== dy > 0)
            return false;
        sized.suggestion += ` Its text then wraps to ${refLines} line${refLines === 1 ? "" : "s"} as in the reference, and what follows moves along: do not move it.`;
        return true;
    }
    const n = Math.abs(dy);
    const taller = dy > 0 ? "taller" : "shorter";
    findings.push(make("typography", prev, wraps ? "font-size" : "line-height", {
        severity: severityForPx(n),
        confidence: "medium",
        basis: "estimated",
        region,
        expected: wraps
            ? `${prev.selector} on ${refLines} line${refLines === 1 ? "" : "s"} (about ${n}px ${taller}): its text is ${dy > 0 ? "wider" : "narrower"} in the reference`
            : `${prev.selector} about ${n}px ${taller} (its text starts at the same place and ends ${n}px ${dy > 0 ? "lower" : "higher"})`,
        actual: wraps ? `${curLines} line${curLines === 1 ? "" : "s"}, height ${fmt(prev.box.height)}, font-size ${prev.style.fontSize}` : `height ${fmt(prev.box.height)}, line-height ${prev.style.lineHeight}`,
        suggestion: wraps
            ? `Check the font-size (now ${prev.style.fontSize}), letter-spacing and font-weight of ${prev.selector}: the reference text wraps to ${refLines} line${refLines === 1 ? "" : "s"} in the same width. Everything after it in ${list.selector} moved only because of this; do not move it.`
            : `Make ${prev.selector} about ${n}px ${taller} (its line-height, font-size or padding). Everything after it in ${list.selector} moved only because of this; do not move it.`,
    }));
    return true;
}
/**
 * With only the inner half of an edge strip usable (a sibling sits just outside), the inner rows look
 * the same in both images whenever the reference fill simply reaches further out. Where the current
 * image has a visible edge there (the rows `outer` differ from the fill in `inner`) but the reference
 * carries the fill on past it, the edge moved: returns how far the reference fill reaches past the
 * current edge (a negative offset, up or left), or null when the edge did not move that way.
 */
function fillBeyond(ctx, outer, inner, side) {
    const { ref, cur, w, h } = ctx;
    const o = clip(outer, w, h);
    const i = clip(inner, w, h);
    if (!o || !i)
        return null;
    const fill = dominant(cur, w, i);
    if (fill.share < 0.6)
        return null;
    if (dist(dominant(cur, w, o).color, fill.color) <= 12)
        return null;
    const isFill = (r) => matchFraction(ref, w, r.x, r.y, r.x + r.width - 1, r.y + r.height - 1, fill.color, 10) >= 0.8;
    if (!isFill(o))
        return null;
    // Walk out along the reference fill to its edge.
    let k = 0;
    const reach = side === "top" ? i.y : i.x;
    while (k < Math.min(reach, 400)) {
        const line = side === "top" ? { x: i.x, y: i.y - k - 1, width: i.width, height: 1 } : { x: i.x - k - 1, y: i.y, width: 1, height: i.height };
        if (!isFill(line))
            break;
        k++;
    }
    return -k;
}
/**
 * The top and left edges of `container` in the reference when they are not where they are now
 * because its fill reaches further out there (see fillBeyond): the offsets, or null.
 */
function movedEdge(ctx, container, dx, dy) {
    const { elements, ancestors } = ctx;
    const full = container.box;
    const related = new Set([container.index, ...ancestors(container).map((e) => e.index)]);
    const foreignAt = (r) => elements.some((e) => !related.has(e.index) && !ancestors(e).includes(container) && overlap(e.box, r) > 0);
    let ex = 0;
    let ey = 0;
    if (dy !== 0 && full.y >= 0) {
        const outer = { x: full.x, y: full.y - 3, width: Math.ceil(full.width / 2), height: 3 };
        if (foreignAt(outer))
            ey = fillBeyond(ctx, outer, { ...outer, y: full.y }, "top") ?? 0;
    }
    if (dx !== 0 && full.x >= 0) {
        const outer = { x: full.x - 3, y: full.y, width: 3, height: Math.ceil(full.height / 2) };
        if (foreignAt(outer))
            ex = fillBeyond(ctx, outer, { ...outer, x: full.x }, "left") ?? 0;
    }
    return ex !== 0 || ey !== 0 ? { ex, ey } : null;
}
/**
 * Where the edge held, the content's own move (dx, dy). Where the edge moved because the reference
 * fill reaches further out (a taller footer under a flexible spacer), the content's move relative to
 * the edge, so the padding is measured from the reference edge. Null when neither applies.
 */
function contentShift(ctx, c, cbox, dx, dy) {
    if (edgeHeld(ctx, c, cbox, dx, dy))
        return { dx, dy, moved: false, edge: { ex: 0, ey: 0 } };
    const m = movedEdge(ctx, c, dx, dy);
    if (!m)
        return null;
    const ndx = dx - m.ex;
    const ndy = dy - m.ey;
    // A pixel is the border of the box: the content went along with it.
    return Math.abs(ndx) <= 1 && Math.abs(ndy) <= 1 ? null : { dx: ndx, dy: ndy, moved: true, edge: m };
}
/** The padding finding of paddingOf for a box whose edge moved too: its text must not say the edge held. */
function edgeMovedText(f, c) {
    return {
        ...f,
        suggestion: `Adjust padding of ${c.selector}: ${f.expected.replace(/^padding /, "")}. Measured from its edge in the reference, which sits elsewhere because the box is larger or smaller there; do not move the box.`,
    };
}
/**
 * Content (`members`) moved by (dx, dy) inside `container`, whose own edge stayed put. A wider gap
 * before the content in the reference that holds content there is a missing element; a wider gap
 * here that holds content the reference lacks (an icon added above the text) is an extra element.
 * Both are reported here and "handled" is returned. Otherwise a padding change is returned as a
 * finding for the caller to report, or null when the shift is larger than the padding.
 */
function paddingOf(ctx, container, cbox, members, dx, dy, 
/** Where the reference edge is relative to the current one (see contentShift); 0 when it held. */
edge = { ex: 0, ey: 0 }) {
    const { ref, cur, w, h, elements, ancestors, descendantsOf, flag, findings, spacingContainers } = ctx;
    const content = union(members.map((a) => a.ink));
    const pad = {
        top: px(container.style.paddingTop),
        right: px(container.style.paddingRight),
        left: px(container.style.paddingLeft),
    };
    // Horizontal: the side the content hugs (right for right-aligned or RTL content).
    const hugsRight = container.box.x + container.box.width - (content.x + content.width) < content.x - container.box.x;
    const inside = (r) => dominant(cur, w, r).color;
    /** The gap here (`cg`) holds content and the same gap in the reference (`rg`) holds none. */
    const extraIn = (cg, rg, where, shift) => {
        const cgi = inset(cg, 3);
        if (!cgi)
            return false;
        const color = inside(cgi);
        const inCur = foreign(cur, w, cgi, color, 30);
        if (inCur.share < 0.02 || !inCur.box)
            return false;
        const rgi = rg.width > 0 && rg.height > 0 ? inset(rg, 3) : null;
        if (rgi && foreign(ref, w, rgi, color, 30).share >= 0.005)
            return false;
        const box = inCur.box;
        const memberSet = new Set(members.map((a) => a.el.index));
        // The outermost elements of the container drawn in that gap (not ones holding the moved content).
        const drawn = elements.filter((e) => {
            if (e.index === container.index || !ancestors(e).includes(container))
                return false;
            if ((descendantsOf.get(e.index) ?? []).some((a) => memberSet.has(a.el.index)) || memberSet.has(e.index))
                return false;
            const eb = clip(e.box, w, h);
            return eb !== null && overlap(eb, box) >= area(eb) * 0.5;
        });
        const outer = drawn.filter((e) => !ancestors(e).some((p) => drawn.includes(p)));
        const extra = outer.length > 0 ? outer : [container];
        ctx.unmatched = ctx.unmatched.filter((u) => !extra.some((e) => u.el === e || ancestors(u.el).includes(e)));
        flag(cbox, box);
        for (const e of extra) {
            const region = e === container ? box : (clip(e.box, w, h) ?? box);
            findings.push(make("unexpected-element", e, undefined, {
                severity: area(region) >= 400 ? "high" : "medium",
                confidence: "medium",
                basis: "estimated",
                region,
                expected: `Nothing ${where} the content of ${container.selector} in the reference`,
                actual: `Extra content (about ${region.width}x${region.height}px) ${where} the content; the content after it sits ${shift}px ${where === "above" ? "lower" : "further right"}`,
                suggestion: `Remove ${e === container ? `the extra content ${where} the content of ${container.selector}` : e.selector}, or check that the reference really leaves it out. ${container.selector} itself is in the right place.`,
            }));
        }
        return true;
    };
    // The box inside its borders: a wide border is the box's own paint, not content in a gap.
    const { borderTopWidth: bt = "0", borderRightWidth: br = "0", borderBottomWidth: bb = "0", borderLeftWidth: bl = "0" } = container.style;
    const own = { x: cbox.x + px(bl), y: cbox.y + px(bt), width: cbox.width - px(bl) - px(br), height: cbox.height - px(bt) - px(bb) };
    if (dy < 0 && extraIn({ x: own.x, y: own.y, width: own.width, height: content.y - own.y }, { x: own.x, y: own.y + edge.ey, width: own.width, height: content.y + dy - own.y }, "above", -dy))
        return "handled";
    if (dx < 0 && !hugsRight && extraIn({ x: own.x, y: own.y, width: content.x - own.x, height: own.height }, { x: own.x + edge.ex, y: own.y, width: content.x + dx - own.x, height: own.height }, "left of", -dx))
        return "handled";
    // A wider gap in the reference that holds content (an icon or eyebrow above the text) is a
    // missing element, not padding. Only a side that grew is checked.
    let missing = false;
    if (dy > 0) {
        const rg = { x: own.x, y: own.y + edge.ey, width: own.width, height: content.y + dy - own.y };
        const cg = { x: own.x, y: own.y, width: own.width, height: content.y - own.y };
        const color = inside(inset(cg, 3) ?? inset(rg, 3) ?? cbox);
        if (gapContent(ctx, container, "top", rg, cg, color, color, 30, cbox) === "missing")
            missing = true;
    }
    if (dx > 0 && !hugsRight) {
        const rg = { x: own.x + edge.ex, y: own.y, width: content.x + dx - own.x, height: own.height };
        const cg = { x: own.x, y: own.y, width: content.x - own.x, height: own.height };
        const color = inside(inset(cg, 3) ?? inset(rg, 3) ?? cbox);
        if (gapContent(ctx, container, "left", rg, cg, color, color, 30, cbox) === "missing")
            missing = true;
    }
    if (missing) {
        flag(cbox);
        return "handled";
    }
    const sides = [];
    if (dy !== 0)
        sides.push(["top", pad.top, pad.top + dy]);
    if (dx !== 0)
        sides.push(hugsRight ? ["right", pad.right, pad.right - dx] : ["left", pad.left, pad.left + dx]);
    if (!sides.every(([, , v]) => v >= -1))
        return null;
    const expected = sides.map(([s, , v]) => `${s} ≈ ${fmt(Math.max(0, v))}`).join(", ");
    flag(cbox);
    spacingContainers.add(container.index);
    return make("spacing", container, "padding", {
        severity: severityForPx(Math.max(Math.abs(dx), Math.abs(dy))),
        confidence: "medium",
        basis: "estimated",
        region: cbox,
        expected: `padding ${expected}`,
        actual: `padding ${sides.map(([s, v]) => `${s} ${fmt(v)}`).join(", ")}`,
        suggestion: `Adjust padding of ${container.selector}: ${expected}. Its edge is in the same place in the reference; only its content moved ${describeShift(dx, dy)}.`,
    });
}
/**
 * Step 5: leftover displaced elements. Stacked rows and side-by-side items whose offsets grow
 * step by step (5a, 5a2), containers whose edge held while their content moved (5b), then the
 * rest grouped by shared displacement.
 */
export function reportDisplacements(ctx) {
    const { w, h, elements, byIndex, canvasArea, anchors, explained, solved, descendantsOf, ancestors, anchorsIn, flag, findings } = ctx;
    // 5. Leftover displaced elements, grouped by shared displacement.
    let leftovers = [...anchors.values()].filter((a) => a.scale === 1 && !explained.has(a.el.index) && Math.max(Math.abs(a.dx), Math.abs(a.dy)) >= 2 && edgesChanged(ctx, a));
    /** Located elements already reported by 5a and 5b; left out of the shared-displacement groups. */
    const consumed = new Set();
    sidebarWidth(ctx, consumed);
    mergeContainerMoves(ctx, consumed);
    leftovers = leftovers.filter((a) => !consumed.has(a.el.index));
    stackedRows(ctx, leftovers, consumed);
    itemGaps(ctx, leftovers, consumed);
    // 5b. Containers whose visible edge stayed put while everything located inside them moved: a
    // padding change (or content added or removed before the content). Deepest first, so a padding
    // change shared by sibling cards is found on the cards and not on the grid around them. The
    // content moves by the same dy; the content along the leading edge moves by the same dx, and
    // content further in (flex or grid items that shrink or grow with the content box) by no more
    // than the change of the content width.
    {
        const pending = [];
        const left = new Set(leftovers.map((a) => a.el.index));
        // Only boxes with an edge of their own (border, shadow, opaque background): a transparent wrapper
        // has none, and the pixels around it (a dark header above, a banner inside) are not its edge.
        const ownEdge = (e) => {
            const bg = parseCssColor(e.style.backgroundColor);
            return px(e.style.borderTopWidth) > 0 || (!!e.style.boxShadow && e.style.boxShadow !== "none") || (bg !== null && bg.alpha > 0.95);
        };
        const cands = elements.filter((e) => !e.isLeaf && !solved.has(e.index) && ownEdge(e)).sort((a, b) => b.depth - a.depth);
        for (const c of cands) {
            const ds = (descendantsOf.get(c.index) ?? []).filter((a) => a.scale === 1);
            if (ds.length === 0 || !ds.every((a) => left.has(a.el.index) && !consumed.has(a.el.index)))
                continue;
            const top = ds.reduce((m, a) => (a.ink.y < m.ink.y ? a : m));
            const dy = top.dy;
            if (!ds.every((a) => Math.abs(a.dy - dy) <= 1))
                continue;
            const minX = Math.min(...ds.map((a) => a.ink.x));
            const lead = ds.filter((a) => a.ink.x <= minX + 2);
            const dx = lead[0].dx;
            if (!lead.every((a) => a.dx === dx) || !ds.every((a) => Math.abs(a.dx - dx) <= 2 * Math.abs(dx) + 2))
                continue;
            if (dx === 0 && dy === 0)
                continue;
            const cbox = clip(c.box, w, h);
            if (!cbox || area(cbox) > canvasArea * 0.9)
                continue;
            const sh = contentShift(ctx, c, cbox, dx, dy);
            if (!sh)
                continue;
            const r = paddingOf(ctx, c, cbox, ds, sh.dx, sh.dy, sh.edge);
            if (r === null)
                continue;
            for (const a of ds)
                consumed.add(a.el.index);
            if (r !== "handled")
                pending.push({ c, f: sh.moved ? edgeMovedText(r, c) : r });
        }
        // Siblings with the same selector (bar the position) and the same change: one shared rule changed.
        const shared = new Map();
        for (const p of pending) {
            const k = `${p.c.parent}|${base(p.c.selector)}|${p.f.expected}|${p.f.actual}`;
            shared.set(k, [...(shared.get(k) ?? []), p]);
        }
        for (const list of shared.values()) {
            if (list.length === 1) {
                findings.push(list[0].f);
                continue;
            }
            const sel = base(list[0].c.selector);
            const f = list[0].f;
            findings.push(make("spacing", { ...list[0].c, selector: sel }, "padding", {
                severity: f.severity,
                confidence: f.confidence,
                basis: "estimated",
                region: union(list.map((p) => p.f.region ?? clip(p.c.box, w, h) ?? p.c.box)),
                expected: f.expected,
                actual: f.actual,
                suggestion: `Adjust padding of ${sel} (all ${list.length} of them, likely one shared rule): ${f.expected.replace(/^padding /, "")}. Their edges are in the same place in the reference; only their content moved.`,
            }));
        }
    }
    leftovers = leftovers.filter((a) => !consumed.has(a.el.index));
    const groups = new Map();
    for (const a of leftovers) {
        const k = `${a.dx},${a.dy}`;
        groups.set(k, [...(groups.get(k) ?? []), a]);
    }
    // Items side by side whose words are not whole pixels wide move by 61 and by 60 px when one before them is missing.
    for (const [k, some] of groups) {
        const [{ dx, dy }, parent] = [some[0], some[0].el.parent];
        if (dy !== 0 || Math.abs(dx) < 8 || some.some((a) => a.el.parent !== parent))
            continue;
        for (const d of [dx - 1, dx + 1]) {
            const other = groups.get(`${d},0`);
            const list = byIndex.get(parent);
            if (!other || !list || other.some((a) => a.el.parent !== parent))
                continue;
            const row = [...some, ...other].sort((a, b) => a.box.x - b.box.x);
            if (!listGap(ctx, list, row, new Set(row.map((a) => a.el.index)), row[0].dx, "x"))
                continue;
            groups.delete(k);
            groups.delete(`${d},0`);
            break;
        }
    }
    for (const moved of groups.values()) {
        const { dx, dy } = moved[0];
        const ids = new Set(moved.map((a) => a.el.index));
        // A member inside another member (a link in a paragraph) moved with it: report the outer one only.
        const group = moved.filter((a) => !ancestors(a.el).some((e) => ids.has(e.index)));
        // The nearest container whose located content all moved together.
        const chains = group.map((a) => ancestors(a.el).map((e) => e.index));
        const lca = chains[0].find((i) => chains.every((c) => c.includes(i)));
        const lcaEl = lca === undefined ? undefined : byIndex.get(lca);
        const container = lcaEl && (descendantsOf.get(lcaEl.index) ?? []).every((a) => ids.has(a.el.index)) ? lcaEl : undefined;
        const score = Math.min(...moved.map((a) => a.score));
        // Content moved inside a container whose own edge did not: its padding changed.
        const cbox = container ? clip(container.box, w, h) : null;
        const sh = container && cbox && !solved.has(container.index) && area(cbox) <= canvasArea * 0.9 ? contentShift(ctx, container, cbox, dx, dy) : null;
        if (container && cbox && sh) {
            const r = paddingOf(ctx, container, cbox, moved, sh.dx, sh.dy, sh.edge);
            if (r === "handled")
                continue;
            if (r) {
                findings.push(sh.moved ? edgeMovedText(r, container) : r);
                continue;
            }
        }
        // Content moved sideways as a whole because the box before it in the row (a sidebar or panel)
        // is wider or narrower in the reference: the edge between the two moved by dx, or by part of
        // dx in the same direction (the content also moved inside its block for a reason of its own;
        // that rest is reported as a move below). Name the box instead of moving the content.
        /** The part of dx not explained by a width change, and what explained the rest. */
        let residual = dx;
        let explainedBy;
        if (dx !== 0 && dy === 0) {
            let cause;
            for (let a = container ?? (group.length === 1 ? group[0].el : undefined); a && !cause; a = byIndex.get(a.parent)) {
                // Everything located in the block moved with the group; above that, the walk stops.
                const blk = a;
                if (!anchorsIn(blk).every((x) => ids.has(x.el.index) || (x.dx === dx && x.dy === 0)))
                    break;
                const before = elements.filter((e) => e.parent === blk.parent &&
                    e.index !== blk.index &&
                    e.box.x + e.box.width <= blk.box.x + 1 &&
                    Math.min(e.box.y + e.box.height, blk.box.y + blk.box.height) - Math.max(e.box.y, blk.box.y) > 0);
                if (before.length === 0)
                    continue;
                const s = before.reduce((m, e) => (e.box.x + e.box.width > m.box.x + m.box.width ? e : m));
                const shift = rightEdgeShift(ctx, s, Math.abs(dx) + 4);
                // A 1px edge shift is anti-aliasing, not a width change.
                if (shift !== null && Math.sign(shift) === Math.sign(dx) && Math.abs(shift) >= 2 && Math.abs(shift) <= Math.abs(dx) + 1) {
                    cause = { s, moved: blk, shift: Math.abs(shift - dx) <= 1 ? dx : shift };
                }
            }
            if (cause) {
                const { s, moved: blk, shift } = cause;
                // The edge between the two boxes moved; which box changed width? The pixels cannot tell a
                // fixed left sidebar next to a fluid main (main moved) from a fluid main next to a fixed
                // right sidebar (the sidebar's left edge moved): in both, each box keeps its outer edge. The
                // narrower box is the one with a set width (a sidebar), so a moved block that is narrower than
                // the box before it and ends at its parent's right content edge is named itself.
                const parent = byIndex.get(blk.parent);
                const pRight = parent
                    ? parent.box.x + parent.box.width - px(parent.style.borderTopWidth) - px(parent.style.paddingRight)
                    : Number.POSITIVE_INFINITY;
                const selfWidth = blk.box.width < s.box.width && Math.abs(blk.box.x + blk.box.width - pRight) <= 1;
                const sb = clip(s.box, w, h) ?? s.box;
                const strip = { x: sb.x + sb.width + Math.min(0, shift), y: sb.y, width: Math.abs(shift), height: sb.height };
                const named = selfWidth ? blk : s;
                const region = union([clip(named.box, w, h) ?? named.box, strip]);
                flag(region);
                for (const a of group)
                    flag(a.box, { ...a.box, x: a.box.x + dx });
                const n = Math.abs(shift);
                findings.push(selfWidth
                    ? make("size", blk, "width", {
                        severity: severityForPx(n),
                        confidence: score >= STRONG ? "high" : "medium",
                        basis: "estimated",
                        region,
                        expected: `width ≈ ${fmt(blk.box.width - shift)} (its left edge sits ${n}px further ${shift > 0 ? "right" : "left"} in the reference; its right edge is in place)`,
                        actual: `width ${fmt(blk.box.width)}`,
                        suggestion: `Make ${blk.selector} about ${n}px ${shift > 0 ? "narrower" : "wider"} (its width, flex-basis, min-width or padding). ${s.selector} next to it fills the rest of the row and follows; do not resize it.`,
                    })
                    : make("size", s, "width", {
                        severity: severityForPx(n),
                        confidence: score >= STRONG ? "high" : "medium",
                        basis: "estimated",
                        region,
                        expected: `width ≈ ${fmt(s.box.width + shift)} (its right edge sits ${n}px further ${shift > 0 ? "right" : "left"} in the reference)`,
                        actual: `width ${fmt(s.box.width)}`,
                        suggestion: `Make ${s.selector} about ${n}px ${shift > 0 ? "wider" : "narrower"} (its width, flex-basis, min-width or padding). ${blk.selector} next to it moved ${describeShift(shift, 0)} only because of this; do not move it.`,
                    }));
                if (shift === dx)
                    continue;
                residual = dx - shift;
                explainedBy = { el: named, shift };
            }
        }
        // Rows at the end of a list moved by about one row while the rows before them stayed: a row is
        // missing (or extra) just before them. Report that row once instead of a move on every row after it.
        // A list whose rows all moved is the container itself: its first row may be missing or extra.
        // Items side by side (a nav, a toolbar) are the same along the row.
        const axis = dx === 0 && dy !== 0 ? "y" : dy === 0 && dx !== 0 && !explainedBy ? "x" : null;
        const d = axis === "y" ? dy : dx;
        // A solid block at the top of each box holding the content is resized or missing.
        if (axis === "y" && leadBlock(ctx, group, ids, dy))
            continue;
        if (axis && lcaEl && (!container || container === lcaEl) && listGap(ctx, lcaEl, group, ids, d, axis))
            continue;
        // A block that moved whole is itself a row of its parent: the row before it (a header that is
        // taller in the reference) or a missing row may explain it.
        const lcaParent = container ? byIndex.get(container.parent) : undefined;
        if (axis && lcaParent && listGap(ctx, lcaParent, group, ids, d, axis))
            continue;
        // The text row before them is taller or shorter in the reference (it wraps differently).
        if (axis === "y" && lcaEl && tallerText(ctx, lcaEl, group, ids, dy))
            continue;
        if (axis === "y" && lcaParent && tallerText(ctx, lcaParent, group, ids, dy))
            continue;
        // Members in several rows (cards of a grid, each with a list of its own): each row on its own.
        if (axis === "y" && lcaEl && !container && splitList(ctx, lcaEl, group, ids, dy))
            continue;
        // Centred text that wraps differently because its centred box is wider or narrower.
        if (!explainedBy && Math.abs(dy) <= 2 && group.length === 1 && centredWidth(ctx, group[0], dx))
            continue;
        const target = group.length >= 2 ? container : undefined;
        const targets = target
            ? [{ el: target, box: clip(target.box, w, h) ?? group[0].box }]
            : group.map((a) => ({ el: a.el, box: a.box }));
        for (const t of targets) {
            flag(t.box, { ...t.box, x: t.box.x + dx, y: t.box.y + dy });
            // A button whose painted box is in place, with its label elsewhere inside it: the box did not move.
            if (!target && dy === 0 && !explainedBy && t.el.text && cornerInPlace(ctx, t.el)) {
                if (!ctx.spacingContainers.has(t.el.index))
                    findings.push(labelFinding(ctx, t.el, t.box, dx));
                continue;
            }
            const rest = explainedBy
                ? ` within its box: of its ${Math.abs(dx)}px offset, ${Math.abs(explainedBy.shift)}px come from the width of ${explainedBy.el.selector} (reported separately), the other ${Math.abs(residual)}px are its own`
                : "";
            findings.push(make("position", t.el, undefined, {
                severity: severityForPx(Math.max(Math.abs(residual), Math.abs(dy))),
                confidence: score >= STRONG ? "high" : "medium",
                basis: "estimated",
                region: t.box,
                expected: `top-left ≈ (${t.el.box.x + dx}, ${t.el.box.y + dy})`,
                actual: `top-left (${t.el.box.x}, ${t.el.box.y})`,
                suggestion: `Move ${t.el.selector} ${describeShift(residual, dy)}${rest} (check margin, gap, alignment or position).`,
            }));
        }
    }
}
/** Whether the painted box of an element starts at the same place in both pictures: its left and its top side are drawn there, alike. */
function cornerInPlace({ ref, cur, w, h }, el) {
    const b = el.box;
    const clear = Math.max(2, Math.min(px(el.style.borderTopLeftRadius), b.width / 2, b.height / 2));
    const side = (at) => {
        let [drawn, alike] = [0, 0];
        for (let i = 0; i < 12; i++) {
            const [inner, outer] = [at((i + 0.5) / 12, 0), at((i + 0.5) / 12, -2)].map(([x, y]) => [Math.round(x), Math.round(y)]);
            if ([inner, outer].some(([x, y]) => x < 0 || y < 0 || x >= w || y >= h))
                return false;
            if (dist(pixel(cur, w, inner[0], inner[1]), pixel(cur, w, outer[0], outer[1])) > 12)
                drawn++;
            if ([inner, outer].every(([x, y]) => dist(pixel(cur, w, x, y), pixel(ref, w, x, y)) <= 12))
                alike++;
        }
        return drawn >= 10 && alike >= 10;
    };
    return (side((t, d) => [b.x + d, b.y + clear + t * (b.height - 1 - 2 * clear)]) &&
        side((t, d) => [b.x + clear + t * Math.min(b.width - 1 - 2 * clear, b.height), b.y + d]));
}
/** Whether what is drawn in a box lies `dx` further along in the reference. */
function movedAlong({ ref, cur, w, h }, box, dx) {
    const r = clip(box, w, h);
    if (!r)
        return false;
    const off = (d) => {
        let n = 0;
        for (let y = r.y; y < r.y + r.height; y++)
            for (let x = r.x; x < r.x + r.width; x++)
                if (x + d < 0 || x + d >= w || dist(pixel(cur, w, x, y), pixel(ref, w, x + d, y)) > 60)
                    n++;
        return n;
    };
    const here = off(0);
    return here >= 12 && Math.min(off(dx - 1), off(dx), off(dx + 1)) <= 0.35 * here;
}
function labelFinding(ctx, el, region, dx) {
    const icon = iconOf(ctx.elements, el);
    // The icon moved along with the words: the space between them is as it should be.
    if (icon && movedAlong(ctx, icon.box, dx)) {
        const left = px(el.style.paddingLeft);
        return make("spacing", el, "padding", {
            severity: severityForPx(Math.abs(dx)),
            confidence: "medium",
            basis: "estimated",
            region,
            expected: `padding left ≈ ${fmt(Math.max(0, left + dx))}: its icon and its text both start ${Math.abs(dx)}px further ${dx > 0 ? "right" : "left"}`,
            actual: `padding left ${fmt(left)}`,
            suggestion: `Set the left padding of ${el.selector} to about ${fmt(Math.max(0, left + dx))}, or check its width when its content is centred. Its left edge is in place, so do not move it.`,
        });
    }
    return make("spacing", el, icon && /flex|grid/.test(el.layout?.display ?? "") ? "gap" : "padding", {
        severity: severityForPx(Math.abs(dx)),
        confidence: "medium",
        basis: "estimated",
        region,
        expected: `Its text ${describeShift(dx, 0)} of where it is now, inside the same box`,
        actual: `The box of ${el.selector} starts at the right place; only its text is off`,
        suggestion: `Do not move ${el.selector}. Check ${icon ? `the space between ${icon.selector} and the text, the size of ${icon.selector}` : "its text-align"}, and then its padding.`,
    });
}
const iconOf = (elements, el) => elements.find((e) => e.parent === el.index && e.box.width > 0 && e.box.width < el.box.width / 2 && e.box.height > 0);
/** A label with an icon beside it whose words are drawn alike, some pixels further along in the same box. */
export function movedLabel(ctx, el, region) {
    const { ref, cur, w, h } = ctx;
    const icon = iconOf(ctx.elements, el);
    if (!el.text || !icon || icon.box.x > el.box.x + el.box.width / 2 || !cornerInPlace(ctx, el))
        return undefined;
    const from = icon.box.x + icon.box.width + 1;
    const beside = clip({ x: from, y: el.box.y + 3, width: el.box.x + el.box.width - 3 - from, height: el.box.height - 6 }, w, h);
    const line = beside && inkBox(cur, w, beside);
    if (!line)
        return undefined;
    const off = (dx) => {
        if (line.x + dx < el.box.x || line.x + dx + line.width > w)
            return Infinity;
        let n = 0;
        for (let y = line.y; y < line.y + line.height; y++)
            for (let x = line.x; x < line.x + line.width; x++)
                if (dist(pixel(cur, w, x, y), pixel(ref, w, x + dx, y)) > 60)
                    n++;
        return n;
    };
    let best = [0, off(0)];
    const here = best[1];
    for (let dx = -32; dx <= 32; dx++) {
        const n = off(dx);
        if (n < best[1])
            best = [dx, n];
    }
    return best[0] !== 0 && here >= 24 && best[1] <= 0.1 * here ? labelFinding(ctx, el, region, best[0]) : undefined;
}
