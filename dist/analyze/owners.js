import { MATCH } from "./constants.js";
import { fmt, make, severityForPx } from "./findings.js";
import { clip, union } from "./geometry.js";
import { dist, dominant, pixel, px } from "./pixels.js";
import { base } from "./rows.js";
/**
 * Who owns a width.
 *
 * A block that fills its parent has no width of its own: it is as wide as the parent's content
 * box, and so on up, until an element that is narrower than its parent (a `max-width`, a `width`, a
 * flex or grid item). That element owns the width of everything that fills it. When boxes are
 * wider or narrower in the reference, the fix belongs on the owner, not on each box.
 */
const contentBox = (e) => {
    const bw = px(e.style.borderTopWidth);
    const x = e.box.x + bw + px(e.style.paddingLeft);
    return { x, width: e.box.x + e.box.width - bw - px(e.style.paddingRight) - x };
};
/** True when `e` spans the content width of `p`. */
const fills = (e, p) => {
    const c = contentBox(p);
    return Math.abs(e.box.x - c.x) <= 1 && Math.abs(e.box.width - c.width) <= 1;
};
/** The ancestors `e` fills, nearest first, up to (and including) the one that owns its width. */
export function fillChain(ctx, e) {
    const chain = [];
    let at = e;
    for (let p = ctx.byIndex.get(at.parent); p && fills(at, p); p = ctx.byIndex.get(at.parent)) {
        chain.push(p);
        at = p;
    }
    return chain;
}
/** Boxes measured in both images whose width differs: containers, and leaves with a fill of their own. */
function resizedBoxes(ctx) {
    const out = [];
    for (const [index, s] of ctx.solved) {
        const el = ctx.byIndex.get(index);
        if (el && Math.abs(s.ref.width - s.cur.width) >= 3)
            out.push({ el, dL: s.ref.x - s.cur.x, dW: s.ref.width - s.cur.width });
    }
    for (const a of ctx.anchors.values()) {
        if (!a.self || a.score < MATCH || a.scale !== 1 || ctx.solved.has(a.el.index))
            continue;
        const dW = a.refBox.width - a.box.width;
        if (Math.abs(dW) >= 3 && a.box.width === a.el.box.width)
            out.push({ el: a.el, dL: a.dx, dW });
    }
    return out;
}
const isWidth = (f) => f.category === "size" && (f.property === "width" || f.property === "width/height");
/**
 * Boxes that fill a transparent owner and are all wider or narrower by the same amount, with their
 * left edges off by the same amount: the owner's width changed. One width finding on the owner
 * replaces the width and position findings of the boxes, and the located content that kept its
 * place against the owner's left edge, right edge or centre is explained by it.
 */
