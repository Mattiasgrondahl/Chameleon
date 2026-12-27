import { z } from "zod";
import type { CheckContext } from "../checks/page.js";
import type { DomElement, Rect } from "../types.js";
import type { Conditions } from "./experiment.js";
export type Relation = "contains" | "could affect" | "moved in this trial";
export interface Link {
    from: string;
    to: string;
    kind: Relation;
    why: string;
}
declare const whereSchema: z.ZodObject<{
    selector: z.ZodOptional<z.ZodString>;
    check: z.ZodOptional<z.ZodString>;
    width: z.ZodOptional<z.ZodNumber>;
    height: z.ZodOptional<z.ZodNumber>;
    state: z.ZodOptional<z.ZodString>;
    scenario: z.ZodOptional<z.ZodEnum<{
        "empty-list": "empty-list";
        "large-text": "large-text";
        loading: "loading";
        localized: "localized";
        "long-label": "long-label";
        "many-items": "many-items";
        "missing-images": "missing-images";
        normal: "normal";
        "one-item": "one-item";
        rtl: "rtl";
        "unbroken-label": "unbroken-label";
    }>>;
    css: z.ZodOptional<z.ZodArray<z.ZodObject<{
        selector: z.ZodString;
        property: z.ZodString;
        value: z.ZodString;
    }, z.core.$strict>>>;
}, z.core.$strip>;
export type Where = z.output<typeof whereSchema>;
/** What a run kept about one finding. It is read from a file, so it is checked like any input. */
export declare const whereOf: (v: unknown) => Where;
/** Only the conditions, for looking at the same place with another change. */
export declare function conditionsOf(v: unknown): Conditions | undefined;
/** Whether an address is the page a run was about. A run keeps no query and no sign-in of a server address. */
export declare function sameAddress(ctx: CheckContext, url: string, kept: unknown): boolean;
export declare const WINDOW = "the window";
export declare const boxIn: (e: DomElement) => Rect;
export declare const roomIn: (e: DomElement) => number;
/** What the computed layout does not tell about an element. */
export interface Fact {
    /** Which axes it cuts off: overflow-x: clip leaves the other one open. */
    cuts?: {
        x: boolean;
        y: boolean;
    };
    /** As it was written: a percentage is no longer one in the computed layout. */
    width: string;
    /** Custom properties that decide a value of it, tried on the open page. */
    vars: {
        name: string;
        property: string;
    }[];
    /** For an absolute or fixed box: what it is placed against. That is often not its parent. */
    against?: string;
    /** The box whose width a container query for it asks about. */
    container?: string;
    /** Pixels on the screen for one CSS pixel. 0: turned or stretched, so one number does not say it. */
    scale: number;
}
export declare const pathOf: (elements: readonly DomElement[], e: DomElement) => DomElement[];
/** What one parent does to what is in it, in a few words. */
export declare function doesTo(e: DomElement): string;
/** All relations around one element that the layout tells, without trying anything. */
export declare function linksAround(elements: readonly DomElement[], subject: DomElement, facts: ReadonlyMap<string, Fact>): Link[];
/** What leads to `root` (or away from it), nearest first. Each one is visited once, so a circle ends. */
export declare function walk(links: readonly Link[], root: string, way: "into" | "from", kind?: Relation, most?: number): {
    direct: Link[];
    indirect: string[];
    left: number;
};
export interface Move {
    selector: string;
    tag: string;
    parent?: string;
    dx: number;
    dy: number;
    dw: number;
    dh: number; /** Against its parent: what is left when the parent moved too. */
    rx: number;
    ry: number;
    gone?: "gone" | "came";
}
/** What changed place or size between two looks. Elements are matched by their selector, never by their looks. */
export declare function movesOf(before: readonly DomElement[], after: readonly DomElement[]): {
    moved: Move[];
    rode: string[];
};
export interface Group {
    name: string;
    members: string[];
    text: string;
}
/** Neighbours that changed in the same way are one group. */
export declare function groupMoves(moved: readonly Move[]): Group[];
/** What a row or grid did with room it lost or won. Said only when the measured numbers add up. */
export declare function sharing(before: readonly DomElement[], after: readonly DomElement[]): string[];
export interface Own {
    selector: string;
    text: string;
}
/** One of several alike that is off by itself: its parent and its neighbours do not explain that. */
export declare function ownFaults(elements: readonly DomElement[], parents: ReadonlySet<number>): Own[];
export declare const sameBoxes: (a: DomElement, b?: DomElement) => boolean;
export interface Entry {
    title: string;
    text: string;
}
export interface MapPicture {
    path: Entry[];
    subject: Entry;
    could: Entry[];
    tried?: Entry;
    moved: Entry[];
    stayed: string[];
}
/** The map as a picture: what holds the element in the middle, what could affect it on the left, what moved on the right. */
export declare function drawMap(m: MapPicture): Promise<Buffer>;
export {};
