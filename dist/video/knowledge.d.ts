import type { Analysis } from "./timeline.js";
import { type Transcript } from "./transcript.js";
export declare const KINDS: readonly ["objective", "prerequisite", "software", "technique", "step", "parameter", "shortcut", "explanation", "mistake", "troubleshooting", "code", "limitation", "exercise", "verification"];
export type Kind = (typeof KINDS)[number];
export declare const BASES: readonly ["observed", "claimed", "inferred", "verified", "uncertain"];
export type KnownBy = (typeof BASES)[number];
export interface Item {
    id: string;
    kind: Kind;
    text: string;
    basis: KnownBy;
    /** Who wrote it down: the rules here, or the agent that watched. */
    by: "rule" | "agent";
    start?: number;
    end?: number;
    /** Pieces of the transcript it comes from. */
    from?: string[];
    scene?: string;
    frame?: string;
    /** For values: what was set, to how much. */
    name?: string;
    value?: string;
    /** For basis verified: the check that passed. */
    check?: string;
}
export interface Chapter {
    id: string;
    start?: number;
    end?: number;
    /** Commonest words in it. Not a title anybody gave. */
    terms: string[];
    scenes: string[];
    pieces: [string, string];
}
export declare const words: (text: string) => string[];
/** A sentence with a value is kept as the value. It can be a step of the work all the same. */
export declare const isStep: (text: string) => boolean;
interface Sentence {
    text: string;
    start?: number;
    end?: number;
    from: string[];
}
/** Automatic captions have no full stops. Counted by words, for a caption can be one word or ten. */
export declare function hasStops(t: Pick<Transcript, "segments">): boolean;
/** Whole sentences again: captions break them where the line was full. */
export declare function sentences(t: Pick<Transcript, "segments" | "timed">): Sentence[];
export declare function extract(t: Transcript, a?: Pick<Analysis, "scenes" | "frames">): {
    items: Item[];
    warnings: string[];
};
/** The text as the rules read it: spoken numbers in digits, and "two and a half" in one. */
export declare function digits(text: string): string;
export interface Value {
    name: string;
    value: string;
}
/** "Set the duration to 0.3 seconds": the first value of a sentence. */
export declare function valueIn(text: string): Value | undefined;
/** Parts of the talk: a new one where a scene changes or a pause is long, about one a minute. */
export declare function chapters(t: Transcript, a?: Pick<Analysis, "scenes">): Chapter[];
export interface Told {
    video: string;
    item: Item;
}
/** Same kind of unit, and not the same amount. */
export declare function otherAmount(a: string, b: string): boolean;
/** Are these two names for one setting? "Drawer width" and "drawer shadow" are not. */
export declare function oneThing(a: Item, b: Item): boolean;
interface Place {
    video: string;
    id: string;
    start?: number;
}
/** The same said in several videos is one thing with several sources. That makes it common, not true. "check" is called now and then: it can stop the work. */
export declare function merge(list: readonly Told[], check?: () => void): {
    groups: {
        item: Item;
        in: Place[];
    }[];
    conflicts: Conflict[];
};
export interface Conflict {
    name: string;
    maybe?: true;
    values: (Place & {
        value: string;
    })[];
}
/** Where videos set one thing to different values. "check" is called now and then: it can stop the search. With "about", only things that may be called like one of those are looked at. */
export declare function conflictsIn(list: readonly Told[], check?: () => void, about?: readonly Item[]): Conflict[];
/** How much of a name a question asks for: "radius" is all of "radius", and half of "major radius". */
export declare function nameMatch(question: string, name: string, meant?: boolean): number;
/** Words of the question that no text has. */
export declare function notMentioned(question: string, texts: readonly string[]): string[];
/** How well a text answers a question: rare words count more, and a text without any word of the topic is no answer. */
export declare function ranker(question: string, texts: readonly string[]): (text: string) => number;
export type Wanted = "time" | "size" | "speed" | "number" | "angle";
/** "How long" wants a time, "how many" a number, and "how far does it turn" an angle. */
export declare function wantedIn(question: string): Wanted | undefined;
/** Of the values that one sentence sets, those a question asks for, the best first. Numbers that answer something else are not shown as the answer. */
export declare function valuesFor(question: string, text: string, values: readonly Value[]): Value[];
export interface Only {
    value: string;
    name?: string;
    /** Which of the texts says it, when it was not read as a value. */
    at?: number;
}
/**
 * The one value of the kind a question asks for, where the video has no other. It may well be what is meant, though
 * no word says so. "texts" is all that was said: a second number of the kind anywhere in it, read as a value or
 * not, and there is no "only one". A count has too many kinds of things to be told this way.
 */
export declare function onlyValue(question: string, values: readonly Value[], texts: readonly string[]): Only | undefined;
export declare function definedIn(text: string): string | undefined;
/** Does this place answer the question, as far as words can tell? "before" is what was said right in front of it, and what the whole lesson is about. */
export declare function answers(question: string, text: string, values?: readonly Value[], before?: string, after?: string): boolean;
/** How well a place that answers suits the question: "what is X" by the words that explain X, and "how fast" by a speed before a duration. */
export declare function suits(question: string, text: string, values: readonly Value[]): number;
/** Can it hold what the question wants in a form that is not read here, such as "3 beats" or "until the next day"? Then nobody may say that it does not. */
export declare function mayGive(text: string, wanted: Wanted): boolean;
/** Does a text give what the question wants? A time without a unit counts when it is called one. */
export declare function gives(text: string, wanted: Wanted): boolean;
export {};
