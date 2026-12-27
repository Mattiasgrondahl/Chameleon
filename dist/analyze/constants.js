/** Tuning constants of the element analysis. */
export const MATCH = 0.8;
export const STRONG = 0.92;
export const MAX_SEARCHES = 200;
export const MAX_SAMPLES = 2000;
export const COARSE_SAMPLES = 400;
/** Coarse candidates refined at full sampling. */
export const SHORTLIST = 6;
/** Radius of the one-off wide search used to discover a shared large displacement. */
export const WIDE_RADIUS = 160;
export const DEFAULT_TIME_BUDGET_MS = 20_000;
/** Surroundings (px) included when matching or classifying a flat, single-colour element. */
export const FLAT_PAD = 4;
/**
 * Coarse scale steps for font-size search; the best one is refined in 0.01 steps. The match peak
 * of small text is narrow, so the steps are at most 0.04 apart (0.08 left 22px to 28px unfound).
 */
export const SCALES = [
    0.67, 0.7, 0.73, 0.76, 0.79, 0.82, 0.85, 0.88, 0.91, 0.94, 1.06, 1.1, 1.14, 1.18, 1.22, 1.26, 1.3, 1.34, 1.38,
    1.42, 1.46, 1.5,
];
