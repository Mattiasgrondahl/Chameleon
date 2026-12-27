import { round3, Stopped } from "./open.js";
import { difference, grayOf, join, mixOf, MOVED, PIXEL, SMALL, toneOf, toPx, wholeShift } from "./signal.js";
/** Counted up when the same video would give another answer: older saved analyses are then not used. */
export const ANALYSIS_VERSION = 8;
export const DETAILS = ["overview", "standard", "detailed"];
/** Frames looked at first, closest distance between them, closer looks, and frames named in the answer. */
export const BUDGET = {
    overview: { samples: 120, stepMs: 250, closer: 60, frames: 9 },
    standard: { samples: 300, stepMs: 125, closer: 160, frames: 20 },
    detailed: { samples: 700, stepMs: 50, closer: 300, frames: 48 },
};
export const EVENT_TYPES = ["cut", "fade", "flash", "sudden-change", "brightness-increase", "brightness-decrease", "colour-change", "motion", "static"];
/** The share of the px that has to change to count. */
export const LEAST_SHARE = 0.0012;
/** A slow fade changes no pixel much from one look to the next, but all of them a little. */
const STILL_MEAN = 0.004;
/** A new picture: most of the frame, in one step. */
const CUT_SHARE = 0.3;
const CUT_MEAN = 0.045;
/** A picture whose brightness scatters by less is one plain colour. */
const PLAIN = 0.012;
/** So little of a fade is taken for standing still. */
const FADE_REST = 0.005;
/** A change up to this long gets so many frames of its own. */
const DENSE_MS = 1250;
const DENSE = 24;
/** Two frames this far apart show a slow film or slides: the frames beside them are no measure for a movement. */
const SLOW_MS = 200;
export async function analyse(src, detail, clock, range) {
    const b = BUDGET[detail];
    const from = Math.max(0, range?.from ?? 0);
    const to = Math.min(src.durationMs, range?.to ?? src.durationMs);
    const warnings = [];
    const seen = new Map();
    const even = new Set();
    const step = Math.max(b.stepMs, (to - from) / Math.max(1, b.samples - 1));
    const times = [];
    for (let t = from; t < to; t += step)
        times.push(t);
    times.push(to);
    let stoppedAt;
    /** No more can be read now. */
    let upToHere = false;
    let looked = 0;
    // A short part is read whole. Then nothing can be missed, and the looks below cost nothing.
    const inside = src.times?.filter((t) => t >= from - 0.5 && t <= to + 0.5);
    let every;
    if (inside?.length && inside.length <= b.samples) {
        const all = [];
        try {
            for await (const p of src.every(from, to, b.samples + 1, { width: SMALL }))
                all.push(p);
            if (all.length >= inside.length)
                every = all;
        }
        catch (err) {
            if (!(err instanceof Stopped))
                throw err;
        }
        looked = all.length;
    }
    const apartOf = inside && inside.length > 1 ? inside.slice(1).map((t, i) => t - inside[i]).sort((x, y) => x - y) : undefined;
    /** The usual distance of two frames, where the file tells the time of each. */
    const usual = apartOf?.[apartOf.length >> 1];
    /** The distance of two frames while things move: the middle one is no measure for that where most of the time is holes. */
    const quick = apartOf?.[apartOf.length >> 2];
    // A screen recorder makes a frame only when the picture changes. The picture before a long wait was on the screen
    // until the next frame, so it is put there once more: the wait is then a rest, and what follows begins after it.
    const copies = new WeakSet();
    const wait = Math.max(Math.min(2 * SLOW_MS, Math.max(SLOW_MS, 3 * (quick ?? 0))), 1.5 * rateGap(src.times));
    const heldOn = (p) => {
        if (src.kind !== "video")
            return undefined;
        const next = inside?.find((t) => t > p.t + 0.5);
        if (next === undefined || next - p.t < wait)
            return undefined;
        const q = { ...p, t: next - 1 };
        copies.add(q);
        return q;
    };
    /** A change from one picture to the next that had this long to happen, also when the first of the two is a copy. */
    const slow = (p, q) => q.t - p.t >= SLOW_MS || copies.has(p);
    if (every)
        every = every.flatMap((p) => { const q = heldOn(p); return q ? [p, q] : [p]; });
    const grab = async function* (at, o) {
        if (!every)
            yield* src.grab(at, o);
        else
            for (const t of at)
                yield every.reduce((x, p) => (p.t <= t + 0.5 ? p : x));
    };
    const count = () => { if (!every)
        looked++; };
    try {
        for await (const p of grab(times, { width: SMALL })) {
            count();
            seen.set(p.t, p);
            even.add(p.t);
        }
    }
    catch (err) {
        if (!(err instanceof Stopped) || !seen.size)
            throw err;
        stoppedAt = Math.max(...seen.keys());
        upToHere = true;
        warnings.push(`${err.message} Only the part up to ${say(stoppedAt)} was looked at.`);
    }
    if (src.breaks?.says && stoppedAt === undefined && to >= src.breaks.at - 1) {
        stoppedAt = src.breaks.at;
        warnings.push(brokenOff(src.breaks));
    }
    for (const p of [...seen.values()]) {
        const q = heldOn(p);
        if (q && (stoppedAt === undefined || q.t <= stoppedAt)) {
            seen.set(q.t, q);
            even.add(q.t);
        }
    }
    const order = () => [...seen.values()].sort((x, y) => x.t - y.t);
    // ---- A closer look at the largest changes, down to two frames that follow each other.
    const jumps = [];
    let left = b.closer;
    const pairs = order().slice(1).map((q, i) => ({ p: order_(seen)[i], q, d: undefined }));
    for (const x of pairs)
        x.d = difference(x.p, x.q);
    const look = async (t, exact = false) => {
        left--;
        count();
        for await (const p of grab([t], { width: SMALL, exact })) {
            const had = seen.get(p.t);
            if (!had)
                seen.set(p.t, p);
            return had ?? p;
        }
        throw new Error("no picture");
    };
    const close = new Set();
    if (every)
        jumps.push(...jumpsIn(every, slow));
    else
        try {
            for (const x of [...pairs].sort((u, v) => v.d.mean - u.d.mean)) {
                if (left <= 4 || upToHere || x.d.share < 0.02)
                    break;
                close.add(x);
                let [p, q, d] = [x.p, x.q, x.d];
                const whole = d;
                while (left > 0 && q.t - p.t > 2) {
                    const m = await look((p.t + q.t) / 2);
                    if (m === p || m === q || m.t <= p.t || m.t >= q.t) {
                        // A time in the middle shows the frame before it. The frame just before q can still be another one.
                        const last = q.t - p.t > 4 ? await look(q.t - 1.5, true) : p;
                        if (last.t <= p.t || last.t >= q.t)
                            break;
                        const [dl, dr] = [difference(p, last), difference(last, q)];
                        if (dl.mean >= dr.mean)
                            [q, d] = [last, dl];
                        else
                            [p, d] = [last, dr];
                        continue;
                    }
                    const [dl, dr] = [difference(p, m), difference(m, q)];
                    // Both halves change alike: this is gradual. A finer look tells nothing new.
                    if (Math.max(dl.mean, dr.mean) < 0.62 * d.mean && q.t - p.t < 90) {
                        d = whole;
                        p = x.p;
                        q = x.q;
                        break;
                    }
                    if (dl.mean >= dr.mean)
                        [q, d] = [m, dl];
                    else
                        [p, d] = [m, dr];
                }
                if (q.t - p.t <= Math.max(120, 0) && d.mean >= 0.6 * whole.mean && d !== whole)
                    jumps.push({ before: p, after: q, d });
                else if (d === whole && (await neighbours(src, p, q)))
                    jumps.push({ before: p, after: q, d });
                else if (big(whole) && x.q.t - x.p.t <= 300 && left > 40 && wholeShift(grayOf(x.p), grayOf(x.q)).left > MOVED) {
                    // Everything moves here, so the halves above lead anywhere. A cut in it shows only frame by frame.
                    const near = [];
                    for await (const m of src.every(x.p.t, x.q.t, 40, { width: SMALL }))
                        near.push(m);
                    left -= near.length;
                    looked += near.length;
                    jumps.push(...jumpsIn(near, slow).filter((j) => j.inMove));
                }
            }
        }
        catch (err) {
            if (!(err instanceof Stopped))
                throw err;
            warnings.push(`${err.message} Some changes were not looked at closely.`);
        }
    // The budget is used up. A new picture is still a new picture, only its moment is less exact.
    for (const [n, x] of pairs.entries()) {
        if (every || close.has(x) || !big(x.d))
            continue;
        if (x.d.mean > 2.5 * Math.max(pairs[n - 1]?.d?.mean ?? 0, pairs[n + 1]?.d?.mean ?? 0))
            jumps.push({ before: x.p, after: x.q, d: x.d, rough: true });
    }
    if (left <= 4)
        warnings.push("There are more changes than this level looks at closely, so some times are less exact (errorMs). Ask for a shorter range or more detail.");
    // ---- What each jump is.
    // Two frames right after each other hardly differ even in the middle of a movement, so the frames of the
    // closer look count only where they stand on the two sides of a jump.
    for (const j of jumps)
        for (const p of [j.before, j.after]) {
            even.add(p.t);
            if (!seen.has(p.t))
                seen.set(p.t, p);
        }
    const list = order().filter((p) => even.has(p.t));
    const at = (t) => list.findIndex((p) => p.t >= t - 0.01);
    const events = [];
    const cuts = [];
    const taken = new Set();
    jumps.sort((x, y) => x.after.t - y.after.t);
    try {
        for (const j of jumps) {
            if (j.rough || j.around !== undefined)
                continue;
            // Before a copy stands the same picture, so what is beside the change lies one usual step away.
            const gap = copies.has(j.before) ? quick : j.after.t - j.before.t;
            const sides = [];
            for await (const p of grab([j.before.t - gap / 2, j.after.t + gap * 1.5], { width: SMALL, exact: true }))
                sides.push(p);
            looked += 2;
            j.around = Math.max(difference(sides[0], j.before).mean, difference(j.after, sides[1]).mean);
        }
    }
    catch (err) {
        if (!(err instanceof Stopped))
            throw err;
    }
    // A picture that is held has no frame after it that could be missed.
    const held = (p, q) => usual !== undefined && !inside.some((t) => t > p.t + 0.5 && t < q.t - 0.5);
    const frameGap = (t) => {
        const i = at(t);
        return i > 0 ? (held(list[i - 1], list[i]) ? Math.min(usual, list[i].t - list[i - 1].t) : list[i].t - list[i - 1].t) : 0;
    };
    /**
     * When a change that shows between list[a] and list[z] began, and the first frame that shows it. A screen recorder
     * makes no frame while nothing changes: after such a wait, the first frame that looks different is the start, not
     * the last one before the wait. It can make one more frame of the old picture first, and then that one is the start.
     */
    const beganAt = async (a, z) => {
        const from = list[a];
        if (quick === undefined)
            return { t: from.t };
        const hole = Math.max(3 * quick, 100);
        const next = inside.find((t) => t > from.t + 0.5);
        if (next === undefined || (!copies.has(from) && next - from.t <= hole && !every))
            return { t: from.t };
        let frames = every;
        if (!frames) {
            // A long video is not read whole. Only where a wait comes before them, the frames after it are read.
            frames = [];
            try {
                for await (const p of src.every(next, list[z].t, DENSE, { width: SMALL }))
                    frames.push(p);
            }
            catch (err) {
                if (!(err instanceof Stopped))
                    throw err;
            }
            looked += frames.length;
        }
        const first = frames.find((p) => p.t > from.t + 0.5 && p.t <= list[z].t + 0.01 && difference(from, p).share > 0);
        let [t, before] = [copies.has(from) ? next : from.t, from.t];
        for (const x of inside) {
            if (!first || x <= before + 0.5 || x > first.t + 0.5)
                continue;
            if (x - before > hole)
                t = x;
            before = x;
        }
        return { t, first, frames };
    };
    /** The rest before it lasts until then. */
    const startOf = async (a, z) => {
        const began = await beganAt(a, z);
        const rest = began.t > list[a].t ? events.find((e) => e.type === "static" && Math.abs(e.endMs - list[a].t) < 0.01) : undefined;
        if (rest)
            rest.endMs = began.t;
        return began;
    };
    /** After a wait, one frame shows all of the change and nothing moves after it: the picture changed at once. */
    const atOnce = (a, z, { first, frames }) => copies.has(list[a]) && !!first && [...frames, list[z]].every((p) => p.t <= first.t || p.t > list[z].t + 0.01 || difference(first, p).share <= LEAST_SHARE);
    for (const [k, j] of jumps.entries()) {
        if (taken.has(j))
            continue;
        // Does the picture come back? Then it was a flash, however large it was.
        let back;
        for (let i = at(j.after.t) + 1; i < list.length && list[i].t - j.after.t <= 1200; i++)
            if (difference(j.before, list[i]).mean < 0.2 * j.d.mean) {
                back = list[i];
                break;
            }
        const [was, is] = [toneOf(j.before), toneOf(j.after)];
        if (back && Math.abs(is.luma - was.luma) >= 0.02 && (is.spread < 0.03 || (onlyLighter(j.before, j.after) && (was.spread < 0.02 || alike(j.before, j.after) > 0.5)))) {
            const end = jumps.slice(k + 1).find((o) => o.after.t <= back.t + 0.01 && o.after.t > j.after.t);
            for (const o of jumps)
                if (o.after.t > j.after.t && o.after.t <= back.t + 0.01)
                    taken.add(o);
            events.push({ type: "flash", startMs: j.after.t, endMs: end?.after.t ?? back.t, evidence: "measured", errorMs: round3(end ? frameGap(end.after.t) : frameGap(back.t)), ...boxOf(j.d, src), value: { from: r2(was.luma), peak: r2(is.luma) } });
            continue;
        }
        const by = j.d.share >= 0.1 ? wholeShift(grayOf(j.before), grayOf(j.after)) : undefined;
        // One jerk of a shaken picture, not a new one.
        if (by && by.left < MOVED && Math.hypot(by.dx, by.dy) < 0.08 * SMALL)
            continue;
        // The same view in another light: a lamp, a coloured layer over it, a page that turns dark.
        const light = big(j.d) && sameView(j.before, j.after);
        // One colour for a moment, and then something else: the scene begins after it.
        const next = jumps.slice(k + 1).find((o) => o.after.t > j.after.t && o.after.t - j.after.t <= 500);
        if (light && back) {
            for (const o of jumps)
                if (o.after.t > j.after.t && o.after.t <= back.t + 0.01)
                    taken.add(o);
            events.push({ type: "flash", startMs: j.after.t, endMs: back.t, evidence: "measured", errorMs: round3(frameGap(back.t)), value: { from: hex(was.rgb), peak: hex(is.rgb) } });
            continue;
        }
        if (!back && next && big(j.d) && big(next.d) && is.spread < 0.012 && was.spread >= 0.012 && difference(j.after, next.before).share < 0.02) {
            events.push({ type: "flash", startMs: j.after.t, endMs: next.after.t, evidence: "measured", errorMs: round3(j.after.t - j.before.t), value: { from: r2(was.luma), peak: r2(is.luma) } });
            continue;
        }
        if (back && (j.d.share < CUT_SHARE || (!slow(j.before, j.after) && back.t - j.after.t <= Math.max(50, 1.5 * (j.after.t - j.before.t))))) {
            for (const o of jumps)
                if (o.after.t > j.after.t && o.after.t <= back.t + 0.01)
                    taken.add(o);
            events.push({ type: "sudden-change", startMs: j.after.t, endMs: back.t, evidence: "measured", errorMs: round3(frameGap(j.after.t)), ...boxOf(j.d, src), value: { share: r2(j.d.share) } });
            continue;
        }
        // In a fast pan every frame is this different from the next. A cut stands out from its surroundings.
        const alone = j.d.mean > 2.5 * (j.around ?? 0) || !!j.inMove || (!!by && by.left > MOVED && !j.rough && slow(j.before, j.after));
        if (light)
            events.push({ type: "sudden-change", startMs: j.after.t, endMs: j.after.t, evidence: "measured", errorMs: round3(j.after.t - j.before.t), value: { share: r2(j.d.share), from: hex(was.rgb), to: hex(is.rgb) } });
        else if (by && big(j.d) && alone) {
            cuts.push(j.after.t);
            events.push({ type: "cut", startMs: j.after.t, endMs: j.after.t, evidence: j.rough ? "estimated" : "measured", errorMs: round3(j.after.t - j.before.t), value: { share: r2(j.d.share) } });
        }
        else if (alone && j.d.share >= 0.01)
            events.push({ type: "sudden-change", startMs: j.after.t, endMs: j.after.t, evidence: "measured", errorMs: round3(j.after.t - j.before.t), ...boxOf(j.d, src), value: { share: r2(j.d.share) } });
    }
    // ---- Runs of change between the cuts.
    // A jump that turned out to be nothing of its own is a part of the movement around it.
    const steps = [...cuts, ...events.filter((e) => e.type === "sudden-change").flatMap((e) => [e.startMs, e.endMs]), ...jumps.filter((j) => events.some((e) => e.type === "flash" && j.after.t >= e.startMs - 0.01 && j.after.t <= e.endMs + 0.01)).map((j) => j.after.t)];
    const isCut = (t) => steps.some((c) => Math.abs(c - t) < 0.01);
    const flashes = events.filter((e) => e.type === "flash");
    const inFlash = (t) => flashes.some((f) => t >= f.startMs - 0.01 && t <= f.endMs + 0.01);
    const samples = list.map((p, i) => {
        const d = i ? difference(list[i - 1], p) : { mean: 0, share: 0 };
        return { t: p.t, ...toneOf(p), change: d.mean, share: d.share };
    });
    // Something short between two looks is a movement too, where the frames between them are known.
    const stir = list.map((p, i) => {
        if (!i)
            return { mean: 0, share: 0 };
        const all = [...(every ?? []).filter((q) => q.t > list[i - 1].t && q.t < p.t), p].map((q) => difference(list[i - 1], q));
        return { mean: Math.max(...all.map((d) => d.mean)), share: Math.max(...all.map((d) => d.share)), box: all.reduce((b, d) => join(b, d.box), undefined) };
    });
    const small = specks(list);
    const boxes = list.map((p, i) => (i && !isCut(p.t) ? small[i] ?? stir[i].box : undefined));
    const fades = [];
    const slides = [];
    const exact = [];
    /** A short stretch is only a few looks long, and then it is chance where they fall. So more frames are read there. */
    const denser = async (from, to) => {
        if (left < DENSE || upToHere || to.t - from.t > DENSE_MS || !apart(from, to))
            return [from, to];
        left -= DENSE;
        const out = [from];
        try {
            for await (const p of grab(Array.from({ length: DENSE }, (_, k) => from.t + ((k + 1) * (to.t - from.t)) / (DENSE + 1)), { width: SMALL })) {
                count();
                if (p.t > out[out.length - 1].t + 0.01 && p.t < to.t - 0.01)
                    out.push(p);
            }
        }
        catch (err) {
            if (!(err instanceof Stopped))
                throw err;
        }
        return [...out, to];
    };
    /** Grain changes every px a little too, but two far frames differ as much by it as two neighbours. In a slow fade they differ more. */
    const grows = (k) => {
        let [a, z] = [k - 1, k];
        while (a > 0 && k - 1 - a < 4 && !isCut(list[a].t))
            a--;
        while (z + 1 < list.length && z - k < 4 && !isCut(list[z + 1].t))
            z++;
        return z - a < 3 || Math.max(difference(list[a], list[z]).mean, difference(list[a], list[k]).mean, difference(list[k - 1], list[z]).mean) > 1.5 * stir[k].mean;
    };
    const clear = (k) => stir[k].share > LEAST_SHARE || !!small[k];
    const changes = list.map((_, k) => k > 0 && (clear(k) || (stir[k].mean > STILL_MEAN && grows(k))));
    // Far frames also differ shortly before a movement begins and shortly after it ends. There the neighbours differ by the grain only, as in the part where nothing but grain is seen.
    for (let k = 1, z; k < list.length; k = z + 1) {
        for (z = k; z + 1 < list.length && !isCut(list[z + 1].t); z++)
            ;
        const span = Array.from({ length: z - k + 1 }, (_, n) => k + n);
        const quiet = span.filter((n) => !changes[n] && stir[n].mean > STILL_MEAN).map((n) => stir[n].mean);
        const own = (n) => clear(n) || stir[n].mean > 1.05 * Math.max(...quiet);
        if (quiet.length < 2)
            continue;
        for (const n of span.filter((n) => changes[n] && !changes[n - 1])) {
            const end = (span.find((m) => m > n && !changes[m]) ?? z + 1) - 1;
            const mine = span.filter((m) => m >= n && m <= end && own(m));
            if (mine.length)
                for (let m = n; m <= end; m++)
                    changes[m] = m >= mine[0] && m <= mine[mine.length - 1];
        }
    }
    const moves = (k) => changes[k];
    let i = 1;
    while (i < list.length) {
        const moving = moves(i) && !isCut(list[i].t);
        let j = i;
        // One quiet frame inside a movement is an unlucky pair, not a rest.
        while (j + 1 < list.length && !isCut(list[j + 1].t) && (moves(j + 1) === moving || (moving && j + 2 < list.length && moves(j + 2) && !isCut(list[j + 2].t) && list[j + 2].t - list[j].t < 220)))
            j++;
        if (isCut(list[i].t)) {
            i++;
            continue;
        }
        const [a, z] = [i - 1, j];
        // So slow that no two looks differ, and yet it ends as another picture.
        if (moving || difference(list[a], list[z]).share > 0.02) {
            const near = z - a < DENSE ? await denser(list[a], list[z]) : [];
            const part = near.length > z - a + 1 ? near : list.slice(a, z + 1);
            const fade = fadeIn(part) ?? fadeIn(part, true);
            const slide = fade ? undefined : slideIn(part);
            // The light can also change while the picture moves on.
            const relit = !!fade && (sameView(fade.from, fade.to) || movedOn(fade.from, fade.to));
            if (slide)
                slides.push(slide);
            const flash = fade && flashes.find((e) => fade.from.t >= e.startMs - 0.01 && fade.from.t <= e.endMs + 0.01);
            if (fade)
                exact.push(fade);
            // A flash that dies away is a fade as well, back to the picture from before it.
            if (fade && flash && !apart(fade.to, list[Math.max(0, at(flash.startMs) - 1)])) {
                if (fade.to.t > flash.endMs)
                    Object.assign(flash, { endMs: fade.to.t, errorMs: round3(fade.error) });
                // The light went up or down, and the view is still the same one: that is told as a change of brightness.
            }
            else if (fade && !inFlash(fade.to.t) && !relit) {
                fades.push(fade);
                const [t0, t1] = [toneOf(fade.from), toneOf(fade.to)];
                events.push({ type: "fade", startMs: fade.from.t, endMs: fade.to.t, evidence: "estimated", errorMs: round3(fade.error), value: { ...(t0.spread < PLAIN ? { from: "one plain colour", fromColour: colourName(t0) } : {}), ...(t1.spread < PLAIN ? { to: "one plain colour", toColour: colourName(t1) } : {}), rest: r2(fade.rest) } });
            }
            let box;
            let most = 0;
            for (let k = i; k <= j; k++) {
                box = join(box, boxes[k]);
                most = Math.max(most, stir[k].share);
            }
            // The same view in other colours, but as bright as before: no other event tells of it.
            const untold = !!fade && relit && Math.abs(toneOf(fade.from).luma - toneOf(fade.to).luma) < 0.04;
            // What a flash over the whole picture does while it dies away is told with the flash.
            const ofFlash = flashes.some((f) => !f.box && list[a].t >= f.startMs - 0.01 && list[z].t <= f.endMs + 0.01);
            if (untold || (!ofFlash && !(fade && fade.from.t - list[a].t <= frameGap(list[i].t) && list[z].t - fade.to.t <= frameGap(list[z].t)))) {
                const began = await startOf(a, z);
                const t = began.t;
                const where = box ? { box: toPx(box, src.width, src.height) } : {};
                if (fade || !atOnce(a, z, began))
                    events.push({ type: "motion", startMs: t, endMs: list[z].t, evidence: "measured", errorMs: round3(Math.max(frameGap(list[i].t), frameGap(list[z].t))), ...where, value: { mostShare: r2(most) } });
                // A jump with a part of its own has been told already.
                else if (!events.some((e) => e.type !== "static" && e.startMs <= t + 0.01 && e.endMs >= t - 1))
                    events.push({ type: "sudden-change", startMs: t, endMs: t, evidence: "measured", errorMs: round3(t - list[a].t), ...where, value: { share: r2(most) } });
            }
        }
        else {
            const small = creep(list.slice(a, z + 1));
            const rest = (from, to) => { if (list[to].t - list[from].t >= 200)
                events.push({ type: "static", startMs: list[from].t, endMs: list[to].t, evidence: "measured", errorMs: round3(frameGap(list[to].t)) }); };
            if (small) {
                const [from, to] = [a + small.from, a + small.to];
                rest(a, from);
                events.push({ type: "motion", startMs: (await startOf(from, to)).t, endMs: list[to].t, evidence: "measured", errorMs: round3(Math.max(frameGap(list[from + 1].t), frameGap(list[to].t))), box: toPx(small.box, src.width, src.height), value: { mostShare: r2(small.share) } });
                rest(to, z);
            }
            else
                rest(a, z);
        }
        i = j + 1;
    }
    for (const e of toneChanges(samples, isCut, frameGap, inFlash)) {
        // The same change was looked at more closely: then its ends are known better.
        const m = exact.find((x) => Math.abs(x.from.t - e.startMs) <= 1.5 * e.errorMs && Math.abs(x.to.t - e.endMs) <= 1.5 * e.errorMs);
        events.push(m ? { ...e, startMs: m.from.t, endMs: m.to.t, errorMs: round3(m.error) } : e);
    }
    events.sort((x, y) => x.startMs - y.startMs || x.endMs - y.endMs);
    // A player shows the last picture until the end, also when no new one comes for seconds.
    const last = list[list.length - 1].t;
    if (stoppedAt === undefined && to > last) {
        const rest = events.find((e) => e.type === "static" && Math.abs(e.endMs - last) < 0.01);
        if (rest)
            rest.endMs = to;
        else if (to - last >= Math.max(200, 2 * (usual ?? 0)))
            events.push({ type: "static", startMs: last, endMs: to, evidence: "measured", errorMs: 0 });
    }
    const late = list[0].t - from > 100;
    if (late)
        warnings.push(`There is no picture before ${say(list[0].t)}.`);
    const bounds = [{ t: late ? list[0].t : from, begins: "start" }];
    for (const t of cuts)
        bounds.push({ t, begins: "cut" });
    // One plain colour is no scene of its own: the time in it belongs to the picture that faded out, and the next scene begins when the fade up from it is done.
    const plain = (p) => toneOf(p).spread < PLAIN;
    const fresh = (t) => { const start = Math.max(bounds[0].t, ...cuts.filter((c) => c < t), ...slides.map((x) => x.to.t).filter((c) => c < t)); return list.every((p) => p.t < start - 0.01 || p.t > t + 0.01 || plain(p)); };
    // The other side of it need not be a fade: a circle that opens, for example.
    const comesBack = (f) => { const next = Math.min(...[...cuts, ...fades.map((x) => x.from.t), ...slides.map((x) => x.from.t)].filter((t) => t >= f.to.t - 0.01)); return list.some((p) => p.t > f.to.t && p.t < next && !plain(p)); };
    for (const f of fades)
        if (apart(f.from, f.to) && (!plain(f.to) || comesBack(f)) && !(plain(f.from) && fresh(f.from.t)))
            bounds.push({ t: f.to.t, begins: "fade" });
    for (const f of slides) {
        bounds.push({ t: f.to.t, begins: "slide" });
        warnings.push(`From ${say(f.from.t)} to ${say(f.to.t)} another picture comes in by a wipe or a slide. That a new scene begins there is an estimate.`);
    }
    bounds.sort((x, y) => x.t - y.t);
    const end = stoppedAt ?? to;
    const scenes = bounds.map((x, n) => ({ id: `s${n + 1}`, startMs: round3(x.t), endMs: round3(bounds[n + 1]?.t ?? end), begins: x.begins, frames: [] }));
    const frames = keyFrames(list, scenes, events, b.frames);
    const gap = every ? 0 : list.slice(1).reduce((n, p, k) => (held(list[k], p) ? n : Math.max(n, p.t - list[k].t)), 0);
    if (scenes.length > b.frames)
        warnings.push(`There are ${scenes.length} scenes and ${b.frames} frames at this level, so some scenes have no frame of their own.`);
    return {
        version: ANALYSIS_VERSION,
        detail,
        video: { name: src.name, sha: src.sha, width: src.width, height: src.height, durationMs: src.durationMs, kind: src.kind, bytes: src.bytes },
        range: { from: round3(from), to: round3(to) },
        scenes,
        events: events.map((e, n) => ({ id: `e${n + 1}`, ...e, startMs: round3(e.startMs), endMs: round3(e.endMs) })),
        frames,
        samples: samples.map((s) => ({ t: s.t, luma: r4(s.luma), rgb: s.rgb.map(Math.round), spread: r4(s.spread), change: r4(s.change), share: r4(s.share) })),
        gapMs: round3(gap),
        looked,
        ...(stoppedAt !== undefined ? { stoppedAt: round3(stoppedAt) } : {}),
        warnings,
    };
}
/**
 * The distance of the frames of a file in which nearly all of them come at one distance: that is its rate, however
 * slow, and only what is clearly longer is a wait. 0 for a file without one rate, or with too few frames to tell.
 */
