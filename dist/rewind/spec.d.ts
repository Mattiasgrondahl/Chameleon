import { z } from "zod";
import type { Check } from "../checks/verdict.js";
/** The only properties a rewind may set. Longhands, so one never brings another along. */
export declare const FIELDS: readonly ["background-color", "color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"];
export type Field = (typeof FIELDS)[number];
/** Short names for what people choose. */
export declare const GROUPS: {
    readonly background: readonly ["background-color"];
    readonly text: readonly ["color"];
    readonly border: readonly ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color"];
    readonly corners: readonly ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"];
};
export type Group = keyof typeof GROUPS;
/** An observed value: a colour as #rrggbb, a corner in CSS px, or why it cannot be carried over. */
export type FieldValue = {
    value: string | number;
} | {
    no: string;
};
export type FieldValues = Record<Field, FieldValue>;
/** The CSS value of a field. Nothing but a six-digit colour or a plain px length gets through. */
export declare function encodePaint(field: Field, value: unknown): string;
/** Groups and single properties as a list of fields, each once, in a fixed order. */
export declare function expandFields(names: readonly string[]): Field[];
declare const typeStep: z.ZodObject<{
    op: z.ZodLiteral<"type">;
    target: z.ZodString;
    text: z.ZodString;
}, z.core.$strict>;
declare const expectStep: z.ZodObject<{
    op: z.ZodLiteral<"expect">;
    target: z.ZodString;
    is: z.ZodEnum<{
        count: "count";
        focused: "focused";
        hidden: "hidden";
        state: "state";
        text: "text";
        value: "value";
        visible: "visible";
    }>;
    value: z.ZodOptional<z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>>;
    name: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type ExpectStep = z.infer<typeof expectStep>;
export type TypeStep = z.infer<typeof typeStep>;
declare const behaviour: z.ZodObject<{
    id: z.ZodString;
    steps: z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
        op: z.ZodLiteral<"expect">;
        target: z.ZodString;
        is: z.ZodEnum<{
            count: "count";
            focused: "focused";
            hidden: "hidden";
            state: "state";
            text: "text";
            value: "value";
            visible: "visible";
        }>;
        value: z.ZodOptional<z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>>;
        name: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"type">;
        target: z.ZodString;
        text: z.ZodString;
    }, z.core.$strict>, z.ZodDiscriminatedUnion<[z.ZodObject<{
        op: z.ZodLiteral<"click">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"hover">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"focus">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"key">;
        key: z.ZodEnum<{
            ArrowDown: "ArrowDown";
            ArrowLeft: "ArrowLeft";
            ArrowRight: "ArrowRight";
            ArrowUp: "ArrowUp";
            End: "End";
            Enter: "Enter";
            Escape: "Escape";
            Home: "Home";
            "Shift+Tab": "Shift+Tab";
            Space: "Space";
            Tab: "Tab";
        }>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"waitVisible">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"waitHidden">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>], "op">]>>;
}, z.core.$strict>;
export type Behaviour = z.infer<typeof behaviour>;
/** The component file: which part of which page, and what must survive a change of its look. */
export declare const componentSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    component: z.ZodString;
    url: z.ZodString;
    target: z.ZodString;
    viewport: z.ZodObject<{
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>;
    widths: z.ZodDefault<z.ZodArray<z.ZodNumber>>;
    colorScheme: z.ZodDefault<z.ZodEnum<{
        dark: "dark";
        light: "light";
    }>>;
    state: z.ZodDefault<z.ZodString>;
    steps: z.ZodDefault<z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        op: z.ZodLiteral<"click">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"hover">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"focus">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"key">;
        key: z.ZodEnum<{
            ArrowDown: "ArrowDown";
            ArrowLeft: "ArrowLeft";
            ArrowRight: "ArrowRight";
            ArrowUp: "ArrowUp";
            End: "End";
            Enter: "Enter";
            Escape: "Escape";
            Home: "Home";
            "Shift+Tab": "Shift+Tab";
            Space: "Space";
            Tab: "Tab";
        }>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"waitVisible">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>, z.ZodObject<{
        op: z.ZodLiteral<"waitHidden">;
        target: z.ZodString;
        timeoutMs: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>], "op">>>;
    redact: z.ZodDefault<z.ZodArray<z.ZodString>>;
    ignore: z.ZodDefault<z.ZodArray<z.ZodString>>;
    keep: z.ZodDefault<z.ZodArray<z.ZodString>>;
    mayInherit: z.ZodDefault<z.ZodArray<z.ZodString>>;
    checks: z.ZodDefault<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        steps: z.ZodArray<z.ZodUnion<readonly [z.ZodObject<{
            op: z.ZodLiteral<"expect">;
            target: z.ZodString;
            is: z.ZodEnum<{
                count: "count";
                focused: "focused";
                hidden: "hidden";
                state: "state";
                text: "text";
                value: "value";
                visible: "visible";
            }>;
            value: z.ZodOptional<z.ZodUnion<readonly [z.ZodString, z.ZodNumber]>>;
            name: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"type">;
            target: z.ZodString;
            text: z.ZodString;
        }, z.core.$strict>, z.ZodDiscriminatedUnion<[z.ZodObject<{
            op: z.ZodLiteral<"click">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"hover">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"focus">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"key">;
            key: z.ZodEnum<{
                ArrowDown: "ArrowDown";
                ArrowLeft: "ArrowLeft";
                ArrowRight: "ArrowRight";
                ArrowUp: "ArrowUp";
                End: "End";
                Enter: "Enter";
                Escape: "Escape";
                Home: "Home";
                "Shift+Tab": "Shift+Tab";
                Space: "Space";
                Tab: "Tab";
            }>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"waitVisible">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"waitHidden">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>], "op">]>>;
    }, z.core.$strict>>>;
    play: z.ZodOptional<z.ZodObject<{
        states: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
            op: z.ZodLiteral<"click">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"hover">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"focus">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"key">;
            key: z.ZodEnum<{
                ArrowDown: "ArrowDown";
                ArrowLeft: "ArrowLeft";
                ArrowRight: "ArrowRight";
                ArrowUp: "ArrowUp";
                End: "End";
                Enter: "Enter";
                Escape: "Escape";
                Home: "Home";
                "Shift+Tab": "Shift+Tab";
                Space: "Space";
                Tab: "Tab";
            }>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"waitVisible">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>, z.ZodObject<{
            op: z.ZodLiteral<"waitHidden">;
            target: z.ZodString;
            timeoutMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>], "op">>>>;
        see: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
        text: z.ZodOptional<z.ZodArray<z.ZodString>>;
        list: z.ZodOptional<z.ZodObject<{
            item: z.ZodString;
            most: z.ZodDefault<z.ZodNumber>;
        }, z.core.$strict>>;
        images: z.ZodOptional<z.ZodString>;
        rtl: z.ZodOptional<z.ZodBoolean>;
        loading: z.ZodOptional<z.ZodObject<{
            target: z.ZodString;
            attribute: z.ZodEnum<{
                "aria-busy": "aria-busy";
                "data-loading": "data-loading";
                "data-state": "data-state";
            }>;
            value: z.ZodString;
        }, z.core.$strict>>;
        changes: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodArray<z.ZodObject<{
            selector: z.ZodString;
            property: z.ZodString;
            value: z.ZodString;
        }, z.core.$strict>>>>;
        goal: z.ZodOptional<z.ZodObject<{
            selector: z.ZodString;
            what: z.ZodEnum<{
                height: "height";
                left: "left";
                top: "top";
                width: "width";
            }>;
            px: z.ZodNumber;
        }, z.core.$strict>>;
        timing: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
            trigger: z.ZodDiscriminatedUnion<[z.ZodObject<{
                op: z.ZodLiteral<"click">;
                target: z.ZodString;
                timeoutMs: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>, z.ZodObject<{
                op: z.ZodLiteral<"hover">;
                target: z.ZodString;
                timeoutMs: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>, z.ZodObject<{
                op: z.ZodLiteral<"focus">;
                target: z.ZodString;
                timeoutMs: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>, z.ZodObject<{
                op: z.ZodLiteral<"key">;
                key: z.ZodEnum<{
                    ArrowDown: "ArrowDown";
                    ArrowLeft: "ArrowLeft";
                    ArrowRight: "ArrowRight";
                    ArrowUp: "ArrowUp";
                    End: "End";
                    Enter: "Enter";
                    Escape: "Escape";
                    Home: "Home";
                    "Shift+Tab": "Shift+Tab";
                    Space: "Space";
                    Tab: "Tab";
                }>;
            }, z.core.$strict>, z.ZodObject<{
                op: z.ZodLiteral<"waitVisible">;
                target: z.ZodString;
                timeoutMs: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>, z.ZodObject<{
                op: z.ZodLiteral<"waitHidden">;
                target: z.ZodString;
                timeoutMs: z.ZodOptional<z.ZodNumber>;
            }, z.core.$strict>], "op">;
            ready: z.ZodString;
            gone: z.ZodOptional<z.ZodBoolean>;
            mostMs: z.ZodOptional<z.ZodNumber>;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type Component = z.infer<typeof componentSchema>;
/** Changes when anything in the component file does, so requirements cannot be dropped after a preview. */
export declare const componentDigest: (c: Component) => string;
export declare const widthsOf: (c: Component) => number[];
export type RewindStatus = "preview-passed" | "verified-after-edit" | "failed" | "incomplete";
/**
 * The result of a preview or a verification. `required` is put together from the component file and the
 * locks, never from what was reported: a missing, doubled or unexpected answer is not a pass.
 */
export declare function rewindStatus(phase: "preview" | "fresh-source", required: readonly string[], results: readonly Pick<Check, "id" | "verdict">[]): RewindStatus;
export {};
