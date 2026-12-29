import { WIDE_RADIUS } from "./constants.js";
import { area, clip, inset, outsideCorner, overlap, union } from "./geometry.js";
import { away, dist, dominant, inkBox, parseCssColor, pixel, px, stdDev, toHex } from "./pixels.js";
import { changedTextFinding, fmt, make, severityForPx } from "./findings.js";
import { solidRadiusFinding } from "./containers.js";
import { movedLabel } from "./displacement.js";
/**
 * An unfound text leaf whose text is drawn at about the same place in the reference renders
 * differently there (font weight, line height, font family or letter-spacing) rather than being
 * missing or moved. Returns the change of line pitch of multi-line text (0 when it is the same or
 * cannot be read), the number of lines, how much more ink the reference has (1 = the same), and how
 * well the letters line up when both are drawn equally wide (letterMatch, 1 = the same); null when the reference has no text there.
 */
export function textRender(ctx, el, box) {
    const { ref, cur, w, h } = ctx;
    if (!el.text)
        return null;
    const bw = Math.ceil(px(el.style.borderTopWidth));
    const inner = bw > 0 ? inset(box, bw) : box;
    if (!inner)
        return null;
    const rad = Math.max(0, px(el.style.borderTopLeftRadius) - bw);
    const ic = inkBox(cur, w, inner, rad);
    const ir = inkBox(ref, w, inner, rad);
    if (!ic || !ir || overlap(ic, ir) < 0.5 * Math.min(area(ic), area(ir)))
        return null;
    const bg = dominant(cur, w, inner).color;
    if (dist(dominant(ref, w, inner).color, bg) > 24)
        return null;
    const x0 = Math.min(ic.x, ir.x);
    const x1 = Math.max(ic.x + ic.width, ir.x + ir.width);
    let inkCur = 0;
    let inkRef = 0;
    for (let y = inner.y; y < inner.y + inner.height; y++) {
        for (let x = x0; x < x1; x++) {
            if (outsideCorner(inner, rad, x, y))
                continue;
            const dc = away(cur, w, x, y, bg);
            const dr = away(ref, w, x, y, bg);
            if (dc > 20)
                inkCur += dc;
            if (dr > 20)
                inkRef += dr;
        }
    }
    const inkRatio = inkCur > 0 ? inkRef / inkCur : 1;
    const ownBg = (parseCssColor(el.style.backgroundColor)?.alpha ?? 0) > 0.95;
    // Width and height of the text in a window a little wider than the box: bolder reference text
    // overflows the box of the lighter text on the page, and the other way round. A box with its
    // own background, border or rounding keeps its text inside, and widening it would count the
    // page around the box as ink, so its text is measured inside the box.
    const pad = ownBg || bw > 0 || rad > 0 ? 0 : Math.min(40, Math.round(0.15 * inner.width));
    const wx = Math.max(0, inner.x - pad);
    const wide = { x: wx, y: inner.y, width: Math.min(w, inner.x + inner.width + pad) - wx, height: inner.height };
    const wc = pad ? (inkBox(cur, w, wide) ?? ic) : ic;
    const wr = pad ? (inkBox(ref, w, wide) ?? ir) : ir;
    const widthRatio = wr.width / wc.width;
    const heightDelta = wr.height - wc.height;
    // Rows that hold ink, over the text's columns. The reference window reaches further down (its
    // lines may sit further apart), except on a box with its own background, whose edge ends there.
    const top = inner.y;
    const curEnd = inner.y + inner.height;
    const refEnd = Math.min(h, curEnd + (ownBg ? 0 : Math.round(inner.height / 2)));
    const profile = (buf, end) => {
        const p = new Float64Array(end - top);
        for (let y = top; y < end; y++) {
            for (let x = x0; x < x1; x++)
                if (away(buf, w, x, y, bg) > 60)
                    p[y - top]++;
        }
        return p;
    };
    const pc = profile(cur, curEnd);
    const bands = [];
    for (let i = 0; i < pc.length; i++) {
        if (pc[i] === 0)
            continue;
        if (bands.length > 0 && bands[bands.length - 1][1] === i - 1)
            bands[bands.length - 1][1] = i;
        else
            bands.push([i, i]);
    }
    const lines = bands.length ? bands : [[0, curEnd - top - 1]];
    // A number or a short word holds too few letters for a pattern: "48" and "73" are as wide and as
    // dark in much the same places. There each letter has to lie on its own.
    // One digit can lie wholly on another (5 on 8): it is asked about, never called bolder.
    const digit = /^\d$/.test(el.text.trim());
    const short = lines.length === 1 && el.text.replace(/\s/g, "").length <= SHORT_TEXT;
    const sameLetters = digit || (short && glyphsAgree(cur, ref, w, bg, wc, wr) < SAME_GLYPHS) ? 0 : Math.min(...lines.map(([a, b]) => letterMatch(cur, ref, w, bg, { ...wc, y: top + a, height: b - a + 1 }, { ...wr, y: top + a, height: b - a + 1 })));
    if (bands.length < 2)
        return { lineDelta: 0, lines: bands.length, inkRatio, widthRatio, heightDelta, sameLetters };
    const pr = profile(ref, refEnd);
    const pitch = (bands[bands.length - 1][0] - bands[0][0]) / (bands.length - 1);
    // The rows of an element with elements inside it can be theirs (a number above a chip), spaced by
    // margins and padding. Only rows a line-height apart on this page say something about line-height.
    if (!el.isLeaf && !aLineApart(el, pitch))
        return { lineDelta: 0, lines: bands.length, inkRatio, widthRatio, heightDelta, sameLetters };
    const half = Math.max(2, Math.floor(pitch / 2));
    // Each line is found in the reference by its row profile, near where the line before it went.
    const offs = [];
    for (const [s, e] of bands) {
        const prev = offs.length > 0 ? offs[offs.length - 1] : 0;
        let best = null;
        let norm = 0;
        for (let i = s - 1; i <= e + 1; i++)
            norm += i >= 0 && i < pc.length ? pc[i] : 0;
        for (let o = prev - half; o <= prev + half; o++) {
            let sad = 0;
            for (let i = s - 1; i <= e + 1; i++) {
                const t = i >= 0 && i < pc.length ? pc[i] : 0;
                const j = i + o;
                sad += Math.abs(t - (j >= 0 && j < pr.length ? pr[j] : x1 - x0));
            }
            if (!best || sad < best.sad)
                best = { o, sad };
        }
        if (!best || best.sad > 0.35 * norm)
            return { lineDelta: 0, lines: bands.length, inkRatio, widthRatio, heightDelta, sameLetters };
        offs.push(best.o);
    }
    const d = (offs[offs.length - 1] - offs[0]) / (offs.length - 1);
    if (offs.some((o, k) => Math.abs(o - (offs[0] + k * d)) > 1.5))
        return { lineDelta: 0, lines: bands.length, inkRatio, widthRatio, heightDelta, sameLetters };
    // Lines that sit closer together do not make the text taller: that is another font.
    const closer = Math.round(d) < 0 && heightDelta > 0;
    return { lineDelta: closer ? 0 : Math.round(d), lines: bands.length, inkRatio, widthRatio, heightDelta, sameLetters };
}
/**
 * Do two pieces of text hold the same letters? How much ink each column holds is compared after both
 * are stretched to one width, as a correlation: 1 is the same pattern, near 0 another. The same words
 * bolder or lighter score above 0.5, other words of the same length below 0.35 (measured on three
 * fonts, 36 changed wordings and 20 changed weights).
 */
