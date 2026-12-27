/** Response-local dictionary. Only typed selector slots can be references.
 * Never interpret page text, instructions, or literal strings as references. */
const keys = ["element", "on", "rule"] as const;
type Row = { element?: string; on?: string; rule?: string; elements?: string[] };

export function selectorTable(findings: Row[]) {
  const counts = new Map<string, number>();
  for (const f of findings) {
    for (const s of [f.element, f.on, f.rule, ...(f.elements ?? [])]) {
      if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
  }
  const selectors: string[] = [];
  const index = new Map<string, number>();
  let savings = -',"selectors":[]'.length;
  for (const [s,n] of counts) {
    if (n < 2) continue;
    const gain = (n-1) * JSON.stringify(s).length - n * String(selectors.length).length - Number(selectors.length > 0);
    if (gain <= 0) continue;
    savings += gain;
    index.set(s, selectors.length);
    selectors.push(s);
  }
  if (savings <= 0) return { findings };
  const encode = (s: string) => index.get(s) ?? s;
  return { selectors, findings: findings.map(f => {
    const row: Record<string, unknown> = { ...f };
    for (const key of keys) if (f[key] !== undefined) row[key] = encode(f[key]);
    if (f.elements) row.elements = f.elements.map(encode);
    return row;
  }) };
}

/** Decode the transport before scoring. Reject absent or out-of-range indices. */
export function readSelector(value: unknown, table: unknown): string | undefined {
  if (value === undefined || typeof value === "string") return value;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 ||
      !Array.isArray(table) || value >= table.length || typeof table[value] !== "string")
    throw new Error("Invalid selector reference");
  return table[value];
}
