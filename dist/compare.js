import { readFile } from "node:fs/promises";
import sharp from "sharp";
import pixelmatch from "pixelmatch";
import { parseCssColor, analyzeElements, coveredBy, elementAt } from "./analyze.js";
import { sameInk, sameLines, sameShapes } from "./smoothing.js";
/** The payload of the first 'VP8 ' chunk of a WebP (inside VP8X or an animation frame too). */
function vp8Chunk(buf) {
    if (buf.length < 16 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP")
        return undefined;
    const walk = (start, end) => {
        let o = start;
        while (o + 8 <= end) {
            const id = buf.toString("ascii", o, o + 4);
            const size = buf.readUInt32LE(o + 4);
            if (id === "VP8 ")
                return buf.subarray(o + 8, Math.min(end, o + 8 + size));
            if (id === "ANMF") {
                const inner = walk(o + 8 + 16, Math.min(end, o + 8 + size));
                if (inner)
                    return inner;
            }
            o += 8 + size + (size & 1);
        }
        return undefined;
    };
    return walk(12, buf.length);
}
/**
 * Read the quantiser settings of a lossy WebP's key frame (RFC 6386 sections 9.2-9.6).
 * Undefined for anything that is not a lossy WebP key frame.
 */
export function readVp8Header(buf) {
    const d = vp8Chunk(buf);
    if (!d || d.length < 12)
        return undefined;
    // Frame tag: bit 0 is 0 for a key frame; then the key frame start code.
    if ((d[0] & 1) !== 0 || d[3] !== 0x9d || d[4] !== 0x01 || d[5] !== 0x2a)
        return undefined;
    // Boolean decoder over the first partition, which starts after the 10-byte key frame header.
    let pos = 10;
    const next = () => (pos < d.length ? d[pos++] : 0);
    let value = (next() << 8) | next();
    let range = 255;
    let bits = 0;
    const bool = (prob) => {
        const split = 1 + (((range - 1) * prob) >> 8);
        const big = split << 8;
        let ret;
        if (value >= big) {
            ret = 1;
            range -= split;
            value -= big;
        }
        else {
            ret = 0;
            range = split;
        }
        while (range < 128) {
            value = (value << 1) & 0xffff;
            range <<= 1;
            if (++bits === 8) {
                bits = 0;
                value |= next();
            }
        }
        return ret;
    };
    const lit = (n) => {
        let v = 0;
        for (let i = 0; i < n; i++)
            v = (v << 1) | bool(128);
        return v;
    };
    const signed = (n) => {
        const v = lit(n);
        return bool(128) ? -v : v;
    };
    lit(1); // colour space
    lit(1); // clamping type
    const header = { yAcQi: 0, filterLevel: 0, sharpness: 0 };
    if (lit(1)) {
        const updateMap = lit(1);
        if (lit(1)) {
            header.segmentAbsolute = lit(1) === 1;
            header.segments = [];
            for (let i = 0; i < 4; i++)
                header.segments.push(lit(1) ? signed(7) : 0);
            for (let i = 0; i < 4; i++)
                if (lit(1))
                    signed(6);
        }
        if (updateMap)
            for (let i = 0; i < 3; i++)
                if (lit(1))
                    lit(8);
    }
    lit(1); // filter type
    header.filterLevel = lit(6);
    header.sharpness = lit(3);
    if (lit(1) && lit(1))
        for (let i = 0; i < 8; i++)
            if (lit(1))
                signed(6);
    lit(2); // DCT partitions
    header.yAcQi = lit(7);
    return header;
}
const sameVp8 = (a, b) => a.yAcQi === b.yAcQi &&
    a.filterLevel === b.filterLevel &&
    a.sharpness === b.sharpness &&
    JSON.stringify(a.segments ?? []) === JSON.stringify(b.segments ?? []);
/** Encode raw RGBA as lossy WebP with sharp's (libwebp's) defaults at `quality`, alpha dropped. */
function encodeWebp(data, width, height, quality) {
    return sharp(data, { raw: { width, height, channels: 4 } })
        .removeAlpha()
        .webp({ quality })
        .toBuffer();
}
/**
 * The WebP quality whose re-encode of `data` best reproduces a reference with frame header
 * `target`: a binary search on the base quantiser (which falls as quality rises), then the
 * neighbouring qualities, preferring an exact header match. Undefined when no header is known.
 */
export async function fitWebpQuality(data, width, height, target) {
    const cache = new Map();
    const at = async (q) => {
        let hit = cache.get(q);
        if (!hit) {
            const encoded = await encodeWebp(data, width, height, q);
            hit = { encoded, header: readVp8Header(encoded) };
            cache.set(q, hit);
        }
        return hit;
    };
    let lo = 1;
    let hi = 100;
    // Smallest quality whose base quantiser is at or below the target's.
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const h = (await at(mid)).header;
        if (!h)
            return undefined;
        if (h.yAcQi <= target.yAcQi)
            hi = mid;
        else
            lo = mid + 1;
    }
    let best;
    for (let q = Math.max(1, lo - 2); q <= Math.min(100, lo + 2); q++) {
        const h = (await at(q)).header;
        if (!h)
            continue;
        const score = (sameVp8(h, target) ? 0 : 1000) + Math.abs(h.yAcQi - target.yAcQi) * 10 + Math.abs(h.filterLevel - target.filterLevel);
        if (!best || score < best.score)
            best = { quality: q, score };
    }
    if (!best)
        return undefined;
    const hit = cache.get(best.quality);
    return { quality: best.quality, encoded: hit.encoded, exactHeader: best.score === 0 };
}
/** IJG / Annex K standard luminance quantisation table, in natural (row-major) order. */
const STD_LUMA_NATURAL = [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51,
    87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101,
    72, 92, 95, 98, 112, 100, 103, 99,
];
/** Natural index of the k-th coefficient in zigzag order (the order DQT segments store). */
const ZIGZAG = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47,
    55, 62, 63,
];
/** The standard luma table in zigzag order, matching DQT bytes. */
const STD_LUMA = ZIGZAG.map((n) => STD_LUMA_NATURAL[n]);
/** The luma (id 0) quantisation table of a JPEG, or undefined when none is found before the scan. */
function jpegLumaTable(buf) {
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8)
        return undefined;
    let o = 2;
    while (o + 4 <= buf.length) {
        if (buf[o] !== 0xff)
            return undefined;
        const marker = buf[o + 1];
        if (marker === 0xff) {
            o++;
            continue;
        }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            o += 2;
            continue;
        }
        if (marker === 0xda || marker === 0xd9)
            return undefined;
        const len = buf.readUInt16BE(o + 2);
        const end = Math.min(buf.length, o + 2 + len);
        if (marker === 0xdb) {
            let p = o + 4;
            while (p < end) {
                const precision = buf[p] >> 4;
                const id = buf[p] & 15;
                const bytes = precision ? 2 : 1;
                if (p + 1 + 64 * bytes > end)
                    break;
                const table = [];
                for (let i = 0; i < 64; i++)
                    table.push(bytes === 2 ? buf.readUInt16BE(p + 1 + i * 2) : buf[p + 1 + i]);
                if (id === 0)
                    return table;
                p += 1 + 64 * bytes;
            }
        }
        o += 2 + len;
    }
    return undefined;
}
/** True when the JPEG's frame header (before the first scan) is a progressive SOF. */
export function jpegIsProgressive(buf) {
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8)
        return false;
    let o = 2;
    while (o + 4 <= buf.length) {
        if (buf[o] !== 0xff)
            return false;
        const marker = buf[o + 1];
        if (marker === 0xff) {
            o++;
            continue;
        }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            o += 2;
            continue;
        }
        if (marker === 0xda || marker === 0xd9)
            return false;
        if (marker === 0xc2 || marker === 0xc6 || marker === 0xca || marker === 0xce)
            return true;
        o += 2 + buf.readUInt16BE(o + 2);
    }
    return false;
}
/**
 * Estimate the IJG quality a JPEG was saved at: the quality whose scaled standard
 * luma table is closest to the file's. Exact for libjpeg(-turbo) and sharp output;
 * an approximation for encoders with custom tables.
 */
export function estimateJpegQuality(buf) {
    const table = jpegLumaTable(buf);
    if (!table)
        return undefined;
    let best;
    let bestErr = Infinity;
    for (let q = 1; q <= 100; q++) {
        const scale = q < 50 ? 5000 / q : 200 - 2 * q;
        let err = 0;
        for (let i = 0; i < 64; i++) {
            const v = Math.min(255, Math.max(1, Math.floor((STD_LUMA[i] * scale + 50) / 100)));
            err += Math.abs(v - table[i]);
        }
        if (err <= bestErr) {
            bestErr = err;
            best = q;
        }
    }
    return best;
}
/** Scale a base table the way libjpeg's jpeg_set_quality does (baseline, clamped to 1-255). */
function scaleTable(base, q) {
    // libjpeg uses integer division here.
    const scale = q < 50 ? Math.floor(5000 / q) : 200 - 2 * q;
    return base.map((b) => Math.min(255, Math.max(1, Math.floor((b * scale + 50) / 100))));
}
/** Number of quantisation table presets sharp's (mozjpeg-based) libjpeg offers. */
const QUANT_PRESETS = 9;
let presetBases;
/**
 * The unscaled luma table of each preset, read back from tiny encodes. At quality 50 the
 * scale is 1, so the stored table is the base, except entries clamped at 255; those are
 * recovered from a quality 80 encode (scale 0.4), which is close enough for fitting.
 */
function quantPresetBases() {
    presetBases ??= (async () => {
        const img = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#808080" } })
            .png()
            .toBuffer();
        const bases = [];
        for (let t = 0; t < QUANT_PRESETS; t++) {
            const at = async (quality) => jpegLumaTable(await sharp(img).jpeg({ quality, quantisationTable: t }).toBuffer()) ?? [];
            const [q50, q80] = await Promise.all([at(50), at(80)]);
            if (q50.length !== 64 || q80.length !== 64)
                continue;
            bases[t] = q50.map((v, i) => (v >= 255 ? Math.round((q80[i] * 100) / 40) : v));
        }
        return bases;
    })();
    return presetBases;
}
/**
 * Best (table preset, quality) fit for a JPEG's luma table, with the mean absolute error per
 * coefficient. Undefined when the file has no luma table.
 */
export async function fitJpegQuantisation(buf) {
    const table = jpegLumaTable(buf);
    if (!table)
        return undefined;
    const bases = await quantPresetBases();
    let best;
    // Table 0 first, so an exact IJG fit keeps the plain libjpeg encoder on ties.
    for (let t = 0; t < bases.length; t++) {
        if (!bases[t])
            continue;
        for (let q = 1; q <= 100; q++) {
            const scaled = scaleTable(bases[t], q);
            let err = 0;
            for (let i = 0; i < 64; i++)
                err += Math.abs(scaled[i] - table[i]);
            err /= 64;
            if (!best || err < best.error || (err === best.error && t === best.table))
                best = { quality: q, table: t, error: err };
        }
    }
    return best;
}
/** Above this mean error per coefficient the reference's encoder is unknown and its loss only approximated. */
export const QUANT_FIT_TOLERANCE = 0.5;
/**
 * True for a lossy WebP (a 'VP8 ' bitstream, also inside VP8X or an animation frame);
 * false for lossless 'VP8L' or anything that is not WebP.
 */
export function isLossyWebp(buf) {
    if (buf.length < 16 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") {
        return false;
    }
    const walk = (start, end) => {
        let o = start;
        while (o + 8 <= end) {
            const id = buf.toString("ascii", o, o + 4);
            const size = buf.readUInt32LE(o + 4);
            if (id === "VP8 ")
                return true;
            if (id === "VP8L")
                return false;
            // An animation frame: 16 bytes of frame header, then the frame's own chunks.
            if (id === "ANMF") {
                const inner = walk(o + 8 + 16, Math.min(end, o + 8 + size));
                if (inner !== undefined)
                    return inner;
            }
            o += 8 + size + (size & 1);
        }
        return undefined;
    };
    return walk(12, buf.length) ?? false;
}
/** Side of a JPEG compression block. */
const DCT_BLOCK = 8;
/** Colour used to fill canvas area that one image does not cover. */
const PAD_COLOR = [255, 0, 255, 255];
/** Colour painted over masked regions in both images. */
const MASK_COLOR = [128, 128, 128, 255];
/** Cell size for grouping differing pixels into regions. */
const CELL = 16;
/** A cell counts as "different" when it holds at least this many differing pixels. */
const MIN_CELL_PIXELS = 3;
const MAX_REGIONS = 50;
/** Categories whose fix can move or resize other content (used to spot side effects). */
const LAYOUT_CATEGORIES = new Set([
    "size",
    "spacing",
    "position",
    "typography",
    "content",
    "missing-element",
    "unexpected-element",
]);
/** The stricter low-contrast pass runs at this share of the colour threshold (0.03 at the default 0.1). */
const STRICT_FACTOR = 0.3;
/** A pixel found only by the strict pass counts when it is part of a line or area at least this long. */
const STRICT_MIN_RUN = 8;
/** An element is analysed only when at least this share of it lies inside the reference image. */
const MIN_INSIDE_REFERENCE = 0.5;
/**
 * Largest image decoded, in pixels (64 MP, about 256 MB as RGBA). A page design is far smaller;
 * a crafted or accidental giant image would otherwise exhaust memory before any check runs.
 */
export const MAX_IMAGE_PIXELS = 64_000_000;
/**
 * True when the image is stored turned or mirrored and carries the EXIF tag to undo it, as
 * browsers and viewers do. Not for WebP: Chromium shows it as stored.
 */
