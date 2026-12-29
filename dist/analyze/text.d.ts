import type { DomElement, Rect } from "../types.js";
import type { Ctx } from "./context.js";
import type { RGB } from "./types.js";
/**
 * An unfound text leaf whose text is drawn at about the same place in the reference renders
 * differently there (font weight, line height, font family or letter-spacing) rather than being
 * missing or moved. Returns the change of line pitch of multi-line text (0 when it is the same or
 * cannot be read), the number of lines, how much more ink the reference has (1 = the same), and how
 * well the letters line up when both are drawn equally wide (letterMatch, 1 = the same); null when the reference has no text there.
 */
export declare function textRender(ctx: Ctx, el: DomElement, box: Rect): {
    lineDelta: number;
    lines: number;
    inkRatio: number;
    widthRatio: number;
    heightDelta: number;
    sameLetters: number;
} | null;
/**
 * Do two pieces of text hold the same letters? How much ink each column holds is compared after both
 * are stretched to one width, as a correlation: 1 is the same pattern, near 0 another. The same words
 * bolder or lighter score above 0.5, other words of the same length below 0.35 (measured on three
 * fonts, 36 changed wordings and 20 changed weights).
 */
export declare function letterMatch(cur: Buffer, ref: Buffer, w: number, bg: RGB, a: Rect, b: Rect): number;
/**
 * How well one short text lies on the other when both are drawn equally large: bolder letters cover
 * the lighter ones and reach little further. The worst stretch of about one letter counts.
 */
export declare function glyphsAgree(cur: Buffer, ref: Buffer, w: number, bg: RGB, a: Rect, b: Rect): number;
/** How well two drawings in one place correlate, tried up to a pixel apart in steps of half a pixel. */
export declare function drawnAlike(cur: Buffer, ref: Buffer, w: number, bg: RGB, r: Rect): number;
/**
 * Where the reference draws the element's own letters, at its own place or a few px off; null when it
 * does not. The ink of each picture is taken against its own background, so a fill that changed, came
 * or went says nothing about the text. Elements inside it are left out: their pixels are their own.
 */
export declare function textNearby(ctx: Ctx, el: DomElement, box: Rect): {
    dx: number;
    dy: number;
} | null;
/** Step 6: changed text, and textured elements that could not be found in the reference. */
export declare function reportText(ctx: Ctx): void;
