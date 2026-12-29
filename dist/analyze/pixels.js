import { area, contains, outsideCorner } from "./geometry.js";
// ---------- small helpers ----------
export function parseCssColor(css) {
    const m = /rgba?\(([^)]+)\)/.exec(css);
    if (!m)
        return null;
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n)))
        return null;
    return { rgb: [parts[0], parts[1], parts[2]], alpha: parts.length > 3 ? parts[3] : 1 };
}
export const px = (s) => {
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : 0;
};
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const toHex = (c) => "#" + c.map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0")).join("");
export function luma(buf, n) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        out[i] = 0.299 * buf[i * 4] + 0.587 * buf[i * 4 + 1] + 0.114 * buf[i * 4 + 2];
    }
    return out;
}
export function pixel(buf, w, x, y) {
    const o = (y * w + x) * 4;
    return [buf[o], buf[o + 1], buf[o + 2]];
}
/** Distance of a pixel's colour from `c`: dist(pixel(...), c) without an array for every pixel. */
export function away(buf, w, x, y, c) {
    const o = (y * w + x) * 4;
    const r = buf[o] - c[0];
    const g = buf[o + 1] - c[1];
    const b = buf[o + 2] - c[2];
    return Math.sqrt(r * r + g * g + b * b);
}
export function stdDev(l, w, r) {
    let s = 0;
    let s2 = 0;
    const n = area(r);
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            const v = l[y * w + x];
            s += v;
            s2 += v * v;
        }
    }
    return Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
}
const BUCKETS = new Float64Array(4096 * 4);
/** Most common colour (4-bit buckets, averaged inside the bucket) and its share. */
export function dominant(buf, w, r, skip) {
    // Typed accumulators (count, r, g, b per 4-bit bucket): no allocation per pixel. Buckets are
    // remembered in first-seen order so ties resolve as they did with a Map.
    // One table for every call, emptied again at the end: making it anew cost more than a small box.
    const acc = BUCKETS;
    const order = [];
    let total = 0;
    for (let y = r.y; y < r.y + r.height; y++) {
        let o = (y * w + r.x) * 4;
        for (let x = r.x; x < r.x + r.width; x++, o += 4) {
            if (skip && contains(skip, x, y))
                continue;
            const cr = buf[o];
            const cg = buf[o + 1];
            const cb = buf[o + 2];
            const k = (((cr >> 4) << 8) | ((cg >> 4) << 4) | (cb >> 4)) * 4;
            if (acc[k] === 0)
                order.push(k);
            acc[k]++;
            acc[k + 1] += cr;
            acc[k + 2] += cg;
            acc[k + 3] += cb;
            total++;
        }
    }
    let best = -1;
    for (const k of order)
        if (best < 0 || acc[k] > acc[best])
            best = k;
    if (best < 0)
        return { color: [0, 0, 0], share: 0 };
    const n = acc[best];
    const color = [acc[best + 1] / n, acc[best + 2] / n, acc[best + 3] / n];
    for (const k of order)
        acc.fill(0, k, k + 4);
    return { color, share: n / total };
}
/**
 * The colour a flat fill has, for a value to copy: the middle of its shades. dominant() takes their mean, and
 * compression and the soft edges of letters pull that aside. Of 80 compressed buttons (eight colours, two fonts,
 * five qualities) the middle is within one step of the true colour in 69, the mean in 54.
 */
export function fillColor(buf, w, r) {
    const { color } = dominant(buf, w, r);
    const shades = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    let n = 0;
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            const p = pixel(buf, w, x, y);
            if (dist(p, color) > 12)
                continue;
            n++;
            for (let k = 0; k < 3; k++)
                shades[k][p[k]]++;
        }
    }
    if (!n)
        return color;
    return shades.map((of) => {
        let [v, seen] = [0, of[0]];
        while (seen <= n >> 1)
            seen += of[++v];
        return v;
    });
}
/** Histogram bins per unit of colour distance in ink(); the largest RGB distance is about 442. */
const INK_BINS = 10;
/**
 * Colour of text or icons: the mean of the 15% of pixels furthest from the
 * dominant colour. Anti-aliased glyph edges blend towards the background, so
 * a plain mean would understate the real colour.
 *
 * A histogram of distances finds the cut-off without sorting every pixel; only the bin the
 * cut-off falls in is sorted, so the result equals a full sort.
 */
