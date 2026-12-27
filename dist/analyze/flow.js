import { describeShift, fmt, make, severityForPx } from "./findings.js";
import { clip, union } from "./geometry.js";
import { dist, dominant, parseCssColor, pixel, px, stdDev } from "./pixels.js";
import { listGap, rightEdgeAt } from "./rows.js";
import { fillChain } from "./owners.js";
import { makeTemplate, ncc, scoreAt } from "./search.js";
import { MAX_SAMPLES } from "./constants.js";
function matches(ctx, box, dx, dy) {
    const b = clip(box, ctx.w, ctx.h);
    return !!b && (scoreAt(ctx.curL, ctx.refL, ctx.w, ctx.h, b, dx, dy)?.score ?? 0) >= 0.94;
}
/** One block changing height moves its following siblings by that exact amount.
 * Keep independent movement, including any horizontal drift. */
function explainBelow(ctx, el, dy) {
    if (Math.abs(dy) < 2)
        return;
    const parent = ctx.byIndex.get(el.parent);
    if (!parent)
        return;
    for (const a of ctx.anchorsIn(parent)) {
        if (a.el.box.y < el.box.y + el.box.height - 1 || Math.abs(a.dy - dy) > 1 || a.scale !== 1)
            continue;
        if (a.el.box.x >= el.box.x + el.box.width || a.el.box.x + a.el.box.width <= el.box.x)
            continue;
        if (Math.abs(a.dx) > 1) {
            if (a.el.parent !== parent.index || a.score < 0.94 || ctx.explained.has(a.el.index))
                continue;
            ctx.findings.push(make("position", a.el, undefined, {
                severity: severityForPx(Math.abs(a.dx)), confidence: "medium", basis: "estimated", region: a.box,
                expected: `top-left ≈ (${a.el.box.x + a.dx}, ${a.el.box.y + a.dy})`,
                actual: `top-left (${a.el.box.x}, ${a.el.box.y})`,
                suggestion: `Check horizontal alignment of ${a.el.selector} (${describeShift(a.dx, 0)}). The vertical shift follows from reflow of ${el.selector}.`,
            }));
        }
        ctx.explained.add(a.el.index);
        ctx.flag(a.ink, a.refInk);
    }
}
/** For a line-height change, line i moves by (i + 1/2) times the pitch
 * difference. Check glyphs on separated lines before attributing any reflow. */
function pitchChange(ctx, el, inner, lh, lines) {
    const sample = [...new Set([0, Math.floor(lines / 2), lines - 1])];
    const trim = Math.max(0, Math.floor((lh - px(el.style.fontSize)) / 2));
    const line = (i) => ({ ...inner, y: inner.y + i * lh + trim, height: lh - 2 * trim });
    const probes = sample.map(i => {
        const b = clip(line(i), ctx.w, ctx.h);
        if (!b)
            return null;
        const t = makeTemplate(ctx.curL, ctx.w, b, 1, MAX_SAMPLES);
        if (!t)
            return null;
        const at = (y) => y >= 0 && y + t.th <= ctx.h && ncc(t, ctx.refL, ctx.w, b.x, y) >= 0.94;
        return (d) => {
            const y = b.y + (i + 0.5) * d;
            return at(Math.floor(y)) || (!Number.isInteger(y) && at(Math.ceil(y)));
        };
    });
    if (probes.some(p => !p) || probes[probes.length - 1]?.(0))
        return false;
    const limit = Math.min(16, Math.floor(lh / 2));
    // Fractional CSS leading accumulates across the paragraph. Match the last
    // line as well as the first before attributing the follower's displacement.
    // Pixel rounding can make two pitches indistinguishable on short text.
    // Prefer a whole-pixel step when it already explains all sampled lines.
    const steps = Array.from({ length: limit }, (_, i) => i + 1);
    for (const step of [...steps, ...steps.map(s => s - 0.5)]) {
        for (const d of [step, -step]) {
            if (!probes.every(p => p?.(d)))
                continue;
            const dy = lines * d;
            // Rounded: a fractional computed pitch plus a half step is not exact in floating point.
            const value = `${Math.round((lh + d) * 100) / 100}px`;
            const region = clip({ ...el.box, height: el.box.height + Math.max(0, dy) }, ctx.w, ctx.h);
            if (!region)
                return false;
            ctx.flag(region);
            explainBelow(ctx, el, dy);
            ctx.findings.push(make("typography", el, "line-height", {
                severity: severityForPx(Math.abs(dy)), confidence: "medium", basis: "estimated", region,
                expected: `line-height ≈ ${value}`, actual: `line-height ${el.style.lineHeight}`,
                suggestion: `Set line-height on ${el.selector} to about ${value}. Across ${lines} lines this accounts for ${fmt(Math.abs(dy))} of vertical reflow.`,
            }));
            return true;
        }
    }
    return false;
}
function widthFinding(ctx, el, dx, dw, dh) {
    const b = el.box;
    const region = clip(union([b, { ...b, x: b.x + dx, width: b.width + dw, height: b.height + dh }]), ctx.w, ctx.h);
    if (!region)
        return;
    ctx.flag(region);
    ctx.findings.push(make("size", el, "width", {
        severity: severityForPx(Math.abs(dw)), confidence: "medium", basis: "estimated", region,
        expected: `width ≈ ${fmt(b.width + dw)}`, actual: `width ${fmt(b.width)}`,
        suggestion: `Check width or max-width on ${el.selector} (about ${fmt(b.width + dw)}). Recheck wrapping and child positions after changing the container width.`,
    }));
}
/** Infer a common width from two stacked, full-width rows. In each row
 * both edges must be accounted for, by a measured box or by text hugging
 * opposite sides. A stationary or centered edge distinguishes resize from
 * translation. Reject a change in padding when the outer edges disagree. */
