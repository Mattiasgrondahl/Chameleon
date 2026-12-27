import { type CaptureSession } from "../capture.js";
import { type RawImage } from "../compare.js";
import { type CheckContext } from "../checks/page.js";
import { type Verdict } from "../checks/verdict.js";
import type { Rect } from "../types.js";
import { type Behaviour, type Component, type Field } from "./spec.js";
import { type Seen } from "./survey.js";
/** A chosen field and the value it gets. */
export interface Paint {
    field: Field;
    value: string | number;
}
export interface Shot extends Seen {
    width: number;
    /** "base", or the id of the behaviour that led here. */
    state: string;
    /** The window as a picture, with the redacted parts already painted over. */
    image: RawImage;
    /** The state could not be reached. Nothing else of this shot can be trusted then. */
    stop?: string;
    behaviour?: {
        verdict: Verdict;
        detail: string;
    };
    /** Chosen fields whose value was not in effect at the end, although it was set again. */
    lost: Field[];
    /** The page replaced the element while the steps ran, so the values were set a second time. */
    again: boolean;
    /** Reasons not to trust how the page was drawn (a missing font, a failed file). */
    unclean: string[];
    notes: string[];
    browser: string;
    /** The rest of a part that is longer than the window, or scrolls inside: one picture for each screenful. */
    further: {
        image: RawImage;
        seen: Seen;
    }[];
    /** There are more screenfuls than were looked at. */
    notAll: boolean;
    /** After this check the part is closed or gone, on a page that was reached as it should be. */
    away?: true;
    /** Looks that agreed took the place of one that was drawn a little differently. */
    voted?: true;
}
export declare const WITHOUT = "Compared without what did not load and does not decide how the page is drawn:";
/** The page keeps asking its server for something. Fine, as long as it looks the same twice. */
export declare const BUSY = "The page keeps loading data, so it was looked at some seconds after it had loaded.";
interface Before {
    value: string;
    priority: string;
}
export declare const paintOn: (s: CaptureSession, target: string, paint: readonly Paint[]) => Promise<Before[]>;
/** Remembers private fields, in the page and in the pages embedded in it. */
export declare function watch(s: CaptureSession): Promise<void>;
/** Run one listed behaviour on the open page and say whether it still works. */
export declare function behave(s: CaptureSession, c: Component, b: Behaviour): Promise<{
    verdict: Verdict;
    detail: string;
}>;
export interface Ask {
    width: number;
    check?: Behaviour;
    paint?: readonly Paint[];
    /** Fields that have a value of their own in this state today; the paint is taken off before looking. */
    drop?: ReadonlySet<Field>;
    /** Also look at what of the part lies outside the window; after a check, when its steps changed the layout. */
    further?: boolean;
}
/** Open the page fresh, bring it into one state and look. The context is thrown away afterwards. */
export declare function observe(ctx: CheckContext, c: Component, url: string, ask: Ask): Promise<Shot>;
/** Runs jobs a few at a time and stops starting new ones after `ms`. */
export declare function pool(size: number, ms: number): <T>(job: () => Promise<T>) => Promise<T>;
export declare class OutOfTime extends Error {
}
export declare const grow: (b: Rect, by: number) => Rect;
/** Pixels that differ between two pictures of one window, outside the boxes to skip. */
export declare function changedPixels(a: RawImage, b: RawImage, skip: readonly Rect[], only?: Rect): {
    count: number;
    box?: Rect;
    most?: number;
};
/** One picture and what is on it. */
export type Look = Seen & {
    image: RawImage;
};
/** The value is right and the picture agrees with it, as far as so pale a difference can tell. */
export declare const FAINT = "the part has almost the colour of what is around it";
/**
 * Whether a new value can be seen: the computed value alone can be right on a part that something
 * covers. True or false when the picture tells; a reason when it cannot.
 */
export declare function canBeSeen(field: Field, from: string | number, to: string | number, was: Look, is: Look): true | string;
/** Whether a colour is really on the part in a picture. True when none of the part can be judged. */
export declare function colourShows(s: Look, hex: string): boolean;
export declare const crop: (img: RawImage, box: Rect) => Promise<{
    png: Buffer;
    box: Rect;
} | undefined>;
export declare const whole: (img: RawImage) => Promise<Buffer>;
/** A look can only be kept or judged when the page was drawn as it should be. */
export declare function assertClean(s: Shot): void;
export {};
