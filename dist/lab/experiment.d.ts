import { InputError, type Applied, type CaptureSession, type StyleOverride } from "../capture.js";
import { type CheckContext } from "../checks/page.js";
import { type Check } from "../checks/verdict.js";
import { type RawImage } from "../compare.js";
import { type Budget } from "../front/gate.js";
import type { LoadedPart } from "../front/part.js";
import { type Scenario } from "../front/play.js";
import type { DomElement, Rect } from "../types.js";
/** The work needs a yes of the owner first. Nothing was opened. */
export declare class PermissionNeeded extends InputError {
    readonly part?: string | undefined;
    constructor(message: string, part?: string | undefined);
}
/** Conditions that cannot be made on this page. They count as not tested, never as fine. */
export declare class NotSupported extends Error {
}
/** The budget is used up. What was not looked at is not known. */
export declare class OutOfBudget extends Error {
}
/** What one look is taken under. Window, state, content and CSS are four separate things. */
export interface Conditions {
    width: number;
    height?: number;
    /** Name of a state of the part file. Undefined: the state the part file opens. */
    state?: string;
    scenario?: Scenario;
    /** CSS values tried in this page only. */
    css?: readonly StyleOverride[];
    /** Another address of the same page, such as an edited copy. */
    url?: string;
    /** The work itself clicks or types: only on a local page, only after a yes, and nothing is sent. */
    acts?: boolean;
}
/** In a few words: "390 px, selected, long-label". */
export declare const labelOf: (c: Conditions) => string;
export interface Sight {
    at: Conditions;
    label: string;
    image: RawImage;
    elements: DomElement[];
    /** Where the part, the things that must be seen and the things to keep are. Missing: not visible. */
    boxes: Map<string, Rect>;
    /** What is wrong with a part to keep that is still there, by its selector. */
    cut: Map<string, string>;
    /** One answer for every "see" entry, and one for the layout of the part. */
    checks: Check[];
    /** Computed value of each CSS value that was tried, before and after. */
    applied: Applied[];
    notes: string[];
    /** Not everything on the page was read. */
    truncated: boolean;
}
/** An approved lock. `items`: each of its parts that does not hold, with what is wrong. */
export interface LockCheck extends Check {
    items?: Check[];
}
/** What failed, as one string: the same failure under other conditions has the same signature. */
export declare const signatureOf: (s: {
    checks: readonly Check[];
}) => string;
export interface ExperimentOptions {
    /** Look only, or also try CSS values, or also click and swap content. */
    uses: {
        css?: boolean;
        play?: boolean;
    };
    budget: Budget;
}
export declare class Experiment {
    readonly ctx: CheckContext;
    readonly part: LoadedPart;
    private readonly o;
    pages: number;
    /** Requests of the page that would have sent something, and were refused. */
    refused: number;
    private readonly until;
    private readonly limits;
    private constructor();
    /** Ask for permission first. Throws PermissionNeeded before any page is opened. */
    static start(ctx: CheckContext, part: LoadedPart, o: ExperimentOptions): Promise<Experiment>;
    get pagesLeft(): number;
    private use;
    private readonly refuseWrites;
    /** The yes is about one page. An address that leads on to another server is not that page. */
    private arrived;
    /** Steps that lead to a state, without what the part file does first. */
    private stepsTo;
    /**
     * Open the page under these conditions and hand it over. The page is new each time and is closed
     * afterwards, also after an error. Order: CSS, content, steps, content that only appeared now.
     */
    open(at: Conditions, work: (s: CaptureSession) => Promise<void>, ms?: number): Promise<{
        warnings: string[];
        applied: Applied[];
    }>;
    /** Look at the part once. Throws StepError when a state cannot be reached, NotSupported when content cannot be swapped. */
    look(at: Conditions): Promise<Sight>;
    /** Run the behaviours of the part file under these conditions, each on a page of its own. */
    behaviours(at: Conditions): Promise<Check[]>;
    /** The approved locks of this page with these CSS values in place. A lock that cannot be checked is unknown, not fine. */
    locks(css: readonly StyleOverride[], url?: string): Promise<LockCheck[]>;
}
/** Whether two looks show the same: used for a no-change replay before anything is concluded. */
export declare function sameSight(a: Sight, b: Sight, share?: number): boolean;
/** The parts in "keep": the same place, size and look as in the look before. */
export declare function stillThere(p: LoadedPart, was: Sight, is: Sight): Check[];
export declare const scenarioText: (s: Scenario) => string;