export function liftWidths(ctx) {
    const groups = new Map();
    for (const m of resizedBoxes(ctx)) {
        const chain = fillChain(ctx, m.el);
        const owner = chain[chain.length - 1];
        // A box that owns its width keeps its own finding. An owner with a box of its own was measured
        // itself (see dropFollowerWidths). The page is as wide as the viewport: nothing to fix there.
        if (!owner || chain.some((p) => ctx.solved.has(p.index)) || owner.box.width >= ctx.w - 1)
            continue;
        groups.set(owner.index, [...(groups.get(owner.index) ?? []), m]);
    }
    for (const [index, members] of groups) {
        const owner = ctx.byIndex.get(index);
        const { dL, dW } = members[0];
        if (!members.every((m) => Math.abs(m.dL - dL) <= 2 && Math.abs(m.dW - dW) <= 2))
            continue;
        const box = clip(owner.box, ctx.w, ctx.h);
        if (!box || owner.box.width + dW < 8)
            continue;
        // Other content that the design shows past the sides it would have: only the boxes are narrower, not what is around them.
        const [x0, x1] = [owner.box.x + dL, owner.box.x + dL + owner.box.width + dW];
        const own = new Set(members.map((m) => m.el.index));
        if (dW < 0 && (ctx.descendantsOf.get(owner.index) ?? []).some((a) => a.scale === 1 && a.score >= MATCH && !own.has(a.el.index) && !ctx.ancestors(a.el).some((e) => own.has(e.index)) && (a.refInk.x < x0 - 3 || a.refInk.x + a.refInk.width > x1 + 3)))
            continue;
        const dR = dL + dW;
        const selectors = new Set(members.map((m) => m.el.selector));
        const moved = new Set(members.map((m) => m.el.index));
        ctx.findings = ctx.findings.filter((f) => !(f.element && selectors.has(f.element) && (isWidth(f) || f.category === "position")));
        ctx.containerMoves = ctx.containerMoves.filter((m) => !moved.has(m.el.index));
        // Content that sits against the left edge, the right edge or the centre of the owner follows it.
        for (const a of ctx.descendantsOf.get(owner.index) ?? []) {
            if (a.scale !== 1 || Math.abs(a.dy) > 1)
                continue;
            if ([dL, dR, (dL + dR) / 2].some((v) => Math.abs(a.dx - v) <= 1)) {
                ctx.explained.add(a.el.index);
                ctx.flag(a.ink, a.refInk);
            }
        }
        for (const m of members)
            ctx.explained.add(m.el.index);
        // Text inside it wraps at other words; reportText marks that as a side effect.
        ctx.spacingContainers.add(owner.index);
        const refBox = { ...owner.box, x: owner.box.x + dL, width: owner.box.width + dW };
        const region = clip(union([owner.box, refBox]), ctx.w, ctx.h) ?? box;
        ctx.flag(region);
        const n = Math.abs(dW);
        const centred = Math.abs(2 * dL + dW) <= 2;
        const names = [...selectors];
        const who = names.length === 1 ? names[0] : `${names.length} boxes in it (${names[0]} and ${names.length - 1} more)`;
        ctx.findings.push(make("size", owner, "width", {
            severity: severityForPx(n),
            confidence: "medium",
            basis: "estimated",
            region,
            expected: `width ≈ ${fmt(owner.box.width + dW)}`,
            actual: `width ${fmt(owner.box.width)}`,
            suggestion: `Make ${owner.selector} about ${n}px ${dW > 0 ? "wider" : "narrower"} (its width or max-width${centred ? ", or its side padding: on a centred box the two look the same" : ""}). ` +
                `${who} ${names.length === 1 ? "fills" : "fill"} it and ${names.length === 1 ? "is" : "are each"} ${n}px ${dW > 0 ? "wider" : "narrower"} in the reference; do not resize or move ${names.length === 1 ? "it" : "them"}.`,
        }));
    }
}
/**
 * Leftmost and rightmost column of `r` that holds something other than the band's own colour: the
 * colour at its left edge, outside the centred box (the box's own fill can cover most of the band).
 */
function extent(buf, w, r) {
    const bg = dominant(buf, w, { ...r, width: Math.min(2, r.width) }).color;
    let left = -1;
    let right = -1;
    for (let x = r.x; x < r.x + r.width; x++) {
        let n = 0;
        for (let y = r.y; y < r.y + r.height && n < 2; y++)
            if (dist(pixel(buf, w, x, y), bg) >= 10)
                n++;
        if (n < 2)
            continue;
        if (left < 0)
            left = x;
        right = x;
    }
    return left < 0 ? null : { left, right };
}
/**
 * A centred box without an edge of its own (a text column with a max-width) whose located content
 * all sits the same distance left or right in the reference. A moved box would take its right
 * side along; when what is drawn in its rows ends on the other side instead (further right where
 * the content starts further left), the box is wider or narrower there, by twice the shift.
 */
