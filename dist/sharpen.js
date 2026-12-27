// Things that can be read straight off both pictures, once it is known where to look: how wide a border
// is and in which colour it is drawn, how far apart the letters of a line are, where a text breaks into
// lines, and how far a box keeps its content from its side. The general search reads them as something
// near by (another font size, another column, a text that is not there), so what is read here replaces
// that. Each reading needs its own proof in the pixels, and says nothing without it.
import { inkBox, luma, parseCssColor } from "./analyze/pixels.js";
import { makeTemplate, ncc } from "./analyze/search.js";
import { bottom, right } from "./checks/verdict.js";
import { vacatedBox } from "./compare.js";
const SIDES = ["top", "right", "bottom", "left"];
/** Two colours that a person does not tell apart, as a sum over the channels. */
const SAME = 12;
const far = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
const px = (v) => `${Math.round(v * 10) / 10}px`;
const ruleOf = (e) => e.selector.split(" > ").pop().replace(/:nth-of-type\(\d+\)/g, "");
const median = (vs) => [...vs].sort((a, b) => a - b)[Math.floor(vs.length / 2)];
/** The most frequent value, and its share. */
function mode(vs) {
    const n = new Map();
    for (const v of vs)
        n.set(v, (n.get(v) ?? 0) + 1);
    const [value, count] = [...n].sort((a, b) => b[1] - a[1])[0] ?? [NaN, 0];
    return { value, share: vs.length ? count / vs.length : 0 };
}
function spread(l, w) {
    const out = Float32Array.from(l);
    for (let i = 1; i < l.length - 1; i++)
        if (i % w > 0 && i % w < w - 1)
            out[i] = (l[i - 1] + 2 * l[i] + l[i + 1]) / 4;
    return out;
}
export function sharpen(ref, cur, elements, findings, places, geo, onlyLines = false) {
    const big = findings.filter((f) => f.severity !== "low");
    const [w, h] = [cur.width, Math.min(ref.height, cur.height)];
    const at = (img, x, y) => {
        if (x < 0 || y < 0 || x >= w || y >= img.height)
            return undefined;
        const i = (y * img.width + x) * 4;
        return [img.data[i], img.data[i + 1], img.data[i + 2]];
    };
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const inside = (e, box) => {
        for (let p = e && byIndex.get(e.parent); p; p = byIndex.get(p.parent))
            if (p === box)
                return true;
        return false;
    };
    const elementOf = (f) => bySelector.get(f.element ?? "");
    let lumas;
    const light = () => (lumas ??= { cur: luma(cur.data, w * h), ref: luma(ref.data, w * h) });
    let soft;
    /** The same with each pixel spread over its neighbours in the row: letters look alike then wherever between two pixels they begin. */
    const softened = () => (soft ??= { cur: spread(light().cur, w), ref: spread(light().ref, w) });
    const base = { confidence: "medium", basis: "estimated" };
    const kidsOf = new Map();
    for (const e of elements)
        kidsOf.set(e.parent, [...(kidsOf.get(e.parent) ?? []), e]);
    const under = (e) => (kidsOf.get(e.index) ?? []).flatMap((k) => [k, ...under(k)]);
    /** The children that take up room, in the order of the page. */
    const flow = (e) => (kidsOf.get(e.index) ?? []).filter((k) => k.layout && !/absolute|fixed/.test(k.layout.position) && k.box.width > 0 && k.box.height > 0);
    /** A patch of colour, and no text. */
    const filled = (e) => !e.text && (parseCssColor(e.style.backgroundColor)?.alpha ?? 0) > 0.05;
    /** How far what is in an element moved, when nearly all of it moved alike. */
    const movedBy = (e, way, which = () => true) => {
        const all = [e, ...under(e)].filter((k) => k.isLeaf && which(k)).flatMap((k) => { const m = places.moved.get(k.index); return m ? [m[way]] : []; });
        const { value, share } = mode(all);
        return share >= 0.8 ? value : undefined;
    };
    if (onlyLines)
        return [...lines(), ...outlines()];
    return [...borders(), ...lines(), ...outlines(), ...together(), ...spacedLetters(), ...rewrapped(), ...insets(), ...items(), ...rowGaps(), ...columnGaps(), ...aligned(), ...innerPadding(), ...sameHeight()];
    /** Borders that stand where they stood, with another width or in another colour. */
    function borders() {
        const out = [];
        /** Boxes with one colour on all their lines, of which only one side could be read. */
        const oneRead = [];
        for (const e of elements) {
            const l = e.layout;
            if (!l || l.transformed || !l.border.some((b) => b >= 1) || e.box.width < 16 || e.box.height < 12)
                continue;
            if (big.some((f) => f.element === e.selector && /^border-(color|.*width)/.test(f.property ?? "")))
                continue;
            const g = geo.get(e.index);
            const then = g && !g.inferred && !g.match?.ambiguous ? g.then : undefined;
            const spots = [e.box, ...(then && (then.x !== e.box.x || then.y !== e.box.y || then.width !== e.box.width || then.height !== e.box.height) ? [then] : [])];
            const read = spots.map((b) => SIDES.map((_, k) => sideOf(e, k, b))).find((s) => s.some((x) => x));
            if (!read)
                continue;
            const wide = read.flatMap((s, k) => (s && s.width !== s.now ? [{ ...s, k }] : []));
            const dyed = read.flatMap((s, k) => (s && s.width === s.now && far(s.then, s.color) > SAME ? [{ ...s, k }] : []));
            const drawn = read.filter((s) => s).length;
            // More than one side with a width of its own is another box in this place.
            if (wide.length && (wide.length === 1 || wide.length === drawn) && wide.every((s) => s.width === wide[0].width && s.now === wide[0].now)) {
                const name = wide.length === 1 ? `border-${SIDES[wide[0].k]}-width` : "border-width";
                const by = wide[0].width - wide[0].now;
                out.push({
                    finding: {
                        ...base, key: `size|${e.selector}|${name}`, category: "size", severity: "medium", element: e.selector, region: { ...e.box }, property: name,
                        expected: `${name} ≈ ${px(wide[0].width)}`, actual: `${name} ${px(wide[0].now)}`,
                        suggestion: `Set ${name} of ${e.selector} to ${px(wide[0].width)}: the line is in the design at the same edge and in the same colour, only ${by > 0 ? "thicker" : "thinner"}. What is inside moves with it.`,
                    },
                    explains: big.filter((f) => {
                        const o = elementOf(f);
                        if (o !== e && !inside(o, e))
                            return false;
                        if (f.category === "color" || f.category === "typography" || f.category === "missing-element" || f.category === "unexpected-element")
                            return false;
                        const was = vacatedBox(f);
                        // A line this much thicker moves nothing further than that, and a box by no more than both its lines.
                        if (was && f.region)
                            return Math.max(Math.abs(was.x - f.region.x), Math.abs(was.y - f.region.y)) <= Math.abs(by) + 1;
                        return o === e && /^(size|spacing|position|visual-difference)$/.test(f.category) && steps(f).some((s) => s > 0) && steps(f).every((s) => s <= 2 * Math.abs(by) + 1);
                    }),
                });
            }
            else if (dyed.length && dyed.length === drawn && dyed.every((s) => far(s.then, dyed[0].then) <= SAME && far(s.color, dyed[0].color) <= SAME)) {
                const [{ then: was, color }] = dyed;
                // A side outside the pictures cannot be read. With one CSS colour on all its lines, two sides
                // that agree stand for all of them.
                const lined = l.border.filter((b) => b >= 1).length;
                const uniform = new Set(l.lineColors?.filter((_, k) => l.border[k] >= 1)).size === 1;
                const name = drawn === 4 || drawn === lined || (uniform && drawn > 1) ? "border-color" : `border-${SIDES[dyed[0].k]}-color`;
                out.push({
                    finding: {
                        ...base, key: `color|${e.selector}|border-color`, category: "color", severity: far(was, color) >= 40 ? "medium" : "low", element: e.selector, region: { ...e.box }, property: name,
                        expected: `${name} ≈ ${hex(was)}`, actual: `${name} ${hex(color)}`,
                        suggestion: `Set ${name} of ${e.selector} to ${hex(was)}: the line is in the design at the same edge and as thick, in this colour.`,
                    },
                    explains: big.filter((f) => f.category === "visual-difference" && f.region && onLines(f.region, elements.filter((o) => ruleOf(o) === ruleOf(e)))),
                });
                if (uniform && name !== "border-color")
                    oneRead.push({ e, finding: out[out.length - 1].finding });
            }
        }
        // One side stands for all of them only when a box of the same kind is already told so.
        for (const { e, finding } of oneRead) {
            const value = finding.expected.slice(finding.expected.indexOf("≈"));
            const alike = [...big, ...out.map((r) => r.finding)].some((f) => {
                const o = elementOf(f);
                return !!o && ruleOf(o) === ruleOf(e) && f.expected === `border-color ${value}`;
            });
            if (!alike)
                continue;
            finding.property = "border-color";
            finding.expected = `border-color ${value}`;
            finding.actual = `border-color${finding.actual.slice(finding.actual.indexOf(" "))}`;
            finding.suggestion = finding.suggestion.replace(/^Set border-\w+-color/, "Set border-color");
        }
        // Boxes under one another each grow by their lines, so a later one stands off by those of all before it.
        for (const r of out) {
            const e = elementOf(r.finding);
            const of = /^border-((top|bottom)-)?width$/.test(r.finding.property ?? "");
            if (!of)
                continue;
            const step = (f) => Math.abs(parseFloat(f.expected.split("≈ ")[1]) - parseFloat(f.actual.split("width ")[1])) * (f.property === "border-width" ? 2 : 1);
            const above = out.filter((o) => { const b = elementOf(o.finding); return ruleOf(b) === ruleOf(e) && o.finding.property === r.finding.property && o.finding.expected === r.finding.expected && bottom(b.box) <= e.box.y + 1; });
            const most = above.length * step(r.finding) + step(r.finding) / 2 + 1;
            r.explains.push(...big.filter((f) => {
                const o = elementOf(f);
                const was = f.category === "position" && (o === e || inside(o, e)) ? vacatedBox(f) : undefined;
                return above.length > 0 && !r.explains.includes(f) && !!was && !!f.region && Math.abs(was.x - f.region.x) <= step(r.finding) / 2 + 1 && Math.abs(was.y - f.region.y) <= most;
            }));
        }
        return out.slice(0, 24);
    }
    /** A box with a line around it that is wider or narrower: the line along its top runs on to another place. */
    function outlines() {
        const out = [];
        const told = new Set();
        const lined = (e) => !!e.layout && e.layout.border.every((b) => b >= 1);
        // The outer one first: what is in it is as wide as it lets it be.
        for (const e of elements) {
            const l = e.layout;
            if (!l || l.transformed || l.direction !== "ltr" || l.border.some((b) => b < 1 || Math.abs(b - Math.round(b)) > 0.05) || e.box.width < 40 || e.box.height < 24 || e.isLeaf || e.text || l.display.startsWith("inline"))
                continue;
            if (big.some((f) => { const o = elementOf(f); return !!o && (o === e || inside(e, o)) && /width|gap|columns|padding/.test(f.property ?? ""); }))
                continue;
            const radius = Math.ceil(Math.min(parseFloat(e.style.borderTopLeftRadius) || 0, e.box.height / 3)) + 1;
            const [x0, x1, y0, y1] = [Math.round(e.box.x), Math.round(right(e.box)) - 1, Math.round(e.box.y), Math.round(bottom(e.box)) - 1];
            const color = at(cur, Math.round((x0 + x1) / 2), y0);
            if (!color || [...told].some((t) => inside(e, t)))
                continue;
            // Boxes that touch draw one line together.
            const row = elements.filter((o) => o !== e && !inside(o, e) && !inside(e, o) && o.box.y < bottom(e.box) && bottom(o.box) > e.box.y);
            if (row.some((o) => Math.abs(o.box.x - right(e.box)) <= 3 || Math.abs(right(o.box) - e.box.x) <= 3))
                continue;
            // The design has this box here: its texts are found in it, at the same height, and are the same.
            const texts = under(e).filter((k) => k.text);
            const seen = texts.flatMap((k) => places.moved.get(k.index) ?? []);
            if (!seen.length || seen.length < 0.6 * texts.length || (texts.length < 3 ? seen.some((m) => Math.abs(m.dy) > 1) : Math.abs(places.moved.get(texts[0].index)?.dy ?? 9) > 1))
                continue;
            if (big.some((f) => { const o = elementOf(f); return !!o && inside(o, e) && /^(typography|content)$/.test(f.category); }))
                continue;
            // A box as wide as its words has no width of its own.
            const inks = texts.flatMap((k) => { const ink = lineInk(cur, k); return ink ? [right(ink)] : []; });
            if (!inks.length || Math.max(...inks) >= right(l.box) - l.border[1] - l.padding[1] - 6)
                continue;
            const on = (img, x, y) => { const c = at(img, x, y); return !!c && far(c, color) <= SAME; };
            /** How far to the right the line along the top goes, when it starts where this one does. */
            const end = (img) => {
                if (!on(img, x0 + radius, y0) || on(img, x0 - 2, y0))
                    return undefined;
                // It is a line, and not the edge of an area in this colour.
                if (on(img, x0 + radius + 8, y0 - 1) || on(img, x0 + radius + 8, y0 + Math.round(l.border[0]) + 1))
                    return undefined;
                let x = x0 + radius;
                while (x < w && on(img, x, y0))
                    x++;
                return x - 1 + radius - 1;
            };
            /** The line down the side at x, over the height that both boxes have. */
            const side = (img, x) => {
                const [from, to] = [y0 + radius + 2, Math.min(y1 - radius - 2, y0 + 60)];
                let n = 0;
                for (let y = from; y <= to; y++)
                    if (on(img, x, y) && !on(img, x + 2, y))
                        n++;
                return to - from >= 6 && n >= 0.95 * (to - from + 1);
            };
            const [then, now] = [end(ref), end(cur)];
            if (then === undefined || now === undefined || Math.abs(now - x1) > 3) {
                // What cannot be read off this one is not put on the boxes in it.
                if (lined(e))
                    told.add(e);
                continue;
            }
            if (Math.abs(then - now) < 3)
                continue;
            const place = [0, -1, 1, -2, 2, -3, 3].map((d) => then + d).find((x) => side(ref, x));
            if (place === undefined || ![0, -1, 1].some((d) => side(ref, x0 + d) || leftSide(ref, x0 + d)))
                continue;
            const by = place - x1;
            if (Math.abs(by) < 3)
                continue;
            // Another side on the way there is the end of another box.
            let crossed = false;
            for (let x = x0 + 6; x < place - 3 && !crossed; x++)
                crossed = side(ref, x) && on(ref, x, y0 + 1) && under(e).every((k) => Math.abs(right(k.box) - 1 - x) > Math.abs(by) + 2);
            if (crossed)
                continue;
            // Its texts begin where they began, or are in the middle of the other width.
            if (!(seen.filter((m) => Math.abs(m.dx) <= 1).length >= 0.5 * seen.length || seen.every((m) => Math.abs(m.dx - by / 2) <= 1.5)))
                continue;
            told.add(e);
            out.push({
                finding: {
                    ...base, key: `size|${e.selector}|width`, category: "size", severity: Math.abs(by) >= 8 ? "high" : "medium", element: e.selector, region: { ...e.box, width: Math.max(e.box.width, e.box.width + by) }, property: "width",
                    expected: `width ≈ ${px(e.box.width + by)}`, actual: `width ${px(e.box.width)}`,
                    suggestion: `Make ${e.selector} ${px(Math.abs(by))} ${by > 0 ? "wider" : "narrower"} (its width or max-width, or what gives it its room): the line around it is in the design with its right side there.`,
                },
                explains: big.filter((f) => { const o = elementOf(f); return !!o && inside(o, e) && /^(size|position|visual-difference)$/.test(f.category) && !/height/.test(f.property ?? "") && (f.category === "visual-difference" || steps(f).every((s) => s <= Math.abs(by) + 1)); }),
            });
            function leftSide(img, x) {
                const [from, to] = [y0 + radius + 2, Math.min(y1 - radius - 2, y0 + 60)];
                let n = 0;
                for (let y = from; y <= to; y++)
                    if (on(img, x, y) && !on(img, x - 2, y))
                        n++;
                return n >= 0.95 * (to - from + 1);
            }
        }
        return out.slice(0, 24);
    }
    /** Everything in a box stands further to one side by the same, and what is around the box does not: the box moved. */
    function together() {
        const out = [];
        const taken = new Set();
        for (const e of elements) {
            const l = e.layout;
            if (!l || l.transformed || filled(e) || l.border.some((b) => b >= 1) || [...taken].some((t) => inside(e, t)))
                continue;
            const kids = flow(e);
            const own = big.filter((f) => f.category === "position" && inside(elementOf(f), e));
            if (kids.length < 3 || own.length < 3)
                continue;
            const by = kids.map((k) => movedBy(k, "dx"));
            const known = by.filter((v) => v !== undefined);
            const { value } = mode(known);
            if (Math.abs(value) < 3 || known.length < 0.7 * kids.length || !known.every((v) => Math.abs(v - value) <= 1))
                continue;
            // Rows that are all as far off can be in a box that is only wider: then what stands at its other side did not move.
            const all = under(e).filter((k) => k.isLeaf).flatMap((k) => { const m = places.moved.get(k.index); return m ? [m.dx] : []; });
            if (all.filter((v) => Math.abs(v - value) <= 1).length < 0.95 * all.length)
                continue;
            // Around it all stands: else a box further out changed, and this one follows it.
            const around = elements.filter((k) => k.isLeaf && k !== e && !inside(k, e)).flatMap((k) => { const m = places.moved.get(k.index); return m ? [m.dx] : []; });
            if (around.some((v) => Math.abs(v) > 1))
                continue;
            const explains = own.filter((f) => { const was = vacatedBox(f); return !!was && !!f.region && Math.abs(was.x - f.region.x - value) <= 1 && Math.abs(was.y - f.region.y) <= 1; });
            if (explains.length < own.length)
                continue;
            taken.add(e);
            const [x, y] = [Math.round(l.box.x), Math.round(l.box.y)];
            out.push({
                finding: {
                    ...base, key: `position|${e.selector}|`, category: "position", severity: "high", element: e.selector, region: { ...e.box },
                    expected: `top-left ≈ (${x + Math.round(value)}, ${y})`, actual: `top-left (${x}, ${y})`,
                    suggestion: `Move ${e.selector} ${px(Math.abs(value))} to the ${value > 0 ? "right" : "left"} (its margin, or how the box around it places it): everything in it is that much further ${value > 0 ? "right" : "left"} in the design. Do not move what is in it one by one.`,
                },
                explains,
            });
        }
        return out;
    }
    /** A line around a box, or along one side of it, that only one of the two pictures has. */
    function lines() {
        const out = [];
        for (const e of elements) {
            const l = e.layout;
            if (!l || l.transformed || e.box.width < 24 || e.box.height < 16)
                continue;
            if (big.some((f) => f.element === e.selector && /^(border|border-(color|.*width))$/.test(f.property ?? "")))
                continue;
            const has = l.border.some((b) => b >= 1);
            const fill = parseCssColor(e.style.backgroundColor);
            const g = geo.get(e.index);
            const then = g && !g.inferred && !g.match?.ambiguous ? g.then : undefined;
            // Boxes under one another that all lost their lines move up by those of the ones before them.
            const dy = movedBy(e, "dy") ?? 0;
            const got = [];
            for (let k = 0; k < 4; k++) {
                const s = oneSided(e, k, then, dy);
                if (s)
                    got.push({ ...s, k });
                // One side that kept its line is enough to say nothing.
                else if (l.border[k] >= 1)
                    break;
            }
            if (!got.length || got.some((s) => s.width !== got[0].width || far(s.color, got[0].color) > SAME))
                continue;
            const drawn = l.border.filter((b) => b >= 1).length;
            // A line that went is one that all its sides lost; one that came goes all around, or stands alone as an accent.
            if (has ? got.length !== drawn : got.length !== 4 && got.length !== 1)
                continue;
            // Without a fill of its own nothing shows where its sides are. Lines on all four of them do.
            if (!has && got.length === 1 && (got[0].width < 2 || (fill?.alpha ?? 0) < 0.99))
                continue;
            // Boxes that fill one another share their sides: the line is that of the one inside.
            if (!has && (fill?.alpha ?? 0) < 0.99 && l.padding.some((p) => p === 0) && !e.text)
                continue;
            // The box is in the design: what is in it stands there, moved by no more than its lines.
            const all = under(e).filter((k) => k.isLeaf);
            const near = (e.text ? [e, ...all] : all).flatMap((k) => { const m = places.moved.get(k.index); return m ? [Math.max(Math.abs(m.dx), Math.abs(m.dy - dy)) <= 2 * got[0].width + 1] : []; });
            if (has && (!near.length || near.filter((v) => v).length < 0.7 * near.length))
                continue;
            const n = got[0].width;
            // One line alone can be drawn by something else: a rule between two boxes, a strip in the corner of a card.
            // A border pushes what is in the box, and there is nothing right beside it that could be meant.
            if (!has && got.length === 1) {
                const k = got[0].k;
                if (k === 1 || k === 2)
                    continue;
                const by = movedBy(e, k === 3 ? "dx" : "dy");
                if (by === undefined || Math.abs(by - n) > 0.6)
                    continue;
                if (elements.some((o) => o !== e && !inside(o, e) && !inside(e, o) && (k === 3 ? Math.abs(right(o.box) - e.box.x) <= n + 3 && o.box.y < bottom(e.box) && bottom(o.box) > e.box.y : Math.abs(bottom(o.box) - e.box.y) <= n + 3 && o.box.x < right(e.box) && right(o.box) > e.box.x)))
                    continue;
            }
            const name = got.length === 1 ? `border-${SIDES[got[0].k]}` : "border";
            const color = hex(got[0].color);
            out.push({
                finding: {
                    ...base, key: `size|${e.selector}|${name}`, category: "size", severity: "medium", element: e.selector, region: { ...e.box },
                    property: has ? `${name}-width` : name,
                    expected: has ? `${name}-width ≈ 0px (no line)` : `${name} ≈ ${px(n)} solid ${color}`,
                    actual: has ? `${name}-width ${px(n)} (${color})` : `no ${name}`,
                    suggestion: has ? `Remove the ${name} of ${e.selector}: the design has no line there. What is inside moves with it.` : `Give ${e.selector} ${name}: ${px(n)} solid ${color}: the design draws that line on ${got.length === 1 ? "this side" : "all its sides"}. What is inside moves with it.`,
                },
                explains: big.filter((f) => {
                    const o = elementOf(f);
                    // Two boxes that lost their lines stand closer together: no other margin.
                    if (o && got.length === 4 && o !== e && ruleOf(o) === ruleOf(e) && /^margin-(top|bottom)$/.test(f.property ?? ""))
                        return steps(f).every((s) => s <= 2 * n + 1);
                    const was = f.category === "position" && o === e && f.region ? vacatedBox(f) : undefined;
                    if (was)
                        return Math.abs(was.x - f.region.x) <= 2 * n + 1 && Math.abs(was.y - f.region.y - dy) <= 2 * n + 1;
                    if (o === e && /^margin-(top|bottom)$/.test(f.property ?? "") && got.length === 4)
                        return steps(f).every((s) => s <= 2 * n + 1);
                    if ((o !== e && !inside(o, e)) || !/^(size|spacing|position|visual-difference|border-radius)$/.test(f.category))
                        return false;
                    if (f.category === "visual-difference")
                        return !!f.region && onLines(f.region, elements.filter((x) => ruleOf(x) === ruleOf(e)), n);
                    if (f.category === "border-radius")
                        return false;
                    return steps(f).some((s) => s > 0) && steps(f).every((s) => s <= 2 * n + 1);
                }),
            });
        }
        return out.slice(0, 24);
    }
    /** A line on one side that the page has and the design has not, or the other way round. */
    function oneSided(e, k, then, dy) {
        const now = Math.round(e.layout.border[k]);
        const has = now >= 1;
        if (!has && e.layout.border.some((b) => b >= 1))
            return undefined;
        const [lined, bare] = has ? [cur, ref] : [ref, cur];
        const radius = Math.min(parseFloat(e.style.borderTopLeftRadius) || 0, e.box.width / 3, e.box.height / 3);
        const clear = radius + 10;
        const spot = (r, t, d) => {
            const along = (from, size) => Math.floor(from + clear + t * (size - 2 * clear));
            const [x0, y0, x1, y1] = [Math.round(r.x), Math.round(r.y), Math.round(right(r)) - 1, Math.round(bottom(r)) - 1];
            return k === 0 ? [along(r.x, r.width), y0 + d] : k === 1 ? [x1 - d, along(r.y, r.height)] : k === 2 ? [along(r.x, r.width), y1 - d] : [x0 + d, along(r.y, r.height)];
        };
        if ((k % 2 ? e.box.height : e.box.width) < 2 * clear + 8)
            return undefined;
        /** The box as the design draws it: lines of its own make it higher when nothing else sets its height. */
        const down = (n) => e.box.y + dy + (has ? n : -n);
        const tries = [e.box, ...(Math.abs(dy) > 1 ? [1, 2, 3, 4].map((n) => ({ ...e.box, y: down(n), height: e.box.height + (has ? -2 : 2) * n })) : []), ...[1, 2, 3, 4].map((n) => ({ ...e.box, height: e.box.height + (has ? -2 : 2) * n })), ...[1, 2, 3, 4].map((n) => ({ ...e.box, height: e.box.height + (has ? -1 : 1) * n })), ...(then ? [then] : [])];
        let t = 0;
        let [mine, theirs] = [e.box, e.box];
        const of = (img, d) => at(img, ...spot(img === lined ? mine : theirs, t, d));
        for (const b of tries) {
            const [colors, widths] = [[], []];
            let seen = 0;
            [mine, theirs] = has ? [e.box, b] : [b, e.box];
            // More than 0.15 of 24 places without the line: it is not there, whatever the others show.
            for (let i = 0; i < 24 && seen - widths.length < 4; i++) {
                t = (i + 0.5) / 24;
                const [line, out, first, before] = [of(lined, 0), of(lined, -1), of(bare, 0), of(bare, -1)];
                if (!line || !out || !first || !before)
                    continue;
                seen++;
                if (far(line, out) <= SAME || far(before, out) > SAME)
                    continue;
                let n = 1;
                for (let next = of(lined, n); n <= 8 && next && far(next, line) <= SAME; next = of(lined, ++n))
                    ;
                const after = of(lined, n);
                // On the other picture the fill begins right at the edge.
                if (n > 8 || !after || far(after, first) > SAME || far(line, first) <= SAME || far(of(bare, 1) ?? line, first) > SAME)
                    continue;
                // Its colour is not that of its fill, so the edge is there to see; or the page itself says that there is a line.
                if (!has && far(first, before) <= SAME && e.box !== b && far(line, out) < 2 * SAME)
                    continue;
                colors.push(line);
                widths.push(n);
            }
            if (seen < 16 || widths.length < 0.85 * seen)
                continue;
            const width = mode(widths);
            const color = [0, 1, 2].map((c) => median(colors.map((v) => v[c])));
            if (width.share < 0.9 || (has && width.value !== now) || colors.filter((c) => far(c, color) <= SAME).length < 0.9 * colors.length)
                continue;
            // The same line further on has moved, and is not gone. One line alone can be the end of a box of any size.
            const reach = !has ? 12 : e.layout.border.filter((v) => v >= 1).length === 4 ? 90 : Math.max(w, h);
            for (let d = -reach; d <= reach; d++) {
                let on = 0;
                for (let i = 0; i < 24; i++) {
                    const c = at(bare, ...spot(has ? e.box : b, (i + 0.5) / 24, d));
                    if (c && far(c, color) <= SAME && far(c, at(bare, ...spot(has ? e.box : b, (i + 0.5) / 24, d + width.value)) ?? c) > SAME)
                        on++;
                }
                if (on >= 8)
                    return undefined;
            }
            return { width: width.value, color };
        }
        return undefined;
    }
    /** One side of a box as the design draws it at `b`, or undefined where that cannot be seen. */
    function sideOf(e, k, b) {
        const now = Math.round(e.layout.border[k]);
        if (now < 1 || Math.abs(now - e.layout.border[k]) > 0.05)
            return undefined;
        const radius = Math.min(parseFloat(e.style.borderTopLeftRadius) || 0, e.box.width / 3, e.box.height / 3);
        const clear = Math.max(radius, ...e.layout.border) + 2;
        /** The point `d` px in from the outer edge, at a share `t` of the side. */
        const spot = (r, t, d) => {
            const along = (from, size) => Math.floor(from + clear + t * (size - 2 * clear));
            const [x0, y0, x1, y1] = [Math.round(r.x), Math.round(r.y), Math.round(right(r)) - 1, Math.round(bottom(r)) - 1];
            return k === 0 ? [along(r.x, r.width), y0 + d] : k === 1 ? [x1 - d, along(r.y, r.height)] : k === 2 ? [along(r.x, r.width), y1 - d] : [x0 + d, along(r.y, r.height)];
        };
        const [colors, thens, widths] = [[], [], []];
        let seen = 0;
        for (let i = 0; i < 24; i++) {
            const t = (i + 0.5) / 24;
            const of = (img, r, d) => at(img, ...spot(r, t, d));
            const [line, out, past] = [of(cur, e.box, 0), of(cur, e.box, -1), of(cur, e.box, now)];
            if (!line || !past)
                continue;
            // Here the line can be told from what is on both sides of it.
            if ((out && far(line, out) <= SAME) || far(line, past) <= SAME || (now > 1 && far(line, of(cur, e.box, now - 1)) > SAME))
                continue;
            seen++;
            const [first, before] = [of(ref, b, 0), of(ref, b, -1)];
            if (!first || (out && (!before || far(before, out) > SAME || far(before, first) <= SAME)))
                continue;
            let n = 1;
            for (let next = of(ref, b, n); n <= 24 && next && far(next, first) <= SAME; next = of(ref, b, ++n))
                ;
            const after = of(ref, b, n);
            if (n > 24 || !after || far(after, past) > SAME)
                continue;
            colors.push(line);
            thens.push(first);
            widths.push(n);
        }
        if (seen < 12 || widths.length < 0.75 * seen)
            return undefined;
        const width = mode(widths);
        const mid = (cs) => [0, 1, 2].map((c) => median(cs.map((v) => v[c])));
        const [color, then] = [mid(colors), mid(thens)];
        if (width.share < 0.9 || thens.filter((c) => far(c, then) <= SAME).length < 0.9 * thens.length)
            return undefined;
        // Another width in another colour is another line.
        if (width.value !== now && far(color, then) > SAME)
            return undefined;
        return { now, width: width.value, color, then };
    }
    /** What differs in the region lies on the borders of these boxes. */
    function onLines(r, boxes, wide = 0) {
        let [of, on] = [0, 0];
        const near = boxes.filter((e) => e.box.x < right(r) && right(e.box) > r.x && e.box.y < bottom(r) && bottom(e.box) > r.y);
        for (let y = Math.max(0, Math.floor(r.y)); y < Math.min(h, bottom(r)); y++) {
            for (let x = Math.max(0, Math.floor(r.x)); x < Math.min(w, right(r)); x++) {
                if (far(at(ref, x, y), at(cur, x, y)) <= SAME)
                    continue;
                of++;
                const line = (e) => {
                    const d = Math.min(x - e.box.x, y - e.box.y, right(e.box) - 1 - x, bottom(e.box) - 1 - y);
                    const c = (parseFloat(e.style.borderTopLeftRadius) || 0) + 1;
                    return d >= -1 && (d <= Math.max(wide, ...e.layout.border) || (Math.min(x - e.box.x, right(e.box) - x) <= c && Math.min(y - e.box.y, bottom(e.box) - y) <= c));
                };
                if (near.some(line))
                    on++;
            }
        }
        return of > 0 && on >= 0.95 * of;
    }
    /** The ink of a line of text, and nothing of what is above, below or beside it. */
    function lineInk(img, e, n = 0) {
        const l = e.layout;
        const line = parseFloat(e.style.lineHeight) || 1.25 * parseFloat(e.style.fontSize);
        const y = l.box.y + l.border[0] + l.padding[0] + n * line;
        const box = { x: Math.max(0, Math.round(l.box.x + l.border[3])), y: Math.max(0, Math.round(y)), width: Math.round(l.box.width - l.border[1] - l.border[3]), height: Math.round(line) };
        if (box.width < 8 || box.y + box.height > h || right(box) > w)
            return undefined;
        return inkBox(img.data, w, box) ?? undefined;
    }
    /** Pieces of a line with a clear column on both sides: letters, or a few that touch. */
    function pieces(img, r) {
        const back = at(img, Math.max(0, r.x - 1), r.y) ?? at(img, r.x, r.y);
        const out = [];
        let from = -1;
        for (let x = r.x; x <= right(r); x++) {
            let ink = false;
            if (x < right(r))
                for (let y = r.y; y < bottom(r) && !ink; y++)
                    ink = far(at(img, x, y), back) > 60;
            if (ink && from < 0)
                from = x;
            if (!ink && from >= 0) {
                out.push({ x: from, y: r.y, width: x - from, height: r.height });
                from = -1;
            }
        }
        return out;
    }
    /** A line whose letters are as large as in the design, each a little further along than the one before. */
    function spacedLetters() {
        const out = [];
        /** Of each line that was read: how far its first and its last letters are from here to the design. */
        const ends = new Map();
        for (const f of big) {
            const e = elementOf(f);
            if (f.category !== "typography" || f.property !== "font-size" || !e?.text || !e.layout || e.layout.transformed || e.text.length < 5 || e.text.length > 60)
                continue;
            const line = parseFloat(e.style.lineHeight) || 1.25 * parseFloat(e.style.fontSize);
            if (e.layout.box.height - e.layout.border[0] - e.layout.border[2] - e.layout.padding[0] - e.layout.padding[2] > 1.5 * line)
                continue;
            const now = lineInk(cur, e);
            if (!now || now.width < 24)
                continue;
            // It may stand elsewhere, and be wider than the box is here.
            const room = { x: Math.max(0, now.x - 40), y: Math.max(0, now.y - 24), width: 0, height: now.height + 48 };
            room.width = Math.min(w, right(now) + Math.round(0.5 * now.width) + 40) - room.x;
            room.height = Math.min(h, bottom(room)) - room.y;
            const parts = pieces(cur, now).filter((p) => p.width >= 3);
            if (parts.length < 4)
                continue;
            const { cur: here, ref: there } = light();
            const place = (p, x0, x1, y0, y1) => {
                const t = makeTemplate(here, w, { x: p.x - 1, y: p.y - 1, width: p.width + 2, height: p.height + 2 }, 1, 2000);
                let best;
                if (t)
                    for (let y = Math.max(0, y0 - 1); y <= Math.min(h - t.th, y1 - 1); y++)
                        for (let x = Math.max(0, x0 - 1); x <= Math.min(w - t.tw, x1 - 1); x++) {
                            const s = ncc(t, there, w, x, y);
                            if (!best || s > best.s)
                                best = { x: x + 1, y: y + 1, s };
                        }
                return best;
            };
            // Letters before each piece, by the share of the line: spaces and letters are not equally wide, so this is only near.
            const n = e.text.length;
            const before = (p) => ((p.x - now.x) / now.width) * n;
            let found;
            const start = place(parts[0], room.x, right(room) - now.width / 2, room.y, bottom(room) - now.height);
            if (!start || start.s < 0.8)
                continue;
            for (let step = -3; step <= 4; step += 0.25) {
                if (Math.abs(step) < 0.25)
                    continue;
                const hits = parts.slice(1).map((p) => {
                    const x = start.x + p.x - parts[0].x + before(p) * step;
                    const reach = 1 + Math.abs(step) * 1.5;
                    return place(p, Math.floor(x - reach), Math.ceil(x + reach), start.y, start.y);
                });
                const score = hits.reduce((s, m) => s + (m?.s ?? 0), 0) / hits.length;
                const last = hits[hits.length - 1];
                const p = parts[parts.length - 1];
                // The step that the last piece itself tells.
                const own = last ? (last.x - start.x - (p.x - parts[0].x)) / Math.max(1, before(p)) : NaN;
                const order = hits.every((m, i) => m && (i === 0 || Math.sign(step) * (m.x - parts[i + 1].x - (hits[i - 1].x - parts[i].x)) >= -1));
                if (order && Math.abs(own - step) <= 0.3 && (!found || score > found.score))
                    found = { step: own, score };
            }
            // At its own place without a step the line does not fit, or there is nothing to say.
            const plain = parts.slice(1).map((p) => place(p, start.x + p.x - parts[0].x - 1, start.x + p.x - parts[0].x + 1, start.y, start.y)?.s ?? 0);
            if (!found || found.score < 0.86 || found.score < plain.reduce((a, b) => a + b, 0) / plain.length + 0.1)
                continue;
            // Letters of nearly the same size, and as far apart as these, look the same.
            const scale = Number(/at ([\d.]+)x/.exec(f.expected)?.[1]);
            const size = parseFloat(e.style.fontSize);
            if (!(scale > 0) || Math.abs(1 - scale) < 0.06 || Math.abs(found.step) < 0.3)
                continue;
            ends.set(e, [start.x - parts[0].x, start.x - parts[0].x + found.step * before(parts[parts.length - 1])]);
            const own = e.layout.letterSpacing ?? 0;
            const then = Math.round((own + found.step) * 4) / 4;
            out.push({
                finding: {
                    ...base, key: `typography|${e.selector}|letter-spacing`, category: "typography", severity: f.severity, element: e.selector, region: { ...e.box }, property: "letter-spacing",
                    expected: `letter-spacing ≈ ${px(then)}`, actual: `letter-spacing ${px(own)}`,
                    suggestion: `Set letter-spacing of ${e.selector} to about ${px(then)} and keep its font-size of ${px(size)}: its letters are in the design as large as here, only ${found.step > 0 ? "further apart" : "closer together"}.`,
                },
                explains: [f],
            });
        }
        // A table makes its columns as wide as what is in them: a cell goes along with the head of its column.
        const heads = [...ends.keys()].flatMap((e) => { const cell = cellOf(e); return cell ? [{ e, cell, table: cellTable(e) }] : []; });
        for (const g of heads.length ? big : []) {
            const [cell, was] = [cellOf(elementOf(g)), vacatedBox(g)];
            if (!cell || !was || Math.abs(was.y - g.region.y) > 1)
                continue;
            const dx = was.x - g.region.x;
            const row = heads.filter((x) => x.table === cellTable(cell));
            const head = row.find((x) => Math.abs(x.cell.box.x - cell.box.x) <= 1 && Math.abs(x.cell.box.width - cell.box.width) <= 1);
            const [a, b] = head ? ends.get(head.e) : [0, 0];
            // Without a head that was read, no further than all the heads grew together.
            const all = row.reduce((sum, x) => sum + Math.abs(ends.get(x.e)[1] - ends.get(x.e)[0]), 0);
            if (row.length && (head ? dx >= Math.min(a, b) - 2 && dx <= Math.max(a, b) + 2 : Math.abs(dx) <= all + 2))
                out.find((r) => r.finding.element === (head ?? row[0]).e.selector)?.explains.push(g);
        }
        return out;
    }
    /** A text that breaks into lines at other words, because it has more or less room. */
    function rewrapped() {
        const out = [];
        for (const e of elements) {
            const l = e.layout;
            if (!l || !e.text || l.transformed || l.direction !== "ltr" || !/block|list-item|flex|grid/.test(l.display) || e.box.width < 80)
                continue;
            const about = big.filter((f) => f.element === e.selector && ["content", "typography", "visual-difference", "missing-element", "unexpected-element"].includes(f.category));
            if (!about.length)
                continue;
            const line = parseFloat(e.style.lineHeight) || 1.25 * parseFloat(e.style.fontSize);
            const [one, two] = [lineInk(cur, e), lineInk(cur, e, 1)];
            if (!one || l.box.y < 0)
                continue;
            const lines = Math.round((l.box.height - l.border[0] - l.border[2] - l.padding[0] - l.padding[2]) / line);
            const up = byIndex.get(e.parent);
            // Text that fills the box around it has its width from there.
            if (l.maxWidth === undefined && up?.layout && l.box.width >= up.layout.box.width - up.layout.border[1] - up.layout.border[3] - up.layout.padding[1] - up.layout.padding[3] - 1)
                continue;
            const limit = Math.min(w, Math.round(up?.layout ? right(up.layout.box) - up.layout.border[1] - up.layout.padding[1] : right(l.box)));
            const gap = 1.6 * parseFloat(e.style.fontSize);
            const top = Math.round(l.box.y + l.border[0] + l.padding[0]);
            /** How far the ink of a line goes in the design, from the left side of the text. */
            const reach = (n) => {
                const y0 = Math.round(top + n * line);
                if (y0 < 0 || y0 + line > ref.height)
                    return -1;
                const back = at(ref, Math.max(0, one.x - 2), y0 + 1);
                let end = -1;
                for (let x = Math.max(0, one.x - 1); x < limit && x - Math.max(end, one.x) <= gap; x++)
                    for (let y = y0; y < y0 + line; y++)
                        if (far(at(ref, x, y), back) > 60) {
                            end = x;
                            break;
                        }
                return end;
            };
            const { cur: here, ref: there } = softened();
            const words = (r) => {
                const joined = [];
                for (const p of pieces(cur, r)) {
                    const last = joined[joined.length - 1];
                    if (last && p.x - right(last) < 0.2 * parseFloat(e.style.fontSize))
                        last.width = right(p) - last.x;
                    else
                        joined.push({ ...p });
                }
                return joined;
            };
            const score = (r, x, y) => {
                const t = makeTemplate(here, w, r, 1, 3000);
                let s = 0;
                if (t)
                    for (let j = y - 1; j <= y + 1; j++)
                        for (let i = x - 2; i <= x + 2; i++)
                            if (i >= 0 && j >= 0 && i + t.tw <= w && j + t.th <= h)
                                s = Math.max(s, ncc(t, there, w, i, j));
                return s;
            };
            const [firsts, seconds] = [words(one), two && lines > 1 ? words(two) : []];
            if (firsts.length < 2)
                continue;
            // The line begins in the design as it does here.
            const head = { ...one, width: right(firsts[Math.min(2, firsts.length - 1) - 1]) - one.x };
            if (head.width < 16 || score(head, one.x, one.y) < 0.9)
                continue;
            const end = reach(0);
            const space = 0.28 * parseFloat(e.style.fontSize);
            // The same words are as long, one after the other, wherever the lines break.
            const long = (list) => list.reduce((a, b) => a + b, 0) + (list.length - 1) * space;
            const whole = long(Array.from({ length: Math.min(12, Math.max(1, lines)) }, (_, n) => lineInk(cur, e, n)).flatMap((r) => (r ? [right(r) - one.x] : [])));
            const slack = 0.02 * whole + 4;
            const ends = [end];
            const sofar = () => long(ends.map((x) => x + 1 - one.x));
            while (sofar() < whole - slack && ends.length < 12) {
                const past = reach(ends.length);
                if (past < 0)
                    break;
                ends.push(past);
            }
            if (Math.abs(end - right(one)) <= 8 || Math.abs(whole - sofar()) > slack)
                continue;
            let found = false;
            const near = (r, x, y) => { for (let d = -4; d <= 6; d += 2)
                for (let v = -3; v <= 3; v++)
                    if (score(r, x + d, y + v) >= 0.82)
                        return true; return false; };
            const em = parseFloat(e.style.fontSize);
            /** One word, or more where the first is too short to tell anything. */
            const enough = (list) => { const n1 = list.findIndex((p) => right(p) - list[0].x >= 1.5 * em); return n1 < 0 ? 0 : right(list[n1]) - list[0].x; };
            if (seconds.length && end > right(one)) {
                // What comes first on the second line here follows on the first line there.
                const lead = { ...two, width: Math.min(Math.round(4 * em), enough(seconds)) };
                found = lead.width >= 12 && right(one) + space + lead.width <= end + 6 && near(lead, Math.round(right(one) + space), Math.round(two.y - line));
            }
            else if (end >= 0 && end < right(one)) {
                // The first word past the end of the line there comes first on the second line.
                const tail = firsts.filter((p) => p.x > end - 2);
                const width = tail.length ? Math.min(Math.round(4 * em), enough(tail)) : 0;
                found = width >= 12 && near({ ...tail[0], width }, one.x - 1, Math.round(tail[0].y + line));
            }
            if (!found)
                continue;
            const inset = l.border[1] + l.padding[1];
            const least = Math.max(...ends) + 1 - l.box.x + inset;
            const narrower = end < right(one);
            // One word that only just fits says little: another way to draw the same font moves it as well.
            const spare = narrower ? right(l.box) - inset - right(one) : least - l.box.width;
            const oneWord = narrower ? firsts.filter((p) => p.x > end - 2).length === 1 : end - right(one) < space + (seconds[0]?.width ?? 0) + 6;
            if (oneWord && lines < 3 && ends.length < 3 && spare < 0.06 * l.box.width)
                continue;
            // The box around it has another width: then that is what to say.
            let owner;
            for (let p = byIndex.get(e.parent); p && !owner; p = byIndex.get(p.parent))
                owner = big.find((f) => f.element === p.selector && (f.category === "size" && /width|columns/.test(f.property ?? "")));
            if (owner)
                continue;
            out.push({
                finding: {
                    ...base, key: `size|${e.selector}|width`, category: "size", severity: "high", element: e.selector, region: { ...e.box }, property: "width",
                    expected: `width ≈ ${px(Math.ceil(least))}${narrower ? "" : " or a little more"} (its longest line is that wide)`, actual: `width ${px(l.box.width)}`,
                    suggestion: `Give ${e.selector} ${narrower ? "less" : "more"} room (its max-width or width${l.maxWidth ? `, now ${px(l.maxWidth)}` : ""}): the same words are in the design, with the first line ending ${narrower ? "earlier" : "later"}. What is below it moves with the number of lines.`,
                },
                explains: big.filter((f) => about.includes(f) || (f.element === up?.selector && f.region !== undefined && ["missing-element", "unexpected-element", "content", "visual-difference"].includes(f.category) && f.region.y >= e.box.y - 2 && f.region.y + f.region.height <= Math.max(bottom(e.box), top + ends.length * line) + 4)),
            });
        }
        return out;
    }
    /** Boxes that stay where they are while everything in them is further from, or closer to, their side. */
    function insets() {
        const out = [];
        for (const e of elements) {
            const l = e.layout;
            const parent = byIndex.get(e.parent);
            // Only a column beside others: a box of its own is measured with its fill.
            if (!l || !parent?.layout || l.transformed || e.box.width < 80 || e.box.height < 80 || !(l.padding[1] > 0 || l.padding[3] > 0))
                continue;
            const siblings = (kidsOf.get(parent.index) ?? []).filter((k) => k !== e && k.layout && k.box.y < bottom(e.box) && bottom(k.box) > e.box.y && (k.box.x >= right(e.box) - 1 || right(k.box) <= e.box.x + 1));
            if (!siblings.length || l.direction !== "ltr")
                continue;
            const [x0, x1] = [l.box.x + l.border[3] + l.padding[3], right(l.box) - l.border[1] - l.padding[1]];
            const all = under(e).filter((k) => k.layout && k.box.width > 0);
            const moves = (list) => list.flatMap((k) => { const m = places.moved.get(k.index); return m ? [m.dx] : []; });
            const chain = (k, ok) => { for (let p = k; p && p !== e; p = byIndex.get(p.parent))
                if (!ok(p))
                    return false; return true; };
            // Things with nothing beside them on the left: a second column can move by another amount.
            const lefts = moves(all.filter((k) => (k.isLeaf || k.text) && chain(k, (o) => !(byIndex.get(o.parent).text && o.box.x > byIndex.get(o.parent).box.x + (parseFloat(byIndex.get(o.parent).style.paddingLeft) || 0) + 8) && !flow(byIndex.get(o.parent)).some((s) => s !== o && right(s.box) <= o.box.x + 1 && s.box.y < bottom(o.box) - 1 && bottom(s.box) > o.box.y + 1))));
            // Drawn boxes that reach the right side tell where that is; text beside it may stand in a column that shares the room.
            const drawn = all.flatMap((k) => { const g = geo.get(k.index); return g && !g.inferred && !g.match?.ambiguous && Math.abs(right(k.layout.box) - x1) <= 1 ? [right(g.then) - right(g.now)] : []; });
            const rights = drawn.length >= 2 ? drawn : moves(all.filter((k) => k.isLeaf && Math.abs(x1 - right(k.layout.box)) < 40 && k.layout.box.x - x0 > 0.6 * (x1 - x0)));
            const [dl, dr] = [mode(lefts), mode(rights)];
            // Text that does not begin at the left side tells nothing of the space there.
            const inks = all.flatMap((k) => { const ink = k.text && Math.abs(k.layout.box.x - x0) <= 1 && k.box.width > 0.6 * (x1 - x0) ? lineInk(cur, k) : undefined; return ink ? [ink.x - k.layout.box.x - k.layout.border[3] - k.layout.padding[3] <= 4] : []; });
            if (inks.filter((v) => v).length < 0.5 * inks.length)
                continue;
            if (lefts.length < 2 || dl.share < (lefts.length < 4 ? 1 : 0.8) || Math.abs(dl.value) < 3)
                continue;
            if (!stands(e.box.x, e) || !stands(right(e.box), e))
                continue;
            const then = l.padding[3] + dl.value;
            const both = rights.length >= 2 && dr.share >= 0.7 && Math.abs(dr.value + dl.value) <= 1;
            if (then < 0 || (drawn.length >= 2 && !both && Math.abs(dr.value) > 1))
                continue;
            const other = l.padding[1] - dr.value;
            const explains = big.filter((f) => {
                const o = elementOf(f);
                if (!o)
                    return false;
                const sideways = f.property === "grid-template-columns" || f.property === "width" || (f.property === "gap" && /horizontal/.test(f.expected)) || (f.property === "padding" && /left|right/.test(f.expected) && !/top|bottom/.test(f.expected));
                if (o === e)
                    return sideways || f.category === "position";
                // Its sides stand, so what is beside it did not move for this: only a wrong reading of the same step.
                if (siblings.includes(o))
                    return sideways && !movedBy(o, "dx") && steps(f).every((s) => s <= Math.abs(dl.value) + 1);
                if (o === parent)
                    return sideways && steps(f).every((s) => s <= 2 * Math.abs(dl.value) + 1);
                if (!inside(o, e))
                    return false;
                const was = vacatedBox(f);
                if (f.category === "position" && was && f.region) {
                    // Columns that share the room move by a part of it.
                    const dx = was.x - f.region.x;
                    return Math.abs(was.y - f.region.y) <= 1 && Math.abs(dx) <= Math.abs(dl.value) + 1 && (both || Math.sign(dx) === Math.sign(dl.value));
                }
                return sideways && steps(f).every((s) => s <= (f.property === "width" ? 2 : 1) * Math.abs(dl.value) + 1);
            });
            if (!explains.length)
                continue;
            out.push({
                finding: {
                    ...base, key: `spacing|${e.selector}|padding`, category: "spacing", severity: Math.abs(dl.value) >= 8 ? "high" : "medium", element: e.selector, region: { ...e.box }, property: "padding",
                    expected: `padding left ≈ ${px(then)}${both ? `, right ≈ ${px(other)}` : ""}`, actual: `padding left ${px(l.padding[3])}${both ? `, right ${px(l.padding[1])}` : ""}`,
                    suggestion: `Set padding-left${both ? " and padding-right" : ""} of ${e.selector} to ${px(then)}${both && Math.abs(other - then) > 1 ? ` and ${px(other)}` : ""}: its own sides stand in the design where they stand here, and what is in it is ${px(Math.abs(dl.value))} ${dl.value > 0 ? "further from" : "closer to"} them.`,
                },
                explains,
            });
        }
        return out;
    }
    function cellOf(e) {
        for (let p = e; p; p = byIndex.get(p.parent))
            if (p.tag === "td" || p.tag === "th")
                return p;
        return undefined;
    }
    function cellTable(e) {
        let cell = false;
        for (let p = e; p; p = byIndex.get(p.parent)) {
            if (p.tag === "td" || p.tag === "th")
                cell = true;
            if (p.tag === "table")
                return cell ? p : undefined;
        }
        return undefined;
    }
    /** Findings that say no more than that things are higher or lower by a multiple of `step`, up to `most`. */
    function vertical(f, step, most) {
        const was = vacatedBox(f);
        const by = was && f.region ? [was.x - f.region.x, was.y - f.region.y] : undefined;
        const fits = (v) => Math.abs(v) <= Math.abs(most) + 1 && Math.abs(v / step - Math.round(v / step)) * Math.abs(step) <= 1.5;
        if (by)
            return Math.abs(by[0]) <= 1 && fits(by[1]);
        if (f.category === "size")
            return f.property === "height" && steps(f).every(fits);
        return f.category === "spacing" && (/^margin-(top|bottom)$|^row-spacing$/.test(f.property ?? "") || (/padding|gap/.test(f.property ?? "") && !/left|right|horizontal/.test(f.expected))) && fits(Number(/(\d+(?:\.\d+)?)px (?:less|more)/.exec(f.expected)?.[1] ?? steps(f).find((s) => s > 0) ?? step));
    }
    /** The first value in a finding that differs: how much more it is in the design. */
    function signed(f) {
        const was = vacatedBox(f);
        if (was && f.region)
            return was.y - f.region.y;
        const said = /(\d+(?:\.\d+)?)px (less|more)/.exec(f.expected);
        if (said)
            return Number(said[1]) * (said[2] === "less" ? -1 : 1);
        const [then, now] = [f.expected, f.actual].map((t) => [...t.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])));
        return then.map((v, i) => v - now[i]).find((v) => Math.abs(v) >= 1);
    }
    /** A finding that says something of the width, or of the left and right. */
    function sideways(f) {
        const was = vacatedBox(f);
        if (was && f.region)
            return Math.abs(was.x - f.region.x) > 1;
        const [then, now] = [f.expected, f.actual].map((t) => /(?:width|left|right|horizontal[a-z ]*)\D*?(-?\d+(?:\.\d+)?)px/.exec(t));
        return then !== null && now !== null && Math.abs(Number(then[1]) - Number(now[1])) > 1;
    }
    /** One of a list of like items that the design does not have, or one that only the design has. */
    function items() {
        const out = [];
        if (!big.length)
            return out;
        for (const c of elements) {
            const kids = flow(c);
            if (kids.length < 2 || kids.length > 60 || !c.layout || c.layout.transformed || kids.some((k) => ruleOf(k) !== ruleOf(kids[0]) && k.tag !== kids[0].tag))
                continue;
            const pitches = kids.slice(1).map((k, i) => k.box.y - kids[i].box.y);
            const pitch = median(pitches);
            const odd = pitches.flatMap((p, i) => (Math.abs(p - pitch) > 1 ? [i] : []));
            if (pitch < 14 || odd.length > 1 || kids.some((k) => k.box.x !== kids[0].box.x || Math.abs(k.box.height - kids[0].box.height) > 1))
                continue;
            // What comes after the list, or the box around it, tells that it is one item longer or shorter.
            const step = (odd.length ? [pitch - pitches[odd[0]]] : [-pitch, pitch]).find((d) => followsBy(c, d));
            if (!step)
                continue;
            const there = (k, d) => [0, -1, 1].some((v) => drawnAlike(ref, cur, k.box, 0, Math.round(d) + v, 40, true));
            const at0 = kids.map((k) => there(k, 0));
            let k = at0.findIndex((v) => !v);
            if (k < 0)
                k = kids.length;
            if (step < 0 && k === kids.length)
                continue;
            const place = k < kids.length ? kids[k].box : { ...kids[k - 1].box, y: kids[k - 1].box.y + pitch };
            const moved = (list) => list.every((x) => there(x, step));
            // Something is drawn there in the design, and it is not only the space.
            const drawn = step > 0 && place.y + place.height <= ref.height && inkBox(ref.data, w, clip({ x: place.x + 2, y: place.y + 2, width: place.width - 4, height: place.height - 4 })) !== null;
            const claims = (f) => {
                const o = elementOf(f);
                if (o && (o === c || inside(o, c)))
                    return !/^(color|typography)$/.test(f.category) && !(f.category === "border-radius" && o !== c) && !sideways(f);
                // What is around the list is higher or lower, and what is below it moved, by the item and the same way.
                const by = signed(f);
                if (o && (inside(c, o) || o.box.y >= place.y) && vertical(f, step, step) && (by === undefined || Math.sign(by) === Math.sign(step)))
                    return true;
                if (!/^(missing-element|unexpected-element|content|visual-difference)$/.test(f.category) || !o)
                    return false;
                const r = f.region;
                if (inside(c, o) && r && r.y < bottom(place) && bottom(r) > place.y)
                    return true;
                // The lower side of a box around the list went down or up with its end, and so did every line from the item on.
                if (f.category === "visual-difference" && inside(c, o) && r && r.y >= place.y && (/straight edge/.test(f.actual) || under(o).every((x) => !x.isLeaf || x.box.y >= bottom(r) || bottom(x.box) <= r.y || Math.abs((places.moved.get(x.index)?.dy ?? NaN) - step) <= 1)) && bottom(r) <= Math.max(bottom(o.box), bottom(o.box) + step) + 16)
                    return true;
                return o.box.y >= place.y && movedBy(o, "dy", (x) => !places.lost.has(x.index)) === Math.round(step);
            };
            if (k < kids.length && moved(kids.slice(k)) && !drawn) {
                // Every item is there, some only further along: it is the space before one of them.
                const said = big.filter((f) => /^(missing|unexpected)-element$/.test(f.category) && claims(f));
                const then = (kids[k].layout.margin[0] ?? 0) + step;
                if (k === 0 || !said.length || (step < 0 && !odd.length) || (odd.length && odd[0] !== k - 1))
                    continue;
                out.push({
                    finding: {
                        ...base, severity: "high", key: `spacing|${kids[k].selector}|margin-top`, category: "spacing", element: kids[k].selector, region: { ...kids[k].box }, property: "margin-top",
                        expected: then >= 0 ? `margin top ≈ ${px(then)}` : `${px(-step)} less space before ${kids[k].selector}`, actual: `margin top ${px(kids[k].layout.margin[0])}`,
                        suggestion: `Change the space before ${kids[k].selector} by ${px(step)}: it and every item after it are in the design that much ${step < 0 ? "higher" : "lower"}, and the items before it are in place. No item is missing or extra.`,
                    },
                    explains: big.filter(claims),
                });
                continue;
            }
            if (odd.length || !moved(kids.slice(step < 0 ? k + 1 : k)) || (step > 0 && !drawn))
                continue;
            const beside = k ? `after ${kids[k - 1].selector}` : `before ${kids[0].selector}`;
            const shared = { ...base, severity: "high", region: { ...place } };
            out.push({
                finding: step < 0
                    ? { ...shared, key: `unexpected-element|${kids[k].selector}`, category: "unexpected-element", element: kids[k].selector, expected: `No such item: ${kids.length - 1} items in the reference`, actual: `Extra item ${kids[k].selector}, ${Math.round(place.width)}x${Math.round(place.height)}px; what comes after it sits ${px(pitch)} lower`, suggestion: `Remove ${kids[k].selector}: the other items of ${c.selector} are all in the design, and what follows the list is ${px(pitch)} higher there. Check first whether the list shows live data.` }
                    : { ...shared, key: `missing-element|${c.selector}|item`, category: "missing-element", element: c.selector, expected: `One more item ${beside} (${kids.length + 1} items in the reference)`, actual: `Missing: what comes after it sits ${px(pitch)} higher`, suggestion: `Add the item that the design shows ${beside}: the other items of ${c.selector} are all there, and what follows is ${px(pitch)} lower in the design. Check first whether the list shows live data.` },
                explains: big.filter(claims),
            });
        }
        return out;
    }
    /** What stands below an element, or the drawn box around it, is `d` px lower in the design, or higher. */
    function followsBy(c, d) {
        for (let p = c; p; p = byIndex.get(p.parent)) {
            const g = geo.get(p.index);
            if (g && !g.inferred && !g.match?.ambiguous && Math.abs(g.then.y - g.now.y) <= 1 && Math.abs(g.then.height - g.now.height - d) <= 1)
                return true;
            const b = places.boxes.get(p.index);
            if (b && Math.abs(b.then.height - b.now.height - d) <= 1)
                return true;
            const next = flow(byIndex.get(p.parent) ?? c).find((k) => k.box.y >= bottom(p.box) - 1 && k.box.x < right(p.box) && right(k.box) > p.box.x);
            const by = next && movedBy(next, "dy");
            if (by !== undefined)
                return Math.abs(by - d) <= 1;
        }
        return false;
    }
    function clip(r) {
        const [x, y] = [Math.max(0, Math.round(r.x)), Math.max(0, Math.round(r.y))];
        return { x, y, width: Math.max(1, Math.min(w, Math.round(right(r))) - x), height: Math.max(1, Math.min(h, Math.round(bottom(r))) - y) };
    }
    /** Items under one another that each stand a like step further along than the one before. */
    function rowGaps() {
        const out = [];
        for (const c of elements) {
            const l = c.layout;
            if (!l || l.transformed || l.rowGap <= 0 || !(l.display.includes("grid") || (l.display.includes("flex") && l.flexDirection === "column")))
                continue;
            const kids = flow(c);
            if (kids.length < 3 || kids.some((k, i) => i > 0 && k.box.y < bottom(kids[i - 1].box) - 1))
                continue;
            const by = kids.map((k) => movedBy(k, "dy"));
            if (by[0] === undefined || by.filter((v) => v !== undefined).length < 3)
                continue;
            const last = by.reduce((m, v, i) => (v === undefined ? m : i), 0);
            const step = (by[last] - by[0]) / last;
            const then = l.rowGap + step;
            if (last < 2 || Math.abs(step) < 2 || then < 0 || by.some((v, i) => v !== undefined && Math.abs(v - by[0] - i * step) > 1))
                continue;
            // Drawn items of another height make the same step.
            if (kids.some((k) => { const g = geo.get(k.index); return g && !g.inferred && !g.match?.ambiguous && Math.abs(g.then.height - g.now.height) > 1; }))
                continue;
            // Neither do items in which something is measured to have another height.
            if (big.some((f) => { const o = elementOf(f); return f.category === "size" && f.property === "height" && inside(o, c) && (places.boxes.has(o.index) || filled(o)); }))
                continue;
            const most = (kids.length - 1) * step;
            const explains = big.filter((f) => {
                const o = elementOf(f);
                if (!o || (o !== c && !inside(o, c) && !(inside(c, o) && f.category === "size")) || !vertical(f, step, most))
                    return false;
                if (inside(o, c))
                    return true;
                // Around the items it adds up to all the gaps, and the first item stays: anything else is a mistake of its own.
                if (f.category === "size")
                    return steps(f).every((s) => [most, most + by[0]].some((v) => Math.abs(s - Math.abs(v)) <= 1.5));
                return !(f.property === "padding" && /top/.test(f.expected) && Math.abs(by[0]) > 1);
            });
            if (!explains.length)
                continue;
            out.push({
                finding: {
                    ...base, key: `spacing|${c.selector}|gap`, category: "spacing", severity: Math.abs(most) >= 8 ? "high" : "medium", element: c.selector, region: { ...c.box }, property: "gap",
                    expected: `vertical gap ≈ ${px(Math.round(then))}`, actual: `vertical gap ${px(l.rowGap)}`,
                    suggestion: `Set row-gap of ${c.selector} to ${px(Math.round(then))}: each of its items stands ${px(Math.abs(Math.round(step)))} ${step > 0 ? "further from" : "closer to"} the one before in the design, and is as high as here.`,
                },
                explains,
            });
        }
        return out;
    }
    /** Equal columns whose left sides are off by one, two, three times the same, inside a box that is as wide as before. */
    function columnGaps() {
        const out = [];
        for (const c of elements) {
            const l = c.layout;
            if (!l || l.transformed || l.columnGap <= 0 || !l.display.includes("grid"))
                continue;
            const kids = flow(c);
            const lefts = [...new Set(kids.map((k) => Math.round(k.layout.box.x)))].sort((a, b) => a - b).filter((x, i, all) => i === 0 || x - all[i - 1] > 2);
            const n = lefts.length;
            const width = kids[0]?.layout.box.width;
            if (n < 2 || kids.some((k) => Math.abs(k.layout.box.width - width) > 1) || Math.abs(n * width + (n - 1) * l.columnGap - (l.box.width - l.border[1] - l.border[3] - l.padding[1] - l.padding[3])) > 2)
                continue;
            const by = lefts.map((x) => {
                const col = kids.filter((k) => Math.abs(k.layout.box.x - x) <= 2);
                const all = col.flatMap((k) => [k, ...under(k)]).filter((k) => k.isLeaf && k.layout && Math.abs(k.layout.box.x - x) <= 2).flatMap((k) => { const m = places.moved.get(k.index); return m ? [m.dx] : []; });
                const { value, share } = mode(all);
                return all.length && share >= 0.7 ? value : undefined;
            });
            if (by[0] !== 0 || by.some((v) => v === undefined))
                continue;
            const step = by[n - 1] / (n - 1);
            const then = l.columnGap + n * step;
            if (Math.abs(n * step) < 3 || then < 0 || by.some((v, i) => Math.abs(v - i * step) > 1))
                continue;
            // In a wider box the columns would do the same.
            let held = false;
            for (let p = c; p && !held; p = byIndex.get(p.parent)) {
                const g = geo.get(p.index);
                if (!g || g.inferred || g.match?.ambiguous)
                    continue;
                if (Math.abs(g.then.x - g.now.x) > 1 || Math.abs(g.then.width - g.now.width) > 1)
                    break;
                held = true;
            }
            if (!held)
                continue;
            const explains = big.filter((f) => {
                const o = elementOf(f);
                if (o !== c && !inside(o, c) && !(o && inside(c, o)))
                    return false;
                const was = vacatedBox(f);
                if (was)
                    return inside(o, c) && Math.abs(was.y - f.region.y) <= 1 && Math.abs(was.x - f.region.x) <= Math.abs(n * step) + 1;
                return (f.category === "size" && /width|columns/.test(f.property ?? "")) || (f.category === "spacing" && /gap|padding/.test(f.property ?? "") && /left|right|horizontal/.test(f.expected) && !/top|bottom|vertical/.test(f.expected) && steps(f).every((s) => s <= Math.abs(n * step) + 1));
            });
            if (!explains.length)
                continue;
            out.push({
                finding: {
                    ...base, key: `spacing|${c.selector}|gap`, category: "spacing", severity: Math.abs(n * step) >= 8 ? "high" : "medium", element: c.selector, region: { ...c.box }, property: "gap",
                    expected: `horizontal gap between the items ≈ ${px(Math.round(then))}`, actual: `horizontal gap between the items ${px(l.columnGap)}`,
                    suggestion: `Set column-gap of ${c.selector} to ${px(Math.round(then))}: its ${n} equal columns start in the design where that puts them, and the box around them is as wide as here.`,
                },
                explains,
            });
        }
        return out;
    }
    /** An item that stands at the top, in the middle or at the bottom of its row, and in the design at another of these. */
    function aligned() {
        const out = [];
        for (const c of elements) {
            const l = c.layout;
            if (!l || l.transformed || !(l.display.includes("grid") || (l.display.includes("flex") && l.flexDirection === "row")))
                continue;
            const kids = flow(c);
            if (kids.length < 2 || kids.some((k, i) => i > 0 && k.box.x < right(kids[i - 1].box) - 1))
                continue;
            const tall = kids.reduce((a, b) => (b.box.height > a.box.height ? b : a));
            // A plain box has nothing in it to be found again: its painted edges tell that it stayed.
            const stayed = geo.get(tall.index);
            const moved = movedBy(tall, "dy") ?? (stayed && !stayed.inferred && !stayed.match?.ambiguous ? Math.round(stayed.then.y - stayed.now.y) : NaN);
            if (Math.abs(moved) !== 0)
                continue;
            const off = kids.filter((k) => k !== tall && tall.box.height - k.box.height >= 8).map((k) => {
                const g = geo.get(k.index);
                const by = g && !g.inferred && !g.match?.ambiguous && Math.abs(g.then.height - g.now.height) <= 1 ? g.then.y - g.now.y : movedBy(k, "dy");
                const free = tall.box.height - k.box.height;
                const name = (v) => (Math.abs(v) <= 1.5 ? "start" : Math.abs(v - free / 2) <= 1.5 ? "center" : Math.abs(v - free) <= 1.5 ? "end" : undefined);
                // An item that a margin or a setting of its own moves is not where the row puts it.
                const set = { "flex-start": "start", start: "start", stretch: "start", normal: "start", center: "center", "flex-end": "end", end: "end" }[l.alignItems ?? ""];
                const at = name(k.box.y - tall.box.y);
                const now = (set && set !== at) || Math.abs(k.layout.margin[0]) > 1.5 || Math.abs(k.layout.margin[2]) > 1.5 ? undefined : at;
                return { k, by, now, then: by === undefined ? undefined : name(k.box.y - tall.box.y + by) };
            });
            const [first] = off;
            if (!first || Math.abs(first.by ?? 0) < 4 || off.some((o) => !o.now || !o.then || o.now === o.then || o.then !== first.then))
                continue;
            const by = Math.max(...off.map((o) => Math.abs(o.by)));
            const explains = big.filter((f) => { const o = elementOf(f); return (o === c || inside(o, c) || (o !== undefined && inside(c, o))) && f.category !== "size" && off.some((x) => vertical(f, x.by, x.by)); });
            if (!explains.length)
                continue;
            out.push({
                finding: {
                    ...base, key: `spacing|${c.selector}|align-items`, category: "spacing", severity: by >= 8 ? "high" : "medium", element: c.selector, region: { ...c.box }, property: "align-items",
                    expected: `align-items ≈ ${first.then}`, actual: `align-items ${first.now}${l.alignItems && l.alignItems !== first.now ? ` (${l.alignItems})` : ""}`,
                    suggestion: `Set align-items of ${c.selector} to ${first.then} (or align-self of ${first.k.selector}): the highest item of the row is in place, and ${off.length > 1 ? "the others stand" : "the other stands"} at the ${first.then === "center" ? "middle" : first.then} of it in the design.`,
                },
                explains,
            });
        }
        return out;
    }
    /** The side padding of a box and of a drawn item in it, read from the same text. The item did not move, so it is the item's. */
    function innerPadding() {
        const pads = big.filter((f) => f.property === "padding" && /left|right/.test(f.expected) && !/top|bottom/.test(f.expected));
        return pads.flatMap((f) => {
            const o = elementOf(f);
            const outer = pads.filter((g) => {
                const p = elementOf(g);
                if (!o || !p || g === f || !inside(o, p) || !p.layout || Math.abs(o.box.x - p.layout.box.x - p.layout.border[3] - p.layout.padding[3]) > 1)
                    return false;
                const [a, b] = [steps(f), steps(g)];
                return a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1);
            });
            // Like items without a fill show the same step in their text.
            const kind = (e) => ruleOf(e).split(".").slice(0, 2).join(".");
            const by = o?.layout ? steps(f) : [];
            const alike = o && ruleOf(o).includes(".") ? big.filter((g) => {
                const was = vacatedBox(g);
                if (!was || !g.region || Math.abs(was.y - g.region.y) > 1 || !by.some((s) => s > 0 && Math.abs(s - Math.abs(was.x - g.region.x)) <= 1))
                    return false;
                for (let q = elementOf(g); q; q = byIndex.get(q.parent))
                    if (q !== o && kind(q) === kind(o) && Math.abs(q.box.x - o.box.x) <= 1 && Math.abs(q.box.width - o.box.width) <= 1)
                        return true;
                return false;
            }) : [];
            if (!outer.length && alike.length >= 2)
                return [{ finding: f, explains: [f, ...alike] }];
            return outer.length ? [{ finding: { ...f, severity: outer.some((g) => g.severity === "high") ? "high" : f.severity }, explains: [f, ...outer] }] : [];
        });
    }
    /** A part that fills its box has its height from there. */
    function sameHeight() {
        const out = new Map();
        for (const f of big) {
            const o = f.category === "size" && f.property === "height" ? elementOf(f) : undefined;
            const p = o && byIndex.get(o.parent);
            // One with a height of its own around which the other is as high.
            if (o?.layout?.ownHeight && !p?.layout?.ownHeight)
                continue;
            if (!p?.layout || o.text || Math.abs(p.box.height - o.box.height) > 1)
                continue;
            const g = findings.find((x) => x.element === p.selector && x.category === "size" && x.property === "height" && x.expected === f.expected && x.actual === f.actual);
            const like = g ?? findings.find((x) => { const q = elementOf(x); return q && ruleOf(q) === ruleOf(p) && x.category === "size" && x.property === "height" && x.expected === f.expected && x.actual === f.actual; }) ?? (filled(p) ? f : undefined);
            if (!like || out.has(p.selector))
                continue;
            const finding = { ...like, key: `size|${p.selector}|height`, element: p.selector, region: { ...p.box }, severity: f.severity, confidence: "medium", suggestion: `Set the height of ${p.selector}: ${o.selector} fills it and has its height from there.` };
            out.set(p.selector, { finding, explains: [f, ...(g ? [g] : [])] });
        }
        return [...out.values()];
    }
    /** The vertical edge at `x` along a box is drawn there in both pictures, or is the edge of the picture. */
    function stands(x, e) {
        const c = Math.round(x);
        if (c <= 0 || c >= w - 1)
            return true;
        let [seen, same] = [0, 0];
        for (let i = 0; i < 40; i++) {
            const y = Math.floor(e.box.y + ((i + 0.5) / 40) * e.box.height);
            if (y >= h)
                break;
            const [a, b, p, q] = [at(cur, c - 1, y), at(cur, c, y), at(ref, c - 1, y), at(ref, c, y)];
            if (far(a, b) <= 3)
                continue;
            seen++;
            if (far(a, p) <= SAME && far(b, q) <= SAME && far(p, q) > 3)
                same++;
        }
        return seen >= 20 && same >= 0.85 * seen;
    }
    /** By how much each value in a finding differs, in the order they are said. */
    function steps(f) {
        const [then, now] = [f.expected, f.actual].map((t) => [...t.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])));
        return then.map((v, i) => Math.abs(v - (now[i] ?? NaN)));
    }
}
/** A pixel in the colour that most of the box has. */
function most(img, x0, y0, x1, y1) {
    const n = new Map();
    let best = [0, (y0 * img.width + x0) * 4];
    for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
            const i = (y * img.width + x) * 4;
            const key = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
            const seen = n.get(key) ?? [0, i];
            seen[0]++;
            n.set(key, seen);
            if (seen[0] > best[0])
                best = [seen[0], seen[1]];
        }
    }
    return best[1];
}
/** What is drawn in the box, and just around it, is in the design (dx, dy) away. With `filled` the box may have a background of its own. */
export function drawnAlike(ref, cur, box, dx, dy, tolerance, filled = false) {
    const [x0, y0, x1, y1] = [Math.round(box.x) - 1, Math.round(box.y) - 1, Math.round(right(box)) + 1, Math.round(bottom(box)) + 1];
    if (Math.min(x0, x0 + dx, y0, y0 + dy) < 0 || Math.max(x1, x1 + dx) > Math.min(cur.width, ref.width) || y1 > cur.height || y1 + dy > ref.height)
        return false;
    const at = (img, x, y) => (y * img.width + x) * 4;
    const back = filled ? most(cur, x0 + 1, y0 + 1, x1 - 1, y1 - 1) : at(cur, x0, y0);
    let ink = 0;
    let off = 0;
    for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
            const [i, j] = [at(cur, x, y), at(ref, x + dx, y + dy)];
            const far = (a, p, b, q, t = 40) => Math.abs(a[p] - b[q]) + Math.abs(a[p + 1] - b[q + 1]) + Math.abs(a[p + 2] - b[q + 2]) > t;
            if (far(cur.data, i, cur.data, back))
                ink++;
            if (far(cur.data, i, ref.data, j, tolerance))
                off++;
        }
    }
    return ink >= 8 && off <= 0.04 * ink;
}
