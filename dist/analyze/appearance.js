import { MATCH, STRONG } from "./constants.js";
import { area, clip } from "./geometry.js";
import { dist, dominant, fillColor, ink, inkBox, inkMass, parseCssColor, pixel, px, toHex } from "./pixels.js";
import { make } from "./findings.js";
/**
 * Bolder text is also wider, so a weight change can match the reference best at a slightly
 * larger or smaller size. Ink per area tells them apart: scaling text keeps it, a weight change
 * moves it by a fifth or more. Returns the ink ratio (reference / page, size taken out) when it
 * points at weight, else undefined.
 */
const WEIGHT_SCALE = 0.12;
const WEIGHT_INK = 1.15;
function weightNotSize(ctx, a) {
    if (Math.abs(1 - a.scale) > WEIGHT_SCALE)
        return undefined;
    const rb = clip(a.refBox, ctx.w, ctx.h);
    if (!rb || rb.width !== a.refBox.width || rb.height !== a.refBox.height)
        return undefined;
    // Compare the glyphs on both sides. The page side is the whole element box, which on a button
    // or badge also holds padding, border and rounded-off corners; the reference side is the
    // matched text only. Their own ink boxes put both on the same footing.
    const ci = inkBox(ctx.cur, ctx.w, a.box, px(a.el.style.borderTopLeftRadius));
    const ri = inkBox(ctx.ref, ctx.w, rb);
    if (!ci || !ri)
        return undefined;
    const cur = inkMass(ctx.cur, ctx.w, ci);
    const ref = inkMass(ctx.ref, ctx.w, ri);
    if (cur <= 0 || ref <= 0)
        return undefined;
    const ratio = ref / (cur * a.scale * a.scale);
    // The direction must agree with the width: bolder (more ink) text is wider, not narrower.
    if (ratio >= WEIGHT_INK && a.scale > 1)
        return ratio;
    if (ratio <= 1 / WEIGHT_INK && a.scale < 1)
        return ratio;
    return undefined;
}
/** Other letter-spacing makes a text as much wider or narrower as a font size this close. */
const SMALL_STEP = 0.08;
/** Step 2: elements that only match the reference at another size get a font-size finding. */
export function reportFontSizes(ctx) {
    const { anchors, explained, flag, findings } = ctx;
    // 2. Typography: elements that only match at another size.
    for (const a of anchors.values()) {
        if (a.scale === 1)
            continue;
        explained.add(a.el.index);
        const expected = Math.round(px(a.el.style.fontSize) * a.scale);
        flag(a.box, a.refBox);
        const inkRatio = weightNotSize(ctx, a);
        if (inkRatio !== undefined) {
            const heavier = inkRatio > 1;
            const now = Number(a.el.style.fontWeight) || 400;
            const guess = Math.max(100, Math.min(900, now + (heavier ? 200 : -200)));
            const pct = Math.round(Math.abs(inkRatio - 1) * 100);
            findings.push(make("typography", a.el, "font-weight", {
                severity: "medium",
                confidence: "medium",
                basis: "estimated",
                region: a.box,
                expected: `font-weight ≈ ${guess} (${heavier ? "heavier" : "lighter"}: about ${pct}% ${heavier ? "more" : "less"} ink at the same size)`,
                actual: `font-weight ${a.el.style.fontWeight}`,
                suggestion: `Make the text of ${a.el.selector} ${heavier ? "bolder" : "lighter"} (font-weight about ${guess}); keep its font-size.`,
            }));
            continue;
        }
        findings.push(make("typography", a.el, "font-size", {
            severity: Math.abs(1 - a.scale) >= 0.2 ? "high" : "medium",
            confidence: a.score >= STRONG ? "high" : "medium",
            basis: "estimated",
            region: a.box,
            expected: `font-size ≈ ${expected}px (text matches the reference at ${a.scale}x)`,
            actual: `font-size ${a.el.style.fontSize}`,
            suggestion: `Set font-size of ${a.el.selector} to about ${expected}px.${Math.abs(1 - a.scale) <= SMALL_STEP ? " A step this small can also be the letter-spacing: compare how tall the letters are first." : ""}`,
        }));
    }
}
/** Whether a box still shows its own colour in the reference, over more of it than the other one. */
function keepsColor({ ref, cur, w, h }, e, own, other) {
    const b = clip(e.box, w, h);
    if (!b)
        return false;
    let [kept, changed] = [0, 0];
    for (let y = b.y; y < b.y + b.height; y += 2) {
        for (let x = b.x; x < b.x + b.width; x += 2) {
            if (dist(pixel(cur, w, x, y), own) > 12)
                continue;
            const p = pixel(ref, w, x, y);
            if (dist(p, own) <= 12)
                kept++;
            else if (dist(p, other) <= 12)
                changed++;
        }
    }
    return kept > changed;
}
/** Whether a box is filled with this colour in the reference. */
function mostly({ ref, w, h }, e, color) {
    const b = clip(e.box, w, h);
    const d = b && dominant(ref, w, b);
    return !!d && d.share >= 0.4 && dist(d.color, color) <= 12;
}
/** Step 4: colour of each located element, compared at the matched position. */
export function reportColors(ctx) {
    const { ref, cur, w, h, anchors, hasDiff, ancestors, flag, findings } = ctx;
    // 4. Colour of each located element, compared at the matched position.
    const colorKeys = new Set();
    for (const a of anchors.values()) {
        if (a.scale !== 1 || a.score < MATCH || !hasDiff(a.box))
            continue;
        const rb = clip(a.refBox, w, h);
        if (!rb || rb.width !== a.box.width || rb.height !== a.box.height)
            continue;
        const dCur = dominant(cur, w, a.box);
        const dRef = dominant(ref, w, rb);
        if (dCur.share >= 0.3 && dRef.share >= 0.3 && dist(dCur.color, dRef.color) > 24) {
            const chain = [a.el, ...ancestors(a.el)];
            const filled = chain.findIndex((e) => {
                const c = parseCssColor(e.style.backgroundColor);
                return c !== null && c.alpha > 0.95 && dist(c.rgb, dCur.color) <= 24;
            });
            // One row of a panel in another colour: the row gets a colour, and the panel keeps its own.
            const kept = filled > 0 && keepsColor(ctx, chain[filled], dCur.color, dRef.color);
            const owner = kept ? chain.slice(0, filled).reverse().find((e) => mostly(ctx, e, dRef.color)) : chain[filled];
            const key = owner ? `${owner.selector}|bg` : "";
            // The container pass may already have reported this background.
            const reported = owner !== undefined && findings.some((f) => f.key === `color|${owner.selector}|background-color`);
            if (owner && !reported && !colorKeys.has(key)) {
                colorKeys.add(key);
                flag(a.box, rb);
                findings.push(make("color", owner, "background-color", {
                    severity: dist(dCur.color, dRef.color) >= 80 && area(a.box) >= 400 ? "high" : "medium",
                    confidence: dCur.share >= 0.5 && dRef.share >= 0.5 ? "high" : "medium",
                    basis: "estimated",
                    region: clip(owner.box, w, h) ?? a.box,
                    expected: `background-color ≈ ${toHex(fillColor(ref, w, rb))}`,
                    actual: `background-color ${toHex(dCur.color)} (${owner.style.backgroundColor})`,
                    suggestion: `Set background-color of ${owner.selector} to ${toHex(fillColor(ref, w, rb))}.`,
                }));
            }
        }
        // Ink colour is only compared for text, so it is not computed for images and canvases.
        const textColor = a.el.text ? parseCssColor(a.el.style.color) : null;
        if (!textColor)
            continue;
        // The glyphs only: the rest of the matched box can hold something else in the reference (the
        // page background beside a sidebar that is narrower there), which is not the text's colour.
        // A border is not text: without a fill of its own the "ink" of a box reaches to its edge.
        const st = a.el.style;
        const [bt, br, bb, bl] = [st.borderTopWidth, st.borderRightWidth, st.borderBottomWidth, st.borderLeftWidth].map((v) => Math.ceil(px(v ?? "0")));
        const inside = (r, b) => {
            const [x, y] = [Math.max(r.x, b.x + bl), Math.max(r.y, b.y + bt)];
            const [x1, y1] = [Math.min(r.x + r.width, b.x + b.width - br), Math.min(r.y + r.height, b.y + b.height - bb)];
            return x1 > x && y1 > y ? { x, y, width: x1 - x, height: y1 - y } : null;
        };
        // On a fill of its own the ink is the whole box, round corners with what lies behind them included.
        const [inkCur, inkRef] = [a.self?.ink ?? a.ink, a.self?.refInk ?? a.refInk];
        const gCur = clip(inside(inkCur, a.box) ?? inkCur, w, h);
        const gRef = clip(inside(inkRef, a.refBox) ?? inkRef, w, h);
        const iCur = ink(cur, w, gCur && gRef && gCur.width === gRef.width && gCur.height === gRef.height ? gCur : a.box, dCur.color);
        const iRef = ink(ref, w, gCur && gRef && gCur.width === gRef.width && gCur.height === gRef.height ? gRef : rb, dRef.color);
        // Thin letters never reach their full colour. How far this page's do is known, and the same letters
        // in the reference fall as far short.
        const full = (c) => {
            const to = textColor.rgb.map((v, k) => v - dCur.color[k]);
            const of = to.reduce((sum, v) => sum + v * v, 0);
            const reach = of ? to.reduce((sum, v, k) => sum + v * (iCur.color[k] - dCur.color[k]), 0) / of : 1;
            if (a.scale !== 1 || textColor.alpha < 1 || reach < 0.7 || reach > 0.99)
                return c;
            return c.map((v, k) => Math.max(0, Math.min(255, Math.round(dRef.color[k] + (v - dRef.color[k]) / reach))));
        };
        if (iCur.share >= 0.02 &&
            iRef.share >= 0.02 &&
            dist(iCur.color, iRef.color) > 40 &&
            textColor &&
            toHex(iRef.color) !== toHex(textColor.rgb) &&
            dist(full(iRef.color), textColor.rgb) > 12 &&
            dist(textColor.rgb, iCur.color) <= 60) {
            flag(a.box, rb);
            findings.push(make("color", a.el, "color", {
                severity: dist(iCur.color, iRef.color) >= 100 ? "high" : "medium",
                confidence: "medium",
                basis: "estimated",
                region: a.box,
                expected: `text color ≈ ${toHex(full(iRef.color))}`,
                actual: `color ${toHex(textColor.rgb)} (${a.el.style.color})`,
                suggestion: `Set color of ${a.el.selector} to ${toHex(full(iRef.color))}.`,
            }));
        }
    }
}
