import { DEFAULT_TIME_BUDGET_MS, FLAT_PAD, MATCH, MAX_SAMPLES, MAX_SEARCHES, SCALES, STRONG, WIDE_RADIUS } from "./constants.js";
import { area, clip, inset } from "./geometry.js";
import { dist, inkBox, parseCssColor, pixel, px, stdDev } from "./pixels.js";
import { makeTemplate, ncc, placer, scoreAt, search } from "./search.js";
import { sameLines } from "../smoothing.js";
/** After this many elements in a row that no size fits, the size is not searched for the rest of their rule. */
const MAX_SCALE_MISSES = 12;
const ruleOf = (el) => el.selector.replace(/:nth-of-type\(\d+\)/g, "").replace(/ >> nth=\d+/g, "");
/** Fewest rows of a line of text cut by the end of the picture that say which line it is. */
const MIN_CUT_ROWS = 9;
/**
 * The text of a text leaf with its own opaque background (button, badge), inside its border and
 * rounded corners (which differ from the background but are not text). Null for other elements,
 * and when the ink fills the whole box (not text on a background: matched whole).
 */
function textInkOf(ctx, el, box) {
    const bg = parseCssColor(el.style.backgroundColor);
    if (!bg || bg.alpha <= 0.95 || !el.isLeaf || !el.text)
        return null;
    const bw = Math.ceil(px(el.style.borderTopWidth));
    const inner = bw > 0 ? inset(box, bw) : box;
    const t = inner ? inkBox(ctx.cur, ctx.w, inner, Math.max(0, px(el.style.borderTopLeftRadius) - bw)) : null;
    return t && (t.width < box.width - 4 || t.height < box.height - 4) ? t : null;
}
/**
 * The anchor of `el` when its content is known to sit (dx, dy) away in the reference: used when a
 * layout as a whole tells where an element went, which its own pixels alone could not.
 */
export function anchorAt(ctx, el, box, dx, dy, score) {
    const move = (r) => ({ ...r, x: r.x + dx, y: r.y + dy });
    const text = textInkOf(ctx, el, box);
    const bg = parseCssColor(el.style.backgroundColor);
    const ink = text || (bg !== null && bg.alpha > 0.95) ? box : (inkBox(ctx.cur, ctx.w, box) ?? box);
    return { el, box, refBox: move(box), ink, refInk: move(ink), dx, dy, score, scale: 1, ...(text ? { self: { ink: text, refInk: move(text) } } : {}) };
}
/** Whether the two pictures differ within the box, and nowhere but in its corners. */
function onlyCorners({ ref, cur, w }, box) {
    const side = Math.floor(0.3 * Math.min(box.width, box.height));
    let off = 0;
    for (let y = 0; y < box.height; y++) {
        const edge = y < side || y >= box.height - side;
        for (let x = 0; x < box.width; x++) {
            if (dist(pixel(ref, w, box.x + x, box.y + y), pixel(cur, w, box.x + x, box.y + y)) <= 12)
                continue;
            if (!edge || (x >= side && x < box.width - side))
                return false;
            off++;
        }
    }
    return off > 0;
}
/** A match at another size that says something only when others of its rule agree. */
const ALMOST = 0.7;
/**
 * Steps 1, 1a and 1b: locate every textured element of the implementation in the reference.
 * Fills ctx.anchors (located elements) and ctx.unmatched (elements not found), and marks text
 * that changed rather than moved in ctx.textChanged.
 */
