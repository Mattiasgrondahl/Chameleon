/**
 * Bad input from the caller (a URL or file that cannot be used), as opposed to a
 * runtime failure. The CLI maps it to exit code 2.
 */
export declare class InputError extends Error {
    name: string;
    constructor(message: string, options?: ErrorOptions);
}
/** Text that may hold pieces of a file: no control characters, which could rewrite a terminal, and never endless. */
export declare function plainText(s: string, most?: number): string;
