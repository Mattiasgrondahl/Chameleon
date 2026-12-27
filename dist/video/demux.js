// Where the frames of a video file lie, and when each one is shown.
//
// Only the tables of the file are read here, never a picture. With them the browser can decode a file straight
// through (VideoDecoder) instead of looking up every frame by its time, and no frame can be missed. A file with
// anything unusual gives undefined, and is then read the slower way: a guess here would be a wrong time there.
//
// A file can be made to do harm. So every number in it is checked before anything is made as large as it says, a
// part has to end inside the part it lies in, and the numbers below say how much is read and kept at most.
import { open } from "node:fs/promises";
/** More than two hours at 60 frames a second. */
const MOST_SAMPLES = 500_000;
/** Bytes of all the tables of an MP4 together. */
const MOST_HEAD = 32_000_000;
/** Parts in one part: tracks, runs of frames, settings. Real files have a few dozen. */
const MOST_INSIDE = 1000;
/** Parts of the file itself. A live recording can have two for each frame. */
const MOST_PARTS = 200_000;
/** The same for WebM, whose parts are smaller. */
const MOST_IN_LIST = 100;
/** Of a WebM, on all levels: five for each frame of the longest one. */
const MOST_ELEMENTS = 2_500_000;
/** One value, such as what the decoder needs before the first frame. That takes some hundred bytes. */
const MOST_VALUE = 1 << 16;
class Odd extends Error {
}
/** Real files never state more frames than they hold. A little is let through: it does no harm. */
const MOST_SHARED = 16_000_000;
/** The frames lie on top of each other, so that a small file stands for an endless amount of them. */
export class Heaped extends Error {
}
export async function tableOf(file, kind, stop = () => undefined) {
    const h = await open(file, "r");
    let halted = false;
    const go = () => {
        try {
            stop();
        }
        catch (err) {
            halted = true;
            throw err;
        }
    };
    try {
        const { size } = await h.stat();
        const w = new Window(h, size, go);
        const t = kind === "mp4" ? await mp4(w) : await webm(w);
        if (t.samples.reduce((n, s) => n + s.size, 0) > size + MOST_SHARED)
            throw new Heaped();
        if (!t.samples.length || !t.samples[0].key || t.samples.some((s) => s.size <= 0 || s.at < 0 || s.at + s.size > size || !Number.isFinite(s.t)))
            return undefined;
        const times = t.samples.map((s) => s.t).sort((a, b) => a - b);
        // Two frames at one time: which of them is shown is up to the player.
        if (times.some((x, i) => i > 0 && x - times[i - 1] < 0.01))
            return undefined;
        return t;
    }
    catch (err) {
        // A table that ends too early, or is not there. Only the end of the time is passed on.
        if (halted || err instanceof Heaped)
            throw err;
        return undefined;
    }
    finally {
        await h.close();
    }
}
/**
 * Is this an MP4 or MOV without its index (moov)? A recording that was not finished, or whose end was never
 * copied, is like that, and no player opens it. Only true when every part of the file was walked over.
 */
export async function lacksIndex(file) {
    const h = await open(file, "r");
    try {
        const { size } = await h.stat();
        const w = new Window(h, size);
        let at = 0;
        for (let n = 0; at + 8 <= size && n < 10_000; n++) {
            const { type, len } = await outer(w, at);
            if (type === "moov")
                return false;
            at += len;
        }
        return at + 8 > size;
    }
    catch (err) {
        if (err instanceof Odd || err instanceof RangeError)
            return false;
        throw err;
    }
    finally {
        await h.close();
    }
}
/**
 * The codec of the picture as the file names it ("apcn", "V_MPEGH/ISO/HEVC"), or "" when the file has no
 * picture. Undefined: nobody could tell. Only for telling the user why a file did not open.
 */
