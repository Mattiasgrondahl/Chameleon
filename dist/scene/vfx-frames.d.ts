import type { Rect } from "../types.js";
import { type Blob, type Mask, type Raster } from "./common.js";
/** What one frame shows. Lengths in px of the reference picture, light as linear light (0 to 1). */
export interface Shot {
    /** ms after the event, or on the clock of the clip when there is none. */
    t: number;
    lost: boolean;
    active: boolean;
    /** px that show the effect. */
    area: number;
    /** The same for px at least half as strong as the strongest ones: it stays when only the brightness changes. */
    core: number;
    coreReach: number;
    /** Half its strength is hardly above the noise level, so its soft edge cannot be seen. */
    faint: boolean;
    /** Per active px: the change of light, or the opacity in an alpha pass. */
    level: number;
    /** Alpha pass: how bright the effect itself is, whatever its opacity. */
    glow: number;
    /** Sums over the picture, kept apart: added light, taken light, and change of colour. */
    light: number;
    dark: number;
    colour: number;
    lightArea: number;
    darkArea: number;
    vec: [number, number, number];
    /** Distance from the emitter (or from the middle) within which 10, 50 and 90 percent of the px lie. */
    r10: number;
    r50: number;
    r90: number;
    /** The 90 percent distance from the effect's own middle, and the scatter of all distances. */
    own: number;
    scatter: number;
    cx: number;
    cy: number;
    /** Main direction in degrees: 0 is right, 90 is up. And the narrowest angle that holds 80 percent. */
    angle: number;
    arc: number;
    /** 0: all around, 1: all in one direction. */
    focus: number;
    /** How the px spread over 36 directions around the effect's own middle. It tells one random burst from another. */
    fan: number[];
    /** Light of the clean plate in GRID x GRID cells of the region, and the cells the effect reaches (x0, y0, x1, y1). */
    behind?: Float32Array;
    cells: [number, number, number, number];
    bounds?: Rect;
    /** It touches the edge of the picture or region: its size is only a lower bound. */
    clipped: boolean;
    /** Connected groups of px. Overlapping particles are one group. */
    pieces: number;
    /** Root mean square of their areas, px. */
    pieceSize: number;
    /** The largest of them, at most 12. */
    parts: Blob[];
    /** For red, green and blue: how far its light sits from the middle of all light, x and y. */
    tint: number[];
    /** Share of the GRID x GRID cells of the region in which it changes more than a few px. */
    cover: number;
}
export declare const EMPTY: Omit<Shot, "t">;
/** Connected groups of set px (sides and corners), largest first, joined from the stretches of each row. */
export declare function groupsOf(m: Mask, box: Rect): Blob[];
/** Does the background differ where either side shows the effect? An effect in front of something white is hardly seen. */
export declare function otherBackdrop(a: Shot, b: Shot): boolean;
/** `leave`: px that do not count (1), because something else stands there. */
export declare function measureFrame(r: Raster, plate: Raster | undefined, o: {
    region: Rect;
    level: number;
    emitter?: {
        x: number;
        y: number;
    };
    scale?: number;
    leave?: Uint8Array;
}): {
    shot: Omit<Shot, "t">;
    mask: Mask;
};
/** The level from which a change is more than noise, read from a frame that should show no effect. */
export declare function noiseLevel(raster: Raster, plate: Raster, box: Rect): number;
export declare const hollow: (s: Shot) => boolean;
/** Single sparks at one distance are no ring. */
export declare const isRing: (list: readonly Shot[]) => boolean;
/** Most of it goes one way. A few sparks all around leave a gap somewhere as well, so the gap alone says nothing. */
export declare const isDirected: (list: readonly Shot[]) => boolean;
export declare const thickness: (s: Shot) => number;