export function isTurned(meta) {
    return (meta.format === "jpeg" || meta.format === "png") && (meta.orientation ?? 1) > 1;
}
/** Share of a picture's pixels that show (nearly) nothing of it, from which it is told. */
const CLEAR_SHARE = 0.05;
/** Alpha (0-255) below which a pixel counts as transparent. */
const CLEAR_ALPHA = 8;
async function clearShare(source) {
    const alpha = await source.extractChannel("alpha").raw().toBuffer();
    let n = 0;
    for (const v of alpha)
        if (v < CLEAR_ALPHA)
            n++;
    return n / Math.max(1, alpha.length);
}
/** Decode PNG, JPEG or WebP (or a file path to one) to flat RGBA, the way viewers show it. */
export async function loadImage(file) {
    // Read first: sharp keeps a file it opened by path, and on Windows nobody can replace or delete it then.
    const input = typeof file === "string" ? await readFile(file) : file;
    // Header only (no pixel decode), without the limit, so the size can be named in the message.
    const head = await sharp(input, { limitInputPixels: false }).metadata();
    const source = sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS });
    if ((head.width ?? 0) * (head.height ?? 0) > MAX_IMAGE_PIXELS) {
        throw new Error(`The image is ${head.width}x${head.height} px, more than the ${MAX_IMAGE_PIXELS / 1_000_000} megapixel limit. ` +
            "Export the design at 1x, or crop it to the screen you want to compare.");
    }
    const turned = isTurned(head);
    const [meta, { data, info }, clear] = await Promise.all([
        Promise.resolve(head),
        (turned ? source.clone().autoOrient() : source.clone())
            .flatten({ background: "#ffffff" })
            .ensureAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true }),
        head.hasAlpha ? clearShare(source.clone()) : 0,
    ]);
    const image = { data, width: info.width, height: info.height };
    if (meta.format)
        image.format = meta.format;
    if (clear >= CLEAR_SHARE)
        image.clear = clear;
    if (meta.space === "cmyk")
        image.cmyk = true;
    if (meta.format === "jpeg") {
        image.lossy = { chroma: meta.chromaSubsampling ?? "4:2:0" };
        const bytes = typeof input === "string" ? await readFile(input) : input;
        const fit = await fitJpegQuantisation(bytes);
        if (fit) {
            image.quality = fit.quality;
            image.quantTable = fit.table;
            image.quantFitError = fit.error;
            if (jpegIsProgressive(bytes))
                image.progressive = true;
        }
        else {
            const quality = estimateJpegQuality(bytes);
            if (quality !== undefined)
                image.quality = quality;
        }
        // Its compression blocks lie on the stored, turned grid, which a re-encode does not reproduce.
        if (turned)
            image.quantFitError = Infinity;
    }
    else if (meta.format === "webp") {
        const bytes = typeof input === "string" ? await readFile(input) : input;
        // Lossy WebP (VP8) is always 4:2:0; lossless VP8L needs no degradation.
        if (isLossyWebp(bytes)) {
            image.lossy = { chroma: "4:2:0" };
            const header = readVp8Header(bytes);
            if (header)
                image.webp = header;
        }
    }
    return image;
}
/** Put a raw RGBA buffer through the same JPEG loss as a lossy source. */
async function degradeLike(data, width, height, lossy, quality = 90, quantTable = 0, progressive = false) {
    const jpeg = await sharp(data, { raw: { width, height, channels: 4 } })
        .jpeg({
        quality,
        chromaSubsampling: lossy.chroma === "4:4:4" ? "4:4:4" : "4:2:0",
        quantisationTable: quantTable,
        // mozjpeg-style tables come from encoders that also use trellis quantisation and
        // overshoot deringing, which change the decoded pixels; match them as well. Trellis
        // works per scan, so a progressive source needs a progressive re-encode too.
        ...(quantTable !== 0 ? { trellisQuantisation: true, overshootDeringing: true, progressive } : {}),
    })
        .toBuffer();
    const { data: out } = await sharp(jpeg)
        .flatten({ background: "#ffffff" })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
    return out;
}
/** Decode an encoded image to flat RGBA on white. */
async function decodeRgba(encoded) {
    const { data } = await sharp(encoded).flatten({ background: "#ffffff" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return data;
}
/** Side of the blocks lossReproduced inspects (a VP8 macroblock). */
const LOSS_BLOCK = 16;
/** After re-encoding, a block whose mean per-channel difference is at most this (but not 0) holds leftover compression noise. */
const LOSS_NOISE_MEAN = 1.5;
/** Share of the near-equal blocks that must be exactly equal for the loss to count as reproduced. */
const LOSS_EXACT_SHARE = 0.6;
/**
 * True when re-encoding the implementation reproduces the reference's compression exactly.
 * Among the blocks that differ before re-encoding, the same encoder leaves unchanged blocks
 * exactly equal and real changes clearly different; another encoder leaves almost every
 * unchanged block a level or two off. So the blocks that end up exactly equal must outnumber
 * those left with a faint residue. With neither kind (only real changes) it is true.
 */
function lossReproduced(reference, current, degraded) {
    const clear = [];
    const w = Math.min(reference.width, current.width);
    const h = Math.min(reference.height, current.height);
    let faint = 0;
    let exact = 0;
    for (let by = 0; by < h; by += LOSS_BLOCK) {
        for (let bx = 0; bx < w; bx += LOSS_BLOCK) {
            let raw = 0;
            let deg = 0;
            let n = 0;
            for (let y = by; y < Math.min(h, by + LOSS_BLOCK); y++) {
                for (let x = bx; x < Math.min(w, bx + LOSS_BLOCK); x++) {
                    const r = (y * reference.width + x) * 4;
                    const c = (y * current.width + x) * 4;
                    for (let k = 0; k < 3; k++) {
                        raw += Math.abs(reference.data[r + k] - current.data[c + k]);
                        deg += Math.abs(reference.data[r + k] - degraded[c + k]);
                    }
                    n += 3;
                }
            }
            if (raw === 0)
                continue;
            if (deg === 0)
                exact++;
            else if (deg / n <= LOSS_NOISE_MEAN)
                faint++;
            else
                clear.push({ x: bx, y: by, width: LOSS_BLOCK, height: LOSS_BLOCK });
        }
    }
    return { ok: exact + faint === 0 || exact >= LOSS_EXACT_SHARE * (exact + faint), clear };
}
/** True when two lossy images were saved with the same settings, so equal pixels stayed equal. */
function sameLoss(a, b) {
    if (a.format !== b.format || a.lossy?.chroma !== b.lossy?.chroma)
        return false;
    if (a.webp && b.webp)
        return sameVp8(a.webp, b.webp);
    return a.quality === b.quality && a.quantTable === b.quantTable && a.quantFitError === b.quantFitError && a.progressive === b.progressive;
}
/** Copy the top left area two images share from one to the other. */
function copyRows(from, to) {
    const w = Math.min(from.width, to.width);
    for (let y = 0; y < Math.min(from.height, to.height); y++) {
        from.data.copy(to.data, y * to.width * 4, y * from.width * 4, (y * from.width + w) * 4);
    }
}
/**
 * `clean` put through the same loss as the lossy image `source`, and whether that loss was
 * reproduced exactly (if not, compression noise stays in the comparison).
 * A masked area may show other content (an ad), whose ringing would leak into the pixels next to
 * the mask, as they share compression blocks. So `source`'s own pixels are put under the masks first.
 * Only the area both images share is compressed: the encoder of `source` saw exactly that area
 * (a longer page gives other blocks at its bottom and other WebP settings), and a page of any
 * height stays within the format's size limit.
 */
export async function matchLoss(source, clean, masks) {
    const w = Math.min(source.width, clean.width);
    const h = Math.min(source.height, clean.height);
    const cropped = w < clean.width || h < clean.height;
    let pixels = clean;
    if (cropped || masks.length > 0) {
        pixels = { data: Buffer.alloc(w * h * 4), width: w, height: h };
        copyRows(clean, pixels);
    }
    const fromSource = (m, to) => {
        // The same rounding as applyMasks.
        const x0 = Math.max(0, Math.floor(m.x));
        const x1 = Math.min(w, Math.ceil(m.x + m.width));
        const y1 = Math.min(h, Math.ceil(m.y + m.height));
        if (x1 <= x0)
            return;
        for (let y = Math.max(0, Math.floor(m.y)); y < y1; y++) {
            source.data.copy(to, (y * w + x0) * 4, (y * source.width + x0) * 4, (y * source.width + x1) * 4);
        }
    };
    for (const m of masks)
        fromSource(m, pixels.data);
    const fit = source.webp ? await fitWebpQuality(pixels.data, w, h, source.webp) : undefined;
    let out = fit
        ? await decodeRgba(fit.encoded)
        : await degradeLike(pixels.data, w, h, source.lossy ?? { chroma: "4:2:0" }, source.quality, source.quantTable, source.progressive);
    const first = fit && lossReproduced(source, pixels, out);
    let exact = source.format === "webp"
        ? first?.ok === true
        : source.quantFitError !== undefined && source.quantFitError <= QUANT_FIT_TOLERANCE;
    if (source.webp && first && !first.ok && first.clear.length) {
        // WebP compresses each part by how the whole picture looks, so one large change alters all the rest.
        // With the source's own pixels where the page clearly changed, the rest compresses as it did there.
        const like = Buffer.from(pixels.data);
        for (const r of first.clear)
            fromSource(r, like);
        const again = await fitWebpQuality(like, w, h, source.webp);
        const rest = again && (await decodeRgba(again.encoded));
        if (rest && lossReproduced(source, pixels, rest).ok) {
            // What changed is still compared as the page shows it.
            for (const r of first.clear) {
                const [x1, y1] = [Math.min(w, r.x + r.width), Math.min(h, r.y + r.height)];
                for (let y = r.y; y < y1; y++)
                    out.copy(rest, (y * w + r.x) * 4, (y * w + r.x) * 4, (y * w + x1) * 4);
            }
            out = rest;
            exact = true;
        }
    }
    if (!cropped)
        return { data: out, exact };
    const full = { ...clean, data: Buffer.from(clean.data) };
    copyRows({ data: out, width: w, height: h }, full);
    return { data: full.data, exact };
}
export function toPng(data, width, height) {
    return sharp(data, { raw: { width, height, channels: 4 } })
        .png()
        .toBuffer();
}
/**
 * Place the image on the shared canvas. When the sizes already match, the
 * caller's buffer is returned as is unless `copy` is set (needed only when the
 * buffer will be written to, for example by masks).
 */
function padTo(img, width, height, copy) {
    if (img.width === width && img.height === height)
        return copy ? Buffer.from(img.data) : img.data;
    const out = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        out[i * 4] = PAD_COLOR[0];
        out[i * 4 + 1] = PAD_COLOR[1];
        out[i * 4 + 2] = PAD_COLOR[2];
        out[i * 4 + 3] = PAD_COLOR[3];
    }
    for (let y = 0; y < img.height; y++) {
        img.data.copy(out, y * width * 4, y * img.width * 4, (y + 1) * img.width * 4);
    }
    return out;
}
/** Paint masks into every buffer; return how many canvas pixels are masked, and which. */
function applyMasks(buffers, masks, width, height) {
    if (masks.length === 0)
        return { count: 0 };
    const flags = new Uint8Array(width * height);
    for (const m of masks) {
        const x0 = Math.max(0, Math.floor(m.x));
        const y0 = Math.max(0, Math.floor(m.y));
        const x1 = Math.min(width, Math.ceil(m.x + m.width));
        const y1 = Math.min(height, Math.ceil(m.y + m.height));
        for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
                flags[y * width + x] = 1;
                for (const buf of buffers) {
                    const o = (y * width + x) * 4;
                    buf[o] = MASK_COLOR[0];
                    buf[o + 1] = MASK_COLOR[1];
                    buf[o + 2] = MASK_COLOR[2];
                    buf[o + 3] = MASK_COLOR[3];
                }
            }
        }
    }
    let masked = 0;
    for (let i = 0; i < flags.length; i++)
        masked += flags[i];
    return { count: masked, flags };
}
/** Share of `r` (clipped to the canvas) covered by masked pixels. */
function maskedShare(flags, width, height, r) {
    if (!flags)
        return 0;
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(width, Math.ceil(r.x + r.width));
    const y1 = Math.min(height, Math.ceil(r.y + r.height));
    if (x1 <= x0 || y1 <= y0)
        return 0;
    let n = 0;
    for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++)
            n += flags[y * width + x];
    return n / ((x1 - x0) * (y1 - y0));
}
function hex(r, g, b) {
    const h = (n) => Math.round(n).toString(16).padStart(2, "0");
    return `#${h(r)}${h(g)}${h(b)}`;
}
function meanColor(buf, width, rect) {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let y = rect.y; y < rect.y + rect.height; y++) {
        for (let x = rect.x; x < rect.x + rect.width; x++) {
            const o = (y * width + x) * 4;
            r += buf[o];
            g += buf[o + 1];
            b += buf[o + 2];
            n++;
        }
    }
    return n === 0 ? "#000000" : hex(r / n, g / n, b / n);
}
/** Group differing pixels into rectangular regions using a coarse cell grid. */
function findRegions(diffMask, width, height, refBuf, curBuf) {
    const diffColors = new Map();
    const cols = Math.ceil(width / CELL);
    const rows = Math.ceil(height / CELL);
    const counts = new Uint32Array(cols * rows);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (diffMask[y * width + x]) {
                counts[Math.floor(y / CELL) * cols + Math.floor(x / CELL)]++;
            }
        }
    }
    const seen = new Uint8Array(cols * rows);
    const regions = [];
    for (let start = 0; start < counts.length; start++) {
        if (seen[start] || counts[start] < MIN_CELL_PIXELS)
            continue;
        const cells = [];
        const queue = [start];
        seen[start] = 1;
        while (queue.length > 0) {
            const c = queue.pop();
            cells.push(c);
            const cx = c % cols;
            const cy = Math.floor(c / cols);
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    const nx = cx + dx;
                    const ny = cy + dy;
                    if (nx < 0 || ny < 0 || nx >= cols || ny >= rows)
                        continue;
                    const n = ny * cols + nx;
                    if (seen[n] || counts[n] < MIN_CELL_PIXELS)
                        continue;
                    seen[n] = 1;
                    queue.push(n);
                }
            }
        }
        let minX = width;
        let minY = height;
        let maxX = -1;
        let maxY = -1;
        let diffPixels = 0;
        const refSum = [0, 0, 0];
        const curSum = [0, 0, 0];
        for (const c of cells) {
            const x0 = (c % cols) * CELL;
            const y0 = Math.floor(c / cols) * CELL;
            for (let y = y0; y < Math.min(y0 + CELL, height); y++) {
                for (let x = x0; x < Math.min(x0 + CELL, width); x++) {
                    if (!diffMask[y * width + x])
                        continue;
                    diffPixels++;
                    const o = (y * width + x) * 4;
                    for (let k = 0; k < 3; k++) {
                        refSum[k] += refBuf[o + k];
                        curSum[k] += curBuf[o + k];
                    }
                    if (x < minX)
                        minX = x;
                    if (x > maxX)
                        maxX = x;
                    if (y < minY)
                        minY = y;
                    if (y > maxY)
                        maxY = y;
                }
            }
        }
        const rect = {
            x: minX,
            y: minY,
            width: maxX - minX + 1,
            height: maxY - minY + 1,
        };
        const region = {
            ...rect,
            diffPixels,
            density: diffPixels / (rect.width * rect.height),
            referenceMeanColor: meanColor(refBuf, width, rect),
            currentMeanColor: meanColor(curBuf, width, rect),
        };
        regions.push(region);
        diffColors.set(region, {
            ref: refSum.map((v) => v / Math.max(1, diffPixels)),
            cur: curSum.map((v) => v / Math.max(1, diffPixels)),
        });
    }
    regions.sort((a, b) => b.diffPixels - a.diffPixels);
    let droppedPixels = 0;
    for (const r of regions.slice(MAX_REGIONS))
        droppedPixels += r.diffPixels;
    return { regions: regions.slice(0, MAX_REGIONS), total: regions.length, droppedPixels, diffColors };
}
/** Fewer differing pixels than this over a text beside a changed border say nothing about the text. */
const MIN_TEXT_PIXELS = 12;
/** The differing pixels inside `box` as a region of their own, or undefined when there are only a stray few. */
function regionAt(mask, width, height, refBuf, curBuf, box) {
    const b = clipTo(box, width, height);
    let [x0, y0, x1, y1, n] = [Infinity, Infinity, -1, -1, 0];
    const colors = { ref: [0, 0, 0], cur: [0, 0, 0] };
    for (let y = b.y; y < b.y + b.height; y++) {
        for (let x = b.x; x < b.x + b.width; x++) {
            if (!mask[y * width + x])
                continue;
            n++;
            [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
            for (let k = 0; k < 3; k++) {
                colors.ref[k] += refBuf[(y * width + x) * 4 + k];
                colors.cur[k] += curBuf[(y * width + x) * 4 + k];
            }
        }
    }
    if (n < MIN_TEXT_PIXELS)
        return undefined;
    const rect = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
    return {
        region: { ...rect, diffPixels: n, density: n / (rect.width * rect.height), referenceMeanColor: meanColor(refBuf, width, rect), currentMeanColor: meanColor(curBuf, width, rect) },
        colors: { ref: colors.ref.map((v) => v / n), cur: colors.cur.map((v) => v / n) },
    };
}
const rgbOf = (hexColor) => [1, 3, 5].map((i) => parseInt(hexColor.slice(i, i + 2), 16));
/**
 * The element whose own flat background is another colour in the reference, when that is what makes a
 * region differ: nearly all its differing pixels go from one colour to one other, the first is the
 * background of a box around them, and the rest of that box shows the same change.
 */
function flatRepaint(mask, w, h, ref, cur, r, elements, pageColors) {
    const at = (buf, i) => (buf[i * 4] << 16) | (buf[i * 4 + 1] << 8) | buf[i * 4 + 2];
    const pairs = new Map();
    let total = 0;
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            const i = y * w + x;
            if (!mask[i])
                continue;
            total++;
            const k = at(cur, i) * 0x1000000 + at(ref, i);
            const p = pairs.get(k);
            if (!p)
                pairs.set(k, { n: 1, x0: x, y0: y, x1: x, y1: y });
            else {
                p.n++;
                p.x0 = Math.min(p.x0, x);
                p.x1 = Math.max(p.x1, x);
                p.y0 = Math.min(p.y0, y);
                p.y1 = Math.max(p.y1, y);
            }
        }
    }
    let best;
    for (const e of pairs)
        if (!best || e[1].n > best[1].n)
            best = e;
    if (!best || best[1].n < 64 || best[1].n < 0.7 * total)
        return undefined;
    const [now, then] = [Math.floor(best[0] / 0x1000000), best[0] % 0x1000000];
    const p = best[1];
    const near = (c, rgb) => Math.abs((c >> 16) - rgb[0]) + Math.abs(((c >> 8) & 255) - rgb[1]) + Math.abs((c & 255) - rgb[2]) <= 4;
    const filled = (e) => {
        const c = parseCssColor(e.style.backgroundColor);
        return !!c && c.alpha > 0.99 && near(now, c.rgb);
    };
    /** Whether a box shows its new colour nearly everywhere, and is not simply gone from there. */
    const changed = (box, least = 100) => {
        let [of, same] = [0, 0];
        for (let y = Math.max(0, Math.ceil(box.y)); y < Math.min(h, box.y + box.height); y += 2) {
            for (let x = Math.max(0, Math.ceil(box.x)); x < Math.min(w, box.x + box.width); x += 2) {
                if (at(cur, y * w + x) !== now)
                    continue;
                of++;
                if (at(ref, y * w + x) === then)
                    same++;
            }
        }
        // In the colour of what lies around it there, it is not repainted: it is not there, or elsewhere.
        let [around, behind] = [0, 0];
        const [l, t, e, b] = [Math.floor(box.x) - 3, Math.floor(box.y) - 3, Math.ceil(box.x + box.width) + 2, Math.ceil(box.y + box.height) + 2];
        const ring = (x, y) => {
            if (x < 0 || y < 0 || x >= w || y >= h)
                return;
            around++;
            if (at(ref, y * w + x) === then)
                behind++;
        };
        for (let x = l; x <= e; x++) {
            ring(x, t);
            ring(x, b);
        }
        for (let y = t + 1; y < b; y++) {
            ring(l, y);
            ring(e, y);
        }
        return !(around > 0 && behind >= 0.5 * around) && of >= least && same >= 0.8 * of;
    };
    const text = (c) => hex(c >> 16, (c >> 8) & 255, c & 255);
    const found = { ref: text(then), cur: text(now), now, then };
    const owner = elements
        .filter((e) => filled(e) && e.box.x <= p.x0 + 1 && e.box.y <= p.y0 + 1 && e.box.x + e.box.width >= p.x1 && e.box.y + e.box.height >= p.y1)
        .reduce((s, e) => (!s || e.box.width * e.box.height <= s.box.width * s.box.height ? e : s), undefined);
    if (owner && changed(owner.box))
        return { ...found, el: owner, selector: owner.selector, more: 0 };
    /** How many of the pixels with this change lie where `inside` says. */
    const share = (inside) => {
        let n = 0;
        for (let y = p.y0; y <= p.y1; y++) {
            for (let x = p.x0; x <= p.x1; x++) {
                const i = y * w + x;
                if (mask[i] && at(cur, i) === now && at(ref, i) === then && inside(x, y))
                    n++;
            }
        }
        return n / p.n;
    };
    const holds = (b, x, y) => x >= b.x - 1 && x <= b.x + b.width && y >= b.y - 1 && y <= b.y + b.height;
    // Several boxes of one kind (the cards of a row, the cells of a table head) differ as one region.
    const alike = elements.filter((e) => filled(e) && e.box.x < p.x1 && e.box.y < p.y1 && e.box.x + e.box.width > p.x0 && e.box.y + e.box.height > p.y0 && changed(e.box, 40));
    const group = alike.filter((e) => e.tag === alike[0].tag && e.parent === alike[0].parent);
    if (group.length > 1 && share((x, y) => group.some((e) => holds(e.box, x, y))) >= 0.9)
        return { ...found, el: group[0], selector: group[0].selector, more: group.length - 1 };
    // What no box fills is the page itself, when it has that colour. Otherwise ::before or a gradient paints there.
    const paper = pageColors?.length ? pageColors.map((c) => parseCssColor(c)?.rgb) : pageColors ? [[255, 255, 255]] : undefined;
    if (paper && !paper.some((c) => !c || near(now, c)))
        return undefined;
    const boxes = elements.filter((e) => (parseCssColor(e.style.backgroundColor)?.alpha ?? 0) > 0 || /^(img|svg|canvas|video|iframe|input|select|textarea)$/i.test(e.tag));
    // To the pixel here: between many cards with narrow gaps, a border of one pixel around each is a good part of the page.
    const on = (b, x, y) => x + 0.5 >= b.x && x + 0.5 < b.x + b.width && y + 0.5 >= b.y && y + 0.5 < b.y + b.height;
    if (p.n >= 1000 && share((x, y) => !boxes.some((e) => on(e.box, x, y))) >= 0.95) {
        let [of, same] = [0, 0];
        for (let y = 1; y < h; y += 7) {
            for (let x = 1; x < w; x += 7) {
                if (at(cur, y * w + x) !== now || boxes.some((e) => holds(e.box, x, y)))
                    continue;
                of++;
                if (at(ref, y * w + x) === then)
                    same++;
            }
        }
        if (of >= 0.05 * (w / 7) * (h / 7) && same >= 0.8 * of)
            return { ...found, selector: "body", more: 0 };
    }
    return undefined;
}
/**
 * Takes the pixels out of `left` that a new background explains: the background itself, and what is
 * drawn over it in part (the soft edges of letters, a shadow). What stays differs for another reason.
 */