function rateGap(times = []) {
    const apart = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
    const low = apart[apart.length >> 2];
    return apart.length >= 3 && apart[Math.floor(0.9 * (apart.length - 1))] <= 1.25 * low ? low : 0;
}
const r2 = (n) => Math.round(n * 100) / 100;
const r4 = (n) => Math.round(n * 10_000) / 10_000;
const order_ = (m) => [...m.values()].sort((x, y) => x.t - y.t);
const boxOf = (d, src) => (d.box && d.box.width * d.box.height < 0.9 ? { box: toPx(d.box, src.width, src.height) } : {});
/** Where one scene ends and the next begins, for what is measured scene by scene. What a fade to or from one plain colour shows belongs to neither side, also at the ends of a film. */
export function breaksOf(a) {
    const out = a.scenes.slice(1).map((x) => ({ fromMs: a.events.find((e) => e.type !== "static" && x.begins !== "cut" && Math.abs(e.endMs - x.startMs) < 0.01)?.startMs ?? x.startMs, toMs: x.startMs }));
    for (const e of a.events)
        if (e.type === "fade" && (e.value?.from || e.value?.to) && !out.some((b) => b.fromMs < e.endMs && e.startMs < b.toMs))
            out.push({ fromMs: e.startMs, toMs: e.endMs });
    return out.sort((x, y) => x.toMs - y.toMs);
}
/** What is said about a file that is cut off. */
export const brokenOff = (b) => (b.says ? `The file breaks off at ${say(b.at)}; it says it is ${Math.round(b.says / 100) / 10} s long. What came after that is not known.` : "The file is cut off at its end. What is there was read.");
/** Minutes, seconds and thousandths, as a player shows them. */
export function say(ms) {
    const all = Math.round(ms);
    const [h, m, s] = [Math.floor(all / 3_600_000), Math.floor(all / 60_000) % 60, (all % 60_000) / 1000];
    return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${s.toFixed(3).padStart(6, "0")}`;
}
/** No frame lies between these two. */
async function neighbours(src, p, q) {
    for await (const m of src.grab([q.t - 1.5], { width: 16, exact: true }))
        return m.t <= p.t + 0.01;
    return false;
}
/** Light was added: hardly a px is darker than it was. */
function onlyLighter(a, b) {
    let n = 0;
    for (let i = 0; i < a.data.length; i += 4)
        if (b.data[i] + b.data[i + 1] + b.data[i + 2] < a.data[i] + a.data[i + 1] + a.data[i + 2] - 30)
            n++;
    return n < 0.02 * (a.data.length / 4);
}
const same = (a, i, b, j) => Math.abs(a.data[i] - b.data[j]) <= PIXEL && Math.abs(a.data[i + 1] - b.data[j + 1]) <= PIXEL && Math.abs(a.data[i + 2] - b.data[j + 2]) <= PIXEL;
/** How far the light and dark places of two pictures agree, -1 to 1. Light laid over a picture leaves them where they are. `changed`: only where they differ, so that a frame around two films does not count. */
function alike(a, b, changed = false) {
    let [n, x, y, xx, yy, xy] = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < a.data.length; i += 4) {
        if (changed && same(a, i, b, i))
            continue;
        const [p, q] = [a.data[i] + a.data[i + 1] + a.data[i + 2], b.data[i] + b.data[i + 1] + b.data[i + 2]];
        n++;
        x += p;
        y += q;
        xx += p * p;
        yy += q * q;
        xy += p * q;
    }
    const v = (xx - (x * x) / n) * (yy - (y * y) / n);
    return v > 0 ? (xy - (x * y) / n) / Math.sqrt(v) : 0;
}
/** The same places are light and dark in both, or all of them the other way round, and neither is one plain colour: one view under another light. */
const sameOrder = (a, b) => toneOf(a).spread >= 0.012 && toneOf(b).spread >= 0.012 && Math.abs(alike(a, b, true)) > 0.9;
/** The same, also when the light does not reach every place alike: a lamp, a dimmed page under a dialog, a theme with other colours for each part. */
export const sameView = (a, b) => sameOrder(a, b) || (kept(a, b) > KEPT && !elsewhere(a, b));
/** The same picture a little further on, whatever its light and contrast are. */
const movedOn = (a, b) => {
    const [p, q] = [a, b].map((x) => { const g = grayOf(x); const { luma, spread } = toneOf(x); return { ...g, v: g.v.map((v) => (v - 255 * luma) / Math.max(0.004, spread)) }; });
    const s = wholeShift(p, q);
    const far = Math.hypot(s.dx, s.dy);
    // One picture that is nearly empty can lie on another one quite well by chance.
    return s.left < 0.3 && far >= 1.5 && far < 0.25 * SMALL;
};
/** A row of alike things that moved on by about one of them keeps its pattern as well. That is a movement. A light that comes up at one place can look like a very long way. */
const elsewhere = (a, b) => { const s = wholeShift(grayOf(a), grayOf(b)); const far = Math.hypot(s.dx, s.dy); return s.left < MOVED && far >= 1.5 && far < 0.25 * SMALL; };
/** A new scene or slide keeps the pattern in less than a twentieth of the blocks. A lamp, a dialog and a theme keep it in about half. */
const KEPT = 0.2;
/** Share of the small blocks with structure that keep their own pattern, whatever happens to their light. A smooth slope is no structure: an empty floor or wall runs alike in every shot of one room. Only px that changed count: a header, or black bars, that stay the same say nothing about the rest. Two pictures built on one grid have edges at the same places, but as often the other way round: those two kinds are set against each other. */
function kept(a, b) {
    const [p, q, w] = [grayOf(a).v, grayOf(b).v, a.width];
    const size = 10;
    let [blocks, all, own] = [0, 0, 0];
    for (let y = 0; y + size <= a.height; y += size / 2)
        for (let x = 0; x + size <= w; x += size / 2) {
            blocks++;
            let n = 0;
            // Sums of place (x, y), first and second picture, and of each times each.
            const [one, two] = [[0, 0, 0, 0], new Array(16).fill(0)];
            for (let j = 0; j < size; j++)
                for (let k = 0; k < size; k++) {
                    const i = (y + j) * w + x + k;
                    if (same(a, i * 4, b, i * 4))
                        continue;
                    n++;
                    const v = [k, j, p[i], q[i]];
                    for (let c = 0; c < 4; c++) {
                        one[c] += v[c];
                        for (let e = c; e < 4; e++)
                            two[c * 4 + e] += v[c] * v[e];
                    }
                }
            if (n < (size * size) / 2)
                continue;
            const shared = (c, e) => two[c * 4 + e] / n - (one[c] * one[e]) / n / n;
            const [xx, xy, yy] = [shared(0, 0), shared(0, 1), shared(1, 1)];
            // What is left when the slope of the block in each picture is taken away.
            const slope = (c) => { const [u, v] = [shared(0, c), shared(1, c)]; const d = xx * yy - xy * xy; return [(u * yy - v * xy) / d, (v * xx - u * xy) / d]; };
            const [f, g] = [slope(2), slope(3)];
            const left = (h, c, e) => shared(c, e) - h[0] * shared(0, e) - h[1] * shared(1, e);
            const [vs, vt, by] = [left(f, 2, 2), left(g, 3, 3), left(f, 2, 3)];
            if (Math.max(vs, vt) < 16)
                continue;
            all++;
            if (Math.min(vs, vt) > 0.25 && Math.abs(by) > 0.8 * Math.sqrt(vs * vt))
                own += Math.sign(by);
        }
    // One small thing that stays while all around it gets another colour does not say that the view is the same.
    return all >= 0.1 * blocks ? Math.abs(own) / all : 0;
}
const big = (d) => d.share >= CUT_SHARE && d.mean >= CUT_MEAN;
const apart = (a, b) => big(difference(a, b));
/** The jumps between frames that follow each other, with none left out. */
function jumpsIn(all, slow) {
    // Number i is the way from frame i - 1 to frame i.
    const d = all.map((p, i) => (i ? difference(all[i - 1], p) : { mean: 0, share: 0 }));
    const shifts = new Map();
    const left = (i) => { if (!shifts.has(i))
        shifts.set(i, wholeShift(grayOf(all[i - 1]), grayOf(all[i])).left); return shifts.get(i); };
    const out = [];
    for (let i = 1; i < all.length; i++) {
        if (d[i].share < 0.02)
            continue;
        // What only takes the jump back, as the end of a flash does, is not a movement around it.
        // A flash can also die away in several steps: each of them leads back towards the picture from before it, and soon that is there again.
        const back = all.slice(i + 1, i + 9).some((p) => p.t - all[i].t <= 300 && difference(all[i - 1], p).mean < 0.25 * d[i].mean);
        const towards = (k) => back && k > i && difference(all[i - 1], all[k]).mean < 0.8 * difference(all[i - 1], all[k - 1]).mean;
        const undone = (k) => towards(k) || difference(k > i ? all[i - 1] : all[k - 1], k > i ? all[k] : all[i]).mean < 0.2 * d[i].mean;
        const beside = [i - 2, i - 1, i + 1, i + 2].filter((k) => k > 0 && k < all.length && !undone(k));
        const around = Math.max(0, ...beside.map((k) => d[k].mean));
        const next = beside.filter((k) => Math.abs(k - i) === 1 && 2.5 * d[k].mean >= d[i].mean);
        const inMove = big(d[i]) && next.length > 0 && left(i) > MOVED && next.every((k) => left(k) < 0.4);
        if (d[i].mean > 2.5 * around || inMove || (big(d[i]) && slow(all[i - 1], all[i])))
            out.push({ before: all[i - 1], after: all[i], d: d[i], around, ...(inMove ? { inMove } : {}) });
    }
    return out;
}
/** Places where something too small to count by its share goes on from look to look, as a mouse pointer does: a few px, close together and strongly changed. */
function specks(list) {
    const places = list.map((q, i) => {
        if (!i)
            return [];
        const p = list[i - 1];
        const spots = [];
        for (let k = 0, n = 0; k < p.data.length; k += 4) {
            if (Math.max(Math.abs(p.data[k] - q.data[k]), Math.abs(p.data[k + 1] - q.data[k + 1]), Math.abs(p.data[k + 2] - q.data[k + 2])) <= 2 * PIXEL)
                continue;
            if (++n > 40)
                return [];
            const [x, y] = [(k / 4) % p.width, Math.floor(k / 4 / p.width)];
            const s = spots.find((o) => Math.hypot(o.x / o.n - x, o.y / o.n - y) < 4);
            if (s) {
                s.x += x;
                s.y += y;
                s.n++;
            }
            else
                spots.push({ x, y, n: 1 });
        }
        return spots.length === 2 ? spots.map((s) => ({ x: s.x / s.n, y: s.y / s.n })) : [];
    });
    const out = list.map(() => undefined);
    // Where it is now is where it leaves next. Something that blinks between two places does not go on.
    for (let i = 2; i < list.length; i++)
        for (const here of places[i - 1])
            for (const left of places[i]) {
                if (Math.hypot(here.x - left.x, here.y - left.y) > 2)
                    continue;
                const from = places[i - 1].find((s) => s !== here);
                const to = places[i].find((s) => s !== left);
                if (Math.hypot(from.x - to.x, from.y - to.y) < 4)
                    continue;
                const { width: w, height: h } = list[i];
                for (const [k, a, b] of [[i - 1, from, here], [i, left, to]])
                    out[k] = join(out[k], { x: (Math.min(a.x, b.x) - 1) / w, y: (Math.min(a.y, b.y) - 1) / h, width: (Math.abs(a.x - b.x) + 3) / w, height: (Math.abs(a.y - b.y) + 3) / h });
            }
    return out;
}
/**
 * Something that changes so little from look to look that no two neighbours differ, as when a line is typed letter by
 * letter: only the first and the last picture show it. Between which looks, and where.
 */
function creep(list) {
    const [a, z] = [list[0], list[list.length - 1]];
    const d = difference(a, z);
    if (list.length < 4 || !d.box || d.share <= LEAST_SHARE)
        return undefined;
    // A slow change of the light is spread over the picture. It is told as such, and one odd frame at an end is no change.
    if (d.box.width * d.box.height > 0.25 || Math.min(difference(list[1], z).share, difference(a, list[list.length - 2]).share) < 0.5 * d.share)
        return undefined;
    const least = Math.max(1.5 / (a.width * a.height), 0.03 * d.share);
    // The first picture of a file is a key frame. A few px of it can look different from the next one on, long before anything happens. It begins when there are more.
    const second = difference(a, list.find((p) => p.data !== a.data) ?? a).share;
    const from = list.findIndex((p) => difference(a, p).share > least + (second <= 0.1 * d.share ? second : 0)) - 1;
    const to = list.map((p) => difference(p, z).share > least).lastIndexOf(true) + 1;
    return to > from ? { from: Math.max(0, from), to, box: difference(list[Math.max(0, from)], z).box ?? d.box, share: d.share } : undefined;
}
/**
 * A stretch in which another picture comes in at once and not as a mix: a wipe or an opening shape, where every px is
 * the old or the new picture, and a push or a cover, where one of the two or both slide by exactly the size of the picture.
 */
function slideIn(all) {
    const [a, b] = [all[0], all[all.length - 1]];
    if (all.length < 5 || !apart(a, b) || sameOrder(a, b) || wholeShift(grayOf(a), grayOf(b)).left < MOVED)
        return undefined;
    const { width: w, height: h } = a;
    // Some px in a mixed order: a wrong place is then given up after a few of them.
    const n = Math.min(600, w * h);
    const spots = Array.from({ length: n }, (_, k) => (k * 7919) % (w * h)).map((i) => ({ i: i * 4, x: i % w, y: Math.floor(i / w) }));
    let before = 0;
    for (const f of [0.3, 0.5, 0.7]) {
        const t = a.t + f * (b.t - a.t);
        const m = all.reduce((x, p) => (Math.abs(p.t - t) < Math.abs(x.t - t) ? p : x));
        let best = { both: 0, old: 0, now: 0 };
        const fit = (ax, ay, bx, by) => {
            let [both, old, now, not, alone, lost] = [0, 0, 0, 0, 0, 0];
            for (const { i, x, y } of spots) {
                const [inA, inB] = [x + ax >= 0 && x + ax < w && y + ay >= 0 && y + ay < h, x + bx >= 0 && x + bx < w && y + by >= 0 && y + by < h];
                const [o, q] = [inA && same(m, i, a, ((y + ay) * w + x + ax) * 4), inB && same(m, i, b, ((y + by) * w + x + bx) * 4)];
                if (inA !== inB)
                    alone++;
                if (o || q)
                    both++;
                else if (++not > 0.1 * n)
                    return;
                else if (inA !== inB)
                    lost++;
                if (o && !q)
                    old++;
                if (q && !o)
                    now++;
            }
            // Where only one of the two can be seen, it has to be that one. In a pan it is a part of the scene that neither shows there.
            if (lost > 0.2 * alone)
                return;
            if (both / n > best.both)
                best = { both: both / n, old: old / n, now: now / n };
        };
        fit(0, 0, 0, 0);
        for (const [x, y, size] of [[1, 0, w], [-1, 0, w], [0, 1, h], [0, -1, h]])
            for (let s = 1; s < size; s++) {
                const rest = s - size;
                fit(x * s, y * s, x * rest, y * rest);
                fit(0, 0, x * rest, y * rest);
                fit(x * s, y * s, 0, 0);
            }
        // A pan is explained by neither: what comes in with it is in the last picture at another place.
        if (best.old + best.now < 0.6 || best.now <= before || best.now < 0.05)
            return undefined;
        if (f === 0.3 && best.old < 0.1)
            return undefined;
        before = best.now;
    }
    return { from: a, to: b };
}
function quarterOf(p) {
    const [width, height] = [p.width >> 2, p.height >> 2];
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
            for (let c = 0; c < 4; c++) {
                let s = 0;
                for (let j = 0; j < 4; j++)
                    for (let i = 0; i < 4; i++)
                        s += p.data[((y * 4 + j) * p.width + x * 4 + i) * 4 + c];
                data[(y * width + x) * 4 + c] = s / 16;
            }
    return { t: p.t, width, height, data };
}
/** A stretch in which the picture is a growing mix of its first and its last frame. */
function fadeIn(all, soft = false) {
    // Both pictures can drift a little while one turns into the other. Seen on a quarter of the size, that is lost.
    // It is a rougher test, so it has to be most of what happens in this stretch.
    if (soft) {
        const m = fadeIn(all.map(quarterOf));
        const own = (p) => all.find((q) => q.t === p.t);
        if (!m || !apart(own(m.from), own(m.to)) || difference(own(m.from), own(m.to)).mean < 0.7 * difference(all[0], all[all.length - 1]).mean)
            return undefined;
        return { ...m, from: own(m.from), to: own(m.to) };
    }
    // Leave out what stands still before and after. A slow start or end belongs to the fade, however little it changes.
    const way = apart(all[0], all[all.length - 1]) ? all.map((p) => mixOf(all[0], all[all.length - 1], p)) : [];
    const [first, last] = [way.findIndex((m) => m.share > FADE_REST), way.map((m) => m.share < 1 - FADE_REST).lastIndexOf(true)];
    const list = first > 0 && last >= first ? all.slice(first - 1, last + 2) : all;
    const z = list.length - 1;
    // A dissolve can follow or lead into movement, so shorter stretches are tried as well.
    for (let size = z; size >= 3; size = size > 12 ? Math.floor(size * 0.75) : size - 1) {
        for (let from = 0; from + size <= z; from += Math.max(1, Math.floor(size / 4))) {
            const to = from + size;
            if (list[to].t - list[from].t < 120 || !apart(list[from], list[to]))
                continue;
            const mix = (i) => mixOf(list[from], list[to], list[i]);
            const mids = [1, 2, 3].map((k) => from + Math.round((k * size) / 4));
            const seen = mids.map(mix);
            const grows = seen.every((m, k) => m.share > (k ? seen[k - 1].share : 0) + 0.02 && m.share < 0.98);
            const rest = Math.max(...seen.map((m) => m.rest));
            if (!grows || rest > 0.22)
                continue;
            // Leave out the still frames at both ends.
            let [f, t] = [from, to];
            while (f + 1 < mids[0] && mix(f + 1).share < FADE_REST)
                f++;
            while (t - 1 > mids[2] && mix(t - 1).share > 1 - FADE_REST)
                t--;
            return { from: list[f], to: list[t], rest, error: Math.max(list[f + 1].t - list[f].t, list[t].t - list[t - 1].t) };
        }
    }
    return undefined;
}
const colourName = (t) => (Math.max(...t.rgb) < 20 ? "black" : Math.min(...t.rgb) > 235 ? "white" : hex(t.rgb));
/** Stretches in which the whole picture gets steadily brighter, darker or another colour. */
function toneChanges(s, isCut, gapAt, skip) {
    const out = [];
    let a = 0;
    while (a < s.length - 1) {
        const sign = Math.sign(s[a + 1].luma - s[a].luma);
        let z = a + 1;
        if (isCut(s[z].t) || skip(s[z].t) || !sign || Math.abs(s[z].luma - s[a].luma) < 0.002) {
            a++;
            continue;
        }
        while (z + 1 < s.length && !isCut(s[z + 1].t) && !skip(s[z + 1].t) && (s[z + 1].luma - s[z].luma) * sign > 0.002)
            z++;
        const by = s[z].luma - s[a].luma;
        if (Math.abs(by) >= 0.04)
            out.push({ type: by > 0 ? "brightness-increase" : "brightness-decrease", startMs: s[a].t, endMs: s[z].t, evidence: "measured", errorMs: round3(gapAt(s[z].t)), value: { from: r2(s[a].luma), to: r2(s[z].luma) } });
        a = z;
    }
    // Colour apart from brightness: the balance of the three channels.
    const tint = (x) => { const m = (x.rgb[0] + x.rgb[1] + x.rgb[2]) / 3; return x.rgb.map((c) => c - m); };
    const far = (x, y) => Math.hypot(...tint(x).map((c, k) => c - tint(y)[k]));
    for (a = 0; a < s.length - 1; a++) {
        if (far(s[a], s[a + 1]) < 1 || isCut(s[a + 1].t) || skip(s[a + 1].t))
            continue;
        let z = a + 1;
        while (z + 1 < s.length && !isCut(s[z + 1].t) && !skip(s[z + 1].t) && far(s[z], s[z + 1]) >= 1 && far(s[a], s[z + 1]) > far(s[a], s[z]))
            z++;
        if (far(s[a], s[z]) >= 14)
            out.push({ type: "colour-change", startMs: s[a].t, endMs: s[z].t, evidence: "measured", errorMs: round3(gapAt(s[z].t)), value: { from: hex(s[a].rgb), to: hex(s[z].rgb) } });
        a = z - 1;
    }
    return out;
}
export const hex = (c) => `#${c.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
/** The frames that say most: both ends of each scene, the events, then whatever differs most from the ones chosen. */
function keyFrames(list, scenes, events, most) {
    const chosen = new Map();
    const room = () => most - chosen.size;
    const inScene = (s, last) => list.filter((p) => p.t >= s.startMs - 0.01 && (last ? p.t <= s.endMs + 0.01 : p.t < s.endMs - 0.01));
    const parts = scenes.map((s, i) => ({ s, own: inScene(s, i === scenes.length - 1) })).filter((x) => x.own.length);
    // With more scenes than frames, every n-th scene, so that the end is not lost.
    const step = Math.max(1, parts.length / most);
    for (let k = 0; k < parts.length && room() > 0; k += step) {
        const { s, own } = parts[Math.floor(k)];
        chosen.set(own[0], s.begins === "start" ? "first frame" : "scene begins");
    }
    const near = (t) => list.reduce((x, p) => (Math.abs(p.t - t) < Math.abs(x.t - t) ? p : x), list[0]);
    const isNew = (p) => ![...chosen.keys()].some((c) => difference(c, p).share < 0.004);
    for (const e of events) {
        if (room() <= 0)
            break;
        if (e.type !== "flash" && e.type !== "sudden-change")
            continue;
        const p = near(e.startMs);
        if (isNew(p))
            chosen.set(p, e.type === "flash" ? "flash" : "sudden change");
    }
    for (const { own } of parts)
        if (room() > 0 && isNew(own[own.length - 1]))
            chosen.set(own[own.length - 1], "scene ends");
    // Then the one furthest from all chosen so far.
    const gap = list.map((p) => Math.min(...[...chosen.keys()].map((c) => difference(c, p).mean + 0.25 * difference(c, p).share)));
    while (room() > 0) {
        let k = 0;
        for (let i = 1; i < list.length; i++)
            if (gap[i] > gap[k])
                k = i;
        if (gap[k] < 0.006)
            break;
        chosen.set(list[k], "looks different");
        list.forEach((p, i) => { const d = difference(list[k], p); gap[i] = Math.min(gap[i], d.mean + 0.25 * d.share); });
    }
    const sorted = [...chosen].sort((x, y) => x[0].t - y[0].t);
    return sorted.map(([p, why], n) => {
        const scene = [...scenes].reverse().find((s) => p.t >= s.startMs - 0.01) ?? scenes[0];
        let until = p.t;
        for (const q of list)
            if (q.t > p.t) {
                if (q.t > (sorted[n + 1]?.[0].t ?? Infinity) || difference(p, q).share > LEAST_SHARE)
                    break;
                until = q.t;
            }
        const id = `f${n + 1}`;
        scene.frames.push(id);
        return { id, t: p.t, scene: scene.id, why, ...(until > p.t ? { sameUntil: until } : {}) };
    });
}
