// Items side by side. When one layout value of a row is wrong, all its items stand somewhere else but
// look the same. The page's own layout tells where they would stand with another value, so each likely
// value is checked against the design: every item has to be found just there. Only a value that fits
// them all is put forward. The same is done for text at another side of its box.
import { inkBox, luma, parseCssColor, stdDev } from "./analyze/pixels.js";
import { makeTemplate, ncc } from "./analyze/search.js";
import { bottom, right } from "./checks/verdict.js";
const SAMPLES = 900;
/** How well an item has to match at a place the layout foresees. */
const FITS = 0.9;
/** A pixel of play lets a few values in a row fit: the middle one is meant. */
const centre = (first, fits) => {
    const by = Math.sign(first);
    let n = 0;
    while (n < 4 && fits(first + by * (n + 1)))
        n++;
    return first + by * Math.floor(n / 2 + 0.5) * (n > 0 ? 1 : 0);
};
/** A row with more items than this is a list of data, not worth trying values on. */
const MAX_ITEMS = 24;
const RANK = { high: 0, medium: 1, low: 2 };
const PAINT = new Set(["color", "border-radius"]);
const POSITION = /top-left ≈ \((-?[\d.]+), (-?[\d.]+)\) top-left \((-?[\d.]+), (-?[\d.]+)\)/;
const JUSTIFY = ["flex-start", "center", "flex-end", "space-between", "space-around", "space-evenly"];
const ruleOf = (e) => (e.selector.split(" > ").pop() ?? "").replace(/:nth-of-type\(\d+\)/g, "");
const px = (n) => `${Math.round(n)}px`;
/** How the room inside a row can change: at both ends by the same, or at its right end. */
const ENDS = [[1, -1], [0, 1]];
/**
 * What explains the places in a row: another gap, column, side or number of items. With `count` only
 * this is looked for: equal items share the row, and the design has one more or one less.
 */