export function letterMatch(cur, ref, w, bg, a, b) {
    const N = 200;
    const columns = (buf, r) => {
        const ink = Array.from({ length: r.width }, (_, i) => {
            let sum = 0;
            for (let y = r.y; y < r.y + r.height; y++)
                sum += Math.max(0, away(buf, w, r.x + i, y, bg) - 20);
            return sum;
        });
        // The empty ends are not part of the text.
        const first = ink.findIndex((v) => v > 0);
        const last = ink.length - 1 - [...ink].reverse().findIndex((v) => v > 0);
        if (first < 0)
            return [];
        const at = (t) => {
            const x = first + t * (last - first);
            const i = Math.floor(x);
            return ink[i] + (x - i) * ((ink[i + 1] ?? ink[i]) - ink[i]);
        };
        const v = Array.from({ length: N }, (_, i) => at(i / (N - 1)));
        return v.map((_, i) => (v[Math.max(0, i - 1)] + v[i] + v[Math.min(N - 1, i + 1)]) / 3);
    };
    const [p, q] = [columns(cur, a), columns(ref, b)];
    if (!p.length || !q.length)
        return 0;
    const mean = (v) => v.reduce((s, x) => s + x, 0) / N;
    const [mp, mq] = [mean(p), mean(q)];
    let [pq, pp, qq] = [0, 0, 0];
    for (let i = 0; i < N; i++) {
        pq += (p[i] - mp) * (q[i] - mq);
        pp += (p[i] - mp) ** 2;
        qq += (q[i] - mq) ** 2;
    }
    return pp && qq ? pq / Math.sqrt(pp * qq) : 0;
}
const SHORT_TEXT = 8;
/** Of 576 short texts in another weight 541 reach this, of 384 pairs of other words or numbers 17 (four fonts, three sizes). */
const SAME_GLYPHS = 0.9;
/**
 * How well one short text lies on the other when both are drawn equally large: bolder letters cover
 * the lighter ones and reach little further. The worst stretch of about one letter counts.
 */
export function glyphsAgree(cur, ref, w, bg, a, b) {
    const drawing = (buf, r) => {
        const ink = new Float32Array(r.width * r.height);
        let [most, sum] = [1, 0];
        for (let i = 0; i < ink.length; i++) {
            ink[i] = away(buf, w, r.x + (i % r.width), r.y + Math.floor(i / r.width), bg);
            most = Math.max(most, ink[i]);
        }
        let [l, t, e, m] = [r.width, r.height, -1, -1];
        for (let i = 0; i < ink.length; i++) {
            ink[i] /= most;
            sum += ink[i];
            if (ink[i] < 0.2)
                continue;
            const [x, y] = [i % r.width, Math.floor(i / r.width)];
            l = Math.min(l, x);
            e = Math.max(e, x);
            t = Math.min(t, y);
            m = Math.max(m, y);
        }
        const at = (x, y) => (x < 0 || y < 0 || x >= r.width || y >= r.height ? 0 : ink[y * r.width + x]);
        return { at: (x, y) => at(l + x, t + y), width: e - l + 1, height: m - t + 1, sum };
    };
    const [p, q] = [drawing(cur, a), drawing(ref, b)];
    if (p.width <= 0 || q.width <= 0)
        return 0;
    const [thin, bold] = p.sum <= q.sum ? [p, q] : [q, p];
    const held = (m, o, reach) => {
        const [of, on] = [new Array(m.width).fill(0), new Array(m.width).fill(0)];
        for (let y = 0; y < m.height; y++) {
            for (let x = 0; x < m.width; x++) {
                if (m.at(x, y) < 0.5)
                    continue;
                of[x]++;
                const [u, v] = [Math.round(((x + 0.5) * o.width) / m.width - 0.5), Math.round(((y + 0.5) * o.height) / m.height - 0.5)];
                search: for (let j = v - reach; j <= v + reach; j++)
                    for (let i = u - reach; i <= u + reach; i++)
                        if (o.at(i, j) >= 0.4) {
                            on[x]++;
                            break search;
                        }
            }
        }
        const letter = Math.min(m.width, Math.max(4, Math.round(m.height * 0.7)));
        let worst = 1;
        for (let x = 0; x + letter <= m.width; x++) {
            let [n, k] = [0, 0];
            for (let i = x; i < x + letter; i++) {
                n += of[i];
                k += on[i];
            }
            if (n >= 6)
                worst = Math.min(worst, k / n);
        }
        return worst;
    };
    return Math.min(held(thin, bold, 1), held(bold, thin, thin.height > 14 ? 2 : 1));
}
/** Below this the letters themselves differ, and how much ink they hold says nothing about weight. */
const SAME_LETTERS = 0.42;
/**
 * Drawn bolder or lighter at the same size: much more or less ink, the same height, and wider when
 * bolder (narrower when lighter). Other words can do that too: see sameLetters.
 */
