export type Operation = "menu" | "look" | "try" | "play" | "save";
export type Budget = "quick" | "standard" | "deep";
export declare const BUDGETS: readonly ["quick", "standard", "deep"];
export interface Gate {
    available: boolean;
    /** One page, picture or part is named. */
    targetBound: boolean;
    /** The target lies inside this project (or is a bundled example). */
    scopeValid: boolean;
    /** Worked out from what the owner allowed (grants.ts), never from a spec, a recipe or a page. */
    trustedGrant: boolean;
    /** The work happens in a page that is thrown away. */
    isolated: boolean;
    /** Decides how much is looked at. It never allows anything. */
    budget: Budget;
}
export type Decision = "show-help" | "unavailable" | "blocked" | "need-target" | "need-permission" | "allowed";
export declare function gate(op: Operation, g: Gate): Decision;
/** Hard limits of one run: pages opened, and time. */
export declare const LIMITS: Record<Budget, {
    pages: number;
    ms: number;
}>;
