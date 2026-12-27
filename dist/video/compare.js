// Two videos: what differs in time, way, speed, size, brightness and events. The difference between the clocks
// of the two recordings is always told, also when it is taken out for the rest of the comparison.
import { z } from "zod";
import { saveEvidence } from "../checks/evidence.js";
import { finite, idSchema, quantity, verdictOf } from "../scene/common.js";
import { cameraOf, CameraTracker, CAMERA_WIDTH } from "./camera.js";
import { boxSchema, findAgain, findMover, follow, isWindow, MOST_FRAMES, rangeSchema, spanOf, thingSchema, TRACK_WIDTH } from "./clip.js";
import { EffectMeter } from "./effects.js";
import { loopKey, trackLoop } from "./loop.js";
import { round3, timeSchema, videoSchema } from "./open.js";
import { degreesOf, pathOf } from "./path.js";
import { blend, changesAt, changing, closeUp, coursesOf, coverOf, firstChange, ghost, groundOf, lasting, levelOf, lineUp, maskOf, partsOf, reelOf, sameChange, sameSize, sheet, wayPicture } from "./pictures.js";
import { difference } from "./signal.js";
import { analyse, breaksOf, say } from "./timeline.js";
const sideOf = z.object({ video: videoSchema, range: rangeSchema.optional() }).strict();
export const compareSchema = z
    .object({
    version: z.literal(1),
    op: z.literal("compare"),
    reference: sideOf,
    current: sideOf,
    /** The same thing in both clips, px of each video. Without it, what moves most in the reference is taken and looked for in the current clip. */
    things: z.array(z.object({ id: idSchema, reference: thingSchema.omit({ id: true }), current: thingSchema.omit({ id: true }) }).strict()).max(3).refine((l) => new Set(l.map((t) => t.id)).size === l.length, "Each thing needs an id of its own.").optional(),
    /** first-change: 0 is where something first happens in each. start: 0 is the start of each range. stretch: also both lengths are made equal. */
    align: z.enum(["first-change", "start", "stretch"]).default("first-change"),
    /** How much later the current clip runs, when it is known. */
    offsetMs: finite.min(-600_000).max(600_000).optional(),
    effects: z.object({ region: z.object({ reference: boxSchema, current: boxSchema }).strict().optional(), plate: z.object({ reference: timeSchema, current: timeSchema }).strict().optional() }).strict().optional(),
    camera: z.boolean().default(false),
    /** Parts that may differ, px of the reference. */
    ignore: z.array(boxSchema).max(20).default([]),
    tolerance: z
        .object({
        timeMs: finite.positive().max(5000).optional(),
        /** Shares: of the way, of the size, of the picture. */
        distance: finite.positive().max(1).default(0.04),
        directionDeg: finite.positive().max(90).default(6),
        shape: finite.positive().max(1).default(0.07),
        path: finite.positive().max(1).default(0.03),
        scale: finite.positive().max(1).default(0.08),
        brightness: finite.positive().max(1).default(0.06),
        /** Share of px that may differ in a frame. Not checked unless it is given. */
        pixels: finite.positive().max(1).optional(),
    })
        .strict()
        .prefault({}),
    seconds: z.number().int().min(10).max(900).default(240),
    /** Counts the tries of a recreation. The same reference and the same name are one row of tries. */
    loop: z.boolean().default(true),
})
    .strict();
const movesOf = (w) => w.path.turn?.moves ?? w.path.moves;
const EPS = 1e-6;
/** px that have to differ side by side, and stay so, to count. Less than that is coding. */
const SPOT = 12;
/** A thing has to be about this many of these px wide to leave such a spot. */
const SEEN_CELLS = 5;
/** A level above this comes from grain. */
const GRAINY = 20;
const judge = (delta, error, tolerance) => (Math.abs(delta) + error <= tolerance + EPS ? "pass" : Math.abs(delta) - error > tolerance + EPS ? "fail" : "unknown");
const ms = (n) => `${Math.round(Math.abs(n))} ms`;
const pct = (n) => `${Math.round(Math.abs(n) * 1000) / 10}%`;
/** The first event, for when nothing that was followed says where it begins. */
const eventStart = (a, span) => a.events.filter((e) => e.type !== "static" && e.startMs > span.from - 0.01).slice(0, 1).map((e) => ({ id: `event ${e.type}`, t: e.startMs, error: e.errorMs }));
async function measure(src, spec, side, clock, like) {
    const span = spanOf(src, spec[side].range, `${side}.range`);
    const a = await analyse(src, "standard", clock, span);
    // A file that stops decoding part of the way is compared up to there. A read beyond it would fail the whole comparison.
    if (a.stoppedAt !== undefined)
        span.to = Math.min(span.to, a.stoppedAt);
    const cuts = a.events.filter((e) => e.type === "cut").map((e) => e.startMs);
    let things = (spec.things ?? []).map((t) => ({ id: t.id, ...t[side] }));
    // With a region for an effect, that region is the question. Otherwise movement is compared as well.
    const auto = !spec.things && !spec.effects?.region;
    let mover;
    let [stranger, resized] = [false, false];
    let run;
    if (auto) {
        // One choice for both clips. Chosen in each on its own it can be the thing here and its shadow there.
        const again = like && (await findAgain(src, a, span, like.mover, like.width));
        mover = like ? again?.mover : await findMover(src, a, span);
        if (like && again && !again.same) {
            const [p, q] = [like.mover.box, again.mover.box].map((b, i) => { const width = [like.width, src.width][i]; return { x: b.x / width, y: b.y / width, w: b.width / width, h: b.height / width }; });
            resized = Math.abs(q.w / p.w - 1) > 0.12 || Math.abs(q.h / p.h - 1) > 0.12;
            // Another size, another colour and another place: another thing. With only one of them it is the same thing, made differently.
            const [one, two] = [like.mover, again.mover].map((m) => { const k = m.picture.width / (m === like.mover ? like.width : src.width); return meanOf(m.picture, { x: m.box.x * k, y: m.box.y * k, width: m.box.width * k, height: m.box.height * k }); });
            const corner = Math.min(...[0, 0.5, 1].flatMap((i) => [0, 0.5, 1].map((j) => Math.hypot(q.x + i * q.w - p.x - i * p.w, q.y + j * q.h - p.y - j * p.h))));
            stranger = resized && corner > 0.03 && Math.max(...one.map((v, i) => Math.abs(v - two[i]))) > 20;
            // What goes round is found at another moment of its turn, and looks like something else there. The circle tells.
            if (stranger && like.round) {
                const a = like.round;
                const tried = await follow(src, [again.mover], span, cuts, true);
                const b = pathOf(tried.things[0].list, src).moves.find((m) => m.round)?.round;
                const k = src.width / like.width;
                if (b && Math.abs(b.radiusPx / k / a.radiusPx - 1) < 0.1 && Math.hypot(b.x / k - a.x, b.y / k - a.y) < 0.15 * a.radiusPx)
                    [stranger, resized, run] = [false, false, tried];
            }
        }
        things = mover && !stranger ? [{ id: mover.id, box: mover.box, at: mover.at, mode: mover.mode }] : [];
    }
    run ??= things.length ? await follow(src, things, span, cuts, auto) : undefined;
    const ways = (run?.things ?? []).map((t) => ({ ...t, path: pathOf(t.list, src) }));
    // A window has no way of its own, and what was read as one must not line up the clips or name a cause.
    if (!auto)
        for (const w of ways)
            if (await isWindow(src, w, w.path))
                Object.assign(w, { window: true, path: { ...w.path, moves: [], sizes: [] } });
    let effects;
    let readTo = run?.short || a.stoppedAt !== undefined ? Math.min(a.stoppedAt ?? Infinity, run?.things[0]?.list.at(-1)?.t ?? Infinity) : undefined;
    const read = async (width, use) => {
        let [n, last] = [0, span.from];
        for await (const p of src.every(span.from, span.to, MOST_FRAMES + 1, { width })) {
            if (n === MOST_FRAMES) {
                readTo = Math.min(readTo ?? Infinity, last);
                break;
            }
            use(p);
            n++;
            last = p.t;
        }
    };
    if (spec.effects) {
        const region = spec.effects.region?.[side] ?? { x: 0, y: 0, width: src.width, height: src.height };
        const width = Math.min(480, src.width);
        let plate;
        if (spec.effects.plate)
            for await (const p of src.grab([spec.effects.plate[side]], { width, exact: true }))
                plate = p;
        // Another scene is no effect, and each scene has its own clean picture.
        const m = new EffectMeter(region, src.width, plate, breaksOf(a));
        await read(width, (p) => m.feed(p));
        effects = m.answer(!!plate);
    }
    let camera;
    if (spec.camera) {
        const c = new CameraTracker();
        await read(CAMERA_WIDTH, (p) => c.feed(p));
        camera = cameraOf(c, src);
    }
    // The finest measurement of a start wins: a followed thing or an effect is read frame by frame.
    const starts = [...ways.flatMap((w) => movesOf(w).slice(0, 1).map((m) => ({ id: `thing ${w.id}`, t: m.startMs, error: run?.usualGapMs ?? 17, ...(m.cut?.start ? { unseen: true } : {}) }))), ...(effects?.effects.slice(0, 1).map((e) => ({ id: "effect", t: e.startMs, error: e.errorMs })) ?? [])].sort((x, y) => x.t - y.t);
    if (!starts.length)
        starts.push(...eventStart(a, span));
    const first = starts[0];
    return { src, span, a, ...(run ? { run } : {}), ways, ...(mover ? { mover } : {}), ...(stranger ? { stranger } : {}), ...(resized ? { resized } : {}), ...(effects ? { effects } : {}), ...(camera ? { camera } : {}), starts, ...(first ? { first } : {}), ...(readTo !== undefined ? { readTo } : {}) };
}
/** A movement whose curve is certain, with the start and length of that curve. What is seen of a slow end or start is shorter. */
const certain = (m) => (m.easing.verdict === "one" && m.easing.best ? { ...m, startMs: m.easing.best.startMs, endMs: m.easing.best.endMs, durationMs: m.easing.best.durationMs } : undefined);
/** Distance between the frames in which it started and in which it ended. A recording can leave out frames just there. */
function edges(list, m) {
    const good = list.filter((s) => s.status === "seen");
    const [i, j] = [good.findIndex((s) => s.t >= m.startMs - 0.01), good.findIndex((s) => s.t >= m.endMs - 0.01)];
    return { start: good[i + 1] ? good[i + 1].t - good[i].t : 0, end: j > 0 ? good[j].t - good[j - 1].t : 0 };
}
/**
 * How long the size changes around the start and around the end of a movement, ms. Something that is pressed flat there
 * leaves its place at another frame in every encoding. Growing all the way is another matter: then the middle changes too.
 */