function takeRepaint(left, w, ref, cur, r, { now, then }) {
    const d = [16, 8, 0].map((k) => ((then >> k) & 255) - ((now >> k) & 255));
    for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
            const i = y * w + x;
            if (!left[i])
                continue;
            const c = [0, 1, 2].map((k) => ref[i * 4 + k] - cur[i * 4 + k]);
            // Letters may be drawn with another share of the background in each colour channel.
            if (c.some((v) => v !== 0) && c.every((v, k) => (d[k] > 0 ? v >= -6 && v <= d[k] + 6 : v <= 6 && v >= d[k] - 6)))
                left[i] = 0;
        }
    }
}
const NOTHING_ELSE = " What lies on it is not what changed.";
function repaintFinding({ el, selector, more, ref, cur }, region, share) {
    return {
        key: `color|${selector}|background-color`,
        category: "color",
        severity: share === "low" ? "medium" : share,
        confidence: "medium",
        basis: "estimated",
        region: { x: region.x, y: region.y, width: region.width, height: region.height },
        element: selector,
        property: "background-color",
        expected: `background-color ≈ ${ref}`,
        actual: `background-color ${cur}${el ? ` (${el.style.backgroundColor})` : ""}`,
        suggestion: `Set background-color of ${el ? selector : "the page (html or body)"} to ${ref}${more ? `, and of the ${more} like it beside it` : ""}.${NOTHING_ELSE}`,
    };
}
/** What differs along the edge of a box that is itself in place. */
function edgeFinding(o, share) {
    const { el, kind, region, colors } = o;
    const rest = "The box and what is in it are in place: do not change its text, size or padding for this.";
    if (colors) {
        const far = channelDistance(rgbOf(colors.ref), rgbOf(colors.cur)) >= CLEAR_COLOR_DISTANCE;
        return {
            key: `color|${el.selector}|border-color`,
            category: "color",
            severity: far ? (share === "high" ? "high" : "medium") : "low",
            confidence: "medium",
            basis: "estimated",
            region,
            element: el.selector,
            property: "border-color",
            expected: `border-color ≈ ${colors.ref}`,
            actual: `border-color ${colors.cur}`,
            suggestion: `Set border-color of ${el.selector} to ${colors.ref}. ${rest}`,
        };
    }
    const where = kind === "outside" ? "around the edge" : kind === "inside" ? "along the inner edge" : "on the border";
    const maybe = kind === "outside" ? "its box-shadow, outline or a filter" : kind === "inside" ? "an inset box-shadow, another border width or a gradient" : "its border style, width or colour";
    return {
        key: `visual-difference|${el.selector}|edge`,
        category: "visual-difference",
        severity: share === "low" ? "medium" : share,
        confidence: "medium",
        basis: "measured",
        region,
        element: el.selector,
        expected: `The look ${where} of ${el.selector} as in the reference`,
        actual: `The pixels ${where} of ${el.selector} differ`,
        suggestion: `Compare ${el.selector} with the reference ${where}: this can be ${maybe}. An image does not tell which, nor its exact values. ${rest}`,
    };
}
/** Largest per-channel difference between two RGB triples. */
function channelDistance(a, b) {
    return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}
/**
 * Severity of one pixel region. Share of the canvas alone would leave a
 * fully recoloured badge or button "low" on a large page, so a dense region
 * of real size counts as well. Sparse regions (anti-aliasing, sub-pixel text
 * shifts) stay low unless they are a large share of the page.
 */
function severityFor(r, totalPixels) {
    const share = r.diffPixels / totalPixels;
    if (share >= 0.02 || r.diffPixels >= 20000)
        return "high";
    if (share >= 0.003 || (r.diffPixels >= 800 && r.density >= 0.25))
        return "medium";
    return "low";
}
const rank = { high: 0, medium: 1, low: 2 };
function union(a, b) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return {
        x,
        y,
        width: Math.max(a.x + a.width, b.x + b.width) - x,
        height: Math.max(a.y + a.height, b.y + b.height) - y,
    };
}
/**
 * Merge findings that share a key (two diff regions over one element, or an element finding
 * and a region finding for the same thing), so one fix is listed and scored once. The first
 * finding keeps its place; the text of the more severe one wins, with the highest severity
 * and confidence, and the regions are joined.
 */
