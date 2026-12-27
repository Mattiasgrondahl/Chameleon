import { coverage, union } from "./geometry.js";
// ---------- findings ----------
export function severityForPx(d) {
    if (d >= 8)
        return "high";
    if (d >= 4)
        return "medium";
    return "low";
}
export function make(category, el, property, fields) {
    const where = el?.selector ?? (fields.region ? `${fields.region.x},${fields.region.y}` : "");
    return {
        key: `${category}|${where}|${property ?? ""}`,
        category,
        element: el?.selector,
        property,
        ...fields,
    };
}
export const fmt = (n) => `${Math.round(n)}px`;
export function describeShift(dx, dy) {
    const parts = [];
    if (dx)
        parts.push(`${Math.abs(dx)}px ${dx > 0 ? "right" : "left"}`);
    if (dy)
        parts.push(`${Math.abs(dy)}px ${dy > 0 ? "down" : "up"}`);
    return parts.join(" and ");
}
/** A content finding for text that was found but differs from the reference (extra, missing or changed characters). */
export const changedTextFinding = (el, region) => make("content", el, undefined, {
    severity: "medium",
    confidence: "medium",
    basis: "estimated",
    region,
    expected: "Text as in the reference",
    actual: `"${el.text}" differs from the reference here (extra, missing or changed characters)`,
    // The pictures show that something differs there, not that it is the words.
    suggestion: `Compare the text of ${el.selector} with the reference: its characters, their weight or colour, or a line or mark beside them differ. It did not move.`,
});
const RANK = { high: 0, medium: 1, low: 2 };
/**
 * One finding per key: two passes (a container background and a located child, or two diff
 * regions over one element) can report the same thing, which would list the fix twice and count
 * it twice in the score. The first finding's place is kept; the more severe one's text wins, with
 * the highest severity and confidence, and the regions are joined.
 */
export function dedupe(findings) {
    const out = new Map();
    for (const f of findings) {
        const p = out.get(f.key);
        if (!p) {
            out.set(f.key, f);
            continue;
        }
        const merged = { ...(RANK[f.severity] < RANK[p.severity] ? f : p) };
        merged.severity = RANK[f.severity] < RANK[p.severity] ? f.severity : p.severity;
        merged.confidence = RANK[f.confidence] < RANK[p.confidence] ? f.confidence : p.confidence;
        if (p.region && f.region)
            merged.region = union([p.region, f.region]);
        out.set(f.key, merged);
    }
    return [...out.values()];
}
/**
 * A finding whose estimate, rounded, is the value the element already has ("padding top ≈ 0px"
 * against "padding top 0px") asks for no change: a clamped or rounded measurement, not a mistake.
 */
export function isNoOp(f) {
    const norm = (s) => s.replace(/≈\s*/g, "").replace(/\s+/g, " ").trim();
    // A note in brackets after the value says how it was read; it asks for nothing.
    return /≈/.test(f.expected) && norm(f.expected.replace(/\s*\([^()]*\)\s*$/, "")) === norm(f.actual);
}
/** Pixel values per side or dimension named in a finding text: "top ≈ 48px, bottom 20px" gives {top: 48, bottom: 20}. */
function namedValues(s) {
    const out = new Map();
    for (const m of s.matchAll(/\b(top|right|bottom|left|width|height)\s+(?:≈\s*)?(-?\d+(?:\.\d+)?)px/g)) {
        if (!out.has(m[1]))
            out.set(m[1], Number(m[2]));
    }
    return out;
}
/** Reference minus current per side or dimension of a padding or size finding. */
function deltasOf(f) {
    const exp = namedValues(f.expected);
    const act = namedValues(f.actual);
    const out = new Map();
    for (const [k, v] of exp) {
        const a = act.get(k);
        if (a !== undefined)
            out.set(k, v - a);
    }
    return out;
}
export const SEV_RANK = { high: 0, medium: 1, low: 2 };
/**
 * How much wider an item is by itself when another one in its row, about `lost` px wide, is missing.
 * 0 when its width does not depend on the others.
 */