export function centredWidths(ctx) {
    const { w, h } = ctx;
    const done = new Set(ctx.findings.filter(isWidth).map((f) => f.element));
    for (const el of ctx.elements) {
        if (el.isLeaf || ctx.solved.has(el.index) || done.has(el.selector))
            continue;
        const p = ctx.byIndex.get(el.parent);
        const outer = p ? contentBox(p) : { x: 0, width: w };
        if (el.box.width > outer.width - 16 || Math.abs(2 * (el.box.x - outer.x) + el.box.width - outer.width) > 2)
            continue;
        const located = (ctx.descendantsOf.get(el.index) ?? []).filter((a) => a.scale === 1 && a.score >= MATCH);
        if (located.length === 0)
            continue;
        // Nothing else in its rows: what is drawn there, in either image, belongs to this box.
        const band = clip({ x: outer.x, y: el.box.y, width: outer.width, height: el.box.height }, w, h);
        const now = band && extent(ctx.cur, w, band);
        const then = band && extent(ctx.ref, w, band);
        if (!band || !now || !then || now.left < el.box.x - 1 || now.right > el.box.x + el.box.width)
            continue;
        // Items centred in a row that has room left: they sit where they do at any width of the box.
        const lay = el.layout;
        if (lay && /^(?:inline-)?(?:flex|grid)$/.test(lay.display) && lay.justifyContent === "center" && now.left - (el.box.x + lay.border[3] + lay.padding[3]) >= 3)
            continue;
        // What is drawn starts further left and ends further right (or the reverse): both edges moved.
        const dx = then.left - now.left;
        const right = then.right - now.right;
        if (Math.abs(dx) < 3 || el.box.width - 2 * dx < 8 || Math.sign(right) !== -Math.sign(dx) || Math.abs(right) < Math.abs(dx) / 2)
            continue;
        // Located content agrees: something kept its place against the left edge, and most of what
        // kept its row moved no further than the edges did (content against either edge or the centre,
        // and grid or flex tracks that share the width in proportion). Content that only grew (centred
        // text in a larger font) is not located at scale 1 and does not count.
        const onEdge = (a) => Math.abs(a.dx) <= Math.abs(dx) + 1;
        const level = located.filter((a) => Math.abs(a.dy) <= 1);
        if (!located.some((a) => Math.abs(a.dx - dx) <= 1) || 2 * level.filter(onEdge).length < level.length)
            continue;
        const dW = -2 * dx;
        // Content below text that wraps differently moved down or up as well; without such text only
        // content that kept its height is explained.
        const rewrapped = ctx.unmatched.some((u) => u.el.text && ctx.ancestors(u.el).includes(el) && u.el.box.height >= 1.5 * px(u.el.style.lineHeight));
        for (const a of located) {
            if ((!rewrapped && Math.abs(a.dy) > 1) || (Math.abs(a.dy) <= 1 && !onEdge(a)))
                continue;
            ctx.explained.add(a.el.index);
            ctx.flag(a.ink, a.refInk);
        }
        ctx.spacingContainers.add(el.index);
        const region = clip(union([el.box, { ...el.box, x: el.box.x + dx, width: el.box.width + dW }]), w, h) ?? band;
        ctx.flag(region);
        const n = Math.abs(dW);
        ctx.findings.push(make("size", el, "width", {
            severity: severityForPx(n),
            confidence: "medium",
            basis: "estimated",
            region,
            expected: `width ≈ ${fmt(el.box.width + dW)}`,
            actual: `width ${fmt(el.box.width)}`,
            suggestion: `Make ${el.selector} about ${n}px ${dW > 0 ? "wider" : "narrower"} (its width or max-width, or its side padding: on a centred box the two look the same). ` +
                `Its content starts ${Math.abs(dx)}px further ${dx > 0 ? "right" : "left"} in the reference and ends on the other side, so the box changed width; it did not move. What fills it, and text in it, changes with it.`,
        }));
    }
}
/**
 * Everything located inside a box that spans the viewport sits the same distance left or right in
 * the reference. The box cannot have moved sideways, so its content moved inside it: its side
 * padding changed. One padding finding replaces a move finding per child.
 */
