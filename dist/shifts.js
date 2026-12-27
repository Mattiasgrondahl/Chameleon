// Everything below a wrong space sits too high or too low by the same amount, and each of those
// elements is then reported as moved. This reads the page from top to bottom, as the browser stacked
// it, and notes where the distance to the design changes: only there is something wrong. What follows
// moved with it. The page's own layout says which margin, padding, gap or height makes up that space.
import { area, overlap } from "./analyze/geometry.js";
import { parseCssColor } from "./analyze/pixels.js";
import { bottom, right } from "./checks/verdict.js";
/** A step up to this many px is measuring noise. */
const TOL = 2;
/** What the value is in the design if it alone makes the step. */
const wanted = (p, step) => p.value + (p.against ? -step : p.both && !p.once ? step / 2 : step);
/** Its height is not that of its text: it has one of its own, and padding does not change it. */
export function ownHeight(e) {
    const l = e.layout;
    if (!l || !e.isLeaf)
        return false;
    const control = /^(input|select|textarea)$/.test(e.tag);
    if (!e.text && !control)
        return true;
    const room = l.box.height - l.border[0] - l.border[2] - l.padding[0] - l.padding[2];
    const set = parseFloat(e.style.lineHeight);
    const line = set > 0 ? set : 1.17 * parseFloat(e.style.fontSize);
    if (!(line > 0))
        return false;
    const lines = control ? 1 : Math.max(1, Math.round(room / line));
    return Math.abs(room - lines * line) > (set > 0 ? 1.5 : 3);
}
/** How much more padding above and below, or height, a finding says that the design has. */
function change(f) {
    const of = (side) => {
        const [then, now] = [f.expected, f.actual].map((t) => new RegExp(`${side}(?: ≈)? (-?[\\d.]+)px`).exec(t)?.[1]);
        return then === undefined || now === undefined ? 0 : Number(then) - Number(now);
    };
    if (f.property === "height")
        return { top: 0, bottom: of("height") };
    return f.property === "padding" ? { top: of("top"), bottom: of("bottom") } : undefined;
}
const RANK = { high: 0, medium: 1, low: 2 };
const px = (n) => `${Math.round(n)}px`;
/** The last part of a selector without its place: what like elements share. */
const ruleOf = (e) => (e.selector.split(" > ").pop() ?? "").replace(/:nth-of-type\(\d+\)/g, "");
const inFlow = (e) => !!e.layout && e.layout.position !== "absolute" && e.layout.position !== "fixed" && !e.layout.transformed;
const boxOf = (e) => e.layout?.box ?? e.box;
export function verticalCauses(elements, geo, places, big, ends = () => false, blamed = [], drawn = () => undefined) {
    const none = { made: [], same: new Map(), follows: new Map(), shiftAt: new Map(), touches: new Map() };
    if (!elements.some((e) => e.layout))
        return none;
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const kidsOf = new Map();
    for (const e of elements)
        kidsOf.set(e.parent, [...(kidsOf.get(e.parent) ?? []), e]);
    /** From the element up to the outermost one. */
    const chain = (e) => {
        const out = [];
        for (let p = e; p; p = byIndex.get(p.parent))
            out.push(p);
        return out;
    };
    // An element that has a finding about its own text or size is no measure for the space around it.
    const changed = new Map();
    for (const f of big) {
        const e = bySelector.get(f.element ?? "");
        if (e && (f.category === "typography" || f.category === "content" || (f.category === "size" && e.isLeaf)))
            changed.set(e.index, [...(changed.get(e.index) ?? []), f]);
    }
    /** Places that go against everything around them: another element was taken for this one. */
    const wrong = new Set();
    const edges = (e) => {
        if (wrong.has(e.index))
            return undefined;
        const g = geo.get(e.index);
        const b = places.boxes.get(e.index);
        const box = g && !g.inferred && !g.match?.ambiguous ? { now: g.now, then: g.then } : b;
        if (!box)
            return undefined;
        const top = Math.round(box.then.y - box.now.y);
        const high = box.then.height - box.now.height;
        return { top, bottom: top + (Math.abs(high) < 2.5 ? 0 : Math.round(high)) };
    };
    const ink = (e) => (changed.has(e.index) || wrong.has(e.index) ? undefined : places.moved.get(e.index)?.dy);
    const flowKids = (e) => (kidsOf.get(e?.index ?? -1) ?? []).filter(inFlow);
    /** The space under a box: its own margin, or that of the last thing in it when nothing keeps the two apart. */
    const marginBelow = (e) => {
        const l = e.layout;
        const last = l.display === "block" && !l.padding[2] && !l.border[2] ? flowKids(e).at(-1) : undefined;
        return last && last.layout.display !== "inline" && bottom(boxOf(last)) >= bottom(l.box) - 1 ? Math.max(l.margin[2], marginBelow(last)) : l.margin[2];
    };
    /** Items that stand side by side share a line. */
    const linesOf = (kids) => {
        const lines = [];
        for (const k of [...kids].sort((a, b) => boxOf(a).y - boxOf(b).y || a.index - b.index)) {
            const last = lines[lines.length - 1];
            // Pulled up over the one before it, it still comes after it.
            const pulled = last?.some((o) => (k.layout.margin[0] < 0 || o.layout.margin[2] < 0) && boxOf(k).x < right(boxOf(o)) - 1 && right(boxOf(k)) > boxOf(o).x + 1);
            if (last && !pulled && boxOf(k).y < Math.max(...last.map((o) => bottom(boxOf(o)))) - 1)
                last.push(k);
            else
                lines.push([k]);
        }
        return lines;
    };
    /** Where the element's first known place went, if everything that starts it agrees. */
    const entries = new Map();
    function entry(e) {
        if (entries.has(e.index))
            return entries.get(e.index);
        const hard = edges(e);
        const own = ink(e);
        let out;
        if (hard)
            out = { shift: hard.top, at: { el: e, side: "top" } };
        else if (own !== undefined)
            out = { shift: own, at: { el: e, side: "ink" } };
        else if (!changed.has(e.index))
            for (const line of linesOf(flowKids(e)))
                if ((out = entryOf(line)) || line.some((k) => hidden(k)))
                    break;
        entries.set(e.index, out);
        return out;
    }
    function entryOf(line) {
        const all = line.map(entry).filter((x) => x !== undefined);
        if (all.some((x) => x === "mixed"))
            return "mixed";
        const known = all;
        if (!known.length)
            return undefined;
        return known.every((k) => Math.abs(k.shift - known[0].shift) <= 1) ? known[0] : "mixed";
    }
    /** Something is drawn here whose place is not known. */
    const hidden = (e) => changed.has(e.index) || (e.isLeaf && !places.moved.has(e.index) && !edges(e));
    let slots = [];
    /** The steps that led to each element's top, and to its lower edge. */
    const before = new Map();
    const after_ = new Map();
    const shiftAt = new Map();
    let odd;
    const arrive = (f, to, shift) => {
        const slot = { from: f.last, to, step: shift - f.shift, at: f.shift, between: f.unknown, passed: [to.el] };
        // From the top of a box to its end, with nothing but text in it.
        if (f.last?.el === to.el && to.side === "bottom" && to.el.isLeaf && Math.abs(slot.step) >= TOL) {
            const text = places.texts?.get(to.el.index) ?? places.moved.get(to.el.index)?.dy;
            if (ownHeight(to.el))
                slot.height = to.el;
            else if (to.el.text && text !== undefined) {
                const moved = text - f.shift;
                slot.side = Math.abs(moved) <= 1 ? "bottom" : Math.abs(moved - slot.step) <= 1 ? "top" : Math.abs(moved - slot.step / 2) <= 1 ? "both" : undefined;
            }
        }
        slots.push(slot);
        const real = Math.abs(slot.step) >= TOL;
        const last = f.steps[f.steps.length - 1];
        // Off, and right back again: what lies between is misread, or moved by itself.
        if (real) {
            let sum = slot.step;
            for (let i = f.steps.length - 1; i >= 0 && i >= f.steps.length - 3 && !odd; i--) {
                const s = f.steps[i];
                if (s.between.length || slot.between.length || s.height || s.extra || s.to.el === to.el)
                    break;
                sum += s.step;
                // Several things that moved alike did move.
                const passed = f.steps.slice(i).flatMap((x) => x.passed);
                if (Math.abs(sum) <= 1 && passed.length <= 2 * (f.steps.length - i))
                    odd = passed;
            }
        }
        if (!real)
            last?.passed.push(to.el);
        const steps = real ? [...f.steps, slot] : f.steps;
        return { shift, last: to, unknown: [], steps };
    };
    function walk(e, f0, next) {
        let f = f0;
        const hard = edges(e);
        const own = ink(e);
        if (hard)
            f = arrive(f, { el: e, side: "top" }, hard.top);
        before.set(e.index, f.steps);
        shiftAt.set(e.index, f.shift);
        const kids = flowKids(e);
        const middle = own !== undefined && !hard ? inMiddle(e, own, f, next) : undefined;
        if (middle)
            f = middle;
        else if (own !== undefined && !hard) {
            f = arrive(f, { el: e, side: "ink" }, own);
            before.set(e.index, f.steps);
            shiftAt.set(e.index, f.shift);
        }
        else if (hidden(e))
            f = { ...f, unknown: [...f.unknown, e] };
        else {
            const lines = linesOf(kids);
            lines.forEach((line, i) => {
                const following = lines.slice(i + 1).map(entryOf).find((x) => x !== undefined);
                const past = extraLine(line, lines[i + 1], f);
                if (past)
                    return void (f = past);
                f = walkLine(e, line, f, following && following !== "mixed" ? following.shift : i === lines.length - 1 ? (hard?.bottom ?? next) : undefined);
            });
        }
        if (hard)
            f = arrive(f, { el: e, side: "bottom" }, hard.bottom);
        after_.set(e.index, f.steps);
        return f;
    }
    /** The next line starts in the design where this one does here, and what is in this one is not there. */
    function extraLine(line, after, f) {
        const e = line[0];
        const next = after && entryOf(after);
        if (!after || !next || next === "mixed" || !(mostlyLost(e) || big.some((f) => f.category === "unexpected-element" && f.element === e.selector)))
            return undefined;
        const pitch = Math.min(...after.map((k) => boxOf(k).y)) - Math.min(...line.map((k) => boxOf(k).y));
        const own = entryOf(line);
        if (pitch < 8 || Math.abs(next.shift - f.shift + pitch) > 1.5 || (own && own !== "mixed" && Math.abs(own.shift - f.shift) <= 1))
            return undefined;
        const slot = { from: f.last, to: { el: e, side: "bottom" }, step: -pitch, at: f.shift, between: [], extra: e, passed: [] };
        slots.push(slot);
        const steps = [...f.steps, slot];
        for (const d of line.flatMap((k) => [k, ...inside(k)])) {
            before.set(d.index, steps);
            after_.set(d.index, steps);
            shiftAt.set(d.index, f.shift);
        }
        return { shift: f.shift - pitch, last: slot.to, unknown: [], steps };
    }
    /** Most of what is drawn in it was not found. */
    function mostlyLost(e) {
        const drawn = [e, ...inside(e)].filter((d) => places.lost.has(d.index) || places.moved.has(d.index));
        return drawn.filter((d) => places.lost.has(d.index)).length > 0.5 * drawn.length;
    }
    /** Text in the middle of a bar of its own height moved by half of what the bar grew. */
    function inMiddle(e, shift, f, next) {
        const grew = next !== undefined ? next - f.shift : 0;
        const l = e.layout;
        const room = l ? l.box.height - l.border[0] - l.border[2] - l.padding[0] - l.padding[2] : 0;
        const held = !!l && ((/flex|grid/.test(l.display) && l.alignItems === "center") || Math.abs(parseFloat(e.style.lineHeight) - room) <= 1);
        if (!held || !ownHeight(e) || Math.abs(grew) < 2 * TOL || Math.abs(shift - f.shift - grew / 2) > 1)
            return undefined;
        const slot = { from: f.last, to: { el: e, side: "bottom" }, step: grew, at: f.shift, between: [], height: e, passed: [e] };
        slots.push(slot);
        return { shift: f.shift + grew, last: slot.to, unknown: [], steps: [...f.steps, slot] };
    }
    /** A row with as much padding above as below, in a list of rows like it. */
    function evenly(e) {
        const l = e.layout;
        return !!l && l.padding[0] > 0 && Math.abs(l.padding[0] - l.padding[2]) <= 1 && flowKids(byIndex.get(e.parent)).some((k) => k !== e && ruleOf(k) === ruleOf(e));
    }
    /** What stands in the middle of its box moved by half of what the box grew. */
    function centred(box, line, f, shift, next, resized) {
        const grew = next !== undefined ? next - f.shift : 0;
        if (box?.layout?.alignItems !== "center" || Math.abs(grew) < TOL || Math.abs(shift - f.shift - grew / 2) > 1)
            return undefined;
        // One of several rows with the same padding above and below: each of them moves its content like this.
        if (!resized.length && !f.unknown.length && evenly(box))
            return undefined;
        const slot = { from: f.last, to: { el: box, side: "bottom" }, step: grew, at: f.shift, between: [...f.unknown, ...resized], height: box, passed: [box] };
        slots.push(slot);
        const steps = [...f.steps, slot];
        for (const d of line.flatMap((k) => [k, ...inside(k)])) {
            before.set(d.index, steps);
            after_.set(d.index, steps);
            shiftAt.set(d.index, shift);
        }
        return { shift: f.shift + grew, last: { el: box, side: "bottom" }, unknown: [], steps };
    }
    function walkLine(box, line, f0, next) {
        if (line.length === 1) {
            const at = entry(line[0]);
            // One element that is off while all after it is not moved by itself (position, transform).
            if (at && at !== "mixed" && next !== undefined && Math.abs(at.shift - f0.shift) >= TOL && Math.abs(next - f0.shift) <= 1 && line[0].isLeaf)
                return f0;
            return (at && at !== "mixed" && centred(box, line, f0, at.shift, next, [])) || walk(line[0], f0, next);
        }
        let f = f0;
        // All goes on as before after this line, so what differs in it is misread.
        if (next !== undefined && Math.abs(next - f.shift) <= 1) {
            const off = line.filter((k) => { const at = entry(k); return k.isLeaf && at && at !== "mixed" && Math.abs(at.shift - f.shift) >= TOL; });
            if (off.length)
                odd ??= off;
        }
        const start = entryOf(line);
        const align = box?.layout?.alignItems ?? "normal";
        const resized = line.flatMap((k) => [k, ...inside(k)]).filter((k) => hidden(k) || (edges(k) && Math.abs(edges(k).bottom - edges(k).top) >= TOL));
        // Beside an item of another height, those in the middle of the line sit lower by half of that.
        if (align === "center" && start === "mixed" && resized.length) {
            const own = Math.max(0, ...resized.map((k) => (edges(k) ? Math.abs(edges(k).bottom - edges(k).top) : 0)));
            const grew = next !== undefined ? next - f.shift : own * Math.sign(resized.map((k) => (edges(k) ? edges(k).bottom - edges(k).top : 0)).find((v) => Math.abs(v) === own) ?? 1);
            const middle = line.filter((k) => { const at = entry(k); return at && at !== "mixed" && Math.abs(grew) >= TOL && Math.abs(at.shift - f.shift - grew / 2) <= 1; });
            if (middle.length) {
                const slot = { from: f.last, to: { el: middle[0], side: "ink" }, step: grew, at: f.shift, between: resized, height: box, passed: [] };
                slots.push(slot);
                const steps = [...f.steps, slot];
                for (const d of line.flatMap((k) => [k, ...inside(k)])) {
                    before.set(d.index, steps);
                    after_.set(d.index, steps);
                    shiftAt.set(d.index, middle.some((k) => k === d || inside(k).includes(d)) ? f.shift + grew / 2 : f.shift);
                }
                return { shift: f.shift + grew, last: { el: middle[0], side: "ink" }, unknown: [], steps };
            }
        }
        if (start && start !== "mixed" && Math.abs(start.shift - f.shift) >= TOL) {
            // Items in the middle of a line that grew sit lower by half of it: the line is what changed.
            const grown = centred(box, line, f, start.shift, next, resized);
            if (grown)
                return grown;
            f = arrive(f, start.at, start.shift);
        }
        const out = line.map((k) => ({ k, f: walk(k, f) }));
        // The line is as high as its lowest item.
        const low = Math.max(...line.map((k) => bottom(boxOf(k))));
        const lowest = out.filter((o) => bottom(boxOf(o.k)) >= low - 1);
        const sure = lowest.filter((o) => !o.f.unknown.length || o.f.last !== f.last);
        const best = (sure.length ? sure : lowest).sort((a, b) => Math.abs(b.f.shift - f.shift) - Math.abs(a.f.shift - f.shift))[0].f;
        const unknown = [...new Set(out.flatMap((o) => o.f.unknown))];
        // In the design the line can end at another item: what follows moved by how far that end is from this one.
        const end = (o) => bottom(boxOf(o.k)) + o.f.shift;
        const deepest = out.filter((o) => !o.f.unknown.length).sort((a, b) => end(b) - end(a))[0];
        if (deepest && end(deepest) >= low + best.shift + TOL)
            return { ...(end(deepest) > low && !lowest.includes(deepest) ? deepest.f : best), shift: end(deepest) - low, unknown };
        return { ...best, unknown };
    }
    const inside = (e) => (kidsOf.get(e.index) ?? []).flatMap((k) => [k, ...inside(k)]);
    const top = linesOf(flowKids(undefined));
    for (let round = 0; round < 6; round++) {
        slots = [];
        odd = undefined;
        entries.clear();
        let flow = { shift: 0, unknown: [], steps: [] };
        top.forEach((line, i) => {
            const following = top.slice(i + 1).map(entryOf).find((x) => x !== undefined);
            flow = walkLine(undefined, line, flow, following && following !== "mixed" ? following.shift : undefined);
        });
        // Read again without the odd ones.
        const drop = odd;
        if (!drop)
            break;
        for (const e of drop)
            wrong.add(e.index);
    }
    const steps = slots.filter((s) => Math.abs(s.step) >= TOL);
    if (!steps.length)
        return { ...none, shiftAt };
    const made = [];
    /** The box of an element in the design, as far as it is known. */
    const inDesign = (e) => {
        const b = boxOf(e);
        const at = edges(e);
        if (at)
            return { ...b, y: b.y + at.top, height: b.height + at.bottom - at.top };
        const dy = ink(e);
        return dy === undefined ? undefined : { ...b, y: b.y + dy };
    };
    /** Where the design has more space because it draws something there that the page does not have: no margin is wrong then. */
    const lostIn = (s) => {
        if (s.step < 8 || s.between.length || s.height || s.extra || s.side)
            return undefined;
        // As much less space elsewhere: it changed places.
        if (steps.some((o) => o !== s && Math.abs(o.step + s.step) <= 2))
            return undefined;
        const [up, down] = [s.from ? chain(s.from.el) : [], chain(s.to.el)];
        const holder = up.find((e) => down.includes(e));
        const near = [s.from?.el, s.to.el].filter((e) => !!e && e !== holder).map((e) => chain(e).find((x) => x.parent === (holder?.index ?? -1)) ?? e);
        const span = (list) => [Math.min(...list.map((e) => boxOf(e).x)), Math.max(...list.map((e) => right(boxOf(e))))];
        const l = holder?.layout;
        // Of several columns only the one with the space in it. The page's own ground shows in round corners.
        const [x0, x1] = !s.from ? [0, Infinity] : near.length ? span(near) : [0, 0];
        const columns = !holder || flowKids(holder).some((k) => near.length > 0 && !near.includes(k) && (boxOf(k).x >= x1 - 1 || right(boxOf(k)) <= x0 + 1));
        const round = Math.min(16, parseFloat(holder?.style.borderTopLeftRadius ?? "") || 0);
        const [left, end] = columns || !holder ? [x0, x1] : [boxOf(holder).x + (l?.border[3] ?? 0) + round, right(boxOf(holder)) - (l?.border[1] ?? 0) - round];
        const y0 = !s.from ? 0 : s.from.side === "top" ? boxOf(s.from.el).y + (s.from.el.layout?.border[0] ?? 0) : bottom(boxOf(s.from.el));
        const y1 = s.to.side === "bottom" ? bottom(boxOf(s.to.el)) - (s.to.el.layout?.border[2] ?? 0) : boxOf(s.to.el).y;
        const now = { x: left, y: y0, width: end - left, height: y1 - y0 };
        const region = drawn({ ...now, y: y0 + s.at, height: now.height + s.step }, now);
        if (!region)
            return undefined;
        // Something of the page stands there in the design: it is only in another place, or higher.
        const there = elements.some((e) => {
            const at = up.includes(e) || down.includes(e) ? undefined : inDesign(e);
            return !!at && overlap(at, region) >= 0.3 * Math.min(area(at), area(region));
        });
        // A picture that ends right where this starts is itself higher.
        const more = [s.from?.el, s.to.el].some((e) => {
            const at = e?.isLeaf && !e.text ? inDesign(e) : undefined;
            return !!at && (Math.abs(bottom(boxOf(e)) + (e === s.from?.el ? s.at : s.at + s.step) - region.y) <= 1.5 || Math.abs(at.y - bottom(region)) <= 1.5);
        });
        if (there || more)
            return undefined;
        const told = big.find((f) => f.category === "missing-element" && !!f.region && overlap(f.region, region) > 0);
        if (told)
            return { holder, finding: told };
        const where = s.from && s.from.el !== holder ? `, below ${s.from.el.selector}` : s.to.el !== holder ? `, above ${s.to.el.selector}` : "";
        const element = (holder ?? s.from?.el ?? s.to.el).selector;
        return {
            holder,
            finding: {
                key: `missing-element|${element}|${where}`, category: "missing-element", severity: "high", confidence: "medium", basis: "estimated", element, region,
                expected: `A ${region.width}x${region.height}px block at (${region.x}, ${region.y}) in the design${where}`, actual: `Missing; what comes after it sits ${px(s.step)} higher`,
                suggestion: `Add what the design shows there${where}${holder ? ` in ${holder.selector}` : ""}. What comes after it is too high only because of it, so change no margin or padding for that.`,
            },
        };
    };
    const lostFrom = new Map();
    /** The layout values that make up a space, and the box around both of its ends. */
    function partsOf(s) {
        const { parts, box } = valuesOf(s);
        return { parts: parts.map((p) => (p.property === "height" ? { ...p, el: barOf(p.el) } : p)), box };
    }
    function valuesOf(s) {
        const up = s.from ? chain(s.from.el) : [];
        const down = chain(s.to.el);
        const box = up.find((e) => down.includes(e));
        const parts = [];
        const add = (el, property, value) => { if (value > 0 || (value < 0 && property.startsWith("margin")))
            parts.push({ el, property, value }); };
        // A picture of another size: nothing on the page looks like it, and all after it moved.
        const pictures = s.between.filter((e) => e.isLeaf && !e.text && !changed.has(e.index) && boxOf(e).height + s.step >= 4);
        if (pictures.length === 1)
            return { parts: [{ el: pictures[0], property: "height", value: boxOf(pictures[0]).height }], box: s.to.el };
        if (s.height)
            return { parts: [heightOf(s.height, s.step)], box: s.height };
        if (s.side && box) {
            const [above, , below] = box.layout.padding;
            if (s.side !== "both")
                add(box, s.side === "top" ? "padding-top" : "padding-bottom", s.side === "top" ? above : below);
            else if (Math.abs(above - below) <= 1 && above > 0)
                parts.push({ el: box, property: "padding-top", value: above, both: true });
            if (parts.length)
                return { parts, box };
        }
        if (s.from) {
            for (const e of up) {
                if (e === box)
                    break;
                const l = e.layout;
                // It takes what the items after it leave free: they say where it ends.
                const column = byIndex.get(e.parent);
                if (column && grows(e, column)) {
                    parts.length = 0;
                    const less = (el, property, value) => { if (value > 0)
                        parts.push({ el, property, value, against: true }); };
                    const kids = flowKids(column);
                    for (const k of kids.slice(kids.indexOf(e) + 1)) {
                        if (hidden(k) || !edges(k))
                            less(k, "height", boxOf(k).height);
                        less(k, "margin-bottom", k.layout.margin[2]);
                        if (!down.includes(k))
                            less(k, "margin-top", k.layout.margin[0]);
                    }
                    less(column, "padding-bottom", column.layout.padding[2]);
                    if (parts.length && down.includes(column))
                        return { parts, box: column };
                    continue;
                }
                const kids = flowKids(e);
                const end = kids.length ? Math.max(...kids.map((k) => bottom(boxOf(k)) + marginBelow(k))) : undefined;
                // The line under it is where it was: the space is below that line, not in the box.
                if (ends(e)) {
                    parts.length = 0;
                    add(e, "margin-bottom", l.margin[2]);
                    continue;
                }
                const sized = e === s.from.el && s.from.side === "bottom";
                if (ownHeight(e) && e.text && !sized)
                    add(e, "height", l.box.height);
                else if (e !== s.from.el || s.from.side === "ink")
                    add(e, "padding-bottom", l.padding[2]);
                // Room left under the content: the box has a height of its own.
                if (!sized && end !== undefined && end < bottom(l.box) - l.border[2] - l.padding[2] - 1 && !stretched(e))
                    add(e, "height", l.box.height);
                add(e, "margin-bottom", l.margin[2]);
            }
            if (box && box === s.from.el) {
                if (!textFirst(box, s))
                    add(box, "padding-top", box.layout.padding[0]);
            }
            else if (box && box !== s.to.el && box.layout.rowGap > 0 && /flex|grid/.test(box.layout.display))
                add(box, "gap", box.layout.rowGap);
        }
        for (const e of down) {
            if (e === box)
                break;
            const l = e.layout;
            if (e !== s.to.el || s.to.side === "ink")
                add(e, "padding-top", l.padding[0]);
            // Content at the lower end of a box with room above it: a higher box puts it lower.
            const kids = flowKids(e);
            if (/flex/.test(l.display) && l.flexDirection === "column" && /end$|center/.test(l.justifyContent) && kids.length) {
                const room = Math.min(...kids.map((k) => boxOf(k).y - k.layout.margin[0])) - l.box.y - l.border[0] - l.padding[0];
                if (room > 4 && l.justifyContent !== "center")
                    add(filledBy(e), "height", boxOf(filledBy(e)).height);
            }
            add(e, "margin-top", l.margin[0]);
        }
        // Rows with the same padding above and below: between two of them lies twice what is at each end of the list.
        const below = (list) => (box ? list.slice(0, list.indexOf(box)) : list);
        for (const e of [...below(up), ...below(down)].filter((x) => evenly(x) && !(x === s.to.el && s.to.side !== "ink") && !(x === s.from?.el && s.from.side !== "ink"))) {
            const twice = [...below(up), ...below(down)].some((x) => x !== e && ruleOf(x) === ruleOf(e) && x.parent === e.parent);
            if (!parts.some((p) => p.both && ruleOf(p.el) === ruleOf(e)))
                parts.push({ el: e, property: "padding-top", value: e.layout.padding[0], both: true, ...(twice ? {} : { once: true }) });
        }
        if (box && box === s.to.el && s.to.side === "bottom") {
            const l = box.layout;
            const kids = flowKids(box);
            const end = kids.length ? Math.max(...kids.map((k) => bottom(boxOf(k)) + marginBelow(k))) : undefined;
            if (end !== undefined && end < bottom(l.box) - l.border[2] - l.padding[2] - 1 && !stretched(box))
                add(box, "height", l.box.height);
            else if (!kids.length && !box.text && s.from?.el === box)
                add(box, "height", l.box.height);
            else
                add(box, "padding-bottom", l.padding[2]);
        }
        return { parts, box };
    }
    /** An item that takes the room its column has left. */
    function grows(e, column) {
        return (e.layout?.flexGrow ?? 0) > 0 && /flex/.test(column.layout?.display ?? "") && column.layout?.flexDirection === "column";
    }
    /** Text of the box itself comes before the first element in it, and did not move with it. */
    function textFirst(box, s) {
        const kids = flowKids(box);
        if (!box.text || !kids.length || s.to.el === box)
            return false;
        const l = box.layout;
        const free = Math.min(...kids.map((k) => boxOf(k).y - k.layout.margin[0])) - l.box.y - l.border[0] - l.padding[0];
        if (free < 0.8 * (parseFloat(box.style.fontSize) || 16))
            return false;
        const text = places.moved.get(box.index)?.dy;
        return text === undefined || Math.abs(text - s.at - s.step) > 1;
    }
    /** The outermost box this one fills from top to bottom. */
    function filledBy(e) {
        let out = e;
        for (let p = byIndex.get(e.parent); p?.layout; p = byIndex.get(p.parent)) {
            const l = p.layout;
            const high = l.box.height - l.border[0] - l.border[2] - l.padding[0] - l.padding[2];
            if (Math.abs(high - boxOf(out).height - out.layout.margin[0] - out.layout.margin[2]) > 1)
                break;
            out = p;
        }
        return out;
    }
    /** The coloured part of a bar is as high as the bar, not the other way round. */
    function barOf(e) {
        const painted = (x) => (parseCssColor(x.style.backgroundColor)?.alpha ?? 0) > 0.05;
        const p = byIndex.get(e.parent);
        return p?.layout && e.isLeaf && !e.text && painted(e) && painted(p) && Math.abs(boxOf(p).height - boxOf(e).height) <= 1 && boxOf(e).width < boxOf(p).width - 2 && !(e.layout.ownHeight && !p.layout.ownHeight) ? p : e;
    }
    /** What gives a box with room around its content that height: its own, or that of a box it fills. */
    function heightOf(e, step) {
        // As high as something in it: that one's height, or the padding around it when that one is as it was.
        const l = e.layout;
        const room = l.box.height - l.border[0] - l.border[2] - l.padding[0] - l.padding[2];
        const full = l.minHeight && l.minHeight >= l.box.height - 1 ? [] : flowKids(e).filter((k) => boxOf(k).height + k.layout.margin[0] + k.layout.margin[2] >= room - 1);
        const other = full.find((k) => { const at = edges(k); return at ? Math.abs(at.bottom - at.top - step) <= 1.5 : k.isLeaf && !k.text && places.lost.has(k.index); });
        if (other && barOf(other) !== e)
            return heightOf(other, step);
        if (full.some((k) => edges(k)) && l.padding[0] > 0 && Math.abs(l.padding[0] - l.padding[2]) <= 1)
            return { el: e, property: "padding-top", value: l.padding[0], both: true };
        for (const p of chain(e)) {
            const l = p.layout;
            if (l.minHeight && Math.abs(l.minHeight + (l.boxSizing === "content-box" ? l.border[0] + l.border[2] + l.padding[0] + l.padding[2] : 0) - l.box.height) <= 1)
                return { el: p, property: "height", value: l.box.height };
            if (flowKids(byIndex.get(p.parent)).length !== 1)
                break;
        }
        return { el: e, property: "height", value: boxOf(e).height };
    }
    /** As high as the line it stands in, because of something beside it. */
    const stretched = (e) => {
        const line = linesOf(flowKids(byIndex.get(e.parent))).find((l) => l.includes(e));
        return !!line && line.length > 1 && line.some((k) => k !== e && Math.abs(bottom(boxOf(k)) - bottom(boxOf(e))) <= 1);
    };
    /**
     * The step is in an item of a line where nothing moved, while something in another item of it did:
     * the line is higher or lower because of that one, and nothing of this item makes the space.
     */
    function pushedBeside(s) {
        const down = chain(s.to.el);
        const moved = (k) => inside(k).some((d) => Math.abs(places.moved.get(d.index)?.dy ?? 0) > 1.5);
        return [...(s.from ? chain(s.from.el) : []), ...down].some((e) => {
            if (!stretched(e) || moved(e))
                return false;
            const others = linesOf(flowKids(byIndex.get(e.parent))).find((l) => l.includes(e)).filter((k) => k !== e);
            // A step into another item of the line is that item's own space.
            return !others.some((k) => down.includes(k)) && others.some(moved);
        });
    }
    // The same step above and below a line of text: the line itself is higher.
    const higher = new Map();
    // The lines of a list are higher: half of it above the first, all of it between two, half below the last.
    const lines = [];
    for (const list of elements) {
        const items = flowKids(list);
        if (items.length < 2 || items.some((k) => ruleOf(k) !== ruleOf(items[0]) || !k.isLeaf || !k.text || !k.layout || k.layout.padding[0] > 0 || k.layout.padding[2] > 0 || !(parseFloat(k.style.lineHeight) > 0) || ownHeight(k)))
            continue;
        if (items.some((k) => Math.round(boxOf(k).height / parseFloat(k.style.lineHeight)) !== 1))
            continue;
        const around = items.map((k) => steps.find((s) => s.to.el === k && s.to.side === "ink")).concat(steps.find((s) => s.from?.el === items[items.length - 1] && s.from.side === "ink"));
        // With nothing known after the list, there is no step below its last line to read.
        if (!slots.some((s) => s.from?.el === items[items.length - 1] && s.from.side === "ink"))
            around.pop();
        if (around.some((s) => !s || s.between.length))
            continue;
        const more = around[1].step;
        if (around.every((s, i) => Math.abs(s.step - (i && i < items.length ? more : more / 2)) <= 1))
            lines.push({ items, around: around, more });
    }
    for (const s of steps) {
        const e = s.to.el;
        const after = steps.find((o) => o.from?.el === e && o.from.side === "ink" && Math.abs(o.step - s.step) <= 1);
        const l = e.layout;
        // In a run of equal steps each belongs to one line.
        if (s.to.side !== "ink" || !e.isLeaf || !e.text || !l || !after || higher.has(s) || s.between.length || after.between.length)
            continue;
        // Items of a list each add to the space between them, which is told apart next.
        if (flowKids(byIndex.get(e.parent)).some((k) => k !== e && ruleOf(k) === ruleOf(e)))
            continue;
        if (parseFloat(e.style.lineHeight) > 0 && !l.padding[0] && !l.padding[2] && !ownHeight(e))
            higher.set(after, s);
    }
    // A finding on what lies in between, or on the box around it, already says why.
    const known = (s) => {
        if (s.extra)
            return big.find((f) => f.category === "unexpected-element" && f.element === s.extra.selector);
        // The box itself was measured, and the finding says as much on this side of it.
        const own = !s.height && !s.between.length ? big.find((f) => {
            const d = change(f);
            if (!d || (f.property === "padding" && textFirst(s.from?.el ?? s.to.el, s)))
                return false;
            if (s.from && f.element === s.from.el.selector && s.from.side === "ink" && s.from.el.isLeaf)
                return Math.abs(d.top + d.bottom - s.step) <= 1.5;
            if (s.from && f.element === s.from.el.selector && s.from.side === "top")
                return Math.abs((s.to.el === s.from.el ? d.top + d.bottom : d.top) - s.step) <= 1.5;
            if (s.to.side === "bottom" && f.element === s.to.el.selector)
                return Math.abs(d.bottom - s.step) <= 1.5;
            // The edge of a box on the way is where it was, and its content is not.
            const e = f.property === "padding" ? bySelector.get(f.element ?? "") : undefined;
            const [up, down] = [s.from ? chain(s.from.el) : [], chain(s.to.el)];
            return !!e && up.includes(e) !== down.includes(e) && Math.abs((down.includes(e) ? d.top : d.bottom) - s.step) <= 1.5;
        }) : undefined;
        if (own)
            return own;
        const { box } = partsOf(s);
        const near = new Set([...s.between, ...(s.from ? [s.from.el] : [])].flatMap((e) => [e, ...inside(e)]).map((e) => e.selector));
        const [y0, y1] = [s.from ? boxOf(s.from.el).y : 0, boxOf(s.to.el).y + Math.max(0, s.step) + 1];
        const fits = (f) => {
            const e = bySelector.get(f.element ?? "");
            if (!e || f.category === "position" || f.category === "color")
                return false;
            // An item that a list lacks: the step is in front of the item that stands in its place.
            const next = f.category === "missing-element" ? /^One more item before (.+?) \(the reference/.exec(f.expected)?.[1] : undefined;
            if (next)
                return s.step > 0 && s.to.el.selector === next;
            if (f.category === "missing-element" || f.category === "unexpected-element") {
                if (!f.region || (box && !chain(e).includes(box) && e !== box))
                    return false;
                const high = Number(/about \d+x(\d+)px/.exec(f.expected)?.[1] ?? f.region.height);
                return Math.sign(s.step) === (f.category === "missing-element" ? 1 : -1) && Math.abs(s.step) >= high - 4 && f.region.y >= y0 - 1 && f.region.y <= y1;
            }
            if (e === box && (f.property === "gap" || f.property === "row-spacing"))
                return true;
            if (!s.between.length)
                return false;
            // Padding of the box it starts in, that is not what this step takes.
            if (s.height && e === s.from?.el && f.property === "padding" && Math.abs(change(f).top - s.step) > 1.5)
                return false;
            if (near.has(e.selector))
                return f.category === "typography" || f.category === "size" || f.category === "content" || f.property === "padding";
            // Text in a box of another width wraps at other words.
            return s.between.some((b) => chain(b).includes(e)) && (f.category === "typography" || /width|columns|gap|padding/.test(f.property ?? ""));
        };
        return big.filter(fits).sort((a, b) => order(a) - order(b))[0];
    };
    const order = (f) => RANK[f.severity] * 10 + (["typography", "missing-element", "unexpected-element"].includes(f.category) ? 0 : f.category === "content" ? 5 : 1);
    for (const s of steps) {
        const lost = lostIn(s);
        s.cause = lost?.finding ?? known(s);
        if (!lost)
            continue;
        // The box it is missing in, and one that it touches: their edges and corners were read from it.
        const beside = [s.from?.el, s.to.el].filter((e) => { const at = e && lost.finding.region ? inDesign(e) : undefined; return at && Math.min(Math.abs(at.y - bottom(lost.finding.region)), Math.abs(bottom(at) - lost.finding.region.y)) <= 2; });
        lostFrom.set(lost.finding, { step: s.step, boxes: [lost.holder, ...beside].filter((e) => e !== undefined) });
        if (!big.includes(lost.finding))
            made.push(lost.finding);
    }
    // One padding for above and below: measured above, and the same step is there below.
    for (const s of steps) {
        if (s.cause || s.between.length)
            continue;
        const ends = partsOf(s).parts.filter((p) => p.property === "padding-bottom" && Math.abs(p.el.layout.padding[0] - p.el.layout.padding[2]) <= 1).map((p) => p.el.selector);
        s.cause = big.find((f) => f.property === "padding" && ends.includes(f.element ?? "") && Math.abs((change(f)?.top ?? 0) - s.step) <= 1.5);
    }
    // The same step at several like places comes from one value, so the value that is in all of them and
    // in none of the places that did not change is taken.
    // Where a box ends as before although its content did not, its height is not from that content: the
    // room under the content follows from what changed in it.
    const inner = new Map();
    for (const s of steps) {
        if (s.to.side !== "bottom" || s.height || s.extra || pushedBeside(s))
            continue;
        const own = (after_.get(s.to.el.index) ?? []).filter((x) => !(before.get(s.to.el.index) ?? []).includes(x));
        if (own.length > 1 && own.includes(s) && Math.abs(own.reduce((a, x) => a + x.step, 0)) <= 1)
            inner.set(s, own[0]);
    }
    // A box that takes the room left in its column is higher by what is before it being lower: no padding of its own.
    const grown = new Map();
    for (const s of steps) {
        const [e, f] = [s.to.el, s.cause];
        const column = byIndex.get(e.parent);
        const pre = before.get(e.index) ?? [];
        if (s.to.side !== "bottom" || s.height || !column || !grows(e, column) || !pre.length || pre.includes(s) || Math.abs(pre.reduce((a, x) => a + x.step, 0) + s.step) > 1.5)
            continue;
        if (f && !(f.property === "padding" && f.element === e.selector && Math.abs(change(f)?.top ?? 0) < TOL))
            continue;
        if (f)
            grown.set(f, pre[0]);
        s.cause = undefined;
        inner.set(s, pre[0]);
    }
    for (const { items, around, more } of lines) {
        if (around.some((s) => s.cause))
            continue;
        const found = items.map((e) => {
            const then = Math.round((parseFloat(e.style.lineHeight) + more) * 10) / 10;
            return {
                key: `typography|${e.selector}|line-height`, category: "typography", property: "line-height", severity: Math.abs(more) >= 8 ? "high" : "medium", confidence: "medium", basis: "estimated", element: e.selector, region: { ...e.box },
                expected: `line-height ≈ ${then}px`, actual: `line-height ${e.style.lineHeight}`,
                suggestion: `Likely line-height: ${then}px on ${e.selector}: the lines of this list are ${px(Math.abs(more))} too ${more > 0 ? "close together" : "far apart"}, with half of that before the first and after the last. Not tried yet.`,
            };
        });
        around.forEach((s, i) => (s.cause = found[Math.min(i, items.length - 1)]));
        made.push(...found);
    }
    for (const [after, s] of higher) {
        if (s.cause || after.cause)
            continue;
        const e = s.to.el;
        const line = parseFloat(e.style.lineHeight);
        const lines = Math.max(1, Math.round(boxOf(e).height / line));
        const total = s.step + after.step;
        if (line + total / lines < 0.8 * (parseFloat(e.style.fontSize) || 0))
            continue;
        const then = Math.round((line + total / lines) * 10) / 10;
        made.push((s.cause = after.cause = {
            key: `typography|${e.selector}|line-height`, category: "typography", property: "line-height", severity: Math.abs(total) >= 8 ? "high" : "medium", confidence: "medium", basis: "estimated", element: e.selector, region: { ...e.box },
            expected: `line-height ≈ ${then}px`, actual: `line-height ${e.style.lineHeight}`,
            suggestion: `Likely line-height: ${then}px on ${e.selector}: its text and what comes after it sit too ${total > 0 ? "high" : "low"}, by ${px(Math.abs(s.step))} and ${px(Math.abs(total))}. Not tried yet.`,
        }));
    }
    // What stands beside the next line has the same one before it.
    for (const s of steps) {
        const by = s.cause ? undefined : [...higher.keys()].find((o) => o.from.el === s.from?.el && s.from.side === "ink" && o.cause && made.includes(o.cause) && Math.sign(o.step) === Math.sign(s.step));
        if (by)
            s.cause = by.cause;
    }
    // An item that takes the room left over ends elsewhere because of what stands after it in its column.
    for (const s of steps) {
        const e = s.from && chain(s.from.el).find((x) => { const p = byIndex.get(x.parent); return !!p && !chain(s.to.el).includes(x) && chain(s.to.el).includes(p) && grows(x, p); });
        if (!e || inner.has(s))
            continue;
        const column = byIndex.get(e.parent);
        const by = steps.slice(steps.indexOf(s) + 1).find((o) => chain(o.to.el).includes(column) && Math.abs(o.step + s.step) <= 1.5);
        if (by)
            inner.set(s, by);
    }
    // Of different steps from one place, the most common is the one to go by.
    const like = (s) => steps.filter((o) => o.from?.el === s.from?.el && Math.abs(o.step - s.step) <= 1).length;
    const open = steps.filter((s) => !s.cause && !inner.has(s) && !pushedBeside(s)).map((s) => ({ s, n: like(s) })).sort((a, b) => b.n - a.n).map((o) => o.s);
    const all = slots.map((s) => ({ s, ...partsOf(s) }));
    const keyOf = (p) => `${p.property}${p.both ? "+" : p.against ? "-" : ""}|${ruleOf(p.el)}|${Math.round(p.value)}`;
    const byKey = new Map();
    for (const a of all)
        for (const part of a.parts)
            byKey.set(keyOf(part), [...(byKey.get(keyOf(part)) ?? []), { s: a.s, part }]);
    const round = (v) => (v % 8 === 0 ? 1 : v % 4 === 0 ? 0.7 : v % 2 === 0 ? 0.3 : 0);
    const same = new Map();
    const left = new Set(open);
    /** One change of the value makes both steps. */
    const alike = (a, x, b, y) => Math.abs(wanted(a, x.step) - wanted(b, y.step)) <= 1;
    for (const s of open) {
        if (!left.has(s))
            continue;
        if (s.extra) {
            const e = s.extra;
            left.delete(s);
            made.push((s.cause = {
                key: `unexpected-element|${e.selector}|`, category: "unexpected-element", severity: "high", confidence: "medium", basis: "estimated", element: e.selector, region: { ...e.box },
                expected: "No item at this place in the reference: the next one is there", actual: `Extra item ${e.selector}; what comes after it sits ${px(-s.step)} lower`,
                suggestion: `Remove ${e.selector}, or check why the design does not show it: what comes after it is in the design just that much higher.`,
            }));
            continue;
        }
        const { parts } = all.find((a) => a.s === s);
        const rated = parts.filter((p) => p.value < 0 || wanted(p, s.step) >= -0.5).map((p) => {
            const uses = byKey.get(keyOf(p));
            const agree = uses.filter((u) => alike(u.part, u.s, p, s));
            const against = uses.filter((u) => !alike(u.part, u.s, p, s) && !u.s.cause && !u.s.between.length);
            const outer = p.property === "gap" ? 0.6 : p.property === "height" && s.to.el !== p.el && !s.between.length ? 1.5 : p.property.startsWith("margin") ? 0.4 : 0;
            return { p, agree, score: agree.length - 2 * against.length + round(Math.round(wanted(p, s.step))) + round(Math.round(p.value)) + outer + Math.min(1, Math.abs(p.value) / 64) };
        }).sort((a, b) => b.score - a.score);
        const best = rated[0];
        // A box nobody can see that would be higher, or the margin of what comes after it: nothing tells which.
        // That it stands lower was measured, so that is said and no more.
        const under = best?.p.property === "height" && best.agree.length === 1 && !s.between.length && !edges(best.p.el) && s.to.side === "top" ? parts.find((p) => p.property === "margin-top" && p.value > 0 && chain(s.to.el).includes(p.el)) : undefined;
        if (under) {
            const own = big.find((f) => f.category === "position" && f.element === under.el.selector);
            if (own) {
                s.cause = own;
                left.delete(s);
                continue;
            }
        }
        const group = best ? best.agree.filter((u) => left.has(u.s)) : [{ s, part: undefined }];
        const targets = new Map();
        for (const u of group) {
            left.delete(u.s);
            const el = u.part?.el ?? u.s.to.el;
            if (!targets.has(el))
                targets.set(el, u);
        }
        const others = rated.slice(1).filter((r) => r.score > best.score - 3).map((r) => `${r.p.property === "gap" ? "row-gap" : r.p.property} of ${r.p.el.selector}`);
        const finding = new Map([...targets].map(([el, u]) => [el, causeOf(el, u.part, u.s, [...new Set(others)].slice(0, 2))]));
        for (const u of group)
            u.s.cause = finding.get(u.part?.el ?? u.s.to.el);
        for (const o of [...left]) {
            const theirs = best && o.from?.el === s.from?.el ? all.find((a) => a.s === o).parts : [];
            const el = theirs.some((p) => (p.el === best.p.el && p.property === best.p.property) || (Math.abs(o.step - s.step) <= 1 && parts.some((q) => q.el === p.el && q.property === p.property))) ? best.p.el : undefined;
            if (el && finding.has(el)) {
                left.delete(o);
                o.cause = finding.get(el);
            }
        }
        made.push(...finding.values());
    }
    for (const [s, first] of inner)
        s.cause ??= first.cause;
    // The space at the end of a box was put down to its padding; the padding of the rows in it makes that one too.
    const ofRows = new Map();
    for (const a of all) {
        const f = a.s.cause;
        if (!f || made.includes(f) || f.property !== "padding" || f.element !== a.box?.selector)
            continue;
        for (const part of a.parts.filter((p) => p.both)) {
            const uses = byKey.get(keyOf(part)).filter((u) => u.s.cause && made.includes(u.s.cause) && u.s.cause.property === "padding" && ruleOf(bySelector.get(u.s.cause.element ?? "") ?? u.s.to.el) === ruleOf(part.el) && alike(u.part, u.s, part, a.s));
            const own = uses.find((u) => u.s.cause.element === part.el.selector) ?? uses.pop();
            if (own && uses.length >= 1) {
                ofRows.set(f, own.s.cause);
                a.s.cause = own.s.cause;
                break;
            }
        }
    }
    /** The cause of the last step before an element that is `dy` lower in the design. */
    const lead = (e, dy) => {
        // Without a place of its own (a part of the page without a fill) it starts at the first thing in it.
        const start = new Set([e, ...inside(e)]);
        const into = (after_.get(e.index) ?? []).find((s) => start.has(s.to.el) && !(s.from && start.has(s.from.el)) && s.height !== e);
        if (into?.cause && Math.abs(into.at + into.step - dy) <= 2)
            return into.cause;
        const pre = before.get(e.index);
        const last = pre?.[pre.length - 1];
        if (last?.cause && Math.abs(shiftAt.get(e.index) - dy) <= 2)
            return last.cause;
        // What stands in the middle of it moved by half of what its height changed, and stood for its place.
        const high = steps.find((s) => s.height === e);
        return high?.cause && Math.abs(high.at + high.step / 2 - dy) <= 2 ? high.cause : undefined;
    };
    // What each finding follows from: the last step before it, or for a height what happened inside.
    const follows = new Map(ofRows);
    /** Causes read off single rows of a list whose rows were all measured to be higher or lower: the measured finding stays. */
    const instead = new Map();
    for (const [f, s] of grown)
        if (s.cause)
            follows.set(f, s.cause);
    for (const f of big) {
        if (steps.some((s) => s.cause === f) || follows.has(f))
            continue;
        const e = bySelector.get(f.element ?? "");
        // The same step after every row of a list: the gap or margin that makes it says it better.
        if (f.property === "row-spacing") {
            const name = (f.element ?? "").split(" > ").pop().replace(/:nth-of-type\(\d+\)/g, "");
            const list = name === "*" ? bySelector.get((f.element ?? "").slice(0, -4)) : undefined;
            const rows = list ? flowKids(list) : elements.filter((x) => ruleOf(x) === name);
            const by = made.find((m) => (m.property === "gap" ? rows.some((r) => m.element === byIndex.get(r.parent)?.selector) : rows.some((r) => m.element === r.selector || inside(r).some((x) => x.selector === m.element))));
            const amount = /about (\d+)px (taller|shorter)/.exec(f.expected);
            const each = amount ? Number(amount[1]) * (amount[2] === "taller" ? 1 : -1) : undefined;
            // Only what makes this very step after most of the rows says the same. Read off one row, it is a misreading.
            const like = steps.filter((s) => s.cause && each !== undefined && Math.abs(s.step - each) <= 1.5 && rows.some((r) => r === s.to.el || inside(r).includes(s.to.el)));
            if (by && (each === undefined || (steps.some((s) => s.cause === by && Math.abs(s.step - each) <= 1.5) && like.length >= 0.6 * (rows.length - 1)))) {
                same.set(f, by);
                continue;
            }
            if (by) {
                const own = new Set(rows.flatMap((r) => [r, ...inside(r)]).map((x) => x.selector));
                for (const m of made)
                    if (own.has(m.element ?? ""))
                        instead.set(m, f);
            }
            continue;
        }
        if (!e || !inFlow(e) || chain(e).some((p) => !inFlow(p)))
            continue;
        const [pre, post] = [before.get(e.index), after_.get(e.index)];
        // Room above the first element in a box that the box's own text shows to be below that text.
        const under = f.property === "padding" ? steps.find((s) => s.from?.el === e && s.cause && made.includes(s.cause) && textFirst(e, s) && Math.abs(change(f).top - s.step) <= 1.5) : undefined;
        if (under) {
            same.set(f, under.cause);
            continue;
        }
        // Its region shows it at its old place, and it was found at the new one.
        if (f.category === "visual-difference") {
            const first = entry(e);
            const dy = places.moved.get(e.index)?.dy ?? (first && first !== "mixed" ? first.shift : undefined);
            const by = dy !== undefined && Math.abs(dy) >= TOL ? lead(e, dy) : undefined;
            if (by)
                follows.set(f, by);
            continue;
        }
        const twin = made.find((m) => m.element === f.element && m.category === f.category && (m.property === f.property || (m.property ?? "").startsWith(f.property ?? "-")));
        if (twin) {
            same.set(f, twin);
            continue;
        }
        // Its content sits lower because the box is higher, not because of more padding.
        const taller = f.property === "padding" && steps.find((s) => s.height === e && s.cause && made.includes(s.cause));
        if (taller) {
            same.set(f, taller.cause);
            continue;
        }
        if (f.category === "position") {
            const m = /top-left ≈ \((-?[\d.]+), (-?[\d.]+)\)/.exec(f.expected);
            const n = /top-left \((-?[\d.]+), (-?[\d.]+)\)/.exec(f.actual);
            const g = geo.get(e.index);
            const beside = g && !g.inferred && !g.match?.ambiguous ? g.then.x - g.now.x : m && n ? Number(m[1]) - Number(n[1]) : 0;
            if (!m || !n || Math.abs(beside) > 1)
                continue;
            const last = lead(e, Number(m[2]) - Number(n[2]));
            // Its upper edge is measured where it was: what is in it moved, and stood for its place.
            const inIt = !last && edges(e)?.top === 0 ? steps.find((s) => s.at === 0 && s.cause && (s.to.el === e || inside(e).includes(s.to.el))) : undefined;
            if (last ?? inIt)
                follows.set(f, last ?? inIt.cause);
        }
        else if (f.property === "margin-top" && (pre?.length || post?.length)) {
            // Without a place of its own (a part of the page without a fill) it starts at the first thing in it.
            const start = new Set([e, ...inside(e)]);
            const into = (post ?? []).find((s) => start.has(s.to.el) && !(s.from && start.has(s.from.el)));
            const last = into?.cause ? into : pre?.[pre.length - 1];
            if (last?.cause)
                follows.set(f, last.cause);
        }
        else if (f.category === "size" && f.property === "height" && post) {
            const inner = post.filter((s) => !(pre ?? []).includes(s) && s.cause && s.cause.element !== e.selector);
            const m = /height ≈ ([\d.]+)px/.exec(f.expected);
            const n = /height ([\d.]+)px/.exec(f.actual);
            if (!m || !n || !inner.length)
                continue;
            const sum = inner.reduce((a, s) => a + s.step, 0);
            if (Math.abs(sum - (Number(m[1]) - Number(n[1]))) <= 3)
                follows.set(f, inner[0].cause);
        }
    }
    // What is in an item that the design does not have was only compared with something else.
    for (const s of steps) {
        const own = new Set(s.extra ? inside(s.extra).map((e) => e.selector) : []);
        for (const f of big)
            if (s.cause && own.has(f.element ?? "") && !follows.has(f) && !same.has(f))
                follows.set(f, s.cause);
    }
    // As high as what stands beside it: that one's content is why it ends elsewhere.
    for (const f of big) {
        const e = bySelector.get(f.element ?? "");
        if (!e || follows.has(f) || same.has(f) || !(f.category === "visual-difference" || (f.category === "size" && f.property === "height")) || !stretched(e))
            continue;
        const line = linesOf(flowKids(byIndex.get(e.parent))).find((l) => l.includes(e));
        const beside = line.filter((k) => k !== e).flatMap((k) => (after_.get(k.index) ?? []).filter((s) => !(before.get(k.index) ?? []).includes(s))).find((s) => s.cause);
        if (beside)
            follows.set(f, beside.cause);
    }
    // In a box of another height, what is sized or placed by that height goes along.
    for (const s of steps) {
        const c = s.cause;
        const box = c?.property === "height" ? bySelector.get(c.element ?? "") : undefined;
        if (!c || !box || !made.includes(c))
            continue;
        const kids = new Set(inside(box).map((e) => e.selector));
        for (const f of big) {
            if (follows.has(f) || same.has(f) || !kids.has(f.element ?? ""))
                continue;
            const m = /top-left ≈ \((-?[\d.]+), (-?[\d.]+)\) top-left \((-?[\d.]+), (-?[\d.]+)\)/.exec(`${f.expected} ${f.actual}`);
            const d = m ? (Number(m[2]) - Number(m[4])) / s.step : 0;
            if (m && Math.abs(Number(m[1]) - Number(m[3])) <= 1 && d > 0 && d <= 1.1)
                follows.set(f, c);
        }
    }
    // Put down to another finding when nothing else was known: the last step before it says it better.
    for (const f of blamed) {
        const e = bySelector.get(f.element ?? "");
        const m = /top-left ≈ \((-?[\d.]+), (-?[\d.]+)\) top-left \((-?[\d.]+), (-?[\d.]+)\)/.exec(`${f.expected} ${f.actual}`);
        if (!e || !m || Math.abs(Number(m[1]) - Number(m[3])) > 1 || follows.has(f) || !inFlow(e) || chain(e).some((p) => !inFlow(p)))
            continue;
        const by = lead(e, Number(m[2]) - Number(m[4]));
        if (by && made.includes(by))
            follows.set(f, by);
    }
    // The edges and corners of a box were read from what is missing in it, and it is higher by that.
    for (const [lost, { step, boxes }] of lostFrom)
        for (const f of big) {
            if (f === lost || follows.has(f) || same.has(f))
                continue;
            // The part itself, seen as a place that looks different. Without an element it takes in the edge of the box too.
            if (f.category === "visual-difference" && f.region && lost.region && overlap(f.region, lost.region) >= (f.element ? 0.5 : 0.3) * area(f.region)) {
                follows.set(f, lost);
                continue;
            }
            if (!boxes.some((e) => e.selector === f.element))
                continue;
            const high = [f.expected, f.actual].map((t) => Number(/height ≈? ?([\d.]+)px/.exec(t)?.[1]));
            if (/^(padding|gap)$/.test(f.property ?? "") || f.category === "border-radius" || (f.category === "size" && Math.abs(high[0] - high[1] - step) <= 3))
                follows.set(f, lost);
        }
    for (const said of [same, follows])
        for (const [f, c] of said)
            if (instead.has(c)) {
                said.delete(f);
                if (instead.get(c) !== f)
                    follows.set(f, instead.get(c));
            }
    // A small step can put a long list far off: a cause weighs as much as the most that it explains.
    for (const said of [same, follows])
        for (const [f, c] of said)
            if (made.includes(c) && RANK[f.severity] < RANK[c.severity])
                c.severity = f.severity;
    // A cause that explains nothing that was reported is not worth a finding.
    const used = new Set([...follows.values(), ...same.values()]);
    const touches = new Map(made.map((m) => [m, steps.filter((s) => s.cause === m).flatMap((s) => [s.to.el, ...s.between])]));
    return { made: made.filter((m) => used.has(m)), same, follows, shiftAt, touches };
}
function causeOf(el, part, s, others) {
    const d = Math.abs(Math.round(s.step));
    const more = s.step > 0;
    const severity = d >= 8 ? "high" : d >= 4 ? "medium" : "low";
    const base = { severity, confidence: "medium", basis: "estimated", element: el.selector, region: { ...el.box } };
    const rest = `What comes below moved with it. Not tried yet.${others.length ? ` The same space can also come from the ${others.join(" or the ")}.` : ""}`;
    if (!part) {
        return {
            ...base, key: `spacing|${el.selector}|margin-top`, category: "spacing", property: "margin-top",
            // Read to the person as they stand, so no selector: the finding names its element already.
            expected: `${d}px ${more ? "more" : "less"} space before it`, actual: `${d}px ${more ? "less" : "more"} than that`,
            suggestion: `Check the space before ${el.selector}: from here on the content sits ${d}px too ${more ? "high" : "low"}. ${rest}`,
        };
    }
    const [now, then] = [px(part.value), px(part.value < 0 ? wanted(part, s.step) : Math.max(0, wanted(part, s.step)))];
    const property = part.property.startsWith("padding") ? "padding" : part.property;
    const name = part.property === "gap" ? "vertical gap" : part.property.replace("-", " ");
    const css = part.property === "gap" ? "row-gap" : part.property;
    if (part.both) {
        return {
            ...base, key: `spacing|${el.selector}|padding`, category: "spacing", property,
            expected: `padding top ≈ ${then}, bottom ≈ ${then}`, actual: `padding top ${now}, bottom ${now}`,
            suggestion: `Likely padding-top and padding-bottom: ${then} on ${el.selector}: its text is half as much too ${more ? "high" : "low"} as what comes after it. ${rest}`,
        };
    }
    if (part.against) {
        return {
            ...base, key: `${part.property === "height" ? "size" : "spacing"}|${el.selector}|${property}`, category: part.property === "height" ? "size" : "spacing", property,
            expected: `${name} ≈ ${then}`, actual: `${name} ${now}`,
            suggestion: `Likely ${css}: ${then} on ${el.selector}: what stands above it takes the room that is left, and ends ${d}px too ${more ? "high" : "low"}. ${rest}`,
        };
    }
    return {
        ...base, key: `${part.property === "height" ? "size" : "spacing"}|${el.selector}|${property}`, category: part.property === "height" ? "size" : "spacing", property,
        expected: `${name} ≈ ${then}`, actual: `${name} ${now}`,
        suggestion: `Likely ${css}: ${then} on ${el.selector}: from here on the content sits ${d}px too ${more ? "high" : "low"}. ${rest}`,
    };
}