function roomTaken(el, room, elements, lost) {
    const [at, own] = [room?.layout, el.layout];
    if (!room || !at || !own)
        return 0;
    const sides = (e) => (e.layout ? e.layout.margin[1] + e.layout.margin[3] : 0);
    const items = elements.filter((e) => e.parent === room.index && !/absolute|fixed/.test(e.layout?.position ?? ""));
    const freed = lost + at.columnGap + sides(el);
    if (at.display.includes("grid")) {
        // While a track is empty, the others are as wide as before. Only tracks that closed gave their room away.
        const tracks = at.gridTemplateColumns.split(" ").map(parseFloat).filter((t) => t > 0);
        return items.length === tracks.length && tracks.some((t) => Math.abs(t - el.box.width - sides(el)) <= 1) ? freed / items.length : 0;
    }
    if (!at.display.includes("flex") || at.flexDirection.startsWith("column"))
        return 0;
    const row = items.filter((e) => e.box.y < el.box.y + el.box.height && e.box.y + e.box.height > el.box.y);
    if (own.flexGrow > 0) {
        const atItsMost = own.maxWidth !== undefined && el.box.width >= own.maxWidth - 1;
        return atItsMost ? 0 : (freed * own.flexGrow) / Math.max(1, row.reduce((sum, e) => sum + (e.layout?.flexGrow ?? 0), 0));
    }
    // Squeezed: with the missing one back, the row would not fit, and each item gives a part of what lacks.
    const has = room.box.width - at.padding[1] - at.padding[3] - at.border[1] - at.border[3];
    const lacks = row.reduce((sum, e) => sum + e.box.width + sides(e), 0) + (row.length - 1) * at.columnGap + freed - has;
    if (at.flexWrap !== "nowrap" || lacks <= 1)
        return 0;
    const gives = row.reduce((sum, e) => sum + e.box.width * (e.layout?.flexShrink ?? 0), 0) + lost;
    return (lacks * el.box.width * own.flexShrink) / gives;
}
/**
 * A bigger font, a changed gap or a missing list item inside a container changes the container's
 * size or the space around its content too. Those container findings are measured with high
 * confidence (a clean box edge), so they outrank the cause and ask for the wrong fix (a fixed
 * height, less padding). A size, padding or row-spacing finding is kept at low severity, pointing
 * at the cause, when a cause finding inside it (or, for a gap, on its parent) accounts for its
 * delta within a few pixels. A delta the cause cannot explain keeps its severity.
 */