export function insetPadding(ctx) {
    const { w, h } = ctx;
    const cands = ctx.elements.filter((e) => !e.isLeaf && e.box.x <= 0 && e.box.width >= w).sort((a, b) => b.depth - a.depth);
    for (const c of cands) {
        const located = (ctx.descendantsOf.get(c.index) ?? []).filter((a) => a.scale === 1 && a.score >= MATCH);
        if (located.length < 3)
            continue;
        const inner = contentBox(c);
        // The content is spread over several children, or over one that fills the box: a single
        // narrower child that holds it all moved itself (a margin, a transform), which is not padding.
        const holders = ctx.elements.filter((e) => e.parent === c.index && ctx.anchorsIn(e).length > 0);
        if (holders.length === 0 || (holders.length === 1 && !fills(holders[0], c)))
            continue;
        const atRight = (b) => b.x + b.width >= inner.x + inner.width - 2 && b.width < inner.width / 2;
        const lead = located.filter((a) => !atRight(a.el.box));
        if (lead.length < 3)
            continue;
        const dx = lead[0].dx;
        if (Math.abs(dx) < 3 || !lead.every((a) => a.dx === dx && Math.abs(a.dy) <= 1))
            continue;
        // Content against the right edge stays, or mirrors the shift when both sides changed.
        const tail = located.filter((a) => atRight(a.el.box));
        const mirrored = tail.length > 0 && tail.every((a) => Math.abs(a.dx + dx) <= 1 && Math.abs(a.dy) <= 1);
        if (tail.length > 0 && !mirrored && !tail.every((a) => a.dx === 0 && a.dy === 0))
            continue;
        const boxes = [...ctx.solved].filter(([index]) => {
            const e = ctx.byIndex.get(index);
            return e !== undefined && e.index !== c.index && ctx.ancestors(e).includes(c);
        });
        // A box that fills the content width is narrower or wider with it: by the shift when only the
        // left padding changed, by twice the shift when both sides did. Any other box keeps its width.
        let bothSides = false;
        const consistent = boxes.every(([index, s]) => {
            if (Math.abs(s.ref.x - s.cur.x - dx) > 1 || Math.abs(s.ref.y - s.cur.y) > 1)
                return false;
            const dWidth = s.ref.width - s.cur.width;
            if (Math.abs(dWidth) <= 1)
                return true;
            const e = ctx.byIndex.get(index);
            if (!(e.parent === c.index ? fills(e, c) : fillChain(ctx, e).includes(c)))
                return false;
            if (Math.abs(dWidth + 2 * dx) <= 2)
                bothSides = true;
            return Math.abs(dWidth + 2 * dx) <= 2 || Math.abs(dWidth + dx) <= 2;
        });
        if (!consistent)
            continue;
        // Content at the right edge that stayed says the right padding did not change.
        if (bothSides && tail.length > 0 && !mirrored)
            continue;
        const pl = px(c.style.paddingLeft);
        const pr = px(c.style.paddingRight);
        if (pl + dx < -1)
            continue;
        const box = clip(c.box, w, h);
        if (!box)
            continue;
        for (const a of located) {
            ctx.explained.add(a.el.index);
            ctx.flag(a.ink, a.refInk);
        }
        const moved = new Set(boxes.map(([index]) => index));
        const selectors = new Set(boxes.map(([index]) => ctx.byIndex.get(index).selector));
        ctx.findings = ctx.findings.filter((f) => !(f.category === "position" && f.element && selectors.has(f.element)));
        ctx.containerMoves = ctx.containerMoves.filter((m) => !moved.has(m.el.index));
        const two = mirrored || bothSides;
        const sides = two ? [`right ≈ ${fmt(Math.max(0, pr + dx))}`, `left ≈ ${fmt(Math.max(0, pl + dx))}`] : [`left ≈ ${fmt(Math.max(0, pl + dx))}`];
        const actual = two ? `padding right ${fmt(pr)}, left ${fmt(pl)}` : `padding left ${fmt(pl)}`;
        ctx.flag(box);
        ctx.findings.push(make("spacing", c, "padding", {
            severity: severityForPx(Math.abs(dx)),
            confidence: "medium",
            basis: "estimated",
            region: box,
            expected: `padding ${sides.join(", ")}`,
            actual,
            suggestion: `Adjust the side padding of ${c.selector}: ${sides.join(", ")}. Everything in it sits ${Math.abs(dx)}px further ${dx > 0 ? "right" : "left"} in the reference, and the box itself spans the page, so it did not move; do not move its children one by one.`,
        }));
        return;
    }
}
/**
 * A width finding on a box that fills an ancestor which has a padding or width finding of its own
 * says the same thing twice, on the wrong element: the box is wider or narrower because the
 * ancestor's content box is. The ancestor's finding stays.
 */
export function dropFollowerWidths(ctx) {
    const bySelector = new Map(ctx.elements.map((e) => [e.selector, e]));
    const cause = (p) => ctx.findings.some((f) => f.element === p.selector && (isWidth(f) || (f.category === "spacing" && f.property === "padding" && /\b(left|right)\b/.test(f.expected))));
    /** Reference minus current width, read back from the texts of a width finding. */
    const delta = (f) => Number(/(-?\d+(?:\.\d+)?)px/.exec(f.expected)?.[1]) - Number(/(-?\d+(?:\.\d+)?)px/.exec(f.actual)?.[1]);
    /**
     * Boxes of one rule under one parent with the same width share its cause: a width finding on one
     * of them that is as large as the follower's is the cause for a box that fills another of them.
     */
    const twinCause = (p, d) => Number.isFinite(d) &&
        ctx.elements.some((e) => e.index !== p.index && e.parent === p.parent && base(e.selector) === base(p.selector) && Math.abs(e.box.width - p.box.width) <= 1 &&
            ctx.findings.some((f) => f.element === e.selector && isWidth(f) && f.property === "width" && Math.abs(delta(f) - d) <= 2));
    ctx.findings = ctx.findings.filter((f) => {
        if (!isWidth(f) || f.property !== "width" || !f.element)
            return true;
        const el = bySelector.get(f.element);
        if (!el)
            return true;
        const chain = fillChain(ctx, el);
        return !chain.some(cause) && !chain.some((p) => twinCause(p, delta(f)));
    });
}