function swelling(list, m) {
    const good = list.filter((s) => s.status === "seen");
    const large = Math.max(1, ...good.map((s) => Math.max(s.width, s.height)));
    const spread = (l) => (l.length < 2 ? 0 : Math.max(...["width", "height"].map((k) => Math.max(...l.map((s) => s[k])) - Math.min(...l.map((s) => s[k])))) / large);
    const between = (from, to) => good.filter((s) => s.t >= from - 0.01 && s.t <= to + 0.01);
    if (spread(between(m.startMs + m.durationMs / 3, m.endMs - m.durationMs / 3)) > 0.04)
        return { start: 0, end: 0 };
    const at = (t) => {
        const near = between(t - 100, t + 100);
        if (spread(near) < 0.06)
            return 0;
        return near.slice(1).reduce((n, s, i) => n + (spread([near[i], s]) > 0.008 ? s.t - near[i].t : 0), 0);
    };
    return { start: at(m.startMs), end: at(m.endMs) };
}
/** Progress along a movement at a share of its time, from the frames around it. */
function progressAt(list, m, video, k, most) {
    const t = m.startMs + k * m.durationMs;
    const good = list.filter((s) => s.x !== undefined && s.status === "seen");
    const j = good.findIndex((s) => s.t >= t - 0.01);
    if (j < 0)
        return undefined;
    const [a, b] = [good[Math.max(0, j - 1)], good[j]];
    if (b.t - a.t > most)
        return undefined;
    const f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    const [x, y] = [a.x + f * (b.x - a.x), a.y + f * (b.y - a.y)];
    const [x0, y0, x1, y1] = [m.from.x * video.width, m.from.y * video.height, m.to.x * video.width, m.to.y * video.height];
    const [dx, dy] = [x1 - x0, y1 - y0];
    const d = dx * dx + dy * dy;
    return { p: ((x - x0) * dx + (y - y0) * dy) / d, off: ((x - x0) * dy - (y - y0) * dx) / d };
}
export async function compareClips(ctx, ref, cur, spec, clock) {
    // A range that does not fit its video is told before either one is read.
    spanOf(ref, spec.reference.range, "reference.range");
    spanOf(cur, spec.current.range, "current.range");
    // What was named needs nothing from the other clip, and each clip has a browser of its own, so both are read at once.
    // Otherwise the current clip is searched for what moves in the reference, which has to be read first.
    const first = measure(ref, spec, "reference", clock);
    const second = spec.things || spec.effects?.region
        ? measure(cur, spec, "current", clock)
        : first.then((r) => measure(cur, spec, "current", clock, r.mover && { mover: r.mover, width: ref.width, round: r.ways[0]?.path.moves.find((m) => m.round)?.round }));
    // Both are waited for, also when one fails: the caller closes the videos, and none must be closed under a read.
    const [mine, theirs] = await Promise.allSettled([first, second]);
    if (mine.status === "rejected")
        throw mine.reason;
    if (theirs.status === "rejected")
        throw theirs.reason;
    const [r, c] = [mine.value, theirs.value];
    const checks = [];
    const causes = [];
    const notes = [];
    const missing = [];
    const marks = {};
    const ratio = cur.width / cur.height / (ref.width / ref.height);
    const reels = Math.abs(ratio - 1) > 0.015 ? undefined : await bothReels();
    // Events are found with a coarser look than the frames of a movement, and have an error of their own.
    const rough = Math.max(r.first?.error ?? 17, c.first?.error ?? 17);
    const read = Math.max(r.run?.usualGapMs ?? 0, c.run?.usualGapMs ?? 0, r.effects?.effects[0]?.errorMs ?? 0, c.effects?.effects[0]?.errorMs ?? 0);
    const gap = read || (reels ? Math.max(...reels.map((x) => x.gap)) : rough);
    // Half a frame on each side is not known, whatever is done.
    const blur = 0.5 * gap;
    const timeMs = spec.tolerance.timeMs ?? Math.max(50, 1.5 * gap);
    const eventMs = spec.tolerance.timeMs ?? Math.max(timeMs, read ? 0 : 1.5 * rough);
    const add = (id, delta, error, tolerance, detail, q) => {
        const verdict = judge(delta, error, tolerance);
        const said = detail(verdict);
        // A sentence that has no other words for what is open reads like a measured fault, so it has to say that it is not.
        const open = verdict === "unknown" && said === detail("fail") ? " The measurement is too coarse to judge this." : "";
        checks.push({ id, verdict, detail: said + open, ...(q ? { q: quantity(q.value, q.reference, q.unit) } : {}) });
        marks[id] = verdict === "unknown" ? null : round3(Math.abs(delta) / tolerance);
        return verdict;
    };
    const unknown = (id, detail) => { checks.push({ id, verdict: "unknown", detail }); marks[id] = null; };
    // ---- Clocks and formats.
    // The offset is measured on one thing that both have, the one that starts first. All others are then judged against it.
    // A box that is a window in one clip says in neither where it begins.
    for (const w of r.ways)
        if (w.window || c.ways.find((x) => x.id === w.id)?.window)
            for (const s of [r, c]) {
                s.starts = s.starts.filter((x) => x.id !== `thing ${w.id}`);
                if (!s.starts.length)
                    s.starts.push(...eventStart(s.a, s.span));
                s.first = s.starts[0];
            }
    const shared = r.starts.flatMap((x) => { const y = c.starts.find((s) => s.id === x.id); return y ? [{ x, y }] : []; });
    const apart = (p) => Math.abs(p.y.t - c.span.from - p.x.t + r.span.from);
    const anchor = shared.filter((p) => p.x.t - shared[0].x.t < 0.5 * gap + 1).sort((p, q) => apart(p) - apart(q))[0];
    if (anchor) {
        r.first = { ...anchor.x };
        c.first = { ...anchor.y };
    }
    // Two curves that are certain say when the movements began better than the frames around that moment.
    const [r0, c0] = [r, c].map((s) => s.ways.find((w) => anchor?.x.id === `thing ${w.id}`)?.path.moves[0]);
    const sure = !!(r0 && c0 && [...r.ways, ...c.ways].every((w) => w.path.moves.every((m) => certain(m))));
    if (sure && r.first && c.first) {
        r.first.t = round3(certain(r0).startMs);
        c.first.t = round3(certain(c0).startMs);
    }
    const apartBy = () => (r.first && c.first ? round3(c.first.t - c.span.from - (r.first.t - r.span.from)) : undefined);
    let raw = apartBy();
    let offset = spec.offsetMs ?? (spec.align === "start" ? 0 : (raw ?? 0));
    const [refEnds, curEnds] = [ends(r, sure), ends(c, sure)];
    const refLong = Math.max(1, ...refEnds);
    const curLong = Math.max(1, ...curEnds);
    // A clip in which nothing ends has no length to go by.
    const stretch = spec.align === "stretch" && refEnds.length && curEnds.length ? refLong / curLong : 1;
    const refT = (t) => t - r.span.from;
    const curT = (t) => (spec.align === "stretch" && c.first && r.first ? (t - c.first.t) * stretch + refT(r.first.t) : t - c.span.from - offset);
    const back = (t) => (spec.align === "stretch" && c.first && r.first ? (t - refT(r.first.t)) / stretch + c.first.t : t + c.span.from + offset);
    // A movement that only the events tell of begins somewhere between two looks, which can be 133 ms apart. The frames say it better.
    const eventsOnly = !anchor || anchor.x.id === "event motion";
    // Where every picture agrees, that is the better clock. So is the first change of the pictures when nothing else clearly begins in both.
    // A thing that is pressed flat before it goes begins there in one clip and with its way in the other. One that comes into sight while it moves began before.
    const steady = !eventsOnly && !anchor.x.unseen && !anchor.y.unseen && [r, c].every((s) => s.ways.every((w) => `thing ${w.id}` !== anchor.x.id || !w.path.moves[0] || !swelling(w.list, w.path.moves[0]).start));
    let byPictures = false;
    // Where nobody said how the clocks go together, the pictures may say it.
    const free = spec.align === "first-change" && spec.offsetMs === undefined;
    const film = reels && (await filmOf(reels[0], reels[1]));
    const moved = !!film && free && Math.abs(film.same ? film.lag : film.late) > 1.5 * gap;
    if (film && free && !film.same && film.first && (moved || eventsOnly)) {
        // From here on 0 is the first change of the pictures, so every thing that was followed is judged against it. Where the
        // start of the thing itself was not seen, that change can be its own, and says nothing about when it starts.
        const { ref: p, cur: q, unsure } = film.first;
        const id = steady || eventsOnly ? "pictures" : anchor.x.id;
        [r.first, c.first] = [{ id, t: round3(p), error: unsure }, { id, t: round3(q), error: unsure }];
        byPictures = true;
        raw = apartBy();
        offset = raw;
    }
    else if (moved)
        offset += film.lag;
    const later = moved && film.same ? offset : raw;
    // What is not more than the two starts are unclear by is nothing to tell.
    const unclear = byPictures ? r.first.error + 0.5 * gap : 1;
    // The first movement of a thing can be named later in one of two files that show the same from the same moment on.
    const together = free && film?.same && film.ca && film.cb && Math.abs((raw ?? 0) + film.cb.startMs - film.ca.startMs) <= film.ca.errorMs + film.cb.errorMs + 0.5 * gap;
    if (later !== undefined && !together && Math.abs(later) > unclear && spec.align !== "start")
        notes.push(`In the current clip ${later === raw ? "the first change" : "everything"} comes ${ms(later)} ${later > 0 ? "later" : "earlier"}${later === raw ? ` (${say(c.first.t)} instead of ${say(r.first.t)})` : ""}. ${spec.offsetMs === undefined || spec.align === "stretch" ? 'That is taken out of the times below. With align "start" it counts.' : `The times below go by the ${ms(spec.offsetMs)} that offsetMs gives.`}`);
    if (spec.align === "stretch" && !(refEnds.length && curEnds.length))
        notes.push(`They were not made equally long: nothing that ends was seen in the ${refEnds.length ? "current clip" : "reference"}.`);
    if (stretch !== 1)
        notes.push(`Both were stretched to one length for the times below. In truth the current one takes ${ms(curLong)} and the reference ${ms(refLong)}, ${pct(curLong / refLong - 1)} ${curLong > refLong ? "longer" : "shorter"}.`);
    if (ref.width !== cur.width || ref.height !== cur.height)
        notes.push(`The sizes differ: ${ref.width}x${ref.height} and ${cur.width}x${cur.height}. Places are compared as shares of the picture.`);
    if (timeMs > 50 && spec.tolerance.timeMs === undefined)
        notes.push(`Times count as the same up to ${ms(timeMs)} apart, because of the frame rate.`);
    if (Math.abs(ratio - 1) > 0.015)
        notes.push("The two pictures have other proportions, so places and directions can only be compared roughly.");
    if (Math.abs(r.a.gapMs - c.a.gapMs) > 0.6 * Math.max(r.a.gapMs, c.a.gapMs) && gap > 25)
        notes.push("The two clips have different frame rates. The slower one limits how exact the times are.");
    notes.push(...r.a.warnings.map((w) => `Reference: ${w}`), ...c.a.warnings.map((w) => `Current: ${w}`), ...(r.run?.warnings ?? []).map((w) => `Reference: ${w}`), ...(c.run?.warnings ?? []).map((w) => `Current: ${w}`));
    // ---- Movements of things.
    const pairs = r.ways.map((w) => ({ id: w.id, r: w, c: c.ways.find((x) => x.id === w.id) }));
    if (!spec.things && !spec.effects?.region && (!r.ways.length || !c.ways.length)) {
        if (!r.ways.length && !c.ways.length)
            missing.push("Which thing to follow: give things with a box in each clip.");
        else if (c.stranger)
            unknown("mover", "What moves most in the current clip does not look like what moves in the reference. Give things with a box in each clip.");
        else
            unknown("mover", `Something moves in the ${r.ways.length ? "reference" : "current clip"}, but no moving thing was found in the ${r.ways.length ? "current clip" : "reference"}. Give things with a box in each clip.`);
    }
    for (const p of pairs)
        if (p.c)
            compareWay(p.id, p.r, p.c);
    function compareWay(id, a, b) {
        for (const [side, w] of [["reference", a], ["current clip", b]])
            if (w.path.seen < 0.7)
                notes.push(`${id} is clearly seen in only ${pct(w.path.seen)} of the frames of the ${side}.`);
        const [ta, tb] = [a.path.turn, b.path.turn];
        if (a.window || b.window)
            return unknown(`${id}-moves`, `What is in the box of ${id} slides through it, turns or is replaced in ${a.window && b.window ? "both clips" : a.window ? "the reference" : "the current clip"}, so it has no way of its own to compare.`);
        if (a.path.turns || b.path.turns || !ta !== !tb)
            return unknown(`${id}-moves`, `${id} seems to turn in ${(a.path.turns || ta) && (b.path.turns || tb) ? "both clips" : a.path.turns || ta ? "the reference" : "the current clip"}, and that could not be measured in both.`);
        // The far end of what turns goes along its arc as a thing goes along its way.
        if (ta && tb)
            [a, b] = [unrolled(a, ta), unrolled(b, tb)];
        let [ma, mb] = [movesOf(a), movesOf(b)];
        if (ma.length !== mb.length) {
            // A last nudge of a few px that only one encoding shows is not another movement.
            const large = (list) => list.filter((m) => m.round || m.distancePx > 0.06 * Math.max(...list.map((x) => x.distancePx)));
            const [la, lb] = [large(ma), large(mb)];
            if (la.length === lb.length)
                [ma, mb] = [la, lb];
        }
        if (a.path.seen < 0.3 || b.path.seen < 0.3)
            return unknown(`${id}-moves`, `${id} could not be followed in the ${a.path.seen < 0.3 ? "reference" : "current clip"}. ${(a.path.seen < 0.3 ? a : b).why ?? ""}`.trim());
        const lost = [...ma, ...mb].some((m) => m.cut) || [...a.path.gaps, ...b.path.gaps].some((g) => g.status === "lost" || g.status === "ambiguous");
        // Then nobody knows which of them belong together, and a time or a curve of one of them is no cause to name.
        const uneven = ma.length !== mb.length;
        const told = causes.length;
        if (uneven) {
            const text = `${id}: ${amount(ma.length)} in the reference, ${mb.length} in the current clip.`;
            // Where it was out of sight, a movement can have been cut in two.
            if (lost)
                unknown(`${id}-moves`, `${text} It was out of sight for a while, so this may not be a real difference.`);
            else {
                checks.push({ id: `${id}-moves`, verdict: "fail", detail: text });
                marks[`${id}-moves`] = 1 + Math.abs(ma.length - mb.length);
            }
        }
        for (let i = 0; i < Math.min(ma.length, mb.length); i++) {
            // Named by the reference alone, so that a try that gains a movement still has the names of the try before.
            const n = ma.length > 1 ? `${id}-${i + 1}` : id;
            const named = causes.length;
            if (ma[i].cut || mb[i].cut) {
                partOf(n, a, b, ma[i], mb[i]);
                continue;
            }
            if (ma[i].round && mb[i].round) {
                turnsOf(n, ma[i], mb[i]);
                continue;
            }
            const [ea, eb] = [edges(a.list, ma[i]), edges(b.list, mb[i])];
            const [fa, fb] = [certain(ma[i]), certain(mb[i])];
            // The same curve twice has to say what the frames say too. If not, one of the two fits is wrong and only the frames count.
            const agrees = !!fa && !!fb && (fa.easing.best.id !== fb.easing.best.id || Math.abs(fb.durationMs / fa.durationMs - mb[i].durationMs / ma[i].durationMs) * ma[i].durationMs <= gap + ea.start + eb.start + ea.end + eb.end);
            // The seen end of a slow curve comes sooner or later by chance. When both say too slow, or both too fast, the curve says by how much.
            const alike = !!fa && !!fb && fa.easing.best.id === fb.easing.best.id;
            const agreed = agrees || (alike && [fb.durationMs * stretch - fa.durationMs, mb[i].durationMs * stretch - ma[i].durationMs].map((d) => (Math.abs(d) > timeMs + gap ? Math.sign(d) : 0)).reduce((p, q) => p * q) > 0);
            const both = agreed && fa && fb ? { a: fa, b: fb } : undefined;
            const [x, y] = both ? [both.a, both.b] : [ma[i], mb[i]];
            // What is pressed flat before it jumps, or when it lands, has no clear start or end.
            const [sa, sb] = [swelling(a.list, ma[i]), swelling(b.list, mb[i])];
            const [loose, looseEnd] = [Math.max(sa.start, sb.start), Math.max(sa.end, sb.end)];
            const blurStart = (both ? 0.3 * gap : 0.5 * Math.max(gap, ea.start, eb.start)) + loose;
            const blurLong = (both ? 0.4 * gap : 0.5 * Math.max(gap, ea.start, eb.start, ea.end, eb.end) + Math.abs(hidden(ma[i], ref) - hidden(mb[i], cur))) + loose + looseEnd;
            const [from, to] = [refT(x.startMs), curT(y.startMs)];
            if (i > 0 || r.first?.id !== `thing ${id}` || spec.align === "start" || spec.offsetMs !== undefined)
                if (add(`${n}-start`, to - from, blurStart, timeMs, (v) => (v === "pass" ? `${n} starts at the same time.` : v === "unknown" ? `Whether ${n} starts at the same time cannot be judged: its start is only known to about ${ms(blurStart)}.` : `${n} starts ${ms(to - from)} too ${to > from ? "late" : "early"}.`), { value: to, reference: from, unit: "ms" }) === "fail" && i === 0 && !uneven && r.first?.id === "pictures" && !eventsOnly)
                    causes.push({ what: `${n} starts too ${to > from ? "late" : "early"}`, basis: "measured", because: `Something else begins ${say(r.first.t)} in the reference and ${say(c.first.t)} in the current clip. ${n}, at (${Math.round(x.from.x * ref.width)}, ${Math.round(x.from.y * ref.height)}), starts ${ms(from - refT(r.first.t))} after it in the reference and ${ms(to - refT(r.first.t))} in the current clip.`, change: { control: "delay", from: Math.round(to - refT(r.first.t)), to: Math.round(from - refT(r.first.t)), unit: "ms" } });
            const [da, db] = [x.durationMs, y.durationMs * stretch];
            if (add(`${n}-duration`, db - da, blurLong, timeMs, (v) => `${n} takes ${ms(db)}, the reference ${ms(da)}${both ? ` (with ${both.b.easing.best.id} and ${both.a.easing.best.id}; seen moving for ${ms(mb[i].durationMs * stretch)} and ${ms(ma[i].durationMs)})` : ""}${v !== "unknown" ? "" : loose + looseEnd ? ". Its size changes where it starts or ends, so this is not certain" : ". The frame rate is too low to judge it"}.`, { value: db, reference: da, unit: "ms" }) === "fail")
                causes.push({ what: `${n} is ${db > da ? "too slow" : "too fast"}`, basis: "measured", because: `It takes ${ms(db)} instead of ${ms(da)}.`, change: { control: "duration", from: Math.round(db), to: Math.round(da), unit: "ms" } });
            if (ta && tb) {
                const [ga, gb] = [degreesOf(ta, x), degreesOf(tb, y)];
                const unsure = a.path.noisePx / x.distancePx + b.path.noisePx / y.distancePx;
                if (add(`${n}-angle`, gb / ga - 1, unsure, Math.max(spec.tolerance.distance, 2 / ga), () => `${n} turns ${gb} degrees, the reference ${ga}.`, { value: gb, reference: ga, unit: "degrees" }) === "fail")
                    causes.push({ what: `${n} turns too ${gb > ga ? "far" : "little"}`, basis: "measured", because: `It turns ${gb} degrees instead of ${ga}.`, change: { control: "angle", from: gb, to: ga, unit: "degrees" } });
                if (x.directionDeg !== y.directionDeg) {
                    checks.push({ id: `${n}-direction`, verdict: "fail", detail: `${n} turns the other way.` });
                    marks[`${n}-direction`] = 10;
                }
                const place = Math.hypot(tb.x / cur.width - ta.x / ref.width, (tb.y / cur.height - ta.y / ref.height) * (ref.height / ref.width));
                add(`${n}-place`, place, 1.5 / ref.width, Math.max(0.02, spec.tolerance.path), () => `${n} turns about a point that is ${pct(place)} of the width from that of the reference.`);
                shapeOf(n, a, b, x, y, both ? gap : Math.max(gap, ea.start, eb.start), 0);
                continue;
            }
            const [wa, wb] = [length(x), length(y)];
            const noise = (a.path.noisePx / ref.width + b.path.noisePx / cur.width) / wa;
            // A way is only called another one when that is more than where it begins and ends is unclear by.
            const loosely = Math.abs(wb / wa - 1) > spec.tolerance.distance ? (reading(a, ref, ma, i) + reading(b, cur, mb, i)) / wa : 0;
            if (add(`${n}-distance`, wb / wa - 1, noise + loosely, spec.tolerance.distance, () => `${n} moves ${pct(wb)} of the picture's width, the reference ${pct(wa)}.`, { value: wb, reference: wa, unit: "of the width" }) === "fail")
                causes.push({ what: `${n} moves too ${wb > wa ? "far" : "little"}`, basis: "measured", because: `Its way is ${pct(wb / wa - 1)} ${wb > wa ? "longer" : "shorter"}.`, change: { control: "distance", from: round3(wb), to: round3(wa), unit: "of the width" } });
            const turn = ((y.directionDeg - x.directionDeg + 540) % 360) - 180;
            add(`${n}-direction`, turn, (Math.atan(noise) * 180) / Math.PI, spec.tolerance.directionDeg, () => `${n} goes in direction ${y.directionDeg} degrees, the reference ${x.directionDeg} (0 is up, 90 is right).`, { value: y.directionDeg, reference: x.directionDeg, unit: "degrees" });
            const place = Math.hypot(y.from.x - x.from.x, (y.from.y - x.from.y) * (ref.height / ref.width));
            add(`${n}-place`, place, noise * wa, Math.max(0.02, spec.tolerance.path), () => `${n} starts ${pct(place)} of the width from where the reference starts.`);
            shapeOf(n, a, b, x, y, both ? gap : Math.max(gap, ea.start, eb.start), 2 * (loose + looseEnd));
            // Where it was not seen well at an end in one clip only, that end is not known well enough to blame a time or a curve.
            if (veiled(a, ma[i]) !== veiled(b, mb[i]))
                doubt(new RegExp(`^${n}-(start|duration|speed|path)$`), "It was not clearly seen around that time in one of the clips, so this is not certain.", named);
            // It goes another way, so it is another movement, or it was not followed well. Its time and curve are then no cause.
            if (checks.some((c) => c.id === `${n}-path` && c.verdict === "fail"))
                causes.push(...causes.splice(named).filter((c) => !/ is too (slow|fast)$| has another easing$/.test(c.what)));
            // What was followed by its colour is measured at every moment below.
            if ((x.scale || y.scale) && !(a.mode === "color" && b.mode === "color") && !loose && !looseEnd) {
                const [ka, kb] = [x.scale?.to ?? 1, y.scale?.to ?? 1];
                const error = Math.max(0.02, halfPx(a, ref), halfPx(b, cur));
                add(`${n}-scale`, kb / ka - 1, error, Math.max(spec.tolerance.scale, 2 * error), () => `${n} ends at ${pct(kb)} of its first size, the reference at ${pct(ka)}.`);
            }
        }
        if (uneven) {
            causes.length = told;
            if (!lost)
                causes.push({ what: `${id} does not make the same movements`, basis: "measured", because: `${amount(ma.length)} in the reference and ${mb.length} in the current clip. No single time or curve is named, because it is not known which of them belong together.` });
        }
        if (ta && tb)
            return;
        sizeOf(id, a, b);
        if (marks[`${id}-size`] > 1)
            pressed(id, a, b, told);
        if (ma.length === 0 && mb.length === 0 && !a.path.sizes.length && !b.path.sizes.length)
            unknown(`${id}-moves`, `${id} does not move in either clip.`);
    }
    /**
     * Only one of the two is pressed flat on its way, as at a landing. Its middle then lies elsewhere and rests at another time,
     * so what the readings of its movement say too much or too little comes from that, and is no cause of its own.
     */
    function pressed(id, a, b, told) {
        const [p, q] = [a, b].map((w) => {
            const seen = w.list.filter((s) => s.status === "seen");
            const form = seen.map((s) => Math.log(s.width / s.height)).sort((x, y) => x - y);
            const last = form.length - 1;
            // One frame alone can be blur or coding.
            return { bent: form[Math.max(0, last - 1)] - form[Math.min(last, 1)], width: (w === a ? ref : cur).width, most: Math.max(...["width", "height"].map((k) => { const v = seen.map((s) => s[k]); return Math.max(...v) - Math.min(...v); })) };
        });
        if (Math.abs(p.bent - q.bent) < 0.3)
            return;
        // More than that much of a way is not explained by it.
        const reach = 0.6 * Math.max(p.most / p.width, q.most / q.width);
        const far = (x) => x.id.endsWith("-distance") && Math.abs((x.q?.value ?? 0) - (x.q?.reference ?? 0)) > reach;
        doubt(new RegExp(`^${id}(-\\d+)?-(moves|start|duration|speed|path|place|distance)$`), "It is pressed flat in one clip only, which moves its middle, so this is not certain.", told, far);
    }
    /** These checks fail for a reason that is not known, so they are open, and the causes that stand on them since `from` are not named. */
    function doubt(ids, why, from, keep = () => false) {
        const open = new Set();
        for (const x of checks)
            if (x.verdict === "fail" && ids.test(x.id) && !keep(x)) {
                x.verdict = "unknown";
                x.detail += ` ${why}`;
                marks[x.id] = null;
                open.add(x.id);
            }
        const stands = (what) => [[/ does not make the same movements$/, "moves"], [/ starts too (late|early)$/, "start"], [/ is too (slow|fast)$/, "duration"], [/ has another easing$/, "speed"], [/ moves too (far|little)$/, "distance"]].every(([end, kind]) => !end.test(what) || !open.has(what.replace(end, `-${kind}`)));
        causes.push(...causes.splice(from).filter((c) => stands(c.what)));
    }
    /** Whether it was hidden, lost or cut off close to where a movement begins or ends. */
    function veiled(w, m) {
        const near = Math.max(100, 2.2 * gap);
        return w.list.some((s) => s.status !== "seen" && (Math.abs(s.t - m.startMs) <= near || Math.abs(s.t - m.endMs) <= near));
    }
    /** What turns, as a thing whose place is the way of its far end. Its box changes while it turns, its size does not. */
    function unrolled(w, t) {
        const size = { y: 0, width: t.longPx, height: t.widePx, score: 1 };
        return { ...w, list: t.angles.map(([at, deg]) => ({ t: at, status: "seen", x: (deg * Math.PI * t.reachPx) / 180, ...size })) };
    }
    /** Going round: how fast, how wide, which way. */
    function turnsOf(n, x, y) {
        const [p, q] = [x.round, y.round];
        const [ta, tb] = [p.msPerTurn, q.msPerTurn * stretch];
        if (add(`${n}-duration`, tb / ta - 1, gap / Math.min(x.durationMs, y.durationMs), spec.tolerance.scale, () => `${n} takes ${ms(tb)} a turn, the reference ${ms(ta)}.`, { value: tb, reference: ta, unit: "ms" }) === "fail")
            causes.push({ what: `${n} turns too ${tb > ta ? "slowly" : "fast"}`, basis: "measured", because: `A turn takes ${ms(tb)} instead of ${ms(ta)}.`, change: { control: "duration", from: Math.round(tb), to: Math.round(ta), unit: "ms" } });
        const [ra, rb] = [p.radiusPx / ref.width, q.radiusPx / cur.width];
        add(`${n}-distance`, rb / ra - 1, 1 / Math.min(p.radiusPx, q.radiusPx), spec.tolerance.scale, () => `${n} goes round with a radius of ${pct(rb)} of the width, the reference ${pct(ra)}.`);
        if (p.clockwise !== q.clockwise) {
            checks.push({ id: `${n}-direction`, verdict: "fail", detail: `${n} goes round the other way.` });
            marks[`${n}-direction`] = 10;
        }
    }
    /**
     * A movement that was not seen from rest to rest has no known length and no known time. Where it is at the same
     * moments can still be compared, over the part that is seen in both.
     */
    function partOf(n, a, b, x, y) {
        const good = (w) => w.list.filter((s) => s.status === "seen");
        const [p, q] = [good(a).filter((s) => s.t >= x.startMs - 0.01 && s.t <= x.endMs + 0.01), good(b)];
        const off = (lag) => p.flatMap((s) => {
            const t = back(refT(s.t)) + lag;
            const j = q.findIndex((o) => o.t >= t - 0.01);
            if (j < 1 || q[j].t - q[j - 1].t > 3.2 * gap)
                return [];
            const f = (t - q[j - 1].t) / (q[j].t - q[j - 1].t);
            const at = (k) => q[j - 1][k] + f * (q[j][k] - q[j - 1][k]);
            return [Math.hypot(at("x") / cur.width - s.x / ref.width, (at("y") / cur.height - s.y / ref.height) * (ref.height / ref.width))];
        });
        // Which moment a frame shows is only known to about a frame.
        const best = Array.from({ length: 9 }, (_, i) => off(((i - 4) / 4) * 0.75 * gap)).filter((l) => l.length >= Math.max(3, 0.6 * p.length)).map((l) => Math.max(...l)).sort((u, v) => u - v)[0];
        const part = `Only a part of the movement of ${n} was seen in ${x.cut && y.cut ? "both clips" : x.cut ? "the reference" : "the current clip"}, so its whole way and time are not compared.`;
        if (best === undefined)
            return unknown(`${n}-way`, `${part} The parts that were seen are not at the same moments.`);
        add(`${n}-way`, best, (a.path.noisePx / ref.width + b.path.noisePx / cur.width) / 2, Math.max(0.02, spec.tolerance.path), () => `${part} In the part that both show it is up to ${pct(best)} of the width away from where the reference has it at the same moment.`);
    }
    /** Growing, shrinking, squash and pop: the size at the same moments, measured by its own first size. */
    function sizeOf(id, a, b) {
        const good = (w) => w.list.filter((s) => s.status === "seen");
        const [p, q] = [good(a), good(b)];
        // Both have a size of their own only when they were followed by colour. A pattern is as large as the box that was given.
        const own = a.mode === "color" && b.mode === "color";
        if (c.resized && !own)
            return unknown(`${id}-size`, `The part of it that was found is ${Math.round(a.box.width)}x${Math.round(a.box.height)} px in the reference and ${Math.round(b.box.width)}x${Math.round(b.box.height)} px in the current clip. Whether the whole thing has another size is not known. Give things with a box around it in each clip.`);
        if (p.length < 6 || q.length < 6 || (!own && !a.path.sizes.length && !b.path.sizes.length))
            return;
        const unit = (l, k, width) => (own ? width : l[0][k]);
        // What comes later is pressed flat later as well. That is told as a time, and is not another size.
        const late = new Map();
        for (const x of checks)
            if (x.verdict !== "pass" && x.id.startsWith(`${id}-`) && /-(start|duration)$/.test(x.id)) {
                const n = x.id.replace(/-[a-z]+$/, "");
                late.set(n, (late.get(n) ?? 0) + Math.abs(x.q?.delta ?? 0));
            }
        const reach = Math.max(0.75 * timeMs, gap) + Math.max(0, ...late.values());
        let worst;
        for (const k of ["width", "height"]) {
            const [ua, ub] = [unit(p, k, ref.width), unit(q, k, cur.width)];
            const base = Math.max(...p.map((s) => s[k] / ua));
            let last = 0;
            for (const s of p) {
                const t = back(refT(s.t));
                const near = q.filter((o) => Math.abs(o.t - t) <= reach);
                if (!near.length) {
                    last = 0;
                    continue;
                }
                const x = s[k] / ua / base;
                const [lo, hi] = [Math.min(...near.map((o) => o[k] / ub / base)), Math.max(...near.map((o) => o[k] / ub / base))];
                const y = Math.min(hi, Math.max(lo, x));
                const by = y - x;
                // One frame alone can be blur or coding.
                const both = Math.sign(by) === Math.sign(last) ? Math.min(Math.abs(by), Math.abs(last)) : 0;
                last = by;
                if (both > Math.abs(worst?.by ?? 0))
                    worst = { by: Math.sign(by) * both, t: s.t, k, x, y };
            }
        }
        const by = worst?.by ?? 0;
        // Half in sight it looks smaller, and at another moment of its turn it has another width.
        const clear = (w, t) => { const near = w.list.filter((s) => Math.abs(s.t - t) <= Math.max(150, reach)); return w.path.seen >= 0.6 && near.filter((s) => s.status === "seen").length >= 0.6 * near.length; };
        if (worst && Math.abs(by) > spec.tolerance.scale && !(clear(a, worst.t) && clear(b, back(refT(worst.t)))))
            return unknown(`${id}-size`, `Around ${say(worst.t)} ${id} is clearly seen in too few frames to compare its size.`);
        // Half a px is a large part of a small thing.
        const error = Math.max(own ? 0.015 : 0.03, halfPx(a, ref), halfPx(b, cur));
        if (add(`${id}-size`, by, error, Math.max(spec.tolerance.scale, 2 * error), (v) => (v === "pass" ? `${own ? `${id} is as large as in the reference` : `${id} grows and shrinks as in the reference`}.` : v === "unknown" ? `Whether ${id} has the size of the reference cannot be judged: it is only known to about ${pct(error)}.` : `${id}: at ${say(worst.t)} it is ${pct(by)} ${by > 0 ? "larger" : "smaller"} in ${worst.k} than the reference is at that moment.`), { value: round3(by), reference: 0, unit: "of its size" }) === "fail")
            causes.push({ what: a.path.sizes.length || b.path.sizes.length ? `${id} changes its size in another way` : `${id} is too ${by > 0 ? "large" : "small"}`, basis: "measured", because: `At ${say(worst.t)} of the reference its ${worst.k} is ${pct(worst.y)} of the largest ${worst.k} of the reference in the current clip, and ${pct(worst.x)} in the reference.${squash(a.path.sizes)}` });
    }
    /** How long a short way looks still at its slow start and end, because it is less than half a px there. */
    function hidden(m, video) {
        return m.durationMs * Math.sqrt(2 * Math.min(0.5, (0.5 * Math.max(1, video.width / TRACK_WIDTH)) / Math.max(1, m.distancePx)));
    }
    /** Half a px of the picture in which a thing was followed, as a share of the thing. */
    function halfPx(w, video) {
        const sizes = w.list.filter((s) => s.status === "seen").map((s) => Math.min(s.width, s.height)).sort((p, q) => p - q);
        return (0.5 * Math.max(1, video.width / TRACK_WIDTH)) / Math.max(1, sizes[sizes.length >> 1] ?? 1);
    }
    function squash(list) {
        const g = list[0];
        return g ? ` The reference goes from ${Math.round(g.from.width)}x${Math.round(g.from.height)} to ${Math.round(g.to.width)}x${Math.round(g.to.height)} px in ${ms(g.durationMs)}, from ${say(g.startMs)}.` : "";
    }
    /**
     * How unclear the two ends of a way are, as a share of the width. Where one movement goes over into the next at full speed,
     * as at a landing, the point where it turns lies between two frames. And a pattern is only found to about half a px.
     */
    function reading(w, video, moves, i) {
        const step = (t) => {
            const j = w.list.findIndex((s) => s.t >= t - 0.01);
            const [p, q, r] = [w.list[j - 1], w.list[j], w.list[j + 1]];
            const apart = (u, v) => (u?.x === undefined || v?.x === undefined ? 0 : Math.hypot(u.x - v.x, u.y - v.y));
            return 0.5 * Math.min(apart(p, q), apart(q, r));
        };
        const m = moves[i];
        const turn = Math.max(i > 0 && m.startMs - moves[i - 1].endMs < 1 ? step(m.startMs) : 0, i + 1 < moves.length && moves[i + 1].startMs - m.endMs < 1 ? step(m.endMs) : 0);
        return (turn + (w.mode === "pattern" ? 0.5 * Math.max(1, video.width / TRACK_WIDTH) : 0)) / video.width;
    }
    function amount(n) { return `${n} ${n === 1 ? "movement" : "movements"}`; }
    function length(m) { return Math.hypot(m.to.x - m.from.x, ((m.to.y - m.from.y) * ref.height) / ref.width); }
    function shapeOf(n, a, b, x, y, unsure, swells) {
        let [worst, at, bend, known] = [0, 0, 0, 0];
        for (let k = 1; k < 20; k++) {
            const [p, q] = [progressAt(a.list, x, ref, k / 20, 3.2 * gap), progressAt(b.list, y, cur, k / 20, 3.2 * gap)];
            if (!p || !q)
                continue;
            known++;
            if (Math.abs(q.p - p.p) > Math.abs(worst))
                [worst, at] = [q.p - p.p, k / 20];
            bend = Math.max(bend, Math.abs(q.off - p.off));
        }
        if (known < 12)
            return unknown(`${n}-speed`, `${n}: too much of the movement is out of sight to compare how the speed changes.`);
        // Where it moves fast, half a frame is a large part of the way.
        const error = Math.min(0.5, (0.35 * (unsure + swells)) / Math.min(x.durationMs, y.durationMs) + a.path.noisePx / x.distancePx + b.path.noisePx / y.distancePx);
        // How long it is seen moving is not exactly how long its curve is, so the same curve can look like another one.
        if (x.easing.verdict === "one" && y.easing.verdict === "one" && x.easing.best.id === y.easing.best.id && judge(worst, error, spec.tolerance.shape) !== "pass")
            worst = 0;
        // Several movements in one have no curve.
        const wild = [x, y].some((m) => m.easing.verdict === "unknown" && m.pathPx > 1.5 * m.distancePx);
        const fits = (m) => (m.easing.best && m.easing.verdict !== "unknown" ? [m.easing.best.id, ...m.easing.alternatives.map((f) => f.id)] : []);
        const [ra, rb] = [x, y].map((m) => fits(m).slice(0, 3).join(" or "));
        // One curve can be behind both, so nobody can say that they are two.
        const shared = fits(x).find((id) => fits(y).includes(id));
        if (wild)
            unknown(`${n}-speed`, `${n} goes to and fro on its way, so how its speed changes is not compared.`);
        else if (shared && judge(worst, error, spec.tolerance.shape) === "fail")
            unknown(`${n}-speed`, `${n}: at ${pct(at)} of its time it is ${pct(worst)} of the way ${worst > 0 ? "ahead" : "behind"}, but ${shared} fits both, so it is not known whether the curve is another one.`);
        else if (add(`${n}-speed`, worst, error, spec.tolerance.shape, (v) => (v === "pass" ? `${n} speeds up and slows down as in the reference.` : `${n}: at ${pct(at)} of its time it is ${pct(worst)} of the way ${worst > 0 ? "ahead" : "behind"}${v === "unknown" ? ", which is within what these frame rates leave open" : ""}.`), { value: round3(worst), reference: 0, unit: "of the way" }) === "fail")
            causes.push({ what: `${n} has another easing`, basis: ra ? "likely" : "measured", because: `At ${pct(at)} of its time it is ${pct(worst)} of the way ${worst > 0 ? "ahead of" : "behind"} the reference.${ra ? ` The reference fits ${ra}.` : ""}${rb ? ` The current one fits ${rb}.` : ""}`, ...(x.suggestions?.css || x.suggestions?.roblox ? { test: `Try ${[x.suggestions.css, x.suggestions.roblox].filter(Boolean).join(" or ")}.` } : {}) });
        // What changes its size with one side held moves its centre by that.
        add(`${n}-path`, bend, (a.path.noisePx + b.path.noisePx) / x.distancePx + (0.35 * swells) / Math.min(x.durationMs, y.durationMs), Math.max(spec.tolerance.path, 0.02), () => `${n}: its way is up to ${pct(bend)} of its length beside that of the reference.`);
    }
    // ---- Events: cuts, flashes, fades, sudden changes.
    const kinds = ["cut", "flash", "fade", "sudden-change"];
    const looks = new Map();
    for (const kind of kinds) {
        const list = r.a.events.filter((e) => e.type === kind);
        const open = c.a.events.filter((e) => e.type === kind);
        const nearest = (e) => [...open].sort((x, y) => Math.abs(curT(x.startMs) - refT(e.startMs)) - Math.abs(curT(y.startMs) - refT(e.startMs)));
        const take = (o) => open.splice(open.indexOf(o), 1)[0];
        const paired = list.map((e) => { const o = nearest(e)[0]; return o && Math.abs(curT(o.startMs) - refT(e.startMs)) <= Math.max(400, 8 * eventMs) ? take(o) : undefined; });
        // Further away it is still the same one, come later or sooner, when it shows the same and keeps its place in the row.
        for (const [i, e] of list.entries()) {
            if (paired[i])
                continue;
            for (const o of nearest(e)) {
                if (paired.some((p, j) => p && (j < i) !== (p.startMs < o.startMs)) || !(await sameLook(e, o)))
                    continue;
                paired[i] = take(o);
                break;
            }
        }
        for (const [i, e] of list.entries()) {
            const id = `${kind}-${i + 1}`;
            const t = refT(e.startMs);
            const o = paired[i];
            if (!o) {
                if (busy(c, back(t), back(refT(e.endMs))))
                    unknown(id, `The reference has a ${word(kind)} at ${say(e.startMs)}. In the current clip something moves or fades at that time, and whether it is the same is not known.`);
                else if (c.a.stoppedAt !== undefined && t > curT(c.a.stoppedAt))
                    unknown(id, `The current clip was not looked at up to the ${kind} at ${say(e.startMs)}.`);
                else {
                    checks.push({ id, verdict: "fail", detail: `The reference has a ${word(kind)} at ${say(e.startMs)}. The current clip has none near it.` });
                    marks[id] = 10;
                    causes.push({ what: `A ${word(kind)} is missing`, basis: "measured", because: `The reference has it ${ms(t - (r.first ? refT(r.first.t) : 0))} after its first change.` });
                }
                continue;
            }
            if (r.first?.id === `event ${kind}` && e.startMs === r.first.t && o.startMs === c.first?.t && spec.align !== "start" && spec.offsetMs === undefined) {
                add(id, 0, 0, timeMs, () => `Both have the ${word(kind)}. The other times are counted from it.`);
                continue;
            }
            const [d, error] = [curT(o.startMs) - t, 0.5 * Math.max(e.errorMs, o.errorMs)];
            add(id, d, error, eventMs, (v) => (v === "pass" ? `The ${word(kind)} comes at the same time.` : v === "unknown" ? `The ${word(kind)} cannot be judged: its time is only known to about ${ms(error)}.` : `The ${word(kind)} comes ${ms(d)} too ${d > 0 ? "late" : "early"}.`), { value: t + d, reference: t, unit: "ms" });
        }
        for (const [i, o] of open.entries())
            if (r.a.stoppedAt !== undefined && curT(o.startMs) > refT(r.a.stoppedAt))
                unknown(`extra-${kind}-${i + 1}`, `The reference was not looked at up to the ${kind} of the current clip at ${say(o.startMs)}.`);
            else if (busy(r, curT(o.startMs) + r.span.from, curT(o.endMs) + r.span.from))
                unknown(`extra-${kind}-${i + 1}`, `The current clip has a ${word(kind)} at ${say(o.startMs)}. In the reference something moves or fades at that time, and whether it is the same is not known.`);
            else {
                checks.push({ id: `extra-${kind}-${i + 1}`, verdict: "fail", detail: `The current clip has a ${word(kind)} at ${say(o.startMs)} that the reference does not have.` });
                marks[`extra-${kind}-${i + 1}`] = 10;
            }
    }
    /** Whether what changes at these two events looks the same afterwards, in the parts that change. */
    async function sameLook(x, y) {
        const [p, held] = [await lookOf(ref, x), await lookOf(cur, y)];
        if (p.length < 3 || held.length < 3)
            return false;
        const q = [...held];
        for (let i = 0; i < 3; i++) {
            q[i] = await sameSize(p[0], q[i]);
            for (const b of spec.ignore)
                blank(p[i], q[i], b, ref.width);
        }
        return sameChange(p, q);
    }
    /** Before an event, at its start and at its end. Kept: many events are held against many, and a frame can be slow to find. */
    async function lookOf(src, e) {
        let out = looks.get(e);
        if (!out) {
            looks.set(e, (out = []));
            for await (const p of src.grab([Math.max(0, e.startMs - 1), e.startMs, e.endMs], { width: Math.min(240, src.width), exact: true }))
                out.push(p);
        }
        return out;
    }
    /** The same change is named a movement in one encoding and a sudden change in the other: steps, a fast start, a low frame rate. */
    function busy(s, from, to) {
        return [...s.a.events.filter((e) => e.type === "motion" || e.type === "fade" || e.type === "sudden-change"), ...s.ways.flatMap((w) => w.path.moves)].some((e) => e.startMs < to + eventMs && e.endMs > from - eventMs);
    }
    // ---- Effects.
    if (r.effects && c.effects)
        compareEffects(r.effects, c.effects);
    function compareEffects(a, b) {
        notes.push(...a.warnings.map((w) => `Reference effect: ${w}`), ...b.warnings.map((w) => `Current effect: ${w}`));
        if (!a.effects.length && !b.effects.length && pairs.length)
            return void notes.push("No effect was found in either clip, so only the movement was compared.");
        if (!a.effects.length)
            return unknown("effects", "No effect was found in the reference.");
        if (b.verdict === "unknown" && !b.effects.length)
            return unknown("effects", "The effect of the current clip could not be measured.");
        if (a.effects.length !== b.effects.length) {
            checks.push({ id: "effects", verdict: "fail", detail: `${a.effects.length} ${a.effects.length === 1 ? "effect" : "effects"} in the reference, ${b.effects.length} in the current clip.` });
            marks.effects = 1 + Math.abs(a.effects.length - b.effects.length);
        }
        for (let i = 0; i < Math.min(a.effects.length, b.effects.length); i++) {
            const [x, y] = [a.effects[i], b.effects[i]];
            const id = `effect-${i + 1}`;
            if (i > 0 || r.first?.id !== "effect" || spec.align === "start" || spec.offsetMs !== undefined)
                add(`${id}-start`, curT(y.startMs) - refT(x.startMs), blur, timeMs, (v) => (v === "unknown" ? `Whether ${id} starts at the same time cannot be judged: its start is only known to about ${ms(blur)}.` : `${id} starts ${ms(curT(y.startMs) - refT(x.startMs))} ${curT(y.startMs) > refT(x.startMs) ? "later" : "earlier"} than in the reference.`));
            const e = 0.5 * Math.max(x.errorMs, y.errorMs);
            if (x.fadeMs.value === undefined || y.fadeMs.value === undefined)
                unknown(`${id}-duration`, `${id}: its end is not in ${x.fadeMs.value === undefined ? "the reference" : "the current clip"}.`);
            else if (add(`${id}-duration`, y.durationMs - x.durationMs, e, timeMs, () => `${id} lasts ${ms(y.durationMs)}, the reference ${ms(x.durationMs)}.`, { value: y.durationMs, reference: x.durationMs, unit: "ms" }) === "fail")
                causes.push({ what: `${id} is too ${y.durationMs > x.durationMs ? "long" : "short"}`, basis: "measured", because: `It lasts ${ms(y.durationMs)} instead of ${ms(x.durationMs)}.`, change: { control: "lifetime", from: Math.round(y.durationMs), to: Math.round(x.durationMs), unit: "ms" } });
            const [ra, rb] = [x.radius.value.largest / ref.width, y.radius.value.largest / cur.width];
            if (x.radius.basis !== "measured" || y.radius.basis !== "measured")
                unknown(`${id}-size`, `${id}: its full size is not known. ${(x.radius.basis !== "measured" ? x : y).radius.note ?? ""}`.trim());
            else if (add(`${id}-size`, rb / ra - 1, 2 / (ra * ref.width), spec.tolerance.scale, () => `${id} grows to a radius of ${pct(rb)} of the width, the reference ${pct(ra)}.`) === "fail")
                causes.push({ what: `${id} is too ${rb > ra ? "large" : "small"}`, basis: "measured", because: `Its radius is ${pct(rb / ra - 1)} ${rb > ra ? "larger" : "smaller"}.`, change: { control: "size", from: round3(2 * rb), to: round3(2 * ra), unit: "of the width" } });
            // An effect that takes light away is not the one that adds as much of it.
            const opposite = new Set([x.brightness.value.way, y.brightness.value.way]);
            const sign = (e) => (opposite.has("brighter") && opposite.has("darker") && e.brightness.value.way === "darker" ? -1 : 1);
            const [ba, bb] = [sign(x) * x.brightness.value.peakChange, sign(y) * y.brightness.value.peakChange];
            add(`${id}-brightness`, bb - ba, 0.01, spec.tolerance.brightness, () => (ba * bb < 0 ? `${id} ${bb < 0 ? "takes light away" : "adds light"} (${pct(bb)} at its peak), where the reference ${ba < 0 ? "takes it away" : "adds it"} (${pct(ba)}).` : `${id} changes the light by ${pct(bb)} at its peak, the reference by ${pct(ba)}.`), { value: bb, reference: ba, unit: "linear light" });
            if (x.shape.value && y.shape.value && x.shape.value !== y.shape.value) {
                checks.push({ id: `${id}-shape`, verdict: "unknown", detail: `${id} looks like ${x.shape.value} in the reference and like ${y.shape.value} in the current clip. Look at the pictures.` });
                marks[`${id}-shape`] = null;
            }
            if (x.colour.value && y.colour.value) {
                const d = hueGap(x.colour.value, y.colour.value);
                add(`${id}-colour`, d, 4, 24, () => `${id} has the tint ${y.colour.value}, the reference ${x.colour.value}.`);
            }
        }
    }
    // ---- Camera.
    if (r.camera && c.camera) {
        const [a, b] = [r.camera, c.camera];
        if (a.verdict === "unknown" || b.verdict === "unknown")
            unknown("camera", `The movement of the whole picture is not known in the ${a.verdict === "unknown" ? "reference" : "current clip"}. ${(a.verdict === "unknown" ? a : b).why ?? ""}`);
        else {
            const whole = (x, video) => ({ far: (x.shifts.reduce((s, m) => s + m.distancePx, 0) + (x.drift?.px ?? 0)) / video.width, zoom: x.zooms.reduce((s, m) => s * m.to, x.drift?.zoom ?? 1), shake: Math.max(0, ...x.shakes.map((s) => s.amplitudePx)) / video.width });
            const [wa, wb] = [whole(a, ref), whole(b, cur)];
            add("camera-shift", wb.far - wa.far, 0.004, 0.03, () => `The picture shifts by ${pct(wb.far)} of its width, the reference by ${pct(wa.far)}.`);
            add("camera-zoom", wb.zoom / wa.zoom - 1, 0.01, 0.04, () => `The picture zooms by ${round3(wb.zoom)}, the reference by ${round3(wa.zoom)}.`);
            add("camera-shake", wb.shake - wa.shake, 0.002, 0.01, () => `The picture shakes by ${pct(wb.shake)} of its width, the reference by ${pct(wa.shake)}.`);
        }
    }
    // ---- Pictures: evenly over the time that both have, and the frame that differs most.
    const long = Math.max(1, Math.min(r.span.to - r.span.from, (c.span.to - c.span.from - offset) * stretch));
    const list = Array.from({ length: 24 }, (_, i) => (i * long) / 23).filter((t) => back(t) >= c.span.from - 0.5 && back(t) <= c.span.to + 0.5);
    const worst = [];
    const small = 240;
    const curs = cur.grab(list.map(back), { width: small, exact: true });
    let light = { d: 0, t: 0 };
    for await (const p of ref.grab(list.map((t) => t + r.span.from), { width: small, exact: true })) {
        const q = (await curs.next()).value;
        if (!q)
            break;
        const other = await sameSize(p, q);
        for (const b of spec.ignore)
            blank(p, other, b, ref.width);
        const d = difference(p, other);
        worst.push({ t: list[worst.length], share: d.share, mean: d.mean, ...(d.box ? { box: d.box } : {}) });
        const [la, lb] = [luma(p), luma(other)];
        if (Math.abs(lb - la) > Math.abs(light.d))
            light = { d: lb - la, t: p.t };
    }
    if (worst.length)
        add("brightness", light.d, 0.004, spec.tolerance.brightness, (v) => (v === "pass" ? "The picture is about as bright all the time." : v === "unknown" ? `Whether the picture is as bright as the reference cannot be judged: at ${say(light.t)} it is too close to the limit.` : `At ${say(light.t)} the picture is ${pct(light.d)} ${light.d > 0 ? "brighter" : "darker"} than the reference.`), { value: round3(light.d), reference: 0, unit: "of full brightness" });
    await colours();
    // Width of one px of the picture in which the clips were compared last, in px of the reference.
    let finest;
    if (film)
        await look(film);
    const most = [...worst].sort((x, y) => y.mean - x.mean);
    if (spec.tolerance.pixels !== undefined && most[0]) {
        const top = [...worst].sort((x, y) => y.share - x.share)[0];
        add("pixels", top.share, 0.002, spec.tolerance.pixels, () => `At most ${pct(top.share)} of the px differ, at ${say(top.t + r.span.from)}.`);
    }
    /** The mean colour of each thing where it was first seen whole. */
    async function colours() {
        for (const p of pairs) {
            if (!p.c || Math.min(p.r.path.seen, p.c.path.seen) < 0.3)
                continue;
            // One after the other: a clip can only be at one moment at a time.
            const tints = async (w, src) => { const good = w.list.filter((s) => s.status === "seen"); return good.length ? [await tint(src, good[0]), await tint(src, good[good.length - 1])] : []; };
            const [x, y] = [await tints(p.r, ref), await tints(p.c, cur)];
            if (!x.length || !y.length)
                continue;
            // Other light, or something behind glass, changes it in one place. Another colour is another in both.
            const [d, k] = x.map((c0, i) => [Math.max(...c0.map((v, n) => Math.abs(v - y[i][n]))), i]).sort((u, v) => u[0] - v[0])[0];
            if (add(`${p.id}-colour`, d, 5, 20, (v) => (v === "pass" ? `${p.id} has about the same colour.` : `${p.id} is ${hex(y[k])} on average, the reference ${hex(x[k])}.`)) === "fail")
                causes.push({ what: `${p.id} has another colour`, basis: "measured", because: `On average it is ${hex(y[k])} instead of ${hex(x[k])}. It can be the thing itself, what is written on it or the light.` });
        }
    }
    async function bothReels() {
        const a = await reelOf(ref, r.span, MOST_FRAMES);
        const b = await reelOf(cur, c.span, MOST_FRAMES, a);
        return a.t.length < 3 || b.t.length < 3 ? undefined : [a, b];
    }
    /** Both clips lined up, every frame. */
    async function filmOf(a, b) {
        const level = levelOf([a, b]);
        // On the clock of the reference, with the offset that is known by now.
        const [onRef, onCur] = [(t) => curT(t) + r.span.from, (t) => back(t - r.span.from)];
        b.t = b.t.map(onRef);
        b.gap *= stretch;
        const [ca, cb] = coursesOf([a, b], level);
        const wide = Math.max(a.gap, b.gap);
        const lags = new Set([0, ...(free && ca && cb ? [cb.startMs - ca.startMs, cb.endMs - ca.endMs] : [])].flatMap((l) => (free ? [0, -0.5, 0.5, -1, 1, -1.5, 1.5] : [0, -0.25, 0.25, -0.5, 0.5]).map((k) => l + k * wide)));
        const few = a.t.filter((_, i) => i % Math.ceil(a.t.length / 24) === 0);
        const ignore = spec.ignore.map((x) => ({ x: x.x / ref.width, y: x.y / ref.height, width: x.width / ref.width, height: x.height / ref.height }));
        const whole = { part: { x: 0, y: 0, width: 1, height: 1 }, width: a.width, height: a.height };
        const skip = maskOf(ignore, whole);
        let best;
        for (const lag of lags) {
            const l = lineUp(a, b, lag, 0.55 * wide, few, skip, level, false);
            if (l.length < 0.5 * few.length)
                continue;
            const sum = l.reduce((s, x) => s + x.off, 0) / l.length;
            if (!best || sum < best.sum - 1e-9)
                best = { lag, sum };
        }
        if (!best)
            return undefined;
        let { lag } = best;
        const slacks = [0.55 * wide, Math.max(timeMs, wide)];
        const held = (gap) => Math.max(2, Math.ceil(45 / Math.max(1, gap)));
        let [tight, loose] = slacks.map((slack) => lineUp(a, b, lag, slack, undefined, skip, level));
        if (!tight.length)
            return undefined;
        const [mine, other] = [changing(a, level), changing(b, level)];
        // The clock that is told to the reader: where something first happens in both. The largest thing sets the lag with the
        // least difference, and it can be the one that comes late.
        const first = firstOf();
        const late = first ? first.cur - first.ref : 0;
        if (free && Math.abs(lag - late) > timeMs && lasting(loose, held(wide)).px > SPOT) {
            const again = slacks.map((slack) => lineUp(a, b, late, slack, undefined, skip, level));
            if (again[0].length)
                [lag, tight, loose] = [late, again[0], again[1]];
        }
        /** Where the first change of each clip is, on the clock of the reference. Undefined when the thing that lines up the clips says it better. */
        function firstOf() {
            if (!free)
                return undefined;
            const unsure = Math.max(ca?.errorMs ?? 0, cb?.errorMs ?? 0);
            if (!steady)
                return ca && cb && { ref: ca.startMs, cur: cb.startMs, unsure };
            // It begins at the same time in both files. Whatever does not is what comes late or early.
            if (Math.abs(raw) <= timeMs)
                return undefined;
            // Something else can begin before it in one of them. Then the thing itself starts late, and not all of the clip.
            const id = anchor.x.id.replace(/^thing /, "");
            const boxes = [[r, ref], [c, cur]].flatMap(([s, src]) => s.ways.filter((w) => w.id === id).flatMap((w) => w.list.filter((q) => q.x !== undefined).map((q) => { const [m, n] = [q.width, q.height].map((v) => 0.05 * v + 0.015 * src.width); return { x: (q.x - q.width / 2 - m) / src.width, y: (q.y - q.height / 2 - n) / src.height, width: (q.width + 2 * m) / src.width, height: (q.height + 2 * n) / src.height }; })));
            if (!boxes.length)
                return undefined;
            const hide = maskOf([...ignore, ...boxes], whole);
            const [p, q] = [a, b].map((x) => firstChange(x, level, hide));
            if (p === undefined || q === undefined)
                return undefined;
            const own = [r.first.t, onRef(c.first.t)];
            const both = { ref: Math.min(p, own[0]), cur: Math.min(q, own[1]), unsure: wide };
            return Math.abs(both.cur - both.ref - (own[1] - own[0])) > timeMs + wide ? both : undefined;
        }
        const active = mine.map((v, i) => (skip?.[i] ? 0 : v || other[i]));
        // Something stood there and is gone in the end, or came there. A page that looks different is so all the time.
        const [gone, came] = [a, b].map((x) => changing({ ...x, t: [], px: [x.px[0], x.px[x.px.length - 1]] }, level));
        const leaves = (at) => {
            if (!at)
                return false;
            let [n, all] = [0, 0];
            for (let y = Math.floor(at.y * a.height + 0.01); y < (at.y + at.height) * a.height - 0.01; y++)
                for (let x = Math.floor(at.x * a.width + 0.01); x < (at.x + at.width) * a.width - 0.01; x++) {
                    const i = y * a.width + x;
                    all++;
                    if (gone[i] || came[i])
                        n++;
                }
            return n > 0.6 * all;
        };
        const px = (p) => (p.part.width * ref.width) / p.width;
        const ends = (l) => [(l[0]?.spot ?? 0) > SPOT, (l[l.length - 1]?.spot ?? 0) > SPOT];
        const coarse = { spot: lasting(loose, held(wide)), ends: ends(loose), tight: lasting(tight, held(wide)).px, finest: px(whole) };
        /** The same once more where something changes, as finely as the files have it. */
        const closer = async () => {
            const [toRef, toCur] = [(t) => onRef(t) - lag, (t) => Math.min(c.span.to, onCur(t + lag))];
            const from = Math.max(r.span.from, Math.min(ca?.startMs ?? -Infinity, cb ? cb.startMs - lag : -Infinity) - 100);
            const to = Math.min(r.span.to, Math.max(ca?.endMs ?? Infinity, cb ? cb.endMs - lag : Infinity) + 300);
            const out = { spot: { px: 0 }, ends: [false, false], tight: 0, finest: 0 };
            for (const p of partsOf(active, a, ref, cur)) {
                const [near, wider] = await closeUp(ref, cur, p, { from, to }, toRef, toCur, slacks, MOST_FRAMES, level, ignore);
                const spot = lasting(wider, held(b.gap));
                if (spot.px > out.spot.px)
                    [out.spot, out.ends] = [spot, ends(wider)];
                // In a large picture that moves as a whole, a few spots are left between two frames that fall on other moments.
                out.tight = Math.max(out.tight, lasting(near, held(b.gap)).px * Math.min(1, SPOT / Math.max(2 * SPOT, 0.0015 * p.width * p.height)));
                out.finest = Math.max(out.finest, px(p));
            }
            return out.finest ? out : coarse;
        };
        const near = coarse.tight <= SPOT ? await closer() : undefined;
        /** Whether the current clip is the reference played at another speed: one that is stretched to its length shows the same all the time. */
        const paced = () => {
            if (!ca || !cb)
                return false;
            const k = (cb.endMs - cb.startMs) / (ca.endMs - ca.startMs);
            const during = a.t.filter((t) => t >= ca.startMs - 2 * a.gap && t <= ca.endMs + 2 * a.gap);
            const thin = during.filter((_, i) => i % Math.ceil(during.length / 12) === 0);
            let best;
            const attempt = (long, late) => {
                const c = { ...b, t: b.t.map((t) => ca.startMs + (t - cb.startMs) / (k * long) + late * wide), gap: b.gap / (k * long) };
                const l = lineUp(a, c, 0, 0.55 * Math.max(a.gap, c.gap), thin, skip, level, false);
                const off = l.length < 0.8 * thin.length ? Infinity : l.reduce((s, x) => s + x.off, 0) / l.length;
                if (off < (best?.off ?? Infinity))
                    best = { b: c, off, long };
            };
            // A slow start or end is not known to a frame, so a few lengths are tried, and then a few places.
            for (const long of [1, 0.94, 1.06, 0.88, 1.12])
                attempt(long, 0);
            const { long } = best ?? { long: 1 };
            for (const late of [-0.5, 0.5, -1, 1])
                attempt(long, late);
            if (!best)
                return false;
            const gap = Math.max(a.gap, best.b.gap);
            return lasting(lineUp(a, best.b, 0, 0.55 * gap, undefined, skip, level), held(gap)).px <= SPOT;
        };
        const unclear = Math.max(ca?.errorMs ?? 0, cb?.errorMs ?? 0);
        const timed = !ca || !cb ? !ca && !cb : Math.abs(cb.startMs - lag - ca.startMs) - unclear <= timeMs && Math.abs(cb.endMs - lag - ca.endMs) - unclear <= timeMs;
        return {
            lag, late, ...(first ? { first: { ref: first.ref, cur: onCur(first.cur), unsure: first.unsure } } : {}),
            at: (s) => changesAt([a, b], [mine, other], s, level),
            /** Whether the two show the same at every moment in the area around these places, as finely as the files have it. */
            agree: async (places) => {
                const mask = new Uint8Array(a.width * a.height);
                const [x0, y0] = [Math.min(...places.map((q) => q.x)), Math.min(...places.map((q) => q.y))];
                const area = { x: x0, y: y0, width: Math.max(...places.map((q) => q.x + q.width)) - x0, height: Math.max(...places.map((q) => q.y + q.height)) - y0 };
                for (let y = 0; y < a.height; y++)
                    for (let x = 0; x < a.width; x++) {
                        const [u, v] = [(x + 0.5) / a.width, (y + 0.5) / a.height];
                        if (u >= area.x && u < area.x + area.width && v >= area.y && v < area.y + area.height)
                            mask[y * a.width + x] = 1;
                    }
                const [part] = partsOf(mask, a, ref, cur, 0);
                if (!part)
                    return false;
                const [near] = await closeUp(ref, cur, part, { from: r.span.from, to: r.span.to }, (t) => onRef(t) - lag, (t) => Math.min(c.span.to, onCur(t + lag)), slacks.slice(0, 1), MOST_FRAMES, level, ignore);
                return near.length >= 0.8 * Math.min(a.t.length, b.t.length) && lasting(near, held(b.gap)).px <= SPOT;
            },
            covers: () => coverOf([a, b], [mine, other], level),
            wide, level, ca, cb, ground: groundOf([a, b]), px: a.width * a.height,
            /** What differs at the first and at the last moment. */
            rest: [tight[0], tight[tight.length - 1]],
            /** The first or the last of them is at what moves. */
            moving: [tight[0], tight[tight.length - 1]].find((x) => leaves(x.at)),
            /** Nothing differs at any moment that was compared, and something does happen in them. */
            same: timed && active.reduce((s, v) => s + v, 0) >= SPOT && !!near && near.tight <= SPOT,
            /** Both stand still for a moment at their start and at their end. */
            rests: !!ca && !!cb && [[a, ca], [b, cb]].every(([x, y]) => y.startMs - x.t[0] >= 2 * x.gap && x.t[x.t.length - 1] - y.endMs >= 2 * x.gap),
            paced, most: coarse.spot.px > SPOT ? coarse.spot.in : near && near.spot.px > SPOT ? near.spot.in : undefined,
            seen: async () => near ?? (coarse.spot.px <= SPOT ? await closer() : coarse),
        };
    }
    /** How much differs at the start and at the end. */
    function shareOf(f) {
        const share = Math.min(...f.rest.map((x) => x.off)) / f.px;
        return share < 0.001 ? "less than 0.1%" : pct(share);
    }
    async function look(f) {
        if (f.same) {
            // One and the same animation, recorded twice. Where the readings of a movement say otherwise, they are wrong.
            const wrong = checks.filter((x) => x.verdict !== "pass" && !/^(effect|camera|range|pixels)/.test(x.id));
            for (const x of wrong) {
                checks.splice(checks.indexOf(x), 1);
                delete marks[x.id];
            }
            if (wrong.length) {
                const kept = causes.filter((x) => /effect/.test(x.what));
                causes.splice(0, causes.length, ...kept);
                notes.push(`The pictures agree at every moment, so ${wrong.length} ${wrong.length === 1 ? "reading" : "readings"} of the movement that said otherwise or could not be judged ${wrong.length === 1 ? "is" : "are"} left out.`);
            }
            add("picture", 0, 0, 1, () => "Lined up in time, the pictures are the same at every moment, up to what coding changes.");
            finest = (await f.seen()).finest;
            return;
        }
        const spotOf = (s) => {
            const [x, y, w, h] = [s.at.x * ref.width, s.at.y * ref.height, s.at.width * ref.width, s.at.height * ref.height].map(Math.round);
            return `a spot of about ${w}x${h} px at (${x}, ${y})`;
        };
        const boxOf = (b) => [b.x * ref.width, b.y * ref.height, b.width * ref.width, b.height * ref.height].map(Math.round);
        /** What the two clips show at a spot over their whole length: something that is in one of them only, or that covers another area. */
        const told = (s) => {
            if (!s?.at)
                return undefined;
            const { only, how, areas } = f.at(s.at);
            const [x, y, w, h] = boxOf(s.at);
            if (only) {
                const [has, not] = only === "reference" ? ["the reference", "the current clip"] : ["the current clip", "the reference"];
                return { what: `Something ${how} in ${has} and not in ${not}`, basis: "measured", because: `At about (${x}, ${y}), ${w}x${h} px, ${has} changes and ${not} stays as it is at first.` };
            }
            if (!areas)
                return undefined;
            const [p, q] = areas.map(boxOf);
            return { what: "What changes covers another area", basis: "measured", because: `It is ${q[2]}x${q[3]} px at (${q[0]}, ${q[1]}) in the current clip and ${p[2]}x${p[3]} px at (${p[0]}, ${p[1]}) in the reference. Its size or its way is another one.` };
        };
        // Where the pictures of a thing agree at every moment, the readings of its movement that say otherwise are wrong.
        for (const p of pairs) {
            const own = (x) => x.id.startsWith(`${p.id}-`) && !x.id.endsWith("-colour");
            if (!p.c || Math.abs(f.lag - f.late) > timeMs || !checks.some((x) => own(x) && x.verdict === "fail") || (f.most?.at && touches(p, f.most.at)))
                continue;
            if (!(await f.agree(placesOf(p))))
                continue;
            const wrong = checks.filter((x) => own(x) && x.verdict !== "pass");
            for (const x of wrong) {
                checks.splice(checks.indexOf(x), 1);
                delete marks[x.id];
            }
            causes.splice(0, causes.length, ...causes.filter((x) => !new RegExp(`^${p.id}(-\\d+)? `).test(x.what)));
            if (!checks.some(own))
                checks.push({ id: `${p.id}-look`, verdict: "pass", detail: `${p.id} looks the same at every moment.` });
            marks[`${p.id}-look`] = 0;
            notes.push(`The pictures of ${p.id} agree at every moment, so ${wrong.length} ${wrong.length === 1 ? "reading" : "readings"} of its movement that said otherwise or could not be judged ${wrong.length === 1 ? "is" : "are"} left out.`);
        }
        // A thing with a box that is there in the reference only cannot be followed in the current clip, and that is the reason.
        for (const p of pairs) {
            const i = checks.findIndex((x) => x.id === `${p.id}-moves` && x.verdict === "unknown");
            if (i < 0 || !p.c || p.c.path.seen >= 0.3 || p.r.path.seen < 0.3 || !spec.things)
                continue;
            const { box } = p.c;
            const { only, how } = f.at({ x: box.x / cur.width, y: box.y / cur.height, width: box.width / cur.width, height: box.height / cur.height });
            if (only !== "reference" || how !== "appears")
                continue;
            checks[i] = { id: `${p.id}-moves`, verdict: "fail", detail: `${p.id} does not appear in the current clip: nothing changes in its box there.` };
            marks[`${p.id}-moves`] = 10;
            causes.push({ what: `${p.id} is missing in the current clip`, basis: "measured", because: "It appears in the reference, and in the current clip its place stays as it is at first." });
        }
        const tints = (s) => { const [one, two] = s.colours.map(hex); return `${one} in the reference, ${two} in the current clip`; };
        // Things that cannot be followed, like a fade, still have a time.
        const judged = checks.some((x) => (/-(duration|way)$/.test(x.id) && x.verdict !== "unknown") || (/-(size|colour)$/.test(x.id) && x.verdict === "fail"));
        if (f.ca && f.cb && !judged) {
            const [da, db] = [f.ca.endMs - f.ca.startMs, f.cb.endMs - f.cb.startMs];
            const error = 0.5 * f.wide + Math.max(f.ca.errorMs, f.cb.errorMs);
            // Two times within a frame of each other are no question, however faint the ends are.
            if ((Math.abs(db - da) > f.wide || judge(db - da, error, timeMs) !== "unknown") && add("change-duration", db - da, error, timeMs, (v) => `From the first change to the last, ${ms(db)} pass in the current clip and ${ms(da)} in the reference.${v === "unknown" ? ` The start or the end is too faint to say it closer than about ${ms(error)}.` : ""}`, { value: db, reference: da, unit: "ms" }) === "fail") {
                if (f.paced())
                    causes.push({ what: `The change as a whole is too ${db > da ? "slow" : "fast"}`, basis: "measured", because: `It takes ${ms(db)} instead of ${ms(da)}, and played at another speed it is the same.`, change: { control: "duration", from: Math.round(db), to: Math.round(da), unit: "ms" } });
                else if (f.at(f.most?.at ?? { x: 0, y: 0, width: 0, height: 0 }).only)
                    causes.push(told(f.most));
                else {
                    const s = f.most;
                    causes.push({ what: `The change as a whole ends ${db > da ? "later" : "earlier"}`, basis: "possible", because: `It takes ${ms(db)} instead of ${ms(da)}, and it is not the same change at another speed. That can be the time, the curve, a delay, or something that is missing.${s ? ` The largest difference: at ${say(s.t)} ${spotOf(s)}, ${tints(s)}.` : ""}` });
                }
            }
        }
        const [first, last] = f.rest.map((x) => x.spot > SPOT);
        // While one changes slower than the other they are not equally bright. That is no second fault.
        const light = checks.findIndex((x) => x.id === "brightness" && x.verdict === "fail");
        if (light >= 0 && !first && !last && checks.some((x) => x.verdict === "fail" && /-(duration|start)$/.test(x.id)))
            checks.splice(light, 1);
        if (first && last) {
            marks.picture = round3(Math.min(...f.rest.map((x) => x.spot)) / SPOT);
            if (f.rests && f.moving) {
                // Not something around it that may differ: what moves is not the same thing.
                if (!checks.some((x) => x.verdict === "fail" && x.id !== "brightness"))
                    checks.push({ id: "picture", verdict: "fail", detail: `What moves or changes does not look the same, also while it stands still. At ${say(f.moving.t)} ${spotOf(f.moving)} differs: ${tints(f.moving)}.` });
                return;
            }
            // It never rests, so two moments of it say nothing. What it covers in all its time does.
            const all = f.rests ? undefined : f.covers();
            if (all) {
                const [p, q] = all.map(boxOf);
                if (!checks.some((x) => x.verdict === "fail" && x.id !== "brightness")) {
                    checks.push({ id: "picture", verdict: "fail", detail: `What moves all the time covers ${q[2]}x${q[3]} px at (${q[0]}, ${q[1]}) in the current clip, and ${p[2]}x${p[3]} px at (${p[0]}, ${p[1]}) in the reference.` });
                    causes.push({ what: "What moves all the time covers another area", basis: "measured", because: `${q[2]}x${q[3]} px instead of ${p[2]}x${p[3]} px. Its size or its way is another one.` });
                }
                return;
            }
            checks.push({ id: "picture", verdict: "unknown", detail: `The pictures differ ${f.rests ? "also when nothing moves" : "at the start and at the end"}, in ${shareOf(f)} of the px. At ${say(f.rest[0].t)} it is ${spotOf(f.rest[0])}: ${tints(f.rest[0])}. That can be colours, texts or what is around. Look at the frames, or name parts that may differ with ignore.` });
            return;
        }
        // With a cause at hand this is only its result, unless it is at another place than the thing that failed.
        if (checks.some((x) => x.verdict === "fail" && x.id !== "brightness")) {
            const s = f.most;
            const cause = told(s);
            if (!s || !cause || !f.at(s.at).only || causes.some((x) => x.what === cause.what) || explained(s.at))
                return;
            checks.push({ id: "picture", verdict: "fail", detail: `${cause.what}. ${cause.because}` });
            marks.picture = round3(s.spot / SPOT);
            causes.push(cause);
            return;
        }
        const { spot, ends: [before, after], finest: cell } = await f.seen();
        finest = cell;
        const s = spot.in;
        add("picture", spot.px / SPOT, 0, 1, (v) => {
            if (v === "pass" || !s)
                return "Lined up in time, the pictures are about the same at every moment.";
            return `At ${say(s.t)} ${spotOf(s)} differs, also when moments up to ${ms(timeMs)} apart count as the same: ${tints(s)}. ${!before && !after ? "Before and after it is the same, so it is in how it changes." : !before ? "At first it is the same." : !after ? "In the end it is the same." : "It differs from the first to the last moment."}`;
        });
        const cause = checks[checks.length - 1].verdict === "fail" ? told(s) : undefined;
        if (cause)
            causes.push(cause);
    }
    /** Where a thing is in either clip, as shares of the picture. */
    function placesOf(p) {
        return [[p.r, ref], [p.c, cur]].flatMap(([w, src]) => w.list.flatMap((q) => {
            if (q.x === undefined)
                return [];
            const m = 0.01 * src.width;
            return [{ x: (q.x - q.width / 2 - m) / src.width, y: (q.y - q.height / 2 - m) / src.height, width: (q.width + 2 * m) / src.width, height: (q.height + 2 * m) / src.height }];
        }));
    }
    function touches(p, at) {
        return placesOf(p).some((q) => q.x < at.x + at.width && at.x < q.x + q.width && q.y < at.y + at.height && at.y < q.y + q.height);
    }
    /** Whether a place is on the way of a thing that differs. */
    function explained(at) {
        const bad = pairs.filter((p) => p.c && checks.some((x) => x.verdict === "fail" && x.id.startsWith(`${p.id}-`)));
        // Nothing that was followed differs: an event does, and that has no place.
        return !bad.length || bad.some((p) => touches(p, at));
    }
    // Three flashes that are missing are one thing to say, with three times.
    for (let i = 0; i < causes.length; i++)
        for (let j = causes.length - 1; j > i; j--)
            if (!causes[j].change && causes[j].what === causes[i].what) {
                const [cause] = causes.splice(j, 1);
                causes[i].because = `${causes[i].because} ${cause.because}`.slice(0, 400);
            }
    const evidence = [];
    const films = [];
    const pick = most.slice(0, 1).concat(worst.filter((w, i) => i % 5 === 2 && w !== most[0])).slice(0, 5).sort((x, y) => x.t - y.t);
    const sheets = { title: "Both clips over each other. Blue: only in the reference. Orange: only in the current one. Violet: it differs, and which one stands out is not clear.", frames: [] };
    for (const w of pick) {
        const [p, q] = [await one(ref, w.t + r.span.from), await one(cur, back(w.t))];
        const o = await sameSize(p, q);
        const id = await saveEvidence(ctx.outDir, `video-compare-${sheets.frames.length + 1}`, await sheet([{ label: `Reference ${say(p.t)}`, picture: p }, { label: `Current ${say(q.t)}`, picture: q }, { label: `Difference: ${pct(w.share)} of the px`, picture: ghost(p, o, film?.ground) }, { label: "Half of each", picture: blend(p, o) }], 2, 420));
        sheets.frames.push({ label: `${say(p.t)} and ${say(q.t)}${w === most[0] ? " (differs most)" : ""}`, evidence: id });
        if (w === most[0])
            sheets.start = sheets.frames.length - 1;
        evidence.push(id);
    }
    if (sheets.start)
        evidence.unshift(...evidence.splice(sheets.start, 1));
    if (sheets.frames.length)
        films.push(sheets);
    const ways = pairs.filter((p) => p.c);
    if (ways.length)
        evidence.splice(1, 0, await saveEvidence(ctx.outDir, "video-paths", await wayPicture(await one(ref, r.span.from), ways.flatMap((p) => [{ label: `${p.id}, reference`, color: "#0072e6", points: p.r.path.path }, { label: `${p.id}, current`, color: "#eb7800", points: p.c.path.path }]), "Ways. Dots are evenly spaced in time.")));
    for (const [name, s] of [["reference", r], ["current clip", c]])
        if (s.readTo !== undefined)
            unknown("range", `The ${name} was read up to ${say(s.readTo)} only. What comes after that was not compared. Give a shorter range.`);
    // As bright as the other is no match: two different pictures can be. Neither is a match a picture that only looks alike.
    const measured = checks.some((x) => x.verdict !== "unknown" && x.id !== "brightness" && !(x.id === "picture" && x.verdict === "pass" && !film?.same));
    const judged = checks.length ? verdictOf(checks) : "unknown";
    const verdict = judged === "pass" && !measured ? "unknown" : judged;
    if (!measured)
        missing.push("Something that can be measured in both: a box around the same thing (things), or a region with an effect (effects).");
    let loop;
    if (spec.loop)
        loop = await trackLoop(ctx.outDir, loopKey([ref.sha, spec.reference.range, spec.things?.map((t) => [t.id, t.reference]), spec.align, spec.effects && { region: spec.effects.region?.reference, plate: spec.effects.plate?.reference }, spec.camera, spec.ignore, spec.tolerance]), { sha: cur.sha, verdict, marks: measured ? marks : {} });
    const failed = checks.filter((x) => x.verdict === "fail").length;
    const unsure = checks.filter((x) => x.verdict === "unknown").length;
    const lookOnly = film && unsure === 1 && checks.some((x) => x.id === "picture" && x.verdict === "unknown");
    const followed = checks.some((x) => x.verdict === "pass" && /-(duration|way|speed)$/.test(x.id) && !/^(change|effect)-/.test(x.id));
    const blind = film && finest ? ` A difference under about ${Math.max(3, Math.ceil(SEEN_CELLS * finest))} px${film.level > GRAINY ? ", or a faint one in this grain," : ""} would not be seen.` : "";
    const headline = verdict === "pass" ? `The current clip matches the reference in ${checks.length === 1 ? "the one thing that was" : `all ${checks.length} things that were`} compared.${film ? blind : " How it looks was not compared."}`
        : failed ? `${failed} of ${checks.length} compared things ${failed === 1 ? "differs" : "differ"}${unsure ? ` and ${unsure} could not be judged` : ""}.`
            : !measured && !(lookOnly && film.ca && film.cb) ? "Only the brightness could be compared, and that says nothing about what is in the picture."
                : lookOnly ? (followed ? `The movement fits, but the look does not: ${shareOf(film)} of the px differ ${film.rests ? "also when nothing moves" : "at the start and at the end"}.` : `The pictures differ ${film.rests ? "also when nothing moves" : "from the first to the last moment"}, and no movement was compared.`)
                    : unsure && checks.some((x) => x.id === "picture" && x.verdict === "unknown") ? `The pictures differ ${film?.rests ? "also when nothing moves" : "from the first to the last moment"}${unsure > 1 ? `, and ${unsure - 1} of ${checks.length} things could not be judged` : ""}.`
                        : checks.length ? `Nothing was found to differ, but ${unsure} of ${checks.length} things could not be judged.` : "There was nothing to compare.";
    return {
        verdict, headline, checks, causes, missing, evidence, notes, films,
        data: { ...(loop ? { loop } : {}), offsetMs: raw ?? null, usedOffsetMs: round3(offset), ...(stretch !== 1 ? { stretch: round3(stretch) } : {}), toleranceMs: round3(timeMs), reference: sideData(r), current: sideData(c), frames: worst.map((w) => ({ t: Math.round(w.t), share: round3(w.share) })) },
    };
}
const word = (k) => k.replace("-", " ");
const ends = (s, sure) => [...s.ways.flatMap((w) => movesOf(w).map((m) => (sure ? (certain(m) ?? m) : m).endMs)), ...(s.effects?.effects.map((e) => e.endMs) ?? []), ...s.a.events.filter((e) => e.type !== "static" && !(e.type === "motion" && s.ways.length)).map((e) => e.endMs)].map((t) => t - (s.first?.t ?? s.span.from));
const sideData = (s) => ({ name: s.src.name, sha: s.src.sha, size: [s.src.width, s.src.height], durationMs: round3(s.src.durationMs), firstChangeMs: s.first?.t ?? null, things: s.ways.map((w) => ({ id: w.id, mode: w.mode, box: w.box, at: w.at, ...w.path })), ...(s.effects ? { effects: s.effects.effects } : {}), ...(s.camera ? { camera: s.camera } : {}), events: s.a.events });
async function one(src, t) {
    for await (const p of src.grab([t], { width: Math.min(src.width, 640), exact: true }))
        return p;
    throw new Error("no picture");
}
/** Mean colour of the middle of a thing. */
async function tint(src, at) {
    // The edges of a small thing are only known to about a px of the picture in which it was followed. What is around it must not count.
    const px = Math.max(1, src.width / TRACK_WIDTH);
    const [bw, bh] = [at.width, at.height].map((v) => Math.max(0.3 * v, Math.min(0.8 * v, v - 3 * px)));
    const x = Math.round(Math.max(0, Math.min(src.width - 2, at.x - bw / 2)));
    const y = Math.round(Math.max(0, Math.min(src.height - 2, at.y - bh / 2)));
    const crop = { x, y, width: Math.round(Math.max(2, Math.min(src.width - x, bw))), height: Math.round(Math.max(2, Math.min(src.height - y, bh))) };
    for await (const p of src.grab([at.t], { width: Math.max(2, Math.min(80, Math.round(crop.width))), crop, exact: true })) {
        return meanOf(p, { x: 0, y: 0, width: p.width, height: p.height });
    }
    return [0, 0, 0];
}
function meanOf(p, b) {
    const s = [0, 0, 0, 0];
    for (let y = Math.max(0, Math.round(b.y)); y < Math.min(p.height, b.y + b.height); y++)
        for (let x = Math.max(0, Math.round(b.x)); x < Math.min(p.width, b.x + b.width); x++) {
            const i = (y * p.width + x) * 4;
            for (let c = 0; c < 3; c++)
                s[c] += p.data[i + c];
            s[3]++;
        }
    return [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
}
const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
function luma(p) {
    let s = 0;
    for (let i = 0; i < p.data.length; i += 4)
        s += 0.299 * p.data[i] + 0.587 * p.data[i + 1] + 0.114 * p.data[i + 2];
    return s / (p.data.length / 4) / 255;
}
function blank(a, b, box, width) {
    const k = a.width / width;
    for (let y = Math.floor(box.y * k); y < Math.min(a.height, Math.ceil((box.y + box.height) * k)); y++)
        for (let x = Math.floor(box.x * k); x < Math.min(a.width, Math.ceil((box.x + box.width) * k)); x++)
            for (let c = 0; c < 3; c++)
                a.data[(y * a.width + x) * 4 + c] = b.data[(y * a.width + x) * 4 + c] = 0;
}
/** Degrees between the hues of two colours. Without a hue on one side the gap says nothing, so it is 0. */
function hueGap(a, b) {
    const hue = (s) => {
        const [r, g, x] = [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
        const [hi, lo] = [Math.max(r, g, x), Math.min(r, g, x)];
        if (hi - lo < 30)
            return undefined;
        return (60 * (hi === r ? (g - x) / (hi - lo) : hi === g ? 2 + (x - r) / (hi - lo) : 4 + (r - g) / (hi - lo)) + 360) % 360;
    };
    const [p, q] = [hue(a), hue(b)];
    if (p === undefined && q === undefined)
        return 0;
    if (p === undefined || q === undefined)
        return 60;
    return Math.abs(((q - p + 540) % 360) - 180);
}