export function acrossCauses(ref, cur, elements, open, downAt, count = false) {
    const [w, h] = [cur.width, Math.min(ref.height, cur.height)];
    const curL = luma(cur.data, w * h);
    const refL = luma(ref.data, w * h);
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const kidsOf = new Map();
    for (const e of elements)
        kidsOf.set(e.parent, [...(kidsOf.get(e.parent) ?? []), e]);
    const within = (e, box) => {
        for (let p = e; p; p = byIndex.get(p.parent))
            if (p === box)
                return true;
        return false;
    };
    const clipped = (r) => {
        const x = Math.max(0, Math.round(r.x));
        const y = Math.max(0, Math.round(r.y));
        const b = { x, y, width: Math.min(w, Math.round(right(r))) - x, height: Math.min(h, Math.round(bottom(r))) - y };
        return b.width >= 3 && b.height >= 3 ? b : undefined;
    };
    const lookOf = (e) => lookIn(e.layout.box);
    const lookIn = (r) => {
        const box = clipped(r);
        const ink = box && stdDev(curL, w, box) >= 4 ? (inkBox(cur.data, w, box) ?? undefined) : undefined;
        return ink ? { ink, look: makeTemplate(curL, w, ink, 1, SAMPLES) ?? undefined } : {};
    };
    /** How well the item matches the design (dx, dy) away, give or take a pixel. */
    const score = (i, dx, dy, slack = 1) => {
        if (!i.ink || !i.look)
            return 0;
        let best = 0;
        for (let a = -slack; a <= slack; a++) {
            const [x, y] = [i.ink.x + Math.round(dx) + a, i.ink.y + dy];
            if (x >= 0 && y >= 0 && x + i.look.tw <= w && y + i.look.th <= h)
                best = Math.max(best, ncc(i.look, refL, w, x, y));
        }
        return best;
    };
    const inColumns = (t) => t && { ...t, columns: true };
    /** What another width of a column cannot do to the things in it: their type, the room above and below them, the words of a line. */
    const apart = (f) => {
        if (f.category === "typography")
            return true;
        if (f.property === "padding")
            return ["top", "bottom"].some((s) => { const [a, b] = [f.expected, f.actual].map((x) => new RegExp(`${s} (?:≈ )?([\\d.]+)px`).exec(x)?.[1]); return a !== undefined && b !== undefined && Math.abs(Number(a) - Number(b)) >= 2; });
        const e = f.category === "content" ? bySelector.get(f.element ?? "") : undefined;
        return !!e?.text && e.box.height < 1.8 * (parseFloat(e.style.lineHeight) || 1.2 * parseFloat(e.style.fontSize) || 20);
    };
    const out = [];
    const done = new Set();
    /** The rules whose text was found at another side of its box, and that side: a short text of the same rule needs less to go by. */
    const sided = new Map();
    for (const [i, box] of [...elements, ...elements].entries()) {
        if (i >= elements.length && !sided.has(ruleOf(box)))
            continue;
        const l = box.layout;
        if (!l || l.writingMode !== "horizontal-tb" || l.transformed)
            continue;
        const mine = open.filter((f) => !done.has(f) && inRow(f, box));
        if (!mine.length)
            continue;
        const down = [...new Set([downAt(box) ?? 0, 0])];
        const row = l.display.includes("flex") && l.flexDirection === "row" ? rowOf(box) : undefined;
        // Right to left, only the space in a row and the side it stands at are tried: the rest counts from the left.
        const found = l.direction !== "ltr" ? (!count && row ? rowTry(box, row, down) : undefined) : count ? trackTry(box, true) : (row && rowTry(box, row, down)) ?? wrapTry(box, down) ?? inColumns(trackTry(box)) ?? textTry(box, down);
        if (!found)
            continue;
        // The items look the same where they stand in the design, so what was read off them here is no
        // finding of its own. Their colours were not compared: those count unless the pixels agree too.
        const moved = found.shifts.filter((s) => s !== undefined);
        const agrees = (f) => {
            if (found.keep?.(f))
                return false;
            const at = f.category === "position" && !found.grows && !found.track ? POSITION.exec(`${f.expected} ${f.actual}`) : null;
            if (!at || !down.length)
                return true;
            // Too far up or down for anything beside it to do.
            const dy = Number(at[2]) - Number(at[4]);
            const e = bySelector.get(f.element ?? "");
            return [...down, ...(e ? [downAt(e) ?? 0] : [])].some((d) => Math.abs(dy - d) <= 2);
        };
        const told = [...mine.filter(agrees).filter((f) => !(PAINT.has(f.category) || (found.columns && apart(f))) || drawnAt(f, moved, down)), ...(found.also ?? []).filter((f) => !done.has(f))];
        if (found.around)
            for (const f of open) {
                const at = f.category === "position" ? POSITION.exec(`${f.expected} ${f.actual}`) : null;
                if (done.has(f) || told.includes(f) || !found.around(f))
                    continue;
                // A width read off a box whose padding differs, or the same width said by itself.
                const own = f.category === "size" && /width/.test(f.property ?? "") && (f.element === found.owner?.el.selector || (f.property === "width" && found.owner?.width !== undefined && Math.abs(widerBy(f) - (found.owner.width - found.owner.el.layout.box.width)) <= 3));
                // The columns of a table each take a part of what its width changes.
                const by = at ? Number(at[1]) - Number(at[3]) : 0;
                const e = bySelector.get(f.element ?? "");
                const part = at !== null && e !== undefined && /^t[dhr]$/.test(e.tag) && found.owner?.width !== undefined && [downAt(e) ?? 0, ...down].some((d) => Math.abs(Number(at[2]) - Number(at[4]) - d) <= 2) && moved.some((s) => s * by >= 0 && Math.abs(by) <= Math.abs(s) + 2);
                if (own || part || (at ? moved.some((s) => Math.abs(by - s) <= 2) : drawnAt(f, moved.flatMap((s) => [s, s - 1, s + 1]), down)))
                    told.push(f);
            }
        if (!told.length)
            continue;
        const severity = [...mine, ...told].reduce((s, f) => (RANK[f.severity] < RANK[s] ? f.severity : s), "medium");
        const follow = told.length > 1 ? ` ${told.length} findings on what is in it follow from this.` : "";
        const rows = found.track ? elements.filter((e) => e === box || likeRow(e, box)) : found.grows ? [box] : [];
        const cause = found.finding({ severity, follow });
        if (cause.property === "text-align" && cause.element === box.selector)
            sided.set(ruleOf(box), cause.expected);
        for (const f of told)
            done.add(f);
        // Another row of the same box says the same.
        const before = found.owner && out.find((o) => o.causes[0].key === cause.key);
        if (before) {
            before.explained.push(...told);
            continue;
        }
        out.push({ causes: [cause], explained: told, rows });
        // The same rule sets the columns of the rows like it.
        for (const other of rows) {
            if (other === box)
                continue;
            for (const f of open) {
                const at = POSITION.exec(`${f.expected} ${f.actual}`);
                if (done.has(f) || f.category !== "position" || !at || !within(bySelector.get(f.element ?? ""), other))
                    continue;
                if (moved.some((s) => Math.abs(s) >= 3 && Math.abs(Number(at[1]) - Number(at[3]) - s) <= 2)) {
                    out[out.length - 1].explained.push(f);
                    done.add(f);
                }
            }
        }
    }
    return out;
    /** By how much a finding says that an element is wider in the design: its width, or its padding at the sides. */
    function widerBy(f) {
        const at = (t, side) => Number(new RegExp(`${side}\\s*≈?\\s*(\\d+(?:\\.\\d+)?)px`).exec(t)?.[1]);
        const sides = f.category === "size" ? ["width"] : f.category === "spacing" && f.property === "padding" ? ["left", "right"] : [];
        return sides.reduce((s, k) => s + (at(f.expected, k) - at(f.actual, k) || 0), 0);
    }
    function likeRow(e, box) {
        return ruleOf(e) === ruleOf(box) && !!e.layout && e.layout.display === box.layout.display && Math.abs(e.layout.box.width - box.layout.box.width) <= 1 && e.layout.columnGap === box.layout.columnGap;
    }
    /** The pixels of the element are in the design at one of the places the try foresees. */
    function drawnAt(f, moved, down) {
        const e = bySelector.get(f.element ?? "");
        const b = e && clipped(e.box);
        if (!b)
            return false;
        return moved.some((dx) => down.some((dy) => {
            const [x, y] = [b.x + Math.round(dx), b.y + dy];
            if (x < 0 || y < 0 || x + b.width > w || y + b.height > h)
                return false;
            let off = 0;
            for (let v = 0; v < b.height; v++) {
                for (let u = 0; u < b.width; u++) {
                    const [p, q] = [((b.y + v) * cur.width + b.x + u) * 4, ((y + v) * ref.width + x + u) * 4];
                    if (Math.abs(cur.data[p] - ref.data[q]) + Math.abs(cur.data[p + 1] - ref.data[q + 1]) + Math.abs(cur.data[p + 2] - ref.data[q + 2]) > 12)
                        off++;
                }
            }
            return off <= 0.02 * b.width * b.height;
        }));
    }
    /** The finding is about this row, or about something in it. Its place and look are then foreseen by the try. */
    function inRow(f, box) {
        const e = bySelector.get(f.element ?? "");
        if (e && within(e, box))
            return true;
        const [r, b] = [f.region, box.box];
        return !e && f.category === "visual-difference" && !!r && r.x >= b.x - 1 && r.y >= b.y - 1 && right(r) <= right(b) + 1 && bottom(r) <= bottom(b) + 1;
    }
    /** Nothing is drawn there but sides of a box, that go from top to bottom. */
    function onlyUpright(r) {
        const y = r.y + Math.floor(r.height / 2);
        for (let v = r.y + 2; v < r.y + r.height - 2; v++)
            for (let x = r.x; x < r.x + r.width; x++)
                if (Math.abs(refL[v * w + x] - refL[y * w + x]) > 10)
                    return false;
        return true;
    }
    /** How much of the right end of a place in the design shows only what the space before it shows. */
    function emptyEnd(r, gap) {
        if (gap < 4)
            return 0;
        const ground = refL[(r.y + Math.floor(r.height / 2)) * w + r.x - Math.floor(gap / 2)];
        let n = 0;
        for (let x = r.x + r.width - 1; x > r.x; x--, n++)
            for (let y = r.y; y < r.y + r.height; y++)
                if (Math.abs(refL[y * w + x] - ground) > 4)
                    return n;
        return n;
    }
    /**
     * What gives the room inside a row other ends, `dl` and `dr` further right: the side padding of a box
     * around it, or the width of one. Sides that can be seen say which, where a box has any.
     */
    function insetOf(row, dl, dr, down) {
        let first;
        for (let e = row; e?.layout; e = byIndex.get(e.parent)) {
            const l = e.layout;
            const said = open.find((f) => f.element === e.selector && f.category === "size" && /width/.test(f.property ?? "") && Math.abs(widerBy(f) - (dr - dl)) <= 3);
            if (said)
                return { el: e, width: l.box.width + widerBy(said), drawn: true };
            if (l.transformed || l.position === "absolute")
                return undefined;
            const pad = [l.padding[3] + dl, l.padding[1] - dr];
            const pads = pad[0] >= 0 && pad[1] >= 0 && (dl === 0 || l.padding[3] > 0) && (dr === 0 || l.padding[1] > 0);
            // Without a fill or a line, a side where its content starts is that of the content.
            const bare = (i) => l.padding[i] === 0 && l.border[i] === 0 && (parseCssColor(e.style.backgroundColor)?.alpha ?? 0) === 0;
            const [stays, goes] = [[0, 0], [dl, dr]].map(([a, b]) => {
                const s = down.map((d) => [bare(3) ? undefined : sideAt(l.box, "left", a, d), bare(1) ? undefined : sideAt(l.box, "right", b, d)]);
                return s[0].every((x) => x === undefined) ? undefined : s.some((x) => x.every((v) => v !== false));
            });
            if (stays)
                return pads ? { el: e, pad, drawn: true } : undefined;
            if (stays === false && !goes)
                return undefined;
            const up = byIndex.get(e.parent);
            const u = up?.layout;
            // Margins that are equal and wide are what is left beside a box in the middle.
            const middle = Math.abs(l.margin[1] - l.margin[3]) <= 1 && l.margin[1] >= 24 && Math.abs(dl + dr) <= 1;
            const fills = !middle && Math.abs(l.box.width + l.margin[1] + l.margin[3] - (u ? u.box.width - u.border[1] - u.border[3] - u.padding[1] - u.padding[3] : w)) <= 1;
            // What takes the room left beside it is as wide as the box around both lets it be.
            const given = l.flexGrow > 0 || (!!u && u.display.includes("grid"));
            if (goes && !fills && !given)
                return { el: e, width: l.box.width + dr - dl, drawn: true };
            if (!goes) {
                if (pads && !first)
                    first = { el: e, pad, drawn: false };
                else if (!fills && !first && l.flexGrow === 0 && !/flex|grid/.test(u?.display ?? "block"))
                    first = { el: e, width: l.box.width + dr - dl, drawn: false };
            }
        }
        return first;
    }
    function insetFinding(at, dl, dr) {
        const { el } = at;
        const l = el.layout;
        const base = { confidence: "medium", basis: "estimated", element: el.selector, region: { ...el.box } };
        if (at.width !== undefined) {
            return ({ severity, follow }) => ({
                ...base, severity, key: `size|${el.selector}|width`, category: "size", property: "width",
                expected: `width ≈ ${px(at.width)}`, actual: `width ${px(l.box.width)}`,
                suggestion: `Likely a width or max-width of ${px(at.width)} on ${el.selector}: what stands in it is in the design where that puts it. Not tried yet.${follow}`,
            });
        }
        const sides = [["left", dl, at.pad[0], l.padding[3]], ["right", dr, at.pad[1], l.padding[1]]].filter((s) => s[1] !== 0);
        return ({ severity, follow }) => ({
            ...base, severity, key: `spacing|${el.selector}|padding`, category: "spacing", property: "padding",
            expected: `padding ${sides.map((s) => `${s[0]} ≈ ${px(s[2])}`).join(", ")}`, actual: `padding ${sides.map((s) => `${s[0]} ${px(s[3])}`).join(", ")}`,
            suggestion: `Likely ${sides.map((s) => `padding-${s[0]}: ${px(s[2])}`).join(" and ")} on ${el.selector}: what stands in it is in the design where that puts it, and the space between the items is right. Not tried yet.${follow}`,
        });
    }
    /** Everything in the box that has another width or padding goes along with it. */
    function inInset(at) {
        return (f) => within(bySelector.get(f.element ?? ""), at.el);
    }
    /** The items of a row that does not wrap, when the layout values give the places they have now. */
    function rowOf(box) {
        const kids = (kidsOf.get(box.index) ?? []).filter((k) => k.layout && k.layout.position !== "absolute" && k.layout.position !== "fixed" && !k.layout.transformed);
        if (kids.length < 2 || kids.length > MAX_ITEMS)
            return undefined;
        // A row that runs from right to left is the same row seen in a mirror: its places and margins are turned
        // round here, and rowTry turns every move back before it is looked up in the pictures. The mirror stands
        // in the middle of the room inside the border and padding, so that room has the same two ends.
        const l = box.layout;
        const rtl = l.direction === "rtl";
        const sides = 2 * l.box.x + l.box.width + l.border[3] + l.padding[3] - l.border[1] - l.padding[1];
        const items = kids.map((el) => {
            const [{ x, width }, m] = [el.layout.box, el.layout.margin];
            return { el, x: rtl ? sides - x - width : x, width, margin: rtl ? [m[1], m[3]] : [m[3], m[1]], ...lookOf(el) };
        });
        if (items.some((k, i) => i > 0 && k.x < items[i - 1].x + items[i - 1].width - 1) || kids.some((k) => k.layout.box.y >= bottom(kids[0].layout.box)))
            return undefined;
        return items;
    }
    function rowTry(box, items, down) {
        const l = box.layout;
        const rtl = l.direction === "rtl";
        const inner = [l.box.x + l.border[3] + l.padding[3], right(l.box) - l.border[1] - l.padding[1]];
        const n = items.length;
        // "left" and "right" name a side of the screen, the other values an end of the row.
        const atEnd = l.justifyContent === "end" || l.justifyContent === (rtl ? "left" : "right");
        const now = (JUSTIFY.includes(l.justifyContent) ? l.justifyContent : atEnd ? "flex-end" : "flex-start");
        /** Left edges for a list of outer sizes, an item that grows taking what is left. */
        const lay = (list, gap, how, ends = inner) => {
            const free = ends[1] - ends[0] - list.reduce((s, k) => s + k.width + k.margin[0] + k.margin[1], 0) - gap * (list.length - 1);
            const m = list.length;
            const grows = free > 0 && list.some((k) => k.grow > 0);
            const f = grows ? 0 : free;
            const [start, extra] = how === "center" ? [f / 2, 0] : how === "flex-end" ? [f, 0] : f <= 0 || how === "flex-start" ? [0, 0]
                : how === "space-between" ? [0, m > 1 ? f / (m - 1) : 0] : how === "space-around" ? [f / m / 2, f / m] : [f / (m + 1), f / (m + 1)];
            const sum = list.reduce((s, k) => s + k.grow, 0);
            let x = ends[0] + start;
            return list.map((k) => {
                const left = x + k.margin[0];
                x = left + k.width + (grows ? (free * k.grow) / sum : 0) + k.margin[1] + gap + extra;
                return left;
            });
        };
        // Items that grow have their width from the row: what they need themselves is not known.
        const plain = items.map((k) => ({ width: k.width, margin: k.margin, grow: 0 }));
        const here = lay(plain, l.columnGap, now);
        if (here.some((x, i) => Math.abs(x - items[i].x) > 1.5))
            return undefined;
        const growing = items.findIndex((k) => k.el.layout.flexGrow > 0);
        // A row filled up by one large margin: that margin is auto and takes what is left, as an item that grows does.
        const filled = Math.abs(inner[1] - inner[0] - plain.reduce((s, k) => s + k.width + k.margin[0] + k.margin[1], 0) - l.columnGap * (n - 1)) <= 1;
        const wide = Math.max(...plain.flatMap((k) => k.margin));
        const spacer = growing < 0 && filled && wide > 40 ? plain.findIndex((k) => k.margin.includes(wide)) : -1;
        /** With another gap or a changed item, the one that grows takes up the difference. */
        const relay = (list, gap, how, at = growing) => {
            const free = inner[1] - inner[0] - list.reduce((s, k) => s + k.width + k.margin[0] + k.margin[1], 0) - gap * (list.length - 1);
            const m = list.findIndex((k) => spacer >= 0 && k === plain[spacer]);
            if (m >= 0)
                return lay(list.map((k, i) => (i === m ? { ...k, margin: k.margin.map((v) => (v === wide ? Math.max(0, v + free) : v)) } : k)), gap, "flex-start");
            if (at < 0)
                return lay(list, gap, how);
            return lay(list.map((k, i) => (i === at ? { ...k, width: Math.max(0, k.width + free) } : k)), gap, "flex-start");
        };
        const seen = items.map((k) => k.look !== undefined);
        const textured = seen.filter(Boolean).length;
        if (textured < 2)
            return undefined;
        const still = items.map((k) => Math.max(...down.map((d) => score(k, 0, d))));
        /** Every compared item is where the try puts it, and at least one that has to move is not where it is now. */
        const holds = (shifts) => {
            if (!shifts.some((s, i) => s !== undefined && seen[i] && Math.abs(s) >= 3 && still[i] < 0.85))
                return false;
            // The widest move first: it is the quickest to be wrong.
            const order = shifts.map((s, i) => ({ s, i })).filter((o) => o.s !== undefined && seen[o.i]).sort((a, b) => Math.abs(b.s) - Math.abs(a.s));
            if (order.length < 2)
                return false;
            return down.some((d) => {
                let sum = 0;
                for (const o of order) {
                    const s = score(items[o.i], o.s, d);
                    // A short word that starts half a pixel further is drawn with other edges. It counts when
                    // it is far better there than where it is now, and the others fit.
                    if (s < FITS && !(order.length >= 3 && s >= 0.8 && s - still[o.i] >= 0.4))
                        return false;
                    sum += s;
                }
                return sum / order.length >= FITS;
            });
        };
        /** A move along the row as one in the pictures. */
        const seenAs = rtl ? -1 : 1;
        const shift = (xs) => xs.map((x, i) => seenAs * (x - items[i].x));
        /** The side of the second item where its margin is. */
        const marginSide = () => ((items[1].margin[0] > 0) !== rtl ? "margin-left" : "margin-right");
        const base = { confidence: "medium", basis: "estimated", element: box.selector, region: { ...box.box } };
        if (growing < 0 && spacer < 0) {
            for (const how of JUSTIFY) {
                const shifts = shift(lay(plain, l.columnGap, how));
                if (how === now || !holds(shifts))
                    continue;
                return {
                    shifts,
                    finding: ({ severity, follow }) => ({
                        ...base, severity, key: `spacing|${box.selector}|justify-content`, category: "spacing", property: "justify-content",
                        expected: `justify-content ≈ ${how}`, actual: `justify-content ${l.justifyContent}`,
                        suggestion: `Likely justify-content: ${how} on ${box.selector}: every item in it is in the design just where that puts it. Not tried yet.${follow} An auto margin can look the same.`,
                    }),
                };
            }
        }
        // The space between the items: the gap, or the margin they share.
        const inside = items.slice(1).map((k, i) => k.margin[0] + items[i].margin[1]);
        const shared = l.columnGap > 0 ? undefined : inside[0] > 0 && inside.every((m) => Math.abs(m - inside[0]) <= 0.5) ? inside[0] : undefined;
        const space = shared ?? l.columnGap;
        // Items that were measured wider by themselves stand as far apart as with a wider gap.
        const grew = items.flatMap((k) => open.filter((f) => f.element === k.el.selector).map(widerBy)).filter((g) => Math.abs(g) >= 2);
        /** An item like one of these, drawn by the same rule in another row, that was measured to have another size. */
        const likeOne = items.flatMap((k) => open.filter((f) => f.category === "size" && f.element !== k.el.selector && Math.abs(widerBy(f)) >= 2).flatMap((f) => {
            const o = bySelector.get(f.element ?? "");
            return o && ruleOf(o) === ruleOf(k.el) && Math.abs(o.box.width - k.el.box.width) <= 1 && Math.abs(o.box.height - k.el.box.height) <= 1 ? [{ k, f }] : [];
        }))[0];
        const wider = items.map((k) => Math.max(0, ...open.filter((f) => f.element === k.el.selector && f.category === "size").map(widerBy)) || Math.min(0, ...open.filter((f) => f.element === k.el.selector && f.category === "size").map(widerBy)));
        if (!rtl && space > 0 && growing < 0 && wider.every((g) => Math.abs(g) >= 2)) {
            const sized = plain.map((k, i) => ({ ...k, width: k.width + wider[i] }));
            if (holds(shift(relay(sized, l.columnGap, now))))
                return undefined;
            for (let d = 1; d <= 60; d++) {
                for (const by of space - d >= 0 ? [d, -d] : [d]) {
                    const shifts = shift(relay(sized, l.columnGap + by, now));
                    if (!holds(shifts))
                        continue;
                    const margins = shared !== undefined;
                    const side = marginSide();
                    return {
                        shifts,
                        keep: (f) => f.category === "size" && items.some((k) => k.el.selector === f.element),
                        finding: ({ severity, follow }) => ({
                            ...base, severity, key: `spacing|${box.selector}|gap`, category: "spacing", property: "gap",
                            expected: `horizontal gap between the items ≈ ${px(space + by)}`, actual: `horizontal gap between the items ${px(space)}`,
                            suggestion: `Likely ${margins ? `${side}: ${px(space + by)} on the items of ${box.selector}` : `column-gap: ${px(space + by)} on ${box.selector}`}, together with the other width of its items: with both, every item is in the design where that puts it. Not tried yet.${follow}`,
                        }),
                    };
                }
            }
        }
        if (space > 0) {
            for (let d = 1; d <= 60; d++) {
                for (const by of space - d >= 0 ? [d, -d] : [d]) {
                    const xs = relay(plain, l.columnGap + by, now);
                    const shifts = shift(xs);
                    if (growing >= 0)
                        shifts[growing] = undefined;
                    // A box as wide as its content grows with it, to either side.
                    const grown = by * (n - 1);
                    const hit = [0, -grown, -grown / 2].map((b) => shifts.map((s) => (s === undefined ? s : s + seenAs * b))).find((s, i) => (i === 0 || (growing < 0 && spacer < 0)) && holds(s));
                    if (!hit)
                        continue;
                    if (grew.some((g) => Math.abs(g - by) <= 2))
                        return undefined;
                    if (likeOne && Math.abs(widerBy(likeOne.f) - by) <= 2) {
                        const { k, f } = likeOne;
                        return { shifts: hit, finding: ({ severity }) => ({ ...f, severity, key: f.key.replace(f.element, k.el.selector), element: k.el.selector, region: { ...k.el.box }, suggestion: f.suggestion.split(f.element).join(k.el.selector) }) };
                    }
                    const [was, then] = [px(space), px(space + by)];
                    const margins = shared !== undefined;
                    const el = margins ? items[1].el : box;
                    const side = marginSide();
                    return {
                        shifts: hit,
                        finding: ({ severity, follow }) => ({
                            ...base, severity, key: `spacing|${box.selector}|gap`, category: "spacing", property: "gap",
                            expected: `horizontal gap between the items ≈ ${then}`, actual: `horizontal gap between the items ${was}`,
                            suggestion: `Likely ${margins ? `${side}: ${then} on the items of ${box.selector} (${el.selector} and those like it)` : `column-gap: ${then} on ${box.selector}`}: every item in it is in the design just where that puts it. Not tried yet.${follow}`,
                        }),
                    };
                }
            }
        }
        if (rtl)
            return undefined;
        // The row has other ends: a box around it has another side padding or width.
        // Several items that grow share what is left, which is told by their columns.
        for (let d = grew.length || items.filter((k) => k.el.layout.flexGrow > 0).length > 1 ? Infinity : 2; d <= 240; d++) {
            for (const [a, b] of ENDS) {
                for (const first of [d, -d]) {
                    const ends = (by) => {
                        const [dl, dr] = [a * by, b * by];
                        const room = inner[1] - inner[0] + dr - dl;
                        if (room < 40)
                            return undefined;
                        const free = room - plain.reduce((s, k) => s + k.width + k.margin[0] + k.margin[1], 0) - l.columnGap * (n - 1);
                        const at = growing >= 0 ? growing : spacer;
                        const list = at < 0 ? plain : plain.map((k, i) => (i !== at ? k : growing >= 0 ? { ...k, width: Math.max(0, k.width + free) } : { ...k, margin: k.margin.map((v) => (v === wide ? Math.max(0, v + free) : v)) }));
                        const shifts = lay(list, l.columnGap, at < 0 ? now : "flex-start", [inner[0] + dl, inner[1] + dr]).map((x, i) => x - items[i].x);
                        // Text at the left of the item that takes the rest stays there.
                        const g = growing >= 0 ? items[growing] : undefined;
                        if (g && !(g.ink && g.ink.x + 2 - g.x <= g.x + g.width - right(g.ink) + 2))
                            shifts[growing] = undefined;
                        return shifts;
                    };
                    const put = (by) => { const s = ends(by); return !!s && holds(s); };
                    if (!put(first))
                        continue;
                    const by = centre(first, put);
                    const shifts = ends(by);
                    const [dl, dr] = [a * by, b * by];
                    const known = shifts.filter((s) => s !== undefined);
                    const same = known.every((s) => Math.abs(s - known[0]) <= 1);
                    // All of it aside: that says one end, and only what can be seen of the box says more.
                    for (const [el, er] of same && dl === 0 ? [[0, dr], [-dr, dr]] : [[dl, dr]]) {
                        const at = insetOf(box, el, er, down);
                        if (!at || (same && !at.drawn))
                            continue;
                        return { shifts: [...shifts, el, er, (el + er) / 2], around: inInset(at), owner: at, finding: insetFinding(at, el, er) };
                    }
                }
            }
        }
        // One item too many: without it the others stand right.
        if (n > 2) {
            for (let k = 0; k < n; k++) {
                const rest = plain.filter((_, i) => i !== k);
                const xs = relay(rest, l.columnGap, now, growing > k ? growing - 1 : growing === k ? -1 : growing);
                const shifts = items.map((it, i) => (i === k ? undefined : xs[i > k ? i - 1 : i] - it.x));
                if (growing >= 0)
                    shifts[growing] = undefined;
                if (!holds(shifts))
                    continue;
                const el = items[k].el;
                return {
                    shifts,
                    finding: ({ severity, follow }) => ({
                        ...base, element: el.selector, region: { ...el.box }, severity, key: `unexpected-element|${el.selector}|`, category: "unexpected-element", property: undefined,
                        expected: `No item here in the reference: without it the others of ${box.selector} stand right`, actual: `Extra item ${el.selector}, ${px(el.box.width)} wide`,
                        suggestion: `Remove ${el.selector} from ${box.selector}, or check why the design does not show it: the other items are in the design just where they stand without it.${follow}`,
                    }),
                };
            }
        }
        // One item more in the design: the others make room for it, and something is drawn there.
        if (growing < 0 || n > 2) {
            const room = inner[1] - inner[0];
            for (let k = 0; k <= n; k++) {
                for (let width = 8; width <= room / 2; width++) {
                    const list = [...plain.slice(0, k), { width, margin: k > 0 && k < n ? plain[k].margin : [0, 0], grow: 0 }, ...plain.slice(k)];
                    const xs = relay(list, l.columnGap, now, growing >= k && growing >= 0 ? growing + 1 : growing);
                    const shifts = items.map((it, i) => xs[i >= k ? i + 1 : i] - it.x);
                    const first = shifts.findIndex((s, i) => seen[i] && Math.abs(s) >= 3 && i !== growing);
                    if (first < 0 || down.every((d) => score(items[first], shifts[first], d) < FITS))
                        continue;
                    const at = shifts.map((s, i) => (i === growing ? undefined : s));
                    if (!holds(at))
                        continue;
                    const d = down.find((v) => score(items[first], shifts[first], v) >= FITS);
                    const spot = clipped({ x: xs[k], y: l.box.y + d, width, height: l.box.height });
                    if (!spot || stdDev(refL, w, spot) < 6 || onlyUpright(spot))
                        continue;
                    const next = items[k]?.el;
                    // Where only a part of that room is drawn on, the item is no wider than that part, and the one
                    // that grows has another width for a reason of its own.
                    const empty = growing >= 0 ? emptyEnd(spot, l.columnGap) : 0;
                    const own = empty > Math.max(24, 0.3 * width);
                    if (own) {
                        width -= empty;
                        spot.width = Math.round(spot.width - empty);
                    }
                    return {
                        shifts: at,
                        keep: (f) => own && f.category === "size" && f.element === items[growing].el.selector,
                        finding: ({ severity, follow }) => ({
                            ...base, region: spot, severity, key: `missing-element|${box.selector}|`, category: "missing-element", property: undefined,
                            expected: `An item of about ${Math.round(width)}x${Math.round(spot.height)}px ${next ? `before ${next.selector}` : "after the last one"} (reference shows it at (${spot.x}, ${spot.y}), ${Math.round(width)}x${Math.round(spot.height)}px)`,
                            actual: "Missing; the other items stand closer together or further aside because of it",
                            suggestion: `Add the missing item to ${box.selector}${next ? ` before ${next.selector}` : " at the end"}: with it, the other items stand just where the design has them.${follow}`,
                        }),
                    };
                }
            }
        }
        return undefined;
    }
    /** Items that go on to a next line: in the design they break elsewhere, because the box is wider or narrower, or the items are. */
    function wrapTry(box, down) {
        const l = box.layout;
        if (!l.display.includes("flex") || l.flexWrap === "nowrap" || l.flexDirection !== "row" || !/^(normal|flex-start|start|left|center|flex-end|end|right)$/.test(l.justifyContent))
            return undefined;
        const kids = (kidsOf.get(box.index) ?? []).filter((k) => k.layout && k.layout.position !== "absolute" && k.layout.position !== "fixed");
        if (kids.length < 3 || kids.length > MAX_ITEMS || kids.some((k) => k.layout.transformed || k.layout.flexGrow > 0 || Math.abs(k.layout.box.height - kids[0].layout.box.height) > 1))
            return undefined;
        const items = kids.map((el) => ({ el, x: el.layout.box.x, width: el.layout.box.width, margin: [el.layout.margin[3], el.layout.margin[1]], ...lookOf(el) }));
        const [x0, y0] = [l.box.x + l.border[3] + l.padding[3], Math.min(...kids.map((k) => k.layout.box.y))];
        const room = right(l.box) - l.border[1] - l.padding[1] - x0;
        const high = kids[0].layout.box.height + kids[0].layout.margin[0] + kids[0].layout.margin[2] + l.rowGap;
        /** Where every item stands with so much room, each item wider by `d`. */
        const lay = (space, d) => {
            const lines = [[]];
            let used = 0;
            items.forEach((it, i) => {
                const own = it.width + d + it.margin[0] + it.margin[1];
                const line = lines[lines.length - 1];
                if (line.length && used + l.columnGap + own > space + 0.5) {
                    lines.push([i]);
                    used = own;
                }
                else {
                    used += (line.length ? l.columnGap : 0) + own;
                    line.push(i);
                }
            });
            const at = [];
            lines.forEach((line, row) => {
                const sum = line.reduce((a, i) => a + items[i].width + d + items[i].margin[0] + items[i].margin[1], 0) + l.columnGap * (line.length - 1);
                let x = x0 + (l.justifyContent === "center" ? (space - sum) / 2 : /end|right/.test(l.justifyContent) ? space - sum : 0);
                for (const i of line) {
                    // What is drawn in an item stays in its middle, or by its left padding.
                    at[i] = { x: x + items[i].margin[0], y: y0 + row * high };
                    x += items[i].width + d + items[i].margin[0] + items[i].margin[1] + l.columnGap;
                }
            });
            return at;
        };
        const here = lay(room, 0);
        const lines = new Set(here.map((p) => p.y)).size;
        if (here.some((p, i) => Math.abs(p.x - items[i].x) > 1.5 || Math.abs(p.y - kids[i].layout.box.y) > 1.5))
            return undefined;
        const textOf = kids.map((k) => leavesOf(k).filter((e) => e.text).map(lookOf).find((x) => x.look));
        const holds = (at, d, spare = 0.2 * items.length) => {
            let moved = 0;
            let off = 0;
            for (const [i, p] of at.entries()) {
                const what = d === 0 && items[i].look ? items[i] : textOf[i];
                if (!what)
                    continue;
                const [dx, dy] = [p.x - items[i].x, p.y - kids[i].layout.box.y];
                // The letters alone: what is drawn around them has another width.
                const fits = [0, d / 2, d].some((side) => down.some((v) => score(what, dx + side, v + Math.round(dy)) >= 0.85));
                // Widths of text end between two pixels, so now and then one is not to be recognised.
                if (!fits && ++off > spare)
                    return false;
                if (fits && Math.abs(dx) + Math.abs(dy) >= 3 && down.every((v) => score(what, 0, v) < 0.85))
                    moved++;
            }
            return moved >= 2;
        };
        const base = { confidence: "medium", basis: "estimated" };
        // Each width at which one more or one less item fits on a line.
        const most = items.reduce((a, k) => a + k.width + k.margin[0] + k.margin[1] + l.columnGap, -l.columnGap);
        // Where the row is as wide as what it is in, the first box around it that is not has the width.
        let sets = box;
        let widest = Infinity;
        for (let e = box; e?.layout; e = byIndex.get(e.parent)) {
            const up = byIndex.get(e.parent)?.layout;
            sets = e;
            if (!up)
                break;
            const inside = up.box.width - up.border[1] - up.border[3] - up.padding[1] - up.padding[3];
            if (Math.abs(e.layout.box.width + e.layout.margin[1] + e.layout.margin[3] - inside) > 1) {
                widest = inside - (l.box.width - room) - (e.layout.box.width - l.box.width) + 1;
                break;
            }
        }
        // As wide as the page all the way up: its own max-width is the likely one.
        if (!byIndex.get(sets.parent)?.layout && sets.layout.box.width >= cur.width - 2 * Math.max(8, sets.layout.box.x))
            sets = box;
        const wide = sets.layout.box.width;
        const keyOf = (at) => at.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join();
        const tried = new Set([keyOf(here)]);
        const counted = open.some((f) => (f.category === "missing-element" || f.category === "unexpected-element") && f.severity !== "low" && (f.element === box.selector || kids.some((k) => k.selector === f.element)));
        for (let by = 4; by <= 640; by += 4) {
            for (const space of [room + by, room - by]) {
                if (space < 40 || space > most + 4 || space > widest)
                    continue;
                const laid = lay(space, 0);
                // The box can grow to either side, or to both.
                const at = [0, room - space, (room - space) / 2].map((o) => laid.map((p) => ({ ...p, x: p.x + o }))).find((a) => !tried.has(keyOf(a)) && holds(a, 0)) ?? laid;
                for (const o of [0, room - space, (room - space) / 2])
                    tried.add(keyOf(laid.map((p) => ({ ...p, x: p.x + o }))));
                if (at === laid)
                    continue;
                const n = new Set(at.map((p) => p.y)).size;
                // As many lines, and an item too many or too few: that breaks them at other places as well.
                if (n === lines && counted)
                    return undefined;
                const wider = space > room;
                return {
                    shifts: at.map((p, i) => p.x - items[i].x),
                    grows: true,
                    finding: ({ severity, follow }) => ({
                        ...base, element: sets.selector, region: { ...sets.box }, severity, key: `size|${sets.selector}|width`, category: "size", property: "width",
                        expected: `width ${wider ? "at least" : "at most"} ≈ ${px(space + wide - room)}, so that the items${sets === box ? "" : ` of ${box.selector}`} break into ${n} line${n > 1 ? "s" : ""}`, actual: `width ${px(wide)}: ${lines} line${lines > 1 ? "s" : ""} of items`,
                        suggestion: `Likely a ${wider ? "larger" : "smaller"} width or max-width on ${sets.selector}: the items stand in the design just where they go with that much room. Not tried yet.${follow}`,
                    }),
                };
            }
        }
        // Items that were measured to be wider say more than their number of lines does.
        if (kids.filter((k) => open.some((f) => f.element === k.selector && Math.abs(widerBy(f)) >= 2)).length >= kids.length / 2)
            return undefined;
        // A width that puts every item right is looked for first: one that leaves an item out can be far off.
        for (const [spare, by] of [0, 0.2 * items.length].flatMap((s) => Array.from({ length: 30 }, (_, i) => [s, 2 * i + 2]))) {
            for (const d of [-by, by]) {
                if (kids.some((k) => k.layout.box.width + d < 12))
                    continue;
                const at = lay(room, d);
                if (!holds(at, d, spare))
                    continue;
                return {
                    shifts: at.flatMap((p, i) => [p.x - items[i].x, p.x - items[i].x + d / 2]),
                    grows: true,
                    finding: ({ severity, follow }) => ({
                        ...base, element: kids[0].selector, region: { ...kids[0].box }, severity, key: `size|${kids[0].selector}|width`, category: "size", property: "width",
                        expected: `width ≈ ${px(kids[0].layout.box.width + d)}, and each item like it ${px(Math.abs(d))} ${d < 0 ? "narrower" : "wider"}`, actual: `width ${px(kids[0].layout.box.width)}`,
                        suggestion: `Likely the side padding (${px(Math.abs(d) / 2)} ${d < 0 ? "less" : "more"} on each side) or the min-width of the items of ${box.selector}: with that they stand in the design just where they go, and break into the same lines. Not tried yet.${follow}`,
                    }),
                };
            }
        }
        return undefined;
    }
    /** A side of a box that can be seen, and the same side in the design at another place. */
    function sideAt(b, side, dx, d) {
        const x = Math.round(side === "left" ? b.x : right(b));
        const [y0, y1] = [Math.round(b.y + 0.25 * b.height), Math.round(b.y + 0.75 * b.height)];
        const at = (img, i, y) => (y * img.width + i) * 4;
        const far = (a, p, c, q) => Math.abs(a[p] - c[q]) + Math.abs(a[p + 1] - c[q + 1]) + Math.abs(a[p + 2] - c[q + 2]);
        if (x < 3 || x > w - 3 || y1 - y0 < 4 || y0 < 0 || y1 > h)
            return undefined;
        // The pixels just outside and just inside.
        const pair = side === "left" ? [x - 2, x, x + 2] : [x + 1, x - 1, x - 3];
        let drawn = 0;
        for (let y = y0; y < y1; y++)
            if (far(cur.data, at(cur, pair[0], y), cur.data, at(cur, pair[1], y)) > 24)
                drawn++;
        if (drawn < 0.8 * (y1 - y0))
            return undefined;
        for (const a of [0, -1, 1]) {
            const m = Math.round(dx) + a;
            if (pair[0] + m < 0 || pair[0] + m >= w || pair[2] + m < 0 || pair[2] + m >= w || y0 + d < 0 || y1 + d > h)
                continue;
            let same = 0;
            for (let y = y0; y < y1; y++)
                if (pair.every((i) => far(cur.data, at(cur, i, y), ref.data, at(ref, i + m, y + d)) <= 45))
                    same++;
            if (same >= 0.7 * (y1 - y0))
                return true;
        }
        return false;
    }
    /** Columns of a grid, or items of a row where one takes what the others leave: one of them, or the gap, has another size. */
    function trackTry(box, count = false) {
        const l = box.layout;
        const grid = l.display.includes("grid");
        if (!grid && !(l.display.includes("flex") && l.flexDirection === "row"))
            return undefined;
        const kids = (kidsOf.get(box.index) ?? []).filter((k) => k.layout && k.layout.position !== "absolute" && k.layout.position !== "fixed" && !k.layout.transformed);
        if (kids.length < 2 || kids.length > 4 * MAX_ITEMS)
            return undefined;
        const start = l.box.x + l.border[3] + l.padding[3];
        const inner = right(l.box) - l.border[1] - l.padding[1] - start;
        let widths;
        if (grid) {
            widths = l.gridTemplateColumns.split(" ").map(parseFloat);
            if (widths.some((n) => !Number.isFinite(n)))
                return undefined;
            // Tracks that closed because nothing is in them. While one is empty, the others are as wide as before.
            if (count)
                widths = widths.filter((v) => v > 0);
        }
        else {
            if (kids.some((k) => k.layout.box.y >= bottom(kids[0].layout.box)) || !kids.some((k) => k.layout.flexGrow > 0 || count))
                return undefined;
            widths = kids.map((k) => k.layout.box.width + k.layout.margin[1] + k.layout.margin[3]);
        }
        const n = widths.length;
        const used = widths.reduce((a, b) => a + b, 0) + l.columnGap * (n - 1);
        // Items of a width of their own that would be squeezed by one more, and stand at the start.
        const tight = count && !grid && l.flexWrap === "nowrap" && used < inner && used + widths[0] + l.columnGap > inner && kids.every((k) => k.layout.flexGrow === 0 && k.layout.flexShrink > 0) && Math.abs(kids[0].layout.box.x - kids[0].layout.margin[3] - start) <= 1;
        if (n < 2 || n > 8 || (Math.abs(used - inner) > 1.5 && !tight))
            return undefined;
        const lefts = (ws, gap) => ws.map((_, i) => start + ws.slice(0, i).reduce((a, b) => a + b, 0) + gap * i);
        const now = lefts(widths, l.columnGap);
        const cells = [];
        for (const k of kids) {
            const b = k.layout.box;
            const col = grid ? now.findIndex((x) => Math.abs(x - b.x + k.layout.margin[3]) <= 1) : kids.indexOf(k);
            if (col < 0)
                continue;
            const leaves = leavesOf(k).filter((e) => e.layout.box.height < 3 * (parseFloat(e.style.lineHeight) || 24)).slice(0, 8);
            // Boxes in it that start or end where it does show where it is, when it has no sides of its own.
            const flush = inside(k).filter((e) => e.layout && e.layout.box.height >= 12 && (Math.abs(e.layout.box.x - b.x) <= 0.5 || Math.abs(right(e.layout.box) - right(b)) <= 0.5) && sideAt(e.layout.box, "left", 0, 0) !== undefined).slice(0, 3).map((e) => e.layout.box);
            cells.push({ col, box: b, sides: flush, down: [...new Set([downAt(k) ?? 0, ...leaves.map((e) => downAt(e) ?? 0), 0])].slice(0, 4), picture: leaves.length === 1 && !leaves[0].text, looks: leaves.map(lookOf).filter((x) => x.look).map((x) => ({ ...x, side: sideOf(x.ink, b) })) });
        }
        if (new Set(cells.map((c) => c.col)).size < 2)
            return undefined;
        /** The side of its column a thing goes along with. */
        function sideOf(ink, b) {
            const [a, c] = [ink.x + 2 - b.x, right(b) - right(ink) + 2];
            return Math.abs(a - c) <= 2.5 && a > 1 ? "middle" : a <= c ? "left" : "right";
        }
        const memo = new Map();
        const at = (x, dx, d) => {
            const key = `${x.ink.x},${x.ink.y},${x.ink.width},${Math.round(dx)},${d}`;
            let s = memo.get(key);
            if (s === undefined)
                memo.set(key, (s = score(x, dx, d)));
            return s;
        };
        /**
         * How many of the things in the cell are where this puts them. With `half`, a short word that starts half
         * a pixel further counts as well: drawn with other edges, but far better there than where it is now.
         */
        const found = (c, dl, dr, half) => c.looks.filter((x) => c.down.some((d) => {
            const s = at(x, x.side === "left" ? dl : x.side === "right" ? dr : (dl + dr) / 2, d);
            return s >= FITS || (half && s >= 0.8 && s - at(x, 0, d) >= 0.4);
        })).length;
        /** 1 when the cell is seen where this puts it, 0 when nothing tells, -1 when it is not there. */
        const seen = (c, dl, dr, half = false) => {
            const sides = c.down.map((d) => [sideAt(c.box, "left", dl, d), sideAt(c.box, "right", dr, d)]);
            if (sides.some((s) => s[0] && s[1]))
                return 1;
            if (sides.every((s) => s[0] === false && s[1] === false))
                return -1;
            for (const b of c.sides) {
                const [l0, r0] = [Math.abs(b.x - c.box.x) <= 0.5, Math.abs(right(b) - right(c.box)) <= 0.5];
                if (l0 && c.down.every((d) => sideAt(b, "left", dl, d) === false))
                    return -1;
                if (r0 && l0 && c.down.every((d) => sideAt(b, "right", dr, d) === false))
                    return -1;
            }
            // A picture that has another size looks like nothing on the page.
            if (c.picture && Math.abs(dl - dr) >= 2)
                return 0;
            if (!c.looks.length)
                return sides.every((s) => s.every((x) => x === false)) ? -1 : 0;
            const hit = found(c, dl, dr, half);
            return hit >= 0.7 * c.looks.length ? 1 : hit === 0 ? -1 : 0;
        };
        const fits = (ws, gap, from = 0) => {
            if (ws.some((v) => v < 4) || gap < 0)
                return false;
            const then = lefts(ws, gap).map((x) => x + from);
            const moves = cells.map((c) => ({ c, dl: then[c.col] - now[c.col], dr: then[c.col] + ws[c.col] - now[c.col] - widths[c.col] })).sort((a, b) => Math.abs(b.dl) - Math.abs(a.dl));
            let sure = 0;
            let against = 0;
            const cols = new Set();
            for (const m of moves) {
                const s = seen(m.c, m.dl, m.dr);
                if (s < 0 && ++against > 0.2 * cells.length)
                    return false;
                if (s > 0)
                    cols.add(m.c.col);
                // Seen at the new place, and not where it is now.
                if (s > 0 && Math.max(Math.abs(m.dl), Math.abs(m.dr)) >= 3 && seen(m.c, 0, 0) <= 0)
                    sure++;
            }
            return sure >= 1 && sure > against && cols.size >= Math.min(2, n - 1);
        };
        const equal = Math.max(...widths) - Math.min(...widths) <= 1;
        const steps = Array.from({ length: 200 }, (_, i) => [i + 3, -i - 3]).flat().filter((d) => Math.abs(d) < 0.45 * inner);
        const base = { confidence: "medium", basis: "estimated", region: { ...box.box } };
        if (count)
            return equal && n === kids.length ? another() ?? without() : undefined;
        /** How far each column's sides go. */
        const goes = (ws, gap) => {
            const then = lefts(ws, gap);
            return widths.flatMap((v, i) => [then[i] - now[i], then[i] + ws[i] - now[i] - v]);
        };
        /**
         * The places at which one item more (`by` 1) or less (-1) puts all the others where the design has them,
         * the likeliest first. Boxes that look alike fit with every place, so what is drawn in them decides.
         */
        function shared(by, width) {
            const left = (j) => start + j * (width + l.columnGap);
            // Its sides or most of what is in it, or a heading: the text below that can wrap at other words.
            const there = (c, dl, dr) => { const s = seen(c, dl, dr, true); return s > 0 || (s === 0 && found(c, dl, dr, true) > 0); };
            const places = Array.from({ length: by > 0 ? n + 1 : n }, (_, i) => (by > 0 ? n - i : n - 1 - i)).flatMap((k) => {
                const moves = cells.filter((c) => by > 0 || c.col !== k).map((c) => { const dl = left(c.col + (c.col >= k ? by : 0)) - now[c.col]; return { c, dl, dr: dl + width - widths[c.col] }; });
                if (!moves.every((v) => there(v.c, v.dl, v.dr)) || moves.every((v) => there(v.c, 0, 0)))
                    return [];
                return [{ k, moves, same: moves.reduce((sum, v) => sum + found(v.c, v.dl, v.dr, true), 0) }];
            }).sort((p, q) => q.same - p.same);
            return { places, sure: places.length < 2 || places[0].same > places[1].same };
        }
        function shiftsOf(moves) { return moves.flatMap((v) => [v.dl, v.dr, (v.dl + v.dr) / 2]); }
        /** One more item as wide as the others: each is found where that puts it, and something is drawn in the place that is left. */
        function another() {
            const width = (inner - l.columnGap * n) / (n + 1);
            if (width < 24 || cells.length < n)
                return undefined;
            const [first, m] = [kids[0].layout, kids[0].layout.margin];
            const { places, sure } = shared(1, width);
            for (const { k, moves } of places) {
                for (const d of cells[0].down) {
                    const spot = clipped({ x: start + k * (width + l.columnGap) + m[3], y: first.box.y + d, width: width - m[1] - m[3], height: first.box.height });
                    if (!spot || stdDev(refL, w, spot) < 6 || onlyUpright(spot))
                        continue;
                    const next = kids[k];
                    return {
                        shifts: shiftsOf(moves),
                        finding: ({ severity, follow }) => ({
                            ...base, element: box.selector, region: spot, severity, key: `missing-element|${box.selector}|`, category: "missing-element", property: undefined,
                            expected: `${n + 1} items, each about ${px(width - m[1] - m[3])} wide: one more${sure ? ` ${next ? `before ${next.selector}` : "after the last one"} (reference shows it at (${spot.x}, ${spot.y}), ${spot.width}x${spot.height}px)` : "; which of them is missing cannot be told, since they look alike"}`,
                            actual: `Missing; the ${n} items share its room, so each is ${px(widths[0] - width)} wider`,
                            suggestion: `Add the missing item to ${box.selector}${!sure ? "" : next ? ` before ${next.selector}` : " at the end"}: with it, the other items get the width and the place they have in the design.${follow}`,
                        }),
                    };
                }
            }
            return undefined;
        }
        /** One item too many: without it the others are found, wider, where the design has them. */
        function without() {
            if (n < 3 || cells.length < n)
                return undefined;
            const width = (inner - l.columnGap * (n - 2)) / (n - 1);
            const { places, sure } = shared(-1, width);
            if (!places.length)
                return undefined;
            const el = kids[places[0].k];
            const m = el.layout.margin;
            return {
                shifts: shiftsOf(places[0].moves),
                finding: ({ severity, follow }) => ({
                    ...base, element: el.selector, region: { ...el.box }, severity, key: `unexpected-element|${el.selector}|`, category: "unexpected-element", property: undefined,
                    expected: `${n - 1} items in ${box.selector}, each about ${px(width - m[1] - m[3])} wide`,
                    actual: `${n} items; ${sure ? `${el.selector} is one too many` : "one too many, and which one cannot be told, since they look alike"}, so each is ${px(width - widths[0])} narrower`,
                    suggestion: `Remove ${sure ? el.selector : "one item"} from ${box.selector}, or check why the design does not show it: without it, the other items get the width and the place they have in the design.${follow}`,
                }),
            };
        }
        const gapFinding = (gap, ws) => ({
            shifts: goes(ws, gap),
            finding: ({ severity, follow }) => ({
                ...base, element: box.selector, severity, key: `spacing|${box.selector}|gap`, category: "spacing", property: "gap",
                expected: `horizontal gap between the items ≈ ${px(gap)}`, actual: `horizontal gap between the items ${px(l.columnGap)}`,
                suggestion: `Likely column-gap: ${px(gap)} on ${box.selector}: what is in it stands in the design where that puts it. Not tried yet.${follow}`,
            }),
        });
        if (equal && l.columnGap > 0) {
            const put = (d) => l.columnGap + d >= 0 && fits(widths.map((v) => v - (d * (n - 1)) / n), l.columnGap + d);
            for (const d of steps)
                if (Math.abs(d) <= 60 && put(d)) {
                    const c = centre(d, put);
                    return gapFinding(l.columnGap + c, widths.map((v) => v - (c * (n - 1)) / n));
                }
        }
        // The gap, with one column that takes what is left. When a column without a side to be seen could as
        // well have another width, a usual gap is the simpler reading.
        if (!equal && l.columnGap > 0) {
            for (const j of widths.keys()) {
                if (grid ? widths[j] < Math.max(...widths) - 1 : !(kids[j].layout.flexGrow > 0))
                    continue;
                const put = (d) => l.columnGap + d >= 4 && l.columnGap + d <= 48 && fits(widths.map((v, i) => (i === j ? v - d * (n - 1) : v)), l.columnGap + d);
                for (const d of steps)
                    if (Math.abs(d) <= 24 && put(d)) {
                        const c = centre(d, put);
                        return gapFinding(l.columnGap + c, widths.map((v, i) => (i === j ? v - c * (n - 1) : v)));
                    }
            }
        }
        // Another side padding or width of the box around it: the columns share the difference, or one takes it.
        const growers = grid ? [] : kids.flatMap((k, i) => (k.layout.flexGrow > 0 ? [i] : []));
        const taker = (grid && equal) || (equal && growers.length === n) ? -1 : grid ? widths.indexOf(Math.max(...widths)) : growers[0];
        // An item that was measured to be wider by something else has a width of its own.
        const measured = cells.flatMap((c) => open.filter((f) => f.element === kids[cells.indexOf(c)]?.selector).map((f) => ({ col: c.col, by: widerBy(f), edge: /right edge/.test(f.expected) }))).filter((m) => Math.abs(m.by) >= 2);
        for (const first of taker >= 0 && growers.length > 1 ? [] : steps) {
            for (const [a, b] of ENDS) {
                const ends = (d) => widths.map((v, i) => (taker < 0 ? v + ((b - a) * d) / n : i === taker ? v + (b - a) * d : v));
                const put = (d) => measured.every((m) => (m.edge ? [ends(d)[m.col] - widths[m.col], lefts(ends(d), l.columnGap)[m.col] + a * d + ends(d)[m.col] - now[m.col] - widths[m.col]] : [ends(d)[m.col] - widths[m.col]]).some((v) => Math.abs(v - m.by) <= 2)) && fits(ends(d), l.columnGap, a * d);
                if (!put(first))
                    continue;
                const d = centre(first, put);
                const down = [...new Set([downAt(box) ?? 0, 0])];
                const at = insetOf(box, a * d, b * d, down) ?? (a === 0 ? insetOf(box, -d, d, down) : undefined);
                if (!at)
                    continue;
                const then = lefts(ends(d), l.columnGap);
                return { shifts: widths.flatMap((v, i) => [then[i] + a * d - now[i], then[i] + a * d + ends(d)[i] - now[i] - v]), around: inInset(at), owner: at, finding: insetFinding(at, a * d, b * d) };
            }
        }
        // The other one that changes is first of all the wide one that takes what is left: two set sizes seldom change at once.
        const givers = [...widths.keys()].reverse().sort((a, b) => (grid ? widths[b] - widths[a] : 0));
        for (const first of steps) {
            for (let k = 0; k < n; k++) {
                for (const j of givers) {
                    if (j === k || (!grid && !(kids[j].layout.flexGrow > 0)))
                        continue;
                    const put = (d) => fits(widths.map((v, i) => (i === k ? v + d : i === j ? v - d : v)), l.columnGap);
                    if (!put(first))
                        continue;
                    const d = centre(first, put);
                    // Of two columns that share the change, the narrower is the one with a size of its own.
                    const own = grid && widths[j] < widths[k] ? j : k;
                    const then = widths[own] + (own === k ? d : -d);
                    const name = grid ? box : kids[own];
                    const what = grid ? "grid-template-columns" : "width";
                    return {
                        shifts: goes(widths.map((v, i) => (i === k ? v + d : i === j ? v - d : v)), l.columnGap),
                        track: true,
                        finding: ({ severity, follow }) => ({
                            ...base, element: name.selector, region: { ...name.box }, severity, key: `size|${name.selector}|${what}`, category: "size", property: what,
                            expected: grid ? `column ${own + 1} ≈ ${px(then)} wide` : `width ≈ ${px(then - kids[own].layout.margin[1] - kids[own].layout.margin[3])}`,
                            actual: grid ? `column ${own + 1} ${px(widths[own])} wide` : `width ${px(kids[own].layout.box.width)}`,
                            suggestion: `Likely ${grid ? `column ${own + 1} of ${what}` : what} on ${name.selector}: what is beside it stands in the design where that puts it. Not tried yet.${follow}`,
                        }),
                    };
                }
            }
        }
        return undefined;
    }
    function inside(e) {
        return (kidsOf.get(e.index) ?? []).flatMap((k) => [k, ...inside(k)]);
    }
    function leavesOf(e) {
        const kids = (kidsOf.get(e.index) ?? []).filter((k) => k.layout);
        return kids.length && !e.text ? kids.flatMap(leavesOf) : [e];
    }
    /** A line of text at another side of its own box. */
    function textTry(box, down) {
        const l = box.layout;
        if (!box.text || /flex|grid|inline/.test(l.display) || l.box.height < 6)
            return undefined;
        // A line around the box or under it is not its text.
        const [top, right_, under, left] = l.border.map((b) => (b > 0 ? b + 1 : 0));
        const look = lookIn({ x: l.box.x + left, y: l.box.y + top, width: l.box.width - left - right_, height: l.box.height - top - under });
        if (!look.ink || !look.look)
            return undefined;
        const [x0, x1] = [l.box.x + l.border[3] + l.padding[3], right(l.box) - l.border[1] - l.padding[1]];
        // The ink box has two spare pixels on each side.
        const [i0, i1] = [look.ink.x + 2, right(look.ink) - 2];
        const free = x1 - x0 - (i1 - i0);
        const line = parseFloat(box.style.lineHeight) || 1.3 * parseFloat(box.style.fontSize);
        if (free < 8 || look.ink.height - 4 > 1.4 * line)
            return undefined;
        const sides = { left: x0, center: x0 + free / 2, right: x0 + free };
        const now = Object.keys(sides).find((s) => Math.abs(sides[s] - i0) <= 2.5);
        if (!now || Math.max(...down.map((d) => score(look, 0, d))) >= 0.85)
            return undefined;
        for (const side of ["left", "center", "right"]) {
            const dx = sides[side] - i0;
            // Text in the middle can begin half a pixel further on, and its letters are drawn otherwise there.
            const least = sided.get(ruleOf(box)) === `text-align ≈ ${side}` ? 0.75 : side === "center" || now === "center" ? 0.8 : FITS;
            if (side === now || Math.abs(dx) < 4 || !down.some((d) => score(look, dx, d, 2) >= least))
                continue;
            // Text around it that is not where the design has it either: the rule is on the box of both.
            const up = byIndex.get(box.parent);
            const el = up?.text && up.layout && /block|list-item/.test(up.layout.display) && open.some((f) => f.element === up.selector) ? up : box;
            return {
                shifts: [dx],
                also: el === box ? [] : open.filter((f) => f.element === el.selector && f.category === "position"),
                finding: ({ severity }) => ({
                    confidence: "medium", basis: "estimated", element: el.selector, region: { ...el.box }, severity, key: `typography|${el.selector}|text-align`, category: "typography", property: "text-align",
                    expected: `text-align ≈ ${side}`, actual: `text-align ${now}`,
                    suggestion: `Likely text-align: ${side} for ${el.selector}: its text is in the design at the ${side === "center" ? "middle" : `${side} side`} of the same box. Not tried yet. The rule can be on a parent.`,
                }),
            };
        }
        return undefined;
    }
}
