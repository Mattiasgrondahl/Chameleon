import { type Capability } from "./capabilities.js";
import { type Action } from "./result.js";
export interface Route {
    capability?: Capability;
    /** What to say, and the one question to ask when something is missing. */
    say: string;
    next: Action[];
}
/** What the person already gave, as far as it is known. */
export interface Given {
    images?: number;
    page?: boolean;
    result?: boolean;
}
export declare function route(said: string, given?: Given): Route;