export function dedupeByKey(findings) {
    const merged = new Map();
    for (const f of findings) {
        const p = merged.get(f.key);
        if (!p) {
            merged.set(f.key, { ...f });
            continue;
        }
        const next = { ...(rank[f.severity] < rank[p.severity] ? f : p) };
        next.severity = rank[f.severity] < rank[p.severity] ? f.severity : p.severity;
        next.confidence = rank[f.confidence] < rank[p.confidence] ? f.confidence : p.confidence;
        const region = p.region && f.region ? union(p.region, f.region) : (p.region ?? f.region);
        if (region)
            next.region = region;
        else
            delete next.region;
        merged.set(f.key, next);
    }
    return [...merged.values()];
}
/**
 * The reference-position box of a position finding: the area the element left. analyze.ts
 * writes expected "top-left ≈ (x, y)" and actual "top-left (x, y)", so the shift is their
 * difference, applied to the finding's (current) region. Undefined for anything else.
 */
export function vacatedBox(f) {
    if (f.category !== "position" || !f.region)
        return undefined;
    const num = "(-?\\d+(?:\\.\\d+)?)";
    const exp = new RegExp(`top-left ≈ \\(${num}, ${num}\\)`).exec(f.expected);
    const act = new RegExp(`top-left \\(${num}, ${num}\\)`).exec(f.actual);
    if (!exp || !act)
        return undefined;
    const dx = Number(exp[1]) - Number(act[1]);
    const dy = Number(exp[2]) - Number(act[2]);
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0))
        return undefined;
    return { ...f.region, x: f.region.x + dx, y: f.region.y + dy };
}
/** Largest pixel delta for which a lossy reference caps a geometry finding at low confidence. */
export const LOSSY_SMALL_DELTA_PX = 6;
const LOSSY_CAPPED = new Set(["spacing", "position", "border-radius"]);
/**
 * A lossy JPEG or WebP reference blurs edges by a pixel or two, so a small estimated
 * spacing, position or radius delta read off it is uncertain. Such a finding keeps its
 * severity (the loop still sees it) but gets low confidence. The delta is read from the
 * numbers in `expected` and `actual`, which analyze.ts writes in the same order
 * ("padding top ≈ 24px, left ≈ 24px" / "padding top 12px, left 12px", "top-left ≈ (x, y)" /
 * "top-left (x, y)", "border-radius ≈ 10px" / "border-radius 4px"). A finding whose numbers
 * do not pair up is left unchanged.
 */
export function capLossyConfidence(f) {
    if (!LOSSY_CAPPED.has(f.category) || f.basis !== "estimated" || f.confidence === "low")
        return f;
    const nums = (s) => [...s.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
    const exp = nums(f.expected);
    const act = nums(f.actual);
    if (exp.length === 0 || exp.length !== act.length)
        return f;
    const delta = Math.max(...exp.map((v, i) => Math.abs(v - act[i])));
    return delta <= LOSSY_SMALL_DELTA_PX ? { ...f, confidence: "low" } : f;
}
/** Differing pixels whose mean colours are this close (per channel) show a pattern change, not a colour change. */
const SAME_COLOR_DISTANCE = 6;
/** Differing pixels whose mean colours are this far apart show a clearly visible colour change... */
const CLEAR_COLOR_DISTANCE = 48;
/** ...when there are at least this many of them. */
const CLEAR_COLOR_MIN_PIXELS = 150;
/** A straight run of differing pixels at least this long on an element counts as a changed edge. */
const EDGE_MIN_RUN = 32;
/** Largest offset (px) tried when checking whether a region's content only moved. */
const MAX_SHIFT = 3;
/** Regions larger than this (px) are searched for a small shift on a sampled grid. */
const MAX_SHIFT_AREA = 100_000;
/** Every offset up to MAX_SHIFT px, the smallest move first. */
const SHIFTS = Array.from({ length: (2 * MAX_SHIFT + 1) ** 2 }, (_, i) => ({
    dx: (i % (2 * MAX_SHIFT + 1)) - MAX_SHIFT,
    dy: Math.floor(i / (2 * MAX_SHIFT + 1)) - MAX_SHIFT,
}))
    .filter((s) => s.dx !== 0 || s.dy !== 0)
    .sort((a, b) => Math.abs(a.dx) + Math.abs(a.dy) - Math.abs(b.dx) - Math.abs(b.dy));
/** Largest per-channel difference between two #rrggbb colours. */
function meanDistance(a, b) {
    const rgb = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
    return channelDistance(rgb(a), rgb(b));
}
/**
 * The offset (in the current image) by which the region's content moved, when it only moved
 * by up to MAX_SHIFT px: shifting by it must explain at least 75% of the difference. When
 * several offsets explain it equally (a rule across the page), the smallest one is returned.
 */
export function estimateShift(ref, cur, width, height, region) {
    const x0 = Math.max(0, region.x - MAX_SHIFT);
    const y0 = Math.max(0, region.y - MAX_SHIFT);
    const x1 = Math.min(width, region.x + region.width + MAX_SHIFT);
    const y1 = Math.min(height, region.y + region.height + MAX_SHIFT);
    // A large region is sampled on a grid of about MAX_SHIFT_AREA points; each sample still
    // compares a pixel with its exact neighbour at the offset, so a 1px move is found as well.
    const area = (x1 - x0) * (y1 - y0);
    const step = area > MAX_SHIFT_AREA ? Math.ceil(Math.sqrt(area / MAX_SHIFT_AREA)) : 1;
    // Stops early once the error passes `bound`: only the best offset matters.
    let limit = Infinity;
    const error = (dx, dy, bound = Infinity) => {
        let e = 0;
        let skipped = 0;
        // What lies there is counted all the same: a line that is all there is to see did not move out of the picture.
        const skip = (x, y) => {
            const i = (y * width + x) * 4;
            for (let k = 0; k < 3; k++)
                skipped += Math.abs(ref[i + k] - cur[i + k]);
        };
        for (let y = y0; y < y1 && e <= bound; y += step) {
            const cy = Math.min(height - 1, Math.max(0, y + dy));
            // What a move by one pixel uncovers at the canvas edge is on neither picture. A wider strip could be a bar.
            if (cy !== y + dy && Math.abs(dy) === 1) {
                for (let x = x0; x < x1; x += step)
                    skip(x, y);
                continue;
            }
            for (let x = x0; x < x1; x += step) {
                const cx = Math.min(width - 1, Math.max(0, x + dx));
                if (cx !== x + dx && Math.abs(dx) === 1) {
                    skip(x, y);
                    continue;
                }
                const a = (y * width + x) * 4;
                const b = (cy * width + cx) * 4;
                e += Math.abs(ref[a] - cur[b]) + Math.abs(ref[a + 1] - cur[b + 1]) + Math.abs(ref[a + 2] - cur[b + 2]);
            }
        }
        return skipped > limit ? Infinity : e;
    };
    // The reverse: the current pixels must come from the reference as well. At the canvas edge an
    // offset can push an extra bar out of the window, which leaves no error but moved nothing.
    // Pixels whose source lies outside the canvas say nothing and are skipped, so such a bar is
    // left with no difference explained.
    const cameFrom = (dx, dy) => {
        let moved = 0;
        let inPlace = 0;
        for (let y = y0; y < y1; y += step) {
            const sy = y - dy;
            if (sy < 0 || sy >= height)
                continue;
            for (let x = x0; x < x1; x += step) {
                const sx = x - dx;
                if (sx < 0 || sx >= width)
                    continue;
                const a = (y * width + x) * 4;
                const b = (sy * width + sx) * 4;
                for (let k = 0; k < 3; k++) {
                    moved += Math.abs(ref[b + k] - cur[a + k]);
                    inPlace += Math.abs(ref[a + k] - cur[a + k]);
                }
            }
        }
        return inPlace > 0 && moved <= 0.25 * inPlace;
    };
    const still = error(0, 0);
    if (still === 0)
        return undefined;
    limit = 0.25 * still;
    let best;
    for (const { dx, dy } of SHIFTS) {
        const e = error(dx, dy, best ? best.e : 0.25 * still);
        if (e <= 0.25 * still && (!best || e < best.e) && cameFrom(dx, dy))
            best = { dx, dy, e };
    }
    return best && best.e <= 0.25 * still ? { dx: best.dx, dy: best.dy } : undefined;
}
/** Largest whole-page offset (px) between a lossy reference and the implementation that is undone before re-encoding. */
const GLOBAL_SHIFT = 2;
/**
 * Sum of the three channel differences above which two pixels differ (an edge, or no match) in
 * globalOffset. High, as the reference's compression noise along edges is compared with the
 * implementation's clean pixels.
 */
const GLOBAL_EDGE_LEVEL = 96;
/** Share of the reference's edge pixels the best offset must match (see globalOffset). */
const GLOBAL_MATCH_SHARE = 0.5;
/** The best offset must match this many times as many edge pixels as comparing in place. */
const GLOBAL_GAIN_RATIO = 1.4;
/** And this share of the edge pixels more. */
const GLOBAL_GAIN_SHARE = 0.15;
/** Or leave at most this share of the mismatches comparing in place leaves... */
const GLOBAL_MISMATCH_SHARE = 0.5;
/** ...while matching at least this share of the edge pixels more. */
const GLOBAL_MIN_GAIN = 0.05;
/** Fewest sampled edge pixels globalOffset decides on. */
const GLOBAL_MIN_EDGES = 500;
/** Pixels sampled for globalOffset, about. */
const GLOBAL_SHIFT_SAMPLES = 250_000;
/**
 * The offset (dx, dy) by which the whole implementation is drawn off a same-size reference
 * (reference pixel (x, y) shows implementation pixel (x + dx, y + dy)), up to GLOBAL_SHIFT px,
 * or undefined when the two line up or no single offset explains them. Decided on the
 * reference's edge pixels (where it changes from one pixel to the next), the only ones an
 * offset can tell apart: the best offset must match at least half of them, and either clearly
 * more than comparing in place does or leave at most half its mismatches. A local change (a recoloured area, new text) matches at no
 * offset, and content that moved in one part of the page leaves the rest matching in place,
 * so neither passes for a page offset.
 */
export function globalOffset(reference, current) {
    if (reference.width !== current.width || reference.height !== current.height)
        return undefined;
    const { width: w, height: h } = current;
    const m = GLOBAL_SHIFT;
    if (w <= 4 * m || h <= 4 * m)
        return undefined;
    const step = Math.max(1, Math.round(Math.sqrt(((w - 2 * m) * (h - 2 * m)) / GLOBAL_SHIFT_SAMPLES)));
    const ref = reference.data;
    const cur = current.data;
    const diff = (a, buf, b) => Math.abs(ref[a] - buf[b]) + Math.abs(ref[a + 1] - buf[b + 1]) + Math.abs(ref[a + 2] - buf[b + 2]);
    const edges = [];
    for (let y = m; y < h - m; y += step) {
        for (let x = m; x < w - m; x += step) {
            const a = (y * w + x) * 4;
            if (diff(a, ref, a + 4) > GLOBAL_EDGE_LEVEL ||
                diff(a, ref, a - 4) > GLOBAL_EDGE_LEVEL ||
                diff(a, ref, a + 4 * w) > GLOBAL_EDGE_LEVEL ||
                diff(a, ref, a - 4 * w) > GLOBAL_EDGE_LEVEL)
                edges.push(a);
        }
    }
    if (edges.length < GLOBAL_MIN_EDGES)
        return undefined;
    const matched = (dx, dy) => {
        const o = (dy * w + dx) * 4;
        let n = 0;
        for (const a of edges)
            if (diff(a, cur, a + o) <= GLOBAL_EDGE_LEVEL)
                n++;
        return n;
    };
    const still = matched(0, 0);
    let best;
    for (let dy = -m; dy <= m; dy++) {
        for (let dx = -m; dx <= m; dx++) {
            if (dx === 0 && dy === 0)
                continue;
            const n = matched(dx, dy);
            if (!best || n > best.n)
                best = { dx, dy, n };
        }
    }
    if (!best)
        return undefined;
    const e = edges.length;
    // Text, thin lines: the offset matches clearly more edge pixels than comparing in place.
    const gain = best.n >= GLOBAL_GAIN_RATIO * still && best.n - still >= GLOBAL_GAIN_SHARE * e;
    // Thick flat shapes still match along the offset's direction in place; the offset must then
    // leave at most half the mismatches comparing in place leaves.
    const fewer = e - best.n <= GLOBAL_MISMATCH_SHARE * (e - still) && best.n - still >= GLOBAL_MIN_GAIN * e;
    const ok = best.n >= GLOBAL_MATCH_SHARE * e && (gain || fewer);
    return ok ? { dx: best.dx, dy: best.dy } : undefined;
}
/** RGBA pixels moved so that output (x, y) is input (x + dx, y + dy), edge pixels repeated. */
export function offsetPixels(data, width, height, dx, dy) {
    const out = Buffer.alloc(width * height * 4);
    // Columns [x0, x1) read their own source column; the ones outside repeat the edge pixel.
    const x0 = Math.max(0, -dx);
    const x1 = Math.min(width, width - dx);
    for (let y = 0; y < height; y++) {
        const sy = Math.min(height - 1, Math.max(0, y + dy));
        const row = y * width * 4;
        const src = sy * width * 4;
        if (x1 > x0)
            data.copy(out, row + x0 * 4, src + (x0 + dx) * 4, src + (x1 + dx) * 4);
        for (let x = 0; x < width; x++) {
            if (x === x0 && x1 > x0)
                x = x1;
            if (x >= width)
                break;
            const sx = Math.min(width - 1, Math.max(0, x + dx));
            data.copy(out, row + x * 4, src + sx * 4, src + sx * 4 + 4);
        }
    }
    return out;
}
/** Share of the in-place error that a half-pixel offset must stay under (see halfShifted). */
const HALF_SHIFT_SHARE = 0.6;
/** Neighbour sets whose average draws content half a pixel off (right, down, or both). */
const HALF_SHIFT_KERNELS = [
    [[0, 0], [1, 0]],
    [[0, 0], [0, 1]],
    [[0, 0], [1, 0], [0, 1], [1, 1]],
];
/**
 * The region's reference pixels are the implementation's drawn half a pixel off (a fractional
 * left or transform): the average of two or four neighbouring implementation pixels removes
 * at least 40% of the difference. Re-rasterised glyphs are no exact average of their old pixels,
 * so the bar is looser than estimateShift's. Used only for the page-level summary over regions
 * that low element findings already cover, which must not count a sub-pixel offset as a
 * repeated change. Large regions are sampled on a grid.
 */
export function halfShifted(ref, cur, width, height, region) {
    const x0 = Math.max(0, region.x - 1);
    const y0 = Math.max(0, region.y - 1);
    const x1 = Math.min(width, region.x + region.width + 1);
    const y1 = Math.min(height, region.y + region.height + 1);
    const area = (x1 - x0) * (y1 - y0);
    if (area <= 0)
        return false;
    const step = area > MAX_SHIFT_AREA ? Math.ceil(Math.sqrt(area / MAX_SHIFT_AREA)) : 1;
    const px = (x, y) => (Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4;
    const error = (kernel, ox, oy) => {
        let e = 0;
        for (let y = y0; y < y1; y += step) {
            for (let x = x0; x < x1; x += step) {
                const a = (y * width + x) * 4;
                for (let c = 0; c < 3; c++) {
                    let s = 0;
                    for (const [kx, ky] of kernel)
                        s += cur[px(x + ox + kx, y + oy + ky) + c];
                    e += Math.abs(ref[a + c] - s / kernel.length);
                }
            }
        }
        return e;
    };
    const still = error([[0, 0]], 0, 0);
    if (still === 0)
        return false;
    for (const kernel of HALF_SHIFT_KERNELS) {
        // Base offsets -1 and 0 cover a half-pixel offset in either direction on each axis.
        for (const oy of kernel.some(([, ky]) => ky) ? [-1, 0] : [0]) {
            for (const ox of kernel.some(([kx]) => kx) ? [-1, 0] : [0]) {
                if (error(kernel, ox, oy) <= HALF_SHIFT_SHARE * still)
                    return true;
            }
        }
    }
    return false;
}
/** "1px right and 2px down" for a shift of (1, 2). */
function describeShift(s) {
    const parts = [];
    if (s.dx)
        parts.push(`${Math.abs(s.dx)}px ${s.dx > 0 ? "right" : "left"}`);
    if (s.dy)
        parts.push(`${Math.abs(s.dy)}px ${s.dy > 0 ? "down" : "up"}`);
    return parts.join(" and ");
}
/** A line is at most this many pixels thick; thicker runs are areas or text. */
const LINE_MAX_THICKNESS = 3;
/**
 * Longest thin straight line of set pixels of `mask` inside `r`: a horizontal run of pixels
 * whose vertical extent is at most LINE_MAX_THICKNESS, or the same turned 90 degrees. A
 * moved border or box side gives one; changed text and filled areas give thick blobs.
 */
export function longestRun(mask, width, r) {
    const w = r.width;
    const h = r.height;
    const at = (x, y) => mask[(r.y + y) * width + r.x + x] === 1;
    // Length of the vertical and horizontal segment each set pixel belongs to.
    const vLen = new Uint16Array(w * h);
    const hLen = new Uint16Array(w * h);
    for (let x = 0; x < w; x++) {
        for (let y = 0; y < h;) {
            if (!at(x, y)) {
                y++;
                continue;
            }
            let e = y;
            while (e < h && at(x, e))
                e++;
            for (let k = y; k < e; k++)
                vLen[k * w + x] = Math.min(65535, e - y);
            y = e;
        }
    }
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w;) {
            if (!at(x, y)) {
                x++;
                continue;
            }
            let e = x;
            while (e < w && at(e, y))
                e++;
            for (let k = x; k < e; k++)
                hLen[y * w + k] = Math.min(65535, e - x);
            x = e;
        }
    }
    let best = 0;
    for (let y = 0; y < h; y++) {
        let run = 0;
        for (let x = 0; x < w; x++) {
            const v = vLen[y * w + x];
            run = v > 0 && v <= LINE_MAX_THICKNESS ? run + 1 : 0;
            if (run > best)
                best = run;
        }
    }
    for (let x = 0; x < w; x++) {
        let run = 0;
        for (let y = 0; y < h; y++) {
            const v = hLen[y * w + x];
            run = v > 0 && v <= LINE_MAX_THICKNESS ? run + 1 : 0;
            if (run > best)
                best = run;
        }
    }
    return best;
}
/** Elements with at least this share of their box under masks are not analysed. */
const MASKED_ELEMENT_SHARE = 0.9;
/** Estimated categories capped when the reference's JPEG or WebP loss cannot be reproduced. */
const NOISY_CAPPED = new Set(["color", "border-radius", "spacing", "position", "content"]);
/** On a noisy reference, colours this close (largest channel difference) may be compression noise. */
const NOISY_COLOR_DISTANCE = 24;
/**
 * An estimated finding read off a reference whose compression noise stays in the comparison
 * gets low confidence and low severity: noise in blocks and corners makes up radii, paddings
 * and text differences of many pixels (a 12px radius read as 0px), so the estimate is no
 * evidence of a real change. Only a clearly different colour keeps its severity, as noise
 * shifts a colour by a few levels, not by a different hue.
 */