const WEIGHT_INK_RATIO = 1.2;
function looksLikeWeight(tr, text = "") {
    if (tr.lineDelta !== 0 || Math.abs(tr.heightDelta) > 1)
        return false;
    // Letters of another height that lie only partly on each other are another font.
    // Of several lines the one that fits worst counts, so the limit is lower there.
    if (tr.heightDelta !== 0 && tr.sameLetters < (tr.lines > 1 ? 0.6 : 0.65))
        return false;
    // Many fonts draw every digit equally wide, bold or not.
    if (/^[\d\s.,:%/+-]+$/.test(text) && Math.abs(tr.widthRatio - 1) < 0.02 && tr.heightDelta === 0 && tr.sameLetters >= 0.75)
        return tr.inkRatio >= 1.3 || tr.inkRatio <= 1 / 1.3;
    if (tr.widthRatio < 0.85 || tr.widthRatio > 1.18 || Math.abs(tr.widthRatio - 1) < 0.02)
        return false;
    if (tr.inkRatio >= WEIGHT_INK_RATIO)
        return tr.widthRatio > 1;
    if (tr.inkRatio <= 1 / WEIGHT_INK_RATIO)
        return tr.widthRatio < 1;
    return false;
}
/** The part of a filled box's drawing that lies within its padding: its round corners are not text. */
function inPadding(r, el) {
    const s = el.style;
    const [x, y] = [Math.max(r.x, el.box.x + px(s.paddingLeft)), Math.max(r.y, el.box.y + px(s.paddingTop))];
    const width = Math.min(r.x + r.width, el.box.x + el.box.width - px(s.paddingRight)) - x;
    const height = Math.min(r.y + r.height, el.box.y + el.box.height - px(s.paddingBottom)) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : r;
}
/** Letters that are drawn exactly alike differ by no more than this. */
const ALIKE = 12;
/** A 3 lies so well on an 8 that it counts as found there. Moved by part of a pixel, a digit still covers itself. */
function otherDigit({ ref, cur, w, h }, r) {
    const room = clip({ x: r.x - 2, y: r.y - 2, width: r.width + 4, height: r.height + 4 }, w, h);
    if (!room || r.height < 8)
        return false;
    const bg = dominant(cur, w, room).color;
    if (dist(dominant(ref, w, room).color, bg) > 24)
        return false;
    return drawnAlike(cur, ref, w, bg, room) < SAME_DIGIT;
}
/** How well two drawings in one place correlate, tried up to a pixel apart in steps of half a pixel. */
export function drawnAlike(cur, ref, w, bg, r) {
    const ink = (buf, x, y) => (x < r.x || y < r.y || x >= r.x + r.width || y >= r.y + r.height ? 0 : away(buf, w, x, y, bg));
    let best = 0;
    for (const dy of [-1, 0, 1]) {
        for (const dx of [-1, -0.5, 0, 0.5, 1]) {
            const half = dx % 1 !== 0;
            // Half a pixel spreads a column over two; the other side is spread as wide, so both stay as sharp.
            const p = (x, y) => (half ? (ink(cur, x, y) + ink(cur, x + 1, y)) / 2 : ink(cur, x, y));
            const q = (x, y) => {
                const u = x + Math.ceil(dx);
                return half ? (ink(ref, u - 1, y + dy) + 2 * ink(ref, u, y + dy) + ink(ref, u + 1, y + dy)) / 4 : ink(ref, u, y + dy);
            };
            let [n, sp, sq, pp, qq, pq] = [0, 0, 0, 0, 0, 0];
            for (let y = r.y; y < r.y + r.height; y++) {
                for (let x = r.x; x < r.x + r.width; x++) {
                    const [a, b] = [p(x, y), q(x, y)];
                    n++;
                    sp += a;
                    sq += b;
                    pp += a * a;
                    qq += b * b;
                    pq += a * b;
                }
            }
            const of = Math.sqrt((pp - (sp * sp) / n) * (qq - (sq * sq) / n));
            if (of > 0)
                best = Math.max(best, (pq - (sp * sq) / n) / of);
        }
    }
    return best;
}
/** The same digit half a pixel off reached 0.99 in 640 of 640 cases, another digit at most 0.945 in 5760 (four fonts, four sizes). */
const SAME_DIGIT = 0.95;
/**
 * Text found in place, the same in both pictures but for one stretch that holds other letters ("48"
 * for "73"): the stretch, or undefined. A recoloured word keeps its letters and is not meant.
 */