export function ink(buf, w, r, dom) {
    const hist = new Uint32Array(443 * INK_BINS + 1);
    let n = 0;
    const bin = (o) => {
        const dr = buf[o] - dom[0];
        const dg = buf[o + 1] - dom[1];
        const db = buf[o + 2] - dom[2];
        const d = Math.sqrt(dr * dr + dg * dg + db * db);
        return d >= 60 ? Math.floor(d * INK_BINS) : -1;
    };
    for (let y = r.y; y < r.y + r.height; y++) {
        let o = (y * w + r.x) * 4;
        for (let x = r.x; x < r.x + r.width; x++, o += 4) {
            const b = bin(o);
            if (b < 0)
                continue;
            hist[b]++;
            n++;
        }
    }
    if (n === 0)
        return { color: [0, 0, 0], share: 0 };
    const k = Math.max(1, Math.round(n * 0.15));
    let cut = hist.length - 1;
    let above = 0;
    while (above + hist[cut] < k)
        above += hist[cut--];
    const need = k - above;
    const sum = [0, 0, 0];
    const edge = [];
    for (let y = r.y; y < r.y + r.height; y++) {
        let o = (y * w + r.x) * 4;
        for (let x = r.x; x < r.x + r.width; x++, o += 4) {
            const b = bin(o);
            if (b > cut) {
                sum[0] += buf[o];
                sum[1] += buf[o + 1];
                sum[2] += buf[o + 2];
            }
            else if (b === cut) {
                edge.push({ d: dist([buf[o], buf[o + 1], buf[o + 2]], dom), o });
            }
        }
    }
    edge.sort((a, b) => b.d - a.d);
    for (let i = 0; i < need; i++) {
        const o = edge[i].o;
        sum[0] += buf[o];
        sum[1] += buf[o + 1];
        sum[2] += buf[o + 2];
    }
    return { color: [sum[0] / k, sum[1] / k, sum[2] / k], share: n / area(r) };
}
/** Share of pixels in `r` clearly unlike `color`, and their bounding box. */
export function foreign(buf, w, r, color, tol) {
    let n = 0;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -1;
    let y1 = -1;
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            if (away(buf, w, x, y, color) <= tol)
                continue;
            n++;
            if (x < x0)
                x0 = x;
            if (y < y0)
                y0 = y;
            if (x > x1)
                x1 = x;
            if (y > y1)
                y1 = y;
        }
    }
    const box = x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
    return { share: area(r) > 0 ? n / area(r) : 0, box: n >= 30 ? box : null };
}
/**
 * Bounding box (plus 2px) of pixels that differ from the dominant colour. With `radius`, the
 * rounded-off corners (page background showing around a button) are ignored.
 */
export function inkBox(buf, w, r, radius = 0) {
    const dom = dominant(buf, w, r).color;
    const rad = Math.min(radius, r.width / 2, r.height / 2);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -1;
    let y1 = -1;
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            if (away(buf, w, x, y, dom) < 40)
                continue;
            if (outsideCorner(r, rad, x, y))
                continue;
            if (x < x0)
                x0 = x;
            if (y < y0)
                y0 = y;
            if (x > x1)
                x1 = x;
            if (y > y1)
                y1 = y;
        }
    }
    if (x1 < 0)
        return null;
    const x = Math.max(r.x, x0 - 2);
    const y = Math.max(r.y, y0 - 2);
    return {
        x,
        y,
        width: Math.min(r.x + r.width, x1 + 3) - x,
        height: Math.min(r.y + r.height, y1 + 3) - y,
    };
}
/**
 * How much ink a box holds: the sum over its pixels of their contrast with the dominant colour,
 * each scaled by the strongest contrast in the box (so a colour change alone does not change it).
 * Scaling text keeps ink per area the same; a heavier or lighter weight does not.
 */
export function inkMass(buf, w, r) {
    const dom = dominant(buf, w, r).color;
    let max = 0;
    let sum = 0;
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            const d = away(buf, w, x, y, dom);
            sum += d;
            if (d > max)
                max = d;
        }
    }
    return max < 40 ? 0 : sum / max;
}
// ---------- reference box measurement ----------
export function matchFraction(buf, w, x0, y0, x1, y1, color, tol) {
    let hit = 0;
    let n = 0;
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            n++;
            if (away(buf, w, x, y, color) <= tol)
                hit++;
        }
    }
    return n === 0 ? 0 : hit / n;
}
