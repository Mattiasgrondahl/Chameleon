/** The same content, drawn a little differently: what tells it from content that changed. */
/** The eight places one pixel aside. */
const NEAR = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => ({ dx, dy }))).filter((s) => s.dx !== 0 || s.dy !== 0);
/** Larger regions are sampled, at about this many pixels. */
const MAX_SAMPLED = 100_000;
/** Rows of a band in sameLines: less than a line of text, so that every line may have its own offset. */
const BAND_ROWS = 6;
/** Share of the in-place error that may be left when every band is moved by itself (see sameLines). */
const BAND_LEFT = 0.3;
/**
 * The region shows the same content, of which every line lies up to a pixel aside. A browser puts each line of
 * text on a whole pixel, so text half a pixel lower has some lines one pixel lower and others in place: no single
 * offset explains it. Other letters, or thicker ones, leave most of the difference at every offset.
 */
export function sameLines(ref, cur, width, height, region) {
    const x0 = Math.max(1, region.x);
    const x1 = Math.min(width - 1, region.x + region.width);
    const y0 = Math.max(1, region.y - 1);
    const y1 = Math.min(height - 1, region.y + region.height + 1);
    if (x1 <= x0 || y1 <= y0)
        return false;
    const step = Math.max(1, Math.ceil(((x1 - x0) * (y1 - y0)) / MAX_SAMPLED));
    // `half` is the neighbour a pixel is averaged with: what lies half a pixel aside is spread over the two.
    const error = (top, end, dx, dy, half = 0) => {
        let e = 0;
        for (let y = top; y < end; y++) {
            for (let x = x0; x < x1; x += step) {
                const a = (y * width + x) * 4;
                const b = ((y + dy) * width + x + dx) * 4;
                for (let k = 0; k < 3; k++)
                    e += Math.abs(ref[a + k] - (cur[b + k] + cur[b + half + k]) / 2);
            }
        }
        return e;
    };
    let still = 0;
    let left = 0;
    for (let y = y0; y < y1; y += BAND_ROWS) {
        const end = Math.min(y1, y + BAND_ROWS);
        const e = error(y, end, 0, 0);
        if (e === 0)
            continue;
        still += e;
        left += Math.min(e, ...NEAR.map((s) => error(y, end, s.dx, s.dy)), error(y, end, -1, 0, 4), error(y, end, 0, 0, 4), error(y, end, 0, -1, 4 * width), error(y, end, 0, 0, 4 * width));
    }
    return still > 0 && left <= BAND_LEFT * still;
}
/** Longest stretch of one hue a coloured fringe has, in pixels, and the least colour that counts. */
const MAX_FRINGE = 4;
const MIN_FRINGE = 16;
/** Share of the coloured pixels that may lie in longer stretches: a letter in a colour, an icon beside it. */
const MAX_COLOURED = 0.2;
/** Largest share of the difference that may lie on one side: fringes cancel each other out, another colour does not. */
const MAX_LEAN = 0.25;
/** Share of the difference that may be left once the colours of neighbouring pixels are averaged (see sameInk). */
const INK_LEFT = 0.4;
/**
 * The region shows the same letters, drawn with the other kind of smoothing: in colour fringes (Windows, for text on
 * a plain background) or in greys (macOS, phones, layers of their own). Both put the same ink into three pixels
 * side by side, so the difference mostly goes away when those are averaged. Other letters keep theirs. An icon or a
 * picture in another colour of the same brightness also passes that, but it has whole areas in the colour.
 */
