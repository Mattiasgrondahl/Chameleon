import type { CaptureSession } from "../capture.js";
import type { Rect } from "../types.js";
import type { Field, FieldValues } from "./spec.js";
import type { Identity } from "./store.js";
/** Names of the compared values, in the order they are read. */
export declare const TRAITS: readonly ["color", "background-color", "background-image", "background-clip", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "border-top", "border-right", "border-bottom", "border-left", "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius", "outline", "box-shadow", "text-shadow", "opacity", "visibility", "display", "position", "z-index", "transform", "filter", "pointer-events", "cursor", "clip-path", "overflow", "padding", "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "text-align", "text-decoration", "text-transform", "fill", "stroke", "::before", "::after", "::placeholder", "list-style", "background-position", "background-size", "background-repeat", "word-spacing", "text-indent", "text-stroke", "object-fit", "accent-color", "animation"];
export type Trait = (typeof TRAITS)[number];
/** One element: where it is in the tree, its box, its looks and its content (hashed). */
export interface Row {
    /** Child numbers from the body down. Weak on its own, exact between two loads of one page. */
    p: string;
    tag: string;
    /** For messages. */
    label: string;
    box: [number, number, number, number];
    shown: boolean;
    /** Index into Survey.styles. */
    style: number;
    content: string;
    /** The same without ids and hidden values, which some pages make up anew on every load. */
    loose?: string;
    /** Cut off at the side and at the bottom, for a box that hides its overflow and does not scroll. */
    cut?: [number, number];
}
export interface Survey {
    rows: Row[];
    styles: string[][];
    truncated: boolean;
    /** How far the page reaches past the window, CSS px. */
    overflowX: number;
    /** Path of the target, and of each keep selector (undefined: not exactly one element). */
    target?: string;
    matches: number;
    keep: (string | undefined)[];
    mayInherit: string[];
    /** Paths of the parts that are not compared. */
    ignore: string[];
    /** Path of the element with the keyboard focus. */
    focus?: string;
}
export interface Contrast {
    p: string;
    label: string;
    what: "text" | "placeholder" | "focus ring" | "edge" | "fill" | "inside" | "icon";
    /** 24 px and more, or 18.66 px and bold. */
    large?: true;
    /** Undefined when a picture or gradient lies behind it. */
    ratio?: number;
    /** It lies on a solid gradient of the part's own: another ground behind that does not reach it. */
    own?: true;
    /** A button or link with words or an icon on it. */
    says?: true;
}
/** A box of text, an icon, a picture or a field. */
export interface Mark {
    p: string;
    label: string;
    /** What can be seen of it: cut to the boxes that hide what reaches past their edges. */
    box: Rect;
    kind: "text" | "icon" | "photo" | "field" | "drawing";
    /** Which box of its element it is, and how many there are. */
    n: number;
    of: number;
    /** It is cut off, scrolled away or under something else: its place shows other things. */
    covered?: true;
    /** Generated content beside other content: only the box of both is known. */
    rough?: true;
}
/** The target as it is now. */
export interface Target {
    fields: FieldValues;
    /** The computed colours and radii, readable or not, to compare with later. */
    identity: Omit<Identity, "name"> & {
        name: string;
    };
    box: Rect;
    /** How far shadow and outline reach past the box. */
    reach: number;
    /** Whether it hides what reaches past its edges. */
    clips: boolean;
    shown: boolean;
    /** Boxes of text and controls inside, for the corner test. `own`: on a colour or picture that goes with it. */
    inner: {
        label: string;
        box: Rect;
        own?: true;
    }[];
    /** Classes of the part that other parts use too: a rule for the class would change those as well. */
    shares: {
        name: string;
        with: string[];
    }[];
    contrast: Contrast[];
    /** Boxes of text, icons and pictures on or over the part, wherever they are in the tree. */
    marks: Mark[];
    /** Width of the widest border side. */
    border: number;
    /** Its background fills the window around it as well: the body of a page that has none on html. */
    canvas?: true;
    /** Why its colours are not seen as they are set. */
    faded?: string;
}
export interface Seen {
    survey: Survey;
    target?: Target;
    redact: Rect[];
    /** Boxes of the parts that are not compared. */
    ignore: Rect[];
    /** Parts painted over without being listed: private fields and texts that repeat what is in them. */
    covered: string[];
    /** Redaction selectors that match nothing. */
    unmatched: string[];
    /** Boxes of embedded frames. */
    frames: Rect[];
}
/** An id, a class or a tag name of the page as it may be told. */
export declare const pageName: (v: string) => string;
export interface SurveyArgs {
    target: string;
    keep: readonly string[];
    mayInherit: readonly string[];
    redact: readonly string[];
    ignore: readonly string[];
    /** The redacted parts were hidden while the picture was taken. */
    hidden: boolean;
}
/** Survey the page as it is. Content leaves the page only as hashes; addresses in styles as well. */
export declare function takeSurvey(s: CaptureSession, a: SurveyArgs): Promise<Seen>;
export interface Difference {
    p: string;
    label: string;
    /** Undefined for a change of place, size, content or structure. */
    trait?: Trait;
    detail: string;
}
export interface CompareOptions {
    /** Traits of the target that are meant to change. */
    allowed: ReadonlySet<string>;
    /** The target's text colour is one of them, so the parts in mayInherit may follow. */
    textColour: boolean;
}
/** Whether a plan with these styles was made before animations were read. */
export declare const withoutMotion: (s: Survey) => boolean;
/**
 * Two readings of today's page. Where only an id or a hidden value differs, the page makes it up on
 * every load: from then on that element is compared without it. The same for how long an animation runs
 * or waits, which some pages draw by lot. Everything else stays exact.
 */
export declare function settle(one: Survey, two: Survey): void;
/** What later comparisons need of a survey. */
export declare const slim: (s: Survey) => Survey;
/** Everything that differs from `was` to `is`, apart from what is meant to. */
export declare function differences(was: Survey, is: Survey, o: CompareOptions): Difference[];
export declare const isInside: (p: string, root: string | undefined) => boolean;
/**
 * Text, placeholders, focus rings and controls that became hard to see. `softer`: small text that is
 * still above 3 but fell under 4.5, the least WCAG AA asks for. `unchanged` tells from the picture
 * whether something is as clear as it was: on a gradient, and where the styles name the wrong ground
 * (text laid over a picture that is not around it in the tree).
 */
export declare function harderToSee(was: readonly Contrast[], is: readonly Contrast[], unchanged?: (c: Contrast) => boolean): {
    worse: string[];
    unsure: string[];
    softer: string[];
};
/** Words, controls or icons that a rounder corner leaves outside the shape of a part that hides nothing. */
export declare function outsideCorners(t: Pick<Target, "box" | "clips" | "inner">, radii: Partial<Record<Field, number>>, was: Partial<Record<Field, number>>): string[];
/** Text, controls, icons or dots that a rounder corner cuts into. Only a box that hides its overflow does that. */
export declare function clippedByCorners(t: Pick<Target, "box" | "clips" | "inner">, radii: Partial<Record<Field, number>>, was: Partial<Record<Field, number>>): string[];
