/** Tuning constants of the element analysis. */
export declare const MATCH = 0.8;
export declare const STRONG = 0.92;
export declare const MAX_SEARCHES = 200;
export declare const MAX_SAMPLES = 2000;
export declare const COARSE_SAMPLES = 400;
/** Coarse candidates refined at full sampling. */
export declare const SHORTLIST = 6;
/** Radius of the one-off wide search used to discover a shared large displacement. */
export declare const WIDE_RADIUS = 160;
export declare const DEFAULT_TIME_BUDGET_MS = 20000;
/** Surroundings (px) included when matching or classifying a flat, single-colour element. */
export declare const FLAT_PAD = 4;
/**
 * Coarse scale steps for font-size search; the best one is refined in 0.01 steps. The match peak
 * of small text is narrow, so the steps are at most 0.04 apart (0.08 left 22px to 28px unfound).
 */
export declare const SCALES: number[];
