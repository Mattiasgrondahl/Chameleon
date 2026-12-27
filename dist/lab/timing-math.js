// What a list of times says, and what it does not. No browser and no clock in here, so all of it can be
// tested with fixed numbers.
export function median(values) {
    if (!values.length || !values.every(Number.isFinite))
        return undefined;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : sorted[middle - 1] / 2 + sorted[middle] / 2;
}
/** The middle one of the paired differences. Undefined without pairs, or when one is not a time. */
export function timingDelta(pairs) {
    if (!pairs.every((p) => [p.controlMs, p.candidateMs].every((v) => Number.isFinite(v) && v >= 0)))
        return undefined;
    return median(pairs.map((p) => p.candidateMs - p.controlMs));
}
/** The value a share of the way through a sorted list, between two values where it falls there. */
function at(sorted, share) {
    const i = (sorted.length - 1) * share;
    const lo = sorted[Math.floor(i)];
    return lo + (sorted[Math.ceil(i)] - lo) * (i - Math.floor(i));
}
export function spreadOf(values) {
    const mid = median(values);
    if (mid === undefined)
        return undefined;
    const sorted = [...values].sort((a, b) => a - b);
    const [low, high] = [at(sorted, 0.25), at(sorted, 0.75)];
    return { n: values.length, median: mid, low, high, spread: high - low };
}
/** The clock stops at an animation frame, so times come in steps of one frame. Less than that cannot be told apart. */
export const FRAME_MS = 1000 / 60;
/** With fewer than this, all pairs can easily point the same way by chance. */
export const LEAST = 5;
/** Share of the pairs that have to point the same way. */
const AGREE = 0.85;
/**
 * Whether the candidate took longer. Undecided is a normal answer: the difference has to be larger than
 * one frame, larger than how much the pairs disagree, and nearly all pairs have to show it.
 */
export function decide(pairs, sameSetup = true) {
    const n = pairs.length;
    const deltaMs = timingDelta(pairs);
    if (deltaMs === undefined)
        return { word: "undecided", pairs: n, why: n ? "one of the times is not a number" : "there is no pair of runs to compare" };
    const noiseMs = Math.max(FRAME_MS, spreadOf(pairs.map((p) => p.candidateMs - p.controlMs)).spread);
    const agree = pairs.filter((p) => (p.candidateMs - p.controlMs) * deltaMs > 0).length;
    const found = { pairs: n, deltaMs, noiseMs, agree };
    if (!sameSetup)
        return { word: "undecided", ...found, why: "the runs were not all made in the same browser" };
    if (n < LEAST)
        return { word: "undecided", ...found, why: `${n} ${n === 1 ? "pair is" : "pairs are"} too few to tell a difference from chance, ${LEAST} are needed` };
    if (Math.abs(deltaMs) <= noiseMs)
        return { word: "undecided", ...found, why: "the difference is not larger than the noise" };
    if (agree < Math.ceil(n * AGREE))
        return { word: "undecided", ...found, why: `only ${agree} of ${n} pairs point the same way` };
    return { word: deltaMs > 0 ? "slower" : "faster", ...found };
}
/** Whether the times go one way from run to run: every later run lies on one side of every earlier one, by more than a frame. */
export function trendOf(times) {
    if (times.length < LEAST)
        return undefined;
    const half = Math.floor(times.length / 2);
    const [early, middle, late] = [times.slice(0, half), times.slice(half, -half), times.slice(-half)];
    const above = (a, b) => Math.min(...a) - Math.max(...b) > FRAME_MS && middle.every((v) => v > Math.max(...b) && v < Math.min(...a));
    return above(late, early) ? "rising" : above(early, late) ? "falling" : undefined;
}
/**
 * Whether times stay within a limit. The middle half of the runs has to lie on one side of it. When the
 * times walk away from that side, a few runs more would say something else, so it is unknown.
 */
export function within(times, mostMs) {
    const s = spreadOf(times);
    if (!s || s.n < LEAST)
        return "unknown";
    const trend = trendOf(times);
    if (s.high <= mostMs)
        return trend === "rising" && Math.max(...times) > mostMs ? "unknown" : "pass";
    return s.low <= mostMs || (trend === "falling" && Math.min(...times) <= mostMs) ? "unknown" : "fail";
}