function capNoisy(f, recoloured = false, clear = NOISY_COLOR_DISTANCE) {
    if (f.basis !== "estimated" || !NOISY_CAPPED.has(f.category))
        return f;
    if (f.category === "color") {
        // Most of the element's area clearly changed colour: compression noise does not do that.
        if (recoloured)
            return { ...f, confidence: "low" };
        const rgb = (s) => {
            const m = /#([0-9a-f]{6})\b/i.exec(s);
            return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : undefined;
        };
        const a = rgb(f.expected);
        const b = rgb(f.actual);
        if (a && b && channelDistance(a, b) > clear)
            return { ...f, confidence: "low" };
    }
    return { ...f, confidence: "low", severity: "low" };
}
/** A pixel whose largest channel difference reaches this is clearly recoloured, not compression noise. */
const RECOLOUR_LEVEL = 12;
/** Share of a region's pixels that must be clearly recoloured (see recolouredArea). */
const RECOLOUR_SHARE = 0.3;
/**
 * True when a large part of `r` changed colour by more than compression noise does: at least
 * CLEAR_COLOR_MIN_PIXELS pixels and RECOLOUR_SHARE of the region differ by RECOLOUR_LEVEL or
 * more in some channel. Encoder noise stays a few levels off on flat areas and only reaches
 * that far on a thin fringe along edges; a new background moves the whole area.
 */
function recolouredArea(ref, cur, width, height, r) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(width, Math.ceil(r.x + r.width));
    const y1 = Math.min(height, Math.ceil(r.y + r.height));
    const area = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    if (area < CLEAR_COLOR_MIN_PIXELS)
        return false;
    let n = 0;
    for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
            const i = (y * width + x) * 4;
            if (Math.abs(ref[i] - cur[i]) >= RECOLOUR_LEVEL ||
                Math.abs(ref[i + 1] - cur[i + 1]) >= RECOLOUR_LEVEL ||
                Math.abs(ref[i + 2] - cur[i + 2]) >= RECOLOUR_LEVEL)
                n++;
        }
    }
    return n >= CLEAR_COLOR_MIN_PIXELS && n >= RECOLOUR_SHARE * area;
}
/** The mean colour of every `size` px cell of an RGBA image, as a small opaque RGBA image. */
function cellMeans(buf, width, height, size) {
    const cols = Math.ceil(width / size);
    const rows = Math.ceil(height / size);
    const out = Buffer.alloc(cols * rows * 4, 255);
    for (let cy = 0; cy < rows; cy++) {
        for (let cx = 0; cx < cols; cx++) {
            const sum = [0, 0, 0];
            let n = 0;
            for (let y = cy * size; y < Math.min(height, (cy + 1) * size); y++) {
                for (let x = cx * size; x < Math.min(width, (cx + 1) * size); x++) {
                    const i = (y * width + x) * 4;
                    for (let k = 0; k < 3; k++)
                        sum[k] += buf[i + k];
                    n++;
                }
            }
            for (let k = 0; k < 3; k++)
                out[(cy * cols + cx) * 4 + k] = Math.round(sum[k] / n);
        }
    }
    return out;
}
/** Compression keeps the mean colour of a cell to within a level or two; a real change moves it by at least this. */
const CELL_MEAN_LEVEL = 3;
/**
 * The `size` px cells (1 = changed, row by row) whose mean colour differs at the pixelmatch
 * `threshold`. Averaging cancels the ringing a lossy encoder leaves along edges.
 */
function changedCells(ref, cur, width, height, size, threshold) {
    const cols = Math.ceil(width / size);
    const rows = Math.ceil(height / size);
    const a = cellMeans(ref, width, height, size);
    const b = cellMeans(cur, width, height, size);
    const out = Buffer.alloc(cols * rows * 4);
    pixelmatch(a, b, out, cols, rows, { threshold, includeAA: true, diffMask: true });
    const flags = new Uint8Array(cols * rows);
    for (let i = 0; i < flags.length; i++) {
        const o = i * 4;
        // Near black, a single level already passes the threshold.
        if (out[o + 3] && channelDistance([...a.subarray(o, o + 3)], [...b.subarray(o, o + 3)]) >= CELL_MEAN_LEVEL)
            flags[i] = 1;
    }
    return flags;
}
/** Fewest connected changed cells that count as a recoloured area (see recolouredCells). */
const RECOLOURED_MIN_CELLS = 4;
/**
 * The CELL px cells (1 = yes, row by row) that belong to an area of at least RECOLOURED_MIN_CELLS
 * connected changed cells: a pale background or tint that changed, which stays visible in the
 * means even when compression noise hides it from pixel to pixel.
 */
function recolouredCells(ref, cur, width, height, threshold) {
    const cols = Math.ceil(width / CELL);
    const flags = changedCells(ref, cur, width, height, CELL, threshold);
    const out = new Uint8Array(flags.length);
    for (let start = 0; start < flags.length; start++) {
        if (!flags[start])
            continue;
        const area = [start];
        flags[start] = 0;
        // The list grows while it is read, until no connected cell is left.
        for (const c of area) {
            const x = c % cols;
            for (const n of [x > 0 ? c - 1 : -1, x < cols - 1 ? c + 1 : -1, c - cols, c + cols]) {
                if (n < 0 || n >= flags.length || !flags[n])
                    continue;
                flags[n] = 0;
                area.push(n);
            }
        }
        if (area.length >= RECOLOURED_MIN_CELLS)
            for (const c of area)
                out[c] = 1;
    }
    return out;
}
/** True when `mask` holds a differing pixel in `r` (clipped to the canvas). */
function anyIn(mask, width, height, r) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(width, Math.ceil(r.x + r.width));
    const y1 = Math.min(height, Math.ceil(r.y + r.height));
    for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++)
            if (mask[y * width + x])
                return true;
    }
    return false;
}
/**
 * True when differing pixels lie in or near the finding's region (or the place a moved
 * element left). The margin allows for regions that name the current box of something the
 * reference draws a little larger or elsewhere.
 */
export function hasDiffNear(mask, width, height, f) {
    const boxes = [f.region, vacatedBox(f)].filter((b) => b !== undefined);
    return boxes.some((b) => {
        const pad = Math.max(8, Math.round(0.25 * Math.max(b.width, b.height)));
        return anyIn(mask, width, height, { x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad });
    });
}
/** A finding that describes mask paint: mostly masked, or a colour equal to the mask grey on a partly masked element. */
function readsMask(f, flags, width, height) {
    if (!f.region)
        return false;
    const share = maskedShare(flags, width, height, f.region);
    if (share >= 0.5)
        return true;
    if (share === 0 || f.category !== "color")
        return false;
    const m = /#([0-9a-f]{6})\b/i.exec(f.expected);
    if (!m)
        return false;
    const v = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    return channelDistance(v, MASK_COLOR) <= 8;
}
/** How far (px) beside a mask the same letters are looked for. */
const BESIDE_MASK = 48;
/**
 * Whether finding `f` read the look of the letters or drawing (weight, lines, other content) off
 * mask paint. A mask over part of an element counts as ink, and a text that stands higher or lower
 * in the design is covered in one picture and not in the other, so the reading says nothing. That
 * is only so when the pixels the mask leaves free are the same in both pictures, at one offset:
 * a changed word, weight or picture beside the mask is no such copy and is still told. A place
 * the mask mostly covers in the design is no copy either: nothing there was compared.
 */
