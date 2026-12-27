/** The result of required checks: one failure fails, anything not observed leaves it unknown. */
export function combineRequired(checks) {
    if (checks.includes("fail"))
        return "fail";
    if (!checks.length || checks.some((v) => v !== "pass"))
        return "unknown";
    return "pass";
}
/** The overall verdict of a list of checks. Failures and unknowns are both counted, so neither hides the other. */
export function summarizeChecks(checks) {
    const required = checks.filter((c) => !c.optional || c.verdict === "fail");
    return {
        verdict: combineRequired(required.map((c) => c.verdict)),
        failed: checks.filter((c) => c.verdict === "fail").length,
        unknown: checks.filter((c) => c.verdict === "unknown" || (c.verdict === "skipped" && !c.optional)).length,
        passed: checks.filter((c) => c.verdict === "pass").length,
    };
}
export const IDENTITY = { originX: 0, originY: 0, pixelsPerUnit: 1 };
function assertMapping(m) {
    if (![m.originX, m.originY, m.pixelsPerUnit].every(Number.isFinite) || m.pixelsPerUnit <= 0)
        throw new RangeError("Invalid origin or scale.");
}
function assertBox(b) {
    if (![b.x, b.y, b.width, b.height].every(Number.isFinite) || b.width <= 0 || b.height <= 0)
        throw new RangeError("Invalid box.");
}
/** A raster box in logical units. Fractions are kept. */
export function toLogical(b, m) {
    assertBox(b);
    assertMapping(m);
    const s = m.pixelsPerUnit;
    return { x: (b.x - m.originX) / s, y: (b.y - m.originY) / s, width: b.width / s, height: b.height / s };
}
/** A logical box in raster pixels. Fractions are kept: round once, at the crop (rasterCrop). */
export function toRaster(b, m) {
    assertBox(b);
    assertMapping(m);
    const s = m.pixelsPerUnit;
    return { x: b.x * s + m.originX, y: b.y * s + m.originY, width: b.width * s, height: b.height * s };
}
/** The whole pixels a box touches, clipped to the image. Undefined when it lies outside. */
export function rasterCrop(b, image) {
    // A fraction that is only floating-point noise must not add a pixel.
    const eps = 1e-6;
    const x = Math.max(0, Math.floor(b.x + eps));
    const y = Math.max(0, Math.floor(b.y + eps));
    const r = Math.min(image.width, Math.ceil(b.x + b.width - eps));
    const t = Math.min(image.height, Math.ceil(b.y + b.height - eps));
    return r > x && t > y ? { x, y, width: r - x, height: t - y } : undefined;
}
export const right = (b) => b.x + b.width;
export const bottom = (b) => b.y + b.height;
export const area = (b) => b.width * b.height;
/** At most two decimals. */
export const round2 = (n) => Math.round(n * 100) / 100;
/** Largest distance between matching edges of two boxes. */
export function edgeError(a, b) {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(right(a) - right(b)), Math.abs(bottom(a) - bottom(b)));
}
/** Intersection over union. */
export function iou(a, b) {
    const w = Math.min(right(a), right(b)) - Math.max(a.x, b.x);
    const h = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);
    if (w <= 0 || h <= 0)
        return 0;
    return (w * h) / (area(a) + area(b) - w * h);
}
/** True when `outer` holds `inner`, with a tolerance in pixels. */
export function contains(outer, inner, tol = 0) {
    return inner.x >= outer.x - tol && inner.y >= outer.y - tol && right(inner) <= right(outer) + tol && bottom(inner) <= bottom(outer) + tol;
}
export function unionOf(boxes) {
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    return { x, y, width: Math.max(...boxes.map(right)) - x, height: Math.max(...boxes.map(bottom)) - y };
}
