import { z } from "zod";
export declare const cssChange: z.ZodObject<{
    selector: z.ZodString;
    property: z.ZodString;
    value: z.ZodString;
}, z.core.$strict>;
export type CssChange = z.output<typeof cssChange>;
/** "This edge of this element should have this size." */
export declare const wantSchema: z.ZodObject<{
    selector: z.ZodString;
    what: z.ZodEnum<{
        height: "height";
        left: "left";
        top: "top";
        width: "width";
    }>;
    px: z.ZodNumber;
}, z.core.$strict>;
export type Want = z.output<typeof wantSchema>;
export declare const FRONT: {
    readonly auto: z.ZodObject<{
        version: z.ZodOptional<z.ZodLiteral<1>>;
        part: z.ZodOptional<z.ZodString>;
        recipe: z.ZodOptional<z.ZodString>;
        url: z.ZodOptional<z.ZodString>;
        selector: z.ZodOptional<z.ZodString>;
        reference: z.ZodOptional<z.ZodString>;
        image: z.ZodOptional<z.ZodString>;
        width: z.ZodOptional<z.ZodNumber>;
        height: z.ZodOptional<z.ZodNumber>;
        colorScheme: z.ZodOptional<z.ZodEnum<{
            dark: "dark";
            light: "light";
        }>>;
        widths: z.ZodOptional<z.ZodArray<z.ZodNumber>>;
        again: z.ZodOptional<z.ZodUnion<readonly [z.ZodLiteral<true>, z.ZodString]>>;
        budget: z.ZodOptional<z.ZodEnum<{
            deep: "deep";
            quick: "quick";
            standard: "standard";
        }>>;
    }, z.core.$strict>;
    readonly help: z.ZodObject<{
        version: z.ZodOptional<z.ZodLiteral<1>>;
        ask: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    readonly demo: z.ZodObject<{
        version: z.ZodOptional<z.ZodLiteral<1>>;
        case: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    readonly chaos: z.ZodObject<{
        version: z.ZodOptional<z.ZodLiteral<1>>;
        part: z.ZodOptional<z.ZodString>;
        recipe: z.ZodOptional<z.ZodString>;
        url: z.ZodOptional<z.ZodString>;
        selector: z.ZodOptional<z.ZodString>;
        widths: z.ZodOptional<z.ZodArray<z.ZodNumber>>;
        states: z.ZodOptional<z.ZodArray<z.ZodString>>;
        budget: z.ZodOptional<z.ZodEnum<{
            deep: "deep";
            quick: "quick";
            standard: "standard";
        }>>;
        scenarios: z.ZodOptional<z.ZodArray<z.ZodEnum<{
            "empty-list": "empty-list";
            "large-text": "large-text";
            loading: "loading";
            localized: "localized";
            "long-label": "long-label";
            "many-items": "many-items";
            "missing-images": "missing-images";
            normal: "normal";
            "one-item": "one-item";
            rtl: "rtl";
            "unbroken-label": "unbroken-label";
        }>>>;
    }, z.core.$strict>;
    readonly why: z.ZodObject<{
        version: z.ZodOptional<z.ZodLiteral<1>>;
        run: z.ZodOptional<z.ZodString>;
        finding: z.ZodOptional<z.ZodString>;
        part: z.ZodOptional<z.ZodString>;
        url: z.ZodOptional<z.ZodString>;
        selector: z.ZodOptional<z.ZodString>;
        width: z.ZodOptional<z.ZodNumber>;
        state: z.ZodOptional<z.ZodString>;
        scenario: z.ZodOptional<z.ZodEnum<{
            "empty-list": "empty-list";
            "large-text": "large-text";
            loading: "loading";
            localized: "localized";
            "long-label": "long-label";
            "many-items": "many-items";
            "missing-images": "missing-images";
            normal: "normal";
            "one-item": "one-item";
            rtl: "rtl";
            "unbroken-label": "unbroken-label";
        }>>;
        try: z.ZodOptional<z.ZodArray<z.ZodObject<{
            selector: z.ZodString;
            property: z.ZodString;
            value: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>;
    readonly preview: z.ZodObject<{
        version: z.ZodOptional<z.ZodLiteral<1>>;
        part: z.ZodOptional<z.ZodString>;
        recipe: z.ZodOptional<z.ZodString>;
        url: z.ZodOptional<z.ZodString>;
        selector: z.ZodOptional<z.ZodString>;
        widths: z.ZodOptional<z.ZodArray<z.ZodNumber>>;
        states: z.ZodOptional<z.ZodArray<z.ZodString>>;
        budget: z.ZodOptional<z.ZodEnum<{
            deep: "deep";
            quick: "quick";
            standard: "standard";
        }>>;
        changes: z.ZodOptional<z.ZodArray<z.ZodString>>;
        tries: z.ZodOptional<z.ZodArray<z.ZodArray<z.ZodObject<{
            selector: z.ZodString;
            property: z.ZodString;
            value: z.ZodString;
        }, z.core.$strict>>>>;
        want: z.ZodOptional<z.ZodObject<{
            selector: z.ZodString;
            what: z.ZodEnum<{
                height: "height";
                left: "left";
                top: "top";
                width: "width";
            }>;
            px: z.ZodNumber;
        }, z.core.$strict>>;
        reference: z.ZodOptional<z.ZodString>;
        scenarios: z.ZodOptional<z.ZodArray<z.ZodEnum<{
            "empty-list": "empty-list";
            "large-text": "large-text";
            loading: "loading";
            localized: "localized";
            "long-label": "long-label";
            "many-items": "many-items";
            "missing-images": "missing-images";
            normal: "normal";
            "one-item": "one-item";
            rtl: "rtl";
            "unbroken-label": "unbroken-label";
        }>>>;
        run: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    readonly history: z.ZodObject<{
        version: z.ZodOptional<z.ZodLiteral<1>>;
        part: z.ZodOptional<z.ZodString>;
        finding: z.ZodOptional<z.ZodString>;
        record: z.ZodOptional<z.ZodBoolean>;
        label: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    readonly speed: z.ZodObject<{
        version: z.ZodOptional<z.ZodLiteral<1>>;
        part: z.ZodOptional<z.ZodString>;
        recipe: z.ZodOptional<z.ZodString>;
        timing: z.ZodOptional<z.ZodString>;
        against: z.ZodOptional<z.ZodString>;
        budget: z.ZodOptional<z.ZodEnum<{
            deep: "deep";
            quick: "quick";
            standard: "standard";
        }>>;
    }, z.core.$strict>;
    readonly library: z.ZodObject<{
        version: z.ZodOptional<z.ZodLiteral<1>>;
        op: z.ZodOptional<z.ZodEnum<{
            compare: "compare";
            list: "list";
            reuse: "reuse";
            show: "show";
        }>>;
        name: z.ZodOptional<z.ZodString>;
        part: z.ZodOptional<z.ZodString>;
        role: z.ZodOptional<z.ZodString>;
        theme: z.ZodOptional<z.ZodString>;
        state: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
};
export type FrontKind = keyof typeof FRONT;
export declare const FRONT_KINDS: FrontKind[];
export type SpecOf<K extends FrontKind> = z.output<(typeof FRONT)[K]>;
/** Command in a terminal for each kind, and what words without a dash mean, in order. */
export declare const COMMAND: Record<FrontKind, {
    name: string;
    words: readonly string[];
}>;
type Form = "text" | "number" | "numbers" | "names" | "yes" | "css" | "want";
export interface Flag {
    flag: string;
    key: string;
    form: Form;
    value?: string;
    help: string;
}
/** Options of the simple commands. Two flags for one key are two words for the same thing. */
export declare const FLAGS: readonly Flag[];
export declare const flagsOf: (kind: FrontKind) => Flag[];
/**
 * A word as it can be typed in PowerShell, cmd and POSIX shells alike. Undefined when they do not agree
 * on it: names come from projects and pages, and half a name must never become a command of its own.
 */
export declare function quoted(word: string): string | undefined;
/** "localhost:3000" is an address, although it was typed without http://. Nothing else is guessed. */
export declare const withHttp: (word: string) => string;
/** How many letters apart two words are, for "did you mean". Names are short, so the plain version is fine. */
export declare function distance(a: string, b: string): number;
/** The name that was probably meant: two letters off, one for a short name. */
export declare const closest: (word: string, names: readonly string[]) => string | undefined;
/** CSS changes as rules that can be copied. */
export declare const cssText: (list: readonly CssChange[]) => string;
/** The command that asks for exactly this. Undefined when it needs a spec file: see quoted. */
export declare function commandFor(check: string, spec: Record<string, unknown>): string | undefined;
/** The declarations between the braces of a rule. */
export declare const declarations: (body: string) => string[];
/**
 * What to type for "design-inspector" here. Started as "node <folder>/dist/cli.js", as in a clone or an
 * installed plugin, the short name works only when it is on the path. The MCP server keeps the name, so that
 * its replies name no folder of the computer, except where a person has to type a command: then `full` gives
 * the whole path, which works from the project folder of any shell.
 */
export declare function programName(argv?: readonly string[], path?: string, cwd?: string, full?: boolean): string;
/** The text with `name` in every command of it. Without a name, what is to be typed here. */
export declare function withProgram(text: string, name?: string): string;
/** Text for the terminal, with every command in it as it can be typed here. */
export declare const asStarted: (text: string) => string;
/**
 * A reply of the MCP server, with each command in it as the person can type it: `name` from programName.
 * A text comes back as a text. A reply that would get too long names the whole command in its headline and
 * says once what to type for the others, and only then leaves out entries, which its result file has. A reply
 * that was too long without any of this keeps all it had.
 */
export declare function typedReply<T>(reply: T, name: string): T;
export {};
