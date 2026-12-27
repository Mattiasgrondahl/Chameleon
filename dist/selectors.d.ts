type Row = {
    element?: string;
    on?: string;
    rule?: string;
    elements?: string[];
};
export declare function selectorTable(findings: Row[]): {
    findings: Row[];
    selectors?: undefined;
} | {
    selectors: string[];
    findings: Record<string, unknown>[];
};
/** Decode the transport before scoring. Reject absent or out-of-range indices. */
export declare function readSelector(value: unknown, table: unknown): string | undefined;
export {};
