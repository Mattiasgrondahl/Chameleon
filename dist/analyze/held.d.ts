import type { Ctx } from "./context.js";
/**
 * Switches and bars: a small box that is in the same place in another colour, with a knob or a filled
 * part on it that may be elsewhere. Measured by what lies on them they would seem narrower, or moved
 * to the next row, where the same switch is in the other state. They are told by their outline.
 */
export declare function heldFills(ctx: Ctx): void;
/**
 * Text of a card is matched with the bar in it. When only that bar differs, and is told, the text of
 * the card and the corners of the bar are not findings of their own.
 */
export declare function dropHeldEffects(ctx: Ctx): void;