function alignedWidths(ctx) {
    const children = new Map();
    for (const e of ctx.elements) {
        const list = children.get(e.parent) ?? [];
        list.push(e);
        children.set(e.parent, list);
    }
    for (const e of ctx.elements) {
        const b = e.box;
        const chain = fillChain(ctx, e);
        const owner = chain.at(-1) ?? e;
        const outer = ctx.byIndex.get(owner.parent)?.box ?? { x: 0, width: ctx.w };
        const measured = ctx.solved.get(e.index);
        if (chain.some(p => ctx.solved.has(p.index)) || (!measured && owner.box.width >= outer.width - 3))
            continue;
        if (chain.length && ctx.findings.some(f => f.element === owner.selector && f.property === "width"))
            continue;
        const border = px(e.style.borderTopWidth);
        const x = b.x + border + px(e.style.paddingLeft);
        const width = b.x + b.width - border - px(e.style.paddingRight) - x;
        const full = (children.get(e.index) ?? []).filter(r => Math.abs(r.box.x - x) <= 1 && Math.abs(r.box.width - width) <= 1);
        if (full.length < 2)
            continue;
        const rows = full.flatMap(row => {
            const s = ctx.solved.get(row.index);
            const anchors = ctx.anchorsIn(row).filter(a => a.scale === 1 && a.score >= 0.94);
            const l = x + px(row.style.paddingLeft) + px(row.style.borderTopWidth);
            const r = x + width - px(row.style.paddingRight) - px(row.style.borderTopWidth);
            const left = anchors.find(a => Math.abs(a.el.box.x - l) <= 1 && a.el.box.width < width / 2);
            const right = anchors.find(a => Math.abs(a.el.box.x + a.el.box.width - r) <= 1 && a.el.box.width < width / 2);
            if (s && s.ref.height === s.cur.height) {
                return [{ row, dx: s.ref.x - s.cur.x, dy: s.ref.y - s.cur.y, dw: s.ref.width - s.cur.width, anchors }];
            }
            // When one edge is beyond the search radius, test the mirrored
            // displacement directly. Only accept it on a centred, nested owner.
            if (!left && right && chain.length && Math.abs(2 * (owner.box.x - outer.x) + owner.box.width - outer.width) <= 2) {
                const peer = children.get(row.index)?.find(c => c.isLeaf && c.text && Math.abs(c.box.x - l) <= 1 &&
                    c.box.width < width / 2 && Math.abs(c.box.y - right.el.box.y) <= 2 && !ctx.anchors.has(c.index));
                if (peer && matches(ctx, peer.box, -right.dx, right.dy) && !matches(ctx, peer.box, 0, 0))
                    return [{ row, dx: -right.dx, dy: right.dy, dw: 2 * right.dx, anchors }];
            }
            if (!left || !right || Math.abs(left.dy - right.dy) > 1 || Math.abs(left.el.box.y - right.el.box.y) > 2)
                return [];
            return [{ row, dx: left.dx, dy: left.dy, dw: right.dx - left.dx, anchors }];
        }).sort((a, b) => a.row.box.y - b.row.box.y);
        if (rows.length < 2)
            continue;
        const { dx, dw } = rows[0], dh = rows[rows.length - 1].dy;
        if (Math.abs(dw) < 3 || width + dw < 1 || b.width + dw > outer.width + 2 || Math.abs(rows[0].dy) > 1 ||
            rows.some((q, i) => Math.abs(q.dx - dx) > 1 || Math.abs(q.dw - dw) > 1 ||
                (i && q.row.box.y < rows[i - 1].row.box.y + rows[i - 1].row.box.height - 1)))
            continue;
        const centered = Math.abs(2 * (b.x - outer.x) + b.width - outer.width) <= 2 && Math.abs(2 * dx + dw) <= 2;
        if (!centered && Math.abs(dx) > 1 && Math.abs(dx + dw) > 1)
            continue;
        if (measured && (Math.abs(measured.ref.width - measured.cur.width - dw) > 1 ||
            Math.abs(measured.ref.x - measured.cur.x - dx) > 1 || Math.abs(measured.ref.height - measured.cur.height - dh) > 1))
            continue;
        // A height difference is a consequence only with evidence of wrapping.
        const wrap = ctx.unmatched.find(({ el }) => {
            const lh = px(el.style.lineHeight);
            return full.includes(el) && el.text && lh > 0 && el.box.y > rows[0].row.box.y &&
                el.box.y < rows[rows.length - 1].row.box.y && dh * dw < 0 && Math.abs(dh / lh - Math.round(dh / lh)) < 0.06 &&
                matches(ctx, { ...el.box, width: Math.min(120, width / 2), height: lh }, dx, 0);
        });
        if (dh && !wrap)
            continue;
        if (wrap)
            ctx.unmatched = ctx.unmatched.filter(u => u !== wrap);
        const boxes = new Set([e, ...rows.map(q => q.row)]);
        const selectors = new Set([...boxes].map(q => q.selector));
        ctx.containerMoves = ctx.containerMoves.filter(m => !boxes.has(m.el));
        ctx.findings = ctx.findings.filter(f => !selectors.has(f.element ?? "") ||
            (f.category !== "position" && !(f.category === "size" && (f.property === "width" || f.property === "width/height"))));
        if (owner !== e) {
            ctx.unmatched = ctx.unmatched.filter(({ el }) => !rows.some(q => el.parent === q.row.index &&
                Math.abs(el.box.x - x - px(q.row.style.paddingLeft) - px(q.row.style.borderTopWidth)) <= 1 &&
                matches(ctx, el.box, dx, q.dy)));
            ctx.spacingContainers.add(owner.index);
        }
        widthFinding(ctx, owner, dx, dw, dh);
        for (const q of rows) {
            for (const a of q.anchors) {
                const onEdge = Math.abs(a.dx - dx) <= 1 || Math.abs(a.dx - dx - dw) <= 1;
                if (onEdge && Math.abs(a.dy - q.dy) <= 1)
                    ctx.explained.add(a.el.index);
            }
        }
    }
}
/** Read the end of the fill across the top padding. When the following
 * sibling moves by whole lines, check if the width or the text changed. */