export function locateElements(ctx) {
    const { input, ref, cur, w, h, elements, radius, deadline, warnings, refL, curL, byIndex, canvasArea, hasDiff, anchors, textChanged, wideSearched } = ctx;
    // 1. Locate textured leaf elements in the reference.
    let unmatched = [];
    let searches = 0;
    let skipped = 0;
    /** Displacements of elements already located at scale 1, tried directly before a full search. */
    const shifts = new Map();
    const noteShift = (dx, dy) => {
        if (dx === 0 && dy === 0)
            return;
        const e = shifts.get(`${dx},${dy}`);
        if (e)
            e.n++;
        else
            shifts.set(`${dx},${dy}`, { dx, dy, n: 1 });
    };
    /**
     * A displacement shared by at least two located elements that also fits `t` well (and clearly
     * better than staying put, the rule search() uses for near-ties). Costs a few comparisons
     * instead of a full search, so a layout shift on a long page does not use up MAX_SEARCHES.
     */
    const sharedShift = (t) => {
        const common = [...shifts.values()].filter((s) => s.n >= 2).sort((a, b) => b.n - a.n).slice(0, 3);
        if (common.length === 0)
            return null;
        const tpl = makeTemplate(curL, w, t, 1, MAX_SAMPLES);
        if (!tpl)
            return null;
        const still = ncc(tpl, refL, w, t.x, t.y);
        let hit = null;
        const at = placer(curL, refL, w, h, t);
        for (const s of common) {
            // At the end of the picture only a part of it is on both: a row cut by the fold is then not taken for the row above it.
            const x = Math.max(t.x, -s.dx);
            const y = Math.max(t.y, -s.dy);
            const part = { x, y, width: Math.min(t.x + t.width, w - s.dx) - x, height: Math.min(t.y + t.height, h - s.dy) - y };
            const whole = part.width === t.width && part.height === t.height;
            if (!whole && (part.width < Math.max(8, t.width / 2) || part.height < Math.max(6, t.height / 2)))
                continue;
            const m = whole ? at(s.dx, s.dy) : scoreAt(curL, refL, w, h, part, s.dx, s.dy);
            if (m && m.score >= STRONG && m.score > still + 0.02 && (!hit || m.score > hit.m.score))
                hit = { dx: s.dx, dy: s.dy, m, part };
        }
        return hit;
    };
    /** The first letters are the same in both: the line did not get another first word, its letters stand further apart. */
    const sameStart = (ic, ir, size) => {
        const first = makeTemplate(curL, w, { ...ic, width: Math.min(ic.width, Math.round(1.5 * size)) }, 1, MAX_SAMPLES);
        return !!first && [-1, 0, 1].some((d) => ir.x + d >= 0 && ir.x + d + first.tw <= w && ir.y + first.th <= h && ncc(first, refL, w, ir.x + d, ir.y) >= 0.9);
    };
    /**
     * The text of a matched element changed rather than moved: "Pro plan" became "Pro plan!" in
     * right-aligned or centred text, so the common part matched a few px to the side. The visible
     * text is then wider or narrower in the reference with its right edge (or centre) in place,
     * and the match offset is exactly what that width change predicts. Returns the reference ink.
     */
    const changedText = (el, box, dx, dy, size) => {
        if (dx === 0 || Math.abs(dy) > 1)
            return null;
        // Glyphs overhang their box by a px or two; the extra room keeps real text clear of the edges.
        const m = Math.abs(dx) + 4;
        let r = clip({ x: box.x - m, y: box.y, width: box.width + 2 * m, height: box.height }, w, h);
        // The sides of the card it is in are no ink of the text.
        for (let p = byIndex.get(el.parent); r && p; p = byIndex.get(p.parent)) {
            const line = Math.ceil(px(p.style.borderTopWidth));
            if (line <= 0 && (parseCssColor(p.style.backgroundColor)?.alpha ?? 0) < 0.5)
                continue;
            const [x0, x1] = [Math.max(r.x, Math.round(p.box.x) + line + 1), Math.min(r.x + r.width, Math.round(p.box.x + p.box.width) - line - 1)];
            if (x0 <= box.x && x1 >= box.x + box.width)
                r = { ...r, x: x0, width: x1 - x0 };
            break;
        }
        if (!r)
            return null;
        const ic = inkBox(cur, w, r);
        const ir = inkBox(ref, w, r);
        if (!ic || !ir)
            return null;
        // Ink that reaches the edge of the widened window is a neighbour cut off by it: the shared edge
        // is then the window's, not the text's.
        const cut = (b) => b.x <= r.x || b.x + b.width >= r.x + r.width;
        if (cut(ic) || cut(ir))
            return null;
        // On the page the text is in its box. Ink further out is a line beside it, such as the side of the
        // card, which stays while the text moves.
        if (ic.x < box.x - 3 || ic.x + ic.width > box.x + box.width + 3)
            return null;
        const dW = ir.width - ic.width;
        if (Math.abs(dW) < 2)
            return null;
        const rightHeld = Math.abs(ir.x + ir.width - (ic.x + ic.width)) <= 1 && Math.abs(dx + dW) <= 2;
        // Centred text that changes width moves both ink edges; left-aligned text that only grew a
        // little (letter-spacing) keeps its left edge and is not centred text.
        const bothMoved = ir.x !== ic.x && ir.x + ir.width !== ic.x + ic.width;
        const centreHeld = bothMoved && Math.abs(ir.x + ir.width / 2 - (ic.x + ic.width / 2)) <= 1 && Math.abs(dx + dW / 2) <= 2;
        // Another first word or number ("12 boats" for "8 boats"): the text starts at the same place, and the
        // end of the line, which matched, lies further along by what the text is longer.
        // A "1" starts a little later in its place than a "9".
        const leftHeld = Math.abs(ir.x - ic.x) <= Math.max(1, 0.12 * size) && Math.abs(ir.x + ir.width - (ic.x + ic.width) - dx) <= 1 && !sameStart(ic, ir, size);
        const centreEnd = bothMoved && Math.abs(ir.x + ir.width / 2 - (ic.x + ic.width / 2)) <= 1 && Math.abs(dx - dW / 2) <= 2;
        return rightHeld || centreHeld || leftHeld || centreEnd ? ir : null;
    };
    /**
     * The implementation with each pixel averaged with its right (x) or lower (y) neighbour, built on
     * first use. Content drawn half a pixel off splits its anti-aliasing over two columns or rows and
     * matches no whole-pixel offset; averaged this way it lines up with the reference again.
     */
    let halfX = null;
    let halfY = null;
    // Content drawn half a pixel off on both axes (a diagonal fractional offset) spreads its
    // anti-aliasing over a 2x2 block: the average of each pixel with its right, lower and lower-right
    // neighbours lines it up again.
    let halfXY = null;
    const halfShift = (t) => {
        if (!halfX || !halfY || !halfXY) {
            halfX = new Float32Array(curL.length);
            halfY = new Float32Array(curL.length);
            halfXY = new Float32Array(curL.length);
            for (let i = 0; i < curL.length; i++) {
                const right = (i + 1) % w !== 0;
                const below = i + w < curL.length;
                halfX[i] = right ? (curL[i] + curL[i + 1]) / 2 : curL[i];
                halfY[i] = below ? (curL[i] + curL[i + w]) / 2 : curL[i];
                halfXY[i] = right && below ? (curL[i] + curL[i + 1] + curL[i + w] + curL[i + w + 1]) / 4 : halfX[i];
            }
        }
        // Text is positioned at sub-pixel precision along x but snapped to whole pixels along y, so
        // half a pixel on one axis can come with a whole pixel on the other: every buffer is tried at
        // every offset of up to one pixel.
        let best = null;
        for (const buf of [halfX, halfY, halfXY]) {
            const at = placer(buf, refL, w, h, t);
            for (const d of [-1, 0, 1]) {
                for (const e of [-1, 0, 1]) {
                    const m = at(d, e);
                    if (m && (!best || m.score > best.score))
                        best = m;
                }
            }
        }
        return best && best.score >= STRONG ? { refBox: t, score: best.score } : null;
    };
    /** How many elements of a rule matched at no other size: a list of paragraphs that all fail is not tried to its end. */
    const noScale = new Map();
    /** Per rule, the size at which texts matched almost: letters drawn on whole pixels are no exact enlargement. */
    const almost = new Map();
    for (const el of elements) {
        if (!el.isLeaf && !el.text)
            continue;
        const box = clip(el.box, w, h);
        if (!box || box.width < 4 || box.height < 4 || area(box) < 64)
            continue;
        if (area(box) > canvasArea * 0.4)
            continue;
        // A flat leaf (bar, divider, dot, empty badge) has no texture of its own. It is matched with a
        // few pixels of its surroundings, so its edges locate it.
        let flat = null;
        if (stdDev(curL, w, box) < 6) {
            if (!el.isLeaf || el.text)
                continue;
            flat = clip({ x: box.x - FLAT_PAD, y: box.y - FLAT_PAD, width: box.width + 2 * FLAT_PAD, height: box.height + 2 * FLAT_PAD }, w, h);
            // Unchanged flat leaves stay out of the analysis, as before.
            if (!flat || stdDev(curL, w, flat) < 6 || !hasDiff(flat))
                continue;
        }
        const bg = parseCssColor(el.style.backgroundColor);
        const ownBg = bg !== null && bg.alpha > 0.95;
        // Elements with their own background are matched whole; others by their visible content.
        // A text leaf with its own background (button, badge) is matched by its text: matched whole, a
        // narrower button fits anywhere inside the wider reference one and a padding change reads as a move.
        const textInk = !flat && ownBg ? textInkOf(ctx, el, box) : null;
        const tbox = flat ?? textInk ?? (ownBg ? box : (inkBox(cur, w, box) ?? box));
        const whole = tbox;
        /** Located at scale 1, displaced by (dx, dy); `m` is where the template sits in the reference. */
        const located = (dx, dy, m, tbox = whole) => {
            const refBox = { ...box, x: box.x + dx, y: box.y + dy };
            return {
                el,
                box,
                refBox,
                // The whole element (background included) is its visible content for enclosing containers;
                // a flat element's surroundings are not.
                ink: textInk || flat ? box : tbox,
                refInk: textInk || flat ? refBox : m.refBox,
                dx,
                dy,
                score: m.score,
                scale: 1,
                ...(textInk ? { self: { ink: tbox, refInk: m.refBox } } : {}),
            };
        };
        /** Record a scale-1 match; text that changed rather than moved is kept in place. */
        const keep = (a) => {
            const changed = !flat && !textInk && el.text ? changedText(el, box, a.dx, a.dy, px(el.style.fontSize)) : null;
            if (changed) {
                textChanged.add(el.index);
                anchors.set(el.index, { ...a, refBox: box, refInk: changed, dx: 0, dy: 0 });
                return;
            }
            noteShift(a.dx, a.dy);
            anchors.set(el.index, a);
        };
        if (!flat && !hasDiff(box)) {
            anchors.set(el.index, {
                el,
                box,
                refBox: box,
                ink: textInk ? box : tbox,
                refInk: textInk ? box : tbox,
                dx: 0,
                dy: 0,
                score: 1,
                scale: 1,
                ...(textInk ? { self: { ink: textInk, refInk: textInk } } : {}),
            });
            continue;
        }
        const shared = sharedShift(tbox);
        if (shared) {
            keep(located(shared.dx, shared.dy, shared.m, shared.part));
            continue;
        }
        // A few rows of a line of text, the rest below the fold, look like many other lines.
        if (el.text && !textInk && el.box.y + el.box.height > h && tbox.y + tbox.height >= h && tbox.height < MIN_CUT_ROWS)
            continue;
        if (searches >= MAX_SEARCHES || Date.now() > deadline) {
            skipped++;
            continue;
        }
        searches++;
        const m = search(curL, refL, w, h, tbox, radius);
        let best = null;
        if (m && m.score >= MATCH) {
            const mdx = m.refBox.x - tbox.x;
            const mdy = m.refBox.y - tbox.y;
            // A weak match somewhere else ("$80.00" against the "0.00" of "$1,200.00" in the row above)
            // loses to the element itself drawn half a pixel off where it is.
            const halfHere = m.score < STRONG && (mdx !== 0 || mdy !== 0) ? halfShift(tbox) : null;
            if (halfHere && halfHere.score > m.score)
                keep(located(0, 0, halfHere));
            else
                keep(located(mdx, mdy, m));
            continue;
        }
        // In place but half a pixel off (a fractional left or transform): not a change worth reporting.
        const half = halfShift(tbox);
        if (half) {
            keep(located(0, 0, half));
            continue;
        }
        // The scan above visits every second pixel, so it sees an odd displacement only 1px off. Text
        // made of 1px vertical strokes ("Wall", "Ill") scores near zero there and its true place is
        // never refined. Look at every pixel before concluding that the element changed size or is gone.
        const fine = search(curL, refL, w, h, tbox, radius, 1, 1);
        if (fine && fine.score >= MATCH) {
            keep(located(fine.refBox.x - tbox.x, fine.refBox.y - tbox.y, fine));
            continue;
        }
        // Lines with a fractional height each lie on a whole pixel of their own: some moved by one, others did not.
        if (el.text && sameLines(ref, cur, w, h, tbox)) {
            keep(located(0, 0, { refBox: tbox, score: MATCH }));
            continue;
        }
        // A picture of which only the corners differ is in place, cut off by the round corners of its card.
        if (!el.text && !flat && onlyCorners(ctx, box)) {
            keep(located(0, 0, { refBox: tbox, score: MATCH }));
            continue;
        }
        if (flat) {
            // Not found: left to the region pass (missing or unexpected element), as before.
            continue;
        }
        else if (el.text && (noScale.get(ruleOf(el)) ?? 0) < MAX_SCALE_MISSES) {
            // Coarse pass over SCALES, then refine around the best scale.
            let top = null;
            for (const s of SCALES) {
                const sm = search(curL, refL, w, h, tbox, radius, s);
                if (sm && (!top || sm.score > top.m.score))
                    top = { s, m: sm };
            }
            if (top) {
                const centre = top.s;
                for (let s = centre - 0.02; s <= centre + 0.021; s += 0.01) {
                    if (Math.abs(s - centre) < 1e-6)
                        continue;
                    const sm = search(curL, refL, w, h, tbox, radius, s);
                    if (sm && sm.score > top.m.score)
                        top = { s: Math.round(s * 100) / 100, m: sm };
                }
            }
            if (top && top.m.score >= MATCH && top.m.score >= Math.max(m?.score ?? 0, fine?.score ?? 0) + 0.05) {
                best = {
                    el,
                    box,
                    refBox: top.m.refBox,
                    ink: textInk ? box : tbox,
                    refInk: top.m.refBox,
                    dx: top.m.refBox.x - tbox.x,
                    dy: top.m.refBox.y - tbox.y,
                    score: top.m.score,
                    scale: top.s,
                };
            }
            if (!best && top && top.m.score >= ALMOST && top.m.score >= Math.max(m?.score ?? 0, fine?.score ?? 0) + 0.2)
                almost.set(ruleOf(el), [...(almost.get(ruleOf(el)) ?? []), top.s]);
            if (!best)
                noScale.set(ruleOf(el), (noScale.get(ruleOf(el)) ?? 0) + 1);
            else
                noScale.delete(ruleOf(el));
        }
        if (best)
            anchors.set(el.index, best);
        else
            unmatched.push({ el, box });
    }
    // Several texts of one rule that each almost match at the same other size have that size.
    for (const [rule, sizes] of almost) {
        const s = [...sizes].sort((a, b) => a - b)[Math.floor(sizes.length / 2)];
        if (sizes.filter((v) => Math.abs(v - s) <= 0.02).length < 3)
            continue;
        unmatched = unmatched.filter(({ el, box }) => {
            if (ruleOf(el) !== rule || searches >= MAX_SEARCHES || Date.now() > deadline)
                return true;
            searches++;
            const own = textInkOf(ctx, el, box);
            const t = own ?? inkBox(cur, w, box) ?? box;
            const m = search(curL, refL, w, h, t, radius, s);
            if (!m || m.score < ALMOST - 0.05)
                return true;
            anchors.set(el.index, { el, box, refBox: m.refBox, ink: own ? box : t, refInk: m.refBox, dx: m.refBox.x - t.x, dy: m.refBox.y - t.y, score: m.score, scale: s });
            return false;
        });
    }
    // A paragraph that starts at the same place did not move: the end of a line did, after another bold word or link.
    for (const u of unmatched) {
        const p = byIndex.get(u.el.parent);
        const a = p && anchors.get(p.index);
        if (!p || !a || !u.el.text || !p.text || a.scale !== 1 || a.dx === 0 || Math.abs(a.dy) > 1)
            continue;
        const [ic, ir] = [inkBox(cur, w, a.box), inkBox(ref, w, a.box)];
        if (!ic || !ir || Math.abs(ic.x - ir.x) > 1 || Math.abs(ic.y - ir.y) > 1 || Math.abs(u.box.x - ic.x) > 2)
            continue;
        textChanged.add(p.index);
        anchors.set(p.index, { ...a, refBox: a.box, ink: ic, refInk: ir, dx: 0, dy: 0 });
    }
    if (skipped > 0) {
        warnings.push(`${skipped} changed element(s) not searched (limit: ${MAX_SEARCHES} searches or ${Math.round((input.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS) / 1000)}s). ` +
            "Fix the reported findings and inspect again, or mask the busy area.");
    }
    // 1a. Sibling consensus. Rows of near-identical content (an order list, a table) match their
    // neighbour row almost as well as themselves, so within `radius` a row can lock onto a
    // neighbour at a multiple of the row pitch and siblings end up with different displacements.
    // When siblings disagree, the displacement that fits all of them best (with a wide search on a
    // few of them for a shift beyond `radius`) is given to every sibling that fits it about as well.
    const consensus = [];
    {
        const tplOf = (a) => a.self?.ink ?? a.ink;
        // Rows found in place but with changed pixels may have locked onto the row that now sits there.
        const moved = [...anchors.values()].filter((a) => a.scale === 1 && (a.dx !== 0 || a.dy !== 0 || hasDiff(a.box)));
        const byParent = new Map();
        for (const a of moved)
            byParent.set(a.el.parent, [...(byParent.get(a.el.parent) ?? []), a]);
        // Leaves inside row wrappers (li > span) are grouped by the list when their rows hold one each.
        const groups = new Map();
        for (const [p, list] of byParent) {
            const pe = byIndex.get(p);
            const key = list.length >= 3 || !pe ? `p${p}` : `g${pe.parent}`;
            groups.set(key, [...(groups.get(key) ?? []), ...list]);
        }
        for (const group of groups.values()) {
            if (group.length < 3 || Date.now() > deadline)
                continue;
            const shifts = new Map();
            for (const a of group)
                shifts.set(`${a.dx},${a.dy}`, { dx: a.dx, dy: a.dy });
            if (shifts.size < 2)
                continue;
            const step = Math.max(1, Math.floor(group.length / 3));
            for (const a of [group[0], group[step], group[Math.min(group.length - 1, 2 * step)]]) {
                const t = tplOf(a);
                const m = search(curL, refL, w, h, t, WIDE_RADIUS, 1, 2, 0.004);
                if (!m || m.score < STRONG)
                    continue;
                const dx = m.refBox.x - t.x;
                const dy = m.refBox.y - t.y;
                if (dx !== 0 || dy !== 0)
                    shifts.set(`${dx},${dy}`, { dx, dy });
            }
            let best = null;
            const placers = group.map((a) => placer(curL, refL, w, h, tplOf(a)));
            for (const s of shifts.values()) {
                const at = placers.map((p) => p(s.dx, s.dy));
                const mean = at.reduce((sum, m) => sum + (m?.score ?? 0), 0) / group.length;
                if (!best || mean > best.mean)
                    best = { ...s, mean, at };
            }
            if (!best || best.mean < STRONG)
                continue;
            const win = best;
            if (win.dx !== 0 || win.dy !== 0)
                consensus.push({ dx: win.dx, dy: win.dy });
            group.forEach((a, i) => {
                const m = win.at[i];
                if (!m || m.score < a.score - 0.02 || (a.dx === win.dx && a.dy === win.dy))
                    return;
                const refBox = { ...a.box, x: a.box.x + win.dx, y: a.box.y + win.dy };
                anchors.set(a.el.index, {
                    ...a,
                    refBox,
                    refInk: a.self ? refBox : m.refBox,
                    dx: win.dx,
                    dy: win.dy,
                    score: m.score,
                    ...(a.self ? { self: { ink: a.self.ink, refInk: m.refBox } } : {}),
                });
            });
        }
    }
    // 1b. Large shared displacement (a list moved 70px, a layout shifted). Elements that were not found
    // within `radius` are searched once with a wide window on a few samples. Any displacement found is
    // then tried directly on the rest, which costs one comparison each instead of a full search.
    // Shifts found by the sibling consensus (1a) are tried first.
    if (unmatched.length > 0 && Date.now() < deadline) {
        const wide = new Map();
        for (const s of consensus)
            wide.set(`${s.dx},${s.dy}`, s);
        const probes = [...unmatched].sort((a, b) => area(b.box) - area(a.box)).slice(0, 3);
        for (const p of probes) {
            const t = textInkOf(ctx, p.el, p.box) ?? inkBox(cur, w, p.box) ?? p.box;
            wideSearched.add(p.el.index);
            // Rows of similar text match each other almost as well as themselves, so ties are tight here.
            const m = search(curL, refL, w, h, t, WIDE_RADIUS, 1, 2, 0.004);
            if (!m || m.score < MATCH)
                continue;
            const dx = m.refBox.x - t.x;
            const dy = m.refBox.y - t.y;
            if (Math.max(Math.abs(dx), Math.abs(dy)) > radius)
                wide.set(`${dx},${dy}`, { dx, dy });
        }
        if (wide.size > 0) {
            const still = [];
            for (const u of unmatched) {
                // A button or badge is matched by its text, as in step 1, and stands for its box (self).
                const own = textInkOf(ctx, u.el, u.box);
                const t = own ?? inkBox(cur, w, u.box) ?? u.box;
                let hit = null;
                const at = placer(curL, refL, w, h, t);
                for (const s of wide.values()) {
                    const m = at(s.dx, s.dy);
                    if (m && m.score >= MATCH && (!hit || m.score > hit.m.score))
                        hit = { ...s, m };
                }
                if (hit) {
                    const refBox = { ...u.box, x: u.box.x + hit.dx, y: u.box.y + hit.dy };
                    anchors.set(u.el.index, {
                        el: u.el,
                        box: u.box,
                        refBox,
                        ink: own ? u.box : t,
                        refInk: own ? refBox : hit.m.refBox,
                        dx: hit.dx,
                        dy: hit.dy,
                        score: hit.m.score,
                        scale: 1,
                        ...(own ? { self: { ink: own, refInk: hit.m.refBox } } : {}),
                    });
                }
                else {
                    still.push(u);
                }
            }
            unmatched = still;
        }
    }
    ctx.unmatched = unmatched;
}