function otherLetters(ctx, a) {
    const { ref, cur, w } = ctx;
    if (!a.el.text || a.scale !== 1 || a.dx !== 0 || a.dy !== 0 || !ctx.hasDiff(a.box))
        return undefined;
    const r = clip(a.self ? inPadding(a.self.ink, a.el) : a.ink, w, ctx.h);
    if (r && /^\d$/.test(a.el.text.trim()))
        return otherDigit(ctx, r) ? r : undefined;
    if (!r || r.width < 12)
        return undefined;
    let first = -1;
    let last = -1;
    let strong = 0;
    let [top, bottom] = [Infinity, -1];
    for (let x = r.x; x < r.x + r.width; x++) {
        let off = 0;
        for (let y = r.y; y < r.y + r.height; y++) {
            const d = dist(pixel(ref, w, x, y), pixel(cur, w, x, y));
            if (d <= 90)
                continue;
            off++;
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
        }
        if (!off)
            continue;
        strong += off;
        if (first < 0)
            first = x;
        last = x;
    }
    // The soft edges of those letters belong to them. Drawn in greys (macOS, Linux) they reach further out,
    // and a column between two of them can happen to be alike.
    const soft = (x) => {
        for (let y = r.y; y < r.y + r.height; y++)
            if (away(ref, w, x, y, pixel(cur, w, x, y)) > ALIKE)
                return true;
        return false;
    };
    for (let x = first - 1; x >= r.x && x >= first - 2; x--)
        if (soft(x))
            first = x;
    for (let x = last + 1; last >= 0 && x < r.x + r.width && x <= last + 2; x++)
        if (soft(x))
            last = x;
    // A whole line of other pixels is another matter: moved by part of a pixel, or drawn in another font.
    const width = last - first + 1;
    if (first < 0 || strong < 12 || width < 4 || width > 0.6 * r.width)
        return undefined;
    // In a text of several lines only the one that differs is asked about: the others are drawn alike.
    const line = bottom - top + 1;
    const run = r.height > 2 * line ? { x: first, y: top, width, height: line } : { x: first, y: r.y, width, height: r.height };
    const bg = dominant(cur, w, r).color;
    // The end of a coloured bar behind the text: another colour lies there, not other letters.
    const [there, here] = [dominant(ref, w, run), dominant(cur, w, run)];
    if (Math.min(there.share, here.share) >= 0.3 && dist(there.color, here.color) > 24)
        return undefined;
    // The letters beside the stretch are drawn exactly alike. Text moved by half a pixel differs everywhere.
    let beside = 0;
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            if (x >= first - 2 && x <= last + 2)
                continue;
            const here = pixel(cur, w, x, y);
            if (away(ref, w, x, y, here) > ALIKE)
                return undefined;
            if (dist(here, bg) > 60)
                beside++;
        }
    }
    if (beside < 12)
        return undefined;
    // The same letters in another colour cover the same pixels. Contrast is taken relative to each side.
    const contrast = (buf, x, y) => away(buf, w, x, y, bg);
    let [topRef, topCur] = [1, 1];
    for (let y = run.y; y < run.y + run.height; y++) {
        for (let x = run.x; x < run.x + run.width; x++) {
            topRef = Math.max(topRef, contrast(ref, x, y));
            topCur = Math.max(topCur, contrast(cur, x, y));
        }
    }
    let [both, any] = [0, 0];
    for (let y = run.y; y < run.y + run.height; y++) {
        for (let x = run.x; x < run.x + run.width; x++) {
            const [p, q] = [contrast(ref, x, y) > 0.4 * topRef, contrast(cur, x, y) > 0.4 * topCur];
            if (p || q)
                any++;
            if (p && q)
                both++;
        }
    }
    return any && both / any < 0.65 ? run : undefined;
}
/** Whether what differs in a stretch of text is drawn by elements inside it, or beside its own lines. A clear layer over all of the text draws none of it. */
function inOthers(ctx, a, run) {
    if (a.el.lines && !mostlyIn(ctx, run, a.el.lines, 0.5))
        return true;
    const inside = ctx.input.elements.filter((e) => e !== a.el && overlap(e.box, run) > 0 && ctx.ancestors(e).includes(a.el) && (e.text || /^(img|svg|canvas|video|picture|input|select|textarea)\b/.test(e.tag) || overlap(e.box, a.ink) < 0.9 * area(a.ink)));
    return inside.length > 0 && mostlyIn(ctx, run, inside.flatMap((e) => e.lines ?? [e.box]), 0.9);
}
/** Whether that share of the pixels that differ in a stretch lies in the boxes. */
function mostlyIn({ ref, cur, w }, run, boxes, share) {
    let [of, held] = [0, 0];
    for (let y = run.y; y < run.y + run.height; y++) {
        for (let x = run.x; x < run.x + run.width; x++) {
            if (dist(pixel(ref, w, x, y), pixel(cur, w, x, y)) <= 90)
                continue;
            of++;
            if (boxes.some((b) => x >= b.x - 1 && x <= b.x + b.width && y >= b.y - 1 && y <= b.y + b.height))
                held++;
        }
    }
    return held >= share * of;
}
/**
 * Whether every word of a paragraph after a changed bold word or link is drawn alike in the reference,
 * somewhere on its line or on the one before or after. Another font, weight or wording is not.
 */
function wordsMoved({ ref, cur, w, h }, r, room, lh, by, others) {
    const bg = dominant(cur, w, r).color;
    const ink = (buf, x, y) => away(buf, w, x, y, bg);
    const runs = (from, to, held, gap) => {
        const out = [];
        for (let i = from; i < to; i++) {
            if (!held(i))
                continue;
            const last = out[out.length - 1];
            if (last && i - last[1] <= gap)
                last[1] = i;
            else
                out.push([i, i]);
        }
        return out;
    };
    const xs = Array.from({ length: r.width }, (_, i) => r.x + i);
    const last = (by.lines ?? [by.box]).slice(-1)[0];
    const boxes = others.flatMap((e) => e.lines ?? [e.box]);
    for (const [top, end] of runs(r.y, r.y + r.height, (y) => xs.some((x) => ink(cur, x, y) > 60), 1)) {
        const mid = (top + end) / 2;
        if (mid < last.y)
            continue;
        const from = mid <= last.y + last.height ? last.x + last.width : r.x;
        for (const [a, b] of runs(from, r.x + r.width, (x) => { for (let y = top; y <= end; y++)
            if (ink(cur, x, y) > 60)
                return true; return false; }, Math.max(2, Math.round(0.1 * lh)))) {
            // Other changed words are told on their own, and a full stop says nothing.
            if (b - a < 0.25 * lh || boxes.some((o) => b >= o.x && a <= o.x + o.width && mid >= o.y && mid <= o.y + o.height))
                continue;
            const alike = (dx, dy) => {
                if (a < 2 || b >= w - 2 || a + dx < 2 || b + dx >= w - 2 || top + dy < 0 || end + dy >= h)
                    return false;
                // A word that starts a part of a pixel later is drawn with other soft edges, and as heavy.
                let [of, off, here, there] = [0, 0, 0, 0];
                const apart = (buf, x, y, v) => {
                    const [l, m, n] = [ink(buf, x - 1, y), ink(buf, x, y), ink(buf, x + 1, y)];
                    return v < Math.min(l, m, n) - 60 || v > Math.max(l, m, n) + 60;
                };
                for (let y = top; y <= end; y++) {
                    for (let x = a - 1; x <= b + 1; x++) {
                        const [p, q] = [ink(cur, x, y), ink(ref, x + dx, y + dy)];
                        here += p;
                        there += q;
                        if (Math.max(p, q) <= 60)
                            continue;
                        of++;
                        if (apart(ref, x + dx, y + dy, p) || apart(cur, x, y, q))
                            off++;
                    }
                    if (off > 0.1 * (b - a + 3) * (end - top + 1))
                        return false;
                }
                if (Math.abs(here - there) > 0.08 * here)
                    return false;
                // Drawn in greys fewer pixels hold ink, so the same soft edges are a larger share of them.
                return of > 0 && off <= (Math.abs(here - there) <= 0.02 * here ? 0.16 : 0.1) * of;
            };
            const near = [0, -Math.round(lh), Math.round(lh)].flatMap((d) => (d ? [d, d - 1, d + 1] : [0]));
            if (!near.some((dy) => { for (let x = Math.floor(room.x); x + b - a <= room.x + room.width + 2; x++)
                if (alike(x - a, dy))
                    return true; return false; }))
                return false;
        }
    }
    return true;
}
/** Whether rows of ink this far apart are the lines of the element's own text. */
function aLineApart(el, pitch) {
    const lh = px(el.style.lineHeight);
    if (lh > 0)
        return Math.abs(pitch - lh) <= Math.max(2, 0.08 * lh);
    // "normal": what fonts ask for lies in this range.
    const size = px(el.style.fontSize);
    return pitch >= 0.9 * size && pitch <= 1.7 * size;
}
/** Text a few px off is still looked at here; further off it has to be searched for. */
const NEAR_PX = 8;
/** Above this many pixels only the element's own place is looked at, to keep the time short. */
const NEAR_AREA = 12_000;
/** And so for the texts after this many: a reference that shows another page has no end of them. */
const NEAR_SEARCHES = 40;
const searched = new WeakMap();
/**
 * The same letters have this share of their ink on each other, and in no patch of 2x2 px does the ink
 * of the two pictures differ by more than this much on average. Another background changes the soft
 * edges less than that (0.14 at most, measured on six fonts); another digit or letter, a comma for a
 * full stop or a bolder weight changes some patch by more (0.23 at least).
 */