function wrappingBlock(ctx, el, inner, lh) {
    const bg = parseCssColor(el.style.backgroundColor);
    const b = clip(el.box, ctx.w, ctx.h);
    if (!bg || bg.alpha < 0.98 || !b || b.x === 0 || inner.y - b.y < 5 || b.x + b.width >= ctx.w)
        return false;
    const edge = (buf, y) => {
        const filled = (x) => dist(pixel(buf, ctx.w, x, y), bg.rgb) < 8;
        if (filled(b.x - 1) || !filled(b.x))
            return 0;
        let x = b.x;
        while (x < ctx.w && filled(x))
            x++;
        return x === ctx.w ? 0 : x - b.x;
    };
    const y = Math.floor((b.y + inner.y) / 2);
    const width = edge(ctx.ref, y);
    const dw = width - b.width;
    if (width < 32 || edge(ctx.cur, y) !== b.width || edge(ctx.ref, y + 1) !== width)
        return false;
    const parent = ctx.byIndex.get(el.parent);
    if (!parent)
        return false;
    const next = ctx.anchorsIn(parent).filter(a => a.el.box.y >= b.y + b.height - 1 && Math.abs(a.dx) <= 1)
        .sort((a, b) => a.el.box.y - b.el.box.y)[0];
    if (!next || Math.abs(next.dy) < lh - 1 || Math.abs(next.dy / lh - Math.round(next.dy / lh)) > 0.06)
        return false;
    const sameStart = matches(ctx, { ...inner, width: Math.min(120, inner.width / 2, width / 2), height: lh }, 0, 0);
    if (dw === 0 && !sameStart) {
        // Both horizontal edges stayed put. Check the bottom edge in both
        // images before attributing the vertical offset to this text block.
        const ends = (buf, bottom) => bottom > y && bottom < ctx.h &&
            edge(buf, bottom - 1) === width && edge(buf, bottom) !== width;
        if (!ends(ctx.cur, b.y + b.height) || !ends(ctx.ref, b.y + b.height + next.dy))
            return false;
        const region = { ...b, height: b.height + Math.max(0, next.dy) };
        ctx.flag(region);
        ctx.findings.push(make("content", el, undefined, {
            severity: "medium", confidence: "low", basis: "estimated", region,
            expected: `Text occupying about ${fmt(inner.height + next.dy)} at the same width`,
            actual: `Text occupies ${fmt(inner.height)}`,
            suggestion: `Compare the wording and font of ${el.selector}. Its changed line count explains the shift below.`,
        }));
        explainBelow(ctx, el, next.dy);
        return true;
    }
    if (!sameStart || Math.abs(dw) < 3 || next.dy * dw >= 0)
        return false;
    const outer = ctx.byIndex.get(parent.parent)?.box.width ?? ctx.w;
    const fills = Math.abs(parent.box.x - b.x) <= 1 && Math.abs(parent.box.width - b.width) <= 1 && parent.box.width < outer - 2;
    widthFinding(ctx, fills ? parent : el, 0, dw, next.dy);
    explainBelow(ctx, el, next.dy);
    return true;
}
/** A measured container can consume all the anchors as padding before
 * listGap sees them. Recheck a whole-row displacement with visible ink. */