export function sameInk(ref, cur, width, region) {
    const x0 = Math.max(1, region.x);
    const x1 = Math.min(width - 1, region.x + region.width);
    let raw = 0;
    let smooth = 0;
    let fringeRef = 0;
    let fringeCur = 0;
    const lean = [0, 0, 0];
    let coloured = 0;
    let wide = 0;
    /** Red or blue side of grey, or neither. */
    const hue = (b, i) => (spread(b, i) < MIN_FRINGE ? 0 : b[i] > b[i + 2] ? 1 : -1);
    const light = (b, i) => 0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2];
    const spread = (b, i) => Math.max(b[i], b[i + 1], b[i + 2]) - Math.min(b[i], b[i + 1], b[i + 2]);
    for (let y = region.y; y < region.y + region.height; y++) {
        const runs = [0, 0];
        const was = [0, 0];
        const at = (i) => light(ref, i) - light(cur, i);
        // The difference in light of the pixel before, this one and the next: each is worked out once.
        let before = at((y * width + x0 - 1) * 4);
        let here = at((y * width + x0) * 4);
        for (let x = x0; x < x1; x++) {
            const i = (y * width + x) * 4;
            for (let s = 0; s < 2; s++) {
                const h = hue(s === 0 ? ref : cur, i);
                runs[s] = h !== 0 && h === was[s] ? runs[s] + 1 : h === 0 ? 0 : 1;
                was[s] = h;
                if (h !== 0)
                    coloured++;
                if (runs[s] > MAX_FRINGE)
                    wide += runs[s] === MAX_FRINGE + 1 ? runs[s] : 1;
            }
            for (let k = 0; k < 3; k++) {
                raw += Math.abs(ref[i + k] - cur[i + k]);
                lean[k] += ref[i + k] - cur[i + k];
            }
            const next = at(i + 4);
            smooth += Math.abs(before + here + next);
            before = here;
            here = next;
            if (ref[i] === cur[i] && ref[i + 1] === cur[i + 1] && ref[i + 2] === cur[i + 2])
                continue;
            fringeRef += spread(ref, i);
            fringeCur += spread(cur, i);
        }
    }
    // One side has the coloured fringes, the other has not.
    const [less, more] = [Math.min(fringeRef, fringeCur), Math.max(fringeRef, fringeCur)];
    if (raw === 0 || more === 0 || more < 2 * less || smooth > INK_LEFT * raw)
        return false;
    return wide <= MAX_COLOURED * coloured && lean.every((l) => Math.abs(l) <= (MAX_LEAN * raw) / 3);
}
/** Likeness of the two pictures, slightly blurred, above which they show the same shapes (see sameShapes). */
const SAME_SHAPES = 0.85;
/**
 * The region shows the same shapes, whatever drew or compressed them: text shrunk from another pixel ratio, or
 * with the noise of an encoder. Both are blurred a little and may lie a pixel apart. Other words are not alike.
 */
export function sameShapes(ref, cur, width, height, region) {
    const [x0, y0] = [Math.max(0, region.x - 2), Math.max(0, region.y - 2)];
    const [w, h] = [Math.min(width, region.x + region.width + 2) - x0, Math.min(height, region.y + region.height + 2) - y0];
    if (w < 6 || h < 6)
        return true;
    const step = Math.max(1, Math.ceil(Math.sqrt((w * h) / MAX_SAMPLED)));
    const blur = (b, x, y) => {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
                const i = ((y + dy) * width + x + dx) * 4;
                sum += (dx === 0 ? 2 : 1) * (dy === 0 ? 2 : 1) * (0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2]);
            }
        return sum / 16;
    };
    const [xa, xb, ya, yb] = [Math.max(2, x0), Math.min(width - 2, x0 + w), Math.max(2, y0), Math.min(height - 2, y0 + h)];
    const mine = [];
    for (let y = ya; y < yb; y += step)
        for (let x = xa; x < xb; x += step)
            mine.push(blur(ref, x, y));
    if (mine.length < 16)
        return true;
    const mean = (l) => l.reduce((a, v) => a + v, 0) / l.length;
    const ma = mean(mine);
    for (const { dx, dy } of [{ dx: 0, dy: 0 }, ...NEAR]) {
        const other = [];
        for (let y = ya; y < yb; y += step)
            for (let x = xa; x < xb; x += step)
                other.push(blur(cur, x + dx, y + dy));
        const mb = mean(other);
        let [ab, aa, bb] = [0, 0, 0];
        for (let i = 0; i < mine.length; i++) {
            ab += (mine[i] - ma) * (other[i] - mb);
            aa += (mine[i] - ma) ** 2;
            bb += (other[i] - mb) ** 2;
        }
        if (aa === 0 && bb === 0)
            return true;
        if (aa > 0 && bb > 0 && ab / Math.sqrt(aa * bb) >= SAME_SHAPES)
            return true;
    }
    return false;
}