export function lettersUnderMask(f, box, ref, cur, flags, width, height) {
    if (f.category !== "content" && f.property !== "font-weight" && !/lines sit/.test(f.expected))
        return false;
    const x0 = Math.max(0, Math.floor(box.x));
    const y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(width, Math.ceil(box.x + box.width));
    const y1 = Math.min(height, Math.ceil(box.y + box.height));
    const near = { x: x0 - BESIDE_MASK, y: y0 - BESIDE_MASK, width: x1 - x0 + 2 * BESIDE_MASK, height: y1 - y0 + 2 * BESIDE_MASK };
    if (x1 <= x0 || y1 <= y0 || !anyIn(flags, width, height, near))
        return false;
    const differs = (a, i, b, j) => Math.abs(a[i] - b[j]) > 32 || Math.abs(a[i + 1] - b[j + 1]) > 32 || Math.abs(a[i + 2] - b[j + 2]) > 32;
    // The edges of what is drawn on the page: a blank area would agree with any other.
    const edges = [];
    for (let y = y0; y < y1; y++) {
        for (let x = x0 + 1; x < x1; x++) {
            const p = y * width + x;
            if (!flags[p] && !flags[p - 1] && differs(cur, p * 4, cur, p * 4 - 4))
                edges.push(p);
        }
    }
    if (edges.length < 16)
        return false;
    // A handful at most, however large the element: one other letter or a full stop is no more.
    const allowed = Math.min(4, Math.floor(edges.length / 500));
    const hidden = Math.floor(edges.length / 2);
    // The nearest offset first.
    const steps = Array.from({ length: 2 * BESIDE_MASK + 1 }, (_, i) => (i % 2 ? (i + 1) / 2 : -i / 2));
    for (const dy of steps) {
        if (y0 + dy < 0 || y1 + dy > height)
            continue;
        for (const dx of steps) {
            if (x0 + dx < 0 || x1 + dx > width)
                continue;
            const off = dy * width + dx;
            let wrong = 0;
            let unseen = 0;
            for (let i = 0; i < edges.length && wrong <= allowed && unseen <= hidden; i++) {
                const p = edges[i];
                if (flags[p + off])
                    unseen++;
                else if (differs(cur, p * 4, ref, (p + off) * 4))
                    wrong++;
            }
            if (unseen > hidden)
                continue;
            for (let y = y0; y < y1 && wrong <= allowed; y++) {
                for (let x = x0; x < x1 && wrong <= allowed; x++) {
                    const p = y * width + x;
                    if (!flags[p] && !flags[p + off] && differs(cur, p * 4, ref, (p + off) * 4))
                        wrong++;
                }
            }
            // The first copy found is the answer: the mask lies on it or it does not.
            if (wrong <= allowed)
                return [box, { ...box, x: box.x + dx, y: box.y + dy }].some((r) => maskedShare(flags, width, height, r) > 0);
        }
    }
    return false;
}
/** Slack (px) when checking that a cause's size change can account for a shift. */
const PUSH_SLACK = 4;
/**
 * Whether finding `c` on the earlier sibling `ce` can account for a shift of `shift` px along
 * the axis. Text drawn at the same place that only renders differently (weight, font) keeps its
 * box, and a colour does not move anything. A font-size or line-height finding changes the box
 * by an amount it states, which must reach about half the shift. Other layout findings (padding,
 * margins, sizes, missing or extra content) are accepted as they are.
 */
function canPush(c, ce, shift, vertical) {
    const need = 0.5 * Math.abs(shift) - PUSH_SLACK;
    if (c.category === "content")
        return !/drawn at the same place/.test(c.actual);
    if (c.category !== "typography")
        return true;
    if (c.property === "font-size") {
        const scale = /matches the reference at (\d+(?:\.\d+)?)x/.exec(c.expected);
        if (!scale)
            return true;
        const grow = Math.abs(Number(scale[1]) - 1) * (vertical ? ce.box.height : ce.box.width);
        return grow >= need;
    }
    if (c.property === "line-height") {
        if (!vertical)
            return false;
        const m = /its (\d+) lines sit (\d+(?:\.\d+)?)px/.exec(c.expected);
        if (!m)
            return true;
        return Number(m[1]) * Number(m[2]) >= need;
    }
    // Colour, weight, family: the box keeps its size. An unnamed property may be anything.
    return c.property === undefined || /size|height|width|letter|spacing|wrap/.test(c.property);
}
/** Marks the suggestion of a finding demoted as the side effect of another one. */
const SIDE_EFFECT = /^Probably a side effect of /;
/**
 * A bigger heading or more padding earlier in the flow pushes everything after it. The
 * pushed elements' position findings then outrank their cause and ask for the wrong fix.
 * A position finding whose element sits after (below, or right of, along the shift) an
 * element with a layout finding (or a container of one) is kept, but at low severity and
 * confidence and pointing at the cause, so it ranks below it and comes back after the fix if
 * it was real.
 */