export function demoteContainerEffects(findings, elements) {
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const isUnder = (e, anc) => {
        let p = byIndex.get(e.parent);
        while (p) {
            if (p.index === anc.index)
                return true;
            p = byIndex.get(p.parent);
        }
        return false;
    };
    const strong = (f) => f.severity !== "low" && f.confidence !== "low" && !/^Probably a side effect/.test(f.suggestion);
    /** Height the reference gives a cause element, minus its height here; undefined when unknown. */
    const verticalDelta = (c, ce) => {
        if (c.category === "typography" && c.property === "font-size") {
            const s = /matches the reference at (\d+(?:\.\d+)?)x/.exec(c.expected);
            return s ? ce.box.height * (Number(s[1]) - 1) : undefined;
        }
        if ((c.category === "missing-element" || c.category === "unexpected-element") && c.region) {
            const hgt = /about (\d+)x(\d+)px/.exec(c.expected)?.[2];
            const size = hgt ? Number(hgt) : c.region.height;
            return c.category === "missing-element" ? size : -size;
        }
        // Rows that are each taller or shorter: the step times the number of rows.
        if (c.category === "spacing" && c.property === "row-spacing") {
            const step = /about (\d+)px (taller|shorter)/.exec(c.expected);
            const range = /from (-?\d+)px to (-?\d+)px/.exec(c.actual);
            if (!step || !range || Number(step[1]) === 0)
                return undefined;
            const rows = Math.round(Math.abs(Number(range[2]) - Number(range[1])) / Number(step[1])) + 1;
            return (step[2] === "taller" ? 1 : -1) * Number(step[1]) * rows;
        }
        // A leaf (a form control, a button) that is taller or shorter in the reference.
        if (ce.isLeaf && (c.category === "size" || (c.category === "spacing" && c.property === "padding"))) {
            const d = deltasOf(c);
            if (c.category === "size")
                return d.get("height");
            const v = (d.get("top") ?? 0) + (d.get("bottom") ?? 0);
            return v !== 0 ? v : undefined;
        }
        return undefined;
    };
    const near = (d, want) => Math.sign(d) === Math.sign(want) && Math.abs(d - want) <= Math.max(3, 0.35 * Math.abs(d));
    const causes = findings.filter((f) => strong(f) &&
        f.element !== undefined &&
        (f.category === "typography" ||
            f.category === "missing-element" ||
            f.category === "unexpected-element" ||
            (f.category === "spacing" && (f.property === "gap" || f.property === "row-spacing")) ||
            ((f.category === "size" || (f.category === "spacing" && f.property === "padding")) && bySelector.get(f.element)?.isLeaf === true)));
    if (causes.length === 0)
        return findings;
    // Items of a row that lacks one in this page have its room to share, so each is wider here.
    const short = new Map(causes.filter((c) => c.category === "missing-element").map((c) => [bySelector.get(c.element)?.index, c]));
    /** The element a finding is on; a row-spacing finding names its rows by their shared selector, so any row stands for it. */
    const elementOf = (f) => {
        const sel = f.element;
        return bySelector.get(sel) ?? (f.property === "row-spacing" ? elements.find((e) => e.selector.startsWith(`${sel}:`) || e.selector.endsWith(` > ${sel}`)) : undefined);
    };
    return findings.map((f) => {
        if (f.severity === "low" || !f.element)
            return f;
        const isSize = f.category === "size";
        const isPad = f.category === "spacing" && f.property === "padding";
        const isRows = f.category === "spacing" && f.property === "row-spacing";
        if (!isSize && !isPad && !isRows)
            return f;
        // A row-spacing finding names the rows by their shared selector ("article.post"): any row stands for the list.
        const base = f.element;
        const el = bySelector.get(f.element) ??
            (isRows ? elements.find((e) => e.selector.startsWith(`${base}:`) || e.selector.endsWith(` > ${base}`)) : undefined);
        if (!el)
            return f;
        const lack = isSize && f.property === "width" ? short.get(el.parent) : undefined;
        const wider = lack ? -(deltasOf(f).get("width") ?? 0) : 0;
        const taken = lack && wider > 0 ? roomTaken(el, byIndex.get(el.parent), elements, lack.region?.width ?? 0) : 0;
        // The place of the missing one is an estimate, so its share is one as well.
        if (lack && taken > 0 && Math.abs(wider - taken) <= Math.max(8, taken / 4)) {
            return { ...f, severity: "low", suggestion: `Probably a side effect of the missing element in ${lack.element}. ${f.suggestion}` };
        }
        let cause;
        // An item of a row whose gap changed: its width follows from the gap.
        const parent = byIndex.get(el.parent);
        const gap = parent ? causes.find((c) => c.category === "spacing" && c.property === "gap" && c.element === parent.selector) : undefined;
        if (gap && !isRows) {
            const d = deltasOf(f);
            const each = /each item about (\d+)px (narrower|wider)/.exec(gap.expected);
            const want = each ? (each[2] === "narrower" ? -1 : 1) * Number(each[1]) : undefined;
            const horizontal = [...d.keys()].every((k) => k === "width" || k === "left" || k === "right");
            if (d.size > 0 && horizontal) {
                const w = d.get("width");
                if (w === undefined || want === undefined || Math.abs(w - want) <= 3)
                    cause = gap;
            }
        }
        if (!cause) {
            // The causes inside this container (for a row spacing, inside any row of the same list).
            const scope = isRows ? byIndex.get(el.parent) : el;
            if (!scope)
                return f;
            const inside = causes
                .filter((c) => c.property !== "gap")
                .map((c) => ({ c, ce: elementOf(c) }))
                .filter((x) => x.ce !== undefined && x.ce.index !== el.index && isUnder(x.ce, scope));
            if (inside.length === 0)
                return f;
            let want;
            if (isRows) {
                // One row's worth: the change of a single cause element.
                const ds = inside.map((x) => verticalDelta(x.c, x.ce)).filter((v) => v !== undefined);
                const step = /about (\d+)px (taller|shorter)/.exec(f.expected);
                if (ds.length > 0 && step) {
                    const d = (step[2] === "taller" ? 1 : -1) * Number(step[1]);
                    if (ds.some((v) => near(d, v)))
                        cause = inside[0].c;
                }
                want = undefined;
            }
            else {
                // A leaf's width-only size finding says nothing about height; another unknown change might.
                const ds = inside
                    .map((x) => ({ v: verticalDelta(x.c, x.ce), leaf: x.c.category === "size" || x.c.category === "spacing" }))
                    .filter((x) => !(x.leaf && x.v === undefined))
                    .map((x) => x.v);
                if (ds.length === 0 || ds.some((v) => v === undefined))
                    return f;
                want = ds.reduce((s, v) => s + v, 0);
                const d = deltasOf(f);
                const vertical = [...d.keys()].every((k) => k === "height" || k === "top" || k === "bottom");
                if (d.size === 0 || !vertical)
                    return f;
                const total = isSize ? d.get("height") : [...d.values()].reduce((s, v) => s + v, 0);
                // A font size is set by a shared rule: the labels that got a finding stand for the others
                // like them (some were not located), and a fixed line height or row height takes up part
                // of the change. So text causes explain a height change of the same sign up to what every
                // text in the box could add, not only their own sum.
                const textOnly = inside.every((x) => x.c.category === "typography");
                const perText = Math.max(...ds.map((v) => Math.abs(v)));
                const texts = elements.filter((e) => e.isLeaf && e.text && isUnder(e, el)).length;
                const within = textOnly && Math.sign(total) === Math.sign(want) && Math.abs(total) <= perText * texts + 3;
                if (near(total, want) || within)
                    cause = [...inside].sort((a, b) => SEV_RANK[a.c.severity] - SEV_RANK[b.c.severity])[0].c;
            }
        }
        if (!cause)
            return f;
        return {
            ...f,
            severity: "low",
            confidence: "low",
            suggestion: `Probably a side effect of the ${cause.category} finding on ${cause.element}. Fix that first, then re-inspect. If it remains: ${f.suggestion}`,
        };
    });
}
/** Reference minus current of a position finding's top-left corner. */
function shiftOf(f) {
    const point = (s) => /top-left\s+(?:≈\s*)?\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)/.exec(s);
    const e = point(f.expected);
    const a = point(f.actual);
    return e && a ? { dx: Number(e[1]) - Number(a[1]), dy: Number(e[2]) - Number(a[2]) } : undefined;
}
/**
 * A box that is wider or narrower in the reference moves its own edges: a centred box (margin
 * auto) moves both, a box aligned right moves its left edge, and content aligned to an edge or
 * centred inside the box moves with it. Without this, one wrong max-width reads as the box and
 * every right-aligned label in it moving. A position finding on the box (when it is such a move)
 * or inside it whose horizontal shift is exactly one of those edge moves is kept at low severity,
 * pointing at the width. Shifts that match no edge, or that are vertical as well, keep their
 * severity: they are not explained by the width.
 */