export async function pictureCodec(file, kind) {
    const h = await open(file, "r");
    try {
        const { size } = await h.stat();
        const w = new Window(h, size);
        if (kind === "webm") {
            const ebml = await element(w, 0);
            const seg = await element(w, ebml.at + (ebml.size ?? 0));
            for (let at = seg.at, n = 0; at + 2 <= size && n < MOST_IN_LIST; n++) {
                const e = await element(w, at);
                if (e.id === ID.cluster || e.size === undefined)
                    return undefined;
                if (e.id === ID.tracks) {
                    for (const entry of (await list(w, e)).filter((k) => k.id === ID.entry)) {
                        const kids = await list(w, entry);
                        const type = kids.find((k) => k.id === 0x83), name = kids.find((k) => k.id === 0x86);
                        if (!type || uint(await w.get(type.at, type.size)) !== 1)
                            continue;
                        const text = name ? (await w.get(name.at, name.size)).toString("latin1") : "";
                        return /^[\w./-]{1,40}$/.test(text) ? text : undefined;
                    }
                    return "";
                }
                at = e.at + e.size;
            }
            return undefined;
        }
        for (let at = 0, n = 0; at + 8 <= size && n < 10_000; n++) {
            const { type, len, skip } = await outer(w, at);
            if (type === "moov") {
                const trak = boxes(await bytes(h, at + skip, len - skip)).find((b) => b.type === "trak" && kid(b.body, "mdia", "hdlr")?.toString("latin1", 8, 12) === "vide");
                if (!trak)
                    return "";
                const first = boxes(kid(trak.body, "mdia", "minf", "stbl", "stsd")?.subarray(8) ?? Buffer.alloc(0))[0];
                return first && /^[\w .-]{4}$/.test(first.type) ? first.type : undefined;
            }
            at += len;
        }
        return undefined;
    }
    catch (err) {
        if (err instanceof Odd || err instanceof RangeError)
            return undefined;
        throw err;
    }
    finally {
        await h.close();
    }
}
/** Does the file end before a part whose length it states? For files whose table cannot be used. */
export async function endsEarly(file, kind) {
    const h = await open(file, "r");
    try {
        const { size } = await h.stat();
        const w = new Window(h, size);
        if (kind === "webm") {
            const ebml = await element(w, 0);
            const seg = await element(w, ebml.at + (ebml.size ?? 0));
            return seg.id === ID.segment && seg.size !== undefined && seg.at + seg.size > size;
        }
        let live = false;
        for (let at = 0, n = 0; at + 8 <= size && n < 10_000; n++) {
            const { type, len } = await outer(w, at);
            if (type === "moof")
                live = true;
            if (at + len > size)
                return live || FILM_PART.test(type);
            at += len;
        }
        return false;
    }
    catch (err) {
        if (err instanceof Odd || err instanceof RangeError)
            return false;
        throw err;
    }
    finally {
        await h.close();
    }
}
const need = (ok) => {
    if (!ok)
        throw new Odd();
};
async function bytes(h, at, n) {
    need(n >= 0 && n <= MOST_HEAD);
    const b = Buffer.alloc(n);
    const { bytesRead } = await h.read(b, 0, n, at);
    need(bytesRead === n);
    return b;
}
/** Reads small pieces of a large file without asking the disk for each of them. */
class Window {
    h;
    size;
    stop;
    buf = Buffer.alloc(0);
    from = 0;
    steps = 0;
    constructor(h, size, stop = () => undefined) {
        this.h = h;
        this.size = size;
        this.stop = stop;
    }
    async get(at, n) {
        need(n >= 0 && at + n <= this.size && n <= MOST_VALUE);
        if (at < this.from || at + n > this.from + this.buf.length) {
            this.buf = await bytes(this.h, at, Math.min(MOST_VALUE, this.size - at));
            this.from = at;
        }
        return this.buf.subarray(at - this.from, at - this.from + n);
    }
    /** Before each part that is looked at, on whatever level: there is an end to them, and to the time. */
    step(most) {
        if (this.steps++ % 2000 === 0)
            this.stop();
        need(this.steps <= most);
    }
}
/** Parts of a file that has frames. Some programs add a text of their own behind them, and four letters of that are no part that breaks off. */
const FILM_PART = /^(ftyp|moov|mdat|moof|styp|sidx|mfra)$/;
function boxes(b) {
    const out = [];
    for (let i = 0; i + 8 <= b.length;) {
        let [n, head] = [b.readUInt32BE(i), 8];
        if (n === 1)
            [n, head] = [Number(b.readBigUInt64BE(i + 8)), 16];
        if (n === 0)
            n = b.length - i;
        // MOV ends some lists with four zero bytes.
        if (n < head || i + n > b.length)
            break;
        need(out.length < MOST_INSIDE);
        out.push({ type: b.toString("latin1", i + 4, i + 8), body: b.subarray(i + head, i + n) });
        i += n;
    }
    return out;
}
const kid = (b, ...path) => {
    let now = b;
    for (const p of path)
        now = now && boxes(now).find((x) => x.type === p)?.body;
    return now;
};
/** The box at this place of the file itself. */
async function outer(w, at) {
    const head = await w.get(at, Math.min(16, w.size - at));
    let [len, skip] = [head.readUInt32BE(0), 8];
    const type = head.toString("latin1", 4, 8);
    if (len === 1)
        [len, skip] = [Number(head.readBigUInt64BE(8)), 16];
    if (len === 0)
        len = w.size - at;
    need(len >= skip && /^[ -~\xa9]{4}$/.test(type));
    return { type, len, skip };
}
async function mp4(w) {
    const { size } = w;
    let moov;
    /** Where the tables of a live recording lie. They are read one at a time. */
    const parts = [];
    const bodyOf = ({ at, skip, len }) => (len - skip <= MOST_VALUE ? w.get(at + skip, len - skip) : bytes(w.h, at + skip, len - skip));
    let read = 0;
    let cut = false;
    for (let at = 0; at + 8 <= size;) {
        w.step(MOST_PARTS);
        const { type, len, skip } = await outer(w, at);
        if (at + len > size) {
            // In a live recording nobody can tell what would have come after it.
            cut = !!parts.length || FILM_PART.test(type);
            // The parts before it are whole.
            if (type === "moof")
                break;
        }
        if (type === "moov" || type === "moof") {
            read += len;
            need(at + len <= size && read <= MOST_HEAD);
            if (type === "moov")
                moov = await bytes(w.h, at + skip, len - skip);
            else
                parts.push({ at, skip, len });
        }
        at += len;
    }
    need(moov);
    const video = boxes(moov).filter((b) => b.type === "trak" && kid(b.body, "mdia", "hdlr")?.toString("latin1", 8, 12) === "vide");
    need(video.length === 1);
    const trak = video[0].body;
    const tkhd = kid(trak, "tkhd");
    const v1 = tkhd[0] === 1 ? 12 : 0;
    const id = tkhd.readUInt32BE(v1 ? 20 : 12);
    // A picture that is turned or mirrored is left to the player.
    const matrix = tkhd.subarray(40 + v1, 76 + v1);
    need(matrix.readInt32BE(0) > 0 && matrix.readInt32BE(16) > 0 && matrix.readInt32BE(4) === 0 && matrix.readInt32BE(12) === 0);
    const mdhd = kid(trak, "mdia", "mdhd");
    const scale = mdhd.readUInt32BE(mdhd[0] === 1 ? 20 : 12);
    need(scale > 0);
    const stbl = kid(trak, "mdia", "minf", "stbl");
    const entry = boxes(kid(stbl, "stsd").subarray(8));
    need(entry.length === 1);
    const { type, body } = entry[0];
    const [width, height] = [body.readUInt16BE(24), body.readUInt16BE(26)];
    const more = boxes(body.subarray(78));
    const pasp = more.find((b) => b.type === "pasp")?.body;
    need(!pasp || pasp.readUInt32BE(0) === pasp.readUInt32BE(4));
    need(!more.some((b) => b.type === "clap"));
    const hex = (n) => n.toString(16).padStart(2, "0");
    let codec = "";
    let description;
    if (type === "avc1") {
        const c = more.find((b) => b.type === "avcC")?.body;
        need(c && c.length > 6 && c.length <= MOST_VALUE);
        codec = `avc1.${hex(c[1])}${hex(c[2])}${hex(c[3])}`;
        description = c.toString("base64");
    }
    else if (type === "vp09") {
        const c = more.find((b) => b.type === "vpcC")?.body;
        need(c && c.length >= 7);
        codec = `vp09.${[c[4], c[5], c[6] >> 4].map((n) => String(n).padStart(2, "0")).join(".")}`;
    }
    else if (type === "av01") {
        const c = more.find((b) => b.type === "av1C")?.body;
        need(c && c.length >= 4);
        codec = av1Name(c);
    }
    else
        throw new Odd();
    // The edit list says which part of the track is shown, and from when. One plain part is understood here.
    let shift = 0;
    const elst = kid(trak, "edts", "elst");
    if (elst) {
        const [long, n] = [elst[0] === 1, elst.readUInt32BE(4)];
        need(n === 1);
        const start = long ? Number(elst.readBigInt64BE(16)) : elst.readInt32BE(12);
        need(start >= 0 && elst.readInt32BE(long ? 24 : 16) === 0x10000);
        shift = start;
    }
    const samples = [];
    const add = (dts, cts, at, n, key) => {
        need(samples.length < MOST_SAMPLES);
        samples.push({ t: ((dts + cts - shift) * 1000) / scale, at, size: n, key });
    };
    const stsz = kid(stbl, "stsz");
    need(stsz);
    const count = stsz.readUInt32BE(8);
    if (count) {
        need(count <= MOST_SAMPLES && !parts.length);
        const same = stsz.readUInt32BE(4);
        const co = kid(stbl, "stco"), co64 = kid(stbl, "co64");
        const chunks = (co ?? co64).readUInt32BE(4);
        const chunkAt = (i) => (co ? co.readUInt32BE(8 + i * 4) : Number(co64.readBigUInt64BE(8 + i * 8)));
        const stsc = kid(stbl, "stsc");
        const runs = stsc.readUInt32BE(4);
        need(chunks <= MOST_SAMPLES && runs <= MOST_SAMPLES);
        const stss = kid(stbl, "stss");
        const keys = stss && new Uint8Array(count);
        if (keys) {
            const n = stss.readUInt32BE(4);
            need(n <= count);
            for (let k = 0; k < n; k++)
                keys[stss.readUInt32BE(8 + k * 4) - 1] = 1;
        }
        const steps = spread(kid(stbl, "stts"), count, false);
        const ctts = kid(stbl, "ctts");
        const late = ctts && spread(ctts, count, true);
        let [i, dts] = [0, 0];
        for (let r = 0; r < runs && i < count; r++) {
            const [first, per] = [stsc.readUInt32BE(8 + r * 12) - 1, stsc.readUInt32BE(12 + r * 12)];
            const until = r + 1 < runs ? stsc.readUInt32BE(8 + (r + 1) * 12) - 1 : chunks;
            for (let c = first; c < until && i < count; c++) {
                need(per > 0 && c < chunks);
                let at = chunkAt(c);
                for (let k = 0; k < per && i < count; k++, i++) {
                    const n = same || stsz.readUInt32BE(12 + i * 4);
                    add(dts, late ? late[i] : 0, at, n, !keys || !!keys[i]);
                    at += n;
                    dts += steps[i];
                }
            }
        }
        need(i === count);
    }
    else {
        need(parts.length);
        const trex = boxes(kid(moov, "mvex")).filter((b) => b.type === "trex").map((b) => b.body).find((b) => b.readUInt32BE(4) === id);
        let dts = 0;
        for (const [i, m] of parts.entries()) {
            if (i % 200 === 0)
                w.stop();
            for (const { body: traf } of boxes(await bodyOf(m)).filter((b) => b.type === "traf")) {
                const inside = boxes(traf);
                const tfhd = inside.find((b) => b.type === "tfhd").body;
                if (tfhd.readUInt32BE(4) !== id)
                    continue;
                const flags = tfhd.readUInt32BE(0) & 0xffffff;
                let [p, base, len, big, flag] = [8, m.at, trex?.readUInt32BE(12) ?? 0, trex?.readUInt32BE(16) ?? 0, trex?.readUInt32BE(20) ?? 0];
                if (flags & 1) {
                    base = Number(tfhd.readBigUInt64BE(p));
                    p += 8;
                }
                if (flags & 2)
                    p += 4;
                if (flags & 8) {
                    len = tfhd.readUInt32BE(p);
                    p += 4;
                }
                if (flags & 0x10) {
                    big = tfhd.readUInt32BE(p);
                    p += 4;
                }
                if (flags & 0x20)
                    flag = tfhd.readUInt32BE(p);
                const tfdt = inside.find((b) => b.type === "tfdt")?.body;
                if (tfdt)
                    dts = tfdt[0] === 1 ? Number(tfdt.readBigUInt64BE(4)) : tfdt.readUInt32BE(4);
                let at = base;
                for (const { body: run } of inside.filter((b) => b.type === "trun")) {
                    const f = run.readUInt32BE(0) & 0xffffff;
                    const n = run.readUInt32BE(4);
                    let q = 8;
                    if (f & 1) {
                        at = base + run.readInt32BE(q);
                        q += 4;
                    }
                    let first;
                    if (f & 4) {
                        first = run.readUInt32BE(q);
                        q += 4;
                    }
                    for (let k = 0; k < n; k++) {
                        const d = f & 0x100 ? run.readUInt32BE((q += 4) - 4) : len;
                        const s = f & 0x200 ? run.readUInt32BE((q += 4) - 4) : big;
                        const g = f & 0x400 ? run.readUInt32BE((q += 4) - 4) : k === 0 && first !== undefined ? first : flag;
                        const c = f & 0x800 ? run.readInt32BE((q += 4) - 4) : 0;
                        add(dts, c, at, s, !(g & 0x10000));
                        at += s;
                        dts += d;
                    }
                }
            }
        }
    }
    // Every frame needs the ones decoded before it, so nothing after the first that is missing counts.
    const first = samples.findIndex((s) => s.at + s.size > size);
    // Places behind the end with good ones after them come from a wrong table, and not from a file that ends too early.
    if (first >= 0)
        cut ||= samples.every((s, i) => i < first || s.at + s.size > size);
    const lost = cut && first >= 0 ? samples.splice(first) : [];
    return { codec, description, width, height, samples, ...(cut ? { cut } : {}), ...(lost.length ? { lostFrom: lost.reduce((t, s) => Math.min(t, s.t), Infinity) } : {}) };
}
/** "This many frames with this number" as one number for each frame. */
function spread(b, count, signed) {
    const out = [];
    const n = b.readUInt32BE(4);
    for (let i = 0; i < n && out.length < count; i++) {
        const [k, v] = [b.readUInt32BE(8 + i * 8), signed ? b.readInt32BE(12 + i * 8) : b.readUInt32BE(12 + i * 8)];
        for (let j = 0; j < k && out.length < count; j++)
            out.push(v);
    }
    need(out.length === count);
    return out;
}
function av1Name(c) {
    const [profile, level, tier] = [c[1] >> 5, c[1] & 31, c[2] >> 7];
    const depth = c[2] & 0x40 ? (c[2] & 0x20 ? "12" : "10") : "08";
    return `av01.${profile}.${String(level).padStart(2, "0")}${tier ? "H" : "M"}.${depth}`;
}
// ---- WebM and MKV --------------------------------------------------------------------------------
const ID = { segment: 0x18538067, info: 0x1549a966, tracks: 0x1654ae6b, cluster: 0x1f43b675, scale: 0x2ad7b1, entry: 0xae, time: 0xe7, simple: 0xa3, group: 0xa0, block: 0xa1, back: 0xfb };
async function element(w, at) {
    w.step(MOST_ELEMENTS);
    const b = await w.get(at, Math.min(12, w.size - at));
    const idLen = Math.clz32(b[0]) - 23;
    need(idLen >= 1 && idLen <= 4);
    const id = b.readUIntBE(0, idLen);
    const len = Math.clz32(b[idLen]) - 23;
    need(len >= 1 && len <= 8 && b.length >= idLen + len);
    let size = b[idLen] & (0xff >> len);
    let unknown = size === 0xff >> len;
    for (let i = 1; i < len; i++) {
        const x = b[idLen + i];
        unknown &&= x === 0xff;
        size = size * 256 + x;
    }
    return { id, at: at + idLen + len, size: unknown ? undefined : size };
}
const uint = (b) => { need(b.length <= 8); return [...b].reduce((n, x) => n * 256 + x, 0); };
async function webm(w) {
    const { size } = w;
    const ebml = await element(w, 0);
    need(ebml.size !== undefined);
    const seg = await element(w, ebml.at + ebml.size);
    need(seg.id === ID.segment);
    const end = Math.min(size, seg.size === undefined ? size : seg.at + seg.size);
    let [scale, time] = [1_000_000, 0];
    let track;
    const samples = [];
    let cut = seg.size !== undefined && seg.at + seg.size > size;
    // Clusters of a live recording have no length, so clusters are walked into and not over.
    for (let at = seg.at; at + 2 <= end;) {
        // A recording that was cut off ends in the middle of a frame. What came before it is good.
        const e = await element(w, at).catch((err) => { if (samples.length && err instanceof Odd)
            return undefined; throw err; });
        if (!e) {
            cut = true;
            break;
        }
        if (e.id === ID.cluster) {
            at = e.at;
            continue;
        }
        need(e.size !== undefined);
        const next = e.at + e.size;
        if (next > size) {
            cut = true;
            break;
        }
        if (e.id === ID.info) {
            for (const k of await list(w, e))
                if (k.id === ID.scale)
                    scale = uint(await w.get(k.at, k.size));
        }
        else if (e.id === ID.tracks) {
            track = await videoTrack(w, e);
        }
        else if (e.id === ID.time)
            time = uint(await w.get(e.at, e.size));
        else if (e.id === ID.simple)
            await block(e, undefined);
        else if (e.id === ID.group) {
            const kids = await list(w, e);
            const b = kids.find((k) => k.id === ID.block);
            if (b)
                await block(b, !kids.some((k) => k.id === ID.back));
        }
        at = next;
    }
    async function block(e, key) {
        need(track);
        const b = await w.get(e.at, Math.min(12, e.size));
        const n = Math.clz32(b[0]) - 23;
        need(n >= 1 && n <= 4);
        const number = b.readUIntBE(0, n) - 2 ** (7 * n);
        if (number !== track.number)
            return;
        const flags = b[n + 2];
        need(!(flags & 0x06));
        // A frame that is not to be shown.
        need(!(flags & 0x08));
        need(samples.length < MOST_SAMPLES);
        samples.push({ t: ((time + b.readInt16BE(n)) * scale) / 1e6, at: e.at + n + 3, size: e.size - n - 3, key: key ?? !!(flags & 0x80) });
    }
    need(track);
    const { codec, width, height, description } = track;
    return { codec, width, height, description, samples, ...(cut ? { cut } : {}) };
}
async function list(w, e) {
    need(e.size !== undefined);
    const out = [];
    for (let at = e.at; at < e.at + e.size;) {
        const k = await element(w, at);
        // Parts that run past the end of the one they lie in could all point at the same bytes.
        need(k.size !== undefined && k.at + k.size <= e.at + e.size && out.length < MOST_IN_LIST);
        out.push(k);
        at = k.at + k.size;
    }
    return out;
}
async function videoTrack(w, tracks) {
    let found;
    for (const e of (await list(w, tracks)).filter((k) => k.id === ID.entry)) {
        const kids = await list(w, e);
        const of = async (id, from = kids) => { const k = from.find((x) => x.id === id); return k && (await w.get(k.at, k.size)); };
        const type = await of(0x83);
        if (!type || uint(type) !== 1)
            continue;
        need(!found);
        // Content that is packed or locked.
        need(!kids.some((k) => k.id === 0x6d80));
        const name = (await of(0x86)).toString("latin1");
        const priv = await of(0x63a2);
        const codecPrivate = priv && Buffer.from(priv);
        const video = kids.find((k) => k.id === 0xe0);
        need(video);
        const inside = await list(w, video);
        const [width, height] = [uint((await of(0xb0, inside))), uint((await of(0xba, inside)))];
        // Cut edges and stretched pixels are left to the player.
        need(!inside.some((k) => [0x54aa, 0x54bb, 0x54cc, 0x54dd].includes(k.id) && k.size));
        const [dw, dh] = [await of(0x54b0, inside), await of(0x54ba, inside)].map((b) => b && uint(b));
        need((dw === undefined || dw === width) && (dh === undefined || dh === height));
        // Turned pictures (Projection).
        need(!inside.some((k) => k.id === 0x7670));
        let codec;
        let description;
        if (name === "V_VP8")
            codec = "vp8";
        else if (name === "V_VP9")
            codec = "vp09.00.10.08";
        else if (name === "V_AV1") {
            need(codecPrivate && codecPrivate.length >= 4);
            codec = av1Name(codecPrivate);
        }
        else if (name === "V_MPEG4/ISO/AVC") {
            need(codecPrivate && codecPrivate.length > 6);
            codec = `avc1.${codecPrivate.toString("hex", 1, 4)}`;
            description = codecPrivate.toString("base64");
        }
        else
            throw new Odd();
        found = { number: uint((await of(0xd7))), codec, width, height, description };
    }
    need(found);
    return found;
}