export function demoteSideEffects(findings, elements) {
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const chainOf = (e) => {
        const out = new Set([e.index]);
        let p = byIndex.get(e.parent);
        while (p) {
            out.add(p.index);
            p = byIndex.get(p.parent);
        }
        return out;
    };
    const causes = findings.filter((f) => f.category !== "position" && LAYOUT_CATEGORIES.has(f.category) && f.element);
    if (causes.length === 0)
        return findings;
    return findings.map((f) => {
        if (f.category !== "position" || !f.element || f.severity === "low")
            return f;
        const el = bySelector.get(f.element);
        const old = vacatedBox(f);
        if (!el || !old || !f.region)
            return f;
        const dx = f.region.x - old.x;
        const dy = f.region.y - old.y;
        const vertical = Math.abs(dy) >= Math.abs(dx);
        const chain = chainOf(el);
        // The analyzer already took a sibling's width change out of this offset ("of its 40px offset,
        // 20px come from the width of aside.s (reported separately)"): what is left is the element's
        // own move, so that sibling's finding is no cause for it.
        const accounted = /come from the width of (.+?) \(reported separately\)/.exec(f.suggestion)?.[1];
        const cause = causes.find((c) => {
            if (c.element === accounted)
                return false;
            const ce = bySelector.get(c.element);
            if (!ce || ce.index === el.index || chainOf(ce).has(el.index))
                return false;
            // A container's padding moves its content; its size follows from the content instead.
            if (chain.has(ce.index))
                return c.category === "spacing";
            // Otherwise a sibling of the element or of one of its containers, or something inside such
            // a sibling (a card in an earlier section). The snapshot starts below <body>, so top-level
            // elements have parent -1 and are siblings too.
            let branch = ce;
            while (!chain.has(branch.parent) && branch.parent !== -1) {
                const up = byIndex.get(branch.parent);
                if (!up)
                    return false;
                branch = up;
            }
            // Padding inside an earlier section grows that section only along its own axis.
            if (branch !== ce && c.property === "padding" && !(vertical ? /top|bottom/ : /left|right/).test(c.expected))
                return false;
            // Earlier in the flow along the shift: above for a vertical move, left of it for a horizontal one.
            const before = vertical
                ? branch.box.y + branch.box.height <= el.box.y + 1
                : branch.box.x + branch.box.width <= el.box.x + 1;
            return before && canPush(c, ce, vertical ? dy : dx, vertical);
        });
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
/** Findings on a list or row that move the items inside it: category:property. */
const LIST_LEVEL = /^(spacing:(gap|row-spacing)|missing-element:|unexpected-element:)/;
/** True when `r` lies inside `box` (with a pixel of slack for rounding). */
function within(r, box) {
    return r.x >= box.x - 1 && r.y >= box.y - 1 && r.x + r.width <= box.x + box.width + 1 && r.y + r.height <= box.y + box.height + 1;
}
/**
 * The area a list-level finding can account for: the list's box, and for a missing or extra
 * item also one item's length further along the list (the reference's list was that much
 * longer or shorter, so the place the last item left lies outside the current box). The axis
 * is the item's long side: a wide item stacks vertically, a tall one sits in a row.
 */
function listReach(f, box) {
    if (!f.region || (f.category !== "missing-element" && f.category !== "unexpected-element"))
        return box;
    return f.region.width >= f.region.height
        ? { ...box, y: box.y - f.region.height, height: box.height + 2 * f.region.height }
        : { ...box, x: box.x - f.region.width, width: box.width + 2 * f.region.width };
}
/** Share of `r`'s area that lies inside the rectangle (0, 0, w, h). */
function insideShare(r, w, h) {
    const area = r.width * r.height;
    if (area <= 0)
        return 0;
    const iw = Math.min(r.x + r.width, w) - Math.max(r.x, 0);
    const ih = Math.min(r.y + r.height, h) - Math.max(r.y, 0);
    return iw > 0 && ih > 0 ? (iw * ih) / area : 0;
}
function clipTo(r, w, h) {
    const x = Math.max(r.x, 0);
    const y = Math.max(r.y, 0);
    return {
        x,
        y,
        width: Math.max(0, Math.min(r.x + r.width, w) - x),
        height: Math.max(0, Math.min(r.y + r.height, h) - y),
    };
}
function sizeFinding(reference, current) {
    if (reference.width === current.width && reference.height === current.height) {
        return undefined;
    }
    const relW = Math.abs(reference.width - current.width) / reference.width;
    const relH = Math.abs(reference.height - current.height) / reference.height;
    // Much smaller both ways, and not the same shape at another scale: one part of the screen.
    const [wider, taller] = [current.width / reference.width, current.height / reference.height];
    const cutOut = wider > 1.5 && taller > 1.5 && Math.abs(wider / taller - 1) > 0.01;
    return {
        key: "size-mismatch||",
        category: "size-mismatch",
        severity: Math.max(relW, relH) >= 0.05 ? "high" : "medium",
        confidence: "high",
        basis: "measured",
        expected: `${reference.width}x${reference.height}px`,
        actual: `${current.width}x${current.height}px`,
        suggestion: reference.width === current.width
            ? `${heightGap(reference, current)}; this usually goes away with the other fixes.`
            : "Screenshot sizes differ: use the reference's viewport, or check the page height. The comparison pads the smaller image with magenta." +
                (cutOut ? " The design is much smaller than the screenshot: it may be a cut-out of one part. Export the whole screen." : ""),
    };
}
const heightGap = (reference, current) => `The page is ${Math.abs(reference.height - current.height)}px ${current.height < reference.height ? "shorter" : "taller"} than the design`;
/**
 * Whether a box shows the same in both pictures but for a turn about its middle: every ring around the
 * middle holds the same colours on average. Another size or colour changes a ring.
 */
function onlyTurned(ref, cur, w, h, box) {
    const [cx, cy] = [box.x + (box.width - 1) / 2, box.y + (box.height - 1) / 2];
    // A corner that turns reaches out of the box.
    const reach = Math.hypot(box.width, box.height) / 2 + 2;
    const rings = Array.from({ length: Math.ceil(reach / 2) }, () => [0, 0, 0, 0]);
    for (let y = Math.max(0, Math.floor(cy - reach)); y <= Math.min(h - 1, cy + reach); y++) {
        for (let x = Math.max(0, Math.floor(cx - reach)); x <= Math.min(w - 1, cx + reach); x++) {
            const ring = rings[Math.floor(Math.hypot(x - cx, y - cy) / 2)];
            if (!ring)
                continue;
            const i = (y * w + x) * 4;
            ring[0]++;
            for (let c = 0; c < 3; c++)
                ring[c + 1] += ref[i + c] - cur[i + c];
        }
    }
    return rings.every(([n, ...sums]) => sums.every((v) => Math.abs(v) <= n * (n < 40 ? 24 : 10)));
}
/** A part that turns without end, such as a spinner, stands at another angle in every picture. That is no mistake. */
export function turning(findings, elements, ref, cur, w, h) {
    const turned = elements.filter((e) => e.turns && onlyTurned(ref, cur, w, h, e.box));
    if (!turned.length)
        return findings;
    const at = new Map(elements.map((e) => [e.index, e]));
    const inside = (selector) => {
        for (let e = elements.find((x) => x.selector === selector); e; e = at.get(e.parent))
            if (turned.includes(e))
                return true;
        return false;
    };
    const within = (r) => !!r && turned.some(({ box: b }) => r.x >= b.x - 4 && r.y >= b.y - 4 && r.x + r.width <= b.x + b.width + 4 && r.y + r.height <= b.y + b.height + 4);
    return findings.map((f) => f.severity !== "low" && (f.category === "visual-difference" || f.category === "content") && (f.element ? inside(f.element) : within(f.region))
        ? { ...f, severity: "low", confidence: "low", suggestion: "It turns without end, and the design shows it at another angle. There is nothing to change." }
        : f);
}
export async function compareImages(reference, current, options = {}) {
    const width = Math.max(reference.width, current.width);
    const height = Math.max(reference.height, current.height);
    const masks = options.masks ?? [];
    // A lossy JPEG or WebP reference blurs colours (thin text above all). Compare against
    // the implementation put through the same loss, or a pixel-identical page
    // keeps getting colour findings that ask for the washed-out JPEG colours.
    const lossy = reference.lossy && !current.lossy ? reference.lossy : undefined;
    // The same holds the other way round: a clean reference goes through a lossy screenshot's loss.
    const lossyCurrent = current.lossy !== undefined;
    // Two different losses cannot be matched: putting each side through the other's leaves noise.
    const mixedLoss = lossyCurrent && reference.lossy !== undefined && !sameLoss(reference, current);
    // The current is degraded before padding and masks: degrading the padded canvas bleeds the
    // magenta padding into the last shared row or column, and degrading after the masks blurs
    // their edges so the two mask paints no longer match.
    // A lossy WebP reference is matched with a WebP re-encode at the quality whose VP8 header
    // equals the reference's; JPEG loss would never reproduce VP8 blocking and ringing.
    // A reference drawn a pixel or two off the implementation and then compressed has its
    // blocks on a different grid than the implementation's re-encode, which leaves compression
    // noise along every edge (and a 1px offset reads as moved text, corners and colours). The
    // implementation is moved onto the reference's grid before anything else (its element
    // boxes with it), so it is compressed like the reference and compared in place; the offset
    // itself is reported once as a low finding.
    const offset = lossy ? globalOffset(reference, current) : undefined;
    if (offset) {
        current = { ...current, data: offsetPixels(current.data, current.width, current.height, offset.dx, offset.dy) };
        options = {
            ...options,
            elements: options.elements?.map((e) => ({ ...e, box: { ...e.box, x: e.box.x - offset.dx, y: e.box.y - offset.dy } })),
        };
    }
    const loss = lossy
        ? await matchLoss(reference, current, masks)
        : lossyCurrent && !reference.lossy
            ? await matchLoss(current, reference, masks)
            : undefined;
    // Without masks nothing writes into these buffers, so the caller's data is used as is.
    // The pixels the report shows (not degraded).
    const refShown = padTo(reference, width, height, masks.length > 0);
    const curShown = padTo(current, width, height, masks.length > 0);
    const refBuf = loss && !lossy ? padTo({ ...reference, data: loss.data }, width, height, false) : refShown;
    const curBuf = loss && lossy ? padTo({ ...current, data: loss.data }, width, height, false) : curShown;
    const { count: masked, flags: maskFlags } = applyMasks([...new Set([refShown, curShown, refBuf, curBuf])], masks, width, height);
    // The reference's encoder uses tables the comparison cannot reproduce, so its compression
    // noise stays in the diff: colour and small geometry estimates read off it are uncertain.
    const lossyWebp = lossy !== undefined && reference.format === "webp";
    const noisyReference = lossy !== undefined && (lossyWebp ? !loss?.exact : (reference.quantFitError ?? 0) > QUANT_FIT_TOLERANCE);
    // Compression noise stays in the comparison, from whichever side.
    const noisy = noisyReference || mixedLoss || (lossyCurrent && loss?.exact === false) || options.noise === "noisy";
    const threshold = options.threshold ?? 0.1;
    const out = Buffer.alloc(width * height * 4);
    let diffPixels = pixelmatch(refBuf, curBuf, out, width, height, {
        threshold,
        includeAA: false,
        alpha: 0.1,
        diffColor: [255, 0, 0],
        aaColor: [255, 255, 0],
    });
    const isRed = (buf, i) => buf[i * 4] === 255 && buf[i * 4 + 1] === 0 && buf[i * 4 + 2] === 0;
    const diffMask = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
        if (isRed(out, i))
            diffMask[i] = 1;
    }
    // Low-contrast changes (a light grey border on white, a subtle tint) fall under the
    // colour threshold, so a resized bordered card or a new pale background could match 100%.
    // A stricter pass finds them; only lines and areas count (runs of STRICT_MIN_RUN pixels
    // in a row or column), so isolated sub-threshold noise stays out. When the reference's
    // compression cannot be reproduced exactly, its noise would pass too, so only recoloured
    // areas count then. The pass is not skipped: a real change can itself be the reason, as it
    // alters how the rest of a WebP compresses.
    const exactLoss = !mixedLoss && (!loss || loss.exact) && options.noise !== "noisy";
    const strictThreshold = threshold * STRICT_FACTOR;
    // Pixels that differ at all (at the strict threshold, isolated ones included): the
    // evidence an element finding must rest on.
    let evidence = diffMask;
    if (strictThreshold > 0) {
        const cells = exactLoss ? undefined : recolouredCells(refBuf, curBuf, width, height, strictThreshold);
        const cols = Math.ceil(width / CELL);
        const counts = (i) => !cells || cells[Math.floor(i / width / CELL) * cols + Math.floor((i % width) / CELL)] === 1;
        const strictOut = Buffer.alloc(width * height * 4);
        pixelmatch(refBuf, curBuf, strictOut, width, height, {
            threshold: strictThreshold,
            includeAA: false,
            alpha: 0.1,
            diffColor: [255, 0, 0],
            aaColor: [255, 255, 0],
        });
        const any = new Uint8Array(width * height);
        let extra = 0;
        for (let i = 0; i < width * height; i++) {
            if (diffMask[i] || (isRed(strictOut, i) && counts(i)))
                any[i] = 1;
            if (any[i] && !diffMask[i])
                extra++;
        }
        evidence = any;
        if (extra > 0) {
            const keep = new Uint8Array(width * height);
            const markRuns = (count, at, length) => {
                for (let k = 0; k < count; k++) {
                    let start = 0;
                    for (let j = 0; j <= length; j++) {
                        if (j < length && any[at(k, j)])
                            continue;
                        if (j - start >= STRICT_MIN_RUN)
                            for (let m = start; m < j; m++)
                                keep[at(k, m)] = 1;
                        start = j + 1;
                    }
                }
            };
            markRuns(height, (y, x) => y * width + x, width);
            markRuns(width, (x, y) => y * width + x, height);
            for (let i = 0; i < width * height; i++) {
                if (keep[i] && !diffMask[i] && any[i]) {
                    diffMask[i] = 1;
                    out[i * 4] = 255;
                    out[i * 4 + 1] = 0;
                    out[i * 4 + 2] = 0;
                    diffPixels++;
                }
            }
        }
    }
    const totalPixels = Math.max(1, width * height - masked);
    // Regions are found only where both images have pixels. Outside that shared
    // extent one side is magenta padding, which always differs: a real change
    // next to the edge would merge with the padding band into one huge region
    // whose mean colour is the padding. The size-mismatch finding covers the band.
    // diffPixels (and so the score) still counts the whole canvas.
    const sharedW = Math.min(reference.width, current.width);
    const sharedH = Math.min(reference.height, current.height);
    let regionMask = diffMask;
    if (sharedW < width || sharedH < height) {
        regionMask = new Uint8Array(width * height);
        for (let y = 0; y < sharedH; y++) {
            regionMask.set(diffMask.subarray(y * width, y * width + sharedW), y * width);
        }
    }
    const { regions, total: regionTotal, droppedPixels, diffColors } = findRegions(regionMask, width, height, refBuf, curBuf);
    let findings = [];
    const sizeIssue = sizeFinding({ width: reference.width, height: reference.height }, { width: current.width, height: current.height });
    if (sizeIssue)
        findings.push(sizeIssue);
    const allElements = options.elements ?? [];
    const domAnalysis = allElements.length > 0;
    // The reference holds no data beyond its own edges (that area is magenta
    // padding), so elements mostly outside it cannot be located there. The
    // size-mismatch finding covers them.
    const refW = reference.width;
    const refH = reference.height;
    const refSmaller = refW < width || refH < height;
    const inReference = refSmaller
        ? allElements
            .filter((e) => insideShare(e.box, refW, refH) >= MIN_INSIDE_REFERENCE)
            .map((e) => ({ ...e, box: clipTo(e.box, refW, refH) }))
        : allElements;
    const outside = allElements.length - inReference.length;
    // An element hidden under a mask has nothing left to compare: its pixels are mask paint.
    const elements = maskFlags
        ? inReference.filter((e) => maskedShare(maskFlags, width, height, e.box) < MASKED_ELEMENT_SHARE)
        : inReference;
    // Regions wholly outside the reference compare against padding only.
    const analysedRegions = refSmaller ? regions.filter((r) => insideShare(r, refW, refH) > 0) : regions;
    const analysis = domAnalysis && elements.length > 0
        ? analyzeElements({
            ref: refBuf,
            cur: curBuf,
            width,
            height,
            diffMask: regionMask,
            regions: analysedRegions,
            elements,
            searchRadius: options.searchRadius,
            timeBudgetMs: options.timeBudgetMs,
        })
        : { findings: [], edges: new Map(), places: undefined, warnings: [] };
    const elementFindings = demoteSideEffects(analysis.findings
        // Every element finding must rest on differing pixels near it. Without any, the
        // estimate came from unchanged pixels (compression noise, a mask edge) and is not real.
        .filter((f) => !f.region || hasDiffNear(evidence, width, height, f))
        // A finding mostly over a mask, or a colour read off the mask paint, describes the mask.
        .filter((f) => !maskFlags || !f.region || !readsMask(f, maskFlags, width, height))
        .filter((f) => {
        const el = maskFlags && f.element !== undefined ? elements.find((e) => e.selector === f.element) : undefined;
        return !el || !lettersUnderMask(f, el.box, refBuf, curBuf, maskFlags, width, height);
    })
        // A lossy reference blurs edges, so small geometry estimates are uncertain (see capLossyConfidence).
        .map((f) => (lossy || options.noise ? capLossyConfidence(f) : f))
        // An encoder whose loss cannot be reproduced leaves its noise in colours, corners and text.
        .map((f) => 
    // Other words are no noise.
    noisy && !(options.noise === "noisy" && f.category === "content" && f.region && !sameShapes(refBuf, curBuf, width, height, f.region))
        ? options.noise === "noisy" && f.property === "color"
            ? // Text shrunk with the picture is darker or lighter than text drawn at that size.
                capNoisy(f, false, CLEAR_COLOR_DISTANCE)
            : capNoisy(f, f.category === "color" && f.region !== undefined && recolouredArea(refBuf, curBuf, width, height, f.region))
        : f), elements);
    const warnings = [...analysis.warnings];
    if (noisyReference) {
        warnings.push(lossyWebp
            ? "The reference WebP was saved with encoder settings this tool cannot reproduce, or a change on the page altered how the whole page compresses, so compression noise remains in the comparison. Small estimated colour, corner, spacing, position and text findings are kept at low severity (a colour change over most of an element keeps its severity); export the reference as PNG for exact values."
            : (reference.quantFitError === Infinity
                ? "The reference JPEG is stored rotated (EXIF orientation), "
                : "The reference JPEG was saved with quantisation tables this tool cannot reproduce (not libjpeg or mozjpeg), ") +
                "so its compression noise remains in the comparison. Estimated colours and corner radii have low confidence, and small estimated deltas low severity; export the reference as PNG for exact values.");
    }
    if (offset) {
        warnings.push(`The whole implementation is drawn ${describeShift(offset)} from the lossy reference. It was moved onto the reference before compressing and comparing, so positions in the findings are in the reference's frame.`);
        findings.push({
            key: "visual-difference|page-offset|",
            category: "visual-difference",
            severity: "low",
            confidence: "high",
            basis: "measured",
            expected: "Page content at the reference position",
            actual: `The whole page is drawn ${describeShift(offset)}`,
            suggestion: `Move the page content ${describeShift({ dx: -offset.dx, dy: -offset.dy })} if the offset matters (check a shared margin, border or rounding); otherwise it is cosmetic.`,
        });
    }
    if (outside > 0) {
        warnings.push(`${outside} element${outside === 1 ? " lies" : "s lie"} mostly outside the reference image and ${outside === 1 ? "was" : "were"} not analysed (see the size-mismatch finding).`);
    }
    if (lossyCurrent) {
        warnings.push(noisy
            ? "The current screenshot is a lossy JPEG or WebP whose compression cannot be matched with the reference's, so compression noise remains and small differences may not be real. Save the screenshot as PNG."
            : "The current screenshot is a lossy JPEG or WebP, so colours of thin text are approximate. Save the screenshot as PNG for exact results.");
    }
    if (lossy) {
        warnings.push("The reference is a lossy JPEG or WebP, so the implementation was compressed the same way before comparing. Colours of thin text are approximate; use a PNG reference for exact colours.");
    }
    if (regionTotal > MAX_REGIONS) {
        warnings.push(`${regionTotal - MAX_REGIONS} more differing regions (${droppedPixels} px) were not listed; only the ${MAX_REGIONS} largest are reported.`);
    }
    if (options.elementsTruncated) {
        warnings.push("The page has more elements than the snapshot limit, so deeper or later elements were not analysed.");
    }
    findings.push(...elementFindings);
    // Between two different losses, text and coloured edges differ in many pixels, but the mean
    // colour of each block stays: a region without any changed block is noise, not a change.
    const blocks = mixedLoss ? changedCells(refBuf, curBuf, width, height, DCT_BLOCK, strictThreshold) : undefined;
    const showsText = (r) => elements.some((e) => !!e.text && e.box.x < r.x + r.width && e.box.y < r.y + r.height && e.box.x + e.box.width > r.x && e.box.y + e.box.height > r.y);
    const isNoise = (r) => blocks !== undefined &&
        !anyIn(blocks, Math.ceil(width / DCT_BLOCK), Math.ceil(height / DCT_BLOCK), {
            x: r.x / DCT_BLOCK,
            y: r.y / DCT_BLOCK,
            width: r.width / DCT_BLOCK,
            height: r.height / DCT_BLOCK,
        });
    // Pixel regions not already explained by an element-level finding.
    const bySelector = new Map(elements.map((e) => [e.selector, e]));
    const byIndex = new Map(elements.map((e) => [e.index, e]));
    const ancestorsOf = (e) => {
        const out = new Set([e.index]);
        let p = byIndex.get(e.parent);
        while (p) {
            out.add(p.index);
            p = byIndex.get(p.parent);
        }
        return out;
    };
    // A moved element changes pixels at its new place and at the place it left. The position
    // finding's region is the new place, so the vacated box counts as covered too.
    const coverFindings = [...elementFindings];
    for (const f of elementFindings) {
        const old = vacatedBox(f);
        if (old)
            coverFindings.push({ ...f, region: old });
    }
    // Differing pixels of regions whose content only moved by a pixel or two (see the summary below).
    // A set, as one region can be explained in more than one of the ways below.
    const shifted = new Set();
    const coveredRegions = [];
    // A box whose border or shadow differs is named itself, whatever sits in its middle. Text inside
    // it that differs too is looked at on its own: neither explains the other.
    const pending = [];
    // A section in a slightly other colour differs around the cards on it, and is not one of them.
    const repainted = new Set(elementFindings.filter((f) => f.property === "background-color").map((f) => f.element ?? ""));
    // What a new background does not explain is looked at again, as regions of its own.
    const left = Uint8Array.from(regionMask);
    const queue = [...regions];
    for (const r of queue) {
        const paint = noisy || !domAnalysis || coveredBy(coverFindings, r) ? undefined : flatRepaint(left, width, height, refBuf, curBuf, r, elements, options.pageColors);
        if (paint) {
            if (!repainted.has(paint.selector))
                findings.push(repaintFinding(paint, r, severityFor(r, totalPixels)));
            repainted.add(paint.selector);
            takeRepaint(left, width, refBuf, curBuf, r, paint);
            const part = new Uint8Array(left.length);
            for (let y = r.y; y < r.y + r.height; y++)
                part.set(left.subarray(y * width + r.x, y * width + r.x + r.width), y * width + r.x);
            const rest = findRegions(part, width, height, refBuf, curBuf);
            for (const [o, colors] of rest.diffColors)
                diffColors.set(o, colors);
            queue.push(...rest.regions);
            continue;
        }
        const owners = noisy ? undefined : analysis.edges.get(r);
        if (!owners?.length) {
            pending.push(r);
            continue;
        }
        // A box that is itself wrong in size, padding or place differs along its edge because of that.
        const moved = (o) => !o.colors && elementFindings.some((f) => f.element === o.el.selector && f.severity !== "low" && ["size", "spacing", "position"].includes(f.category));
        // So does one whose whole picture lies a pixel or two aside.
        if (owners.some(moved) || (owners.some((o) => !o.colors) && estimateShift(refBuf, curBuf, width, height, r))) {
            pending.push(r);
            continue;
        }
        for (const o of owners)
            findings.push(edgeFinding(o, severityFor({ ...r, ...o.region, diffPixels: o.pixels, density: o.pixels / (o.region.width * o.region.height) }, totalPixels)));
        const texts = elements.filter((e) => e.text && !owners.some((o) => o.el === e) && within(e.box, r) && !elementFindings.some((f) => f.element === e.selector));
        for (const t of texts) {
            // Its pixels may already form a region of their own inside the ring.
            if (regions.some((o) => o !== r && within(o, t.box)))
                continue;
            const own = regionAt(regionMask, width, height, refBuf, curBuf, t.box);
            if (!own)
                continue;
            pending.push(own.region);
            diffColors.set(own.region, own.colors);
        }
    }
    for (const r of pending) {
        if (coveredBy(coverFindings, r)) {
            coveredRegions.push(r);
            continue;
        }
        // Wholly outside the reference: only padding to compare with, already reported as size-mismatch.
        if (sizeIssue && insideShare(r, refW, refH) === 0)
            continue;
        const region = { x: r.x, y: r.y, width: r.width, height: r.height };
        const el = domAnalysis ? elementAt(elements, region) : undefined;
        // A change to a sibling or ancestor (bigger heading, more padding) often moves this content too.
        let cause;
        if (el) {
            const chain = ancestorsOf(el);
            // A page drawn a pixel or two off uncovers a strip that thin at the canvas edge.
            const uncovered = (r.width <= GLOBAL_SHIFT && (r.x === 0 || r.x + r.width === width)) ||
                (r.height <= GLOBAL_SHIFT && (r.y === 0 || r.y + r.height === height));
            // Only a layout change (size, spacing, text...) can move other content;
            // a sibling's new colour or corner radius cannot.
            cause = elementFindings.find((f) => {
                if (!LAYOUT_CATEGORIES.has(f.category))
                    return false;
                const fe = f.element ? bySelector.get(f.element) : undefined;
                if (fe === undefined)
                    return false;
                // A list-level finding on the region's own element (a changed gap or row spacing, a
                // missing or extra item) moves every item after it: the area the last item left, or
                // the items' new places, are part of that one change. Other findings on the element
                // itself (its colour, its size) do not explain a separate change on it.
                if (fe.index === el.index)
                    return LIST_LEVEL.test(`${f.category}:${f.property ?? ""}`) && within(region, listReach(f, fe.box));
                // A low finding cannot excuse a visible change: nothing above low would then stay in the
                // list and the loop would stop. One that is low only as a side effect still can, as its
                // own cause stays in the list, and in a noisy comparison estimates are low for the noise.
                if (f.severity === "low" && !noisy && !SIDE_EFFECT.test(f.suggestion) && !(uncovered && f.category === "position"))
                    return false;
                if (chain.has(fe.index))
                    return true;
                if (!chain.has(fe.parent))
                    return false;
                // A sibling moves what comes after it in the flow and what shares its row (centring, equal
                // heights), never an element above it. A region of the container itself is left over from
                // its items' old and new places, so any of them can be the cause.
                return (fe.parent === el.index || fe.box.y < el.box.y + el.box.height - 1) && canPush(f, fe, 0, true);
            });
        }
        // The colours of only the differing pixels say what changed: equal means the same
        // colours were drawn in a different pattern (moved, wrapped or re-rendered content);
        // clearly different means a colour change (border, fill, text colour).
        const dc = diffColors.get(r);
        const distance = dc ? channelDistance(dc.ref, dc.cur) : Infinity;
        const samePalette = distance <= SAME_COLOR_DISTANCE || meanDistance(r.referenceMeanColor, r.currentMeanColor) <= SAME_COLOR_DISTANCE / 2;
        const colorChange = distance >= CLEAR_COLOR_DISTANCE && r.diffPixels >= CLEAR_COLOR_MIN_PIXELS;
        // A straight differing line along an element (a border or box side) may be a visible edge change.
        const straight = el !== undefined && longestRun(regionMask, width, region) >= EDGE_MIN_RUN;
        // Try small offsets to see whether the content only moved. Same colours in a different
        // pattern suggest it, but so does a lone straight line or a colour change: a strip along a
        // moved edge holds one side of the edge only, so its differing colours differ. The shift
        // must explain 75% of the difference, so a real recolour or resize is not explained away.
        const shift = samePalette || straight || colorChange ? estimateShift(refBuf, curBuf, width, height, region) : undefined;
        // Half a pixel off, or every line of the text by itself: the same content, and nothing to look for.
        const soft = !shift && !cause && ((straight && halfShifted(refBuf, curBuf, width, height, region)) || ((samePalette || straight) && sameLines(refBuf, curBuf, width, height, region)));
        const smoothing = !shift && !soft && !cause && !colorChange && el !== undefined && showsText(region) && sameInk(refBuf, curBuf, width, region);
        const edge = straight && !shift && !soft && !smoothing;
        if (shift || soft || smoothing)
            shifted.add(r);
        let severity = cause ? "low" : severityFor(r, totalPixels);
        // A clearly visible colour change or moved edge on one element is not cosmetic noise,
        // however thin (a border, an accent rule): it must not let the loop stop at target-reached.
        // Not when compression noise stays in the comparison: such noise draws exactly these thin
        // lines and colour fringes along edges.
        if (!cause && !noisy && el && (colorChange || edge) && severity === "low")
            severity = "medium";
        // A shift of a pixel or two is reported low, like the position finding for one.
        if (!cause && (shift || soft || smoothing))
            severity = "low";
        if (isNoise(region))
            severity = "low";
        // Text drawn at another pixel ratio, or compressed in another way, is a little lighter or darker as a whole.
        if (options.noise === "noisy" && el?.text && meanDistance(r.referenceMeanColor, r.currentMeanColor) <= SAME_COLOR_DISTANCE && sameShapes(refBuf, curBuf, width, height, region))
            severity = "low";
        const what = el ? `${el.selector} in this region` : "this region";
        const refHex = dc ? hex(dc.ref[0], dc.ref[1], dc.ref[2]) : r.referenceMeanColor;
        const curHex = dc ? hex(dc.cur[0], dc.cur[1], dc.cur[2]) : r.currentMeanColor;
        const moved = shift ? describeShift(shift) : "";
        findings.push({
            key: `visual-difference|${el?.selector ?? `${Math.round(r.x / 32)},${Math.round(r.y / 32)}`}|`,
            category: "visual-difference",
            severity,
            confidence: cause ? "low" : shift ? "high" : "medium",
            basis: "measured",
            region,
            element: el?.selector,
            expected: smoothing
                ? "The same letters, smoothed as in the reference"
                : shift || soft
                    ? "Content in this region at the reference position"
                    : edge && !colorChange
                        ? `Edges in this region as in the reference (${refHex} on average where it differs)`
                        : samePalette
                            ? `Reference pattern in this region (same colours, ${refHex} on average where it differs)`
                            : `Reference region averages ${r.referenceMeanColor}; the differing pixels are ${refHex}`,
            actual: smoothing
                ? "The letters are the same, but their edges are smoothed in another way (coloured fringes on one side, greys on the other)"
                : shift || soft
                    ? `Same content drawn ${shift ? moved : "less than a pixel aside, or some of its lines one pixel aside"}`
                    : edge && !colorChange
                        ? `A straight edge (border or box side) moved or changed here (${curHex} on average where it differs)`
                        : samePalette
                            ? `Pattern differs with the same colours (${curHex}): content moved, wrapped or was re-rendered`
                            : `Implementation region averages ${r.currentMeanColor}; the differing pixels are ${curHex}`,
            suggestion: cause
                ? `Probably a side effect of the ${cause.category} finding on ${cause.element}. Fix that first, then re-inspect.`
                : smoothing
                    ? "The design was drawn on another system or by another browser. There is nothing to change on the page."
                    : soft
                        ? `Cosmetic. If it matters, look for a size, margin or line-height with a fraction of a pixel ${el ? `at or above ${el.selector}` : "above it"}.`
                        : shift
                            ? `${el ? `Move ${el.selector}` : "Move the content in this region"} ${describeShift({ dx: -shift.dx, dy: -shift.dy })} (check margin, padding, line-height and alignment).`
                            : colorChange
                                ? `Compare ${what} with the reference: a colour changed from ${refHex} to ${curHex} (check border, background, text and icon colours).`
                                : edge
                                    ? `Compare ${what} with the reference: an edge (border or box side) moved or changed, so check width, height, border and padding.`
                                    : samePalette
                                        ? `Compare ${what} with the reference: the colours match, so check position, line breaks, text and font.`
                                        : `Compare ${what} with the reference: check position, size, colour and text.`,
        });
    }
    // Only a background with nothing else to tell on it may say so.
    for (const f of findings) {
        if (!f.suggestion.endsWith(NOTHING_ELSE))
            continue;
        // One that speaks for several boxes covers them all.
        const box = / like it beside it\.$/.test(f.suggestion.slice(0, -NOTHING_ELSE.length)) ? f.region : (bySelector.get(f.element ?? "")?.box ?? f.region);
        if (box && findings.some((o) => o !== f && o.region && o.region.x < box.x + box.width && o.region.y < box.y + box.height && o.region.x + o.region.width > box.x && o.region.y + o.region.height > box.y))
            f.suggestion = `${f.suggestion.slice(0, -NOTHING_ELSE.length)} Something on it differs as well: see the other findings.`;
    }
    // Many small regions can each be "low" while together they cover a real
    // share of the page (the same change repeated across components). Say so,
    // so the loop cannot stop at target-reached while they remain.
    const diffShare = diffPixels / totalPixels;
    if (diffShare >= 0.01 && !findings.some((f) => f.severity !== "low")) {
        // Pixels that differ only because content moved by a pixel or two are no repeated change:
        // a 1px offset of the whole page must not block target-reached through this summary. That
        // holds for regions an element finding covers too (a low radius finding over a moved card),
        // and for content drawn half a pixel off (a fractional left or transform), which no whole-pixel
        // offset explains.
        for (const r of coveredRegions) {
            if (estimateShift(refBuf, curBuf, width, height, r) || halfShifted(refBuf, curBuf, width, height, r))
                shifted.add(r);
        }
        // Nor are the pixels of regions that hold only compression noise.
        for (const r of regions)
            if (isNoise(r) || (options.noise === "noisy" && sameShapes(refBuf, curBuf, width, height, r)))
                shifted.add(r);
        const shiftedPixels = [...shifted].reduce((n, r) => n + r.diffPixels, 0);
        const share = Math.max(0, diffPixels - shiftedPixels) / totalPixels;
        const regionsText = `${(diffShare * 100).toFixed(2)}% of pixels differ across ${regionTotal} region${regionTotal === 1 ? "" : "s"}`;
        findings.push(share >= 0.01
            ? {
                key: "visual-difference|global|",
                category: "visual-difference",
                severity: share >= 0.05 ? "high" : "medium",
                confidence: "medium",
                basis: "measured",
                expected: "Matching pixels",
                actual: regionsText,
                suggestion: "Many small regions differ. The same change may repeat across the page: check the repeated components (buttons, badges, list items).",
            }
            : {
                key: "visual-difference|global|",
                category: "visual-difference",
                severity: "low",
                confidence: "medium",
                basis: "measured",
                expected: "Matching pixels",
                actual: options.noise === "noisy" ? `${regionsText}, which the way the two pictures were made can explain` : `${regionsText}, mostly content drawn a pixel or two off`,
                suggestion: options.noise === "noisy"
                    ? "Compare pictures drawn at the same pixel ratio and saved as PNG to see whether anything is left."
                    : "Most differing pixels come from content offset by a pixel or two (see the region findings). Check a shared margin, border or rounding if it matters; otherwise this is cosmetic.",
            });
    }
    findings = dedupeByKey(findings);
    // With nothing else to fix but colours and corners, which move nothing, the height does not go away by itself.
    const stays = (f) => f.category === "size-mismatch" || f.category === "color" || f.category === "border-radius";
    if (sizeIssue && findings.every(stays) && reference.width === current.width) {
        findings = findings.map((f) => (f.category === "size-mismatch" ? { ...f, suggestion: `${heightGap(reference, current)}: check the space at the bottom, and whether a part is missing or extra there.` } : f));
    }
    findings = turning(findings, options.elements ?? [], refBuf, curBuf, width, height);
    findings.sort((a, b) => rank[a.severity] - rank[b.severity] || rank[a.confidence] - rank[b.confidence]);
    const [referencePng, currentPng, diffPng] = await Promise.all([
        toPng(refShown, width, height),
        toPng(curShown, width, height),
        toPng(out, width, height),
    ]);
    return {
        canvas: { width, height },
        referenceSize: { width: reference.width, height: reference.height },
        currentSize: { width: current.width, height: current.height },
        diffPixels,
        totalPixels,
        matchRatio: 1 - diffPixels / totalPixels,
        regions,
        findings,
        domAnalysis,
        places: analysis.places,
        warnings,
        diffPng,
        referencePng,
        currentPng,
    };
}