export function demoteEdgeFollowers(findings, elements) {
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const within = (e, anc) => {
        for (let p = e; p; p = byIndex.get(p.parent))
            if (p.index === anc.index)
                return true;
        return false;
    };
    const strong = (f) => f.severity !== "low" && f.confidence !== "low" && !/^Probably a side effect/.test(f.suggestion);
    const owners = findings
        .filter((f) => strong(f) && f.category === "size" && f.element !== undefined && bySelector.has(f.element))
        .map((w) => {
        const dw = deltasOf(w).get("width");
        if (dw === undefined || Math.abs(dw) < 2)
            return undefined;
        const box = bySelector.get(w.element);
        const own = findings.find((f) => f.category === "position" && f.element === w.element);
        const s = own ? shiftOf(own) : undefined;
        const left = s && Math.abs(s.dy) <= 1 ? s.dx : undefined;
        // The box's own move follows from its width only when it is the move of a centred or a
        // right-aligned box of that width.
        const ownFollows = left !== undefined && (Math.abs(left + dw / 2) <= 1 || Math.abs(left + dw) <= 1);
        // Without a move of its own the box may be aligned left, centred or aligned right.
        const lefts = left !== undefined ? [left] : [0, -dw / 2, -dw];
        return { w, box, dw, edges: lefts.flatMap((l) => [l, l + dw, l + dw / 2]), ownFollows };
    })
        .filter((o) => o !== undefined);
    if (owners.length === 0)
        return findings;
    const follower = (f, el) => {
        if (f.category === "spacing" && f.property === "gap") {
            // Item offsets that start at the box's own moved edge come from its width (tracks that share
            // it), not from the gap: a changed gap leaves the first item in place.
            const first = /from (-?\d+(?:\.\d+)?)px to/.exec(f.actual);
            return first && Math.abs(Number(first[1])) >= 2
                ? owners.find((o) => o.box.index === el.index && o.edges.some((e) => e !== 0 && Math.abs(Number(first[1]) - e) <= 1))
                : undefined;
        }
        if (f.category === "content") {
            // Text of several lines in a box that is wider or narrower wraps at other words. One line
            // does not wrap: a changed word inside a resized button stays a finding.
            const line = parseFloat(el.style.lineHeight) || 1.2 * parseFloat(el.style.fontSize) || 0;
            if (!line || el.box.height < 1.5 * line)
                return undefined;
            // Inside the box, or inside a box beside it in the same row that takes up the rest.
            const beside = (o) => elements.some((s) => s.parent === o.box.parent && s.index !== o.box.index && within(el, s) &&
                s.box.y < o.box.box.y + o.box.box.height && o.box.box.y < s.box.y + s.box.height);
            return owners.find((o) => (within(el, o.box) && el.index !== o.box.index) || beside(o));
        }
        if (f.category === "position") {
            const s = shiftOf(f);
            if (!s || Math.abs(s.dy) > 1 || s.dx === 0)
                return undefined;
            return owners.find((o) => (el.index === o.box.index ? o.ownFollows : within(el, o.box)) && o.edges.some((e) => e !== 0 && Math.abs(s.dx - e) <= 1));
        }
        const mine = owners.find((o) => o.w === f);
        if (!mine)
            return undefined;
        // A box inside a wider or narrower box that changed the same way, by no more: it fills the
        // outer box, or shares its width with siblings (grid tracks, flex items).
        const outer = owners.find((o) => o !== mine && o.box.index !== el.index && within(el, o.box) && Math.sign(o.dw) === Math.sign(mine.dw) && Math.abs(mine.dw) <= Math.abs(o.dw) + 2);
        if (outer)
            return outer;
        // Two boxes side by side, one wider and one narrower by the same amount: the row kept its
        // width, so one of them owns the change and the other takes up the rest. The narrower box
        // (a sidebar or a fixed column beside fluid content) is taken as the owner.
        return owners.find((o) => o !== mine && o.box.parent === el.parent && Math.abs(o.dw + mine.dw) <= 2 && o.box.box.width < el.box.width && !within(o.box, el));
    };
    return findings.map((f) => {
        if (!["position", "size", "content", "spacing"].includes(f.category) || f.severity === "low" || !f.element)
            return f;
        const el = bySelector.get(f.element);
        const owner = el && follower(f, el);
        if (!owner)
            return f;
        return {
            ...f,
            severity: "low",
            confidence: "low",
            suggestion: `Probably a side effect of the size finding on ${owner.w.element}. Fix that first, then re-inspect. If it remains: ${f.suggestion}`,
        };
    });
}
/** True when at least half of `r` lies inside the regions of the given findings (overlaps counted once). */
export function coveredBy(findings, r) {
    return coverage(r, findings.flatMap((f) => (f.region ? [f.region] : []))) >= 0.5;
}
