/**
 * Helpers shared by the development set (bench/develop.ts) and the validation set
 * (bench/validation.ts): page and scenario builders and the answer shorthand.
 */
import type { FindingCategory } from "../src/types.js";
import type { BenchPage } from "./pages.js";
import type { Answer, MistakeScenario, NoiseKind, Scenario } from "./scenarios.js";

const BASE = "*{box-sizing:border-box}body{margin:0;background:#f5f6f8;font-family:Arial,Helvetica,sans-serif;color:#1c2430}";

export const page = (id: string, css: string, body: string): BenchPage => ({ id, base: BASE, css, body, width: 1000, height: 700 });

export const A = (element: RegExp, category: FindingCategory | FindingCategory[], property?: RegExp): Answer => ({
  element,
  category: Array.isArray(category) ? category : [category],
  ...(property ? { property } : {}),
});

/**
 * A selector that ends at the given compound ("div.sheet"): the finding is on that element, not on
 * something inside it. The trailing position suffixes the capture adds are allowed.
 */
export const on = (...compounds: string[]): RegExp =>
  new RegExp(`(^|[ >])(${compounds.map((c) => c.replace(/[.]/g, "\\.")).join("|")})(:nth-of-type\\(\\d+\\))?( >> nth=\\d+)?$`);

export function mk(group: string, pageId: string, mistake: string, expect: Answer[], edit: { css?: string; body?: (b: string) => string }): MistakeScenario {
  return { type: "mistake", id: `${pageId}/${mistake}`, group, page: pageId, mistake, expect, ...edit };
}

/** Three noise variants per page: the same image, a JPEG export and a one-pixel shift. */
export function noiseFor(pages: Record<string, BenchPage>, group: string): Scenario[] {
  const kinds: [string, NoiseKind][] = [
    ["self", { kind: "self" }],
    ["jpeg80", { kind: "jpeg", quality: 80 }],
    ["img-shift1x", { kind: "img-shift", dx: 1, dy: 0 }],
  ];
  return Object.keys(pages).flatMap((id) => kinds.map(([name, noise]) => ({ type: "noise" as const, id: `${id}/${name}`, group, page: id, noise })));
}
