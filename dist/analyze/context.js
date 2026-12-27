import { DEFAULT_TIME_BUDGET_MS } from "./constants.js";
import { edgeOwners } from "./edges.js";
import { area, clip } from "./geometry.js";
import { dist, luma, pixel } from "./pixels.js";
export function createContext(input) {
    const { ref, cur, width: w, height: h, diffMask, elements } = input;
    const radius = input.searchRadius ?? 48;
    const deadline = Date.now() + (input.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS);
    const warnings = [];
    const refL = luma(ref, w * h);
    const curL = luma(cur, w * h);
    const findings = [];
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const canvasArea = w * h;
    const hasDiff = (r) => {
        for (let y = r.y; y < r.y + r.height; y++) {
            for (let x = r.x; x < r.x + r.width; x++)
                if (diffMask[y * w + x])
                    return true;
        }
        return false;
    };
    /** True when every pixel of `r` is (nearly) identical in both images. */
    const samePixels = (r) => {
        for (let y = r.y; y < r.y + r.height; y++) {
            let o = (y * w + r.x) * 4;
            for (let x = r.x; x < r.x + r.width; x++, o += 4) {
                if (Math.abs(ref[o] - cur[o]) > 2 || Math.abs(ref[o + 1] - cur[o + 1]) > 2 || Math.abs(ref[o + 2] - cur[o + 2]) > 2)
                    return false;
            }
        }
        return true;
    };
    /** Share of the pixels of `r` that differ by more than `tol` between the two images. */
    const changedShare = (r, tol) => {
        if (!r)
            return 0;
        let n = 0;
        for (let y = r.y; y < r.y + r.height; y++) {
            for (let x = r.x; x < r.x + r.width; x++)
                if (dist(pixel(ref, w, x, y), pixel(cur, w, x, y)) > tol)
                    n++;
        }
        return n / area(r);
    };
    /**
     * An edge of `refBox` that differs from the same edge of `curBox` while the pixels between the two
     * edges are (nearly) the same in both images did not move: the growth leaked into a neighbour of
     * the same colour, or stopped early, in one image only (JPEG noise, a faint separator). Such an edge
     * is set to where it is now. A real edge change turns the strip between the edges from background
     * to surroundings, so most of its pixels differ by about the contrast, which exceeds `tol`.
     */
    const settleEdges = (rb, cb, tol) => {
        let L = rb.x;
        let T = rb.y;
        let R = rb.x + rb.width;
        let B = rb.y + rb.height;
        const cR = cb.x + cb.width;
        const cB = cb.y + cb.height;
        const y0 = Math.max(T, cb.y);
        const y1 = Math.min(B, cB);
        const x0 = Math.max(L, cb.x);
        const x1 = Math.min(R, cR);
        const backed = (r) => r.width > 0 && r.height > 0 && changedShare(clip(r, w, h), tol) >= 0.5;
        if (L !== cb.x && !backed({ x: Math.min(L, cb.x), y: y0, width: Math.abs(L - cb.x), height: y1 - y0 }))
            L = cb.x;
        if (R !== cR && !backed({ x: Math.min(R, cR), y: y0, width: Math.abs(R - cR), height: y1 - y0 }))
            R = cR;
        if (T !== cb.y && !backed({ x: x0, y: Math.min(T, cb.y), width: x1 - x0, height: Math.abs(T - cb.y) }))
            T = cb.y;
        if (B !== cB && !backed({ x: x0, y: Math.min(B, cB), width: x1 - x0, height: Math.abs(B - cB) }))
            B = cB;
        return { x: L, y: T, width: R - L, height: B - T };
    };
    const anchors = new Map();
    /** Elements whose text differs from the reference (see changedText). */
    const textChanged = new Set();
    /** Unmatched elements that the wide search covered (up to WIDE_RADIUS), for the not-found text. */
    const wideSearched = new Set();
    const ancestors = (el) => {
        const out = [];
        let p = byIndex.get(el.parent);
        while (p) {
            out.push(p);
            p = byIndex.get(p.parent);
        }
        return out;
    };
    const descendantsOf = new Map();
    /** Containers already measured (deepest first): where they are now and in the reference. */
    const solved = new Map();
    const explained = new Set();
    /** Containers with a padding or size finding; wrapping changes inside them are side effects. */
    const spacingContainers = new Set();
    const flagged = [];
    const flag = (...rects) => flagged.push(...rects);
    /** Located elements inside `row`, the row itself included. */
    const anchorsIn = (row) => {
        const own = anchors.get(row.index);
        return [...(own ? [own] : []), ...(descendantsOf.get(row.index) ?? [])];
    };
    const edges = new Map();
    const edged = new Map();
    for (const r of input.regions) {
        const owners = edgeOwners({ ref, cur, w, h, mask: diffMask }, elements, r);
        if (!owners.length)
            continue;
        edges.set(r, owners);
        for (const o of owners)
            edged.set(o.el.index, o.kind);
    }
    return {
        input,
        ref,
        cur,
        w,
        h,
        diffMask,
        elements,
        radius,
        deadline,
        warnings,
        refL,
        curL,
        findings,
        byIndex,
        canvasArea,
        hasDiff,
        samePixels,
        changedShare,
        settleEdges,
        anchors,
        unmatched: [],
        textChanged,
        wideSearched,
        ancestors,
        descendantsOf,
        textured: [],
        solved,
        held: new Set(),
        explained,
        spacingContainers,
        flagged,
        flag,
        anchorsIn,
        edges,
        edged,
        containerMoves: [],
    };
}
