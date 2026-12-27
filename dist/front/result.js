/** The answer when one thing is missing: a question, not a guess. */
export const ask = (needs, question, next = []) => ({ verdict: "unknown", headline: question, checks: [], needs, next });
export const action = (label, check, spec = {}) => ({ label, check, spec });