function leadingRows(ctx) {
    for (const [index, { cur, ref }] of ctx.solved) {
        const dy = ref.height - cur.height;
        if (Math.abs(dy) < 8 || cur.x !== ref.x || cur.y !== ref.y || cur.width !== ref.width)
            continue;
        const parent = ctx.byIndex.get(index);
        if (!parent || ctx.findings.some(f => f.element === parent.selector && f.category === "missing-element"))
            continue;
        const anchors = ctx.descendantsOf.get(index) ?? [];
        if (anchors.length < 2 || !anchors.every(a => a.scale === 1 && !a.dx && Math.abs(a.dy - dy) <= 1))
            continue;
        const rows = ctx.elements.filter(e => e.parent === index);
        if (rows.length < 3 || rows.some((e, i) => i && e.box.y < rows[i - 1].box.y + rows[i - 1].box.height - 1))
            continue;
        const slot = clip({ ...rows[0].box, height: Math.abs(dy) }, ctx.w, ctx.h);
        if (!slot || stdDev(dy > 0 ? ctx.refL : ctx.curL, ctx.w, slot) <= 12)
            continue;
        if (dy < 0 && !ctx.unmatched.some(u => u.el === rows[0]))
            continue;
        if (!listGap(ctx, parent, anchors, new Set(anchors.map(a => a.el.index)), dy))
            continue;
        for (const a of anchors)
            ctx.explained.add(a.el.index);
        ctx.findings = ctx.findings.filter(f => !(f.element === parent.selector && f.property === "padding" &&
            /^padding top ≈ \d+px$/.test(f.expected)));
    }
}
function trailingExtra(ctx, el, box) {
    const s = ctx.solved.get(el.parent);
    if (s && (s.cur.height <= s.ref.height || s.cur.width !== s.ref.width || s.cur.y !== s.ref.y || s.cur.x !== s.ref.x))
        return false;
    if (!s && (!el.text || !el.isLeaf || !ctx.byIndex.has(el.parent)))
        return false;
    const siblings = ctx.elements.filter(e => e.parent === el.parent && e !== el);
    if (!siblings.length || siblings.some(e => e.box.y + e.box.height > el.box.y + 1))
        return false;
    const bottom = Math.max(...siblings.map(e => e.box.y + e.box.height));
    if (s && Math.abs(s.cur.height - s.ref.height - (el.box.y + el.box.height - bottom)) > 1)
        return false;
    const earlier = siblings.flatMap(ctx.anchorsIn);
    if (!earlier.length || earlier.some(a => a.dx || a.dy))
        return false;
    if (!s) {
        // On a transparent list require a regular row pitch and a blank reference.
        const pitch = el.box.y - siblings[siblings.length - 1].box.y;
        if (siblings.length < 2 || pitch < el.box.height - 1 || earlier.length < 2 ||
            siblings.some((e, i) => Math.abs(e.box.x - el.box.x) > 1 || Math.abs(e.box.y + (siblings.length - i) * pitch - el.box.y) > 1) ||
            stdDev(ctx.refL, ctx.w, box) > 4 || stdDev(ctx.curL, ctx.w, box) < 12)
            return false;
    }
    // The shortened container can end halfway through the extra row.
    // Check each side of its boundary for empty space separately.
    const split = s ? Math.max(box.y, Math.min(box.y + box.height, s.ref.y + s.ref.height)) : box.y;
    const strips = [{ ...box, height: split - box.y }, { ...box, y: split, height: box.y + box.height - split }];
    if (strips.some(r => r.height > 0 && dominant(ctx.ref, ctx.w, r).share < 0.98))
        return false;
    const region = s ? { ...s.cur, y: bottom, height: s.cur.y + s.cur.height - bottom } : box;
    ctx.flag(region);
    ctx.findings.push(make("unexpected-element", el, undefined, {
        severity: "medium", confidence: "medium", basis: "estimated", region,
        expected: "No final item in the reference", actual: `Extra item ${el.selector}`,
        suggestion: `Check whether to remove ${el.selector}. The earlier rows are already in place.`,
    }));
    return true;
}
/** Resolve supported causes before displacement grouping consumes their evidence. */
/** Two columns with unequal widths. Require a stationary visible divider on
 * the fixed side and a flexible pane still flush with the outer content edge.
 * A translated pane no longer fills the row. */
