// One cause instead of many symptoms.
//
// A parent that is too narrow moves and resizes everything in it, and ordinary findings then blame
// each child. The boxes painted in the design and on the page (checks/paint.ts) show where each one
// is in both, and from that which box owns the change (checks/causes.ts). Here such a cause is put
// first, and a finding is called its side effect only when the measured boxes say so: the element
// kept its place inside the box that changed, or the differing pixels are exactly what the moved
// boxes paint. Everything else keeps its severity: a wrong colour, a changed text, a second mistake.
// Nothing is opened or tried here, so a cause stays a likely one.
import { dominant, inkBox, luma } from "./analyze/pixels.js";
import { makeTemplate, ncc } from "./analyze/search.js";
import { findCauses, geometry, TOL } from "./checks/causes.js";
import { colorDistance, matchPaint, MAX_PAINT_PIXELS, paintRegions, rowsOf } from "./checks/paint.js";
import { bottom, right, round2 } from "./checks/verdict.js";
import { compareImages, vacatedBox } from "./compare.js";
import { acrossCauses } from "./across.js";
import { reread } from "./reread.js";
import { drawnAlike, sharpen } from "./sharpen.js";
import { verticalCauses } from "./shifts.js";
/** Causes that move other elements. A colour or a single height explains nothing else. */
const SHAPES = new Set(["path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "g", "use"]);
const STRUCTURAL = new Set(["width", "tracks", "gap", "distribution", "padding"]);
/** At most this many causes are put forward in one inspection. */
const MAX_CAUSES = 4;
const RANK = { high: 0, medium: 1, low: 2 };
/** The ordinary comparison, with several findings of one cause told as that cause. `causes: false` leaves that step out. */
export async function compareAndExplain(reference, current, options = {}, causes = true) {
    const result = await compareImages(reference, current, options);
    if (causes)
        result.findings = explained(reference, current, options, result.findings, result.places);
    return result;
}
/** The findings of a comparison with likely shared causes put first. */
export function explained(reference, current, options, findings, places) {
    return options.elements ? explainByCause(covered(reference, options.masks), covered(current, options.masks), options.elements, findings, places) : findings;
}
/** The image with its masks painted in one colour, so nothing under them counts as a box or a difference. */
export function covered(img, masks) {
    if (!masks?.length)
        return img;
    const data = Buffer.from(img.data);
    for (const m of masks) {
        const [x0, x1] = [Math.max(0, Math.floor(m.x)), Math.min(img.width, Math.ceil(m.x + m.width))];
        for (let y = Math.max(0, Math.floor(m.y)); y < Math.min(img.height, Math.ceil(m.y + m.height)); y++)
            if (x1 > x0)
                data.fill(128, (y * img.width + x0) * 4, (y * img.width + x1) * 4);
    }
    return { ...img, data };
}
/** Rows in a part of a picture that show something else than the ground, joined to bands. */
function bandsIn(img, r, ground) {
    const bands = [];
    for (let y = r.y; y < bottom(r); y++) {
        let [n, x0, x1] = [0, Infinity, -1];
        for (let x = r.x; x < right(r); x++) {
            const i = (y * img.width + x) * 4;
            if (Math.max(Math.abs(img.data[i] - ground[0]), Math.abs(img.data[i + 1] - ground[1]), Math.abs(img.data[i + 2] - ground[2])) <= 24)
                continue;
            n++;
            x0 = Math.min(x0, x);
            x1 = x;
        }
        if (n < 2)
            continue;
        const last = bands.at(-1);
        if (last && last.at(-1).y === y - 1)
            last.push({ y, x0, x1 });
        else
            bands.push([{ y, x0, x1 }]);
    }
    return bands;
}
/**
 * What the design draws in a space where the page shows nothing but plain ground: the box around it.
 * Nothing when the design only has more of the same ground there.
 */
function drawnIn(reference, current, space, now) {
    const fit = (r, img) => {
        const [x, y] = [Math.max(0, Math.ceil(r.x)), Math.max(0, Math.ceil(r.y))];
        return { x, y, width: Math.min(img.width, Math.floor(right(r))) - x, height: Math.min(img.height, Math.floor(bottom(r))) - y };
    };
    const [there, here] = [fit(space, reference), fit(now, current)];
    if (there.width < 8 || there.height < 8)
        return undefined;
    const page = here.width >= 8 && here.height >= 2 ? dominant(current.data, current.width, here) : undefined;
    if (page && page.share < 0.9)
        return undefined;
    // The ground is what the space begins or ends with. What stands in it can reach one of the two.
    const ends = [there.y, bottom(there) - 2].map((y) => dominant(reference.data, reference.width, { ...there, y, height: 2 }));
    const ground = ends.find((d) => d.share >= 0.95 && (!page || colorDistance(d.color, page.color) <= 30))?.color;
    if (!ground)
        return undefined;
    // The edge of a box can reach into both, so thin lines count only when the page has fewer of them.
    const [bands, has] = [bandsIn(reference, there, ground), page ? bandsIn(current, here, ground) : []];
    const thin = (b) => b.length <= 3;
    if (has.some((b) => !thin(b)))
        return undefined;
    const seen = bands.filter((b) => !thin(b)).flat();
    if (!seen.length) {
        const lines = bands.filter((b) => b[0].x1 - b[0].x0 >= 0.5 * there.width);
        const line = lines.length > has.length && lines.length === 1 ? lines[0] : undefined;
        // A line with room on both sides of it. Right at an edge it is the border of what stands there.
        if (!line || line[0].y - there.y < 4 || bottom(there) - line.at(-1).y < 5)
            return undefined;
        return { x: line[0].x0, y: line[0].y, width: line[0].x1 + 1 - line[0].x0, height: line.length };
    }
    const [x, y] = [Math.min(...seen.map((r) => r.x0)), seen[0].y];
    const box = { x, y, width: Math.max(...seen.map((r) => r.x1)) + 1 - x, height: seen.at(-1).y + 1 - y };
    return box.width >= 8 && box.height >= 8 && box.height >= 0.25 * (space.height - now.height) ? box : undefined;
}
/** Whether the border along the bottom of an element is drawn at the same place in both pictures. */
function lineStays(ref, cur, e) {
    const b = e.layout?.box;
    if (!b || !e.layout.border[2])
        return false;
    const y = Math.round(bottom(b)) - 1;
    if (y < 3 || y >= Math.min(ref.height, cur.height))
        return false;
    const at = (img, x, row) => { const i = (row * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
    let [of, same] = [0, 0];
    for (let x = Math.max(0, Math.ceil(b.x) + 2); x < Math.min(ref.width, cur.width, right(b) - 2); x += 3) {
        of++;
        const line = at(ref, x, y);
        // A line, and not the inside of a taller box.
        if (colorDistance(line, at(cur, x, y)) <= 6 && [y - 1 - Math.round(e.layout.border[2]), y + 2].every((r) => r < ref.height && colorDistance(line, at(ref, x, r)) > 6))
            same++;
    }
    return of >= 10 && same >= 0.8 * of;
}
/** By how many pixels a finding about a size or a space says that it is off. */
const stepOf = (f) => {
    const [then, now] = [f.expected, f.actual].map((t) => Number(/(\d+(?:\.\d+)?)px/.exec(t)?.[1]));
    return f.category === "size" ? Math.abs(then - now) : then;
};
/** The findings with shared causes first and what follows from them kept as low side effects. */
export function explainByCause(reference, current, elements, read, places) {
    return grounded(sharedCauses(reference, current, elements, read, places), read);
}
/**
 * A side effect counts for little because its cause is told elsewhere. Where the findings only blame each
 * other, or one that is not there while nothing else is big, no cause is told: those get their weight back,
 * or a page that is plainly wrong would read as done.
 */
export function grounded(findings, read = []) {
    const blamed = new Map();
    for (const f of findings) {
        const m = f.severity === "low" ? BLAME.exec(f.suggestion) : null;
        if (m)
            blamed.set(f, { on: `${m[1]}|${m[2]}`, rest: f.suggestion.slice(m[0].length) });
    }
    if (!blamed.size)
        return findings;
    const nothingBig = findings.every((f) => f.severity === "low");
    const byWhat = new Map();
    const byElement = new Map();
    for (const f of findings) {
        const element = f.element ?? "the page";
        for (const [map, key] of [[byWhat, `${f.category}|${element}`], [byElement, element]])
            map.get(key)?.push(f) ?? map.set(key, [f]);
    }
    /** What a side effect is put down to. A cause that was since read in another way is found by its element. */
    const causesOf = (f) => {
        const { on } = blamed.get(f);
        return (byWhat.get(on) ?? byElement.get(on.slice(on.indexOf("|") + 1)) ?? []).filter((c) => c !== f);
    };
    const sound = new Set(findings.filter((f) => !blamed.has(f)));
    const spread = () => {
        for (let more = true; more;) {
            more = false;
            for (const f of blamed.keys())
                if (!sound.has(f) && causesOf(f).some((c) => sound.has(c)))
                    more = !!sound.add(f);
        }
    };
    spread();
    const restored = new Map();
    for (const start of blamed.keys()) {
        if (sound.has(start))
            continue;
        // Along the blame, until it comes round or ends.
        const path = [];
        let at = start;
        while (at && !path.includes(at)) {
            path.push(at);
            at = causesOf(at)[0];
        }
        // A cause that is not listed was most likely told as one of the big findings, where there are any.
        if (!at && !nothingBig)
            continue;
        for (const f of at ? path.slice(path.indexOf(at)) : path.slice(-1)) {
            const before = read.find((r) => r.key === f.key);
            // What was small before it was called a side effect stays small.
            if (before?.severity !== "low" || BLAME.test(before.suggestion))
                restored.set(f, { ...f, severity: before && before.severity !== "low" ? before.severity : "medium", confidence: "medium", suggestion: blamed.get(f).rest });
            sound.add(f);
        }
        spread();
    }
    if (!restored.size)
        return findings;
    return findings.map((f) => restored.get(f) ?? f).map((f, i) => ({ f, i })).sort((a, b) => RANK[a.f.severity] - RANK[b.f.severity] || a.i - b.i).map((x) => x.f);
}
function sharedCauses(reference, current, elements, read, places) {
    let findings = read;
    let big = findings.filter((f) => f.severity !== "low");
    // Boxes read off a lossy image are a pixel or two off, too much to tell an owner from its parts.
    if (!findings.length || reference.lossy || reference.width !== current.width || !elements.some((e) => e.layout))
        return findings;
    if (Math.max(reference.width * reference.height, current.width * current.height) > MAX_PAINT_PIXELS)
        return findings;
    // Nothing but small things differ: a thin pale line around a box is one of those, and a mistake all the same.
    if (!big.length)
        return places ? [...sharpen(reference, current, elements, findings, places, new Map(), true).map((r) => r.finding), ...findings] : findings;
    const design = paintRegions(reference);
    const { matches, counts } = matchPaint(elements, paintRegions(current), design, reference);
    const geo = geometry(elements, matches);
    if (places) {
        const again = reread(reference, current, elements, findings, places, (e) => { const g = geo.get(e.index); return g && !g.inferred && !g.match?.ambiguous ? g.then : undefined; });
        if (again.size)
            findings = findings.map((f) => again.get(f) ?? f);
        // What was put down to a finding that turned out to be none stands on its own again.
        for (const [f, now] of again) {
            if (now.severity !== "low")
                continue;
            const blame = `Probably a side effect of the ${f.category} finding on ${f.element}. Fix that first, then re-inspect. If it remains: `;
            findings = findings.map((g) => (g.severity === "low" && g.suggestion.startsWith(blame) ? { ...g, severity: f.severity, confidence: "medium", suggestion: g.suggestion.slice(blame.length) } : g));
        }
        big = findings.filter((f) => f.severity !== "low");
    }
    // Which side a row is packed to is read from the left there: right to left that names the wrong one. The
    // row is tried as a mirror image first, and the cause read off the boxes is told only where that finds nothing.
    const mirrored = (c) => c.kind === "distribution" && elements.find((e) => e.selector === c.target)?.layout?.direction === "rtl";
    const causes = findCauses(elements, geo, counts).filter((c) => STRUCTURAL.has(c.kind) && !c.ambiguous && c.candidates.length > 0 && (c.follows?.length ?? 0) > 0);
    const ctx = createLayout(elements, geo, matches, reference, current);
    const claimed = new Map();
    const added = [];
    const lead = [];
    // Items that share a row, and one is missing or too many. First, since each of their widths says so by itself.
    const drop = (e) => { const g = geo.get(e.index); return g && !g.inferred ? Math.round(g.then.y - e.box.y) : undefined; };
    for (const row of acrossCauses(reference, current, elements, findings.filter((f) => !claimed.has(f)), drop, true)) {
        added.push(...row.causes);
        lead.push(...row.causes);
        for (const f of row.explained)
            claimed.set(f, f.key === row.causes[0].key ? row.causes[0] : sideEffect(f, row.causes[0]));
    }
    // What can be read directly comes before what is worked out from places.
    for (const { finding, explains } of places ? sharpen(reference, current, elements, findings, places, geo) : []) {
        // Told already by what was read before it.
        if (explains.length && explains.every((f) => claimed.has(f)))
            continue;
        added.push(finding);
        lead.push(finding);
        for (const f of [...explains, ...findings.filter((g) => g.key === finding.key)])
            if (!claimed.has(f))
                claimed.set(f, f.element === finding.element && f.category === finding.category ? finding : sideEffect(f, finding));
    }
    /** Measured findings that others follow from. */
    const tells = new Set();
    const tell = (cause) => {
        const targets = cause.kind === "width" ? cause.candidates[0].selectors : [cause.target];
        const own = big.filter((f) => !claimed.has(f) && targets.includes(f.element ?? "") && samePart(f, cause));
        const explained = big.filter((f) => !own.includes(f) && !lead.includes(f) && !claimed.has(f) && ctx.follows(f, cause));
        if (!explained.length)
            return;
        const severity = [...own, ...explained].reduce((s, f) => (RANK[f.severity] < RANK[s] ? f.severity : s), "medium");
        const made = own.length ? own.map((f) => ({ ...f, severity })) : targets.map((t) => causeFinding(padded(cause, elements, geo, current.width), t, severity, explained.length, ctx.boxOf(t), mirrored(cause)));
        if (own.length)
            own.forEach((f, i) => claimed.set(f, made[i]));
        else
            added.push(...made);
        lead.push(...made, ...own);
        for (const f of explained)
            claimed.set(f, sideEffect(f, made[0]));
    };
    for (const cause of causes.filter((c) => !mirrored(c)).slice(0, MAX_CAUSES))
        tell(cause);
    // Spaces between what is stacked: everything after a wrong one moved with it.
    if (places) {
        const down = verticalCauses(elements, geo, places, big.filter((f) => !claimed.has(f) || lead.includes(claimed.get(f))), (e) => lineStays(reference, current, e), findings.filter((f) => f.severity === "low" && f.category === "position" && BLAME.test(f.suggestion)), (space, now) => drawnIn(reference, current, space, now));
        // Places in a row, and text in its box. What only a new cause explains is still open here.
        const told = (cause) => cause !== undefined && !down.made.includes(cause);
        const rows = acrossCauses(reference, current, elements, findings.filter((f) => !claimed.has(f) && !lead.includes(f) && !told(down.same.get(f)) && !told(down.follows.get(f))), (e) => down.shiftAt.get(e.index));
        // A column of another width makes what is in it higher or lower: such a step is not a cause of its own.
        const wrapped = new Map();
        const inRows = (e, r) => { for (let p = e; p; p = elements.find((x) => x.index === p.parent))
            if (r.includes(p))
                return true; return false; };
        for (const row of rows)
            for (const m of down.made)
                if (row.rows.length && !wrapped.has(m) && down.touches.get(m)?.some((e) => inRows(e, row.rows)))
                    wrapped.set(m, row.causes[0]);
        // A thicker bar pushes on what follows it: its own size was measured, a space before what fills it was not.
        for (const m of down.made) {
            const by = m.category === "spacing" && !wrapped.has(m) ? big.find((f) => f.category === "size" && f.property === "height" && !(down.follows.get(f) === m && elements.some((e) => e.selector === m.element && (e.text || !e.isLeaf))) && !lead.includes(f) && Math.abs(stepOf(f) - Math.abs(stepOf(m))) <= 1 && down.touches.get(m)?.some((e) => e.selector !== f.element && inRows(e, elements.filter((x) => x.selector === f.element)))) : undefined;
            if (by)
                wrapped.set(m, by);
        }
        // The same gap, said already for both directions, or the same extra item.
        for (const m of down.made) {
            const twin = wrapped.has(m) ? undefined : m.property === "gap" ? lead.find((f) => f.key === m.key && f.expected.includes(m.expected)) : m.category === "unexpected-element" ? lead.find((f) => f.category === m.category && f.element === m.element)
                : m.category === "missing-element" ? lead.find((f) => f.category === m.category && f.element === m.element && / sits (\d+)px /.exec(f.actual)?.[1] === / sits (\d+)px /.exec(m.actual)?.[1]) : undefined;
            if (twin)
                wrapped.set(m, twin);
        }
        // Boxes that lost the lines around them stand closer together by those lines, and no margin changed.
        const lines = lead.filter((f) => f.key.endsWith("|border"));
        for (const m of lines.length ? down.made : []) {
            const [e, t] = [elements.find((x) => x.selector === m.element), [m.expected, m.actual].map((s) => Number(/(-?\d+(?:\.\d+)?)px/.exec(s)?.[1]))];
            const by = e && !wrapped.has(m) && /^(margin|gap|row-gap|padding)/.test(m.property ?? "") ? lines.find((f) => elements.some((x) => x.selector === f.element && (ruleOf(x) === ruleOf(e) || x.parent === e.index)) && Math.abs(t[0] - t[1]) <= 2 * Math.max(0, ...[...`${f.expected} ${f.actual}`.matchAll(/(\d+)px/g)].map((x) => Number(x[1]))) + 1) : undefined;
            if (by)
                wrapped.set(m, by);
        }
        const made = down.made.filter((m) => !wrapped.has(m));
        added.push(...made);
        lead.push(...made);
        const byRow = new Set(rows.flatMap((r) => r.explained));
        for (const [f, cause] of down.same)
            if (!claimed.has(f) && wrapped.get(cause) !== f && !byRow.has(f))
                claimed.set(f, wrapped.has(cause) ? sideEffect(f, wrapped.get(cause)) : cause);
        for (const [f, cause] of down.follows)
            if (!claimed.has(f) && wrapped.get(cause) !== f && !byRow.has(f))
                claimed.set(f, sideEffect(f, wrapped.get(cause) ?? cause));
        for (const cause of down.follows.values())
            if (!wrapped.has(cause) && big.includes(cause))
                tells.add(cause);
        for (const row of rows) {
            // Said already by the boxes in it.
            const said = lead.find((f) => f.key === row.causes[0].key);
            if (said) {
                for (const f of row.explained)
                    if (f !== said)
                        claimed.set(f, sideEffect(f, said));
                continue;
            }
            added.push(...row.causes);
            lead.push(...row.causes);
            for (const f of row.explained)
                claimed.set(f, f.key === row.causes[0].key ? row.causes[0] : sideEffect(f, row.causes[0]));
        }
    }
    // Rows without painted boxes: how far their text moved tells the space between their items.
    for (const row of rowCauses(big.filter((f) => !claimed.has(f)), elements, reference, current)) {
        added.push(...row.causes);
        lead.push(...row.causes);
        for (const f of row.explained)
            claimed.set(f, sideEffect(f, row.causes[0]));
    }
    for (const cause of causes.filter(mirrored).slice(0, MAX_CAUSES))
        if (!lead.some((f) => f.element === cause.target))
            tell(cause);
    // Something wrong about an element that looks the same where its neighbours went: it was only misread.
    if (places)
        for (const f of big)
            if (!claimed.has(f) && !lead.includes(f) && onlyMoved(f, elements, places, reference, current))
                claimed.set(f, { ...f, severity: "low", confidence: "low", suggestion: `Probably only moved with what is around it: it looks the same there in the design. If it remains after the other fixes: ${f.suggestion}` });
    // A list with a missing or extra item makes the boxes around it higher or lower by that item.
    for (const f of big) {
        const item = (f.category === "missing-element" || f.category === "unexpected-element") && !claimed.has(f) ? f : undefined;
        if (!item)
            continue;
        for (const g of big)
            if (g !== item && !claimed.has(g) && !lead.includes(g) && ctx.grewBy(g, item))
                claimed.set(g, sideEffect(g, item));
    }
    if (!claimed.size && !added.length && findings === read)
        return findings;
    const merged = [...new Set([...added, ...findings.map((f) => claimed.get(f) ?? f)])];
    // Causes first among equals; the rest keeps its order.
    const first = (f) => (lead.includes(f) || tells.has(f) ? 0 : f.category === "visual-difference" ? 2 : 1);
    const sorted = merged.map((f, i) => ({ f, i })).sort((a, b) => RANK[a.f.severity] - RANK[b.f.severity] || first(a.f) - first(b.f) || a.i - b.i).map((x) => x.f);
    // One value of one element, read in two ways (a bar and what fills it), is said once.
    const said = new Set();
    return sorted.filter((f) => {
        if (!f.element || !f.property)
            return true;
        const what = [f.element, f.category, f.property, f.expected, f.actual].join("|");
        if (said.has(what))
            return false;
        said.add(what);
        return true;
    });
}
/** What compareImages writes before the advice of a finding that it puts down to another one. */
const BLAME = /^Probably a side effect of the (.+?) finding on (.+?)\. Fix that first, then re-inspect\. If it remains: /;
const sideEffect = (f, cause) => ({
    ...f,
    severity: "low",
    confidence: "low",
    suggestion: `Probably a side effect of the ${cause.category} finding on ${cause.element ?? "the page"}. Fix that first, then re-inspect. If it remains: ${f.suggestion.replace(BLAME, "")}`,
});
/**
 * Items side by side whose content moved by a regular step, read from the position findings. The page's
 * own layout says what can make that step: equal fluid items share a changed gap, and in repeated rows
 * of fixed items it is the gap or the item before. A gap cannot be less than nothing, which often
 * leaves one answer. One row with one moved item is left as it is: its own margin looks the same.
 */
function rowCauses(big, elements, ref, cur) {
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const rows = [];
    const unsure = [];
    const kidsOf = new Map();
    for (const e of elements)
        kidsOf.set(e.parent, [...(kidsOf.get(e.parent) ?? []), e]);
    // Every finding about place or size, by the item of each row it lies in.
    const moves = big.flatMap((f) => {
        const e = bySelector.get(f.element ?? "");
        if (!e || !["position", "size", "spacing"].includes(f.category))
            return [];
        const was = vacatedBox(f);
        return [{ f, e, dx: was && f.region ? was.x - f.region.x : NaN, dy: was && f.region ? was.y - f.region.y : NaN }];
    });
    for (const box of elements) {
        const l = box.layout;
        if (!l || !(l.display.includes("grid") || (l.display.includes("flex") && l.flexDirection === "row")) || l.direction !== "ltr" || l.columnGap <= 0)
            continue;
        const items = (kidsOf.get(box.index) ?? []).filter((k) => k.layout && k.layout.position !== "absolute" && k.layout.position !== "fixed").sort((a, b) => a.box.x - b.box.x);
        if (items.length < 2 || items.some((k, i) => i > 0 && (k.box.x < right(items[i - 1].box) - 1 || k.box.y >= bottom(items[0].box))))
            continue;
        const inItem = (e, k) => {
            for (let p = e; p; p = byIndex.get(p.parent))
                if (p === k)
                    return true;
            return false;
        };
        // A text that was taken for another wording may only have moved with its row (checked below).
        const other = big.filter((f) => f.category === "content" && items.some((k) => inItem(bySelector.get(f.element ?? "") ?? box, k)));
        if (other.length) {
            unsure.push({ box, items, shifts: [], findings: [...other, ...items.flatMap((k) => moves.filter((m) => inItem(m.e, k)).map((m) => m.f))] });
            continue;
        }
        const own = items.map((k) => moves.filter((m) => inItem(m.e, k)));
        const shifts = own.map((m) => (!m.length ? 0 : m.every((x) => Math.abs(x.dx - m[0].dx) <= 1 && Math.abs(x.dy) <= 1) ? m[0].dx : NaN));
        if (shifts[0] !== 0 || shifts.some(Number.isNaN) || !shifts.some((s) => Math.abs(s) >= TOL))
            continue;
        if (!stepped(items).every((k, i) => Math.abs(shifts[i] - k * shifts[1]) <= 1))
            continue;
        rows.push({ box, items, shifts, findings: own.flat().map((m) => m.f) });
    }
    const alike = new Map();
    for (const r of rows) {
        const key = `${ruleOf(r.box)}|${Math.round(r.shifts[1])}`;
        alike.set(key, [...(alike.get(key) ?? []), r]);
    }
    for (const u of unsure) {
        const group = [...alike.values()].find((g) => ruleOf(g[0].box) === ruleOf(u.box) && Math.abs(g[0].shifts[1]) >= TOL);
        if (!group)
            continue;
        const step = group[0].shifts[1];
        const at = stepped(u.items).map((k) => k * step);
        // Every item of this row looks the same as in the design, moved by the step of the rows like it.
        if (u.items.every((k, i) => sameMoved(ref, cur, k.box, Math.round(at[i]))))
            group.push({ ...u, shifts: at });
    }
    return [...alike.values()].flatMap((group) => {
        const [{ items, shifts, box }] = group;
        const l = box.layout;
        const n = items.length;
        const grows = items.map((k) => k.layout.flexGrow);
        const equal = Math.max(...items.map((k) => k.box.width)) - Math.min(...items.map((k) => k.box.width)) <= 1;
        const fluid = equal && (l.display.includes("grid") || (grows[0] > 0 && grows.every((g) => g === grows[0]))) && Math.abs(right(items[n - 1].layout.box) - (right(l.box) - l.border[1] - l.padding[1])) <= 1.5;
        const change = fluid ? n * shifts[1] : shifts[1];
        const gap = l.columnGap + change;
        if (!fluid && group.length < 2 && shifts.filter((s) => s !== 0).length < 2)
            return [];
        const first = items[0].layout;
        const width = first.box.width + shifts[1];
        const explained = group.flatMap((r) => r.findings);
        const severity = explained.reduce((s, f) => (RANK[f.severity] < RANK[s] ? f.severity : s), "medium");
        const follow = ` ${explained.length} other finding${explained.length > 1 ? "s follow" : " follows"} from this.`;
        const base = { severity, confidence: "medium", basis: "estimated" };
        if (gap >= 0) {
            const or = !fluid && shifts.filter((s) => s !== 0).length < 2 && width > 0 ? ` A ${px(width)} wide ${items[0].selector.split(" > ").pop()} would look the same: check which of the two the design's other rows or the source point to.` : "";
            return [{
                    explained,
                    causes: group.map((r) => ({
                        ...base, key: `spacing|${r.box.selector}|gap`, category: "spacing", element: r.box.selector, property: "gap", region: r.box.box,
                        expected: `horizontal gap between the items ≈ ${px(gap)}`, actual: `horizontal gap between the items ${px(l.columnGap)}`,
                        suggestion: `Likely column-gap: ${px(gap)} on ${r.box.selector}: the content of its items is off by a regular step${fluid ? ", and the items share the width equally" : ""}. Not tried yet.${or}${follow}`,
                    })),
                }];
        }
        // The gap alone cannot give that much: the item before is wider than in the design.
        if (shifts.filter((s) => s !== 0).length > 1 || first.flexGrow > 0 || width <= 0)
            return [];
        return [{
                explained,
                causes: group.map((r) => ({
                    ...base, key: `size|${r.items[0].selector}|width`, category: "size", element: r.items[0].selector, property: "width", region: r.items[0].box,
                    expected: `width ≈ ${px(width)}`, actual: `width ${px(first.box.width)}`,
                    suggestion: `Likely a width of ${px(width)} on ${r.items[0].selector}: what is beside it starts ${px(Math.abs(change))} too far to the right, more than the gap of ${px(l.columnGap)} can account for. Not tried yet.${follow}`,
                })),
            }];
    });
}
/** The element is in the design unchanged, just as far away as something near it. */
function onlyMoved(f, elements, places, ref, cur) {
    if (!["typography", "color", "content", "border-radius", "size", "spacing", "visual-difference"].includes(f.category) || f.property === "gap" || f.property === "row-spacing" || (f.property ?? "").startsWith("margin"))
        return false;
    const at = elements.findIndex((e) => e.selector === f.element);
    const e = elements[at];
    if (!e?.isLeaf)
        return false;
    // A plain picture of another height looks the same a little further along.
    if (f.property === "height" && !e.text)
        return false;
    const near = [...places.moved].filter(([i, m]) => i !== e.index && (m.dx || m.dy)).sort((a, b) => Math.abs(a[0] - e.index) - Math.abs(b[0] - e.index)).slice(0, 12);
    const wide = (f.category === "size" && /width/.test(f.property ?? "")) || f.property === "padding";
    const tried = new Set();
    for (const [, m] of near) {
        const key = `${m.dx},${m.dy}`;
        // A picture or a plain box of another size can look the same in part, where the design's one goes on past
        // it. So every side that can be seen of it has to be there in the design as well.
        const sides = !e.text ? ALL_SIDES : wide ? UPRIGHT_SIDES : [];
        if (!tried.has(key) && tried.add(key) && drawnAlike(ref, cur, e.box, m.dx, m.dy, f.category === "color" ? 12 : 40) && sameSides(ref, cur, e.box, m.dx, m.dy, sides))
            return true;
    }
    return false;
}
const UPRIGHT_SIDES = [[true, false], [true, true]];
const ALL_SIDES = [...UPRIGHT_SIDES, [false, false], [false, true]];
/** Those of the sides of the box that can be seen here can be seen (dx, dy) away in the design. */
function sameSides(ref, cur, box, dx, dy, sides) {
    /** The pixel differs from the one `by` px further out. Outside the picture nothing is known. */
    const differs = (img, x, y, upright, by) => {
        const [u, v] = upright ? [x + by, y] : [x, y + by];
        if (Math.min(x, u, y, v) < 0 || Math.max(x, u) >= img.width || Math.max(y, v) >= img.height)
            return undefined;
        const [i, j] = [(y * img.width + x) * 4, (v * img.width + u) * 4];
        return Math.abs(img.data[i] - img.data[j]) + Math.abs(img.data[i + 1] - img.data[j + 1]) + Math.abs(img.data[i + 2] - img.data[j + 2]) > 18;
    };
    return sides.every(([upright, far]) => {
        const x = !upright ? Math.round(box.x + box.width / 2) : far ? Math.round(right(box)) - 2 : Math.round(box.x) + 1;
        const y = upright ? Math.round(box.y + box.height / 2) : far ? Math.round(bottom(box)) - 2 : Math.round(box.y) + 1;
        const by = far ? 4 : -4;
        return !differs(cur, x, y, upright, by) || differs(ref, x + Math.round(dx), y + Math.round(dy), upright, by) !== false;
    });
}
/** The box on the page looks like the design `dx` px beside it. */
function sameMoved(ref, cur, box, dx) {
    let all = 0;
    let off = 0;
    for (let y = Math.max(0, Math.round(box.y)); y < Math.min(bottom(box), ref.height, cur.height); y++) {
        for (let x = Math.max(0, Math.round(box.x), -dx); x < Math.min(right(box) - Math.abs(dx), cur.width, ref.width - dx); x++) {
            const [i, j] = [(y * cur.width + x) * 4, (y * ref.width + x + dx) * 4];
            all++;
            if (Math.abs(cur.data[i] - ref.data[j]) + Math.abs(cur.data[i + 1] - ref.data[j + 1]) + Math.abs(cur.data[i + 2] - ref.data[j + 2]) > 40)
                off++;
        }
    }
    return all > 0 && off <= 0.005 * all;
}
/** The last part of a selector without its place: what like elements share. */
const ruleOf = (e) => (e.selector.split(" > ").pop() ?? "").replace(/:nth-of-type\(\d+\)/g, "");
/**
 * How many steps each item of a row moves when the space between items changes. One item that grows
 * takes up the difference: those before it count from the left, those after it from the right end.
 */
function stepped(items) {
    const growing = items.filter((k) => (k.layout?.flexGrow ?? 0) > 0);
    const g = growing.length === 1 ? items.indexOf(growing[0]) : items.length;
    return items.map((_, i) => (i <= g ? i : -(items.length - 1 - i)));
}
/** An ordinary finding that already says what the cause says. */
function samePart(f, c) {
    if (c.kind === "width")
        return f.category === "size" && /width/.test(f.property ?? "");
    if (c.kind === "gap")
        return f.property === "gap" || f.property === "row-spacing";
    if (c.kind === "padding")
        return f.property === "padding";
    return false;
}
const px = (n) => `${Math.round(n)}px`;
/**
 * A box without a fill that is as wide as what it is in, and whose content starts and ends further in or
 * out by the same: its side padding is another one. What follows from it is what follows from the width.
 */
function padded(c, elements, geo, page) {
    const e = c.kind === "width" ? elements.find((x) => x.selector === c.target) : undefined;
    const g = e && geo.get(e.index);
    const l = e?.layout;
    const up = e && elements.find((x) => x.index === e.parent)?.layout;
    if (!g?.inferred || !l || Math.min(l.padding[1], l.padding[3]) <= 0)
        return c;
    const by = (g.now.width - g.then.width) / 2;
    const fills = Math.abs(l.box.width + l.margin[1] + l.margin[3] - (up ? up.box.width - up.border[1] - up.border[3] - up.padding[1] - up.padding[3] : page)) <= 1;
    if (!fills || Math.abs(g.then.x - g.now.x - by) > 1.5 || l.padding[1] + by < 0 || l.padding[3] + by < 0)
        return c;
    const [left, right] = [l.padding[3] + by, l.padding[1] + by];
    const same = Math.abs(left - right) <= 1;
    return {
        ...c, kind: "padding", uncertainty: "It has no fill, so a smaller width would look the same.",
        observation: { leftCssPx: l.padding[3], referenceLeftCssPx: left, rightCssPx: l.padding[1], referenceRightCssPx: right },
        candidates: [{ selectors: [c.target], property: same ? "padding-inline" : "padding", value: same ? px(left) : `${px(right)} right and ${px(left)} left`, why: "it is as wide as the box around it, and its content starts and ends elsewhere by the same amount" }],
    };
}
/** The cause worded like the ordinary findings, with what the page's own layout says about it. */
function causeFinding(c, target, severity, explained, region, rtl) {
    const o = c.observation;
    const [best] = c.candidates;
    const parts = (() => {
        switch (c.kind) {
            case "width":
                return { category: "size", property: "width", expected: `width ≈ ${px(o.referenceWidthCssPx)}`, actual: `width ${px(o.widthCssPx)}` };
            case "gap": {
                const col = o.columnGapCssPx !== undefined;
                const row = o.rowGapCssPx !== undefined;
                const say = (h, v, e) => [...(col ? [`horizontal gap between the items ${e}${px(h)}`] : []), ...(row ? [`vertical gap ${e}${px(v)}`] : [])].join(", ");
                return { category: "spacing", property: "gap", expected: say(o.referenceColumnGapCssPx, o.referenceRowGapCssPx, "≈ "), actual: say(o.columnGapCssPx, o.rowGapCssPx, "") };
            }
            case "padding": {
                const sides = ["top", "right", "bottom", "left"].filter((s) => o[`${s}CssPx`] !== undefined);
                return {
                    category: "spacing",
                    property: "padding",
                    expected: `padding ${sides.map((s) => `${s} ≈ ${px(o[`reference${s[0].toUpperCase()}${s.slice(1)}CssPx`])}`).join(", ")}`,
                    actual: `padding ${sides.map((s) => `${s} ${px(o[`${s}CssPx`])}`).join(", ")}`,
                };
            }
            case "distribution":
                {
                    // The room at the start was measured from the left, where a row from right to left ends.
                    const side = rtl ? "left of them" : "before the first";
                    return { category: "spacing", property: "justify-content", expected: `${px(o.referenceGapCssPx)} between the items, ${px(o.referenceStartCssPx)} ${side}`, actual: `${px(o.gapCssPx)} between the items, ${px(o.startCssPx)} ${side}` };
                }
            default:
                return o.columns !== undefined
                    ? { category: "size", property: "grid-template-columns", expected: `${o.referenceColumns} columns`, actual: `${o.columns} columns` }
                    : { category: "size", property: "grid-template-columns", expected: `a column ≈ ${px(o.referenceTrackCssPx)}`, actual: `a column ${px(o.trackCssPx)}` };
        }
    })();
    return {
        key: `${parts.category}|${target}|${parts.property}`,
        severity,
        confidence: "medium",
        basis: "estimated",
        ...(region ? { region } : {}),
        element: target,
        ...parts,
        suggestion: `${rtl ? `Likely another justify-content on ${target}: in a row from right to left, flex-start is at the right.` : `Likely ${best.property}: ${best.value} on ${target}, because ${best.why}.`} Not tried yet. ${explained} other finding${explained > 1 ? "s follow" : " follows"} from this one.${c.uncertainty ? ` ${c.uncertainty}` : ""}`,
    };
}
function createLayout(elements, geo, matches, ref, cur) {
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const boxNow = (e) => e.layout?.box ?? e.box;
    const kidsOf = (e) => elements.filter((k) => k.parent === e.index);
    const within = (e, anc) => {
        for (let p = e; p; p = byIndex.get(p.parent))
            if (p === anc)
                return true;
        return false;
    };
    const near = (a, b = 0) => Math.abs(a - b) <= TOL;
    /** Both pictures in grey, made when first needed. */
    let gray;
    /** The element is the one that changed, one that follows from it, or inside one of these. */
    const concerns = (e, c, target) => {
        for (let p = e; p; p = byIndex.get(p.parent))
            if (p === target || c.follows?.includes(p.index))
                return true;
        return false;
    };
    /** An element keeps its place in the box around it: what happened to it, happened to that box. */
    function kept(e, at, around) {
        const l = [at.now.x - around.now.x, at.then.x - around.then.x];
        const r = [right(around.now) - right(at.now), right(around.then) - right(at.then)];
        const [dl, dr] = [l[1] - l[0], r[1] - r[0]];
        const across = near(at.now.width, at.then.width) ? near(dl) || near(dr) || (near(l[0], r[0]) && near(dl, dr)) : near(dl) && near(dr);
        if (!across)
            return false;
        if (near(at.now.y - around.now.y, at.then.y - around.then.y) || near(bottom(around.now) - bottom(at.now), bottom(around.then) - bottom(at.then)))
            return true;
        // Or it follows the element above it at the same distance.
        const above = kidsOf(byIndex.get(e.parent) ?? e)
            .filter((s) => s !== e && bottom(boxNow(s)) <= at.now.y + 1 && geo.has(s.index))
            .sort((a, b) => bottom(boxNow(b)) - bottom(boxNow(a)))[0];
        const g = above && geo.get(above.index);
        return !!g && near(at.now.y - bottom(g.now), at.then.y - bottom(g.then));
    }
    /** The element's own place follows from the cause. `then` is given for what is not a painted box (text). */
    function placeFollows(e, c, target, given) {
        if (c.follows?.includes(e.index))
            return true;
        const at = given ?? geo.get(e.index);
        if (!at)
            return false;
        if (e === target) {
            // A centred or right-aligned box that changes width moves with it.
            const p = byIndex.get(e.parent);
            const around = p && geo.get(p.index);
            const [a, b] = around ? [around.now, around.then] : p ? [boxNow(p), boxNow(p)] : [{ x: 0, y: 0, width: cur.width, height: cur.height }, { x: 0, y: 0, width: ref.width, height: ref.height }];
            return c.kind === "width" && near(at.now.y, at.then.y) && near((at.now.x - a.x) - (right(a) - right(at.now)), (at.then.x - b.x) - (right(b) - right(at.then)));
        }
        if (!concerns(e, c, target)) {
            // What comes after the target sits lower or higher by what its height changed.
            const g = geo.get(target.index);
            return !!g && !near(g.now.height, g.then.height) && at.now.y >= bottom(g.now) - 1 && near(at.now.x, at.then.x) && near(at.then.y - at.now.y, bottom(g.then) - bottom(g.now));
        }
        let p = byIndex.get(e.parent);
        while (p && !geo.has(p.index) && p !== target)
            p = byIndex.get(p.parent);
        const around = p && geo.get(p.index);
        if (!p || !around || !kept(e, at, around))
            return false;
        return p === target || placeFollows(p, c, target);
    }
    /** Space between an element's edge and its measured children, per side. */
    const insets = (g, k) => {
        const kids = kidsOf(g.el).flatMap((x) => geo.get(x.index) ?? []).map((x) => x[k]);
        if (!kids.length)
            return undefined;
        return { top: Math.min(...kids.map((b) => b.y)) - g[k].y, right: right(g[k]) - Math.max(...kids.map(right)), bottom: bottom(g[k]) - Math.max(...kids.map(bottom)), left: Math.min(...kids.map((b) => b.x)) - g[k].x };
    };
    const gaps = (e, k) => {
        const kids = kidsOf(e).flatMap((x) => geo.get(x.index) ?? []);
        return rowsOf(kids, (g) => g[k]).flatMap((r) => r.slice(1).map((g, i) => g[k].x - right(r[i][k])));
    };
    /** Colour the measured boxes give a point, or the page's colour. */
    const boxes = [...matches.values()].sort((a, b) => a.el.index - b.el.index);
    const paper = commonColor(ref);
    const painted = (k, x, y) => {
        for (let i = boxes.length - 1; i >= 0; i--) {
            const b = boxes[i][k];
            if (x >= b.x && y >= b.y && x < right(b) && y < bottom(b))
                return boxes[i].color;
        }
        return paper;
    };
    // Text and borders have no flat fill to foresee. Those that go along with a box that changed are
    // known by place: where they are now, and where that box takes them.
    const soft = { now: [], then: [] };
    for (const g of geo.values()) {
        const b = g.el.layout?.border;
        if (!g.inferred && b?.some((n) => n > 0))
            for (const k of ["now", "then"])
                soft[k].push(...ring(g[k], b));
    }
    for (const e of elements) {
        if (!e.text)
            continue;
        let p = e;
        while (p && !geo.has(p.index))
            p = byIndex.get(p.parent);
        const g = p && geo.get(p.index);
        if (!g)
            continue;
        const at = boxNow(e);
        soft.now.push(at);
        const [l, r] = [g.then.x - g.now.x, right(g.then) - right(g.now)];
        for (const dx of [l, (l + r) / 2, r])
            soft.then.push({ ...at, x: at.x + dx, y: at.y + g.then.y - g.now.y });
    }
    const isSoft = (k, x, y) => soft[k].some((b) => x >= b.x - 1 && y >= b.y - 1 && x < right(b) + 1 && y < bottom(b) + 1);
    /**
     * Nearly every differing pixel of a region is what the moved boxes paint there, in both pictures. With
     * `lift`, a pixel is also known when the other picture has the same one that much lower or higher.
     */
    function paintedAway(r, lift = 0) {
        const colorAt = (img, x, y) => (y < 0 || y >= img.height ? undefined : [0, 1, 2].map((k) => img.data[(y * img.width + x) * 4 + k]));
        const same = (p, q) => lift !== 0 && q !== undefined && colorDistance(p, q) <= 24;
        let all = 0;
        let known = 0;
        const step = Math.max(1, Math.floor(Math.sqrt((r.width * r.height) / 40_000)));
        for (let y = Math.max(0, Math.round(r.y)); y < Math.min(bottom(r), ref.height, cur.height); y += step) {
            for (let x = Math.max(0, Math.round(r.x)); x < Math.min(right(r), ref.width); x += step) {
                const i = (y * ref.width + x) * 4;
                const [a, b] = [[ref.data[i], ref.data[i + 1], ref.data[i + 2]], [cur.data[i], cur.data[i + 1], cur.data[i + 2]]];
                if (colorDistance(a, b) <= 24)
                    continue;
                all++;
                if ((colorDistance(a, painted("then", x, y)) <= 24 || isSoft("then", x, y) || same(a, colorAt(cur, x, y - lift))) && (colorDistance(b, painted("now", x, y)) <= 24 || isSoft("now", x, y) || same(b, colorAt(ref, x, y + lift))))
                    known++;
            }
        }
        return all > 0 && known / all >= 0.95 && (all - known) * step * step < 400;
    }
    /** It is as wide as a box whose width follows from the cause, or is that box. */
    function widens(e, c) {
        const by = (x) => { const g = geo.get(x.index); return g && g.then.width - g.now.width; };
        let rest = false;
        for (let x = e;;) {
            // With things beside it that keep their width, it is wider by just as much.
            if (c.follows?.includes(x.index))
                return !rest || near(by(e) ?? NaN, by(x) ?? NaN);
            const [l, up] = [x.layout, byIndex.get(x.parent)];
            const u = up?.layout;
            if (!up || !l || !u)
                return false;
            if (Math.abs(l.box.width + l.margin[1] + l.margin[3] - (u.box.width - u.border[1] - u.border[3] - u.padding[1] - u.padding[3])) > 1) {
                if (!(l.flexGrow > 0 && u.flexDirection === "row") && !u.display.includes("grid"))
                    return false;
                rest = true;
            }
            x = up;
        }
    }
    /** Another width with the height that goes with it, as a picture or a box with an aspect ratio has. */
    function keepsShape(g) {
        const by = g.then.width / g.now.width;
        return Math.abs(g.then.width - g.now.width) > TOL && Math.abs(g.then.height - g.now.height) > TOL && Math.abs(g.now.height * by - g.then.height) <= 2;
    }
    function scaledAround(e, c) {
        for (let p = byIndex.get(e.parent); p; p = byIndex.get(p.parent)) {
            const g = geo.get(p.index);
            if (g)
                return widens(p, c) && keepsShape(g) ? g : undefined;
        }
        return undefined;
    }
    const lineOf = (e) => parseFloat(e.style.lineHeight) || 1.2 * parseFloat(e.style.fontSize) || 0;
    /**
     * A text of one line in a box that has another width or place by the cause: its letters are in the design
     * where that box went. Too long for the box there, only its first part has to be. The number is how many
     * lines it then has, at least.
     */
    function went(e, c, target) {
        if (!e.text)
            return undefined;
        let p = e;
        while (p && !geo.has(p.index))
            p = byIndex.get(p.parent);
        const g = p && geo.get(p.index);
        const [now, then] = [g?.now, g?.then];
        if (!p || !now || !then || g.inferred || !(p === target || c.follows?.includes(p.index)) || (near(now.width, then.width) && near(now.x, then.x) && near(now.y, then.y)))
            return undefined;
        const ink = inside(e.box) && inkBox(cur.data, cur.width, rounded(e.box));
        if (!ink)
            return undefined;
        const before = ink.x - now.x;
        const room = then.width - 2 * Math.max(0, Math.min(before, right(now) - right(ink)));
        const long = ink.width > room;
        const part = long ? { ...ink, width: Math.round(0.4 * room) } : ink;
        if (part.width < 12)
            return undefined;
        gray ??= [luma(cur.data, cur.width * cur.height), luma(ref.data, ref.width * ref.height)];
        const look = makeTemplate(gray[0], cur.width, part, 1, 900);
        if (!look)
            return undefined;
        // By its left side; a text that fits can also go by its middle or its right side.
        const by = then.x - now.x;
        const wider = then.width - now.width;
        const up = Math.round(then.y - now.y);
        for (const dx of long ? [by] : [by, by + wider / 2, by + wider]) {
            for (const [a, b] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
                const [x, y] = [part.x + Math.round(dx) + a, part.y + up + b];
                if (x >= 0 && y >= 0 && x + look.tw <= ref.width && y + look.th <= ref.height && ncc(look, gray[1], ref.width, x, y) >= 0.9)
                    return long ? Math.ceil(ink.width / room) : 1;
            }
        }
        return undefined;
    }
    const inside = (r) => r.x >= 0 && r.y >= 0 && right(r) <= cur.width && bottom(r) <= cur.height && r.width >= 3 && r.height >= 3;
    const rounded = (r) => { const [x, y] = [Math.round(r.x), Math.round(r.y)]; return { x, y, width: Math.min(cur.width, Math.round(right(r))) - x, height: Math.min(cur.height, Math.round(bottom(r))) - y }; };
    /** What the design shows there are the further lines of a text that is one line here. */
    function nextLines(r, box, c, target) {
        return elements.some((e) => {
            const line = lineOf(e);
            if (!line || e.box.height >= 1.5 * line || !within(e, box) || r.y < bottom(e.box) - 0.4 * line || r.y > bottom(e.box) + line)
                return false;
            const lines = went(e, c, target);
            return lines !== undefined && lines > 1 && bottom(r) <= bottom(e.box) + lines * line;
        });
    }
    function follows(f, c) {
        const target = bySelector.get(c.target);
        const e = f.element ? bySelector.get(f.element) : undefined;
        if (!target)
            return false;
        // A region that is not about one element: judged by its pixels alone.
        if (["visual-difference", "missing-element", "unexpected-element"].includes(f.category)) {
            if (f.region && (!e || concerns(e, c, target) || within(target, e)) && paintedAway(f.region))
                return true;
            return f.category === "missing-element" && !!f.region && !!e && nextLines(f.region, e, c, target);
        }
        if (!e)
            return false;
        const g = geo.get(e.index);
        if (f.category === "position") {
            const was = vacatedBox(f);
            const shift = was && f.region ? [was.x - f.region.x, was.y - f.region.y] : undefined;
            const now = boxNow(e);
            // A drawing that is as wide as its column and keeps its shape: what is in it moved with the scale.
            const art = shift && SHAPES.has(e.tag) ? scaledAround(e, c) : undefined;
            if (art && shift) {
                const by = art.then.width / art.now.width;
                return Math.abs(art.then.x + (now.x - art.now.x) * by - now.x - shift[0]) <= 3 && Math.abs(art.then.y + (now.y - art.now.y) * by - now.y - shift[1]) <= 3;
            }
            return placeFollows(e, c, target, g ?? (shift ? { now, then: { ...now, x: now.x + shift[0], y: now.y + shift[1] } } : undefined));
        }
        if (f.category === "size" && g) {
            const says = f.property ?? "";
            const wide = !says.includes("width") || (e !== target && widens(e, c));
            // A box that holds what follows is as high as that. Its lower edge keeps its distance to it.
            const [a, b] = [insets(g, "now"), insets(g, "then")];
            const high = !says.includes("height") || (concerns(e, c, target) || within(target, e) ? !!a && !!b && near(a.bottom, b.bottom) && near(a.top, b.top) : false);
            return /width|height/.test(says) && wide && (high || (c.kind !== "padding" && keepsShape(g)));
        }
        if (f.property === "padding" && g) {
            const [a, b] = [insets(g, "now"), insets(g, "then")];
            const sides = [...f.expected.matchAll(/\b(top|right|bottom|left) ≈/g)].map((m) => m[1]);
            return concerns(e, c, target) && !(e === target && c.kind === "padding") && !!a && !!b && sides.length > 0 && sides.every((s) => near(a[s], b[s]));
        }
        if (f.property === "gap" && concerns(e, c, target) && !(e === target && c.kind === "gap")) {
            const [a, b] = [gaps(e, "now"), gaps(e, "then")];
            return a.length > 0 && b.length > 0 && [...a, ...b].every((v) => near(v, a[0]));
        }
        // Text of several lines wraps at other words in a box of another width.
        if (f.category === "content") {
            const line = lineOf(e);
            if (line && e.box.height < 1.5 * line)
                return went(e, c, target) !== undefined;
            if (!line)
                return false;
            let p = byIndex.get(e.parent);
            while (p && !geo.has(p.index))
                p = byIndex.get(p.parent);
            const a = p && geo.get(p.index);
            return !!p && !!a && !near(a.now.width, a.then.width) && (p === target || !!c.follows?.includes(p.index));
        }
        return false;
    }
    /** A difference along a box that is higher or lower than in the design by just the missing or extra item in it. */
    function grewBy(f, item) {
        const e = f.element ? bySelector.get(f.element) : undefined;
        const it = item.element ? bySelector.get(item.element) : undefined;
        const g = e && geo.get(e.index);
        const height = Number(/about \d+x(\d+)px/.exec(item.expected)?.[1] ?? item.region?.height);
        if (f.category !== "visual-difference" || !f.region || !e || !it || !g || e === it || !within(it, e) || !height)
            return false;
        const grew = (g.then.height - g.now.height) * (item.category === "missing-element" ? 1 : -1);
        return grew >= height - TOL && grew <= height + 48 && paintedAway(f.region, Math.round(g.then.height - g.now.height));
    }
    return {
        follows,
        grewBy,
        boxOf: (selector) => {
            const e = bySelector.get(selector);
            const b = e && boxNow(e);
            return b && { x: round2(b.x), y: round2(b.y), width: round2(b.width), height: round2(b.height) };
        },
    };
}
/** The four sides of a box's border. */
const ring = (b, [t, r, bt, l]) => [
    { ...b, height: t },
    { ...b, y: bottom(b) - bt, height: bt },
    { ...b, width: l },
    { ...b, x: right(b) - r, width: r },
];
/** The colour that covers most of an image. */
function commonColor(img) {
    const seen = new Map();
    const step = Math.max(1, Math.floor(Math.sqrt((img.width * img.height) / 20_000)));
    for (let y = 0; y < img.height; y += step) {
        for (let x = 0; x < img.width; x += step) {
            const i = (y * img.width + x) * 4;
            const k = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
            seen.set(k, (seen.get(k) ?? 0) + 1);
        }
    }
    const [best] = [...seen].sort((a, b) => b[1] - a[1])[0];
    return [best >> 16, (best >> 8) & 255, best & 255];
}