const SAME_INK = 0.85;
const INK_APART = 0.2;
/**
 * Where the reference draws the element's own letters, at its own place or a few px off; null when it
 * does not. The ink of each picture is taken against its own background, so a fill that changed, came
 * or went says nothing about the text. Elements inside it are left out: their pixels are their own.
 */
export function textNearby(ctx, el, box) {
    const { ref, cur, w, h } = ctx;
    if (!el.text)
        return null;
    const s = el.style;
    const [left, top, right, bottom] = [s.borderLeftWidth, s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth].map((v) => Math.ceil(px(v ?? "0")));
    const inner = clip({ x: box.x + left, y: box.y + top, width: box.width - left - right, height: box.height - top - bottom }, w, h);
    if (!inner)
        return null;
    const rad = Math.max(0, px(s.borderTopLeftRadius) - Math.max(left, top));
    // The pixels of this element's own text: none under an element inside it.
    const theirs = new Uint8Array(inner.width * inner.height);
    for (const k of ctx.elements) {
        if (k.parent !== el.index)
            continue;
        const c = clip({ x: k.box.x - 1 - inner.x, y: k.box.y - 1 - inner.y, width: k.box.width + 2, height: k.box.height + 2 }, inner.width, inner.height);
        if (c)
            for (let y = c.y; y < c.y + c.height; y++)
                theirs.fill(1, y * inner.width + c.x, y * inner.width + c.x + c.width);
    }
    const own = (x, y) => {
        const [i, j] = [x - inner.x, y - inner.y];
        return i < 0 || j < 0 || i >= inner.width || j >= inner.height || !theirs[j * inner.width + i];
    };
    /**
     * How much ink each pixel of a window holds, from 0 to 1 as a share of the strongest. A share, not
     * yes or no: the soft edges of the same letters come out a little different on another background.
     */
    const mask = (buf, r, dx, dy) => {
        const bg = dominant(buf, w, { x: r.x + dx, y: r.y + dy, width: r.width, height: r.height }).color;
        const contrast = new Float32Array(r.width * r.height);
        let most = 0;
        for (let i = 0; i < contrast.length; i++) {
            const [x, y] = [r.x + (i % r.width), r.y + Math.floor(i / r.width)];
            if (!own(x, y))
                continue;
            contrast[i] = away(buf, w, x + dx, y + dy, bg);
            most = Math.max(most, contrast[i]);
        }
        if (most < 40)
            return null;
        // What is this faint is the background itself.
        for (let i = 0; i < contrast.length; i++)
            contrast[i] = contrast[i] > 0.1 * most ? contrast[i] / most : 0;
        return contrast;
    };
    // Where the text is on this page. A rounded corner shows what is behind the box, which is no text.
    const bg = dominant(cur, w, inner).color;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
    for (let y = inner.y; y < inner.y + inner.height; y++) {
        for (let x = inner.x; x < inner.x + inner.width; x++) {
            if (!own(x, y) || away(cur, w, x, y, bg) < 40 || outsideCorner(inner, Math.min(rad, inner.width / 2, inner.height / 2), x, y))
                continue;
            [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
        }
    }
    if (x1 < 0)
        return null;
    // A letter's width to each side, so that a word or number that is longer in the reference shows.
    // A box with its own fill, border or rounding keeps its text inside.
    const boxed = (parseCssColor(s.backgroundColor)?.alpha ?? 0) > 0.95 || left + right > 0 || rad > 0;
    const within = boxed ? inner : { x: 0, y: 0, width: w, height: h };
    const side = Math.max(2, Math.round(0.7 * (y1 - y0 + 1)));
    const wx = Math.max(within.x, x0 - side);
    const wy = Math.max(within.y, y0 - 2);
    const r = { x: wx, y: wy, width: Math.min(within.x + within.width, x1 + 1 + side) - wx, height: Math.min(within.y + within.height, y1 + 3) - wy };
    const here = mask(cur, r, 0, 0);
    if (!here)
        return null;
    const inked = here.reduce((n, v) => n + (v > 0.4 ? 1 : 0), 0);
    if (inked < 12)
        return null;
    const count = (searched.get(ctx) ?? 0) + 1;
    searched.set(ctx, count);
    const reach = area(r) > NEAR_AREA || count > NEAR_SEARCHES || Date.now() > ctx.deadline ? 0 : NEAR_PX;
    const offsets = [];
    for (let dy = -reach; dy <= reach; dy++)
        for (let dx = -reach; dx <= reach; dx++)
            offsets.push({ dx, dy });
    offsets.sort((a, b) => Math.abs(a.dx) + Math.abs(a.dy) - Math.abs(b.dx) - Math.abs(b.dy));
    /** Whether some 2x2 patch holds ink in one picture that it does not hold in the other. */
    const apart = (there) => {
        for (let y = 0; y + 1 < r.height; y++) {
            for (let x = 0; x + 1 < r.width; x++) {
                const i = y * r.width + x;
                const d = here[i] + here[i + 1] + here[i + r.width] + here[i + r.width + 1] - there[i] - there[i + 1] - there[i + r.width] - there[i + r.width + 1];
                if (Math.abs(d) > 4 * INK_APART)
                    return true;
            }
        }
        return false;
    };
    let best = null;
    for (const { dx, dy } of offsets) {
        if (r.x + dx < 0 || r.y + dy < 0 || r.x + r.width + dx > w || r.y + r.height + dy > h)
            continue;
        const there = mask(ref, r, dx, dy);
        if (!there)
            continue;
        let [both, any] = [0, 0];
        for (let i = 0; i < here.length; i++) {
            both += Math.min(here[i], there[i]);
            any += Math.max(here[i], there[i]);
        }
        const share = both / any;
        if (share < SAME_INK || (best && share <= best.share) || apart(there))
            continue;
        best = { dx, dy, share };
        if (share === 1)
            break;
    }
    return best && !moreLines(ctx, inner, r, own, best) ? { dx: best.dx, dy: best.dy } : null;
}
/**
 * Whether the reference has a line of letters above or below the window that was compared, where the
 * page has none: its text is longer than the page's. Letters change colour many times along a row;
 * a fill, or the two upright sides of a border or a box, change it a few times at most.
 */
function moreLines(ctx, inner, seen, own, by) {
    const { ref, cur, w, h } = ctx;
    const changes = (buf, y, dx, dy) => {
        let n = 0;
        for (let x = inner.x + 1; x < inner.x + inner.width; x++) {
            if (x + dx < 1 || x + dx >= w || y + dy < 0 || y + dy >= h || !own(x - 1, y) || !own(x, y))
                continue;
            if (away(buf, w, x + dx, y + dy, pixel(buf, w, x + dx - 1, y + dy)) > 60)
                n++;
        }
        return n;
    };
    let rows = 0;
    for (let y = inner.y; y < inner.y + inner.height; y++) {
        if (y >= seen.y && y < seen.y + seen.height)
            continue;
        // A few such rows are the edge of something; a line of small text is more than that high.
        rows = changes(ref, y, by.dx, by.dy) >= changes(cur, y, 0, 0) + 6 ? rows + 1 : 0;
        if (rows >= 4)
            return true;
    }
    return false;
}
/** Whether the two pictures agree in the element's box everywhere outside the elements inside it. */
function restAlike(ctx, el, box) {
    const { ref, cur, w, h } = ctx;
    const inner = clip(box, w, h);
    if (!inner)
        return false;
    const kids = ctx.elements.filter((k) => k.parent === el.index).map((k) => k.box);
    let off = 0;
    for (let y = inner.y; y < inner.y + inner.height; y++) {
        for (let x = inner.x; x < inner.x + inner.width; x++) {
            if (kids.some((k) => x >= k.x - 1 && x <= k.x + k.width && y >= k.y - 1 && y <= k.y + k.height))
                continue;
            // A few pixels are what rounding does.
            if (away(cur, w, x, y, pixel(ref, w, x, y)) > 40 && ++off > 8)
                return false;
        }
    }
    return true;
}
/** The finding for text that did not match as a whole although the reference draws its letters here. */
function textIsThere(ctx, el, box, off, cause) {
    const { ref, cur, w, h } = ctx;
    // A pixel is what rounding does.
    const moved = Math.abs(off.dx) > 1 || Math.abs(off.dy) > 1;
    const words = [
        off.dy ? `${Math.abs(off.dy)}px ${off.dy > 0 ? "lower" : "higher"}` : "",
        off.dx ? `${Math.abs(off.dx)}px further ${off.dx > 0 ? "right" : "left"}` : "",
    ].filter(Boolean).join(" and ");
    // Another fill behind the text is what can be read off the pictures, so it is named.
    const inner = clip(box, w, h);
    const shifted = inner && clip({ x: inner.x + off.dx, y: inner.y + off.dy, width: inner.width, height: inner.height }, w, h);
    const [there, here] = shifted && inner ? [dominant(ref, w, shifted), dominant(cur, w, inner)] : [undefined, undefined];
    const fill = there && here && Math.min(there.share, here.share) >= 0.5 && dist(there.color, here.color) > 12;
    const colors = fill ? ` (the background there is ${toHex(there.color)}, here ${toHex(here.color)})` : "";
    // With its own letters and all around the other elements alike, what differs is in them.
    const inside = !moved && !fill && !el.isLeaf && restAlike(ctx, el, box);
    return make("content", el, undefined, {
        severity: cause || inside ? "low" : "medium",
        confidence: "low",
        basis: "estimated",
        region: box,
        expected: "The same text, with the background, shape and inner spacing of the reference",
        actual: `"${el.text}" is ${moved ? `in the reference, ${words}` : "drawn at the same place"}, but its surroundings or its look differ${colors}`,
        suggestion: cause
            ? `Probably a side effect of the spacing or size change on ${cause.selector}. Fix that first, then re-inspect.`
            : inside
                ? `The text of ${el.selector} itself matches the reference: what differs is inside it. Fix the findings on the elements in it first.`
                : `Keep the text of ${el.selector}: its letters match the reference. Compare its text colour, background, border, corner radius and size, and what is inside it.`,
    });
}
/** Step 6: changed text, and textured elements that could not be found in the reference. */
export function reportText(ctx) {
    const { anchors, textChanged, wideSearched, unmatched, radius, ancestors, spacingContainers, flag, findings } = ctx;
    // A changed bold word or link moves the words after it: those are not other words of the paragraph.
    const resized = [...anchors.values()].filter((a) => a.scale !== 1).map((a) => a.el.index);
    const suspects = [...textChanged, ...resized, ...unmatched.map((u) => u.el.index)].flatMap((i) => ctx.byIndex.get(i) ?? []).filter((e) => e.text);
    const movedBy = (el, box) => {
        const inside = suspects.filter((e) => e !== el && ancestors(e).includes(el));
        if (!inside.length)
            return undefined;
        const r = clip(box, ctx.w, ctx.h);
        const lh = Math.max(8, px(el.style.lineHeight) || 1.3 * px(el.style.fontSize));
        if (!r)
            return undefined;
        // The first place that differs, reading from the top left.
        let [x0, y0] = [-1, -1];
        for (let y = r.y; y < r.y + r.height && (y0 < 0 || y < y0 + 0.7 * lh); y++) {
            for (let x = r.x; x < r.x + r.width; x++) {
                if (dist(pixel(ctx.ref, ctx.w, x, y), pixel(ctx.cur, ctx.w, x, y)) <= 90)
                    continue;
                if (y0 < 0)
                    y0 = y;
                if (x0 < 0 || x < x0)
                    x0 = x;
            }
        }
        if (y0 < 0)
            return undefined;
        const by = inside.find((e) => (e.lines ?? [e.box]).some((b) => x0 >= b.x - 2 && x0 <= b.x + b.width && y0 >= b.y - 2 && y0 <= b.y + b.height));
        return by && wordsMoved(ctx, r, el.box, lh, by, inside) ? by : undefined;
    };
    const follows = (el, region, by) => ({
        ...changedTextFinding(el, region),
        severity: "low",
        confidence: "low",
        suggestion: `Probably a side effect of the content finding on ${by.selector}: the words after it moved along. Fix that first, then re-inspect.`,
    });
    // 6. Text that differs from the reference (found, but changed rather than moved), and textured
    // elements that could not be found in the reference.
    for (const i of textChanged) {
        const a = anchors.get(i);
        if (!a)
            continue;
        const region = union([a.ink, a.refInk]);
        flag(region);
        const by = movedBy(a.el, a.ink);
        if (by) {
            findings.push(follows(a.el, region, by));
            continue;
        }
        const f = changedTextFinding(a.el, region);
        // Text of several lines inside a box whose width or padding changed wraps at other words: its
        // lines differ although its wording does not.
        const lh = px(a.el.style.lineHeight);
        const wraps = lh > 0 && a.el.box.height >= 1.5 * lh ? ancestors(a.el).find((e) => spacingContainers.has(e.index)) : undefined;
        findings.push(wraps
            ? { ...f, severity: "low", confidence: "low", suggestion: `Probably a side effect of the spacing or size change on ${wraps.selector} (text wraps differently). Fix that first, then re-inspect.` }
            : f);
    }
    for (const a of anchors.values()) {
        if (textChanged.has(a.el.index))
            continue;
        const run = otherLetters(ctx, a);
        if (!run)
            continue;
        // An icon, a check box or a marked word inside it is an element of its own, not letters of this text.
        if (inOthers(ctx, a, run))
            continue;
        // In a list that lost or gained a row, another row stands here, with other words beside this text.
        const row = ancestors(a.el).find((e) => ctx.anchorsIn(e).length > 1 || unmatched.some((u) => ancestors(u.el).includes(e)));
        if (row && (unmatched.some((u) => ancestors(u.el).includes(row)) || ctx.anchorsIn(row).some((o) => o.dx !== 0 || o.dy !== 0)))
            continue;
        flag(run);
        findings.push(changedTextFinding(a.el, run));
    }
    for (const u of unmatched) {
        flag(u.box);
        // A solid tile or dot with no content of its own (an icon background) that is at the same place
        // with the same fill in the reference, but was not found because its corners changed shape.
        if (!u.el.text && u.el.isLeaf) {
            const corner = solidRadiusFinding(ctx, u.el);
            if (corner) {
                findings.push(corner);
                continue;
            }
        }
        const by = movedBy(u.el, u.box);
        if (by) {
            findings.push(follows(u.el, u.box, by));
            continue;
        }
        const label = movedLabel(ctx, u.el, u.box);
        if (label) {
            findings.push(label);
            continue;
        }
        const cause = ancestors(u.el).find((a) => spacingContainers.has(a.index));
        const reach = wideSearched.has(u.el.index) ? Math.max(radius, WIDE_RADIUS) : radius;
        // An element with others inside it matches badly when only they changed. Its own text is looked
        // at without them.
        const own = u.el.isLeaf ? null : textNearby(ctx, u.el, u.box);
        if (own && !own.dx && !own.dy) {
            findings.push(textIsThere(ctx, u.el, u.box, own, cause));
            continue;
        }
        // Text drawn at the same place in the reference that still did not match renders differently:
        // say so instead of "not found", and measure the line height when the lines show it.
        const tr = cause || own ? null : textRender(ctx, u.el, u.box);
        if (tr && tr.lineDelta !== 0) {
            const d = tr.lineDelta;
            const lh = px(u.el.style.lineHeight);
            const want = lh > 0 ? `line-height ≈ ${fmt(lh + d)}` : `line-height about ${Math.abs(d)}px ${d > 0 ? "larger" : "smaller"}`;
            findings.push(make("typography", u.el, "line-height", {
                severity: severityForPx(Math.abs(d) * tr.lines),
                confidence: "medium",
                basis: "estimated",
                region: u.box,
                expected: `${want} (its ${tr.lines} lines sit ${Math.abs(d)}px ${d > 0 ? "further apart" : "closer together"} per line in the reference)`,
                actual: `line-height ${u.el.style.lineHeight}`,
                suggestion: `Set line-height of ${u.el.selector} to ${lh > 0 ? `about ${fmt(lh + d)}` : `about ${Math.abs(d)}px ${d > 0 ? "more" : "less"}`}. Content below it moved only because of this; do not move it.`,
            }));
            continue;
        }
        if (tr && tr.sameLetters >= SAME_LETTERS && looksLikeWeight(tr, u.el.text)) {
            const heavier = tr.inkRatio > 1;
            const now = Number(u.el.style.fontWeight) || 400;
            const guess = Math.max(100, Math.min(900, now + (heavier ? 200 : -200)));
            const pct = Math.round(Math.abs(tr.inkRatio - 1) * 100);
            const wide = Math.abs(tr.widthRatio - 1) < 0.02 ? "as wide" : heavier ? "wider" : "narrower";
            findings.push(make("typography", u.el, "font-weight", {
                severity: "medium",
                confidence: "medium",
                basis: "estimated",
                region: u.box,
                expected: `font-weight ≈ ${guess} (${heavier ? "heavier" : "lighter"}: about ${pct}% ${heavier ? "more" : "less"} ink, same height, ${wide})`,
                actual: `font-weight ${u.el.style.fontWeight}`,
                suggestion: `Make the text of ${u.el.selector} ${heavier ? "bolder" : "lighter"} (font-weight about ${guess}); keep its font-size and position.`,
            }));
            continue;
        }
        if (tr) {
            if (tr.sameLetters < SAME_LETTERS) {
                findings.push(make("content", u.el, undefined, {
                    severity: "medium",
                    confidence: "low",
                    basis: "estimated",
                    region: u.box,
                    expected: "The text the reference shows at this place",
                    actual: `"${u.el.text}" is at the same place, but the letters do not line up with the reference: its wording or its font may differ${looksLikeWeight(tr) ? `. The reference has about ${Math.round(Math.abs(tr.inkRatio - 1) * 100)}% ${tr.inkRatio > 1 ? "more" : "less"} ink there, so it can also be the same words in another font-weight` : ""}`,
                    suggestion: `Read the text in the design at this place first and compare it with ${u.el.selector}. If the words are the same, compare its font-weight, font-family, letter-spacing and line breaks.`,
                }));
                continue;
            }
            const pct = Math.round(Math.abs(tr.inkRatio - 1) * 100);
            const heavier = tr.inkRatio >= 1.12 ? "heavier" : tr.inkRatio <= 0.89 ? "lighter" : "";
            findings.push(make("content", u.el, undefined, {
                severity: "medium",
                confidence: "low",
                basis: "estimated",
                region: u.box,
                expected: `Text rendered as in the reference${heavier ? ` (it has about ${pct}% ${tr.inkRatio > 1 ? "more" : "less"} ink there: ${heavier} glyphs)` : ""}`,
                actual: `"${u.el.text}" is drawn at the same place but renders differently (weight, line height, font or text)`,
                suggestion: `Compare the computed font-weight (now ${u.el.style.fontWeight}), line-height (now ${u.el.style.lineHeight}), font-family and letter-spacing of ${u.el.selector} with the reference, then its text; it did not move.`,
            }));
            continue;
        }
        // Nothing like it nearby, and the reference shows one flat colour where it is: the design has
        // no such element here. That is an extra element, not changed content.
        const here = clip(u.box, ctx.w, ctx.h);
        // Unless the reference has content of about this size somewhere else that this page lacks: then
        // the element may sit there in the design (moved further than the search reaches).
        const elsewhere = ctx.input.regions.some((r) => {
            const box = clip({ x: r.x, y: r.y, width: r.width, height: r.height }, ctx.w, ctx.h);
            if (!box || !here || overlap(box, here) > 0)
                return false;
            const like = (a, b) => Math.abs(a - b) <= Math.max(4, 0.3 * Math.max(a, b));
            return like(box.width, here.width) && like(box.height, here.height) && stdDev(ctx.curL, ctx.w, box) <= 3 && stdDev(ctx.refL, ctx.w, box) >= 8;
        });
        // Nor when other elements of the same rule were found at another size: this one most likely
        // changed size with them and only failed to match (its place in the reference is then between
        // two rows of the design, which is plain too).
        const rule = (s) => s.replace(/:nth-of-type\(\d+\)/g, "").replace(/ >> nth=\d+/g, "");
        const mine = rule(u.el.selector);
        const resizedTwin = [...anchors.values()].some((a) => a.scale !== 1 && a.el.index !== u.el.index && rule(a.el.selector) === mine);
        if (!cause && !elsewhere && !resizedTwin && here && area(here) >= 48 && stdDev(ctx.refL, ctx.w, here) <= 3 && dominant(ctx.ref, ctx.w, here).share >= 0.97 && stdDev(ctx.curL, ctx.w, here) >= 8) {
            findings.push(make("unexpected-element", u.el, undefined, {
                severity: "medium",
                confidence: "medium",
                basis: "estimated",
                region: u.box,
                expected: "Nothing at this place in the reference (plain background)",
                actual: u.el.text ? `"${u.el.text}" (${u.el.selector})` : `Element ${u.el.selector}`,
                suggestion: `Check whether ${u.el.selector} belongs here: nothing like it is within ${reach}px in the reference. Remove it, or move it if it sits elsewhere in the design.`,
            }));
            continue;
        }
        // Text whose letters are there is not missing, whatever became of the box around it.
        const off = own ?? textNearby(ctx, u.el, u.box);
        if (off) {
            findings.push(textIsThere(ctx, u.el, u.box, off, cause));
            continue;
        }
        findings.push(make("content", u.el, undefined, {
            severity: cause ? "low" : "medium",
            confidence: "low",
            basis: "estimated",
            region: u.box,
            expected: "Content as in the reference at this location",
            actual: u.el.text
                ? `"${u.el.text}" was not found in the reference within ${reach}px`
                : `Element was not found in the reference within ${reach}px`,
            suggestion: cause
                ? `Probably a side effect of the spacing or size change on ${cause.selector} (text wraps differently). Fix that first, then re-inspect.`
                : `Check ${u.el.selector}: its text, icon or image differs, wraps differently, or moved more than ${reach}px.`,
        }));
    }
}