function fixedColumnGap(ctx) {
    const groups = new Map();
    for (const e of ctx.elements) {
        const siblings = groups.get(e.parent) ?? [];
        siblings.push(e);
        groups.set(e.parent, siblings);
    }
    for (const [id, kids] of groups) {
        const parent = ctx.byIndex.get(id);
        if (!parent || kids.length !== 2)
            continue;
        const [left, right] = kids.sort((a, b) => a.box.x - b.box.x);
        const l = left.box, r = right.box, border = px(parent.style.borderTopWidth);
        const gap = r.x - l.x - l.width;
        if (gap < 2 || Math.abs(l.y - r.y) > 1 || Math.abs(l.width - r.width) < 3 ||
            Math.abs(l.x - parent.box.x - border - px(parent.style.paddingLeft)) > 1 ||
            Math.abs(r.x + r.width - parent.box.x - parent.box.width + border + px(parent.style.paddingRight)) > 1)
            continue;
        const fixed = l.width < r.width ? left : right;
        const fluid = fixed === left ? right : left;
        const fixedAnchors = ctx.anchorsIn(fixed);
        if (!fixedAnchors.length || fixedAnchors.some(a => a.dx || a.dy || a.scale !== 1) ||
            !rightEdgeAt(ctx, fixed, 0, fixed === right))
            continue;
        const s = ctx.solved.get(fluid.index);
        const anchors = ctx.anchorsIn(fluid);
        if (!anchors.length || anchors.some(a => a.scale !== 1 || a.score < 0.94))
            continue;
        const dx = s ? s.ref.x - s.cur.x : anchors[0].dx;
        const delta = s ? s.cur.width - s.ref.width : dx;
        const dh = s ? s.ref.height - s.cur.height : 0;
        const wrap = dh && dh * delta > 0 ? ctx.unmatched.find(({ el }) => {
            const lh = px(el.style.lineHeight);
            return el.parent === fluid.index && el.isLeaf && el.text && lh > 0 &&
                Math.abs(dh / lh - Math.round(dh / lh)) < 0.05 && el.box.height >= 2 * lh &&
                matches(ctx, { ...el.box, width: Math.min(140, el.box.width), height: lh }, dx, 0) &&
                anchors.some(a => a.el.box.y >= el.box.y + el.box.height && Math.abs(a.dy - dh) <= 1);
        }) : undefined;
        if (Math.abs(delta) < 3 || gap + delta < 0 || Math.abs(dx - (fixed === left ? delta : 0)) > 1 ||
            (!s && (fixed === right || anchors.length < 2 || !anchors.some(a => a.el.box.width >= fluid.box.width - 2))) ||
            anchors.some(a => Math.abs(a.dx - dx) > 1 ||
                Math.abs(a.dy - (wrap && a.el.box.y >= wrap.el.box.y + wrap.el.box.height ? dh : 0)) > 1))
            continue;
        if (s && (Math.abs(s.ref.y - s.cur.y) > 1 || (Math.abs(dh) > 1 && !wrap)))
            continue;
        if (ctx.findings.some(f => f.element === parent.selector && f.property === "gap"))
            continue;
        const region = union([l, r]);
        ctx.containerMoves = ctx.containerMoves.filter(m => m.el !== fluid);
        ctx.findings = ctx.findings.filter(f => f.element !== fluid.selector ||
            !(f.category === "position" || (f.category === "size" && (f.property === "width" || (wrap && f.property === "width/height")))));
        if (wrap) {
            ctx.unmatched = ctx.unmatched.filter(u => u !== wrap);
            // The other column stretched to the new row height too. Only demote a
            // bottom-only estimate when the measured height accounts for all of it.
            for (const f of ctx.findings)
                if (f.element === fixed.selector && f.property === "padding" &&
                    f.actual === `padding bottom ${fixed.style.paddingBottom}` && Math.abs(fixed.box.height - fluid.box.height) <= 1 &&
                    f.expected === `padding bottom ≈ ${fmt(Math.max(0, px(fixed.style.paddingBottom) + dh))}`)
                    f.severity = "low";
        }
        for (const a of anchors)
            ctx.explained.add(a.el.index);
        ctx.flag(region);
        ctx.findings.push(make("spacing", parent, "gap", {
            severity: severityForPx(Math.abs(delta)), confidence: "medium", basis: "estimated", region,
            expected: `column gap ≈ ${fmt(gap + delta)}`, actual: `column gap ${fmt(gap)}`,
            suggestion: `Check column-gap or the adjoining margin on ${parent.selector}. The edge of ${fixed.selector} stayed fixed. The remaining width of ${fluid.selector} follows from the gap.`,
        }));
    }
}
export function reportFlow(ctx) {
    fixedColumnGap(ctx);
    leadingRows(ctx);
    alignedWidths(ctx);
    ctx.unmatched = ctx.unmatched.filter(({ el, box }) => {
        if (trailingExtra(ctx, el, box))
            return false;
        const lh = px(el.style.lineHeight);
        if (!el.text || !el.isLeaf || lh < 5 || el.box.height < lh - 1)
            return true;
        const border = px(el.style.borderTopWidth);
        const inner = {
            x: el.box.x + border + px(el.style.paddingLeft), y: el.box.y + border + px(el.style.paddingTop),
            width: el.box.width - 2 * border - px(el.style.paddingLeft) - px(el.style.paddingRight),
            height: el.box.height - 2 * border - px(el.style.paddingTop) - px(el.style.paddingBottom),
        };
        const lines = Math.round(inner.height / lh);
        if (lines < 1 || Math.abs(inner.height - lines * lh) > 1 || inner.width < 8)
            return true;
        if (lines >= 2 && pitchChange(ctx, el, inner, lh, lines))
            return false;
        return !wrappingBlock(ctx, el, inner, lh);
    });
    // A short block (two or three lines) whose lines sit a little further apart in the reference
    // is still found as a whole, a few pixels off: half the difference for the first line, one and a
    // half for the second. Its lines are checked one by one before that is reported as a move.
    for (const a of ctx.anchors.values()) {
        const el = a.el;
        if (a.scale !== 1 || a.dx !== 0 || a.dy === 0 || ctx.explained.has(el.index) || !el.text || !el.isLeaf)
            continue;
        const lh = px(el.style.lineHeight);
        if (lh < 5 || Math.abs(a.dy) > lh)
            continue;
        const border = px(el.style.borderTopWidth);
        const inner = {
            x: el.box.x + border + px(el.style.paddingLeft), y: el.box.y + border + px(el.style.paddingTop),
            width: el.box.width - 2 * border - px(el.style.paddingLeft) - px(el.style.paddingRight),
            height: el.box.height - 2 * border - px(el.style.paddingTop) - px(el.style.paddingBottom),
        };
        const lines = Math.round(inner.height / lh);
        if (lines < 2 || Math.abs(inner.height - lines * lh) > 1 || inner.width < 8)
            continue;
        if (pitchChange(ctx, el, inner, lh, lines))
            ctx.explained.add(el.index);
    }
}
