/** Response-local dictionary. Only typed selector slots can be references.
 * Never interpret page text, instructions, or literal strings as references. */
const keys = ["element", "on", "rule"];
export function selectorTable(findings) {
    const counts = new Map();
    for (const f of findings) {
        for (const s of [f.element, f.on, f.rule, ...(f.elements ?? [])]) {
            if (s)
                counts.set(s, (counts.get(s) ?? 0) + 1);
        }
    }
    const selectors = [];
    const index = new Map();
    let savings = -',"selectors":[]'.length;
    for (const [s, n] of counts) {
        if (n < 2)
            continue;
        const gain = (n - 1) * JSON.stringify(s).length - n * String(selectors.length).length - Number(selectors.length > 0);
        if (gain <= 0)
            continue;
        savings += gain;
        index.set(s, selectors.length);
        selectors.push(s);
    }
    if (savings <= 0)
        return { findings };
    const encode = (s) => index.get(s) ?? s;
    return { selectors, findings: findings.map(f => {
            const row = { ...f };
            for (const key of keys)
                if (f[key] !== undefined)
                    row[key] = encode(f[key]);
            if (f.elements)
                row.elements = f.elements.map(encode);
            return row;
        }) };
}
/** Decode the transport before scoring. Reject absent or out-of-range indices. */
export function readSelector(value, table) {
    if (value === undefined || typeof value === "string")
        return value;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 ||
        !Array.isArray(table) || value >= table.length || typeof table[value] !== "string")
        throw new Error("Invalid selector reference");
    return table[value];
}
