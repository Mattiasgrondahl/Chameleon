// Apart from capture.ts, which loads the browser library: the help and the menu need none of it.
/**
 * Bad input from the caller (a URL or file that cannot be used), as opposed to a
 * runtime failure. The CLI maps it to exit code 2.
 */
export class InputError extends Error {
    name = "InputError";
    constructor(message, options) {
        super(plainText(message, 2000), options);
    }
}
/** Text that may hold pieces of a file: no control characters, which could rewrite a terminal, and never endless. */
export function plainText(s, most = Infinity) {
    // eslint-disable-next-line no-control-regex
    const clean = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "\uFFFD");
    if (clean.length <= most)
        return clean;
    // The middle goes, not the end: a long path or address comes first, and why it failed comes after it.
    const end = Math.floor(most / 3);
    return `${clean.slice(0, most - end)} … (${clean.length - most} more characters) … ${clean.slice(clean.length - end)}`;
}
